import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Database,
  Download,
  Edit2,
  ExternalLink,
  FileJson,
  FileText,
  History,
  Layers,
  Loader2,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import type {
  CentralLibraryBundle,
  CentralLibraryChapter,
  CentralLibraryImportMode,
  CentralLibraryLecture,
  CentralLibrarySubject,
  CourseCategory,
  CourseDivision,
  LibraryImportHistoryRecord,
} from '../../types';
import {
  buildCentralLibraryId,
  getCategoryDisplayName,
  getDivisionDisplayName,
} from '../../lib/categoryService';
import {
  convertLegacyLibraryToCentralJson,
  exportCentralLibraryToJson,
  generateCentralLibrarySampleJson,
  parseAndValidateCentralLibraryJson,
  type ParsedCentralLibraryImport,
} from '../../lib/centralLibraryParser';
import {
  deleteCentralLibraryChapter,
  deleteCentralLibraryLecture,
  deleteCentralLibrarySubject,
  executeCentralLibraryImport,
  fetchCentralLibrary,
  fetchLibraryImportHistory,
  upsertCentralLibraryChapter,
  upsertCentralLibraryLecture,
  upsertCentralLibrarySubject,
  type CentralLibraryImportProgress,
} from '../../lib/centralLibraryService';
import {
  fetchLegacyLibraryExportData,
  isFirestorePermissionError,
  isFirestoreQuotaError,
} from '../../lib/legacyChapterLibraryExportService';
import {
  copyTextToClipboard,
  downloadJsonFile,
  formatByteSize,
  measureUtf8Bytes,
} from '../../lib/clipboardUtils';
import { formatFirestoreErrorMessage } from '../../lib/firebase';

export interface CategoryLibraryDrawerModalProps {
  isOpen: boolean;
  category: CourseCategory | null;
  division?: CourseDivision | null;
  initialTab?: 'tree' | 'import' | 'export' | 'history';
  onClose: () => void;
  onLibraryChanged?: (libraryId: string, bundle: CentralLibraryBundle | null) => void;
  onOpenSsc27Migration?: () => void;
}

type DrawerTab = 'tree' | 'import' | 'export' | 'history';

