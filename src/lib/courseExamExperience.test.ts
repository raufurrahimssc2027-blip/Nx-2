import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSubjectColorIdentity } from './subjectColorIdentity';
import {
  buildDefaultChapterExamTitle,
  filterExamsByCategory,
  fromAttemptModeCode,
  getExamSchedulePhase,
  gradeExamAgainstSet,
  groupExamsBySubject,
  isLeaderboardUnlocked,
  rankExamLeaderboardEntries,
  resolveExamAttemptType,
  resolveSubmissionPolicy,
  toAttemptModeCode,
  toStudentExamSummary,
} from './examLogic';
import { generateFourOmrQuestionSets } from './omrExamService';
import {
  resolveCourseOfficialChannel,
  resolveCourseOfficialGroup,
} from './courseSectionsService';
import {
  OMR_CALIBRATION_STATUS,
  buildOmrReviewRows,
  getActiveOmrCalibration,
} from './omrScannerCalibration';
import type { Course, ExamLeaderboardEntry, OmrExam, QuizQuestion } from '../types';

function makeSampleQuestions(): QuizQuestion[] {
  return [
    {
      id: 'q1',
      questionId: 'q1',
      courseId: 'c1',
      subjectId: 'phy',
      chapterId: 'ch1',
      question: 'SI unit of force?',
      options: ['Newton', 'Joule', 'Watt', 'Pascal'],
      correctAnswer: 0,
      explanation: 'Force is measured in Newton (N).',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'q2',
      questionId: 'q2',
      courseId: 'c1',
      subjectId: 'phy',
      chapterId: 'ch1',
      question: 'Speed of light in vacuum?',
      options: ['3x10^6 m/s', '3x10^8 m/s', '3x10^5 m/s', '3x10^10 m/s'],
      correctAnswer: 1,
      explanation: 'c ≈ 3×10^8 m/s.',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'q3',
      questionId: 'q3',
      courseId: 'c1',
      subjectId: 'phy',
      chapterId: 'ch1',
      question: 'Value of g on Earth surface?',
      options: ['8.9', '10.8', '9.8', '6.67'],
      correctAnswer: 2,
      explanation: 'Standard gravity is 9.8 m/s².',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'q4',
      questionId: 'q4',
      courseId: 'c1',
      subjectId: 'phy',
      chapterId: 'ch1',
      question: 'SI unit of power?',
      options: ['Joule', 'Volt', 'Ohm', 'Watt'],
      correctAnswer: 3,
      explanation: 'Power is measured in Watt (W).',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];
}

describe('Subject Color Identity', () => {
  it('maps core SSC/HSC subjects to the requested color families', () => {
    assert.equal(resolveSubjectColorIdentity('Physics 1st Paper').key, 'physics');
    assert.equal(resolveSubjectColorIdentity('পদার্থবিজ্ঞান').key, 'physics');
    assert.equal(resolveSubjectColorIdentity('Chemistry').key, 'chemistry');
    assert.equal(resolveSubjectColorIdentity('রসায়ন').key, 'chemistry');
    assert.equal(resolveSubjectColorIdentity('General Math').key, 'math');
    assert.equal(resolveSubjectColorIdentity('Higher Math').key, 'higher-math');
    assert.equal(resolveSubjectColorIdentity('উচ্চতর গণিত').key, 'higher-math');
    assert.equal(resolveSubjectColorIdentity('Biology').key, 'biology');
    assert.equal(resolveSubjectColorIdentity('English 1st Paper').key, 'english');
    assert.equal(resolveSubjectColorIdentity('Bangla 1st Paper').key, 'bangla');
    assert.equal(resolveSubjectColorIdentity('ICT').key, 'ict');
  });

  it('respects explicit admin colorTheme override', () => {
    assert.equal(resolveSubjectColorIdentity('Custom Subject', 'emerald').key, 'emerald');
  });
});

describe('Course Sections legacy-safe resolution', () => {
  it('falls back to legacy telegramGroupLink/telegramChannelLink without overwriting', () => {
    const course = {
      id: 'c1',
      title: 'SSC 27 Science',
      titleBn: 'এসএসসি ২৭ বিজ্ঞান',
      telegramGroupLink: 'https://t.me/nexora_group',
      telegramChannelLink: 'https://t.me/nexora_channel',
    } as Course;
    assert.equal(resolveCourseOfficialGroup(course)?.url, 'https://t.me/nexora_group');
    assert.equal(resolveCourseOfficialChannel(course)?.url, 'https://t.me/nexora_channel');
  });
});

describe('Exam Schedule, Attempt Rules, Projection & Leaderboard Lock', () => {
  const baseExam = {
    startDateTime: '2026-12-28T10:00:00.000Z',
    endDateTime: '2026-12-28T12:00:00.000Z',
  };

  it('computes schedule phases accurately from authoritative server ms', () => {
    assert.equal(getExamSchedulePhase(baseExam, Date.parse('2026-12-28T09:59:59.000Z')), 'upcoming');
    assert.equal(getExamSchedulePhase(baseExam, Date.parse('2026-12-28T10:30:00.000Z')), 'live');
    assert.equal(getExamSchedulePhase(baseExam, Date.parse('2026-12-28T12:00:00.000Z')), 'ended');
  });

  it('locks leaderboard strictly until exam end time', () => {
    assert.equal(isLeaderboardUnlocked(baseExam, Date.parse('2026-12-28T11:59:59.000Z')), false);
    assert.equal(isLeaderboardUnlocked(baseExam, Date.parse('2026-12-28T12:00:00.000Z')), true);
  });

  it('enforces first live attempt = Official, repeat or post-deadline = Practice', () => {
    assert.equal(
      resolveExamAttemptType({
        exam: baseExam,
        nowMs: Date.parse('2026-12-28T10:15:00.000Z'),
        hasExistingOfficialSubmission: false,
      }),
      'official'
    );
    assert.equal(
      resolveExamAttemptType({
        exam: baseExam,
        nowMs: Date.parse('2026-12-28T10:45:00.000Z'),
        hasExistingOfficialSubmission: true,
      }),
      'practice'
    );
    assert.equal(
      resolveExamAttemptType({
        exam: baseExam,
        nowMs: Date.parse('2026-12-28T12:05:00.000Z'),
        hasExistingOfficialSubmission: false,
      }),
      'practice'
    );
  });

  it('strips answerMap from student projection before exam ends', () => {
    const questions = makeSampleQuestions();
    const { questionIds, questionSets } = generateFourOmrQuestionSets(questions, () => 0.42);
    const fullExam: OmrExam = {
      id: 'ex1',
      examName: 'Chapter 01 Exam',
      courseId: 'c1',
      courseTitle: 'SSC 27',
      subjectId: 'phy',
      subjectTitle: 'Physics',
      subjectCode: '136',
      chapterId: 'ch1',
      chapterTitle: 'Motion',
      lectureIds: ['l1'],
      lectureTitles: ['Lecture 1'],
      questionIds,
      totalQuestions: 4,
      marksPerQuestion: 1,
      negativeMarking: 0.25,
      totalMarks: 4,
      durationMinutes: 15,
      startDateTime: baseExam.startDateTime,
      endDateTime: baseExam.endDateTime,
      onlineExamEnabled: true,
      omrExamEnabled: true,
      status: 'published',
      setsLocked: true,
      hasStartedStudents: false,
      setsGeneratedAt: '2026-12-28T09:00:00.000Z',
      questionSets,
      createdAt: '2026-12-28T09:00:00.000Z',
      updatedAt: '2026-12-28T09:00:00.000Z',
      createdBy: 'admin@example.com',
    };

    const hidden = toStudentExamSummary(fullExam, { includeAnswerSets: false });
    assert.equal(hidden.questionSets, undefined);
    assert.equal(hidden.setLabels?.A, 'Set A (ক)');

    const revealed = toStudentExamSummary(fullExam, { includeAnswerSets: true });
    assert.ok(revealed.questionSets?.A.answerMap['1']);
  });
});

describe('4-Set OMR & Online Grading + Negative Marking', () => {
  it('grades both Online (by questionId) and Digital OMR (by position) accurately with negative marks', () => {
    const questions = makeSampleQuestions();
    const { questionSets } = generateFourOmrQuestionSets(questions, () => 0.25);
    const qById = Object.fromEntries(questions.map((q) => [q.id, q]));

    // Answer 2 correct, 1 wrong, 1 skipped on Set B by position
    const setB = questionSets.B;
    const posEntries = Object.values(setB.answerMap).sort((a, b) => a.position - b.position);
    const wrongLetter = posEntries[2].correctAnswer === 'A' ? 'B' : 'A';
    const omrAnswers: Record<string, string | null> = {
      [String(posEntries[0].position)]: posEntries[0].correctAnswer,
      [String(posEntries[1].position)]: posEntries[1].correctAnswer,
      [String(posEntries[2].position)]: wrongLetter,
      [String(posEntries[3].position)]: null,
    };

    const omrResult = gradeExamAgainstSet({
      questionSet: setB,
      marksPerQuestion: 1,
      negativeMarking: 0.25,
      selectedAnswers: omrAnswers,
      answerKeyMode: 'by_position',
      questionsById: qById,
      includeExplanations: true,
    });
    assert.equal(omrResult.correctCount, 2);
    assert.equal(omrResult.wrongCount, 1);
    assert.equal(omrResult.skippedCount, 1);
    assert.equal(omrResult.negativeDeduction, 0.25);
    assert.equal(omrResult.obtainedMarks, 1.75);
    assert.equal(omrResult.totalMarks, 4);

    // Same answers in Online mode keyed by questionId
    const onlineAnswers: Record<string, number | null> = {
      q1: 0, // correct
      q2: 1, // correct
      q3: 0, // wrong
      q4: null, // skipped
    };
    const onlineResult = gradeExamAgainstSet({
      questionSet: questionSets.A,
      marksPerQuestion: 1,
      negativeMarking: 0.25,
      selectedAnswers: onlineAnswers,
      answerKeyMode: 'by_question_id',
      questionsById: qById,
    });
    assert.equal(onlineResult.obtainedMarks, 1.75);
  });
});

describe('Subject Grouping, Default Title & Leaderboard Ranking', () => {
  it('formats default chapter exam titles with zero-padding', () => {
    assert.equal(buildDefaultChapterExamTitle(1), 'Chapter 01 Exam');
    assert.equal(buildDefaultChapterExamTitle(12), 'Chapter 12 Exam');
  });

  it('groups course exams by subject preserving course subject order', () => {
    const grouped = groupExamsBySubject(
      [
        { subjectId: 'chem', subjectTitle: 'Chemistry', startDateTime: '2026-01-02T00:00:00Z' },
        { subjectId: 'phy', subjectTitle: 'Physics', startDateTime: '2026-01-03T00:00:00Z' },
        { subjectId: 'phy', subjectTitle: 'Physics', startDateTime: '2026-01-01T00:00:00Z' },
      ],
      ['phy', 'chem']
    );
    assert.equal(grouped[0].subjectId, 'phy');
    assert.equal(grouped[0].exams.length, 2);
    assert.equal(grouped[1].subjectId, 'chem');
  });

  it('ranks leaderboard entries by marks desc, then fastest timeTakenSeconds asc', () => {
    const base: Omit<ExamLeaderboardEntry, 'studentUid' | 'obtainedMarks' | 'timeTakenSeconds'> = {
      studentName: 'Student',
      studentAccountNumber: 'NX-1',
      avatarUrl: '',
      examId: 'ex1',
      courseId: 'c1',
      totalMarks: 25,
      correctCount: 20,
      wrongCount: 0,
      skippedCount: 5,
      percentage: 80,
      submittedAt: '2026-12-28T10:30:00.000Z',
    };
    const ranked = rankExamLeaderboardEntries([
      { ...base, studentUid: 'slow', obtainedMarks: 20, timeTakenSeconds: 500 },
      { ...base, studentUid: 'top', obtainedMarks: 24, timeTakenSeconds: 600 },
      { ...base, studentUid: 'fast', obtainedMarks: 20, timeTakenSeconds: 300 },
    ]);
    assert.deepEqual(
      ranked.map((r) => [r.studentUid, r.rank]),
      [
        ['top', 1],
        ['fast', 2],
        ['slow', 3],
      ]
    );
  });
});

describe('Shared OMR / ONLINE Attempt Policy & Exam Category Filters', () => {
  const liveWindow = {
    startDateTime: '2026-12-28T10:00:00.000Z',
    endDateTime: '2026-12-28T12:00:00.000Z',
  };

  it('maps submission modes bidirectionally to canonical OMR / ONLINE codes', () => {
    assert.equal(toAttemptModeCode('omr_digital'), 'OMR');
    assert.equal(toAttemptModeCode('OMR'), 'OMR');
    assert.equal(toAttemptModeCode('online'), 'ONLINE');
    assert.equal(toAttemptModeCode('ONLINE'), 'ONLINE');
    assert.equal(fromAttemptModeCode('OMR'), 'omr_digital');
    assert.equal(fromAttemptModeCode('ONLINE'), 'online');
  });

  it('filters exams accurately into all, upcoming, live, and completed tabs', () => {
    const exams = [
      { id: 'u', startDateTime: '2026-12-28T14:00:00.000Z', endDateTime: '2026-12-28T15:00:00.000Z' },
      { id: 'l', startDateTime: '2026-12-28T10:00:00.000Z', endDateTime: '2026-12-28T12:00:00.000Z' },
      { id: 'c', startDateTime: '2026-12-28T07:00:00.000Z', endDateTime: '2026-12-28T08:00:00.000Z' },
    ];
    const now = Date.parse('2026-12-28T11:00:00.000Z');
    assert.deepEqual(filterExamsByCategory(exams, 'all', now).map((e) => e.id), ['u', 'l', 'c']);
    assert.deepEqual(filterExamsByCategory(exams, 'upcoming', now).map((e) => e.id), ['u']);
    assert.deepEqual(filterExamsByCategory(exams, 'live', now).map((e) => e.id), ['l']);
    assert.deepEqual(filterExamsByCategory(exams, 'completed', now).map((e) => e.id), ['c']);
  });

  it('prevents cross-mode second official attempts and marks late OMR as non-ranked practice', () => {
    const duringLive = Date.parse('2026-12-28T10:30:00.000Z');
    const afterEnd = Date.parse('2026-12-28T12:15:00.000Z');

    // First live OMR -> Official & leaderboard eligible
    assert.deepEqual(
      resolveSubmissionPolicy({
        exam: liveWindow,
        mode: 'omr_digital',
        nowMs: duringLive,
        hasExistingOfficialSubmission: false,
      }),
      {
        attemptType: 'official',
        attemptMode: 'OMR',
        isLateSubmission: false,
        leaderboardEligible: true,
      }
    );

    // Switching to ONLINE after OMR official -> strictly Practice, not leaderboard eligible
    assert.deepEqual(
      resolveSubmissionPolicy({
        exam: liveWindow,
        mode: 'online',
        nowMs: duringLive,
        hasExistingOfficialSubmission: true,
      }),
      {
        attemptType: 'practice',
        attemptMode: 'ONLINE',
        isLateSubmission: false,
        leaderboardEligible: false,
      }
    );

    // Switching to OMR after ONLINE official -> strictly Practice, not leaderboard eligible
    assert.deepEqual(
      resolveSubmissionPolicy({
        exam: liveWindow,
        mode: 'omr_digital',
        nowMs: afterEnd,
        hasExistingOfficialSubmission: true,
      }),
      {
        attemptType: 'practice',
        attemptMode: 'OMR',
        isLateSubmission: true,
        leaderboardEligible: false,
      }
    );

    // First-ever OMR submitted AFTER deadline -> Practice/Late, excluded from leaderboard
    assert.deepEqual(
      resolveSubmissionPolicy({
        exam: liveWindow,
        mode: 'omr_digital',
        nowMs: afterEnd,
        hasExistingOfficialSubmission: false,
      }),
      {
        attemptType: 'practice',
        attemptMode: 'OMR',
        isLateSubmission: true,
        leaderboardEligible: false,
      }
    );
  });
});

describe('Phase 2 — OMR 10/20/30/40 Unused Row Exclusion, PDF Projection & Calibration Honesty', () => {
  it('ignores unused OMR rows beyond active exam question count for 10, 20, 30, and 40 question exams', () => {
    for (const count of [10, 20, 30, 40]) {
      const qs: QuizQuestion[] = Array.from({ length: count }, (_, idx) => ({
        id: `q${idx + 1}`,
        questionId: `q${idx + 1}`,
        courseId: 'c1',
        subjectId: 'phy',
        chapterId: 'ch1',
        question: `Q ${idx + 1}`,
        options: ['A', 'B', 'C', 'D'],
        correctAnswer: 0,
        explanation: '',
        createdAt: '2026-01-01T00:00:00.000Z',
      }));
      const { questionSets } = generateFourOmrQuestionSets(qs, () => 0.15);
      const answers: Record<string, string | null> = {};
      for (let i = 1; i <= 40; i++) {
        // Fill all 40 rows even when exam has fewer questions
        answers[String(i)] = i <= count ? 'A' : 'B';
      }

      const graded = gradeExamAgainstSet({
        questionSet: questionSets.A,
        marksPerQuestion: 1,
        negativeMarking: 0.25,
        selectedAnswers: answers,
        answerKeyMode: 'by_position',
      });
      assert.equal(graded.totalQuestions, count);
      assert.equal(graded.correctCount, count);
      assert.equal(graded.wrongCount, 0);
      assert.equal(graded.skippedCount, 0);
      assert.equal(graded.obtainedMarks, count);

      const reviewRows = buildOmrReviewRows({
        totalQuestions: count,
        selectedAnswers: answers,
      });
      assert.equal(reviewRows.length, count);
    }
  });

  it('projects omrPdfUrl safely and exposes calibrated original Nexora OMR template', () => {
    const qs = makeSampleQuestions();
    const { questionIds, questionSets } = generateFourOmrQuestionSets(qs, () => 0.5);
    const examWithPdf: OmrExam = {
      id: 'ex_pdf',
      examName: 'PDF Exam',
      courseId: 'c1',
      courseTitle: 'SSC 27',
      subjectId: 'phy',
      subjectTitle: 'Physics',
      subjectCode: '136',
      chapterId: 'ch1',
      chapterTitle: 'Motion',
      lectureIds: ['l1'],
      lectureTitles: ['Lecture 1'],
      questionIds,
      totalQuestions: 4,
      marksPerQuestion: 1,
      negativeMarking: 0.25,
      totalMarks: 4,
      durationMinutes: 15,
      startDateTime: '2026-12-28T10:00:00.000Z',
      endDateTime: '2026-12-28T12:00:00.000Z',
      onlineExamEnabled: true,
      omrExamEnabled: true,
      omrPdfUrl: 'https://cdn.nexora.edu/omr.pdf',
      status: 'published',
      setsLocked: true,
      hasStartedStudents: false,
      setsGeneratedAt: '2026-12-28T09:00:00.000Z',
      questionSets,
      createdAt: '2026-12-28T09:00:00.000Z',
      updatedAt: '2026-12-28T09:00:00.000Z',
      createdBy: 'admin@test.com',
    };
    const summary = toStudentExamSummary(examWithPdf, { includeAnswerSets: false });
    assert.equal(summary.omrPdfUrl, 'https://cdn.nexora.edu/omr.pdf');
    assert.equal(summary.questionSets, undefined);

    assert.equal(OMR_CALIBRATION_STATUS, 'calibrated');
    assert.equal(getActiveOmrCalibration()?.templateId, 'nexora_ssc_omr_40_v1');
  });
});


