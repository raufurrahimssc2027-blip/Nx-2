/**
 * 100% Firebase-free E-Book reader data & local storage layer (Phase B).
 *
 * CRITICAL INVARIANT:
 * This module MUST NEVER import `firebase/*`, `./firebase`, `./ebookService`,
 * `./studentEbookService`, or `./appUpdateService`.
 *
 * After Phase A retrieves minimum book metadata and the Google Drive reference
 * (or short-lived sealed relay grant for paid/preview books), the reader calls
 * ONLY this module:
 * - IndexedDB PDF blob caching (`nexora_ebook_pdf_cache_v1`)
 * - Firebase-free Google Drive PDF download relay (`/api/ebooks/drive-pdf/*`)
 * - On-device `localStorage` reading progress, bookmarks, and session history
 */

import { buildApiUrl } from './apiConfig';
import {
  buildEbookDrivePdfDownloadUrl,
  buildEbookDriveThumbnailUrl,
  buildEbookReadingProgressId,
  buildUserBookId,
  isValidEbookDriveFileId,
  parseEbookDriveLink,
} from './ebookDriveUtils';
import {
  parseDocumentEmbedUrl,
  resolveEbookSlideEmbed,
} from './driveDocumentUrl';

export { resolveEbookSlideEmbed };
import {
  buildEbookPdfCacheKey,
  clearCachedDriveSourceIdb,
  clearCachedOwnedBooksIdbForUser,
  clearEbookPdfCacheForBook,
  clearPaidDriveSourcesIdbForUser,
  getCachedCatalogBookIdb,
  getCachedCatalogBooksIdb,
  getCachedDriveSourceIdb,
  getCachedEbookPdf,
  getCachedOwnedBooksIdb,
  getLatestCachedEbookPdfForBook,
  hasCachedEbookPdf,
  setCachedCatalogBooksIdb,
  setCachedDriveSourceIdb,
  setCachedEbookPdf,
  setCachedOwnedBooksIdb,
  upsertCachedCatalogBookIdb,
  type CachedEbookPdfEntry,
} from './ebookPdfCache';
import type {
  Ebook,
  EbookBookmark,
  EbookReadingProgress,
  EbookReadingSession,
  UserBook,
} from '../types/ebook';

const LOCAL_CATALOG_STORAGE_KEY = 'nx_eb_catalog_v1';
const LOCAL_USER_BOOKS_STORAGE_PREFIX = 'nx_eb_owned_v1_';
const PROGRESS_STORAGE_PREFIX = 'nx_eb_progress_v1_';
const BOOKMARKS_STORAGE_PREFIX = 'nx_eb_bookmarks_v1_';
const SESSIONS_STORAGE_PREFIX = 'nx_eb_sessions_v1_';
const DRIVE_URL_CACHE_PREFIX = 'nx_eb_url_cache_v1_';
const MAX_LOCAL_SESSIONS = 50;
const SAFE_DRIVE_URL_REGEX = /^https:\/\/(drive|docs)\.google\.com|^https:\/\/drive\.usercontent\.google\.com/i;

export interface EbookClassBatchEntry {
  id: string;
  name: string;
}

/**
 * Returns the deduplicated ordered list of Class/Batch assignments for an e-book.
 */
export function getEbookClassBatchList(
  book: Pick<Ebook, 'classBatchId' | 'classBatchName' | 'classBatchIds' | 'classBatchNames'>
): EbookClassBatchEntry[] {
  const seen = new Set<string>();
  const list: EbookClassBatchEntry[] = [];

  const push = (rawId: unknown, rawName: unknown) => {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id || seen.has(id)) return;
    seen.add(id);
    const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : id;
    list.push({ id, name });
  };

  if (book.classBatchId) {
    push(book.classBatchId, book.classBatchName || book.classBatchId);
  }
  if (Array.isArray(book.classBatchIds)) {
    for (let i = 0; i < book.classBatchIds.length; i++) {
      const nameCandidate = Array.isArray(book.classBatchNames) ? book.classBatchNames[i] : undefined;
      push(book.classBatchIds[i], nameCandidate);
    }
  }
  return list;
}

export interface CachedEbookDriveUrlEntry {
  ebookId: string;
  accessType: 'free' | 'paid';
  title: string;
  updatedAt: string;
  totalPages: number;
  cacheUserId: string;
  pdfDriveFileId: string;
  drivePdfUrl: string;
  relayPath: string;
  expiresAtMs: number | null;
  cachedAt: number;
}

export interface ResolvedEbookSource {
  ebookId: string;
  title: string;
  updatedAt: string;
  accessType: 'free' | 'paid';
  previewMode: boolean;
  previewPages: number;
  totalPages: number;
  /** `'public'` for free books; student UID for paid books & previews. */
  cacheUserId: string;
  /**
   * Validated Google Drive file ID.
   * Populated ONLY for free books or server-verified owned paid books; NEVER for previews.
   */
  pdfDriveFileId?: string;
  /** Original Google Drive / Docs / Slides share URL (populated ONLY when permitted; never for previews). */
  pdfSourceUrl?: string;
  /** Direct Google Drive download URL (populated ONLY when `pdfDriveFileId` is permitted). */
  drivePdfUrl?: string;
  /**
   * Firebase-free relative API path that fetches the PDF directly from Google Drive:
   * - Free books: `/api/ebooks/drive-pdf/<fileId>`
   * - Paid/preview books: `/api/ebooks/drive-pdf/grant?t=<sealedToken>`
   * - Cached-only fast path: `''` (requests fresh Phase A grant only if IndexedDB entry is missing)
   */
  relayPath: string;
  /** Optional expiration timestamp (Unix ms) for short-lived paid/preview grants. */
  expiresAtMs?: number | null;
  /** True when the book source was opened directly from a verified local cache entry. */
  resolvedFromLocalCache?: boolean;
}

export interface LocalEbookPdfResult {
  ok: boolean;
  blob?: Blob;
  previewMode?: boolean;
  previewPages?: number;
  totalPages?: number;
  status: number;
  error?: string;
  configurationRequired?: boolean;
  /** Validated Drive file ID used solely for seamless in-reader fallback on entitled/free full books. */
  embedFallbackFileId?: string;
  /** True when served straight from on-device IndexedDB with zero network traffic. */
  fromCache?: boolean;
  /** True ONLY when the PDF blob is confirmed stored in on-device IndexedDB. */
  cachedLocally?: boolean;
  /** True when a short-lived paid/preview relay grant expired and needs fresh Phase A resolution. */
  grantExpired?: boolean;
}

function getSafeLocalStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage || null;
  } catch {
    return null;
  }
}