const MAX_INLINE_TEXTAREA_BYTES = 1.5 * 1024 * 1024;
const QUOTA_UPGRADE_URL =
  'https://console.firebase.google.com/project/nexora-2023/firestore/databases/(default)/data?openUpgradeDialog=true';

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CategoryLibraryDrawerModal: React.FC<CategoryLibraryDrawerModalProps> = ({
  isOpen,
  category,
  division = null,
  initialTab = 'tree',
  onClose,
  onLibraryChanged,
  onOpenSsc27Migration,
}) => {
  const { isAdmin, showToast, invalidateCentralLibrary, categories, courses } = useApp();
  const { language } = useLanguage();
  const isBn = language === 'bn';

  const categoryId = category?.id || '';
  const divisionId = division?.id || null;
  const libraryId = useMemo(
    () => buildCentralLibraryId(categoryId, divisionId),
    [categoryId, divisionId]
  );

  const categoryLabel = category ? getCategoryDisplayName(category, language) : '';
  const divisionLabel = division ? getDivisionDisplayName(division, language) : null;
  const scopeLabel = divisionLabel ? `${categoryLabel} → ${divisionLabel}` : categoryLabel;

  const [activeTab, setActiveTab] = useState<DrawerTab>(initialTab);
  const [bundle, setBundle] = useState<CentralLibraryBundle | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<{
    message: string;
    isQuota: boolean;
    isPermission: boolean;
  } | null>(null);

  // Tree view state
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSubIds, setExpandedSubIds] = useState<Record<string, boolean>>({});
  const [expandedChapIds, setExpandedChapIds] = useState<Record<string, boolean>>({});
  const [isMutatingTree, setIsMutatingTree] = useState(false);

  // Inline Subject editor
  const [subjectEditor, setSubjectEditor] = useState<{
    existing?: CentralLibrarySubject | null;
    name: string;
    nameBn: string;
    sortOrder: string;
  } | null>(null);

  // Inline Chapter editor
  const [chapterEditor, setChapterEditor] = useState<{
    subjectId: string;
    existing?: CentralLibraryChapter | null;
    number: string;
    name: string;
    nameBn: string;
  } | null>(null);

  // Inline Lecture editor
  const [lectureEditor, setLectureEditor] = useState<{
    subjectId: string;
    chapterId: string;
    existing?: CentralLibraryLecture | null;
    title: string;
    titleBn: string;
    sortOrder: string;
    lectureType: 'regular' | 'full';
    videoUrl: string;
    pdfUrl: string;
    slideUrl: string;
  } | null>(null);

  // Import state
  const [importMode, setImportMode] = useState<CentralLibraryImportMode>('merge');
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [rawJsonText, setRawJsonText] = useState('');
  const [importFilename, setImportFilename] = useState('pasted.json');
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<CentralLibraryImportProgress | null>(null);
  const [importError, setImportError] = useState<{ message: string; isQuota: boolean } | null>(null);
  const [isLoadingLegacyIntoEditor, setIsLoadingLegacyIntoEditor] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Export / Copy state
  const [includeExportMetadata, setIncludeExportMetadata] = useState(false);
  const [copiedFlag, setCopiedFlag] = useState(false);
  const exportTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // History state
  const [history, setHistory] = useState<LibraryImportHistoryRecord[] | null>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadLibrary = useCallback(
    async (forceRefresh = false) => {
      if (!libraryId) return;
      setIsLoading(true);
      setLoadError(null);
      try {
        const result = await fetchCentralLibrary(libraryId, {
          forceRefresh,
          includeInactive: true,
        });
        setBundle(result);
        onLibraryChanged?.(libraryId, result);
      } catch (err) {
        const isQuota = isFirestoreQuotaError(err);
        const isPermission = isFirestorePermissionError(err);
        setLoadError({
          isQuota,
          isPermission,
          message: isQuota
            ? isBn
              ? 'Firestore (nexora-2023) এর দৈনিক কোটা শেষ হয়ে গেছে (429 RESOURCE_EXHAUSTED)। কোটা রিসেট হলে আবার চেষ্টা করুন।'
              : 'Firestore (nexora-2023) daily quota is exceeded (429 RESOURCE_EXHAUSTED). Please retry after quota resets.'
            : isPermission
            ? isBn
              ? 'অনুমতি নেই (permission-denied): অনুগ্রহ করে নিশ্চিত করুন নতুন firestore.rules আপনার nexora-2023 প্রোজেক্টে ডেপ্লয় করা হয়েছে।'
              : 'Permission denied. Make sure the updated firestore.rules are deployed to nexora-2023 and you are signed in as Admin.'
            : formatFirestoreErrorMessage(err, 'Failed to load central library.'),
        });
      } finally {
        setIsLoading(false);
      }
    },
    [libraryId, isBn, onLibraryChanged]
  );

  useEffect(() => {
    if (!isOpen || !libraryId) return;
    setActiveTab(initialTab);
    setSearchQuery('');
    setSubjectEditor(null);
    setChapterEditor(null);
    setLectureEditor(null);
    setImportError(null);
    setReplaceConfirmed(false);
    setHistory(null);
    setHistoryError(null);
    void loadLibrary(false);
  }, [isOpen, libraryId, initialTab, loadLibrary]);

  const loadHistory = useCallback(async () => {
    if (!libraryId) return;
    setIsLoadingHistory(true);
    setHistoryError(null);
    try {
      const records = await fetchLibraryImportHistory(libraryId);
      setHistory(records);
    } catch (err) {
      setHistoryError(
        isFirestoreQuotaError(err)
          ? 'Firestore quota exceeded (429 RESOURCE_EXHAUSTED).'
          : formatFirestoreErrorMessage(err, 'Failed to load import history.')
      );
    } finally {
      setIsLoadingHistory(false);
    }
  }, [libraryId]);

  useEffect(() => {
    if (isOpen && activeTab === 'history' && history === null && !isLoadingHistory && libraryId) {
      void loadHistory();
    }
  }, [isOpen, activeTab, history, isLoadingHistory, libraryId, loadHistory]);

  const parsedPreview: ParsedCentralLibraryImport | null = useMemo(() => {
    if (!rawJsonText.trim() || !libraryId || !categoryId) return null;
    return parseAndValidateCentralLibraryJson({
      rawJsonText,
      libraryId,
      categoryId,
      divisionId,
      mode: importMode,
      existingBundle: bundle,
    });
  }, [rawJsonText, libraryId, categoryId, divisionId, importMode, bundle]);

  const exportJsonText = useMemo(() => {
    if (!bundle) {
      return includeExportMetadata
        ? JSON.stringify(
            {
              exportVersion: '2.0.0',
              libraryId,
              categoryId,
              categoryName: categoryLabel,
              divisionId,
              divisionName: divisionLabel,
              summary: { totalSubjects: 0, totalChapters: 0, totalLectures: 0 },
              subjects: [],
            },
            null,
            2
          )
        : JSON.stringify({ subjects: [] }, null, 2);
    }
    return exportCentralLibraryToJson(bundle, { includeMetadata: includeExportMetadata });
  }, [bundle, includeExportMetadata, libraryId, categoryId, categoryLabel, divisionId, divisionLabel]);

  const exportByteSize = useMemo(() => measureUtf8Bytes(exportJsonText), [exportJsonText]);

  const filteredTree = useMemo(() => {
    if (!bundle) return [];
    const q = searchQuery.trim().toLowerCase();
    const chapsBySub = new Map<string, CentralLibraryChapter[]>();
    for (const ch of bundle.chapters) {
      const list = chapsBySub.get(ch.subjectId);
      if (list) list.push(ch);
      else chapsBySub.set(ch.subjectId, [ch]);
    }
    const lecsByChap = new Map<string, CentralLibraryLecture[]>();
    for (const lec of bundle.lectures) {
      const list = lecsByChap.get(lec.chapterId);
      if (list) list.push(lec);
      else lecsByChap.set(lec.chapterId, [lec]);
    }

    return bundle.subjects
      .map((sub) => {
        const subChaps = (chapsBySub.get(sub.id) || []).map((ch) => ({
          chapter: ch,
          lectures: lecsByChap.get(ch.id) || [],
        }));
        if (!q) return { subject: sub, chapters: subChaps };

        const subMatches =
          sub.name.toLowerCase().includes(q) || (sub.nameBn || '').toLowerCase().includes(q);
        if (subMatches) return { subject: sub, chapters: subChaps };

        const matchedChaps = subChaps
          .map((entry) => {
            const chapMatches =
              entry.chapter.name.toLowerCase().includes(q) ||
              (entry.chapter.nameBn || '').toLowerCase().includes(q) ||
              String(entry.chapter.number).includes(q);
            if (chapMatches) return entry;
            const matchedLecs = entry.lectures.filter(
              (l) =>
                l.title.toLowerCase().includes(q) || (l.titleBn || '').toLowerCase().includes(q)
            );
            return matchedLecs.length > 0 ? { ...entry, lectures: matchedLecs } : null;
          })
          .filter((x): x is { chapter: CentralLibraryChapter; lectures: CentralLibraryLecture[] } =>
            Boolean(x)
          );

        return matchedChaps.length > 0 ? { subject: sub, chapters: matchedChaps } : null;
      })
      .filter(
        (
          x
        ): x is {
          subject: CentralLibrarySubject;
          chapters: Array<{ chapter: CentralLibraryChapter; lectures: CentralLibraryLecture[] }>;
        } => Boolean(x)
      );
  }, [bundle, searchQuery]);

  if (!isOpen || !category || !libraryId) return null;

  const isSsc27Science =
    /ssc.*(27|2027)|এসএসসি.*২৭/i.test(
      `${category.id} ${category.slug} ${category.name || ''} ${category.nameEn || ''} ${category.nameBn || ''}`
    ) &&
    Boolean(division) &&
    /sci|বিজ্ঞান/i.test(
      `${division?.slug || ''} ${division?.name || ''} ${division?.nameEn || ''} ${division?.nameBn || ''}`
    );

  const notifyUpdated = (next: CentralLibraryBundle | null) => {
    setBundle(next);
    invalidateCentralLibrary?.(libraryId);
    onLibraryChanged?.(libraryId, next);
  };

  const handleCopyJson = async (text: string = exportJsonText) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedFlag(true);
      window.setTimeout(() => setCopiedFlag(false), 2000);
      showToast(isBn ? 'JSON ক্লিপবোর্ডে কপি হয়েছে' : 'JSON copied to clipboard', 'success');
      return;
    }
    if (exportTextareaRef.current) {
      exportTextareaRef.current.focus();
      exportTextareaRef.current.select();
    }
    showToast(
      isBn
        ? 'সরাসরি কপি করা যায়নি—নিচের বক্স থেকে Select করে কপি বা Download করুন।'
        : 'Clipboard blocked—select text in the box or click Download.',
      'warning'
    );
  };

  const handleDownloadJson = () => {
    const slugPart = (division?.slug || category.slug || libraryId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `nexora-library-${category.slug || category.id}${division ? `-${slugPart}` : ''}.json`;
    downloadJsonFile(filename, exportJsonText);
    showToast(isBn ? `${filename} ডাউনলোড শুরু হয়েছে` : `Downloading ${filename}`, 'success');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFilename(file.name);
    setImportError(null);
    const reader = new FileReader();
    reader.onload = () => {
      setRawJsonText(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      setImportError({ message: 'Failed to read selected file.', isQuota: false });
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleLoadLegacyIntoEditor = async () => {
    setIsLoadingLegacyIntoEditor(true);
    setImportError(null);
    try {
      const raw = await fetchLegacyLibraryExportData({
        includeCourseContent: false,
        includeLegacyClasses: false,
        cachedCategories: categories,
        cachedCourses: courses,
      });
      const converted = convertLegacyLibraryToCentralJson(raw, {
        targetLabel: scopeLabel,
        includeMetadata: false,
      });
      setRawJsonText(converted.json);
      setImportFilename('legacy-chapter-library-converted.json');
      setImportMode('merge');
      showToast(
        isBn
          ? `পুরোনো লাইব্রেরি লোড হয়েছে: ${converted.subjectCount} বিষয়, ${converted.chapterCount} অধ্যায়`
          : `Loaded legacy library: ${converted.subjectCount} subjects, ${converted.chapterCount} chapters`,
        'success'
      );
    } catch (err) {
      setImportError({
        isQuota: isFirestoreQuotaError(err),
        message: isFirestoreQuotaError(err)
          ? 'Firestore quota exceeded (429 RESOURCE_EXHAUSTED). Cannot read legacy library right now.'
          : formatFirestoreErrorMessage(err, 'Failed to read legacy library.'),
      });
    } finally {
      setIsLoadingLegacyIntoEditor(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!isAdmin) {
      showToast(isBn ? 'শুধুমাত্র অ্যাডমিন ইমপোর্ট করতে পারবেন।' : 'Admin access required.', 'error');
      return;
    }
    if (!parsedPreview || !parsedPreview.isValid) return;
    if (importMode === 'replace' && !replaceConfirmed) return;

    setIsImporting(true);
    setImportError(null);
    try {
      const res = await executeCentralLibraryImport({
        parsed: parsedPreview,
        libraryId,
        categoryId,
        categoryName: category.name || category.nameEn || categoryLabel,
        divisionId,
        divisionName: division ? division.name || division.nameEn || divisionLabel : null,
        existingBundle: bundle,
        filename: importFilename,
        mode: importMode,
        onProgress: setImportProgress,
      });
      notifyUpdated(res.bundle);
      setHistory((prev) => (prev ? [res.historyRecord, ...prev] : [res.historyRecord]));
      setReplaceConfirmed(false);
      showToast(
        isBn
          ? `লাইব্রেরি ইমপোর্ট সম্পন্ন: +${parsedPreview.counts.newRecords} নতুন, ~${parsedPreview.counts.updatedRecords} আপডেট`
          : `Library import completed: +${parsedPreview.counts.newRecords} new, ~${parsedPreview.counts.updatedRecords} updated`,
        'success'
      );
      setActiveTab('tree');
    } catch (err) {
      setImportError({
        isQuota: isFirestoreQuotaError(err),
        message: isFirestoreQuotaError(err)
          ? 'Firestore quota exceeded (429 RESOURCE_EXHAUSTED). Partial brand-new imports stay hidden; retry after quota resets.'
          : formatFirestoreErrorMessage(err, 'Import failed.'),
      });
    } finally {
      setIsImporting(false);
      setImportProgress(null);
    }
  };

  const handleSaveSubject = async () => {
    if (!subjectEditor || !subjectEditor.name.trim()) return;
    setIsMutatingTree(true);
    try {
      const next = await upsertCentralLibrarySubject({
        bundle,
        libraryId,
        categoryId,
        categoryName: category.name || category.nameEn || categoryLabel,
        divisionId,
        divisionName: division ? division.name || division.nameEn || divisionLabel : null,
        existingSubject: subjectEditor.existing || null,
        name: subjectEditor.name,
        nameBn: subjectEditor.nameBn,
        sortOrder: Number(subjectEditor.sortOrder) || (bundle?.subjects.length || 0) + 1,
      });
      notifyUpdated(next);
      setSubjectEditor(null);
      showToast(isBn ? 'বিষয় সংরক্ষিত হয়েছে' : 'Subject saved', 'success');
    } catch (err) {
      showToast(formatFirestoreErrorMessage(err, 'Failed to save subject.'), 'error');
    } finally {
      setIsMutatingTree(false);
    }
  };

  const handleDeleteSubject = async (sub: CentralLibrarySubject) => {
    if (!bundle) return;
    setIsMutatingTree(true);
    try {
      const next = await deleteCentralLibrarySubject(bundle, sub.id);
      notifyUpdated(next);
      showToast(isBn ? `"${sub.name}" মুছে ফেলা হয়েছে` : `Deleted "${sub.name}"`, 'success');
    } catch (err) {
      showToast(formatFirestoreErrorMessage(err, 'Failed to delete subject.'), 'error');
    } finally {
      setIsMutatingTree(false);
    }
  };

  const handleSaveChapter = async () => {
    if (!bundle || !chapterEditor || !chapterEditor.name.trim()) return;
    setIsMutatingTree(true);
    try {
      const next = await upsertCentralLibraryChapter({
        bundle,
        subjectId: chapterEditor.subjectId,
        existingChapter: chapterEditor.existing || null,
        number: Number(chapterEditor.number) || 1,
        name: chapterEditor.name,
        nameBn: chapterEditor.nameBn,
      });
      notifyUpdated(next);
      setChapterEditor(null);
      setExpandedSubIds((prev) => ({ ...prev, [chapterEditor.subjectId]: true }));
      showToast(isBn ? 'অধ্যায় সংরক্ষিত হয়েছে' : 'Chapter saved', 'success');
    } catch (err) {
      showToast(formatFirestoreErrorMessage(err, 'Failed to save chapter.'), 'error');
    } finally {
      setIsMutatingTree(false);
    }
  };

  const handleDeleteChapter = async (chap: CentralLibraryChapter) => {
    if (!bundle) return;
    setIsMutatingTree(true);
    try {
      const next = await deleteCentralLibraryChapter(bundle, chap.id);
      notifyUpdated(next);
      showToast(isBn ? `অধ্যায় ${chap.number} মুছে ফেলা হয়েছে` : `Deleted chapter ${chap.number}`, 'success');
    } catch (err) {
      showToast(formatFirestoreErrorMessage(err, 'Failed to delete chapter.'), 'error');
    } finally {
      setIsMutatingTree(false);
    }
  };

  const handleSaveLecture = async () => {
    if (!bundle || !lectureEditor || !lectureEditor.title.trim()) return;
    setIsMutatingTree(true);
    try {
      const pdfUrl = lectureEditor.pdfUrl.trim();
      const slideUrl = lectureEditor.slideUrl.trim();
      const next = await upsertCentralLibraryLecture({
        bundle,
        subjectId: lectureEditor.subjectId,
        chapterId: lectureEditor.chapterId,
        existingLecture: lectureEditor.existing || null,
        title: lectureEditor.title,
        titleBn: lectureEditor.titleBn,
        sortOrder: Number(lectureEditor.sortOrder) || 1,
        lectureType: lectureEditor.lectureType,
        videoUrl: lectureEditor.videoUrl.trim(),
        pdfFiles: pdfUrl
          ? [
              ...(lectureEditor.existing?.pdfFiles?.filter((p) => p.url !== pdfUrl) || []),
              {
                id: `pdf_${Date.now().toString(36)}`,
                name: `${lectureEditor.title.trim()} PDF`,
                url: pdfUrl,
                icon: 'FileText',
                enabled: true,
                order: 1,
              },
            ]
          : lectureEditor.existing?.pdfFiles,
        slides: slideUrl
          ? [
              {
                id: `sld_${Date.now().toString(36)}`,
                title: `${lectureEditor.title.trim()} Slide`,
                url: slideUrl,
                slideUrl,
                sourceType: 'google_slides',
                icon: 'FileText',
                order: 1,
              },
            ]
          : lectureEditor.existing?.slides,
      });
      notifyUpdated(next);
      setLectureEditor(null);
      setExpandedChapIds((prev) => ({ ...prev, [lectureEditor.chapterId]: true }));
      showToast(isBn ? 'লেকচার সংরক্ষিত হয়েছে' : 'Lecture saved', 'success');
    } catch (err) {
      showToast(formatFirestoreErrorMessage(err, 'Failed to save lecture.'), 'error');
    } finally {
      setIsMutatingTree(false);
    }
  };

  const handleDeleteLecture = async (lec: CentralLibraryLecture) => {
    if (!bundle) return;
    setIsMutatingTree(true);
    try {
      const next = await deleteCentralLibraryLecture(bundle, lec.id);
      notifyUpdated(next);
      showToast(isBn ? 'লেকচার মুছে ফেলা হয়েছে' : 'Lecture deleted', 'success');
    } catch (err) {
      showToast(formatFirestoreErrorMessage(err, 'Failed to delete lecture.'), 'error');
    } finally {
      setIsMutatingTree(false);
    }
  };

  const totalSubjects = bundle?.subjects.length || 0;
  const totalChapters = bundle?.chapters.length || 0;
  const totalLectures = bundle?.lectures.length || 0;

  return (
    <div
      className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-5 overflow-hidden overscroll-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="central-library-modal-title"
    >
      <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-5xl w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl card-ambient-glow">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/25 flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3
                  id="central-library-modal-title"
                  className="text-base font-bold text-[var(--text-heading)] truncate"
                >
                  {isBn ? 'চ্যাপ্টার লাইব্রেরি' : 'Chapter Library'} — {scopeLabel}
                </h3>
                {bundle?.library?.version ? (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)] font-inter">
                    v{bundle.library.version}
                  </span>
                ) : null}
                {bundle?.library?.importStatus === 'failed' && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/30">
                    {isBn ? 'শেষ ইমপোর্ট ব্যর্থ' : 'Last import failed'}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-mono text-[10.5px] text-[var(--text-muted)]">{libraryId}</span>
                <span>·</span>
                <span className="font-inter tabular-nums">
                  {totalSubjects} {isBn ? 'বিষয়' : 'subjects'} · {totalChapters}{' '}
                  {isBn ? 'অধ্যায়' : 'chapters'} · {totalLectures} {isBn ? 'লেকচার' : 'lectures'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
            <button
              type="button"
              id="btn-quick-copy-library-json"
              onClick={() => void handleCopyJson(exportJsonText)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-[var(--surface-secondary)] hover:bg-[var(--brand-soft)] text-[var(--text-primary)] hover:text-[var(--brand-primary)] border border-[var(--border-color)] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {copiedFlag ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedFlag ? (isBn ? 'কপি হয়েছে' : 'Copied') : isBn ? 'JSON কপি' : 'Copy JSON'}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadLibrary(true)}
              disabled={isLoading}
              title={isBn ? 'রিফ্রেশ করুন' : 'Refresh library'}
              className="p-2 rounded-xl border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-2 rounded-xl border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-6 pt-3 pb-0 border-b border-[var(--border-color)] flex items-center gap-1 overflow-x-auto shrink-0">
          {(
            [
              { id: 'tree', labelEn: 'Subjects & Chapters', labelBn: 'বিষয় ও অধ্যায়', Icon: Layers },
              { id: 'import', labelEn: 'JSON Import', labelBn: 'JSON ইমপোর্ট', Icon: Upload },
              { id: 'export', labelEn: 'Copy / Export JSON', labelBn: 'JSON কপি / এক্সপোর্ট', Icon: FileJson },
              { id: 'history', labelEn: 'Import History', labelBn: 'ইমপোর্ট ইতিহাস', Icon: History },
            ] as const
          ).map(({ id, labelEn, labelBn, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                id={`tab-central-library-${id}`}
                onClick={() => setActiveTab(id)}
                className={`px-3.5 py-2.5 text-xs font-semibold inline-flex items-center gap-1.5 border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--brand-primary)] text-[var(--brand-primary)]'
                    : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{isBn ? labelBn : labelEn}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {loadError && (
            <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 space-y-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{loadError.message}</p>
              </div>
              {loadError.isQuota && (
                <a
                  href={QUOTA_UPGRADE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-300 underline underline-offset-2"
                >
                  <span>Open Firebase Console (nexora-2023)</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {/* TAB 1: TREE */}
          {activeTab === 'tree' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={isBn ? 'বিষয়, অধ্যায় বা লেকচার খুঁজুন...' : 'Search subjects, chapters, lectures...'}
                    className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-primary)]"
                  />
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setActiveTab('import')}
                    className="px-3 py-2 rounded-xl text-xs font-semibold border border-[var(--border-color)] bg-[var(--surface-secondary)] text-[var(--text-primary)] hover:border-[var(--brand-primary)]/40 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isBn ? 'JSON ইমপোর্ট' : 'Import JSON'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isMutatingTree}
                    onClick={() =>
                      setSubjectEditor({
                        existing: null,
                        name: '',
                        nameBn: '',
                        sortOrder: String((bundle?.subjects.length || 0) + 1),
                      })
                    }
                    className="px-3 py-2 rounded-xl text-xs font-semibold btn-nexora-primary inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isBn ? 'বিষয় যোগ করুন' : 'Add Subject'}</span>
                  </button>
                </div>
              </div>

              {subjectEditor && (
                <div className="p-3.5 rounded-2xl bg-[var(--brand-soft)]/40 border border-[var(--brand-primary)]/30 space-y-2.5">
                  <p className="text-xs font-bold text-[var(--text-heading)]">
                    {subjectEditor.existing
                      ? isBn ? 'বিষয় সম্পাদনা' : 'Edit Subject'
                      : isBn ? 'নতুন বিষয় যোগ করুন' : 'Add New Subject'}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={subjectEditor.name}
                      onChange={(e) => setSubjectEditor({ ...subjectEditor, name: e.target.value })}
                      placeholder={isBn ? 'বিষয়ের নাম (যেমন: Physics)' : 'Subject name (e.g. Physics)'}
                      className="sm:col-span-5 px-3 py-2 rounded-xl text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
                    />
                    <input
                      type="text"
                      value={subjectEditor.nameBn}
                      onChange={(e) => setSubjectEditor({ ...subjectEditor, nameBn: e.target.value })}
                      placeholder={isBn ? 'বাংলা নাম (ঐচ্ছিক)' : 'Bengali name (optional)'}
                      className="sm:col-span-4 px-3 py-2 rounded-xl text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
                    />
                    <input
                      type="number"
                      min={0}
                      value={subjectEditor.sortOrder}
                      onChange={(e) => setSubjectEditor({ ...subjectEditor, sortOrder: e.target.value })}
                      placeholder="Order"
                      className="sm:col-span-3 px-3 py-2 rounded-xl text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] font-inter"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setSubjectEditor(null)}
                      className="px-3 py-1.5 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                    >
                      {isBn ? 'বাতিল' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      disabled={isMutatingTree || !subjectEditor.name.trim()}
                      onClick={() => void handleSaveSubject()}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold btn-nexora-primary inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {isMutatingTree && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>{isBn ? 'সংরক্ষণ' : 'Save'}</span>
                    </button>
                  </div>
                </div>
              )}

              {isLoading && !bundle ? (
                <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-xs text-[var(--text-secondary)]">
                  <Loader2 className="w-6 h-6 animate-spin text-[var(--brand-primary)]" />
                  <span>{isBn ? 'লাইব্রেরি লোড হচ্ছে...' : 'Loading library...'}</span>
                </div>
              ) : filteredTree.length === 0 ? (
                <div className="py-12 px-5 rounded-2xl border border-dashed border-[var(--border-color)] bg-[var(--surface-secondary)]/30 text-center space-y-3">
                  <BookOpen className="w-8 h-8 text-[var(--text-muted)] mx-auto opacity-70" />
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-[var(--text-heading)]">
                      {totalSubjects === 0
                        ? isBn
                          ? 'এই ক্যাটাগরি/বিভাগের লাইব্রেরি এখনো খালি'
                          : 'This Category/Division library is empty'
                        : isBn
                        ? 'খুঁজে পাওয়া যায়নি'
                        : 'No matching items'}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                      {totalSubjects === 0
                        ? isBn
                          ? `${scopeLabel}-এর জন্য JSON ইমপোর্ট করুন বা ম্যানুয়ালি বিষয় যোগ করুন। এরপর কোর্সে পছন্দমতো বিষয় ও অধ্যায় বেছে যোগ করতে পারবেন (অটো অ্যাড হবে না)।`
                          : `Import JSON or add subjects for ${scopeLabel}. Then manually pick whichever subjects and chapters you want when managing a course.`
                        : isBn
                        ? 'অন্য কোনো শব্দ দিয়ে খুঁজুন।'
                        : 'Try a different search term.'}
                    </p>
                  </div>
                  {totalSubjects === 0 && (
                    <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
                      <button
                        type="button"
                        onClick={() => setActiveTab('import')}
                        className="px-4 py-2 rounded-xl text-xs font-semibold btn-nexora-primary inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{isBn ? 'JSON আপলোড / পেস্ট করুন' : 'Import JSON'}</span>
                      </button>
                      {isSsc27Science && onOpenSsc27Migration && (
                        <button
                          type="button"
                          onClick={onOpenSsc27Migration}
                          className="px-4 py-2 rounded-xl text-xs font-semibold border border-[var(--brand-primary)]/40 bg-[var(--brand-soft)] text-[var(--brand-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>{isBn ? 'পুরোনো লাইব্রেরি মাইগ্রেট করুন' : 'Migrate Old Library'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredTree.map(({ subject, chapters }) => {
                    const subOpen = Boolean(expandedSubIds[subject.id] || searchQuery.trim());
                    return (
                      <div
                        key={subject.id}
                        className="rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/30 overflow-hidden"
                      >
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-[var(--surface-primary)]/70">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedSubIds((prev) => ({ ...prev, [subject.id]: !prev[subject.id] }))
                            }
                            className="flex items-center gap-2 min-w-0 text-left flex-1 cursor-pointer"
                          >
                            {subOpen ? (
                              <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                            )}
                            <span className="text-[11px] font-inter text-[var(--text-muted)] shrink-0">
                              #{subject.sortOrder}
                            </span>
                            <span className="text-xs font-bold text-[var(--text-heading)] truncate">
                              {isBn ? subject.nameBn || subject.name : subject.name}
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)] shrink-0 font-inter">
                              ({chapters.length} {isBn ? 'অধ্যায়' : 'ch'})
                            </span>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={isMutatingTree}
                              onClick={() => {
                                setExpandedSubIds((prev) => ({ ...prev, [subject.id]: true }));
                                const maxNum = chapters.reduce(
                                  (m, c) => Math.max(m, c.chapter.number || 0),
                                  0
                                );
                                setChapterEditor({
                                  subjectId: subject.id,
                                  existing: null,
                                  number: String(maxNum + 1),
                                  name: '',
                                  nameBn: '',
                                });
                              }}
                              className="px-2 py-1 rounded-lg text-[11px] font-semibold text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{isBn ? 'অধ্যায়' : 'Chapter'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isMutatingTree}
                              onClick={() =>
                                setSubjectEditor({
                                  existing: subject,
                                  name: subject.name,
                                  nameBn: subject.nameBn || '',
                                  sortOrder: String(subject.sortOrder),
                                })
                              }
                              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] cursor-pointer"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isMutatingTree}
                              onClick={() => void handleDeleteSubject(subject)}
                              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {subOpen && (
                          <div className="p-3 space-y-2 border-t border-[var(--border-color)]">
                            {chapterEditor?.subjectId === subject.id && (
                              <div className="p-3 rounded-xl bg-[var(--brand-soft)]/30 border border-[var(--brand-primary)]/30 space-y-2">
                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                  <input
                                    type="number"
                                    min={1}
                                    value={chapterEditor.number}
                                    onChange={(e) =>
                                      setChapterEditor({ ...chapterEditor, number: e.target.value })
                                    }
                                    placeholder="#"
                                    className="sm:col-span-2 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] font-inter"
                                  />
                                  <input
                                    type="text"
                                    value={chapterEditor.name}
                                    onChange={(e) =>
                                      setChapterEditor({ ...chapterEditor, name: e.target.value })
                                    }
                                    placeholder={isBn ? 'অধ্যায়ের নাম' : 'Chapter name'}
                                    className="sm:col-span-6 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
                                  />
                                  <input
                                    type="text"
                                    value={chapterEditor.nameBn}
                                    onChange={(e) =>
                                      setChapterEditor({ ...chapterEditor, nameBn: e.target.value })
                                    }
                                    placeholder={isBn ? 'বাংলা নাম (ঐচ্ছিক)' : 'Bengali name (opt)'}
                                    className="sm:col-span-4 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
                                  />
                                </div>
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setChapterEditor(null)}
                                    className="px-2.5 py-1 rounded-lg text-xs text-[var(--text-secondary)] cursor-pointer"
                                  >
                                    {isBn ? 'বাতিল' : 'Cancel'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isMutatingTree || !chapterEditor.name.trim()}
                                    onClick={() => void handleSaveChapter()}
                                    className="px-3 py-1 rounded-lg text-xs font-semibold btn-nexora-primary cursor-pointer disabled:opacity-50"
                                  >
                                    {isBn ? 'সংরক্ষণ' : 'Save'}
                                  </button>
                                </div>
                              </div>
                            )}

                            {chapters.length === 0 ? (
                              <p className="text-[11px] text-[var(--text-muted)] px-2 py-1">
                                {isBn ? 'কোনো অধ্যায় নেই।' : 'No chapters yet.'}
                              </p>
                            ) : (
                              chapters.map(({ chapter, lectures }) => {
                                const chapOpen = Boolean(
                                  expandedChapIds[chapter.id] || searchQuery.trim()
                                );
                                return (
                                  <div
                                    key={chapter.id}
                                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-primary)]/80 overflow-hidden"
                                  >
                                    <div className="px-3 py-2 flex items-center justify-between gap-2">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedChapIds((prev) => ({
                                            ...prev,
                                            [chapter.id]: !prev[chapter.id],
                                          }))
                                        }
                                        className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                                      >
                                        {chapOpen ? (
                                          <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                        ) : (
                                          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                        )}
                                        <span className="text-[11px] font-bold font-inter text-[var(--brand-primary)] shrink-0">
                                          {chapter.number < 10 ? `0${chapter.number}` : chapter.number}
                                        </span>
                                        <span className="text-xs text-[var(--text-primary)] truncate">
                                          {isBn ? chapter.nameBn || chapter.name : chapter.name}
                                        </span>
                                        {lectures.length > 0 && (
                                          <span className="text-[10.5px] text-[var(--text-muted)] font-inter shrink-0">
                                            ({lectures.length} lec)
                                          </span>
                                        )}
                                      </button>
                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          disabled={isMutatingTree}
                                          onClick={() => {
                                            setExpandedChapIds((prev) => ({
                                              ...prev,
                                              [chapter.id]: true,
                                            }));
                                            setLectureEditor({
                                              subjectId: subject.id,
                                              chapterId: chapter.id,
                                              existing: null,
                                              title: '',
                                              titleBn: '',
                                              sortOrder: String(lectures.length + 1),
                                              lectureType: 'regular',
                                              videoUrl: '',
                                              pdfUrl: '',
                                              slideUrl: '',
                                            });
                                          }}
                                          className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] cursor-pointer"
                                        >
                                          + {isBn ? 'লেকচার' : 'Lecture'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isMutatingTree}
                                          onClick={() =>
                                            setChapterEditor({
                                              subjectId: subject.id,
                                              existing: chapter,
                                              number: String(chapter.number),
                                              name: chapter.name,
                                              nameBn: chapter.nameBn || '',
                                            })
                                          }
                                          className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--brand-primary)] cursor-pointer"
                                        >
                                          <Edit2 className="w-3 h-3" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isMutatingTree}
                                          onClick={() => void handleDeleteChapter(chapter)}
                                          className="p-1 rounded-md text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      </div>
                                    </div>

                                    {chapOpen && (
                                      <div className="px-3 pb-2.5 pt-1.5 border-t border-[var(--border-subtle)] space-y-1.5 bg-[var(--surface-secondary)]/20">
                                        {lectureEditor?.chapterId === chapter.id && (
                                          <div className="p-2.5 rounded-lg bg-[var(--brand-soft)]/30 border border-[var(--brand-primary)]/30 space-y-2">
                                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                              <input
                                                type="text"
                                                value={lectureEditor.title}
                                                onChange={(e) =>
                                                  setLectureEditor({
                                                    ...lectureEditor,
                                                    title: e.target.value,
                                                  })
                                                }
                                                placeholder={isBn ? 'লেকচারের শিরোনাম' : 'Lecture title'}
                                                className="sm:col-span-5 px-2.5 py-1.5 rounded-lg text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
                                              />
                                              <input
                                                type="number"
                                                min={1}
                                                value={lectureEditor.sortOrder}
                                                onChange={(e) =>
                                                  setLectureEditor({
                                                    ...lectureEditor,
                                                    sortOrder: e.target.value,
                                                  })
                                                }
                                                placeholder="Order"
                                                className="sm:col-span-2 px-2 py-1.5 rounded-lg text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] font-inter"
                                              />
                                              <select
                                                value={lectureEditor.lectureType}
                                                onChange={(e) =>
                                                  setLectureEditor({
                                                    ...lectureEditor,
                                                    lectureType:
                                                      e.target.value === 'full' ? 'full' : 'regular',
                                                  })
                                                }
                                                className="sm:col-span-5 px-2 py-1.5 rounded-lg text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
                                              >
                                                <option value="regular">Regular Lecture</option>
                                                <option value="full">Full Lecture</option>
                                              </select>
                                            </div>
                                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                              <input
                                                type="url"
                                                value={lectureEditor.videoUrl}
                                                onChange={(e) =>
                                                  setLectureEditor({
                                                    ...lectureEditor,
                                                    videoUrl: e.target.value,
                                                  })
                                                }
                                                placeholder="Shared Video URL (optional)"
                                                className="px-2.5 py-1.5 rounded-lg text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
                                              />
                                              <input
                                                type="url"
                                                value={lectureEditor.pdfUrl}
                                                onChange={(e) =>
                                                  setLectureEditor({
                                                    ...lectureEditor,
                                                    pdfUrl: e.target.value,
                                                  })
                                                }
                                                placeholder="Shared PDF URL (optional)"
                                                className="px-2.5 py-1.5 rounded-lg text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
                                              />
                                              <input
                                                type="url"
                                                value={lectureEditor.slideUrl}
                                                onChange={(e) =>
                                                  setLectureEditor({
                                                    ...lectureEditor,
                                                    slideUrl: e.target.value,
                                                  })
                                                }
                                                placeholder="Shared Slide URL (optional)"
                                                className="px-2.5 py-1.5 rounded-lg text-xs bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)]"
                                              />
                                            </div>
                                            <div className="flex justify-end gap-1.5">
                                              <button
                                                type="button"
                                                onClick={() => setLectureEditor(null)}
                                                className="px-2.5 py-1 rounded-lg text-xs text-[var(--text-secondary)] cursor-pointer"
                                              >
                                                {isBn ? 'বাতিল' : 'Cancel'}
                                              </button>
                                              <button
                                                type="button"
                                                disabled={isMutatingTree || !lectureEditor.title.trim()}
                                                onClick={() => void handleSaveLecture()}
                                                className="px-3 py-1 rounded-lg text-xs font-semibold btn-nexora-primary cursor-pointer disabled:opacity-50"
                                              >
                                                {isBn ? 'সংরক্ষণ' : 'Save'}
                                              </button>
                                            </div>
                                          </div>
                                        )}

                                        {lectures.length === 0 ? (
                                          <p className="text-[11px] text-[var(--text-muted)] pl-1">
                                            {isBn
                                              ? 'কোনো শেয়ার্ড লেকচার নেই (কোর্স থেকে আলাদাভাবে যুক্ত করা যাবে)।'
                                              : 'No shared lectures (courses can still add their own lectures).'}
                                          </p>
                                        ) : (
                                          lectures.map((lec) => (
                                            <div
                                              key={lec.id}
                                              className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--surface-primary)]/70 text-[11.5px]"
                                            >
                                              <div className="flex items-center gap-2 min-w-0">
                                                <PlayCircle className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                                <span className="text-[var(--text-primary)] truncate">
                                                  {isBn ? lec.titleBn || lec.title : lec.title}
                                                </span>
                                                {(lec.videoUrl || (lec.sources?.length || 0) > 0) && (
                                                  <span className="text-[10px] text-emerald-400">Video</span>
                                                )}
                                                {(lec.pdfFiles?.length || 0) > 0 && (
                                                  <span className="text-[10px] text-sky-400">
                                                    {lec.pdfFiles?.length} PDF
                                                  </span>
                                                )}
                                                {(lec.slides?.length || 0) > 0 && (
                                                  <span className="text-[10px] text-violet-400">
                                                    {lec.slides?.length} Slide
                                                  </span>
                                                )}
                                              </div>
                                              <div className="flex items-center gap-1 shrink-0">
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setLectureEditor({
                                                      subjectId: subject.id,
                                                      chapterId: chapter.id,
                                                      existing: lec,
                                                      title: lec.title,
                                                      titleBn: lec.titleBn || '',
                                                      sortOrder: String(lec.sortOrder),
                                                      lectureType: lec.lectureType || 'regular',
                                                      videoUrl: lec.videoUrl || '',
                                                      pdfUrl: lec.pdfFiles?.[0]?.url || '',
                                                      slideUrl: lec.slides?.[0]?.url || '',
                                                    })
                                                  }
                                                  className="p-1 text-[var(--text-muted)] hover:text-[var(--brand-primary)] cursor-pointer"
                                                >
                                                  <Edit2 className="w-3 h-3" />
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => void handleDeleteLecture(lec)}
                                                  className="p-1 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                                                >
                                                  <Trash2 className="w-3 h-3" />
                                                </button>
                                              </div>
                                            </div>
                                          ))
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: JSON IMPORT */}
          {activeTab === 'import' && (
            <div className="space-y-4">
              {/* Mode selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setImportMode('merge');
                    setReplaceConfirmed(false);
                  }}
                  className={`p-3.5 rounded-2xl border text-left transition-colors cursor-pointer ${
                    importMode === 'merge'
                      ? 'bg-[var(--brand-soft)]/50 border-[var(--brand-primary)]/60'
                      : 'bg-[var(--surface-secondary)]/40 border-[var(--border-color)]'
                  }`}
                >
                  <p className="text-xs font-bold text-[var(--text-heading)]">
                    {isBn ? 'SAFE MERGE (প্রস্তাবিত)' : 'SAFE MERGE (Recommended)'}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                    {isBn
                      ? 'নতুন বিষয়/অধ্যায়/লেকচার যোগ করবে এবং মিল থাকাগুলো আপডেট করবে। JSON-এ না থাকা পুরোনো ডেটা অক্ষত থাকবে।'
                      : 'Adds new records, updates matching items, preserves everything not in the JSON, and prevents duplicates.'}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportMode('replace');
                    setReplaceConfirmed(false);
                  }}
                  className={`p-3.5 rounded-2xl border text-left transition-colors cursor-pointer ${
                    importMode === 'replace'
                      ? 'bg-rose-500/15 border-rose-500/50'
                      : 'bg-[var(--surface-secondary)]/40 border-[var(--border-color)]'
                  }`}
                >
                  <p className="text-xs font-bold text-[var(--text-heading)]">
                    {isBn ? 'REPLACE (শুধুমাত্র এই লাইব্রেরি)' : 'REPLACE (This Library Only)'}
                  </p>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                    {isBn
                      ? `শুধুমাত্র ${scopeLabel}-এর কাঠামো প্রতিস্থাপন করবে। অন্য ক্যাটাগরি বা শিক্ষার্থীর অগ্রগতি মুছবে না।`
                      : `Replaces only ${scopeLabel}'s library structure. Other categories, purchases, and student progress stay untouched.`}
                  </p>
                </button>
              </div>

              {/* Input actions */}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold btn-nexora-primary inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{isBn ? 'JSON ফাইল আপলোড' : 'Upload .json File'}</span>
                </button>
                <button
                  type="button"
                  disabled={isLoadingLegacyIntoEditor}
                  onClick={() => void handleLoadLegacyIntoEditor()}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-[var(--brand-primary)]/40 bg-[var(--brand-soft)] text-[var(--brand-primary)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isLoadingLegacyIntoEditor ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Database className="w-3.5 h-3.5" />
                  )}
                  <span>{isBn ? 'পুরোনো লাইব্রেরি JSON লোড করুন' : 'Load Old Library JSON'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRawJsonText(generateCentralLibrarySampleJson());
                    setImportFilename('sample-library.json');
                  }}
                  className="px-3 py-2 rounded-xl text-xs font-semibold border border-[var(--border-color)] bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {isBn ? 'স্যাম্পল JSON' : 'Load Sample'}
                </button>
                {rawJsonText.trim() && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleCopyJson(rawJsonText)}
                      className="px-3 py-2 rounded-xl text-xs font-semibold border border-[var(--border-color)] bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{isBn ? 'কপি' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRawJsonText('');
                        setImportFilename('pasted.json');
                        setImportError(null);
                      }}
                      className="px-3 py-2 rounded-xl text-xs text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    >
                      {isBn ? 'মুছুন' : 'Clear'}
                    </button>
                  </>
                )}
              </div>

              {/* Paste editor */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>
                    {isBn
                      ? 'এখানে JSON পেস্ট করুন (নতুন ফরম্যাট, পুরোনো { categories: [...] }, অথবা ব্যাকআপ JSON সমর্থিত)'
                      : 'Paste JSON here (supports canonical, legacy { categories }, Phase 01 backup, or subjects array)'}
                  </span>
                  <span className="font-mono text-[10.5px]">{importFilename}</span>
                </div>
                <textarea
                  id="textarea-central-library-import"
                  value={rawJsonText}
                  onChange={(e) => {
                    setRawJsonText(e.target.value);
                    setImportError(null);
                  }}
                  rows={9}
                  spellCheck={false}
                  placeholder='{ "subjects": [ { "name": "Physics", "chapters": [ { "number": 1, "name": "..." } ] } ] }'
                  className="w-full p-3.5 rounded-2xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--brand-primary)] resize-y"
                />
              </div>

              {importError && (
                <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 space-y-1.5">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <span>{importError.message}</span>
                  </div>
                  {importError.isQuota && (
                    <a
                      href={QUOTA_UPGRADE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300 underline"
                    >
                      <span>Open Firebase Console (nexora-2023)</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}

              {/* Validation & Preview */}
              {parsedPreview && (
                <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/35 p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      {parsedPreview.isValid ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-rose-400" />
                      )}
                      <span className="text-xs font-bold text-[var(--text-heading)]">
                        {parsedPreview.isValid
                          ? isBn
                            ? 'JSON ভ্যালিড — ইমপোর্টের জন্য প্রস্তুত'
                            : 'Valid JSON — Ready to Import'
                          : isBn
                          ? `${parsedPreview.errors.length}টি ত্রুটি পাওয়া গেছে — আগে ঠিক করুন`
                          : `${parsedPreview.errors.length} validation error(s) — fix before importing`}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-[var(--text-muted)]">
                      format: {parsedPreview.sourceFormat}
                    </span>
                  </div>

                  {/* Counters */}
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                    {[
                      { label: 'Subjects', val: parsedPreview.counts.totalSubjects },
                      { label: 'Chapters', val: parsedPreview.counts.totalChapters },
                      { label: 'Lectures', val: parsedPreview.counts.totalLectures },
                      { label: 'Videos', val: parsedPreview.counts.videoCount },
                      { label: 'PDFs', val: parsedPreview.counts.pdfCount },
                      { label: 'Slides', val: parsedPreview.counts.slideCount },
                    ].map((c) => (
                      <div
                        key={c.label}
                        className="p-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-subtle)]"
                      >
                        <p className="text-[10px] text-[var(--text-muted)]">{c.label}</p>
                        <p className="text-sm font-bold font-inter tabular-nums text-[var(--text-heading)]">
                          {c.val}
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div className="px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 font-inter">
                      + New: <strong>{parsedPreview.counts.newRecords}</strong>
                    </div>
                    <div className="px-3 py-1.5 rounded-xl bg-sky-500/10 border border-sky-500/25 text-sky-300 font-inter">
                      ~ Update: <strong>{parsedPreview.counts.updatedRecords}</strong>
                    </div>
                    <div className="px-3 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-subtle)] text-[var(--text-secondary)] font-inter">
                      = Unchanged: <strong>{parsedPreview.counts.duplicateRecords}</strong>
                    </div>
                    <div className="px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 font-inter">
                      ! Invalid: <strong>{parsedPreview.counts.invalidRecords}</strong>
                    </div>
                  </div>

                  {parsedPreview.errors.length > 0 && (
                    <div className="max-h-40 overflow-y-auto rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 space-y-1 text-[11px] text-rose-200">
                      {parsedPreview.errors.slice(0, 50).map((err, i) => (
                        <p key={`${err.path}-${i}`}>
                          <span className="font-mono text-rose-300">{err.path}</span>: {err.message}
                        </p>
                      ))}
                      {parsedPreview.errors.length > 50 && (
                        <p className="text-rose-300 font-semibold">
                          ...and {parsedPreview.errors.length - 50} more errors.
                        </p>
                      )}
                    </div>
                  )}

                  {parsedPreview.warnings.length > 0 && (
                    <div className="max-h-28 overflow-y-auto rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 space-y-1 text-[11px] text-amber-200">
                      {parsedPreview.warnings.slice(0, 20).map((w, i) => (
                        <p key={`${w.path}-${i}`}>
                          <span className="font-mono text-amber-300">{w.path}</span>: {w.message}
                        </p>
                      ))}
                    </div>
                  )}

                  {importMode === 'replace' && parsedPreview.isValid && (
                    <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 space-y-2 text-xs text-rose-100">
                      <p className="font-semibold">
                        {isBn
                          ? `সতর্কতা: REPLACE মোডে ${parsedPreview.counts.deletedRecords || 0}টি পুরোনো রেকর্ড (${scopeLabel}) মুছে যাবে।`
                          : `Warning: REPLACE will delete ${parsedPreview.counts.deletedRecords || 0} existing record(s) from ${scopeLabel} only.`}
                      </p>
                      <label className="flex items-start gap-2 cursor-pointer text-[11.5px]">
                        <input
                          type="checkbox"
                          checked={replaceConfirmed}
                          onChange={(e) => setReplaceConfirmed(e.target.checked)}
                          className="mt-0.5 accent-rose-500"
                        />
                        <span>
                          {isBn
                            ? `আমি নিশ্চিত যে শুধুমাত্র ${scopeLabel}-এর লাইব্রেরি প্রতিস্থাপন করতে চাই। শিক্ষার্থীর প্রোগ্রেস ও অন্য ক্যাটাগরি অক্ষত থাকবে।`
                            : `I understand this replaces only ${scopeLabel}'s library and leaves other categories and student progress intact.`}
                        </span>
                      </label>
                    </div>
                  )}

                  {importProgress && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                        <span>{importProgress.message}</span>
                        <span className="font-inter tabular-nums">
                          {Math.min(
                            100,
                            Math.round((importProgress.completedOps / Math.max(1, importProgress.totalOps)) * 100)
                          )}
                          %
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[var(--surface-primary)] overflow-hidden">
                        <div
                          className="h-full bg-[var(--brand-primary)] transition-all duration-300"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.round((importProgress.completedOps / Math.max(1, importProgress.totalOps)) * 100)
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      id="btn-confirm-central-library-import"
                      disabled={
                        isImporting ||
                        !parsedPreview.isValid ||
                        (importMode === 'replace' && !replaceConfirmed)
                      }
                      onClick={() => void handleConfirmImport()}
                      className={`px-4 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 ${
                        importMode === 'replace'
                          ? 'bg-rose-600 hover:bg-rose-700 text-white'
                          : 'btn-nexora-primary'
                      }`}
                    >
                      {isImporting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      <span>
                        {isImporting
                          ? isBn ? 'ইমপোর্ট হচ্ছে...' : 'Importing...'
                          : importMode === 'replace'
                          ? isBn ? 'নিশ্চিত করে REPLACE করুন' : 'Confirm REPLACE Import'
                          : isBn ? 'নিশ্চিত করে ইমপোর্ট করুন' : 'Confirm MERGE Import'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: COPY / EXPORT JSON */}
          {activeTab === 'export' && (
            <div className="space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="inline-flex p-1 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] self-start">
                  <button
                    type="button"
                    onClick={() => setIncludeExportMetadata(false)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      !includeExportMetadata
                        ? 'bg-[var(--brand-primary)] text-white'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {isBn ? 'ক্লিন JSON (পুনরায় ইমপোর্টযোগ্য)' : 'Clean Re-importable JSON'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIncludeExportMetadata(true)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      includeExportMetadata
                        ? 'bg-[var(--brand-primary)] text-white'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {isBn ? 'সম্পূর্ণ মেটাডেটাসহ JSON' : 'Full Metadata JSON'}
                  </button>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-inter text-[var(--text-muted)]">
                    {formatByteSize(exportByteSize)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyJson(exportJsonText)}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold btn-nexora-primary inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedFlag ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedFlag ? (isBn ? 'কপি হয়েছে' : 'Copied!') : isBn ? 'সম্পূর্ণ JSON কপি' : 'Copy Full JSON'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (exportTextareaRef.current) {
                        exportTextareaRef.current.focus();
                        exportTextareaRef.current.select();
                      }
                    }}
                    className="px-3 py-2 rounded-xl text-xs font-semibold border border-[var(--border-color)] bg-[var(--surface-secondary)] text-[var(--text-primary)] cursor-pointer"
                  >
                    {isBn ? 'সব সিলেক্ট' : 'Select All'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="px-3 py-2 rounded-xl text-xs font-semibold border border-[var(--border-color)] bg-[var(--surface-secondary)] text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isBn ? 'ডাউনলোড' : 'Download'}</span>
                  </button>
                </div>
              </div>

              {exportByteSize > MAX_INLINE_TEXTAREA_BYTES ? (
                <div className="p-6 rounded-2xl bg-[var(--surface-secondary)]/40 border border-[var(--border-color)] text-center text-xs text-[var(--text-secondary)] space-y-2">
                  <FileText className="w-7 h-7 mx-auto text-[var(--text-muted)]" />
                  <p>
                    {isBn
                      ? `এই JSON ফাইলটি অনেক বড় (${formatByteSize(exportByteSize)})। উপরের Copy অথবা Download বাটন ব্যবহার করুন।`
                      : `JSON payload is large (${formatByteSize(exportByteSize)}). Use Copy Full JSON or Download above.`}
                  </p>
                </div>
              ) : (
                <textarea
                  ref={exportTextareaRef}
                  readOnly
                  value={exportJsonText}
                  rows={16}
                  spellCheck={false}
                  className="w-full p-3.5 rounded-2xl bg-[var(--surface-input)] border border-[var(--border-color)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)] select-all"
                />
              )}
            </div>
          )}

          {/* TAB 4: IMPORT HISTORY */}
          {activeTab === 'history' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[var(--text-heading)]">
                  {isBn ? 'সাম্প্রতিক ইমপোর্ট ইতিহাস (সর্বোচ্চ ৫০টি)' : 'Recent Import History (latest 50)'}
                </p>
                <button
                  type="button"
                  disabled={isLoadingHistory}
                  onClick={() => void loadHistory()}
                  className="px-2.5 py-1.5 rounded-lg text-xs border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${isLoadingHistory ? 'animate-spin' : ''}`} />
                  <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
                </button>
              </div>

              {historyError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
                  {historyError}
                </div>
              )}

              {isLoadingHistory ? (
                <div className="py-12 flex justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-[var(--brand-primary)]" />
                </div>
              ) : !history || history.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)] rounded-2xl border border-dashed border-[var(--border-color)]">
                  <Clock className="w-6 h-6 mx-auto mb-2 opacity-60" />
                  {isBn ? 'এখনো কোনো ইমপোর্ট রেকর্ড নেই।' : 'No import history recorded yet.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {history.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3.5 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/30 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono font-semibold text-[var(--text-heading)] truncate">
                            {rec.filename}
                          </span>
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-secondary)]">
                            {rec.mode}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase ${
                              rec.status === 'completed'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : rec.status === 'failed'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {rec.status}
                          </span>
                        </div>
                        <span className="text-[11px] text-[var(--text-muted)] font-inter">
                          {formatShortDate(rec.createdAt)}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)] font-inter">
                        {rec.counts?.totalSubjects || 0} sub · {rec.counts?.totalChapters || 0} ch ·{' '}
                        {rec.counts?.totalLectures || 0} lec (+{rec.counts?.newRecords || 0} new, ~
                        {rec.counts?.updatedRecords || 0} upd, ={rec.counts?.duplicateRecords || 0} dup)
                        {' · '}by {rec.importedBy}
                      </p>
                      {rec.errorSummary && (
                        <p className="text-[11px] text-rose-300 bg-rose-500/10 rounded-lg px-2.5 py-1.5">
                          {rec.errorSummary}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
