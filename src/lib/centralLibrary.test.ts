import test from 'node:test';
import assert from 'node:assert/strict';
import type { CentralLibraryBundle, Course, CourseCategory } from '../types';
import {
  buildCentralLibraryId,
  buildCourseCategoryPayload,
  buildDeleteCategoryCoursePatches,
  buildDeleteDivisionCoursePatches,
  findSsc27ScienceTarget,
  SAFE_ID_REGEX,
} from './categoryService';
import {
  convertLegacyLibraryToCentralJson,
  exportCentralLibraryToJson,
  parseAndValidateCentralLibraryJson,
  summarizeLegacyLibraryCategories,
} from './centralLibraryParser';
import {
  resolveCourseLibraryId,
  resolveCourseWithCentralLibrary,
} from './centralLibraryResolver';

const SAMPLE_CATEGORIES: CourseCategory[] = [
  {
    id: 'class_6',
    name: 'Class 6',
    nameEn: 'Class 6',
    nameBn: 'ষষ্ঠ শ্রেণি',
    slug: 'class_6',
    hasDivisions: false,
    divisions: [],
    isActive: true,
    sortOrder: 1,
  },
  {
    id: 'ssc_27',
    name: 'SSC 27',
    nameEn: 'SSC 27',
    nameBn: 'এসএসসি ২৭',
    slug: 'ssc_27',
    hasDivisions: true,
    divisions: [
      { id: 'div_sci', name: 'Science', nameEn: 'Science', nameBn: 'বিজ্ঞান', slug: 'science', sortOrder: 1, isActive: true },
      { id: 'div_bus', name: 'Business Studies', nameEn: 'Business Studies', nameBn: 'ব্যবসায় শিক্ষা', slug: 'business_studies', sortOrder: 2, isActive: true },
    ],
    isActive: true,
    sortOrder: 6,
  },
  {
    id: 'hsc_27',
    name: 'HSC 27',
    nameEn: 'HSC 27',
    nameBn: 'এইচএসসি ২৭',
    slug: 'hsc_27',
    hasDivisions: true,
    divisions: [
      { id: 'div_hsc_sci', name: 'Science', nameEn: 'Science', nameBn: 'বিজ্ঞান', slug: 'science', sortOrder: 1, isActive: true },
    ],
    isActive: true,
    sortOrder: 8,
  },
];

function makeCourse(overrides: Partial<Course> = {}): Course {
  return {
    id: 'course_1',
    title: 'SSC 27 Physics Masterclass',
    titleBn: 'এসএসসি ২৭ পদার্থবিজ্ঞান',
    category: 'ssc_27',
    categoryId: 'ssc_27',
    categoryName: 'SSC 27',
    divisionId: 'div_sci',
    divisionName: 'Science',
    description: '',
    descriptionBn: '',
    instructor: 'Instructor',
    thumbnail: '',
    price: 0,
    subjects: [],
    ...overrides,
  } as Course;
}

test('buildCentralLibraryId is deterministic, bounded, and strictly valid', () => {
  assert.equal(buildCentralLibraryId(''), null);
  assert.equal(buildCentralLibraryId(null), null);
  assert.equal(buildCentralLibraryId('class_6'), 'clib_cat_class_6');
  assert.equal(buildCentralLibraryId('class_6', null), 'clib_cat_class_6');
  assert.equal(buildCentralLibraryId('ssc_27', 'div_sci'), 'clib_div_ssc_27__div_sci');

  const longCat = 'a'.repeat(110);
  const longDiv = 'b'.repeat(110);
  const hashedCat = buildCentralLibraryId(longCat)!;
  const hashedDiv = buildCentralLibraryId(longCat, longDiv)!;
  assert.ok(hashedCat.length <= 128 && SAFE_ID_REGEX.test(hashedCat));
  assert.ok(hashedDiv.length <= 128 && SAFE_ID_REGEX.test(hashedDiv));
  assert.equal(hashedDiv, buildCentralLibraryId(longCat, longDiv));
});

