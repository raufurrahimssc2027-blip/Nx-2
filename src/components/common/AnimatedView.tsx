import React, { useEffect, useLayoutEffect, useRef } from 'react';
import {
  buildAdaptiveGlowVars,
  hasAdaptiveGlowVars,
  resolveGlowLevel,
  type AdaptiveGlowIntensity,
  type AdaptiveGlowLevel,
  type AdaptiveGlowSize,
  type AdaptiveGlowTone,
} from '../../lib/adaptiveGlow';
import { getSharedScrollMotionObserver } from '../../lib/scrollCardMotion';

interface AnimatedViewProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  yOffset?: number;
  duration?: number;
  staggerIndex?: number;
  threshold?: number;
  once?: boolean;
  /** Optional semantic color-adaptive glow tone matching the wrapped card's own accent/surface. */
  glow?: AdaptiveGlowTone | false;
  /** Optional secondary semantic tone for dual-color gradients or paired accents. */
  glowSecondary?: AdaptiveGlowTone;
  /** Optional explicit CSS color (`#hex`, `rgb()`, `rgba()`, or `"r, g, b"`). */
  glowColor?: string;
  /** Optional explicit secondary CSS color. */
  glowSecondaryColor?: string;
  /** Optional pre-built CSS custom property map (e.g. from `getBannerGlowStyle`). */
  glowStyle?: React.CSSProperties;
  /** Calibrated glow strength alias (`subtle`, `balanced`/`soft`, `featured`/`medium`). */
  glowIntensity?: AdaptiveGlowIntensity;
  /** Explicit numeric glow tier: 1 (subtle), 2 (balanced), or 3 (featured). */
  glowLevel?: AdaptiveGlowLevel;
  /** Persistent subtle ambient emphasis for selected containers. */
  glowSelected?: boolean;
  /** Radial halo spread distance. */
  glowSize?: AdaptiveGlowSize;
}

/**
 * Retained for API compatibility; shared IntersectionObserver tracks visibility with zero scroll listeners.
 */
export function resetScrollVelocityTracker() {
  // No-op: singleton IntersectionObserver handles enter/exit natively without scroll polling.
}

/**
 * Lightweight, GPU-only scroll fade-in/fade-out card wrapper with optional color-adaptive radial glow halos:
 * - Renders at full opacity immediately for instant first paint / fast loading
 * - Uses one shared IntersectionObserver (zero scroll listeners, zero React re-renders, zero layout shift)
 * - Fades opacity smoothly in/out on scroll while preserving card colors, glows, and fixed modal positioning
 */
