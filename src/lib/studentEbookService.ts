import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db, getAppCheckTokenSafe } from './firebase';
import { buildApiUrl } from './apiConfig';
import { getAndroidVersionHeaders } from './appUpdateService';
import {
  buildEbookDrivePdfDownloadUrl,
  buildUserBookId,
  buildEbookDriveThumbnailUrl,
  isValidEbookDriveFileId,
  parseEbookDriveLink,
} from './ebookDriveUtils';
import {
  buildEbookPdfCacheKey,
  clearEbookPdfCacheForBook,
  getCachedEbookPdf,
  setCachedEbookPdf,
} from './ebookPdfCache';
import {
  buildFreeEbookResolvedSource,
  clearCachedEbookDriveUrl,
  fetchLocalOrDriveEbookPdf,
  getCachedEbookDriveUrl,
  getEbookClassBatchList,
  saveCachedEbookDriveUrl,
  syncLocalCatalogToStorageAndIdb,
  syncLocalUserBooksToStorageAndIdb,
  upsertLocalCatalogBookToStorageAndIdb,
  type ResolvedEbookSource,
} from './ebookLocalReaderService';
import {
  EBOOKS_COLLECTION,
  EBOOK_CATALOG_STORAGE_KEY,
  USER_BOOKS_COLLECTION,
  formatEbookFirestoreError,
  isEbookQuotaError,
} from './ebookService';
import type {
  Ebook,
  UserBook,
  UserProfile,
} from '../types';

export {
  buildCachedEbookResolvedSource,
  buildEbookBookmarkId,
  buildFreeEbookResolvedSource,
  buildResolvedEbookCacheVersion,
  buildResolvedPdfCacheKey,
  buildResolvedSourceFromCachedDriveUrl,
  claimFreeEbookLocally,
  clearCachedEbookDriveUrl,
  clearPaidEbookDriveUrlsForUser,
  deleteEbookBookmark,
  extractDrivePdfRefFromBook,
  fetchLocalOrDriveEbookPdf,
  fetchStudentEbookBookmarks,
  fetchStudentReadingProgressMap,
  getCachedEbookDriveUrl,
  getCachedStudentEbookBookmarksSync,
  getCachedStudentReadingProgressMapSync,
  getEbookClassBatchList,
  hasLocalCachedPdfForSource,
  hydrateLocalCatalogSnapshot,
  resolveEbookStrictlyLocal,
  saveCachedEbookDriveUrl,
  saveEbookBookmark,
  saveEbookReadingProgress,
  saveEbookReadingSession,
  type CachedEbookDriveUrlEntry,
  type EbookClassBatchEntry,
  type LocalEbookPdfResult,
  type ResolvedEbookSource,
  type StrictLocalResolveFailureReason,
  type StrictLocalResolveResult,
} from './ebookLocalReaderService';

export type EbookStoreAccessFilter = 'all' | 'free' | 'paid';
export type EbookStoreSort = 'newest' | 'title_asc' | 'price_asc' | 'price_desc';

export interface EbookPurchaseRequestResult {
  ok: boolean;
  requestId: string;
  confirmLink: string;
  ebookId: string;
  ebookTitle: string;
  authoritativePrice: number;
  currency: string;
  status: 'pending';
  alreadyOwned?: boolean;
}

export interface EbookStreamResult {
  ok: boolean;
  blob?: Blob;
  previewMode?: boolean;
  previewPages?: number;
  totalPages?: number;
  status: number;
  error?: string;
  configurationRequired?: boolean;
  /** Validated Drive file ID used solely for seamless in-reader fallback on entitled/free books when raw streaming fails. */
  embedFallbackFileId?: string;
}

export interface ResolveEbookResult {
  ok: boolean;
  status: number;
  book?: Ebook;
  access?: {
    isOwned: boolean;
    isFree: boolean;
    previewMode: boolean;
    previewPages: number;
  };
  source?: ResolvedEbookSource;
  error?: string;
  previewAvailable?: boolean;
  previewPages?: number;
  configurationRequired?: boolean;
}

// Class/batch helpers re-exported from ebookLocalReaderService

/**
 * Checks whether an e-book belongs to the given Class/Batch ID (primary or secondary).
 */
export function ebookMatchesClassBatch(
  book: Pick<Ebook, 'classBatchId' | 'classBatchName' | 'classBatchIds' | 'classBatchNames'>,
  classBatchId: string
): boolean {
  const target = String(classBatchId || '').trim();
  if (!target || target === 'all') return true;
  if (book.classBatchId === target) return true;
  return Array.isArray(book.classBatchIds) && book.classBatchIds.includes(target);
}

/**
 * Strips any accidental private PDF references so student-facing objects never carry them.
 */
