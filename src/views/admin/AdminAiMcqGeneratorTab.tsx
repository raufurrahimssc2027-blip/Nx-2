import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  getCentralMcqChapters,
  getCentralMcqSubjects,
} from '../../lib/centralMcqService';
import {
  DEFAULT_AI_MCQ_TARGET_COUNT,
  MAX_AI_MCQ_TARGET_COUNT,
  MIN_AI_MCQ_TARGET_COUNT,
  parseAndValidateGoogleDriveSourceUrl,
} from '../../lib/centralMcqValidation';
import {
  connectGoogleDriveReadOnly,
  createAiMcqGenerationJob,
  disconnectGoogleDriveToken,
  fetchAiMcqGenerationJobById,
  getGoogleDriveConnectionState,
  subscribeGeminiQuotaState,
  subscribeGoogleDriveConnectionState,
  verifyDriveSlideSource,
  type DriveSlideProbeResponse,
} from '../../lib/aiMcqJobService';
import { GeminiUsageMonitor } from './GeminiUsageMonitor';
import type {
  AiMcqGenerationJob,
  GeminiQuotaMonitorState,
  McqChapter,
  McqSubject,
} from '../../types';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Layers,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unlink,
} from 'lucide-react';

interface AdminAiMcqGeneratorTabProps {
  onOpenAiLibrary?: () => void;
  onOpenCentralBank?: () => void;
}

