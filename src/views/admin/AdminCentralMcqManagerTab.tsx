import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  CentralMcqQuestion,
  McqSubject,
  McqChapter,
  McqImportHistory,
  McqImportPreviewResult,
} from '../../types';
import {
  getAllCentralMcqQuestions,
  getCentralMcqSubjects,
  getCentralMcqChapters,
  getMcqImportHistories,
  importCentralMcqBatch,
  previewCentralMcqJsonImport,
  updateCentralMcqQuestion,
  deleteCentralMcqQuestion,
  bulkDeleteCentralMcqQuestions,
} from '../../lib/centralMcqService';
import { recalculateChapterTargetsApi } from '../../lib/aiMcqJobService';
import { AdminPdfPromptGenerator } from '../../components/admin/AdminPdfPromptGenerator';
import { AdminCourseMcqLinksPanel } from '../../components/admin/AdminCourseMcqLinksPanel';
import {
  Database,
  Upload,
  Download,
  Search,
  Filter,
  Trash2,
  Edit,
  CheckCircle2,
  AlertCircle,
  FileText,
  Layers,
  BookOpen,
  Check,
  X,
  RefreshCw,
  Eye,
  ListOrdered,
  Calendar,
  Award,
  Sparkles,
} from 'lucide-react';

export const AdminCentralMcqManagerTab: React.FC = () => {
  const { language } = useLanguage();
  const { showToast, currentUser } = useApp();

  const [questions, setQuestions] = useState<CentralMcqQuestion[]>([]);
  const [subjects, setSubjects] = useState<McqSubject[]>([]);
  const [chapters, setChapters] = useState<McqChapter[]>([]);
  const [historyList, setHistoryList] = useState<McqImportHistory[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [activeSubTab, setActiveSubTab] = useState<'library' | 'ai-prompt' | 'manual-import' | 'links' | 'history'>('library');

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('all');
  const [selectedChapterId, setSelectedChapterId] = useState<string>('all');
  const [selectedBoard, setSelectedBoard] = useState<string>('all');
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const [selectedImportance, setSelectedImportance] = useState<string>('all');

  // Pagination
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 15;

  // Selection for bulk actions
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<Set<string>>(new Set());

  // JSON Import Preview & Standalone Manual Import State
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [importFileName, setImportFileName] = useState<string>('');
  const [rawJsonData, setRawJsonData] = useState<any>(null);
  const [rawJsonPasteInput, setRawJsonPasteInput] = useState<string>('');
  const [previewResult, setPreviewResult] = useState<McqImportPreviewResult | null>(null);
  const [isAnalyzingPreview, setIsAnalyzingPreview] = useState<boolean>(false);
  const [isImporting, setIsImporting] = useState<boolean>(false);

  // Edit MCQ Modal
  const [editingQuestion, setEditingQuestion] = useState<CentralMcqQuestion | null>(null);
  const [editForm, setEditForm] = useState<{
    question: string;
    options: string[];
    correctAnswer: number;
    explanation: string;
    board: string;
    year: string;
    importance: string;
  }>({
    question: '',
    options: ['', '', '', ''],
    correctAnswer: 0,
    explanation: '',
    board: '',
    year: '',
    importance: '',
  });

  // Load data on mount
  const loadData = async () => {
    setIsLoading(true);
    try {
      const [qs, subs, chaps, hists] = await Promise.all([
        getAllCentralMcqQuestions(),
        getCentralMcqSubjects(),
        getCentralMcqChapters(),
        getMcqImportHistories(),
      ]);
      setQuestions(qs);
      setSubjects(subs);
      setChapters(chaps);
      setHistoryList(hists);
    } catch (err) {
      console.error('[AdminCentralMcq] Load error:', err);
      showToast(language === 'bn' ? 'ডাটা লোড করতে সমস্যা হয়েছে।' : 'Error loading data.', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Filtered chapters based on selected subject
  const filteredChapters = useMemo(() => {
    if (selectedSubjectId === 'all') return chapters;
    return chapters.filter((c) => c.subjectId === selectedSubjectId);
  }, [chapters, selectedSubjectId]);

  // Unique boards and years for filter dropdowns
  const availableBoards = useMemo(() => {
    const set = new Set<string>();
    questions.forEach((q) => {
      if (q.board) set.add(q.board);
    });
    return Array.from(set);
  }, [questions]);

  const availableYears = useMemo(() => {
    const set = new Set<string>();
    questions.forEach((q) => {
      if (q.year) set.add(q.year);
    });
    return Array.from(set);
  }, [questions]);

  // Filtered questions
  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      if (selectedSubjectId !== 'all' && q.globalSubjectId !== selectedSubjectId) return false;
      if (selectedChapterId !== 'all' && q.globalChapterId !== selectedChapterId) return false;
      if (selectedBoard !== 'all' && q.board !== selectedBoard) return false;
      if (selectedYear !== 'all' && q.year !== selectedYear) return false;
      if (selectedImportance !== 'all' && q.importance !== selectedImportance) return false;
      if (searchQuery.trim()) {
        const queryStr = searchQuery.toLowerCase();
        const matchQ = q.question.toLowerCase().includes(queryStr);
        const matchExp = q.explanation.toLowerCase().includes(queryStr);
        if (!matchQ && !matchExp) return false;
      }
      return true;
    });
  }, [questions, selectedSubjectId, selectedChapterId, selectedBoard, selectedYear, selectedImportance, searchQuery]);

  // Paginated questions
  const totalPages = Math.ceil(filteredQuestions.length / pageSize) || 1;
  const paginatedQuestions = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredQuestions.slice(start, start + pageSize);
  }, [filteredQuestions, currentPage]);

  // Subject and Chapter name resolvers
  const getSubjectName = (subId: string) => {
    const s = subjects.find((sub) => sub.id === subId);
    return s?.name || subId;
  };

  const getChapterName = (chapId: string) => {
    const c = chapters.find((chap) => chap.id === chapId);
    return c?.name || chapId;
  };

  const analyzeParsedJsonForImport = async (
    parsed: any,
    filename: string,
    openModalWhenDone: boolean
  ) => {
    setRawJsonData(parsed);
    setImportFileName(filename);
    setIsAnalyzingPreview(true);
    try {
      const analysis = await previewCentralMcqJsonImport(parsed);
      setPreviewResult(analysis);
      if (openModalWhenDone) {
        setIsImportModalOpen(true);
      }
    } catch (err) {
      console.error('JSON preview analysis error:', err);
      showToast(language === 'bn' ? 'JSON বিশ্লেষণ করতে সমস্যা হয়েছে।' : 'Failed to validate JSON preview.', 'error');
    } finally {
      setIsAnalyzingPreview(false);
    }
  };

  // Handle JSON file upload & parse preview
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, openModal = true) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.endsWith('.json') && file.type !== 'application/json') {
      showToast(language === 'bn' ? 'দয়া করে একটি বৈধ .json ফাইল আপলোড করুন।' : 'Please upload a valid .json file.', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const parsed = JSON.parse(text);
        setRawJsonPasteInput('');
        void analyzeParsedJsonForImport(parsed, file.name, openModal);
      } catch (err) {
        console.error('JSON Parse error:', err);
        showToast(language === 'bn' ? 'JSON ফাইল পার্স করতে ব্যর্থ হয়েছে।' : 'Failed to parse JSON file.', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleAnalyzePastedJson = async () => {
    if (!rawJsonPasteInput.trim()) {
      showToast(language === 'bn' ? 'অনুগ্রহ করে JSON কোড পেস্ট করুন।' : 'Please paste JSON content first.', 'error');
      return;
    }
    try {
      const parsed = JSON.parse(rawJsonPasteInput);
      await analyzeParsedJsonForImport(parsed, `pasted_mcq_import_${Date.now()}.json`, false);
    } catch {
      showToast(language === 'bn' ? 'JSON সিনট্যাক্স সঠিক নয় (JSON.parse ব্যর্থ)।' : 'Invalid JSON syntax.', 'error');
    }
  };

  // Confirm and execute import
  const handleConfirmImport = async () => {
    if (!rawJsonData) return;
    setIsImporting(true);
    try {
      const res = await importCentralMcqBatch(
        importFileName || 'mcq_import.json',
        rawJsonData,
        currentUser?.uid || 'admin',
        currentUser?.email || 'admin@nexora.edu'
      );

      if (res.success) {
        showToast(
          language === 'bn'
            ? `সফলভাবে ${res.insertedCount}টি প্রশ্ন সেন্ট্রাল ব্যাংকে যুক্ত হয়েছে! (ডুপ্লিকেট: ${res.duplicateCount}, প্রত্যাখ্যাত: ${res.rejectedCount})`
            : `Successfully imported ${res.insertedCount} questions! (Duplicates: ${res.duplicateCount}, Rejected: ${res.rejectedCount})`,
          'success'
        );
        setIsImportModalOpen(false);
        setRawJsonData(null);
        setRawJsonPasteInput('');
        setPreviewResult(null);
        void recalculateChapterTargetsApi(res.affectedChapterIds).catch(() => {});
        loadData();
      } else {
        showToast(
          language === 'bn'
            ? `ইমপোর্ট সম্পন্ন হয়নি। ত্রুটি: ${res.errors[0] || 'অজানা কারণ'}`
            : `Import failed: ${res.errors[0] || 'Unknown error'}`,
          'error'
        );
      }
    } catch (err: any) {
      console.error('Import execution error:', err);
      showToast(err?.message || 'ইমপোর্ট করতে সমস্যা হয়েছে।', 'error');
    } finally {
      setIsImporting(false);
    }
  };

  // Open Edit Modal
  const openEditModal = (q: CentralMcqQuestion) => {
    setEditingQuestion(q);
    setEditForm({
      question: q.question,
      options: [...q.options],
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
      board: q.board || '',
      year: q.year || '',
      importance: q.importance || '',
    });
  };

  // Save Edited MCQ
  const handleSaveEdit = async () => {
    if (!editingQuestion) return;
    if (!editForm.question.trim() || editForm.options.some((o) => !o.trim())) {
      showToast(language === 'bn' ? 'প্রশ্ন এবং সকল অপশন পূরণ করা আবশ্যক।' : 'Question and all options are required.', 'error');
      return;
    }

    const success = await updateCentralMcqQuestion(editingQuestion.id, {
      question: editForm.question.trim(),
      options: editForm.options.map((o) => o.trim()),
      correctAnswer: editForm.correctAnswer,
      explanation: editForm.explanation.trim(),
      board: editForm.board.trim() || undefined,
      year: editForm.year.trim() || undefined,
      importance: editForm.importance.trim() || undefined,
    });

    if (success) {
      showToast(language === 'bn' ? 'প্রশ্ন সফলভাবে আপডেট করা হয়েছে।' : 'Question updated successfully.', 'success');
      const affectedChapId = editingQuestion.globalChapterId;
      setEditingQuestion(null);
      if (affectedChapId) {
        void recalculateChapterTargetsApi([affectedChapId]).catch(() => {});
      }
      loadData();
    } else {
      showToast(language === 'bn' ? 'প্রশ্ন আপডেট করতে সমস্যা হয়েছে।' : 'Error updating question.', 'error');
    }
  };

  // Delete Single MCQ
  const handleDeleteQuestion = async (qId: string) => {
    if (!window.confirm(language === 'bn' ? 'আপনি কি এই প্রশ্নটি মুছে ফেলতে চান?' : 'Are you sure you want to delete this question?')) {
      return;
    }
    const deletedChapId = questions.find((item) => item.id === qId)?.globalChapterId;
    const success = await deleteCentralMcqQuestion(qId);
    if (success) {
      showToast(language === 'bn' ? 'প্রশ্ন মুছে ফেলা হয়েছে।' : 'Question deleted.', 'info');
      setQuestions((prev) => prev.filter((item) => item.id !== qId));
      void recalculateChapterTargetsApi(deletedChapId ? [deletedChapId] : undefined).catch(() => {});
    } else {
      showToast(language === 'bn' ? 'মুছে ফেলতে সমস্যা হয়েছে।' : 'Delete failed.', 'error');
    }
  };

  // Bulk Delete Selected
  const handleBulkDelete = async () => {
    if (selectedQuestionIds.size === 0) return;
    if (
      !window.confirm(
        language === 'bn'
          ? `নির্বাচিত ${selectedQuestionIds.size}টি প্রশ্ন স্থায়ীভাবে মুছে ফেলতে চান?`
          : `Are you sure you want to delete ${selectedQuestionIds.size} selected questions?`
      )
    ) {
      return;
    }

    const idsArray = Array.from(selectedQuestionIds) as string[];
    const affectedChapIds: string[] = Array.from(
      new Set<string>(
        questions
          .filter((item) => selectedQuestionIds.has(item.id) && Boolean(item.globalChapterId))
          .map((item) => String(item.globalChapterId))
      )
    );
    const success = await bulkDeleteCentralMcqQuestions(idsArray);
    if (success) {
      showToast(
        language === 'bn' ? `${idsArray.length}টি প্রশ্ন মুছে ফেলা হয়েছে।` : `${idsArray.length} questions deleted.`,
        'info'
      );
      setSelectedQuestionIds(new Set());
      void recalculateChapterTargetsApi(affectedChapIds.length > 0 ? affectedChapIds : undefined).catch(() => {});
      loadData();
    } else {
      showToast(language === 'bn' ? 'বাল্ক ডিলিট করতে সমস্যা হয়েছে।' : 'Bulk delete failed.', 'error');
    }
  };

  // JSON Export handlers
  const exportToJsonFile = (data: any, filename: string) => {
    const jsonStr = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(language === 'bn' ? 'JSON ফাইল সফলভাবে ডাউনলোড হয়েছে।' : 'JSON exported successfully.', 'success');
  };

  const handleExportAll = () => {
    exportToJsonFile(questions, `nexora_central_mcq_bank_all_${Date.now()}.json`);
  };

  const handleExportSubject = (subjectId: string) => {
    const subName = getSubjectName(subjectId).replace(/\s+/g, '_');
    const items = questions.filter((q) => q.globalSubjectId === subjectId);
    exportToJsonFile(items, `nexora_mcq_${subName}_${Date.now()}.json`);
  };

  const handleExportSelected = () => {
    if (selectedQuestionIds.size === 0) return;
    const items = questions.filter((q) => selectedQuestionIds.has(q.id));
    exportToJsonFile(items, `nexora_mcq_selected_${Date.now()}.json`);
  };

  return (
    <div className="space-y-6">
      {/* Header & Overview Stats Bar */}
      <AnimatedView>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex items-center gap-3.5 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center font-bold">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-secondary)] font-medium">
                {language === 'bn' ? 'মোট প্রশ্ন' : 'Total MCQs'}
              </p>
              <h3 className="text-lg font-bold text-[var(--text-heading)]">{questions.length}</h3>
            </div>
          </div>

          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex items-center gap-3.5 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-purple-500/10 text-purple-500 flex items-center justify-center font-bold">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-secondary)] font-medium">
                {language === 'bn' ? 'মোট বিষয়' : 'Total Subjects'}
              </p>
              <h3 className="text-lg font-bold text-[var(--text-heading)]">{subjects.length}</h3>
            </div>
          </div>

          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex items-center gap-3.5 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center font-bold">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-secondary)] font-medium">
                {language === 'bn' ? 'মোট অধ্যায়' : 'Total Chapters'}
              </p>
              <h3 className="text-lg font-bold text-[var(--text-heading)]">{chapters.length}</h3>
            </div>
          </div>

          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex items-center gap-3.5 shadow-xs">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center font-bold">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-secondary)] font-medium">
                {language === 'bn' ? 'মোট ইমপোর্ট' : 'Total Imports'}
              </p>
              <h3 className="text-lg font-bold text-[var(--text-heading)]">{historyList.length}</h3>
            </div>
          </div>
        </div>
      </AnimatedView>

      {/* Action Toolbar & Sub-tabs */}
      <AnimatedView staggerIndex={1}>
        <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setActiveSubTab('library')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === 'library'
                  ? 'btn-nexora-primary text-white shadow-sm'
                  : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {language === 'bn' ? 'প্রশ্ন লাইব্রেরি' : 'Question Library'}
            </button>
            <button
              id="central-mcq-subtab-import"
              onClick={() => setActiveSubTab('ai-prompt')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === 'ai-prompt'
                  ? 'btn-nexora-primary text-white shadow-sm'
                  : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {language === 'bn' ? 'বিষয়ভিত্তিক AI JSON প্রম্পট' : 'Subject-wise AI JSON Import'}
            </button>
            <button
              id="central-mcq-subtab-manual-import"
              onClick={() => setActiveSubTab('manual-import')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === 'manual-import'
                  ? 'btn-nexora-primary text-white shadow-sm'
                  : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {language === 'bn' ? 'ম্যানুয়াল JSON ইমপোর্ট' : 'Manual JSON Import'}
            </button>
            <button
              id="central-mcq-subtab-links"
              onClick={() => setActiveSubTab('links')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === 'links'
                  ? 'btn-nexora-primary text-white shadow-sm'
                  : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {language === 'bn' ? 'কোর্স অধ্যায় লিংক' : 'Course Chapter Links'}
            </button>
            <button
              onClick={() => setActiveSubTab('history')}
              className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === 'history'
                  ? 'btn-nexora-primary text-white shadow-sm'
                  : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {language === 'bn' ? 'ইমপোর্ট হিস্ট্রি' : 'Import History'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 justify-end shrink-0">
            {/* Quick Upload JSON Button */}
            <label className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-sm active:scale-95 transition-all">
              <Upload className="w-4 h-4" />
              <span>{language === 'bn' ? 'JSON আপলোড ও ইমপোর্ট' : 'Upload & Import JSON'}</span>
              <input type="file" accept=".json,application/json" onChange={(e) => handleFileUpload(e, true)} className="hidden" />
            </label>

            {/* Export Menu */}
            <div className="relative group">
              <button className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-[var(--text-primary)] text-xs font-bold flex items-center gap-2 cursor-pointer shadow-xs">
                <Download className="w-4 h-4" />
                <span>{language === 'bn' ? 'JSON এক্সপোর্ট' : 'Export JSON'}</span>
              </button>
              <div className="absolute right-0 mt-2 w-48 py-2 rounded-2xl glass-panel border border-[var(--border-color)] shadow-xl hidden group-hover:block z-50">
                <button
                  onClick={handleExportAll}
                  className="w-full px-4 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--surface-hover)] font-medium"
                >
                  {language === 'bn' ? 'সব প্রশ্ন এক্সপোর্ট করুন' : 'Export All Questions'}
                </button>
                {selectedQuestionIds.size > 0 && (
                  <button
                    onClick={handleExportSelected}
                    className="w-full px-4 py-2 text-left text-xs text-[var(--brand-primary)] hover:bg-[var(--surface-hover)] font-medium"
                  >
                    {language === 'bn' ? `নির্বাচিত (${selectedQuestionIds.size}) এক্সপোর্ট` : `Export Selected (${selectedQuestionIds.size})`}
                  </button>
                )}
                {subjects.map((sub) => (
                  <button
                    key={sub.id}
                    onClick={() => handleExportSubject(sub.id)}
                    className="w-full px-4 py-2 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] truncate"
                  >
                    {sub.name}
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={loadData}
              disabled={isLoading}
              className="p-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-[var(--text-primary)] cursor-pointer"
              title="রিফ্রেশ"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </AnimatedView>

      {/* Main Content Area */}
      {activeSubTab === 'library' && (
        <AnimatedView staggerIndex={2} className="space-y-4">
          {/* Filters & Search Toolbar */}
          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3">
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-secondary)]" />
              <input
                type="text"
                placeholder={language === 'bn' ? 'প্রশ্ন বা ব্যাখ্যা লিখে খুঁজুন...' : 'Search by question or explanation...'}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {/* Subject filter */}
              <select
                value={selectedSubjectId}
                onChange={(e) => {
                  setSelectedSubjectId(e.target.value);
                  setSelectedChapterId('all');
                  setCurrentPage(1);
                }}
                className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
              >
                <option value="all">{language === 'bn' ? 'সকল বিষয় (Subjects)' : 'All Subjects'}</option>
                {subjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                  </option>
                ))}
              </select>

              {/* Chapter filter */}
              <select
                value={selectedChapterId}
                onChange={(e) => {
                  setSelectedChapterId(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
              >
                <option value="all">{language === 'bn' ? 'সকল অধ্যায় (Chapters)' : 'All Chapters'}</option>
                {filteredChapters.map((chap) => (
                  <option key={chap.id} value={chap.id}>
                    {chap.name}
                  </option>
                ))}
              </select>

              {/* Board filter */}
              <select
                value={selectedBoard}
                onChange={(e) => {
                  setSelectedBoard(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
              >
                <option value="all">{language === 'bn' ? 'সকল বোর্ড (Boards)' : 'All Boards'}</option>
                {availableBoards.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>

              {/* Year filter */}
              <select
                value={selectedYear}
                onChange={(e) => {
                  setSelectedYear(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
              >
                <option value="all">{language === 'bn' ? 'সকল সাল (Years)' : 'All Years'}</option>
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>

              {/* Importance filter */}
              <select
                value={selectedImportance}
                onChange={(e) => {
                  setSelectedImportance(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
              >
                <option value="all">{language === 'bn' ? 'সকল গুরুত্ব (Importance)' : 'All Importance'}</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>

            {/* Bulk actions bar if items selected */}
            {selectedQuestionIds.size > 0 && (
              <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--brand-primary)]/10 border border-[var(--brand-primary)]/30 text-xs">
                <span className="font-bold text-[var(--text-primary)]">
                  {language === 'bn' ? `${selectedQuestionIds.size}টি প্রশ্ন নির্বাচিত হয়েছে` : `${selectedQuestionIds.size} questions selected`}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleBulkDelete}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{language === 'bn' ? 'বাল্ক ডিলিট' : 'Bulk Delete'}</span>
                  </button>
                  <button
                    onClick={() => setSelectedQuestionIds(new Set())}
                    className="px-3 py-1.5 rounded-lg bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] font-semibold cursor-pointer"
                  >
                    {language === 'bn' ? 'বাতিল' : 'Deselect'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Question List Table / Cards */}
          {isLoading ? (
            <div className="p-12 text-center text-[var(--text-secondary)]">
              <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-2 text-[var(--brand-primary)]" />
              <p className="text-xs">{language === 'bn' ? 'প্রশ্ন লোড হচ্ছে...' : 'Loading questions...'}</p>
            </div>
          ) : filteredQuestions.length === 0 ? (
            <div className="p-12 text-center rounded-3xl glass-panel border border-[var(--border-color)] text-[var(--text-secondary)] space-y-2">
              <Database className="w-10 h-10 mx-auto opacity-40" />
              <p className="text-sm font-semibold">{language === 'bn' ? 'কোনো প্রশ্ন পাওয়া যায়নি' : 'No questions found'}</p>
              <p className="text-xs opacity-80">
                {language === 'bn' ? 'উপরে JSON আপলোড করে নতুন প্রশ্ন যুক্ত করুন।' : 'Upload a JSON file above to add questions.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between px-2 text-xs text-[var(--text-secondary)]">
                <span>
                  {language === 'bn'
                    ? `মোট প্রদর্শিত: ${filteredQuestions.length}টি প্রশ্ন`
                    : `Showing ${filteredQuestions.length} questions`}
                </span>
                <button
                  onClick={() => {
                    if (selectedQuestionIds.size === filteredQuestions.length) {
                      setSelectedQuestionIds(new Set());
                    } else {
                      setSelectedQuestionIds(new Set(filteredQuestions.map((q) => q.id)));
                    }
                  }}
                  className="font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
                >
                  {selectedQuestionIds.size === filteredQuestions.length
                    ? language === 'bn'
                      ? 'সব অনির্বাচিত করুন'
                      : 'Deselect All'
                    : language === 'bn'
                    ? 'সব নির্বাচন করুন'
                    : 'Select All'}
                </button>
              </div>

              {paginatedQuestions.map((q, idx) => {
                const isSelected = selectedQuestionIds.has(q.id);
                return (
                  <div
                    key={q.id}
                    className={`p-4 rounded-2xl glass-panel border transition-all ${
                      isSelected
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)]/5'
                        : 'border-[var(--border-color)] hover:border-[var(--border-hover)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => {
                            const newSet = new Set(selectedQuestionIds);
                            if (e.target.checked) newSet.add(q.id);
                            else newSet.delete(q.id);
                            setSelectedQuestionIds(newSet);
                          }}
                          className="mt-1 w-4 h-4 rounded text-[var(--brand-primary)] focus:ring-[var(--brand-primary)] cursor-pointer"
                        />
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400">
                              {getSubjectName(q.globalSubjectId)}
                            </span>
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-purple-500/10 text-purple-600 dark:text-purple-400">
                              {getChapterName(q.globalChapterId)}
                            </span>
                            {q.board && (
                              <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
                                {q.board} {q.year ? `(${q.year})` : ''}
                              </span>
                            )}
                            {q.importance && (
                              <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/10 text-amber-600">
                                {q.importance}
                              </span>
                            )}
                          </div>

                          <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] leading-snug">
                            {(currentPage - 1) * pageSize + idx + 1}. {q.question}
                          </h4>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                            {q.options.map((opt, oIdx) => (
                              <div
                                key={oIdx}
                                className={`px-3 py-1.5 rounded-xl text-xs flex items-center gap-2 ${
                                  oIdx === q.correctAnswer
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold border border-emerald-500/30'
                                    : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)]'
                                }`}
                              >
                                <span className="w-4 h-4 rounded-full bg-[var(--surface-primary)] flex items-center justify-center text-[11px] font-bold flex-shrink-0">
                                  {['ক', 'খ', 'গ', 'ঘ'][oIdx] || oIdx + 1}
                                </span>
                                <span className="truncate">{opt}</span>
                                {oIdx === q.correctAnswer && <Check className="w-3.5 h-3.5 text-emerald-600 ml-auto flex-shrink-0" />}
                              </div>
                            ))}
                          </div>

                          {q.explanation && (
                            <p className="text-[11px] text-[var(--text-secondary)] pt-1 italic">
                              <span className="font-semibold">ব্যাখ্যা:</span> {q.explanation}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <button
                          onClick={() => openEditModal(q)}
                          className="p-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] cursor-pointer"
                          title="সম্পাদনা করুন"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDeleteQuestion(q.id)}
                          className="p-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 cursor-pointer"
                          title="মুছে ফেলুন"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Pagination Controls */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-4">
                  <button
                    onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                    disabled={currentPage === 1}
                    className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] disabled:opacity-50 text-xs font-bold text-[var(--text-primary)] cursor-pointer"
                  >
                    {language === 'bn' ? 'পূর্ববর্তী' : 'Previous'}
                  </button>
                  <span className="text-xs text-[var(--text-secondary)] font-medium">
                    {currentPage} / {totalPages}
                  </span>
                  <button
                    onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                    disabled={currentPage === totalPages}
                    className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] disabled:opacity-50 text-xs font-bold text-[var(--text-primary)] cursor-pointer"
                  >
                    {language === 'bn' ? 'পরবর্তী' : 'Next'}
                  </button>
                </div>
              )}
            </div>
          )}
        </AnimatedView>
      )}

      {/* 1. Standalone AI PDF-to-JSON Prompt Generator Tab */}
      {activeSubTab === 'ai-prompt' && (
        <AnimatedView staggerIndex={2} className="space-y-5">
          <AdminPdfPromptGenerator
            subjects={subjects}
            chapters={chapters}
            isLoadingCatalog={isLoading}
            onRefreshCatalog={loadData}
          />
        </AnimatedView>
      )}

      {/* 2. Standalone Manual JSON Import & Export Section */}
      {activeSubTab === 'manual-import' && (
        <AnimatedView staggerIndex={2} className="space-y-5">
          <div className="p-4 sm:p-6 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)] space-y-5 card-ambient-glow">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-4">
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)] flex items-center gap-2">
                  <Upload className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    {language === 'bn'
                      ? '২. ম্যানুয়াল JSON ইমপোর্ট ও ভ্যালিডেশন প্রিভিউ'
                      : '2. Manual JSON Import (Standalone)'}
                  </span>
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {language === 'bn'
                    ? 'প্রম্পট তৈরি ছাড়াই সরাসরি যেকোনো Nexora-কম্প্যাটিবল .json ফাইল বা JSON টেক্সট আপলোড করে প্রিভিউ, ডুপ্লিকেট, ভুল ও আনম্যাপড যাচাই করুন এবং সেন্ট্রাল ব্যাংকে সেভ করুন।'
                    : 'Upload or paste any Nexora-compatible Subject-wise JSON file directly without generating a prompt first. Validates schema, Subject IDs, Chapter IDs, and duplicates before import.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <label className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors">
                  <Upload className="w-4 h-4" />
                  <span>{language === 'bn' ? 'JSON ফাইল নির্বাচন করুন' : 'Choose .JSON File'}</span>
                  <input type="file" accept=".json,application/json" onChange={(e) => handleFileUpload(e, false)} className="hidden" />
                </label>
                <button
                  type="button"
                  onClick={handleExportAll}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-[var(--text-primary)] text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>{language === 'bn' ? 'সব এক্সপোর্ট' : 'Export All JSON'}</span>
                </button>
              </div>
            </div>

            {/* Optional Direct JSON Paste Box */}
            <div className="space-y-2.5">
              <label
                htmlFor="manual-json-paste-textarea"
                className="block text-xs font-bold text-[var(--text-heading)]"
              >
                {language === 'bn' ? 'অথবা সরাসরি JSON পেস্ট করুন (ঐচ্ছিক):' : 'Or Paste JSON Directly (Optional):'}
              </label>
              <textarea
                id="manual-json-paste-textarea"
                value={rawJsonPasteInput}
                onChange={(e) => setRawJsonPasteInput(e.target.value)}
                rows={5}
                placeholder='{ "questions": [ { "globalSubjectId": "...", "globalChapterId": "...", "question": "...", "options": ["...", "...", "...", "..."], "correctAnswer": 0, "explanation": "..." } ] }'
                className="w-full p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleAnalyzePastedJson}
                  disabled={isAnalyzingPreview || !rawJsonPasteInput.trim()}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-heading)] cursor-pointer disabled:opacity-50"
                >
                  {isAnalyzingPreview
                    ? language === 'bn'
                      ? 'যাচাই হচ্ছে...'
                      : 'Validating...'
                    : language === 'bn'
                    ? 'পেস্ট করা JSON প্রিভিউ ও যাচাই করুন'
                    : 'Validate & Preview Pasted JSON'}
                </button>
              </div>
            </div>

            {/* Live Pre-Import Validation & Preview Summary */}
            {previewResult && !isImportModalOpen && (
              <div className="p-4 sm:p-5 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/40 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[var(--text-heading)]">
                      {language === 'bn' ? 'ইমপোর্ট-পূর্ব যাচাই ফলাফল' : 'Pre-Import Validation Summary'}
                    </h4>
                    <p className="text-xs text-[var(--text-secondary)]">{importFileName}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRawJsonData(null);
                        setPreviewResult(null);
                      }}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                    >
                      {language === 'bn' ? 'রিসেট' : 'Clear'}
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmImport}
                      disabled={isImporting || previewResult.validCount === 0}
                      className="min-h-[40px] px-4 py-2 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {isImporting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                      <span>
                        {isImporting
                          ? language === 'bn'
                            ? 'ইমপোর্ট হচ্ছে...'
                            : 'Importing...'
                          : language === 'bn'
                          ? `${previewResult.validCount}টি বৈধ প্রশ্ন ইমপোর্ট করুন`
                          : `Confirm Import (${previewResult.validCount} Valid)`}
                      </span>
                    </button>
                  </div>
                </div>

                {/* 5 Summary KPIs: Total / Valid / Duplicate / Invalid / Unmapped */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-center">
                    <span className="text-[11px] text-[var(--text-secondary)] block">{language === 'bn' ? 'মোট' : 'Total'}</span>
                    <span className="text-base font-bold font-mono tabular-nums text-[var(--text-heading)]">{previewResult.totalCount}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-center">
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-300 block">{language === 'bn' ? 'বৈধ (নতুন)' : 'Valid'}</span>
                    <span className="text-base font-bold font-mono tabular-nums text-emerald-600">{previewResult.validCount}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-center">
                    <span className="text-[11px] text-amber-700 dark:text-amber-300 block">{language === 'bn' ? 'ডুপ্লিকেট' : 'Duplicate'}</span>
                    <span className="text-base font-bold font-mono tabular-nums text-amber-600">{previewResult.duplicateCount}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-center">
                    <span className="text-[11px] text-rose-700 dark:text-rose-300 block">{language === 'bn' ? 'অবৈধ' : 'Invalid'}</span>
                    <span className="text-base font-bold font-mono tabular-nums text-rose-600">{previewResult.invalidCount}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/30 text-center col-span-2 sm:col-span-1">
                    <span className="text-[11px] text-purple-700 dark:text-purple-300 block">{language === 'bn' ? 'আনম্যাপড' : 'Unmapped'}</span>
                    <span className="text-base font-bold font-mono tabular-nums text-purple-600">{previewResult.unmappedCount}</span>
                  </div>
                </div>

                {/* Issues Preview */}
                {previewResult.issues.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold text-[var(--text-heading)]">
                      {language === 'bn'
                        ? `সতর্কতা ও বাদ পড়া আইটেম (${previewResult.issues.length}টি):`
                        : `Skipped / Flagged Items (${previewResult.issues.length}):`}
                    </p>
                    <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                      {previewResult.issues.slice(0, 30).map((issue, iIdx) => (
                        <div
                          key={iIdx}
                          className="px-3 py-2 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-[11px] flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                        >
                          <span className="font-semibold text-[var(--text-primary)]">
                            #{issue.itemNumber} [{issue.status.toUpperCase()}]: {issue.reason}
                          </span>
                          {issue.questionPreview && (
                            <span className="text-[var(--text-secondary)] truncate max-w-xs">
                              {issue.questionPreview}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Valid Sample Questions */}
                {previewResult.sampleQuestions.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold text-[var(--text-heading)]">
                      {language === 'bn' ? 'বৈধ প্রশ্নের নমুনা:' : 'Valid Sample Questions:'}
                    </p>
                    <div className="space-y-1.5">
                      {previewResult.sampleQuestions.map((sq, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs space-y-0.5"
                        >
                          <p className="font-bold text-[var(--text-heading)]">
                            {idx + 1}. {sq.question}
                          </p>
                          <p className="text-[11px] text-[var(--text-secondary)]">
                            {sq.subjectName} › {sq.chapterName} {sq.board ? `• ${sq.board}` : ''} {sq.year ? `(${sq.year})` : ''}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {subjects.length > 0 && (
              <div className="pt-3 border-t border-[var(--border-color)]">
                <span className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-2">
                  {language === 'bn' ? 'বিষয়ভিত্তিক JSON এক্সপোর্ট:' : 'Quick Subject-wise JSON Export:'}
                </span>
                <div className="flex flex-wrap gap-2">
                  {subjects.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => handleExportSubject(sub.id)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] border border-[var(--border-color)] text-xs font-medium text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
                      <span>{sub.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </AnimatedView>
      )}

      {/* 3. Course Chapter Links Mapping & Repair Console */}
      {activeSubTab === 'links' && (
        <AnimatedView staggerIndex={2} className="space-y-5">
          <AdminCourseMcqLinksPanel
            subjects={subjects}
            chapters={chapters}
            questions={questions}
            onCatalogMutated={loadData}
          />
        </AnimatedView>
      )}

      {/* Import History Tab */}
      {activeSubTab === 'history' && (
        <AnimatedView staggerIndex={2} className="space-y-4">
          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)]">
            <h3 className="nx-card-title text-[var(--text-heading)] mb-3">
              {language === 'bn' ? 'পূর্ববর্তী ইমপোর্ট লগসমূহ' : 'Previous Import Logs'}
            </h3>
            {historyList.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] py-8 text-center">
                {language === 'bn' ? 'কোনো ইমপোর্ট হিস্ট্রি পাওয়া যায়নি।' : 'No import history found.'}
              </p>
            ) : (
              <div className="space-y-3">
                {historyList.map((hist) => (
                  <div key={hist.id} className="p-4 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[var(--brand-primary)]" />
                        {hist.filename}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          hist.status === 'success'
                            ? 'bg-emerald-500/15 text-emerald-600'
                            : hist.status === 'partial'
                            ? 'bg-amber-500/15 text-amber-600'
                            : 'bg-rose-500/15 text-rose-600'
                        }`}
                      >
                        {hist.status.toUpperCase()}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] text-[var(--text-secondary)]">
                      <div>
                        <span className="opacity-70">তারিখ:</span> {new Date(hist.importedAt).toLocaleString()}
                      </div>
                      <div>
                        <span className="opacity-70">মোট:</span> {hist.totalCount}
                      </div>
                      <div>
                        <span className="opacity-70">সংযুক্ত:</span> <span className="text-emerald-600 font-bold">{hist.insertedCount}</span>
                      </div>
                      <div>
                        <span className="opacity-70">ডুপ্লিকেট:</span> <span className="text-amber-600 font-bold">{hist.duplicateCount}</span>
                      </div>
                      <div>
                        <span className="opacity-70">প্রত্যাখ্যাত:</span> <span className="text-rose-600 font-bold">{hist.rejectedCount}</span>
                      </div>
                    </div>

                    {hist.errors && hist.errors.length > 0 && (
                      <div className="mt-2 p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-600 max-h-24 overflow-y-auto">
                        <p className="font-bold mb-1">ত্রুটিসমূহ ({hist.errors.length}):</p>
                        <ul className="list-disc list-inside space-y-0.5">
                          {hist.errors.map((err, eIdx) => (
                            <li key={eIdx}>{err}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </AnimatedView>
      )}

      {/* JSON Import Preview Modal */}
      {isImportModalOpen && previewResult && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="w-full max-w-2xl rounded-3xl glass-panel border border-[var(--border-color)] bg-[var(--surface-primary)] p-6 space-y-5 shadow-2xl max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 flex items-center justify-center font-bold">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    {language === 'bn' ? 'JSON ইমপোর্ট প্রিভিউ ও যাচাই' : 'JSON Import Validation & Preview'}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">{importFileName}</p>
                </div>
              </div>
              <button
                onClick={() => setIsImportModalOpen(false)}
                className="p-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-heading)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-center">
                <p className="text-[11px] text-[var(--text-secondary)]">{language === 'bn' ? 'মোট' : 'Total'}</p>
                <h4 className="text-base font-bold font-mono tabular-nums text-[var(--text-heading)]">{previewResult.totalCount}</h4>
              </div>
              <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-center">
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{language === 'bn' ? 'বৈধ' : 'Valid'}</p>
                <h4 className="text-base font-bold font-mono tabular-nums text-emerald-600">{previewResult.validCount}</h4>
              </div>
              <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-center">
                <p className="text-[11px] text-amber-700 dark:text-amber-300">{language === 'bn' ? 'ডুপ্লিকেট' : 'Duplicate'}</p>
                <h4 className="text-base font-bold font-mono tabular-nums text-amber-600">{previewResult.duplicateCount}</h4>
              </div>
              <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-center">
                <p className="text-[11px] text-rose-700 dark:text-rose-300">{language === 'bn' ? 'অবৈধ' : 'Invalid'}</p>
                <h4 className="text-base font-bold font-mono tabular-nums text-rose-600">{previewResult.invalidCount}</h4>
              </div>
              <div className="p-3 rounded-2xl bg-purple-500/10 border border-purple-500/30 text-center col-span-2 sm:col-span-1">
                <p className="text-[11px] text-purple-700 dark:text-purple-300">{language === 'bn' ? 'আনম্যাপড' : 'Unmapped'}</p>
                <h4 className="text-base font-bold font-mono tabular-nums text-purple-600">{previewResult.unmappedCount}</h4>
              </div>
            </div>

            {previewResult.issues.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-[var(--text-heading)]">
                  {language === 'bn' ? `সতর্কতা ও বাদ পড়া (${previewResult.issues.length}টি):` : `Flagged Items (${previewResult.issues.length}):`}
                </p>
                <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                  {previewResult.issues.slice(0, 20).map((issue, iIdx) => (
                    <div key={iIdx} className="px-3 py-1.5 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] text-[var(--text-primary)]">
                      #{issue.itemNumber} [{issue.status.toUpperCase()}]: {issue.reason}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-bold text-[var(--text-heading)]">
                {language === 'bn' ? 'বৈধ নমুনা প্রশ্ন:' : 'Valid Sample Questions:'}
              </p>
              <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
                {previewResult.sampleQuestions.map((sq, idx) => (
                  <div key={idx} className="p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs space-y-1">
                    <p className="font-bold text-[var(--text-heading)]">
                      {idx + 1}. {sq.question}
                    </p>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {language === 'bn' ? 'বিষয়:' : 'Subject:'} {sq.subjectName} | {language === 'bn' ? 'অধ্যায়:' : 'Chapter:'} {sq.chapterName}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => setIsImportModalOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-bold cursor-pointer"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                onClick={handleConfirmImport}
                disabled={isImporting || previewResult.validCount === 0}
                className="px-5 py-2.5 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-md"
              >
                {isImporting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>{isImporting ? (language === 'bn' ? 'ইমপোর্ট হচ্ছে...' : 'Importing...') : (language === 'bn' ? `ইমপোর্ট নিশ্চিত করুন (${previewResult.validCount})` : `Confirm Import (${previewResult.validCount})`)}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit MCQ Modal */}
      {editingQuestion && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="w-full max-w-xl rounded-3xl glass-panel border border-[var(--border-color)] bg-[var(--surface-primary)] p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between">
              <h3 className="nx-h3 text-[var(--text-heading)]">
                {language === 'bn' ? 'প্রশ্ন সম্পাদনা করুন' : 'Edit Question'}
              </h3>
              <button
                onClick={() => setEditingQuestion(null)}
                className="p-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-heading)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                  {language === 'bn' ? 'প্রশ্ন' : 'Question'}
                </label>
                <textarea
                  value={editForm.question}
                  onChange={(e) => setEditForm({ ...editForm, question: e.target.value })}
                  rows={3}
                  className="w-full p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
                />
              </div>

              <div className="space-y-2">
                <label className="text-xs font-semibold text-[var(--text-secondary)] block">
                  {language === 'bn' ? 'অপশনসমূহ এবং সঠিক উত্তর নির্বাচন' : 'Options & Correct Answer'}
                </label>
                {editForm.options.map((opt, oIdx) => (
                  <div key={oIdx} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="correctAnswer"
                      checked={editForm.correctAnswer === oIdx}
                      onChange={() => setEditForm({ ...editForm, correctAnswer: oIdx })}
                      className="w-4 h-4 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                      title="সঠিক উত্তর নির্বাচন করুন"
                    />
                    <input
                      type="text"
                      value={opt}
                      onChange={(e) => {
                        const newOpts = [...editForm.options];
                        newOpts[oIdx] = e.target.value;
                        setEditForm({ ...editForm, options: newOpts });
                      }}
                      placeholder={`Option ${oIdx + 1}`}
                      className="flex-1 p-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                  {language === 'bn' ? 'ব্যাখ্যা (Solution Explanation)' : 'Explanation'}
                </label>
                <textarea
                  value={editForm.explanation}
                  onChange={(e) => setEditForm({ ...editForm, explanation: e.target.value })}
                  rows={2}
                  className="w-full p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">বোর্ড (Board)</label>
                  <input
                    type="text"
                    value={editForm.board}
                    onChange={(e) => setEditForm({ ...editForm, board: e.target.value })}
                    placeholder="e.g. Dhaka"
                    className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">সাল (Year)</label>
                  <input
                    type="text"
                    value={editForm.year}
                    onChange={(e) => setEditForm({ ...editForm, year: e.target.value })}
                    placeholder="e.g. 2024"
                    className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">গুরুত্ব (Importance)</label>
                  <select
                    value={editForm.importance}
                    onChange={(e) => setEditForm({ ...editForm, importance: e.target.value })}
                    className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                  >
                    <option value="">Normal</option>
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => setEditingQuestion(null)}
                className="px-4 py-2.5 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-xs font-bold cursor-pointer"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                onClick={handleSaveEdit}
                className="px-5 py-2.5 rounded-xl btn-nexora-primary text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-md"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{language === 'bn' ? 'পরিবর্তন সংরক্ষণ করুন' : 'Save Changes'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
