import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  startAfter,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  getCachedViewDataSync,
  hasCachedViewDataSync,
  isCachedViewDataFreshSync,
  setCachedViewData,
} from './appViewCache';
import {
  computeBackfillAwardForCourse,
  computeLeaderboardAward,
  rankCourseLeaderboardEntries,
  type RankedCourseLeaderboardEntry,
} from './courseLeaderboardLogic';
import { getStudentQuizAttempts } from './quizService';
import type { QuizAttempt, UserProfile } from '../types';

export const COURSE_LEADERBOARDS_COLLECTION = 'courseLeaderboards';
export const COURSE_LEADERBOARD_AWARDS_COLLECTION = 'courseLeaderboardAwards';
export const COURSE_LEADERBOARD_CACHE_TTL_MS = 10 * 60 * 1000;
export const COURSE_LEADERBOARD_DEFAULT_PAGE_SIZE = 20;

export interface CourseLeaderboardEntry {
  courseId: string;
  studentId: string;
  studentName: string;
  avatarUrl: string;
  accountNumber: string;
  totalPoints: number;
  completedQuizCount: number;
  lastAwardedAt: string;
  updatedAt: string;
}

export interface AwardLeaderboardResult {
  success: boolean;
  awardedPoints: number;
  totalPoints?: number;
  alreadyAwarded?: boolean;
  skippedReason?: 'unauthenticated' | 'missing_course' | 'ineligible_status' | 'duplicate_attempt';
  error?: string;
  errorCode?: string;
}

export interface CourseLeaderboardPageResult {
  entries: RankedCourseLeaderboardEntry<CourseLeaderboardEntry>[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  fromCache: boolean;
  error?: string;
  errorCode?: string;
}

export interface CurrentStudentRankResult {
  entry: CourseLeaderboardEntry | null;
  rank: number | null;
  totalRankedStudents: number | null;
  error?: string;
}

interface CachedCourseLeaderboardFirstPage {
  entries: RankedCourseLeaderboardEntry<CourseLeaderboardEntry>[];
  hasMore: boolean;
}

function getCourseLbCacheKey(courseId: string): string {
  return `pub:courseLb:v1:${courseId}`;
}

function getBackfillFlagKey(studentId: string, courseId: string): string {
  return `nexora_course_lb_backfill_v1_${studentId}_${courseId}`;
}

function buildFallbackAvatarUrl(name: string): string {
  const safeName = encodeURIComponent((name || 'Student').trim().slice(0, 40) || 'Student');
  return `https://ui-avatars.com/api/?name=${safeName}&background=2563EB&color=fff&bold=true`;
}

function sanitizeLeaderboardId(raw: string): string {
  return (raw || '').trim();
}

function isFirestoreIdSafe(id: string): boolean {
  return id.length > 0 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}

export function isQuotaOrOfflineLeaderboardError(err: unknown): boolean {
  if (!err) return false;
  const code = String((err as any)?.code || '').toLowerCase();
  const message = String((err as any)?.message || '').toLowerCase();
  return (
    code.includes('resource-exhausted') ||
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    message.includes('quota') ||
    message.includes('resource_exhausted') ||
    message.includes('429') ||
    message.includes('offline')
  );
}

export function formatLeaderboardErrorMessage(err: unknown, language: 'bn' | 'en'): string {
  const code = String((err as any)?.code || '').toLowerCase();
  const message = String((err as any)?.message || '').toLowerCase();
  if (code.includes('resource-exhausted') || message.includes('quota') || message.includes('429')) {
    return language === 'bn'
      ? 'ডাটাবেজের দৈনিক কোটা সাময়িকভাবে পূর্ণ। কিছুক্ষণ পরে আবার চেষ্টা করুন।'
      : 'Database daily quota is temporarily reached. Please try again later.';
  }
  if (code.includes('permission-denied') || message.includes('permission')) {
    return language === 'bn'
      ? 'লিডারবোর্ড ডেটা অ্যাক্সেসের অনুমতি পাওয়া যায়নি।'
      : 'Permission denied while accessing leaderboard data.';
  }
  if (code.includes('unavailable') || message.includes('offline')) {
    return language === 'bn'
      ? 'ইন্টারনেট সংযোগ পাওয়া যায়নি। সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।'
      : 'Network unavailable. Please check your connection and retry.';
  }
  return language === 'bn'
    ? 'লিডারবোর্ড আপডেট করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।'
    : 'Could not load or update the leaderboard. Please try again.';
}

/**
 * Invalidate cached first page for a course leaderboard after a student earns points.
 */
export function invalidateCourseLeaderboardCache(courseId: string): void {
  const cleanCourseId = sanitizeLeaderboardId(courseId);
  if (!cleanCourseId) return;
  try {
    setCachedViewData(getCourseLbCacheKey(cleanCourseId), null);
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(`nexora_view_cache_${getCourseLbCacheKey(cleanCourseId)}`);
    }
  } catch {
    // Ignore storage cleanup errors
  }
}

