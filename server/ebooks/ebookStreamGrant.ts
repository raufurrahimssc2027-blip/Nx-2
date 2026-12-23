import crypto from 'node:crypto';
import { isValidEbookDriveFileId } from '../../src/lib/ebookDriveUtils';

/**
 * Short-lived, authenticated-encrypted (AES-256-GCM) download grant tokens for
 * the Firebase-free Google Drive PDF relay (`GET /api/ebooks/drive-pdf/grant`).
 *
 * Why AES-256-GCM instead of plaintext signed tokens:
 * - Prevents tampering/forgery (auth tag verified by GCM before returning data).
 * - Keeps the Google Drive file ID confidential during paid-book previews
 *   (`previewPages > 0`) so inspecting network URLs never reveals the full PDF ID.
 * - Allows the PDF relay to authorize paid-book and preview downloads strictly
 *   in Node.js memory with ZERO Firebase Auth or Firestore requests after the
 *   initial Phase A resolution.
 */

export const DEFAULT_EBOOK_GRANT_TTL_MS = 15 * 60 * 1000; // 15 minutes (previews)
export const FULL_OWNED_EBOOK_GRANT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (entitled full reopens)
export const MAX_PREVIEW_GRANT_TTL_MS = 30 * 60 * 1000;
export const MAX_FULL_GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_EBOOK_GRANT_TOKEN_CHARS = 2048;

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32);

export interface EbookStreamGrantPayload {
  /** Validated Google Drive file ID. */
  fid: string;
  /** E-book Firestore document ID. */
  bid: string;
  /** Authorized caller UID (or 'public' for free books). */
  uid: string;
  /** 0 for full access; positive integer to cap server-trimmed preview pages. */
  prev: number;
  /** Expiration timestamp in Unix milliseconds. */
  exp: number;
}

function deriveKey(overrideSecret?: string | Buffer): Buffer {
  if (overrideSecret) {
    return crypto.createHash('sha256').update(overrideSecret).digest();
  }
  const envSecret =
    (process.env.EBOOK_STREAM_GRANT_SECRET || '').trim() ||
    (process.env.ADMIN_PANEL_SESSION_SECRET || '').trim();
  if (envSecret.length >= 16) {
    return crypto.createHash('sha256').update(`nexora-ebook-grant-v1:${envSecret}`).digest();
  }
  return crypto.createHash('sha256').update(EPHEMERAL_FALLBACK_SECRET).digest();
}

export function createEbookStreamGrant(
  input: {
    fileId: string;
    ebookId: string;
    uid: string;
    previewPages?: number | null;
    ttlMs?: number;
  },
  options?: { secret?: string | Buffer; nowMs?: number }
): { token: string; expiresAtMs: number } {
  const fid = String(input.fileId || '').trim();
  const bid = String(input.ebookId || '').trim();
  const uid = String(input.uid || 'public').trim();
  if (!isValidEbookDriveFileId(fid)) {
    throw new Error('Cannot issue grant for invalid Drive file ID.');
  }
  if (!SAFE_ID_REGEX.test(bid) || !SAFE_ID_REGEX.test(uid)) {
    throw new Error('Cannot issue grant for invalid ebook or user identifier.');
  }
  const rawPrev = Number(input.previewPages || 0);
  const prev = Number.isInteger(rawPrev) && rawPrev > 0 ? Math.min(500, rawPrev) : 0;
  const maxAllowedTtl = prev > 0 ? MAX_PREVIEW_GRANT_TTL_MS : MAX_FULL_GRANT_TTL_MS;
  const defaultTtl = prev > 0 ? DEFAULT_EBOOK_GRANT_TTL_MS : FULL_OWNED_EBOOK_GRANT_TTL_MS;
  const ttlMs = Math.max(10_000, Math.min(maxAllowedTtl, Math.floor(input.ttlMs ?? defaultTtl)));
  const nowMs = options?.nowMs ?? Date.now();
  const exp = nowMs + ttlMs;

  const payload: EbookStreamGrantPayload = { fid, bid, uid, prev, exp };
  const key = deriveKey(options?.secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  const token = `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
  return { token, expiresAtMs: exp };
}

export type VerifyEbookStreamGrantResult =
  | { ok: true; payload: EbookStreamGrantPayload }
  | { ok: false; reason: 'missing' | 'malformed' | 'invalid' | 'expired' };

export function verifyEbookStreamGrant(
  rawToken: unknown,
  options?: { secret?: string | Buffer; nowMs?: number }
): VerifyEbookStreamGrantResult {
  if (typeof rawToken !== 'string') return { ok: false, reason: 'missing' };
  const token = rawToken.trim();
  if (!token) return { ok: false, reason: 'missing' };
  if (token.length > MAX_EBOOK_GRANT_TOKEN_CHARS) return { ok: false, reason: 'malformed' };

  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    return { ok: false, reason: 'malformed' };
  }

  let iv: Buffer;
  let tag: Buffer;
  let ciphertext: Buffer;
  try {
    iv = Buffer.from(parts[1], 'base64url');
    tag = Buffer.from(parts[2], 'base64url');
    ciphertext = Buffer.from(parts[3], 'base64url');
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0 || ciphertext.length > 1024) {
    return { ok: false, reason: 'malformed' };
  }

  let parsed: Partial<EbookStreamGrantPayload>;
  try {
    const key = deriveKey(options?.secret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    parsed = JSON.parse(plaintext) as Partial<EbookStreamGrantPayload>;
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !isValidEbookDriveFileId(parsed.fid) ||
    typeof parsed.bid !== 'string' ||
    !SAFE_ID_REGEX.test(parsed.bid) ||
    typeof parsed.uid !== 'string' ||
    !SAFE_ID_REGEX.test(parsed.uid) ||
    typeof parsed.prev !== 'number' ||
    !Number.isInteger(parsed.prev) ||
    parsed.prev < 0 ||
    parsed.prev > 500 ||
    typeof parsed.exp !== 'number' ||
    !Number.isFinite(parsed.exp)
  ) {
    return { ok: false, reason: 'malformed' };
  }

  const nowMs = options?.nowMs ?? Date.now();
  if (parsed.exp <= nowMs) {
    return { ok: false, reason: 'expired' };
  }

  return {
    ok: true,
    payload: {
      fid: parsed.fid.trim(),
      bid: parsed.bid,
      uid: parsed.uid,
      prev: parsed.prev,
      exp: parsed.exp,
    },
  };
}
