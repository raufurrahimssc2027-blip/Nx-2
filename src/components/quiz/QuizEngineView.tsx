import React, { useState, useEffect, useRef } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { QuizStartConfig, QuizQuestion, QuizAttempt } from '../../types';
import { saveQuizAttempt } from '../../lib/quizService';
import { AnimatedView } from '../common/AnimatedView';
import {
  Clock,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Send,
  RotateCcw,
  Sparkles,
  Info,
  X,
  FileText,
  Check,
  Loader2,
} from 'lucide-react';

interface QuizEngineViewProps {
  config: QuizStartConfig;
  allLectureQuestions: QuizQuestion[];
  onComplete: (attempt: QuizAttempt) => void;
  onCancel: () => void;
}

export const QuizEngineView: React.FC<QuizEngineViewProps> = ({
  config,
  allLectureQuestions,
  onComplete,
  onCancel,
}) => {
  const { language } = useLanguage();
  const { currentUser, showToast } = useApp();

  const isPracticeMode = config.mode === 'practice';

  // Storage key for tab-refresh persistence
  const persistenceKey = config.lectureId
    ? `nexora_active_quiz_${config.mode || 'exam'}_lec_${config.lectureId}`
    : `nexora_active_quiz_${config.mode || 'exam'}_chap_${config.chapterId || config.courseId}`;

  // 1. Strict Lecture Questions Guard & Random Selection
  const [selectedQuestions, setSelectedQuestions] = useState<QuizQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number | null>>({});

  // Timer States
  const totalDurationSeconds = Math.max(60, (config.selectedTimeMinutes || 30) * 60);
  const [timeLeftSeconds, setTimeLeftSeconds] = useState<number>(totalDurationSeconds);
  const [startTimeMs, setStartTimeMs] = useState<number>(Date.now());
  const [endTimeMs, setEndTimeMs] = useState<number>(Date.now() + totalDurationSeconds * 1000);

  // UI Flow States
  const [isSubmitModalOpen, setIsSubmitModalOpen] = useState<boolean>(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState<boolean>(false);
  const [isCompletedModalOpen, setIsCompletedModalOpen] = useState<boolean>(false);
  const [completedAttempt, setCompletedAttempt] = useState<QuizAttempt | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const hasAutoSubmitted = useRef<boolean>(false);

  // Initialize Quiz Session (with local storage restoration for refresh protection)
  useEffect(() => {
    // Filter questions strictly matching selected chapterId/lectureId & hierarchy
    const strictMatching = allLectureQuestions.filter((q) => {
      // Must match course if specified
      if (config.courseId && q.courseId && q.courseId.trim() !== config.courseId.trim()) return false;
      // Must match subject if specified
      if (config.subjectId && q.subjectId && q.subjectId.trim() !== config.subjectId.trim()) return false;
      // If quiz is lecture-specific, match lectureId
      if (config.lectureId) {
        return q.lectureId?.trim() === config.lectureId.trim();
      }
      // If quiz is chapter-specific, match chapterId
      if (config.chapterId && q.chapterId) {
        return q.chapterId.trim() === config.chapterId.trim();
      }
      return true;
    });

    if (strictMatching.length < config.selectedQuestionCount) {
      showToast(
        language === 'bn'
          ? `পর্যাপ্ত কুইজ প্রশ্ন উপলব্ধ নেই! (প্রয়োজন: ${config.selectedQuestionCount}টি, উপলব্ধ: ${strictMatching.length}টি)`
          : `Not enough questions available for this chapter! (Requested: ${config.selectedQuestionCount}, Available: ${strictMatching.length})`,
        'error'
      );
      onCancel();
      return;
    }

    // Check for persisted active attempt
    let restored = false;
    try {
      const saved = localStorage.getItem(persistenceKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        const matchScope = config.lectureId
          ? parsed.lectureId === config.lectureId
          : parsed.chapterId === config.chapterId;
        if (
          matchScope &&
          Array.isArray(parsed.questions) &&
          parsed.questions.length === config.selectedQuestionCount
        ) {
          const now = Date.now();
          const end = parsed.endTimeMs || (parsed.startTimeMs + totalDurationSeconds * 1000);
          const remaining = Math.max(0, Math.ceil((end - now) / 1000));

          if (remaining > 0) {
            setSelectedQuestions(parsed.questions);
            setSelectedAnswers(parsed.selectedAnswers || {});
            setCurrentIndex(parsed.currentIndex || 0);
            setStartTimeMs(parsed.startTimeMs);
            setEndTimeMs(end);
            setTimeLeftSeconds(remaining);
            restored = true;
          }
        }
      }
    } catch (e) {
      console.warn('[QuizEngine] Error parsing persisted session:', e);
    }

    if (!restored) {
      // Fisher-Yates shuffle to pick N random questions from strict pool
      const pool = [...strictMatching];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      const sampled = pool.slice(0, config.selectedQuestionCount);

      const now = Date.now();
      const end = now + totalDurationSeconds * 1000;

      setSelectedQuestions(sampled);
      setSelectedAnswers({});
      setCurrentIndex(0);
      setStartTimeMs(now);
      setEndTimeMs(end);
      setTimeLeftSeconds(totalDurationSeconds);

      // Persist initial state
      localStorage.setItem(
        persistenceKey,
        JSON.stringify({
          courseId: config.courseId,
          subjectId: config.subjectId,
          chapterId: config.chapterId,
          lectureId: config.lectureId,
          questions: sampled,
          selectedAnswers: {},
          currentIndex: 0,
          startTimeMs: now,
          endTimeMs: end,
        })
      );
    }
  }, [config.chapterId, config.lectureId, config.selectedQuestionCount]);

  // Timer Interval Effect (Calculates from absolute endTimeMs)
  useEffect(() => {
    if (completedAttempt || isSubmitting) return;

    const timerInterval = setInterval(() => {
      const now = Date.now();
      const remaining = Math.max(0, Math.ceil((endTimeMs - now) / 1000));
      setTimeLeftSeconds(remaining);

      if (remaining <= 0 && !hasAutoSubmitted.current) {
        hasAutoSubmitted.current = true;
        clearInterval(timerInterval);
        handleFinalSubmission(true);
      }
    }, 1000);

    return () => clearInterval(timerInterval);
  }, [endTimeMs, completedAttempt, isSubmitting]);

  // Persist State to LocalStorage on Answer / Navigation
  const persistSession = (
    answers: Record<string, number | null>,
    index: number
  ) => {
    try {
      localStorage.setItem(
        persistenceKey,
        JSON.stringify({
          courseId: config.courseId,
          subjectId: config.subjectId,
          chapterId: config.chapterId,
          lectureId: config.lectureId,
          questions: selectedQuestions,
          selectedAnswers: answers,
          currentIndex: index,
          startTimeMs,
          endTimeMs,
        })
      );
    } catch (e) {
      console.warn('[QuizEngine] Error writing active session:', e);
    }
  };

  // Option Select Handler (Practice Mode locks question once answered for instant feedback)
  const handleSelectOption = (optionIndex: number) => {
    if (completedAttempt) return;
    const currentQuestion = selectedQuestions[currentIndex];
    if (!currentQuestion) return;

    if (
      isPracticeMode &&
      selectedAnswers[currentQuestion.id] !== undefined &&
      selectedAnswers[currentQuestion.id] !== null
    ) {
      return;
    }

    const newAnswers = {
      ...selectedAnswers,
      [currentQuestion.id]: optionIndex,
    };
    setSelectedAnswers(newAnswers);
    persistSession(newAnswers, currentIndex);
  };

  // Skip Handler
  const handleSkipQuestion = () => {
    if (currentIndex < selectedQuestions.length - 1) {
      const nextIdx = currentIndex + 1;
      setCurrentIndex(nextIdx);
      persistSession(selectedAnswers, nextIdx);
    } else {
      setIsSubmitModalOpen(true);
    }
  };

  // Next Handler
  const handleNextQuestion = () => {
    if (currentIndex < selectedQuestions.length - 1) {
      const nextIdx = currentIndex + 1;
      setCurrentIndex(nextIdx);
      persistSession(selectedAnswers, nextIdx);
    } else {
      setIsSubmitModalOpen(true);
    }
  };

  // Previous Handler
  const handlePrevQuestion = () => {
    if (currentIndex > 0) {
      const prevIdx = currentIndex - 1;
      setCurrentIndex(prevIdx);
      persistSession(selectedAnswers, prevIdx);
    }
  };

  // Final Submission Execution
  const handleFinalSubmission = async (isAutoSubmit = false) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setIsSubmitModalOpen(false);

    // Count Answered and Skipped
    let answeredCount = 0;
    let skippedCount = 0;

    selectedQuestions.forEach((q) => {
      const ans = selectedAnswers[q.id];
      if (ans !== undefined && ans !== null) {
        answeredCount++;
      } else {
        skippedCount++;
      }
    });

    const now = Date.now();
    const timeTakenSeconds = Math.min(
      totalDurationSeconds,
      Math.max(1, Math.floor((now - startTimeMs) / 1000))
    );

    const attempt: QuizAttempt = {
      id: `attempt_${now}_${Math.random().toString(36).substr(2, 6)}`,
      attemptId: `attempt_${now}`,
      studentId: currentUser?.id || 'anonymous_student',
      studentName: currentUser?.name || 'Student',
      studentEmail: currentUser?.email || '',
      courseId: config.courseId,
      subjectId: config.subjectId,
      chapterId: config.chapterId || null,
      lectureId: config.lectureId,
      courseTitle: config.courseTitle,
      subjectTitle: config.subjectTitle,
      chapterTitle: config.chapterTitle || null,
      lectureTitle: config.lectureTitle,
      questionIds: selectedQuestions.map((q) => q.id),
      selectedAnswers,
      questions: selectedQuestions,
      answeredCount,
      skippedCount,
      startedAt: new Date(startTimeMs).toISOString(),
      submittedAt: new Date(now).toISOString(),
      timeLimitSeconds: totalDurationSeconds,
      timeTakenSeconds,
      status: isAutoSubmit ? 'auto_submitted' : 'completed',
    };

    // Save Attempt via quizService (Firestore + fallback)
    await saveQuizAttempt(attempt);

    // Clear active session persistence
    try {
      localStorage.removeItem(persistenceKey);
    } catch (e) {}

    setIsSubmitting(false);

    if (isAutoSubmit) {
      showToast(
        language === 'bn' ? 'সময় শেষ! কুইজ অটোমেটিক সাবমিট হয়েছে।' : 'Time up! Quiz auto-submitted.',
        'info'
      );
    } else {
      showToast(
        language === 'bn' ? 'কুইজ সফলভাবে সাবমিট হয়েছে!' : 'Quiz submitted successfully!',
        'success'
      );
    }

    // Immediately trigger onComplete to navigate to QuizResultView
    onComplete(attempt);
  };

  // Format Time Helper MM:SS
  const formatTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const remainderSecs = secs % 60;
    return `${mins.toString().padStart(2, '0')}:${remainderSecs.toString().padStart(2, '0')}`;
  };

  if (selectedQuestions.length === 0) {
    return (
      <div className="min-h-64 flex items-center justify-center p-6 text-center">
        <Loader2 className="w-8 h-8 text-[var(--brand-primary)] animate-spin" />
      </div>
    );
  }

  const currentQuestion = selectedQuestions[currentIndex];
  const currentAnswer = selectedAnswers[currentQuestion.id] ?? null;
  const answeredTotalCount = Object.values(selectedAnswers).filter(
    (a) => a !== null && a !== undefined
  ).length;
  const remainingTotalCount = selectedQuestions.length - answeredTotalCount;

  const isLowTime = timeLeftSeconds <= 60;

  return (
    <div id="quiz-engine-view" className="space-y-4 pb-28 max-w-2xl mx-auto px-3 sm:px-4 pt-2">
      {/* HEADER BAR: TITLE, TIMER & CANCEL */}
      <AnimatedView>
      <div className="p-3.5 sm:p-4 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-sm space-y-3 relative overflow-hidden card-ambient-glow">
        {/* Accent Top Bar */}
        <div
          className={`absolute top-0 left-0 right-0 h-1.5 transition-colors ${
            isLowTime ? 'bg-yellow-500 animate-pulse' : 'bg-[var(--brand-primary)]'
          }`}
        />

        <div className="flex items-center justify-between gap-2">
          {/* Lecture Name & Subject */}
          <div className="min-w-0 flex-1">
            <span className="text-[10px] uppercase font-bold text-[var(--brand-primary)] tracking-wider truncate block">
              {config.subjectTitle} {config.chapterTitle ? `› ${config.chapterTitle}` : ''}
            </span>
            <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] truncate">
              {config.lectureTitle || config.chapterTitle || config.subjectTitle}
            </h3>
          </div>

          {/* TIMER BADGE */}
          <div
            id="quiz-timer-badge"
            className={`px-2.5 sm:px-3 py-1.5 rounded-xl border flex items-center gap-1.5 transition-all flex-shrink-0 font-mono text-xs sm:text-sm font-extrabold ${
              isLowTime
                ? 'bg-yellow-500/10 border-yellow-500/30 text-yellow-600 animate-bounce'
                : 'bg-[var(--brand-soft)] border-[var(--brand-primary)]/20 text-[var(--brand-primary)]'
            }`}
          >
            <Clock className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${isLowTime ? 'text-yellow-500' : 'text-[var(--brand-primary)]'}`} />
            <span>{formatTime(timeLeftSeconds)}</span>
          </div>

          {/* EXIT BUTTON */}
          <button
            id="quiz-exit-btn"
            onClick={() => setIsCancelModalOpen(true)}
            className="w-8 h-8 rounded-xl bg-[var(--surface-secondary)] hover:bg-red-500/10 hover:text-red-500 transition-colors flex items-center justify-center text-[var(--text-primary)] cursor-pointer shrink-0"
            title="Exit Quiz"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* PROGRESS BAR & QUESTION PALETTE INDICATOR */}
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
            <span>
              {language === 'bn' ? 'প্রশ্ন' : 'Question'}{' '}
              <strong className="text-[var(--text-primary)]">{currentIndex + 1}</strong> /{' '}
              {selectedQuestions.length}
            </span>
            <span>
              {language === 'bn' ? 'উত্তর দেয়া হয়েছে:' : 'Answered:'}{' '}
              <strong className="text-green-600 font-mono">
                {answeredTotalCount}
              </strong>
            </span>
          </div>

          {/* Progress Track */}
          <div className="w-full h-2 rounded-full bg-[var(--surface-secondary)] overflow-visible">
            <div
              data-glow="brand"
              data-glow-level={2}
              className="h-full bg-[var(--brand-primary)] transition-all duration-300 rounded-full glow-bar"
              style={{
                width: `${((currentIndex + 1) / selectedQuestions.length) * 100}%`,
              }}
            />
          </div>
        </div>
      </div>
      </AnimatedView>

      {/* QUESTION CARD */}
      <AnimatedView key={currentIndex} yOffset={18}>
      <div
        id={`quiz-question-card-${currentIndex}`}
        className="p-5 sm:p-6 rounded-2xl glass-panel border border-[var(--border-color)] shadow-sm space-y-5 card-ambient-glow"
      >
        {/* Question Number Badge & Question Text */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-bold border border-[var(--brand-primary)]/20">
              <HelpCircle className="w-3.5 h-3.5" />
              <span>
                {language === 'bn' ? `প্রশ্ন নং ${currentIndex + 1}` : `Question #${currentIndex + 1}`}
                {isPracticeMode ? (language === 'bn' ? ' • প্র্যাকটিস মোড' : ' • Practice Mode') : ''}
              </span>
            </div>

            {(currentQuestion.board || currentQuestion.year) && (
              <span className="px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] text-[var(--text-secondary)] text-[11px] font-semibold border border-[var(--border-color)]">
                {[currentQuestion.board, currentQuestion.year].filter(Boolean).join(' • ')}
              </span>
            )}
          </div>

          <h3 className="nx-h3 leading-relaxed">
            {currentQuestion.question}
          </h3>
        </div>

        {/* OPTIONS LIST (A, B, C, D) */}
        <div className="space-y-2.5">
          {currentQuestion.options.map((optionText, optIdx) => {
            const isSelected = currentAnswer === optIdx;
            const hasAnsweredPractice = isPracticeMode && currentAnswer !== null;
            const isCorrectOption = optIdx === currentQuestion.correctAnswer;
            const isWrongSelected = hasAnsweredPractice && isSelected && !isCorrectOption;
            const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
            const letter = optionLetters[optIdx] || `${optIdx + 1}`;

            let cardTone =
              'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--brand-primary)]/40 hover:bg-[var(--surface-secondary)]/50';
            let badgeTone = 'bg-[var(--surface-secondary)] text-[var(--text-primary)]';
            let radioTone = 'border-[var(--border-color)]';

            let optionGlow: 'emerald' | 'rose' | 'brand' | undefined;

            if (hasAnsweredPractice) {
              if (isCorrectOption) {
                cardTone =
                  'bg-emerald-500/12 border-emerald-500/70 text-emerald-700 dark:text-emerald-300 adaptive-glow-edge';
                badgeTone = 'bg-emerald-600 text-white';
                radioTone = 'border-emerald-600 bg-emerald-600 text-white';
                optionGlow = 'emerald';
              } else if (isWrongSelected) {
                cardTone =
                  'bg-rose-500/12 border-rose-500/70 text-rose-700 dark:text-rose-300 adaptive-glow-edge';
                badgeTone = 'bg-rose-600 text-white';
                radioTone = 'border-rose-600 bg-rose-600 text-white';
                optionGlow = 'rose';
              } else {
                cardTone =
                  'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)] opacity-75';
              }
            } else if (isSelected) {
              cardTone =
                'bg-[var(--brand-soft)] border-[var(--brand-primary)]/75 text-[var(--brand-primary)] adaptive-glow-edge';
              badgeTone = 'bg-[var(--brand-primary)] text-white shadow-xs';
              radioTone = 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white';
              optionGlow = 'brand';
            }

            return (
              <button
                key={optIdx}
                id={`quiz-option-${currentIndex}-${optIdx}`}
                onClick={() => handleSelectOption(optIdx)}
                disabled={hasAnsweredPractice}
                data-glow={optionGlow}
                data-glow-level={optionGlow ? 2 : undefined}
                data-glow-selected={optionGlow ? 'true' : undefined}
                className={`w-full min-h-[48px] p-3.5 sm:p-4 rounded-xl text-left transition-all cursor-pointer border flex items-center justify-between gap-3 disabled:cursor-default ${cardTone}`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-lg text-xs font-bold flex items-center justify-center flex-shrink-0 transition-all ${badgeTone}`}
                  >
                    {letter}
                  </div>
                  <span className="text-xs sm:text-sm font-semibold leading-snug">
                    {optionText}
                  </span>
                </div>

                <div
                  className={`w-5 h-5 rounded-full border flex items-center justify-center flex-shrink-0 transition-all ${radioTone}`}
                >
                  {(isSelected || (hasAnsweredPractice && isCorrectOption)) && (
                    isWrongSelected ? <X className="w-3.5 h-3.5 stroke-[3]" /> : <Check className="w-3.5 h-3.5 stroke-[3]" />
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* PRACTICE MODE INSTANT ANSWER & EXPLANATION REVEAL */}
        {isPracticeMode && currentAnswer !== null && (
          <div
            className={`p-4 rounded-xl border space-y-1.5 ${
              currentAnswer === currentQuestion.correctAnswer
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-900 dark:text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              {currentAnswer === currentQuestion.correctAnswer ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{language === 'bn' ? 'সঠিক উত্তর!' : 'Correct Answer!'}</span>
                </>
              ) : (
                <>
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>
                    {language === 'bn'
                      ? `ভুল উত্তর — সঠিক উত্তর: ${['A', 'B', 'C', 'D', 'E', 'F'][currentQuestion.correctAnswer] || currentQuestion.correctAnswer + 1}`
                      : `Incorrect — Correct Option: ${['A', 'B', 'C', 'D', 'E', 'F'][currentQuestion.correctAnswer] || currentQuestion.correctAnswer + 1}`}
                  </span>
                </>
              )}
            </div>
            {currentQuestion.explanation && (
              <p className="nx-body pt-1">
                <span className="font-bold">{language === 'bn' ? 'ব্যাখ্যা: ' : 'Explanation: '}</span>
                {currentQuestion.explanation}
              </p>
            )}
          </div>
        )}
      </div>
      </AnimatedView>

      {/* FOOTER NAVIGATION CONTROLS */}
      <AnimatedView>
      <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] shadow-sm flex items-center justify-between gap-2 card-ambient-glow">
        {/* Previous Button */}
        <button
          id="quiz-prev-btn"
          disabled={currentIndex === 0}
          onClick={handlePrevQuestion}
          className={`py-2.5 px-3.5 sm:px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer border ${
            currentIndex === 0
              ? 'opacity-40 cursor-not-allowed bg-[var(--surface-secondary)] text-[var(--text-primary)] border-[var(--border-color)]'
              : 'bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] text-[var(--text-primary)] border-[var(--border-color)] active:scale-95'
          }`}
        >
          <ChevronLeft className="w-4 h-4" />
          <span>{language === 'bn' ? 'আগেরটি' : 'Previous'}</span>
        </button>

        {/* Skip Button */}
        <button
          id="quiz-skip-btn"
          onClick={handleSkipQuestion}
          className="py-2.5 px-3.5 sm:px-4 rounded-xl text-xs font-bold text-yellow-600 hover:bg-yellow-500/10 border border-yellow-500/20 transition-all active:scale-95 cursor-pointer flex items-center gap-1"
        >
          <span>{language === 'bn' ? 'স্কিপ করুন' : 'Skip'}</span>
        </button>

        {/* Next or Submit Button */}
        {currentIndex < selectedQuestions.length - 1 ? (
          <button
            id="quiz-next-btn"
            onClick={handleNextQuestion}
            className="py-2.5 px-4 sm:px-5 rounded-xl text-xs font-bold btn-nexora-primary active:scale-95 cursor-pointer flex items-center gap-1.5"
          >
            <span>{language === 'bn' ? 'পরবর্তী' : 'Next'}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            id="quiz-submit-trigger-btn"
            onClick={() => setIsSubmitModalOpen(true)}
            data-glow="green"
            data-glow-level={3}
            className="py-2.5 px-4 sm:px-5 rounded-xl text-xs font-bold bg-green-600 hover:bg-green-700 text-white transition-all active:scale-95 cursor-pointer flex items-center gap-1.5 glow-control"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{language === 'bn' ? 'সাবমিট করুন' : 'Submit'}</span>
          </button>
        )}
      </div>
      </AnimatedView>

      {/* SUBMIT CONFIRMATION MODAL */}
      {isSubmitModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <div
            data-glow="green"
            data-glow-level={2}
            className="w-full max-w-sm rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] p-6 shadow-2xl text-center space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain glow-modal"
          >
            <div className="w-14 h-14 rounded-2xl bg-green-500/10 text-green-600 mx-auto flex items-center justify-center">
              <Send className="w-7 h-7" />
            </div>

            <div className="space-y-1">
              <h3 className="text-lg font-bold text-[var(--text-heading)]">
                {language === 'bn' ? 'কুইজ সাবমিট করবেন?' : 'Submit Quiz?'}
              </h3>
              <p className="text-xs text-[var(--text-primary)] leading-relaxed">
                {remainingTotalCount > 0
                  ? language === 'bn'
                    ? `আপনার ${remainingTotalCount}টি প্রশ্ন এখনো অ্যান্সার করা হয়নি (Skipped/Unanswered)। আপনি কি এখনই সাবমিট করতে চান?`
                    : `You have ${remainingTotalCount} unanswered questions. Are you sure you want to submit?`
                  : language === 'bn'
                  ? 'আপনি সব প্রশ্নের উত্তর দিয়েছেন! কুইজ সাবমিট করতে নিচের বাটনে ক্লিক করুন।'
                  : 'You have answered all questions! Click confirm to submit.'}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs flex justify-around font-semibold">
              <span className="text-green-600">
                {language === 'bn' ? 'উত্তর দেয়া হয়েছে:' : 'Answered:'} {answeredTotalCount}
              </span>
              <span className="text-yellow-600">
                {language === 'bn' ? 'অনুত্তরিত:' : 'Skipped:'} {remainingTotalCount}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                onClick={() => setIsSubmitModalOpen(false)}
                className="py-2.5 rounded-xl border border-[var(--border-color)] text-[var(--text-primary)] font-bold text-xs hover:bg-[var(--surface-secondary)] cursor-pointer"
              >
                {language === 'bn' ? 'ফিরে যান' : 'Back'}
              </button>

              <button
                disabled={isSubmitting}
                onClick={() => handleFinalSubmission(false)}
                className="py-2.5 rounded-xl bg-green-600 hover:bg-green-700 text-white font-bold text-xs shadow-sm cursor-pointer active:scale-95 transition-all flex items-center justify-center gap-1.5"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <span>{language === 'bn' ? 'হ্যাঁ, সাবমিট করুন' : 'Confirm Submit'}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CANCEL/EXIT CONFIRMATION MODAL */}
      {isCancelModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <div data-glow="red" data-glow-level={2} className="w-full max-w-sm rounded-2xl glass-modal p-6 text-center space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain glow-modal">
            <div className="w-14 h-14 rounded-2xl bg-red-500/10 text-red-500 mx-auto flex items-center justify-center">
              <AlertCircle className="w-7 h-7" />
            </div>

            <div className="space-y-1">
              <h3 className="text-lg font-bold text-[var(--text-heading)]">
                {language === 'bn' ? 'কুইজ থেকে বের হবেন?' : 'Exit Quiz?'}
              </h3>
              <p className="text-xs text-[var(--text-primary)] leading-relaxed">
                {language === 'bn'
                  ? 'এখনই বের হয়ে গেলে আপনার বর্তমান প্রগ্রেস হারিয়ে যাবে।'
                  : 'Exiting now will discard your current progress.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                onClick={() => setIsCancelModalOpen(false)}
                className="py-2.5 rounded-xl border border-[var(--border-color)] text-[var(--text-primary)] font-bold text-xs hover:bg-[var(--surface-secondary)] cursor-pointer"
              >
                {language === 'bn' ? 'চালিয়ে যান' : 'Continue Quiz'}
              </button>

              <button
                onClick={() => {
                  try {
                    localStorage.removeItem(persistenceKey);
                  } catch (e) {}
                  setIsCancelModalOpen(false);
                  onCancel();
                }}
                className="py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs shadow-sm cursor-pointer active:scale-95 transition-all"
              >
                {language === 'bn' ? 'হ্যাঁ, বের হন' : 'Exit Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* COMPLETED ATTEMPT MODAL (STEP 6 FINISHED, PREPARED FOR STEP 7) */}
      {isCompletedModalOpen && completedAttempt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <div data-glow="green" data-glow-level={2} className="w-full max-w-sm rounded-2xl glass-modal p-6 text-center space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain glow-modal">
            <div className="w-16 h-16 rounded-full bg-green-500/10 text-green-500 mx-auto flex items-center justify-center shadow-inner">
              <CheckCircle2 className="w-9 h-9" />
            </div>

            <div className="space-y-1">
              <h3 className="text-lg font-bold text-[var(--text-heading)]">
                {language === 'bn' ? 'কুইজ সফলভাবে সাবমিট হয়েছে!' : 'Quiz Submitted Successfully!'}
              </h3>
              <p className="text-xs text-[var(--text-primary)] leading-relaxed">
                {completedAttempt.status === 'auto_submitted'
                  ? language === 'bn'
                    ? 'সময় শেষ হওয়ায় আপনার উত্তরসমূহ স্বয়ংক্রিয়ভাবে সংরক্ষিত হয়েছে।'
                    : 'Time expired and your responses were auto-saved.'
                  : language === 'bn'
                  ? 'আপনার দেওয়া উত্তরসমূহ নিরাপদে সংরক্ষণ করা হয়েছে।'
                  : 'Your responses have been recorded safely.'}
              </p>
            </div>

            {/* Attempt Summary Table */}
            <div className="p-3.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-primary)]">{language === 'bn' ? 'লেকচার:' : 'Lecture:'}</span>
                <span className="font-bold text-[var(--text-primary)] truncate max-w-[160px]">
                  {completedAttempt.lectureTitle}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-primary)]">{language === 'bn' ? 'মোট প্রশ্ন:' : 'Total Questions:'}</span>
                <span className="font-bold text-[var(--text-primary)] font-mono">
                  {completedAttempt.questionIds.length}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-primary)]">{language === 'bn' ? 'উত্তর দেয়া হয়েছে:' : 'Answered:'}</span>
                <span className="font-bold text-green-600 font-mono">
                  {completedAttempt.answeredCount}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-primary)]">{language === 'bn' ? 'স্কিপ করা হয়েছে:' : 'Skipped:'}</span>
                <span className="font-bold text-yellow-600 font-mono">
                  {completedAttempt.skippedCount}
                </span>
              </div>
              <div className="flex justify-between border-t border-[var(--border-color)] pt-1.5">
                <span className="text-[var(--text-primary)]">{language === 'bn' ? 'সময় লেগেছে:' : 'Time Taken:'}</span>
                <span className="font-bold text-[var(--brand-primary)] font-mono">
                  {formatTime(completedAttempt.timeTakenSeconds)}
                </span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20 text-[11px] text-[var(--brand-primary)] font-semibold flex items-center gap-2">
              <Info className="w-4 h-4 flex-shrink-0" />
              <span>
                {language === 'bn'
                  ? 'বিস্তারিত রেজাল্ট এবং সঠিক উত্তরসমূহ পরবর্তী STEP 7-এ যুক্ত হবে।'
                  : 'Detailed results & score review will be available in STEP 7.'}
              </span>
            </div>

            <button
              onClick={() => {
                setIsCompletedModalOpen(false);
                onComplete(completedAttempt);
              }}
              className="w-full py-3 rounded-xl btn-nexora-primary font-bold text-xs active:scale-95 cursor-pointer"
            >
              {language === 'bn' ? 'কুইজ জোনে ফিরুন' : 'Back to Quiz Zone'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
