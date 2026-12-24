import React, { useEffect, useState } from 'react';
import {
  Download,
  Smartphone,
  Wrench,
  X,
  RefreshCw,
  ExternalLink,
  AlertTriangle,
} from 'lucide-react';
import { NexoraLogo } from '../branding/NexoraLogo';
import { useTheme } from '../../context/ThemeContext';
import { openExternalUpdateUrl } from '../../lib/appUpdateService';
import type { PublicAppUpdatePayload } from '../../types/appUpdate';
import { UpdateTutorialSection } from './UpdateTutorialSection';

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
  const [linkError, setLinkError] = useState<string | null>(null);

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

  const apkUrl = (update?.apkUrl || update?.apkDriveUrl || '').trim();

  const handleDownloadClick = async () => {
    if (!apkUrl) return;
    setLinkError(null);
    const res = await openExternalUpdateUrl(apkUrl);
    if (!res.opened) {
      setLinkError(res.error || 'ডাউনলোড লিংক ওপেন করা যায়নি।');
    }
  };

  return (
    <div
      id="nexora-manual-update-screen"
      className={`fixed inset-0 z-[9950] w-full h-[100vh] h-[100dvh] overflow-hidden overscroll-none flex flex-col items-center justify-center px-4 py-4 select-none ${
        isDark ? 'bg-[#060A12] text-[#F8FAFC]' : 'bg-[#F6F8FC] text-[#172033]'
      }`}
    >
      {/* Subtle top-down radial accent */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background: isDark
            ? 'radial-gradient(circle at 50% 18%, rgba(59, 130, 246, 0.14) 0%, rgba(124, 58, 237, 0.06) 38%, rgba(6, 10, 18, 0) 70%)'
            : 'radial-gradient(circle at 50% 18%, rgba(37, 99, 235, 0.09) 0%, rgba(124, 58, 237, 0.04) 38%, rgba(246, 248, 252, 0) 70%)',
        }}
      />

      {/* Top row: Preview Exit ONLY when opened from Admin Preview */}
      {isPreview && (
        <div className="absolute top-4 left-4 right-4 z-20 flex items-center justify-between rounded-xl px-3.5 py-2 bg-indigo-500/10 border border-indigo-500/25 max-w-md mx-auto">
          <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-300">
            Admin Preview Mode ({mode === 'maintenance' ? 'Maintenance' : 'Manual Update'})
          </span>
          {onExitPreview && (
            <button
              type="button"
              onClick={onExitPreview}
              className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>বন্ধ করুন</span>
            </button>
          )}
        </div>
      )}

      {/* Main Content Card */}
      <main className="relative z-10 w-full max-w-md my-auto">
        <div
          className={`rounded-3xl p-5 sm:p-6 border shadow-xl space-y-4 ${
            isDark
              ? 'bg-[#0F1726]/95 border-[#243247] shadow-black/40'
              : 'bg-white/95 border-[#E4E8EF] shadow-slate-900/5'
          }`}
        >
          {/* Logo & Header */}
          <div className="flex flex-col items-center text-center space-y-2.5">
            <NexoraLogo variant="horizontal" size="sm" lightMode={!isDark} showSubtitle={true} />

            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                mode === 'maintenance'
                  ? 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border border-amber-500/25'
                  : 'bg-gradient-to-br from-blue-600/15 to-violet-600/15 text-blue-600 dark:text-blue-400 border border-blue-500/25'
              }`}
            >
              {mode === 'maintenance' ? (
                <Wrench className="w-6 h-6" />
              ) : (
                <Smartphone className="w-6 h-6" />
              )}
            </div>

            <div className="space-y-1">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight">
                {mode === 'maintenance'
                  ? 'অ্যাপ রক্ষণাবেক্ষণ চলছে'
                  : 'New Version Available!'}
              </h1>
              <p className="text-xs font-medium text-[#667085] dark:text-[#94A3B8]">
                {mode === 'maintenance'
                  ? (update.maintenanceMessage || 'সার্ভার ও অ্যাপ উন্নয়নের কাজ চলছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।')
                  : `Nexora v${update.latestVersionName || '1.0.0'} প্রকাশিত হয়েছে। নতুন সংস্করণটি ব্যবহার করতে নিচের নির্দেশনাগুলো অনুসরণ করুন।`}
              </p>
            </div>
          </div>

          {/* Version Details */}
          {mode === 'mandatory' && (
            <div
              className={`flex items-center justify-between p-3 rounded-2xl border text-xs font-mono ${
                isDark ? 'bg-[#141E2D] border-[#243247]' : 'bg-[#F6F8FC] border-[#E4E8EF]'
              }`}
            >
              <div>
                <span className="text-[#667085] dark:text-[#94A3B8] text-[11px] block">Current</span>
                <span className="font-bold">v{installedVersionName}</span>
              </div>
              <div className="text-right">
                <span className="text-blue-600 dark:text-blue-400 text-[11px] block">New Version</span>
                <span className="font-bold text-blue-600 dark:text-blue-400">
                  v{update.latestVersionName || '1.0.0'}
                </span>
              </div>
            </div>
          )}

          {/* Professional Update Tutorial Section */}
          {mode !== 'maintenance' && (
            <UpdateTutorialSection tutorialVideoUrl={update?.tutorialVideoUrl} isDark={isDark} />
          )}

          {/* Download Button / Actions */}
          <div className="space-y-2 pt-1">
            {linkError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-300 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>{linkError}</span>
              </div>
            )}
            {mode === 'maintenance' ? (
              <button
                type="button"
                onClick={() => onRecheck?.()}
                disabled={isRechecking}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl btn-nexora-primary text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRechecking ? 'animate-spin' : ''}`} />
                <span>{isRechecking ? 'যাচাই করা হচ্ছে...' : 'পুনরায় যাচাই করুন (Check Again)'}</span>
              </button>
            ) : apkUrl ? (
              <button
                type="button"
                onClick={handleDownloadClick}
                className="w-full min-h-[46px] px-5 py-3 rounded-2xl btn-nexora-primary text-xs sm:text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Download New APK (নতুন APK ডাউনলোড)</span>
                <ExternalLink className="w-3.5 h-3.5 opacity-80 ml-0.5" />
              </button>
            ) : (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-center text-xs text-amber-700 dark:text-amber-300 font-medium">
                এডমিন এখনো ডাউনলোড লিংক (APK URL) সেট করেননি। অনুগ্রহ করে কিছুক্ষণ পর চেষ্টা করুন।
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
