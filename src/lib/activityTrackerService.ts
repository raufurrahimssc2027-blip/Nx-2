import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  onSnapshot,
  serverTimestamp,
  increment,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { isFirebasePausedForReading } from './firebaseReadingIsolation';
import { scheduleDailyStreakSystemReminder } from './nativeNotificationService';

export interface DailyLearningActivity {
  id: string; // `${userId}_${dateStr}`
  userId: string;
  date: string; // YYYY-MM-DD
  totalSeconds: number;
  totalMinutes?: number;
  totalHours?: number;
  videoSeconds: number;
  slideSeconds: number;
  contentSeconds: number;
  lastUpdated?: string;
}

export interface DayActivityItem {
  date: string; // YYYY-MM-DD
  dayNameBn: string; // 'রবি', 'সোম', etc.
  dayNameEn: string; // 'Sun', 'Mon', etc.
  fullLabel: string; // 'রবি (Sun)'
  isToday: boolean;
  seconds: number;
  hours: number;
  formattedDuration: string;
}

/** Formats a date to YYYY-MM-DD in local time */
export function getLocalDateString(d: Date = new Date()): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const BENGALI_DAY_NAMES = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'];
const ENGLISH_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Returns an array of the last 7 calendar days starting from 6 days ago up to today */
export function getLast7CalendarDays(): DayActivityItem[] {
  const result: DayActivityItem[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);

    const dateStr = getLocalDateString(d);
    const dayOfWeek = d.getDay(); // 0 = Sunday, 1 = Monday, etc.
    const bnName = BENGALI_DAY_NAMES[dayOfWeek];
    const enName = ENGLISH_DAY_NAMES[dayOfWeek];

    result.push({
      date: dateStr,
      dayNameBn: bnName,
      dayNameEn: enName,
      fullLabel: `${bnName} (${enName})`,
      isToday: i === 0,
      seconds: 0,
      hours: 0,
      formattedDuration: '0h',
    });
  }

  return result;
}

/** Local storage cache key for optimistic offline/real-time updates */
function getLocalCacheKey(userId: string, dateStr: string): string {
  return `nx_learning_${userId}_${dateStr}`;
}

/** Get cached seconds from local storage */
export function getLocalCachedActivity(userId: string, dateStr: string): { totalSeconds: number; videoSeconds: number; slideSeconds: number } {
  try {
    const key = getLocalCacheKey(userId, dateStr);
    const stored = localStorage.getItem(key);
    if (stored) {
      const parsed = JSON.parse(stored);
      return {
        totalSeconds: Number(parsed.totalSeconds) || 0,
        videoSeconds: Number(parsed.videoSeconds) || 0,
        slideSeconds: Number(parsed.slideSeconds) || 0,
      };
    }
  } catch {}
  return { totalSeconds: 0, videoSeconds: 0, slideSeconds: 0 };
}

/** Save to local storage cache */
function setLocalCachedActivity(userId: string, dateStr: string, data: { totalSeconds: number; videoSeconds: number; slideSeconds: number }) {
  try {
    const key = getLocalCacheKey(userId, dateStr);
    localStorage.setItem(key, JSON.stringify(data));
  } catch {}
}

/** Record learning duration to Firestore and local storage */
export async function recordLearningActivity(
  userId: string,
  type: 'video' | 'slide' | 'content',
  durationSeconds: number
): Promise<void> {
  if (!userId || durationSeconds <= 0) return;

  const validSeconds = Math.min(Math.round(durationSeconds), 7200); // Guard against runaway timers
  if (validSeconds <= 0) return;

  const todayStr = getLocalDateString();
  const docId = `${userId}_${todayStr}`;
  const docRef = doc(db, 'userDailyActivity', docId);

  // Update local cache immediately
  const currentLocal = getLocalCachedActivity(userId, todayStr);
  const updatedTotal = currentLocal.totalSeconds + validSeconds;
  const updatedVideo = currentLocal.videoSeconds + (type === 'video' ? validSeconds : 0);
  const updatedSlide = currentLocal.slideSeconds + (type === 'slide' ? validSeconds : 0);
  setLocalCachedActivity(userId, todayStr, {
    totalSeconds: updatedTotal,
    videoSeconds: updatedVideo,
    slideSeconds: updatedSlide,
  });

  // Dispatch custom window event so UI can update instantly
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('nx-learning-time-updated', {
        detail: { userId, date: todayStr, addedSeconds: validSeconds, type },
      })
    );
  }

  // Persist to Firestore (deferred to local cache only while e-book reader isolates Firebase)
  if (isFirebasePausedForReading()) return;
  try {
    const updatePayload: Record<string, any> = {
      userId,
      date: todayStr,
      totalSeconds: increment(validSeconds),
      lastUpdated: new Date().toISOString(),
      updatedAtServer: serverTimestamp(),
    };

    if (type === 'video') {
      updatePayload.videoSeconds = increment(validSeconds);
    } else if (type === 'slide') {
      updatePayload.slideSeconds = increment(validSeconds);
    } else {
      updatePayload.contentSeconds = increment(validSeconds);
    }

    await setDoc(docRef, updatePayload, { merge: true });

    // Also update the canonical lifetime totalStudySeconds in the user profile document atomically
    const userRef = doc(db, 'users', userId);
    await updateDoc(userRef, {
      totalStudySeconds: increment(validSeconds),
      updatedAt: new Date().toISOString(),
    }).catch((err) => {
      console.warn('[ActivityTracker] Failed to update user canonical totalStudySeconds:', err);
    });

    // If today's goal is met (>= 30 mins / 1800s), reschedule streak reminder starting tomorrow
    if (updatedTotal >= 1800) {
      void scheduleDailyStreakSystemReminder({
        enabled: true,
        isCompletedToday: true,
      }).catch(() => {});
    }
  } catch (err) {
    console.warn('[ActivityTracker] Firestore save notice:', err);
  }
}

