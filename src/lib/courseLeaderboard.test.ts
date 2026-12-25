import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActiveQuizPersistenceKey,
  computeBackfillAwardForCourse,
  computeLeaderboardAward,
  formatCoursePointsLabel,
  isQuestionLocked,
  rankCourseLeaderboardEntries,
  tryLockQuizAnswer,
} from './courseLeaderboardLogic';

test('awards 1 point per correct answer and 0 for wrong or unanswered', () => {
  const result = computeLeaderboardAward({
    courseId: 'course_hsc_phy',
    attemptId: 'att_1',
    questions: [
      { id: 'q1', correctAnswer: 1 },
      { id: 'q2', correctAnswer: 0 },
      { id: 'q3', correctAnswer: 2 },
      { id: 'q4', correctAnswer: 3 },
    ],
    selectedAnswers: {
      q1: 1, // correct -> +1
      q2: 2, // wrong -> 0
      q3: null, // skipped -> 0
      // q4 missing -> 0
    },
  });

  assert.equal(result.isDuplicateAttempt, false);
  assert.equal(result.newPoints, 1);
  assert.deepEqual(result.newlyAwardedQuestionIds, ['q1']);
  assert.equal(result.correctCountInAttempt, 1);
  assert.equal(result.totalQuestionsInAttempt, 4);
});

test('prevents duplicate points for the same question inside the same attempt', () => {
  const result = computeLeaderboardAward({
    courseId: 'course_hsc_phy',
    attemptId: 'att_dup_q',
    questions: [
      { id: 'q1', questionId: 'stable_q1', correctAnswer: 0 },
      { id: 'q1_copy', questionId: 'stable_q1', correctAnswer: 0 },
      { id: 'q2', questionId: 'stable_q2', correctAnswer: 1 },
    ],
    selectedAnswers: {
      q1: 0,
      q1_copy: 0,
      q2: 1,
    },
  });

  assert.equal(result.newPoints, 2);
  assert.deepEqual(result.newlyAwardedQuestionIds, ['stable_q1', 'stable_q2']);
  assert.deepEqual(result.skippedDuplicateQuestionIds, ['stable_q1']);
});

test('ignores retried submission with the same attemptId', () => {
  const result = computeLeaderboardAward({
    courseId: 'course_hsc_phy',
    attemptId: 'att_retry_1',
    questions: [{ id: 'q1', correctAnswer: 0 }],
    selectedAnswers: { q1: 0 },
    previouslyProcessedAttemptIds: ['att_retry_1'],
    previouslyAwardedQuestionIds: ['q1'],
  });

  assert.equal(result.isDuplicateAttempt, true);
  assert.equal(result.newPoints, 0);
  assert.deepEqual(result.newlyAwardedQuestionIds, []);
});

test('prevents duplicate points when reattempting already-credited questions in the same course', () => {
  const first = computeLeaderboardAward({
    courseId: 'course_hsc_phy',
    attemptId: 'att_1',
    questions: [
      { id: 'q1', correctAnswer: 1 },
      { id: 'q2', correctAnswer: 2 },
    ],
    selectedAnswers: { q1: 1, q2: 0 }, // q1 correct, q2 wrong
  });
  assert.equal(first.newPoints, 1);

  const reattempt = computeLeaderboardAward({
    courseId: 'course_hsc_phy',
    attemptId: 'att_2',
    questions: [
      { id: 'q1', correctAnswer: 1 },
      { id: 'q2', correctAnswer: 2 },
    ],
    selectedAnswers: { q1: 1, q2: 2 }, // q1 repeated (0), q2 newly correct (+1)
    previouslyAwardedQuestionIds: first.nextAwardedQuestionIds,
    previouslyProcessedAttemptIds: first.nextProcessedAttemptIds,
  });

  assert.equal(reattempt.newPoints, 1);
  assert.deepEqual(reattempt.newlyAwardedQuestionIds, ['q2']);
  assert.deepEqual(reattempt.skippedDuplicateQuestionIds, ['q1']);
});

test('aggregates multiple quizzes in one course and isolates points across different courses', () => {
  const backfillCourseA = computeBackfillAwardForCourse({
    courseId: 'course_A',
    studentId: 'stu_1',
    attempts: [
      {
        id: 'a1',
        courseId: 'course_A',
        studentId: 'stu_1',
        status: 'completed',
        submittedAt: '2026-12-01T10:00:00Z',
        questions: [
          { id: 'a_q1', courseId: 'course_A', correctAnswer: 0 },
          { id: 'a_q2', courseId: 'course_A', correctAnswer: 1 },
        ],
        selectedAnswers: { a_q1: 0, a_q2: 1 },
      },
      {
        id: 'a2',
        courseId: 'course_A',
        studentId: 'stu_1',
        status: 'auto_submitted',
        submittedAt: '2026-12-02T10:00:00Z',
        questions: [
          { id: 'a_q2', courseId: 'course_A', correctAnswer: 1 }, // repeat -> 0
          { id: 'a_q3', courseId: 'course_A', correctAnswer: 2 }, // new -> +1
        ],
        selectedAnswers: { a_q2: 1, a_q3: 2 },
      },
      {
        id: 'b1',
        courseId: 'course_B', // must NOT affect course_A
        studentId: 'stu_1',
        status: 'completed',
        submittedAt: '2026-12-03T10:00:00Z',
        questions: [{ id: 'b_q1', courseId: 'course_B', correctAnswer: 0 }],
        selectedAnswers: { b_q1: 0 },
      },
    ],
  });

  assert.equal(backfillCourseA.newPoints, 3);
  assert.equal(backfillCourseA.eligibleAttemptsCount, 2);
  assert.deepEqual(backfillCourseA.newlyAwardedQuestionIds, ['a_q1', 'a_q2', 'a_q3']);
});

