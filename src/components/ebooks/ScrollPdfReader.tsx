import React, { useEffect, useRef, useState, useCallback } from 'react';
import type { EbookPdfManager } from './EbookPdfManager';
import type { EbookFitMode } from '../../lib/ebookReaderPrefs';
import type { FlipbookVisualTheme } from './BookPageCurlCanvas';

interface ScrollPdfReaderProps {
  pdfManager: EbookPdfManager;
  totalPages: number;
  initialPage: number;
  initialScrollRatio: number;
  zoom: number;
  isDark: boolean;
  readerTheme?: FlipbookVisualTheme;
  fitMode?: EbookFitMode;
  onVisiblePageChange: (page: number) => void;
  onScrollRatioChange: (ratio: number) => void;
  scrollToPageRef?: React.MutableRefObject<((page: number) => void) | null>;
}

interface ScrollPageItemProps {
  pdfManager: EbookPdfManager;
  pageNumber: number;
  pageWidth: number;
  zoom: number;
  settledZoom: number;
  visualTheme: FlipbookVisualTheme;
}

const ScrollPageItem: React.FC<ScrollPageItemProps> = ({
  pdfManager,
  pageNumber,
  pageWidth,
  zoom,
  settledZoom,
  visualTheme,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [visible, setVisible] = useState(pageNumber <= 3);
  const [ratio, setRatio] = useState(() => pdfManager.getCachedAspectRatio(pageNumber));
  const [drawn, setDrawn] = useState(false);

  // Lazy mount / release canvas when far out of viewport for Android RAM health
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const isNear = entries[0]?.isIntersecting ?? false;
        setVisible(isNear);
      },
      { rootMargin: '1100px 0px 1100px 0px', threshold: 0.01 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!visible) {
      if (canvas && canvas.width > 0) {
        canvas.width = 0;
        canvas.height = 0;
        setDrawn(false);
      }
      return;
    }

    let cancelled = false;
    void pdfManager
      .renderPage(pageNumber, pageWidth, Math.min(3.5, Math.max(1, settledZoom)))
      .then((rendered) => {
        if (cancelled || !canvasRef.current) return;
        setRatio(rendered.aspectRatio);
        const dest = canvasRef.current;
        dest.width = rendered.width;
        dest.height = rendered.height;
        const ctx = dest.getContext('2d');
        if (ctx && rendered.canvas.width > 0 && rendered.canvas.height > 0) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(rendered.canvas, 0, 0);
          setDrawn(true);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [visible, pdfManager, pageNumber, pageWidth, settledZoom]);

  const scaledW = Math.round(pageWidth * zoom);
  const scaledH = Math.round(scaledW * ratio);
  const isDark = visualTheme === 'dark';
  const isPaper = visualTheme === 'paper';

  return (
    <div
      ref={hostRef}
      data-pdf-page={pageNumber}
      style={{ width: `${scaledW}px`, minHeight: `${scaledH}px` }}
      className={`relative mx-auto rounded-md overflow-hidden transition-shadow ${
        isDark
          ? 'bg-white shadow-[0_8px_30px_rgba(0,0,0,0.48)] ring-1 ring-white/10'
          : isPaper
          ? 'bg-[#FBF5E6] shadow-[0_6px_24px_rgba(68,50,24,0.12)] ring-1 ring-[#DFD2B8]'
          : 'bg-white shadow-[0_6px_24px_rgba(15,23,42,0.10)] ring-1 ring-slate-200/80'
      }`}
    >
      <canvas
        ref={canvasRef}
        className={`block w-full h-auto transition-opacity duration-150 ${
          drawn ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {drawn && isPaper && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[#F4E8CC]/36 mix-blend-multiply"
        />
      )}
      {!drawn && (
        <div className={`absolute inset-0 flex items-center justify-center ${isPaper ? 'bg-[#FBF5E6]' : 'bg-white'}`}>
          <span className="text-xs font-medium text-slate-400 tabular-nums">
            {pageNumber}
          </span>
        </div>
      )}
    </div>
  );
};

/**
 * Continuous vertical Scroll Mode PDF reader.
 * - High-DPI PDF.js vector rendering up to 3.0x zoom with debounced zoom settle.
 * - Lazy IntersectionObserver rendering with immediate canvas memory release.
 * - Supports Light / Paper (Sepia) / Dark reading themes and Fit-to-Width / Fit-to-Screen.
 */
export const ScrollPdfReader: React.FC<ScrollPdfReaderProps> = ({
  pdfManager,
  totalPages,
  initialPage,
  initialScrollRatio,
  zoom,
  isDark,
  readerTheme,
  fitMode = 'width',
  onVisiblePageChange,
  onScrollRatioChange,
  scrollToPageRef,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [baseWidth, setBaseWidth] = useState(360);
  const [settledZoom, setSettledZoom] = useState(() => Math.max(1, Math.min(3.5, zoom)));
  const restoredRef = useRef(false);
  const lastReportedPageRef = useRef(initialPage);
  const scrollTimerRef = useRef<number | null>(null);

  const visualTheme: FlipbookVisualTheme = readerTheme || (isDark ? 'dark' : 'light');

  useEffect(() => {
    const target = Math.max(1, Math.min(3.5, Math.round(zoom * 10) / 10));
    if (Math.abs(target - settledZoom) < 0.05) return;
    const t = window.setTimeout(() => setSettledZoom(target), 160);
    return () => window.clearTimeout(t);
  }, [zoom, settledZoom]);

  useEffect(() => {
    const measure = () => {
      const el = scrollerRef.current;
      if (!el) return;
      const availW = Math.max(240, el.clientWidth - 20);
      if (fitMode === 'width') {
        setBaseWidth(Math.min(1040, availW));
      } else {
        const availH = Math.max(300, el.clientHeight - 32);
        const ratio = pdfManager.getCachedAspectRatio(1);
        const fitPageW = availH / Math.max(0.4, ratio);
        setBaseWidth(Math.max(240, Math.min(availW, fitPageW, 880)));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (scrollerRef.current) ro.observe(scrollerRef.current);
    return () => ro.disconnect();
  }, [fitMode, pdfManager]);

  const jumpToPage = useCallback(
    (page: number) => {
      const container = scrollerRef.current;
      if (!container) return;
      const clamped = Math.max(1, Math.min(totalPages, Math.floor(page)));
      const target = container.querySelector<HTMLElement>(`[data-pdf-page="${clamped}"]`);
      if (target) {
        // Scroll ONLY the reader container — never call scrollIntoView() inside a fixed/fullscreen reader
        const targetRect = target.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        container.scrollTop = Math.max(0, container.scrollTop + (targetRect.top - containerRect.top) - 12);
        lastReportedPageRef.current = clamped;
      }
    },
    [totalPages]
  );

  useEffect(() => {
    if (scrollToPageRef) {
      scrollToPageRef.current = jumpToPage;
    }
    return () => {
      if (scrollToPageRef) scrollToPageRef.current = null;
    };
  }, [scrollToPageRef, jumpToPage]);

  useEffect(() => {
    if (restoredRef.current) return;
    const container = scrollerRef.current;
    if (!container) return;
    const t = window.setTimeout(() => {
      if (restoredRef.current) return;
      restoredRef.current = true;
      if (initialPage > 1) {
        jumpToPage(initialPage);
      } else if (initialScrollRatio > 0.01) {
        const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
        container.scrollTop = Math.round(maxScroll * initialScrollRatio);
      }
    }, 80);
    return () => window.clearTimeout(t);
  }, [initialPage, initialScrollRatio, jumpToPage, totalPages]);

  const handleScroll = () => {
    const container = scrollerRef.current;
    if (!container) return;
    if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight);
      onScrollRatioChange(Math.max(0, Math.min(1, container.scrollTop / maxScroll)));

      const containerRect = container.getBoundingClientRect();
      const midY = containerRect.top + containerRect.height * 0.42;
      const items = container.querySelectorAll<HTMLElement>('[data-pdf-page]');
      let bestPage = lastReportedPageRef.current;
      let bestDist = Infinity;

      items.forEach((item) => {
        const r = item.getBoundingClientRect();
        const center = r.top + r.height * 0.5;
        const dist = Math.abs(center - midY);
        if (dist < bestDist) {
          bestDist = dist;
          bestPage = Number(item.dataset.pdfPage) || bestPage;
        }
      });

      if (bestPage !== lastReportedPageRef.current) {
        lastReportedPageRef.current = bestPage;
        onVisiblePageChange(bestPage);
      }
    }, 100);
  };

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const pages = Array.from({ length: totalPages }, (_, idx) => idx + 1);

  return (
    <div
      ref={scrollerRef}
      onScroll={handleScroll}
      className="w-full h-full overflow-y-auto overflow-x-auto px-2.5 py-4 space-y-4 overscroll-contain"
    >
      {pages.map((pageNum) => (
        <ScrollPageItem
          key={pageNum}
          pdfManager={pdfManager}
          pageNumber={pageNum}
          pageWidth={baseWidth}
          zoom={zoom}
          settledZoom={settledZoom}
          visualTheme={visualTheme}
        />
      ))}
    </div>
  );
};
