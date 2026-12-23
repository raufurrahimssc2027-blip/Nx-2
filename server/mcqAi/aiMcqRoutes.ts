import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import {
  verifyCentralMcqAdminRequest,
  type VerifiedMcqAdminCaller,
} from './mcqFirestoreBridge';
import { probeGoogleDriveSlideSource } from './driveSlideService';
import {
  getAiMcqGenerationJobById,
  JobSubmissionError,
  listAiMcqGenerationJobs,
  resumePausedAiMcqJobs,
  retryAiMcqGenerationJob,
  retryAllFailedAiMcqJobs,
  submitAiMcqGenerationJob,
} from './aiMcqJobQueue';
import {
  getAutoMcqDashboardData,
  recalculateChapterTargets,
  recordVerifiedAdminSession,
  runFullExistingCourseBackfill,
  syncSingleCourseSlides,
} from './autoMcqOrchestrator';
import {
  getGeminiQuotaMonitorState,
  getRecentQuotaHistory,
  probeGeminiConnection,
  setSelectedModel,
} from './geminiQuotaMonitor';

interface AdminMcqRequest extends Request {
  verifiedMcqAdmin?: VerifiedMcqAdminCaller;
}

function extractDriveToken(req: Request): string | undefined {
  const headerVal = req.header('x-google-drive-token') || req.header('X-Google-Drive-Token');
  if (headerVal && headerVal.trim()) return headerVal.trim();
  const bodyToken = typeof req.body?.driveAccessToken === 'string' ? req.body.driveAccessToken.trim() : '';
  return bodyToken || undefined;
}

export interface CentralMcqAiRouterDeps {
  verifyAdmin?: typeof verifyCentralMcqAdminRequest;
  listJobs?: typeof listAiMcqGenerationJobs;
  getDashboardData?: typeof getAutoMcqDashboardData;
  getQuotaState?: typeof getGeminiQuotaMonitorState;
}

