import React, { useMemo } from 'react';
import { BookOpen, Building2, ChevronRight, Users } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useLanguage } from '../context/LanguageContext';
import { TopBar } from '../components/common/TopBar';
import { EmptyState } from '../components/common/EmptyState';
import { CircularDriveAvatar } from '../components/common/CircularDriveAvatar';
import { CourseCard } from '../components/common/CourseCard';
import { AnimatedView } from '../components/common/AnimatedView';
import {
  getCoursesForInstructor,
  getCoursesForPlatform,
  getPlatformInstructors,
} from '../lib/platformService';

export const PlatformDetailsView: React.FC = () => {
  const { language } = useLanguage();
  const {
    platforms,
    instructors,
    courses,
    selectedPlatformId,
    goBack,
    openInstructorProfile,
  } = useApp();

  const platform = useMemo(() => {
    if (!selectedPlatformId) return null;
    return platforms.find((p) => p.id === selectedPlatformId) || null;
  }, [platforms, selectedPlatformId]);

  const activeInstructors = useMemo(() => {
    if (!platform || !platform.isActive) return [];
    return getPlatformInstructors(instructors, platform.id, { activeOnly: true });
  }, [instructors, platform]);

  const publishedCourses = useMemo(() => {
    if (!platform || !platform.isActive) return [];
    return getCoursesForPlatform(courses, platform.id, { publishedOnly: true });
  }, [courses, platform]);

  if (!platform || !platform.isActive) {
    return (
      <div className="min-h-screen app-canvas pb-28">
        <TopBar
          title={language === 'bn' ? 'প্ল্যাটফর্ম' : 'Platform'}
          showBack
          onBack={goBack}
          showSearch={false}
        />
        <div className="max-w-2xl mx-auto px-4 pt-12">
          <EmptyState
            icon={<Building2 className="w-8 h-8" />}
            title={language === 'bn' ? 'প্ল্যাটফর্ম পাওয়া যায়নি' : 'Platform Unavailable'}
            description={
              language === 'bn'
                ? 'এই প্ল্যাটফর্মটি বর্তমানে সক্রিয় নেই অথবা সরিয়ে ফেলা হয়েছে।'
                : 'This platform is currently inactive or unavailable.'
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
        title={platform.name}
        showBack
        onBack={goBack}
        showSearch={false}
      />

      <main className="max-w-2xl mx-auto px-4 pt-5 space-y-7">
        {/* Platform Header Card */}
        <AnimatedView animation="fadeInUp">
          <section className="relative overflow-hidden rounded-3xl glass-card border border-[var(--border-color)] p-5 sm:p-6 shadow-sm">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 -right-20 w-56 h-56 rounded-full bg-blue-500/12 dark:bg-blue-500/15 blur-3xl"
            />
            <div className="relative flex flex-col sm:flex-row items-center sm:items-center gap-4 text-center sm:text-left">
              <CircularDriveAvatar
                src={platform.thumbnailUrl}
                name={platform.name}
                variant="platform"
                sizePx={500}
                sizeClass="w-20 h-20 sm:w-24 sm:h-24"
                textSizeClass="text-2xl"
                ringClass="ring-4 ring-blue-500/20 dark:ring-blue-400/25 shadow-lg shadow-blue-500/10"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400">
                  {language === 'bn' ? 'লার্নিং প্ল্যাটফর্ম' : 'Learning Platform'}
                </p>
                <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[var(--text-primary)] break-words">
                  {platform.name}
                </h1>
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-4 gap-y-1 pt-0.5 text-xs font-medium text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-indigo-500" />
                    {language === 'bn'
                      ? `${activeInstructors.length} জন ইন্সট্রাক্টর`
                      : `${activeInstructors.length} Instructor${activeInstructors.length === 1 ? '' : 's'}`}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5 text-blue-500" />
                    {language === 'bn'
                      ? `${publishedCourses.length}টি কোর্স`
                      : `${publishedCourses.length} Course${publishedCourses.length === 1 ? '' : 's'}`}
                  </span>
                </div>
              </div>
            </div>
          </section>
        </AnimatedView>

        {/* Instructors Section */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="nx-h2 text-[19px] sm:text-[21px] text-[var(--text-primary)] glow-heading">
                {language === 'bn' ? 'ইন্সট্রাক্টরবৃন্দ' : 'Instructors'}
              </h2>
              <p className="nx-secondary text-xs text-[var(--text-secondary)]">
                {language === 'bn'
                  ? 'ইন্সট্রাক্টরের প্রোফাইল ও কোর্স দেখতে ক্লিক করুন'
                  : 'Tap an instructor to view profile and courses'}
              </p>
            </div>
          </div>

          {activeInstructors.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-color)] bg-[var(--bg-card)]/60 p-6 text-center">
              <p className="text-sm font-medium text-[var(--text-secondary)]">
                {language === 'bn'
                  ? 'এই প্ল্যাটফর্মে এখনো কোনো সক্রিয় ইন্সট্রাক্টর যুক্ত করা হয়নি।'
                  : 'No active instructors have been added to this platform yet.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {activeInstructors.map((inst) => {
                const instCourseCount = getCoursesForInstructor(courses, inst.id, {
                  publishedOnly: true,
                }).length;
                return (
                  <button
                    key={inst.id}
                    type="button"
                    onClick={() => openInstructorProfile(inst.id)}
                    className="group w-full min-h-[72px] text-left rounded-2xl glass-card border border-[var(--border-color)] hover:border-blue-500/40 p-3.5 flex items-center gap-3.5 transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.99] focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  >
                    <CircularDriveAvatar
                      src={inst.photoUrl}
                      name={inst.name}
                      variant="instructor"
                      sizePx={320}
                      sizeClass="w-13 h-13"
                      textSizeClass="text-sm"
                    />
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-bold text-[var(--text-primary)] truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                        {inst.name}
                      </h3>
                      <p className="text-xs font-medium text-[var(--text-secondary)] truncate">
                        {inst.designation}
                      </p>
                      <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 mt-0.5">
                        {language === 'bn'
                          ? `${instCourseCount}টি কোর্স`
                          : `${instCourseCount} course${instCourseCount === 1 ? '' : 's'}`}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[var(--text-tertiary)] group-hover:text-blue-500 group-hover:translate-x-0.5 transition-all shrink-0" />
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Courses Section */}
        <section className="space-y-3">
          <div>
            <h2 className="nx-h2 text-[19px] sm:text-[21px] text-[var(--text-primary)] glow-heading">
              {language === 'bn' ? 'প্ল্যাটফর্মের কোর্সসমূহ' : 'Courses'}
            </h2>
            <p className="nx-secondary text-xs text-[var(--text-secondary)]">
              {language === 'bn'
                ? `${platform.name}-এর প্রকাশিত কোর্সসমূহ`
                : `Published courses under ${platform.name}`}
            </p>
          </div>

          {publishedCourses.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="w-7 h-7" />}
              title={language === 'bn' ? 'কোনো কোর্স পাওয়া যায়নি' : 'No Courses Yet'}
              description={
                language === 'bn'
                  ? 'এই প্ল্যাটফর্মে এখনো কোনো প্রকাশিত কোর্স যুক্ত করা হয়নি।'
                  : 'No published courses are associated with this platform yet.'
              }
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {publishedCourses.map((course, idx) => (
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
