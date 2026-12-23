import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Smartphone, Download, CheckCircle2 } from 'lucide-react';

export const MobileAppPromoSection: React.FC = React.memo(() => {
  const { language } = useLanguage();

  return (
    <div className="relative rounded-3xl overflow-hidden bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-800 dark:from-[#0C2146] dark:via-[#102956] dark:to-[#173068] border border-blue-400/35 dark:border-sky-400/25 p-6 sm:p-7 shadow-lg space-y-5 text-white card-ambient-glow nexora-soft-card nexora-soft-sheen">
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

        {/* Heading matching video */}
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

      {/* Google Play / APK button matching reference video */}
      <div className="relative z-10 flex flex-wrap items-center gap-3 pt-1">
        <a
          href="/assets/apk/app-release.apk"
          download="nexora-education.apk"
          className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-slate-900/60 dark:bg-slate-950/65 hover:bg-slate-900/75 border border-white/25 transition-colors cursor-pointer shadow-md active:scale-95 text-white"
        >
          <div className="w-6 h-6 flex items-center justify-center">
            {/* Google Play Tri-color SVG */}
            <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current" aria-hidden="true">
              <path fill="#4285F4" d="M3.6 2.4l11.4 11.4-3.4 3.4L3.6 2.4z"/>
              <path fill="#34A853" d="M15 13.8L18.4 12c1.2-.7 1.2-1.9 0-2.6L15 7.6 11.6 11l3.4 2.8z"/>
              <path fill="#EA4335" d="M3.6 21.6l11.4-11.4-3.4-2.8L3.6 21.6z"/>
              <path fill="#FBBC05" d="M3.6 2.4c-.4.5-.6 1.2-.6 2.2v14.8c0 1 .2 1.7.6 2.2l8-8-8-11.2z"/>
            </svg>
          </div>
          <div className="text-left">
            <span className="text-[9px] uppercase tracking-wider text-blue-100/90 dark:text-slate-300 block font-medium">GET IT ON</span>
            <span className="text-xs font-bold text-white block -mt-0.5">Google Play</span>
          </div>
        </a>

        <div className="flex items-center gap-2 nx-caption text-blue-100 dark:text-cyan-200/85 font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-300 dark:text-emerald-400" />
          <span>{language === 'bn' ? 'অ্যান্ড্রয়েড ১০+ সমর্থিত' : 'Android 10+ Supported'}</span>
        </div>
      </div>
    </div>
  );
});
