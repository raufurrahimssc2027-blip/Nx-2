import { getAdminFirestorePrepared } from '../firebaseAdmin';
import { dispatchFcmMulticast } from './notificationDispatcher';

export const STREAK_QUOTA_COOLDOWN_MS = 60 * 60 * 1000; // 60 minutes

export interface StreakReminderSweepResult {
  evaluatedUsersCount: number;
  remindersSentCount: number;
  alreadyCompletedCount: number;
  alreadySentTodayCount: number;
  tooEarlyCount: number;
  disabledCount: number;
  quotaExceeded?: boolean;
  skippedDueToCooldown?: boolean;
  cooldownUntil?: string;
  errors: string[];
}

export interface StreakSweepOptions {
  adminDb?: FirebaseFirestore.Firestore | null;
  nowMs?: number;
  bypassCooldown?: boolean;
}

// In-memory circuit breaker & per-day resolution cache to avoid redundant Firestore reads
let quotaCooldownUntilMs = 0;
let quotaNoticeLoggedForWindow = false;
const resolvedTodayCache = new Map<string, 'sent' | 'completed'>();
let lastPrunedUtcDay = '';

export function isFirestoreQuotaError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as { code?: unknown; message?: unknown; details?: unknown };
  const codeStr = String(anyErr?.code ?? '').toUpperCase();
  const msgStr = String(anyErr?.message ?? err ?? '').toLowerCase();
  const detailsStr = String(anyErr?.details ?? '').toLowerCase();
  return (
    anyErr?.code === 8 ||
    codeStr === 'RESOURCE_EXHAUSTED' ||
    codeStr.includes('RESOURCE_EXHAUSTED') ||
    msgStr.includes('resource_exhausted') ||
    msgStr.includes('quota exceeded') ||
    detailsStr.includes('quota exceeded')
  );
}

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as { code?: unknown; message?: unknown; details?: unknown };
  const codeStr = String(anyErr?.code ?? '').toUpperCase();
  const msgStr = String(anyErr?.message ?? err ?? '').toLowerCase();
  const detailsStr = String(anyErr?.details ?? '').toLowerCase();
  return (
    anyErr?.code === 7 ||
    codeStr === 'PERMISSION_DENIED' ||
    codeStr.includes('PERMISSION_DENIED') ||
    msgStr.includes('permission_denied') ||
    msgStr.includes('missing or insufficient permissions') ||
    detailsStr.includes('permission_denied')
  );
}

export function getStreakSchedulerQuotaStatus(nowMs = Date.now()): {
  inCooldown: boolean;
  cooldownUntil: string | null;
  cachedResolutionsCount: number;
} {
  return {
    inCooldown: nowMs < quotaCooldownUntilMs,
    cooldownUntil: nowMs < quotaCooldownUntilMs ? new Date(quotaCooldownUntilMs).toISOString() : null,
    cachedResolutionsCount: resolvedTodayCache.size,
  };
}

export function resetStreakSchedulerStateForTests(): void {
  quotaCooldownUntilMs = 0;
  quotaNoticeLoggedForWindow = false;
  resolvedTodayCache.clear();
  lastPrunedUtcDay = '';
}

function pruneResolvedCacheIfNeeded(nowMs: number): void {
  const nowDate = new Date(nowMs);
  const utcToday = nowDate.toISOString().slice(0, 10);
  if (lastPrunedUtcDay !== utcToday) {
    const utcYesterday = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const utcTomorrow = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    for (const key of resolvedTodayCache.keys()) {
      const datePart = key.slice(-10);
      if (datePart !== utcToday && datePart !== utcYesterday && datePart !== utcTomorrow) {
        resolvedTodayCache.delete(key);
      }
    }
    lastPrunedUtcDay = utcToday;
  }
  if (resolvedTodayCache.size > 1500) {
    resolvedTodayCache.clear();
  }
}

function activateQuotaCooldown(nowMs: number, result: StreakReminderSweepResult): void {
  quotaCooldownUntilMs = nowMs + STREAK_QUOTA_COOLDOWN_MS;
  result.quotaExceeded = true;
  result.cooldownUntil = new Date(quotaCooldownUntilMs).toISOString();
  result.errors.push(
    `Firestore quota exceeded. Background streak sweeps paused until ${result.cooldownUntil}.`
  );
  if (!quotaNoticeLoggedForWindow) {
    quotaNoticeLoggedForWindow = true;
    console.warn(
      `[StreakScheduler] Firestore quota exceeded; pausing background streak sweeps for 60 minutes (until ${result.cooldownUntil}).`
    );
  }
}

async function batchGetDocuments(
  adminDb: FirebaseFirestore.Firestore,
  refs: FirebaseFirestore.DocumentReference[]
): Promise<FirebaseFirestore.DocumentSnapshot[]> {
  if (refs.length === 0) return [];
  const results: FirebaseFirestore.DocumentSnapshot[] = [];
  const CHUNK_SIZE = 100;
  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const chunk = refs.slice(i, i + CHUNK_SIZE);
    if (typeof (adminDb as any).getAll === 'function') {
      const snaps = await adminDb.getAll(...chunk);
      results.push(...snaps);
    } else {
      const snaps = await Promise.all(chunk.map((ref) => ref.get()));
      results.push(...snaps);
    }
  }
  return results;
}

