import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  BookOpen,
  ChevronLeft,
  Columns2,
  Download,
  ExternalLink,
  FileText,
  LayoutGrid,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  MoveHorizontal,
  RotateCcw,
  Scan,
  ScrollText,
  Settings2,
  ShieldAlert,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { useTheme } from '../../context/ThemeContext';
import { useLanguage } from '../../context/LanguageContext';
import { EbookPdfManager } from './EbookPdfManager';
import {
  BookPageCurlCanvas,
  getSpreadBounds,
  type BookPageCurlHandle,
  type FlipbookVisualTheme,
} from './BookPageCurlCanvas';
import { ScrollPdfReader } from './ScrollPdfReader';
import { EbookThumbnailsDrawer } from './EbookThumbnailsDrawer';
import {
  playPageFlipSound,
  releaseEbookAudio,
  unlockEbookAudio,
  type PageFlipDirection,
} from '../../lib/ebookAudio';
import {
  getBookScrollRatio,
  getReaderFitMode,
  getReaderPreferences,
  getReaderSpreadPreference,
  getReaderTheme,
  saveBookScrollRatio,
  saveReaderFitMode,
  saveReaderPreferences,
  saveReaderSpreadPreference,
  saveReaderTheme,
  type EbookFitMode,
  type EbookReaderTheme,
  type EbookReadingMode,
  type EbookSpreadPreference,
} from '../../lib/ebookReaderPrefs';
import {
  deleteEbookBookmark,
  fetchLocalOrDriveEbookPdf,
  getCachedStudentEbookBookmarksSync,
  resolveEbookSlideEmbed,
  saveEbookBookmark,
  saveEbookReadingProgress,
  saveEbookReadingSession,
  type ResolvedEbookSource,
} from '../../lib/ebookLocalReaderService';
import { buildApiUrl } from '../../lib/apiConfig';
import { enterFirebaseReadingIsolation } from '../../lib/firebaseReadingIsolation';
import { isValidEbookDriveFileId } from '../../lib/ebookDriveUtils';
import { clearEbookPdfCacheForBook } from '../../lib/ebookPdfCache';
import { pushBackHandler } from '../../lib/backHandler';
import type { Ebook, EbookBookmark, EbookReadingProgress } from '../../types/ebook';

interface NexoraEbookReaderProps {
  ebook: Pick<
    Ebook,
    'id' | 'title' | 'accessType' | 'updatedAt' | 'totalPages' | 'previewPages' | 'pdfDriveFileId'
  >;
  resolvedSource: ResolvedEbookSource;
  studentUid: string;
  isOwned: boolean;
  isPreviewRequest: boolean;
  initialProgress: EbookReadingProgress | null;
  initialFullscreen?: boolean;
  onBack: () => void;
  onProgressSaved?: (progress: EbookReadingProgress) => void;
  onToast?: (message: string, type?: 'success' | 'info' | 'error' | 'warning') => void;
  onFullscreenChange?: (isFs: boolean) => void;
  onRequestFreshSource?: () => void;
}

