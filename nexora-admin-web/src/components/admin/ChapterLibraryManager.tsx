import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Edit2,
  FileJson,
  FolderTree,
  Layers,
  Library,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  AlertTriangle,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  ChapterLibraryCategory,
  ChapterLibrarySubject,
  ChapterLibraryChapter,
} from '../../types';
import {
  ExistingChapterLibraryData,
  ParsedChapterLibraryResult,
  exportChapterLibraryToJson,
  generateSampleChapterLibraryJson,
  parseAndValidateChapterLibraryJson,
} from '../../lib/chapterLibraryParser';
import {
  deleteLibraryCategory,
  deleteLibraryChapter,
  deleteLibrarySubject,
  importChapterLibraryEntries,
  subscribeChapterLibrary,
  upsertLibraryCategory,
  upsertLibraryChapter,
  upsertLibrarySubject,
} from '../../lib/chapterLibraryService';

function downloadTextAsFile(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type DeleteTarget =
  | { kind: 'category'; item: ChapterLibraryCategory; subjectCount: number; chapterCount: number }
  | { kind: 'subject'; item: ChapterLibrarySubject; chapterCount: number }
  | { kind: 'chapter'; item: ChapterLibraryChapter };

export const ChapterLibraryManager: React.FC = () => {
  const { currentUser, showToast } = useApp();
  const { language } = useLanguage();
  const isBn = language === 'bn';

  const [library, setLibrary] = useState<ExistingChapterLibraryData>({
    categories: [],
    subjects: [],
    chapters: [],
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterCategoryId, setFilterCategoryId] = useState<string>('all');
  const [filterSubjectId, setFilterSubjectId] = useState<string>('all');
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});
  const [expandedSubjects, setExpandedSubjects] = useState<Record<string, boolean>>({});

  const [isImportOpen, setIsImportOpen] = useState<boolean>(false);
  const [rawJsonInput, setRawJsonInput] = useState<string>('');
  const [importPreview, setImportPreview] = useState<ParsedChapterLibraryResult | null>(null);
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [catModal, setCatModal] = useState<{ open: boolean; editing?: ChapterLibraryCategory | null; name: string; order: string }>({
    open: false,
    editing: null,
    name: '',
    order: '1',
  });
  const [subModal, setSubModal] = useState<{ open: boolean; editing?: ChapterLibrarySubject | null; categoryId: string; name: string; order: string }>({
    open: false,
    editing: null,
    categoryId: '',
    name: '',
    order: '1',
  });
  const [chapModal, setChapModal] = useState<{ open: boolean; editing?: ChapterLibraryChapter | null; categoryId: string; subjectId: string; number: string; name: string }>({
    open: false,
    editing: null,
    categoryId: '',
    subjectId: '',
    number: '1',
    name: '',
  });
  const [isSavingItem, setIsSavingItem] = useState<boolean>(false);

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  useEffect(() => {
    const unsub = subscribeChapterLibrary(
      (data) => {
        setLibrary(data);
        setIsLoading(false);
      },
      (err) => {
        setIsLoading(false);
        showToast(err?.message || 'Failed to load Chapter Library', 'error');
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (isImportOpen && rawJsonInput.trim()) {
      setImportPreview(
        parseAndValidateChapterLibraryJson(
          rawJsonInput,
          library,
          currentUser?.email || 'Admin'
        )
      );
    }
  }, [library, isImportOpen, rawJsonInput, currentUser?.email]);

  const subjectsForFilterCategory = useMemo(() => {
    if (filterCategoryId === 'all') return library.subjects;
    return library.subjects.filter((s) => s.categoryId === filterCategoryId);
  }, [library.subjects, filterCategoryId]);

  const filteredTree = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return library.categories
      .filter((cat) => filterCategoryId === 'all' || cat.id === filterCategoryId)
      .map((cat) => {
        const catMatch = q ? cat.name.toLowerCase().includes(q) : true;
        const subjects = library.subjects
          .filter((s) => s.categoryId === cat.id)
          .filter((s) => filterSubjectId === 'all' || s.id === filterSubjectId)
          .map((sub) => {
            const subMatch = q ? sub.name.toLowerCase().includes(q) : true;
            const chapters = library.chapters
              .filter((ch) => ch.categoryId === cat.id && ch.subjectId === sub.id)
              .filter((ch) => {
                if (!q || catMatch || subMatch) return true;
                return (
                  ch.name.toLowerCase().includes(q) ||
                  String(ch.number).includes(q)
                );
              });
            if (q && !catMatch && !subMatch && chapters.length === 0) return null;
            return { subject: sub, chapters };
          })
          .filter(Boolean) as Array<{ subject: ChapterLibrarySubject; chapters: ChapterLibraryChapter[] }>;

        if (q && !catMatch && subjects.length === 0) return null;
        return { category: cat, subjects };
      })
      .filter(Boolean) as Array<{
      category: ChapterLibraryCategory;
      subjects: Array<{ subject: ChapterLibrarySubject; chapters: ChapterLibraryChapter[] }>;
    }>;
  }, [library, searchQuery, filterCategoryId, filterSubjectId]);

  const handleJsonFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRawJsonInput(text);
      setIsImportOpen(true);
      setImportPreview(
        parseAndValidateChapterLibraryJson(text, library, currentUser?.email || 'Admin')
      );
    } catch (err: any) {
      showToast(err?.message || 'Unable to read JSON file', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview || !importPreview.isValid) return;
    const totalNew =
      importPreview.counts.newCategories +
      importPreview.counts.newSubjects +
      importPreview.counts.newChapters;
    if (totalNew === 0) {
      showToast(
        isBn ? 'ইমপোর্ট করার মতো কোনো নতুন এন্ট্রি নেই (সবগুলো আগে থেকেই আছে)।' : 'No new entries to import (all entries already exist).',
        'info'
      );
      return;
    }

    setIsImporting(true);
    try {
      const res = await importChapterLibraryEntries(
        importPreview,
        currentUser?.email || 'Admin'
      );
      showToast(
        isBn
          ? `সফলভাবে যুক্ত হয়েছে: ${res.createdCategories} ক্যাটাগরি, ${res.createdSubjects} বিষয়, ${res.createdChapters} অধ্যায়`
          : `Merged: ${res.createdCategories} categories, ${res.createdSubjects} subjects, ${res.createdChapters} chapters`,
        'success'
      );
      setRawJsonInput('');
      setImportPreview(null);
      setIsImportOpen(false);
    } catch (err: any) {
      showToast(err?.message || 'Import failed', 'error');
    } finally {
      setIsImporting(false);
    }
  };

  const handleExportLibrary = () => {
    const exported = exportChapterLibraryToJson(library);
    downloadTextAsFile(`nexora-chapter-library-${new Date().toISOString().slice(0, 10)}.json`, exported);
    showToast(
      isBn ? 'চ্যাপ্টার লাইব্রেরি JSON ডাউনলোড হয়েছে' : 'Chapter Library JSON exported',
      'success'
    );
  };

  const handleDownloadSample = () => {
    downloadTextAsFile('nexora-chapter-library-sample.json', generateSampleChapterLibraryJson());
  };

  const handleLoadSampleIntoEditor = () => {
    const sample = generateSampleChapterLibraryJson();
    setRawJsonInput(sample);
    setImportPreview(parseAndValidateChapterLibraryJson(sample, library, currentUser?.email || 'Admin'));
  };

  const handleCopySample = async () => {
    try {
      await navigator.clipboard.writeText(generateSampleChapterLibraryJson());
      showToast(isBn ? 'স্যাম্পল JSON কপি হয়েছে' : 'Sample JSON copied', 'success');
    } catch {
      showToast(isBn ? 'কপি করা সম্ভব হয়নি' : 'Copy failed', 'error');
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catModal.name.trim()) return;
    setIsSavingItem(true);
    try {
      await upsertLibraryCategory({
        id: catModal.editing?.id,
        name: catModal.name,
        order: Number(catModal.order) || 1,
        createdAt: catModal.editing?.createdAt,
        createdBy: currentUser?.email || 'Admin',
      });
      showToast(isBn ? 'ক্যাটাগরি সংরক্ষণ হয়েছে' : 'Category saved', 'success');
      setCatModal({ open: false, editing: null, name: '', order: '1' });
    } catch (err: any) {
      showToast(err?.message || 'Failed to save category', 'error');
    } finally {
      setIsSavingItem(false);
    }
  };

  const handleSaveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subModal.categoryId || !subModal.name.trim()) return;
    setIsSavingItem(true);
    try {
      await upsertLibrarySubject({
        id: subModal.editing?.id,
        categoryId: subModal.categoryId,
        name: subModal.name,
        order: Number(subModal.order) || 1,
        createdAt: subModal.editing?.createdAt,
        createdBy: currentUser?.email || 'Admin',
      });
      showToast(isBn ? 'বিষয় সংরক্ষণ হয়েছে' : 'Subject saved', 'success');
      setSubModal({ open: false, editing: null, categoryId: '', name: '', order: '1' });
    } catch (err: any) {
      showToast(err?.message || 'Failed to save subject', 'error');
    } finally {
      setIsSavingItem(false);
    }
  };

  const handleSaveChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chapModal.categoryId || !chapModal.subjectId || !chapModal.name.trim()) return;
    setIsSavingItem(true);
    try {
      await upsertLibraryChapter({
        id: chapModal.editing?.id,
        categoryId: chapModal.categoryId,
        subjectId: chapModal.subjectId,
        number: Number(chapModal.number) || 1,
        name: chapModal.name,
        createdAt: chapModal.editing?.createdAt,
        createdBy: currentUser?.email || 'Admin',
      });
      showToast(isBn ? 'অধ্যায় সংরক্ষণ হয়েছে' : 'Chapter saved', 'success');
      setChapModal({ open: false, editing: null, categoryId: '', subjectId: '', number: '1', name: '' });
    } catch (err: any) {
      showToast(err?.message || 'Failed to save chapter', 'error');
    } finally {
      setIsSavingItem(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      if (deleteTarget.kind === 'category') {
        await deleteLibraryCategory(deleteTarget.item.id, library.subjects, library.chapters);
      } else if (deleteTarget.kind === 'subject') {
        await deleteLibrarySubject(deleteTarget.item.id, library.chapters);
      } else {
        await deleteLibraryChapter(deleteTarget.item.id);
      }
      showToast(isBn ? 'সফলভাবে মুছে ফেলা হয়েছে' : 'Deleted successfully', 'success');
      setDeleteTarget(null);
    } catch (err: any) {
      showToast(err?.message || 'Delete failed', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="p-5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <Library className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-[var(--text-heading)]">
                {isBn ? 'চ্যাপ্টার নেম লাইব্রেরি (Chapter Name Library)' : 'Chapter Name Library'}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {isBn
                  ? 'ক্যাটাগরি/ক্লাস, বিষয় ও অধ্যায়ের স্থায়ী টেমপ্লেট সংরক্ষণ ও বাল্ক JSON ইমপোর্ট করুন।'
                  : 'Manage reusable Category, Subject, and numbered Chapter templates with bulk JSON import.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-2 text-xs text-[var(--text-secondary)] tabular-nums">
            <span>
              <strong className="text-[var(--text-heading)]">{library.categories.length}</strong>{' '}
              {isBn ? 'ক্যাটাগরি' : 'Categories'}
            </span>
            <span>•</span>
            <span>
              <strong className="text-[var(--text-heading)]">{library.subjects.length}</strong>{' '}
              {isBn ? 'বিষয়' : 'Subjects'}
            </span>
            <span>•</span>
            <span>
              <strong className="text-[var(--text-heading)]">{library.chapters.length}</strong>{' '}
              {isBn ? 'অধ্যায়' : 'Chapters'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={handleJsonFileUpload}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-input)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
            {isBn ? 'JSON ফাইল' : 'Upload JSON'}
          </button>

          <button
            type="button"
            onClick={() => setIsImportOpen((prev) => !prev)}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-input)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <FileJson className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
            {isBn ? 'বাল্ক JSON ইমপোর্ট' : 'Bulk JSON Import'}
          </button>

          <button
            type="button"
            onClick={handleExportLibrary}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-input)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
            {isBn ? 'এক্সপোর্ট' : 'Export JSON'}
          </button>

          <button
            type="button"
            onClick={() =>
              setCatModal({
                open: true,
                editing: null,
                name: '',
                order: String(library.categories.length + 1),
              })
            }
            className="min-h-[40px] px-3.5 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {isBn ? 'নতুন ক্যাটাগরি' : 'Add Category'}
          </button>
        </div>
      </div>

      {isImportOpen && (
        <div className="p-5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
                <FileJson className="w-4 h-4 text-[var(--brand-primary)]" />
                {isBn ? 'JSON বাল্ক ইমপোর্ট ও প্রিভিউ (Safe Additive Merge)' : 'Bulk JSON Import & Validation Preview'}
              </h4>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {isBn
                  ? 'বিদ্যমান কোনো অধ্যায় বা ক্যাটাগরি মুছে ফেলা হবে না। শুধু নতুন এন্ট্রিগুলো নিরাপদে যুক্ত হবে।'
                  : 'Existing records are preserved. Only validated non-duplicate entries are added.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleLoadSampleIntoEditor}
                className="px-3 py-1.5 rounded-lg bg-[var(--surface-secondary)] hover:bg-[var(--surface-input)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] whitespace-nowrap cursor-pointer"
              >
                {isBn ? 'স্যাম্পল লোড করুন' : 'Load Sample'}
              </button>
              <button
                type="button"
                onClick={handleCopySample}
                className="px-3 py-1.5 rounded-lg bg-[var(--surface-secondary)] hover:bg-[var(--surface-input)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                {isBn ? 'স্যাম্পল কপি' : 'Copy Sample'}
              </button>
              <button
                type="button"
                onClick={handleDownloadSample}
                className="px-3 py-1.5 rounded-lg bg-[var(--surface-secondary)] hover:bg-[var(--surface-input)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3 h-3" />
                {isBn ? 'স্যাম্পল ডাউনলোড' : 'Sample JSON'}
              </button>
              <button
                type="button"
                onClick={() => setIsImportOpen(false)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="Close import panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <textarea
            value={rawJsonInput}
            onChange={(e) => setRawJsonInput(e.target.value)}
            rows={8}
            placeholder={`{\n  "categories": [\n    {\n      "name": "HSC Science",\n      "subjects": [\n        {\n          "name": "Physics 1st Paper",\n          "chapters": [\n            { "number": 1, "name": "ভৌত জগৎ ও পরিমাপ" }\n          ]\n        }\n      ]\n    }\n  ]\n}`}
            className="w-full p-3.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
          />

          {importPreview && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
                <div className="p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    {isBn ? 'ক্যাটাগরি' : 'Categories'}
                  </div>
                  <div className="text-sm font-bold text-[var(--text-heading)] mt-1">
                    +{importPreview.counts.newCategories} {isBn ? 'নতুন' : 'new'}{' '}
                    <span className="text-xs font-normal text-[var(--text-muted)]">
                      ({importPreview.counts.duplicateCategories} {isBn ? 'আগেই আছে' : 'existing'})
                    </span>
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    {isBn ? 'বিষয়' : 'Subjects'}
                  </div>
                  <div className="text-sm font-bold text-[var(--text-heading)] mt-1">
                    +{importPreview.counts.newSubjects} {isBn ? 'নতুন' : 'new'}{' '}
                    <span className="text-xs font-normal text-[var(--text-muted)]">
                      ({importPreview.counts.duplicateSubjects} {isBn ? 'আগেই আছে' : 'existing'})
                    </span>
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    {isBn ? 'অধ্যায়' : 'Chapters'}
                  </div>
                  <div className="text-sm font-bold text-[var(--text-heading)] mt-1">
                    +{importPreview.counts.newChapters} {isBn ? 'নতুন' : 'new'}{' '}
                    <span className="text-xs font-normal text-[var(--text-muted)]">
                      ({importPreview.counts.duplicateChapters} {isBn ? 'ডুপ্লিকেট বাদ' : 'duplicates skipped'})
                    </span>
                  </div>
                </div>
              </div>

              {importPreview.errors.length > 0 && (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 space-y-1.5">
                  <div className="text-xs font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    {isBn ? `ভ্যালিডেশন ত্রুটি (${importPreview.errors.length})` : `Validation Errors (${importPreview.errors.length})`}
                  </div>
                  <ul className="space-y-1 max-h-40 overflow-y-auto text-xs text-rose-700 dark:text-rose-300">
                    {importPreview.errors.map((err, i) => (
                      <li key={i} className="font-mono text-[11px]">
                        • [{err.path}] {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {importPreview.duplicates.length > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-1.5">
                  <div className="text-xs font-bold text-amber-700 dark:text-amber-300">
                    {isBn
                      ? `ডুপ্লিকেট / বিদ্যমান এন্ট্রি (${importPreview.duplicates.length} টি নিরাপদে বাদ দেওয়া হয়েছে)`
                      : `Duplicates / Existing Entries (${importPreview.duplicates.length} safely skipped)`}
                  </div>
                  <ul className="space-y-1 max-h-36 overflow-y-auto text-[11px] text-[var(--text-secondary)]">
                    {importPreview.duplicates.slice(0, 20).map((dup, i) => (
                      <li key={i}>
                        • <strong>{dup.label}</strong> — {dup.reason}
                      </li>
                    ))}
                    {importPreview.duplicates.length > 20 && (
                      <li className="text-[var(--text-muted)]">
                        ...and {importPreview.duplicates.length - 20} more
                      </li>
                    )}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setRawJsonInput('');
                    setImportPreview(null);
                  }}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                >
                  {isBn ? 'রিসেট' : 'Clear'}
                </button>
                <button
                  type="button"
                  disabled={
                    isImporting ||
                    !importPreview.isValid ||
                    importPreview.counts.newCategories +
                      importPreview.counts.newSubjects +
                      importPreview.counts.newChapters ===
                      0
                  }
                  onClick={handleConfirmImport}
                  className="min-h-[40px] px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  {isImporting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      {isBn ? 'ইমপোর্ট হচ্ছে...' : 'Importing...'}
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {isBn ? 'সেফ মার্জ কনফার্ম করুন' : 'Confirm Safe Merge'}
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 p-4 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
        <div className="md:col-span-5 relative">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isBn ? 'ক্যাটাগরি, বিষয় বা অধ্যায়ের নাম খুঁজুন...' : 'Search category, subject, or chapter...'}
            className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
          />
        </div>

        <div className="md:col-span-3">
          <select
            value={filterCategoryId}
            onChange={(e) => {
              setFilterCategoryId(e.target.value);
              setFilterSubjectId('all');
            }}
            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
          >
            <option value="all">{isBn ? 'সকল ক্যাটাগরি / ক্লাস' : 'All Categories / Classes'}</option>
            {library.categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-4">
          <select
            value={filterSubjectId}
            onChange={(e) => setFilterSubjectId(e.target.value)}
            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
          >
            <option value="all">{isBn ? 'সকল বিষয়' : 'All Subjects'}</option>
            {subjectsForFilterCategory.map((sub) => (
              <option key={sub.id} value={sub.id}>
                {sub.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {isLoading ? (
        <div className="p-10 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--brand-primary)]" />
          <span>{isBn ? 'চ্যাপ্টার লাইব্রেরি লোড হচ্ছে...' : 'Loading Chapter Library...'}</span>
        </div>
      ) : filteredTree.length === 0 ? (
        <div className="p-10 rounded-2xl bg-[var(--surface-primary)] border border-dashed border-[var(--border-color)] text-center space-y-3">
          <FolderTree className="w-8 h-8 text-[var(--text-muted)] mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-bold text-[var(--text-heading)]">
              {isBn ? 'চ্যাপ্টার লাইব্রেরিতে এখনো কোনো এন্ট্রি নেই' : 'No Chapter Library Entries Found'}
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
              {isBn
                ? 'JSON ফাইল ইমপোর্ট করুন অথবা হাতে ক্যাটাগরি ও অধ্যায় যোগ করুন।'
                : 'Import a JSON template or add categories, subjects, and chapters manually.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setIsImportOpen(true);
                handleLoadSampleIntoEditor();
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
            >
              {isBn ? 'স্যাম্পল JSON দিয়ে শুরু করুন' : 'Start with Sample JSON'}
            </button>
            <button
              type="button"
              onClick={() => setCatModal({ open: true, editing: null, name: '', order: '1' })}
              className="min-h-[40px] px-3.5 py-2 rounded-xl btn-nexora-primary text-xs font-semibold cursor-pointer"
            >
              {isBn ? '+ ক্যাটাগরি যোগ করুন' : '+ Add Category'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTree.map(({ category, subjects }) => {
            const isCatOpen = expandedCategories[category.id] ?? true;
            const totalCatChapters = subjects.reduce((sum, s) => sum + s.chapters.length, 0);

            return (
              <div
                key={category.id}
                className="rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] overflow-hidden"
              >
                <div
                  onClick={() =>
                    setExpandedCategories((prev) => ({ ...prev, [category.id]: !isCatOpen }))
                  }
                  className="p-3.5 sm:p-4 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--surface-secondary)]/50 transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isCatOpen ? (
                      <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    )}
                    <Layers className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                    <div className="min-w-0">
                      <h5 className="text-sm font-bold text-[var(--text-heading)] truncate">
                        {category.name}
                      </h5>
                      <p className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {subjects.length} {isBn ? 'বিষয়' : 'subjects'} • {totalCatChapters}{' '}
                        {isBn ? 'অধ্যায়' : 'chapters'}
                      </p>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-1.5 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSubModal({
                          open: true,
                          editing: null,
                          categoryId: category.id,
                          name: '',
                          order: String(subjects.length + 1),
                        })
                      }
                      className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {isBn ? 'বিষয়' : 'Subject'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCatModal({
                          open: true,
                          editing: category,
                          name: category.name,
                          order: String(category.order ?? 1),
                        })
                      }
                      className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                      aria-label="Edit category"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({
                          kind: 'category',
                          item: category,
                          subjectCount: library.subjects.filter((s) => s.categoryId === category.id).length,
                          chapterCount: library.chapters.filter((ch) => ch.categoryId === category.id).length,
                        })
                      }
                      className="p-2 rounded-lg text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                      aria-label="Delete category"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {isCatOpen && (
                  <div className="p-3.5 pt-0 space-y-2.5 border-t border-[var(--border-color)] bg-[var(--surface-secondary)]/30">
                    {subjects.length === 0 ? (
                      <div className="p-4 text-center text-xs text-[var(--text-muted)]">
                        {isBn ? 'এই ক্যাটাগরিতে কোনো বিষয় নেই।' : 'No subjects in this category.'}
                      </div>
                    ) : (
                      subjects.map(({ subject, chapters }) => {
                        const isSubOpen = expandedSubjects[subject.id] ?? true;

                        return (
                          <div
                            key={subject.id}
                            className="mt-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] overflow-hidden"
                          >
                            <div
                              onClick={() =>
                                setExpandedSubjects((prev) => ({
                                  ...prev,
                                  [subject.id]: !isSubOpen,
                                }))
                              }
                              className="p-3 flex items-center justify-between gap-3 cursor-pointer hover:bg-[var(--surface-secondary)]/50 transition-colors"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                {isSubOpen ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                )}
                                <BookOpen className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
                                <span className="text-xs font-bold text-[var(--text-heading)] truncate">
                                  {subject.name}
                                </span>
                                <span className="text-[11px] text-[var(--text-secondary)] tabular-nums shrink-0">
                                  ({chapters.length})
                                </span>
                              </div>

                              <div
                                className="flex items-center gap-1 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    const maxNum = chapters.reduce(
                                      (max, ch) => Math.max(max, ch.number),
                                      0
                                    );
                                    setChapModal({
                                      open: true,
                                      editing: null,
                                      categoryId: category.id,
                                      subjectId: subject.id,
                                      number: String(maxNum + 1),
                                      name: '',
                                    });
                                  }}
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] hover:bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  {isBn ? 'অধ্যায়' : 'Chapter'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSubModal({
                                      open: true,
                                      editing: subject,
                                      categoryId: category.id,
                                      name: subject.name,
                                      order: String(subject.order ?? 1),
                                    })
                                  }
                                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--brand-primary)] cursor-pointer"
                                  aria-label="Edit subject"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDeleteTarget({
                                      kind: 'subject',
                                      item: subject,
                                      chapterCount: library.chapters.filter((ch) => ch.subjectId === subject.id).length,
                                    })
                                  }
                                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                                  aria-label="Delete subject"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {isSubOpen && (
                              <div className="p-2.5 border-t border-[var(--border-color)] space-y-1.5">
                                {chapters.length === 0 ? (
                                  <p className="text-center py-2 text-[11px] text-[var(--text-muted)]">
                                    {isBn ? 'কোনো অধ্যায় যোগ করা হয়নি।' : 'No chapters yet.'}
                                  </p>
                                ) : (
                                  chapters.map((chap) => (
                                    <div
                                      key={chap.id}
                                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--surface-secondary)]/60 border border-[var(--border-color)]"
                                    >
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        <span className="text-[11px] font-bold text-[var(--brand-primary)] tabular-nums shrink-0">
                                          {isBn ? `অধ্যায় ${chap.number}` : `Ch ${chap.number}`}
                                        </span>
                                        <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                                          {chap.name}
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setChapModal({
                                              open: true,
                                              editing: chap,
                                              categoryId: category.id,
                                              subjectId: subject.id,
                                              number: String(chap.number),
                                              name: chap.name,
                                            })
                                          }
                                          className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--brand-primary)] cursor-pointer"
                                          aria-label="Edit chapter"
                                        >
                                          <Edit2 className="w-3 h-3" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setDeleteTarget({
                                              kind: 'chapter',
                                              item: chap,
                                            })
                                          }
                                          className="p-1.5 rounded text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                                          aria-label="Delete chapter"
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

      {catModal.open && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCategory}
            className="w-full max-w-md p-5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-[var(--text-heading)]">
                {catModal.editing
                  ? isBn
                    ? 'ক্যাটাগরি সম্পাদনা'
                    : 'Edit Category'
                  : isBn
                  ? 'নতুন ক্যাটাগরি যোগ করুন'
                  : 'Add Category'}
              </h4>
              <button
                type="button"
                onClick={() => setCatModal({ open: false, editing: null, name: '', order: '1' })}
                className="p-1 text-[var(--text-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  {isBn ? 'ক্যাটাগরি / ক্লাসের নাম' : 'Category / Class Name'}
                </label>
                <input
                  type="text"
                  required
                  value={catModal.name}
                  onChange={(e) => setCatModal((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g. HSC Science"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  {isBn ? 'ক্রম (Order)' : 'Display Order'}
                </label>
                <input
                  type="number"
                  min={1}
                  value={catModal.order}
                  onChange={(e) => setCatModal((prev) => ({ ...prev, order: e.target.value }))}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] tabular-nums"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCatModal({ open: false, editing: null, name: '', order: '1' })}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSavingItem}
                className="min-h-[40px] px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSavingItem ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                {isBn ? 'সংরক্ষণ করুন' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {subModal.open && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSubject}
            className="w-full max-w-md p-5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-[var(--text-heading)]">
                {subModal.editing
                  ? isBn
                    ? 'বিষয় সম্পাদনা'
                    : 'Edit Subject'
                  : isBn
                  ? 'নতুন বিষয় যোগ করুন'
                  : 'Add Subject'}
              </h4>
              <button
                type="button"
                onClick={() => setSubModal({ open: false, editing: null, categoryId: '', name: '', order: '1' })}
                className="p-1 text-[var(--text-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  {isBn ? 'বিষয়ের নাম' : 'Subject Name'}
                </label>
                <input
                  type="text"
                  required
                  value={subModal.name}
                  onChange={(e) => setSubModal((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g. Physics 1st Paper"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  {isBn ? 'ক্রম (Order)' : 'Display Order'}
                </label>
                <input
                  type="number"
                  min={1}
                  value={subModal.order}
                  onChange={(e) => setSubModal((prev) => ({ ...prev, order: e.target.value }))}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] tabular-nums"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSubModal({ open: false, editing: null, categoryId: '', name: '', order: '1' })}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSavingItem}
                className="min-h-[40px] px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSavingItem ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                {isBn ? 'সংরক্ষণ করুন' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {chapModal.open && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveChapter}
            className="w-full max-w-md p-5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-[var(--text-heading)]">
                {chapModal.editing
                  ? isBn
                    ? 'অধ্যায় সম্পাদনা'
                    : 'Edit Chapter'
                  : isBn
                  ? 'নতুন অধ্যায় যোগ করুন'
                  : 'Add Chapter'}
              </h4>
              <button
                type="button"
                onClick={() =>
                  setChapModal({ open: false, editing: null, categoryId: '', subjectId: '', number: '1', name: '' })
                }
                className="p-1 text-[var(--text-muted)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  {isBn ? 'অধ্যায় নম্বর' : 'Chapter Number'}
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={10000}
                  value={chapModal.number}
                  onChange={(e) => setChapModal((prev) => ({ ...prev, number: e.target.value }))}
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-secondary)] mb-1">
                  {isBn ? 'অধ্যায়ের নাম' : 'Chapter Name'}
                </label>
                <input
                  type="text"
                  required
                  value={chapModal.name}
                  onChange={(e) => setChapModal((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g. ভৌত জগৎ ও পরিমাপ"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  setChapModal({ open: false, editing: null, categoryId: '', subjectId: '', number: '1', name: '' })
                }
                className="min-h-[40px] px-4 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSavingItem}
                className="min-h-[40px] px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSavingItem ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                {isBn ? 'সংরক্ষণ করুন' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md p-5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h4 className="text-sm font-bold text-[var(--text-heading)]">
                  {isBn ? 'মুছে ফেলার নিশ্চয়তা দিন' : 'Confirm Deletion'}
                </h4>
                <p className="text-xs text-[var(--text-secondary)]">
                  {deleteTarget.kind === 'category' &&
                    (isBn
                      ? `"${deleteTarget.item.name}" ক্যাটাগরি মুছলে এর অধীনে থাকা ${deleteTarget.subjectCount} টি বিষয় এবং ${deleteTarget.chapterCount} টি অধ্যায়ও লাইব্রেরি থেকে মুছে যাবে। (কোর্সের বিদ্যমান ডাটা অক্ষত থাকবে)`
                      : `Deleting category "${deleteTarget.item.name}" will also delete ${deleteTarget.subjectCount} subjects and ${deleteTarget.chapterCount} chapters from the library. Existing course records remain intact.`)}
                  {deleteTarget.kind === 'subject' &&
                    (isBn
                      ? `"${deleteTarget.item.name}" বিষয় মুছলে এর ${deleteTarget.chapterCount} টি অধ্যায়ও লাইব্রেরি থেকে মুছে যাবে।`
                      : `Deleting subject "${deleteTarget.item.name}" will also remove ${deleteTarget.chapterCount} chapters from the library.`)}
                  {deleteTarget.kind === 'chapter' &&
                    (isBn
                      ? `অধ্যায় ${deleteTarget.item.number} ("${deleteTarget.item.name}") লাইব্রেরি থেকে মুছে ফেলতে চান?`
                      : `Delete Chapter ${deleteTarget.item.number} ("${deleteTarget.item.name}") from the library?`)}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                {isBn ? 'মুছে ফেলুন' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
