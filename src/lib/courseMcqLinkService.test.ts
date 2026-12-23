import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeCentralMcqJsonForPreview,
  generateContentHash,
} from './centralMcqService';
import {
  inspectAllCourseChapterMappings,
  resolveGlobalMappingForCourseChapter,
} from './courseMcqLinkService';
import {
  filterQuizQuestionsByMetadata,
  mergeLegacyAndCentralQuizQuestions,
} from './quizService';
import type {
  CentralMcqQuestion,
  Course,
  CourseMcqLink,
  McqChapter,
  McqSubject,
  QuizQuestion,
} from '../types';

const PHYSICS_1: McqSubject = {
  id: 'sub_g_physics_1',
  name: 'Physics 1st Paper',
  normalizedName: 'physics 1st paper',
};

const CHEMISTRY_1: McqSubject = {
  id: 'sub_g_chemistry_1',
  name: 'Chemistry 1st Paper',
  normalizedName: 'chemistry 1st paper',
};

const PHYS_CH_VECTOR: McqChapter = {
  id: 'chap_g_phys1_vector',
  subjectId: PHYSICS_1.id,
  name: 'ভেক্টর',
  normalizedName: 'ভেক্টর',
};

const PHYS_CH_DYNAMICS: McqChapter = {
  id: 'chap_g_phys1_dynamics',
  subjectId: PHYSICS_1.id,
  name: 'গতিবিদ্যা',
  normalizedName: 'গতিবিদ্যা',
};

const CHEM_CH_QUALITATIVE: McqChapter = {
  id: 'chap_g_chem1_qual',
  subjectId: CHEMISTRY_1.id,
  name: 'গুণগত রসায়ন',
  normalizedName: 'গুণগত রসায়ন',
};

test('analyzeCentralMcqJsonForPreview accurately counts valid, duplicate, invalid, and unmapped items', async () => {
  const existingQHash = await generateContentHash('Already stored question?', ['A', 'B', 'C', 'D']);
  const existingHashes = new Set<string>([existingQHash]);

  const rawPayload = {
    questions: [
      // 1. Valid item with exact real IDs
      {
        globalSubjectId: PHYSICS_1.id,
        subjectName: PHYSICS_1.name,
        globalChapterId: PHYS_CH_VECTOR.id,
        chapterName: PHYS_CH_VECTOR.name,
        question: 'দুটি সমান মানের ভেক্টর কত কোণে ক্রিয়া করলে লব্ধির মান প্রত্যেকের সমান হবে?',
        options: ['60°', '90°', '120°', '180°'],
        correctAnswer: 2,
        explanation: 'R = 2P cos(θ/2) = P হলে θ = 120°।',
        board: 'Dhaka',
        year: '2024',
      },
      // 2. Duplicate vs existing DB hash
      {
        globalSubjectId: PHYSICS_1.id,
        subjectName: PHYSICS_1.name,
        globalChapterId: PHYS_CH_VECTOR.id,
        chapterName: PHYS_CH_VECTOR.name,
        question: 'Already stored question?',
        options: ['A', 'B', 'C', 'D'],
        correctAnswer: 0,
        explanation: 'Duplicate DB test',
      },
      // 3. Intra-file duplicate of Item #1
      {
        globalSubjectId: PHYSICS_1.id,
        subjectName: PHYSICS_1.name,
        globalChapterId: PHYS_CH_VECTOR.id,
        chapterName: PHYS_CH_VECTOR.name,
        question: 'দুটি সমান মানের ভেক্টর কত কোণে ক্রিয়া করলে লব্ধির মান প্রত্যেকের সমান হবে?',
        options: ['60°', '90°', '120°', '180°'],
        correctAnswer: 2,
        explanation: 'Duplicate inside file',
      },
      // 4. Invalid (missing options / bad answer index)
      {
        globalSubjectId: PHYSICS_1.id,
        subjectName: PHYSICS_1.name,
        globalChapterId: PHYS_CH_VECTOR.id,
        chapterName: PHYS_CH_VECTOR.name,
        question: 'Broken MCQ with single option',
        options: ['Only one option'],
        correctAnswer: 0,
        explanation: 'Broken',
      },
      // 5. Unmapped (cross-subject chapter mismatch)
      {
        globalSubjectId: PHYSICS_1.id,
        subjectName: PHYSICS_1.name,
        globalChapterId: CHEM_CH_QUALITATIVE.id,
        chapterName: CHEM_CH_QUALITATIVE.name,
        question: 'Valid stem mapped to a Chemistry chapter inside a Physics JSON?',
        options: ['Opt 1', 'Opt 2', 'Opt 3', 'Opt 4'],
        correctAnswer: 1,
        explanation: 'Should be flagged unmapped.',
      },
      // 6. Unmapped ("uncertain" chapterId marker)
      {
        globalSubjectId: PHYSICS_1.id,
        subjectName: PHYSICS_1.name,
        globalChapterId: 'uncertain',
        chapterName: '',
        question: 'Ambiguous topic question excluded cleanly from direct import?',
        options: ['A1', 'B1', 'C1', 'D1'],
        correctAnswer: 0,
        explanation: 'Uncertain mapping test.',
      },
    ],
  };

  const preview = await analyzeCentralMcqJsonForPreview({
    rawJsonData: rawPayload,
    subjects: [PHYSICS_1, CHEMISTRY_1],
    chapters: [PHYS_CH_VECTOR, PHYS_CH_DYNAMICS, CHEM_CH_QUALITATIVE],
    existingHashes,
  });

  assert.equal(preview.totalCount, 6);
  assert.equal(preview.validCount, 1);
  assert.equal(preview.duplicateCount, 2);
  assert.equal(preview.invalidCount, 1);
  assert.equal(preview.unmappedCount, 2);
  assert.equal(preview.issues.length, 5);
  assert.equal(preview.sampleQuestions[0].chapterId, PHYS_CH_VECTOR.id);
});

