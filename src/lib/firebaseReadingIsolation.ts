/**
 * Reference-counted Firebase network isolation controller for active e-book
 * reading sessions.
 *
 * Intentionally imports ZERO Firebase SDK modules so the reader component tree
 * remains completely decoupled from Firebase and this state machine can be
 * tested cleanly in Node.
 *
 * Lifecycle:
 * - `src/lib/firebase.ts` registers the pause/resume driver once at startup
 *   (calling `disableNetwork(db)` / `enableNetwork(db)`, pausing Analytics
 *   collection, and pausing App Check token auto-refresh).
 * - While `<NexoraEbookReader />` is mounted (after initial metadata + PDF URL
 *   retrieval finishes), it calls `enterFirebaseReadingIsolation()`, closing
 *   Firestore background listeners/long-polling and pausing periodic timers
 *   across the app so ZERO Firebase network requests occur during reading.
 * - Explicit user-initiated actions while on `EbookDetailsView` (e.g., claiming
 *   a free book, opening the purchase modal, opening Nexora AI chat, or loading
 *   the initial source for another book) use `suspendFirebaseReadingIsolation()`
 *   or `runWithFirebaseNetworkEnabled()` to temporarily re-enable Firebase.
 */

export interface FirebaseIsolationDriver {
  pause: () => Promise<void> | void;
  resume: () => Promise<void> | void;
}

export interface FirebaseReadingIsolationController {
  isPaused: () => boolean;
  enter: () => () => void;
  suspend: () => () => void;
  runWithNetworkEnabled: <T>(fn: () => Promise<T>) => Promise<T>;
  reset: () => void;
  subscribe: (listener: (paused: boolean) => void) => () => void;
  registerDriver: (driver: FirebaseIsolationDriver) => () => void;
  getState: () => { activeCount: number; suspendCount: number; paused: boolean; appliedPaused: boolean };
  waitForIdle: () => Promise<void>;
}

export function createFirebaseReadingIsolationController(options?: {
  resumeDelayMs?: number;
}): FirebaseReadingIsolationController {
  const resumeDelayMs = Math.max(0, options?.resumeDelayMs ?? 45);
  let activeCount = 0;
  let suspendCount = 0;
  let driver: FirebaseIsolationDriver | null = null;
  let appliedPaused = false;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  let transitionChain: Promise<void> = Promise.resolve();
  const listeners = new Set<(paused: boolean) => void>();

  const computePaused = () => activeCount > 0 && suspendCount === 0;
  let lastNotifiedPaused = false;

  const notify = (paused: boolean) => {
    if (paused === lastNotifiedPaused) return;
    lastNotifiedPaused = paused;
    listeners.forEach((fn) => {
      try {
        fn(paused);
      } catch {
        // Isolate subscriber errors
      }
    });
  };

  const clearResumeTimer = () => {
    if (resumeTimer !== null) {
      clearTimeout(resumeTimer);
      resumeTimer = null;
    }
  };

  const enqueueApply = (targetPaused: boolean) => {
    transitionChain = transitionChain
      .then(async () => {
        if (!driver) return;
        // Re-check latest desired state so stale queued flips are skipped cleanly
        const currentDesired = computePaused();
        if (currentDesired !== targetPaused) return;
        if (appliedPaused === targetPaused) return;
        appliedPaused = targetPaused;
        if (targetPaused) {
          await driver.pause();
        } else {
          await driver.resume();
        }
      })
      .catch(() => {
        // Keep transition chain healthy even if a driver call fails
      });
  };

  const sync = (immediateResume = false) => {
    const desired = computePaused();
    notify(desired);

    if (desired) {
      clearResumeTimer();
      enqueueApply(true);
      return;
    }

    if (immediateResume || resumeDelayMs === 0) {
      clearResumeTimer();
      enqueueApply(false);
      return;
    }

    if (resumeTimer === null && appliedPaused) {
      resumeTimer = setTimeout(() => {
        resumeTimer = null;
        if (!computePaused()) {
          enqueueApply(false);
        }
      }, resumeDelayMs);
    } else if (!appliedPaused) {
      clearResumeTimer();
    }
  };

  const enter = (): (() => void) => {
    let released = false;
    activeCount += 1;
    sync(false);
    return () => {
      if (released) return;
      released = true;
      activeCount = Math.max(0, activeCount - 1);
      sync(false);
    };
  };

  const suspend = (): (() => void) => {
    let released = false;
    suspendCount += 1;
    sync(true);
    return () => {
      if (released) return;
      released = true;
      suspendCount = Math.max(0, suspendCount - 1);
      sync(false);
    };
  };

  const runWithNetworkEnabled = async <T>(fn: () => Promise<T>): Promise<T> => {
    const resumeIsolation = suspend();
    try {
      await transitionChain;
      return await fn();
    } finally {
      resumeIsolation();
    }
  };

  const reset = () => {
    clearResumeTimer();
    activeCount = 0;
    suspendCount = 0;
    notify(false);
    enqueueApply(false);
  };

  const subscribe = (listener: (paused: boolean) => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const registerDriver = (nextDriver: FirebaseIsolationDriver): (() => void) => {
    driver = nextDriver;
    appliedPaused = false;
    if (computePaused()) {
      clearResumeTimer();
      enqueueApply(true);
    }
    return () => {
      if (driver === nextDriver) {
        driver = null;
      }
    };
  };

  return {
    isPaused: computePaused,
    enter,
    suspend,
    runWithNetworkEnabled,
    reset,
    subscribe,
    registerDriver,
    getState: () => ({
      activeCount,
      suspendCount,
      paused: computePaused(),
      appliedPaused,
    }),
    waitForIdle: () => transitionChain,
  };
}

const defaultController = createFirebaseReadingIsolationController();

export const isFirebasePausedForReading = defaultController.isPaused;
export const enterFirebaseReadingIsolation = defaultController.enter;
export const suspendFirebaseReadingIsolation = defaultController.suspend;
export const runWithFirebaseNetworkEnabled = defaultController.runWithNetworkEnabled;
export const resetFirebaseReadingIsolation = defaultController.reset;
export const subscribeFirebaseReadingIsolation = defaultController.subscribe;
export const registerFirebaseIsolationDriver = defaultController.registerDriver;
