import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_CONVERTER_SUPPORTED_FORMATS,
  AI_QUESTION_CONVERTER_PROMPT,
  mapPreviewItemToQuizPayload,
  parseAndValidateQuestionJson,
  revalidatePreviewItems,
} from './aiQuestionConverter';
import {
  VERIFIED_BANGLADESH_SSC_SUBJECT_CODES,
  buildVerifiedSubjectCodesFallbackList,
  findMatchingSubjectCode,
} from './subjectCodeService';
import {
  MAX_OMR_QUESTIONS,
  canReshuffleExamSets,
  generateFourOmrQuestionSets,
  normalizeSafeOmrPdfUrl,
  validateOmrExamInput,
} from './omrExamService';
import type { OmrExam, QuizQuestion } from '../types';

describe('Phase 1 — AI Question Converter & Validation Engine', () => {
  it('defines copyable prompt preserving language, math, null missing answers, and supported formats', () => {
    assert.ok(AI_CONVERTER_SUPPORTED_FORMATS.includes('TXT'));
    assert.ok(AI_CONVERTER_SUPPORTED_FORMATS.includes('PDF'));
    assert.ok(AI_CONVERTER_SUPPORTED_FORMATS.includes('Scanned PDF'));
    assert.ok(AI_QUESTION_CONVERTER_PROMPT.includes('"correctAnswer": "A"'));
    assert.ok(AI_QUESTION_CONVERTER_PROMPT.includes('null'));
    assert.ok(AI_QUESTION_CONVERTER_PROMPT.includes('unreadableOrAmbiguous'));
  });

  it('parses markdown-fenced JSON, preserves null correctAnswer as missing-answer draft, and tracks unreadable notes', () => {
    const rawJson = `\`\`\`json
{
  "questions": [
    {
      "id": "Q001",
      "question": "নিউটনের দ্বিতীয় সূত্র কোনটি?",
      "options": {
        "A": "F = ma",
        "B": "E = mc^2",
        "C": "V = IR",
        "D": "P = VI"
      },
      "correctAnswer": "A",
      "explanation": "F = ma"
    },
    {
      "id": "Q002",
      "question": "পানির আপেক্ষিক তাপ কত?",
      "options": {
        "A": "4200 J/kgK",
        "B": "2100 J/kgK",
        "C": "1000 J/kgK",
        "D": "900 J/kgK"
      },
      "correctAnswer": null,
      "explanation": ""
    },
    {
      "id": "Q003",
      "question": "নিউটনের দ্বিতীয় সূত্র কোনটি?",
      "options": {
        "A": "F = ma",
        "B": "E = mc^2",
        "C": "V = IR",
        "D": "P = VI"
      },
      "correctAnswer": "A",
      "explanation": ""
    },
    {
      "id": "Q004",
      "question": "Invalid options question",
      "options": {
        "A": "Only one",
        "B": "",
        "C": "C",
        "D": "D"
      },
      "correctAnswer": "A",
      "explanation": ""
    }
  ],
  "unreadableOrAmbiguous": [
    { "id": "Q005", "reason": "Scanned page corner blurred" }
  ]
}
\`\`\``;

    const result = parseAndValidateQuestionJson(rawJson, []);

    assert.equal(result.summary.total, 4);
    assert.equal(result.summary.valid, 1);
    assert.equal(result.summary.missingAnswers, 1);
    assert.equal(result.summary.duplicate, 1);
    assert.equal(result.summary.invalid, 1);
    assert.equal(result.unreadableOrAmbiguous.length, 1);
    assert.equal(result.unreadableOrAmbiguous[0].reason, 'Scanned page corner blurred');

    // Missing answer row must stay null (not guessed as A) and map cleanly to inactive draft
    const missingRow = result.items[1];
    assert.equal(missingRow.correctAnswer, null);
    assert.equal(missingRow.status, 'missing_answer');

    const draftPayload = mapPreviewItemToQuizPayload(missingRow, {
      courseId: 'c1',
      subjectId: 's1',
      chapterId: 'ch1',
      lectureId: 'lec1',
      createdBy: 'admin@test.com',
    });
    assert.equal(draftPayload.correctAnswer, null);
    assert.equal(draftPayload.answerMissing, true);
    assert.equal(draftPayload.status, 'inactive');
    assert.equal(draftPayload.isActive, false);
    assert.equal(draftPayload.lectureId, 'lec1');

    // Simulate admin supplying missing answer inline -> revalidates cleanly to valid
    missingRow.correctAnswer = 'A';
    const revalidated = revalidatePreviewItems(result.items, []);
    assert.equal(revalidated.items.find((r) => r.externalId === 'Q002')?.status, 'valid');
  });
});

