import type {
  AiMcqGenerationJob,
  AiMcqTriggerMode,
  ChapterMcqTargetRecord,
  ChapterMcqTargetStatus,
  Course,
  CourseMcqLink,
  McqAutoBackfillState,
  McqChapter,
  McqSubject,
} from '../../src/types';
import { CHAPTER_MCQ_TARGET } from '../../src/lib/centralMcqValidation';
import {
  scanCoursesForEligibleSlides,
  type DiscoveredChapterInventory,
  type DiscoveredLectureSlide,
} from '../../src/lib/autoMcqDiscovery';
import {
  cancelPendingJobsForChapter,
  computeChapterStatsFromBankDocs,
  enqueueAutoAiMcqJob,
  listAiMcqGenerationJobs,
  recoverInterruptedAiMcqJobs,
  resolveJobSlideSourceKey,
  setPostJobCompletionHandler,
  withChapterWriteLock,
} from './aiMcqJobQueue';
import {
  mcqFsBatchSetDocs,
  mcqFsGetDoc,
  mcqFsListCollection,
  mcqFsSetDoc,
  type VerifiedMcqAdminCaller,
} from './mcqFirestoreBridge';

const COURSES_COLLECTION = 'courses';
const SUBJECTS_COLLECTION = 'mcqSubjects';
const CHAPTERS_COLLECTION = 'mcqChapters';
const LINKS_COLLECTION = 'courseMcqLinks';
const CENTRAL_BANK_COLLECTION = 'centralMcqBank';
const TARGETS_COLLECTION = 'chapterMcqTargets';
const BACKFILL_STATE_DOC = 'mcqAutoBackfillState/global';

interface CachedAdminSession {
  uid: string;
  email: string;
  idToken: string;
  recordedAt: number;
}

let latestVerifiedAdminSession: CachedAdminSession | null = null;
let isBackfillScanRunning = false;
let hasInitializedBootHook = false;

export function recordVerifiedAdminSession(admin: VerifiedMcqAdminCaller): void {
  if (!admin?.idToken) return;
  latestVerifiedAdminSession = {
    uid: admin.uid,
    email: admin.email || admin.uid,
    idToken: admin.idToken,
    recordedAt: Date.now(),
  };
}

function resolveEffectiveToken(explicitIdToken?: string): string | undefined {
  if (explicitIdToken && explicitIdToken.trim()) return explicitIdToken.trim();
  if (
    latestVerifiedAdminSession?.idToken &&
    Date.now() - latestVerifiedAdminSession.recordedAt < 50 * 60 * 1000
  ) {
    return latestVerifiedAdminSession.idToken;
  }
  return undefined;
}

function resolveEffectiveActor(admin?: VerifiedMcqAdminCaller): {
  uid: string;
  email: string;
  idToken?: string;
} {
  if (admin) {
    recordVerifiedAdminSession(admin);
    return {
      uid: admin.uid,
      email: admin.email || admin.uid,
      idToken: admin.idToken,
    };
  }
  if (latestVerifiedAdminSession) {
    return {
      uid: latestVerifiedAdminSession.uid,
      email: latestVerifiedAdminSession.email,
      idToken: latestVerifiedAdminSession.idToken,
    };
  }
  return {
    uid: 'system_auto_mcq',
    email: 'system@nexora-auto-mcq',
    idToken: undefined,
  };
}

export function determineChapterTargetStatus(params: {
  totalUniqueCount: number;
  hasActiveJob: boolean;
  discoveredSlidesCount: number;
  processedSlidesCount: number;
  unprocessedSlidesCount: number;
  failedSlidesCount: number;
}): ChapterMcqTargetStatus {
  const {
    totalUniqueCount,
    hasActiveJob,
    discoveredSlidesCount,
    processedSlidesCount,
    unprocessedSlidesCount,
    failedSlidesCount,
  } = params;

  if (totalUniqueCount >= CHAPTER_MCQ_TARGET) {
    return 'TARGET_REACHED';
  }
  if (hasActiveJob) {
    return 'PROCESSING';
  }
  if (discoveredSlidesCount > 0 && unprocessedSlidesCount === 0) {
    if (failedSlidesCount > 0) {
      return 'FAILED';
    }
    if (processedSlidesCount > 0) {
      return 'INSUFFICIENT_SOURCE_CONTENT';
    }
  }
  if (totalUniqueCount > 0 && discoveredSlidesCount === 0) {
    return 'WAITING_FOR_NEW_SLIDES';
  }
  if (discoveredSlidesCount === 0 && failedSlidesCount > 0) {
    return 'FAILED';
  }
  return 'NOT_STARTED';
}

