import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
  writeBatch,
  type DocumentReference,
} from 'firebase/firestore';
import { auth, confirmFirestoreWrite, db, formatFirestoreErrorMessage } from './firebase';
import { sanitizeFirestoreData } from './firestoreUtils';
import type {
  CategoryLibrary,
  CentralLibraryBundle,
  CentralLibraryChapter,
  CentralLibraryImportMode,
  CentralLibraryLecture,
  CentralLibrarySubject,
  LibraryImportHistoryRecord,
  SourceType,
  ClassSlide,
  ClassSource,
  CourseResource,
} from '../types';
import { isValidFirestoreDocId } from './categoryService';
import {
  buildScopedLibraryEntityId,
  normalizeCentralLibraryKey,
  type ParsedCentralLibraryImport,
} from './centralLibraryParser';
import { normalizeUnicodeComparisonText } from './chapterOrderUtils';

export const CATEGORY_LIBRARIES_COLLECTION = 'categoryLibraries';
export const LIBRARY_SUBJECTS_COLLECTION = 'librarySubjects';
export const LIBRARY_CHAPTERS_COLLECTION = 'libraryChapters';
export const LIBRARY_LECTURES_COLLECTION = 'libraryLectures';
export const LIBRARY_IMPORT_HISTORY_COLLECTION = 'libraryImportHistory';

const BATCH_WRITE_LIMIT = 300;
const SUBJECTS_QUERY_LIMIT = 1000;
const CHAPTERS_QUERY_LIMIT = 5000;
const LECTURES_QUERY_LIMIT = 10000;
const LIBRARIES_SUMMARY_LIMIT = 500;
const HISTORY_QUERY_LIMIT = 50;

export interface CentralLibraryImportProgress {
  phase: 'preparing' | 'writing' | 'cleaning' | 'finalizing';
  message: string;
  completedOps: number;
  totalOps: number;
  chunkIndex: number;
  totalChunks: number;
}

export interface CentralLibraryDependencyInfo {
  libraryId: string;
  categoryId: string;
  divisionId: string | null;
  label: string;
  subjectCount: number;
  chapterCount: number;
  lectureCount: number;
  active: boolean;
}

// Lightweight in-memory read cache to minimize Firestore reads across views
const libraryBundleCache = new Map<string, CentralLibraryBundle | null>();
const inFlightLibraryLoads = new Map<string, Promise<CentralLibraryBundle | null>>();

export function getCachedCentralLibrary(
  libraryId: string | null | undefined
): CentralLibraryBundle | null | undefined {
  if (!libraryId) return undefined;
  return libraryBundleCache.get(libraryId);
}

export function invalidateCentralLibraryCache(libraryId?: string | null): void {
  if (libraryId) {
    const clean = libraryId.endsWith('::admin') ? libraryId.slice(0, -7) : libraryId;
    libraryBundleCache.delete(clean);
    libraryBundleCache.delete(`${clean}::admin`);
    inFlightLibraryLoads.delete(clean);
    inFlightLibraryLoads.delete(`${clean}::admin`);
  } else {
    libraryBundleCache.clear();
    inFlightLibraryLoads.clear();
  }
}

function isTransientFirestoreError(err: unknown): boolean {
  const code = typeof (err as any)?.code === 'string' ? String((err as any).code).toLowerCase() : '';
  return code === 'unavailable' || code === 'deadline-exceeded' || code === 'aborted';
}

interface BatchOp {
  type: 'set' | 'delete';
  ref: DocumentReference;
  data?: Record<string, unknown>;
}

async function commitBatchOpsChunked(
  ops: ReadonlyArray<BatchOp>,
  phase: 'writing' | 'cleaning',
  label: string,
  progressState: { completedOps: number; totalOps: number },
  onProgress?: (progress: CentralLibraryImportProgress) => void
): Promise<void> {
  if (ops.length === 0) return;
  const totalChunks = Math.ceil(ops.length / BATCH_WRITE_LIMIT);

  for (let i = 0; i < ops.length; i += BATCH_WRITE_LIMIT) {
    const chunkIndex = Math.floor(i / BATCH_WRITE_LIMIT) + 1;
    const chunk = ops.slice(i, i + BATCH_WRITE_LIMIT);

    let lastErr: unknown;
    let committed = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const batch = writeBatch(db);
        for (const op of chunk) {
          if (op.type === 'set' && op.data) {
            batch.set(op.ref, sanitizeFirestoreData(op.data));
          } else if (op.type === 'delete') {
            batch.delete(op.ref);
          }
        }
        await batch.commit();
        committed = true;
        break;
      } catch (err) {
        lastErr = err;
        if (attempt === 0 && isTransientFirestoreError(err)) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        break;
      }
    }

    if (!committed) {
      throw lastErr;
    }

    progressState.completedOps += chunk.length;
    onProgress?.({
      phase,
      message: `${label} (${chunkIndex}/${totalChunks})...`,
      completedOps: progressState.completedOps,
      totalOps: progressState.totalOps,
      chunkIndex,
      totalChunks,
    });
  }
}

function sortBundle(bundle: CentralLibraryBundle): CentralLibraryBundle {
  return {
    library: bundle.library,
    subjects: [...bundle.subjects].sort((a, b) => a.sortOrder - b.sortOrder),
    chapters: [...bundle.chapters].sort((a, b) => a.number - b.number || a.sortOrder - b.sortOrder),
    lectures: [...bundle.lectures].sort((a, b) => a.sortOrder - b.sortOrder),
  };
}

