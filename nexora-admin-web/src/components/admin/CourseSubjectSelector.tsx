import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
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
import { ExistingChapterLibraryData } from '../../lib/chapterLibraryParser';
import { subscribeChapterLibrary } from '../../lib/chapterLibraryService';
import {
  DraftCourseSubjectItem,
  findMatchingLibraryCategoriesForCourse,
  getLibrarySubjectsForCategoryIds,
  isSubjectTitleInCourse,
} from '../../lib/courseHierarchyLibrary';

interface CourseSubjectSelectorProps {
  existingSubjects?: Subject[];
  courseCategory?: string;
  courseCategoryLabelEn?: string;
  courseCategoryLabelBn?: string;
  courseType?: string;
  appCategories?: CourseCategory[];
  queuedSubjects: DraftCourseSubjectItem[];
  onChangeQueuedSubjects: React.Dispatch<React.SetStateAction<DraftCourseSubjectItem[]>>;
  manualSubjectInput: string;
  onChangeManualSubjectInput: (value: string) => void;
  onOpenLibraryManager?: () => void;
}

export const CourseSubjectSelector: React.FC<CourseSubjectSelectorProps> = ({
  existingSubjects = [],
  courseCategory = '',
  courseCategoryLabelEn = '',
  courseCategoryLabelBn = '',
  courseType = '',
  appCategories = [],
  queuedSubjects,
  onChangeQueuedSubjects,
  manualSubjectInput,
  onChangeManualSubjectInput,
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
  const [subjectSearch, setSubjectSearch] = useState<string>('');
  const [fallbackCategoryId, setFallbackCategoryId] = useState<string>('');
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
              ? 'লাইব্রেরি থেকে সাবজেক্ট লোড করতে সমস্যা হয়েছে।'
              : 'Unable to load Library subjects from Firestore.')
        );
      }
    );
    return () => unsub();
  }, [isBn]);

  const categoryMatch = useMemo(
    () =>
      findMatchingLibraryCategoriesForCourse({
        libraryCategories: libraryData.categories,
        courseCategory,
        courseCategoryLabelEn,
        courseCategoryLabelBn,
        courseType,
        appCategories,
      }),
    [
      libraryData.categories,
      courseCategory,
      courseCategoryLabelEn,
      courseCategoryLabelBn,
      courseType,
      appCategories,
    ]
  );

  const activeCategoryIds = useMemo(() => {
    if (categoryMatch.matchedCategories.length > 0) {
      return categoryMatch.matchedCategories.map((c) => c.id);
    }
    return fallbackCategoryId ? [fallbackCategoryId] : [];
  }, [categoryMatch.matchedCategories, fallbackCategoryId]);

  const filteredLibrarySubjects = useMemo(() => {
    const subs = getLibrarySubjectsForCategoryIds(libraryData.subjects, activeCategoryIds);
    const term = subjectSearch.trim().toLowerCase();
    if (!term) return subs;
    return subs.filter((s) => s.name.toLowerCase().includes(term));
  }, [libraryData.subjects, activeCategoryIds, subjectSearch]);

  const chapterCountBySubjectId = useMemo(() => {
    const map = new Map<string, number>();
    libraryData.chapters.forEach((ch) => {
      map.set(ch.subjectId, (map.get(ch.subjectId) || 0) + 1);
    });
    return map;
  }, [libraryData.chapters]);

  const handleToggleLibrarySubject = (libSub: {
    id: string;
    categoryId: string;
    name: string;
  }) => {
    setInlineNotice(null);
    const check = isSubjectTitleInCourse({
      existingSubjects,
      subjectTitle: libSub.name,
      queuedSubjects,
    });

    if (check.existsSaved) {
      setInlineNotice({
        type: 'info',
        text: isBn
          ? `"${libSub.name}" সাবজেক্টটি ইতিমধ্যেই এই কোর্সে সংরক্ষিত আছে।`
          : `"${libSub.name}" is already added to this course.`,
      });
      return;
    }

    if (check.existsQueued && check.queuedItem) {
      onChangeQueuedSubjects((prev) => prev.filter((item) => item.id !== check.queuedItem!.id));
      return;
    }

    const nextItem: DraftCourseSubjectItem = {
      id: `draft_sub_lib_${libSub.id}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: libSub.name,
      source: 'library',
      libraryCategoryId: libSub.categoryId,
      librarySubjectId: libSub.id,
    };
    onChangeQueuedSubjects((prev) => [...prev, nextItem]);
  };

  const handleSelectAllVisible = () => {
    setInlineNotice(null);
    if (filteredLibrarySubjects.length === 0) return;

    onChangeQueuedSubjects((prev) => {
      const next = [...prev];
      filteredLibrarySubjects.forEach((libSub) => {
        const check = isSubjectTitleInCourse({
          existingSubjects,
          subjectTitle: libSub.name,
          queuedSubjects: next,
        });
        if (!check.existsSaved && !check.existsQueued) {
          next.push({
            id: `draft_sub_lib_${libSub.id}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            title: libSub.name,
            source: 'library',
            libraryCategoryId: libSub.categoryId,
            librarySubjectId: libSub.id,
          });
        }
      });
      return next;
    });
  };

  const handleClearLibrarySelection = () => {
    setInlineNotice(null);
    onChangeQueuedSubjects((prev) => prev.filter((item) => item.source !== 'library'));
  };

  const handleAddManualSubject = () => {
    setInlineNotice(null);
    const cleanName = manualSubjectInput.trim().replace(/\s+/g, ' ');
    if (!cleanName) {
      setInlineNotice({
        type: 'error',
        text: isBn ? 'অনুগ্রহ করে সাবজেক্টের নাম লিখুন।' : 'Please enter a subject name.',
      });
      return;
    }

    const check = isSubjectTitleInCourse({
      existingSubjects,
      subjectTitle: cleanName,
      queuedSubjects,
    });

    if (check.existsSaved || check.existsQueued) {
      setInlineNotice({
        type: 'error',
        text: isBn
          ? `"${cleanName}" সাবজেক্টটি ইতিমধ্যেই যুক্ত রয়েছে (ডুপ্লিকেট অনুমোদিত নয়)।`
          : `"${cleanName}" is already in this course (duplicates are not allowed).`,
      });
      return;
    }

    const manualItem: DraftCourseSubjectItem = {
      id: `draft_sub_man_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: cleanName,
      source: 'manual',
    };
    onChangeQueuedSubjects((prev) => [...prev, manualItem]);
    onChangeManualSubjectInput('');
  };

  const handleRemoveQueuedSubject = (id: string) => {
    onChangeQueuedSubjects((prev) => prev.filter((item) => item.id !== id));
  };

  const matchedCatLabels = categoryMatch.matchedCategories.map((c) => c.name).join(', ');

  return (
    <div id="course-subject-selector-section" className="space-y-3.5 text-left">
      <div className="p-3 rounded-xl bg-[var(--brand-soft)]/50 border border-[var(--brand-primary)]/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <BookOpen className="w-4 h-4 text-[var(--brand-primary)] shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-[var(--text-heading)] flex items-center flex-wrap gap-1.5">
              <span>{isBn ? 'কোর্স ক্যাটাগরি ফিল্টার:' : 'Filtered by Course Category:'}</span>
              <span className="px-2 py-0.5 rounded-md bg-[var(--surface-primary)] border border-[var(--brand-primary)]/30 text-[var(--brand-primary)]">
                {categoryMatch.displayCategoryLabel}
              </span>
            </p>
            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
              {categoryMatch.matchedCategories.length > 0
                ? isBn
                  ? `লাইব্রেরি ক্যাটাগরি ম্যাচ: ${matchedCatLabels}`
                  : `Showing Library subjects under: ${matchedCatLabels}`
                : isBn
                ? 'এই কোর্স ক্যাটাগরির সাথে মিলে এমন লাইব্রেরি ক্যাটাগরি পাওয়া যায়নি।'
                : 'No exact Library category matched this course category.'}
            </p>
          </div>
        </div>

        {onOpenLibraryManager && (
          <button
            type="button"
            id="btn-open-library-from-subject-modal"
            onClick={onOpenLibraryManager}
            className="px-3 py-1.5 rounded-xl border border-[var(--brand-primary)]/30 bg-[var(--surface-primary)] text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 self-start sm:self-center"
          >
            <Library className="w-3.5 h-3.5" />
            <span>{isBn ? 'লাইব্রেরি JSON' : 'Manage Library'}</span>
          </button>
        )}
      </div>

      <div className="p-3 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>
              {isBn
                ? '১. ইমপোর্ট করা লাইব্রেরি থেকে সাবজেক্ট নির্বাচন করুন (এক বা একাধিক)'
                : '1. Select Subjects from Imported Library'}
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

        {!isLoadingLibrary &&
          libraryData.categories.length > 0 &&
          categoryMatch.matchedCategories.length === 0 && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1.5">
              <p className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                {isBn
                  ? `"${categoryMatch.displayCategoryLabel}" ক্যাটাগরির সাথে হুবহু ম্যাচ না পাওয়ায় নিচ থেকে লাইব্রেরি ক্যাটাগরি বেছে নিতে পারেন (অথবা ম্যানুয়ালি সাবজেক্ট যোগ করুন):`
                  : `No exact Library category matches "${categoryMatch.displayCategoryLabel}". Optionally pick a Library category below or add manually:`}
              </p>
              <select
                value={fallbackCategoryId}
                onChange={(e) => setFallbackCategoryId(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
              >
                <option value="">
                  {isBn ? '-- লাইব্রেরি ক্যাটাগরি নির্বাচন করুন --' : '-- Select Library Category --'}
                </option>
                {libraryData.categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>
          )}

        {!isLoadingLibrary && libraryData.categories.length === 0 ? (
          <div className="p-3 rounded-xl border border-dashed border-[var(--border-color)] bg-[var(--surface-primary)] text-center space-y-1.5">
            <p className="text-[11px] text-[var(--text-secondary)]">
              {isBn
                ? 'এখনো কোনো JSON লাইব্রেরি ইমপোর্ট করা হয়নি। নিচের ম্যানুয়াল ইনপুট দিয়ে সাবজেক্ট যোগ করুন অথবা লাইব্রেরি ইমপোর্ট করুন।'
                : 'No imported Library found yet. Add subjects manually below or import JSON Library.'}
            </p>
          </div>
        ) : activeCategoryIds.length > 0 ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[150px]">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={subjectSearch}
                  onChange={(e) => setSubjectSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                  placeholder={isBn ? 'সাবজেক্ট খুঁজুন...' : 'Filter subjects...'}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSelectAllVisible}
                  className="px-2.5 py-1.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[10px] font-bold hover:opacity-90 cursor-pointer"
                >
                  {isBn ? 'সবগুলো নিন' : 'Select All New'}
                </button>
                <button
                  type="button"
                  onClick={handleClearLibrarySelection}
                  className="px-2.5 py-1.5 rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] text-[10px] font-semibold hover:bg-[var(--surface-primary)] cursor-pointer"
                >
                  {isBn ? 'বাছাই ক্লিয়ার' : 'Clear'}
                </button>
              </div>
            </div>

            {filteredLibrarySubjects.length === 0 ? (
              <p className="text-[11px] text-[var(--text-muted)] py-3 text-center">
                {isBn
                  ? 'এই ক্যাটাগরিতে কোনো লাইব্রেরি সাবজেক্ট পাওয়া যায়নি।'
                  : 'No Library subjects found for this category.'}
              </p>
            ) : (
              <div className="max-h-44 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {filteredLibrarySubjects.map((sub) => {
                  const status = isSubjectTitleInCourse({
                    existingSubjects,
                    subjectTitle: sub.name,
                    queuedSubjects,
                  });
                  const isSaved = status.existsSaved;
                  const isQueued = status.existsQueued;
                  const chCount = chapterCountBySubjectId.get(sub.id) || 0;

                  return (
                    <button
                      key={sub.id}
                      type="button"
                      disabled={isSaved}
                      onClick={() => handleToggleLibrarySubject(sub)}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-left transition-all text-xs ${
                        isSaved
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 opacity-85 cursor-not-allowed'
                          : isQueued
                          ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] text-[var(--text-heading)] shadow-2xs cursor-pointer'
                          : 'bg-[var(--surface-primary)] border-[var(--border-color)] hover:border-[var(--brand-primary)]/50 text-[var(--text-primary)] cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                            isSaved
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : isQueued
                              ? 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-white'
                              : 'border-[var(--border-color)] bg-[var(--surface-input)]'
                          }`}
                        >
                          {(isSaved || isQueued) && <Check className="w-3 h-3" />}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{sub.name}</div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            {chCount} {isBn ? 'টি অধ্যায়' : 'chapters in library'}
                          </div>
                        </div>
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
        ) : null}
      </div>

      <div className="p-3 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] space-y-2">
        <label className="block text-xs font-bold text-[var(--text-heading)]">
          {isBn
            ? '২. ম্যানুয়ালি কাস্টম সাবজেক্ট যোগ করুন'
            : '2. Add Custom Subject Manually'}
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="input-subject-name"
            type="text"
            placeholder={
              isBn
                ? 'সাবজেক্টের নাম লিখুন (যেমন: Physics 1st Paper)'
                : 'Enter manual subject name (e.g. Physics 1st Paper)'
            }
            value={manualSubjectInput}
            onChange={(e) => {
              onChangeManualSubjectInput(e.target.value);
              if (inlineNotice) setInlineNotice(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddManualSubject();
              }
            }}
            className="flex-1 px-3.5 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:border-[var(--brand-primary)] focus:outline-hidden placeholder:text-[var(--text-disabled)]"
          />
          <button
            id="btn-add-manual-subject-inline"
            type="button"
            onClick={handleAddManualSubject}
            className="px-3.5 py-2 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:opacity-95 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isBn ? 'তালিকায় যোগ' : 'Manual Add'}</span>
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

      {(existingSubjects.length > 0 || queuedSubjects.length > 0) && (
        <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-2">
          <div className="flex items-center justify-between text-[11px] font-bold text-[var(--text-heading)]">
            <span>{isBn ? 'কোর্সের সাবজেক্ট তালিকা' : 'Course Subjects Summary'}</span>
            <span className="text-[10px] font-medium text-[var(--text-secondary)]">
              {existingSubjects.length} {isBn ? 'সংরক্ষিত' : 'saved'}
              {queuedSubjects.length > 0
                ? ` • +${queuedSubjects.length} ${isBn ? 'নতুন' : 'new'}`
                : ''}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
            {existingSubjects.map((sub) => (
              <span
                key={sub.id}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] text-[var(--text-secondary)]"
              >
                <Lock className="w-2.5 h-2.5 text-emerald-500 shrink-0" />
                <span className="truncate max-w-[160px]">{sub.title || sub.titleBn}</span>
              </span>
            ))}
            {queuedSubjects.map((item) => (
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
                  onClick={() => handleRemoveQueuedSubject(item.id)}
                  className="p-0.5 rounded hover:bg-red-500/20 text-red-500 cursor-pointer"
                  title={isBn ? 'তালিকা থেকে সরান' : 'Remove'}
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