/**
 * Synchronous read of cached first page for instant UI rendering with 0 Firestore reads.
 */
export function getCachedCourseLeaderboardSync(courseId: string): {
  entries: RankedCourseLeaderboardEntry<CourseLeaderboardEntry>[];
  hasMore: boolean;
  hasCached: boolean;
  isFresh: boolean;
} {
  const cleanCourseId = sanitizeLeaderboardId(courseId);
  if (!cleanCourseId) {
    return { entries: [], hasMore: false, hasCached: false, isFresh: false };
  }
  const cacheKey = getCourseLbCacheKey(cleanCourseId);
  const hasCached = hasCachedViewDataSync(cacheKey);
  const cached = getCachedViewDataSync<CachedCourseLeaderboardFirstPage | null>(cacheKey);
  if (!cached || !Array.isArray(cached.entries)) {
    return { entries: [], hasMore: false, hasCached: false, isFresh: false };
  }
  return {
    entries: cached.entries,
    hasMore: Boolean(cached.hasMore),
    hasCached,
    isFresh: isCachedViewDataFreshSync(cacheKey, COURSE_LEADERBOARD_CACHE_TTL_MS),
  };
}

/**
 * Atomically and idempotently award course-wise leaderboard points for a finalized quiz attempt.
 * - Uses 1 transaction (2 reads + max 2 writes per finalized attempt).
 * - Never writes if the attemptId was already processed.
 * - Never re-awards points for questionIds already credited in this course.
 * - Does NOT modify existing quizAttempts records.
 */
