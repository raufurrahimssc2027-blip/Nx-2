import React, { useMemo } from 'react';
import type { ComboCourse, ComboEnrollment, Course, CourseCategory } from '../../types';
import { getDirectImageUrl, DEFAULT_COURSE_THUMBNAIL } from '../../lib/mediaUtils';
import { getThumbnailGlowRgb } from '../../lib/thumbnailAuraUtils';
import { computeComboOwnershipSummary } from '../../lib/comboPricing';
import { formatCurrencyAmount, resolveComboPricing } from '../../lib/coursePricing';
import { resolveCourseCategoryDisplay } from '../../lib/categoryService';
import { AnimatedView } from './AnimatedView';
import { ThumbnailImage } from './ThumbnailImage';
import { ArrowRight, CheckCircle2, Layers } from 'lucide-react';

interface ComboDiscoveryCardProps {
  combo: ComboCourse;
  allCourses: ReadonlyArray<Course>;
  categories: ReadonlyArray<CourseCategory>;
  comboEnrollments?: ComboEnrollment[];
  studentUid?: string | null;
  hasActiveCourseAccess: (courseId: string) => boolean;
  language: 'bn' | 'en';
  priority?: boolean;
  staggerIndex?: number;
  onOpen: (combo: ComboCourse) => void;
}