/**
 * Fetches compact summary metadata docs for all Central Libraries (1 read per library).
 * Used in Admin Category Management to display per-category/division library counts.
 */
export async function fetchAllCategoryLibrarySummaries(): Promise<Map<string, CategoryLibrary>> {
  const snap = await getDocs(
    query(collection(db, CATEGORY_LIBRARIES_COLLECTION), limit(LIBRARIES_SUMMARY_LIMIT))
  );
  const map = new Map<string, CategoryLibrary>();
  for (const d of snap.docs) {
    const data = d.data() as CategoryLibrary;
    map.set(d.id, { ...data, id: d.id });
  }
  return map;
}

/**
 * Fetches a single Central Library on demand using equality-only filters + bounded limits
 * (zero composite indexes required; client-side sorted).
 */
export async function fetchCentralLibrary(
  libraryId: string | null | undefined,
  options?: { forceRefresh?: boolean; includeInactive?: boolean }
): Promise<CentralLibraryBundle | null> {
  const cleanId = String(libraryId || '').trim();
  if (!cleanId || !isValidFirestoreDocId(cleanId)) return null;

  const includeInactive = Boolean(options?.includeInactive);
  const forceRefresh = Boolean(options?.forceRefresh);
  const cacheKey = includeInactive ? `${cleanId}::admin` : cleanId;

  if (!forceRefresh && libraryBundleCache.has(cacheKey)) {
    return libraryBundleCache.get(cacheKey) ?? null;
  }

  if (!forceRefresh) {
    const existingFlight = inFlightLibraryLoads.get(cacheKey);
    if (existingFlight) return existingFlight;
  }

  const run = async (): Promise<CentralLibraryBundle | null> => {
    const libSnap = await getDoc(doc(db, CATEGORY_LIBRARIES_COLLECTION, cleanId));
    if (!libSnap.exists()) {
      libraryBundleCache.set(cacheKey, null);
      if (!includeInactive) libraryBundleCache.set(cleanId, null);
      return null;
    }

    const library: CategoryLibrary = {
      ...(libSnap.data() as CategoryLibrary),
      id: libSnap.id,
    };

    if (!includeInactive && library.active !== true) {
      libraryBundleCache.set(cacheKey, null);
      return null;
    }

    const subQuery = includeInactive
      ? query(
          collection(db, LIBRARY_SUBJECTS_COLLECTION),
          where('libraryId', '==', cleanId),
          limit(SUBJECTS_QUERY_LIMIT)
        )
      : query(
          collection(db, LIBRARY_SUBJECTS_COLLECTION),
          where('libraryId', '==', cleanId),
          where('active', '==', true),
          limit(SUBJECTS_QUERY_LIMIT)
        );

    const chapQuery = includeInactive
      ? query(
          collection(db, LIBRARY_CHAPTERS_COLLECTION),
          where('libraryId', '==', cleanId),
          limit(CHAPTERS_QUERY_LIMIT)
        )
      : query(
          collection(db, LIBRARY_CHAPTERS_COLLECTION),
          where('libraryId', '==', cleanId),
          where('active', '==', true),
          limit(CHAPTERS_QUERY_LIMIT)
        );

    const lecQuery = includeInactive
      ? query(
          collection(db, LIBRARY_LECTURES_COLLECTION),
          where('libraryId', '==', cleanId),
          limit(LECTURES_QUERY_LIMIT)
        )
      : query(
          collection(db, LIBRARY_LECTURES_COLLECTION),
          where('libraryId', '==', cleanId),
          where('active', '==', true),
          limit(LECTURES_QUERY_LIMIT)
        );

    const [subSnap, chapSnap, lecSnap] = await Promise.all([
      getDocs(subQuery),
      getDocs(chapQuery),
      getDocs(lecQuery),
    ]);

    const subjects: CentralLibrarySubject[] = subSnap.docs.map(
      (d): CentralLibrarySubject => ({ ...(d.data() as CentralLibrarySubject), id: d.id })
    );
    const chapters: CentralLibraryChapter[] = chapSnap.docs.map(
      (d): CentralLibraryChapter => ({ ...(d.data() as CentralLibraryChapter), id: d.id })
    );
    const lectures: CentralLibraryLecture[] = lecSnap.docs.map(
      (d): CentralLibraryLecture => ({ ...(d.data() as CentralLibraryLecture), id: d.id })
    );

    const bundle = sortBundle({ library, subjects, chapters, lectures });
    libraryBundleCache.set(cacheKey, bundle);
    if (library.active && !includeInactive) {
      libraryBundleCache.set(cleanId, bundle);
    }
    return bundle;
  };

  const promise = run().finally(() => {
    inFlightLibraryLoads.delete(cacheKey);
  });
  inFlightLibraryLoads.set(cacheKey, promise);
  return promise;
}

export async function fetchLibraryImportHistory(
  libraryId: string
): Promise<LibraryImportHistoryRecord[]> {
  const cleanId = String(libraryId || '').trim();
  if (!cleanId || !isValidFirestoreDocId(cleanId)) return [];

  const snap = await getDocs(
    query(
      collection(db, LIBRARY_IMPORT_HISTORY_COLLECTION),
      where('libraryId', '==', cleanId),
      limit(HISTORY_QUERY_LIMIT)
    )
  );
  return snap.docs
    .map((d): LibraryImportHistoryRecord => ({
      ...(d.data() as LibraryImportHistoryRecord),
      id: d.id,
    }))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function getAdminActor(): { uid: string; label: string } {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with an authorized Admin account first.');
  }
  return {
    uid: user.uid,
    label: (user.email || user.displayName || user.uid).slice(0, 160),
  };
}

