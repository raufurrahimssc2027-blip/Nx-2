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
import { normalizeChapterMatchKey } from './chapterOrderUtils';

export interface DraftCourseSubjectItem {
  id: string;
  title: string;
  titleBn?: string;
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
  hsc_commerce: ['hsc commerce', 'hsc business', 'hsc_commerce', 'hsc_business', 'এইচএসসি ব্যবসায়', 'এইচএসসি ব্যবসায়'],
  ssc_humanities: ['ssc humanities', 'ssc arts', 'ssc_humanities', 'ssc_arts', 'এসএসসি মানবিক'],
  ssc_commerce: ['ssc commerce', 'ssc business', 'ssc_commerce', 'ssc_business', 'এসএসসি ব্যবসায়', 'এসএসসি ব্যবসায়'],
  admission: ['admission', 'বিশ্ববিদ্যালয় ভর্তি', 'ভর্তি প্রস্তুতি'],
  class_6: ['class 6', 'class_6', '৬ষ্ঠ শ্রেণি', 'ষষ্ঠ শ্রেণি'],
  class_7: ['class 7', 'class_7', '৭ম শ্রেণি', 'সপ্তম শ্রেণি'],
  class_8: ['class 8', 'class_8', '৮ম শ্রেণি', 'অষ্টম শ্রেণি'],
  class_9: ['class 9', 'class_9', '৯ম শ্রেণি', 'নবম শ্রেণি', 'class 9-10', 'নবম-দশম', 'ssc'],
  class_10: ['class 10', 'class_10', '১০ম শ্রেণি', 'দশম শ্রেণি', 'class 9-10', 'নবম-দশম', 'ssc'],
  class_9_10: ['class 9-10', 'class_9_10', 'নবম-দশম', '৯ম-১০ম', 'ssc'],
  ssc_27: ['ssc 27', 'ssc 2027', 'ssc_27', 'এসএসসি ২৭', 'ssc', 'class 9-10', 'নবম-দশম'],
  ssc_28: ['ssc 28', 'ssc 2028', 'ssc_28', 'এসএসসি ২৮', 'ssc', 'class 9-10', 'নবম-দশম'],
  hsc_27: ['hsc 27', 'hsc 2027', 'hsc_27', 'এইচএসসি ২৭', 'hsc'],
  hsc_28: ['hsc 28', 'hsc 2028', 'hsc_28', 'এইচএসসি ২৮', 'hsc'],
  hsc: ['hsc', 'এইচএসসি', 'একাদশ-দ্বাদশ'],
  ssc: ['ssc', 'এসএসসি', 'class 9-10', 'নবম-দশম'],
};

export interface CourseCategoryMatchResult {
  matchedCategories: ChapterLibraryCategory[];
  matchQuality: 'exact' | 'broad' | 'none';
  displayCategoryLabel: string;
}

/**
 * Matches a Course's selected Category against the imported Chapter Library Categories.
 * Strictly prioritizes exact/slug/bilingual alias matches so e.g. "HSC Science" never mixes "SSC Science".
 */
