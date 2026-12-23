import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import type { Response as ExpressResponse } from 'express';
import { PDFDocument } from 'pdf-lib';
import {
  buildEbookDrivePdfDownloadUrl,
  buildEbookDrivePdfPreviewUrl,
  isAllowedEbookDriveHost,
  isValidEbookDriveFileId,
  parseEbookDriveLink,
} from '../../src/lib/ebookDriveUtils';
import type {
  EbookDriveAccessMode,
  EbookDriveConfigStatus,
  EbookDriveErrorCode,
  EbookDriveFileCheck,
} from '../../src/types/ebook';
import { isAllowedGoogleHost, parseGoogleDriveConfirmationHtml } from '../appUpdate/driveResolver';
import { getDriveOAuthPublicStatus, getPersistentDriveAccessToken } from './driveOAuthService';

export const MAX_EBOOK_PDF_ANALYZE_BYTES = 60 * 1024 * 1024; // 60 MB ceiling for in-memory page count analysis
export const MAX_EBOOK_THUMBNAIL_BYTES = 10 * 1024 * 1024; // 10 MB ceiling for cover image check

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface CachedOAuthToken {
  accessToken: string;
  expiresAtMs: number;
  mode: 'oauth_refresh_token' | 'service_account';
}

let _cachedServerDriveToken: CachedOAuthToken | null = null;

interface ParsedDriveServiceAccount {
  client_email: string;
  private_key: string;
  token_uri: string;
}

function parseDriveServiceAccountEnv(): ParsedDriveServiceAccount | null {
  const raw = (process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY || '').trim();
  if (!raw) return null;
  const tryParse = (str: string): ParsedDriveServiceAccount | null => {
    try {
      const obj = JSON.parse(str);
      if (
        obj &&
        typeof obj === 'object' &&
        typeof obj.client_email === 'string' &&
        typeof obj.private_key === 'string'
      ) {
        const key = obj.private_key.includes('\\n')
          ? obj.private_key.replace(/\\n/g, '\n')
          : obj.private_key;
        if (!key.includes('BEGIN ') || !key.includes('PRIVATE KEY')) return null;
        return {
          client_email: obj.client_email.trim(),
          private_key: key,
          token_uri:
            typeof obj.token_uri === 'string' && obj.token_uri.startsWith('https://oauth2.googleapis.com/')
              ? obj.token_uri
              : 'https://oauth2.googleapis.com/token',
        };
      }
    } catch {
      return null;
    }
    return null;
  };

  const direct = tryParse(raw);
  if (direct) return direct;
  try {
    const decoded = Buffer.from(raw, 'base64').toString('utf8').trim();
    return tryParse(decoded);
  } catch {
    return null;
  }
}

export async function getServerDriveConfigStatusAsync(
  _adminIdToken?: string
): Promise<EbookDriveConfigStatus> {
  return {
    serverDriveConfigured: true,
    serverDriveMode: 'public_link',
    missingHints: [],
  };
}

export function getServerDriveConfigStatus(): EbookDriveConfigStatus {
  return {
    serverDriveConfigured: true,
    serverDriveMode: 'public_link',
    missingHints: [],
  };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getServerGoogleDriveAccessToken(): Promise<{
  token: string;
  mode: 'oauth_server';
} | null> {
  if (
    _cachedServerDriveToken &&
    _cachedServerDriveToken.expiresAtMs > Date.now() + 60_000
  ) {
    return { token: _cachedServerDriveToken.accessToken, mode: 'oauth_server' };
  }

  const refreshToken = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();

  if (refreshToken && clientId && clientSecret) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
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
        const expiresIn = Math.max(60, Number(json.expires_in) || 3500);
        _cachedServerDriveToken = {
          accessToken: json.access_token,
          expiresAtMs: Date.now() + expiresIn * 1000,
          mode: 'oauth_refresh_token',
        };
        return { token: json.access_token, mode: 'oauth_server' };
      }
      console.warn('[EbookDrive] Refresh token exchange failed:', res.status, json?.error || '');
    } catch (err: any) {
      clearTimeout(timer);
      console.warn('[EbookDrive] Refresh token network error:', err?.message || err);
    }
  }

  const sa = parseDriveServiceAccountEnv();
  if (sa) {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64UrlEncode(
      JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/drive.readonly',
        aud: sa.token_uri,
        iat: nowSec,
        exp: nowSec + 3600,
      })
    );
    const unsigned = `${header}.${claims}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const signature = base64UrlEncode(signer.sign(sa.private_key));
    const assertion = `${unsigned}.${signature}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const body = new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      });
      const res = await fetch(sa.token_uri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: controller.signal,
      });
      clearTimeout(timer);
      const json: any = await res.json().catch(() => ({}));
      if (res.ok && typeof json?.access_token === 'string') {
        const expiresIn = Math.max(60, Number(json.expires_in) || 3500);
        _cachedServerDriveToken = {
          accessToken: json.access_token,
          expiresAtMs: Date.now() + expiresIn * 1000,
          mode: 'service_account',
        };
        return { token: json.access_token, mode: 'oauth_server' };
      }
      console.warn('[EbookDrive] Service account token exchange failed:', res.status, json?.error || '');
    } catch (err: any) {
      clearTimeout(timer);
      console.warn('[EbookDrive] Service account network error:', err?.message || err);
    }
  }

  return null;
}

