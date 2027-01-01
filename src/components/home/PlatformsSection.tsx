import React, { useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { AnimatedView } from '../common/AnimatedView';
import { CircularDriveAvatar } from '../common/CircularDriveAvatar';
import { getActivePlatforms, getCoursesForPlatform } from '../../lib/platformService';

interface PlatformsSectionProps {
  title?: string;
}

export const PlatformsSection: React.FC<PlatformsSectionProps> = React.memo(({ title }) => {
  const { language } = useLanguage();
  const { platforms, courses, openPlatformDetails } = useApp();

  const activePlatforms = useMemo(() => getActivePlatforms(platforms), [platforms]);

  if (activePlatforms.length === 0) {
    return null;
  }

  const heading =
    title || (language === 'bn' ? 'জনপ্রিয় প্ল্যাটফর্মসমূহ' : 'Learning Platforms');
  const subtitle =
    language === 'bn'
      ? 'পছন্দের প্ল্যাটফর্ম অনুযায়ী ইন্সট্রাক্টর ও কোর্স দেখুন'
      : 'Explore instructors and courses by platform';

  return (
    <AnimatedView yOffset={16}>
      <section className="space-y-3.5" aria-label={heading}>
        <div className="flex items-end justify-between gap-2 px-0.5">
          <div>
            <h2 className="nx-h2 text-[19px] sm:text-[21px] text-[var(--text-primary)] glow-heading">
              {heading}
            </h2>
            <p className="nx-secondary text-xs text-[var(--text-secondary)]">
              {subtitle}
            </p>
          </div>
          <span className="text-[11px] font-semibold text-[var(--brand-text-emphasis)] shrink-0">
            {language === 'bn'
              ? `${activePlatforms.length}টি প্ল্যাটফর্ম`
              : `${activePlatforms.length} platform${activePlatforms.length === 1 ? '' : 's'}`}
          </span>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 sm:gap-3.5">
          {activePlatforms.map((platform) => {
            const publishedCourseCount = getCoursesForPlatform(courses, platform.id, {
              publishedOnly: true,
            }).length;

            return (
              <button
                key={platform.id}
                type="button"
                onClick={() => openPlatformDetails(platform.id)}
                className="group relative rounded-2xl glass-card border border-[var(--border-color)] hover:border-[var(--brand-primary)]/45 p-3 sm:p-3.5 flex flex-col items-center text-center gap-2.5 transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 cursor-pointer"
              >
                <CircularDriveAvatar
                  src={platform.thumbnailUrl}
                  name={platform.name}
                  variant="platform"
                  sizePx={320}
                  sizeClass="w-15 h-15 sm:w-18 sm:h-18 group-hover:scale-105 transition-transform duration-200"
                  textSizeClass="text-base sm:text-lg"
                  ringClass="ring-2 ring-[var(--brand-primary)]/25 group-hover:ring-[var(--brand-primary)]/60 shadow-md"
                />

                <div className="w-full min-w-0 space-y-0.5">
                  <span className="block text-xs sm:text-[13px] font-bold text-[var(--text-primary)] group-hover:text-[var(--brand-text-emphasis)] leading-snug line-clamp-2 break-words transition-colors">
                    {platform.name}
                  </span>
                  {publishedCourseCount > 0 && (
                    <span className="block text-[10px] font-medium text-[var(--text-tertiary)]">
                      {language === 'bn'
                        ? `${publishedCourseCount}টি কোর্স`
                        : `${publishedCourseCount} course${publishedCourseCount === 1 ? '' : 's'}`}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </AnimatedView>
  );
});
