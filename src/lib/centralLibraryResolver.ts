/**
 * Pure runtime resolver connecting a Course to its assigned Category/Division
 * Central Chapter Library while strictly protecting course-specific content,
 * media URLs, and student progress IDs.
 *
 * ZERO Firebase imports — safe for Node unit tests and React `useMemo`.
 */
import type {
  CentralLibraryBundle,
  CentralLibraryChapter,
  CentralLibraryLecture,
  CentralLibrarySubject,
  Chapter,
  ClassItem,
  ClassSlide,
  Course,
  CourseCategory,
  Subject,
} from '../types';
import {
  buildCentralLibraryId,
  findCourseCategory,
  findCourseDivision,
} from './categoryService';
import {
  normalizeChapterMatchKey,
  normalizeChapterSerial,
  sortChaptersByOrder,
  stripChapterNumberPrefix,
} from './chapterOrderUtils';
import { sortChapterLectures } from './learnLibraryUtils';
import { normalizeCentralLibraryKey } from './centralLibraryParser';

/**
 * Resolves the deterministic Central Library ID for a course.
 *
 * Strict isolation rules:
 * - Two courses in the same Category + Division resolve to the exact same `libraryId`.
 * - If the Category has `hasDivisions === true` and the course has no matching Division,
 *   returns `null` so it never leaks another division's or category-level library.
 * - If the Category has `hasDivisions === false`, returns `clib_cat_<categoryId>`.
 * - When `categories` haven't loaded yet, falls back safely to explicit `course.libraryId`
 *   (or derives from `course.categoryId` + `course.divisionId`).
 */
export function resolveCourseLibraryId(
  course: Course | null | undefined,
  categories: ReadonlyArray<CourseCategory> = []
): string | null {
  if (!course) return null;

  if (categories.length > 0) {
    const matchedCat = findCourseCategory(course, categories);
    if (matchedCat) {
      if (matchedCat.hasDivisions) {
        const matchedDiv = findCourseDivision(course, matchedCat);
        if (!matchedDiv) return null;
        return buildCentralLibraryId(matchedCat.id, matchedDiv.id);
      }
      return buildCentralLibraryId(matchedCat.id, null);
    }
  }

  const explicitLibId = String(course.libraryId || '').trim();
  if (explicitLibId) return explicitLibId;

  const explicitCatId = String(course.categoryId || '').trim();
  if (!explicitCatId) return null;
  const explicitDivId = String(course.divisionId || '').trim() || null;
  return buildCentralLibraryId(explicitCatId, explicitDivId);
}

function subjectMatchKeys(title?: string | null, titleBn?: string | null): string[] {
  const out = new Set<string>();
  for (const raw of [title, titleBn]) {
    if (!raw) continue;
    const k1 = normalizeCentralLibraryKey(raw);
    const k2 = normalizeChapterMatchKey(raw);
    if (k1) out.add(k1);
    if (k2) out.add(k2);
  }
  return Array.from(out);
}

function chapterMatchKeys(title?: string | null, titleBn?: string | null): {
  exact: string[];
  stripped: string[];
} {
  const exact = new Set<string>();
  const stripped = new Set<string>();
  for (const raw of [title, titleBn]) {
    if (!raw) continue;
    const k1 = normalizeCentralLibraryKey(raw);
    const k2 = normalizeChapterMatchKey(raw);
    if (k1) exact.add(k1);
    if (k2) exact.add(k2);
    const s = normalizeChapterMatchKey(stripChapterNumberPrefix(raw));
    if (s.length >= 2) stripped.add(s);
  }
  return { exact: Array.from(exact), stripped: Array.from(stripped) };
}

