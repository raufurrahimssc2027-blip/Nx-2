import type React from 'react';
import {
  FALLBACK_BANNER_SPEC,
  getOrGenerateLearnBanner,
  type LearnBannerInput,
} from './learnBannerGenerator';

/**
 * Semantic color-adaptive ambient glow tones derived from existing
 * component surface, border, gradient, and accent tokens.
 */
export type AdaptiveGlowTone =
  | 'neutral'
  | 'brand'
  | 'blue'
  | 'sky'
  | 'cyan'
  | 'indigo'
  | 'violet'
  | 'purple'
  | 'emerald'
  | 'green'
  | 'teal'
  | 'lime'
  | 'yellow'
  | 'gold'
  | 'amber'
  | 'orange'
  | 'red'
  | 'rose'
  | 'pink';

/**
 * Three calibrated ambient glow intensity tiers (with legacy aliases kept compatible):
 * - Level 1 (`subtle`): icons, icon containers, small badges, secondary/nav items
 * - Level 2 (`balanced` / `soft`): course cards, buttons, interactive containers, active tabs, progress bars, modals
 * - Level 3 (`featured` / `medium`): featured banners, hero highlights, primary CTAs, live cards, FABs
 */
export type AdaptiveGlowLevel = 1 | 2 | 3;

export type AdaptiveGlowIntensity = 'subtle' | 'soft' | 'balanced' | 'medium' | 'featured';

export type AdaptiveGlowSize = 'sm' | 'md' | 'lg';

export type AdaptiveGlowVariant =
  | 'surface'
  | 'edge'
  | 'control'
  | 'tab'
  | 'badge'
  | 'bar'
  | 'icon'
  | 'modal';

/**
 * Calibrated, realistic RGB triplets (comma-separated for broad Android WebView
 * `rgba(var(--glow-rgb), ...)` compatibility). Opacity is controlled strictly by
 * light/dark theme CSS tokens so glows remain soft, diffused, and never harsh neon.
 */
export const GLOW_RGB_MAP: Readonly<Record<AdaptiveGlowTone, string>> = {
  neutral: '148, 163, 184',
  brand: '59, 130, 246',
  blue: '59, 130, 246',
  sky: '56, 189, 248',
  cyan: '34, 211, 238',
  indigo: '99, 102, 241',
  violet: '139, 92, 246',
  purple: '168, 85, 247',
  emerald: '16, 185, 129',
  green: '34, 197, 94',
  teal: '20, 184, 166',
  lime: '132, 204, 22',
  yellow: '234, 179, 8',
  gold: '234, 179, 8',
  amber: '245, 158, 11',
  orange: '249, 115, 22',
  red: '239, 68, 68',
  rose: '244, 63, 94',
  pink: '236, 72, 153',
};

const RGB_TRIPLET_RE = /^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$/;
const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_FUNC_RE = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+[\d.]+%?)?\s*\)$/i;

function clampChannel(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(255, Math.round(value)));
}

/**
 * Normalizes semantic intensity names or numeric levels into Level 1, 2, or 3.
 */
export function resolveGlowLevel(
  intensityOrLevel?: AdaptiveGlowIntensity | AdaptiveGlowLevel
): AdaptiveGlowLevel {
  if (intensityOrLevel === 1 || intensityOrLevel === 'subtle') return 1;
  if (intensityOrLevel === 3 || intensityOrLevel === 'medium' || intensityOrLevel === 'featured') {
    return 3;
  }
  return 2;
}

/**
 * Converts a semantic tone name, `#hex`, `rgb(...)`, `rgba(...)`, or raw
 * `"r, g, b"` string into a normalized comma-separated RGB triplet for CSS vars.
 */
export function parseColorToRgbTriplet(color?: string | null): string | null {
  if (!color || typeof color !== 'string') return null;
  const trimmed = color.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase() as AdaptiveGlowTone;
  if (Object.prototype.hasOwnProperty.call(GLOW_RGB_MAP, lower)) {
    return GLOW_RGB_MAP[lower];
  }

  const tripletMatch = RGB_TRIPLET_RE.exec(trimmed);
  if (tripletMatch) {
    return `${clampChannel(Number(tripletMatch[1]))}, ${clampChannel(Number(tripletMatch[2]))}, ${clampChannel(Number(tripletMatch[3]))}`;
  }

  const hexMatch = HEX_RE.exec(trimmed);
  if (hexMatch) {
    const hex = hexMatch[1];
    if (hex.length === 3) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      return `${r}, ${g}, ${b}`;
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `${r}, ${g}, ${b}`;
  }

  const rgbMatch = RGB_FUNC_RE.exec(trimmed);
  if (rgbMatch) {
    return `${clampChannel(Number(rgbMatch[1]))}, ${clampChannel(Number(rgbMatch[2]))}, ${clampChannel(Number(rgbMatch[3]))}`;
  }

  return null;
}

