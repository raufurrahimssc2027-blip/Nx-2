import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Chapter, ClassItem, Course, CourseCategory, Subject } from '../types';
import {
  alignSubjectChaptersWithLibrary,
  buildAllCoursesChapterAlignmentPlan,
  buildCoursesChaptersFingerprint,
  formatChapterSerialLabel,
  getChapterSerialNumber,
  hasUnalignedOrUnlinkedChapters,
  normalizeChapterMatchKey,
  normalizeChapterSerial,
  parseLeadingChapterNumber,
  sortChaptersByOrder,
  sortDraftCourseChapters,
  stripChapterNumberPrefix,
  type ChapterLibrarySnapshotLike,
} from './chapterOrderUtils';
import {
  buildMergedCourseFromSmartPlan,
  type ChapterPlanState,
} from './smartCourseUploadPlanner';

function makeChapter(id: string, title: string, overrides: Partial<Chapter> = {}): Chapter {
  return {
    id,
    subjectId: 'sub_phy',
    title,
    titleBn: title,
    order: 0,
    classesCount: 0,
    lectures: [],
    classes: [],
    ...overrides,
  } as Chapter;
}

function makeLecture(id: string, title: string, chapterId: string): ClassItem {
  return {
    id,
    courseId: 'crs_1',
    subjectId: 'sub_phy',
    chapterId,
    title,
    titleBn: title,
    order: 1,
    videoUrl: 'https://youtu.be/example123',
    sourceType: 'youtube',
    sources: [],
    isCompleted: false,
  } as ClassItem;
}

function makeCourse(subjects: Subject[], overrides: Partial<Course> = {}): Course {
  return {
    id: 'crs_1',
    title: 'Physics Full Course',
    titleBn: 'পদার্থবিজ্ঞান কোর্স',
    category: 'ssc_27',
    subjects,
    price: 0,
    currency: '৳',
    status: 'published',
    ...overrides,
  } as Course;
}

