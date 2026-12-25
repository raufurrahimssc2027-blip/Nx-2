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

  return (
    <AnimatedView glow="blue" glowIntensity="subtle">
      <div className="relative rounded-3xl overflow-hidden aspect-[16/9] sm:aspect-[21/9] shadow-lg border border-[var(--border-color)] group bg-slate-950">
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
            className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105"
          />
        </div>

        <div className="absolute inset-0 z-[2] bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-transparent flex flex-col justify-end p-5 sm:p-6">
          <div
            key={`txt-${current.id}-${transitionSeq}`}
            className={`max-w-xl space-y-2 ${transitionSeq > 0 ? 'hero-banner-text-in' : ''}`}
          >
            <h2 className="nx-h2 text-white line-clamp-1">
              {title}
            </h2>
            {subtitle && (
              <p className="nx-body text-white/85 line-clamp-2">
                {subtitle}
              </p>
            )}

            {current.linkUrl && (
              <div className="pt-1">
                <button
                  onClick={() => navigateTo(current.linkUrl!)}
                  className="px-4 py-2 rounded-2xl btn-nexora-primary text-xs font-bold inline-flex items-center gap-1.5 shadow-sm active:scale-95 cursor-pointer"
                >
                  <span>{actionText || (language === 'bn' ? 'ভর্তি হোন' : 'Explore Now')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Slider controls if multiple banners */}
          {activeBanners.length > 1 && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handlePrev();
                }}
                className="absolute left-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-slate-900/60 backdrop-blur-md text-white border border-white/20 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer hover:bg-slate-900"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleNext();
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-slate-900/60 backdrop-blur-md text-white border border-white/20 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer hover:bg-slate-900"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <div className="absolute bottom-3 right-4 flex items-center gap-1.5">
                {activeBanners.map((_, idx) => (
                  <button
                    key={idx}
                    onClick={(e) => {
                      e.stopPropagation();
                      goToIndex(idx, idx > safeCurrentIndex ? 'next' : 'prev');
                    }}
                    className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                      idx === safeCurrentIndex ? 'w-6 bg-[var(--brand-primary)]' : 'w-1.5 bg-white/40'
                    }`}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </AnimatedView>
  );
});