export function createCentralMcqAiRouter(deps: CentralMcqAiRouterDeps = {}): Router {
  const router = express.Router();
  const verifyAdminFn = deps.verifyAdmin || verifyCentralMcqAdminRequest;

  const adminMcqAuthMiddleware = async (
    req: AdminMcqRequest,
    res: Response,
    next: NextFunction
  ) => {
    const verified = await verifyAdminFn(req);
    if (!verified.ok) {
      const err = verified as { ok: false; status: 401 | 403; error: string };
      return res.status(err.status).json({
        ok: false,
        error: err.error,
      });
    }

    if (verified.admin.role !== 'admin' && verified.admin.role !== 'super_admin') {
      return res.status(403).json({
        ok: false,
        error: 'Admin privileges required.',
      });
    }

    req.verifiedMcqAdmin = verified.admin;
    recordVerifiedAdminSession(verified.admin);
    next();
  };

  router.use(adminMcqAuthMiddleware);

  // 1. Validate and probe Google Drive URL accessibility before starting generation
  router.post('/verify-source', async (req: AdminMcqRequest, res: Response) => {
    try {
      const sourceUrl = String(req.body?.sourceUrl || '').trim();
      const driveAccessToken = extractDriveToken(req);
      const probe = await probeGoogleDriveSlideSource(sourceUrl, driveAccessToken);

      if (!probe.ok) {
        const status =
          probe.errorCode === 'PRIVATE_OR_AUTH_REQUIRED' ||
          probe.errorCode === 'DRIVE_OAUTH_SETUP_REQUIRED'
            ? 403
            : probe.errorCode === 'NOT_FOUND'
            ? 404
            : 400;
        return res.status(status).json({
          ok: false,
          probe,
          error: probe.error,
          errorCode: probe.errorCode,
        });
      }

      return res.status(200).json({
        ok: true,
        probe,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to verify Google Drive source URL.',
      });
    }
  });

  // 2. Submit a new persistent AI MCQ Generation job
  router.post('/jobs', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const driveAccessToken = extractDriveToken(req);

      const job = await submitAiMcqGenerationJob({
        sourceUrl: String(req.body?.sourceUrl || ''),
        globalSubjectId: String(req.body?.globalSubjectId || ''),
        globalChapterId: String(req.body?.globalChapterId || ''),
        targetCount: Number(req.body?.targetCount ?? 100),
        board: req.body?.board,
        year: req.body?.year,
        importance: req.body?.importance,
        admin,
        driveAccessToken,
      });

      return res.status(202).json({
        ok: true,
        job,
      });
    } catch (err: any) {
      if (err instanceof JobSubmissionError) {
        return res.status(err.statusCode).json({
          ok: false,
          code: err.code,
          error: err.message,
          existingJob: err.existingJob || null,
        });
      }
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to create AI MCQ generation job.',
      });
    }
  });

  // 3. List all AI MCQ Generation jobs for Admin AI MCQ Library
  router.get('/jobs', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const jobs = await (deps.listJobs || listAiMcqGenerationJobs)(admin.idToken);
      return res.status(200).json({
        ok: true,
        jobs,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to load AI MCQ generation jobs.',
      });
    }
  });

  // 4. Get single job details / status
  router.get('/jobs/:jobId', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const job = await getAiMcqGenerationJobById(req.params.jobId, admin.idToken);
      if (!job) {
        return res.status(404).json({ ok: false, error: 'Job not found.' });
      }
      return res.status(200).json({ ok: true, job });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to load job status.',
      });
    }
  });

  // 5a. Retry ALL failed (or needs_admin_action) AI MCQ generation jobs in one click
  router.post('/jobs/retry-failed', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const driveAccessToken = extractDriveToken(req);
      const globalChapterId =
        typeof req.body?.globalChapterId === 'string' && req.body.globalChapterId.trim()
          ? req.body.globalChapterId.trim()
          : undefined;

      const result = await retryAllFailedAiMcqJobs({
        admin,
        driveAccessToken,
        globalChapterId,
      });

      return res.status(202).json({
        ok: true,
        ...result,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to retry failed AI MCQ generation jobs.',
      });
    }
  });

  // 5. Retry a failed AI MCQ generation job safely
  router.post('/jobs/:jobId/retry', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const driveAccessToken = extractDriveToken(req);

      const job = await retryAiMcqGenerationJob({
        jobId: req.params.jobId,
        admin,
        driveAccessToken,
      });

      return res.status(202).json({
        ok: true,
        job,
      });
    } catch (err: any) {
      if (err instanceof JobSubmissionError) {
        return res.status(err.statusCode).json({
          ok: false,
          code: err.code,
          error: err.message,
          existingJob: err.existingJob || null,
        });
      }
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to retry AI MCQ job.',
      });
    }
  });

  // 6. Automatically sync slides after a course/lecture save is confirmed in Firestore
  router.post('/sync-course', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const courseId = String(req.body?.courseId || req.body?.course?.id || '').trim();
      if (!courseId) {
        return res.status(400).json({
          ok: false,
          error: 'Missing courseId for automatic lecture slide sync.',
        });
      }

      const result = await syncSingleCourseSlides({
        courseId,
        courseData: req.body?.course,
        admin,
      });

      return res.status(200).json({
        ok: true,
        ...result,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to synchronize course slides for AI MCQ automation.',
      });
    }
  });

  // 7. Ensure existing courses/chapters/slides are backfilled & resumed idempotently
  router.post('/backfill/ensure', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const forceRescan = Boolean(req.body?.force);
      const state = await runFullExistingCourseBackfill({
        forceRescan,
        admin,
      });

      return res.status(200).json({
        ok: true,
        backfillState: state,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to run automatic library backfill.',
      });
    }
  });

  // 8. Recalculate shared 100 MCQ per Global Chapter targets after JSON import / edit / delete
  router.post('/recalculate-targets', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const chapterIds = Array.isArray(req.body?.chapterIds)
        ? req.body.chapterIds.map((id: any) => String(id || '').trim()).filter(Boolean)
        : undefined;

      const updatedChapters = await recalculateChapterTargets({
        chapterIds,
        admin,
        autoEnqueueNext: true,
      });

      return res.status(200).json({
        ok: true,
        updatedChapters,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to recalculate chapter MCQ targets.',
      });
    }
  });

  // 9. Snapshot dashboard data (backfill banner, chapter targets, jobs)
  router.get('/dashboard', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const data = await getAutoMcqDashboardData(admin.idToken);
      return res.status(200).json({
        ok: true,
        ...data,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to fetch AI MCQ automation dashboard.',
      });
    }
  });

  // 10. Gemini Quota Monitor State
  router.get('/quota-status', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const state = await (deps.getQuotaState || getGeminiQuotaMonitorState)(admin.idToken);
      return res.status(200).json({
        ok: true,
        quotaState: state,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to fetch Gemini quota monitor state.',
      });
    }
  });

  // 11. Probe Gemini API Connection & Quota
  router.post('/quota-probe', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const result = await probeGeminiConnection(admin.idToken);
      return res.status(result.ok ? 200 : 400).json(result);
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to test Gemini API connection.',
      });
    }
  });

  // 12. Manually trigger resume of quota-paused jobs
  router.post('/quota-resume', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const result = await resumePausedAiMcqJobs(admin.idToken);
      const state = await getGeminiQuotaMonitorState(admin.idToken);
      return res.status(200).json({
        ok: true,
        resumedCount: result.resumedCount,
        jobs: result.jobs,
        quotaState: state,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to resume paused AI MCQ jobs.',
      });
    }
  });

  // 13. Audit history of quota events & errors
  router.get('/quota-history', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const limit = Math.min(50, Math.max(1, Number(req.query?.limit || 20)));
      const history = await getRecentQuotaHistory(limit, admin.idToken);
      return res.status(200).json({
        ok: true,
        history,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to fetch quota history.',
      });
    }
  });

  // 14. Update selected model for MCQ generation
  router.post('/quota-model', async (req: AdminMcqRequest, res: Response) => {
    try {
      const admin = req.verifiedMcqAdmin!;
      const model = String(req.body?.model || '').trim();
      const state = await setSelectedModel(model, admin.idToken);
      return res.status(200).json({
        ok: true,
        quotaState: state,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to update selected model.',
      });
    }
  });

  return router;
}
