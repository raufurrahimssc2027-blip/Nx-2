import type {
  AiMcqGenerationJob,
  AiMcqTriggerMode,
  CentralMcqQuestion,
  McqImportHistory,
} from '../../src/types';
import {
  CHAPTER_MCQ_TARGET,
  clampAiMcqTargetCount,
  clampAutoMcqChapterGapTarget,
  generateContentHash,
  normalizeMcqText,
  parseAndValidateGoogleDriveSourceUrl,
  parseAndValidateLectureSlideSourceUrl,
} from '../../src/lib/centralMcqValidation';
import {
  downloadLectureSlideContent,
  DriveSlideAccessError,
  probeLectureSlideSource,
} from './driveSlideService';
import {
  generateMcqsFromSlideWithGemini,
  GeminiGenerationError,
} from './geminiMcqGenerator';
import {
  analyzeGeminiError,
  isFirestoreInQuotaCooldown,
  markFirestoreQuotaCooldown,
  recordGeminiApiError,
  registerQuotaResumeHandler,
  scheduleAutomaticResume,
} from './geminiQuotaMonitor';
import {
  isFirestoreQuotaExhaustedError,
  mcqFsBatchSetDocs,
  mcqFsGetDoc,
  mcqFsListCollection,
  mcqFsSetDoc,
  mcqFsUpdateDoc,
  type VerifiedMcqAdminCaller,
} from './mcqFirestoreBridge';

const JOBS_COLLECTION = 'aiMcqGenerationJobs';
const CENTRAL_BANK_COLLECTION = 'centralMcqBank';
const SUBJECTS_COLLECTION = 'mcqSubjects';
const CHAPTERS_COLLECTION = 'mcqChapters';
const IMPORT_HISTORY_COLLECTION = 'mcqImportHistory';

export interface CreateAiMcqJobParams {
  sourceUrl: string;
  globalSubjectId: string;
  globalChapterId: string;
  targetCount: number;
  board?: string;
  year?: string;
  importance?: string;
  admin: VerifiedMcqAdminCaller;
  driveAccessToken?: string;
}

export interface CreateAutoAiMcqJobParams {
  sourceUrl: string;
  sourceFileId: string;
  sourceFileName: string;
  sourceKind?: string;
  slideSourceKey: string;
  globalSubjectId: string;
  globalSubjectName: string;
  globalChapterId: string;
  globalChapterName: string;
  courseId: string;
  courseSubjectId: string;
  courseChapterId: string;
  lectureId: string;
  lectureTitle: string;
  targetCount: number;
  triggerMode: AiMcqTriggerMode;
  idToken?: string;
  createdBy: string;
  createdByUid?: string;
  driveAccessToken?: string;
}

export interface ChapterQuestionStats {
  totalUniqueCount: number;
  jsonCount: number;
  aiCount: number;
  remainingCount: number;
  existingHashes: Set<string>;
  existingChapterStems: string[];
}

interface QueuedExecutionContext {
  jobId: string;
  idToken?: string;
  driveAccessToken?: string;
}

type PostJobCompletionHandler = (
  job: AiMcqGenerationJob,
  idToken?: string
) => Promise<void>;

const jobQueue: QueuedExecutionContext[] = [];
const activeOrQueuedJobIds = new Set<string>();
const activeJobKeys = new Map<string, string>(); // `${sourceKey}::${globalChapterId}` -> jobId
const chapterWriteLocks = new Map<string, Promise<void>>();

let isWorkerRunning = false;
let postJobCompletionHandler: PostJobCompletionHandler | null = null;
let hasRecoveredOnBoot = false;
let lastRecoveryAtMs = 0;
const RECOVERY_COOLDOWN_MS = 3 * 60 * 1000;

export function setPostJobCompletionHandler(handler: PostJobCompletionHandler | null): void {
  postJobCompletionHandler = handler;
}

function makeActiveKey(sourceKeyOrFileId: string, chapterId: string): string {
  return `${sourceKeyOrFileId}::${chapterId}`;
}

export function resolveJobSlideSourceKey(job: Partial<AiMcqGenerationJob>): string {
  if (typeof job.slideSourceKey === 'string' && job.slideSourceKey.trim()) {
    return job.slideSourceKey.trim();
  }
  if (typeof job.sourceUrl === 'string' && job.sourceUrl.trim()) {
    const parsed = parseAndValidateLectureSlideSourceUrl(job.sourceUrl, {
      allowDirectPdfOrStorageUrl: true,
    });
    if (parsed.canonicalKey) return parsed.canonicalKey;
  }
  if (typeof job.sourceFileId === 'string' && job.sourceFileId.trim()) {
    return job.sourceFileId.startsWith('url_')
      ? job.sourceFileId
      : `gdrive_${job.sourceFileId}`;
  }
  return '';
}

/**
 * Sequential per-Global-Chapter async mutex preventing race conditions across concurrent batches or jobs.
 */
export async function withChapterWriteLock<T>(
  globalChapterId: string,
  fn: () => Promise<T>
): Promise<T> {
  const key = String(globalChapterId || '__global__').trim() || '__global__';
  const prev = chapterWriteLocks.get(key) || Promise.resolve();
  let releaseCurrent!: () => void;
  const currentDone = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const tail = prev.then(() => currentDone);
  chapterWriteLocks.set(key, tail);

  await prev;
  try {
    return await fn();
  } finally {
    releaseCurrent();
    if (chapterWriteLocks.get(key) === tail) {
      chapterWriteLocks.delete(key);
    }
  }
}

export class JobSubmissionError extends Error {
  statusCode: number;
  code: string;
  existingJob?: AiMcqGenerationJob;

  constructor(
    message: string,
    statusCode = 400,
    code = 'JOB_SUBMISSION_ERROR',
    existingJob?: AiMcqGenerationJob
  ) {
    super(message);
    this.name = 'JobSubmissionError';
    this.statusCode = statusCode;
    this.code = code;
    this.existingJob = existingJob;
  }
}