function mergeLectureWithCourseOverride(
  courseId: string,
  subjectId: string,
  chapterId: string,
  libLec: CentralLibraryLecture,
  courseLec: ClassItem | undefined
): ClassItem {
  const libSlides: ClassSlide[] = Array.isArray(libLec.slides) ? libLec.slides : [];
  const libPrimarySlide: ClassSlide | null = libSlides.length > 0 ? libSlides[0] : null;

  if (!courseLec) {
    return {
      id: libLec.id,
      courseId,
      subjectId,
      chapterId,
      libraryLectureId: libLec.id,
      isCentralLibraryPlaceholder: true,
      title: libLec.title,
      titleBn: libLec.titleBn || libLec.title,
      description: libLec.description || '',
      descriptionBn: libLec.description || '',
      durationMinutes: libLec.durationMinutes,
      order: Math.max(1, libLec.sortOrder || 1),
      videoUrl: libLec.videoUrl || '',
      sourceType: libLec.sourceType || 'youtube',
      sources: Array.isArray(libLec.sources) ? libLec.sources : [],
      pdfFiles: Array.isArray(libLec.pdfFiles) ? libLec.pdfFiles : [],
      slides: libSlides,
      slide: libPrimarySlide,
      resources: Array.isArray(libLec.resources) ? libLec.resources : [],
      isDemo: Boolean(libLec.isDemo),
      ...(libLec.lectureNumber !== undefined ? { lectureNumber: libLec.lectureNumber } : {}),
      ...(libLec.lectureType ? { lectureType: libLec.lectureType } : {}),
      createdAt: libLec.createdAt,
      updatedAt: libLec.updatedAt,
    };
  }

  // Course-specific content ALWAYS wins over shared library defaults.
  // Keep `courseLec.id` untouched so `completedClassIds` and `users/{uid}/progress` stay intact!
  const hasCourseVideo = Boolean(courseLec.videoUrl && courseLec.videoUrl.trim());
  const hasCourseSources = Array.isArray(courseLec.sources) && courseLec.sources.length > 0;
  const hasCoursePdfs = Array.isArray(courseLec.pdfFiles) && courseLec.pdfFiles.length > 0;
  const hasCourseSlides =
    (Array.isArray(courseLec.slides) && courseLec.slides.length > 0) ||
    Boolean(courseLec.slide && (courseLec.slide.url || courseLec.slide.slideUrl));
  const hasCourseResources = Array.isArray(courseLec.resources) && courseLec.resources.length > 0;

  return {
    ...courseLec,
    courseId: courseLec.courseId || courseId,
    subjectId,
    chapterId,
    libraryLectureId: libLec.id,
    isCentralLibraryPlaceholder: false,
    // Keep course custom title if set, otherwise shared title
    title: (courseLec.title || '').trim() || libLec.title,
    titleBn: (courseLec.titleBn || '').trim() || libLec.titleBn || libLec.title,
    description: (courseLec.description || '').trim() || libLec.description || '',
    descriptionBn: (courseLec.descriptionBn || '').trim() || libLec.description || '',
    durationMinutes:
      courseLec.durationMinutes !== undefined ? courseLec.durationMinutes : libLec.durationMinutes,
    order: libLec.sortOrder > 0 ? libLec.sortOrder : courseLec.order,
    videoUrl: hasCourseVideo ? courseLec.videoUrl : libLec.videoUrl || '',
    sourceType: hasCourseVideo ? courseLec.sourceType : libLec.sourceType || courseLec.sourceType || 'youtube',
    sources: hasCourseSources ? courseLec.sources : Array.isArray(libLec.sources) ? libLec.sources : [],
    pdfFiles: hasCoursePdfs ? courseLec.pdfFiles : Array.isArray(libLec.pdfFiles) ? libLec.pdfFiles : [],
    slides: hasCourseSlides ? courseLec.slides : libSlides,
    slide: hasCourseSlides ? courseLec.slide : libPrimarySlide,
    resources: hasCourseResources
      ? courseLec.resources
      : Array.isArray(libLec.resources)
      ? libLec.resources
      : [],
    isDemo: courseLec.isDemo !== undefined ? courseLec.isDemo : Boolean(libLec.isDemo),
    lectureNumber:
      courseLec.lectureNumber !== undefined ? courseLec.lectureNumber : libLec.lectureNumber,
    lectureType: courseLec.lectureType || libLec.lectureType,
  };
}

function getCourseChapterLectures(chapter: Chapter): ClassItem[] {
  if (Array.isArray(chapter.lectures) && chapter.lectures.length > 0) return chapter.lectures;
  if (Array.isArray(chapter.classes) && chapter.classes.length > 0) return chapter.classes;
  return [];
}

