import type {
  ExamAttemptModeCode,
  ExamAttemptRecord,
  ExamAttemptType,
  ExamLeaderboardEntry,
  ExamSubmissionMode,
  OmrExam,
  OmrQuestionSet,
  OmrSetCode,
  QuizQuestion,
  StudentExamSummary,
} from '../types';

const OPTION_LETTERS: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Grace window allowed for an already-started official attempt auto-submit after deadline hits 0. */
export const EXAM_AUTO_SUBMIT_GRACE_MS = 2 * 60 * 1000;

export type ExamSchedulePhase = 'upcoming' | 'live' | 'ended';

/** Exact mandatory Bengali message when a student re-enters OMR after exiting with no saved answers */
export const OMR_NO_ANSWER_REENTRY_MESSAGE_BN =
  'আপনি আগে এই পরীক্ষায় প্রবেশ করেছিলেন। তাই এবার আপনার কোনো Result যোগ হবে না।';

/** Exact mandatory Bengali message shown on the Waiting Screen after early OMR/official submission */
export const OMR_WAITING_MESSAGE_BN =
  'আপনার পরীক্ষা জমা হয়েছে। ফলাফল প্রকাশের জন্য অপেক্ষা করুন।';

export type OmrEntryOutcome =
  | 'new_entry'
  | 'submitted'
  | 'locked_with_saved'
  | 'locked_no_answers'
  | 'late_new_entry';

/**
 * Validates optional question/option image URLs so unsafe schemes (javascript:, data:, vbscript:)
 * can never be rendered in <img> tags.
 */
export function sanitizeExamImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function sanitizeOptionImages(raw: unknown): Array<string | null> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw.slice(0, 6).map((item) => sanitizeExamImageUrl(item));
  return cleaned.some(Boolean) ? cleaned : undefined;
}

export function isValidExamAnswerValue(raw: unknown): boolean {
  if (raw === null || raw === undefined || raw === '') return true;
  return normalizeOptionLetter(raw) !== null;
}

/**
 * Produces a prototype-safe answer map containing only valid question IDs/positions
 * and valid option values (0..3 or A/B/C/D/ক/খ/গ/ঘ or null).
 */
export function sanitizeSelectedAnswers(
  raw: unknown,
  opts: {
    mode: 'by_question_id' | 'by_position';
    validQuestionIds?: ReadonlySet<string>;
    maxPosition?: number;
  }
): Record<string, number | string | null> {
  const clean: Record<string, number | string | null> = Object.create(null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...clean };
  }

  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    if (opts.mode === 'by_position') {
      if (!/^\d{1,3}$/.test(key)) continue;
      const pos = Number(key);
      if (!Number.isInteger(pos) || pos < 1) continue;
      if (typeof opts.maxPosition === 'number' && pos > opts.maxPosition) continue;
    } else if (opts.validQuestionIds && !opts.validQuestionIds.has(key)) {
      continue;
    }

    if (val === null || val === undefined || val === '') {
      clean[key] = null;
      continue;
    }
    const letter = normalizeOptionLetter(val);
    if (letter === null) continue;
    if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 3) {
      clean[key] = val;
    } else {
      clean[key] = letter;
    }
  }

  return { ...clean };
}

/**
 * Computes remaining exam seconds purely from an authoritative deadline ISO string
 * and an authoritative server timestamp (immune to device clock tampering).
 */
export function computeAuthoritativeRemainingSeconds(
  deadlineAtIso: string | null | undefined,
  serverNowMs: number
): number {
  if (!deadlineAtIso || !Number.isFinite(serverNowMs)) return 0;
  const deadlineMs = new Date(deadlineAtIso).getTime();
  if (!Number.isFinite(deadlineMs)) return 0;
  return Math.max(0, Math.ceil((deadlineMs - serverNowMs) / 1000));
}

export function isAttemptExpired(
  attempt: Pick<ExamAttemptRecord, 'deadlineAt'>,
  serverNowMs: number,
  graceMs = 0
): boolean {
  if (!attempt.deadlineAt || !Number.isFinite(serverNowMs)) return false;
  const deadlineMs = new Date(attempt.deadlineAt).getTime();
  if (!Number.isFinite(deadlineMs)) return false;
  return serverNowMs >= deadlineMs + Math.max(0, graceMs);
}

