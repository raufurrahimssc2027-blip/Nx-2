import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBannerBackgroundStyle,
  clearBannerCacheForTests,
  FEATURED_FULL_LECTURE_PALETTE,
  getOrGenerateLearnBanner,
  resolveTitleScale,
} from './learnBannerGenerator';
import {
  computeSubjectProgress,
  getChapterLectures,
  getSortedSubjects,
  getSubjectChapters,
  isFullLectureItem,
  sortChapterLectures,
} from './learnLibraryUtils';
import type { Chapter, ClassItem, Course, Subject } from '../types';

function makeLecture(overrides: Partial<ClassItem> & { id: string; title: string }): ClassItem {
  return {
    courseId: 'course_1',
    subjectId: 'sub_1',
    chapterId: 'chap_1',
    titleBn: overrides.titleBn ?? '',
    description: '',
    descriptionBn: '',
    order: overrides.order ?? 1,
    videoUrl: 'https://example.com/video.mp4',
    sourceType: 'direct_video',
    sources: [],
    ...overrides,
  };
}

describe('learnBannerGenerator', () => {
  beforeEach(() => {
    clearBannerCacheForTests();
  });

  it('produces deterministic identical banners across fresh sessions (Web vs Android APK)', () => {
    const first = getOrGenerateLearnBanner({
      id: 'chap_vector_02',
      kind: 'chapter',
      title: 'ভেক্টর',
      subjectHint: 'Physics পদার্থবিজ্ঞান',
    });

    clearBannerCacheForTests();

    const second = getOrGenerateLearnBanner({
      id: 'chap_vector_02',
      kind: 'chapter',
      title: 'Vector',
      subjectHint: 'Physics পদার্থবিজ্ঞান',
    });

    assert.equal(first.cacheKey, second.cacheKey);
    assert.equal(first.palette.id, second.palette.id);
    assert.equal(first.patternId, second.patternId);
    assert.equal(first.layoutId, second.layoutId);
    assert.equal(first.isFallback, false);
  });

  it('matches all 16 SSC 2027 subject palettes and motifs in both English and Bangla', () => {
    const cases: Array<[string, string, string, string, string]> = [
      ['sub_phy_1', 'Physics 1st Paper', 'physics', 'deep-blue-physics', 'physics-waves'],
      ['sub_phy_1_bn', 'পদার্থবিজ্ঞান ১ম পত্র', 'physics', 'deep-blue-physics', 'physics-waves'],
      ['sub_phy_2', 'Physics 2nd Paper', 'physics', 'deep-blue-physics', 'physics-electric'],
      ['sub_chem', 'রসায়ন ১ম পত্র', 'chemistry', 'deep-violet-chemistry', 'chem-molecule'],
      ['sub_bio', 'Biology', 'biology', 'emerald-biology', 'bio-cell'],
      ['sub_math', 'General Mathematics', 'math', 'indigo-math', 'math-geometry'],
      ['sub_hmath', 'Higher Mathematics 1st Paper', 'higher-math', 'dark-cyan-higher-math', 'math-graph-surface'],
      ['sub_ict', 'তথ্য ও যোগাযোগ প্রযুক্তি', 'ict', 'deep-teal-ict', 'ict-circuit'],
      ['sub_b1', 'Bangla 1st Paper', 'bangla-1st', 'burgundy-bangla-1st', 'bangla-folio'],
      ['sub_b2', 'বাংলা ২য় পত্র', 'bangla-2nd', 'terracotta-bangla-2nd', 'bangla-grammar'],
      ['sub_e1', 'English 1st Paper', 'english-1st', 'sapphire-english-1st', 'english-quill'],
      ['sub_e2', 'English 2nd Paper', 'english-2nd', 'slate-teal-english-2nd', 'english-grammar'],
      ['sub_bgs', 'বাংলাদেশ ও বিশ্বপরিচয়', 'bgs', 'antique-gold-bgs', 'bgs-globe'],
      ['sub_geo', 'Geography', 'geography', 'olive-geography', 'geo-topo'],
      ['sub_acc', 'হিসাববিজ্ঞান', 'accounting', 'jade-accounting', 'acc-ledger'],
      ['sub_biz', 'Business Entrepreneurship', 'business', 'copper-business', 'biz-briefcase'],
      ['sub_fin', 'Finance & Banking', 'finance', 'plum-finance', 'fin-graph'],
      ['sub_rel', 'ইসলাম ও নৈতিক শিক্ষা', 'religion', 'royal-blue-religion', 'islamic-star'],
    ];

    for (const [id, title, expectedDomain, expectedPalette, expectedPattern] of cases) {
      const spec = getOrGenerateLearnBanner({ id, kind: 'subject', title });
      assert.equal(spec.domainKey, expectedDomain, `Domain mismatch for ${title}`);
      assert.equal(spec.palette.id, expectedPalette, `Palette mismatch for ${title}`);
      assert.equal(spec.patternId, expectedPattern, `Pattern mismatch for ${title}`);
    }

    const phy1 = getOrGenerateLearnBanner({ id: 'sub_phy_1', kind: 'subject', title: 'Physics 1st Paper' });
    const phy2 = getOrGenerateLearnBanner({ id: 'sub_phy_2', kind: 'subject', title: 'Physics 2nd Paper' });
    assert.notEqual(phy1.layoutId, phy2.layoutId);
    assert.notEqual(phy1.patternId, phy2.patternId);
  });

  it('assigns the distinctive featured gold palette and rays pattern exclusively to Full Lectures', () => {
    const full = getOrGenerateLearnBanner({
      id: 'lec_full_1',
      kind: 'lecture',
      title: 'Full Lecture',
      isFullLecture: true,
    });
    const regular = getOrGenerateLearnBanner({
      id: 'lec_1',
      kind: 'lecture',
      title: 'Lecture 1',
      isFullLecture: false,
    });
    const custom = getOrGenerateLearnBanner({
      id: 'lec_custom_river',
      kind: 'lecture',
      title: 'নদী-নৌকা গাণিতিক সমস্যাবলী',
      isFullLecture: false,
    });

    assert.equal(full.isFeatured, true);
    assert.equal(full.palette.id, FEATURED_FULL_LECTURE_PALETTE.id);
    assert.equal(full.patternId, 'featured-rays');
    assert.equal(regular.isFeatured, false);
    assert.notEqual(regular.palette.id, FEATURED_FULL_LECTURE_PALETTE.id);
    assert.equal(custom.isFeatured, false);
    assert.notEqual(custom.palette.id, FEATURED_FULL_LECTURE_PALETTE.id);
  });

  it('returns cached banner instances without regenerating on repeat calls', () => {
    const a = getOrGenerateLearnBanner({ id: 'lec_99', kind: 'lecture', title: 'Lecture 9' });
    const b = getOrGenerateLearnBanner({ id: 'lec_99', kind: 'lecture', title: 'Lecture 9' });
    assert.strictEqual(a, b);
  });

  it('generates varied banners across sibling lectures and builds valid gradient CSS', () => {
    const palettes = new Set<string>();
    for (let i = 1; i <= 12; i++) {
      const spec = getOrGenerateLearnBanner({
        id: `lec_${i}`,
        kind: 'lecture',
        title: `Lecture ${i}`,
      });
      palettes.add(spec.palette.id);
      const css = buildBannerBackgroundStyle(spec.palette);
      assert.ok(css.includes('linear-gradient('));
      assert.ok(css.includes('radial-gradient('));
    }
    assert.ok(palettes.size >= 6, `Expected diverse palettes across 12 lectures, got ${palettes.size}`);
  });

  it('matches chapter names in Bangla & English to topic-accurate artwork while keeping subject color family', () => {
    const phyVec = getOrGenerateLearnBanner({
      id: 'ch_vec',
      kind: 'chapter',
      title: 'ভেক্টর',
      subjectHint: 'Physics 1st Paper',
    });
    const phyOptics = getOrGenerateLearnBanner({
      id: 'ch_opt',
      kind: 'chapter',
      title: 'জ্যামিতিক আলোকবিজ্ঞান',
      subjectHint: 'পদার্থবিজ্ঞান ২য় পত্র',
    });
    const phyElec = getOrGenerateLearnBanner({
      id: 'ch_elec',
      kind: 'chapter',
      title: 'চলতড়িৎ',
      subjectHint: 'Physics 2nd Paper',
    });
    const chemOrganic = getOrGenerateLearnBanner({
      id: 'ch_org',
      kind: 'chapter',
      title: 'জৈব রসায়ন',
      subjectHint: 'Chemistry 2nd Paper',
    });
    const chemPeriodic = getOrGenerateLearnBanner({
      id: 'ch_per',
      kind: 'chapter',
      title: 'মৌলের পর্যায়বৃত্ত ধর্ম ও রাসায়নিক বন্ধন',
      subjectHint: 'রসায়ন ১ম পত্র',
    });
    const mathCalc = getOrGenerateLearnBanner({
      id: 'ch_calc',
      kind: 'chapter',
      title: 'অন্তরীকরণ ও যোগজীকরণ',
      subjectHint: 'Higher Math',
    });
    const mathMatrix = getOrGenerateLearnBanner({
      id: 'ch_mat',
      kind: 'chapter',
      title: 'ম্যাট্রিক্স ও নির্ণায়ক',
      subjectHint: 'উচ্চতর গণিত ১ম পত্র',
    });
    const bioHeart = getOrGenerateLearnBanner({
      id: 'ch_heart',
      kind: 'chapter',
      title: 'মানব শারীরতত্ত্ব: রক্ত ও সঞ্চালন',
      subjectHint: 'Biology 2nd Paper',
    });
    const ictLogic = getOrGenerateLearnBanner({
      id: 'ch_logic',
      kind: 'chapter',
      title: 'সংখ্যা পদ্ধতি ও ডিজিটাল ডিভাইস (লজিক গেট)',
    });
    const commerceJournal = getOrGenerateLearnBanner({
      id: 'ch_acc',
      kind: 'chapter',
      title: 'জাবেদা ও খতিয়ান',
    });

    assert.equal(phyVec.patternId, 'physics-vector');
    assert.equal(phyVec.domainKey, 'physics');
    assert.ok(phyVec.palette.id.startsWith('deep-blue-physics'));

    assert.equal(phyOptics.patternId, 'physics-optics');
    assert.equal(phyOptics.domainKey, 'physics');
    assert.ok(phyOptics.palette.id.startsWith('deep-blue-physics'));

    assert.equal(phyElec.patternId, 'physics-electric');
    assert.ok(phyElec.palette.id.startsWith('deep-blue-physics'));

    assert.equal(chemOrganic.patternId, 'chem-molecule');
    assert.ok(chemOrganic.palette.id.startsWith('deep-violet-chemistry'));

    assert.equal(chemPeriodic.patternId, 'chem-periodic');
    assert.ok(chemPeriodic.palette.id.startsWith('deep-violet-chemistry'));

    const phyMotion = getOrGenerateLearnBanner({
      id: 'ch_motion',
      kind: 'chapter',
      title: 'গতির সমীকরণ (Motion)',
      subjectHint: 'Physics 1st Paper',
    });
    assert.equal(phyMotion.patternId, 'physics-motion');
    assert.ok(phyMotion.palette.id.startsWith('deep-blue-physics'));

    const chemOrbital = getOrGenerateLearnBanner({
      id: 'ch_orbital',
      kind: 'chapter',
      title: 'পরমাণুর গঠন',
      subjectHint: 'Chemistry 1st Paper',
    });
    assert.equal(chemOrbital.patternId, 'chem-orbital');
    assert.ok(chemOrbital.palette.id.startsWith('deep-violet-chemistry'));

    const unrecognizedPhyChapter = getOrGenerateLearnBanner({
      id: 'ch_phy_misc',
      kind: 'chapter',
      title: 'বিশেষ রিভিশন অধ্যায়',
      subjectHint: 'Physics',
    });
    assert.equal(unrecognizedPhyChapter.domainKey, 'physics');
    assert.equal(unrecognizedPhyChapter.patternId, 'physics-waves');
    assert.ok(unrecognizedPhyChapter.palette.id.startsWith('deep-blue-physics'));

    assert.equal(mathCalc.patternId, 'math-calculus');
    assert.ok(mathCalc.palette.id.startsWith('dark-cyan-higher-math'));

    assert.equal(mathMatrix.patternId, 'math-matrix');
    assert.ok(mathMatrix.palette.id.startsWith('dark-cyan-higher-math'));

    assert.equal(bioHeart.patternId, 'bio-heart');
    assert.equal(bioHeart.domainKey, 'biology');
    assert.ok(bioHeart.palette.id.startsWith('emerald-biology'));

    assert.equal(ictLogic.patternId, 'ict-binary');
    assert.equal(ictLogic.domainKey, 'ict');
    assert.ok(ictLogic.palette.id.startsWith('deep-teal-ict'));

    assert.equal(commerceJournal.patternId, 'acc-ledger');
    assert.equal(commerceJournal.domainKey, 'accounting');
    assert.ok(commerceJournal.palette.id.startsWith('jade-accounting'));
  });

  it('scales typography cleanly for short and long English and Bangla titles', () => {
    assert.equal(resolveTitleScale('Lecture 1', false), 'xl');
    assert.equal(resolveTitleScale('Higher Mathematics 1st Paper', false), 'lg');
    assert.equal(
      resolveTitleScale('Chapter 5: Work, Energy, Power and Numerical Problems', false),
      'sm'
    );
    assert.equal(resolveTitleScale('ভেক্টর', false), 'xl');
    assert.equal(
      resolveTitleScale('অধ্যায় ৫: কাজ, শক্তি ও ক্ষমতা — সম্পূর্ণ গাণিতিক সমাধান ও সৃজনশীল প্রশ্ন', false),
      'sm'
    );
  });
});

