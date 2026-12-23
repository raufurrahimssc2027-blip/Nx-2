import { Readable } from 'node:stream';

const ALLOWED_INPUT_DRIVE_HOSTS = new Set([
  'drive.google.com',
  'drive.usercontent.google.com',
  'docs.google.com',
]);

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

export interface DriveUrlValidationResult {
  valid: boolean;
  fileId: string | null;
  normalizedShareUrl: string;
  directCandidateUrl: string;
  error?: string;
}

export interface DriveConfirmationForm {
  actionUrl: string;
  params: Record<string, string>;
}

export interface DriveApkProbeResult {
  ok: boolean;
  valid: boolean;
  fileId: string | null;
  normalizedShareUrl: string;
  resolvedDownloadUrl: string | null;
  fileName: string | null;
  contentType: string | null;
  contentLength: number | null;
  isApkZipSignature: boolean;
  requiresConfirmationBypass: boolean;
  statusCode?: number;
  error?: string;
  errorCode?:
    | 'INVALID_URL'
    | 'UNSUPPORTED_HOST'
    | 'PRIVATE_OR_LOGIN_REQUIRED'
    | 'NOT_FOUND'
    | 'QUOTA_EXCEEDED'
    | 'HTML_INSTEAD_OF_APK'
    | 'NOT_APK_ZIP'
    | 'NETWORK_ERROR';
}

export function isAllowedGoogleHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (ALLOWED_INPUT_DRIVE_HOSTS.has(lower)) return true;
  if (lower.endsWith('.googleusercontent.com')) return true;
  if (lower.endsWith('.google.com') && (lower.includes('drive') || lower.includes('docs'))) return true;
  return false;
}

export function extractGoogleDriveFileId(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (!isAllowedGoogleHost(parsed.hostname)) return null;

    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{10,120}$/.test(idParam.trim())) {
      return idParam.trim();
    }

    const pathMatch =
      parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,120})/) ||
      parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]{10,120})/);

    if (pathMatch && pathMatch[1]) {
      return pathMatch[1];
    }
  } catch {
    return null;
  }

  return null;
}

export function validateGoogleDriveApkUrl(rawUrl: string): DriveUrlValidationResult {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: '',
      directCandidateUrl: '',
      error: 'Google Drive APK URL is required.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: trimmed,
      directCandidateUrl: '',
      error: 'Invalid URL format. Please paste a full https://drive.google.com/... share link.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: trimmed,
      directCandidateUrl: '',
      error: 'Only HTTPS Google Drive URLs are allowed.',
    };
  }

  if (!ALLOWED_INPUT_DRIVE_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: trimmed,
      directCandidateUrl: '',
      error: 'Only official Google Drive links (drive.google.com / drive.usercontent.google.com) are permitted.',
    };
  }

  const fileId = extractGoogleDriveFileId(trimmed);
  if (!fileId) {
    return {
      valid: false,
      fileId: null,
      normalizedShareUrl: trimmed,
      directCandidateUrl: '',
      error: 'Could not extract Google Drive File ID from this link. Use a file share link like https://drive.google.com/file/d/FILE_ID/view',
    };
  }

  return {
    valid: true,
    fileId,
    normalizedShareUrl: `https://drive.google.com/file/d/${fileId}/view?usp=sharing`,
    directCandidateUrl: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
  };
}

/**
 * Parses Google Drive's large-file virus scan warning HTML form or confirmation anchor.
 */
