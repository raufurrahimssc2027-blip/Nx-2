import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  FolderPlus,
  Layers,
  Library,
  Loader2,
  Lock,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { CourseCategory, Subject } from '../../types';
import {
  ExistingChapterLibraryData,
  normalizeLibraryName,
} from '../../lib/chapterLibraryParser';
import { subscribeChapterLibrary } from '../../lib/chapterLibraryService';
import {
  DraftCourseChapterItem,
  findMatchingSubject,
  isChapterTitleInCourseSubject,
} from '../../lib/courseChapterMerger';
import {
  findMatchingLibraryCategoriesForCourse,
  resolveLibraryChaptersForCourseSubject,
} from '../../lib/courseHierarchyLibrary';

interface CourseFormChapterSelectorProps {
  existingSubjects?: Subject[];
  queuedChapters: DraftCourseChapterItem[];
  onChangeQueuedChapters: React.Dispatch<React.SetStateAction<DraftCourseChapterItem[]>>;
  fixedTargetSubject?: { id: string; title: string } | null;
  courseCategory?: string;
  courseCategoryLabelEn?: string;
  courseCategoryLabelBn?: string;
  courseType?: string;
  appCategories?: CourseCategory[];
  manualChapterInput?: string;
  onChangeManualChapterInput?: (val: string) => void;
  onOpenLibraryManager?: () => void;
}

