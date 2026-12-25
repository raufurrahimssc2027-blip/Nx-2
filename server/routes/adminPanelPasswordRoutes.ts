import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { getAdminApp, getAdminFirestorePrepared } from '../firebaseAdmin';
import type { VerifiedAdminContext } from '../auth/adminAuthVerifier';

const SOLE_SUPER_ADMIN_EMAIL = 'raufurrahimssc2027@gmail.com';
const SECURITY_COLLECTION = 'settings';
const SECURITY_DOC_ID = 'adminPanelSecurity';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 60 * 1000;
const MIN_PASSWORD_LENGTH = 4;
const MAX_PASSWORD_LENGTH = 128;

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export interface AdminPanelSecurityRecord {
  version: number;
  algorithm: 'scrypt';
  salt: string;
  hash: string;
  isCustom: boolean;
  epoch: number;
  updatedAt: string;
  updatedBy: string;
}

export interface AdminPanelSecurityStore {
  read(idToken?: string): Promise<AdminPanelSecurityRecord | null>;
  write(record: AdminPanelSecurityRecord, idToken?: string): Promise<void>;
}

export type PanelAdminVerifier = (
  idToken: string
) => Promise<{ ok: true; admin: VerifiedAdminContext } | { ok: false; status: 401 | 403; error: string }>;

export interface AdminPanelPasswordRouterDeps {
  verifyToken?: PanelAdminVerifier;
  store?: AdminPanelSecurityStore;
  sessionSecret?: string;
}

interface UnlockTokenPayload {
  uid: string;
  epoch: number;
  jti: string;
  iat: number;
  exp: number;
}

interface FailureTrackerEntry {
  count: number;
  lockedUntil: number;
}

declare global {
  namespace Express {
    interface Request {
      verifiedAdminIdToken?: string;
    }
  }
}

const EPHEMERAL_INITIAL_PANEL_SECRET = crypto.randomBytes(16).toString('hex');

function getInitialPanelPassword(): string {
  const configured = (process.env.ADMIN_PANEL_DEFAULT_PASSWORD || '').trim();
  if (configured.length >= MIN_PASSWORD_LENGTH) {
    return configured;
  }
  return EPHEMERAL_INITIAL_PANEL_SECRET;
}

function getSigningSecret(overrideSecret?: string): string {
  if (overrideSecret && overrideSecret.trim().length > 0) {
    return overrideSecret.trim();
  }
  const envSecret =
    (process.env.ADMIN_PANEL_SESSION_SECRET || '').trim() ||
    (process.env.SERVER_WRITE_SECRET || '').trim();
  return envSecret || EPHEMERAL_FALLBACK_SECRET;
}

export function hashAdminPanelPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64);
  return {
    salt,
    hash: derived.toString('hex'),
  };
}

export function verifyAdminPanelPasswordHash(password: string, salt: string, expectedHashHex: string): boolean {
  if (!password || !salt || !expectedHashHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function createInitialSecurityRecord(): AdminPanelSecurityRecord {
  const { salt, hash } = hashAdminPanelPassword(getInitialPanelPassword());
  return {
    version: 1,
    algorithm: 'scrypt',
    salt,
    hash,
    isCustom: false,
    epoch: 1,
    updatedAt: new Date().toISOString(),
    updatedBy: 'system',
  };
}

function normalizeSecurityRecord(raw: unknown): AdminPanelSecurityRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const salt = typeof r.salt === 'string' ? r.salt.trim() : '';
  const hash = typeof r.hash === 'string' ? r.hash.trim() : '';
  if (!salt || !hash) return null;

  const epochNum = Number(r.epoch);
  return {
    version: Number.isFinite(Number(r.version)) ? Number(r.version) : 1,
    algorithm: 'scrypt',
    salt,
    hash,
    isCustom: Boolean(r.isCustom),
    epoch: Number.isFinite(epochNum) && epochNum >= 1 ? Math.floor(epochNum) : 1,
    updatedAt: typeof r.updatedAt === 'string' && r.updatedAt ? r.updatedAt : new Date().toISOString(),
    updatedBy: typeof r.updatedBy === 'string' && r.updatedBy ? r.updatedBy : 'system',
  };
}

function encodeBase64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64').toString('utf8');
}

