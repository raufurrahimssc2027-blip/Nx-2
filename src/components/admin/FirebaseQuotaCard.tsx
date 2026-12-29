import React, { useState, useEffect } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import {
  generateFirebaseQuotaReport,
  getMsUntilPacificMidnight,
  formatDurationMs,
  type FirebaseQuotaReport,
  type QuotaMetricSummary,
} from '../../lib/firebaseQuotaTracker';
import {
  Database,
  ExternalLink,
  RefreshCw,
  Clock,
  Sparkles,
  Server,
  Zap,
  HardDrive,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  TrendingDown,
  Info,
} from 'lucide-react';

interface FirebaseQuotaCardProps {
  totalDocsAcrossCollections?: number;
}

export const FirebaseQuotaCard: React.FC<FirebaseQuotaCardProps> = ({
  totalDocsAcrossCollections = 0,
}) => {
  const { language } = useLanguage();
  const [report, setReport] = useState<FirebaseQuotaReport>(() =>
    generateFirebaseQuotaReport({ totalDocsAcrossCollections })
  );
  const [countdown, setCountdown] = useState<string>(() =>
    formatDurationMs(getMsUntilPacificMidnight())
  );
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    setReport(generateFirebaseQuotaReport({ totalDocsAcrossCollections }));
  }, [totalDocsAcrossCollections]);

  // Real-time countdown to Pacific Midnight
  useEffect(() => {
    const timer = setInterval(() => {
      const ms = getMsUntilPacificMidnight();
      setCountdown(formatDurationMs(ms));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleRefresh = () => {
    setIsRefreshing(true);
    setReport(generateFirebaseQuotaReport({ totalDocsAcrossCollections }));
    setCountdown(formatDurationMs(getMsUntilPacificMidnight()));
    setTimeout(() => setIsRefreshing(false), 500);
  };

  const renderMetricBar = (metric: QuotaMetricSummary, icon: React.ReactNode) => {
    const barColor =
      metric.status === 'critical'
        ? 'bg-red-500'
        : metric.status === 'warning'
        ? 'bg-amber-500'
        : 'bg-emerald-500';

    const textColor =
      metric.status === 'critical'
        ? 'text-red-600 dark:text-red-400'
        : metric.status === 'warning'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-emerald-600 dark:text-emerald-400';

    return (
      <div
        key={metric.name}
        className="p-3.5 sm:p-4 rounded-2xl bg-[var(--surface-secondary)]/80 border border-[var(--border-color)] space-y-2.5 transition-all hover:border-[var(--brand-primary)]/40"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--brand-primary)]">
              {icon}
            </div>
            <div>
              <h4 className="text-xs font-bold text-[var(--text-heading)]">
                {language === 'bn' ? metric.nameBn : metric.name}
              </h4>
              <p className="text-[10px] text-[var(--text-muted)]">
                {language === 'bn' ? 'দৈনিক লিমিট' : 'Daily Limit'}:{' '}
                <span className="font-mono font-semibold text-[var(--text-secondary)]">
                  {metric.limit.toLocaleString()} {metric.unit}
                </span>
              </p>
            </div>
          </div>

          <div className="text-right">
            <span className={`text-xs font-extrabold font-mono tabular-nums ${textColor}`}>
              {metric.percentUsed}% {language === 'bn' ? 'ব্যবহৃত' : 'Used'}
            </span>
            <p className="text-[10px] text-[var(--text-secondary)] font-medium">
              {language === 'bn' ? 'বাকি আছে' : 'Remaining'}:{' '}
              <span className="font-bold text-[var(--text-heading)] font-mono">
                {metric.remaining.toLocaleString()}
              </span>
            </p>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="w-full h-2 rounded-full bg-[var(--surface-primary)] border border-[var(--border-color)] overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-500 ${barColor}`}
            style={{ width: `${Math.min(100, Math.max(2, metric.percentUsed))}%` }}
          />
        </div>

        {/* Small explanation */}
        <p className="text-[10px] text-[var(--text-secondary)] leading-relaxed">
          {metric.detailsBn}
        </p>
      </div>
    );
  };

  return (
    <div
      id="firebase-quota-monitor-card"
      className="p-4 sm:p-6 rounded-3xl glass-panel border border-amber-500/25 dark:border-amber-500/20 shadow-sm space-y-5"
    >
      {/* Header with Project, Overall Health, and Countdown */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border-color)]">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center flex-shrink-0 border border-amber-500/30 shadow-xs">
            <Zap className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-extrabold text-[var(--text-heading)]">
                {language === 'bn'
                  ? 'ফায়ারবেজ কোটা ও রিসোর্স ব্যবহার মনিটর'
                  : 'Firebase Quota & Usage Monitor'}
              </h3>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                  report.overallStatus === 'critical'
                    ? 'bg-red-500/15 border-red-500/30 text-red-700 dark:text-red-300'
                    : report.overallStatus === 'warning'
                    ? 'bg-amber-500/15 border-amber-500/30 text-amber-700 dark:text-amber-300'
                    : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {report.overallStatus === 'critical' ? (
                  <>
                    <AlertCircle className="w-3 h-3" />
                    <span>{language === 'bn' ? 'কোটা ঝুঁকিপূর্ণ (>৯০%)' : 'Critical'}</span>
                  </>
                ) : report.overallStatus === 'warning' ? (
                  <>
                    <AlertTriangle className="w-3 h-3" />
                    <span>{language === 'bn' ? 'সতর্কতা (>৭০%)' : 'Warning'}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                    <span>{language === 'bn' ? 'কোটা নিরাপদ ও স্বাভাবিক' : 'Healthy & Safe'}</span>
                  </>
                )}
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
              Project ID:{' '}
              <span className="font-mono font-bold text-[var(--text-heading)]">
                {report.projectId}
              </span>{' '}
              · Database:{' '}
              <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                {report.databaseId}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Daily Reset Countdown Badge */}
          <div className="px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center gap-1.5 text-xs text-amber-800 dark:text-amber-200">
            <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <div>
              <span className="text-[10px] block text-[var(--text-muted)] leading-tight">
                {language === 'bn' ? 'দৈনিক রিসেট হতে বাকি' : 'Resets in'}:
              </span>
              <span className="font-mono font-bold text-[11px] tabular-nums">{countdown}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            className="p-2.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] text-xs font-semibold flex items-center gap-1 cursor-pointer transition-all active:scale-95 shadow-2xs"
            title="রিফ্রেশ করুন"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-amber-500' : ''}`} />
          </button>
        </div>
      </div>

      {/* Grid of Quota Metrics */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {renderMetricBar(
          report.metrics.reads,
          <Database className="w-4 h-4 text-emerald-500" />
        )}
        {renderMetricBar(
          report.metrics.writes,
          <Zap className="w-4 h-4 text-blue-500" />
        )}
        {renderMetricBar(
          report.metrics.deletes,
          <TrendingDown className="w-4 h-4 text-rose-500" />
        )}
        {renderMetricBar(
          report.metrics.firestoreStorage,
          <HardDrive className="w-4 h-4 text-purple-500" />
        )}
        {renderMetricBar(
          report.metrics.storageBucket,
          <Server className="w-4 h-4 text-amber-500" />
        )}

        {/* Nexora Zero-Quota Efficiency Architecture Card */}
        <div className="p-3.5 sm:p-4 rounded-2xl bg-indigo-500/10 border border-indigo-500/25 flex flex-col justify-between space-y-2">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-indigo-700 dark:text-indigo-300 font-bold text-xs">
              <Sparkles className="w-4 h-4" />
              <span>{language === 'bn' ? 'নেক্সোরা অপটিমাইজেশন' : 'Nexora Efficiency'}</span>
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              {language === 'bn'
                ? 'Nexora-র ক্লায়েন্ট-সাইড SWR ক্যাশিং, অফলাইন রিডিং আইসোলেশন ও লোকাল মেমোরি ওএমআর প্রসেসিংয়ের কারণে আপনার সাধারণ ফায়ারবেজ রিড ৯৫% পর্যন্ত সাশ্রয় হয়।'
                : 'With SWR caching, offline reading isolation, and local OMR processing, 95%+ of Firestore reads are saved.'}
            </p>
          </div>

          <div className="pt-2 border-t border-indigo-500/20 text-[10px] text-indigo-800 dark:text-indigo-200 font-semibold">
            ✓ Spark Free Tier Daily Cap: 50k reads / 20k writes
          </div>
        </div>
      </div>

      {/* Official Firebase Console Deep Link Buttons */}
      <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4 text-amber-500 shrink-0" />
          <p className="text-xs text-[var(--text-secondary)]">
            {language === 'bn'
              ? 'গুগল ফায়ারবেজের মূল রিয়েলটাইম গ্রাফ ও বিলিং মেট্রিক্স দেখতে নিচের বাটনে ক্লিক করুন:'
              : 'View live Google Firebase Cloud graphs & billing metrics directly in your Firebase Console:'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <a
            href={report.consoleUrls.overview}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-1.5 rounded-xl bg-[var(--brand-primary)] hover:opacity-90 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Firebase Usage Console</span>
          </a>

          <a
            href={report.consoleUrls.firestore}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-1.5 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-heading)] text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Firestore Quotas</span>
          </a>
        </div>
      </div>
    </div>
  );
};
