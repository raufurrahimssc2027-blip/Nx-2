import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAnalytics, isSupported, setAnalyticsCollectionEnabled, type Analytics } from 'firebase/analytics';
import {
  getAuth,
  initializeAuth,
  GoogleAuthProvider,
  browserLocalPersistence,
  indexedDBLocalPersistence,
  browserPopupRedirectResolver,
  type Auth,
} from 'firebase/auth';
import { Capacitor } from '@capacitor/core';
import {
  initializeFirestore,
  getFirestore,
  doc,
  getDocFromServer,
  waitForPendingWrites,
  disableNetwork,
  enableNetwork,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  persistentSingleTabManager,
  type Firestore,
  type DocumentReference,
  type DocumentSnapshot,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import {
  initializeAppCheck,
  ReCaptchaV3Provider,
  getToken as getAppCheckToken,
  setTokenAutoRefreshEnabled,
  type AppCheck,
} from 'firebase/app-check';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  isFirebasePausedForReading,
  registerFirebaseIsolationDriver,
  runWithFirebaseNetworkEnabled,
} from './firebaseReadingIsolation';
import { recordFirestoreRead, recordFirestoreWrite } from './firebaseQuotaTracker';

// Wipe any cached client state from a previous Firebase project when switching projects
if (typeof window !== 'undefined' && window.localStorage) {
  try {
    const ACTIVE_PROJECT_KEY = 'nexora_active_firebase_project';
    const prevProject = window.localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (prevProject !== firebaseConfig.projectId) {
      const keysToPreserve = new Set([
        'nexora_theme',
        'nexora_language',
        'nexora_accent_preset',
        'nexora_accent_custom_hex',
        'nexora_accent_tokens_cache',
      ]);
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && !keysToPreserve.has(k) && (k.startsWith('nexora_') || k.startsWith('firebase:'))) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach((k) => window.localStorage.removeItem(k));
      window.sessionStorage?.clear();
      window.localStorage.setItem(ACTIVE_PROJECT_KEY, firebaseConfig.projectId);
    }
  } catch (err) {
    console.warn('[Firebase Migration] Storage cleanup notice:', err);
  }
}

// Initialize Firebase App
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Optional Firebase App Check (enabled automatically when a reCAPTCHA v3 site key is configured on web)
let _appCheck: AppCheck | null = null;
if (typeof window !== 'undefined' && !Capacitor.isNativePlatform()) {
  try {
    const metaEnv = (import.meta as any)?.env || {};
    const siteKey = String(
      metaEnv.VITE_FIREBASE_APP_CHECK_SITE_KEY ||
        (firebaseConfig as any).recaptchaSiteKey ||
        ''
    ).trim();
    if (siteKey) {
      _appCheck = initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(siteKey),
        isTokenAutoRefreshEnabled: true,
      });
    }
  } catch (err) {
    console.warn('[Firebase App Check] Initialization skipped:', err);
  }
}

export async function getAppCheckTokenSafe(): Promise<string | null> {
  if (isFirebasePausedForReading() || !_appCheck) return null;
  try {
    const result = await getAppCheckToken(_appCheck, false);
    return result?.token || null;
  } catch {
    return null;
  }
}

// Firebase Analytics (browser only, safe in WebViews)
export let analytics: Analytics | null = null;
if (typeof window !== 'undefined' && firebaseConfig.measurementId) {
  isSupported()
    .then((supported) => {
      if (supported) {
        analytics = getAnalytics(app);
        if (isFirebasePausedForReading()) {
          try {
            setAnalyticsCollectionEnabled(analytics, false);
          } catch {}
        }
      }
    })
    .catch(() => {});
}

// Firebase Storage
export const storage = getStorage(app);