export function sanitizeStudentEbook(raw: Record<string, any>, fallbackId: string): Ebook {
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

const CATALOG_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const USER_BOOKS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const USER_BOOKS_STORAGE_PREFIX = 'nx_eb_owned_v1_';
const EBOOK_QUOTA_COOLDOWN_MS = 3 * 60 * 1000; // 3 minutes client cooldown after Firestore 429

let memCatalogCache: { cachedAt: number; ebooks: Ebook[] } | null = null;
let inflightCatalogReq: Promise<Ebook[]> | null = null;
const memUserBooksCache = new Map<string, { cachedAt: number; userBooks: UserBook[] }>();
const inflightUserBooksReq = new Map<string, Promise<UserBook[]>>();
let quotaCooldownUntilMs = 0;
let quotaCooldownMessage =
  'Firestore daily quota is temporarily exhausted and this book URL is not cached on this device yet. Please wait for quota reset or try again shortly.';

export function isEbookQuotaCooldownActive(nowMs: number = Date.now()): boolean {
  return nowMs < quotaCooldownUntilMs;
}

export function getEbookQuotaCooldownMessage(): string {
  return quotaCooldownMessage;
}

export function markEbookQuotaExhausted(message?: string, nowMs: number = Date.now()): void {
  quotaCooldownUntilMs = Math.max(quotaCooldownUntilMs, nowMs + EBOOK_QUOTA_COOLDOWN_MS);
  if (message && message.trim()) {
    quotaCooldownMessage = message.trim();
  }
}

export function resetEbookQuotaCooldownForTests(): void {
  quotaCooldownUntilMs = 0;
  quotaCooldownMessage =
    'Firestore daily quota is temporarily exhausted and this book URL is not cached on this device yet. Please wait for quota reset or try again shortly.';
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

export function invalidateStudentEbookCatalogCache(): void {
  memCatalogCache = null;
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(EBOOK_CATALOG_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function readStoredCatalogCache(): { cachedAt: number; ebooks: Ebook[] } | null {
  const stored = readJsonStorage<{ cachedAt?: number; ebooks?: Record<string, any>[] }>(
    EBOOK_CATALOG_STORAGE_KEY
  );
  if (!stored || !Array.isArray(stored.ebooks)) return null;
  const cachedAt = typeof stored.cachedAt === 'number' && Number.isFinite(stored.cachedAt) ? stored.cachedAt : 0;
  const ebooks = stored.ebooks
    .filter((b) => b && typeof b === 'object')
    .map((b) => sanitizeStudentEbook(b, String(b.id || '')))
    .filter((b) => b.id && b.status === 'published');
  return { cachedAt, ebooks };
}

function writeCatalogCache(ebooks: Ebook[]): void {
  const entry = { cachedAt: Date.now(), ebooks };
  memCatalogCache = entry;
  writeJsonStorage(EBOOK_CATALOG_STORAGE_KEY, entry);
  syncLocalCatalogToStorageAndIdb(ebooks);
}

function upsertCachedCatalogBook(book: Ebook): void {
  if (!book?.id || book.status !== 'published') return;
  const current = getCachedPublishedBooksSync();
  const existingIdx = current.findIndex((b) => b.id === book.id);
  const next =
    existingIdx >= 0
      ? current.map((b, i) => (i === existingIdx ? book : b))
      : [book, ...current];
  next.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  writeCatalogCache(next);
  upsertLocalCatalogBookToStorageAndIdb(book);
}

/**
 * Synchronous read of already-cached published e-books (0 network, 0 Firebase calls).
 */
export function getCachedPublishedBooksSync(): Ebook[] {
  const stored = readStoredCatalogCache();
  if (!stored && getSafeLocalStorage()) {
    memCatalogCache = null;
    return [];
  }
  if (stored && (!memCatalogCache || stored.cachedAt > memCatalogCache.cachedAt)) {
    memCatalogCache = stored;
  }
  return memCatalogCache ? memCatalogCache.ebooks : [];
}

function filterActiveUserBooks(list: UserBook[]): UserBook[] {
  const nowMs = Date.now();
  return list
    .filter((ub) => {
      if (!ub || ub.status !== 'active') return false;
      if (ub.expiresAt) {
        const expMs = new Date(ub.expiresAt).getTime();
        if (Number.isFinite(expMs) && expMs <= nowMs) return false;
      }
      return true;
    })
    .sort((a, b) => new Date(b.purchasedAt || b.createdAt).getTime() - new Date(a.purchasedAt || a.createdAt).getTime());
}

function readStoredUserBooks(uid: string): { cachedAt: number; userBooks: UserBook[] } | null {
  const stored = readJsonStorage<{ cachedAt?: number; userBooks?: UserBook[] }>(
    `${USER_BOOKS_STORAGE_PREFIX}${uid}`
  );
  if (!stored || !Array.isArray(stored.userBooks)) return null;
  const cachedAt = typeof stored.cachedAt === 'number' && Number.isFinite(stored.cachedAt) ? stored.cachedAt : 0;
  return { cachedAt, userBooks: filterActiveUserBooks(stored.userBooks) };
}

function writeUserBooksCache(uid: string, userBooks: UserBook[]): void {
  const active = filterActiveUserBooks(userBooks);
  const entry = { cachedAt: Date.now(), userBooks: active };
  memUserBooksCache.set(uid, entry);
  writeJsonStorage(`${USER_BOOKS_STORAGE_PREFIX}${uid}`, entry);
  syncLocalUserBooksToStorageAndIdb(uid, active);
}

/**
 * Synchronous read of already-cached active userBooks for a user (0 network, 0 Firebase calls).
 */
export function getCachedStudentUserBooksSync(userId: string): UserBook[] {
  const uid = String(userId || '').trim();
  if (!uid) return [];
  let cached = memUserBooksCache.get(uid) || null;
  const stored = readStoredUserBooks(uid);
  if (stored && (!cached || stored.cachedAt > cached.cachedAt)) {
    cached = stored;
    memUserBooksCache.set(uid, stored);
  }
  return cached ? cached.userBooks : [];
}

/**
 * Checks whether the student's cached `userBooks` list is within its local TTL (0 network calls).
 */
export function isUserBooksCacheFreshSync(userId: string): boolean {
  const uid = String(userId || '').trim();
  if (!uid) return false;
  let cached = memUserBooksCache.get(uid) || null;
  const stored = readStoredUserBooks(uid);
  if (stored && (!cached || stored.cachedAt > cached.cachedAt)) {
    cached = stored;
    memUserBooksCache.set(uid, stored);
  }
  return Boolean(cached && Date.now() - cached.cachedAt < USER_BOOKS_CACHE_TTL_MS);
}

function upsertCachedUserBook(uid: string, userBook: UserBook): void {
  const current = memUserBooksCache.get(uid)?.userBooks || readStoredUserBooks(uid)?.userBooks || [];
  const next = [userBook, ...current.filter((ub) => ub.ebookId !== userBook.ebookId)];
  writeUserBooksCache(uid, next);
}

function removeCachedUserBook(uid: string, ebookId: string): void {
  const current = memUserBooksCache.get(uid)?.userBooks || readStoredUserBooks(uid)?.userBooks;
  if (!current || !current.some((ub) => ub.ebookId === ebookId)) return;
  writeUserBooksCache(
    uid,
    current.filter((ub) => ub.ebookId !== ebookId)
  );
}

/**
 * Fetches all published e-books with zero Firestore reads on cache hit:
 * 1. Fresh in-memory / localStorage cache (15 min TTL)
 * 2. Server-cached `/api/ebooks/catalog` endpoint (0 Firestore reads on server hit)
 * 3. Direct Firestore `ebooks` query fallback (only if backend endpoint is unavailable)
 * 4. Stale localStorage cache fallback (if Firestore quota is exhausted or offline)
 */
export async function fetchPublishedEbooks(
  options: { forceRefresh?: boolean; fetchImpl?: typeof fetch } = {}
): Promise<Ebook[]> {
  const forceRefresh = Boolean(options.forceRefresh);
  const fetchFn = options.fetchImpl ?? fetch;
  const stored = readStoredCatalogCache();

  // If admin cleared/updated localStorage, keep in-memory cache synchronized
  if (!stored && getSafeLocalStorage()) {
    memCatalogCache = null;
  } else if (stored && (!memCatalogCache || stored.cachedAt > memCatalogCache.cachedAt)) {
    memCatalogCache = stored;
  }

  if (!forceRefresh && memCatalogCache && Date.now() - memCatalogCache.cachedAt < CATALOG_CACHE_TTL_MS) {
    return memCatalogCache.ebooks;
  }

  if (isEbookQuotaCooldownActive()) {
    if (memCatalogCache) return memCatalogCache.ebooks;
    if (stored) return stored.ebooks;
    throw new Error(getEbookQuotaCooldownMessage());
  }

  if (!forceRefresh && inflightCatalogReq) {
    return inflightCatalogReq;
  }

  const run = async (): Promise<Ebook[]> => {
    // Prefer server-cached catalog endpoint (shared across all users — avoids per-user Firestore reads)
    try {
      const res = await fetchFn(buildApiUrl('/api/ebooks/catalog'), {
        method: 'GET',
        headers: { ...getAndroidVersionHeaders() },
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json?.ok && Array.isArray(json.ebooks)) {
          const list = (json.ebooks as Record<string, any>[])
            .map((raw) => sanitizeStudentEbook(raw, String(raw?.id || '')))
            .filter((b) => b.id && b.status === 'published')
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          writeCatalogCache(list);
          return list;
        }
      }
      // If server returned 429 quota error, arm cooldown and NEVER fall through to duplicate client getDocs
      if (res.status === 429) {
        const errJson = (await res.json().catch(() => ({}))) as Record<string, any>;
        markEbookQuotaExhausted(typeof errJson?.error === 'string' ? errJson.error : undefined);
        if (memCatalogCache) return memCatalogCache.ebooks;
        if (stored) return stored.ebooks;
        throw new Error(getEbookQuotaCooldownMessage());
      }
    } catch (apiErr) {
      if (isEbookQuotaError(apiErr)) {
        if (memCatalogCache) return memCatalogCache.ebooks;
        if (stored) return stored.ebooks;
        throw apiErr;
      }
      // Network/API unreachable — fall back to Firestore below
    }

    try {
      const snap = await getDocs(
        query(
          collection(db, EBOOKS_COLLECTION),
          where('status', '==', 'published'),
          limit(300)
        )
      );
      const list = snap.docs
        .map((d) => sanitizeStudentEbook(d.data() as Record<string, any>, d.id))
        .filter((b) => b.status === 'published')
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      writeCatalogCache(list);
      return list;
    } catch (err) {
      if (isEbookQuotaError(err)) {
        markEbookQuotaExhausted(
          formatEbookFirestoreError(err, 'Firestore quota exhausted while loading published e-books.')
        );
      }
      if (memCatalogCache) {
        return memCatalogCache.ebooks;
      }
      if (stored) {
        return stored.ebooks;
      }
      throw new Error(formatEbookFirestoreError(err, 'Unable to load published e-books right now.'));
    }
  };

  const promise = run().finally(() => {
    if (inflightCatalogReq === promise) {
      inflightCatalogReq = null;
    }
  });
  inflightCatalogReq = promise;
  return promise;
}

/**
 * Fetches active `userBooks` entitlements owned by the authenticated student.
 * Cached in memory & localStorage (10 min TTL) with stale fallback and cooldown on quota errors.
 */
export async function fetchStudentUserBooks(
  userId: string,
  options: { forceRefresh?: boolean } = {}
): Promise<UserBook[]> {
  const uid = String(userId || '').trim();
  if (!uid) return [];
  const forceRefresh = Boolean(options.forceRefresh);

  let cached = memUserBooksCache.get(uid) || null;
  const stored = readStoredUserBooks(uid);
  if (stored && (!cached || stored.cachedAt > cached.cachedAt)) {
    cached = stored;
    memUserBooksCache.set(uid, stored);
  }

  if (!forceRefresh && cached && Date.now() - cached.cachedAt < USER_BOOKS_CACHE_TTL_MS) {
    return cached.userBooks;
  }

  if (isEbookQuotaCooldownActive()) {
    return cached ? cached.userBooks : [];
  }

  const existingReq = inflightUserBooksReq.get(uid);
  if (!forceRefresh && existingReq) {
    return existingReq;
  }

  const promise = (async () => {
    try {
      const snap = await getDocs(
        query(
          collection(db, USER_BOOKS_COLLECTION),
          where('userId', '==', uid),
          limit(300)
        )
      );
      const list = filterActiveUserBooks(snap.docs.map((d) => ({ ...(d.data() as UserBook), id: d.id })));
      writeUserBooksCache(uid, list);
      return list;
    } catch (err) {
      if (isEbookQuotaError(err)) {
        markEbookQuotaExhausted(
          formatEbookFirestoreError(err, 'Firestore quota exhausted while checking owned books.')
        );
      }
      if (cached) {
        return cached.userBooks;
      }
      if (isEbookQuotaError(err)) {
        // Do not block reading free/cached books when Firestore quota is exhausted
        return [];
      }
      throw new Error(formatEbookFirestoreError(err, 'Unable to load your library (userBooks).'));
    }
  })().finally(() => {
    if (inflightUserBooksReq.get(uid) === promise) {
      inflightUserBooksReq.delete(uid);
    }
  });

  inflightUserBooksReq.set(uid, promise);
  return promise;
}

/**
 * Claims a free published e-book into `userBooks/ub_${uid}_${ebookId}` and updates local cache.
 * Falls back gracefully to local library storage ONLY for free published books if Firestore quota is exhausted.
 */
export async function claimFreeEbook(user: UserProfile, ebook: Ebook): Promise<{
  userBook: UserBook;
  alreadyOwned: boolean;
}> {
  const uid = auth.currentUser?.uid || user.uid || user.id;
  if (!uid) {
    throw new Error('Please sign in to claim this e-book.');
  }
  if (ebook.status !== 'published' || ebook.accessType !== 'free') {
    throw new Error('Only published free e-books can be claimed directly.');
  }

  const cachedList = memUserBooksCache.get(uid)?.userBooks || readStoredUserBooks(uid)?.userBooks || [];
  const cachedMatch = cachedList.find((ub) => ub.ebookId === ebook.id && ub.status === 'active');
  if (cachedMatch) {
    return { userBook: cachedMatch, alreadyOwned: true };
  }

  const userBookId = buildUserBookId(uid, ebook.id);
  const nowIso = new Date().toISOString();
  const payload: UserBook = {
    id: userBookId,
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

  if (isEbookQuotaCooldownActive()) {
    upsertCachedUserBook(uid, payload);
    return { userBook: payload, alreadyOwned: false };
  }

  try {
    const ref = doc(db, USER_BOOKS_COLLECTION, userBookId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const data = existing.data() as UserBook;
      if (data.status === 'active') {
        const record = { ...data, id: existing.id };
        upsertCachedUserBook(uid, record);
        return { userBook: record, alreadyOwned: true };
      }
    }
    await setDoc(ref, payload);
    upsertCachedUserBook(uid, payload);
    return { userBook: payload, alreadyOwned: false };
  } catch (err) {
    if (isEbookQuotaError(err)) {
      markEbookQuotaExhausted(
        formatEbookFirestoreError(err, 'Firestore quota exhausted while saving library entry.')
      );
      upsertCachedUserBook(uid, payload);
      return { userBook: payload, alreadyOwned: false };
    }
    throw err;
  }
}

/**
 * Creates a server-verified PENDING purchase request for a paid e-book using Nexora's
 * existing `enrollmentRequests` system. Never trusts client price or grants ownership locally.
 */
export async function createEbookPurchaseRequest(params: {
  ebookId: string;
  student: UserProfile;
}): Promise<EbookPurchaseRequestResult> {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    throw new Error('Please sign in before purchasing this e-book.');
  }
  const idToken = await fbUser.getIdToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    'Content-Type': 'application/json',
    ...getAndroidVersionHeaders(),
  };
  const appCheckToken = await getAppCheckTokenSafe();
  if (appCheckToken) {
    headers['X-Firebase-AppCheck'] = appCheckToken;
  }

  const res = await fetch(
    buildApiUrl(`/api/ebooks/${encodeURIComponent(params.ebookId)}/purchase-request`),
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        studentName: params.student.name || '',
        studentAccountNumber: params.student.accountNumber || '',
      }),
    }
  );
  const json = await res.json().catch(() => ({}));
  if (res.status === 409 && json?.alreadyOwned) {
    return {
      ok: false,
      alreadyOwned: true,
      requestId: '',
      confirmLink: '',
      ebookId: params.ebookId,
      ebookTitle: '',
      authoritativePrice: 0,
      currency: 'BDT',
      status: 'pending',
    };
  }
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error || 'Could not create purchase request.');
  }
  return json as EbookPurchaseRequestResult;
}

