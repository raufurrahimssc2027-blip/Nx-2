/**
 * Lightweight IndexedDB cache for authorized E-Book PDF blobs (zero Firebase imports).
 *
 * Once a book's PDF bytes are downloaded from Google Drive, they remain cached
 * on-device keyed by `(userId, ebookId, mode, version)` where `version` tracks
 * `updatedAt` (and the Drive file ID suffix for free books).
 *
 * Reopening a cached book with an unchanged version loads directly from IndexedDB
 * without re-downloading — unless the cached file is evicted, cleared, or outdated.
 * When a newer version is stored, older cached versions of the same book/mode/user
 * are automatically removed.
 *
 * Gracefully degrades to a safe no-op in SSR/Node, private browsing, or WebViews
 * where IndexedDB is unavailable or storage is full.
 */

import type { Ebook, UserBook } from '../types/ebook';

const DB_NAME = 'nexora_ebook_pdf_cache_v1';
const DB_VERSION = 2;
const STORE_NAME = 'pdfs';
const CATALOG_STORE_NAME = 'catalog_books';
const DRIVE_SOURCES_STORE_NAME = 'drive_sources';
const OWNED_BOOKS_STORE_NAME = 'owned_books';

const MAX_CACHED_BOOKS = 12;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024; // 200 MB
/** Retained for backwards compatibility; validity is version-based by default. */
export const FREE_PDF_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Retained for backwards compatibility; paid entitlement is checked separately in Phase A. */
export const PAID_PDF_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface CachedEbookPdfEntry {
  key: string;
  userId: string;
  ebookId: string;
  blob: Blob;
  size: number;
  previewMode: boolean;
  previewPages?: number;
  totalPages?: number;
  accessType: 'free' | 'paid';
  cachedAt: number;
  lastAccessedAt: number;
}

export interface CachedCatalogBookRecord {
  id: string;
  book: Ebook;
  cachedAt: number;
}

export interface CachedDriveSourceRecord {
  key: string;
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

export interface CachedOwnedBookRecord {
  key: string;
  userId: string;
  ebookId: string;
  userBook: UserBook;
  cachedAt: number;
}

export function buildEbookPdfCacheKey(params: {
  userId: string;
  ebookId: string;
  preview: boolean;
  version?: string;
}): string {
  const uid = String(params.userId || '').trim();
  const bid = String(params.ebookId || '').trim();
  const mode = params.preview ? 'p' : 'f';
  const ver = String(params.version || 'v0').trim().slice(0, 80);
  return `${uid}::${bid}::${mode}::${ver}`;
}

let _dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (_dbPromise) return _dbPromise;

  _dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('ebookId', 'ebookId', { unique: false });
          store.createIndex('lastAccessedAt', 'lastAccessedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(CATALOG_STORE_NAME)) {
          db.createObjectStore(CATALOG_STORE_NAME, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(DRIVE_SOURCES_STORE_NAME)) {
          const sourceStore = db.createObjectStore(DRIVE_SOURCES_STORE_NAME, { keyPath: 'key' });
          sourceStore.createIndex('ebookId', 'ebookId', { unique: false });
          sourceStore.createIndex('cacheUserId', 'cacheUserId', { unique: false });
        }
        if (!db.objectStoreNames.contains(OWNED_BOOKS_STORE_NAME)) {
          const ownedStore = db.createObjectStore(OWNED_BOOKS_STORE_NAME, { keyPath: 'key' });
          ownedStore.createIndex('userId', 'userId', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          _dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        _dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      _dbPromise = null;
      resolve(null);
    }
  });

  return _dbPromise;
}

function isQuotaError(err: unknown): boolean {
  const name = String((err as any)?.name || '');
  const msg = String((err as any)?.message || '').toLowerCase();
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || msg.includes('quota');
}

function isNonEmptyBlob(value: unknown): value is Blob {
  return typeof Blob !== 'undefined' && value instanceof Blob && value.size > 0;
}