export function computeExamProgressCounts(
  questions: ReadonlyArray<{ id: string }>,
  selectedAnswers: Record<string, number | string | null> | null | undefined
): { total: number; answered: number; unanswered: number } {
  const total = questions.length;
  if (total === 0) return { total: 0, answered: 0, unanswered: 0 };
  let answered = 0;
  for (const q of questions) {
    const val = selectedAnswers ? selectedAnswers[q.id] : null;
    if (val !== null && val !== undefined && val !== '' && normalizeOptionLetter(val) !== null) {
      answered += 1;
    }
  }
  return {
    total,
    answered,
    unanswered: Math.max(0, total - answered),
  };
}

export function getExamSchedulePhase(
  exam: Pick<OmrExam | StudentExamSummary, 'startDateTime' | 'endDateTime'>,
  nowMs: number
): ExamSchedulePhase {
  const startMs = new Date(exam.startDateTime).getTime();
  const endMs = new Date(exam.endDateTime).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return 'live';
  if (nowMs < startMs) return 'upcoming';
  if (nowMs >= endMs) return 'ended';
  return 'live';
}

export function isLeaderboardUnlocked(
  exam: Pick<OmrExam | StudentExamSummary, 'endDateTime'>,
  nowMs: number
): boolean {
  const endMs = new Date(exam.endDateTime).getTime();
  if (!Number.isFinite(endMs)) return false;
  return nowMs >= endMs;
}

/**
 * Determines whether a new submission should be counted as an Official Attempt or Practice Attempt.
 * Rule:
 * - Only the FIRST eligible submission before/at the exam deadline is Official.
 * - Any submission after the deadline, or any subsequent submission after an Official attempt exists,
 *   is strictly Practice and MUST NOT overwrite official results or leaderboard points.
 */
export function resolveExamAttemptType(params: {
  exam: Pick<OmrExam | StudentExamSummary, 'startDateTime' | 'endDateTime'>;
  nowMs: number;
  hasExistingOfficialSubmission: boolean;
}): ExamAttemptType {
  if (params.hasExistingOfficialSubmission) return 'practice';
  const phase = getExamSchedulePhase(params.exam, params.nowMs);
  if (phase === 'ended') return 'practice';
  return 'official';
}

export type ExamFilterCategory = 'all' | 'upcoming' | 'live' | 'completed';

export function toAttemptModeCode(mode: ExamSubmissionMode | ExamAttemptModeCode): ExamAttemptModeCode {
  if (mode === 'OMR' || mode === 'omr_digital') return 'OMR';
  return 'ONLINE';
}

export function fromAttemptModeCode(modeCode: ExamAttemptModeCode): ExamSubmissionMode {
  return modeCode === 'OMR' ? 'omr_digital' : 'online';
}

export function filterExamsByCategory<
  T extends Pick<StudentExamSummary, 'startDateTime' | 'endDateTime'>
>(
  exams: readonly T[],
  category: ExamFilterCategory,
  nowMs: number
): T[] {
  if (category === 'all') return [...exams];
  return exams.filter((exam) => {
    const phase = getExamSchedulePhase(exam, nowMs);
    if (category === 'upcoming') return phase === 'upcoming';
    if (category === 'live') return phase === 'live';
    return phase === 'ended';
  });
}

/**
 * Shared attempt policy for BOTH OMR and ONLINE modes:
 * - First valid live attempt (regardless of mode) is Official & Leaderboard eligible.
 * - Switching modes never creates a second official attempt.
 * - Late OMR (or repeat) submissions are strictly Practice, marked late when past endDateTime,
 *   and NEVER eligible for the official leaderboard.
 */
