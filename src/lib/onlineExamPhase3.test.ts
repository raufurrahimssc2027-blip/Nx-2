import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXAM_AUTO_SUBMIT_GRACE_MS,
  computeAuthoritativeRemainingSeconds,
  computeExamProgressCounts,
  gradeExamAgainstSet,
  isAttemptExpired,
  isValidExamAnswerValue,
  resolveSubmissionPolicy,
  sanitizeExamImageUrl,
  sanitizeOptionImages,
  sanitizeSelectedAnswers,
  toStudentExamSummary,
} from './examLogic';
import type { OmrExam, OmrQuestionSet, OmrSetCode, QuizQuestion } from '../types';

function makeQuestionSet(count: number, setCode: OmrSetCode = 'A'): {
  set: OmrQuestionSet;
  questionsById: Record<string, QuizQuestion>;
} {
  const LETTERS: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];
  const questionIds: string[] = [];
  const answerMap: OmrQuestionSet['answerMap'] = {};
  const questionOrderMap: Record<string, number> = {};
  const questionsById: Record<string, QuizQuestion> = {};

  for (let i = 1; i <= count; i++) {
    const id = `q_${i}`;
    const correctLetter = LETTERS[(i - 1) % 4];
    questionIds.push(id);
    questionOrderMap[id] = i;
    answerMap[String(i)] = {
      position: i,
      questionId: id,
      correctAnswer: correctLetter,
    };
    questionsById[id] = {
      id,
      questionId: id,
      courseId: 'c1',
      subjectId: 's1',
      chapterId: 'ch1',
      question: `প্রশ্ন ${i}: $\\frac{1}{2}mv^2$ এবং $\\ce{H2O}$ এর মান কত?`,
      options: [`অপশন ক ${i}`, `অপশন খ ${i}`, `অপশন গ ${i}`, `অপশন ঘ ${i}`],
      correctAnswer: (i - 1) % 4,
      explanation: `ব্যাখ্যা ${i}: $E = mc^2$`,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
  }

  return {
    set: {
      setCode,
      setLabel: `Set ${setCode}`,
      questionIds,
      answerMap,
      questionOrderMap,
    },
    questionsById,
  };
}

test('grades 5, 10, 20, and 40 question online exams accurately with Bengali and LaTeX', () => {
  for (const count of [5, 10, 20, 40]) {
    const { set, questionsById } = makeQuestionSet(count, 'B');
    const selectedAnswers: Record<string, number | string | null> = {};

    // First 2 right, next 1 wrong, rest unanswered
    selectedAnswers['q_1'] = 0; // A (correct)
    selectedAnswers['q_2'] = 1; // B (correct)
    selectedAnswers['q_3'] = 0; // A (wrong, correct is C)

    const graded = gradeExamAgainstSet({
      questionSet: set,
      marksPerQuestion: 1,
      negativeMarking: 0.25,
      selectedAnswers,
      answerKeyMode: 'by_question_id',
      questionsById,
      includeExplanations: true,
    });

    assert.equal(graded.totalQuestions, count);
    assert.equal(graded.correctCount, 2);
    assert.equal(graded.wrongCount, 1);
    assert.equal(graded.skippedCount, count - 3);
    assert.equal(graded.negativeDeduction, 0.25);
    assert.equal(graded.obtainedMarks, 1.75);
    assert.match(graded.questionResults[0].question, /প্রশ্ন 1/);
    assert.match(graded.questionResults[0].question, /\\frac\{1\}\{2\}mv\^2/);
    assert.match(graded.questionResults[0].question, /\\ce\{H2O\}/);
    assert.match(graded.questionResults[0].explanation || '', /E = mc\^2/);
  }
});

