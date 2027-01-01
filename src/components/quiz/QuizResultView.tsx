import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { QuizAttempt, QuizQuestion } from '../../types';
import { AnimatedView } from '../common/AnimatedView';
import {
  CheckCircle2,
  XCircle,
  HelpCircle,
  Clock,
  Award,
  BookOpen,
  ArrowLeft,
  RotateCcw,
  Sparkles,
  Info,
  Check,
  X,
  FileText,
  Percent,
} from 'lucide-react';

interface QuizResultViewProps {
  attempt: QuizAttempt;
  onClose: () => void;
  onRetake?: () => void;
  leaderboardResult?: {
    success: boolean;
    awardedPoints: number;
    totalPoints?: number;
    alreadyAwarded?: boolean;
    error?: string;
  } | null;
  onRetryLeaderboardSync?: () => void;
  isRetryingLeaderboardSync?: boolean;
}

export const QuizResultView: React.FC<QuizResultViewProps> = ({
  attempt,
  onClose,
  onRetake,
  leaderboardResult,
  onRetryLeaderboardSync,
  isRetryingLeaderboardSync = false,
}) => {
  const { language } = useLanguage();

  const questions: QuizQuestion[] = attempt.questions || [];
  const totalQuestions = questions.length;

  // Calculate exact result statistics
  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;

  questions.forEach((q) => {
    const studentAns = attempt.selectedAnswers ? attempt.selectedAnswers[q.id] : null;
    if (studentAns === undefined || studentAns === null) {
      skippedCount++;
    } else if (studentAns === q.correctAnswer) {
      correctCount++;
    } else {
      wrongCount++;
    }
  });

  // Calculate score and percentage safely
  const score = correctCount;
  const percentage = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;

  // Format Time Helper
  const formatTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const rSecs = secs % 60;
    return `${mins.toString().padStart(2, '0')}:${rSecs.toString().padStart(2, '0')}`;
  };

  // Score Badge Color Based on Percentage
  let badgeColorClass = 'text-green-600 dark:text-green-400 bg-green-500/10 border-green-500/30 ';
  let badgeText = language === 'bn' ? 'উৎকৃষ্ট ফলাফল!' : 'Excellent!';
  if (percentage < 40) {
    badgeColorClass = 'text-red-600 dark:text-red-400 bg-red-500/10 border-red-500/30 ';
    badgeText = language === 'bn' ? 'আরও অনুশীলনের প্রয়োজন' : 'Needs Practice';
  } else if (percentage < 70) {
    badgeColorClass = 'text-yellow-600 dark:text-yellow-400 bg-yellow-500/10 border-yellow-500/30 ';
    badgeText = language === 'bn' ? 'ভালো প্রচেষ্টা' : 'Good Effort';
  }

  return (
    <div id="quiz-result-view" className="space-y-6 pb-28 max-w-2xl mx-auto px-4 pt-3">
      {/* Top Header Bar */}
      <AnimatedView>
      <div className="flex items-center justify-between">
        <button
          id="result-back-btn"
          onClick={onClose}
          className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{language === 'bn' ? 'কুইজ জোনে ফিরুন' : 'Back to Quiz Zone'}</span>
        </button>

        {onRetake && (
          <button
            id="result-retake-top-btn"
            onClick={onRetake}
            className="px-3 py-1.5 rounded-xl bg-[var(--brand-soft)] hover:bg-[var(--brand-primary)] hover:text-white border border-[var(--brand-primary)]/30 text-[var(--brand-primary)] text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{language === 'bn' ? 'পুনরায় দিন' : 'Retake'}</span>
          </button>
        )}
      </div>
      </AnimatedView>

      {/* RESULT CARD & SCORE SUMMARY */}
      <AnimatedView
        glow={percentage >= 80 ? 'emerald' : percentage >= 50 ? 'blue' : percentage >= 33 ? 'amber' : 'red'}
        glowIntensity="soft"
      >
      <div
        id="quiz-result-score-card"
        className="p-5 sm:p-6 rounded-2xl glass-panel border border-[var(--border-color)] shadow-md space-y-5 relative overflow-hidden card-ambient-glow"
      >
        {/* Accent Glow Line */}
        <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-green-500 via-sky-500 to-blue-500" />

        {/* Course / Lecture Path Header */}
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-[var(--text-secondary)] font-medium">
            <span className="px-2 py-0.5 rounded-md bg-[var(--surface-secondary)] text-[var(--text-primary)] font-semibold">
              {attempt.courseTitle || 'Course'}
            </span>
            <span>›</span>
            <span className="px-2 py-0.5 rounded-md bg-[var(--surface-secondary)] text-[var(--text-primary)] font-semibold">
              {attempt.subjectTitle || 'Subject'}
            </span>
            {attempt.chapterTitle && (
              <>
                <span>›</span>
                <span className="px-2 py-0.5 rounded-md bg-[var(--surface-secondary)] text-[var(--text-primary)] font-semibold">
                  {attempt.chapterTitle}
                </span>
              </>
            )}
          </div>
          <h2 className="nx-h2">
            {attempt.lectureTitle || attempt.chapterTitle || attempt.subjectTitle}
          </h2>
        </div>

        {/* Big Score Box */}
        <div className="p-5 rounded-2xl bg-gradient-to-br from-[var(--surface-secondary)]/90 to-[var(--brand-soft)]/40 border border-[var(--border-color)] flex flex-col sm:flex-row items-center justify-between gap-4 text-center sm:text-left">
          <div className="space-y-1">
            <span className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold border ${badgeColorClass}`}>
              <Sparkles className="w-3.5 h-3.5" />
              <span>{badgeText}</span>
            </span>
            <h3 className="nx-display pt-1 glow-heading">
              {language === 'bn' ? 'স্কোর:' : 'Score:'}{' '}
              <span className="text-[var(--brand-primary)] font-mono glow-stat">{score}</span> /{' '}
              <span className="font-mono">{totalQuestions}</span>
            </h3>
            <p className="nx-secondary">
              {attempt.status === 'auto_submitted'
                ? language === 'bn' ? 'সময় শেষ হওয়ায় অটো-সাবমিট হয়েছে' : 'Auto-submitted due to time limit'
                : language === 'bn' ? 'কুইজ সম্পন্ন হয়েছে' : 'Quiz Completed'}
            </p>
          </div>

          {/* Big Percentage Badge */}
          <div className="w-24 h-24 rounded-2xl glass-panel border border-[var(--border-color)] shadow-sm flex flex-col items-center justify-center flex-shrink-0">
            <span className="text-2xl font-extrabold text-[var(--brand-primary)] font-mono leading-none glow-stat">
              {percentage}%
            </span>
            <span className="text-[10px] uppercase font-bold text-[var(--text-secondary)] mt-1 tracking-wider">
              {language === 'bn' ? 'সঠিকতার হার' : 'Accuracy'}
            </span>
          </div>
        </div>

        {/* STATS GRID (Correct, Wrong, Skipped, Time) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          {/* Correct */}
          <div data-glow="green" className="p-3 rounded-xl bg-green-500/10 border border-green-500/20 text-center space-y-0.5 adaptive-glow-edge adaptive-glow--subtle">
            <div className="flex items-center justify-center gap-1 text-green-600 dark:text-green-400 font-bold">
              <CheckCircle2 className="w-4 h-4" />
              <span>{language === 'bn' ? 'সঠিক' : 'Correct'}</span>
            </div>
            <span className="text-xl font-extrabold text-green-600 dark:text-green-400 font-mono block glow-stat">
              {correctCount}
            </span>
          </div>

          {/* Wrong */}
          <div data-glow="red" className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-center space-y-0.5 adaptive-glow-edge adaptive-glow--subtle">
            <div className="flex items-center justify-center gap-1 text-red-600 dark:text-red-400 font-bold">
              <XCircle className="w-4 h-4" />
              <span>{language === 'bn' ? 'ভুল' : 'Wrong'}</span>
            </div>
            <span className="text-xl font-extrabold text-red-600 dark:text-red-400 font-mono block glow-stat">
              {wrongCount}
            </span>
          </div>

          {/* Skipped */}
          <div data-glow="gold" className="p-3 rounded-xl bg-yellow-500/10 border border-yellow-500/20 text-center space-y-0.5 adaptive-glow-edge adaptive-glow--subtle">
            <div className="flex items-center justify-center gap-1 text-yellow-600 dark:text-yellow-400 font-bold">
              <HelpCircle className="w-4 h-4" />
              <span>{language === 'bn' ? 'স্কিপড' : 'Skipped'}</span>
            </div>
            <span className="text-xl font-extrabold text-yellow-600 dark:text-yellow-400 font-mono block glow-stat">
              {skippedCount}
            </span>
          </div>

          {/* Time Taken */}
          <div data-glow="brand" className="p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-center space-y-0.5 adaptive-glow-edge adaptive-glow--subtle">
            <div className="flex items-center justify-center gap-1 text-[var(--brand-primary)] font-bold">
              <Clock className="w-4 h-4" />
              <span>{language === 'bn' ? 'সময় লেগেছে' : 'Time Taken'}</span>
            </div>
            <span className="text-sm font-extrabold text-[var(--text-heading)] font-mono block pt-1 glow-stat">
              {formatTime(attempt.timeTakenSeconds)} / {formatTime(attempt.timeLimitSeconds)}
            </span>
          </div>
        </div>

        {/* Course-wise Leaderboard Points Feedback */}
        {leaderboardResult && (
          <div
            id="quiz-result-leaderboard-status"
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
              leaderboardResult.success
                ? 'bg-[var(--brand-soft)]/70 border-[var(--brand-primary)]/25 text-[var(--brand-primary)]'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Award className="w-4 h-4 shrink-0" />
              <span>
                {leaderboardResult.success
                  ? leaderboardResult.awardedPoints > 0
                    ? language === 'bn'
                      ? `কোর্স লিডারবোর্ডে +${leaderboardResult.awardedPoints} পয়েন্ট যুক্ত হয়েছে${
                          typeof leaderboardResult.totalPoints === 'number'
                            ? ` (মোট: ${leaderboardResult.totalPoints})`
                            : ''
                        }`
                      : `+${leaderboardResult.awardedPoints} pts added to course leaderboard${
                          typeof leaderboardResult.totalPoints === 'number'
                            ? ` (Total: ${leaderboardResult.totalPoints} pts)`
                            : ''
                        }`
                    : language === 'bn'
                    ? 'এই প্রশ্নগুলোর পয়েন্ট আগেই যুক্ত হয়েছে (ডুপ্লিকেট পয়েন্ট দেওয়া হয়নি)।'
                    : 'No duplicate points added — previously credited questions are counted once.'
                  : language === 'bn'
                  ? 'লিডারবোর্ড পয়েন্ট সিঙ্ক হয়নি। আপনার ফলাফল সংরক্ষিত আছে।'
                  : 'Leaderboard sync pending. Your quiz result is saved.'}
              </span>
            </div>
            {!leaderboardResult.success && onRetryLeaderboardSync && (
              <button
                type="button"
                disabled={isRetryingLeaderboardSync}
                onClick={onRetryLeaderboardSync}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all disabled:opacity-50"
              >
                <RotateCcw className={`w-3 h-3 ${isRetryingLeaderboardSync ? 'animate-spin' : ''}`} />
                <span>{language === 'bn' ? 'আবার চেষ্টা' : 'Retry'}</span>
              </button>
            )}
          </div>
        )}
      </div>
      </AnimatedView>

      {/* ANSWER REVIEW HEADER */}
      <AnimatedView>
      <div className="flex items-center justify-between pt-2">
        <h3 className="nx-h3 flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-[var(--brand-primary)]" />
          <span>{language === 'bn' ? 'প্রশ্নোত্তর ও সমাধান (Answer Review & Solutions)' : 'Answer Review & Solutions'}</span>
        </h3>
        <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
          {totalQuestions} {language === 'bn' ? 'টি প্রশ্ন' : 'Questions'}
        </span>
      </div>
      </AnimatedView>

      {/* QUESTIONS & SOLUTIONS LIST */}
      <div className="space-y-4">
        {questions.map((question, qIdx) => {
          if (!question) {
            return (
              <AnimatedView key={qIdx} staggerIndex={qIdx}>
                <div className="p-4 rounded-xl bg-yellow-500/10 border border-yellow-500/20 text-yellow-700 dark:text-yellow-400 text-xs font-semibold">
                  {language === 'bn' ? `প্রশ্ন নং ${qIdx + 1} এর ডেটা পাওয়া যায়নি` : `Question #${qIdx + 1} data unavailable`}
                </div>
              </AnimatedView>
            );
          }

          const studentAns = attempt.selectedAnswers ? attempt.selectedAnswers[question.id] : null;
          const isAnswered = studentAns !== undefined && studentAns !== null;
          const isCorrect = isAnswered && studentAns === question.correctAnswer;
          const isSkipped = !isAnswered;
          const isWrong = isAnswered && !isCorrect;

          // Status Badge Styling
          let statusBadgeClass = 'bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/30';
          let statusText = language === 'bn' ? 'সঠিক' : 'Correct';
          let StatusIcon = CheckCircle2;

          if (isWrong) {
            statusBadgeClass = 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30';
            statusText = language === 'bn' ? 'ভুল' : 'Wrong';
            StatusIcon = XCircle;
          } else if (isSkipped) {
            statusBadgeClass = 'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 border-yellow-500/30';
            statusText = language === 'bn' ? 'স্কিপড' : 'Skipped';
            StatusIcon = HelpCircle;
          }

          return (
            <AnimatedView key={question.id || qIdx} staggerIndex={qIdx}>
            <div
              id={`result-question-card-${qIdx}`}
              className="p-5 rounded-2xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4 card-ambient-glow"
            >
              {/* Question Header & Status Badge */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-bold flex items-center justify-center flex-shrink-0">
                    {qIdx + 1}
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border flex items-center gap-1 ${statusBadgeClass}`}>
                    <StatusIcon className="w-3.5 h-3.5" />
                    <span>{statusText}</span>
                  </span>
                </div>
              </div>

              {/* Question Text */}
              <h4 className="nx-card-title leading-relaxed">
                {question.question}
              </h4>

              {/* Options List */}
              <div className="space-y-2">
                {question.options.map((optionText, optIdx) => {
                  const isThisCorrectOpt = optIdx === question.correctAnswer;
                  const isThisStudentSelectedOpt = studentAns === optIdx;

                  const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
                  const letter = optionLetters[optIdx] || `${optIdx + 1}`;

                  // Option Card Styling Logic
                  let optContainerClass = 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)] opacity-100';
                  let badgeLabel: string | null = null;
                  let BadgeIcon = null;
                  let badgeClass = '';

                  if (isThisCorrectOpt) {
                    optContainerClass = 'bg-green-500/10 border-green-500 text-green-700 dark:text-green-400  font-semibold ring-1 ring-green-500/30';
                    badgeLabel = language === 'bn' ? 'সঠিক উত্তর' : 'Correct Answer';
                    BadgeIcon = Check;
                    badgeClass = 'bg-green-600 text-white';
                  }

                  if (isThisStudentSelectedOpt && !isThisCorrectOpt) {
                    optContainerClass = 'bg-red-500/10 border-red-500 text-red-700 dark:text-red-400  font-semibold ring-1 ring-red-500/30';
                    badgeLabel = language === 'bn' ? 'আপনার উত্তর (ভুল)' : 'Your Answer (Wrong)';
                    BadgeIcon = X;
                    badgeClass = 'bg-red-600 text-white';
                  }

                  if (isThisStudentSelectedOpt && isThisCorrectOpt) {
                    badgeLabel = language === 'bn' ? 'আপনার উত্তর (সঠিক)' : 'Your Answer (Correct)';
                  }

                  return (
                    <div
                      key={optIdx}
                      className={`p-3 rounded-xl border flex items-center justify-between gap-3 text-xs transition-all ${optContainerClass}`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-md text-[11px] font-bold flex items-center justify-center flex-shrink-0 ${
                            isThisCorrectOpt
                              ? 'bg-green-600 text-white'
                              : isThisStudentSelectedOpt
                              ? 'bg-red-600 text-white'
                              : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {letter}
                        </span>
                        <span className="font-medium leading-snug truncate">{optionText}</span>
                      </div>

                      {badgeLabel && (
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 flex-shrink-0 ${badgeClass}`}>
                          {BadgeIcon && <BadgeIcon className="w-3 h-3 stroke-[3]" />}
                          <span>{badgeLabel}</span>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Solution / Explanation Box */}
              <div className="p-3.5 rounded-xl bg-[var(--brand-soft)]/50 border border-[var(--brand-primary)]/15 space-y-1">
                <span className="text-[11px] font-bold text-[var(--brand-primary)] uppercase tracking-wider flex items-center gap-1">
                  <FileText className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'ব্যাখ্যা / সমাধান' : 'Solution & Explanation'}</span>
                </span>
                <p className="nx-body">
                  {question.explanation && question.explanation.trim() !== ''
                    ? question.explanation
                    : language === 'bn'
                    ? 'এই প্রশ্নের জন্য কোনো ব্যাখ্যা উপলব্ধ নেই।'
                    : 'Solution not available for this question.'}
                </p>
              </div>
            </div>
            </AnimatedView>
          );
        })}
      </div>

      {/* Bottom Actions */}
      <AnimatedView>
      <div className="pt-2 flex items-center gap-3">
        <button
          onClick={onClose}
          className="flex-1 py-3.5 rounded-xl btn-nexora-primary font-bold text-xs active:scale-95 cursor-pointer text-center"
        >
          {language === 'bn' ? 'কুইজ জোনে ফিরুন' : 'Back to Quiz Zone'}
        </button>

        {onRetake && (
          <button
            onClick={onRetake}
            className="flex-1 py-3.5 rounded-xl btn-nexora-secondary font-bold text-xs active:scale-95 cursor-pointer text-center flex items-center justify-center gap-1.5"
          >
            <RotateCcw className="w-4 h-4" />
            <span>{language === 'bn' ? 'পুনরায় চেষ্টা করুন' : 'Try Again'}</span>
          </button>
        )}
      </div>
      </AnimatedView>
    </div>
  );
};
