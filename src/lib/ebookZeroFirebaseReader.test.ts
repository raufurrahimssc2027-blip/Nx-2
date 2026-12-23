import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createEbookStreamGrant, verifyEbookStreamGrant } from '../../server/ebooks/ebookStreamGrant';
import {
  removeCachedEbook,
  setCachedPrivatePdfId,
  setCachedPublicBook,
} from '../../server/ebooks/ebookMetadataCache';
import { createEbookRouter } from '../../server/routes/ebookRoutes';
import {
  buildCachedEbookResolvedSource,
  buildFreeEbookResolvedSource,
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
  isPdfMagicHeader,
  resolveEbookSlideEmbed,
  resolveEbookStrictlyLocal,
  saveCachedEbookDriveUrl,
  saveEbookBookmark,
  saveEbookReadingProgress,
  saveEbookReadingSession,
  syncLocalCatalogToStorageAndIdb,
  syncLocalUserBooksToStorageAndIdb,
  type CachedEbookDriveUrlEntry,
  type PdfCacheAdapter,
  type ResolvedEbookSource,
} from './ebookLocalReaderService';
import { parseDocumentEmbedUrl } from './driveDocumentUrl';
import {
  fetchPublishedEbooks,
  invalidateStudentEbookCatalogCache,
  isEbookQuotaCooldownActive,
  resetEbookQuotaCooldownForTests,
  resolveEbookForReading,
} from './studentEbookService';
import type { CachedEbookPdfEntry } from './ebookPdfCache';
import { createFirebaseReadingIsolationController } from './firebaseReadingIsolation';
import type { Ebook, UserBook } from '../types/ebook';

function installMockLocalStorage() {
  const map = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (idx: number) => Array.from(map.keys())[idx] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(String(k), String(v));
    },
  };
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = { ...(prevWindow || {}), localStorage: storage };
  return {
    storage,
    restore: () => {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = prevWindow;
      }
    },
  };
}

function makeMemoryCacheAdapter(options?: { failSet?: boolean }) {
  const store = new Map<string, CachedEbookPdfEntry>();
  let clearedBooks: string[] = [];
  const adapter: PdfCacheAdapter = {
    get: async (key) => {
      const entry = store.get(key);
      return entry ? { entry, isFresh: true } : null;
    },
    getLatest: async ({ userId, ebookId, preview }) => {
      let best: CachedEbookPdfEntry | null = null;
      for (const entry of store.values()) {
        if (entry.userId === userId && entry.ebookId === ebookId && entry.previewMode === preview) {
          if (!best || entry.lastAccessedAt > best.lastAccessedAt) best = entry;
        }
      }
      return best;
    },
    set: async (entry) => {
      if (options?.failSet) return false;
      const now = Date.now();
      for (const [k, existing] of store.entries()) {
        if (
          k !== entry.key &&
          existing.userId === entry.userId &&
          existing.ebookId === entry.ebookId &&
          existing.previewMode === entry.previewMode
        ) {
          store.delete(k);
        }
      }
      store.set(entry.key, {
        ...entry,
        size: entry.blob.size,
        cachedAt: now,
        lastAccessedAt: now,
      });
      return true;
    },
    clearBook: async (ebookId) => {
      clearedBooks.push(ebookId);
      for (const [k, entry] of store.entries()) {
        if (entry.ebookId === ebookId) store.delete(k);
      }
    },
  };
  return { adapter, store, getClearedBooks: () => clearedBooks };
}

function makePdfBlob(content = '%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF'): Blob {
  return new Blob([content], { type: 'application/pdf' });
}

function makeTestEbook(overrides: Partial<Ebook> = {}): Ebook {
  const now = '2026-06-01T00:00:00.000Z';
  return {
    id: 'eb_test_default',
    title: 'Test E-Book',
    author: 'Nexora',
    description: 'Sample',
    thumbnailDriveFileId: '',
    thumbnailSourceUrl: '',
    classBatchId: 'cls_1',
    classBatchName: 'HSC',
    classBatchIds: ['cls_1'],
    classBatchNames: ['HSC'],
    divisionId: null,
    divisionName: null,
    subjectId: 'sub_1',
    subjectName: 'Physics',
    accessType: 'free',
    price: 0,
    regularPrice: null,
    discountedPrice: null,
    currency: 'BDT',
    totalPages: 42,
    previewEnabled: true,
    previewPages: 5,
    status: 'published',
    thumbnailVerified: true,
    pdfVerified: true,
    pdfMimeType: 'application/pdf',
    pdfFileSizeBytes: 1024,
    pdfAccessMode: 'public',
    driveVerifiedAt: now,
    createdAt: now,
    updatedAt: now,
    createdBy: 'admin_1',
    ...overrides,
  };
}

describe('firebaseReadingIsolation controller', () => {
  it('ref-counts enter/release, ignores double release, and debounces fast unmount/remount', async () => {
    const events: string[] = [];
    const ctrl = createFirebaseReadingIsolationController({ resumeDelayMs: 35 });
    ctrl.registerDriver({
      pause: () => {
        events.push('pause');
      },
      resume: () => {
        events.push('resume');
      },
    });

    const release1 = ctrl.enter();
    const release2 = ctrl.enter();
    await ctrl.waitForIdle();
    assert.equal(ctrl.isPaused(), true);
    assert.deepEqual(events, ['pause']);

    release1();
    release1(); // idempotent
    assert.equal(ctrl.isPaused(), true);
    assert.equal(ctrl.getState().activeCount, 1);

    // Fast unmount + remount (StrictMode / switching books) inside resumeDelayMs
    release2();
    const release3 = ctrl.enter();
    await new Promise((r) => setTimeout(r, 60));
    await ctrl.waitForIdle();
    assert.equal(ctrl.isPaused(), true);
    assert.deepEqual(events, ['pause']);

    release3();
    await new Promise((r) => setTimeout(r, 60));
    await ctrl.waitForIdle();
    assert.equal(ctrl.isPaused(), false);
    assert.deepEqual(events, ['pause', 'resume']);
  });

  it('suspend / runWithNetworkEnabled resumes immediately and re-pauses even when fn throws', async () => {
    const events: string[] = [];
    const ctrl = createFirebaseReadingIsolationController({ resumeDelayMs: 80 });
    ctrl.registerDriver({
      pause: () => {
        events.push('pause');
      },
      resume: () => {
        events.push('resume');
      },
    });

    const release = ctrl.enter();
    await ctrl.waitForIdle();
    assert.deepEqual(events, ['pause']);

    await assert.rejects(
      () =>
        ctrl.runWithNetworkEnabled(async () => {
          assert.equal(ctrl.isPaused(), false);
          assert.deepEqual(events, ['pause', 'resume']);
          throw new Error('boom');
        }),
      /boom/
    );
    await ctrl.waitForIdle();
    assert.equal(ctrl.isPaused(), true);
    assert.deepEqual(events, ['pause', 'resume', 'pause']);

    ctrl.reset();
    await ctrl.waitForIdle();
    assert.equal(ctrl.isPaused(), false);
    assert.deepEqual(ctrl.getState(), { activeCount: 0, suspendCount: 0, paused: false, appliedPaused: false });
    release(); // safe after reset
  });
});

