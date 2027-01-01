import React, { useEffect, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { EmptyState } from '../components/common/EmptyState';
import { AnimatedView } from '../components/common/AnimatedView';
import { ThumbnailImage } from '../components/common/ThumbnailImage';
import { getThumbnailGlowRgb } from '../lib/thumbnailAuraUtils';
import { resolveCourseCategoryDisplay } from '../lib/categoryService';
import { Course } from '../types';
import { getDirectImageUrl, DEFAULT_COURSE_THUMBNAIL } from '../lib/mediaUtils';
import { HelpCircle, ChevronRight } from 'lucide-react';

export const QuizView: React.FC = React.memo(() => {
  const { language, t } = useLanguage();
  const {
    currentUser,
    courses,
    categories,
    openQuizCourse,
    hasActiveCourseAccess,
    isCourseAccessLoading,
    setActiveTab,
    showToast,
  } = useApp();

  const isUserAdmin = Boolean(
    currentUser &&
      (currentUser.role === 'admin' ||
        currentUser.role === 'super_admin' ||
        currentUser.adminRole === 'admin' ||
        currentUser.adminRole === 'super_admin' ||
        (currentUser as any).role === 'super_admin')
  );

  const enrolledCourses = useMemo(() => {
    const seenIds = new Set<string>();
    const uniqueCourses: Course[] = [];
    for (const c of courses) {
      if (!c?.id || seenIds.has(c.id)) continue;
      if (isUserAdmin || hasActiveCourseAccess(c.id)) {
        const hasContent = (c.subjects || []).some(
          (sub) => (sub.chapters?.length || 0) > 0 || (sub.classes?.length || 0) > 0
        );
        if (!isUserAdmin && !hasContent) continue;
        seenIds.add(c.id);
        uniqueCourses.push(c);
      }
    }
    return uniqueCourses;
  }, [isUserAdmin, courses, hasActiveCourseAccess]);

  // Handle URL deep-link validation for quizCourseId/courseId
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const quizCourseId = params.get('quizCourseId');
      const urlCourseId = quizCourseId || params.get('courseId') || params.get('course');
      if (!urlCourseId) return;

      if (!isUserAdmin && !hasActiveCourseAccess(urlCourseId)) {
        showToast(
          language === 'bn'
            ? 'এই কোর্সের কুইজে আপনার সক্রিয় অ্যাক্সেস নেই।'
            : 'You do not have active access to this course quiz.',
          'error'
        );
        const newUrl = new URL(window.location.href);
        newUrl.searchParams.delete('courseId');
        newUrl.searchParams.delete('course');
        newUrl.searchParams.delete('quizCourseId');
        window.history.replaceState({}, '', newUrl.toString());
      } else if (quizCourseId && courses.some((c) => c.id === quizCourseId)) {
        const newUrl = new URL(window.location.href);
        newUrl.searchParams.delete('quizCourseId');
        window.history.replaceState({}, '', newUrl.toString());
        openQuizCourse(quizCourseId);
      }
    } catch {}
  }, [courses, isUserAdmin, hasActiveCourseAccess, language, showToast, openQuizCourse]);

  if (enrolledCourses.length === 0) {
    return (
      <div id="quiz-empty-view" className="max-w-2xl mx-auto px-4 pt-6 pb-28">
        <AnimatedView>
          <EmptyState
            icon={HelpCircle}
            title={language === 'bn' ? 'আপনি কোনো course-এ enrolled নেই।' : 'You are not enrolled in any course.'}
            description={
              language === 'bn'
                ? 'কুইজে অংশ নিতে অনুগ্রহ করে কোনো কোর্সে এনরোল করুন।'
                : 'Please enroll in a course to participate in quizzes.'
            }
            actionLabel={language === 'bn' ? 'সকল কোর্স দেখুন' : 'Explore Courses'}
            onAction={() => setActiveTab('courses')}
          />
        </AnimatedView>
      </div>
    );
  }

  return (
    <div id="quiz-view-root" className="space-y-5 pb-28 max-w-2xl mx-auto px-4 pt-3">
      <section aria-labelledby="quiz-enrolled-heading" className="space-y-3.5">
        <AnimatedView yOffset={16}>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                <HelpCircle className="w-4.5 h-4.5" />
              </div>
              <h2
                id="quiz-enrolled-heading"
                className="nx-h2 truncate app-heading"
              >
                {language === 'bn' ? 'কোর্স কুইজ ও পরীক্ষা' : 'Course Quizzes'}
              </h2>
            </div>
            <span className="text-xs font-semibold text-[var(--text-secondary)] shrink-0 tabular-nums">
              {enrolledCourses.length}{' '}
              {language === 'bn' ? 'টি কোর্স' : enrolledCourses.length === 1 ? 'course' : 'courses'}
            </span>
          </div>
        </AnimatedView>

        {/* Single-Column Vertical Course Cards with Full-Card Tap & App Card Animations */}
        <div id="quiz-enrolled-courses-list" className="flex flex-col gap-4 w-full">
          {enrolledCourses.map((c, idx) => {
            const cTitle = language === 'bn' ? c.titleBn || c.title : c.title || c.titleBn;
            const cShortDesc =
              language === 'bn'
                ? c.shortDescriptionBn || c.shortDescription || ''
                : c.shortDescription || c.shortDescriptionBn || '';
            const resolvedCategory = resolveCourseCategoryDisplay(c, categories, language);
            const cCategory = resolvedCategory.isUncategorized ? '' : resolvedCategory.combined;

            const subjectsCount = (c.subjects || []).length;
            const chaptersCount = (c.subjects || []).reduce(
              (sum, sub) => sum + (sub.chapters?.length || 0),
              0
            );
            const thumbSrc = getDirectImageUrl(c.thumbnail, DEFAULT_COURSE_THUMBNAIL, 640);
            const thumbRgb = getThumbnailGlowRgb(c.thumbnail, cCategory);

            return (
              <AnimatedView
                key={c.id}
                className="smooth-thumbnail-card"
                glow="brand"
                glowSecondary="emerald"
                glowColor={thumbRgb}
                glowIntensity="soft"
              >
                <button
                  type="button"
                  id={`quiz-course-card-${c.id}`}
                  onClick={() => openQuizCourse(c.id)}
                  className="group w-full text-left rounded-3xl glass-panel hover:border-[var(--brand-primary)]/50 interactive-card nexora-soft-card nexora-soft-sheen transition-[border-color,transform] duration-200 cursor-pointer overflow-hidden flex flex-col active:scale-[0.99] shadow-card min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                >
                  {/* Course's own original thumbnail image with unclipped external aura glow */}
                  <div className="relative aspect-[16/10] w-full shrink-0 overflow-hidden bg-[var(--bg-secondary)]">
                    <ThumbnailImage
                      src={thumbSrc}
                      alt={cTitle}
                      priority={idx < 2}
                      tintRgb={thumbRgb}
                      width={640}
                      height={400}
                      className="w-full h-full object-cover relative z-10 [@media(hover:hover)]:group-hover:scale-105 transition-transform duration-300"
                    />
                  </div>

                  {/* Card Details Below Thumbnail */}
                  <div className="p-4 flex flex-col gap-2 w-full">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex items-center flex-wrap gap-1.5 text-xs font-medium text-[var(--brand-text-emphasis)]">
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                            {t('statusEnrolled')}
                          </span>
                          {cCategory && (
                            <>
                              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                              <span className="truncate">{cCategory}</span>
                            </>
                          )}
                          {subjectsCount > 0 && (
                            <>
                              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                              <span className="tabular-nums shrink-0 text-[var(--text-secondary)]">
                                {subjectsCount} {language === 'bn' ? 'টি বিষয়' : 'subjects'}
                              </span>
                            </>
                          )}
                          {chaptersCount > 0 && (
                            <>
                              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                              <span className="tabular-nums shrink-0 text-[var(--text-secondary)]">
                                {chaptersCount} {language === 'bn' ? 'টি অধ্যায়' : 'chapters'}
                              </span>
                            </>
                          )}
                        </div>

                        <h3 className="nx-card-title course-title group-hover:text-[var(--brand-primary)] transition-colors">
                          {cTitle}
                        </h3>

                        {cShortDesc && (
                          <p className="nx-secondary line-clamp-2">
                            {cShortDesc}
                          </p>
                        )}
                      </div>

                      <ChevronRight className="w-5 h-5 text-[var(--text-muted)] group-hover:text-[var(--brand-primary)] group-hover:translate-x-0.5 transition-[color,transform] shrink-0 mt-1" />
                    </div>
                  </div>
                </button>
              </AnimatedView>
            );
          })}
        </div>
      </section>
    </div>
  );
});
