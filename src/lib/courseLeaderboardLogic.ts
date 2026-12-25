export interface LeaderboardQuestionLike {
  id?: string | null;
  questionId?: string | null;
  correctAnswer: number;
  courseId?: string | null;
}

export interface LeaderboardAttemptLike {
  id?: string | null;
  attemptId?: string | null;
  studentId?: string | null;
  courseId?: string | null;
  status?: string | null;
  submittedAt?: string | null;
  questions?: LeaderboardQuestionLike[] | null;
  selectedAnswers?: Record<string, number | null | undefined> | null;
}

export interface RankableCourseLeaderboardEntry {
  studentId: string;
  studentName: string;
  avatarUrl?: string;
  accountNumber?: string;
  totalPoints: number;
  completedQuizCount?: number;
  lastAwardedAt?: string;
}

export type RankedCourseLeaderboardEntry<T extends RankableCourseLeaderboardEntry = RankableCourseLeaderboardEntry> = T & {
  rank: number;
};

export interface LockQuizAnswerResult {
  accepted: boolean;
  reason?: 'invalid_question' | 'invalid_option' | 'already_locked';
  nextAnswers: Record<string, number | null>;
  nextLockedQuestionIds: string[];
}

export interface ComputeLeaderboardAwardInput {
  courseId: string;
  attemptId: string;
  questions: LeaderboardQuestionLike[];
  selectedAnswers: Record<string, number | null | undefined>;
  previouslyAwardedQuestionIds?: Iterable<string>;
  previouslyProcessedAttemptIds?: Iterable<string>;
  maxAwardedIds?: number;
  maxProcessedAttemptIds?: number;
}

export interface ComputeLeaderboardAwardResult {
  isDuplicateAttempt: boolean;
  newPoints: number;
  newlyAwardedQuestionIds: string[];
  skippedDuplicateQuestionIds: string[];
  correctCountInAttempt: number;
  totalQuestionsInAttempt: number;
  nextAwardedQuestionIds: string[];
  nextProcessedAttemptIds: string[];
}

export interface ComputeBackfillAwardInput {
  courseId: string;
  studentId: string;
  attempts: LeaderboardAttemptLike[];
  previouslyAwardedQuestionIds?: Iterable<string>;
  previouslyProcessedAttemptIds?: Iterable<string>;
  maxAwardedIds?: number;
  maxProcessedAttemptIds?: number;
}

export interface ComputeBackfillAwardResult {
  newPoints: number;
  newlyAwardedQuestionIds: string[];
  newlyProcessedAttemptIds: string[];
  eligibleAttemptsCount: number;
  lastAwardedAt: string;
  nextAwardedQuestionIds: string[];
  nextProcessedAttemptIds: string[];
}

export const DEFAULT_MAX_AWARDED_QUESTION_IDS = 1800;
export const DEFAULT_MAX_PROCESSED_ATTEMPT_IDS = 800;

/**
 * Resolve a stable, deterministic identifier for a quiz question.
 */
export function buildStableQuestionId(q: { id?: string | null; questionId?: string | null } | null | undefined): string {
  if (!q) return '';
  const primary = typeof q.questionId === 'string' ? q.questionId.trim() : '';
  if (primary) return primary;
  const fallback = typeof q.id === 'string' ? q.id.trim() : '';
  return fallback;
}

/**
 * Resolve a student's selected answer for a question by checking both question.id and stable questionId.
 */
export function getSelectedAnswerForQuestion(
  selectedAnswers: Record<string, number | null | undefined> | null | undefined,
  q: { id?: string | null; questionId?: string | null }
): number | null {
  if (!selectedAnswers) return null;
  const idKey = typeof q.id === 'string' ? q.id.trim() : '';
  const qIdKey = typeof q.questionId === 'string' ? q.questionId.trim() : '';
  const raw =
    (idKey && Object.prototype.hasOwnProperty.call(selectedAnswers, idKey) ? selectedAnswers[idKey] : undefined) ??
    (qIdKey && Object.prototype.hasOwnProperty.call(selectedAnswers, qIdKey) ? selectedAnswers[qIdKey] : undefined);
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw : null;
}

/**
 * Determine whether a question is already locked (either explicitly locked or has a saved option).
 */
