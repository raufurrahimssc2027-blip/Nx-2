import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { useEffectiveCourse } from '../hooks/useEffectiveCourse';
import { useServerClock } from '../hooks/useServerClock';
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
import {
  listCourseAnnouncements,
  resolveCourseOfficialChannel,
  resolveCourseOfficialGroup,
  isValidSafeExternalUrl,
} from '../lib/courseSectionsService';
import {
  getCachedPublishedCourseExamsSync,
  getCachedStudentExamAttemptsSync,
  getStudentExamAttemptsForCourse,
  listPublishedCourseExams,
} from '../lib/studentExamService';
import { groupExamsBySubject } from '../lib/examLogic';
import { resolveSubjectColorIdentity } from '../lib/subjectColorIdentity';
import { StudentExamCard } from '../components/exam/StudentExamCard';
import { ExamRunnerModal, type ExamModalMode } from '../components/exam/ExamRunnerModal';
import type {
  ClassItem,
  CourseAnnouncement,
  ExamAttemptRecord,
  StudentExamSummary,
} from '../types';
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
  ClipboardList,
  Radio,
  X,
  Loader2,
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
    openCourseExams,
    openClassPlayer,
    goBack,
    hasActiveCourseAccess,
  } = useApp();
  const { effectiveCourse: selectedCourse } = useEffectiveCourse(rawSelectedCourse);

  const [isRoutineModalOpen, setIsRoutineModalOpen] = useState(false);
  const [isResourcesExpanded, setIsResourcesExpanded] = useState(false);

  // Course Dashboard 4-card state
  const [activeDashboardSection, setActiveDashboardSection] = useState<
    'announcements' | 'exams' | 'group' | 'channel' | null
  >(null);
  const [announcements, setAnnouncements] = useState<CourseAnnouncement[]>([]);
  const [isLoadingAnnouncements, setIsLoadingAnnouncements] = useState(false);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<CourseAnnouncement | null>(null);
  const [courseExams, setCourseExams] = useState<StudentExamSummary[]>([]);
  const [isLoadingCourseExams, setIsLoadingCourseExams] = useState(false);
  const { serverNowMs, syncFromServerMs } = useServerClock(courseExams);
  const [examAttemptsMap, setExamAttemptsMap] = useState<
    Record<string, { official?: ExamAttemptRecord; latestPractice?: ExamAttemptRecord }>
  >({});
  const [activeExamModal, setActiveExamModal] = useState<ExamModalMode | null>(null);

  useEffect(() => {
    setIsResourcesExpanded(false);
    setIsRoutineModalOpen(false);
    setActiveDashboardSection(null);
    setSelectedAnnouncement(null);
    setAnnouncements([]);
    setCourseExams([]);
    setExamAttemptsMap({});
  }, [selectedCourse?.id]);

  // Lazy-load Announcements or Course Exams when the student opens a Course Dashboard card
  useEffect(() => {
    if (!selectedCourse?.id || !activeDashboardSection) return;
    let cancelled = false;

    if (activeDashboardSection === 'announcements') {
      setIsLoadingAnnouncements(true);
      listCourseAnnouncements(selectedCourse.id)
        .then((items) => {
          if (!cancelled) setAnnouncements(items);
        })
        .finally(() => {
          if (!cancelled) setIsLoadingAnnouncements(false);
        });
    }

    if (activeDashboardSection === 'exams') {
      // Synchronous 0ms hydration from cache (mirrors QuizCourseView — NO spinner when cached!)
      const cachedExams = getCachedPublishedCourseExamsSync(selectedCourse.id);
      const cachedAttempts = currentUser?.uid
        ? getCachedStudentExamAttemptsSync(selectedCourse.id, currentUser.uid)
        : {};
      if (cachedExams) {
        setCourseExams(cachedExams);
        setExamAttemptsMap(cachedAttempts);
        setIsLoadingCourseExams(false);
      } else {
        setExamAttemptsMap(cachedAttempts);
        setIsLoadingCourseExams(true);
      }

      Promise.all([
        listPublishedCourseExams(selectedCourse.id),
        currentUser?.uid
          ? getStudentExamAttemptsForCourse(selectedCourse.id, currentUser.uid)
          : Promise.resolve({}),
      ])
        .then(([examRes, attemptsRes]) => {
          if (cancelled) return;
          setCourseExams(examRes.exams);
          syncFromServerMs(examRes.serverNowMs);
          setExamAttemptsMap(attemptsRes);
        })
        .finally(() => {
          if (!cancelled) setIsLoadingCourseExams(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [activeDashboardSection, selectedCourse?.id, currentUser?.uid]);

  // Preload Subject and Chapter library chunks for instant drill-down navigation
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    void import('./LearnSubjectView').catch(() => {});
    void import('./LearnChapterView').catch(() => {});
    void import('./CourseExamsView').catch(() => {});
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

  // Only show subjects that actually have classes/materials added in the admin panel
  const populatedSubjects = useMemo(
    () =>
      sortedSubjects.filter((sub) => {
        const stats = subjectStatsMap.get(sub.id);
        return Boolean(stats && stats.total > 0);
      }),
    [sortedSubjects, subjectStatsMap]
  );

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

  const officialGroup = useMemo(
    () => resolveCourseOfficialGroup(selectedCourse),
    [selectedCourse]
  );
  const officialChannel = useMemo(
    () => resolveCourseOfficialChannel(selectedCourse),
    [selectedCourse]
  );
  const subjectOrderIds = useMemo(
    () => sortedSubjects.map((s) => s.id),
    [sortedSubjects]
  );
  const subjectColorById = useMemo(() => {
    const map = new Map<string, (typeof sortedSubjects)[number]['colorTheme']>();
    sortedSubjects.forEach((s) => map.set(s.id, s.colorTheme));
    return map;
  }, [sortedSubjects]);
  const groupedCourseExams = useMemo(
    () => groupExamsBySubject(courseExams, subjectOrderIds),
    [courseExams, subjectOrderIds]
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
        <AnimatedView yOffset={12} glow={courseStats.total > 0 && courseStats.percentage === 100 ? 'emerald' : 'brand'} glowIntensity="subtle">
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

        {/* 4 Main Course Dashboard Cards: Announcements, Exams, Group, Official Channel */}
        <section aria-label={language === 'bn' ? 'কোর্স ড্যাশবোর্ড' : 'Course dashboard'} className="space-y-3">
          <div id="course-dashboard-4-cards" className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
            {[
              {
                key: 'announcements' as const,
                label: language === 'bn' ? 'ঘোষণাসমূহ' : 'Announcements',
                icon: Megaphone,
                accentClass: 'text-amber-600 dark:text-amber-300',
                softClass: 'bg-amber-500/12 border-amber-500/25',
                activeBorder: 'border-amber-500/60',
                sub:
                  announcements.length > 0
                    ? `${announcements.length}`
                    : language === 'bn'
                    ? 'আপডেট'
                    : 'Updates',
              },
              {
                key: 'exams' as const,
                label: language === 'bn' ? 'পরীক্ষাসমূহ' : 'Exams',
                icon: ClipboardList,
                accentClass: 'text-sky-600 dark:text-sky-300',
                softClass: 'bg-sky-500/12 border-sky-500/25',
                activeBorder: 'border-sky-500/60',
                sub:
                  courseExams.length > 0
                    ? `${courseExams.length}`
                    : language === 'bn'
                    ? 'বিষয়ভিত্তিক'
                    : 'By subject',
              },
              {
                key: 'group' as const,
                label: language === 'bn' ? 'গ্রুপ' : 'Group',
                icon: Users,
                accentClass: 'text-emerald-600 dark:text-emerald-300',
                softClass: 'bg-emerald-500/12 border-emerald-500/25',
                activeBorder: 'border-emerald-500/60',
                sub:
                  officialGroup && officialGroup.isVisible
                    ? officialGroup.platform || 'Community'
                    : language === 'bn'
                    ? 'যুক্ত হন'
                    : 'Official',
              },
              {
                key: 'channel' as const,
                label: language === 'bn' ? 'অফিশিয়াল চ্যানেল' : 'Official Channel',
                icon: Radio,
                accentClass: 'text-violet-600 dark:text-violet-300',
                softClass: 'bg-violet-500/12 border-violet-500/25',
                activeBorder: 'border-violet-500/60',
                sub:
                  officialChannel && officialChannel.isVisible
                    ? officialChannel.platform || 'Broadcast'
                    : language === 'bn'
                    ? 'চ্যানেল'
                    : 'Broadcast',
              },
            ].map((item) => {
              const Icon = item.icon;
              const isSelected = activeDashboardSection === item.key;
              return (
                <button
                  key={item.key}
                  id={`course-dashboard-card-${item.key}`}
                  type="button"
                  onClick={() => {
                    if (item.key === 'exams') {
                      openCourseExams(selectedCourse.id);
                      return;
                    }
                    setSelectedAnnouncement(null);
                    setActiveDashboardSection((prev) => (prev === item.key ? null : item.key));
                  }}
                  aria-expanded={item.key === 'exams' ? undefined : isSelected}
                  className={`min-h-[82px] p-3 rounded-2xl glass-panel border text-left flex flex-col justify-between gap-2 transition-[border-color,transform] duration-200 active:scale-[0.98] cursor-pointer ${
                    isSelected ? item.activeBorder : 'border-[var(--border-color)] hover:border-[var(--brand-primary)]/40'
                  }`}
                >
                  <span
                    className={`w-8 h-8 rounded-xl border ${item.softClass} ${item.accentClass} flex items-center justify-center shrink-0`}
                  >
                    <Icon className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-[13px] font-bold text-[var(--text-heading)] leading-tight truncate">
                      {item.label}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)] tabular-nums truncate mt-0.5">
                      {item.sub}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Expandable Active Course Section Panel */}
          {activeDashboardSection && (
            <div
              id={`course-dashboard-panel-${activeDashboardSection}`}
              className="rounded-2xl glass-panel border border-[var(--border-color)] p-4 space-y-3 shadow-card"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
                <h4 className="text-sm font-bold text-[var(--text-heading)]">
                  {activeDashboardSection === 'announcements'
                    ? language === 'bn'
                      ? 'কোর্স ঘোষণাসমূহ'
                      : 'Course Announcements'
                    : activeDashboardSection === 'exams'
                    ? language === 'bn'
                      ? 'বিষয়ভিত্তিক পরীক্ষাসমূহ'
                      : 'Course Exams by Subject'
                    : activeDashboardSection === 'group'
                    ? language === 'bn'
                      ? 'অফিশিয়াল স্টুডেন্ট গ্রুপ'
                      : 'Official Student Group'
                    : language === 'bn'
                    ? 'অফিশিয়াল চ্যানেল'
                    : 'Official Channel'}
                </h4>
                <button
                  type="button"
                  onClick={() => {
                    setActiveDashboardSection(null);
                    setSelectedAnnouncement(null);
                  }}
                  className="w-8 h-8 rounded-lg bg-[var(--surface-secondary)] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-heading)] cursor-pointer"
                  aria-label="Close section"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* ANNOUNCEMENTS */}
              {activeDashboardSection === 'announcements' &&
                (isLoadingAnnouncements ? (
                  <div className="py-6 flex justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-[var(--brand-primary)]" />
                  </div>
                ) : selectedAnnouncement ? (
                  <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={() => setSelectedAnnouncement(null)}
                      className="text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
                    >
                      ← {language === 'bn' ? 'সব ঘোষণা দেখুন' : 'Back to announcements'}
                    </button>
                    <h5 className="text-sm font-bold text-[var(--text-heading)]">
                      {selectedAnnouncement.title}
                    </h5>
                    <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      {new Date(
                        selectedAnnouncement.publishedAt || selectedAnnouncement.createdAt
                      ).toLocaleDateString(language === 'bn' ? 'bn-BD' : 'en-GB', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </p>
                    <p className="text-xs sm:text-sm text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed">
                      {selectedAnnouncement.message}
                    </p>
                    {selectedAnnouncement.attachmentUrl &&
                      isValidSafeExternalUrl(selectedAnnouncement.attachmentUrl) && (
                        <a
                          href={selectedAnnouncement.attachmentUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-semibold"
                        >
                          <span>{language === 'bn' ? 'সংযুক্ত লিংক খুলুন' : 'Open attachment'}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                  </div>
                ) : announcements.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[var(--text-secondary)]">
                    {language === 'bn'
                      ? 'এই কোর্সে এখনো কোনো ঘোষণা প্রকাশিত হয়নি।'
                      : 'No announcements published for this course yet.'}
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border-subtle)]">
                    {announcements.map((ann) => (
                      <button
                        key={ann.id}
                        type="button"
                        onClick={() => setSelectedAnnouncement(ann)}
                        className="w-full py-3 first:pt-1 last:pb-1 text-left flex items-start justify-between gap-3 hover:opacity-90 cursor-pointer"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-xs sm:text-sm font-bold text-[var(--text-heading)] truncate">
                            {ann.title}
                          </p>
                          <p className="text-xs text-[var(--text-secondary)] line-clamp-2">
                            {ann.message}
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                            {new Date(ann.publishedAt || ann.createdAt).toLocaleDateString(
                              language === 'bn' ? 'bn-BD' : 'en-GB',
                              { day: 'numeric', month: 'short', year: 'numeric' }
                            )}
                          </p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-1" />
                      </button>
                    ))}
                  </div>
                ))}

              {/* EXAMS (GROUPED BY SUBJECT FROM SINGLE SHARED SYSTEM) */}
              {activeDashboardSection === 'exams' &&
                (isLoadingCourseExams ? (
                  <div className="py-6 flex justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-[var(--brand-primary)]" />
                  </div>
                ) : groupedCourseExams.length === 0 ? (
                  <p className="py-4 text-center text-xs text-[var(--text-secondary)]">
                    {language === 'bn'
                      ? 'এই কোর্সে এখনো কোনো পরীক্ষা যুক্ত করা হয়নি।'
                      : 'No exams published for this course yet.'}
                  </p>
                ) : (
                  <div className="space-y-4">
                    {groupedCourseExams.map((group) => {
                      const subColor = resolveSubjectColorIdentity(
                        group.subjectTitle,
                        subjectColorById.get(group.subjectId)
                      );
                      return (
                        <div key={group.subjectId} className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-xs font-bold ${subColor.textAccentClass}`}>
                              {group.subjectTitle}
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                              {group.exams.length}{' '}
                              {language === 'bn' ? 'টি পরীক্ষা' : group.exams.length === 1 ? 'exam' : 'exams'}
                            </span>
                          </div>
                          <div className="space-y-2.5">
                            {group.exams.map((exam) => (
                              <StudentExamCard
                                key={exam.id}
                                exam={exam}
                                subjectColorKey={subjectColorById.get(group.subjectId)}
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
                        </div>
                      );
                    })}
                  </div>
                ))}

              {/* OFFICIAL GROUP */}
              {activeDashboardSection === 'group' &&
                (!officialGroup || !officialGroup.isVisible || !isValidSafeExternalUrl(officialGroup.url) ? (
                  <p className="py-4 text-center text-xs text-[var(--text-secondary)]">
                    {language === 'bn'
                      ? 'এই কোর্সের জন্য এখনো কোনো অফিশিয়াল গ্রুপ যুক্ত করা হয়নি।'
                      : 'No official student group configured for this course yet.'}
                  </p>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-bold text-[var(--text-heading)]">
                        {officialGroup.name}
                      </p>
                      <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-300">
                        {officialGroup.platform}
                      </p>
                      {officialGroup.description && (
                        <p className="text-xs text-[var(--text-secondary)]">
                          {officialGroup.description}
                        </p>
                      )}
                    </div>
                    <a
                      href={officialGroup.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
                    >
                      <span>{language === 'bn' ? 'গ্রুপে যুক্ত হন' : 'Join Group'}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                ))}

              {/* OFFICIAL CHANNEL */}
              {activeDashboardSection === 'channel' &&
                (!officialChannel || !officialChannel.isVisible || !isValidSafeExternalUrl(officialChannel.url) ? (
                  <p className="py-4 text-center text-xs text-[var(--text-secondary)]">
                    {language === 'bn'
                      ? 'এই কোর্সের জন্য এখনো কোনো অফিশিয়াল চ্যানেল যুক্ত করা হয়নি।'
                      : 'No official channel configured for this course yet.'}
                  </p>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-bold text-[var(--text-heading)]">
                        {officialChannel.title}
                      </p>
                      <p className="text-[11px] font-semibold text-violet-600 dark:text-violet-300">
                        {officialChannel.platform}
                      </p>
                      {officialChannel.description && (
                        <p className="text-xs text-[var(--text-secondary)]">
                          {officialChannel.description}
                        </p>
                      )}
                    </div>
                    <a
                      href={officialChannel.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
                    >
                      <span>{language === 'bn' ? 'চ্যানেল খুলুন' : 'Open Channel'}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                ))}
            </div>
          )}
        </section>

        {/* Continue Learning */}
        {continueLearningItem && (
          <AnimatedView yOffset={12} delay={25} glow="brand" glowIntensity="soft">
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
              <span className="w-10 h-10 rounded-full bg-[var(--brand-primary)] text-[var(--brand-on-primary)] flex items-center justify-center shrink-0 shadow-xs transition-transform duration-200 [@media(hover:hover)]:group-hover:scale-105">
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
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] hover:bg-[var(--brand-primary)] hover:text-[var(--brand-on-primary)] text-xs font-semibold transition-colors inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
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
              {populatedSubjects.length}{' '}
              {language === 'bn'
                ? 'টি বিষয়'
                : populatedSubjects.length === 1
                ? 'subject'
                : 'subjects'}
            </span>
          </div>

          {populatedSubjects.length === 0 ? (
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
              {populatedSubjects.map((subject, subIdx) => {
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
                      className="group w-full text-left rounded-2xl colorful-learn-card border overflow-hidden flex flex-col active:scale-[0.99] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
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

                          <span className="w-7 h-7 rounded-full colorful-learn-chevron flex items-center justify-center shrink-0 mt-0.5 group-hover:translate-x-0.5">
                            <ChevronRight className="w-4 h-4" />
                          </span>
                        </div>

                        {stats.total > 0 && stats.completed > 0 && (
                          <div className="space-y-1 pt-2 border-t border-black/5 dark:border-white/10 w-full">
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
                            <div className="w-full h-1.5 rounded-full bg-black/5 dark:bg-white/10 overflow-visible">
                              <div
                                data-glow={stats.percentage > 0 ? (isDone ? 'emerald' : 'brand') : undefined}
                                data-glow-level={stats.percentage > 0 ? 2 : undefined}
                                className={`h-full rounded-full transition-[width] duration-300 ${
                                  isDone
                                    ? 'bg-emerald-500'
                                    : 'colorful-learn-progress'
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
