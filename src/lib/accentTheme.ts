export type AccentPresetId =
  | 'default'
  | 'ocean-blue'
  | 'royal-violet'
  | 'electric-cyan'
  | 'emerald-green'
  | 'amber-gold'
  | 'ruby-red'
  | 'rose-pink'
  | 'silver-slate'
  | 'custom';

export interface AccentPresetDefinition {
  id: Exclude<AccentPresetId, 'custom'>;
  nameEn: string;
  nameBn: string;
  hex: string;
  darkSwatchHex?: string;
  descriptionEn: string;
  descriptionBn: string;
}

export const ACCENT_PRESET_STORAGE_KEY = 'nexora_accent_preset';
export const ACCENT_CUSTOM_HEX_STORAGE_KEY = 'nexora_accent_custom_hex';
export const ACCENT_TOKENS_CACHE_STORAGE_KEY = 'nexora_accent_tokens_cache';
export const DEFAULT_CUSTOM_ACCENT_HEX = '#2563EB';

export const ACCENT_PRESETS: readonly AccentPresetDefinition[] = [
  {
    id: 'default',
    nameEn: 'Nexora Default',
    nameBn: 'নেক্সোরা ডিফল্ট',
    hex: '#2563EB',
    darkSwatchHex: '#38BDF8',
    descriptionEn: 'Original dual-tone Nexora signature',
    descriptionBn: 'মূল নেক্সোরা সিগনেচার থিম',
  },
  {
    id: 'ocean-blue',
    nameEn: 'Ocean Blue',
    nameBn: 'ওশান ব্লু',
    hex: '#2563EB',
    descriptionEn: 'Crisp sapphire depth',
    descriptionBn: 'গভীর নীল ও স্যাফায়ার',
  },
  {
    id: 'royal-violet',
    nameEn: 'Royal Violet',
    nameBn: 'রয়্যাল ভায়োলেট',
    hex: '#8B5CF6',
    descriptionEn: 'Luminous amethyst accent',
    descriptionBn: 'উজ্জ্বল ভায়োলেট আভা',
  },
  {
    id: 'electric-cyan',
    nameEn: 'Electric Cyan',
    nameBn: 'ইলেকট্রিক সায়ান',
    hex: '#06B6D4',
    descriptionEn: 'Vibrant glacial cyan',
    descriptionBn: 'আধুনিক সায়ান গ্লো',
  },
  {
    id: 'emerald-green',
    nameEn: 'Emerald Green',
    nameBn: 'এমেরাল্ড গ্রিন',
    hex: '#10B981',
    descriptionEn: 'Fresh academic emerald',
    descriptionBn: 'সতেজ সবুজ এমেরাল্ড',
  },
  {
    id: 'amber-gold',
    nameEn: 'Amber Gold',
    nameBn: 'অ্যাম্বার গোল্ড',
    hex: '#F59E0B',
    descriptionEn: 'Warm golden highlight',
    descriptionBn: 'উষ্ণ সোনালি হাইলাইট',
  },
  {
    id: 'ruby-red',
    nameEn: 'Ruby Red',
    nameBn: 'রুবি রেড',
    hex: '#F43F5E',
    descriptionEn: 'Bold crimson-ruby focus',
    descriptionBn: 'উদ্দীপক রুবি লাল',
  },
  {
    id: 'rose-pink',
    nameEn: 'Rose Pink',
    nameBn: 'রোজ পিংক',
    hex: '#EC4899',
    descriptionEn: 'Expressive magenta-rose',
    descriptionBn: 'আকর্ষণীয় গোলাপি আভা',
  },
  {
    id: 'silver-slate',
    nameEn: 'Silver Slate',
    nameBn: 'সিলভার স্লেট',
    hex: '#64748B',
    descriptionEn: 'Minimal metallic slate',
    descriptionBn: 'মার্জিত সিলভার স্লেট',
  },
] as const;

const PRESET_HEX_MAP: Readonly<Record<Exclude<AccentPresetId, 'default' | 'custom'>, string>> = {
  'ocean-blue': '#2563EB',
  'royal-violet': '#8B5CF6',
  'electric-cyan': '#06B6D4',
  'emerald-green': '#10B981',
  'amber-gold': '#F59E0B',
  'ruby-red': '#F43F5E',
  'rose-pink': '#EC4899',
  'silver-slate': '#64748B',
};