test('skips questions whose explicit courseId does not match the target course', () => {
  const result = computeLeaderboardAward({
    courseId: 'course_A',
    attemptId: 'att_cross',
    questions: [
      { id: 'q_a', courseId: 'course_A', correctAnswer: 0 },
      { id: 'q_b', courseId: 'course_B', correctAnswer: 0 },
    ],
    selectedAnswers: { q_a: 0, q_b: 0 },
  });

  assert.equal(result.newPoints, 1);
  assert.deepEqual(result.newlyAwardedQuestionIds, ['q_a']);
});

test('ranks strictly by totalPoints descending with deterministic tie-breakers', () => {
  const ranked = rankCourseLeaderboardEntries([
    { studentId: 's3', studentName: 'Zara', totalPoints: 20, lastAwardedAt: '2026-12-05T10:00:00Z' },
    { studentId: 's1', studentName: 'Arif', totalPoints: 55, lastAwardedAt: '2026-12-04T10:00:00Z' },
    { studentId: 's2', studentName: 'Bina', totalPoints: 20, lastAwardedAt: '2026-12-02T10:00:00Z' },
  ]);

  assert.deepEqual(
    ranked.map((r) => ({ id: r.studentId, rank: r.rank, pts: r.totalPoints })),
    [
      { id: 's1', rank: 1, pts: 55 },
      { id: 's2', rank: 2, pts: 20 }, // earlier lastAwardedAt wins tie
      { id: 's3', rank: 3, pts: 20 },
    ]
  );
});

test('tryLockQuizAnswer accepts only the very first tap and rejects rapid or later changes', () => {
  const firstTap = tryLockQuizAnswer({
    currentAnswers: {},
    lockedQuestionIds: [],
    questionId: 'q_101',
    optionIndex: 2,
  });

  assert.equal(firstTap.accepted, true);
  assert.equal(firstTap.nextAnswers.q_101, 2);
  assert.deepEqual(firstTap.nextLockedQuestionIds, ['q_101']);
  assert.equal(isQuestionLocked('q_101', firstTap.nextAnswers, firstTap.nextLockedQuestionIds), true);

  // Rapid second tap tries to pick a different option -> rejected
  const secondTap = tryLockQuizAnswer({
    currentAnswers: firstTap.nextAnswers,
    lockedQuestionIds: firstTap.nextLockedQuestionIds,
    questionId: 'q_101',
    optionIndex: 0,
  });

  assert.equal(secondTap.accepted, false);
  assert.equal(secondTap.reason, 'already_locked');
  assert.equal(secondTap.nextAnswers.q_101, 2); // original selection preserved

  // Tapping the same option again does not deselect or mutate
  const sameTap = tryLockQuizAnswer({
    currentAnswers: firstTap.nextAnswers,
    lockedQuestionIds: firstTap.nextLockedQuestionIds,
    questionId: 'q_101',
    optionIndex: 2,
  });

  assert.equal(sameTap.accepted, false);
  assert.equal(sameTap.nextAnswers.q_101, 2);
});

test('tryLockQuizAnswer locks another question independently without unlocking previous ones', () => {
  const q1 = tryLockQuizAnswer({
    currentAnswers: {},
    lockedQuestionIds: [],
    questionId: 'q1',
    optionIndex: 1,
  });
  const q2 = tryLockQuizAnswer({
    currentAnswers: q1.nextAnswers,
    lockedQuestionIds: q1.nextLockedQuestionIds,
    questionId: 'q2',
    optionIndex: 3,
  });

  assert.equal(q2.accepted, true);
  assert.equal(q2.nextAnswers.q1, 1);
  assert.equal(q2.nextAnswers.q2, 3);
  assert.deepEqual(q2.nextLockedQuestionIds, ['q1', 'q2']);
});

test('buildActiveQuizPersistenceKey scopes sessions by user, mode, course, and scope', () => {
  const userA = buildActiveQuizPersistenceKey({
    userId: 'uid_alice',
    mode: 'exam',
    courseId: 'course_1',
    chapterId: 'chap_2',
  });
  const userB = buildActiveQuizPersistenceKey({
    userId: 'uid_bob',
    mode: 'exam',
    courseId: 'course_1',
    chapterId: 'chap_2',
  });
  assert.notEqual(userA, userB);
  assert.equal(formatCoursePointsLabel(55, 'en'), '55 pts');
  assert.equal(formatCoursePointsLabel(55, 'bn'), '55 পয়েন্ট');
});
