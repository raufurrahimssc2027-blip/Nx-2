import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  getCachedViewDataSync,
  isCachedViewDataFreshSync,
  setCachedViewData,
} from './appViewCache';
import {
  computeAuthoritativeRemainingSeconds,
  getExamSchedulePhase,
  getOfficialAttemptDocId,
  hasNonEmptySelectedAnswers,
  isAttemptExpired,
  isLeaderboardUnlocked,
  normalizeOptionLetter,
  rankExamLeaderboardEntries,
  resolveOmrEntryOutcome,
  resolveSubmissionPolicy,
  sanitizeExamImageUrl,
  sanitizeOptionImages,
  toAttemptModeCode,
  type OmrEntryOutcome,
} from './examLogic';
import { OMR_EXAM_PUBLIC_COLLECTION } from './omrExamService';
import type {
  ExamAttemptRecord,
  ExamLeaderboardEntry,
  ExamSubmissionMode,
  OmrSetCode,
  QuizQuestion,
  StudentExamSummary,
} from '../types';

export const EXAM_ATTEMPTS_COLLECTION = 'examAttempts';
export const EXAM_LEADERBOARDS_COLLECTION = 'examLeaderboards';

const SET_CODES: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];
const LOCAL_PRACTICE_ATTEMPTS_PREFIX = 'nexora_exam_practice_';
const LOCAL_OFFICIAL_ATTEMPTS_PREFIX = 'nexora_exam_official_';
const LOCAL_ACTIVE_ATTEMPT_PREFIX = 'nexora_exam_active_';
const LOCAL_DRAFT_PREFIX = 'nexora_exam_draft_';
const EXAM_LEADERBOARD_CACHE_PREFIX = 'pub:examLb:';
const IDB_NAME = 'nexora_exam_recovery_db';
const IDB_STORE = 'drafts';

export interface StudentExamQuestion {
  id: string;
  position: number;
  question: string;
  options: string[];
  imageUrl?: string;
  optionImages?: Array<string | null>;
  correctAnswer?: number | null;
  explanation?: string;
}

export interface StartExamResult {
  attempt: ExamAttemptRecord;
  resumed: boolean;
  expired?: boolean;
  alreadySubmitted?: boolean;
  omrEntryState?: OmrEntryOutcome;
  serverNowMs: number;
  source: 'server' | 'local_fallback';
}

async function getAuthHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  try {
    const token = await user.getIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

/**
 * Fetches authoritative server time so device clock changes cannot unlock
 * leaderboards early or bypass exam deadlines.
 */
export async function fetchAuthoritativeServerTimeMs(): Promise<number> {
  try {
    const res = await fetch('/api/exams/server-time', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (typeof data?.serverNowMs === 'number' && Number.isFinite(data.serverNowMs)) {
        return data.serverNowMs;
      }
    }
  } catch {
    // Graceful network fallback only if offline
  }
  return Date.now();
}

function pickStudentSetCode(examId: string, uid: string): OmrSetCode {
  let h = 2166136261;
  const seed = `${examId}:${uid}`;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return SET_CODES[Math.abs(h) % SET_CODES.length];
}

function readLocalQuestionCacheForExam(exam: StudentExamSummary): Map<string, QuizQuestion> {
  const qMap = new Map<string, QuizQuestion>();
  const ingest = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const q = raw as Partial<QuizQuestion>;
      const qId = String(q?.id || q?.questionId || '').trim();
      if (!qId || !q?.question) continue;
      if (q.courseId && exam.courseId && q.courseId !== exam.courseId) continue;
      if (q.chapterId && exam.chapterId && q.chapterId !== exam.chapterId) continue;
      const normalized = { ...(q as QuizQuestion), id: qId };
      qMap.set(qId, normalized);
      if (normalized.questionId) qMap.set(normalized.questionId, normalized);
    }
  };

  // 1. Reuse existing Quiz chapter SWR cache (0 Firestore reads)
  ingest(getCachedViewDataSync<QuizQuestion[]>(`pub:quizQ:${exam.courseId}:${exam.subjectId}:${exam.chapterId}`));
  ingest(getCachedViewDataSync<QuizQuestion[]>(`pub:quizQ:${exam.courseId}:${exam.subjectId}:all`));

  // 2. Reuse local quiz questions cache (0 Firestore reads)
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem('nexora_local_quiz_questions');
      if (raw) ingest(JSON.parse(raw));
    }
  } catch {
    // ignore storage errors
  }
  return qMap;
}

function readLocalPracticeAttemptsMap(
  courseId: string,
  studentUid: string
): Record<string, ExamAttemptRecord> {
  const result: Record<string, ExamAttemptRecord> = {};
  try {
    if (typeof window === 'undefined' || !window.localStorage) return result;
    const raw = window.localStorage.getItem(`${LOCAL_PRACTICE_ATTEMPTS_PREFIX}${studentUid}_${courseId}`);
    if (!raw) return result;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, ExamAttemptRecord>;
    }
  } catch {
    // ignore
  }
  return result;
}

function saveLocalPracticeAttempt(attempt: ExamAttemptRecord): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const key = `${LOCAL_PRACTICE_ATTEMPTS_PREFIX}${attempt.studentUid}_${attempt.courseId}`;
    const existing = readLocalPracticeAttemptsMap(attempt.courseId, attempt.studentUid);
    existing[attempt.examId] = attempt;
    window.localStorage.setItem(key, JSON.stringify(existing));
  } catch {
    // ignore
  }
}

export function isFirestoreQuotaOrUnavailableError(err: unknown): boolean {
  const codeRaw = (err as any)?.code;
  const code = String(codeRaw ?? '').toLowerCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    codeRaw === 8 ||
    code === 'resource-exhausted' ||
    code === 'resource_exhausted' ||
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    msg.includes('quota exceeded') ||
    msg.includes('resource-exhausted') ||
    msg.includes('resource_exhausted') ||
    msg.includes('server_quota_exhausted')
  );
}

function readLocalOfficialAttemptsMap(
  courseId: string,
  studentUid: string
): Record<string, ExamAttemptRecord> {
  const result: Record<string, ExamAttemptRecord> = {};
  try {
    if (typeof window === 'undefined' || !window.localStorage) return result;
    const raw = window.localStorage.getItem(`${LOCAL_OFFICIAL_ATTEMPTS_PREFIX}${studentUid}_${courseId}`);
    if (!raw) return result;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, ExamAttemptRecord>;
    }
  } catch {
    // ignore
  }
  return result;
}

function saveLocalOfficialAttempt(attempt: ExamAttemptRecord): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (!attempt.studentUid || !attempt.courseId || !attempt.examId) return;
    const key = `${LOCAL_OFFICIAL_ATTEMPTS_PREFIX}${attempt.studentUid}_${attempt.courseId}`;
    const existing = readLocalOfficialAttemptsMap(attempt.courseId, attempt.studentUid);
    existing[attempt.examId] = attempt;
    window.localStorage.setItem(key, JSON.stringify(existing));
  } catch {
    // ignore
  }
}

function upsertCachedLeaderboardEntry(examId: string, entry: ExamLeaderboardEntry): void {
  if (!examId || !entry?.studentUid) return;
  try {
    const cacheKey = `${EXAM_LEADERBOARD_CACHE_PREFIX}${examId}`;
    const existing = getCachedViewDataSync<ExamLeaderboardEntry[]>(cacheKey);
    const list = Array.isArray(existing)
      ? existing.filter((e) => e && e.studentUid !== entry.studentUid)
      : [];
    list.push(entry);
    setCachedViewData(cacheKey, rankExamLeaderboardEntries(list));
  } catch {
    // ignore
  }
}

function readLocalActiveAttempt(
  studentUid: string,
  examId: string,
  mode: ExamSubmissionMode
): ExamAttemptRecord | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${LOCAL_ACTIVE_ATTEMPT_PREFIX}${studentUid}_${examId}_${mode}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ExamAttemptRecord;
    return parsed && parsed.id && parsed.status === 'in_progress' ? parsed : null;
  } catch {
    return null;
  }
}

export function getActiveLocalExamAttemptSync(
  studentUid: string,
  examId: string
): ExamAttemptRecord | null {
  if (!studentUid || !examId) return null;
  return (
    readLocalActiveAttempt(studentUid, examId, 'online') ||
    readLocalActiveAttempt(studentUid, examId, 'omr_digital')
  );
}

function saveLocalActiveAttempt(attempt: ExamAttemptRecord): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      `${LOCAL_ACTIVE_ATTEMPT_PREFIX}${attempt.studentUid}_${attempt.examId}_${attempt.mode}`,
      JSON.stringify(attempt)
    );
  } catch {
    // ignore
  }
}

function clearLocalActiveAttempt(studentUid: string, examId: string, mode: ExamSubmissionMode): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(`${LOCAL_ACTIVE_ATTEMPT_PREFIX}${studentUid}_${examId}_${mode}`);
  } catch {
    // ignore
  }
}

function openDraftDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeDraftToIndexedDb(key: string, payload: unknown): Promise<void> {
  const database = await openDraftDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(payload, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      database.close();
    }
  });
}

async function readDraftFromIndexedDb(
  key: string
): Promise<{ selectedAnswers?: Record<string, number | string | null>; updatedAt?: string } | null> {
  const database = await openDraftDb();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      database.close();
    }
  });
}

async function deleteDraftFromIndexedDb(key: string): Promise<void> {
  const database = await openDraftDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    } finally {
      database.close();
    }
  });
}

