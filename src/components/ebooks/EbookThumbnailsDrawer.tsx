import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, X } from 'lucide-react';
import type { EbookPdfManager } from './EbookPdfManager';

interface EbookThumbnailsDrawerProps {
  open: boolean;
  pdfManager: EbookPdfManager | null;
  totalPages: number;
  currentPage: number;
  bookmarkedPages: Set<number>;
  isDark: boolean;
  isPaper?: boolean;
  language: string;
  onSelectPage: (page: number) => void;
  onClose: () => void;
}

interface ThumbnailTileProps {
  pdfManager: EbookPdfManager;
  scrollRootRef: React.RefObject<HTMLDivElement | null>;
  pageNumber: number;
  isActive: boolean;
  isBookmarked: boolean;
  isDark: boolean;
  onClick: () => void;
}

const ThumbnailTile: React.FC<ThumbnailTileProps> = ({
  pdfManager,
  scrollRootRef,
  pageNumber,
  isActive,
  isBookmarked,
  isDark,
  onClick,
}) => {
  const tileRef = useRef<HTMLButtonElement | null>(null);
  const [visible, setVisible] = useState(isActive || pageNumber <= 6);
  const [src, setSrc] = useState<string | null>(() => pdfManager.getCachedThumbnail(pageNumber));

  useEffect(() => {
    if (visible) return;
    const el = tileRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { root: scrollRootRef.current || null, rootMargin: '80px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible, scrollRootRef]);

  useEffect(() => {
    if (!visible || src) return;
    let cancelled = false;
    void pdfManager
      .renderThumbnail(pageNumber, 128)
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [visible, src, pdfManager, pageNumber]);

  const ratio = pdfManager.getCachedAspectRatio(pageNumber);

  return (
    <button
      ref={tileRef}
      type="button"
      onClick={onClick}
      data-thumb-page={pageNumber}
      className={`group relative flex flex-col items-center gap-1.5 rounded-xl p-1.5 transition-colors cursor-pointer ${
        isActive
          ? isDark
            ? 'bg-indigo-500/20 ring-2 ring-indigo-400'
            : 'bg-blue-50 ring-2 ring-blue-500'
          : isDark
          ? 'hover:bg-white/[0.06]'
          : 'hover:bg-black/[0.04]'
      }`}
    >
      <div
        className="relative w-full overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-black/10"
        style={{ aspectRatio: `${1 / Math.max(0.5, Math.min(2, ratio))}` }}
      >
        {src ? (
          <img
            src={src}
            alt={`Page ${pageNumber}`}
            decoding="async"
            className="w-full h-full object-cover block"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-zinc-50">
            <span className="text-[11px] font-medium text-zinc-400 tabular-nums">{pageNumber}</span>
          </div>
        )}
        {isBookmarked && (
          <span
            aria-label="Bookmarked"
            className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-md bg-violet-600 text-white shadow"
          >
            <Bookmark className="h-3 w-3" fill="currentColor" />
          </span>
        )}
      </div>
      <span
        className={`text-[11px] font-medium tabular-nums ${
          isActive
            ? isDark
              ? 'text-indigo-200'
              : 'text-blue-700'
            : isDark
            ? 'text-zinc-400'
            : 'text-zinc-600'
        }`}
      >
        {pageNumber}
      </span>
    </button>
  );
};

export const EbookThumbnailsDrawer: React.FC<EbookThumbnailsDrawerProps> = ({
  open,
  pdfManager,
  totalPages,
  currentPage,
  bookmarkedPages,
  isDark,
  isPaper,
  language,
  onSelectPage,
  onClose,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      pdfManager?.cancelPendingThumbnails();
      return;
    }
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const t = window.setTimeout(() => {
      const target = scroller.querySelector<HTMLElement>(`[data-thumb-page="${currentPage}"]`);
      if (target) {
        // Scroll ONLY the drawer container — never call scrollIntoView() which can shift fixed/outer viewports
        const desiredTop =
          target.offsetTop - Math.max(0, (scroller.clientHeight - target.offsetHeight) / 2);
        scroller.scrollTop = Math.max(0, desiredTop);
      }
    }, 40);
    return () => {
      window.clearTimeout(t);
    };
  }, [open, currentPage, pdfManager]);

  useEffect(() => {
    return () => {
      pdfManager?.cancelPendingThumbnails();
    };
  }, [pdfManager]);

  if (!open || !pdfManager) return null;

  const pages = Array.from({ length: totalPages }, (_, i) => i + 1);
  const surfaceClass = isDark
    ? 'bg-[#18181D] border-white/[0.1] text-zinc-100'
    : isPaper
    ? 'bg-[#F7F1E3] border-[#D8CBB0] text-[#2F261A]'
    : 'bg-white border-black/[0.08] text-zinc-900';

  return (
    <>
      <button
        type="button"
        aria-label="Close thumbnails"
        onClick={onClose}
        className="absolute inset-0 z-30 bg-black/30 cursor-default"
      />
      <aside
        role="dialog"
        aria-label={language === 'bn' ? 'পৃষ্ঠার থাম্বনেইল' : 'Page Thumbnails'}
        className={`absolute inset-y-0 left-0 z-40 w-[min(320px,86%)] flex flex-col border-r shadow-2xl ${surfaceClass}`}
      >
        <div
          className={`flex items-center justify-between px-4 h-12 shrink-0 border-b ${
            isDark ? 'border-white/[0.08]' : isPaper ? 'border-[#DFD2B8]' : 'border-black/[0.07]'
          }`}
        >
          <div className="min-w-0">
            <h2 className="text-xs font-semibold tracking-wide">
              {language === 'bn' ? 'সকল পৃষ্ঠা' : 'All Pages'}
            </h2>
            <p className={`text-[10px] tabular-nums ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
              {totalPages} {language === 'bn' ? 'টি পৃষ্ঠা' : 'pages'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={`flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer ${
              isDark ? 'hover:bg-white/[0.08]' : 'hover:bg-black/[0.05]'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div
          ref={scrollerRef}
          className="flex-1 overflow-y-auto p-3 grid grid-cols-3 gap-2 content-start overscroll-contain"
        >
          {pages.map((pageNum) => (
            <ThumbnailTile
              key={pageNum}
              pdfManager={pdfManager}
              scrollRootRef={scrollerRef}
              pageNumber={pageNum}
              isActive={pageNum === currentPage}
              isBookmarked={bookmarkedPages.has(pageNum)}
              isDark={isDark}
              onClick={() => {
                pdfManager.cancelPendingThumbnails();
                onSelectPage(pageNum);
                onClose();
              }}
            />
          ))}
        </div>
      </aside>
    </>
  );
};