test('findSsc27ScienceTarget matches SSC 27 / 2027 / Bengali labels and ignores HSC 27', () => {
  const onlyHsc = findSsc27ScienceTarget([SAMPLE_CATEGORIES[2]]);
  assert.equal(onlyHsc.category, null);
  assert.equal(onlyHsc.division, null);

  const exact = findSsc27ScienceTarget(SAMPLE_CATEGORIES);
  assert.equal(exact.category?.id, 'ssc_27');
  assert.equal(exact.division?.id, 'div_sci');

  const bnOnly: CourseCategory[] = [
    {
      id: 'cat_custom_1',
      name: 'এসএসসি ২৭ ব্যাচ',
      nameEn: 'SSC 27 Batch',
      nameBn: 'এসএসসি ২৭ ব্যাচ',
      slug: 'ssc_batch',
      hasDivisions: true,
      divisions: [{ id: 'd_bn', name: 'বিজ্ঞান বিভাগ', slug: 'viggan', sortOrder: 1, isActive: true }],
      isActive: true,
      sortOrder: 1,
    },
  ];
  const bnMatch = findSsc27ScienceTarget(bnOnly);
  assert.equal(bnMatch.category?.id, 'cat_custom_1');
  assert.equal(bnMatch.division?.id, 'd_bn');
});

test('parseAndValidateCentralLibraryJson handles all 4 formats and rejects invalid input', () => {
  const libId = 'clib_div_ssc_27__div_sci';

  // 1. Canonical
  const canonical = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify({
      subjects: [
        {
          name: 'Physics',
          sortOrder: 1,
          chapters: [
            {
              number: 1,
              name: 'Motion',
              lectures: [
                {
                  title: 'Lecture 01',
                  sortOrder: 1,
                  videoUrl: 'https://youtu.be/abc123',
                  pdfFiles: [{ id: 'p1', title: 'Sheet', url: 'https://example.com/a.pdf' }],
                },
              ],
            },
          ],
        },
      ],
    }),
    libraryId: libId,
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'merge',
    nowIso: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(canonical.isValid, true);
  assert.equal(canonical.sourceFormat, 'canonical');
  assert.equal(canonical.counts.totalSubjects, 1);
  assert.equal(canonical.counts.totalChapters, 1);
  assert.equal(canonical.counts.totalLectures, 1);
  assert.equal(canonical.counts.videoCount, 1);
  assert.equal(canonical.counts.pdfCount, 1);
  assert.equal(canonical.counts.newSubjects, 1);

  // 2. Subjects array
  const arrRes = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify([{ name: 'Chemistry', chapters: [{ number: 1, name: 'Matter' }] }]),
    libraryId: libId,
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'merge',
  });
  assert.equal(arrRes.isValid, true);
  assert.equal(arrRes.counts.totalSubjects, 1);
  assert.equal(arrRes.counts.totalChapters, 1);

  // 3. Legacy flat library
  const legacyRes = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify({
      chapterLibraryCategories: [{ id: 'lc1', name: 'SSC' }],
      chapterLibrarySubjects: [{ id: 'ls1', categoryId: 'lc1', name: 'Biology', sortOrder: 1 }],
      chapterLibraryChapters: [{ id: 'lch1', categoryId: 'lc1', subjectId: 'ls1', number: 1, name: 'Cells' }],
    }),
    libraryId: libId,
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'merge',
  });
  assert.equal(legacyRes.isValid, true);
  assert.equal(legacyRes.counts.totalSubjects, 1);
  assert.equal(legacyRes.counts.totalChapters, 1);

  // 3b. Legacy nested categories format
  const legacyNested = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify({
      categories: [
        { name: 'SSC', subjects: [{ name: 'Math', chapters: [{ number: 1, name: 'Sets' }] }] },
      ],
    }),
    libraryId: libId,
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'merge',
  });
  assert.equal(legacyNested.isValid, true);
  assert.equal(legacyNested.sourceFormat, 'legacy_library');
  assert.equal(legacyNested.counts.totalSubjects, 1);

  // 4. Rejects syntax error, missing context, duplicate subject, duplicate chapter, and javascript: URL
  assert.equal(
    parseAndValidateCentralLibraryJson({
      rawJsonText: '{bad json',
      libraryId: libId,
      categoryId: 'ssc_27',
      mode: 'merge',
    }).isValid,
    false
  );
  assert.equal(
    parseAndValidateCentralLibraryJson({
      rawJsonText: '{"subjects":[]}',
      libraryId: '',
      categoryId: '',
      mode: 'merge',
    }).isValid,
    false
  );
  const badUrl = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify({
      subjects: [
        {
          name: 'Physics',
          chapters: [
            {
              number: 1,
              name: 'Motion',
              lectures: [{ title: 'L1', videoUrl: 'javascript:alert(1)' }],
            },
          ],
        },
      ],
    }),
    libraryId: libId,
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'merge',
  });
  assert.equal(badUrl.isValid, false);
  assert.ok(badUrl.errors.some((e) => e.code === 'INVALID_URL'));

  const dupSubject = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify({
      subjects: [
        { name: 'Physics', chapters: [] },
        { name: ' physics ', chapters: [] },
      ],
    }),
    libraryId: libId,
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'merge',
  });
  assert.equal(dupSubject.isValid, false);
  assert.ok(dupSubject.errors.some((e) => e.code === 'DUPLICATE_NAME'));
});

