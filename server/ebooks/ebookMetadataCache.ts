import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isValidEbookDriveFileId, parseEbookDriveLink } from '../../src/lib/ebookDriveUtils';
import type { Ebook } from '../../src/types/ebook';

/**
 * Server-side in-memory + temp-disk cache for E-Book metadata and Drive PDF file IDs.
 *
 * Eliminates repetitive Firestore reads whenever students browse the catalog or
 * open/stream books, and provides stale-on-quota-error resilience so already-synced
 * books stay readable even if Firestore daily quota is exhausted.
 *
 * Security boundaries:
 * - Fixed filename under os.tmpdir() (zero user input in filesystem paths).
 * - Stores ONLY sanitized public Ebook metadata and private pdfDriveFileId mappings
 *   (never OAuth tokens, Firebase credentials, user PII, or payment entitlements).
 * - Paid-book user entitlements live strictly in memory with a short TTL and are
 *   never written to disk.
 * - Uses Maps and filters unsafe prototype keys to prevent prototype pollution.
 */

const CACHE_FILE_PATH = path.join(os.tmpdir(), 'nexora-ebook-meta-cache.json');
const SAFE_KEY_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_ENTITLEMENT_ENTRIES = 5000;

export const EBOOK_META_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const EBOOK_CATALOG_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const EBOOK_ENTITLEMENT_TTL_MS = 60 * 60 * 1000; // 60 minutes

interface CachedPublicBook {
  book: Ebook;
  cachedAt: number;
}

interface CachedPrivateSource {
  pdfDriveFileId: string;
  cachedAt: number;
}

interface CachedEntitlement {
  allowed: boolean;
  cachedAt: number;
}

interface PersistedCacheSnapshot {
  version: 1;
  catalogFetchedAt: number;
  publicBooks: Array<[string, CachedPublicBook]>;
  privateSources: Array<[string, CachedPrivateSource]>;
}

const publicBooksMap = new Map<string, CachedPublicBook>();
const privateSourcesMap = new Map<string, CachedPrivateSource>();
const entitlementsMap = new Map<string, CachedEntitlement>();
let catalogFetchedAt = 0;
let hydratedFromDisk = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function isSafeCacheId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  const clean = id.trim();
  return clean.length > 0 && SAFE_KEY_REGEX.test(clean) && !FORBIDDEN_KEYS.has(clean);
}

const SAFE_DRIVE_URL_REGEX = /^https:\/\/(drive|docs)\.google\.com\//i;

function stripPrivateFields(book: Ebook): Ebook {
  const copy = { ...book };
  if (copy.accessType !== 'free') {
    delete (copy as Partial<Ebook>).pdfDriveFileId;
    delete (copy as Partial<Ebook>).pdfSourceUrl;
    return copy;
  }
  const pdfId = typeof copy.pdfDriveFileId === 'string' ? copy.pdfDriveFileId.trim() : '';
  if (isValidEbookDriveFileId(pdfId)) {
    copy.pdfDriveFileId = pdfId;
  } else {
    delete (copy as Partial<Ebook>).pdfDriveFileId;
  }
  const pdfUrl = typeof copy.pdfSourceUrl === 'string' ? copy.pdfSourceUrl.trim() : '';
  if (pdfUrl && SAFE_DRIVE_URL_REGEX.test(pdfUrl)) {
    copy.pdfSourceUrl = pdfUrl.slice(0, 2048);
  } else {
    delete (copy as Partial<Ebook>).pdfSourceUrl;
  }
  return copy;
}

function hydratePublicBook(book: Ebook): Ebook {
  const clean = stripPrivateFields(book);
  if (clean.accessType === 'free') {
    if (!clean.pdfDriveFileId && clean.pdfSourceUrl) {
      const parsed = parseEbookDriveLink(clean.pdfSourceUrl);
      if (parsed.valid && parsed.fileId) {
        clean.pdfDriveFileId = parsed.fileId;
      }
    }
    if (!clean.pdfDriveFileId) {
      const priv = privateSourcesMap.get(clean.id);
      if (priv && isValidEbookDriveFileId(priv.pdfDriveFileId)) {
        clean.pdfDriveFileId = priv.pdfDriveFileId;
      }
    }
  }
  return clean;
}

