import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { Course, Subject, Chapter, ClassItem, QuizQuestion, ChapterQuizSettings } from '../../types';
import {
  getQuizQuestionsByChapter,
  addQuizQuestion,
  updateQuizQuestion,
  deleteQuizQuestion,
  deleteBatchQuizQuestions,
  getChapterQuizSettings,
  updateChapterQuizSettings,
} from '../../lib/quizService';
import { AdminImportMcqModal } from '../../components/admin/AdminImportMcqModal';
import { AdminOmrExamManager } from '../../components/admin/AdminOmrExamManager';
import { AdminSscSubjectCodeManager } from '../../components/admin/AdminSscSubjectCodeManager';
import { AnimatedView } from '../../components/common/AnimatedView';
import { getChapterSerialNumber, sortChaptersByOrder } from '../../lib/chapterOrderUtils';
import {
  HelpCircle,
  Plus,
  Upload,
  Edit2,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  BookOpen,
  FolderTree,
  ChevronRight,
  RotateCcw,
  Search,
  Check,
  X,
  Layers,
  ArrowLeft,
  BrainCircuit,
  Info,
  Clock,
  ShieldCheck,
  ShieldAlert,
  Sliders,
  Filter,
  ToggleLeft,
  ToggleRight,
  ClipboardList,
  BookMarked,
  Sparkles,
  Video,
} from 'lucide-react';