export function findMatchingLibraryCategoriesForCourse(params: {
  libraryCategories: ChapterLibraryCategory[];
  courseCategory?: string;
  courseCategoryId?: string;
  courseCategoryName?: string;
  courseCategoryLabelEn?: string;
  courseCategoryLabelBn?: string;
  courseDivisionName?: string;
  courseType?: string;
  appCategories?: CourseCategory[];
}): CourseCategoryMatchResult {
  const {
    libraryCategories,
    courseCategory = '',
    courseCategoryId = '',
    courseCategoryName = '',
    courseCategoryLabelEn = '',
    courseCategoryLabelBn = '',
    courseDivisionName = '',
    appCategories = [],
  } = params;

  const matchedAppCat = appCategories.find(
    (c) =>
      (courseCategoryId && c.id === courseCategoryId) ||
      (courseCategory && (c.slug === courseCategory || c.id === courseCategory)) ||
      (courseCategoryName && normalizeChapterMatchKey(c.name || c.nameEn || c.nameBn) === normalizeChapterMatchKey(courseCategoryName)) ||
      (courseCategoryLabelEn && normalizeChapterMatchKey(c.nameEn) === normalizeChapterMatchKey(courseCategoryLabelEn)) ||
      (courseCategoryLabelBn && normalizeChapterMatchKey(c.nameBn) === normalizeChapterMatchKey(courseCategoryLabelBn))
  );

  const displayCategoryLabel =
    (matchedAppCat?.name || matchedAppCat?.nameEn || courseCategoryName || courseCategoryLabelEn || matchedAppCat?.nameBn || courseCategoryLabelBn || courseCategory || '').trim() ||
    'Course Category';

  if (!Array.isArray(libraryCategories) || libraryCategories.length === 0) {
    return { matchedCategories: [], matchQuality: 'none', displayCategoryLabel };
  }

  const rawCandidates = [
    courseCategoryId,
    courseCategory,
    courseCategoryName,
    courseCategoryLabelEn,
    courseCategoryLabelBn,
    matchedAppCat?.slug,
    matchedAppCat?.id,
    matchedAppCat?.name,
    matchedAppCat?.nameEn,
    matchedAppCat?.nameBn,
  ]
    .map((v) => String(v || '').trim())
    .filter((v) => v && v.toLowerCase() !== 'uncategorized');

  // If course also has a division (e.g. SSC 27 + Science), add combined alias candidates (SSC Science)
  const divClean = String(courseDivisionName || '').trim().toLowerCase();
  if (divClean) {
    const baseJoined = rawCandidates.join(' ').toLowerCase();
    const isSci = /sci|বিজ্ঞান/.test(divClean);
    const isCom = /com|bus|ব্যবসা|বাণিজ্য/.test(divClean);
    const isHum = /hum|art|মানবিক/.test(divClean);
    const isSsc = /ssc|class[_\s-]*(9|10)|নবম|দশম|এসএসসি/.test(baseJoined);
    const isHsc = /hsc|class[_\s-]*(11|12)|একাদশ|দ্বাদশ|এইচএসসি/.test(baseJoined);
    if (isSsc && isSci) rawCandidates.push('ssc_science');
    if (isSsc && isCom) rawCandidates.push('ssc_commerce');
    if (isSsc && isHum) rawCandidates.push('ssc_humanities');
    if (isHsc && isSci) rawCandidates.push('hsc_science');
    if (isHsc && isCom) rawCandidates.push('hsc_commerce');
    if (isHsc && isHum) rawCandidates.push('hsc_humanities');
  }

  const exactNormSet = new Set<string>();
  const slugSet = new Set<string>();

  for (const cand of rawCandidates) {
    const norm = normalizeChapterMatchKey(cand);
    const slug = toSlugKey(cand.normalize('NFC'));
    if (norm) exactNormSet.add(norm);
    if (slug) slugSet.add(slug);

    // Add known bilingual aliases only when matching canonical key
    const aliasGroup = CANONICAL_CATEGORY_ALIASES[slug] || CANONICAL_CATEGORY_ALIASES[norm];
    if (aliasGroup) {
      aliasGroup.forEach((a) => {
        exactNormSet.add(normalizeChapterMatchKey(a));
        slugSet.add(toSlugKey(a.normalize('NFC')));
      });
    }
  }

  const exactMatches = libraryCategories.filter((libCat) => {
    const libNorm = normalizeChapterMatchKey(libCat.normalizedName || libCat.name);
    const libSlug = toSlugKey(String(libCat.name || '').normalize('NFC'));
    return exactNormSet.has(libNorm) || (libSlug !== '' && slugSet.has(libSlug));
  });

  if (exactMatches.length > 0) {
    return { matchedCategories: exactMatches, matchQuality: 'exact', displayCategoryLabel };
  }

  // Fallback broad word match (e.g. Course is "HSC Science", Library only imported "HSC")
  const broadMatches = libraryCategories.filter((libCat) => {
    const libNorm = normalizeLibraryName(libCat.normalizedName || libCat.name);
    if (!libNorm || libNorm.length < 2) return false;
    return Array.from(exactNormSet).some((candNorm) => {
      if (!candNorm || candNorm.length < 2) return false;
      const candWords = candNorm.split(/[\s_-]+/).filter(Boolean);
      const libWords = libNorm.split(/[\s_-]+/).filter(Boolean);
      // Only treat as broad match when all words of the shorter name appear in the longer name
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
  librarySubjectId?: string;
  queuedSubjects?: DraftCourseSubjectItem[];
}): {
  existsSaved: boolean;
  existsQueued: boolean;
  existingSubject?: Subject;
  queuedItem?: DraftCourseSubjectItem;
} {
  const { existingSubjects = [], subjectTitle, librarySubjectId, queuedSubjects = [] } = params;
  const norm = normalizeLibraryName(subjectTitle);
  const cleanLibId = String(librarySubjectId || '').trim();
  if (!norm && !cleanLibId) {
    return { existsSaved: false, existsQueued: false };
  }

  const existingSubject = existingSubjects.find(
    (s) =>
      (cleanLibId && (s.librarySubjectId === cleanLibId || s.id === cleanLibId)) ||
      (norm &&
        (normalizeLibraryName(s.title || s.titleBn || '') === norm ||
          normalizeLibraryName(s.titleBn || s.title || '') === norm))
  );

  const queuedItem = queuedSubjects.find(
    (q) =>
      (cleanLibId && q.librarySubjectId === cleanLibId) ||
      (norm && normalizeLibraryName(q.title) === norm)
  );

  return {
    existsSaved: Boolean(existingSubject),
    existsQueued: Boolean(queuedItem),
    existingSubject,
    queuedItem,
  };
}

/**
 * Merges selected Library subjects and/or manual subjects into a Course cleanly.
 * Strictly additive: preserves all existing Subject IDs, Chapters, Lectures, Videos, PDFs, Slides, and Resources.
 * Generates fresh course-local Subject IDs (`sub_*`) so the shared Library remains untouched and reusable.
 */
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
    const cleanLibSubId = String(draft.librarySubjectId || '').trim();
    const duplicateExists = cloned.some(
      (s) =>
        (cleanLibSubId && (s.librarySubjectId === cleanLibSubId || s.id === cleanLibSubId)) ||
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
    const cleanTitleBn = (draft.titleBn || '').trim().replace(/\s+/g, ' ');

    const createdSub = buildSafeSubject({
      id: newId,
      courseId,
      title: cleanTitle,
      titleBn: cleanTitleBn || cleanTitle,
      iconName: 'BookOpen',
      order: nextOrder,
      sortOrder: nextOrder,
      ...(cleanLibSubId ? { librarySubjectId: cleanLibSubId } : {}),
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

/**
 * Resolves the imported Library Chapters belonging strictly to a specific Subject in a Course.
 * Never returns chapters from unrelated subjects.
 */
export function resolveLibraryChaptersForCourseSubject(params: {
  libraryData: ExistingChapterLibraryData;
  subjectTitle: string;
  courseCategory?: string;
  courseCategoryId?: string;
  courseCategoryName?: string;
  courseCategoryLabelEn?: string;
  courseCategoryLabelBn?: string;
  courseDivisionName?: string;
  courseType?: string;
  appCategories?: CourseCategory[];
}): SubjectLibraryChapterResolution {
  const {
    libraryData,
    subjectTitle,
    courseCategory,
    courseCategoryId,
    courseCategoryName,
    courseCategoryLabelEn,
    courseCategoryLabelBn,
    courseDivisionName,
    courseType,
    appCategories,
  } = params;

  const targetNorm = normalizeChapterMatchKey(subjectTitle);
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
    courseCategoryId,
    courseCategoryName,
    courseCategoryLabelEn,
    courseCategoryLabelBn,
    courseDivisionName,
    courseType,
    appCategories,
  });

  const matchedCategoryIds = catMatch.matchedCategories.map((c) => c.id);
  const categorySet = new Set(matchedCategoryIds);

  // First try exact Subject name inside matched Course Category (NFC-normalized)
  let matchedLibrarySubjects =
    matchedCategoryIds.length > 0
      ? libraryData.subjects.filter(
          (s) =>
            categorySet.has(s.categoryId) &&
            normalizeChapterMatchKey(s.normalizedName || s.name) === targetNorm
        )
      : [];

  // If Course Category wasn't matched (or subject was imported under another category label like SSC Science),
  // match exact Subject title only (still never matching any other Subject!)
  if (matchedLibrarySubjects.length === 0 && matchedCategoryIds.length === 0) {
    matchedLibrarySubjects = libraryData.subjects.filter(
      (s) => normalizeChapterMatchKey(s.normalizedName || s.name) === targetNorm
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