describe('ebookStreamGrant AES-256-GCM tokens', () => {
  const secret = 'unit-test-ebook-grant-secret-32-chars-minimum';
  const fileId = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345';

  it('round-trips full and preview grants without exposing raw fileId in token text', () => {
    const now = 1_700_000_000_000;
    const preview = createEbookStreamGrant(
      { fileId, ebookId: 'eb_paid_1', uid: 'stu_1', previewPages: 7, ttlMs: 60_000 },
      { secret, nowMs: now }
    );
    assert.equal(preview.token.includes(fileId), false);
    assert.equal(preview.token.includes(fileId.slice(0, 10)), false);

    const verified = verifyEbookStreamGrant(preview.token, { secret, nowMs: now + 5_000 });
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.payload.fid, fileId);
      assert.equal(verified.payload.bid, 'eb_paid_1');
      assert.equal(verified.payload.uid, 'stu_1');
      assert.equal(verified.payload.prev, 7);
      assert.equal(verified.payload.exp, now + 60_000);
    }

    const previewDefault = createEbookStreamGrant(
      { fileId, ebookId: 'eb_paid_1', uid: 'stu_1', previewPages: 7 },
      { secret, nowMs: now }
    );
    const full = createEbookStreamGrant(
      { fileId, ebookId: 'eb_paid_1', uid: 'stu_1', previewPages: null },
      { secret, nowMs: now }
    );
    const verifiedFull = verifyEbookStreamGrant(full.token, { secret, nowMs: now });
    assert.equal(verifiedFull.ok, true);
    if (verifiedFull.ok) {
      assert.equal(verifiedFull.payload.prev, 0);
      // Full-access grants default to multi-day validity (7 days) while previews stay short-lived (15 min)
      assert.equal(previewDefault.expiresAtMs - now, 15 * 60 * 1000);
      assert.equal(full.expiresAtMs - now, 7 * 24 * 60 * 60 * 1000);
    }
  });

  it('rejects tampered, expired, wrong-secret, missing, malformed, and oversized tokens', () => {
    const now = 1_700_000_000_000;
    const { token } = createEbookStreamGrant(
      { fileId, ebookId: 'eb_paid_1', uid: 'stu_1', ttlMs: 30_000 },
      { secret, nowMs: now }
    );
    const parts = token.split('.');
    const flipChar = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);

    assert.deepEqual(verifyEbookStreamGrant(undefined, { secret }), { ok: false, reason: 'missing' });
    assert.deepEqual(verifyEbookStreamGrant('', { secret }), { ok: false, reason: 'missing' });
    assert.deepEqual(verifyEbookStreamGrant('v2.abc.def.ghi', { secret }), { ok: false, reason: 'malformed' });
    assert.deepEqual(verifyEbookStreamGrant('v1.' + 'a'.repeat(3000), { secret }), { ok: false, reason: 'malformed' });
    assert.deepEqual(
      verifyEbookStreamGrant(`${parts[0]}.${flipChar(parts[1])}.${parts[2]}.${parts[3]}`, { secret, nowMs: now }),
      { ok: false, reason: 'invalid' }
    );
    assert.deepEqual(
      verifyEbookStreamGrant(`${parts[0]}.${parts[1]}.${flipChar(parts[2])}.${parts[3]}`, { secret, nowMs: now }),
      { ok: false, reason: 'invalid' }
    );
    assert.deepEqual(
      verifyEbookStreamGrant(`${parts[0]}.${parts[1]}.${parts[2]}.${flipChar(parts[3])}`, { secret, nowMs: now }),
      { ok: false, reason: 'invalid' }
    );
    assert.deepEqual(verifyEbookStreamGrant(token, { secret: 'different-secret-value-long-enough', nowMs: now }), {
      ok: false,
      reason: 'invalid',
    });
    assert.deepEqual(verifyEbookStreamGrant(token, { secret, nowMs: now + 30_001 }), {
      ok: false,
      reason: 'expired',
    });
  });
});