const VALID_PRESET_IDS = new Set<string>([
  'default',
  'ocean-blue',
  'royal-violet',
  'electric-cyan',
  'emerald-green',
  'amber-gold',
  'ruby-red',
  'rose-pink',
  'silver-slate',
  'custom',
]);

export interface RgbTuple {
  r: number;
  g: number;
  b: number;
}

export interface HslTuple {
  h: number;
  s: number;
  l: number;
}

export const DYNAMIC_ACCENT_CSS_VAR_KEYS = [
  '--brand-primary',
  '--brand-secondary',
  '--brand-on-primary',
  '--brand-soft',
  '--brand-soft-hover',
  '--brand-active-nav',
  '--brand-text-emphasis',
  '--btn-primary-bg',
  '--btn-primary-text',
  '--btn-primary-hover',
  '--btn-primary-glow-rgb',
  '--btn-primary-glow-rgb-2',
  '--btn-primary-border',
  '--btn-primary-border-hover',
  '--btn-secondary-border',
  '--btn-secondary-border-hover',
  '--btn-secondary-glow-rgb',
  '--accent-rgb',
  '--accent-bright-rgb',
  '--accent-deep-rgb',
  '--accent-soft-glow-rgb',
  '--accent-soft-border',
  '--accent-soft-text',
  '--accent-nav-pill-bg',
  '--accent-nav-bar-bg',
  '--neon-primary',
  '--neon-secondary',
  '--neon-cyan',
  '--neon-border',
  '--neon-border-hover',
  '--neon-orb-blue',
  '--neon-orb-cyan',
  '--ambient-canvas-top',
  '--ambient-canvas-bottom',
  '--ambient-canvas-mid',
  '--card-edge-a',
  '--card-edge-b',
  '--card-ambient-glow',
  '--shadow-card-hover',
  '--shadow-dock',
  '--border-color',
  '--border-subtle',
  '--border-glass',
  '--border-glass-strong',
  '--border-glass-dock',
  '--border-header-glass',
  '--glass-sheen',
  '--hero-accent-1',
  '--hero-accent-2',
  '--hero-accent-3',
  '--hero-accent-4',
  '--hero-accent-glow-1',
  '--hero-accent-glow-2',
  '--hero-underline-glow',
  '--hero-aura-1',
  '--hero-aura-2',
  '--hero-aura-3',
] as const;

export function normalizeHexColor(input?: string | null): string | null {
  if (!input || typeof input !== 'string') return null;
  let cleaned = input.trim();
  if (!cleaned) return null;
  if (!cleaned.startsWith('#')) {
    cleaned = `#${cleaned}`;
  }
  const shortMatch = /^#([0-9a-fA-F]{3})$/.exec(cleaned);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^#([0-9a-fA-F]{6})$/.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  return null;
}

export function isValidHexColor(input?: string | null): boolean {
  return normalizeHexColor(input) !== null;
}