/**
 * Pure, non-mutating resolver that enriches a course's existing/selected embedded
 * curriculum (course-specific URLs, slides, PDFs, legacy items) using its active
 * Central Library without ever auto-adding unselected subjects or chapters.
 *
 * - Never writes or persists anything back to `courses/{id}`.
 * - Never auto-injects subjects or chapters that the admin has not added to the course.
 * - Ignores inactive (`active !== true`) libraries or items so partial/failed imports
 *   never leak to students.
 * - Preserves all existing course subject/chapter/lecture IDs, manual subject order,
 *   and course-only subjects/chapters so student progress and MCQ links remain 100% intact.
 * - Aligns matched chapter serial numbers (`chapterNumber` / `order`) to the library.
 */
export function resolveCourseWithCentralLibrary(
  course: Course | null | undefined,
  bundle: CentralLibraryBundle | null | undefined
): Course | null {
  if (!course) return null;
  if (!bundle || !bundle.library || bundle.library.active !== true) {
    return course;
  }

  const rawCourseSubjects = Array.isArray(course.subjects) ? course.subjects : [];
  if (rawCourseSubjects.length === 0) {
    return course;
  }

  const libraryId = bundle.library.id;
  const activeLibSubjects = bundle.subjects
    .filter((s) => s.libraryId === libraryId && s.active === true)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  if (activeLibSubjects.length === 0) {
    return course;
  }

  const activeLibChapters = bundle.chapters.filter(
    (c) => c.libraryId === libraryId && c.active === true
  );
  const activeLibLectures = bundle.lectures.filter(
    (l) => l.libraryId === libraryId && l.active === true
  );

  const libChapsBySub = new Map<string, CentralLibraryChapter[]>();
  for (const ch of activeLibChapters) {
    const list = libChapsBySub.get(ch.subjectId);
    if (list) list.push(ch);
    else libChapsBySub.set(ch.subjectId, [ch]);
  }

  const libLecsByChap = new Map<string, CentralLibraryLecture[]>();
  for (const lec of activeLibLectures) {
    const list = libLecsByChap.get(lec.chapterId);
    if (list) list.push(lec);
    else libLecsByChap.set(lec.chapterId, [lec]);
  }

  const usedLibSubjectIds = new Set<string>();

  const findMatchingLibrarySubject = (
    courseSub: Subject
  ): { libSub: CentralLibrarySubject; matchedById: boolean } | undefined => {
    // 1. Explicit link or identical ID
    const byId = activeLibSubjects.find(
      (s) =>
        !usedLibSubjectIds.has(s.id) &&
        ((courseSub.librarySubjectId && courseSub.librarySubjectId === s.id) ||
          courseSub.id === s.id)
    );
    if (byId) return { libSub: byId, matchedById: true };

    // 2. Normalized name match (NFC-safe, English/Bengali)
    const courseKeys = new Set(subjectMatchKeys(courseSub.title, courseSub.titleBn));
    if (courseKeys.size === 0) return undefined;
    const byName = activeLibSubjects.find((s) => {
      if (usedLibSubjectIds.has(s.id)) return false;
      return subjectMatchKeys(s.name, s.nameBn).some((k) => courseKeys.has(k));
    });
    return byName ? { libSub: byName, matchedById: false } : undefined;
  };

  const mergedSubjects: Subject[] = [];

  for (const courseSub of rawCourseSubjects) {
    const rawCourseChapters: Chapter[] =
      Array.isArray(courseSub.chapters) && courseSub.chapters.length > 0
        ? courseSub.chapters
        : Array.isArray(courseSub.classes) && courseSub.classes.length > 0
        ? [
            {
              id: `default_chap_${courseSub.id}`,
              subjectId: courseSub.id,
              title: courseSub.title || courseSub.titleBn || 'Chapter',
              titleBn: courseSub.titleBn || courseSub.title || 'অধ্যায়',
              order: 1,
              lectures: courseSub.classes,
            },
          ]
        : [];

    const matchedSub = findMatchingLibrarySubject(courseSub);
    if (!matchedSub) {
      const sortedExtraChaps = sortChaptersByOrder(
        rawCourseChapters.map((ch) => {
          const lecs = sortChapterLectures(getCourseChapterLectures(ch));
          return {
            ...ch,
            subjectId: courseSub.id,
            lectures: lecs,
            classes: lecs,
            classesCount: lecs.length,
          };
        })
      );
      const flat =
        sortedExtraChaps.length > 0
          ? sortedExtraChaps.flatMap((c) => getCourseChapterLectures(c))
          : courseSub.classes || [];
      mergedSubjects.push({
        ...courseSub,
        courseId: course.id,
        chaptersCount: sortedExtraChaps.length,
        classesCount: flat.length,
        chapters: sortedExtraChaps,
        classes: flat,
      });
      continue;
    }

    const { libSub } = matchedSub;
    usedLibSubjectIds.add(libSub.id);

    const libChaps = [...(libChapsBySub.get(libSub.id) || [])].sort(
      (a, b) => a.number - b.number || a.sortOrder - b.sortOrder
    );
    const usedLibChapterIds = new Set<string>();

    const findMatchingLibraryChapter = (
      courseChap: Chapter
    ): { libChap: CentralLibraryChapter; matchedByIdOrName: boolean } | undefined => {
      // 1. Explicit libraryChapterId or exact ID
      const byId = libChaps.find(
        (lc) =>
          !usedLibChapterIds.has(lc.id) &&
          ((courseChap.libraryChapterId && courseChap.libraryChapterId === lc.id) ||
            courseChap.id === lc.id)
      );
      if (byId) return { libChap: byId, matchedByIdOrName: true };

      const cKeys = chapterMatchKeys(courseChap.title, courseChap.titleBn);
      const cExact = new Set(cKeys.exact);
      const cStripped = new Set(cKeys.stripped);

      // 2. Exact or stripped NFC name match
      const byName = libChaps.find((lc) => {
        if (usedLibChapterIds.has(lc.id)) return false;
        const lKeys = chapterMatchKeys(lc.name, lc.nameBn);
        return (
          lKeys.exact.some((k) => cExact.has(k) || cStripped.has(k)) ||
          lKeys.stripped.some((k) => cStripped.has(k) || cExact.has(k))
        );
      });
      if (byName) return { libChap: byName, matchedByIdOrName: true };

      // 3. Explicit chapterNumber match when course chapter is unlinked to another library chapter
      const courseNum = normalizeChapterSerial(courseChap.chapterNumber);
      if (!courseChap.libraryChapterId && courseNum !== null) {
        const byNum = libChaps.find(
          (lc) =>
            !usedLibChapterIds.has(lc.id) && normalizeChapterSerial(lc.number) === courseNum
        );
        if (byNum) return { libChap: byNum, matchedByIdOrName: false };
      }

      return undefined;
    };

    const mergedChapters: Chapter[] = [];

    for (const courseChap of rawCourseChapters) {
      const rawCourseLecs = getCourseChapterLectures(courseChap);
      const matchedChap = findMatchingLibraryChapter(courseChap);

      if (!matchedChap) {
        const extraLecs = sortChapterLectures(rawCourseLecs);
        mergedChapters.push({
          ...courseChap,
          subjectId: courseSub.id,
          lectures: extraLecs,
          classes: extraLecs,
          classesCount: extraLecs.length,
        });
        continue;
      }

      const { libChap, matchedByIdOrName } = matchedChap;
      usedLibChapterIds.add(libChap.id);

      const usedCourseLecIds = new Set<string>();
      const findMatchingCourseLecture = (libLec: CentralLibraryLecture): ClassItem | undefined => {
        const byId = rawCourseLecs.find(
          (l) =>
            !usedCourseLecIds.has(l.id) &&
            (l.libraryLectureId === libLec.id || l.id === libLec.id)
        );
        if (byId) return byId;

        const libNorm = normalizeCentralLibraryKey(libLec.normalizedTitle || libLec.title);
        const byTitle = rawCourseLecs.find(
          (l) =>
            !usedCourseLecIds.has(l.id) &&
            (normalizeCentralLibraryKey(l.title) === libNorm ||
              normalizeCentralLibraryKey(l.titleBn) === libNorm)
        );
        if (byTitle) return byTitle;

        if (typeof libLec.lectureNumber === 'number' && libLec.lectureNumber >= 1) {
          return rawCourseLecs.find(
            (l) =>
              !usedCourseLecIds.has(l.id) &&
              !l.libraryLectureId &&
              l.lectureNumber === libLec.lectureNumber &&
              (l.lectureType || 'regular') === (libLec.lectureType || 'regular')
          );
        }
        return undefined;
      };

      const libLecs = [...(libLecsByChap.get(libChap.id) || [])].sort(
        (a, b) => a.sortOrder - b.sortOrder
      );

      const mergedLecs: ClassItem[] = [];
      for (const libLec of libLecs) {
        const courseLec = findMatchingCourseLecture(libLec);
        if (courseLec) usedCourseLecIds.add(courseLec.id);
        mergedLecs.push(
          mergeLectureWithCourseOverride(
            course.id,
            courseSub.id,
            courseChap.id,
            libLec,
            courseLec
          )
        );
      }

      // Preserve course-only lectures not in the central library
      for (const extraLec of rawCourseLecs) {
        if (!usedCourseLecIds.has(extraLec.id)) {
          mergedLecs.push({
            ...extraLec,
            courseId: extraLec.courseId || course.id,
            subjectId: courseSub.id,
            chapterId: courseChap.id,
          });
        }
      }

      const orderedLecs = sortChapterLectures(mergedLecs);
      const resolvedTitle = matchedByIdOrName
        ? libChap.name
        : (courseChap.title || '').trim() || libChap.name;
      const hasDistinctCourseTitleBn =
        Boolean((courseChap.titleBn || '').trim()) && courseChap.titleBn !== courseChap.title;
      const resolvedTitleBn = hasDistinctCourseTitleBn
        ? courseChap.titleBn!
        : matchedByIdOrName
        ? libChap.nameBn || courseChap.titleBn || libChap.name
        : (courseChap.titleBn || '').trim() || resolvedTitle;

      mergedChapters.push({
        ...courseChap,
        id: courseChap.id,
        subjectId: courseSub.id,
        title: resolvedTitle,
        titleBn: resolvedTitleBn,
        order: libChap.number,
        chapterNumber: libChap.number,
        libraryChapterId: libChap.id,
        classesCount: orderedLecs.length,
        lectures: orderedLecs,
        classes: orderedLecs,
        isDemo: courseChap.isDemo || orderedLecs.some((l) => l.isDemo),
      });
    }

    const sortedChapters = sortChaptersByOrder(mergedChapters);
    const flattenedClasses = sortedChapters.flatMap((c) => c.lectures || []);
    const hasDistinctCourseSubTitleBn =
      Boolean((courseSub.titleBn || '').trim()) && courseSub.titleBn !== courseSub.title;

    mergedSubjects.push({
      ...courseSub,
      id: courseSub.id,
      courseId: course.id,
      title: (courseSub.title || '').trim() || libSub.name,
      titleBn: hasDistinctCourseSubTitleBn
        ? courseSub.titleBn!
        : libSub.nameBn || courseSub.titleBn || libSub.name,
      iconName: courseSub.iconName || libSub.iconName || 'BookOpen',
      order: courseSub.order,
      sortOrder: courseSub.sortOrder ?? courseSub.order,
      librarySubjectId: libSub.id,
      isCentralLibraryPlaceholder: false,
      chaptersCount: sortedChapters.length,
      classesCount: flattenedClasses.length,
      chapters: sortedChapters,
      classes: flattenedClasses,
    });
  }

  let totalClasses = 0;
  let totalSlides = 0;
  for (const sub of mergedSubjects) {
    totalClasses += sub.classes.length;
    for (const cls of sub.classes) {
      if (Array.isArray(cls.slides) && cls.slides.length > 0) totalSlides += cls.slides.length;
      else if (cls.slide && (cls.slide.url || cls.slide.slideUrl)) totalSlides += 1;
    }
  }

  return {
    ...course,
    libraryId,
    subjects: mergedSubjects,
    subjectsCount: mergedSubjects.length,
    classesCount: totalClasses,
    slidesCount: totalSlides,
  };
}
