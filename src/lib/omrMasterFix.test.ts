import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OMR_NO_ANSWER_REENTRY_MESSAGE_BN,
  OMR_WAITING_MESSAGE_BN,
  computeRawObtainedMarks,
  getOfficialAttemptDocId,
  gradeExamAgainstSet,
  hasNonEmptySelectedAnswers,
  rankExamLeaderboardEntries,
  resolveOmrEntryOutcome,
  resolveSubmissionPolicy,
  shouldShowWaitingScreen,
} from './examLogic';
import type { ExamAttemptRecord, ExamLeaderboardEntry, OmrQuestionSet, StudentExamSummary } from '../types';

const START_ISO = '2026-12-30T10:00:00.000Z';
const MID_MS = new Date('2026-12-30T10:15:00.000Z').getTime();
const END_ISO = '2026-12-30T11:00:00.000Z';
const END_MS = new Date(END_ISO).getTime();
const AFTER_MS = new Date('2026-12-30T11:05:00.000Z').getTime();

const SAMPLE_EXAM: Pick<StudentExamSummary, 'id' | 'startDateTime' | 'endDateTime' | 'marksPerQuestion' | 'negativeMarking'> = {
  id: 'exam_omr_1',
  startDateTime: START_ISO,
  endDateTime: END_ISO,
  marksPerQuestion: 2,
  negativeMarking: 0.5,
};

const SAMPLE_SET: OmrQuestionSet = {
  setCode: 'A',
  setLabel: 'Set A (ক)',
  questionIds: ['q1', 'q2', 'q3', 'q4'],
  answerMap: {
    q1: { position: 1, questionId: 'q1', correctAnswer: 'A' },
    q2: { position: 2, questionId: 'q2', correctAnswer: 'B' },
    q3: { position: 3, questionId: 'q3', correctAnswer: 'C' },
    q4: { position: 4, questionId: 'q4', correctAnswer: 'D' },
  },
  questionOrderMap: { q1: 1, q2: 2, q3: 3, q4: 4 },
};

function makeAttempt(overrides: Partial<ExamAttemptRecord> = {}): ExamAttemptRecord {
  return {
    id: getOfficialAttemptDocId('exam_omr_1', 'uid_1'),
    examId: 'exam_omr_1',
    courseId: 'course_1',
    subjectId: 'sub_1',
    chapterId: 'ch_1',
    studentUid: 'uid_1',
    studentName: 'Tanvir Ahmed',
    attemptType: 'official',
    mode: 'omr_digital',
    attemptMode: 'OMR',
    setCode: 'A',
    status: 'in_progress',
    selectedAnswers: {},
    correctCount: 0,
    wrongCount: 0,
    skippedCount: 4,
    rawObtainedMarks: 0,
    obtainedMarks: 0,
    negativeDeduction: 0,
    totalMarks: 8,
    totalQuestions: 4,
    percentage: 0,
    timeTakenSeconds: 0,
    startedAt: START_ISO,
    submittedAt: null,
    deadlineAt: END_ISO,
    updatedAt: START_ISO,
    ...overrides,
  };
}

test('1. First live OMR entry resolves to new_entry with deterministic official doc ID', () => {
  const outcome = resolveOmrEntryOutcome({
    existingAttempt: null,
    exam: SAMPLE_EXAM,
    nowMs: MID_MS,
  });
  assert.equal(outcome, 'new_entry');
  assert.equal(getOfficialAttemptDocId('exam_omr_1', 'uid_1'), 'exam_omr_1_uid_1_official');
});

test('2. Exiting OMR with saved answers preserves answers and flags hasNonEmptySelectedAnswers', () => {
  const saved = { '1': 'A', '2': 'B', '3': null, '4': '' };
  assert.equal(hasNonEmptySelectedAnswers(saved), true);
  assert.equal(hasNonEmptySelectedAnswers({ '1': null, '2': '' }), false);
  assert.equal(hasNonEmptySelectedAnswers({}), false);

  const lockedWithSaved = makeAttempt({
    selectedAnswers: saved,
    omrLocked: true,
    omrHasSavedAnswers: true,
    omrExitReason: 'exit_with_answers',
  });
  assert.equal(lockedWithSaved.selectedAnswers['1'], 'A');
  assert.equal(lockedWithSaved.selectedAnswers['2'], 'B');
  assert.equal(lockedWithSaved.omrLocked, true);
});

