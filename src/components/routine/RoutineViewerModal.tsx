import React, { useState, useEffect, useRef, useCallback } from 'react';
import { CourseRoutine } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { downloadRoutineFile } from '../../lib/routineUtils';
import { formatGoogleDriveImageUrl, getGoogleDriveOriginalUrl } from '../../lib/mediaUtils';
import { pushBackHandler } from '../../lib/backHandler';
import { openSafeExternalUrl, sanitizeExternalUrl } from '../../lib/urlSafety';
import {
  X,
  Download,
  ExternalLink,
  Calendar,
  FileText,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
  RotateCcw,
  ArrowLeft,
} from 'lucide-react';

interface RoutineViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  routine: CourseRoutine | null | undefined;
  courseTitle?: string;
}

export const RoutineViewerModal: React.FC<RoutineViewerModalProps> = ({
  isOpen,
  onClose,
  routine,
  courseTitle,
}) => {
  const { language } = useLanguage();
  const { setHideBottomNavigation } = useApp();
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [currentImageIndex, setCurrentImageIndex] = useState<number>(0);
  const [isPdfLoading, setIsPdfLoading] = useState<boolean>(true);
  const [imageError, setImageError] = useState<boolean>(false);
  const pushedHistoryRef = useRef<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      setHideBottomNavigation(true);
    } else {
      setHideBottomNavigation(false);
    }
    return () => {
      setHideBottomNavigation(false);
    };
  }, [isOpen, setHideBottomNavigation]);

  // Fullscreen toggle actions
  const enterFullscreen = useCallback(() => {
    setIsFullscreen(true);
    setZoomLevel(1);
    try {
      window.history.pushState({ routineFullscreen: true }, '');
      pushedHistoryRef.current = true;
    } catch (e) {
      console.warn('[RoutineModal] History pushState notice:', e);
    }
  }, []);

  const exitFullscreen = useCallback(() => {
    setIsFullscreen(false);
    setZoomLevel(1);
    if (pushedHistoryRef.current) {
      pushedHistoryRef.current = false;
      try {
        window.history.back();
      } catch (e) {
        console.warn('[RoutineModal] History back notice:', e);
      }
    }
  }, []);

  // Listen for browser / webview back navigation (popstate)
  useEffect(() => {
    if (!isFullscreen) return;

    const handlePopState = () => {
      pushedHistoryRef.current = false;
      setIsFullscreen(false);
      setZoomLevel(1);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [isFullscreen]);

  // Intercept hardware/system Android back button via pushBackHandler
  useEffect(() => {
    if (!isOpen) return;

    const unregister = pushBackHandler(() => {
      // 1. If currently in full-screen mode, exit full-screen mode first
      if (isFullscreen) {
        exitFullscreen();
        return true; // handled!
      }
      // 2. If in normal modal view, close the routine modal
      onClose();
      return true; // handled!
    });

    return unregister;
  }, [isOpen, isFullscreen, exitFullscreen, onClose]);

  // Handle keyboard Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isFullscreen) {
          exitFullscreen();
        } else {
          onClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isFullscreen, exitFullscreen, onClose]);

  if (!isOpen || !routine || !routine.fileUrl) return null;

  const isPdf = routine.fileType === 'pdf' || routine.fileUrl.includes('/preview') || routine.fileUrl.endsWith('.pdf');

  // Extract all routine images (Google Drive thumbnail URLs or direct image URLs)
  let rawImages: string[] = [];
  if (Array.isArray(routine.images) && routine.images.length > 0) {
    rawImages = routine.images;
  } else if (routine.fileUrl) {
    rawImages = routine.fileUrl.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  }

  const imageList = rawImages.map((url) => formatGoogleDriveImageUrl(url, 1600));
  const activeImageUrl = imageList[currentImageIndex] || imageList[0] || formatGoogleDriveImageUrl(routine.fileUrl, 1600);

  // Google Drive Original Fallback URL
  const driveFallbackUrl =
    routine.originalDriveUrl ||
    (routine.driveLink ? getGoogleDriveOriginalUrl(routine.driveLink) : '') ||
    (routine.fileUrl ? getGoogleDriveOriginalUrl(routine.fileUrl) : '');

  const handleZoomIn = () => {
    setZoomLevel((prev) => Math.min(prev + 0.25, 3.0));
  };

  const handleZoomOut = () => {
    setZoomLevel((prev) => Math.max(prev - 0.25, 0.75));
  };

  const handleResetZoom = () => {
    setZoomLevel(1);
  };

  const handlePrevImage = () => {
    setCurrentImageIndex((prev) => (prev > 0 ? prev - 1 : imageList.length - 1));
    setZoomLevel(1);
    setImageError(false);
  };

  const handleNextImage = () => {
    setCurrentImageIndex((prev) => (prev < imageList.length - 1 ? prev + 1 : 0));
    setZoomLevel(1);
    setImageError(false);
  };

  const handleDownload = () => {
    if (isPdf) {
      downloadRoutineFile(routine, `${(courseTitle || 'course').replace(/\s+/g, '_')}_routine.pdf`);
    } else {
      const safeImageUrl = sanitizeExternalUrl(activeImageUrl, { allowDataDocumentOrImage: true });
      if (!safeImageUrl) return;
      const a = document.createElement('a');
      a.href = safeImageUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.download = `${(courseTitle || 'course').replace(/\s+/g, '_')}_routine_img${currentImageIndex + 1}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  };

  const handleOpenInDrive = () => {
    const targetUrl = driveFallbackUrl || routine.fileUrl;
    if (targetUrl) {
      openSafeExternalUrl(targetUrl);
    }
  };

  // =========================================================================
  // 1. FULL-SCREEN ROUTINE VIEW
  // =========================================================================
  if (isFullscreen) {
    return (
      <div
        id="routine-viewer-fullscreen"
        className="fixed inset-0 z-[9999] bg-[var(--bg-main)] flex flex-col w-screen h-screen overflow-hidden select-none animate-in fade-in duration-200"
        style={{
          paddingTop: 'env(safe-area-inset-top, 0px)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          paddingLeft: 'env(safe-area-inset-left, 0px)',
          paddingRight: 'env(safe-area-inset-right, 0px)',
        }}
      >
        {/* Fullscreen Sticky Header */}
        <div className="px-3 py-2.5 sm:px-4 sm:py-3 bg-[var(--surface-secondary)] border-b border-[var(--border-color)] flex items-center justify-between gap-2 z-20 shrink-0 shadow-xs">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              id="btn-routine-fullscreen-back"
              type="button"
              onClick={exitFullscreen}
              className="p-1.5 sm:p-2 -ml-1 text-[var(--text-primary)] hover:bg-[var(--surface-primary)] active:scale-95 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 shrink-0"
              title={language === 'bn' ? 'ফিরে যান (Back)' : 'Back'}
            >
              <ArrowLeft className="w-5 h-5 text-[var(--brand-primary)]" />
              <span className="text-xs font-bold text-[var(--text-primary)] hidden xs:inline">
                {language === 'bn' ? 'ফিরে যান' : 'Back'}
              </span>
            </button>

            <div className="min-w-0">
              <h3 className="nx-card-title text-[var(--text-heading)] truncate flex items-center gap-1.5">
                <span>{language === 'bn' ? 'কোর্স রুটিন' : 'Course Routine'}</span>
                <span className="px-1.5 py-0.5 rounded-md bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-mono font-semibold">
                  Full Screen
                </span>
              </h3>
              {courseTitle && (
                <p className="text-[11px] text-[var(--text-secondary)] truncate font-medium opacity-80">
                  {courseTitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {imageList.length > 1 && !isPdf && (
              <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-bold text-[var(--brand-primary)]">
                <button
                  type="button"
                  onClick={handlePrevImage}
                  className="p-0.5 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  title="Previous image"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span>{currentImageIndex + 1}/{imageList.length}</span>
                <button
                  type="button"
                  onClick={handleNextImage}
                  className="p-0.5 hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  title="Next image"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              id="btn-routine-fullscreen-download"
              type="button"
              onClick={handleDownload}
              className="p-2 text-[var(--text-secondary)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-primary)] rounded-xl transition-all cursor-pointer border border-[var(--border-color)]"
              title={language === 'bn' ? 'ডাউনলোড করুন' : 'Download'}
            >
              <Download className="w-4 h-4" />
            </button>

            {driveFallbackUrl && (
              <button
                id="btn-routine-fullscreen-drive"
                type="button"
                onClick={handleOpenInDrive}
                className="p-2 text-[var(--text-secondary)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-primary)] rounded-xl transition-all cursor-pointer border border-[var(--border-color)] hidden sm:flex"
                title={language === 'bn' ? 'ড্রাইভে খুলুন' : 'Open in Drive'}
              >
                <ExternalLink className="w-4 h-4" />
              </button>
            )}

            <button
              id="btn-routine-fullscreen-exit"
              type="button"
              onClick={exitFullscreen}
              className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-[var(--brand-soft)] hover:bg-[var(--brand-primary)]/20 text-[var(--brand-primary)] text-xs font-bold active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
              title={language === 'bn' ? 'ছোট করুন (Exit Full Screen)' : 'Exit Full Screen'}
            >
              <Minimize2 className="w-4 h-4" />
              <span className="hidden sm:inline">{language === 'bn' ? 'ছোট করুন' : 'Exit'}</span>
            </button>
          </div>
        </div>

        {/* Fullscreen Body Content */}
        <div className="flex-1 w-full h-full min-h-0 overflow-auto bg-black/95 relative flex flex-col items-center justify-start sm:justify-center p-1 sm:p-2 touch-pan-x touch-pan-y">
          {isPdf ? (
            <div className="w-full h-full flex flex-col min-h-0 relative">
              {isPdfLoading && (
                <div className="absolute inset-0 flex items-center justify-center bg-[var(--surface-primary)]/80 z-10">
                  <div className="flex flex-col items-center gap-2">
                    <div className="w-7 h-7 border-2 border-[var(--brand-primary)] border-t-transparent rounded-full animate-spin" />
                    <span className="text-xs text-[var(--text-secondary)] font-medium">রুটিন লোড হচ্ছে...</span>
                  </div>
                </div>
              )}
              <iframe
                src={`${routine.fileUrl}#toolbar=0`}
                title="Course Routine Fullscreen PDF"
                className="w-full h-full flex-1 border-0"
                onLoad={() => setIsPdfLoading(false)}
              />
            </div>
          ) : (
            <div className="w-full h-full flex items-center justify-center overflow-auto p-1">
              <img
                src={activeImageUrl}
                alt="Course Routine Fullscreen"
                className="max-w-full max-h-full object-contain transition-transform duration-150 rounded-lg cursor-grab active:cursor-grabbing"
                style={{
                  transform: `scale(${zoomLevel})`,
                  transformOrigin: 'center center',
                }}
                onError={() => setImageError(true)}
              />
            </div>
          )}

          {/* Floating Zoom & Controls Bar (for image) */}
          {!isPdf && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3 py-1.5 rounded-2xl bg-black/85 backdrop-blur-md border border-white/20 text-white shadow-2xl">
              <button
                type="button"
                onClick={handleZoomOut}
                className="p-1.5 rounded-xl hover:bg-white/20 active:scale-95 transition-all text-white/90 hover:text-white cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-[11px] font-bold font-mono px-1 min-w-[42px] text-center text-emerald-400">
                {Math.round(zoomLevel * 100)}%
              </span>
              <button
                type="button"
                onClick={handleZoomIn}
                className="p-1.5 rounded-xl hover:bg-white/20 active:scale-95 transition-all text-white/90 hover:text-white cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <div className="w-px h-4 bg-white/20 mx-0.5" />
              <button
                type="button"
                onClick={handleResetZoom}
                className="p-1.5 rounded-xl hover:bg-white/20 active:scale-95 transition-all text-white/90 hover:text-white cursor-pointer text-[11px] font-bold"
                title="Reset Zoom (1:1)"
              >
                1:1
              </button>
              {imageList.length > 1 && (
                <>
                  <div className="w-px h-4 bg-white/20 mx-0.5" />
                  <button
                    type="button"
                    onClick={handlePrevImage}
                    className="p-1.5 rounded-xl hover:bg-white/20 active:scale-95 transition-all text-white/90 hover:text-white cursor-pointer"
                    title="Previous"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-[11px] font-mono font-bold text-white/80">
                    {currentImageIndex + 1}/{imageList.length}
                  </span>
                  <button
                    type="button"
                    onClick={handleNextImage}
                    className="p-1.5 rounded-xl hover:bg-white/20 active:scale-95 transition-all text-white/90 hover:text-white cursor-pointer"
                    title="Next"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. NORMAL MODAL ROUTINE VIEW
  // =========================================================================
  return (
    <div
      id="routine-viewer-overlay"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm overflow-hidden overscroll-none"
      onClick={onClose}
    >
      <div
        id="routine-viewer-card"
        className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl w-full max-w-3xl max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-[var(--border-color)] flex items-center justify-between gap-3 bg-[var(--surface-secondary)]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-primary)] shrink-0">
              {isPdf ? <FileText className="w-5 h-5 text-red-500" /> : <Calendar className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h3 className="nx-h3 text-[var(--text-heading)] truncate">
                {language === 'bn' ? 'কোর্স রুটিন' : 'Course Routine'}
              </h3>
              {courseTitle && (
                <p className="text-[11px] sm:text-xs text-[var(--text-secondary)] truncate font-medium mt-0.5 opacity-70">
                  {courseTitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              id="btn-routine-header-fullscreen"
              type="button"
              onClick={enterFullscreen}
              className="p-2 text-[var(--text-secondary)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-primary)] rounded-xl transition-all cursor-pointer border border-[var(--border-color)]"
              title={language === 'bn' ? 'ফুল স্ক্রিন (Full Screen)' : 'Full Screen'}
            >
              <Maximize2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="p-2 text-[var(--text-secondary)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-primary)] rounded-xl transition-all cursor-pointer border border-[var(--border-color)]"
              title="ডাউনলোড করুন"
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-primary)] rounded-xl transition-all cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-auto p-4 sm:p-5 flex flex-col items-center justify-center min-h-[300px] bg-[var(--bg-main)]/50">
          {isPdf ? (
            <div className="w-full space-y-3 flex flex-col items-center">
              {/* Embedded PDF Viewer */}
              <div className="w-full relative h-[450px] sm:h-[520px] rounded-2xl overflow-hidden border border-[var(--border-color)] bg-[var(--surface-primary)] shadow-sm">
                {isPdfLoading && (
                  <div className="absolute inset-0 flex items-center justify-center bg-[var(--surface-primary)]/80 z-10">
                    <div className="flex flex-col items-center gap-2">
                      <div className="w-6 h-6 border-2 border-[var(--brand-primary)] border-t-transparent rounded-full animate-spin" />
                      <span className="text-xs text-[var(--text-secondary)] font-medium">রুটিন লোড হচ্ছে...</span>
                    </div>
                  </div>
                )}
                <iframe
                  src={`${routine.fileUrl}#toolbar=0`}
                  title="Course Routine PDF Viewer"
                  className="w-full h-full border-0"
                  onLoad={() => setIsPdfLoading(false)}
                />
              </div>

              {/* PDF Actions under viewer */}
              <div className="flex items-center justify-center gap-2 pt-0.5">
                <button
                  id="btn-routine-pdf-fullscreen"
                  type="button"
                  onClick={enterFullscreen}
                  className="px-3.5 py-1.5 rounded-xl bg-[var(--brand-soft)] hover:bg-[var(--brand-primary)]/20 text-[var(--brand-primary)] border border-[var(--brand-primary)]/30 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'ফুল স্ক্রিন (Full Screen)' : 'Full Screen'}</span>
                </button>
                {driveFallbackUrl && (
                  <button
                    type="button"
                    onClick={handleOpenInDrive}
                    className="px-3 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--brand-primary)] text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{language === 'bn' ? 'ড্রাইভে দেখুন' : 'Open in Drive'}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="w-full flex flex-col items-center justify-center space-y-4">
              {/* Image Load Error Fallback */}
              {imageError ? (
                <div className="w-full p-8 rounded-2xl bg-amber-500/5 border border-amber-500/20 text-center space-y-4">
                  <div className="inline-flex p-3 rounded-full bg-amber-500/10 text-amber-600">
                    <AlertTriangle className="w-8 h-8" />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-[var(--text-heading)]">
                      ছবিটি লোড করা সম্ভব হয়নি
                    </h4>
                    <p className="text-xs text-[var(--text-secondary)] max-w-xs mx-auto leading-relaxed">
                      ইন্টারনেট সংযোগ চেক করুন অথবা লিঙ্ক ওপেন করে দেখুন।
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleOpenInDrive}
                    className="px-5 py-2.5 rounded-xl btn-nexora-primary text-xs font-semibold inline-flex items-center gap-2 shadow-sm cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>ওপেন রুটিন (Open Routine)</span>
                  </button>
                </div>
              ) : (
                <>
                  {/* Pagination if multiple images exist */}
                  {imageList.length > 1 && (
                    <div className="flex items-center gap-1.5 p-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
                      <button
                        type="button"
                        onClick={handlePrevImage}
                        className="p-1.5 rounded-lg bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="text-[11px] font-bold text-[var(--brand-primary)] px-2 font-mono">
                        {currentImageIndex + 1} / {imageList.length}
                      </span>
                      <button
                        type="button"
                        onClick={handleNextImage}
                        className="p-1.5 rounded-lg bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {/* Responsive Zoomable Image */}
                  <div className="w-full overflow-auto max-h-[60vh] flex items-center justify-center p-1 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-inner">
                    <img
                      src={activeImageUrl}
                      alt="Course Routine"
                      className="max-w-full h-auto object-contain transition-transform duration-200 rounded-xl cursor-zoom-in"
                      style={{ transform: `scale(${zoomLevel})`, transformOrigin: 'top center' }}
                      onError={() => setImageError(true)}
                    />
                  </div>

                  {/* Image Controls below routine preview */}
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
                    <button
                      type="button"
                      onClick={handleZoomOut}
                      className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
                      title="ছোট করুন (Zoom Out)"
                    >
                      <ZoomOut className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleZoomIn}
                      className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
                      title="বড় করুন (Zoom In)"
                    >
                      <ZoomIn className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleResetZoom}
                      className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
                      title="রিসেট করুন (Reset Zoom)"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                    <div className="w-px h-4 bg-[var(--border-color)] mx-0.5" />
                    <button
                      id="btn-routine-image-fullscreen"
                      type="button"
                      onClick={enterFullscreen}
                      className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
                      title={language === 'bn' ? 'ফুল স্ক্রিন (Full Screen)' : 'Full Screen'}
                    >
                      <Maximize2 className="w-4 h-4" />
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer under the routine section */}
        <div className="p-4 border-t border-[var(--border-color)] flex items-center justify-between bg-[var(--surface-secondary)]">
          <div className="text-[11px] text-[var(--text-muted)] font-medium">
            {routine.uploadedAt && (
              <span>আপডেট: {new Date(routine.uploadedAt).toLocaleDateString('bn-BD')}</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              id="btn-routine-fullscreen"
              type="button"
              onClick={enterFullscreen}
              className="px-3.5 sm:px-4 py-2 rounded-xl bg-[var(--brand-soft)] hover:bg-[var(--brand-primary)]/20 text-[var(--brand-primary)] border border-[var(--brand-primary)]/30 text-xs font-bold flex items-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>{language === 'bn' ? 'ফুল ওপেন / ফুল স্ক্রিন' : 'Full Open / Full Screen'}</span>
            </button>
            <button
              id="btn-routine-close"
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-xl btn-nexora-primary text-xs font-bold shadow-md active:scale-95 transition-all cursor-pointer"
            >
              {language === 'bn' ? 'বন্ধ করুন' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
