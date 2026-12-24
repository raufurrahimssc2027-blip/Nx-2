import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { NexoraLogo } from '../branding/NexoraLogo';
import { useTheme } from '../../context/ThemeContext';
import { openExternalUpdateUrl } from '../../lib/appUpdateService';
import type { PublicAppUpdatePayload } from '../../types/appUpdate';

interface OptionalUpdateDialogProps {
  installedVersionName: string;
  installedVersionCode: number;
  update: PublicAppUpdatePayload;
  onDismissLater: () => void;
  isPreview?: boolean;
}

const DEFAULT_HEADING = 'New Update Available';
const DEFAULT_MESSAGE =
  'Nexora-এর নতুন ভার্সন এসেছে। নতুন ফিচার ও উন্নত অভিজ্ঞতা পেতে এখনই আপডেট করুন।';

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

  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    const originalPosition = document.body.style.position;
    const originalWidth = document.body.style.width;

    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.width = '100%';

    const preventBackgroundTouch = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('[data-update-modal-scroll="true"]')) {
        return;
      }
      e.preventDefault();
    };

    window.addEventListener('touchmove', preventBackgroundTouch, { passive: false });

    return () => {
      document.body.style.overflow = originalOverflow;
      document.body.style.position = originalPosition;
      document.body.style.width = originalWidth;
      window.removeEventListener('touchmove', preventBackgroundTouch);
    };
  }, []);

  const apkUrl = (update?.apkUrl || update?.apkDriveUrl || '').trim();
  const latestVersionName = update?.latestVersionName || update?.versionName || '1.0.0';
  const heading = (update?.updateTitle || '').trim() || DEFAULT_HEADING;
  const message = (update?.updateDescription || '').trim() || DEFAULT_MESSAGE;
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

  return (
    <div
      id="nexora-manual-optional-dialog"
      className="fixed inset-0 z-[9900] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4 overflow-hidden overscroll-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="optional-update-title"
    >
      <div
        data-glow="blue"
        data-glow-2="violet"
        data-glow-level={2}
        className={`relative w-full max-w-md max-h-[90dvh] flex flex-col rounded-3xl border shadow-2xl overflow-hidden animate-fade-in glow-modal ${
          isDark
            ? 'bg-[#060A12]/95 border-[#243247] text-[#F8FAFC] shadow-black/60'
            : 'bg-white/95 border-[#E4E8EF] text-[#172033] shadow-slate-900/15'
        }`}
      >
        {/* Subtle Blue & Violet Ambient Glow Layer */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: isDark
              ? 'radial-gradient(circle at 20% 0%, rgba(59, 130, 246, 0.22) 0%, rgba(124, 58, 237, 0.14) 38%, rgba(6, 10, 18, 0) 72%)'
              : 'radial-gradient(circle at 20% 0%, rgba(37, 99, 235, 0.12) 0%, rgba(124, 58, 237, 0.08) 38%, rgba(255, 255, 255, 0) 72%)',
          }}
        />

        {/* Liquid-Glass Inner Container */}
        <div
          data-update-modal-scroll="true"
          className="relative z-10 overflow-y-auto p-5 sm:p-6 space-y-4"
        >
          {/* Top Brand Bar + Close */}
          <div className="flex items-center justify-between gap-3">
            <NexoraLogo variant="horizontal" size="xs" lightMode={!isDark} showSubtitle={false} />
            <div className="flex items-center gap-2">
              {isPreview && (
                <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/25">
                  Preview
                </span>
              )}
              <button
                type="button"
                onClick={onDismissLater}
                className={`p-2 rounded-xl transition-colors cursor-pointer ${
                  isDark
                    ? 'hover:bg-[#141E2D] text-[#94A3B8]'
                    : 'hover:bg-[#F1F5F9] text-[#64748B]'
                }`}
                aria-label="Close update dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Heading & Message */}
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600/20 to-violet-600/20 border border-blue-500/30 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0 shadow-xs">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h2 id="optional-update-title" className="nx-h2 text-[var(--text-heading)]">
                {heading}
              </h2>
              <p
                className={`text-xs sm:text-sm leading-relaxed ${
                  isDark ? 'text-[#CBD5E1]' : 'text-[#334155]'
                }`}
              >
                {message}
              </p>
            </div>
          </div>

          {/* Current vs Latest Version Box */}
          <div
            className={`grid grid-cols-2 gap-3 p-3.5 rounded-2xl border backdrop-blur-md ${
              isDark
                ? 'bg-[#0F1726]/85 border-[#243247]'
                : 'bg-[#F6F8FC]/90 border-[#E4E8EF]'
            }`}
          >
            <div className="min-w-0">
              <span className="text-[11px] font-medium text-[#667085] dark:text-[#94A3B8] block">
                Current Version
              </span>
              <span className="text-sm font-mono font-bold text-[var(--text-primary)] truncate block">
                v{installedVersionName}
              </span>
              <span className="text-[10px] font-mono text-[#667085] dark:text-[#94A3B8]">
                Build #{installedVersionCode}
              </span>
            </div>

            <div className="min-w-0 text-right border-l border-[var(--border-color)] pl-3">
              <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 block">
                Latest Version
              </span>
              <span className="text-sm font-mono font-bold text-blue-600 dark:text-blue-400 truncate block">
                v{latestVersionName}
              </span>
              {update.latestVersionCode ? (
                <span className="text-[10px] font-mono text-blue-600/80 dark:text-blue-400/80">
                  Build #{update.latestVersionCode}
                </span>
              ) : null}
            </div>
          </div>

          {/* What's New Section */}
          {changelog && (
            <div
              className={`p-3.5 rounded-2xl border space-y-1.5 ${
                isDark
                  ? 'bg-[#0F1726]/75 border-[#243247] text-[#CBD5E1]'
                  : 'bg-[#F8FAFC] border-[#E4E8EF] text-[#334155]'
              }`}
            >
              <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                What&apos;s New
              </p>
              <p className="text-xs leading-relaxed whitespace-pre-line">{changelog}</p>
            </div>
          )}

          {/* Friendly External Link Error */}
          {linkError && (
            <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-300 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span className="leading-relaxed">{linkError}</span>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={onDismissLater}
              className={`sm:flex-1 min-h-[46px] px-4 py-2.5 rounded-2xl border text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
                isDark
                  ? 'border-[#243247] bg-[#0F1726]/70 text-[#CBD5E1] hover:bg-[#141E2D]'
                  : 'border-[#E4E8EF] bg-white text-[#475569] hover:bg-[#F6F8FC]'
              }`}
            >
              পরে করব
            </button>

            {apkUrl ? (
              <button
                type="button"
                onClick={handleDownloadClick}
                disabled={isOpeningLink}
                className="sm:flex-[1.5] min-h-[46px] px-4 py-2.5 rounded-2xl btn-nexora-primary text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-all disabled:opacity-70"
              >
                {isOpeningLink ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>{linkError ? 'আবার চেষ্টা করুন' : 'এখনই ডাউনলোড করুন'}</span>
                <ExternalLink className="w-3.5 h-3.5 opacity-80" />
              </button>
            ) : (
              <div className="sm:flex-[1.5] p-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-center text-xs font-semibold text-amber-600 dark:text-amber-300">
                ডাউনলোড লিংক এখনো সেট করা হয়নি
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