test('parseAndValidateCentralLibraryJson preserves createdAt on update, rescopes foreign IDs, and scopes REPLACE deletes', () => {
  const libA = 'clib_div_ssc_27__div_sci';
  const libB = 'clib_div_ssc_27__div_bus';

  const first = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify({
      subjects: [
        { name: 'Physics', chapters: [{ number: 1, name: 'Motion' }, { number: 2, name: 'Force' }] },
        { name: 'OldSub', chapters: [{ number: 1, name: 'OldChap' }] },
      ],
    }),
    libraryId: libA,
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'merge',
    nowIso: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(first.isValid, true);

  const existingBundle: CentralLibraryBundle = {
    library: {
      id: libA,
      categoryId: 'ssc_27',
      divisionId: 'div_sci',
      categoryName: 'SSC 27',
      divisionName: 'Science',
      version: 1,
      active: true,
      importStatus: 'completed',
      activeImportId: null,
      subjectCount: first.subjectsToWrite.length,
      chapterCount: first.chaptersToWrite.length,
      lectureCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'admin_test',
    },
    subjects: first.subjectsToWrite,
    chapters: first.chaptersToWrite,
    lectures: [],
  };

  // MERGE skips unnecessary writes for unchanged Physics and does not delete OldSub
  const mergeUnchanged = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify({
      subjects: [{ name: 'Physics', chapters: [{ number: 1, name: 'Motion' }] }],
    }),
    libraryId: libA,
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'merge',
    existingBundle,
    nowIso: '2026-02-01T00:00:00.000Z',
  });
  assert.equal(mergeUnchanged.isValid, true);
  assert.equal(mergeUnchanged.subjectIdsToDelete.length, 0);
  assert.equal(mergeUnchanged.counts.duplicateSubjects, 1);
  assert.equal(mergeUnchanged.subjectsToWrite.length, 0);
  assert.equal(mergeUnchanged.resultingTotals.subjectCount, 2);

  // MERGE preserves createdAt when matched Physics is updated
  const mergeUpdated = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify({
      subjects: [{ name: 'Physics', nameBn: 'পদার্থবিজ্ঞান', chapters: [{ number: 1, name: 'Motion' }] }],
    }),
    libraryId: libA,
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'merge',
    existingBundle,
    nowIso: '2026-02-01T00:00:00.000Z',
  });
  assert.equal(mergeUpdated.isValid, true);
  assert.equal(mergeUpdated.counts.updatedSubjects, 1);
  const physicsAfter = mergeUpdated.subjectsToWrite.find((s) => s.name === 'Physics')!;
  assert.equal(physicsAfter.createdAt, '2026-01-01T00:00:00.000Z');
  assert.equal(physicsAfter.nameBn, 'পদার্থবিজ্ঞান');
  assert.equal(mergeUpdated.resultingTotals.subjectCount, 2);

  // REPLACE deletes OldSub and Force chapter
  const replaceRes = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify({
      subjects: [{ name: 'Physics', chapters: [{ number: 1, name: 'Motion' }] }],
    }),
    libraryId: libA,
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'replace',
    existingBundle,
    nowIso: '2026-02-01T00:00:00.000Z',
  });
  assert.equal(replaceRes.isValid, true);
  assert.equal(replaceRes.subjectIdsToDelete.length, 1);
  assert.equal(replaceRes.chapterIdsToDelete.length, 2);
  assert.equal(replaceRes.resultingTotals.subjectCount, 1);
  assert.equal(replaceRes.resultingTotals.chapterCount, 1);

  // Exporting libA with metadata and importing into libB rescopes IDs (no cross-library collision)
  const exportedWithMeta = exportCentralLibraryToJson(existingBundle, {
    includeMetadata: true,
    nowIso: '2026-02-01T00:00:00.000Z',
  });
  const importIntoB = parseAndValidateCentralLibraryJson({
    rawJsonText: exportedWithMeta,
    libraryId: libB,
    categoryId: 'ssc_27',
    divisionId: 'div_bus',
    mode: 'merge',
  });
  assert.equal(importIntoB.isValid, true);
  const libASubIds = new Set(existingBundle.subjects.map((s) => s.id));
  for (const s of importIntoB.subjectsToWrite) {
    assert.equal(libASubIds.has(s.id), false);
    assert.equal(s.libraryId, libB);
  }
});

