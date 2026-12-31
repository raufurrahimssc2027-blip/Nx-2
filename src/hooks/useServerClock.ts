import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { fetchAuthoritativeServerTimeMs } from '../lib/studentExamService';
import type { StudentExamSummary } from '../types';

const MAX_TIMEOUT_MS = 2_147_483_000; // safe 32-bit signed int ceiling for setTimeout

/**
 * Tracks authoritative server time without relying on the user's device clock.
 * Automatically schedules an exact boundary tick whenever any displayed exam
 * is about to transition from upcoming -> live or live -> ended, and re-syncs
 * whenever the tab/app regains focus or becomes visible.
 */
export function useServerClock(exams: StudentExamSummary[]) {
  const offsetMsRef = useRef<number>(0);
  const [serverNowMs, setServerNowMs] = useState<number>(() => Date.now());

  const syncFromServerMs = useCallback((authoritativeMs: number) => {
    if (typeof authoritativeMs === 'number' && Number.isFinite(authoritativeMs)) {
      offsetMsRef.current = authoritativeMs - Date.now();
      setServerNowMs(authoritativeMs);
    }
  }, []);

  const refreshServerTime = useCallback(async () => {
    try {
      const authoritativeMs = await fetchAuthoritativeServerTimeMs();
      syncFromServerMs(authoritativeMs);
    } catch {
      // Keep last known server offset if offline
      setServerNowMs(Date.now() + offsetMsRef.current);
    }
  }, [syncFromServerMs]);

  // Initial sync + re-sync on app reopen / tab visibility / window focus
  useEffect(() => {
    let active = true;
    void refreshServerTime();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && active) {
        void refreshServerTime();
      }
    };
    const handleFocus = () => {
      if (active) void refreshServerTime();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    let capRemove: (() => void) | undefined;
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive && active) {
        void refreshServerTime();
      }
    })
      .then((handle) => {
        if (active) capRemove = () => void handle.remove();
        else void handle.remove();
      })
      .catch(() => {
        // Web browser / non-Capacitor runtime
      });

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      if (capRemove) capRemove();
    };
  }, [refreshServerTime]);

  // Schedule an exact timer at the nearest exam start/end boundary so UI updates automatically
  useEffect(() => {
    if (!exams || exams.length === 0) return;

    const currentServerNow = Date.now() + offsetMsRef.current;
    let nextBoundaryMs = Infinity;

    for (const exam of exams) {
      const startMs = new Date(exam.startDateTime || '').getTime();
      const endMs = new Date(exam.endDateTime || '').getTime();
      if (Number.isFinite(startMs) && startMs > currentServerNow && startMs < nextBoundaryMs) {
        nextBoundaryMs = startMs;
      }
      if (Number.isFinite(endMs) && endMs > currentServerNow && endMs < nextBoundaryMs) {
        nextBoundaryMs = endMs;
      }
    }

    if (!Number.isFinite(nextBoundaryMs)) return;

    const delayMs = Math.min(
      MAX_TIMEOUT_MS,
      Math.max(200, nextBoundaryMs - currentServerNow + 150)
    );
    const timer = window.setTimeout(() => {
      setServerNowMs(Date.now() + offsetMsRef.current);
      // Verify the boundary against the server clock in case device drifted slightly
      void refreshServerTime();
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [exams, serverNowMs, refreshServerTime]);

  return { serverNowMs, syncFromServerMs, refreshServerTime };
}