function deduplicateSlidesByKey(
  slides: DiscoveredLectureSlide[]
): DiscoveredLectureSlide[] {
  const map = new Map<string, DiscoveredLectureSlide>();
  for (const slide of slides) {
    if (!map.has(slide.slideKey)) {
      map.set(slide.slideKey, slide);
    }
  }
  return Array.from(map.values());
}

function buildChapterTargetRecord(params: {
  globalSubjectId: string;
  globalSubjectName: string;
  globalChapterId: string;
  globalChapterName: string;
  totalUniqueCount: number;
  jsonCount: number;
  aiCount: number;
  inventory?: DiscoveredChapterInventory;
  jobsForChapter: AiMcqGenerationJob[];
  nowIso: string;
}): {
  record: ChapterMcqTargetRecord;
  nextEligibleSlide: DiscoveredLectureSlide | null;
} {
  const {
    globalSubjectId,
    globalSubjectName,
    globalChapterId,
    globalChapterName,
    totalUniqueCount,
    jsonCount,
    aiCount,
    inventory,
    jobsForChapter,
    nowIso,
  } = params;

  const uniqueSlides = inventory ? deduplicateSlidesByKey(inventory.slides) : [];
  const discoveredSlideKeys = uniqueSlides.map((s) => s.slideKey);

  const completedKeys = new Set<string>();
  const activeKeys = new Set<string>();
  const failedKeys = new Set<string>();
  let latestError: string | undefined;

  for (const job of jobsForChapter) {
    const sk = resolveJobSlideSourceKey(job);
    if (!sk) continue;
    if (job.status === 'completed' || job.status === 'completed_with_warnings') {
      completedKeys.add(sk);
    } else if (job.status === 'pending' || job.status === 'processing') {
      activeKeys.add(sk);
    } else if (job.status === 'failed') {
      failedKeys.add(sk);
      if (!latestError && job.errorDetails) {
        latestError = job.errorDetails;
      }
    }
  }

  for (const ck of completedKeys) {
    failedKeys.delete(ck);
    activeKeys.delete(ck);
  }
  for (const ak of activeKeys) {
    failedKeys.delete(ak);
  }

  const unprocessedSlides = uniqueSlides.filter(
    (s) =>
      !completedKeys.has(s.slideKey) &&
      !activeKeys.has(s.slideKey) &&
      !failedKeys.has(s.slideKey)
  );

  const hasActiveJob = activeKeys.size > 0;
  const remainingCount = Math.max(0, CHAPTER_MCQ_TARGET - totalUniqueCount);

  const status = determineChapterTargetStatus({
    totalUniqueCount,
    hasActiveJob,
    discoveredSlidesCount: uniqueSlides.length,
    processedSlidesCount: completedKeys.size,
    unprocessedSlidesCount: unprocessedSlides.length,
    failedSlidesCount: failedKeys.size,
  });

  const record: ChapterMcqTargetRecord = {
    id: globalChapterId,
    globalSubjectId,
    globalSubjectName,
    globalChapterId,
    globalChapterName,
    targetCount: CHAPTER_MCQ_TARGET,
    totalUniqueCount,
    jsonCount,
    aiCount,
    remainingCount,
    status,
    discoveredLectureCount: inventory ? inventory.lectureIds.size : 0,
    processedSlideCount: completedKeys.size,
    pendingSlideCount:
      remainingCount <= 0
        ? 0
        : unprocessedSlides.length + activeKeys.size,
    failedJobCount: failedKeys.size,
    discoveredSlideKeys,
    exhaustedSlideKeys: Array.from(completedKeys),
    lastUpdatedAt: nowIso,
    lastError: status === 'FAILED' ? latestError : undefined,
  };

  const nextEligibleSlide =
    remainingCount > 0 && !hasActiveJob && unprocessedSlides.length > 0
      ? unprocessedSlides[0]
      : null;

  return { record, nextEligibleSlide };
}