function makeMockCourse(
  id: string,
  title: string,
  subjects: Course['subjects']
): Course {
  return {
    id,
    title,
    titleBn: title,
    shortDescription: '',
    shortDescriptionBn: '',
    description: '',
    descriptionBn: '',
    thumbnail: '',
    price: 0,
    currency: 'BDT',
    category: 'hsc',
    categoryLabelBn: 'এইচএসসি',
    categoryLabelEn: 'HSC',
    status: 'available',
    isFeatured: false,
    isPopular: false,
    isRecentlyAdded: false,
    instructor: { id: 'inst_1', name: 'Nexora', avatarUrl: '', title: 'Instructor' } as Course['instructor'],
    subjectsCount: subjects.length,
    classesCount: 0,
    slidesCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    subjects,
  };
}

test('course chapters across multiple courses auto-link to same Global Chapter without copying and never attach wrong subject chapters', () => {
  const courseHsc25 = makeMockCourse('course_hsc_2025', 'HSC 2025 Batch', [
    {
      id: 'sub_local_phys_1',
      courseId: 'course_hsc_2025',
      title: 'Physics 1st Paper',
      order: 1,
      iconName: 'atom',
      classesCount: 0,
      classes: [],
      chapters: [
        { id: 'ch_hsc25_vec', subjectId: 'sub_local_phys_1', title: 'অধ্যায় ১: ভেক্টর', order: 1, lectures: [] },
        { id: 'ch_hsc25_unknown', subjectId: 'sub_local_phys_1', title: 'রহস্যময় নতুন অধ্যায়', order: 2, lectures: [] },
      ],
    },
    {
      id: 'sub_local_chem_1',
      courseId: 'course_hsc_2025',
      title: 'Chemistry 1st Paper',
      order: 2,
      iconName: 'flask',
      classesCount: 0,
      classes: [],
      chapters: [
        // Notice same chapter name as Physics Dynamics — must NEVER match Physics Dynamics across subjects!
        { id: 'ch_chem_mismatch', subjectId: 'sub_local_chem_1', title: 'গতিবিদ্যা', order: 1, lectures: [] },
      ],
    },
  ]);

  // Future course created later with no manual courseMcqLinks yet
  const courseHsc26 = makeMockCourse('course_hsc_2026', 'HSC 2026 Batch', [
    {
      id: 'sub_26_phys',
      courseId: 'course_hsc_2026',
      title: 'Physics 1st Paper',
      order: 1,
      iconName: 'atom',
      classesCount: 0,
      classes: [],
      chapters: [
        { id: 'ch_hsc26_vec', subjectId: 'sub_26_phys', title: 'ভেক্টর', order: 1, lectures: [] },
      ],
    },
  ]);

  const explicitLink: CourseMcqLink = {
    id: 'link_manual_unknown',
    courseId: 'course_hsc_2025',
    courseSubjectId: 'sub_local_phys_1',
    courseChapterId: 'ch_hsc25_unknown',
    globalSubjectId: PHYSICS_1.id,
    globalChapterId: PHYS_CH_DYNAMICS.id,
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  const inspection = inspectAllCourseChapterMappings({
    courses: [courseHsc25, courseHsc26],
    globalSubjects: [PHYSICS_1, CHEMISTRY_1],
    globalChapters: [PHYS_CH_VECTOR, PHYS_CH_DYNAMICS, CHEM_CH_QUALITATIVE],
    existingLinks: [explicitLink],
    centralQuestions: [
      {
        id: 'mcq_1',
        questionId: 'mcq_1',
        globalSubjectId: PHYSICS_1.id,
        globalChapterId: PHYS_CH_VECTOR.id,
        question: 'Q1',
        options: ['A', 'B', 'C', 'D'],
        correctAnswer: 0,
        explanation: 'Exp',
        contentHash: 'h1',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  });

  // ch_hsc25_vec & ch_hsc26_vec both share chap_g_phys1_vector cleanly!
  const row25Vec = inspection.rows.find((r) => r.courseChapterId === 'ch_hsc25_vec');
  const row26Vec = inspection.rows.find((r) => r.courseChapterId === 'ch_hsc26_vec');
  assert.equal(row25Vec?.status, 'linked');
  assert.equal(row25Vec?.globalChapterId, PHYS_CH_VECTOR.id);
  assert.equal(row25Vec?.centralMcqCount, 1);
  assert.equal(row26Vec?.status, 'linked');
  assert.equal(row26Vec?.globalChapterId, PHYS_CH_VECTOR.id);
  assert.equal(row26Vec?.centralMcqCount, 1);

  // Explicit link honored
  const rowManual = inspection.rows.find((r) => r.courseChapterId === 'ch_hsc25_unknown');
  assert.equal(rowManual?.status, 'linked');
  assert.equal(rowManual?.matchSource, 'existing_link');
  assert.equal(rowManual?.globalChapterId, PHYS_CH_DYNAMICS.id);

  // Chemistry chapter named "গতিবিদ্যা" must stay UNMAPPED rather than linking to Physics "গতিবিদ্যা"
  const rowChemMismatch = inspection.rows.find((r) => r.courseChapterId === 'ch_chem_mismatch');
  assert.equal(rowChemMismatch?.status, 'unmapped');

  // Verify two pendingAutoLinks created (one for HSC25 Vector, one for HSC26 Vector)
  assert.equal(inspection.autoLinkableCount, 2);

  // Verify direct ID matching works cleanly too
  const directIdMatch = resolveGlobalMappingForCourseChapter({
    course: courseHsc26,
    courseSubject: { id: 'any', title: 'Any' },
    courseChapter: { id: PHYS_CH_VECTOR.id, title: 'ভেক্টর' },
    globalSubjects: [PHYSICS_1],
    globalChapters: [PHYS_CH_VECTOR],
    existingLinks: [],
  });
  assert.equal(directIdMatch.status, 'linked');
  assert.equal(directIdMatch.matchSource, 'exact_id');
});

test('mergeLegacyAndCentralQuizQuestions deduplicates smoothly and filters by Board & Year', () => {
  const legacy: QuizQuestion[] = [
    {
      id: 'leg_1',
      questionId: 'leg_1',
      courseId: 'c1',
      subjectId: 's1',
      chapterId: 'ch1',
      question: 'নিউটনের গতির সূত্র কয়টি?',
      options: ['১টি', '২টি', '৩টি', '৪টি'],
      correctAnswer: 2,
      explanation: '৩টি সূত্র রয়েছে।',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const central: CentralMcqQuestion[] = [
    // Exact same question in Central Bank — must deduplicate!
    {
      id: 'cen_dup',
      questionId: 'cen_dup',
      globalSubjectId: PHYSICS_1.id,
      globalChapterId: PHYS_CH_VECTOR.id,
      question: 'নিউটনের গতির সূত্র কয়টি?',
      options: ['১টি', '২টি', '৩টি', '৪টি'],
      correctAnswer: 2,
      explanation: '৩টি সূত্র।',
      board: 'Dhaka',
      year: '2023',
      contentHash: 'hash_newton',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'cen_dhaka_2024',
      questionId: 'cen_dhaka_2024',
      globalSubjectId: PHYSICS_1.id,
      globalChapterId: PHYS_CH_VECTOR.id,
      question: 'ভেক্টর রাশির উদাহরণ কোনটি?',
      options: ['কাজ', 'শক্তি', 'বল', 'দ্রুতি'],
      correctAnswer: 2,
      explanation: 'বলের মান ও দিক উভয়ই আছে।',
      board: 'Dhaka',
      year: '2024',
      contentHash: 'hash_force',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'cen_raj_2023',
      questionId: 'cen_raj_2023',
      globalSubjectId: PHYSICS_1.id,
      globalChapterId: PHYS_CH_VECTOR.id,
      question: 'কৌণিক ভরবেগের একক কোনটি?',
      options: ['kg·m²/s', 'N·m', 'J·s⁻¹', 'kg/m'],
      correctAnswer: 0,
      explanation: 'L = mvr এর একক kg·m²/s।',
      board: 'Rajshahi',
      year: '2023',
      contentHash: 'hash_ang_mom',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const merged = mergeLegacyAndCentralQuizQuestions({
    legacyQuestions: legacy,
    centralQuestions: central,
    courseId: 'c1',
    subjectId: 's1',
    chapterId: 'ch1',
  });

  // 1 legacy + 2 non-duplicate central = 3 total
  assert.equal(merged.length, 3);
  assert.equal(merged[1].board, 'Dhaka');
  assert.equal(merged[1].courseId, 'c1');
  assert.equal(merged[1].chapterId, 'ch1');

  const dhakaOnly = filterQuizQuestionsByMetadata(merged, { boardFilter: 'Dhaka', yearFilter: 'all' });
  assert.equal(dhakaOnly.length, 1);
  assert.equal(dhakaOnly[0].id, 'cen_dhaka_2024');

  const year2023Only = filterQuizQuestionsByMetadata(merged, { boardFilter: 'all', yearFilter: '2023' });
  assert.equal(year2023Only.length, 1);
  assert.equal(year2023Only[0].id, 'cen_raj_2023');
});
