import {
  ChapterLibraryCategory,
  ChapterLibraryChapter,
  ChapterLibrarySubject,
  ClassItem,
  CourseCategory,
  LectureType,
  Subject,
} from '../types';
import {
  ExistingChapterLibraryData,
  normalizeLibraryName,
} from './chapterLibraryParser';
import { buildSafeSubject } from './firestoreUtils';
import { isLectureItemFullLecture } from './smartCourseUploadPlanner';

export interface DraftCourseSubjectItem {
  id: string;
  title: string;
  source: 'library' | 'manual';
  libraryCategoryId?: string;
  librarySubjectId?: string;
}

export interface DefaultLectureOption {
  key: string;
  title: string;
  lectureNumber?: number;
  lectureType: LectureType;
}

export const DEFAULT_LECTURE_OPTIONS: DefaultLectureOption[] = [
  { key: 'lec_1', title: 'Lecture 1', lectureNumber: 1, lectureType: 'regular' },
  { key: 'lec_2', title: 'Lecture 2', lectureNumber: 2, lectureType: 'regular' },
  { key: 'lec_3', title: 'Lecture 3', lectureNumber: 3, lectureType: 'regular' },
  { key: 'lec_4', title: 'Lecture 4', lectureNumber: 4, lectureType: 'regular' },
  { key: 'lec_5', title: 'Lecture 5', lectureNumber: 5, lectureType: 'regular' },
  { key: 'full', title: 'Full Lecture', lectureType: 'full' },
];

export interface DraftLectureSelectionItem {
  id: string;
  title: string;
  source: 'default' | 'manual';
  lectureNumber?: number;
  lectureType: LectureType;
  optionalVideoUrl?: string;
}

function toSlugKey(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0980-\u09FF]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const CANONICAL_CATEGORY_ALIASES: Record<string, string[]> = {
  hsc_science: ['hsc science', 'hsc_science', 'এইচএসসি বিজ্ঞান'],
  ssc_science: ['ssc science', 'ssc_science', 'এসএসসি বিজ্ঞান'],
  hsc_humanities: ['hsc humanities', 'hsc arts', 'hsc_humanities', 'hsc_arts', 'এইচএসসি মানবিক'],
  hsc_commerce: ['hsc commerce', 'hsc business', 'hsc_commerce', 'hsc_business', 'এইচএসসি ব্যবসায়'],
  ssc_humanities: ['ssc humanities', 'ssc arts', 'ssc_humanities', 'ssc_arts', 'এসএসসি মানবিক'],
  ssc_commerce: ['ssc commerce', 'ssc business', 'ssc_commerce', 'ssc_business', 'এসএসসি ব্যবসায়'],
  admission: ['admission', 'বিশ্ববিদ্যালয় ভর্তি', 'ভর্তি প্রস্তুতি'],
  hsc: ['hsc', 'এইচএসসি'],
  ssc: ['ssc', 'এসএসসি'],
};

export interface CourseCategoryMatchResult {
  matchedCategories: ChapterLibraryCategory[];
  matchQuality: 'exact' | 'broad' | 'none';
  displayCategoryLabel: string;
}