export async function awardCourseLeaderboardPointsForAttempt(params: {
  attempt: QuizAttempt;
  user?: UserProfile | null;
}): Promise<AwardLeaderboardResult> {
  const { attempt, user } = params;
  const courseId = sanitizeLeaderboardId(attempt?.courseId || '');
  const activeUid = auth.currentUser?.uid || '';

  if (!courseId || !isFirestoreIdSafe(courseId)) {
    return { success: false, awardedPoints: 0, skippedReason: 'missing_course' };
  }
  if (attempt.status !== 'completed' && attempt.status !== 'auto_submitted') {
    return { success: false, awardedPoints: 0, skippedReason: 'ineligible_status' };
  }
  if (!activeUid || !isFirestoreIdSafe(activeUid)) {
    return { success: false, awardedPoints: 0, skippedReason: 'unauthenticated' };
  }

  const attemptId = sanitizeLeaderboardId(attempt.attemptId || attempt.id || '');
  if (!attemptId) {
    return { success: false, awardedPoints: 0, error: 'Missing stable attempt ID.' };
  }

  const studentName = (user?.name || user?.displayName || attempt.studentName || 'Student').trim().slice(0, 120) || 'Student';
  const avatarUrl = ((user?.avatarUrl || user?.photoURL || '').trim() || buildFallbackAvatarUrl(studentName)).slice(0, 2048);
  const accountNumber = (user?.accountNumber || 'NX-STUDENT').trim().slice(0, 40) || 'NX-STUDENT';
  const nowIso = new Date().toISOString();

  const awardRef = doc(db, COURSE_LEADERBOARD_AWARDS_COLLECTION, courseId, 'students', activeUid);
  const entryRef = doc(db, COURSE_LEADERBOARDS_COLLECTION, courseId, 'entries', activeUid);

  try {
    const txResult = await runTransaction(db, async (tx) => {
      const [awardSnap, entrySnap] = await Promise.all([tx.get(awardRef), tx.get(entryRef)]);

      const existingAwardData = awardSnap.exists() ? awardSnap.data() : null;
      const existingEntryData = entrySnap.exists() ? entrySnap.data() : null;

      const prevAwardedIds: string[] = Array.isArray(existingAwardData?.awardedQuestionIds)
        ? existingAwardData.awardedQuestionIds
        : [];
      const prevProcessedAttempts: string[] = Array.isArray(existingAwardData?.processedAttemptIds)
        ? existingAwardData.processedAttemptIds
        : [];
      const prevTotalPoints = typeof existingAwardData?.totalPoints === 'number'
        ? Math.max(0, Math.floor(existingAwardData.totalPoints))
        : typeof existingEntryData?.totalPoints === 'number'
        ? Math.max(0, Math.floor(existingEntryData.totalPoints))
        : 0;
      const prevCompletedQuizCount = typeof existingEntryData?.completedQuizCount === 'number'
        ? Math.max(0, Math.floor(existingEntryData.completedQuizCount))
        : 0;
      const prevLastAwardedAt = typeof existingEntryData?.lastAwardedAt === 'string'
        ? existingEntryData.lastAwardedAt
        : nowIso;

      const award = computeLeaderboardAward({
        courseId,
        attemptId,
        questions: Array.isArray(attempt.questions) ? attempt.questions : [],
        selectedAnswers: attempt.selectedAnswers || {},
        previouslyAwardedQuestionIds: prevAwardedIds,
        previouslyProcessedAttemptIds: prevProcessedAttempts,
      });

      if (award.isDuplicateAttempt) {
        return {
          alreadyAwarded: true,
          awardedPoints: 0,
          totalPoints: prevTotalPoints,
          wrote: false,
        };
      }

      const nextTotalPoints = prevTotalPoints + award.newPoints;
      const nextCompletedQuizCount = prevCompletedQuizCount + 1;
      const nextLastAwardedAt = award.newPoints > 0 ? (attempt.submittedAt || nowIso) : prevLastAwardedAt;

      tx.set(awardRef, {
        courseId,
        studentId: activeUid,
        totalPoints: nextTotalPoints,
        awardedQuestionIds: award.nextAwardedQuestionIds,
        processedAttemptIds: award.nextProcessedAttemptIds,
        updatedAt: nowIso,
      });

      tx.set(entryRef, {
        courseId,
        studentId: activeUid,
        studentName,
        avatarUrl,
        accountNumber,
        totalPoints: nextTotalPoints,
        completedQuizCount: nextCompletedQuizCount,
        lastAwardedAt: nextLastAwardedAt,
        updatedAt: nowIso,
      });

      return {
        alreadyAwarded: award.newPoints === 0 && award.skippedDuplicateQuestionIds.length > 0,
        awardedPoints: award.newPoints,
        totalPoints: nextTotalPoints,
        wrote: true,
      };
    });

    if (txResult.wrote) {
      invalidateCourseLeaderboardCache(courseId);
    }

    return {
      success: true,
      awardedPoints: txResult.awardedPoints,
      totalPoints: txResult.totalPoints,
      alreadyAwarded: txResult.alreadyAwarded,
    };
  } catch (err: any) {
    console.warn('[CourseLeaderboard] Transaction award notice:', err);
    return {
      success: false,
      awardedPoints: 0,
      error: err?.message || 'Leaderboard sync failed.',
      errorCode: err?.code,
    };
  }
}

/**
 * Fetch a single paginated page of the course-wise leaderboard (Spark-optimized: 0 listeners, 0 polling).
 * Uses Firestore automatic single-field index on `totalPoints` inside the course subcollection.
 */
