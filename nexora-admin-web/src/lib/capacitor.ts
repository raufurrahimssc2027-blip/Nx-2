import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { GoogleAuth } from '@codetrix-studio/capacitor-google-auth';

const GOOGLE_CLIENT_ID = '695745804551-buq0dq4bsoflbrgp00jl75ia1hboopjs.apps.googleusercontent.com';

export interface AndroidBackBridgeOptions {
  onBackButton?: () => boolean; // return true if handled, false to indicate root exit
  onExitApp?: () => void;
  isDark?: boolean;
}

let lastExitAttemptTime = 0;

/**
 * Initializes native Android integrations and cross-platform WebView Back Button listeners.
 * Works seamlessly across:
 * 1. Capacitor Native APK wrappers
 * 2. Cordova / PhoneGap wrappers
 * 3. Custom Android WebView wrappers with JavascriptInterface / onBackPressed bridge
 * 4. Android system gesture navigation and 3-button navigation
 * 5. PWA / Chrome Custom Tabs / Mobile Browsers
 */
export function initCapacitorBridge(options: AndroidBackBridgeOptions) {
  const isNative = Capacitor.isNativePlatform();

  // 1. Initialize Native Google Auth if on native platform
  if (isNative) {
    try {
      GoogleAuth.initialize({
        clientId: GOOGLE_CLIENT_ID,
        scopes: ['profile', 'email'],
        grantOfflineAccess: true,
      });
    } catch (e) {
      console.warn('[GoogleAuth] Init notice:', e);
    }

    // Configure status bar
    try {
      StatusBar.setStyle({
        style: options.isDark ? Style.Dark : Style.Light,
      }).catch(() => {});

      StatusBar.setBackgroundColor({
        color: options.isDark ? '#0A0E1A' : '#FFFFFF',
      }).catch(() => {});
    } catch (e) {
      console.warn('[Capacitor] StatusBar notice:', e);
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
  try {
    GoogleAuth.initialize({
      clientId: GOOGLE_CLIENT_ID,
      scopes: ['profile', 'email'],
      grantOfflineAccess: true,
    });
    const googleUser = await GoogleAuth.signIn();
    return googleUser?.authentication?.idToken || null;
  } catch (e) {
    console.error('[GoogleAuth] Native Sign In error:', e);
    throw e;
  }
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