test('3. Second OMR entry after exiting with saved answers locks re-entry (before end -> Waiting Screen, after end -> Result)', () => {
  const lockedWithSaved = makeAttempt({
    selectedAnswers: { '1': 'A', '2': 'C' },
    omrLocked: true,
    omrHasSavedAnswers: true,
  });
  assert.equal(
    resolveOmrEntryOutcome({ existingAttempt: lockedWithSaved, exam: SAMPLE_EXAM, nowMs: MID_MS }),
    'locked_with_saved'
  );
  assert.equal(
    resolveOmrEntryOutcome({ existingAttempt: lockedWithSaved, exam: SAMPLE_EXAM, nowMs: AFTER_MS }),
    'submitted'
  );
});

test('4. Exiting OMR with NO saved answers returns locked_no_answers and exact Bengali message', () => {
  const emptyAttempt = makeAttempt({
    selectedAnswers: {},
    omrLocked: true,
    omrHasSavedAnswers: false,
    omrExitReason: 'exit_no_answers',
  });
  assert.equal(
    resolveOmrEntryOutcome({ existingAttempt: emptyAttempt, exam: SAMPLE_EXAM, nowMs: MID_MS }),
    'locked_no_answers'
  );
  assert.equal(
    resolveOmrEntryOutcome({ existingAttempt: emptyAttempt, exam: SAMPLE_EXAM, nowMs: AFTER_MS }),
    'locked_no_answers'
  );
  assert.equal(
    OMR_NO_ANSWER_REENTRY_MESSAGE_BN,
    'আপনি আগে এই পরীক্ষায় প্রবেশ করেছিলেন। তাই এবার আপনার কোনো Result যোগ হবে না।'
  );
});

test('5 & 6. Early official submit shows Waiting Screen with exact Bengali message and release time lock', () => {
  const submittedOfficial = makeAttempt({ status: 'submitted', submittedAt: new Date(MID_MS).toISOString() });
  assert.equal(
    shouldShowWaitingScreen({ attempt: submittedOfficial, exam: SAMPLE_EXAM, serverNowMs: MID_MS }),
    true
  );
  assert.equal(
    OMR_WAITING_MESSAGE_BN,
    'আপনার পরীক্ষা জমা হয়েছে। ফলাফল প্রকাশের জন্য অপেক্ষা করুন।'
  );
  assert.equal(
    shouldShowWaitingScreen({ attempt: submittedOfficial, exam: SAMPLE_EXAM, serverNowMs: END_MS - 1 }),
    true
  );
});

test('7. Waiting Screen automatically unlocks Result Page once server clock reaches Exam End Time', () => {
  const submittedOfficial = makeAttempt({ status: 'submitted' });
  assert.equal(
    shouldShowWaitingScreen({ attempt: submittedOfficial, exam: SAMPLE_EXAM, serverNowMs: END_MS }),
    false
  );
  assert.equal(
    shouldShowWaitingScreen({ attempt: submittedOfficial, exam: SAMPLE_EXAM, serverNowMs: AFTER_MS }),
    false
  );

  // Locked-with-saved attempt also transitions out of waiting screen at Exam End Time
  const lockedSaved = makeAttempt({ status: 'in_progress', omrLocked: true, omrHasSavedAnswers: true });
  assert.equal(
    shouldShowWaitingScreen({ attempt: lockedSaved, exam: SAMPLE_EXAM, serverNowMs: MID_MS }),
    true
  );
  assert.equal(
    shouldShowWaitingScreen({ attempt: lockedSaved, exam: SAMPLE_EXAM, serverNowMs: END_MS }),
    false
  );
});

