import crypto from 'node:crypto';
import type { AiMcqSourceType } from '../../src/types';
import {
  parseAndValidateGoogleDriveSourceUrl,
  parseAndValidateLectureSlideSourceUrl,
  type AiMcqDetectedSourceKind,
} from '../../src/lib/centralMcqValidation';
import {
  isAllowedGoogleHost,
  parseGoogleDriveConfirmationHtml,
} from '../appUpdate/driveResolver';

export const MAX_SLIDE_DOWNLOAD_BYTES = 20 * 1024 * 1024; // 20 MB inline limit for Gemini multimodal

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export type DriveSlideErrorCode =
  | 'INVALID_URL'
  | 'PRIVATE_OR_AUTH_REQUIRED'
  | 'DRIVE_OAUTH_SETUP_REQUIRED'
  | 'NOT_FOUND'
  | 'QUOTA_EXCEEDED'
  | 'UNSUPPORTED_FILE_TYPE'
  | 'FILE_TOO_LARGE'
  | 'NETWORK_ERROR';

export interface DriveSlideProbeResult {
  ok: boolean;
  valid: boolean;
  fileId: string | null;
  sourceUrl: string;
  sourceKind: AiMcqDetectedSourceKind | null;
  sourceType: AiMcqSourceType;
  fileName: string | null;
  mimeType: string | null;
  fileSize: number | null;
  accessMode: 'oauth' | 'public' | 'unknown';
  error?: string;
  errorCode?: DriveSlideErrorCode;
}

export interface DownloadedDriveSlideResult {
  buffer: Buffer;
  base64: string;
  mimeType: string;
  textContent?: string;
  fileName: string;
  fileSize: number;
  fileId: string;
  sourceUrl: string;
  sourceType: AiMcqSourceType;
  sourceContentHash: string;
  accessMode: 'oauth' | 'public';
}

export class DriveSlideAccessError extends Error {
  errorCode: DriveSlideErrorCode;
  statusCode: number;

  constructor(message: string, errorCode: DriveSlideErrorCode, statusCode = 400) {
    super(message);
    this.name = 'DriveSlideAccessError';
    this.errorCode = errorCode;
    this.statusCode = statusCode;
  }
}