function isTestRuntime(): boolean {
  return Boolean(process.env.NODE_TEST_CONTEXT) || process.env.NODE_ENV === 'test';
}

function ensureHydrated(): void {
  if (hydratedFromDisk) return;
  hydratedFromDisk = true;
  if (isTestRuntime()) return;
  try {
    if (!fs.existsSync(CACHE_FILE_PATH)) return;
    const raw = fs.readFileSync(CACHE_FILE_PATH, 'utf8');
    if (!raw || raw.length > 20 * 1024 * 1024) return;
    const parsed = JSON.parse(raw) as Partial<PersistedCacheSnapshot>;
    if (!parsed || parsed.version !== 1) return;

    if (typeof parsed.catalogFetchedAt === 'number' && Number.isFinite(parsed.catalogFetchedAt)) {
      catalogFetchedAt = Math.max(0, parsed.catalogFetchedAt);
    }

    if (Array.isArray(parsed.publicBooks)) {
      for (const item of parsed.publicBooks) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const [id, entry] = item;
        if (!isSafeCacheId(id) || !entry || typeof entry !== 'object') continue;
        if (!entry.book || typeof entry.book !== 'object') continue;
        const ts = typeof entry.cachedAt === 'number' && Number.isFinite(entry.cachedAt) ? entry.cachedAt : 0;
        publicBooksMap.set(id, {
          book: stripPrivateFields(entry.book),
          cachedAt: ts,
        });
      }
    }

    if (Array.isArray(parsed.privateSources)) {
      for (const item of parsed.privateSources) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const [id, entry] = item;
        if (!isSafeCacheId(id) || !entry || typeof entry !== 'object') continue;
        const fileId = typeof entry.pdfDriveFileId === 'string' ? entry.pdfDriveFileId.trim() : '';
        if (!isValidEbookDriveFileId(fileId)) continue;
        const ts = typeof entry.cachedAt === 'number' && Number.isFinite(entry.cachedAt) ? entry.cachedAt : 0;
        privateSourcesMap.set(id, { pdfDriveFileId: fileId, cachedAt: ts });
      }
    }
  } catch {
    // Corrupted or unreadable cache file — start cleanly from empty cache
  }
}