const CLASS_TONE_MATCHERS: ReadonlyArray<[RegExp, AdaptiveGlowTone]> = [
  [/(?:^|\s)(?:btn-nexora-primary|bg-\[var\(--brand-(?:primary|soft)\)\])(?:\s|$)/, 'brand'],
  [/(?:^|\s)bg-\[var\(--success-(?:base|soft)\)\](?:\s|$)/, 'green'],
  [/(?:^|\s)bg-\[var\(--warning-(?:base|soft)\)\](?:\s|$)/, 'amber'],
  [/(?:^|\s)bg-\[var\(--error-(?:base|soft)\)\](?:\s|$)/, 'red'],
  [/(?:^|\s)(?:bg|from)-(?:emerald)-\d{3}(?:\/\d+)?(?:\s|$)/, 'emerald'],
  [/(?:^|\s)(?:bg|from)-(?:green)-\d{3}(?:\/\d+)?(?:\s|$)/, 'green'],
  [/(?:^|\s)(?:bg|from)-(?:teal)-\d{3}(?:\/\d+)?(?:\s|$)/, 'teal'],
  [/(?:^|\s)(?:bg|from)-(?:lime)-\d{3}(?:\/\d+)?(?:\s|$)/, 'lime'],
  [/(?:^|\s)(?:bg|from)-(?:cyan)-\d{3}(?:\/\d+)?(?:\s|$)/, 'cyan'],
  [/(?:^|\s)(?:bg|from)-(?:sky)-\d{3}(?:\/\d+)?(?:\s|$)/, 'sky'],
  [/(?:^|\s)(?:bg|from)-(?:blue)-\d{3}(?:\/\d+)?(?:\s|$)/, 'blue'],
  [/(?:^|\s)(?:bg|from)-(?:indigo)-\d{3}(?:\/\d+)?(?:\s|$)/, 'indigo'],
  [/(?:^|\s)(?:bg|from)-(?:violet)-\d{3}(?:\/\d+)?(?:\s|$)/, 'violet'],
  [/(?:^|\s)(?:bg|from)-(?:purple)-\d{3}(?:\/\d+)?(?:\s|$)/, 'purple'],
  [/(?:^|\s)(?:bg|from)-(?:amber)-\d{3}(?:\/\d+)?(?:\s|$)/, 'amber'],
  [/(?:^|\s)(?:bg|from)-(?:yellow)-\d{3}(?:\/\d+)?(?:\s|$)/, 'yellow'],
  [/(?:^|\s)(?:bg|from)-(?:orange)-\d{3}(?:\/\d+)?(?:\s|$)/, 'orange'],
  [/(?:^|\s)(?:bg|from)-(?:rose)-\d{3}(?:\/\d+)?(?:\s|$)/, 'rose'],
  [/(?:^|\s)(?:bg|from)-(?:red)-\d{3}(?:\/\d+)?(?:\s|$)/, 'red'],
  [/(?:^|\s)(?:bg|from)-(?:pink)-\d{3}(?:\/\d+)?(?:\s|$)/, 'pink'],
];

/**
 * Infers a matching semantic glow tone from unprefixed Tailwind/token background
 * classes (ignores `hover:` / `focus:` tokens so neutral elements stay neutral at rest).
 */
export function inferGlowToneFromClasses(className?: string | null): AdaptiveGlowTone | undefined {
  if (!className) return undefined;
  for (let i = 0; i < CLASS_TONE_MATCHERS.length; i++) {
    const [pattern, tone] = CLASS_TONE_MATCHERS[i];
    if (pattern.test(className)) {
      return tone;
    }
  }
  return undefined;
}

export interface AdaptiveGlowStyleOptions {
  primary?: string | null;
  secondary?: string | null;
  scale?: number;
}

export interface AdaptiveGlowVars {
  '--glow-rgb'?: string;
  '--glow-rgb-2'?: string;
  '--glow-scale'?: string;
}

/**
 * Builds CSS custom property bindings (`--glow-rgb`, `--glow-rgb-2`, optional `--glow-scale`)
 * so any component can emit an ambient glow derived directly from its actual theme color.
 * Always resets `--glow-rgb-2` to `primary` when no secondary color is supplied so nested
 * elements never accidentally inherit a parent element's secondary hue.
 */
