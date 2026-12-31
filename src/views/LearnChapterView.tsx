import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { useEffectiveCourse } from '../hooks/useEffectiveCourse';
import { useServerClock } from '../hooks/useServerClock';
import { TopBar } from '../components/common/TopBar';
import { EmptyState } from '../components/common/EmptyState';
import { AnimatedView } from '../components/common/AnimatedView';
import { LearnGraphicBanner } from '../components/learn/LearnGraphicBanner';
import { StudentExamCard } from '../components/exam/StudentExamCard';
import { ExamRunnerModal, type ExamModalMode } from '../components/exam/ExamRunnerModal';
import {
  getCachedPublishedChapterExamsSync,
  getCachedStudentExamAttemptsSync,
  getStudentExamAttemptsForCourse,
  listPublishedChapterExams,
} from '../lib/studentExamService';
import {
  computeLectureProgress,
  getChapterLectures,
  getLecturePdfCount,
  getLectureResourceCount,
  getLectureSlides,
  getLocalizedTitle,
  getSubjectChapters,
  isFullLectureItem,
  recordLectureWatchHistory,
  sortChapterLectures,
} from '../lib/learnLibraryUtils';
import { getBannerGlowStyle } from '../lib/adaptiveGlow';
import type { ClassItem, ExamAttemptRecord, StudentExamSummary } from '../types';
import { CheckCircle2, ChevronRight, ClipboardList, FileText, Loader2, Video } from 'lucide-react';

