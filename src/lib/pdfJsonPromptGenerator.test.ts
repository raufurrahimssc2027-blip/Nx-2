import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNexoraMcqJsonExample,
  computeSubjectCatalogSignature,
  generatePdfToJsonPrompt,
  MANDATORY_PDF_TO_JSON_OUTPUT_RULES,
  REQUIRED_COMPLETE_SUBJECT_JSON_DIRECTIVE,
} from './pdfJsonPromptGenerator';
import { validateMcqQuestionCandidate } from './centralMcqValidation';
import type { McqChapter, McqSubject } from '../types';

function createMockSubject(id = 'sub_g_physics_1st_paper', name = 'Physics 1st Paper'): McqSubject {
  return {
    id,
    name,
    normalizedName: name.toLowerCase(),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function createMockChapters(subjectId: string, count: number): McqChapter[] {
  return Array.from({ length: count }, (_, i) => {
    const idx = i + 1;
    const name = `অধ্যায় ${idx}: পদার্থবিজ্ঞানের অধ্যায় #${idx}`;
    return {
      id: `chap_g_${subjectId}_ch_${idx}`,
      subjectId,
      name,
      normalizedName: `chapter ${idx}`,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
  });
}

test('injects real subject ID and ALL 55 chapters without truncation or sample capping', () => {
  const subject = createMockSubject('sub_g_chem_991', 'রসায়ন ১ম পত্র (Chemistry 1st)');
  const chapters = createMockChapters(subject.id, 55);

  const result = generatePdfToJsonPrompt({ subject, chapters });

  assert.equal(result.subjectId, subject.id);
  assert.equal(result.subjectName, subject.name);
  assert.equal(result.chapterCount, 55);
  assert.equal(result.chaptersIncluded.length, 55);
  assert.ok(result.prompt.includes(subject.id));
  assert.ok(result.prompt.includes(subject.name));

  for (const chap of chapters) {
    assert.ok(result.prompt.includes(chap.id), `Missing chapterId ${chap.id}`);
    assert.ok(result.prompt.includes(chap.name), `Missing chapterName ${chap.name}`);
  }
});

test('generated realistic JSON example parses cleanly and passes Central MCQ validator', () => {
  const subject = createMockSubject('sub_g_bio_hsc', 'Biology 2nd Paper');
  const chapters = createMockChapters(subject.id, 3);

  const exampleRaw = buildNexoraMcqJsonExample(subject, chapters);
  const parsed = JSON.parse(exampleRaw);

  assert.ok(Array.isArray(parsed.questions));
  assert.equal(parsed.questions.length, 2);

  for (const q of parsed.questions) {
    assert.equal(q.globalSubjectId, subject.id);
    assert.equal(q.subjectName, subject.name);
    assert.ok(chapters.some((c) => c.id === q.globalChapterId && c.name === q.chapterName));
    assert.ok(Array.isArray(q.options));
    assert.equal(q.options.length, 4);
    assert.equal(typeof q.correctAnswer, 'number');

    const validation = validateMcqQuestionCandidate(q, {
      minOptionsCount: 2,
      allowDefaultExplanation: true,
      rejectMetadataQuestions: false,
    });
    assert.equal(validation.valid, true, validation.reason);
  }
});

test('enforces ONE complete Subject-wise JSON file without batches or artificial limits', () => {
  const subject = createMockSubject();
  const chapters = createMockChapters(subject.id, 5);
  const result = generatePdfToJsonPrompt({
    subject,
    chapters,
    options: { strictExamFocus: 'admission_conceptual' },
  });

  const requiredHeaders = [
    '## 1. MANDATORY CORE INSTRUCTION',
    '## 2. SELECTED SUBJECT CONTEXT',
    '## 3. COMPLETE CHAPTER LIBRARY',
    '## 4. STRICT CHAPTER CLASSIFICATION RULE',
    '## 5. VERBATIM EXTRACTION & OCR CLEANUP RULES',
    '## 6. MATH, PHYSICS, CHEMISTRY & SCIENTIFIC NOTATION PRESERVATION',
    '## 7. INCOMPLETE OR UNREADABLE QUESTION HANDLING',
    '## 8. ANSWER VERIFICATION RULES',
    '## 9. EXPLANATION GENERATION RULES',
    '## 10. EXACT NEXORA JSON SCHEMA',
    '## 11. STRICT VALID JSON SYNTAX RULES',
    '## 12. PDF DUPLICATE DETECTION RULES',
    '## 13. METADATA EXTRACTION RULES',
    '## 14. VISUAL, DIAGRAM, TABLE & STEM PASSAGE (উদ্দীপক) HANDLING',
    '## 15. COMPLETE SINGLE-FILE OUTPUT & TRANSPARENCY POLICY',
    '## 16. REVIEW & EXCLUDED QUESTIONS REPORT',
  ];

  for (const header of requiredHeaders) {
    assert.ok(result.prompt.includes(header), `Prompt missing required section: ${header}`);
  }

  assert.ok(result.prompt.includes(REQUIRED_COMPLETE_SUBJECT_JSON_DIRECTIVE));
  assert.ok(result.prompt.includes(MANDATORY_PDF_TO_JSON_OUTPUT_RULES));
  assert.ok(result.prompt.includes('Do NOT split into multiple batches'));
  assert.ok(result.prompt.includes('do NOT split into separate chapter files'));
  assert.ok(result.characterCount > 5000);
  assert.ok(result.lineCount > 100);
});

test('catalog signature detects newly added or renamed chapters cleanly', () => {
  const subject = createMockSubject('sub_g_math', 'Higher Math');
  const initialChapters = createMockChapters(subject.id, 4);
  const sigBefore = computeSubjectCatalogSignature(subject, initialChapters);

  const withAddedChapter = [
    ...initialChapters,
    ...createMockChapters(subject.id, 5).slice(4),
  ];
  const sigAfter = computeSubjectCatalogSignature(subject, withAddedChapter);

  assert.notEqual(sigBefore, sigAfter);
});

test('handles empty chapter list safely without throwing and rejects invalid subject', () => {
  const subject = createMockSubject('sub_g_empty', 'ICT');
  const emptyPrompt = generatePdfToJsonPrompt({ subject, chapters: [] });
  assert.equal(emptyPrompt.chapterCount, 0);
  assert.ok(emptyPrompt.prompt.includes('NO CHAPTERS FOUND IN FIRESTORE'));

  assert.throws(() =>
    generatePdfToJsonPrompt({
      subject: { id: '', name: '', normalizedName: '', createdAt: '', updatedAt: '' },
      chapters: [],
    })
  );
});