export function resolveSubmissionPolicy(params: {
  exam: Pick<OmrExam | StudentExamSummary, 'startDateTime' | 'endDateTime'>;
  mode: ExamSubmissionMode | ExamAttemptModeCode;
  nowMs: number;
  hasExistingOfficialSubmission: boolean;
  isResumingOfficialInProgress?: boolean;
}): {
  attemptType: ExamAttemptType;
  attemptMode: ExamAttemptModeCode;
  isLateSubmission: boolean;
  leaderboardEligible: boolean;
} {
  const attemptMode = toAttemptModeCode(params.mode);
  const phase = getExamSchedulePhase(params.exam, params.nowMs);
  const isPastEnd = phase === 'ended';

  if (params.isResumingOfficialInProgress && !params.hasExistingOfficialSubmission) {
    return {
      attemptType: 'official',
      attemptMode,
      isLateSubmission: false,
      leaderboardEligible: true,
    };
  }

  if (params.hasExistingOfficialSubmission) {
    return {
      attemptType: 'practice',
      attemptMode,
      isLateSubmission: isPastEnd,
      leaderboardEligible: false,
    };
  }

  if (isPastEnd) {
    return {
      attemptType: 'practice',
      attemptMode,
      isLateSubmission: true,
      leaderboardEligible: false,
    };
  }

  return {
    attemptType: 'official',
    attemptMode,
    isLateSubmission: false,
    leaderboardEligible: true,
  };
}

/**
 * Returns true when at least one answer slot holds a valid non-empty option selection.
 */
export function hasNonEmptySelectedAnswers(
  selectedAnswers: Record<string, number | string | null> | null | undefined
): boolean {
  if (!selectedAnswers || typeof selectedAnswers !== 'object') return false;
  for (const val of Object.values(selectedAnswers)) {
    if (val !== null && val !== undefined && val !== '' && normalizeOptionLetter(val) !== null) {
      return true;
    }
  }
  return false;
}

/**
 * Computes raw obtained marks strictly BEFORE negative marking deduction.
 */
export function computeRawObtainedMarks(correctCount: number, marksPerQuestion: number): number {
  const safeCorrect = Number.isFinite(correctCount) && correctCount > 0 ? correctCount : 0;
  const safeMarks = Number.isFinite(marksPerQuestion) && marksPerQuestion > 0 ? marksPerQuestion : 0;
  return Number((safeCorrect * safeMarks).toFixed(2));
}

/**
 * Deterministically resolves what should happen when a student taps OMR mode.
 * Enforces the strict OMR one-time-entry lock without altering Online Exam ('online') resume rules.
 */
export function resolveOmrEntryOutcome(params: {
  existingAttempt: ExamAttemptRecord | null | undefined;
  exam: Pick<OmrExam | StudentExamSummary, 'startDateTime' | 'endDateTime'>;
  nowMs: number;
}): OmrEntryOutcome {
  const { existingAttempt, exam, nowMs } = params;
  const phase = getExamSchedulePhase(exam, nowMs);

  if (!existingAttempt) {
    return phase === 'ended' ? 'late_new_entry' : 'new_entry';
  }

  if (existingAttempt.status === 'submitted') {
    return 'submitted';
  }

  // Only an existing in-progress OMR official attempt triggers the strict one-time-entry lock.
  // An existing Online Exam in-progress attempt keeps its own Phase 3 behavior untouched.
  const attemptMode = existingAttempt.attemptMode || toAttemptModeCode(existingAttempt.mode);
  if (attemptMode === 'OMR' && existingAttempt.status === 'in_progress') {
    const hasSaved = Boolean(
      existingAttempt.omrHasSavedAnswers || hasNonEmptySelectedAnswers(existingAttempt.selectedAnswers)
    );
    if (hasSaved) {
      return phase === 'ended' ? 'submitted' : 'locked_with_saved';
    }
    return 'locked_no_answers';
  }

  return phase === 'ended' ? 'late_new_entry' : 'new_entry';
}

/**
 * Returns true iff the student must see the Waiting Screen (with countdown to exam end)
 * instead of the final Result Page.
 * - Practice / Late attempts NEVER show the Waiting Screen.
 * - Official submitted attempts OR locked-with-saved OMR attempts show the Waiting Screen
 *   strictly while trusted serverNowMs < exam.endDateTime.
 */
export function shouldShowWaitingScreen(params: {
  attempt:
    | Pick<ExamAttemptRecord, 'attemptType' | 'status' | 'omrLocked' | 'omrHasSavedAnswers'>
    | null
    | undefined;
  exam: Pick<OmrExam | StudentExamSummary, 'endDateTime'> | null | undefined;
  serverNowMs: number;
}): boolean {
  const { attempt, exam, serverNowMs } = params;
  if (!attempt || !exam?.endDateTime || !Number.isFinite(serverNowMs)) return false;
  if (attempt.attemptType !== 'official') return false;
  const endMs = new Date(exam.endDateTime).getTime();
  if (!Number.isFinite(endMs) || serverNowMs >= endMs) return false;
  if (attempt.status === 'submitted') return true;
  if (attempt.omrLocked && attempt.omrHasSavedAnswers) return true;
  return false;
}