export const AnimatedView: React.FC<AnimatedViewProps> = React.memo(({
  children,
  className = '',
  staggerIndex,
  glow,
  glowSecondary,
  glowColor,
  glowSecondaryColor,
  glowStyle,
  glowIntensity = 'soft',
  glowLevel,
  glowSelected,
  glowSize = 'md',
}) => {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const lastGlowVarsRef = useRef<{ rgb: string; rgb2: string; scale: string }>({
    rgb: '',
    rgb2: '',
    scale: '',
  });

  const hasCustomGlow = Boolean(glowColor || glowSecondaryColor || hasAdaptiveGlowVars(glowStyle));
  const isGlowEnabled = glow !== false && Boolean(glow || hasCustomGlow);
  const glowStyleRecord = glowStyle as Record<string, string | undefined> | undefined;
  const stylePrimaryRgb = glowStyleRecord?.['--glow-rgb'];
  const styleSecondaryRgb = glowStyleRecord?.['--glow-rgb-2'];
  const styleScale = glowStyleRecord?.['--glow-scale'];

  useLayoutEffect(() => {
    const inner = innerRef.current;
    if (!inner) return;

    const prev = lastGlowVarsRef.current;
    if (!isGlowEnabled) {
      if (prev.rgb !== '') {
        inner.style.removeProperty('--glow-rgb');
        prev.rgb = '';
      }
      if (prev.rgb2 !== '') {
        inner.style.removeProperty('--glow-rgb-2');
        prev.rgb2 = '';
      }
      if (prev.scale !== '') {
        inner.style.removeProperty('--glow-scale');
        prev.scale = '';
      }
      return;
    }

    const parsed = buildAdaptiveGlowVars({
      primary: glowColor ?? stylePrimaryRgb,
      secondary: glowSecondaryColor ?? styleSecondaryRgb,
    });

    const nextRgb = parsed['--glow-rgb'] || '';
    const nextRgb2 = parsed['--glow-rgb-2'] || '';
    const nextScale = styleScale || '';

    if (prev.rgb !== nextRgb) {
      if (nextRgb) inner.style.setProperty('--glow-rgb', nextRgb);
      else inner.style.removeProperty('--glow-rgb');
      prev.rgb = nextRgb;
    }

    if (prev.rgb2 !== nextRgb2) {
      if (nextRgb2) inner.style.setProperty('--glow-rgb-2', nextRgb2);
      else inner.style.removeProperty('--glow-rgb-2');
      prev.rgb2 = nextRgb2;
    }

    if (prev.scale !== nextScale) {
      if (nextScale) inner.style.setProperty('--glow-scale', nextScale);
      else inner.style.removeProperty('--glow-scale');
      prev.scale = nextScale;
    }
  }, [isGlowEnabled, glowColor, glowSecondaryColor, stylePrimaryRgb, styleSecondaryRgb, styleScale]);

  useEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;

    const observer = getSharedScrollMotionObserver();
    if (!observer) {
      outer.dataset.sv = 'in';
      return;
    }

    observer.observe(outer);
    return () => {
      observer.unobserve(outer);
    };
  }, []);

  const innerHeightClass = className.includes('h-full') ? 'h-full' : '';
  const innerMinWidthClass = className.includes('min-w-0') ? 'min-w-0' : '';
  const resolvedGlowLevel = isGlowEnabled ? resolveGlowLevel(glowLevel ?? glowIntensity) : undefined;
  const glowClasses = isGlowEnabled
    ? `adaptive-glow adaptive-glow--${glowIntensity} adaptive-glow--${glowSize}${hasCustomGlow ? ' adaptive-glow--custom' : ''}`
    : '';
  const innerClassName = `${innerHeightClass} ${innerMinWidthClass} ${glowClasses}`.trim();

  const staggerBucket = staggerIndex !== undefined ? String(Math.abs(staggerIndex) % 3) : undefined;

  return (
    <div
      ref={outerRef}
      data-animated-view="true"
      data-stagger={staggerBucket}
      className={className}
    >
      <div
        ref={innerRef}
        data-animated-inner="true"
        data-glow={isGlowEnabled && glow ? glow : undefined}
        data-glow-2={isGlowEnabled && glowSecondary ? glowSecondary : undefined}
        data-glow-level={resolvedGlowLevel}
        data-glow-selected={isGlowEnabled && glowSelected ? 'true' : undefined}
        className={innerClassName || undefined}
      >
        {children}
      </div>
    </div>
  );
});

export const AnimatedTap: React.FC<{
  children: React.ReactNode;
  className?: string;
  onClick?: (e: React.MouseEvent) => void;
  id?: string;
}> = React.memo(({ children, className = '', onClick, id }) => {
  return (
    <div
      id={id}
      onClick={onClick}
      className={`cursor-pointer active:scale-[0.98] transition-transform duration-150 ease-out ${className}`}
    >
      {children}
    </div>
  );
});

export const AnimatedExpandCollapse: React.FC<{
  isOpen: boolean;
  children: React.ReactNode;
  className?: string;
}> = ({ isOpen, children, className = '' }) => {
  if (!isOpen) return null;
  return (
    <div className={`overflow-hidden ${className}`}>
      {children}
    </div>
  );
};
