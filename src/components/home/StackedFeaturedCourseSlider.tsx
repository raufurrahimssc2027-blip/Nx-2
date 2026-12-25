import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Course } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import {
  getDirectImageUrl,
  loadedThumbnailUrlCache,
  preloadCourseThumbnails,
} from '../../lib/mediaUtils';
import { getThumbnailGlowRgb } from '../../lib/thumbnailAuraUtils';
import { resolveCourseCategoryDisplay } from '../../lib/categoryService';
import { ArrowRight, BookOpen } from 'lucide-react';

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

const TRANSITION_MS = 680;
const SWIPE_THRESHOLD_PX = 42;
const MAX_DRAG_PX = 165;

type SlideDirection = 'init' | 'next' | 'prev';

interface RetiringCard {
  vIndex: number;
  exitSide: 'left' | 'right';
  seq: number;
}

function getPositiveMod(value: number, mod: number): number {
  return ((value % mod) + mod) % mod;
}

interface SlotGeometry {
  transform: string;
  opacity: number;
  zIndex: number;
  veilOpacity: number;
  shadowClass: string;
}

/**
 * Exact fan-arc stack geometry matching the reference screen recording:
 * - Slot 0: Prominent sharp foreground card centered flat (0deg)
 * - Slot ±1: Tilted cleanly outward (±7.5deg) and shifted slightly down (+9px) with dim veil
 * - Slot ±2: Deeper background layer tilted further (±13.5deg, +20px) peeking behind ±1
 */
