import crypto from 'node:crypto';
import type { Request } from 'express';
import { getAdminFirestorePrepared } from '../firebaseAdmin';
import { mcqFsGetDoc, mcqFsSetDoc } from '../mcqAi/mcqFirestoreBridge';
import type { EbookDriveConnectionState, EbookDriveConnectionStatus } from '../../src/types/ebook';

export const EBOOK_DRIVE_TOKENS_COLLECTION = 'ebookDriveTokens';
export const EBOOK_DRIVE_TOKEN_DOC_ID = 'default';

export const EBOOK_DRIVE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
];

export const DRIVE_OAUTH_NONCE_COOKIE = 'nexora_drive_oauth_nonce';
export const DRIVE_OAUTH_CALLBACK_PATH = '/api/ebooks/drive-oauth/callback';

const DEV_APP_URL_HINT = 'https://ais-dev-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app';
const SHARED_APP_URL_HINT = 'https://ais-pre-d3c7vooggffztpxrtvgsdf-549050827655.us-west1.run.app';

const MAX_PENDING_STATES = 64;
const STATE_TTL_MS = 10 * 60 * 1000;

interface PendingOAuthState {
  nonceHashHex: string;
  codeVerifier: string;
  actorEmail: string;
  actorUid: string;
  actorIdToken: string;
  expiresAtMs: number;
}

const GLOBAL_STATE_KEY = '__nexoraDriveOAuthStatesV1';
const GLOBAL_CACHE_KEY = '__nexoraDriveOAuthAccessCacheV1';

interface CachedAccessToken {
  accessToken: string;
  expiresAtMs: number;
  connectedEmail: string | null;
}

function getPendingStatesMap(): Map<string, PendingOAuthState> {
  const g = globalThis as Record<string, any>;
  if (!(g[GLOBAL_STATE_KEY] instanceof Map)) {
    g[GLOBAL_STATE_KEY] = new Map<string, PendingOAuthState>();
  }
  return g[GLOBAL_STATE_KEY] as Map<string, PendingOAuthState>;
}

function getCachedAccessToken(): CachedAccessToken | null {
  const g = globalThis as Record<string, any>;
  return (g[GLOBAL_CACHE_KEY] as CachedAccessToken | null) || null;
}

function setCachedAccessToken(val: CachedAccessToken | null): void {
  const g = globalThis as Record<string, any>;
  g[GLOBAL_CACHE_KEY] = val;
}

function pruneExpiredStates(map: Map<string, PendingOAuthState>): void {
  const now = Date.now();
  for (const [key, entry] of map.entries()) {
    if (entry.expiresAtMs <= now) {
      map.delete(key);
    }
  }
  while (map.size >= MAX_PENDING_STATES) {
    const oldestKey = map.keys().next().value;
    if (!oldestKey) break;
    map.delete(oldestKey);
  }
}

export interface StoredDriveTokenRecord {
  id: 'default';
  state: 'not_connected' | 'connected' | 'expired' | 'error';
  encryptedRefreshToken: string | null;
  encryptedAccessToken: string | null;
  accessTokenExpiresAt: number | null;
  connectedEmail: string | null;
  scope: string | null;
  connectedAt: string | null;
  lastVerifiedAt: string | null;
  lastError: string | null;
  connectedByEmail: string | null;
  updatedAt: string;
}

function getAppBaseUrl(): string {
  const raw = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (raw && raw !== 'MY_APP_URL' && /^https?:\/\//i.test(raw)) {
    return raw;
  }
  return DEV_APP_URL_HINT;
}

export function getDriveOAuthEnvConfig(): {
  clientId: string;
  clientSecret: string;
  encryptionSecret: string;
  oauthConfigured: boolean;
  encryptionConfigured: boolean;
  redirectUri: string;
  devCallbackUrl: string;
  sharedCallbackUrl: string;
  missingEnvKeys: string[];
} {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  const explicitEnc = (process.env.TOKEN_ENCRYPTION_SECRET || '').trim();
  const encryptionSecret = explicitEnc || '';

  const missingEnvKeys: string[] = [];
  if (!clientId) missingEnvKeys.push('GOOGLE_CLIENT_ID');
  if (!clientSecret) missingEnvKeys.push('GOOGLE_CLIENT_SECRET');
  if (!explicitEnc) missingEnvKeys.push('TOKEN_ENCRYPTION_SECRET');

  const appBase = getAppBaseUrl();
  return {
    clientId,
    clientSecret,
    encryptionSecret,
    oauthConfigured: Boolean(clientId && clientSecret),
    encryptionConfigured: Boolean(explicitEnc),
    redirectUri: `${appBase}${DRIVE_OAUTH_CALLBACK_PATH}`,
    devCallbackUrl: `${DEV_APP_URL_HINT}${DRIVE_OAUTH_CALLBACK_PATH}`,
    sharedCallbackUrl: `${SHARED_APP_URL_HINT}${DRIVE_OAUTH_CALLBACK_PATH}`,
    missingEnvKeys,
  };
}