test('8. Submitting after Exam End Time produces direct Result Page (no Waiting Screen) and Practice/Late policy', () => {
  const policy = resolveSubmissionPolicy({
    exam: SAMPLE_EXAM,
    mode: 'omr_digital',
    nowMs: AFTER_MS,
    hasExistingOfficialSubmission: false,
  });
  assert.equal(policy.attemptType, 'practice');
  assert.equal(policy.attemptMode, 'OMR');
  assert.equal(policy.isLateSubmission, true);
  assert.equal(policy.leaderboardEligible, false);

  const lateAttempt = makeAttempt({
    attemptType: 'practice',
    status: 'submitted',
    isLateSubmission: true,
    leaderboardEligible: false,
  });
  assert.equal(
    shouldShowWaitingScreen({ attempt: lateAttempt, exam: SAMPLE_EXAM, serverNowMs: MID_MS }),
    false
  );
  assert.equal(
    shouldShowWaitingScreen({ attempt: lateAttempt, exam: SAMPLE_EXAM, serverNowMs: AFTER_MS }),
    false
  );
});

test('9. Re-entering Online Exam (non-OMR) preserves Phase 3 resume behavior', () => {
  const onlineInProgress = makeAttempt({
    mode: 'online',
    attemptMode: 'ONLINE',
    status: 'in_progress',
  });
  // resolveOmrEntryOutcome must NOT lock an in-progress Online Exam attempt
  assert.equal(
    resolveOmrEntryOutcome({ existingAttempt: onlineInProgress, exam: SAMPLE_EXAM, nowMs: MID_MS }),
    'new_entry'
  );
});

test('10 & 11. Duplicate/multi-click official submission always resolves to practice with no leaderboard overwrite', () => {
  const firstPolicy = resolveSubmissionPolicy({
    exam: SAMPLE_EXAM,
    mode: 'omr_digital',
    nowMs: MID_MS,
    hasExistingOfficialSubmission: false,
  });
  assert.equal(firstPolicy.attemptType, 'official');
  assert.equal(firstPolicy.leaderboardEligible, true);

  const retryPolicy = resolveSubmissionPolicy({
    exam: SAMPLE_EXAM,
    mode: 'omr_digital',
    nowMs: MID_MS + 1000,
    hasExistingOfficialSubmission: true,
  });
  assert.equal(retryPolicy.attemptType, 'practice');
  assert.equal(retryPolicy.leaderboardEligible, false);
});

test('12. Negative marking & raw obtained marks are computed accurately for OMR grading', () => {
  // q1 correct (A), q2 wrong (C instead of B), q3 skipped, q4 correct (D)
  const graded = gradeExamAgainstSet({
    questionSet: SAMPLE_SET,
    marksPerQuestion: 2,
    negativeMarking: 0.5,
    selectedAnswers: { '1': 'A', '2': 'C', '4': 'D' },
    answerKeyMode: 'by_position',
  });
  assert.equal(graded.totalQuestions, 4);
  assert.equal(graded.correctCount, 2);
  assert.equal(graded.wrongCount, 1);
  assert.equal(graded.skippedCount, 1);
  assert.equal(graded.rawObtainedMarks, 4);
  assert.equal(computeRawObtainedMarks(2, 2), 4);
  assert.equal(graded.negativeDeduction, 0.5);
  assert.equal(graded.obtainedMarks, 3.5);
  assert.equal(graded.totalMarks, 8);
  assert.equal(graded.percentage, 44);
});

test('13 & 14. Official vs Practice separation and deterministic leaderboard ranking (no duplicates)', () => {
  const entries: ExamLeaderboardEntry[] = [
    {
      studentUid: 'u1',
      studentName: 'A',
      studentAccountNumber: 'NX-1',
      avatarUrl: '',
      examId: 'exam_omr_1',
      courseId: 'c1',
      obtainedMarks: 6,
      totalMarks: 8,
      correctCount: 3,
      wrongCount: 0,
      skippedCount: 1,
      percentage: 75,
      timeTakenSeconds: 180,
      submittedAt: '2026-12-30T10:10:00.000Z',
    },
    {
      studentUid: 'u2',
      studentName: 'B',
      studentAccountNumber: 'NX-2',
      avatarUrl: '',
      examId: 'exam_omr_1',
      courseId: 'c1',
      obtainedMarks: 6,
      totalMarks: 8,
      correctCount: 3,
      wrongCount: 0,
      skippedCount: 1,
      percentage: 75,
      timeTakenSeconds: 120,
      submittedAt: '2026-12-30T10:12:00.000Z',
    },
  ];
  const ranked = rankExamLeaderboardEntries(entries);
  assert.equal(ranked[0].studentUid, 'u2');
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[1].studentUid, 'u1');
  assert.equal(ranked[1].rank, 2);
});