/** Format seconds to a clean display string (e.g., '1.5h', '45m', or '0h') */
export function formatLearningDuration(seconds: number, compact: boolean = false): string {
  if (!seconds || seconds <= 0) return '0h';
  const hours = seconds / 3600;

  if (hours >= 1) {
    // If exact whole hours, e.g. 1h, 2h, else 1.2h
    const rounded = Math.round(hours * 10) / 10;
    return `${rounded}h`;
  }

  const minutes = Math.round(seconds / 60);
  if (minutes < 1) {
    return compact ? '<1m' : '১ মিনিট';
  }
  return `${minutes}m`;
}

/** Format seconds to full localized label, e.g., '১ ঘণ্টা ১৫ মিনিট' or '45 মিনিট' */
export function formatFullLearningDurationBn(seconds: number): string {
  if (!seconds || seconds <= 0) return '০ মিনিট';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);

  if (h > 0 && m > 0) {
    return `${h} ঘণ্টা ${m} মিনিট`;
  }
  if (h > 0) {
    return `${h} ঘণ্টা`;
  }
  return `${m} মিনিট`;
}

/** Subscribe to real-time updates for a student's last 7 days of learning activity */
export function subscribeToLast7DaysActivity(
  userId: string,
  onUpdate: (days: DayActivityItem[], totalSecondsThisWeek: number, totalAllTimeSeconds: number) => void
): () => void {
  if (!userId) {
    const baseDays = getLast7CalendarDays();
    onUpdate(baseDays, 0, 0);
    return () => {};
  }

  const baseDays = getLast7CalendarDays();
  const dateList = baseDays.map((d) => d.date);
  const minDate = dateList[0];

  // Prepare fallback initial state using local cached data
  let currentActivityMap: Record<string, number> = {};
  dateList.forEach((dateStr) => {
    const cached = getLocalCachedActivity(userId, dateStr);
    currentActivityMap[dateStr] = cached.totalSeconds;
  });

  const broadcastDays = () => {
    const freshDays = getLast7CalendarDays().map((d) => {
      const secs = currentActivityMap[d.date] || 0;
      const hrs = Math.round((secs / 3600) * 10) / 10;
      return {
        ...d,
        seconds: secs,
        hours: hrs,
        formattedDuration: formatLearningDuration(secs),
      };
    });

    const weeklySecs = freshDays.reduce((sum, d) => sum + d.seconds, 0);
    const allSecs = Object.values(currentActivityMap).reduce((sum, s) => sum + s, 0);
    onUpdate(freshDays, weeklySecs, allSecs);
  };

  // Immediate initial broadcast
  broadcastDays();

  // Firestore query for student's activities from minDate onwards
  const actQuery = query(
    collection(db, 'userDailyActivity'),
    where('userId', '==', userId),
    where('date', '>=', minDate)
  );

  const unsubscribeFirestore = onSnapshot(
    actQuery,
    (snapshot) => {
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data.date && typeof data.totalSeconds === 'number') {
          currentActivityMap[data.date] = Math.max(data.totalSeconds, currentActivityMap[data.date] || 0);
        }
      });
      broadcastDays();
    },
    (err) => {
      console.warn('[ActivityTracker] Snapshot listener notice:', err);
      broadcastDays();
    }
  );

  // Also listen for local active session broadcasts
  const handleLocalUpdate = (e: Event) => {
    const customEvent = e as CustomEvent<{ userId: string; date: string; addedSeconds: number }>;
    if (customEvent.detail?.userId === userId) {
      const d = customEvent.detail.date;
      currentActivityMap[d] = (currentActivityMap[d] || 0) + customEvent.detail.addedSeconds;
      broadcastDays();
    }
  };

  window.addEventListener('nx-learning-time-updated', handleLocalUpdate);

  return () => {
    unsubscribeFirestore();
    window.removeEventListener('nx-learning-time-updated', handleLocalUpdate);
  };
}

/** Get student's all-time real total study seconds */
export async function fetchStudentAllTimeStudySeconds(userId: string): Promise<number> {
  if (!userId) return 0;
  try {
    const actQuery = query(collection(db, 'userDailyActivity'), where('userId', '==', userId));
    const snapshot = await getDocs(actQuery);
    let total = 0;
    snapshot.forEach((d) => {
      const data = d.data();
      if (typeof data.totalSeconds === 'number') {
        total += data.totalSeconds;
      }
    });
    return total;
  } catch (e) {
    console.warn('[ActivityTracker] fetch all-time error:', e);
    return 0;
  }
}