/**
 * Projects a canonical `OmrExam` into a student-safe `StudentExamSummary`
 * stripping `answerMap` and `questionOrderMap` so answers cannot leak before exam end.
 */
export function toStudentExamSummary(
  exam: OmrExam,
  options?: { includeAnswerSets?: boolean }
): StudentExamSummary {
  const base: StudentExamSummary = {
    id: exam.id,
    examName: exam.examName,
    courseId: exam.courseId,
    courseTitle: exam.courseTitle,
    subjectId: exam.subjectId,
    subjectTitle: exam.subjectTitle,
    subjectCodeId: exam.subjectCodeId ?? null,
    subjectCode: exam.subjectCode,
    chapterId: exam.chapterId,
    chapterTitle: exam.chapterTitle,
    lectureIds: Array.isArray(exam.lectureIds) ? exam.lectureIds : [],
    lectureTitles: Array.isArray(exam.lectureTitles) ? exam.lectureTitles : [],
    totalQuestions: exam.totalQuestions,
    marksPerQuestion: exam.marksPerQuestion,
    negativeMarking: exam.negativeMarking,
    totalMarks: exam.totalMarks,
    durationMinutes: exam.durationMinutes,
    startDateTime: exam.startDateTime,
    endDateTime: exam.endDateTime,
    onlineExamEnabled: Boolean(exam.onlineExamEnabled),
    omrExamEnabled: Boolean(exam.omrExamEnabled),
    omrPdfUrl: typeof exam.omrPdfUrl === 'string' && exam.omrPdfUrl.trim() ? exam.omrPdfUrl.trim() : null,
    status: exam.status,
    setsLocked: Boolean(exam.setsLocked),
    hasStartedStudents: Boolean(exam.hasStartedStudents),
    setsGeneratedAt: exam.setsGeneratedAt,
    questionIds: Array.isArray(exam.questionIds) ? exam.questionIds : [],
    setLabels: {
      A: exam.questionSets?.A?.setLabel || 'Set A (ক)',
      B: exam.questionSets?.B?.setLabel || 'Set B (খ)',
      C: exam.questionSets?.C?.setLabel || 'Set C (গ)',
      D: exam.questionSets?.D?.setLabel || 'Set D (ঘ)',
    },
  };

  if (options?.includeAnswerSets && exam.questionSets) {
    base.questionSets = exam.questionSets;
  }

  return base;
}

export function normalizeOptionLetter(raw: unknown): OmrSetCode | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 3) {
    return OPTION_LETTERS[raw];
  }
  if (typeof raw === 'string') {
    const clean = raw.trim().toUpperCase();
    if (clean === 'A' || clean === 'B' || clean === 'C' || clean === 'D') return clean;
    if (clean === 'ক') return 'A';
    if (clean === 'খ') return 'B';
    if (clean === 'গ') return 'C';
    if (clean === 'ঘ') return 'D';
  }
  return null;
}

export function optionLetterToIndex(letter: OmrSetCode): number {
  return OPTION_LETTERS.indexOf(letter);
}

export interface GradeSetResult {
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  rawObtainedMarks: number;
  negativeDeduction: number;
  obtainedMarks: number;
  totalMarks: number;
  totalQuestions: number;
  percentage: number;
  questionResults: NonNullable<ExamAttemptRecord['questionResults']>;
}

/**
 * Authoritative grading for BOTH Online MCQ exams (keyed by questionId -> option index/letter)
 * and Digital OMR bubble sheets (keyed by position "1".."N" -> "A"|"B"|"C"|"D")
 * against the exam's persisted Set A/B/C/D `answerMap`.
 */
