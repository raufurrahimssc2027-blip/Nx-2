import { useEffect, useRef, useCallback } from 'react';
import { recordLearningActivity } from '../lib/activityTrackerService';

interface UseLearningTimeTrackerOptions {
  userId?: string | null;
  type: 'video' | 'slide' | 'content';
  isActive: boolean; // e.g., isPlaying for video, or isDocumentOpen for slide
  courseId?: string;
  itemId?: string;
}

export function useLearningTimeTracker({
  userId,
  type,
  isActive,
  courseId,
  itemId,
}: UseLearningTimeTrackerOptions) {
  const bufferedSecondsRef = useRef<number>(0);
  const isTabVisibleRef = useRef<boolean>(typeof document !== 'undefined' ? !document.hidden : true);
  const lastUserInteractionTimeRef = useRef<number>(Date.now());
  const intervalIdRef = useRef<any>(null);

  // Flush accumulated seconds to Firebase
  const flushTime = useCallback(async () => {
    if (!userId || bufferedSecondsRef.current <= 0) return;
    const secondsToFlush = bufferedSecondsRef.current;
    bufferedSecondsRef.current = 0;
    try {
      await recordLearningActivity(userId, type, secondsToFlush);
    } catch (e) {
      console.warn('[useLearningTimeTracker] Flush notice:', e);
    }
  }, [userId, type]);

  // Track user interactions to avoid runaway counting when idle
  useEffect(() => {
    const handleUserInteraction = () => {
      lastUserInteractionTimeRef.current = Date.now();
    };

    window.addEventListener('mousemove', handleUserInteraction, { passive: true });
    window.addEventListener('touchstart', handleUserInteraction, { passive: true });
    window.addEventListener('keydown', handleUserInteraction, { passive: true });
    window.addEventListener('click', handleUserInteraction, { passive: true });

    return () => {
      window.removeEventListener('mousemove', handleUserInteraction);
      window.removeEventListener('touchstart', handleUserInteraction);
      window.removeEventListener('keydown', handleUserInteraction);
      window.removeEventListener('click', handleUserInteraction);
    };
  }, []);

  // Track document visibility
  useEffect(() => {
    const handleVisibilityChange = () => {
      isTabVisibleRef.current = !document.hidden;
      if (document.hidden) {
        // Tab hidden or app backgrounded - flush accumulated seconds and pause
        flushTime();
      } else {
        lastUserInteractionTimeRef.current = Date.now();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', flushTime);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', flushTime);
      flushTime();
    };
  }, [flushTime]);

  // Main 1-second counting loop
  useEffect(() => {
    if (!userId || !isActive) {
      if (intervalIdRef.current) {
        clearInterval(intervalIdRef.current);
        intervalIdRef.current = null;
      }
      flushTime();
      return;
    }

    intervalIdRef.current = setInterval(() => {
      // Guard 1: Must be tab visible
      if (!isTabVisibleRef.current) return;

      // Guard 2: Idle detection (for slides, if no interaction for > 3 minutes, pause)
      if (type === 'slide') {
        const idleDurationMs = Date.now() - lastUserInteractionTimeRef.current;
        if (idleDurationMs > 3 * 60 * 1000) {
          return;
        }
      }

      bufferedSecondsRef.current += 1;

      // Flush every 120 seconds (still flushes immediately on hide/pause/unmount/beforeunload)
      if (bufferedSecondsRef.current >= 120) {
        flushTime();
      }
    }, 1000);

    return () => {
      if (intervalIdRef.current) {
        clearInterval(intervalIdRef.current);
        intervalIdRef.current = null;
      }
      flushTime();
    };
  }, [userId, isActive, type, flushTime]);

  return {
    flushTime,
  };
}
