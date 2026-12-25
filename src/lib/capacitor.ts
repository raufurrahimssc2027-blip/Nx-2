import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { SplashScreen as CapSplashScreen } from '@capacitor/splash-screen';
import { GoogleAuth } from '@codetrix-studio/capacitor-google-auth';
import firebaseConfig from '../../firebase-applet-config.json';

export function getGoogleWebClientId(): string {
  const envId = ((import.meta as any).env?.VITE_GOOGLE_WEB_CLIENT_ID || '').trim();
  if (envId) return envId;

  const fbOAuthId = ((firebaseConfig as any)?.oAuthClientId || '').trim();
  if (fbOAuthId) return fbOAuthId;

  return '';
}

export interface NativeApkSignatureInfo {
  packageName: string;
  sha1: string;
  sha256: string;
}

export function getNativeApkSignatureInfo(): NativeApkSignatureInfo | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = (window as any)?.NexoraDeviceInfo?.getAppSignatureInfo?.();
    if (!raw || typeof raw !== 'string') return null;
    const parsed = JSON.parse(raw);
    if (parsed && (parsed.sha1 || parsed.packageName)) {
      return {
        packageName: String(parsed.packageName || 'com.nexora.education'),
        sha1: String(parsed.sha1 || ''),
        sha256: String(parsed.sha256 || ''),
      };
    }
  } catch (e) {
    console.warn('[Capacitor] Signature inspection notice:', e);
  }
  return null;
}

export interface AndroidBackBridgeOptions {
  onBackButton?: () => boolean; // return true if handled, false to indicate root exit
  onExitApp?: () => void;
  isDark?: boolean;
}

let googleAuthInitialized = false;

export function syncNativeStatusBar(isDark: boolean) {
  if (!Capacitor.isNativePlatform()) return;
  try {
    StatusBar.setOverlaysWebView({
      overlay: true,
    }).catch(() => {});

    StatusBar.setBackgroundColor({
      color: '#00000000',
    }).catch(() => {});

    StatusBar.setStyle({
      style: isDark ? Style.Dark : Style.Light,
    }).catch(() => {});

    (window as any)?.NexoraDeviceInfo?.setSystemBarAppearance?.(Boolean(isDark));
  } catch (e) {
    console.warn('[Capacitor] StatusBar notice:', e);
  }
}

/**
 * Initializes native Android integrations and cross-platform WebView Back Button listeners.
 */
export function initCapacitorBridge(options: AndroidBackBridgeOptions) {
  const isNative = Capacitor.isNativePlatform();
  const webClientId = getGoogleWebClientId();

  // 1. Initialize Native Google Auth once if on native platform and client ID is configured
  if (isNative) {
    if (webClientId && !googleAuthInitialized) {
      googleAuthInitialized = true;
      try {
        GoogleAuth.initialize({
          clientId: webClientId,
          scopes: ['profile', 'email'],
          grantOfflineAccess: false,
        });
      } catch (e) {
        console.warn('[GoogleAuth] Init notice:', e);
      }
    }

    if (typeof options.isDark === 'boolean') {
      syncNativeStatusBar(options.isDark);
    }
  }

  // Common Handler for all Android back triggers
  const triggerBack = (source: string): boolean => {
    try {
      if (options.onBackButton) {
        const handled = options.onBackButton();
        if (handled) {
          return true; // Successfully intercepted and navigated back
        }
      }

      // Root screen reached: handle safe exit
      if (options.onExitApp) {
        options.onExitApp();
        return true;
      }

      if (isNative) {
        CapApp.exitApp();
        return true;
      }
    } catch (err) {
      console.warn(`[AndroidBack] Error during back trigger from ${source}:`, err);
    }
    return false;
  };

  // 2. Capacitor Native Back Button Listener
  let capBackListener: any = null;
  if (isNative) {
    try {
      capBackListener = CapApp.addListener('backButton', () => {
        triggerBack('capacitor');
      });
    } catch (e) {
      console.warn('[Capacitor] BackButton notice:', e);
    }
  }

  // 3. Cordova / PhoneGap Back Button Listener
  const onCordovaBackButton = (e: Event) => {
    e.preventDefault();
    triggerBack('cordova');
  };
  document.addEventListener('backbutton', onCordovaBackButton, false);

  // 4. Android Hardware Keycode / Keydown Interception (KeyCode 4 = KeyEvent.KEYCODE_BACK)
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.keyCode === 4 || e.key === 'GoBack' || e.key === 'Back') {
      e.preventDefault();
      e.stopPropagation();
      triggerBack('keydown');
    }
  };
  window.addEventListener('keydown', onKeyDown, { capture: true });

  // 5. Custom Window Events from Android WebView bridges
  const onCustomBackEvent = (e: Event) => {
    e.preventDefault();
    triggerBack('customEvent');
  };
  window.addEventListener('hardwareBackButton', onCustomBackEvent);
  window.addEventListener('androidBack', onCustomBackEvent);
  window.addEventListener('appBack', onCustomBackEvent);

  // 6. Global JS Interface hooks for custom Android WebView wrappers (WebViewGold, Android Studio WebView, etc.)
  const win = window as any;
  win.onAndroidBackPressed = () => {
    return triggerBack('window.onAndroidBackPressed');
  };
  win.onHardwareBackPressed = () => {
    return triggerBack('window.onHardwareBackPressed');
  };
  win.handleAndroidBack = () => {
    return triggerBack('window.handleAndroidBack');
  };
  win.nexoraBackHandler = () => {
    return triggerBack('window.nexoraBackHandler');
  };

  // Cleanup all attached listeners
  return () => {
    if (capBackListener?.remove) {
      capBackListener.remove();
    }
    document.removeEventListener('backbutton', onCordovaBackButton, false);
    window.removeEventListener('keydown', onKeyDown, { capture: true } as any);
    window.removeEventListener('hardwareBackButton', onCustomBackEvent);
    window.removeEventListener('androidBack', onCustomBackEvent);
    window.removeEventListener('appBack', onCustomBackEvent);

    if (win.onAndroidBackPressed) delete win.onAndroidBackPressed;
    if (win.onHardwareBackPressed) delete win.onHardwareBackPressed;
    if (win.handleAndroidBack) delete win.handleAndroidBack;
    if (win.nexoraBackHandler) delete win.nexoraBackHandler;
  };
}

