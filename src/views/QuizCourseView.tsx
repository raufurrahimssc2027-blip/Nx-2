import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { useEffectiveCourse } from '../hooks/useEffectiveCourse';
import { TopBar } from '../components/common/TopBar';
import { EmptyState } from '../components/common/EmptyState';
import { AnimatedView } from '../components/common/AnimatedView';
import { LearnGraphicBanner } from '../components/learn/LearnGraphicBanner';
import { getBannerGlowStyle } from '../lib/adaptiveGlow';
import { formatChapterSerialLabel, getChapterSerialNumber } from '../lib/chapterOrderUtils';
import {
  getLocalizedTitle,
  getSortedSubjects,
  getSubjectChapters,
} from '../lib/learnLibraryUtils';
import {
  filterQuizQuestionsByMetadata,
  getAuthorizedChapterQuizQuestions,
  getQuizQuestionsByChapter,
} from '../lib/quizService';
import { Chapter, QuizQuestion, QuizStartConfig, QuizAttempt } from '../types';
import { QuizEngineView } from '../components/quiz/QuizEngineView';
import { QuizResultView } from '../components/quiz/QuizResultView';
import {
  awardCourseLeaderboardPointsForAttempt,
  type AwardLeaderboardResult,
} from '../lib/courseLeaderboardService';
import { pushBackHandler } from '../lib/backHandler';
import {
  getCachedViewDataSync,
  isCachedViewDataFreshSync,
  setCachedViewData,
} from '../lib/appViewCache';
import {
  HelpCircle,
  BookOpen,
  Layers,
  Play,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Clock,
  FileText,
  Sparkles,
  ChevronRight,
} from 'lucide-react';

function padTwo(num: number): string {
  return num < 10 ? `0${num}` : String(num);
}

function hasChapterPrefix(title: string): boolean {
  return /^(chapter|ch\.?|অধ্যায়|অধ্যায়|লেকচার|lecture)/i.test(title.trim());
}