export async function resolveDriveAccessToken(
  adminDriveToken?: string,
  adminIdToken?: string
): Promise<{ token: string; mode: 'oauth_server' | 'oauth_admin' } | null> {
  // 1. Check connected persistent server-side OAuth record (auto-refreshes if expired)
  const persistent = await getPersistentDriveAccessToken(adminIdToken).catch(() => null);
  if (persistent) {
    return { token: persistent.token, mode: 'oauth_server' };
  }
  // 2. Check static env refresh token / service account
  const serverToken = await getServerGoogleDriveAccessToken();
  if (serverToken) return serverToken;
  // 3. Fallback to short-lived in-memory Admin Drive session token
  const cleanAdmin = (adminDriveToken || '').trim();
  if (cleanAdmin) {
    return { token: cleanAdmin, mode: 'oauth_admin' };
  }
  return null;
}

function parseContentDispositionFilename(headerVal: string | null): string | null {
  if (!headerVal) return null;
  const utfMatch = headerVal.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1]).replace(/["']/g, '').trim();
    } catch {
      return utfMatch[1].replace(/["']/g, '').trim();
    }
  }
  const stdMatch = headerVal.match(/filename=["']?([^"';\n]+)["']?/i);
  return stdMatch?.[1] ? stdMatch[1].trim() : null;
}

function detectMimeFromMagic(buf: Buffer, headerType: string | null): string {
  if (buf.length >= 4 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
    return 'application/pdf';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'GIF') {
    return 'image/gif';
  }
  const cleanHeader = (headerType || '').split(';')[0].trim().toLowerCase();
  return cleanHeader || 'application/octet-stream';
}

function isHtmlBuffer(buf: Buffer, contentType: string | null): boolean {
  if ((contentType || '').toLowerCase().includes('text/html')) return true;
  const head = buf.toString('utf8', 0, Math.min(buf.length, 512)).trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

function isImageMime(mime: string | null): boolean {
  const m = (mime || '').toLowerCase();
  return m === 'image/jpeg' || m === 'image/jpg' || m === 'image/png' || m === 'image/webp' || m === 'image/gif';
}

async function readUpToLimit(res: Response, maxBytes: number): Promise<{ buffer: Buffer; truncated: boolean }> {
  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      return { buffer: Buffer.from(ab.slice(0, maxBytes)), truncated: true };
    }
    return { buffer: Buffer.from(ab), truncated: false };
  }

  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) chunks.push(Buffer.from(value.subarray(0, remaining)));
        truncated = true;
        try {
          await reader.cancel();
        } catch {}
        break;
      }
      chunks.push(Buffer.from(value));
      total += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
  return { buffer: Buffer.concat(chunks), truncated };
}

