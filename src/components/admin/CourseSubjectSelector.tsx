import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Database,
  FolderTree,
  Loader2,
  Lock,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import type { CentralLibraryBundle, Course, CourseCategory, Subject } from '../../types';
import {
  buildCentralLibraryId,
  findCourseCategory,
  findCourseDivision,
  getCategoryDisplayName,
  getDivisionDisplayName,
} from '../../lib/categoryService';
import { fetchCentralLibrary } from '../../lib/centralLibraryService';
import {
  DraftCourseSubjectItem,
  isSubjectTitleInCourse,
} from '../../lib/courseHierarchyLibrary';
import { formatFirestoreErrorMessage } from '../../lib/firebase';

interface CourseSubjectSelectorProps {
  existingSubjects?: Subject[];
  courseCategory?: string;
  courseCategoryId?: string;
  courseCategoryName?: string;
  courseCategoryLabelEn?: string;
  courseCategoryLabelBn?: string;
  courseDivisionId?: string;
  courseDivisionName?: string;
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
  courseCategoryId = '',
  courseCategoryName = '',
  courseCategoryLabelEn = '',
  courseCategoryLabelBn = '',
  courseDivisionId = '',
  courseDivisionName = '',
  appCategories,
  queuedSubjects,
  onChangeQueuedSubjects,
  manualSubjectInput,
  onChangeManualSubjectInput,
  onOpenLibraryManager,
}) => {
  const { language } = useLanguage();
  const { categories: ctxCategories } = useApp();
  const isBn = language === 'bn';

  const effectiveCategories =
    Array.isArray(appCategories) && appCategories.length > 0 ? appCategories : ctxCategories;

  const libraryScope = useMemo(() => {
    const pseudoCourse = {
      categoryId: courseCategoryId || undefined,
      categoryName: courseCategoryName || undefined,
      category: courseCategory || undefined,
      categoryLabelEn: courseCategoryLabelEn || undefined,
      categoryLabelBn: courseCategoryLabelBn || undefined,
      divisionId: courseDivisionId || undefined,
      divisionName: courseDivisionName || undefined,
    } as Partial<Course>;

    const matchedCat = findCourseCategory(pseudoCourse as Course, effectiveCategories);
    if (matchedCat) {
      const catLabel = getCategoryDisplayName(matchedCat, language);
      if (matchedCat.hasDivisions) {
        const matchedDiv = findCourseDivision(pseudoCourse as Course, matchedCat);
        if (!matchedDiv) {
          return {
            libraryId: null as string | null,
            label: catLabel,
            needsCategory: false,
            needsDivision: true,
          };
        }
        const divLabel = getDivisionDisplayName(matchedDiv, language);
        return {
          libraryId: buildCentralLibraryId(matchedCat.id, matchedDiv.id),
          label: `${catLabel} → ${divLabel}`,
          needsCategory: false,
          needsDivision: false,
        };
      }
      return {
        libraryId: buildCentralLibraryId(matchedCat.id, null),
        label: catLabel,
        needsCategory: false,
        needsDivision: false,
      };
    }

    if (courseCategoryId) {
      return {
        libraryId: buildCentralLibraryId(courseCategoryId, courseDivisionId || null),
        label: courseDivisionName
          ? `${courseCategoryName || courseCategoryId} → ${courseDivisionName}`
          : courseCategoryName || courseCategoryLabelEn || courseCategoryId,
        needsCategory: false,
        needsDivision: false,
      };
    }

    return {
      libraryId: null as string | null,
      label: isBn ? 'নির্বাচিত নয়' : 'Not selected',
      needsCategory: true,
      needsDivision: false,
    };
  }, [
    courseCategory,
    courseCategoryId,
    courseCategoryName,
    courseCategoryLabelEn,
    courseCategoryLabelBn,
    courseDivisionId,
    courseDivisionName,
    effectiveCategories,
    language,
    isBn,
  ]);

  const [bundle, setBundle] = useState<CentralLibraryBundle | null>(null);
  const [isLoadingLibrary, setIsLoadingLibrary] = useState<boolean>(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [subjectSearch, setSubjectSearch] = useState<string>('');
  const [inlineNotice, setInlineNotice] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  useEffect(() => {
    setSubjectSearch('');
    setLibraryError(null);
    if (!libraryScope.libraryId || libraryScope.needsDivision) {
      setBundle(null);
      setIsLoadingLibrary(false);
      return;
    }

    let cancelled = false;
    setIsLoadingLibrary(true);
    fetchCentralLibrary(libraryScope.libraryId, { includeInactive: true })
      .then((res) => {
        if (cancelled) return;
        setBundle(res);
        setIsLoadingLibrary(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setBundle(null);
        setIsLoadingLibrary(false);
        setLibraryError(
          formatFirestoreErrorMessage(
            err,
            isBn
              ? 'কেন্দ্রীয় লাইব্রেরি থেকে সাবজেক্ট লোড করতে সমস্যা হয়েছে।'
              : 'Unable to load subjects from the Central Library.'
          )
        );
      });

    return () => {
      cancelled = true;
    };
  }, [libraryScope.libraryId, libraryScope.needsDivision, isBn]);

  const librarySubjects = useMemo(() => {
    if (!bundle) return [];
    return [...bundle.subjects].sort((a, b) => a.sortOrder - b.sortOrder);
  }, [bundle]);

  const filteredLibrarySubjects = useMemo(() => {
    const term = subjectSearch.trim().toLowerCase();
    if (!term) return librarySubjects;
    return librarySubjects.filter(
      (s) =>
        s.name.toLowerCase().includes(term) ||
        (s.nameBn && s.nameBn.toLowerCase().includes(term))
    );
  }, [librarySubjects, subjectSearch]);

  const chapterCountBySubjectId = useMemo(() => {
    const map = new Map<string, number>();
    if (!bundle) return map;
    bundle.chapters.forEach((ch) => {
      map.set(ch.subjectId, (map.get(ch.subjectId) || 0) + 1);
    });
    return map;
  }, [bundle]);

  const handleToggleLibrarySubject = (libSub: { id: string; name: string; nameBn?: string }) => {
    if (!libraryScope.libraryId) return;
    setInlineNotice(null);
    const check = isSubjectTitleInCourse({
      existingSubjects,
      subjectTitle: libSub.name,
      librarySubjectId: libSub.id,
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
      ...(libSub.nameBn ? { titleBn: libSub.nameBn } : {}),
      source: 'library',
      libraryCategoryId: libraryScope.libraryId,
      librarySubjectId: libSub.id,
    };
    onChangeQueuedSubjects((prev) => [...prev, nextItem]);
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

  return (
    <div id="course-subject-selector-section" className="space-y-3.5 text-left">
      {/* Auto-Connected Central Library Banner (Read-Only) */}
      <div className="p-3 rounded-xl bg-[var(--brand-soft)]/50 border border-[var(--brand-primary)]/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <Database className="w-4 h-4 text-[var(--brand-primary)] shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-[var(--text-heading)] flex items-center flex-wrap gap-1.5">
              <span>{isBn ? 'লাইব্রেরি সোর্স:' : 'Library Source:'}</span>
              <span className="px-2 py-0.5 rounded-md bg-[var(--surface-primary)] border border-[var(--brand-primary)]/30 text-[var(--brand-primary)]">
                {libraryScope.label}
              </span>
            </p>
            <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
              {libraryScope.needsDivision
                ? isBn
                  ? 'এই ক্যাটাগরির লাইব্রেরি দেখতে আগে কোর্সটির একটি বিভাগ (Division) নির্বাচন করুন।'
                  : 'Select a Division first to browse its Library.'
                : libraryScope.needsCategory
                ? isBn
                  ? 'কোর্সটির ক্যাটাগরি নির্বাচন করলে সেই ক্যাটাগরির লাইব্রেরি থেকে পছন্দমতো বাছাই করতে পারবেন।'
                  : 'Select a Category first to pick subjects from its Library.'
                : isBn
                ? 'শুধু আপনার পছন্দমতো নির্বাচিত সাবজেক্টগুলোই এই কোর্সে যোগ হবে (স্বয়ংক্রিয়ভাবে কিছুই যোগ হবে না)।'
                : 'Only the subjects you manually select below are added to this course (nothing is auto-added).'}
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
            <FolderTree className="w-3.5 h-3.5" />
            <span>{isBn ? 'ক্যাটাগরি লাইব্রেরি' : 'Category Libraries'}</span>
          </button>
        )}
      </div>

      {/* Library Subjects Multi-Select Section */}
      <div className="p-3 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>
              {isBn
                ? '১. লাইব্রেরি থেকে পছন্দমতো সাবজেক্ট নির্বাচন করুন'
                : '1. Select Subjects from Library'}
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

        {libraryScope.needsDivision || libraryScope.needsCategory ? (
          <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11px]">
            {libraryScope.needsDivision
              ? isBn
                ? `"${libraryScope.label}" ক্যাটাগরিতে বিভাগ চালু আছে। প্রথমে একটি বিভাগ নির্বাচন করুন।`
                : `"${libraryScope.label}" has divisions enabled. Select a Division first to connect its Central Library.`
              : isBn
              ? 'প্রথমে কোর্সের ক্যাটাগরি নির্বাচন করুন।'
              : 'Select a Category first to load its Central Library.'}
          </div>
        ) : !isLoadingLibrary && librarySubjects.length === 0 ? (
          <div className="p-3 rounded-xl border border-dashed border-[var(--border-color)] bg-[var(--surface-primary)] text-center space-y-2">
            <p className="text-[11px] text-[var(--text-secondary)]">
              {isBn
                ? `"${libraryScope.label}"-এর কেন্দ্রীয় লাইব্রেরিতে এখনো কোনো সাবজেক্ট ইম্পোর্ট করা হয়নি। ক্যাটাগরি ম্যানেজমেন্ট থেকে JSON ইম্পোর্ট করুন অথবা নিচে ম্যানুয়ালি যোগ করুন।`
                : `No subjects are imported yet in "${libraryScope.label}" Central Library. Import JSON in Category Management or add manually below.`}
            </p>
            {onOpenLibraryManager && (
              <button
                type="button"
                onClick={onOpenLibraryManager}
                className="px-3 py-1.5 rounded-lg bg-[var(--brand-primary)] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FolderTree className="w-3.5 h-3.5" />
                <span>{isBn ? 'ক্যাটাগরি ম্যানেজমেন্ট খুলুন' : 'Open Category Management'}</span>
              </button>
            )}
          </div>
        ) : !isLoadingLibrary ? (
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
                  ? 'খুঁজে পাওয়া যায়নি।'
                  : 'No matching subjects found.'}
              </p>
            ) : (
              <div className="max-h-44 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {filteredLibrarySubjects.map((sub) => {
                  const status = isSubjectTitleInCourse({
                    existingSubjects,
                    subjectTitle: sub.name,
                    librarySubjectId: sub.id,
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

      {/* Manual Subject Name Entry */}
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

      {/* Combined Preview */}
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