async function persistCatalogAndLinks(
  scan: ReturnType<typeof scanCoursesForEligibleSlides>,
  idToken?: string
): Promise<void> {
  if (scan.newSubjectsToCreate.length > 0) {
    await mcqFsBatchSetDocs(
      SUBJECTS_COLLECTION,
      scan.newSubjectsToCreate.map((s) => ({ docId: s.id, data: s })),
      idToken
    );
  }
  if (scan.newChaptersToCreate.length > 0) {
    await mcqFsBatchSetDocs(
      CHAPTERS_COLLECTION,
      scan.newChaptersToCreate.map((c) => ({ docId: c.id, data: c })),
      idToken
    );
  }
  if (scan.newLinksToCreate.length > 0) {
    await mcqFsBatchSetDocs(
      LINKS_COLLECTION,
      scan.newLinksToCreate.map((l) => ({ docId: l.id, data: l })),
      idToken
    );
  }
}

async function loadCatalogAndCourses(idToken?: string): Promise<{
  courses: Course[];
  subjects: McqSubject[];
  chapters: McqChapter[];
  links: CourseMcqLink[];
  bankDocs: Array<{ id: string; data: Record<string, any> }>;
  jobs: AiMcqGenerationJob[];
}> {
  const [courseDocs, subDocs, chapDocs, linkDocs, bankDocs, jobs] =
    await Promise.all([
      mcqFsListCollection(COURSES_COLLECTION, idToken),
      mcqFsListCollection(SUBJECTS_COLLECTION, idToken),
      mcqFsListCollection(CHAPTERS_COLLECTION, idToken),
      mcqFsListCollection(LINKS_COLLECTION, idToken),
      mcqFsListCollection(CENTRAL_BANK_COLLECTION, idToken),
      listAiMcqGenerationJobs(idToken),
    ]);

  return {
    courses: courseDocs.map((d) => ({ ...(d.data as Course), id: d.data?.id || d.id })),
    subjects: subDocs.map((d) => ({ ...(d.data as McqSubject), id: d.data?.id || d.id })),
    chapters: chapDocs.map((d) => ({ ...(d.data as McqChapter), id: d.data?.id || d.id })),
    links: linkDocs.map((d) => ({ ...(d.data as CourseMcqLink), id: d.data?.id || d.id })),
    bankDocs,
    jobs,
  };
}

/**
 * Recomputes ChapterMcqTargetRecord(s) cleanly and either cancels pending jobs (>= 100)
 * or chains the next eligible unprocessed slide if < 100.
 */