function mergeCookies(existing: string, res: Response): string {
  const map = new Map<string, string>();
  if (existing) {
    for (const part of existing.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    }
  }
  const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const list = typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : [];
  const fallback = res.headers.get('set-cookie');
  const all = list.length > 0 ? list : fallback ? [fallback] : [];
  for (const raw of all) {
    const pair = raw.split(';')[0] || '';
    const idx = pair.indexOf('=');
    if (idx > 0) map.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function isDriveHostAllowedForRedirect(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return isAllowedGoogleHost(lower) || isAllowedEbookDriveHost(lower);
}

/**
 * Performs a safe HTTPS GET to Google Drive with redirect allowlisting and
 * large-file confirmation handling (blocks arbitrary external redirects).
 */
async function fetchPublicDriveResponse(
  fileId: string,
  options: { rangeHeader?: string; accept?: string; timeoutMs?: number; startUrl?: string } = {}
): Promise<
  | { ok: true; response: Response }
  | { ok: false; status: number; errorCode: EbookDriveErrorCode; error: string }
> {
  const timeoutMs = options.timeoutMs ?? 25000;
  let currentUrl =
    options.startUrl ||
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
  let cookies = '';
  let activeRangeHeader = options.rangeHeader;

  for (let hop = 0; hop < 8; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return { ok: false, status: 400, errorCode: 'INVALID_URL', error: 'Invalid Google Drive redirect URL.' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, status: 400, errorCode: 'NETWORK_ERROR', error: 'Blocked insecure non-HTTPS redirect.' };
    }
    const lowerHost = parsed.hostname.toLowerCase();
    if (lowerHost.includes('accounts.google.com')) {
      return {
        ok: false,
        status: 403,
        errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
        error:
          'This Google Drive file is private or restricted. Set General Access to "Anyone with the link" (Viewer) in Google Drive and try again.',
      };
    }
    if (!isDriveHostAllowedForRedirect(lowerHost)) {
      return {
        ok: false,
        status: 400,
        errorCode: 'UNSUPPORTED_HOST',
        error: `Blocked redirect to non-Google host: ${parsed.hostname}`,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: options.accept || '*/*',
      };
      if (cookies) headers.Cookie = cookies;
      if (activeRangeHeader) headers.Range = activeRangeHeader;

      res = await fetch(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
      clearTimeout(timer);
    } catch (err: any) {
      clearTimeout(timer);
      return {
        ok: false,
        status: 502,
        errorCode: 'NETWORK_ERROR',
        error:
          err?.name === 'AbortError'
            ? 'Timed out while contacting Google Drive.'
            : err?.message || 'Failed to connect to Google Drive.',
      };
    }

    cookies = mergeCookies(cookies, res);

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      try {
        await res.body?.cancel();
      } catch {}
      if (!location) {
        return { ok: false, status: 502, errorCode: 'NETWORK_ERROR', error: 'Drive returned an empty redirect.' };
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      try {
        await res.body?.cancel();
      } catch {}
      return {
        ok: false,
        status: 403,
        errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
        error:
          'Google Drive denied access (file is private or restricted). Set General Access to "Anyone with the link" (Viewer) and try again.',
      };
    }

    if (res.status === 404) {
      try {
        await res.body?.cancel();
      } catch {}
      return {
        ok: false,
        status: 404,
        errorCode: 'NOT_FOUND',
        error: 'Google Drive file not found or deleted (404). Please check the link or File ID.',
      };
    }

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && ct.includes('text/html')) {
      const html = (await res.text()).slice(0, 262144);
      const confirmForm = parseGoogleDriveConfirmationHtml(html, fileId);
      if (confirmForm) {
        const nextUrl = new URL(confirmForm.actionUrl);
        for (const [k, v] of Object.entries(confirmForm.params)) {
          nextUrl.searchParams.set(k, v);
        }
        activeRangeHeader = options.rangeHeader;
        currentUrl = nextUrl.toString();
        continue;
      }
      const lower = html.toLowerCase();
      if (lower.includes('quota exceeded') || lower.includes('too many users')) {
        return {
          ok: false,
          status: 429,
          errorCode: 'QUOTA_EXCEEDED',
          error: 'Google Drive download quota exceeded for this file. Please try again later.',
        };
      }
      if (lower.includes('file does not exist') || lower.includes('sorry, the file you have requested does not exist') || lower.includes('in your trash')) {
        return {
          ok: false,
          status: 404,
          errorCode: 'NOT_FOUND',
          error: 'Google Drive file not found or deleted (404). Please check the link or File ID.',
        };
      }
      return {
        ok: false,
        status: 403,
        errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
        error:
          'This Google Drive file is private or requires sign-in. Set General Access to "Anyone with the link" (Viewer) and try again.',
      };
    }

    if (!res.ok && res.status !== 206) {
      try {
        await res.body?.cancel();
      } catch {}
      return {
        ok: false,
        status: res.status,
        errorCode: 'NETWORK_ERROR',
        error: `Google Drive returned HTTP ${res.status}.`,
      };
    }

    return { ok: true, response: res };
  }

  return { ok: false, status: 502, errorCode: 'NETWORK_ERROR', error: 'Too many redirects from Google Drive.' };
}

async function fetchDriveMetadataOAuth(
  fileId: string,
  token: string
): Promise<
  | { ok: true; name: string; mimeType: string; size: number | null }
  | { ok: false; status: number; errorCode: EbookDriveErrorCode; error: string }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?fields=id,name,mimeType,size&supportsAllDrives=true`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    clearTimeout(timer);

    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const apiReason = String(json?.error?.errors?.[0]?.reason || '');
      const apiMsg = String(json?.error?.message || `Drive API HTTP ${res.status}`);
      if (res.status === 401) {
        return {
          ok: false,
          status: 401,
          errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
          error: 'Google Drive OAuth token expired or invalid. Please reconnect Google Drive.',
        };
      }
      if (res.status === 403) {
        if (apiReason === 'accessNotConfigured' || apiMsg.toLowerCase().includes('has not been used in project')) {
          return {
            ok: false,
            status: 403,
            errorCode: 'DRIVE_OAUTH_SETUP_REQUIRED',
            error: 'Google Drive API is not enabled in this Google Cloud project. Enable Drive API in Cloud Console.',
          };
        }
        return {
          ok: false,
          status: 403,
          errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
          error: `Google Drive denied read access (${apiMsg}).`,
        };
      }
      if (res.status === 404) {
        return {
          ok: false,
          status: 404,
          errorCode: 'NOT_FOUND',
          error: 'Google Drive file not found (404) or the authorized account lacks access.',
        };
      }
      return { ok: false, status: res.status, errorCode: 'NETWORK_ERROR', error: apiMsg };
    }

    const parsedSize = json?.size !== undefined ? Number(json.size) : null;
    return {
      ok: true,
      name: String(json.name || `Drive_File_${fileId.slice(0, 8)}`),
      mimeType: String(json.mimeType || 'application/octet-stream'),
      size: parsedSize !== null && Number.isFinite(parsedSize) && parsedSize >= 0 ? parsedSize : null,
    };
  } catch (err: any) {
    clearTimeout(timer);
    return {
      ok: false,
      status: 502,
      errorCode: 'NETWORK_ERROR',
      error: err?.message || 'Failed to retrieve Google Drive file metadata.',
    };
  }
}

/**
 * Pure PDF heuristic fallback used when pdf-lib cannot parse a PDF (e.g. encrypted/malformed xref).
 */
export function detectPdfPageCountHeuristic(pdfBuffer: Buffer): number | null {
  if (!pdfBuffer || pdfBuffer.length < 16) return null;
  const text = pdfBuffer.toString('latin1');
  let maxCount = 0;
  const pagesCountRegex = /\/Type\s*\/Pages\b[\s\S]{0,240}?\/Count\s+(\d+)/g;
  let match: RegExpExecArray | null;
  while ((match = pagesCountRegex.exec(text)) !== null) {
    const n = Number(match[1]);
    if (Number.isInteger(n) && n > maxCount && n < 50_000) {
      maxCount = n;
    }
  }
  if (maxCount > 0) return maxCount;

  const leafMatches = text.match(/\/Type\s*\/Page(?![sA-Za-z])/g);
  if (leafMatches && leafMatches.length > 0 && leafMatches.length < 50_000) {
    return leafMatches.length;
  }
  return null;
}

/**
 * Detects total PDF page count reliably via `pdf-lib` first, then heuristic fallback.
 */
export async function detectPdfPageCountFromBuffer(pdfBuffer: Buffer): Promise<{
  totalPages: number | null;
  source: 'pdf_lib' | 'heuristic' | 'unavailable';
}> {
  if (!pdfBuffer || pdfBuffer.length < 16) {
    return { totalPages: null, source: 'unavailable' };
  }
  try {
    const doc = await PDFDocument.load(pdfBuffer, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    const count = doc.getPageCount();
    if (Number.isInteger(count) && count > 0) {
      return { totalPages: count, source: 'pdf_lib' };
    }
  } catch {
    // Fall through to heuristic scan
  }

  const heuristic = detectPdfPageCountHeuristic(pdfBuffer);
  if (heuristic && heuristic > 0) {
    return { totalPages: heuristic, source: 'heuristic' };
  }
  return { totalPages: null, source: 'unavailable' };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * Verifies whether a Google Drive file is publicly viewable via its official
 * `/file/d/{id}/preview` endpoint. Handles public files where direct download
 * is disabled by the owner ("viewers cannot download") or rate-limited from
 * cloud datacenter IPs while still being genuinely "Anyone with the link — Viewer".
 */
async function probePublicDrivePreviewPage(
  fileId: string,
  timeoutMs = 15000
): Promise<
  | { ok: true; fileName: string | null }
  | { ok: false; errorCode: EbookDriveErrorCode; error: string }
> {
  let currentUrl = `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
  let cookies = '';

  for (let hop = 0; hop < 6; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return { ok: false, errorCode: 'INVALID_URL', error: 'Invalid Google Drive preview URL.' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, errorCode: 'NETWORK_ERROR', error: 'Blocked insecure redirect from Google Drive.' };
    }
    const lowerHost = parsed.hostname.toLowerCase();
    if (lowerHost.includes('accounts.google.com')) {
      return {
        ok: false,
        errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
        error:
          'This Google Drive file is private or requires sign-in. Set General Access to "Anyone with the link" (Viewer) and try again.',
      };
    }
    if (!isDriveHostAllowedForRedirect(lowerHost)) {
      return {
        ok: false,
        errorCode: 'UNSUPPORTED_HOST',
        error: `Blocked redirect to non-Google host: ${parsed.hostname}`,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      };
      if (cookies) headers.Cookie = cookies;
      res = await fetch(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
      clearTimeout(timer);
    } catch (err: any) {
      clearTimeout(timer);
      return {
        ok: false,
        errorCode: 'NETWORK_ERROR',
        error:
          err?.name === 'AbortError'
            ? 'Timed out while checking Google Drive preview page.'
            : err?.message || 'Failed to check Google Drive preview page.',
      };
    }

    cookies = mergeCookies(cookies, res);

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      try {
        await res.body?.cancel();
      } catch {}
      if (!location) {
        return { ok: false, errorCode: 'NETWORK_ERROR', error: 'Drive preview returned an empty redirect.' };
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (res.status === 404) {
      try {
        await res.body?.cancel();
      } catch {}
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        error: 'Google Drive file not found or deleted (404). Please check the link or File ID.',
      };
    }

    if (res.status === 401 || res.status === 403) {
      try {
        await res.body?.cancel();
      } catch {}
      return {
        ok: false,
        errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
        error:
          'Google Drive denied preview access. Set General Access to "Anyone with the link" (Viewer) and try again.',
      };
    }

    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {}
      return {
        ok: false,
        errorCode: 'NETWORK_ERROR',
        error: `Google Drive preview returned HTTP ${res.status}.`,
      };
    }

    const html = (await res.text()).slice(0, 262144);
    const lower = html.toLowerCase();

    if (
      lower.includes('file does not exist') ||
      lower.includes('sorry, the file you have requested does not exist') ||
      lower.includes('in your trash') ||
      lower.includes('page not found')
    ) {
      return {
        ok: false,
        errorCode: 'NOT_FOUND',
        error: 'Google Drive file not found or deleted (404). Please check the link or File ID.',
      };
    }

    if (
      lower.includes('you need access') ||
      lower.includes('request access') ||
      lower.includes('access denied') ||
      lower.includes('<title>google drive: sign-in</title>') ||
      lower.includes('sign in - google accounts') ||
      lower.includes('sign in to continue to google drive')
    ) {
      return {
        ok: false,
        errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
        error:
          'This Google Drive file is private or restricted. Set General Access to "Anyone with the link" (Viewer) and try again.',
      };
    }

    let extractedName: string | null = null;
    const ogMatch = html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']{1,180})["']/i);
    if (ogMatch?.[1]) {
      extractedName = decodeHtmlEntities(ogMatch[1]).trim() || null;
    } else {
      const titleMatch = html.match(/<title>([^<]{1,200})<\/title>/i);
      if (titleMatch?.[1]) {
        const cleaned = decodeHtmlEntities(titleMatch[1])
          .replace(/\s*-\s*Google Drive\s*$/i, '')
          .trim();
        if (cleaned && cleaned.toLowerCase() !== 'google drive') {
          extractedName = cleaned;
        }
      }
    }

    return { ok: true, fileName: extractedName };
  }

  return { ok: false, errorCode: 'NETWORK_ERROR', error: 'Too many redirects from Google Drive preview.' };
}

