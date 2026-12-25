import express, { type Request, type Response, type Router } from 'express';
import firebaseConfig from '../../firebase-applet-config.json';
import { getAdminFirestorePrepared } from '../firebaseAdmin';
import {
  BOOTSTRAP_ADMIN_EMAILS,
  SOLE_SUPER_ADMIN_EMAIL,
  defaultVerifyFirebaseIdToken,
  extractBearerToken,
  isAdmin,
  resolveCallerAuthContext,
  type RoleResolutionDeps,
  type VerifiedCallerContext,
} from '../auth/rolePermissions';
import {
  mcqFsGetDoc,
  mcqFsListCollection,
  mcqFsSetDoc,
  mcqFsUpdateDoc,
} from '../mcqAi/mcqFirestoreBridge';
import {
  getServerDriveConfigStatusAsync,
  streamDrivePdfToResponse,
  streamDriveThumbnailToResponse,
  validateDrivePdf,
  validateDriveThumbnail,
} from '../ebooks/driveEbookService';
import {
  EBOOK_CATALOG_TTL_MS,
  EBOOK_ENTITLEMENT_TTL_MS,
  EBOOK_META_TTL_MS,
  getCachedCatalog,
  getCachedEntitlement,
  getCachedPrivatePdfId,
  getCachedPublicBook,
  getEbookCacheSummary,
  isCachedPaidOnlyPdfId,
  removeCachedEbook,
  setCachedCatalog,
  setCachedEntitlement,
  setCachedPrivatePdfId,
  setCachedPublicBook,
  syncAdminCachedEbooks,
  upsertCachedEbookPair,
} from '../ebooks/ebookMetadataCache';
import {
  DRIVE_OAUTH_NONCE_COOKIE,
  completeDriveOAuthCallback,
  disconnectPersistentDriveConnection,
  getDriveOAuthPublicStatus,
  parseCookieHeader,
  startDriveOAuthAuthorization,
  verifyPersistentDriveConnection,
} from '../ebooks/driveOAuthService';
import {
  createEbookStreamGrant,
  verifyEbookStreamGrant,
} from '../ebooks/ebookStreamGrant';
import {
  buildEbookDrivePdfDownloadUrl,
  buildEbookDriveThumbnailUrl,
  buildUserBookId,
  canPublishWithDriveVerification,
  isValidEbookDriveFileId,
  parseEbookDriveLink,
} from '../../src/lib/ebookDriveUtils';
import type {
  Ebook,
  EbookAccessType,
  EbookDashboardStats,
  EbookPrivateSource,
  EbookStatus,
  UserBook,
} from '../../src/types/ebook';

export const EBOOKS_COLLECTION = 'ebooks';
export const EBOOK_PRIVATE_SOURCES_COLLECTION = 'ebookPrivateSources';
export const USER_BOOKS_COLLECTION = 'userBooks';

const SAFE_DOC_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function isQuotaExceededError(err: unknown): boolean {
  const status = Number((err as any)?.status || 0);
  const msg = String((err as any)?.message || err || '').toLowerCase();
  const code = String((err as any)?.code || '').toLowerCase();
  return (
    status === 429 ||
    msg.includes('quota exceeded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('(429)') ||
    code === 'resource-exhausted' ||
    code === 'resource_exhausted' ||
    code === '8'
  );
}

function isPermissionDeniedError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  const code = String((err as any)?.code || '').toLowerCase();
  return (
    msg.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('(403)') ||
    code === 'permission-denied'
  );
}

function formatRouteFirestoreError(err: unknown, fallback: string): { status: number; error: string } {
  if (isQuotaExceededError(err)) {
    return {
      status: 429,
      error: `Firestore quota exceeded for project ${firebaseConfig.projectId} (${getFirestoreDatabaseSegment()}). Please wait for quota reset (midnight Pacific) or upgrade the Firebase plan.`,
    };
  }
  if (isPermissionDeniedError(err)) {
    return {
      status: 403,
      error: 'Firestore permission denied (403). Ensure you are signed in with a verified Admin account.',
    };
  }
  return {
    status: 500,
    error: err instanceof Error ? err.message : fallback,
  };
}

const FORBIDDEN_DOC_IDS = new Set(['__proto__', 'constructor', 'prototype']);

function isSafeDocId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  const clean = id.trim();
  return SAFE_DOC_ID_REGEX.test(clean) && !FORBIDDEN_DOC_IDS.has(clean);
}

function fromRestFsValue(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return String(val.stringValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val) {
    const arr = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return arr.map((item: any) => fromRestFsValue(item));
  }
  if ('mapValue' in val) {
    const fields = val.mapValue?.fields || {};
    const obj: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      if (!FORBIDDEN_DOC_IDS.has(k)) {
        obj[k] = fromRestFsValue(v);
      }
    }
    return obj;
  }
  return undefined;
}