export function gradeExamAgainstSet(params: {
  questionSet: OmrQuestionSet;
  marksPerQuestion: number;
  negativeMarking: number;
  selectedAnswers: Record<string, number | string | null>;
  answerKeyMode: 'by_question_id' | 'by_position';
  questionsById?: Record<string, QuizQuestion>;
  includeExplanations?: boolean;
}): GradeSetResult {
  const {
    questionSet,
    marksPerQuestion,
    negativeMarking,
    selectedAnswers,
    answerKeyMode,
    questionsById = {},
    includeExplanations = false,
  } = params;

  const entries = Object.values(questionSet.answerMap || {}).sort(
    (a, b) => a.position - b.position
  );

  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;

  const questionResults: NonNullable<ExamAttemptRecord['questionResults']> = entries.map(
    (entry) => {
      const lookupKey =
        answerKeyMode === 'by_position' ? String(entry.position) : entry.questionId;
      const rawSelected = selectedAnswers ? selectedAnswers[lookupKey] : null;
      const selectedLetter = normalizeOptionLetter(rawSelected);
      const isSkipped = selectedLetter === null;
      const isCorrect = !isSkipped && selectedLetter === entry.correctAnswer;

      if (isSkipped) {
        skippedCount += 1;
      } else if (isCorrect) {
        correctCount += 1;
      } else {
        wrongCount += 1;
      }

      const qDoc = questionsById[entry.questionId];

      return {
        questionId: entry.questionId,
        position: entry.position,
        question: qDoc?.question || `Question ${entry.position}`,
        options: Array.isArray(qDoc?.options) ? qDoc.options : ['A', 'B', 'C', 'D'],
        selectedAnswer: selectedLetter,
        correctAnswer: entry.correctAnswer,
        isCorrect,
        isSkipped,
        ...(includeExplanations && qDoc?.explanation ? { explanation: qDoc.explanation } : {}),
      };
    }
  );

  const totalQuestions = entries.length;
  const totalMarks = Number((totalQuestions * marksPerQuestion).toFixed(2));
  const rawScore = computeRawObtainedMarks(correctCount, marksPerQuestion);
  const negativeDeduction = Number((wrongCount * negativeMarking).toFixed(2));
  const obtainedMarks = Number(Math.max(0, rawScore - negativeDeduction).toFixed(2));
  const percentage = totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 100) : 0;

  return {
    correctCount,
    wrongCount,
    skippedCount,
    rawObtainedMarks: rawScore,
    negativeDeduction,
    obtainedMarks,
    totalMarks,
    totalQuestions,
    percentage,
    questionResults,
  };
}

export interface GroupedSubjectExams<T extends Pick<StudentExamSummary, 'subjectId' | 'subjectTitle'>> {
  subjectId: string;
  subjectTitle: string;
  exams: T[];
}

/**
 * Groups course exams by Subject while preserving the course's subject order where known.
 */
export function groupExamsBySubject<
  T extends Pick<StudentExamSummary, 'subjectId' | 'subjectTitle' | 'startDateTime'>
>(
  exams: readonly T[],
  orderedSubjectIds: readonly string[] = []
): GroupedSubjectExams<T>[] {
  const map = new Map<string, GroupedSubjectExams<T>>();

  for (const exam of exams) {
    const key = exam.subjectId || 'uncategorized';
    if (!map.has(key)) {
      map.set(key, {
        subjectId: key,
        subjectTitle: exam.subjectTitle || 'Subject',
        exams: [],
      });
    }
    map.get(key)!.exams.push(exam);
  }

  // Sort exams within each subject by start time descending (newest / upcoming first)
  for (const group of map.values()) {
    group.exams.sort((a, b) => {
      const tA = new Date(a.startDateTime || 0).getTime();
      const tB = new Date(b.startDateTime || 0).getTime();
      return tB - tA;
    });
  }

  const orderIndex = new Map<string, number>();
  orderedSubjectIds.forEach((id, idx) => orderIndex.set(id, idx));

  return Array.from(map.values()).sort((a, b) => {
    const idxA = orderIndex.has(a.subjectId) ? orderIndex.get(a.subjectId)! : 9999;
    const idxB = orderIndex.has(b.subjectId) ? orderIndex.get(b.subjectId)! : 9999;
    if (idxA !== idxB) return idxA - idxB;
    return a.subjectTitle.localeCompare(b.subjectTitle);
  });
}

/**
 * Ranks exam leaderboard entries deterministically:
 * 1. Higher obtainedMarks first
 * 2. Lower timeTakenSeconds wins ties
 * 3. Earlier submittedAt wins remaining ties
 */