export async function listAiMcqGenerationJobs(
  idToken?: string
): Promise<AiMcqGenerationJob[]> {
  const docs = await mcqFsListCollection(JOBS_COLLECTION, idToken);
  const jobs = docs.map((d) => ({
    ...(d.data as AiMcqGenerationJob),
    id: d.data?.id || d.id,
    jobId: d.data?.jobId || d.id,
  }));
  jobs.sort(
    (a, b) =>
      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );
  return jobs;
}

export async function getAiMcqGenerationJobById(
  jobId: string,
  idToken?: string
): Promise<AiMcqGenerationJob | null> {
  const res = await mcqFsGetDoc(`${JOBS_COLLECTION}/${jobId}`, idToken);
  if (!res.exists) return null;
  return {
    ...(res.data as AiMcqGenerationJob),
    id: res.data?.id || jobId,
    jobId: res.data?.jobId || jobId,
  };
}

/**
 * Pure computation of exact active unique MCQ counts in a Global Chapter from raw centralMcqBank docs.
 */
export async function computeChapterStatsFromBankDocs(
  bankDocs: Array<{ id: string; data: Record<string, any> }>,
  globalChapterId: string
): Promise<ChapterQuestionStats> {
  const existingHashes = new Set<string>();
  const chapterSeenKeys = new Set<string>();
  const existingChapterStems: string[] = [];
  let jsonCount = 0;
  let aiCount = 0;

  for (const d of bankDocs) {
    const data = d.data || {};
    if (data.status === 'inactive') continue;

    let hash = '';
    if (typeof data.contentHash === 'string' && data.contentHash.trim()) {
      hash = data.contentHash.trim();
    } else if (data.question && Array.isArray(data.options)) {
      hash = await generateContentHash(String(data.question), data.options);
    }
    if (hash) {
      existingHashes.add(hash);
    }

    if (data.globalChapterId === globalChapterId) {
      const uniqueKey =
        hash ||
        (typeof data.question === 'string' && data.question.trim()
          ? `stem:${normalizeMcqText(data.question)}`
          : `doc:${d.id}`);

      if (!chapterSeenKeys.has(uniqueKey)) {
        chapterSeenKeys.add(uniqueKey);
        if (typeof data.question === 'string' && data.question.trim()) {
          existingChapterStems.push(data.question);
        }
        const src = String(data.source || '').toLowerCase();
        if (src.startsWith('ai_')) {
          aiCount++;
        } else {
          jsonCount++;
        }
      }
    }
  }

  const totalUniqueCount = chapterSeenKeys.size;
  return {
    totalUniqueCount,
    jsonCount,
    aiCount,
    remainingCount: Math.max(0, CHAPTER_MCQ_TARGET - totalUniqueCount),
    existingHashes,
    existingChapterStems,
  };
}

export async function loadChapterQuestionStats(
  globalChapterId: string,
  idToken?: string
): Promise<ChapterQuestionStats> {
  const docs = await mcqFsListCollection(CENTRAL_BANK_COLLECTION, idToken);
  return computeChapterStatsFromBankDocs(docs, globalChapterId);
}

/**
 * Cancels lingering 'pending' jobs on a chapter that has already reached >= 100 unique MCQs.
 */
export async function cancelPendingJobsForChapter(
  globalChapterId: string,
  idToken?: string
): Promise<number> {
  const allJobs = await listAiMcqGenerationJobs(idToken);
  const nowIso = new Date().toISOString();
  let cancelled = 0;

  for (const job of allJobs) {
    if (job.globalChapterId === globalChapterId && job.status === 'pending') {
      await mcqFsUpdateDoc(
        `${JOBS_COLLECTION}/${job.jobId}`,
        {
          status: 'completed_with_warnings',
          warnings: [
            ...(Array.isArray(job.warnings) ? job.warnings : []),
            'এই অধ্যায়ে ইতিমধ্যেই ১০০টি ইউনিক MCQ পূর্ণ হওয়ায় অবশিষ্ট অপেক্ষমান জব স্বয়ংক্রিয়ভাবে সম্পন্ন করা হয়েছে।',
          ],
          completedAt: nowIso,
          updatedAt: nowIso,
        },
        idToken
      );
      cancelled++;
    }
  }

  return cancelled;
}

/**
 * Recovers interrupted 'processing' jobs and re-enqueues all 'pending' jobs safely after a server restart.
 */
export async function recoverInterruptedAiMcqJobs(
  idToken?: string,
  force = false
): Promise<void> {
  const nowMs = Date.now();
  if (!force && hasRecoveredOnBoot) {
    if (!idToken || nowMs - lastRecoveryAtMs < RECOVERY_COOLDOWN_MS) {
      return;
    }
  }
  try {
    const docs = await mcqFsListCollection(JOBS_COLLECTION, idToken);
    hasRecoveredOnBoot = true;
    lastRecoveryAtMs = nowMs;
    const nowIso = new Date().toISOString();

    for (const entry of docs) {
      const data = entry.data || {};
      const status = data.status;
      if (activeOrQueuedJobIds.has(entry.id)) continue;

      if (status === 'processing') {
        const retries = Number(data.retryCount || 0);
        if (retries < 3) {
          await mcqFsUpdateDoc(
            `${JOBS_COLLECTION}/${entry.id}`,
            {
              status: 'pending',
              retryCount: retries + 1,
              errorCode: 'RECOVERED_AFTER_RESTART',
              errorDetails: undefined,
              updatedAt: nowIso,
            },
            idToken
          );
          const slideKey = resolveJobSlideSourceKey(data as AiMcqGenerationJob);
          if (slideKey && data.globalChapterId) {
            activeJobKeys.set(makeActiveKey(slideKey, String(data.globalChapterId)), entry.id);
          }
          enqueueExecution({ jobId: entry.id, idToken });
        } else {
          await mcqFsUpdateDoc(
            `${JOBS_COLLECTION}/${entry.id}`,
            {
              status: 'failed',
              errorCode: 'SERVER_RESTARTED',
              errorDetails:
                'সার্ভার বারবার রিস্টার্ট হওয়ায় কাজটি স্থগিত রয়েছে। "Retry Job" বাটনে ক্লিক করে পুনরায় চালান।',
              updatedAt: nowIso,
            },
            idToken
          );
        }
      } else if (status === 'pending') {
        const slideKey = resolveJobSlideSourceKey(data as AiMcqGenerationJob);
        if (slideKey && data.globalChapterId) {
          activeJobKeys.set(makeActiveKey(slideKey, String(data.globalChapterId)), entry.id);
        }
        enqueueExecution({ jobId: entry.id, idToken });
      } else if (status === 'paused_quota') {
        // Recover paused job: if reset timestamp already passed or missing, resume; otherwise schedule timer
        const resetTime = data.quotaResetAt ? new Date(data.quotaResetAt).getTime() : 0;
        const now = Date.now();
        if (!resetTime || resetTime <= now) {
          await mcqFsUpdateDoc(
            `${JOBS_COLLECTION}/${entry.id}`,
            {
              status: 'pending',
              resumeAt: nowIso,
              errorDetails: undefined,
              errorCode: undefined,
              updatedAt: nowIso,
            },
            idToken
          );
          const slideKey = resolveJobSlideSourceKey(data as AiMcqGenerationJob);
          if (slideKey && data.globalChapterId) {
            activeJobKeys.set(makeActiveKey(slideKey, String(data.globalChapterId)), entry.id);
          }
          enqueueExecution({ jobId: entry.id, idToken });
        } else {
          const delaySec = Math.max(5, Math.ceil((resetTime - now) / 1000));
          scheduleAutomaticResume(delaySec);
        }
      }
    }
  } catch {
    // Ignore on startup when Admin SDK credentials are not present in environment
  }
}

