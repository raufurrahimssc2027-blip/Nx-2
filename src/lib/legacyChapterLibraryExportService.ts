import {
  collection,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  type QueryDocumentSnapshot,
  type DocumentData,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import firebaseConfig from '../../firebase-applet-config.json';
import type { Course, CourseCategory } from '../types';
export const CHAPTER_LIBRARY_CATEGORIES_COLLECTION = 'chapterLibraryCategories';
export const CHAPTER_LIBRARY_SUBJECTS_COLLECTION = 'chapterLibrarySubjects';
export const CHAPTER_LIBRARY_CHAPTERS_COLLECTION = 'chapterLibraryChapters';
import type { LegacyExportRawInput, LegacyRawDoc } from './legacyChapterLibraryExport';

const DEFAULT_PAGE_SIZE = 500;
const DEFAULT_MAX_PAGES = 100; // 50,000 doc safety ceiling per collection

export interface LegacyFetchProgress {
  stage: string;
  collectionName?: string;
  docsReadSoFar: number;
}

export function isFirestoreQuotaError(err: unknown): boolean {
  const code = typeof (err as any)?.code === 'string' ? String((err as any).code).toLowerCase() : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    code === 'resource-exhausted' ||
    msg.includes('quota exceeded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('429')
  );
}

export function isFirestorePermissionError(err: unknown): boolean {
  const code = typeof (err as any)?.code === 'string' ? String((err as any).code).toLowerCase() : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
}

async function fetchCollectionPaginated(
  collectionName: string,
  state: { totalDocsRead: number },
  onProgress?: (progress: LegacyFetchProgress) => void,
  pageSize = DEFAULT_PAGE_SIZE,
  maxPages = DEFAULT_MAX_PAGES
): Promise<{ docs: LegacyRawDoc[]; truncated: boolean }> {
  const docs: LegacyRawDoc[] = [];
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
  let truncated = false;

  for (let page = 0; page < maxPages; page++) {
    onProgress?.({
      stage: `Reading ${collectionName} (page ${page + 1})...`,
      collectionName,
      docsReadSoFar: state.totalDocsRead,
    });

    const q = lastDoc
      ? query(
          collection(db, collectionName),
          orderBy(documentId()),
          startAfter(lastDoc),
          limit(pageSize)
        )
      : query(collection(db, collectionName), orderBy(documentId()), limit(pageSize));

    const snap = await getDocs(q);
    for (const d of snap.docs) {
      docs.push({ ...(d.data() as Record<string, unknown>), id: d.id });
    }
    state.totalDocsRead += snap.docs.length;

    if (snap.docs.length < pageSize) {
      break;
    }
    lastDoc = snap.docs[snap.docs.length - 1];
    if (page === maxPages - 1) {
      truncated = true;
    }
  }

  return { docs, truncated };
}

/**
 * Strictly read-only, deterministic, paginated snapshot reader for Phase 01 backup export.
 * Performs ZERO writes and ZERO deletions in Firestore.
 */
export async function fetchLegacyLibraryExportData(params: {
  includeCourseContent: boolean;
  includeLegacyClasses: boolean;
  forceFreshCoursesAndCategories?: boolean;
  cachedCourses?: ReadonlyArray<Course>;
  cachedCategories?: ReadonlyArray<CourseCategory>;
  maxPartBytes?: number;
  onProgress?: (progress: LegacyFetchProgress) => void;
}): Promise<LegacyExportRawInput> {
  if (!auth.currentUser) {
    throw new Error('Please sign in with an authorized Admin account before exporting.');
  }

  const state = { totalDocsRead: 0 };
  const truncatedCollections: string[] = [];
  const sourceNotes: string[] = [];

  const libCats = await fetchCollectionPaginated(
    CHAPTER_LIBRARY_CATEGORIES_COLLECTION,
    state,
    params.onProgress
  );
  if (libCats.truncated) truncatedCollections.push(CHAPTER_LIBRARY_CATEGORIES_COLLECTION);

  const libSubs = await fetchCollectionPaginated(
    CHAPTER_LIBRARY_SUBJECTS_COLLECTION,
    state,
    params.onProgress
  );
  if (libSubs.truncated) truncatedCollections.push(CHAPTER_LIBRARY_SUBJECTS_COLLECTION);

  const libChaps = await fetchCollectionPaginated(
    CHAPTER_LIBRARY_CHAPTERS_COLLECTION,
    state,
    params.onProgress
  );
  if (libChaps.truncated) truncatedCollections.push(CHAPTER_LIBRARY_CHAPTERS_COLLECTION);

  sourceNotes.push(
    `Fetched live paginated snapshots of ${CHAPTER_LIBRARY_CATEGORIES_COLLECTION}, ${CHAPTER_LIBRARY_SUBJECTS_COLLECTION}, and ${CHAPTER_LIBRARY_CHAPTERS_COLLECTION}.`
  );

  let appCategories: ReadonlyArray<CourseCategory> = [];
  if (
    !params.forceFreshCoursesAndCategories &&
    Array.isArray(params.cachedCategories) &&
    params.cachedCategories.length > 0
  ) {
    appCategories = params.cachedCategories;
    sourceNotes.push(
      `Reused ${appCategories.length} in-memory app categories (0 extra Firestore reads).`
    );
  } else {
    const catsRes = await fetchCollectionPaginated('categories', state, params.onProgress);
    if (catsRes.truncated) truncatedCollections.push('categories');
    appCategories = catsRes.docs as unknown as CourseCategory[];
  }

  let courses: ReadonlyArray<Course> = [];
  if (params.includeCourseContent) {
    if (
      !params.forceFreshCoursesAndCategories &&
      Array.isArray(params.cachedCourses) &&
      params.cachedCourses.length > 0
    ) {
      courses = params.cachedCourses;
      sourceNotes.push(
        `Reused ${courses.length} in-memory courses for course-embedded lecture/URL backup (0 extra Firestore reads).`
      );
    } else {
      const coursesRes = await fetchCollectionPaginated('courses', state, params.onProgress, 100);
      if (coursesRes.truncated) truncatedCollections.push('courses');
      courses = coursesRes.docs as unknown as Course[];
    }
  }

  let legacyTopLevelClasses: LegacyRawDoc[] = [];
  if (params.includeLegacyClasses) {
    const classesRes = await fetchCollectionPaginated('classes', state, params.onProgress);
    if (classesRes.truncated) truncatedCollections.push('classes');
    legacyTopLevelClasses = classesRes.docs;
    sourceNotes.push(`Scanned legacy top-level classes collection (${legacyTopLevelClasses.length} docs).`);
  }

  return {
    projectId: firebaseConfig.projectId || 'nexora-2023',
    databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
    storageBucket: firebaseConfig.storageBucket || 'nexora-2023.firebasestorage.app',
    exportDate: new Date().toISOString(),
    exportedBy: auth.currentUser.email || auth.currentUser.uid,
    libraryCategories: libCats.docs,
    librarySubjects: libSubs.docs,
    libraryChapters: libChaps.docs,
    appCategories,
    courses,
    legacyTopLevelClasses,
    includeCourseContent: params.includeCourseContent,
    includeLegacyClasses: params.includeLegacyClasses,
    maxPartBytes: params.maxPartBytes,
    sourceNotes,
    truncatedCollections,
    totalDocsRead: state.totalDocsRead,
  };
}