export function rankExamLeaderboardEntries(
  entries: readonly ExamLeaderboardEntry[]
): ExamLeaderboardEntry[] {
  const sorted = [...entries].sort((a, b) => {
    if (b.obtainedMarks !== a.obtainedMarks) return b.obtainedMarks - a.obtainedMarks;
    if (a.timeTakenSeconds !== b.timeTakenSeconds) return a.timeTakenSeconds - b.timeTakenSeconds;
    const tA = new Date(a.submittedAt || 0).getTime();
    const tB = new Date(b.submittedAt || 0).getTime();
    return tA - tB;
  });

  return sorted.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));
}

export function buildDefaultChapterExamTitle(chapterNumber: number, _chapterTitle?: string): string {
  const padded = chapterNumber < 10 ? `0${chapterNumber}` : String(chapterNumber);
  return `Chapter ${padded} Exam`;
}

export function getOfficialAttemptDocId(examId: string, studentUid: string): string {
  return `${examId}_${studentUid}_official`;
}

export interface ExamCardActionState {
  phase: 'upcoming' | 'live' | 'ended';
  layout: 'upcoming' | 'live' | 'ended';
  showTakeButton: boolean;
  showEndedActions: boolean;
  isLockedOmrWithSaved: boolean;
  isLockedOmrNoAnswers: boolean;
  hasInProgressOfficial: boolean;
  hasSubmittedOfficial: boolean;
  hasSubmittedPractice: boolean;
  resultKind: 'waiting' | 'result' | 'locked_no_answers' | 'none';
  resultAttempt: ExamAttemptRecord | null;
  leaderboardReady: boolean;
}

/**
 * Pure state resolver for Exam Listing cards.
 * - Upcoming: preserves existing upcoming UI (no live/ended action buttons)
 * - Live (start <= serverNowMs < end): shows ONLY primary "পরীক্ষা দিন" action
 * - Ended (serverNowMs >= end): shows EXACTLY three actions: "Retake", "Result", "Leaderboard"
 */
export function resolveExamCardActionState(params: {
  exam: Pick<StudentExamSummary, 'startDateTime' | 'endDateTime'>;
  serverNowMs: number;
  officialAttempt?: ExamAttemptRecord | null;
  latestPracticeAttempt?: ExamAttemptRecord | null;
}): ExamCardActionState {
  const { exam, serverNowMs, officialAttempt, latestPracticeAttempt } = params;
  const phase = getExamSchedulePhase(exam, serverNowMs);
  const leaderboardReady = isLeaderboardUnlocked(exam, serverNowMs);

  const isLockedOmrWithSaved = Boolean(
    officialAttempt?.status === 'in_progress' &&
      officialAttempt?.omrLocked &&
      officialAttempt?.omrHasSavedAnswers
  );
  const isLockedOmrNoAnswers = Boolean(
    officialAttempt?.status === 'in_progress' &&
      officialAttempt?.omrLocked &&
      !officialAttempt?.omrHasSavedAnswers
  );
  const hasInProgressOfficial = Boolean(
    officialAttempt?.status === 'in_progress' && !officialAttempt?.omrLocked
  );
  const hasSubmittedOfficial = officialAttempt?.status === 'submitted';
  const hasSubmittedPractice = latestPracticeAttempt?.status === 'submitted';

  const resultAttempt =
    hasSubmittedOfficial || isLockedOmrWithSaved
      ? officialAttempt || null
      : hasSubmittedPractice
      ? latestPracticeAttempt || null
      : null;

  let resultKind: ExamCardActionState['resultKind'] = 'none';
  if (resultAttempt) {
    resultKind = shouldShowWaitingScreen({ attempt: resultAttempt, exam, serverNowMs })
      ? 'waiting'
      : 'result';
  } else if (isLockedOmrNoAnswers) {
    resultKind = 'locked_no_answers';
  }

  return {
    phase,
    layout: phase,
    showTakeButton: phase === 'live',
    showEndedActions: phase === 'ended',
    isLockedOmrWithSaved,
    isLockedOmrNoAnswers,
    hasInProgressOfficial,
    hasSubmittedOfficial,
    hasSubmittedPractice,
    resultKind,
    resultAttempt,
    leaderboardReady,
  };
}