async function fetchPublishedCatalogFromFirestore(): Promise<Ebook[]> {
  const adminDb = getAdminFirestorePrepared();
  if (adminDb) {
    try {
      const snap = await adminDb
        .collection(EBOOKS_COLLECTION)
        .where('status', '==', 'published')
        .limit(500)
        .get();
      return snap.docs
        .map((d) => sanitizePublicEbook((d.data() as Record<string, any>) || {}, d.id))
        .filter((b) => b.status === 'published')
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } catch (err) {
      if (isQuotaExceededError(err)) throw err;
      // Fall back to public Firestore REST structuredQuery (matches firestore.rules allow list for published)
    }
  }

  const projectId = encodeURIComponent(firebaseConfig.projectId);
  const dbSegment = encodeURIComponent(getFirestoreDatabaseSegment());
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbSegment}/documents:runQuery`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: EBOOKS_COLLECTION }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'status' },
            op: 'EQUAL',
            value: { stringValue: 'published' },
          },
        },
        limit: 500,
      },
    }),
  });
  if (!res.ok) {
    const json: any = await res.json().catch(() => ({}));
    const detail = json?.error?.message ? `${json.error.message} (${res.status})` : `Firestore catalog query failed (${res.status})`;
    const err = new Error(detail) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const rows = (await res.json().catch(() => [])) as Array<{
    document?: { name?: string; fields?: Record<string, any> };
  }>;
  const books: Ebook[] = [];
  for (const row of rows) {
    if (!row?.document?.fields) continue;
    const id = String(row.document.name || '').split('/').pop() || '';
    if (!isSafeDocId(id)) continue;
    const data: Record<string, any> = {};
    for (const [k, v] of Object.entries(row.document.fields)) {
      if (!FORBIDDEN_DOC_IDS.has(k)) {
        data[k] = fromRestFsValue(v);
      }
    }
    const sanitized = sanitizePublicEbook(data, id);
    if (sanitized.status === 'published') {
      books.push(sanitized);
    }
  }
  books.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return books;
}

function getFirestoreDatabaseSegment(): string {
  const rawDb = (firebaseConfig.firestoreDatabaseId || '').trim();
  return rawDb && rawDb !== '(default)' ? rawDb : '(default)';
}

function buildRestDocUrl(collectionName: string, docId: string): string {
  const projectId = encodeURIComponent(firebaseConfig.projectId);
  const dbSegment = encodeURIComponent(getFirestoreDatabaseSegment());
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbSegment}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
}

async function fsDeleteDoc(collectionName: string, docId: string, idToken: string): Promise<void> {
  const adminDb = getAdminFirestorePrepared();
  if (adminDb) {
    try {
      await adminDb.collection(collectionName).doc(docId).delete();
      return;
    } catch {
      // Fallback to caller-authenticated REST delete
    }
  }
  const res = await fetch(buildRestDocUrl(collectionName, docId), {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok && res.status !== 404) {
    const json: any = await res.json().catch(() => ({}));
    throw new Error(json?.error?.message || `Failed to delete ${collectionName}/${docId} (${res.status})`);
  }
}

function extractAdminDriveToken(req: Request): string | undefined {
  const headerVal = req.header('x-google-drive-token') || req.header('X-Google-Drive-Token');
  if (headerVal && headerVal.trim()) return headerVal.trim();
  return undefined;
}

function normalizeEbookClassBatchArrays(
  primaryId: string,
  primaryName: string,
  rawIds: unknown,
  rawNames: unknown
): { classBatchIds: string[]; classBatchNames: string[] } {
  const idsInput = Array.isArray(rawIds) ? rawIds : [];
  const namesInput = Array.isArray(rawNames) ? rawNames : [];
  const seen = new Set<string>();
  const classBatchIds: string[] = [];
  const classBatchNames: string[] = [];

  const pushEntry = (idCandidate: unknown, nameCandidate: unknown) => {
    const cleanId = typeof idCandidate === 'string' ? idCandidate.trim() : '';
    if (!cleanId || !isSafeDocId(cleanId) || seen.has(cleanId) || classBatchIds.length >= 30) return;
    seen.add(cleanId);
    const cleanName = typeof nameCandidate === 'string' && nameCandidate.trim()
      ? nameCandidate.trim().slice(0, 160)
      : cleanId;
    classBatchIds.push(cleanId);
    classBatchNames.push(cleanName);
  };

  if (primaryId) {
    pushEntry(primaryId, primaryName || primaryId);
  }
  for (let i = 0; i < idsInput.length; i++) {
    pushEntry(idsInput[i], namesInput[i]);
  }

  return { classBatchIds, classBatchNames };
}

function sanitizePublicEbook(raw: Record<string, any>, fallbackId: string): Ebook {
  const primaryClassBatchId = String(raw.classBatchId || '').trim();
  const primaryClassBatchName = String(raw.classBatchName || '').trim();
  const { classBatchIds, classBatchNames } = normalizeEbookClassBatchArrays(
    primaryClassBatchId,
    primaryClassBatchName,
    raw.classBatchIds,
    raw.classBatchNames
  );
  const accessType: EbookAccessType = raw.accessType === 'paid' ? 'paid' : 'free';
  const rawPdfFileId = typeof raw.pdfDriveFileId === 'string' ? raw.pdfDriveFileId.trim() : '';
  const rawPdfSourceUrl = typeof raw.pdfSourceUrl === 'string' ? raw.pdfSourceUrl.trim() : '';
  const includeFreePdf = accessType === 'free' && isValidEbookDriveFileId(rawPdfFileId);
  const safeFreePdfUrl =
    accessType === 'free' && /^https:\/\/(drive|docs)\.google\.com\//i.test(rawPdfSourceUrl)
      ? rawPdfSourceUrl.slice(0, 2048)
      : '';
  return {
    id: String(raw.id || fallbackId),
    title: String(raw.title || ''),
    author: String(raw.author || ''),
    description: String(raw.description || ''),
    thumbnailDriveFileId: String(raw.thumbnailDriveFileId || ''),
    thumbnailSourceUrl: String(raw.thumbnailSourceUrl || ''),
    ...(includeFreePdf ? { pdfDriveFileId: rawPdfFileId } : {}),
    ...(safeFreePdfUrl ? { pdfSourceUrl: safeFreePdfUrl } : {}),
    classBatchId: primaryClassBatchId,
    classBatchName: primaryClassBatchName,
    classBatchIds,
    classBatchNames,
    divisionId: raw.divisionId ? String(raw.divisionId) : null,
    divisionName: raw.divisionName ? String(raw.divisionName) : null,
    subjectId: String(raw.subjectId || ''),
    subjectName: String(raw.subjectName || ''),
    accessType,
    price: Number.isFinite(Number(raw.price)) ? Math.max(0, Number(raw.price)) : 0,
    regularPrice:
      raw.regularPrice !== null && raw.regularPrice !== undefined && Number.isFinite(Number(raw.regularPrice))
        ? Math.max(0, Number(raw.regularPrice))
        : null,
    discountedPrice:
      raw.discountedPrice !== null &&
      raw.discountedPrice !== undefined &&
      Number.isFinite(Number(raw.discountedPrice))
        ? Math.max(0, Number(raw.discountedPrice))
        : null,
    currency: String(raw.currency || 'BDT'),
    totalPages: Number.isFinite(Number(raw.totalPages)) ? Math.max(0, Math.floor(Number(raw.totalPages))) : 0,
    previewEnabled: raw.previewEnabled === true,
    previewPages: Number.isFinite(Number(raw.previewPages)) ? Math.max(0, Math.floor(Number(raw.previewPages))) : 0,
    status:
      raw.status === 'published' || raw.status === 'archived'
        ? raw.status
        : 'draft',
    thumbnailVerified: raw.thumbnailVerified === true,
    pdfVerified: raw.pdfVerified === true,
    pdfMimeType: raw.pdfMimeType ? String(raw.pdfMimeType) : null,
    pdfFileSizeBytes:
      raw.pdfFileSizeBytes !== null && raw.pdfFileSizeBytes !== undefined && Number.isFinite(Number(raw.pdfFileSizeBytes))
        ? Number(raw.pdfFileSizeBytes)
        : null,
    pdfAccessMode: raw.pdfAccessMode || 'unknown',
    driveVerifiedAt: raw.driveVerifiedAt ? String(raw.driveVerifiedAt) : null,
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || new Date().toISOString()),
    createdBy: String(raw.createdBy || ''),
  };
}

function isUserBookActive(record: Partial<UserBook> | null | undefined): boolean {
  if (!record || record.status !== 'active') return false;
  if (record.expiresAt) {
    const expMs = new Date(record.expiresAt).getTime();
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      return false;
    }
  }
  return true;
}

export interface EbookRouterDeps {
  resolveCaller?: (
    req: Request
  ) => Promise<{ ok: true; context: VerifiedCallerContext } | { ok: false; status: 401; error: string }>;
  grantSecret?: string | Buffer;
  streamPdf?: typeof streamDrivePdfToResponse;
  quotaCooldownMs?: number;
}

export function createEbookRouter(deps: EbookRouterDeps = {}): Router {
  const router = express.Router();
  const streamPdf = deps.streamPdf || streamDrivePdfToResponse;
  const grantOptions = deps.grantSecret ? { secret: deps.grantSecret } : undefined;
  const quotaCooldownMs = Math.max(0, deps.quotaCooldownMs ?? 5 * 60 * 1000);
  let firestoreQuotaCooldownUntilMs = 0;

  const isRouterQuotaCooldownActive = () =>
    quotaCooldownMs > 0 && Date.now() < firestoreQuotaCooldownUntilMs;

  const markRouterQuotaExhausted = () => {
    if (quotaCooldownMs > 0) {
      firestoreQuotaCooldownUntilMs = Date.now() + quotaCooldownMs;
    }
  };

  const buildQuotaCooldownError = () => {
    const err = new Error(
      `Firestore quota exceeded for project ${firebaseConfig.projectId} (${getFirestoreDatabaseSegment()}). Please wait for quota reset (midnight Pacific) or upgrade the Firebase plan.`
    ) as Error & { status: number; code: string };
    err.status = 429;
    err.code = 'resource-exhausted';
    return err;
  };

  const resolveCaller =
    deps.resolveCaller ||
    ((req: Request) => {
      const token = extractBearerToken(req);
      const roleDeps: RoleResolutionDeps = {};
      if (!token) {
        return Promise.resolve({
          ok: false as const,
          status: 401 as const,
          error: 'Authentication required. Missing Firebase Bearer token.',
        });
      }
      return resolveCallerAuthContext(token, roleDeps);
    });

  let inflightCatalogPromise: Promise<Ebook[]> | null = null;

  // =========================================================================
  // 1. ADMIN: Server Google Drive Configuration Status (Zero Secrets)
  // =========================================================================
  router.get('/admin/ebooks/drive-status', async (req: Request, res: Response) => {
    const authRes = await resolveCaller(req);
    if (!authRes.ok) {
      const err = authRes as { ok: false; status: 401; error: string };
      return res.status(err.status).json({ ok: false, error: err.error });
    }
    if (!isAdmin(authRes.context)) {
      return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
    }
    const status = await getServerDriveConfigStatusAsync(authRes.context.idToken);
    return res.json({ ok: true, ...status });
  });

  // =========================================================================
  // 1B. ADMIN: Persistent Google Drive OAuth Management (5 states, 4 actions)
  // =========================================================================
  const escapeHtml = (value: string): string =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const buildDriveOAuthPopupHtml = (payload: { ok: boolean; email?: string | null; error?: string }): string => {
    const messagePayload = JSON.stringify(
      payload.ok
        ? { type: 'NEXORA_DRIVE_OAUTH_SUCCESS', email: payload.email || null }
        : { type: 'NEXORA_DRIVE_OAUTH_ERROR', error: payload.error || 'Google Drive authorization failed.' }
    ).replace(/</g, '\\u003c');
    const heading = payload.ok ? 'Google Drive Connected' : 'Connection Failed';
    const bodyText = payload.ok
      ? `Authorized${payload.email ? ` (${escapeHtml(payload.email)})` : ''}. You can close this window.`
      : escapeHtml(payload.error || 'Google Drive authorization failed.');
    const accent = payload.ok ? '#10b981' : '#f43f5e';
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${heading}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; }
    .card { max-width: 400px; width: 100%; background: #1e293b; border: 1px solid rgba(148,163,184,0.2); border-radius: 18px; padding: 24px; text-align: center; }
    .dot { width: 12px; height: 12px; border-radius: 999px; background: ${accent}; margin: 0 auto 12px; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    p { font-size: 13px; color: #cbd5e1; margin: 0 0 18px; line-height: 1.5; }
    button { background: #334155; color: #f8fafc; border: 0; border-radius: 10px; padding: 10px 18px; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <div class="dot"></div>
    <h1>${heading}</h1>
    <p>${bodyText}</p>
    <button type="button" onclick="window.close()">Close Window</button>
  </div>
  <script>
    (function () {
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(${messagePayload}, window.location.origin);
        }
      } catch (e) {}
      ${payload.ok ? 'setTimeout(function () { window.close(); }, 1000);' : ''}
    })();
  </script>
</body>
</html>`;
  };

  router.get('/admin/ebooks/drive-oauth/status', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }
      const status = await getDriveOAuthPublicStatus(authRes.context.idToken);
      return res.json({ ok: true, status });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to read Google Drive status.' });
    }
  });

  router.post('/admin/ebooks/drive-oauth/url', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }
      const started = startDriveOAuthAuthorization({
        actorUid: authRes.context.uid,
        actorEmail: authRes.context.email || '',
        actorIdToken: authRes.context.idToken,
      });
      if (!started.ok) {
        const failed = started as { ok: false; error: string; missingEnvKeys: string[] };
        return res.status(400).json({
          ok: false,
          error: failed.error,
          missingEnvKeys: failed.missingEnvKeys,
        });
      }
      res.setHeader(
        'Set-Cookie',
        `${DRIVE_OAUTH_NONCE_COOKIE}=${encodeURIComponent(started.nonce)}; HttpOnly; Secure; SameSite=None; Partitioned; Path=/api/ebooks/drive-oauth/callback; Max-Age=600`
      );
      return res.json({
        ok: true,
        authUrl: started.authUrl,
        redirectUri: started.redirectUri,
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to initialize Google OAuth flow.' });
    }
  });

  const handleDriveOAuthCallback = async (req: Request, res: Response) => {
    const clearCookie = `${DRIVE_OAUTH_NONCE_COOKIE}=; HttpOnly; Secure; SameSite=None; Partitioned; Path=/api/ebooks/drive-oauth/callback; Max-Age=0`;
    res.setHeader('Set-Cookie', clearCookie);

    const oauthErr = typeof req.query.error === 'string' ? req.query.error.trim() : '';
    const oauthErrDesc = typeof req.query.error_description === 'string' ? req.query.error_description.trim() : '';
    if (oauthErr) {
      return res
        .status(400)
        .type('html')
        .send(buildDriveOAuthPopupHtml({ ok: false, error: oauthErrDesc || oauthErr }));
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    if (!code || !state) {
      return res
        .status(400)
        .type('html')
        .send(buildDriveOAuthPopupHtml({ ok: false, error: 'Missing authorization code or state from Google.' }));
    }

    const cookies = parseCookieHeader(req);
    const nonceCookie = cookies[DRIVE_OAUTH_NONCE_COOKIE] || '';
    try {
      const completed = await completeDriveOAuthCallback({ code, state, nonceCookie });
      if (!completed.ok) {
        const failed = completed as { ok: false; status: number; error: string };
        return res
          .status(failed.status >= 500 ? 500 : failed.status)
          .type('html')
          .send(buildDriveOAuthPopupHtml({ ok: false, error: failed.error }));
      }
      return res.status(200).type('html').send(buildDriveOAuthPopupHtml({ ok: true, email: completed.email }));
    } catch (err: any) {
      return res
        .status(500)
        .type('html')
        .send(buildDriveOAuthPopupHtml({ ok: false, error: err?.message || 'Unexpected OAuth callback error.' }));
    }
  };

  router.get('/ebooks/drive-oauth/callback', handleDriveOAuthCallback);
  router.get('/ebooks/drive-oauth/callback/', handleDriveOAuthCallback);

  router.post('/admin/ebooks/drive-oauth/verify', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }
      const result = await verifyPersistentDriveConnection({
        adminIdToken: authRes.context.idToken,
        adminDriveToken: extractAdminDriveToken(req),
      });
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to verify Google Drive connection.' });
    }
  });

  router.post('/admin/ebooks/drive-oauth/disconnect', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }
      const status = await disconnectPersistentDriveConnection(authRes.context.idToken);
      return res.json({ ok: true, status });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to disconnect Google Drive.' });
    }
  });

  // =========================================================================
  // 2. ADMIN: Validate Google Drive Thumbnail & PDF Links Separately
  // =========================================================================
  router.post('/admin/ebooks/validate-drive', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const thumbnailLink = typeof req.body?.thumbnailLink === 'string' ? req.body.thumbnailLink.trim() : '';
      const pdfLink = typeof req.body?.pdfLink === 'string' ? req.body.pdfLink.trim() : '';

      if (!thumbnailLink && !pdfLink) {
        return res.status(400).json({
          ok: false,
          canPublish: false,
          error: 'Provide at least a thumbnail link or a PDF link to validate.',
        });
      }

      const [thumbnail, pdf] = await Promise.all([
        thumbnailLink ? validateDriveThumbnail(thumbnailLink) : Promise.resolve(null),
        pdfLink ? validateDrivePdf(pdfLink) : Promise.resolve(null),
      ]);

      const cfg = await getServerDriveConfigStatusAsync();
      const thumbOk = thumbnail ? thumbnail.ok : false;
      const pdfOk = pdf ? pdf.ok : false;
      const overallOk = (thumbnail ? thumbOk : true) && (pdf ? pdfOk : true);
      const canPublish = Boolean(thumbnail && pdf && thumbOk && pdfOk);

      return res.json({
        ok: overallOk,
        canPublish,
        thumbnail,
        pdf,
        serverDriveConfigured: cfg.serverDriveConfigured,
        serverDriveMode: cfg.serverDriveMode,
        adminTokenProvided: false,
        message: canPublish
          ? 'Public Google Drive access verified for both cover image and PDF.'
          : !overallOk
          ? pdf?.error || thumbnail?.error || 'One or more Google Drive files are not publicly accessible.'
          : 'Verify both cover image and PDF links before publishing.',
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        canPublish: false,
        error: err?.message || 'Failed to validate Google Drive files.',
      });
    }
  });

  // =========================================================================
  // 3. ADMIN: Preview Unsaved Drive PDF Stream (with HTTP Range support)
  // =========================================================================
  router.get('/admin/ebooks/preview-drive-pdf', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const fileId = String(req.query.fileId || '').trim();
      if (!isValidEbookDriveFileId(fileId)) {
        return res.status(400).json({ ok: false, error: 'Valid Google Drive fileId is required.' });
      }

      const streamed = await streamDrivePdfToResponse({
        fileId,
        rangeHeader: req.header('range') || undefined,
        res,
      });

      if (!streamed.ok && !res.headersSent) {
        const failed = streamed as { ok: false; status: number; error: string; errorCode: string };
        return res.status(failed.status).json({
          ok: false,
          error: failed.error,
          errorCode: failed.errorCode,
        });
      }
    } catch (err: any) {
      if (!res.headersSent) {
        return res.status(500).json({ ok: false, error: err?.message || 'Failed to stream PDF preview.' });
      }
    }
  });

  // =========================================================================
  // 3B. ADMIN: Sync Server E-Book Cache (keeps student reads off Firestore quota)
  // =========================================================================
  router.post('/admin/ebooks/cache-sync', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const deletedId = typeof body.deletedId === 'string' ? body.deletedId.trim() : '';
      if (deletedId) {
        if (!isSafeDocId(deletedId)) {
          return res.status(400).json({ ok: false, error: 'Invalid deletedId.' });
        }
        removeCachedEbook(deletedId);
      }

      if (Array.isArray(body.ebooks)) {
        if (body.ebooks.length > 1000) {
          return res.status(400).json({ ok: false, error: 'Too many e-books in cache sync payload (max 1000).' });
        }
        const items: Array<{ book: Ebook; pdfDriveFileId?: string }> = [];
        for (const raw of body.ebooks) {
          if (!raw || typeof raw !== 'object') continue;
          const id = String((raw as Record<string, any>).id || '').trim();
          if (!isSafeDocId(id)) continue;
          const sanitized = sanitizePublicEbook(raw as Record<string, any>, id);
          const rawPdfId = String((raw as Record<string, any>).pdfDriveFileId || '').trim();
          items.push({
            book: sanitized,
            pdfDriveFileId: isValidEbookDriveFileId(rawPdfId) ? rawPdfId : undefined,
          });
        }
        syncAdminCachedEbooks(items, { replaceAll: body.replaceAll === true });
      }

      return res.json({ ok: true, cache: getEbookCacheSummary() });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to sync e-book cache.' });
    }
  });

  // =========================================================================
  // 4. ADMIN: List E-Books (hydrated with private sources) & Real Dashboard Stats
  // =========================================================================
  router.get('/admin/ebooks', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const [bookDocs, privateDocs, userBookDocs] = await Promise.all([
        mcqFsListCollection(EBOOKS_COLLECTION, authRes.context.idToken),
        mcqFsListCollection(EBOOK_PRIVATE_SOURCES_COLLECTION, authRes.context.idToken),
        mcqFsListCollection(USER_BOOKS_COLLECTION, authRes.context.idToken),
      ]);

      const privateMap = new Map<string, EbookPrivateSource>();
      for (const d of privateDocs) {
        privateMap.set(d.id, d.data as EbookPrivateSource);
      }

      const ebooks: Ebook[] = bookDocs
        .map((d) => {
          const pub = sanitizePublicEbook(d.data, d.id);
          const priv = privateMap.get(d.id);
          return {
            ...pub,
            pdfDriveFileId: priv?.pdfDriveFileId || '',
            pdfSourceUrl: priv?.pdfSourceUrl || '',
          };
        })
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      const uniqueReaders = new Set<string>();
      for (const ub of userBookDocs) {
        const data = ub.data as Partial<UserBook>;
        if (isUserBookActive(data) && data.userId) {
          uniqueReaders.add(data.userId);
        }
      }

      const stats: EbookDashboardStats = {
        totalBooks: ebooks.length,
        publishedBooks: ebooks.filter((b) => b.status === 'published').length,
        draftBooks: ebooks.filter((b) => b.status === 'draft').length,
        archivedBooks: ebooks.filter((b) => b.status === 'archived').length,
        freeBooks: ebooks.filter((b) => b.accessType === 'free').length,
        paidBooks: ebooks.filter((b) => b.accessType === 'paid').length,
        totalReaders: uniqueReaders.size,
      };

      syncAdminCachedEbooks(
        ebooks.map((b) => ({ book: b, pdfDriveFileId: b.pdfDriveFileId })),
        { replaceAll: true }
      );

      return res.json({ ok: true, ebooks, stats });
    } catch (err: any) {
      const mapped = formatRouteFirestoreError(err, 'Failed to load e-books.');
      return res.status(mapped.status).json({ ok: false, error: mapped.error });
    }
  });

  // =========================================================================
  // 5. ADMIN: Create or Update E-Book (isolates private PDF source server-side)
  // =========================================================================
  const saveEbookHandler = async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const body = req.body || {};
      const requestedId = String(req.params.ebookId || body.id || '').trim();
      const isEditRequest = Boolean(requestedId && isSafeDocId(requestedId));
      const ebookId = isEditRequest
        ? requestedId
        : `ebook_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      let existingRes: { exists: boolean; data: Record<string, any> } = { exists: false, data: {} };
      let existingPrivateRes: { exists: boolean; data: Record<string, any> } = { exists: false, data: {} };
      if (isEditRequest) {
        [existingRes, existingPrivateRes] = await Promise.all([
          mcqFsGetDoc(`${EBOOKS_COLLECTION}/${ebookId}`, authRes.context.idToken),
          mcqFsGetDoc(`${EBOOK_PRIVATE_SOURCES_COLLECTION}/${ebookId}`, authRes.context.idToken),
        ]);
      }

      const existing = existingRes.exists ? sanitizePublicEbook(existingRes.data, ebookId) : null;
      const existingPriv = existingPrivateRes.exists
        ? (existingPrivateRes.data as Partial<EbookPrivateSource>)
        : null;

      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const author = typeof body.author === 'string' ? body.author.trim() : '';
      const description = typeof body.description === 'string' ? body.description.trim() : '';
      const classBatchId = typeof body.classBatchId === 'string' ? body.classBatchId.trim() : '';
      const classBatchName = typeof body.classBatchName === 'string' ? body.classBatchName.trim() : '';
      const divisionId = typeof body.divisionId === 'string' && body.divisionId.trim() ? body.divisionId.trim() : null;
      const divisionName =
        typeof body.divisionName === 'string' && body.divisionName.trim() ? body.divisionName.trim() : null;
      const subjectId = typeof body.subjectId === 'string' ? body.subjectId.trim() : '';
      const subjectName = typeof body.subjectName === 'string' ? body.subjectName.trim() : '';

      if (!title || title.length > 200) {
        return res.status(400).json({ ok: false, error: 'Book title is required (max 200 characters).' });
      }
      if (!author || author.length > 160) {
        return res.status(400).json({ ok: false, error: 'Author name is required (max 160 characters).' });
      }
      if (description.length > 4000) {
        return res.status(400).json({ ok: false, error: 'Description cannot exceed 4000 characters.' });
      }
      if (!classBatchId || !isSafeDocId(classBatchId)) {
        return res.status(400).json({ ok: false, error: 'Please select a valid Class/Batch.' });
      }
      if (!subjectId || !isSafeDocId(subjectId)) {
        return res.status(400).json({ ok: false, error: 'Please select a valid Subject.' });
      }

      const rawThumbLink = String(body.thumbnailLink || existing?.thumbnailSourceUrl || '').trim();
      const rawPdfLink = String(body.pdfLink || existingPriv?.pdfSourceUrl || '').trim();
      const parsedThumb = parseEbookDriveLink(rawThumbLink);
      const parsedPdf = parseEbookDriveLink(rawPdfLink);

      if (!parsedThumb.valid || !parsedThumb.fileId) {
        return res.status(400).json({ ok: false, error: parsedThumb.error || 'Invalid Google Drive thumbnail link.' });
      }
      if (!parsedPdf.valid || !parsedPdf.fileId) {
        return res.status(400).json({ ok: false, error: parsedPdf.error || 'Invalid Google Drive PDF link.' });
      }

      const accessType: EbookAccessType = body.accessType === 'paid' ? 'paid' : 'free';
      let price = 0;
      let regularPrice: number | null = null;
      let discountedPrice: number | null = null;
      if (accessType === 'paid') {
        const hasRegular =
          body.regularPrice !== null && body.regularPrice !== undefined && body.regularPrice !== '';
        const hasDiscounted =
          body.discountedPrice !== null && body.discountedPrice !== undefined && body.discountedPrice !== '';
        const rawRegular = hasRegular ? Number(body.regularPrice) : Number(body.price);
        if (!Number.isFinite(rawRegular) || rawRegular <= 0) {
          return res.status(400).json({ ok: false, error: 'Paid e-books must have a positive regular price.' });
        }
        regularPrice = Math.round(rawRegular);
        if (hasDiscounted) {
          const rawDiscount = Number(body.discountedPrice);
          if (!Number.isFinite(rawDiscount) || rawDiscount < 0) {
            return res.status(400).json({ ok: false, error: 'Discounted price must be a non-negative number.' });
          }
          if (rawDiscount > 0 && rawDiscount < regularPrice) {
            discountedPrice = Math.round(rawDiscount);
            price = discountedPrice;
          } else if (rawDiscount >= regularPrice) {
            return res.status(400).json({
              ok: false,
              error: 'Discounted price must be lower than the regular price.',
            });
          } else {
            price = regularPrice;
          }
        } else {
          price = regularPrice;
        }
      }
      const currency = String(body.currency || existing?.currency || 'BDT').trim().slice(0, 10) || 'BDT';

      const requestedStatus: EbookStatus =
        body.status === 'published' || body.status === 'archived' ? body.status : 'draft';

      const thumbChanged = !existing || existing.thumbnailDriveFileId !== parsedThumb.fileId;
      const pdfChanged = !existingPriv || existingPriv.pdfDriveFileId !== parsedPdf.fileId;

      let thumbnailVerified = !thumbChanged && Boolean(existing?.thumbnailVerified);
      let pdfVerified = !pdfChanged && Boolean(existing?.pdfVerified);
      let pdfMimeType = !pdfChanged ? existing?.pdfMimeType || 'application/pdf' : null;
      let pdfFileSizeBytes = !pdfChanged ? existing?.pdfFileSizeBytes ?? null : null;
      let pdfFileName = !pdfChanged ? existingPriv?.pdfFileName ?? null : null;
      let pdfAccessMode = !pdfChanged ? existing?.pdfAccessMode || 'unknown' : 'unknown';
      let totalPages = Math.max(0, Math.floor(Number(body.totalPages) || existing?.totalPages || 0));
      let driveVerifiedAt = !thumbChanged && !pdfChanged ? existing?.driveVerifiedAt || null : null;

      // Public Google Drive Only Mode — verify public accessibility on server whenever publishing or files changed
      let publishValidationReason = '';
      if (requestedStatus === 'published' && (!thumbnailVerified || !pdfVerified)) {
        const [thumbCheck, pdfCheck] = await Promise.all([
          thumbnailVerified
            ? Promise.resolve(null)
            : validateDriveThumbnail(parsedThumb.normalizedShareUrl),
          pdfVerified
            ? Promise.resolve(null)
            : validateDrivePdf(parsedPdf.normalizedShareUrl),
        ]);

        if (thumbCheck) {
          thumbnailVerified = thumbCheck.ok;
          if (!thumbCheck.ok && thumbCheck.error) {
            publishValidationReason = thumbCheck.error;
          }
        }
        if (pdfCheck) {
          pdfVerified = pdfCheck.ok;
          pdfMimeType = pdfCheck.mimeType;
          pdfFileSizeBytes = pdfCheck.fileSizeBytes;
          pdfFileName = pdfCheck.fileName;
          pdfAccessMode = pdfCheck.accessMode;
          if (pdfCheck.totalPages && pdfCheck.totalPages > 0) {
            totalPages = pdfCheck.totalPages;
          }
          if (!pdfCheck.ok && pdfCheck.error) {
            publishValidationReason = pdfCheck.error;
          }
        }
        if (thumbnailVerified && pdfVerified) {
          driveVerifiedAt = new Date().toISOString();
        }
      } else if (requestedStatus !== 'published') {
        // Draft/Archived may be saved even if files are currently inaccessible or unverified
        if (typeof body.thumbnailVerified === 'boolean' && !thumbChanged) {
          thumbnailVerified = body.thumbnailVerified;
        }
        if (typeof body.pdfVerified === 'boolean' && !pdfChanged) {
          pdfVerified = body.pdfVerified;
        }
        if (body.pdfMimeType) pdfMimeType = String(body.pdfMimeType);
        if (body.pdfFileSizeBytes !== undefined && body.pdfFileSizeBytes !== null) {
          pdfFileSizeBytes = Number(body.pdfFileSizeBytes);
        }
        if (body.pdfFileName) pdfFileName = String(body.pdfFileName);
        if (body.pdfAccessMode) pdfAccessMode = body.pdfAccessMode;
        if (body.driveVerifiedAt) driveVerifiedAt = String(body.driveVerifiedAt);
      }

      if (requestedStatus === 'published') {
        const publishCheck = canPublishWithDriveVerification({
          thumbnailVerified,
          pdfVerified,
          thumbnailDriveFileId: parsedThumb.fileId,
          pdfDriveFileId: parsedPdf.fileId,
        });
        if (!publishCheck.allowed) {
          return res.status(400).json({
            ok: false,
            canSaveAsDraft: true,
            error:
              publishValidationReason ||
              publishCheck.reason ||
              'This file could not be verified as publicly accessible (Anyone with the link — Viewer). Update sharing settings in Google Drive or save as Draft.',
          });
        }
      }

      const previewEnabled = body.previewEnabled === true;
      const rawPreviewPages = Math.max(0, Math.floor(Number(body.previewPages) || 0));
      const previewPages = previewEnabled
        ? totalPages > 0
          ? Math.min(totalPages, Math.max(1, rawPreviewPages))
          : Math.max(1, rawPreviewPages)
        : 0;

      const nowIso = new Date().toISOString();
      const { classBatchIds, classBatchNames } = normalizeEbookClassBatchArrays(
        classBatchId,
        classBatchName || classBatchId,
        body.classBatchIds,
        body.classBatchNames
      );
      const publicDoc: Record<string, any> = {
        id: ebookId,
        title,
        author,
        description,
        thumbnailDriveFileId: parsedThumb.fileId,
        thumbnailSourceUrl: buildEbookDriveThumbnailUrl(parsedThumb.fileId, 800),
        ...(accessType === 'free'
          ? {
              pdfDriveFileId: parsedPdf.fileId,
              pdfSourceUrl: parsedPdf.normalizedShareUrl.slice(0, 2048),
            }
          : {}),
        classBatchId,
        classBatchName: classBatchName || classBatchId,
        classBatchIds,
        classBatchNames,
        divisionId,
        divisionName,
        subjectId,
        subjectName: subjectName || subjectId,
        accessType,
        price,
        regularPrice,
        discountedPrice,
        currency,
        totalPages,
        previewEnabled,
        previewPages,
        status: requestedStatus,
        thumbnailVerified,
        pdfVerified,
        pdfMimeType: pdfMimeType || null,
        pdfFileSizeBytes: pdfFileSizeBytes ?? null,
        pdfAccessMode,
        driveVerifiedAt,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
        createdBy: existing?.createdBy || authRes.context.email || authRes.context.uid,
      };

      const privateDoc: EbookPrivateSource = {
        id: ebookId,
        ebookId,
        pdfDriveFileId: parsedPdf.fileId,
        pdfSourceUrl: parsedPdf.normalizedShareUrl,
        thumbnailDriveFileId: parsedThumb.fileId,
        thumbnailSourceUrl: parsedThumb.normalizedShareUrl,
        pdfFileName: pdfFileName || null,
        pdfMimeType: pdfMimeType || 'application/pdf',
        pdfFileSizeBytes: pdfFileSizeBytes ?? null,
        totalPagesDetected: totalPages > 0 ? totalPages : null,
        accessMode: (pdfAccessMode as EbookPrivateSource['accessMode']) || 'unknown',
        verifiedBy: authRes.context.email || authRes.context.uid,
        verifiedAt: driveVerifiedAt,
        createdAt: existingPriv?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      await Promise.all([
        mcqFsSetDoc(`${EBOOKS_COLLECTION}/${ebookId}`, publicDoc, authRes.context.idToken),
        mcqFsSetDoc(`${EBOOK_PRIVATE_SOURCES_COLLECTION}/${ebookId}`, privateDoc, authRes.context.idToken),
      ]);

      // Verify both documents actually persisted in Firestore (never report false success)
      const [verifyPub, verifyPriv] = await Promise.all([
        mcqFsGetDoc(`${EBOOKS_COLLECTION}/${ebookId}`, authRes.context.idToken),
        mcqFsGetDoc(`${EBOOK_PRIVATE_SOURCES_COLLECTION}/${ebookId}`, authRes.context.idToken),
      ]);

      if (!verifyPub.exists || verifyPub.data.id !== ebookId || verifyPub.data.status !== requestedStatus) {
        return res.status(500).json({
          ok: false,
          error: `Firestore verification failed: document ${EBOOKS_COLLECTION}/${ebookId} could not be confirmed after write.`,
        });
      }
      if (!verifyPriv.exists || verifyPriv.data.pdfDriveFileId !== privateDoc.pdfDriveFileId) {
        return res.status(500).json({
          ok: false,
          error: `Firestore verification failed: private source ${EBOOK_PRIVATE_SOURCES_COLLECTION}/${ebookId} could not be confirmed after write.`,
        });
      }

      const verifiedBook = sanitizePublicEbook(verifyPub.data, ebookId);
      const verifiedAt = new Date().toISOString();
      upsertCachedEbookPair(verifiedBook, String(verifyPriv.data.pdfDriveFileId || ''));

      return res.status(existing ? 200 : 201).json({
        ok: true,
        ebook: {
          ...verifiedBook,
          pdfDriveFileId: String(verifyPriv.data.pdfDriveFileId || ''),
          pdfSourceUrl: String(verifyPriv.data.pdfSourceUrl || ''),
        },
        verification: {
          verified: true,
          documentId: ebookId,
          collection: EBOOKS_COLLECTION,
          privateSourceVerified: true,
          status: verifiedBook.status,
          verifiedAt,
          projectId: firebaseConfig.projectId,
          databaseId: getFirestoreDatabaseSegment(),
        },
      });
    } catch (err: any) {
      const mapped = formatRouteFirestoreError(err, 'Failed to save e-book.');
      return res.status(mapped.status).json({ ok: false, error: mapped.error });
    }
  };

  router.post('/admin/ebooks', saveEbookHandler);
  router.put('/admin/ebooks/:ebookId', saveEbookHandler);

  // =========================================================================
  // 6. ADMIN: Update Status (Publish / Unpublish / Archive — preserves userBooks)
  // =========================================================================
  router.patch('/admin/ebooks/:ebookId/status', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const ebookId = String(req.params.ebookId || '').trim();
      if (!isSafeDocId(ebookId)) {
        return res.status(400).json({ ok: false, error: 'Invalid ebookId.' });
      }

      const nextStatus = String(req.body?.status || '').trim() as EbookStatus;
      if (nextStatus !== 'draft' && nextStatus !== 'published' && nextStatus !== 'archived') {
        return res.status(400).json({ ok: false, error: 'Status must be draft, published, or archived.' });
      }

      const [pubRes, privRes] = await Promise.all([
        mcqFsGetDoc(`${EBOOKS_COLLECTION}/${ebookId}`, authRes.context.idToken),
        mcqFsGetDoc(`${EBOOK_PRIVATE_SOURCES_COLLECTION}/${ebookId}`, authRes.context.idToken).catch(() => ({
          exists: false,
          data: {},
        })),
      ]);
      if (!pubRes.exists) {
        return res.status(404).json({ ok: false, error: 'E-book not found.' });
      }

      const current = sanitizePublicEbook(pubRes.data, ebookId);
      const priv = privRes.exists ? (privRes.data as Partial<EbookPrivateSource>) : null;

      if (nextStatus === 'published') {
        const check = canPublishWithDriveVerification({
          thumbnailVerified: Boolean(current.thumbnailVerified),
          pdfVerified: Boolean(current.pdfVerified),
          thumbnailDriveFileId: current.thumbnailDriveFileId,
          pdfDriveFileId: priv?.pdfDriveFileId || '',
        });
        if (!check.allowed) {
          return res.status(400).json({ ok: false, error: check.reason });
        }
      }

      const updatedAt = new Date().toISOString();
      await mcqFsUpdateDoc(
        `${EBOOKS_COLLECTION}/${ebookId}`,
        { status: nextStatus, updatedAt },
        authRes.context.idToken
      );

      // Read back from Firestore to verify status actually persisted
      const verifySnap = await mcqFsGetDoc(`${EBOOKS_COLLECTION}/${ebookId}`, authRes.context.idToken);
      if (!verifySnap.exists || verifySnap.data.status !== nextStatus) {
        return res.status(500).json({
          ok: false,
          error: `Status update verification failed for ${EBOOKS_COLLECTION}/${ebookId}.`,
        });
      }

      upsertCachedEbookPair(
        { ...current, status: nextStatus, updatedAt },
        priv?.pdfDriveFileId || undefined
      );

      return res.json({
        ok: true,
        verified: true,
        id: ebookId,
        status: nextStatus,
        updatedAt,
      });
    } catch (err: any) {
      const mapped = formatRouteFirestoreError(err, 'Failed to update e-book status.');
      return res.status(mapped.status).json({ ok: false, error: mapped.error });
    }
  });

  // =========================================================================
  // 7. ADMIN: Safe Delete (NEVER deletes userBooks or reading progress!)
  // =========================================================================
  router.delete('/admin/ebooks/:ebookId', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const ebookId = String(req.params.ebookId || '').trim();
      if (!isSafeDocId(ebookId)) {
        return res.status(400).json({ ok: false, error: 'Invalid ebookId.' });
      }

      const force = req.query.force === 'true';
      const userBooks = await mcqFsListCollection(USER_BOOKS_COLLECTION, authRes.context.idToken);
      const linkedPurchases = userBooks.filter(
        (d) => (d.data as Partial<UserBook>).ebookId === ebookId
      );

      if (linkedPurchases.length > 0 && !force) {
        return res.status(409).json({
          ok: false,
          hasPurchases: true,
          purchaseCount: linkedPurchases.length,
          error: `This book has ${linkedPurchases.length} student ownership record(s). Archive it instead to preserve history, or confirm force delete.`,
        });
      }

      await Promise.all([
        fsDeleteDoc(EBOOKS_COLLECTION, ebookId, authRes.context.idToken),
        fsDeleteDoc(EBOOK_PRIVATE_SOURCES_COLLECTION, ebookId, authRes.context.idToken),
      ]);

      removeCachedEbook(ebookId);

      return res.json({
        ok: true,
        deletedId: ebookId,
        preservedUserBooks: linkedPurchases.length,
      });
    } catch (err: any) {
      const mapped = formatRouteFirestoreError(err, 'Failed to delete e-book.');
      return res.status(mapped.status).json({ ok: false, error: mapped.error });
    }
  });

  // =========================================================================
  // 8. ADMIN: Authorized PDF Stream Preview (HTTP Range supported)
  // =========================================================================
  router.get('/admin/ebooks/:ebookId/pdf', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }

      const ebookId = String(req.params.ebookId || '').trim();
      if (!isSafeDocId(ebookId)) {
        return res.status(400).json({ ok: false, error: 'Invalid ebookId.' });
      }

      let pdfDriveFileId = getCachedPrivatePdfId(ebookId, EBOOK_META_TTL_MS) || '';
      if (!pdfDriveFileId) {
        try {
          const privRes = await mcqFsGetDoc(
            `${EBOOK_PRIVATE_SOURCES_COLLECTION}/${ebookId}`,
            authRes.context.idToken
          );
          if (!privRes.exists) {
            return res.status(404).json({ ok: false, error: 'PDF source record not found.' });
          }
          const priv = privRes.data as Partial<EbookPrivateSource>;
          pdfDriveFileId = String(priv.pdfDriveFileId || '').trim();
          if (isValidEbookDriveFileId(pdfDriveFileId)) {
            setCachedPrivatePdfId(ebookId, pdfDriveFileId);
          }
        } catch (readErr) {
          const staleId = getCachedPrivatePdfId(ebookId, EBOOK_META_TTL_MS, true);
          if (staleId) {
            pdfDriveFileId = staleId;
          } else {
            throw readErr;
          }
        }
      }
      if (!pdfDriveFileId || !isValidEbookDriveFileId(pdfDriveFileId)) {
        return res.status(400).json({ ok: false, error: 'Stored PDF reference is invalid.' });
      }

      const streamed = await streamDrivePdfToResponse({
        fileId: pdfDriveFileId,
        rangeHeader: req.header('range') || undefined,
        res,
      });

      if (!streamed.ok && !res.headersSent) {
        const failed = streamed as { ok: false; status: number; error: string; errorCode: string };
        return res.status(failed.status).json({
          ok: false,
          error: failed.error,
          errorCode: failed.errorCode,
        });
      }
    } catch (err: any) {
      if (!res.headersSent) {
        const mapped = formatRouteFirestoreError(err, 'Failed to stream PDF.');
        return res.status(mapped.status).json({ ok: false, error: mapped.error });
      }
    }
  });

  // =========================================================================
  // 9. ADMIN: Thumbnail Proxy (handles private Drive cover images safely)
  // =========================================================================
  router.get('/admin/ebooks/:ebookId/thumbnail', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      if (!isAdmin(authRes.context)) {
        return res.status(403).json({ ok: false, error: 'Admin privileges required.' });
      }
      const ebookId = String(req.params.ebookId || '').trim();
      if (!isSafeDocId(ebookId)) {
        return res.status(400).json({ ok: false, error: 'Invalid ebookId.' });
      }
      let book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS);
      if (!book) {
        try {
          const pubRes = await mcqFsGetDoc(`${EBOOKS_COLLECTION}/${ebookId}`, authRes.context.idToken);
          if (!pubRes.exists) {
            return res.status(404).json({ ok: false, error: 'E-book not found.' });
          }
          book = sanitizePublicEbook(pubRes.data, ebookId);
          setCachedPublicBook(book);
        } catch (readErr) {
          book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS, true);
          if (!book) throw readErr;
        }
      }
      const fileId = String(book.thumbnailDriveFileId || '').trim();
      const streamed = await streamDriveThumbnailToResponse({
        fileId,
        res,
        width: Number(req.query.w) || 800,
      });
      if (!streamed.ok && !res.headersSent) {
        const failed = streamed as { ok: false; status: number; error: string };
        return res.status(failed.status).json({ ok: false, error: failed.error });
      }
    } catch (err: any) {
      if (!res.headersSent) {
        return res.status(500).json({ ok: false, error: err?.message || 'Thumbnail proxy failed.' });
      }
    }
  });

  // =========================================================================
  // 9B. PUBLIC: Cached Published E-Book Catalog (0 Firestore reads on cache hit)
  // Returns strictly sanitized published books; never exposes paid pdfDriveFileId or drafts.
  // =========================================================================
  router.get('/ebooks/catalog', async (_req: Request, res: Response) => {
    try {
      const fresh = getCachedCatalog(EBOOK_CATALOG_TTL_MS, false);
      if (fresh) {
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
        return res.json({ ok: true, ebooks: fresh, cached: true });
      }

      if (isRouterQuotaCooldownActive()) {
        const stale = getCachedCatalog(EBOOK_CATALOG_TTL_MS, true);
        if (stale) {
          res.setHeader('Cache-Control', 'public, max-age=60');
          return res.json({ ok: true, ebooks: stale, cached: true, stale: true });
        }
        const mapped = formatRouteFirestoreError(buildQuotaCooldownError(), 'Failed to load published e-book catalog.');
        return res.status(mapped.status).json({ ok: false, error: mapped.error });
      }

      try {
        if (!inflightCatalogPromise) {
          inflightCatalogPromise = fetchPublishedCatalogFromFirestore()
            .then((books) => {
              // Replace stale published entries without touching drafts or privateSources,
              // then read back so legacy free books pick up their cached pdfDriveFileId.
              setCachedCatalog(books, { replaceAll: true });
              return getCachedCatalog(EBOOK_CATALOG_TTL_MS, true) || books;
            })
            .finally(() => {
              inflightCatalogPromise = null;
            });
        }
        const books = await inflightCatalogPromise;
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
        return res.json({ ok: true, ebooks: books, cached: false });
      } catch (readErr) {
        if (isQuotaExceededError(readErr)) {
          markRouterQuotaExhausted();
        }
        const stale = getCachedCatalog(EBOOK_CATALOG_TTL_MS, true);
        if (stale) {
          res.setHeader('Cache-Control', 'public, max-age=60');
          return res.json({ ok: true, ebooks: stale, cached: true, stale: true });
        }
        throw readErr;
      }
    } catch (err: any) {
      const mapped = formatRouteFirestoreError(err, 'Failed to load published e-book catalog.');
      return res.status(mapped.status).json({ ok: false, error: mapped.error });
    }
  });

  // =========================================================================
  // 9C-0. FIREBASE-FREE SEALED-GRANT GOOGLE DRIVE PDF RELAY (paid & preview)
  // Registered strictly BEFORE `/ebooks/drive-pdf/:fileId` so `grant` is never
  // matched as a file ID. Verifies the AES-256-GCM grant purely in Node.js
  // memory (ZERO Firebase Auth or Firestore calls) and streams directly from
  // Google Drive (trimming preview pages when `prev > 0`).
  // =========================================================================
  router.get('/ebooks/drive-pdf/grant', async (req: Request, res: Response) => {
    try {
      const verified = verifyEbookStreamGrant(req.query.t, grantOptions);
      if (!verified.ok) {
        return res.status(401).json({
          ok: false,
          error: 'Document download session expired. Please retry.',
          grantExpired: true,
        });
      }

      const { fid, bid, uid, prev } = verified.payload;
      if (prev === 0 && uid !== 'public' && getCachedEntitlement(uid, bid) === false) {
        return res.status(403).json({
          ok: false,
          error: 'Authorized access is required for this document.',
        });
      }

      const wantsDownload = req.query.download === '1' || req.query.download === 'true';
      if (wantsDownload && prev > 0) {
        return res.status(403).json({
          ok: false,
          error: 'Download is not available in preview mode.',
        });
      }
      const rawName = typeof req.query.filename === 'string' ? req.query.filename.trim() : '';

      const streamed = await streamPdf({
        fileId: fid,
        rangeHeader: wantsDownload ? undefined : req.header('range') || undefined,
        res,
        previewPagesLimit: prev > 0 ? prev : null,
        ...(wantsDownload ? { downloadFilename: rawName || 'Nexora-Ebook.pdf' } : {}),
      });

      if (!streamed.ok && !res.headersSent) {
        const failed = streamed as { ok: false; status: number; error: string; errorCode: string };
        return res.status(failed.status).json({
          ok: false,
          error: 'Unable to load document stream.',
          errorCode: failed.errorCode,
        });
      }
    } catch {
      if (!res.headersSent) {
        return res.status(502).json({ ok: false, error: 'Unable to load document stream.' });
      }
    }
  });

  // =========================================================================
  // 9C. PUBLIC: Firebase-Free Direct Google Drive PDF Relay (for free books)
  // Zero Firebase Auth or Firestore calls — strictly validates Drive file ID
  // and rejects cached paid-only book IDs.
  // =========================================================================
  router.get('/ebooks/drive-pdf/:fileId', async (req: Request, res: Response) => {
    try {
      const fileId = String(req.params.fileId || '').trim();
      if (!isValidEbookDriveFileId(fileId)) {
        return res.status(400).json({ ok: false, error: 'Invalid document reference.' });
      }
      if (isCachedPaidOnlyPdfId(fileId)) {
        return res.status(403).json({ ok: false, error: 'Authorized access is required for this document.' });
      }

      const wantsDownload = req.query.download === '1' || req.query.download === 'true';
      const rawName = typeof req.query.filename === 'string' ? req.query.filename.trim() : '';

      const streamed = await streamPdf({
        fileId,
        rangeHeader: wantsDownload ? undefined : req.header('range') || undefined,
        res,
        ...(wantsDownload ? { downloadFilename: rawName || 'Nexora-Ebook.pdf' } : {}),
      });

      if (!streamed.ok && !res.headersSent) {
        const failed = streamed as { ok: false; status: number; error: string; errorCode: string };
        return res.status(failed.status).json({
          ok: false,
          error: 'Unable to load document stream.',
          errorCode: failed.errorCode,
        });
      }
    } catch {
      if (!res.headersSent) {
        return res.status(502).json({ ok: false, error: 'Unable to load document stream.' });
      }
    }
  });

  type AuthorizedEbookLookup =
    | {
        ok: true;
        book: Ebook;
        callerUid: string;
        hasFullEntitlement: boolean;
        previewPagesLimit: number | null;
        pdfDriveFileId: string;
      }
    | {
        ok: false;
        status: number;
        body: Record<string, unknown>;
      };

  const authorizeAndLocateEbook = async (
    req: Request,
    ebookId: string,
    options: { wantPreview: boolean; allowAnonymousFree: boolean }
  ): Promise<AuthorizedEbookLookup> => {
    const { wantPreview, allowAnonymousFree } = options;
    let callerUid = '';
    let callerToken = '';
    let resolvedAdmin: boolean | null = null;
    const rawBearer = extractBearerToken(req);

    if (deps.resolveCaller) {
      const authRes = await resolveCaller(req);
      if (authRes.ok) {
        callerUid = authRes.context.uid;
        callerToken = authRes.context.idToken;
        resolvedAdmin = isAdmin(authRes.context);
      } else if (!allowAnonymousFree || rawBearer) {
        const err = authRes as { ok: false; status: 401; error: string };
        return { ok: false, status: err.status, body: { ok: false, error: err.error } };
      } else {
        resolvedAdmin = false;
      }
    } else {
      callerToken = rawBearer;
      if (!callerToken) {
        if (!allowAnonymousFree) {
          return {
            ok: false,
            status: 401,
            body: {
              ok: false,
              error: 'Authentication required. Missing Firebase Bearer token.',
            },
          };
        }
        resolvedAdmin = false;
      } else {
        try {
          const decoded = await defaultVerifyFirebaseIdToken(callerToken);
          callerUid = String(decoded.uid || '').trim();
          if (!callerUid) {
            return { ok: false, status: 401, body: { ok: false, error: 'Invalid Firebase user identity.' } };
          }
          const email = String(decoded.email || '').toLowerCase().trim();
          const emailVerified = Boolean(
            decoded.email_verified || decoded.firebase?.sign_in_provider === 'google.com'
          );
          if (emailVerified && (email === SOLE_SUPER_ADMIN_EMAIL || BOOTSTRAP_ADMIN_EMAILS.has(email))) {
            resolvedAdmin = true;
          }
        } catch {
          return {
            ok: false,
            status: 401,
            body: {
              ok: false,
              error: 'Invalid or expired Firebase authentication token.',
            },
          };
        }
      }
    }

    const isAnonymous = !callerUid;

    // Lazy Firestore admin lookup — skipped completely for anonymous callers and normal students reading free/owned/preview books
    const checkCallerIsAdmin = async (): Promise<boolean> => {
      if (isAnonymous) return false;
      if (resolvedAdmin !== null) return resolvedAdmin;
      const authRes = await resolveCaller(req);
      resolvedAdmin = authRes.ok && isAdmin(authRes.context);
      return resolvedAdmin;
    };

    // 1. Load public book metadata (cache-first, stale fallback on Firestore/quota error)
    let book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS);
    if (!book) {
      if (isRouterQuotaCooldownActive()) {
        book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS, true);
        if (!book) throw buildQuotaCooldownError();
      } else {
        try {
          const pubRes = await mcqFsGetDoc(`${EBOOKS_COLLECTION}/${ebookId}`, callerToken || undefined);
          if (!pubRes.exists) {
            return { ok: false, status: 404, body: { ok: false, error: 'E-book not found.' } };
          }
          book = sanitizePublicEbook(pubRes.data, ebookId);
          setCachedPublicBook(book);
        } catch (readErr) {
          if (isQuotaExceededError(readErr)) {
            markRouterQuotaExhausted();
          }
          book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS, true);
          if (!book) throw readErr;
        }
      }
    }

    // Students and anonymous callers may only access published books
    if (book.status !== 'published') {
      if (isAnonymous) {
        return { ok: false, status: 401, body: { ok: false, error: 'Authentication required.' } };
      }
      if (!(await checkCallerIsAdmin())) {
        return { ok: false, status: 403, body: { ok: false, error: 'This e-book is not currently published.' } };
      }
    }

    if (isAnonymous && book.accessType !== 'free') {
      return {
        ok: false,
        status: 401,
        body: { ok: false, error: 'Please sign in to read or preview this e-book.' },
      };
    }

    const previewAllowed = Boolean(book.previewEnabled && book.previewPages > 0);

    // 2. Check authoritative entitlement (Admin always authorized; Free books allowed; Paid requires confirmed userBook)
    let hasFullEntitlement = resolvedAdmin === true || book.accessType === 'free';
    let entitlementQuotaBlocked = false;

    if (!hasFullEntitlement) {
      const cachedAllowed = getCachedEntitlement(callerUid, ebookId, EBOOK_ENTITLEMENT_TTL_MS);
      if (cachedAllowed === true) {
        hasFullEntitlement = true;
      } else if (cachedAllowed === null && !(wantPreview && previewAllowed)) {
        if (isRouterQuotaCooldownActive()) {
          const staleAllowed = getCachedEntitlement(callerUid, ebookId, EBOOK_ENTITLEMENT_TTL_MS, true);
          if (staleAllowed === true) {
            hasFullEntitlement = true;
          } else {
            entitlementQuotaBlocked = true;
          }
        } else {
          const userBookId = buildUserBookId(callerUid, ebookId);
          try {
            const ubRes = await mcqFsGetDoc(`${USER_BOOKS_COLLECTION}/${userBookId}`, callerToken);
            let allowed = false;
            if (ubRes.exists) {
              const ub = ubRes.data as Partial<UserBook>;
              const confirmedPaid =
                ub.paymentStatus === 'paid' ||
                ub.accessSource === 'admin_granted' ||
                (book.accessType === 'free' && ub.paymentStatus === 'free');
              if (isUserBookActive(ub) && confirmedPaid && ub.userId === callerUid && ub.ebookId === ebookId) {
                allowed = true;
              }
            }
            if (allowed) {
              setCachedEntitlement(callerUid, ebookId, true);
            }
            hasFullEntitlement = allowed;
          } catch (ubErr) {
            if (isQuotaExceededError(ubErr)) {
              markRouterQuotaExhausted();
              const staleAllowed = getCachedEntitlement(callerUid, ebookId, EBOOK_ENTITLEMENT_TTL_MS, true);
              if (staleAllowed === true) {
                hasFullEntitlement = true;
              } else {
                entitlementQuotaBlocked = true;
              }
            }
            // Non-quota lookup error fails closed below (after optional admin check)
          }
        }
      }
    }

    let previewPagesLimit: number | null = null;
    if (!hasFullEntitlement) {
      if (wantPreview && previewAllowed) {
        previewPagesLimit = book.previewPages;
      } else if (await checkCallerIsAdmin()) {
        hasFullEntitlement = true;
      } else if (entitlementQuotaBlocked) {
        return {
          ok: false,
          status: 429,
          body: {
            ok: false,
            error:
              'Firestore quota is currently exhausted so we could not verify a new paid book purchase right now. Previously opened books remain readable.',
          },
        };
      } else {
        return {
          ok: false,
          status: 403,
          body: {
            ok: false,
            error: 'Purchase required to access this e-book.',
            previewAvailable: previewAllowed,
            previewPages: previewAllowed ? book.previewPages : 0,
          },
        };
      }
    }

    // 3. Read PDF source ID (public free fields or server cache-first, then existing server credentials ONLY)
    const freeBookUrlFileId =
      book.accessType === 'free' && !isValidEbookDriveFileId(book.pdfDriveFileId) && book.pdfSourceUrl
        ? parseEbookDriveLink(book.pdfSourceUrl).fileId || ''
        : '';

    let pdfDriveFileId =
      getCachedPrivatePdfId(ebookId, EBOOK_META_TTL_MS) ||
      (book.accessType === 'free' && isValidEbookDriveFileId(book.pdfDriveFileId)
        ? book.pdfDriveFileId
        : freeBookUrlFileId);

    if (pdfDriveFileId && isValidEbookDriveFileId(pdfDriveFileId)) {
      // Warm privateSourcesMap if extracted from free book fields so subsequent lookups never read Firestore
      setCachedPrivatePdfId(ebookId, pdfDriveFileId);
    }

    let privQuotaBlocked = false;
    if (!pdfDriveFileId) {
      const stalePrivateId = getCachedPrivatePdfId(ebookId, EBOOK_META_TTL_MS, true) || '';
      if (isRouterQuotaCooldownActive()) {
        if (stalePrivateId) {
          pdfDriveFileId = stalePrivateId;
        } else {
          privQuotaBlocked = true;
        }
      } else {
        const adminDb = getAdminFirestorePrepared();
        if (adminDb) {
          try {
            const privSnap = await adminDb.collection(EBOOK_PRIVATE_SOURCES_COLLECTION).doc(ebookId).get();
            if (privSnap.exists) {
              const found = String(privSnap.data()?.pdfDriveFileId || '').trim();
              const parsedFromUrl =
                !isValidEbookDriveFileId(found) && privSnap.data()?.pdfSourceUrl
                  ? parseEbookDriveLink(String(privSnap.data()?.pdfSourceUrl || '')).fileId || ''
                  : '';
              const candidate = isValidEbookDriveFileId(found) ? found : parsedFromUrl;
              if (isValidEbookDriveFileId(candidate)) {
                pdfDriveFileId = candidate;
                setCachedPrivatePdfId(ebookId, candidate);
              }
            }
          } catch (privErr) {
            if (isQuotaExceededError(privErr)) {
              markRouterQuotaExhausted();
              privQuotaBlocked = true;
            }
          }
        }
        if (!pdfDriveFileId && !privQuotaBlocked && !isAnonymous && (await checkCallerIsAdmin())) {
          try {
            const privRes = await mcqFsGetDoc(
              `${EBOOK_PRIVATE_SOURCES_COLLECTION}/${ebookId}`,
              callerToken
            );
            if (privRes.exists) {
              const found = String((privRes.data as Record<string, any>).pdfDriveFileId || '').trim();
              const parsedFromUrl =
                !isValidEbookDriveFileId(found) && privRes.data?.pdfSourceUrl
                  ? parseEbookDriveLink(String(privRes.data.pdfSourceUrl)).fileId || ''
                  : '';
              const candidate = isValidEbookDriveFileId(found) ? found : parsedFromUrl;
              if (isValidEbookDriveFileId(candidate)) {
                pdfDriveFileId = candidate;
                setCachedPrivatePdfId(ebookId, candidate);
              }
            }
          } catch (privRestErr) {
            if (isQuotaExceededError(privRestErr)) {
              markRouterQuotaExhausted();
              privQuotaBlocked = true;
            }
          }
        }
        if (!pdfDriveFileId && stalePrivateId) {
          pdfDriveFileId = stalePrivateId;
        }
      }
    }

    if (!isValidEbookDriveFileId(pdfDriveFileId)) {
      if (privQuotaBlocked) {
        const mapped = formatRouteFirestoreError(buildQuotaCooldownError(), 'Firestore quota exceeded.');
        return {
          ok: false,
          status: 429,
          body: {
            ok: false,
            error: mapped.error,
          },
        };
      }
      if (isAnonymous) {
        return {
          ok: false,
          status: 401,
          body: { ok: false, error: 'Please sign in to access this e-book.' },
        };
      }
      return {
        ok: false,
        status: 503,
        body: {
          ok: false,
          error:
            'Could not retrieve the stored PDF reference right now. Ask an Admin to open E-Book Management once to refresh the server cache.',
          configurationRequired: true,
        },
      };
    }

    return {
      ok: true,
      book,
      callerUid,
      hasFullEntitlement,
      previewPagesLimit,
      pdfDriveFileId,
    };
  };

  // =========================================================================
  // 9D. PHASE A: Single Initial Book Metadata & PDF Source Resolution
  // Authorizes once (cache-first) and returns the Firebase-free Drive relay
  // path (direct for free books; short-lived AES-256-GCM grant for paid books
  // and previews). Never exposes Drive file IDs for previews or non-entitled users.
  // =========================================================================
  router.get('/ebooks/:ebookId/source', async (req: Request, res: Response) => {
    try {
      const ebookId = String(req.params.ebookId || '').trim();
      if (!isSafeDocId(ebookId)) {
        return res.status(400).json({ ok: false, error: 'Invalid ebookId.' });
      }
      const wantPreview = req.query.preview === '1' || req.query.preview === 'true';
      const lookup = await authorizeAndLocateEbook(req, ebookId, {
        wantPreview,
        allowAnonymousFree: true,
      });
      if (!lookup.ok) {
        const failed = lookup as { ok: false; status: number; body: Record<string, unknown> };
        return res.status(failed.status).json(failed.body);
      }

      const { book, callerUid, hasFullEntitlement, previewPagesLimit, pdfDriveFileId } = lookup;
      const isFullFree = book.accessType === 'free' && previewPagesLimit === null;

      let relayPath: string;
      let expiresAtMs: number | null = null;
      if (isFullFree) {
        relayPath = `/api/ebooks/drive-pdf/${encodeURIComponent(pdfDriveFileId)}`;
        res.setHeader('Cache-Control', 'public, max-age=60');
      } else {
        const grant = createEbookStreamGrant(
          {
            fileId: pdfDriveFileId,
            ebookId: book.id,
            uid: callerUid || 'public',
            previewPages: previewPagesLimit,
          },
          grantOptions
        );
        relayPath = `/api/ebooks/drive-pdf/grant?t=${encodeURIComponent(grant.token)}`;
        expiresAtMs = grant.expiresAtMs;
        res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
      }

      const publicBook = sanitizePublicEbook(book, book.id);
      const exposeDirectRef = hasFullEntitlement && previewPagesLimit === null;
      return res.json({
        ok: true,
        book: isFullFree ? { ...publicBook, pdfDriveFileId } : publicBook,
        access: {
          isOwned: hasFullEntitlement && book.accessType === 'paid',
          isFree: book.accessType === 'free',
          previewMode: previewPagesLimit !== null,
          previewPages: previewPagesLimit || 0,
        },
        source: {
          version: publicBook.updatedAt,
          relayPath,
          expiresAtMs,
          ...(exposeDirectRef
            ? {
                pdfDriveFileId,
                drivePdfUrl: buildEbookDrivePdfDownloadUrl(pdfDriveFileId),
              }
            : {}),
        },
      });
    } catch (err: any) {
      const mapped = formatRouteFirestoreError(err, 'Failed to resolve e-book source.');
      return res.status(mapped.status).json({ ok: false, error: mapped.error });
    }
  });

  // =========================================================================
  // 9E. STORE PRE-SYNC: Batch Sealed-Grant Sync for Verified Owned Books
  // Called strictly outside the Reader (from E-Book Store / My E-Books) so
  // owned paid books already have local sealed Drive grants before reading.
  // Uses server caches first, respects quota cooldown, and never leaks
  // private Drive references for unowned books.
  // =========================================================================
  router.post('/ebooks/owned-sources', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      const caller = authRes.context;
      const callerIsAdmin = isAdmin(caller);
      const rawIds: unknown[] = Array.isArray(req.body?.ebookIds) ? req.body.ebookIds : [];
      const ebookIds = Array.from(
        new Set(
          rawIds
            .map((x) => (typeof x === 'string' ? x.trim() : ''))
            .filter((id) => isSafeDocId(id))
        )
      ).slice(0, 30);

      if (ebookIds.length === 0) {
        return res.json({ ok: true, sources: {}, quotaExhausted: isRouterQuotaCooldownActive() });
      }

      const sources: Record<
        string,
        {
          ebookId: string;
          title: string;
          updatedAt: string;
          totalPages: number;
          accessType: 'free' | 'paid';
          cacheUserId: string;
          pdfDriveFileId: string;
          drivePdfUrl: string;
          relayPath: string;
          expiresAtMs: number | null;
        }
      > = {};
      let quotaExhausted = isRouterQuotaCooldownActive();

      for (const ebookId of ebookIds) {
        let book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS);
        if (!book) {
          if (isRouterQuotaCooldownActive()) {
            book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS, true);
            if (!book) {
              quotaExhausted = true;
              continue;
            }
          } else {
            try {
              const pubRes = await mcqFsGetDoc(`${EBOOKS_COLLECTION}/${ebookId}`, caller.idToken);
              if (!pubRes.exists) continue;
              book = sanitizePublicEbook(pubRes.data, ebookId);
              setCachedPublicBook(book);
            } catch (err) {
              if (isQuotaExceededError(err)) {
                markRouterQuotaExhausted();
                quotaExhausted = true;
              }
              book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS, true);
              if (!book) continue;
            }
          }
        }

        if (book.status !== 'published' && !callerIsAdmin) continue;

        let entitled = callerIsAdmin || book.accessType === 'free';
        if (!entitled) {
          const cachedAllowed = getCachedEntitlement(caller.uid, ebookId, EBOOK_ENTITLEMENT_TTL_MS);
          if (cachedAllowed === true) {
            entitled = true;
          } else if (cachedAllowed === null) {
            if (isRouterQuotaCooldownActive()) {
              entitled = getCachedEntitlement(caller.uid, ebookId, EBOOK_ENTITLEMENT_TTL_MS, true) === true;
              if (!entitled) quotaExhausted = true;
            } else {
              const userBookId = buildUserBookId(caller.uid, ebookId);
              try {
                const ubRes = await mcqFsGetDoc(`${USER_BOOKS_COLLECTION}/${userBookId}`, caller.idToken);
                if (ubRes.exists) {
                  const ub = ubRes.data as Partial<UserBook>;
                  const confirmedPaid =
                    ub.paymentStatus === 'paid' ||
                    ub.accessSource === 'admin_granted' ||
                    (book.accessType === 'free' && ub.paymentStatus === 'free');
                  if (isUserBookActive(ub) && confirmedPaid && ub.userId === caller.uid && ub.ebookId === ebookId) {
                    entitled = true;
                    setCachedEntitlement(caller.uid, ebookId, true);
                  }
                }
              } catch (ubErr) {
                if (isQuotaExceededError(ubErr)) {
                  markRouterQuotaExhausted();
                  quotaExhausted = true;
                }
                entitled = getCachedEntitlement(caller.uid, ebookId, EBOOK_ENTITLEMENT_TTL_MS, true) === true;
              }
            }
          }
        }

        if (!entitled) continue;

        let pdfDriveFileId =
          getCachedPrivatePdfId(ebookId, EBOOK_META_TTL_MS) ||
          (book.accessType === 'free' && isValidEbookDriveFileId(book.pdfDriveFileId)
            ? book.pdfDriveFileId
            : '');

        if (!pdfDriveFileId) {
          const staleId = getCachedPrivatePdfId(ebookId, EBOOK_META_TTL_MS, true) || '';
          if (!isRouterQuotaCooldownActive()) {
            const adminDb = getAdminFirestorePrepared();
            if (adminDb) {
              try {
                const privSnap = await adminDb.collection(EBOOK_PRIVATE_SOURCES_COLLECTION).doc(ebookId).get();
                if (privSnap.exists) {
                  const found = String(privSnap.data()?.pdfDriveFileId || '').trim();
                  const parsed =
                    !isValidEbookDriveFileId(found) && privSnap.data()?.pdfSourceUrl
                      ? parseEbookDriveLink(String(privSnap.data()?.pdfSourceUrl || '')).fileId || ''
                      : '';
                  const candidate = isValidEbookDriveFileId(found) ? found : parsed;
                  if (isValidEbookDriveFileId(candidate)) {
                    pdfDriveFileId = candidate;
                    setCachedPrivatePdfId(ebookId, candidate);
                  }
                }
              } catch (privErr) {
                if (isQuotaExceededError(privErr)) {
                  markRouterQuotaExhausted();
                  quotaExhausted = true;
                }
              }
            }
          } else {
            quotaExhausted = true;
          }
          if (!pdfDriveFileId && staleId) {
            pdfDriveFileId = staleId;
          }
        }

        if (!isValidEbookDriveFileId(pdfDriveFileId)) continue;

        if (book.accessType === 'free') {
          sources[ebookId] = {
            ebookId,
            title: book.title,
            updatedAt: book.updatedAt,
            totalPages: book.totalPages,
            accessType: 'free',
            cacheUserId: 'public',
            pdfDriveFileId,
            drivePdfUrl: buildEbookDrivePdfDownloadUrl(pdfDriveFileId),
            relayPath: `/api/ebooks/drive-pdf/${encodeURIComponent(pdfDriveFileId)}`,
            expiresAtMs: null,
          };
        } else {
          const grant = createEbookStreamGrant(
            {
              fileId: pdfDriveFileId,
              ebookId,
              uid: caller.uid,
              previewPages: null,
            },
            grantOptions
          );
          sources[ebookId] = {
            ebookId,
            title: book.title,
            updatedAt: book.updatedAt,
            totalPages: book.totalPages,
            accessType: 'paid',
            cacheUserId: caller.uid,
            pdfDriveFileId,
            drivePdfUrl: buildEbookDrivePdfDownloadUrl(pdfDriveFileId),
            relayPath: `/api/ebooks/drive-pdf/grant?t=${encodeURIComponent(grant.token)}`,
            expiresAtMs: grant.expiresAtMs,
          };
        }
      }

      if (quotaExhausted && Object.keys(sources).length === 0) {
        const mapped = formatRouteFirestoreError(buildQuotaCooldownError(), 'Firestore quota exceeded.');
        return res.status(429).json({ ok: false, error: mapped.error, sources: {} });
      }

      res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
      return res.json({ ok: true, sources, quotaExhausted });
    } catch (err: any) {
      const mapped = formatRouteFirestoreError(err, 'Failed to sync owned e-book sources.');
      return res.status(mapped.status).json({ ok: false, error: mapped.error });
    }
  });

  // =========================================================================
  // 10. STUDENT / AUTHENTICATED: Secure PDF Streaming Endpoint (legacy/compat)
  // Verifies Firebase ID token cryptographically (0 Firestore reads), checks
  // publication status, entitlement & confirmed payment using cache-first
  // server metadata. Never exposes Drive URLs/tokens to non-entitled users.
  // =========================================================================
  router.get('/ebooks/:ebookId/stream', async (req: Request, res: Response) => {
    try {
      const ebookId = String(req.params.ebookId || '').trim();
      if (!isSafeDocId(ebookId)) {
        return res.status(400).json({ ok: false, error: 'Invalid ebookId.' });
      }
      const wantPreview = req.query.preview === '1' || req.query.preview === 'true';
      const lookup = await authorizeAndLocateEbook(req, ebookId, {
        wantPreview,
        allowAnonymousFree: false,
      });
      if (!lookup.ok) {
        const failed = lookup as { ok: false; status: number; body: Record<string, unknown> };
        return res.status(failed.status).json(failed.body);
      }

      const { hasFullEntitlement, previewPagesLimit, pdfDriveFileId } = lookup;
      const streamed = await streamPdf({
        fileId: pdfDriveFileId,
        rangeHeader: req.header('range') || undefined,
        res,
        previewPagesLimit,
      });

      if (!streamed.ok && !res.headersSent) {
        const failed = streamed as { ok: false; status: number; error: string; errorCode: string };
        return res.status(failed.status).json({
          ok: false,
          error: failed.error,
          errorCode: failed.errorCode,
          // Allow seamless in-reader embed fallback strictly for fully entitled full-book readers
          ...(hasFullEntitlement && previewPagesLimit === null && isValidEbookDriveFileId(pdfDriveFileId)
            ? { embedFallbackFileId: pdfDriveFileId }
            : {}),
        });
      }
    } catch (err: any) {
      if (!res.headersSent) {
        const mapped = formatRouteFirestoreError(err, 'Secure PDF streaming failed.');
        return res.status(mapped.status).json({ ok: false, error: mapped.error });
      }
    }
  });

  // =========================================================================
  // 11. PUBLIC / PUBLISHED: Safe Thumbnail Proxy
  // =========================================================================
  router.get('/ebooks/:ebookId/thumbnail', async (req: Request, res: Response) => {
    try {
      const ebookId = String(req.params.ebookId || '').trim();
      if (!isSafeDocId(ebookId)) {
        return res.status(400).json({ ok: false, error: 'Invalid ebookId.' });
      }
      const idToken = extractBearerToken(req) || undefined;
      let book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS);
      if (!book) {
        if (isRouterQuotaCooldownActive()) {
          book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS, true);
          if (!book) {
            const mapped = formatRouteFirestoreError(buildQuotaCooldownError(), 'Thumbnail unavailable.');
            return res.status(mapped.status).json({ ok: false, error: mapped.error });
          }
        } else {
          try {
            const pubRes = await mcqFsGetDoc(`${EBOOKS_COLLECTION}/${ebookId}`, idToken);
            if (!pubRes.exists) {
              return res.status(404).json({ ok: false, error: 'E-book not found.' });
            }
            book = sanitizePublicEbook(pubRes.data, ebookId);
            setCachedPublicBook(book);
          } catch (readErr) {
            if (isQuotaExceededError(readErr)) {
              markRouterQuotaExhausted();
            }
            book = getCachedPublicBook(ebookId, EBOOK_META_TTL_MS, true);
            if (!book) throw readErr;
          }
        }
      }
      if (book.status !== 'published') {
        return res.status(403).json({ ok: false, error: 'E-book thumbnail is not published.' });
      }
      const streamed = await streamDriveThumbnailToResponse({
        fileId: book.thumbnailDriveFileId,
        res,
        width: Number(req.query.w) || 600,
      });
      if (!streamed.ok && !res.headersSent) {
        const failed = streamed as { ok: false; status: number; error: string };
        return res.status(failed.status).json({ ok: false, error: failed.error });
      }
    } catch (err: any) {
      if (!res.headersSent) {
        return res.status(500).json({ ok: false, error: err?.message || 'Thumbnail unavailable.' });
      }
    }
  });

  // =========================================================================
  // 12. STUDENT: Authoritative Paid E-Book Purchase Request (reuses enrollmentRequests)
  // Looks up the authoritative price from Firestore ebooks/{ebookId}; never trusts client price.
  // Does NOT grant userBooks access — ownership is granted only after confirmed payment/admin approval.
  // =========================================================================
  router.post('/ebooks/:ebookId/purchase-request', async (req: Request, res: Response) => {
    try {
      const authRes = await resolveCaller(req);
      if (!authRes.ok) {
        const err = authRes as { ok: false; status: 401; error: string };
        return res.status(err.status).json({ ok: false, error: err.error });
      }
      const caller = authRes.context;
      const ebookId = String(req.params.ebookId || '').trim();
      if (!isSafeDocId(ebookId)) {
        return res.status(400).json({ ok: false, error: 'Invalid ebookId.' });
      }

      const pubRes = await mcqFsGetDoc(`${EBOOKS_COLLECTION}/${ebookId}`, caller.idToken);
      if (!pubRes.exists) {
        return res.status(404).json({ ok: false, error: 'E-book not found.' });
      }
      const book = sanitizePublicEbook(pubRes.data, ebookId);
      if (book.status !== 'published') {
        return res.status(403).json({ ok: false, error: 'This e-book is not available for purchase.' });
      }
      if (book.accessType !== 'paid' || book.price <= 0) {
        return res.status(400).json({
          ok: false,
          error: 'This e-book is free. Use the free claim action instead.',
        });
      }

      // Prevent duplicate purchases if student already has active ownership
      const userBookId = buildUserBookId(caller.uid, ebookId);
      const existingUb = await mcqFsGetDoc(`${USER_BOOKS_COLLECTION}/${userBookId}`, caller.idToken).catch(
        () => ({ exists: false, data: {} as Record<string, any> })
      );
      if (existingUb.exists && isUserBookActive(existingUb.data as Partial<UserBook>)) {
        return res.status(409).json({
          ok: false,
          alreadyOwned: true,
          error: 'You already own this e-book.',
        });
      }

      const authoritativePrice = Math.round(Number(book.price));
      const nowIso = new Date().toISOString();
      const randomPart = Math.random().toString(36).substring(2, 10);
      const requestId = `req_eb_${Date.now()}_${randomPart}`;

      const fallbackName = caller.email ? caller.email.split('@')[0] : 'Student';
      const studentName = String(req.body?.studentName || fallbackName || 'Student').trim().slice(0, 140);
      const studentAccountNumber = String(req.body?.studentAccountNumber || '').trim().slice(0, 40);

      const purchaseRequestDoc = {
        id: requestId,
        token: randomPart,
        studentUid: caller.uid,
        studentName,
        studentEmail: caller.email || '',
        studentAccountNumber,
        courseId: ebookId,
        courseTitle: `[E-Book] ${book.title}`,
        coursePrice: authoritativePrice,
        currency: book.currency || 'BDT',
        referralCode: null,
        referrerUid: null,
        referrerName: null,
        referrerAccountNumber: null,
        discountRate: 0,
        discountAmount: 0,
        finalPayableAmount: authoritativePrice,
        appliedCouponCode: null,
        status: 'pending',
        notes: 'ebook_purchase',
        createdAt: nowIso,
        updatedAt: nowIso,
        confirmedAt: null,
        confirmedBy: null,
        confirmedByName: null,
        rejectedAt: null,
        rejectedBy: null,
        rejectReason: null,
      };

      await mcqFsSetDoc(`enrollmentRequests/${requestId}`, purchaseRequestDoc, caller.idToken);

      const origin = String(req.header('origin') || '').trim();
      const confirmBase = origin && /^https?:\/\//i.test(origin) ? origin : 'https://nexora.edu.bd';
      const confirmLink = `${confirmBase}/?confirm_enrollment=${encodeURIComponent(requestId)}`;

      return res.status(201).json({
        ok: true,
        requestId,
        confirmLink,
        ebookId,
        ebookTitle: book.title,
        authoritativePrice,
        currency: book.currency || 'BDT',
        status: 'pending',
      });
    } catch (err: any) {
      return res.status(500).json({
        ok: false,
        error: err?.message || 'Failed to create purchase request.',
      });
    }
  });

  return router;
}