function schedulePersistToDisk(): void {
  if (isTestRuntime()) return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      const snapshot: PersistedCacheSnapshot = {
        version: 1,
        catalogFetchedAt,
        publicBooks: Array.from(publicBooksMap.entries()),
        privateSources: Array.from(privateSourcesMap.entries()),
      };
      const tmpPath = `${CACHE_FILE_PATH}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, CACHE_FILE_PATH);
    } catch {
      // Non-fatal on read-only filesystems; in-memory cache still operates
    }
  }, 400);
  if (typeof (persistTimer as any).unref === 'function') {
    (persistTimer as any).unref();
  }
}

export function getCachedCatalog(
  ttlMs = EBOOK_CATALOG_TTL_MS,
  allowStale = false
): Ebook[] | null {
  ensureHydrated();
  if (catalogFetchedAt <= 0 && publicBooksMap.size === 0) return null;
  const isFresh = catalogFetchedAt > 0 && Date.now() - catalogFetchedAt < ttlMs;
  if (!isFresh && !allowStale) return null;
  if (!allowStale && catalogFetchedAt <= 0) return null;

  const published: Ebook[] = [];
  for (const entry of publicBooksMap.values()) {
    if (entry.book.status === 'published') {
      published.push(hydratePublicBook(entry.book));
    }
  }
  published.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return published;
}

export function setCachedCatalog(books: Ebook[], options: { replaceAll?: boolean } = {}): void {
  ensureHydrated();
  const now = Date.now();
  if (options.replaceAll) {
    const incomingIds = new Set<string>();
    for (const b of books) {
      if (isSafeCacheId(b?.id)) incomingIds.add(b.id.trim());
    }
    for (const [existingId, existingEntry] of Array.from(publicBooksMap.entries())) {
      if (existingEntry.book.status === 'published' && !incomingIds.has(existingId)) {
        publicBooksMap.delete(existingId);
      }
    }
  }
  for (const b of books) {
    if (!b || !isSafeCacheId(b.id)) continue;
    const cleanId = b.id.trim();
    publicBooksMap.set(cleanId, {
      book: stripPrivateFields({ ...b, id: cleanId }),
      cachedAt: now,
    });
  }
  catalogFetchedAt = now;
  schedulePersistToDisk();
}

export function getCachedPublicBook(
  ebookId: string,
  ttlMs = EBOOK_META_TTL_MS,
  allowStale = false
): Ebook | null {
  ensureHydrated();
  if (!isSafeCacheId(ebookId)) return null;
  const entry = publicBooksMap.get(ebookId.trim());
  if (!entry) return null;
  if (!allowStale && Date.now() - entry.cachedAt >= ttlMs) return null;
  return hydratePublicBook(entry.book);
}

export function setCachedPublicBook(book: Ebook): void {
  ensureHydrated();
  if (!book || !isSafeCacheId(book.id)) return;
  const cleanId = book.id.trim();
  publicBooksMap.set(cleanId, {
    book: stripPrivateFields({ ...book, id: cleanId }),
    cachedAt: Date.now(),
  });
  schedulePersistToDisk();
}

export function getCachedPrivatePdfId(
  ebookId: string,
  ttlMs = EBOOK_META_TTL_MS,
  allowStale = false
): string | null {
  ensureHydrated();
  if (!isSafeCacheId(ebookId)) return null;
  const entry = privateSourcesMap.get(ebookId.trim());
  if (!entry) return null;
  if (!allowStale && Date.now() - entry.cachedAt >= ttlMs) return null;
  return isValidEbookDriveFileId(entry.pdfDriveFileId) ? entry.pdfDriveFileId : null;
}

export function setCachedPrivatePdfId(ebookId: string, pdfDriveFileId: string): void {
  ensureHydrated();
  if (!isSafeCacheId(ebookId)) return;
  const cleanFileId = String(pdfDriveFileId || '').trim();
  if (!isValidEbookDriveFileId(cleanFileId)) return;
  privateSourcesMap.set(ebookId.trim(), {
    pdfDriveFileId: cleanFileId,
    cachedAt: Date.now(),
  });
  schedulePersistToDisk();
}

/**
 * In-memory check (zero Firestore calls) preventing the unauthenticated free-book
 * PDF relay from serving a Drive file ID known to belong exclusively to a paid book.
 */
export function isCachedPaidOnlyPdfId(fileId: string): boolean {
  ensureHydrated();
  const target = String(fileId || '').trim();
  if (!isValidEbookDriveFileId(target)) return false;
  let matchedPaid = false;
  for (const [ebookId, entry] of publicBooksMap.entries()) {
    const pubPdf = typeof entry.book.pdfDriveFileId === 'string' ? entry.book.pdfDriveFileId.trim() : '';
    const privPdf = privateSourcesMap.get(ebookId)?.pdfDriveFileId || '';
    if (pubPdf === target || privPdf === target) {
      if (entry.book.accessType === 'free') {
        return false;
      }
      if (entry.book.accessType === 'paid') {
        matchedPaid = true;
      }
    }
  }
  return matchedPaid;
}

export function upsertCachedEbookPair(book: Ebook, pdfDriveFileId?: string | null): void {
  ensureHydrated();
  if (!book || !isSafeCacheId(book.id)) return;
  const cleanId = book.id.trim();
  const now = Date.now();
  publicBooksMap.set(cleanId, {
    book: stripPrivateFields({ ...book, id: cleanId }),
    cachedAt: now,
  });
  const cleanFileId = typeof pdfDriveFileId === 'string' ? pdfDriveFileId.trim() : '';
  if (isValidEbookDriveFileId(cleanFileId)) {
    privateSourcesMap.set(cleanId, {
      pdfDriveFileId: cleanFileId,
      cachedAt: now,
    });
  }
  schedulePersistToDisk();
}

export function syncAdminCachedEbooks(
  items: Array<{ book: Ebook; pdfDriveFileId?: string }>,
  options: { replaceAll?: boolean } = {}
): void {
  ensureHydrated();
  const now = Date.now();
  if (options.replaceAll) {
    const incomingIds = new Set<string>();
    for (const item of items) {
      if (item?.book && isSafeCacheId(item.book.id)) {
        incomingIds.add(item.book.id.trim());
      }
    }
    for (const existingId of Array.from(publicBooksMap.keys())) {
      if (!incomingIds.has(existingId)) {
        publicBooksMap.delete(existingId);
        privateSourcesMap.delete(existingId);
      }
    }
  }
  for (const item of items) {
    if (!item?.book || !isSafeCacheId(item.book.id)) continue;
    const cleanId = item.book.id.trim();
    publicBooksMap.set(cleanId, {
      book: stripPrivateFields({ ...item.book, id: cleanId }),
      cachedAt: now,
    });
    const cleanFileId = typeof item.pdfDriveFileId === 'string' ? item.pdfDriveFileId.trim() : '';
    if (isValidEbookDriveFileId(cleanFileId)) {
      privateSourcesMap.set(cleanId, {
        pdfDriveFileId: cleanFileId,
        cachedAt: now,
      });
    }
  }
  if (options.replaceAll) {
    catalogFetchedAt = now;
  }
  schedulePersistToDisk();
}

export function removeCachedEbook(ebookId: string): void {
  ensureHydrated();
  if (!isSafeCacheId(ebookId)) return;
  const cleanId = ebookId.trim();
  publicBooksMap.delete(cleanId);
  privateSourcesMap.delete(cleanId);
  schedulePersistToDisk();
}

function buildEntitlementKey(uid: string, ebookId: string): string {
  return `${uid.trim()}::${ebookId.trim()}`;
}

export function getCachedEntitlement(
  uid: string,
  ebookId: string,
  ttlMs = EBOOK_ENTITLEMENT_TTL_MS,
  allowStale = false
): boolean | null {
  if (!isSafeCacheId(uid) || !isSafeCacheId(ebookId)) return null;
  const entry = entitlementsMap.get(buildEntitlementKey(uid, ebookId));
  if (!entry) return null;
  if (!allowStale && Date.now() - entry.cachedAt >= ttlMs) return null;
  return entry.allowed;
}

export function setCachedEntitlement(uid: string, ebookId: string, allowed: boolean): void {
  if (!isSafeCacheId(uid) || !isSafeCacheId(ebookId)) return;
  if (entitlementsMap.size >= MAX_ENTITLEMENT_ENTRIES) {
    const oldestKey = entitlementsMap.keys().next().value;
    if (oldestKey) entitlementsMap.delete(oldestKey);
  }
  entitlementsMap.set(buildEntitlementKey(uid, ebookId), {
    allowed: Boolean(allowed),
    cachedAt: Date.now(),
  });
}

export function getEbookCacheSummary(): {
  publicCount: number;
  privateCount: number;
  catalogFetchedAt: number;
} {
  ensureHydrated();
  return {
    publicCount: publicBooksMap.size,
    privateCount: privateSourcesMap.size,
    catalogFetchedAt,
  };
}