export function readLocalExamDraftSync(
  studentUid: string,
  attemptId: string
): Record<string, number | string | null> {
  if (!studentUid || !attemptId) return {};
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(`${LOCAL_DRAFT_PREFIX}${studentUid}_${attemptId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.selectedAnswers && typeof parsed.selectedAnswers === 'object') {
          return parsed.selectedAnswers as Record<string, number | string | null>;
        }
      }
    }
  } catch {
    // ignore
  }
  return {};
}

export async function readLocalExamDraftRecovered(
  studentUid: string,
  attemptId: string
): Promise<Record<string, number | string | null>> {
  const syncAnswers = readLocalExamDraftSync(studentUid, attemptId);
  if (Object.keys(syncAnswers).length > 0) return syncAnswers;
  const idbRecord = await readDraftFromIndexedDb(`${LOCAL_DRAFT_PREFIX}${studentUid}_${attemptId}`);
  if (idbRecord?.selectedAnswers && typeof idbRecord.selectedAnswers === 'object') {
    return idbRecord.selectedAnswers;
  }
  return {};
}

export function clearLocalExamDraft(studentUid: string, examId: string, attemptId?: string): void {
  clearLocalActiveAttempt(studentUid, examId, 'online');
  clearLocalActiveAttempt(studentUid, examId, 'omr_digital');
  if (attemptId) {
    const key = `${LOCAL_DRAFT_PREFIX}${studentUid}_${attemptId}`;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // ignore
    }
    void deleteDraftFromIndexedDb(key);
  }
}

const EXAM_LIST_FRESH_MS = 10 * 60 * 1000;
const EXAM_ATTEMPTS_FRESH_MS = 5 * 60 * 1000;

function resolveQuestionsFromLocalQuizCache(exam: StudentExamSummary): StudentExamQuestion[] {
  const localQuizMap = readLocalQuestionCacheForExam(exam);
  if (localQuizMap.size === 0) return [];

  // Exact match by exam.questionIds first so students always get the exact exam pool
  if (Array.isArray(exam.questionIds) && exam.questionIds.length > 0) {
    const matched: StudentExamQuestion[] = [];
    for (const qId of exam.questionIds) {
      const q = localQuizMap.get(qId);
      if (!q) continue;
      const imageUrl = sanitizeExamImageUrl(q.questionImageUrl || q.imageUrl);
      const optionImages = sanitizeOptionImages(q.optionImages);
      matched.push({
        id: q.id,
        position: matched.length + 1,
        question: q.question,
        options: Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'],
        ...(imageUrl ? { imageUrl } : {}),
        ...(optionImages ? { optionImages } : {}),
      });
    }
    if (matched.length === exam.questionIds.length) {
      return matched;
    }
    // Partial match is only usable when it already covers totalQuestions
    if (exam.totalQuestions > 0 && matched.length >= exam.totalQuestions) {
      return matched.slice(0, exam.totalQuestions);
    }
    return [];
  }

  // Fallback only when exam.questionIds metadata is absent on legacy summaries
  const unique = Array.from(new Set(localQuizMap.values()));
  const mapped: StudentExamQuestion[] = unique.map((q, idx) => {
    const imageUrl = sanitizeExamImageUrl(q.questionImageUrl || q.imageUrl);
    const optionImages = sanitizeOptionImages(q.optionImages);
    return {
      id: q.id,
      position: idx + 1,
      question: q.question,
      options: Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'],
      ...(imageUrl ? { imageUrl } : {}),
      ...(optionImages ? { optionImages } : {}),
    };
  });
  return exam.totalQuestions > 0 ? mapped.slice(0, exam.totalQuestions) : mapped;
}

function getExamQuestionsSyncInternal(
  exam: StudentExamSummary,
  setCode: OmrSetCode
): { questions: StudentExamQuestion[]; source: 'embedded' | 'local_cache' } | null {
  const examCacheKey = `pub:examQ:${exam.id}:${setCode}`;

  // 1. Embedded student-safe publicQuestions (0 reads, instant)
  if (Array.isArray(exam.publicQuestions) && exam.publicQuestions.length > 0) {
    const questions: StudentExamQuestion[] = exam.publicQuestions.map((q, idx) => {
      const imageUrl = sanitizeExamImageUrl(q.imageUrl);
      const optionImages = sanitizeOptionImages(q.optionImages);
      return {
        id: q.id,
        position: idx + 1,
        question: q.question,
        options: Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'],
        ...(imageUrl ? { imageUrl } : {}),
        ...(optionImages ? { optionImages } : {}),
      };
    });
    return { questions, source: 'embedded' };
  }

  // 2. Cached exam questions for this exact exam/set
  const cachedExamQuestions = getCachedViewDataSync<StudentExamQuestion[]>(examCacheKey);
  if (Array.isArray(cachedExamQuestions) && cachedExamQuestions.length > 0) {
    return { questions: cachedExamQuestions, source: 'local_cache' };
  }

  // 3. Shared local Quiz cache (exact match by exam.questionIds)
  const fromQuiz = resolveQuestionsFromLocalQuizCache(exam);
  if (fromQuiz.length > 0) {
    return { questions: fromQuiz, source: 'local_cache' };
  }

  return null;
}

function warmExamQuestionsCache(exams: StudentExamSummary[]): void {
  const uid = auth.currentUser?.uid || 'guest';
  for (const exam of exams) {
    const setCode = pickStudentSetCode(exam.id, uid);
    const hit = getExamQuestionsSyncInternal(exam, setCode);
    if (hit && hit.questions.length > 0) {
      setCachedViewData(`pub:examQ:${exam.id}:${setCode}`, hit.questions);
    }
  }
}

/**
 * Synchronous read of cached published course exams for 0ms instant rendering (mirrors QuizCourseView).
 */
export function getCachedPublishedCourseExamsSync(courseId: string): StudentExamSummary[] | undefined {
  const cleanCourseId = (courseId || '').trim();
  if (!cleanCourseId) return undefined;
  return getCachedViewDataSync<StudentExamSummary[]>(`pub:examList:${cleanCourseId}`);
}

export function getCachedPublishedChapterExamsSync(
  courseId: string,
  chapterId: string
): StudentExamSummary[] | undefined {
  const list = getCachedPublishedCourseExamsSync(courseId);
  if (!list) return undefined;
  return list.filter((e) => e.chapterId === chapterId);
}

/**
 * Synchronous read of cached student exam attempts (+ localStorage practice attempts) for 0ms rendering.
 */
export function getCachedStudentExamAttemptsSync(
  courseId: string,
  studentUid: string
): Record<string, { official?: ExamAttemptRecord; latestPractice?: ExamAttemptRecord }> {
  const map: Record<string, { official?: ExamAttemptRecord; latestPractice?: ExamAttemptRecord }> = {};
  if (!courseId || !studentUid) return map;

  const cached = getCachedViewDataSync<
    Record<string, { official?: ExamAttemptRecord; latestPractice?: ExamAttemptRecord }>
  >(`u:${studentUid}:examAttempts:${courseId}`);
  if (cached && typeof cached === 'object') {
    for (const [examId, entry] of Object.entries(cached)) {
      map[examId] = { ...entry };
    }
  }

  const localOfficials = readLocalOfficialAttemptsMap(courseId, studentUid);
  for (const [examId, rec] of Object.entries(localOfficials)) {
    if (!map[examId]) map[examId] = {};
    const cur = map[examId].official;
    if (
      !cur ||
      (cur.status !== 'submitted' && rec.status === 'submitted') ||
      (cur.status !== 'submitted' && !cur.omrLocked && rec.omrLocked) ||
      new Date(rec.updatedAt || 0).getTime() >= new Date(cur.updatedAt || 0).getTime()
    ) {
      map[examId].official = rec;
    }
  }

  const localPractices = readLocalPracticeAttemptsMap(courseId, studentUid);
  for (const [examId, rec] of Object.entries(localPractices)) {
    if (!map[examId]) map[examId] = {};
    map[examId].latestPractice = rec;
  }
  return map;
}

/**
 * Zero-load synchronous exam session bootstrap — mirrors QuizEngineView so exams open in 0ms
 * with NO loading spinner whenever questions are embedded or already cached locally.
 */
export function prepareInstantExamSessionSync(params: {
  exam: StudentExamSummary;
  mode: ExamSubmissionMode;
  studentName: string;
  studentAccountNumber?: string;
  studentRegistrationNumber?: string;
  studentAvatarUrl?: string;
  existingOfficialAttempt?: ExamAttemptRecord | null;
  serverNowMsHint?: number;
}): {
  attempt: ExamAttemptRecord;
  questions: StudentExamQuestion[];
  selectedAnswers: Record<string, number | string | null>;
  timeLeftSecs: number;
  resumed: boolean;
  source: 'embedded' | 'local_cache';
} | null {
  const {
    exam,
    mode,
    studentName,
    studentAccountNumber,
    studentRegistrationNumber,
    studentAvatarUrl,
    existingOfficialAttempt,
    serverNowMsHint,
  } = params;
  const uid = auth.currentUser?.uid || 'guest';
  const nowMs =
    typeof serverNowMsHint === 'number' && Number.isFinite(serverNowMsHint)
      ? serverNowMsHint
      : Date.now();

    const phase = getExamSchedulePhase(exam, nowMs);
  if (phase === 'upcoming') return null;

  // Check for existing active local attempt first (supports cross-mode recovery!)
  const localActiveSame = readLocalActiveAttempt(uid, exam.id, mode);
  const localActiveOther = readLocalActiveAttempt(uid, exam.id, mode === 'online' ? 'omr_digital' : 'online');
  const localActive = localActiveSame || localActiveOther;
  const canResume =
    localActive &&
    (!localActive.deadlineAt || new Date(localActive.deadlineAt).getTime() > nowMs);
  const setCode = canResume && localActive ? localActive.setCode : pickStudentSetCode(exam.id, uid);

  const qHit = getExamQuestionsSyncInternal(exam, setCode);
  if (!qHit || qHit.questions.length === 0) {
    return null;
  }

  let attempt: ExamAttemptRecord;
  let resumed = false;

  if (canResume && localActive) {
    attempt = {
      ...localActive,
      mode,
      attemptMode: toAttemptModeCode(mode),
    };
    resumed = true;
  } else {
    const policy = resolveSubmissionPolicy({
      exam,
      mode,
      nowMs,
      hasExistingOfficialSubmission: existingOfficialAttempt?.status === 'submitted',
    });
    const nowIso = new Date(nowMs).toISOString();
    const attemptId =
      policy.attemptType === 'official'
        ? getOfficialAttemptDocId(exam.id, uid)
        : `${exam.id}_${uid}_practice_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
    const endLimitMs = new Date(exam.endDateTime).getTime();
    const deadlineMs =
      policy.attemptType === 'official' && Number.isFinite(endLimitMs)
        ? Math.min(nowMs + exam.durationMinutes * 60 * 1000, endLimitMs)
        : nowMs + exam.durationMinutes * 60 * 1000;

    attempt = {
      id: attemptId,
      examId: exam.id,
      courseId: exam.courseId,
      subjectId: exam.subjectId,
      chapterId: exam.chapterId,
      studentUid: uid,
      studentName: (studentName || 'Student').slice(0, 120),
      studentAccountNumber: (studentAccountNumber || 'NX-STUDENT').slice(0, 40),
      studentRegistrationNumber: (studentRegistrationNumber || '').slice(0, 40),
      studentAvatarUrl: (studentAvatarUrl || '').slice(0, 1024),
      attemptType: policy.attemptType,
      mode,
      attemptMode: policy.attemptMode,
      isLateSubmission: policy.isLateSubmission,
      leaderboardEligible: policy.leaderboardEligible,
      setCode,
      status: 'in_progress',
      selectedAnswers: {},
      correctCount: 0,
      wrongCount: 0,
      skippedCount: qHit.questions.length,
      obtainedMarks: 0,
      negativeDeduction: 0,
      totalMarks: exam.totalMarks,
      totalQuestions: qHit.questions.length,
      percentage: 0,
      timeTakenSeconds: 0,
      startedAt: nowIso,
      submittedAt: null,
      deadlineAt: new Date(deadlineMs).toISOString(),
      updatedAt: nowIso,
    };
    saveLocalActiveAttempt(attempt);
  }

  let selectedAnswers: Record<string, number | string | null> = {
    ...(attempt.selectedAnswers || {}),
  };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(`nexora_exam_draft_${attempt.studentUid}_${attempt.id}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.selectedAnswers && typeof parsed.selectedAnswers === 'object') {
          selectedAnswers = { ...selectedAnswers, ...parsed.selectedAnswers };
        }
      }
    }
  } catch {
    // ignore
  }

  const deadlineMs = attempt.deadlineAt
    ? new Date(attempt.deadlineAt).getTime()
    : nowMs + exam.durationMinutes * 60 * 1000;
  const timeLeftSecs = Math.max(0, Math.round((deadlineMs - nowMs) / 1000));

  return {
    attempt,
    questions: qHit.questions,
    selectedAnswers,
    timeLeftSecs,
    resumed,
    source: qHit.source,
  };
}

/**
 * Fetches all published exams belonging to a Course from the SINGLE shared exam system.
 * Cached in appViewCache with SWR freshness so opening exams uses minimal/zero extra Firestore quota.
 */
export async function listPublishedCourseExams(
  courseId: string,
  options?: { forceRefresh?: boolean }
): Promise<{
  exams: StudentExamSummary[];
  serverNowMs: number;
}> {
  const cleanCourseId = (courseId || '').trim();
  if (!cleanCourseId) return { exams: [], serverNowMs: Date.now() };

  const cacheKey = `pub:examList:${cleanCourseId}`;
  const cached = getCachedViewDataSync<StudentExamSummary[]>(cacheKey);

  // Skip network call entirely when cached list is still fresh (mirrors QuizCourseView 15-min cache)
  if (
    !options?.forceRefresh &&
    Array.isArray(cached) &&
    isCachedViewDataFreshSync(cacheKey, EXAM_LIST_FRESH_MS)
  ) {
    warmExamQuestionsCache(cached);
    return { exams: cached, serverNowMs: Date.now() };
  }

  try {
    const headers = await getAuthHeader();
    const res = await fetch(`/api/exams/course/${encodeURIComponent(cleanCourseId)}`, {
      headers,
      cache: 'no-store',
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && Array.isArray(data.exams)) {
        const exams = data.exams as StudentExamSummary[];
        setCachedViewData(cacheKey, exams);
        warmExamQuestionsCache(exams);
        return {
          exams,
          serverNowMs:
            typeof data.serverNowMs === 'number' ? data.serverNowMs : Date.now(),
        };
      }
    }
  } catch {
    // Fall back to cached / student-safe omrExamPublic projection
  }

  const serverNowMs = await fetchAuthoritativeServerTimeMs();
  try {
    const q = query(
      collection(db, OMR_EXAM_PUBLIC_COLLECTION),
      where('courseId', '==', cleanCourseId),
      where('status', '==', 'published'),
      limit(100)
    );
    const snap = await getDocs(q);
    const exams: StudentExamSummary[] = snap.docs.map((d) => {
      const raw = d.data() as StudentExamSummary;
      return {
        ...raw,
        id: d.id,
      };
    });
    exams.sort((a, b) => new Date(b.startDateTime || 0).getTime() - new Date(a.startDateTime || 0).getTime());
    setCachedViewData(cacheKey, exams);
    warmExamQuestionsCache(exams);
    return { exams, serverNowMs };
  } catch (err) {
    console.warn('[StudentExamService] Public course exams fetch notice:', err);
    return { exams: cached || [], serverNowMs };
  }
}

export async function listPublishedChapterExams(
  courseId: string,
  chapterId: string,
  options?: { forceRefresh?: boolean }
): Promise<{
  exams: StudentExamSummary[];
  serverNowMs: number;
}> {
  const { exams, serverNowMs } = await listPublishedCourseExams(courseId, options);
  return {
    exams: exams.filter((e) => e.chapterId === chapterId),
    serverNowMs,
  };
}

export async function getStudentExamAttemptsForCourse(
  courseId: string,
  studentUid: string,
  options?: { forceRefresh?: boolean }
): Promise<Record<string, { official?: ExamAttemptRecord; latestPractice?: ExamAttemptRecord }>> {
  const map: Record<string, { official?: ExamAttemptRecord; latestPractice?: ExamAttemptRecord }> = {};
  if (!courseId || !studentUid) return map;

  const cacheKey = `u:${studentUid}:examAttempts:${courseId}`;

  // Return fresh cached attempts with 0 Firestore reads
  if (!options?.forceRefresh && isCachedViewDataFreshSync(cacheKey, EXAM_ATTEMPTS_FRESH_MS)) {
    return getCachedStudentExamAttemptsSync(courseId, studentUid);
  }

  // Always hydrate local Official & Practice attempts with 0 Firestore reads (survives quota limits!)
  const localOfficials = readLocalOfficialAttemptsMap(courseId, studentUid);
  for (const [examId, rec] of Object.entries(localOfficials)) {
    if (!map[examId]) map[examId] = {};
    map[examId].official = rec;
  }
  const localPractices = readLocalPracticeAttemptsMap(courseId, studentUid);
  for (const [examId, rec] of Object.entries(localPractices)) {
    if (!map[examId]) map[examId] = {};
    map[examId].latestPractice = rec;
  }

  try {
    const q = query(
      collection(db, EXAM_ATTEMPTS_COLLECTION),
      where('studentUid', '==', studentUid),
      where('courseId', '==', courseId),
      limit(200)
    );
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const rec = { ...(d.data() as ExamAttemptRecord), id: d.id };
      if (!map[rec.examId]) map[rec.examId] = {};
      if (rec.attemptType === 'official') {
        const localOff = map[rec.examId].official;
        if (
          !localOff ||
          rec.status === 'submitted' ||
          (localOff.status !== 'submitted' &&
            new Date(rec.updatedAt || 0).getTime() >= new Date(localOff.updatedAt || 0).getTime())
        ) {
          map[rec.examId].official = rec;
        }
      } else {
        const prev = map[rec.examId].latestPractice;
        if (!prev || new Date(rec.updatedAt || 0).getTime() >= new Date(prev.updatedAt || 0).getTime()) {
          map[rec.examId].latestPractice = rec;
        }
      }
    }
    setCachedViewData(cacheKey, map);
  } catch (err) {
    console.warn('[StudentExamService] Could not fetch student attempts (using local cache):', err);
    return getCachedStudentExamAttemptsSync(courseId, studentUid);
  }
  return map;
}

/**
 * Loads exam questions with ZERO extra Firebase quota whenever possible:
 * 1. Embedded student-safe `exam.publicQuestions` (already loaded with the exam list — 0 reads)
 * 2. Local SWR cache (`pub:examQ:{examId}`, `pub:quizQ:...`, `nexora_local_quiz_questions`) (0 reads)
 * 3. Server API `/api/exams/:examId/questions` (0 client Firestore reads)
 * 4. One-time Firestore fallback cached locally so subsequent opens use 0 reads
 */
export async function fetchExamQuestionsForStudent(params: {
  exam: StudentExamSummary;
  setCode?: OmrSetCode;
}): Promise<{
  setCode: OmrSetCode;
  setLabel: string;
  questions: StudentExamQuestion[];
  serverNowMs: number;
  source: 'embedded' | 'local_cache' | 'server' | 'firestore_fallback';
}> {
  const { exam, setCode } = params;
  const uid = auth.currentUser?.uid || 'guest';
  const chosenSet = setCode || pickStudentSetCode(exam.id, uid);
  const examCacheKey = `pub:examQ:${exam.id}:${chosenSet}`;

  // 1 & 2. ZERO Firebase reads: embedded publicQuestions or exact local cache hit
  const syncHit = getExamQuestionsSyncInternal(exam, chosenSet);
  if (syncHit && syncHit.questions.length > 0) {
    setCachedViewData(examCacheKey, syncHit.questions);
    return {
      setCode: chosenSet,
      setLabel: exam.setLabels?.[chosenSet] || `Set ${chosenSet}`,
      questions: syncHit.questions,
      serverNowMs: Date.now(),
      source: syncHit.source,
    };
  }

  // 3. Server API (uses 0 client Firestore quota)
  try {
    const headers = await getAuthHeader();
    const qs = setCode ? `?setCode=${encodeURIComponent(setCode)}` : '';
    const res = await fetch(`/api/exams/${encodeURIComponent(exam.id)}/questions${qs}`, {
      headers,
      cache: 'no-store',
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && Array.isArray(data.questions) && data.questions.length > 0) {
        const questions = data.questions as StudentExamQuestion[];
        setCachedViewData(examCacheKey, questions);
        return {
          setCode: data.setCode,
          setLabel: data.setLabel || `Set ${data.setCode}`,
          questions,
          serverNowMs: typeof data.serverNowMs === 'number' ? data.serverNowMs : Date.now(),
          source: 'server',
        };
      }
    }
  } catch {
    // Graceful fallback below
  }

  // 4. Last-resort single fallback (cached immediately so it never burns quota twice)
  const serverNowMs = await fetchAuthoritativeServerTimeMs();
  try {
    const pubSnap = await getDoc(doc(db, OMR_EXAM_PUBLIC_COLLECTION, exam.id));
    const pubData = pubSnap.exists()
      ? (pubSnap.data() as StudentExamSummary & { questionIds?: string[] })
      : null;

    if (Array.isArray(pubData?.publicQuestions) && pubData.publicQuestions.length > 0) {
      const questions: StudentExamQuestion[] = pubData.publicQuestions.map((q, idx) => {
        const imageUrl = sanitizeExamImageUrl(q.imageUrl);
        const optionImages = sanitizeOptionImages(q.optionImages);
        return {
          id: q.id,
          position: idx + 1,
          question: q.question,
          options: Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'],
          ...(imageUrl ? { imageUrl } : {}),
          ...(optionImages ? { optionImages } : {}),
        };
      });
      setCachedViewData(examCacheKey, questions);
      return {
        setCode: chosenSet,
        setLabel: exam.setLabels?.[chosenSet] || `Set ${chosenSet}`,
        questions,
        serverNowMs,
        source: 'firestore_fallback',
      };
    }

    const questionIds: string[] = Array.isArray(pubData?.questionIds) ? pubData!.questionIds : [];
    const qSnap = await getDocs(
      query(
        collection(db, 'quizQuestions'),
        where('courseId', '==', exam.courseId),
        where('chapterId', '==', exam.chapterId),
        limit(250)
      )
    );
    const qMap = new Map<string, QuizQuestion>();
    const rawList: QuizQuestion[] = [];
    qSnap.docs.forEach((d) => {
      const q = { ...(d.data() as QuizQuestion), id: d.id };
      rawList.push(q);
      qMap.set(d.id, q);
      if (q.questionId) qMap.set(q.questionId, q);
    });

    // Populate shared Quiz SWR cache so future opens & grading use 0 Firestore reads
    setCachedViewData(`pub:quizQ:${exam.courseId}:${exam.subjectId}:${exam.chapterId}`, rawList);

    const orderedIds = questionIds.length > 0 ? questionIds : Array.from(qMap.keys());
    const questions: StudentExamQuestion[] = orderedIds
      .map((qId, idx) => {
        const q = qMap.get(qId);
        if (!q) return null;
        const imageUrl = sanitizeExamImageUrl(q.questionImageUrl || q.imageUrl);
        const optionImages = sanitizeOptionImages(q.optionImages);
        return {
          id: q.id,
          position: idx + 1,
          question: q.question,
          options: Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'],
          ...(imageUrl ? { imageUrl } : {}),
          ...(optionImages ? { optionImages } : {}),
        };
      })
      .filter(Boolean) as StudentExamQuestion[];

    setCachedViewData(examCacheKey, questions);
    return {
      setCode: chosenSet,
      setLabel: exam.setLabels?.[chosenSet] || `Set ${chosenSet}`,
      questions,
      serverNowMs,
      source: 'firestore_fallback',
    };
  } catch (err) {
    // Quota/offline resilience: check any cached set (A/B/C/D) or local quiz cache before failing
    for (const altSet of SET_CODES) {
      const cachedAlt = getCachedViewDataSync<StudentExamQuestion[]>(`pub:examQ:${exam.id}:${altSet}`);
      if (Array.isArray(cachedAlt) && cachedAlt.length > 0) {
        return {
          setCode: altSet,
          setLabel: exam.setLabels?.[altSet] || `Set ${altSet}`,
          questions: cachedAlt,
          serverNowMs,
          source: 'local_cache',
        };
      }
    }
    const localQuizFallback = resolveQuestionsFromLocalQuizCache(exam);
    if (localQuizFallback.length > 0) {
      return {
        setCode: chosenSet,
        setLabel: exam.setLabels?.[chosenSet] || `Set ${chosenSet}`,
        questions: localQuizFallback,
        serverNowMs,
        source: 'local_cache',
      };
    }
    throw err;
  }
}

/**
 * Authoritatively starts or resumes an exam attempt via the backend `/api/exams/:examId/start`
 * transaction (single official attempt enforced across OMR + Online, server-owned start/deadline timestamps).
 * Falls back gracefully to local attempt creation ONLY when the server Admin SDK is unavailable (503)
 * or offline.
 */
export async function startOrResumeExamAttempt(params: {
  exam: StudentExamSummary;
  mode: ExamSubmissionMode;
  studentName: string;
  studentAccountNumber?: string;
  studentRegistrationNumber?: string;
  studentAvatarUrl?: string;
  existingOfficialAttempt?: ExamAttemptRecord | null;
  serverNowMsHint?: number;
}): Promise<StartExamResult> {
  const {
    exam,
    mode,
    studentName,
    studentAccountNumber,
    studentRegistrationNumber,
    studentAvatarUrl,
    existingOfficialAttempt,
    serverNowMsHint,
  } = params;
  const uid = auth.currentUser?.uid || '';
  if (!uid) {
    throw new Error('Please sign in to start this exam.');
  }

  if (mode === 'online' && exam.onlineExamEnabled === false) {
    throw new Error('Online exam mode is currently unavailable for this exam.');
  }
  if (mode === 'omr_digital' && exam.omrExamEnabled === false) {
    throw new Error('OMR mode is currently unavailable for this exam.');
  }

  // 1. Authoritative backend start/resume transaction first
  let allowLocalFallback = false;
  try {
    const headers = await getAuthHeader();
    const res = await fetch(`/api/exams/${encodeURIComponent(exam.id)}/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({
        mode,
        attemptMode: toAttemptModeCode(mode),
        studentName: (studentName || 'Student').slice(0, 120),
        studentAccountNumber: (studentAccountNumber || 'NX-STUDENT').slice(0, 40),
        studentRegistrationNumber: (studentRegistrationNumber || '').slice(0, 40),
        studentAvatarUrl: (studentAvatarUrl || '').slice(0, 1024),
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.attempt) {
        const serverAttempt = data.attempt as ExamAttemptRecord;
        const serverNowMs =
          typeof data.serverNowMs === 'number' && Number.isFinite(data.serverNowMs)
            ? data.serverNowMs
            : Date.now();
        const omrEntryState = data.omrEntryState as OmrEntryOutcome | undefined;
        const isLockedOrDoneOmr =
          mode === 'omr_digital' &&
          (omrEntryState === 'submitted' ||
            omrEntryState === 'locked_with_saved' ||
            omrEntryState === 'locked_no_answers');

        const normalizedAttempt: ExamAttemptRecord = isLockedOrDoneOmr
          ? serverAttempt
          : {
              ...serverAttempt,
              mode,
              attemptMode: toAttemptModeCode(mode),
            };

        if (isLockedOrDoneOmr) {
          clearLocalExamDraft(normalizedAttempt.studentUid || uid, exam.id, normalizedAttempt.id);
          const attemptsCacheKey = `u:${normalizedAttempt.studentUid || uid}:examAttempts:${exam.courseId}`;
          const cachedAttempts = getCachedStudentExamAttemptsSync(exam.courseId, normalizedAttempt.studentUid || uid);
          if (normalizedAttempt.attemptType === 'official') {
            cachedAttempts[exam.id] = {
              ...cachedAttempts[exam.id],
              official: normalizedAttempt,
            };
            setCachedViewData(attemptsCacheKey, cachedAttempts);
          }
          return {
            attempt: normalizedAttempt,
            resumed: false,
            expired: Boolean(data.expired),
            alreadySubmitted: normalizedAttempt.status === 'submitted' || Boolean(data.hasExistingOfficialSubmission),
            omrEntryState,
            serverNowMs,
            source: 'server',
          };
        }

        if (data.expired) {
          return {
            attempt: normalizedAttempt,
            resumed: false,
            expired: true,
            alreadySubmitted: Boolean(data.hasExistingOfficialSubmission),
            omrEntryState,
            serverNowMs,
            source: 'server',
          };
        }
        saveLocalActiveAttempt(normalizedAttempt);
        return {
          attempt: normalizedAttempt,
          resumed: Boolean(data.resumed),
          expired: false,
          alreadySubmitted: Boolean(data.hasExistingOfficialSubmission),
          omrEntryState,
          serverNowMs,
          source: 'server',
        };
      }
    } else if (res.status === 503) {
      const body = await res.json().catch(() => ({}));
      allowLocalFallback = Boolean(body?.fallbackAllowed);
      if (!allowLocalFallback) {
        throw new Error(body?.error || 'Exam service is temporarily unavailable.');
      }
    } else {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.error || 'Unable to start exam.');
    }
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg && !msg.toLowerCase().includes('fetch') && !msg.toLowerCase().includes('network')) {
      throw err;
    }
    allowLocalFallback = true;
  }

  // 2. Fallback when Admin SDK is uninitialized (503) or network is offline
  if (!allowLocalFallback) {
    throw new Error('Unable to start exam.');
  }

  const serverNowMs =
    typeof serverNowMsHint === 'number' && Number.isFinite(serverNowMsHint)
      ? serverNowMsHint
      : await fetchAuthoritativeServerTimeMs();

  const phase = getExamSchedulePhase(exam, serverNowMs);
  if (phase === 'upcoming') {
    throw new Error('This exam has not started yet.');
  }

  // Strict OMR one-time-entry lock in Firestore fallback mode (with Quiz-style quota resilience)
  if (mode === 'omr_digital') {
    const officialDocId = getOfficialAttemptDocId(exam.id, uid);
    const officialRef = doc(db, EXAM_ATTEMPTS_COLLECTION, officialDocId);
    const buildOmrAttempt = (existing: ExamAttemptRecord | null) => {
      const policy = resolveSubmissionPolicy({
        exam,
        mode: 'omr_digital',
        nowMs: serverNowMs,
        hasExistingOfficialSubmission: existing?.status === 'submitted',
      });
      const nowIso = new Date(serverNowMs).toISOString();
      const attemptId =
        policy.attemptType === 'official'
          ? officialDocId
          : `${exam.id}_${uid}_practice_${serverNowMs}_${Math.random().toString(36).slice(2, 6)}`;
      const endLimitMs = new Date(exam.endDateTime).getTime();
      const deadlineMs =
        policy.attemptType === 'official' && Number.isFinite(endLimitMs)
          ? Math.min(serverNowMs + exam.durationMinutes * 60 * 1000, endLimitMs)
          : serverNowMs + exam.durationMinutes * 60 * 1000;

      const created: ExamAttemptRecord = {
        id: attemptId,
        examId: exam.id,
        courseId: exam.courseId,
        subjectId: exam.subjectId,
        chapterId: exam.chapterId,
        studentUid: uid,
        studentName: (studentName || 'Student').slice(0, 120),
        studentAccountNumber: (studentAccountNumber || 'NX-STUDENT').slice(0, 40),
        studentRegistrationNumber: (studentRegistrationNumber || '').slice(0, 40),
        studentAvatarUrl: (studentAvatarUrl || '').slice(0, 1024),
        attemptType: policy.attemptType,
        mode: 'omr_digital',
        attemptMode: 'OMR',
        isLateSubmission: policy.isLateSubmission,
        leaderboardEligible: policy.leaderboardEligible,
        setCode: pickStudentSetCode(exam.id, uid),
        status: 'in_progress',
        selectedAnswers: {},
        correctCount: 0,
        wrongCount: 0,
        skippedCount: exam.totalQuestions,
        rawObtainedMarks: 0,
        obtainedMarks: 0,
        negativeDeduction: 0,
        totalMarks: exam.totalMarks,
        totalQuestions: exam.totalQuestions,
        percentage: 0,
        timeTakenSeconds: 0,
        startedAt: nowIso,
        submittedAt: null,
        deadlineAt: new Date(deadlineMs).toISOString(),
        updatedAt: nowIso,
        omrEnteredAt: nowIso,
        omrExitedAt: null,
        omrLocked: false,
        omrHasSavedAnswers: false,
      };
      return { created, policy };
    };

    let fallbackOmrResult: {
      attempt: ExamAttemptRecord;
      omrEntryState: OmrEntryOutcome;
      resumed: boolean;
      expired: boolean;
    };

    try {
      fallbackOmrResult = await runTransaction(db, async (tx) => {
        const snap = await tx.get(officialRef);
        const existing = snap.exists() ? ({ ...(snap.data() as ExamAttemptRecord), id: snap.id }) : null;
        if (existing) {
          const outcome = resolveOmrEntryOutcome({ existingAttempt: existing, exam, nowMs: serverNowMs });
          if (outcome === 'submitted') {
            return { attempt: existing, omrEntryState: 'submitted' as OmrEntryOutcome, resumed: false, expired: false };
          }
          if (outcome === 'locked_with_saved' || outcome === 'locked_no_answers') {
            if (existing.omrLocked === true) {
              return { attempt: existing, omrEntryState: outcome, resumed: false, expired: false };
            }
            const lockedDoc: ExamAttemptRecord = {
              ...existing,
              omrLocked: true,
              omrExitedAt: existing.omrExitedAt || new Date(serverNowMs).toISOString(),
              omrHasSavedAnswers: outcome === 'locked_with_saved',
              omrExitReason: outcome === 'locked_with_saved' ? 'exit_with_answers' : 'exit_no_answers',
              updatedAt: new Date(serverNowMs).toISOString(),
            };
            tx.set(officialRef, lockedDoc, { merge: true });
            return { attempt: lockedDoc, omrEntryState: outcome, resumed: false, expired: false };
          }
        }

        const { created, policy } = buildOmrAttempt(existing);
        tx.set(doc(db, EXAM_ATTEMPTS_COLLECTION, created.id), created);
        return {
          attempt: created,
          omrEntryState: (policy.attemptType === 'practice' ? 'late_new_entry' : 'new_entry') as OmrEntryOutcome,
          resumed: false,
          expired: false,
        };
      });
    } catch (txErr) {
      if (!isFirestoreQuotaOrUnavailableError(txErr)) {
        throw txErr;
      }
      console.warn('[StudentExamService] OMR start quota fallback (continuing locally):', txErr);
      const localMap = getCachedStudentExamAttemptsSync(exam.courseId, uid);
      const existingLocal =
        localMap[exam.id]?.official ||
        existingOfficialAttempt ||
        readLocalActiveAttempt(uid, exam.id, 'omr_digital') ||
        null;

      if (existingLocal && existingLocal.attemptType === 'official') {
        const outcome = resolveOmrEntryOutcome({
          existingAttempt: existingLocal,
          exam,
          nowMs: serverNowMs,
        });
        if (outcome === 'submitted') {
          fallbackOmrResult = {
            attempt: existingLocal,
            omrEntryState: 'submitted',
            resumed: false,
            expired: false,
          };
        } else if (outcome === 'locked_with_saved' || outcome === 'locked_no_answers') {
          const lockedLocal: ExamAttemptRecord = {
            ...existingLocal,
            omrLocked: true,
            omrExitedAt: existingLocal.omrExitedAt || new Date(serverNowMs).toISOString(),
            omrHasSavedAnswers: outcome === 'locked_with_saved',
            omrExitReason: outcome === 'locked_with_saved' ? 'exit_with_answers' : 'exit_no_answers',
            updatedAt: new Date(serverNowMs).toISOString(),
          };
          saveLocalOfficialAttempt(lockedLocal);
          fallbackOmrResult = {
            attempt: lockedLocal,
            omrEntryState: outcome,
            resumed: false,
            expired: false,
          };
        } else {
          const { created, policy } = buildOmrAttempt(existingLocal);
          if (created.attemptType === 'official') saveLocalOfficialAttempt(created);
          fallbackOmrResult = {
            attempt: created,
            omrEntryState: policy.attemptType === 'practice' ? 'late_new_entry' : 'new_entry',
            resumed: false,
            expired: false,
          };
        }
      } else {
        const { created, policy } = buildOmrAttempt(existingLocal);
        if (created.attemptType === 'official') saveLocalOfficialAttempt(created);
        fallbackOmrResult = {
          attempt: created,
          omrEntryState: policy.attemptType === 'practice' ? 'late_new_entry' : 'new_entry',
          resumed: false,
          expired: false,
        };
      }
    }

    if (
      fallbackOmrResult.omrEntryState === 'new_entry' ||
      fallbackOmrResult.omrEntryState === 'late_new_entry'
    ) {
      saveLocalActiveAttempt(fallbackOmrResult.attempt);
      if (fallbackOmrResult.attempt.attemptType === 'official') {
        saveLocalOfficialAttempt(fallbackOmrResult.attempt);
      }
    } else {
      clearLocalExamDraft(uid, exam.id, fallbackOmrResult.attempt.id);
      if (fallbackOmrResult.attempt.attemptType === 'official') {
        saveLocalOfficialAttempt(fallbackOmrResult.attempt);
      }
    }
    return {
      ...fallbackOmrResult,
      serverNowMs,
      source: 'local_fallback',
    };
  }

  // Check for existing active local attempt (supports cross-mode recovery!)
  const localActiveSame = readLocalActiveAttempt(uid, exam.id, mode);
  const localActiveOther = readLocalActiveAttempt(uid, exam.id, mode === 'online' ? 'omr_digital' : 'online');
  const localActive = localActiveSame || localActiveOther;
  if (localActive) {
    const expired = isAttemptExpired(localActive, serverNowMs);
    if (expired) {
      return {
        attempt: { ...localActive, mode, attemptMode: toAttemptModeCode(mode) },
        resumed: false,
        expired: true,
        serverNowMs,
        source: 'local_fallback',
      };
    }
    return {
      attempt: {
        ...localActive,
        mode,
        attemptMode: toAttemptModeCode(mode),
      },
      resumed: true,
      expired: false,
      serverNowMs,
      source: 'local_fallback',
    };
  }

  const policy = resolveSubmissionPolicy({
    exam,
    mode,
    nowMs: serverNowMs,
    hasExistingOfficialSubmission: existingOfficialAttempt?.status === 'submitted',
  });
  const nowIso = new Date(serverNowMs).toISOString();
  const attemptId =
    policy.attemptType === 'official'
      ? getOfficialAttemptDocId(exam.id, uid)
      : `${exam.id}_${uid}_practice_${serverNowMs}_${Math.random().toString(36).slice(2, 6)}`;
  const endLimitMs = new Date(exam.endDateTime).getTime();
  const deadlineMs =
    policy.attemptType === 'official' && Number.isFinite(endLimitMs)
      ? Math.min(serverNowMs + exam.durationMinutes * 60 * 1000, endLimitMs)
      : serverNowMs + exam.durationMinutes * 60 * 1000;

  const attempt: ExamAttemptRecord = {
    id: attemptId,
    examId: exam.id,
    courseId: exam.courseId,
    subjectId: exam.subjectId,
    chapterId: exam.chapterId,
    studentUid: uid,
    studentName: (studentName || 'Student').slice(0, 120),
    studentAccountNumber: (studentAccountNumber || 'NX-STUDENT').slice(0, 40),
    studentRegistrationNumber: (studentRegistrationNumber || '').slice(0, 40),
    studentAvatarUrl: (studentAvatarUrl || '').slice(0, 1024),
    attemptType: policy.attemptType,
    mode,
    attemptMode: policy.attemptMode,
    isLateSubmission: policy.isLateSubmission,
    leaderboardEligible: policy.leaderboardEligible,
    setCode: pickStudentSetCode(exam.id, uid),
    status: 'in_progress',
    selectedAnswers: {},
    correctCount: 0,
    wrongCount: 0,
    skippedCount: exam.totalQuestions,
    rawObtainedMarks: 0,
    obtainedMarks: 0,
    negativeDeduction: 0,
    totalMarks: exam.totalMarks,
    totalQuestions: exam.totalQuestions,
    percentage: 0,
    timeTakenSeconds: 0,
    startedAt: nowIso,
    submittedAt: null,
    deadlineAt: new Date(deadlineMs).toISOString(),
    updatedAt: nowIso,
  };

  saveLocalActiveAttempt(attempt);
  return { attempt, resumed: false, expired: false, serverNowMs, source: 'local_fallback' };
}