export function parseGoogleDriveConfirmationHtml(
  html: string,
  fallbackFileId?: string
): DriveConfirmationForm | null {
  if (!html || typeof html !== 'string') return null;

  // 1. Modern Google Drive <form id="download-form" action="...">
  const formMatch =
    html.match(/<form[^>]*id=["']download-form["'][^>]*action=["']([^"']+)["'][^>]*>([\s\S]*?)<\/form>/i) ||
    html.match(/<form[^>]*action=["']([^"']*download[^"']*)["'][^>]*>([\s\S]*?)<\/form>/i);

  if (formMatch) {
    const rawAction = decodeHtmlEntities(formMatch[1]).trim();
    const formBody = formMatch[2] || '';
    const params: Record<string, string> = {};

    const inputRegex = /<input[^>]+>/gi;
    let inputMatch: RegExpExecArray | null;
    while ((inputMatch = inputRegex.exec(formBody)) !== null) {
      const tag = inputMatch[0];
      const nameMatch = tag.match(/name=["']([^"']+)["']/i);
      const valMatch = tag.match(/value=["']([^"']*)["']/i);
      if (nameMatch && nameMatch[1]) {
        params[nameMatch[1]] = valMatch ? decodeHtmlEntities(valMatch[1]) : '';
      }
    }

    if (fallbackFileId && !params.id) {
      params.id = fallbackFileId;
    }
    if (!params.export) {
      params.export = 'download';
    }
    if (!params.confirm) {
      params.confirm = 't';
    }

    const actionUrl = rawAction.startsWith('http')
      ? rawAction
      : `https://drive.usercontent.google.com${rawAction.startsWith('/') ? '' : '/'}${rawAction}`;

    try {
      const u = new URL(actionUrl);
      if (isAllowedGoogleHost(u.hostname) && u.protocol === 'https:') {
        return { actionUrl: `${u.origin}${u.pathname}`, params };
      }
    } catch {
      // ignore invalid form URL
    }
  }

  // 2. Fallback anchor link href="/uc?export=download&amp;confirm=...&amp;id=..."
  const confirmHrefMatch = html.match(/href=["']([^"']*(?:\/uc|\/download)[^"']*confirm=[^"']+)["']/i);
  if (confirmHrefMatch && confirmHrefMatch[1]) {
    const decodedHref = decodeHtmlEntities(confirmHrefMatch[1]);
    const fullHref = decodedHref.startsWith('http')
      ? decodedHref
      : `https://drive.google.com${decodedHref.startsWith('/') ? '' : '/'}${decodedHref}`;
    try {
      const u = new URL(fullHref);
      if (isAllowedGoogleHost(u.hostname) && u.protocol === 'https:') {
        const params: Record<string, string> = {};
        u.searchParams.forEach((v, k) => {
          params[k] = v;
        });
        return { actionUrl: `${u.origin}${u.pathname}`, params };
      }
    } catch {
      // ignore
    }
  }

  // 3. Inline confirm token / uuid fallback
  const confirmTokenMatch = html.match(/[?&]confirm=([a-zA-Z0-9_-]+)/i) || html.match(/name=["']confirm["']\s+value=["']([^"']+)["']/i);
  const uuidMatch = html.match(/[?&]uuid=([a-zA-Z0-9_-]+)/i) || html.match(/name=["']uuid["']\s+value=["']([^"']+)["']/i);
  if ((confirmTokenMatch || uuidMatch) && fallbackFileId) {
    const params: Record<string, string> = {
      id: fallbackFileId,
      export: 'download',
      confirm: confirmTokenMatch ? confirmTokenMatch[1] : 't',
    };
    if (uuidMatch && uuidMatch[1]) {
      params.uuid = uuidMatch[1];
    }
    return {
      actionUrl: 'https://drive.usercontent.google.com/download',
      params,
    };
  }

  return null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function parseContentDispositionFilename(headerVal: string | null): string | null {
  if (!headerVal) return null;
  const utfMatch = headerVal.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utfMatch && utfMatch[1]) {
    try {
      return decodeURIComponent(utfMatch[1]).replace(/["']/g, '');
    } catch {
      return utfMatch[1].replace(/["']/g, '');
    }
  }
  const stdMatch = headerVal.match(/filename=["']?([^"';\n]+)["']?/i);
  return stdMatch && stdMatch[1] ? stdMatch[1].trim() : null;
}

function parseTotalSizeFromHeaders(headers: Headers): number | null {
  const contentRange = headers.get('content-range');
  if (contentRange) {
    const rangeMatch = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
    if (rangeMatch && rangeMatch[1]) {
      const total = Number(rangeMatch[1]);
      if (Number.isFinite(total) && total > 0) return total;
    }
  }
  const contentLength = headers.get('content-length');
  if (contentLength) {
    const len = Number(contentLength);
    if (Number.isFinite(len) && len > 0) return len;
  }
  return null;
}

function mergeSetCookies(existingCookie: string, response: Response): string {
  const cookieMap = new Map<string, string>();
  if (existingCookie) {
    for (const part of existingCookie.split(';')) {
      const eq = part.indexOf('=');
      if (eq > 0) {
        cookieMap.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
      }
    }
  }
  const getSetCookie = (response.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const rawSetCookies = typeof getSetCookie === 'function' ? getSetCookie.call(response.headers) : [];
  const fallbackSingle = response.headers.get('set-cookie');
  const allHeaders = rawSetCookies.length > 0 ? rawSetCookies : fallbackSingle ? [fallbackSingle] : [];

  for (const raw of allHeaders) {
    const firstPair = raw.split(';')[0] || '';
    const eq = firstPair.indexOf('=');
    if (eq > 0) {
      cookieMap.set(firstPair.slice(0, eq).trim(), firstPair.slice(eq + 1).trim());
    }
  }

  return Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

interface InternalResolvedFetch {
  finalUrl: string;
  cookieHeader: string;
  response: Response;
  requiresConfirmationBypass: boolean;
}

async function fetchWithSafeGoogleRedirects(
  startUrl: string,
  options: { rangeHeader?: string; timeoutMs?: number; fileId?: string } = {}
): Promise<InternalResolvedFetch> {
  let currentUrl = startUrl;
  let cookieHeader = '';
  let requiresConfirmationBypass = false;
  const timeoutMs = options.timeoutMs ?? 15000;

  for (let hop = 0; hop < 8; hop++) {
    const parsed = new URL(currentUrl);
    if (parsed.protocol !== 'https:' || !isAllowedGoogleHost(parsed.hostname)) {
      throw new Error(`Blocked redirect to non-Google host: ${parsed.hostname}`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers: Record<string, string> = {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: '*/*',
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
        } catch {
          // ignore
        }
        if (!location) {
          return { finalUrl: currentUrl, cookieHeader, response: res, requiresConfirmationBypass };
        }
        const nextUrl = new URL(location, currentUrl).toString();
        const nextParsed = new URL(nextUrl);
        if (nextParsed.hostname.toLowerCase().includes('accounts.google.com')) {
          return { finalUrl: nextUrl, cookieHeader, response: res, requiresConfirmationBypass };
        }
        currentUrl = nextUrl;
        continue;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && contentType.includes('text/html')) {
        // Read small confirmation page HTML (cap at 256 KB)
        const html = (await res.text()).slice(0, 262144);
        const form = parseGoogleDriveConfirmationHtml(html, options.fileId);
        if (form) {
          requiresConfirmationBypass = true;
          const nextUrlObj = new URL(form.actionUrl);
          Object.entries(form.params).forEach(([k, v]) => {
            nextUrlObj.searchParams.set(k, v);
          });
          currentUrl = nextUrlObj.toString();
          continue;
        }

        // Not a confirmation form: recreate synthetic Response containing html snippet for diagnostics
        const diagnosticRes = new Response(html, {
          status: res.status,
          statusText: res.statusText,
          headers: res.headers,
        });
        return {
          finalUrl: currentUrl,
          cookieHeader,
          response: diagnosticRes,
          requiresConfirmationBypass,
        };
      }

      return {
        finalUrl: currentUrl,
        cookieHeader,
        response: res,
        requiresConfirmationBypass,
      };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  throw new Error('Too many redirects while resolving Google Drive download URL.');
}

async function readFirstChunk(res: Response, maxBytes = 4096): Promise<Buffer> {
  if (!res.body) {
    const ab = await res.arrayBuffer();
    return Buffer.from(ab).subarray(0, maxBytes);
  }
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      chunks.push(Buffer.from(value));
      total += value.byteLength;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }

  return Buffer.concat(chunks).subarray(0, maxBytes);
}

/**
 * Verifies a Google Drive APK link without downloading the full file into memory.
 */
export async function verifyAndResolveGoogleDriveApk(
  rawUrl: string,
  timeoutMs = 15000
): Promise<DriveApkProbeResult> {
  const validation = validateGoogleDriveApkUrl(rawUrl);
  if (!validation.valid || !validation.fileId) {
    return {
      ok: false,
      valid: false,
      fileId: null,
      normalizedShareUrl: validation.normalizedShareUrl,
      resolvedDownloadUrl: null,
      fileName: null,
      contentType: null,
      contentLength: null,
      isApkZipSignature: false,
      requiresConfirmationBypass: false,
      error: validation.error || 'Invalid Google Drive URL.',
      errorCode: 'INVALID_URL',
    };
  }

  const candidateUrls = [
    validation.directCandidateUrl,
    `https://drive.google.com/uc?export=download&id=${encodeURIComponent(validation.fileId)}&confirm=t`,
  ];

  let lastResult: DriveApkProbeResult | null = null;

  for (const candidateUrl of candidateUrls) {
    try {
      const resolved = await fetchWithSafeGoogleRedirects(candidateUrl, {
        rangeHeader: 'bytes=0-4095',
        timeoutMs,
        fileId: validation.fileId,
      });

      const { response, finalUrl, requiresConfirmationBypass } = resolved;
      const statusCode = response.status;
      const contentType = response.headers.get('content-type');
      const fileName = parseContentDispositionFilename(response.headers.get('content-disposition'));
      const contentLength = parseTotalSizeFromHeaders(response.headers);

      if (finalUrl.includes('accounts.google.com') || statusCode === 401 || statusCode === 403) {
        try {
          await response.body?.cancel();
        } catch {}
        return {
          ok: false,
          valid: false,
          fileId: validation.fileId,
          normalizedShareUrl: validation.normalizedShareUrl,
          resolvedDownloadUrl: null,
          fileName,
          contentType,
          contentLength,
          isApkZipSignature: false,
          requiresConfirmationBypass,
          statusCode,
          error:
            'This Google Drive file is private or restricted. Set sharing to "Anyone with the link -> Viewer".',
          errorCode: 'PRIVATE_OR_LOGIN_REQUIRED',
        };
      }

      if (statusCode === 404) {
        try {
          await response.body?.cancel();
        } catch {}
        lastResult = {
          ok: false,
          valid: false,
          fileId: validation.fileId,
          normalizedShareUrl: validation.normalizedShareUrl,
          resolvedDownloadUrl: null,
          fileName,
          contentType,
          contentLength,
          isApkZipSignature: false,
          requiresConfirmationBypass,
          statusCode,
          error: 'Google Drive file not found (404). Verify the File ID and share link.',
          errorCode: 'NOT_FOUND',
        };
        continue;
      }

      if (!response.ok && statusCode !== 206) {
        try {
          await response.body?.cancel();
        } catch {}
        lastResult = {
          ok: false,
          valid: false,
          fileId: validation.fileId,
          normalizedShareUrl: validation.normalizedShareUrl,
          resolvedDownloadUrl: null,
          fileName,
          contentType,
          contentLength,
          isApkZipSignature: false,
          requiresConfirmationBypass,
          statusCode,
          error: `Google Drive returned HTTP ${statusCode}.`,
          errorCode: 'NETWORK_ERROR',
        };
        continue;
      }

      const headBuf = await readFirstChunk(response, 4096);
      const headText = headBuf.toString('utf8', 0, Math.min(headBuf.length, 1024)).toLowerCase();

      if (headText.includes('<!doctype html') || headText.includes('<html')) {
        const isQuota =
          headText.includes('too many users have viewed or downloaded') ||
          headText.includes('quota exceeded');
        const isPrivate =
          headText.includes('you need access') ||
          headText.includes('request access') ||
          headText.includes('sign in');

        return {
          ok: false,
          valid: false,
          fileId: validation.fileId,
          normalizedShareUrl: validation.normalizedShareUrl,
          resolvedDownloadUrl: null,
          fileName,
          contentType,
          contentLength,
          isApkZipSignature: false,
          requiresConfirmationBypass,
          statusCode,
          error: isQuota
            ? 'Google Drive download quota exceeded for this file.'
            : isPrivate
            ? 'Google Drive file requires permission. Set sharing to "Anyone with the link -> Viewer".'
            : 'Google Drive returned an HTML page instead of an APK binary.',
          errorCode: isQuota
            ? 'QUOTA_EXCEEDED'
            : isPrivate
            ? 'PRIVATE_OR_LOGIN_REQUIRED'
            : 'HTML_INSTEAD_OF_APK',
        };
      }

      // Valid Android APKs are ZIP archives starting with PK\x03\x04
      const isApkZipSignature =
        headBuf.length >= 4 &&
        headBuf[0] === 0x50 &&
        headBuf[1] === 0x4b &&
        headBuf[2] === 0x03 &&
        headBuf[3] === 0x04;

      if (!isApkZipSignature) {
        return {
          ok: false,
          valid: false,
          fileId: validation.fileId,
          normalizedShareUrl: validation.normalizedShareUrl,
          resolvedDownloadUrl: finalUrl,
          fileName,
          contentType,
          contentLength,
          isApkZipSignature: false,
          requiresConfirmationBypass,
          statusCode,
          error: 'Downloaded header is not a valid Android APK/ZIP archive (missing PK signature).',
          errorCode: 'NOT_APK_ZIP',
        };
      }

      return {
        ok: true,
        valid: true,
        fileId: validation.fileId,
        normalizedShareUrl: validation.normalizedShareUrl,
        resolvedDownloadUrl: finalUrl,
        fileName: fileName || `nexora-update-${validation.fileId.slice(0, 8)}.apk`,
        contentType: contentType || 'application/vnd.android.package-archive',
        contentLength,
        isApkZipSignature: true,
        requiresConfirmationBypass,
        statusCode,
      };
    } catch (err: any) {
      lastResult = {
        ok: false,
        valid: false,
        fileId: validation.fileId,
        normalizedShareUrl: validation.normalizedShareUrl,
        resolvedDownloadUrl: null,
        fileName: null,
        contentType: null,
        contentLength: null,
        isApkZipSignature: false,
        requiresConfirmationBypass: false,
        error: err?.name === 'AbortError' ? 'Connection to Google Drive timed out.' : err?.message || 'Network error',
        errorCode: 'NETWORK_ERROR',
      };
    }
  }

  return (
    lastResult || {
      ok: false,
      valid: false,
      fileId: validation.fileId,
      normalizedShareUrl: validation.normalizedShareUrl,
      resolvedDownloadUrl: null,
      fileName: null,
      contentType: null,
      contentLength: null,
      isApkZipSignature: false,
      requiresConfirmationBypass: false,
      error: 'Unable to verify Google Drive APK link.',
      errorCode: 'NETWORK_ERROR',
    }
  );
}

/**
 * Opens a streaming pass-through response from Google Drive without loading the APK in memory.
 */
export async function openGoogleDriveApkStream(
  rawUrl: string,
  rangeHeader?: string
): Promise<{
  status: number;
  contentType: string;
  contentLength: string | null;
  contentRange: string | null;
  acceptRanges: string | null;
  fileName: string | null;
  stream: Readable | null;
  error?: string;
}> {
  const validation = validateGoogleDriveApkUrl(rawUrl);
  if (!validation.valid || !validation.fileId) {
    throw new Error(validation.error || 'Invalid Google Drive URL');
  }

  const resolved = await fetchWithSafeGoogleRedirects(validation.directCandidateUrl, {
    rangeHeader,
    timeoutMs: 30000,
    fileId: validation.fileId,
  });

  const { response } = resolved;
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  if ((!response.ok && response.status !== 206) || ct.includes('text/html')) {
    try {
      await response.body?.cancel();
    } catch {}
    return {
      status: response.status === 200 ? 502 : response.status,
      contentType: 'application/json',
      contentLength: null,
      contentRange: null,
      acceptRanges: null,
      fileName: null,
      stream: null,
      error: 'Google Drive file is unavailable, private, or quota-limited.',
    };
  }

  const webStream = response.body;
  const nodeStream = webStream ? Readable.fromWeb(webStream as any) : null;

  return {
    status: response.status,
    contentType: 'application/vnd.android.package-archive',
    contentLength: response.headers.get('content-length'),
    contentRange: response.headers.get('content-range'),
    acceptRanges: response.headers.get('accept-ranges') || 'bytes',
    fileName: parseContentDispositionFilename(response.headers.get('content-disposition')),
    stream: nodeStream,
  };
}
