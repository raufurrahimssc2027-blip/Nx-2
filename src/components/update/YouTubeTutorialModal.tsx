import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ExternalLink, X } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { openExternalUpdateUrl } from '../../lib/appUpdateService';

interface YouTubeTutorialModalProps {
  videoId: string;
  watchUrl: string;
  embedUrl: string;
  title?: string;
  onClose: () => void;
}

/**
 * Lightweight inline YouTube tutorial player modal.
 * - Mounted ONLY when the student explicitly opens the tutorial card (zero prefetch).
 * - Unmounts the iframe completely on close so playback stops immediately.
 * - Always offers a "YouTube-এ দেখুন" external fallback if embedding is blocked.
 * - Performs zero Firestore reads.
 */
export const YouTubeTutorialModal: React.FC<YouTubeTutorialModalProps> = ({
  videoId,
  watchUrl,
  embedUrl,
  title = 'কীভাবে আপডেট করবেন?',
  onClose,
}) => {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const [iframeFailed, setIframeFailed] = useState(false);
  const [fallbackError, setFallbackError] = useState<string | null>(null);
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setEntered(true));
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose]);

  const handleOpenExternal = async () => {
    setFallbackError(null);
    const res = await openExternalUpdateUrl(watchUrl || `https://www.youtube.com/watch?v=${videoId}`);
    if (!res.opened) {
      setFallbackError(res.error || 'YouTube লিংক খোলা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
    }
  };

  const modalNode = (
    <div
      id="nexora-update-tutorial-modal"
      data-no-scroll-motion="true"
      className="fixed inset-0 z-[9995] flex items-center justify-center p-4 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-tutorial-modal-title"
    >
      {/* Sibling scrim kept separate from card so Android WebView Skia renders cleanly */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 bg-slate-950/80 backdrop-blur-[4px] transition-opacity duration-200 motion-reduce:transition-none ${
          entered ? 'opacity-100' : 'opacity-0'
        }`}
      />

      <div
        className={`relative z-10 w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden transition-all duration-200 ease-out motion-reduce:transition-none motion-reduce:transform-none ${
          entered ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-2 scale-[0.985]'
        } ${
          isDark
            ? 'bg-[#0C1424] border-[#26354F] text-[#F8FAFC] shadow-black/70'
            : 'bg-white border-[#DCE3F0] text-[#172033] shadow-slate-900/25'
        }`}
      >
        {/* Header */}
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3.5 border-b ${
            isDark ? 'border-[#202E47]' : 'border-[#E6ECF5]'
          }`}
        >
          <div className="min-w-0">
            <h3
              id="update-tutorial-modal-title"
              className="text-sm sm:text-base font-semibold truncate"
            >
              {title}
            </h3>
            <p className={`text-xs ${isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'}`}>
              ভিডিও টিউটোরিয়াল
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`w-10 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
              isDark
                ? 'hover:bg-[#162238] text-[#CBD5E1]'
                : 'hover:bg-[#F1F5F9] text-[#475569]'
            }`}
            aria-label="Close tutorial video"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Video Container (16:9 responsive, never loads until modal opens) */}
        <div className="relative w-full aspect-video bg-black">
          {!iframeFailed ? (
            <iframe
              key={videoId}
              src={embedUrl}
              title={title}
              className="absolute inset-0 w-full h-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              onError={() => setIframeFailed(true)}
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center text-slate-200 gap-3">
              <AlertTriangle className="w-7 h-7 text-amber-400" />
              <p className="text-xs sm:text-sm max-w-xs leading-relaxed">
                এই ভিডিওটি অ্যাপের ভেতরে লোড করা যায়নি। নিচের বাটনে ট্যাপ করে YouTube-এ দেখুন।
              </p>
            </div>
          )}
        </div>

        {/* Footer with always-available YouTube external fallback */}
        <div
          className={`px-4 py-3.5 border-t space-y-2.5 ${
            isDark ? 'border-[#202E47] bg-[#0A111F]' : 'border-[#E6ECF5] bg-[#F8FAFD]'
          }`}
        >
          {fallbackError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{fallbackError}</p>
          )}
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className={`min-h-[42px] px-4 py-2 rounded-xl border text-xs sm:text-sm font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                isDark
                  ? 'border-[#26354F] bg-[#121D33] text-[#E2E8F0] hover:bg-[#192845]'
                  : 'border-[#DCE3F0] bg-white text-[#334155] hover:bg-[#F1F5F9]'
              }`}
            >
              আপডেট স্ক্রিনে ফিরে যান
            </button>
            <button
              type="button"
              onClick={() => void handleOpenExternal()}
              className="min-h-[42px] px-4 py-2 rounded-xl btn-nexora-primary text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
            >
              <span>YouTube-এ দেখুন</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return modalNode;
  }
  return createPortal(modalNode, document.body);
};
