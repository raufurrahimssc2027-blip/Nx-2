import express, { type Request, type Response, type Router } from 'express';
import { getAdminFirestorePrepared } from '../firebaseAdmin';
import { isAdmin, verifyBearerAndResolveRole } from '../auth/rolePermissions';
import {
  EXAM_AUTO_SUBMIT_GRACE_MS,
  getExamSchedulePhase,
  getOfficialAttemptDocId,
  gradeExamAgainstSet,
  hasNonEmptySelectedAnswers,
  isAttemptExpired,
  isLeaderboardUnlocked,
  rankExamLeaderboardEntries,
  resolveExamAttemptType,
  resolveSubmissionPolicy,
  sanitizeExamImageUrl,
  sanitizeOptionImages,
  sanitizeSelectedAnswers,
  toAttemptModeCode,
  toStudentExamSummary,
  type OmrEntryOutcome,
} from '../../src/lib/examLogic';
import type {
  ExamAttemptRecord,
  ExamLeaderboardEntry,
  OmrExam,
  OmrSetCode,
  QuizQuestion,
} from '../../src/types';

const SET_CODES: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];
const MAX_OMR_QUESTIONS = 40;

function isSafeId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(raw.trim());
}

function isQuotaExhaustedError(err: unknown): boolean {
  const codeRaw = (err as any)?.code;
  const codeStr = String(codeRaw ?? '').toUpperCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    codeRaw === 8 ||
    codeStr === 'RESOURCE_EXHAUSTED' ||
    codeStr === 'RESOURCE-EXHAUSTED' ||
    msg.includes('resource_exhausted') ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota exceeded')
  );
}

function isAdminAccessUnavailableError(err: unknown): boolean {
  const codeRaw = (err as any)?.code;
  const codeStr = String(codeRaw ?? '').toUpperCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    codeRaw === 7 ||
    codeRaw === 16 ||
    codeStr === 'PERMISSION_DENIED' ||
    codeStr === 'UNAUTHENTICATED' ||
    msg.includes('permission_denied') ||
    msg.includes('permission denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('could not load the default credentials') ||
    msg.includes('unable to detect a project id')
  );
}

function sendExamRouteError(res: Response, err: unknown, fallbackMessage: string): Response {
  if (isQuotaExhaustedError(err)) {
    return res.status(503).json({
      ok: false,
      fallbackAllowed: true,
      quotaExhausted: true,
      error: 'server_quota_exhausted',
    });
  }
  if (isAdminAccessUnavailableError(err)) {
    return res.status(503).json({
      ok: false,
      fallbackAllowed: true,
      error: 'server_admin_unavailable',
    });
  }
  return res.status(500).json({
    ok: false,
    error: (err as any)?.message || fallbackMessage,
  });
}

function pickStudentSetCode(examId: string, studentUid: string): OmrSetCode {
  let hash = 2166136261;
  const seed = `${examId}:${studentUid}`;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return SET_CODES[Math.abs(hash) % SET_CODES.length];
}

async function loadQuestionsById(
  adminDb: FirebaseFirestore.Firestore,
  questionIds: string[]
): Promise<Record<string, QuizQuestion>> {
  const refs = questionIds.map((qId) => adminDb.collection('quizQuestions').doc(qId));
  const docs = refs.length > 0 ? await adminDb.getAll(...refs) : [];
  const questionsById: Record<string, QuizQuestion> = {};
  for (const d of docs) {
    if (d.exists) questionsById[d.id] = { ...(d.data() as QuizQuestion), id: d.id };
  }
  return questionsById;
}

/**
 * Single authoritative finalizer shared by manual submit, auto submit, and
 * end-of-exam locked OMR evaluation so marks, negative deductions, status,
 * and leaderboard entries are computed identically every time.
 */
