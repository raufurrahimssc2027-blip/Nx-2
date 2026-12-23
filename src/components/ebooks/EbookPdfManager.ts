import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Offline-safe bundled worker for Vite + Capacitor Android WebView
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

export interface RenderedPdfPage {
  pageNumber: number;
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  aspectRatio: number; // height / width
  renderScaleKey: number;
}

export interface PdfDeviceProfile {
  maxDpr: number;
  maxRenderPxWidth: number;
  maxCanvasArea: number;
  maxCachePages: number;
  maxThumbnailCache: number;
  lowMemory: boolean;
}

function resolvePdfJsAssetUrl(subpath: string): string {
  const clean = subpath.replace(/^\/+/, '');
  if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
    return `${window.location.origin}/pdfjs/${clean}/`;
  }
  return `/pdfjs/${clean}/`;
}

function getDeviceAdaptiveProfile(): PdfDeviceProfile {
  const mem =
    typeof navigator !== 'undefined' && 'deviceMemory' in navigator
      ? Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory || 4)
      : 4;
  const lowMemory = Number.isFinite(mem) && mem > 0 && mem <= 3;
  return {
    // Honor full devicePixelRatio so mobile/high-DPI screens match native PDF/Drive clarity
    maxDpr: lowMemory ? 2.5 : 3.5,
    // Generous pixel ceiling so small text, math formulas & Bengali conjuncts stay razor sharp at zoom
    maxRenderPxWidth: lowMemory ? 2800 : 4096,
    // Guard against WebView/Safari canvas backing-store allocation limits
    maxCanvasArea: lowMemory ? 10_000_000 : 24_000_000,
    maxCachePages: lowMemory ? 6 : 10,
    maxThumbnailCache: lowMemory ? 24 : 48,
    lowMemory,
  };
}

/**
 * High-DPI, memory-safe PDF.js document manager with separate bounded LRU caches
 * for full reading pages and lightweight page thumbnails.
 *
 * - Renders directly from the original PDF vector stream via PDF.js Web Worker.
 * - Honors actual `window.devicePixelRatio` (adaptively capped for low-RAM safety).
 * - Immediately zeroes evicted `<canvas>` dimensions to free Android WebView memory.
 */
export class EbookPdfManager {
  private doc: pdfjsLib.PDFDocumentProxy | null = null;
  private loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
  private cache = new Map<string, RenderedPdfPage>(); // key: `${page}_${bucketWidth}`
  private inFlight = new Map<string, Promise<RenderedPdfPage>>();
  private lruKeys: string[] = [];

  private thumbCache = new Map<number, string>(); // pageNumber -> object/data URL (lightweight jpeg)
  private thumbObjectUrls: string[] = [];
  private thumbLru: number[] = [];
  private thumbInFlight = new Map<number, Promise<string>>();
  private thumbQueueTail: Promise<void> = Promise.resolve();
  private thumbGeneration = 0;

  private aspectRatioCache = new Map<number, number>();
  private destroyed = false;
  public readonly profile: PdfDeviceProfile = getDeviceAdaptiveProfile();
  public numPages = 0;

  async load(data: ArrayBuffer): Promise<number> {
    if (this.destroyed) {
      throw new Error('PDF manager already destroyed.');
    }
    // Clone buffer defensively since PDF.js transfers ownership to its Web Worker
    const copy = new Uint8Array(data.slice(0));
    this.loadingTask = pdfjsLib.getDocument({
      data: copy,
      cMapUrl: resolvePdfJsAssetUrl('cmaps'),
      cMapPacked: true,
      standardFontDataUrl: resolvePdfJsAssetUrl('standard_fonts'),
      wasmUrl: resolvePdfJsAssetUrl('wasm'),
      useSystemFonts: true,
      disableFontFace: false,
      disableAutoFetch: false,
      disableStream: false,
      enableXfa: false,
    });
    const loadedDoc = await this.loadingTask.promise;
    if (this.destroyed) {
      await loadedDoc.cleanup().catch(() => {});
      await this.loadingTask.destroy().catch(() => {});
      throw new Error('PDF manager destroyed during load.');
    }
    this.doc = loadedDoc;
    this.numPages = loadedDoc.numPages;

    // Sample page 1 aspect ratio immediately so initial book layout never shifts
    try {
      const firstPage = await loadedDoc.getPage(1);
      const vp = firstPage.getViewport({ scale: 1 });
      this.aspectRatioCache.set(1, vp.height / Math.max(1, vp.width));
    } catch {
      // Fallback ratio handled by caller
    }

    return this.numPages;
  }

  getCachedAspectRatio(pageNumber: number): number {
    return this.aspectRatioCache.get(pageNumber) || this.aspectRatioCache.get(1) || 1.414;
  }

