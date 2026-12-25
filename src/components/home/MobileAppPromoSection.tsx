import React, { useMemo } from 'react';
import { Capacitor } from '@capacitor/core';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { validateAppDownloadDriveUrl } from '../../lib/enrollmentContacts';
import { Smartphone, Download, CheckCircle2, Clock } from 'lucide-react';

export const MobileAppPromoSection: React.FC = React.memo(() => {
  const { language } = useLanguage();
  const { enrollmentContacts } = useApp();

  const isNativeApp = Capacitor.isNativePlatform();
  const configuredUrl = (enrollmentContacts?.appDownloadDriveUrl || '').trim();
  const validation = useMemo(
    () => (configuredUrl ? validateAppDownloadDriveUrl(configuredUrl) : { valid: false, normalizedUrl: '' }),
    [configuredUrl]
  );

  // Never render the download section inside the native Android/Capacitor APK
  if (isNativeApp) {
    return null;
  }

  return (
    <div
      id="mobile-app-download-section"
      className="relative rounded-3xl overflow-hidden bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-800 dark:from-[#0C2146] dark:via-[#102956] dark:to-[#173068] border border-blue-400/35 dark:border-sky-400/25 p-6 sm:p-7 shadow-lg space-y-5 text-white card-ambient-glow nexora-soft-card nexora-soft-sheen"
    >
      {/* Decorative pre-feathered radial lighting (zero GPU blur) */}
      <div
        aria-hidden="true"
        className="absolute -top-12 -right-12 w-72 h-72 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, rgba(56, 189, 248, 0.22) 0%, rgba(56, 189, 248, 0.06) 45%, transparent 72%)',
        }}
      />

      <div className="relative z-10 space-y-3">
        {/* Pill */}
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 dark:bg-white/12 text-[11px] font-semibold text-white dark:text-cyan-300 border border-white/25 dark:border-cyan-400/20">
          <Smartphone className="w-3.5 h-3.5" />
          <span>{language === 'bn' ? 'আমাদের মোবাইল অ্যাপ ডাউনলোড করুন' : 'Download our mobile app'}</span>
        </div>

        {/* Heading */}
        <h2 className="nx-h1 text-white">
          Your classroom, <br />
          in your pocket
        </h2>

        <p className="nx-body text-blue-100 dark:text-slate-200 max-w-md">
          {language === 'bn'
            ? 'লাইভ ক্লাস, লেকচার নোটস এবং ডেইলি প্র্যাকটিস এক্সাম—সবকিছু হাতের মুঠোয়।'
            : 'Lectures, exams and class alerts in one app, wherever you study'}
        </p>
      </div>

      {/* Single Web-Only Download Android App Button */}
      <div className="relative z-10 flex flex-wrap items-center gap-3.5 pt-1">
        {validation.valid ? (
          <a
            id="download-android-app-btn"
            href={validation.normalizedUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="group inline-flex items-center gap-3 px-5 py-3 rounded-2xl bg-white/[0.14] hover:bg-white/[0.21] dark:bg-slate-900/45 dark:hover:bg-slate-900/60 backdrop-blur-md border border-cyan-200/40 hover:border-cyan-200/70 shadow-[0_0_0_1px_rgba(125,211,252,0.18),0_10px_24px_-8px_rgba(34,211,238,0.34)] hover:shadow-[0_0_0_1px_rgba(125,211,252,0.35),0_12px_28px_-8px_rgba(56,189,248,0.48)] transition-[background-color,border-color,box-shadow,transform] duration-200 ease-out active:scale-[0.98] cursor-pointer text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70"
          >
            <span className="w-8 h-8 rounded-xl bg-cyan-300/15 border border-cyan-200/30 flex items-center justify-center shrink-0">
              <Download className="w-4 h-4 text-cyan-100 transition-transform duration-200 ease-out group-hover:translate-y-0.5" />
            </span>
            <span className="text-left leading-tight">
              <span className="block text-sm font-semibold tracking-[0.01em] text-white">
                Download Android App
              </span>
              <span className="block text-[11px] font-medium text-blue-100/85 dark:text-cyan-100/80">
                {language === 'bn' ? 'অ্যান্ড্রয়েড APK • সরাসরি ডাউনলোড' : 'Android APK • Google Drive'}
              </span>
            </span>
          </a>
        ) : (
          <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white/10 border border-white/20 text-xs font-medium text-blue-100/90">
            <Clock className="w-4 h-4 text-cyan-200/85 shrink-0" />
            <span>
              {language === 'bn'
                ? 'অ্যান্ড্রয়েড অ্যাপ ডাউনলোড লিংক শীঘ্রই আসছে'
                : 'Android app download link coming soon'}
            </span>
          </div>
        )}

        <div className="flex items-center gap-2 nx-caption text-blue-100 dark:text-cyan-200/85 font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-300 dark:text-emerald-400" />
          <span>{language === 'bn' ? 'অ্যান্ড্রয়েড ১০+ সমর্থিত' : 'Android 10+ Supported'}</span>
        </div>
      </div>
    </div>
  );
});