function buildFinalizedAttemptAndLeaderboard(params: {
  exam: OmrExam;
  attemptId: string;
  uid: string;
  setCode: OmrSetCode;
  submissionMode: 'online' | 'omr_digital';
  attemptType: 'official' | 'practice';
  isLateSubmission: boolean;
  leaderboardEligible: boolean;
  selectedAnswers: Record<string, number | string | null>;
  questionsById: Record<string, QuizQuestion>;
  startedAtIso: string;
  deadlineAtIso: string;
  nowMs: number;
  studentName: string;
  studentAccountNumber: string;
  studentRegistrationNumber: string;
  studentAvatarUrl: string;
  idempotencyKey?: string;
  omrEnteredAt?: string;
  omrExitedAt?: string | null;
  omrHasSavedAnswers?: boolean;
  omrExitReason?: ExamAttemptRecord['omrExitReason'];
}): {
  record: ExamAttemptRecord;
  leaderboardEntry: (ExamLeaderboardEntry & { unlocksAtMs: number }) | null;
} {
  const {
    exam,
    attemptId,
    uid,
    setCode,
    submissionMode,
    attemptType,
    isLateSubmission,
    leaderboardEligible,
    selectedAnswers,
    questionsById,
    startedAtIso,
    deadlineAtIso,
    nowMs,
    studentName,
    studentAccountNumber,
    studentRegistrationNumber,
    studentAvatarUrl,
    idempotencyKey,
    omrEnteredAt,
    omrExitedAt,
    omrHasSavedAnswers,
    omrExitReason,
  } = params;

  const qSet = exam.questionSets[setCode];
  const nowIso = new Date(nowMs).toISOString();
  const isOmr = submissionMode === 'omr_digital';

  const graded = gradeExamAgainstSet({
    questionSet: qSet,
    marksPerQuestion: exam.marksPerQuestion,
    negativeMarking: exam.negativeMarking,
    selectedAnswers,
    answerKeyMode: isOmr ? 'by_position' : 'by_question_id',
    questionsById,
    includeExplanations: true,
  });

  const startedMs = new Date(startedAtIso).getTime();
  const safeStartedMs = Number.isFinite(startedMs) && startedMs <= nowMs ? startedMs : nowMs;
  const computedElapsed = Math.max(
    1,
    Math.min(
      exam.durationMinutes * 60 + Math.round(EXAM_AUTO_SUBMIT_GRACE_MS / 1000),
      Math.round((nowMs - safeStartedMs) / 1000) || 1
    )
  );

  const hasSaved = typeof omrHasSavedAnswers === 'boolean'
    ? omrHasSavedAnswers
    : hasNonEmptySelectedAnswers(selectedAnswers);

  const record: ExamAttemptRecord = {
    id: attemptId,
    examId: exam.id,
    courseId: exam.courseId,
    subjectId: exam.subjectId,
    chapterId: exam.chapterId,
    studentUid: uid,
    studentName,
    studentAccountNumber,
    studentRegistrationNumber,
    studentAvatarUrl,
    attemptType,
    mode: submissionMode,
    attemptMode: toAttemptModeCode(submissionMode),
    isLateSubmission,
    leaderboardEligible,
    setCode,
    status: 'submitted',
    selectedAnswers,
    correctCount: graded.correctCount,
    wrongCount: graded.wrongCount,
    skippedCount: graded.skippedCount,
    rawObtainedMarks: graded.rawObtainedMarks,
    obtainedMarks: graded.obtainedMarks,
    negativeDeduction: graded.negativeDeduction,
    totalMarks: graded.totalMarks,
    totalQuestions: graded.totalQuestions,
    percentage: graded.percentage,
    timeTakenSeconds: computedElapsed,
    startedAt: new Date(safeStartedMs).toISOString(),
    submittedAt: nowIso,
    deadlineAt: deadlineAtIso,
    updatedAt: nowIso,
    ...(idempotencyKey ? { clientSubmissionId: idempotencyKey } : {}),
    ...(isOmr
      ? {
          omrEnteredAt: omrEnteredAt || new Date(safeStartedMs).toISOString(),
          omrExitedAt: omrExitedAt || nowIso,
          omrLocked: true,
          omrHasSavedAnswers: hasSaved,
          omrExitReason: omrExitReason || 'submitted',
        }
      : {}),
    questionResults: graded.questionResults,
  };

  const unlocksAtMs = new Date(exam.endDateTime).getTime();
  const leaderboardEntry =
    attemptType === 'official' && !isLateSubmission && leaderboardEligible
      ? {
          studentUid: uid,
          studentName,
          studentAccountNumber,
          avatarUrl: studentAvatarUrl,
          examId: exam.id,
          courseId: exam.courseId,
          obtainedMarks: graded.obtainedMarks,
          totalMarks: graded.totalMarks,
          correctCount: graded.correctCount,
          wrongCount: graded.wrongCount,
          skippedCount: graded.skippedCount,
          percentage: graded.percentage,
          timeTakenSeconds: computedElapsed,
          submittedAt: nowIso,
          unlocksAtMs: Number.isFinite(unlocksAtMs) ? unlocksAtMs : nowMs,
        }
      : null;

  return { record, leaderboardEntry };
}