export const QuizCourseView: React.FC = () => {
  const { language } = useLanguage();
  const {
    currentUser,
    selectedCourse: rawSelectedCourse,
    isCourseAccessExpired,
    hasActiveCourseAccess,
    goBack,
    showToast,
    setHideBottomNavigation,
    selectedQuizTarget,
    clearQuizTarget,
  } = useApp();
  const { effectiveCourse: selectedCourse } = useEffectiveCourse(rawSelectedCourse);

  const isUserAdmin = Boolean(
    currentUser &&
      (currentUser.role === 'admin' ||
        currentUser.role === 'super_admin' ||
        currentUser.adminRole === 'admin' ||
        currentUser.adminRole === 'super_admin' ||
        (currentUser as any).role === 'super_admin')
  );

  const hasAccess = selectedCourse
    ? isUserAdmin || hasActiveCourseAccess(selectedCourse.id)
    : false;

  const currentCourse = selectedCourse && hasAccess ? selectedCourse : null;

  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null);

  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [isGeneratingQuiz, setIsGeneratingQuiz] = useState<boolean>(false);
  const [generationError, setGenerationError] = useState<string | null>(null);

  const [selectedQuestionCount, setSelectedQuestionCount] = useState<number>(10);
  const [questionCountInput, setQuestionCountInput] = useState<string>('10');

  const [selectedTimeMinutes, setSelectedTimeMinutes] = useState<number>(30);
  const [timeMinutesInput, setTimeMinutesInput] = useState<string>('30');

  const [quizMode, setQuizMode] = useState<'exam' | 'practice'>('exam');
  const [boardFilter, setBoardFilter] = useState<string>('all');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [availableChapterQuestions, setAvailableChapterQuestions] = useState<QuizQuestion[]>([]);
  const [isLoadingCount, setIsLoadingCount] = useState<boolean>(false);

  const [preparedQuizConfig, setPreparedQuizConfig] = useState<QuizStartConfig | null>(null);
  const [activeQuizConfig, setActiveQuizConfig] = useState<QuizStartConfig | null>(null);
  const [completedAttempt, setCompletedAttempt] = useState<QuizAttempt | null>(null);
  const [completedLeaderboardResult, setCompletedLeaderboardResult] =
    useState<AwardLeaderboardResult | null>(null);
  const [isRetryingLeaderboardSync, setIsRetryingLeaderboardSync] = useState<boolean>(false);

  useEffect(() => {
    const isQuizActiveOrDone = activeQuizConfig !== null || completedAttempt !== null;
    setHideBottomNavigation(isQuizActiveOrDone);
    return () => {
      setHideBottomNavigation(false);
    };
  }, [activeQuizConfig, completedAttempt, setHideBottomNavigation]);

  // Intercept Android back press during active Quiz execution / results
  useEffect(() => {
    if (completedAttempt) {
      return pushBackHandler(() => {
        setCompletedAttempt(null);
        setActiveQuizConfig(null);
        return true;
      });
    }
  }, [completedAttempt]);

  useEffect(() => {
    if (activeQuizConfig && !completedAttempt) {
      return pushBackHandler(() => {
        const confirmExit = window.confirm(
          language === 'bn'
            ? 'আপনি কি নিশ্চিত যে কুইজ থেকে বের হতে চান? আপনার বর্তমান উত্তরগুলো বাতিল হবে।'
            : 'Are you sure you want to exit the quiz? Your current progress will be lost.'
        );
        if (confirmExit) {
          setActiveQuizConfig(null);
        }
        return true;
      });
    }
  }, [activeQuizConfig, completedAttempt, language]);

  // Reset state when opening a different course
  useEffect(() => {
    setSelectedSubjectId(null);
    setSelectedChapterId(null);
    setQuestions([]);
    setPreparedQuizConfig(null);
    setActiveQuizConfig(null);
    setCompletedAttempt(null);
    setGenerationError(null);
  }, [currentCourse?.id]);

  // Deep-link target handling for specific chapter quiz
  useEffect(() => {
    if (!selectedQuizTarget || !currentCourse) return;
    if (selectedQuizTarget.courseId && selectedQuizTarget.courseId !== currentCourse.id) return;

    if (selectedQuizTarget.chapterId) {
      for (const sub of getSortedSubjects(currentCourse)) {
        const subChapters = getSubjectChapters(sub, language);
        if (subChapters.some((ch) => ch.id === selectedQuizTarget.chapterId)) {
          setSelectedSubjectId(sub.id);
          setSelectedChapterId(selectedQuizTarget.chapterId);
          break;
        }
      }
    }

    clearQuizTarget();
  }, [selectedQuizTarget, currentCourse, clearQuizTarget, language]);

  const subjects = useMemo(() => getSortedSubjects(currentCourse), [currentCourse]);
  const currentSubject = subjects.find((s) => s.id === selectedSubjectId) || null;

  const chapters: Chapter[] = useMemo(
    () => getSubjectChapters(currentSubject, language),
    [currentSubject, language]
  );
  const hasChapters = chapters.length > 0;

  useEffect(() => {
    setGenerationError(null);
    setBoardFilter('all');
    setYearFilter('all');
  }, [selectedChapterId, selectedSubjectId, currentCourse?.id]);

  const currentChapter = hasChapters
    ? chapters.find((ch) => ch.id === selectedChapterId) || null
    : null;

  const handleBackNavigation = React.useCallback(() => {
    if (currentChapter || selectedChapterId) {
      setSelectedChapterId(null);
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    if (currentSubject || selectedSubjectId) {
      setSelectedSubjectId(null);
      setSelectedChapterId(null);
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    goBack();
  }, [currentChapter, selectedChapterId, currentSubject, selectedSubjectId, goBack]);

  // Intercept Android hardware back press during Subject/Chapter/Menu drill-down
  useEffect(() => {
    if (!activeQuizConfig && !completedAttempt && (currentSubject || currentChapter)) {
      return pushBackHandler(() => {
        handleBackNavigation();
        return true;
      });
    }
  }, [activeQuizConfig, completedAttempt, currentSubject, currentChapter, handleBackNavigation]);

  const availableBoards = useMemo(() => {
    const set = new Set<string>();
    availableChapterQuestions.forEach((q) => {
      if (q.board && q.board.trim()) set.add(q.board.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [availableChapterQuestions]);

  const availableYears = useMemo(() => {
    const set = new Set<string>();
    availableChapterQuestions.forEach((q) => {
      if (q.year && q.year.trim()) set.add(q.year.trim());
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableChapterQuestions]);

  const filteredAvailableQuestions = useMemo(
    () => filterQuizQuestionsByMetadata(availableChapterQuestions, { boardFilter, yearFilter }),
    [availableChapterQuestions, boardFilter, yearFilter]
  );

  const availableQuestionsCount: number | null = useMemo(() => {
    if (!currentCourse?.id) return null;
    if (isLoadingCount && availableChapterQuestions.length === 0) return null;
    return filteredAvailableQuestions.length;
  }, [
    currentCourse?.id,
    isLoadingCount,
    availableChapterQuestions.length,
    filteredAvailableQuestions.length,
  ]);

  useEffect(() => {
    if (
      availableQuestionsCount !== null &&
      availableQuestionsCount > 0 &&
      selectedQuestionCount > availableQuestionsCount
    ) {
      setSelectedQuestionCount(availableQuestionsCount);
      setQuestionCountInput(String(availableQuestionsCount));
    }
  }, [availableQuestionsCount]);

  useEffect(() => {
    if (!currentCourse?.id || !currentSubject?.id) {
      setAvailableChapterQuestions([]);
      setIsLoadingCount(false);
      return;
    }

    const targetChapId = currentChapter?.id || selectedChapterId;
    if (!targetChapId && hasChapters) {
      setAvailableChapterQuestions([]);
      setIsLoadingCount(false);
      return;
    }

    let isMounted = true;
    const cacheKey = `pub:quizQ:${currentCourse.id}:${currentSubject.id}:${targetChapId || 'all'}`;
    const cachedQs = getCachedViewDataSync<QuizQuestion[]>(cacheKey);
    if (Array.isArray(cachedQs)) {
      setAvailableChapterQuestions(cachedQs);
      setIsLoadingCount(false);
      if (isCachedViewDataFreshSync(cacheKey, 15 * 60 * 1000)) {
        return;
      }
    } else {
      setIsLoadingCount(true);
    }

    getQuizQuestionsByChapter(currentCourse.id, currentSubject?.id || '', targetChapId || '')
      .then((qs) => {
        if (!isMounted) return;
        const activeQs = qs.filter((q) => q.status !== 'inactive' && q.isActive !== false);
        setAvailableChapterQuestions(activeQs);
        setCachedViewData(cacheKey, activeQs);
        setIsLoadingCount(false);
      })
      .catch((err) => {
        if (!isMounted) return;
        console.warn('[QuizCourseView] Error checking active questions count:', err);
        setIsLoadingCount(false);
      });

    return () => {
      isMounted = false;
    };
  }, [currentCourse?.id, currentSubject?.id, selectedChapterId, currentChapter?.id, hasChapters]);

  const timeOptionsInMinutes = [5, 10, 15, 20, 30, 45, 60];
  const questionCountPresets = [5, 10, 15, 20, 25, 30];

  const handleQuestionCountInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawVal = e.target.value;
    setQuestionCountInput(rawVal);
    const parsed = parseInt(rawVal, 10);
    if (!isNaN(parsed) && parsed > 0) {
      setSelectedQuestionCount(parsed);
    } else if (rawVal === '') {
      setSelectedQuestionCount(0);
    }
  };

  const handleSelectQuestionPreset = (count: number) => {
    setSelectedQuestionCount(count);
    setQuestionCountInput(String(count));
  };

  const handleTimeMinutesInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawVal = e.target.value;
    setTimeMinutesInput(rawVal);
    const parsed = parseInt(rawVal, 10);
    if (!isNaN(parsed) && parsed > 0) {
      setSelectedTimeMinutes(parsed);
    } else if (rawVal === '') {
      setSelectedTimeMinutes(0);
    }
  };

  const handleSelectTimePreset = (mins: number) => {
    setSelectedTimeMinutes(mins);
    setTimeMinutesInput(String(mins));
  };

  const validateQuizSettings = (): { isValid: boolean; error?: string } => {
    if (!currentCourse?.id) {
      return {
        isValid: false,
        error: language === 'bn' ? 'কোর্স সিলেক্ট করা হয়নি।' : 'Course is not selected.',
      };
    }
    if (!currentSubject?.id) {
      return {
        isValid: false,
        error: language === 'bn' ? 'বিষয় সিলেক্ট করা হয়নি।' : 'Subject is not selected.',
      };
    }
    if (hasChapters && !selectedChapterId) {
      return {
        isValid: false,
        error: language === 'bn' ? 'অধ্যায় সিলেক্ট করা হয়নি।' : 'Chapter is not selected.',
      };
    }
    if (availableQuestionsCount !== null && availableQuestionsCount === 0) {
      return {
        isValid: false,
        error:
          language === 'bn'
            ? 'এই অধ্যায়ের জন্য এখনো কোনো কুইজ প্রস্তুত করা হয়নি।'
            : 'No quiz questions available for this chapter yet.',
      };
    }
    const qCount = parseInt(questionCountInput, 10);
    if (isNaN(qCount) || qCount <= 0) {
      return {
        isValid: false,
        error: language === 'bn' ? 'কমপক্ষে ১টি প্রশ্ন নির্ধারণ করুন।' : 'Select at least 1 question.',
      };
    }
    if (
      availableQuestionsCount !== null &&
      availableQuestionsCount > 0 &&
      qCount > availableQuestionsCount
    ) {
      return {
        isValid: false,
        error:
          language === 'bn'
            ? `এই অধ্যায়ের জন্য শুধুমাত্র ${availableQuestionsCount} টি সক্রিয় প্রশ্ন উপলব্ধ রয়েছে।`
            : `Only ${availableQuestionsCount} active questions are available for this chapter.`,
      };
    }
    const tMinutes = parseInt(timeMinutesInput, 10);
    if (isNaN(tMinutes) || tMinutes <= 0) {
      return {
        isValid: false,
        error:
          language === 'bn'
            ? 'কমপক্ষে ১ মিনিট সময় নির্বাচন করুন।'
            : 'Select at least 1 minute time limit.',
      };
    }
    return { isValid: true };
  };

  const validationResult = validateQuizSettings();

  const handleStartQuiz = async () => {
    const val = validateQuizSettings();
    if (!val.isValid) {
      showToast(val.error || 'Validation failed', 'error');
      return;
    }
    if (!currentCourse || !currentSubject) return;

    if (!isUserAdmin) {
      if (!hasActiveCourseAccess(currentCourse.id)) {
        const isExpired = isCourseAccessExpired(currentCourse.id);
        showToast(
          isExpired
            ? language === 'bn'
              ? 'আপনার এই কোর্সের অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে।'
              : 'Your access to this course has expired.'
            : language === 'bn'
            ? 'আপনি এই কোর্সে এনরোল করেননি বা আপনার অ্যাক্সেস সক্রিয় নয়।'
            : 'You do not have active access to this course.',
          'error'
        );
        return;
      }
    }

    const effectiveQuestionCount = Math.max(
      1,
      parseInt(questionCountInput, 10) || selectedQuestionCount
    );
    const effectiveTimeMinutes = Math.max(
      1,
      parseInt(timeMinutesInput, 10) || selectedTimeMinutes
    );

    setGenerationError(null);
    setIsGeneratingQuiz(true);

    try {
      const targetChapterId = (currentChapter?.id || selectedChapterId || '').trim();
      const authRes = await getAuthorizedChapterQuizQuestions({
        courseId: currentCourse.id.trim(),
        subjectId: currentSubject.id.trim(),
        chapterId: targetChapterId,
        studentUid: currentUser?.uid || currentUser?.id,
        studentEmail: currentUser?.email,
        userRole: isUserAdmin ? 'admin' : currentUser?.role || 'student',
        count: effectiveQuestionCount,
        boardFilter,
        yearFilter,
      });

      if (!authRes.authorized) {
        const errMsg =
          authRes.error ||
          (language === 'bn' ? 'কুইজের অ্যাক্সেস অনুমোদিত নয়।' : 'Unauthorized quiz access.');
        setGenerationError(errMsg);
        showToast(errMsg, 'error');
        setIsGeneratingQuiz(false);
        return;
      }

      const chapterQuestions: QuizQuestion[] = authRes.questions || [];

      if (chapterQuestions.length > 0) {
        setQuestions(chapterQuestions);

        const config: QuizStartConfig = {
          courseId: currentCourse.id,
          subjectId: currentSubject.id,
          chapterId: targetChapterId || null,
          courseTitle:
            language === 'bn' && currentCourse?.titleBn
              ? currentCourse.titleBn
              : currentCourse.title,
          subjectTitle:
            language === 'bn' && currentSubject?.titleBn
              ? currentSubject.titleBn
              : currentSubject.title,
          chapterTitle: currentChapter
            ? language === 'bn' && currentChapter.titleBn
              ? currentChapter.titleBn
              : currentChapter.title
            : null,
          totalAvailableQuestions: authRes.totalAvailable || chapterQuestions.length,
          selectedQuestionCount: Math.min(chapterQuestions.length, effectiveQuestionCount),
          selectedTimeMinutes: effectiveTimeMinutes,
          mode: quizMode,
          boardFilter,
          yearFilter,
          createdAt: new Date().toISOString(),
        };

        setPreparedQuizConfig(config);
        setActiveQuizConfig(config);
        setIsGeneratingQuiz(false);
        return;
      }

      if ((authRes as any)?.diagnosis) {
        console.warn('[QuizCourseView Diagnosis]:', (authRes as any).diagnosis);
      }

      const errMsg =
        language === 'bn'
          ? 'এই অধ্যায়ের জন্য এখনো কোনো কুইজ প্রস্তুত করা হয়নি।'
          : 'No quiz questions available for this chapter yet.';

      setGenerationError(errMsg);
      showToast(errMsg, 'error');
      setIsGeneratingQuiz(false);
      return;
    } catch (err: any) {
      console.error('[QuizCourseView] Quiz start error:', err);
      const errMsg = err?.message || 'কুইজ লোড করতে সমস্যা হয়েছে।';
      setGenerationError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setIsGeneratingQuiz(false);
    }
  };

  if (completedAttempt) {
    return (
      <QuizResultView
        attempt={completedAttempt}
        leaderboardResult={completedLeaderboardResult}
        isRetryingLeaderboardSync={isRetryingLeaderboardSync}
        onRetryLeaderboardSync={async () => {
          if (isRetryingLeaderboardSync) return;
          setIsRetryingLeaderboardSync(true);
          try {
            const res = await awardCourseLeaderboardPointsForAttempt({
              attempt: completedAttempt,
              user: currentUser,
            });
            setCompletedLeaderboardResult(res);
          } finally {
            setIsRetryingLeaderboardSync(false);
          }
        }}
        onClose={() => {
          setCompletedAttempt(null);
          setCompletedLeaderboardResult(null);
        }}
        onRetake={() => {
          setCompletedAttempt(null);
          setCompletedLeaderboardResult(null);
          if (preparedQuizConfig) {
            setActiveQuizConfig(preparedQuizConfig);
          }
        }}
      />
    );
  }

  if (activeQuizConfig) {
    return (
      <QuizEngineView
        config={activeQuizConfig}
        allLectureQuestions={questions}
        onComplete={(attempt, leaderboardResult) => {
          setActiveQuizConfig(null);
          setCompletedLeaderboardResult(leaderboardResult || null);
          setCompletedAttempt(attempt);
        }}
        onCancel={() => {
          setActiveQuizConfig(null);
        }}
      />
    );
  }

  if (!currentCourse) {
    return (
      <div className="min-h-screen app-canvas flex flex-col w-full">
        <TopBar
          title={language === 'bn' ? 'কোর্স কুইজ' : 'Course Quiz'}
          showBack={true}
          onBack={goBack}
          showSearch={false}
          showNotifications={false}
        />
        <div className="max-w-2xl mx-auto w-full px-4 pt-8 pb-24">
          <AnimatedView>
            <EmptyState
              icon={HelpCircle}
              title={language === 'bn' ? 'কোর্স পাওয়া যায়নি' : 'Course not available'}
              description={
                language === 'bn'
                  ? 'এই কোর্সের কুইজে আপনার সক্রিয় অ্যাক্সেস নেই অথবা কোর্সটি পাওয়া যায়নি।'
                  : 'You do not have active access to this course quiz.'
              }
              actionLabel={language === 'bn' ? 'কুইজ তালিকায় ফিরে যান' : 'Back to Quiz Courses'}
              onAction={goBack}
            />
          </AnimatedView>
        </div>
      </div>
    );
  }

  const courseTitle =
    language === 'bn'
      ? currentCourse.titleBn || currentCourse.title
      : currentCourse.title || currentCourse.titleBn;

  const subjectTitle = currentSubject ? getLocalizedTitle(currentSubject, language) : '';
  const chapterTitle = currentChapter ? getLocalizedTitle(currentChapter, language) : '';

  const viewStage: 'subjects' | 'chapters' | 'menu' = !currentSubject
    ? 'subjects'
    : hasChapters && !currentChapter
    ? 'chapters'
    : 'menu';

  const topBarTitle =
    viewStage === 'subjects'
      ? courseTitle
      : viewStage === 'chapters'
      ? subjectTitle
      : chapterTitle || subjectTitle;

  return (
    <div id="quiz-course-page" className="min-h-screen app-canvas flex flex-col w-full">
      <TopBar
        title={topBarTitle}
        showBack={true}
        onBack={handleBackNavigation}
        showSearch={false}
        showNotifications={false}
      />

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 pt-4 pb-16 space-y-6">
        {/* STAGE 1: SUBJECTS ONLY */}
        {viewStage === 'subjects' && (
          <>
            {subjects.length === 0 ? (
              <AnimatedView>
                <EmptyState
                  icon={BookOpen}
                  title={
                    language === 'bn'
                      ? 'এখনো কোনো বিষয় যুক্ত করা হয়নি'
                      : 'No subjects available'
                  }
                  description={
                    language === 'bn'
                      ? 'এই কোর্সে বিষয় যুক্ত হলে এখানে দেখা যাবে।'
                      : 'No subjects available in this course yet.'
                  }
                  actionLabel={language === 'bn' ? 'ফিরে যান' : 'Go Back'}
                  onAction={goBack}
                />
              </AnimatedView>
            ) : (
              <section aria-labelledby="quiz-subjects-heading" className="space-y-3.5">
                <AnimatedView>
                  <div className="flex items-center justify-between gap-3">
                    <h2
                      id="quiz-subjects-heading"
                      className="text-base sm:text-lg font-bold text-[var(--text-heading)] flex items-center gap-2"
                    >
                      <BookOpen className="w-5 h-5 text-[var(--brand-primary)]" />
                      <span>{language === 'bn' ? 'বিষয়সমূহ' : 'Subjects'}</span>
                    </h2>
                    <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
                      {subjects.length}{' '}
                      {language === 'bn'
                        ? 'টি বিষয়'
                        : subjects.length === 1
                        ? 'subject'
                        : 'subjects'}
                    </span>
                  </div>
                </AnimatedView>

                <div id="quiz-subjects-list" className="flex flex-col gap-4 w-full">
                  {subjects.map((sub, idx) => {
                    const subTitle = getLocalizedTitle(sub, language);
                    const subChapters = getSubjectChapters(sub, language);
                    const kicker =
                      language === 'bn'
                        ? `বিষয় ${padTwo(idx + 1)}`
                        : `Subject ${padTwo(idx + 1)}`;

                    return (
                      <AnimatedView
                        key={sub.id || `sub_${idx}`}
                        staggerIndex={idx}
                        yOffset={16}
                        className="smooth-thumbnail-card"
                        glowStyle={getBannerGlowStyle({
                          id: sub.id,
                          kind: 'subject',
                          title: subTitle,
                          subjectHint: `${sub.title || ''} ${sub.titleBn || ''}`,
                          index: idx,
                        })}
                        glowIntensity="soft"
                      >
                        <button
                          type="button"
                          id={`quiz-subject-card-${sub.id}`}
                          onClick={() => {
                            setSelectedSubjectId(sub.id);
                            setSelectedChapterId(null);
                            window.scrollTo({ top: 0, behavior: 'auto' });
                          }}
                          className="group w-full text-left rounded-2xl glass-panel border border-[var(--border-color)] hover:border-[var(--brand-primary)]/50 shadow-card overflow-hidden flex flex-col transition-[border-color,transform] duration-200 active:scale-[0.99] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                        >
                          <LearnGraphicBanner
                            id={sub.id}
                            kind="subject"
                            title={subTitle}
                            kicker={kicker}
                            subjectHint={`${sub.title || ''} ${sub.titleBn || ''}`}
                            index={idx}
                          />

                          <div className="p-4 flex items-start justify-between gap-3 w-full">
                            <div className="min-w-0 flex-1 space-y-1">
                              <h3 className="text-base sm:text-[17px] font-bold text-[var(--text-heading)] leading-snug group-hover:text-[var(--brand-primary)] transition-colors">
                                {subTitle}
                              </h3>
                              <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                                {subChapters.length}{' '}
                                {language === 'bn'
                                  ? 'টি অধ্যায়'
                                  : subChapters.length === 1
                                  ? 'chapter'
                                  : 'chapters'}
                              </p>
                            </div>
                            <ChevronRight className="w-5 h-5 text-[var(--text-muted)] group-hover:text-[var(--brand-primary)] group-hover:translate-x-0.5 transition-all shrink-0 mt-0.5" />
                          </div>
                        </button>
                      </AnimatedView>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}

        {/* STAGE 2: CHAPTERS ONLY */}
        {viewStage === 'chapters' && currentSubject && (
          <section aria-labelledby="quiz-chapters-heading" className="space-y-3.5">
            <AnimatedView>
              <div className="flex items-center justify-between gap-3">
                <h2
                  id="quiz-chapters-heading"
                  className="text-base sm:text-lg font-bold text-[var(--text-heading)] flex items-center gap-2"
                >
                  <Layers className="w-5 h-5 text-[var(--brand-primary)]" />
                  <span>{language === 'bn' ? 'অধ্যায়সমূহ' : 'Chapters'}</span>
                </h2>
                <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
                  {chapters.length}{' '}
                  {language === 'bn'
                    ? 'টি অধ্যায়'
                    : chapters.length === 1
                    ? 'chapter'
                    : 'chapters'}
                </span>
              </div>
            </AnimatedView>

            <div id="quiz-chapters-list" className="flex flex-col gap-4 w-full">
              {chapters.map((chap, idx) => {
                const chapTitle = getLocalizedTitle(chap, language);
                const chapterSerial = getChapterSerialNumber(chap, idx);
                const kicker = hasChapterPrefix(chapTitle)
                  ? subjectTitle
                  : `${formatChapterSerialLabel(chapterSerial, language)} · ${subjectTitle}`;
                const subjectHint = `${currentSubject.title || ''} ${currentSubject.titleBn || ''}`.trim();

                return (
                  <AnimatedView
                    key={chap.id || `chap_${idx}`}
                    staggerIndex={idx}
                    yOffset={16}
                    className="smooth-thumbnail-card"
                    glowStyle={getBannerGlowStyle({
                      id: chap.id,
                      kind: 'chapter',
                      title: chapTitle,
                      subjectHint,
                      index: chapterSerial - 1,
                    })}
                    glowIntensity="soft"
                  >
                    <button
                      type="button"
                      id={`quiz-chapter-card-${chap.id}`}
                      onClick={() => {
                        setSelectedChapterId(chap.id);
                        window.scrollTo({ top: 0, behavior: 'auto' });
                      }}
                      className="group w-full text-left rounded-2xl glass-panel border border-[var(--border-color)] hover:border-[var(--brand-primary)]/50 shadow-card overflow-hidden flex flex-col transition-[border-color,transform] duration-200 active:scale-[0.99] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                    >
                      <LearnGraphicBanner
                        id={chap.id}
                        kind="chapter"
                        title={chapTitle}
                        kicker={kicker}
                        subjectHint={subjectHint}
                        index={chapterSerial - 1}
                      />

                      <div className="p-4 flex items-start justify-between gap-3 w-full">
                        <div className="min-w-0 flex-1 space-y-1">
                          <h3 className="text-base font-bold text-[var(--text-heading)] leading-snug group-hover:text-[var(--brand-primary)] transition-colors">
                            {chapTitle}
                          </h3>
                          <p className="text-xs text-[var(--text-secondary)] truncate">
                            {subjectTitle}
                          </p>
                        </div>
                        <ChevronRight className="w-5 h-5 text-[var(--text-muted)] group-hover:text-[var(--brand-primary)] group-hover:translate-x-0.5 transition-all shrink-0 mt-0.5" />
                      </div>
                    </button>
                  </AnimatedView>
                );
              })}
            </div>
          </section>
        )}

        {/* STAGE 3: QUIZ SETTINGS & ACTION MENU ONLY */}
        {viewStage === 'menu' && (hasChapters ? currentChapter : currentSubject) && (
          <AnimatedView glow="blue" glowIntensity="subtle">
            <div className="glass-panel rounded-2xl border border-[#E4E8EF] dark:border-[var(--border-color)] p-6 md:p-8 shadow-sm card-ambient-glow">
              <div className="mb-6">
                <h2 className="nx-h1 text-[#172033] dark:text-[var(--text-heading)] mb-2 glow-heading">
                  {currentChapter
                    ? language === 'bn' && currentChapter.titleBn
                      ? currentChapter.titleBn
                      : currentChapter.title
                    : language === 'bn' && currentSubject?.titleBn
                    ? currentSubject.titleBn
                    : currentSubject?.title}
                </h2>
                <p className="nx-body text-[#667085] dark:text-[var(--text-secondary)]">
                  {language === 'bn' && currentSubject?.titleBn
                    ? currentSubject.titleBn
                    : currentSubject?.title}{' '}
                  • {courseTitle}
                  {availableQuestionsCount !== null && (
                    <span className="ml-2 font-semibold text-[#2563EB] dark:text-sky-400 glow-stat">
                      • {availableQuestionsCount} {language === 'bn' ? 'টি প্রশ্ন উপলব্ধ' : 'MCQs ready'}
                    </span>
                  )}
                </p>
              </div>

              <div className="space-y-8">
                {/* Quiz Mode Selection: Exam Mode vs Practice Mode */}
                <div className="space-y-3">
                  <label className="text-sm font-semibold text-[#172033] dark:text-[var(--text-primary)] flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#2563EB] dark:text-[var(--brand-primary)]" />
                    <span>{language === 'bn' ? 'কুইজ মোড নির্বাচন করুন' : 'Select Quiz Mode'}</span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setQuizMode('exam')}
                      className={`min-h-[44px] p-3.5 rounded-xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
                        quizMode === 'exam'
                          ? 'bg-[#EFF4FE] dark:bg-[var(--brand-soft)] border-[#2563EB] dark:border-[var(--brand-primary)] text-[#172033] dark:text-[var(--text-heading)] shadow-xs'
                          : 'bg-white dark:bg-[var(--surface-primary)] border-[#E4E8EF] dark:border-[var(--border-color)] text-[#667085] dark:text-[var(--text-secondary)] hover:border-[#2563EB]'
                      }`}
                    >
                      <div className="text-xs sm:text-sm font-bold flex items-center justify-between">
                        <span>{language === 'bn' ? 'এক্সাম মোড (Exam Mode)' : 'Exam Mode'}</span>
                        {quizMode === 'exam' && (
                          <CheckCircle2 className="w-4 h-4 text-[#2563EB] dark:text-[var(--brand-primary)]" />
                        )}
                      </div>
                      <p className="text-[11px] opacity-80 mt-1">
                        {language === 'bn'
                          ? 'সময়সীমা মেনে পরীক্ষা দিন এবং সাবমিটের পর একসাথে ফলাফল ও ব্যাখ্যা দেখুন।'
                          : 'Timed assessment — answers and explanations unlock after submission.'}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setQuizMode('practice')}
                      className={`min-h-[44px] p-3.5 rounded-xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
                        quizMode === 'practice'
                          ? 'bg-[#EFF4FE] dark:bg-[var(--brand-soft)] border-[#2563EB] dark:border-[var(--brand-primary)] text-[#172033] dark:text-[var(--text-heading)] shadow-xs'
                          : 'bg-white dark:bg-[var(--surface-primary)] border-[#E4E8EF] dark:border-[var(--border-color)] text-[#667085] dark:text-[var(--text-secondary)] hover:border-[#2563EB]'
                      }`}
                    >
                      <div className="text-xs sm:text-sm font-bold flex items-center justify-between">
                        <span>
                          {language === 'bn' ? 'প্র্যাকটিস মোড (Practice Mode)' : 'Practice Mode'}
                        </span>
                        {quizMode === 'practice' && (
                          <CheckCircle2 className="w-4 h-4 text-[#2563EB] dark:text-[var(--brand-primary)]" />
                        )}
                      </div>
                      <p className="text-[11px] opacity-80 mt-1">
                        {language === 'bn'
                          ? 'প্রতিটি প্রশ্নের উত্তর দেওয়ার সাথে সাথেই সঠিক উত্তর ও ব্যাখ্যা দেখুন।'
                          : 'Instant answer check & explanation immediately after each question.'}
                      </p>
                    </button>
                  </div>
                </div>

                {/* Optional Board & Year Metadata Filters */}
                {(availableBoards.length > 0 || availableYears.length > 0) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-[#F8FAFC] dark:bg-[var(--surface-secondary)]/50 border border-[#E4E8EF] dark:border-[var(--border-color)]">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="student-quiz-board-filter"
                        className="block text-xs font-bold text-[#172033] dark:text-[var(--text-heading)]"
                      >
                        {language === 'bn' ? 'বোর্ড ফিল্টার (ঐচ্ছিক)' : 'Board Filter (Optional)'}
                      </label>
                      <select
                        id="student-quiz-board-filter"
                        value={boardFilter}
                        onChange={(e) => setBoardFilter(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#E4E8EF] dark:border-[var(--border-color)] bg-white dark:bg-[var(--surface-primary)] text-xs font-semibold text-[#172033] dark:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                      >
                        <option value="all">
                          {language === 'bn' ? 'সকল বোর্ড / সাধারণ' : 'All Boards'}
                        </option>
                        {availableBoards.map((board) => (
                          <option key={board} value={board}>
                            {board}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="student-quiz-year-filter"
                        className="block text-xs font-bold text-[#172033] dark:text-[var(--text-heading)]"
                      >
                        {language === 'bn' ? 'সাল ফিল্টার (ঐচ্ছিক)' : 'Year Filter (Optional)'}
                      </label>
                      <select
                        id="student-quiz-year-filter"
                        value={yearFilter}
                        onChange={(e) => setYearFilter(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#E4E8EF] dark:border-[var(--border-color)] bg-white dark:bg-[var(--surface-primary)] text-xs font-semibold text-[#172033] dark:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                      >
                        <option value="all">{language === 'bn' ? 'সকল সাল' : 'All Years'}</option>
                        {availableYears.map((yr) => (
                          <option key={yr} value={yr}>
                            {yr}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* Number of Questions */}
                <div className="space-y-3">
                  <label className="text-sm font-semibold text-[#172033] dark:text-[var(--text-primary)] flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#2563EB] dark:text-[var(--brand-primary)]" />
                    <span>{language === 'bn' ? 'প্রশ্নের সংখ্যা' : 'Number of Questions'}</span>
                  </label>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="relative w-full sm:w-48">
                      <input
                        id="custom-quiz-question-count-input"
                        type="number"
                        min={1}
                        max={availableQuestionsCount || 500}
                        value={questionCountInput}
                        onChange={handleQuestionCountInputChange}
                        placeholder="10"
                        disabled={isGeneratingQuiz || availableQuestionsCount === 0}
                        className="w-full px-4 py-2.5 rounded-xl border border-[#E4E8EF] dark:border-[var(--border-color)] bg-white dark:bg-[var(--surface-primary)] text-[#172033] dark:text-[var(--text-heading)] font-semibold text-base focus:outline-none focus:border-[#2563EB] dark:focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[#2563EB]/20 transition-all pr-12"
                      />
                      <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#667085] dark:text-[var(--text-secondary)] pointer-events-none">
                        {language === 'bn' ? 'টি' : 'Qty'}
                      </span>
                    </div>
                    <span className="text-xs text-[#667085] dark:text-[var(--text-secondary)]">
                      {language === 'bn'
                        ? 'আপনার প্রয়োজন অনুযায়ী যেকোনো সংখ্যা টাইপ করুন'
                        : 'Type any custom number of questions'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-xs font-semibold text-[#667085] dark:text-[var(--text-secondary)] mr-1">
                      {language === 'bn' ? 'দ্রুত নির্বাচন:' : 'Quick Select:'}
                    </span>
                    {questionCountPresets.map((preset) => {
                      const isExceeded =
                        availableQuestionsCount !== null && preset > availableQuestionsCount;
                      const isSelected =
                        selectedQuestionCount === preset && questionCountInput === String(preset);

                      return (
                        <button
                          key={preset}
                          type="button"
                          disabled={isGeneratingQuiz || isExceeded || availableQuestionsCount === 0}
                          onClick={() => handleSelectQuestionPreset(preset)}
                          className={`px-3 py-1.5 rounded-lg font-semibold text-xs transition-colors border ${
                            isSelected
                              ? 'bg-[#2563EB] dark:bg-[var(--brand-primary)] text-white border-[#2563EB] dark:border-[var(--brand-primary)] shadow-sm'
                              : isExceeded
                              ? 'opacity-40 cursor-not-allowed bg-white dark:bg-[var(--surface-primary)] text-[#98A2B3] dark:text-[var(--text-muted)] border-[#E4E8EF] dark:border-[var(--border-color)]'
                              : 'bg-white dark:bg-[var(--surface-primary)] text-[#172033] dark:text-[var(--text-primary)] border-[#E4E8EF] dark:border-[var(--border-color)] hover:border-[#2563EB] dark:hover:border-[var(--brand-primary)] cursor-pointer'
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}

                    {availableQuestionsCount !== null && availableQuestionsCount > 30 && (
                      <button
                        type="button"
                        disabled={isGeneratingQuiz || availableQuestionsCount === 0}
                        onClick={() => handleSelectQuestionPreset(availableQuestionsCount)}
                        className={`px-3 py-1.5 rounded-lg font-semibold text-xs transition-colors border cursor-pointer ${
                          selectedQuestionCount === availableQuestionsCount &&
                          questionCountInput === String(availableQuestionsCount)
                            ? 'bg-[#2563EB] dark:bg-[var(--brand-primary)] text-white border-[#2563EB] dark:border-[var(--brand-primary)] shadow-sm'
                            : 'bg-white dark:bg-[var(--surface-primary)] text-[#2563EB] dark:text-blue-400 border-[#E4E8EF] dark:border-[var(--border-color)] hover:border-[#2563EB] dark:hover:border-[var(--brand-primary)] hover:bg-[#F0F5FF] dark:hover:bg-[var(--brand-soft)]'
                        }`}
                      >
                        {language === 'bn'
                          ? `সবগুলো (${availableQuestionsCount})`
                          : `All (${availableQuestionsCount})`}
                      </button>
                    )}
                  </div>

                  {availableQuestionsCount !== null &&
                    availableQuestionsCount > 0 &&
                    selectedQuestionCount > availableQuestionsCount && (
                      <div className="p-3 rounded-xl bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-900/30 text-red-600 dark:text-red-400 text-xs font-semibold flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>
                          {language === 'bn'
                            ? `এই অধ্যায়ের জন্য শুধুমাত্র ${availableQuestionsCount} টি সক্রিয় প্রশ্ন উপলব্ধ রয়েছে।`
                            : `Only ${availableQuestionsCount} active questions are available for this chapter.`}
                        </span>
                      </div>
                    )}
                </div>

                {/* Time Limit */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-sm font-semibold text-[#172033] dark:text-[var(--text-primary)] flex items-center gap-2">
                      <Clock className="w-4 h-4 text-[#2563EB] dark:text-[var(--brand-primary)]" />
                      <span>
                        {language === 'bn' ? 'কুইজের সময়সীমা (মিনিট)' : 'Time Limit (Minutes)'}
                      </span>
                    </label>
                    <span className="text-xs font-medium text-[#667085] dark:text-[var(--text-secondary)]">
                      {language === 'bn' ? '(কমপক্ষে ১ মিনিট)' : '(Min 1 minute)'}
                    </span>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="relative w-full sm:w-48">
                      <input
                        id="custom-quiz-time-minutes-input"
                        type="number"
                        min={1}
                        max={300}
                        value={timeMinutesInput}
                        onChange={handleTimeMinutesInputChange}
                        placeholder="30"
                        disabled={isGeneratingQuiz || availableQuestionsCount === 0}
                        className="w-full px-4 py-2.5 rounded-xl border border-[#E4E8EF] dark:border-[var(--border-color)] bg-white dark:bg-[var(--surface-primary)] text-[#172033] dark:text-[var(--text-heading)] font-semibold text-base focus:outline-none focus:border-[#2563EB] dark:focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[#2563EB]/20 transition-all pr-16"
                      />
                      <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#667085] dark:text-[var(--text-secondary)] pointer-events-none">
                        {language === 'bn' ? 'মিনিট' : 'Mins'}
                      </span>
                    </div>
                    <span className="text-xs text-[#667085] dark:text-[var(--text-secondary)]">
                      {language === 'bn'
                        ? 'আপনার প্রয়োজন অনুযায়ী কাস্টম সময় (মিনিট) নির্ধারণ করুন'
                        : 'Type any custom time limit in minutes'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-xs font-semibold text-[#667085] dark:text-[var(--text-secondary)] mr-1">
                      {language === 'bn' ? 'দ্রুত নির্বাচন:' : 'Quick Select:'}
                    </span>
                    {timeOptionsInMinutes.map((mins) => {
                      const isSelected =
                        selectedTimeMinutes === mins && timeMinutesInput === String(mins);
                      return (
                        <button
                          key={mins}
                          type="button"
                          disabled={isGeneratingQuiz || availableQuestionsCount === 0}
                          onClick={() => handleSelectTimePreset(mins)}
                          className={`px-3 py-1.5 rounded-lg font-semibold text-xs transition-colors border cursor-pointer ${
                            isSelected
                              ? 'bg-[#2563EB] dark:bg-[var(--brand-primary)] text-white border-[#2563EB] dark:border-[var(--brand-primary)] shadow-sm'
                              : 'bg-white dark:bg-[var(--surface-primary)] text-[#172033] dark:text-[var(--text-primary)] border-[#E4E8EF] dark:border-[var(--border-color)] hover:border-[#2563EB] dark:hover:border-[var(--brand-primary)]'
                          }`}
                        >
                          {mins} {language === 'bn' ? 'মিনিট' : 'min'}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Summary & Start Button */}
                <div className="pt-6 border-t border-[#E4E8EF] dark:border-[var(--border-subtle)]">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <span className="text-xs text-[#667085] dark:text-[var(--text-secondary)] uppercase tracking-wider font-semibold block mb-1">
                        {language === 'bn' ? 'নির্বাচিত সেটিং' : 'Selected Configuration'}
                      </span>
                      <div className="text-[#172033] dark:text-[var(--text-heading)] font-semibold text-base flex items-center gap-2">
                        <span>
                          {selectedQuestionCount} {language === 'bn' ? 'টি প্রশ্ন' : 'Questions'}
                        </span>
                        <span className="text-[#667085] dark:text-[var(--text-secondary)]">•</span>
                        <span>
                          {selectedTimeMinutes} {language === 'bn' ? 'মিনিট' : 'Minutes'}
                        </span>
                        {selectedQuestionCount > 0 && selectedTimeMinutes > 0 && (
                          <span className="text-xs font-medium text-[#667085] dark:text-[var(--text-secondary)] hidden md:inline-block">
                            (~{Math.round((selectedTimeMinutes * 60) / selectedQuestionCount)}{' '}
                            {language === 'bn' ? 'সেকেন্ড/প্রশ্ন' : 'sec/q'})
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      id="start-quiz-btn"
                      type="button"
                      disabled={isGeneratingQuiz || !validationResult.isValid}
                      onClick={handleStartQuiz}
                      className={`px-8 py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 active:scale-95 ${
                        validationResult.isValid && !isGeneratingQuiz
                          ? 'btn-nexora-primary cursor-pointer'
                          : 'bg-[#F2F4F7] dark:bg-[var(--surface-secondary)] text-[#98A2B3] dark:text-[var(--text-muted)] cursor-not-allowed opacity-70 transition-all shadow-sm'
                      }`}
                    >
                      {isGeneratingQuiz ? (
                        <>
                          <Loader2 className="w-5 h-5 animate-spin" />
                          <span>{language === 'bn' ? 'কুইজ প্রস্তুত হচ্ছে...' : 'Preparing Quiz...'}</span>
                        </>
                      ) : availableQuestionsCount === 0 ? (
                        <>
                          <AlertCircle className="w-4 h-4" />
                          <span>{language === 'bn' ? 'প্রশ্ন উপলব্ধ নেই' : 'No Questions Available'}</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4 fill-current" />
                          <span>{language === 'bn' ? 'কুইজ শুরু করুন' : 'Start Quiz'}</span>
                        </>
                      )}
                    </button>
                  </div>

                  {generationError && (
                    <div className="mt-4 p-3.5 rounded-xl bg-red-50 dark:bg-red-900/10 border border-red-100 dark:border-red-900/20 text-red-600 dark:text-red-400 text-sm flex items-start gap-2.5">
                      <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                      <div className="flex-1">
                        <p className="font-semibold">{generationError}</p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </AnimatedView>
        )}
      </main>
    </div>
  );
};