export async function recalculateChapterTargets(params: {
  chapterIds?: string[];
  admin?: VerifiedMcqAdminCaller;
  triggerModeForNextSlide?: AiMcqTriggerMode;
  autoEnqueueNext?: boolean;
}): Promise<ChapterMcqTargetRecord[]> {
  const actor = resolveEffectiveActor(params.admin);
  const token = resolveEffectiveToken(actor.idToken);
  const nowIso = new Date().toISOString();

  const { courses, subjects, chapters, links, bankDocs, jobs } =
    await loadCatalogAndCourses(token);

  const scan = scanCoursesForEligibleSlides({
    courses,
    existingSubjects: subjects,
    existingChapters: chapters,
    existingLinks: links,
    nowIso,
  });

  if (
    scan.newSubjectsToCreate.length > 0 ||
    scan.newChaptersToCreate.length > 0 ||
    scan.newLinksToCreate.length > 0
  ) {
    await persistCatalogAndLinks(scan, token);
  }

  const allSubjectsMap = new Map<string, McqSubject>();
  for (const s of [...subjects, ...scan.newSubjectsToCreate]) {
    allSubjectsMap.set(s.id, s);
  }
  const allChaptersMap = new Map<string, McqChapter>();
  for (const c of [...chapters, ...scan.newChaptersToCreate]) {
    allChaptersMap.set(c.id, c);
  }

  const targetChapterIds = new Set<string>();
  if (Array.isArray(params.chapterIds) && params.chapterIds.length > 0) {
    for (const id of params.chapterIds) {
      if (id && id.trim()) targetChapterIds.add(id.trim());
    }
  } else {
    for (const c of allChaptersMap.values()) targetChapterIds.add(c.id);
    for (const chId of scan.chaptersById.keys()) targetChapterIds.add(chId);
    for (const d of bankDocs) {
      if (d.data?.status !== 'inactive' && d.data?.globalChapterId) {
        targetChapterIds.add(String(d.data.globalChapterId));
      }
    }
    for (const j of jobs) {
      if (j.globalChapterId) targetChapterIds.add(j.globalChapterId);
    }
  }

  const updatedRecords: ChapterMcqTargetRecord[] = [];
  const shouldEnqueue = params.autoEnqueueNext !== false;

  for (const globalChapterId of targetChapterIds) {
    const chapObj = allChaptersMap.get(globalChapterId);
    const inv = scan.chaptersById.get(globalChapterId);
    const globalSubjectId =
      inv?.globalSubjectId || chapObj?.subjectId || 'unknown_subject';
    const subObj = allSubjectsMap.get(globalSubjectId);
    const globalSubjectName =
      inv?.globalSubjectName || subObj?.name || globalSubjectId;
    const globalChapterName =
      inv?.globalChapterName || chapObj?.name || globalChapterId;

    const stats = await computeChapterStatsFromBankDocs(bankDocs, globalChapterId);
    const chapterJobs = jobs.filter((j) => j.globalChapterId === globalChapterId);

    if (stats.totalUniqueCount >= CHAPTER_MCQ_TARGET) {
      const hasPending = chapterJobs.some((j) => j.status === 'pending');
      if (hasPending) {
        await cancelPendingJobsForChapter(globalChapterId, token);
      }
    }

    const { record, nextEligibleSlide } = buildChapterTargetRecord({
      globalSubjectId,
      globalSubjectName,
      globalChapterId,
      globalChapterName,
      totalUniqueCount: stats.totalUniqueCount,
      jsonCount: stats.jsonCount,
      aiCount: stats.aiCount,
      inventory: inv,
      jobsForChapter: chapterJobs,
      nowIso,
    });

    if (shouldEnqueue && nextEligibleSlide && record.remainingCount > 0) {
      const createdJob = await enqueueAutoAiMcqJob({
        sourceUrl: nextEligibleSlide.sourceUrl,
        sourceFileId: nextEligibleSlide.sourceFileId,
        sourceFileName: nextEligibleSlide.fileNameHint,
        sourceKind: nextEligibleSlide.sourceKind,
        slideSourceKey: nextEligibleSlide.slideKey,
        globalSubjectId,
        globalSubjectName,
        globalChapterId,
        globalChapterName,
        courseId: nextEligibleSlide.courseId,
        courseSubjectId: nextEligibleSlide.courseSubjectId,
        courseChapterId: nextEligibleSlide.courseChapterId,
        lectureId: nextEligibleSlide.lectureId,
        lectureTitle: nextEligibleSlide.lectureTitle,
        targetCount: record.remainingCount,
        triggerMode: params.triggerModeForNextSlide || 'auto_lecture',
        idToken: token,
        createdBy: actor.email,
        createdByUid: actor.uid,
      });

      if (createdJob) {
        record.status = 'PROCESSING';
      }
    }

    updatedRecords.push(record);
  }

  if (updatedRecords.length > 0) {
    await mcqFsBatchSetDocs(
      TARGETS_COLLECTION,
      updatedRecords.map((r) => ({ docId: r.id, data: r })),
      token
    );
  }

  return updatedRecords;
}

/**
 * Automatically invoked after any single course/lecture create or update write is confirmed saved in Firestore.
 * Discovers any new/updated eligible slides, creates missing global mappings, and queues generation if chapter < 100.
 */
