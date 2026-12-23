import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  getCentralMcqChapters,
  getCentralMcqSubjects,
} from '../../lib/centralMcqService';
import {
  ensureAutoBackfillApi,
  fetchAutoMcqDashboardApi,
  recalculateChapterTargetsApi,
  retryAiMcqGenerationJobApi,
  retryAllFailedAiMcqJobsApi,
  subscribeAiMcqGenerationJobs,
  subscribeChapterMcqTargets,
  subscribeMcqAutoBackfillState,
} from '../../lib/aiMcqJobService';
import type {
  AiMcqGenerationJob,
  AiMcqJobStatus,
  ChapterMcqTargetRecord,
  ChapterMcqTargetStatus,
  McqAutoBackfillState,
  McqChapter,
  McqSubject,
} from '../../types';
import {
  AlertCircle,
  BarChart3,
  Bot,
  CheckCircle2,
  Clock,
  Database,
  ExternalLink,
  Eye,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Target,
  X,
} from 'lucide-react';

interface AdminAiMcqLibraryTabProps {
  onOpenGenerator?: () => void;
}

export const AdminAiMcqLibraryTab: React.FC<AdminAiMcqLibraryTabProps> = ({
  onOpenGenerator,
}) => {
  const { language } = useLanguage();
  const { showToast } = useApp();

  const [activeView, setActiveView] = useState<'chapters' | 'jobs'>('chapters');
  const [jobs, setJobs] = useState<AiMcqGenerationJob[]>([]);
  const [chapterTargets, setChapterTargets] = useState<ChapterMcqTargetRecord[]>([]);
  const [backfillState, setBackfillState] = useState<McqAutoBackfillState | null>(null);
  const [subjects, setSubjects] = useState<McqSubject[]>([]);
  const [chapters, setChapters] = useState<McqChapter[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRescanning, setIsRescanning] = useState<boolean>(false);
  const [isRecalculating, setIsRecalculating] = useState<boolean>(false);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [isRetryingAllFailed, setIsRetryingAllFailed] = useState<boolean>(false);
  const [retryingChapterId, setRetryingChapterId] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<AiMcqGenerationJob | null>(null);

  // Filters for Jobs & Chapters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | AiMcqJobStatus>('all');
  const [targetStatusFilter, setTargetStatusFilter] = useState<'all' | ChapterMcqTargetStatus>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [chapterFilter, setChapterFilter] = useState<string>('all');

  const refreshAll = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const [dashboard, subs, chaps] = await Promise.all([
        fetchAutoMcqDashboardApi(),
        getCentralMcqSubjects(),
        getCentralMcqChapters(),
      ]);
      setJobs(dashboard.jobs);
      setChapterTargets(dashboard.chapterTargets);
      setBackfillState(dashboard.backfillState);
      setSubjects(subs);
      setChapters(chaps);
    } catch (err: any) {
      if (!silent) {
        showToast(err?.message || 'AI ড্যাশবোর্ড লোড করতে সমস্যা হয়েছে।', 'error');
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useEffect(() => {
    void refreshAll(false);
    void ensureAutoBackfillApi(false).then((res) => {
      if (res.ok && res.backfillState) {
        setBackfillState(res.backfillState);
      }
    }).catch(() => {});

    const unsubJobs = subscribeAiMcqGenerationJobs(
      (liveJobs) => {
        if (liveJobs.length > 0) setJobs(liveJobs);
        setIsLoading(false);
      },
      () => {}
    );
    const unsubTargets = subscribeChapterMcqTargets(
      (liveTargets) => {
        if (liveTargets.length > 0) setChapterTargets(liveTargets);
      },
      () => {}
    );
    const unsubBackfill = subscribeMcqAutoBackfillState(
      (liveState) => {
        if (liveState) setBackfillState(liveState);
      },
      () => {}
    );

    return () => {
      unsubJobs();
      unsubTargets();
      unsubBackfill();
    };
  }, []);

  const hasActiveJobsOrScan = useMemo(
    () =>
      backfillState?.status === 'scanning' ||
      jobs.some((j) => j.status === 'pending' || j.status === 'processing'),
    [jobs, backfillState?.status]
  );

  useEffect(() => {
    if (!hasActiveJobsOrScan) return;
    const timer = window.setInterval(() => {
      void refreshAll(true);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [hasActiveJobsOrScan]);

  const filteredChapters = useMemo(() => {
    if (subjectFilter === 'all') return chapters;
    return chapters.filter((c) => c.subjectId === subjectFilter);
  }, [chapters, subjectFilter]);

  const getSubjectName = (id: string, fallback?: string) => {
    return subjects.find((s) => s.id === id)?.name || fallback || id;
  };

  const getChapterName = (id: string, fallback?: string) => {
    return chapters.find((c) => c.id === id)?.name || fallback || id;
  };

  const filteredChapterTargets = useMemo(() => {
    return chapterTargets.filter((target) => {
      if (targetStatusFilter !== 'all' && target.status !== targetStatusFilter) return false;
      if (subjectFilter !== 'all' && target.globalSubjectId !== subjectFilter) return false;
      if (chapterFilter !== 'all' && target.globalChapterId !== chapterFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const subName = (target.globalSubjectName || getSubjectName(target.globalSubjectId)).toLowerCase();
        const chapName = (target.globalChapterName || getChapterName(target.globalChapterId)).toLowerCase();
        if (!subName.includes(q) && !chapName.includes(q)) return false;
      }
      return true;
    });
  }, [chapterTargets, targetStatusFilter, subjectFilter, chapterFilter, searchQuery, subjects, chapters]);

  const filteredJobs = useMemo(() => {
    return jobs.filter((job) => {
      if (statusFilter !== 'all' && job.status !== statusFilter) return false;
      if (subjectFilter !== 'all' && job.globalSubjectId !== subjectFilter) return false;
      if (chapterFilter !== 'all' && job.globalChapterId !== chapterFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const subName = getSubjectName(job.globalSubjectId, job.globalSubjectName).toLowerCase();
        const chapName = getChapterName(job.globalChapterId, job.globalChapterName).toLowerCase();
        if (
          !(job.sourceFileName || '').toLowerCase().includes(q) &&
          !(job.lectureTitle || '').toLowerCase().includes(q) &&
          !(job.jobId || '').toLowerCase().includes(q) &&
          !(job.sourceUrl || '').toLowerCase().includes(q) &&
          !subName.includes(q) &&
          !chapName.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [jobs, statusFilter, subjectFilter, chapterFilter, searchQuery, subjects, chapters]);

  const stats = useMemo(() => {
    const reached100 = chapterTargets.filter((c) => c.status === 'TARGET_REACHED').length;
    const totalChaptersTracked = chapterTargets.length;
    const totalSavedUnique = chapterTargets.reduce((acc, c) => acc + (c.totalUniqueCount || 0), 0);
    return {
      totalChaptersTracked,
      reached100,
      totalSavedUnique,
      totalJobs: jobs.length,
      activeJobs: jobs.filter((j) => j.status === 'pending' || j.status === 'processing').length,
      failedJobs: jobs.filter((j) => j.status === 'failed' || j.status === 'needs_admin_action').length,
      totalSavedMcqs: jobs.reduce((acc, j) => acc + (Number(j.savedCount) || 0), 0),
    };
  }, [jobs, chapterTargets]);

  const handleForceRescan = async () => {
    setIsRescanning(true);
    try {
      const res = await ensureAutoBackfillApi(true);
      if (!res.ok) {
        showToast(res.error || 'অটো ব্যাকফিল স্ক্যান ব্যর্থ হয়েছে।', 'error');
        return;
      }
      if (res.backfillState) setBackfillState(res.backfillState);
      showToast(
        language === 'bn'
          ? 'কোর্স লাইব্রেরি স্ক্যান ও অটো জেনারেশন সম্পন্ন হয়েছে।'
          : 'Course library rescan & auto generation completed.',
        'success'
      );
      await refreshAll(true);
    } catch (err: any) {
      showToast(err?.message || 'Rescan error', 'error');
    } finally {
      setIsRescanning(false);
    }
  };

  const handleRecalculateTargets = async () => {
    setIsRecalculating(true);
    try {
      const res = await recalculateChapterTargetsApi();
      if (!res.ok) {
        showToast(res.error || 'রি-ক্যালকুলেট করা যায়নি।', 'error');
        return;
      }
      if (res.updatedChapters) setChapterTargets(res.updatedChapters);
      showToast(
        language === 'bn'
          ? 'সব অধ্যায়ের ১০০ MCQ টার্গেট আপডেট হয়েছে।'
          : 'All chapter 100-MCQ targets recalculated.',
        'success'
      );
      await refreshAll(true);
    } catch (err: any) {
      showToast(err?.message || 'Recalculation error', 'error');
    } finally {
      setIsRecalculating(false);
    }
  };

  const handleRetryJob = async (job: AiMcqGenerationJob) => {
    setRetryingJobId(job.jobId);
    try {
      const res = await retryAiMcqGenerationJobApi(job.jobId);
      if (!res.ok) {
        showToast(res.error || 'জব পুনরায় চালু করা যায়নি।', 'error');
        return;
      }
      showToast(
        language === 'bn'
          ? 'ব্যর্থ জবটি পুনরায় কিউতে যোগ হয়েছে।'
          : 'Failed job queued for retry.',
        'success'
      );
      await refreshAll(true);
    } catch (err: any) {
      showToast(err?.message || 'Retry failed.', 'error');
    } finally {
      setRetryingJobId(null);
    }
  };

  const handleRetryAllFailed = async (globalChapterId?: string) => {
    if (globalChapterId) {
      setRetryingChapterId(globalChapterId);
    } else {
      setIsRetryingAllFailed(true);
    }
    try {
      const res = await retryAllFailedAiMcqJobsApi(globalChapterId);
      if (!res.ok) {
        showToast(res.error || 'ব্যর্থ জবগুলো পুনরায় চালু করা যায়নি।', 'error');
        return;
      }

      if (res.retriedCount === 0 && res.completedTargetCount === 0 && res.skippedCount === 0) {
        showToast(
          language === 'bn'
            ? 'রিট্রাই করার মতো কোনো ব্যর্থ জব পাওয়া যায়নি।'
            : 'No failed jobs found to retry.',
          'info'
        );
      } else {
        const msgBn = `${res.retriedCount}টি ব্যর্থ জব পুনরায় কিউতে যোগ হয়েছে${
          res.completedTargetCount > 0 ? `, ${res.completedTargetCount}টি অধ্যায়ের ১০০ পূর্ণ থাকায় সম্পন্ন হয়েছে` : ''
        }${res.skippedCount > 0 ? `, ${res.skippedCount}টি স্লাইড অ্যাক্সেস সমস্যার কারণে স্কিপ হয়েছে` : ''}।`;
        const msgEn = `Queued ${res.retriedCount} failed job(s)${
          res.completedTargetCount > 0 ? `, marked ${res.completedTargetCount} at 100-MCQ cap` : ''
        }${res.skippedCount > 0 ? `, skipped ${res.skippedCount} unreachable source(s)` : ''}.`;

        showToast(language === 'bn' ? msgBn : msgEn, res.retriedCount > 0 || res.completedTargetCount > 0 ? 'success' : 'error');
      }

      await refreshAll(true);
    } catch (err: any) {
      showToast(err?.message || 'Bulk retry failed.', 'error');
    } finally {
      if (globalChapterId) {
        setRetryingChapterId(null);
      } else {
        setIsRetryingAllFailed(false);
      }
    }
  };

  const renderStatusBadge = (status: AiMcqJobStatus) => {
    if (status === 'completed') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-600 flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3" />
          <span>Completed</span>
        </span>
      );
    }
    if (status === 'completed_with_warnings') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-600 flex items-center gap-1">
          <AlertCircle className="w-3 h-3" />
          <span>With Warnings</span>
        </span>
      );
    }
    if (status === 'failed') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/15 text-rose-600 flex items-center gap-1">
          <AlertCircle className="w-3 h-3" />
          <span>Failed</span>
        </span>
      );
    }
    if (status === 'processing') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/15 text-blue-600 flex items-center gap-1">
          <Loader2 className="w-3 h-3 animate-spin" />
          <span>Processing</span>
        </span>
      );
    }
    if (status === 'paused_quota') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-600 flex items-center gap-1 animate-pulse">
          <Clock className="w-3 h-3" />
          <span>Paused (Quota)</span>
        </span>
      );
    }
    if (status === 'needs_admin_action') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-500/15 text-purple-600 flex items-center gap-1">
          <AlertCircle className="w-3 h-3" />
          <span>Needs Admin Action</span>
        </span>
      );
    }
    return (
      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-500/15 text-slate-600 dark:text-slate-300 flex items-center gap-1">
        <Clock className="w-3 h-3" />
        <span>Pending</span>
      </span>
    );
  };

  const renderTargetStatusBadge = (status: ChapterMcqTargetStatus) => {
    switch (status) {
      case 'TARGET_REACHED':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-600 flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3" />
            <span>TARGET REACHED (100)</span>
          </span>
        );
      case 'PROCESSING':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/15 text-blue-600 flex items-center gap-1">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>PROCESSING</span>
          </span>
        );
      case 'INSUFFICIENT_SOURCE_CONTENT':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-600 flex items-center gap-1">
            <AlertCircle className="w-3 h-3" />
            <span>INSUFFICIENT CONTENT</span>
          </span>
        );
      case 'WAITING_FOR_NEW_SLIDES':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-500/15 text-indigo-600 flex items-center gap-1">
            <Clock className="w-3 h-3" />
            <span>WAITING FOR SLIDES</span>
          </span>
        );
      case 'FAILED':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-500/15 text-rose-600 flex items-center gap-1">
            <AlertCircle className="w-3 h-3" />
            <span>FAILED</span>
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-500/15 text-slate-600 dark:text-slate-300 flex items-center gap-1">
            <Clock className="w-3 h-3" />
            <span>NOT STARTED</span>
          </span>
        );
    }
  };

  const renderTriggerBadge = (mode?: AiMcqGenerationJob['triggerMode']) => {
    if (mode === 'auto_backfill') {
      return (
        <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
          Auto Backfill
        </span>
      );
    }
    if (mode === 'auto_lecture') {
      return (
        <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-teal-500/15 text-teal-600 dark:text-teal-300">
          Auto Lecture
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-500/15 text-slate-600 dark:text-slate-300">
        Manual
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Automatic Backfill Status Banner */}
      <AnimatedView>
        <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] bg-gradient-to-br from-blue-500/5 via-transparent to-emerald-500/5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[var(--brand-primary)]/15 text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                {backfillState?.status === 'scanning' || isRescanning ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Bot className="w-5 h-5" />
                )}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="nx-card-title text-[var(--text-heading)]">
                    {language === 'bn'
                      ? 'স্বয়ংক্রিয় লেকচার স্লাইড → ১০০ MCQ অটোমেশন'
                      : 'Automatic Slide Discovery & 100-MCQ Engine'}
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                      backfillState?.status === 'scanning'
                        ? 'bg-blue-500/15 text-blue-600'
                        : backfillState?.status === 'failed'
                        ? 'bg-rose-500/15 text-rose-600'
                        : 'bg-emerald-500/15 text-emerald-600'
                    }`}
                  >
                    {backfillState?.status || 'ready'}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  {language === 'bn'
                    ? 'কোর্সে নতুন স্লাইড যুক্ত হলে বা JSON ইমপোর্ট হলে প্রতি অধ্যায়ে ১০০টি ইউনিক MCQ পূর্ণ না হওয়া পর্যন্ত স্বয়ংক্রিয়ভাবে চলবে।'
                    : 'Automatically discovers lecture slides across courses and generates unique batches until each Global Chapter reaches 100 MCQs.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleForceRescan()}
                disabled={isRescanning || backfillState?.status === 'scanning'}
                className="px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRescanning ? 'animate-spin' : ''}`} />
                <span>{language === 'bn' ? 'লাইব্রেরি রিস্ক্যান' : 'Rescan Library'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRecalculateTargets()}
                disabled={isRecalculating}
                className="px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Target className={`w-3.5 h-3.5 ${isRecalculating ? 'animate-spin' : ''}`} />
                <span>{language === 'bn' ? 'টার্গেট আপডেট' : 'Recalculate'}</span>
              </button>
            </div>
          </div>

          {backfillState && (
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-2 border-t border-[var(--border-color)] text-[11px]">
              <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <span className="text-[var(--text-secondary)] block">Courses Scanned</span>
                <span className="font-bold text-[var(--text-heading)]">
                  {backfillState.scannedCourses} / {backfillState.totalCourses}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <span className="text-[var(--text-secondary)] block">Lectures</span>
                <span className="font-bold text-[var(--text-heading)]">
                  {backfillState.totalLectures}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <span className="text-[var(--text-secondary)] block">Eligible Slides</span>
                <span className="font-bold text-blue-600">{backfillState.eligibleSlidesFound}</span>
              </div>
              <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <span className="text-[var(--text-secondary)] block">Jobs Created</span>
                <span className="font-bold text-emerald-600">{backfillState.jobsCreated}</span>
              </div>
              <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <span className="text-[var(--text-secondary)] block">100+ Skipped</span>
                <span className="font-bold text-[var(--text-heading)]">
                  {backfillState.skippedCompletedChapters}
                </span>
              </div>
              <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <span className="text-[var(--text-secondary)] block">Slides Processed</span>
                <span className="font-bold text-[var(--text-heading)]">
                  {backfillState.skippedAlreadyProcessedSlides}
                </span>
              </div>
            </div>
          )}

          {backfillState?.lastError && (
            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-600">
              {backfillState.lastError}
            </div>
          )}
        </div>
      </AnimatedView>

      {/* Stats Summary */}
      <AnimatedView staggerIndex={1}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
              <Target className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                {language === 'bn' ? '১০০ পূর্ণ অধ্যায়' : 'Chapters at 100'}
              </p>
              <h3 className="text-lg font-bold text-[var(--text-heading)]">
                {stats.reached100} / {stats.totalChaptersTracked}
              </h3>
            </div>
          </div>

          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                {language === 'bn' ? 'সেন্ট্রাল ইউনিক MCQ' : 'Unique Bank Total'}
              </p>
              <h3 className="text-lg font-bold text-[var(--text-heading)]">
                {stats.totalSavedUnique}
              </h3>
            </div>
          </div>

          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center">
              <Loader2 className={`w-5 h-5 ${stats.activeJobs > 0 ? 'animate-spin' : ''}`} />
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                {language === 'bn' ? 'চলমান জব' : 'Active Queue'}
              </p>
              <h3 className="text-lg font-bold text-[var(--text-heading)]">{stats.activeJobs}</h3>
            </div>
          </div>

          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[var(--text-secondary)]">
                  {language === 'bn' ? 'ব্যর্থ জব' : 'Failed Jobs'}
                </p>
                <h3 className="text-lg font-bold text-[var(--text-heading)]">{stats.failedJobs}</h3>
              </div>
            </div>
            {stats.failedJobs > 0 && (
              <button
                type="button"
                onClick={() => void handleRetryAllFailed()}
                disabled={isRetryingAllFailed}
                title={language === 'bn' ? 'এক ক্লিকে সব ব্যর্থ জব রিট্রাই করুন' : 'Retry all failed jobs in one click'}
                className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shadow-xs disabled:opacity-50 shrink-0"
              >
                {isRetryingAllFailed ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                <span>{language === 'bn' ? 'সব রিট্রাই' : 'Retry All'}</span>
              </button>
            )}
          </div>
        </div>
      </AnimatedView>

      {/* Sub-View Switcher + Filters */}
      <AnimatedView staggerIndex={2}>
        <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex p-1 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] self-start">
              <button
                type="button"
                onClick={() => setActiveView('chapters')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeView === 'chapters'
                    ? 'btn-nexora-primary text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-heading)]'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>
                  {language === 'bn'
                    ? `অধ্যায়ভিত্তিক ১০০ MCQ (${chapterTargets.length})`
                    : `Chapter Progress (${chapterTargets.length})`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveView('jobs')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeView === 'jobs'
                    ? 'btn-nexora-primary text-white shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-heading)]'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>
                  {language === 'bn'
                    ? `AI জব ইতিহাস (${jobs.length})`
                    : `AI Job Queue (${jobs.length})`}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {stats.failedJobs > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRetryAllFailed()}
                  disabled={isRetryingAllFailed}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
                >
                  {isRetryingAllFailed ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {language === 'bn'
                      ? `সব ব্যর্থ জব রিট্রাই (${stats.failedJobs})`
                      : `Retry All Failed (${stats.failedJobs})`}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void refreshAll(false)}
                disabled={isLoading}
                className="px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                <span>{language === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
              </button>
              {onOpenGenerator && (
                <button
                  type="button"
                  onClick={onOpenGenerator}
                  className="px-4 py-2 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'ম্যানুয়াল AI' : 'Manual AI'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-secondary)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  language === 'bn'
                    ? 'অধ্যায়, বিষয় বা ফাইল খুঁজুন...'
                    : 'Search chapter, subject, or file...'
                }
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              />
            </div>

            {activeView === 'chapters' ? (
              <select
                value={targetStatusFilter}
                onChange={(e) => setTargetStatusFilter(e.target.value as any)}
                className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              >
                <option value="all">{language === 'bn' ? 'সকল অধ্যায় স্ট্যাটাস' : 'All Target Statuses'}</option>
                <option value="PROCESSING">PROCESSING</option>
                <option value="TARGET_REACHED">TARGET REACHED (100)</option>
                <option value="INSUFFICIENT_SOURCE_CONTENT">INSUFFICIENT CONTENT</option>
                <option value="WAITING_FOR_NEW_SLIDES">WAITING FOR NEW SLIDES</option>
                <option value="FAILED">FAILED</option>
                <option value="NOT_STARTED">NOT STARTED</option>
              </select>
            ) : (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              >
                <option value="all">{language === 'bn' ? 'সকল জব স্ট্যাটাস' : 'All Job Statuses'}</option>
                <option value="pending">Pending</option>
                <option value="processing">Processing</option>
                <option value="paused_quota">Paused (Quota)</option>
                <option value="needs_admin_action">Needs Admin Action</option>
                <option value="completed">Completed</option>
                <option value="completed_with_warnings">Completed with Warnings</option>
                <option value="failed">Failed</option>
              </select>
            )}

            <select
              value={subjectFilter}
              onChange={(e) => {
                setSubjectFilter(e.target.value);
                setChapterFilter('all');
              }}
              className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
            >
              <option value="all">{language === 'bn' ? 'সকল বিষয়' : 'All Subjects'}</option>
              {subjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                </option>
              ))}
            </select>

            <select
              value={chapterFilter}
              onChange={(e) => setChapterFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
            >
              <option value="all">{language === 'bn' ? 'সকল অধ্যায়' : 'All Chapters'}</option>
              {filteredChapters.map((chap) => (
                <option key={chap.id} value={chap.id}>
                  {chap.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </AnimatedView>

      {/* Main Content */}
      <AnimatedView staggerIndex={3}>
        {activeView === 'chapters' ? (
          isLoading && chapterTargets.length === 0 ? (
            <div className="p-12 text-center text-[var(--text-secondary)]">
              <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-2 text-[var(--brand-primary)]" />
              <p className="text-xs">
                {language === 'bn' ? 'অধ্যায়ভিত্তিক ১০০ MCQ প্রোগ্রেস লোড হচ্ছে...' : 'Loading chapter targets...'}
              </p>
            </div>
          ) : filteredChapterTargets.length === 0 ? (
            <div className="p-12 text-center rounded-3xl glass-panel border border-[var(--border-color)] text-[var(--text-secondary)] space-y-2">
              <Target className="w-10 h-10 mx-auto opacity-40" />
              <p className="text-sm font-semibold">
                {language === 'bn'
                  ? 'কোনো অধ্যায়ের প্রোগ্রেস পাওয়া যায়নি'
                  : 'No chapter progress records found'}
              </p>
              <p className="text-xs opacity-80">
                {language === 'bn'
                  ? 'কোর্স স্ক্যান করতে "লাইব্রেরি রিস্ক্যান" বাটনে ক্লিক করুন।'
                  : 'Click "Rescan Library" above to discover existing courses and chapters.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredChapterTargets.map((target) => {
                const pct = Math.min(100, Math.round(((target.totalUniqueCount || 0) / (target.targetCount || 100)) * 100));
                return (
                  <div
                    key={target.globalChapterId}
                    className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400">
                            {target.globalSubjectName || getSubjectName(target.globalSubjectId)}
                          </span>
                          <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)]">
                            {target.globalChapterName || getChapterName(target.globalChapterId)}
                          </h4>
                          {renderTargetStatusBadge(target.status)}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-xs font-bold shrink-0">
                        <span className="text-[var(--text-heading)]">
                          {target.totalUniqueCount} / {target.targetCount}
                        </span>
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded-md ${
                            target.remainingCount === 0
                              ? 'bg-emerald-500/15 text-emerald-600'
                              : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {target.remainingCount === 0
                            ? 'Complete'
                            : `${language === 'bn' ? 'বাকি' : 'Rem'}: ${target.remainingCount}`}
                        </span>
                      </div>
                    </div>

                    {/* Progress bar */}
                    <div className="w-full h-2 rounded-full bg-[var(--surface-secondary)] overflow-hidden">
                      <div
                        className={`h-full transition-all duration-500 rounded-full ${
                          target.status === 'TARGET_REACHED'
                            ? 'bg-emerald-500'
                            : target.status === 'FAILED'
                            ? 'bg-rose-500'
                            : target.status === 'INSUFFICIENT_SOURCE_CONTENT'
                            ? 'bg-amber-500'
                            : 'bg-[var(--brand-primary)]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px] text-[var(--text-secondary)]">
                      <div>
                        <span className="opacity-70">JSON MCQs:</span>{' '}
                        <span className="font-bold text-[var(--text-heading)]">{target.jsonCount}</span>
                      </div>
                      <div>
                        <span className="opacity-70">AI MCQs:</span>{' '}
                        <span className="font-bold text-blue-600">{target.aiCount}</span>
                      </div>
                      <div>
                        <span className="opacity-70">Lectures:</span>{' '}
                        <span className="font-bold text-[var(--text-heading)]">
                          {target.discoveredLectureCount}
                        </span>
                      </div>
                      <div>
                        <span className="opacity-70">Processed Slides:</span>{' '}
                        <span className="font-bold text-emerald-600">{target.processedSlideCount}</span>
                      </div>
                      <div>
                        <span className="opacity-70">Pending Slides:</span>{' '}
                        <span className="font-bold text-amber-600">{target.pendingSlideCount}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="opacity-70">Failed Jobs:</span>{' '}
                        <span className="font-bold text-rose-600">{target.failedJobCount}</span>
                        {target.failedJobCount > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleRetryAllFailed(target.globalChapterId)}
                            disabled={retryingChapterId === target.globalChapterId}
                            className="px-2 py-0.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            {retryingChapterId === target.globalChapterId ? (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            ) : (
                              <RotateCcw className="w-2.5 h-2.5" />
                            )}
                            <span>{language === 'bn' ? 'রিট্রাই' : 'Retry'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {target.status === 'INSUFFICIENT_SOURCE_CONTENT' && (
                      <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-700 dark:text-amber-300">
                        {language === 'bn'
                          ? `উপলব্ধ সব স্লাইড থেকে ${target.totalUniqueCount}টি প্রশ্ন সংগ্রহ করা হয়েছে। বাকি ${target.remainingCount}টি প্রশ্নের জন্য নতুন লেকচার স্লাইড বা JSON আপলোড হলে স্বয়ংক্রিয়ভাবে সম্পন্ন হবে।`
                          : `All discovered slides were analyzed (${target.totalUniqueCount}/100 collected). Remaining ${target.remainingCount} MCQs will auto-resume when new lecture slides or JSON imports are added.`}
                      </div>
                    )}

                    {target.lastError && (
                      <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-600">
                        {target.lastError}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : isLoading && jobs.length === 0 ? (
          <div className="p-12 text-center text-[var(--text-secondary)]">
            <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-2 text-[var(--brand-primary)]" />
            <p className="text-xs">{language === 'bn' ? 'AI জব লোড হচ্ছে...' : 'Loading AI jobs...'}</p>
          </div>
        ) : filteredJobs.length === 0 ? (
          <div className="p-12 text-center rounded-3xl glass-panel border border-[var(--border-color)] text-[var(--text-secondary)] space-y-2">
            <Layers className="w-10 h-10 mx-auto opacity-40" />
            <p className="text-sm font-semibold">
              {language === 'bn' ? 'কোনো AI MCQ জব পাওয়া যায়নি' : 'No AI MCQ jobs found'}
            </p>
            <p className="text-xs opacity-80">
              {language === 'bn'
                ? 'কোর্সে নতুন স্লাইড যুক্ত করলে অথবা "লাইব্রেরি রিস্ক্যান" চাপলে জব স্বয়ংক্রিয়ভাবে তৈরি হবে।'
                : 'Jobs are created automatically when courses have slides or when scanning existing courses.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredJobs.map((job) => (
              <div
                key={job.jobId}
                className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                        <FileText className="w-4 h-4 text-[var(--brand-primary)]" />
                        <span>{job.sourceFileName}</span>
                      </h4>
                      {renderStatusBadge(job.status)}
                      {renderTriggerBadge(job.triggerMode)}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400">
                        {getSubjectName(job.globalSubjectId, job.globalSubjectName)}
                      </span>
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-purple-500/10 text-purple-600 dark:text-purple-400">
                        {getChapterName(job.globalChapterId, job.globalChapterName)}
                      </span>
                      {job.lectureTitle && (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
                          Lecture: {job.lectureTitle}
                        </span>
                      )}
                      {job.board && (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
                          {job.board} {job.year ? `(${job.year})` : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelectedJob(job)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-heading)] flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{language === 'bn' ? 'বিস্তারিত' : 'Details'}</span>
                    </button>

                    {(job.status === 'failed' || job.status === 'paused_quota' || job.status === 'needs_admin_action') && (
                      <button
                        type="button"
                        onClick={() => void handleRetryJob(job)}
                        disabled={retryingJobId === job.jobId}
                        className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {retryingJobId === job.jobId ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5" />
                        )}
                        <span>{language === 'bn' ? 'পুনরায় চেষ্টা' : 'Retry Job'}</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px] text-[var(--text-secondary)]">
                  <div>
                    <span className="opacity-70">Target:</span>{' '}
                    <span className="font-bold text-[var(--text-heading)]">{job.targetCount}</span>
                  </div>
                  <div>
                    <span className="opacity-70">Generated:</span>{' '}
                    <span className="font-bold text-[var(--text-heading)]">{job.generatedCount}</span>
                  </div>
                  <div>
                    <span className="opacity-70">Saved:</span>{' '}
                    <span className="font-bold text-emerald-600">{job.savedCount}</span>
                  </div>
                  <div>
                    <span className="opacity-70">Duplicate:</span>{' '}
                    <span className="font-bold text-amber-600">{job.duplicateCount}</span>
                  </div>
                  <div>
                    <span className="opacity-70">Rejected:</span>{' '}
                    <span className="font-bold text-rose-600">{job.rejectedCount}</span>
                  </div>
                  <div>
                    <span className="opacity-70">Created:</span>{' '}
                    {new Date(job.createdAt).toLocaleDateString()}
                  </div>
                </div>

                {job.errorDetails && (
                  <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-600">
                    {job.errorDetails}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </AnimatedView>

      {/* Job Details Modal */}
      {selectedJob && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="w-full max-w-lg rounded-3xl glass-panel border border-[var(--border-color)] bg-[var(--surface-primary)] p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {selectedJob.sourceFileName}
                </h3>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Job ID: {selectedJob.jobId}
                </p>
              </div>
              <button
                onClick={() => setSelectedJob(null)}
                className="p-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-heading)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between p-2.5 rounded-xl bg-[var(--surface-secondary)]">
                <span className="text-[var(--text-secondary)]">Status & Trigger</span>
                <span className="font-bold">
                  {selectedJob.status} ({selectedJob.triggerMode || 'manual'})
                </span>
              </div>
              <div className="flex justify-between p-2.5 rounded-xl bg-[var(--surface-secondary)]">
                <span className="text-[var(--text-secondary)]">Subject / Chapter</span>
                <span className="font-bold text-right">
                  {getSubjectName(selectedJob.globalSubjectId, selectedJob.globalSubjectName)} /{' '}
                  {getChapterName(selectedJob.globalChapterId, selectedJob.globalChapterName)}
                </span>
              </div>
              {selectedJob.lectureTitle && (
                <div className="flex justify-between p-2.5 rounded-xl bg-[var(--surface-secondary)]">
                  <span className="text-[var(--text-secondary)]">Lecture</span>
                  <span className="font-semibold text-right">{selectedJob.lectureTitle}</span>
                </div>
              )}
              <div className="flex justify-between p-2.5 rounded-xl bg-[var(--surface-secondary)]">
                <span className="text-[var(--text-secondary)]">Created By</span>
                <span className="font-semibold">{selectedJob.createdBy}</span>
              </div>
              <div className="flex justify-between p-2.5 rounded-xl bg-[var(--surface-secondary)]">
                <span className="text-[var(--text-secondary)]">Timestamps</span>
                <span className="text-right">
                  {new Date(selectedJob.createdAt).toLocaleString()}
                </span>
              </div>
              {selectedJob.completedAt && (
                <div className="flex justify-between p-2.5 rounded-xl bg-[var(--surface-secondary)]">
                  <span className="text-[var(--text-secondary)]">Completed At</span>
                  <span>{new Date(selectedJob.completedAt).toLocaleString()}</span>
                </div>
              )}
              <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)] break-all">
                <p className="text-[var(--text-secondary)] mb-1">Source Slide URL</p>
                <a
                  href={selectedJob.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--brand-primary)] hover:underline inline-flex items-center gap-1"
                >
                  <span>{selectedJob.sourceUrl}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              </div>
            </div>

            {selectedJob.warnings && selectedJob.warnings.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                <p className="font-bold">Warnings / Notes:</p>
                {selectedJob.warnings.map((w, i) => (
                  <p key={i}>• {w}</p>
                ))}
              </div>
            )}

            {selectedJob.errorDetails && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-600 space-y-1">
                <p className="font-bold">Error Details ({selectedJob.errorCode || 'ERROR'}):</p>
                <p>{selectedJob.errorDetails}</p>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              {(selectedJob.status === 'failed' || selectedJob.status === 'paused_quota' || selectedJob.status === 'needs_admin_action') && (
                <button
                  type="button"
                  onClick={() => {
                    const j = selectedJob;
                    setSelectedJob(null);
                    void handleRetryJob(j);
                  }}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'পুনরায় চেষ্টা করুন' : 'Retry Job'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedJob(null)}
                className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-heading)] text-xs font-bold cursor-pointer"
              >
                {language === 'bn' ? 'বন্ধ করুন' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