/**
 * Persists the student's current OMR answers and permanently locks the attempt on exit.
 * Performs exactly 1 Firestore write (no per-bubble writes!).
 */
export async function saveAndLockOmrOnExit(params: {
  exam: StudentExamSummary;
  attempt: ExamAttemptRecord;
  selectedAnswers: Record<string, number | string | null>;
  keepalive?: boolean;
}): Promise<{
  attempt: ExamAttemptRecord;
  hasSavedAnswers: boolean;
  omrEntryState: OmrEntryOutcome;
  serverNowMs: number;
}> {
  const { exam, attempt, selectedAnswers, keepalive } = params;
  const uid = auth.currentUser?.uid || attempt.studentUid;
  const hasLocalAnswers = hasNonEmptySelectedAnswers(selectedAnswers);

  const updateAttemptsCache = (locked: ExamAttemptRecord) => {
    clearLocalExamDraft(uid, exam.id, locked.id);
    if (locked.attemptType === 'official') {
      const attemptsCacheKey = `u:${uid}:examAttempts:${exam.courseId}`;
      const cachedAttempts = getCachedStudentExamAttemptsSync(exam.courseId, uid);
      cachedAttempts[exam.id] = {
        ...cachedAttempts[exam.id],
        official: locked,
      };
      setCachedViewData(attemptsCacheKey, cachedAttempts);
    }
  };

  let fallbackAllowed = false;
  try {
    const headers = await getAuthHeader();
    const res = await fetch(`/api/exams/${encodeURIComponent(exam.id)}/omr-save-exit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      keepalive: Boolean(keepalive),
      body: JSON.stringify({
        attemptId: attempt.id,
        selectedAnswers,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.attempt) {
        const locked = data.attempt as ExamAttemptRecord;
        updateAttemptsCache(locked);
        return {
          attempt: locked,
          hasSavedAnswers: Boolean(data.hasSavedAnswers),
          omrEntryState: (data.omrEntryState ||
            (data.hasSavedAnswers ? 'locked_with_saved' : 'locked_no_answers')) as OmrEntryOutcome,
          serverNowMs: typeof data.serverNowMs === 'number' ? data.serverNowMs : Date.now(),
        };
      }
    } else if (res.status === 409) {
      const body = await res.json().catch(() => ({}));
      if (body?.attempt) {
        const existing = body.attempt as ExamAttemptRecord;
        updateAttemptsCache(existing);
        const existingHasSaved = Boolean(
          existing.omrHasSavedAnswers || hasNonEmptySelectedAnswers(existing.selectedAnswers)
        );
        return {
          attempt: existing,
          hasSavedAnswers: existingHasSaved,
          omrEntryState:
            existing.status === 'submitted'
              ? 'submitted'
              : existingHasSaved
              ? 'locked_with_saved'
              : 'locked_no_answers',
          serverNowMs: typeof body.serverNowMs === 'number' ? body.serverNowMs : Date.now(),
        };
      }
    } else if (res.status === 503) {
      const body = await res.json().catch(() => ({}));
      fallbackAllowed = Boolean(body?.fallbackAllowed);
    } else {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.error || 'Could not save and lock OMR attempt.');
    }
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg && !msg.toLowerCase().includes('fetch') && !msg.toLowerCase().includes('network')) {
      throw err;
    }
    fallbackAllowed = true;
  }

  if (!fallbackAllowed) {
    throw new Error('Could not save and lock OMR attempt.');
  }

  const serverNowMs = await fetchAuthoritativeServerTimeMs();
  const nowIso = new Date(serverNowMs).toISOString();
  const attemptRef = doc(db, EXAM_ATTEMPTS_COLLECTION, attempt.id);
  let lockedRecord: ExamAttemptRecord;
  try {
    lockedRecord = await runTransaction(db, async (tx) => {
      const snap = await tx.get(attemptRef);
      const cur = snap.exists() ? ({ ...(snap.data() as ExamAttemptRecord), id: snap.id }) : attempt;
      if (cur.status === 'submitted' || cur.omrLocked) {
        return cur;
      }
      const updated: ExamAttemptRecord = {
        ...cur,
        selectedAnswers,
        omrLocked: true,
        omrExitedAt: nowIso,
        omrHasSavedAnswers: hasLocalAnswers,
        omrExitReason: hasLocalAnswers ? 'exit_with_answers' : 'exit_no_answers',
        updatedAt: nowIso,
      };
      tx.set(attemptRef, updated);
      return updated;
    });
  } catch (txErr) {
    if (!isFirestoreQuotaOrUnavailableError(txErr)) {
      throw txErr;
    }
    console.warn('[StudentExamService] OMR save/exit quota fallback (saved locally):', txErr);
    lockedRecord =
      attempt.status === 'submitted' || attempt.omrLocked
        ? attempt
        : {
            ...attempt,
            selectedAnswers,
            omrLocked: true,
            omrExitedAt: nowIso,
            omrHasSavedAnswers: hasLocalAnswers,
            omrExitReason: hasLocalAnswers ? 'exit_with_answers' : 'exit_no_answers',
            updatedAt: nowIso,
          };
  }

  if (lockedRecord.attemptType === 'official') {
    saveLocalOfficialAttempt(lockedRecord);
  }
  updateAttemptsCache(lockedRecord);
  const hasSaved = Boolean(
    lockedRecord.omrHasSavedAnswers || hasNonEmptySelectedAnswers(lockedRecord.selectedAnswers)
  );
  return {
    attempt: lockedRecord,
    hasSavedAnswers: hasSaved,
    omrEntryState:
      lockedRecord.status === 'submitted'
        ? 'submitted'
        : hasSaved
        ? 'locked_with_saved'
        : 'locked_no_answers',
    serverNowMs,
  };
}

/**
 * Retrieves or triggers final evaluation for a locked-with-saved-answers OMR attempt
 * once Exam End Time has passed. Fully idempotent (0 writes if already submitted).
 */
export async function evaluateLockedOmrAttempt(params: {
  exam: StudentExamSummary;
  attempt: ExamAttemptRecord;
}): Promise<{
  attempt: ExamAttemptRecord;
  alreadySubmitted: boolean;
  serverNowMs: number;
}> {
  const { exam, attempt } = params;
  const uid = auth.currentUser?.uid || attempt.studentUid;

  const updateCache = (finalized: ExamAttemptRecord) => {
    clearLocalExamDraft(uid, exam.id, finalized.id);
    if (finalized.attemptType === 'official') {
      const attemptsCacheKey = `u:${uid}:examAttempts:${exam.courseId}`;
      const cachedAttempts = getCachedStudentExamAttemptsSync(exam.courseId, uid);
      cachedAttempts[exam.id] = {
        ...cachedAttempts[exam.id],
        official: finalized,
      };
      setCachedViewData(attemptsCacheKey, cachedAttempts);
    }
  };

  let fallbackAllowed = false;
  try {
    const headers = await getAuthHeader();
    const res = await fetch(`/api/exams/${encodeURIComponent(exam.id)}/omr-evaluate-locked`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.attempt) {
        const finalized = data.attempt as ExamAttemptRecord;
        updateCache(finalized);
        return {
          attempt: finalized,
          alreadySubmitted: Boolean(data.alreadySubmitted),
          serverNowMs: typeof data.serverNowMs === 'number' ? data.serverNowMs : Date.now(),
        };
      }
    } else if (res.status === 503) {
      const body = await res.json().catch(() => ({}));
      fallbackAllowed = Boolean(body?.fallbackAllowed);
    } else {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.error || 'Could not evaluate locked OMR attempt.');
    }
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg && !msg.toLowerCase().includes('fetch') && !msg.toLowerCase().includes('network')) {
      throw err;
    }
    throw new Error('Network unavailable while loading your result. Please retry.');
  }

  if (!fallbackAllowed) {
    throw new Error('Could not evaluate locked OMR attempt.');
  }

  const serverNowMs = await fetchAuthoritativeServerTimeMs();
  const endLimitMs = new Date(exam.endDateTime).getTime();
  if (Number.isFinite(endLimitMs) && serverNowMs < endLimitMs) {
    throw new Error('exam_not_ended');
  }

  const officialRef = doc(db, EXAM_ATTEMPTS_COLLECTION, getOfficialAttemptDocId(exam.id, uid));
  let existing: ExamAttemptRecord | null = null;
  try {
    const snap = await getDoc(officialRef);
    if (snap.exists()) {
      existing = { ...(snap.data() as ExamAttemptRecord), id: snap.id };
    }
  } catch (err) {
    if (!isFirestoreQuotaOrUnavailableError(err)) {
      throw err;
    }
    console.warn('[StudentExamService] Locked OMR lookup quota fallback (using local copy):', err);
  }
  if (!existing) {
    const cached = getCachedStudentExamAttemptsSync(exam.courseId, uid);
    existing = cached[exam.id]?.official || attempt || null;
  }
  if (!existing) {
    throw new Error('Attempt not found.');
  }
  if (existing.status === 'submitted') {
    saveLocalOfficialAttempt(existing);
    updateCache(existing);
    return { attempt: existing, alreadySubmitted: true, serverNowMs };
  }

  const qRes = await fetchExamQuestionsForStudent({ exam, setCode: existing.setCode });
  const finalized = await submitStudentExamAttempt({
    exam,
    attempt: existing,
    questions: qRes.questions,
    selectedAnswers: existing.selectedAnswers || {},
    studentName: existing.studentName || 'Student',
    studentAccountNumber: existing.studentAccountNumber,
    studentRegistrationNumber: existing.studentRegistrationNumber,
    studentAvatarUrl: existing.studentAvatarUrl,
  });
  return { attempt: finalized, alreadySubmitted: false, serverNowMs };
}

/**
 * Revalidates a resumed/recovered attempt against the trusted backend clock and status.
 * Ensures a submitted or expired official attempt is never reopened as active.
 */
export async function revalidateActiveAttemptStatus(params: {
  exam: StudentExamSummary;
  attempt: ExamAttemptRecord;
}): Promise<{
  status: 'active' | 'submitted' | 'expired';
  serverNowMs: number;
  remainingSecs: number;
  officialAttempt?: ExamAttemptRecord;
}> {
  const { exam, attempt } = params;
  const serverNowMs = await fetchAuthoritativeServerTimeMs();
  const uid = auth.currentUser?.uid || attempt.studentUid;

  // Check if official attempt was already submitted elsewhere (1 targeted doc read)
  if (attempt.attemptType === 'official' && uid) {
    try {
      const snap = await getDoc(doc(db, EXAM_ATTEMPTS_COLLECTION, getOfficialAttemptDocId(exam.id, uid)));
      if (snap.exists()) {
        const data = { ...(snap.data() as ExamAttemptRecord), id: snap.id };
        if (data.status === 'submitted') {
          clearLocalExamDraft(uid, exam.id, attempt.id);
          return {
            status: 'submitted',
            serverNowMs,
            remainingSecs: 0,
            officialAttempt: data,
          };
        }
        if (data.deadlineAt && isAttemptExpired(data, serverNowMs)) {
          return {
            status: 'expired',
            serverNowMs,
            remainingSecs: 0,
            officialAttempt: data,
          };
        }
        if (data.deadlineAt) {
          return {
            status: 'active',
            serverNowMs,
            remainingSecs: computeAuthoritativeRemainingSeconds(data.deadlineAt, serverNowMs),
            officialAttempt: data,
          };
        }
      }
    } catch {
      // Offline/quota fallback uses serverNowMs against existing attempt deadline
    }
  }

  if (attempt.deadlineAt && isAttemptExpired(attempt, serverNowMs)) {
    return { status: 'expired', serverNowMs, remainingSecs: 0 };
  }

  return {
    status: 'active',
    serverNowMs,
    remainingSecs: computeAuthoritativeRemainingSeconds(attempt.deadlineAt, serverNowMs),
  };
}

/**
 * Persists in-progress answer drafts strictly in localStorage + IndexedDB mirror
 * (ZERO Firestore writes per option select, change, scroll, or timer tick!).
 */
export function persistActiveExamDraft(
  attempt: ExamAttemptRecord,
  selectedAnswers: Record<string, number | string | null>
): void {
  const updatedAt = new Date().toISOString();
  const key = `${LOCAL_DRAFT_PREFIX}${attempt.studentUid}_${attempt.id}`;
  const payload = { selectedAnswers, updatedAt };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, JSON.stringify(payload));
    }
    saveLocalActiveAttempt({
      ...attempt,
      selectedAnswers,
      updatedAt,
    });
  } catch {
    // Even if localStorage quota fills up, IndexedDB mirror below persists answers
  }
  void writeDraftToIndexedDb(key, payload);
}

export async function submitStudentExamAttempt(params: {
  exam: StudentExamSummary;
  attempt: ExamAttemptRecord;
  questions: StudentExamQuestion[];
  selectedAnswers: Record<string, number | string | null>;
  studentName: string;
  studentAccountNumber?: string;
  studentRegistrationNumber?: string;
  studentAvatarUrl?: string;
  idempotencyKey?: string;
}): Promise<ExamAttemptRecord> {
  const {
    exam,
    attempt,
    questions,
    selectedAnswers,
    studentName,
    studentAccountNumber,
    studentRegistrationNumber,
    studentAvatarUrl,
    idempotencyKey,
  } = params;

  const updateAttemptsCache = (finalized: ExamAttemptRecord, uid: string) => {
    const attemptsCacheKey = `u:${uid}:examAttempts:${exam.courseId}`;
    const cachedAttempts = getCachedStudentExamAttemptsSync(exam.courseId, uid);
    if (finalized.attemptType === 'official') {
      cachedAttempts[exam.id] = {
        ...cachedAttempts[exam.id],
        official: finalized,
      };
    } else {
      saveLocalPracticeAttempt(finalized);
      cachedAttempts[exam.id] = {
        ...cachedAttempts[exam.id],
        latestPractice: finalized,
      };
    }
    setCachedViewData(attemptsCacheKey, cachedAttempts);
  };

  // 1. Authoritative server grading first (0 client Firestore quota)
  let serverFallbackAllowed = false;
  try {
    const headers = await getAuthHeader();
    const endpoint =
      attempt.mode === 'omr_digital'
        ? `/api/exams/${encodeURIComponent(exam.id)}/omr-grade`
        : `/api/exams/${encodeURIComponent(exam.id)}/submit`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({
        attemptId: attempt.id,
        mode: attempt.mode,
        attemptMode: toAttemptModeCode(attempt.mode),
        setCode: attempt.setCode,
        selectedAnswers,
        studentName,
        studentAccountNumber,
        studentRegistrationNumber: studentRegistrationNumber || attempt.studentRegistrationNumber || '',
        studentAvatarUrl,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.attempt) {
        const finalized = data.attempt as ExamAttemptRecord;
        // Clear local drafts ONLY after server confirmed persistence
        clearLocalExamDraft(attempt.studentUid, exam.id, attempt.id);
        updateAttemptsCache(finalized, finalized.studentUid || attempt.studentUid);
        return finalized;
      }
      throw new Error(data?.error || 'Server did not confirm submission.');
    } else if (res.status === 503) {
      const errBody = await res.json().catch(() => ({}));
      if (errBody?.fallbackAllowed) {
        serverFallbackAllowed = true;
      } else {
        throw new Error(errBody?.error || 'Exam service is temporarily unavailable.');
      }
    } else {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.error || 'Could not submit exam. Please retry.');
    }
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (msg && !msg.toLowerCase().includes('fetch') && !msg.toLowerCase().includes('network')) {
      throw err;
    }
    // Preserve draft and surface clear retry error if user is truly offline
    throw new Error('Network connection failed. Your answers are safely saved — please retry submission.');
  }

  if (!serverFallbackAllowed) {
    throw new Error('Could not submit exam. Your answers are safely saved — please retry.');
  }

  // 2. Fallback grading (ONLY when server Admin SDK is uninitialized — still enforces real Firestore transaction)
  const localQuizMap = readLocalQuestionCacheForExam(exam);
  const needsRemoteKeys = questions.some((q) => {
    const cached = localQuizMap.get(q.id);
    return typeof cached?.correctAnswer !== 'number';
  });

  if (needsRemoteKeys) {
    try {
      const qSnap = await getDocs(
        query(
          collection(db, 'quizQuestions'),
          where('courseId', '==', exam.courseId),
          where('chapterId', '==', exam.chapterId),
          limit(250)
        )
      );
      const fetched: QuizQuestion[] = [];
      qSnap.docs.forEach((d) => {
        const q = { ...(d.data() as QuizQuestion), id: d.id };
        fetched.push(q);
        localQuizMap.set(d.id, q);
        if (q.questionId) localQuizMap.set(q.questionId, q);
      });
      setCachedViewData(`pub:quizQ:${exam.courseId}:${exam.subjectId}:${exam.chapterId}`, fetched);
    } catch (keyErr) {
      if (!isFirestoreQuotaOrUnavailableError(keyErr)) {
        throw keyErr;
      }
      console.warn('[StudentExamService] Answer key fetch quota fallback (using local cache):', keyErr);
    }
  }

  const serverNowMs = await fetchAuthoritativeServerTimeMs();
  const nowIso = new Date(serverNowMs).toISOString();
  const uid = auth.currentUser?.uid || attempt.studentUid;
  if (!uid) {
    throw new Error('Please sign in again to submit your exam.');
  }

  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;

  const questionResults = questions.map((q, idx) => {
    const key = attempt.mode === 'omr_digital' ? String(q.position || idx + 1) : q.id;
    const selLetter = normalizeOptionLetter(selectedAnswers[key]);
    const keyed = localQuizMap.get(q.id);
    const corLetter = normalizeOptionLetter(keyed?.correctAnswer ?? q.correctAnswer);
    const isSkipped = selLetter === null;
    const isCorrect = !isSkipped && corLetter !== null && selLetter === corLetter;
    if (isSkipped) skippedCount++;
    else if (isCorrect) correctCount++;
    else wrongCount++;

    const explanationText = keyed?.explanation ?? q.explanation;
    return {
      questionId: q.id,
      position: q.position || idx + 1,
      question: q.question,
      options: q.options,
      selectedAnswer: selLetter,
      correctAnswer: corLetter || 'A',
      isCorrect,
      isSkipped,
      ...(typeof explanationText === 'string' && explanationText.length > 0
        ? { explanation: explanationText }
        : {}),
    };
  });

  const totalQuestions = questions.length || exam.totalQuestions;
  const totalMarks = Number((totalQuestions * exam.marksPerQuestion).toFixed(2));
  const rawObtainedMarks = Number((correctCount * exam.marksPerQuestion).toFixed(2));
  const negativeDeduction = Number((wrongCount * exam.negativeMarking).toFixed(2));
  const obtainedMarks = Number(Math.max(0, rawObtainedMarks - negativeDeduction).toFixed(2));
  const percentage = totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 100) : 0;
  const elapsed = Math.max(
    1,
    Math.min(
      exam.durationMinutes * 60 + 120,
      Math.round((serverNowMs - new Date(attempt.startedAt).getTime()) / 1000)
    )
  );

  const officialDocId = getOfficialAttemptDocId(exam.id, uid);
  const officialRef = doc(db, EXAM_ATTEMPTS_COLLECTION, officialDocId);

  const cleanSelectedAnswers: Record<string, number | string | null> = {};
  for (const [k, v] of Object.entries(selectedAnswers || {})) {
    if (v !== undefined) cleanSelectedAnswers[k] = v;
  }

  let finalAttempt: ExamAttemptRecord = {
    ...attempt,
    attemptMode: toAttemptModeCode(attempt.mode),
    studentRegistrationNumber: studentRegistrationNumber || attempt.studentRegistrationNumber || '',
    status: 'submitted',
    selectedAnswers: cleanSelectedAnswers,
    correctCount,
    wrongCount,
    skippedCount,
    rawObtainedMarks,
    negativeDeduction,
    obtainedMarks,
    totalMarks,
    totalQuestions,
    percentage,
    timeTakenSeconds: elapsed,
    submittedAt: nowIso,
    updatedAt: nowIso,
    ...(attempt.mode === 'omr_digital'
      ? {
          omrEnteredAt: attempt.omrEnteredAt || attempt.startedAt,
          omrExitedAt: attempt.omrExitedAt || nowIso,
          omrLocked: true,
          omrHasSavedAnswers: hasNonEmptySelectedAnswers(selectedAnswers),
          omrExitReason: 'submitted' as const,
        }
      : {}),
    ...(idempotencyKey ? { clientSubmissionId: idempotencyKey } : {}),
    questionResults,
  };

  // Practice attempts are saved strictly locally (0 Firestore writes, never affect leaderboard)
  if (finalAttempt.attemptType === 'practice') {
    const isPastEnd = getExamSchedulePhase(exam, serverNowMs) === 'ended';
    finalAttempt = {
      ...finalAttempt,
      isLateSubmission: Boolean(finalAttempt.isLateSubmission || isPastEnd),
      leaderboardEligible: false,
    };
    saveLocalPracticeAttempt(finalAttempt);
    clearLocalExamDraft(attempt.studentUid, exam.id, attempt.id);
    updateAttemptsCache(finalAttempt, uid);
    return finalAttempt;
  }

  // Atomic Firestore transaction with Quiz-style quota resilience:
  // Enforces strictly 1 Official Attempt per student per exam across BOTH OMR & ONLINE.
  // If Firestore quota is exhausted (resource-exhausted), saves the graded result locally
  // just like Quiz so the exam NEVER stops or blocks the student from seeing their Result.
  const unlocksAtMs = new Date(exam.endDateTime).getTime();
  const leaderboardRef = doc(db, EXAM_LEADERBOARDS_COLLECTION, exam.id, 'entries', uid);
  const leaderboardEntry: ExamLeaderboardEntry = {
    studentUid: uid,
    studentName: finalAttempt.studentName,
    studentAccountNumber: finalAttempt.studentAccountNumber || 'NX-STUDENT',
    avatarUrl: finalAttempt.studentAvatarUrl || '',
    examId: exam.id,
    courseId: exam.courseId,
    obtainedMarks,
    totalMarks,
    correctCount,
    wrongCount,
    skippedCount,
    percentage,
    timeTakenSeconds: elapsed,
    submittedAt: nowIso,
  };
  const leaderboardDoc = {
    ...leaderboardEntry,
    unlocksAtMs: Number.isFinite(unlocksAtMs) ? unlocksAtMs : serverNowMs,
  };

  try {
    finalAttempt = await runTransaction(db, async (tx) => {
      const officialSnap = await tx.get(officialRef);
      const lbSnap = await tx.get(leaderboardRef);
      const officialData = officialSnap.exists() ? (officialSnap.data() as ExamAttemptRecord) : null;
      const hasExistingOfficial = officialData?.status === 'submitted';

      // Idempotent retry: return existing official submission without duplicating
      if (attempt.id === officialDocId && hasExistingOfficial && officialData) {
        return officialData;
      }

      // Block modifying an already-locked OMR attempt before exam end time
      if (
        officialData &&
        officialData.status === 'in_progress' &&
        officialData.omrLocked === true &&
        attempt.mode === 'omr_digital' &&
        getExamSchedulePhase(exam, serverNowMs) !== 'ended'
      ) {
        throw new Error('omr_attempt_locked');
      }

      const policy = resolveSubmissionPolicy({
        exam,
        mode: attempt.mode,
        nowMs: serverNowMs,
        hasExistingOfficialSubmission: hasExistingOfficial,
        isResumingOfficialInProgress:
          attempt.id === officialDocId && !hasExistingOfficial && getExamSchedulePhase(exam, serverNowMs) !== 'ended',
      });

      if (policy.attemptType === 'practice') {
        return {
          ...finalAttempt,
          id: idempotencyKey
            ? `${exam.id}_${uid}_practice_${idempotencyKey}`
            : `${exam.id}_${uid}_practice_${serverNowMs}_${Math.random().toString(36).slice(2, 6)}`,
          attemptType: 'practice' as const,
          attemptMode: policy.attemptMode,
          isLateSubmission: policy.isLateSubmission,
          leaderboardEligible: false,
        };
      }

      const effectiveSelectedAnswers =
        officialData?.omrLocked === true ? officialData.selectedAnswers : finalAttempt.selectedAnswers;
      const officialRecord: ExamAttemptRecord = {
        ...finalAttempt,
        id: officialDocId,
        examId: officialData?.examId || finalAttempt.examId,
        mode: officialData?.mode || finalAttempt.mode,
        setCode: officialData?.setCode || finalAttempt.setCode,
        startedAt: officialData?.startedAt || finalAttempt.startedAt,
        selectedAnswers: effectiveSelectedAnswers,
        attemptType: 'official',
        attemptMode: policy.attemptMode,
        isLateSubmission: false,
        leaderboardEligible: true,
      };

      tx.set(officialRef, officialRecord);
      if (!lbSnap.exists()) {
        tx.set(leaderboardRef, leaderboardDoc);
      }

      return officialRecord;
    });
  } catch (txErr) {
    if (!isFirestoreQuotaOrUnavailableError(txErr)) {
      throw txErr;
    }
    console.warn('[StudentExamService] Exam submit quota fallback (saved locally like Quiz):', txErr);
    const cachedAttempts = getCachedStudentExamAttemptsSync(exam.courseId, uid);
    const existingLocalOfficial = cachedAttempts[exam.id]?.official || null;
    const hasExistingOfficial = existingLocalOfficial?.status === 'submitted';

    if (attempt.id === officialDocId && hasExistingOfficial && existingLocalOfficial) {
      finalAttempt = existingLocalOfficial;
    } else if (
      existingLocalOfficial &&
      existingLocalOfficial.status === 'in_progress' &&
      existingLocalOfficial.omrLocked === true &&
      attempt.mode === 'omr_digital' &&
      getExamSchedulePhase(exam, serverNowMs) !== 'ended'
    ) {
      throw new Error('omr_attempt_locked');
    } else {
      const policy = resolveSubmissionPolicy({
        exam,
        mode: attempt.mode,
        nowMs: serverNowMs,
        hasExistingOfficialSubmission: hasExistingOfficial,
        isResumingOfficialInProgress:
          attempt.id === officialDocId &&
          !hasExistingOfficial &&
          getExamSchedulePhase(exam, serverNowMs) !== 'ended',
      });
      if (policy.attemptType === 'practice') {
        finalAttempt = {
          ...finalAttempt,
          id: idempotencyKey
            ? `${exam.id}_${uid}_practice_${idempotencyKey}`
            : `${exam.id}_${uid}_practice_${serverNowMs}_${Math.random().toString(36).slice(2, 6)}`,
          attemptType: 'practice',
          attemptMode: policy.attemptMode,
          isLateSubmission: policy.isLateSubmission,
          leaderboardEligible: false,
        };
      } else {
        finalAttempt = {
          ...finalAttempt,
          id: officialDocId,
          attemptType: 'official',
          attemptMode: policy.attemptMode,
          isLateSubmission: false,
          leaderboardEligible: true,
        };
      }
    }
  }

  // Persist locally as well so Result survives app reload even under Firestore quota limits
  if (finalAttempt.attemptType === 'official') {
    saveLocalOfficialAttempt(finalAttempt);
    if (finalAttempt.leaderboardEligible) {
      upsertCachedLeaderboardEntry(exam.id, leaderboardEntry);
    }
  }
  clearLocalExamDraft(attempt.studentUid, exam.id, attempt.id);
  updateAttemptsCache(finalAttempt, uid);
  return finalAttempt;
}

export async function fetchExamLeaderboard(exam: StudentExamSummary): Promise<{
  locked: boolean;
  unlocksAt: string;
  entries: ExamLeaderboardEntry[];
  serverNowMs: number;
}> {
  try {
    const headers = await getAuthHeader();
    const res = await fetch(`/api/exams/${encodeURIComponent(exam.id)}/leaderboard`, {
      headers,
      cache: 'no-store',
    });
    if (res.status === 403) {
      const body = await res.json().catch(() => ({}));
      return {
        locked: true,
        unlocksAt: body?.unlocksAt || exam.endDateTime,
        entries: [],
        serverNowMs: typeof body?.serverNowMs === 'number' ? body.serverNowMs : Date.now(),
      };
    }
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && Array.isArray(data.entries)) {
        const entries = data.entries as ExamLeaderboardEntry[];
        setCachedViewData(`${EXAM_LEADERBOARD_CACHE_PREFIX}${exam.id}`, entries);
        return {
          locked: false,
          unlocksAt: exam.endDateTime,
          entries,
          serverNowMs: typeof data.serverNowMs === 'number' ? data.serverNowMs : Date.now(),
        };
      }
    }
  } catch {
    // Fallback below
  }

  const serverNowMs = await fetchAuthoritativeServerTimeMs();
  if (!isLeaderboardUnlocked(exam, serverNowMs)) {
    return { locked: true, unlocksAt: exam.endDateTime, entries: [], serverNowMs };
  }

  try {
    const snap = await getDocs(
      query(
        collection(db, EXAM_LEADERBOARDS_COLLECTION, exam.id, 'entries'),
        orderBy('obtainedMarks', 'desc'),
        limit(100)
      )
    );
    const raw = snap.docs.map((d) => d.data() as ExamLeaderboardEntry);
    const ranked = rankExamLeaderboardEntries(raw);
    setCachedViewData(`${EXAM_LEADERBOARD_CACHE_PREFIX}${exam.id}`, ranked);
    return {
      locked: false,
      unlocksAt: exam.endDateTime,
      entries: ranked,
      serverNowMs,
    };
  } catch (err) {
    console.warn('[StudentExamService] Leaderboard fetch notice (using cache):', err);
    const cached = getCachedViewDataSync<ExamLeaderboardEntry[]>(
      `${EXAM_LEADERBOARD_CACHE_PREFIX}${exam.id}`
    );
    return {
      locked: false,
      unlocksAt: exam.endDateTime,
      entries: Array.isArray(cached) ? rankExamLeaderboardEntries(cached) : [],
      serverNowMs,
    };
  }
}