/**
 * Validates a public Google Drive Thumbnail link ("Anyone with the link — Viewer").
 * Tries multiple public Google Drive image endpoints and falls back to `/preview`
 * so public cover images are not falsely rejected from cloud datacenter IPs.
 */
export async function validateDriveThumbnail(
  rawUrl: string,
  _adminDriveToken?: string,
  _adminIdToken?: string
): Promise<EbookDriveFileCheck> {
  const parsed = parseEbookDriveLink(rawUrl);
  if (!parsed.valid || !parsed.fileId) {
    return {
      ok: false,
      valid: false,
      fileId: null,
      normalizedShareUrl: '',
      fileName: null,
      mimeType: null,
      fileSizeBytes: null,
      accessMode: 'unknown',
      error: parsed.error || 'Invalid Google Drive thumbnail URL.',
      errorCode: parsed.errorCode || 'INVALID_URL',
    };
  }

  const fileId = parsed.fileId;
  const enc = encodeURIComponent(fileId);
  const candidateUrls = [
    `https://drive.google.com/thumbnail?id=${enc}&sz=w800`,
    `https://drive.usercontent.google.com/download?id=${enc}&export=download&confirm=t`,
    `https://drive.google.com/uc?export=view&id=${enc}`,
    `https://lh3.googleusercontent.com/d/${enc}=w800`,
  ];

  let lastErr: { status: number; errorCode: EbookDriveErrorCode; error: string } | null = null;
  let lastMimeError: string | null = null;

  for (const url of candidateUrls) {
    const thumbRes = await fetchPublicDriveResponse(fileId, {
      startUrl: url,
      accept: 'image/*,*/*;q=0.8',
      timeoutMs: 12000,
    });
    if (!thumbRes.ok) {
      const err = thumbRes as { ok: false; status: number; errorCode: EbookDriveErrorCode; error: string };
      lastErr = err;
      continue;
    }

    const { buffer } = await readUpToLimit(thumbRes.response, 65536);
    const ct = thumbRes.response.headers.get('content-type');
    if (isHtmlBuffer(buffer, ct)) {
      lastErr = {
        status: 403,
        errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
        error:
          'Cover image is private or inaccessible. In Google Drive, set General Access to "Anyone with the link" (Viewer) and try again.',
      };
      continue;
    }

    const detectedMime = detectMimeFromMagic(buffer, ct);
    if (!isImageMime(detectedMime)) {
      lastMimeError = detectedMime;
      continue;
    }

    const contentLength = Number(thumbRes.response.headers.get('content-length') || 0);
    return {
      ok: true,
      valid: true,
      fileId,
      normalizedShareUrl: parsed.normalizedShareUrl,
      fileName: parseContentDispositionFilename(thumbRes.response.headers.get('content-disposition')),
      mimeType: detectedMime,
      fileSizeBytes: Number.isFinite(contentLength) && contentLength > 0 ? contentLength : null,
      accessMode: 'public',
    };
  }

  // If image CDN returned a valid non-image file (e.g. a PDF accidentally pasted in cover field), report it
  if (lastMimeError && lastMimeError !== 'application/octet-stream') {
    return {
      ok: false,
      valid: false,
      fileId,
      normalizedShareUrl: parsed.normalizedShareUrl,
      fileName: null,
      mimeType: lastMimeError,
      fileSizeBytes: null,
      accessMode: 'public',
      error: `Cover image link returned "${lastMimeError}" instead of an image (JPG, PNG, WEBP, or GIF).`,
      errorCode: 'UNSUPPORTED_FILE_TYPE',
    };
  }

  // Final fallback: verify public visibility via official Drive /preview page
  const previewProbe = await probePublicDrivePreviewPage(fileId, 12000);
  if (previewProbe.ok) {
    return {
      ok: true,
      valid: true,
      fileId,
      normalizedShareUrl: parsed.normalizedShareUrl,
      fileName: previewProbe.fileName,
      mimeType: 'image/jpeg',
      fileSizeBytes: null,
      accessMode: 'public',
    };
  }

  const previewErr = previewProbe as { ok: false; errorCode: EbookDriveErrorCode; error: string };
  const finalErr = previewErr.errorCode === 'NOT_FOUND' ? previewErr : lastErr || previewErr;
  const clearError =
    finalErr.errorCode === 'PRIVATE_OR_AUTH_REQUIRED'
      ? 'Cover image is private or restricted. In Google Drive, set General Access to "Anyone with the link" (Viewer) and try again.'
      : finalErr.errorCode === 'NOT_FOUND'
      ? 'Cover image not found, deleted, or not publicly accessible on Google Drive. Check the link/File ID and set General Access to "Anyone with the link" (Viewer).'
      : finalErr.error;

  return {
    ok: false,
    valid: false,
    fileId,
    normalizedShareUrl: parsed.normalizedShareUrl,
    fileName: null,
    mimeType: null,
    fileSizeBytes: null,
    accessMode: 'unknown',
    error: clearError,
    errorCode: finalErr.errorCode,
    configurationRequired: false,
  };
}

