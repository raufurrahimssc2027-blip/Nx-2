import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { useEffectiveCourse } from '../hooks/useEffectiveCourse';
import { TopBar } from '../components/common/TopBar';
import { EmptyState } from '../components/common/EmptyState';
import { RoutineViewerModal } from '../components/routine/RoutineViewerModal';
import { AnimatedView, AnimatedExpandCollapse } from '../components/common/AnimatedView';
import { LearnGraphicBanner } from '../components/learn/LearnGraphicBanner';
import {
  computeCourseProgress,
  computeSubjectProgress,
  getLocalizedTitle,
  getSortedSubjects,
  readContinueLearningItem,
  recordLectureWatchHistory,
} from '../lib/learnLibraryUtils';
import { getBannerGlowStyle } from '../lib/adaptiveGlow';
import { ClassItem } from '../types';
import {
  GraduationCap,
  Play,
  FileText,
  ChevronRight,
  ChevronDown,
  Calendar,
  BookOpen,
  Send,
  MessageSquare,
  Megaphone,
  Globe,
  Link as LinkIcon,
  PlayCircle,
  Users,
  ExternalLink,
} from 'lucide-react';

const RESOURCE_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Link: LinkIcon,
  Globe,
  Message: MessageSquare,
  Megaphone,
  File: FileText,
  Book: BookOpen,
  Play: PlayCircle,
  Group: Users,
  External: ExternalLink,
  Send,
};