  getEffectiveDpr(): number {
    const raw = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    // Always supersample at least 2.0x (up to maxDpr) so small text & Bengali script stay razor-sharp even on 1x displays
    return Math.max(2.0, Math.min(this.profile.maxDpr, raw));
  }

  computeTargetBucketWidth(targetCssWidth: number, zoom = 1): number {
    const dpr = this.getEffectiveDpr();
    const clampedZoom = Math.max(0.75, Math.min(3.5, zoom));
    const desiredPx = Math.round(targetCssWidth * clampedZoom * dpr);
    // Keep main reading pages crisp with a generous minimum width floor
    const minFloor = targetCssWidth <= 360 && zoom <= 1 ? 720 : this.profile.lowMemory ? 1088 : 1408;
    // Bucket to 64px increments so tiny resize jitter doesn't thrash PDF.js re-renders
    const bucket = Math.ceil(Math.max(desiredPx, minFloor) / 64) * 64;
    return Math.max(minFloor, Math.min(this.profile.maxRenderPxWidth, bucket));
  }

  /**
   * Returns true if the page is already cached at or near the requested pixel resolution.
   */
  hasSharpPage(pageNumber: number, targetCssWidth: number, zoom = 1): boolean {
    const clampedPage = Math.max(1, Math.min(this.numPages, Math.floor(pageNumber)));
    const bucket = this.computeTargetBucketWidth(targetCssWidth, zoom);
    const best = this.getBestCachedPage(clampedPage);
    if (!best) return false;
    return best.renderScaleKey >= bucket * 0.92;
  }

  private touchKey(key: string): void {
    const idx = this.lruKeys.indexOf(key);
    if (idx !== -1) this.lruKeys.splice(idx, 1);
    this.lruKeys.push(key);
  }

