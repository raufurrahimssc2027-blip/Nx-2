import React, { useEffect, useRef, useState } from 'react';
import { NexoraLogo } from '../components/branding/NexoraLogo';
import { GlobalAmbientBackground } from '../components/common/GlobalAmbientBackground';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';
import { auth } from '../lib/firebase';
import { hideNativeSplash } from '../lib/capacitor';

const MIN_SPLASH_DURATION_MS = 1200;
const SPLASH_EXIT_FADE_MS = 320;
const MAX_AUTH_WAIT_MS = 3500;
const MAX_AUTH_WAIT_WITH_HINT_MS = 7000;
const HARD_FAILSAFE_MS = 4500;
const HARD_FAILSAFE_WITH_HINT_MS = 8500;

function hasPersistedFirebaseAuthHint(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    const lastAuthRaw = window.localStorage.getItem('nexora_last_auth_user');
    if (lastAuthRaw && lastAuthRaw.includes('"uid"')) {
      return true;
    }
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith('firebase:authUser:')) {
        const raw = window.localStorage.getItem(key);
        if (raw && raw.includes('"uid"')) {
          return true;
        }
      }
    }
  } catch {
    // Ignore storage read errors in restricted WebViews
  }
  return false;
}

export const SplashScreen: React.FC = () => {
  const { navigateTo, currentUser, authInitializing } = useApp();
  const { resolvedTheme } = useTheme();

  const [progress, setProgress] = useState<number>(18);
  const [entered, setEntered] = useState<boolean>(false);
  const [minTimeElapsed, setMinTimeElapsed] = useState<boolean>(false);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [authTimedOut, setAuthTimedOut] = useState<boolean>(false);
  const [exiting, setExiting] = useState<boolean>(false);

  const hasNavigatedRef = useRef<boolean>(false);
  const persistedHintRef = useRef<boolean>(hasPersistedFirebaseAuthHint());
  const navigateToRef = useRef(navigateTo);
  navigateToRef.current = navigateTo;

  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;

  const authInitializingRef = useRef(authInitializing);
  authInitializingRef.current = authInitializing;

  const resolveDestination = (): 'main' | 'welcome' => {
    if (currentUserRef.current || auth.currentUser) {
      return 'main';
    }
    // Only route to welcome when auth initialization actually finished with no user.
    // If a persisted signed-in hint still exists and auth hasn't reported null yet, go to main
    // (AppContext will still sign out to welcome if Firebase later reports revoked/missing session).
    if (persistedHintRef.current && authInitializingRef.current && hasPersistedFirebaseAuthHint()) {
      return 'main';
    }
    return 'welcome';
  };

  // Wait for Firebase Auth persistence before leaving splash.
  // If a persisted auth record exists in localStorage, wait for authInitializing to finish
  // so a signed-in student never gets flashed straight to the login screen on cold boot.
  const hasResolvedUser = Boolean(currentUser || auth.currentUser);
  const waitingForPersistedHint =
    persistedHintRef.current &&
    (authInitializing || !authReady) &&
    !hasResolvedUser &&
    !authTimedOut;
  const isAuthDone =
    (authReady && (!authInitializing || hasResolvedUser) && !waitingForPersistedHint) || authTimedOut;

  // Hide native Android splash smoothly once Web Splash mounts, trigger logo entrance animation,
  // and enforce a clean minimum splash display window so it never flashes or skips.
  useEffect(() => {
    let active = true;
    const hasHint = persistedHintRef.current;

    const enterRaf = window.requestAnimationFrame(() => {
      if (active) setEntered(true);
    });

    // Brief 60ms settle lets WebView paint the branded splash before hiding native splash layer
    const hideNativeTimer = window.setTimeout(() => {
      hideNativeSplash(120);
    }, 60);

    const minSplashTimer = window.setTimeout(() => {
      if (active) setMinTimeElapsed(true);
    }, MIN_SPLASH_DURATION_MS);

    if (auth.currentUser) {
      setAuthReady(true);
    }

    if (typeof auth.authStateReady === 'function') {
      auth
        .authStateReady()
        .then(() => {
          if (active) setAuthReady(true);
        })
        .catch(() => {
          if (active) setAuthReady(true);
        });
    } else {
      setAuthReady(true);
    }

    const maxAuthWaitTimer = window.setTimeout(
      () => {
        if (active) setAuthTimedOut(true);
      },
      hasHint ? MAX_AUTH_WAIT_WITH_HINT_MS : MAX_AUTH_WAIT_MS
    );

    const hardFailsafeTimer = window.setTimeout(
      () => {
        if (!hasNavigatedRef.current) {
          hasNavigatedRef.current = true;
          try {
            navigateToRef.current(resolveDestination());
          } catch {
            navigateToRef.current('welcome');
          }
        }
      },
      hasHint ? HARD_FAILSAFE_WITH_HINT_MS : HARD_FAILSAFE_MS
    );

    return () => {
      active = false;
      window.cancelAnimationFrame(enterRaf);
      window.clearTimeout(hideNativeTimer);
      window.clearTimeout(minSplashTimer);
      window.clearTimeout(maxAuthWaitTimer);
      window.clearTimeout(hardFailsafeTimer);
    };
  }, []);

  // Smooth progress indicator fill synced with the splash display duration
  useEffect(() => {
    const progressInterval = window.setInterval(() => {
      setProgress((prev) => {
        if (isAuthDone && minTimeElapsed) {
          return 100;
        }
        if (prev >= 92) return 92;
        return prev + (prev < 55 ? 8 : 3);
      });
    }, 65);

    return () => window.clearInterval(progressInterval);
  }, [isAuthDone, minTimeElapsed]);

  // Smooth fade-out transition once BOTH minimum splash time and auth restoration complete
  useEffect(() => {
    if (!isAuthDone || !minTimeElapsed || hasNavigatedRef.current) return;

    setProgress(100);
    setExiting(true);
    const navTimer = window.setTimeout(() => {
      if (hasNavigatedRef.current) return;
      hasNavigatedRef.current = true;
      try {
        navigateToRef.current(resolveDestination());
      } catch (err) {
        console.warn('[SplashScreen] Navigation fallback notice:', err);
        navigateToRef.current('welcome');
      }
    }, SPLASH_EXIT_FADE_MS);

    return () => {
      window.clearTimeout(navTimer);
    };
  }, [isAuthDone, minTimeElapsed]);

  const isDark = resolvedTheme === 'dark';

  return (
    <div
      id="nexora-splash-screen"
      data-splash-screen="true"
      className={`fixed inset-0 z-[9999] w-full h-[100dvh] min-h-screen flex flex-col items-center justify-between px-6 pt-[calc(max(env(safe-area-inset-top,0px),var(--nexora-safe-top,0px))+2.5rem)] pb-[calc(max(env(safe-area-inset-bottom,0px),var(--nexora-safe-bottom,0px))+2.5rem)] select-none overflow-hidden transition-opacity duration-300 ease-out ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      } ${isDark ? 'bg-[#060A12]' : 'bg-[#F8FAFC]'}`}
    >
      <GlobalAmbientBackground />

      {/* Safe-area top spacer matching footer height so main stays dead-center */}
      <div className="h-10 shrink-0" />

      {/* Center focal anchor: Unboxed, razor-sharp animated Nexora mark */}
      <main className="relative z-10 flex-1 w-full flex flex-col items-center justify-center text-center">
        <div
          className={`transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            exiting
              ? 'opacity-0 scale-95 translate-y-1'
              : entered
              ? 'opacity-100 scale-100 translate-y-0'
              : 'opacity-0 scale-90 translate-y-3'
          }`}
        >
          <NexoraLogo
            variant="full"
            size="xl"
            showSubtitle={true}
            lightMode={!isDark}
            className="transform-gpu"
          />
        </div>
      </main>

      {/* Bottom minimalist precision indicator */}
      <footer className="relative z-10 w-full h-10 shrink-0 flex flex-col items-center justify-center">
        <div
          className={`w-28 h-[3px] rounded-full overflow-hidden ${
            isDark ? 'bg-slate-800/90' : 'bg-slate-200/90'
          }`}
          role="progressbar"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            data-glow="brand"
            data-glow-level={2}
            className="h-full rounded-full bg-[#2563EB] dark:bg-[#3B82F6] transition-[width] duration-200 ease-out glow-bar"
            style={{ width: `${progress}%` }}
          />
        </div>
      </footer>
    </div>
  );
};
