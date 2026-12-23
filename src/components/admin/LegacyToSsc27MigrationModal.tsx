import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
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
  Sparkles,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import type { CentralLibraryBundle, CourseCategory, CourseDivision } from '../../types';
import {
  buildCentralLibraryId,
  findSsc27ScienceTarget,
  generateStableDivisionId,
  getCategoryDisplayName,
  getDivisionDisplayName,
  slugifyCategory,
} from '../../lib/categoryService';
import type { LegacyExportRawInput } from '../../lib/legacyChapterLibraryExport';
import {
  fetchLegacyLibraryExportData,
  isFirestorePermissionError,
  isFirestoreQuotaError,
  type LegacyFetchProgress,
} from '../../lib/legacyChapterLibraryExportService';
import {
  convertLegacyLibraryToCentralJson,
  exportCentralLibraryToJson,
  parseAndValidateCentralLibraryJson,
  summarizeLegacyLibraryCategories,
} from '../../lib/centralLibraryParser';
import {
  executeCentralLibraryImport,
  fetchCentralLibrary,
  type CentralLibraryImportProgress,
} from '../../lib/centralLibraryService';
import {
  copyTextToClipboard,
  downloadJsonFile,
  formatByteSize,
  measureUtf8Bytes,
} from '../../lib/clipboardUtils';
import { formatFirestoreErrorMessage } from '../../lib/firebase';

export interface LegacyToSsc27MigrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onMigrated?: (libraryId: string, bundle: CentralLibraryBundle) => void;
  onOpenTargetLibrary?: (category: CourseCategory, division: CourseDivision) => void;
}

const MAX_INLINE_TEXTAREA_BYTES = 1.5 * 1024 * 1024;
const QUOTA_UPGRADE_URL =
  'https://console.firebase.google.com/project/nexora-2023/firestore/databases/(default)/data?openUpgradeDialog=true';