/**
 * Validates a public Google Drive PDF link ("Anyone with the link — Viewer"),
 * verifies public reachability and %PDF magic bytes, and detects total page count.
 * Zero Google Drive OAuth credentials required.
 */
export async function validateDrivePdf(
  rawUrl: string,
  _adminDriveToken?: string,
  _adminIdToken?: string
): Promise<EbookDriveFileCheck> {
  const parsed = parseEbookDriveLink(rawUrl);
  if (!parsed.valid || !parsed.fileId) {
    return {
      ok: false,
      valid: false,
      fileId: null,
      normalizedShareUrl: '',
      fileName: null,
      mimeType: null,
      fileSizeBytes: null,
      accessMode: 'unknown',
      totalPages: null,
      pageCountSource: 'unavailable',
      error: parsed.error || 'Invalid Google Drive PDF URL.',
      errorCode: parsed.errorCode || 'INVALID_URL',
    };
  }

  const fileId = parsed.fileId;
  const pdfPreviewUrl = buildEbookDrivePdfPreviewUrl(fileId);
  const pdfDownloadUrl = buildEbookDrivePdfDownloadUrl(fileId);

  // Public Google Drive probe (no OAuth required)
  const probeRes = await fetchPublicDriveResponse(fileId, {
    rangeHeader: 'bytes=0-4095',
    accept: 'application/pdf,*/*',
    timeoutMs: 20000,
  });

  const tryPreviewFallback = async (
    fallbackError: { errorCode: EbookDriveErrorCode; error: string },
    dispName: string | null = null
  ): Promise<EbookDriveFileCheck> => {
    if (fallbackError.errorCode !== 'NOT_FOUND' && fallbackError.errorCode !== 'INVALID_URL') {
      const previewProbe = await probePublicDrivePreviewPage(fileId, 15000);
      if (previewProbe.ok) {
        return {
          ok: true,
          valid: true,
          fileId,
          normalizedShareUrl: parsed.normalizedShareUrl,
          pdfPreviewUrl,
          pdfDownloadUrl,
          fileName: previewProbe.fileName || dispName || `Ebook_${fileId.slice(0, 8)}.pdf`,
          mimeType: 'application/pdf',
          fileSizeBytes: null,
          accessMode: 'public',
          totalPages: null,
          pageCountSource: 'unavailable',
        };
      }
      const previewErr = previewProbe as { ok: false; errorCode: EbookDriveErrorCode; error: string };
      if (previewErr.errorCode === 'NOT_FOUND') {
        return {
          ok: false,
          valid: false,
          fileId,
          normalizedShareUrl: parsed.normalizedShareUrl,
          pdfPreviewUrl,
          pdfDownloadUrl,
          fileName: dispName,
          mimeType: null,
          fileSizeBytes: null,
          accessMode: 'unknown',
          totalPages: null,
          pageCountSource: 'unavailable',
          error: previewErr.error,
          errorCode: 'NOT_FOUND',
          configurationRequired: false,
        };
      }
    }

    return {
      ok: false,
      valid: false,
      fileId,
      normalizedShareUrl: parsed.normalizedShareUrl,
      pdfPreviewUrl,
      pdfDownloadUrl,
      fileName: dispName,
      mimeType: null,
      fileSizeBytes: null,
      accessMode: 'unknown',
      totalPages: null,
      pageCountSource: 'unavailable',
      error:
        fallbackError.errorCode === 'PRIVATE_OR_AUTH_REQUIRED'
          ? 'This PDF is private or restricted. In Google Drive, set General Access to "Anyone with the link" (Viewer) and try again.'
          : fallbackError.error,
      errorCode: fallbackError.errorCode,
      configurationRequired: false,
    };
  };

  if (!probeRes.ok) {
    const probeErr = probeRes as { ok: false; status: number; errorCode: EbookDriveErrorCode; error: string };
    return tryPreviewFallback(probeErr);
  }

  const ct = probeRes.response.headers.get('content-type');
  const dispName = parseContentDispositionFilename(probeRes.response.headers.get('content-disposition'));
  const contentRange = probeRes.response.headers.get('content-range');
  const contentLen = probeRes.response.headers.get('content-length');
  let totalSize: number | null = null;
  if (contentRange) {
    const m = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
    if (m?.[1]) totalSize = Number(m[1]);
  } else if (contentLen) {
    const n = Number(contentLen);
    if (Number.isFinite(n) && n > 0) totalSize = n;
  }

  const { buffer: headBuf } = await readUpToLimit(probeRes.response, 65536);
  let probeConfirmedPdf = false;
  if (isHtmlBuffer(headBuf, ct)) {
    const html = headBuf.toString('utf8');
    const confirmForm = parseGoogleDriveConfirmationHtml(html, fileId);
    const lowerHtml = html.toLowerCase();
    if (!confirmForm) {
      if (
        lowerHtml.includes('file does not exist') ||
        lowerHtml.includes('sorry, the file you have requested does not exist') ||
        lowerHtml.includes('in your trash')
      ) {
        return {
          ok: false,
          valid: false,
          fileId,
          normalizedShareUrl: parsed.normalizedShareUrl,
          pdfPreviewUrl,
          pdfDownloadUrl,
          fileName: dispName,
          mimeType: null,
          fileSizeBytes: null,
          accessMode: 'unknown',
          totalPages: null,
          pageCountSource: 'unavailable',
          error: 'Google Drive file not found or deleted (404). Please check the link or File ID.',
          errorCode: 'NOT_FOUND',
          configurationRequired: false,
        };
      }
      return tryPreviewFallback(
        {
          errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
          error:
            'This PDF is private or requires sign-in. In Google Drive, set General Access to "Anyone with the link" (Viewer) and try again.',
        },
        dispName
      );
    }
  } else {
    const magic = detectMimeFromMagic(headBuf, ct);
    if (magic !== 'application/pdf') {
      return {
        ok: false,
        valid: false,
        fileId,
        normalizedShareUrl: parsed.normalizedShareUrl,
        pdfPreviewUrl,
        pdfDownloadUrl,
        fileName: dispName,
        mimeType: magic,
        fileSizeBytes: totalSize,
        accessMode: 'public',
        totalPages: null,
        pageCountSource: 'unavailable',
        error: `Expected a PDF file, but received "${magic}".`,
        errorCode: 'UNSUPPORTED_FILE_TYPE',
      };
    }
    probeConfirmedPdf = true;
  }

  // Fetch full PDF (up to cap) to verify %PDF bytes after confirmation and detect exact page count
  let totalPages: number | null = null;
  let pageCountSource: 'pdf_lib' | 'heuristic' | 'unavailable' = 'unavailable';
  let confirmedName = dispName;

  if (totalSize === null || totalSize <= MAX_EBOOK_PDF_ANALYZE_BYTES || !probeConfirmedPdf) {
    const fullRes = await fetchPublicDriveResponse(fileId, {
      accept: 'application/pdf,*/*',
      timeoutMs: 35000,
    });
    if (!fullRes.ok && !probeConfirmedPdf) {
      const fullErr = fullRes as { ok: false; status: number; errorCode: EbookDriveErrorCode; error: string };
      return tryPreviewFallback(fullErr, dispName);
    }
    if (fullRes.ok) {
      if (!confirmedName) {
        confirmedName = parseContentDispositionFilename(fullRes.response.headers.get('content-disposition'));
      }
      const { buffer: fullBuf, truncated } = await readUpToLimit(fullRes.response, MAX_EBOOK_PDF_ANALYZE_BYTES);
      const magic = detectMimeFromMagic(fullBuf, fullRes.response.headers.get('content-type'));
      if (magic !== 'application/pdf') {
        if (!probeConfirmedPdf) {
          if (isHtmlBuffer(fullBuf, fullRes.response.headers.get('content-type'))) {
            return tryPreviewFallback(
              {
                errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
                error: 'Could not verify direct PDF download; checking public preview access failed.',
              },
              confirmedName
            );
          }
          return {
            ok: false,
            valid: false,
            fileId,
            normalizedShareUrl: parsed.normalizedShareUrl,
            pdfPreviewUrl,
            pdfDownloadUrl,
            fileName: confirmedName,
            mimeType: magic,
            fileSizeBytes: totalSize,
            accessMode: 'unknown',
            totalPages: null,
            pageCountSource: 'unavailable',
            error: `Expected a PDF file, but received "${magic}".`,
            errorCode: 'UNSUPPORTED_FILE_TYPE',
          };
        }
      } else {
        probeConfirmedPdf = true;
        if (totalSize === null && !truncated) totalSize = fullBuf.length;
        if (!truncated) {
          const counted = await detectPdfPageCountFromBuffer(fullBuf);
          totalPages = counted.totalPages;
          pageCountSource = counted.source;
        } else {
          const heuristic = detectPdfPageCountHeuristic(fullBuf);
          totalPages = heuristic;
          pageCountSource = heuristic ? 'heuristic' : 'unavailable';
        }
      }
    }
  }

  if (!probeConfirmedPdf) {
    return tryPreviewFallback(
      {
        errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
        error: 'Could not verify valid PDF content from this Google Drive link.',
      },
      confirmedName
    );
  }

  return {
    ok: true,
    valid: true,
    fileId,
    normalizedShareUrl: parsed.normalizedShareUrl,
    pdfPreviewUrl,
    pdfDownloadUrl,
    fileName: confirmedName || `Ebook_${fileId.slice(0, 8)}.pdf`,
    mimeType: 'application/pdf',
    fileSizeBytes: totalSize,
    accessMode: 'public',
    totalPages,
    pageCountSource,
  };
}