export async function getCachedEbookPdf(
  key: string,
  options?: { maxAgeMs?: number; skipTouch?: boolean }
): Promise<{ entry: CachedEbookPdfEntry; isFresh: boolean } | null> {
  if (!key) return null;
  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const entry = req.result as CachedEbookPdfEntry | undefined;
        if (!entry || !isNonEmptyBlob(entry.blob)) {
          resolve(null);
          return;
        }
        // Version-based validity by default (reopening an unchanged book never re-downloads)
        const isFresh =
          typeof options?.maxAgeMs === 'number' && options.maxAgeMs >= 0
            ? Date.now() - entry.cachedAt < options.maxAgeMs
            : true;
        if (!options?.skipTouch) {
          void touchCachedEntry(db, key);
        }
        resolve({ entry, isFresh });
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function hasCachedEbookPdf(key: string): Promise<boolean> {
  const hit = await getCachedEbookPdf(key, { skipTouch: true });
  return Boolean(hit);
}

/**
 * Returns the most recently cached PDF blob for a given `(userId, ebookId, preview)`
 * regardless of version. Used strictly as an offline/transient fallback when a
 * newer version cannot be downloaded (never used after a `403` revocation).
 */
export async function getLatestCachedEbookPdfForBook(params: {
  userId: string;
  ebookId: string;
  preview: boolean;
}): Promise<CachedEbookPdfEntry | null> {
  const uid = String(params.userId || '').trim();
  const bid = String(params.ebookId || '').trim();
  if (!uid || !bid) return null;
  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index('ebookId');
      const req = index.getAll(bid);
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as CachedEbookPdfEntry[]) : [];
        const matches = rows
          .filter(
            (r) =>
              r &&
              r.userId === uid &&
              Boolean(r.previewMode) === Boolean(params.preview) &&
              isNonEmptyBlob(r.blob)
          )
          .sort((a, b) => (b.cachedAt || 0) - (a.cachedAt || 0));
        resolve(matches[0] || null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function touchCachedEntry(db: IDBDatabase, key: string): Promise<void> {
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => {
      const record = req.result as CachedEbookPdfEntry | undefined;
      if (record) {
        record.lastAccessedAt = Date.now();
        try {
          store.put(record);
        } catch {
          // Ignore touch failures
        }
      }
    };
  } catch {
    // Ignore touch failures
  }
}

async function evictOldEntries(db: IDBDatabase, incoming: CachedEbookPdfEntry): Promise<void> {
  const records = await new Promise<CachedEbookPdfEntry[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

  const toDelete: string[] = [];
  const remaining: CachedEbookPdfEntry[] = [];

  for (const rec of records) {
    if (!rec || rec.key === incoming.key) continue;
    // Always purge older cached versions of the same user + book + preview mode
    if (
      rec.userId === incoming.userId &&
      rec.ebookId === incoming.ebookId &&
      Boolean(rec.previewMode) === Boolean(incoming.previewMode)
    ) {
      toDelete.push(rec.key);
      continue;
    }
    remaining.push(rec);
  }

  remaining.sort((a, b) => (a.lastAccessedAt || a.cachedAt || 0) - (b.lastAccessedAt || b.cachedAt || 0));

  let totalBytes = remaining.reduce((sum, r) => sum + (Number(r.size) || r.blob?.size || 0), 0);
  let keptCount = remaining.length;

  for (const rec of remaining) {
    if (keptCount + 1 <= MAX_CACHED_BOOKS && totalBytes + incoming.size <= MAX_TOTAL_BYTES) {
      break;
    }
    toDelete.push(rec.key);
    keptCount -= 1;
    totalBytes -= Number(rec.size) || rec.blob?.size || 0;
  }

  if (toDelete.length === 0) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const k of toDelete) {
        store.delete(k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function putEntryOnce(db: IDBDatabase, entry: CachedEbookPdfEntry): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Stores a PDF blob in IndexedDB, returning `true` only when the write actually succeeds.
 */
export async function setCachedEbookPdf(
  entry: Omit<CachedEbookPdfEntry, 'size' | 'cachedAt' | 'lastAccessedAt'>
): Promise<boolean> {
  if (!entry.key || !isNonEmptyBlob(entry.blob)) return false;
  if (entry.blob.size > MAX_TOTAL_BYTES) return false; // Skip single oversized PDF

  const db = await openCacheDb();
  if (!db) return false;

  const now = Date.now();
  const fullEntry: CachedEbookPdfEntry = {
    ...entry,
    size: entry.blob.size,
    cachedAt: now,
    lastAccessedAt: now,
  };

  try {
    await evictOldEntries(db, fullEntry);
    await putEntryOnce(db, fullEntry);
    return true;
  } catch (err) {
    if (!isQuotaError(err)) return false;
    // Retry once after clearing all older cached books to fit this one
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
      await putEntryOnce(db, fullEntry);
      return true;
    } catch {
      // Device storage genuinely full — fail silently without blocking reading
      return false;
    }
  }
}

export async function clearEbookPdfCacheForBook(ebookId: string, userId?: string): Promise<void> {
  const cleanId = String(ebookId || '').trim();
  const cleanUid = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanId) return;
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('ebookId');
      const req = cleanUid ? index.getAll(cleanId) : index.getAllKeys(cleanId);
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? req.result : [];
        if (cleanUid) {
          for (const row of rows as CachedEbookPdfEntry[]) {
            if (row && row.userId === cleanUid) {
              store.delete(row.key);
            }
          }
        } else {
          for (const k of rows) {
            store.delete(k as IDBValidKey);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Clears cached paid PDF blobs for a specific user (or all users when omitted)
 * on sign-out or account switch while leaving public free-book caches intact.
 */
export async function clearPaidEbookPdfCacheForUser(userId?: string): Promise<void> {
  const cleanUid = typeof userId === 'string' ? userId.trim() : '';
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as CachedEbookPdfEntry[]) : [];
        for (const row of rows) {
          if (!row) continue;
          const isPaidOrScopedUser = row.accessType === 'paid' || (row.userId !== 'public' && Boolean(row.userId));
          if (!isPaidOrScopedUser) continue;
          if (!cleanUid || row.userId === cleanUid) {
            store.delete(row.key);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ============================================================================
// Persistent IndexedDB stores for local-first Catalog, Drive URLs & Ownership
// (Survives app restarts and localStorage eviction; zero Firebase dependencies)
// ============================================================================

export async function setCachedCatalogBooksIdb(books: Ebook[]): Promise<void> {
  if (!Array.isArray(books)) return;
  const db = await openCacheDb();
  if (!db) return;

  const now = Date.now();
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(CATALOG_STORE_NAME, 'readwrite');
      const store = tx.objectStore(CATALOG_STORE_NAME);
      store.clear();
      for (const book of books) {
        if (book && typeof book.id === 'string' && book.id.trim() && book.status === 'published') {
          const record: CachedCatalogBookRecord = {
            id: book.id.trim(),
            book,
            cachedAt: now,
          };
          store.put(record);
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function upsertCachedCatalogBookIdb(book: Ebook): Promise<void> {
  if (!book || typeof book.id !== 'string' || !book.id.trim() || book.status !== 'published') return;
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(CATALOG_STORE_NAME, 'readwrite');
      const record: CachedCatalogBookRecord = {
        id: book.id.trim(),
        book,
        cachedAt: Date.now(),
      };
      tx.objectStore(CATALOG_STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedCatalogBooksIdb(): Promise<Ebook[]> {
  const db = await openCacheDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CATALOG_STORE_NAME, 'readonly');
      const req = tx.objectStore(CATALOG_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as CachedCatalogBookRecord[]) : [];
        const books = rows
          .map((r) => r?.book)
          .filter((b): b is Ebook => Boolean(b && b.id && b.status === 'published'))
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        resolve(books);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getCachedCatalogBookIdb(ebookId: string): Promise<Ebook | null> {
  const cleanId = String(ebookId || '').trim();
  if (!cleanId) return null;
  const db = await openCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CATALOG_STORE_NAME, 'readonly');
      const req = tx.objectStore(CATALOG_STORE_NAME).get(cleanId);
      req.onsuccess = () => {
        const rec = req.result as CachedCatalogBookRecord | undefined;
        resolve(rec?.book && rec.book.id === cleanId ? rec.book : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function buildDriveSourceRecordKey(cacheUserId: string, ebookId: string): string {
  return `${String(cacheUserId || '').trim()}::${String(ebookId || '').trim()}`;
}

export async function setCachedDriveSourceIdb(
  entry: Omit<CachedDriveSourceRecord, 'key'>
): Promise<void> {
  if (!entry?.ebookId || !entry.cacheUserId) return;
  const db = await openCacheDb();
  if (!db) return;

  const key = buildDriveSourceRecordKey(entry.cacheUserId, entry.ebookId);
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DRIVE_SOURCES_STORE_NAME, 'readwrite');
      tx.objectStore(DRIVE_SOURCES_STORE_NAME).put({ ...entry, key });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedDriveSourceIdb(
  ebookId: string,
  userId?: string
): Promise<CachedDriveSourceRecord | null> {
  const cleanBookId = String(ebookId || '').trim();
  if (!cleanBookId) return null;
  const db = await openCacheDb();
  if (!db) return null;

  const uid = String(userId || '').trim();
  const scopes = uid && uid !== 'public' && uid !== 'guest' ? [uid, 'public'] : ['public'];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DRIVE_SOURCES_STORE_NAME, 'readonly');
      const store = tx.objectStore(DRIVE_SOURCES_STORE_NAME);
      const tryScope = (idx: number) => {
        if (idx >= scopes.length) {
          resolve(null);
          return;
        }
        const scope = scopes[idx];
        const req = store.get(buildDriveSourceRecordKey(scope, cleanBookId));
        req.onsuccess = () => {
          const rec = req.result as CachedDriveSourceRecord | undefined;
          if (rec && rec.ebookId === cleanBookId && rec.pdfDriveFileId) {
            if (rec.accessType === 'paid' && rec.cacheUserId !== uid) {
              tryScope(idx + 1);
              return;
            }
            resolve(rec);
            return;
          }
          tryScope(idx + 1);
        };
        req.onerror = () => tryScope(idx + 1);
      };
      tryScope(0);
    } catch {
      resolve(null);
    }
  });
}

export async function clearCachedDriveSourceIdb(ebookId: string, userId?: string): Promise<void> {
  const cleanBookId = String(ebookId || '').trim();
  if (!cleanBookId) return;
  const cleanUid = typeof userId === 'string' ? userId.trim() : '';
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DRIVE_SOURCES_STORE_NAME, 'readwrite');
      const store = tx.objectStore(DRIVE_SOURCES_STORE_NAME);
      if (cleanUid) {
        store.delete(buildDriveSourceRecordKey(cleanUid, cleanBookId));
      } else {
        const index = store.index('ebookId');
        const req = index.getAllKeys(cleanBookId);
        req.onsuccess = () => {
          const keys = Array.isArray(req.result) ? req.result : [];
          for (const k of keys) {
            store.delete(k as IDBValidKey);
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearPaidDriveSourcesIdbForUser(userId?: string): Promise<void> {
  const cleanUid = typeof userId === 'string' ? userId.trim() : '';
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DRIVE_SOURCES_STORE_NAME, 'readwrite');
      const store = tx.objectStore(DRIVE_SOURCES_STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as CachedDriveSourceRecord[]) : [];
        for (const row of rows) {
          if (!row) continue;
          const isPaidOrScoped = row.accessType === 'paid' || (row.cacheUserId !== 'public' && Boolean(row.cacheUserId));
          if (!isPaidOrScoped) continue;
          if (!cleanUid || row.cacheUserId === cleanUid) {
            store.delete(row.key);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function setCachedOwnedBooksIdb(userId: string, userBooks: UserBook[]): Promise<void> {
  const uid = String(userId || '').trim();
  if (!uid || uid === 'public' || uid === 'guest') return;
  const db = await openCacheDb();
  if (!db) return;

  const now = Date.now();
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(OWNED_BOOKS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OWNED_BOOKS_STORE_NAME);
      const index = store.index('userId');
      const req = index.getAllKeys(uid);
      req.onsuccess = () => {
        const existingKeys = Array.isArray(req.result) ? req.result : [];
        for (const k of existingKeys) {
          store.delete(k as IDBValidKey);
        }
        for (const ub of userBooks) {
          if (ub && ub.userId === uid && ub.ebookId && ub.status === 'active') {
            const record: CachedOwnedBookRecord = {
              key: buildDriveSourceRecordKey(uid, ub.ebookId),
              userId: uid,
              ebookId: ub.ebookId,
              userBook: ub,
              cachedAt: now,
            };
            store.put(record);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedOwnedBooksIdb(userId: string): Promise<UserBook[]> {
  const uid = String(userId || '').trim();
  if (!uid || uid === 'public' || uid === 'guest') return [];
  const db = await openCacheDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OWNED_BOOKS_STORE_NAME, 'readonly');
      const index = tx.objectStore(OWNED_BOOKS_STORE_NAME).index('userId');
      const req = index.getAll(uid);
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as CachedOwnedBookRecord[]) : [];
        resolve(rows.map((r) => r?.userBook).filter((ub): ub is UserBook => Boolean(ub && ub.ebookId)));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function clearCachedOwnedBooksIdbForUser(userId?: string): Promise<void> {
  const cleanUid = typeof userId === 'string' ? userId.trim() : '';
  const db = await openCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(OWNED_BOOKS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OWNED_BOOKS_STORE_NAME);
      if (!cleanUid) {
        store.clear();
      } else {
        const req = store.index('userId').getAllKeys(cleanUid);
        req.onsuccess = () => {
          const keys = Array.isArray(req.result) ? req.result : [];
          for (const k of keys) {
            store.delete(k as IDBValidKey);
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