export async function syncSingleCourseSlides(params: {
  courseId: string;
  courseData?: Course;
  admin: VerifiedMcqAdminCaller;
}): Promise<{
  discoveredSlides: number;
  jobsCreated: number;
  updatedChapters: ChapterMcqTargetRecord[];
}> {
  const actor = resolveEffectiveActor(params.admin);
  const token = resolveEffectiveToken(actor.idToken);
  const nowIso = new Date().toISOString();

  await recoverInterruptedAiMcqJobs(token);

  let targetCourse = params.courseData;
  if (!targetCourse) {
    const courseRes = await mcqFsGetDoc(`${COURSES_COLLECTION}/${params.courseId}`, token);
    if (!courseRes.exists) {
      return { discoveredSlides: 0, jobsCreated: 0, updatedChapters: [] };
    }
    targetCourse = {
      ...(courseRes.data as Course),
      id: courseRes.data?.id || params.courseId,
    };
  }

  const [subDocs, chapDocs, linkDocs] = await Promise.all([
    mcqFsListCollection(SUBJECTS_COLLECTION, token),
    mcqFsListCollection(CHAPTERS_COLLECTION, token),
    mcqFsListCollection(LINKS_COLLECTION, token),
  ]);

  const singleScan = scanCoursesForEligibleSlides({
    courses: [targetCourse],
    existingSubjects: subDocs.map((d) => ({ ...(d.data as McqSubject), id: d.data?.id || d.id })),
    existingChapters: chapDocs.map((d) => ({ ...(d.data as McqChapter), id: d.data?.id || d.id })),
    existingLinks: linkDocs.map((d) => ({ ...(d.data as CourseMcqLink), id: d.data?.id || d.id })),
    nowIso,
  });

  await persistCatalogAndLinks(singleScan, token);

  const touchedChapterIds = Array.from(singleScan.chaptersById.keys());
  if (touchedChapterIds.length === 0) {
    return { discoveredSlides: 0, jobsCreated: 0, updatedChapters: [] };
  }

  const jobsBefore = await listAiMcqGenerationJobs(token);
  const updatedChapters = await recalculateChapterTargets({
    chapterIds: touchedChapterIds,
    admin: params.admin,
    triggerModeForNextSlide: 'auto_lecture',
    autoEnqueueNext: true,
  });
  const jobsAfter = await listAiMcqGenerationJobs(token);

  return {
    discoveredSlides: singleScan.eligibleSlidesFound,
    jobsCreated: Math.max(0, jobsAfter.length - jobsBefore.length),
    updatedChapters,
  };
}

/**
 * Full automatic backfill scanner over ALL existing Courses -> Subjects -> Chapters -> Lectures -> Eligible Slides.
 * Safe against restarts and idempotent (skips completed chapters >= 100 and already processed slides).
 */