function parseContentDispositionFilename(headerVal: string | null): string | null {
  if (!headerVal) return null;
  const utfMatch = headerVal.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utfMatch && utfMatch[1]) {
    try {
      return decodeURIComponent(utfMatch[1]).replace(/["']/g, '').trim();
    } catch {
      return utfMatch[1].replace(/["']/g, '').trim();
    }
  }
  const stdMatch = headerVal.match(/filename=["']?([^"';\n]+)["']?/i);
  return stdMatch && stdMatch[1] ? stdMatch[1].trim() : null;
}

function mapMimeToSourceType(
  sourceKind: AiMcqDetectedSourceKind | null,
  mimeType: string | null
): AiMcqSourceType {
  if (sourceKind === 'google_slides') return 'google_slides';
  if (sourceKind === 'google_docs') return 'google_docs';
  const m = (mimeType || '').toLowerCase();
  if (m === 'application/vnd.google-apps.presentation') return 'google_slides';
  if (m === 'application/vnd.google-apps.document') return 'google_docs';
  if (m.includes('pdf')) return 'google_drive_pdf';
  if (m.startsWith('image/')) return 'google_drive_image';
  return 'google_drive_file';
}

function isAllowedDirectDocHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'firebasestorage.googleapis.com' ||
    h === 'storage.googleapis.com' ||
    h.endsWith('.firebasestorage.app') ||
    h.endsWith('.googleusercontent.com')
  );
}

async function probeDirectDocumentUrl(
  rawUrl: string,
  parsed: ReturnType<typeof parseAndValidateLectureSlideSourceUrl>
): Promise<DriveSlideProbeResult> {
  const fileId = parsed.fileId!;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);
  try {
    const u = new URL(parsed.sourceUrl);
    if (!isAllowedDirectDocHost(u.hostname) && !/\.(pdf|png|jpg|jpeg|webp|gif|txt)$/i.test(u.pathname)) {
      return {
        ok: false,
        valid: false,
        fileId: null,
        sourceUrl: parsed.sourceUrl,
        sourceKind: parsed.sourceKind,
        sourceType: 'google_drive_file',
        fileName: null,
        mimeType: null,
        fileSize: null,
        accessMode: 'unknown',
        error: 'অসমর্থিত ডকুমেন্ট হোস্ট।',
        errorCode: 'INVALID_URL',
      };
    }

    const res = await fetch(parsed.sourceUrl, {
      method: 'GET',
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Range: 'bytes=0-4095',
        Accept: 'application/pdf,image/*,text/plain,*/*',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.status === 401 || res.status === 403) {
      try { await res.body?.cancel(); } catch {}
      return {
        ok: false,
        valid: false,
        fileId,
        sourceUrl: parsed.sourceUrl,
        sourceKind: parsed.sourceKind,
        sourceType: 'google_drive_file',
        fileName: null,
        mimeType: null,
        fileSize: null,
        accessMode: 'public',
        error: 'ডকুমেন্ট লিংকটি Private বা অনুমোদন প্রয়োজন।',
        errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
      };
    }
    if (res.status === 404) {
      try { await res.body?.cancel(); } catch {}
      return {
        ok: false,
        valid: false,
        fileId,
        sourceUrl: parsed.sourceUrl,
        sourceKind: parsed.sourceKind,
        sourceType: 'google_drive_file',
        fileName: null,
        mimeType: null,
        fileSize: null,
        accessMode: 'public',
        error: 'স্লাইড বা PDF ফাইলটি পাওয়া যায়নি (404)।',
        errorCode: 'NOT_FOUND',
      };
    }
    if (!res.ok && res.status !== 206) {
      try { await res.body?.cancel(); } catch {}
      return {
        ok: false,
        valid: false,
        fileId,
        sourceUrl: parsed.sourceUrl,
        sourceKind: parsed.sourceKind,
        sourceType: 'google_drive_file',
        fileName: null,
        mimeType: null,
        fileSize: null,
        accessMode: 'public',
        error: `Document server HTTP ${res.status}`,
        errorCode: 'NETWORK_ERROR',
      };
    }

    const ct = res.headers.get('content-type');
    const dispName = parseContentDispositionFilename(res.headers.get('content-disposition'));
    const headBuf = await readStreamUpToLimit(res, 65536);
    if (isHtmlBufferOrType(headBuf, ct)) {
      return {
        ok: false,
        valid: false,
        fileId,
        sourceUrl: parsed.sourceUrl,
        sourceKind: parsed.sourceKind,
        sourceType: 'google_drive_file',
        fileName: dispName,
        mimeType: null,
        fileSize: null,
        accessMode: 'public',
        error: 'লিংকটি কোনো PDF বা স্লাইডের বদলে HTML পেজ ফেরত দিয়েছে।',
        errorCode: 'UNSUPPORTED_FILE_TYPE',
      };
    }

    const mimeType = detectMimeFromBuffer(headBuf, ct, dispName || u.pathname);
    if (!isSupportedGeminiContentMime(mimeType)) {
      return {
        ok: false,
        valid: false,
        fileId,
        sourceUrl: parsed.sourceUrl,
        sourceKind: parsed.sourceKind,
        sourceType: mapMimeToSourceType(parsed.sourceKind, mimeType),
        fileName: dispName,
        mimeType,
        fileSize: null,
        accessMode: 'public',
        error: `সমর্থিত নয় এমন ফাইল ফরম্যাট (${mimeType})।`,
        errorCode: 'UNSUPPORTED_FILE_TYPE',
      };
    }

    const fallbackName = decodeURIComponent(u.pathname.split('/').pop() || `Slide_${fileId.slice(0, 8)}`);
    return {
      ok: true,
      valid: true,
      fileId,
      sourceUrl: parsed.sourceUrl,
      sourceKind: parsed.sourceKind,
      sourceType: mapMimeToSourceType(parsed.sourceKind, mimeType),
      fileName: dispName || fallbackName,
      mimeType,
      fileSize: null,
      accessMode: 'public',
    };
  } catch (err: any) {
    clearTimeout(timer);
    return {
      ok: false,
      valid: false,
      fileId,
      sourceUrl: rawUrl,
      sourceKind: parsed.sourceKind,
      sourceType: 'google_drive_file',
      fileName: null,
      mimeType: null,
      fileSize: null,
      accessMode: 'public',
      error: err?.message || 'Document network probe failed.',
      errorCode: 'NETWORK_ERROR',
    };
  }
}

async function downloadDirectDocumentUrl(
  parsed: ReturnType<typeof parseAndValidateLectureSlideSourceUrl>
): Promise<DownloadedDriveSlideResult> {
  const fileId = parsed.fileId!;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
  try {
    const u = new URL(parsed.sourceUrl);
    if (!isAllowedDirectDocHost(u.hostname) && !/\.(pdf|png|jpg|jpeg|webp|gif|txt)$/i.test(u.pathname)) {
      throw new DriveSlideAccessError('Blocked unsupported direct document host.', 'INVALID_URL', 400);
    }

    const res = await fetch(parsed.sourceUrl, {
      method: 'GET',
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/pdf,image/*,text/plain,*/*',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.status === 401 || res.status === 403) {
      try { await res.body?.cancel(); } catch {}
      throw new DriveSlideAccessError('ডকুমেন্ট লিংকটি Private বা সীমাবদ্ধ।', 'PRIVATE_OR_AUTH_REQUIRED', 403);
    }
    if (res.status === 404) {
      try { await res.body?.cancel(); } catch {}
      throw new DriveSlideAccessError('ফাইলটি পাওয়া যায়নি (404)।', 'NOT_FOUND', 404);
    }
    if (!res.ok) {
      try { await res.body?.cancel(); } catch {}
      throw new DriveSlideAccessError(`Document HTTP ${res.status}`, 'NETWORK_ERROR', res.status);
    }

    const buffer = await readStreamUpToLimit(res, MAX_SLIDE_DOWNLOAD_BYTES);
    if (buffer.length < 16) {
      throw new DriveSlideAccessError('ডাউনলোড করা ফাইলটি খালি।', 'UNSUPPORTED_FILE_TYPE', 422);
    }
    const ct = res.headers.get('content-type');
    if (isHtmlBufferOrType(buffer, ct)) {
      throw new DriveSlideAccessError('লিংকটি ডকুমেন্টের বদলে HTML পেজ ফেরত দিয়েছে।', 'UNSUPPORTED_FILE_TYPE', 415);
    }

    const dispName = parseContentDispositionFilename(res.headers.get('content-disposition'));
    const fallbackName = decodeURIComponent(u.pathname.split('/').pop() || `Slide_${fileId.slice(0, 8)}`);
    const fileName = dispName || fallbackName;
    const mimeType = detectMimeFromBuffer(buffer, ct, fileName);
    if (!isSupportedGeminiContentMime(mimeType)) {
      throw new DriveSlideAccessError(`সমর্থিত নয় এমন ফাইল ফরম্যাট (${mimeType})।`, 'UNSUPPORTED_FILE_TYPE', 415);
    }

    const sourceContentHash = crypto.createHash('sha256').update(buffer).digest('hex');
    return {
      buffer,
      base64: buffer.toString('base64'),
      mimeType,
      textContent: mimeType === 'text/plain' ? buffer.toString('utf8') : undefined,
      fileName,
      fileSize: buffer.length,
      fileId,
      sourceUrl: parsed.sourceUrl,
      sourceType: mapMimeToSourceType(parsed.sourceKind, mimeType),
      sourceContentHash,
      accessMode: 'public',
    };
  } catch (err: any) {
    clearTimeout(timer);
    if (err instanceof DriveSlideAccessError) throw err;
    throw new DriveSlideAccessError(err?.message || 'Document download failed.', 'NETWORK_ERROR', 502);
  }
}

export async function probeLectureSlideSource(
  rawUrl: string,
  driveAccessToken?: string,
  allowDirectDocument = true
): Promise<DriveSlideProbeResult> {
  const parsed = parseAndValidateLectureSlideSourceUrl(rawUrl, {
    allowDirectPdfOrStorageUrl: allowDirectDocument,
  });
  if (parsed.valid && parsed.sourceKind === 'direct_document_url') {
    return probeDirectDocumentUrl(rawUrl, parsed);
  }
  return probeGoogleDriveSlideSource(rawUrl, driveAccessToken);
}

export async function downloadLectureSlideContent(
  rawUrl: string,
  driveAccessToken?: string,
  allowDirectDocument = true
): Promise<DownloadedDriveSlideResult> {
  const parsed = parseAndValidateLectureSlideSourceUrl(rawUrl, {
    allowDirectPdfOrStorageUrl: allowDirectDocument,
  });
  if (parsed.valid && parsed.sourceKind === 'direct_document_url') {
    return downloadDirectDocumentUrl(parsed);
  }
  return downloadGoogleDriveSlideContent(rawUrl, driveAccessToken);
}

function detectMimeFromBuffer(
  buffer: Buffer,
  declaredContentType?: string | null,
  fileName?: string | null
): string {
  if (buffer.length >= 4) {
    if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) {
      return 'application/pdf';
    }
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      return 'image/png';
    }
    if (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return 'image/webp';
    }
    if (buffer.length >= 6 && buffer.toString('ascii', 0, 3) === 'GIF') {
      return 'image/gif';
    }
  }

  const ct = (declaredContentType || '').toLowerCase();
  if (ct.includes('application/pdf')) return 'application/pdf';
  if (ct.includes('image/jpeg') || ct.includes('image/jpg')) return 'image/jpeg';
  if (ct.includes('image/png')) return 'image/png';
  if (ct.includes('image/webp')) return 'image/webp';
  if (ct.includes('image/gif')) return 'image/gif';
  if (ct.includes('text/plain')) return 'text/plain';

  const cleanName = (fileName || '').toLowerCase();
  if (cleanName.endsWith('.pdf')) return 'application/pdf';
  if (cleanName.endsWith('.jpg') || cleanName.endsWith('.jpeg')) return 'image/jpeg';
  if (cleanName.endsWith('.png')) return 'image/png';
  if (cleanName.endsWith('.webp')) return 'image/webp';
  if (cleanName.endsWith('.txt')) return 'text/plain';

  return declaredContentType?.split(';')[0]?.trim() || 'application/octet-stream';
}