export function isQuestionLocked(
  questionId: string,
  currentAnswers: Record<string, number | null | undefined> | null | undefined,
  lockedQuestionIds: Iterable<string> | null | undefined
): boolean {
  const cleanId = (questionId || '').trim();
  if (!cleanId) return false;

  if (lockedQuestionIds) {
    for (const id of lockedQuestionIds) {
      if (id === cleanId) return true;
    }
  }

  if (currentAnswers && Object.prototype.hasOwnProperty.call(currentAnswers, cleanId)) {
    const val = currentAnswers[cleanId];
    if (val !== undefined && val !== null) return true;
  }

  return false;
}

/**
 * Pure first-tap answer locking helper used across ALL quiz modes.
 * Only the very first option tap for a question is accepted; subsequent taps are rejected immediately.
 */
export function tryLockQuizAnswer(params: {
  currentAnswers: Record<string, number | null>;
  lockedQuestionIds: string[];
  questionId: string;
  optionIndex: number;
}): LockQuizAnswerResult {
  const cleanId = (params.questionId || '').trim();
  if (!cleanId) {
    return {
      accepted: false,
      reason: 'invalid_question',
      nextAnswers: params.currentAnswers,
      nextLockedQuestionIds: params.lockedQuestionIds,
    };
  }

  if (typeof params.optionIndex !== 'number' || !Number.isInteger(params.optionIndex) || params.optionIndex < 0) {
    return {
      accepted: false,
      reason: 'invalid_option',
      nextAnswers: params.currentAnswers,
      nextLockedQuestionIds: params.lockedQuestionIds,
    };
  }

  if (isQuestionLocked(cleanId, params.currentAnswers, params.lockedQuestionIds)) {
    return {
      accepted: false,
      reason: 'already_locked',
      nextAnswers: params.currentAnswers,
      nextLockedQuestionIds: params.lockedQuestionIds,
    };
  }

  const nextAnswers: Record<string, number | null> = {
    ...params.currentAnswers,
    [cleanId]: params.optionIndex,
  };
  const nextLockedQuestionIds = params.lockedQuestionIds.includes(cleanId)
    ? params.lockedQuestionIds
    : [...params.lockedQuestionIds, cleanId];

  return {
    accepted: true,
    nextAnswers,
    nextLockedQuestionIds,
  };
}

/**
 * Compute course-wise leaderboard points for a finalized quiz attempt.
 * - Awards 1 point per unique correct answer.
 * - Awards 0 points for incorrect or unanswered questions.
 * - Strictly prevents duplicate points within the same attempt, on retries/refreshes,
 *   and across reattempts of already-awarded questions in the same course.
 */