export function getUserLocalTimeInfo(timeZoneStr?: string): { localDate: string; localHour: number; localMinute: number; currentTimeStr: string } {
  const tz = (timeZoneStr && timeZoneStr.trim().length > 2) ? timeZoneStr.trim() : 'Asia/Dhaka';
  try {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value || '2026';
    const month = parts.find((p) => p.type === 'month')?.value || '01';
    const day = parts.find((p) => p.type === 'day')?.value || '01';
    const hour = parseInt(parts.find((p) => p.type === 'hour')?.value || '0', 10);
    const minute = parseInt(parts.find((p) => p.type === 'minute')?.value || '0', 10);

    const localDate = `${year}-${month}-${day}`;
    const currentTimeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    return { localDate, localHour: hour, localMinute: minute, currentTimeStr };
  } catch (err) {
    const nowIso = new Date().toISOString();
    const localDate = nowIso.split('T')[0];
    const hour = new Date().getUTCHours();
    const minute = new Date().getUTCMinutes();
    return { localDate, localHour: hour, localMinute: minute, currentTimeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` };
  }
}

/**
 * Runs an authoritative streak reminder sweep across students.
 * - Respects each student's local IANA timezone.
 * - Respects daily goal hours (converts to seconds).
 * - Caches per-day completions/dispatches in memory and batches reads via getAll() to minimize Firestore quota usage.
 * - Activates an automatic 60-minute circuit breaker cooldown on Firestore RESOURCE_EXHAUSTED errors.
 * - Deduplicates using `streakNotificationLogs/{uid}_{localDate}`.
 * - Creates in-app notifications and dispatches Android FCM Push with channel `nexora_streak`.
 */
export async function runStreakReminderSweep(
  targetUid?: string,
  options?: StreakSweepOptions
): Promise<StreakReminderSweepResult> {
  const nowMs = options?.nowMs ?? Date.now();
  const result: StreakReminderSweepResult = {
    evaluatedUsersCount: 0,
    remindersSentCount: 0,
    alreadyCompletedCount: 0,
    alreadySentTodayCount: 0,
    tooEarlyCount: 0,
    disabledCount: 0,
    errors: [],
  };

  if (!options?.bypassCooldown && nowMs < quotaCooldownUntilMs) {
    result.quotaExceeded = true;
    result.skippedDueToCooldown = true;
    result.cooldownUntil = new Date(quotaCooldownUntilMs).toISOString();
    return result;
  }

  // Cooldown expired — allow logging again if quota hits in a future window
  if (nowMs >= quotaCooldownUntilMs) {
    quotaNoticeLoggedForWindow = false;
  }

  pruneResolvedCacheIfNeeded(nowMs);

  const adminDb = options?.adminDb !== undefined ? options.adminDb : getAdminFirestorePrepared();
  if (!adminDb) {
    result.errors.push('Admin Firestore not available for streak reminder sweep.');
    return result;
  }

  try {
    let studentDocs: FirebaseFirestore.DocumentSnapshot[] = [];

    if (targetUid) {
      const snap = await adminDb.collection('users').doc(targetUid).get();
      if (snap.exists) {
        studentDocs.push(snap);
      }
    } else {
      const usersSnap = await adminDb.collection('users').where('role', '==', 'student').limit(30).get();
      studentDocs = usersSnap.docs;
    }

    result.evaluatedUsersCount = studentDocs.length;
    const nowIso = new Date(nowMs).toISOString();

    interface CandidateStudent {
      uid: string;
      data: Record<string, any>;
      localDate: string;
      cacheKey: string;
    }

    const candidates: CandidateStudent[] = [];

    for (const docSnap of studentDocs) {
      const uid = docSnap.id;
      const data = (docSnap.data() as Record<string, any>) || {};

      if (data.notificationsEnabled === false || data.streakNotifEnabled === false) {
        result.disabledCount++;
        continue;
      }

      const tz = data.timezone || 'Asia/Dhaka';
      const { localDate, currentTimeStr } = getUserLocalTimeInfo(tz);
      const reminderTime =
        data.streakReminderTime && typeof data.streakReminderTime === 'string'
          ? data.streakReminderTime.trim()
          : '19:00';

      if (currentTimeStr < reminderTime) {
        result.tooEarlyCount++;
        continue;
      }

      const cacheKey = `${uid}_${localDate}`;
      const cachedStatus = resolvedTodayCache.get(cacheKey);
      if (cachedStatus === 'sent') {
        result.alreadySentTodayCount++;
        continue;
      }
      if (cachedStatus === 'completed') {
        result.alreadyCompletedCount++;
        continue;
      }

      candidates.push({ uid, data, localDate, cacheKey });
    }

    if (candidates.length === 0) {
      return result;
    }

    // Batch-check streakNotificationLogs in a single getAll RPC
    const logRefs = candidates.map((c) => adminDb.collection('streakNotificationLogs').doc(c.cacheKey));
    const logSnaps = await batchGetDocuments(adminDb, logRefs);
    const activityCandidates: CandidateStudent[] = [];

    candidates.forEach((candidate, idx) => {
      if (logSnaps[idx]?.exists) {
        resolvedTodayCache.set(candidate.cacheKey, 'sent');
        result.alreadySentTodayCount++;
      } else {
        activityCandidates.push(candidate);
      }
    });

    if (activityCandidates.length === 0) {
      return result;
    }

    // Batch-check userDailyActivity in a single getAll RPC
    const actRefs = activityCandidates.map((c) => adminDb.collection('userDailyActivity').doc(c.cacheKey));
    const actSnaps = await batchGetDocuments(adminDb, actRefs);

    for (let i = 0; i < activityCandidates.length; i++) {
      const candidate = activityCandidates[i];
      const actSnap = actSnaps[i];
      const { uid, data, localDate, cacheKey } = candidate;

      try {
        const totalSeconds = actSnap?.exists ? Number((actSnap.data() as any)?.totalSeconds || 0) : 0;
        const dailyGoalHours = Number(data.dailyGoalHours) || 0.5;
        const requiredSeconds = Math.max(300, Math.round(dailyGoalHours * 3600));

        if (totalSeconds >= requiredSeconds) {
          resolvedTodayCache.set(cacheKey, 'completed');
          result.alreadyCompletedCount++;
          continue;
        }

        const currentStreak = Number(data.currentStreak || data.streak || 0);
        const titleBn =
          currentStreak > 0
            ? `🔥 ${currentStreak} দিনের স্ট্রিক ঝুঁকির মুখে!`
            : '🔥 আজকের পড়ার লক্ষ্য পূরণ করুন!';
        const title =
          currentStreak > 0
            ? `🔥 Protect your ${currentStreak}-day streak!`
            : '🔥 Complete your daily study goal!';
        const messageBn = 'আজকের পড়ালেখা এখনও সম্পন্ন হয়নি। আপনার স্ট্রিক রক্ষা করতে এখনই পড়া শুরু করুন।';
        const message =
          'You have not reached your daily study goal today. Open Nexora now to keep your streak alive!';

        const notifId = `notif_streak_${cacheKey}`;

        await adminDb
          .collection('notifications')
          .doc(notifId)
          .set(
            {
              id: notifId,
              type: 'streak_reminder',
              title,
              titleBn,
              message,
              messageBn,
              timestamp: new Date(nowMs).toLocaleDateString('bn-BD', {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              }),
              createdAt: nowIso,
              createdAtMs: nowMs,
              isRead: false,
              targetAudience: 'specific_users',
              targetUserIds: [uid],
              action: 'daily_streak',
            },
            { merge: true }
          );

        await adminDb
          .collection('streakNotificationLogs')
          .doc(cacheKey)
          .set({
            id: cacheKey,
            userId: uid,
            date: localDate,
            notificationId: notifId,
            sentAt: nowIso,
            status: 'sent',
          });

        resolvedTodayCache.set(cacheKey, 'sent');

        const fcmTokens: string[] = [];
        if (Array.isArray(data.fcmTokens)) {
          data.fcmTokens.forEach((t: unknown) => {
            if (typeof t === 'string' && t.trim().length > 15) {
              fcmTokens.push(t.trim());
            }
          });
        }
        if (data.fcmToken && typeof data.fcmToken === 'string' && !fcmTokens.includes(data.fcmToken)) {
          fcmTokens.push(data.fcmToken.trim());
        }

        if (fcmTokens.length > 0) {
          const tokenToUidMap: Record<string, string> = {};
          fcmTokens.forEach((t) => {
            tokenToUidMap[t] = uid;
          });

          await dispatchFcmMulticast({
            notificationId: notifId,
            title: titleBn,
            body: messageBn,
            channelId: 'nexora_streak',
            tokens: fcmTokens,
            tokenToUidMap,
            data: {
              action: 'daily_streak',
              source: 'streak_reminder',
              streak: currentStreak,
            },
          });
        }

        result.remindersSentCount++;
      } catch (userErr: any) {
        if (isFirestoreQuotaError(userErr)) {
          activateQuotaCooldown(nowMs, result);
          break;
        }
        if (isPermissionDeniedError(userErr)) {
          console.warn('[StreakScheduler] Background sweep skipped: Firebase Admin SDK requires IAM permissions on a user-owned project (Starter Tier environment).');
          result.errors.push('Permission denied (Starter Tier project)');
          break;
        }
        const errMsg = userErr?.message || String(userErr);
        result.errors.push(`User ${uid} error: ${errMsg}`);
      }
    }
  } catch (err: any) {
    if (isFirestoreQuotaError(err)) {
      activateQuotaCooldown(nowMs, result);
      return result;
    }
    if (isPermissionDeniedError(err)) {
      console.warn('[StreakScheduler] Background sweep skipped: Firebase Admin SDK requires IAM permissions on a user-owned project (Starter Tier environment).');
      result.errors.push('Permission denied (Starter Tier project)');
      return result;
    }
    console.error('[StreakScheduler] Error executing sweep:', err);
    result.errors.push(err?.message || 'Sweep execution error');
  }

  return result;
}

