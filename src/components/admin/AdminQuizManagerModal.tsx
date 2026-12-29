import React, { useEffect, useMemo, useState } from 'react';
import { Chapter, ClassItem, Course, QuizQuestion, Subject } from '../../types';
import {
  addQuizQuestion,
  deleteQuizQuestion,
  getQuizQuestionsByChapter,
  getQuizQuestionsByLecture,
  updateQuizQuestion,
} from '../../lib/quizService';
import { AdminImportMcqModal } from './AdminImportMcqModal';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Edit2,
  HelpCircle,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

interface AdminQuizManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  courseId: string;
  courseTitle?: string;
  subjectId: string;
  subjectTitle?: string;
  chapterId?: string;
  chapterTitle?: string;
  lecture?: ClassItem | null;
  createdBy?: string;
  onOpenAiGenerator?: () => void;
}

export const AdminQuizManagerModal: React.FC<AdminQuizManagerModalProps> = ({
  isOpen,
  onClose,
  courseId,
  courseTitle = '',
  subjectId,
  subjectTitle = '',
  chapterId = '',
  chapterTitle = '',
  lecture = null,
  createdBy = 'Admin',
  onOpenAiGenerator,
}) => {
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);

  // Edit / Add Form State
  const [editingQuestion, setEditingQuestion] = useState<QuizQuestion | null>(null);
  const [isAddingNew, setIsAddingNew] = useState<boolean>(false);

  const [formQuestionText, setFormQuestionText] = useState<string>('');
  const [formOptions, setFormOptions] = useState<[string, string, string, string]>(['', '', '', '']);
  const [formCorrectAnswer, setFormCorrectAnswer] = useState<number | null>(0);
  const [formExplanation, setFormExplanation] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const [deletingQuestion, setDeletingQuestion] = useState<QuizQuestion | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const loadQuestions = async () => {
    if (!lecture && !chapterId) return;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      if (lecture) {
        const list = await getQuizQuestionsByLecture(courseId, subjectId, lecture.id);
        setQuestions(list);
      } else if (chapterId) {
        const list = await getQuizQuestionsByChapter(courseId, subjectId, chapterId);
        setQuestions(list);
      }
    } catch (err: any) {
      console.error('[AdminQuizManagerModal] Error loading questions:', err);
      setErrorMessage('কুইজ প্রশ্নগুলো লোড করতে ব্যর্থ হয়েছে।');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && (lecture || chapterId)) {
      loadQuestions();
      resetForm();
    }
  }, [isOpen, lecture?.id, chapterId]);

  const filteredQuestions = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return questions;
    return questions.filter(
      (q) =>
        q.question.toLowerCase().includes(term) ||
        q.options.some((opt) => opt.toLowerCase().includes(term)) ||
        (q.externalQuestionId && q.externalQuestionId.toLowerCase().includes(term))
    );
  }, [questions, searchTerm]);

  if (!isOpen || (!lecture && !chapterId)) return null;

  const resetForm = () => {
    setEditingQuestion(null);
    setIsAddingNew(false);
    setFormQuestionText('');
    setFormOptions(['', '', '', '']);
    setFormCorrectAnswer(0);
    setFormExplanation('');
    setErrorMessage(null);
  };

  const startEdit = (q: QuizQuestion) => {
    setEditingQuestion(q);
    setIsAddingNew(false);
    setFormQuestionText(q.question);
    setFormOptions([
      q.options[0] || '',
      q.options[1] || '',
      q.options[2] || '',
      q.options[3] || '',
    ]);
    setFormCorrectAnswer(q.correctAnswer);
    setFormExplanation(q.explanation || '');
    setErrorMessage(null);
  };

  const startAddNew = () => {
    setEditingQuestion(null);
    setIsAddingNew(true);
    setFormQuestionText('');
    setFormOptions(['', '', '', '']);
    setFormCorrectAnswer(0);
    setFormExplanation('');
    setErrorMessage(null);
  };

  const handleOptionChange = (index: number, val: string) => {
    const updated = [...formOptions] as [string, string, string, string];
    updated[index] = val;
    setFormOptions(updated);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!formQuestionText.trim()) {
      setErrorMessage('প্রশ্নের টেক্সট ফাঁকা রাখা যাবে না।');
      return;
    }
    if (formOptions.some((opt) => !opt.trim())) {
      setErrorMessage('সবগুলো ৪টি অপশন পূরণ করা আবশ্যক।');
      return;
    }

    setIsSaving(true);
    const resolvedChapterId = (chapterId || lecture?.chapterId || '').trim();
    const resolvedLectureId = lecture?.id?.trim() || '';

    try {
      if (editingQuestion) {
        const res = await updateQuizQuestion(
          editingQuestion.id,
          {
            question: formQuestionText.trim(),
            options: formOptions.map((o) => o.trim()),
            correctAnswer: formCorrectAnswer,
            answerMissing: formCorrectAnswer === null,
            explanation: formExplanation.trim(),
            status: formCorrectAnswer === null ? 'inactive' : 'active',
            isActive: formCorrectAnswer !== null,
            courseId,
            subjectId,
            lectureId: resolvedLectureId,
            chapterId: resolvedChapterId,
          },
          {
            courseId,
            subjectId,
            ...(resolvedLectureId ? { lectureId: resolvedLectureId } : {}),
          }
        );

        if (!res.success) {
          setErrorMessage(res.error || 'প্রশ্ন আপডেট করতে ব্যর্থ হয়েছে।');
        } else {
          setSuccessMessage('প্রশ্নটি সফলভাবে আপডেট করা হয়েছে।');
          resetForm();
          await loadQuestions();
        }
      } else if (isAddingNew) {
        const res = await addQuizQuestion({
          courseId,
          subjectId,
          chapterId: resolvedChapterId,
          lectureId: resolvedLectureId,
          question: formQuestionText.trim(),
          options: formOptions.map((o) => o.trim()),
          correctAnswer: formCorrectAnswer,
          answerMissing: formCorrectAnswer === null,
          explanation: formExplanation.trim(),
          status: formCorrectAnswer === null ? 'inactive' : 'active',
          isActive: formCorrectAnswer !== null,
          createdBy,
          source: 'manual',
        });

        if (!res.success) {
          setErrorMessage(res.error || 'নতুন প্রশ্ন যুক্ত করতে ব্যর্থ হয়েছে।');
        } else {
          setSuccessMessage('নতুন কুইজ প্রশ্ন সফলভাবে যোগ করা হয়েছে।');
          resetForm();
          await loadQuestions();
        }
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'প্রশ্ন সংরক্ষণ করার সময় ত্রুটি ঘটেছে।');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingQuestion) return;
    setIsDeleting(true);
    setErrorMessage(null);
    try {
      const res = await deleteQuizQuestion(
        deletingQuestion.id,
        lecture ? lecture.id : { courseId, subjectId, chapterId }
      );
      if (!res.success) {
        setErrorMessage(res.error || 'প্রশ্ন মুছে ফেলতে ব্যর্থ হয়েছে।');
      } else {
        setSuccessMessage('কুইজ প্রশ্নটি সফলভাবে ডিলিট করা হয়েছে।');
        setDeletingQuestion(null);
        await loadQuestions();
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'প্রশ্ন ডিলিট করার সময় ত্রুটি ঘটেছে।');
    } finally {
      setIsDeleting(false);
    }
  };

  const syntheticCourse = {
    id: courseId,
    title: courseTitle || courseId,
  };

  const syntheticSubject = {
    id: subjectId,
    title: subjectTitle || subjectId,
  };

  const syntheticChapter = {
    id: chapterId || lecture?.chapterId || '',
    title: chapterTitle || 'Chapter',
    classes: lecture ? [lecture] : [],
    lectures: lecture ? [lecture] : [],
  };

  const answeredCount = questions.filter((q) => typeof q.correctAnswer === 'number').length;
  const missingAnsCount = questions.length - answeredCount;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-xs overflow-hidden overscroll-none">
      <div className="w-full max-w-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-[var(--border-color)] bg-[var(--surface-secondary)]/50 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center border border-blue-500/30 shrink-0">
              <HelpCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[var(--text-heading)] truncate">
                Lecture Question Manager
              </h3>
              <p className="text-xs text-[var(--text-secondary)] truncate">
                ম্যানুয়াল MCQ, AI Question Converter ও JSON ইমপোর্ট
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Hierarchy & Count Bar */}
        <div className="px-5 py-3 bg-[var(--surface-secondary)]/30 border-b border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-1.5 font-medium text-[var(--text-secondary)]">
            <span className="text-[var(--text-heading)] font-semibold">{courseTitle || courseId}</span>
            <span>→</span>
            <span>{subjectTitle || subjectId}</span>
            {chapterTitle && (
              <>
                <span>→</span>
                <span>{chapterTitle}</span>
              </>
            )}
            {lecture && (
              <>
                <span>→</span>
                <span className="text-[var(--brand-primary)] font-bold">
                  {lecture.titleBn || lecture.title}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 text-[11px] font-bold">
              {questions.length} Questions
            </span>
            {missingAnsCount > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 text-[11px] font-bold">
                {missingAnsCount} Missing Ans
              </span>
            )}
            <button
              type="button"
              onClick={loadQuestions}
              disabled={isLoading}
              className="p-1 text-[var(--text-muted)] hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
              title="Refresh questions list"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Status Messages */}
        {(errorMessage || successMessage) && (
          <div className="px-5 pt-3 shrink-0">
            {errorMessage && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-700 dark:text-red-300 text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                  <span>{errorMessage}</span>
                </div>
                <button type="button" onClick={() => setErrorMessage(null)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {successMessage && (
              <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
                  <span>{successMessage}</span>
                </div>
                <button type="button" onClick={() => setSuccessMessage(null)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {editingQuestion || isAddingNew ? (
            <div className="p-4 sm:p-5 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--brand-primary)]/40 space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
                <h4 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
                  {editingQuestion ? (
                    <>
                      <Edit2 className="w-4 h-4 text-[var(--brand-primary)]" />
                      <span>কুইজ প্রশ্ন এডিট করুন</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4 text-emerald-500" />
                      <span>নতুন কুইজ প্রশ্ন যোগ করুন</span>
                    </>
                  )}
                </h4>
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  বাতিল করুন
                </button>
              </div>

              <form onSubmit={handleSaveForm} className="space-y-4 text-xs">
                <div className="space-y-1">
                  <label className="block font-bold text-[var(--text-heading)]">
                    প্রশ্ন (Question Text) *
                  </label>
                  <textarea
                    rows={2}
                    value={formQuestionText}
                    onChange={(e) => setFormQuestionText(e.target.value)}
                    placeholder="প্রশ্নটি এখানে লিখুন..."
                    className="w-full p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)] font-medium"
                    required
                  />
                </div>

                <div className="space-y-2">
                  <label className="block font-bold text-[var(--text-heading)]">
                    ৪টি অপশন (A–D) ও সঠিক উত্তর নির্বাচন *
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {[0, 1, 2, 3].map((optIdx) => {
                      const labels = ['A', 'B', 'C', 'D'];
                      const isCorrect = formCorrectAnswer === optIdx;
                      return (
                        <div
                          key={optIdx}
                          className={`p-2.5 rounded-xl border transition-all flex items-center gap-2 ${
                            isCorrect
                              ? 'bg-emerald-500/10 border-emerald-500/40'
                              : 'bg-[var(--surface-primary)] border-[var(--border-color)]'
                          }`}
                        >
                          <input
                            type="radio"
                            name="correctAnswerSelect"
                            checked={isCorrect}
                            onChange={() => setFormCorrectAnswer(optIdx)}
                            className="w-4 h-4 text-emerald-600 cursor-pointer shrink-0"
                          />
                          <span className="font-bold text-[var(--text-muted)] shrink-0">
                            {labels[optIdx]}.
                          </span>
                          <input
                            type="text"
                            value={formOptions[optIdx]}
                            onChange={(e) => handleOptionChange(optIdx, e.target.value)}
                            placeholder={`অপশন ${labels[optIdx]}`}
                            className="w-full bg-transparent border-none text-[var(--text-primary)] text-xs font-medium focus:outline-none"
                            required
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block font-bold text-[var(--text-heading)]">
                    ব্যাখ্যা / সমাধান (Explanation - Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={formExplanation}
                    onChange={(e) => setFormExplanation(e.target.value)}
                    placeholder="ব্যাখ্যা বা সমাধান লিখুন (ঐচ্ছিক)..."
                    className="w-full p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)] font-medium"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-color)]">
                  <button
                    type="button"
                    onClick={resetForm}
                    disabled={isSaving}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                  >
                    বাতিল
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-[var(--brand-primary)] hover:opacity-90 disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                  >
                    {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{editingQuestion ? 'আপডেট সেভ করুন' : 'প্রশ্ন যোগ করুন'}</span>
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={startAddNew}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Plus className="w-4 h-4" />
                  <span>+ Add Manual MCQ</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsImportModalOpen(true)}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <Upload className="w-4 h-4" />
                  <span>AI Converter / Import JSON</span>
                </button>
              </div>

              {onOpenAiGenerator && (
                <button
                  type="button"
                  onClick={onOpenAiGenerator}
                  className="px-3 py-2 rounded-xl text-xs font-bold text-purple-600 dark:text-purple-400 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-purple-500" />
                  <span>Slide AI Quiz</span>
                </button>
              )}
            </div>
          )}

          {/* Search Bar inside Lecture Questions */}
          {questions.length > 0 && !editingQuestion && !isAddingNew && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="লেকচারের প্রশ্ন খুঁজুন..."
                className="w-full pl-8 pr-3 py-2 rounded-xl text-xs bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none"
              />
            </div>
          )}

          {/* Delete Confirm */}
          {deletingQuestion && (
            <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                <div>
                  <h5 className="font-bold text-red-700 dark:text-red-300 text-xs">
                    এই quiz question টি delete করতে চান?
                  </h5>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                    "{deletingQuestion.question}"
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeletingQuestion(null)}
                  disabled={isDeleting}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={isDeleting}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 cursor-pointer flex items-center gap-1"
                >
                  {isDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  <span>হ্যাঁ, ডিলিট করুন</span>
                </button>
              </div>
            </div>
          )}

          {/* Question List */}
          {isLoading ? (
            <div className="py-12 text-center space-y-3">
              <Loader2 className="w-8 h-8 animate-spin mx-auto text-[var(--brand-primary)]" />
              <p className="text-xs text-[var(--text-secondary)] font-medium">কুইজ প্রশ্ন লোড করা হচ্ছে...</p>
            </div>
          ) : filteredQuestions.length === 0 ? (
            <div className="py-10 px-4 text-center border-2 border-dashed border-[var(--border-color)] rounded-2xl space-y-3">
              <HelpCircle className="w-10 h-10 mx-auto text-[var(--text-muted)] opacity-50" />
              <div className="space-y-1">
                <h5 className="font-bold text-sm text-[var(--text-heading)]">
                  {questions.length === 0 ? 'এই লেকচারে এখনো কোনো প্রশ্ন নেই' : 'সার্চে কোনো প্রশ্ন মেলেনি'}
                </h5>
                <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                  ম্যানুয়ালি প্রশ্ন যোগ করুন অথবা "AI Converter / Import JSON" ব্যবহার করে দ্রুত প্রশ্নপত্র আপলোড করুন।
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredQuestions.map((q, qIndex) => {
                const labels = ['A', 'B', 'C', 'D'];
                const hasMissingAns = typeof q.correctAnswer !== 'number';
                return (
                  <div
                    key={q.id || qIndex}
                    className="p-4 rounded-2xl bg-[var(--surface-secondary)]/40 border border-[var(--border-color)] space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2 border-b border-[var(--border-color)]/60 pb-2.5">
                      <div className="flex items-start gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-[var(--brand-primary)]/15 text-[var(--brand-primary)] font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                          {qIndex + 1}
                        </span>
                        <div className="min-w-0 space-y-1">
                          <h5 className="text-xs font-bold text-[var(--text-heading)] leading-snug">
                            {q.question}
                          </h5>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            {q.externalQuestionId && (
                              <span className="px-1.5 py-0.5 rounded bg-[var(--surface-primary)] border border-[var(--border-color)] font-mono font-bold">
                                {q.externalQuestionId}
                              </span>
                            )}
                            {hasMissingAns && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 font-bold">
                                Draft · Missing Answer (Edit to activate)
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEdit(q)}
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-secondary)] transition-colors cursor-pointer"
                          title="প্রশ্ন এডিট করুন"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingQuestion(q)}
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-red-600 hover:bg-red-500/10 transition-colors cursor-pointer"
                          title="প্রশ্ন ডিলিট করুন"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {q.options.map((opt, optIndex) => {
                        const isCorrect = q.correctAnswer === optIndex;
                        return (
                          <div
                            key={optIndex}
                            className={`p-2 rounded-xl border flex items-center justify-between gap-2 ${
                              isCorrect
                                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-800 dark:text-emerald-300 font-bold'
                                : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-primary)] font-medium'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-[var(--text-muted)] font-bold shrink-0">
                                {labels[optIndex] || `${optIndex + 1}`}.
                              </span>
                              <span className="truncate">{opt}</span>
                            </div>
                            {isCorrect && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                          </div>
                        );
                      })}
                    </div>

                    {q.explanation && (
                      <div className="p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)]/80 text-[11px] text-[var(--text-secondary)]">
                        <span className="font-bold text-[var(--text-heading)]">ব্যাখ্যা: </span>
                        {q.explanation}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-[var(--border-color)] bg-[var(--surface-secondary)]/30 flex items-center justify-between text-xs shrink-0">
          <span className="text-[var(--text-muted)]">
            {lecture ? (
              <>
                Lecture ID: <code className="font-mono text-[10px] bg-[var(--surface-secondary)] px-1.5 py-0.5 rounded">{lecture.id}</code>
              </>
            ) : (
              <>Chapter Questions ({questions.length})</>
            )}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl font-bold text-[var(--text-primary)] bg-[var(--surface-secondary)] hover:bg-[var(--surface-secondary)]/80 cursor-pointer"
          >
            বন্ধ করুন
          </button>
        </div>
      </div>

      {isImportModalOpen && (
        <AdminImportMcqModal
          isOpen={isImportModalOpen}
          onClose={() => setIsImportModalOpen(false)}
          course={syntheticCourse}
          subject={syntheticSubject}
          chapter={syntheticChapter}
          lecture={lecture}
          currentUserEmail={createdBy}
          onImportSuccess={() => {
            setSuccessMessage('প্রশ্নগুলো সফলভাবে লেকচারের প্রশ্ন ব্যাংকে যুক্ত হয়েছে।');
            loadQuestions();
          }}
        />
      )}
    </div>
  );
};