function readJsonStorage<T>(key: string): T | null {
  const storage = getSafeLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function buildResolvedEbookCacheVersion(updatedAt?: string, pdfDriveFileId?: string): string {
  const base = String(updatedAt || 'v0').trim() || 'v0';
  const fileId = typeof pdfDriveFileId === 'string' ? pdfDriveFileId.trim() : '';
  if (isValidEbookDriveFileId(fileId)) {
    return `${base}_${fileId.slice(-8)}`.slice(0, 80);
  }
  return base.slice(0, 80);
}

export function buildResolvedPdfCacheKey(
  source: Pick<ResolvedEbookSource, 'cacheUserId' | 'ebookId' | 'previewMode' | 'updatedAt' | 'pdfDriveFileId' | 'accessType'>
): string {
  // For free books include the Drive file ID tail so replacing a PDF without changing updatedAt still invalidates.
  // For paid books key on updatedAt so cache hits work before Phase A even fetches the private Drive file ID.
  const version =
    source.accessType === 'free'
      ? buildResolvedEbookCacheVersion(source.updatedAt, source.pdfDriveFileId)
      : buildResolvedEbookCacheVersion(source.updatedAt);
  return buildEbookPdfCacheKey({
    userId: source.cacheUserId,
    ebookId: source.ebookId,
    preview: source.previewMode,
    version,
  });
}

export function extractDrivePdfRefFromBook(
  book: Pick<Partial<Ebook>, 'pdfDriveFileId' | 'pdfSourceUrl'> | null | undefined
): { pdfDriveFileId: string; drivePdfUrl: string; pdfSourceUrl?: string } | null {
  if (!book) return null;
  const rawUrl = typeof book.pdfSourceUrl === 'string' ? book.pdfSourceUrl.trim() : '';
  const rawId = typeof book.pdfDriveFileId === 'string' ? book.pdfDriveFileId.trim() : '';
  if (isValidEbookDriveFileId(rawId)) {
    return {
      pdfDriveFileId: rawId,
      drivePdfUrl: buildEbookDrivePdfDownloadUrl(rawId),
      ...(rawUrl ? { pdfSourceUrl: rawUrl } : {}),
    };
  }
  if (rawUrl) {
    // Reuse Slide Preview's proven URL resolution logic first
    const embedParsed = parseDocumentEmbedUrl(rawUrl);
    if (
      embedParsed.serviceType === 'google_drive' &&
      embedParsed.fileId &&
      isValidEbookDriveFileId(embedParsed.fileId)
    ) {
      return {
        pdfDriveFileId: embedParsed.fileId,
        drivePdfUrl: buildEbookDrivePdfDownloadUrl(embedParsed.fileId),
        pdfSourceUrl: rawUrl,
      };
    }
    const parsed = parseEbookDriveLink(rawUrl);
    if (parsed.valid && parsed.fileId && isValidEbookDriveFileId(parsed.fileId)) {
      return {
        pdfDriveFileId: parsed.fileId,
        drivePdfUrl: buildEbookDrivePdfDownloadUrl(parsed.fileId),
        pdfSourceUrl: rawUrl,
      };
    }
  }
  return null;
}

function readUrlCacheBucket(scopeUid: string): Record<string, CachedEbookDriveUrlEntry> {
  const cleanScope = String(scopeUid || '').trim();
  if (!cleanScope) return {};
  const raw = readJsonStorage<Record<string, CachedEbookDriveUrlEntry>>(
    `${DRIVE_URL_CACHE_PREFIX}${cleanScope}`
  );
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw;
}

function isValidCachedDriveUrlEntry(entry: unknown): entry is CachedEbookDriveUrlEntry {
  if (!entry || typeof entry !== 'object') return false;
  const e = entry as CachedEbookDriveUrlEntry;
  if (!e.ebookId || typeof e.ebookId !== 'string') return false;
  if (!isValidEbookDriveFileId(e.pdfDriveFileId)) return false;
  if (typeof e.drivePdfUrl !== 'string' || !SAFE_DRIVE_URL_REGEX.test(e.drivePdfUrl.trim())) {
    return false;
  }
  if (e.accessType !== 'free' && e.accessType !== 'paid') return false;
  return true;
}

/**
 * Caches a retrieved full-access Google Drive PDF URL locally on the device
 * (scoped to `'public'` for free books or `userId` for entitled paid books).
 * NEVER stores Drive URLs for preview-only sessions.
 */
export function saveCachedEbookDriveUrl(source: ResolvedEbookSource): void {
  if (!source || source.previewMode) return;
  if (!source.ebookId || !isValidEbookDriveFileId(source.pdfDriveFileId)) return;
  const scopeUid = source.accessType === 'free' ? 'public' : String(source.cacheUserId || '').trim();
  if (!scopeUid || (source.accessType === 'paid' && (scopeUid === 'public' || scopeUid === 'guest'))) {
    return;
  }
  const cleanFileId = source.pdfDriveFileId.trim();
  const cleanDriveUrl =
    typeof source.drivePdfUrl === 'string' && SAFE_DRIVE_URL_REGEX.test(source.drivePdfUrl.trim())
      ? source.drivePdfUrl.trim().slice(0, 2048)
      : buildEbookDrivePdfDownloadUrl(cleanFileId);
  const relayPath =
    source.accessType === 'free'
      ? `/api/ebooks/drive-pdf/${encodeURIComponent(cleanFileId)}`
      : String(source.relayPath || '').trim();

  const entry: CachedEbookDriveUrlEntry = {
    ebookId: source.ebookId,
    accessType: source.accessType,
    title: String(source.title || ''),
    updatedAt: String(source.updatedAt || 'v0'),
    totalPages: Math.max(0, Math.floor(Number(source.totalPages) || 0)),
    cacheUserId: scopeUid,
    pdfDriveFileId: cleanFileId,
    drivePdfUrl: cleanDriveUrl,
    relayPath,
    expiresAtMs:
      typeof source.expiresAtMs === 'number' && Number.isFinite(source.expiresAtMs)
        ? source.expiresAtMs
        : null,
    cachedAt: Date.now(),
  };

  const bucket = readUrlCacheBucket(scopeUid);
  bucket[source.ebookId] = entry;
  writeJsonStorage(`${DRIVE_URL_CACHE_PREFIX}${scopeUid}`, bucket);
  void setCachedDriveSourceIdb(entry);
}

/**
 * Retrieves a locally cached Google Drive PDF URL entry for a book (0 Firebase/network calls).
 * Checks the user's entitled cache first, then the public cache (free books).
 */
export function getCachedEbookDriveUrl(
  ebookId: string,
  userId?: string
): CachedEbookDriveUrlEntry | null {
  const cleanBookId = String(ebookId || '').trim();
  if (!cleanBookId) return null;
  const uid = String(userId || '').trim();
  const scopes = uid && uid !== 'public' && uid !== 'guest' ? [uid, 'public'] : ['public'];
  for (const scope of scopes) {
    const bucket = readUrlCacheBucket(scope);
    const entry = bucket[cleanBookId];
    if (isValidCachedDriveUrlEntry(entry)) {
      if (entry.accessType === 'paid' && scope !== uid) continue;
      return entry;
    }
  }
  return null;
}

export function buildResolvedSourceFromCachedDriveUrl(
  entry: CachedEbookDriveUrlEntry,
  bookOverride?: Partial<Pick<Ebook, 'title' | 'updatedAt' | 'totalPages'>>,
  nowMs: number = Date.now()
): ResolvedEbookSource | null {
  if (!isValidCachedDriveUrlEntry(entry)) return null;
  const isFree = entry.accessType === 'free';
  let relayPath = isFree
    ? `/api/ebooks/drive-pdf/${encodeURIComponent(entry.pdfDriveFileId)}`
    : String(entry.relayPath || '').trim();
  let expiresAtMs = isFree ? null : entry.expiresAtMs ?? null;

  if (!isFree && expiresAtMs !== null && nowMs >= expiresAtMs - 10_000) {
    // Cached grant expired; return relayPath empty so IndexedDB PDF cache still opens offline/cached
    relayPath = '';
    expiresAtMs = null;
  }

  return {
    ebookId: entry.ebookId,
    title: String(bookOverride?.title || entry.title || ''),
    updatedAt: String(bookOverride?.updatedAt || entry.updatedAt || 'v0'),
    accessType: entry.accessType,
    previewMode: false,
    previewPages: 0,
    totalPages: Math.max(0, Math.floor(Number(bookOverride?.totalPages ?? entry.totalPages) || 0)),
    cacheUserId: isFree ? 'public' : entry.cacheUserId,
    pdfDriveFileId: entry.pdfDriveFileId,
    drivePdfUrl: entry.drivePdfUrl,
    relayPath,
    expiresAtMs,
    resolvedFromLocalCache: true,
  };
}

export function clearCachedEbookDriveUrl(ebookId: string, userId?: string): void {
  const cleanBookId = String(ebookId || '').trim();
  if (!cleanBookId) return;
  void clearCachedDriveSourceIdb(cleanBookId, userId);
  const storage = getSafeLocalStorage();
  if (!storage) return;
  const targetKey = userId ? `${DRIVE_URL_CACHE_PREFIX}${userId.trim()}` : null;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !k.startsWith(DRIVE_URL_CACHE_PREFIX)) continue;
      if (targetKey && k !== targetKey) continue;
      keys.push(k);
    }
    for (const key of keys) {
      const bucket = readJsonStorage<Record<string, CachedEbookDriveUrlEntry>>(key);
      if (bucket && typeof bucket === 'object' && cleanBookId in bucket) {
        delete bucket[cleanBookId];
        writeJsonStorage(key, bucket);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export function clearPaidEbookDriveUrlsForUser(userId: string): void {
  const uid = String(userId || '').trim();
  if (!uid || uid === 'public' || uid === 'guest') return;
  void clearPaidDriveSourcesIdbForUser(uid);
  void clearCachedOwnedBooksIdbForUser(uid);
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(`${DRIVE_URL_CACHE_PREFIX}${uid}`);
    storage.removeItem(`${LOCAL_USER_BOOKS_STORAGE_PREFIX}${uid}`);
  } catch {
    // Ignore storage errors
  }
}

export function buildFreeEbookResolvedSource(
  book: Pick<Ebook, 'id' | 'title' | 'updatedAt' | 'totalPages'> &
    Partial<Pick<Ebook, 'pdfDriveFileId' | 'pdfSourceUrl'>>
): ResolvedEbookSource | null {
  const ref = extractDrivePdfRefFromBook(book);
  if (!book.id || !ref) return null;
  const resolved: ResolvedEbookSource = {
    ebookId: book.id,
    title: book.title || '',
    updatedAt: book.updatedAt || 'v0',
    accessType: 'free',
    previewMode: false,
    previewPages: 0,
    totalPages: Math.max(0, Math.floor(Number(book.totalPages) || 0)),
    cacheUserId: 'public',
    pdfDriveFileId: ref.pdfDriveFileId,
    ...(ref.pdfSourceUrl ? { pdfSourceUrl: ref.pdfSourceUrl } : {}),
    drivePdfUrl: ref.drivePdfUrl,
    relayPath: `/api/ebooks/drive-pdf/${encodeURIComponent(ref.pdfDriveFileId)}`,
    expiresAtMs: null,
  };
  saveCachedEbookDriveUrl(resolved);
  return resolved;
}

export function buildCachedEbookResolvedSource(params: {
  book: Pick<Ebook, 'id' | 'title' | 'updatedAt' | 'accessType' | 'totalPages' | 'previewPages'>;
  cacheUserId: string;
  previewMode: boolean;
}): ResolvedEbookSource {
  const { book, cacheUserId, previewMode } = params;
  return {
    ebookId: book.id,
    title: book.title || '',
    updatedAt: book.updatedAt || 'v0',
    accessType: book.accessType === 'paid' ? 'paid' : 'free',
    previewMode: Boolean(previewMode),
    previewPages: previewMode ? Math.max(1, Math.floor(Number(book.previewPages) || 0)) : 0,
    totalPages: Math.max(0, Math.floor(Number(book.totalPages) || 0)),
    cacheUserId: cacheUserId.trim(),
    relayPath: '',
    expiresAtMs: null,
    resolvedFromLocalCache: true,
  };
}

export async function hasLocalCachedPdfForSource(
  source: Pick<ResolvedEbookSource, 'cacheUserId' | 'ebookId' | 'previewMode' | 'updatedAt' | 'pdfDriveFileId' | 'accessType'>
): Promise<boolean> {
  if (!source.ebookId || !source.cacheUserId) return false;
  if (await hasCachedEbookPdf(buildResolvedPdfCacheKey(source))) return true;
  const latest = await getLatestCachedEbookPdfForBook({
    userId: source.cacheUserId,
    ebookId: source.ebookId,
    preview: source.previewMode,
  });
  return Boolean(latest);
}

// ============================================================================
// Local-first Catalog, Ownership & Strict Zero-Firestore Reader Resolution
// ============================================================================

export function sanitizeLocalStudentEbook(raw: Record<string, any>, fallbackId: string): Ebook {
  const thumbFileId = String(raw.thumbnailDriveFileId || '').trim();
  const safeThumbUrl =
    typeof raw.thumbnailSourceUrl === 'string' && raw.thumbnailSourceUrl.trim().startsWith('https://')
      ? raw.thumbnailSourceUrl.trim()
      : isValidEbookDriveFileId(thumbFileId)
      ? buildEbookDriveThumbnailUrl(thumbFileId, 800)
      : '';

  const primaryClassBatchId = String(raw.classBatchId || '').trim();
  const primaryClassBatchName = String(raw.classBatchName || '').trim();
  const entries = getEbookClassBatchList({
    classBatchId: primaryClassBatchId,
    classBatchName: primaryClassBatchName,
    classBatchIds: Array.isArray(raw.classBatchIds) ? raw.classBatchIds : undefined,
    classBatchNames: Array.isArray(raw.classBatchNames) ? raw.classBatchNames : undefined,
  });

  const accessType: 'free' | 'paid' = raw.accessType === 'paid' ? 'paid' : 'free';
  const rawPdfId = typeof raw.pdfDriveFileId === 'string' ? raw.pdfDriveFileId.trim() : '';
  const rawPdfUrl = typeof raw.pdfSourceUrl === 'string' ? raw.pdfSourceUrl.trim() : '';
  const parsedPdfUrl = accessType === 'free' && rawPdfUrl ? parseEbookDriveLink(rawPdfUrl) : null;
  const resolvedFreePdfId =
    accessType === 'free'
      ? isValidEbookDriveFileId(rawPdfId)
        ? rawPdfId
        : parsedPdfUrl?.valid && parsedPdfUrl.fileId && isValidEbookDriveFileId(parsedPdfUrl.fileId)
        ? parsedPdfUrl.fileId
        : ''
      : '';
  const safeFreePdfUrl =
    accessType === 'free' && parsedPdfUrl?.valid ? rawPdfUrl.slice(0, 2048) : '';

  return {
    id: String(raw.id || fallbackId).trim(),
    title: String(raw.title || '').trim(),
    author: String(raw.author || '').trim(),
    description: String(raw.description || '').trim(),
    thumbnailDriveFileId: thumbFileId,
    thumbnailSourceUrl: safeThumbUrl,
    ...(resolvedFreePdfId ? { pdfDriveFileId: resolvedFreePdfId } : {}),
    ...(safeFreePdfUrl ? { pdfSourceUrl: safeFreePdfUrl } : {}),
    classBatchId: primaryClassBatchId,
    classBatchName: primaryClassBatchName,
    classBatchIds: entries.map((e) => e.id),
    classBatchNames: entries.map((e) => e.name),
    divisionId: raw.divisionId ? String(raw.divisionId).trim() : null,
    divisionName: raw.divisionName ? String(raw.divisionName).trim() : null,
    subjectId: String(raw.subjectId || '').trim(),
    subjectName: String(raw.subjectName || '').trim(),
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
    currency: String(raw.currency || 'BDT').trim() || 'BDT',
    totalPages: Number.isFinite(Number(raw.totalPages)) ? Math.max(0, Math.floor(Number(raw.totalPages))) : 0,
    previewEnabled: Boolean(raw.previewEnabled),
    previewPages: Number.isFinite(Number(raw.previewPages)) ? Math.max(0, Math.floor(Number(raw.previewPages))) : 0,
    status: raw.status === 'published' ? 'published' : raw.status === 'archived' ? 'archived' : 'draft',
    thumbnailVerified: Boolean(raw.thumbnailVerified),
    pdfVerified: Boolean(raw.pdfVerified),
    pdfMimeType: raw.pdfMimeType || null,
    pdfFileSizeBytes: typeof raw.pdfFileSizeBytes === 'number' ? raw.pdfFileSizeBytes : null,
    pdfAccessMode: raw.pdfAccessMode || 'unknown',
    driveVerifiedAt: raw.driveVerifiedAt || null,
    createdAt: String(raw.createdAt || new Date(0).toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || new Date(0).toISOString()),
    createdBy: String(raw.createdBy || ''),
  };
}

export function getLocalCachedPublishedBooksSync(): Ebook[] {
  const stored = readJsonStorage<{ cachedAt?: number; ebooks?: Record<string, any>[] }>(
    LOCAL_CATALOG_STORAGE_KEY
  );
  if (!stored || !Array.isArray(stored.ebooks)) return [];
  return stored.ebooks
    .filter((b) => b && typeof b === 'object')
    .map((b) => sanitizeLocalStudentEbook(b, String(b.id || '')))
    .filter((b) => b.id && b.status === 'published');
}

export function syncLocalCatalogToStorageAndIdb(ebooks: Ebook[]): void {
  const sanitized = ebooks
    .filter((b) => b && b.id && b.status === 'published')
    .map((b) => sanitizeLocalStudentEbook(b as Record<string, any>, b.id));
  writeJsonStorage(LOCAL_CATALOG_STORAGE_KEY, { cachedAt: Date.now(), ebooks: sanitized });
  void setCachedCatalogBooksIdb(sanitized);
  // Pre-warm public Drive URL entries for free books so reopening works even if catalog cache is trimmed
  for (const b of sanitized) {
    if (b.accessType === 'free' && extractDrivePdfRefFromBook(b)) {
      buildFreeEbookResolvedSource(b);
    }
  }
}

export function upsertLocalCatalogBookToStorageAndIdb(book: Ebook): void {
  if (!book?.id || book.status !== 'published') return;
  const sanitized = sanitizeLocalStudentEbook(book as Record<string, any>, book.id);
  const current = getLocalCachedPublishedBooksSync();
  const existingIdx = current.findIndex((b) => b.id === sanitized.id);
  const next =
    existingIdx >= 0
      ? current.map((b, i) => (i === existingIdx ? sanitized : b))
      : [sanitized, ...current];
  next.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  writeJsonStorage(LOCAL_CATALOG_STORAGE_KEY, { cachedAt: Date.now(), ebooks: next });
  void upsertCachedCatalogBookIdb(sanitized);
  if (sanitized.accessType === 'free' && extractDrivePdfRefFromBook(sanitized)) {
    buildFreeEbookResolvedSource(sanitized);
  }
}

export function filterActiveLocalUserBooks(list: UserBook[], nowMs: number = Date.now()): UserBook[] {
  return list
    .filter((ub) => {
      if (!ub || ub.status !== 'active') return false;
      if (ub.expiresAt) {
        const expMs = new Date(ub.expiresAt).getTime();
        if (Number.isFinite(expMs) && expMs <= nowMs) return false;
      }
      return true;
    })
    .sort(
      (a, b) =>
        new Date(b.purchasedAt || b.createdAt).getTime() -
        new Date(a.purchasedAt || a.createdAt).getTime()
    );
}

export function getLocalCachedUserBooksSync(userId: string): UserBook[] {
  const uid = String(userId || '').trim();
  if (!uid || uid === 'public' || uid === 'guest') return [];
  const stored = readJsonStorage<{ cachedAt?: number; userBooks?: UserBook[] }>(
    `${LOCAL_USER_BOOKS_STORAGE_PREFIX}${uid}`
  );
  if (!stored || !Array.isArray(stored.userBooks)) return [];
  return filterActiveLocalUserBooks(stored.userBooks).filter((ub) => ub.userId === uid);
}

export function syncLocalUserBooksToStorageAndIdb(userId: string, userBooks: UserBook[]): void {
  const uid = String(userId || '').trim();
  if (!uid || uid === 'public' || uid === 'guest') return;
  const active = filterActiveLocalUserBooks(userBooks).filter((ub) => ub.userId === uid);
  writeJsonStorage(`${LOCAL_USER_BOOKS_STORAGE_PREFIX}${uid}`, {
    cachedAt: Date.now(),
    userBooks: active,
  });
  void setCachedOwnedBooksIdb(uid, active);
}

export function hasVerifiedLocalOwnership(
  userBooks: UserBook[],
  userId: string,
  ebookId: string,
  accessType: 'free' | 'paid',
  nowMs: number = Date.now()
): boolean {
  const uid = String(userId || '').trim();
  const bid = String(ebookId || '').trim();
  if (!uid || uid === 'public' || uid === 'guest' || !bid) return false;
  return userBooks.some((ub) => {
    if (!ub || ub.userId !== uid || ub.ebookId !== bid || ub.status !== 'active') return false;
    if (ub.expiresAt) {
      const expMs = new Date(ub.expiresAt).getTime();
      if (Number.isFinite(expMs) && expMs <= nowMs) return false;
    }
    if (accessType === 'paid') {
      if (ub.paymentStatus === 'refunded' || ub.paymentStatus === 'pending') return false;
      return (
        ub.paymentStatus === 'paid' ||
        ub.accessSource === 'admin_granted' ||
        ub.accessSource === 'purchase' ||
        ub.accessType === 'paid'
      );
    }
    return true;
  });
}

/**
 * Adds a free published e-book to the student's local My E-Books library
 * with ZERO Firestore reads or writes.
 */
export function claimFreeEbookLocally(
  userId: string,
  ebook: Ebook
): { userBook: UserBook; alreadyOwned: boolean } {
  const uid = String(userId || '').trim();
  if (!uid || uid === 'public' || uid === 'guest') {
    throw new Error('Please sign in to save this free e-book.');
  }
  if (ebook.accessType !== 'free') {
    throw new Error('Only free e-books can be saved locally without purchase verification.');
  }

  const current = getLocalCachedUserBooksSync(uid);
  const existing = current.find((ub) => ub.ebookId === ebook.id && ub.status === 'active');
  if (existing) {
    return { userBook: existing, alreadyOwned: true };
  }

  const nowIso = new Date().toISOString();
  const userBook: UserBook = {
    id: buildUserBookId(uid, ebook.id),
    userId: uid,
    ebookId: ebook.id,
    ebookTitle: ebook.title.slice(0, 200),
    accessType: 'free',
    accessSource: 'free_claim',
    status: 'active',
    paymentStatus: 'free',
    amountPaid: 0,
    currency: ebook.currency || 'BDT',
    purchasedAt: nowIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  syncLocalUserBooksToStorageAndIdb(uid, [userBook, ...current]);
  return { userBook, alreadyOwned: false };
}

export function buildMinimalEbookFromCachedUrl(entry: CachedEbookDriveUrlEntry): Ebook {
  const now = entry.updatedAt || new Date(0).toISOString();
  return {
    id: entry.ebookId,
    title: entry.title || 'E-Book',
    author: '',
    description: '',
    thumbnailDriveFileId: '',
    thumbnailSourceUrl: '',
    ...(entry.accessType === 'free'
      ? { pdfDriveFileId: entry.pdfDriveFileId, pdfSourceUrl: entry.drivePdfUrl }
      : {}),
    classBatchId: '',
    classBatchName: '',
    classBatchIds: [],
    classBatchNames: [],
    divisionId: null,
    divisionName: null,
    subjectId: '',
    subjectName: '',
    accessType: entry.accessType,
    price: 0,
    regularPrice: null,
    discountedPrice: null,
    currency: 'BDT',
    totalPages: entry.totalPages || 0,
    previewEnabled: false,
    previewPages: 0,
    status: 'published',
    thumbnailVerified: false,
    pdfVerified: true,
    pdfMimeType: 'application/pdf',
    pdfFileSizeBytes: null,
    pdfAccessMode: entry.accessType === 'free' ? 'public' : 'unknown',
    driveVerifiedAt: now,
    createdAt: now,
    updatedAt: now,
    createdBy: '',
  };
}

export type StrictLocalResolveFailureReason =
  | 'INVALID_BOOK_ID'
  | 'SOURCE_NOT_IN_LOCAL_CATALOG'
  | 'SIGN_IN_REQUIRED'
  | 'PURCHASE_REQUIRED'
  | 'PREVIEW_NOT_IN_LOCAL_CACHE';

export interface StrictLocalResolveResult {
  ok: boolean;
  reason?: StrictLocalResolveFailureReason;
  error?: string;
  book: Ebook | null;
  isOwned: boolean;
  userBooks: UserBook[];
  catalogBooks: Ebook[];
  source?: ResolvedEbookSource;
  access?: {
    isOwned: boolean;
    isFree: boolean;
    previewMode: boolean;
    previewPages: number;
  };
}

export async function hydrateLocalCatalogSnapshot(): Promise<Ebook[]> {
  const lsBooks = getLocalCachedPublishedBooksSync();
  const idbBooks = await getCachedCatalogBooksIdb();
  if (idbBooks.length === 0) return lsBooks;
  if (lsBooks.length === 0) {
    writeJsonStorage(LOCAL_CATALOG_STORAGE_KEY, { cachedAt: Date.now(), ebooks: idbBooks });
    return idbBooks;
  }
  const map = new Map<string, Ebook>();
  for (const b of idbBooks) map.set(b.id, b);
  for (const b of lsBooks) map.set(b.id, b);
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

/**
 * STRICT ZERO-FIRESTORE READER RESOLVER.
 *
 * Resolves an e-book's Google Drive PDF source or local IndexedDB PDF blob
 * purely from local storage + IndexedDB + passed catalog snapshot:
 * - ZERO Firestore SDK calls
 * - ZERO `/api/ebooks/:id/source` or `/api/ebooks/catalog` calls
 * - Never treats a cached URL alone as proof of purchase for paid books
 * - Returns an explicit `SOURCE_NOT_IN_LOCAL_CATALOG` failure if unavailable locally
 */
export async function resolveEbookStrictlyLocal(params: {
  ebookId: string;
  studentUid?: string;
  bookSnapshot?: Ebook | null;
  preferPreview?: boolean;
  cacheAdapter?: Pick<PdfCacheAdapter, 'get' | 'getLatest'>;
  idbReader?: {
    getCatalogBook?: (id: string) => Promise<Ebook | null>;
    getCatalogBooks?: () => Promise<Ebook[]>;
    getDriveSource?: (ebookId: string, userId?: string) => Promise<CachedEbookDriveUrlEntry | null>;
    getOwnedBooks?: (userId: string) => Promise<UserBook[]>;
  };
  nowMs?: number;
}): Promise<StrictLocalResolveResult> {
  const cleanId = String(params.ebookId || '').trim();
  const uid = String(params.studentUid || '').trim();
  const effectiveUid = uid && uid !== 'public' && uid !== 'guest' ? uid : '';
  const nowMs = params.nowMs ?? Date.now();
  const cache = params.cacheAdapter ?? {
    get: (k: string) => getCachedEbookPdf(k),
    getLatest: (p: { userId: string; ebookId: string; preview: boolean }) => getLatestCachedEbookPdfForBook(p),
  };

  if (!cleanId) {
    return {
      ok: false,
      reason: 'INVALID_BOOK_ID',
      error: 'Invalid e-book identifier.',
      book: null,
      isOwned: false,
      userBooks: [],
      catalogBooks: [],
    };
  }

  // Gather local catalog & IndexedDB metadata (zero network / zero Firestore)
  const lsBooks = getLocalCachedPublishedBooksSync();
  const idbBooksPromise = params.idbReader?.getCatalogBooks
    ? params.idbReader.getCatalogBooks()
    : getCachedCatalogBooksIdb();
  const idbBookPromise = params.idbReader?.getCatalogBook
    ? params.idbReader.getCatalogBook(cleanId)
    : getCachedCatalogBookIdb(cleanId);
  const idbDrivePromise = params.idbReader?.getDriveSource
    ? params.idbReader.getDriveSource(cleanId, effectiveUid || undefined)
    : getCachedDriveSourceIdb(cleanId, effectiveUid || undefined);
  const idbOwnedPromise = effectiveUid
    ? params.idbReader?.getOwnedBooks
      ? params.idbReader.getOwnedBooks(effectiveUid)
      : getCachedOwnedBooksIdb(effectiveUid)
    : Promise.resolve<UserBook[]>([]);

  const [idbBooks, idbBook, idbUrlEntry, idbOwned] = await Promise.all([
    idbBooksPromise,
    idbBookPromise,
    idbDrivePromise,
    idbOwnedPromise,
  ]);

  const catalogMap = new Map<string, Ebook>();
  for (const b of idbBooks) catalogMap.set(b.id, b);
  for (const b of lsBooks) catalogMap.set(b.id, b);
  if (idbBook && idbBook.id === cleanId) {
    catalogMap.set(cleanId, idbBook);
  }
  const catalogMatch = catalogMap.get(cleanId) || null;
  const snapshotMatch =
    params.bookSnapshot && params.bookSnapshot.id === cleanId ? params.bookSnapshot : null;

  const lsUrlEntry = getCachedEbookDriveUrl(cleanId, effectiveUid || undefined);
  const cachedUrlEntry =
    lsUrlEntry &&
    (lsUrlEntry.accessType === 'free' || (effectiveUid && lsUrlEntry.cacheUserId === effectiveUid))
      ? lsUrlEntry
      : idbUrlEntry &&
        isValidCachedDriveUrlEntry(idbUrlEntry) &&
        (idbUrlEntry.accessType === 'free' || (effectiveUid && idbUrlEntry.cacheUserId === effectiveUid))
      ? idbUrlEntry
      : null;

  // Heal localStorage mirrors from IndexedDB on restart
  if (!lsBooks.length && idbBooks.length > 0) {
    writeJsonStorage(LOCAL_CATALOG_STORAGE_KEY, { cachedAt: nowMs, ebooks: idbBooks });
  }

  // Merge user-scoped ownership records from localStorage + IndexedDB
  const lsOwned = effectiveUid ? getLocalCachedUserBooksSync(effectiveUid) : [];
  const mergedOwnedMap = new Map<string, UserBook>();
  for (const ub of idbOwned) {
    if (ub && ub.ebookId && ub.userId === effectiveUid) mergedOwnedMap.set(ub.ebookId, ub);
  }
  for (const ub of lsOwned) {
    if (ub && ub.ebookId && ub.userId === effectiveUid) mergedOwnedMap.set(ub.ebookId, ub);
  }
  const userBooks = filterActiveLocalUserBooks(Array.from(mergedOwnedMap.values()), nowMs);

  // Authoritative catalog takes precedence over a transient snapshot for pricing/access rules
  const rawBook =
    catalogMatch ||
    snapshotMatch ||
    (cachedUrlEntry ? buildMinimalEbookFromCachedUrl(cachedUrlEntry) : null);

  const isPaidBook =
    catalogMatch?.accessType === 'paid' ||
    snapshotMatch?.accessType === 'paid' ||
    cachedUrlEntry?.accessType === 'paid';

  const book: Ebook | null = rawBook
    ? {
        ...rawBook,
        accessType: isPaidBook ? 'paid' : 'free',
        ...(isPaidBook ? { pdfDriveFileId: undefined, pdfSourceUrl: undefined } : {}),
      }
    : null;

  if (book && !catalogMatch && !snapshotMatch) {
    catalogMap.set(book.id, book);
  }
  const catalogBooks = Array.from(catalogMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  if (!book) {
    return {
      ok: false,
      reason: 'SOURCE_NOT_IN_LOCAL_CATALOG',
      error: 'Unable to locate this e-book right now. Please try again.',
      book: null,
      isOwned: false,
      userBooks,
      catalogBooks,
    };
  }

  const isOwned = effectiveUid
    ? hasVerifiedLocalOwnership(userBooks, effectiveUid, cleanId, book.accessType, nowMs)
    : false;

  const hasLocalBlob = async (src: ResolvedEbookSource): Promise<boolean> => {
    const exact = await cache.get(buildResolvedPdfCacheKey(src));
    if (exact && exact.isFresh) return true;
    const latest = await cache.getLatest({
      userId: src.cacheUserId,
      ebookId: src.ebookId,
      preview: src.previewMode,
    });
    return Boolean(latest);
  };

  // CASE A: Free Book — extract Drive file ID / URL from book or public Drive cache, or IndexedDB blob
  if (book.accessType === 'free') {
    const driveRef =
      extractDrivePdfRefFromBook(snapshotMatch?.accessType === 'free' ? snapshotMatch : null) ||
      extractDrivePdfRefFromBook(catalogMatch?.accessType === 'free' ? catalogMatch : null) ||
      extractDrivePdfRefFromBook(book);

    if (driveRef) {
      const freeSrc = buildFreeEbookResolvedSource({
        ...book,
        pdfDriveFileId: driveRef.pdfDriveFileId,
        pdfSourceUrl: book.pdfSourceUrl,
      });
      if (freeSrc) {
        return {
          ok: true,
          book,
          isOwned,
          userBooks,
          catalogBooks,
          source: freeSrc,
          access: {
            isOwned,
            isFree: true,
            previewMode: false,
            previewPages: 0,
          },
        };
      }
    }

    if (cachedUrlEntry && cachedUrlEntry.accessType === 'free') {
      const cachedFreeSrc = buildResolvedSourceFromCachedDriveUrl(cachedUrlEntry, book, nowMs);
      if (cachedFreeSrc && cachedFreeSrc.relayPath) {
        return {
          ok: true,
          book,
          isOwned,
          userBooks,
          catalogBooks,
          source: cachedFreeSrc,
          access: {
            isOwned,
            isFree: true,
            previewMode: false,
            previewPages: 0,
          },
        };
      }
    }

    // Handle Google Docs / Google Slides share URLs stored on a free book (same as Slide Preview)
    if (book.pdfSourceUrl) {
      const embedInfo = parseDocumentEmbedUrl(book.pdfSourceUrl);
      if (embedInfo.isGoogleService && embedInfo.embedUrl) {
        return {
          ok: true,
          book,
          isOwned,
          userBooks,
          catalogBooks,
          source: {
            ebookId: book.id,
            title: book.title || '',
            updatedAt: book.updatedAt || 'v0',
            accessType: 'free',
            previewMode: false,
            previewPages: 0,
            totalPages: Math.max(0, Math.floor(Number(book.totalPages) || 0)),
            cacheUserId: 'public',
            pdfSourceUrl: book.pdfSourceUrl,
            relayPath: '',
            expiresAtMs: null,
          },
          access: {
            isOwned,
            isFree: true,
            previewMode: false,
            previewPages: 0,
          },
        };
      }
    }

    const publicBlobCandidate = buildCachedEbookResolvedSource({
      book,
      cacheUserId: 'public',
      previewMode: false,
    });
    if (await hasLocalBlob(publicBlobCandidate)) {
      return {
        ok: true,
        book,
        isOwned,
        userBooks,
        catalogBooks,
        source: publicBlobCandidate,
        access: {
          isOwned,
          isFree: true,
          previewMode: false,
          previewPages: 0,
        },
      };
    }

    return {
      ok: false,
      reason: 'SOURCE_NOT_IN_LOCAL_CATALOG',
      error: 'Unable to open this e-book online right now. Please try again.',
      book,
      isOwned,
      userBooks,
      catalogBooks,
    };
  }

  // CASE B: Paid Book — NEVER treat a cached URL as proof of purchase!
  if (!effectiveUid) {
    return {
      ok: false,
      reason: 'SIGN_IN_REQUIRED',
      error: 'Please sign in to read or preview this e-book.',
      book,
      isOwned: false,
      userBooks,
      catalogBooks,
    };
  }

  if (isOwned && !params.preferPreview) {
    if (cachedUrlEntry && cachedUrlEntry.accessType === 'paid' && cachedUrlEntry.cacheUserId === effectiveUid) {
      const cachedPaidSrc = buildResolvedSourceFromCachedDriveUrl(cachedUrlEntry, book, nowMs);
      if (cachedPaidSrc && cachedPaidSrc.relayPath) {
        return {
          ok: true,
          book,
          isOwned: true,
          userBooks,
          catalogBooks,
          source: cachedPaidSrc,
          access: {
            isOwned: true,
            isFree: false,
            previewMode: false,
            previewPages: 0,
          },
        };
      }
      if (cachedPaidSrc && (await hasLocalBlob(cachedPaidSrc))) {
        return {
          ok: true,
          book,
          isOwned: true,
          userBooks,
          catalogBooks,
          source: cachedPaidSrc,
          access: {
            isOwned: true,
            isFree: false,
            previewMode: false,
            previewPages: 0,
          },
        };
      }
    }

    const paidBlobCandidate = buildCachedEbookResolvedSource({
      book,
      cacheUserId: effectiveUid,
      previewMode: false,
    });
    if (await hasLocalBlob(paidBlobCandidate)) {
      return {
        ok: true,
        book,
        isOwned: true,
        userBooks,
        catalogBooks,
        source: paidBlobCandidate,
        access: {
          isOwned: true,
          isFree: false,
          previewMode: false,
          previewPages: 0,
        },
      };
    }

    return {
      ok: false,
      reason: 'SOURCE_NOT_IN_LOCAL_CATALOG',
      error: 'Unable to load this e-book online right now. Please try again.',
      book,
      isOwned: true,
      userBooks,
      catalogBooks,
    };
  }

  // Owned book preview OR unowned paid book preview (only from local cached preview PDF — never exposes Drive URL)
  const canPreview = Boolean(book.previewEnabled && book.previewPages > 0);
  if (isOwned && params.preferPreview && cachedUrlEntry && cachedUrlEntry.cacheUserId === effectiveUid) {
    const fullOwned = buildResolvedSourceFromCachedDriveUrl(cachedUrlEntry, book, nowMs);
    if (fullOwned && (fullOwned.relayPath || (await hasLocalBlob(fullOwned)))) {
      return {
        ok: true,
        book,
        isOwned: true,
        userBooks,
        catalogBooks,
        source: fullOwned,
        access: {
          isOwned: true,
          isFree: false,
          previewMode: false,
          previewPages: 0,
        },
      };
    }
  }

  if (canPreview) {
    const previewCandidate = buildCachedEbookResolvedSource({
      book,
      cacheUserId: effectiveUid,
      previewMode: true,
    });
    if (await hasLocalBlob(previewCandidate)) {
      return {
        ok: true,
        book,
        isOwned,
        userBooks,
        catalogBooks,
        source: previewCandidate,
        access: {
          isOwned,
          isFree: false,
          previewMode: true,
          previewPages: book.previewPages,
        },
      };
    }
    return {
      ok: false,
      reason: 'PREVIEW_NOT_IN_LOCAL_CACHE',
      error: 'Unable to load the preview online right now. Please try again.',
      book,
      isOwned,
      userBooks,
      catalogBooks,
    };
  }

  return {
    ok: false,
    reason: 'PURCHASE_REQUIRED',
    error: 'Purchase required to access this e-book.',
    book,
    isOwned: false,
    userBooks,
    catalogBooks,
  };
}

/**
 * Checks whether the leading bytes contain the `%PDF` magic header (rejects HTML error pages).
 */
export function isPdfMagicHeader(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 4) return false;
  const limit = Math.min(bytes.length - 4, 64);
  for (let i = 0; i <= limit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 // F
    ) {
      return true;
    }
  }
  return false;
}

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function isSafeRelayPath(relayPath: string): boolean {
  return relayPath.startsWith('/api/ebooks/drive-pdf/');
}

export interface PdfCacheAdapter {
  get: (key: string) => Promise<{ entry: CachedEbookPdfEntry; isFresh: boolean } | null>;
  getLatest: (params: { userId: string; ebookId: string; preview: boolean }) => Promise<CachedEbookPdfEntry | null>;
  set: (entry: Omit<CachedEbookPdfEntry, 'size' | 'cachedAt' | 'lastAccessedAt'>) => Promise<boolean>;
  clearBook: (ebookId: string) => Promise<void>;
}

const defaultCacheAdapter: PdfCacheAdapter = {
  get: (key) => getCachedEbookPdf(key),
  getLatest: (params) => getLatestCachedEbookPdfForBook(params),
  set: (entry) => setCachedEbookPdf(entry),
  clearBook: (ebookId) => clearEbookPdfCacheForBook(ebookId),
};

/**
 * Loads a PDF blob strictly without Firebase:
 * 1. Exact version hit in on-device IndexedDB cache -> 0 network requests.
 * 2. Firebase-free Google Drive relay (`/api/ebooks/drive-pdf/*`) -> validates `%PDF`,
 *    stores in IndexedDB, and returns accurate `cachedLocally` flag.
 * 3. Offline/transient fallback -> serves an older cached copy if present on-device,
 *    or returns `embedFallbackFileId` for full free/entitled books when online.
 */
export async function fetchLocalOrDriveEbookPdf(
  source: ResolvedEbookSource,
  options?: {
    bypassCache?: boolean;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    cacheAdapter?: PdfCacheAdapter;
    nowMs?: number;
    onProgress?: (loadedBytes: number, totalBytes: number | null) => void;
  }
): Promise<LocalEbookPdfResult> {
  const cache = options?.cacheAdapter ?? defaultCacheAdapter;
  const fetchFn = options?.fetchImpl ?? fetch;
  const nowMs = options?.nowMs ?? Date.now();
  const cacheKey = buildResolvedPdfCacheKey(source);

  const allowedEmbedFileId =
    !source.previewMode && isValidEbookDriveFileId(source.pdfDriveFileId)
      ? source.pdfDriveFileId.trim()
      : undefined;

  // 1. Check on-device IndexedDB cache first (0 network, 0 Firebase)
  if (!options?.bypassCache) {
    const exactHit = await cache.get(cacheKey);
    if (exactHit && exactHit.isFresh) {
      return {
        ok: true,
        status: 200,
        blob: exactHit.entry.blob,
        previewMode: exactHit.entry.previewMode,
        previewPages: exactHit.entry.previewPages,
        totalPages: exactHit.entry.totalPages,
        fromCache: true,
        cachedLocally: true,
      };
    }
  }

  // 2. If offline on a cache miss, check if any older cached version of this book exists locally
  if (isBrowserOffline()) {
    if (!options?.bypassCache) {
      const offlineFallback = await cache.getLatest({
        userId: source.cacheUserId,
        ebookId: source.ebookId,
        preview: source.previewMode,
      });
      if (offlineFallback) {
        return {
          ok: true,
          status: 200,
          blob: offlineFallback.blob,
          previewMode: offlineFallback.previewMode,
          previewPages: offlineFallback.previewPages,
          totalPages: offlineFallback.totalPages,
          fromCache: true,
          cachedLocally: true,
        };
      }
    }
    return {
      ok: false,
      status: 0,
      cachedLocally: false,
      error: 'You are offline and this book is not cached on this device yet.',
    };
  }

  // 3. Ensure we have a valid Firebase-free relay path (no Firebase Auth or Firestore involved)
  let relayPath = String(source.relayPath || '').trim();
  if ((!relayPath || !isSafeRelayPath(relayPath)) && !source.previewMode && source.accessType === 'free' && allowedEmbedFileId) {
    relayPath = `/api/ebooks/drive-pdf/${encodeURIComponent(allowedEmbedFileId)}`;
  }
  if (!relayPath || !isSafeRelayPath(relayPath)) {
    if (!options?.bypassCache) {
      const localLatest = await cache.getLatest({
        userId: source.cacheUserId,
        ebookId: source.ebookId,
        preview: source.previewMode,
      });
      if (localLatest) {
        return {
          ok: true,
          status: 200,
          blob: localLatest.blob,
          previewMode: localLatest.previewMode,
          previewPages: localLatest.previewPages,
          totalPages: localLatest.totalPages,
          fromCache: true,
          cachedLocally: true,
        };
      }
    }
    return {
      ok: false,
      status: 401,
      grantExpired: true,
      cachedLocally: false,
      error: 'Unable to load this e-book stream right now. Please try again.',
    };
  }

  if (typeof source.expiresAtMs === 'number' && Number.isFinite(source.expiresAtMs) && nowMs >= source.expiresAtMs - 10_000) {
    if (!options?.bypassCache) {
      const localLatest = await cache.getLatest({
        userId: source.cacheUserId,
        ebookId: source.ebookId,
        preview: source.previewMode,
      });
      if (localLatest) {
        return {
          ok: true,
          status: 200,
          blob: localLatest.blob,
          previewMode: localLatest.previewMode,
          previewPages: localLatest.previewPages,
          totalPages: localLatest.totalPages,
          fromCache: true,
          cachedLocally: true,
        };
      }
    }
    return {
      ok: false,
      status: 401,
      grantExpired: true,
      cachedLocally: false,
      error: 'Book stream session expired. Please reopen the book to continue.',
    };
  }

  let res: Response;
  try {
    res = await fetchFn(buildApiUrl(relayPath), {
      method: 'GET',
      signal: options?.signal,
    });
  } catch {
    if (!options?.bypassCache) {
      const stale = await cache.getLatest({
        userId: source.cacheUserId,
        ebookId: source.ebookId,
        preview: source.previewMode,
      });
      if (stale) {
        return {
          ok: true,
          status: 200,
          blob: stale.blob,
          previewMode: stale.previewMode,
          previewPages: stale.previewPages,
          totalPages: stale.totalPages,
          fromCache: true,
          cachedLocally: true,
        };
      }
    }
    return {
      ok: false,
      status: 0,
      cachedLocally: false,
      error: 'Unable to connect to document stream.',
      ...(allowedEmbedFileId && !isBrowserOffline() ? { embedFallbackFileId: allowedEmbedFileId } : {}),
    };
  }

  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (res.status === 401) {
      return {
        ok: false,
        status: 401,
        grantExpired: Boolean(json?.grantExpired ?? true),
        cachedLocally: false,
        error: String(json?.error || 'Document download session expired. Please retry.'),
        ...(source.accessType === 'free' && allowedEmbedFileId ? { embedFallbackFileId: allowedEmbedFileId } : {}),
      };
    }
    if (res.status === 403) {
      void cache.clearBook(source.ebookId);
      clearCachedEbookDriveUrl(source.ebookId, source.cacheUserId === 'public' ? undefined : source.cacheUserId);
      // Do not offer embed fallback for revoked paid books or previews; only free books may fall back when Drive blocks bytes
      const allowFallback = source.accessType === 'free' && allowedEmbedFileId && json?.errorCode === 'PRIVATE_OR_AUTH_REQUIRED';
      return {
        ok: false,
        status: 403,
        cachedLocally: false,
        error: String(json?.error || 'Authorized access is required for this document.'),
        ...(allowFallback ? { embedFallbackFileId: allowedEmbedFileId } : {}),
      };
    }
    if (!options?.bypassCache && res.status !== 404) {
      const stale = await cache.getLatest({
        userId: source.cacheUserId,
        ebookId: source.ebookId,
        preview: source.previewMode,
      });
      if (stale) {
        return {
          ok: true,
          status: 200,
          blob: stale.blob,
          previewMode: stale.previewMode,
          previewPages: stale.previewPages,
          totalPages: stale.totalPages,
          fromCache: true,
          cachedLocally: true,
        };
      }
    }
    return {
      ok: false,
      status: res.status,
      cachedLocally: false,
      error: String(json?.error || 'Unable to load document stream.'),
      configurationRequired: Boolean(json?.configurationRequired),
      ...(allowedEmbedFileId ? { embedFallbackFileId: allowedEmbedFileId } : {}),
    };
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  let blob: Blob;
  const rawLen = Number(res.headers.get('content-length') || 0);
  const totalBytes = Number.isFinite(rawLen) && rawLen > 0 ? rawLen : null;
  if (options?.onProgress && res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    let lastEmit = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        chunks.push(value);
        loaded += value.byteLength;
        const now = Date.now();
        if (now - lastEmit >= 120) {
          lastEmit = now;
          options.onProgress(loaded, totalBytes);
        }
      }
      options.onProgress(loaded, totalBytes ?? loaded);
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }
    blob = new Blob(chunks as BlobPart[], { type: contentType || 'application/pdf' });
  } else {
    blob = await res.blob();
  }
  let hasValidPdfHeader = false;
  if (blob.size >= 4) {
    try {
      const headBuf = await blob.slice(0, 64).arrayBuffer();
      hasValidPdfHeader = isPdfMagicHeader(new Uint8Array(headBuf));
    } catch {
      hasValidPdfHeader = false;
    }
  }

  if (
    blob.size === 0 ||
    !hasValidPdfHeader ||
    (contentType && !contentType.includes('pdf') && !contentType.includes('octet-stream'))
  ) {
    return {
      ok: false,
      status: 502,
      cachedLocally: false,
      error: 'Unable to load document stream.',
      ...(allowedEmbedFileId ? { embedFallbackFileId: allowedEmbedFileId } : {}),
    };
  }

  const previewMode = res.headers.get('x-nexora-preview-mode') === 'true' || source.previewMode;
  const headerPreviewPages = Number(res.headers.get('x-nexora-preview-pages') || 0);
  const headerTotalPages = Number(res.headers.get('x-nexora-total-pages') || 0);
  const previewPages = previewMode ? headerPreviewPages || source.previewPages || undefined : undefined;
  const totalPages = headerTotalPages || source.totalPages || undefined;

  const cachedLocally = await cache.set({
    key: cacheKey,
    userId: source.cacheUserId,
    ebookId: source.ebookId,
    blob,
    previewMode,
    previewPages,
    totalPages,
    accessType: source.accessType,
  });

  return {
    ok: true,
    status: res.status,
    blob,
    previewMode,
    previewPages,
    totalPages,
    fromCache: false,
    cachedLocally,
  };
}