export function buildAdaptiveGlowVars({
  primary,
  secondary,
  scale,
}: AdaptiveGlowStyleOptions): AdaptiveGlowVars {
  const vars: AdaptiveGlowVars = {};
  const primaryRgb = parseColorToRgbTriplet(primary);
  const secondaryRgb = parseColorToRgbTriplet(secondary);

  if (primaryRgb) {
    vars['--glow-rgb'] = primaryRgb;
    vars['--glow-rgb-2'] = secondaryRgb ?? primaryRgb;
  } else if (secondaryRgb) {
    vars['--glow-rgb-2'] = secondaryRgb;
  }

  if (typeof scale === 'number' && Number.isFinite(scale) && scale > 0) {
    vars['--glow-scale'] = String(scale);
  }

  return vars;
}

export function buildAdaptiveGlowStyle(options: AdaptiveGlowStyleOptions): React.CSSProperties {
  return buildAdaptiveGlowVars(options) as React.CSSProperties;
}

export interface GetGlowPropsOptions {
  tone?: AdaptiveGlowTone | false;
  secondary?: AdaptiveGlowTone;
  color?: string | null;
  secondaryColor?: string | null;
  level?: AdaptiveGlowLevel;
  intensity?: AdaptiveGlowIntensity;
  variant?: AdaptiveGlowVariant;
  size?: AdaptiveGlowSize;
  selected?: boolean;
  disabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

const VARIANT_CLASS_MAP: Readonly<Record<AdaptiveGlowVariant, string>> = {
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
 * Builds ready-to-spread attributes (`data-glow`, `data-glow-level`, `className`, `style`)
 * to attach ambient lighting directly to any native element without adding a wrapper DOM node.
 */
export function getGlowProps({
  tone,
  secondary,
  color,
  secondaryColor,
  level,
  intensity,
  variant = 'edge',
  size = 'md',
  selected,
  disabled,
  className = '',
  style,
}: GetGlowPropsOptions): {
  'data-glow'?: AdaptiveGlowTone;
  'data-glow-2'?: AdaptiveGlowTone;
  'data-glow-level'?: AdaptiveGlowLevel;
  'data-glow-selected'?: 'true';
  className: string;
  style?: React.CSSProperties;
} {
  if (tone === false) {
    return { className: `no-glow ${className}`.trim(), style };
  }

  const customVars =
    color || secondaryColor
      ? buildAdaptiveGlowStyle({ primary: color, secondary: secondaryColor })
      : undefined;
  const isCustom = Boolean(color || secondaryColor || hasAdaptiveGlowVars(style));
  const resolvedLevel = resolveGlowLevel(level ?? intensity ?? (variant === 'badge' || variant === 'icon' ? 1 : 2));

  const classes = [
    VARIANT_CLASS_MAP[variant],
    variant === 'surface' ? `adaptive-glow--${size}` : '',
    isCustom ? 'adaptive-glow--custom' : '',
    disabled ? 'glow-disabled' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    'data-glow': tone || undefined,
    'data-glow-2': secondary || undefined,
    'data-glow-level': resolvedLevel,
    'data-glow-selected': selected ? 'true' : undefined,
    className: classes,
    style: customVars || style ? { ...customVars, ...style } : undefined,
  };
}

/**
 * Reuses the cached deterministic `LearnGraphicBanner` palette for a subject,
 * chapter, or lecture so each card illuminates its surroundings in the exact
 * primary and secondary colors of its rendered graphic banner.
 */
export function getBannerGlowColors(input: LearnBannerInput): {
  primary: string;
  secondary: string;
} {
  let palette = FALLBACK_BANNER_SPEC.palette;
  try {
    const spec = getOrGenerateLearnBanner(input);
    if (spec?.palette) {
      palette = spec.palette;
    }
  } catch {
    palette = FALLBACK_BANNER_SPEC.palette;
  }

  const primary =
    parseColorToRgbTriplet(palette.accentColor) ??
    parseColorToRgbTriplet(palette.glowPrimary) ??
    parseColorToRgbTriplet(palette.stopEnd) ??
    GLOW_RGB_MAP.blue;

  const secondary =
    parseColorToRgbTriplet(palette.stopEnd) ??
    parseColorToRgbTriplet(palette.glowSecondary) ??
    parseColorToRgbTriplet(palette.accentColor) ??
    primary;

  return { primary, secondary };
}

export function getBannerGlowStyle(
  input: LearnBannerInput,
  scale?: number
): React.CSSProperties {
  const { primary, secondary } = getBannerGlowColors(input);
  return buildAdaptiveGlowStyle({ primary, secondary, scale });
}

export function hasAdaptiveGlowVars(style?: React.CSSProperties): boolean {
  if (!style) return false;
  const record = style as Record<string, unknown>;
  return Boolean(record['--glow-rgb'] || record['--glow-rgb-2']);
}