describe('Phase 1 — Verified Bangladesh SSC Subject Code Library', () => {
  it('contains verified NCTB/BISE SSC codes and matches EN/BN subject names', () => {
    const fallback = buildVerifiedSubjectCodesFallbackList();
    assert.ok(fallback.length >= 20);

    const physics = VERIFIED_BANGLADESH_SSC_SUBJECT_CODES.find((s) => s.subjectCode === '136');
    const chemistry = VERIFIED_BANGLADESH_SSC_SUBJECT_CODES.find((s) => s.subjectCode === '137');
    const biology = VERIFIED_BANGLADESH_SSC_SUBJECT_CODES.find((s) => s.subjectCode === '138');
    const higherMath = VERIFIED_BANGLADESH_SSC_SUBJECT_CODES.find((s) => s.subjectCode === '126');
    const ict = VERIFIED_BANGLADESH_SSC_SUBJECT_CODES.find((s) => s.subjectCode === '154');

    assert.equal(physics?.subjectName, 'Physics');
    assert.equal(chemistry?.subjectName, 'Chemistry');
    assert.equal(biology?.isOptional, true);
    assert.equal(higherMath?.isOptional, true);
    assert.equal(ict?.subjectCode, '154');

    assert.equal(findMatchingSubjectCode('পদার্থবিজ্ঞান ১ম/SSC', fallback)?.subjectCode, '136');
    assert.equal(findMatchingSubjectCode('Higher Math', fallback)?.subjectCode, '126');
    assert.equal(findMatchingSubjectCode('Mathematics', fallback)?.subjectCode, '109');
  });
});