// ============================================================================
// Local-only reading progress, bookmarks, and reading session history
// (Stored strictly in on-device localStorage — ZERO Firestore reads/writes)
// ============================================================================

export function getCachedStudentReadingProgressMapSync(
  userId: string
): Record<string, EbookReadingProgress> {
  const uid = String(userId || '').trim();
  if (!uid) return {};
  const stored = readJsonStorage<Record<string, EbookReadingProgress>>(`${PROGRESS_STORAGE_PREFIX}${uid}`);
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  const map: Record<string, EbookReadingProgress> = {};
  for (const [k, v] of Object.entries(stored)) {
    if (v && typeof v === 'object' && typeof v.ebookId === 'string') {
      map[k] = v;
    }
  }
  return map;
}

export async function fetchStudentReadingProgressMap(
  userId: string
): Promise<Record<string, EbookReadingProgress>> {
  return getCachedStudentReadingProgressMapSync(userId);
}

export async function saveEbookReadingProgress(params: {
  userId: string;
  ebookId: string;
  currentPage: number;
  totalPages: number;
  lastZoom?: number;
}): Promise<EbookReadingProgress> {
  const uid = String(params.userId || '').trim();
  const ebookId = String(params.ebookId || '').trim();
  const safeTotal = Math.max(0, Math.floor(Number(params.totalPages) || 0));
  const clampedPage = Math.max(
    1,
    safeTotal > 0 ? Math.min(safeTotal, Math.floor(params.currentPage || 1)) : Math.floor(params.currentPage || 1)
  );
  const percent =
    safeTotal > 0 ? Math.min(100, Math.max(0, Math.round((clampedPage / safeTotal) * 100))) : 0;
  const isCompleted = safeTotal > 0 && clampedPage >= safeTotal;
  const progressId = buildEbookReadingProgressId(uid, ebookId);
  const nowIso = new Date().toISOString();

  const currentMap = uid ? getCachedStudentReadingProgressMapSync(uid) : {};
  const prevData = currentMap[ebookId] || null;

  const docData: EbookReadingProgress = {
    id: progressId,
    userId: uid,
    ebookId,
    currentPage: clampedPage,
    totalPages: safeTotal,
    percentComplete: percent,
    isCompleted,
    lastReadAt: nowIso,
    createdAt: prevData?.createdAt || nowIso,
    updatedAt: nowIso,
    ...(typeof params.lastZoom === 'number' && params.lastZoom >= 0.25 && params.lastZoom <= 5
      ? { lastZoom: params.lastZoom }
      : {}),
    ...(isCompleted ? { completedAt: prevData?.completedAt || nowIso } : {}),
  };

  if (uid && ebookId) {
    currentMap[ebookId] = docData;
    writeJsonStorage(`${PROGRESS_STORAGE_PREFIX}${uid}`, currentMap);
  }
  return docData;
}