/**
 * Phase A: Resolves minimum book metadata and the Firebase-free PDF relay path
 * (direct for free books; short-lived sealed grant for paid books and previews).
 * Called once before mounting `<NexoraEbookReader />` when not already satisfied
 * from local caches; after this returns, reading performs ZERO Firebase requests.
 */
export async function resolveEbookForReading(
  ebookId: string,
  options?: {
    preview?: boolean;
    fetchImpl?: typeof fetch;
    idToken?: string | null;
    appCheckToken?: string | null;
    nowMs?: number;
  }
): Promise<ResolveEbookResult> {
  const cleanId = String(ebookId || '').trim();
  if (!cleanId) {
    return { ok: false, status: 400, error: 'Invalid e-book identifier.' };
  }
  const nowMs = options?.nowMs ?? Date.now();
  if (isEbookQuotaCooldownActive(nowMs)) {
    return {
      ok: false,
      status: 429,
      error: getEbookQuotaCooldownMessage(),
    };
  }

  const wantPreview = Boolean(options?.preview);
  const fetchFn = options?.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    ...getAndroidVersionHeaders(),
  };

  const fbUser = auth.currentUser;
  let uid = fbUser?.uid || '';
  let token = options?.idToken !== undefined ? options.idToken : null;
  if (token === null && fbUser) {
    try {
      token = await fbUser.getIdToken();
    } catch {
      token = null;
    }
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    const appCheck =
      options?.appCheckToken !== undefined ? options.appCheckToken : await getAppCheckTokenSafe();
    if (appCheck) {
      headers['X-Firebase-AppCheck'] = appCheck;
    }
  } else {
    uid = '';
  }

  const qs = wantPreview ? '?preview=1' : '';
  let res: Response;
  try {
    res = await fetchFn(buildApiUrl(`/api/ebooks/${encodeURIComponent(cleanId)}/source${qs}`), {
      method: 'GET',
      headers,
    });
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      error: err?.message || 'Unable to connect to the server.',
    };
  }

  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !json?.ok || !json.source || !json.book) {
    if (res.status === 403) {
      void clearEbookPdfCacheForBook(cleanId, uid || undefined);
      clearCachedEbookDriveUrl(cleanId, uid || undefined);
      if (uid) {
        removeCachedUserBook(uid, cleanId);
      }
    } else if (res.status === 429) {
      markEbookQuotaExhausted(
        typeof json?.error === 'string' ? json.error : undefined,
        nowMs
      );
    }
    return {
      ok: false,
      status: res.status,
      error: String(json?.error || `Unable to open this e-book (HTTP ${res.status}).`),
      previewAvailable: Boolean(json?.previewAvailable),
      previewPages: typeof json?.previewPages === 'number' ? json.previewPages : undefined,
      configurationRequired: Boolean(json?.configurationRequired),
    };
  }

  const book = sanitizeStudentEbook(json.book as Record<string, any>, cleanId);
  if (book.status === 'published') {
    upsertCachedCatalogBook(book);
  }
  const access = {
    isOwned: Boolean(json.access?.isOwned),
    isFree: Boolean(json.access?.isFree ?? book.accessType === 'free'),
    previewMode: Boolean(json.access?.previewMode),
    previewPages: Number(json.access?.previewPages || 0) || 0,
  };
  if (uid && !access.isFree && !access.isOwned && access.previewMode) {
    // Keep local ownership cache aligned if an entitlement was revoked
    removeCachedUserBook(uid, cleanId);
  }
  if (uid && access.isOwned) {
    const nowIso = new Date().toISOString();
    const existingUb = getCachedStudentUserBooksSync(uid).find((ub) => ub.ebookId === book.id);
    if (!existingUb) {
      upsertCachedUserBook(uid, {
        id: buildUserBookId(uid, book.id),
        userId: uid,
        ebookId: book.id,
        ebookTitle: book.title.slice(0, 200),
        accessType: access.isFree ? 'free' : 'paid',
        accessSource: access.isFree ? 'free_claim' : 'purchase',
        status: 'active',
        paymentStatus: access.isFree ? 'free' : 'paid',
        amountPaid: access.isFree ? 0 : book.price,
        currency: book.currency || 'BDT',
        purchasedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }

  const rawFileId = typeof json.source?.pdfDriveFileId === 'string' ? json.source.pdfDriveFileId.trim() : '';
  const safeFileId = !access.previewMode && isValidEbookDriveFileId(rawFileId) ? rawFileId : undefined;
  const rawDriveUrl = typeof json.source?.drivePdfUrl === 'string' ? json.source.drivePdfUrl.trim() : '';
  const safeDriveUrl =
    safeFileId &&
    /^https:\/\/((drive|docs)\.google\.com|drive\.usercontent\.google\.com)\//i.test(rawDriveUrl)
      ? rawDriveUrl
      : safeFileId
      ? buildEbookDrivePdfDownloadUrl(safeFileId)
      : undefined;
  const relayPath = typeof json.source?.relayPath === 'string' ? json.source.relayPath.trim() : '';
  const expiresAtMs =
    typeof json.source?.expiresAtMs === 'number' && Number.isFinite(json.source.expiresAtMs)
      ? json.source.expiresAtMs
      : null;

  const source: ResolvedEbookSource = {
    ebookId: book.id,
    title: book.title,
    updatedAt: String(json.source?.version || book.updatedAt || 'v0'),
    accessType: access.isFree ? 'free' : 'paid',
    previewMode: access.previewMode,
    previewPages: access.previewMode ? access.previewPages || book.previewPages : 0,
    totalPages: book.totalPages,
    cacheUserId: access.isFree ? 'public' : uid || 'guest',
    ...(safeFileId ? { pdfDriveFileId: safeFileId } : {}),
    ...(safeDriveUrl ? { drivePdfUrl: safeDriveUrl } : {}),
    relayPath,
    expiresAtMs,
  };

  // Cache retrieved Drive URL locally for full-access reads (free or server-verified owned paid)
  // so subsequent openings reuse it directly without another Firestore read.
  saveCachedEbookDriveUrl(source);

  return { ok: true, status: res.status, book, access, source };
}

/**
 * Store-level pre-sync (called OUTSIDE the Reader in E-Book Store / My E-Books) that
 * warms local 7-day sealed grants for verified owned paid books missing a fresh local grant.
 * Respects quota cooldown and never accesses Firestore from the Reader.
 */
export async function syncOwnedPaidBookGrantsForStore(
  userId: string,
  books: Ebook[],
  userBooks: UserBook[],
  options?: { fetchImpl?: typeof fetch; nowMs?: number }
): Promise<number> {
  const uid = String(userId || '').trim();
  const nowMs = options?.nowMs ?? Date.now();
  if (!uid || isEbookQuotaCooldownActive(nowMs)) return 0;

  const bookMap = new Map(books.map((b) => [b.id, b]));
  const refreshBufferMs = 6 * 60 * 60 * 1000;
  const missingIds: string[] = [];

  for (const ub of userBooks) {
    if (!ub || ub.userId !== uid || ub.status !== 'active') continue;
    const book = bookMap.get(ub.ebookId);
    if (!book || book.accessType !== 'paid') continue;
    const cached = getCachedEbookDriveUrl(book.id, uid);
    const hasFreshGrant =
      cached &&
      cached.accessType === 'paid' &&
      cached.cacheUserId === uid &&
      Boolean(cached.relayPath) &&
      (cached.expiresAtMs === null || nowMs < cached.expiresAtMs - refreshBufferMs);
    if (!hasFreshGrant) {
      missingIds.push(book.id);
    }
  }

  if (missingIds.length === 0) return 0;
  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== uid) return 0;

  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const idToken = await fbUser.getIdToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
      ...getAndroidVersionHeaders(),
    };
    const appCheck = await getAppCheckTokenSafe();
    if (appCheck) headers['X-Firebase-AppCheck'] = appCheck;

    const res = await fetchFn(buildApiUrl('/api/ebooks/owned-sources'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ ebookIds: missingIds.slice(0, 30) }),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (res.status === 429) {
      markEbookQuotaExhausted(typeof json?.error === 'string' ? json.error : undefined, nowMs);
      return 0;
    }
    if (!res.ok || !json?.ok || !json.sources || typeof json.sources !== 'object') {
      return 0;
    }

    let synced = 0;
    for (const [ebookId, rawSrc] of Object.entries(json.sources as Record<string, any>)) {
      if (!rawSrc || typeof rawSrc !== 'object') continue;
      const fileId = typeof rawSrc.pdfDriveFileId === 'string' ? rawSrc.pdfDriveFileId.trim() : '';
      const relayPath = typeof rawSrc.relayPath === 'string' ? rawSrc.relayPath.trim() : '';
      if (!isValidEbookDriveFileId(fileId) || !relayPath) continue;
      saveCachedEbookDriveUrl({
        ebookId,
        title: String(rawSrc.title || bookMap.get(ebookId)?.title || ''),
        updatedAt: String(rawSrc.updatedAt || bookMap.get(ebookId)?.updatedAt || 'v0'),
        accessType: rawSrc.accessType === 'free' ? 'free' : 'paid',
        previewMode: false,
        previewPages: 0,
        totalPages: Number(rawSrc.totalPages || bookMap.get(ebookId)?.totalPages || 0),
        cacheUserId: rawSrc.accessType === 'free' ? 'public' : uid,
        pdfDriveFileId: fileId,
        drivePdfUrl:
          typeof rawSrc.drivePdfUrl === 'string'
            ? rawSrc.drivePdfUrl
            : buildEbookDrivePdfDownloadUrl(fileId),
        relayPath,
        expiresAtMs:
          typeof rawSrc.expiresAtMs === 'number' && Number.isFinite(rawSrc.expiresAtMs)
            ? rawSrc.expiresAtMs
            : null,
      });
      synced += 1;
    }
    return synced;
  } catch {
    return 0;
  }
}

