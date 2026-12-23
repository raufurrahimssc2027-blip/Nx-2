import React from 'react';
import {
  buildAdaptiveGlowStyle,
  type AdaptiveGlowTone,
} from '../../lib/adaptiveGlow';

export interface GlobalAmbientBackgroundProps {
  /**
   * Optional atmospheric neon glow intensity:
   * - "app" (default): Full smooth neon-light ambient canvas shared across every section.
   * - "subtle": Quieter ambient glow for focused utility or recovery screens.
   */
  variant?: 'app' | 'subtle';
  className?: string;
}

/**
 * Shared global atmospheric neon-light canvas across the Nexora application.
 *
 * Uses pure CSS pre-feathered radial gradients (zero `filter: blur()`) with
 * ultra-slow GPU-composited drift so every route and section enjoys a soft,
 * cohesive electric cyan-blue and violet neon light backdrop while letting
 * colored cards preserve their own adaptive glow identities.
 *
 * Mount as the first child inside a `relative isolate` shell so `z-index: -1`
 * keeps it pinned behind all interactive content and element-level ambient halos.
 */
export const GlobalAmbientBackground: React.FC<GlobalAmbientBackgroundProps> = React.memo(
  ({ variant = 'app', className = '' }) => {
    const variantClass = variant === 'subtle' ? 'nexora-ambient-stage--subtle' : '';

    return (
      <div
        aria-hidden="true"
        data-ambient-layer="true"
        className={`nexora-ambient-stage ${variantClass} ${className}`.trim()}
      >
        <span aria-hidden="true" className="nexora-neon-orb nexora-neon-orb--cyan" />
        <span aria-hidden="true" className="nexora-neon-orb nexora-neon-orb--teal" />
        <span aria-hidden="true" className="nexora-neon-orb nexora-neon-orb--blue" />
        <span aria-hidden="true" className="nexora-neon-orb nexora-neon-orb--violet" />
      </div>
    );
  }
);

GlobalAmbientBackground.displayName = 'GlobalAmbientBackground';

export interface AmbientSectionGlowProps {
  /** Semantic accent tone matching the section's own dominant color (never forces a global hue). */
  tone?: AdaptiveGlowTone;
  /** Optional explicit CSS color (`#hex`, `rgb()`, `rgba()`, or `"r, g, b"`). */
  color?: string;
  /** Horizontal anchor of the subtle section halo. */
  align?: 'left' | 'center' | 'right';
  className?: string;
}

/**
 * Optional decorative atmospheric accent for hero or section containers (`relative`).
 * Strictly non-interactive (`pointer-events: none`), placed behind section children,
 * and tinted solely by the caller's chosen component tone or color.
 */
export const AmbientSectionGlow: React.FC<AmbientSectionGlowProps> = React.memo(
  ({ tone, color, align = 'center', className = '' }) => {
    if (!tone && !color) return null;
    const style = color ? buildAdaptiveGlowStyle({ primary: color }) : undefined;

    return (
      <span
        aria-hidden="true"
        data-glow={tone}
        style={style}
        className={`nexora-section-glow nexora-section-glow--${align} ${className}`.trim()}
      />
    );
  }
);

AmbientSectionGlow.displayName = 'AmbientSectionGlow';
