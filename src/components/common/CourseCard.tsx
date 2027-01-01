import React, { useCallback, useMemo } from 'react';
import type { Course } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { getDirectImageUrl, DEFAULT_COURSE_THUMBNAIL } from '../../lib/mediaUtils';
import { getThumbnailGlowRgb } from '../../lib/thumbnailAuraUtils';
import { resolveCourseCategoryDisplay } from '../../lib/categoryService';
import {
  getCourseKindLabel,
  resolveCoursePricing,
  resolvePreBookingState,
} from '../../lib/coursePricing';
import { AnimatedView } from './AnimatedView';
import { ThumbnailImage } from './ThumbnailImage';
import { CoursePreBookingBanner } from './CoursePreBookingBanner';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Lock,
  Play,
  Users,
} from 'lucide-react';

interface CourseCardProps {
  course: Course;
  variant?: 'grid' | 'horizontal' | 'compact';
  className?: string;
  priority?: boolean;
  staggerIndex?: number;
}

export const CourseCard: React.FC<CourseCardProps> = React.memo(({
  course,
  variant = 'grid',
  className = '',
  priority = false,
  staggerIndex = 0,
}) => {
  const { language, t } = useLanguage();
  const {
    categories,
    openCourseDetails,
    openLearnCourse,
    currentUser,
    isAdmin,
    getCourseEnrollmentCount,
    hasActiveCourseAccess,
    isCourseAccessExpired,
  } = useApp();

  const isBn = language === 'bn';
  const title = isBn ? (course.titleBn || course.title) : (course.title || course.titleBn);
  const description = isBn
    ? (course.shortDescriptionBn || course.shortDescription)
    : (course.shortDescription || course.shortDescriptionBn);

  const resolvedCategory = useMemo(
    () => resolveCourseCategoryDisplay(course, categories, language),
    [course, categories, language]
  );
  const categoryLabel = resolvedCategory.summary || resolvedCategory.combined;
  const courseTypeLabel = useMemo(
    () => getCourseKindLabel(course, language),
    [course, language]
  );
  const showExplicitType = course.catalogType === 'combo';
  const metaLine = categoryLabel
    ? (showExplicitType ? `${categoryLabel} · ${courseTypeLabel}` : categoryLabel)
    : courseTypeLabel;

  const pricing = useMemo(() => resolveCoursePricing(course), [course]);
  const preBooking = useMemo(
    () => resolvePreBookingState(course, Date.now(), language),
    [
      course.preBookingEnabled,
      course.preBookingPrice,
      course.preBookingEndAt,
      course.preBookingLabel,
      course.price,
      course.discountPrice,
      course.originalPrice,
      course.discountedPrice,
      course.isFree,
      course.currency,
      language,
    ]
  );
  const isPreBookingOpen =
    preBooking.status === 'active' || preBooking.status === 'no_deadline';

  const displayedEnrollment = getCourseEnrollmentCount(course.id, false, course);
  const isEnrolled = hasActiveCourseAccess(course.id);
  const isDemoCourse = Boolean(course.isDemo);
  const isFreeDisplay = pricing.isFree || isDemoCourse;
  const isEnrolledStudent = isEnrolled && !isAdmin && !isDemoCourse;
  const isAccessExpired = isCourseAccessExpired(course.id);
  const isLocked = course.status === 'locked' && !isEnrolled;

  const thumbnailSrc = useMemo(
    () => getDirectImageUrl(course.thumbnail, DEFAULT_COURSE_THUMBNAIL, 640),
    [course.thumbnail]
  );

  const thumbnailRgb = useMemo(
    () => getThumbnailGlowRgb(course.thumbnail, resolvedCategory.combined),
    [course.thumbnail, resolvedCategory.combined]
  );

  const completedIds = currentUser?.completedClassIds;
  const progressPercentage = useMemo(() => {
    if (!isEnrolled || !completedIds || completedIds.length === 0) return 0;
    const completedSet = new Set(completedIds);
    let totalClasses = 0;
    let completedInCourse = 0;

    for (const sub of course.subjects || []) {
      const chapters =
        sub.chapters && sub.chapters.length > 0
          ? sub.chapters
          : [{ lectures: sub.classes || [] }];
      for (const ch of chapters) {
        const lecs = ch.lectures || (ch as any).classes || [];
        totalClasses += lecs.length;
        for (const cls of lecs) {
          if (completedSet.has(cls.id)) {
            completedInCourse += 1;
          }
        }
      }
    }

    return totalClasses > 0 ? Math.round((completedInCourse / totalClasses) * 100) : 0;
  }, [isEnrolled, completedIds, course.subjects]);

  const handleOpenCourse = useCallback(() => {
    openCourseDetails(course.id);
  }, [openCourseDetails, course.id]);

  const handleCtaClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (isEnrolled) {
        openLearnCourse(course.id);
      } else {
        openCourseDetails(course.id);
      }
    },
    [isEnrolled, openLearnCourse, openCourseDetails, course.id]
  );

  const glowTone = isAccessExpired
    ? 'red'
    : course.isFeatured
      ? 'gold'
      : isEnrolled
        ? 'emerald'
        : isLocked
          ? 'amber'
          : 'blue';
  const glowSecondary = isAccessExpired
    ? undefined
    : course.isFeatured
      ? (isEnrolled ? 'emerald' : 'blue')
      : isEnrolled
        ? 'blue'
        : undefined;

  if (variant === 'horizontal') {
    return (
      <AnimatedView
        glow={glowTone}
        glowSecondary={glowSecondary}
        glowColor={thumbnailRgb}
        glowIntensity="subtle"
        glowSize="sm"
        yOffset={14}
        staggerIndex={staggerIndex}
      >
        <div
          id={`course-card-horiz-${course.id}`}
          onClick={handleOpenCourse}
          className={`group p-3 sm:p-3.5 rounded-2xl glass-panel hover:border-[var(--brand-primary)]/50 transition-[border-color,transform] duration-200 cursor-pointer flex gap-3.5 items-center active:scale-[0.98] interactive-card nexora-soft-card nexora-soft-sheen ${className}`}
        >
          <div className="relative w-22 h-22 sm:w-24 sm:h-24 rounded-xl overflow-hidden flex-shrink-0 bg-[var(--bg-secondary)] border border-[var(--border-subtle)] shadow-2xs">
            <ThumbnailImage
              src={thumbnailSrc}
              alt={title}
              priority={priority}
              tintRgb={thumbnailRgb}
              width={96}
              height={96}
              className="w-full h-full object-cover relative z-10 [@media(hover:hover)]:group-hover:scale-105 transition-transform duration-300"
            />
            {isLocked && (
              <div className="absolute inset-0 bg-slate-950/65 flex items-center justify-center z-20">
                <Lock className="w-4 h-4 text-amber-400" />
              </div>
            )}
            {isEnrolled && (
              <div className="absolute top-1.5 right-1.5 p-1 rounded-md bg-[var(--success-base)] text-white shadow-2xs z-20">
                <CheckCircle2 className="w-3 h-3" />
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-1.5 mb-1">
              <span className="nx-caption font-medium text-[var(--brand-primary)] truncate">
                {categoryLabel || courseTypeLabel}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                {isFreeDisplay ? (
                  <span className="px-1.5 py-0.5 rounded-full nx-caption font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-inter">
                    FREE
                  </span>
                ) : pricing.discountBadgeLabel ? (
                  <span className="px-1.5 py-0.5 rounded-full nx-caption font-semibold bg-[#10b981] text-slate-950 font-inter">
                    {pricing.discountBadgeLabel}
                  </span>
                ) : isPreBookingOpen ? (
                  <span className="px-1.5 py-0.5 rounded-full nx-caption font-medium bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]">
                    {isBn ? 'প্রি-বুক' : 'Pre-book'}
                  </span>
                ) : null}
                {isDemoCourse && (
                  <span className="px-1.5 py-0.5 rounded-full nx-caption font-medium bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/30">
                    {isBn ? 'ডেমো' : 'Demo'}
                  </span>
                )}
              </div>
            </div>

            <h3 className="nx-card-title line-clamp-1 group-hover:text-[var(--brand-primary)] transition-colors">
              {title}
            </h3>

            {description && (
              <p className="nx-secondary line-clamp-1 mt-0.5">
                {description}
              </p>
            )}

            <div className="flex items-center gap-2 mt-1.5 nx-meta font-normal flex-wrap">
              <span className="flex items-center gap-1">
                <BookOpen className="w-3 h-3 text-[var(--brand-primary)]" />
                <span>{course.classesCount} {t('classesCountSuffix')}</span>
              </span>
              {displayedEnrollment > 0 && (
                <>
                  <span className="text-[var(--text-muted)]">•</span>
                  <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-normal">
                    <Users className="w-3 h-3" />
                    <span className="font-inter font-medium">{displayedEnrollment.toLocaleString()}</span> {t('studentWordSuffix')}
                  </span>
                </>
              )}
            </div>

            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
                <div className="flex items-baseline gap-1.5 font-inter tabular-nums shrink-0">
                  <span className="text-xs font-bold text-[var(--brand-primary)]">
                    {isFreeDisplay ? (isBn ? 'ফ্রি' : 'Free') : pricing.displayPrice}
                  </span>
                  {!isFreeDisplay && pricing.hasDiscount && (
                    <span className="text-[10px] text-[var(--text-muted)] line-through">
                      {pricing.displayOriginalPrice}
                    </span>
                  )}
                </div>
                {isEnrolledStudent && (
                  <div className="flex items-center gap-1.5 min-w-0 flex-1 max-w-[110px]">
                    <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-secondary)] border border-[var(--border-subtle)] overflow-visible">
                      <div
                        data-glow={progressPercentage > 0 ? 'brand' : undefined}
                        data-glow-level={progressPercentage > 0 ? 2 : undefined}
                        className={`h-full bg-[var(--brand-primary)] rounded-full transition-[width] duration-300 ${progressPercentage > 0 ? 'glow-bar' : ''}`}
                        style={{ width: `${progressPercentage}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-bold font-inter text-[var(--brand-primary)] shrink-0">
                      {progressPercentage}%
                    </span>
                  </div>
                )}
              </div>

              <span className="p-1 rounded-lg text-[var(--text-muted)] group-hover:text-[var(--brand-primary)] group-hover:translate-x-0.5 transition-[color,transform] duration-200 shrink-0">
                <ChevronRight className="w-4 h-4" />
              </span>
            </div>
          </div>
        </div>
      </AnimatedView>
    );
  }

  // Primary discovery card layout matching the reference screenshot (clean 16:9 thumbnail, calm hairline dark surface)
  return (
    <AnimatedView
      glow={glowTone}
      glowSecondary={glowSecondary}
      glowColor={thumbnailRgb}
      glowIntensity="subtle"
      glowSize="sm"
      className="h-full min-w-0 smooth-thumbnail-card"
    >
      <article
        id={`course-card-${course.id}`}
        onClick={handleOpenCourse}
        className={`group rounded-2xl glass-panel hover:border-[var(--brand-primary)]/50 shadow-card interactive-card nexora-soft-card nexora-soft-sheen transition-[border-color,transform] duration-200 cursor-pointer overflow-hidden min-w-0 flex flex-col active:scale-[0.99] h-full ${className}`}
      >
      {/* Clean 16:9 edge-to-edge banner thumbnail with no floating overlays */}
      <div className="relative aspect-[16/9] w-full shrink-0 overflow-hidden bg-[var(--bg-secondary)]">
        <ThumbnailImage
          src={thumbnailSrc}
          alt={title}
          priority={priority}
          tintRgb={thumbnailRgb}
          width={640}
          height={360}
          className="w-full h-full object-cover relative z-10 [@media(hover:hover)]:group-hover:scale-[1.03] transition-transform duration-300"
        />
      </div>

      {/* Card body */}
      <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-5">
        <div className="space-y-1.5">
          {/* Meta line (Batch / Category · Division) + Auto status/discount pill */}
          <div className="flex items-center justify-between gap-2 min-h-[22px]">
            <span
              title={metaLine}
              className="nx-meta font-normal text-slate-500 dark:text-slate-400 truncate"
            >
              {metaLine}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {isFreeDisplay ? (
                <span className="px-2.5 py-0.5 rounded-full nx-caption font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-inter">
                  FREE
                </span>
              ) : pricing.discountBadgeLabel ? (
                <span className="px-3 py-0.5 rounded-full nx-caption font-semibold bg-[#10b981] text-slate-950 font-inter tracking-tight">
                  {pricing.discountBadgeLabel}
                </span>
              ) : isPreBookingOpen ? (
                <span className="px-2.5 py-0.5 rounded-full nx-caption font-medium bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]">
                  {isBn ? 'প্রি-বুক' : 'Pre-book'}
                </span>
              ) : null}

              {isEnrolled && !isDemoCourse && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full nx-caption font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>{t('statusEnrolled')}</span>
                </span>
              )}
            </div>
          </div>

          {/* Course title */}
          <h3 className="nx-card-title text-slate-900 dark:text-white line-clamp-2 group-hover:text-[var(--brand-text-emphasis)] transition-colors">
            {title}
          </h3>
        </div>

        {/* Pricing, enrolled count, optional progress bar, CTA, and optional pre-booking panel */}
        <div className="space-y-3">
          {isEnrolled && (isEnrolledStudent || progressPercentage > 0) && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-semibold">
                <span className="text-slate-600 dark:text-slate-400">{t('overallProgress')}</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-inter font-bold tabular-nums">
                  {progressPercentage}%
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 rounded-full transition-[width] duration-300"
                  style={{ width: `${progressPercentage}%` }}
                />
              </div>
            </div>
          )}

          {/* Price row + sleek inline CTA (matches reference card height & breathing room) */}
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 font-inter tabular-nums flex-wrap">
                {isFreeDisplay ? (
                  <>
                    <span className="text-lg font-extrabold text-slate-900 dark:text-white leading-none">
                      {isBn ? 'ফ্রি' : 'Free'}
                    </span>
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      {pricing.currency}0
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-lg font-extrabold text-slate-900 dark:text-white leading-none">
                      {pricing.displayPrice}
                    </span>
                    {pricing.hasDiscount && (
                      <span className="text-xs font-medium text-slate-400 dark:text-slate-500 line-through">
                        {pricing.displayOriginalPrice}
                      </span>
                    )}
                  </>
                )}
              </div>
              {displayedEnrollment > 0 && (
                <span className="block nx-caption font-normal text-slate-500 dark:text-slate-400 tabular-nums mt-1">
                  {displayedEnrollment.toLocaleString('en-US')}{' '}
                  {isBn ? 'ভর্তি' : 'enrolled'}
                </span>
              )}
            </div>

            {(!isPreBookingOpen || isEnrolled) && (
              <button
                type="button"
                data-glow={isLocked && !isEnrolled ? undefined : 'sky'}
                onClick={handleCtaClick}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  isEnrolled
                    ? 'btn-sky-soft-glow'
                    : isLocked
                      ? 'border transition-colors bg-slate-100 dark:bg-white/[0.05] border-slate-200 dark:border-white/[0.10] text-slate-600 dark:text-slate-300'
                      : 'btn-sky-soft-glow'
                }`}
              >
                {isEnrolled ? (
                  <>
                    <Play className="w-3 h-3 fill-current shrink-0" />
                    <span>{isBn ? 'ক্লাস শুরু করুন' : 'Start Class'}</span>
                  </>
                ) : isLocked ? (
                  <>
                    <Lock className="w-3 h-3 text-amber-500 shrink-0" />
                    <span>{isBn ? 'লকড' : 'Locked'}</span>
                  </>
                ) : isFreeDisplay ? (
                  <>
                    <span>{isBn ? 'ফ্রি এনরোল' : 'Enroll Free'}</span>
                    <ArrowRight className="w-3 h-3 shrink-0" />
                  </>
                ) : (
                  <>
                    <span>{isBn ? 'এনরোল' : 'Enroll'}</span>
                    <ArrowRight className="w-3 h-3 shrink-0" />
                  </>
                )}
              </button>
            )}
          </div>

          {/* Full-width blue CTA when pre-booking is actively open */}
          {isPreBookingOpen && !isEnrolled && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleOpenCourse();
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] font-semibold text-xs sm:text-[13px] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>{isBn ? 'প্রি-বুক করুন' : 'Pre-book'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Optional pre-booking countdown / deadline panel */}
          {course.preBookingEnabled && (!isEnrolledStudent || isAdmin) && (
            <CoursePreBookingBanner course={course} language={language} />
          )}
        </div>
      </div>
      </article>
    </AnimatedView>
  );
});
