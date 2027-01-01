import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ChevronRight,
  Download,
  Play,
  RefreshCw,
  Wrench,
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

interface MandatoryUpdateScreenProps {
  mode: 'mandatory' | 'maintenance';
  installedVersionName: string;
  installedVersionCode: number;
  update: PublicAppUpdatePayload;
  onRecheck?: () => Promise<void> | void;
  isRechecking?: boolean;
  isPreview?: boolean;
  onExitPreview?: () => void;
}

export const MandatoryUpdateScreen: React.FC<MandatoryUpdateScreenProps> = ({
  mode,
  installedVersionName,
  installedVersionCode,
  update,
  onRecheck,
  isRechecking = false,
  isPreview = false,
  onExitPreview,
}) => {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const [isOpeningLink, setIsOpeningLink] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [entered, setEntered] = useState(false);

  const tutorialCheck = useMemo(
    () => validateYouTubeTutorialUrl(update?.tutorialVideoUrl || update?.tutorialYoutubeUrl || ''),
    [update?.tutorialVideoUrl, update?.tutorialYoutubeUrl]
  );
  const hasValidTutorial =
    mode !== 'maintenance' &&
    !tutorialCheck.isEmpty &&
    tutorialCheck.valid &&
    Boolean(tutorialCheck.videoId);

  // Strict scroll lock blocking main app interaction until installed version meets requirement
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
      if (target && target.closest('[data-mandatory-update-scroll="true"]')) {
        return;
      }
      if (e.cancelable) {
        e.preventDefault();
      }
    };

    window.addEventListener('touchmove', preventBackgroundTouch, { passive: false });

    return () => {
      window.cancelAnimationFrame(raf);
      html.style.overflow = originalHtmlOverflow;
      body.style.overflow = originalBodyOverflow;
      html.classList.remove('nexora-modal-open');
      window.removeEventListener('touchmove', preventBackgroundTouch);
    };
  }, []);

  const apkUrl = (update?.apkUrl || update?.apkDriveUrl || '').trim();
  const latestVersionName = update?.latestVersionName || update?.versionName || '1.0.0';
  const heading =
    mode === 'maintenance'
      ? 'অ্যাপ রক্ষণাবেক্ষণ চলছে'
      : (update?.updateTitle || '').trim() || DEFAULT_UPDATE_TITLE;
  const message =
    mode === 'maintenance'
      ? update.maintenanceMessage ||
        'সার্ভার ও অ্যাপ উন্নয়নের কাজ চলছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।'
      : (update?.updateDescription || '').trim() || DEFAULT_UPDATE_MESSAGE;
  const changelog = (update?.changelog || '').trim();

  const handleDownloadClick = async () => {
    if (!apkUrl || isOpeningLink) return;
    setLinkError(null);
    setIsOpeningLink(true);
    try {
      const res = await openExternalUpdateUrl(apkUrl);
      if (!res.opened) {
        setLinkError(
          res.error || 'ডাউনলোড লিংক ওপেন করা যায়নি। অনুগ্রহ করে ব্রাউজার যাচাই করে আবার চেষ্টা করুন।'
        );
      }
    } catch (err: any) {
      setLinkError(err?.message || 'ডাউনলোড লিংক ওপেন করা যায়নি।');
    } finally {
      setIsOpeningLink(false);
    }
  };

  const screenNode = (
    <>
      <div
        id="nexora-manual-update-screen"
        data-no-scroll-motion="true"
        data-mandatory-update-scroll="true"
        role="dialog"
        aria-modal="true"
        aria-labelledby="force-update-title"
        className={`fixed inset-0 z-[9950] w-full h-[100dvh] overflow-y-auto overscroll-contain flex flex-col items-center px-4 py-6 ${
          isDark ? 'bg-[#060C18] text-[#F8FAFC]' : 'bg-[#F4F6FB] text-[#172033]'
        }`}
      >
        {/* Subtle blue/violet background tint */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0"
          style={{
            background: isDark
              ? 'radial-gradient(ellipse at 50% 12%, rgba(99, 102, 241, 0.14) 0%, rgba(59, 130, 246, 0.06) 42%, rgba(6, 12, 24, 0) 75%)'
              : 'radial-gradient(ellipse at 50% 12%, rgba(99, 102, 241, 0.09) 0%, rgba(59, 130, 246, 0.05) 42%, rgba(244, 246, 251, 0) 75%)',
          }}
        />

        {/* Preview Exit ONLY shown in Admin Preview mode */}
        {isPreview && (
          <div className="relative z-20 w-full max-w-[400px] mb-3 flex items-center justify-between rounded-xl px-3.5 py-2 bg-indigo-500/10 border border-indigo-500/25">
            <span className="text-xs font-medium text-indigo-600 dark:text-indigo-300">
              Admin Preview ({mode === 'maintenance' ? 'Maintenance' : 'Force Update'})
            </span>
            {onExitPreview && (
              <button
                type="button"
                onClick={onExitPreview}
                className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>বন্ধ করুন</span>
              </button>
            )}
          </div>
        )}

        {/* Main Blocking Update Card (NO close button, NO "পরে করব") */}
        <main className="relative z-10 w-full max-w-[400px] my-auto">
          <div
            className={`relative rounded-2xl border shadow-2xl overflow-hidden transition-all duration-200 ease-out motion-reduce:transition-none motion-reduce:transform-none ${
              entered ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-2.5 scale-[0.985]'
            } ${
              isDark
                ? 'bg-[#0C1424]/96 border-[#2A3B59] shadow-black/60'
                : 'bg-white/96 border-[#D8E1F0] shadow-slate-900/14'
            }`}
          >
            {/* Delicate top wash */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-28"
              style={{
                background: isDark
                  ? 'radial-gradient(ellipse at 50% 0%, rgba(99, 102, 241, 0.16) 0%, rgba(59, 130, 246, 0.08) 45%, rgba(12, 20, 36, 0) 80%)'
                  : 'radial-gradient(ellipse at 50% 0%, rgba(99, 102, 241, 0.10) 0%, rgba(59, 130, 246, 0.06) 45%, rgba(255, 255, 255, 0) 80%)',
              }}
            />

            <div className="relative z-10 p-5 sm:p-6 space-y-5">
              {/* Icon */}
              <div
                className={`w-12 h-12 rounded-xl flex items-center justify-center border ${
                  mode === 'maintenance'
                    ? 'bg-amber-500/12 border-amber-500/25 text-amber-600 dark:text-amber-300'
                    : 'bg-[var(--brand-soft)] border-[var(--brand-primary)]/25 text-[var(--brand-text-emphasis)]'
                }`}
              >
                {mode === 'maintenance' ? (
                  <Wrench className="w-5 h-5" />
                ) : (
                  <Download className="w-5 h-5" />
                )}
              </div>

              {/* Heading, version metadata & message */}
              <div className="space-y-2">
                <div className="space-y-1.5">
                  <h1
                    id="force-update-title"
                    className="text-xl font-semibold leading-snug tracking-tight text-[var(--text-heading)]"
                    style={{ textWrap: 'balance' }}
                  >
                    {heading}
                  </h1>
                  {mode === 'mandatory' && (
                    <div
                      className={`flex flex-wrap items-center gap-2 text-xs tabular-nums ${
                        isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'
                      }`}
                    >
                      <span className="font-mono font-medium text-[var(--brand-text-emphasis)]">
                        v{latestVersionName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">বর্তমান v{installedVersionName}</span>
                    </div>
                  )}
                </div>

                <p
                  className={`text-sm leading-relaxed ${
                    isDark ? 'text-[#CBD5E1]' : 'text-[#334155]'
                  }`}
                >
                  {message}
                </p>
              </div>

              {/* Optional Changelog */}
              {mode === 'mandatory' && changelog && (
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

              {/* Link Error */}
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

              {/* Primary Action */}
              <div className="space-y-2.5 pt-1">
                {mode === 'maintenance' ? (
                  <button
                    type="button"
                    onClick={() => onRecheck?.()}
                    disabled={isRechecking}
                    className="w-full min-h-[48px] px-5 py-3 rounded-xl btn-nexora-primary text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-4 h-4 ${isRechecking ? 'animate-spin' : ''}`} />
                    <span>{isRechecking ? 'যাচাই করা হচ্ছে...' : 'পুনরায় যাচাই করুন'}</span>
                  </button>
                ) : apkUrl ? (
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
                    এডমিন এখনো ডাউনলোড লিংক যুক্ত করেননি।
                  </div>
                )}

                {mode === 'mandatory' && (
                  <div className="space-y-2 pt-0.5">
                    {onRecheck && !isPreview && (
                      <button
                        type="button"
                        onClick={() => void onRecheck()}
                        disabled={isRechecking}
                        className={`w-full min-h-[42px] px-4 py-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 ${
                          isDark
                            ? 'text-[#CBD5E1] hover:bg-[#17233A] border border-[#26354F]'
                            : 'text-[#475569] hover:bg-[#F1F5F9] border border-[#DCE4F2]'
                        }`}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isRechecking ? 'animate-spin' : ''}`} />
                        <span>
                          {isRechecking
                            ? 'ভার্সন যাচাই করা হচ্ছে...'
                            : 'ইনস্টল হয়ে গেছে? আবার যাচাই করুন'}
                        </span>
                      </button>
                    )}
                    <p
                      className={`text-center text-xs leading-relaxed ${
                        isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'
                      }`}
                    >
                      নতুন ভার্সন ইনস্টল করে অ্যাপ পুনরায় খুললে স্বয়ংক্রিয়ভাবে চালু হবে।
                    </p>
                  </div>
                )}

                {isPreview && (
                  <p className="text-center text-[11px] font-mono text-[#64748B] dark:text-[#94A3B8]">
                    Build #{installedVersionCode} → #{update.latestVersionCode}
                  </p>
                )}
              </div>
            </div>
          </div>
        </main>
      </div>

      {/* Inline YouTube tutorial player — closing returns to Force Update with Force Update still active */}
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
    return screenNode;
  }
  return createPortal(screenNode, document.body);
};
