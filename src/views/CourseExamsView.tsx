import React, { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { useEffectiveCourse } from '../hooks/useEffectiveCourse';
import { TopBar } from '../components/common/TopBar';
import { EmptyState } from '../components/common/EmptyState';
import { AnimatedView } from '../components/common/AnimatedView';
import { StudentExamCard } from '../components/exam/StudentExamCard';
import { ExamRunnerModal, type ExamModalMode } from '../components/exam/ExamRunnerModal';
import { useServerClock } from '../hooks/useServerClock';
import {
  getCachedPublishedCourseExamsSync,
  getCachedStudentExamAttemptsSync,
  getStudentExamAttemptsForCourse,
  listPublishedCourseExams,
} from '../lib/studentExamService';
import {
  filterExamsByCategory,
  getExamSchedulePhase,
  groupExamsBySubject,
  type ExamFilterCategory,
} from '../lib/examLogic';
import { getSortedSubjects } from '../lib/learnLibraryUtils';
import { resolveSubjectColorIdentity } from '../lib/subjectColorIdentity';
import type { ExamAttemptRecord, StudentExamSummary } from '../types';
import { AlertTriangle, ClipboardList, IdCard, Loader2 } from 'lucide-react';

export const CourseExamsView: React.FC = () => {
  const { language } = useLanguage();
  const {
    currentUser,
    selectedCourse: rawSelectedCourse,
    goBack,
    hasActiveCourseAccess,
  } = useApp();
  const { effectiveCourse: selectedCourse } = useEffectiveCourse(rawSelectedCourse);

  const courseId = selectedCourse?.id || '';
  const hasAccess = selectedCourse ? hasActiveCourseAccess(selectedCourse.id) : false;

  const [exams, setExams] = useState<StudentExamSummary[]>(() =>
    courseId ? getCachedPublishedCourseExamsSync(courseId) || [] : []
  );
  const [attemptsMap, setAttemptsMap] = useState<
    Record<string, { official?: ExamAttemptRecord; latestPractice?: ExamAttemptRecord }>
  >(() =>
    courseId && currentUser?.uid
      ? getCachedStudentExamAttemptsSync(courseId, currentUser.uid)
      : {}
  );
  const [isLoading, setIsLoading] = useState<boolean>(() =>
    courseId ? !getCachedPublishedCourseExamsSync(courseId) : false
  );
  const { serverNowMs, syncFromServerMs } = useServerClock(exams);
  const [activeCategory, setActiveCategory] = useState<ExamFilterCategory>('all');
  const [activeExamModal, setActiveExamModal] = useState<ExamModalMode | null>(null);

  // Instant 0ms SWR hydration + background sync with trusted server time
  useEffect(() => {
    if (!courseId) return;
    let cancelled = false;

    const cachedExams = getCachedPublishedCourseExamsSync(courseId);
    const cachedAttempts = currentUser?.uid
      ? getCachedStudentExamAttemptsSync(courseId, currentUser.uid)
      : {};

    if (cachedExams) {
      setExams(cachedExams);
      setAttemptsMap(cachedAttempts);
      setIsLoading(false);
    } else {
      setIsLoading(true);
    }

    Promise.all([
      listPublishedCourseExams(courseId),
      currentUser?.uid
        ? getStudentExamAttemptsForCourse(courseId, currentUser.uid)
        : Promise.resolve({}),
    ])
      .then(([examRes, attemptsRes]) => {
        if (cancelled) return;
        setExams(examRes.exams);
        syncFromServerMs(examRes.serverNowMs);
        setAttemptsMap(attemptsRes);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [courseId, currentUser?.uid, syncFromServerMs]);

  const sortedSubjects = useMemo(() => getSortedSubjects(selectedCourse), [selectedCourse]);
  const subjectOrderIds = useMemo(() => sortedSubjects.map((s) => s.id), [sortedSubjects]);
  const subjectColorById = useMemo(() => {
    const map = new Map<string, (typeof sortedSubjects)[number]['colorTheme']>();
    sortedSubjects.forEach((s) => map.set(s.id, s.colorTheme));
    return map;
  }, [sortedSubjects]);

  const categoryCounts = useMemo(() => {
    let upcoming = 0;
    let live = 0;
    let completed = 0;
    let attended = 0;
    for (const exam of exams) {
      const p = getExamSchedulePhase(exam, serverNowMs);
      if (p === 'upcoming') upcoming += 1;
      else if (p === 'live') live += 1;
      else completed += 1;

      const att = attemptsMap[exam.id];
      if (att?.official?.status === 'submitted' || att?.latestPractice?.status === 'submitted') {
        attended += 1;
      }
    }
    return { all: exams.length, upcoming, live, completed, attended };
  }, [exams, serverNowMs, attemptsMap]);

  const filteredExams = useMemo(
    () => filterExamsByCategory(exams, activeCategory, serverNowMs),
    [exams, activeCategory, serverNowMs]
  );

  const groupedExams = useMemo(
    () => groupExamsBySubject(filteredExams, subjectOrderIds),
    [filteredExams, subjectOrderIds]
  );

  if (!selectedCourse || !hasAccess) {
    return (
      <div className="min-h-screen flex flex-col app-canvas">
        <TopBar
          title={language === 'bn' ? 'পরীক্ষাসমূহ' : 'Exams'}
          showBack={true}
          onBack={goBack}
          showSearch={false}
          showNotifications={false}
        />
        <div className="max-w-2xl mx-auto px-4 pt-8 pb-20 w-full">
          <EmptyState
            icon={ClipboardList}
            title={language === 'bn' ? 'কোর্স পাওয়া যায়নি' : 'Course not found'}
            description={
              language === 'bn'
                ? 'এই কোর্সের পরীক্ষায় আপনার সক্রিয় অ্যাক্সেস নেই।'
                : 'You do not have active access to exams in this course.'
            }
            actionText={language === 'bn' ? 'ফিরে যান' : 'Go Back'}
            onAction={goBack}
          />
        </div>
      </div>
    );
  }

  const courseTitle =
    language === 'bn'
      ? selectedCourse.titleBn || selectedCourse.title
      : selectedCourse.title || selectedCourse.titleBn;

  const filterTabs: Array<{ key: ExamFilterCategory; label: string; count: number }> = [
    { key: 'all', label: language === 'bn' ? 'সব পরীক্ষা' : 'All Exams', count: categoryCounts.all },
    { key: 'upcoming', label: language === 'bn' ? 'আসন্ন' : 'Upcoming', count: categoryCounts.upcoming },
    { key: 'live', label: language === 'bn' ? 'চলমান' : 'Live', count: categoryCounts.live },
    { key: 'completed', label: language === 'bn' ? 'সম্পন্ন' : 'Completed', count: categoryCounts.completed },
  ];

  const studentNameDisplay = (
    currentUser?.name ||
    currentUser?.fullName ||
    currentUser?.displayName ||
    ''
  ).trim();
  const studentRollDisplay = (currentUser?.rollNumber || '').trim();
  const studentRegDisplay = (currentUser?.registrationNumber || '').trim();
  const studentAccountDisplay = (currentUser?.accountNumber || '').trim();
  const missingIdentityFields: string[] = [];
  if (!studentNameDisplay) missingIdentityFields.push(language === 'bn' ? 'নাম' : 'Name');
  if (!studentRollDisplay) missingIdentityFields.push(language === 'bn' ? 'রোল নম্বর' : 'Roll Number');
  if (!studentRegDisplay) missingIdentityFields.push(language === 'bn' ? 'রেজিস্ট্রেশন নম্বর' : 'Registration Number');

  return (
    <div id="course-exams-page" className="min-h-screen min-h-[100dvh] flex flex-col app-canvas relative overflow-x-clip isolate">
      <TopBar
        title={language === 'bn' ? 'পরীক্ষাসমূহ' : 'Exams'}
        showBack={true}
        onBack={goBack}
        showSearch={false}
        showNotifications={false}
      />

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 pt-4 pb-24 safe-bottom space-y-5 relative z-0">
        {/* Student Information Card (Reference card for physical printed OMR sheet) */}
        <AnimatedView>
          <section
            id="student-omr-identity-card"
            className="rounded-2xl glass-panel border border-[var(--border-color)] p-4 shadow-card space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                  <IdCard className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-xs sm:text-sm font-extrabold text-[var(--text-heading)] leading-tight">
                    {language === 'bn' ? 'শিক্ষার্থীর তথ্য কার্ড' : 'Student Information Card'}
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)] leading-snug">
                    {language === 'bn'
                      ? 'প্রিন্ট করা OMR শিটে রোল ও রেজিস্ট্রেশন পূরণের জন্য রেফারেন্স'
                      : 'Reference for manually filling your physical printed OMR sheet'}
                  </p>
                </div>
              </div>
              {studentAccountDisplay && (
                <span className="px-2 py-0.5 rounded-md bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[10px] font-mono font-bold text-[var(--text-secondary)] shrink-0">
                  {studentAccountDisplay}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[10px] font-semibold text-[var(--text-muted)]">
                  {language === 'bn' ? 'শিক্ষার্থীর নাম' : 'Student Name'}
                </p>
                <p className="font-bold text-[var(--text-heading)] truncate mt-0.5">
                  {studentNameDisplay || (language === 'bn' ? 'তথ্য নেই' : 'Not set')}
                </p>
              </div>
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[10px] font-semibold text-[var(--text-muted)]">
                  {language === 'bn' ? 'রোল নম্বর (৬ ডিজিট)' : 'Roll Number (6 digits)'}
                </p>
                <p
                  className={`font-mono font-bold truncate mt-0.5 ${
                    studentRollDisplay
                      ? 'text-[var(--text-heading)]'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {studentRollDisplay || (language === 'bn' ? 'যুক্ত করা হয়নি' : 'Missing')}
                </p>
              </div>
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[10px] font-semibold text-[var(--text-muted)]">
                  {language === 'bn' ? 'রেজিস্ট্রেশন নম্বর (১০ ডিজিট)' : 'Registration Number (10 digits)'}
                </p>
                <p
                  className={`font-mono font-bold truncate mt-0.5 ${
                    studentRegDisplay
                      ? 'text-[var(--text-heading)]'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {studentRegDisplay || (language === 'bn' ? 'যুক্ত করা হয়নি' : 'Missing')}
                </p>
              </div>
            </div>

            {missingIdentityFields.length > 0 && (
              <div className="p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  {language === 'bn'
                    ? `আপনার প্রোফাইলে ${missingIdentityFields.join(', ')} এখনো যুক্ত নেই। ভুয়া নম্বর ব্যবহার না করে প্রোফাইল থেকে সঠিক তথ্য হালনাগাদ করুন।`
                    : `Missing from your profile: ${missingIdentityFields.join(', ')}. Please update your profile with your official details before filling an OMR sheet.`}
                </p>
              </div>
            )}
          </section>
        </AnimatedView>

        {/* Compact Course Summary Header */}
        <AnimatedView>
          <section className="rounded-2xl glass-panel border border-[var(--border-color)] p-4 shadow-card space-y-3">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--brand-primary)]">
                {language === 'bn' ? 'কোর্স পরীক্ষা তালিকা' : 'Course Examinations'}
              </p>
              <h2 className="text-base sm:text-lg font-bold text-[var(--text-heading)] leading-snug truncate mt-0.5">
                {courseTitle}
              </h2>
            </div>

            <div className="grid grid-cols-4 gap-2 pt-2 border-t border-[var(--border-subtle)] text-center tabular-nums">
              <div className="py-1.5 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-sm font-extrabold text-[var(--text-heading)]">{categoryCounts.all}</p>
                <p className="text-[10px] text-[var(--text-muted)] font-medium">
                  {language === 'bn' ? 'মোট' : 'Total'}
                </p>
              </div>
              <div className="py-1.5 rounded-xl bg-emerald-500/10">
                <p className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                  {categoryCounts.live}
                </p>
                <p className="text-[10px] text-emerald-700/80 dark:text-emerald-300/80 font-medium">
                  {language === 'bn' ? 'চলমান' : 'Live'}
                </p>
              </div>
              <div className="py-1.5 rounded-xl bg-sky-500/10">
                <p className="text-sm font-extrabold text-sky-600 dark:text-sky-400">
                  {categoryCounts.completed}
                </p>
                <p className="text-[10px] text-sky-700/80 dark:text-sky-300/80 font-medium">
                  {language === 'bn' ? 'সম্পন্ন' : 'Completed'}
                </p>
              </div>
              <div className="py-1.5 rounded-xl bg-violet-500/10">
                <p className="text-sm font-extrabold text-violet-600 dark:text-violet-400">
                  {categoryCounts.attended}
                </p>
                <p className="text-[10px] text-violet-700/80 dark:text-violet-300/80 font-medium">
                  {language === 'bn' ? 'অংশগ্রহণ' : 'Attended'}
                </p>
              </div>
            </div>
          </section>
        </AnimatedView>

        {/* Category Filter Tabs */}
        <div
          role="tablist"
          aria-label={language === 'bn' ? 'পরীক্ষার ক্যাটাগরি' : 'Exam categories'}
          className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)]"
        >
          {filterTabs.map((tab) => {
            const active = activeCategory === tab.key;
            return (
              <button
                key={tab.key}
                id={`course-exams-filter-${tab.key}`}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveCategory(tab.key)}
                className={`min-w-0 min-h-[42px] px-1 rounded-xl text-[11px] sm:text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] shadow-sm border border-[var(--border-color)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-heading)]'
                }`}
              >
                <span className="truncate max-w-full">{tab.label}</span>
                <span className="text-[10px] opacity-75 tabular-nums">({tab.count})</span>
              </button>
            );
          })}
        </div>

        {/* Exam Cards List (Subject-Grouped, Complete History Preserved) */}
        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-[var(--text-secondary)]">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--brand-primary)]" />
            <span className="text-xs font-medium">
              {language === 'bn' ? 'পরীক্ষা তালিকা লোড হচ্ছে...' : 'Loading examinations...'}
            </span>
          </div>
        ) : groupedExams.length === 0 ? (
          <div className="rounded-2xl glass-panel border border-[var(--border-color)] py-14 px-5 text-center space-y-2">
            <ClipboardList className="w-10 h-10 mx-auto text-[var(--text-muted)]" />
            <p className="text-sm font-bold text-[var(--text-heading)]">
              {activeCategory === 'all'
                ? language === 'bn'
                  ? 'এই কোর্সে এখনো কোনো পরীক্ষা প্রকাশ করা হয়নি।'
                  : 'No examinations published for this course yet.'
                : language === 'bn'
                ? 'এই ক্যাটাগরিতে কোনো পরীক্ষা নেই।'
                : 'No exams in this category.'}
            </p>
            {activeCategory !== 'all' && (
              <button
                type="button"
                onClick={() => setActiveCategory('all')}
                className="mt-2 px-4 py-2 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-bold cursor-pointer"
              >
                {language === 'bn' ? 'সব পরীক্ষা দেখুন' : 'View All Exams'}
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {groupedExams.map((group) => {
              const subColor = resolveSubjectColorIdentity(
                group.subjectTitle,
                subjectColorById.get(group.subjectId)
              );
              return (
                <section key={group.subjectId} className="space-y-3">
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <h3 className={`text-sm font-extrabold flex items-center gap-2 ${subColor.textAccentClass}`}>
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: subColor.accentHex }}
                        aria-hidden="true"
                      />
                      <span>{group.subjectTitle}</span>
                    </h3>
                    <span className="text-[11px] font-semibold text-[var(--text-muted)] tabular-nums">
                      {group.exams.length}{' '}
                      {language === 'bn'
                        ? 'টি পরীক্ষা'
                        : group.exams.length === 1
                        ? 'exam'
                        : 'exams'}
                    </span>
                  </div>

                  <div className="flex flex-col gap-3.5">
                    {group.exams.map((exam) => (
                      <StudentExamCard
                        key={exam.id}
                        exam={exam}
                        subjectColorKey={subjectColorById.get(group.subjectId)}
                        serverNowMs={serverNowMs}
                        officialAttempt={attemptsMap[exam.id]?.official}
                        latestPracticeAttempt={attemptsMap[exam.id]?.latestPractice}
                        onOpenExam={(targetExam) =>
                          setActiveExamModal({
                            kind: 'entry',
                            exam: targetExam,
                            existingOfficialAttempt: attemptsMap[targetExam.id]?.official || null,
                            latestPracticeAttempt: attemptsMap[targetExam.id]?.latestPractice || null,
                            serverNowMsHint: serverNowMs,
                          })
                        }
                        onRetake={(targetExam) =>
                          setActiveExamModal({
                            kind: 'entry',
                            exam: targetExam,
                            existingOfficialAttempt: attemptsMap[targetExam.id]?.official || null,
                            latestPracticeAttempt: attemptsMap[targetExam.id]?.latestPractice || null,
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
                </section>
              );
            })}
          </div>
        )}
      </main>

      <ExamRunnerModal
        state={activeExamModal}
        onClose={() => setActiveExamModal(null)}
        onAttemptUpdated={(updatedAttempt) => {
          setAttemptsMap((prev) => ({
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
