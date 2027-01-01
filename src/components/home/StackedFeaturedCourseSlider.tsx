import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Course } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import {
  getDirectImageUrl,
  loadedThumbnailUrlCache,
  preloadCourseThumbnails,
} from '../../lib/mediaUtils';
import { resolveCourseCategoryDisplay } from '../../lib/categoryService';
import { ArrowUpRight, BookOpen, ChevronLeft, ChevronRight } from 'lucide-react';

export interface StackedFeaturedCourseSliderProps {
  courses: Course[];
  onSelectCourse?: (courseId: string) => void;
  autoPlay?: boolean;
  autoPlayInterval?: number;
  showHeader?: boolean;
  title?: string;
  className?: string;
  id?: string;
}

const SWIPE_THRESHOLD_PX = 38;
const MAX_DRAG_PX = 140;
const FAN_TRANSITION_MS = 560;

// Keep decoded Image objects alive so switching fanned cards never re-fetches or flashes
const persistentPreloadedImages = new Map<string, HTMLImageElement>();

function eagerWarmThumbnail(url: string) {
  if (!url || typeof window === 'undefined' || persistentPreloadedImages.has(url)) return;
  const img = new Image();
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.src = url;
  img.onload = () => {
    loadedThumbnailUrlCache.add(url);
  };
  persistentPreloadedImages.set(url, img);
}

function getPositiveMod(value: number, mod: number): number {
  return ((value % mod) + mod) % mod;
}

interface FanTransition {
  seq: number;
  direction: 'next' | 'prev';
  exitingOuterIndex: number | null;
}

