import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAnalytics, isSupported, type Analytics } from 'firebase/analytics';
import {
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  browserLocalPersistence,
} from 'firebase/auth';
import { initializeFirestore, getFirestore, doc, getDocFromServer, type Firestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

if (typeof window !== 'undefined' && window.localStorage) {
  try {
    const ACTIVE_PROJECT_KEY = 'nexora_active_firebase_project';
    const prevProject = window.localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (prevProject !== firebaseConfig.projectId) {
      const keysToPreserve = new Set(['nexora_theme', 'nexora_language']);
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
    console.warn('[Admin Firebase Migration] Storage cleanup notice:', err);
  }
}

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

export let analytics: Analytics | null = null;
if (typeof window !== 'undefined' && firebaseConfig.measurementId) {
  isSupported()
    .then((supported) => {
      if (supported) {
        analytics = getAnalytics(app);
      }
    })
    .catch(() => {});
}

export const storage = getStorage(app);
export const auth = getAuth(app);

if (typeof window !== 'undefined') {
  setPersistence(auth, browserLocalPersistence).catch((err) => {
    console.warn('[Admin Firebase Auth] Persistence initialization notice:', err);
  });
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const databaseId =
  firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId.trim().length > 0
    ? firebaseConfig.firestoreDatabaseId
    : '(default)';

let firestoreDb: Firestore;
try {
  firestoreDb = initializeFirestore(
    app,
    {
      experimentalAutoDetectLongPolling: true,
      ignoreUndefinedProperties: true,
    },
    databaseId
  );
} catch {
  firestoreDb = getFirestore(app, databaseId);
}
export const db = firestoreDb;

async function testConnection() {
  if (typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const checkServer = () => getDocFromServer(doc(db, 'test', 'connection'));
  try {
    await checkServer();
  } catch (error) {
    const isOfflineErr =
      error instanceof Error &&
      (error.message.includes('the client is offline') ||
        (error as { code?: string }).code === 'unavailable');

    if (isOfflineErr && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      await new Promise((resolve) => window.setTimeout(resolve, 2500));
      try {
        await checkServer();
      } catch (retryError) {
        if (
          retryError instanceof Error &&
          retryError.message.includes('the client is offline') &&
          (typeof navigator === 'undefined' || navigator.onLine !== false)
        ) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
  }
}

if (typeof window !== 'undefined') {
  window.setTimeout(() => {
    void testConnection();
  }, 800);
}

export default app;


