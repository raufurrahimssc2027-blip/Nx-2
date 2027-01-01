import React, { useMemo, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import type { Course, CourseCategory } from '../../types';
import {
  getActiveCategories,
  getActiveDivisions,
  getCategoryDisplayName,
  getCategoryWatermark,
  getCoursesForCategory,
  hashCategoryKey,
  isSafeCategoryThumbnailUrl,
  type NormalizedCourseCategory,
} from '../../lib/categoryService';
import { getDirectImageUrl } from '../../lib/mediaUtils';
import { ArrowRight, BookOpen } from 'lucide-react';
import { AnimatedView } from '../common/AnimatedView';
import type { AdaptiveGlowTone } from '../../lib/adaptiveGlow';

interface ClassWiseSectionGridProps {
  courses: Course[];
  categories?: CourseCategory[];
  activeSectionId?: string | null;
  onSelectSection?: (sectionId: string) => void;
}

interface ClassCardPalette {
  tone: AdaptiveGlowTone;
  secondaryTone: AdaptiveGlowTone;
  rgb: string;
  secondaryRgb: string;
  badgeTextClass: string;
  accentDotClass: string;
}

const PALETTES_BY_KEY: Readonly<Record<string, ClassCardPalette>> = {
  emerald: {
    tone: 'emerald',
    secondaryTone: 'teal',
    rgb: '16, 185, 129',
    secondaryRgb: '52, 211, 153',
    badgeTextClass: 'text-emerald-700 dark:text-emerald-200',
    accentDotClass: 'bg-emerald-500 dark:bg-emerald-400',
  },
  teal: {
    tone: 'teal',
    secondaryTone: 'cyan',
    rgb: '20, 184, 166',
    secondaryRgb: '45, 212, 191',
    badgeTextClass: 'text-teal-700 dark:text-teal-200',
    accentDotClass: 'bg-teal-500 dark:bg-teal-400',
  },
  blue: {
    tone: 'blue',
    secondaryTone: 'sky',
    rgb: '59, 130, 246',
    secondaryRgb: '96, 165, 250',
    badgeTextClass: 'text-blue-700 dark:text-blue-200',
    accentDotClass: 'bg-blue-500 dark:bg-blue-400',
  },
  indigo: {
    tone: 'indigo',
    secondaryTone: 'blue',
    rgb: '99, 102, 241',
    secondaryRgb: '129, 140, 248',
    badgeTextClass: 'text-indigo-700 dark:text-indigo-200',
    accentDotClass: 'bg-indigo-500 dark:bg-indigo-400',
  },
  azure: {
    tone: 'blue',
    secondaryTone: 'sky',
    rgb: '37, 99, 235',
    secondaryRgb: '56, 189, 248',
    badgeTextClass: 'text-blue-700 dark:text-blue-200',
    accentDotClass: 'bg-blue-500 dark:bg-blue-400',
  },
  violet: {
    tone: 'violet',
    secondaryTone: 'indigo',
    rgb: '139, 92, 246',
    secondaryRgb: '167, 139, 250',
    badgeTextClass: 'text-violet-700 dark:text-violet-200',
    accentDotClass: 'bg-violet-500 dark:bg-violet-400',
  },
  purple: {
    tone: 'purple',
    secondaryTone: 'violet',
    rgb: '168, 85, 247',
    secondaryRgb: '192, 132, 252',
    badgeTextClass: 'text-purple-700 dark:text-purple-200',
    accentDotClass: 'bg-purple-500 dark:bg-purple-400',
  },
  sky: {
    tone: 'sky',
    secondaryTone: 'blue',
    rgb: '37, 99, 235',
    secondaryRgb: '56, 189, 248',
    badgeTextClass: 'text-sky-700 dark:text-sky-200',
    accentDotClass: 'bg-sky-500 dark:bg-sky-400',
  },
  cyan: {
    tone: 'cyan',
    secondaryTone: 'teal',
    rgb: '6, 182, 212',
    secondaryRgb: '34, 211, 238',
    badgeTextClass: 'text-cyan-700 dark:text-cyan-200',
    accentDotClass: 'bg-cyan-500 dark:bg-cyan-300',
  },
};

const HEX_TO_PALETTE_KEY: Readonly<Record<string, string>> = {
  '#10b981': 'emerald',
  '#14b8a6': 'teal',
  '#06b6d4': 'cyan',
  '#0ea5e9': 'sky',
  '#3b82f6': 'blue',
  '#2563eb': 'azure',
  '#6366f1': 'indigo',
  '#8b5cf6': 'violet',
  '#a855f7': 'purple',
};

const LEGACY_SLUG_TO_PALETTE_KEY: Readonly<Record<string, string>> = {
  class_6: 'emerald',
  class_7: 'teal',
  class_8: 'blue',
  class_9: 'indigo',
  class_10: 'azure',
  ssc_27: 'violet',
  ssc_28: 'purple',
  hsc_27: 'sky',
  hsc_28: 'cyan',
};

const PALETTE_CYCLE: ReadonlyArray<ClassCardPalette> = [
  PALETTES_BY_KEY.emerald,
  PALETTES_BY_KEY.teal,
  PALETTES_BY_KEY.blue,
  PALETTES_BY_KEY.indigo,
  PALETTES_BY_KEY.violet,
  PALETTES_BY_KEY.purple,
  PALETTES_BY_KEY.sky,
  PALETTES_BY_KEY.cyan,
];

function resolveCategoryPalette(category: NormalizedCourseCategory): ClassCardPalette {
  const colorRaw = String(category.color || '').trim().toLowerCase();
  if (colorRaw) {
    if (PALETTES_BY_KEY[colorRaw]) return PALETTES_BY_KEY[colorRaw];
    if (HEX_TO_PALETTE_KEY[colorRaw]) return PALETTES_BY_KEY[HEX_TO_PALETTE_KEY[colorRaw]];
  }
  const slugKey = String(category.slug || category.id || '').trim().toLowerCase();
  if (LEGACY_SLUG_TO_PALETTE_KEY[slugKey]) {
    return PALETTES_BY_KEY[LEGACY_SLUG_TO_PALETTE_KEY[slugKey]];
  }
  return PALETTE_CYCLE[hashCategoryKey(category.id) % PALETTE_CYCLE.length] || PALETTES_BY_KEY.blue;
}

export const ClassWiseSectionGrid: React.FC<ClassWiseSectionGridProps> = React.memo(({
  courses,
  categories: propCategories,
  activeSectionId: externalActiveSectionId,
  onSelectSection,
}) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';
  const { categories: contextCategories, openCoursesByCategory } = useApp();
  const [failedThumbs, setFailedThumbs] = useState<Record<string, boolean>>({});

  const activeSectionId = externalActiveSectionId ?? null;

  const activeCategories = useMemo(
    () => getActiveCategories(propCategories !== undefined ? propCategories : contextCategories),
    [propCategories, contextCategories]
  );

  const visibleCourses = useMemo(
    () => courses.filter((c) => (c.status as string) !== 'archived'),
    [courses]
  );

  const sectionCoursesMap = useMemo(() => {
    const map = new Map<string, Course[]>();
    for (const cat of activeCategories) {
      map.set(cat.id, getCoursesForCategory(visibleCourses, cat));
    }
    return map;
  }, [activeCategories, visibleCourses]);

  // Only show class/batch categories that actually have courses added in the admin panel
  const populatedCategories = useMemo(
    () => activeCategories.filter((cat) => (sectionCoursesMap.get(cat.id) || []).length > 0),
    [activeCategories, sectionCoursesMap]
  );

  const handleCardClick = (catId: string) => {
    if (onSelectSection) {
      onSelectSection(catId);
    } else {
      openCoursesByCategory(catId);
    }
  };

  return (
    <div className="space-y-4">
      <div className="px-1">
        <h2 className="nx-h2 glow-heading">
          {isBn ? 'শুরু করো তোমার গতিতে.' : 'Start at your own pace.'}
        </h2>
        <p className="nx-secondary mt-1">
          {isBn
            ? 'তোমার শ্রেণি বা ব্যাচ সিলেক্ট করে প্রস্তুত হও'
            : 'Select your class or batch to explore dedicated courses'}
        </p>
      </div>

      {populatedCategories.length === 0 ? (
        <div className="p-6 rounded-3xl glass-panel border border-[var(--border-color)] text-center space-y-1.5">
          <div className="w-10 h-10 rounded-2xl bg-[var(--surface-secondary)] text-[var(--text-muted)] flex items-center justify-center mx-auto">
            <BookOpen className="w-5 h-5 opacity-60" />
          </div>
          <p className="text-xs font-semibold text-[var(--text-heading)]">
            {isBn ? 'এখনো কোনো ক্যাটাগরি প্রকাশ করা হয়নি' : 'No categories published yet'}
          </p>
          <p className="text-[11px] text-[var(--text-secondary)]">
            {isBn
              ? 'শীঘ্রই এখানে নতুন শ্রেণি ও ব্যাচ যুক্ত করা হবে।'
              : 'Categories added from the admin dashboard will appear here automatically.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {populatedCategories.map((cat, idx) => {
            const isSelected = activeSectionId === cat.id;
            const assignedCount = (sectionCoursesMap.get(cat.id) || []).length;
            const catDivisions = getActiveDivisions(cat);
            const palette = resolveCategoryPalette(cat);
            const watermark = getCategoryWatermark(cat);

            const hasDistinctBilingual = Boolean(
              cat.nameBn && cat.nameEn && cat.nameBn.trim() !== cat.nameEn.trim()
            );
            const badgeLabel = hasDistinctBilingual
              ? cat.nameBn
              : catDivisions.length > 0
                ? isBn
                  ? `${catDivisions.length}টি বিভাগ`
                  : `${catDivisions.length} ${catDivisions.length === 1 ? 'Division' : 'Divisions'}`
                : isBn
                  ? 'ক্যাটাগরি'
                  : 'Category';
            const headingLabel = hasDistinctBilingual ? cat.nameEn : getCategoryDisplayName(cat, language);

            const rawThumb = (cat.thumbnail || cat.image || '').trim();
            const thumbSrc =
              rawThumb && isSafeCategoryThumbnailUrl(rawThumb) && !failedThumbs[cat.id]
                ? getDirectImageUrl(rawThumb, '', 480)
                : '';

            const cardColorStyle = {
              '--cc-rgb': palette.rgb,
              '--cc-rgb-2': palette.secondaryRgb,
            } as React.CSSProperties;

            return (
              <AnimatedView
                key={cat.id}
                yOffset={14}
                staggerIndex={idx % 2}
                glow={palette.tone}
                glowSecondary={palette.secondaryTone}
                glowColor={palette.rgb}
                glowSecondaryColor={palette.secondaryRgb}
                glowIntensity="subtle"
                glowSize="sm"
                glowSelected={isSelected}
              >
                <div
                  id={`home-category-card-${cat.id}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleCardClick(cat.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleCardClick(cat.id);
                    }
                  }}
                  style={cardColorStyle}
                  className={`nexora-class-card nexora-soft-sheen relative overflow-hidden p-4 rounded-[20px] cursor-pointer group flex flex-col justify-between min-h-[110px] sm:min-h-[124px] select-none outline-none focus-visible:ring-2 focus-visible:ring-[rgba(var(--cc-rgb),0.55)] ${
                    isSelected ? 'nexora-class-card--selected' : ''
                  }`}
                >
                  {/* Optional subtle thumbnail layer preserving card tint, contrast & glow */}
                  {thumbSrc && (
                    <>
                      <img
                        src={thumbSrc}
                        alt=""
                        aria-hidden="true"
                        loading="eager"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedThumbs((prev) => ({ ...prev, [cat.id]: true }))
                        }
                        className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-[0.16] dark:opacity-[0.22] transition-transform duration-300 group-hover:scale-105"
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-white/75 via-white/30 to-transparent dark:from-[#081328]/80 dark:via-[#081328]/35 dark:to-transparent"
                      />
                    </>
                  )}

                  {/* Soft inner ambient light sheen matching card hue */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-10 -right-10 w-28 h-28 rounded-full opacity-45 dark:opacity-35 transition-opacity duration-300 group-hover:opacity-70"
                    style={{
                      background: `radial-gradient(circle, rgba(${palette.secondaryRgb}, 0.28) 0%, rgba(${palette.rgb}, 0.08) 52%, transparent 74%)`,
                    }}
                  />

                  {/* Top row: Coordinated badge + frosted circular arrow */}
                  <div className="flex items-center justify-between gap-2 relative z-10">
                    <span
                      className={`px-2.5 py-0.5 rounded-lg text-[10px] sm:text-[11px] font-semibold tracking-tight border truncate max-w-[75%] ${palette.badgeTextClass}`}
                      style={{
                        backgroundColor: `rgba(${palette.rgb}, 0.13)`,
                        borderColor: `rgba(${palette.rgb}, 0.24)`,
                      }}
                    >
                      {badgeLabel}
                    </span>

                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center border transition-transform duration-200 shrink-0 ${
                        isSelected
                          ? 'text-white shadow-xs'
                          : 'text-slate-700 dark:text-white/85 group-hover:scale-105'
                      }`}
                      style={
                        isSelected
                          ? {
                              backgroundColor: `rgb(${palette.rgb})`,
                              borderColor: `rgba(${palette.secondaryRgb}, 0.65)`,
                            }
                          : {
                              backgroundColor: `rgba(${palette.rgb}, 0.14)`,
                              borderColor: `rgba(${palette.rgb}, 0.24)`,
                            }
                      }
                    >
                      <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform duration-200" />
                    </div>
                  </div>

                  {/* Bottom row: Crisp category heading + minimal course count */}
                  <div className="relative z-10 pt-3">
                    <h3 className="nx-card-title text-slate-900 dark:text-white line-clamp-1">
                      {headingLabel}
                    </h3>
                    <div className="flex items-center gap-1.5 mt-1">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${palette.accentDotClass}`} />
                      <span className="text-[10.5px] sm:text-[11px] text-slate-600 dark:text-slate-300/85 font-medium leading-none">
                        {assignedCount > 0
                          ? isBn
                            ? `${assignedCount}টি কোর্স`
                            : `${assignedCount} ${assignedCount === 1 ? 'Course' : 'Courses'}`
                          : isBn
                            ? 'কোর্স আসছে'
                            : 'Coming soon'}
                      </span>
                    </div>
                  </div>

                  {/* Subtle watermark numeral tinted softly to match the card palette */}
                  <div
                    aria-hidden="true"
                    className="absolute right-2 -bottom-2.5 text-5xl sm:text-[54px] font-black font-inter pointer-events-none select-none tracking-tighter leading-none"
                    style={{
                      color: `rgba(${palette.rgb}, 0.14)`,
                    }}
                  >
                    {watermark}
                  </div>
                </div>
              </AnimatedView>
            );
          })}
        </div>
      )}

    </div>
  );
});