test('computes local progress counts accurately across select, change, and clear', () => {
  const questions = [{ id: 'q1' }, { id: 'q2' }, { id: 'q3' }, { id: 'q4' }];
  let answers: Record<string, number | string | null> = {};
  assert.deepEqual(computeExamProgressCounts(questions, answers), {
    total: 4,
    answered: 0,
    unanswered: 4,
  });

  // Select
  answers = { q1: 0, q2: 2 };
  assert.deepEqual(computeExamProgressCounts(questions, answers), {
    total: 4,
    answered: 2,
    unanswered: 2,
  });

  // Change answer
  answers = { ...answers, q2: 3 };
  assert.deepEqual(computeExamProgressCounts(questions, answers), {
    total: 4,
    answered: 2,
    unanswered: 2,
  });

  // Clear answer
  answers = { ...answers, q1: null };
  assert.deepEqual(computeExamProgressCounts(questions, answers), {
    total: 4,
    answered: 1,
    unanswered: 3,
  });

  // Ignore invalid/unknown keys
  answers = { ...answers, q3: 'INVALID' as any, unknown_q: 1 };
  assert.deepEqual(computeExamProgressCounts(questions, answers), {
    total: 4,
    answered: 1,
    unanswered: 3,
  });
});

test('sanitizes question and option image URLs safely', () => {
  assert.equal(sanitizeExamImageUrl('https://firebasestorage.googleapis.com/a/b.png'), 'https://firebasestorage.googleapis.com/a/b.png');
  assert.equal(sanitizeExamImageUrl('http://example.com/fig.jpg'), 'http://example.com/fig.jpg');
  assert.equal(sanitizeExamImageUrl('/assets/diagram.png'), '/assets/diagram.png');
  assert.equal(sanitizeExamImageUrl('//evil.com/x.png'), null);
  assert.equal(sanitizeExamImageUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExamImageUrl('data:image/svg+xml,<svg/>'), null);
  assert.equal(sanitizeExamImageUrl('vbscript:msgbox(1)'), null);
  assert.equal(sanitizeExamImageUrl(''), null);
  assert.equal(sanitizeExamImageUrl('https://example.com/' + 'a'.repeat(2100)), null);

  assert.deepEqual(
    sanitizeOptionImages(['https://example.com/1.png', 'javascript:evil()', null]),
    ['https://example.com/1.png', null, null]
  );
  assert.equal(sanitizeOptionImages(['javascript:evil()', '']), undefined);
});

test('sanitizes selectedAnswers against prototype pollution and invalid values', () => {
  assert.equal(isValidExamAnswerValue(0), true);
  assert.equal(isValidExamAnswerValue(3), true);
  assert.equal(isValidExamAnswerValue('A'), true);
  assert.equal(isValidExamAnswerValue('ঘ'), true);
  assert.equal(isValidExamAnswerValue(null), true);
  assert.equal(isValidExamAnswerValue(9), false);
  assert.equal(isValidExamAnswerValue('Z'), false);

  const raw = JSON.parse(
    '{"__proto__":{"polluted":true},"constructor":1,"prototype":2,"q_1":2,"q_2":"B","q_3":99,"evil":1}'
  );
  const validIds = new Set(['q_1', 'q_2', 'q_3']);
  const sanitized = sanitizeSelectedAnswers(raw, {
    mode: 'by_question_id',
    validQuestionIds: validIds,
  });

  assert.equal(({} as any).polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitized, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitized, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(sanitized, 'prototype'), false);
  assert.equal(sanitized['q_1'], 2);
  assert.equal(sanitized['q_2'], 'B');
  assert.equal('q_3' in sanitized, false);
  assert.equal('evil' in sanitized, false);
});