export const AdminQuizManagerTab: React.FC = () => {
  const { language } = useLanguage();
  const { courses, showToast, currentUser } = useApp();

  // Integrated Workspace Section (Question Bank & Converter | OMR Exam Manager | SSC Subject Codes)
  const [workspaceSection, setWorkspaceSection] = useState<'questions' | 'omr_exams' | 'subject_codes'>('questions');

  // Selection Hierarchy State: Course -> Subject -> Chapter -> Lecture -> Quiz Workspace
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [selectedChapterId, setSelectedChapterId] = useState<string>('');
  const [selectedLectureId, setSelectedLectureId] = useState<string>('');

  // Search & Filter
  const [courseSearch, setCourseSearch] = useState<string>('');
  const [questionSearch, setQuestionSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive' | 'missing_answer'>('all');

  // Selected Objects
  const selectedCourse = useMemo(() => courses.find((c) => c.id === selectedCourseId) || null, [courses, selectedCourseId]);
  const selectedSubject = useMemo(
    () => selectedCourse?.subjects?.find((s) => s.id === selectedSubjectId) || null,
    [selectedCourse, selectedSubjectId]
  );
  const selectedChapter = useMemo(
    () => selectedSubject?.chapters?.find((ch) => ch.id === selectedChapterId) || null,
    [selectedSubject, selectedChapterId]
  );
  const chapterLectures: ClassItem[] = useMemo(() => {
    if (!selectedChapter) return [];
    return Array.isArray(selectedChapter.lectures) && selectedChapter.lectures.length > 0
      ? selectedChapter.lectures
      : selectedChapter.classes || [];
  }, [selectedChapter]);
  const selectedLecture = useMemo(
    () => chapterLectures.find((l) => l.id === selectedLectureId) || null,
    [chapterLectures, selectedLectureId]
  );
  const lectureTitleMap = useMemo(() => {
    const map: Record<string, string> = {};
    chapterLectures.forEach((l, idx) => {
      map[l.id] = l.titleBn || l.title || `Lecture ${idx + 1}`;
    });
    return map;
  }, [chapterLectures]);

  // Questions & Chapter Quiz Settings State
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [isLoadingQuestions, setIsLoadingQuestions] = useState<boolean>(false);
  const [chapterSettings, setChapterSettings] = useState<ChapterQuizSettings | null>(null);
  const [isSavingSettings, setIsSavingSettings] = useState<boolean>(false);

  // Import JSON / AI Converter Modal
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);

  // Form State for Add / Edit MCQ
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [editingQuestion, setEditingQuestion] = useState<QuizQuestion | null>(null);

  const [formQuestion, setFormQuestion] = useState<string>('');
  const [formOptions, setFormOptions] = useState<[string, string, string, string]>(['', '', '', '']);
  const [formCorrectAnswer, setFormCorrectAnswer] = useState<number | null>(0);
  const [formExplanation, setFormExplanation] = useState<string>('');
  const [formLectureId, setFormLectureId] = useState<string>('');
  const [formStatus, setFormStatus] = useState<'active' | 'inactive'>('active');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Delete Confirm State
  const [deletingQuestion, setDeletingQuestion] = useState<QuizQuestion | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Bulk Selection State
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>([]);
  const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState<boolean>(false);
  const [isBulkDeleting, setIsBulkDeleting] = useState<boolean>(false);

  // Load questions and settings whenever chapter changes
  useEffect(() => {
    setSelectedLectureId('');
    if (selectedCourseId && selectedSubjectId && selectedChapterId) {
      loadChapterData();
    } else {
      setQuestions([]);
      setSelectedQuestionIds([]);
      setChapterSettings(null);
    }
  }, [selectedCourseId, selectedSubjectId, selectedChapterId]);

  const loadChapterData = async () => {
    if (!selectedCourseId || !selectedSubjectId || !selectedChapterId) return;
    setIsLoadingQuestions(true);
    try {
      const [questionList, settings] = await Promise.all([
        getQuizQuestionsByChapter(selectedCourseId, selectedSubjectId, selectedChapterId),
        getChapterQuizSettings(selectedCourseId, selectedSubjectId, selectedChapterId),
      ]);
      setQuestions(questionList);
      setChapterSettings(settings);
      setSelectedQuestionIds((prev) => prev.filter((id) => questionList.some((q) => q.id === id || q.questionId === id)));
    } catch (err) {
      console.error('[AdminQuizManagerTab] Failed to load chapter data:', err);
      showToast('চ্যাপ্টারের কুইজ ডাটা লোড করতে ব্যর্থ হয়েছে।', 'error');
    } finally {
      setIsLoadingQuestions(false);
    }
  };

  // Toggle Chapter Quiz Availability
  const handleToggleChapterAvailability = async () => {
    if (!selectedCourseId || !selectedSubjectId || !selectedChapterId || !chapterSettings) return;
    const nextStatus = chapterSettings.status === 'active' ? 'inactive' : 'active';
    const nextAvailable = nextStatus === 'active';

    setIsSavingSettings(true);
    try {
      const res = await updateChapterQuizSettings(selectedCourseId, selectedSubjectId, selectedChapterId, {
        status: nextStatus,
        isAvailable: nextAvailable,
        updatedBy: currentUser?.email || 'Admin',
      });

      if (res.success && res.settings) {
        setChapterSettings(res.settings);
        showToast(
          nextAvailable
            ? 'চ্যাপ্টার কুইজ সফলভাবে সক্রিয় (Active) করা হয়েছে।'
            : 'চ্যাপ্টার কুইজ নিষ্ক্রিয় (Inactive) করা হয়েছে।',
          'success'
        );
      } else {
        showToast(res.error || 'স্ট্যাটাস আপডেট ব্যর্থ হয়েছে।', 'error');
      }
    } catch (err: any) {
      console.error('[AdminQuizManagerTab] Error updating chapter status:', err);
      showToast(err?.message || 'সমস্যা দেখা দিয়েছে।', 'error');
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Update Chapter Quiz Time Limit
  const handleUpdateTimeLimit = async (minutes: number) => {
    if (!selectedCourseId || !selectedSubjectId || !selectedChapterId || !chapterSettings) return;
    setIsSavingSettings(true);
    try {
      const res = await updateChapterQuizSettings(selectedCourseId, selectedSubjectId, selectedChapterId, {
        timeLimitMinutes: minutes,
        updatedBy: currentUser?.email || 'Admin',
      });

      if (res.success && res.settings) {
        setChapterSettings(res.settings);
        showToast(`কুইজের নির্ধারিত সময় ${minutes} মিনিট নির্ধারণ করা হয়েছে।`, 'success');
      }
    } catch (err: any) {
      console.error('[AdminQuizManagerTab] Error updating time limit:', err);
      showToast('সময় নির্ধারণে সমস্যা হয়েছে।', 'error');
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Filtered Questions
  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      // Lecture filter
      if (selectedLectureId && (q.lectureId || '').trim() !== selectedLectureId.trim()) return false;

      // Status filter
      if (statusFilter === 'active' && (q.status === 'inactive' || q.correctAnswer === null)) return false;
      if (statusFilter === 'inactive' && q.status !== 'inactive') return false;
      if (statusFilter === 'missing_answer' && q.correctAnswer !== null && !q.answerMissing) return false;

      // Text search
      if (!questionSearch.trim()) return true;
      const qLower = questionSearch.toLowerCase();
      const matchText = q.question.toLowerCase().includes(qLower);
      const matchOptions = q.options?.some((opt) => opt.toLowerCase().includes(qLower));
      const matchExp = q.explanation?.toLowerCase().includes(qLower);
      const matchExtId = q.externalQuestionId?.toLowerCase().includes(qLower);
      return matchText || matchOptions || matchExp || matchExtId;
    });
  }, [questions, selectedLectureId, statusFilter, questionSearch]);

  // Bulk Selection
  const isAllSelected = filteredQuestions.length > 0 && selectedQuestionIds.length === filteredQuestions.length;

  const toggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedQuestionIds([]);
    } else {
      setSelectedQuestionIds(filteredQuestions.map((q) => q.id).filter(Boolean));
    }
  };

  const toggleSelectQuestion = (id: string) => {
    if (!id) return;
    setSelectedQuestionIds((prev) =>
      prev.includes(id) ? prev.filter((qId) => qId !== id) : [...prev, id]
    );
  };

  // Reset Add/Edit Form
  const resetForm = () => {
    setFormQuestion('');
    setFormOptions(['', '', '', '']);
    setFormCorrectAnswer(0);
    setFormExplanation('');
    setFormLectureId(selectedLectureId || '');
    setFormStatus('active');
    setEditingQuestion(null);
    setIsAddModalOpen(false);
  };

  const openAddModal = () => {
    resetForm();
    setFormLectureId(selectedLectureId || '');
    setIsAddModalOpen(true);
  };

  const openEditModal = (q: QuizQuestion) => {
    setEditingQuestion(q);
    setFormQuestion(q.question);
    setFormOptions([
      q.options[0] || '',
      q.options[1] || '',
      q.options[2] || '',
      q.options[3] || '',
    ] as [string, string, string, string]);
    setFormCorrectAnswer(q.correctAnswer === null || q.correctAnswer === undefined ? null : q.correctAnswer);
    setFormExplanation(q.explanation || '');
    setFormLectureId(q.lectureId || '');
    setFormStatus(q.correctAnswer === null || q.status === 'inactive' ? 'inactive' : 'active');
    setIsAddModalOpen(true);
  };

  // Submit Add / Edit MCQ (Supports Chapter-level and Lecture-level binding + Optional Explanation + Nullable Answer Draft)
  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || !selectedSubjectId || !selectedChapterId) {
      showToast('অনুগ্রহ করে কোর্স, বিষয় ও চ্যাপ্টার সিলেক্ট করুন।', 'warning');
      return;
    }

    if (!formQuestion.trim()) {
      showToast('প্রশ্নটি টাইপ করুন।', 'warning');
      return;
    }

    if (formOptions.some((opt) => !opt.trim())) {
      showToast('সবগুলো ৪টি অপশন সঠিকভাবে পূরণ করুন।', 'warning');
      return;
    }

    const answerMissing = formCorrectAnswer === null;
    const effectiveStatus: 'active' | 'inactive' = answerMissing ? 'inactive' : formStatus;

    setIsSaving(true);
    try {
      if (editingQuestion) {
        const res = await updateQuizQuestion(editingQuestion.id, {
          question: formQuestion.trim(),
          options: formOptions.map((o) => o.trim()),
          correctAnswer: formCorrectAnswer,
          answerMissing,
          explanation: formExplanation.trim(),
          lectureId: formLectureId.trim(),
          status: effectiveStatus,
          isActive: effectiveStatus === 'active',
        });

        if (res.success) {
          showToast('MCQ সফলভাবে আপডেট হয়েছে!', 'success');
          resetForm();
          await loadChapterData();
        } else {
          showToast(res.error || 'আপডেট করতে সমস্যা হয়েছে।', 'error');
        }
      } else {
        const cleanCourseId = selectedCourseId.trim();
        const cleanSubjectId = selectedSubjectId.trim();
        const cleanChapterId = selectedChapterId.trim();

        const res = await addQuizQuestion({
          courseId: cleanCourseId,
          subjectId: cleanSubjectId,
          chapterId: cleanChapterId,
          lectureId: formLectureId.trim(),
          question: formQuestion.trim(),
          options: formOptions.map((o) => o.trim()),
          correctAnswer: formCorrectAnswer,
          answerMissing,
          explanation: formExplanation.trim(),
          status: effectiveStatus,
          isActive: effectiveStatus === 'active',
          createdBy: currentUser?.email || 'Admin',
          source: 'manual',
        } as any);

        if (res.success) {
          showToast('নতুন MCQ সফলভাবে যোগ করা হয়েছে!', 'success');
          resetForm();
          await loadChapterData();
        } else {
          showToast(res.error || 'MCQ যোগ করতে সমস্যা হয়েছে।', 'error');
        }
      }
    } catch (err: any) {
      console.error('[AdminQuizManagerTab] Save question error:', err);
      showToast(err?.message || 'সমস্যা হয়েছে।', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  // Quick Toggle Question Active/Inactive
  const handleQuickToggleQuestionStatus = async (q: QuizQuestion) => {
    const nextStatus = q.status === 'inactive' ? 'active' : 'inactive';
    try {
      const res = await updateQuizQuestion(q.id, {
        status: nextStatus,
        isActive: nextStatus === 'active',
      });
      if (res.success) {
        showToast(`প্রশ্নটি ${nextStatus === 'active' ? 'সক্রিয়' : 'নিষ্ক্রিয়'} করা হয়েছে।`, 'info');
        await loadChapterData();
      }
    } catch (err) {
      showToast('স্ট্যাটাস পরিবর্তন করা সম্ভব হয়নি।', 'error');
    }
  };

  // Delete Single MCQ
  const handleDeleteQuestion = async () => {
    if (!deletingQuestion || !selectedCourseId || !selectedSubjectId || !selectedChapterId) return;
    setIsDeleting(true);
    try {
      const res = await deleteQuizQuestion(deletingQuestion.id, {
        courseId: selectedCourseId,
        subjectId: selectedSubjectId,
        chapterId: selectedChapterId,
      });

      if (res.success) {
        showToast('MCQ টি সফলভাবে মুছে ফেলা হয়েছে।', 'info');
        setDeletingQuestion(null);
        setSelectedQuestionIds((prev) => prev.filter((id) => id !== deletingQuestion.id));
        await loadChapterData();
      } else {
        showToast(res.error || 'মুছে ফেলতে সমস্যা হয়েছে।', 'error');
      }
    } catch (err: any) {
      console.error('[AdminQuizManagerTab] Delete question error:', err);
      showToast(err?.message || 'মুছে ফেলতে ব্যর্থ হয়েছে।', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // Bulk Delete Selected MCQs
  const handleBulkDelete = async () => {
    if (selectedQuestionIds.length === 0 || !selectedCourseId || !selectedSubjectId || !selectedChapterId) {
      return;
    }

    setIsBulkDeleting(true);
    try {
      const res = await deleteBatchQuizQuestions(selectedQuestionIds, {
        courseId: selectedCourseId,
        subjectId: selectedSubjectId,
        chapterId: selectedChapterId,
      });

      if (res.success) {
        showToast(`${res.deletedCount} টি MCQ প্রশ্ন সফলভাবে মুছে ফেলা হয়েছে!`, 'info');
        setSelectedQuestionIds([]);
        setIsBulkDeleteModalOpen(false);
        await loadChapterData();
      } else {
        showToast(res.error || 'প্রশ্নসমূহ মুছে ফেলতে সমস্যা হয়েছে।', 'error');
      }
    } catch (err: any) {
      console.error('[AdminQuizManagerTab] Bulk delete error:', err);
      showToast(err?.message || 'মুছে ফেলতে ব্যর্থ হয়েছে।', 'error');
    } finally {
      setIsBulkDeleting(false);
    }
  };

  // Calculate statistics
  const totalCount = questions.length;
  const activeCount = questions.filter((q) => q.status !== 'inactive').length;
  const inactiveCount = totalCount - activeCount;
  const manualCount = questions.filter(
    (q: any) => q.source === 'manual' || (q.createdBy && !q.source?.includes('ai') && !q.contentHash)
  ).length;

  // Filtered Courses for Step 1
  const filteredCourses = courses.filter((c) => {
    if (!courseSearch.trim()) return true;
    const query = courseSearch.toLowerCase();
    return (
      c.title.toLowerCase().includes(query) ||
      (c.titleBn && c.titleBn.toLowerCase().includes(query)) ||
      c.category.toLowerCase().includes(query)
    );
  });

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-md flex-shrink-0">
                <BrainCircuit className="w-6 h-6" />
              </div>
              <div>
                <h2 className="nx-h2 text-[var(--text-heading)]">
                  অধ্যায়-ভিত্তিক কুইজ ম্যানেজমেন্ট (Chapter-wise Quiz Management)
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  কোর্স, সাবজেক্ট ও অধ্যায় নির্বাচন করে চ্যাপ্টারের মূল কুইজ ব্যাংক পরিচালনা, নতুন MCQ তৈরি ও প্রাপ্যতা নিয়ন্ত্রণ করুন।
                </p>
              </div>
            </div>

            {workspaceSection === 'questions' && selectedChapter && (
              <button
                onClick={() => {
                  setSelectedChapterId('');
                  setSelectedLectureId('');
                }}
                className="px-3.5 py-2 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-2 transition-all cursor-pointer shadow-xs"
              >
                <RotateCcw className="w-4 h-4 text-[var(--brand-primary)]" />
                <span>অধ্যায় পরিবর্তন করুন</span>
              </button>
            )}
          </div>

          {/* Segmented Integrated Navigation Bar */}
          <div className="flex flex-wrap items-center gap-2 pt-4 mt-4 border-t border-[var(--border-color)]">
            <button
              onClick={() => setWorkspaceSection('questions')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                workspaceSection === 'questions'
                  ? 'bg-[var(--brand-primary)] text-white shadow-sm'
                  : 'bg-[var(--surface-primary)] text-[var(--text-secondary)] border border-[var(--border-color)] hover:text-[var(--text-heading)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Question Bank &amp; AI Converter</span>
            </button>

            <button
              onClick={() => setWorkspaceSection('omr_exams')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                workspaceSection === 'omr_exams'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-[var(--surface-primary)] text-[var(--text-secondary)] border border-[var(--border-color)] hover:text-[var(--text-heading)]'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span>OMR Exam Manager (4-Set)</span>
            </button>

            <button
              onClick={() => setWorkspaceSection('subject_codes')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                workspaceSection === 'subject_codes'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-[var(--surface-primary)] text-[var(--text-secondary)] border border-[var(--border-color)] hover:text-[var(--text-heading)]'
              }`}
            >
              <BookMarked className="w-3.5 h-3.5" />
              <span>SSC Subject Code Library</span>
            </button>
          </div>
        </div>
      </AnimatedView>

      {workspaceSection === 'omr_exams' && (
        <AdminOmrExamManager
          courses={courses}
          actorEmail={currentUser?.email || 'Admin'}
          showToast={showToast}
        />
      )}

      {workspaceSection === 'subject_codes' && (
        <AdminSscSubjectCodeManager
          actorEmail={currentUser?.email || 'Admin'}
          showToast={showToast}
        />
      )}

      {/* 3-STEP HIERARCHY SELECTOR (Shown if chapter is not selected yet) */}
      {workspaceSection === 'questions' && !selectedChapter && (
        <div className="space-y-6">
          {/* Step Progress Indicator (Course -> Subject -> Chapter) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <AnimatedView staggerIndex={0} className="h-full">
              <div
                data-glow={selectedCourseId ? 'emerald' : 'brand'}
                data-glow-level="1"
                data-glow-selected={!selectedCourseId ? 'true' : undefined}
                className={`p-3 rounded-2xl border text-xs font-bold flex items-center gap-2 transition-all h-full adaptive-glow-edge ${
                  selectedCourseId
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                    : 'bg-[var(--surface-primary)] text-[var(--text-heading)] border-[var(--brand-primary)]/40'
                }`}
              >
                <div className="w-6 h-6 rounded-lg bg-[var(--brand-primary)] text-white flex items-center justify-center text-[11px] font-black shrink-0">
                  ১
                </div>
                <span className="truncate">{selectedCourse ? (selectedCourse.titleBn || selectedCourse.title) : '১. কোর্স নির্বাচন করুন'}</span>
              </div>
            </AnimatedView>

            <AnimatedView staggerIndex={1} className="h-full">
              <div
                data-glow={selectedSubjectId ? 'emerald' : selectedCourseId ? 'brand' : undefined}
                data-glow-level={selectedSubjectId || selectedCourseId ? '1' : undefined}
                data-glow-selected={selectedCourseId && !selectedSubjectId ? 'true' : undefined}
                className={`p-3 rounded-2xl border text-xs font-bold flex items-center gap-2 transition-all h-full ${
                  selectedSubjectId
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 adaptive-glow-edge'
                    : selectedCourseId
                    ? 'bg-[var(--surface-primary)] text-[var(--text-heading)] border-[var(--brand-primary)]/40 adaptive-glow-edge'
                    : 'bg-[var(--surface-secondary)] text-[var(--text-muted)] border-[var(--border-color)] opacity-60'
                }`}
              >
                <div className="w-6 h-6 rounded-lg bg-[var(--brand-primary)] text-white flex items-center justify-center text-[11px] font-black shrink-0">
                  ২
                </div>
                <span className="truncate">{selectedSubject ? (selectedSubject.titleBn || selectedSubject.title) : '২. বিষয় (Subject)'}</span>
              </div>
            </AnimatedView>

            <AnimatedView staggerIndex={2} className="h-full">
              <div
                data-glow={selectedChapterId ? 'emerald' : selectedSubjectId ? 'brand' : undefined}
                data-glow-level={selectedChapterId || selectedSubjectId ? '1' : undefined}
                data-glow-selected={selectedSubjectId && !selectedChapterId ? 'true' : undefined}
                className={`p-3 rounded-2xl border text-xs font-bold flex items-center gap-2 transition-all h-full ${
                  selectedChapterId
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 adaptive-glow-edge'
                    : selectedSubjectId
                    ? 'bg-[var(--surface-primary)] text-[var(--text-heading)] border-[var(--brand-primary)]/40 adaptive-glow-edge'
                    : 'bg-[var(--surface-secondary)] text-[var(--text-muted)] border-[var(--border-color)] opacity-60'
                }`}
              >
                <div className="w-6 h-6 rounded-lg bg-[var(--brand-primary)] text-white flex items-center justify-center text-[11px] font-black shrink-0">
                  ৩
                </div>
                <span className="truncate">{selectedChapter ? (selectedChapter.titleBn || selectedChapter.title) : '৩. অধ্যায় (Chapter)'}</span>
              </div>
            </AnimatedView>
          </div>

          {/* STEP 1: COURSE SELECTION */}
          {!selectedCourseId && (
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-5 h-5 text-[var(--brand-primary)]" />
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    ধাপ ১: কোর্স নির্বাচন করুন (Select Course)
                  </h3>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="কোর্স খুঁজুন..."
                    value={courseSearch}
                    onChange={(e) => setCourseSearch(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                  />
                </div>
              </div>

              {filteredCourses.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
                  কোনো কোর্স পাওয়া যায়নি।
                </div>
              ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {filteredCourses.map((crs, idx) => (
                    <AnimatedView key={crs.id} staggerIndex={idx} className="h-full">
                      <button
                        onClick={() => {
                          setSelectedCourseId(crs.id);
                          setSelectedSubjectId('');
                          setSelectedChapterId('');
                        }}
                        className="w-full h-full p-4 rounded-2xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] hover:border-[var(--brand-primary)]/40 transition-all text-left group cursor-pointer shadow-xs flex flex-col justify-between gap-3 card-ambient-glow"
                      >
                        <div className="space-y-1">
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                            {crs.category === 'hsc_science' ? 'HSC Science' : crs.category === 'ssc_science' ? 'SSC Science' : 'Academic'}
                          </span>
                          <h4 className="text-sm font-bold text-[var(--text-heading)] group-hover:text-[var(--brand-primary)] transition-colors line-clamp-2">
                            {crs.titleBn || crs.title}
                          </h4>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] font-medium pt-2 border-t border-[var(--border-color)]">
                          <span>{crs.subjects?.length || 0} টি সাবজেক্ট</span>
                          <span className="text-[var(--brand-primary)] font-bold flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                            সাবজেক্ট সিলেক্ট করুন <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        </div>
                      </button>
                    </AnimatedView>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* STEP 2: SUBJECT SELECTION */}
          {selectedCourseId && !selectedSubjectId && (
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    onClick={() => setSelectedCourseId('')}
                    className="p-1.5 rounded-xl hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] cursor-pointer shrink-0"
                    title="কোর্স নির্বাচনে ফিরে যান"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <FolderTree className="w-5 h-5 text-[var(--brand-primary)] shrink-0" />
                  <h3 className="nx-h3 text-[var(--text-heading)] break-words">
                    ধাপ ২: বিষয় নির্বাচন করুন (Select Subject)
                  </h3>
                </div>
                <span className="text-xs text-[var(--text-secondary)] font-medium pl-8 sm:pl-0 break-words">
                  কোর্স: <strong className="text-[var(--text-heading)]">{selectedCourse?.titleBn || selectedCourse?.title}</strong>
                </span>
              </div>

              {(!selectedCourse?.subjects || selectedCourse.subjects.length === 0) ? (
                <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
                  এই কোর্সে এখনো কোনো বিষয় যোগ করা হয়নি।
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {selectedCourse.subjects.map((sub, idx) => (
                    <AnimatedView key={sub.id} staggerIndex={idx} className="h-full">
                      <button
                        onClick={() => {
                          setSelectedSubjectId(sub.id);
                          setSelectedChapterId('');
                        }}
                        className="w-full h-full p-4 rounded-2xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] hover:border-[var(--brand-primary)]/40 transition-all text-left group cursor-pointer shadow-xs flex flex-col justify-between gap-3 card-ambient-glow"
                      >
                        <div className="space-y-1">
                          <h4 className="text-sm font-bold text-[var(--text-heading)] group-hover:text-[var(--brand-primary)] transition-colors">
                            {sub.titleBn || sub.title}
                          </h4>
                          <p className="text-xs text-[var(--text-secondary)]">
                            {sub.chapters?.length || 0} টি অধ্যায়
                          </p>
                        </div>

                        <div className="flex items-center justify-end text-[11px] font-bold text-[var(--brand-primary)] pt-2 border-t border-[var(--border-color)]">
                          <span className="flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                            অধ্যায় দেখুন <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        </div>
                      </button>
                    </AnimatedView>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* STEP 3: CHAPTER SELECTION */}
          {selectedCourseId && selectedSubjectId && !selectedChapterId && (
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    onClick={() => setSelectedSubjectId('')}
                    className="p-1.5 rounded-xl hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] cursor-pointer shrink-0"
                    title="বিষয় নির্বাচনে ফিরে যান"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <Layers className="w-5 h-5 text-[var(--brand-primary)] shrink-0" />
                  <h3 className="nx-h3 text-[var(--text-heading)] break-words">
                    ধাপ ৩: অধ্যায় নির্বাচন করুন (Select Chapter)
                  </h3>
                </div>
                <span className="text-xs text-[var(--text-secondary)] font-medium pl-8 sm:pl-0 break-words">
                  বিষয়: <strong className="text-[var(--text-heading)]">{selectedSubject?.titleBn || selectedSubject?.title}</strong>
                </span>
              </div>

              {(!selectedSubject?.chapters || selectedSubject.chapters.length === 0) ? (
                <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
                  এই বিষয়ে কোনো অধ্যায় যোগ করা হয়নি।
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {sortChaptersByOrder(selectedSubject.chapters).map((ch, idx) => (
                    <AnimatedView key={ch.id} staggerIndex={idx} className="h-full">
                      <button
                        onClick={() => {
                          setSelectedChapterId(ch.id);
                        }}
                        className="w-full h-full p-4 rounded-2xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] hover:border-[var(--brand-primary)]/40 transition-all text-left group cursor-pointer shadow-xs flex flex-col justify-between gap-3 card-ambient-glow"
                      >
                        <div className="space-y-1">
                          <h4 className="text-sm font-bold text-[var(--text-heading)] group-hover:text-[var(--brand-primary)] transition-colors">
                            {ch.titleBn || ch.title}
                          </h4>
                          <p className="text-xs text-[var(--text-secondary)]">
                            অর্ডার: #{getChapterSerialNumber(ch, idx)} • {(ch.lectures || ch.classes || []).length} টি ক্লাস
                          </p>
                        </div>

                        <div className="flex items-center justify-between text-[11px] font-bold text-[var(--brand-primary)] pt-2 border-t border-[var(--border-color)]">
                          <span className="text-xs font-semibold text-[var(--text-secondary)]">কুইজ পরিচালনা</span>
                          <span className="flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                            কুইজ ওপেন করুন <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        </div>
                      </button>
                    </AnimatedView>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* CHAPTER QUIZ MANAGEMENT WORKSPACE (Active when Course + Subject + Chapter are selected) */}
      {workspaceSection === 'questions' && selectedCourse && selectedSubject && selectedChapter && (
        <div className="space-y-6">
          {/* Breadcrumb Navigation Bar */}
          <AnimatedView>
            <div className="p-4 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs card-ambient-glow">
              <div className="flex flex-wrap items-center gap-2 text-[var(--text-secondary)] font-medium">
                <span className="text-[var(--text-heading)] font-bold">{selectedCourse.titleBn || selectedCourse.title}</span>
                <ChevronRight className="w-3.5 h-3.5" />
                <span>{selectedSubject.titleBn || selectedSubject.title}</span>
                <ChevronRight className="w-3.5 h-3.5" />
                <span className="text-[var(--brand-primary)] font-bold">{selectedChapter.titleBn || selectedChapter.title}</span>
              </div>

              <button
                onClick={() => setSelectedChapterId('')}
                className="text-xs text-[var(--brand-primary)] font-bold hover:underline cursor-pointer flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>অন্য অধ্যায় সিলেক্ট করুন</span>
              </button>
            </div>
          </AnimatedView>

          {/* CHAPTER QUIZ SETTINGS & AVAILABILITY CARD */}
          <AnimatedView staggerIndex={1}>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-5 shadow-sm">
            <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 pb-4 border-b border-[var(--border-color)]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="nx-h3 text-[var(--text-heading)] break-words">
                    {selectedChapter.titleBn || selectedChapter.title} — কুইজ ব্যাংক
                  </h3>
                  
                  {/* Availability Badge */}
                  {chapterSettings?.status === 'active' ? (
                    <span className="px-2.5 py-0.5 rounded-md text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 whitespace-nowrap">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> কুইজ সক্রিয়
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-md text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center gap-1.5 whitespace-nowrap">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" /> কুইজ নিষ্ক্রিয়
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                  এই অধ্যায়ের সকল প্রশ্ন সরাসরি স্টুডেন্ট অ্যাপের চ্যাপ্টার কুইজে ব্যবহৃত হবে। এখানে কুইজের প্রাপ্যতা ও সময় নিয়ন্ত্রণ করুন।
                </p>
              </div>

              {/* Chapter Quiz Control Actions */}
              <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                {/* Toggle Availability Switch */}
                <button
                  onClick={handleToggleChapterAvailability}
                  disabled={isSavingSettings}
                  className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer shadow-xs ${
                    chapterSettings?.status === 'active'
                      ? 'bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  }`}
                  title="শিক্ষার্থীদের জন্য কুইজটি সক্রিয় বা নিষ্ক্রিয় করুন"
                >
                  {isSavingSettings ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : chapterSettings?.status === 'active' ? (
                    <ToggleRight className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                  ) : (
                    <ToggleLeft className="w-4 h-4 text-white" />
                  )}
                  <span>
                    {chapterSettings?.status === 'active' ? 'কুইজ নিষ্ক্রিয় করুন' : 'কুইজ সক্রিয় করুন'}
                  </span>
                </button>

                {/* Time Limit Selector */}
                <div className="flex items-center gap-1.5 bg-[var(--surface-primary)] border border-[var(--border-color)] px-3 py-1.5 rounded-xl text-xs font-medium">
                  <Clock className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <span className="text-[var(--text-secondary)]">সময়:</span>
                  <select
                    value={chapterSettings?.timeLimitMinutes || 10}
                    onChange={(e) => handleUpdateTimeLimit(Number(e.target.value))}
                    disabled={isSavingSettings}
                    className="bg-transparent text-[var(--text-heading)] font-bold text-xs focus:outline-none cursor-pointer"
                  >
                    <option value={5}>৫ মিনিট</option>
                    <option value={10}>১০ মিনিট</option>
                    <option value={15}>১৫ মিনিট</option>
                    <option value={20}>২০ মিনিট</option>
                    <option value={25}>২৫ মিনিট</option>
                    <option value={30}>৩০ মিনিট</option>
                  </select>
                </div>

                {/* Action Buttons */}
                <button
                  onClick={openAddModal}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-2 shadow-sm transition-all cursor-pointer active:scale-95"
                >
                  <Plus className="w-4 h-4" />
                  <span>+ Add New MCQ</span>
                </button>

                <button
                  onClick={() => setIsImportModalOpen(true)}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-2 shadow-sm transition-all cursor-pointer active:scale-95"
                  title="AI Question Converter প্রম্পট ও JSON ইমপোর্ট ওয়ার্কফ্লো খুলুন"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>AI Converter / Import JSON</span>
                </button>
              </div>
            </div>

            {/* Lecture Filter & Lecture-Level Question Selector */}
            {chapterLectures.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                <div className="flex items-center gap-2 font-bold text-[var(--text-heading)]">
                  <Video className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                  <span>Lecture Filter / Assignment ({chapterLectures.length} Lectures):</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedLectureId}
                    onChange={(e) => setSelectedLectureId(e.target.value)}
                    className="px-3 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-heading)] cursor-pointer"
                  >
                    <option value="">All Questions in Chapter ({questions.length})</option>
                    {chapterLectures.map((lec, idx) => {
                      const lecCount = questions.filter((q) => (q.lectureId || '').trim() === lec.id).length;
                      return (
                        <option key={lec.id} value={lec.id}>
                          L{idx + 1}: {lec.titleBn || lec.title} ({lecCount} MCQs)
                        </option>
                      );
                    })}
                  </select>
                  {selectedLecture && (
                    <button
                      type="button"
                      onClick={() => setIsImportModalOpen(true)}
                      className="px-3 py-1.5 rounded-xl bg-indigo-600/15 text-indigo-600 dark:text-indigo-400 border border-indigo-500/25 font-bold hover:bg-indigo-600/25 cursor-pointer"
                    >
                      Upload to This Lecture
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Question Bank Statistics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-center justify-between card-ambient-glow">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">মোট প্রশ্ন</div>
                  <div className="text-lg font-bold text-[var(--text-heading)] mt-0.5">{totalCount} MCQs</div>
                </div>
                <div className="w-9 h-9 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center">
                  <HelpCircle className="w-5 h-5" />
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-center justify-between card-ambient-glow">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">সক্রিয় প্রশ্ন</div>
                  <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">{activeCount} MCQs</div>
                </div>
                <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-center justify-between card-ambient-glow">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">নিষ্ক্রিয় প্রশ্ন</div>
                  <div className="text-lg font-bold text-rose-500 mt-0.5">{inactiveCount} MCQs</div>
                </div>
                <div className="w-9 h-9 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center">
                  <AlertCircle className="w-5 h-5" />
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-center justify-between card-ambient-glow">
                <div>
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">ম্যানুয়াল/ইমপোর্টেড</div>
                  <div className="text-lg font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">{manualCount} MCQs</div>
                </div>
                <div className="w-9 h-9 rounded-xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center">
                  <Plus className="w-5 h-5" />
                </div>
              </div>
            </div>
            </div>
          </AnimatedView>

          {/* QUESTIONS LIST AREA */}
          <div className="space-y-4">
            <AnimatedView>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-[var(--surface-primary)] p-3.5 rounded-2xl border border-[var(--border-color)] card-ambient-glow">
              <div className="flex flex-wrap items-center gap-3">
                <h4 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
                  <span>চ্যাপ্টার প্রশ্ন সমূহ ({filteredQuestions.length})</span>
                  {isLoadingQuestions && <Loader2 className="w-4 h-4 animate-spin text-[var(--brand-primary)]" />}
                </h4>

                {filteredQuestions.length > 0 && (
                  <label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-heading)] cursor-pointer select-none pl-3 border-l border-[var(--border-color)]">
                    <input
                      type="checkbox"
                      checked={isAllSelected}
                      onChange={toggleSelectAll}
                      className="w-4 h-4 rounded border-[var(--border-color)] text-[var(--brand-primary)] focus:ring-[var(--brand-primary)] cursor-pointer"
                    />
                    <span>Select All</span>
                  </label>
                )}
              </div>

              {/* Filters & Search Toolbar */}
              <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
                {/* Search in questions */}
                <div className="relative flex-1 sm:flex-initial min-w-[160px] sm:w-52">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="প্রশ্ন খুঁজুন..."
                    value={questionSearch}
                    onChange={(e) => setQuestionSearch(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 rounded-xl text-xs bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                  />
                </div>

                {/* Status Filter */}
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  className="px-3 py-2 rounded-xl text-xs bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] font-semibold cursor-pointer focus:outline-none"
                >
                  <option value="all">সব প্রশ্ন ({questions.length})</option>
                  <option value="active">সক্রিয় ({activeCount})</option>
                  <option value="inactive">নিষ্ক্রিয় ({inactiveCount})</option>
                  <option value="missing_answer">
                    উত্তর নেই / Draft ({questions.filter((q) => q.correctAnswer === null || q.answerMissing).length})
                  </option>
                </select>

                {/* Bulk delete action */}
                {selectedQuestionIds.length > 0 && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[var(--brand-primary)] bg-[var(--brand-primary)]/10 px-2.5 py-1 rounded-lg border border-[var(--brand-primary)]/20">
                      {selectedQuestionIds.length} সিলেক্টেড
                    </span>
                    <button
                      onClick={() => setIsBulkDeleteModalOpen(true)}
                      className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs active:scale-95"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>ডিলিট করুন ({selectedQuestionIds.length})</span>
                    </button>
                  </div>
                )}

                <button
                  onClick={loadChapterData}
                  className="text-xs text-[var(--brand-primary)] font-bold flex items-center gap-1 hover:underline cursor-pointer ml-auto sm:ml-0"
                  title="রিফ্রেশ করুন"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>রিফ্রেশ</span>
                </button>
              </div>
              </div>
            </AnimatedView>

            {isLoadingQuestions ? (
              <div className="p-12 text-center text-xs text-[var(--text-secondary)] space-y-3">
                <Loader2 className="w-8 h-8 animate-spin text-[var(--brand-primary)] mx-auto" />
                <div>চ্যাপ্টারের কুইজ প্রশ্ন ব্যাংক লোড হচ্ছে...</div>
              </div>
            ) : filteredQuestions.length === 0 ? (
              <AnimatedView>
                <div className="p-12 rounded-3xl border border-dashed border-[var(--border-color)] bg-[var(--surface-primary)] text-center space-y-3 card-ambient-glow">
                  <div className="w-12 h-12 rounded-2xl bg-blue-500/10 text-blue-500 flex items-center justify-center mx-auto">
                    <HelpCircle className="w-6 h-6" />
                  </div>
                  <h4 className="text-sm font-bold text-[var(--text-heading)]">
                    {questions.length === 0
                      ? 'এই অধ্যায়ে এখনো কোনো কুইজ প্রশ্ন তৈরি করা হয়নি'
                      : 'ফিল্টারে কোনো প্রশ্ন পাওয়া যায়নি'}
                  </h4>
                  <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                    চ্যাপ্টারের জন্য সরাসরি MCQ তৈরি করতে "+ Add New MCQ" এ ক্লিক করুন অথবা JSON ফাইল থেকে প্রশ্ন ইমপোর্ট করতে "Import MCQ JSON" ব্যবহার করুন।
                  </p>
                  <div className="flex flex-wrap justify-center gap-2 pt-2">
                    <button
                      onClick={openAddModal}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>+ Add New MCQ</span>
                    </button>
                    <button
                      onClick={() => setIsImportModalOpen(true)}
                      className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-4 h-4" />
                      <span>Import MCQ JSON</span>
                    </button>
                  </div>
                </div>
              </AnimatedView>
            ) : (
              <div className="space-y-4">
                {filteredQuestions.map((q, index) => {
                  const isActive = q.status !== 'inactive';

                  return (
                    <AnimatedView key={q.id || index} staggerIndex={Math.min(index, 6)}>
                      <div
                        className="p-5 rounded-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-4 shadow-xs hover:border-[var(--brand-primary)]/30 transition-all card-ambient-glow"
                      >
                      {/* Question Top Row */}
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={selectedQuestionIds.includes(q.id)}
                            onChange={() => toggleSelectQuestion(q.id)}
                            className="w-4 h-4 mt-1.5 rounded border-[var(--border-color)] text-[var(--brand-primary)] focus:ring-[var(--brand-primary)] cursor-pointer shrink-0"
                          />
                          <span className="w-7 h-7 rounded-xl bg-[var(--brand-primary)]/10 text-[var(--brand-primary)] font-bold text-xs flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                            {index + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <h5 className="text-sm font-bold text-[var(--text-heading)] leading-snug break-words">
                              {q.question}
                            </h5>
                            <div className="flex flex-wrap items-center gap-2 mt-1.5">
                              {/* Status Badge with Quick Toggle */}
                              <button
                                onClick={() => handleQuickToggleQuestionStatus(q)}
                                className={`px-2 py-0.5 rounded-full text-[11px] font-bold border transition-all cursor-pointer flex items-center gap-1 ${
                                  isActive
                                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/20'
                                    : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20 hover:bg-rose-500/20'
                                }`}
                                title="ক্লিক করে সক্রিয়/নিষ্ক্রিয় করুন"
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${isActive ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                                <span>{isActive ? 'সক্রিয় (Active)' : 'নিষ্ক্রিয় (Inactive)'}</span>
                              </button>

                              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                                {q.source === 'json_import' ? 'JSON / AI Converter' : 'Manual MCQ'}
                              </span>

                              {q.externalQuestionId && (
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
                                  {q.externalQuestionId}
                                </span>
                              )}

                              {(q.correctAnswer === null || q.answerMissing) && (
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                                  Missing Answer (Draft)
                                </span>
                              )}

                              {q.lectureId && lectureTitleMap[q.lectureId] && (
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]">
                                  Lecture: {lectureTitleMap[q.lectureId]}
                                </span>
                              )}

                              {q.createdBy && (
                                <span className="text-[11px] text-[var(--text-muted)]">
                                  by {q.createdBy}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* MCQ Edit / Delete Actions */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => openEditModal(q)}
                            className="p-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-amber-500/10 hover:text-amber-600 text-[var(--text-secondary)] border border-[var(--border-color)] transition-all cursor-pointer"
                            title="এডিট করুন"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setDeletingQuestion(q)}
                            className="p-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-rose-500/10 hover:text-rose-600 text-[var(--text-secondary)] border border-[var(--border-color)] transition-all cursor-pointer"
                            title="মুছে ফেলুন"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Options Grid (4 Options) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        {q.options.map((opt, optIdx) => {
                          const isCorrect = q.correctAnswer === optIdx;
                          const optLabel = ['A', 'B', 'C', 'D'][optIdx] || `${optIdx + 1}`;

                          return (
                            <div
                              key={optIdx}
                              className={`p-3 rounded-2xl border text-xs flex items-center gap-2.5 font-medium transition-all ${
                                isCorrect
                                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-bold'
                                  : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-primary)]'
                              }`}
                            >
                              <span
                                className={`w-5 h-5 rounded-lg text-[11px] font-bold flex items-center justify-center shrink-0 ${
                                  isCorrect
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)]'
                                }`}
                              >
                                {optLabel}
                              </span>
                              <span className="flex-1">{opt}</span>
                              {isCorrect && <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />}
                            </div>
                          );
                        })}
                      </div>

                      {/* Explanation / Solution Box */}
                      {q.explanation && (
                        <div className="p-3.5 rounded-2xl bg-blue-500/5 border border-blue-500/20 text-xs space-y-1">
                          <div className="font-bold text-blue-600 dark:text-blue-400 text-[11px] flex items-center gap-1.5">
                            <Info className="w-3.5 h-3.5" />
                            <span>ব্যাখ্যা / সমাধান (Explanation):</span>
                          </div>
                          <p className="text-[var(--text-secondary)] leading-relaxed">
                            {q.explanation}
                          </p>
                        </div>
                      )}
                      </div>
                    </AnimatedView>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ADD / EDIT MCQ MODAL */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-xl w-full p-6 space-y-5 shadow-2xl max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2">
                <HelpCircle className="w-5 h-5 text-[var(--brand-primary)]" />
                <div>
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    {editingQuestion ? 'চ্যাপ্টার MCQ এডিট করুন' : 'নতুন চ্যাপ্টার MCQ যোগ করুন'}
                  </h3>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {selectedChapter?.titleBn || selectedChapter?.title}
                  </p>
                </div>
              </div>
              <button
                onClick={resetForm}
                className="p-1.5 rounded-xl hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveQuestion} className="space-y-4 text-xs">
              {/* Question Text */}
              <div className="space-y-1.5">
                <label className="font-bold text-[var(--text-heading)]">
                  প্রশ্নটি লিখুন (Question) <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="যেমন: নিচের কোনটি সঠিক তথ্য?"
                  value={formQuestion}
                  onChange={(e) => setFormQuestion(e.target.value)}
                  className="w-full p-3 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                />
              </div>

              {/* 4 Options */}
              <div className="space-y-2">
                <label className="font-bold text-[var(--text-heading)]">
                  অপশনসমূহ (Options) <span className="text-rose-500">*</span>
                </label>
                {(['A', 'B', 'C', 'D'] as const).map((label, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] font-bold text-xs flex items-center justify-center shrink-0">
                      {label}
                    </span>
                    <input
                      type="text"
                      required
                      placeholder={`অপশন ${label} লিখুন...`}
                      value={formOptions[idx]}
                      onChange={(e) => {
                        const next = [...formOptions] as [string, string, string, string];
                        next[idx] = e.target.value;
                        setFormOptions(next);
                      }}
                      className="flex-1 p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                    />
                  </div>
                ))}
              </div>

              {/* Optional Lecture Binding */}
              {chapterLectures.length > 0 && (
                <div className="space-y-1.5">
                  <label className="font-bold text-[var(--text-heading)]">
                    লেকচার নির্বাচন করুন (Optional Lecture Assignment)
                  </label>
                  <select
                    value={formLectureId}
                    onChange={(e) => setFormLectureId(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)]"
                  >
                    <option value="">-- Chapter-level only (No specific Lecture) --</option>
                    {chapterLectures.map((lec, idx) => (
                      <option key={lec.id} value={lec.id}>
                        L{idx + 1}: {lec.titleBn || lec.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Correct Answer Selection */}
              <div className="space-y-1.5">
                <label className="font-bold text-[var(--text-heading)]">
                  সঠিক উত্তর নির্বাচন করুন (Correct Answer)
                </label>
                <div className="grid grid-cols-5 gap-2">
                  {(['A', 'B', 'C', 'D'] as const).map((label, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setFormCorrectAnswer(idx)}
                      className={`p-2.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                        formCorrectAnswer === idx
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-secondary)] hover:border-[var(--brand-primary)]'
                      }`}
                    >
                      Option {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setFormCorrectAnswer(null);
                      setFormStatus('inactive');
                    }}
                    className={`p-2.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      formCorrectAnswer === null
                        ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                        : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-secondary)] hover:border-amber-500'
                    }`}
                  >
                    Null (Draft)
                  </button>
                </div>
              </div>

              {/* Status Selection */}
              <div className="space-y-1.5">
                <label className="font-bold text-[var(--text-heading)]">
                  প্রশ্নের স্ট্যাটাস (Status)
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={formCorrectAnswer === null}
                    onClick={() => setFormStatus('active')}
                    className={`p-2.5 rounded-xl border text-xs font-bold transition-all cursor-pointer disabled:opacity-45 ${
                      formStatus === 'active' && formCorrectAnswer !== null
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                        : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-secondary)]'
                    }`}
                  >
                    সক্রিয় (Active)
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormStatus('inactive')}
                    className={`p-2.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      formStatus === 'inactive' || formCorrectAnswer === null
                        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30'
                        : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-secondary)]'
                    }`}
                  >
                    নিষ্ক্রিয় (Inactive)
                  </button>
                </div>
              </div>

              {/* Explanation / Solution */}
              <div className="space-y-1.5">
                <label className="font-bold text-[var(--text-heading)]">
                  ব্যাখ্যা ও সমাধান (Explanation / Solution — Optional)
                </label>
                <textarea
                  rows={2}
                  placeholder="শিক্ষার্থীদের বিস্তারিত বোঝানোর জন্য সমাধান লিখুন (ঐচ্ছিক)..."
                  value={formExplanation}
                  onChange={(e) => setFormExplanation(e.target.value)}
                  className="w-full p-3 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                />
              </div>

              {/* Modal Buttons */}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:bg-[var(--surface-primary)] font-semibold cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 rounded-xl bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)] text-white font-bold flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{editingQuestion ? 'আপডেট করুন' : 'সেভ করুন'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SINGLE DELETE CONFIRMATION MODAL */}
      {deletingQuestion && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl text-center max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="nx-h3 text-[var(--text-heading)]">
              MCQ টি মুছে ফেলতে চান?
            </h3>
            <p className="text-xs text-[var(--text-secondary)] line-clamp-2">
              "{deletingQuestion.question}"
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                onClick={() => setDeletingQuestion(null)}
                className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-primary)] font-semibold text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                onClick={handleDeleteQuestion}
                disabled={isDeleting}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>হ্যাঁ, নিশ্চিত মুছে ফেলুন</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BULK DELETE CONFIRMATION MODAL */}
      {isBulkDeleteModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl text-center max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="nx-h3 text-[var(--text-heading)]">
              {selectedQuestionIds.length} টি প্রশ্ন মুছে ফেলতে চান?
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              সিলেক্ট করা {selectedQuestionIds.length} টি প্রশ্ন এই চ্যাপ্টার থেকে স্থায়ীভাবে মুছে যাবে।
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                onClick={() => setIsBulkDeleteModalOpen(false)}
                disabled={isBulkDeleting}
                className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-primary)] font-semibold text-xs cursor-pointer disabled:opacity-50"
              >
                বাতিল
              </button>
              <button
                onClick={handleBulkDelete}
                disabled={isBulkDeleting}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isBulkDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>হ্যাঁ, মুছে ফেলুন</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IMPORT MCQ JSON / AI QUESTION CONVERTER MODAL */}
      {isImportModalOpen && selectedCourse && selectedSubject && selectedChapter && (
        <AdminImportMcqModal
          isOpen={isImportModalOpen}
          onClose={() => setIsImportModalOpen(false)}
          course={selectedCourse}
          subject={selectedSubject}
          chapter={selectedChapter}
          lecture={selectedLecture}
          currentUserEmail={currentUser?.email || 'Admin'}
          onImportSuccess={() => {
            loadChapterData();
          }}
        />
      )}
    </div>
  );
};