function isSupportedGeminiContentMime(mimeType: string): boolean {
  const m = mimeType.toLowerCase();
  return (
    m === 'application/pdf' ||
    m === 'image/jpeg' ||
    m === 'image/png' ||
    m === 'image/webp' ||
    m === 'image/gif' ||
    m === 'text/plain'
  );
}

async function readStreamUpToLimit(res: Response, maxBytes: number): Promise<Buffer> {
  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new DriveSlideAccessError(
        `File exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
        'FILE_TOO_LARGE',
        413
      );
    }
    return Buffer.from(ab);
  }

  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {}
        throw new DriveSlideAccessError(
          `File exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
          'FILE_TOO_LARGE',
          413
        );
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }

  return Buffer.concat(chunks);
}

function isHtmlBufferOrType(buffer: Buffer, contentType: string | null): boolean {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html')) return true;
  const snippet = buffer
    .toString('utf8', 0, Math.min(buffer.length, 512))
    .trimStart()
    .toLowerCase();
  return snippet.startsWith('<!doctype html') || snippet.startsWith('<html');
}

function diagnoseHtmlResponse(html: string): { code: DriveSlideErrorCode; message: string } {
  const lower = html.toLowerCase();
  if (lower.includes('quota exceeded') || lower.includes('too many users have viewed or downloaded')) {
    return {
      code: 'QUOTA_EXCEEDED',
      message: 'Google Drive download quota exceeded for this file. Please try again later or duplicate the file.',
    };
  }
  if (
    lower.includes('you need access') ||
    lower.includes('request access') ||
    lower.includes('sign in') ||
    lower.includes('accounts.google.com')
  ) {
    return {
      code: 'PRIVATE_OR_AUTH_REQUIRED',
      message:
        'এই Google Drive ফাইলটি Private বা সীমাবদ্ধ। ফাইলের শেয়ার সেটিংস "Anyone with the link → Viewer" করুন অথবা "Connect Google Drive" দিয়ে আপনার Drive অ্যাক্সেস অনুমোদন করুন।',
    };
  }
  return {
    code: 'PRIVATE_OR_AUTH_REQUIRED',
    message:
      'Google Drive সরাসরি ফাইলটির বদলে HTML পেজ ফেরত দিয়েছে। ফাইলটি পাবলিক শেয়ার করা আছে কিনা বা সঠিক Drive লিংক দেওয়া হয়েছে কিনা যাচাই করুন।',
  };
}