describe('Chapter Library serial alignment & ordering (chapterOrderUtils)', () => {
  it('1. normalizes valid chapter serials and rejects zero/negative/non-finite values', () => {
    assert.equal(normalizeChapterSerial(1), 1);
    assert.equal(normalizeChapterSerial(5.9), 5);
    assert.equal(normalizeChapterSerial(15000), 9999);
    assert.equal(normalizeChapterSerial(0), null);
    assert.equal(normalizeChapterSerial(-3), null);
    assert.equal(normalizeChapterSerial(Number.NaN), null);
    assert.equal(normalizeChapterSerial(undefined), null);
    assert.equal(normalizeChapterSerial('2'), null);
  });

  it('2. parses leading English and Bengali chapter numbers from titles', () => {
    assert.equal(parseLeadingChapterNumber('Chapter 5: Pressure'), 5);
    assert.equal(parseLeadingChapterNumber('Ch 02 - Motion'), 2);
    assert.equal(parseLeadingChapterNumber('chap. 12 Electricity'), 12);
    assert.equal(parseLeadingChapterNumber('অধ্যায় ৫: পদার্থের অবস্থা'), 5);
    assert.equal(parseLeadingChapterNumber('অধ্যায় ০৩ - বল'), 3);
    assert.equal(parseLeadingChapterNumber('অধ্যায় ১২: বিদ্যুতের চৌম্বক ক্রিয়া'), 12);
    assert.equal(parseLeadingChapterNumber('Motion & Force'), null);
    assert.equal(parseLeadingChapterNumber('Chapter 0: Intro'), null);
    assert.equal(parseLeadingChapterNumber(''), null);
  });

  it('3. resolves canonical serial: chapterNumber -> title prefix -> order -> fallbackIndex + 1', () => {
    assert.equal(
      getChapterSerialNumber({ chapterNumber: 5, order: 1, title: 'Chapter 2: Motion', titleBn: 'অধ্যায় ২' }, 0),
      5
    );
    assert.equal(
      getChapterSerialNumber({ order: 1, title: 'State of Matter', titleBn: 'অধ্যায় ৫: পদার্থের অবস্থা' }, 0),
      5
    );
    assert.equal(
      getChapterSerialNumber({ order: 1, title: 'Chapter 4: Work', titleBn: 'কাজ, ক্ষমতা ও শক্তি' }, 0),
      4
    );
    assert.equal(
      getChapterSerialNumber({ order: 7, title: 'Waves', titleBn: 'তরঙ্গ' }, 0),
      7
    );
    assert.equal(
      getChapterSerialNumber({ order: 0, title: 'Intro', titleBn: 'পরিচিতি' }, 2),
      3
    );
  });

  it('4. sorts chapters added out of order (5 -> 2 -> 1), breaks ties toward explicit serial, and keeps unordered tail stable', () => {
    const ch5 = makeChapter('c5', 'Pressure', { chapterNumber: 5, order: 5 });
    const legacy1 = makeChapter('c_leg', 'Bonus Revision', { order: 1 });
    const ch2 = makeChapter('c2', 'Motion', { chapterNumber: 2, order: 2 });
    const ch1 = makeChapter('c1', 'Physical Quantities', { chapterNumber: 1, order: 1 });
    const unnumA = makeChapter('c_ua', 'Extra A', { order: 0 });
    const unnumB = makeChapter('c_ub', 'Extra B', { order: 0 });

    const input = [unnumA, ch5, legacy1, ch2, ch1, unnumB];
    const sorted = sortChaptersByOrder(input);

    // Input must not be mutated
    assert.equal(input[0].id, 'c_ua');
    assert.deepEqual(
      sorted.map((c) => c.id),
      ['c1', 'c_leg', 'c2', 'c5', 'c_ua', 'c_ub']
    );
  });

  it('5. sorts queued draft chapters ascending by library number while keeping unnumbered drafts afterward', () => {
    const drafts = [
      { id: 'd_man1', title: 'Special Suggestion' },
      { id: 'd5', title: 'Pressure', chapterNumber: 5 },
      { id: 'd2', title: 'Motion', chapterNumber: 2 },
      { id: 'd_man2', title: 'Model Test' },
      { id: 'd1', title: 'Chapter 1: Units' },
    ];
    assert.deepEqual(
      sortDraftCourseChapters(drafts).map((d) => d.id),
      ['d1', 'd2', 'd5', 'd_man1', 'd_man2']
    );
  });

  it('6. formats Learn & Quiz card chapter serial badges in Bengali and English', () => {
    assert.equal(formatChapterSerialLabel(2, 'bn'), 'অধ্যায় 02');
    assert.equal(formatChapterSerialLabel(5, 'en'), 'Chapter 05');
    assert.equal(formatChapterSerialLabel(12, 'bn'), 'অধ্যায় 12');
    assert.equal(formatChapterSerialLabel(12, 'en'), 'Chapter 12');
  });

  it('7. aligns legacy saved chapters against scoped Chapter Library without losing IDs or lectures', () => {
    const existingLec = makeLecture('lec_keep', 'Lecture 1', 'c_old_5');
    const saved = [
      makeChapter('c_old_5', 'পদার্থের অবস্থা ও চাপ', {
        order: 1,
        lectures: [existingLec],
        classes: [existingLec],
        classesCount: 1,
      }),
      makeChapter('c_manual', 'Extra Orientation', { order: 99 }),
      makeChapter('c_old_2', 'গতি', { order: 2, libraryChapterId: 'lib_2' }),
    ];

    const library = [
      { id: 'lib_1', number: 1, name: 'ভৌত রাশি ও পরিমাপ' },
      { id: 'lib_2', number: 2, name: 'গতি' },
      { id: 'lib_5', number: 5, name: 'পদার্থের অবস্থা ও চাপ' },
    ];

    const firstPass = alignSubjectChaptersWithLibrary(saved, library);
    assert.equal(firstPass.updatedCount, 2);
    assert.deepEqual(
      firstPass.chapters.map((c) => ({
        id: c.id,
        chapterNumber: c.chapterNumber,
        order: c.order,
        libraryChapterId: c.libraryChapterId,
      })),
      [
        { id: 'c_old_2', chapterNumber: 2, order: 2, libraryChapterId: 'lib_2' },
        { id: 'c_old_5', chapterNumber: 5, order: 5, libraryChapterId: 'lib_5' },
        { id: 'c_manual', chapterNumber: undefined, order: 99, libraryChapterId: undefined },
      ]
    );
    assert.equal(firstPass.chapters[1].lectures?.[0]?.id, 'lec_keep');

    // Second pass is a strict no-op
    const secondPass = alignSubjectChaptersWithLibrary(firstPass.chapters, library);
    assert.equal(secondPass.updatedCount, 0);
  });

  it('8. Smart Upload merge preserves Chapter Library serial order across saves and backfills legacy chapters', () => {
    const legacyLec = makeLecture('lec_existing', 'Existing Pressure Lec', 'chap_legacy_5');
    const initialSubject: Subject = {
      id: 'sub_phy',
      courseId: 'crs_1',
      title: 'Physics',
      titleBn: 'Physics',
      order: 1,
      chaptersCount: 1,
      classesCount: 1,
      chapters: [
        makeChapter('chap_legacy_5', 'Pressure', {
          order: 1, // saved previously without chapterNumber
          lectures: [legacyLec],
          classes: [legacyLec],
          classesCount: 1,
        }),
      ],
      classes: [legacyLec],
    } as Subject;

    const plansPass1: ChapterPlanState[] = [
      {
        id: 'p5',
        libraryChapterId: 'lib_5',
        chapterNumber: 5,
        chapterName: 'Pressure',
        lectures: [],
      },
      {
        id: 'p2',
        libraryChapterId: 'lib_2',
        chapterNumber: 2,
        chapterName: 'Motion',
        lectures: [
          {
            id: 'ld2',
            mode: 'new',
            lectureType: 'regular',
            lectureNumber: 1,
            title: 'Motion Lec 1',
            status: 'ready',
          },
        ],
      },
      {
        id: 'p1',
        libraryChapterId: 'lib_1',
        chapterNumber: 1,
        chapterName: 'Physical Quantities',
        lectures: [
          {
            id: 'ld1',
            mode: 'new',
            lectureType: 'regular',
            lectureNumber: 1,
            title: 'Units Lec 1',
            status: 'ready',
          },
        ],
      },
    ];

    const merged1 = buildMergedCourseFromSmartPlan({
      course: makeCourse([initialSubject]),
      subjectId: 'sub_phy',
      subjectName: 'Physics',
      chapterPlans: plansPass1,
      attachments: [],
      nowIso: '2026-12-17T00:00:00.000Z',
    });

    const sub1 = merged1.updatedCourse.subjects[0];
    assert.deepEqual(
      sub1.chapters.map((c) => ({
        title: c.title,
        chapterNumber: c.chapterNumber,
        order: c.order,
        libraryChapterId: c.libraryChapterId,
      })),
      [
        { title: 'Physical Quantities', chapterNumber: 1, order: 1, libraryChapterId: 'lib_1' },
        { title: 'Motion', chapterNumber: 2, order: 2, libraryChapterId: 'lib_2' },
        { title: 'Pressure', chapterNumber: 5, order: 5, libraryChapterId: 'lib_5' },
      ]
    );
    // Existing legacy chapter kept its ID and lecture
    assert.equal(sub1.chapters[2].id, 'chap_legacy_5');
    assert.equal(sub1.chapters[2].lectures?.[0]?.id, 'lec_existing');
    // Flattened lectures follow sorted chapter order
    assert.deepEqual(
      sub1.classes?.map((l) => l.title),
      ['Units Lec 1', 'Motion Lec 1', 'Existing Pressure Lec']
    );

    // Second save adds Ch 3 and an unnumbered manual chapter (0 -> appended after max serial 5 -> 6)
    const merged2 = buildMergedCourseFromSmartPlan({
      course: merged1.updatedCourse,
      subjectId: 'sub_phy',
      subjectName: 'Physics',
      chapterPlans: [
        {
          id: 'p_manual',
          chapterNumber: 0,
          chapterName: 'Formula Sheet',
          lectures: [],
        },
        {
          id: 'p3',
          libraryChapterId: 'lib_3',
          chapterNumber: 3,
          chapterName: 'Force',
          lectures: [],
        },
      ],
      attachments: [],
      nowIso: '2026-12-17T01:00:00.000Z',
    });

    assert.deepEqual(
      merged2.updatedCourse.subjects[0].chapters.map((c) => ({
        title: c.title,
        order: c.order,
        chapterNumber: c.chapterNumber,
      })),
      [
        { title: 'Physical Quantities', order: 1, chapterNumber: 1 },
        { title: 'Motion', order: 2, chapterNumber: 2 },
        { title: 'Force', order: 3, chapterNumber: 3 },
        { title: 'Pressure', order: 5, chapterNumber: 5 },
        { title: 'Formula Sheet', order: 6, chapterNumber: undefined },
      ]
    );
  });

  it('9. normalizes Bengali NFC/NFD composition-exclusion variants (য়/ড়/ঢ়), zero-width chars, and strips prefixes/suffixes', () => {
    const precomposed = '\u0985\u09A7\u09CD\u09AF\u09BE\u09DF'; // অধ্যায় (U+09DF)
    const decomposed = '\u0985\u09A7\u09CD\u09AF\u09BE\u09AF\u09BC'; // অধ্যায় (U+09AF + U+09BC)
    assert.equal(normalizeChapterMatchKey(precomposed), normalizeChapterMatchKey(decomposed));
    assert.equal(normalizeChapterMatchKey('নিউটনিয়ান\u200B বলবিদ্যা'), normalizeChapterMatchKey('নিউটনিয়ান\u00A0বলবিদ্যা'));
    assert.equal(normalizeChapterMatchKey('\u09DC\u09DD'), normalizeChapterMatchKey('\u09A1\u09BC\u09A2\u09BC'));

    assert.equal(
      normalizeChapterMatchKey(stripChapterNumberPrefix(`${precomposed} ৫: নিউটনিয়ান বলবিদ্যা`)),
      normalizeChapterMatchKey('নিউটনিয়ান বলবিদ্যা')
    );
    assert.equal(stripChapterNumberPrefix('Chapter 5: Pressure'), 'Pressure');
    assert.equal(stripChapterNumberPrefix('05. Pressure'), 'Pressure');
    assert.equal(
      normalizeChapterMatchKey(stripChapterNumberPrefix('পদার্থের অবস্থা (অধ্যায় ৫)')),
      normalizeChapterMatchKey('পদার্থের অবস্থা')
    );
  });

  it('10. parses extended Bengali/English ordinals, bare serials, and trailing labels while ignoring non-chapter numbers', () => {
    assert.equal(parseLeadingChapterNumber('৫ম অধ্যায়: চাপ'), 5);
    assert.equal(parseLeadingChapterNumber('১ম অধ্যায় - ভৌত রাশি'), 1);
    assert.equal(parseLeadingChapterNumber('২য় অধ্যায়: গতি'), 2);
    assert.equal(parseLeadingChapterNumber('2nd Chapter: Motion'), 2);
    assert.equal(parseLeadingChapterNumber('দ্বিতীয় অধ্যায়: গতি'), 2);
    assert.equal(parseLeadingChapterNumber('দ্বিতিয় অধ্যায়'), 2);
    assert.equal(parseLeadingChapterNumber('পঞ্চম অধ্যায়: পদার্থের অবস্থা'), 5);
    assert.equal(parseLeadingChapterNumber('দ্বাদশ অধ্যায়'), 12);
    assert.equal(parseLeadingChapterNumber('5. Pressure'), 5);
    assert.equal(parseLeadingChapterNumber('০৫. চাপ'), 5);
    assert.equal(parseLeadingChapterNumber('5) Pressure'), 5);
    assert.equal(parseLeadingChapterNumber('5 - Pressure'), 5);
    assert.equal(parseLeadingChapterNumber('05: Pressure'), 5);
    assert.equal(parseLeadingChapterNumber('#5 Pressure'), 5);
    assert.equal(parseLeadingChapterNumber('পদার্থের অবস্থা (অধ্যায় ৫)'), 5);
    assert.equal(parseLeadingChapterNumber('Pressure - Chapter 5'), 5);
    assert.equal(parseLeadingChapterNumber('গতি (দ্বিতীয় অধ্যায়)'), 2);

    // Safe negatives
    assert.equal(parseLeadingChapterNumber('1971 Liberation War'), null);
    assert.equal(parseLeadingChapterNumber('100% Success'), null);
    assert.equal(parseLeadingChapterNumber('Motion'), null);
    assert.equal(parseLeadingChapterNumber('10:30 Live'), null);
    assert.equal(parseLeadingChapterNumber('Chapter 0'), null);
  });

  it('11. matches prefixed/Unicode-variant Bengali titles against unprefixed library entries and sorts empty-library title serials', () => {
    const library = [
      { id: 'lib_4', number: 4, name: 'নিউটনিয়ান বলবিদ্যা' },
      { id: 'lib_2', number: 2, name: 'ভেক্টর' },
    ];
    const saved = [
      makeChapter('c_unlinked', '৭ম অধ্যায়: পদার্থের গাঠনিক ধর্ম', { order: 1 }),
      makeChapter('c_newton', 'অধ্যায় ৫: নিউটনিয়ান বলবিদ্যা!', { order: 2 }),
      makeChapter('c_vec', 'ভেক্টর', { order: 3 }),
    ];

    const aligned = alignSubjectChaptersWithLibrary(saved, library, {
      persistTitleParsedSerials: true,
    });
    assert.equal(aligned.updatedCount, 3);
    assert.deepEqual(
      aligned.chapters.map((c) => ({
        id: c.id,
        chapterNumber: c.chapterNumber,
        order: c.order,
        libraryChapterId: c.libraryChapterId,
      })),
      [
        { id: 'c_vec', chapterNumber: 2, order: 2, libraryChapterId: 'lib_2' },
        { id: 'c_newton', chapterNumber: 4, order: 4, libraryChapterId: 'lib_4' },
        { id: 'c_unlinked', chapterNumber: 7, order: 7, libraryChapterId: undefined },
      ]
    );

    // Still sorts and flags change even when libraryChapters is empty
    const titleOnly = [
      makeChapter('t5', '৫ম অধ্যায়: চাপ', { order: 1 }),
      makeChapter('t2', '২য় অধ্যায়: গতি', { order: 2 }),
    ];
    const emptyLibRes = alignSubjectChaptersWithLibrary(titleOnly, [], {
      persistTitleParsedSerials: true,
    });
    assert.equal(emptyLibRes.updatedCount, 2);
    assert.deepEqual(
      emptyLibRes.chapters.map((c) => ({ id: c.id, chapterNumber: c.chapterNumber, order: c.order })),
      [
        { id: 't2', chapterNumber: 2, order: 2 },
        { id: 't5', chapterNumber: 5, order: 5 },
      ]
    );
  });

  const makeSubject = (id: string, title: string, chapters: Chapter[], titleBn = title): Subject =>
    ({
      id,
      courseId: 'crs_test',
      title,
      titleBn,
      order: 1,
      chaptersCount: chapters.length,
      classesCount: 0,
      chapters,
      classes: [],
    }) as Subject;

  it('12. aligns SSC 27 + Science and uncategorized legacy courses against Chapter Library across all courses', () => {
    const libraryData: ChapterLibrarySnapshotLike = {
      categories: [
        { id: 'lcat_ssc_sci', name: 'SSC Science', normalizedName: 'ssc science' },
        { id: 'lcat_9_10', name: 'নবম-দশম', normalizedName: 'নবম দশম' },
      ],
      subjects: [
        { id: 'lsub_ssc_phy', categoryId: 'lcat_ssc_sci', name: 'Physics', normalizedName: 'physics' },
        { id: 'lsub_910_phy', categoryId: 'lcat_9_10', name: 'পদার্থবিজ্ঞান', normalizedName: 'পদার্থবিজ্ঞান' },
      ],
      chapters: [
        { id: 'lc_m', categoryId: 'lcat_ssc_sci', subjectId: 'lsub_ssc_phy', number: 2, name: 'Motion', normalizedName: 'motion' },
        { id: 'lc_p', categoryId: 'lcat_ssc_sci', subjectId: 'lsub_ssc_phy', number: 5, name: 'Pressure', normalizedName: 'pressure' },
        { id: 'lc_bn_g', categoryId: 'lcat_9_10', subjectId: 'lsub_910_phy', number: 2, name: 'গতি', normalizedName: 'গতি' },
        { id: 'lc_bn_c', categoryId: 'lcat_9_10', subjectId: 'lsub_910_phy', number: 5, name: 'পদার্থের অবস্থা ও চাপ', normalizedName: 'পদার্থের অবস্থা ও চাপ' },
      ],
    };

    const appCategories: CourseCategory[] = [
      {
        id: 'ssc_27',
        name: 'SSC 27',
        slug: 'ssc-27',
        hasDivisions: true,
        divisions: [{ id: 'div_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true }],
      } as CourseCategory,
    ];

    const sscCourse = makeCourse(
      [
        makeSubject('sub_1', 'Physics', [
          makeChapter('c_p', 'Pressure', { order: 1 }),
          makeChapter('c_m', 'Motion', { order: 2 }),
        ]),
      ],
      { id: 'crs_ssc', categoryId: 'ssc_27', category: 'ssc_27', divisionId: 'div_sci', divisionName: 'Science' }
    );

    const legacyUncatCourse = makeCourse(
      [
        makeSubject('sub_2', 'পদার্থবিজ্ঞান', [
          makeChapter('c_c', 'পদার্থের অবস্থা ও চাপ', { order: 1 }),
          makeChapter('c_g', 'গতি', { order: 2 }),
        ]),
      ],
      { id: 'crs_uncat', title: 'SSC 27 Physics', titleBn: 'SSC 27 পদার্থবিজ্ঞান', category: 'uncategorized', categoryId: '' }
    );

    const plan = buildAllCoursesChapterAlignmentPlan([sscCourse, legacyUncatCourse], libraryData, appCategories);
    assert.equal(plan.totalCourses, 2);
    assert.equal(plan.totalChapters, 4);

    const sscUpdate = plan.courseUpdates.find((u) => u.courseId === 'crs_ssc')!;
    assert.deepEqual(
      sscUpdate.updatedSubjects[0].chapters.map((c) => ({
        id: c.id,
        chapterNumber: c.chapterNumber,
        libraryChapterId: c.libraryChapterId,
      })),
      [
        { id: 'c_m', chapterNumber: 2, libraryChapterId: 'lc_m' },
        { id: 'c_p', chapterNumber: 5, libraryChapterId: 'lc_p' },
      ]
    );

    const uncatUpdate = plan.courseUpdates.find((u) => u.courseId === 'crs_uncat')!;
    assert.deepEqual(
      uncatUpdate.updatedSubjects[0].chapters.map((c) => ({
        id: c.id,
        chapterNumber: c.chapterNumber,
        libraryChapterId: c.libraryChapterId,
      })),
      [
        { id: 'c_g', chapterNumber: 2, libraryChapterId: 'lc_bn_g' },
        { id: 'c_c', chapterNumber: 5, libraryChapterId: 'lc_bn_c' },
      ]
    );
  });

  it('13. blocks cross-level mismatches (HSC vs SSC) and ambiguous tied fallbacks with conflicting serials', () => {
    const crossLevelLib: ChapterLibrarySnapshotLike = {
      categories: [{ id: 'lcat_ssc', name: 'SSC Science', normalizedName: 'ssc science' }],
      subjects: [{ id: 'lsub_ssc', categoryId: 'lcat_ssc', name: 'Physics', normalizedName: 'physics' }],
      chapters: [
        { id: 'lc_ssc_m', categoryId: 'lcat_ssc', subjectId: 'lsub_ssc', number: 2, name: 'Motion', normalizedName: 'motion' },
      ],
    };

    const hscCourse = makeCourse(
      [makeSubject('sub_h', 'Physics', [makeChapter('ch_h', 'Motion', { order: 1 })])],
      { id: 'crs_hsc', title: 'HSC 27 Physics', category: 'hsc_27', categoryId: 'hsc_27' }
    );
    const crossPlan = buildAllCoursesChapterAlignmentPlan([hscCourse], crossLevelLib, []);
    assert.equal(crossPlan.totalCourses, 0);

    // Ambiguous tie: uncategorized course, unknown subject, 1 chapter matching 2 subjects with different serials
    const tieLib: ChapterLibrarySnapshotLike = {
      categories: [
        { id: 'lcat_a', name: 'Track A', normalizedName: 'track a' },
        { id: 'lcat_b', name: 'Track B', normalizedName: 'track b' },
      ],
      subjects: [
        { id: 'lsub_a', categoryId: 'lcat_a', name: 'Sub A', normalizedName: 'sub a' },
        { id: 'lsub_b', categoryId: 'lcat_b', name: 'Sub B', normalizedName: 'sub b' },
      ],
      chapters: [
        { id: 'lc_a', categoryId: 'lcat_a', subjectId: 'lsub_a', number: 2, name: 'গতি', normalizedName: 'গতি' },
        { id: 'lc_b', categoryId: 'lcat_b', subjectId: 'lsub_b', number: 6, name: 'গতি', normalizedName: 'গতি' },
      ],
    };
    const ambiguousCourse = makeCourse(
      [makeSubject('sub_u', 'Unknown Subject', [makeChapter('ch_g', 'গতি', { order: 1 })])],
      { id: 'crs_amb', title: 'Special Batch', titleBn: 'স্পেশাল ব্যাচ', category: 'uncategorized' }
    );
    const tiePlan = buildAllCoursesChapterAlignmentPlan([ambiguousCourse], tieLib, []);
    assert.equal(tiePlan.totalCourses, 0);
  });

  it('14. falls back safely to chapter-overlap matching when subject title differs within the same level', () => {
    const libraryData: ChapterLibrarySnapshotLike = {
      categories: [{ id: 'lcat_hsc_sci', name: 'HSC Science', normalizedName: 'hsc science' }],
      subjects: [
        { id: 'lsub_p1', categoryId: 'lcat_hsc_sci', name: 'Physics 1st Paper', normalizedName: 'physics 1st paper' },
      ],
      chapters: [
        { id: 'lc_v', categoryId: 'lcat_hsc_sci', subjectId: 'lsub_p1', number: 2, name: 'ভেক্টর', normalizedName: 'ভেক্টর' },
        { id: 'lc_k', categoryId: 'lcat_hsc_sci', subjectId: 'lsub_p1', number: 3, name: 'গতিবিদ্যা', normalizedName: 'গতিবিদ্যা' },
      ],
    };

    const hscCourse = makeCourse(
      [
        makeSubject('sub_phy', 'Physics', [
          makeChapter('ch_k', 'গতিবিদ্যা', { order: 1 }),
          makeChapter('ch_v', 'ভেক্টর', { order: 2 }),
        ]),
      ],
      { id: 'crs_hsc_1', category: 'hsc_27', categoryId: 'hsc_27', divisionName: 'Science' }
    );

    const plan = buildAllCoursesChapterAlignmentPlan([hscCourse], libraryData, []);
    assert.equal(plan.totalCourses, 1);
    assert.deepEqual(
      plan.courseUpdates[0].updatedSubjects[0].chapters.map((c) => ({
        id: c.id,
        chapterNumber: c.chapterNumber,
        libraryChapterId: c.libraryChapterId,
      })),
      [
        { id: 'ch_v', chapterNumber: 2, libraryChapterId: 'lc_v' },
        { id: 'ch_k', chapterNumber: 3, libraryChapterId: 'lc_k' },
      ]
    );
  });

  it('15. is strictly idempotent after alignment and updates fingerprint deterministically', () => {
    const libraryData: ChapterLibrarySnapshotLike = {
      categories: [{ id: 'lcat_ssc', name: 'SSC Science', normalizedName: 'ssc science' }],
      subjects: [{ id: 'lsub_phy', categoryId: 'lcat_ssc', name: 'Physics', normalizedName: 'physics' }],
      chapters: [
        { id: 'lc_2', categoryId: 'lcat_ssc', subjectId: 'lsub_phy', number: 2, name: 'Motion', normalizedName: 'motion' },
        { id: 'lc_5', categoryId: 'lcat_ssc', subjectId: 'lsub_phy', number: 5, name: 'Pressure', normalizedName: 'pressure' },
      ],
    };

    const initialCourse = makeCourse(
      [
        makeSubject('sub_phy', 'Physics', [
          makeChapter('c_p', 'Pressure', { order: 1 }),
          makeChapter('c_m', 'Motion', { order: 2 }),
        ]),
      ],
      { id: 'crs_1', category: 'ssc_27', categoryId: 'ssc_27', divisionName: 'Science' }
    );

    assert.equal(hasUnalignedOrUnlinkedChapters([initialCourse]), true);
    const fpBefore1 = buildCoursesChaptersFingerprint([initialCourse], []);
    const fpBefore2 = buildCoursesChaptersFingerprint([initialCourse], []);
    assert.equal(fpBefore1, fpBefore2);

    const plan1 = buildAllCoursesChapterAlignmentPlan([initialCourse], libraryData, []);
    assert.equal(plan1.totalCourses, 1);

    const alignedCourse: Course = { ...initialCourse, subjects: plan1.courseUpdates[0].updatedSubjects };
    assert.equal(hasUnalignedOrUnlinkedChapters([alignedCourse]), false);

    const fpAfter = buildCoursesChaptersFingerprint([alignedCourse], []);
    assert.notEqual(fpBefore1, fpAfter);

    const plan2 = buildAllCoursesChapterAlignmentPlan([alignedCourse], libraryData, []);
    assert.equal(plan2.totalCourses, 0);

    // Also verifies empty-library title-only course auto-sorts via buildAllCoursesChapterAlignmentPlan
    const titleOnlyCourse = makeCourse(
      [
        makeSubject('sub_t', 'General', [
          makeChapter('t5', '৫ম অধ্যায়: চাপ', { order: 1 }),
          makeChapter('t2', '২য় অধ্যায়: গতি', { order: 2 }),
        ]),
      ],
      { id: 'crs_title_only', category: 'class_8' }
    );
    const emptyPlan = buildAllCoursesChapterAlignmentPlan(
      [titleOnlyCourse],
      { categories: [], subjects: [], chapters: [] },
      []
    );
    assert.equal(emptyPlan.totalCourses, 1);
    assert.deepEqual(
      emptyPlan.courseUpdates[0].updatedSubjects[0].chapters.map((c) => c.chapterNumber),
      [2, 5]
    );
    const titleOnlyAligned: Course = {
      ...titleOnlyCourse,
      subjects: emptyPlan.courseUpdates[0].updatedSubjects,
    };
    assert.equal(
      buildAllCoursesChapterAlignmentPlan([titleOnlyAligned], { categories: [], subjects: [], chapters: [] }, [])
        .totalCourses,
      0
    );
  });
});