export function computeLeaderboardAward(input: ComputeLeaderboardAwardInput): ComputeLeaderboardAwardResult {
  const cleanCourseId = (input.courseId || '').trim();
  const cleanAttemptId = (input.attemptId || '').trim();
  const maxAwardedIds = input.maxAwardedIds ?? DEFAULT_MAX_AWARDED_QUESTION_IDS;
  const maxProcessedAttemptIds = input.maxProcessedAttemptIds ?? DEFAULT_MAX_PROCESSED_ATTEMPT_IDS;

  const existingAwardedList = Array.from(new Set(
    Array.from(input.previouslyAwardedQuestionIds || [])
      .map((id) => (typeof id === 'string' ? id.trim() : ''))
      .filter(Boolean)
  ));
  const existingAwardedSet = new Set(existingAwardedList);

  const existingAttemptList = Array.from(new Set(
    Array.from(input.previouslyProcessedAttemptIds || [])
      .map((id) => (typeof id === 'string' ? id.trim() : ''))
      .filter(Boolean)
  ));
  const existingAttemptSet = new Set(existingAttemptList);

  const questions = Array.isArray(input.questions) ? input.questions : [];
  if (!cleanCourseId || !cleanAttemptId) {
    return {
      isDuplicateAttempt: false,
      newPoints: 0,
      newlyAwardedQuestionIds: [],
      skippedDuplicateQuestionIds: [],
      correctCountInAttempt: 0,
      totalQuestionsInAttempt: questions.length,
      nextAwardedQuestionIds: existingAwardedList.slice(-maxAwardedIds),
      nextProcessedAttemptIds: existingAttemptList.slice(-maxProcessedAttemptIds),
    };
  }

  if (existingAttemptSet.has(cleanAttemptId)) {
    return {
      isDuplicateAttempt: true,
      newPoints: 0,
      newlyAwardedQuestionIds: [],
      skippedDuplicateQuestionIds: [],
      correctCountInAttempt: 0,
      totalQuestionsInAttempt: questions.length,
      nextAwardedQuestionIds: existingAwardedList.slice(-maxAwardedIds),
      nextProcessedAttemptIds: existingAttemptList.slice(-maxProcessedAttemptIds),
    };
  }

  const seenInAttempt = new Set<string>();
  const newlyAwardedQuestionIds: string[] = [];
  const skippedDuplicateQuestionIds: string[] = [];
  let correctCountInAttempt = 0;

  for (const q of questions) {
    if (!q) continue;
    // If question carries an explicit courseId that differs from the target course, never cross-credit.
    if (q.courseId && q.courseId.trim() !== '' && q.courseId.trim() !== cleanCourseId) {
      continue;
    }

    const stableId = buildStableQuestionId(q);
    if (!stableId) continue;

    // Prevent duplicate credit for the same question appearing multiple times within one attempt.
    if (seenInAttempt.has(stableId)) {
      skippedDuplicateQuestionIds.push(stableId);
      continue;
    }
    seenInAttempt.add(stableId);

    const selected = getSelectedAnswerForQuestion(input.selectedAnswers, q);
    if (selected === null || selected !== q.correctAnswer) {
      continue;
    }

    correctCountInAttempt++;

    if (existingAwardedSet.has(stableId)) {
      skippedDuplicateQuestionIds.push(stableId);
      continue;
    }

    existingAwardedSet.add(stableId);
    newlyAwardedQuestionIds.push(stableId);
  }

  const nextAwardedQuestionIds = [...existingAwardedList, ...newlyAwardedQuestionIds].slice(-maxAwardedIds);
  const nextProcessedAttemptIds = [...existingAttemptList, cleanAttemptId].slice(-maxProcessedAttemptIds);

  return {
    isDuplicateAttempt: false,
    newPoints: newlyAwardedQuestionIds.length,
    newlyAwardedQuestionIds,
    skippedDuplicateQuestionIds,
    correctCountInAttempt,
    totalQuestionsInAttempt: questions.length,
    nextAwardedQuestionIds,
    nextProcessedAttemptIds,
  };
}

/**
 * Aggregate points from a student's existing completed attempts for a single course,
 * deduplicating strictly against previously awarded question IDs and attempt IDs.
 */
export function computeBackfillAwardForCourse(input: ComputeBackfillAwardInput): ComputeBackfillAwardResult {
  const cleanCourseId = (input.courseId || '').trim();
  const cleanStudentId = (input.studentId || '').trim();
  const maxAwardedIds = input.maxAwardedIds ?? DEFAULT_MAX_AWARDED_QUESTION_IDS;
  const maxProcessedAttemptIds = input.maxProcessedAttemptIds ?? DEFAULT_MAX_PROCESSED_ATTEMPT_IDS;

  let currentAwarded = Array.from(new Set(
    Array.from(input.previouslyAwardedQuestionIds || [])
      .map((id) => (typeof id === 'string' ? id.trim() : ''))
      .filter(Boolean)
  ));
  let currentAttempts = Array.from(new Set(
    Array.from(input.previouslyProcessedAttemptIds || [])
      .map((id) => (typeof id === 'string' ? id.trim() : ''))
      .filter(Boolean)
  ));

  const newlyAwardedQuestionIds: string[] = [];
  const newlyProcessedAttemptIds: string[] = [];
  let eligibleAttemptsCount = 0;
  let lastAwardedAt = '';

  const matchingAttempts = (input.attempts || [])
    .filter((att) => {
      if (!att) return false;
      const attCourseId = (att.courseId || '').trim();
      if (!attCourseId || attCourseId !== cleanCourseId) return false;
      if (att.status !== 'completed' && att.status !== 'auto_submitted') return false;
      if (cleanStudentId && att.studentId && att.studentId.trim() !== cleanStudentId) return false;
      return true;
    })
    .slice()
    .sort((a, b) => {
      const aTime = a.submittedAt ? Date.parse(a.submittedAt) : 0;
      const bTime = b.submittedAt ? Date.parse(b.submittedAt) : 0;
      return (Number.isFinite(aTime) ? aTime : 0) - (Number.isFinite(bTime) ? bTime : 0);
    });

  for (const att of matchingAttempts) {
    const attemptId = (att.attemptId || att.id || '').trim();
    if (!attemptId) continue;

    const award = computeLeaderboardAward({
      courseId: cleanCourseId,
      attemptId,
      questions: Array.isArray(att.questions) ? att.questions : [],
      selectedAnswers: att.selectedAnswers || {},
      previouslyAwardedQuestionIds: currentAwarded,
      previouslyProcessedAttemptIds: currentAttempts,
      maxAwardedIds,
      maxProcessedAttemptIds,
    });

    if (award.isDuplicateAttempt) continue;

    eligibleAttemptsCount++;
    newlyProcessedAttemptIds.push(attemptId);
    if (award.newlyAwardedQuestionIds.length > 0) {
      newlyAwardedQuestionIds.push(...award.newlyAwardedQuestionIds);
      if (att.submittedAt && (!lastAwardedAt || att.submittedAt > lastAwardedAt)) {
        lastAwardedAt = att.submittedAt;
      }
    }
    currentAwarded = award.nextAwardedQuestionIds;
    currentAttempts = award.nextProcessedAttemptIds;
  }

  return {
    newPoints: newlyAwardedQuestionIds.length,
    newlyAwardedQuestionIds,
    newlyProcessedAttemptIds,
    eligibleAttemptsCount,
    lastAwardedAt,
    nextAwardedQuestionIds: currentAwarded,
    nextProcessedAttemptIds: currentAttempts,
  };
}

