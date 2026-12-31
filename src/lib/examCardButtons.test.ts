import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveExamCardActionState } from './examLogic';
import type { ExamAttemptRecord } from '../types';

const START_MS = Date.UTC(2026, 5, 1, 10, 0, 0);
const END_MS = Date.UTC(2026, 5, 1, 11, 0, 0);

const SAMPLE_EXAM = {
  startDateTime: new Date(START_MS).toISOString(),
  endDateTime: new Date(END_MS).toISOString(),
};

function makeAttempt(overrides: Partial<ExamAttemptRecord> = {}): ExamAttemptRecord {
  return {
    id: 'ex1_u1_official',
    examId: 'ex1',
    courseId: 'c1',
    subjectId: 's1',
    chapterId: 'ch1',
    studentUid: 'u1',
    studentName: 'Test Student',
    attemptType: 'official',
    mode: 'omr_digital',
    attemptMode: 'OMR',
    setCode: 'A',
    status: 'submitted',
    selectedAnswers: { '1': 'A' },
    correctCount: 1,
    wrongCount: 0,
    skippedCount: 0,
    obtainedMarks: 1,
    negativeDeduction: 0,
    totalMarks: 1,
    totalQuestions: 1,
    percentage: 100,
    timeTakenSeconds: 30,
    startedAt: new Date(START_MS + 1000).toISOString(),
    submittedAt: new Date(START_MS + 31_000).toISOString(),
    deadlineAt: new Date(END_MS).toISOString(),
    updatedAt: new Date(START_MS + 31_000).toISOString(),
    ...overrides,
  };
}

test('Exam Card shows upcoming layout before start time (no live or ended buttons)', () => {
  const state = resolveExamCardActionState({
    exam: SAMPLE_EXAM,
    serverNowMs: START_MS - 1,
  });
  assert.equal(state.phase, 'upcoming');
  assert.equal(state.layout, 'upcoming');
  assert.equal(state.showTakeButton, false);
  assert.equal(state.showEndedActions, false);
  assert.equal(state.leaderboardReady, false);
});

test('Exam Card shows single "পরীক্ষা দিন" action exactly at and during live window', () => {
  const atStart = resolveExamCardActionState({ exam: SAMPLE_EXAM, serverNowMs: START_MS });
  assert.equal(atStart.phase, 'live');
  assert.equal(atStart.showTakeButton, true);
  assert.equal(atStart.showEndedActions, false);

  const beforeEnd = resolveExamCardActionState({ exam: SAMPLE_EXAM, serverNowMs: END_MS - 1 });
  assert.equal(beforeEnd.phase, 'live');
  assert.equal(beforeEnd.showTakeButton, true);
  assert.equal(beforeEnd.showEndedActions, false);
});

test('Exam Card transitions automatically to 3 ended buttons at exact end time', () => {
  const atEnd = resolveExamCardActionState({ exam: SAMPLE_EXAM, serverNowMs: END_MS });
  assert.equal(atEnd.phase, 'ended');
  assert.equal(atEnd.layout, 'ended');
  assert.equal(atEnd.showTakeButton, false);
  assert.equal(atEnd.showEndedActions, true);
  assert.equal(atEnd.leaderboardReady, true);
});

test('Live submitted official attempt routes Result to waiting screen until end time', () => {
  const official = makeAttempt({ status: 'submitted', attemptType: 'official', isLateSubmission: false });
  const liveState = resolveExamCardActionState({
    exam: SAMPLE_EXAM,
    serverNowMs: START_MS + 60_000,
    officialAttempt: official,
  });
  assert.equal(liveState.resultKind, 'waiting');
  assert.equal(liveState.resultAttempt, official);

  const endedState = resolveExamCardActionState({
    exam: SAMPLE_EXAM,
    serverNowMs: END_MS + 1000,
    officialAttempt: official,
  });
  assert.equal(endedState.resultKind, 'result');
  assert.equal(endedState.resultAttempt, official);
  assert.equal(endedState.leaderboardReady, true);
});

test('Locked OMR attempts distinguish saved answers vs no saved answers on ended Result button', () => {
  const lockedWithSaved = makeAttempt({
    status: 'in_progress',
    omrLocked: true,
    omrHasSavedAnswers: true,
  });
  const savedState = resolveExamCardActionState({
    exam: SAMPLE_EXAM,
    serverNowMs: END_MS + 1000,
    officialAttempt: lockedWithSaved,
  });
  assert.equal(savedState.isLockedOmrWithSaved, true);
  assert.equal(savedState.resultKind, 'result');
  assert.equal(savedState.resultAttempt, lockedWithSaved);

  const lockedNoAnswers = makeAttempt({
    status: 'in_progress',
    omrLocked: true,
    omrHasSavedAnswers: false,
    selectedAnswers: {},
  });
  const noAnswerState = resolveExamCardActionState({
    exam: SAMPLE_EXAM,
    serverNowMs: END_MS + 1000,
    officialAttempt: lockedNoAnswers,
  });
  assert.equal(noAnswerState.isLockedOmrNoAnswers, true);
  assert.equal(noAnswerState.resultKind, 'locked_no_answers');
  assert.equal(noAnswerState.resultAttempt, null);
});

test('Ended exam handles practice-only result and zero-attempt state cleanly', () => {
  const practice = makeAttempt({
    id: 'ex1_u1_practice_1',
    attemptType: 'practice',
    isLateSubmission: true,
    leaderboardEligible: false,
  });
  const practiceState = resolveExamCardActionState({
    exam: SAMPLE_EXAM,
    serverNowMs: END_MS + 5000,
    latestPracticeAttempt: practice,
  });
  assert.equal(practiceState.resultKind, 'result');
  assert.equal(practiceState.resultAttempt, practice);

  const emptyState = resolveExamCardActionState({
    exam: SAMPLE_EXAM,
    serverNowMs: END_MS + 5000,
  });
  assert.equal(emptyState.resultKind, 'none');
  assert.equal(emptyState.resultAttempt, null);
  assert.equal(emptyState.showEndedActions, true);
});
