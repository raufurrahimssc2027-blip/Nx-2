import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Link2,
  PlusCircle,
  RefreshCw,
  Search,
  Unlink,
  Wrench,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  createGlobalChapterAndLinkCourseChapter,
  fetchAllCourseMcqLinks,
  inspectAllCourseChapterMappings,
  linkCourseChapterToGlobal,
  removeCourseMcqLink,
  syncAllCourseMcqLinksInFirestore,
  type CourseChapterMappingRow,
} from '../../lib/courseMcqLinkService';
import type {
  CentralMcqQuestion,
  CourseMcqLink,
  McqChapter,
  McqSubject,
} from '../../types';

export interface AdminCourseMcqLinksPanelProps {
  subjects: McqSubject[];
  chapters: McqChapter[];
  questions: CentralMcqQuestion[];
  onCatalogMutated: () => Promise<void> | void;
}

export const AdminCourseMcqLinksPanel: React.FC<AdminCourseMcqLinksPanelProps> = ({
  subjects,
  chapters,
  questions,
  onCatalogMutated,
}) => {
  const { language } = useLanguage();
  const { courses, showToast } = useApp();

  const [existingLinks, setExistingLinks] = useState<CourseMcqLink[]>([]);
  const [isLoadingLinks, setIsLoadingLinks] = useState<boolean>(true);
  const [isSyncingAll, setIsSyncingAll] = useState<boolean>(false);

  const [statusFilter, setStatusFilter] = useState<'all' | 'unmapped' | 'linked'>('all');
  const [courseFilter, setCourseFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');

  // Active row editor state
  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);
  const [selectedGlobalSubId, setSelectedGlobalSubId] = useState<string>('');
  const [selectedGlobalChapId, setSelectedGlobalChapId] = useState<string>('');
  const [isSavingLink, setIsSavingLink] = useState<boolean>(false);

  const loadLinks = async () => {
    setIsLoadingLinks(true);
    try {
      const links = await fetchAllCourseMcqLinks();
      setExistingLinks(links);
    } finally {
      setIsLoadingLinks(false);
    }
  };

  useEffect(() => {
    void loadLinks();
  }, []);

  const inspection = useMemo(() => {
    return inspectAllCourseChapterMappings({
      courses,
      globalSubjects: subjects,
      globalChapters: chapters,
      existingLinks,
      centralQuestions: questions,
    });
  }, [courses, subjects, chapters, existingLinks, questions]);

  const filteredRows = useMemo(() => {
    return inspection.rows.filter((row) => {
      if (statusFilter === 'unmapped' && row.status !== 'unmapped') return false;
      if (statusFilter === 'linked' && row.status !== 'linked') return false;
      if (courseFilter !== 'all' && row.courseId !== courseFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hay = `${row.courseTitle} ${row.courseSubjectTitle} ${row.courseChapterTitle} ${row.globalSubjectName || ''} ${row.globalChapterName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [inspection.rows, statusFilter, courseFilter, searchTerm]);

  const chaptersForSelectedGlobalSubject = useMemo(() => {
    if (!selectedGlobalSubId) return [];
    return chapters
      .filter((c) => c.subjectId === selectedGlobalSubId)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [chapters, selectedGlobalSubId]);

  const handleOpenRepairRow = (row: CourseChapterMappingRow) => {
    const key = `${row.courseId}::${row.courseSubjectId}::${row.courseChapterId}`;
    if (editingRowKey === key) {
      setEditingRowKey(null);
      return;
    }

    const defaultSubId = row.globalSubjectId || subjects[0]?.id || '';
    const subChaps = chapters.filter((c) => c.subjectId === defaultSubId);
    const defaultChapId = row.globalChapterId || subChaps[0]?.id || '';

    setEditingRowKey(key);
    setSelectedGlobalSubId(defaultSubId);
    setSelectedGlobalChapId(defaultChapId);
  };

  const handleAutoSyncAll = async () => {
    setIsSyncingAll(true);
    try {
      const res = await syncAllCourseMcqLinksInFirestore({
        courses,
        globalSubjects: subjects,
        globalChapters: chapters,
        existingLinks,
      });
      await loadLinks();
      showToast(
        language === 'bn'
          ? `সিঙ্ক সম্পন্ন: নতুন লিংক ${res.newlyLinkedCount}টি, মোট লিংকড ${res.alreadyLinkedCount + res.newlyLinkedCount}টি, আনম্যাপড ${res.unmappedCount}টি।`
          : `Sync complete: ${res.newlyLinkedCount} newly linked, ${res.unmappedCount} unmapped.`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to sync course links.', 'error');
    } finally {
      setIsSyncingAll(false);
    }
  };

  const handleSaveManualLink = async (row: CourseChapterMappingRow) => {
    if (!selectedGlobalSubId || !selectedGlobalChapId) {
      showToast(
        language === 'bn' ? 'দয়া করে একটি Global Subject ও Global Chapter নির্বাচন করুন।' : 'Select both a Global Subject and Global Chapter.',
        'error'
      );
      return;
    }
    setIsSavingLink(true);
    try {
      await linkCourseChapterToGlobal({
        courseId: row.courseId,
        courseSubjectId: row.courseSubjectId,
        courseChapterId: row.courseChapterId,
        globalSubjectId: selectedGlobalSubId,
        globalChapterId: selectedGlobalChapId,
      });
      setEditingRowKey(null);
      await loadLinks();
      showToast(
        language === 'bn' ? 'অধ্যায়টি সফলভাবে সেন্ট্রাল MCQ ব্যাংকের সাথে লিংক হয়েছে।' : 'Course chapter linked to Central MCQ Bank.',
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to save link.', 'error');
    } finally {
      setIsSavingLink(false);
    }
  };

  const handleCreateGlobalChapterAndLink = async (row: CourseChapterMappingRow) => {
    setIsSavingLink(true);
    try {
      await createGlobalChapterAndLinkCourseChapter({
        courseId: row.courseId,
        courseSubjectId: row.courseSubjectId,
        courseChapterId: row.courseChapterId,
        globalSubjectIdOrName: row.globalSubjectId
          ? { existingGlobalSubjectId: row.globalSubjectId }
          : { newSubjectName: row.courseSubjectTitle },
        chapterName: row.courseChapterTitle,
      });
      setEditingRowKey(null);
      await Promise.all([loadLinks(), onCatalogMutated()]);
      showToast(
        language === 'bn'
          ? `"${row.courseChapterTitle}" Global Chapter তৈরি করে লিংক করা হয়েছে।`
          : `Created Global Chapter "${row.courseChapterTitle}" and linked it.`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to create & link chapter.', 'error');
    } finally {
      setIsSavingLink(false);
    }
  };

  const handleUnlink = async (row: CourseChapterMappingRow) => {
    if (!row.linkId) return;
    setIsSavingLink(true);
    try {
      await removeCourseMcqLink(row.linkId);
      await loadLinks();
      showToast(language === 'bn' ? 'অধ্যায়ের লিংক সরানো হয়েছে।' : 'Chapter link removed.', 'info');
    } catch (err: any) {
      showToast(err?.message || 'Failed to remove link.', 'error');
    } finally {
      setIsSavingLink(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] card-ambient-glow">
          <span className="text-[11px] font-medium text-[var(--text-secondary)] block">
            {language === 'bn' ? 'মোট কোর্স অধ্যায়' : 'Total Course Chapters'}
          </span>
          <span className="text-lg font-bold font-mono tabular-nums text-[var(--text-heading)] mt-0.5 block">
            {inspection.totalCourseChapters}
          </span>
        </div>
        <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] card-ambient-glow">
          <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 block">
            {language === 'bn' ? 'সংযুক্ত (Linked)' : 'Linked Chapters'}
          </span>
          <span className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5 block">
            {inspection.linkedCount}
          </span>
        </div>
        <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] card-ambient-glow">
          <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 block">
            {language === 'bn' ? 'আনম্যাপড / মিসিং' : 'Missing / Unmapped'}
          </span>
          <span className="text-lg font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5 block">
            {inspection.unmappedCount}
          </span>
        </div>
        <div className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] card-ambient-glow">
          <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400 block">
            {language === 'bn' ? 'অটো-লিংক যোগ্য' : 'Pending Auto-Link'}
          </span>
          <span className="text-lg font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400 mt-0.5 block">
            {inspection.autoLinkableCount}
          </span>
        </div>
      </div>

      {/* Action & Filter Toolbar */}
      <div className="p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)] space-y-3 card-ambient-glow">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
              <Link2 className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>
                {language === 'bn'
                  ? 'কোর্স অধ্যায় ↔ সেন্ট্রাল MCQ ব্যাংক ম্যাপিং ও মেরামত'
                  : 'Course Chapter ↔ Central MCQ Bank Mapping & Repair'}
              </span>
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {language === 'bn'
                ? 'যে কোনো কোর্সের অধ্যায় সেন্ট্রাল MCQ ব্যাংকের একটি Global Chapter-এর সাথে যুক্ত থাকে—একই পুল থেকে সব কোর্সে স্বয়ংক্রিয়ভাবে প্রশ্ন যায়।'
                : 'Course Chapters link to a single Central Global Chapter pool without copying MCQ documents.'}
            </p>
          </div>

          <button
            type="button"
            onClick={handleAutoSyncAll}
            disabled={isSyncingAll || isLoadingLinks}
            className="min-h-[44px] px-4 py-2 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center justify-center gap-2 shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncingAll ? 'animate-spin' : ''}`} />
            <span>
              {language === 'bn'
                ? `অটো-লিংক সিঙ্ক (${inspection.autoLinkableCount})`
                : `Auto-Link Matching (${inspection.autoLinkableCount})`}
            </span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-5 relative">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={language === 'bn' ? 'কোর্স, বিষয় বা অধ্যায় খুঁজুন...' : 'Search course, subject, or chapter...'}
              className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
            />
          </div>

          <div className="sm:col-span-4">
            <select
              value={courseFilter}
              onChange={(e) => setCourseFilter(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
            >
              <option value="all">{language === 'bn' ? 'সকল কোর্স' : 'All Courses'}</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.titleBn || c.title}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
            >
              <option value="all">{language === 'bn' ? 'সকল অবস্থা' : 'All Statuses'}</option>
              <option value="unmapped">{language === 'bn' ? 'শুধু আনম্যাপড' : 'Missing / Unmapped Only'}</option>
              <option value="linked">{language === 'bn' ? 'শুধু সংযুক্ত' : 'Linked Only'}</option>
            </select>
          </div>
        </div>
      </div>

      {/* Rows List */}
      {isLoadingLinks ? (
        <div className="p-10 text-center text-xs text-[var(--text-secondary)]">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[var(--brand-primary)]" />
          <span>{language === 'bn' ? 'কোর্স লিংক লোড হচ্ছে...' : 'Loading course chapter links...'}</span>
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="p-10 text-center rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)] text-xs text-[var(--text-secondary)] card-ambient-glow">
          {language === 'bn' ? 'কোনো অধ্যায় পাওয়া যায়নি।' : 'No matching course chapters found.'}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredRows.map((row) => {
            const rowKey = `${row.courseId}::${row.courseSubjectId}::${row.courseChapterId}`;
            const isEditing = editingRowKey === rowKey;
            const isLinked = row.status === 'linked';

            return (
              <div
                key={rowKey}
                className="p-4 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] space-y-3 card-ambient-glow"
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                      <span className="font-semibold text-[var(--text-primary)]">{row.courseTitle}</span>
                      <span>›</span>
                      <span>{row.courseSubjectTitle}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)]">
                        {row.courseChapterTitle}
                      </h4>
                      {isLinked ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>
                            {row.globalSubjectName} › {row.globalChapterName} ({row.centralMcqCount} MCQs)
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                          <AlertTriangle className="w-3 h-3" />
                          <span>{language === 'bn' ? 'লিংক পাওয়া যায়নি (Unmapped)' : 'Unmapped / Missing Link'}</span>
                        </span>
                      )}
                    </div>
                    {!isLinked && row.reason && (
                      <p className="text-[11px] text-[var(--text-secondary)]">{row.reason}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleOpenRepairRow(row)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>{isLinked ? (language === 'bn' ? 'ম্যাপ পরিবর্তন' : 'Remap') : (language === 'bn' ? 'ম্যাপ / মেরামত' : 'Map / Repair')}</span>
                    </button>

                    {!isLinked && (
                      <button
                        type="button"
                        disabled={isSavingLink}
                        onClick={() => handleCreateGlobalChapterAndLink(row)}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        <span>{language === 'bn' ? 'Global তৈরি ও লিংক' : 'Create Global & Link'}</span>
                      </button>
                    )}

                    {isLinked && row.matchSource === 'existing_link' && row.linkId && (
                      <button
                        type="button"
                        disabled={isSavingLink}
                        onClick={() => handleUnlink(row)}
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        title="Remove manual link"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline Map / Repair Form */}
                {isEditing && (
                  <div className="p-3.5 rounded-xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)] grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                    <div className="md:col-span-4 space-y-1">
                      <label className="block text-[11px] font-bold text-[var(--text-heading)]">
                        {language === 'bn' ? 'Global Subject নির্বাচন' : 'Global Subject'}
                      </label>
                      <select
                        value={selectedGlobalSubId}
                        onChange={(e) => {
                          const subId = e.target.value;
                          setSelectedGlobalSubId(subId);
                          const firstChap = chapters.find((c) => c.subjectId === subId);
                          setSelectedGlobalChapId(firstChap?.id || '');
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                      >
                        <option value="">{language === 'bn' ? 'বিষয় নির্বাচন করুন' : 'Select Subject'}</option>
                        {subjects.map((sub) => (
                          <option key={sub.id} value={sub.id}>
                            {sub.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-5 space-y-1">
                      <label className="block text-[11px] font-bold text-[var(--text-heading)]">
                        {language === 'bn' ? 'Global Chapter নির্বাচন' : 'Global Chapter'}
                      </label>
                      <select
                        value={selectedGlobalChapId}
                        onChange={(e) => setSelectedGlobalChapId(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                      >
                        <option value="">{language === 'bn' ? 'অধ্যায় নির্বাচন করুন' : 'Select Chapter'}</option>
                        {chaptersForSelectedGlobalSubject.map((chap) => (
                          <option key={chap.id} value={chap.id}>
                            {chap.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-3 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isSavingLink || !selectedGlobalSubId || !selectedGlobalChapId}
                        onClick={() => handleSaveManualLink(row)}
                        className="flex-1 min-h-[40px] px-3 py-2 rounded-lg btn-nexora-primary text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {isSavingLink ? '...' : language === 'bn' ? 'লিংক সেভ' : 'Save Link'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingRowKey(null)}
                        className="min-h-[40px] px-3 py-2 rounded-lg border border-[var(--border-color)] bg-[var(--surface-primary)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                      >
                        {language === 'bn' ? 'বাতিল' : 'Cancel'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
