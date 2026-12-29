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

export type ExamSchedulePhase = 'upcoming' | 'live' | 'ended';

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
  const rawScore = correctCount * marksPerQuestion;
  const negativeDeduction = Number((wrongCount * negativeMarking).toFixed(2));
  const obtainedMarks = Number(Math.max(0, rawScore - negativeDeduction).toFixed(2));
  const percentage = totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 100) : 0;

  return {
    correctCount,
    wrongCount,
    skippedCount,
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