export const AdminAiMcqGeneratorTab: React.FC<AdminAiMcqGeneratorTabProps> = ({
  onOpenAiLibrary,
  onOpenCentralBank,
}) => {
  const { language } = useLanguage();
  const { showToast } = useApp();

  const [subjects, setSubjects] = useState<McqSubject[]>([]);
  const [chapters, setChapters] = useState<McqChapter[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState<boolean>(true);

  const [sourceUrl, setSourceUrl] = useState<string>('');
  const [globalSubjectId, setGlobalSubjectId] = useState<string>('');
  const [globalChapterId, setGlobalChapterId] = useState<string>('');
  const [targetCount, setTargetCount] = useState<number>(DEFAULT_AI_MCQ_TARGET_COUNT);
  const [board, setBoard] = useState<string>('');
  const [year, setYear] = useState<string>('');
  const [importance, setImportance] = useState<string>('');

  const [driveConn, setDriveConn] = useState(() => getGoogleDriveConnectionState());
  const [isConnectingDrive, setIsConnectingDrive] = useState<boolean>(false);

  const [isVerifyingUrl, setIsVerifyingUrl] = useState<boolean>(false);
  const [probeResult, setProbeResult] = useState<DriveSlideProbeResponse | null>(null);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [activeJob, setActiveJob] = useState<AiMcqGenerationJob | null>(null);

  const [activeSubTab, setActiveSubTab] = useState<'generator' | 'monitor'>('generator');
  const [quotaState, setQuotaState] = useState<GeminiQuotaMonitorState | null>(null);

  useEffect(() => {
    const unsub = subscribeGeminiQuotaState((st) => {
      setQuotaState(st);
    });
    return unsub;
  }, []);

  const loadCatalog = async () => {
    setIsLoadingCatalog(true);
    try {
      const [subs, chaps] = await Promise.all([
        getCentralMcqSubjects(),
        getCentralMcqChapters(),
      ]);
      setSubjects(subs);
      setChapters(chaps);
    } catch (err) {
      console.error('[AiMcqGenerator] Catalog load error:', err);
      showToast(
        language === 'bn'
          ? 'সাবজেক্ট ও অধ্যায় লোড করতে সমস্যা হয়েছে।'
          : 'Failed to load Global Subjects & Chapters.',
        'error'
      );
    } finally {
      setIsLoadingCatalog(false);
    }
  };

  useEffect(() => {
    void loadCatalog();
    return subscribeGoogleDriveConnectionState(() => {
      setDriveConn(getGoogleDriveConnectionState());
    });
  }, []);

  const filteredChapters = useMemo(() => {
    if (!globalSubjectId) return [];
    return chapters.filter((c) => c.subjectId === globalSubjectId);
  }, [chapters, globalSubjectId]);

  const clientUrlValidation = useMemo(
    () => parseAndValidateGoogleDriveSourceUrl(sourceUrl),
    [sourceUrl]
  );

  // Poll active job live while pending/processing
  useEffect(() => {
    if (!activeJob || (activeJob.status !== 'pending' && activeJob.status !== 'processing')) {
      return;
    }

    const timer = window.setInterval(async () => {
      try {
        const latest = await fetchAiMcqGenerationJobById(activeJob.jobId);
        if (latest) {
          setActiveJob(latest);
        }
      } catch {
        // Silent retry on next poll tick
      }
    }, 3500);

    return () => window.clearInterval(timer);
  }, [activeJob]);

  const handleConnectDrive = async () => {
    setIsConnectingDrive(true);
    try {
      const conn = await connectGoogleDriveReadOnly();
      setDriveConn(conn);
      showToast(
        language === 'bn'
          ? 'Google Drive সফলভাবে সংযুক্ত হয়েছে।'
          : 'Google Drive connected successfully.',
        'success'
      );
      if (sourceUrl.trim() && clientUrlValidation.valid) {
        void handleVerifySource();
      }
    } catch (err: any) {
      console.error('[AiMcqGenerator] Drive connect error:', err);
      showToast(
        err?.message ||
          (language === 'bn'
            ? 'Google Drive সংযোগ সম্পন্ন হয়নি। একই অ্যাডমিন Google অ্যাকাউন্ট ব্যবহার করুন অথবা ফাইলটি পাবলিক করুন।'
            : 'Failed to connect Google Drive.'),
        'error'
      );
    } finally {
      setIsConnectingDrive(false);
    }
  };

  const handleVerifySource = async () => {
    if (!clientUrlValidation.valid) {
      showToast(
        clientUrlValidation.error || 'অবৈধ Google Drive লিংক।',
        'error'
      );
      return;
    }

    setIsVerifyingUrl(true);
    setProbeResult(null);
    try {
      const res = await verifyDriveSlideSource(sourceUrl.trim());
      setProbeResult(res);
      if (res.ok && res.probe) {
        showToast(
          language === 'bn'
            ? `ফাইল যাচাই সফল: ${res.probe.fileName || 'Ready'}`
            : `Source verified: ${res.probe.fileName || 'Ready'}`,
          'success'
        );
      } else {
        showToast(
          res.error ||
            (language === 'bn'
              ? 'ফাইলটিতে অ্যাক্সেস পাওয়া যায়নি।'
              : 'Source file is not accessible.'),
          'error'
        );
      }
    } catch (err: any) {
      showToast(err?.message || 'Verification failed.', 'error');
    } finally {
      setIsVerifyingUrl(false);
    }
  };

  const handleSubmitJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientUrlValidation.valid) {
      showToast(clientUrlValidation.error || 'সঠিক Google Drive লিংক দিন।', 'error');
      return;
    }
    if (!globalSubjectId || !globalChapterId) {
      showToast(
        language === 'bn'
          ? 'অনুগ্রহ করে Global Subject এবং Global Chapter নির্বাচন করুন।'
          : 'Please select a Global Subject and Global Chapter.',
        'error'
      );
      return;
    }

    const clampedCount = Math.min(
      MAX_AI_MCQ_TARGET_COUNT,
      Math.max(MIN_AI_MCQ_TARGET_COUNT, Math.round(Number(targetCount) || 100))
    );

    setIsSubmitting(true);
    try {
      const res = await createAiMcqGenerationJob({
        sourceUrl: sourceUrl.trim(),
        globalSubjectId,
        globalChapterId,
        targetCount: clampedCount,
        board: board.trim() || undefined,
        year: year.trim() || undefined,
        importance: importance.trim() || undefined,
      });

      if (!res.ok) {
        if (res.existingJob) {
          setActiveJob(res.existingJob);
        }
        showToast(
          res.error ||
            (language === 'bn'
              ? 'AI জেনারেশন জব শুরু করা যায়নি।'
              : 'Could not start AI generation job.'),
          'error'
        );
        return;
      }

      if (res.job) {
        setActiveJob(res.job);
        showToast(
          language === 'bn'
            ? 'AI MCQ জেনারেশন জব কিউতে যোগ হয়েছে! আপনি AI MCQ Library থেকে অগ্রগতি দেখতে পারবেন।'
            : 'AI MCQ generation job queued! Track progress in AI MCQ Library.',
          'success'
        );
      }
    } catch (err: any) {
      showToast(err?.message || 'Submission failed.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-Tabs Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-1.5 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('generator')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-all ${
              activeSubTab === 'generator'
                ? 'btn-nexora-primary text-white shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{language === 'bn' ? 'AI MCQ জেনারেটর' : 'AI MCQ Generator'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('monitor')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-all ${
              activeSubTab === 'monitor'
                ? 'btn-nexora-primary text-white shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <Activity className="w-3.5 h-3.5 text-amber-500" />
            <span>Gemini Usage Monitor</span>
            {quotaState?.quotaStatus && (
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  quotaState.quotaStatus === 'AVAILABLE'
                    ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                    : quotaState.quotaStatus === 'QUOTA_EXCEEDED' ||
                      quotaState.quotaStatus === 'WAITING_FOR_RESET'
                    ? 'bg-rose-500/20 text-rose-600 dark:text-rose-400 animate-pulse'
                    : 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                }`}
              >
                {quotaState.quotaStatus}
              </span>
            )}
            {(quotaState?.pausedJobsCount || 0) > 0 && (
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
            )}
          </button>
        </div>

        {onOpenAiLibrary && (
          <button
            type="button"
            onClick={onOpenAiLibrary}
            className="px-3 py-1.5 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-heading)] flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{language === 'bn' ? 'AI MCQ লাইব্রেরি' : 'AI MCQ Library'}</span>
          </button>
        )}
      </div>

      {activeSubTab === 'monitor' ? (
        <GeminiUsageMonitor
          onOpenLibrary={onOpenAiLibrary}
          onOpenGenerator={() => setActiveSubTab('generator')}
        />
      ) : (
        <>
          {/* Quota alert notice if quota is non-available */}
          {quotaState &&
            (quotaState.quotaStatus === 'QUOTA_EXCEEDED' ||
              quotaState.quotaStatus === 'WAITING_FOR_RESET' ||
              (quotaState.pausedJobsCount || 0) > 0) && (
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>
                    {language === 'bn'
                      ? `Gemini কোটা সংক্রান্ত অবস্থা: ${quotaState.quotaStatus} (${
                          quotaState.pausedJobsCount || 0
                        }টি জব সাময়িকভাবে পজ আছে)`
                      : `Gemini Quota Notice: ${quotaState.quotaStatus} (${
                          quotaState.pausedJobsCount || 0
                        } paused jobs)`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('monitor')}
                  className="text-amber-700 dark:text-amber-300 font-bold hover:underline shrink-0 cursor-pointer"
                >
                  {language === 'bn' ? 'মনিটর দেখুন →' : 'View Monitor →'}
                </button>
              </div>
            )}

          {/* Header Banner */}
          <AnimatedView>
            <div className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-[var(--brand-primary)]/15 text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                  <Sparkles className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="nx-h2 text-[var(--text-heading)]">
                    {language === 'bn'
                      ? 'Gemini AI MCQ জেনারেটর (সেন্ট্রাল ব্যাংক)'
                      : 'Gemini AI MCQ Generator'}
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                    {language === 'bn'
                      ? 'Google Drive, Slides, Docs বা PDF স্লাইড থেকে সম্পূর্ণ সোর্স-নির্ভর ৫০–১০০টি MCQ তৈরি করে ডুপ্লিকেট ফিল্টারসহ সরাসরি Central MCQ Bank-এ সেভ করুন।'
                      : 'Generate 50–100 source-grounded MCQs from Google Drive Slides, PDFs, or Docs and save them directly to Central MCQ Bank with duplicate prevention.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={loadCatalog}
                  disabled={isLoadingCatalog}
                  className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingCatalog ? 'animate-spin' : ''}`} />
                  <span>{language === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
                </button>
              </div>
            </div>
          </AnimatedView>

      {/* Private Google Drive Authorization Bar */}
      <AnimatedView staggerIndex={1}>
        <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                driveConn.connected
                  ? 'bg-emerald-500/15 text-emerald-600'
                  : 'bg-amber-500/15 text-amber-600'
              }`}
            >
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-bold text-[var(--text-heading)]">
                {driveConn.connected
                  ? language === 'bn'
                    ? `Google Drive সংযুক্ত (${driveConn.email || 'Authorized'})`
                    : `Google Drive Connected (${driveConn.email || 'Authorized'})`
                  : language === 'bn'
                  ? 'Private Google Drive ফাইল অ্যাক্সেস (ঐচ্ছিক)'
                  : 'Private Google Drive Access (Optional)'}
              </p>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                {language === 'bn'
                  ? 'পাবলিক ("Anyone with the link → Viewer") লিংক সরাসরি কাজ করে। প্রাইভেট Drive ফাইলের জন্য আপনার Google অ্যাকাউন্ট দিয়ে অনুমোদন দিন।'
                  : 'Public ("Anyone with the link → Viewer") links work directly. Connect Google Drive to read authorized private Drive files.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {driveConn.connected ? (
              <button
                type="button"
                onClick={disconnectGoogleDriveToken}
                className="px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>{language === 'bn' ? 'ডিসকানেক্ট' : 'Disconnect'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConnectDrive}
                disabled={isConnectingDrive}
                className="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-[var(--border-color)] text-[var(--text-heading)] text-xs font-bold flex items-center gap-2 cursor-pointer shadow-xs disabled:opacity-60"
              >
                {isConnectingDrive ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <svg className="w-4 h-4" viewBox="0 0 48 48" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                )}
                <span>
                  {language === 'bn' ? 'Google Drive সংযুক্ত করুন' : 'Sign in with Google'}
                </span>
              </button>
            )}
          </div>
        </div>
      </AnimatedView>

      {/* Main Generator Form */}
      <AnimatedView staggerIndex={2}>
        <form
          onSubmit={handleSubmitJob}
          className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-5"
        >
          {/* 1. Google Drive / Slide URL + Verify Button */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>
                {language === 'bn'
                  ? 'Google Drive / Google Slides / PDF / Docs লিংক *'
                  : 'Google Drive / Slides / PDF / Docs URL *'}
              </span>
            </label>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="url"
                required
                value={sourceUrl}
                onChange={(e) => {
                  setSourceUrl(e.target.value);
                  setProbeResult(null);
                }}
                placeholder="https://drive.google.com/file/d/... অথবা https://docs.google.com/presentation/d/..."
                className="flex-1 px-4 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              />
              <button
                type="button"
                onClick={handleVerifySource}
                disabled={isVerifyingUrl || !sourceUrl.trim() || !clientUrlValidation.valid}
                className="px-4 py-2.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-heading)] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shrink-0"
              >
                {isVerifyingUrl ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                )}
                <span>{language === 'bn' ? 'অ্যাক্সেস যাচাই করুন' : 'Verify Access'}</span>
              </button>
            </div>

            {sourceUrl.trim() && !clientUrlValidation.valid && (
              <p className="text-[11px] text-rose-500 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{clientUrlValidation.error}</span>
              </p>
            )}

            {probeResult && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                  probeResult.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
                }`}
              >
                {probeResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5">
                  {probeResult.ok && probeResult.probe ? (
                    <>
                      <p className="font-bold">
                        {probeResult.probe.fileName || 'File Verified'}
                      </p>
                      <p className="text-[11px] opacity-90">
                        Type: {probeResult.probe.sourceType} | Mode:{' '}
                        {probeResult.probe.accessMode.toUpperCase()}
                        {probeResult.probe.fileSize
                          ? ` | Size: ${(probeResult.probe.fileSize / (1024 * 1024)).toFixed(2)} MB`
                          : ''}
                      </p>
                    </>
                  ) : (
                    <p className="font-medium">{probeResult.error}</p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 2. Global Subject & Chapter Selection */}
          {subjects.length === 0 && !isLoadingCatalog ? (
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start gap-2.5 text-amber-700 dark:text-amber-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  {language === 'bn'
                    ? 'Global Subject তালিকা খালি রয়েছে। প্রথমে Central MCQ Bank থেকে অন্তত একটি সাবজেক্ট ও অধ্যায় যুক্ত করুন।'
                    : 'No Global Subjects found in mcqSubjects. Add or import at least one Subject & Chapter in Central MCQ Bank first.'}
                </span>
              </div>
              {onOpenCentralBank && (
                <button
                  type="button"
                  onClick={onOpenCentralBank}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold shrink-0 cursor-pointer"
                >
                  {language === 'bn' ? 'Central MCQ Bank খুলুন' : 'Open Central Bank'}
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-purple-500" />
                  <span>
                    {language === 'bn' ? 'গ্লোবাল বিষয় (Global Subject) *' : 'Global Subject *'}
                  </span>
                </label>
                <select
                  required
                  value={globalSubjectId}
                  onChange={(e) => {
                    setGlobalSubjectId(e.target.value);
                    setGlobalChapterId('');
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                >
                  <option value="">
                    {language === 'bn' ? '-- বিষয় নির্বাচন করুন --' : '-- Select Subject --'}
                  </option>
                  {subjects.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-emerald-500" />
                  <span>
                    {language === 'bn' ? 'গ্লোবাল অধ্যায় (Global Chapter) *' : 'Global Chapter *'}
                  </span>
                </label>
                <select
                  required
                  disabled={!globalSubjectId}
                  value={globalChapterId}
                  onChange={(e) => setGlobalChapterId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)] disabled:opacity-50"
                >
                  <option value="">
                    {globalSubjectId
                      ? filteredChapters.length > 0
                        ? language === 'bn'
                          ? '-- অধ্যায় নির্বাচন করুন --'
                          : '-- Select Chapter --'
                        : language === 'bn'
                        ? 'এই বিষয়ে কোনো অধ্যায় নেই'
                        : 'No chapters under this subject'
                      : language === 'bn'
                      ? 'প্রথমে বিষয় নির্বাচন করুন'
                      : 'Select subject first'}
                  </option>
                  {filteredChapters.map((chap) => (
                    <option key={chap.id} value={chap.id}>
                      {chap.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* 3. Target MCQ Count (50–100) + Optional Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-[var(--text-heading)] block">
                {language === 'bn'
                  ? `লক্ষ্য প্রশ্ন সংখ্যা (${MIN_AI_MCQ_TARGET_COUNT}–${MAX_AI_MCQ_TARGET_COUNT})`
                  : `Target MCQs (${MIN_AI_MCQ_TARGET_COUNT}–${MAX_AI_MCQ_TARGET_COUNT})`}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={MIN_AI_MCQ_TARGET_COUNT}
                  max={MAX_AI_MCQ_TARGET_COUNT}
                  value={targetCount}
                  onChange={(e) => setTargetCount(Number(e.target.value))}
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>
              <div className="flex gap-1.5 pt-1">
                {[50, 75, 100].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTargetCount(preset)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer border ${
                      targetCount === preset
                        ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)]'
                        : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border-[var(--border-color)]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--text-secondary)] block">
                {language === 'bn' ? 'বোর্ড (ঐচ্ছিক)' : 'Board (Optional)'}
              </label>
              <input
                type="text"
                value={board}
                onChange={(e) => setBoard(e.target.value)}
                placeholder="e.g. Dhaka / All Board"
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--text-secondary)] block">
                {language === 'bn' ? 'সাল (ঐচ্ছিক)' : 'Year (Optional)'}
              </label>
              <input
                type="text"
                value={year}
                onChange={(e) => setYear(e.target.value)}
                placeholder="e.g. 2025"
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--text-secondary)] block">
                {language === 'bn' ? 'গুরুত্ব (ঐচ্ছিক)' : 'Importance (Optional)'}
              </label>
              <select
                value={importance}
                onChange={(e) => setImportance(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              >
                <option value="">Normal</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[var(--border-color)]">
            <p className="text-[11px] text-[var(--text-secondary)]">
              {language === 'bn'
                ? 'কনটেন্ট কম হলে Gemini অতিরিক্ত বা মনগড়া প্রশ্ন তৈরি করবে না এবং কেবল ইউনিক প্রশ্নগুলো Central MCQ Bank-এ সেভ হবে।'
                : 'If slide content is limited, Gemini generates only genuinely supported unique MCQs without inventing facts.'}
            </p>

            <button
              type="submit"
              disabled={isSubmitting || !clientUrlValidation.valid || !globalSubjectId || !globalChapterId}
              className="px-6 py-3 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer shadow-md disabled:opacity-50 shrink-0"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>
                {isSubmitting
                  ? language === 'bn'
                    ? 'জব শুরু হচ্ছে...'
                    : 'Submitting Job...'
                  : language === 'bn'
                  ? 'AI MCQ তৈরি ও সেভ করুন'
                  : 'Generate & Save MCQs'}
              </span>
            </button>
          </div>
        </form>
      </AnimatedView>

      {/* Live Job Progress Card */}
      {activeJob && (
        <AnimatedView staggerIndex={3}>
          <div className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                {(activeJob.status === 'pending' || activeJob.status === 'processing') && (
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--brand-primary)]" />
                )}
                {activeJob.status === 'completed' && (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                )}
                {(activeJob.status === 'completed_with_warnings' || activeJob.status === 'failed') && (
                  <AlertCircle
                    className={`w-4 h-4 ${
                      activeJob.status === 'failed' ? 'text-rose-500' : 'text-amber-500'
                    }`}
                  />
                )}
                <h3 className="nx-card-title text-[var(--text-heading)]">
                  {activeJob.sourceFileName}
                </h3>
              </div>

              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                  activeJob.status === 'completed'
                    ? 'bg-emerald-500/15 text-emerald-600'
                    : activeJob.status === 'completed_with_warnings'
                    ? 'bg-amber-500/15 text-amber-600'
                    : activeJob.status === 'paused_quota'
                    ? 'bg-amber-500/20 text-amber-600 animate-pulse'
                    : activeJob.status === 'needs_admin_action'
                    ? 'bg-purple-500/15 text-purple-600'
                    : activeJob.status === 'failed'
                    ? 'bg-rose-500/15 text-rose-600'
                    : 'bg-blue-500/15 text-blue-600'
                }`}
              >
                {activeJob.status.replace(/_/g, ' ')}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
              <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]">
                <p className="text-[11px] text-[var(--text-secondary)]">Target</p>
                <p className="font-bold text-[var(--text-heading)]">{activeJob.targetCount}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]">
                <p className="text-[11px] text-[var(--text-secondary)]">Generated</p>
                <p className="font-bold text-[var(--text-heading)]">{activeJob.generatedCount}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-500/10">
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">Saved</p>
                <p className="font-bold text-emerald-600">{activeJob.savedCount}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-500/10">
                <p className="text-[11px] text-amber-700 dark:text-amber-300">Duplicate</p>
                <p className="font-bold text-amber-600">{activeJob.duplicateCount}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-rose-500/10">
                <p className="text-[11px] text-rose-700 dark:text-rose-300">Rejected</p>
                <p className="font-bold text-rose-600">{activeJob.rejectedCount}</p>
              </div>
            </div>

            {activeJob.status === 'paused_quota' && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{activeJob.quotaPauseReason || 'কোটা শেষ হওয়ায় সাময়িকভাবে পজ করা হয়েছে।'}</span>
                </p>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  বর্তমান অগ্রগতি অক্ষত রয়েছে (পাস #{activeJob.currentPass || 1})। কোটা রিসেট হওয়া মাত্র স্বয়ংক্রিয়ভাবে পুনরায় চলবে।
                </p>
              </div>
            )}

            {activeJob.errorDetails && activeJob.status !== 'paused_quota' && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-600">
                {activeJob.errorDetails}
              </div>
            )}

            {activeJob.warnings && activeJob.warnings.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                {activeJob.warnings.map((w, idx) => (
                  <p key={idx}>• {w}</p>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
              <span>Job ID: {activeJob.jobId}</span>
              <div className="flex items-center gap-3">
                <a
                  href={activeJob.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--brand-primary)] hover:underline flex items-center gap-1 font-semibold"
                >
                  <span>Source Link</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
                {onOpenAiLibrary && (
                  <button
                    type="button"
                    onClick={onOpenAiLibrary}
                    className="text-[var(--brand-primary)] font-bold hover:underline cursor-pointer"
                  >
                    {language === 'bn' ? 'AI Library-তে দেখুন →' : 'View in AI Library →'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </AnimatedView>
      )}
        </>
      )}
    </div>
  );
};
