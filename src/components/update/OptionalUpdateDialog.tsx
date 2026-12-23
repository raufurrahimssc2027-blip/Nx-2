import React, { useEffect } from 'react';
import {
  Download,
  ShieldCheck,
  Sparkles,
  X,
  ExternalLink,
  Info,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import type { PublicAppUpdatePayload } from '../../types/appUpdate';
import { UpdateTutorialSection } from './UpdateTutorialSection';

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

  // Strict scroll lock
  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    const originalPosition = document.body.style.position;
    const originalWidth = document.body.style.width;

    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.width = '100%';

    const preventScroll = (e: Event) => {
      e.preventDefault();
    };

    window.addEventListener('wheel', preventScroll, { passive: false });
    window.addEventListener('touchmove', preventScroll, { passive: false });

    return () => {
      document.body.style.overflow = originalOverflow;
      document.body.style.position = originalPosition;
      document.body.style.width = originalWidth;
      window.removeEventListener('wheel', preventScroll);
      window.removeEventListener('touchmove', preventScroll);
    };
  }, []);

  const apkUrl = update?.apkUrl || '';

  const handleDownloadClick = () => {
    if (!apkUrl) return;
    window.open(apkUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div
      id="nexora-manual-optional-dialog"
      className="fixed inset-0 z-[9900] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden overscroll-none select-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="optional-update-title"
    >
      <div
        data-glow="blue"
        data-glow-2="violet"
        data-glow-level={2}
        className={`w-full max-w-md rounded-3xl border p-5 sm:p-6 shadow-2xl space-y-4 animate-fade-in glow-modal ${
          isDark
            ? 'bg-[#0F1726] border-[#243247] text-[#F8FAFC]'
            : 'bg-white border-[#E4E8EF] text-[#172033]'
        }`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#2563EB]/15 to-[#7C3AED]/15 border border-blue-500/25 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 id="optional-update-title" className="nx-h2">
                New Version Available!
              </h2>
              <p className="text-xs font-mono text-[#667085] dark:text-[#94A3B8]">
                v{installedVersionName} →{' '}
                <span className="font-bold text-blue-600 dark:text-blue-400">
                  v{update.latestVersionName || '1.0.0'}
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismissLater}
            className="p-2 rounded-xl hover:bg-slate-500/10 text-[#667085] dark:text-[#94A3B8] cursor-pointer"
            aria-label="Close update dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Description */}
        <div
          className={`p-3.5 rounded-2xl border text-xs sm:text-sm leading-relaxed ${
            isDark
              ? 'bg-[#141E2D] border-[#243247] text-[#CBD5E1]'
              : 'bg-[#F6F8FC] border-[#E4E8EF] text-[#334155]'
          }`}
        >
          {update.updateDescription ||
            'Nexora-এর নতুন সংস্করণ প্রকাশিত হয়েছে। নতুন সংস্করণটি ব্যবহার করতে নিচের নির্দেশনাগুলো অনুসরণ করুন।'}
        </div>

        {/* Professional Update Tutorial Section */}
        <UpdateTutorialSection tutorialVideoUrl={update?.tutorialVideoUrl} isDark={isDark} />

        {/* Actions */}
        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <button
            type="button"
            onClick={onDismissLater}
            className={`sm:flex-1 min-h-[44px] px-4 py-2.5 rounded-2xl border text-xs font-bold transition-colors cursor-pointer ${
              isDark
                ? 'border-[#243247] text-[#CBD5E1] hover:bg-[#141E2D]'
                : 'border-[#E4E8EF] text-[#475569] hover:bg-[#F6F8FC]'
            }`}
          >
            পরে করব (Later)
          </button>

          {apkUrl ? (
            <button
              type="button"
              onClick={handleDownloadClick}
              className="sm:flex-[1.4] min-h-[44px] px-4 py-2.5 rounded-2xl btn-nexora-primary text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download New APK</span>
              <ExternalLink className="w-3.5 h-3.5 opacity-80" />
            </button>
          ) : (
            <div className="p-2 text-center text-xs text-amber-600">APK URL not set</div>
          )}
        </div>
      </div>
    </div>
  );
};