export function findMatchingLibraryCategoriesForCourse(params: {
  libraryCategories: ChapterLibraryCategory[];
  courseCategory?: string;
  courseCategoryLabelEn?: string;
  courseCategoryLabelBn?: string;
  courseType?: string;
  appCategories?: CourseCategory[];
}): CourseCategoryMatchResult {
  const {
    libraryCategories,
    courseCategory = '',
    courseCategoryLabelEn = '',
    courseCategoryLabelBn = '',
    appCategories = [],
  } = params;

  const matchedAppCat = appCategories.find(
    (c) =>
      (courseCategory && (c.slug === courseCategory || c.id === courseCategory)) ||
      (courseCategoryLabelEn && normalizeLibraryName(c.nameEn) === normalizeLibraryName(courseCategoryLabelEn)) ||
      (courseCategoryLabelBn && normalizeLibraryName(c.nameBn) === normalizeLibraryName(courseCategoryLabelBn))
  );

  const displayCategoryLabel =
    (matchedAppCat?.nameEn || courseCategoryLabelEn || matchedAppCat?.nameBn || courseCategoryLabelBn || courseCategory || '').trim() ||
    'Course Category';

  if (!Array.isArray(libraryCategories) || libraryCategories.length === 0) {
    return { matchedCategories: [], matchQuality: 'none', displayCategoryLabel };
  }

  const rawCandidates = [
    courseCategory,
    courseCategoryLabelEn,
    courseCategoryLabelBn,
    matchedAppCat?.slug,
    matchedAppCat?.id,
    matchedAppCat?.nameEn,
    matchedAppCat?.nameBn,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  const exactNormSet = new Set<string>();
  const slugSet = new Set<string>();

  for (const cand of rawCandidates) {
    const norm = normalizeLibraryName(cand);
    const slug = toSlugKey(cand);
    if (norm) exactNormSet.add(norm);
    if (slug) slugSet.add(slug);

    const aliasGroup = CANONICAL_CATEGORY_ALIASES[slug] || CANONICAL_CATEGORY_ALIASES[norm];
    if (aliasGroup) {
      aliasGroup.forEach((a) => {
        exactNormSet.add(normalizeLibraryName(a));
        slugSet.add(toSlugKey(a));
      });
    }
  }

  const exactMatches = libraryCategories.filter((libCat) => {
    const libNorm = normalizeLibraryName(libCat.normalizedName || libCat.name);
    const libSlug = toSlugKey(libCat.name);
    return exactNormSet.has(libNorm) || (libSlug !== '' && slugSet.has(libSlug));
  });

  if (exactMatches.length > 0) {
    return { matchedCategories: exactMatches, matchQuality: 'exact', displayCategoryLabel };
  }

  const broadMatches = libraryCategories.filter((libCat) => {
    const libNorm = normalizeLibraryName(libCat.normalizedName || libCat.name);
    if (!libNorm || libNorm.length < 2) return false;
    return Array.from(exactNormSet).some((candNorm) => {
      if (!candNorm || candNorm.length < 2) return false;
      const candWords = candNorm.split(/[\s_-]+/).filter(Boolean);
      const libWords = libNorm.split(/[\s_-]+/).filter(Boolean);
      if (libWords.length < candWords.length) {
        return libWords.every((w) => candWords.includes(w));
      }
      if (candWords.length < libWords.length && candWords.length >= 2) {
        return candWords.every((w) => libWords.includes(w));
      }
      return false;
    });
  });

  if (broadMatches.length > 0) {
    return { matchedCategories: broadMatches, matchQuality: 'broad', displayCategoryLabel };
  }

  return { matchedCategories: [], matchQuality: 'none', displayCategoryLabel };
}

export function getLibrarySubjectsForCategoryIds(
  librarySubjects: ChapterLibrarySubject[],
  categoryIds: string[]
): ChapterLibrarySubject[] {
  if (!Array.isArray(categoryIds) || categoryIds.length === 0) return [];
  const allowed = new Set(categoryIds);
  const seen = new Set<string>();
  const filtered: ChapterLibrarySubject[] = [];

  for (const sub of librarySubjects) {
    if (!allowed.has(sub.categoryId)) continue;
    const norm = normalizeLibraryName(sub.normalizedName || sub.name);
    const dedupKey = `${sub.categoryId}::${norm}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    filtered.push(sub);
  }

  return filtered;
}

export function isSubjectTitleInCourse(params: {
  existingSubjects?: Subject[];
  subjectTitle: string;
  queuedSubjects?: DraftCourseSubjectItem[];
}): {
  existsSaved: boolean;
  existsQueued: boolean;
  existingSubject?: Subject;
  queuedItem?: DraftCourseSubjectItem;
} {
  const { existingSubjects = [], subjectTitle, queuedSubjects = [] } = params;
  const norm = normalizeLibraryName(subjectTitle);
  if (!norm) {
    return { existsSaved: false, existsQueued: false };
  }

  const existingSubject = existingSubjects.find(
    (s) =>
      normalizeLibraryName(s.title || s.titleBn || '') === norm ||
      normalizeLibraryName(s.titleBn || s.title || '') === norm
  );

  const queuedItem = queuedSubjects.find(
    (q) => normalizeLibraryName(q.title) === norm
  );

  return {
    existsSaved: Boolean(existingSubject),
    existsQueued: Boolean(queuedItem),
    existingSubject,
    queuedItem,
  };
}

export function mergeDraftSubjectsIntoCourseSubjects(params: {
  courseId: string;
  existingSubjects?: Subject[];
  draftSubjects: DraftCourseSubjectItem[];
  nowMs?: number;
}): { updatedSubjects: Subject[]; addedSubjectIds: string[] } {
  const { courseId, existingSubjects = [], draftSubjects } = params;
  const baseTs = params.nowMs || Date.now();

  const cloned: Subject[] = existingSubjects.map((sub) =>
    buildSafeSubject({
      ...sub,
      courseId,
    })
  );

  const addedSubjectIds: string[] = [];
  let counter = 0;

  for (const draft of draftSubjects) {
    const cleanTitle = (draft.title || '').trim().replace(/\s+/g, ' ');
    if (!cleanTitle) continue;

    const norm = normalizeLibraryName(cleanTitle);
    const duplicateExists = cloned.some(
      (s) =>
        normalizeLibraryName(s.title || s.titleBn || '') === norm ||
        normalizeLibraryName(s.titleBn || s.title || '') === norm
    );
    if (duplicateExists) continue;

    counter += 1;
    const maxOrder = cloned.reduce((max, s) => {
      const o =
        typeof s.sortOrder === 'number' && !isNaN(s.sortOrder)
          ? s.sortOrder
          : typeof s.order === 'number' && !isNaN(s.order)
          ? s.order
          : 0;
      return Math.max(max, o);
    }, 0);

    const nextOrder = maxOrder + 1;
    const newId = `sub_${baseTs}_${counter}_${Math.random().toString(36).slice(2, 6)}`;

    const createdSub = buildSafeSubject({
      id: newId,
      courseId,
      title: cleanTitle,
      titleBn: cleanTitle,
      iconName: 'BookOpen',
      order: nextOrder,
      sortOrder: nextOrder,
      chapters: [],
      classes: [],
    });

    cloned.push(createdSub);
    addedSubjectIds.push(newId);
  }

  return {
    updatedSubjects: cloned,
    addedSubjectIds,
  };
}

export interface SubjectLibraryChapterResolution {
  matchedCategoryIds: string[];
  matchedLibrarySubjects: ChapterLibrarySubject[];
  chapters: ChapterLibraryChapter[];
  hasLibrarySubjectMatch: boolean;
}

export function resolveLibraryChaptersForCourseSubject(params: {
  libraryData: ExistingChapterLibraryData;
  subjectTitle: string;
  courseCategory?: string;
  courseCategoryLabelEn?: string;
  courseCategoryLabelBn?: string;
  courseType?: string;
  appCategories?: CourseCategory[];
}): SubjectLibraryChapterResolution {
  const {
    libraryData,
    subjectTitle,
    courseCategory,
    courseCategoryLabelEn,
    courseCategoryLabelBn,
    courseType,
    appCategories,
  } = params;

  const targetNorm = normalizeLibraryName(subjectTitle);
  if (!targetNorm) {
    return {
      matchedCategoryIds: [],
      matchedLibrarySubjects: [],
      chapters: [],
      hasLibrarySubjectMatch: false,
    };
  }

  const catMatch = findMatchingLibraryCategoriesForCourse({
    libraryCategories: libraryData.categories,
    courseCategory,
    courseCategoryLabelEn,
    courseCategoryLabelBn,
    courseType,
    appCategories,
  });

  const matchedCategoryIds = catMatch.matchedCategories.map((c) => c.id);
  const categorySet = new Set(matchedCategoryIds);

  let matchedLibrarySubjects =
    matchedCategoryIds.length > 0
      ? libraryData.subjects.filter(
          (s) =>
            categorySet.has(s.categoryId) &&
            normalizeLibraryName(s.normalizedName || s.name) === targetNorm
        )
      : [];

  if (matchedLibrarySubjects.length === 0 && matchedCategoryIds.length === 0) {
    matchedLibrarySubjects = libraryData.subjects.filter(
      (s) => normalizeLibraryName(s.normalizedName || s.name) === targetNorm
    );
  }

  if (matchedLibrarySubjects.length === 0) {
    return {
      matchedCategoryIds,
      matchedLibrarySubjects: [],
      chapters: [],
      hasLibrarySubjectMatch: false,
    };
  }

  const matchedSubjectIds = new Set(matchedLibrarySubjects.map((s) => s.id));
  const seenChapterKeys = new Set<string>();
  const chapters: ChapterLibraryChapter[] = [];

  libraryData.chapters
    .filter((ch) => matchedSubjectIds.has(ch.subjectId))
    .sort((a, b) => (a.number !== b.number ? a.number - b.number : a.name.localeCompare(b.name)))
    .forEach((ch) => {
      const dedupKey = `${ch.number}::${normalizeLibraryName(ch.normalizedName || ch.name)}`;
      if (seenChapterKeys.has(dedupKey)) return;
      seenChapterKeys.add(dedupKey);
      chapters.push(ch);
    });

  return {
    matchedCategoryIds,
    matchedLibrarySubjects,
    chapters,
    hasLibrarySubjectMatch: true,
  };
}

function normalizeBanglaDigits(str: string): string {
  const bn = '০১২৩৪৫৬৭৮৯';
  return str.replace(/[০-৯]/g, (d) => String(bn.indexOf(d)));
}

export function normalizeLectureComparableTitle(value: string): string {
  return normalizeBanglaDigits(normalizeLibraryName(value));
}

export function isDefaultLectureOptionAdded(
  existingLectures: ClassItem[],
  option: DefaultLectureOption
): boolean {
  if (option.lectureType === 'full') {
    return existingLectures.some((l) => isLectureItemFullLecture(l));
  }

  const targetNum = option.lectureNumber;
  const optionNorm = normalizeLectureComparableTitle(option.title);

  return existingLectures.some((lec) => {
    if (typeof targetNum === 'number' && lec.lectureNumber === targetNum) {
      return true;
    }
    const titleNorm = normalizeLectureComparableTitle(lec.titleBn || lec.title || '');
    const altTitleNorm = normalizeLectureComparableTitle(lec.title || lec.titleBn || '');
    if (titleNorm === optionNorm || altTitleNorm === optionNorm) {
      return true;
    }
    if (typeof targetNum === 'number') {
      const bnForm = `লেকচার ${targetNum}`;
      if (titleNorm === bnForm || altTitleNorm === bnForm) {
        return true;
      }
    }
    return false;
  });
}

export function isLectureDuplicateInChapter(params: {
  existingLectures: ClassItem[];
  queuedLectures: DraftLectureSelectionItem[];
  title: string;
  lectureType?: LectureType;
}): { isDuplicate: boolean; reason?: string } {
  const { existingLectures, queuedLectures, title, lectureType = 'regular' } = params;
  const cleanTitle = (title || '').trim();
  const norm = normalizeLectureComparableTitle(cleanTitle);

  const treatsAsFull =
    lectureType === 'full' || isLectureItemFullLecture({ title: cleanTitle, lectureType });

  if (treatsAsFull) {
    const existsSavedFull = existingLectures.some((l) => isLectureItemFullLecture(l));
    const existsQueuedFull = queuedLectures.some(
      (q) => q.lectureType === 'full' || isLectureItemFullLecture({ title: q.title, lectureType: q.lectureType })
    );
    if (existsSavedFull || existsQueuedFull) {
      return {
        isDuplicate: true,
        reason: 'Full Lecture is already added/selected in this chapter.',
      };
    }
  }

  const matchExisting = existingLectures.some((lec) => {
    const t1 = normalizeLectureComparableTitle(lec.titleBn || lec.title || '');
    const t2 = normalizeLectureComparableTitle(lec.title || lec.titleBn || '');
    return t1 === norm || t2 === norm;
  });
  if (matchExisting) {
    return {
      isDuplicate: true,
      reason: `"${cleanTitle}" already exists in this chapter.`,
    };
  }

  const matchQueued = queuedLectures.some(
    (q) => normalizeLectureComparableTitle(q.title) === norm
  );
  if (matchQueued) {
    return {
      isDuplicate: true,
      reason: `"${cleanTitle}" is already selected.`,
    };
  }

  return { isDuplicate: false };
}