function sanitizeDownloadFilename(raw?: string): string {
  const cleaned = String(raw || 'Nexora-Ebook.pdf')
    .replace(/[\r\n"\\/:*?<>|\x00-\x1f\x7f]/g, '_')
    .trim()
    .slice(0, 120);
  const safeBase = cleaned || 'Nexora-Ebook.pdf';
  return safeBase.toLowerCase().endsWith('.pdf') ? safeBase : `${safeBase}.pdf`;
}

function setSecurePdfHeaders(
  res: ExpressResponse,
  extra: Record<string, string> = {},
  attachmentFilename?: string
): void {
  res.setHeader('Content-Type', 'application/pdf');
  if (attachmentFilename) {
    const safeName = sanitizeDownloadFilename(attachmentFilename);
    const asciiFallback = safeName.replace(/[^\x20-\x7e]/g, '_') || 'Nexora-Ebook.pdf';
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
    );
  } else {
    res.setHeader('Content-Disposition', 'inline');
  }
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'X-Nexora-Preview-Mode, X-Nexora-Preview-Pages, X-Nexora-Total-Pages, Content-Length, Content-Range, Accept-Ranges, Content-Disposition'
  );
  for (const [k, v] of Object.entries(extra)) {
    res.setHeader(k, v);
  }
}

