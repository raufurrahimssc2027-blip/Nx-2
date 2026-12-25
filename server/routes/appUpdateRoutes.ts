import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import {
  defaultVerifyAdminIdToken,
  type AdminAuthVerifier,
} from '../auth/adminAuthVerifier';
import {
  disablePublishedAppUpdate,
  evaluateAppUpdateDecision,
  getStoredAppUpdateDocument,
  publishAppUpdateConfig,
  saveAppUpdateDraft,
  validateAppUpdateFields,
} from '../appUpdate/appUpdateService';
import {
  extractGoogleDriveFileId,
  openGoogleDriveApkStream,
  verifyAndResolveGoogleDriveApk,
} from '../appUpdate/driveResolver';

export interface AppUpdateRouterDeps {
  verifyToken?: AdminAuthVerifier;
}

function extractBearerToken(req: Request): string {
  const raw = req.header('authorization') || req.header('Authorization') || '';
  if (!raw.toLowerCase().startsWith('bearer ')) return '';
  return raw.slice(7).trim();
}

function parseVersionCode(raw: unknown): number {
  const num = Number(raw);
  if (Number.isFinite(num) && num >= 1) {
    return Math.floor(num);
  }
  return 1;
}

export function createPublicAppUpdateRouter(): Router {
  const router = express.Router();

  router.get('/check', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const platform = String(
        req.query.platform || req.header('x-nexora-platform') || ''
      )
        .toLowerCase()
        .trim();
      const installedVersionCode = parseVersionCode(
        req.query.versionCode ?? req.header('x-nexora-version-code') ?? 1
      );
      const installedVersionName = String(
        req.query.versionName ?? req.header('x-nexora-version-name') ?? ''
      ).trim();

      if (platform !== 'android') {
        return res.status(200).json({
          ok: true,
          checkedAt: new Date().toISOString(),
          platform: platform || 'web',
          installedVersionCode,
          installedVersionName: installedVersionName || null,
          action: 'none',
          status: 'disabled',
          isPublished: false,
          update: null,
        });
      }

      const stored = await getStoredAppUpdateDocument(true);
      const decision = evaluateAppUpdateDecision(stored, installedVersionCode, platform);

      return res.status(200).json({
        ok: true,
        checkedAt: new Date().toISOString(),
        platform,
        installedVersionCode,
        installedVersionName: installedVersionName || null,
        ...decision,
        update: decision.update
          ? {
              ...decision.update,
              proxyDownloadUrl: decision.update.driveFileId
                ? `/api/app-update/download?v=${decision.update.latestVersionCode}`
                : null,
            }
          : null,
      });
    } catch (err: any) {
      console.error('[AppUpdate] /check error:', err?.message || err);
      return res.status(500).json({
        ok: false,
        error: 'Unable to check application update status at this moment.',
      });
    }
  });

  // Streaming Google Drive APK pass-through for published update only (no arbitrary URL SSRF)
  router.get('/download', async (req: Request, res: Response) => {
    try {
      const stored = await getStoredAppUpdateDocument(true);
      if (!stored.isPublished || !stored.published || !stored.published.apkDriveUrl) {
        return res.status(404).json({
          ok: false,
          error: 'No published APK update is currently available.',
        });
      }

      const rangeHeader = req.header('range') || undefined;
      const upstream = await openGoogleDriveApkStream(stored.published.apkDriveUrl, rangeHeader);

      if (!upstream.stream) {
        return res.status(upstream.status || 502).json({
          ok: false,
          error: upstream.error || 'Unable to stream APK from Google Drive.',
        });
      }

      const safeVer = stored.published.latestVersionName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const fallbackFileName = `Nexora-v${safeVer}.apk`;
      const cleanedUpstreamName = String(upstream.fileName || '')
        .replace(/[\r\n"\\/:*?<>|\x00-\x1f\x7f]/g, '_')
        .trim()
        .slice(0, 120);
      const rawSafeName = cleanedUpstreamName || fallbackFileName;
      const ensuredApkName = rawSafeName.toLowerCase().endsWith('.apk')
        ? rawSafeName
        : `${rawSafeName}.apk`;
      const asciiSafeName = ensuredApkName.replace(/[^\x20-\x7E]/g, '_') || fallbackFileName;

      res.status(upstream.status);
      res.setHeader('Content-Type', upstream.contentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiSafeName}"; filename*=UTF-8''${encodeURIComponent(ensuredApkName)}`
      );
      res.setHeader('Cache-Control', 'no-store');
      if (upstream.acceptRanges) res.setHeader('Accept-Ranges', upstream.acceptRanges);
      if (upstream.contentLength) res.setHeader('Content-Length', upstream.contentLength);
      if (upstream.contentRange) res.setHeader('Content-Range', upstream.contentRange);

      req.on('close', () => {
        try {
          upstream.stream?.destroy();
        } catch {}
      });

      upstream.stream.on('error', (streamErr) => {
        console.error('[AppUpdate] APK stream error:', streamErr);
        if (!res.headersSent) {
          res.status(502).json({ ok: false, error: 'Stream interrupted while downloading APK.' });
        } else {
          res.end();
        }
      });

      upstream.stream.pipe(res);
    } catch (err: any) {
      console.error('[AppUpdate] /download error:', err?.message || err);
      if (!res.headersSent) {
        return res.status(502).json({
          ok: false,
          error: err?.message || 'Failed to download APK update.',
        });
      }
    }
  });

  return router;
}

