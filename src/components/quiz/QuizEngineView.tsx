import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { QuizStartConfig, QuizQuestion, QuizAttempt } from '../../types';
import { saveQuizAttempt } from '../../lib/quizService';
import {
  buildActiveQuizPersistenceKey,
  buildStableQuestionId,
  isQuestionLocked,
  tryLockQuizAnswer,
} from '../../lib/courseLeaderboardLogic';
import {
  awardCourseLeaderboardPointsForAttempt,
  type AwardLeaderboardResult,
} from '../../lib/courseLeaderboardService';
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
  Info,
  X,
  Check,
  Loader2,
  Lock,
} from 'lucide-react';

type AnswerSaveState = 'idle' | 'saving' | 'saved' | 'error';

interface QuizEngineViewProps {
  config: QuizStartConfig;
  allLectureQuestions: QuizQuestion[];
  onComplete: (attempt: QuizAttempt, leaderboardResult?: AwardLeaderboardResult) => void;
  onCancel: () => void;
}

function generateStableAttemptId(userId: string): string {
  const safeUid = (userId || 'student').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'student';
  const rand = Math.random().toString(36).slice(2, 10);
  return `attempt_${safeUid}_${Date.now()}_${rand}`;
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
  const activeUserId = currentUser?.uid || currentUser?.id || 'guest';

  // User-scoped storage key for refresh, Android app close/reopen, and resume persistence
  const persistenceKey = buildActiveQuizPersistenceKey({
    userId: activeUserId,
    mode: config.mode || 'exam',
    courseId: config.courseId,
    chapterId: config.chapterId,
    lectureId: config.lectureId,
  });

  // 1. Strict Question Session State
  const [selectedQuestions, setSelectedQuestions] = useState<QuizQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number | null>>({});
  const [lockedQuestionIds, setLockedQuestionIds] = useState<string[]>([]);
  const [answerSaveStates, setAnswerSaveStates] = useState<Record<string, AnswerSaveState>>({});
  const [attemptId, setAttemptId] = useState<string>('');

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

  // Synchronous guards to block rapid double-taps, duplicate saves, and double-submissions
  const hasAutoSubmitted = useRef<boolean>(false);
  const hasSubmittedRef = useRef<boolean>(false);
  const selectedAnswersRef = useRef<Record<string, number | null>>({});
  const lockedQuestionIdsRef = useRef<string[]>([]);
  const inFlightSaveQuestionIdsRef = useRef<Set<string>>(new Set());
  const attemptIdRef = useRef<string>('');
  const selectedQuestionsRef = useRef<QuizQuestion[]>([]);
  const startTimeMsRef = useRef<number>(startTimeMs);
  const endTimeMsRef = useRef<number>(endTimeMs);

  selectedAnswersRef.current = selectedAnswers;
  lockedQuestionIdsRef.current = lockedQuestionIds;
  attemptIdRef.current = attemptId;
  selectedQuestionsRef.current = selectedQuestions;
  startTimeMsRef.current = startTimeMs;
  endTimeMsRef.current = endTimeMs;

  // Verify persistence write synchronously + readback so failed saves are accurately surfaced
  const writeSessionSnapshot = useCallback(
    (payload: {
      attemptId: string;
      questions: QuizQuestion[];
      answers: Record<string, number | null>;
      lockedIds: string[];
      index: number;
      startMs: number;
      endMs: number;
    }): boolean => {
      try {
        if (typeof window === 'undefined' || !window.localStorage) {
          return false;
        }
        const serialized = JSON.stringify({
          version: 2,
          userId: activeUserId,
          attemptId: payload.attemptId,
          courseId: config.courseId,
          subjectId: config.subjectId,
          chapterId: config.chapterId,
          lectureId: config.lectureId,
          questions: payload.questions,
          selectedAnswers: payload.answers,
          lockedQuestionIds: payload.lockedIds,
          currentIndex: payload.index,
          startTimeMs: payload.startMs,
          endTimeMs: payload.endMs,
        });
        window.localStorage.setItem(persistenceKey, serialized);
        // Lightweight readback verification for critical locked answers
        const readBack = window.localStorage.getItem(persistenceKey);
        return typeof readBack === 'string' && readBack.length > 0;
      } catch (e) {
        console.warn('[QuizEngine] Error writing active session:', e);
        return false;
      }
    },
    [activeUserId, config.courseId, config.subjectId, config.chapterId, config.lectureId, persistenceKey]
  );

  // Initialize Quiz Session (with user-scoped localStorage restoration for refresh / app reopen / resume)
  useEffect(() => {
    hasAutoSubmitted.current = false;
    hasSubmittedRef.current = false;
    inFlightSaveQuestionIdsRef.current.clear();

    // Filter questions strictly matching selected chapterId/lectureId, hierarchy, and valid answer key
    const strictMatching = allLectureQuestions.filter((q) => {
      if (q.status === 'inactive' || q.isActive === false) return false;
      if (typeof q.correctAnswer !== 'number' || q.correctAnswer < 0 || q.correctAnswer > 3) {
        return false;
      }
      if (config.courseId && q.courseId && q.courseId.trim() !== config.courseId.trim()) return false;
      if (config.subjectId && q.subjectId && q.subjectId.trim() !== config.subjectId.trim()) return false;
      if (config.lectureId) {
        return q.lectureId?.trim() === config.lectureId.trim();
      }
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

    // Check for persisted active attempt belonging to THIS user and scope
    let restored = false;
    try {
      const saved = window.localStorage.getItem(persistenceKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        const matchUser = !parsed.userId || parsed.userId === activeUserId;
        const matchCourse = !parsed.courseId || parsed.courseId === config.courseId;
        const matchScope = config.lectureId
          ? parsed.lectureId === config.lectureId
          : parsed.chapterId === config.chapterId;

        if (
          matchUser &&
          matchCourse &&
          matchScope &&
          Array.isArray(parsed.questions) &&
          parsed.questions.length === config.selectedQuestionCount
        ) {
          const now = Date.now();
          const end = parsed.endTimeMs || parsed.startTimeMs + totalDurationSeconds * 1000;
          const remaining = Math.max(0, Math.ceil((end - now) / 1000));

          if (remaining > 0) {
            const restoredAnswers: Record<string, number | null> = parsed.selectedAnswers || {};
            const restoredLockedSet = new Set<string>(
              Array.isArray(parsed.lockedQuestionIds) ? parsed.lockedQuestionIds : []
            );
            // Guarantee every already-answered question stays locked read-only upon resume
            Object.entries(restoredAnswers).forEach(([qKey, ans]) => {
              if (ans !== undefined && ans !== null) {
                restoredLockedSet.add(qKey);
              }
            });
            const restoredLockedIds = Array.from(restoredLockedSet);
            const restoredSaveStates: Record<string, AnswerSaveState> = {};
            restoredLockedIds.forEach((qKey) => {
              restoredSaveStates[qKey] = 'saved';
            });
            const stableAttemptId =
              typeof parsed.attemptId === 'string' && parsed.attemptId.trim()
                ? parsed.attemptId.trim()
                : generateStableAttemptId(activeUserId);
            const safeIndex = Math.min(
              Math.max(0, Number.isInteger(parsed.currentIndex) ? parsed.currentIndex : 0),
              parsed.questions.length - 1
            );

            selectedQuestionsRef.current = parsed.questions;
            selectedAnswersRef.current = restoredAnswers;
            lockedQuestionIdsRef.current = restoredLockedIds;
            attemptIdRef.current = stableAttemptId;
            startTimeMsRef.current = parsed.startTimeMs;
            endTimeMsRef.current = end;

            setSelectedQuestions(parsed.questions);
            setSelectedAnswers(restoredAnswers);
            setLockedQuestionIds(restoredLockedIds);
            setAnswerSaveStates(restoredSaveStates);
            setAttemptId(stableAttemptId);
            setCurrentIndex(safeIndex);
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
      const newAttemptId = generateStableAttemptId(activeUserId);

      selectedQuestionsRef.current = sampled;
      selectedAnswersRef.current = {};
      lockedQuestionIdsRef.current = [];
      attemptIdRef.current = newAttemptId;
      startTimeMsRef.current = now;
      endTimeMsRef.current = end;

      setSelectedQuestions(sampled);
      setSelectedAnswers({});
      setLockedQuestionIds([]);
      setAnswerSaveStates({});
      setAttemptId(newAttemptId);
      setCurrentIndex(0);
      setStartTimeMs(now);
      setEndTimeMs(end);
      setTimeLeftSeconds(totalDurationSeconds);

      writeSessionSnapshot({
        attemptId: newAttemptId,
        questions: sampled,
        answers: {},
        lockedIds: [],
        index: 0,
        startMs: now,
        endMs: end,
      });
    }
  }, [config.courseId, config.chapterId, config.lectureId, config.selectedQuestionCount, activeUserId, persistenceKey]);

  // Persist current question index quietly on navigation
  const persistNavigationIndex = (nextIdx: number) => {
    writeSessionSnapshot({
      attemptId: attemptIdRef.current,
      questions: selectedQuestionsRef.current,
      answers: selectedAnswersRef.current,
      lockedIds: lockedQuestionIdsRef.current,
      index: nextIdx,
      startMs: startTimeMsRef.current,
      endMs: endTimeMsRef.current,
    });
  };

  // Persist a locked answer and update per-question save status (never unlocks on error)
  const commitLockedAnswerSave = useCallback(
    (questionKey: string, indexAtSave: number) => {
      if (inFlightSaveQuestionIdsRef.current.has(questionKey)) return;
      inFlightSaveQuestionIdsRef.current.add(questionKey);

      setAnswerSaveStates((prev) => ({
        ...prev,
        [questionKey]: 'saving',
      }));

      // Use microtask/frame deferral so the locked highlight & disabled options paint immediately
      Promise.resolve().then(() => {
        const ok = writeSessionSnapshot({
          attemptId: attemptIdRef.current,
          questions: selectedQuestionsRef.current,
          answers: selectedAnswersRef.current,
          lockedIds: lockedQuestionIdsRef.current,
          index: indexAtSave,
          startMs: startTimeMsRef.current,
          endMs: endTimeMsRef.current,
        });

        inFlightSaveQuestionIdsRef.current.delete(questionKey);
        setAnswerSaveStates((prev) => ({
          ...prev,
          [questionKey]: ok ? 'saved' : 'error',
        }));

        if (!ok) {
          showToast(
            language === 'bn'
              ? 'উত্তরটি সংরক্ষণ করা যায়নি। আপনার নির্বাচিত উত্তর লক করা আছে — অনুগ্রহ করে "আবার চেষ্টা করুন" চাপুন।'
              : 'Could not save your answer. Your selection remains locked — please tap Retry.',
            'error'
          );
        }
      });
    },
    [language, showToast, writeSessionSnapshot]
  );

  // Instant Answer Locking Handler — applies to ALL quiz modes (Practice, Exam, Chapter, Lecture, Course)
  const handleSelectOption = (optionIndex: number) => {
    if (completedAttempt || isSubmitting || hasSubmittedRef.current) return;
    const currentQuestion = selectedQuestions[currentIndex];
    if (!currentQuestion) return;

    const questionKey = currentQuestion.id;
    const lockResult = tryLockQuizAnswer({
      currentAnswers: selectedAnswersRef.current,
      lockedQuestionIds: lockedQuestionIdsRef.current,
      questionId: questionKey,
      optionIndex,
    });

    // Reject immediately if already locked (protects against rapid multi-taps even before save completes)
    if (!lockResult.accepted) return;

    // Update synchronous refs first so back-to-back taps in the same tick are blocked immediately
    selectedAnswersRef.current = lockResult.nextAnswers;
    lockedQuestionIdsRef.current = lockResult.nextLockedQuestionIds;

    // Update UI immediately: highlight selected option + disable all options for this question
    setSelectedAnswers(lockResult.nextAnswers);
    setLockedQuestionIds(lockResult.nextLockedQuestionIds);

    // Save immediately; Next remains disabled until save succeeds
    commitLockedAnswerSave(questionKey, currentIndex);
  };

  // Retry saving the ORIGINAL locked selection (never unlocks or replaces the answer)
  const handleRetrySaveCurrentAnswer = () => {
    const currentQuestion = selectedQuestions[currentIndex];
    if (!currentQuestion) return;
    const questionKey = currentQuestion.id;
    if (!isQuestionLocked(questionKey, selectedAnswersRef.current, lockedQuestionIdsRef.current)) {
      return;
    }
    commitLockedAnswerSave(questionKey, currentIndex);
  };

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
        void handleFinalSubmission(true);
      }
    }, 1000);

    return () => clearInterval(timerInterval);
  }, [endTimeMs, completedAttempt, isSubmitting]);

  // Skip Handler (preserves ability to explicitly skip unanswered questions without unlocking locked ones)
  const handleSkipQuestion = () => {
    if (currentIndex < selectedQuestions.length - 1) {
      const nextIdx = currentIndex + 1;
      setCurrentIndex(nextIdx);
      persistNavigationIndex(nextIdx);
    } else {
      setIsSubmitModalOpen(true);
    }
  };

  // Next Handler (navigation ONLY; enabled strictly once current question answer is selected & saved)
  const handleNextQuestion = () => {
    const currentQuestion = selectedQuestions[currentIndex];
    if (!currentQuestion) return;
    const qKey = currentQuestion.id;
    const locked = isQuestionLocked(qKey, selectedAnswersRef.current, lockedQuestionIdsRef.current);
    const saved = answerSaveStates[qKey] === 'saved';
    if (!locked || !saved) return;

    if (currentIndex < selectedQuestions.length - 1) {
      const nextIdx = currentIndex + 1;
      setCurrentIndex(nextIdx);
      persistNavigationIndex(nextIdx);
    } else {
      setIsSubmitModalOpen(true);
    }
  };

  // Previous Handler (read-only display of previously locked answers)
  const handlePrevQuestion = () => {
    if (currentIndex > 0) {
      const prevIdx = currentIndex - 1;
      setCurrentIndex(prevIdx);
      persistNavigationIndex(prevIdx);
    }
  };

  // Final Submission Execution (idempotent using stable attemptId)
  const handleFinalSubmission = async (isAutoSubmit = false) => {
    if (isSubmitting || hasSubmittedRef.current) return;
    hasSubmittedRef.current = true;
    setIsSubmitting(true);
    setIsSubmitModalOpen(false);

    const finalAnswers = { ...selectedAnswersRef.current };
    const finalQuestions = selectedQuestionsRef.current;

    let answeredCount = 0;
    let skippedCount = 0;

    finalQuestions.forEach((q) => {
      const ans = finalAnswers[q.id];
      if (ans !== undefined && ans !== null) {
        answeredCount++;
      } else {
        skippedCount++;
      }
    });

    const now = Date.now();
    const timeTakenSeconds = Math.min(
      totalDurationSeconds,
      Math.max(1, Math.floor((now - startTimeMsRef.current) / 1000))
    );

    const stableAttemptId = attemptIdRef.current || generateStableAttemptId(activeUserId);

    const attempt: QuizAttempt = {
      id: stableAttemptId,
      attemptId: stableAttemptId,
      studentId: currentUser?.uid || currentUser?.id || 'anonymous_student',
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
      questionIds: finalQuestions.map((q) => buildStableQuestionId(q) || q.id),
      selectedAnswers: finalAnswers,
      questions: finalQuestions,
      answeredCount,
      skippedCount,
      startedAt: new Date(startTimeMsRef.current).toISOString(),
      submittedAt: new Date(now).toISOString(),
      timeLimitSeconds: totalDurationSeconds,
      timeTakenSeconds,
      status: isAutoSubmit ? 'auto_submitted' : 'completed',
    };

    // Save Attempt via quizService (preserves existing quizAttempts collection untouched)
    await saveQuizAttempt(attempt);

    // Update Course-wise Leaderboard atomically & idempotently (non-blocking for result screen)
    const leaderboardResult = await awardCourseLeaderboardPointsForAttempt({
      attempt,
      user: currentUser,
    });

    // Clear active session persistence ONLY after attempt submission completes
    try {
      window.localStorage.removeItem(persistenceKey);
    } catch {
      // Ignore cleanup errors
    }

    setIsSubmitting(false);

    if (isAutoSubmit) {
      showToast(
        language === 'bn' ? 'সময় শেষ! কুইজ অটোমেটিক সাবমিট হয়েছে।' : 'Time up! Quiz auto-submitted.',
        'info'
      );
    } else if (leaderboardResult.success && leaderboardResult.awardedPoints > 0) {
      showToast(
        language === 'bn'
          ? `কুইজ সাবমিট হয়েছে! +${leaderboardResult.awardedPoints} লিডারবোর্ড পয়েন্ট যুক্ত হয়েছে।`
          : `Quiz submitted! +${leaderboardResult.awardedPoints} leaderboard pts awarded.`,
        'success'
      );
    } else {
      showToast(
        language === 'bn' ? 'কুইজ সফলভাবে সাবমিট হয়েছে!' : 'Quiz submitted successfully!',
        'success'
      );
    }

    onComplete(attempt, leaderboardResult);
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
  const currentQuestionKey = currentQuestion.id;
  const currentAnswer = selectedAnswers[currentQuestionKey] ?? null;
  const isCurrentLocked = isQuestionLocked(currentQuestionKey, selectedAnswers, lockedQuestionIds);
  const currentSaveState: AnswerSaveState =
    answerSaveStates[currentQuestionKey] || (isCurrentLocked ? 'saved' : 'idle');
  const isCurrentAnswerSaved = isCurrentLocked && currentSaveState === 'saved';
  const isCurrentSaving = isCurrentLocked && currentSaveState === 'saving';
  const isCurrentSaveError = isCurrentLocked && currentSaveState === 'error';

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
        <div
          className={`absolute top-0 left-0 right-0 h-1.5 transition-colors ${
            isLowTime ? 'bg-yellow-500 animate-pulse' : 'bg-[var(--brand-primary)]'
          }`}
        />

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <span className="text-[10px] uppercase font-bold text-[var(--brand-primary)] tracking-wider truncate block">
              {config.subjectTitle} {config.chapterTitle ? `› ${config.chapterTitle}` : ''}
            </span>
            <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] truncate">
              {config.lectureTitle || config.chapterTitle || config.subjectTitle}
            </h3>
          </div>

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

          <button
            id="quiz-exit-btn"
            onClick={() => setIsCancelModalOpen(true)}
            className="w-8 h-8 rounded-xl bg-[var(--surface-secondary)] hover:bg-red-500/10 hover:text-red-500 transition-colors flex items-center justify-center text-[var(--text-primary)] cursor-pointer shrink-0"
            title="Exit Quiz"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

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
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-bold border border-[var(--brand-primary)]/20">
              <HelpCircle className="w-3.5 h-3.5" />
              <span>
                {language === 'bn' ? `প্রশ্ন নং ${currentIndex + 1}` : `Question #${currentIndex + 1}`}
                {isPracticeMode ? (language === 'bn' ? ' • প্র্যাকটিস মোড' : ' • Practice Mode') : ''}
              </span>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {isCurrentLocked && (
                <span
                  id="quiz-answer-locked-indicator"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-bold border border-[var(--brand-primary)]/25"
                >
                  <Lock className="w-3 h-3" />
                  <span>{language === 'bn' ? 'উত্তর লকড' : 'Locked'}</span>
                </span>
              )}
              {(currentQuestion.board || currentQuestion.year) && (
                <span className="px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] text-[var(--text-secondary)] text-[11px] font-semibold border border-[var(--border-color)]">
                  {[currentQuestion.board, currentQuestion.year].filter(Boolean).join(' • ')}
                </span>
              )}
            </div>
          </div>

          <h3 className="nx-h3 leading-relaxed">
            {currentQuestion.question}
          </h3>
        </div>

        {/* OPTIONS LIST — Locked immediately on first tap in ALL modes */}
        <div className="space-y-2.5">
          {currentQuestion.options.map((optionText, optIdx) => {
            const isSelected = currentAnswer === optIdx;
            const hasAnsweredPractice = isPracticeMode && isCurrentLocked && currentAnswer !== null;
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
              // Exam / non-practice mode: clean Nexora highlight with NO premature correctness reveal
              cardTone =
                'bg-[var(--brand-soft)] border-[var(--brand-primary)]/80 text-[var(--brand-primary)] adaptive-glow-edge';
              badgeTone = 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] shadow-xs';
              radioTone = 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-[var(--brand-on-primary)]';
              optionGlow = 'brand';
            } else if (isCurrentLocked) {
              // Unselected locked options remain readable and clearly non-interactive
              cardTone =
                'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)] opacity-70';
            }

            return (
              <button
                key={optIdx}
                type="button"
                id={`quiz-option-${currentIndex}-${optIdx}`}
                onClick={() => handleSelectOption(optIdx)}
                disabled={isCurrentLocked}
                aria-pressed={isSelected}
                aria-disabled={isCurrentLocked}
                data-glow={optionGlow}
                data-glow-level={optionGlow ? 2 : undefined}
                data-glow-selected={optionGlow ? 'true' : undefined}
                className={`w-full min-h-[48px] p-3.5 sm:p-4 rounded-xl text-left transition-all duration-150 cursor-pointer border flex items-center justify-between gap-3 disabled:cursor-not-allowed ${cardTone}`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-lg text-xs font-bold flex items-center justify-center flex-shrink-0 transition-all duration-150 ${badgeTone}`}
                  >
                    {letter}
                  </div>
                  <span className="text-xs sm:text-sm font-semibold leading-snug">
                    {optionText}
                  </span>
                </div>

                <div
                  className={`w-5 h-5 rounded-full border flex items-center justify-center flex-shrink-0 transition-all duration-150 ${radioTone}`}
                >
                  {(isSelected || (hasAnsweredPractice && isCorrectOption)) &&
                    (isWrongSelected ? (
                      <X className="w-3.5 h-3.5 stroke-[3]" />
                    ) : (
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    ))}
                </div>
              </button>
            );
          })}
        </div>

        {/* INLINE SAVE STATUS / RETRY BANNER (Never unlocks the question on error) */}
        {isCurrentSaving && (
          <div className="px-3.5 py-2.5 rounded-xl bg-[var(--brand-soft)]/60 border border-[var(--brand-primary)]/20 text-[var(--brand-primary)] text-xs font-semibold flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>
              {language === 'bn' ? 'আপনার উত্তর সংরক্ষণ করা হচ্ছে...' : 'Saving your locked answer...'}
            </span>
          </div>
        )}

        {isCurrentSaveError && (
          <div
            id="quiz-answer-save-retry-banner"
            className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>
                {language === 'bn'
                  ? 'উত্তর সংরক্ষণ ব্যর্থ হয়েছে। নির্বাচিত উত্তর লক করা আছে।'
                  : 'Answer save failed. Your original selection remains locked.'}
              </span>
            </div>
            <button
              type="button"
              id="quiz-answer-retry-btn"
              onClick={handleRetrySaveCurrentAnswer}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer active:scale-95 transition-all shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{language === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}</span>
            </button>
          </div>
        )}

        {/* PRACTICE MODE INSTANT ANSWER & EXPLANATION REVEAL */}
        {isPracticeMode && isCurrentLocked && currentAnswer !== null && (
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
      <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] shadow-sm space-y-2.5 card-ambient-glow">
        <div className="flex items-center justify-between gap-2">
          {/* Previous Button */}
          <button
            type="button"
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
            type="button"
            id="quiz-skip-btn"
            disabled={isCurrentSaving}
            onClick={handleSkipQuestion}
            className="py-2.5 px-3.5 sm:px-4 rounded-xl text-xs font-bold text-yellow-600 hover:bg-yellow-500/10 border border-yellow-500/20 transition-all active:scale-95 cursor-pointer flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <span>{language === 'bn' ? 'স্কিপ করুন' : 'Skip'}</span>
          </button>

          {/* Next (disabled until answer selected & saved) or Submit Button */}
          {currentIndex < selectedQuestions.length - 1 ? (
            <button
              type="button"
              id="quiz-next-btn"
              disabled={!isCurrentAnswerSaved}
              onClick={handleNextQuestion}
              className={`py-2.5 px-4 sm:px-5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${
                isCurrentAnswerSaved
                  ? 'btn-nexora-primary active:scale-95 cursor-pointer'
                  : 'bg-[var(--surface-secondary)] text-[var(--text-muted)] border border-[var(--border-color)] opacity-55 cursor-not-allowed'
              }`}
            >
              <span>{language === 'bn' ? 'পরবর্তী' : 'Next'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              id="quiz-submit-trigger-btn"
              disabled={isCurrentSaving || isSubmitting}
              onClick={() => setIsSubmitModalOpen(true)}
              data-glow="green"
              data-glow-level={3}
              className="py-2.5 px-4 sm:px-5 rounded-xl text-xs font-bold bg-green-600 hover:bg-green-700 text-white transition-all active:scale-95 cursor-pointer flex items-center gap-1.5 glow-control disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{language === 'bn' ? 'সাবমিট করুন' : 'Submit'}</span>
            </button>
          )}
        </div>

        {currentIndex < selectedQuestions.length - 1 && !isCurrentLocked && (
          <p className="text-[11px] text-center text-[var(--text-muted)]">
            {language === 'bn'
              ? 'পরবর্তী প্রশ্নে যেতে একটি অপশন নির্বাচন করুন (প্রথম ট্যাপেই উত্তর লক হবে)।'
              : 'Select an option to unlock Next (your first tap locks the answer).'}
          </p>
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
                type="button"
                onClick={() => setIsSubmitModalOpen(false)}
                className="py-2.5 rounded-xl border border-[var(--border-color)] text-[var(--text-primary)] font-bold text-xs hover:bg-[var(--surface-secondary)] cursor-pointer"
              >
                {language === 'bn' ? 'ফিরে যান' : 'Back'}
              </button>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleFinalSubmission(false)}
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
                  ? 'আপনার বর্তমান লক করা উত্তরগুলো সংরক্ষিত থাকবে এবং পরে পুনরায় শুরু করলে ফিরে পাবেন।'
                  : 'Your locked answers are saved so you can resume this attempt later.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsCancelModalOpen(false)}
                className="py-2.5 rounded-xl border border-[var(--border-color)] text-[var(--text-primary)] font-bold text-xs hover:bg-[var(--surface-secondary)] cursor-pointer"
              >
                {language === 'bn' ? 'চালিয়ে যান' : 'Continue Quiz'}
              </button>

              <button
                type="button"
                onClick={() => {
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

      {/* COMPLETED ATTEMPT MODAL (legacy fallback kept inert) */}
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
            </div>
            <div className="p-3 rounded-xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20 text-[11px] text-[var(--brand-primary)] font-semibold flex items-center gap-2">
              <Info className="w-4 h-4 flex-shrink-0" />
              <span>
                {language === 'bn'
                  ? 'আপনার উত্তরসমূহ সংরক্ষণ করা হয়েছে।'
                  : 'Your responses have been recorded safely.'}
              </span>
            </div>
            <button
              type="button"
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
