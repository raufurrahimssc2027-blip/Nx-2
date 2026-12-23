import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileJson,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  DEFAULT_MAX_PART_BYTES,
  buildAndValidateLegacyLibraryExport,
  type LegacyExportBundle,
  type LegacyExportFile,
} from '../../lib/legacyChapterLibraryExport';
import {
  fetchLegacyLibraryExportData,
  isFirestorePermissionError,
  isFirestoreQuotaError,
  type LegacyFetchProgress,
} from '../../lib/legacyChapterLibraryExportService';
import { copyTextToClipboard, downloadJsonFile } from '../../lib/clipboardUtils';

interface LegacyLibraryExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MAX_INLINE_TEXTAREA_BYTES = 1.5 * 1024 * 1024; // Avoid freezing mobile WebViews on huge single files

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function triggerDownload(filename: string, content: string) {
  downloadJsonFile(filename, content);
}

export const LegacyLibraryExportModal: React.FC<LegacyLibraryExportModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { courses, categories, isAdmin, showToast } = useApp();
  const { language } = useLanguage();
  const isBn = language === 'bn';

  const [includeCourseContent, setIncludeCourseContent] = useState<boolean>(true);
  const [includeLegacyClasses, setIncludeLegacyClasses] = useState<boolean>(false);
  const [forceFresh, setForceFresh] = useState<boolean>(false);
  const [maxPartBytes, setMaxPartBytes] = useState<number>(DEFAULT_MAX_PART_BYTES);

  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [progress, setProgress] = useState<LegacyFetchProgress | null>(null);
  const [errorState, setErrorState] = useState<{
    message: string;
    isQuota: boolean;
    isPermission: boolean;
  } | null>(null);

  const [bundle, setBundle] = useState<LegacyExportBundle | null>(null);
  const [selectedFilename, setSelectedFilename] = useState<string>('');
  const [copiedFilename, setCopiedFilename] = useState<string>('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeFile: LegacyExportFile | null = useMemo(() => {
    if (!bundle || bundle.files.length === 0) return null;
    return bundle.files.find((f) => f.filename === selectedFilename) || bundle.files[0];
  }, [bundle, selectedFilename]);

  if (!isOpen) return null;

  const handleGenerateExport = async () => {
    if (!isAdmin) {
      setErrorState({
        message: isBn
          ? 'শুধুমাত্র অনুমোদিত অ্যাডমিন এই ব্যাকআপ এক্সপোর্ট করতে পারবেন।'
          : 'Only authorized Admin users can run the full backup export.',
        isQuota: false,
        isPermission: true,
      });
      return;
    }

    setIsExporting(true);
    setErrorState(null);
    setProgress({ stage: isBn ? 'Firestore থেকে ডেটা পড়া হচ্ছে...' : 'Connecting to Firestore...', docsReadSoFar: 0 });

    try {
      const raw = await fetchLegacyLibraryExportData({
        includeCourseContent,
        includeLegacyClasses,
        forceFreshCoursesAndCategories: forceFresh,
        cachedCourses: courses,
        cachedCategories: categories,
        maxPartBytes,
        onProgress: (p) => setProgress(p),
      });

      setProgress({
        stage: isBn ? 'JSON তৈরি ও ভ্যালিডেট করা হচ্ছে...' : 'Building and validating JSON...',
        docsReadSoFar: raw.totalDocsRead || 0,
      });

      const generated = buildAndValidateLegacyLibraryExport(raw);
      setBundle(generated);
      setSelectedFilename(generated.files[0]?.filename || '');
      showToast(
        isBn
          ? `ব্যাকআপ প্রস্তুত: ${generated.files.length}টি ভ্যালিডেটেড JSON ফাইল`
          : `Backup ready: ${generated.files.length} validated JSON file(s)`,
        generated.validation.isValid ? 'success' : 'warning'
      );
    } catch (err: any) {
      const isQuota = isFirestoreQuotaError(err);
      const isPermission = isFirestorePermissionError(err);
      setErrorState({
        message: isQuota
          ? isBn
            ? 'Firebase Firestore (nexora-2023)-এর দৈনিক ফ্রি কোটা শেষ হয়ে গেছে (Quota exceeded)। এই কারণে এখন লাইভ ডেটা পড়া যাচ্ছে না।'
            : 'Firebase Firestore (nexora-2023) daily quota is exceeded (429 RESOURCE_EXHAUSTED). Live records cannot be read right now.'
          : isPermission
          ? isBn
            ? 'অনুমতি নেই (permission-denied): অনুগ্রহ করে অ্যাডমিন অ্যাকাউন্ট দিয়ে পুনরায় লগইন করুন।'
            : 'Permission denied: please sign in again with an authorized Admin account.'
          : err?.message || (isBn ? 'এক্সপোর্ট করতে সমস্যা হয়েছে।' : 'Failed to export legacy library.'),
        isQuota,
        isPermission,
      });
    } finally {
      setIsExporting(false);
      setProgress(null);
    }
  };

  const handleCopyFile = async (file: LegacyExportFile) => {
    const ok = await copyTextToClipboard(file.json);
    if (ok) {
      setCopiedFilename(file.filename);
      window.setTimeout(() => setCopiedFilename(''), 2000);
      showToast(isBn ? `${file.filename} কপি হয়েছে` : `Copied ${file.filename}`, 'success');
      return;
    }
    if (textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.select();
    }
    showToast(
      isBn ? 'সরাসরি কপি করা যায়নি—বক্স থেকে Select করে কপি বা ডাউনলোড করুন।' : 'Clipboard blocked—select text or click Download.',
      'warning'
    );
  };

  const handleDownloadAll = () => {
    if (!bundle) return;
    bundle.files.forEach((file, idx) => {
      window.setTimeout(() => {
        triggerDownload(file.filename, file.json);
      }, idx * 250);
    });
    showToast(
      isBn
        ? `${bundle.files.length}টি JSON ফাইল ডাউনলোড শুরু হয়েছে`
        : `Downloading ${bundle.files.length} JSON file(s)`,
      'success'
    );
  };

  const isTextareaTooLarge = activeFile ? activeFile.byteSize > MAX_INLINE_TEXTAREA_BYTES : false;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 overflow-hidden overscroll-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legacy-export-modal-title"
    >
      <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-5xl w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl card-ambient-glow">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-color)] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="legacy-export-modal-title"
                className="text-base font-bold text-[var(--text-heading)] flex flex-wrap items-center gap-2"
              >
                <span>
                  {isBn
                    ? 'সম্পূর্ণ পুরোনো চ্যাপ্টার লাইব্রেরি ব্যাকআপ (JSON)'
                    : 'Full Legacy Chapter Library Backup Export (JSON)'}
                </span>
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>
                  {isBn
                    ? 'শুধুমাত্র রিড-অনলি — Firebase থেকে কোনো ডেটা পরিবর্তন বা ডিলিট করা হবে না।'
                    : 'Strictly read-only — makes zero writes and deletes nothing in nexora-2023.'}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer shrink-0"
            aria-label="Close export modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto overscroll-contain space-y-4 flex-1">
          {/* Options Panel */}
          <div className="p-4 rounded-2xl bg-[var(--surface-secondary)]/70 border border-[var(--border-color)] space-y-3">
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {isBn
                ? 'পুরোনো chapterLibrary* কালেকশনে শুধু ক্যাটাগরি, বিষয় ও অধ্যায়ের নাম/নম্বর থাকে। আসল লেকচার, ভিডিও লিংক, PDF ও স্লাইডগুলো courses কালেকশনের ভেতরে থাকে — তাই নিচের অপশন চালু রাখলে সবকিছুর পূর্ণ ব্যাকআপ পাবেন।'
                : 'Legacy chapterLibrary* collections store category, subject, and chapter names/numbers only. All lectures, video URLs, PDFs, slides, and study materials live inside courses — keep course backup enabled for a complete export.'}
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCourseContent}
                  onChange={(e) => setIncludeCourseContent(e.target.checked)}
                  className="mt-0.5 accent-[var(--brand-primary)]"
                />
                <span className="text-[var(--text-primary)]">
                  <strong className="block text-[var(--text-heading)]">
                    {isBn ? 'কোর্সের লেকচার, ভিডিও, PDF ও স্লাইড যুক্ত করুন' : 'Include Course Lectures & Media URLs'}
                  </strong>
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {isBn
                      ? `লোড করা ${courses.length}টি কোর্স থেকে নেওয়া হবে (অতিরিক্ত রিড বাঁচাতে)`
                      : `Reuses ${courses.length} already-loaded course(s) when available (0 extra reads)`}
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeLegacyClasses}
                  onChange={(e) => setIncludeLegacyClasses(e.target.checked)}
                  className="mt-0.5 accent-[var(--brand-primary)]"
                />
                <span className="text-[var(--text-primary)]">
                  <strong className="block text-[var(--text-heading)]">
                    {isBn ? 'পুরোনো classes কালেকশন স্ক্যান করুন' : 'Also scan legacy classes collection'}
                  </strong>
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {isBn ? 'ঐচ্ছিক (অতিরিক্ত Firestore রিড খরচ হবে)' : 'Optional (uses extra Firestore reads)'}
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={forceFresh}
                  onChange={(e) => setForceFresh(e.target.checked)}
                  className="mt-0.5 accent-[var(--brand-primary)]"
                />
                <span className="text-[var(--text-primary)]">
                  <strong className="block text-[var(--text-heading)]">
                    {isBn ? 'কোর্স ও ক্যাটাগরি নতুন করে Firestore থেকে পড়ুন' : 'Force fresh Firestore read for courses & categories'}
                  </strong>
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {isBn ? 'বাই ডিফল্ট ক্যাশড ডেটা ব্যবহার হয়' : 'Off by default to conserve daily quota'}
                  </span>
                </span>
              </label>

              <div className="p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex flex-col justify-center gap-1">
                <label className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {isBn ? 'ফাইল সাইজ বিভাজন (Split Limit)' : 'File Split Size'}
                </label>
                <select
                  value={maxPartBytes}
                  onChange={(e) => setMaxPartBytes(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                >
                  <option value={250 * 1024}>
                    {isBn ? '২৫০ KB পার্ট + ম্যানিফেস্ট (কপির জন্য সেরা)' : '250 KB parts + manifest (Best for copy)'}
                  </option>
                  <option value={500 * 1024}>
                    {isBn ? '৫০০ KB পার্ট + ম্যানিফেস্ট' : '500 KB parts + manifest'}
                  </option>
                  <option value={0}>
                    {isBn ? 'একটি সিঙ্গেল JSON ফাইল' : 'Single complete JSON file'}
                  </option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-[11px] text-[var(--text-muted)]">
                {progress ? (
                  <span className="inline-flex items-center gap-1.5 text-[var(--brand-primary)] font-medium">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {progress.stage} ({progress.docsReadSoFar} docs)
                  </span>
                ) : (
                  <span>Project: nexora-2023 • DB: (default)</span>
                )}
              </div>
              <button
                type="button"
                id="btn-generate-legacy-full-export"
                disabled={isExporting}
                onClick={handleGenerateExport}
                className="min-h-[40px] px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isExporting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : bundle ? (
                  <RefreshCw className="w-4 h-4" />
                ) : (
                  <FileJson className="w-4 h-4" />
                )}
                <span>
                  {isExporting
                    ? isBn
                      ? 'এক্সপোর্ট তৈরি হচ্ছে...'
                      : 'Generating Export...'
                    : bundle
                    ? isBn
                      ? 'পুনরায় জেনারেট করুন'
                      : 'Regenerate Export'
                    : isBn
                    ? 'সম্পূর্ণ JSON তৈরি করুন'
                    : 'Generate Validated JSON'}
                </span>
              </button>
            </div>
          </div>

          {/* Error Banner */}
          {errorState && (
            <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-2">
              <div className="flex items-start gap-2 text-xs font-bold text-rose-600 dark:text-rose-400">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorState.message}</span>
              </div>
              {errorState.isQuota && (
                <div className="text-xs text-[var(--text-secondary)] space-y-1.5 pl-6">
                  <p>
                    {isBn
                      ? 'Firestore ফ্রি কোটা প্রতিদিন মধ্যরাত Pacific সময়ে (midnight Pacific) রিসেট হয়। রিসেট হলে বা প্ল্যান আপগ্রেড করার পর এখানে আবার "সম্পূর্ণ JSON তৈরি করুন" ক্লিক করুন।'
                      : 'The daily Firestore free-tier quota resets at midnight Pacific time. Retry once reset, or upgrade your Firebase plan for immediate export.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <a
                      href="https://firebase.google.com/pricing#cloud-firestore"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--brand-primary)] font-semibold hover:underline"
                    >
                      <span>{isBn ? 'Firestore কোটা বিস্তারিত' : 'Firestore Quota Details'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <a
                      href="https://console.firebase.google.com/project/nexora-2023/firestore/databases/(default)/data?openUpgradeDialog=true"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--brand-primary)] font-semibold hover:underline"
                    >
                      <span>{isBn ? 'Firebase Console (nexora-2023)' : 'Open nexora-2023 Console'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Export Result */}
          {bundle && (
            <div className="space-y-4">
              {/* Summary Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 tabular-nums">
                {[
                  { label: isBn ? 'লাইব্রেরি ক্যাটাগরি' : 'Lib Categories', value: bundle.summary.totalLibraryCategories },
                  { label: isBn ? 'লাইব্রেরি বিষয়' : 'Lib Subjects', value: bundle.summary.totalLibrarySubjects },
                  { label: isBn ? 'লাইব্রেরি অধ্যায়' : 'Lib Chapters', value: bundle.summary.totalLibraryChapters },
                  { label: isBn ? 'কোর্স' : 'Courses', value: bundle.summary.totalCourses },
                  { label: isBn ? 'মোট লেকচার' : 'Total Lectures', value: bundle.summary.totalLectures },
                  { label: isBn ? 'ভিডিও লিংক' : 'Video URLs', value: bundle.summary.totalVideoUrls },
                  { label: isBn ? 'PDF লিংক' : 'PDF URLs', value: bundle.summary.totalPdfUrls },
                  { label: isBn ? 'স্লাইড লিংক' : 'Slide URLs', value: bundle.summary.totalSlideUrls },
                  { label: isBn ? 'স্টাডি ম্যাটেরিয়াল' : 'Study Materials', value: bundle.summary.totalStudyMaterials },
                  { label: isBn ? 'ফাইল সংখ্যা' : 'JSON Files', value: bundle.files.length },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]"
                  >
                    <div className="text-[11px] text-[var(--text-secondary)] truncate">{stat.label}</div>
                    <div className="text-base font-bold text-[var(--text-heading)] mt-0.5">{stat.value}</div>
                  </div>
                ))}
              </div>

              {/* Validation Status */}
              <div
                className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                  bundle.validation.isValid
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                }`}
              >
                <div className="font-bold flex items-center justify-between gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5">
                    {bundle.validation.isValid ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    {bundle.validation.isValid
                      ? isBn
                        ? `সব ${bundle.validation.checkedFiles}টি JSON ফাইল সফলভাবে ভ্যালিডেট হয়েছে (Export v${bundle.exportVersion})`
                        : `All ${bundle.validation.checkedFiles} JSON file(s) passed validation (Export v${bundle.exportVersion})`
                      : isBn
                      ? `ভ্যালিডেশনে ${bundle.validation.errors.length}টি ত্রুটি পাওয়া গেছে`
                      : `Validation found ${bundle.validation.errors.length} error(s)`}
                  </span>
                  <span className="text-[11px] font-normal opacity-80">
                    {bundle.exportDate.slice(0, 19).replace('T', ' ')} UTC • {bundle.summary.totalDocsRead ?? 0} reads
                  </span>
                </div>
                {bundle.validation.errors.map((e, i) => (
                  <p key={`e_${i}`} className="text-[11px]">• {e.message}</p>
                ))}
                {bundle.validation.warnings.map((w, i) => (
                  <p key={`w_${i}`} className="text-[11px] text-amber-700 dark:text-amber-300">• {w.message}</p>
                ))}
              </div>

              {/* File Selector (when split or single) */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {bundle.files.map((file) => {
                      const isActive = activeFile?.filename === file.filename;
                      return (
                        <button
                          key={file.filename}
                          type="button"
                          onClick={() => setSelectedFilename(file.filename)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                            isActive
                              ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)]/40 text-[var(--brand-primary)]'
                              : 'bg-[var(--surface-secondary)] border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <FileJson className="w-3.5 h-3.5" />
                          <span>{file.label}</span>
                          <span className="text-[10px] opacity-75 tabular-nums">({formatBytes(file.byteSize)})</span>
                        </button>
                      );
                    })}
                  </div>

                  {bundle.files.length > 1 && (
                    <button
                      type="button"
                      onClick={handleDownloadAll}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{isBn ? 'সব ফাইল ডাউনলোড' : 'Download All'}</span>
                    </button>
                  )}
                </div>

                {activeFile && (
                  <div className="rounded-2xl border border-[var(--border-color)] overflow-hidden bg-[var(--surface-secondary)]/50">
                    <div className="px-3.5 py-2.5 border-b border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2 bg-[var(--surface-secondary)]">
                      <div className="min-w-0 text-xs">
                        <span className="font-mono font-semibold text-[var(--text-heading)] break-all">
                          {activeFile.filename}
                        </span>
                        <span className="ml-2 text-[11px] text-[var(--text-muted)] tabular-nums">
                          {formatBytes(activeFile.byteSize)} • fnv1a:{activeFile.checksumFnv1a}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyFile(activeFile)}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-[var(--surface-primary)] hover:bg-[var(--brand-soft)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedFilename === activeFile.filename ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                          )}
                          <span>
                            {copiedFilename === activeFile.filename
                              ? isBn
                                ? 'কপি হয়েছে'
                                : 'Copied'
                              : isBn
                              ? 'JSON কপি করুন'
                              : 'Copy JSON'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => triggerDownload(activeFile.filename, activeFile.json)}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-[var(--surface-primary)] hover:bg-[var(--brand-soft)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                          <span>{isBn ? 'ডাউনলোড' : 'Download'}</span>
                        </button>
                      </div>
                    </div>

                    {isTextareaTooLarge ? (
                      <div className="p-5 text-xs text-[var(--text-secondary)] space-y-2">
                        <p className="font-semibold text-[var(--text-heading)]">
                          {isBn
                            ? 'ফাইলটি অনেক বড় হওয়ায় ইনলাইন প্রিভিউ বন্ধ রাখা হয়েছে (যাতে ব্রাউজার হ্যাং না করে)।'
                            : 'Inline text preview skipped for files over 1.5 MB to keep the browser responsive.'}
                        </p>
                        <p>
                          {isBn
                            ? 'উপরের "JSON কপি করুন" বা "ডাউনলোড" বাটন ব্যবহার করুন, অথবা উপরে "২৫০ KB পার্ট" সিলেক্ট করে পুনরায় জেনারেট করুন।'
                            : 'Use Copy JSON or Download above, or switch File Split Size to 250 KB parts and regenerate.'}
                        </p>
                      </div>
                    ) : (
                      <textarea
                        ref={textareaRef}
                        readOnly
                        value={activeFile.json}
                        onFocus={(e) => e.currentTarget.select()}
                        rows={14}
                        className="w-full p-3.5 bg-transparent text-[11px] font-mono text-[var(--text-primary)] focus:outline-none resize-y leading-relaxed"
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
