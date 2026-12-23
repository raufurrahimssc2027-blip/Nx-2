import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  fetchGeminiQuotaStateApi,
  fetchQuotaHistoryApi,
  probeGeminiConnectionApi,
  resumePausedJobsApi,
  subscribeGeminiQuotaState,
  updateGeminiModelApi,
} from '../../lib/aiMcqJobService';
import {
  DEFAULT_AI_MODEL,
  SUPPORTED_FREE_GEMINI_MODELS,
  type SupportedGeminiModelId,
} from '../../lib/aiModels';
import type {
  GeminiErrorCategory,
  GeminiQuotaHistoryItem,
  GeminiQuotaMonitorState,
  GeminiQuotaStatus,
} from '../../types';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Cpu,
  History,
  Layers,
  Loader2,
  PauseCircle,
  Play,
  RefreshCw,
  Server,
  ShieldAlert,
  Zap,
} from 'lucide-react';

export function formatBangladeshTime(
  dateInput: Date | string | number | null | undefined
): string {
  if (!dateInput) return '—';
  try {
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return String(dateInput);
    return (
      new Intl.DateTimeFormat('bn-BD', {
        timeZone: 'Asia/Dhaka',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      }).format(d) + ' (BST)'
    );
  } catch {
    return new Date(dateInput).toISOString();
  }
}

