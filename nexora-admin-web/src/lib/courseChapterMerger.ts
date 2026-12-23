import { Chapter, Subject } from '../types';
import { buildSafeChapter, buildSafeSubject } from './firestoreUtils';
import { normalizeLibraryName } from './chapterLibraryParser';

export interface DraftCourseChapterItem {
  id: string;
  subjectName: string;
  targetSubjectId?: string;
  title: string;
  chapterNumber?: number;
  source: 'library' | 'manual';
  libraryCategoryId?: string;
  librarySubjectId?: string;
  libraryChapterId?: string;
}

export function findMatchingSubject(
  subjects: Subject[] | undefined,
  targetSubjectId?: string,
  subjectName?: string
): Subject | undefined {
  if (!Array.isArray(subjects) || subjects.length === 0) return undefined;
  if (targetSubjectId) {
    const byId = subjects.find((s) => s.id === targetSubjectId);
    if (byId) return byId;
  }
  const norm = normalizeLibraryName(subjectName || '');
  if (!norm) return undefined;
  return subjects.find(
    (s) =>
      normalizeLibraryName(s.title || s.titleBn || '') === norm ||
      normalizeLibraryName(s.titleBn || s.title || '') === norm
  );
}

export function findExistingChapterMatch(
  chapters: Chapter[] | undefined,
  chapterTitle: string
): Chapter | undefined {
  const norm = normalizeLibraryName(chapterTitle);
  if (!norm || !Array.isArray(chapters)) return undefined;
  return chapters.find(
    (ch) =>
      normalizeLibraryName(ch.title || ch.titleBn || '') === norm ||
      normalizeLibraryName(ch.titleBn || ch.title || '') === norm
  );
}

export function isChapterTitleInCourseSubject(params: {
  existingSubjects?: Subject[];
  targetSubjectId?: string;
  targetSubjectName: string;
  chapterTitle: string;
  queuedChapters?: DraftCourseChapterItem[];
}): {
  existsSaved: boolean;
  existsQueued: boolean;
  existingChapter?: Chapter;
  queuedItem?: DraftCourseChapterItem;
} {
  const {
    existingSubjects,
    targetSubjectId,
    targetSubjectName,
    chapterTitle,
    queuedChapters = [],
  } = params;

  const cleanTitleNorm = normalizeLibraryName(chapterTitle);
  const cleanSubNorm = normalizeLibraryName(targetSubjectName);

  const matchedSubject = findMatchingSubject(existingSubjects, targetSubjectId, targetSubjectName);
  const existingChapter = matchedSubject
    ? findExistingChapterMatch(matchedSubject.chapters, chapterTitle)
    : undefined;

  const queuedItem = queuedChapters.find((item) => {
    const sameSubject =
      (targetSubjectId && item.targetSubjectId && item.targetSubjectId === targetSubjectId) ||
      (matchedSubject && item.targetSubjectId === matchedSubject.id) ||
      normalizeLibraryName(item.subjectName) === cleanSubNorm;
    return sameSubject && normalizeLibraryName(item.title) === cleanTitleNorm;
  });

  return {
    existsSaved: Boolean(existingChapter),
    existsQueued: Boolean(queuedItem),
    existingChapter,
    queuedItem,
  };
}

/**
 * Safely merges queued chapters (library-selected and/or manual) into an existing
 * or new Course's `subjects` array following Course -> Subject -> Chapter hierarchy.
 *
 * Strictly additive:
 * - Preserves all existing Subject IDs, Chapter IDs, Lecture IDs, video URLs,
 *   sources, PDFs, notes, slides, and resources untouched.
 * - Creates fresh course-local Chapter IDs (`chap_*`) so library chapters remain
 *   100% reusable across independent courses.
 * - Prevents duplicate chapter names inside the same Subject.
 */
export function mergeDraftChaptersIntoCourseSubjects(params: {
  courseId: string;
  existingSubjects?: Subject[];
  draftChapters: DraftCourseChapterItem[];
  nowMs?: number;
}): Subject[] {
  const { courseId, existingSubjects = [], draftChapters } = params;
  const baseTs = params.nowMs || Date.now();

  const clonedSubjects: Subject[] = existingSubjects.map((sub) =>
    buildSafeSubject({
      ...sub,
      courseId,
      chapters: (sub.chapters || []).map((ch) => buildSafeChapter(ch)),
    })
  );

  let createdCounter = 0;

  for (const draft of draftChapters) {
    const cleanChapterTitle = (draft.title || '').trim();
    const cleanSubjectName = (draft.subjectName || '').trim() || 'General';
    if (!cleanChapterTitle) continue;

    let targetIndex = clonedSubjects.findIndex((s) => {
      if (draft.targetSubjectId && s.id === draft.targetSubjectId) return true;
      const normDraftSub = normalizeLibraryName(cleanSubjectName);
      return (
        normalizeLibraryName(s.title || s.titleBn || '') === normDraftSub ||
        normalizeLibraryName(s.titleBn || s.title || '') === normDraftSub
      );
    });

    if (targetIndex < 0) {
      createdCounter += 1;
      const newSubId = `sub_${baseTs}_${createdCounter}_${Math.random().toString(36).slice(2, 6)}`;
      const maxOrder = clonedSubjects.reduce(
        (max, s) => Math.max(max, Number(s.sortOrder ?? s.order ?? 0)),
        0
      );
      const createdSub = buildSafeSubject({
        id: newSubId,
        courseId,
        title: cleanSubjectName,
        titleBn: cleanSubjectName,
        iconName: 'BookOpen',
        order: maxOrder + 1,
        sortOrder: maxOrder + 1,
        chapters: [],
      });
      clonedSubjects.push(createdSub);
      targetIndex = clonedSubjects.length - 1;
    }

    const targetSub = clonedSubjects[targetIndex];
    const currentChapters = [...(targetSub.chapters || [])];

    // Prevent duplicates safely
    if (findExistingChapterMatch(currentChapters, cleanChapterTitle)) {
      continue;
    }

    createdCounter += 1;
    const newChapId = `chap_${baseTs}_${createdCounter}_${Math.random().toString(36).slice(2, 6)}`;
    const maxChapOrder = currentChapters.reduce(
      (max, c) => Math.max(max, Number(c.order) || 0),
      0
    );

    const newChapter = buildSafeChapter({
      id: newChapId,
      subjectId: targetSub.id,
      title: cleanChapterTitle,
      titleBn: cleanChapterTitle,
      order: maxChapOrder + 1,
      lectures: [],
    });

    clonedSubjects[targetIndex] = buildSafeSubject({
      ...targetSub,
      courseId,
      chapters: [...currentChapters, newChapter],
    });
  }

  return clonedSubjects;
}
