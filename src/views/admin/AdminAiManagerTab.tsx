import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import {
  fetchAiSettings,
  saveAiSettings,
  subscribeToAiSettings,
} from '../../lib/nexoraAiService';
import {
  DEFAULT_AI_DAILY_LIMIT,
  DEFAULT_AI_MODEL,
  MAX_AI_DAILY_LIMIT,
  MIN_AI_DAILY_LIMIT,
  SUPPORTED_FREE_GEMINI_MODELS,
  getGeminiModelDisplayName,
  type SupportedGeminiModelId,
} from '../../lib/aiModels';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  Bot,
  Sliders,
  Save,
  RefreshCw,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  HelpCircle,
  Cpu,
  Zap,
  Clock,
} from 'lucide-react';

export const AdminAiManagerTab: React.FC = () => {
  const { currentUser, showToast } = useApp();

  const [aiEnabledState, setAiEnabledState] = useState<boolean>(true);
  const [aiModelState, setAiModelState] = useState<SupportedGeminiModelId>(DEFAULT_AI_MODEL);
  const [aiDailyLimitState, setAiDailyLimitState] = useState<number>(DEFAULT_AI_DAILY_LIMIT);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string>('');
  const [lastUpdatedBy, setLastUpdatedBy] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  useEffect(() => {
    let mounted = true;
    fetchAiSettings()
      .then((st) => {
        if (!mounted) return;
        setAiEnabledState(st.enabled);
        setAiModelState(st.model);
        setAiDailyLimitState(st.dailyLimit);
        setLastUpdatedAt(st.updatedAt || '');
        setLastUpdatedBy(st.updatedBy || '');
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });

    const unsubscribe = subscribeToAiSettings((st) => {
      if (!mounted) return;
      setLastUpdatedAt(st.updatedAt || '');
      setLastUpdatedBy(st.updatedBy || '');
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();

    const parsedLimit = Math.floor(Number(aiDailyLimitState));
    if (
      !Number.isFinite(parsedLimit) ||
      parsedLimit < MIN_AI_DAILY_LIMIT ||
      parsedLimit > MAX_AI_DAILY_LIMIT
    ) {
      showToast(
        `দৈনিক প্রশ্ন লিমিট ${MIN_AI_DAILY_LIMIT} থেকে ${MAX_AI_DAILY_LIMIT}-এর মধ্যে হতে হবে।`,
        'error'
      );
      return;
    }

    setIsSaving(true);
    try {
      const res = await saveAiSettings({
        enabled: aiEnabledState,
        model: aiModelState,
        dailyLimit: parsedLimit,
        userEmail: currentUser?.email,
      });

      if (res.success) {
        if (res.config) {
          setLastUpdatedAt(res.config.updatedAt || '');
          setLastUpdatedBy(res.config.updatedBy || '');
        }
        showToast('Nexora AI সেটিংস সফলভাবে সংরক্ষিত হয়েছে!', 'success');
      } else {
        showToast(res.error || 'AI সেটিংস সংরক্ষণে সমস্যা হয়েছে', 'error');
      }
    } catch {
      showToast('AI সেটিংস সংরক্ষণে ত্রুটি দেখা দিয়েছে', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const selectedModelMeta = SUPPORTED_FREE_GEMINI_MODELS.find((m) => m.id === aiModelState);
  const formattedUpdatedTime = lastUpdatedAt
    ? (() => {
        try {
          return new Date(lastUpdatedAt).toLocaleString('bn-BD', {
            timeZone: 'Asia/Dhaka',
            dateStyle: 'medium',
            timeStyle: 'short',
          });
        } catch {
          return lastUpdatedAt;
        }
      })()
    : 'এখনো আপডেট করা হয়নি';

  if (isLoading) {
    return (
      <div className="p-12 flex flex-col items-center justify-center text-[var(--text-secondary)] space-y-3">
        <RefreshCw className="w-6 h-6 animate-spin text-[var(--text-primary)]" />
        <span className="text-xs font-semibold">এআই সেটিংস লোড করা হচ্ছে...</span>
      </div>
    );
  }

  return (
    <div id="admin-ai-manager-tab-container" className="space-y-6">
      {/* AI Management Header Banner */}
      <AnimatedView glow={aiEnabledState ? 'blue' : 'neutral'} glowLevel={1}>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-primary)] flex items-center justify-center flex-shrink-0">
              <Bot className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="nx-h2 text-[var(--text-heading)]">
                  Nexora AI Management & Controls
                </h2>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[var(--surface-secondary)] text-[var(--text-primary)] border border-[var(--border-color)] font-mono">
                  FREE TIER
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 max-w-2xl leading-relaxed">
                শিক্ষার্থীদের জন্য Nexora AI চালু/বন্ধ করা, সাপোর্টেড Gemini Free-Tier মডেল নির্বাচন ও দৈনিক প্রশ্নের সীমা নিয়ন্ত্রণ করুন।
              </p>
            </div>
          </div>

          {/* 1. AI ON / OFF Toggle */}
          <div className="flex items-center gap-3 bg-[var(--surface-secondary)] px-4 py-2.5 rounded-2xl border border-[var(--border-color)] flex-shrink-0">
            <div className="flex items-center gap-2">
              {aiEnabledState ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              )}
              <span className="text-xs font-bold text-[var(--text-primary)]">
                {aiEnabledState ? 'এআই চালু (ON)' : 'এআই বন্ধ (OFF)'}
              </span>
            </div>
            <button
              id="admin-ai-toggle-btn"
              type="button"
              aria-label="Nexora AI চালু বা বন্ধ করুন"
              onClick={() => setAiEnabledState(!aiEnabledState)}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                aiEnabledState ? 'bg-[var(--brand-primary)]' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                  aiEnabledState ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </AnimatedView>

      {/* Main Form and Settings Grid */}
      <form onSubmit={handleSaveSettings} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: 3 Core AI Configuration Controls */}
        <div className="lg:col-span-7 space-y-5">
          <AnimatedView>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-5">
              <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
                <Sliders className="w-4 h-4 text-[var(--text-primary)]" />
                <span>সহজ এআই সেটিংস (Simple AI Controls)</span>
              </h3>

              {/* 2. AI Model Selector */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="admin-ai-model-select"
                    className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5"
                  >
                    <Cpu className="w-3.5 h-3.5 text-[var(--text-primary)]" />
                    <span>এআই মডেল পরিবর্তন (AI Model)</span>
                  </label>
                  <span className="text-[11px] font-mono font-bold text-[var(--text-secondary)]">
                    Gemini API Free Tier
                  </span>
                </div>
                <select
                  id="admin-ai-model-select"
                  value={aiModelState}
                  onChange={(e) => setAiModelState(e.target.value as SupportedGeminiModelId)}
                  className="w-full px-4 py-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 focus:border-[var(--brand-primary)] transition-all cursor-pointer"
                >
                  {SUPPORTED_FREE_GEMINI_MODELS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                  {selectedModelMeta?.descriptionBn}
                </p>
              </div>

              {/* 3. Daily Student Question Limit */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="admin-ai-daily-limit-input"
                    className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5"
                  >
                    <Zap className="w-3.5 h-3.5 text-[var(--text-primary)]" />
                    <span>শিক্ষার্থীদের দৈনিক প্রশ্ন সীমা (Daily Question Limit)</span>
                  </label>
                  <span className="text-[11px] font-mono font-bold text-[var(--text-secondary)]">
                    {aiDailyLimitState} Questions/Day
                  </span>
                </div>
                <input
                  id="admin-ai-daily-limit-input"
                  type="number"
                  min={MIN_AI_DAILY_LIMIT}
                  max={MAX_AI_DAILY_LIMIT}
                  value={aiDailyLimitState}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAiDailyLimitState(val === '' ? DEFAULT_AI_DAILY_LIMIT : Number(val));
                  }}
                  className="w-full px-4 py-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 focus:border-[var(--brand-primary)] transition-all"
                />
                <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                  প্রতিটি লগইন করা শিক্ষার্থী প্রতিদিন (বাংলাদেশ সময় অনুযায়ী) সর্বোচ্চ এই সংখ্যক সফল AI উত্তর পাবে। ডিফল্ট সীমা {DEFAULT_AI_DAILY_LIMIT} টি প্রশ্ন (যেমন: ৩০, ৫০ বা ১০০ সেট করতে পারেন)।
                </p>
              </div>

              {/* Submit Button */}
              <div className="pt-3 border-t border-[var(--border-color)] flex items-center justify-end">
                <button
                  id="save-ai-settings-btn"
                  type="submit"
                  disabled={isSaving}
                  className="px-6 py-2.5 rounded-2xl bg-[var(--brand-primary)] hover:opacity-90 text-white text-xs font-bold flex items-center gap-2 shadow-md active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>সংরক্ষণ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      <span>সেটিংস সংরক্ষণ করুন</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </AnimatedView>
        </div>

        {/* Right Column: Live Status & Free Tier Information */}
        <div className="lg:col-span-5 space-y-5">
          <AnimatedView staggerIndex={1}>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4">
              <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
                <ShieldCheck className="w-4 h-4 text-[var(--text-primary)]" />
                <span>এআই লাইভ স্ট্যাটাস ও তথ্য</span>
              </h3>

              <div className="space-y-3">
                <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between">
                  <div>
                    <span className="text-xs font-bold text-[var(--text-primary)] block">
                      সক্রিয় অবস্থা (AI Status)
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {aiEnabledState
                        ? 'শিক্ষার্থীরা এখন প্রশ্ন করতে পারবে'
                        : 'সাময়িকভাবে নতুন প্রশ্ন বন্ধ'}
                    </span>
                  </div>
                  <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] font-mono">
                    {aiEnabledState ? 'ACTIVE' : 'OFF'}
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between">
                  <div>
                    <span className="text-xs font-bold text-[var(--text-primary)] block">
                      নির্বাচিত মডেল (Selected Model)
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)] font-mono">
                      {getGeminiModelDisplayName(aiModelState)} ({aiModelState})
                    </span>
                  </div>
                  <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] font-mono">
                    FREE
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between">
                  <div>
                    <span className="text-xs font-bold text-[var(--text-primary)] block">
                      দৈনিক সীমা ও রিসেট
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      প্রতি শিক্ষার্থী দৈনিক {aiDailyLimitState} টি প্রশ্ন (রাত ১২টায় রিসেট)
                    </span>
                  </div>
                  <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] font-mono">
                    {aiDailyLimitState}/DAY
                  </span>
                </div>

                <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-start gap-2.5">
                  <Clock className="w-4 h-4 text-[var(--text-secondary)] mt-0.5 flex-shrink-0" />
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-[var(--text-primary)] block">
                      সর্বশেষ আপডেট (Last Updated)
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)] block truncate">
                      {formattedUpdatedTime}
                      {lastUpdatedBy ? ` • ${lastUpdatedBy}` : ''}
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>অ্যাডমিন নোট (Live Sync & Free Tier)</span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                  এই পরিবর্তনগুলো সরাসরি Firestore (<span className="font-mono">ai_config/global</span>)-এ সেভ হয় এবং Android APK আপডেট বা রিবিল্ড না করেই সাথে সাথে কার্যকর হয়। সার্ভার সাইডে <span className="font-mono">GEMINI_API_KEY</span> সঠিকভাবে সেট করা থাকলে ফ্রি-টিয়ার কোটা অনুযায়ী AI কাজ করবে।
                </p>
              </div>
            </div>
          </AnimatedView>
        </div>
      </form>
    </div>
  );
};