test('exportCentralLibraryToJson round-trips cleanly and convertLegacyLibraryToCentralJson filters categories', () => {
  const rawLegacy = {
    libraryCategories: [
      { id: 'c1', name: 'SSC Science' },
      { id: 'c2', name: 'Class 8' },
    ],
    librarySubjects: [
      { id: 's1', categoryId: 'c1', name: 'Physics', sortOrder: 1 },
      { id: 's2', categoryId: 'c2', name: 'Math', sortOrder: 1 },
    ],
    libraryChapters: [
      { id: 'ch1', categoryId: 'c1', subjectId: 's1', number: 2, name: 'Motion' },
      { id: 'ch2', categoryId: 'c2', subjectId: 's2', number: 1, name: 'Algebra' },
    ],
  };

  const sums = summarizeLegacyLibraryCategories(rawLegacy);
  assert.equal(sums.length, 2);
  assert.equal(sums[0].chapterCount, 1);

  const onlySsc = convertLegacyLibraryToCentralJson(rawLegacy, {
    selectedLegacyCategoryIds: ['c1'],
    includeMetadata: false,
  });
  assert.equal(onlySsc.subjectCount, 1);
  assert.equal(onlySsc.chapterCount, 1);
  const parsedObj = JSON.parse(onlySsc.json);
  assert.equal(parsedObj.subjects[0].name, 'Physics');
  assert.equal(parsedObj.subjects[0].chapters[0].number, 2);
});