function signUnlockToken(uid: string, epoch: number, secret: string): { token: string; expiresAt: number } {
  const now = Date.now();
  const expiresAt = now + TOKEN_TTL_MS;
  const payload: UnlockTokenPayload = {
    uid,
    epoch,
    jti: crypto.randomBytes(12).toString('hex'),
    iat: now,
    exp: expiresAt,
  };
  const payloadPart = encodeBase64Url(JSON.stringify(payload));
  const signature = encodeBase64Url(crypto.createHmac('sha256', secret).update(payloadPart).digest());
  return {
    token: `${payloadPart}.${signature}`,
    expiresAt,
  };
}

function parseAndVerifyUnlockToken(
  token: string,
  expectedUid: string,
  expectedEpoch: number,
  secret: string,
  revokedJtis: Set<string>
): UnlockTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadPart, signaturePart] = parts;
  if (!payloadPart || !signaturePart) return null;

  try {
    const expectedSig = encodeBase64Url(crypto.createHmac('sha256', secret).update(payloadPart).digest());
    const providedBuf = Buffer.from(signaturePart, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (providedBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

    const decoded = JSON.parse(decodeBase64Url(payloadPart)) as Partial<UnlockTokenPayload>;
    if (
      !decoded ||
      typeof decoded.uid !== 'string' ||
      typeof decoded.epoch !== 'number' ||
      typeof decoded.jti !== 'string' ||
      typeof decoded.exp !== 'number'
    ) {
      return null;
    }

    if (decoded.uid !== expectedUid) return null;
    if (decoded.epoch !== expectedEpoch) return null;
    if (decoded.exp <= Date.now()) return null;
    if (revokedJtis.has(decoded.jti)) return null;

    return decoded as UnlockTokenPayload;
  } catch {
    return null;
  }
}

function getDatabaseId(): string {
  const raw = (firebaseConfig.firestoreDatabaseId || '').trim();
  return raw || '(default)';
}

function buildFirestoreRestDocUrl(collectionPath: string, docId: string): string {
  const projectId = (firebaseConfig.projectId || '').trim();
  const dbId = encodeURIComponent(getDatabaseId());
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${dbId}/documents/${collectionPath}/${encodeURIComponent(docId)}`;
}

function decodeFirestoreRestFields(fields: Record<string, any> | undefined): Record<string, unknown> {
  if (!fields || typeof fields !== 'object') return {};
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(fields)) {
    if (!val || typeof val !== 'object') continue;
    if ('stringValue' in val) result[key] = val.stringValue;
    else if ('booleanValue' in val) result[key] = Boolean(val.booleanValue);
    else if ('integerValue' in val) result[key] = Number(val.integerValue);
    else if ('doubleValue' in val) result[key] = Number(val.doubleValue);
    else if ('nullValue' in val) result[key] = null;
  }
  return result;
}

function encodeFirestoreRestFields(record: AdminPanelSecurityRecord): Record<string, unknown> {
  return {
    version: { integerValue: String(record.version) },
    algorithm: { stringValue: record.algorithm },
    salt: { stringValue: record.salt },
    hash: { stringValue: record.hash },
    isCustom: { booleanValue: record.isCustom },
    epoch: { integerValue: String(record.epoch) },
    updatedAt: { stringValue: record.updatedAt },
    updatedBy: { stringValue: record.updatedBy },
  };
}

async function readFirestoreDocViaRest(
  collectionPath: string,
  docId: string,
  idToken: string
): Promise<{ exists: boolean; data: Record<string, unknown> | null }> {
  const url = buildFirestoreRestDocUrl(collectionPath, docId);
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (res.status === 404) {
    return { exists: false, data: null };
  }
  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw new Error(`Firestore REST read failed (${res.status}): ${bodyText.slice(0, 200)}`);
  }

  const json = (await res.json()) as { fields?: Record<string, any> };
  return { exists: true, data: decodeFirestoreRestFields(json.fields) };
}

async function writeFirestoreDocViaRest(
  collectionPath: string,
  docId: string,
  record: AdminPanelSecurityRecord,
  idToken: string
): Promise<void> {
  const url = buildFirestoreRestDocUrl(collectionPath, docId);
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      fields: encodeFirestoreRestFields(record),
    }),
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    throw new Error(`Firestore REST write failed (${res.status}): ${bodyText.slice(0, 200)}`);
  }
}

export function createDefaultSecurityStore(): AdminPanelSecurityStore {
  let memoryFallback: AdminPanelSecurityRecord | null = null;

  return {
    async read(idToken?: string): Promise<AdminPanelSecurityRecord | null> {
      const adminDb = getAdminFirestorePrepared();
      if (adminDb) {
        try {
          const snap = await adminDb.collection(SECURITY_COLLECTION).doc(SECURITY_DOC_ID).get();
          if (!snap.exists) return memoryFallback;
          const normalized = normalizeSecurityRecord(snap.data());
          if (normalized) {
            memoryFallback = normalized;
            return normalized;
          }
        } catch {
          // Admin SDK Firestore may lack IAM in local preview; try caller-authenticated Firestore REST API.
        }
      }

      if (idToken) {
        try {
          const restRes = await readFirestoreDocViaRest(SECURITY_COLLECTION, SECURITY_DOC_ID, idToken);
          if (!restRes.exists) return memoryFallback;
          const normalized = normalizeSecurityRecord(restRes.data);
          if (normalized) {
            memoryFallback = normalized;
            return normalized;
          }
        } catch (err) {
          console.warn('[AdminPanelSecurity] Firestore REST read notice:', err instanceof Error ? err.message : err);
        }
      }

      return memoryFallback;
    },

    async write(record: AdminPanelSecurityRecord, idToken?: string): Promise<void> {
      memoryFallback = record;

      const adminDb = getAdminFirestorePrepared();
      if (adminDb) {
        try {
          await adminDb.collection(SECURITY_COLLECTION).doc(SECURITY_DOC_ID).set(record, { merge: false });
          return;
        } catch {
          // Fall back to caller-authenticated Firestore REST API.
        }
      }

      if (idToken) {
        await writeFirestoreDocViaRest(SECURITY_COLLECTION, SECURITY_DOC_ID, record, idToken);
      }
    },
  };
}

export async function verifyPanelAdminIdToken(
  idToken: string
): Promise<{ ok: true; admin: VerifiedAdminContext } | { ok: false; status: 401 | 403; error: string }> {
  const adminApp = getAdminApp();
  if (!adminApp) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication service is unavailable.',
    };
  }

  try {
    const decoded = await getAuth(adminApp).verifyIdToken(idToken);
    const email = (decoded.email || '').toLowerCase().trim();
    const uid = (decoded.uid || '').trim();

    if (!uid) {
      return { ok: false, status: 401, error: 'Invalid authentication token.' };
    }

    if (email === SOLE_SUPER_ADMIN_EMAIL) {
      return {
        ok: true,
        admin: { uid, email, role: 'super_admin' },
      };
    }

    const isVerifiedEmail = Boolean(decoded.email_verified || decoded.firebase?.sign_in_provider === 'google.com');

    const adminDb = getAdminFirestorePrepared();
    if (adminDb) {
      try {
        const snap = await adminDb.collection('admins').doc(uid).get();
        if (snap.exists) {
          const data = snap.data() as Record<string, unknown> | undefined;
          if (
            data?.active === true &&
            data?.role === 'admin' &&
            String(data?.grantedBy || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL
          ) {
            return {
              ok: true,
              admin: { uid, email: email || String(data.email || ''), role: 'admin' },
            };
          }
        }
        if (isVerifiedEmail && email) {
          const inviteQuery = await adminDb.collection('admins').where('email', '==', email).get();
          const validInvite = inviteQuery.docs.find((d) => {
            const fd = d.data() as Record<string, unknown>;
            return (
              fd.active === true &&
              fd.role === 'admin' &&
              String(fd.grantedBy || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL
            );
          });
          if (validInvite) {
            return {
              ok: true,
              admin: { uid, email, role: 'admin' },
            };
          }
        }
        return { ok: false, status: 403, error: 'Admin privileges required.' };
      } catch {
        // Fall through to caller-authenticated Firestore REST lookup for delegated admins.
      }
    }

    try {
      const restSnap = await readFirestoreDocViaRest('admins', uid, idToken);
      if (restSnap.exists && restSnap.data) {
        const data = restSnap.data;
        if (
          data.active === true &&
          data.role === 'admin' &&
          String(data.grantedBy || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL
        ) {
          return {
            ok: true,
            admin: { uid, email: email || String(data.email || ''), role: 'admin' },
          };
        }
      }

      if (isVerifiedEmail && email) {
        const projectId = (firebaseConfig.projectId || '').trim();
        const dbId = encodeURIComponent(getDatabaseId());
        const runQueryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${dbId}/documents:runQuery`;
        const qRes = await fetch(runQueryUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'admins' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'email' },
                  op: 'EQUAL',
                  value: { stringValue: email },
                },
              },
              limit: 5,
            },
          }),
        });
        if (qRes.ok) {
          const rows = (await qRes.json()) as Array<{ document?: { fields?: Record<string, any> } }>;
          const matchedInvite = rows.find((row) => {
            const fields = decodeFirestoreRestFields(row.document?.fields);
            return (
              fields.active === true &&
              fields.role === 'admin' &&
              String(fields.grantedBy || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL
            );
          });
          if (matchedInvite) {
            return {
              ok: true,
              admin: { uid, email, role: 'admin' },
            };
          }
        }
      }
    } catch {
      // Ignore lookup errors and deny cleanly.
    }

    return { ok: false, status: 403, error: 'Admin privileges required.' };
  } catch {
    return { ok: false, status: 401, error: 'Invalid or expired authentication token.' };
  }
}