function detectPlatform(): 'web' | 'android' | 'ios' {
  if (typeof window === 'undefined') return 'web';
  const p = Capacitor.getPlatform();
  if (p === 'android') return 'android';
  if (p === 'ios') return 'ios';
  return 'web';
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sanitizeFilename(title: string): string {
  const clean = String(title || 'Nexora-Ebook')
    .replace(/[\r\n"\\/:*?<>|\x00-\x1f\x7f]/g, '_')
    .trim()
    .slice(0, 100);
  return `${clean || 'Nexora-Ebook'}.pdf`;
}

/**
 * Rebuilt Nexora Premium Physical 3D Flipbook Reader (Zero Firebase during reading).
 *
 * - Google Drive remains the original PDF source; zero Firebase Storage uploads.
 * - Renders original PDF vectors via PDF.js at actual `devicePixelRatio` up to 3.0x zoom.
 * - Responsive single-page book (mobile/Android) and double-page hardcover spread (desktop/tablet).
 * - Live download progress (no premature 8s timeout kicking large textbooks to iframe).
 * - Original PDF download (serves actual source PDF bytes; disabled in truncated preview mode).
 * - Page Thumbnails drawer, Reading Themes (Auto / Light / Paper / Dark), Fit Width / Screen,
 *   Bookmarks, Reading Progress, Scroll Mode, Fullscreen, and procedural page-turn sound.
 */
export const NexoraEbookReader: React.FC<NexoraEbookReaderProps> = ({
  ebook,
  resolvedSource,
  studentUid,
  isOwned,
  isPreviewRequest,
  initialProgress,
  initialFullscreen = false,
  onBack,
  onProgressSaved,
  onToast,
  onFullscreenChange,
}) => {
  const { resolvedTheme } = useTheme();
  const { language } = useLanguage();

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const curlRef = useRef<BookPageCurlHandle | null>(null);
  const scrollToPageRef = useRef<((page: number) => void) | null>(null);
  const pdfManagerRef = useRef<EbookPdfManager | null>(null);
  const originalBlobRef = useRef<Blob | null>(null);

  // Local device reader preferences (never alters Firestore rules schema)
  const [readingMode, setReadingMode] = useState<EbookReadingMode>(
    () => getReaderPreferences().mode
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(
    () => getReaderPreferences().soundEnabled
  );
  const [readerThemePref, setReaderThemePref] = useState<EbookReaderTheme>(() => getReaderTheme());
  const [fitMode, setFitMode] = useState<EbookFitMode>(() => getReaderFitMode());
  const [spreadPref, setSpreadPref] = useState<EbookSpreadPreference>(() => getReaderSpreadPreference());

  const visualTheme: FlipbookVisualTheme =
    readerThemePref === 'auto'
      ? resolvedTheme === 'dark'
        ? 'dark'
        : 'light'
      : readerThemePref;
  const isDark = visualTheme === 'dark';
  const isPaper = visualTheme === 'paper';

  // Responsive stage width for auto single vs double-page spread
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 390
  );
  useEffect(() => {
    const el = stageRef.current || rootRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setContainerWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const canUseDoubleSpread = containerWidth >= 780;
  const isDoublePage =
    readingMode === 'book' &&
    totalPagesSafeHelper(ebook.totalPages) > 1 &&
    (spreadPref === 'double'
      ? containerWidth >= 600
      : spreadPref === 'single'
      ? false
      : canUseDoubleSpread);

  // PDF stream & document state
  const [loadingPdf, setLoadingPdf] = useState(true);
  const [downloadProgress, setDownloadProgress] = useState<{ loaded: number; total: number | null }>({
    loaded: 0,
    total: null,
  });
  const [showSlowFallbackBtn, setShowSlowFallbackBtn] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [configRequired, setConfigRequired] = useState(false);
  const [pdfManager, setPdfManager] = useState<EbookPdfManager | null>(null);
  const [embedViewerUrl, setEmbedViewerUrl] = useState<string | null>(null);
  const [embedViewerLoading, setEmbedViewerLoading] = useState(false);
  const [isCachedLocally, setIsCachedLocally] = useState(false);
  const [totalPages, setTotalPages] = useState<number>(Math.max(1, ebook.totalPages || 1));
  const [isPreviewMode, setIsPreviewMode] = useState<boolean>(isPreviewRequest || resolvedSource.previewMode);
  const [previewLimit, setPreviewLimit] = useState<number>(
    isPreviewRequest || resolvedSource.previewMode
      ? Math.max(1, resolvedSource.previewPages || ebook.previewPages || 1)
      : 0
  );
  const [downloadingOriginal, setDownloadingOriginal] = useState(false);
  const isEmbedMode = Boolean(embedViewerUrl);
  const activeDoublePage =
    readingMode === 'book' &&
    totalPages > 1 &&
    (spreadPref === 'double'
      ? containerWidth >= 600
      : spreadPref === 'single'
      ? false
      : canUseDoubleSpread);
  void isDoublePage;

  // Current reading state
  const startInitialPage = Math.max(1, initialProgress?.currentPage || 1);
  const [currentPage, setCurrentPage] = useState<number>(startInitialPage);
  const [zoom, setZoom] = useState<number>(() => {
    const z = initialProgress?.lastZoom;
    if (typeof z === 'number' && z >= 0.75 && z <= 3.5) return Math.round(z * 100) / 100;
    return 1;
  });
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // UI panels
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [thumbnailsOpen, setThumbnailsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(Boolean(initialFullscreen));
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpInput, setJumpInput] = useState('');

  useEffect(() => {
    if (initialFullscreen) {
      setIsFullscreen(true);
      onFullscreenChange?.(true);
    }
  }, [initialFullscreen, onFullscreenChange]);

  // Close open reader panels on Android/hardware Back before leaving the book
  useEffect(() => {
    if (!thumbnailsOpen && !settingsOpen) return;
    // Always clear any interrupted gesture flags whenever an overlay opens
    pinchRef.current.active = false;
    panDragRef.current.active = false;
    return pushBackHandler(() => {
      if (thumbnailsOpen) {
        setThumbnailsOpen(false);
        return true;
      }
      if (settingsOpen) {
        setSettingsOpen(false);
        return true;
      }
      return false;
    });
  }, [thumbnailsOpen, settingsOpen]);

  // Bookmarks (strictly localStorage — 0 Firestore reads/writes)
  const [bookmarks, setBookmarks] = useState<EbookBookmark[]>(() =>
    studentUid && ebook.id ? getCachedStudentEbookBookmarksSync(studentUid, ebook.id) : []
  );
  const [bookmarkBusy, setBookmarkBusy] = useState(false);
  const bookmarkedPageSet = useMemo(
    () => new Set(bookmarks.map((b) => b.pageNumber)),
    [bookmarks]
  );

  // Saved manual embed trigger ref so user can switch cleanly if stream is very slow
  const fallbackEmbedUrlRef = useRef<string>('');
  const abortControllerRef = useRef<AbortController | null>(null);
  const scrollRatioRef = useRef<number>(getBookScrollRatio(ebook.id));

  // Reading session tracking refs
  const sessionRef = useRef<{
    id: string;
    startedAtIso: string;
    startedMs: number;
    startPage: number;
    endPage: number;
    visitedPages: Set<number>;
  }>({
    id: `es_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    startedAtIso: new Date().toISOString(),
    startedMs: Date.now(),
    startPage: startInitialPage,
    endPage: startInitialPage,
    visitedPages: new Set([startInitialPage]),
  });

  const progressDebounceRef = useRef<number | null>(null);
  const canTrackProgress = isOwned || ebook.accessType === 'free';
  const latestStateRef = useRef({
    currentPage: startInitialPage,
    totalPages: Math.max(1, ebook.totalPages || 1),
    zoom: 1,
    canTrackProgress,
    isEmbedMode: false,
    studentUid,
    ebookId: ebook.id,
  });

  latestStateRef.current = {
    currentPage,
    totalPages,
    zoom,
    canTrackProgress,
    isEmbedMode,
    studentUid,
    ebookId: ebook.id,
  };

  // Pinch-to-zoom & pan refs
  const pinchRef = useRef<{ active: boolean; startDist: number; startZoom: number }>({
    active: false,
    startDist: 0,
    startZoom: 1,
  });
  const panDragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({ active: false, startX: 0, startY: 0, originX: 0, originY: 0 });

  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const languageRef = useRef(language);
  languageRef.current = language;

  // Pause background Firebase activity while reading
  useEffect(() => {
    return enterFirebaseReadingIsolation();
  }, []);

  useEffect(() => {
    if (!studentUid || !ebook.id) {
      setBookmarks([]);
      return;
    }
    setBookmarks(getCachedStudentEbookBookmarksSync(studentUid, ebook.id));
  }, [studentUid, ebook.id]);

  // Delay spinner slightly so instant IndexedDB cache hits never flash
  const [showReaderSpinner, setShowReaderSpinner] = useState(false);
  useEffect(() => {
    if (!loadingPdf && !embedViewerLoading) {
      setShowReaderSpinner(false);
      return;
    }
    const timer = window.setTimeout(() => setShowReaderSpinner(true), 200);
    return () => window.clearTimeout(timer);
  }, [loadingPdf, embedViewerLoading]);

  useEffect(() => {
    if (!embedViewerUrl || !embedViewerLoading) return;
    const timer = window.setTimeout(() => setEmbedViewerLoading(false), 10000);
    return () => window.clearTimeout(timer);
  }, [embedViewerUrl, embedViewerLoading]);

  const [canSwitchToDriveView, setCanSwitchToDriveView] = useState(false);

  const activateManualEmbedFallback = useCallback(() => {
    const url = fallbackEmbedUrlRef.current;
    if (!url || isPreviewMode) return;
    abortControllerRef.current?.abort();
    setThumbnailsOpen(false);
    setSettingsOpen(false);
    setEmbedViewerUrl(url);
    setEmbedViewerLoading(true);
    setLoadingPdf(false);
    setLoadError(null);
    setShowSlowFallbackBtn(false);
  }, [isPreviewMode]);

  const switchBackToPdfReader = useCallback(() => {
    setEmbedViewerUrl(null);
    setEmbedViewerLoading(false);
    setSettingsOpen(false);
    if (!pdfManagerRef.current && !loadingPdf) {
      setLoadError(null);
    }
  }, [loadingPdf]);

  // Load original PDF bytes (IndexedDB cache -> Firebase-free Drive relay with live progress).
  // No premature 8s timeout! Only falls back automatically on Google Docs/Slides or stream failures.
  useEffect(() => {
    let cancelled = false;
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    const manager = new EbookPdfManager();
    pdfManagerRef.current = manager;
    originalBlobRef.current = null;

    const sourceSnapshot: ResolvedEbookSource = {
      ebookId: resolvedSource.ebookId,
      title: resolvedSource.title,
      updatedAt: resolvedSource.updatedAt,
      accessType: resolvedSource.accessType,
      previewMode: resolvedSource.previewMode,
      previewPages: resolvedSource.previewPages,
      totalPages: resolvedSource.totalPages,
      cacheUserId: resolvedSource.cacheUserId,
      pdfDriveFileId: resolvedSource.pdfDriveFileId,
      pdfSourceUrl: resolvedSource.pdfSourceUrl,
      drivePdfUrl: resolvedSource.drivePdfUrl,
      relayPath: resolvedSource.relayPath,
      expiresAtMs: resolvedSource.expiresAtMs,
      resolvedFromLocalCache: resolvedSource.resolvedFromLocalCache,
    };
    const fallbackFileId =
      !sourceSnapshot.previewMode && isValidEbookDriveFileId(sourceSnapshot.pdfDriveFileId)
        ? sourceSnapshot.pdfDriveFileId.trim()
        : undefined;
    const initialSlideEmbed = !sourceSnapshot.previewMode
      ? resolveEbookSlideEmbed({
          pdfSourceUrl: sourceSnapshot.pdfSourceUrl,
          drivePdfUrl: sourceSnapshot.drivePdfUrl,
          pdfDriveFileId: fallbackFileId,
        })
      : { embedUrl: '', isGoogleService: false, serviceType: 'other' as const };
    fallbackEmbedUrlRef.current = initialSlideEmbed.embedUrl || '';
    setCanSwitchToDriveView(Boolean(!sourceSnapshot.previewMode && initialSlideEmbed.embedUrl));

    setLoadingPdf(true);
    setDownloadProgress({ loaded: 0, total: null });
    setShowSlowFallbackBtn(false);
    setLoadError(null);
    setConfigRequired(false);
    setPdfManager(null);
    setEmbedViewerUrl(null);
    setEmbedViewerLoading(false);
    setIsCachedLocally(false);

    const activateSeamlessEmbed = (candidateFileId?: string, explicitEmbedUrl?: string): boolean => {
      if (sourceSnapshot.previewMode) return false;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
      const resolvedEmbed = explicitEmbedUrl
        ? explicitEmbedUrl
        : resolveEbookSlideEmbed({
            pdfSourceUrl: sourceSnapshot.pdfSourceUrl,
            drivePdfUrl: sourceSnapshot.drivePdfUrl,
            pdfDriveFileId: isValidEbookDriveFileId(candidateFileId) ? candidateFileId : fallbackFileId,
          }).embedUrl;
      if (!resolvedEmbed) return false;
      fallbackEmbedUrlRef.current = resolvedEmbed;
      setCanSwitchToDriveView(true);
      setIsCachedLocally(false);
      setEmbedViewerUrl(resolvedEmbed);
      setEmbedViewerLoading(true);
      setLoadError(null);
      setConfigRequired(false);
      setLoadingPdf(false);
      setShowSlowFallbackBtn(false);
      return true;
    };

    const sanitizeReaderError = (rawMessage: string | undefined, fallback: string): string => {
      const msg = String(rawMessage || '').trim();
      if (!msg || /google\s*drive|drive\.google|googleusercontent/i.test(msg)) {
        return languageRef.current === 'bn'
          ? 'এই মুহূর্তে বইটি লোড করা যাচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।'
          : fallback;
      }
      return msg;
    };

    // For native Google Docs / Slides links (non-PDF), open embed directly
    if (
      initialSlideEmbed.embedUrl &&
      (initialSlideEmbed.serviceType === 'google_slides' || initialSlideEmbed.serviceType === 'google_docs') &&
      activateSeamlessEmbed(fallbackFileId, initialSlideEmbed.embedUrl)
    ) {
      return () => {
        cancelled = true;
        abortController.abort();
        void manager.destroy();
      };
    }

    // Only show an optional compatibility view button if download is still running after 12s
    const slowHintTimer =
      !sourceSnapshot.previewMode && initialSlideEmbed.embedUrl
        ? window.setTimeout(() => {
            if (!cancelled) setShowSlowFallbackBtn(true);
          }, 12_000)
        : null;

    fetchLocalOrDriveEbookPdf(sourceSnapshot, {
      signal: abortController.signal,
      onProgress: (loaded, total) => {
        if (!cancelled) setDownloadProgress({ loaded, total });
      },
    })
      .then(async (res) => {
        if (slowHintTimer !== null) window.clearTimeout(slowHintTimer);
        if (cancelled) return;
        if (!res.ok || !res.blob) {
          const isRevokedPaid = res.status === 403 && sourceSnapshot.accessType === 'paid';
          if (
            !isRevokedPaid &&
            activateSeamlessEmbed(res.embedFallbackFileId || fallbackFileId, initialSlideEmbed.embedUrl)
          ) {
            return;
          }
          setIsCachedLocally(false);
          setLoadError(
            sanitizeReaderError(
              res.error,
              'Unable to load this e-book online right now. Please try again.'
            )
          );
          setConfigRequired(Boolean(res.configurationRequired));
          setLoadingPdf(false);
          return;
        }

        // Preserve exact original PDF blob for lossless Original PDF Download
        originalBlobRef.current = res.blob;

        let pageCount = 0;
        try {
          const bytes = await res.blob.arrayBuffer();
          if (cancelled) return;
          pageCount = await manager.load(bytes);
        } catch (parseErr) {
          originalBlobRef.current = null;
          void clearEbookPdfCacheForBook(ebook.id);
          setIsCachedLocally(false);
          if (!cancelled && activateSeamlessEmbed(fallbackFileId, initialSlideEmbed.embedUrl)) return;
          throw parseErr;
        }
        if (cancelled) return;

        const actualPreview = Boolean(res.previewMode || sourceSnapshot.previewMode);
        const safePages = Math.max(1, pageCount);
        setIsCachedLocally(Boolean(res.cachedLocally));
        setIsPreviewMode(actualPreview);
        setPreviewLimit(
          actualPreview
            ? res.previewPages || Math.min(safePages, sourceSnapshot.previewPages || ebook.previewPages || safePages)
            : 0
        );
        setTotalPages(safePages);
        setPdfManager(manager);

        const restored = Math.max(
          1,
          Math.min(safePages, actualPreview ? 1 : initialProgress?.currentPage || 1)
        );
        setCurrentPage(restored);
        sessionRef.current.startPage = restored;
        sessionRef.current.endPage = restored;
        sessionRef.current.visitedPages = new Set([restored]);
        setLoadingPdf(false);
      })
      .catch((err: any) => {
        if (slowHintTimer !== null) window.clearTimeout(slowHintTimer);
        if (cancelled || err?.name === 'AbortError') return;
        if (activateSeamlessEmbed(fallbackFileId, initialSlideEmbed.embedUrl)) return;
        setIsCachedLocally(false);
        setLoadError(sanitizeReaderError(err?.message, 'Unable to render this e-book right now.'));
        setLoadingPdf(false);
      });

    return () => {
      cancelled = true;
      if (slowHintTimer !== null) window.clearTimeout(slowHintTimer);
      abortController.abort();
      void manager.destroy();
      if (pdfManagerRef.current === manager) pdfManagerRef.current = null;
    };
  }, [
    ebook.id,
    ebook.previewPages,
    resolvedSource.ebookId,
    resolvedSource.title,
    resolvedSource.updatedAt,
    resolvedSource.accessType,
    resolvedSource.previewMode,
    resolvedSource.previewPages,
    resolvedSource.totalPages,
    resolvedSource.cacheUserId,
    resolvedSource.pdfDriveFileId,
    resolvedSource.pdfSourceUrl,
    resolvedSource.drivePdfUrl,
    resolvedSource.relayPath,
    resolvedSource.expiresAtMs,
    resolvedSource.resolvedFromLocalCache,
  ]);

  // Download actual original PDF (never canvas screenshots; blocked in preview mode)
  const handleDownloadOriginalPdf = useCallback(async () => {
    if (isPreviewMode || downloadingOriginal) return;
    const filename = sanitizeFilename(ebook.title);
    setDownloadingOriginal(true);

    try {
      let blob = originalBlobRef.current;
      if (!blob) {
        const relayBase = resolvedSource.relayPath || '';
        if (relayBase.startsWith('/api/ebooks/drive-pdf/')) {
          const sep = relayBase.includes('?') ? '&' : '?';
          const downloadUrl = buildApiUrl(
            `${relayBase}${sep}download=1&filename=${encodeURIComponent(filename)}`
          );
          const res = await fetch(downloadUrl, { method: 'GET' });
          if (!res.ok) {
            if (res.status === 403 || res.status === 404) {
              throw new Error(
                language === 'bn'
                  ? 'এই ফাইলটি ডাউনলোডের জন্য অনুমোদিত নয় বা পাওয়া যায়নি।'
                  : 'This file is restricted or unavailable for download.'
              );
            }
            throw new Error(
              language === 'bn'
                ? 'মূল PDF ডাউনলোড করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'
                : 'Could not download the original PDF right now.'
            );
          }
          blob = await res.blob();
          originalBlobRef.current = blob;
        } else if (resolvedSource.drivePdfUrl) {
          const anchor = document.createElement('a');
          anchor.href = resolvedSource.drivePdfUrl;
          anchor.download = filename;
          anchor.rel = 'noopener noreferrer';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          onToast?.(
            language === 'bn' ? 'মূল PDF ডাউনলোড শুরু হয়েছে' : 'Original PDF download started',
            'success'
          );
          return;
        } else {
          throw new Error(
            language === 'bn'
              ? 'ডাউনলোড লিংক এই মুহূর্তে উপলব্ধ নয়।'
              : 'Original PDF download is currently unavailable.'
          );
        }
      }

      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15_000);
      onToast?.(
        language === 'bn' ? 'মূল PDF ডাউনলোড হচ্ছে' : 'Downloading original PDF',
        'success'
      );
    } catch (err: any) {
      onToast?.(
        err?.message ||
          (language === 'bn' ? 'PDF ডাউনলোড ব্যর্থ হয়েছে।' : 'Failed to download original PDF.'),
        'error'
      );
    } finally {
      setDownloadingOriginal(false);
    }
  }, [isPreviewMode, downloadingOriginal, ebook.title, resolvedSource.relayPath, resolvedSource.drivePdfUrl, language, onToast]);

  // Debounced local reading progress persistence (0 Firestore reads/writes)
  const flushReadingProgress = useCallback(async () => {
    const s = latestStateRef.current;
    if (!s.canTrackProgress || s.isEmbedMode || !s.studentUid) return;
    try {
      const saved = await saveEbookReadingProgress({
        userId: s.studentUid,
        ebookId: s.ebookId,
        currentPage: s.currentPage,
        totalPages: s.totalPages,
        lastZoom: s.zoom,
      });
      onProgressSaved?.(saved);
      window.dispatchEvent(
        new CustomEvent('nexora-ebooks-updated', {
          detail: { type: 'progress', ebookId: s.ebookId, progress: saved },
        })
      );
    } catch {
      // Non-blocking
    }
  }, [onProgressSaved]);

  const scheduleProgressSave = useCallback(() => {
    if (!latestStateRef.current.canTrackProgress || !latestStateRef.current.studentUid) return;
    if (progressDebounceRef.current) window.clearTimeout(progressDebounceRef.current);
    progressDebounceRef.current = window.setTimeout(() => {
      progressDebounceRef.current = null;
      void flushReadingProgress();
    }, 850);
  }, [flushReadingProgress]);

  const flushReadingSession = useCallback(async () => {
    const s = latestStateRef.current;
    if (!s.canTrackProgress || !s.studentUid) return;
    const sess = sessionRef.current;
    const elapsedSec = Math.floor((Date.now() - sess.startedMs) / 1000);
    if (elapsedSec < 3) return;
    try {
      await saveEbookReadingSession({
        id: sess.id,
        userId: s.studentUid,
        ebookId: s.ebookId,
        startedAt: sess.startedAtIso,
        endedAt: new Date().toISOString(),
        durationSeconds: elapsedSec,
        startPage: sess.startPage,
        endPage: s.currentPage,
        pagesRead: sess.visitedPages.size,
        devicePlatform: detectPlatform(),
      });
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flushReadingProgress();
        void flushReadingSession();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (progressDebounceRef.current) window.clearTimeout(progressDebounceRef.current);
      void flushReadingProgress();
      void flushReadingSession();
      releaseEbookAudio();
    };
  }, [flushReadingProgress, flushReadingSession]);

  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      onFullscreenChange?.(active);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [onFullscreenChange]);

  // Use instant, freeze-free CSS viewport fullscreen (never hangs waiting on WebView/iframe Fullscreen API)
  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      onFullscreenChange?.(next);
      if (!next && document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
      return next;
    });
  }, [onFullscreenChange]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (thumbnailsOpen) {
          setThumbnailsOpen(false);
          return;
        }
        if (settingsOpen) {
          setSettingsOpen(false);
          return;
        }
        if (isFullscreen) {
          toggleFullscreen();
          return;
        }
      }
      if (isEmbedMode || readingMode !== 'book') return;
      if (e.key === 'ArrowRight') {
        unlockEbookAudio();
        curlRef.current?.turnPage('next');
      } else if (e.key === 'ArrowLeft') {
        unlockEbookAudio();
        curlRef.current?.turnPage('prev');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isEmbedMode, readingMode, isFullscreen, thumbnailsOpen, settingsOpen, toggleFullscreen]);

  useEffect(() => {
    if (zoom <= 1.02 && (pan.x !== 0 || pan.y !== 0)) setPan({ x: 0, y: 0 });
  }, [zoom, pan.x, pan.y]);

  const handleManualTurnStart = useCallback(
    (direction: PageFlipDirection) => {
      if (soundEnabledRef.current && readingMode === 'book') {
        playPageFlipSound(direction);
      }
    },
    [readingMode]
  );

  const handlePageCommitted = useCallback(
    (newPage: number) => {
      const clamped = Math.max(1, Math.min(totalPages, Math.floor(newPage)));
      setCurrentPage(clamped);
      sessionRef.current.endPage = clamped;
      sessionRef.current.visitedPages.add(clamped);
      scheduleProgressSave();
    },
    [totalPages, scheduleProgressSave]
  );

  const handleScrollVisiblePage = useCallback(
    (page: number) => {
      const clamped = Math.max(1, Math.min(totalPages, Math.floor(page)));
      setCurrentPage(clamped);
      sessionRef.current.endPage = clamped;
      sessionRef.current.visitedPages.add(clamped);
      scheduleProgressSave();
    },
    [totalPages, scheduleProgressSave]
  );

  const handleScrollRatio = useCallback(
    (ratio: number) => {
      scrollRatioRef.current = ratio;
      saveBookScrollRatio(ebook.id, ratio);
    },
    [ebook.id]
  );

  const handleModeChange = (nextMode: EbookReadingMode) => {
    if (nextMode === readingMode) return;
    setReadingMode(nextMode);
    saveReaderPreferences({ mode: nextMode });
    if (nextMode === 'scroll') {
      window.setTimeout(() => scrollToPageRef.current?.(currentPage), 60);
    }
  };

  const handleThemeChange = (next: EbookReaderTheme) => {
    setReaderThemePref(next);
    saveReaderTheme(next);
  };

  const handleFitModeChange = (next: EbookFitMode) => {
    setFitMode(next);
    saveReaderFitMode(next);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleSpreadPrefChange = (next: EbookSpreadPreference) => {
    setSpreadPref(next);
    saveReaderSpreadPreference(next);
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    saveReaderPreferences({ soundEnabled: next });
    if (next) unlockEbookAudio();
  };

  const updateZoom = (nextZoom: number) => {
    const clamped = Math.max(0.75, Math.min(3.5, Math.round(nextZoom * 20) / 20));
    setZoom(clamped);
    if (clamped <= 1.02) setPan({ x: 0, y: 0 });
    scheduleProgressSave();
  };

  const jumpToPage = (targetPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, Math.floor(targetPage)));
    setCurrentPage(clamped);
    sessionRef.current.endPage = clamped;
    sessionRef.current.visitedPages.add(clamped);
    if (readingMode === 'scroll') scrollToPageRef.current?.(clamped);
    setJumpOpen(false);
    setSettingsOpen(false);
    scheduleProgressSave();
  };

  const currentBookmark = useMemo(
    () => bookmarks.find((bm) => bm.pageNumber === currentPage) || null,
    [bookmarks, currentPage]
  );

  const handleToggleBookmark = async () => {
    if (!studentUid) {
      onToast?.(
        language === 'bn' ? 'বুকমার্ক করতে প্রথমে লগইন করুন।' : 'Please sign in to save bookmarks.',
        'warning'
      );
      return;
    }
    if (bookmarkBusy) return;
    setBookmarkBusy(true);
    try {
      if (currentBookmark) {
        await deleteEbookBookmark(currentBookmark.id);
        setBookmarks((prev) => prev.filter((b) => b.id !== currentBookmark.id));
        onToast?.(
          language === 'bn' ? `পৃষ্ঠা ${currentPage} বুকমার্ক থেকে সরানো হয়েছে` : `Removed bookmark on page ${currentPage}`,
          'info'
        );
      } else {
        const saved = await saveEbookBookmark({
          userId: studentUid,
          ebookId: ebook.id,
          pageNumber: currentPage,
          label: `${language === 'bn' ? 'পৃষ্ঠা' : 'Page'} ${currentPage}`,
        });
        setBookmarks((prev) =>
          [...prev.filter((b) => b.pageNumber !== currentPage), saved].sort(
            (a, b) => a.pageNumber - b.pageNumber
          )
        );
        onToast?.(
          language === 'bn' ? `পৃষ্ঠা ${currentPage} বুকমার্ক করা হয়েছে` : `Bookmarked page ${currentPage}`,
          'success'
        );
      }
    } catch (err: any) {
      onToast?.(err?.message || 'Could not update bookmark.', 'error');
    } finally {
      setBookmarkBusy(false);
    }
  };

  const handleRemoveBookmark = async (bm: EbookBookmark) => {
    try {
      await deleteEbookBookmark(bm.id);
      setBookmarks((prev) => prev.filter((x) => x.id !== bm.id));
    } catch (err: any) {
      onToast?.(err?.message || 'Could not remove bookmark.', 'error');
    }
  };

  // Two-finger pinch-to-zoom & single-finger pan when zoomed in
  const handleStageTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isEmbedMode) return;
    unlockEbookAudio();
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = { active: true, startDist: Math.hypot(dx, dy), startZoom: zoom };
      panDragRef.current.active = false;
    } else if (e.touches.length === 1 && zoom > 1.04 && readingMode === 'book') {
      panDragRef.current = {
        active: true,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        originX: pan.x,
        originY: pan.y,
      };
    }
  };

  const handleStageTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pinchRef.current.active && e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (pinchRef.current.startDist > 10) {
        const nextZoom = pinchRef.current.startZoom * (dist / pinchRef.current.startDist);
        setZoom(Math.max(0.75, Math.min(3.5, Math.round(nextZoom * 100) / 100)));
      }
      return;
    }
    if (panDragRef.current.active && e.touches.length === 1 && zoom > 1.04 && readingMode === 'book') {
      const dx = e.touches[0].clientX - panDragRef.current.startX;
      const dy = e.touches[0].clientY - panDragRef.current.startY;
      const maxOffset = Math.round((zoom - 1) * 320);
      setPan({
        x: Math.max(-maxOffset, Math.min(maxOffset, panDragRef.current.originX + dx)),
        y: Math.max(-maxOffset, Math.min(maxOffset, panDragRef.current.originY + dy)),
      });
    }
  };

  const handleStageTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2 && pinchRef.current.active) {
      pinchRef.current.active = false;
      scheduleProgressSave();
    }
    if (e.touches.length === 0) panDragRef.current.active = false;
  };

  const handleExit = () => {
    // Fire-and-forget local persistence so exiting the reader is ALWAYS instant and never hangs
    void flushReadingProgress();
    void flushReadingSession();
    releaseEbookAudio();
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    onBack();
  };

  const activeSpread = getSpreadBounds(currentPage, totalPages, activeDoublePage);
  const pageDisplayLabel =
    activeDoublePage && activeSpread.left !== null && activeSpread.right !== null
      ? `${activeSpread.left}–${activeSpread.right}`
      : `${currentPage}`;
  const progressPct = totalPages > 0 ? Math.min(100, Math.round((currentPage / totalPages) * 100)) : 0;

  const rootBg = isDark
    ? 'bg-[#101115] text-zinc-100 border-white/[0.08]'
    : isPaper
    ? 'bg-[#EFE6D2] text-[#2F261A] border-[#D8CBB0]'
    : 'bg-[#F3F4F6] text-zinc-900 border-black/[0.08]';

  const chromeBg = isDark
    ? 'bg-[#17181E] border-white/[0.08]'
    : isPaper
    ? 'bg-[#F7F1E3] border-[#DDD0B6]'
    : 'bg-white border-black/[0.07]';

  const btnHover = isDark
    ? 'hover:bg-white/[0.08] text-zinc-200'
    : isPaper
    ? 'hover:bg-[#E7DCC4] text-[#3B3022]'
    : 'hover:bg-black/[0.05] text-zinc-700';

  const canGoPrev = activeDoublePage ? !activeSpread.isCoverFront : currentPage > 1;
  const canGoNext = activeDoublePage
    ? activeSpread.right !== null && activeSpread.right < totalPages
    : currentPage < totalPages;

  const downloadPct =
    downloadProgress.total && downloadProgress.total > 0
      ? Math.min(100, Math.round((downloadProgress.loaded / downloadProgress.total) * 100))
      : null;

  return (
    <div
      ref={rootRef}
      id="nexora-ebook-reader"
      data-cached-locally={isCachedLocally ? 'true' : 'false'}
      data-reader-theme={visualTheme}
      onContextMenu={(e) => e.preventDefault()}
      className={`flex flex-col w-full overflow-hidden select-none transition-colors ${
        isFullscreen
          ? 'fixed inset-0 z-[90] h-[100dvh]'
          : 'h-[80dvh] sm:h-[84dvh] min-h-[540px] rounded-2xl border'
      } ${rootBg}`}
    >
      {/* Clean Reader Header (strictly above stage overlays so top controls never freeze or get blocked) */}
      <header className={`relative z-50 flex items-center justify-between gap-1.5 px-2.5 sm:px-4 h-14 shrink-0 border-b pointer-events-auto ${chromeBg}`}>
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleExit();
            }}
            aria-label={language === 'bn' ? 'ফিরে যান' : 'Back'}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors cursor-pointer touch-manipulation ${btnHover}`}
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm sm:text-[15px] font-semibold tracking-tight leading-tight">
              {ebook.title}
            </h1>
            {isPreviewMode && (
              <p className={`text-[11px] font-medium truncate ${isDark ? 'text-indigo-300/90' : 'text-indigo-600'}`}>
                {language === 'bn'
                  ? `প্রিভিউ · প্রথম ${previewLimit || totalPages} পৃষ্ঠা`
                  : `Preview · First ${previewLimit || totalPages} pages`}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          {!isEmbedMode && (
            <button
              type="button"
              disabled={loadingPdf || Boolean(loadError) || !pdfManager}
              onClick={(e) => {
                e.stopPropagation();
                pinchRef.current.active = false;
                panDragRef.current.active = false;
                setSettingsOpen(false);
                setThumbnailsOpen((v) => !v);
              }}
              aria-label={language === 'bn' ? 'পৃষ্ঠার থাম্বনেইল' : 'Page thumbnails'}
              title={language === 'bn' ? 'সব পৃষ্ঠা' : 'Page thumbnails'}
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors cursor-pointer touch-manipulation disabled:opacity-40 ${
                thumbnailsOpen ? (isDark ? 'bg-white/[0.12] text-white' : 'bg-black/[0.08]') : btnHover
              }`}
            >
              <LayoutGrid className="h-[18px] w-[18px]" />
            </button>
          )}

          {!isPreviewMode && (
            <button
              type="button"
              disabled={downloadingOriginal || loadingPdf}
              onClick={(e) => {
                e.stopPropagation();
                void handleDownloadOriginalPdf();
              }}
              aria-label={language === 'bn' ? 'মূল PDF ডাউনলোড' : 'Download original PDF'}
              title={language === 'bn' ? 'মূল PDF ডাউনলোড' : 'Download original PDF'}
              className={`hidden sm:flex h-10 w-10 items-center justify-center rounded-xl transition-colors cursor-pointer touch-manipulation disabled:opacity-40 ${btnHover}`}
            >
              {downloadingOriginal ? (
                <Loader2 className="h-[18px] w-[18px] animate-spin" />
              ) : (
                <Download className="h-[18px] w-[18px]" />
              )}
            </button>
          )}

          {!isEmbedMode && (
            <button
              type="button"
              disabled={bookmarkBusy || loadingPdf || Boolean(loadError)}
              onClick={(e) => {
                e.stopPropagation();
                void handleToggleBookmark();
              }}
              aria-label={currentBookmark ? 'Remove bookmark' : 'Bookmark page'}
              title={currentBookmark ? 'Remove bookmark' : 'Bookmark page'}
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors cursor-pointer touch-manipulation disabled:opacity-40 ${
                currentBookmark
                  ? isDark
                    ? 'bg-violet-500/20 text-violet-300'
                    : 'bg-indigo-50 text-indigo-600'
                  : btnHover
              }`}
            >
              <Bookmark className="h-[18px] w-[18px]" fill={currentBookmark ? 'currentColor' : 'none'} />
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleFullscreen();
            }}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className={`hidden sm:flex h-10 w-10 items-center justify-center rounded-xl transition-colors cursor-pointer touch-manipulation ${btnHover}`}
          >
            {isFullscreen ? <Minimize2 className="h-[18px] w-[18px]" /> : <Maximize2 className="h-[18px] w-[18px]" />}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              pinchRef.current.active = false;
              panDragRef.current.active = false;
              setThumbnailsOpen(false);
              setSettingsOpen((prev) => !prev);
            }}
            aria-label={language === 'bn' ? 'রিডার সেটিংস' : 'Reader settings'}
            className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors cursor-pointer touch-manipulation ${
              settingsOpen ? (isDark ? 'bg-white/[0.12] text-white' : 'bg-black/[0.08]') : btnHover
            }`}
          >
            <Settings2 className="h-[19px] w-[19px]" />
          </button>
        </div>
      </header>

      {/* Non-scrolling overlay host keeps Thumbnails & Settings pinned and immune to stage scroll/transform */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        {/* Main Reading Stage */}
        <div
          ref={stageRef}
          onTouchStart={handleStageTouchStart}
          onTouchMove={handleStageTouchMove}
          onTouchEnd={handleStageTouchEnd}
          onTouchCancel={handleStageTouchEnd}
          className={`relative w-full h-full flex items-center justify-center ${
            readingMode === 'book' && fitMode === 'width' ? 'overflow-y-auto overflow-x-hidden items-start' : 'overflow-hidden'
          } ${isDark ? 'bg-[#101115]' : isPaper ? 'bg-[#EFE6D2]' : 'bg-[#ECEEF2]'}`}
        >
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 ${
            isDark
              ? 'bg-[radial-gradient(ellipse_at_center,rgba(99,102,241,0.06),transparent_68%)]'
              : isPaper
              ? 'bg-[radial-gradient(ellipse_at_center,rgba(160,120,60,0.08),transparent_70%)]'
              : 'bg-[radial-gradient(ellipse_at_center,rgba(59,130,246,0.045),transparent_70%)]'
          }`}
        />

        {loadingPdf ? (
          <div className="relative z-10 flex flex-col items-center gap-3 px-6 text-center max-w-xs">
            {showReaderSpinner && (
              <>
                <Loader2 className={`h-7 w-7 animate-spin ${isDark ? 'text-indigo-400' : 'text-blue-600'}`} />
                <p className={`text-xs sm:text-sm font-medium ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                  {language === 'bn' ? 'মূল PDF বই খোলা হচ্ছে...' : 'Loading original PDF...'}
                </p>
                {downloadProgress.loaded > 0 && (
                  <div className="w-48 space-y-1.5">
                    {downloadPct !== null && (
                      <div className={`h-1.5 w-full rounded-full overflow-hidden ${isDark ? 'bg-white/10' : 'bg-black/10'}`}>
                        <div
                          className="h-full bg-blue-500 transition-all duration-150"
                          style={{ width: `${downloadPct}%` }}
                        />
                      </div>
                    )}
                    <p className={`text-[11px] tabular-nums ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                      {formatBytes(downloadProgress.loaded)}
                      {downloadProgress.total ? ` / ${formatBytes(downloadProgress.total)} (${downloadPct}%)` : ''}
                    </p>
                  </div>
                )}
                {showSlowFallbackBtn && fallbackEmbedUrlRef.current && !isPreviewMode && (
                  <button
                    type="button"
                    onClick={activateManualEmbedFallback}
                    className={`mt-2 inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium cursor-pointer border ${
                      isDark
                        ? 'bg-white/[0.06] border-white/15 text-zinc-200 hover:bg-white/[0.12]'
                        : 'bg-white border-black/10 text-zinc-700 hover:bg-zinc-50'
                    }`}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>{language === 'bn' ? 'দ্রুত ভিউতে খুলুন' : 'Open Quick View'}</span>
                  </button>
                )}
              </>
            )}
          </div>
        ) : embedViewerUrl ? (
          <div className="relative z-10 w-full h-full overflow-hidden bg-[#1f1f1f]">
            <iframe
              key={embedViewerUrl}
              src={embedViewerUrl}
              title={ebook.title}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              onLoad={() => setEmbedViewerLoading(false)}
              onError={() => {
                setEmbedViewerUrl(null);
                setEmbedViewerLoading(false);
                setLoadError(
                  languageRef.current === 'bn'
                    ? 'এই মুহূর্তে বইটি লোড করা যাচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।'
                    : 'Unable to open this e-book right now.'
                );
              }}
              className="w-full h-full border-0 block"
            />
            {embedViewerLoading && (
              <div className={`absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 px-6 text-center ${isDark ? 'bg-[#101115]' : 'bg-[#F4F4F6]'}`}>
                {showReaderSpinner && (
                  <>
                    <Loader2 className={`h-7 w-7 animate-spin ${isDark ? 'text-indigo-400' : 'text-blue-600'}`} />
                    <p className={`text-xs sm:text-sm font-medium ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>
                      {language === 'bn' ? 'বই খোলা হচ্ছে...' : 'Opening book...'}
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        ) : loadError || !pdfManager ? (
          <div className="relative z-10 max-w-sm px-6 text-center space-y-3">
            <div className={`mx-auto flex h-12 w-12 items-center justify-center rounded-2xl ${isDark ? 'bg-amber-500/15 text-amber-300' : 'bg-amber-50 text-amber-600'}`}>
              {configRequired ? <ShieldAlert className="h-6 w-6" /> : <AlertCircle className="h-6 w-6" />}
            </div>
            <h2 className="nx-card-title">
              {language === 'bn' ? 'এই মুহূর্তে ই-বুক লোড করা যাচ্ছে না' : 'Unable to open this e-book'}
            </h2>
            <p className={`nx-secondary ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>
              {loadError || 'Stream unavailable.'}
            </p>
          </div>
        ) : readingMode === 'book' ? (
          <div
            className={`relative z-10 w-full flex items-center justify-center ${
              fitMode === 'width' ? 'min-h-full py-3' : 'h-full'
            }`}
            style={{
              transform:
                zoom > 1.01
                  ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`
                  : zoom < 0.99
                  ? `scale(${zoom})`
                  : undefined,
              transformOrigin: 'center center',
              transition:
                pinchRef.current.active || panDragRef.current.active
                  ? 'none'
                  : 'transform 150ms ease-out',
            }}
          >
            <BookPageCurlCanvas
              pdfManager={pdfManager}
              currentPage={currentPage}
              totalPages={totalPages}
              zoom={zoom}
              isDark={isDark}
              readerTheme={visualTheme}
              fitMode={fitMode}
              isDoublePage={activeDoublePage}
              isFullscreen={isFullscreen}
              controlRef={curlRef}
              onUserGesture={unlockEbookAudio}
              onPageTurnStart={handleManualTurnStart}
              onPageCommitted={handlePageCommitted}
            />
          </div>
        ) : (
          <div className="relative z-10 w-full h-full">
            <ScrollPdfReader
              pdfManager={pdfManager}
              totalPages={totalPages}
              initialPage={currentPage}
              initialScrollRatio={scrollRatioRef.current}
              zoom={zoom}
              isDark={isDark}
              readerTheme={visualTheme}
              fitMode={fitMode}
              onVisiblePageChange={handleScrollVisiblePage}
              onScrollRatioChange={handleScrollRatio}
              scrollToPageRef={scrollToPageRef}
            />
          </div>
        )}
        </div>

        {/* Lazy-loaded Page Thumbnails Drawer (sibling overlay pinned to visible viewport) */}
        <EbookThumbnailsDrawer
          open={thumbnailsOpen}
          pdfManager={pdfManager}
          totalPages={totalPages}
          currentPage={currentPage}
          bookmarkedPages={bookmarkedPageSet}
          isDark={isDark}
          isPaper={isPaper}
          language={language}
          onSelectPage={jumpToPage}
          onClose={() => setThumbnailsOpen(false)}
        />

        {/* Reader Settings Panel */}
        {settingsOpen && (
          <>
            <button
              type="button"
              aria-label="Close settings"
              onClick={() => setSettingsOpen(false)}
              className="absolute inset-0 z-30 bg-black/25 cursor-default"
            />
            <aside
              role="dialog"
              aria-label={language === 'bn' ? 'রিডার সেটিংস' : 'Reader settings'}
              className={`absolute top-2 right-2 sm:right-3 z-40 w-[min(320px,calc(100%-16px))] max-h-[calc(100%-16px)] overflow-y-auto rounded-2xl border p-4 space-y-4 shadow-2xl ${
                isDark
                  ? 'bg-[#1B1C23] border-white/[0.1] text-zinc-100'
                  : isPaper
                  ? 'bg-[#FAF4E8] border-[#D8CBB0] text-[#2F261A]'
                  : 'bg-white border-black/[0.08] text-zinc-900'
              }`}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold tracking-wide opacity-70">
                  {language === 'bn' ? 'রিডার সেটিংস' : 'Reader Settings'}
                </h2>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  aria-label="Close"
                  className={`flex h-7 w-7 items-center justify-center rounded-lg cursor-pointer ${btnHover}`}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Reading Theme (Auto / Light / Paper / Dark) */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium opacity-70">
                  {language === 'bn' ? 'রিডিং থিম' : 'Reading Theme'}
                </p>
                <div className={`grid grid-cols-4 gap-1 p-1 rounded-xl ${isDark ? 'bg-black/30' : 'bg-black/[0.05]'}`}>
                  {(
                    [
                      { id: 'auto', label: language === 'bn' ? 'অটো' : 'Auto', icon: FileText },
                      { id: 'light', label: language === 'bn' ? 'লাইট' : 'Light', icon: Sun },
                      { id: 'paper', label: language === 'bn' ? 'পেপার' : 'Paper', icon: BookOpen },
                      { id: 'dark', label: language === 'bn' ? 'ডার্ক' : 'Dark', icon: Moon },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleThemeChange(id)}
                      className={`min-h-9 rounded-lg text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                        readerThemePref === id
                          ? isDark
                            ? 'bg-[#2E303B] text-white shadow-sm'
                            : 'bg-white text-zinc-900 shadow-sm'
                          : 'opacity-70 hover:opacity-100'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {!isEmbedMode && (
                <>
                  {/* Book / Scroll Switch */}
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium opacity-70">
                      {language === 'bn' ? 'পড়ার ধরন' : 'Reading Mode'}
                    </p>
                    <div className={`grid grid-cols-2 p-1 rounded-xl ${isDark ? 'bg-black/30' : 'bg-black/[0.05]'}`}>
                      <button
                        type="button"
                        onClick={() => handleModeChange('book')}
                        className={`min-h-9 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          readingMode === 'book'
                            ? isDark
                              ? 'bg-[#2E303B] text-white shadow-sm'
                              : 'bg-white text-zinc-900 shadow-sm'
                            : 'opacity-70 hover:opacity-100'
                        }`}
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        <span>{language === 'bn' ? 'বুক' : 'Flipbook'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleModeChange('scroll')}
                        className={`min-h-9 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          readingMode === 'scroll'
                            ? isDark
                              ? 'bg-[#2E303B] text-white shadow-sm'
                              : 'bg-white text-zinc-900 shadow-sm'
                            : 'opacity-70 hover:opacity-100'
                        }`}
                      >
                        <ScrollText className="h-3.5 w-3.5" />
                        <span>{language === 'bn' ? 'স্ক্রল' : 'Scroll'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Page Layout (Single / Double Spread on tablets & desktop) */}
                  {readingMode === 'book' && containerWidth >= 600 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium opacity-70">
                        {language === 'bn' ? 'পেজ লেআউট' : 'Page Layout'}
                      </p>
                      <div className={`grid grid-cols-3 p-1 rounded-xl ${isDark ? 'bg-black/30' : 'bg-black/[0.05]'}`}>
                        {(
                          [
                            { id: 'auto', label: language === 'bn' ? 'অটো' : 'Auto' },
                            { id: 'single', label: language === 'bn' ? '১ পেজ' : 'Single' },
                            { id: 'double', label: language === 'bn' ? '২ পেজ' : 'Spread' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleSpreadPrefChange(opt.id)}
                            className={`min-h-8 rounded-lg text-[11px] font-medium inline-flex items-center justify-center gap-1 cursor-pointer ${
                              spreadPref === opt.id
                                ? isDark
                                  ? 'bg-[#2E303B] text-white shadow-sm'
                                  : 'bg-white text-zinc-900 shadow-sm'
                                : 'opacity-70 hover:opacity-100'
                            }`}
                          >
                            {opt.id === 'double' && <Columns2 className="h-3 w-3" />}
                            <span>{opt.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Fit to Screen / Fit to Width */}
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleFitModeChange('screen')}
                      className={`min-h-9 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer border ${
                        fitMode === 'screen'
                          ? isDark
                            ? 'bg-indigo-500/20 border-indigo-400/40 text-indigo-200'
                            : 'bg-blue-50 border-blue-200 text-blue-700'
                          : isDark
                          ? 'bg-white/[0.04] border-white/10'
                          : 'bg-black/[0.03] border-black/10'
                      }`}
                    >
                      <Scan className="h-3.5 w-3.5" />
                      <span>{language === 'bn' ? 'ফিট স্ক্রিন' : 'Fit Screen'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleFitModeChange('width')}
                      className={`min-h-9 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer border ${
                        fitMode === 'width'
                          ? isDark
                            ? 'bg-indigo-500/20 border-indigo-400/40 text-indigo-200'
                            : 'bg-blue-50 border-blue-200 text-blue-700'
                          : isDark
                          ? 'bg-white/[0.04] border-white/10'
                          : 'bg-black/[0.03] border-black/10'
                      }`}
                    >
                      <MoveHorizontal className="h-3.5 w-3.5" />
                      <span>{language === 'bn' ? 'ফিট প্রস্থ' : 'Fit Width'}</span>
                    </button>
                  </div>

                  {/* Zoom Controls (up to 300% crisp PDF.js re-render) */}
                  <div className="space-y-1.5 pt-1 border-t border-black/[0.06] dark:border-white/[0.07]">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium opacity-70">
                        {language === 'bn' ? 'জুম' : 'Zoom'}
                      </span>
                      <span className="text-xs font-semibold tabular-nums">
                        {Math.round(zoom * 100)}%
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateZoom(zoom - 0.2)}
                        aria-label="Zoom out"
                        className={`flex-1 min-h-9 rounded-xl inline-flex items-center justify-center cursor-pointer ${
                          isDark ? 'bg-white/[0.06] hover:bg-white/[0.1]' : 'bg-black/[0.05] hover:bg-black/[0.08]'
                        }`}
                      >
                        <ZoomOut className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateZoom(1)}
                        className={`flex-1 min-h-9 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer ${
                          isDark ? 'bg-white/[0.06] hover:bg-white/[0.1]' : 'bg-black/[0.05] hover:bg-black/[0.08]'
                        }`}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{language === 'bn' ? 'রিসেট' : 'Reset'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => updateZoom(zoom + 0.2)}
                        aria-label="Zoom in"
                        className={`flex-1 min-h-9 rounded-xl inline-flex items-center justify-center cursor-pointer ${
                          isDark ? 'bg-white/[0.06] hover:bg-white/[0.1]' : 'bg-black/[0.05] hover:bg-black/[0.08]'
                        }`}
                      >
                        <ZoomIn className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Sound Toggle */}
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <div className="min-w-0">
                      <p className="text-xs font-medium">
                        {language === 'bn' ? 'পৃষ্ঠা উল্টানোর শব্দ' : 'Page Turn Sound'}
                      </p>
                      <p className="text-[11px] opacity-60">
                        {language === 'bn' ? 'শুধু ফ্লিপবুক মোডে' : 'Flipbook mode only'}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={soundEnabled}
                      onClick={handleToggleSound}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium cursor-pointer ${
                        soundEnabled
                          ? isDark
                            ? 'bg-indigo-500/20 text-indigo-300'
                            : 'bg-blue-50 text-blue-700'
                          : isDark
                          ? 'bg-white/[0.06] text-zinc-400'
                          : 'bg-black/[0.05] text-zinc-600'
                      }`}
                    >
                      {soundEnabled ? (
                        <>
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>{language === 'bn' ? 'চালু' : 'On'}</span>
                        </>
                      ) : (
                        <>
                          <VolumeX className="h-3.5 w-3.5" />
                          <span>{language === 'bn' ? 'বন্ধ' : 'Off'}</span>
                        </>
                      )}
                    </button>
                  </div>
                </>
              )}

              {/* Actions: Original Drive View (full books only), Fullscreen & Download Original PDF */}
              <div className="space-y-2">
                {!isPreviewMode && canSwitchToDriveView && (!isEmbedMode || Boolean(pdfManager)) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isEmbedMode && pdfManager) {
                        switchBackToPdfReader();
                      } else {
                        activateManualEmbedFallback();
                      }
                    }}
                    className={`w-full min-h-10 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer border ${
                      isEmbedMode
                        ? isDark
                          ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : isDark
                        ? 'bg-white/[0.07] border-white/15 hover:bg-white/[0.12] text-zinc-100'
                        : 'bg-white border-black/10 hover:bg-zinc-50 text-zinc-800'
                    }`}
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>
                      {isEmbedMode
                        ? language === 'bn'
                          ? 'ফ্লিপবুক রিডারে ফিরুন'
                          : 'Switch to Flipbook Reader'
                        : language === 'bn'
                        ? 'ডাইরেক্ট Drive কোয়ালিটিতে পড়ুন'
                        : 'Original Drive Quality View'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    toggleFullscreen();
                  }}
                  className={`w-full min-h-10 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer ${
                    isDark ? 'bg-white/[0.07] hover:bg-white/[0.12]' : 'bg-black/[0.05] hover:bg-black/[0.08]'
                  }`}
                >
                  {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                  <span>
                    {isFullscreen
                      ? language === 'bn'
                        ? 'ফুলস্ক্রিন বন্ধ করুন'
                        : 'Exit Fullscreen'
                      : language === 'bn'
                      ? 'ফুলস্ক্রিন পড়ুন'
                      : 'Fullscreen'}
                  </span>
                </button>

                {!isPreviewMode && (
                  <button
                    type="button"
                    disabled={downloadingOriginal || loadingPdf}
                    onClick={() => void handleDownloadOriginalPdf()}
                    className={`w-full min-h-10 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 ${
                      isDark
                        ? 'bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200'
                        : 'bg-blue-600 hover:bg-blue-500 text-white'
                    }`}
                  >
                    {downloadingOriginal ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    <span>
                      {language === 'bn' ? 'মূল PDF ডাউনলোড করুন' : 'Download Original PDF'}
                    </span>
                  </button>
                )}
              </div>

              {/* Saved Bookmarks */}
              {!isEmbedMode && (
                <div className="space-y-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.07]">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium opacity-70">
                      {language === 'bn' ? 'সংরক্ষিত বুকমার্ক' : 'Saved Bookmarks'}
                    </span>
                    <span className="text-[11px] tabular-nums opacity-60">{bookmarks.length}</span>
                  </div>
                  {bookmarks.length === 0 ? (
                    <p className="text-[11px] py-1 opacity-60">
                      {language === 'bn'
                        ? 'এখনো কোনো পৃষ্ঠা বুকমার্ক করা হয়নি।'
                        : 'No bookmarks saved yet.'}
                    </p>
                  ) : (
                    <ul className="space-y-1 max-h-36 overflow-y-auto">
                      {bookmarks.map((bm) => (
                        <li key={bm.id} className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => jumpToPage(bm.pageNumber)}
                            className={`flex-1 min-h-9 rounded-lg px-2.5 text-left text-xs font-medium truncate cursor-pointer ${
                              bm.pageNumber === currentPage
                                ? isDark
                                  ? 'bg-violet-500/20 text-violet-200'
                                  : 'bg-indigo-50 text-indigo-700'
                                : btnHover
                            }`}
                          >
                            {bm.label || `${language === 'bn' ? 'পৃষ্ঠা' : 'Page'} ${bm.pageNumber}`}
                          </button>
                          <button
                            type="button"
                            aria-label="Delete bookmark"
                            onClick={() => void handleRemoveBookmark(bm)}
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg opacity-60 hover:opacity-100 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </aside>
          </>
        )}
      </div>

      {/* Minimal Swipe-First Reading Footer (NO page-turn arrow buttons — swipe left/right to turn pages) */}
      {!isEmbedMode && (
        <footer className={`relative z-20 shrink-0 border-t ${chromeBg}`}>
          {/* Reading progress hairline */}
          <div className="h-[2px] w-full bg-transparent">
            <div
              className={`h-full transition-all duration-300 ${isDark ? 'bg-indigo-400/90' : isPaper ? 'bg-amber-700/75' : 'bg-blue-600/85'}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="flex items-center justify-center gap-3 px-4 h-11 pb-[env(safe-area-inset-bottom,0px)]">
            {jumpOpen ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = Number(jumpInput);
                  if (Number.isFinite(parsed) && parsed >= 1) jumpToPage(parsed);
                  else setJumpOpen(false);
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  autoFocus
                  value={jumpInput}
                  onChange={(e) => setJumpInput(e.target.value)}
                  onBlur={() => setJumpOpen(false)}
                  className={`w-16 h-8 rounded-lg px-2 text-center text-xs font-semibold tabular-nums border outline-none ${
                    isDark
                      ? 'bg-[#101115] border-indigo-400/50 text-white'
                      : 'bg-white border-blue-500/60 text-zinc-900'
                  }`}
                />
                <span className="text-xs tabular-nums opacity-60">/ {totalPages}</span>
              </form>
            ) : (
              <button
                type="button"
                disabled={loadingPdf}
                onClick={() => {
                  setJumpInput(String(currentPage));
                  setJumpOpen(true);
                }}
                className={`min-h-8 rounded-lg px-3 text-xs font-medium tabular-nums transition-colors cursor-pointer ${btnHover}`}
              >
                <span>{pageDisplayLabel}</span>
                <span className="opacity-55"> / {totalPages}</span>
                <span className="opacity-45 ml-2 text-[11px]">{progressPct}%</span>
              </button>
            )}

            {zoom !== 1 && (
              <button
                type="button"
                onClick={() => updateZoom(1)}
                className={`inline-flex h-7 items-center rounded-lg px-2 text-[11px] font-medium tabular-nums cursor-pointer ${
                  isDark ? 'bg-white/[0.06] hover:bg-white/[0.1]' : 'bg-black/[0.05] hover:bg-black/[0.08]'
                }`}
              >
                {Math.round(zoom * 100)}%
              </button>
            )}
          </div>
        </footer>
      )}
    </div>
  );
};

function totalPagesSafeHelper(val?: number): number {
  return Math.max(1, Math.floor(Number(val) || 1));
}
