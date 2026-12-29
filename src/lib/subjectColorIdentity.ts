import type { SubjectColorKey } from '../types';

export interface SubjectColorIdentity {
  key: SubjectColorKey;
  label: string;
  labelBn: string;
  /** RGB triplet string for AdaptiveGlow (`--glow-rgb`) */
  glowRgb: string;
  /** Secondary RGB triplet for dual-tone ambient glow */
  glowRgbSecondary: string;
  /** Rich dark-mode gradient surface classes (still legible with white text) */
  gradientClass: string;
  /** Accent text classes supporting both light and dark modes */
  textAccentClass: string;
  /** Soft translucent icon/surface container classes */
  softSurfaceClass: string;
  /** Hairline border tint classes */
  borderClass: string;
  /** Primary accent hex (used in SVG accents, progress bars, subtle borders) */
  accentHex: string;
  /** Darker gradient stop hexes (for consistent banners) */
  bannerStart: string;
  bannerMid: string;
  bannerEnd: string;
}

export const SUBJECT_COLOR_IDENTITIES: Record<SubjectColorKey, SubjectColorIdentity> = {
  physics: {
    key: 'physics',
    label: 'Blue / Cyan',
    labelBn: 'নীল / সায়ান',
    glowRgb: '14, 165, 233',
    glowRgbSecondary: '56, 189, 248',
    gradientClass: 'from-[#06182C] via-[#0B3057] to-[#0E567C]',
    textAccentClass: 'text-sky-600 dark:text-sky-300',
    softSurfaceClass: 'bg-sky-500/12 dark:bg-sky-400/12',
    borderClass: 'border-sky-500/25 dark:border-sky-400/25',
    accentHex: '#38BDF8',
    bannerStart: '#061326',
    bannerMid: '#0A2B52',
    bannerEnd: '#0D4B73',
  },
  chemistry: {
    key: 'chemistry',
    label: 'Green / Emerald',
    labelBn: 'সবুজ / এমারেল্ড',
    glowRgb: '16, 185, 129',
    glowRgbSecondary: '52, 211, 153',
    gradientClass: 'from-[#051F17] via-[#093D2D] to-[#0D5B42]',
    textAccentClass: 'text-emerald-600 dark:text-emerald-300',
    softSurfaceClass: 'bg-emerald-500/12 dark:bg-emerald-400/12',
    borderClass: 'border-emerald-500/25 dark:border-emerald-400/25',
    accentHex: '#34D399',
    bannerStart: '#051A13',
    bannerMid: '#0A3628',
    bannerEnd: '#0E523D',
  },
  math: {
    key: 'math',
    label: 'Violet / Purple',
    labelBn: 'বেগুনি / ভায়োলেট',
    glowRgb: '139, 92, 246',
    glowRgbSecondary: '167, 139, 250',
    gradientClass: 'from-[#160D2E] via-[#2B1959] to-[#412582]',
    textAccentClass: 'text-violet-600 dark:text-violet-300',
    softSurfaceClass: 'bg-violet-500/12 dark:bg-violet-400/12',
    borderClass: 'border-violet-500/25 dark:border-violet-400/25',
    accentHex: '#A78BFA',
    bannerStart: '#120A26',
    bannerMid: '#26144D',
    bannerEnd: '#3B1F76',
  },
  'higher-math': {
    key: 'higher-math',
    label: 'Indigo',
    labelBn: 'ইন্ডিগো',
    glowRgb: '99, 102, 241',
    glowRgbSecondary: '129, 140, 248',
    gradientClass: 'from-[#0C102E] via-[#19215C] to-[#26328A]',
    textAccentClass: 'text-indigo-600 dark:text-indigo-300',
    softSurfaceClass: 'bg-indigo-500/12 dark:bg-indigo-400/12',
    borderClass: 'border-indigo-500/25 dark:border-indigo-400/25',
    accentHex: '#818CF8',
    bannerStart: '#0A0E28',
    bannerMid: '#171E54',
    bannerEnd: '#252F7D',
  },
  biology: {
    key: 'biology',
    label: 'Teal / Green',
    labelBn: 'টিল / সবুজ',
    glowRgb: '20, 184, 166',
    glowRgbSecondary: '52, 211, 153',
    gradientClass: 'from-[#051D1C] via-[#0A3A37] to-[#105751]',
    textAccentClass: 'text-teal-600 dark:text-teal-300',
    softSurfaceClass: 'bg-teal-500/12 dark:bg-teal-400/12',
    borderClass: 'border-teal-500/25 dark:border-teal-400/25',
    accentHex: '#2DD4BF',
    bannerStart: '#051817',
    bannerMid: '#0A3331',
    bannerEnd: '#104E49',
  },
  english: {
    key: 'english',
    label: 'Amber',
    labelBn: 'অ্যাম্বার',
    glowRgb: '217, 119, 6',
    glowRgbSecondary: '251, 191, 36',
    gradientClass: 'from-[#221506] via-[#43290B] to-[#633D10]',
    textAccentClass: 'text-amber-600 dark:text-amber-300',
    softSurfaceClass: 'bg-amber-500/12 dark:bg-amber-400/12',
    borderClass: 'border-amber-500/25 dark:border-amber-400/25',
    accentHex: '#FBBF24',
    bannerStart: '#1D1206',
    bannerMid: '#3A230B',
    bannerEnd: '#593610',
  },
  bangla: {
    key: 'bangla',
    label: 'Rose',
    labelBn: 'রোজ',
    glowRgb: '190, 82, 108',
    glowRgbSecondary: '225, 118, 140',
    gradientClass: 'from-[#210D14] via-[#401825] to-[#5D2437]',
    textAccentClass: 'text-rose-700 dark:text-rose-300',
    softSurfaceClass: 'bg-rose-500/12 dark:bg-rose-400/12',
    borderClass: 'border-rose-500/25 dark:border-rose-400/25',
    accentHex: '#E0899D',
    bannerStart: '#1B0A10',
    bannerMid: '#361420',
    bannerEnd: '#521E30',
  },
  ict: {
    key: 'ict',
    label: 'Cyan / Blue',
    labelBn: 'সায়ান / নীল',
    glowRgb: '6, 182, 212',
    glowRgbSecondary: '59, 130, 246',
    gradientClass: 'from-[#051822] via-[#0B3245] to-[#114C69]',
    textAccentClass: 'text-cyan-600 dark:text-cyan-300',
    softSurfaceClass: 'bg-cyan-500/12 dark:bg-cyan-400/12',
    borderClass: 'border-cyan-500/25 dark:border-cyan-400/25',
    accentHex: '#22D3EE',
    bannerStart: '#05151F',
    bannerMid: '#0A2E41',
    bannerEnd: '#104762',
  },
  amber: {
    key: 'amber',
    label: 'Amber',
    labelBn: 'অ্যাম্বার',
    glowRgb: '217, 119, 6',
    glowRgbSecondary: '245, 158, 11',
    gradientClass: 'from-[#221506] via-[#43290B] to-[#633D10]',
    textAccentClass: 'text-amber-600 dark:text-amber-300',
    softSurfaceClass: 'bg-amber-500/12 dark:bg-amber-400/12',
    borderClass: 'border-amber-500/25 dark:border-amber-400/25',
    accentHex: '#FBBF24',
    bannerStart: '#1D1206',
    bannerMid: '#3A230B',
    bannerEnd: '#593610',
  },
  teal: {
    key: 'teal',
    label: 'Teal',
    labelBn: 'টিল',
    glowRgb: '20, 184, 166',
    glowRgbSecondary: '45, 212, 191',
    gradientClass: 'from-[#051D1C] via-[#0A3A37] to-[#105751]',
    textAccentClass: 'text-teal-600 dark:text-teal-300',
    softSurfaceClass: 'bg-teal-500/12 dark:bg-teal-400/12',
    borderClass: 'border-teal-500/25 dark:border-teal-400/25',
    accentHex: '#2DD4BF',
    bannerStart: '#051817',
    bannerMid: '#0A3331',
    bannerEnd: '#104E49',
  },
  violet: {
    key: 'violet',
    label: 'Violet',
    labelBn: 'ভায়োলেট',
    glowRgb: '139, 92, 246',
    glowRgbSecondary: '167, 139, 250',
    gradientClass: 'from-[#160D2E] via-[#2B1959] to-[#412582]',
    textAccentClass: 'text-violet-600 dark:text-violet-300',
    softSurfaceClass: 'bg-violet-500/12 dark:bg-violet-400/12',
    borderClass: 'border-violet-500/25 dark:border-violet-400/25',
    accentHex: '#A78BFA',
    bannerStart: '#120A26',
    bannerMid: '#26144D',
    bannerEnd: '#3B1F76',
  },
  blue: {
    key: 'blue',
    label: 'Blue',
    labelBn: 'নীল',
    glowRgb: '37, 99, 235',
    glowRgbSecondary: '96, 165, 250',
    gradientClass: 'from-[#08152E] via-[#102A5C] to-[#173E87]',
    textAccentClass: 'text-blue-600 dark:text-blue-300',
    softSurfaceClass: 'bg-blue-500/12 dark:bg-blue-400/12',
    borderClass: 'border-blue-500/25 dark:border-blue-400/25',
    accentHex: '#60A5FA',
    bannerStart: '#071228',
    bannerMid: '#0F2550',
    bannerEnd: '#173A7A',
  },
  emerald: {
    key: 'emerald',
    label: 'Emerald',
    labelBn: 'এমারেল্ড',
    glowRgb: '16, 185, 129',
    glowRgbSecondary: '52, 211, 153',
    gradientClass: 'from-[#051F17] via-[#093D2D] to-[#0D5B42]',
    textAccentClass: 'text-emerald-600 dark:text-emerald-300',
    softSurfaceClass: 'bg-emerald-500/12 dark:bg-emerald-400/12',
    borderClass: 'border-emerald-500/25 dark:border-emerald-400/25',
    accentHex: '#34D399',
    bannerStart: '#051A13',
    bannerMid: '#0A3628',
    bannerEnd: '#0E523D',
  },
  indigo: {
    key: 'indigo',
    label: 'Indigo',
    labelBn: 'ইন্ডিগো',
    glowRgb: '99, 102, 241',
    glowRgbSecondary: '129, 140, 248',
    gradientClass: 'from-[#0C102E] via-[#19215C] to-[#26328A]',
    textAccentClass: 'text-indigo-600 dark:text-indigo-300',
    softSurfaceClass: 'bg-indigo-500/12 dark:bg-indigo-400/12',
    borderClass: 'border-indigo-500/25 dark:border-indigo-400/25',
    accentHex: '#818CF8',
    bannerStart: '#0A0E28',
    bannerMid: '#171E54',
    bannerEnd: '#252F7D',
  },
  rose: {
    key: 'rose',
    label: 'Rose',
    labelBn: 'রোজ',
    glowRgb: '190, 82, 108',
    glowRgbSecondary: '225, 118, 140',
    gradientClass: 'from-[#210D14] via-[#401825] to-[#5D2437]',
    textAccentClass: 'text-rose-700 dark:text-rose-300',
    softSurfaceClass: 'bg-rose-500/12 dark:bg-rose-400/12',
    borderClass: 'border-rose-500/25 dark:border-rose-400/25',
    accentHex: '#E0899D',
    bannerStart: '#1B0A10',
    bannerMid: '#361420',
    bannerEnd: '#521E30',
  },
  cyan: {
    key: 'cyan',
    label: 'Cyan',
    labelBn: 'সায়ান',
    glowRgb: '6, 182, 212',
    glowRgbSecondary: '56, 189, 248',
    gradientClass: 'from-[#051822] via-[#0B3245] to-[#114C69]',
    textAccentClass: 'text-cyan-600 dark:text-cyan-300',
    softSurfaceClass: 'bg-cyan-500/12 dark:bg-cyan-400/12',
    borderClass: 'border-cyan-500/25 dark:border-cyan-400/25',
    accentHex: '#22D3EE',
    bannerStart: '#05151F',
    bannerMid: '#0A2E41',
    bannerEnd: '#104762',
  },
};