export async function fetchCourseLeaderboardPage(params: {
  courseId: string;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  forceRefresh?: boolean;
}): Promise<CourseLeaderboardPageResult> {
  const courseId = sanitizeLeaderboardId(params.courseId);
  const pageSize = Math.min(50, Math.max(5, params.pageSize ?? COURSE_LEADERBOARD_DEFAULT_PAGE_SIZE));
  const cursor = params.cursor ?? null;

  if (!courseId || !isFirestoreIdSafe(courseId)) {
    return { entries: [], nextCursor: null, hasMore: false, fromCache: false };
  }

  // First page can serve fresh cache without hitting Firestore
  if (!cursor && !params.forceRefresh) {
    const cached = getCachedCourseLeaderboardSync(courseId);
    if (cached.hasCached && cached.isFresh) {
      return {
        entries: cached.entries,
        nextCursor: null,
        hasMore: cached.hasMore,
        fromCache: true,
      };
    }
  }

  try {
    const entriesCol = collection(db, COURSE_LEADERBOARDS_COLLECTION, courseId, 'entries');
    const q = cursor
      ? query(
          entriesCol,
          where('totalPoints', '>=', 0),
          orderBy('totalPoints', 'desc'),
          startAfter(cursor),
          limit(pageSize + 1)
        )
      : query(
          entriesCol,
          where('totalPoints', '>=', 0),
          orderBy('totalPoints', 'desc'),
          limit(pageSize + 1)
        );

    const snap = await getDocs(q);
    const docs = snap.docs;
    const hasMore = docs.length > pageSize;
    const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;

    const rawEntries: CourseLeaderboardEntry[] = pageDocs.map((docSnap) => {
      const d = docSnap.data();
      const studentName = typeof d.studentName === 'string' && d.studentName.trim() ? d.studentName.trim() : 'Student';
      return {
        courseId: typeof d.courseId === 'string' ? d.courseId : courseId,
        studentId: typeof d.studentId === 'string' ? d.studentId : docSnap.id,
        studentName,
        avatarUrl: typeof d.avatarUrl === 'string' && d.avatarUrl.trim() ? d.avatarUrl : buildFallbackAvatarUrl(studentName),
        accountNumber: typeof d.accountNumber === 'string' ? d.accountNumber : 'NX-STUDENT',
        totalPoints: typeof d.totalPoints === 'number' && Number.isFinite(d.totalPoints) ? Math.max(0, Math.floor(d.totalPoints)) : 0,
        completedQuizCount: typeof d.completedQuizCount === 'number' ? Math.max(0, Math.floor(d.completedQuizCount)) : 0,
        lastAwardedAt: typeof d.lastAwardedAt === 'string' ? d.lastAwardedAt : '',
        updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : '',
      };
    });

    const ranked = rankCourseLeaderboardEntries(rawEntries);
    const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null;

    if (!cursor) {
      setCachedViewData(getCourseLbCacheKey(courseId), {
        entries: ranked,
        hasMore,
      } satisfies CachedCourseLeaderboardFirstPage);
    }

    return {
      entries: ranked,
      nextCursor,
      hasMore,
      fromCache: false,
    };
  } catch (err: any) {
    console.warn('[CourseLeaderboard] Page fetch notice:', err);
    if (!cursor) {
      const fallback = getCachedCourseLeaderboardSync(courseId);
      if (fallback.hasCached) {
        return {
          entries: fallback.entries,
          nextCursor: null,
          hasMore: fallback.hasMore,
          fromCache: true,
          error: err?.message,
          errorCode: err?.code,
        };
      }
    }
    return {
      entries: [],
      nextCursor: null,
      hasMore: false,
      fromCache: false,
      error: err?.message,
      errorCode: err?.code,
    };
  }
}

/**
 * Fetch only the current student's entry and exact rank inside a course leaderboard.
 * Used when the student is outside the currently loaded leaderboard page (minimal reads).
 */