describe('learnLibraryUtils', () => {
  it('detects Full Lecture across lectureType, English, and Bangla variants', () => {
    assert.equal(isFullLectureItem({ lectureType: 'full', title: 'Anything' }), true);
    assert.equal(isFullLectureItem({ title: 'Full Lecture' }), true);
    assert.equal(isFullLectureItem({ title: 'Full Lecture: Vector' }), true);
    assert.equal(isFullLectureItem({ title: 'ফুল লেকচার' }), true);
    assert.equal(isFullLectureItem({ title: 'সম্পূর্ণ লেকচার - গতিবিদ্যা' }), true);
    assert.equal(isFullLectureItem({ title: 'Lecture 1' }), false);
    assert.equal(isFullLectureItem({ title: 'নদী-নৌকা স্পেশাল ক্লাস' }), false);
  });

  it('places Full Lecture first while keeping regular and custom lectures in existing order', () => {
    const lec1 = makeLecture({ id: 'l1', title: 'Lecture 1', order: 1 });
    const lec2 = makeLecture({ id: 'l2', title: 'Lecture 2', order: 2 });
    const custom = makeLecture({ id: 'lc', title: 'River Boat Problems', order: 3 });
    const full = makeLecture({ id: 'lf', title: 'Full Lecture', lectureType: 'full', order: 4 });
    const lec3 = makeLecture({ id: 'l3', title: 'Lecture 3', order: 5 });

    const sorted = sortChapterLectures([lec1, lec2, custom, full, lec3]);
    assert.deepEqual(
      sorted.map((l) => l.id),
      ['lf', 'l1', 'l2', 'lc', 'l3']
    );
  });

  it('supports legacy flat subject.classes and deduplicates chapter lectures', () => {
    const legacyLec = makeLecture({ id: 'leg_1', title: 'Legacy Class 1' });
    const subject: Subject = {
      id: 'sub_legacy',
      courseId: 'c1',
      title: 'Legacy Subject',
      iconName: 'BookOpen',
      order: 1,
      classesCount: 1,
      chapters: [],
      classes: [legacyLec],
    };

    const chapters = getSubjectChapters(subject, 'en');
    assert.equal(chapters.length, 1);
    assert.equal(chapters[0].id, 'default_chap_sub_legacy');

    const dupChapter: Chapter = {
      id: 'ch_dup',
      subjectId: 'sub_1',
      title: 'Ch 1',
      order: 1,
      lectures: [legacyLec, legacyLec],
    };
    assert.equal(getChapterLectures(dupChapter).length, 1);

    const stats = computeSubjectProgress(subject, new Set(['leg_1']), 'en');
    assert.equal(stats.chapterCount, 1);
    assert.equal(stats.completed, 1);
    assert.equal(stats.total, 1);
    assert.equal(stats.percentage, 100);
  });

  it('sorts subjects cleanly by sortOrder then order without mutating original array', () => {
    const sA = { id: 'a', order: 2, sortOrder: 2 } as Subject;
    const sB = { id: 'b', order: 1, sortOrder: 1 } as Subject;
    const sC = { id: 'c', order: 3 } as Subject;
    const course = { subjects: [sA, sC, sB] } as Course;

    const sorted = getSortedSubjects(course);
    assert.deepEqual(
      sorted.map((s) => s.id),
      ['b', 'a', 'c']
    );
    assert.deepEqual(
      course.subjects.map((s) => s.id),
      ['a', 'c', 'b']
    );
  });
});
