import React, { useMemo } from 'react';
import { BookOpen, Building2, ChevronRight, GraduationCap } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import { TopBar } from '../components/common/TopBar';
import { EmptyState } from '../components/common/EmptyState';
import { CircularDriveAvatar } from '../components/common/CircularDriveAvatar';
import { CourseCard } from '../components/common/CourseCard';
import { AnimatedView } from '../components/common/AnimatedView';
import { getCoursesForInstructor } from '../lib/platformService';

export const InstructorProfileView: React.FC = () => {
  const { language } = useLanguage();
  const {
    platforms,
    instructors,
    courses,
    selectedInstructorId,
    goBack,
    openPlatformDetails,
  } = useApp();

  const instructor = useMemo(() => {
    if (!selectedInstructorId) return null;
    return instructors.find((i) => i.id === selectedInstructorId) || null;
  }, [instructors, selectedInstructorId]);

  const parentPlatform = useMemo(() => {
    if (!instructor?.platformId) return null;
    return platforms.find((p) => p.id === instructor.platformId) || null;
  }, [platforms, instructor]);

  const instructorCourses = useMemo(() => {
    if (!instructor || !instructor.isActive) return [];
    return getCoursesForInstructor(courses, instructor.id, { publishedOnly: true });
  }, [courses, instructor]);

  if (!instructor || !instructor.isActive) {
    return (
      <div className="min-h-screen app-canvas pb-28">
        <TopBar
          title={language === 'bn' ? 'ইন্সট্রাক্টর প্রোফাইল' : 'Instructor Profile'}
          showBack
          onBack={goBack}
          showSearch={false}
        />
        <div className="max-w-2xl mx-auto px-4 pt-12">
          <EmptyState
            icon={<GraduationCap className="w-8 h-8" />}
            title={language === 'bn' ? 'প্রোফাইল পাওয়া যায়নি' : 'Instructor Unavailable'}
            description={
              language === 'bn'
                ? 'এই ইন্সট্রাক্টরের প্রোফাইলটি বর্তমানে সক্রিয় নেই অথবা সরিয়ে ফেলা হয়েছে।'
                : 'This instructor profile is currently inactive or unavailable.'
            }
          />
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={goBack}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors"
            >
              {language === 'bn' ? 'ফিরে যান' : 'Go Back'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen app-canvas pb-28">
      <TopBar
        title={instructor.name}
        showBack
        onBack={goBack}
        showSearch={false}
      />

      <main className="max-w-2xl mx-auto px-4 pt-5 space-y-7">
        {/* Instructor Profile Hero */}
        <AnimatedView animation="fadeInUp">
          <section className="relative overflow-hidden rounded-3xl glass-card border border-[var(--border-color)] p-6 shadow-sm">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 -right-24 w-64 h-64 rounded-full bg-indigo-500/12 dark:bg-violet-500/15 blur-3xl"
            />
            <div className="relative flex flex-col items-center text-center space-y-3.5">
              <CircularDriveAvatar
                src={instructor.photoUrl}
                name={instructor.name}
                variant="instructor"
                sizePx={560}
                sizeClass="w-24 h-24 sm:w-28 sm:h-28"
                textSizeClass="text-2xl sm:text-3xl"
                ringClass="ring-4 ring-indigo-500/20 dark:ring-indigo-400/25 shadow-xl shadow-indigo-500/10"
              />

              <div className="space-y-1 max-w-md">
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--text-primary)] break-words">
                  {instructor.name}
                </h1>
                <p className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 break-words">
                  {instructor.designation}
                </p>
              </div>

              {parentPlatform && parentPlatform.isActive && (
                <button
                  type="button"
                  onClick={() => openPlatformDetails(parentPlatform.id)}
                  className="group min-h-[44px] inline-flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-[var(--bg-surface)]/80 hover:bg-blue-500/10 border border-[var(--border-color)] hover:border-blue-500/40 transition-all"
                >
                  <CircularDriveAvatar
                    src={parentPlatform.thumbnailUrl}
                    name={parentPlatform.name}
                    variant="platform"
                    sizePx={160}
                    sizeClass="w-7 h-7"
                    textSizeClass="text-[10px]"
                  />
                  <div className="text-left min-w-0">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                      {language === 'bn' ? 'প্ল্যাটফর্ম' : 'Platform'}
                    </span>
                    <span className="block text-xs font-bold text-[var(--text-primary)] group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate max-w-[200px]">
                      {parentPlatform.name}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--text-tertiary)] group-hover:text-blue-500 transition-colors" />
                </button>
              )}

              {parentPlatform && !parentPlatform.isActive && (
                <div className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <Building2 className="w-3.5 h-3.5 text-[var(--text-tertiary)]" />
                  <span>{parentPlatform.name}</span>
                </div>
              )}
            </div>
          </section>
        </AnimatedView>

        {/* Dynamically Derived Courses Section */}
        <section className="space-y-3">
          <div>
            <h2 className="nx-h2 text-[19px] sm:text-[21px] text-[var(--text-primary)] glow-heading">
              {language === 'bn' ? 'ইন্সট্রাক্টরের কোর্সসমূহ' : 'Courses by Instructor'}
            </h2>
            <p className="nx-secondary text-xs text-[var(--text-secondary)]">
              {language === 'bn'
                ? `${instructorCourses.length}টি প্রকাশিত কোর্স`
                : `${instructorCourses.length} published course${instructorCourses.length === 1 ? '' : 's'}`}
            </p>
          </div>

          {instructorCourses.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="w-7 h-7" />}
              title={language === 'bn' ? 'এখনো কোনো কোর্স যুক্ত হয়নি' : 'No Courses Yet'}
              description={
                language === 'bn'
                  ? 'এই ইন্সট্রাক্টরের কোনো প্রকাশিত কোর্স এখনো যুক্ত করা হয়নি।'
                  : 'No published courses are currently assigned to this instructor.'
              }
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {instructorCourses.map((course, idx) => (
                <CourseCard
                  key={course.id}
                  course={course}
                  variant="grid"
                  staggerIndex={idx}
                />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