function mergeSetCookies(existingCookie: string, response: Response): string {
  const cookieMap = new Map<string, string>();
  if (existingCookie) {
    for (const part of existingCookie.split(';')) {
      const eq = part.indexOf('=');
      if (eq > 0) cookieMap.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  }
  const getSetCookie = (response.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const rawSetCookies = typeof getSetCookie === 'function' ? getSetCookie.call(response.headers) : [];
  const fallbackSingle = response.headers.get('set-cookie');
  const allHeaders = rawSetCookies.length > 0 ? rawSetCookies : fallbackSingle ? [fallbackSingle] : [];
  for (const raw of allHeaders) {
    const firstPair = raw.split(';')[0] || '';
    const eq = firstPair.indexOf('=');
    if (eq > 0) cookieMap.set(firstPair.slice(0, eq).trim(), firstPair.slice(eq + 1).trim());
  }
  return Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function fetchPublicGoogleEndpoint(
  startUrl: string,
  options: { fileId: string; rangeHeader?: string; timeoutMs?: number }
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = startUrl;
  let cookieHeader = '';
  const timeoutMs = options.timeoutMs ?? 25000;

  for (let hop = 0; hop < 8; hop++) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:') {
      throw new DriveSlideAccessError('Blocked insecure non-HTTPS redirect.', 'NETWORK_ERROR', 400);
    }
    const lowerHost = parsed.hostname.toLowerCase();
    if (lowerHost.includes('accounts.google.com')) {
      throw new DriveSlideAccessError(
        'এই Google Drive ফাইলটি Private। পাবলিক লিংক ("Anyone with the link → Viewer") দিন অথবা "Connect Google Drive" দিয়ে অনুমোদন করুন।',
        'PRIVATE_OR_AUTH_REQUIRED',
        403
      );
    }
    if (!isAllowedGoogleHost(lowerHost)) {
      throw new DriveSlideAccessError(
        `Blocked redirect to unsupported host: ${parsed.hostname}`,
        'NETWORK_ERROR',
        400
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/pdf,image/*,text/plain,*/*',
      };
      if (cookieHeader) headers.Cookie = cookieHeader;
      if (options.rangeHeader) headers.Range = options.rangeHeader;

      const res = await fetch(currentUrl, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
      clearTimeout(timer);
      cookieHeader = mergeSetCookies(cookieHeader, res);

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        try {
          await res.body?.cancel();
        } catch {}
        if (!location) {
          return { response: res, finalUrl: currentUrl };
        }
        const nextUrl = new URL(location, currentUrl).toString();
        const nextHost = new URL(nextUrl).hostname.toLowerCase();
        if (nextHost.includes('accounts.google.com')) {
          throw new DriveSlideAccessError(
            'এই Google Drive ফাইলটি Private। পাবলিক লিংক ("Anyone with the link → Viewer") দিন অথবা "Connect Google Drive" দিয়ে অনুমোদন করুন।',
            'PRIVATE_OR_AUTH_REQUIRED',
            403
          );
        }
        currentUrl = nextUrl;
        continue;
      }

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && ct.includes('text/html') && !options.rangeHeader) {
        const html = (await res.text()).slice(0, 262144);
        const form = parseGoogleDriveConfirmationHtml(html, options.fileId);
        if (form) {
          const nextUrlObj = new URL(form.actionUrl);
          Object.entries(form.params).forEach(([k, v]) => nextUrlObj.searchParams.set(k, v));
          currentUrl = nextUrlObj.toString();
          continue;
        }
        const diag = diagnoseHtmlResponse(html);
        throw new DriveSlideAccessError(diag.message, diag.code, diag.code === 'QUOTA_EXCEEDED' ? 429 : 403);
      }

      return { response: res, finalUrl: currentUrl };
    } catch (err: any) {
      clearTimeout(timer);
      if (err instanceof DriveSlideAccessError) throw err;
      throw new DriveSlideAccessError(
        err?.name === 'AbortError'
          ? 'Google Drive সংযোগে সময়সীমা অতিক্রম করেছে।'
          : err?.message || 'Google Drive থেকে ফাইল আনতে নেটওয়ার্ক সমস্যা হয়েছে।',
        'NETWORK_ERROR',
        502
      );
    }
  }

  throw new DriveSlideAccessError('Too many redirects from Google Drive.', 'NETWORK_ERROR', 502);
}

