import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { HomepageBanner } from '../../types/homepage';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { ChevronLeft, ChevronRight, ArrowRight } from 'lucide-react';
import { AnimatedView } from '../common/AnimatedView';
import { ThumbnailImage } from '../common/ThumbnailImage';
import { getDirectImageUrl, preloadCourseThumbnails } from '../../lib/mediaUtils';

interface HeroBannerSliderProps {
  banners: HomepageBanner[];
}

export const HeroBannerSlider: React.FC<HeroBannerSliderProps> = React.memo(({ banners }) => {
  const { language } = useLanguage();
  const { navigateTo } = useApp();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [prevIndex, setPrevIndex] = useState<number | null>(null);
  const [direction, setDirection] = useState<'next' | 'prev' | 'init'>('init');
  const [transitionSeq, setTransitionSeq] = useState(0);
  const exitTimerRef = useRef<number | null>(null);

  const activeBanners = useMemo(() => {
    const now = new Date();
    return banners.filter((b) => {
      if (!b.isVisible) return false;
      if (b.startDate && new Date(b.startDate) > now) return false;
      if (b.endDate && new Date(b.endDate) < now) return false;
      return true;
    });
  }, [banners]);

  const goToIndex = useCallback(
    (targetIdx: number, dir: 'next' | 'prev') => {
      if (activeBanners.length <= 1) return;
      const normalized = ((targetIdx % activeBanners.length) + activeBanners.length) % activeBanners.length;
      setCurrentIndex((prev) => {
        if (prev === normalized) return prev;
        setPrevIndex(prev);
        setDirection(dir);
        setTransitionSeq((s) => s + 1);
        if (exitTimerRef.current !== null) {
          window.clearTimeout(exitTimerRef.current);
        }
        exitTimerRef.current = window.setTimeout(() => {
          exitTimerRef.current = null;
          setPrevIndex(null);
        }, 620);
        return normalized;
      });
    },
    [activeBanners.length]
  );

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (activeBanners.length <= 1) return;
    const interval = setInterval(() => {
      if (document.hidden) return;
      setCurrentIndex((prev) => {
        const next = (prev + 1) % activeBanners.length;
        setPrevIndex(prev);
        setDirection('next');
        setTransitionSeq((s) => s + 1);
        if (exitTimerRef.current !== null) {
          window.clearTimeout(exitTimerRef.current);
        }
        exitTimerRef.current = window.setTimeout(() => {
          exitTimerRef.current = null;
          setPrevIndex(null);
        }, 620);
        return next;
      });
    }, 6000);
    return () => clearInterval(interval);
  }, [activeBanners.length]);

  useEffect(() => {
    if (activeBanners.length > 0) {
      preloadCourseThumbnails(
        activeBanners.map((b) => b.imageUrl),
        960,
        true
      );
    }
  }, [activeBanners]);

  if (activeBanners.length === 0) return null;

  const safeCurrentIndex = currentIndex % activeBanners.length;
  const current = activeBanners[safeCurrentIndex] || activeBanners[0];
  const outgoing = prevIndex !== null ? activeBanners[prevIndex % activeBanners.length] : null;

  const title = language === 'bn' ? current.titleBn || current.title : current.title;
  const subtitle = language === 'bn' ? current.subtitleBn || current.subtitle : current.subtitle;
  const actionText = language === 'bn' ? current.actionTextBn || current.actionText : current.actionText;

  const handleNext = () => goToIndex(safeCurrentIndex + 1, 'next');
  const handlePrev = () => goToIndex(safeCurrentIndex - 1, 'prev');

  const enterClass =
    direction === 'next'
      ? 'hero-banner-enter-next'
      : direction === 'prev'
        ? 'hero-banner-enter-prev'
        : '';

  const counterLabel = `${String(safeCurrentIndex + 1).padStart(2, '0')} / ${String(activeBanners.length).padStart(2, '0')}`;

  return (
    <AnimatedView glow="brand" glowIntensity="subtle">
      <div className="relative rounded-[28px] overflow-hidden aspect-[16/9] sm:aspect-[21/9] shadow-xl border border-white/25 dark:border-[var(--border-glass)] group bg-slate-950">
        {outgoing && outgoing.id !== current.id && (
          <div
            key={`out-${outgoing.id}-${transitionSeq}`}
            aria-hidden="true"
            className="absolute inset-0 z-0 hero-banner-exit pointer-events-none"
          >
            <ThumbnailImage
              src={getDirectImageUrl(outgoing.imageUrl, undefined, 960)}
              alt=""
              width={960}
              height={411}
              className="w-full h-full object-cover"
            />
          </div>
        )}

        <div
          key={`in-${current.id}-${transitionSeq}`}
          className={`absolute inset-0 z-[1] ${enterClass}`}
        >
          <ThumbnailImage
            src={getDirectImageUrl(current.imageUrl, undefined, 960)}
            alt={title}
            priority
            width={960}
            height={411}
            className="w-full h-full object-cover hero-ken-burns transition-transform duration-700 group-hover:scale-105"
          />
        </div>

        {/* Cinematic vignette + diagonal gradient scrim */}
        <div className="absolute inset-0 z-[2] bg-gradient-to-tr from-slate-950/92 via-slate-950/42 to-slate-950/10 flex flex-col justify-end p-4 sm:p-6">
          <div className="flex items-end justify-between gap-3">
            {/* Editorial Translucent Caption Plate */}
            <div
              key={`txt-${current.id}-${transitionSeq}`}
              className={`max-w-lg space-y-2 rounded-2xl bg-slate-950/45 backdrop-blur-md border border-white/15 px-4 py-3 sm:px-5 sm:py-3.5 ${
                transitionSeq > 0 ? 'hero-banner-text-in' : ''
              }`}
            >
              {activeBanners.length > 1 && (
                <p className="font-mono tabular-nums text-[10px] font-semibold tracking-widest text-[var(--brand-secondary)]">
                  {counterLabel}
                </p>
              )}
              <h2 className="nx-h2 text-white line-clamp-1">
                {title}
              </h2>
              {subtitle && (
                <p className="text-xs sm:text-sm text-white/85 line-clamp-2 leading-relaxed">
                  {subtitle}
                </p>
              )}

              {current.linkUrl && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => navigateTo(current.linkUrl!)}
                    className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-bold inline-flex items-center gap-1.5 shadow-sm active:scale-95 cursor-pointer group/cta"
                  >
                    <span>{actionText || (language === 'bn' ? 'ভর্তি হোন' : 'Explore Now')}</span>
                    <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover/cta:translate-x-0.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Slider controls if multiple banners */}
          {activeBanners.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Previous slide"
                onClick={(e) => {
                  e.stopPropagation();
                  handlePrev();
                }}
                className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-xl bg-slate-950/55 backdrop-blur-md text-white border border-white/20 flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all cursor-pointer hover:bg-slate-900/90 hover:scale-105"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Next slide"
                onClick={(e) => {
                  e.stopPropagation();
                  handleNext();
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-xl bg-slate-950/55 backdrop-blur-md text-white border border-white/20 flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all cursor-pointer hover:bg-slate-900/90 hover:scale-105"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {/* Timed Hairline Progress Rail */}
              <div className="absolute bottom-0 inset-x-0 z-[3] flex items-center gap-1 px-4 pb-2">
                {activeBanners.map((_, idx) => {
                  const isActive = idx === safeCurrentIndex;
                  const isDone = idx < safeCurrentIndex;
                  return (
                    <button
                      key={idx}
                      type="button"
                      aria-label={`Slide ${idx + 1}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        goToIndex(idx, idx > safeCurrentIndex ? 'next' : 'prev');
                      }}
                      className="flex-1 h-1 rounded-full bg-white/25 overflow-hidden cursor-pointer hover:bg-white/40 transition-colors"
                    >
                      {isActive && (
                        <span
                          key={`prog-${safeCurrentIndex}-${transitionSeq}`}
                          className="hero-cinema-progress-fill block h-full w-full rounded-full"
                          style={{
                            backgroundImage:
                              'linear-gradient(to right, var(--hero-accent-2), var(--hero-accent-3))',
                          }}
                        />
                      )}
                      {isDone && (
                        <span className="block h-full w-full bg-white/75 rounded-full" />
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </AnimatedView>
  );
});