export function buildEbookBookmarkId(userId: string, ebookId: string, pageNumber: number): string {
  const safePage = Math.max(1, Math.floor(Number(pageNumber) || 1));
  return `ebm_${userId.trim()}_${ebookId.trim()}_${safePage}`;
}

function readAllUserBookmarks(uid: string): EbookBookmark[] {
  const stored = readJsonStorage<EbookBookmark[]>(`${BOOKMARKS_STORAGE_PREFIX}${uid}`);
  if (!Array.isArray(stored)) return [];
  return stored.filter((b) => b && typeof b === 'object' && typeof b.id === 'string');
}

export function getCachedStudentEbookBookmarksSync(userId: string, ebookId: string): EbookBookmark[] {
  const uid = String(userId || '').trim();
  const bid = String(ebookId || '').trim();
  if (!uid || !bid) return [];
  return readAllUserBookmarks(uid)
    .filter((b) => b.ebookId === bid)
    .sort((a, b) => a.pageNumber - b.pageNumber);
}

export async function fetchStudentEbookBookmarks(
  userId: string,
  ebookId: string
): Promise<EbookBookmark[]> {
  return getCachedStudentEbookBookmarksSync(userId, ebookId);
}

export async function saveEbookBookmark(params: {
  userId: string;
  ebookId: string;
  pageNumber: number;
  label?: string;
  note?: string;
}): Promise<EbookBookmark> {
  const uid = String(params.userId || '').trim();
  const bid = String(params.ebookId || '').trim();
  const page = Math.max(1, Math.min(50000, Math.floor(params.pageNumber || 1)));
  const id = buildEbookBookmarkId(uid, bid, page);
  const nowIso = new Date().toISOString();

  const existingList = uid ? readAllUserBookmarks(uid) : [];
  const existing = existingList.find((b) => b.id === id);
  const prevCreated = existing?.createdAt || nowIso;

  const payload: EbookBookmark = {
    id,
    userId: uid,
    ebookId: bid,
    pageNumber: page,
    createdAt: prevCreated,
    updatedAt: nowIso,
    ...(params.label?.trim() ? { label: params.label.trim().slice(0, 160) } : {}),
    ...(params.note?.trim() ? { note: params.note.trim().slice(0, 1000) } : {}),
  };

  if (uid) {
    const next = [...existingList.filter((b) => b.id !== id), payload];
    writeJsonStorage(`${BOOKMARKS_STORAGE_PREFIX}${uid}`, next);
  }
  return payload;
}

