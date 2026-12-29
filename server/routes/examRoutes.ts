import express, { type Request, type Response, type Router } from 'express';
import { getAdminFirestorePrepared } from '../firebaseAdmin';
import { isAdmin, verifyBearerAndResolveRole } from '../auth/rolePermissions';
import {
  getExamSchedulePhase,
  getOfficialAttemptDocId,
  gradeExamAgainstSet,
  isLeaderboardUnlocked,
  rankExamLeaderboardEntries,
  resolveExamAttemptType,
  resolveSubmissionPolicy,
  toAttemptModeCode,
  toStudentExamSummary,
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

function pickStudentSetCode(examId: string, studentUid: string): OmrSetCode {
  let hash = 2166136261;
  const seed = `${examId}:${studentUid}`;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return SET_CODES[Math.abs(hash) % SET_CODES.length];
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
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to load exams.' });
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

      const refs = qSet.questionIds.map((qId) => adminDb.collection('quizQuestions').doc(qId));
      const docs = refs.length > 0 ? await adminDb.getAll(...refs) : [];
      const qMap = new Map<string, QuizQuestion>();
      for (const d of docs) {
        if (d.exists) qMap.set(d.id, { ...(d.data() as QuizQuestion), id: d.id });
      }

      const nowMs = Date.now();
      const canRevealAnswers = callerIsAdmin || isLeaderboardUnlocked(exam, nowMs);
      const questions = qSet.questionIds.map((qId, idx) => {
        const q = qMap.get(qId);
        return {
          id: qId,
          position: idx + 1,
          question: q?.question || `Question ${idx + 1}`,
          options: Array.isArray(q?.options) ? q.options : ['A', 'B', 'C', 'D'],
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
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to load questions' });
    }
  });

  // Start or resume an exam attempt (locks sets permanently by marking hasStartedStudents=true)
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

      const officialId = getOfficialAttemptDocId(exam.id, uid);
      const officialRef = adminDb.collection('examAttempts').doc(officialId);
      const officialSnap = await officialRef.get();
      const officialData = officialSnap.exists ? (officialSnap.data() as ExamAttemptRecord) : null;

      // Resume existing in-progress official attempt
      if (officialData && officialData.status === 'in_progress') {
        return res.json({
          ok: true,
          serverNowMs: nowMs,
          attempt: officialData,
          resumed: true,
        });
      }

      const hasExistingOfficialSubmission = officialData?.status === 'submitted';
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
      const studentName = String(req.body?.studentName || authResult.context.email.split('@')[0] || 'Student').slice(0, 120);
      const deadlineAtMs = Math.min(
        nowMs + exam.durationMinutes * 60 * 1000,
        attemptType === 'official' ? new Date(exam.endDateTime).getTime() : nowMs + exam.durationMinutes * 60 * 1000
      );

      const reqMode = req.body?.mode === 'omr_digital' || req.body?.attemptMode === 'OMR' ? 'omr_digital' : 'online';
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
        studentAvatarUrl: typeof req.body?.studentAvatarUrl === 'string' ? req.body.studentAvatarUrl.slice(0, 1024) : '',
        attemptType,
        mode: reqMode,
        attemptMode: toAttemptModeCode(reqMode),
        isLateSubmission: getExamSchedulePhase(exam, nowMs) === 'ended',
        leaderboardEligible: attemptType === 'official' && getExamSchedulePhase(exam, nowMs) !== 'ended',
        setCode,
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
        deadlineAt: new Date(deadlineAtMs).toISOString(),
        updatedAt: nowIso,
      };

      await adminDb.collection('examAttempts').doc(attemptId).set(newAttempt);
      if (!exam.hasStartedStudents) {
        await examRef.update({ hasStartedStudents: true, setsLocked: true, updatedAt: nowIso });
        await adminDb.collection('omrExamPublic').doc(exam.id).set(
          { hasStartedStudents: true, setsLocked: true, updatedAt: nowIso },
          { merge: true }
        );
      }

      return res.json({
        ok: true,
        serverNowMs: nowMs,
        attempt: newAttempt,
        resumed: false,
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to start exam' });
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

      const refs = qSet.questionIds.map((qId) => adminDb.collection('quizQuestions').doc(qId));
      const docs = refs.length > 0 ? await adminDb.getAll(...refs) : [];
      const questionsById: Record<string, QuizQuestion> = {};
      for (const d of docs) {
        if (d.exists) questionsById[d.id] = { ...(d.data() as QuizQuestion), id: d.id };
      }

      const rawSelectedAnswers =
        req.body?.selectedAnswers && typeof req.body.selectedAnswers === 'object'
          ? (req.body.selectedAnswers as Record<string, number | string | null>)
          : {};

      // Strictly ignore any unused OMR rows beyond this exam's active question count
      const selectedAnswers: Record<string, number | string | null> = {};
      if (isOmrRoute) {
        for (let pos = 1; pos <= qSet.questionIds.length; pos++) {
          const key = String(pos);
          if (key in rawSelectedAnswers) {
            selectedAnswers[key] = rawSelectedAnswers[key];
          }
        }
      } else {
        const validIds = new Set(qSet.questionIds);
        for (const [key, val] of Object.entries(rawSelectedAnswers)) {
          if (validIds.has(key)) {
            selectedAnswers[key] = val;
          }
        }
      }

      const graded = gradeExamAgainstSet({
        questionSet: qSet,
        marksPerQuestion: exam.marksPerQuestion,
        negativeMarking: exam.negativeMarking,
        selectedAnswers,
        answerKeyMode: isOmrRoute ? 'by_position' : 'by_question_id',
        questionsById,
        includeExplanations: true,
      });

      // Atomic transaction enforces 1 Official Attempt per student per exam across OMR + ONLINE
      const attemptRecord = await adminDb.runTransaction(async (tx) => {
        const officialSnap = await tx.get(officialRef);
        const officialData = officialSnap.exists ? (officialSnap.data() as ExamAttemptRecord) : null;
        const hasExistingOfficialSubmission = officialData?.status === 'submitted';

        const policy = resolveSubmissionPolicy({
          exam,
          mode: submissionMode,
          nowMs,
          hasExistingOfficialSubmission,
          isResumingOfficialInProgress:
            requestedAttemptId === officialId && officialData?.status === 'in_progress',
        });

        const attemptId =
          policy.attemptType === 'official'
            ? officialId
            : `${exam.id}_${uid}_practice_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;

        const startedAt =
          requestedAttemptId === officialId && officialData?.startedAt
            ? officialData.startedAt
            : typeof req.body?.startedAt === 'string'
            ? req.body.startedAt
            : nowIso;
        const computedElapsed = Math.max(
          1,
          Math.min(
            exam.durationMinutes * 60 + 60,
            Math.round((nowMs - new Date(startedAt).getTime()) / 1000) || Number(req.body?.timeTakenSeconds || 1)
          )
        );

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
          attemptType: policy.attemptType,
          mode: submissionMode,
          attemptMode: policy.attemptMode,
          isLateSubmission: policy.isLateSubmission,
          leaderboardEligible: policy.leaderboardEligible,
          setCode,
          status: 'submitted',
          selectedAnswers,
          correctCount: graded.correctCount,
          wrongCount: graded.wrongCount,
          skippedCount: graded.skippedCount,
          obtainedMarks: graded.obtainedMarks,
          negativeDeduction: graded.negativeDeduction,
          totalMarks: graded.totalMarks,
          totalQuestions: graded.totalQuestions,
          percentage: graded.percentage,
          timeTakenSeconds: computedElapsed,
          startedAt,
          submittedAt: nowIso,
          deadlineAt: exam.endDateTime,
          updatedAt: nowIso,
          questionResults: graded.questionResults,
        };

        tx.set(adminDb.collection('examAttempts').doc(attemptId), record);

        if (policy.attemptType === 'official' && !policy.isLateSubmission && policy.leaderboardEligible) {
          const unlocksAtMs = new Date(exam.endDateTime).getTime();
          tx.set(
            adminDb
              .collection('examLeaderboards')
              .doc(exam.id)
              .collection('entries')
              .doc(uid),
            {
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
          );
        }

        return record;
      });

      return res.json({
        ok: true,
        serverNowMs: nowMs,
        attempt: attemptRecord,
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to submit exam' });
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
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to load leaderboard' });
    }
  });

  return router;
}
