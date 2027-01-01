import React, { useEffect, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { useEffectiveCourse } from '../hooks/useEffectiveCourse';
import { TopBar } from '../components/common/TopBar';
import { EmptyState } from '../components/common/EmptyState';
import { AnimatedView } from '../components/common/AnimatedView';
import { LearnGraphicBanner } from '../components/learn/LearnGraphicBanner';
import {
  computeLectureProgress,
  computeSubjectProgress,
  getChapterLectures,
  getLocalizedTitle,
  getSubjectChapters,
  isFullLectureItem,
} from '../lib/learnLibraryUtils';
import { getBannerGlowStyle } from '../lib/adaptiveGlow';
import { formatChapterSerialLabel, getChapterSerialNumber } from '../lib/chapterOrderUtils';
import { ChevronRight, Layers } from 'lucide-react';

function hasChapterPrefix(title: string): boolean {
  return /^(chapter|ch\.?|অধ্যায়|অধ্যায়)\s*[\d০-৯]/i.test(title.trim());
}

export const LearnSubjectView: React.FC = () => {
  const { language } = useLanguage();
  const {
    currentUser,
    selectedCourse: rawSelectedCourse,
    selectedLearnSubjectId,
    openLearnChapter,
    goBack,
    hasActiveCourseAccess,
  } = useApp();
  const { effectiveCourse: selectedCourse, isLoadingLibrary } = useEffectiveCourse(rawSelectedCourse);

  // Preload Chapter view chunk so tapping a chapter card feels instant
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    void import('./LearnChapterView').catch(() => {});
  }, []);

  const hasAccess = selectedCourse ? hasActiveCourseAccess(selectedCourse.id) : false;

  const subject = useMemo(() => {
    if (!selectedCourse || !selectedLearnSubjectId) return null;
    return (selectedCourse.subjects || []).find((s) => s.id === selectedLearnSubjectId) || null;
  }, [selectedCourse, selectedLearnSubjectId]);

  const completedClassIdSet = useMemo(
    () => new Set(currentUser?.completedClassIds || []),
    [currentUser?.completedClassIds]
  );

  const chapters = useMemo(
    () => getSubjectChapters(subject, language),
    [subject, language]
  );

  const subjectStats = useMemo(
    () =>
      subject
        ? computeSubjectProgress(subject, completedClassIdSet, language)
        : { total: 0, completed: 0, percentage: 0, chapterCount: 0 },
    [subject, completedClassIdSet, language]
  );

  const chapterMetaList = useMemo(() => {
    return chapters
      .map((chapter) => {
        const lectures = getChapterLectures(chapter);
        const stats = computeLectureProgress(lectures, completedClassIdSet);
        const hasFullLecture = lectures.some((lec) => isFullLectureItem(lec));
        return { chapter, lectures, stats, hasFullLecture };
      })
      .filter((entry) => entry.lectures.length > 0);
  }, [chapters, completedClassIdSet]);



  if (!selectedCourse || !hasAccess || !subject) {
    return (
      <div className="min-h-screen flex flex-col">
        <TopBar
          title={language === 'bn' ? 'বিষয়' : 'Subject'}
          showBack={true}
          onBack={goBack}
          showSearch={false}
          showNotifications={false}
        />
        <div className="max-w-2xl mx-auto px-4 pt-8 pb-20 w-full">
          <EmptyState
            icon={Layers}
            title={language === 'bn' ? 'বিষয়টি পাওয়া যায়নি' : 'Subject not found'}
            description={
              language === 'bn'
                ? 'অনুগ্রহ করে আগের পেজে ফিরে গিয়ে আবার চেষ্টা করুন।'
                : 'Please go back and select a subject from your course.'
            }
            actionText={language === 'bn' ? 'ফিরে যান' : 'Go Back'}
            onAction={goBack}
          />
        </div>
      </div>
    );
  }

  const courseTitle = getLocalizedTitle(selectedCourse, language);
  const subjectTitle = getLocalizedTitle(subject, language);
  const subjectHint = `${subject.title || ''} ${subject.titleBn || ''}`;
  const isSubjectDone = subjectStats.total > 0 && subjectStats.completed === subjectStats.total;

  return (
    <div id="learn-subject-page" className="min-h-screen flex flex-col">
      <TopBar
        title={subjectTitle}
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
            {courseTitle}
          </button>
          <span aria-hidden="true" className="text-[var(--text-muted)] shrink-0">/</span>
          <span className="truncate font-semibold text-[var(--text-heading)]">{subjectTitle}</span>
        </nav>

        {/* Subject Summary Strip */}
        <AnimatedView
          yOffset={10}
          glow={isSubjectDone ? 'emerald' : undefined}
          glowStyle={
            isSubjectDone
              ? undefined
              : getBannerGlowStyle({
                  id: subject.id,
                  kind: 'subject',
                  title: subjectTitle,
                  subjectHint,
                })
          }
          glowIntensity="subtle"
        >
          <section className="rounded-2xl glass-panel p-4 sm:p-5 shadow-card space-y-3">
            <div className="space-y-1">
              <h2 className="nx-h2 [text-wrap:balance]">
                {subjectTitle}
              </h2>
              <p className="nx-meta font-normal text-[var(--text-secondary)] tabular-nums">
                {chapterMetaList.length}{' '}
                {language === 'bn'
                  ? 'টি অধ্যায়'
                  : chapterMetaList.length === 1
                  ? 'chapter'
                  : 'chapters'}
                <span aria-hidden="true" className="mx-1.5 text-[var(--text-muted)]">·</span>
                {subjectStats.total}{' '}
                {language === 'bn'
                  ? 'টি লেকচার'
                  : subjectStats.total === 1
                  ? 'lecture'
                  : 'lectures'}
                {subjectStats.completed > 0 && (
                  <>
                    <span aria-hidden="true" className="mx-1.5 text-[var(--text-muted)]">·</span>
                    <span
                      className={
                        isSubjectDone
                          ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                          : ''
                      }
                    >
                      {subjectStats.completed} {language === 'bn' ? 'সম্পন্ন' : 'completed'}
                    </span>
                  </>
                )}
              </p>
            </div>

            {subjectStats.total > 0 && (
              <div className="space-y-1.5">
                <div className="w-full h-1.5 rounded-full bg-[var(--surface-secondary)] overflow-visible">
                  <div
                    data-glow={subjectStats.percentage > 0 ? (isSubjectDone ? 'emerald' : 'brand') : undefined}
                    data-glow-level={subjectStats.percentage > 0 ? 2 : undefined}
                    className={`h-full rounded-full transition-[width] duration-300 ${
                      isSubjectDone ? 'bg-emerald-500' : 'bg-[var(--brand-primary)]'
                    } ${subjectStats.percentage > 0 ? 'glow-bar' : ''}`}
                    style={{ width: `${subjectStats.percentage}%` }}
                  />
                </div>
                <div className="flex justify-end text-[11px] font-bold tabular-nums text-[var(--brand-primary)] glow-stat">
                  {subjectStats.percentage}%
                </div>
              </div>
            )}
          </section>
        </AnimatedView>

        {/* Chapter Visual Banner Library */}
        <section aria-labelledby="learn-chapters-heading" className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <h3
              id="learn-chapters-heading"
              className="text-base sm:text-lg font-bold text-[var(--text-heading)]"
            >
              {language === 'bn' ? 'অধ্যায়সমূহ' : 'Chapters'}
            </h3>
            <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
              {chapterMetaList.length}{' '}
              {language === 'bn'
                ? 'টি অধ্যায়'
                : chapterMetaList.length === 1
                ? 'chapter'
                : 'chapters'}
            </span>
          </div>

          {chapterMetaList.length === 0 ? (
            <EmptyState
              icon={Layers}
              title={
                language === 'bn' ? 'এখনো কোনো অধ্যায় যুক্ত করা হয়নি' : 'No chapters yet'
              }
              description={
                language === 'bn'
                  ? 'এই বিষয়ে অধ্যায় যুক্ত হলে এখানে ব্যানারসহ দেখা যাবে।'
                  : 'Chapters added to this subject will appear here automatically.'
              }
            />
          ) : (
            <div id="learn-chapters-list" className="flex flex-col gap-4 w-full">
              {chapterMetaList.map(({ chapter, lectures, stats, hasFullLecture }, chIdx) => {
                const chapTitle = getLocalizedTitle(chapter, language);
                const isDone = stats.total > 0 && stats.completed === stats.total;
                const chapterSerial = getChapterSerialNumber(chapter, chIdx);
                const kicker = hasChapterPrefix(chapTitle)
                  ? subjectTitle
                  : `${formatChapterSerialLabel(chapterSerial, language)} · ${subjectTitle}`;

                return (
                  <AnimatedView
                    key={chapter.id || `chap_${chIdx}`}
                    staggerIndex={chIdx}
                    yOffset={16}
                    className="smooth-thumbnail-card"
                    glowStyle={getBannerGlowStyle({
                      id: chapter.id,
                      kind: 'chapter',
                      title: chapTitle,
                      subjectHint,
                      index: chapterSerial - 1,
                    })}
                    glowIntensity="soft"
                  >
                    <button
                      type="button"
                      id={`learn-chapter-card-${chapter.id}`}
                      onClick={() => openLearnChapter(chapter.id, subject.id, selectedCourse.id)}
                      className="group w-full text-left rounded-2xl colorful-learn-card border interactive-card nexora-soft-card nexora-soft-sheen overflow-hidden flex flex-col active:scale-[0.99] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                    >
                      <LearnGraphicBanner
                        id={chapter.id}
                        kind="chapter"
                        title={chapTitle}
                        kicker={kicker}
                        subjectHint={subjectHint}
                        progressPercent={stats.percentage}
                        index={chapterSerial - 1}
                      />

                      <div className="p-4 flex flex-col gap-2 w-full">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <h4 className="nx-card-title group-hover:text-[var(--brand-primary)] transition-colors">
                              {chapTitle}
                            </h4>
                            <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
                              <span>
                                {lectures.length}{' '}
                                {language === 'bn'
                                  ? 'টি লেকচার'
                                  : lectures.length === 1
                                  ? 'lecture'
                                  : 'lectures'}
                              </span>
                              {hasFullLecture && (
                                <>
                                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                                    {language === 'bn'
                                      ? 'ফুল লেকচার সহ'
                                      : 'Includes Full Lecture'}
                                  </span>
                                </>
                              )}
                              {stats.completed > 0 && (
                                <>
                                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                                  <span
                                    className={
                                      isDone
                                        ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                                        : ''
                                    }
                                  >
                                    {stats.completed}/{stats.total}{' '}
                                    {language === 'bn' ? 'সম্পন্ন' : 'done'}
                                  </span>
                                </>
                              )}
                              {chapter.isDemo && (
                                <>
                                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                                  <span className="font-semibold text-[var(--brand-primary)]">
                                    {language === 'bn' ? 'ডেমো' : 'Demo'}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <span className="w-7 h-7 rounded-full colorful-learn-chevron flex items-center justify-center shrink-0 mt-0.5 group-hover:translate-x-0.5">
                            <ChevronRight className="w-4 h-4" />
                          </span>
                        </div>

                        {stats.total > 0 && stats.completed > 0 && (
                          <div className="pt-1.5 w-full">
                            <div className="w-full h-1.5 rounded-full bg-black/5 dark:bg-white/10 overflow-visible">
                              <div
                                data-glow={stats.percentage > 0 ? (isDone ? 'emerald' : 'brand') : undefined}
                                data-glow-level={stats.percentage > 0 ? 2 : undefined}
                                className={`h-full rounded-full transition-[width] duration-300 ${
                                  isDone ? 'bg-emerald-500' : 'colorful-learn-progress'
                                } ${stats.percentage > 0 ? 'glow-bar' : ''}`}
                                style={{ width: `${stats.percentage}%` }}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    </button>
                  </AnimatedView>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
