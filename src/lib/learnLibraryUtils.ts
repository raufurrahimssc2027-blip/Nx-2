import { Chapter, ClassItem, ClassSlide, Course, Language, Subject } from '../types';
import { isLectureItemFullLecture } from './smartCourseUploadPlanner';
import { sortChaptersByOrder } from './chapterOrderUtils';

export interface WatchHistoryItem {
  classId: string;
  courseId: string;
  classTitle: string;
  subjectTitle: string;
  chapterTitle: string;
  timestamp: number;
}

export interface ContinueLearningEntry {
  cls: ClassItem;
  courseId: string;
  classTitle: string;
  subjectId: string;
  subjectTitle: string;
  chapterId: string;
  chapterTitle: string;
}

export interface ProgressStats {
  total: number;
  completed: number;
  percentage: number;
}

export function getLocalizedTitle(
  item: { title?: string; titleBn?: string } | null | undefined,
  language: Language,
  fallback = ''
): string {
  if (!item) return fallback;
  const primary = language === 'bn' ? item.titleBn : item.title;
  const secondary = language === 'bn' ? item.title : item.titleBn;
  return (primary || secondary || fallback).trim();
}

export function getSortedSubjects(course: Course | null | undefined): Subject[] {
  if (!course || !Array.isArray(course.subjects)) return [];
  return course.subjects
    .map((subject, index) => ({ subject, index }))
    .sort((a, b) => {
      const orderA =
        typeof a.subject.sortOrder === 'number'
          ? a.subject.sortOrder
          : typeof a.subject.order === 'number'
          ? a.subject.order
          : a.index;
      const orderB =
        typeof b.subject.sortOrder === 'number'
          ? b.subject.sortOrder
          : typeof b.subject.order === 'number'
          ? b.subject.order
          : b.index;
      if (orderA !== orderB) return orderA - orderB;
      return a.index - b.index;
    })
    .map((entry) => entry.subject);
}

export function getDefaultChapterId(subjectId: string): string {
  return `default_chap_${subjectId}`;
}

export function getSubjectChapters(
  subject: Subject | null | undefined,
  language: Language
): Chapter[] {
  if (!subject) return [];

  if (Array.isArray(subject.chapters) && subject.chapters.length > 0) {
    return sortChaptersByOrder(subject.chapters);
  }

  // Preserve backward compatibility when a subject stores flat legacy `classes`
  if (Array.isArray(subject.classes) && subject.classes.length > 0) {
    return [
      {
        id: getDefaultChapterId(subject.id),
        subjectId: subject.id,
        title: language === 'bn' ? 'অধ্যায় ১' : 'Chapter 1',
        titleBn: 'অধ্যায় ১',
        order: 1,
        lectures: subject.classes,
      },
    ];
  }

  return [];
}

export function getChapterLectures(chapter: Chapter | null | undefined): ClassItem[] {
  if (!chapter) return [];
  const raw = Array.isArray(chapter.lectures)
    ? chapter.lectures
    : Array.isArray(chapter.classes)
    ? chapter.classes
    : [];

  const seen = new Set<string>();
  const unique: ClassItem[] = [];
  for (const lecture of raw) {
    if (!lecture?.id || seen.has(lecture.id)) continue;
    seen.add(lecture.id);
    unique.push(lecture);
  }
  return unique;
}

export function isFullLectureItem(
  lecture: Partial<Pick<ClassItem, 'lectureType' | 'title' | 'titleBn'>> | null | undefined
): boolean {
  if (!lecture) return false;
  if (isLectureItemFullLecture(lecture)) return true;

  const candidates = [lecture.title || '', lecture.titleBn || '']
    .map((text) => text.trim().toLowerCase().replace(/\s+/g, ' '))
    .filter(Boolean);

  return candidates.some((text) => {
    const compact = text.replace(/[-_]/g, ' ').replace(/\s+/g, ' ');
    return (
      compact === 'full lecture' ||
      compact === 'fulllecture' ||
      compact === 'full chapter lecture' ||
      compact === 'সম্পূর্ণ লেকচার' ||
      compact.startsWith('full lecture ') ||
      compact.startsWith('full chapter lecture ') ||
      compact.startsWith('সম্পূর্ণ লেকচার ') ||
      compact.startsWith('সম্পূর্ণ লেকচার:') ||
      compact.startsWith('সম্পূর্ণ লেকচার -') ||
      compact.startsWith('সম্পূর্ণ লেকচার —')
    );
  });
}

/**
 * Ensures Full Lecture items always appear first while preserving
 * the exact existing order of all regular and custom lectures.
 */