function getSlotGeometry(
  slot: number,
  total: number,
  halfSpan: number
): SlotGeometry {
  const absSlot = Math.abs(slot);
  const sign = slot < 0 ? -1 : 1;

  if (slot === 0) {
    return {
      transform: 'translate3d(0%, 0px, 0px) scale(1) rotate(0deg)',
      opacity: 1,
      zIndex: 40,
      veilOpacity: 0,
      shadowClass: 'featured-stack-card--front',
    };
  }

  if (absSlot > halfSpan) {
    const outX = halfSpan === 1 ? 23 : 29;
    const outY = halfSpan === 1 ? 16 : 26;
    const outRot = halfSpan === 1 ? 12 : 17;
    return {
      transform: `translate3d(${sign * outX}%, ${outY}px, -120px) scale(0.70) rotate(${sign * outRot}deg)`,
      opacity: 0,
      zIndex: 5,
      veilOpacity: 0.78,
      shadowClass: 'featured-stack-card--exiting',
    };
  }

  if (absSlot === 1) {
    const xPct = halfSpan === 1 ? 14 : 14.5;
    const scale = halfSpan === 1 ? 0.89 : 0.88;
    const rotZ = halfSpan === 1 ? 7 : 7.5;
    const veil = total === 2 ? 0.48 : 0.42;
    return {
      transform: `translate3d(${sign * xPct}%, 9px, -40px) scale(${scale}) rotate(${sign * rotZ}deg)`,
      opacity: total === 2 ? 0.94 : 0.97,
      zIndex: 30,
      veilOpacity: veil,
      shadowClass: 'featured-stack-card--side-1',
    };
  }

  // Outer fan layer (when total >= 4)
  return {
    transform: `translate3d(${sign * 23.5}%, 20px, -85px) scale(0.77) rotate(${sign * 13.5}deg)`,
    opacity: total === 4 ? 0.84 : 0.88,
    zIndex: 20,
    veilOpacity: total === 4 ? 0.64 : 0.58,
    shadowClass: 'featured-stack-card--side-2',
  };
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

  // Keep only published/active, non-archived featured courses sorted deterministically by featuredOrder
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
  const halfSpan = total >= 4 ? 2 : total >= 2 ? 1 : 0;
  const courseIdsKey = useMemo(
    () => featuredCourses.map((c) => `${c.id}:${c.thumbnail || ''}`).join('|'),
    [featuredCourses]
  );

  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<SlideDirection>('init');
  const [retiring, setRetiring] = useState<RetiringCard[]>([]);
  const [freshLeftMaxV, setFreshLeftMaxV] = useState<number | null>(null);
  const [freshRightMinV, setFreshRightMinV] = useState<number | null>(null);
  const [infoSeq, setInfoSeq] = useState(0);
  const [isTransitioning, setIsTransitioning] = useState(false);

  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isPageHidden, setIsPageHidden] = useState(false);
  const [isInView, setIsInView] = useState(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const [loadedThumbnails, setLoadedThumbnails] = useState<Record<string, boolean>>({});
  const [failedThumbnails, setFailedThumbnails] = useState<Record<string, boolean>>({});

  const sectionRef = useRef<HTMLElement | null>(null);
  const frontCardRef = useRef<HTMLDivElement | null>(null);
  const dragRafRef = useRef<number>(0);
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

  const stepRef = useRef(step);
  stepRef.current = step;
  const activeCourseIdRef = useRef<string | null>(null);
  const prevCourseIdsKeyRef = useRef(courseIdsKey);
  const seqRef = useRef(0);
  const retireTimersRef = useRef<Map<number, number>>(new Map());
  const transitionTimerRef = useRef<number | null>(null);
  const deckGenerationRef = useRef(0);

  const clearRetireTimers = useCallback(() => {
    retireTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    retireTimersRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      clearRetireTimers();
      if (dragRafRef.current) window.cancelAnimationFrame(dragRafRef.current);
      if (interactionResumeTimerRef.current !== null) {
        window.clearTimeout(interactionResumeTimerRef.current);
      }
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
    };
  }, [clearRetireTimers]);

  // Preload active/adjacent featured thumbnails immediately so transitions stay flicker-free
  useEffect(() => {
    if (featuredCourses.length === 0) return;
    preloadCourseThumbnails(
      featuredCourses.slice(0, 6).map((c) => c.thumbnail),
      960,
      true
    );
  }, [courseIdsKey, featuredCourses]);

  // Respect user's reduced-motion setting (with fallback for pre-Chrome 88 Android WebView)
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

  // Pause autoplay when tab/app moves to background and resume cleanly on foreground/pageshow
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

  // Pause autoplay when carousel is scrolled out of view and re-sync after display:none -> block tab switch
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
          if (entry) {
            setIsInView(entry.isIntersecting);
          }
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

  // Keep active course anchored cleanly if featured courses list updates in Firestore
  useEffect(() => {
    if (prevCourseIdsKeyRef.current === courseIdsKey) return;
    prevCourseIdsKeyRef.current = courseIdsKey;
    clearRetireTimers();
    deckGenerationRef.current += 1;
    setRetiring([]);
    setFreshLeftMaxV(null);
    setFreshRightMinV(null);
    setDirection('init');
    setIsDragging(false);

    if (total === 0) {
      setStep(0);
      return;
    }
    const prevId = activeCourseIdRef.current;
    const foundIdx = prevId ? featuredCourses.findIndex((c) => c.id === prevId) : -1;
    setStep(foundIdx >= 0 ? foundIdx : 0);
  }, [courseIdsKey, total, featuredCourses, clearRetireTimers]);

  const scheduleRetireCleanup = useCallback(
    (vIndex: number) => {
      const existing = retireTimersRef.current.get(vIndex);
      if (existing !== undefined) window.clearTimeout(existing);
      const delay = prefersReducedMotion ? 16 : TRANSITION_MS + 40;
      const timerId = window.setTimeout(() => {
        retireTimersRef.current.delete(vIndex);
        setRetiring((prev) => prev.filter((item) => item.vIndex !== vIndex));
      }, delay);
      retireTimersRef.current.set(vIndex, timerId);
    },
    [prefersReducedMotion]
  );

  const pauseAutoplayTemporarily = useCallback((durationMs = 1500) => {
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

      const prevStep = stepRef.current;
      const nextStep = prevStep + delta;
      const oldStart = prevStep - halfSpan;
      const oldEnd = prevStep + halfSpan;
      const newStart = nextStep - halfSpan;
      const newEnd = nextStep + halfSpan;

      const addedRetiring: RetiringCard[] = [];
      for (let v = oldStart; v <= oldEnd; v += 1) {
        if (v < newStart || v > newEnd) {
          seqRef.current += 1;
          addedRetiring.push({
            vIndex: v,
            exitSide: v < newStart ? 'left' : 'right',
            seq: seqRef.current,
          });
          scheduleRetireCleanup(v);
        }
      }

      if (addedRetiring.length > 0) {
        setRetiring((prev) => {
          const map = new Map<number, RetiringCard>();
          for (const item of prev) {
            if (item.vIndex < newStart || item.vIndex > newEnd) {
              map.set(item.vIndex, item);
            }
          }
          for (const item of addedRetiring) {
            map.set(item.vIndex, item);
          }
          return Array.from(map.values())
            .sort((a, b) => b.seq - a.seq)
            .slice(0, 4);
        });
      }

      if (delta > 0) {
        setDirection('next');
        setFreshLeftMaxV(null);
        setFreshRightMinV(oldEnd + 1);
      } else {
        setDirection('prev');
        setFreshLeftMaxV(oldStart - 1);
        setFreshRightMinV(null);
      }

      setStep(nextStep);
      setInfoSeq((s) => s + 1);
      if (!prefersReducedMotion) {
        setIsTransitioning(true);
        if (transitionTimerRef.current !== null) {
          window.clearTimeout(transitionTimerRef.current);
        }
        transitionTimerRef.current = window.setTimeout(() => {
          transitionTimerRef.current = null;
          setIsTransitioning(false);
        }, TRANSITION_MS + 40);
      }
    },
    [total, halfSpan, scheduleRetireCleanup, prefersReducedMotion]
  );

  const goNext = useCallback(() => moveBy(1), [moveBy]);
  const goPrev = useCallback(() => moveBy(-1), [moveBy]);

  const activeIndex = total > 0 ? getPositiveMod(step, total) : 0;

  // Automatic sliding (pauses during hover, focus, drag, touch interaction, offscreen, hidden page, or reduced motion)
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
    }, Math.max(2400, autoPlayInterval));
    return () => window.clearTimeout(timer);
  }, [autoPlay, autoPlayInterval, total, isPaused, step, goNext]);

  // Zero-rerender pointer drag/swipe on the front card (touch-action: pan-y keeps vertical page scroll smooth)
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
          // Ignore synthetic touch capture errors
        }
        setIsDragging(true);
      }
    }

    if (state.lockedAxis !== 'x') return;

    if (Math.abs(dx) > 10) state.didDrag = true;
    const clamped = Math.max(-MAX_DRAG_PX, Math.min(MAX_DRAG_PX, dx));
    state.lastX = clamped;

    if (!dragRafRef.current) {
      dragRafRef.current = window.requestAnimationFrame(() => {
        dragRafRef.current = 0;
        const cardEl = frontCardRef.current;
        const currentState = pointerStateRef.current;
        if (!cardEl || !currentState || currentState.lockedAxis !== 'x') return;
        const x = currentState.lastX;
        const dropY = Math.min(18, Math.abs(x) * 0.075);
        const scale = Math.max(0.92, 1 - Math.abs(x) * 0.0005);
        const rotZ = Math.max(-9, Math.min(9, x * 0.055));
        cardEl.style.transform = `translate3d(${x}px, ${dropY}px, 12px) scale(${scale}) rotate(${rotZ}deg)`;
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
    if (wasHorizontal) {
      setIsDragging(false);
    }

    if (!wasHorizontal) return;

    const shouldAdvance = didDrag && !cancelled && Math.abs(lastX) >= SWIPE_THRESHOLD_PX;

    if (!shouldAdvance && frontCardRef.current) {
      frontCardRef.current.style.transform = getSlotGeometry(0, total, halfSpan).transform;
    }

    pauseAutoplayTemporarily(1400);

    if (didDrag) {
      suppressClickUntilRef.current = Date.now() + 260;
      if (shouldAdvance) {
        if (lastX < 0) {
          goNext();
        } else {
          goPrev();
        }
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (total <= 1) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      pauseAutoplayTemporarily(1500);
      goNext();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      pauseAutoplayTemporarily(1500);
      goPrev();
    }
  };

  if (total === 0) {
    return null;
  }

  const activeCourse = featuredCourses[activeIndex] || featuredCourses[0];
  activeCourseIdRef.current = activeCourse.id;

  // Assemble symmetrical centered stack + retiring cards
  const deckItems: Array<{ vIndex: number; slot: number; course: Course; isRetiring: boolean }> = [];
  const seenV = new Set<number>();

  for (let s = -halfSpan; s <= halfSpan; s += 1) {
    const vIndex = step + s;
    seenV.add(vIndex);
    deckItems.push({
      vIndex,
      slot: s,
      course: featuredCourses[getPositiveMod(vIndex, total)],
      isRetiring: false,
    });
  }

  for (const item of retiring) {
    if (seenV.has(item.vIndex)) continue;
    seenV.add(item.vIndex);
    deckItems.push({
      vIndex: item.vIndex,
      slot: item.exitSide === 'left' ? -(halfSpan + 1) : halfSpan + 1,
      course: featuredCourses[getPositiveMod(item.vIndex, total)],
      isRetiring: true,
    });
  }

  deckItems.sort((a, b) => {
    const depthDiff = Math.abs(b.slot) - Math.abs(a.slot);
    if (depthDiff !== 0) return depthDiff;
    return a.vIndex - b.vIndex;
  });

  // Active course presentation values
  const courseTitle =
    language === 'bn'
      ? activeCourse.titleBn || activeCourse.title
      : activeCourse.title || activeCourse.titleBn;
  const resolvedActiveCategory = resolveCourseCategoryDisplay(
    activeCourse,
    categories,
    language
  );
  const rawCategory = resolvedActiveCategory.isUncategorized
    ? ''
    : resolvedActiveCategory.combined;
  const typeOrCategory = (
    rawCategory ||
    activeCourse.courseType ||
    (language === 'bn' ? 'কোর্স' : 'COURSE')
  ).trim();

  const isEnrolled = hasActiveCourseAccess(activeCourse.id);
  const isAccessExpired = isCourseAccessExpired(activeCourse.id);
  const isLocked = activeCourse.status === 'locked' && !isEnrolled;

  const activeThumbRgb = getThumbnailGlowRgb(activeCourse.thumbnail, rawCategory);

  const cardWidthClass =
    total === 1
      ? 'w-[92%] sm:w-[82%] max-w-[500px]'
      : halfSpan === 1
        ? 'w-[79%] sm:w-[72%] max-w-[445px]'
        : 'w-[77%] sm:w-[70%] max-w-[435px]';

  const sectionTitle = title || t('featuredCourses');
  const deckGen = deckGenerationRef.current;

  const infoEnterClass =
    direction === 'next'
      ? 'featured-stack-info-next'
      : direction === 'prev'
        ? 'featured-stack-info-prev'
        : '';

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
      className={`relative w-full pt-1 pb-2 select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/40 rounded-3xl ${className}`}
    >
      {showHeader && (
        <div className="flex flex-col items-center text-center mb-3.5 px-1">
          <h2 className="nx-h2 section-heading">
            {sectionTitle}
          </h2>
          <span aria-hidden="true" className="featured-stack-title-line mt-1.5" />
        </div>
      )}

      {/* Layered Fan Thumbnail Stack Stage */}
      <div
        className="relative w-full touch-pan-y pt-1 pb-6 sm:pb-7"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointerDrag(e, false)}
        onPointerCancel={(e) => finishPointerDrag(e, true)}
      >
        {/* Soft external glow aura behind active card */}
        <div
          key={`halo-${activeCourse.id}-${infoSeq}`}
          aria-hidden="true"
          className={`featured-stack-halo ${total === 1 ? 'featured-stack-halo--single' : ''} ${
            !prefersReducedMotion && infoSeq > 0 ? 'featured-stack-halo--bloom' : ''
          }`}
          style={
            activeThumbRgb
              ? ({
                  '--fsh-cyan': activeThumbRgb,
                  '--fsh-blue': activeThumbRgb,
                } as React.CSSProperties)
              : undefined
          }
        />

        {/* Fan stack stage */}
        <div className="relative z-10 w-full featured-stack-stage">
          <div
            className={`${cardWidthClass} mx-auto aspect-[16/10] invisible pointer-events-none`}
            aria-hidden="true"
          />

          {deckItems.map(({ vIndex, slot, course, isRetiring }) => {
            const geom = getSlotGeometry(slot, total, halfSpan);
            const isFront = slot === 0 && !isRetiring;
            const isInteractiveSide = !isRetiring && slot !== 0 && Math.abs(slot) <= halfSpan;
            const itemTitle =
              language === 'bn'
                ? course.titleBn || course.title
                : course.title || course.titleBn;
            const resolvedItemCategory = resolveCourseCategoryDisplay(
              course,
              categories,
              language
            );
            const itemCategory =
              (!resolvedItemCategory.isUncategorized ? resolvedItemCategory.combined : '') ||
              course.courseType ||
              (language === 'bn' ? 'কোর্স' : 'Course');
            const thumbKey = `${course.id}:${course.thumbnail || ''}`;
            const thumbUrl = getDirectImageUrl(course.thumbnail, '', 960);
            const showFallback = !thumbUrl || Boolean(failedThumbnails[thumbKey]);
            const isThumbReady = Boolean(
              thumbUrl && (loadedThumbnailUrlCache.has(thumbUrl) || loadedThumbnails[thumbKey])
            );

            const enterClass =
              !prefersReducedMotion && !isRetiring
                ? freshRightMinV !== null && vIndex >= freshRightMinV && direction === 'next'
                  ? 'featured-stack-enter-right'
                  : freshLeftMaxV !== null && vIndex <= freshLeftMaxV && direction === 'prev'
                    ? 'featured-stack-enter-left'
                    : ''
                : '';

            const handleCardClick = () => {
              if (Date.now() < suppressClickUntilRef.current) return;
              if (isFront) {
                handleOpenCourse(course.id);
              } else if (isInteractiveSide) {
                pauseAutoplayTemporarily(1800);
                moveBy(slot);
              }
            };

            return (
              <div
                key={`${deckGen}-${vIndex}`}
                ref={isFront ? frontCardRef : undefined}
                className={`absolute top-0 left-0 right-0 mx-auto ${cardWidthClass} aspect-[16/10] featured-stack-card ${
                  isTransitioning || isRetiring ? 'featured-stack-card--transitioning' : ''
                } ${isFront && isDragging ? 'featured-stack-card--dragging' : ''} ${
                  isRetiring ? 'pointer-events-none' : 'cursor-pointer'
                }`}
                style={{
                  transform: geom.transform,
                  opacity: geom.opacity,
                  zIndex: geom.zIndex,
                }}
                onClick={handleCardClick}
                role={isRetiring ? undefined : 'button'}
                tabIndex={isFront ? 0 : -1}
                aria-hidden={isRetiring ? true : undefined}
                aria-label={
                  isFront
                    ? `${itemTitle} — ${language === 'bn' ? 'বিস্তারিত দেখুন' : 'View course details'}`
                    : `${itemTitle} — ${language === 'bn' ? 'সামনে আনুন' : 'Bring to front'}`
                }
                onKeyDown={(e) => {
                  if (!isFront) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleOpenCourse(course.id);
                  }
                }}
              >
                <div
                  className={`relative w-full h-full rounded-[18px] sm:rounded-[20px] overflow-hidden bg-[var(--bg-secondary)] dark:bg-[#0B1B33] border ${
                    isFront
                      ? 'border-sky-400/55 dark:border-cyan-300/40'
                      : 'border-white/30 dark:border-white/12'
                  } ${geom.shadowClass} ${enterClass} no-glow`}
                >
                  {showFallback ? (
                    <div className="w-full h-full bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-800 dark:from-[#0B2046] dark:via-[#0F2A5A] dark:to-[#173068] flex flex-col items-center justify-center p-5 text-center">
                      <BookOpen className="w-8 h-8 text-cyan-300/85 mb-2" strokeWidth={1.6} />
                      <span className="text-[11px] font-medium text-sky-200/80 mb-1 line-clamp-1">
                        {itemCategory}
                      </span>
                      <span className="text-sm sm:text-base font-bold text-white line-clamp-2 max-w-[22ch] leading-snug">
                        {itemTitle}
                      </span>
                    </div>
                  ) : (
                    <>
                      {!isThumbReady && (
                        <div
                          aria-hidden="true"
                          className="absolute inset-0 bg-gradient-to-br from-slate-200/80 via-blue-100/70 to-indigo-100/80 dark:from-[#0F2347] dark:via-[#132C58] dark:to-[#0B1B33]"
                        />
                      )}
                      <img
                        ref={(el) => {
                          if (el && el.complete && el.naturalWidth > 0 && !isThumbReady) {
                            loadedThumbnailUrlCache.add(thumbUrl);
                            setLoadedThumbnails((prev) =>
                              prev[thumbKey] ? prev : { ...prev, [thumbKey]: true }
                            );
                          }
                        }}
                        src={thumbUrl}
                        alt={itemTitle}
                        width={960}
                        height={600}
                        loading="eager"
                        fetchPriority={isFront ? 'high' : 'auto'}
                        decoding="async"
                        draggable={false}
                        referrerPolicy="no-referrer"
                        onLoad={() => {
                          loadedThumbnailUrlCache.add(thumbUrl);
                          setLoadedThumbnails((prev) =>
                            prev[thumbKey] ? prev : { ...prev, [thumbKey]: true }
                          );
                        }}
                        onError={() =>
                          setFailedThumbnails((prev) =>
                            prev[thumbKey] ? prev : { ...prev, [thumbKey]: true }
                          )
                        }
                        className={`w-full h-full object-cover transition-opacity duration-200 ${
                          isThumbReady ? 'opacity-100' : 'opacity-0'
                        }`}
                      />
                    </>
                  )}

                  {/* Specular edge rim */}
                  <div
                    aria-hidden="true"
                    className={`absolute inset-0 rounded-[inherit] pointer-events-none ring-1 ring-inset ${
                      isFront
                        ? 'ring-cyan-100/35 dark:ring-cyan-300/20'
                        : 'ring-white/20 dark:ring-white/10'
                    }`}
                  />

                  {/* Depth veil dimming side cards cleanly behind foreground card */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-[#0B1B33] pointer-events-none transition-opacity duration-[620ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
                    style={{ opacity: geom.veilOpacity }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Reference-Matched Active Course Info Bar: Left Category + Title | Right Circular Arrow CTA */}
      <div className="relative z-10 mt-1 px-2 sm:px-3 max-w-[490px] mx-auto flex items-center justify-between gap-3.5">
        <div
          key={`${activeCourse.id}-${infoSeq}`}
          onClick={() => handleOpenCourse(activeCourse.id)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleOpenCourse(activeCourse.id);
            }
          }}
          aria-live="polite"
          className={`min-w-0 flex-1 text-left space-y-0.5 cursor-pointer group outline-none focus-visible:underline ${infoEnterClass}`}
        >
          {/* Eyebrow label matching reference (COMBO / COURSE) */}
          <div className="flex items-center gap-1.5 flex-wrap text-[11px] leading-snug">
            <span className="font-bold uppercase tracking-wider text-[var(--brand-primary)] dark:text-sky-400">
              {typeOrCategory}
            </span>
            {isEnrolled && (
              <>
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                <span className="font-semibold text-[var(--success-text)] dark:text-emerald-400">
                  {t('statusEnrolled')}
                </span>
              </>
            )}
            {!isEnrolled && isAccessExpired && (
              <>
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                <span className="font-semibold text-[var(--error-text)] dark:text-rose-400">
                  {language === 'bn' ? 'মেয়াদোত্তীর্ণ' : 'Expired'}
                </span>
              </>
            )}
            {isLocked && (
              <>
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                <span className="font-semibold text-[var(--warning-text)] dark:text-amber-400">
                  {t('statusLocked')}
                </span>
              </>
            )}
          </div>

          {/* Course Title */}
          <h3 className="nx-card-title line-clamp-2 [@media(hover:hover)]:group-hover:text-[var(--brand-primary)] dark:[@media(hover:hover)]:group-hover:text-sky-400 transition-colors duration-200">
            {courseTitle}
          </h3>
        </div>

        {/* Right Circular Brand Action Button matching the reference video */}
        <button
          type="button"
          id={`${id}-open`}
          onClick={() => handleOpenCourse(activeCourse.id)}
          aria-label={`${courseTitle} — ${language === 'bn' ? 'বিস্তারিত দেখুন' : 'Open course details'}`}
          className="w-11 h-11 rounded-full btn-nexora-primary flex items-center justify-center shrink-0 active:scale-95 transition-all cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-main)]"
        >
          <ArrowRight className="w-4.5 h-4.5" />
        </button>
      </div>
    </section>
  );
});