function getEffectiveEncryptionKey(): Buffer | null {
  const secret = (process.env.TOKEN_ENCRYPTION_SECRET || process.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (!secret || secret.length < 8) return null;
  return crypto.createHash('sha256').update(`nexora-ebook-drive-aes-v1:${secret}`, 'utf8').digest();
}

export function encryptDriveSecret(plainText: string): string {
  const key = getEffectiveEncryptionKey();
  if (!key) {
    throw new Error('Server encryption secret is not configured. Set TOKEN_ENCRYPTION_SECRET in Secrets.');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptDriveSecret(cipherText: string): string {
  const key = getEffectiveEncryptionKey();
  if (!key) {
    throw new Error('Server encryption secret is unavailable.');
  }
  const parts = cipherText.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted token record.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function parseCookieHeader(req: Request): Record<string, string> {
  const raw = req.headers.cookie || '';
  const result: Record<string, string> = {};
  if (!raw) return result;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

async function readStoredTokenDoc(idToken?: string): Promise<StoredDriveTokenRecord | null> {
  const docPath = `${EBOOK_DRIVE_TOKENS_COLLECTION}/${EBOOK_DRIVE_TOKEN_DOC_ID}`;
  try {
    const adminDb = getAdminFirestorePrepared();
    if (adminDb) {
      try {
        const snap = await adminDb
          .collection(EBOOK_DRIVE_TOKENS_COLLECTION)
          .doc(EBOOK_DRIVE_TOKEN_DOC_ID)
          .get();
        if (snap.exists) {
          return normalizeStoredDoc(snap.data() as Record<string, any>);
        }
        return null;
      } catch {
        // Fall through to caller-token REST read if Admin SDK lacks IAM on Starter Tier
      }
    }

    if (!idToken) return null;
    const res = await mcqFsGetDoc(docPath, idToken);
    if (!res.exists) return null;
    return normalizeStoredDoc(res.data);
  } catch {
    return null;
  }
}

function normalizeStoredDoc(raw: Record<string, any>): StoredDriveTokenRecord {
  const rawState = String(raw.state || 'not_connected');
  const state: StoredDriveTokenRecord['state'] =
    rawState === 'connected' || rawState === 'expired' || rawState === 'error'
      ? rawState
      : 'not_connected';

  return {
    id: 'default',
    state,
    encryptedRefreshToken:
      typeof raw.encryptedRefreshToken === 'string' && raw.encryptedRefreshToken.trim()
        ? raw.encryptedRefreshToken.trim()
        : null,
    encryptedAccessToken:
      typeof raw.encryptedAccessToken === 'string' && raw.encryptedAccessToken.trim()
        ? raw.encryptedAccessToken.trim()
        : null,
    accessTokenExpiresAt:
      typeof raw.accessTokenExpiresAt === 'number' && Number.isFinite(raw.accessTokenExpiresAt)
        ? raw.accessTokenExpiresAt
        : null,
    connectedEmail:
      typeof raw.connectedEmail === 'string' && raw.connectedEmail.trim()
        ? raw.connectedEmail.trim()
        : null,
    scope: typeof raw.scope === 'string' && raw.scope.trim() ? raw.scope.trim() : null,
    connectedAt: typeof raw.connectedAt === 'string' && raw.connectedAt ? raw.connectedAt : null,
    lastVerifiedAt:
      typeof raw.lastVerifiedAt === 'string' && raw.lastVerifiedAt ? raw.lastVerifiedAt : null,
    lastError: typeof raw.lastError === 'string' && raw.lastError ? raw.lastError : null,
    connectedByEmail:
      typeof raw.connectedByEmail === 'string' && raw.connectedByEmail
        ? raw.connectedByEmail
        : null,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
  };
}

async function writeStoredTokenDoc(doc: StoredDriveTokenRecord, idToken?: string): Promise<void> {
  const docPath = `${EBOOK_DRIVE_TOKENS_COLLECTION}/${EBOOK_DRIVE_TOKEN_DOC_ID}`;
  const cleanPayload: Record<string, any> = {
    id: 'default',
    state: doc.state,
    encryptedRefreshToken: doc.encryptedRefreshToken ?? null,
    encryptedAccessToken: doc.encryptedAccessToken ?? null,
    accessTokenExpiresAt: doc.accessTokenExpiresAt ?? null,
    connectedEmail: doc.connectedEmail ?? null,
    scope: doc.scope ?? null,
    connectedAt: doc.connectedAt ?? null,
    lastVerifiedAt: doc.lastVerifiedAt ?? null,
    lastError: doc.lastError ?? null,
    connectedByEmail: doc.connectedByEmail ?? null,
    updatedAt: doc.updatedAt || new Date().toISOString(),
  };
  await mcqFsSetDoc(docPath, cleanPayload, idToken);
}

/**
 * Generates an official Google OAuth2 authorization URL with PKCE (S256) and a
 * browser-bound single-use CSRF state token.
 */
export function startDriveOAuthAuthorization(params: {
  actorUid: string;
  actorEmail: string;
  actorIdToken: string;
}):
  | { ok: true; authUrl: string; nonce: string; redirectUri: string }
  | { ok: false; error: string; missingEnvKeys: string[] } {
  const cfg = getDriveOAuthEnvConfig();
  if (!cfg.oauthConfigured) {
    return {
      ok: false,
      error:
        'Server Google OAuth credentials are missing. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in AI Studio Secrets.',
      missingEnvKeys: cfg.missingEnvKeys,
    };
  }

  const state = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');

  const statesMap = getPendingStatesMap();
  pruneExpiredStates(statesMap);
  statesMap.set(state, {
    nonceHashHex: sha256Hex(nonce),
    codeVerifier,
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorIdToken: params.actorIdToken,
    expiresAtMs: Date.now() + STATE_TTL_MS,
  });

  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', cfg.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', EBOOK_DRIVE_OAUTH_SCOPES.join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('prompt', 'consent select_account');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');

  return {
    ok: true,
    authUrl: url.toString(),
    nonce,
    redirectUri: cfg.redirectUri,
  };
}

async function fetchGoogleAccountEmail(accessToken: string): Promise<string | null> {
  try {
    const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)', {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.ok) {
      const json: any = await res.json().catch(() => ({}));
      const email = String(json?.user?.emailAddress || '').trim();
      if (email) return email;
    }
  } catch {
    // Fallback to userinfo below
  }

  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.ok) {
      const json: any = await res.json().catch(() => ({}));
      const email = String(json?.email || '').trim();
      if (email) return email;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

/**
 * Validates the OAuth callback CSRF state & browser-bound nonce cookie in constant time,
 * exchanges the authorization code on the server, verifies live Drive API access,
 * and saves AES-256-GCM encrypted tokens in admin-only Firestore (`ebookDriveTokens/default`).
 */
export async function completeDriveOAuthCallback(params: {
  code: string;
  state: string;
  nonceCookie: string;
}): Promise<{ ok: true; email: string | null } | { ok: false; status: number; error: string }> {
  const statesMap = getPendingStatesMap();
  pruneExpiredStates(statesMap);

  const entry = statesMap.get(params.state);
  statesMap.delete(params.state); // Single-use CSRF state

  if (!entry || entry.expiresAtMs <= Date.now()) {
    return { ok: false, status: 400, error: 'OAuth session expired or invalid. Please click Connect Google Drive again.' };
  }

  if (!params.nonceCookie) {
    return {
      ok: false,
      status: 400,
      error: 'Missing OAuth browser security cookie. Ensure third-party cookies are allowed and try again.',
    };
  }

  const receivedHash = sha256Hex(params.nonceCookie);
  if (!timingSafeHexEqual(receivedHash, entry.nonceHashHex)) {
    return { ok: false, status: 403, error: 'OAuth security verification failed (state mismatch).' };
  }

  const cfg = getDriveOAuthEnvConfig();
  if (!cfg.oauthConfigured) {
    return {
      ok: false,
      status: 400,
      error: 'Server Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let tokenJson: any = {};
  let tokenOk = false;
  let tokenStatus = 500;
  try {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
      code_verifier: entry.codeVerifier,
    });
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller.signal,
    });
    clearTimeout(timer);
    tokenStatus = tokenRes.status;
    tokenOk = tokenRes.ok;
    tokenJson = await tokenRes.json().catch(() => ({}));
  } catch (err: any) {
    clearTimeout(timer);
    return {
      ok: false,
      status: 500,
      error: err?.message || 'Failed to contact Google OAuth token endpoint.',
    };
  }

  if (!tokenOk || typeof tokenJson?.access_token !== 'string') {
    const detail = String(tokenJson?.error_description || tokenJson?.error || `HTTP ${tokenStatus}`);
    return {
      ok: false,
      status: 400,
      error: `Google token exchange failed: ${detail}`,
    };
  }

  const accessToken = String(tokenJson.access_token);
  const refreshToken =
    typeof tokenJson.refresh_token === 'string' && tokenJson.refresh_token.trim()
      ? tokenJson.refresh_token.trim()
      : null;
  const expiresInSec = Math.max(60, Number(tokenJson.expires_in) || 3500);
  const expiresAtMs = Date.now() + expiresInSec * 1000;
  const scope = typeof tokenJson.scope === 'string' ? tokenJson.scope : EBOOK_DRIVE_OAUTH_SCOPES.join(' ');

  if (!refreshToken) {
    return {
      ok: false,
      status: 400,
      error:
        'Google did not return a persistent refresh token. Please click Reconnect and accept offline access consent.',
    };
  }

  const email = await fetchGoogleAccountEmail(accessToken);
  const nowIso = new Date().toISOString();

  // Verify live Drive API access immediately
  const driveCheck = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => null);

  if (!driveCheck || !driveCheck.ok) {
    const errBody: any = driveCheck ? await driveCheck.json().catch(() => ({})) : {};
    const msg = String(errBody?.error?.message || 'Google Drive API is not enabled or access was denied.');
    await writeStoredTokenDoc(
      {
        id: 'default',
        state: 'error',
        encryptedRefreshToken: encryptDriveSecret(refreshToken),
        encryptedAccessToken: encryptDriveSecret(accessToken),
        accessTokenExpiresAt: expiresAtMs,
        connectedEmail: email,
        scope,
        connectedAt: nowIso,
        lastVerifiedAt: null,
        lastError: msg.slice(0, 480),
        connectedByEmail: entry.actorEmail,
        updatedAt: nowIso,
      },
      entry.actorIdToken
    ).catch(() => {});
    return { ok: false, status: 400, error: msg };
  }

  await writeStoredTokenDoc(
    {
      id: 'default',
      state: 'connected',
      encryptedRefreshToken: encryptDriveSecret(refreshToken),
      encryptedAccessToken: encryptDriveSecret(accessToken),
      accessTokenExpiresAt: expiresAtMs,
      connectedEmail: email,
      scope,
      connectedAt: nowIso,
      lastVerifiedAt: nowIso,
      lastError: null,
      connectedByEmail: entry.actorEmail,
      updatedAt: nowIso,
    },
    entry.actorIdToken
  );

  setCachedAccessToken({
    accessToken,
    expiresAtMs,
    connectedEmail: email,
  });

  return { ok: true, email };
}

/**
 * Returns a valid persistent Google Drive OAuth access token, refreshing automatically
 * via the AES-256-GCM encrypted refresh token stored in `ebookDriveTokens/default`.
 */
export async function getPersistentDriveAccessToken(
  adminIdToken?: string
): Promise<{ token: string; mode: 'oauth_server'; email: string | null } | null> {
  const cached = getCachedAccessToken();
  if (cached && cached.expiresAtMs > Date.now() + 60_000) {
    return { token: cached.accessToken, mode: 'oauth_server', email: cached.connectedEmail };
  }

  const stored = await readStoredTokenDoc(adminIdToken);
  if (!stored || !stored.encryptedRefreshToken || stored.state === 'not_connected') {
    return null;
  }

  // Try still-valid encrypted access token first
  if (
    stored.encryptedAccessToken &&
    stored.accessTokenExpiresAt &&
    stored.accessTokenExpiresAt > Date.now() + 60_000
  ) {
    try {
      const decryptedAccess = decryptDriveSecret(stored.encryptedAccessToken);
      setCachedAccessToken({
        accessToken: decryptedAccess,
        expiresAtMs: stored.accessTokenExpiresAt,
        connectedEmail: stored.connectedEmail,
      });
      return { token: decryptedAccess, mode: 'oauth_server', email: stored.connectedEmail };
    } catch {
      // Fall through to refresh exchange
    }
  }

  const cfg = getDriveOAuthEnvConfig();
  if (!cfg.oauthConfigured) return null;

  let refreshToken: string;
  try {
    refreshToken = decryptDriveSecret(stored.encryptedRefreshToken);
  } catch (err: any) {
    await writeStoredTokenDoc(
      {
        ...stored,
        state: 'error',
        lastError: err?.message || 'Unable to decrypt stored Drive token. Please reconnect Google Drive.',
        updatedAt: new Date().toISOString(),
      },
      adminIdToken
    ).catch(() => {});
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    });
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller.signal,
    });
    clearTimeout(timer);
    const json: any = await res.json().catch(() => ({}));
    if (res.ok && typeof json?.access_token === 'string') {
      const newAccess = String(json.access_token);
      const expiresIn = Math.max(60, Number(json.expires_in) || 3500);
      const expiresAtMs = Date.now() + expiresIn * 1000;
      setCachedAccessToken({
        accessToken: newAccess,
        expiresAtMs,
        connectedEmail: stored.connectedEmail,
      });
      await writeStoredTokenDoc(
        {
          ...stored,
          state: 'connected',
          encryptedAccessToken: encryptDriveSecret(newAccess),
          accessTokenExpiresAt: expiresAtMs,
          lastError: null,
          updatedAt: new Date().toISOString(),
        },
        adminIdToken
      ).catch(() => {});
      return { token: newAccess, mode: 'oauth_server', email: stored.connectedEmail };
    }

    const oauthErr = String(json?.error || '');
    const isRevokedOrExpired =
      oauthErr === 'invalid_grant' || res.status === 400 || res.status === 401;
    setCachedAccessToken(null);
    await writeStoredTokenDoc(
      {
        ...stored,
        state: isRevokedOrExpired ? 'expired' : 'error',
        lastError:
          oauthErr === 'invalid_grant'
            ? 'Google Drive authorization expired or was revoked. Click Reconnect to authorize again.'
            : String(json?.error_description || oauthErr || `Token refresh failed (HTTP ${res.status})`).slice(0, 480),
        updatedAt: new Date().toISOString(),
      },
      adminIdToken
    ).catch(() => {});
    return null;
  } catch (err: any) {
    clearTimeout(timer);
    console.warn('[DriveOAuth] Refresh error:', err?.message || err);
    return null;
  }
}