export function sortChapterLectures(lectures: ClassItem[]): ClassItem[] {
  if (lectures.length <= 1) return [...lectures];
  const fullLectures: ClassItem[] = [];
  const regularLectures: ClassItem[] = [];

  for (const lecture of lectures) {
    if (isFullLectureItem(lecture)) {
      fullLectures.push(lecture);
    } else {
      regularLectures.push(lecture);
    }
  }

  return [...fullLectures, ...regularLectures];
}

export function getLectureSlides(cls: ClassItem): ClassSlide[] {
  const list =
    Array.isArray(cls.slides) && cls.slides.length > 0
      ? cls.slides
      : cls.slide
      ? [cls.slide]
      : [];
  return list.filter((s) => Boolean(s && (s.url?.trim() || s.slideUrl?.trim())));
}

export function getLecturePdfCount(cls: ClassItem): number {
  if (!Array.isArray(cls.pdfFiles)) return 0;
  return cls.pdfFiles.filter((p) => Boolean(p && p.enabled !== false && p.url?.trim())).length;
}

export function getLectureResourceCount(cls: ClassItem): number {
  if (!Array.isArray(cls.resources)) return 0;
  return cls.resources.filter((r) => Boolean(r && r.enabled !== false && r.url?.trim())).length;
}

export function computeLectureProgress(
  lectures: ClassItem[],
  completedClassIdSet: ReadonlySet<string>
): ProgressStats {
  const total = lectures.length;
  let completed = 0;
  for (const lecture of lectures) {
    if (completedClassIdSet.has(lecture.id)) {
      completed += 1;
    }
  }
  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;
  return { total, completed, percentage };
}

export function computeSubjectProgress(
  subject: Subject,
  completedClassIdSet: ReadonlySet<string>,
  language: Language
): ProgressStats & { chapterCount: number } {
  const chapters = getSubjectChapters(subject, language);
  let total = 0;
  let completed = 0;

  for (const chapter of chapters) {
    const lectures = getChapterLectures(chapter);
    total += lectures.length;
    for (const lecture of lectures) {
      if (completedClassIdSet.has(lecture.id)) {
        completed += 1;
      }
    }
  }

  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;
  return { total, completed, percentage, chapterCount: chapters.length };
}

export function computeCourseProgress(
  course: Course | null | undefined,
  completedClassIdSet: ReadonlySet<string>,
  language: Language
): ProgressStats {
  if (!course) return { total: 0, completed: 0, percentage: 0 };
  let total = 0;
  let completed = 0;

  for (const subject of course.subjects || []) {
    const chapters = getSubjectChapters(subject, language);
    for (const chapter of chapters) {
      const lectures = getChapterLectures(chapter);
      total += lectures.length;
      for (const lecture of lectures) {
        if (completedClassIdSet.has(lecture.id)) {
          completed += 1;
        }
      }
    }
  }

  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;
  return { total, completed, percentage };
}

export function recordLectureWatchHistory(params: {
  uid?: string | null;
  cls: ClassItem;
  courseId: string;
  subjectTitle: string;
  chapterTitle: string;
  language: Language;
}): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const storageKey = `nexora_watch_history_${params.uid || 'guest'}`;
    const historyData: WatchHistoryItem = {
      classId: params.cls.id,
      courseId: params.courseId,
      classTitle: getLocalizedTitle(params.cls, params.language, params.cls.title),
      subjectTitle: params.subjectTitle,
      chapterTitle: params.chapterTitle,
      timestamp: Date.now(),
    };
    window.localStorage.setItem(storageKey, JSON.stringify(historyData));
  } catch (err) {
    console.warn('Watch history update notice:', err);
  }
}

export function readContinueLearningItem(
  course: Course | null | undefined,
  uid: string | null | undefined,
  language: Language
): ContinueLearningEntry | null {
  if (!course || !uid) return null;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const storageKey = `nexora_watch_history_${uid}`;
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;

    const historyData = JSON.parse(raw) as WatchHistoryItem;
    if (!historyData?.classId || historyData.courseId !== course.id) return null;

    for (const subject of course.subjects || []) {
      const subjectTitle = getLocalizedTitle(subject, language);
      const chapters = getSubjectChapters(subject, language);
      for (const chapter of chapters) {
        const chapterTitle = getLocalizedTitle(chapter, language);
        const found = getChapterLectures(chapter).find((l) => l.id === historyData.classId);
        if (found) {
          return {
            cls: found,
            courseId: course.id,
            classTitle: getLocalizedTitle(found, language),
            subjectId: subject.id,
            subjectTitle,
            chapterId: chapter.id,
            chapterTitle,
          };
        }
      }
    }
  } catch (err) {
    console.warn('Watch history parse notice:', err);
  }
  return null;
}