describe('ebookLocalReaderService', () => {
  const fileIdA = '1FreeFileIdAlphaBetaGamma12345678';
  const fileIdB = '1FreeFileIdDeltaEpsilonZeta876543';

  it('validates %PDF magic header and builds version-sensitive cache keys', () => {
    assert.equal(isPdfMagicHeader(new TextEncoder().encode('%PDF-1.7 test')), true);
    assert.equal(isPdfMagicHeader(new TextEncoder().encode('<!DOCTYPE html>')), false);
    assert.equal(isPdfMagicHeader(new TextEncoder().encode('%PD')), false);

    const freeA = buildFreeEbookResolvedSource(makeTestEbook({ id: 'eb1', pdfDriveFileId: fileIdA }))!;
    const freeB = buildFreeEbookResolvedSource(makeTestEbook({ id: 'eb1', pdfDriveFileId: fileIdB }))!;
    const freeNewVer = buildFreeEbookResolvedSource(
      makeTestEbook({ id: 'eb1', pdfDriveFileId: fileIdA, updatedAt: '2026-07-01T00:00:00.000Z' })
    )!;
    assert.notEqual(buildResolvedPdfCacheKey(freeA), buildResolvedPdfCacheKey(freeB));
    assert.notEqual(buildResolvedPdfCacheKey(freeA), buildResolvedPdfCacheKey(freeNewVer));

    const paidNoId = buildCachedEbookResolvedSource({
      book: makeTestEbook({ id: 'eb2', accessType: 'paid', updatedAt: '2026-06-01T00:00:00.000Z' }),
      cacheUserId: 'stu_1',
      previewMode: false,
    });
    const paidWithId: ResolvedEbookSource = { ...paidNoId, pdfDriveFileId: fileIdA };
    assert.equal(buildResolvedPdfCacheKey(paidNoId), buildResolvedPdfCacheKey(paidWithId));
  });

  it('downloads via Firebase-free relay once with zero Firebase headers, serves reopen from cache, and invalidates on version update', async () => {
    const { adapter } = makeMemoryCacheAdapter();
    const calls: Array<{ url: string; headers: Headers }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, headers: new Headers(init?.headers) });
      return new Response(makePdfBlob(), { status: 200, headers: { 'Content-Type': 'application/pdf' } });
    };

    const srcV1 = buildFreeEbookResolvedSource(
      makeTestEbook({ id: 'eb_cache_1', pdfDriveFileId: fileIdA, updatedAt: '2026-06-01T00:00:00.000Z' })
    )!;

    const first = await fetchLocalOrDriveEbookPdf(srcV1, { fetchImpl: fakeFetch, cacheAdapter: adapter });
    assert.equal(first.ok, true);
    assert.equal(first.fromCache, false);
    assert.equal(first.cachedLocally, true);
    assert.equal(calls.length, 1);
    assert.equal(new URL(calls[0].url, 'http://localhost').pathname.startsWith('/api/ebooks/drive-pdf/'), true);
    assert.equal(calls[0].url.includes('firebase'), false);
    assert.equal(calls[0].headers.get('authorization'), null);
    assert.equal(calls[0].headers.get('x-firebase-appcheck'), null);

    // Reopen same version -> 0 fetches
    const second = await fetchLocalOrDriveEbookPdf(srcV1, { fetchImpl: fakeFetch, cacheAdapter: adapter });
    assert.equal(second.ok, true);
    assert.equal(second.fromCache, true);
    assert.equal(second.cachedLocally, true);
    assert.equal(calls.length, 1);

    // Updated version -> 1 fresh download
    const srcV2 = buildFreeEbookResolvedSource(
      makeTestEbook({ id: 'eb_cache_1', pdfDriveFileId: fileIdA, updatedAt: '2026-08-01T00:00:00.000Z' })
    )!;
    const third = await fetchLocalOrDriveEbookPdf(srcV2, { fetchImpl: fakeFetch, cacheAdapter: adapter });
    assert.equal(third.ok, true);
    assert.equal(third.fromCache, false);
    assert.equal(calls.length, 2);
  });

  it('handles HTML errors, 401 grant expiry, 403 revocation purge, expired expiresAtMs, and failed cache writes honestly', async () => {
    const freeSrc = buildFreeEbookResolvedSource(makeTestEbook({ id: 'eb_err_1', pdfDriveFileId: fileIdA }))!;
    const previewSrc: ResolvedEbookSource = {
      ...freeSrc,
      ebookId: 'eb_err_prev',
      accessType: 'paid',
      previewMode: true,
      cacheUserId: 'stu_1',
      relayPath: '/api/ebooks/drive-pdf/grant?t=abc',
    };
    const paidSrc: ResolvedEbookSource = {
      ...freeSrc,
      ebookId: 'eb_err_paid',
      accessType: 'paid',
      previewMode: false,
      cacheUserId: 'stu_1',
      relayPath: '/api/ebooks/drive-pdf/grant?t=abc',
    };

    const htmlFetch: typeof fetch = async () =>
      new Response('<!doctype html><html>denied</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    const htmlFree = await fetchLocalOrDriveEbookPdf(freeSrc, {
      fetchImpl: htmlFetch,
      cacheAdapter: makeMemoryCacheAdapter().adapter,
    });
    assert.equal(htmlFree.ok, false);
    assert.equal(htmlFree.embedFallbackFileId, fileIdA);

    const htmlPrev = await fetchLocalOrDriveEbookPdf(previewSrc, {
      fetchImpl: htmlFetch,
      cacheAdapter: makeMemoryCacheAdapter().adapter,
    });
    assert.equal(htmlPrev.ok, false);
    assert.equal(htmlPrev.embedFallbackFileId, undefined);

    const expiredCache = makeMemoryCacheAdapter();
    const res401 = await fetchLocalOrDriveEbookPdf(paidSrc, {
      fetchImpl: async () => new Response(JSON.stringify({ ok: false, grantExpired: true }), { status: 401 }),
      cacheAdapter: expiredCache.adapter,
    });
    assert.equal(res401.ok, false);
    assert.equal(res401.grantExpired, true);
    assert.deepEqual(expiredCache.getClearedBooks(), []);

    const revokedCache = makeMemoryCacheAdapter();
    const res403 = await fetchLocalOrDriveEbookPdf(paidSrc, {
      fetchImpl: async () => new Response(JSON.stringify({ ok: false }), { status: 403 }),
      cacheAdapter: revokedCache.adapter,
    });
    assert.equal(res403.ok, false);
    assert.equal(res403.embedFallbackFileId, undefined);
    assert.deepEqual(revokedCache.getClearedBooks(), ['eb_err_paid']);

    let fetchCount = 0;
    const preExpired = await fetchLocalOrDriveEbookPdf(
      { ...paidSrc, expiresAtMs: 1_000_000 },
      {
        fetchImpl: async () => {
          fetchCount += 1;
          return new Response(makePdfBlob(), { status: 200 });
        },
        cacheAdapter: makeMemoryCacheAdapter().adapter,
        nowMs: 999_000,
      }
    );
    assert.equal(preExpired.ok, false);
    assert.equal(preExpired.grantExpired, true);
    assert.equal(fetchCount, 0);

    const noWriteCache = makeMemoryCacheAdapter({ failSet: true });
    const okNotCached = await fetchLocalOrDriveEbookPdf(freeSrc, {
      fetchImpl: async () => new Response(makePdfBlob(), { status: 200, headers: { 'Content-Type': 'application/pdf' } }),
      cacheAdapter: noWriteCache.adapter,
    });
    assert.equal(okNotCached.ok, true);
    assert.equal(okNotCached.cachedLocally, false);
  });

  it('stores progress, bookmarks, and sessions cleanly with zero Firebase dependency', async () => {
    const saved = await saveEbookReadingProgress({ userId: 'u1', ebookId: 'b1', currentPage: 5, totalPages: 20 });
    assert.equal(saved.currentPage, 5);
    assert.equal(saved.percentComplete, 25);
    const map = await fetchStudentReadingProgressMap('u1');
    assert.equal(typeof map, 'object');
    const bm = await saveEbookBookmark({ userId: 'u1', ebookId: 'b1', pageNumber: 3, label: 'Key formula' });
    assert.equal(bm.pageNumber, 3);
    assert.ok(Array.isArray(await fetchStudentEbookBookmarks('u1', 'b1')));
    await deleteEbookBookmark(bm.id);
    await saveEbookReadingSession({
      id: 'sess_1',
      userId: 'u1',
      ebookId: 'b1',
      startedAt: new Date().toISOString(),
      durationSeconds: 30,
      startPage: 1,
      endPage: 5,
      pagesRead: 4,
    });
  });

  it('extracts Drive ref from pdfSourceUrl, caches retrieved Drive URLs locally (never previews), and reopens without Firestore', async () => {
    const mockWin = installMockLocalStorage();
    try {
      const shareBook = makeTestEbook({
        id: 'eb_share_url_1',
        accessType: 'free',
        pdfDriveFileId: '',
        pdfSourceUrl: `https://drive.google.com/file/d/${fileIdA}/view?usp=sharing`,
      });
      const extracted = extractDrivePdfRefFromBook(shareBook);
      assert.ok(extracted);
      assert.equal(extracted?.pdfDriveFileId, fileIdA);

      const freeSrc = buildFreeEbookResolvedSource(shareBook)!;
      assert.ok(freeSrc);
      assert.equal(freeSrc.pdfDriveFileId, fileIdA);
      assert.equal(freeSrc.relayPath, `/api/ebooks/drive-pdf/${fileIdA}`);

      // Free URL should now be cached on-device even if catalog snapshot is gone
      const cachedFree = getCachedEbookDriveUrl('eb_share_url_1');
      assert.ok(cachedFree);
      assert.equal(cachedFree?.pdfDriveFileId, fileIdA);
      const reopenedFree = buildResolvedSourceFromCachedDriveUrl(cachedFree!)!;
      assert.equal(reopenedFree.resolvedFromLocalCache, true);
      assert.equal(reopenedFree.relayPath, `/api/ebooks/drive-pdf/${fileIdA}`);

      // Clearing PDF blob cache still reloads PDF straight from cached Drive URL relay with 0 Firebase calls
      const { adapter, store } = makeMemoryCacheAdapter();
      store.clear();
      let relayHits = 0;
      const pdfRes = await fetchLocalOrDriveEbookPdf(reopenedFree, {
        fetchImpl: async (input) => {
          relayHits += 1;
          assert.equal(String(input).endsWith(`/api/ebooks/drive-pdf/${fileIdA}`), true);
          return new Response(makePdfBlob(), { status: 200, headers: { 'Content-Type': 'application/pdf' } });
        },
        cacheAdapter: adapter,
      });
      assert.equal(pdfRes.ok, true);
      assert.equal(relayHits, 1);

      // Paid preview MUST never be persisted in the Drive URL cache
      saveCachedEbookDriveUrl({
        ebookId: 'eb_paid_prev_only',
        title: 'Paid Preview',
        updatedAt: 'v1',
        accessType: 'paid',
        previewMode: true,
        previewPages: 5,
        totalPages: 40,
        cacheUserId: 'stu_A',
        pdfDriveFileId: fileIdB,
        drivePdfUrl: `https://drive.usercontent.google.com/download?id=${fileIdB}&export=download&confirm=t`,
        relayPath: '/api/ebooks/drive-pdf/grant?t=preview_tok',
        expiresAtMs: Date.now() + 60_000,
      });
      assert.equal(getCachedEbookDriveUrl('eb_paid_prev_only', 'stu_A'), null);

      // Full owned paid book IS cached scoped strictly to owning student UID
      const futureExp = Date.now() + 7 * 24 * 60 * 60 * 1000;
      saveCachedEbookDriveUrl({
        ebookId: 'eb_paid_owned_1',
        title: 'Paid Owned',
        updatedAt: 'v1',
        accessType: 'paid',
        previewMode: false,
        previewPages: 0,
        totalPages: 120,
        cacheUserId: 'stu_A',
        pdfDriveFileId: fileIdB,
        drivePdfUrl: `https://drive.usercontent.google.com/download?id=${fileIdB}&export=download&confirm=t`,
        relayPath: '/api/ebooks/drive-pdf/grant?t=full_tok',
        expiresAtMs: futureExp,
      });
      assert.equal(getCachedEbookDriveUrl('eb_paid_owned_1', 'stu_B'), null);
      const cachedOwned = getCachedEbookDriveUrl('eb_paid_owned_1', 'stu_A');
      assert.ok(cachedOwned);
      const reopenedPaid = buildResolvedSourceFromCachedDriveUrl(cachedOwned!)!;
      assert.equal(reopenedPaid.relayPath, '/api/ebooks/drive-pdf/grant?t=full_tok');

      clearCachedEbookDriveUrl('eb_share_url_1');
      assert.equal(getCachedEbookDriveUrl('eb_share_url_1'), null);

      clearPaidEbookDriveUrlsForUser('stu_A');
      assert.equal(getCachedEbookDriveUrl('eb_paid_owned_1', 'stu_A'), null);
    } finally {
      mockWin.restore();
    }
  });

  it('stops retrying immediately during client Firestore quota cooldown and surfaces honest 429 errors', async () => {
    const mockWin = installMockLocalStorage();
    resetEbookQuotaCooldownForTests();
    invalidateStudentEbookCatalogCache();
    try {
      const baseNow = Date.now();
      let sourceCalls = 0;
      const quotaFetch: typeof fetch = async () => {
        sourceCalls += 1;
        return new Response(
          JSON.stringify({ ok: false, error: 'Firestore quota exceeded (429).' }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const first = await resolveEbookForReading('eb_uncached_429', {
        fetchImpl: quotaFetch,
        idToken: null,
        nowMs: baseNow,
      });
      assert.equal(first.ok, false);
      assert.equal(first.status, 429);
      assert.equal(sourceCalls, 1);
      assert.equal(isEbookQuotaCooldownActive(baseNow + 5_000), true);

      // Subsequent attempts while quota cooldown is active MUST NOT fire repeated network/Firestore calls
      const second = await resolveEbookForReading('eb_uncached_429', {
        fetchImpl: quotaFetch,
        idToken: null,
        nowMs: baseNow + 5_000,
      });
      assert.equal(second.ok, false);
      assert.equal(second.status, 429);
      assert.equal(sourceCalls, 1);

      let catalogCalls = 0;
      await assert.rejects(
        () =>
          fetchPublishedEbooks({
            fetchImpl: async () => {
              catalogCalls += 1;
              return new Response('quota exhausted', { status: 429 });
            },
          }),
        /quota/i
      );
      assert.equal(catalogCalls, 0);

      // Direct catalog 429 (without cached catalog) must also throw honestly instead of falling back to Firestore getDocs
      resetEbookQuotaCooldownForTests();
      let directCatCalls = 0;
      await assert.rejects(
        () =>
          fetchPublishedEbooks({
            fetchImpl: async () => {
              directCatCalls += 1;
              return new Response(JSON.stringify({ ok: false, error: 'Firestore quota exceeded (429).' }), {
                status: 429,
                headers: { 'Content-Type': 'application/json' },
              });
            },
          }),
        /quota/i
      );
      assert.equal(directCatCalls, 1);
      assert.equal(isEbookQuotaCooldownActive(), true);
    } finally {
      resetEbookQuotaCooldownForTests();
      invalidateStudentEbookCatalogCache();
      mockWin.restore();
    }
  });
});

describe('Express ebook /source and Firebase-free /drive-pdf/grant routes', () => {
  const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const freeId = `eb_zfb_free_${uniqueSuffix}`;
  const paidId = `eb_zfb_paid_${uniqueSuffix}`;
  const freeFileId = `1FreeRouteTestFileId${uniqueSuffix.replace(/[^a-zA-Z0-9]/g, '')}AA`;
  const paidFileId = `1PaidSecretTestFileId${uniqueSuffix.replace(/[^a-zA-Z0-9]/g, '')}BB`;
  const grantSecret = 'router-unit-test-grant-secret-value-12345';

  let server: http.Server;
  let baseUrl = '';
  const streamCalls: Array<{ fileId: string; previewPagesLimit?: number | null }> = [];
  let resolveCallerCalls = 0;

  before(async () => {
    setCachedPublicBook(
      makeTestEbook({ id: freeId, accessType: 'free', pdfDriveFileId: freeFileId, status: 'published' })
    );
    setCachedPublicBook(
      makeTestEbook({
        id: paidId,
        accessType: 'paid',
        price: 199,
        previewEnabled: true,
        previewPages: 4,
        status: 'published',
      })
    );
    setCachedPrivatePdfId(paidId, paidFileId);

    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createEbookRouter({
        grantSecret,
        resolveCaller: async (req) => {
          resolveCallerCalls += 1;
          const auth = String(req.header('authorization') || '');
          if (auth === 'Bearer student-token') {
            return {
              ok: true,
              context: {
                uid: 'stu_test',
                email: 'stu@example.com',
                emailVerified: true,
                role: 'student',
                idToken: 'student-token',
              } as any,
            };
          }
          if (auth === 'Bearer admin-token') {
            return {
              ok: true,
              context: {
                uid: 'admin_test',
                email: 'raufurrahimssc2027@gmail.com',
                emailVerified: true,
                role: 'super_admin',
                adminRole: 'super_admin',
                idToken: 'admin-token',
              } as any,
            };
          }
          return { ok: false, status: 401, error: 'Unauthorized' };
        },
        streamPdf: async ({ fileId, previewPagesLimit, res }) => {
          streamCalls.push({ fileId, previewPagesLimit });
          res.status(200).setHeader('Content-Type', 'application/pdf').send(Buffer.from('%PDF-1.7\n%%EOF'));
          return { ok: true };
        },
      })
    );

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    removeCachedEbook(freeId);
    removeCachedEbook(paidId);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('serves free /source anonymously and blocks anonymous paid /source', async () => {
    const freeRes = await fetch(`${baseUrl}/api/ebooks/${freeId}/source`);
    assert.equal(freeRes.status, 200);
    const freeJson = (await freeRes.json()) as any;
    assert.equal(freeJson.ok, true);
    assert.equal(freeJson.source.relayPath, `/api/ebooks/drive-pdf/${freeFileId}`);
    assert.equal(freeJson.source.pdfDriveFileId, freeFileId);
    assert.equal(typeof freeJson.source.drivePdfUrl, 'string');

    const paidAnon = await fetch(`${baseUrl}/api/ebooks/${paidId}/source`);
    assert.equal(paidAnon.status, 401);
    const paidAnonText = await paidAnon.text();
    assert.equal(paidAnonText.includes(paidFileId), false);
  });

  it('issues sealed preview grant without leaking paid fileId and streams via /drive-pdf/grant with zero auth calls', async () => {
    const prevRes = await fetch(`${baseUrl}/api/ebooks/${paidId}/source?preview=1`, {
      headers: { Authorization: 'Bearer student-token' },
    });
    assert.equal(prevRes.status, 200);
    const rawText = await prevRes.text();
    assert.equal(rawText.includes(paidFileId), false);

    const prevJson = JSON.parse(rawText);
    assert.equal(prevJson.access.previewMode, true);
    assert.equal(prevJson.source.pdfDriveFileId, undefined);
    assert.equal(prevJson.source.drivePdfUrl, undefined);
    assert.equal(prevJson.source.relayPath.startsWith('/api/ebooks/drive-pdf/grant?t='), true);

    const beforeAuthCalls = resolveCallerCalls;
    streamCalls.length = 0;
    const pdfRes = await fetch(`${baseUrl}${prevJson.source.relayPath}`);
    assert.equal(pdfRes.status, 200);
    assert.equal(resolveCallerCalls, beforeAuthCalls);
    assert.deepEqual(streamCalls, [{ fileId: paidFileId, previewPagesLimit: 4 }]);
  });

  it('rejects tampered grants, blocks direct paid fileId relay, and rejects invalid fileId', async () => {
    const tampered = await fetch(`${baseUrl}/api/ebooks/drive-pdf/grant?t=v1.tampered.token.value`);
    assert.equal(tampered.status, 401);
    const tamperedJson = (await tampered.json()) as any;
    assert.equal(tamperedJson.grantExpired, true);

    const directPaid = await fetch(`${baseUrl}/api/ebooks/drive-pdf/${paidFileId}`);
    assert.equal(directPaid.status, 403);

    const badId = await fetch(`${baseUrl}/api/ebooks/drive-pdf/bad`);
    assert.equal(badId.status, 400);
  });

  it('issues full grant to verified admin and streams without auth header on /drive-pdf/grant', async () => {
    const adminRes = await fetch(`${baseUrl}/api/ebooks/${paidId}/source`, {
      headers: { Authorization: 'Bearer admin-token' },
    });
    assert.equal(adminRes.status, 200);
    const adminJson = (await adminRes.json()) as any;
    assert.equal(adminJson.access.previewMode, false);
    assert.equal(adminJson.source.pdfDriveFileId, paidFileId);
    assert.equal(adminJson.source.relayPath.startsWith('/api/ebooks/drive-pdf/grant?t='), true);

    const beforeAuthCalls = resolveCallerCalls;
    streamCalls.length = 0;
    const pdfRes = await fetch(`${baseUrl}${adminJson.source.relayPath}`);
    assert.equal(pdfRes.status, 200);
    assert.equal(resolveCallerCalls, beforeAuthCalls);
    assert.deepEqual(streamCalls, [{ fileId: paidFileId, previewPagesLimit: null }]);
  });

  it('activates server quota cooldown after Firestore 429 so repeated opens do not retry Firestore while cached books keep working', async () => {
    const cooldownApp = express();
    cooldownApp.use(
      '/api',
      createEbookRouter({
        grantSecret,
        quotaCooldownMs: 60_000,
        resolveCaller: async () => ({ ok: false, status: 401, error: 'Unauthorized' }),
      })
    );
    let cooldownServer: http.Server | undefined;
    let cooldownBaseUrl = '';
    const origFetch = globalThis.fetch;
    let firestoreHits = 0;

    try {
      await new Promise<void>((resolve) => {
        cooldownServer = cooldownApp.listen(0, '127.0.0.1', () => {
          const addr = cooldownServer!.address();
          if (addr && typeof addr === 'object') {
            cooldownBaseUrl = `http://127.0.0.1:${addr.port}`;
          }
          resolve();
        });
      });

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('firestore.googleapis.com')) {
          firestoreHits += 1;
          return new Response(JSON.stringify({ error: { message: 'Quota exceeded.' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return origFetch(input, init);
      }) as typeof fetch;

      // 1. Uncached book hits Firestore -> 429 -> arms cooldown cleanly
      const miss1Start = Date.now();
      const miss1 = await origFetch(`${cooldownBaseUrl}/api/ebooks/eb_uncached_quota_check/source`);
      assert.equal(miss1.status, 429);
      const hitsAfterFirst = firestoreHits;

      // 2. Repeated uncached /source during cooldown returns honest 429 instantly (< 250ms) with 0 Firestore calls;
      //    meanwhile cached /catalog still serves with 0 Firestore calls
      const miss2Start = Date.now();
      const miss2 = await origFetch(`${cooldownBaseUrl}/api/ebooks/eb_uncached_quota_check/source`);
      assert.equal(miss2.status, 429);
      const cachedCatalog = await origFetch(`${cooldownBaseUrl}/api/ebooks/catalog`);
      assert.equal(cachedCatalog.status, 200);
      const cachedCatJson = (await cachedCatalog.json()) as any;
      assert.equal(cachedCatJson.cached, true);
      assert.equal(Date.now() - miss2Start < 250, true);
      assert.equal(firestoreHits, hitsAfterFirst);

      // 3. Cached free book STILL opens cleanly during quota cooldown with 0 Firestore calls
      const cachedRes = await origFetch(`${cooldownBaseUrl}/api/ebooks/${freeId}/source`);
      assert.equal(cachedRes.status, 200);
      const cachedJson = (await cachedRes.json()) as any;
      assert.equal(cachedJson.source.pdfDriveFileId, freeFileId);
      assert.equal(firestoreHits, hitsAfterFirst);
      assert.equal(miss1Start > 0, true);
    } finally {
      globalThis.fetch = origFetch;
      if (cooldownServer) {
        await new Promise<void>((resolve) => cooldownServer!.close(() => resolve()));
      }
    }
  });

  it('POST /ebooks/owned-sources requires auth, never leaks unowned paid books, and mints grants cleanly', async () => {
    const anonRes = await fetch(`${baseUrl}/api/ebooks/owned-sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ebookIds: [freeId, paidId] }),
    });
    assert.equal(anonRes.status, 401);

    const stuRes = await fetch(`${baseUrl}/api/ebooks/owned-sources`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer student-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ebookIds: [freeId, paidId] }),
    });
    assert.equal(stuRes.status, 200);
    const stuJson = (await stuRes.json()) as any;
    assert.equal(stuJson.ok, true);
    assert.ok(stuJson.sources[freeId]);
    // Unowned paid book MUST NOT leak into owned-sources response
    assert.equal(stuJson.sources[paidId], undefined);
  });
});

describe('Strict Zero-Firestore Reader Mode (real network instrumentation)', () => {
  const freeFileId = '1ZeroFsFreeFileIdAlphaBeta123456';
  const urlOnlyFileId = '1ZeroFsSourceUrlFileIdGamma65432';
  const paidFileId = '1ZeroFsPaidSecretFileIdDelta9999';
  const grantSecret = 'strict-zero-firestore-test-secret-32chars';

  function makeOwnedUserBook(uid: string, ebookId: string, overrides: Partial<UserBook> = {}): UserBook {
    const now = '2026-06-02T00:00:00.000Z';
    return {
      id: `ub_${uid}_${ebookId}`,
      userId: uid,
      ebookId,
      ebookTitle: 'Owned Paid Book',
      accessType: 'paid',
      accessSource: 'purchase',
      status: 'active',
      paymentStatus: 'paid',
      amountPaid: 199,
      currency: 'BDT',
      purchasedAt: now,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  }

  it('guarantees 0 Firestore /source /catalog requests across opened, never-opened, uncached, progress & bookmark ops and enforces paid security', async () => {
    const mockWin = installMockLocalStorage();
    const origFetch = globalThis.fetch;

    const counters = {
      firestoreHttp: 0,
      sourceApi: 0,
      catalogApi: 0,
      driveRelay: 0,
    };

    const app = express();
    app.use(express.json());
    app.use(
      '/api',
      createEbookRouter({
        grantSecret,
        resolveCaller: async (req) => {
          const auth = String(req.header('authorization') || '');
          if (auth === 'Bearer stu_A') {
            return {
              ok: true,
              context: {
                uid: 'stu_A',
                email: 'a@example.com',
                emailVerified: true,
                role: 'student',
                idToken: 'stu_A',
              } as any,
            };
          }
          return { ok: false, status: 401, error: 'Unauthorized' };
        },
        streamPdf: async ({ fileId, res }) => {
          res.status(200).setHeader('Content-Type', 'application/pdf').send(Buffer.from(`%PDF-1.7\n%${fileId}\n%%EOF`));
          return { ok: true };
        },
      })
    );

    let server: http.Server | undefined;
    let baseUrl = '';
    try {
      await new Promise<void>((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
          const addr = server!.address();
          if (addr && typeof addr === 'object') {
            baseUrl = `http://127.0.0.1:${addr.port}`;
          }
          resolve();
        });
      });

      const instrumentedFetch: typeof fetch = async (input, init) => {
        const rawUrl = String(input);
        if (rawUrl.includes('firestore.googleapis.com')) {
          counters.firestoreHttp += 1;
        }
        if (/\/api\/ebooks\/[^/]+\/source/i.test(rawUrl) || rawUrl.includes('/api/ebooks/owned-sources')) {
          counters.sourceApi += 1;
        }
        if (rawUrl.includes('/api/ebooks/catalog')) {
          counters.catalogApi += 1;
        }
        if (rawUrl.includes('/api/ebooks/drive-pdf/')) {
          counters.driveRelay += 1;
        }
        const resolvedUrl = rawUrl.startsWith('/')
          ? `${baseUrl}${rawUrl}`
          : rawUrl.startsWith('http://localhost:3000/')
          ? `${baseUrl}${rawUrl.slice('http://localhost:3000'.length)}`
          : rawUrl;
        return origFetch(resolvedUrl, init);
      };
      globalThis.fetch = instrumentedFetch;

      const { adapter, store } = makeMemoryCacheAdapter();
      const idbCatalog = new Map<string, Ebook>();
      const idbDrive = new Map<string, CachedEbookDriveUrlEntry>();
      const idbOwned = new Map<string, UserBook[]>();

      const freeCachedBook = makeTestEbook({
        id: 'eb_z_free_cached',
        accessType: 'free',
        pdfDriveFileId: freeFileId,
        updatedAt: '2026-06-01T00:00:00.000Z',
      });
      const freeNeverOpenedUrlBook = makeTestEbook({
        id: 'eb_z_free_never_url',
        accessType: 'free',
        pdfDriveFileId: '',
        pdfSourceUrl: `https://drive.google.com/file/d/${urlOnlyFileId}/view?usp=sharing`,
        updatedAt: '2026-06-02T00:00:00.000Z',
      });
      const paidOwnedBook = makeTestEbook({
        id: 'eb_z_paid_owned',
        accessType: 'paid',
        price: 250,
        previewEnabled: true,
        previewPages: 5,
        updatedAt: '2026-06-03T00:00:00.000Z',
      });
      const paidTamperBook = makeTestEbook({
        id: 'eb_z_paid_unowned',
        accessType: 'paid',
        price: 400,
        previewEnabled: false,
        previewPages: 0,
        updatedAt: '2026-06-04T00:00:00.000Z',
      });

      syncLocalCatalogToStorageAndIdb([freeCachedBook, freeNeverOpenedUrlBook, paidOwnedBook, paidTamperBook]);
      idbCatalog.set(freeCachedBook.id, freeCachedBook);
      idbCatalog.set(freeNeverOpenedUrlBook.id, freeNeverOpenedUrlBook);
      idbCatalog.set(paidOwnedBook.id, paidOwnedBook);
      idbCatalog.set(paidTamperBook.id, paidTamperBook);

      // Simulate previously opened free book already cached in IndexedDB PDF store
      const preCachedFreeSrc = buildFreeEbookResolvedSource(freeCachedBook)!;
      await adapter.set({
        key: buildResolvedPdfCacheKey(preCachedFreeSrc),
        userId: 'public',
        ebookId: freeCachedBook.id,
        blob: makePdfBlob('%PDF-1.7\n%CACHED-FREE\n%%EOF'),
        previewMode: false,
        totalPages: 42,
        accessType: 'free',
      });

      // Simulate Store pre-synced ownership + sealed grant for stu_A on paidOwnedBook
      const ownedRecord = makeOwnedUserBook('stu_A', paidOwnedBook.id);
      syncLocalUserBooksToStorageAndIdb('stu_A', [ownedRecord]);
      idbOwned.set('stu_A', [ownedRecord]);
      const sealedGrant = createEbookStreamGrant(
        { fileId: paidFileId, ebookId: paidOwnedBook.id, uid: 'stu_A', previewPages: null },
        { secret: grantSecret }
      );
      saveCachedEbookDriveUrl({
        ebookId: paidOwnedBook.id,
        title: paidOwnedBook.title,
        updatedAt: paidOwnedBook.updatedAt,
        accessType: 'paid',
        previewMode: false,
        previewPages: 0,
        totalPages: paidOwnedBook.totalPages,
        cacheUserId: 'stu_A',
        pdfDriveFileId: paidFileId,
        drivePdfUrl: `https://drive.usercontent.google.com/download?id=${paidFileId}&export=download&confirm=t`,
        relayPath: `/api/ebooks/drive-pdf/grant?t=${encodeURIComponent(sealedGrant.token)}`,
        expiresAtMs: sealedGrant.expiresAtMs,
      });

      const idbReader = {
        getCatalogBooks: async () => Array.from(idbCatalog.values()),
        getCatalogBook: async (id: string) => idbCatalog.get(id) || null,
        getDriveSource: async (id: string, uid?: string) => idbDrive.get(`${uid || 'public'}::${id}`) || null,
        getOwnedBooks: async (uid: string) => idbOwned.get(uid) || [],
      };

      // 1. Previously opened free book -> opens from cache with ZERO network/Firestore requests
      const res1 = await resolveEbookStrictlyLocal({
        ebookId: freeCachedBook.id,
        studentUid: 'stu_A',
        cacheAdapter: adapter,
        idbReader,
      });
      assert.equal(res1.ok, true);
      const pdf1 = await fetchLocalOrDriveEbookPdf(res1.source!, {
        fetchImpl: instrumentedFetch,
        cacheAdapter: adapter,
      });
      assert.equal(pdf1.ok, true);
      assert.equal(pdf1.fromCache, true);
      assert.equal(counters.firestoreHttp, 0);
      assert.equal(counters.sourceApi, 0);
      assert.equal(counters.catalogApi, 0);
      assert.equal(counters.driveRelay, 0);

      // 2. Never-before-opened free book (pdfSourceUrl only) -> downloads from Drive relay once, then reopens from cache + local progress/bookmarks
      const res2 = await resolveEbookStrictlyLocal({
        ebookId: freeNeverOpenedUrlBook.id,
        studentUid: 'stu_A',
        cacheAdapter: adapter,
        idbReader,
      });
      assert.equal(res2.ok, true);
      assert.equal(res2.source?.pdfDriveFileId, urlOnlyFileId);
      const pdf2First = await fetchLocalOrDriveEbookPdf(res2.source!, {
        fetchImpl: instrumentedFetch,
        cacheAdapter: adapter,
      });
      assert.equal(pdf2First.ok, true);
      assert.equal(pdf2First.fromCache, false);
      assert.equal(counters.driveRelay, 1);

      // Page navigation, zoom, bookmarks, reading history, and local free library claim -> ZERO Firestore requests
      await saveEbookReadingProgress({ userId: 'stu_A', ebookId: freeNeverOpenedUrlBook.id, currentPage: 12, totalPages: 42, lastZoom: 1.5 });
      const bm = await saveEbookBookmark({ userId: 'stu_A', ebookId: freeNeverOpenedUrlBook.id, pageNumber: 12, label: 'Ch 2' });
      await saveEbookReadingSession({
        id: 'sess_zero_1',
        userId: 'stu_A',
        ebookId: freeNeverOpenedUrlBook.id,
        startedAt: new Date().toISOString(),
        durationSeconds: 45,
        startPage: 1,
        endPage: 12,
        pagesRead: 12,
      });
      claimFreeEbookLocally('stu_A', freeNeverOpenedUrlBook);
      const progMap = await fetchStudentReadingProgressMap('stu_A');
      assert.equal(progMap[freeNeverOpenedUrlBook.id]?.currentPage, 12);
      assert.equal((await fetchStudentEbookBookmarks('stu_A', freeNeverOpenedUrlBook.id)).length, 1);
      await deleteEbookBookmark(bm.id);

      const pdf2Reopen = await fetchLocalOrDriveEbookPdf(res2.source!, {
        fetchImpl: instrumentedFetch,
        cacheAdapter: adapter,
      });
      assert.equal(pdf2Reopen.ok, true);
      assert.equal(pdf2Reopen.fromCache, true);
      assert.equal(counters.driveRelay, 1);

      // 3. Store-pre-synced paid owned book -> opens & loads PDF via sealed grant with ZERO Firestore calls
      const res3 = await resolveEbookStrictlyLocal({
        ebookId: paidOwnedBook.id,
        studentUid: 'stu_A',
        cacheAdapter: adapter,
        idbReader,
      });
      assert.equal(res3.ok, true);
      assert.equal(res3.isOwned, true);
      const pdf3 = await fetchLocalOrDriveEbookPdf(res3.source!, {
        fetchImpl: instrumentedFetch,
        cacheAdapter: adapter,
      });
      assert.equal(pdf3.ok, true);
      assert.equal(counters.driveRelay, 2);

      // 4. Never-before-opened UNCAUGHT/UNCACHED book -> fails cleanly with SOURCE_NOT_IN_LOCAL_CATALOG, ZERO Firestore/API calls, preserves existing cache!
      const resUncached = await resolveEbookStrictlyLocal({
        ebookId: 'eb_never_synced_uncached',
        studentUid: 'stu_A',
        cacheAdapter: adapter,
        idbReader,
      });
      assert.equal(resUncached.ok, false);
      assert.equal(resUncached.reason, 'SOURCE_NOT_IN_LOCAL_CATALOG');
      assert.equal(store.size >= 2, true);

      // 5. Security: cached URL alone MUST NOT count as proof of purchase!
      saveCachedEbookDriveUrl({
        ebookId: paidTamperBook.id,
        title: paidTamperBook.title,
        updatedAt: paidTamperBook.updatedAt,
        accessType: 'paid',
        previewMode: false,
        previewPages: 0,
        totalPages: 50,
        cacheUserId: 'stu_A',
        pdfDriveFileId: paidFileId,
        drivePdfUrl: `https://drive.usercontent.google.com/download?id=${paidFileId}&export=download&confirm=t`,
        relayPath: '/api/ebooks/drive-pdf/grant?t=forged',
        expiresAtMs: Date.now() + 60_000,
      });
      // Even with a forged `accessType: 'free'` snapshot, catalog says paid and there is NO verified UserBook -> rejected!
      const resTamper = await resolveEbookStrictlyLocal({
        ebookId: paidTamperBook.id,
        studentUid: 'stu_A',
        bookSnapshot: { ...paidTamperBook, accessType: 'free', pdfDriveFileId: paidFileId },
        cacheAdapter: adapter,
        idbReader,
      });
      assert.equal(resTamper.ok, false);
      assert.equal(resTamper.reason, 'PURCHASE_REQUIRED');
      assert.equal(resTamper.isOwned, false);

      // 6. Security: wrong user UID cannot access User A's cached paid book!
      const resWrongUser = await resolveEbookStrictlyLocal({
        ebookId: paidOwnedBook.id,
        studentUid: 'stu_B',
        cacheAdapter: adapter,
        idbReader,
      });
      assert.equal(resWrongUser.ok, false);
      assert.notEqual(resWrongUser.isOwned, true);

      // Final hard assertion on network counters across EVERY single step above
      assert.equal(counters.firestoreHttp, 0);
      assert.equal(counters.sourceApi, 0);
      assert.equal(counters.catalogApi, 0);
    } finally {
      globalThis.fetch = origFetch;
      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      }
      mockWin.restore();
    }
  });
});