export async function getDriveOAuthPublicStatus(
  adminIdToken?: string
): Promise<EbookDriveConnectionStatus> {
  const cfg = getDriveOAuthEnvConfig();
  const hasEnvRefresh = Boolean(
    process.env.GOOGLE_DRIVE_REFRESH_TOKEN?.trim() && cfg.clientId && cfg.clientSecret
  );
  const hasEnvSa = Boolean(process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY?.trim());

  const stored = await readStoredTokenDoc(adminIdToken);

  let state: EbookDriveConnectionState = 'not_connected';
  let source: EbookDriveConnectionStatus['source'] = 'none';
  let connectedEmail: string | null = null;
  let connectedAt: string | null = null;
  let lastVerifiedAt: string | null = null;
  let expiresAt: string | null = null;
  let lastError: string | null = null;

  if (stored && stored.state !== 'not_connected') {
    state = stored.state;
    source = 'oauth_persistent';
    connectedEmail = stored.connectedEmail;
    connectedAt = stored.connectedAt;
    lastVerifiedAt = stored.lastVerifiedAt;
    expiresAt = stored.accessTokenExpiresAt ? new Date(stored.accessTokenExpiresAt).toISOString() : null;
    lastError = stored.lastError;
  } else if (hasEnvRefresh) {
    state = 'connected';
    source = 'env_refresh_token';
  } else if (hasEnvSa) {
    state = 'connected';
    source = 'service_account';
  }

  return {
    state,
    oauthConfigured: cfg.oauthConfigured,
    encryptionConfigured: cfg.encryptionConfigured,
    connectedEmail,
    source,
    redirectUri: cfg.redirectUri,
    devCallbackUrl: cfg.devCallbackUrl,
    sharedCallbackUrl: cfg.sharedCallbackUrl,
    connectedAt,
    lastVerifiedAt,
    expiresAt,
    lastError,
    missingEnvKeys: cfg.missingEnvKeys,
  };
}