/**
 * Legacy-compatible helper to fetch an e-book PDF blob.
 * - Free books with a valid `pdfDriveFileId` delegate to the 100% Firebase-free
 *   `fetchLocalOrDriveEbookPdf` path (IndexedDB + `/api/ebooks/drive-pdf/:fileId`).
 * - Paid books and previews fall back to `/api/ebooks/:ebookId/stream` for any
 *   external caller outside the two-phase `EbookDetailsView` -> `NexoraEbookReader` flow.
 */
export async function fetchStudentEbookStreamBlob(
  ebookId: string,
  options: {
    preview?: boolean;
    version?: string;
    accessType?: 'free' | 'paid';
    pdfDriveFileId?: string;
    bypassCache?: boolean;
  } = {}
): Promise<EbookStreamResult> {
  const wantPreview = Boolean(options.preview);
  const accessType: 'free' | 'paid' = options.accessType === 'paid' ? 'paid' : 'free';

  if (!wantPreview && accessType === 'free' && isValidEbookDriveFileId(options.pdfDriveFileId)) {
    const freeSource = buildFreeEbookResolvedSource({
      id: ebookId,
      title: '',
      updatedAt: options.version || 'v0',
      totalPages: 0,
      pdfDriveFileId: options.pdfDriveFileId,
    });
    if (freeSource) {
      return fetchLocalOrDriveEbookPdf(freeSource, { bypassCache: options.bypassCache });
    }
  }

  // 2. Authenticated stream path (paid books, previews, or legacy free books without supplied file ID)
  const fbUser = auth.currentUser;
  if (!fbUser) {
    return {
      ok: false,
      status: 401,
      error: 'Please sign in to read or preview this e-book.',
    };
  }
  const cacheKey = buildEbookPdfCacheKey({
    userId: fbUser.uid,
    ebookId,
    preview: wantPreview,
    version: options.version,
  });

  const cachedHit = options.bypassCache ? null : await getCachedEbookPdf(cacheKey);
  if (cachedHit && cachedHit.isFresh) {
    return {
      ok: true,
      status: 200,
      blob: cachedHit.entry.blob,
      previewMode: cachedHit.entry.previewMode,
      previewPages: cachedHit.entry.previewPages,
      totalPages: cachedHit.entry.totalPages,
    };
  }

  const idToken = await fbUser.getIdToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    ...getAndroidVersionHeaders(),
  };
  const appCheckToken = await getAppCheckTokenSafe();
  if (appCheckToken) {
    headers['X-Firebase-AppCheck'] = appCheckToken;
  }

  const qs = wantPreview ? '?preview=1' : '';
  let res: Response;
  try {
    res = await fetch(buildApiUrl(`/api/ebooks/${encodeURIComponent(ebookId)}/stream${qs}`), {
      method: 'GET',
      headers,
    });
  } catch (networkErr: any) {
    if (cachedHit) {
      return {
        ok: true,
        status: 200,
        blob: cachedHit.entry.blob,
        previewMode: cachedHit.entry.previewMode,
        previewPages: cachedHit.entry.previewPages,
        totalPages: cachedHit.entry.totalPages,
      };
    }
    return {
      ok: false,
      status: 0,
      error: networkErr?.message || 'Unable to connect to document stream.',
    };
  }

  if (!res.ok) {
    if (res.status === 403) {
      // Purge cached PDF immediately if access was revoked or not entitled
      void clearEbookPdfCacheForBook(ebookId);
    } else if (cachedHit && res.status !== 401 && res.status !== 404) {
      // Quota exhausted / temporary backend outage — keep previously downloaded book readable
      return {
        ok: true,
        status: 200,
        blob: cachedHit.entry.blob,
        previewMode: cachedHit.entry.previewMode,
        previewPages: cachedHit.entry.previewPages,
        totalPages: cachedHit.entry.totalPages,
      };
    }
    const json = await res.json().catch(() => ({}));
    const rawFallback = typeof json?.embedFallbackFileId === 'string' ? json.embedFallbackFileId.trim() : '';
    return {
      ok: false,
      status: res.status,
      error: json?.error || `Document stream unavailable (HTTP ${res.status}).`,
      configurationRequired: Boolean(json?.configurationRequired),
      ...(isValidEbookDriveFileId(rawFallback) ? { embedFallbackFileId: rawFallback } : {}),
    };
  }

  const blob = await res.blob();
  const previewMode = res.headers.get('x-nexora-preview-mode') === 'true';
  const previewPages = Number(res.headers.get('x-nexora-preview-pages') || 0) || undefined;
  const totalPages = Number(res.headers.get('x-nexora-total-pages') || 0) || undefined;

  // Store PDF locally on-device for instant zero-quota re-opening
  void setCachedEbookPdf({
    key: cacheKey,
    userId: fbUser.uid,
    ebookId,
    blob,
    previewMode,
    previewPages,
    totalPages,
    accessType,
  });

  return {
    ok: true,
    status: res.status,
    blob,
    previewMode,
    previewPages,
    totalPages,
  };
}

