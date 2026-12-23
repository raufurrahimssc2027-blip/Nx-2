import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  CentralMcqQuestion,
  Chapter,
  Course,
  CourseMcqLink,
  McqChapter,
  McqSubject,
  Subject,
} from '../types';
import {
  CENTRAL_MCQ_BANK_COLLECTION,
  COURSE_MCQ_LINKS_COLLECTION,
  MCQ_CHAPTERS_COLLECTION,
  MCQ_SUBJECTS_COLLECTION,
  getOrCreateGlobalChapter,
  getOrCreateGlobalSubject,
} from './centralMcqService';
import { normalizeMcqText } from './centralMcqValidation';

export type CourseChapterLinkMatchSource =
  | 'existing_link'
  | 'exact_id'
  | 'subject_and_chapter_exact'
  | 'subject_and_chapter_stem'
  | 'unmapped';

export interface CourseChapterMappingRow {
  courseId: string;
  courseTitle: string;
  courseSubjectId: string;
  courseSubjectTitle: string;
  courseChapterId: string;
  courseChapterTitle: string;
  status: 'linked' | 'unmapped';
  matchSource: CourseChapterLinkMatchSource;
  linkId?: string;
  globalSubjectId?: string;
  globalSubjectName?: string;
  globalChapterId?: string;
  globalChapterName?: string;
  centralMcqCount: number;
  reason?: string;
}

export interface CourseChapterInspectionSummary {
  rows: CourseChapterMappingRow[];
  totalCourseChapters: number;
  linkedCount: number;
  unmappedCount: number;
  autoLinkableCount: number;
  pendingAutoLinks: CourseMcqLink[];
}

export interface SyncCourseMcqLinksResult {
  totalInspected: number;
  alreadyLinkedCount: number;
  newlyLinkedCount: number;
  unmappedCount: number;
  createdLinks: CourseMcqLink[];
  unmappedRows: CourseChapterMappingRow[];
}