  private evictIfNeeded(protectedPages?: Set<number>): void {
    let guard = 0;
    while (this.lruKeys.length > this.profile.maxCachePages && guard < 64) {
      guard += 1;
      // Pick the oldest key that is not actively protected on screen
      const evictIdx = this.lruKeys.findIndex((k) => {
        if (!protectedPages || protectedPages.size === 0) return true;
        const pageNum = Number(k.split('_')[0]);
        return !protectedPages.has(pageNum);
      });
      if (evictIdx === -1) break;
      const [oldestKey] = this.lruKeys.splice(evictIdx, 1);
      const entry = this.cache.get(oldestKey);
      if (entry) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
        this.cache.delete(oldestKey);
      }
    }
  }

  /**
   * Returns the highest-resolution cached canvas matching `pageNumber`
   * so page turns and zooms stay instantaneous while sharp re-rendering completes.
   */
  getBestCachedPage(pageNumber: number): RenderedPdfPage | null {
    const clampedPage = Math.max(1, Math.min(Math.max(1, this.numPages), Math.floor(pageNumber)));
    let best: RenderedPdfPage | null = null;
    this.cache.forEach((entry) => {
      if (entry.pageNumber === clampedPage && entry.canvas.width > 0 && entry.canvas.height > 0) {
        if (!best || entry.width > best.width) {
          best = entry;
        }
      }
    });
    return best;
  }

  async renderPage(
    pageNumber: number,
    targetCssWidth: number,
    zoom = 1,
    options?: { protectedPages?: number[]; lowPriority?: boolean }
  ): Promise<RenderedPdfPage> {
    if (this.destroyed || !this.doc) {
      throw new Error('PDF document is not loaded.');
    }
    const clampedPage = Math.max(1, Math.min(this.numPages, Math.floor(pageNumber)));
    const bucket = this.computeTargetBucketWidth(targetCssWidth, zoom);
    const cacheKey = `${clampedPage}_${bucket}`;

    const cached = this.cache.get(cacheKey);
    if (cached && cached.canvas.width > 0 && cached.canvas.height > 0) {
      this.touchKey(cacheKey);
      return cached;
    }

    const pending = this.inFlight.get(cacheKey);
    if (pending) return pending;

    const job = (async () => {
      const page = await this.doc!.getPage(clampedPage);
      if (this.destroyed) throw new Error('PDF manager destroyed.');

      const baseViewport = page.getViewport({ scale: 1 });
      const aspectRatio = baseViewport.height / Math.max(1, baseViewport.width);
      this.aspectRatioCache.set(clampedPage, aspectRatio);

      // Compute pixel scale clamped safely to maxCanvasArea so Android WebView never OOMs
      let renderWidth = bucket;
      let renderHeight = Math.round(renderWidth * aspectRatio);
      if (renderWidth * renderHeight > this.profile.maxCanvasArea) {
        const areaRatio = Math.sqrt(this.profile.maxCanvasArea / Math.max(1, renderWidth * renderHeight));
        renderWidth = Math.max(320, Math.floor(renderWidth * areaRatio));
        renderHeight = Math.max(320, Math.floor(renderHeight * areaRatio));
      }

      const scale = renderWidth / Math.max(1, baseViewport.width);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        canvas.width = 0;
        canvas.height = 0;
        throw new Error('Could not initialize canvas 2D context.');
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      // Pure white paper base preserves exact PDF colors & crisp text anti-aliasing
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        intent: 'display',
      }).promise;

      if (this.destroyed) {
        canvas.width = 0;
        canvas.height = 0;
        throw new Error('PDF manager destroyed.');
      }

      const rendered: RenderedPdfPage = {
        pageNumber: clampedPage,
        canvas,
        width: canvas.width,
        height: canvas.height,
        aspectRatio,
        renderScaleKey: bucket,
      };

      // If this was a lower-priority preload and a sharper version is already cached, keep the sharper one
      const existingBest = this.getBestCachedPage(clampedPage);
      if (options?.lowPriority && existingBest && existingBest.renderScaleKey >= bucket) {
        canvas.width = 0;
        canvas.height = 0;
        return existingBest;
      }

      // Evict older resolution entries for the same page to prevent duplicate GPU memory
      Array.from(this.cache.keys()).forEach((existingKey) => {
        if (existingKey.startsWith(`${clampedPage}_`) && existingKey !== cacheKey) {
          const old = this.cache.get(existingKey);
          if (old) {
            old.canvas.width = 0;
            old.canvas.height = 0;
          }
          this.cache.delete(existingKey);
          const idx = this.lruKeys.indexOf(existingKey);
          if (idx !== -1) this.lruKeys.splice(idx, 1);
        }
      });

      this.cache.set(cacheKey, rendered);
      this.touchKey(cacheKey);
      this.evictIfNeeded(options?.protectedPages ? new Set(options.protectedPages) : undefined);
      return rendered;
    })();

    this.inFlight.set(cacheKey, job);
    try {
      return await job;
    } finally {
      this.inFlight.delete(cacheKey);
    }
  }

  /**
   * Renders a fast lightweight page preview first only when no cached bitmap exists.
   */
  async renderQuickPreview(pageNumber: number, targetCssWidth: number): Promise<RenderedPdfPage> {
    const existing = this.getBestCachedPage(pageNumber);
    if (existing) return existing;
    const previewCssWidth = Math.max(180, Math.min(360, Math.round(targetCssWidth * 0.45)));
    return this.renderPage(pageNumber, previewCssWidth, 1, { lowPriority: true });
  }

  /**
   * Silently preloads nearby pages/spreads for instantaneous, stutter-free page curling.
   */
  preloadPages(pages: number[], targetCssWidth: number, zoom = 1, protectedPages?: number[]): void {
    if (this.destroyed || !this.doc) return;
    const seen = new Set<number>();
    const preloadZoom = Math.min(1.5, Math.max(1, zoom));
    for (const raw of pages) {
      const p = Math.floor(raw);
      if (p < 1 || p > this.numPages || seen.has(p)) continue;
      seen.add(p);
      if (!this.hasSharpPage(p, targetCssWidth, preloadZoom)) {
        void this.renderPage(p, targetCssWidth, preloadZoom, {
          protectedPages,
          lowPriority: true,
        }).catch(() => {});
      }
    }
  }

  getCachedThumbnail(pageNumber: number): string | null {
    const hit = this.thumbCache.get(Math.floor(pageNumber));
    return hit || null;
  }

  /**
   * Cancels any queued, not-yet-started thumbnail renders immediately so closing the
   * Page Thumbnails drawer frees the PDF.js worker and main thread with zero lag.
   */
  cancelPendingThumbnails(): void {
    this.thumbGeneration += 1;
    this.thumbInFlight.clear();
  }

  private encodeCanvasThumb(canvas: HTMLCanvasElement): Promise<string> {
    return new Promise((resolve, reject) => {
      if (typeof canvas.toBlob === 'function') {
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              try {
                resolve(canvas.toDataURL('image/jpeg', 0.72));
              } catch (err) {
                reject(err);
              }
              return;
            }
            const url = URL.createObjectURL(blob);
            this.thumbObjectUrls.push(url);
            resolve(url);
          },
          'image/jpeg',
          0.72
        );
      } else {
        try {
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        } catch (err) {
          reject(err);
        }
      }
    });
  }

  private revokeThumbUrl(url: string | undefined): void {
    if (!url || !url.startsWith('blob:')) return;
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revoke error
    }
    const idx = this.thumbObjectUrls.indexOf(url);
    if (idx !== -1) this.thumbObjectUrls.splice(idx, 1);
  }

  /**
   * Renders a compact thumbnail in a separate bounded LRU cache so browsing
   * the Page Thumbnails drawer never evicts high-DPI main reader canvases
   * and yields between pages so the UI never freezes.
   */
  async renderThumbnail(pageNumber: number, targetWidth = 128): Promise<string> {
    if (this.destroyed || !this.doc) {
      throw new Error('PDF document is not loaded.');
    }
    const clampedPage = Math.max(1, Math.min(this.numPages, Math.floor(pageNumber)));
    const cached = this.thumbCache.get(clampedPage);
    if (cached) {
      const idx = this.thumbLru.indexOf(clampedPage);
      if (idx !== -1) this.thumbLru.splice(idx, 1);
      this.thumbLru.push(clampedPage);
      return cached;
    }

    const pending = this.thumbInFlight.get(clampedPage);
    if (pending) return pending;

    const myGen = this.thumbGeneration;
    const job = new Promise<string>((resolve, reject) => {
      const run = async () => {
        if (this.destroyed || !this.doc || myGen !== this.thumbGeneration) {
          reject(new Error('Thumbnail render cancelled.'));
          return;
        }
        // Yield briefly to UI/input thread between thumbnail renders so clicks/closes stay instant
        await new Promise<void>((r) => window.setTimeout(r, 16));
        if (this.destroyed || !this.doc || myGen !== this.thumbGeneration) {
          reject(new Error('Thumbnail render cancelled.'));
          return;
        }

        let canvas: HTMLCanvasElement | null = null;
        try {
          const page = await this.doc.getPage(clampedPage);
          if (this.destroyed || myGen !== this.thumbGeneration) {
            throw new Error('Thumbnail render cancelled.');
          }

          const baseVp = page.getViewport({ scale: 1 });
          const aspectRatio = baseVp.height / Math.max(1, baseVp.width);
          this.aspectRatioCache.set(clampedPage, aspectRatio);

          const safeW = Math.max(88, Math.min(180, Math.round(targetWidth)));
          const scale = safeW / Math.max(1, baseVp.width);
          const viewport = page.getViewport({ scale });

          canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));

          const ctx = canvas.getContext('2d', { alpha: false });
          if (!ctx) {
            throw new Error('Could not create thumbnail canvas context.');
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          await page.render({
            canvas,
            canvasContext: ctx,
            viewport,
            intent: 'display',
          }).promise;

          if (this.destroyed || myGen !== this.thumbGeneration) {
            throw new Error('Thumbnail render cancelled.');
          }

          const thumbUrl = await this.encodeCanvasThumb(canvas);
          canvas.width = 0;
          canvas.height = 0;
          canvas = null;

          if (this.destroyed || myGen !== this.thumbGeneration) {
            this.revokeThumbUrl(thumbUrl);
            throw new Error('Thumbnail render cancelled.');
          }

          this.thumbCache.set(clampedPage, thumbUrl);
          this.thumbLru.push(clampedPage);
          while (this.thumbLru.length > this.profile.maxThumbnailCache) {
            const oldest = this.thumbLru.shift();
            if (oldest !== undefined) {
              const oldUrl = this.thumbCache.get(oldest);
              this.thumbCache.delete(oldest);
              this.revokeThumbUrl(oldUrl);
            }
          }

          resolve(thumbUrl);
        } catch (err) {
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
          reject(err);
        }
      };

      // Serialize thumbnail renders (1 at a time) so opening All Pages never freezes the PDF.js worker
      this.thumbQueueTail = this.thumbQueueTail.then(run, run);
    });

    this.thumbInFlight.set(clampedPage, job);
    try {
      return await job;
    } finally {
      if (this.thumbInFlight.get(clampedPage) === job) {
        this.thumbInFlight.delete(clampedPage);
      }
    }
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.thumbGeneration += 1;
    this.inFlight.clear();
    this.thumbInFlight.clear();
    this.cache.forEach((entry) => {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    });
    this.cache.clear();
    this.lruKeys = [];
    this.thumbCache.forEach((url) => {
      if (url.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke error
        }
      }
    });
    this.thumbObjectUrls.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke error
      }
    });
    this.thumbObjectUrls = [];
    this.thumbCache.clear();
    this.thumbLru = [];
    this.aspectRatioCache.clear();
    try {
      if (this.doc) {
        await this.doc.cleanup();
      }
    } catch {
      // Ignore teardown errors
    }
    this.doc = null;
    try {
      if (this.loadingTask) {
        await this.loadingTask.destroy();
      }
    } catch {
      // Ignore teardown errors
    }
    this.loadingTask = null;
  }
}