export const LegacyToSsc27MigrationModal: React.FC<LegacyToSsc27MigrationModalProps> = ({
  isOpen,
  onClose,
  onMigrated,
  onOpenTargetLibrary,
}) => {
  const {
    categories,
    courses,
    isAdmin,
    createCategory,
    updateCategory,
    showToast,
    invalidateCentralLibrary,
  } = useApp();
  const { language } = useLanguage();
  const isBn = language === 'bn';

  const [isLoadingLegacy, setIsLoadingLegacy] = useState(false);
  const [fetchProgress, setFetchProgress] = useState<LegacyFetchProgress | null>(null);
  const [rawLegacy, setRawLegacy] = useState<LegacyExportRawInput | null>(null);
  const [selectedLegacyCatIds, setSelectedLegacyCatIds] = useState<string[]>([]);
  const [jsonViewMode, setJsonViewMode] = useState<'converted' | 'raw'>('converted');
  const [includeMetadata, setIncludeMetadata] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isQuotaBlocked, setIsQuotaBlocked] = useState(false);

  const [copiedFlag, setCopiedFlag] = useState(false);
  const [showLargeJsonAnyway, setShowLargeJsonAnyway] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [isMigrating, setIsMigrating] = useState(false);
  const [importProgress, setImportProgress] = useState<CentralLibraryImportProgress | null>(null);
  const [migrateError, setMigrateError] = useState<string | null>(null);
  const [migrationResult, setMigrationResult] = useState<{
    category: CourseCategory;
    division: CourseDivision;
    libraryId: string;
    bundle: CentralLibraryBundle;
    importedJson: string;
  } | null>(null);

  const target = useMemo(() => findSsc27ScienceTarget(categories), [categories]);
  const targetPreviewLibraryId = useMemo(() => {
    if (target.category && target.division) {
      return buildCentralLibraryId(target.category.id, target.division.id);
    }
    return null;
  }, [target]);

  useEffect(() => {
    if (!isOpen) return;
    setCopiedFlag(false);
    setMigrateError(null);
  }, [isOpen]);

  const legacySummaries = useMemo(() => {
    if (!rawLegacy) return [];
    return summarizeLegacyLibraryCategories(rawLegacy);
  }, [rawLegacy]);

  const converted = useMemo(() => {
    if (!rawLegacy) return null;
    if (legacySummaries.length > 0 && selectedLegacyCatIds.length === 0) {
      return {
        json: JSON.stringify({ subjects: [] }, null, 2),
        subjectCount: 0,
        chapterCount: 0,
        legacyCategoryCount: 0,
      };
    }
    return convertLegacyLibraryToCentralJson(rawLegacy, {
      selectedLegacyCategoryIds: selectedLegacyCatIds,
      targetLabel: 'SSC 27 → Science',
      includeMetadata,
    });
  }, [rawLegacy, legacySummaries.length, selectedLegacyCatIds, includeMetadata]);

  const rawBackupJson = useMemo(() => {
    if (!rawLegacy) return '';
    return JSON.stringify(
      {
        exportDate: rawLegacy.exportDate,
        projectId: rawLegacy.projectId,
        source: 'legacy_chapter_library_raw',
        summary: {
          categories: rawLegacy.libraryCategories.length,
          subjects: rawLegacy.librarySubjects.length,
          chapters: rawLegacy.libraryChapters.length,
        },
        chapterLibraryCategories: rawLegacy.libraryCategories,
        chapterLibrarySubjects: rawLegacy.librarySubjects,
        chapterLibraryChapters: rawLegacy.libraryChapters,
      },
      null,
      2
    );
  }, [rawLegacy]);

  const displayedJson = useMemo(() => {
    if (migrationResult) return migrationResult.importedJson;
    if (jsonViewMode === 'raw') return rawBackupJson;
    return converted?.json || '';
  }, [migrationResult, jsonViewMode, rawBackupJson, converted]);

  const displayedBytes = useMemo(() => measureUtf8Bytes(displayedJson), [displayedJson]);
  const isTooLargeInline = displayedBytes > MAX_INLINE_TEXTAREA_BYTES && !showLargeJsonAnyway;

  const handleLoadLegacy = async () => {
    if (!isAdmin) {
      setLoadError(
        isBn
          ? 'এই কাজটি করতে অনুমোদিত অ্যাডমিন অ্যাকাউন্টে লগইন থাকতে হবে।'
          : 'You must be signed in as an authorized Admin.'
      );
      return;
    }
    setIsLoadingLegacy(true);
    setLoadError(null);
    setMigrateError(null);
    setIsQuotaBlocked(false);
    setFetchProgress(null);
    setMigrationResult(null);
    setShowLargeJsonAnyway(false);
    try {
      const data = await fetchLegacyLibraryExportData({
        includeCourseContent: false,
        includeLegacyClasses: false,
        cachedCategories: categories,
        cachedCourses: courses,
        onProgress: (p) => setFetchProgress(p),
      });
      setRawLegacy(data);
      const sums = summarizeLegacyLibraryCategories(data);
      setSelectedLegacyCatIds(sums.map((s) => s.id));
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        setIsQuotaBlocked(true);
        setLoadError(
          isBn
            ? 'Firestore-এর দৈনিক কোটা শেষ হয়ে গেছে (429 RESOURCE_EXHAUSTED)। কোটা রিসেট (Pacific মধ্যরাত) বা প্ল্যান আপগ্রেড হলে আবার চেষ্টা করুন।'
            : 'Firestore daily quota is currently exceeded (429 RESOURCE_EXHAUSTED). Please retry after quota resets (midnight Pacific) or upgrade the Firebase plan.'
        );
      } else if (isFirestorePermissionError(err)) {
        setLoadError(
          isBn
            ? 'পুরোনো লাইব্রেরি পড়ার অনুমতি পাওয়া যায়নি। নিশ্চিত করুন আপনি অ্যাডমিন অ্যাকাউন্টে লগইন আছেন।'
            : 'Permission denied reading legacy chapterLibrary collections. Ensure you are signed in as an Admin.'
        );
      } else {
        setLoadError(formatFirestoreErrorMessage(err, 'Failed to load legacy chapter library.'));
      }
    } finally {
      setIsLoadingLegacy(false);
    }
  };

  const handleCopyJson = async (textToCopy?: string) => {
    const content = textToCopy ?? displayedJson;
    if (!content) return;
    const ok = await copyTextToClipboard(content);
    if (ok) {
      setCopiedFlag(true);
      showToast?.(
        isBn ? 'JSON ক্লিপবোর্ডে কপি হয়েছে!' : 'JSON copied to clipboard!',
        'success'
      );
      window.setTimeout(() => setCopiedFlag(false), 2200);
    } else {
      showToast?.(
        isBn
          ? 'অটো-কপি ব্যর্থ হয়েছে। নিচের "Select All" বাটনে ক্লিক করে ম্যানুয়ালি কপি করুন।'
          : 'Auto-copy blocked by browser. Tap "Select All" below and copy manually.',
        'error'
      );
    }
  };

  const handleSelectAll = () => {
    if (isTooLargeInline) {
      setShowLargeJsonAnyway(true);
      window.setTimeout(() => {
        textareaRef.current?.focus();
        textareaRef.current?.select();
      }, 60);
      return;
    }
    textareaRef.current?.focus();
    textareaRef.current?.select();
    textareaRef.current?.setSelectionRange(0, displayedJson.length);
  };

  const handleDownloadJson = () => {
    if (!displayedJson) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const filename = migrationResult
      ? `nexora-ssc-27-science-library-${stamp}.json`
      : jsonViewMode === 'raw'
        ? `nexora-legacy-library-raw-${stamp}.json`
        : `nexora-ssc-27-science-converted-${stamp}.json`;
    downloadJsonFile(filename, displayedJson);
  };

  const toggleLegacyCategory = (id: string) => {
    setSelectedLegacyCatIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const ensureSsc27ScienceTarget = async (): Promise<{
    category: CourseCategory;
    division: CourseDivision;
  }> => {
    const latestMatch = findSsc27ScienceTarget(categories);

    // Case 1: Both exist (ensure hasDivisions is enabled if somehow turned off)
    if (latestMatch.category && latestMatch.division) {
      if (!latestMatch.category.hasDivisions) {
        if (!updateCategory) {
          throw new Error('Category update handler is unavailable.');
        }
        const ok = await updateCategory(latestMatch.category.id, { hasDivisions: true });
        if (!ok) {
          throw new Error('Could not enable divisions on SSC 27 category.');
        }
      }
      return {
        category: { ...latestMatch.category, hasDivisions: true },
        division: latestMatch.division,
      };
    }

    // Case 2: SSC 27 exists, but Science division is missing — add ONLY Science
    if (latestMatch.category && !latestMatch.division) {
      if (!updateCategory) {
        throw new Error('Category update handler is unavailable.');
      }
      const existingDivs = Array.isArray(latestMatch.category.divisions)
        ? latestMatch.category.divisions
        : [];
      const newScienceDiv: CourseDivision = {
        id: generateStableDivisionId(
          'Science',
          existingDivs.map((d) => d.id)
        ),
        name: 'Science',
        nameEn: 'Science',
        nameBn: 'বিজ্ঞান',
        slug: slugifyCategory('Science', 'div'),
        sortOrder: 1,
        isActive: true,
      };
      const nextDivs = [...existingDivs, newScienceDiv];
      const ok = await updateCategory(latestMatch.category.id, {
        hasDivisions: true,
        divisions: nextDivs,
      });
      if (!ok) {
        throw new Error('Could not add the Science division to SSC 27.');
      }
      return {
        category: { ...latestMatch.category, hasDivisions: true, divisions: nextDivs },
        division: newScienceDiv,
      };
    }

    // Case 3: SSC 27 missing — create SSC 27 with ONLY the Science division
    if (!createCategory) {
      throw new Error('Category create handler is unavailable.');
    }
    const scienceDiv: CourseDivision = {
      id: generateStableDivisionId('Science', []),
      name: 'Science',
      nameEn: 'Science',
      nameBn: 'বিজ্ঞান',
      slug: 'science',
      sortOrder: 1,
      isActive: true,
    };
    const created = await createCategory({
      id: 'ssc_27',
      name: 'SSC 27',
      nameEn: 'SSC 27',
      nameBn: 'এসএসসি ২৭',
      slug: 'ssc_27',
      hasDivisions: true,
      divisions: [scienceDiv],
      isActive: true,
      sortOrder: 6,
      displayOrder: 6,
      icon: 'GraduationCap',
      color: '#10b981',
    });
    if (!created) {
      throw new Error('Could not create the SSC 27 category.');
    }
    const resolvedDiv =
      (created.divisions || []).find((d) => d.id === scienceDiv.id) ||
      (created.divisions || [])[0] ||
      scienceDiv;
    return { category: created, division: resolvedDiv };
  };

  const handleRunMigration = async () => {
    if (!rawLegacy || !converted || converted.subjectCount === 0 || isMigrating) return;
    if (!isAdmin) {
      setMigrateError('Admin sign-in is required.');
      return;
    }

    setIsMigrating(true);
    setMigrateError(null);
    setIsQuotaBlocked(false);
    setImportProgress({
      phase: 'preparing',
      message: isBn ? 'SSC 27 → Science টার্গেট যাচাই করা হচ্ছে...' : 'Preparing SSC 27 → Science target...',
      completedOps: 0,
      totalOps: 1,
      chunkIndex: 0,
      totalChunks: 1,
    });

    try {
      const { category: targetCat, division: targetDiv } = await ensureSsc27ScienceTarget();
      const targetLibraryId = buildCentralLibraryId(targetCat.id, targetDiv.id);
      if (!targetLibraryId) {
        throw new Error('Could not compute a valid Central Library ID for SSC 27 → Science.');
      }

      setImportProgress({
        phase: 'preparing',
        message: isBn ? 'বিদ্যমান SSC 27 → Science লাইব্রেরি পড়া হচ্ছে...' : 'Checking existing SSC 27 → Science library...',
        completedOps: 0,
        totalOps: 1,
        chunkIndex: 0,
        totalChunks: 1,
      });

      const existingBundle = await fetchCentralLibrary(targetLibraryId, {
        forceRefresh: true,
        includeInactive: true,
      });

      const cleanImportJson = convertLegacyLibraryToCentralJson(rawLegacy, {
        selectedLegacyCategoryIds: selectedLegacyCatIds,
        targetLabel: 'SSC 27 → Science',
        includeMetadata: false,
      }).json;

      const parsed = parseAndValidateCentralLibraryJson({
        rawJsonText: cleanImportJson,
        libraryId: targetLibraryId,
        categoryId: targetCat.id,
        divisionId: targetDiv.id,
        mode: 'merge',
        existingBundle,
        sourceFormatOverride: 'legacy_migration',
      });

      if (!parsed.isValid) {
        const firstErr = parsed.errors[0]?.message || 'Validation failed on converted JSON.';
        throw new Error(`${firstErr} (${parsed.errors.length} issue${parsed.errors.length === 1 ? '' : 's'})`);
      }

      const res = await executeCentralLibraryImport({
        parsed,
        libraryId: targetLibraryId,
        categoryId: targetCat.id,
        categoryName: getCategoryDisplayName(targetCat, 'en'),
        divisionId: targetDiv.id,
        divisionName: getDivisionDisplayName(targetDiv, 'en'),
        existingBundle,
        filename: 'legacy-chapter-library-migration.json',
        mode: 'merge',
        onProgress: (p) => setImportProgress(p),
      });

      invalidateCentralLibrary?.(targetLibraryId);
      onMigrated?.(targetLibraryId, res.bundle);

      const importedJson = exportCentralLibraryToJson(res.bundle, { includeMetadata: false });
      setMigrationResult({
        category: targetCat,
        division: targetDiv,
        libraryId: targetLibraryId,
        bundle: res.bundle,
        importedJson,
      });

      showToast?.(
        isBn
          ? 'পুরোনো লাইব্রেরি সফলভাবে SSC 27 → Science-এ যুক্ত হয়েছে!'
          : 'Legacy library migrated to SSC 27 → Science (Safe Merge)!',
        'success'
      );
    } catch (err) {
      if (isFirestoreQuotaError(err)) {
        setIsQuotaBlocked(true);
        setMigrateError(
          isBn
            ? 'Firestore দৈনিক কোটা শেষ হয়ে গেছে (429 RESOURCE_EXHAUSTED)। কোটা রিসেট হলে আবার চেষ্টা করুন।'
            : 'Firestore daily quota exceeded (429 RESOURCE_EXHAUSTED). Retry after quota resets or upgrade.'
        );
      } else if (isFirestorePermissionError(err)) {
        setMigrateError(
          isBn
            ? 'অনুমতি প্রত্যাখ্যাত হয়েছে। নিশ্চিত করুন আপডেটেড firestore.rules আপনার nexora-2023 প্রজেক্টে ডিপ্লয় করা হয়েছে।'
            : 'Permission denied. Make sure the updated firestore.rules have been deployed to your nexora-2023 Firebase project.'
        );
      } else {
        setMigrateError(formatFirestoreErrorMessage(err, 'Migration failed.'));
      }
    } finally {
      setIsMigrating(false);
    }
  };

  if (!isOpen) return null;

  const progressPct =
    importProgress && importProgress.totalOps > 0
      ? Math.min(100, Math.round((importProgress.completedOps / importProgress.totalOps) * 100))
      : 0;

  return (
    <div
      id="modal-legacy-ssc27-migration"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-xs"
    >
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--border-color)] flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/20 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-[var(--text-heading)] truncate">
                {isBn
                  ? 'পুরোনো লাইব্রেরি → SSC 27 (Science) মাইগ্রেশন ও JSON কপি'
                  : 'Migrate Old Library → SSC 27 (Science) & Copy JSON'}
              </h3>
              <p className="text-[11px] text-[var(--text-secondary)]">
                {isBn
                  ? 'নিরাপদ MERGE মোডে যুক্ত হবে — পুরোনো chapterLibrary* ডেটা কখনো মুছে ফেলা হবে না।'
                  : 'Imports in safe MERGE mode — old chapterLibrary* Firestore collections are never deleted.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isMigrating}
            onClick={onClose}
            className="p-1.5 rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-secondary)] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Target Status Card */}
          <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/55 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <Database className="w-4 h-4 text-[var(--brand-primary)] shrink-0 mt-0.5" />
              <div className="min-w-0 text-xs">
                {target.category && target.division ? (
                  <>
                    <p className="font-semibold text-[var(--text-heading)]">
                      {isBn ? 'টার্গেট প্রস্তুত: ' : 'Target ready: '}
                      {getCategoryDisplayName(target.category, language)} →{' '}
                      {getDivisionDisplayName(target.division, language)}
                    </p>
                    {targetPreviewLibraryId && (
                      <p className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                        libraryId: {targetPreviewLibraryId}
                      </p>
                    )}
                  </>
                ) : target.category ? (
                  <>
                    <p className="font-semibold text-[var(--text-heading)]">
                      {isBn
                        ? `ক্যাটাগরি পাওয়া গেছে: ${getCategoryDisplayName(target.category, language)}`
                        : `Category found: ${getCategoryDisplayName(target.category, language)}`}
                    </p>
                    <p className="text-[11px] text-amber-600 dark:text-amber-400">
                      {isBn
                        ? 'ইম্পোর্ট করার সময় শুধুমাত্র "Science" বিভাগ চালু/যুক্ত করা হবে (অন্য কোনো বিভাগ তৈরি হবে না)।'
                        : 'On import, only the "Science" division will be enabled/added (no other divisions auto-created).'}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold text-[var(--text-heading)]">
                      {isBn ? 'SSC 27 ক্যাটাগরি এখনো তৈরি নেই' : 'SSC 27 category not found yet'}
                    </p>
                    <p className="text-[11px] text-amber-600 dark:text-amber-400">
                      {isBn
                        ? 'ইম্পোর্ট করার সময় "SSC 27" এবং এর অধীনে শুধুমাত্র "Science" বিভাগ তৈরি করা হবে।'
                        : 'On import, "SSC 27" will be created with only the "Science" division.'}
                    </p>
                  </>
                )}
              </div>
            </div>
            <span className="text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1 shrink-0">
              <ShieldCheck className="w-3.5 h-3.5" />
              {isBn ? 'নন-ডেস্ট্রাকটিভ' : 'Non-destructive'}
            </span>
          </div>

          {/* Success State */}
          {migrationResult ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2">
                <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold text-sm">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>
                    {isBn
                      ? 'মাইগ্রেশন সফল হয়েছে!'
                      : 'Migration completed successfully!'}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-primary)]">
                  {getCategoryDisplayName(migrationResult.category, language)} →{' '}
                  {getDivisionDisplayName(migrationResult.division, language)}{' '}
                  ({migrationResult.bundle.subjects.length} {isBn ? 'বিষয়' : 'subjects'},{' '}
                  {migrationResult.bundle.chapters.length} {isBn ? 'অধ্যায়' : 'chapters'},{' '}
                  {migrationResult.bundle.lectures.length} {isBn ? 'লেকচার' : 'lectures'})
                </p>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  {isBn
                    ? 'পুরোনো chapterLibrary* Firestore কালেকশনগুলো মুছে ফেলা হয়নি। আপনি চাইলে নিচ থেকে JSON কপি বা ডাউনলোড করে ব্যাকআপ রাখতে পারেন।'
                    : 'Old chapterLibrary* Firestore collections were NOT deleted. You can copy or download the JSON below anytime.'}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Step 1: Load Old Library */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-heading)]">
                    {isBn ? 'ধাপ ১: পুরোনো লাইব্রেরি লোড করুন' : 'Step 1: Load Old Chapter Library'}
                  </span>
                  <button
                    id="btn-load-legacy-for-ssc27"
                    type="button"
                    disabled={isLoadingLegacy || isMigrating}
                    onClick={() => void handleLoadLegacy()}
                    className="px-3.5 py-2 rounded-xl btn-nexora-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isLoadingLegacy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {rawLegacy
                        ? isBn
                          ? 'আবার লোড করুন'
                          : 'Reload Old Library'
                        : isBn
                          ? 'Firestore থেকে লোড করুন'
                          : 'Load Old Library from Firestore'}
                    </span>
                  </button>
                </div>

                {isLoadingLegacy && fetchProgress && (
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {fetchProgress.stage} ({fetchProgress.docsReadSoFar} docs)
                  </p>
                )}

                {loadError && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300 space-y-1.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{loadError}</span>
                    </div>
                    {isQuotaBlocked && (
                      <a
                        href={QUOTA_UPGRADE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold underline"
                      >
                        {isBn ? 'Firebase Console কোটা/প্ল্যান দেখুন' : 'Open Firebase Console Quota / Upgrade'}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>

              {/* Step 2: Select legacy categories */}
              {rawLegacy && (
                <div className="space-y-3 pt-2 border-t border-[var(--border-color)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--text-heading)]">
                      {isBn
                        ? 'ধাপ ২: কোন কোন পুরোনো ক্যাটাগরি যোগ করবেন'
                        : 'Step 2: Choose legacy categories to include'}
                    </span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setSelectedLegacyCatIds(legacySummaries.map((s) => s.id))}
                        className="text-[var(--brand-primary)] font-semibold hover:underline cursor-pointer"
                      >
                        {isBn ? 'সব বাছাই' : 'Select all'}
                      </button>
                      <span className="text-[var(--text-muted)]">·</span>
                      <button
                        type="button"
                        onClick={() => setSelectedLegacyCatIds([])}
                        className="text-[var(--text-secondary)] hover:underline cursor-pointer"
                      >
                        {isBn ? 'সব বাদ' : 'Clear'}
                      </button>
                    </div>
                  </div>

                  {legacySummaries.length === 0 ? (
                    <p className="text-xs text-[var(--text-secondary)] rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/40 p-3">
                      {isBn
                        ? 'পুরোনো chapterLibrary* কালেকশনে কোনো বিষয় বা অধ্যায় পাওয়া যায়নি।'
                        : 'No legacy subjects or chapters were found in chapterLibrary* collections.'}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {legacySummaries.map((item) => {
                        const checked = selectedLegacyCatIds.includes(item.id);
                        return (
                          <label
                            key={item.id}
                            className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'border-[var(--brand-primary)]/40 bg-[var(--brand-soft)]/50'
                                : 'border-[var(--border-color)] bg-[var(--surface-secondary)]/30 opacity-75'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleLegacyCategory(item.id)}
                                className="rounded accent-[var(--brand-primary)]"
                              />
                              <span className="font-semibold text-[var(--text-heading)] truncate">
                                {item.name}
                              </span>
                            </span>
                            <span className="text-[11px] font-inter tabular-nums text-[var(--text-secondary)] shrink-0">
                              {item.subjectCount} sub · {item.chapterCount} ch
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {converted && (
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
                      <span>
                        <strong className="text-[var(--text-heading)] font-inter tabular-nums">
                          {converted.subjectCount}
                        </strong>{' '}
                        {isBn ? 'টি বিষয়' : 'subjects'}
                      </span>
                      <span>·</span>
                      <span>
                        <strong className="text-[var(--text-heading)] font-inter tabular-nums">
                          {converted.chapterCount}
                        </strong>{' '}
                        {isBn ? 'টি অধ্যায়' : 'chapters'}
                      </span>
                      <span>·</span>
                      <span className="font-inter tabular-nums">{formatByteSize(displayedBytes)}</span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* Copyable JSON Panel */}
          {(rawLegacy || migrationResult) && displayedJson && (
            <div className="space-y-2 pt-2 border-t border-[var(--border-color)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <FileJson className="w-4 h-4 text-[var(--brand-primary)]" />
                  <span className="text-xs font-bold text-[var(--text-heading)]">
                    {migrationResult
                      ? isBn
                        ? 'ইম্পোর্ট হওয়া JSON (কপি করুন)'
                        : 'Imported SSC 27 → Science JSON'
                      : isBn
                        ? 'JSON প্রিভিউ ও কপি'
                        : 'JSON Preview & Copy'}
                  </span>
                  {!migrationResult && (
                    <div className="inline-flex rounded-lg border border-[var(--border-color)] overflow-hidden text-[11px] ml-1">
                      <button
                        type="button"
                        onClick={() => setJsonViewMode('converted')}
                        className={`px-2 py-0.5 cursor-pointer ${
                          jsonViewMode === 'converted'
                            ? 'bg-[var(--brand-primary)] text-white font-semibold'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]'
                        }`}
                      >
                        {isBn ? 'কনভার্টেড' : 'Converted'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setJsonViewMode('raw')}
                        className={`px-2 py-0.5 cursor-pointer ${
                          jsonViewMode === 'raw'
                            ? 'bg-[var(--brand-primary)] text-white font-semibold'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]'
                        }`}
                      >
                        {isBn ? 'র ব্যাকআপ' : 'Raw Backup'}
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {!migrationResult && jsonViewMode === 'converted' && (
                    <label className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] mr-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeMetadata}
                        onChange={(e) => setIncludeMetadata(e.target.checked)}
                        className="accent-[var(--brand-primary)]"
                      />
                      <span>{isBn ? 'মেটাডেটা' : 'Metadata'}</span>
                    </label>
                  )}
                  <button
                    id="btn-copy-ssc27-migration-json"
                    type="button"
                    onClick={() => void handleCopyJson()}
                    className="px-2.5 py-1.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/30 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-90"
                  >
                    {copiedFlag ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedFlag ? (isBn ? 'কপি হয়েছে' : 'Copied') : isBn ? 'JSON কপি' : 'Copy JSON'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectAll}
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {isBn ? 'সব সিলেক্ট' : 'Select All'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>.json</span>
                  </button>
                </div>
              </div>

              {isTooLargeInline ? (
                <div className="rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/50 p-4 text-xs text-[var(--text-secondary)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span>
                    {isBn
                      ? `JSON ফাইলটি বড় (${formatByteSize(displayedBytes)})। সরাসরি উপরের "JSON কপি" বা ".json" বাটন ব্যবহার করুন।`
                      : `JSON is large (${formatByteSize(displayedBytes)}). Use "Copy JSON" or ".json" download above for best performance.`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowLargeJsonAnyway(true)}
                    className="text-[var(--brand-primary)] font-semibold underline shrink-0 cursor-pointer"
                  >
                    {isBn ? 'তবুও দেখান' : 'Render anyway'}
                  </button>
                </div>
              ) : (
                <textarea
                  ref={textareaRef}
                  readOnly
                  value={displayedJson}
                  rows={10}
                  spellCheck={false}
                  className="w-full rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/70 p-3 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)] resize-y"
                />
              )}
            </div>
          )}

          {/* Import Progress */}
          {isMigrating && importProgress && (
            <div className="rounded-xl border border-[var(--brand-primary)]/30 bg-[var(--brand-soft)]/40 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--text-heading)] flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--brand-primary)]" />
                  {importProgress.message}
                </span>
                <span className="font-inter tabular-nums text-[11px] text-[var(--text-secondary)]">
                  {progressPct}%
                </span>
              </div>
              <progress
                value={progressPct}
                max={100}
                className="w-full h-1.5 rounded-full overflow-hidden accent-[var(--brand-primary)]"
              />
            </div>
          )}

          {migrateError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300 space-y-1.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{migrateError}</span>
              </div>
              {isQuotaBlocked && (
                <a
                  href={QUOTA_UPGRADE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold underline"
                >
                  {isBn ? 'Firebase Console কোটা/প্ল্যান দেখুন' : 'Open Firebase Console Quota / Upgrade'}
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[var(--border-color)] flex flex-wrap items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={isMigrating}
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer disabled:opacity-50"
          >
            {isBn ? 'বন্ধ করুন' : 'Close'}
          </button>

          {migrationResult ? (
            <>
              <button
                type="button"
                onClick={() => void handleCopyJson(migrationResult.importedJson)}
                className="px-4 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--surface-secondary)]"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{isBn ? 'JSON কপি করুন' : 'Copy Imported JSON'}</span>
              </button>
              {onOpenTargetLibrary && (
                <button
                  type="button"
                  onClick={() => {
                    const { category, division } = migrationResult;
                    onClose();
                    onOpenTargetLibrary(category, division);
                  }}
                  className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>{isBn ? 'SSC 27 → Science লাইব্রেরি খুলুন' : 'Open SSC 27 → Science Library'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          ) : (
            <button
              id="btn-execute-ssc27-migration"
              type="button"
              disabled={!rawLegacy || !converted || converted.subjectCount === 0 || isMigrating || isLoadingLegacy}
              onClick={() => void handleRunMigration()}
              className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isMigrating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {isBn
                  ? 'SSC 27 → Science-এ ইম্পোর্ট করুন (Safe Merge)'
                  : 'Import into SSC 27 → Science (Safe Merge)'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