export function stripChapterPrefixForLinking(name: string): string {
  const clean = String(name || '').trim();
  const stripped = clean
    .replace(/^(?:chapter|chap|ch|অধ্যায়|অধ্যায়)\s*[-:.#]?\s*[0-9০-৯]+\s*[-:–—.]?\s*/i, '')
    .trim();
  return normalizeMcqText(stripped || clean);
}

export function buildDeterministicCourseMcqLinkId(
  courseId: string,
  courseSubjectId: string,
  courseChapterId: string
): string {
  const safeCourse = String(courseId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  const safeSub = String(courseSubjectId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
  const safeChap = String(courseChapterId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  return `link_${safeCourse}_${safeSub}_${safeChap}`;
}

/**
 * Pure, deterministic resolver that matches a Course Chapter to a Global Subject + Global Chapter
 * WITHOUT ever inventing wrong mappings or matching purely on loose ambiguous chapter names.
 */
export function resolveGlobalMappingForCourseChapter(params: {
  course: Pick<Course, 'id' | 'title' | 'titleBn'>;
  courseSubject: Pick<Subject, 'id' | 'title' | 'titleBn'>;
  courseChapter: Pick<Chapter, 'id' | 'title' | 'titleBn'>;
  globalSubjects: McqSubject[];
  globalChapters: McqChapter[];
  existingLinks: CourseMcqLink[];
}): {
  status: 'linked' | 'unmapped';
  matchSource: CourseChapterLinkMatchSource;
  existingLink?: CourseMcqLink;
  globalSubject?: McqSubject;
  globalChapter?: McqChapter;
  reason?: string;
} {
  const {
    course,
    courseSubject,
    courseChapter,
    globalSubjects,
    globalChapters,
    existingLinks,
  } = params;

  const subjectById = new Map<string, McqSubject>();
  const subjectsByNorm = new Map<string, McqSubject>();
  for (const s of globalSubjects) {
    if (!s?.id) continue;
    subjectById.set(s.id, s);
    const norm = normalizeMcqText(s.normalizedName || s.name);
    if (norm) subjectsByNorm.set(norm, s);
  }

  const chapterById = new Map<string, McqChapter>();
  for (const c of globalChapters) {
    if (!c?.id) continue;
    chapterById.set(c.id, c);
  }

  // 1. Existing active explicit courseMcqLink (highest priority)
  const activeLink = existingLinks.find(
    (l) =>
      l &&
      l.status !== 'inactive' &&
      l.courseId === course.id &&
      l.courseChapterId === courseChapter.id &&
      (!l.courseSubjectId || l.courseSubjectId === courseSubject.id)
  );

  if (activeLink) {
    const linkedChap = chapterById.get(activeLink.globalChapterId);
    const linkedSub = subjectById.get(activeLink.globalSubjectId);
    if (linkedChap && linkedSub) {
      return {
        status: 'linked',
        matchSource: 'existing_link',
        existingLink: activeLink,
        globalSubject: linkedSub,
        globalChapter: linkedChap,
      };
    }
  }

  // 2. Direct stable global chapter ID match (when course chapter was created using a chap_g_* ID)
  const directChap = chapterById.get(courseChapter.id);
  if (directChap) {
    const directSub = subjectById.get(directChap.subjectId);
    if (directSub) {
      return {
        status: 'linked',
        matchSource: 'exact_id',
        globalSubject: directSub,
        globalChapter: directChap,
      };
    }
  }

  // 3. Strict Subject matching first (check both title & titleBn)
  const subCandidates = [courseSubject.title, courseSubject.titleBn]
    .map((v) => normalizeMcqText(v || ''))
    .filter(Boolean);

  let matchedGlobalSubject: McqSubject | undefined;
  for (const cand of subCandidates) {
    const found = subjectsByNorm.get(cand);
    if (found) {
      matchedGlobalSubject = found;
      break;
    }
  }

  if (!matchedGlobalSubject) {
    return {
      status: 'unmapped',
      matchSource: 'unmapped',
      reason: `Global Subject not found matching "${courseSubject.title || courseSubject.titleBn || courseSubject.id}".`,
    };
  }

  const subjectChapters = globalChapters.filter((c) => c.subjectId === matchedGlobalSubject!.id);
  if (subjectChapters.length === 0) {
    return {
      status: 'unmapped',
      matchSource: 'unmapped',
      globalSubject: matchedGlobalSubject,
      reason: `Global Subject "${matchedGlobalSubject.name}" has no Global Chapters yet.`,
    };
  }

  // 4. Exact normalized chapter name match inside the matched Global Subject
  const chapExactNorms = [courseChapter.title, courseChapter.titleBn]
    .map((v) => normalizeMcqText(v || ''))
    .filter(Boolean);

  const exactMatches = subjectChapters.filter((gc) => {
    const gcNorm = normalizeMcqText(gc.normalizedName || gc.name);
    return gcNorm !== '' && chapExactNorms.includes(gcNorm);
  });

  if (exactMatches.length === 1) {
    return {
      status: 'linked',
      matchSource: 'subject_and_chapter_exact',
      globalSubject: matchedGlobalSubject,
      globalChapter: exactMatches[0],
    };
  }

  // 5. Unambiguous chapter stem match (strip "Chapter 1:" / "অধ্যায় ১ -" prefix) strictly inside same subject
  const chapStems = [courseChapter.title, courseChapter.titleBn]
    .map((v) => stripChapterPrefixForLinking(v || ''))
    .filter((stem) => stem.length >= 2);

  if (chapStems.length > 0) {
    const stemMatches = subjectChapters.filter((gc) => {
      const gcStem = stripChapterPrefixForLinking(gc.name);
      return gcStem !== '' && chapStems.includes(gcStem);
    });

    if (stemMatches.length === 1) {
      return {
        status: 'linked',
        matchSource: 'subject_and_chapter_stem',
        globalSubject: matchedGlobalSubject,
        globalChapter: stemMatches[0],
      };
    }

    if (stemMatches.length > 1) {
      return {
        status: 'unmapped',
        matchSource: 'unmapped',
        globalSubject: matchedGlobalSubject,
        reason: `Multiple Global Chapters matched "${courseChapter.title}" inside "${matchedGlobalSubject.name}". Manual selection required.`,
      };
    }
  }

  return {
    status: 'unmapped',
    matchSource: 'unmapped',
    globalSubject: matchedGlobalSubject,
    reason: `No unambiguous Global Chapter match for "${courseChapter.title || courseChapter.titleBn}" under "${matchedGlobalSubject.name}".`,
  };
}

/**
 * Inspects all courses and their subjects/chapters against Firestore Central MCQ catalogs & links.
 */
export function inspectAllCourseChapterMappings(params: {
  courses: Course[];
  globalSubjects: McqSubject[];
  globalChapters: McqChapter[];
  existingLinks: CourseMcqLink[];
  centralQuestions?: CentralMcqQuestion[];
  nowIso?: string;
}): CourseChapterInspectionSummary {
  const {
    courses,
    globalSubjects,
    globalChapters,
    existingLinks,
    centralQuestions = [],
    nowIso = new Date().toISOString(),
  } = params;

  const countByGlobalChapter = new Map<string, number>();
  for (const q of centralQuestions) {
    if (!q?.globalChapterId || q.status === 'inactive') continue;
    countByGlobalChapter.set(
      q.globalChapterId,
      (countByGlobalChapter.get(q.globalChapterId) || 0) + 1
    );
  }

  const rows: CourseChapterMappingRow[] = [];
  const pendingAutoLinks: CourseMcqLink[] = [];
  let linkedCount = 0;
  let unmappedCount = 0;
  let autoLinkableCount = 0;

  for (const course of courses || []) {
    if (!course?.id) continue;
    const courseTitle = String(course.titleBn || course.title || course.id).trim();
    const subjects = Array.isArray(course.subjects) ? course.subjects : [];

    for (const sub of subjects) {
      if (!sub?.id) continue;
      const subTitle = String(sub.titleBn || sub.title || sub.id).trim();
      const chapters = Array.isArray(sub.chapters) ? sub.chapters : [];

      for (const chap of chapters) {
        if (!chap?.id) continue;
        const chapTitle = String(chap.titleBn || chap.title || chap.id).trim();

        const resolution = resolveGlobalMappingForCourseChapter({
          course,
          courseSubject: sub,
          courseChapter: chap,
          globalSubjects,
          globalChapters,
          existingLinks,
        });

        if (resolution.status === 'linked' && resolution.globalSubject && resolution.globalChapter) {
          linkedCount++;
          const linkId =
            resolution.existingLink?.id ||
            buildDeterministicCourseMcqLinkId(course.id, sub.id, chap.id);

          if (!resolution.existingLink) {
            autoLinkableCount++;
            pendingAutoLinks.push({
              id: linkId,
              courseId: course.id,
              courseSubjectId: sub.id,
              courseChapterId: chap.id,
              globalSubjectId: resolution.globalSubject.id,
              globalChapterId: resolution.globalChapter.id,
              status: 'active',
              createdAt: nowIso,
              updatedAt: nowIso,
            });
          }

          rows.push({
            courseId: course.id,
            courseTitle,
            courseSubjectId: sub.id,
            courseSubjectTitle: subTitle,
            courseChapterId: chap.id,
            courseChapterTitle: chapTitle,
            status: 'linked',
            matchSource: resolution.matchSource,
            linkId,
            globalSubjectId: resolution.globalSubject.id,
            globalSubjectName: resolution.globalSubject.name,
            globalChapterId: resolution.globalChapter.id,
            globalChapterName: resolution.globalChapter.name,
            centralMcqCount: countByGlobalChapter.get(resolution.globalChapter.id) || 0,
          });
        } else {
          unmappedCount++;
          rows.push({
            courseId: course.id,
            courseTitle,
            courseSubjectId: sub.id,
            courseSubjectTitle: subTitle,
            courseChapterId: chap.id,
            courseChapterTitle: chapTitle,
            status: 'unmapped',
            matchSource: 'unmapped',
            globalSubjectId: resolution.globalSubject?.id,
            globalSubjectName: resolution.globalSubject?.name,
            centralMcqCount: 0,
            reason: resolution.reason,
          });
        }
      }
    }
  }

  return {
    rows,
    totalCourseChapters: rows.length,
    linkedCount,
    unmappedCount,
    autoLinkableCount,
    pendingAutoLinks,
  };
}

/**
 * Automatically creates missing active `courseMcqLinks` in Firestore for all unambiguous
 * Course Chapter -> Global Chapter matches without overwriting existing explicit links.
 */
export async function syncAllCourseMcqLinksInFirestore(params?: {
  courses?: Course[];
  globalSubjects?: McqSubject[];
  globalChapters?: McqChapter[];
  existingLinks?: CourseMcqLink[];
}): Promise<SyncCourseMcqLinksResult> {
  const [courses, globalSubjects, globalChapters, existingLinks] = await Promise.all([
    params?.courses
      ? Promise.resolve(params.courses)
      : getDocs(collection(db, 'courses')).then((snap) =>
          snap.docs.map((d) => ({ ...(d.data() as Course), id: d.id }))
        ),
    params?.globalSubjects
      ? Promise.resolve(params.globalSubjects)
      : getDocs(collection(db, MCQ_SUBJECTS_COLLECTION)).then((snap) =>
          snap.docs.map((d) => d.data() as McqSubject)
        ),
    params?.globalChapters
      ? Promise.resolve(params.globalChapters)
      : getDocs(collection(db, MCQ_CHAPTERS_COLLECTION)).then((snap) =>
          snap.docs.map((d) => d.data() as McqChapter)
        ),
    params?.existingLinks
      ? Promise.resolve(params.existingLinks)
      : getDocs(collection(db, COURSE_MCQ_LINKS_COLLECTION)).then((snap) =>
          snap.docs.map((d) => d.data() as CourseMcqLink)
        ),
  ]);

  const inspection = inspectAllCourseChapterMappings({
    courses,
    globalSubjects,
    globalChapters,
    existingLinks,
  });

  const createdLinks: CourseMcqLink[] = [];
  if (inspection.pendingAutoLinks.length > 0) {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < inspection.pendingAutoLinks.length; i += CHUNK_SIZE) {
      const chunk = inspection.pendingAutoLinks.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const link of chunk) {
        batch.set(doc(db, COURSE_MCQ_LINKS_COLLECTION, link.id), link, { merge: true });
      }
      await batch.commit();
      createdLinks.push(...chunk);
    }
  }

  return {
    totalInspected: inspection.totalCourseChapters,
    alreadyLinkedCount: inspection.linkedCount - createdLinks.length,
    newlyLinkedCount: createdLinks.length,
    unmappedCount: inspection.unmappedCount,
    createdLinks,
    unmappedRows: inspection.rows.filter((r) => r.status === 'unmapped'),
  };
}

/**
 * Admin Manual Link / Repair: Explicitly maps a Course Chapter to a real Global Subject + Global Chapter.
 */
export async function linkCourseChapterToGlobal(params: {
  courseId: string;
  courseSubjectId: string;
  courseChapterId: string;
  globalSubjectId: string;
  globalChapterId: string;
}): Promise<CourseMcqLink> {
  const { courseId, courseSubjectId, courseChapterId, globalSubjectId, globalChapterId } = params;
  if (!courseId || !courseSubjectId || !courseChapterId || !globalSubjectId || !globalChapterId) {
    throw new Error('All Course and Global Subject/Chapter IDs are required to create a link.');
  }

  const nowIso = new Date().toISOString();
  const linkId = buildDeterministicCourseMcqLinkId(courseId, courseSubjectId, courseChapterId);

  // Deactivate/clean any stale duplicate links pointing from the same courseChapterId
  try {
    const existingSnap = await getDocs(
      query(
        collection(db, COURSE_MCQ_LINKS_COLLECTION),
        where('courseId', '==', courseId),
        where('courseChapterId', '==', courseChapterId)
      )
    );
    const cleanupPromises: Promise<void>[] = [];
    existingSnap.forEach((docSnap) => {
      if (docSnap.id !== linkId) {
        cleanupPromises.push(deleteDoc(docSnap.ref));
      }
    });
    if (cleanupPromises.length > 0) {
      await Promise.all(cleanupPromises);
    }
  } catch (err) {
    console.warn('[CourseMcqLinkService] Cleanup warning:', err);
  }

  const linkDoc: CourseMcqLink = {
    id: linkId,
    courseId,
    courseSubjectId,
    courseChapterId,
    globalSubjectId,
    globalChapterId,
    status: 'active',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await setDoc(doc(db, COURSE_MCQ_LINKS_COLLECTION, linkId), linkDoc, { merge: true });
  return linkDoc;
}

/**
 * Admin Helper: Creates a new Global Chapter under a Global Subject (or existing subject name)
 * and links the Course Chapter to it immediately.
 */
export async function createGlobalChapterAndLinkCourseChapter(params: {
  courseId: string;
  courseSubjectId: string;
  courseChapterId: string;
  globalSubjectIdOrName: { existingGlobalSubjectId?: string; newSubjectName?: string };
  chapterName: string;
}): Promise<{ globalSubjectId: string; globalChapterId: string; link: CourseMcqLink }> {
  const {
    courseId,
    courseSubjectId,
    courseChapterId,
    globalSubjectIdOrName,
    chapterName,
  } = params;

  const globalSubjectId = globalSubjectIdOrName.existingGlobalSubjectId
    ? globalSubjectIdOrName.existingGlobalSubjectId
    : await getOrCreateGlobalSubject(globalSubjectIdOrName.newSubjectName || 'General Subject');

  const globalChapterId = await getOrCreateGlobalChapter(globalSubjectId, chapterName);
  const link = await linkCourseChapterToGlobal({
    courseId,
    courseSubjectId,
    courseChapterId,
    globalSubjectId,
    globalChapterId,
  });

  return { globalSubjectId, globalChapterId, link };
}

export async function removeCourseMcqLink(linkId: string): Promise<void> {
  if (!linkId) return;
  await deleteDoc(doc(db, COURSE_MCQ_LINKS_COLLECTION, linkId));
}

export async function fetchAllCourseMcqLinks(): Promise<CourseMcqLink[]> {
  try {
    const snap = await getDocs(collection(db, COURSE_MCQ_LINKS_COLLECTION));
    return snap.docs.map((d) => d.data() as CourseMcqLink);
  } catch (err) {
    console.warn('[CourseMcqLinkService] Failed to fetch courseMcqLinks:', err);
    return [];
  }
}

export async function fetchCentralMcqCountsMap(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    const snap = await getDocs(collection(db, CENTRAL_MCQ_BANK_COLLECTION));
    snap.forEach((docSnap) => {
      const data = docSnap.data() as CentralMcqQuestion;
      if (data?.globalChapterId && data.status !== 'inactive') {
        map.set(data.globalChapterId, (map.get(data.globalChapterId) || 0) + 1);
      }
    });
  } catch (err) {
    console.warn('[CourseMcqLinkService] Failed to count Central MCQs:', err);
  }
  return map;
}