export function hexToRgb(hex: string): RgbTuple {
  const normalized = normalizeHexColor(hex) ?? DEFAULT_CUSTOM_ACCENT_HEX;
  const raw = normalized.slice(1);
  return {
    r: parseInt(raw.slice(0, 2), 16),
    g: parseInt(raw.slice(2, 4), 16),
    b: parseInt(raw.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }: RgbTuple): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function rgbToTriplet({ r, g, b }: RgbTuple): string {
  return `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`;
}

export function hexToHsl(hex: string): HslTuple {
  const { r, g, b } = hexToRgb(hex);
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (delta !== 0) {
    s = delta / (1 - Math.abs(2 * l - 1));
    switch (max) {
      case rn:
        h = ((gn - bn) / delta) % 6;
        break;
      case gn:
        h = (bn - rn) / delta + 2;
        break;
      default:
        h = (rn - gn) / delta + 4;
        break;
    }
    h *= 60;
    if (h < 0) h += 360;
  }

  return {
    h: Math.round(h),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360;
  const sn = Math.max(0, Math.min(100, s)) / 100;
  const ln = Math.max(0, Math.min(100, l)) / 100;

  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;

  let rp = 0;
  let gp = 0;
  let bp = 0;

  if (hn < 60) {
    rp = c;
    gp = x;
  } else if (hn < 120) {
    rp = x;
    gp = c;
  } else if (hn < 180) {
    gp = c;
    bp = x;
  } else if (hn < 240) {
    gp = x;
    bp = c;
  } else if (hn < 300) {
    rp = x;
    bp = c;
  } else {
    rp = c;
    bp = x;
  }

  return rgbToHex({
    r: (rp + m) * 255,
    g: (gp + m) * 255,
    b: (bp + m) * 255,
  });
}

function getRelativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const linearize = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

export function getContrastRatio(hexA: string, hexB: string): number {
  const lA = getRelativeLuminance(hexA);
  const lB = getRelativeLuminance(hexB);
  const lighter = Math.max(lA, lB);
  const darker = Math.min(lA, lB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function pickReadableTextOnFill(fillHex: string): string {
  const whiteContrast = getContrastRatio(fillHex, '#FFFFFF');
  const darkContrast = getContrastRatio(fillHex, '#09111E');
  if (whiteContrast >= 4.5) return '#FFFFFF';
  return darkContrast > whiteContrast ? '#09111E' : '#FFFFFF';
}

function fitContrastAgainstSurface(
  h: number,
  s: number,
  startL: number,
  surfaceHex: string,
  direction: 'darken' | 'lighten',
  minRatio = 4.6
): string {
  let candidate = hslToHex(h, s, startL);
  if (getContrastRatio(candidate, surfaceHex) >= minRatio) {
    return candidate;
  }
  const step = direction === 'darken' ? -2 : 2;
  let currL = startL;
  for (let i = 0; i < 40; i++) {
    currL = Math.max(8, Math.min(94, currL + step));
    candidate = hslToHex(h, s, currL);
    if (getContrastRatio(candidate, surfaceHex) >= minRatio) {
      return candidate;
    }
    if (currL === 8 || currL === 94) break;
  }
  return candidate;
}

export function clampAccentPreset(value?: string | null): AccentPresetId {
  if (value && VALID_PRESET_IDS.has(value)) {
    return value as AccentPresetId;
  }
  return 'default';
}

export function resolveAccentHex(
  presetId: AccentPresetId,
  customHex?: string | null,
  resolvedTheme: 'light' | 'dark' = 'light'
): string {
  if (presetId === 'default') {
    return resolvedTheme === 'dark' ? '#38BDF8' : '#2563EB';
  }
  if (presetId === 'custom') {
    return normalizeHexColor(customHex) ?? DEFAULT_CUSTOM_ACCENT_HEX;
  }
  return PRESET_HEX_MAP[presetId] ?? DEFAULT_CUSTOM_ACCENT_HEX;
}

/**
 * Generates the exact dynamic CSS variable overrides for Light or Dark mode.
 * Returns an empty object when `presetId === 'default'` so Nexora's exact original
 * stylesheet tokens (`:root` & `.dark`) apply untouched.
 */
export function buildDynamicAccentVariables(
  presetId: AccentPresetId,
  customHex: string | null | undefined,
  resolvedTheme: 'light' | 'dark'
): Record<string, string> {
  if (presetId === 'default') {
    return {};
  }

  const baseHex = resolveAccentHex(presetId, customHex, resolvedTheme);
  const { h, s, l } = hexToHsl(baseHex);
  const isNeutralSlate = s <= 18;
  const accentSat = isNeutralSlate ? s : Math.min(94, Math.max(68, s));
  const satForGlow = isNeutralSlate ? s : Math.max(58, Math.min(96, s));

  // Harmonized companion hue for multi-stop ambient glows, hero gradients, & topbar neon line
  const companionHue = isNeutralSlate ? h : (h + (h >= 300 || h <= 45 ? -18 : 18) + 360) % 360;
  const softHueShift = isNeutralSlate ? h : (h + 32) % 360;

  // Light-mode primary & text emphasis: guaranteed WCAG AA legibility on white/light glass
  const lightBrandHex = fitContrastAgainstSurface(
    h,
    isNeutralSlate ? s : Math.min(92, Math.max(66, s)),
    isNeutralSlate ? Math.min(44, Math.max(32, l)) : Math.min(44, Math.max(34, l - (l > 48 ? 10 : 0))),
    '#FFFFFF',
    'darken',
    4.6
  );
  const lightEmphasisHex = fitContrastAgainstSurface(
    h,
    isNeutralSlate ? s : Math.min(94, Math.max(70, s)),
    Math.max(24, hexToHsl(lightBrandHex).l - 6),
    '#F6F8FC',
    'darken',
    4.6
  );
  const lightSecondaryHex = hslToHex(companionHue, satForGlow, Math.min(54, hexToHsl(lightBrandHex).l + 8));

  // Dark-mode primary & text emphasis: guaranteed WCAG AA legibility on midnight navy glass
  const darkBrandHex = fitContrastAgainstSurface(
    h,
    isNeutralSlate ? Math.max(14, s) : accentSat,
    isNeutralSlate ? 68 : Math.min(73, Math.max(62, l + 12)),
    '#0F172A',
    'lighten',
    4.6
  );
  const darkSecondaryHex = hslToHex(companionHue, satForGlow, Math.min(78, hexToHsl(darkBrandHex).l + 6));
  const darkEmphasisHex = fitContrastAgainstSurface(
    companionHue,
    satForGlow,
    Math.min(78, hexToHsl(darkBrandHex).l + 6),
    '#0F172A',
    'lighten',
    4.6
  );

  // Button fill keeps vivid selected color identity while safeguarding >= 4.5 text contrast
  const btnBgL = isNeutralSlate
    ? resolvedTheme === 'dark'
      ? 48
      : 45
    : Math.min(54, Math.max(36, l));
  let btnBgHex =
    l >= 34 && l <= 56
      ? baseHex
      : hslToHex(h, accentSat, btnBgL);
  if (
    getContrastRatio(btnBgHex, '#FFFFFF') < 4.5 &&
    getContrastRatio(btnBgHex, '#09111E') < 4.5
  ) {
    btnBgHex = fitContrastAgainstSurface(h, accentSat, btnBgL, '#FFFFFF', 'darken', 4.6);
  }
  const btnHoverHex =
    resolvedTheme === 'dark'
      ? hslToHex(h, accentSat, Math.min(62, hexToHsl(btnBgHex).l + 7))
      : hslToHex(h, accentSat, Math.max(26, hexToHsl(btnBgHex).l - 8));
  const btnTextHex = pickReadableTextOnFill(btnBgHex);

  const primaryHex = resolvedTheme === 'dark' ? darkBrandHex : lightBrandHex;
  const secondaryHex = resolvedTheme === 'dark' ? darkSecondaryHex : lightSecondaryHex;
  const onPrimaryHex = pickReadableTextOnFill(primaryHex);

  // Calibrated RGB triplets for glows & translucent layers
  const deepRgb = rgbToTriplet(hexToRgb(hslToHex(h, satForGlow, Math.min(54, Math.max(42, l)))));
  const brightL = isNeutralSlate ? 66 : Math.min(66, Math.max(54, l + 6));
  const brightHex = hslToHex(h, satForGlow, brightL);
  const brightRgb = rgbToTriplet(hexToRgb(brightHex));
  const companionHex = hslToHex(companionHue, satForGlow, isNeutralSlate ? 62 : 60);
  const companionRgb = rgbToTriplet(hexToRgb(companionHex));

  const hero1 = resolvedTheme === 'dark' ? darkBrandHex : lightBrandHex;
  const hero2 = resolvedTheme === 'dark' ? brightHex : hslToHex(h, satForGlow, 48);
  const hero3 = resolvedTheme === 'dark' ? hslToHex(companionHue, satForGlow, 78) : brightHex;
  const hero4 = resolvedTheme === 'dark' ? hslToHex(softHueShift, satForGlow, 66) : lightEmphasisHex;

  if (resolvedTheme === 'dark') {
    return {
      '--brand-primary': primaryHex,
      '--brand-secondary': secondaryHex,
      '--brand-on-primary': onPrimaryHex,
      '--brand-soft': `rgba(${brightRgb}, 0.14)`,
      '--brand-soft-hover': `rgba(${brightRgb}, 0.24)`,
      '--brand-active-nav': `rgba(${brightRgb}, 0.18)`,
      '--brand-text-emphasis': darkEmphasisHex,

      '--btn-primary-bg': btnBgHex,
      '--btn-primary-text': btnTextHex,
      '--btn-primary-hover': btnHoverHex,
      '--btn-primary-glow-rgb': deepRgb,
      '--btn-primary-glow-rgb-2': rgbToTriplet(hexToRgb(btnBgHex)),
      '--btn-primary-border': `rgba(${brightRgb}, 0.36)`,
      '--btn-primary-border-hover': `rgba(${brightRgb}, 0.52)`,
      '--btn-secondary-border': `rgba(${brightRgb}, 0.24)`,
      '--btn-secondary-border-hover': `rgba(${brightRgb}, 0.40)`,
      '--btn-secondary-glow-rgb': brightRgb,

      '--accent-rgb': brightRgb,
      '--accent-bright-rgb': brightRgb,
      '--accent-deep-rgb': deepRgb,
      '--accent-soft-glow-rgb': brightRgb,
      '--accent-soft-border': `rgba(${brightRgb}, 0.48)`,
      '--accent-soft-text': darkBrandHex,
      '--accent-nav-pill-bg': `rgba(${brightRgb}, 0.18)`,
      '--accent-nav-bar-bg': secondaryHex,

      '--neon-primary': deepRgb,
      '--neon-secondary': brightRgb,
      '--neon-cyan': companionRgb,
      '--neon-border': `rgba(${brightRgb}, 0.19)`,
      '--neon-border-hover': `rgba(${brightRgb}, 0.38)`,
      '--neon-orb-blue': `rgba(${deepRgb}, 0.19)`,
      '--neon-orb-cyan': `rgba(${companionRgb}, 0.17)`,

      '--ambient-canvas-top': `rgba(${companionRgb}, 0.14)`,
      '--ambient-canvas-bottom': `rgba(${deepRgb}, 0.14)`,
      '--ambient-canvas-mid': `rgba(${brightRgb}, 0.09)`,

      '--card-edge-a': brightRgb,
      '--card-edge-b': deepRgb,
      '--card-ambient-glow': `0 4px 12px -5px rgba(2, 8, 23, 0.42), 0 0 22px -7px rgba(${brightRgb}, 0.13)`,
      '--shadow-card-hover': `0 6px 18px -5px rgba(2, 8, 23, 0.50), 0 0 26px -6px rgba(${brightRgb}, 0.21), inset 0 1px 0 0 rgba(255, 255, 255, 0.16)`,
      '--shadow-dock': `0 18px 46px -8px rgba(2, 8, 23, 0.68), 0 0 24px -8px rgba(${brightRgb}, 0.16), inset 0 1.5px 1px 0 rgba(255, 255, 255, 0.18), inset 0 -1px 1px 0 rgba(0, 0, 0, 0.40)`,

      '--border-color': `rgba(${brightRgb}, 0.16)`,
      '--border-subtle': `rgba(${brightRgb}, 0.09)`,
      '--border-glass': `rgba(${brightRgb}, 0.17)`,
      '--border-glass-strong': `rgba(${brightRgb}, 0.30)`,
      '--border-glass-dock': `rgba(${brightRgb}, 0.22)`,
      '--border-header-glass': `rgba(${brightRgb}, 0.14)`,
      '--glass-sheen': `rgba(${brightRgb}, 0.12)`,

      '--hero-accent-1': hero1,
      '--hero-accent-2': hero2,
      '--hero-accent-3': hero3,
      '--hero-accent-4': hero4,
      '--hero-accent-glow-1': `rgba(${brightRgb}, 0.42)`,
      '--hero-accent-glow-2': `rgba(${deepRgb}, 0.24)`,
      '--hero-underline-glow': `rgba(${brightRgb}, 0.50)`,
      '--hero-aura-1': `rgba(${deepRgb}, 0.16)`,
      '--hero-aura-2': `rgba(${brightRgb}, 0.20)`,
      '--hero-aura-3': `rgba(${companionRgb}, 0.16)`,
    };
  }

  return {
    '--brand-primary': primaryHex,
    '--brand-secondary': secondaryHex,
    '--brand-on-primary': onPrimaryHex,
    '--brand-soft': `rgba(${deepRgb}, 0.10)`,
    '--brand-soft-hover': `rgba(${deepRgb}, 0.18)`,
    '--brand-active-nav': `rgba(${deepRgb}, 0.12)`,
    '--brand-text-emphasis': lightEmphasisHex,

    '--btn-primary-bg': btnBgHex,
    '--btn-primary-text': btnTextHex,
    '--btn-primary-hover': btnHoverHex,
    '--btn-primary-glow-rgb': rgbToTriplet(hexToRgb(btnBgHex)),
    '--btn-primary-glow-rgb-2': deepRgb,
    '--btn-primary-border': `rgba(${deepRgb}, 0.28)`,
    '--btn-primary-border-hover': `rgba(${brightRgb}, 0.42)`,
    '--btn-secondary-border': `rgba(${deepRgb}, 0.20)`,
    '--btn-secondary-border-hover': `rgba(${deepRgb}, 0.34)`,
    '--btn-secondary-glow-rgb': deepRgb,

    '--accent-rgb': deepRgb,
    '--accent-bright-rgb': brightRgb,
    '--accent-deep-rgb': deepRgb,
    '--accent-soft-glow-rgb': deepRgb,
    '--accent-soft-border': `rgba(${deepRgb}, 0.42)`,
    '--accent-soft-text': lightEmphasisHex,
    '--accent-nav-pill-bg': `rgba(${deepRgb}, 0.13)`,
    '--accent-nav-bar-bg': primaryHex,

    '--neon-primary': deepRgb,
    '--neon-secondary': brightRgb,
    '--neon-cyan': companionRgb,
    '--neon-border': `rgba(${deepRgb}, 0.16)`,
    '--neon-border-hover': `rgba(${brightRgb}, 0.34)`,
    '--neon-orb-blue': `rgba(${deepRgb}, 0.12)`,
    '--neon-orb-cyan': `rgba(${companionRgb}, 0.12)`,

    '--ambient-canvas-top': `rgba(${brightRgb}, 0.12)`,
    '--ambient-canvas-bottom': `rgba(${deepRgb}, 0.09)`,
    '--ambient-canvas-mid': `rgba(${brightRgb}, 0.06)`,

    '--card-edge-a': deepRgb,
    '--card-edge-b': companionRgb,
    '--card-ambient-glow': `0 2px 10px -4px rgba(15, 23, 42, 0.05), 0 0 20px -8px rgba(${brightRgb}, 0.11)`,
    '--shadow-card-hover': `0 6px 16px -4px rgba(15, 23, 42, 0.07), 0 0 24px -7px rgba(${brightRgb}, 0.18), inset 0 1px 0 0 rgba(255, 255, 255, 0.96)`,

    '--hero-accent-1': hero1,
    '--hero-accent-2': hero2,
    '--hero-accent-3': hero3,
    '--hero-accent-4': hero4,
    '--hero-accent-glow-1': `rgba(${deepRgb}, 0.28)`,
    '--hero-accent-glow-2': `rgba(${brightRgb}, 0.16)`,
    '--hero-underline-glow': `rgba(${deepRgb}, 0.36)`,
    '--hero-aura-1': `rgba(${deepRgb}, 0.13)`,
    '--hero-aura-2': `rgba(${brightRgb}, 0.18)`,
    '--hero-aura-3': `rgba(${companionRgb}, 0.14)`,
  };
}

export function applyDynamicAccentToDocument(
  presetId: AccentPresetId,
  customHex: string | null | undefined,
  resolvedTheme: 'light' | 'dark'
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;

  if (presetId === 'default') {
    for (const key of DYNAMIC_ACCENT_CSS_VAR_KEYS) {
      root.style.removeProperty(key);
    }
    root.removeAttribute('data-accent');
    return;
  }

  const vars = buildDynamicAccentVariables(presetId, customHex, resolvedTheme);
  for (const key of DYNAMIC_ACCENT_CSS_VAR_KEYS) {
    const nextVal = vars[key];
    if (nextVal !== undefined) {
      root.style.setProperty(key, nextVal);
    } else {
      root.style.removeProperty(key);
    }
  }
  root.setAttribute('data-accent', presetId);
}

export function syncAccentStartupCache(
  presetId: AccentPresetId,
  customHex: string | null | undefined
): void {
  if (typeof window === 'undefined') return;
  try {
    if (presetId === 'default') {
      window.localStorage.removeItem(ACCENT_TOKENS_CACHE_STORAGE_KEY);
      return;
    }
    const payload = {
      presetId,
      customHex: normalizeHexColor(customHex) || DEFAULT_CUSTOM_ACCENT_HEX,
      light: buildDynamicAccentVariables(presetId, customHex, 'light'),
      dark: buildDynamicAccentVariables(presetId, customHex, 'dark'),
    };
    window.localStorage.setItem(ACCENT_TOKENS_CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch (e) {
    console.warn('[accentTheme] Failed syncing startup cache:', e);
  }
}