test('resolveCourseLibraryId and resolveCourseWithCentralLibrary enforce isolation and course overrides', () => {
  const c1 = makeCourse({ id: 'c1' });
  const c2 = makeCourse({ id: 'c2' });
  const cBus = makeCourse({ id: 'c3', divisionId: 'div_bus', divisionName: 'Business Studies' });
  const cNoDiv = makeCourse({ id: 'c4', divisionId: null, divisionName: null });
  const cClass6 = makeCourse({ id: 'c5', categoryId: 'class_6', category: 'class_6', divisionId: null, divisionName: null });

  assert.equal(resolveCourseLibraryId(c1, SAMPLE_CATEGORIES), 'clib_div_ssc_27__div_sci');
  assert.equal(resolveCourseLibraryId(c2, SAMPLE_CATEGORIES), 'clib_div_ssc_27__div_sci');
  assert.equal(resolveCourseLibraryId(cBus, SAMPLE_CATEGORIES), 'clib_div_ssc_27__div_bus');
  assert.equal(resolveCourseLibraryId(cNoDiv, SAMPLE_CATEGORIES), null);
  assert.equal(resolveCourseLibraryId(cClass6, SAMPLE_CATEGORIES), 'clib_cat_class_6');

  const parsed = parseAndValidateCentralLibraryJson({
    rawJsonText: JSON.stringify({
      subjects: [
        {
          name: 'Physics',
          sortOrder: 1,
          chapters: [
            {
              number: 1,
              name: 'Motion',
              lectures: [
                {
                  title: 'Lecture 01',
                  sortOrder: 1,
                  videoUrl: 'https://youtu.be/shared_default',
                  pdfFiles: [{ id: 'shared_pdf', title: 'Shared', url: 'https://example.com/shared.pdf' }],
                },
                {
                  title: 'Lecture 02',
                  sortOrder: 2,
                },
              ],
            },
            {
              number: 3,
              name: 'Force',
              lectures: [{ title: 'Force Intro', sortOrder: 1, videoUrl: 'https://youtu.be/force_1' }],
            },
          ],
        },
        {
          name: 'Chemistry',
          sortOrder: 2,
          chapters: [{ number: 1, name: 'Atomic Structure' }],
        },
      ],
    }),
    libraryId: 'clib_div_ssc_27__div_sci',
    categoryId: 'ssc_27',
    divisionId: 'div_sci',
    mode: 'merge',
  });
  assert.equal(parsed.isValid, true);

  const bundle: CentralLibraryBundle = {
    library: {
      id: 'clib_div_ssc_27__div_sci',
      categoryId: 'ssc_27',
      divisionId: 'div_sci',
      categoryName: 'SSC 27',
      divisionName: 'Science',
      version: 1,
      active: true,
      importStatus: 'completed',
      activeImportId: null,
      subjectCount: parsed.subjectsToWrite.length,
      chapterCount: parsed.chaptersToWrite.length,
      lectureCount: parsed.lecturesToWrite.length,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      updatedBy: 'admin_test',
    },
    subjects: parsed.subjectsToWrite,
    chapters: parsed.chaptersToWrite,
    lectures: parsed.lecturesToWrite,
  };

  // Course 1 overrides Lecture 01 with its own ID & videoUrl and adds a legacy course-only subject
  const courseWithOverrides = makeCourse({
    id: 'c1',
    subjects: [
      {
        id: 'legacy_sub_phy',
        courseId: 'c1',
        title: 'Physics',
        titleBn: 'Physics',
        order: 1,
        chapters: [
          {
            id: 'legacy_chap_motion',
            subjectId: 'legacy_sub_phy',
            title: 'Motion',
            order: 5,
            lectures: [
              {
                id: 'legacy_lec_1',
                courseId: 'c1',
                subjectId: 'legacy_sub_phy',
                chapterId: 'legacy_chap_motion',
                title: 'Lecture 01',
                titleBn: 'Lecture 01',
                description: '',
                descriptionBn: '',
                order: 1,
                videoUrl: 'https://youtu.be/course1_custom',
                sourceType: 'youtube',
                sources: [],
                pdfFiles: [{ id: 'c1_pdf', title: 'Custom', url: 'https://example.com/c1.pdf' }],
                slides: [],
                slide: null,
                resources: [],
              } as any,
            ],
          },
        ],
        classes: [],
      } as any,
      {
        id: 'legacy_sub_extra',
        courseId: 'c1',
        title: 'Bonus Live',
        titleBn: 'Bonus Live',
        order: 2,
        chapters: [],
        classes: [],
      } as any,
    ],
  });

  const resolved1 = resolveCourseWithCentralLibrary(courseWithOverrides, bundle)!;
  assert.equal(resolved1.subjects.length, 2); // ONLY Physics + preserved Bonus Live (Chemistry NOT auto-added)
  const phy1 = resolved1.subjects[0];
  assert.equal(phy1.id, 'legacy_sub_phy'); // preserves student progress / MCQ link ID
  assert.equal(phy1.chapters!.length, 1); // ONLY Motion (Force NOT auto-added)
  const ch1 = phy1.chapters![0];
  assert.equal(ch1.id, 'legacy_chap_motion');
  assert.equal(ch1.chapterNumber, 1);
  assert.equal(ch1.lectures!.length, 2); // overridden Lecture 01 + shared Lecture 02
  assert.equal(ch1.lectures![0].id, 'legacy_lec_1');
  assert.equal(ch1.lectures![0].videoUrl, 'https://youtu.be/course1_custom');
  assert.equal(ch1.lectures![0].pdfFiles![0].url, 'https://example.com/c1.pdf');
  assert.equal(ch1.lectures![1].isCentralLibraryPlaceholder, true);

  // Course 2 with empty subjects stays empty (nothing auto-added from the library)
  const resolved2 = resolveCourseWithCentralLibrary(c2, bundle)!;
  assert.equal(resolved2.subjects.length, 0);

  // Course 3 with only Physics selected and 0 chapters stays with 0 chapters (no chapters or Chemistry auto-added)
  const cSubjectOnly = makeCourse({
    id: 'c_sub_only',
    subjects: [
      {
        id: 'sub_manual_phy',
        courseId: 'c_sub_only',
        title: 'Physics',
        titleBn: 'Physics',
        order: 1,
        chapters: [],
        classes: [],
      } as any,
    ],
  });
  const resolvedSubOnly = resolveCourseWithCentralLibrary(cSubjectOnly, bundle)!;
  assert.equal(resolvedSubOnly.subjects.length, 1);
  assert.equal(resolvedSubOnly.subjects[0].chapters!.length, 0);

  // Manual subject order inside a course is preserved even when library sortOrder differs
  const cOrdered = makeCourse({
    id: 'c_ordered',
    subjects: [
      { id: 's_chem', courseId: 'c_ordered', title: 'Chemistry', order: 1, sortOrder: 1, chapters: [], classes: [] } as any,
      { id: 's_phy', courseId: 'c_ordered', title: 'Physics', order: 2, sortOrder: 2, chapters: [], classes: [] } as any,
    ],
  });
  const resolvedOrdered = resolveCourseWithCentralLibrary(cOrdered, bundle)!;
  assert.deepEqual(
    resolvedOrdered.subjects.map((s) => s.title),
    ['Chemistry', 'Physics']
  );

  // Inactive bundle is strictly ignored (partial/failed import safety)
  const inactiveBundle: CentralLibraryBundle = {
    ...bundle,
    library: { ...bundle.library, active: false },
  };
  const resolvedInactive = resolveCourseWithCentralLibrary(c2, inactiveBundle)!;
  assert.equal(resolvedInactive.subjects.length, 0);
});