describe('Phase 1 — OMR Exam 4-Set Generation & Immutability Lock', () => {
  const samplePool: QuizQuestion[] = [
    {
      id: 'q_1',
      questionId: 'q_1',
      externalQuestionId: 'Q001',
      courseId: 'c1',
      subjectId: 's1',
      chapterId: 'ch1',
      lectureId: 'lec1',
      question: 'Question 1',
      options: ['A1', 'B1', 'C1', 'D1'],
      correctAnswer: 0,
      explanation: '',
      status: 'active',
      createdAt: '2026-12-28T00:00:00.000Z',
    },
    {
      id: 'q_2',
      questionId: 'q_2',
      externalQuestionId: 'Q002',
      courseId: 'c1',
      subjectId: 's1',
      chapterId: 'ch1',
      lectureId: 'lec1',
      question: 'Question 2',
      options: ['A2', 'B2', 'C2', 'D2'],
      correctAnswer: 1,
      explanation: '',
      status: 'active',
      createdAt: '2026-12-28T00:00:00.000Z',
    },
    {
      id: 'q_3',
      questionId: 'q_3',
      externalQuestionId: 'Q003',
      courseId: 'c1',
      subjectId: 's1',
      chapterId: 'ch1',
      lectureId: 'lec2',
      question: 'Question 3',
      options: ['A3', 'B3', 'C3', 'D3'],
      correctAnswer: 2,
      explanation: '',
      status: 'active',
      createdAt: '2026-12-28T00:00:00.000Z',
    },
    {
      id: 'q_4',
      questionId: 'q_4',
      externalQuestionId: 'Q004',
      courseId: 'c1',
      subjectId: 's1',
      chapterId: 'ch1',
      lectureId: 'lec2',
      question: 'Question 4',
      options: ['A4', 'B4', 'C4', 'D4'],
      correctAnswer: 3,
      explanation: '',
      status: 'active',
      createdAt: '2026-12-28T00:00:00.000Z',
    },
  ];

  it('generates 4 shuffled sets with identical question pools and consistent persisted answerMaps', () => {
    const generated = generateFourOmrQuestionSets(samplePool);
    const expectedAnswerLetter: Record<string, string> = {
      q_1: 'A',
      q_2: 'B',
      q_3: 'C',
      q_4: 'D',
    };

    assert.deepEqual([...generated.questionIds].sort(), ['q_1', 'q_2', 'q_3', 'q_4']);

    for (const setCode of ['A', 'B', 'C', 'D'] as const) {
      const setObj = generated.questionSets[setCode];
      assert.equal(setObj.setCode, setCode);
      assert.deepEqual([...setObj.questionIds].sort(), ['q_1', 'q_2', 'q_3', 'q_4']);

      setObj.questionIds.forEach((qId, idx) => {
        const position = idx + 1;
        assert.equal(setObj.questionOrderMap[qId], position);
        const answerEntry = setObj.answerMap[String(position)];
        assert.equal(answerEntry.questionId, qId);
        assert.equal(answerEntry.correctAnswer, expectedAnswerLetter[qId]);
      });
    }
  });

  it('rejects null-answer draft questions from OMR exam set generation', () => {
    const draftQuestion: QuizQuestion = {
      ...samplePool[0],
      id: 'q_draft',
      correctAnswer: null,
      answerMissing: true,
      status: 'inactive',
    };

    assert.throws(() => generateFourOmrQuestionSets([draftQuestion]), /missing/i);
  });

  it('enforces lock state when exam is published, setsLocked, or hasStartedStudents', () => {
    assert.equal(
      canReshuffleExamSets({ status: 'draft', setsLocked: false, hasStartedStudents: false }),
      true
    );
    assert.equal(
      canReshuffleExamSets({ status: 'published', setsLocked: false, hasStartedStudents: false }),
      false
    );
    assert.equal(
      canReshuffleExamSets({ status: 'draft', setsLocked: true, hasStartedStudents: false }),
      false
    );
    assert.equal(
      canReshuffleExamSets({ status: 'draft', setsLocked: false, hasStartedStudents: true }),
      false
    );

    const invalidDateError = validateOmrExamInput({
      examName: 'Test Exam',
      courseId: 'c1',
      courseTitle: 'SSC 27',
      subjectId: 's1',
      subjectTitle: 'Physics',
      subjectCode: '136',
      chapterId: 'ch1',
      chapterTitle: 'Motion',
      lectureIds: ['lec1'],
      lectureTitles: ['Lecture 1'],
      selectedQuestions: samplePool,
      marksPerQuestion: 1,
      negativeMarking: 0.25,
      durationMinutes: 25,
      startDateTime: '2026-12-30T10:00:00.000Z',
      endDateTime: '2026-12-30T09:00:00.000Z',
      onlineExamEnabled: true,
      omrExamEnabled: true,
      status: 'draft',
      actorEmail: 'admin@test.com',
    });
    assert.ok(invalidDateError?.includes('End date/time'));

    const dummyExam: Pick<OmrExam, 'status' | 'setsLocked' | 'hasStartedStudents'> = {
      status: 'published',
      setsLocked: true,
      hasStartedStudents: false,
    };
    assert.equal(canReshuffleExamSets(dummyExam), false);
  });

  it('enforces MAX_OMR_QUESTIONS = 40 and validates safe omrPdfUrl values', () => {
    assert.equal(MAX_OMR_QUESTIONS, 40);

    const makeQuestions = (count: number): QuizQuestion[] =>
      Array.from({ length: count }, (_, i) => ({
        ...samplePool[0],
        id: `q_${i + 1}`,
        questionId: `q_${i + 1}`,
        question: `Question ${i + 1}`,
      }));

    // 40 questions succeed
    const fortySets = generateFourOmrQuestionSets(makeQuestions(40), () => 0.3);
    assert.equal(fortySets.questionIds.length, 40);
    assert.equal(fortySets.questionSets.A.questionIds.length, 40);

    // 41 questions rejected in both set generator and exam validator
    assert.throws(() => generateFourOmrQuestionSets(makeQuestions(41)), /Maximum 40/i);
    const overLimitErr = validateOmrExamInput({
      examName: '41 Q Exam',
      courseId: 'c1',
      courseTitle: 'SSC 27',
      subjectId: 's1',
      subjectTitle: 'Physics',
      subjectCode: '136',
      chapterId: 'ch1',
      chapterTitle: 'Motion',
      lectureIds: ['lec1'],
      lectureTitles: ['Lecture 1'],
      selectedQuestions: makeQuestions(41),
      marksPerQuestion: 1,
      negativeMarking: 0.25,
      durationMinutes: 40,
      startDateTime: '2026-12-30T10:00:00.000Z',
      endDateTime: '2026-12-30T11:00:00.000Z',
      onlineExamEnabled: true,
      omrExamEnabled: true,
      status: 'draft',
      actorEmail: 'admin@test.com',
    });
    assert.ok(overLimitErr?.includes('40'));

    // Safe URL validation
    assert.equal(
      normalizeSafeOmrPdfUrl('https://cdn.nexora.edu/omr/official.pdf'),
      'https://cdn.nexora.edu/omr/official.pdf'
    );
    assert.equal(normalizeSafeOmrPdfUrl('javascript:alert(1)'), null);
    assert.equal(normalizeSafeOmrPdfUrl('data:text/html,hi'), null);
    assert.equal(normalizeSafeOmrPdfUrl('   '), null);

    const badUrlErr = validateOmrExamInput({
      examName: 'Bad URL Exam',
      courseId: 'c1',
      courseTitle: 'SSC 27',
      subjectId: 's1',
      subjectTitle: 'Physics',
      subjectCode: '136',
      chapterId: 'ch1',
      chapterTitle: 'Motion',
      lectureIds: ['lec1'],
      lectureTitles: ['Lecture 1'],
      selectedQuestions: samplePool,
      marksPerQuestion: 1,
      negativeMarking: 0,
      durationMinutes: 15,
      startDateTime: '2026-12-30T10:00:00.000Z',
      endDateTime: '2026-12-30T11:00:00.000Z',
      onlineExamEnabled: true,
      omrExamEnabled: true,
      omrPdfUrl: 'javascript:alert(1)',
      status: 'draft',
      actorEmail: 'admin@test.com',
    });
    assert.ok(badUrlErr?.includes('URL'));
  });
});