// Firebase Auth — configure persistence synchronously BEFORE any listener attaches
// so persisted sessions in localStorage/IndexedDB restore immediately without race conditions.
// Keeping browserLocalPersistence first preserves existing logged-in sessions on web and Android WebView.
let firebaseAuth: Auth;
if (typeof window !== 'undefined') {
  try {
    firebaseAuth = initializeAuth(app, {
      persistence: [browserLocalPersistence, indexedDBLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    firebaseAuth = getAuth(app);
  }
} else {
  firebaseAuth = getAuth(app);
}
export const auth: Auth = firebaseAuth;

// Google Auth Provider
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Firestore Database:
// Use experimentalForceLongPolling in browser & native WebView runtimes so embedded iframes,
// buffering proxies, and mobile WebViews connect directly via HTTP long-polling without
// triggering a failing WebChannel streaming probe (Connection failed 1 times / unavailable).
const rawDatabaseId = (firebaseConfig.firestoreDatabaseId || '').trim();
const databaseId =
  rawDatabaseId.length > 0 && rawDatabaseId !== '(default)' ? rawDatabaseId : undefined;

const isBrowserRuntime = typeof window !== 'undefined';
const isNativeRuntime = isBrowserRuntime && Capacitor.isNativePlatform();
const isEmbeddedIframe = (() => {
  if (!isBrowserRuntime) return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();

const initFirestoreWithSettings = (
  settings: Parameters<typeof initializeFirestore>[1]
): Firestore =>
  databaseId ? initializeFirestore(app, settings, databaseId) : initializeFirestore(app, settings);

let firestoreDb: Firestore;
try {
  if (isNativeRuntime || isEmbeddedIframe) {
    try {
      firestoreDb = initFirestoreWithSettings({
        experimentalForceLongPolling: true,
        localCache: persistentLocalCache({ tabManager: persistentSingleTabManager({}) }),
        ignoreUndefinedProperties: true,
      });
    } catch {
      firestoreDb = initFirestoreWithSettings({
        experimentalForceLongPolling: true,
        localCache: memoryLocalCache(),
        ignoreUndefinedProperties: true,
      });
    }
  } else if (isBrowserRuntime) {
    try {
      firestoreDb = initFirestoreWithSettings({
        experimentalForceLongPolling: true,
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
        ignoreUndefinedProperties: true,
      });
    } catch {
      try {
        firestoreDb = initFirestoreWithSettings({
          experimentalForceLongPolling: true,
          localCache: persistentLocalCache({ tabManager: persistentSingleTabManager({}) }),
          ignoreUndefinedProperties: true,
        });
      } catch {
        firestoreDb = initFirestoreWithSettings({
          experimentalForceLongPolling: true,
          localCache: memoryLocalCache(),
          ignoreUndefinedProperties: true,
        });
      }
    }
  } else {
    firestoreDb = initFirestoreWithSettings({
      ignoreUndefinedProperties: true,
    });
  }
} catch {
  firestoreDb = databaseId ? getFirestore(app, databaseId) : getFirestore(app);
}
export const db = firestoreDb;

// Track Firestore network state and serialize transitions so redundant enableNetwork()
// calls never tear down/restart an already-active PersistentWriteStream (which triggers
// Firestore SDK internal assertion da08 when pending/cached writes are in flight).
let isFirestoreNetworkDisabled = false;
let networkTransitionChain: Promise<void> = Promise.resolve();

function safeDisableFirestoreNetwork(): Promise<void> {
  networkTransitionChain = networkTransitionChain
    .then(async () => {
      if (isFirestoreNetworkDisabled) return;
      isFirestoreNetworkDisabled = true;
      try {
        await disableNetwork(db);
      } catch {
        isFirestoreNetworkDisabled = false;
      }
    })
    .catch(() => {});
  return networkTransitionChain;
}

function safeEnableFirestoreNetwork(): Promise<void> {
  networkTransitionChain = networkTransitionChain
    .then(async () => {
      if (!isFirestoreNetworkDisabled) return;
      isFirestoreNetworkDisabled = false;
      try {
        await enableNetwork(db);
      } catch {
        isFirestoreNetworkDisabled = true;
      }
    })
    .catch(() => {});
  return networkTransitionChain;
}

if (isBrowserRuntime) {
  registerFirebaseIsolationDriver({
    pause: async () => {
      if (analytics) {
        try {
          setAnalyticsCollectionEnabled(analytics, false);
        } catch {}
      }
      if (_appCheck) {
        try {
          setTokenAutoRefreshEnabled(_appCheck, false);
        } catch {}
      }
      await safeDisableFirestoreNetwork();
    },
    resume: async () => {
      await safeEnableFirestoreNetwork();
      if (analytics) {
        try {
          setAnalyticsCollectionEnabled(analytics, true);
        } catch {}
      }
      if (_appCheck) {
        try {
          setTokenAutoRefreshEnabled(_appCheck, true);
        } catch {}
      }
    },
  });
}

export function formatFirestoreErrorMessage(err: unknown, fallbackBn: string): string {
  const code = typeof (err as any)?.code === 'string' ? (err as any).code : '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');

  if (code === 'permission-denied') {
    const email = auth.currentUser?.email ? ` (${auth.currentUser.email})` : '';
    const isVerified = Boolean(auth.currentUser?.emailVerified);
    return isVerified
      ? `অনুমতি প্রত্যাখ্যাত হয়েছে (permission-denied)${email}: আপনার অ্যাকাউন্ট ভেরিফাইড, তবে Firebase Security Rule বা ডেটা ফরম্যাট/সেশন টোকেন যাচাইয়ে অনুরোধটি আটকে গেছে। পেজ রিফ্রেশ করে আবার চেষ্টা করুন।`
      : `অনুমতি নেই (permission-denied)${email}: Firebase-এ এই ডেটা সংরক্ষণ করতে ভেরিফাইড অ্যাডমিন অ্যাকাউন্ট দিয়ে লগইন করুন।`;
  }
  if (code === 'unauthenticated') {
    return 'সেশন মেয়াদোত্তীর্ণ বা লগইন নেই (unauthenticated): পুনরায় লগইন করে চেষ্টা করুন।';
  }
  if (code === 'unavailable' || rawMessage.toLowerCase().includes('offline')) {
    return 'Firebase সার্ভারে সংযোগ পাওয়া যায়নি (unavailable): ইন্টারনেট সংযোগ যাচাই করে আবার চেষ্টা করুন।';
  }
  if (code === 'deadline-exceeded') {
    return 'সার্ভার রেসপন্স সময়সীমা অতিক্রম করেছে (deadline-exceeded): অনুগ্রহ করে পুনরায় চেষ্টা করুন।';
  }
  if (code === 'resource-exhausted' || rawMessage.toLowerCase().includes('quota exceeded')) {
    return 'Firebase Firestore-এর দৈনিক কোটা শেষ হয়ে গেছে (resource-exhausted / Quota exceeded)। কোটা রিসেট না হওয়া পর্যন্ত (সাধারণত পরের দিন) অথবা Firebase Console-এ Blaze প্ল্যান চালু না করা পর্যন্ত নতুন আপডেট সংরক্ষণ বা পড়া যাবে না।';
  }
  if (code === 'invalid-argument') {
    return `ডেটা ফরম্যাট ত্রুটি (invalid-argument): ${rawMessage || fallbackBn}`;
  }
  if (code) {
    return `[${code}] ${rawMessage || fallbackBn}`;
  }
  return rawMessage || fallbackBn;
}

/**
 * Waits for Firestore pending writes to actually flush to the backend server and optionally
 * verifies the written document via getDocFromServer so APK UI never fakes success offline.
 */
export async function confirmFirestoreWrite(options?: {
  timeoutMs?: number;
  verifyDocRef?: DocumentReference;
  requireServerSnapExists?: boolean;
}): Promise<DocumentSnapshot | undefined> {
  const timeoutMs = options?.timeoutMs ?? 15000;

  const raceWithTimeout = async <T,>(promise: Promise<T>, label: string): Promise<T> => {
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => {
        const reportedOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const timeoutErr = new Error(
          reportedOffline
            ? 'ডিভাইস অফলাইনে রয়েছে। ইন্টারনেট সংযোগ চালু করে আবার চেষ্টা করুন।'
            : `Firebase সার্ভারে ডেটা সিঙ্ক নিশ্চিত হয়নি (${label}, সময়সীমা অতিক্রম)। ইন্টারনেট সংযোগ যাচাই করে আবার চেষ্টা করুন।`
        );
        (timeoutErr as any).code = 'unavailable';
        reject(timeoutErr);
      }, timeoutMs);
    });
    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }
  };

  // Ensure Firestore network is active (e.g. if e-book reading isolation paused it)
  // without stalling behind unrelated stale IndexedDB queued writes when verifying a specific doc.
  return await runWithFirebaseNetworkEnabled(async () => {
    await safeEnableFirestoreNetwork();

    if (options?.verifyDocRef) {
      let serverSnap = await raceWithTimeout(
        getDocFromServer(options.verifyDocRef),
        'server-verify'
      );

      // On slow mobile/WebView networks, give the local write one brief retry if server read ran early
      if (options.requireServerSnapExists && !serverSnap.exists()) {
        await raceWithTimeout(waitForPendingWrites(db), 'pending-writes').catch(() => {});
        serverSnap = await raceWithTimeout(
          getDocFromServer(options.verifyDocRef),
          'server-verify-retry'
        );
      }

      if (options.requireServerSnapExists && !serverSnap.exists()) {
        const notPersistedErr = new Error('সার্ভারে ডকুমেন্ট সংরক্ষণ নিশ্চিত করা যায়নি।');
        (notPersistedErr as any).code = 'aborted';
        throw notPersistedErr;
      }
      return serverSnap;
    }

    await raceWithTimeout(waitForPendingWrites(db), 'pending-writes');
    recordFirestoreWrite();
    return undefined;
  });
}