test('authoritative remaining time and expiry checks resist device clock tampering', () => {
  const serverStartMs = Date.parse('2026-12-31T10:00:00.000Z');
  const deadlineIso = new Date(serverStartMs + 30 * 60 * 1000).toISOString();

  // At 10:12:30 server time, 17m30s (1050s) remain regardless of device clock
  assert.equal(computeAuthoritativeRemainingSeconds(deadlineIso, serverStartMs + 12.5 * 60 * 1000), 1050);

  // At deadline exact -> 0s remaining, expired
  assert.equal(computeAuthoritativeRemainingSeconds(deadlineIso, serverStartMs + 30 * 60 * 1000), 0);
  assert.equal(isAttemptExpired({ deadlineAt: deadlineIso }, serverStartMs + 30 * 60 * 1000), true);

  // Auto-submit grace window allows already-started official submit within 120s
  assert.equal(
    isAttemptExpired({ deadlineAt: deadlineIso }, serverStartMs + 30 * 60 * 1000 + 60_000, EXAM_AUTO_SUBMIT_GRACE_MS),
    false
  );
  // After grace window expires -> strictly expired
  assert.equal(
    isAttemptExpired(
      { deadlineAt: deadlineIso },
      serverStartMs + 30 * 60 * 1000 + EXAM_AUTO_SUBMIT_GRACE_MS + 1000,
      EXAM_AUTO_SUBMIT_GRACE_MS
    ),
    true
  );
});

test('enforces single official attempt across OMR and Online modes and strips answer sets from summary', () => {
  const examWindow = {
    startDateTime: '2026-12-31T09:00:00.000Z',
    endDateTime: '2026-12-31T12:00:00.000Z',
  };
  const liveNow = Date.parse('2026-12-31T10:00:00.000Z');
  const endedNow = Date.parse('2026-12-31T13:00:00.000Z');

  // First live online submission -> official
  assert.deepEqual(
    resolveSubmissionPolicy({
      exam: examWindow,
      mode: 'online',
      nowMs: liveNow,
      hasExistingOfficialSubmission: false,
    }),
    {
      attemptType: 'official',
      attemptMode: 'ONLINE',
      isLateSubmission: false,
      leaderboardEligible: true,
    }
  );

  // Subsequent OMR submission after official Online -> strictly practice
  assert.deepEqual(
    resolveSubmissionPolicy({
      exam: examWindow,
      mode: 'omr_digital',
      nowMs: liveNow,
      hasExistingOfficialSubmission: true,
    }),
    {
      attemptType: 'practice',
      attemptMode: 'OMR',
      isLateSubmission: false,
      leaderboardEligible: false,
    }
  );

  // Late online submission after exam end -> practice & not leaderboard eligible
  assert.deepEqual(
    resolveSubmissionPolicy({
      exam: examWindow,
      mode: 'online',
      nowMs: endedNow,
      hasExistingOfficialSubmission: false,
    }),
    {
      attemptType: 'practice',
      attemptMode: 'ONLINE',
      isLateSubmission: true,
      leaderboardEligible: false,
    }
  );

  // Answer sets must never leak in student summary before exam end
  const { set } = makeQuestionSet(5, 'A');
  const fullExam: OmrExam = {
    id: 'ex1',
    examName: 'Physics Chapter 1',
    courseId: 'c1',
    courseTitle: 'HSC Physics',
    subjectId: 's1',
    subjectTitle: 'Physics',
    subjectCode: '174',
    chapterId: 'ch1',
    chapterTitle: 'Vector',
    lectureIds: [],
    lectureTitles: [],
    questionIds: set.questionIds,
    totalQuestions: 5,
    marksPerQuestion: 1,
    negativeMarking: 0.25,
    totalMarks: 5,
    durationMinutes: 20,
    startDateTime: examWindow.startDateTime,
    endDateTime: examWindow.endDateTime,
    onlineExamEnabled: true,
    omrExamEnabled: true,
    status: 'published',
    setsLocked: true,
    hasStartedStudents: true,
    setsGeneratedAt: examWindow.startDateTime,
    questionSets: { A: set, B: set, C: set, D: set },
    createdAt: examWindow.startDateTime,
    updatedAt: examWindow.startDateTime,
    createdBy: 'admin',
  };
  const summary = toStudentExamSummary(fullExam);
  assert.equal(summary.questionSets, undefined);
});