function extractBearerToken(req: Request): string {
  const raw = req.header('authorization') || req.header('Authorization') || '';
  if (!raw.toLowerCase().startsWith('bearer ')) return '';
  return raw.slice(7).trim();
}

function extractPanelUnlockToken(req: Request): string {
  const headerToken = (req.header('x-admin-panel-token') || req.header('X-Admin-Panel-Token') || '').trim();
  if (headerToken) return headerToken;
  if (req.body && typeof req.body === 'object' && typeof req.body.unlockToken === 'string') {
    return req.body.unlockToken.trim();
  }
  return '';
}

export function createAdminPanelPasswordRouter(deps: AdminPanelPasswordRouterDeps = {}): Router {
  const router = express.Router();
  const verifyToken = deps.verifyToken || verifyPanelAdminIdToken;
  const store = deps.store || createDefaultSecurityStore();
  const signingSecret = getSigningSecret(deps.sessionSecret);
  const failureMap = new Map<string, FailureTrackerEntry>();
  const revokedJtis = new Set<string>();

  const requireAdmin = async (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ ok: false, error: 'Authentication required.' });
    }
    const checked = await verifyToken(token);
    if (checked.ok === false) {
      return res.status(checked.status).json({ ok: false, error: checked.error });
    }
    req.verifiedAdmin = checked.admin;
    req.verifiedAdminIdToken = token;
    return next();
  };

  const ensureSecurityRecord = async (idToken?: string): Promise<AdminPanelSecurityRecord> => {
    const existing = await store.read(idToken);
    if (existing) return existing;

    const initialRecord = createInitialSecurityRecord();
    try {
      await store.write(initialRecord, idToken);
    } catch (err) {
      console.warn('[AdminPanelSecurity] Unable to persist initial record:', err instanceof Error ? err.message : err);
    }
    return initialRecord;
  };

  const checkRateLimit = (uid: string): { allowed: true } | { allowed: false; retryAfterSec: number } => {
    const entry = failureMap.get(uid);
    if (!entry) return { allowed: true };
    const now = Date.now();
    if (entry.lockedUntil > now) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)),
      };
    }
    if (entry.lockedUntil > 0 && entry.lockedUntil <= now) {
      failureMap.delete(uid);
    }
    return { allowed: true };
  };

  const recordFailure = (uid: string): boolean => {
    const prev = failureMap.get(uid) || { count: 0, lockedUntil: 0 };
    const nextCount = prev.count + 1;
    if (nextCount >= MAX_FAILED_ATTEMPTS) {
      failureMap.set(uid, {
        count: 0,
        lockedUntil: Date.now() + LOCKOUT_DURATION_MS,
      });
      return true;
    }
    failureMap.set(uid, { count: nextCount, lockedUntil: 0 });
    return false;
  };

  const clearFailures = (uid: string) => {
    failureMap.delete(uid);
  };

  router.use(requireAdmin);

  router.get('/status', async (req: Request, res: Response) => {
    try {
      const admin = req.verifiedAdmin!;
      const record = await ensureSecurityRecord(req.verifiedAdminIdToken);
      const panelToken = extractPanelUnlockToken(req);
      const verifiedToken = panelToken
        ? parseAndVerifyUnlockToken(panelToken, admin.uid, record.epoch, signingSecret, revokedJtis)
        : null;

      return res.status(200).json({
        ok: true,
        unlocked: Boolean(verifiedToken),
        isCustom: record.isCustom,
        updatedAt: record.isCustom ? record.updatedAt : null,
      });
    } catch (err) {
      console.error('[AdminPanelSecurity] /status error:', err instanceof Error ? err.message : err);
      return res.status(500).json({ ok: false, error: 'Unable to check admin panel lock status.' });
    }
  });

  router.post('/verify', async (req: Request, res: Response) => {
    try {
      const admin = req.verifiedAdmin!;
      const rate = checkRateLimit(admin.uid);
      if (rate.allowed === false) {
        return res.status(429).json({
          ok: false,
          error: `অনেকবার ভুল পাসওয়ার্ড দেওয়া হয়েছে। ${rate.retryAfterSec} সেকেন্ড পর আবার চেষ্টা করুন।`,
          retryAfterSec: rate.retryAfterSec,
        });
      }

      const rawPassword = req.body?.password;
      if (typeof rawPassword !== 'string' || rawPassword.length === 0 || rawPassword.length > MAX_PASSWORD_LENGTH) {
        return res.status(400).json({
          ok: false,
          error: 'পাসওয়ার্ড লিখুন।',
        });
      }

      const record = await ensureSecurityRecord(req.verifiedAdminIdToken);
      const isMatch = verifyAdminPanelPasswordHash(rawPassword, record.salt, record.hash);

      if (!isMatch) {
        const triggeredLockout = recordFailure(admin.uid);
        if (triggeredLockout) {
          return res.status(429).json({
            ok: false,
            error: 'অনেকবার ভুল পাসওয়ার্ড দেওয়া হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।',
            retryAfterSec: Math.ceil(LOCKOUT_DURATION_MS / 1000),
          });
        }
        return res.status(401).json({
          ok: false,
          error: 'ভুল পাসওয়ার্ড! আবার চেষ্টা করুন।',
        });
      }

      clearFailures(admin.uid);
      const issued = signUnlockToken(admin.uid, record.epoch, signingSecret);

      return res.status(200).json({
        ok: true,
        unlocked: true,
        unlockToken: issued.token,
        expiresAt: issued.expiresAt,
        isCustom: record.isCustom,
      });
    } catch (err) {
      console.error('[AdminPanelSecurity] /verify error:', err instanceof Error ? err.message : err);
      return res.status(500).json({ ok: false, error: 'Unable to verify password right now.' });
    }
  });

  router.post('/change', async (req: Request, res: Response) => {
    try {
      const admin = req.verifiedAdmin!;
      const rate = checkRateLimit(admin.uid);
      if (rate.allowed === false) {
        return res.status(429).json({
          ok: false,
          error: `অনেকবার ভুল পাসওয়ার্ড দেওয়া হয়েছে। ${rate.retryAfterSec} সেকেন্ড পর আবার চেষ্টা করুন।`,
          retryAfterSec: rate.retryAfterSec,
        });
      }

      const currentPassword = req.body?.currentPassword;
      const newPassword = req.body?.newPassword;

      if (typeof currentPassword !== 'string' || currentPassword.length === 0 || currentPassword.length > MAX_PASSWORD_LENGTH) {
        return res.status(400).json({
          ok: false,
          error: 'বর্তমান পাসওয়ার্ড লিখুন।',
        });
      }

      if (
        typeof newPassword !== 'string' ||
        newPassword.trim().length === 0 ||
        newPassword.length < MIN_PASSWORD_LENGTH ||
        newPassword.length > MAX_PASSWORD_LENGTH
      ) {
        return res.status(400).json({
          ok: false,
          error: 'নতুন পাসওয়ার্ড কমপক্ষে ৪ অক্ষরের হতে হবে।',
        });
      }

      if (currentPassword === newPassword) {
        return res.status(400).json({
          ok: false,
          error: 'নতুন পাসওয়ার্ডটি বর্তমান পাসওয়ার্ডের চেয়ে আলাদা হতে হবে।',
        });
      }

      const record = await ensureSecurityRecord(req.verifiedAdminIdToken);
      const isCurrentValid = verifyAdminPanelPasswordHash(currentPassword, record.salt, record.hash);

      if (!isCurrentValid) {
        const triggeredLockout = recordFailure(admin.uid);
        if (triggeredLockout) {
          return res.status(429).json({
            ok: false,
            error: 'অনেকবার ভুল পাসওয়ার্ড দেওয়া হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।',
            retryAfterSec: Math.ceil(LOCKOUT_DURATION_MS / 1000),
          });
        }
        return res.status(401).json({
          ok: false,
          error: 'বর্তমান পাসওয়ার্ডটি সঠিক নয়।',
        });
      }

      clearFailures(admin.uid);
      const { salt, hash } = hashAdminPanelPassword(newPassword);
      const nowIso = new Date().toISOString();
      const nextRecord: AdminPanelSecurityRecord = {
        version: 1,
        algorithm: 'scrypt',
        salt,
        hash,
        isCustom: true,
        epoch: record.epoch + 1,
        updatedAt: nowIso,
        updatedBy: admin.email || admin.uid,
      };

      await store.write(nextRecord, req.verifiedAdminIdToken);
      const issued = signUnlockToken(admin.uid, nextRecord.epoch, signingSecret);

      return res.status(200).json({
        ok: true,
        unlocked: true,
        unlockToken: issued.token,
        expiresAt: issued.expiresAt,
        isCustom: true,
        updatedAt: nowIso,
      });
    } catch (err) {
      console.error('[AdminPanelSecurity] /change error:', err instanceof Error ? err.message : err);
      return res.status(500).json({ ok: false, error: 'পাসওয়ার্ড পরিবর্তন সংরক্ষণ করা যায়নি।' });
    }
  });

  router.post('/lock', async (req: Request, res: Response) => {
    try {
      const admin = req.verifiedAdmin!;
      const panelToken = extractPanelUnlockToken(req);
      if (panelToken) {
        const record = await ensureSecurityRecord(req.verifiedAdminIdToken);
        const parsed = parseAndVerifyUnlockToken(panelToken, admin.uid, record.epoch, signingSecret, revokedJtis);
        if (parsed) {
          if (revokedJtis.size > 1000) {
            revokedJtis.clear();
          }
          revokedJtis.add(parsed.jti);
        }
      }
      return res.status(200).json({ ok: true, unlocked: false });
    } catch {
      return res.status(200).json({ ok: true, unlocked: false });
    }
  });

  return router;
}