export const StackedFeaturedCourseSlider: React.FC<StackedFeaturedCourseSliderProps> = React.memo(({
  courses,
  onSelectCourse,
  autoPlay = true,
  autoPlayInterval = 5200,
  showHeader = false,
  title,
  className = '',
  id = 'featured-courses-carousel',
}) => {
  const { language, t } = useLanguage();
  const {
    categories,
    openCourseDetails,
    hasActiveCourseAccess,
    isCourseAccessExpired,
  } = useApp();

  const handleOpenCourse = onSelectCourse ?? openCourseDetails;

  const featuredCourses = useMemo(() => {
    return (courses || [])
      .filter((c) => Boolean(c.isFeatured) && (c.status as string) !== 'archived')
      .sort((a, b) => {
        const orderA =
          typeof a.featuredOrder === 'number' && a.featuredOrder > 0
            ? a.featuredOrder
            : Number.MAX_SAFE_INTEGER;
        const orderB =
          typeof b.featuredOrder === 'number' && b.featuredOrder > 0
            ? b.featuredOrder
            : Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        const timeA = a.createdAt ? Date.parse(a.createdAt) || 0 : 0;
        const timeB = b.createdAt ? Date.parse(b.createdAt) || 0 : 0;
        return timeB - timeA;
      });
  }, [courses]);

  const total = featuredCourses.length;
  const courseIdsKey = useMemo(
    () => featuredCourses.map((c) => `${c.id}:${c.thumbnail || ''}`).join('|'),
    [featuredCourses]
  );

  // Pre-compute direct thumbnail URLs once per course list
  const resolvedThumbUrls = useMemo(
    () => featuredCourses.map((c) => getDirectImageUrl(c.thumbnail, '', 960)),
    [featuredCourses]
  );

  const [step, setStep] = useState(0);
  const [infoSeq, setInfoSeq] = useState(0);
  const [lastDir, setLastDir] = useState<'next' | 'prev'>('next');
  const [transition, setTransition] = useState<FanTransition | null>(null);

  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [isPageHidden, setIsPageHidden] = useState(false);
  const [isInView, setIsInView] = useState(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const [loadedThumbnails, setLoadedThumbnails] = useState<Record<string, boolean>>({});
  const [failedThumbnails, setFailedThumbnails] = useState<Record<string, boolean>>({});

  const sectionRef = useRef<HTMLElement | null>(null);
  const dragFaceRef = useRef<HTMLDivElement | null>(null);
  const dragRafRef = useRef<number>(0);
  const transitionTimerRef = useRef<number | null>(null);
  const interactionResumeTimerRef = useRef<number | null>(null);
  const pointerStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lockedAxis: 'x' | 'y' | null;
    didDrag: boolean;
    lastX: number;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const activeCourseIdRef = useRef<string | null>(null);
  const prevCourseIdsKeyRef = useRef(courseIdsKey);
  const stepRef = useRef(step);
  stepRef.current = step;
  const seqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (dragRafRef.current) window.cancelAnimationFrame(dragRafRef.current);
      if (transitionTimerRef.current !== null) window.clearTimeout(transitionTimerRef.current);
      if (interactionResumeTimerRef.current !== null) {
        window.clearTimeout(interactionResumeTimerRef.current);
      }
    };
  }, []);

  // Eagerly decode and pin ALL featured thumbnails in memory on mount
  useEffect(() => {
    if (featuredCourses.length === 0) return;
    preloadCourseThumbnails(
      featuredCourses.map((c) => c.thumbnail),
      960,
      true
    );
    resolvedThumbUrls.forEach((url) => {
      if (url) eagerWarmThumbnail(url);
    });
  }, [courseIdsKey, featuredCourses, resolvedThumbUrls]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    let mq: MediaQueryList;
    try {
      mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    } catch {
      return;
    }
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    if (typeof mq.addListener === 'function') {
      mq.addListener(onChange);
      return () => mq.removeListener(onChange);
    }
    return undefined;
  }, []);

  useEffect(() => {
    const syncVisibility = () => setIsPageHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('pageshow', syncVisibility);
    window.addEventListener('focus', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('pageshow', syncVisibility);
      window.removeEventListener('focus', syncVisibility);
    };
  }, []);

  useEffect(() => {
    const node = sectionRef.current;
    if (!node) return;

    const syncRect = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setIsInView(false);
        return;
      }
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      setIsInView(rect.bottom >= -80 && rect.top <= vh + 80);
    };

    syncRect();

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) setIsInView(entry.isIntersecting);
        },
        { rootMargin: '80px 0px', threshold: 0.01 }
      );
      observer.observe(node);
    } else {
      setIsInView(true);
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(syncRect);
      resizeObserver.observe(node);
    }

    return () => {
      observer?.disconnect();
      resizeObserver?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (prevCourseIdsKeyRef.current === courseIdsKey) return;
    prevCourseIdsKeyRef.current = courseIdsKey;
    setTransition(null);
    setIsDragging(false);

    if (total === 0) {
      setStep(0);
      return;
    }
    const prevId = activeCourseIdRef.current;
    const foundIdx = prevId ? featuredCourses.findIndex((c) => c.id === prevId) : -1;
    setStep(foundIdx >= 0 ? foundIdx : 0);
  }, [courseIdsKey, total, featuredCourses]);

  const pauseAutoplayTemporarily = useCallback((durationMs = 2000) => {
    setIsInteracting(true);
    if (interactionResumeTimerRef.current !== null) {
      window.clearTimeout(interactionResumeTimerRef.current);
    }
    interactionResumeTimerRef.current = window.setTimeout(() => {
      interactionResumeTimerRef.current = null;
      setIsInteracting(false);
    }, durationMs);
  }, []);

  const moveBy = useCallback(
    (delta: number) => {
      if (total <= 1 || delta === 0) return;
      const dir: 'next' | 'prev' = delta >= 0 ? 'next' : 'prev';
      const oldCenterIdx = getPositiveMod(stepRef.current, total);
      const exitingOuterIndex =
        total >= 3
          ? dir === 'next'
            ? getPositiveMod(oldCenterIdx - 1, total)
            : getPositiveMod(oldCenterIdx + 1, total)
          : null;

      if (!prefersReducedMotion) {
        seqRef.current += 1;
        const seq = seqRef.current;
        setTransition({
          seq,
          direction: dir,
          exitingOuterIndex,
        });
        if (transitionTimerRef.current !== null) window.clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = window.setTimeout(() => {
          transitionTimerRef.current = null;
          setTransition((curr) => (curr && curr.seq === seq ? null : curr));
        }, FAN_TRANSITION_MS + 30);
      }

      setLastDir(dir);
      setStep((prev) => prev + delta);
      setInfoSeq((s) => s + 1);
    },
    [total, prefersReducedMotion]
  );

  const goNext = useCallback(() => moveBy(1), [moveBy]);
  const goPrev = useCallback(() => moveBy(-1), [moveBy]);

  const activeIndex = total > 0 ? getPositiveMod(step, total) : 0;

  const isPaused =
    isHovered ||
    isFocused ||
    isDragging ||
    isInteracting ||
    !isInView ||
    isPageHidden ||
    prefersReducedMotion;

  useEffect(() => {
    if (!autoPlay || total <= 1 || isPaused) return;
    const timer = window.setTimeout(() => {
      goNext();
    }, Math.max(2800, autoPlayInterval));
    return () => window.clearTimeout(timer);
  }, [autoPlay, autoPlayInterval, total, isPaused, step, goNext]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (total <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    pointerStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lockedAxis: null,
      didDrag: false,
      lastX: 0,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = pointerStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;

    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;

    if (state.lockedAxis === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      state.lockedAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      if (state.lockedAxis === 'x') {
        pauseAutoplayTemporarily(2500);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic capture errors
        }
        setIsDragging(true);
      }
    }

    if (state.lockedAxis !== 'x') return;

    if (Math.abs(dx) > 10) state.didDrag = true;
    state.lastX = Math.max(-MAX_DRAG_PX, Math.min(MAX_DRAG_PX, dx));

    if (!dragRafRef.current) {
      dragRafRef.current = window.requestAnimationFrame(() => {
        dragRafRef.current = 0;
        const el = dragFaceRef.current;
        const current = pointerStateRef.current;
        if (!el || !current || current.lockedAxis !== 'x') return;
        const progress = current.lastX / MAX_DRAG_PX;
        const rot = progress * 4.5;
        const tx = current.lastX * 0.42;
        const ty = -Math.abs(progress) * 4;
        el.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) rotate(${rot.toFixed(2)}deg)`;
      });
    }
  };

  const finishPointerDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const state = pointerStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;

    if (dragRafRef.current) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = 0;
    }

    const wasHorizontal = state.lockedAxis === 'x';
    if (wasHorizontal) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    }

    const { didDrag, lastX } = state;
    pointerStateRef.current = null;
    if (wasHorizontal) setIsDragging(false);
    if (dragFaceRef.current) {
      dragFaceRef.current.style.transform = '';
    }
    if (!wasHorizontal) return;

    pauseAutoplayTemporarily(1800);

    if (didDrag) {
      suppressClickUntilRef.current = Date.now() + 260;
      if (!cancelled && Math.abs(lastX) >= SWIPE_THRESHOLD_PX) {
        if (lastX < 0) goNext();
        else goPrev();
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (total <= 1) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      pauseAutoplayTemporarily(1800);
      goNext();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      pauseAutoplayTemporarily(1800);
      goPrev();
    }
  };

  if (total === 0) {
    return null;
  }

  const centerIndex = activeIndex;
  const rightIndex = total >= 2 ? getPositiveMod(activeIndex + 1, total) : null;
  const leftIndex = total >= 3 ? getPositiveMod(activeIndex - 1, total) : null;

  const activeCourse = featuredCourses[centerIndex] || featuredCourses[0];
  activeCourseIdRef.current = activeCourse.id;

  const getCourseMeta = (course: Course, index: number) => {
    const label =
      language === 'bn' ? course.titleBn || course.title : course.title || course.titleBn;
    const resolved = resolveCourseCategoryDisplay(course, categories, language);
    const category = (
      (resolved.isUncategorized ? '' : resolved.combined) ||
      course.courseType ||
      (language === 'bn' ? 'কোর্স' : 'Course')
    ).trim();
    return {
      label,
      category,
      thumbUrl: resolvedThumbUrls[index] || getDirectImageUrl(course.thumbnail, '', 960),
      thumbKey: `${course.id}:${course.thumbnail || ''}`,
      isEnrolled: hasActiveCourseAccess(course.id),
      isExpired: isCourseAccessExpired(course.id),
      isLocked: course.status === 'locked' && !hasActiveCourseAccess(course.id),
    };
  };

  const activeMeta = getCourseMeta(activeCourse, centerIndex);
  const sectionTitle = title || t('featuredCourses');

  const renderCardMedia = (course: Course, index: number, priority: boolean) => {
    const meta = getCourseMeta(course, index);
    const showFallback = !meta.thumbUrl || Boolean(failedThumbnails[meta.thumbKey]);
    const isThumbReady = Boolean(
      meta.thumbUrl &&
        (loadedThumbnailUrlCache.has(meta.thumbUrl) ||
          persistentPreloadedImages.get(meta.thumbUrl)?.complete ||
          loadedThumbnails[meta.thumbKey])
    );

    if (showFallback) {
      return (
        <div className="w-full h-full bg-gradient-to-br from-blue-900 via-indigo-950 to-slate-950 flex flex-col items-center justify-center p-6 text-center">
          <BookOpen className="w-10 h-10 text-sky-300/85 mb-2" strokeWidth={1.5} />
          <span className="text-xs font-medium text-sky-200/75 mb-1">{meta.category}</span>
          <span className="text-base sm:text-lg font-semibold text-white max-w-[30ch] leading-snug">
            {meta.label}
          </span>
        </div>
      );
    }

    return (
      <>
        {!isThumbReady && <div aria-hidden="true" className="absolute inset-0 bg-slate-900" />}
        <img
          ref={(el) => {
            if (el && el.complete && el.naturalWidth > 0 && !isThumbReady) {
              loadedThumbnailUrlCache.add(meta.thumbUrl);
              setLoadedThumbnails((prev) =>
                prev[meta.thumbKey] ? prev : { ...prev, [meta.thumbKey]: true }
              );
            }
          }}
          src={meta.thumbUrl}
          alt={meta.label}
          width={960}
          height={540}
          loading="eager"
          fetchPriority={priority ? 'high' : 'auto'}
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onLoad={() => {
            loadedThumbnailUrlCache.add(meta.thumbUrl);
            setLoadedThumbnails((prev) =>
              prev[meta.thumbKey] ? prev : { ...prev, [meta.thumbKey]: true }
            );
          }}
          onError={() =>
            setFailedThumbnails((prev) =>
              prev[meta.thumbKey] ? prev : { ...prev, [meta.thumbKey]: true }
            )
          }
          className="w-full h-full object-cover"
        />
      </>
    );
  };

  // Strict monotonic z-index rules so no rotating card ever passes over or clips behind the wrong layer:
  // Center (Incoming Front) = z-30 | Departing Front wing = z-20 | Entering/Exiting back wing = z-10
  const isTransitioning = Boolean(transition && !prefersReducedMotion);
  const transDir = transition?.direction;

  const centerAnimClass = isTransitioning
    ? transDir === 'next'
      ? 'hero-fan-center-from-next'
      : 'hero-fan-center-from-prev'
    : 'hero-fan-center';

  const leftZClass = isTransitioning && transDir === 'next' ? 'z-20' : 'z-[15]';
  const leftAnimClass = isTransitioning
    ? transDir === 'next'
      ? 'hero-fan-left-from-next'
      : 'hero-fan-enter-left'
    : 'hero-fan-left';

  const rightZClass = isTransitioning && transDir === 'prev' ? 'z-20' : 'z-[15]';
  const rightAnimClass = isTransitioning
    ? transDir === 'next'
      ? 'hero-fan-enter-right'
      : 'hero-fan-right-from-prev'
    : 'hero-fan-right';

  const exitingOuterCourse =
    isTransitioning &&
    transition &&
    transition.exitingOuterIndex !== null &&
    featuredCourses[transition.exitingOuterIndex]
      ? featuredCourses[transition.exitingOuterIndex]
      : null;

  return (
    <section
      ref={sectionRef}
      id={id}
      role="region"
      aria-roledescription="carousel"
      aria-label={sectionTitle}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocusCapture={() => setIsFocused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsFocused(false);
        }
      }}
      className={`relative w-full select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/40 rounded-[22px] space-y-3.5 [overflow-x:clip] ${className}`}
    >
      {/* Hidden eager bitmap prefetcher for zero-delay transitions */}
      {total > 1 && (
        <div aria-hidden="true" className="hidden">
          {resolvedThumbUrls.map(
            (url, idx) =>
              url && (
                <img
                  key={`warm-${featuredCourses[idx]?.id || idx}`}
                  src={url}
                  alt=""
                  loading="eager"
                  decoding="async"
                  referrerPolicy="no-referrer"
                />
              )
          )}
        </div>
      )}

      {showHeader && (
        <div className="flex items-end justify-between px-0.5">
          <div className="space-y-1.5">
            <h2 className="nx-h2 section-heading">{sectionTitle}</h2>
            <span className="featured-stack-title-line" />
          </div>
          {total > 1 && (
            <span className="font-mono tabular-nums text-xs font-medium text-[var(--text-secondary)]">
              {String(activeIndex + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
            </span>
          )}
        </div>
      )}

      {/* Symmetrical 3-Card Fan Stage */}
      <div
        className="featured-stack-stage relative w-full py-2 pb-3.5 touch-pan-y cursor-pointer"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointerDrag(e, false)}
        onPointerCancel={(e) => finishPointerDrag(e, true)}
      >
        {/* Soft Ambient Multi-Color Glow */}
        <div
          aria-hidden="true"
          className={`featured-stack-halo ${total === 1 ? 'featured-stack-halo--single' : ''}`}
        />

        {/* Centered Wide Fan Container (84% width keeps full 16:9 presence + symmetric wings) */}
        <div className="relative w-[84%] sm:w-[82%] mx-auto">
          {/* Exiting Outer Wing (strictly lowest at z-10 during transition) */}
          {isTransitioning && transition && exitingOuterCourse && transition.exitingOuterIndex !== null && (
            <div
              key={`fan-exit-${transition.seq}`}
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 z-10 aspect-[16/9] rounded-[20px] sm:rounded-[22px] overflow-hidden bg-slate-950 border border-slate-200/70 dark:border-white/10 hero-fan-card ${
                transDir === 'next' ? 'hero-fan-exit-left' : 'hero-fan-exit-right'
              }`}
            >
              {renderCardMedia(exitingOuterCourse, transition.exitingOuterIndex, false)}
              <div aria-hidden="true" className="absolute inset-0 bg-slate-950/32" />
            </div>
          )}

          {/* Left Fan Card */}
          {leftIndex !== null && featuredCourses[leftIndex] && (
            <div
              key={`fan-left-${featuredCourses[leftIndex].id}`}
              onClick={(e) => {
                e.stopPropagation();
                pauseAutoplayTemporarily(2000);
                goPrev();
              }}
              className={`featured-stack-card--side-1 absolute inset-0 ${leftZClass} aspect-[16/9] rounded-[20px] sm:rounded-[22px] overflow-hidden bg-slate-950 border border-slate-200/80 dark:border-white/12 hero-fan-card ${leftAnimClass}`}
            >
              {renderCardMedia(featuredCourses[leftIndex], leftIndex, false)}
              <div aria-hidden="true" className="absolute inset-0 bg-slate-950/24 dark:bg-slate-950/34" />
            </div>
          )}

          {/* Right Fan Card */}
          {rightIndex !== null && featuredCourses[rightIndex] && (
            <div
              key={`fan-right-${featuredCourses[rightIndex].id}`}
              onClick={(e) => {
                e.stopPropagation();
                pauseAutoplayTemporarily(2000);
                goNext();
              }}
              className={`featured-stack-card--side-2 absolute inset-0 ${rightZClass} aspect-[16/9] rounded-[20px] sm:rounded-[22px] overflow-hidden bg-slate-950 border border-slate-200/80 dark:border-white/12 hero-fan-card ${rightAnimClass}`}
            >
              {renderCardMedia(featuredCourses[rightIndex], rightIndex, false)}
              <div aria-hidden="true" className="absolute inset-0 bg-slate-950/24 dark:bg-slate-950/34" />
            </div>
          )}

          {/* Center Front Card — ALWAYS highest at z-30 */}
          <div
            ref={dragFaceRef}
            className={`relative z-30 ${isDragging ? '' : 'transition-transform duration-300 ease-out'}`}
          >
            <div
              key={`fan-center-${activeCourse.id}`}
              onClick={() => {
                if (Date.now() < suppressClickUntilRef.current) return;
                handleOpenCourse(activeCourse.id);
              }}
              className={`featured-stack-card--front group relative w-full aspect-[16/9] rounded-[20px] sm:rounded-[22px] overflow-hidden bg-slate-950 border border-slate-200/90 dark:border-white/15 hero-fan-card ${centerAnimClass}`}
            >
              {renderCardMedia(activeCourse, centerIndex, true)}

              {/* Subtle bottom gradient + hairline progress rail */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-[34%] bg-gradient-to-t from-slate-950/65 to-transparent"
              />

              {total > 1 && (
                <div className="absolute inset-x-0 bottom-0 h-[2.5px] bg-white/15 overflow-hidden">
                  <span
                    key={`prog-${activeCourse.id}-${step}`}
                    className="hero-spotlight-thumb-fill block h-full w-full"
                    style={
                      {
                        '--spot-dur': `${autoPlayInterval}ms`,
                        backgroundImage:
                          'linear-gradient(to right, var(--hero-accent-2), var(--hero-accent-3))',
                        animationPlayState: isPaused ? 'paused' : 'running',
                      } as React.CSSProperties
                    }
                  />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Course Caption Row & Minimal Navigation Controls below 3-Fan Stack */}
      <div className="space-y-3 px-0.5">
        <div
          key={`info-${activeCourse.id}-${infoSeq}`}
          className={`flex items-center justify-between gap-3 ${
            infoSeq > 0
              ? lastDir === 'prev'
                ? 'featured-stack-info-prev'
                : 'featured-stack-info-next'
              : ''
          }`}
        >
          <div
            onClick={() => handleOpenCourse(activeCourse.id)}
            className="min-w-0 flex-1 space-y-0.5 cursor-pointer"
          >
            <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-[var(--text-secondary)]">
              <span className="font-mono tabular-nums font-semibold text-[var(--brand-primary)]">
                {String(activeIndex + 1).padStart(2, '0')}/{String(total).padStart(2, '0')}
              </span>
              <span aria-hidden="true" className="opacity-45">·</span>
              <span className="font-medium truncate">{activeMeta.category}</span>
              {activeMeta.isEnrolled && (
                <>
                  <span aria-hidden="true" className="opacity-45">·</span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    {t('statusEnrolled')}
                  </span>
                </>
              )}
              {!activeMeta.isEnrolled && activeMeta.isExpired && (
                <>
                  <span aria-hidden="true" className="opacity-45">·</span>
                  <span className="font-semibold text-rose-600 dark:text-rose-400">
                    {language === 'bn' ? 'মেয়াদোত্তীর্ণ' : 'Expired'}
                  </span>
                </>
              )}
              {activeMeta.isLocked && (
                <>
                  <span aria-hidden="true" className="opacity-45">·</span>
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    {t('statusLocked')}
                  </span>
                </>
              )}
            </div>
            <h3 className="text-[15px] sm:text-[17px] font-bold tracking-tight text-[var(--text-heading)] leading-snug line-clamp-1">
              {activeMeta.label}
            </h3>
          </div>

          <button
            type="button"
            id={`${id}-open`}
            onClick={() => handleOpenCourse(activeCourse.id)}
            aria-label={`${activeMeta.label} — ${language === 'bn' ? 'বিস্তারিত দেখুন' : 'Open course details'}`}
            className="featured-stack-next-btn px-3.5 py-2 rounded-full text-xs font-semibold shrink-0 inline-flex items-center gap-1.5 active:scale-95 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/50"
          >
            <span>{language === 'bn' ? 'দেখুন' : 'Explore'}</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {total > 1 && (
          <div className="flex items-center justify-between pt-0.5">
            <div
              className="flex items-center gap-1.5"
              role="tablist"
              aria-label={language === 'bn' ? 'ফিচার্ড কোর্স নির্বাচন করুন' : 'Select featured course'}
            >
              {featuredCourses.map((course, idx) => {
                const isSelected = idx === activeIndex;
                const label =
                  language === 'bn'
                    ? course.titleBn || course.title
                    : course.title || course.titleBn;
                return (
                  <button
                    key={course.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-label={label}
                    onClick={() => {
                      if (idx === activeIndex) return;
                      pauseAutoplayTemporarily(2200);
                      moveBy(idx - activeIndex);
                    }}
                    className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                      isSelected
                        ? 'w-7 bg-[var(--brand-primary)] featured-stack-dot--active'
                        : 'w-1.5 bg-slate-300 dark:bg-white/20 hover:bg-slate-400 dark:hover:bg-white/40'
                    }`}
                  />
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  pauseAutoplayTemporarily(2200);
                  goPrev();
                }}
                aria-label={language === 'bn' ? 'আগের কোর্স' : 'Previous course'}
                className="featured-stack-nav-btn w-8 h-8 rounded-full flex items-center justify-center active:scale-95 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  pauseAutoplayTemporarily(2200);
                  goNext();
                }}
                aria-label={language === 'bn' ? 'পরবর্তী কোর্স' : 'Next course'}
                className="featured-stack-nav-btn w-8 h-8 rounded-full flex items-center justify-center active:scale-95 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
});