export const ADMIN_SUBJECT_COLOR_OPTIONS: readonly SubjectColorKey[] = [
  'physics',
  'chemistry',
  'math',
  'higher-math',
  'biology',
  'english',
  'bangla',
  'ict',
  'blue',
  'emerald',
  'violet',
  'indigo',
  'teal',
  'amber',
  'rose',
  'cyan',
];

const FALLBACK_CYCLE: readonly SubjectColorKey[] = [
  'physics',
  'chemistry',
  'math',
  'higher-math',
  'biology',
  'english',
  'bangla',
  'ict',
];

function hashSubjectSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Resolves the canonical Subject color identity from an optional explicit theme key
 * or automatically from English/Bangla subject titles.
 */
export function resolveSubjectColorIdentity(
  subjectTitle: string,
  explicitTheme?: SubjectColorKey | null
): SubjectColorIdentity {
  if (explicitTheme && SUBJECT_COLOR_IDENTITIES[explicitTheme]) {
    return SUBJECT_COLOR_IDENTITIES[explicitTheme];
  }

  const normalized = (subjectTitle || '').trim().toLowerCase();

  if (
    normalized.includes('higher math') ||
    normalized.includes('উচ্চতর গণিত') ||
    normalized.includes('উচ্চতর গনিত')
  ) {
    return SUBJECT_COLOR_IDENTITIES['higher-math'];
  }
  if (
    normalized.includes('physics') ||
    normalized.includes('পদার্থ') ||
    normalized.includes('ভৌত')
  ) {
    return SUBJECT_COLOR_IDENTITIES.physics;
  }
  if (normalized.includes('chemistry') || normalized.includes('রসায়ন') || normalized.includes('রসায়ন')) {
    return SUBJECT_COLOR_IDENTITIES.chemistry;
  }
  if (
    normalized.includes('biology') ||
    normalized.includes('জীববিজ্ঞান') ||
    normalized.includes('জীব বিজ্ঞান')
  ) {
    return SUBJECT_COLOR_IDENTITIES.biology;
  }
  if (
    normalized.includes('math') ||
    normalized.includes('গণিত') ||
    normalized.includes('গনিত')
  ) {
    return SUBJECT_COLOR_IDENTITIES.math;
  }
  if (normalized.includes('english') || normalized.includes('ইংরেজি') || normalized.includes('ইংরেজী')) {
    return SUBJECT_COLOR_IDENTITIES.english;
  }
  if (normalized.includes('bangla') || normalized.includes('বাংলা')) {
    return SUBJECT_COLOR_IDENTITIES.bangla;
  }
  if (
    normalized.includes('ict') ||
    normalized.includes('information and communication') ||
    normalized.includes('তথ্য') ||
    normalized.includes('যোগাযোগ প্রযুক্তি')
  ) {
    return SUBJECT_COLOR_IDENTITIES.ict;
  }

  const key = FALLBACK_CYCLE[hashSubjectSeed(normalized || 'subject') % FALLBACK_CYCLE.length];
  return SUBJECT_COLOR_IDENTITIES[key];
}
