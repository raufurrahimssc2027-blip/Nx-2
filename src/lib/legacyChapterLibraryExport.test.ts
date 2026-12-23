import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Course, CourseCategory } from '../types';
import {
  LEGACY_EXPORT_VERSION,
  buildAndValidateLegacyLibraryExport,
  sanitizeForJsonExport,
} from './legacyChapterLibraryExport';

describe('Legacy Chapter Library full JSON export (Phase 01)', () => {
  it('1. exports honest empty arrays with zero fabricated records when source data is empty', () => {
    const bundle = buildAndValidateLegacyLibraryExport({
      projectId: 'nexora-2023',
      databaseId: '(default)',
      exportDate: '2026-12-17T22:10:00.000Z',
      exportedBy: 'eduvexeducation01@gmail.com',
      libraryCategories: [],
      librarySubjects: [],
      libraryChapters: [],
      appCategories: [],
      courses: [],
    });

    assert.equal(bundle.exportVersion, LEGACY_EXPORT_VERSION);
    assert.equal(bundle.isSplit, false);
    assert.equal(bundle.files.length, 1);
    assert.equal(bundle.validation.isValid, true);
    assert.equal(bundle.validation.errors.length, 0);
    assert.equal(bundle.summary.totalLibraryCategories, 0);
    assert.equal(bundle.summary.totalLibrarySubjects, 0);
    assert.equal(bundle.summary.totalLibraryChapters, 0);
    assert.equal(bundle.summary.totalLectures, 0);

    const parsed = JSON.parse(bundle.files[0].json);
    assert.deepEqual(parsed.legacyChapterLibrary.collections.chapterLibraryCategories, []);
    assert.deepEqual(parsed.courseContentBackup, []);
  });

  it('2. preserves raw Firestore fields, Timestamp values, orphans, category mappings, and course media URLs', () => {
    const fakeTimestamp = {
      toDate: () => new Date('2026-01-15T10:30:00.000Z'),
    };
    const appCategories: CourseCategory[] = [
      {
        id: 'ssc_27',
        name: 'SSC 27',
        nameEn: 'SSC 27',
        nameBn: 'এসএসসি ২৭',
        slug: 'ssc-27',
        hasDivisions: true,
        divisions: [{ id: 'div_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true }],
      },
    ];

    const courses: Course[] = [
      {
        id: 'crs_1',
        title: 'SSC 27 Physics',
        titleBn: 'এসএসসি ২৭ পদার্থবিজ্ঞান',
        shortDescription: '',
        shortDescriptionBn: '',
        description: '',
        descriptionBn: '',
        thumbnail: '',
        price: 0,
        currency: '৳',
        category: 'ssc_27',
        categoryId: 'ssc_27',
        categoryName: 'SSC 27',
        divisionId: 'div_sci',
        divisionName: 'Science',
        categoryLabelBn: 'এসএসসি ২৭',
        categoryLabelEn: 'SSC 27',
        status: 'published' as Course['status'],
        isFeatured: false,
        isPopular: false,
        isRecentlyAdded: false,
        instructor: { id: 'i1', name: 'Teacher', title: '', avatarUrl: '' },
        subjectsCount: 1,
        classesCount: 2,
        slidesCount: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        resources: [{ id: 'cr1', name: 'Routine', url: 'https://example.com/routine.pdf', icon: 'file', enabled: true, order: 1 }],
        subjects: [
          {
            id: 'sub_1',
            courseId: 'crs_1',
            title: 'Physics',
            titleBn: 'পদার্থবিজ্ঞান',
            iconName: 'BookOpen',
            order: 1,
            classesCount: 2,
            chapters: [
              {
                id: 'ch_1',
                subjectId: 'sub_1',
                title: 'Motion',
                titleBn: 'গতি',
                order: 2,
                chapterNumber: 2,
                libraryChapterId: 'lib_ch_2',
                lectures: [
                  {
                    id: 'lec_1',
                    courseId: 'crs_1',
                    subjectId: 'sub_1',
                    chapterId: 'ch_1',
                    title: 'Lecture 1',
                    titleBn: 'লেকচার ১',
                    description: '',
                    descriptionBn: '',
                    order: 1,
                    videoUrl: 'https://youtu.be/abc123',
                    sourceType: 'youtube',
                    sources: [{ id: 's1', name: 'Backup', type: 'youtube', url: 'https://youtu.be/def456' }],
                    pdfFiles: [{ id: 'p1', name: 'Sheet', url: 'https://example.com/sheet.pdf', icon: 'pdf', enabled: true, order: 1 }],
                    slide: { id: 'sl1', title: 'Slide 1', url: 'https://docs.google.com/presentation/d/123' },
                    resources: [{ id: 'r1', name: 'Note', url: 'https://example.com/note.pdf', icon: 'file', enabled: true, order: 1 }],
                  },
                ],
              },
            ],
            // Flat legacy class not inside any chapter must be rescued
            classes: [
              {
                id: 'lec_flat_only',
                courseId: 'crs_1',
                subjectId: 'sub_1',
                title: 'Legacy Intro',
                titleBn: 'Legacy Intro',
                description: '',
                descriptionBn: '',
                order: 0,
                videoUrl: 'https://youtu.be/legacy0',
                sourceType: 'youtube',
                sources: [],
              },
            ],
          },
        ],
      },
    ];

    const bundle = buildAndValidateLegacyLibraryExport({
      projectId: 'nexora-2023',
      databaseId: '(default)',
      exportDate: '2026-12-17T22:15:00.000Z',
      libraryCategories: [
        { id: 'lcat_1', name: 'SSC Science', normalizedName: 'ssc science', order: 1, createdAt: fakeTimestamp, customMeta: 'keep-me' },
      ],
      librarySubjects: [
        { id: 'lsub_1', categoryId: 'lcat_1', name: 'Physics', normalizedName: 'physics', order: 1 },
        { id: 'lsub_orphan', categoryId: 'missing_cat', name: 'Orphan Sub', normalizedName: 'orphan sub', order: 2 },
      ],
      libraryChapters: [
        { id: 'lib_ch_2', categoryId: 'lcat_1', subjectId: 'lsub_1', number: 2, name: 'Motion', normalizedName: 'motion' },
        { id: 'lib_ch_orphan', categoryId: 'lcat_1', subjectId: 'missing_sub', number: 9, name: 'Orphan Ch', normalizedName: 'orphan ch' },
      ],
      appCategories,
      courses,
      totalDocsRead: 5,
    });

    assert.equal(bundle.validation.isValid, true);
    assert.equal(bundle.summary.totalLibraryCategories, 1);
    assert.equal(bundle.summary.totalLibrarySubjects, 2);
    assert.equal(bundle.summary.totalLibraryChapters, 2);
    assert.equal(bundle.summary.totalOrphanSubjects, 1);
    assert.equal(bundle.summary.totalOrphanChapters, 1);
    assert.equal(bundle.summary.totalLibraryLectures, 0);
    assert.equal(bundle.summary.totalCourseLectures, 2);
    assert.equal(bundle.summary.totalLectures, 2);
    assert.equal(bundle.summary.linkedCourseChaptersCount, 1);
    assert.equal(bundle.summary.totalVideoUrls, 3);
    assert.equal(bundle.summary.totalPdfUrls, 1);
    assert.equal(bundle.summary.totalSlideUrls, 1);
    assert.equal(bundle.summary.totalStudyMaterials, 2);
    assert.ok(bundle.validation.warnings.some((w) => w.code === 'ORPHAN_SUBJECTS'));
    assert.ok(bundle.validation.warnings.some((w) => w.code === 'ORPHAN_CHAPTERS'));

    assert.equal(bundle.suggestedCategoryMappings[0].suggestedCategoryId, 'ssc_27');
    assert.equal(bundle.suggestedCategoryMappings[0].suggestedDivisionId, 'div_sci');
    assert.equal(bundle.suggestedCategoryMappings[0].matchType, 'level_division');

    const parsed = JSON.parse(bundle.files[0].json);
    assert.equal(parsed.legacyChapterLibrary.collections.chapterLibraryCategories[0].createdAt, '2026-01-15T10:30:00.000Z');
    assert.equal(parsed.legacyChapterLibrary.collections.chapterLibraryCategories[0].customMeta, 'keep-me');
    assert.equal(parsed.courseContentBackup[0].subjects[0].unassignedFlatClasses[0].id, 'lec_flat_only');
  });

  it('3. splits large exports into a manifest plus numbered independently valid JSON parts whose counts sum exactly', () => {
    const libraryChapters = Array.from({ length: 40 }, (_, i) => ({
      id: `ch_${i + 1}`,
      categoryId: 'cat_1',
      subjectId: 'sub_1',
      number: i + 1,
      name: `Chapter ${i + 1} with descriptive title to exceed the small test chunk size threshold`,
      normalizedName: `chapter ${i + 1}`,
    }));

    const bundle = buildAndValidateLegacyLibraryExport({
      projectId: 'nexora-2023',
      databaseId: '(default)',
      exportDate: '2026-12-17T22:20:00.000Z',
      libraryCategories: [{ id: 'cat_1', name: 'HSC Science', order: 1 }],
      librarySubjects: [{ id: 'sub_1', categoryId: 'cat_1', name: 'Physics', order: 1 }],
      libraryChapters,
      includeCourseContent: false,
      maxPartBytes: 3000,
    });

    assert.equal(bundle.isSplit, true);
    assert.equal(bundle.validation.isValid, true);
    assert.equal(bundle.files[0].kind, 'manifest');
    assert.ok(bundle.files.length >= 4);

    const manifest = JSON.parse(bundle.files[0].json);
    assert.equal(manifest.totalParts, bundle.files.length - 1);

    let collectedChapters = 0;
    for (let i = 1; i < bundle.files.length; i++) {
      const file = bundle.files[i];
      assert.equal(file.isValidJson, true);
      assert.equal(file.partNumber, i);
      const parsedPart = JSON.parse(file.json);
      assert.equal(parsedPart.partNumber, i);
      assert.equal(parsedPart.totalParts, manifest.totalParts);
      assert.equal(parsedPart.manifestFile, bundle.files[0].filename);
      collectedChapters += (parsedPart.collections?.chapterLibraryChapters || []).length;
      assert.equal(manifest.parts[i - 1].checksumFnv1a, file.checksumFnv1a);
    }
    assert.equal(collectedChapters, 40);
  });

  it('4. flags duplicate IDs and pagination truncation as validation errors and handles circular references safely', () => {
    const circ: Record<string, unknown> = { id: 'c1', name: 'Loop' };
    circ.self = circ;
    const cleaned = sanitizeForJsonExport(circ) as Record<string, unknown>;
    assert.equal(cleaned.self, '[Circular]');

    const bundle = buildAndValidateLegacyLibraryExport({
      projectId: 'nexora-2023',
      databaseId: '(default)',
      libraryCategories: [
        { id: 'dup_1', name: 'A' },
        { id: 'dup_1', name: 'B' },
      ],
      librarySubjects: [],
      libraryChapters: [],
      truncatedCollections: ['chapterLibraryChapters'],
    });

    assert.equal(bundle.validation.isValid, false);
    assert.ok(bundle.validation.errors.some((e) => e.code === 'DUPLICATE_ID'));
    assert.ok(bundle.validation.errors.some((e) => e.code === 'TRUNCATED_COLLECTION'));
  });
});
