import React from 'react';
import {
  buildAdaptiveGlowStyle,
  hasAdaptiveGlowVars,
  resolveGlowLevel,
  type AdaptiveGlowIntensity,
  type AdaptiveGlowLevel,
  type AdaptiveGlowSize,
  type AdaptiveGlowTone,
  type AdaptiveGlowVariant,
} from '../../lib/adaptiveGlow';

export interface AdaptiveGlowProps {
  children: React.ReactNode;
  /** Wrapper element tag (defaults to `div`; use `span` for inline icons/badges). */
  as?: 'div' | 'span' | 'section';
  /** Semantic tone matched to the wrapped element's surface, border, or accent color. */
  tone?: AdaptiveGlowTone;
  /** Optional secondary tone for dual-color gradients or paired accents. */
  secondary?: AdaptiveGlowTone;
  /** Optional explicit CSS color (`#hex`, `rgb()`, `rgba()`, or `"r, g, b"`). */
  color?: string;
  /** Optional explicit secondary CSS color. */
  secondaryColor?: string;
  /** Explicit intensity tier: 1 (subtle), 2 (balanced), or 3 (featured). */
  level?: AdaptiveGlowLevel;
  /** Semantic glow strength alias (maps to levels 1–3). */
  intensity?: AdaptiveGlowIntensity;
  /** Halo spread distance when using `surface` (`radial`) variant. */
  size?: AdaptiveGlowSize;
  /** Element-appropriate lighting primitive (overrides legacy `mode` when provided). */
  variant?: AdaptiveGlowVariant;
  /**
   * Legacy mode prop preserved for compatibility:
   * - `radial` (default): Non-clipped layered radial-gradient halo behind the wrapped element (`z-index: -1`).
   * - `edge`: Multi-octave pure outer Gaussian diffusion for standalone/compact elements.
   */
  mode?: 'radial' | 'edge';
  /** Persistent subtle highlight for selected tabs, rows, or options. */
  selected?: boolean;
  /** Softens and suppresses hover expansion for disabled controls. */
  disabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

const VARIANT_BASE_CLASS: Readonly<Record<AdaptiveGlowVariant, string>> = {
  surface: 'adaptive-glow',
  edge: 'adaptive-glow-edge',
  control: 'glow-control',
  tab: 'glow-tab-inline',
  badge: 'glow-badge',
  bar: 'glow-bar',
  icon: 'glow-icon',
  modal: 'glow-modal',
};

/**
 * Lightweight, memoized wrapper that emits soft, omnidirectional ambient light
 * derived from its child's own theme or accent color. For zero-wrapper usage on
 * native buttons, badges, or progress bars, prefer `getGlowProps` from `adaptiveGlow.ts`.
 */
export const AdaptiveGlow: React.FC<AdaptiveGlowProps> = React.memo(
  ({
    children,
    as: Component = 'div',
    tone,
    secondary,
    color,
    secondaryColor,
    level,
    intensity = 'balanced',
    size = 'md',
    variant,
    mode = 'radial',
    selected,
    disabled,
    className = '',
    style,
  }) => {
    const customVars =
      color || secondaryColor
        ? buildAdaptiveGlowStyle({ primary: color, secondary: secondaryColor })
        : undefined;

    const mergedStyle: React.CSSProperties | undefined =
      customVars || style ? { ...customVars, ...style } : undefined;

    const resolvedVariant: AdaptiveGlowVariant =
      variant ?? (mode === 'edge' ? 'edge' : 'surface');
    const resolvedLevel = resolveGlowLevel(
      level ?? intensity ?? (resolvedVariant === 'badge' || resolvedVariant === 'icon' ? 1 : 2)
    );
    const isCustom = Boolean(color || secondaryColor || hasAdaptiveGlowVars(style));

    const classes = [
      VARIANT_BASE_CLASS[resolvedVariant],
      resolvedVariant === 'surface' ? `adaptive-glow--${size}` : '',
      isCustom ? 'adaptive-glow--custom' : '',
      disabled ? 'glow-disabled' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <Component
        data-glow={tone}
        data-glow-2={secondary}
        data-glow-level={resolvedLevel}
        data-glow-selected={selected ? 'true' : undefined}
        className={classes}
        style={mergedStyle}
      >
        {children}
      </Component>
    );
  }
);

AdaptiveGlow.displayName = 'AdaptiveGlow';