export async function runFullExistingCourseBackfill(params?: {
  forceRescan?: boolean;
  admin?: VerifiedMcqAdminCaller;
}): Promise<McqAutoBackfillState> {
  const actor = resolveEffectiveActor(params?.admin);
  const token = resolveEffectiveToken(actor.idToken);

  if (isBackfillScanRunning) {
    const currentRes = await mcqFsGetDoc(BACKFILL_STATE_DOC, token).catch(() => ({
      exists: false,
      data: {},
    }));
    if (currentRes.exists) {
      return currentRes.data as McqAutoBackfillState;
    }
  }

  if (!params?.forceRescan) {
    try {
      const existingState = await mcqFsGetDoc(BACKFILL_STATE_DOC, token);
      const stateData = existingState.data as McqAutoBackfillState | undefined;
      if (stateData && stateData.status === 'completed') {
        await recoverInterruptedAiMcqJobs(token);
        return stateData;
      }
    } catch (err: any) {
      const msg = String(err?.message || err || '').toLowerCase();
      if (msg.includes('resource_exhausted') || msg.includes('quota exceeded')) {
        throw err;
      }
      // Proceed to full scan only if state doc is absent or unreadable for non-quota reasons
    }
  }

  isBackfillScanRunning = true;
  const startedAt = new Date().toISOString();

  try {
    await recoverInterruptedAiMcqJobs(token);

    const { courses, subjects, chapters, links, bankDocs, jobs } =
      await loadCatalogAndCourses(token);

    const scanningState: McqAutoBackfillState = {
      id: 'global',
      status: 'scanning',
      totalCourses: courses.length,
      scannedCourses: 0,
      totalLectures: 0,
      eligibleSlidesFound: 0,
      jobsCreated: 0,
      skippedCompletedChapters: 0,
      skippedAlreadyProcessedSlides: 0,
      lastScanStartedAt: startedAt,
      updatedAt: startedAt,
    };
    await mcqFsSetDoc(BACKFILL_STATE_DOC, scanningState, token);

    const scan = scanCoursesForEligibleSlides({
      courses,
      existingSubjects: subjects,
      existingChapters: chapters,
      existingLinks: links,
      nowIso: startedAt,
    });

    await persistCatalogAndLinks(scan, token);

    const allSubjectsMap = new Map<string, McqSubject>();
    for (const s of [...subjects, ...scan.newSubjectsToCreate]) {
      allSubjectsMap.set(s.id, s);
    }
    const allChaptersMap = new Map<string, McqChapter>();
    for (const c of [...chapters, ...scan.newChaptersToCreate]) {
      allChaptersMap.set(c.id, c);
    }

    const allChapterIds = new Set<string>([
      ...Array.from(allChaptersMap.keys()),
      ...Array.from(scan.chaptersById.keys()),
    ]);

    let jobsCreated = 0;
    let skippedCompletedChapters = 0;
    let skippedAlreadyProcessedSlides = 0;
    const targetRecords: ChapterMcqTargetRecord[] = [];
    const nowIso = new Date().toISOString();

    for (const globalChapterId of allChapterIds) {
      const inv = scan.chaptersById.get(globalChapterId);
      const chapObj = allChaptersMap.get(globalChapterId);
      const globalSubjectId = inv?.globalSubjectId || chapObj?.subjectId || 'unknown_subject';
      const subObj = allSubjectsMap.get(globalSubjectId);
      const globalSubjectName = inv?.globalSubjectName || subObj?.name || globalSubjectId;
      const globalChapterName = inv?.globalChapterName || chapObj?.name || globalChapterId;

      const stats = await withChapterWriteLock(globalChapterId, () =>
        computeChapterStatsFromBankDocs(bankDocs, globalChapterId)
      );
      const chapterJobs = jobs.filter((j) => j.globalChapterId === globalChapterId);

      const { record, nextEligibleSlide } = buildChapterTargetRecord({
        globalSubjectId,
        globalSubjectName,
        globalChapterId,
        globalChapterName,
        totalUniqueCount: stats.totalUniqueCount,
        jsonCount: stats.jsonCount,
        aiCount: stats.aiCount,
        inventory: inv,
        jobsForChapter: chapterJobs,
        nowIso,
      });

      const uniqueSlidesCount = inv ? deduplicateSlidesByKey(inv.slides).length : 0;

      if (stats.totalUniqueCount >= CHAPTER_MCQ_TARGET) {
        if (uniqueSlidesCount > 0) skippedCompletedChapters++;
      } else {
        skippedAlreadyProcessedSlides += record.processedSlideCount;
        if (nextEligibleSlide && record.remainingCount > 0) {
          const created = await enqueueAutoAiMcqJob({
            sourceUrl: nextEligibleSlide.sourceUrl,
            sourceFileId: nextEligibleSlide.sourceFileId,
            sourceFileName: nextEligibleSlide.fileNameHint,
            sourceKind: nextEligibleSlide.sourceKind,
            slideSourceKey: nextEligibleSlide.slideKey,
            globalSubjectId,
            globalSubjectName,
            globalChapterId,
            globalChapterName,
            courseId: nextEligibleSlide.courseId,
            courseSubjectId: nextEligibleSlide.courseSubjectId,
            courseChapterId: nextEligibleSlide.courseChapterId,
            lectureId: nextEligibleSlide.lectureId,
            lectureTitle: nextEligibleSlide.lectureTitle,
            targetCount: record.remainingCount,
            triggerMode: 'auto_backfill',
            idToken: token,
            createdBy: actor.email,
            createdByUid: actor.uid,
          });
          if (created) {
            jobsCreated++;
            record.status = 'PROCESSING';
          }
        }
      }

      targetRecords.push(record);
    }

    if (targetRecords.length > 0) {
      await mcqFsBatchSetDocs(
        TARGETS_COLLECTION,
        targetRecords.map((r) => ({ docId: r.id, data: r })),
        token
      );
    }

    const completedAt = new Date().toISOString();
    const completedState: McqAutoBackfillState = {
      id: 'global',
      status: 'completed',
      totalCourses: scan.totalCourses,
      scannedCourses: scan.totalCourses,
      totalLectures: scan.totalLectures,
      eligibleSlidesFound: scan.eligibleSlidesFound,
      jobsCreated,
      skippedCompletedChapters,
      skippedAlreadyProcessedSlides,
      lastScanStartedAt: startedAt,
      lastScanCompletedAt: completedAt,
      updatedAt: completedAt,
    };
    await mcqFsSetDoc(BACKFILL_STATE_DOC, completedState, token);
    return completedState;
  } catch (err: any) {
    const failedAt = new Date().toISOString();
    const failState: McqAutoBackfillState = {
      id: 'global',
      status: 'failed',
      totalCourses: 0,
      scannedCourses: 0,
      totalLectures: 0,
      eligibleSlidesFound: 0,
      jobsCreated: 0,
      skippedCompletedChapters: 0,
      skippedAlreadyProcessedSlides: 0,
      lastScanStartedAt: startedAt,
      lastError: err?.message || 'Backfill scan failed.',
      updatedAt: failedAt,
    };
    try {
      await mcqFsSetDoc(BACKFILL_STATE_DOC, failState, token);
    } catch {}
    return failState;
  } finally {
    isBackfillScanRunning = false;
  }
}