async function fetchDriveMetadataWithOAuth(
  fileId: string,
  driveAccessToken: string
): Promise<{ id: string; name: string; mimeType: string; size: number | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?fields=id,name,mimeType,size&supportsAllDrives=true`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${driveAccessToken}`,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const apiReason = json?.error?.errors?.[0]?.reason || '';
      const apiMsg = json?.error?.message || `Google Drive API HTTP ${res.status}`;
      if (res.status === 401) {
        throw new DriveSlideAccessError(
          'Google Drive OAuth টোকেনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় "Connect Google Drive" এ ক্লিক করুন।',
          'PRIVATE_OR_AUTH_REQUIRED',
          401
        );
      }
      if (res.status === 403) {
        if (apiReason === 'accessNotConfigured' || apiMsg.toLowerCase().includes('has not been used in project')) {
          throw new DriveSlideAccessError(
            'Google Drive API এই প্রজেক্টে সক্রিয় করা হয়নি। Google Cloud Console-এ Drive API সক্রিয় করুন অথবা ফাইলটি "Anyone with the link → Viewer" হিসেবে শেয়ার করুন।',
            'DRIVE_OAUTH_SETUP_REQUIRED',
            403
          );
        }
        throw new DriveSlideAccessError(
          `Private Google Drive ফাইলে অনুমতি নেই (${apiMsg})। আপনার Google অ্যাকাউন্টের রিড পারমিশন যাচাই করুন।`,
          'PRIVATE_OR_AUTH_REQUIRED',
          403
        );
      }
      if (res.status === 404) {
        throw new DriveSlideAccessError(
          'Google Drive ফাইলটি পাওয়া যায়নি (404) অথবা আপনার অ্যাকাউন্টে দেখার অনুমতি নেই।',
          'NOT_FOUND',
          404
        );
      }
      throw new DriveSlideAccessError(apiMsg, 'NETWORK_ERROR', res.status);
    }

    const parsedSize = json?.size !== undefined ? Number(json.size) : null;
    return {
      id: String(json.id || fileId),
      name: String(json.name || `Drive_File_${fileId.slice(0, 8)}`),
      mimeType: String(json.mimeType || 'application/octet-stream'),
      size: parsedSize !== null && Number.isFinite(parsedSize) ? parsedSize : null,
    };
  } catch (err: any) {
    clearTimeout(timer);
    if (err instanceof DriveSlideAccessError) throw err;
    throw new DriveSlideAccessError(
      err?.name === 'AbortError'
        ? 'Google Drive API request timed out.'
        : err?.message || 'Failed to read Google Drive file metadata.',
      'NETWORK_ERROR',
      502
    );
  }
}