/**
 * Pure filtering and sorting helper for the student E-Book Store.
 */
export function filterAndSortEbooks(
  books: Ebook[],
  filters: {
    search: string;
    classBatchId: string;
    subjectId: string;
    accessType: EbookStoreAccessFilter;
    sort: EbookStoreSort;
  }
): Ebook[] {
  const q = filters.search.trim().toLowerCase();
  const list = books.filter((book) => {
    if (book.status !== 'published') return false;
    if (!ebookMatchesClassBatch(book, filters.classBatchId)) {
      return false;
    }
    if (filters.subjectId && filters.subjectId !== 'all' && book.subjectId !== filters.subjectId) {
      return false;
    }
    if (filters.accessType !== 'all' && book.accessType !== filters.accessType) {
      return false;
    }
    if (q) {
      const classNames = getEbookClassBatchList(book).map((e) => e.name).join(' ');
      const hay = `${book.title} ${book.author} ${classNames} ${book.subjectName} ${book.description}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  switch (filters.sort) {
    case 'title_asc':
      return list.sort((a, b) => a.title.localeCompare(b.title));
    case 'price_asc':
      return list.sort((a, b) => {
        const pa = a.accessType === 'free' ? 0 : a.price;
        const pb = b.accessType === 'free' ? 0 : b.price;
        return pa - pb;
      });
    case 'price_desc':
      return list.sort((a, b) => {
        const pa = a.accessType === 'free' ? 0 : a.price;
        const pb = b.accessType === 'free' ? 0 : b.price;
        return pb - pa;
      });
    case 'newest':
    default:
      return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
}

export function formatRelativeReadTime(iso: string | undefined, language: 'bn' | 'en'): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffMins = Math.floor((Date.now() - ts) / 60000);
  if (diffMins < 2) return language === 'bn' ? 'এইমাত্র পড়েছেন' : 'Just now';
  if (diffMins < 60) return language === 'bn' ? `${diffMins} মিনিট আগে` : `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return language === 'bn' ? `${diffHours} ঘণ্টা আগে` : `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return language === 'bn' ? `${diffDays} দিন আগে` : `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString(language === 'bn' ? 'bn-BD' : 'en-US', {
    day: 'numeric',
    month: 'short',
  });
}