function padTwo(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function hasLecturePrefix(title: string): boolean {
  return /^(lecture|lec\.?|লেকচার)\s*[\d০-৯]/i.test(title.trim());
}

export const LearnChapterView: React.FC = () => {
  const { language } = useLanguage();
  const {
    currentUser,
    selectedCourse: rawSelectedCourse,
    selectedLearnSubjectId,
    selectedLearnChapterId,
    openClassPlayer,
    openSlideViewer,
    goBack,
    hasActiveCourseAccess,
  } = useApp();
  const { effectiveCourse: selectedCourse, isLoadingLibrary } = useEffectiveCourse(rawSelectedCourse);

  const hasAccess = selectedCourse ? hasActiveCourseAccess(selectedCourse.id) : false;

  const subject = useMemo(() => {
    if (!selectedCourse || !selectedLearnSubjectId) return null;
    return (selectedCourse.subjects || []).find((s) => s.id === selectedLearnSubjectId) || null;
  }, [selectedCourse, selectedLearnSubjectId]);

  const chapter = useMemo(() => {
    if (!subject || !selectedLearnChapterId) return null;
    return getSubjectChapters(subject, language).find((c) => c.id === selectedLearnChapterId) || null;
  }, [subject, selectedLearnChapterId, language]);

  const completedClassIdSet = useMemo(
    () => new Set(currentUser?.completedClassIds || []),
    [currentUser?.completedClassIds]
  );

  const completedSlideIdSet = useMemo(
    () => new Set(currentUser?.completedSlideIds || []),
    [currentUser?.completedSlideIds]
  );

  const orderedLectures = useMemo(
    () => sortChapterLectures(getChapterLectures(chapter)),
    [chapter]
  );

  const { fullLectures, regularLectures } = useMemo(() => {
    const full: ClassItem[] = [];
    const regular: ClassItem[] = [];
    for (const lecture of orderedLectures) {
      if (isFullLectureItem(lecture)) {
        full.push(lecture);
      } else {
        regular.push(lecture);
      }
    }
    return { fullLectures: full, regularLectures: regular };
  }, [orderedLectures]);

  const chapterStats = useMemo(
    () => computeLectureProgress(orderedLectures, completedClassIdSet),
    [orderedLectures, completedClassIdSet]
  );

  // Chapter Tabs: Lectures | Exams (single shared omrExams system)
  const [activeChapterTab, setActiveChapterTab] = useState<'lectures' | 'exams'>('lectures');
  const [chapterExams, setChapterExams] = useState<StudentExamSummary[]>([]);
  const [isLoadingChapterExams, setIsLoadingChapterExams] = useState(false);
  const { serverNowMs, syncFromServerMs } = useServerClock(chapterExams);
  const [examAttemptsMap, setExamAttemptsMap] = useState<
    Record<string, { official?: ExamAttemptRecord; latestPractice?: ExamAttemptRecord }>
  >({});
  const [activeExamModal, setActiveExamModal] = useState<ExamModalMode | null>(null);

  useEffect(() => {
    setActiveChapterTab('lectures');
  }, [selectedLearnChapterId]);

  useEffect(() => {
    if (!selectedCourse?.id || !selectedLearnChapterId) {
      setChapterExams([]);
      setExamAttemptsMap({});
      setIsLoadingChapterExams(false);
      return;
    }

    let cancelled = false;
    // Synchronous 0ms hydration from cache (mirrors QuizCourseView — NO spinner when cached!)
    const cachedExams = getCachedPublishedChapterExamsSync(selectedCourse.id, selectedLearnChapterId);
    const cachedAttempts = currentUser?.uid
      ? getCachedStudentExamAttemptsSync(selectedCourse.id, currentUser.uid)
      : {};

    if (cachedExams) {
      setChapterExams(cachedExams);
      setExamAttemptsMap(cachedAttempts);
      setIsLoadingChapterExams(false);
    } else {
      setChapterExams([]);
      setExamAttemptsMap(cachedAttempts);
      setIsLoadingChapterExams(true);
    }

    Promise.all([
      listPublishedChapterExams(selectedCourse.id, selectedLearnChapterId),
      currentUser?.uid
        ? getStudentExamAttemptsForCourse(selectedCourse.id, currentUser.uid)
        : Promise.resolve({}),
    ])
      .then(([examRes, attemptsRes]) => {
        if (cancelled) return;
        setChapterExams(examRes.exams);
        syncFromServerMs(examRes.serverNowMs);
        setExamAttemptsMap(attemptsRes);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingChapterExams(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCourse?.id, selectedLearnChapterId, currentUser?.uid]);



  if (!selectedCourse || !hasAccess || !subject || !chapter) {
    return (
      <div className="min-h-screen flex flex-col">
        <TopBar
          title={language === 'bn' ? 'অধ্যায়' : 'Chapter'}
          showBack={true}
          onBack={goBack}
          showSearch={false}
          showNotifications={false}
        />
        <div className="max-w-2xl mx-auto px-4 pt-8 pb-20 w-full">
          <EmptyState
            icon={Video}
            title={language === 'bn' ? 'অধ্যায়টি পাওয়া যায়নি' : 'Chapter not found'}
            description={
              language === 'bn'
                ? 'অনুগ্রহ করে আগের পেজে ফিরে গিয়ে আবার চেষ্টা করুন।'
                : 'Please go back and select a chapter from this subject.'
            }
            actionText={language === 'bn' ? 'ফিরে যান' : 'Go Back'}
            onAction={goBack}
          />
        </div>
      </div>
    );
  }

  const subjectTitle = getLocalizedTitle(subject, language);
  const chapterTitle = getLocalizedTitle(chapter, language);
  const subjectHint = `${subject.title || ''} ${subject.titleBn || ''}`;
  const isChapterDone =
    chapterStats.total > 0 && chapterStats.completed === chapterStats.total;

  const handleOpenLecture = (cls: ClassItem) => {
    recordLectureWatchHistory({
      uid: currentUser?.uid || 'guest',
      cls,
      courseId: selectedCourse.id,
      subjectTitle,
      chapterTitle,
      language,
    });
    openClassPlayer(cls.id, selectedCourse.id);
  };

  const renderLectureCard = (
    cls: ClassItem,
    idx: number,
    isFeaturedFull: boolean,
    staggerIdx: number
  ) => {
    const clsTitle = getLocalizedTitle(cls, language);
    const isCompleted = completedClassIdSet.has(cls.id);
    const isLive = Boolean(cls.isLive || cls.liveStatus === 'live');
    const isUpcoming = cls.liveStatus === 'upcoming' && !isLive;
    const slides = getLectureSlides(cls);
    const pdfCount = getLecturePdfCount(cls);
    const resourceCount = getLectureResourceCount(cls);
    const hasVideo = Boolean(
      cls.videoUrl?.trim() ||
        cls.liveStreamUrl?.trim() ||
        (Array.isArray(cls.sources) && cls.sources.length > 0)
    );

    const kicker = isFeaturedFull
      ? language === 'bn'
        ? 'বিশেষ · সম্পূর্ণ অধ্যায়'
        : 'Featured · Complete chapter'
      : hasLecturePrefix(clsTitle)
      ? subjectTitle
      : language === 'bn'
      ? `লেকচার ${padTwo(idx + 1)}`
      : `Lecture ${padTwo(idx + 1)}`;

    const bannerSubtitle =
      isFeaturedFull && chapterTitle && chapterTitle !== clsTitle
        ? chapterTitle
        : !isFeaturedFull && clsTitle.length <= 22 && chapterTitle && chapterTitle !== clsTitle
        ? chapterTitle
        : undefined;

    const metaParts: React.ReactNode[] = [];

    if (isLive) {
      metaParts.push(
        <span key="live" className="font-semibold text-red-600 dark:text-red-400">
          {language === 'bn' ? 'লাইভ চলছে' : 'Live now'}
        </span>
      );
    } else if (isUpcoming) {
      metaParts.push(
        <span key="upcoming" className="font-semibold text-amber-600 dark:text-amber-400">
          {language === 'bn' ? 'আসন্ন' : 'Upcoming'}
        </span>
      );
    } else if (isCompleted) {
      metaParts.push(
        <span key="done" className="font-semibold text-emerald-600 dark:text-emerald-400">
          {language === 'bn' ? 'সম্পন্ন' : 'Completed'}
        </span>
      );
    } else if (isFeaturedFull) {
      metaParts.push(
        <span key="full" className="font-semibold text-amber-600 dark:text-amber-400">
          {language === 'bn' ? 'ফুল লেকচার' : 'Full Lecture'}
        </span>
      );
    }

    if (hasVideo) {
      metaParts.push(
        <span key="video">{language === 'bn' ? 'ভিডিও ক্লাস' : 'Video lesson'}</span>
      );
    }

    if (typeof cls.durationMinutes === 'number' && cls.durationMinutes > 0) {
      metaParts.push(
        <span key="dur">
          {cls.durationMinutes} {language === 'bn' ? 'মিনিট' : 'min'}
        </span>
      );
    }

    if (slides.length > 0) {
      metaParts.push(
        <span key="slides">
          {slides.length}{' '}
          {language === 'bn' ? 'টি স্লাইড' : slides.length === 1 ? 'slide' : 'slides'}
        </span>
      );
    }

    if (pdfCount > 0) {
      metaParts.push(<span key="pdfs">{pdfCount} PDF</span>);
    }

    if (resourceCount > 0) {
      metaParts.push(
        <span key="res">
          {resourceCount}{' '}
          {language === 'bn' ? 'টি লিংক' : resourceCount === 1 ? 'link' : 'links'}
        </span>
      );
    }

    if (cls.isDemo) {
      metaParts.push(
        <span key="demo" className="font-semibold text-[var(--brand-primary)]">
          {language === 'bn' ? 'ডেমো' : 'Demo'}
        </span>
      );
    }

    return (
      <AnimatedView
        key={cls.id || `cls_${staggerIdx}`}
        staggerIndex={staggerIdx}
        yOffset={16}
        className="smooth-thumbnail-card"
        glow={isLive ? 'red' : isFeaturedFull ? 'gold' : undefined}
        glowSecondary={isLive ? 'rose' : isFeaturedFull ? 'amber' : undefined}
        glowStyle={
          isLive || isFeaturedFull
            ? undefined
            : getBannerGlowStyle({
                id: cls.id,
                kind: 'lecture',
                title: clsTitle,
                subjectHint,
                isFullLecture: false,
                index: idx,
              })
        }
        glowIntensity={isLive || isFeaturedFull ? 'medium' : 'soft'}
      >
        <article
          className={`rounded-2xl glass-panel border shadow-card overflow-hidden flex flex-col transition-colors ${
            isLive
              ? 'border-red-500/45'
              : isFeaturedFull
              ? 'border-amber-500/40 dark:border-amber-400/35'
              : 'border-[var(--border-color)] hover:border-[var(--brand-primary)]/45'
          }`}
        >
          {/* Main Full-Card Clickable Trigger */}
          <button
            type="button"
            id={`learn-play-class-${cls.id}`}
            onClick={() => handleOpenLecture(cls)}
            className="group w-full text-left flex flex-col cursor-pointer transition-transform duration-200 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand-primary)]"
          >
            <LearnGraphicBanner
              id={cls.id}
              kind="lecture"
              title={clsTitle}
              kicker={kicker}
              subtitle={bannerSubtitle}
              subjectHint={subjectHint}
              isFullLecture={isFeaturedFull}
              isCompleted={isCompleted}
              isLive={isLive}
              progressPercent={isCompleted ? 100 : 0}
              index={idx}
            />

            <div className="p-4 flex items-start justify-between gap-3 w-full">
              <div className="min-w-0 flex-1 space-y-1">
                <h4
                  className={`text-base font-bold leading-snug transition-colors ${
                    isLive
                      ? 'text-red-600 dark:text-red-400'
                      : isFeaturedFull
                      ? 'text-[var(--text-heading)] group-hover:text-amber-600 dark:group-hover:text-amber-300'
                      : 'text-[var(--text-heading)] group-hover:text-[var(--brand-primary)]'
                  }`}
                >
                  {clsTitle}
                </h4>

                {metaParts.length > 0 && (
                  <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
                    {metaParts.map((part, pIdx) => (
                      <React.Fragment key={pIdx}>
                        {pIdx > 0 && (
                          <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                        )}
                        {part}
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>

              <ChevronRight
                className={`w-5 h-5 text-[var(--text-muted)] group-hover:translate-x-0.5 transition-all shrink-0 mt-0.5 ${
                  isLive
                    ? 'group-hover:text-red-500'
                    : isFeaturedFull
                    ? 'group-hover:text-amber-500 dark:group-hover:text-amber-400'
                    : 'group-hover:text-[var(--brand-primary)]'
                }`}
              />
            </div>
          </button>

          {/* Attached Lecture Slides (preserving direct slide viewer access) */}
          {slides.length > 0 && (
            <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] bg-[var(--surface-secondary)]/45">
              {slides.map((slideItem, sIdx) => {
                const isSlideDone = completedSlideIdSet.has(slideItem.id);
                const slideTitle =
                  language === 'bn'
                    ? slideItem.titleBn || slideItem.title || `ক্লাস স্লাইড ${sIdx + 1}`
                    : slideItem.title || `Class slide ${sIdx + 1}`;

                return (
                  <button
                    key={`${slideItem.id || 'slide'}_${sIdx}`}
                    type="button"
                    onClick={() => openSlideViewer(slideItem, cls)}
                    className="w-full min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-2.5 text-left hover:bg-[var(--brand-soft)]/70 transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                      <span className="text-xs font-semibold text-[var(--text-heading)] group-hover:text-[var(--brand-primary)] truncate transition-colors">
                        {slideTitle}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isSlideDone && (
                        <CheckCircle2
                          className="w-4 h-4 text-emerald-500 shrink-0"
                          aria-label={language === 'bn' ? 'সম্পন্ন' : 'Completed'}
                        />
                      )}
                      <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--brand-primary)] group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </article>
      </AnimatedView>
    );
  };

  return (
    <div id="learn-chapter-page" className="min-h-screen flex flex-col">
      <TopBar
        title={chapterTitle}
        showBack={true}
        onBack={goBack}
        showSearch={false}
        showNotifications={false}
      />

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 pt-3 pb-24 space-y-5">
        {/* Compact Breadcrumb */}
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] min-w-0"
        >
          <button
            type="button"
            onClick={goBack}
            className="truncate max-w-[48%] hover:text-[var(--brand-primary)] transition-colors cursor-pointer py-1"
          >
            {subjectTitle}
          </button>
          <span aria-hidden="true" className="text-[var(--text-muted)] shrink-0">/</span>
          <span className="truncate font-semibold text-[var(--text-heading)]">{chapterTitle}</span>
        </nav>

        {/* Chapter Summary Strip */}
        <AnimatedView
          yOffset={10}
          glow={isChapterDone ? 'emerald' : undefined}
          glowStyle={
            isChapterDone
              ? undefined
              : getBannerGlowStyle({
                  id: chapter.id,
                  kind: 'chapter',
                  title: chapterTitle,
                  subjectHint,
                })
          }
          glowIntensity="subtle"
        >
          <section className="rounded-2xl glass-panel border border-[var(--border-color)] p-4 sm:p-5 shadow-card space-y-3">
            <div className="space-y-1">
              <h2 className="nx-h2 [text-wrap:balance]">
                {chapterTitle}
              </h2>
              <p className="nx-meta font-normal text-[var(--text-secondary)] tabular-nums">
                {orderedLectures.length}{' '}
                {language === 'bn'
                  ? 'টি লেকচার'
                  : orderedLectures.length === 1
                  ? 'lecture'
                  : 'lectures'}
                {chapterStats.completed > 0 && (
                  <>
                    <span aria-hidden="true" className="mx-1.5 text-[var(--text-muted)]">·</span>
                    <span
                      className={
                        isChapterDone
                          ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                          : ''
                      }
                    >
                      {chapterStats.completed}/{chapterStats.total}{' '}
                      {language === 'bn' ? 'সম্পন্ন' : 'completed'}
                    </span>
                  </>
                )}
              </p>
            </div>

            {chapterStats.total > 0 && (
              <div className="space-y-1.5">
                <div className="w-full h-1.5 rounded-full bg-[var(--surface-secondary)] overflow-visible">
                  <div
                    data-glow={chapterStats.percentage > 0 ? (isChapterDone ? 'emerald' : 'brand') : undefined}
                    data-glow-level={chapterStats.percentage > 0 ? 2 : undefined}
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      isChapterDone ? 'bg-emerald-500' : 'bg-[var(--brand-primary)]'
                    } ${chapterStats.percentage > 0 ? 'glow-bar' : ''}`}
                    style={{ width: `${chapterStats.percentage}%` }}
                  />
                </div>
                <div className="flex justify-end text-[11px] font-bold tabular-nums text-[var(--brand-primary)] glow-stat">
                  {chapterStats.percentage}%
                </div>
              </div>
            )}
          </section>
        </AnimatedView>

        {/* Chapter Segmented Tabs: Lectures | Exams */}
        <div
          role="tablist"
          aria-label={language === 'bn' ? 'অধ্যায়ের বিভাগ' : 'Chapter sections'}
          className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)]"
        >
          <button
            id="chapter-tab-lectures"
            type="button"
            role="tab"
            aria-selected={activeChapterTab === 'lectures'}
            onClick={() => setActiveChapterTab('lectures')}
            className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              activeChapterTab === 'lectures'
                ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] shadow-sm border border-[var(--border-color)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-heading)]'
            }`}
          >
            <Video className="w-4 h-4 shrink-0" />
            <span>{language === 'bn' ? 'লেকচারসমূহ' : 'Lectures'}</span>
            <span className="text-[11px] opacity-75 tabular-nums">({orderedLectures.length})</span>
          </button>

          <button
            id="chapter-tab-exams"
            type="button"
            role="tab"
            aria-selected={activeChapterTab === 'exams'}
            onClick={() => setActiveChapterTab('exams')}
            className={`min-h-[42px] rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              activeChapterTab === 'exams'
                ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] shadow-sm border border-[var(--border-color)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-heading)]'
            }`}
          >
            <ClipboardList className="w-4 h-4 shrink-0" />
            <span>{language === 'bn' ? 'পরীক্ষাসমূহ' : 'Exams'}</span>
            <span className="text-[11px] opacity-75 tabular-nums">({chapterExams.length})</span>
          </button>
        </div>

        {activeChapterTab === 'exams' ? (
          <section id="learn-chapter-exams-list" className="space-y-3.5">
            {isLoadingChapterExams ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-[var(--text-secondary)]">
                <Loader2 className="w-6 h-6 animate-spin text-[var(--brand-primary)]" />
                <span className="text-xs font-medium">
                  {language === 'bn' ? 'পরীক্ষা লোড হচ্ছে...' : 'Loading exams...'}
                </span>
              </div>
            ) : chapterExams.length === 0 ? (
              <div className="rounded-2xl glass-panel border border-[var(--border-color)] py-12 px-5 text-center space-y-2">
                <ClipboardList className="w-9 h-9 mx-auto text-[var(--text-muted)]" />
                <p className="text-sm font-semibold text-[var(--text-heading)]">
                  এই চ্যাপ্টারে এখনো কোনো পরীক্ষা যুক্ত করা হয়নি।
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3.5">
                {chapterExams.map((exam) => (
                  <StudentExamCard
                    key={exam.id}
                    exam={exam}
                    subjectColorKey={subject.colorTheme}
                    serverNowMs={serverNowMs}
                    officialAttempt={examAttemptsMap[exam.id]?.official}
                    latestPracticeAttempt={examAttemptsMap[exam.id]?.latestPractice}
                    onOpenExam={(targetExam) =>
                      setActiveExamModal({
                        kind: 'entry',
                        exam: targetExam,
                        existingOfficialAttempt: examAttemptsMap[targetExam.id]?.official || null,
                        latestPracticeAttempt: examAttemptsMap[targetExam.id]?.latestPractice || null,
                        serverNowMsHint: serverNowMs,
                      })
                    }
                    onRetake={(targetExam) =>
                      setActiveExamModal({
                        kind: 'entry',
                        exam: targetExam,
                        existingOfficialAttempt: examAttemptsMap[targetExam.id]?.official || null,
                        latestPracticeAttempt: examAttemptsMap[targetExam.id]?.latestPractice || null,
                        serverNowMsHint: serverNowMs,
                      })
                    }
                    onViewResult={(targetExam, attempt) =>
                      setActiveExamModal({ kind: 'result', exam: targetExam, attempt })
                    }
                    onViewUnavailableResult={(targetExam, reason, attempt) =>
                      setActiveExamModal(
                        reason === 'locked_no_answers'
                          ? { kind: 'omr_locked_no_answers', exam: targetExam, attempt }
                          : { kind: 'no_result', exam: targetExam }
                      )
                    }
                    onViewLeaderboard={(targetExam) =>
                      setActiveExamModal({ kind: 'leaderboard', exam: targetExam })
                    }
                  />
                ))}
              </div>
            )}
          </section>
        ) : orderedLectures.length === 0 ? (
          <EmptyState
            icon={Video}
            title={
              language === 'bn' ? 'এখনো কোনো লেকচার যুক্ত করা হয়নি' : 'No lectures yet'
            }
            description={
              language === 'bn'
                ? 'এই অধ্যায়ে লেকচার যুক্ত হলে এখানে দেখা যাবে।'
                : 'Lectures added to this chapter will appear here automatically.'
            }
          />
        ) : (
          <div id="learn-lectures-list" className="space-y-6">
            {/* Featured Full Lecture(s) — Always First */}
            {fullLectures.length > 0 && (
              <section aria-labelledby="learn-full-lecture-heading" className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h3
                    id="learn-full-lecture-heading"
                    className="text-sm sm:text-base font-bold text-[var(--text-heading)]"
                  >
                    {language === 'bn' ? 'ফুল লেকচার' : 'Full Lecture'}
                  </h3>
                  <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                    {language === 'bn' ? 'এক ক্লাসে সম্পূর্ণ অধ্যায়' : 'Complete chapter'}
                  </span>
                </div>
                <div className="flex flex-col gap-4 w-full">
                  {fullLectures.map((cls, idx) => renderLectureCard(cls, idx, true, idx))}
                </div>
              </section>
            )}

            {/* Regular & Custom Lectures in Existing Order */}
            {regularLectures.length > 0 && (
              <section aria-labelledby="learn-regular-lectures-heading" className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <h3
                    id="learn-regular-lectures-heading"
                    className="text-sm sm:text-base font-bold text-[var(--text-heading)]"
                  >
                    {fullLectures.length > 0
                      ? language === 'bn'
                        ? 'লেকচার সমূহ'
                        : 'Lectures'
                      : language === 'bn'
                      ? 'সবগুলো লেকচার'
                      : 'All lectures'}
                  </h3>
                  <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
                    {regularLectures.length}{' '}
                    {language === 'bn'
                      ? 'টি লেকচার'
                      : regularLectures.length === 1
                      ? 'lecture'
                      : 'lectures'}
                  </span>
                </div>
                <div className="flex flex-col gap-4 w-full">
                  {regularLectures.map((cls, idx) =>
                    renderLectureCard(cls, idx, false, fullLectures.length + idx)
                  )}
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      <ExamRunnerModal
        state={activeExamModal}
        onClose={() => setActiveExamModal(null)}
        onAttemptUpdated={(updatedAttempt) => {
          setExamAttemptsMap((prev) => ({
            ...prev,
            [updatedAttempt.examId]: {
              ...prev[updatedAttempt.examId],
              ...(updatedAttempt.attemptType === 'official'
                ? { official: updatedAttempt }
                : { latestPractice: updatedAttempt }),
            },
          }));
        }}
      />
    </div>
  );
};
