import React, { useEffect, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { useTheme } from '../../context/ThemeContext';
import { QuizAttempt } from '../../types';
import { getCachedStudentQuizAttemptsSync, getStudentQuizAttempts } from '../../lib/quizService';
import { AnimatedView } from '../common/AnimatedView';
import {
  HelpCircle,
  CheckCircle2,
  XCircle,
  BarChart3,
  Calendar,
  FileQuestion,
  Target,
  ClipboardList,
  Clock3,
} from 'lucide-react';

export const QuizPerformanceSection: React.FC = () => {
  const { language } = useLanguage();
  const { currentUser } = useApp();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const studentId = currentUser?.id || currentUser?.uid || '';
  const initialCache = studentId || currentUser?.email
    ? getCachedStudentQuizAttemptsSync(studentId, currentUser?.email)
    : { attempts: [] as QuizAttempt[], hasCached: true };

  const [attempts, setAttempts] = useState<QuizAttempt[]>(() => initialCache.attempts);
  const [loading, setLoading] = useState<boolean>(() => !initialCache.hasCached);

  useEffect(() => {
    let isMounted = true;
    let safetyTimer: number | null = null;

    const fetchAttempts = async () => {
      if (!currentUser?.id && !currentUser?.uid) {
        setAttempts([]);
        setLoading(false);
        return;
      }

      const activeStudentId = currentUser.id || currentUser.uid;
      const cached = getCachedStudentQuizAttemptsSync(activeStudentId, currentUser.email);
      if (cached.hasCached) {
        setAttempts(cached.attempts);
        setLoading(false);
      } else {
        safetyTimer = window.setTimeout(() => {
          if (isMounted) setLoading(false);
        }, 2500);
      }

      try {
        const studentAttempts = await getStudentQuizAttempts(activeStudentId, currentUser.email);
        if (isMounted) {
          setAttempts(studentAttempts);
          setLoading(false);
        }
      } catch {
        if (isMounted) {
          setLoading(false);
        }
      } finally {
        if (safetyTimer !== null) {
          window.clearTimeout(safetyTimer);
          safetyTimer = null;
        }
      }
    };

    void fetchAttempts();
    return () => {
      isMounted = false;
      if (safetyTimer !== null) window.clearTimeout(safetyTimer);
    };
  }, [currentUser?.id, currentUser?.uid, currentUser?.email]);

  if (loading) {
    return null;
  }

  // EMPTY STATE: If no quiz attempts exist for the student
  if (attempts.length === 0) {
    return (
      <AnimatedView>
        <div id="quiz-performance-empty-card" className="p-4 sm:p-5 rounded-2xl glass-panel shadow-xs space-y-3 border border-[var(--border-color)]">
        <div className="flex items-center justify-between">
          <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] flex items-center gap-2 app-heading">
            <BarChart3 className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'কুইজ পারফরম্যান্স' : 'Quiz Performance'}</span>
          </h3>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--surface-secondary)] text-[var(--text-muted)] font-inter">
            {language === 'bn' ? '০টি কুইজ' : '0 Completed'}
          </span>
        </div>

        <div className="py-6 text-center space-y-2">
          <div className="w-10 h-10 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center mx-auto">
            <HelpCircle className="w-5 h-5" />
          </div>
          <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)]">
            {language === 'bn' ? 'এখনো কোনো কুইজ সম্পন্ন করা হয়নি' : 'No quiz performance available yet'}
          </h4>
          <p className="text-[11px] text-[var(--text-secondary)] max-w-sm mx-auto leading-relaxed">
            {language === 'bn'
              ? 'কুইজ ট্যাব থেকে লেকচার ভিত্তিক টেস্ট সম্পন্ন করলে আপনার সঠিকতা ও বিস্তারিত বিশ্লেষণ এখানে দেখতে পাবেন।'
              : 'Complete lecture quizzes to view your accuracy breakdown and stats here.'}
          </p>
        </div>
      </div>
      </AnimatedView>
    );
  }

  // Calculate aggregated stats from real attempt data
  let totalCorrect = 0;
  let totalWrong = 0;
  let totalSkipped = 0;

  attempts.forEach((attempt) => {
    const questions = attempt.questions || [];
    questions.forEach((q) => {
      const studentAns = attempt.selectedAnswers ? attempt.selectedAnswers[q.id] : null;
      if (studentAns === undefined || studentAns === null) {
        totalSkipped++;
      } else if (studentAns === q.correctAnswer) {
        totalCorrect++;
      } else {
        totalWrong++;
      }
    });
  });

  const totalAttemptedQuestions = totalCorrect + totalWrong + totalSkipped;

  // Real Percentage Calculations
  const correctPercent =
    totalAttemptedQuestions > 0 ? (totalCorrect / totalAttemptedQuestions) * 100 : 0;
  const wrongPercent =
    totalAttemptedQuestions > 0 ? (totalWrong / totalAttemptedQuestions) * 100 : 0;
  const skippedPercent =
    totalAttemptedQuestions > 0 ? (totalSkipped / totalAttemptedQuestions) * 100 : 0;

  const overallAccuracy = Math.round(correctPercent);

  // SVG Donut Math: Radius & Circumference
  const radius = 38;
  const circumference = 2 * Math.PI * radius; // ~238.76

  // Helper function to scale non-zero segments for visual clarity while keeping exact math numbers
  const getVisualFractions = (c: number, w: number, s: number) => {
    const tot = c + w + s;
    if (tot === 0) return { fC: 0, fW: 0, fS: 0 };

    const rawC = c / tot;
    const rawW = w / tot;
    const rawS = s / tot;

    const countNonZero = (c > 0 ? 1 : 0) + (w > 0 ? 1 : 0) + (s > 0 ? 1 : 0);
    if (countNonZero <= 1) {
      return { fC: rawC > 0 ? 1 : 0, fW: rawW > 0 ? 1 : 0, fS: rawS > 0 ? 1 : 0 };
    }

    const minVis = 0.05; // 5% minimum visual segment arc
    let visC = rawC;
    let visW = rawW;
    let visS = rawS;

    if (c > 0 && visC < minVis) visC = minVis;
    if (w > 0 && visW < minVis) visW = minVis;
    if (s > 0 && visS < minVis) visS = minVis;

    const sumVis = visC + visW + visS;
    return {
      fC: visC / sumVis,
      fW: visW / sumVis,
      fS: visS / sumVis,
    };
  };

  const { fC, fW, fS } = getVisualFractions(totalCorrect, totalWrong, totalSkipped);

  const activeSegsCount = (fC > 0 ? 1 : 0) + (fW > 0 ? 1 : 0) + (fS > 0 ? 1 : 0);
  const gap = activeSegsCount > 1 ? 3 : 0;
  const availableArc = Math.max(0, circumference - activeSegsCount * gap);

  const dashCorrect = fC > 0 ? fC * availableArc : 0;
  const dashWrong = fW > 0 ? fW * availableArc : 0;
  const dashSkipped = fS > 0 ? fS * availableArc : 0;

  const offsetCorrect = 0;
  const offsetWrong = -(dashCorrect + (dashCorrect > 0 ? gap : 0));
  const offsetSkipped = -(
    dashCorrect +
    (dashCorrect > 0 ? gap : 0) +
    dashWrong +
    (dashWrong > 0 ? gap : 0)
  );

  return (
    <div id="quiz-performance-section" className="p-4 sm:p-5 rounded-2xl glass-panel shadow-xs space-y-4 border border-[var(--border-color)]">
      {/* 1. SECTION HEADER */}
      <AnimatedView>
      <div className="flex items-center justify-between">
        <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] flex items-center gap-2 app-heading">
          <BarChart3 className="w-4 h-4 text-[var(--brand-primary)]" />
          <span>{language === 'bn' ? 'কুইজ পারফরম্যান্স' : 'Quiz Performance'}</span>
        </h3>
        <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand-primary)] font-inter">
          {attempts.length} {language === 'bn' ? 'টি সম্পন্ন' : 'Completed'}
        </span>
      </div>
      </AnimatedView>

      {/* 2. MAIN ANALYTICS CONTAINER: Donut + Performance Summary */}
      <AnimatedView>
      <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] space-y-4">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-5 sm:gap-6">
          {/* Circular Donut Chart */}
          <div className="relative w-32 h-32 sm:w-36 sm:h-36 flex items-center justify-center flex-shrink-0">
            <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
              {/* Neutral Base Track */}
              <circle
                cx="50"
                cy="50"
                r={radius}
                className="text-[var(--border-subtle)] stroke-current"
                strokeWidth="8"
                fill="transparent"
              />

              {/* Correct Segment (Soft Emerald) */}
              {dashCorrect > 0 && (
                <circle
                  cx="50"
                  cy="50"
                  r={radius}
                  className="stroke-current text-emerald-500 transition-all duration-700"
                  strokeWidth="8"
                  strokeDasharray={`${dashCorrect} ${circumference - dashCorrect}`}
                  strokeDashoffset={offsetCorrect}
                  strokeLinecap="round"
                  fill="transparent"
                />
              )}

              {/* Wrong Segment (Soft Red) */}
              {dashWrong > 0 && (
                <circle
                  cx="50"
                  cy="50"
                  r={radius}
                  className="stroke-current text-rose-500 transition-all duration-700"
                  strokeWidth="8"
                  strokeDasharray={`${dashWrong} ${circumference - dashWrong}`}
                  strokeDashoffset={offsetWrong}
                  strokeLinecap="round"
                  fill="transparent"
                />
              )}

              {/* Skipped Segment (Soft Amber) */}
              {dashSkipped > 0 && (
                <circle
                  cx="50"
                  cy="50"
                  r={radius}
                  className="stroke-current text-amber-400 transition-all duration-700"
                  strokeWidth="8"
                  strokeDasharray={`${dashSkipped} ${circumference - dashSkipped}`}
                  strokeDashoffset={offsetSkipped}
                  strokeLinecap="round"
                  fill="transparent"
                />
              )}
            </svg>

            {/* Donut Center Content */}
            <div className="absolute flex flex-col items-center justify-center text-center">
              <span className="text-xl sm:text-2xl font-extrabold font-inter text-[var(--text-heading)] leading-none tracking-tight glow-stat">
                {overallAccuracy}%
              </span>
              <span className="text-[9px] uppercase font-bold text-[var(--text-muted)] mt-1 tracking-wider">
                {language === 'bn' ? 'সঠিকতা' : 'ACCURACY'}
              </span>
            </div>
          </div>

          {/* Performance Summary Beside Donut */}
          <div className="flex-1 space-y-2.5 text-center sm:text-left w-full">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] block">
                {language === 'bn' ? 'সামগ্রিক পারফরম্যান্স' : 'Overall Performance'}
              </span>
              <div className="text-2xl sm:text-3xl font-black font-inter text-[var(--text-heading)] leading-tight glow-stat">
                {overallAccuracy}%
              </div>
              <p className="text-xs text-[var(--text-secondary)] font-medium">
                {language === 'bn'
                  ? 'আপনার সম্পন্নকৃত কুইজের ওপর ভিত্তি করে'
                  : 'Based on your completed quizzes'}
              </p>
            </div>

            {/* Compact Inline Breakdown */}
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3 pt-1 text-xs font-semibold font-inter">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 flex-shrink-0" />
                <span className="text-[var(--text-heading)]">
                  {totalCorrect} {language === 'bn' ? 'সঠিক' : 'Correct'}
                </span>
                <span className="text-[11px] text-[var(--text-muted)] font-normal">
                  ({correctPercent.toFixed(1)}%)
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-500 flex-shrink-0" />
                <span className="text-[var(--text-heading)]">
                  {totalWrong} {language === 'bn' ? 'ভুল' : 'Wrong'}
                </span>
                <span className="text-[11px] text-[var(--text-muted)] font-normal">
                  ({wrongPercent.toFixed(1)}%)
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-400 flex-shrink-0" />
                <span className="text-[var(--text-heading)]">
                  {totalSkipped} {language === 'bn' ? 'স্কিপড' : 'Skipped'}
                </span>
                <span className="text-[11px] text-[var(--text-muted)] font-normal">
                  ({skippedPercent.toFixed(1)}%)
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* 3. STATISTICS: 4 Clean Statistic Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          {/* Correct Card */}
          <div
            className="p-3 rounded-xl border dark:bg-emerald-950/20 dark:border-emerald-800/30 flex items-start justify-between"
            style={isDark ? undefined : { backgroundColor: '#E8F8F2', borderColor: '#A7E3CF' }}
          >
            <div className="space-y-0.5 min-w-0">
              <span className="text-[10px] sm:text-[11px] font-semibold text-[#065F46] dark:text-emerald-300 block truncate">
                {language === 'bn' ? 'সঠিক' : 'Correct'}
              </span>
              <span className="text-lg sm:text-xl font-bold font-inter text-[#10B981] dark:text-emerald-400 block leading-tight glow-stat">
                {totalCorrect}
              </span>
              <span className="text-[10px] font-medium font-inter text-[#10B981] dark:text-emerald-400/80 block">
                {correctPercent.toFixed(1)}%
              </span>
            </div>
            <div
              className="w-7 h-7 rounded-lg dark:bg-emerald-500/10 dark:text-emerald-400 flex items-center justify-center flex-shrink-0 mt-0.5"
              style={isDark ? undefined : { backgroundColor: '#D1F4E6', color: '#10B981' }}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
            </div>
          </div>

          {/* Wrong Card */}
          <div
            className="p-3 rounded-xl border dark:bg-rose-950/20 dark:border-rose-800/30 flex items-start justify-between"
            style={isDark ? undefined : { backgroundColor: '#FDECEF', borderColor: '#F3B6C4' }}
          >
            <div className="space-y-0.5 min-w-0">
              <span className="text-[10px] sm:text-[11px] font-semibold text-[#9F1239] dark:text-rose-300 block truncate">
                {language === 'bn' ? 'ভুল' : 'Wrong'}
              </span>
              <span className="text-lg sm:text-xl font-bold font-inter text-[#F43F5E] dark:text-rose-400 block leading-tight glow-stat">
                {totalWrong}
              </span>
              <span className="text-[10px] font-medium font-inter text-[#F43F5E] dark:text-rose-400/80 block">
                {wrongPercent.toFixed(1)}%
              </span>
            </div>
            <div
              className="w-7 h-7 rounded-lg dark:bg-rose-500/10 dark:text-rose-400 flex items-center justify-center flex-shrink-0 mt-0.5"
              style={isDark ? undefined : { backgroundColor: '#FCD6DC', color: '#F43F5E' }}
            >
              <XCircle className="w-3.5 h-3.5" />
            </div>
          </div>

          {/* Skipped Card */}
          <div
            className="p-3 rounded-xl border dark:bg-amber-950/20 dark:border-amber-800/30 flex items-start justify-between"
            style={isDark ? undefined : { backgroundColor: '#FFF8E1', borderColor: '#F2D58A' }}
          >
            <div className="space-y-0.5 min-w-0">
              <span className="text-[10px] sm:text-[11px] font-semibold text-[#92400E] dark:text-amber-300 block truncate">
                {language === 'bn' ? 'স্কিপড' : 'Skipped'}
              </span>
              <span className="text-lg sm:text-xl font-bold font-inter text-[#F59E0B] dark:text-amber-400 block leading-tight glow-stat">
                {totalSkipped}
              </span>
              <span className="text-[10px] font-medium font-inter text-[#F59E0B] dark:text-amber-400/80 block">
                {skippedPercent.toFixed(1)}%
              </span>
            </div>
            <div
              className="w-7 h-7 rounded-lg dark:bg-amber-500/10 dark:text-amber-400 flex items-center justify-center flex-shrink-0 mt-0.5"
              style={isDark ? undefined : { backgroundColor: '#FDE68A', color: '#F59E0B' }}
            >
              <Clock3 className="w-3.5 h-3.5" />
            </div>
          </div>

          {/* Questions Card */}
          <div
            className="p-3 rounded-xl border dark:bg-blue-950/20 dark:border-blue-800/30 flex items-start justify-between"
            style={isDark ? undefined : { backgroundColor: '#EAF2FF', borderColor: '#B8D0F5' }}
          >
            <div className="space-y-0.5 min-w-0">
              <span className="text-[10px] sm:text-[11px] font-semibold text-[#1E40AF] dark:text-blue-300 block truncate">
                {language === 'bn' ? 'মোট প্রশ্ন' : 'Questions'}
              </span>
              <span className="text-lg sm:text-xl font-bold font-inter text-[#3B82F6] dark:text-blue-400 block leading-tight glow-stat">
                {totalAttemptedQuestions}
              </span>
              <span className="text-[10px] font-medium font-inter text-[#3B82F6] dark:text-blue-400/80 block">
                {language === 'bn' ? 'মোট' : 'Total'}
              </span>
            </div>
            <div
              className="w-7 h-7 rounded-lg dark:bg-blue-500/10 dark:text-blue-400 flex items-center justify-center flex-shrink-0 mt-0.5"
              style={isDark ? undefined : { backgroundColor: '#DBEAFE', color: '#3B82F6' }}
            >
              <FileQuestion className="w-3.5 h-3.5" />
            </div>
          </div>
        </div>

        {/* 4. SECONDARY BREAKDOWN: Thin Segmented Bar */}
        <div className="space-y-2 pt-2 border-t border-[var(--border-color)]">
          <div className="w-full h-2 rounded-full bg-[var(--surface-primary)] overflow-hidden flex shadow-xs">
            {correctPercent > 0 && (
              <div
                className="h-full bg-emerald-500 transition-all duration-500"
                style={{ width: `${correctPercent}%` }}
                title={`Correct: ${totalCorrect} (${correctPercent.toFixed(1)}%)`}
              />
            )}
            {wrongPercent > 0 && (
              <div
                className="h-full bg-rose-500 transition-all duration-500"
                style={{ width: `${wrongPercent}%` }}
                title={`Wrong: ${totalWrong} (${wrongPercent.toFixed(1)}%)`}
              />
            )}
            {skippedPercent > 0 && (
              <div
                className="h-full bg-amber-400 transition-all duration-500"
                style={{ width: `${skippedPercent}%` }}
                title={`Skipped: ${totalSkipped} (${skippedPercent.toFixed(1)}%)`}
              />
            )}
          </div>

          <div className="flex items-center justify-between text-[11px] font-inter text-[var(--text-secondary)] font-medium pt-0.5">
            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
              <span>
                {language === 'bn' ? 'সঠিক' : 'Correct'} <span className="font-bold text-[var(--text-heading)]">{totalCorrect}</span> ({correctPercent.toFixed(1)}%)
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 flex-shrink-0" />
              <span>
                {language === 'bn' ? 'ভুল' : 'Wrong'} <span className="font-bold text-[var(--text-heading)]">{totalWrong}</span> ({wrongPercent.toFixed(1)}%)
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 flex-shrink-0" />
              <span>
                {language === 'bn' ? 'স্কিপড' : 'Skipped'} <span className="font-bold text-[var(--text-heading)]">{totalSkipped}</span> ({skippedPercent.toFixed(1)}%)
              </span>
            </div>
          </div>
        </div>
      </div>
      </AnimatedView>

      {/* 5. COMPLETED QUIZZES HISTORY */}
      <div className="space-y-2 pt-1">
        <AnimatedView>
        <div className="flex items-center justify-between">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-1.5">
            <ClipboardList className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'সম্পন্নকৃত কুইজের তালিকা' : 'Completed Quizzes History'}</span>
          </h4>
          <span className="text-[10px] text-[var(--text-muted)] font-inter font-medium">
            {language === 'bn' ? 'সর্বশেষ ৫টি' : 'Recent 5'}
          </span>
        </div>
        </AnimatedView>

        <div className="space-y-2">
          {attempts.slice(0, 5).map((attempt, idx) => {
            const questions = attempt.questions || [];
            let qCorrect = 0;
            let qWrong = 0;
            let qSkipped = 0;

            questions.forEach((q) => {
              const ans = attempt.selectedAnswers ? attempt.selectedAnswers[q.id] : null;
              if (ans === undefined || ans === null) {
                qSkipped++;
              } else if (ans === q.correctAnswer) {
                qCorrect++;
              } else {
                qWrong++;
              }
            });

            const qTotal = questions.length;
            const qPct = qTotal > 0 ? Math.round((qCorrect / qTotal) * 100) : 0;

            const submittedDate = attempt.submittedAt
              ? new Date(attempt.submittedAt).toLocaleDateString(
                  language === 'bn' ? 'bn-BD' : 'en-US',
                  { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
                )
              : '';

            return (
              <AnimatedView key={`${attempt.id || attempt.attemptId || 'att'}_${idx}`} staggerIndex={idx}>
              <div
                id={`quiz-attempt-card-${idx}`}
                className="p-3 rounded-xl glass-panel border border-[var(--border-color)] space-y-1.5 hover:border-[var(--border-hover)] transition-colors"
              >
                {/* Hierarchy Path & Title */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1 text-[10px] text-[var(--text-secondary)] truncate">
                      <span className="truncate">{attempt.courseTitle || 'Course'}</span>
                      {attempt.subjectTitle && (
                        <>
                          <span>›</span>
                          <span className="truncate">{attempt.subjectTitle}</span>
                        </>
                      )}
                    </div>
                    <h5 className="text-xs font-semibold text-[var(--text-heading)] truncate">
                      {attempt.lectureTitle || attempt.chapterTitle || attempt.subjectTitle}
                    </h5>
                  </div>

                  {/* Percentage Badge */}
                  <div className="px-2 py-0.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] font-inter font-bold text-[11px] flex-shrink-0">
                    {qPct}%
                  </div>
                </div>

                {/* Score & Breakdown Row */}
                <div className="flex items-center justify-between text-[11px] pt-1.5 border-t border-[var(--border-color)]/60">
                  <div className="flex items-center gap-2.5 font-medium">
                    <span className="text-[var(--text-heading)]">
                      {language === 'bn' ? 'স্কোর:' : 'Score:'}{' '}
                      <span className="font-inter font-bold text-[var(--brand-primary)]">{qCorrect}</span>/{qTotal}
                    </span>

                    {/* Breakdown Pills */}
                    <div className="flex items-center gap-1.5 text-[10px] font-inter">
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                        ✓{qCorrect}
                      </span>
                      <span className="text-rose-600 dark:text-rose-400 font-semibold">
                        ✗{qWrong}
                      </span>
                      {qSkipped > 0 && (
                        <span className="text-amber-600 dark:text-amber-400 font-semibold">
                          ?{qSkipped}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Submission Date */}
                  {submittedDate && (
                    <span className="text-[10px] text-[var(--text-secondary)] flex items-center gap-1 font-normal">
                      <Calendar className="w-2.5 h-2.5" />
                      <span>{submittedDate}</span>
                    </span>
                  )}
                </div>
              </div>
              </AnimatedView>
            );
          })}
        </div>
      </div>
    </div>
  );
};