/**
 * Streams a Google Drive PDF through the backend with full HTTP Range support
 * without exposing Drive URLs, File IDs, or OAuth credentials to the caller.
 */
export async function streamDrivePdfToResponse(params: {
  fileId: string;
  rangeHeader?: string;
  adminDriveToken?: string;
  adminIdToken?: string;
  res: ExpressResponse;
  previewPagesLimit?: number | null;
  downloadFilename?: string;
}): Promise<{ ok: true } | { ok: false; status: number; error: string; errorCode: EbookDriveErrorCode }> {
  const { fileId, rangeHeader, adminDriveToken, adminIdToken, res, previewPagesLimit, downloadFilename } = params;
  if (!isValidEbookDriveFileId(fileId)) {
    return { ok: false, status: 400, error: 'Invalid PDF reference.', errorCode: 'INVALID_URL' };
  }

  // If previewPagesLimit is requested (non-entitled student preview), return strictly the first N pages
  const isTruncatedPreview =
    typeof previewPagesLimit === 'number' && Number.isInteger(previewPagesLimit) && previewPagesLimit > 0;

  // Public Google Drive Only Mode — stream directly without OAuth credentials
  const pub = await fetchPublicDriveResponse(fileId, {
    rangeHeader: isTruncatedPreview ? undefined : rangeHeader,
    accept: 'application/pdf,*/*',
    timeoutMs: 30000,
  });
  if (!pub.ok) {
    const pubErr = pub as { ok: false; status: number; errorCode: EbookDriveErrorCode; error: string };
    return {
      ok: false,
      status: pubErr.status,
      error:
        pubErr.errorCode === 'PRIVATE_OR_AUTH_REQUIRED'
          ? 'This PDF is private or restricted on Google Drive. Set General Access to "Anyone with the link" (Viewer) and try again.'
          : pubErr.error,
      errorCode: pubErr.errorCode,
    };
  }
  const upstream: Response = pub.response;

  // Handle preview-only page truncation strictly server-side so students never receive paid pages
  if (isTruncatedPreview) {
    const { buffer, truncated } = await readUpToLimit(upstream, MAX_EBOOK_PDF_ANALYZE_BYTES);
    if (truncated) {
      return {
        ok: false,
        status: 413,
        error: 'Preview is unavailable for files larger than 60 MB.',
        errorCode: 'FILE_TOO_LARGE',
      };
    }
    try {
      const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
      const total = srcDoc.getPageCount();
      const takeCount = Math.max(1, Math.min(total, previewPagesLimit!));
      const previewDoc = await PDFDocument.create();
      const indices = Array.from({ length: takeCount }, (_, i) => i);
      const copied = await previewDoc.copyPages(srcDoc, indices);
      copied.forEach((p) => previewDoc.addPage(p));
      const previewBytes = Buffer.from(await previewDoc.save());

      setSecurePdfHeaders(res, {
        'Content-Length': String(previewBytes.length),
        'X-Nexora-Preview-Mode': 'true',
        'X-Nexora-Preview-Pages': String(takeCount),
        'X-Nexora-Total-Pages': String(total),
      });
      res.status(200).send(previewBytes);
      return { ok: true };
    } catch {
      return {
        ok: false,
        status: 500,
        error: 'Unable to generate safe preview pages for this PDF.',
        errorCode: 'PDF_PARSE_ERROR',
      };
    }
  }

  // Full authenticated streaming pass-through with HTTP Range support
  const extraHeaders: Record<string, string> = {};
  const contentRange = upstream.headers.get('content-range');
  const contentLength = upstream.headers.get('content-length');
  if (contentRange) extraHeaders['Content-Range'] = contentRange;
  if (contentLength) extraHeaders['Content-Length'] = contentLength;

  setSecurePdfHeaders(res, extraHeaders, downloadFilename);
  res.status(upstream.status === 206 ? 206 : 200);

  if (!upstream.body) {
    const ab = await upstream.arrayBuffer();
    res.end(Buffer.from(ab));
    return { ok: true };
  }

  const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
  await new Promise<void>((resolve) => {
    const cleanup = () => {
      try {
        nodeStream.destroy();
      } catch {}
      resolve();
    };
    res.on('close', cleanup);
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else {
        res.end();
      }
      resolve();
    });
    nodeStream.on('end', () => resolve());
    nodeStream.pipe(res);
  });

  return { ok: true };
}