export function createExamRouter(): Router {
  const router = express.Router();

  // Always available authoritative server time (independent of device clock)
  router.get('/server-time', (_req: Request, res: Response) => {
    const nowMs = Date.now();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      serverNowMs: nowMs,
      serverNowIso: new Date(nowMs).toISOString(),
    });
  });

  // List published exams for a course (strips answerMap until after deadline)
  router.get('/course/:courseId', async (req: Request, res: Response) => {
    const courseId = String(req.params.courseId || '').trim();
    if (!isSafeId(courseId)) {
      return res.status(400).json({ ok: false, error: 'Invalid courseId' });
    }

    const authResult = await verifyBearerAndResolveRole(req);
    if (authResult.ok === false) {
      return res.status(authResult.status).json({ ok: false, error: authResult.error });
    }

    const adminDb = getAdminFirestorePrepared();
    if (!adminDb) {
      return res.status(503).json({
        ok: false,
        fallbackAllowed: true,
        error: 'server_admin_unavailable',
      });
    }

    try {
      const nowMs = Date.now();
      const callerIsAdmin = isAdmin(authResult.context);
      const snap = await adminDb
        .collection('omrExams')
        .where('courseId', '==', courseId)
        .limit(100)
        .get();

      const exams = snap.docs
        .map((d) => ({ ...(d.data() as OmrExam), id: d.id }))
        .filter((e) => callerIsAdmin || e.status === 'published')
        .map((e) =>
          toStudentExamSummary(e, {
            includeAnswerSets: callerIsAdmin || isLeaderboardUnlocked(e, nowMs),
          })
        );

      return res.json({
        ok: true,
        serverNowMs: nowMs,
        exams,
      });
    } catch (err: any) {
      return sendExamRouteError(res, err, 'Failed to load exams.');
    }
  });

  // Fetch ordered questions for a student's assigned set (answers & explanations stripped before submission/end)
  router.get('/:examId/questions', async (req: Request, res: Response) => {
    const examId = String(req.params.examId || '').trim();
    if (!isSafeId(examId)) {
      return res.status(400).json({ ok: false, error: 'Invalid examId' });
    }

    const authResult = await verifyBearerAndResolveRole(req);
    if (authResult.ok === false) {
      return res.status(authResult.status).json({ ok: false, error: authResult.error });
    }

    const adminDb = getAdminFirestorePrepared();
    if (!adminDb) {
      return res.status(503).json({
        ok: false,
        fallbackAllowed: true,
        error: 'server_admin_unavailable',
      });
    }

    try {
      const examSnap = await adminDb.collection('omrExams').doc(examId).get();
      if (!examSnap.exists) {
        return res.status(404).json({ ok: false, error: 'Exam not found' });
      }
      const exam = { ...(examSnap.data() as OmrExam), id: examSnap.id };
      const callerIsAdmin = isAdmin(authResult.context);
      if (!callerIsAdmin && exam.status !== 'published') {
        return res.status(403).json({ ok: false, error: 'Exam is not published yet' });
      }

      const requestedSet = String(req.query.setCode || '').toUpperCase() as OmrSetCode;
      const setCode: OmrSetCode = SET_CODES.includes(requestedSet)
        ? requestedSet
        : pickStudentSetCode(exam.id, authResult.context.uid);

      const qSet = exam.questionSets?.[setCode];
      if (!qSet) {
        return res.status(500).json({ ok: false, error: 'Exam question set is unavailable' });
      }

      const qMap = await loadQuestionsById(adminDb, qSet.questionIds);
      const nowMs = Date.now();
      const canRevealAnswers = callerIsAdmin || isLeaderboardUnlocked(exam, nowMs);
      const questions = qSet.questionIds.map((qId, idx) => {
        const q = qMap[qId];
        const imageUrl = sanitizeExamImageUrl(q?.questionImageUrl || q?.imageUrl);
        const optionImages = sanitizeOptionImages(q?.optionImages);
        return {
          id: qId,
          position: idx + 1,
          question: q?.question || `Question ${idx + 1}`,
          options: Array.isArray(q?.options) ? q.options : ['A', 'B', 'C', 'D'],
          ...(imageUrl ? { imageUrl } : {}),
          ...(optionImages ? { optionImages } : {}),
          ...(canRevealAnswers && q
            ? { correctAnswer: q.correctAnswer, explanation: q.explanation || '' }
            : {}),
        };
      });

      return res.json({
        ok: true,
        serverNowMs: nowMs,
        setCode,
        setLabel: qSet.setLabel,
        questions,
      });
    } catch (err: any) {
      return sendExamRouteError(res, err, 'Failed to load questions');
    }
  });

  // Start or resume an exam attempt.
  // - For Online Exam ('online'): preserves full Phase 3 resume/recovery behavior.
  // - For OMR ('omr_digital'): enforces strict one-time-entry lock inside an atomic Firestore transaction.
  router.post('/:examId/start', async (req: Request, res: Response) => {
    const examId = String(req.params.examId || '').trim();
    if (!isSafeId(examId)) {
      return res.status(400).json({ ok: false, error: 'Invalid examId' });
    }

    const authResult = await verifyBearerAndResolveRole(req);
    if (authResult.ok === false) {
      return res.status(authResult.status).json({ ok: false, error: authResult.error });
    }

    const adminDb = getAdminFirestorePrepared();
    if (!adminDb) {
      return res.status(503).json({
        ok: false,
        fallbackAllowed: true,
        error: 'server_admin_unavailable',
      });
    }

    try {
      const uid = authResult.context.uid;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const examRef = adminDb.collection('omrExams').doc(examId);
      const examSnap = await examRef.get();
      if (!examSnap.exists) return res.status(404).json({ ok: false, error: 'Exam not found' });

      const exam = { ...(examSnap.data() as OmrExam), id: examSnap.id };
      if (!isAdmin(authResult.context) && exam.status !== 'published') {
        return res.status(403).json({ ok: false, error: 'Exam is not published yet' });
      }

      const phase = getExamSchedulePhase(exam, nowMs);
      if (phase === 'upcoming') {
        return res.status(403).json({
          ok: false,
          error: 'Exam has not started yet',
          startsAt: exam.startDateTime,
          serverNowMs: nowMs,
        });
      }

      const reqMode =
        req.body?.mode === 'omr_digital' || req.body?.attemptMode === 'OMR'
          ? 'omr_digital'
          : 'online';
      if (reqMode === 'online' && exam.onlineExamEnabled === false) {
        return res.status(403).json({
          ok: false,
          error: 'Online exam mode is not enabled for this exam.',
          serverNowMs: nowMs,
        });
      }
      if (reqMode === 'omr_digital' && exam.omrExamEnabled === false) {
        return res.status(403).json({
          ok: false,
          error: 'OMR mode is not enabled for this exam.',
          serverNowMs: nowMs,
        });
      }

      const officialId = getOfficialAttemptDocId(exam.id, uid);
      const officialRef = adminDb.collection('examAttempts').doc(officialId);
      const endLimitMs = new Date(exam.endDateTime).getTime();
      const isPastExamEnd = Number.isFinite(endLimitMs) && nowMs >= endLimitMs;

      const txResult = await adminDb.runTransaction(async (tx) => {
        const officialSnap = await tx.get(officialRef);
        const officialData = officialSnap.exists ? (officialSnap.data() as ExamAttemptRecord) : null;
        const hasExistingOfficialSubmission = officialData?.status === 'submitted';

        // STRICT OMR ONE-TIME-ENTRY LOCK (never affects Online Exam 'online' resume!)
        if (reqMode === 'omr_digital' && officialData) {
          if (officialData.status === 'submitted') {
            return {
              attempt: officialData,
              resumed: false,
              expired: false,
              hasExistingOfficialSubmission: true,
              omrEntryState: 'submitted' as OmrEntryOutcome,
              needsLockedEval: false,
            };
          }

          const existingModeCode = officialData.attemptMode || toAttemptModeCode(officialData.mode);
          if (existingModeCode === 'OMR' && officialData.status === 'in_progress') {
            const hasSaved = Boolean(
              officialData.omrHasSavedAnswers || hasNonEmptySelectedAnswers(officialData.selectedAnswers)
            );
            const lockedRecord: ExamAttemptRecord = {
              ...officialData,
              omrLocked: true,
              omrExitedAt: officialData.omrExitedAt || nowIso,
              omrHasSavedAnswers: hasSaved,
              omrExitReason: hasSaved
                ? officialData.omrExitReason || 'exit_with_answers'
                : 'exit_no_answers',
              updatedAt: nowIso,
            };
            tx.set(officialRef, lockedRecord, { merge: true });

            if (hasSaved) {
              return {
                attempt: lockedRecord,
                resumed: false,
                expired: isPastExamEnd,
                hasExistingOfficialSubmission: false,
                omrEntryState: (isPastExamEnd ? 'submitted' : 'locked_with_saved') as OmrEntryOutcome,
                needsLockedEval: isPastExamEnd,
              };
            }

            return {
              attempt: lockedRecord,
              resumed: false,
              expired: false,
              hasExistingOfficialSubmission: false,
              omrEntryState: 'locked_no_answers' as OmrEntryOutcome,
              needsLockedEval: false,
            };
          }
        }

        // Preserve Phase 3 Online Exam ('online') resume behavior completely unchanged
        if (officialData && officialData.status === 'in_progress') {
          const expired = isAttemptExpired(officialData, nowMs);
          return {
            attempt: officialData,
            resumed: !expired,
            expired,
            hasExistingOfficialSubmission,
            omrEntryState: undefined as OmrEntryOutcome | undefined,
            needsLockedEval: false,
          };
        }

        const attemptType = resolveExamAttemptType({
          exam,
          nowMs,
          hasExistingOfficialSubmission,
        });

        const attemptId =
          attemptType === 'official'
            ? officialId
            : `${exam.id}_${uid}_practice_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
        const setCode = pickStudentSetCode(exam.id, uid);
        const studentName = String(
          req.body?.studentName || authResult.context.email.split('@')[0] || 'Student'
        ).slice(0, 120);
        const durationDeadlineMs = nowMs + exam.durationMinutes * 60 * 1000;
        const deadlineAtMs =
          attemptType === 'official' && Number.isFinite(endLimitMs)
            ? Math.min(durationDeadlineMs, endLimitMs)
            : durationDeadlineMs;

        const newAttempt: ExamAttemptRecord = {
          id: attemptId,
          examId: exam.id,
          courseId: exam.courseId,
          subjectId: exam.subjectId,
          chapterId: exam.chapterId,
          studentUid: uid,
          studentName,
          studentAccountNumber: String(req.body?.studentAccountNumber || 'NX-STUDENT').slice(0, 40),
          studentRegistrationNumber: String(req.body?.studentRegistrationNumber || '').slice(0, 40),
          studentAvatarUrl:
            typeof req.body?.studentAvatarUrl === 'string'
              ? req.body.studentAvatarUrl.slice(0, 1024)
              : '',
          attemptType,
          mode: reqMode,
          attemptMode: toAttemptModeCode(reqMode),
          isLateSubmission: phase === 'ended',
          leaderboardEligible: attemptType === 'official' && phase !== 'ended',
          setCode,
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
          deadlineAt: new Date(deadlineAtMs).toISOString(),
          updatedAt: nowIso,
          ...(reqMode === 'omr_digital'
            ? {
                omrEnteredAt: nowIso,
                omrExitedAt: null,
                omrLocked: false,
                omrHasSavedAnswers: false,
              }
            : {}),
        };

        tx.set(adminDb.collection('examAttempts').doc(attemptId), newAttempt);
        if (!exam.hasStartedStudents) {
          tx.update(examRef, { hasStartedStudents: true, setsLocked: true, updatedAt: nowIso });
          tx.set(
            adminDb.collection('omrExamPublic').doc(exam.id),
            { hasStartedStudents: true, setsLocked: true, updatedAt: nowIso },
            { merge: true }
          );
        }

        const omrEntryState: OmrEntryOutcome | undefined =
          reqMode === 'omr_digital'
            ? phase === 'ended' || attemptType === 'practice'
              ? 'late_new_entry'
              : 'new_entry'
            : undefined;

        return {
          attempt: newAttempt,
          resumed: false,
          expired: false,
          hasExistingOfficialSubmission,
          omrEntryState,
          needsLockedEval: false,
        };
      });

      // If a locked OMR attempt with saved answers is re-entered after Exam End Time,
      // evaluate its saved answers strictly once and return the final Result immediately.
      if (txResult.needsLockedEval && txResult.attempt.setCode) {
        const qSet = exam.questionSets?.[txResult.attempt.setCode];
        if (qSet) {
          const questionsById = await loadQuestionsById(adminDb, qSet.questionIds);
          const evaluated = await adminDb.runTransaction(async (tx) => {
            const snap = await tx.get(officialRef);
            const cur = snap.exists ? (snap.data() as ExamAttemptRecord) : null;
            if (!cur) return txResult.attempt;
            if (cur.status === 'submitted') return cur;

            const safeSaved = sanitizeSelectedAnswers(cur.selectedAnswers, {
              mode: 'by_position',
              maxPosition: qSet.questionIds.length,
            });
            const { record, leaderboardEntry } = buildFinalizedAttemptAndLeaderboard({
              exam,
              attemptId: officialId,
              uid,
              setCode: cur.setCode,
              submissionMode: 'omr_digital',
              attemptType: cur.attemptType,
              isLateSubmission: false,
              leaderboardEligible: cur.attemptType === 'official',
              selectedAnswers: safeSaved,
              questionsById,
              startedAtIso: cur.startedAt || nowIso,
              deadlineAtIso: cur.deadlineAt || exam.endDateTime,
              nowMs,
              studentName: cur.studentName || 'Student',
              studentAccountNumber: cur.studentAccountNumber || 'NX-STUDENT',
              studentRegistrationNumber: cur.studentRegistrationNumber || '',
              studentAvatarUrl: cur.studentAvatarUrl || '',
              omrEnteredAt: cur.omrEnteredAt || cur.startedAt,
              omrExitedAt: cur.omrExitedAt || nowIso,
              omrHasSavedAnswers: true,
              omrExitReason: 'exit_with_answers',
            });
            tx.set(officialRef, record);
            if (leaderboardEntry) {
              tx.set(
                adminDb.collection('examLeaderboards').doc(exam.id).collection('entries').doc(uid),
                leaderboardEntry
              );
            }
            return record;
          });

          return res.json({
            ok: true,
            serverNowMs: nowMs,
            attempt: evaluated,
            resumed: false,
            expired: false,
            hasExistingOfficialSubmission: true,
            omrEntryState: 'submitted' as OmrEntryOutcome,
          });
        }
      }

      return res.json({
        ok: true,
        serverNowMs: nowMs,
        attempt: txResult.attempt,
        resumed: txResult.resumed,
        expired: txResult.expired,
        hasExistingOfficialSubmission: txResult.hasExistingOfficialSubmission,
        ...(txResult.omrEntryState ? { omrEntryState: txResult.omrEntryState } : {}),
      });
    } catch (err: any) {
      return sendExamRouteError(res, err, 'Failed to start exam');
    }
  });

  // Save & permanently lock an in-progress OMR attempt when student exits before submitting.
  // Single minimal Firestore write — no per-bubble writes!
  router.post('/:examId/omr-save-exit', async (req: Request, res: Response) => {
    const examId = String(req.params.examId || '').trim();
    if (!isSafeId(examId)) {
      return res.status(400).json({ ok: false, error: 'Invalid examId' });
    }

    const authResult = await verifyBearerAndResolveRole(req);
    if (authResult.ok === false) {
      return res.status(authResult.status).json({ ok: false, error: authResult.error });
    }

    const adminDb = getAdminFirestorePrepared();
    if (!adminDb) {
      return res.status(503).json({
        ok: false,
        fallbackAllowed: true,
        error: 'server_admin_unavailable',
      });
    }

    try {
      const uid = authResult.context.uid;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const examSnap = await adminDb.collection('omrExams').doc(examId).get();
      if (!examSnap.exists) return res.status(404).json({ ok: false, error: 'Exam not found' });
      const exam = { ...(examSnap.data() as OmrExam), id: examSnap.id };

      const requestedAttemptId =
        typeof req.body?.attemptId === 'string' && isSafeId(req.body.attemptId.trim())
          ? req.body.attemptId.trim()
          : getOfficialAttemptDocId(exam.id, uid);
      const attemptRef = adminDb.collection('examAttempts').doc(requestedAttemptId);

      const txResult = await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(attemptRef);
        if (!snap.exists) {
          return { status: 404 as const, error: 'Attempt not found' };
        }
        const cur = snap.data() as ExamAttemptRecord;
        if (cur.studentUid !== uid) {
          return { status: 403 as const, error: 'Forbidden' };
        }
        if (cur.examId !== exam.id) {
          return { status: 400 as const, error: 'Attempt does not match exam' };
        }
        const curModeCode = cur.attemptMode || toAttemptModeCode(cur.mode);
        if (curModeCode !== 'OMR') {
          return { status: 400 as const, error: 'Only OMR attempts can be locked on exit.' };
        }
        if (cur.status === 'submitted') {
          return { status: 409 as const, error: 'attempt_already_submitted', attempt: cur };
        }
        if (cur.omrLocked) {
          return { status: 409 as const, error: 'attempt_already_locked', attempt: cur };
        }

        const qSet = exam.questionSets?.[cur.setCode];
        const maxPosition = qSet?.questionIds?.length || exam.totalQuestions || MAX_OMR_QUESTIONS;
        const cleanAnswers = sanitizeSelectedAnswers(req.body?.selectedAnswers, {
          mode: 'by_position',
          maxPosition,
        });
        const hasSaved = hasNonEmptySelectedAnswers(cleanAnswers);

        const updated: ExamAttemptRecord = {
          ...cur,
          selectedAnswers: cleanAnswers,
          omrLocked: true,
          omrExitedAt: nowIso,
          omrHasSavedAnswers: hasSaved,
          omrExitReason: hasSaved ? 'exit_with_answers' : 'exit_no_answers',
          updatedAt: nowIso,
        };
        tx.set(attemptRef, updated);
        return { status: 200 as const, attempt: updated, hasSaved };
      });

      if (txResult.status !== 200) {
        return res.status(txResult.status).json({
          ok: false,
          error: txResult.error,
          serverNowMs: nowMs,
          ...(txResult.attempt ? { attempt: txResult.attempt } : {}),
        });
      }

      return res.json({
        ok: true,
        serverNowMs: nowMs,
        hasSavedAnswers: txResult.hasSaved,
        attempt: txResult.attempt,
        omrEntryState: (txResult.hasSaved ? 'locked_with_saved' : 'locked_no_answers') as OmrEntryOutcome,
      });
    } catch (err: any) {
      return sendExamRouteError(res, err, 'Failed to save and lock OMR attempt.');
    }
  });

  // Evaluate a locked-with-saved-answers OMR attempt once Exam End Time has passed.
  // Strictly ignores client-supplied answers and is fully idempotent (0 writes if already submitted).
  router.post('/:examId/omr-evaluate-locked', async (req: Request, res: Response) => {
    const examId = String(req.params.examId || '').trim();
    if (!isSafeId(examId)) {
      return res.status(400).json({ ok: false, error: 'Invalid examId' });
    }

    const authResult = await verifyBearerAndResolveRole(req);
    if (authResult.ok === false) {
      return res.status(authResult.status).json({ ok: false, error: authResult.error });
    }

    const adminDb = getAdminFirestorePrepared();
    if (!adminDb) {
      return res.status(503).json({
        ok: false,
        fallbackAllowed: true,
        error: 'server_admin_unavailable',
      });
    }

    try {
      const uid = authResult.context.uid;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const examSnap = await adminDb.collection('omrExams').doc(examId).get();
      if (!examSnap.exists) return res.status(404).json({ ok: false, error: 'Exam not found' });
      const exam = { ...(examSnap.data() as OmrExam), id: examSnap.id };

      const officialId = getOfficialAttemptDocId(exam.id, uid);
      const officialRef = adminDb.collection('examAttempts').doc(officialId);
      const preSnap = await officialRef.get();
      if (!preSnap.exists) {
        return res.status(404).json({ ok: false, error: 'Official attempt not found' });
      }
      const preData = preSnap.data() as ExamAttemptRecord;

      // Already evaluated — return immediately with 0 recalculation / 0 writes
      if (preData.status === 'submitted') {
        return res.json({
          ok: true,
          alreadySubmitted: true,
          serverNowMs: nowMs,
          attempt: preData,
        });
      }

      const endLimitMs = new Date(exam.endDateTime).getTime();
      if (Number.isFinite(endLimitMs) && nowMs < endLimitMs) {
        return res.status(403).json({
          ok: false,
          error: 'exam_not_ended',
          endDateTime: exam.endDateTime,
          serverNowMs: nowMs,
        });
      }

      const hasSaved = Boolean(
        preData.omrHasSavedAnswers || hasNonEmptySelectedAnswers(preData.selectedAnswers)
      );
      if (!hasSaved) {
        return res.status(409).json({
          ok: false,
          error: 'no_saved_answers',
          serverNowMs: nowMs,
        });
      }

      const qSet = exam.questionSets?.[preData.setCode];
      if (!qSet) {
        return res.status(500).json({ ok: false, error: 'Question set not found' });
      }
      const questionsById = await loadQuestionsById(adminDb, qSet.questionIds);

      const txResult = await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(officialRef);
        if (!snap.exists) return null;
        const cur = snap.data() as ExamAttemptRecord;
        if (cur.status === 'submitted') {
          return { alreadySubmitted: true, attempt: cur };
        }

        const safeSaved = sanitizeSelectedAnswers(cur.selectedAnswers, {
          mode: 'by_position',
          maxPosition: qSet.questionIds.length,
        });
        const { record, leaderboardEntry } = buildFinalizedAttemptAndLeaderboard({
          exam,
          attemptId: officialId,
          uid,
          setCode: cur.setCode,
          submissionMode: 'omr_digital',
          attemptType: cur.attemptType,
          isLateSubmission: false,
          leaderboardEligible: cur.attemptType === 'official',
          selectedAnswers: safeSaved,
          questionsById,
          startedAtIso: cur.startedAt || nowIso,
          deadlineAtIso: cur.deadlineAt || exam.endDateTime,
          nowMs,
          studentName: cur.studentName || 'Student',
          studentAccountNumber: cur.studentAccountNumber || 'NX-STUDENT',
          studentRegistrationNumber: cur.studentRegistrationNumber || '',
          studentAvatarUrl: cur.studentAvatarUrl || '',
          omrEnteredAt: cur.omrEnteredAt || cur.startedAt,
          omrExitedAt: cur.omrExitedAt || nowIso,
          omrHasSavedAnswers: true,
          omrExitReason: 'exit_with_answers',
        });

        tx.set(officialRef, record);
        if (leaderboardEntry) {
          tx.set(
            adminDb.collection('examLeaderboards').doc(exam.id).collection('entries').doc(uid),
            leaderboardEntry
          );
        }
        return { alreadySubmitted: false, attempt: record };
      });

      if (!txResult) {
        return res.status(404).json({ ok: false, error: 'Official attempt not found' });
      }

      return res.json({
        ok: true,
        alreadySubmitted: txResult.alreadySubmitted,
        serverNowMs: nowMs,
        attempt: txResult.attempt,
      });
    } catch (err: any) {
      return sendExamRouteError(res, err, 'Failed to evaluate locked OMR attempt.');
    }
  });

  // Authoritative server-side submission & grading for both Online Exam and Digital OMR sheet
  router.post(['/:examId/submit', '/:examId/omr-grade'], async (req: Request, res: Response) => {
    const examId = String(req.params.examId || '').trim();
    if (!isSafeId(examId)) {
      return res.status(400).json({ ok: false, error: 'Invalid examId' });
    }

    const authResult = await verifyBearerAndResolveRole(req);
    if (authResult.ok === false) {
      return res.status(authResult.status).json({ ok: false, error: authResult.error });
    }

    const adminDb = getAdminFirestorePrepared();
    if (!adminDb) {
      return res.status(503).json({
        ok: false,
        fallbackAllowed: true,
        error: 'server_admin_unavailable',
      });
    }

    try {
      const uid = authResult.context.uid;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const isOmrRoute =
        req.path.endsWith('/omr-grade') ||
        req.body?.mode === 'omr_digital' ||
        req.body?.attemptMode === 'OMR';
      const submissionMode = isOmrRoute ? 'omr_digital' : 'online';
      const requestedAttemptId = typeof req.body?.attemptId === 'string' ? req.body.attemptId.trim() : '';

      const examRef = adminDb.collection('omrExams').doc(examId);
      const examSnap = await examRef.get();
      if (!examSnap.exists) return res.status(404).json({ ok: false, error: 'Exam not found' });
      const exam = { ...(examSnap.data() as OmrExam), id: examSnap.id };

      if (!isAdmin(authResult.context) && exam.status !== 'published') {
        return res.status(403).json({ ok: false, error: 'Exam is not published yet' });
      }

      const officialId = getOfficialAttemptDocId(exam.id, uid);
      const officialRef = adminDb.collection('examAttempts').doc(officialId);

      // Load question pool outside transaction for fast atomic commit
      const requestedSetPre = String(req.body?.setCode || '').toUpperCase() as OmrSetCode;
      const setCode: OmrSetCode = SET_CODES.includes(requestedSetPre)
        ? requestedSetPre
        : pickStudentSetCode(exam.id, uid);
      const qSet = exam.questionSets?.[setCode];
      if (!qSet) {
        return res.status(500).json({ ok: false, error: 'Question set not found' });
      }

      if (qSet.questionIds.length === 0) {
        return res.status(400).json({ ok: false, error: 'Exam contains no questions.' });
      }
      if (isOmrRoute && qSet.questionIds.length > MAX_OMR_QUESTIONS) {
        return res.status(400).json({
          ok: false,
          error: `OMR exam exceeds maximum supported ${MAX_OMR_QUESTIONS} questions.`,
        });
      }

      const questionsById = await loadQuestionsById(adminDb, qSet.questionIds);
      const validIds = new Set(qSet.questionIds);
      const selectedAnswers = sanitizeSelectedAnswers(req.body?.selectedAnswers, {
        mode: isOmrRoute ? 'by_position' : 'by_question_id',
        validQuestionIds: validIds,
        maxPosition: qSet.questionIds.length,
      });

      const rawIdempotencyKey =
        typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
      const idempotencyKey = isSafeId(rawIdempotencyKey) ? rawIdempotencyKey : '';
      const endLimitMs = new Date(exam.endDateTime).getTime();

      // Atomic transaction enforces 1 Official Attempt per student per exam across OMR + ONLINE,
      // prevents tampering with locked OMR attempts, and guarantees idempotency on double-clicks / retries.
      const txResult = await adminDb.runTransaction(async (tx) => {
        const officialSnap = await tx.get(officialRef);
        const officialData = officialSnap.exists ? (officialSnap.data() as ExamAttemptRecord) : null;
        const hasExistingOfficialSubmission = officialData?.status === 'submitted';

        // Idempotent retry for the SAME official attempt: never turn a retry into a duplicate practice doc
        if (requestedAttemptId === officialId && hasExistingOfficialSubmission && officialData) {
          return {
            status: 200 as const,
            alreadySubmitted: true,
            attempt: officialData,
          };
        }

        // Block any edit/resubmit attempt against an already-locked OMR official attempt
        if (
          officialData &&
          officialData.status === 'in_progress' &&
          (officialData.attemptMode || toAttemptModeCode(officialData.mode)) === 'OMR' &&
          officialData.omrLocked === true &&
          (isOmrRoute || requestedAttemptId === officialId)
        ) {
          if (Number.isFinite(endLimitMs) && nowMs < endLimitMs) {
            return {
              status: 403 as const,
              error: 'omr_attempt_locked',
              alreadySubmitted: false,
              attempt: officialData,
            };
          }
          // Past Exam End Time: strictly grade saved server answers only (ignore client payload!)
          const lockedHasSaved = Boolean(
            officialData.omrHasSavedAnswers || hasNonEmptySelectedAnswers(officialData.selectedAnswers)
          );
          if (!lockedHasSaved) {
            return {
              status: 403 as const,
              error: 'omr_attempt_locked_no_answers',
              alreadySubmitted: false,
              attempt: officialData,
            };
          }
          const lockedAnswers = sanitizeSelectedAnswers(officialData.selectedAnswers, {
            mode: 'by_position',
            maxPosition: qSet.questionIds.length,
          });
          const { record, leaderboardEntry } = buildFinalizedAttemptAndLeaderboard({
            exam,
            attemptId: officialId,
            uid,
            setCode: officialData.setCode,
            submissionMode: 'omr_digital',
            attemptType: officialData.attemptType,
            isLateSubmission: false,
            leaderboardEligible: officialData.attemptType === 'official',
            selectedAnswers: lockedAnswers,
            questionsById,
            startedAtIso: officialData.startedAt || nowIso,
            deadlineAtIso: officialData.deadlineAt || exam.endDateTime,
            nowMs,
            studentName: officialData.studentName || 'Student',
            studentAccountNumber: officialData.studentAccountNumber || 'NX-STUDENT',
            studentRegistrationNumber: officialData.studentRegistrationNumber || '',
            studentAvatarUrl: officialData.studentAvatarUrl || '',
            omrEnteredAt: officialData.omrEnteredAt || officialData.startedAt,
            omrExitedAt: officialData.omrExitedAt || nowIso,
            omrHasSavedAnswers: true,
            omrExitReason: 'exit_with_answers',
          });
          tx.set(officialRef, record);
          if (leaderboardEntry) {
            tx.set(
              adminDb.collection('examLeaderboards').doc(exam.id).collection('entries').doc(uid),
              leaderboardEntry
            );
          }
          return {
            status: 200 as const,
            alreadySubmitted: false,
            attempt: record,
          };
        }

        // Deterministic practice doc check for retried practice submissions
        const practiceDocId = idempotencyKey
          ? `${exam.id}_${uid}_practice_${idempotencyKey}`
          : `${exam.id}_${uid}_practice_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;
        const practiceRef = adminDb.collection('examAttempts').doc(practiceDocId);
        if (idempotencyKey) {
          const existingPracticeSnap = await tx.get(practiceRef);
          if (existingPracticeSnap.exists) {
            const existingPracticeData = existingPracticeSnap.data() as ExamAttemptRecord;
            if (existingPracticeData?.studentUid === uid && existingPracticeData?.status === 'submitted') {
              return {
                status: 200 as const,
                alreadySubmitted: true,
                attempt: existingPracticeData,
              };
            }
          }
        }

        const isResumingOfficialInProgress =
          requestedAttemptId === officialId && officialData?.status === 'in_progress';
        const isWithinAutoSubmitGrace =
          isResumingOfficialInProgress &&
          officialData != null &&
          !isAttemptExpired(officialData, nowMs, EXAM_AUTO_SUBMIT_GRACE_MS);

        const policy = resolveSubmissionPolicy({
          exam,
          mode: submissionMode,
          nowMs,
          hasExistingOfficialSubmission,
          isResumingOfficialInProgress: isWithinAutoSubmitGrace,
        });

        const attemptId = policy.attemptType === 'official' ? officialId : practiceDocId;
        const effectiveSetCode =
          isResumingOfficialInProgress && officialData?.setCode ? officialData.setCode : setCode;
        const serverStartedAt =
          isResumingOfficialInProgress && officialData?.startedAt ? officialData.startedAt : nowIso;
        const deadlineAtIso =
          isResumingOfficialInProgress && officialData?.deadlineAt
            ? officialData.deadlineAt
            : exam.endDateTime;

        const studentName = String(
          req.body?.studentName || officialData?.studentName || authResult.context.email.split('@')[0] || 'Student'
        ).slice(0, 120);
        const studentAccountNumber = String(
          req.body?.studentAccountNumber || officialData?.studentAccountNumber || 'NX-STUDENT'
        ).slice(0, 40);
        const studentRegistrationNumber = String(
          req.body?.studentRegistrationNumber || officialData?.studentRegistrationNumber || ''
        ).slice(0, 40);
        const studentAvatarUrl =
          typeof req.body?.studentAvatarUrl === 'string'
            ? req.body.studentAvatarUrl.slice(0, 1024)
            : officialData?.studentAvatarUrl || '';

        const { record, leaderboardEntry } = buildFinalizedAttemptAndLeaderboard({
          exam,
          attemptId,
          uid,
          setCode: effectiveSetCode,
          submissionMode,
          attemptType: policy.attemptType,
          isLateSubmission: policy.isLateSubmission,
          leaderboardEligible: policy.leaderboardEligible,
          selectedAnswers,
          questionsById,
          startedAtIso: serverStartedAt,
          deadlineAtIso,
          nowMs,
          studentName,
          studentAccountNumber,
          studentRegistrationNumber,
          studentAvatarUrl,
          idempotencyKey: idempotencyKey || undefined,
          omrEnteredAt: officialData?.omrEnteredAt,
          omrExitedAt: nowIso,
          omrHasSavedAnswers: hasNonEmptySelectedAnswers(selectedAnswers),
          omrExitReason: 'submitted',
        });

        tx.set(adminDb.collection('examAttempts').doc(attemptId), record);
        if (leaderboardEntry) {
          tx.set(
            adminDb.collection('examLeaderboards').doc(exam.id).collection('entries').doc(uid),
            leaderboardEntry
          );
        }

        return {
          status: 200 as const,
          alreadySubmitted: false,
          attempt: record,
        };
      });

      if (txResult.status !== 200) {
        return res.status(txResult.status).json({
          ok: false,
          error: txResult.error,
          serverNowMs: nowMs,
          attempt: txResult.attempt,
        });
      }

      return res.json({
        ok: true,
        serverNowMs: nowMs,
        alreadySubmitted: txResult.alreadySubmitted,
        attempt: txResult.attempt,
      });
    } catch (err: any) {
      return sendExamRouteError(res, err, 'Failed to submit exam');
    }
  });

  // Leaderboard endpoint — strictly locked until server time >= exam.endDateTime
  router.get('/:examId/leaderboard', async (req: Request, res: Response) => {
    const examId = String(req.params.examId || '').trim();
    if (!isSafeId(examId)) {
      return res.status(400).json({ ok: false, error: 'Invalid examId' });
    }

    const authResult = await verifyBearerAndResolveRole(req);
    if (authResult.ok === false) {
      return res.status(authResult.status).json({ ok: false, error: authResult.error });
    }

    const adminDb = getAdminFirestorePrepared();
    if (!adminDb) {
      return res.status(503).json({
        ok: false,
        fallbackAllowed: true,
        error: 'server_admin_unavailable',
      });
    }

    try {
      const examSnap = await adminDb.collection('omrExams').doc(examId).get();
      if (!examSnap.exists) return res.status(404).json({ ok: false, error: 'Exam not found' });
      const exam = { ...(examSnap.data() as OmrExam), id: examSnap.id };

      const nowMs = Date.now();
      if (!isAdmin(authResult.context) && !isLeaderboardUnlocked(exam, nowMs)) {
        return res.status(403).json({
          ok: false,
          error: 'leaderboard_locked',
          unlocksAt: exam.endDateTime,
          serverNowMs: nowMs,
        });
      }

      const snap = await adminDb
        .collection('examLeaderboards')
        .doc(examId)
        .collection('entries')
        .orderBy('obtainedMarks', 'desc')
        .limit(100)
        .get();

      const entries: ExamLeaderboardEntry[] = snap.docs.map(
        (d) => d.data() as ExamLeaderboardEntry
      );
      return res.json({
        ok: true,
        serverNowMs: nowMs,
        entries: rankExamLeaderboardEntries(entries),
      });
    } catch (err: any) {
      return sendExamRouteError(res, err, 'Failed to load leaderboard');
    }
  });

  return router;
}