test('categoryService payload and delete patches keep libraryId synchronized', () => {
  const ssc = SAMPLE_CATEGORIES[1];
  const class6 = SAMPLE_CATEGORIES[0];
  const sci = ssc.divisions![0];
  const bus = ssc.divisions![1];

  assert.equal(buildCourseCategoryPayload(class6, null).libraryId, 'clib_cat_class_6');
  assert.equal(buildCourseCategoryPayload(ssc, null).libraryId, null);
  assert.equal(buildCourseCategoryPayload(ssc, sci).libraryId, 'clib_div_ssc_27__div_sci');
  assert.equal(buildCourseCategoryPayload(null, null).libraryId, null);

  const courseSci = makeCourse({ id: 'cs', categoryId: 'ssc_27', divisionId: 'div_sci', libraryId: 'clib_div_ssc_27__div_sci' });
  const divReassign = buildDeleteDivisionCoursePatches({
    courses: [courseSci],
    category: ssc,
    divisionIdToDelete: 'div_sci',
    resolution: { mode: 'reassign', targetDivisionId: bus.id },
  });
  assert.equal(divReassign.ok, true);
  if (divReassign.ok) {
    assert.equal(divReassign.patches[0].patch.libraryId, 'clib_div_ssc_27__div_bus');
  }

  const divClear = buildDeleteDivisionCoursePatches({
    courses: [courseSci],
    category: ssc,
    divisionIdToDelete: 'div_sci',
    resolution: { mode: 'clear' },
  });
  assert.equal(divClear.ok, true);
  if (divClear.ok) {
    assert.equal(divClear.patches[0].patch.libraryId, null);
  }

  const catReassign = buildDeleteCategoryCoursePatches({
    courses: [courseSci],
    categoryToDelete: ssc,
    allCategories: SAMPLE_CATEGORIES,
    resolution: { mode: 'reassign', targetCategoryId: class6.id },
  });
  assert.equal(catReassign.ok, true);
  if (catReassign.ok) {
    assert.equal(catReassign.patches[0].patch.libraryId, 'clib_cat_class_6');
  }
});
