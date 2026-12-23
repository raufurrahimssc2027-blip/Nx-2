import { doc, getDoc, setDoc, updateDoc, collection, query, where, getDocs, increment } from 'firebase/firestore';
import { db } from './firebase';
import { isFirebasePausedForReading } from './firebaseReadingIsolation';
import { scheduleDailyStreakSystemReminder } from './nativeNotificationService';

export interface StreakData {
  currentStreak: number;
  longestStreak: number;
  lastCompletedDate: string; // YYYY-MM-DD local date
  weeklyCompletion: { [dateStr: string]: boolean }; // YYYY-MM-DD -> boolean
  milestones: { [key: string]: boolean }; // "3": true, etc.
  notificationEnabled: boolean;
  reminderTime: string; // e.g. "19:00"
}

export const DEFAULT_STREAK: StreakData = {
  currentStreak: 0,
  longestStreak: 0,
  lastCompletedDate: '',
  weeklyCompletion: {},
  milestones: {
    '3': false,
    '7': false,
    '14': false,
    '30': false,
    '60': false,
    '100': false,
  },
  notificationEnabled: true,
  reminderTime: '19:00',
};

// Formats a date to YYYY-MM-DD in local time
export function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Parses local date string to local Date object
export function parseLocalDate(dateStr: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(year, month - 1, day);
}

// Gets the next local calendar date
export function getNextLocalDate(dateStr: string): string {
  const date = parseLocalDate(dateStr);
  date.setDate(date.getDate() + 1);
  return getLocalDateString(date);
}

// Checks if nextStr is exactly 1 day after prevStr
export function isConsecutiveDate(prevStr: string, nextStr: string): boolean {
  return getNextLocalDate(prevStr) === nextStr;
}

// Checks if dateStr is yesterday compared to todayStr
export function isYesterday(dateStr: string, todayStr: string): boolean {
  if (!dateStr || !todayStr) return false;
  return getNextLocalDate(dateStr) === todayStr;
}

/**
 * Calculates current and longest streak stats from raw daily study activity records.
 * Returns derived timezone-safe data.
 */
export function calculateStreakStats(
  dateMap: Record<string, number>,
  dailyGoalSeconds: number
): {
  currentStreak: number;
  longestStreak: number;
  eligibleDates: string[];
} {
  // Filter and sort the dates where the goal was met
  const eligibleDates = Object.keys(dateMap)
    .filter((d) => dateMap[d] >= dailyGoalSeconds)
    .sort();

  if (eligibleDates.length === 0) {
    return { currentStreak: 0, longestStreak: 0, eligibleDates: [] };
  }

  // Calculate longest streak historically
  let maxStreak = 0;
  let runningStreak = 0;
  let prevDateStr: string | null = null;

  for (const dateStr of eligibleDates) {
    if (prevDateStr === null) {
      runningStreak = 1;
    } else if (isConsecutiveDate(prevDateStr, dateStr)) {
      runningStreak++;
    } else {
      runningStreak = 1;
    }
    maxStreak = Math.max(maxStreak, runningStreak);
    prevDateStr = dateStr;
  }

  // Calculate current active streak
  let currentStreak = 0;
  const todayStr = getLocalDateString(new Date());
  const yesterdayStr = getLocalDateString(new Date(Date.now() - 86400000));

  const hasToday = eligibleDates.includes(todayStr);
  const hasYesterday = eligibleDates.includes(yesterdayStr);

  if (hasToday || hasYesterday) {
    let checkDateStr = hasToday ? todayStr : yesterdayStr;
    currentStreak = 1;

    while (true) {
      const checkDate = parseLocalDate(checkDateStr);
      checkDate.setDate(checkDate.getDate() - 1);
      const prevExpectedStr = getLocalDateString(checkDate);

      if (eligibleDates.includes(prevExpectedStr)) {
        currentStreak++;
        checkDateStr = prevExpectedStr;
      } else {
        break;
      }
    }
  }

  return {
    currentStreak,
    longestStreak: Math.max(maxStreak, currentStreak),
    eligibleDates,
  };
}

/**
 * Loads student streak data, dynamically calculating the streak stats in real-time from userDailyActivity.
 */