export const CourseFormChapterSelector: React.FC<CourseFormChapterSelectorProps> = ({
  existingSubjects = [],
  queuedChapters,
  onChangeQueuedChapters,
  fixedTargetSubject = null,
  courseCategory = '',
  courseCategoryLabelEn = '',
  courseCategoryLabelBn = '',
  courseType = '',
  appCategories = [],
  manualChapterInput: controlledManualInput,
  onChangeManualChapterInput,
  onOpenLibraryManager,
}) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';

  const [libraryData, setLibraryData] = useState<ExistingChapterLibraryData>({
    categories: [],
    subjects: [],
    chapters: [],
  });
  const [isLoadingLibrary, setIsLoadingLibrary] = useState<boolean>(true);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [selectedLibrarySubjectId, setSelectedLibrarySubjectId] = useState<string>('');
  const [courseTargetSubjectMode, setCourseTargetSubjectMode] = useState<string>('auto');
  const [customSubjectInput, setCustomSubjectInput] = useState<string>('');

  const [chapterSearch, setChapterSearch] = useState<string>('');
  const [internalManualInput, setInternalManualInput] = useState<string>('');
  const manualChapterInput =
    controlledManualInput !== undefined ? controlledManualInput : internalManualInput;
  const setManualChapterInput = (val: string) => {
    if (onChangeManualChapterInput) {
      onChangeManualChapterInput(val);
    } else {
      setInternalManualInput(val);
    }
  };
  const [inlineNotice, setInlineNotice] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  useEffect(() => {
    setIsLoadingLibrary(true);
    setLibraryError(null);
    const unsub = subscribeChapterLibrary(
      (data) => {
        setLibraryData(data);
        setIsLoadingLibrary(false);
        setLibraryError(null);
      },
      (err) => {
        setIsLoadingLibrary(false);
        setLibraryError(
          err?.message ||
            (isBn
              ? 'চ্যাপ্টার লাইব্রেরি লোড করতে সমস্যা হয়েছে।'
              : 'Unable to load Chapter Library from Firestore.')
        );
      }
    );
    return () => unsub();
  }, [isBn]);

  useEffect(() => {
    if (fixedTargetSubject || libraryData.categories.length === 0) return;
    const match = findMatchingLibraryCategoriesForCourse({
      libraryCategories: libraryData.categories,
      courseCategory,
      courseCategoryLabelEn,
      courseCategoryLabelBn,
      courseType,
      appCategories,
    });
    if (match.matchedCategories.length > 0) {
      setSelectedCategoryId((prev) => {
        const stillMatches = match.matchedCategories.some((c) => c.id === prev);
        return stillMatches ? prev : match.matchedCategories[0].id;
      });
    }
  }, [
    fixedTargetSubject,
    libraryData.categories,
    courseCategory,
    courseCategoryLabelEn,
    courseCategoryLabelBn,
    courseType,
    appCategories,
  ]);

  const fixedSubjectResolution = useMemo(() => {
    if (!fixedTargetSubject) return null;
    return resolveLibraryChaptersForCourseSubject({
      libraryData,
      subjectTitle: fixedTargetSubject.title,
      courseCategory,
      courseCategoryLabelEn,
      courseCategoryLabelBn,
      courseType,
      appCategories,
    });
  }, [
    fixedTargetSubject,
    libraryData,
    courseCategory,
    courseCategoryLabelEn,
    courseCategoryLabelBn,
    courseType,
    appCategories,
  ]);

  const filteredLibrarySubjects = useMemo(() => {
    if (!selectedCategoryId) return [];
    return libraryData.subjects.filter((s) => s.categoryId === selectedCategoryId);
  }, [libraryData.subjects, selectedCategoryId]);

  const selectedLibrarySubject = useMemo(
    () => libraryData.subjects.find((s) => s.id === selectedLibrarySubjectId) || null,
    [libraryData.subjects, selectedLibrarySubjectId]
  );

  const visibleLibraryChapters = useMemo(() => {
    const term = chapterSearch.trim().toLowerCase();
    const baseChapters = fixedTargetSubject
      ? fixedSubjectResolution?.chapters || []
      : !selectedCategoryId || !selectedLibrarySubjectId
      ? []
      : libraryData.chapters.filter(
          (ch) => ch.categoryId === selectedCategoryId && ch.subjectId === selectedLibrarySubjectId
        );

    return baseChapters
      .filter((ch) => {
        if (!term) return true;
        return ch.name.toLowerCase().includes(term) || String(ch.number).includes(term);
      })
      .sort((a, b) => (a.number !== b.number ? a.number - b.number : a.name.localeCompare(b.name)));
  }, [
    fixedTargetSubject,
    fixedSubjectResolution,
    libraryData.chapters,
    selectedCategoryId,
    selectedLibrarySubjectId,
    chapterSearch,
  ]);

  const resolvedCourseTarget = useMemo(() => {
    if (fixedTargetSubject) {
      return {
        targetSubjectId: fixedTargetSubject.id,
        subjectName: fixedTargetSubject.title,
      };
    }

    if (courseTargetSubjectMode === 'custom') {
      const cleanCustom = customSubjectInput.trim();
      if (cleanCustom) {
        const matched = findMatchingSubject(existingSubjects, undefined, cleanCustom);
        return {
          targetSubjectId: matched?.id,
          subjectName: matched ? matched.title || matched.titleBn || cleanCustom : cleanCustom,
        };
      }
    } else if (courseTargetSubjectMode.startsWith('existing:')) {
      const existingId = courseTargetSubjectMode.slice('existing:'.length);
      const matched = existingSubjects.find((s) => s.id === existingId);
      if (matched) {
        return {
          targetSubjectId: matched.id,
          subjectName: matched.title || matched.titleBn || 'Subject',
        };
      }
    }

    if (selectedLibrarySubject) {
      const matched = findMatchingSubject(
        existingSubjects,
        undefined,
        selectedLibrarySubject.name
      );
      return {
        targetSubjectId: matched?.id,
        subjectName: matched ? matched.title || matched.titleBn || selectedLibrarySubject.name : selectedLibrarySubject.name,
      };
    }

    if (existingSubjects.length > 0) {
      const first = existingSubjects[0];
      return {
        targetSubjectId: first.id,
        subjectName: first.title || first.titleBn || 'Subject',
      };
    }

    const fallbackName = customSubjectInput.trim() || 'General';
    return {
      targetSubjectId: undefined,
      subjectName: fallbackName,
    };
  }, [
    fixedTargetSubject,
    courseTargetSubjectMode,
    customSubjectInput,
    selectedLibrarySubject,
    existingSubjects,
  ]);

  const handleToggleLibraryChapter = (libChapter: {
    id: string;
    categoryId: string;
    subjectId: string;
    number: number;
    name: string;
  }) => {
    setInlineNotice(null);
    const check = isChapterTitleInCourseSubject({
      existingSubjects,
      targetSubjectId: resolvedCourseTarget.targetSubjectId,
      targetSubjectName: resolvedCourseTarget.subjectName,
      chapterTitle: libChapter.name,
      queuedChapters,
    });

    if (check.existsSaved) {
      setInlineNotice({
        type: 'info',
        text: isBn
          ? `"${libChapter.name}" ইতিমধ্যে এই কোর্সে সংরক্ষিত রয়েছে।`
          : `"${libChapter.name}" is already saved in this course.`,
      });
      return;
    }

    if (check.existsQueued && check.queuedItem) {
      onChangeQueuedChapters((prev) => prev.filter((item) => item.id !== check.queuedItem!.id));
      return;
    }

    const nextItem: DraftCourseChapterItem = {
      id: `draft_lib_${libChapter.id}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      subjectName: resolvedCourseTarget.subjectName,
      targetSubjectId: resolvedCourseTarget.targetSubjectId,
      title: libChapter.name,
      chapterNumber: libChapter.number,
      source: 'library',
      libraryCategoryId: libChapter.categoryId,
      librarySubjectId: libChapter.subjectId,
      libraryChapterId: libChapter.id,
    };
    onChangeQueuedChapters((prev) => [...prev, nextItem]);
  };

  const handleSelectAllVisibleLibraryChapters = () => {
    setInlineNotice(null);
    if (visibleLibraryChapters.length === 0) return;

    onChangeQueuedChapters((prev) => {
      const next = [...prev];
      visibleLibraryChapters.forEach((libChap) => {
        const check = isChapterTitleInCourseSubject({
          existingSubjects,
          targetSubjectId: resolvedCourseTarget.targetSubjectId,
          targetSubjectName: resolvedCourseTarget.subjectName,
          chapterTitle: libChap.name,
          queuedChapters: next,
        });
        if (!check.existsSaved && !check.existsQueued) {
          next.push({
            id: `draft_lib_${libChap.id}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            subjectName: resolvedCourseTarget.subjectName,
            targetSubjectId: resolvedCourseTarget.targetSubjectId,
            title: libChap.name,
            chapterNumber: libChap.number,
            source: 'library',
            libraryCategoryId: libChap.categoryId,
            librarySubjectId: libChap.subjectId,
            libraryChapterId: libChap.id,
          });
        }
      });
      return next;
    });
  };

  const handleClearQueuedForSubject = () => {
    setInlineNotice(null);
    const normTargetSub = normalizeLibraryName(resolvedCourseTarget.subjectName);
    onChangeQueuedChapters((prev) =>
      prev.filter((item) => {
        if (resolvedCourseTarget.targetSubjectId && item.targetSubjectId) {
          return item.targetSubjectId !== resolvedCourseTarget.targetSubjectId;
        }
        return normalizeLibraryName(item.subjectName) !== normTargetSub;
      })
    );
  };

  const handleAddManualChapter = () => {
    setInlineNotice(null);
    const cleanTitle = manualChapterInput.trim().replace(/\s+/g, ' ');
    if (!cleanTitle) {
      setInlineNotice({
        type: 'error',
        text: isBn ? 'অনুগ্রহ করে অধ্যায়ের নাম লিখুন।' : 'Please enter a chapter name.',
      });
      return;
    }

    const check = isChapterTitleInCourseSubject({
      existingSubjects,
      targetSubjectId: resolvedCourseTarget.targetSubjectId,
      targetSubjectName: resolvedCourseTarget.subjectName,
      chapterTitle: cleanTitle,
      queuedChapters,
    });

    if (check.existsSaved || check.existsQueued) {
      setInlineNotice({
        type: 'error',
        text: isBn
          ? `"${cleanTitle}" অধ্যায়টি ইতিমধ্যেই এই বিষয়ে যুক্ত রয়েছে (ডুপ্লিকেট অনুমোদিত নয়)।`
          : `"${cleanTitle}" is already in this subject (duplicates are not allowed).`,
      });
      return;
    }

    const newManualItem: DraftCourseChapterItem = {
      id: `draft_man_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      subjectName: resolvedCourseTarget.subjectName,
      targetSubjectId: resolvedCourseTarget.targetSubjectId,
      title: cleanTitle,
      source: 'manual',
    };

    onChangeQueuedChapters((prev) => [...prev, newManualItem]);
    setManualChapterInput('');
  };

  const handleRemoveQueuedItem = (id: string) => {
    onChangeQueuedChapters((prev) => prev.filter((item) => item.id !== id));
  };

  const combinedSubjectSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        subjectTitle: string;
        savedChapters: Array<{ id: string; title: string; lecturesCount: number }>;
        queuedItems: DraftCourseChapterItem[];
      }
    >();

    existingSubjects.forEach((sub) => {
      if (fixedTargetSubject && sub.id !== fixedTargetSubject.id) return;
      const title = sub.title || sub.titleBn || 'Subject';
      const normKey = `id:${sub.id}`;
      map.set(normKey, {
        key: normKey,
        subjectTitle: title,
        savedChapters: (sub.chapters || []).map((ch) => ({
          id: ch.id,
          title: ch.title || ch.titleBn || 'Chapter',
          lecturesCount: (ch.lectures || ch.classes || []).length,
        })),
        queuedItems: [],
      });
    });

    queuedChapters.forEach((q) => {
      let targetEntryKey = q.targetSubjectId ? `id:${q.targetSubjectId}` : '';
      if (!targetEntryKey || !map.has(targetEntryKey)) {
        const matchedExisting = existingSubjects.find(
          (s) =>
            normalizeLibraryName(s.title || s.titleBn || '') ===
            normalizeLibraryName(q.subjectName)
        );
        if (matchedExisting && (!fixedTargetSubject || matchedExisting.id === fixedTargetSubject.id)) {
          targetEntryKey = `id:${matchedExisting.id}`;
        } else {
          targetEntryKey = `name:${normalizeLibraryName(q.subjectName || 'General')}`;
        }
      }
      if (!map.has(targetEntryKey)) {
        map.set(targetEntryKey, {
          key: targetEntryKey,
          subjectTitle: q.subjectName || 'General',
          savedChapters: [],
          queuedItems: [],
        });
      }
      map.get(targetEntryKey)!.queuedItems.push(q);
    });

    return Array.from(map.values());
  }, [existingSubjects, queuedChapters, fixedTargetSubject]);

  const totalSavedChapters = useMemo(
    () => combinedSubjectSummary.reduce((acc, s) => acc + s.savedChapters.length, 0),
    [combinedSubjectSummary]
  );

  const showChapterListInFixedMode = Boolean(
    fixedTargetSubject && fixedSubjectResolution?.hasLibrarySubjectMatch
  );
  const showChapterListInCourseMode = Boolean(
    !fixedTargetSubject && selectedCategoryId && selectedLibrarySubjectId
  );

  return (
    <div
      id="course-form-chapter-selection-section"
      className="p-3.5 sm:p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/50 space-y-3.5 text-left"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center border border-[var(--brand-primary)]/20 shrink-0 mt-0.5">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] flex items-center flex-wrap gap-2">
              <span>
                {isBn
                  ? 'অধ্যায় নির্বাচন (Chapter Selection)'
                  : 'Chapter Selection (Library & Manual)'}
              </span>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand-primary)]">
                {queuedChapters.length > 0
                  ? isBn
                    ? `${queuedChapters.length} টি নতুন নির্বাচিত`
                    : `${queuedChapters.length} New Selected`
                  : isBn
                  ? `${totalSavedChapters} টি সংরক্ষিত`
                  : `${totalSavedChapters} Saved`}
              </span>
            </h4>
            <p className="text-[11px] text-[var(--text-secondary)] leading-snug mt-0.5">
              {fixedTargetSubject
                ? isBn
                  ? `"${fixedTargetSubject.title}" বিষয়ের লাইব্রেরি অধ্যায় থেকে বেছে নিন বা ম্যানুয়ালি যোগ করুন।`
                  : `Showing imported Library chapters strictly for "${fixedTargetSubject.title}", or add custom chapters manually.`
                : isBn
                ? 'ইমপোর্ট করা চ্যাপ্টার লাইব্রেরি থেকে একাধিক অধ্যায় বাছাই করুন অথবা ম্যানুয়ালি লিখুন।'
                : 'Select chapters from your imported JSON Library and/or add custom chapters manually.'}
            </p>
          </div>
        </div>

        {onOpenLibraryManager && (
          <button
            type="button"
            id="btn-open-library-from-course-form"
            onClick={onOpenLibraryManager}
            className="px-3 py-1.5 rounded-xl border border-[var(--brand-primary)]/30 bg-[var(--surface-primary)] text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 self-start sm:self-center"
          >
            <Library className="w-3.5 h-3.5" />
            <span>{isBn ? 'লাইব্রেরি JSON ম্যানেজ' : 'Manage Library JSON'}</span>
          </button>
        )}
      </div>

      {!fixedTargetSubject && (
        <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="text-[11px] font-bold text-[var(--text-heading)] flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>
                {isBn
                  ? 'কোর্সের কোন সাবজেক্টে অধ্যায় যুক্ত হবে:'
                  : 'Target Subject inside this Course:'}
              </span>
            </label>
            <span className="text-[11px] font-semibold text-[var(--brand-primary)] bg-[var(--brand-soft)] px-2.5 py-0.5 rounded-lg">
              {resolvedCourseTarget.subjectName}
              {resolvedCourseTarget.targetSubjectId
                ? isBn
                  ? ' (বিদ্যমান সাবজেক্ট)'
                  : ' (Existing)'
                : isBn
                ? ' (নতুন সাবজেক্ট)'
                : ' (New Subject)'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              value={courseTargetSubjectMode}
              onChange={(e) => setCourseTargetSubjectMode(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
            >
              <option value="auto">
                {isBn
                  ? 'স্বয়ংক্রিয় (লাইব্রেরি সাবজেক্ট অনুযায়ী ম্যাচ হবে)'
                  : 'Auto-match Selected Library Subject'}
              </option>
              {existingSubjects.map((sub) => (
                <option key={sub.id} value={`existing:${sub.id}`}>
                  {isBn ? 'বিদ্যমান সাবজেক্ট: ' : 'Existing: '}
                  {sub.title || sub.titleBn} ({(sub.chapters || []).length} ch)
                </option>
              ))}
              <option value="custom">
                {isBn ? '+ কাস্টম সাবজেক্ট নাম লিখুন' : '+ Custom Subject Name'}
              </option>
            </select>

            {(courseTargetSubjectMode === 'custom' ||
              (!selectedLibrarySubject && existingSubjects.length === 0)) && (
              <input
                type="text"
                placeholder={
                  isBn ? 'সাবজেক্টের নাম (যেমন: Physics 1st Paper)' : 'Subject name (e.g. Physics 1st Paper)'
                }
                value={customSubjectInput}
                onChange={(e) => setCustomSubjectInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.preventDefault();
                }}
                className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
              />
            )}
          </div>
        </div>
      )}

      <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-[var(--text-heading)] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>
              {fixedTargetSubject
                ? isBn
                  ? `১. "${fixedTargetSubject.title}" বিষয়ের লাইব্রেরি অধ্যায়সমূহ`
                  : `1. Library Chapters for "${fixedTargetSubject.title}"`
                : isBn
                ? '১. ইমপোর্ট করা JSON লাইব্রেরি থেকে অধ্যায় নির্বাচন'
                : '1. Select Chapters from Imported JSON Library'}
            </span>
          </span>
          {isLoadingLibrary && (
            <span className="text-[11px] text-[var(--text-secondary)] inline-flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" />
              {isBn ? 'লোড হচ্ছে...' : 'Loading...'}
            </span>
          )}
        </div>

        {libraryError && (
          <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-[11px] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{libraryError}</span>
          </div>
        )}

        {!isLoadingLibrary && libraryData.categories.length === 0 ? (
          <div className="p-3 rounded-xl border border-dashed border-[var(--border-color)] bg-[var(--surface-secondary)]/40 text-center space-y-2">
            <p className="text-[11px] text-[var(--text-secondary)]">
              {isBn
                ? 'এখনো কোনো JSON চ্যাপ্টার লাইব্রেরি ইমপোর্ট করা হয়নি। নিচের ম্যানুয়াল ইনপুট দিয়ে অধ্যায় যোগ করতে পারেন।'
                : 'No imported Chapter Library found yet. You can add manual chapters below or import JSON Library.'}
            </p>
            {onOpenLibraryManager && (
              <button
                type="button"
                onClick={onOpenLibraryManager}
                className="px-3 py-1.5 rounded-lg bg-[var(--brand-primary)] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Library className="w-3.5 h-3.5" />
                <span>{isBn ? 'JSON লাইব্রেরি ইমপোর্ট করুন' : 'Import JSON Library'}</span>
              </button>
            )}
          </div>
        ) : fixedTargetSubject ? (
          !isLoadingLibrary && !fixedSubjectResolution?.hasLibrarySubjectMatch ? (
            <div className="p-3 rounded-xl border border-dashed border-[var(--border-color)] bg-[var(--surface-secondary)]/40 text-center">
              <p className="text-[11px] text-[var(--text-secondary)]">
                {isBn
                  ? `ইমপোর্ট করা লাইব্রেরিতে "${fixedTargetSubject.title}" বিষয়ের কোনো অধ্যায় পাওয়া যায়নি। নিচে ম্যানুয়ালি কাস্টম অধ্যায় যোগ করুন।`
                  : `No chapters found in the imported Library for "${fixedTargetSubject.title}". Use the manual chapter input below to add custom chapters.`}
              </p>
            </div>
          ) : null
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-semibold text-[var(--text-secondary)] uppercase mb-1">
                {isBn ? 'ক্যাটাগরি / শ্রেণি (Category/Class)' : 'Select Category / Class'}
              </label>
              <select
                id="select-library-category-inline"
                value={selectedCategoryId}
                onChange={(e) => {
                  setSelectedCategoryId(e.target.value);
                  setSelectedLibrarySubjectId('');
                  setChapterSearch('');
                }}
                className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
              >
                <option value="">
                  {isBn ? '-- ক্যাটাগরি নির্বাচন করুন --' : '-- Select Category / Class --'}
                </option>
                {libraryData.categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-semibold text-[var(--text-secondary)] uppercase mb-1">
                {isBn ? 'বিষয় (Subject)' : 'Select Subject'}
              </label>
              <select
                id="select-library-subject-inline"
                value={selectedLibrarySubjectId}
                disabled={!selectedCategoryId}
                onChange={(e) => {
                  setSelectedLibrarySubjectId(e.target.value);
                  setChapterSearch('');
                }}
                className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden disabled:opacity-50"
              >
                <option value="">
                  {selectedCategoryId
                    ? isBn
                      ? '-- বিষয় নির্বাচন করুন --'
                      : '-- Select Subject --'
                    : isBn
                    ? 'প্রথমে ক্যাটাগরি নির্বাচন করুন'
                    : 'Select Category First'}
                </option>
                {filteredLibrarySubjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {(showChapterListInFixedMode || showChapterListInCourseMode) && (
          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[160px]">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={chapterSearch}
                  onChange={(e) => setChapterSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                  placeholder={isBn ? 'অধ্যায় খুঁজুন...' : 'Filter chapters...'}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSelectAllVisibleLibraryChapters}
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[10px] font-bold hover:opacity-90 cursor-pointer"
                >
                  {isBn ? 'সবগুলো নিন' : 'Select All New'}
                </button>
                <button
                  type="button"
                  onClick={handleClearQueuedForSubject}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] text-[10px] font-semibold hover:bg-[var(--surface-secondary)] cursor-pointer"
                >
                  {isBn ? 'বাছাই ক্লিয়ার' : 'Clear Queued'}
                </button>
              </div>
            </div>

            {visibleLibraryChapters.length === 0 ? (
              <p className="text-[11px] text-[var(--text-muted)] py-3 text-center">
                {isBn
                  ? 'এই বিষয়ে কোনো অধ্যায় পাওয়া যায়নি।'
                  : 'No chapters found under this subject.'}
              </p>
            ) : (
              <div className="max-h-48 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {visibleLibraryChapters.map((ch) => {
                  const status = isChapterTitleInCourseSubject({
                    existingSubjects,
                    targetSubjectId: resolvedCourseTarget.targetSubjectId,
                    targetSubjectName: resolvedCourseTarget.subjectName,
                    chapterTitle: ch.name,
                    queuedChapters,
                  });
                  const isSaved = status.existsSaved;
                  const isQueued = status.existsQueued;

                  return (
                    <button
                      key={ch.id}
                      type="button"
                      disabled={isSaved}
                      onClick={() => handleToggleLibraryChapter(ch)}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-left transition-all text-xs ${
                        isSaved
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 opacity-85 cursor-not-allowed'
                          : isQueued
                          ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] text-[var(--text-heading)] shadow-2xs cursor-pointer'
                          : 'bg-[var(--surface-input)] border-[var(--border-color)] hover:border-[var(--brand-primary)]/50 text-[var(--text-primary)] cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                            isSaved
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : isQueued
                              ? 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-white'
                              : 'border-[var(--border-color)] bg-[var(--surface-primary)]'
                          }`}
                        >
                          {(isSaved || isQueued) && <Check className="w-3 h-3" />}
                        </span>
                        <span className="text-[10px] font-mono font-bold text-[var(--text-muted)] shrink-0">
                          {ch.number}.
                        </span>
                        <span className="truncate font-medium">{ch.name}</span>
                      </div>

                      {isSaved && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 shrink-0">
                          {isBn ? 'যুক্ত আছে' : 'Added'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-2">
        <label className="block text-[11px] font-bold text-[var(--text-heading)]">
          {isBn
            ? '২. ম্যানুয়ালি কাস্টম অধ্যায় যোগ করুন (এক বা একাধিক)'
            : '2. Add Custom Chapter(s) Manually'}
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="input-manual-chapter-inline"
            type="text"
            value={manualChapterInput}
            onChange={(e) => {
              setManualChapterInput(e.target.value);
              if (inlineNotice) setInlineNotice(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddManualChapter();
              }
            }}
            placeholder={
              isBn
                ? 'অধ্যায়ের নাম লিখুন (যেমন: স্পেশাল রিভিশন)'
                : 'Enter manual chapter name (e.g. Special Revision)'
            }
            className="flex-1 px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
          />
          <button
            id="btn-add-manual-chapter-inline"
            type="button"
            onClick={handleAddManualChapter}
            className="px-3.5 py-2 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:opacity-95 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isBn ? 'অধ্যায় যোগ করুন' : 'Manual Add'}</span>
          </button>
        </div>

        {inlineNotice && (
          <div
            className={`p-2 rounded-lg text-[11px] font-medium flex items-center gap-1.5 ${
              inlineNotice.type === 'error'
                ? 'bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20'
                : 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20'
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{inlineNotice.text}</span>
          </div>
        )}
      </div>

      {combinedSubjectSummary.length > 0 && (
        <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-[var(--text-heading)] flex items-center gap-1.5">
              <FolderPlus className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>
                {isBn
                  ? 'কোর্সের বর্তমান ও নতুন নির্বাচিত অধ্যায় তালিকা'
                  : 'Course Chapters Summary (Saved + New)'}
              </span>
            </span>
          </div>

          <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
            {combinedSubjectSummary.map((group) => (
              <div
                key={group.key}
                className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] space-y-1.5"
              >
                <div className="text-[11px] font-bold text-[var(--text-heading)] flex items-center justify-between">
                  <span>{group.subjectTitle}</span>
                  <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                    {group.savedChapters.length} {isBn ? 'সংরক্ষিত' : 'saved'}
                    {group.queuedItems.length > 0
                      ? ` • +${group.queuedItems.length} ${isBn ? 'নতুন' : 'new'}`
                      : ''}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {group.savedChapters.map((ch) => (
                    <span
                      key={ch.id}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-[11px] text-[var(--text-secondary)]"
                      title={isBn ? 'ইতিমধ্যেই সংরক্ষিত (অপরিবর্তিত থাকবে)' : 'Existing saved chapter (preserved)'}
                    >
                      <Lock className="w-2.5 h-2.5 text-emerald-500 shrink-0" />
                      <span className="truncate max-w-[160px]">{ch.title}</span>
                      {ch.lecturesCount > 0 && (
                        <span className="text-[9px] px-1 rounded bg-[var(--surface-secondary)] text-[var(--text-muted)]">
                          {ch.lecturesCount}L
                        </span>
                      )}
                    </span>
                  ))}

                  {group.queuedItems.map((item) => (
                    <span
                      key={item.id}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[var(--brand-soft)] border border-[var(--brand-primary)]/40 text-[11px] font-semibold text-[var(--text-heading)]"
                    >
                      <CheckCircle2 className="w-3 h-3 text-[var(--brand-primary)] shrink-0" />
                      <span className="truncate max-w-[160px]">{item.title}</span>
                      <span className="text-[9px] px-1 rounded bg-[var(--surface-primary)] text-[var(--brand-primary)] uppercase">
                        {item.source === 'library' ? 'Lib' : 'Manual'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveQueuedItem(item.id)}
                        className="p-0.5 rounded hover:bg-red-500/20 text-red-500 cursor-pointer"
                        title={isBn ? 'তালিকা থেকে সরান' : 'Remove from queue'}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
