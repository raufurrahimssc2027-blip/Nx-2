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
  getExamSchedulePhase,
  getOfficialAttemptDocId,
  isLeaderboardUnlocked,
  normalizeOptionLetter,
  rankExamLeaderboardEntries,
  resolveExamAttemptType,
  resolveSubmissionPolicy,
  toAttemptModeCode,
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
const LOCAL_ACTIVE_ATTEMPT_PREFIX = 'nexora_exam_active_';

export interface StudentExamQuestion {
  id: string;
  position: number;
  question: string;
  options: string[];
  correctAnswer?: number | null;
  explanation?: string;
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
      matched.push({
        id: q.id,
        position: matched.length + 1,
        question: q.question,
        options: Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'],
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
  const mapped: StudentExamQuestion[] = unique.map((q, idx) => ({
    id: q.id,
    position: idx + 1,
    question: q.question,
    options: Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'],
  }));
  return exam.totalQuestions > 0 ? mapped.slice(0, exam.totalQuestions) : mapped;
}

function getExamQuestionsSyncInternal(
  exam: StudentExamSummary,
  setCode: OmrSetCode
): { questions: StudentExamQuestion[]; source: 'embedded' | 'local_cache' } | null {
  const examCacheKey = `pub:examQ:${exam.id}:${setCode}`;

  // 1. Embedded student-safe publicQuestions (0 reads, instant)
  if (Array.isArray(exam.publicQuestions) && exam.publicQuestions.length > 0) {
    const questions: StudentExamQuestion[] = exam.publicQuestions.map((q, idx) => ({
      id: q.id,
      position: idx + 1,
      question: q.question,
      options: Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'],
    }));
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

  // Always hydrate local Practice attempts with 0 Firestore reads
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
        map[rec.examId].official = rec;
      } else {
        const prev = map[rec.examId].latestPractice;
        if (!prev || new Date(rec.updatedAt || 0).getTime() >= new Date(prev.updatedAt || 0).getTime()) {
          map[rec.examId].latestPractice = rec;
        }
      }
    }
    setCachedViewData(cacheKey, map);
  } catch (err) {
    console.warn('[StudentExamService] Could not fetch student attempts:', err);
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
  const pubSnap = await getDoc(doc(db, OMR_EXAM_PUBLIC_COLLECTION, exam.id));
  const pubData = pubSnap.exists() ? (pubSnap.data() as StudentExamSummary & { questionIds?: string[] }) : null;

  if (Array.isArray(pubData?.publicQuestions) && pubData.publicQuestions.length > 0) {
    const questions: StudentExamQuestion[] = pubData.publicQuestions.map((q, idx) => ({
      id: q.id,
      position: idx + 1,
      question: q.question,
      options: Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'],
    }));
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
      return {
        id: q.id,
        position: idx + 1,
        question: q.question,
        options: Array.isArray(q.options) ? q.options : ['A', 'B', 'C', 'D'],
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
}

/**
 * Starts or resumes an exam attempt purely in local state + localStorage (0 Firestore reads/writes on start!).
 * Official submissions are persisted to Firestore ONCE on final Submit.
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
}): Promise<{
  attempt: ExamAttemptRecord;
  resumed: boolean;
  serverNowMs: number;
}> {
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
  const serverNowMs =
    typeof serverNowMsHint === 'number' && Number.isFinite(serverNowMsHint)
      ? serverNowMsHint
      : await fetchAuthoritativeServerTimeMs();

  const phase = getExamSchedulePhase(exam, serverNowMs);
  if (phase === 'upcoming') {
    throw new Error('This exam has not started yet.');
  }

  // Resume local active attempt immediately (supports cross-mode recovery with 0 Firestore reads)
  const localActiveSame = readLocalActiveAttempt(uid, exam.id, mode);
  const localActiveOther = readLocalActiveAttempt(uid, exam.id, mode === 'online' ? 'omr_digital' : 'online');
  const localActive = localActiveSame || localActiveOther;
  if (localActive && (!localActive.deadlineAt || new Date(localActive.deadlineAt).getTime() > serverNowMs)) {
    return {
      attempt: {
        ...localActive,
        mode,
        attemptMode: toAttemptModeCode(mode),
      },
      resumed: true,
      serverNowMs,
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
  return { attempt, resumed: false, serverNowMs };
}

/**
 * Persists in-progress answer drafts strictly in localStorage (0 Firestore writes per tap!).
 */
export function persistActiveExamDraft(
  attempt: ExamAttemptRecord,
  selectedAnswers: Record<string, number | string | null>
): void {
  try {
    const key = `nexora_exam_draft_${attempt.studentUid}_${attempt.id}`;
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        key,
        JSON.stringify({ selectedAnswers, updatedAt: new Date().toISOString() })
      );
    }
    saveLocalActiveAttempt({
      ...attempt,
      selectedAnswers,
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // ignore storage errors
  }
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
  } = params;

  // 1. Authoritative server grading first (0 client Firestore quota)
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
        startedAt: attempt.startedAt,
        studentName,
        studentAccountNumber,
        studentRegistrationNumber: studentRegistrationNumber || attempt.studentRegistrationNumber || '',
        studentAvatarUrl,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok && data.attempt) {
        const finalized = data.attempt as ExamAttemptRecord;
        clearLocalActiveAttempt(attempt.studentUid, exam.id, attempt.mode);
        if (finalized.attemptType === 'practice') saveLocalPracticeAttempt(finalized);
        return finalized;
      }
    } else if (res.status !== 503) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.error || 'Could not submit exam.');
    }
  } catch (err: any) {
    if (err?.message && !String(err.message).includes('fetch')) {
      throw err;
    }
  }

  // 2. Fallback grading (ONLY when server Admin SDK is uninitialized)
  // Resolve answer keys from local Quiz cache first (0 reads), querying Firestore only on cache miss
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
    } catch {
      // Proceed with whatever keys are cached locally
    }
  }

  const serverNowMs = await fetchAuthoritativeServerTimeMs();
  const nowIso = new Date(serverNowMs).toISOString();
  const uid = auth.currentUser?.uid || attempt.studentUid;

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

    return {
      questionId: q.id,
      position: q.position || idx + 1,
      question: q.question,
      options: q.options,
      selectedAnswer: selLetter,
      correctAnswer: corLetter || 'A',
      isCorrect,
      isSkipped,
      explanation: keyed?.explanation ?? q.explanation,
    };
  });

  const totalQuestions = questions.length || exam.totalQuestions;
  const totalMarks = Number((totalQuestions * exam.marksPerQuestion).toFixed(2));
  const negativeDeduction = Number((wrongCount * exam.negativeMarking).toFixed(2));
  const obtainedMarks = Number(Math.max(0, correctCount * exam.marksPerQuestion - negativeDeduction).toFixed(2));
  const percentage = totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 100) : 0;
  const elapsed = Math.max(
    1,
    Math.min(
      exam.durationMinutes * 60 + 60,
      Math.round((serverNowMs - new Date(attempt.startedAt).getTime()) / 1000)
    )
  );

  const officialDocId = getOfficialAttemptDocId(exam.id, uid);
  const officialRef = doc(db, EXAM_ATTEMPTS_COLLECTION, officialDocId);

  let finalAttempt: ExamAttemptRecord = {
    ...attempt,
    attemptMode: toAttemptModeCode(attempt.mode),
    studentRegistrationNumber: studentRegistrationNumber || attempt.studentRegistrationNumber || '',
    status: 'submitted',
    selectedAnswers,
    correctCount,
    wrongCount,
    skippedCount,
    negativeDeduction,
    obtainedMarks,
    totalMarks,
    totalQuestions,
    percentage,
    timeTakenSeconds: elapsed,
    submittedAt: nowIso,
    updatedAt: nowIso,
    questionResults,
  };

  clearLocalActiveAttempt(attempt.studentUid, exam.id, 'online');
  clearLocalActiveAttempt(attempt.studentUid, exam.id, 'omr_digital');

  // If already determined as Practice locally (and not late/official candidate), save strictly in localStorage (0 Firestore writes!)
  if (finalAttempt.attemptType === 'practice') {
    const isPastEnd = getExamSchedulePhase(exam, serverNowMs) === 'ended';
    finalAttempt = {
      ...finalAttempt,
      isLateSubmission: Boolean(finalAttempt.isLateSubmission || isPastEnd),
      leaderboardEligible: false,
    };
    saveLocalPracticeAttempt(finalAttempt);
    return finalAttempt;
  }

  // Atomic Firestore transaction: enforces strictly 1 Official Attempt per student per exam across BOTH OMR & ONLINE
  const unlocksAtMs = new Date(exam.endDateTime).getTime();
  try {
    finalAttempt = await runTransaction(db, async (tx) => {
      const officialSnap = await tx.get(officialRef);
      const officialData = officialSnap.exists() ? (officialSnap.data() as ExamAttemptRecord) : null;
      const hasExistingOfficial = officialData?.status === 'submitted';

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
          id: `${exam.id}_${uid}_practice_${serverNowMs}_${Math.random().toString(36).slice(2, 6)}`,
          attemptType: 'practice' as const,
          attemptMode: policy.attemptMode,
          isLateSubmission: policy.isLateSubmission,
          leaderboardEligible: false,
        };
      }

      const officialRecord: ExamAttemptRecord = {
        ...finalAttempt,
        id: officialDocId,
        attemptType: 'official',
        attemptMode: policy.attemptMode,
        isLateSubmission: false,
        leaderboardEligible: true,
      };

      tx.set(officialRef, officialRecord);
      tx.set(doc(db, EXAM_LEADERBOARDS_COLLECTION, exam.id, 'entries', uid), {
        studentUid: uid,
        studentName: officialRecord.studentName,
        studentAccountNumber: officialRecord.studentAccountNumber || 'NX-STUDENT',
        avatarUrl: officialRecord.studentAvatarUrl || '',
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
        unlocksAtMs: Number.isFinite(unlocksAtMs) ? unlocksAtMs : serverNowMs,
      });

      return officialRecord;
    });
  } catch (txErr) {
    console.warn('[StudentExamService] Firestore quota/network error during submit; saving locally:', txErr);
    finalAttempt = {
      ...finalAttempt,
      id: officialDocId,
      attemptType: 'official',
      attemptMode: toAttemptModeCode(attempt.mode),
      isLateSubmission: false,
      leaderboardEligible: true,
    };
    saveLocalPracticeAttempt(finalAttempt);
  }

  if (finalAttempt.attemptType === 'practice') {
    saveLocalPracticeAttempt(finalAttempt);
    return finalAttempt;
  }

  // Immediately update local attempts cache so reopening Exams tab shows updated score with 0 reads
  const attemptsCacheKey = `u:${uid}:examAttempts:${exam.courseId}`;
  const cachedAttempts = getCachedStudentExamAttemptsSync(exam.courseId, uid);
  cachedAttempts[exam.id] = {
    ...cachedAttempts[exam.id],
    official: finalAttempt,
  };
  setCachedViewData(attemptsCacheKey, cachedAttempts);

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
        return {
          locked: false,
          unlocksAt: exam.endDateTime,
          entries: data.entries as ExamLeaderboardEntry[],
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
    return {
      locked: false,
      unlocksAt: exam.endDateTime,
      entries: rankExamLeaderboardEntries(raw),
      serverNowMs,
    };
  } catch (err) {
    console.warn('[StudentExamService] Leaderboard fetch notice:', err);
    return { locked: false, unlocksAt: exam.endDateTime, entries: [], serverNowMs };
  }
}