describe('Static transitive import audit for reader runtime modules & EbookDetailsView', () => {
  const repoRoot = process.cwd();
  const entryFiles = [
    'src/components/ebooks/NexoraEbookReader.tsx',
    'src/components/ebooks/BookPageCurlCanvas.tsx',
    'src/components/ebooks/ScrollPdfReader.tsx',
    'src/components/ebooks/EbookPdfManager.ts',
    'src/lib/ebookLocalReaderService.ts',
    'src/lib/driveDocumentUrl.ts',
    'src/lib/ebookPdfCache.ts',
    'src/lib/ebookAudio.ts',
    'src/lib/ebookReaderPrefs.ts',
    'src/lib/firebaseReadingIsolation.ts',
  ];

  function resolveLocalImport(fromFile: string, specifier: string): string | null {
    const base = path.resolve(path.dirname(fromFile), specifier.replace(/\?.*$/, ''));
    const candidates = [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}.mjs`,
      path.join(base, 'index.ts'),
      path.join(base, 'index.tsx'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    }
    return null;
  }

  function extractRuntimeSpecifiers(source: string): string[] {
    // Strip block and line comments before scanning import/export statements
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    const results: string[] = [];
    const importExportRe = /(?:^|\n)\s*(import|export)\s+(?!type\b)([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
    let match: RegExpExecArray | null;
    while ((match = importExportRe.exec(stripped)) !== null) {
      results.push(match[3]);
    }
    const sideEffectRe = /(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g;
    while ((match = sideEffectRe.exec(stripped)) !== null) {
      results.push(match[1]);
    }
    const dynamicRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    while ((match = dynamicRe.exec(stripped)) !== null) {
      results.push(match[1]);
    }
    return results;
  }

  it('has ZERO direct or transitive runtime imports to Firebase or Firebase-backed services', () => {
    const forbiddenExternal = /^firebase(\/|$)/;
    const forbiddenLocalNames = new Set([
      path.resolve(repoRoot, 'src/lib/firebase.ts'),
      path.resolve(repoRoot, 'src/lib/studentEbookService.ts'),
      path.resolve(repoRoot, 'src/lib/ebookService.ts'),
      path.resolve(repoRoot, 'src/lib/appUpdateService.ts'),
    ]);

    const visited = new Set<string>();
    const violations: string[] = [];
    const queue = entryFiles.map((f) => path.resolve(repoRoot, f));

    while (queue.length > 0) {
      const file = queue.shift()!;
      if (visited.has(file)) continue;
      visited.add(file);
      const src = fs.readFileSync(file, 'utf8');
      for (const spec of extractRuntimeSpecifiers(src)) {
        if (forbiddenExternal.test(spec)) {
          violations.push(`${path.relative(repoRoot, file)} -> ${spec}`);
          continue;
        }
        if (spec.startsWith('.')) {
          const resolved = resolveLocalImport(file, spec);
          if (!resolved) continue;
          if (forbiddenLocalNames.has(resolved)) {
            violations.push(`${path.relative(repoRoot, file)} -> ${path.relative(repoRoot, resolved)}`);
            continue;
          }
          if (!visited.has(resolved) && /\.(ts|tsx|js|mjs)$/.test(resolved)) {
            queue.push(resolved);
          }
        }
      }
    }

    assert.deepEqual(violations, [], `Unexpected Firebase runtime imports in reader graph:\n${violations.join('\n')}`);
    assert.ok(visited.size >= entryFiles.length);
  });

  it('verifies EbookDetailsView.tsx uses already-loaded book/local cache first with ZERO direct Firestore SDK calls/listeners', () => {
    const detailsPath = path.resolve(repoRoot, 'src/views/EbookDetailsView.tsx');
    const detailsSource = fs.readFileSync(detailsPath, 'utf8');
    const forbiddenPatterns = [
      'firebase/firestore',
      'ebookService',
      'fetchPublishedEbooks',
      'fetchStudentUserBooks',
      'claimFreeEbook(',
      'runWithFirebaseNetworkEnabled',
      'getDoc(',
      'getDocs(',
      'onSnapshot(',
      'setDoc(',
      'updateDoc(',
      'addDoc(',
      'deleteDoc(',
    ];
    for (const pattern of forbiddenPatterns) {
      assert.equal(
        detailsSource.includes(pattern),
        false,
        `EbookDetailsView.tsx must not contain forbidden Firestore dependency: ${pattern}`
      );
    }
    assert.equal(detailsSource.includes('resolveEbookStrictlyLocal'), true);
    assert.equal(detailsSource.includes('SOURCE_NOT_IN_LOCAL_CATALOG'), true);
    assert.equal(detailsSource.includes('!isEbookQuotaCooldownActive()'), true);
    assert.equal(detailsSource.includes('enterFirebaseReadingIsolation'), true);
  });

  it('reuses Slide Preview parseDocumentEmbedUrl and resolveEbookSlideEmbed identically for Drive, Docs, and Slides URLs', () => {
    const driveId = '1SlideParityBookId_12345';
    const openParsed = parseDocumentEmbedUrl(`https://drive.google.com/open?id=${driveId}`);
    assert.equal(openParsed.serviceType, 'google_drive');
    assert.equal(openParsed.fileId, driveId);
    assert.equal(openParsed.embedUrl, `https://drive.google.com/file/d/${driveId}/preview`);

    const ucParsed = resolveEbookSlideEmbed({
      pdfSourceUrl: `https://drive.google.com/uc?export=download&id=${driveId}`,
    });
    assert.equal(ucParsed.serviceType, 'google_drive');
    assert.equal(ucParsed.fileId, driveId);
    assert.equal(ucParsed.embedUrl, `https://drive.google.com/file/d/${driveId}/preview`);

    const slidesUrl = 'https://docs.google.com/presentation/d/1PresentationIdABC12345/edit#slide=id.p2';
    const slidesResolved = resolveEbookSlideEmbed({ pdfSourceUrl: slidesUrl });
    assert.equal(slidesResolved.serviceType, 'google_slides');
    assert.equal(
      slidesResolved.embedUrl,
      'https://docs.google.com/presentation/d/1PresentationIdABC12345/embed?start=false&loop=false&delayms=3000#slide=id.p2'
    );

    const idOnlyResolved = resolveEbookSlideEmbed({ pdfDriveFileId: driveId });
    assert.equal(idOnlyResolved.embedUrl, `https://drive.google.com/file/d/${driveId}/preview`);
  });

  it('opens free/admin e-books directly online without save-to-library or local-catalog blocking prompts', async () => {
    const driveId = '1DirectOnlineFreeBookId12345';
    const freeSrc = buildFreeEbookResolvedSource(
      makeTestEbook({ id: 'eb_direct_free', accessType: 'free', pdfDriveFileId: driveId })
    )!;
    const paidSrc: ResolvedEbookSource = {
      ...freeSrc,
      ebookId: 'eb_direct_paid',
      accessType: 'paid',
      cacheUserId: 'stu_1',
      relayPath: '/api/ebooks/drive-pdf/grant?t=tok',
    };

    const free401 = await fetchLocalOrDriveEbookPdf(freeSrc, {
      fetchImpl: async () => new Response(JSON.stringify({ ok: false }), { status: 401 }),
      cacheAdapter: makeMemoryCacheAdapter().adapter,
    });
    assert.equal(free401.ok, false);
    assert.equal(free401.embedFallbackFileId, driveId);

    const paid401 = await fetchLocalOrDriveEbookPdf(paidSrc, {
      fetchImpl: async () => new Response(JSON.stringify({ ok: false }), { status: 401 }),
      cacheAdapter: makeMemoryCacheAdapter().adapter,
    });
    assert.equal(paid401.ok, false);
    assert.equal(paid401.embedFallbackFileId, undefined);

    const checkedFiles = [
      'src/views/EbooksView.tsx',
      'src/views/EbookDetailsView.tsx',
      'src/components/ebooks/NexoraEbookReader.tsx',
      'src/lib/ebookLocalReaderService.ts',
    ];
    const blockedPhrases = [
      'ফ্রি বই নিন',
      'Get Free Book',
      'বইটি লাইব্রেরিতে সংরক্ষণ করুন',
      'Save to your library',
      'লোকাল ক্যাটালগে সংরক্ষিত নেই',
      'Book source is not available in the local catalog',
    ];
    for (const rel of checkedFiles) {
      const content = fs.readFileSync(path.resolve(repoRoot, rel), 'utf8');
      for (const phrase of blockedPhrases) {
        assert.equal(content.includes(phrase), false, `${rel} must not contain blocking save/sync phrase: ${phrase}`);
      }
    }
  });
});
