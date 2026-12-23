import { Chapter, ChapterLibraryChapter, Subject } from '../types';
import { buildSafeChapter, buildSafeSubject } from './firestoreUtils';
import { normalizeLibraryName } from './chapterLibraryParser';
import {
  alignSubjectChaptersWithLibrary,
  getChapterSerialNumber,
  normalizeChapterSerial,
  parseLeadingChapterNumber,
  sortChaptersByOrder,
} from './chapterOrderUtils';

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
  chapterTitle: string,
  libraryChapterId?: string
): Chapter | undefined {
  const norm = normalizeLibraryName(chapterTitle);
  const cleanLibId = String(libraryChapterId || '').trim();
  if ((!norm && !cleanLibId) || !Array.isArray(chapters)) return undefined;
  return chapters.find(
    (ch) =>
      (cleanLibId && ch.libraryChapterId && ch.libraryChapterId === cleanLibId) ||
      (norm &&
        (normalizeLibraryName(ch.title || ch.titleBn || '') === norm ||
          normalizeLibraryName(ch.titleBn || ch.title || '') === norm))
  );
}

export function isChapterTitleInCourseSubject(params: {
  existingSubjects?: Subject[];
  targetSubjectId?: string;
  targetSubjectName: string;
  chapterTitle: string;
  libraryChapterId?: string;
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
    libraryChapterId,
    queuedChapters = [],
  } = params;

  const cleanTitleNorm = normalizeLibraryName(chapterTitle);
  const cleanSubNorm = normalizeLibraryName(targetSubjectName);
  const cleanLibChapId = String(libraryChapterId || '').trim();

  const matchedSubject = findMatchingSubject(existingSubjects, targetSubjectId, targetSubjectName);
  const existingChapter = matchedSubject
    ? findExistingChapterMatch(matchedSubject.chapters, chapterTitle, cleanLibChapId || undefined)
    : undefined;

  const queuedItem = queuedChapters.find((item) => {
    const sameSubject =
      (targetSubjectId && item.targetSubjectId && item.targetSubjectId === targetSubjectId) ||
      (matchedSubject && item.targetSubjectId === matchedSubject.id) ||
      normalizeLibraryName(item.subjectName) === cleanSubNorm;
    if (!sameSubject) return false;
    return (
      (cleanLibChapId && item.libraryChapterId === cleanLibChapId) ||
      normalizeLibraryName(item.title) === cleanTitleNorm
    );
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
  libraryChaptersBySubjectId?: Record<
    string,
    ReadonlyArray<Pick<ChapterLibraryChapter, 'id' | 'number' | 'name'>>
  >;
  nowMs?: number;
}): Subject[] {
  const {
    courseId,
    existingSubjects = [],
    draftChapters,
    libraryChaptersBySubjectId,
  } = params;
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
        ...(draft.librarySubjectId ? { librarySubjectId: draft.librarySubjectId } : {}),
        chapters: [],
      });
      clonedSubjects.push(createdSub);
      targetIndex = clonedSubjects.length - 1;
    }

    const targetSub = clonedSubjects[targetIndex];
    const scopedLibChapters = libraryChaptersBySubjectId?.[targetSub.id];
    const baseChapters = scopedLibChapters
      ? alignSubjectChaptersWithLibrary(targetSub.chapters || [], scopedLibChapters).chapters
      : [...(targetSub.chapters || [])];

    // Prevent duplicates safely
    if (findExistingChapterMatch(baseChapters, cleanChapterTitle, draft.libraryChapterId)) {
      if (scopedLibChapters) {
        clonedSubjects[targetIndex] = buildSafeSubject({
          ...targetSub,
          courseId,
          chapters: sortChaptersByOrder(baseChapters),
        });
      }
      continue;
    }

    createdCounter += 1;
    const newChapId = `chap_${baseTs}_${createdCounter}_${Math.random().toString(36).slice(2, 6)}`;
    const explicitSerial =
      normalizeChapterSerial(draft.chapterNumber) ??
      (draft.source === 'library' ? parseLeadingChapterNumber(cleanChapterTitle) : null);

    const maxChapOrder = baseChapters.reduce(
      (max, c, idx) => Math.max(max, getChapterSerialNumber(c, idx)),
      0
    );

    const newChapter = buildSafeChapter({
      id: newChapId,
      subjectId: targetSub.id,
      title: cleanChapterTitle,
      titleBn: cleanChapterTitle,
      order: explicitSerial !== null ? explicitSerial : maxChapOrder + 1,
      ...(explicitSerial !== null ? { chapterNumber: explicitSerial } : {}),
      ...(draft.libraryChapterId ? { libraryChapterId: draft.libraryChapterId } : {}),
      lectures: [],
    });

    clonedSubjects[targetIndex] = buildSafeSubject({
      ...targetSub,
      courseId,
      chapters: sortChaptersByOrder([...baseChapters, newChapter]),
    });
  }

  return clonedSubjects;
}
