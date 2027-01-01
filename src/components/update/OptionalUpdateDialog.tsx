import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ChevronRight,
  Download,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import {
  DEFAULT_UPDATE_MESSAGE,
  DEFAULT_UPDATE_TITLE,
  isNativeAndroidApk,
  openExternalUpdateUrl,
  validateYouTubeTutorialUrl,
} from '../../lib/appUpdateService';
import type { PublicAppUpdatePayload } from '../../types/appUpdate';
import { YouTubeTutorialModal } from './YouTubeTutorialModal';

interface OptionalUpdateDialogProps {
  installedVersionName: string;
  installedVersionCode: number;
  update: PublicAppUpdatePayload;
  onDismissLater: () => void;
  isPreview?: boolean;
}

export const OptionalUpdateDialog: React.FC<OptionalUpdateDialogProps> = ({
  installedVersionName,
  installedVersionCode,
  update,
  onDismissLater,
  isPreview = false,
}) => {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const [isOpeningLink, setIsOpeningLink] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [entered, setEntered] = useState(false);

  const onDismissLaterRef = useRef(onDismissLater);
  onDismissLaterRef.current = onDismissLater;
  const tutorialOpenRef = useRef(tutorialOpen);
  tutorialOpenRef.current = tutorialOpen;

  const tutorialCheck = useMemo(
    () => validateYouTubeTutorialUrl(update?.tutorialVideoUrl || update?.tutorialYoutubeUrl || ''),
    [update?.tutorialVideoUrl, update?.tutorialYoutubeUrl]
  );
  const hasValidTutorial = !tutorialCheck.isEmpty && tutorialCheck.valid && Boolean(tutorialCheck.videoId);

  useEffect(() => {
    if (!isPreview && !isNativeAndroidApk()) return;
    const raf = window.requestAnimationFrame(() => setEntered(true));
    const html = document.documentElement;
    const body = document.body;
    const originalBodyOverflow = body.style.overflow;
    const originalHtmlOverflow = html.style.overflow;

    html.classList.add('nexora-modal-open');
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const preventBackgroundTouch = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('[data-update-modal-scroll="true"]')) {
        return;
      }
      if (e.cancelable) {
        e.preventDefault();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !tutorialOpenRef.current) {
        onDismissLaterRef.current();
      }
    };

    window.addEventListener('touchmove', preventBackgroundTouch, { passive: false });
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.cancelAnimationFrame(raf);
      html.style.overflow = originalHtmlOverflow;
      body.style.overflow = originalBodyOverflow;
      html.classList.remove('nexora-modal-open');
      window.removeEventListener('touchmove', preventBackgroundTouch);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isPreview]);

  const apkUrl = (update?.apkUrl || update?.apkDriveUrl || '').trim();
  const latestVersionName = update?.latestVersionName || update?.versionName || '1.0.0';
  const heading = (update?.updateTitle || '').trim() || DEFAULT_UPDATE_TITLE;
  const message = (update?.updateDescription || '').trim() || DEFAULT_UPDATE_MESSAGE;
  const changelog = (update?.changelog || '').trim();

  const handleDownloadClick = async () => {
    if (!apkUrl || isOpeningLink) return;
    setLinkError(null);
    setIsOpeningLink(true);
    try {
      const result = await openExternalUpdateUrl(apkUrl);
      if (!result.opened) {
        setLinkError(
          result.error ||
            'ডাউনলোড লিংক ওপেন করা যায়নি। অনুগ্রহ করে ইন্টারনেট সংযোগ ও ব্রাউজার চেক করে আবার চেষ্টা করুন।'
        );
      }
    } catch (err: any) {
      setLinkError(
        err?.message || 'ডাউনলোড লিংক ওপেন করা যায়নি। অনুগ্রহ করে পুনরায় চেষ্টা করুন।'
      );
    } finally {
      setIsOpeningLink(false);
    }
  };

  const modalNode = (
    <>
      <div
        id="nexora-manual-optional-dialog"
        data-no-scroll-motion="true"
        className="fixed inset-0 z-[9900] flex items-center justify-center p-4 overflow-hidden overscroll-none"
        role="dialog"
        aria-modal="true"
        aria-labelledby="optional-update-title"
      >
        {/* Separate sibling scrim so Android WebView Skia renders the card reliably */}
        <div
          aria-hidden="true"
          onClick={onDismissLater}
          className={`fixed inset-0 bg-slate-950/60 backdrop-blur-[5px] transition-opacity duration-200 motion-reduce:transition-none ${
            entered ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {/* Minimal, subtle glass-style update popup card */}
        <div
          className={`relative z-10 w-full max-w-[400px] max-h-[88dvh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden transition-all duration-200 ease-out motion-reduce:transition-none motion-reduce:transform-none ${
            entered ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-2.5 scale-[0.98]'
          } ${
            isDark
              ? 'bg-[#0C1424]/96 border-[#2A3B59] text-[#F8FAFC] shadow-black/60'
              : 'bg-white/96 border-[#D8E1F0] text-[#172033] shadow-slate-900/18'
          }`}
        >
          {/* Delicate blue/lavender ambient top wash (restrained, no heavy gradients) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-28"
            style={{
              background: isDark
                ? 'radial-gradient(ellipse at 50% 0%, rgba(99, 102, 241, 0.16) 0%, rgba(59, 130, 246, 0.08) 45%, rgba(12, 20, 36, 0) 80%)'
                : 'radial-gradient(ellipse at 50% 0%, rgba(99, 102, 241, 0.10) 0%, rgba(59, 130, 246, 0.06) 45%, rgba(255, 255, 255, 0) 80%)',
            }}
          />

          <div
            data-update-modal-scroll="true"
            className="relative z-10 overflow-y-auto overscroll-contain p-5 sm:p-6 space-y-5"
          >
            {/* Top row: subtle label + close button */}
            <div className="flex items-start justify-between gap-3">
              <div className="w-11 h-11 rounded-xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/25 text-[var(--brand-text-emphasis)] flex items-center justify-center shrink-0">
                <Download className="w-5 h-5" />
              </div>

              <button
                type="button"
                onClick={onDismissLater}
                className={`w-9 h-9 -mr-1 -mt-1 rounded-xl flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                  isDark
                    ? 'hover:bg-[#17233A] text-[#94A3B8] hover:text-[#E2E8F0]'
                    : 'hover:bg-[#F1F5F9] text-[#64748B] hover:text-[#1E293B]'
                }`}
                aria-label="Close update dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Heading, message & quiet version metadata */}
            <div className="space-y-2">
              <div className="space-y-1.5">
                <h2
                  id="optional-update-title"
                  className="text-xl font-semibold leading-snug tracking-tight text-[var(--text-heading)]"
                  style={{ textWrap: 'balance' }}
                >
                  {heading}
                </h2>
                <div
                  className={`flex flex-wrap items-center gap-2 text-xs tabular-nums ${
                    isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'
                  }`}
                >
                  <span className="font-mono font-medium text-[var(--brand-text-emphasis)]">
                    v{latestVersionName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">
                    বর্তমান v{installedVersionName}
                  </span>
                  {isPreview && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Preview</span>
                    </>
                  )}
                </div>
              </div>

              <p
                className={`text-sm leading-relaxed ${
                  isDark ? 'text-[#CBD5E1]' : 'text-[#334155]'
                }`}
              >
                {message}
              </p>
            </div>

            {/* Optional changelog (clean hairline separator, no nested heavy card) */}
            {changelog && (
              <div
                className={`pt-3.5 border-t space-y-1.5 ${
                  isDark ? 'border-[#202E47]' : 'border-[#E6ECF5]'
                }`}
              >
                <p
                  className={`text-xs font-medium ${
                    isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'
                  }`}
                >
                  নতুন কী থাকছে
                </p>
                <p
                  className={`text-xs leading-relaxed whitespace-pre-line ${
                    isDark ? 'text-[#CBD5E1]' : 'text-[#334155]'
                  }`}
                >
                  {changelog}
                </p>
              </div>
            )}

            {/* Clickable YouTube Tutorial Card (hidden when no valid YouTube URL is set) */}
            {hasValidTutorial && (
              <button
                type="button"
                onClick={() => setTutorialOpen(true)}
                className={`group w-full min-h-[58px] px-3.5 py-3 rounded-xl border flex items-center justify-between gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  isDark
                    ? 'bg-[#121C30] border-[#26354F] hover:bg-[#17243D] hover:border-indigo-400/45'
                    : 'bg-[#F5F7FC] border-[#DCE4F2] hover:bg-[#EDF1FA] hover:border-indigo-400/45'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 motion-reduce:transform-none ${
                      isDark
                        ? 'bg-indigo-500/20 text-indigo-300'
                        : 'bg-indigo-600/10 text-indigo-600'
                    }`}
                  >
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold leading-tight text-[var(--text-heading)] truncate">
                      কীভাবে আপডেট করবেন?
                    </p>
                    <p
                      className={`text-xs mt-0.5 leading-tight truncate ${
                        isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'
                      }`}
                    >
                      ভিডিও টিউটোরিয়াল দেখুন
                    </p>
                  </div>
                </div>
                <ChevronRight
                  className={`w-4 h-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transform-none ${
                    isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'
                  }`}
                />
              </button>
            )}

            {/* External Link Error */}
            {linkError && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                  isDark
                    ? 'bg-rose-500/10 border-rose-500/25 text-rose-300'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{linkError}</span>
              </div>
            )}

            {/* Action Buttons */}
            <div className="space-y-2.5 pt-1">
              {apkUrl ? (
                <button
                  type="button"
                  onClick={() => void handleDownloadClick()}
                  disabled={isOpeningLink}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl btn-nexora-primary text-sm font-semibold flex items-center justify-center gap-2 transition-all active:scale-[0.985] cursor-pointer disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#0C1424]"
                >
                  {isOpeningLink ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>{linkError ? 'আবার চেষ্টা করুন' : 'আপডেট ডাউনলোড করুন'}</span>
                </button>
              ) : (
                <div
                  className={`p-3 rounded-xl border text-center text-xs font-medium ${
                    isDark
                      ? 'bg-amber-500/10 border-amber-500/25 text-amber-300'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  ডাউনলোড লিংক এখনো যুক্ত করা হয়নি।
                </div>
              )}

              <button
                type="button"
                onClick={onDismissLater}
                className={`w-full min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                  isDark
                    ? 'text-[#CBD5E1] hover:bg-[#17233A]'
                    : 'text-[#475569] hover:bg-[#F1F5F9]'
                }`}
              >
                পরে করব
              </button>
            </div>

            {isPreview && (
              <p className="text-center text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
                Build #{installedVersionCode} → #{update.latestVersionCode}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Inline YouTube tutorial player (never loads until clicked) */}
      {tutorialOpen && hasValidTutorial && tutorialCheck.videoId && (
        <YouTubeTutorialModal
          videoId={tutorialCheck.videoId}
          watchUrl={tutorialCheck.watchUrl}
          embedUrl={tutorialCheck.embedUrl}
          title="কীভাবে আপডেট করবেন?"
          onClose={() => setTutorialOpen(false)}
        />
      )}
    </>
  );

  if (!isPreview && !isNativeAndroidApk()) {
    return null;
  }

  if (typeof document === 'undefined') {
    return modalNode;
  }
  return createPortal(modalNode, document.body);
};