/**
 * Resumes all paused_quota jobs automatically or manually.
 */
export async function resumePausedAiMcqJobs(idToken?: string): Promise<{
  resumedCount: number;
  jobs: AiMcqGenerationJob[];
}> {
  if (isFirestoreInQuotaCooldown()) {
    console.info('[AiMcqJobQueue] Skipping paused job resume: Firestore quota cooldown is active.');
    return { resumedCount: 0, jobs: [] };
  }

  let allJobs: AiMcqGenerationJob[];
  try {
    allJobs = await listAiMcqGenerationJobs(idToken);
  } catch (err) {
    if (isFirestoreQuotaExhaustedError(err)) {
      markFirestoreQuotaCooldown();
      console.info('[AiMcqJobQueue] Skipping paused job resume: Firestore quota exhausted.');
      return { resumedCount: 0, jobs: [] };
    }
    throw err;
  }

  const paused = allJobs.filter((j) => j.status === 'paused_quota');
  const resumed: AiMcqGenerationJob[] = [];
  const nowIso = new Date().toISOString();

  for (const job of paused) {
    try {
      const stats = await loadChapterQuestionStats(job.globalChapterId, idToken);
      if (stats.remainingCount <= 0) {
        await mcqFsUpdateDoc(
          `${JOBS_COLLECTION}/${job.jobId}`,
          {
            status: 'completed_with_warnings',
            warnings: [
              ...(Array.isArray(job.warnings) ? job.warnings : []),
              'এই অধ্যায়ে ইতিমধ্যেই ১০০টি ইউনিক MCQ পূর্ণ হয়েছে। স্থগিত কাজটি সম্পন্ন করা হলো।',
            ],
            completedAt: nowIso,
            updatedAt: nowIso,
          },
          idToken
        );
        continue;
      }

      await mcqFsUpdateDoc(
        `${JOBS_COLLECTION}/${job.jobId}`,
        {
          status: 'pending',
          resumeAt: nowIso,
          errorDetails: undefined,
          errorCode: undefined,
          updatedAt: nowIso,
        },
        idToken
      );

      const slideKey = resolveJobSlideSourceKey(job);
      if (slideKey && job.globalChapterId) {
        activeJobKeys.set(makeActiveKey(slideKey, job.globalChapterId), job.jobId);
      }
      enqueueExecution({ jobId: job.jobId, idToken });
      resumed.push({ ...job, status: 'pending', resumeAt: nowIso });
    } catch (err) {
      if (isFirestoreQuotaExhaustedError(err)) {
        markFirestoreQuotaCooldown();
        console.info('[AiMcqJobQueue] Stopping paused job resume loop: Firestore quota exhausted.');
        break;
      }
      throw err;
    }
  }

  return { resumedCount: resumed.length, jobs: resumed };
}

// Register auto-resume callback with quota monitor
registerQuotaResumeHandler(async () => {
  await resumePausedAiMcqJobs();
});

export function enqueueExecution(ctx: QueuedExecutionContext): void {
  if (activeOrQueuedJobIds.has(ctx.jobId)) return;
  activeOrQueuedJobIds.add(ctx.jobId);
  jobQueue.push(ctx);
  void drainJobQueue();
}

async function drainJobQueue(): Promise<void> {
  if (isWorkerRunning) return;
  isWorkerRunning = true;

  try {
    while (jobQueue.length > 0) {
      const item = jobQueue.shift()!;
      await executeAiMcqJob(item);
    }
  } finally {
    isWorkerRunning = false;
    if (jobQueue.length > 0) {
      void drainJobQueue();
    }
  }
}

function mapSourceKindToType(kind?: string): AiMcqGenerationJob['sourceType'] {
  if (kind === 'google_slides') return 'google_slides';
  if (kind === 'google_docs') return 'google_docs';
  return 'google_drive_pdf';
}

/**
 * Executes a single persistent AI MCQ Generation job with strict per-chapter locking,
 * small-batch commits, deduplication, and 100 MCQ/chapter cap enforcement.
 */