export async function nativeGoogleSignIn(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  const webClientId = getGoogleWebClientId();
  if (!webClientId) {
    const cfgErr: any = new Error('Native Google Sign-In Web Client ID is not configured.');
    cfgErr.code = 'auth/native-google-not-configured';
    throw cfgErr;
  }

  try {
    await GoogleAuth.initialize({
      clientId: webClientId,
      scopes: ['profile', 'email'],
      grantOfflineAccess: false,
    });

    const signInPromise = GoogleAuth.signIn();
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => {
        const timeoutErr: any = new Error('Google Sign-In timed out.');
        timeoutErr.code = 'auth/network-request-failed';
        reject(timeoutErr);
      }, 60000);
    });

    const googleUser = await Promise.race([signInPromise, timeoutPromise]);
    const idToken = googleUser?.authentication?.idToken || (googleUser as any)?.idToken || null;
    if (!idToken) {
      const noTokenErr: any = new Error('Google Sign-In did not return an ID token.');
      noTokenErr.code = 'auth/native-google-no-token';
      throw noTokenErr;
    }
    return idToken;
  } catch (e: any) {
    const rawMsg = String(e?.message || e || '').toLowerCase();
    const rawCode = String(e?.code || '');
    if (rawCode === '12501' || rawMsg.includes('12501') || rawMsg.includes('cancel')) {
      return null;
    }
    if (rawCode === '10' || rawMsg.includes('statuscode=10') || rawMsg === '10' || rawMsg.includes('developer_error')) {
      const signatureInfo = getNativeApkSignatureInfo();
      const shaErr: any = new Error(
        signatureInfo?.sha1
          ? `Android SHA-1 / Google OAuth configuration mismatch (code 10). APK SHA-1: ${signatureInfo.sha1}`
          : 'Android SHA-1 / Google OAuth configuration mismatch (code 10).'
      );
      shaErr.code = 'auth/native-google-sha1-mismatch';
      if (signatureInfo) {
        shaErr.signatureInfo = signatureInfo;
      }
      throw shaErr;
    }
    console.warn('[GoogleAuth] Native Sign In notice:', e);
    throw e;
  }
}

export async function nativeGoogleSignOut(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await GoogleAuth.signOut();
  } catch {}
}

export const isNativeAndroid = () => {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
};

/**
 * Safely exits the app across Capacitor, Cordova, or standard Android WebViews
 */
export function exitAndroidApp() {
  try {
    if (Capacitor.isNativePlatform()) {
      CapApp.exitApp();
      return;
    }
  } catch {}

  const win = window as any;
  if (win.navigator?.app?.exitApp) {
    try {
      win.navigator.app.exitApp();
      return;
    } catch {}
  }

  if (win.AndroidBridge?.closeApp) {
    try {
      win.AndroidBridge.closeApp();
      return;
    } catch {}
  }

  if (win.Android?.closeApp) {
    try {
      win.Android.closeApp();
      return;
    } catch {}
  }
}

let nativeSplashHidden = false;

/**
 * Smoothly fades out the native Android launch splash once the WebView UI has painted.
 */
export async function hideNativeSplash(fadeOutDuration = 240): Promise<void> {
  if (nativeSplashHidden) return;
  nativeSplashHidden = true;

  if (!Capacitor.isNativePlatform()) {
    return;
  }

  try {
    await CapSplashScreen.hide({ fadeOutDuration });
  } catch (e) {
    console.warn('[Capacitor] SplashScreen.hide notice:', e);
  }
}