export async function fetchCurrentStudentCourseEntry(params: {
  courseId: string;
  studentId: string;
}): Promise<CurrentStudentRankResult> {
  const courseId = sanitizeLeaderboardId(params.courseId);
  const studentId = sanitizeLeaderboardId(params.studentId);
  if (!courseId || !studentId || !isFirestoreIdSafe(courseId) || !isFirestoreIdSafe(studentId)) {
    return { entry: null, rank: null, totalRankedStudents: null };
  }

  try {
    const entryRef = doc(db, COURSE_LEADERBOARDS_COLLECTION, courseId, 'entries', studentId);
    const entrySnap = await getDoc(entryRef);
    if (!entrySnap.exists()) {
      return { entry: null, rank: null, totalRankedStudents: null };
    }

    const d = entrySnap.data();
    const studentName = typeof d.studentName === 'string' && d.studentName.trim() ? d.studentName.trim() : 'Student';
    const entry: CourseLeaderboardEntry = {
      courseId: typeof d.courseId === 'string' ? d.courseId : courseId,
      studentId: typeof d.studentId === 'string' ? d.studentId : entrySnap.id,
      studentName,
      avatarUrl: typeof d.avatarUrl === 'string' && d.avatarUrl.trim() ? d.avatarUrl : buildFallbackAvatarUrl(studentName),
      accountNumber: typeof d.accountNumber === 'string' ? d.accountNumber : 'NX-STUDENT',
      totalPoints: typeof d.totalPoints === 'number' && Number.isFinite(d.totalPoints) ? Math.max(0, Math.floor(d.totalPoints)) : 0,
      completedQuizCount: typeof d.completedQuizCount === 'number' ? Math.max(0, Math.floor(d.completedQuizCount)) : 0,
      lastAwardedAt: typeof d.lastAwardedAt === 'string' ? d.lastAwardedAt : '',
      updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : '',
    };

    let rank: number | null = null;
    let totalRankedStudents: number | null = null;
    try {
      const entriesCol = collection(db, COURSE_LEADERBOARDS_COLLECTION, courseId, 'entries');
      const [higherSnap, totalSnap] = await Promise.all([
        getCountFromServer(query(entriesCol, where('totalPoints', '>', entry.totalPoints))),
        getCountFromServer(query(entriesCol, where('totalPoints', '>=', 0))),
      ]);
      rank = higherSnap.data().count + 1;
      totalRankedStudents = totalSnap.data().count;
    } catch {
      // Non-fatal: still display the student's total points even if aggregate count is unavailable.
    }

    return { entry, rank, totalRankedStudents };
  } catch (err: any) {
    return { entry: null, rank: null, totalRankedStudents: null, error: err?.message };
  }
}

export function hasAttemptedCourseBackfill(studentId: string, courseId: string): boolean {
  if (!studentId || !courseId || typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(getBackfillFlagKey(studentId, courseId)) === '1';
  } catch {
    return false;
  }
}

/**
 * Safe one-time backfill of the currently signed-in student's OWN completed quizAttempts for a course.
 * Never touches or modifies existing quizAttempts and strictly deduplicates against already-awarded questions.
 */