export async function verifyPersistentDriveConnection(params: {
  adminIdToken: string;
  adminDriveToken?: string;
}): Promise<{ ok: boolean; status: EbookDriveConnectionStatus; message: string }> {
  const tokenInfo = await getPersistentDriveAccessToken(params.adminIdToken);
  const probeToken = tokenInfo?.token || (params.adminDriveToken || '').trim();

  if (!probeToken) {
    const status = await getDriveOAuthPublicStatus(params.adminIdToken);
    return {
      ok: false,
      status,
      message: status.lastError || 'Google Drive is not connected yet. Click Connect Google Drive to authorize.',
    };
  }

  try {
    const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)', {
      method: 'GET',
      headers: { Authorization: `Bearer ${probeToken}` },
    });
    const json: any = await res.json().catch(() => ({}));
    const nowIso = new Date().toISOString();

    if (!res.ok) {
      const apiMsg = String(json?.error?.message || `Drive API returned HTTP ${res.status}`);
      const isAuthErr = res.status === 401;
      if (tokenInfo) {
        const stored = await readStoredTokenDoc(params.adminIdToken);
        if (stored) {
          await writeStoredTokenDoc(
            {
              ...stored,
              state: isAuthErr ? 'expired' : 'error',
              lastError: apiMsg.slice(0, 480),
              updatedAt: nowIso,
            },
            params.adminIdToken
          ).catch(() => {});
        }
        setCachedAccessToken(null);
      }
      const status = await getDriveOAuthPublicStatus(params.adminIdToken);
      return { ok: false, status, message: apiMsg };
    }

    const email = String(json?.user?.emailAddress || '').trim() || tokenInfo?.email || null;
    if (tokenInfo) {
      const stored = await readStoredTokenDoc(params.adminIdToken);
      if (stored) {
        await writeStoredTokenDoc(
          {
            ...stored,
            state: 'connected',
            connectedEmail: email || stored.connectedEmail,
            lastVerifiedAt: nowIso,
            lastError: null,
            updatedAt: nowIso,
          },
          params.adminIdToken
        ).catch(() => {});
      }
    }

    const status = await getDriveOAuthPublicStatus(params.adminIdToken);
    if (!tokenInfo) {
      return {
        ok: true,
        status: {
          ...status,
          state: 'connected',
          source: 'admin_session',
          connectedEmail: email,
          lastVerifiedAt: nowIso,
          lastError: null,
        },
        message: `Verified active Admin Drive session${email ? ` (${email})` : ''}.`,
      };
    }

    return {
      ok: true,
      status,
      message: `Google Drive connection verified${email ? ` (${email})` : ''}.`,
    };
  } catch (err: any) {
    const status = await getDriveOAuthPublicStatus(params.adminIdToken);
    return {
      ok: false,
      status,
      message: err?.message || 'Network error while verifying Google Drive connection.',
    };
  }
}

export async function disconnectPersistentDriveConnection(
  adminIdToken: string
): Promise<EbookDriveConnectionStatus> {
  const stored = await readStoredTokenDoc(adminIdToken);
  if (stored?.encryptedRefreshToken) {
    try {
      const rawRefresh = decryptDriveSecret(stored.encryptedRefreshToken);
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(rawRefresh)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }).catch(() => {});
    } catch {
      // Proceed to wipe stored token even if revoke fails
    }
  }

  setCachedAccessToken(null);

  await writeStoredTokenDoc(
    {
      id: 'default',
      state: 'not_connected',
      encryptedRefreshToken: null,
      encryptedAccessToken: null,
      accessTokenExpiresAt: null,
      connectedEmail: null,
      scope: null,
      connectedAt: null,
      lastVerifiedAt: null,
      lastError: null,
      connectedByEmail: null,
      updatedAt: new Date().toISOString(),
    },
    adminIdToken
  ).catch(() => {});

  return getDriveOAuthPublicStatus(adminIdToken);
}
