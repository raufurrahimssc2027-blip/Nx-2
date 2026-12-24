import React, { useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Play,
  ShieldAlert,
} from 'lucide-react';
import { openExternalUpdateUrl } from '../../lib/appUpdateService';

interface UpdateTutorialSectionProps {
  tutorialVideoUrl?: string;
  isDark?: boolean;
}

export const UpdateTutorialSection: React.FC<UpdateTutorialSectionProps> = ({
  tutorialVideoUrl,
  isDark = false,
}) => {
  const [isPlayProtectOpen, setIsPlayProtectOpen] = useState(false);
  const [showPlayProtectSteps, setShowPlayProtectSteps] = useState(false);

  const cleanVideoUrl = (tutorialVideoUrl || '').trim();

  const handleWatchTutorial = () => {
    if (!cleanVideoUrl) return;
    void openExternalUpdateUrl(cleanVideoUrl);
  };

  const handleOpenPlayProtectSettings = () => {
    setShowPlayProtectSteps((prev) => !prev);
  };

  return (
    <div className="space-y-4 w-full text-left pt-2">
      {/* 1. Installation Tutorial Section */}
      <div
        className={`p-4 rounded-2xl border space-y-2.5 transition-all ${
          isDark
            ? 'bg-[#141E2D] border-[#243247] text-[#CBD5E1]'
            : 'bg-[#F8FAFC] border-[#E4E8EF] text-[#334155]'
        }`}
      >
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <BookOpen className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)]">
              কীভাবে Nexora Download ও Install করবেন?
            </h3>
            <p className="text-[11px] text-[#667085] dark:text-[#94A3B8]">
              নিচের নির্দেশনা অনুসরণ করে খুব সহজেই Nexora Install করুন।
            </p>
          </div>
        </div>

        <ol className="space-y-1.5 pl-5 list-decimal text-[11px] sm:text-xs leading-relaxed font-medium">
          <li>নিচের বাটনে ক্লিক করে সর্বশেষ Nexora APK ডাউনলোড করুন।</li>
          <li>ডাউনলোড সম্পূর্ণ হওয়া পর্যন্ত অপেক্ষা করুন।</li>
          <li>ডাউনলোড করা APK ফাইলটিতে ট্যাপ করে ওপেন করুন।</li>
          <li>অ্যান্ড্রয়েড থেকে পারমিশন চাইলে অজানা উৎস (Unknown Sources / Install from this source) অ্যালাউ করুন।</li>
          <li>Install বাটনে ট্যাপ করুন।</li>
          <li>ইনস্টলেশন শেষ হলে Nexora ওপেন করে আপনার অ্যাকাউন্টে লগইন করুন।</li>
        </ol>
      </div>

      {/* 2. Play Protect Warning Guide */}
      <div
        className={`rounded-2xl border transition-all overflow-hidden ${
          isDark ? 'bg-[#141E2D] border-[#243247]' : 'bg-[#F8FAFC] border-[#E4E8EF]'
        }`}
      >
        <button
          type="button"
          onClick={() => setIsPlayProtectOpen(!isPlayProtectOpen)}
          className="w-full p-3.5 flex items-center justify-between text-left cursor-pointer hover:bg-slate-500/5 transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)]">
                Play Protect Warning আসলে কী করব?
              </h4>
              <p className="text-[10px] text-[#667085] dark:text-[#94A3B8]">
                গুগল প্লে স্টোরের বাইরে থেকে APK ইনস্টল করার সময়কার সাধারণ সতর্কতা।
              </p>
            </div>
          </div>
          {isPlayProtectOpen ? (
            <ChevronUp className="w-4 h-4 text-[#667085]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#667085]" />
          )}
        </button>

        {isPlayProtectOpen && (
          <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-[var(--border-color)] text-[11px] sm:text-xs leading-relaxed text-[#667085] dark:text-[#94A3B8]">
            <p>
              অ্যান্ড্রয়েড ফোন প্রায়ই অফিশিয়াল প্লে স্টোরের বাইরের যেকোনো অ্যাপ ইনস্টল করার সময় Google Play Protect সতর্কতা দেখাতে পারে। এটি একটি স্বাভাবিক নিয়ম।
            </p>
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-800 dark:text-amber-200 text-[11px] font-medium">
              Play Protect warning দেখালে আগে APK-এর নিরাপত্তা যাচাই করুন। শুধুমাত্র অফিসিয়াল Nexora APK ব্যবহার করুন।
            </div>
            <div className="pt-1 space-y-2">
              <button
                type="button"
                onClick={handleOpenPlayProtectSettings}
                className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-[11px] flex items-center gap-1.5 shadow-xs cursor-pointer active:scale-95 transition-all"
              >
                <span>Play Protect Settings দেখুন</span>
                <ExternalLink className="w-3 h-3" />
              </button>
              {showPlayProtectSteps && (
                <ol className="list-decimal pl-4 space-y-1 text-[11px] text-[var(--text-primary)] bg-amber-500/5 border border-amber-500/20 rounded-xl p-2.5">
                  <li>Google Play Store ওপেন করুন।</li>
                  <li>উপরের ডানদিকের Profile Icon-এ ট্যাপ করুন।</li>
                  <li>Play Protect → Settings (গিয়ার আইকন) খুলুন।</li>
                  <li>অনুমোদিত অফিসিয়াল Nexora APK ইনস্টল সম্পন্ন করুন।</li>
                </ol>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 3. Video Tutorial Card */}
      {cleanVideoUrl ? (
        <div
          onClick={handleWatchTutorial}
          className={`group p-4 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition-all hover:scale-[1.01] active:scale-[0.99] shadow-sm ${
            isDark
              ? 'bg-gradient-to-r from-[#141E2D] to-[#1E2B40] border-blue-500/30 hover:border-blue-500/60'
              : 'bg-gradient-to-r from-white to-[#F8FAFC] border-blue-500/25 hover:border-blue-500/50'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-600 to-violet-600 text-white flex items-center justify-center shrink-0 shadow-md group-hover:scale-105 transition-transform">
              <Play className="w-4 h-4 fill-white ml-0.5" />
            </div>
            <div className="min-w-0">
              <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] truncate">
                ভিডিও দেখে Nexora Install করুন
              </h4>
              <p className="text-[11px] text-[#667085] dark:text-[#94A3B8] line-clamp-1">
                Screen Record করা সহজ নির্দেশনা দেখে Download ও Install শিখুন।
              </p>
            </div>
          </div>

          <div className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shrink-0 flex items-center gap-1 shadow-xs transition-colors">
            <span>Watch</span>
            <ExternalLink className="w-3 h-3" />
          </div>
        </div>
      ) : (
        <div
          className={`p-3.5 rounded-2xl border text-center text-xs text-[#667085] dark:text-[#94A3B8] font-medium ${
            isDark ? 'bg-[#141E2D] border-[#243247]' : 'bg-[#F8FAFC] border-[#E4E8EF]'
          }`}
        >
          ভিডিও টিউটোরিয়াল খুব শীঘ্রই যুক্ত করা হবে (Tutorial coming soon)
        </div>
      )}
    </div>
  );
};
