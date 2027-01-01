import React, { useEffect, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { EmptyState } from '../components/common/EmptyState';
import { ClassItem, Course } from '../types';
import { getDirectImageUrl, DEFAULT_COURSE_THUMBNAIL } from '../lib/mediaUtils';
import { getThumbnailGlowRgb } from '../lib/thumbnailAuraUtils';
import { resolveCourseCategoryDisplay } from '../lib/categoryService';
import {
  resolveCourseLibraryId,
  resolveCourseWithCentralLibrary,
} from '../lib/centralLibraryResolver';
import { AnimatedView } from '../components/common/AnimatedView';
import { ThumbnailImage } from '../components/common/ThumbnailImage';
import { GraduationCap, ChevronRight } from 'lucide-react';

export const LearnView: React.FC = React.memo(() => {
  const { language, t } = useLanguage();
  const {
    currentUser,
    courses,
    categories,
    centralLibrariesById,
    loadCentralLibraryForCourse,
    openLearnCourse,
    setActiveTab,
    hasActiveCourseAccess,
    isCourseAccessLoading,
  } = useApp();

  const enrolledCourses = useMemo(() => {
    const seenIds = new Set<string>();
    const uniqueEnrolled: Course[] = [];
    for (const c of courses) {
      if (!c?.id || seenIds.has(c.id)) continue;
      if (hasActiveCourseAccess(c.id)) {
        seenIds.add(c.id);
        uniqueEnrolled.push(c);
      }
    }
    return uniqueEnrolled;
  }, [courses, hasActiveCourseAccess]);

  useEffect(() => {
    const requested = new Set<string>();
    for (const c of enrolledCourses) {
      if (!Array.isArray(c.subjects) || c.subjects.length === 0) continue;
      const libId = resolveCourseLibraryId(c, categories);
      if (!libId || requested.has(libId) || libId in centralLibrariesById) continue;
      requested.add(libId);
      void loadCentralLibraryForCourse(c);
    }
  }, [enrolledCourses, categories, centralLibrariesById, loadCentralLibraryForCourse]);

  const completedClassIdSet = useMemo(
    () => new Set(currentUser?.completedClassIds || []),
    [currentUser?.completedClassIds]
  );

  const courseStatsMap = useMemo(() => {
    const map = new Map<string, { total: number; completed: number; percentage: number }>();
    for (const rawCourse of enrolledCourses) {
      const libId = resolveCourseLibraryId(rawCourse, categories);
      const course =
        (libId ? resolveCourseWithCentralLibrary(rawCourse, centralLibrariesById[libId]) : null) ||
        rawCourse;
      let total = 0;
      let completed = 0;

      (course.subjects || []).forEach((sub) => {
        const rawChapters =
          sub.chapters && sub.chapters.length > 0
            ? sub.chapters
            : [{ lectures: sub.classes || [] }];

        rawChapters.forEach((ch) => {
          const lecs = ch.lectures || (ch as any).classes || [];
          total += lecs.length;
          lecs.forEach((cls: ClassItem) => {
            if (completedClassIdSet.has(cls.id)) {
              completed += 1;
            }
          });
        });
      });

      const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;
      map.set(rawCourse.id, { total, completed, percentage });
    }
    return map;
  }, [enrolledCourses, categories, centralLibrariesById, completedClassIdSet]);

  if (enrolledCourses.length === 0) {
    return (
      <div id="learn-empty-view" className="max-w-2xl mx-auto px-4 pt-6 pb-28">
        <AnimatedView>
          <EmptyState
            icon={GraduationCap}
            title={t('noEnrolledCourses')}
            description={t('noEnrolledCoursesDesc')}
            actionText={t('exploreCoursesBtn')}
            onAction={() => setActiveTab('courses')}
          />
        </AnimatedView>
      </div>
    );
  }

  return (
    <div id="learn-dashboard-view" className="space-y-5 pb-28 max-w-2xl mx-auto px-4 pt-3">
      <section aria-labelledby="learn-enrolled-heading" className="space-y-3.5">
        <AnimatedView yOffset={16}>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                <GraduationCap className="w-4.5 h-4.5" />
              </div>
              <h2
                id="learn-enrolled-heading"
                className="nx-h2 truncate app-heading"
              >
                {t('myEnrolledCourses')}
              </h2>
            </div>
            <span className="text-xs font-semibold text-[var(--text-secondary)] shrink-0 tabular-nums">
              {enrolledCourses.length}{' '}
              {language === 'bn' ? 'টি কোর্স' : enrolledCourses.length === 1 ? 'course' : 'courses'}
            </span>
          </div>
        </AnimatedView>

        {/* Single-Column Vertical Enrolled Course Cards with App Card Animations */}
        <div
          id="learn-enrolled-courses-list"
          className="flex flex-col gap-4 w-full"
        >
          {enrolledCourses.map((c, idx) => {
            const cTitle = language === 'bn' ? (c.titleBn || c.title) : (c.title || c.titleBn);
            const cShortDesc =
              language === 'bn'
                ? (c.shortDescriptionBn || c.shortDescription || '')
                : (c.shortDescription || c.shortDescriptionBn || '');
            const resolvedCategory = resolveCourseCategoryDisplay(c, categories, language);
            const cCategory = resolvedCategory.isUncategorized ? '' : resolvedCategory.combined;
            const stats = courseStatsMap.get(c.id) || { total: 0, completed: 0, percentage: 0 };
            const thumbSrc = getDirectImageUrl(c.thumbnail, DEFAULT_COURSE_THUMBNAIL, 640);
            const thumbRgb = getThumbnailGlowRgb(c.thumbnail, cCategory);

            return (
              <AnimatedView
                key={c.id}
                className="smooth-thumbnail-card"
                glow={stats.total > 0 && stats.percentage === 100 ? 'emerald' : 'brand'}
                glowSecondary={stats.total > 0 && stats.percentage === 100 ? 'teal' : stats.total > 0 ? 'brand' : 'emerald'}
                glowColor={thumbRgb}
                glowIntensity="soft"
              >
                <button
                  type="button"
                  id={`learn-course-card-${c.id}`}
                  onClick={() => openLearnCourse(c.id)}
                  className="group w-full text-left rounded-3xl glass-panel hover:border-[var(--brand-primary)]/50 interactive-card nexora-soft-card nexora-soft-sheen transition-[border-color,transform] duration-200 cursor-pointer overflow-hidden flex flex-col active:scale-[0.99] shadow-card min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                >
                  {/* Large Full-Width 16:9 Thumbnail Cover Image */}
                  <div className="relative aspect-video w-full shrink-0 overflow-hidden bg-[var(--bg-secondary)]">
                    <ThumbnailImage
                      src={thumbSrc}
                      alt={cTitle}
                      priority={idx < 2}
                      tintRgb={thumbRgb}
                      width={640}
                      height={360}
                      className="w-full h-full object-cover relative z-10 [@media(hover:hover)]:group-hover:scale-105 transition-transform duration-300"
                    />
                  </div>

                  {/* Card Details Below Thumbnail */}
                  <div className="p-4 flex flex-col gap-2.5 w-full">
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
                          {stats.total > 0 && (
                            <>
                              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                              <span className="tabular-nums shrink-0 text-[var(--text-secondary)]">
                                {stats.total} {language === 'bn' ? 'লেকচার' : 'lectures'}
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

                    {/* Optional Reliable Learning Progress */}
                    {stats.total > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-[var(--border-subtle)] w-full">
                        <div className="flex items-center justify-between text-xs tabular-nums">
                          <span className="text-[var(--text-secondary)]">
                            {stats.completed}/{stats.total} {language === 'bn' ? 'সম্পন্ন' : 'completed'}
                          </span>
                          <span className="font-bold text-[var(--brand-primary)]">
                            {stats.percentage}%
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-[var(--surface-secondary)] overflow-visible">
                          <div
                            data-glow={stats.percentage > 0 ? 'brand' : undefined}
                            data-glow-2={stats.percentage > 0 ? 'brand' : undefined}
                            data-glow-level={stats.percentage > 0 ? 2 : undefined}
                            className={`h-full rounded-full [background:linear-gradient(to_right,var(--hero-accent-2),var(--hero-accent-3))] transition-[width] duration-300 ${stats.percentage > 0 ? 'glow-bar' : ''}`}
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
      </section>
    </div>
  );
});