export async function syncOwnPastAttemptsToCourseLeaderboard(params: {
  courseId: string;
  user: UserProfile;
  force?: boolean;
}): Promise<AwardLeaderboardResult> {
  const courseId = sanitizeLeaderboardId(params.courseId);
  const activeUid = auth.currentUser?.uid || '';
  if (!courseId || !isFirestoreIdSafe(courseId)) {
    return { success: false, awardedPoints: 0, skippedReason: 'missing_course' };
  }
  if (!activeUid || !isFirestoreIdSafe(activeUid)) {
    return { success: false, awardedPoints: 0, skippedReason: 'unauthenticated' };
  }
  if (!params.force && hasAttemptedCourseBackfill(activeUid, courseId)) {
    return { success: true, awardedPoints: 0, alreadyAwarded: true };
  }

  try {
    const attempts = await getStudentQuizAttempts(activeUid, params.user.email);
    const courseAttempts = attempts.filter((a) => (a.courseId || '').trim() === courseId);

    if (courseAttempts.length === 0) {
      try {
        window.localStorage.setItem(getBackfillFlagKey(activeUid, courseId), '1');
      } catch {}
      return { success: true, awardedPoints: 0, alreadyAwarded: true };
    }

    const studentName = (params.user.name || params.user.displayName || 'Student').trim().slice(0, 120) || 'Student';
    const avatarUrl = ((params.user.avatarUrl || params.user.photoURL || '').trim() || buildFallbackAvatarUrl(studentName)).slice(0, 2048);
    const accountNumber = (params.user.accountNumber || 'NX-STUDENT').trim().slice(0, 40) || 'NX-STUDENT';
    const nowIso = new Date().toISOString();

    const awardRef = doc(db, COURSE_LEADERBOARD_AWARDS_COLLECTION, courseId, 'students', activeUid);
    const entryRef = doc(db, COURSE_LEADERBOARDS_COLLECTION, courseId, 'entries', activeUid);

    const txResult = await runTransaction(db, async (tx) => {
      const [awardSnap, entrySnap] = await Promise.all([tx.get(awardRef), tx.get(entryRef)]);
      const existingAwardData = awardSnap.exists() ? awardSnap.data() : null;
      const existingEntryData = entrySnap.exists() ? entrySnap.data() : null;

      const prevAwardedIds: string[] = Array.isArray(existingAwardData?.awardedQuestionIds)
        ? existingAwardData.awardedQuestionIds
        : [];
      const prevProcessedAttempts: string[] = Array.isArray(existingAwardData?.processedAttemptIds)
        ? existingAwardData.processedAttemptIds
        : [];
      const prevTotalPoints = typeof existingAwardData?.totalPoints === 'number'
        ? Math.max(0, Math.floor(existingAwardData.totalPoints))
        : typeof existingEntryData?.totalPoints === 'number'
        ? Math.max(0, Math.floor(existingEntryData.totalPoints))
        : 0;
      const prevCompletedQuizCount = typeof existingEntryData?.completedQuizCount === 'number'
        ? Math.max(0, Math.floor(existingEntryData.completedQuizCount))
        : 0;
      const prevLastAwardedAt = typeof existingEntryData?.lastAwardedAt === 'string'
        ? existingEntryData.lastAwardedAt
        : nowIso;

      const backfill = computeBackfillAwardForCourse({
        courseId,
        studentId: activeUid,
        attempts: courseAttempts,
        previouslyAwardedQuestionIds: prevAwardedIds,
        previouslyProcessedAttemptIds: prevProcessedAttempts,
      });

      if (backfill.eligibleAttemptsCount === 0 && entrySnap.exists()) {
        return { awardedPoints: 0, totalPoints: prevTotalPoints, wrote: false };
      }

      const nextTotalPoints = prevTotalPoints + backfill.newPoints;
      const nextCompletedQuizCount = prevCompletedQuizCount + backfill.eligibleAttemptsCount;
      const nextLastAwardedAt = backfill.lastAwardedAt || prevLastAwardedAt;

      tx.set(awardRef, {
        courseId,
        studentId: activeUid,
        totalPoints: nextTotalPoints,
        awardedQuestionIds: backfill.nextAwardedQuestionIds,
        processedAttemptIds: backfill.nextProcessedAttemptIds,
        updatedAt: nowIso,
      });

      tx.set(entryRef, {
        courseId,
        studentId: activeUid,
        studentName,
        avatarUrl,
        accountNumber,
        totalPoints: nextTotalPoints,
        completedQuizCount: nextCompletedQuizCount,
        lastAwardedAt: nextLastAwardedAt,
        updatedAt: nowIso,
      });

      return { awardedPoints: backfill.newPoints, totalPoints: nextTotalPoints, wrote: true };
    });

    try {
      window.localStorage.setItem(getBackfillFlagKey(activeUid, courseId), '1');
    } catch {}

    if (txResult.wrote) {
      invalidateCourseLeaderboardCache(courseId);
    }

    return {
      success: true,
      awardedPoints: txResult.awardedPoints,
      totalPoints: txResult.totalPoints,
      alreadyAwarded: txResult.awardedPoints === 0,
    };
  } catch (err: any) {
    console.warn('[CourseLeaderboard] Backfill sync notice:', err);
    return {
      success: false,
      awardedPoints: 0,
      error: err?.message,
      errorCode: err?.code,
    };
  }
}