export async function getStreakData(uid: string, dailyGoalSeconds: number = 1800): Promise<StreakData> {
  if (!uid) return DEFAULT_STREAK;

  const localKey = `nexora_streak_${uid}`;
  const savedLocal = localStorage.getItem(localKey);
  let metadata: Partial<StreakData> = {};

  if (savedLocal) {
    try {
      metadata = JSON.parse(savedLocal);
    } catch {}
  }

  try {
    // 1. Load notification settings and milestone markers
    const docRef = doc(db, 'users', uid, 'progress', 'streak_data');
    const docSnap = await getDoc(docRef);

    if (docSnap.exists()) {
      metadata = { ...metadata, ...docSnap.data() };
    }

    // 2. Load raw user activities to derive live streaks dynamically and securely
    const actQuery = query(collection(db, 'userDailyActivity'), where('userId', '==', uid));
    const querySnap = await getDocs(actQuery);
    const dateMap: Record<string, number> = {};

    querySnap.forEach((snap) => {
      const data = snap.data();
      if (data.date && typeof data.totalSeconds === 'number') {
        dateMap[data.date] = data.totalSeconds;
      }
    });

    const stats = calculateStreakStats(dateMap, dailyGoalSeconds);

    // 3. Mark weekly completion map
    const weeklyCompletion: Record<string, boolean> = {};
    stats.eligibleDates.forEach((d) => {
      weeklyCompletion[d] = true;
    });

    // 4. Update milestones
    const milestones = { ...DEFAULT_STREAK.milestones, ...metadata.milestones };
    const milestoneTargets = [3, 7, 14, 30, 60, 100];
    milestoneTargets.forEach((target) => {
      if (stats.currentStreak >= target) {
        milestones[target.toString()] = true;
      }
    });

    const merged: StreakData = {
      currentStreak: stats.currentStreak,
      longestStreak: stats.longestStreak,
      lastCompletedDate: stats.eligibleDates[stats.eligibleDates.length - 1] || '',
      weeklyCompletion,
      milestones,
      notificationEnabled: metadata.notificationEnabled !== undefined ? metadata.notificationEnabled : DEFAULT_STREAK.notificationEnabled,
      reminderTime: metadata.reminderTime || DEFAULT_STREAK.reminderTime,
    };

    // Save back to local storage
    localStorage.setItem(localKey, JSON.stringify(merged));
    return merged;
  } catch (err) {
    console.warn('[Streak] Failed to dynamically compile streak data:', err);
  }

  // Fallback to local cache, or default
  if (Object.keys(metadata).length > 0) {
    return {
      currentStreak: metadata.currentStreak || 0,
      longestStreak: metadata.longestStreak || 0,
      lastCompletedDate: metadata.lastCompletedDate || '',
      weeklyCompletion: metadata.weeklyCompletion || {},
      milestones: metadata.milestones || DEFAULT_STREAK.milestones,
      notificationEnabled: metadata.notificationEnabled !== undefined ? metadata.notificationEnabled : DEFAULT_STREAK.notificationEnabled,
      reminderTime: metadata.reminderTime || DEFAULT_STREAK.reminderTime,
    };
  }

  return DEFAULT_STREAK;
}

/**
 * Saves streak data to LocalStorage and Firestore
 */
export async function saveStreakData(uid: string, data: StreakData): Promise<void> {
  if (!uid) return;

  const localKey = `nexora_streak_${uid}`;
  localStorage.setItem(localKey, JSON.stringify(data));
  if (isFirebasePausedForReading()) return;

  try {
    const docRef = doc(db, 'users', uid, 'progress', 'streak_data');
    await setDoc(docRef, data, { merge: true });

    // Also sync the calculated current & longest streak and reminder preferences to the UserProfile root document
    const userRef = doc(db, 'users', uid);
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Dhaka';
    await updateDoc(userRef, {
      currentStreak: data.currentStreak,
      longestStreak: data.longestStreak,
      streakNotifEnabled: Boolean(data.notificationEnabled),
      streakReminderTime: data.reminderTime || '19:00',
      timezone,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});

    // Automatically schedule Android system alarm / local notification reminder
    scheduleDailyStreakSystemReminder({
      enabled: Boolean(data.notificationEnabled),
      reminderTime: data.reminderTime || '19:00',
      currentStreak: data.currentStreak,
      isCompletedToday: data.lastCompletedDate === getLocalDateString(),
    }).catch(() => {});
  } catch (err) {
    console.warn('[Streak] Firestore save notice:', err);
  }
}

/**
 * Empty wrapper keeping old signatures fully backward compatible
 */
export function checkStreakLiveness(data: StreakData): StreakData {
  return data;
}

/**
 * Manually increments or checks in streak. Keeps old signature backward compatible.
 */
export async function incrementStreakToday(
  uid: string,
  dailyGoalSeconds: number = 1800
): Promise<{ data: StreakData; celebrationMilestone: string | null }> {
  // Load raw data and recalculate live values
  const current = await getStreakData(uid, dailyGoalSeconds);
  const todayStr = getLocalDateString();

  if (current.lastCompletedDate === todayStr) {
    return { data: current, celebrationMilestone: null };
  }

  // Record mock study seconds to userDailyActivity to fulfill today's goal if manually claimed
  // Note: we can do a mock write of exact study seconds required for the daily goal (e.g. dailyGoalSeconds)
  try {
    const docId = `${uid}_${todayStr}`;
    const docRef = doc(db, 'userDailyActivity', docId);

    const existingSnap = await getDoc(docRef);
    const currentTotal = existingSnap.exists() ? Number(existingSnap.data()?.totalSeconds || 0) : 0;
    const finalSeconds = Math.max(currentTotal, dailyGoalSeconds);

    const actPayload = {
      userId: uid,
      date: todayStr,
      totalSeconds: finalSeconds,
      contentSeconds: finalSeconds,
      streakEligible: true,
      lastUpdated: new Date().toISOString(),
    };
    await setDoc(docRef, actPayload, { merge: true });

    // Update lifetime total study seconds without resetting
    const addedDiff = Math.max(0, dailyGoalSeconds - currentTotal);
    if (addedDiff > 0) {
      const userRef = doc(db, 'users', uid);
      await updateDoc(userRef, {
        totalStudySeconds: increment(addedDiff),
        updatedAt: new Date().toISOString(),
      }).catch(() => {});
    }
  } catch (err) {
    console.warn('[Streak] Manual check-in write error:', err);
  }

  // Re-fetch and re-calculate
  const updated = await getStreakData(uid, dailyGoalSeconds);

  // Check if a new milestone is achieved
  let celebrationMilestone: string | null = null;
  const milestoneTargets = [3, 7, 14, 30, 60, 100];
  for (const target of milestoneTargets) {
    if (updated.currentStreak >= target && !current.milestones[target.toString()]) {
      celebrationMilestone = target.toString();
    }
  }

  await saveStreakData(uid, updated);
  return { data: updated, celebrationMilestone };
}