export function formatSecondsToCountdown(totalSeconds: number): string {
  if (totalSeconds <= 0) return '০০:০০';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

interface GeminiUsageMonitorProps {
  onOpenLibrary?: () => void;
  onOpenGenerator?: () => void;
}

export const GeminiUsageMonitor: React.FC<GeminiUsageMonitorProps> = ({
  onOpenLibrary,
  onOpenGenerator,
}) => {
  const { language } = useLanguage();
  const { showToast } = useApp();

  const [state, setState] = useState<GeminiQuotaMonitorState | null>(null);
  const [history, setHistory] = useState<GeminiQuotaHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isProbing, setIsProbing] = useState<boolean>(false);
  const [isResuming, setIsResuming] = useState<boolean>(false);
  const [isUpdatingModel, setIsUpdatingModel] = useState<boolean>(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  // Load state and history from server
  const loadData = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const [quotaState, hist] = await Promise.all([
        fetchGeminiQuotaStateApi(),
        fetchQuotaHistoryApi(25).catch(() => []),
      ]);
      setState(quotaState);
      setHistory(hist);
    } catch (err: any) {
      console.warn('[GeminiUsageMonitor] Load error:', err);
      if (!silent) {
        showToast(
          language === 'bn'
            ? 'Gemini কোটা তথ্য লোড করতে সমস্যা হয়েছে।'
            : 'Failed to load Gemini quota state.',
          'error'
        );
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  // Realtime subscription to geminiQuotaState/global
  useEffect(() => {
    loadData();
    const unsubscribe = subscribeGeminiQuotaState(
      (liveState) => {
        if (liveState) {
          setState((prev) => ({
            ...(prev || liveState),
            ...liveState,
          }));
        }
      },
      (err) => {
        console.warn('[GeminiUsageMonitor] Subscription error:', err);
      }
    );

    const interval = setInterval(() => {
      loadData(true);
    }, 15000);

    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, []);

  // Live countdown calculation ticking every 1 second
  useEffect(() => {
    if (!state?.estimatedResetTimestamp) {
      setRemainingSeconds(null);
      return;
    }

    const targetMs = new Date(state.estimatedResetTimestamp).getTime();
    if (isNaN(targetMs)) {
      setRemainingSeconds(null);
      return;
    }

    const updateTimer = () => {
      const diffSec = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setRemainingSeconds(diffSec);
      if (diffSec === 0) {
        // Cooldown finished, reload state
        loadData(true);
      }
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [state?.estimatedResetTimestamp]);

  // Handle probe API
  const handleProbe = async () => {
    setIsProbing(true);
    try {
      const result = await probeGeminiConnectionApi();
      if (result.ok) {
        showToast(
          language === 'bn'
            ? 'Gemini API সংযোগ সক্রিয় এবং কোটা উপলব্ধ রয়েছে।'
            : 'Gemini API connection verified and quota available.',
          'success'
        );
      } else {
        showToast(
          language === 'bn'
            ? `সংযোগ ত্রুটি: ${result.message || 'Gemini API এক্সেস ব্যর্থ'}`
            : `Connection error: ${result.message || 'Gemini API probe failed'}`,
          'error'
        );
      }
      await loadData(true);
    } catch (err: any) {
      showToast(err?.message || 'Gemini probe failed', 'error');
    } finally {
      setIsProbing(false);
    }
  };

  // Handle manual resume
  const handleResume = async () => {
    setIsResuming(true);
    try {
      const result = await resumePausedJobsApi();
      if (result.ok) {
        showToast(
          language === 'bn'
            ? `${result.resumedCount}টি স্থগিত কাজ পুনরায় কিউতে যুক্ত করা হয়েছে।`
            : `Resumed ${result.resumedCount} paused job(s).`,
          'success'
        );
        if (result.quotaState) setState(result.quotaState);
        await loadData(true);
      } else {
        showToast(result.error || 'Failed to resume jobs', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'Resume failed', 'error');
    } finally {
      setIsResuming(false);
    }
  };

  // Handle model update
  const handleModelChange = async (newModel: string) => {
    setIsUpdatingModel(true);
    try {
      const updated = await updateGeminiModelApi(newModel);
      setState(updated);
      showToast(
        language === 'bn'
          ? `Gemini মডেল পরিবর্তন করা হয়েছে: ${newModel}`
          : `Gemini model updated to: ${newModel}`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to update model', 'error');
    } finally {
      setIsUpdatingModel(false);
    }
  };

  // Helpers for Status Badges
  const getStatusBadge = (status: GeminiQuotaStatus | undefined) => {
    switch (status) {
      case 'AVAILABLE':
        return {
          label: language === 'bn' ? 'উপলব্ধ (AVAILABLE)' : 'AVAILABLE',
          color: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400',
          dot: 'bg-emerald-500',
        };
      case 'NEAR_LIMIT':
        return {
          label: language === 'bn' ? 'সীমার কাছাকাছি (NEAR LIMIT)' : 'NEAR LIMIT',
          color: 'bg-amber-500/15 border-amber-500/30 text-amber-600 dark:text-amber-400',
          dot: 'bg-amber-500 animate-pulse',
        };
      case 'QUOTA_EXCEEDED':
        return {
          label: language === 'bn' ? 'কোটা শেষ (QUOTA EXCEEDED)' : 'QUOTA EXCEEDED',
          color: 'bg-rose-500/15 border-rose-500/30 text-rose-600 dark:text-rose-400',
          dot: 'bg-rose-500 animate-ping',
        };
      case 'WAITING_FOR_RESET':
        return {
          label: language === 'bn' ? 'রিসেটের অপেক্ষায় (WAITING FOR RESET)' : 'WAITING FOR RESET',
          color: 'bg-indigo-500/15 border-indigo-500/30 text-indigo-600 dark:text-indigo-400',
          dot: 'bg-indigo-500 animate-pulse',
        };
      case 'CONNECTION_ERROR':
        return {
          label: language === 'bn' ? 'সংযোগ ত্রুটি (CONNECTION ERROR)' : 'CONNECTION ERROR',
          color: 'bg-red-500/15 border-red-500/30 text-red-600 dark:text-red-400',
          dot: 'bg-red-500',
        };
      case 'UNKNOWN':
      default:
        return {
          label: language === 'bn' ? 'অজানা (UNKNOWN)' : 'UNKNOWN',
          color: 'bg-slate-500/15 border-slate-500/30 text-slate-600 dark:text-slate-400',
          dot: 'bg-slate-400',
        };
    }
  };

  const getErrorCategoryLabel = (category: GeminiErrorCategory | null | undefined): string => {
    if (!category) return '—';
    switch (category) {
      case 'RATE_LIMIT_RPM':
        return 'RPM Limit (১৫ রিকোয়েস্ট/মিনিট)';
      case 'RATE_LIMIT_TPM':
        return 'TPM Limit (টোকেন লিমিট)';
      case 'QUOTA_EXHAUSTED_DAILY':
        return 'Daily Quota (দৈনিক ১,৫০০ রিকোয়েস্ট)';
      case 'SERVICE_OVERLOAD':
        return 'Service Overload (অস্থায়ী সার্ভার ওভারলোড)';
      case 'INVALID_API_KEY':
        return 'Invalid API Key (কী ত্রুটি)';
      case 'PERMISSION_DENIED_OR_BILLING':
        return 'Permission / Billing (বিলিং বা পারমিশন)';
      default:
        return category;
    }
  };

  const statusBadge = getStatusBadge(state?.quotaStatus);
  const selectedModelId = (state?.selectedModel || DEFAULT_AI_MODEL) as SupportedGeminiModelId;

  return (
    <div className="space-y-6">
      {/* Top Banner / Actions Header */}
      <AnimatedView staggerIndex={0}>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-[var(--brand-primary)]/10 text-[var(--brand-primary)] border border-[var(--brand-primary)]/20 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5" />
                <span>Gemini Usage Monitor</span>
              </span>
              <div
                className={`px-3 py-1 rounded-full text-xs font-bold border flex items-center gap-2 ${statusBadge.color}`}
              >
                <span className={`w-2 h-2 rounded-full ${statusBadge.dot}`} />
                <span>{statusBadge.label}</span>
              </div>
            </div>
            <h2 className="nx-h2 text-[var(--text-heading)]">
              {language === 'bn'
                ? 'Gemini API কোটা ও রিয়েল-টাইম ব্যবহার পর্যবেক্ষণ'
                : 'Gemini API Quota & Real-time Usage Monitor'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] max-w-2xl leading-relaxed">
              {language === 'bn'
                ? 'Nexora Central MCQ জেনারেশনের রিয়েল-টাইম Gemini কোটা, রেট লিমিট, বাংলাদেশ সময়ে লাইভ রিসেট কাউন্টডাউন এবং স্বয়ংক্রিয় পজ/রিজিউম অবস্থা।'
                : 'Real-time monitoring of Gemini API quota, rate limits, live reset countdown in Bangladesh local time, and automatic pause/resume state.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => loadData()}
              disabled={isLoading}
              className="px-3.5 py-2.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>{language === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
            </button>

            <button
              type="button"
              onClick={handleProbe}
              disabled={isProbing}
              className="px-4 py-2.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-heading)] flex items-center gap-2 cursor-pointer shadow-xs disabled:opacity-50"
            >
              {isProbing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Zap className="w-3.5 h-3.5 text-amber-500" />
              )}
              <span>{language === 'bn' ? 'টেস্ট এপিআই সংযোগ' : 'Test API Connection'}</span>
            </button>

            {(state?.pausedJobsCount || 0) > 0 && (
              <button
                type="button"
                onClick={handleResume}
                disabled={isResuming}
                className="px-4 py-2.5 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-md disabled:opacity-60"
              >
                {isResuming ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current" />
                )}
                <span>
                  {language === 'bn'
                    ? `পজ হওয়া কাজ চালান (${state?.pausedJobsCount})`
                    : `Resume Paused Jobs (${state?.pausedJobsCount})`}
                </span>
              </button>
            )}
          </div>
        </div>
      </AnimatedView>

      {/* Paused Jobs Alert Banner */}
      {(state?.pausedJobsCount || 0) > 0 && (
        <AnimatedView staggerIndex={1}>
          <div className="p-4 sm:p-5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-600 flex items-center justify-center shrink-0">
                <PauseCircle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-xs font-bold text-amber-800 dark:text-amber-300">
                  {language === 'bn'
                    ? `${state?.pausedJobsCount}টি MCQ জেনারেশন কাজ সাময়িকভাবে কোটার জন্য পজ অবস্থায় আছে`
                    : `${state?.pausedJobsCount} MCQ generation job(s) temporarily paused due to quota`}
                </h4>
                <p className="text-[11px] text-amber-700 dark:text-amber-400 leading-relaxed">
                  {language === 'bn'
                    ? 'পূর্ববর্তী সেভ হওয়া সব MCQ অক্ষত রয়েছে। কোটা রিসেট হওয়া মাত্র সিস্টেম স্বয়ংক্রিয়ভাবে স্থগিত অবস্থান থেকে পুনরায় জেনারেশন শুরু করবে।'
                    : 'All previously generated and saved MCQs are safe. The system will automatically resume generation from the paused pass as soon as the quota resets.'}
                </p>
                {state?.lastErrorMessage && (
                  <p className="text-[11px] font-mono text-amber-900 dark:text-amber-200 mt-1 bg-amber-500/10 p-2 rounded-lg break-all">
                    {state.lastErrorMessage}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleResume}
              disabled={isResuming}
              className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-60 shadow-xs"
            >
              {isResuming ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              <span>{language === 'bn' ? 'এখনই চালান' : 'Resume Now'}</span>
            </button>
          </div>
        </AnimatedView>
      )}

      {/* Main Metrics 4-Column Grid */}
      <AnimatedView staggerIndex={2}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Connection & Model */}
          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span className="font-semibold flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                <span>{language === 'bn' ? 'সংযোগ ও মডেল' : 'Connection & Model'}</span>
              </span>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  state?.connectionStatus === 'connected'
                    ? 'bg-emerald-500/15 text-emerald-600'
                    : state?.connectionStatus === 'error'
                    ? 'bg-rose-500/15 text-rose-600'
                    : 'bg-slate-500/15 text-slate-500'
                }`}
              >
                {state?.connectionStatus === 'connected'
                  ? 'Connected'
                  : state?.connectionStatus === 'error'
                  ? 'Error'
                  : 'Untested'}
              </span>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                {language === 'bn' ? 'নির্বাচিত মডেল:' : 'Selected Model:'}
              </label>
              <select
                value={selectedModelId}
                onChange={(e) => handleModelChange(e.target.value)}
                disabled={isUpdatingModel}
                className="w-full text-xs font-bold px-2.5 py-1.5 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-heading)] focus:outline-none focus:ring-1 focus:ring-[var(--brand-primary)]"
              >
                {SUPPORTED_FREE_GEMINI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="pt-2 border-t border-[var(--border-color)] text-[11px] text-[var(--text-secondary)] space-y-0.5">
              <div className="flex justify-between">
                <span>{language === 'bn' ? 'শেষ সফল রিকোয়েস্ট:' : 'Last Success:'}</span>
                <span className="font-medium text-[var(--text-primary)]">
                  {state?.lastSuccessfulRequestAt
                    ? formatBangladeshTime(state.lastSuccessfulRequestAt)
                    : '—'}
                </span>
              </div>
            </div>
          </div>

          {/* Card 2: Today's Requests & Limits */}
          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span className="font-semibold flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-blue-500" />
                <span>{language === 'bn' ? 'দৈনিক ব্যবহার (RPD)' : 'Daily Usage (RPD)'}</span>
              </span>
              <span className="text-[11px] font-mono font-bold text-blue-600 dark:text-blue-400">
                {state?.rpdLimit || 1500} RPD
              </span>
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                <span className="text-2xl font-black text-[var(--text-heading)]">
                  {state?.requestsUsedToday || 0}
                </span>
                <span className="text-xs text-[var(--text-secondary)]">
                  / {state?.rpdLimit || 1500} {language === 'bn' ? 'অনুরোধ' : 'requests'}
                </span>
              </div>

              {/* Progress Bar */}
              <div className="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden mt-2">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    ((state?.requestsUsedToday || 0) / (state?.rpdLimit || 1500)) > 0.85
                      ? 'bg-rose-500'
                      : ((state?.requestsUsedToday || 0) / (state?.rpdLimit || 1500)) > 0.6
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(3, (((state?.requestsUsedToday || 0) / (state?.rpdLimit || 1500)) * 100))
                    )}%`,
                  }}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border-color)] text-[11px] text-[var(--text-secondary)] flex justify-between items-center">
              <span>{language === 'bn' ? 'অবশিষ্ট কোটা:' : 'Remaining:'}</span>
              <span className="font-medium text-[var(--text-primary)] italic">
                {state?.requestsRemaining !== null && state?.requestsRemaining !== undefined
                  ? state.requestsRemaining
                  : 'Exact remaining quota unavailable.'}
              </span>
            </div>
          </div>

          {/* Card 3: Per-Minute Limit (RPM) */}
          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span className="font-semibold flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-purple-500" />
                <span>{language === 'bn' ? 'মিনিট প্রতি রেট (RPM)' : 'Minute Rate (RPM)'}</span>
              </span>
              <span className="text-[11px] font-mono font-bold text-purple-600 dark:text-purple-400">
                {state?.rpmLimit || 15} RPM
              </span>
            </div>

            <div>
              <div className="flex items-baseline justify-between">
                <span className="text-2xl font-black text-[var(--text-heading)]">
                  {state?.currentRpmUsed || 0}
                </span>
                <span className="text-xs text-[var(--text-secondary)]">
                  / {state?.rpmLimit || 15} {language === 'bn' ? 'চলতি মিনিটে' : 'this min'}
                </span>
              </div>

              {/* RPM Bar */}
              <div className="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden mt-2">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    ((state?.currentRpmUsed || 0) / (state?.rpmLimit || 15)) >= 0.8
                      ? 'bg-rose-500'
                      : 'bg-purple-500'
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(4, (((state?.currentRpmUsed || 0) / (state?.rpmLimit || 15)) * 100))
                    )}%`,
                  }}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border-color)] text-[11px] text-[var(--text-secondary)] flex justify-between items-center">
              <span>{language === 'bn' ? 'টোকেন ব্যবহার:' : 'Token Usage:'}</span>
              <span className="font-medium text-[var(--text-primary)]">
                {state?.tokensUsedToday ? state.tokensUsedToday.toLocaleString() : '—'}
              </span>
            </div>
          </div>

          {/* Card 4: Live Reset Countdown (BD Time) */}
          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span className="font-semibold flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-500" />
                <span>{language === 'bn' ? 'রিসেট কাউন্টডাউন' : 'Reset Countdown'}</span>
              </span>
              <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                Asia/Dhaka
              </span>
            </div>

            <div>
              {remainingSeconds !== null && remainingSeconds > 0 ? (
                <div className="space-y-1">
                  <div className="text-2xl font-black font-mono text-amber-600 dark:text-amber-400 flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-ping" />
                    <span>{formatSecondsToCountdown(remainingSeconds)}</span>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {language === 'bn' ? 'রিসেট সময় (বাংলাদেশ):' : 'Reset Time (BD):'}
                  </p>
                  <p className="text-[11px] font-bold text-[var(--text-heading)]">
                    {state?.estimatedResetFormattedBd ||
                      formatBangladeshTime(state?.estimatedResetTimestamp)}
                  </p>
                </div>
              ) : (
                <div className="space-y-1 py-1">
                  <p className="text-xs font-semibold text-[var(--text-secondary)]">
                    {state?.resetTimeNote || 'Reset time not provided by Gemini.'}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {language === 'bn'
                      ? 'কোটা ত্রুটি ঘটলে প্রোভাইডারের সময় অনুযায়ী লাইভ টাইমার চালু হয়।'
                      : 'Live timer activates when Gemini returns a rate limit reset delay.'}
                  </p>
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-[var(--border-color)] text-[11px] text-[var(--text-secondary)] flex justify-between items-center">
              <span>{language === 'bn' ? 'স্থগিত জব:' : 'Paused Jobs:'}</span>
              <span
                className={`font-bold ${
                  (state?.pausedJobsCount || 0) > 0 ? 'text-amber-600' : 'text-emerald-600'
                }`}
              >
                {state?.pausedJobsCount || 0}
              </span>
            </div>
          </div>
        </div>
      </AnimatedView>

      {/* Jobs Queue Breakdown Strip */}
      <AnimatedView staggerIndex={3}>
        <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-blue-600 flex items-center justify-center text-xs font-bold">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <span className="text-[11px] text-[var(--text-secondary)]">
                  {language === 'bn' ? 'চলমান জব' : 'Active Jobs'}
                </span>
                <p className="text-sm font-black text-[var(--text-heading)]">
                  {state?.activeJobsCount || 0}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-500/10 text-slate-600 flex items-center justify-center text-xs font-bold">
                <Clock className="w-4 h-4" />
              </div>
              <div>
                <span className="text-[11px] text-[var(--text-secondary)]">
                  {language === 'bn' ? 'অপেক্ষমাণ কিউ (Pending)' : 'Pending Jobs'}
                </span>
                <p className="text-sm font-black text-[var(--text-heading)]">
                  {state?.pendingJobsCount || 0}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center text-xs font-bold">
                <PauseCircle className="w-4 h-4" />
              </div>
              <div>
                <span className="text-[11px] text-[var(--text-secondary)]">
                  {language === 'bn' ? 'কোটার কারণে স্থগিত' : 'Quota Paused'}
                </span>
                <p className="text-sm font-black text-amber-600">
                  {state?.pausedJobsCount || 0}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {onOpenGenerator && (
              <button
                type="button"
                onClick={onOpenGenerator}
                className="px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5 cursor-pointer"
              >
                <span>{language === 'bn' ? 'AI MCQ জেনারেটর' : 'AI MCQ Generator'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            {onOpenLibrary && (
              <button
                type="button"
                onClick={onOpenLibrary}
                className="px-3.5 py-2 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <span>{language === 'bn' ? 'AI MCQ লাইব্রেরি' : 'AI MCQ Library'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </AnimatedView>

      {/* Audit History Feed */}
      <AnimatedView staggerIndex={4}>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[var(--brand-primary)]" />
              <h3 className="nx-card-title text-[var(--text-heading)]">
                {language === 'bn'
                  ? 'Gemini কোটা ও এরর অডিট হিস্টোরি'
                  : 'Gemini Quota & Error Audit History'}
              </h3>
            </div>
            <span className="text-[11px] text-[var(--text-secondary)]">
              {language === 'bn' ? `সাম্প্রতিক ${history.length}টি ইভেন্ট` : `Recent ${history.length} events`}
            </span>
          </div>

          {history.length === 0 ? (
            <div className="p-8 text-center rounded-2xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)]">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
              <p className="text-xs font-bold text-[var(--text-heading)]">
                {language === 'bn' ? 'কোনো কোটা ত্রুটি রেকর্ড নেই' : 'No Quota Errors Recorded'}
              </p>
              <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                {language === 'bn'
                  ? 'Gemini API স্বাভাবিকভাবে চলছে। কোনো কোটা ব্লকেজ ঘটলে এখানে বিস্তারিত লগ সংরক্ষিত হবে।'
                  : 'Gemini API is operating smoothly. Any rate limits or quota events will be logged here.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-color)] text-[var(--text-secondary)] text-[11px]">
                    <th className="py-2.5 px-3 font-semibold">{language === 'bn' ? 'সময় (BST)' : 'Time (BST)'}</th>
                    <th className="py-2.5 px-3 font-semibold">{language === 'bn' ? 'মডেল' : 'Model'}</th>
                    <th className="py-2.5 px-3 font-semibold">{language === 'bn' ? 'ক্যাটাগরি' : 'Category'}</th>
                    <th className="py-2.5 px-3 font-semibold">{language === 'bn' ? 'HTTP কোড' : 'HTTP Code'}</th>
                    <th className="py-2.5 px-3 font-semibold">{language === 'bn' ? 'দেরি (Retry Delay)' : 'Retry Delay'}</th>
                    <th className="py-2.5 px-3 font-semibold">{language === 'bn' ? 'জব স্ট্যাটাস' : 'Job Status'}</th>
                    <th className="py-2.5 px-3 font-semibold">{language === 'bn' ? 'মেসেজ' : 'Message'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)]">
                  {history.map((item) => (
                    <tr key={item.id} className="hover:bg-[var(--surface-hover)]/50 transition-colors">
                      <td className="py-2.5 px-3 whitespace-nowrap font-medium text-[var(--text-primary)]">
                        {formatBangladeshTime(item.timestamp)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-[11px] text-[var(--text-secondary)]">
                        {item.geminiModel}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                          {getErrorCategoryLabel(item.errorCategory)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px]">
                        {item.httpStatus || '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-[11px]">
                        {item.retryDelaySeconds ? `${item.retryDelaySeconds}s` : '—'}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            item.finalJobStatus === 'paused_quota'
                              ? 'bg-amber-500/15 text-amber-600'
                              : item.finalJobStatus === 'needs_admin_action'
                              ? 'bg-rose-500/15 text-rose-600'
                              : 'bg-slate-500/15 text-slate-600'
                          }`}
                        >
                          {item.finalJobStatus}
                        </span>
                      </td>
                      <td
                        className="py-2.5 px-3 text-[11px] text-[var(--text-secondary)] max-w-xs truncate"
                        title={item.message}
                      >
                        {item.message}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </AnimatedView>
    </div>
  );
};