export async function getAutoMcqDashboardData(idToken?: string): Promise<{
  backfillState: McqAutoBackfillState | null;
  chapterTargets: ChapterMcqTargetRecord[];
  jobs: AiMcqGenerationJob[];
}> {
  const token = resolveEffectiveToken(idToken);
  const [backfillRes, targetDocs, jobs] = await Promise.all([
    mcqFsGetDoc(BACKFILL_STATE_DOC, token),
    mcqFsListCollection(TARGETS_COLLECTION, token),
    listAiMcqGenerationJobs(token),
  ]);

  const chapterTargets = targetDocs
    .map((d) => ({
      ...(d.data as ChapterMcqTargetRecord),
      id: d.data?.id || d.id,
      globalChapterId: d.data?.globalChapterId || d.id,
    }))
    .sort((a, b) => {
      if (a.status === 'PROCESSING' && b.status !== 'PROCESSING') return -1;
      if (b.status === 'PROCESSING' && a.status !== 'PROCESSING') return 1;
      return a.globalChapterName.localeCompare(b.globalChapterName);
    });

  return {
    backfillState: backfillRes.exists
      ? ({ ...(backfillRes.data as McqAutoBackfillState), id: 'global' } as McqAutoBackfillState)
      : null,
    chapterTargets,
    jobs,
  };
}

/**
 * Registers the post-job chapter progression hook and optionally triggers startup recovery + backfill.
 */
export function initializeAutoMcqAutomation(): void {
  if (!hasInitializedBootHook) {
    hasInitializedBootHook = true;
    setPostJobCompletionHandler(async (finishedJob, idToken) => {
      if (!finishedJob?.globalChapterId) return;
      const effectiveToken = resolveEffectiveToken(idToken);
      await recalculateChapterTargets({
        chapterIds: [finishedJob.globalChapterId],
        admin: effectiveToken
          ? {
              uid: latestVerifiedAdminSession?.uid || finishedJob.createdByUid || 'admin',
              email: latestVerifiedAdminSession?.email || finishedJob.createdBy || 'admin',
              emailVerified: true,
              role: 'admin',
              idToken: effectiveToken,
            }
          : undefined,
        triggerModeForNextSlide: finishedJob.triggerMode || 'auto_backfill',
        autoEnqueueNext: true,
      });
    });
  }
}

export async function runStartupRecoveryAndBackfillIfPossible(): Promise<void> {
  initializeAutoMcqAutomation();
  try {
    await runFullExistingCourseBackfill({ forceRescan: false });
  } catch {
    // Expected when server runs without service account credentials or when quota cooldown applies
  }
}

// Automatically wire the post-job progression hook on module import
initializeAutoMcqAutomation();