export async function deleteEbookBookmark(bookmarkId: string): Promise<void> {
  const cleanId = String(bookmarkId || '').trim();
  if (!cleanId) return;
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(BOOKMARKS_STORAGE_PREFIX)) {
        keys.push(k);
      }
    }
    for (const k of keys) {
      const list = readJsonStorage<EbookBookmark[]>(k);
      if (!Array.isArray(list)) continue;
      if (list.some((b) => b && b.id === cleanId)) {
        writeJsonStorage(
          k,
          list.filter((b) => b && b.id !== cleanId)
        );
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export async function saveEbookReadingSession(params: {
  id: string;
  userId: string;
  ebookId: string;
  startedAt: string;
  endedAt?: string;
  durationSeconds: number;
  startPage: number;
  endPage: number;
  pagesRead: number;
  devicePlatform?: 'web' | 'android' | 'ios';
}): Promise<void> {
  const uid = String(params.userId || '').trim();
  const bid = String(params.ebookId || '').trim();
  if (!uid || !bid || !params.id) return;

  const safeDuration = Math.max(0, Math.min(86400, Math.floor(params.durationSeconds || 0)));
  if (safeDuration < 3) return; // Ignore instant bounces

  const nowIso = new Date().toISOString();
  const platform =
    params.devicePlatform === 'android' || params.devicePlatform === 'ios'
      ? params.devicePlatform
      : 'web';

  const payload: EbookReadingSession = {
    id: params.id,
    userId: uid,
    ebookId: bid,
    startedAt: params.startedAt || nowIso,
    endedAt: params.endedAt || nowIso,
    durationSeconds: safeDuration,
    startPage: Math.max(1, Math.min(50000, Math.floor(params.startPage || 1))),
    endPage: Math.max(1, Math.min(50000, Math.floor(params.endPage || 1))),
    pagesRead: Math.max(0, Math.min(50000, Math.floor(params.pagesRead || 0))),
    devicePlatform: platform,
    createdAt: params.startedAt || nowIso,
    updatedAt: nowIso,
  };

  const key = `${SESSIONS_STORAGE_PREFIX}${uid}`;
  const existing = readJsonStorage<EbookReadingSession[]>(key);
  const filtered = Array.isArray(existing) ? existing.filter((s) => s && s.id !== params.id) : [];
  filtered.unshift(payload);
  writeJsonStorage(key, filtered.slice(0, MAX_LOCAL_SESSIONS));
}