// Validate initial Firestore server connection on boot with resilient retry
async function testConnection() {
  if (typeof window === 'undefined') return;
  if (isFirebasePausedForReading()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const isClientOfflineError = (err: unknown): boolean => {
    if (!(err instanceof Error)) return false;
    const msg = err.message.toLowerCase();
    const code = (err as { code?: string }).code;
    return msg.includes('the client is offline') || code === 'unavailable';
  };

  const checkServer = () => getDocFromServer(doc(db, 'test', 'connection'));
  const retryDelaysMs = [2500, 5000, 7500];

  try {
    if (isFirebasePausedForReading()) return;
    await checkServer();
    return;
  } catch (initialError) {
    if (!isClientOfflineError(initialError)) {
      // Server responded (e.g. permission-denied for test/connection), so backend is reachable.
      return;
    }
  }

  for (let i = 0; i < retryDelaysMs.length; i++) {
    if (isFirebasePausedForReading()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    await new Promise((resolve) => window.setTimeout(resolve, retryDelaysMs[i]));
    if (isFirebasePausedForReading()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    try {
      if (isFirebasePausedForReading()) return;
      await safeEnableFirestoreNetwork();
      await checkServer();
      return;
    } catch (retryError) {
      if (!isClientOfflineError(retryError)) {
        // Server responded cleanly on retry.
        return;
      }
      const isLastAttempt = i === retryDelaysMs.length - 1;
      if (
        isLastAttempt &&
        retryError instanceof Error &&
        retryError.message.includes('the client is offline') &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        console.error('Please check your Firebase configuration.');
      }
    }
  }
}

if (typeof window !== 'undefined') {
  window.setTimeout(() => {
    void testConnection();
  }, 1200);
  window.addEventListener('online', () => {
    if (!isFirebasePausedForReading()) {
      void safeEnableFirestoreNetwork();
      void testConnection();
    }
  });
}

export default app;