async function executeAiMcqJob(ctx: QueuedExecutionContext): Promise<void> {
  const { jobId, idToken } = ctx;
  let driveAccessToken = ctx.driveAccessToken;
  let activeKeyToRelease = '';
  let currentJobState: AiMcqGenerationJob | null = null;
  let totalSavedThisJob = 0;
  let totalDuplicateThisJob = 0;
  let totalGeneratedThisJob = 0;

  const safeUpdateJob = async (updates: Partial<AiMcqGenerationJob>) => {
    const cleanUpdates = {
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    if (currentJobState) {
      currentJobState = { ...currentJobState, ...cleanUpdates };
    }
    await mcqFsUpdateDoc(`${JOBS_COLLECTION}/${jobId}`, cleanUpdates, idToken);
  };

  try {
    const job = await getAiMcqGenerationJobById(jobId, idToken);
    if (!job) return;
    if (job.status === 'completed' || job.status === 'completed_with_warnings') return;

    currentJobState = job;
    const isAutoJob =
      job.triggerMode === 'auto_backfill' || job.triggerMode === 'auto_lecture';
    const slideKey = resolveJobSlideSourceKey(job) || job.sourceFileId;
    activeKeyToRelease = makeActiveKey(slideKey, job.globalChapterId);

    // 1. Pre-check shared Global Chapter 100 MCQ cap BEFORE downloading slide or calling Gemini
    const initialStats = await withChapterWriteLock(job.globalChapterId, () =>
      loadChapterQuestionStats(job.globalChapterId, idToken)
    );

    if (initialStats.remainingCount <= 0) {
      const completedAt = new Date().toISOString();
      await safeUpdateJob({
        status: 'completed_with_warnings',
        generatedCount: 0,
        savedCount: 0,
        duplicateCount: 0,
        rejectedCount: 0,
        warnings: [
          `এই অধ্যায়ে ইতিমধ্যেই ${initialStats.totalUniqueCount}/১০০টি ইউনিক MCQ পূর্ণ রয়েছে। নতুন জেনারেশন প্রয়োজন নেই।`,
        ],
        completedAt,
      });
      if (postJobCompletionHandler && currentJobState) {
        await postJobCompletionHandler(currentJobState, idToken).catch(() => {});
      }
      return;
    }

    await safeUpdateJob({
      status: 'processing',
      errorDetails: undefined,
      errorCode: undefined,
    });

    // 2. Download slide / document from Drive or direct HTTPS Storage URL
    const slideData = await downloadLectureSlideContent(
      job.sourceUrl,
      driveAccessToken,
      true
    );
    driveAccessToken = undefined;
    ctx.driveAccessToken = undefined;

    await safeUpdateJob({
      sourceFileName: slideData.fileName || job.sourceFileName,
      sourceType: slideData.sourceType,
      sourceContentHash: slideData.sourceContentHash,
    });

    const importId = job.importId || `imp_ai_${jobId}`;
    const effectiveTarget = Math.min(
      Math.max(1, job.targetCount || CHAPTER_MCQ_TARGET),
      initialStats.remainingCount
    );

    totalSavedThisJob = Number(job.savedCount) || 0;
    totalDuplicateThisJob = Number(job.duplicateCount) || 0;
    totalGeneratedThisJob = Number(job.generatedCount) || 0;
    let lastModelUsed = 'gemini';

    // 3. Generate in controlled batches (10-20 per pass) and commit each pass immediately under chapter mutex
    const genResult = await generateMcqsFromSlideWithGemini({
      slideData,
      subjectName: job.globalSubjectName || job.globalSubjectId,
      chapterName: job.globalChapterName || job.globalChapterId,
      targetCount: effectiveTarget,
      jobId: job.jobId,
      chapterId: job.globalChapterId,
      startPass: job.currentPass || 1,
      allowPartialTarget: true,
      board: job.board,
      year: job.year,
      importance: job.importance,
      existingQuestionStems: initialStats.existingChapterStems,
      shouldStop: async () => {
        const freshStats = await loadChapterQuestionStats(job.globalChapterId, idToken);
        return freshStats.remainingCount <= 0;
      },
      onBatchGenerated: async (passBatch, meta) => {
        lastModelUsed = meta.modelUsed;
        return await withChapterWriteLock(job.globalChapterId, async () => {
          const freshStats = await loadChapterQuestionStats(job.globalChapterId, idToken);
          if (freshStats.remainingCount <= 0) {
            return {
              savedNow: 0,
              duplicateNow: passBatch.length,
              chapterReachedTarget: true,
            };
          }

          const nowIso = new Date().toISOString();
          const toSave: Array<{ docId: string; data: CentralMcqQuestion }> = [];
          let duplicateNow = 0;

          for (const candidate of passBatch) {
            if (toSave.length >= freshStats.remainingCount) break;
            const contentHash = await generateContentHash(candidate.question, candidate.options);
            if (freshStats.existingHashes.has(contentHash)) {
              duplicateNow++;
              continue;
            }
            freshStats.existingHashes.add(contentHash);

            const qId = `mcq_ai_${job.globalChapterId.slice(-14)}_${contentHash.slice(0, 14)}`;
            const newDoc: CentralMcqQuestion = {
              id: qId,
              questionId: qId,
              globalSubjectId: job.globalSubjectId,
              globalChapterId: job.globalChapterId,
              question: candidate.question,
              options: candidate.options,
              correctAnswer: candidate.correctAnswer,
              explanation: candidate.explanation,
              board: job.board || candidate.board || undefined,
              year: job.year || candidate.year || undefined,
              importance: job.importance || candidate.importance || undefined,
              source: `ai_gemini_${meta.modelUsed}`,
              importId,
              contentHash,
              courseId: job.courseId || undefined,
              lectureId: job.lectureId || undefined,
              slideSourceKey: slideKey || undefined,
              slideUrl: job.sourceUrl || undefined,
              status: 'active',
              createdAt: nowIso,
              updatedAt: nowIso,
              createdBy: job.createdBy,
            };
            toSave.push({ docId: qId, data: newDoc });
          }

          if (toSave.length > 0) {
            await mcqFsBatchSetDocs(CENTRAL_BANK_COLLECTION, toSave, idToken);
          }

          const savedNow = toSave.length;
          totalSavedThisJob += savedNow;
          totalDuplicateThisJob += duplicateNow;
          totalGeneratedThisJob += passBatch.length;

          await safeUpdateJob({
            generatedCount: totalGeneratedThisJob,
            savedCount: totalSavedThisJob,
            duplicateCount: totalDuplicateThisJob,
          });

          const newChapterTotal = freshStats.totalUniqueCount + savedNow;
          return {
            savedNow,
            duplicateNow,
            chapterReachedTarget: newChapterTotal >= CHAPTER_MCQ_TARGET,
          };
        });
      },
    });

    const warnings = [...genResult.warnings];
    const nowIso = new Date().toISOString();

    // 4. Record in mcqImportHistory so Overview stats remain accurate
    try {
      const historyId = `hist_${importId}`;
      const historyDoc: McqImportHistory = {
        id: historyId,
        filename: `[AI:${isAutoJob ? 'Auto' : 'Manual'}] ${slideData.fileName || job.sourceFileName}`,
        importedAt: nowIso,
        adminId: job.createdByUid || job.createdBy,
        adminEmail: job.createdBy,
        totalCount: genResult.rawGeneratedCount,
        insertedCount: totalSavedThisJob,
        duplicateCount: totalDuplicateThisJob,
        rejectedCount: genResult.rejectedCount,
        failedCount: 0,
        status: totalSavedThisJob > 0 ? (warnings.length > 0 ? 'partial' : 'success') : 'partial',
        errors: warnings.slice(0, 25),
      };
      await mcqFsSetDoc(`${IMPORT_HISTORY_COLLECTION}/${historyId}`, historyDoc, idToken);
    } catch (histErr) {
      console.warn('[AiMcqJobQueue] Warning recording mcqImportHistory:', histErr);
    }

    const postStats = await loadChapterQuestionStats(job.globalChapterId, idToken);
    const completedAt = new Date().toISOString();
    const generatedCount = Math.max(totalGeneratedThisJob, genResult.candidates.length);

    if (totalSavedThisJob === 0) {
      if (postStats.totalUniqueCount >= CHAPTER_MCQ_TARGET || genResult.stoppedAtChapterTarget) {
        await safeUpdateJob({
          status: 'completed_with_warnings',
          generatedCount,
          savedCount: 0,
          duplicateCount: totalDuplicateThisJob,
          rejectedCount: genResult.rejectedCount,
          warnings: [
            `এই অধ্যায়ে ১০০টি ইউনিক MCQ পূর্ণ হয়েছে (${postStats.totalUniqueCount}/১০০)।`,
          ],
          importId,
          completedAt,
        });
      } else if (isAutoJob) {
        // Automatic backfill/lecture run where Gemini succeeded cleanly but slide content was already covered or had 0 extractable questions
        await safeUpdateJob({
          status: 'completed_with_warnings',
          generatedCount,
          savedCount: 0,
          duplicateCount: totalDuplicateThisJob,
          rejectedCount: genResult.rejectedCount,
          warnings:
            warnings.length > 0
              ? warnings
              : [
                  totalDuplicateThisJob > 0
                    ? 'এই স্লাইডের সব প্রশ্ন আগেই Central MCQ Bank-এ সংরক্ষিত ছিল।'
                    : 'এই স্লাইড থেকে নতুন কোনো ইউনিক MCQ পাওয়া যায়নি।',
                ],
          importId,
          completedAt,
        });
      } else {
        const reason =
          totalDuplicateThisJob > 0
            ? `স্লাইড থেকে ${generatedCount}টি প্রশ্ন তৈরি হয়েছিল, কিন্তু সবগুলোই Central MCQ Bank-এ আগে থেকেই বিদ্যমান থাকায় নতুন প্রশ্ন সেভ হয়নি।`
            : warnings[0] ||
              'এই স্লাইড থেকে কোনো বৈধ ও ইউনিক একাডেমিক MCQ তৈরি করা যায়নি।';

        await safeUpdateJob({
          status: 'failed',
          generatedCount,
          savedCount: 0,
          duplicateCount: totalDuplicateThisJob,
          rejectedCount: genResult.rejectedCount,
          warnings,
          errorCode: totalDuplicateThisJob > 0 ? 'ALL_DUPLICATES' : 'INSUFFICIENT_OR_INVALID_CONTENT',
          errorDetails: reason,
          importId,
          completedAt,
        });
      }
    } else {
      if (totalSavedThisJob < effectiveTarget && postStats.totalUniqueCount < CHAPTER_MCQ_TARGET && warnings.length === 0) {
        warnings.push(
          `স্লাইডের মূল বিষয়বস্তু থেকে ${totalSavedThisJob}টি ইউনিক MCQ (${lastModelUsed}) তৈরি ও সংরক্ষণ করা হয়েছে (অধ্যায়ে মোট ${postStats.totalUniqueCount}/১০০টি)।`
        );
      }

      const finalStatus =
        warnings.length > 0 || genResult.rejectedCount > 0 || genResult.contentExhausted
          ? 'completed_with_warnings'
          : 'completed';

      await safeUpdateJob({
        status: finalStatus,
        generatedCount,
        savedCount: totalSavedThisJob,
        duplicateCount: totalDuplicateThisJob,
        rejectedCount: genResult.rejectedCount,
        warnings,
        importId,
        completedAt,
      });
    }

    if (postJobCompletionHandler && currentJobState) {
      await postJobCompletionHandler(currentJobState, idToken).catch((hookErr) => {
        console.warn('[AiMcqJobQueue] Post-job progression hook notice:', hookErr);
      });
    }
  } catch (err: any) {
    const rawErr = err instanceof GeminiGenerationError ? err.originalError : err;
    const analysis = analyzeGeminiError(rawErr);

    if (analysis.isQuotaOrRateLimit) {
      // Automatic pause: preserve job, completed MCQs, current pass position, and keep in queue
      const pauseReason =
        analysis.category === 'QUOTA_EXHAUSTED_DAILY'
          ? 'Gemini দৈনিক কোটা শেষ হয়েছে। রিসেট হওয়া মাত্র স্বয়ংক্রিয়ভাবে পুনরায় চলবে।'
          : `Gemini রেট লিমিট (${analysis.category})। ক্ষণিকের জন্য পজ করা হয়েছে, স্বয়ংক্রিয়ভাবে পুনরায় চালু হচ্ছে...`;

      try {
        await safeUpdateJob({
          status: 'paused_quota',
          quotaResetAt: analysis.estimatedResetIso || undefined,
          quotaPauseReason: pauseReason,
          pausedAt: new Date().toISOString(),
          currentPass: err instanceof GeminiGenerationError ? err.passNumber : 1,
          savedCount: totalSavedThisJob,
          duplicateCount: totalDuplicateThisJob,
          generatedCount: totalGeneratedThisJob,
          errorCode: analysis.code,
          errorDetails: analysis.message,
        });
      } catch (updateErr) {
        console.error('[AiMcqJobQueue] Failed to persist paused_quota state:', updateErr);
      }

      if (analysis.retryDelaySeconds) {
        scheduleAutomaticResume(analysis.retryDelaySeconds);
      }
    } else if (analysis.adminActionRequired) {
      // Invalid API key or permission denied / billing issue
      try {
        await safeUpdateJob({
          status: 'needs_admin_action',
          errorCode: analysis.code,
          errorDetails: analysis.message,
          savedCount: totalSavedThisJob,
          duplicateCount: totalDuplicateThisJob,
          generatedCount: totalGeneratedThisJob,
          completedAt: new Date().toISOString(),
        });
      } catch (updateErr) {
        console.error('[AiMcqJobQueue] Failed to persist needs_admin_action state:', updateErr);
      }
    } else {
      const errorCode =
        err instanceof DriveSlideAccessError
          ? err.errorCode
          : analysis.code || 'AI_GENERATION_FAILED';
      const message =
        err?.message || 'AI MCQ জেনারেট ও সেভ করার সময় অপ্রত্যাশিত ত্রুটি ঘটেছে।';

      try {
        await safeUpdateJob({
          status: 'failed',
          errorCode,
          errorDetails: message,
          completedAt: new Date().toISOString(),
        });
      } catch (updateErr) {
        console.error('[AiMcqJobQueue] Failed to persist job failure state:', updateErr);
      }
    }

    if (postJobCompletionHandler && currentJobState) {
      await postJobCompletionHandler(currentJobState, idToken).catch(() => {});
    }
  } finally {
    driveAccessToken = undefined;
    ctx.driveAccessToken = undefined;
    activeOrQueuedJobIds.delete(jobId);
    if (activeKeyToRelease && activeJobKeys.get(activeKeyToRelease) === jobId) {
      activeJobKeys.delete(activeKeyToRelease);
    }
  }
}

/**
 * Validates input, checks catalog references & Drive accessibility, creates persistent job doc, and enqueues worker.
 */
export async function submitAiMcqGenerationJob(
  params: CreateAiMcqJobParams
): Promise<AiMcqGenerationJob> {
  const { admin } = params;
  const parsedUrl = parseAndValidateGoogleDriveSourceUrl(params.sourceUrl);
  if (!parsedUrl.valid || !parsedUrl.fileId) {
    throw new JobSubmissionError(
      parsedUrl.error || 'অবৈধ Google Drive লিংক।',
      400,
      'INVALID_URL'
    );
  }

  const globalSubjectId = String(params.globalSubjectId || '').trim();
  const globalChapterId = String(params.globalChapterId || '').trim();
  if (!globalSubjectId || !globalChapterId) {
    throw new JobSubmissionError(
      'অনুগ্রহ করে একটি বৈধ Global Subject এবং Global Chapter নির্বাচন করুন।',
      400,
      'MISSING_CATALOG_TARGET'
    );
  }

  const [subDoc, chapDoc] = await Promise.all([
    mcqFsGetDoc(`${SUBJECTS_COLLECTION}/${globalSubjectId}`, admin.idToken),
    mcqFsGetDoc(`${CHAPTERS_COLLECTION}/${globalChapterId}`, admin.idToken),
  ]);

  if (!subDoc.exists) {
    throw new JobSubmissionError(
      'নির্বাচিত Global Subject পাওয়া যায়নি।',
      404,
      'SUBJECT_NOT_FOUND'
    );
  }
  if (!chapDoc.exists || chapDoc.data?.subjectId !== globalSubjectId) {
    throw new JobSubmissionError(
      'নির্বাচিত Global Chapter পাওয়া যায়নি বা নির্বাচিত Subject-এর অধীনে নয়।',
      404,
      'CHAPTER_NOT_FOUND'
    );
  }

  // Enforce 100 MCQ cap before queuing new manual jobs
  const chapterStats = await loadChapterQuestionStats(globalChapterId, admin.idToken);
  if (chapterStats.remainingCount <= 0) {
    throw new JobSubmissionError(
      `এই অধ্যায়ে ইতিমধ্যেই ${chapterStats.totalUniqueCount}/১০০টি ইউনিক MCQ পূর্ণ রয়েছে।`,
      409,
      'CHAPTER_TARGET_REACHED'
    );
  }

  const slideKey = `gdrive_${parsedUrl.fileId}`;
  const activeKey = makeActiveKey(slideKey, globalChapterId);
  const inMemoryExistingId = activeJobKeys.get(activeKey);
  if (inMemoryExistingId && activeOrQueuedJobIds.has(inMemoryExistingId)) {
    const existing = await getAiMcqGenerationJobById(inMemoryExistingId, admin.idToken);
    if (existing && (existing.status === 'pending' || existing.status === 'processing')) {
      throw new JobSubmissionError(
        'এই ফাইল ও অধ্যায়ের জন্য একটি AI জেনারেশন জব ইতিমধ্যেই চলমান রয়েছে।',
        409,
        'DUPLICATE_ACTIVE_JOB',
        existing
      );
    }
  }

  const allJobs = await listAiMcqGenerationJobs(admin.idToken);
  const existingActive = allJobs.find(
    (j) =>
      (resolveJobSlideSourceKey(j) === slideKey || j.sourceFileId === parsedUrl.fileId) &&
      j.globalChapterId === globalChapterId &&
      (j.status === 'pending' || j.status === 'processing')
  );
  if (existingActive) {
    throw new JobSubmissionError(
      'এই ফাইল ও অধ্যায়ের জন্য একটি AI জেনারেশন জব ইতিমধ্যেই চলমান রয়েছে।',
      409,
      'DUPLICATE_ACTIVE_JOB',
      existingActive
    );
  }

  const probe = await probeLectureSlideSource(parsedUrl.sourceUrl, params.driveAccessToken, false);
  if (!probe.ok) {
    throw new JobSubmissionError(
      probe.error || 'Google Drive ফাইলটিতে অ্যাক্সেস পাওয়া যায়নি।',
      probe.errorCode === 'PRIVATE_OR_AUTH_REQUIRED' || probe.errorCode === 'DRIVE_OAUTH_SETUP_REQUIRED'
        ? 403
        : probe.errorCode === 'NOT_FOUND'
        ? 404
        : 400,
      probe.errorCode || 'DRIVE_ACCESS_FAILED'
    );
  }

  const requestedTarget = clampAiMcqTargetCount(params.targetCount);
  const targetCount = Math.min(requestedTarget, chapterStats.remainingCount);
  const nowIso = new Date().toISOString();
  const jobId = `job_ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const jobDoc: AiMcqGenerationJob = {
    id: jobId,
    jobId,
    sourceUrl: parsedUrl.sourceUrl,
    sourceType: probe.sourceType,
    sourceFileId: parsedUrl.fileId,
    sourceFileName: probe.fileName || `Drive_File_${parsedUrl.fileId.slice(0, 8)}`,
    slideSourceKey: slideKey,
    triggerMode: 'manual',
    globalSubjectId,
    globalSubjectName: String(subDoc.data?.name || globalSubjectId),
    globalChapterId,
    globalChapterName: String(chapDoc.data?.name || globalChapterId),
    board: String(params.board || '').trim() || undefined,
    year: String(params.year || '').trim() || undefined,
    importance: String(params.importance || '').trim() || undefined,
    targetCount,
    status: 'pending',
    generatedCount: 0,
    savedCount: 0,
    duplicateCount: 0,
    rejectedCount: 0,
    warnings: [],
    importId: `imp_ai_${jobId}`,
    retryCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: admin.email || admin.uid,
    createdByUid: admin.uid,
  };

  await mcqFsSetDoc(`${JOBS_COLLECTION}/${jobId}`, jobDoc, admin.idToken);
  activeJobKeys.set(activeKey, jobId);

  enqueueExecution({
    jobId,
    idToken: admin.idToken,
    driveAccessToken: params.driveAccessToken,
  });

  return jobDoc;
}

/**
 * Enqueues an automatic background AI MCQ generation job discovered from course lecture slides.
 * Does NOT block if probe fails later in worker, or performs non-throwing idempotent job creation.
 */
export async function enqueueAutoAiMcqJob(
  params: CreateAutoAiMcqJobParams
): Promise<AiMcqGenerationJob | null> {
  const activeKey = makeActiveKey(params.slideSourceKey, params.globalChapterId);
  const inMemId = activeJobKeys.get(activeKey);
  if (inMemId && activeOrQueuedJobIds.has(inMemId)) {
    return null;
  }

  const targetCount = clampAutoMcqChapterGapTarget(params.targetCount);
  const nowIso = new Date().toISOString();
  const jobId = `job_ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const jobDoc: AiMcqGenerationJob = {
    id: jobId,
    jobId,
    sourceUrl: params.sourceUrl,
    sourceType: mapSourceKindToType(params.sourceKind),
    sourceFileId: params.sourceFileId,
    sourceFileName: params.sourceFileName,
    slideSourceKey: params.slideSourceKey,
    triggerMode: params.triggerMode,
    courseId: params.courseId,
    courseSubjectId: params.courseSubjectId,
    courseChapterId: params.courseChapterId,
    lectureId: params.lectureId,
    lectureTitle: params.lectureTitle,
    globalSubjectId: params.globalSubjectId,
    globalSubjectName: params.globalSubjectName,
    globalChapterId: params.globalChapterId,
    globalChapterName: params.globalChapterName,
    targetCount,
    status: 'pending',
    generatedCount: 0,
    savedCount: 0,
    duplicateCount: 0,
    rejectedCount: 0,
    warnings: [],
    importId: `imp_ai_${jobId}`,
    retryCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: params.createdBy,
    createdByUid: params.createdByUid,
  };

  await mcqFsSetDoc(`${JOBS_COLLECTION}/${jobId}`, jobDoc, params.idToken);
  activeJobKeys.set(activeKey, jobId);

  enqueueExecution({
    jobId,
    idToken: params.idToken,
    driveAccessToken: params.driveAccessToken,
  });

  return jobDoc;
}

/**
 * Safely retries a failed AI MCQ generation job while preserving deduplication guarantees.
 */
export async function retryAiMcqGenerationJob(params: {
  jobId: string;
  admin: VerifiedMcqAdminCaller;
  driveAccessToken?: string;
}): Promise<AiMcqGenerationJob> {
  const { jobId, admin, driveAccessToken } = params;
  const existing = await getAiMcqGenerationJobById(jobId, admin.idToken);

  if (!existing) {
    throw new JobSubmissionError('AI জবটি পাওয়া যায়নি।', 404, 'JOB_NOT_FOUND');
  }

  if (existing.status === 'pending' || existing.status === 'processing') {
    throw new JobSubmissionError(
      'এই জবটি বর্তমানে চলমান রয়েছে।',
      409,
      'JOB_ALREADY_RUNNING',
      existing
    );
  }

  if (existing.status !== 'failed' && existing.status !== 'paused_quota' && existing.status !== 'needs_admin_action') {
    throw new JobSubmissionError(
      'শুধুমাত্র ব্যর্থ (failed), কোটা-পজ বা অ্যাডমিন অ্যাকশন প্রয়োজন এমন জব পুনরায় চালু করা যায়।',
      400,
      'JOB_NOT_RETRYABLE',
      existing
    );
  }

  const chapterStats = await loadChapterQuestionStats(existing.globalChapterId, admin.idToken);
  if (chapterStats.remainingCount <= 0) {
    throw new JobSubmissionError(
      `এই অধ্যায়ে ইতিমধ্যেই ${chapterStats.totalUniqueCount}/১০০টি ইউনিক MCQ পূর্ণ রয়েছে।`,
      409,
      'CHAPTER_TARGET_REACHED',
      existing
    );
  }

  const probe = await probeLectureSlideSource(existing.sourceUrl, driveAccessToken, true);
  if (!probe.ok) {
    throw new JobSubmissionError(
      probe.error || 'স্লাইড ফাইলটিতে এখনো অ্যাক্সেস পাওয়া যাচ্ছে না।',
      probe.errorCode === 'PRIVATE_OR_AUTH_REQUIRED' ? 403 : 400,
      probe.errorCode || 'DRIVE_ACCESS_FAILED'
    );
  }

  const updatedFields: Partial<AiMcqGenerationJob> = {
    status: 'pending',
    targetCount: Math.min(existing.targetCount || CHAPTER_MCQ_TARGET, chapterStats.remainingCount),
    retryCount: (existing.retryCount || 0) + 1,
    errorDetails: undefined,
    errorCode: undefined,
    completedAt: undefined,
    updatedAt: new Date().toISOString(),
    sourceFileName: probe.fileName || existing.sourceFileName,
  };

  await mcqFsUpdateDoc(`${JOBS_COLLECTION}/${jobId}`, updatedFields, admin.idToken);
  const refreshed: AiMcqGenerationJob = { ...existing, ...updatedFields };

  const slideKey = resolveJobSlideSourceKey(existing) || existing.sourceFileId;
  activeJobKeys.set(makeActiveKey(slideKey, existing.globalChapterId), jobId);

  enqueueExecution({
    jobId,
    idToken: admin.idToken,
    driveAccessToken,
  });

  return refreshed;
}

/**
 * Retries all failed (or needs_admin_action) AI MCQ generation jobs in one click,
 * optionally scoped to a single Global Chapter.
 */
export async function retryAllFailedAiMcqJobs(params: {
  admin: VerifiedMcqAdminCaller;
  driveAccessToken?: string;
  globalChapterId?: string;
}): Promise<{
  retriedCount: number;
  completedTargetCount: number;
  skippedCount: number;
  jobs: AiMcqGenerationJob[];
  errors: Array<{ jobId: string; fileName: string; error: string }>;
}> {
  const { admin, driveAccessToken, globalChapterId } = params;
  const allJobs = await listAiMcqGenerationJobs(admin.idToken);

  const candidates = allJobs.filter((j) => {
    const isFailedLike = j.status === 'failed' || j.status === 'needs_admin_action';
    if (!isFailedLike) return false;
    if (globalChapterId && j.globalChapterId !== globalChapterId) return false;
    return true;
  });

  const retriedJobs: AiMcqGenerationJob[] = [];
  const errors: Array<{ jobId: string; fileName: string; error: string }> = [];
  let completedTargetCount = 0;
  let skippedCount = 0;
  const nowIso = new Date().toISOString();

  // Cache chapter stats per chapterId to avoid repeated scans during bulk retry
  const statsCache = new Map<string, Awaited<ReturnType<typeof loadChapterQuestionStats>>>();

  for (const existing of candidates) {
    try {
      let chapterStats = statsCache.get(existing.globalChapterId);
      if (!chapterStats) {
        chapterStats = await loadChapterQuestionStats(existing.globalChapterId, admin.idToken);
        statsCache.set(existing.globalChapterId, chapterStats);
      }

      if (chapterStats.remainingCount <= 0) {
        await mcqFsUpdateDoc(
          `${JOBS_COLLECTION}/${existing.jobId}`,
          {
            status: 'completed_with_warnings',
            warnings: [
              ...(Array.isArray(existing.warnings) ? existing.warnings : []),
              `এই অধ্যায়ে ইতিমধ্যেই ${chapterStats.totalUniqueCount}/১০০টি ইউনিক MCQ পূর্ণ রয়েছে।`,
            ],
            errorCode: undefined,
            errorDetails: undefined,
            completedAt: nowIso,
            updatedAt: nowIso,
          },
          admin.idToken
        );
        completedTargetCount++;
        continue;
      }

      const probe = await probeLectureSlideSource(existing.sourceUrl, driveAccessToken, true);
      if (!probe.ok) {
        skippedCount++;
        errors.push({
          jobId: existing.jobId,
          fileName: existing.sourceFileName || existing.sourceUrl,
          error: probe.error || 'স্লাইড ফাইলটিতে অ্যাক্সেস পাওয়া যাচ্ছে না।',
        });
        continue;
      }

      const updatedFields: Partial<AiMcqGenerationJob> = {
        status: 'pending',
        targetCount: Math.min(existing.targetCount || CHAPTER_MCQ_TARGET, chapterStats.remainingCount),
        retryCount: (existing.retryCount || 0) + 1,
        errorDetails: undefined,
        errorCode: undefined,
        completedAt: undefined,
        updatedAt: nowIso,
        sourceFileName: probe.fileName || existing.sourceFileName,
      };

      await mcqFsUpdateDoc(`${JOBS_COLLECTION}/${existing.jobId}`, updatedFields, admin.idToken);
      const refreshed: AiMcqGenerationJob = { ...existing, ...updatedFields };

      const slideKey = resolveJobSlideSourceKey(existing) || existing.sourceFileId;
      activeJobKeys.set(makeActiveKey(slideKey, existing.globalChapterId), existing.jobId);

      enqueueExecution({
        jobId: existing.jobId,
        idToken: admin.idToken,
        driveAccessToken,
      });

      retriedJobs.push(refreshed);
    } catch (err: any) {
      skippedCount++;
      errors.push({
        jobId: existing.jobId,
        fileName: existing.sourceFileName || existing.sourceUrl,
        error: err?.message || 'Retry error',
      });
    }
  }

  return {
    retriedCount: retriedJobs.length,
    completedTargetCount,
    skippedCount,
    jobs: retriedJobs,
    errors,
  };
}

export function extractNormalizedQuestionSet(
  questions: Array<{ question: string }>
): Set<string> {
  return new Set(questions.map((q) => normalizeMcqText(q.question)).filter(Boolean));
}