export function createAdminAppUpdateRouter(deps: AppUpdateRouterDeps = {}): Router {
  const router = express.Router();
  const verifyToken = deps.verifyToken || defaultVerifyAdminIdToken;

  const requireAdminAuth = async (req: Request, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({
        ok: false,
        error: 'Authentication token is required. Sign in as an authorized admin.',
      });
    }

    const result = await verifyToken(token);
    if (result.ok === false) {
      return res.status(result.status).json({
        ok: false,
        error: result.error,
      });
    }

    req.verifiedAdmin = result.admin;
    req.callerIdToken = token;
    return next();
  };

  router.use(requireAdminAuth);

  router.get('/', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const stored = await getStoredAppUpdateDocument(false);
      return res.json({
        ok: true,
        config: stored,
        draftDriveFileId: stored.draft.apkDriveUrl
          ? extractGoogleDriveFileId(stored.draft.apkDriveUrl)
          : null,
        publishedDriveFileId: stored.published?.apkDriveUrl
          ? extractGoogleDriveFileId(stored.published.apkDriveUrl)
          : null,
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to load App Update configuration.',
      });
    }
  });

  router.put('/', async (req: Request, res: Response) => {
    try {
      const validation = validateAppUpdateFields(req.body, {
        requireDriveUrlForPublish: false,
      });
      if (validation.ok === false) {
        return res.status(400).json({ ok: false, error: validation.error });
      }

      const saved = await saveAppUpdateDraft(
        validation.fields,
        req.verifiedAdmin?.email || req.verifiedAdmin?.uid || 'admin',
        req.callerIdToken
      );

      return res.json({
        ok: true,
        config: saved,
        draftDriveFileId: saved.draft.apkDriveUrl
          ? extractGoogleDriveFileId(saved.draft.apkDriveUrl)
          : null,
        publishedDriveFileId: saved.published?.apkDriveUrl
          ? extractGoogleDriveFileId(saved.published.apkDriveUrl)
          : null,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      return res.status(status).json({
        ok: false,
        error: err?.message || 'Failed to save App Update configuration.',
      });
    }
  });

  router.post('/publish', async (req: Request, res: Response) => {
    try {
      let sourcePayload: unknown = req.body;
      if (!sourcePayload || typeof sourcePayload !== 'object' || Object.keys(sourcePayload).length === 0) {
        const current = await getStoredAppUpdateDocument(false);
        sourcePayload = current.draft;
      }

      const validation = validateAppUpdateFields(sourcePayload, {
        requireDriveUrlForPublish: true,
      });
      if (validation.ok === false) {
        return res.status(400).json({ ok: false, error: validation.error });
      }

      const published = await publishAppUpdateConfig(
        validation.fields,
        req.verifiedAdmin?.email || req.verifiedAdmin?.uid || 'admin',
        req.callerIdToken
      );

      return res.json({
        ok: true,
        config: published,
        draftDriveFileId: published.draft.apkDriveUrl
          ? extractGoogleDriveFileId(published.draft.apkDriveUrl)
          : null,
        publishedDriveFileId: published.published?.apkDriveUrl
          ? extractGoogleDriveFileId(published.published.apkDriveUrl)
          : null,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      return res.status(status).json({
        ok: false,
        error: err?.message || 'Failed to publish App Update configuration.',
      });
    }
  });

  router.post('/disable', async (req: Request, res: Response) => {
    try {
      const disabled = await disablePublishedAppUpdate(
        req.verifiedAdmin?.email || req.verifiedAdmin?.uid || 'admin',
        req.callerIdToken
      );
      return res.json({
        ok: true,
        config: disabled,
      });
    } catch (err: any) {
      const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
      return res.status(status).json({
        ok: false,
        error: err?.message || 'Failed to disable App Update.',
      });
    }
  });

  router.post('/test-link', async (req: Request, res: Response) => {
    try {
      let apkDriveUrl = typeof req.body?.apkDriveUrl === 'string' ? req.body.apkDriveUrl.trim() : '';
      if (!apkDriveUrl) {
        const current = await getStoredAppUpdateDocument(false);
        apkDriveUrl = current.draft.apkDriveUrl;
      }

      if (!apkDriveUrl) {
        return res.status(400).json({
          ok: false,
          valid: false,
          error: 'Please enter a Google Drive APK share link to test.',
        });
      }

      const result = await verifyAndResolveGoogleDriveApk(apkDriveUrl, 15000);
      return res.status(result.ok ? 200 : 422).json(result);
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        valid: false,
        error: err?.message || 'Failed to test Google Drive APK link.',
      });
    }
  });

  return router;
}

/**
 * Authoritative backend minimum-version check for Android APK requests.
 * Only enforces when the client identifies as `X-Nexora-Platform: android` and provides `X-Nexora-Version-Code`.
 * Never blocks on temporary Firestore errors or non-Android browser requests.
 */
export function createAndroidMinVersionMiddleware() {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const platform = (req.header('x-nexora-platform') || '').toLowerCase().trim();
      const rawVersionCode = req.header('x-nexora-version-code');
      if (platform !== 'android' || !rawVersionCode) {
        return next();
      }

      const installedVersionCode = parseVersionCode(rawVersionCode);
      const stored = await getStoredAppUpdateDocument(true);
      const decision = evaluateAppUpdateDecision(stored, installedVersionCode, 'android');

      if (decision.action === 'mandatory' || decision.action === 'maintenance') {
        const statusCode = decision.action === 'maintenance' ? 503 : 426;
        return res.status(statusCode).json({
          success: false,
          ok: false,
          code: decision.action === 'maintenance' ? 'APP_MAINTENANCE' : 'APP_UPDATE_REQUIRED',
          action: decision.action,
          error:
            decision.action === 'maintenance'
              ? decision.update?.maintenanceMessage || 'App is under maintenance.'
              : 'Your Nexora Android app version is outdated. Please update to continue.',
          update: decision.update,
        });
      }
    } catch {
      // Never block legitimate users on temporary version-check errors
    }

    return next();
  };
}