/**
 * Rank course leaderboard entries strictly by total accumulated points descending.
 * Deterministic tie-breaking: earlier lastAwardedAt, then studentName, then studentId.
 */
export function rankCourseLeaderboardEntries<T extends RankableCourseLeaderboardEntry>(
  entries: T[]
): RankedCourseLeaderboardEntry<T>[] {
  const sorted = [...entries].sort((a, b) => {
    const ptsA = Number.isFinite(a.totalPoints) ? Math.max(0, Math.floor(a.totalPoints)) : 0;
    const ptsB = Number.isFinite(b.totalPoints) ? Math.max(0, Math.floor(b.totalPoints)) : 0;
    if (ptsB !== ptsA) return ptsB - ptsA;

    const timeA = a.lastAwardedAt ? Date.parse(a.lastAwardedAt) : Number.MAX_SAFE_INTEGER;
    const timeB = b.lastAwardedAt ? Date.parse(b.lastAwardedAt) : Number.MAX_SAFE_INTEGER;
    const safeTimeA = Number.isFinite(timeA) ? timeA : Number.MAX_SAFE_INTEGER;
    const safeTimeB = Number.isFinite(timeB) ? timeB : Number.MAX_SAFE_INTEGER;
    if (safeTimeA !== safeTimeB) return safeTimeA - safeTimeB;

    const nameCompare = (a.studentName || '').localeCompare(b.studentName || '');
    if (nameCompare !== 0) return nameCompare;

    return (a.studentId || '').localeCompare(b.studentId || '');
  });

  return sorted.map((entry, idx) => ({
    ...entry,
    totalPoints: Number.isFinite(entry.totalPoints) ? Math.max(0, Math.floor(entry.totalPoints)) : 0,
    rank: idx + 1,
  }));
}

/**
 * Build a user-scoped persistence key for active quiz session restoration.
 */
export function buildActiveQuizPersistenceKey(params: {
  userId?: string | null;
  mode?: string | null;
  courseId?: string | null;
  chapterId?: string | null;
  lectureId?: string | null;
}): string {
  const cleanUser = (params.userId || 'guest').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanMode = (params.mode || 'exam').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const cleanCourse = (params.courseId || 'course').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  if (params.lectureId && params.lectureId.trim()) {
    const cleanLec = params.lectureId.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    return `nexora_active_quiz_${cleanUser}_${cleanMode}_${cleanCourse}_lec_${cleanLec}`;
  }
  const cleanChap = (params.chapterId || params.courseId || 'all').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return `nexora_active_quiz_${cleanUser}_${cleanMode}_${cleanCourse}_chap_${cleanChap}`;
}

export function formatCoursePointsLabel(points: number, language: 'bn' | 'en'): string {
  const safePoints = Number.isFinite(points) ? Math.max(0, Math.floor(points)) : 0;
  return language === 'bn' ? `${safePoints} পয়েন্ট` : `${safePoints} pts`;
}
