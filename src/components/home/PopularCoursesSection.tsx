import React, { useCallback, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { Course } from '../../types';
import { getDirectImageUrl } from '../../lib/mediaUtils';
import { getThumbnailGlowRgb } from '../../lib/thumbnailAuraUtils';
import { resolveCourseCategoryDisplay } from '../../lib/categoryService';
import { resolveCoursePricing } from '../../lib/coursePricing';
import { AnimatedView } from '../common/AnimatedView';
import { ThumbnailImage } from '../common/ThumbnailImage';
import { ArrowRight, Users, BookOpen } from 'lucide-react';

interface PopularCoursesSectionProps {
  courses: Course[];
  title?: string;
  onBrowseAll?: () => void;
}

export const PopularCoursesSection: React.FC<PopularCoursesSectionProps> = React.memo(({
  courses,
  title,
  onBrowseAll,
}) => {
  const { language } = useLanguage();
  const { categories, openCourseDetails, setActiveTab, getCourseEnrollmentCount } = useApp();

  const popularCourses = useMemo(
    () =>
      courses
        .filter((c) => (c.status as string) !== 'archived')
        .sort((a, b) => {
          if (a.isPopular && !b.isPopular) return -1;
          if (!a.isPopular && b.isPopular) return 1;
          const enrolledA = a.enrolledCount || 0;
          const enrolledB = b.enrolledCount || 0;
          return enrolledB - enrolledA;
        })
        .slice(0, 3),
    [courses]
  );

  const handleBrowse = useCallback(() => {
    if (onBrowseAll) {
      onBrowseAll();
    } else {
      setActiveTab('courses');
    }
  }, [onBrowseAll, setActiveTab]);

  return (
    <div className="space-y-4">
      {/* Section Header */}
      <div className="flex items-center justify-between px-1">
        <h2 className="nx-h2 glow-heading">
          {title || (language === 'bn' ? 'সবচেয়ে জনপ্রিয় কোর্সসমূহ' : 'Most Popular Courses')}
        </h2>
      </div>

      {/* Course List Cards */}
      <div className="space-y-4">
        {popularCourses.map((course, idx) => {
          const courseTitle = language === 'bn' ? course.titleBn || course.title : course.title;
          const resolvedCat = resolveCourseCategoryDisplay(course, categories, language);
          const category =
            resolvedCat.combined ||
            (language === 'bn' ? 'কোর্স' : 'Course');

          const pricing = resolveCoursePricing(course);
          const isFreeDisplay = pricing.isFree || Boolean(course.isDemo);
          const regularPrice = pricing.originalPrice;
          const effectivePrice = pricing.effectivePrice;
          const hasDiscount = !isFreeDisplay && pricing.hasDiscount;
          const discountPercent = pricing.discountPercentage;
          const currency = pricing.currency;
          const enrolledCount = getCourseEnrollmentCount(course.id, false, course);
          const thumbUrl = course.thumbnail ? getDirectImageUrl(course.thumbnail, '', 640) : '';
          const thumbRgb = getThumbnailGlowRgb(course.thumbnail, category);

          return (
            <AnimatedView
              key={course.id}
              className="smooth-thumbnail-card"
              yOffset={16}
              glow={course.isFeatured ? 'gold' : 'blue'}
              glowColor={thumbRgb}
              glowIntensity="soft"
            >
              <div
                onClick={() => openCourseDetails(course.id)}
                className="rounded-3xl glass-panel overflow-hidden shadow-sm hover:border-[var(--brand-primary)]/40 interactive-card nexora-soft-card nexora-soft-sheen active:scale-[0.988] cursor-pointer group"
              >
                {/* Thumbnail Container */}
                <div className="relative aspect-[16/9] w-full shrink-0 bg-[var(--bg-secondary)] dark:bg-[#0B1B33] overflow-hidden">
                  {thumbUrl ? (
                    <ThumbnailImage
                      src={thumbUrl}
                      alt={courseTitle}
                      priority={idx < 2}
                      tintRgb={thumbRgb}
                      width={640}
                      height={360}
                      className="w-full h-full object-cover relative z-10 [@media(hover:hover)]:group-hover:scale-103 transition-transform duration-500"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-800 dark:from-[#0B2046] dark:via-[#0F2A5A] dark:to-[#173068] flex flex-col items-center justify-center p-4">
                      <BookOpen className="w-8 h-8 text-sky-400 mb-2 opacity-80" />
                      <span className="text-sm font-bold text-white text-center line-clamp-1">{courseTitle}</span>
                    </div>
                  )}
                </div>

                {/* Course Meta Info */}
                <div className="p-4 sm:p-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="nx-meta font-medium text-[var(--text-secondary)]">
                      {category}
                    </span>

                    {isFreeDisplay ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 nx-caption font-semibold font-inter">
                        FREE
                      </span>
                    ) : discountPercent > 0 ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-[#10b981] text-slate-950 nx-caption font-semibold font-inter">
                        {discountPercent}% OFF
                      </span>
                    ) : null}
                  </div>

                  <h3 className="nx-card-title line-clamp-2 group-hover:text-[var(--brand-primary)] transition-colors">
                    {courseTitle}
                  </h3>

                  <div className="flex items-baseline justify-between pt-1 border-t border-[var(--border-color)]">
                    <div className="flex items-baseline gap-2 tabular-nums">
                      <span className="text-base sm:text-lg font-bold text-[var(--text-heading)] glow-stat">
                        {isFreeDisplay || effectivePrice === 0
                          ? (language === 'bn' ? 'ফ্রি' : 'Free')
                          : `${currency}${effectivePrice.toLocaleString()}`}
                      </span>
                      {hasDiscount && (
                        <span className="text-xs text-[var(--text-muted)] line-through">
                          {currency}{regularPrice.toLocaleString()}
                        </span>
                      )}
                    </div>

                    {enrolledCount > 0 && (
                      <div className="flex items-center gap-1 nx-meta text-[var(--text-secondary)] font-normal tabular-nums">
                        <Users className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <span>{enrolledCount.toLocaleString()} {language === 'bn' ? 'শিক্ষার্থী' : 'enrolled'}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </AnimatedView>
          );
        })}

        {popularCourses.length === 0 && (
          <div className="p-8 text-center glass-panel rounded-3xl border border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
            {language === 'bn' ? 'বর্তমানে কোনো জনপ্রিয় কোর্স পাওয়া যায়নি।' : 'No popular courses currently available.'}
          </div>
        )}
      </div>

      {/* Browse All Courses Button */}
      <div className="pt-1">
        <button
          type="button"
          onClick={handleBrowse}
          className="w-full py-3.5 px-5 rounded-2xl btn-nexora-primary font-bold text-xs sm:text-sm flex items-center justify-center gap-2 active:scale-[0.99] transition-[opacity,transform] cursor-pointer"
        >
          <span>{language === 'bn' ? 'সবগুলো কোর্স দেখুন' : 'Browse all courses'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
});