/**
 * Executes a validated MERGE or REPLACE import into a single Category/Division library
 * using chunked batched writes (`<= 300` ops/batch), lifecycle status tracking, and
 * `libraryImportHistory` audit logging. Never exposes an incomplete new library as active.
 */
export async function executeCentralLibraryImport(params: {
  parsed: ParsedCentralLibraryImport;
  libraryId: string;
  categoryId: string;
  categoryName: string;
  divisionId: string | null;
  divisionName: string | null;
  existingBundle?: CentralLibraryBundle | null;
  filename: string;
  mode: CentralLibraryImportMode;
  onProgress?: (progress: CentralLibraryImportProgress) => void;
}): Promise<{
  bundle: CentralLibraryBundle;
  historyRecord: LibraryImportHistoryRecord;
}> {
  const { parsed, libraryId, categoryId, divisionId, existingBundle, mode, onProgress } = params;
  if (!parsed.isValid) {
    throw new Error('Cannot import JSON with validation errors.');
  }

  const actor = getAdminActor();
  const nowIso = new Date().toISOString();
  const importId = `imp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const safeCatName = (params.categoryName || categoryId).trim().slice(0, 160);
  const safeDivName = divisionId ? (params.divisionName || divisionId).trim().slice(0, 160) : null;
  const safeFilename = (params.filename || 'pasted.json').trim().slice(0, 240);

  const prevLibrary = existingBundle?.library || null;
  const wasActive = prevLibrary?.active === true;
  const nextVersion = (prevLibrary?.version || 0) + 1;

  const historyRef = doc(db, LIBRARY_IMPORT_HISTORY_COLLECTION, importId);
  const libRef = doc(db, CATEGORY_LIBRARIES_COLLECTION, libraryId);

  const historyRecord: LibraryImportHistoryRecord = {
    id: importId,
    libraryId,
    categoryId,
    divisionId: divisionId || null,
    categoryName: safeCatName,
    divisionName: safeDivName,
    filename: safeFilename,
    sourceFormat: parsed.sourceFormat,
    mode,
    status: 'importing',
    counts: parsed.counts,
    importedBy: actor.label,
    importedByUid: actor.uid,
    createdAt: nowIso,
  };

  const inProgressLibrary: CategoryLibrary = {
    id: libraryId,
    categoryId,
    divisionId: divisionId || null,
    categoryName: safeCatName,
    divisionName: safeDivName,
    version: prevLibrary?.version || 0,
    active: wasActive,
    importStatus: 'importing',
    activeImportId: importId,
    subjectCount: prevLibrary?.subjectCount || 0,
    chapterCount: prevLibrary?.chapterCount || 0,
    lectureCount: prevLibrary?.lectureCount || 0,
    createdAt: prevLibrary?.createdAt || nowIso,
    updatedAt: nowIso,
    updatedBy: actor.label,
  };

  const writeOps: BatchOp[] = [
    ...parsed.subjectsToWrite.map((s): BatchOp => ({
      type: 'set',
      ref: doc(db, LIBRARY_SUBJECTS_COLLECTION, s.id),
      data: s as unknown as Record<string, unknown>,
    })),
    ...parsed.chaptersToWrite.map((c): BatchOp => ({
      type: 'set',
      ref: doc(db, LIBRARY_CHAPTERS_COLLECTION, c.id),
      data: c as unknown as Record<string, unknown>,
    })),
    ...parsed.lecturesToWrite.map((l): BatchOp => ({
      type: 'set',
      ref: doc(db, LIBRARY_LECTURES_COLLECTION, l.id),
      data: l as unknown as Record<string, unknown>,
    })),
  ];

  const deleteOps: BatchOp[] =
    mode === 'replace'
      ? [
          ...parsed.lectureIdsToDelete.map((id): BatchOp => ({
            type: 'delete',
            ref: doc(db, LIBRARY_LECTURES_COLLECTION, id),
          })),
          ...parsed.chapterIdsToDelete.map((id): BatchOp => ({
            type: 'delete',
            ref: doc(db, LIBRARY_CHAPTERS_COLLECTION, id),
          })),
          ...parsed.subjectIdsToDelete.map((id): BatchOp => ({
            type: 'delete',
            ref: doc(db, LIBRARY_SUBJECTS_COLLECTION, id),
          })),
        ]
      : [];

  const progressState = {
    completedOps: 0,
    totalOps: writeOps.length + deleteOps.length + 2,
  };

  onProgress?.({
    phase: 'preparing',
    message: 'Starting import transaction...',
    completedOps: 0,
    totalOps: progressState.totalOps,
    chunkIndex: 0,
    totalChunks: 1,
  });

  // Track brand-new doc refs so we can clean up on partial failure during replace/initial import
  const existingSubIds = new Set((existingBundle?.subjects || []).map((s) => s.id));
  const existingChapIds = new Set((existingBundle?.chapters || []).map((c) => c.id));
  const existingLecIds = new Set((existingBundle?.lectures || []).map((l) => l.id));
  const newlyCreatedRefs: DocumentReference[] = [
    ...parsed.lecturesToWrite
      .filter((l) => !existingLecIds.has(l.id))
      .map((l) => doc(db, LIBRARY_LECTURES_COLLECTION, l.id)),
    ...parsed.chaptersToWrite
      .filter((c) => !existingChapIds.has(c.id))
      .map((c) => doc(db, LIBRARY_CHAPTERS_COLLECTION, c.id)),
    ...parsed.subjectsToWrite
      .filter((s) => !existingSubIds.has(s.id))
      .map((s) => doc(db, LIBRARY_SUBJECTS_COLLECTION, s.id)),
  ];

  // Step 1: Write history + mark library as importing
  const startBatch = writeBatch(db);
  startBatch.set(historyRef, sanitizeFirestoreData(historyRecord));
  startBatch.set(libRef, sanitizeFirestoreData(inProgressLibrary));
  await startBatch.commit();
  progressState.completedOps += 1;

  try {
    // Step 2: Write subjects, chapters, lectures in chunked batches
    await commitBatchOpsChunked(
      writeOps,
      'writing',
      'Saving subjects, chapters & lectures',
      progressState,
      onProgress
    );

    // Step 3: For REPLACE mode, delete stale docs in this libraryId only after all new writes succeed
    if (deleteOps.length > 0) {
      await commitBatchOpsChunked(
        deleteOps,
        'cleaning',
        'Removing replaced records',
        progressState,
        onProgress
      );
    }

    // Step 4: Publish library version & finalize import history atomically
    onProgress?.({
      phase: 'finalizing',
      message: 'Publishing central library...',
      completedOps: progressState.completedOps,
      totalOps: progressState.totalOps,
      chunkIndex: 1,
      totalChunks: 1,
    });

    const completedAt = new Date().toISOString();
    const publishedLibrary: CategoryLibrary = {
      ...inProgressLibrary,
      version: nextVersion,
      active: true,
      importStatus: 'completed',
      activeImportId: null,
      subjectCount: parsed.resultingTotals.subjectCount,
      chapterCount: parsed.resultingTotals.chapterCount,
      lectureCount: parsed.resultingTotals.lectureCount,
      updatedAt: completedAt,
      updatedBy: actor.label,
    };

    const completedHistory: LibraryImportHistoryRecord = {
      ...historyRecord,
      status: 'completed',
      completedAt,
    };

    const finalBatch = writeBatch(db);
    finalBatch.set(libRef, sanitizeFirestoreData(publishedLibrary));
    finalBatch.set(historyRef, sanitizeFirestoreData(completedHistory));
    await finalBatch.commit();
    await confirmFirestoreWrite({ timeoutMs: 15000 });
    progressState.completedOps += 1;

    // Build exact resulting bundle in memory (0 extra Firestore reads!)
    const subMap = new Map<string, CentralLibrarySubject>();
    const chapMap = new Map<string, CentralLibraryChapter>();
    const lecMap = new Map<string, CentralLibraryLecture>();
    if (mode === 'merge' && existingBundle) {
      existingBundle.subjects.forEach((s) => subMap.set(s.id, s));
      existingBundle.chapters.forEach((c) => chapMap.set(c.id, c));
      existingBundle.lectures.forEach((l) => lecMap.set(l.id, l));
    }
    parsed.subjectsToWrite.forEach((s) => subMap.set(s.id, s));
    parsed.chaptersToWrite.forEach((c) => chapMap.set(c.id, c));
    parsed.lecturesToWrite.forEach((l) => lecMap.set(l.id, l));

    const bundle = sortBundle({
      library: publishedLibrary,
      subjects: Array.from(subMap.values()),
      chapters: Array.from(chapMap.values()),
      lectures: Array.from(lecMap.values()),
    });

    invalidateCentralLibraryCache(libraryId);
    libraryBundleCache.set(libraryId, bundle);
    libraryBundleCache.set(`${libraryId}::admin`, bundle);

    return { bundle, historyRecord: completedHistory };
  } catch (err) {
    const failedAt = new Date().toISOString();
    const errorSummary = formatFirestoreErrorMessage(
      err,
      'Central library import failed.'
    ).slice(0, 950);

    // Best-effort cleanup of newly inserted orphan docs on failed replace/initial import
    if ((mode === 'replace' || !wasActive) && newlyCreatedRefs.length > 0) {
      try {
        for (let i = 0; i < newlyCreatedRefs.length; i += BATCH_WRITE_LIMIT) {
          const rollbackBatch = writeBatch(db);
          newlyCreatedRefs.slice(i, i + BATCH_WRITE_LIMIT).forEach((ref) => rollbackBatch.delete(ref));
          await rollbackBatch.commit();
        }
      } catch {
        // Ignore rollback failure (e.g. if quota exhausted); status is recorded as failed below.
      }
    }

    try {
      const failBatch = writeBatch(db);
      failBatch.set(
        historyRef,
        sanitizeFirestoreData({
          ...historyRecord,
          status: 'failed',
          errorSummary,
          completedAt: failedAt,
        })
      );
      failBatch.set(
        libRef,
        sanitizeFirestoreData({
          ...inProgressLibrary,
          active: wasActive,
          importStatus: 'failed',
          activeImportId: null,
          updatedAt: failedAt,
          updatedBy: actor.label,
        })
      );
      await failBatch.commit();
    } catch {
      // Ignore secondary logging error
    }

    invalidateCentralLibraryCache(libraryId);
    throw err;
  }
}

async function ensureLibraryRootDoc(params: {
  libraryId: string;
  categoryId: string;
  categoryName: string;
  divisionId: string | null;
  divisionName: string | null;
  existing?: CategoryLibrary | null;
  subjectDelta?: number;
  chapterDelta?: number;
  lectureDelta?: number;
  exactCounts?: { subjectCount: number; chapterCount: number; lectureCount: number };
  nowIso: string;
  actorLabel: string;
}): Promise<CategoryLibrary> {
  const prev = params.existing || null;
  const subjectCount = params.exactCounts
    ? params.exactCounts.subjectCount
    : Math.max(0, (prev?.subjectCount || 0) + (params.subjectDelta || 0));
  const chapterCount = params.exactCounts
    ? params.exactCounts.chapterCount
    : Math.max(0, (prev?.chapterCount || 0) + (params.chapterDelta || 0));
  const lectureCount = params.exactCounts
    ? params.exactCounts.lectureCount
    : Math.max(0, (prev?.lectureCount || 0) + (params.lectureDelta || 0));

  return {
    id: params.libraryId,
    categoryId: params.categoryId,
    divisionId: params.divisionId || null,
    categoryName: (params.categoryName || params.categoryId).trim().slice(0, 160),
    divisionName: params.divisionId
      ? (params.divisionName || params.divisionId).trim().slice(0, 160)
      : null,
    version: (prev?.version || 0) + 1,
    active: true,
    importStatus: prev?.importStatus === 'failed' ? 'completed' : prev?.importStatus || 'idle',
    activeImportId: null,
    subjectCount,
    chapterCount,
    lectureCount,
    createdAt: prev?.createdAt || params.nowIso,
    updatedAt: params.nowIso,
    updatedBy: params.actorLabel,
  };
}

export async function upsertCentralLibrarySubject(params: {
  bundle: CentralLibraryBundle | null;
  libraryId: string;
  categoryId: string;
  categoryName: string;
  divisionId: string | null;
  divisionName: string | null;
  existingSubject?: CentralLibrarySubject | null;
  name: string;
  nameBn?: string;
  sortOrder: number;
  iconName?: string;
}): Promise<CentralLibraryBundle> {
  const actor = getAdminActor();
  const nowIso = new Date().toISOString();
  const name = normalizeUnicodeComparisonText(params.name).slice(0, 200);
  if (!name) throw new Error('Subject name is required.');
  const nameBn = normalizeUnicodeComparisonText(params.nameBn || '').slice(0, 200);
  const normalizedName = normalizeCentralLibraryKey(name);
  const isNew = !params.existingSubject;
  const subjectId =
    params.existingSubject?.id ||
    buildScopedLibraryEntityId('cls', params.libraryId, `${normalizedName}_${Date.now().toString(36)}`);

  const existingSubjects = params.bundle?.subjects || [];
  const nextSub: CentralLibrarySubject = {
    id: subjectId,
    libraryId: params.libraryId,
    categoryId: params.categoryId,
    divisionId: params.divisionId || null,
    name,
    ...(nameBn ? { nameBn } : {}),
    normalizedName,
    iconName: (params.iconName || params.existingSubject?.iconName || 'BookOpen').trim().slice(0, 60),
    sortOrder: Math.max(0, Math.min(100000, Math.floor(Number(params.sortOrder) || 1))),
    importVersion: (params.bundle?.library?.version || 0) + 1,
    active: true,
    createdAt: params.existingSubject?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const nextSubjects = isNew
    ? [...existingSubjects, nextSub]
    : existingSubjects.map((s) => (s.id === subjectId ? nextSub : s));
  const chapters = params.bundle?.chapters || [];
  const lectures = params.bundle?.lectures || [];

  const nextLib = await ensureLibraryRootDoc({
    libraryId: params.libraryId,
    categoryId: params.categoryId,
    categoryName: params.categoryName,
    divisionId: params.divisionId,
    divisionName: params.divisionName,
    existing: params.bundle?.library || null,
    exactCounts: {
      subjectCount: nextSubjects.length,
      chapterCount: chapters.length,
      lectureCount: lectures.length,
    },
    nowIso,
    actorLabel: actor.label,
  });

  const batch = writeBatch(db);
  batch.set(doc(db, LIBRARY_SUBJECTS_COLLECTION, subjectId), sanitizeFirestoreData(nextSub));
  batch.set(doc(db, CATEGORY_LIBRARIES_COLLECTION, params.libraryId), sanitizeFirestoreData(nextLib));
  await batch.commit();
  await confirmFirestoreWrite();

  const updated = sortBundle({ library: nextLib, subjects: nextSubjects, chapters, lectures });
  invalidateCentralLibraryCache(params.libraryId);
  libraryBundleCache.set(params.libraryId, updated);
  libraryBundleCache.set(`${params.libraryId}::admin`, updated);
  return updated;
}

export async function deleteCentralLibrarySubject(
  bundle: CentralLibraryBundle,
  subjectId: string
): Promise<CentralLibraryBundle> {
  const actor = getAdminActor();
  const nowIso = new Date().toISOString();

  const chapsToDelete = bundle.chapters.filter((c) => c.subjectId === subjectId);
  const chapIds = new Set(chapsToDelete.map((c) => c.id));
  const lecsToDelete = bundle.lectures.filter(
    (l) => l.subjectId === subjectId || chapIds.has(l.chapterId)
  );

  const ops: BatchOp[] = [
    ...lecsToDelete.map((l): BatchOp => ({
      type: 'delete',
      ref: doc(db, LIBRARY_LECTURES_COLLECTION, l.id),
    })),
    ...chapsToDelete.map((c): BatchOp => ({
      type: 'delete',
      ref: doc(db, LIBRARY_CHAPTERS_COLLECTION, c.id),
    })),
    { type: 'delete', ref: doc(db, LIBRARY_SUBJECTS_COLLECTION, subjectId) },
  ];

  await commitBatchOpsChunked(ops, 'cleaning', 'Deleting subject', {
    completedOps: 0,
    totalOps: ops.length,
  });

  const nextSubjects = bundle.subjects.filter((s) => s.id !== subjectId);
  const nextChapters = bundle.chapters.filter((c) => c.subjectId !== subjectId);
  const nextLectures = bundle.lectures.filter(
    (l) => l.subjectId !== subjectId && !chapIds.has(l.chapterId)
  );

  const nextLib = await ensureLibraryRootDoc({
    libraryId: bundle.library.id,
    categoryId: bundle.library.categoryId,
    categoryName: bundle.library.categoryName,
    divisionId: bundle.library.divisionId,
    divisionName: bundle.library.divisionName,
    existing: bundle.library,
    exactCounts: {
      subjectCount: nextSubjects.length,
      chapterCount: nextChapters.length,
      lectureCount: nextLectures.length,
    },
    nowIso,
    actorLabel: actor.label,
  });

  await setDoc(doc(db, CATEGORY_LIBRARIES_COLLECTION, bundle.library.id), sanitizeFirestoreData(nextLib));
  await confirmFirestoreWrite();

  const updated = sortBundle({
    library: nextLib,
    subjects: nextSubjects,
    chapters: nextChapters,
    lectures: nextLectures,
  });
  invalidateCentralLibraryCache(bundle.library.id);
  libraryBundleCache.set(bundle.library.id, updated);
  libraryBundleCache.set(`${bundle.library.id}::admin`, updated);
  return updated;
}

export async function upsertCentralLibraryChapter(params: {
  bundle: CentralLibraryBundle;
  subjectId: string;
  existingChapter?: CentralLibraryChapter | null;
  number: number;
  name: string;
  nameBn?: string;
}): Promise<CentralLibraryBundle> {
  const actor = getAdminActor();
  const nowIso = new Date().toISOString();
  const name = normalizeUnicodeComparisonText(params.name).slice(0, 300);
  if (!name) throw new Error('Chapter name is required.');
  const num = Math.max(1, Math.min(10000, Math.floor(Number(params.number) || 1)));
  const nameBn = normalizeUnicodeComparisonText(params.nameBn || '').slice(0, 300);
  const normalizedName = normalizeCentralLibraryKey(name);
  const isNew = !params.existingChapter;
  const chapterId =
    params.existingChapter?.id ||
    buildScopedLibraryEntityId(
      'clc',
      params.bundle.library.id,
      `${params.subjectId}_${num}_${normalizedName}_${Date.now().toString(36)}`
    );

  const nextChap: CentralLibraryChapter = {
    id: chapterId,
    libraryId: params.bundle.library.id,
    subjectId: params.subjectId,
    categoryId: params.bundle.library.categoryId,
    divisionId: params.bundle.library.divisionId,
    number: num,
    name,
    ...(nameBn ? { nameBn } : {}),
    normalizedName,
    sortOrder: num,
    importVersion: params.bundle.library.version + 1,
    active: true,
    createdAt: params.existingChapter?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const nextChapters = isNew
    ? [...params.bundle.chapters, nextChap]
    : params.bundle.chapters.map((c) => (c.id === chapterId ? nextChap : c));

  const nextLib = await ensureLibraryRootDoc({
    libraryId: params.bundle.library.id,
    categoryId: params.bundle.library.categoryId,
    categoryName: params.bundle.library.categoryName,
    divisionId: params.bundle.library.divisionId,
    divisionName: params.bundle.library.divisionName,
    existing: params.bundle.library,
    exactCounts: {
      subjectCount: params.bundle.subjects.length,
      chapterCount: nextChapters.length,
      lectureCount: params.bundle.lectures.length,
    },
    nowIso,
    actorLabel: actor.label,
  });

  const batch = writeBatch(db);
  batch.set(doc(db, LIBRARY_CHAPTERS_COLLECTION, chapterId), sanitizeFirestoreData(nextChap));
  batch.set(
    doc(db, CATEGORY_LIBRARIES_COLLECTION, params.bundle.library.id),
    sanitizeFirestoreData(nextLib)
  );
  await batch.commit();
  await confirmFirestoreWrite();

  const updated = sortBundle({
    library: nextLib,
    subjects: params.bundle.subjects,
    chapters: nextChapters,
    lectures: params.bundle.lectures,
  });
  invalidateCentralLibraryCache(params.bundle.library.id);
  libraryBundleCache.set(params.bundle.library.id, updated);
  libraryBundleCache.set(`${params.bundle.library.id}::admin`, updated);
  return updated;
}

export async function deleteCentralLibraryChapter(
  bundle: CentralLibraryBundle,
  chapterId: string
): Promise<CentralLibraryBundle> {
  const actor = getAdminActor();
  const nowIso = new Date().toISOString();
  const lecsToDelete = bundle.lectures.filter((l) => l.chapterId === chapterId);

  const ops: BatchOp[] = [
    ...lecsToDelete.map((l): BatchOp => ({
      type: 'delete',
      ref: doc(db, LIBRARY_LECTURES_COLLECTION, l.id),
    })),
    { type: 'delete', ref: doc(db, LIBRARY_CHAPTERS_COLLECTION, chapterId) },
  ];
  await commitBatchOpsChunked(ops, 'cleaning', 'Deleting chapter', {
    completedOps: 0,
    totalOps: ops.length,
  });

  const nextChapters = bundle.chapters.filter((c) => c.id !== chapterId);
  const nextLectures = bundle.lectures.filter((l) => l.chapterId !== chapterId);

  const nextLib = await ensureLibraryRootDoc({
    libraryId: bundle.library.id,
    categoryId: bundle.library.categoryId,
    categoryName: bundle.library.categoryName,
    divisionId: bundle.library.divisionId,
    divisionName: bundle.library.divisionName,
    existing: bundle.library,
    exactCounts: {
      subjectCount: bundle.subjects.length,
      chapterCount: nextChapters.length,
      lectureCount: nextLectures.length,
    },
    nowIso,
    actorLabel: actor.label,
  });

  await setDoc(doc(db, CATEGORY_LIBRARIES_COLLECTION, bundle.library.id), sanitizeFirestoreData(nextLib));
  await confirmFirestoreWrite();

  const updated = sortBundle({
    library: nextLib,
    subjects: bundle.subjects,
    chapters: nextChapters,
    lectures: nextLectures,
  });
  invalidateCentralLibraryCache(bundle.library.id);
  libraryBundleCache.set(bundle.library.id, updated);
  libraryBundleCache.set(`${bundle.library.id}::admin`, updated);
  return updated;
}

export async function upsertCentralLibraryLecture(params: {
  bundle: CentralLibraryBundle;
  subjectId: string;
  chapterId: string;
  existingLecture?: CentralLibraryLecture | null;
  title: string;
  titleBn?: string;
  sortOrder: number;
  lectureNumber?: number;
  lectureType?: 'regular' | 'full';
  description?: string;
  videoUrl?: string;
  sourceType?: SourceType;
  pdfFiles?: CourseResource[];
  slides?: ClassSlide[];
  sources?: ClassSource[];
  resources?: CourseResource[];
}): Promise<CentralLibraryBundle> {
  const actor = getAdminActor();
  const nowIso = new Date().toISOString();
  const title = normalizeUnicodeComparisonText(params.title).slice(0, 300);
  if (!title) throw new Error('Lecture title is required.');
  const titleBn = normalizeUnicodeComparisonText(params.titleBn || '').slice(0, 300);
  const normalizedTitle = normalizeCentralLibraryKey(title);
  const isNew = !params.existingLecture;
  const lectureId =
    params.existingLecture?.id ||
    buildScopedLibraryEntityId(
      'cll',
      params.bundle.library.id,
      `${params.chapterId}_${normalizedTitle}_${Date.now().toString(36)}`
    );

  const cleanVideoUrl = (params.videoUrl || '').trim();
  if (cleanVideoUrl && !/^https?:\/\//i.test(cleanVideoUrl)) {
    throw new Error('Video URL must start with http:// or https://.');
  }

  const nextLec: CentralLibraryLecture = {
    id: lectureId,
    libraryId: params.bundle.library.id,
    subjectId: params.subjectId,
    chapterId: params.chapterId,
    categoryId: params.bundle.library.categoryId,
    divisionId: params.bundle.library.divisionId,
    title,
    ...(titleBn ? { titleBn } : {}),
    normalizedTitle,
    ...(params.description?.trim() ? { description: params.description.trim().slice(0, 2000) } : {}),
    sortOrder: Math.max(0, Math.min(100000, Math.floor(Number(params.sortOrder) || 1))),
    ...(params.lectureNumber ? { lectureNumber: Math.max(1, Math.floor(params.lectureNumber)) } : {}),
    ...(params.lectureType ? { lectureType: params.lectureType } : {}),
    ...(cleanVideoUrl ? { videoUrl: cleanVideoUrl } : {}),
    ...(params.sourceType ? { sourceType: params.sourceType } : {}),
    ...(params.sources && params.sources.length > 0 ? { sources: params.sources.slice(0, 20) } : {}),
    ...(params.pdfFiles && params.pdfFiles.length > 0 ? { pdfFiles: params.pdfFiles.slice(0, 30) } : {}),
    ...(params.slides && params.slides.length > 0 ? { slides: params.slides.slice(0, 20) } : {}),
    ...(params.resources && params.resources.length > 0 ? { resources: params.resources.slice(0, 30) } : {}),
    importVersion: params.bundle.library.version + 1,
    active: true,
    createdAt: params.existingLecture?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const nextLectures = isNew
    ? [...params.bundle.lectures, nextLec]
    : params.bundle.lectures.map((l) => (l.id === lectureId ? nextLec : l));

  const nextLib = await ensureLibraryRootDoc({
    libraryId: params.bundle.library.id,
    categoryId: params.bundle.library.categoryId,
    categoryName: params.bundle.library.categoryName,
    divisionId: params.bundle.library.divisionId,
    divisionName: params.bundle.library.divisionName,
    existing: params.bundle.library,
    exactCounts: {
      subjectCount: params.bundle.subjects.length,
      chapterCount: params.bundle.chapters.length,
      lectureCount: nextLectures.length,
    },
    nowIso,
    actorLabel: actor.label,
  });

  const batch = writeBatch(db);
  batch.set(doc(db, LIBRARY_LECTURES_COLLECTION, lectureId), sanitizeFirestoreData(nextLec));
  batch.set(
    doc(db, CATEGORY_LIBRARIES_COLLECTION, params.bundle.library.id),
    sanitizeFirestoreData(nextLib)
  );
  await batch.commit();
  await confirmFirestoreWrite();

  const updated = sortBundle({
    library: nextLib,
    subjects: params.bundle.subjects,
    chapters: params.bundle.chapters,
    lectures: nextLectures,
  });
  invalidateCentralLibraryCache(params.bundle.library.id);
  libraryBundleCache.set(params.bundle.library.id, updated);
  libraryBundleCache.set(`${params.bundle.library.id}::admin`, updated);
  return updated;
}

export async function deleteCentralLibraryLecture(
  bundle: CentralLibraryBundle,
  lectureId: string
): Promise<CentralLibraryBundle> {
  const actor = getAdminActor();
  const nowIso = new Date().toISOString();
  const nextLectures = bundle.lectures.filter((l) => l.id !== lectureId);

  const nextLib = await ensureLibraryRootDoc({
    libraryId: bundle.library.id,
    categoryId: bundle.library.categoryId,
    categoryName: bundle.library.categoryName,
    divisionId: bundle.library.divisionId,
    divisionName: bundle.library.divisionName,
    existing: bundle.library,
    exactCounts: {
      subjectCount: bundle.subjects.length,
      chapterCount: bundle.chapters.length,
      lectureCount: nextLectures.length,
    },
    nowIso,
    actorLabel: actor.label,
  });

  const batch = writeBatch(db);
  batch.delete(doc(db, LIBRARY_LECTURES_COLLECTION, lectureId));
  batch.set(doc(db, CATEGORY_LIBRARIES_COLLECTION, bundle.library.id), sanitizeFirestoreData(nextLib));
  await batch.commit();
  await confirmFirestoreWrite();

  const updated = sortBundle({
    library: nextLib,
    subjects: bundle.subjects,
    chapters: bundle.chapters,
    lectures: nextLectures,
  });
  invalidateCentralLibraryCache(bundle.library.id);
  libraryBundleCache.set(bundle.library.id, updated);
  libraryBundleCache.set(`${bundle.library.id}::admin`, updated);
  return updated;
}

/**
 * Deletes a Central Library's subjects, chapters, lectures, and root document in chunked batches.
 * Preserves immutable `libraryImportHistory` audit logs and never touches courses or student progress.
 */
export async function deleteCentralLibraryCascade(libraryId: string): Promise<void> {
  getAdminActor();
  const cleanId = String(libraryId || '').trim();
  if (!cleanId || !isValidFirestoreDocId(cleanId)) return;

  const [subSnap, chapSnap, lecSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, LIBRARY_SUBJECTS_COLLECTION),
        where('libraryId', '==', cleanId),
        limit(SUBJECTS_QUERY_LIMIT)
      )
    ),
    getDocs(
      query(
        collection(db, LIBRARY_CHAPTERS_COLLECTION),
        where('libraryId', '==', cleanId),
        limit(CHAPTERS_QUERY_LIMIT)
      )
    ),
    getDocs(
      query(
        collection(db, LIBRARY_LECTURES_COLLECTION),
        where('libraryId', '==', cleanId),
        limit(LECTURES_QUERY_LIMIT)
      )
    ),
  ]);

  const ops: BatchOp[] = [
    ...lecSnap.docs.map((d): BatchOp => ({ type: 'delete', ref: d.ref })),
    ...chapSnap.docs.map((d): BatchOp => ({ type: 'delete', ref: d.ref })),
    ...subSnap.docs.map((d): BatchOp => ({ type: 'delete', ref: d.ref })),
    { type: 'delete', ref: doc(db, CATEGORY_LIBRARIES_COLLECTION, cleanId) },
  ];

  await commitBatchOpsChunked(ops, 'cleaning', 'Removing central library', {
    completedOps: 0,
    totalOps: ops.length,
  });
  await confirmFirestoreWrite();
  invalidateCentralLibraryCache(cleanId);
  invalidateCentralLibraryCache(`${cleanId}::admin`);
}

export function getLibraryDependenciesForCategory(
  categoryId: string,
  summaries: ReadonlyMap<string, CategoryLibrary>
): CentralLibraryDependencyInfo[] {
  const deps: CentralLibraryDependencyInfo[] = [];
  for (const lib of summaries.values()) {
    if (lib.categoryId !== categoryId) continue;
    deps.push({
      libraryId: lib.id,
      categoryId: lib.categoryId,
      divisionId: lib.divisionId,
      label: lib.divisionName ? `${lib.categoryName} → ${lib.divisionName}` : lib.categoryName,
      subjectCount: lib.subjectCount || 0,
      chapterCount: lib.chapterCount || 0,
      lectureCount: lib.lectureCount || 0,
      active: Boolean(lib.active),
    });
  }
  return deps;
}

export function getLibraryDependencyForDivision(
  categoryId: string,
  divisionId: string,
  summaries: ReadonlyMap<string, CategoryLibrary>
): CentralLibraryDependencyInfo | null {
  for (const lib of summaries.values()) {
    if (lib.categoryId === categoryId && lib.divisionId === divisionId) {
      return {
        libraryId: lib.id,
        categoryId: lib.categoryId,
        divisionId: lib.divisionId,
        label: lib.divisionName ? `${lib.categoryName} → ${lib.divisionName}` : lib.categoryName,
        subjectCount: lib.subjectCount || 0,
        chapterCount: lib.chapterCount || 0,
        lectureCount: lib.lectureCount || 0,
        active: Boolean(lib.active),
      };
    }
  }
  return null;
}