function padTwo(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export const LearnCourseView: React.FC = () => {
  const { language, t } = useLanguage();
  const {
    currentUser,
    selectedCourse: rawSelectedCourse,
    openLearnSubject,
    openClassPlayer,
    goBack,
    hasActiveCourseAccess,
  } = useApp();
  const { effectiveCourse: selectedCourse } = useEffectiveCourse(rawSelectedCourse);

  const [isRoutineModalOpen, setIsRoutineModalOpen] = useState(false);
  const [isResourcesExpanded, setIsResourcesExpanded] = useState(false);

  useEffect(() => {
    setIsResourcesExpanded(false);
    setIsRoutineModalOpen(false);
  }, [selectedCourse?.id]);

  // Preload Subject and Chapter library chunks for instant drill-down navigation
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    void import('./LearnSubjectView').catch(() => {});
    void import('./LearnChapterView').catch(() => {});
  }, []);

  const completedClassIdSet = useMemo(
    () => new Set(currentUser?.completedClassIds || []),
    [currentUser?.completedClassIds]
  );

  const courseStats = useMemo(
    () => computeCourseProgress(selectedCourse, completedClassIdSet, language),
    [selectedCourse, completedClassIdSet, language]
  );

  const sortedSubjects = useMemo(() => getSortedSubjects(selectedCourse), [selectedCourse]);

  const subjectStatsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeSubjectProgress>>();
    for (const subject of sortedSubjects) {
      map.set(subject.id, computeSubjectProgress(subject, completedClassIdSet, language));
    }
    return map;
  }, [sortedSubjects, completedClassIdSet, language]);

  const enabledResources = useMemo(() => {
    if (!selectedCourse?.resources) return [];
    return selectedCourse.resources
      .filter((r) => r.enabled)
      .slice()
      .sort((a, b) => a.order - b.order);
  }, [selectedCourse?.resources]);

  const continueLearningItem = useMemo(
    () => readContinueLearningItem(selectedCourse, currentUser?.uid || 'guest', language),
    [selectedCourse, currentUser?.uid, language]
  );

  const handlePlayLecture = (
    cls: ClassItem,
    courseId: string,
    subjectTitle: string,
    chapterTitle: string
  ) => {
    recordLectureWatchHistory({
      uid: currentUser?.uid || 'guest',
      cls,
      courseId,
      subjectTitle,
      chapterTitle,
      language,
    });
    openClassPlayer(cls.id, courseId);
  };

  const hasAccess = selectedCourse ? hasActiveCourseAccess(selectedCourse.id) : false;

  if (!selectedCourse || !hasAccess) {
    return (
      <div className="min-h-screen flex flex-col">
        <TopBar
          title={t('myEnrolledCourses')}
          showBack={true}
          onBack={goBack}
          showSearch={false}
          showNotifications={false}
        />
        <div className="max-w-2xl mx-auto px-4 pt-8 pb-20 w-full">
          <EmptyState
            icon={GraduationCap}
            title={t('noEnrolledCourses')}
            description={t('noEnrolledCoursesDesc')}
            actionText={language === 'bn' ? 'ফিরে যান' : 'Go Back'}
            onAction={goBack}
          />
        </div>
      </div>
    );
  }

  const courseTitle = getLocalizedTitle(selectedCourse, language);

  return (
    <div id="learn-course-page" className="min-h-screen flex flex-col">
      <TopBar
        title={courseTitle}
        showBack={true}
        onBack={goBack}
        showSearch={false}
        showNotifications={false}
      />

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 pt-4 pb-24 space-y-5">
        {/* Course Progress Overview */}
        <AnimatedView yOffset={12} glow={courseStats.total > 0 && courseStats.percentage === 100 ? 'emerald' : 'blue'} glowIntensity="subtle">
          <section className="rounded-2xl glass-panel border border-[var(--border-color)] p-4 sm:p-5 shadow-card space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="nx-meta font-semibold text-[var(--brand-primary)]">
                  {language === 'bn' ? 'চলমান কোর্স' : 'Active course'}
                </p>
                <h2 className="nx-h2 [text-wrap:balance]">
                  {courseTitle}
                </h2>
              </div>

              {selectedCourse.routine?.fileUrl && (
                <button
                  id="btn-learn-view-routine"
                  type="button"
                  onClick={() => setIsRoutineModalOpen(true)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[var(--brand-soft)] hover:bg-[var(--brand-soft-hover)] text-[var(--brand-primary)] text-xs font-semibold flex items-center gap-1.5 transition-colors active:scale-[0.98] shrink-0 cursor-pointer whitespace-nowrap"
                >
                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                  <span>{language === 'bn' ? 'রুটিন' : 'Routine'}</span>
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                <span className="text-[var(--text-secondary)]">
                  {t('overallProgress')}
                  <span aria-hidden="true" className="mx-1.5 text-[var(--text-muted)]">·</span>
                  {courseStats.completed}/{courseStats.total}{' '}
                  {language === 'bn' ? 'সম্পন্ন' : 'completed'}
                </span>
                <span className="font-bold text-[var(--brand-primary)] glow-stat">
                  {courseStats.percentage}%
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-[var(--surface-secondary)] overflow-visible">
                <div
                  data-glow={courseStats.percentage > 0 ? 'brand' : undefined}
                  data-glow-level={courseStats.percentage > 0 ? 2 : undefined}
                  className={`h-full bg-[var(--brand-primary)] rounded-full transition-[width] duration-300 ${courseStats.percentage > 0 ? 'glow-bar' : ''}`}
                  style={{ width: `${courseStats.percentage}%` }}
                />
              </div>
            </div>
          </section>
        </AnimatedView>

        {/* Continue Learning */}
        {continueLearningItem && (
          <AnimatedView yOffset={12} delay={25} glow="blue" glowIntensity="soft">
            <button
              type="button"
              id="btn-learn-continue-learning"
              onClick={() =>
                handlePlayLecture(
                  continueLearningItem.cls,
                  continueLearningItem.courseId,
                  continueLearningItem.subjectTitle,
                  continueLearningItem.chapterTitle
                )
              }
              className="group w-full text-left rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/25 hover:border-[var(--brand-primary)]/50 p-4 flex items-center justify-between gap-3 transition-[border-color,transform] duration-200 active:scale-[0.99] cursor-pointer min-h-[60px] card-ambient-glow"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs font-semibold text-[var(--brand-primary)]">
                  {language === 'bn' ? 'পড়াশোনা চালিয়ে যান' : 'Continue learning'}
                </p>
                <p className="text-sm font-bold text-[var(--text-heading)] truncate">
                  {continueLearningItem.classTitle}
                </p>
                <p className="text-xs text-[var(--text-secondary)] truncate">
                  {[continueLearningItem.subjectTitle, continueLearningItem.chapterTitle]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <span className="w-10 h-10 rounded-full bg-[var(--brand-primary)] text-white flex items-center justify-center shrink-0 shadow-xs transition-transform duration-200 [@media(hover:hover)]:group-hover:scale-105">
                <Play className="w-4 h-4 fill-current ml-0.5" />
              </span>
            </button>
          </AnimatedView>
        )}

        {/* Links & Resources */}
        {enabledResources.length > 0 && (
          <AnimatedView yOffset={12} delay={40}>
            <div
              id="course-grouped-resources"
              className="rounded-2xl border border-[var(--border-color)] glass-panel overflow-hidden card-ambient-glow"
            >
              <button
                type="button"
                onClick={() => setIsResourcesExpanded((prev) => !prev)}
                aria-expanded={isResourcesExpanded}
                className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--surface-secondary)]/60 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <LinkIcon className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
                  <span className="text-sm font-semibold text-[var(--text-heading)] truncate">
                    {selectedCourse.resourceGroupName ||
                      (language === 'bn' ? 'লিংক ও রিসোর্স' : 'Links & resources')}
                  </span>
                  <span className="text-xs text-[var(--text-muted)] tabular-nums shrink-0">
                    ({enabledResources.length})
                  </span>
                </div>
                {isResourcesExpanded ? (
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                )}
              </button>

              <AnimatedExpandCollapse isOpen={isResourcesExpanded}>
                <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)]">
                  {enabledResources.map((res) => {
                    const IconComponent = RESOURCE_ICON_MAP[res.icon] || LinkIcon;
                    return (
                      <div
                        key={res.id}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <IconComponent className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
                          <span className="text-xs sm:text-sm font-medium text-[var(--text-heading)] truncate">
                            {res.name}
                          </span>
                        </div>
                        <a
                          href={res.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-white text-xs font-semibold transition-colors inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                        >
                          <span>{language === 'bn' ? 'খুলুন' : 'Open'}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    );
                  })}
                </div>
              </AnimatedExpandCollapse>
            </div>
          </AnimatedView>
        )}

        {/* Subject Visual Banner Library */}
        <section aria-labelledby="learn-subjects-heading" className="space-y-3.5 pt-1">
          <div className="flex items-center justify-between gap-3">
            <h3
              id="learn-subjects-heading"
              className="text-base sm:text-lg font-bold text-[var(--text-heading)]"
            >
              {language === 'bn' ? 'বিষয়সমূহ' : 'Subjects'}
            </h3>
            <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
              {sortedSubjects.length}{' '}
              {language === 'bn'
                ? 'টি বিষয়'
                : sortedSubjects.length === 1
                ? 'subject'
                : 'subjects'}
            </span>
          </div>

          {sortedSubjects.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title={
                language === 'bn' ? 'এখনো কোনো বিষয় যুক্ত করা হয়নি' : 'No subjects yet'
              }
              description={
                language === 'bn'
                  ? 'এই কোর্সে বিষয় যুক্ত হলে এখানে দেখা যাবে।'
                  : 'Subjects added to this course will appear here automatically.'
              }
            />
          ) : (
            <div id="learn-subjects-list" className="flex flex-col gap-4 w-full">
              {sortedSubjects.map((subject, subIdx) => {
                const subTitle = getLocalizedTitle(subject, language);
                const stats = subjectStatsMap.get(subject.id) || {
                  total: 0,
                  completed: 0,
                  percentage: 0,
                  chapterCount: 0,
                };
                const isDone = stats.total > 0 && stats.completed === stats.total;
                const kicker =
                  language === 'bn'
                    ? `বিষয় ${padTwo(subIdx + 1)}`
                    : `Subject ${padTwo(subIdx + 1)}`;

                return (
                  <AnimatedView
                    key={subject.id || `sub_${subIdx}`}
                    staggerIndex={subIdx}
                    yOffset={16}
                    className="smooth-thumbnail-card"
                    glowStyle={getBannerGlowStyle({
                      id: subject.id,
                      kind: 'subject',
                      title: subTitle,
                      subjectHint: `${subject.title || ''} ${subject.titleBn || ''}`,
                      index: subIdx,
                    })}
                    glowIntensity="soft"
                  >
                    <button
                      type="button"
                      id={`learn-subject-card-${subject.id}`}
                      onClick={() => openLearnSubject(subject.id, selectedCourse.id)}
                      className="group w-full text-left rounded-2xl glass-panel border border-[var(--border-color)] hover:border-[var(--brand-primary)]/50 shadow-card overflow-hidden flex flex-col transition-[border-color,transform] duration-200 active:scale-[0.99] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                    >
                      <LearnGraphicBanner
                        id={subject.id}
                        kind="subject"
                        title={subTitle}
                        kicker={kicker}
                        subjectHint={`${subject.title || ''} ${subject.titleBn || ''}`}
                        progressPercent={stats.percentage}
                        index={subIdx}
                      />

                      <div className="p-4 flex flex-col gap-2.5 w-full">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1 space-y-1">
                            <h4 className="nx-card-title group-hover:text-[var(--brand-primary)] transition-colors">
                              {subTitle}
                            </h4>
                            <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
                              <span>
                                {stats.chapterCount}{' '}
                                {language === 'bn'
                                  ? 'টি অধ্যায়'
                                  : stats.chapterCount === 1
                                  ? 'chapter'
                                  : 'chapters'}
                              </span>
                              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                              <span>
                                {stats.total}{' '}
                                {language === 'bn'
                                  ? 'টি লেকচার'
                                  : stats.total === 1
                                  ? 'lecture'
                                  : 'lectures'}
                              </span>
                              {stats.completed > 0 && (
                                <>
                                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                                  <span
                                    className={
                                      isDone
                                        ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                                        : 'font-medium text-[var(--text-secondary)]'
                                    }
                                  >
                                    {stats.completed}{' '}
                                    {language === 'bn' ? 'সম্পন্ন' : 'completed'}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <ChevronRight className="w-5 h-5 text-[var(--text-muted)] group-hover:text-[var(--brand-primary)] group-hover:translate-x-0.5 transition-all shrink-0 mt-0.5" />
                        </div>

                        {stats.total > 0 && stats.completed > 0 && (
                          <div className="space-y-1 pt-2 border-t border-[var(--border-subtle)] w-full">
                            <div className="flex items-center justify-between text-xs tabular-nums">
                              <span className="text-[var(--text-secondary)]">
                                {stats.completed}/{stats.total}{' '}
                                {language === 'bn' ? 'সম্পন্ন' : 'done'}
                              </span>
                              <span
                                className={`font-bold glow-stat ${
                                  isDone
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-[var(--brand-primary)]'
                                }`}
                              >
                                {stats.percentage}%
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-[var(--surface-secondary)] overflow-visible">
                              <div
                                data-glow={stats.percentage > 0 ? (isDone ? 'emerald' : 'brand') : undefined}
                                data-glow-level={stats.percentage > 0 ? 2 : undefined}
                                className={`h-full rounded-full transition-[width] duration-300 ${
                                  isDone
                                    ? 'bg-emerald-500'
                                    : 'bg-[var(--brand-primary)]'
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

      {isRoutineModalOpen && selectedCourse.routine && (
        <RoutineViewerModal
          isOpen={isRoutineModalOpen}
          onClose={() => setIsRoutineModalOpen(false)}
          routine={selectedCourse.routine}
          courseTitle={courseTitle}
        />
      )}
    </div>
  );
};