function buildPublicDownloadCandidates(
  fileId: string,
  sourceKind: AiMcqDetectedSourceKind | null
): Array<{ url: string; fallbackMime: string }> {
  if (sourceKind === 'google_slides') {
    return [
      {
        url: `https://docs.google.com/presentation/d/${encodeURIComponent(fileId)}/export/pdf`,
        fallbackMime: 'application/pdf',
      },
      {
        url: `https://docs.google.com/presentation/d/${encodeURIComponent(fileId)}/export/txt`,
        fallbackMime: 'text/plain',
      },
    ];
  }
  if (sourceKind === 'google_docs') {
    return [
      {
        url: `https://docs.google.com/document/d/${encodeURIComponent(fileId)}/export?format=pdf`,
        fallbackMime: 'application/pdf',
      },
      {
        url: `https://docs.google.com/document/d/${encodeURIComponent(fileId)}/export?format=txt`,
        fallbackMime: 'text/plain',
      },
    ];
  }
  return [
    {
      url: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
      fallbackMime: 'application/pdf',
    },
    {
      url: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}&confirm=t`,
      fallbackMime: 'application/pdf',
    },
  ];
}

/**
 * Validates URL and verifies accessibility & metadata BEFORE queuing an AI generation job.
 */
export async function probeGoogleDriveSlideSource(
  rawUrl: string,
  driveAccessToken?: string
): Promise<DriveSlideProbeResult> {
  const parsed = parseAndValidateGoogleDriveSourceUrl(rawUrl);
  if (!parsed.valid || !parsed.fileId) {
    return {
      ok: false,
      valid: false,
      fileId: null,
      sourceUrl: parsed.sourceUrl,
      sourceKind: parsed.sourceKind,
      sourceType: 'google_drive_file',
      fileName: null,
      mimeType: null,
      fileSize: null,
      accessMode: 'unknown',
      error: parsed.error || 'Invalid Google Drive URL.',
      errorCode: 'INVALID_URL',
    };
  }

  const fileId = parsed.fileId;
  const cleanOAuthToken = (driveAccessToken || '').trim();

  // 1. If OAuth token is provided, verify directly via Google Drive v3 API
  if (cleanOAuthToken) {
    try {
      const meta = await fetchDriveMetadataWithOAuth(fileId, cleanOAuthToken);
      const sourceType = mapMimeToSourceType(parsed.sourceKind, meta.mimeType);
      const isGoogleDocOrSlide =
        meta.mimeType === 'application/vnd.google-apps.presentation' ||
        meta.mimeType === 'application/vnd.google-apps.document' ||
        meta.mimeType === 'application/vnd.google-apps.spreadsheet';

      if (meta.size !== null && meta.size > MAX_SLIDE_DOWNLOAD_BYTES && !isGoogleDocOrSlide) {
        return {
          ok: false,
          valid: false,
          fileId,
          sourceUrl: parsed.sourceUrl,
          sourceKind: parsed.sourceKind,
          sourceType,
          fileName: meta.name,
          mimeType: meta.mimeType,
          fileSize: meta.size,
          accessMode: 'oauth',
          error: `ফাইলটির সাইজ ${Math.round(meta.size / (1024 * 1024))} MB, যা সর্বোচ্চ ২০ MB সীমার চেয়ে বেশি।`,
          errorCode: 'FILE_TOO_LARGE',
        };
      }

      if (!isGoogleDocOrSlide && !isSupportedGeminiContentMime(meta.mimeType)) {
        return {
          ok: false,
          valid: false,
          fileId,
          sourceUrl: parsed.sourceUrl,
          sourceKind: parsed.sourceKind,
          sourceType,
          fileName: meta.name,
          mimeType: meta.mimeType,
          fileSize: meta.size,
          accessMode: 'oauth',
          error: `সমর্থিত নয় এমন ফাইল ফরম্যাট (${meta.mimeType})। অনুগ্রহ করে Google Slides, Google Docs, PDF বা ছবি (PNG/JPG/WEBP) লিংক দিন।`,
          errorCode: 'UNSUPPORTED_FILE_TYPE',
        };
      }

      return {
        ok: true,
        valid: true,
        fileId,
        sourceUrl: parsed.sourceUrl,
        sourceKind: parsed.sourceKind,
        sourceType,
        fileName: meta.name,
        mimeType: meta.mimeType,
        fileSize: meta.size,
        accessMode: 'oauth',
      };
    } catch (err: any) {
      if (err instanceof DriveSlideAccessError) {
        // Only fall through to public probe if token simply lacks setup/expired? No — surface clear auth error if user supplied a token unless public succeeds? Wait: if OAuth failed because Drive API not configured on project, try public fallback cleanly!
        if (err.errorCode !== 'DRIVE_OAUTH_SETUP_REQUIRED') {
          return {
            ok: false,
            valid: false,
            fileId,
            sourceUrl: parsed.sourceUrl,
            sourceKind: parsed.sourceKind,
            sourceType: mapMimeToSourceType(parsed.sourceKind, null),
            fileName: null,
            mimeType: null,
            fileSize: null,
            accessMode: 'oauth',
            error: err.message,
            errorCode: err.errorCode,
          };
        }
      }
    }
  }

  // 2. Public probe via ranged GET / export check
  const candidates = buildPublicDownloadCandidates(fileId, parsed.sourceKind);
  let lastError: { error: string; code: DriveSlideErrorCode } = {
    error: 'Google Drive ফাইলটি যাচাই করা যায়নি।',
    code: 'NETWORK_ERROR',
  };

  for (const candidate of candidates) {
    try {
      const { response } = await fetchPublicGoogleEndpoint(candidate.url, {
        fileId,
        rangeHeader: parsed.sourceKind === 'google_drive_file' ? 'bytes=0-4095' : undefined,
        timeoutMs: 18000,
      });

      if (response.status === 401 || response.status === 403) {
        try {
          await response.body?.cancel();
        } catch {}
        return {
          ok: false,
          valid: false,
          fileId,
          sourceUrl: parsed.sourceUrl,
          sourceKind: parsed.sourceKind,
          sourceType: mapMimeToSourceType(parsed.sourceKind, null),
          fileName: null,
          mimeType: null,
          fileSize: null,
          accessMode: 'public',
          error:
            'এই Google Drive ফাইলটি Private। ফাইলের শেয়ার সেটিংস "Anyone with the link → Viewer" করুন অথবা "Connect Google Drive" দিয়ে অনুমোদন করুন।',
          errorCode: 'PRIVATE_OR_AUTH_REQUIRED',
        };
      }

      if (response.status === 404) {
        try {
          await response.body?.cancel();
        } catch {}
        lastError = {
          error: 'Google Drive ফাইলটি পাওয়া যায়নি (404)। লিংক ও File ID যাচাই করুন।',
          code: 'NOT_FOUND',
        };
        continue;
      }

      if (!response.ok && response.status !== 206) {
        try {
          await response.body?.cancel();
        } catch {}
        lastError = {
          error: `Google Drive HTTP ${response.status} (${response.statusText})`,
          code: 'NETWORK_ERROR',
        };
        continue;
      }

      const ct = response.headers.get('content-type');
      const dispName = parseContentDispositionFilename(response.headers.get('content-disposition'));
      const contentRange = response.headers.get('content-range');
      const contentLengthHeader = response.headers.get('content-length');
      let totalSize: number | null = null;
      if (contentRange) {
        const m = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
        if (m?.[1]) totalSize = Number(m[1]);
      } else if (contentLengthHeader) {
        const n = Number(contentLengthHeader);
        if (Number.isFinite(n) && n > 0) totalSize = n;
      }

      // Read first small chunk to check magic bytes / HTML login vs valid document
      const headBuf = await readStreamUpToLimit(response, parsed.sourceKind === 'google_drive_file' ? 65536 : MAX_SLIDE_DOWNLOAD_BYTES);
      if (isHtmlBufferOrType(headBuf, ct)) {
        const htmlSnippet = headBuf.toString('utf8', 0, Math.min(headBuf.length, 65536));
        const form = parseGoogleDriveConfirmationHtml(htmlSnippet, fileId);
        if (form) {
          // Confirmation form means the public file IS reachable (large file virus warning)!
          return {
            ok: true,
            valid: true,
            fileId,
            sourceUrl: parsed.sourceUrl,
            sourceKind: parsed.sourceKind,
            sourceType: mapMimeToSourceType(parsed.sourceKind, 'application/pdf'),
            fileName: dispName || `Drive_File_${fileId.slice(0, 8)}.pdf`,
            mimeType: 'application/pdf',
            fileSize: totalSize,
            accessMode: 'public',
          };
        }
        const diag = diagnoseHtmlResponse(htmlSnippet);
        lastError = { error: diag.message, code: diag.code };
        if (diag.code === 'PRIVATE_OR_AUTH_REQUIRED' || diag.code === 'QUOTA_EXCEEDED') {
          return {
            ok: false,
            valid: false,
            fileId,
            sourceUrl: parsed.sourceUrl,
            sourceKind: parsed.sourceKind,
            sourceType: mapMimeToSourceType(parsed.sourceKind, null),
            fileName: dispName,
            mimeType: null,
            fileSize: null,
            accessMode: 'public',
            error: diag.message,
            errorCode: diag.code,
          };
        }
        continue;
      }

      const detectedMime = detectMimeFromBuffer(headBuf, ct || candidate.fallbackMime, dispName);
      if (!isSupportedGeminiContentMime(detectedMime)) {
        return {
          ok: false,
          valid: false,
          fileId,
          sourceUrl: parsed.sourceUrl,
          sourceKind: parsed.sourceKind,
          sourceType: mapMimeToSourceType(parsed.sourceKind, detectedMime),
          fileName: dispName,
          mimeType: detectedMime,
          fileSize: totalSize,
          accessMode: 'public',
          error: `সমর্থিত নয় এমন ফাইল ফরম্যাট (${detectedMime})। অনুগ্রহ করে Google Slides, Google Docs, PDF বা ছবি লিংক ব্যবহার করুন।`,
          errorCode: 'UNSUPPORTED_FILE_TYPE',
        };
      }

      if (totalSize !== null && totalSize > MAX_SLIDE_DOWNLOAD_BYTES && parsed.sourceKind === 'google_drive_file') {
        return {
          ok: false,
          valid: false,
          fileId,
          sourceUrl: parsed.sourceUrl,
          sourceKind: parsed.sourceKind,
          sourceType: mapMimeToSourceType(parsed.sourceKind, detectedMime),
          fileName: dispName,
          mimeType: detectedMime,
          fileSize: totalSize,
          accessMode: 'public',
          error: `ফাইলটির সাইজ ${Math.round(totalSize / (1024 * 1024))} MB, যা সর্বোচ্চ ২০ MB সীমার চেয়ে বেশি।`,
          errorCode: 'FILE_TOO_LARGE',
        };
      }

      const defaultExt = detectedMime === 'application/pdf' ? '.pdf' : detectedMime === 'text/plain' ? '.txt' : '';
      const defaultName =
        parsed.sourceKind === 'google_slides'
          ? `Google_Slides_${fileId.slice(0, 8)}${defaultExt}`
          : parsed.sourceKind === 'google_docs'
          ? `Google_Doc_${fileId.slice(0, 8)}${defaultExt}`
          : `Drive_Slide_${fileId.slice(0, 8)}${defaultExt}`;

      return {
        ok: true,
        valid: true,
        fileId,
        sourceUrl: parsed.sourceUrl,
        sourceKind: parsed.sourceKind,
        sourceType: mapMimeToSourceType(parsed.sourceKind, detectedMime),
        fileName: dispName || defaultName,
        mimeType: detectedMime,
        fileSize: totalSize ?? (parsed.sourceKind !== 'google_drive_file' ? headBuf.length : null),
        accessMode: 'public',
      };
    } catch (err: any) {
      if (err instanceof DriveSlideAccessError) {
        lastError = { error: err.message, code: err.errorCode };
      } else {
        lastError = { error: err?.message || 'Network error', code: 'NETWORK_ERROR' };
      }
    }
  }

  return {
    ok: false,
    valid: false,
    fileId,
    sourceUrl: parsed.sourceUrl,
    sourceKind: parsed.sourceKind,
    sourceType: mapMimeToSourceType(parsed.sourceKind, null),
    fileName: null,
    mimeType: null,
    fileSize: null,
    accessMode: 'public',
    error: lastError.error,
    errorCode: lastError.code,
  };
}

/**
 * Downloads the validated Google Drive / Slides / Docs content into a bounded Buffer for Gemini analysis.
 */
export async function downloadGoogleDriveSlideContent(
  rawUrl: string,
  driveAccessToken?: string
): Promise<DownloadedDriveSlideResult> {
  const parsed = parseAndValidateGoogleDriveSourceUrl(rawUrl);
  if (!parsed.valid || !parsed.fileId) {
    throw new DriveSlideAccessError(parsed.error || 'Invalid Google Drive URL.', 'INVALID_URL', 400);
  }

  const fileId = parsed.fileId;
  const cleanToken = (driveAccessToken || '').trim();

  // 1. Authorized Google Drive OAuth flow for private/workspace files
  if (cleanToken) {
    try {
      const meta = await fetchDriveMetadataWithOAuth(fileId, cleanToken);
      const isGoogleWorkspaceDoc =
        meta.mimeType === 'application/vnd.google-apps.presentation' ||
        meta.mimeType === 'application/vnd.google-apps.document' ||
        meta.mimeType === 'application/vnd.google-apps.spreadsheet';

      const downloadAttempts: Array<{ url: string; expectedMime: string }> = isGoogleWorkspaceDoc
        ? [
            {
              url: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
                fileId
              )}/export?mimeType=application/pdf`,
              expectedMime: 'application/pdf',
            },
            {
              url: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
                fileId
              )}/export?mimeType=text/plain`,
              expectedMime: 'text/plain',
            },
          ]
        : [
            {
              url: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
                fileId
              )}?alt=media&supportsAllDrives=true`,
              expectedMime: meta.mimeType,
            },
          ];

      for (const attempt of downloadAttempts) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 35000);
        try {
          const res = await fetch(attempt.url, {
            method: 'GET',
            headers: { Authorization: `Bearer ${cleanToken}` },
            signal: controller.signal,
          });
          clearTimeout(timer);

          if (!res.ok) {
            try {
              await res.body?.cancel();
            } catch {}
            continue;
          }

          const buffer = await readStreamUpToLimit(res, MAX_SLIDE_DOWNLOAD_BYTES);
          if (buffer.length < 16) continue;
          const mimeType = detectMimeFromBuffer(
            buffer,
            res.headers.get('content-type') || attempt.expectedMime,
            meta.name
          );
          if (!isSupportedGeminiContentMime(mimeType)) {
            throw new DriveSlideAccessError(
              `সমর্থিত নয় এমন ফাইল ফরম্যাট (${mimeType})।`,
              'UNSUPPORTED_FILE_TYPE',
              415
            );
          }

          const sourceContentHash = crypto.createHash('sha256').update(buffer).digest('hex');
          return {
            buffer,
            base64: buffer.toString('base64'),
            mimeType,
            textContent: mimeType === 'text/plain' ? buffer.toString('utf8') : undefined,
            fileName: meta.name,
            fileSize: buffer.length,
            fileId,
            sourceUrl: parsed.sourceUrl,
            sourceType: mapMimeToSourceType(parsed.sourceKind, mimeType),
            sourceContentHash,
            accessMode: 'oauth',
          };
        } catch (err: any) {
          clearTimeout(timer);
          if (err instanceof DriveSlideAccessError && err.errorCode === 'FILE_TOO_LARGE') {
            // Try next fallback (e.g. text/plain export if PDF export exceeded 20 MB)
            continue;
          }
          throw err;
        }
      }
    } catch (err: any) {
      if (err instanceof DriveSlideAccessError && err.errorCode !== 'DRIVE_OAUTH_SETUP_REQUIRED') {
        throw err;
      }
      // If DRIVE_OAUTH_SETUP_REQUIRED, continue below to try public download
    }
  }

  // 2. Public Download / Export Flow
  const candidates = buildPublicDownloadCandidates(fileId, parsed.sourceKind);
  let lastError: DriveSlideAccessError | null = null;

  for (const candidate of candidates) {
    try {
      const { response } = await fetchPublicGoogleEndpoint(candidate.url, {
        fileId,
        timeoutMs: 35000,
      });

      if (response.status === 401 || response.status === 403) {
        try {
          await response.body?.cancel();
        } catch {}
        throw new DriveSlideAccessError(
          'এই Google Drive ফাইলটি Private। ফাইলের শেয়ার সেটিংস "Anyone with the link → Viewer" করুন অথবা "Connect Google Drive" দিয়ে অনুমোদন করুন।',
          'PRIVATE_OR_AUTH_REQUIRED',
          403
        );
      }
      if (response.status === 404) {
        try {
          await response.body?.cancel();
        } catch {}
        lastError = new DriveSlideAccessError(
          'Google Drive ফাইলটি পাওয়া যায়নি (404)।',
          'NOT_FOUND',
          404
        );
        continue;
      }
      if (!response.ok) {
        try {
          await response.body?.cancel();
        } catch {}
        lastError = new DriveSlideAccessError(
          `Google Drive returned HTTP ${response.status}`,
          'NETWORK_ERROR',
          response.status
        );
        continue;
      }

      const buffer = await readStreamUpToLimit(response, MAX_SLIDE_DOWNLOAD_BYTES);
      if (buffer.length < 16) {
        lastError = new DriveSlideAccessError('ডাউনলোড করা ফাইলটি খালি।', 'UNSUPPORTED_FILE_TYPE', 422);
        continue;
      }

      const ct = response.headers.get('content-type');
      if (isHtmlBufferOrType(buffer, ct)) {
        const diag = diagnoseHtmlResponse(buffer.toString('utf8', 0, Math.min(buffer.length, 65536)));
        throw new DriveSlideAccessError(diag.message, diag.code, diag.code === 'QUOTA_EXCEEDED' ? 429 : 403);
      }

      const dispName = parseContentDispositionFilename(response.headers.get('content-disposition'));
      const mimeType = detectMimeFromBuffer(buffer, ct || candidate.fallbackMime, dispName);
      if (!isSupportedGeminiContentMime(mimeType)) {
        throw new DriveSlideAccessError(
          `সমর্থিত নয় এমন ফাইল ফরম্যাট (${mimeType})। অনুগ্রহ করে PDF, Google Slides, Google Docs বা ছবি লিংক ব্যবহার করুন।`,
          'UNSUPPORTED_FILE_TYPE',
          415
        );
      }

      const defaultExt = mimeType === 'application/pdf' ? '.pdf' : mimeType === 'text/plain' ? '.txt' : '';
      const fileName =
        dispName ||
        (parsed.sourceKind === 'google_slides'
          ? `Google_Slides_${fileId.slice(0, 8)}${defaultExt}`
          : parsed.sourceKind === 'google_docs'
          ? `Google_Doc_${fileId.slice(0, 8)}${defaultExt}`
          : `Drive_Slide_${fileId.slice(0, 8)}${defaultExt}`);

      const sourceContentHash = crypto.createHash('sha256').update(buffer).digest('hex');

      return {
        buffer,
        base64: buffer.toString('base64'),
        mimeType,
        textContent: mimeType === 'text/plain' ? buffer.toString('utf8') : undefined,
        fileName,
        fileSize: buffer.length,
        fileId,
        sourceUrl: parsed.sourceUrl,
        sourceType: mapMimeToSourceType(parsed.sourceKind, mimeType),
        sourceContentHash,
        accessMode: 'public',
      };
    } catch (err: any) {
      if (err instanceof DriveSlideAccessError) {
        lastError = err;
        if (err.errorCode === 'PRIVATE_OR_AUTH_REQUIRED' || err.errorCode === 'QUOTA_EXCEEDED') {
          throw err;
        }
        continue;
      }
      lastError = new DriveSlideAccessError(
        err?.message || 'Google Drive download failed.',
        'NETWORK_ERROR',
        502
      );
    }
  }

  throw (
    lastError ||
    new DriveSlideAccessError('Google Drive থেকে স্লাইড ফাইলটি ডাউনলোড করা যায়নি।', 'NETWORK_ERROR', 502)
  );
}