/**
 * Proxies a Drive cover image safely for Admin preview without exposing credentials.
 */
export async function streamDriveThumbnailToResponse(params: {
  fileId: string;
  adminDriveToken?: string;
  adminIdToken?: string;
  res: ExpressResponse;
  width?: number;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { fileId, adminDriveToken, adminIdToken, res, width = 800 } = params;
  if (!isValidEbookDriveFileId(fileId)) {
    return { ok: false, status: 400, error: 'Invalid thumbnail file ID.' };
  }

  const safeW = Math.max(120, Math.min(1600, Math.floor(Number(width) || 800)));
  const pub = await fetchPublicDriveResponse(fileId, {
    startUrl: `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w${safeW}`,
    accept: 'image/*',
    timeoutMs: 15000,
  });
  if (!pub.ok) {
    const pubErr = pub as { ok: false; status: number; errorCode: EbookDriveErrorCode; error: string };
    return { ok: false, status: pubErr.status, error: pubErr.error };
  }
  const { buffer } = await readUpToLimit(pub.response, MAX_EBOOK_THUMBNAIL_BYTES);
  const mime = detectMimeFromMagic(buffer, pub.response.headers.get('content-type'));
  if (!isImageMime(mime) || isHtmlBuffer(buffer, mime)) {
    return { ok: false, status: 403, error: 'Thumbnail is private or not a valid image.' };
  }
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(200).send(buffer);
  return { ok: true };
}
