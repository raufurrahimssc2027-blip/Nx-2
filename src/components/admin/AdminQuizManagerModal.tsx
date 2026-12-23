import React, { useState, useEffect } from 'react';
import { ClassItem, QuizQuestion } from '../../types';
import {
  getQuizQuestionsByLecture,
  getQuizQuestionsByChapter,
  addQuizQuestion,
  updateQuizQuestion,
  deleteQuizQuestion,
} from '../../lib/quizService';
import {
  HelpCircle,
  Plus,
  Edit2,
  Trash2,
  CheckCircle2,
  X,
  AlertCircle,
  Loader2,
  Sparkles,
  BookOpen,
  Check,
  RefreshCw,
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

  // Edit / Add Form State
  const [editingQuestion, setEditingQuestion] = useState<QuizQuestion | null>(null);
  const [isAddingNew, setIsAddingNew] = useState<boolean>(false);

  // Form Fields
  const [formQuestionText, setFormQuestionText] = useState<string>('');
  const [formOptions, setFormOptions] = useState<[string, string, string, string]>(['', '', '', '']);
  const [formCorrectAnswer, setFormCorrectAnswer] = useState<number>(0);
  const [formExplanation, setFormExplanation] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Delete Confirm State
  const [deletingQuestion, setDeletingQuestion] = useState<QuizQuestion | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Load questions for selected lecture or chapter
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
    const opts: [string, string, string, string] = [
      q.options[0] || '',
      q.options[1] || '',
      q.options[2] || '',
      q.options[3] || '',
    ];
    setFormOptions(opts);
    setFormCorrectAnswer(q.correctAnswer);
    setFormExplanation(q.explanation);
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

    // Basic Validation
    if (!formQuestionText.trim()) {
      setErrorMessage('প্রশ্নের উত্তর/টেক্সট ফাঁকা রাখা যাবে না।');
      return;
    }
    if (formOptions.some((opt) => !opt.trim())) {
      setErrorMessage('সবকয়টি ৪টি অপশন পূরণ করা আবশ্যক।');
      return;
    }
    if (!formExplanation.trim()) {
      setErrorMessage('প্রশ্নের ব্যাখ্যা/সল্যুশন দেওয়া আবশ্যক।');
      return;
    }

    setIsSaving(true);

    try {
      if (editingQuestion) {
        // Edit Existing Question
        const updates: Partial<QuizQuestion> = {
          question: formQuestionText.trim(),
          options: formOptions.map((o) => o.trim()),
          correctAnswer: formCorrectAnswer,
          explanation: formExplanation.trim(),
          // Preserve Hierarchy strictly
          courseId,
          subjectId,
          lectureId: lecture.id,
          chapterId: chapterId || lecture.chapterId || '',
        };

        const res = await updateQuizQuestion(editingQuestion.id, updates, {
          courseId,
          subjectId,
          lectureId: lecture.id,
        });

        if (!res.success) {
          setErrorMessage(res.error || 'প্রশ্ন আপডেট করতে ব্যর্থ হয়েছে।');
        } else {
          setSuccessMessage('প্রশ্নটি সফলভাবে আপডেট করা হয়েছে।');
          resetForm();
          await loadQuestions();
        }
      } else if (isAddingNew) {
        // Add New Question
        const newPayload = {
          courseId,
          subjectId,
          chapterId: chapterId || lecture?.chapterId || '',
          lectureId: lecture?.id || '',
          question: formQuestionText.trim(),
          options: formOptions.map((o) => o.trim()),
          correctAnswer: formCorrectAnswer,
          explanation: formExplanation.trim(),
          status: 'active' as const,
          isActive: true,
          createdBy,
        };

        const res = await addQuizQuestion(newPayload);

        if (!res.success) {
          setErrorMessage(res.error || 'নতুন প্রশ্ন যুক্ত করতে ব্যর্থ হয়েছে।');
        } else {
          setSuccessMessage('নতুন কুইজ প্রশ্ন সফলভাবে যোগ করা হয়েছে।');
          resetForm();
          await loadQuestions();
        }
      }
    } catch (err: any) {
      console.error('[AdminQuizManagerModal] Error saving question:', err);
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
      console.error('[AdminQuizManagerModal] Error deleting question:', err);
      setErrorMessage(err?.message || 'প্রশ্ন ডিলিট করার সময় ত্রুটি ঘটেছে।');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
      <div className="w-full max-w-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-[var(--border-color)] bg-[var(--surface-secondary)]/50 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400 flex items-center justify-center border border-blue-500/30 shrink-0">
              <HelpCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[var(--text-heading)] truncate">Quiz Questions Manager</h3>
              <p className="text-xs text-[var(--text-secondary)] truncate">লেকচারের কুইজ প্রশ্ন দেখা, সম্পাদনা ও ম্যানেজ করুন</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Selected Hierarchy Breadcrumb Bar */}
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
            <span>→</span>
            <span className="text-[var(--brand-primary)] font-bold">{lecture.titleBn || lecture.title}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 text-[11px] font-bold font-inter">
              {questions.length} Questions
            </span>
            <button
              onClick={loadQuestions}
              disabled={isLoading}
              className="p-1 text-[var(--text-muted)] hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
              title="Refresh questions list"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* System Alert Messages */}
        {(errorMessage || successMessage) && (
          <div className="p-3 px-5 shrink-0">
            {errorMessage && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-700 dark:text-red-300 text-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                  <span>{errorMessage}</span>
                </div>
                <button onClick={() => setErrorMessage(null)} className="p-0.5 hover:opacity-80">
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
                <button onClick={() => setSuccessMessage(null)} className="p-0.5 hover:opacity-80">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Modal Body Scrollable Container */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Add / Edit Form Block */}
          {(editingQuestion || isAddingNew) ? (
            <div className="p-4 sm:p-5 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--brand-primary)]/40 space-y-4 animate-fade-in">
              <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
                <h4 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
                  {editingQuestion ? (
                    <>
                      <Edit2 className="w-4 h-4 text-[var(--brand-primary)]" />
                      কুইজ প্রশ্ন এডিট করুন
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4 text-emerald-500" />
                      নতুন কুইজ প্রশ্ন যোগ করুন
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
                {/* Question Text */}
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

                {/* 4 Options Grid */}
                <div className="space-y-2">
                  <label className="block font-bold text-[var(--text-heading)]">
                    ৪টি অপশন ( Options ) ও সঠিক উত্তর নির্বাচন *
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {[0, 1, 2, 3].map((optIdx) => {
                      const labelPrefixes = ['(ক)', '(খ)', '(গ)', '(ঘ)'];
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
                            className="w-4 h-4 text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                            id={`radio-opt-${optIdx}`}
                          />
                          <span className="font-bold text-[var(--text-muted)] shrink-0 font-inter">
                            {labelPrefixes[optIdx]}
                          </span>
                          <input
                            type="text"
                            value={formOptions[optIdx]}
                            onChange={(e) => handleOptionChange(optIdx, e.target.value)}
                            placeholder={`অপশন ${optIdx + 1}`}
                            className="w-full bg-transparent border-none text-[var(--text-primary)] text-xs font-medium focus:outline-none"
                            required
                          />
                          {isCorrect && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold shrink-0">
                              সঠিক
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Explanation */}
                <div className="space-y-1">
                  <label className="block font-bold text-[var(--text-heading)]">
                    ব্যাখ্যা / সমাধান (Explanation / Solution) *
                  </label>
                  <textarea
                    rows={2}
                    value={formExplanation}
                    onChange={(e) => setFormExplanation(e.target.value)}
                    placeholder="সঠিক উত্তরের বিশদ ব্যাখ্যা প্রদান করুন..."
                    className="w-full p-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)] font-medium"
                    required
                  />
                </div>

                {/* Form Actions */}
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
            /* Action Bar for Adding / AI Triggering */
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={startAddNew}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <Plus className="w-4 h-4" />
                <span>নতুন প্রশ্ন ম্যানুয়ালি যোগ করুন</span>
              </button>

              {onOpenAiGenerator && (
                <button
                  type="button"
                  onClick={onOpenAiGenerator}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold text-purple-600 dark:text-purple-400 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 transition-all flex items-center gap-1.5 cursor-pointer font-inter"
                >
                  <Sparkles className="w-4 h-4 text-purple-500" />
                  <span>AI MCQ Generator</span>
                </button>
              )}
            </div>
          )}

          {/* Delete Confirmation Overlay Modal */}
          {deletingQuestion && (
            <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 space-y-3 animate-fade-in">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                <div>
                  <h5 className="font-bold text-red-700 dark:text-red-300 text-xs">
                    এই quiz question টি delete করতে চান?
                  </h5>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                    "{deletingQuestion.question}" - এই প্রশ্নটি চিরতরে মুছে ফেলা হবে।
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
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

          {/* Loading State */}
          {isLoading ? (
            <div className="py-12 text-center space-y-3">
              <Loader2 className="w-8 h-8 animate-spin mx-auto text-[var(--brand-primary)]" />
              <p className="text-xs text-[var(--text-secondary)] font-medium">কুইজ প্রশ্ন লোড করা হচ্ছে...</p>
            </div>
          ) : questions.length === 0 ? (
            /* Empty State */
            <div className="py-10 px-4 text-center border-2 border-dashed border-[var(--border-color)] rounded-2xl space-y-3">
              <HelpCircle className="w-10 h-10 mx-auto text-[var(--text-muted)] opacity-50" />
              <div className="space-y-1">
                <h5 className="font-bold text-sm text-[var(--text-heading)]">কোনো কুইজ প্রশ্ন পাওয়া যায়নি</h5>
                <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                  এই লেকচারের জন্য এখনো কোনো MCQ প্রশ্ন তৈরি করা হয়নি। আপনি ম্যানুয়ালি প্রশ্ন যোগ করতে পারেন অথবা AI Generator ব্যবহার করতে পারেন।
                </p>
              </div>
            </div>
          ) : (
            /* Questions List */
            <div className="space-y-3">
              {questions.map((q, qIndex) => {
                const labelPrefixes = ['(ক)', '(খ)', '(গ)', '(ঘ)'];
                return (
                  <div
                    key={q.id || qIndex}
                    className="p-4 rounded-2xl bg-[var(--surface-secondary)]/40 border border-[var(--border-color)] hover:border-[var(--border-subtle)] transition-all space-y-3"
                  >
                    {/* Header Row */}
                    <div className="flex items-start justify-between gap-2 border-b border-[var(--border-color)]/60 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-[var(--brand-primary)]/15 text-[var(--brand-primary)] font-bold text-xs flex items-center justify-center font-inter shrink-0">
                          {qIndex + 1}
                        </span>
                        <h5 className="text-xs font-bold text-[var(--text-heading)] leading-snug">
                          {q.question}
                        </h5>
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

                    {/* 4 Options Display */}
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
                              <span className="text-[var(--text-muted)] font-inter shrink-0">
                                {labelPrefixes[optIndex] || `${optIndex + 1}.`}
                              </span>
                              <span className="truncate">{opt}</span>
                            </div>
                            {isCorrect && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold shrink-0 flex items-center gap-1">
                                <Check className="w-3 h-3" />
                                সঠিক উত্তর
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Explanation Display */}
                    {q.explanation && (
                      <div className="p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)]/80 text-[11px] text-[var(--text-secondary)] space-y-0.5">
                        <span className="font-bold text-[var(--text-heading)] block">ব্যাখ্যা / সমাধান:</span>
                        <p className="leading-relaxed">{q.explanation}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-[var(--border-color)] bg-[var(--surface-secondary)]/30 flex items-center justify-between text-xs shrink-0">
          <span className="text-[var(--text-muted)]">
            Selected Lecture ID: <code className="font-mono text-[10px] bg-[var(--surface-secondary)] px-1.5 py-0.5 rounded">{lecture.id}</code>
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
    </div>
  );
};
