import React, { useEffect, useRef, useState } from 'react';
import { NexoraLogo } from '../components/branding/NexoraLogo';
import { GlobalAmbientBackground } from '../components/common/GlobalAmbientBackground';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';
import { auth } from '../lib/firebase';
import { hideNativeSplash } from '../lib/capacitor';

export const SplashScreen: React.FC = () => {
  const { navigateTo, currentUser, authInitializing } = useApp();
  const { resolvedTheme } = useTheme();

  const [progress, setProgress] = useState<number>(36);
  const [minTimeElapsed, setMinTimeElapsed] = useState<boolean>(true);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [authTimedOut, setAuthTimedOut] = useState<boolean>(false);
  const [exiting, setExiting] = useState<boolean>(false);
  const hasNavigatedRef = useRef<boolean>(false);
  const navigateToRef = useRef(navigateTo);
  navigateToRef.current = navigateTo;

  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;

  const resolveDestination = (): 'main' | 'welcome' => {
    return currentUserRef.current || auth.currentUser ? 'main' : 'welcome';
  };

  // Navigate once Firebase Auth has finished restoring any persisted session (or after safety timeout).
  // Never force a logged-in user to 'welcome' before auth persistence resolves.
  const isAuthDone = (authReady && (!authInitializing || Boolean(auth.currentUser))) || authTimedOut;

  // Ensure any native Android splash container is hidden immediately so only this splash screen renders
  useEffect(() => {
    let active = true;
    hideNativeSplash(0);
    if (auth.currentUser) {
      setAuthReady(true);
    }

    // Wait for Firebase Auth to finish reading persisted credentials from storage (localStorage / IndexedDB)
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

    // Generous timeout for slow Android WebViews / cold starts so auth restoration finishes cleanly
    const maxAuthWaitTimer = window.setTimeout(() => {
      if (active) setAuthTimedOut(true);
    }, 2500);

    // Absolute failsafe guarantee: never allow SplashScreen to remain stuck beyond 3000ms
    const hardFailsafeTimer = window.setTimeout(() => {
      if (!hasNavigatedRef.current) {
        hasNavigatedRef.current = true;
        try {
          navigateToRef.current(resolveDestination());
        } catch {
          navigateToRef.current('welcome');
        }
      }
    }, 3000);

    return () => {
      active = false;
      window.clearTimeout(maxAuthWaitTimer);
      window.clearTimeout(hardFailsafeTimer);
    };
  }, []);

  // Smooth, fast progress fill while Firebase Auth restores session
  useEffect(() => {
    const progressInterval = window.setInterval(() => {
      setProgress((prev) => {
        if (isAuthDone && minTimeElapsed) {
          return 100;
        }
        if (prev >= 90) return 90;
        return prev + (prev < 60 ? 12 : 4);
      });
    }, 45);

    return () => window.clearInterval(progressInterval);
  }, [isAuthDone, minTimeElapsed]);

  // Navigate once smoothly after auth check and minimum splash display complete.
  // Keep currentUser out of dependencies so background profile/progress updates never cancel the exit timer.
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
    }, 16);

    return () => {
      window.clearTimeout(navTimer);
    };
  }, [isAuthDone, minTimeElapsed]);

  const isDark = resolvedTheme === 'dark';

  return (
    <div
      id="nexora-splash-screen"
      className={`fixed inset-0 z-[9999] w-full h-[100dvh] min-h-screen flex flex-col items-center justify-between px-6 py-10 select-none overflow-hidden transition-opacity duration-200 ease-out ${
        exiting ? 'opacity-0' : 'opacity-100'
      } ${isDark ? 'bg-[#060A12]' : 'bg-[#F8FAFC]'}`}
    >
      <GlobalAmbientBackground />

      {/* Safe-area top spacer matching footer height so main stays dead-center */}
      <div className="h-10 shrink-0" />

      {/* Center focal anchor: Unboxed, razor-sharp Nexora mark */}
      <main className="relative z-10 flex-1 w-full flex flex-col items-center justify-center text-center">
        <div
          className="transition-transform duration-300 ease-out"
          style={{ transform: exiting ? 'scale(0.98) translate3d(0,0,0)' : 'scale(1) translate3d(0,0,0)' }}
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
          className={`w-24 h-[2px] rounded-full overflow-visible ${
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