export const ComboDiscoveryCard: React.FC<ComboDiscoveryCardProps> = React.memo(({
  combo,
  allCourses,
  categories,
  comboEnrollments,
  studentUid,
  hasActiveCourseAccess,
  language,
  priority = false,
  staggerIndex = 0,
  onOpen,
}) => {
  const isBn = language === 'bn';

  const includedCourses = useMemo(() => {
    const map = new Map(allCourses.map((c) => [c.id, c]));
    return (combo.courseIds || [])
      .map((id) => map.get(id))
      .filter((c): c is Course => Boolean(c));
  }, [combo.courseIds, allCourses]);

  const includedCount = (combo.courseIds || []).length;
  const pricing = useMemo(
    () => resolveComboPricing(combo, allCourses),
    [combo, allCourses]
  );

  const ownership = useMemo(
    () =>
      computeComboOwnershipSummary({
        combo,
        hasActiveCourseAccess,
        comboEnrollments,
        studentUid,
      }),
    [combo, hasActiveCourseAccess, comboEnrollments, studentUid]
  );
  const isOwned = ownership.ownsAllIncludedCourses || ownership.hasDirectComboEnrollment;

  const categoryPrefix = useMemo(() => {
    const first = includedCourses[0];
    if (!first) return '';
    return resolveCourseCategoryDisplay(first, categories, language).categoryName || '';
  }, [includedCourses, categories, language]);

  const metaLabel = categoryPrefix
    ? `${categoryPrefix} · ${isBn ? `${includedCount}টি কোর্সের কম্বো` : `COMBO OF ${includedCount}`}`
    : isBn
      ? `${includedCount}টি কোর্সের কম্বো`
      : `COMBO OF ${includedCount}`;

  const thumbUrl = useMemo(
    () => (combo.thumbnailUrl ? getDirectImageUrl(combo.thumbnailUrl, DEFAULT_COURSE_THUMBNAIL, 640) : ''),
    [combo.thumbnailUrl]
  );
  const thumbRgb = useMemo(
    () => getThumbnailGlowRgb(combo.thumbnailUrl || '', combo.name),
    [combo.thumbnailUrl, combo.name]
  );

  const includedStrip = useMemo(
    () =>
      includedCourses
        .slice(0, 4)
        .map((c) => (isBn ? c.titleBn || c.title : c.title || c.titleBn))
        .filter(Boolean),
    [includedCourses, isBn]
  );

  return (
    <AnimatedView
      glow="brand"
      glowSecondary="brand"
      glowColor={thumbRgb}
      glowIntensity="subtle"
      glowSize="sm"
      className="h-full min-w-0 smooth-thumbnail-card"
    >
      <article
        id={`combo-card-${combo.id}`}
        onClick={() => onOpen(combo)}
        className="group rounded-2xl glass-panel hover:border-[var(--brand-primary)]/50 shadow-card interactive-card nexora-soft-card nexora-soft-sheen transition-[border-color,transform] duration-200 cursor-pointer overflow-hidden min-w-0 flex flex-col active:scale-[0.99] h-full"
      >
        {/* Clean 16:9 edge-to-edge banner thumbnail */}
        <div className="relative aspect-[16/9] w-full shrink-0 overflow-hidden bg-[var(--bg-secondary)]">
          {thumbUrl ? (
            <ThumbnailImage
              src={thumbUrl}
              alt={combo.name}
              priority={priority}
              tintRgb={thumbRgb}
              width={640}
              height={360}
              className="w-full h-full object-cover relative z-10 [@media(hover:hover)]:group-hover:scale-[1.03] transition-transform duration-300"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-slate-800 via-[#0d2244] to-blue-900 flex flex-col items-center justify-center gap-2 p-4">
              <Layers className="w-8 h-8 text-[#58a6ff]" />
              <span className="text-xs font-bold text-white/90 text-center line-clamp-1">
                {combo.name}
              </span>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="p-4 flex-1 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            {/* Meta line + discount badge */}
            <div className="flex items-center justify-between gap-2 min-h-[22px]">
              <span
                title={metaLabel}
                className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400 truncate"
              >
                {metaLabel}
              </span>

              <div className="flex items-center gap-1.5 shrink-0">
                {pricing.isFree ? (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-inter">
                    FREE
                  </span>
                ) : pricing.discountBadgeLabel ? (
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold bg-[#10b981] text-slate-950 font-inter tracking-tight">
                    {pricing.discountBadgeLabel}
                  </span>
                ) : null}
                {isOwned && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>{isBn ? 'সংগৃহীত' : 'Owned'}</span>
                  </span>
                )}
              </div>
            </div>

            <h3 className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-white line-clamp-2 group-hover:text-[var(--brand-text-emphasis)] transition-colors leading-snug">
              {combo.name}
            </h3>

            {/* Included courses marquee/strip */}
            {includedStrip.length > 0 && (
              <div className="py-2 border-y border-slate-200/75 dark:border-slate-800/80 overflow-hidden">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 truncate">
                  {includedStrip.join('   ·   ')}
                  {includedCourses.length > includedStrip.length
                    ? `   +${includedCourses.length - includedStrip.length}`
                    : ''}
                </p>
              </div>
            )}
          </div>

          {/* Price + circular Nexora-blue arrow CTA (matching reference combo cards) */}
          <div className="flex items-center justify-between gap-3 pt-0.5">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 font-inter tabular-nums flex-wrap">
                {pricing.isFree ? (
                  <>
                    <span className="text-lg font-extrabold text-slate-900 dark:text-white leading-none">
                      {isBn ? 'ফ্রি' : 'Free'}
                    </span>
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      {pricing.displayPrice}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-lg sm:text-[19px] font-extrabold text-slate-900 dark:text-white leading-none">
                      {pricing.displayPrice}
                    </span>
                    {pricing.hasDiscount && (
                      <span className="text-xs sm:text-[13px] font-medium text-slate-400 dark:text-slate-500 line-through">
                        {pricing.displayOriginalPrice}
                      </span>
                    )}
                  </>
                )}
              </div>
              {pricing.hasDiscount && pricing.savingsAmount > 0 && (
                <span className="block text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 mt-1 font-inter tabular-nums">
                  {isBn ? 'সাশ্রয়' : 'Save'}{' '}
                  {formatCurrencyAmount(pricing.savingsAmount, pricing.currency)}
                </span>
              )}
            </div>

            <button
              type="button"
              aria-label={isOwned ? (isBn ? 'কম্বো খুলুন' : 'Open combo') : (isBn ? 'কম্বো বিস্তারিত দেখুন' : 'View combo details')}
              onClick={(e) => {
                e.stopPropagation();
                onOpen(combo);
              }}
              className="w-10 h-10 rounded-full bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] flex items-center justify-center shrink-0 transition-transform duration-200 [@media(hover:hover)]:group-hover:translate-x-0.5 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </article>
    </AnimatedView>
  );
});
