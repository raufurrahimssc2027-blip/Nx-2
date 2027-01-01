/**
 * Deterministic, template-based minimal banner generator for Nexora Learn & Quiz cards.
 *
 * SSC 2027 Design Guarantees:
 * - Zero paid AI API calls, zero external network dependencies, zero Firebase reads.
 * - Identical output across Web Preview and Android APK for the same item ID & title.
 * - Deep, muted tonal palettes for all 16 SSC subjects (zero neon, pink, or rainbow gradients).
 * - Chapters inherit their parent subject's palette and map deterministically by topic
 *   (Bangla & English), falling back cleanly to the parent subject's motif when unrecognized.
 * - Distinct muted gold-obsidian styling reserved exclusively for Full Lecture items.
 * - Lightweight in-memory + localStorage cache so banners never recompute during scrolling.
 */

export type LearnBannerKind = 'subject' | 'chapter' | 'lecture';

export type LearnBannerDomainKey =
  | 'physics'
  | 'chemistry'
  | 'biology'
  | 'math'
  | 'higher-math'
  | 'ict'
  | 'bangla-1st'
  | 'bangla-2nd'
  | 'english-1st'
  | 'english-2nd'
  | 'bgs'
  | 'geography'
  | 'accounting'
  | 'business'
  | 'finance'
  | 'religion'
  | 'humanities'
  | 'agriculture'
  | 'general-science'
  | 'general';

export type LearnBannerPatternId =
  // Physics
  | 'physics-waves'
  | 'physics-orbital'
  | 'physics-optics'
  | 'physics-motion'
  | 'physics-electric'
  | 'physics-vector'
  | 'physics-gravity'
  | 'physics-thermo'
  // Chemistry
  | 'chem-molecule'
  | 'chem-bond'
  | 'chem-orbital'
  | 'chem-periodic'
  | 'chem-flask'
  // Biology
  | 'bio-cell'
  | 'bio-botany'
  | 'bio-helix'
  | 'bio-heart'
  // General Mathematics & Higher Mathematics
  | 'math-geometry'
  | 'math-compass'
  | 'math-calculus'
  | 'math-graph-surface'
  | 'math-trig'
  | 'math-conic'
  | 'math-matrix'
  | 'math-stats'
  // ICT
  | 'ict-circuit'
  | 'ict-pixels'
  | 'ict-binary'
  | 'ict-network'
  | 'ict-code'
  // Languages
  | 'bangla-folio'
  | 'bangla-grammar'
  | 'english-quill'
  | 'english-grammar'
  // Social Sciences & Humanities
  | 'bgs-globe'
  | 'geo-topo'
  | 'humanities-pillars'
  // Commerce
  | 'acc-ledger'
  | 'biz-briefcase'
  | 'fin-graph'
  | 'commerce-chart'
  // Religion & Others
  | 'islamic-star'
  | 'agri-botany'
  | 'science-prism'
  // Legacy / Featured
  | 'orbital'
  | 'hex-lattice'
  | 'parabola-grid'
  | 'circuit'
  | 'folio-arches'
  | 'diagonal-blades'
  | 'concentric-rings'
  | 'diamond-mesh'
  | 'featured-rays';

export type LearnBannerLayoutId = 'editorial-left' | 'balanced-center' | 'split-accent';

export type LearnBannerTitleScale = 'xl' | 'lg' | 'md' | 'sm';

export interface LearnBannerPalette {
  id: string;
  stopStart: string;
  stopMid: string;
  stopEnd: string;
  glowPrimary: string;
  glowSecondary: string;
  patternColor: string;
  accentColor: string;
  borderTint: string;
  kickerColor: string;
  angle: number;
}

export interface LearnBannerInput {
  id: string;
  kind: LearnBannerKind;
  title: string;
  subjectHint?: string;
  isFullLecture?: boolean;
  index?: number;
}

export interface LearnBannerSpec {
  cacheKey: string;
  kind: LearnBannerKind;
  domainKey: LearnBannerDomainKey;
  isFeatured: boolean;
  palette: LearnBannerPalette;
  patternId: LearnBannerPatternId;
  layoutId: LearnBannerLayoutId;
  titleScale: LearnBannerTitleScale;
  isFallback: boolean;
}

interface CachedBannerRecord {
  domainKey: LearnBannerDomainKey;
  paletteId: string;
  patternId: LearnBannerPatternId;
  layoutId: LearnBannerLayoutId;
  isFeatured: boolean;
  v: number;
}

const BANNER_CACHE_STORAGE_KEY = 'nexora_learn_banner_registry_v1';
const BANNER_CACHE_VERSION = 7;
const MAX_STORED_RECORDS = 600;

export const FEATURED_FULL_LECTURE_PALETTE: LearnBannerPalette = {
  id: 'featured-obsidian-gold',
  stopStart: '#78350F',
  stopMid: '#B45309',
  stopEnd: '#EA580C',
  glowPrimary: 'rgba(251, 191, 36, 0.36)',
  glowSecondary: 'rgba(249, 115, 22, 0.24)',
  patternColor: '#FEF3C7',
  accentColor: '#FBBF24',
  borderTint: 'rgba(251, 191, 36, 0.45)',
  kickerColor: '#FEF3C7',
  angle: 130,
};

/**
 * Rich, vibrant jewel-toned palettes across all SSC 2027 subjects & chapters.
 * Multi-stop color transitions paired with crisp white typography contrast.
 */
export const BANNER_PALETTES: readonly LearnBannerPalette[] = [
  // 0: Physics — Electric Sapphire / Cyan
  {
    id: 'deep-blue-physics',
    stopStart: '#0B3A75',
    stopMid: '#0369A1',
    stopEnd: '#0EA5E9',
    glowPrimary: 'rgba(14, 165, 233, 0.34)',
    glowSecondary: 'rgba(56, 189, 248, 0.24)',
    patternColor: '#E0F2FE',
    accentColor: '#38BDF8',
    borderTint: 'rgba(56, 189, 248, 0.42)',
    kickerColor: '#E0F2FE',
    angle: 132,
  },
  // 1: Chemistry — Vivid Emerald / Mint Teal
  {
    id: 'deep-violet-chemistry',
    stopStart: '#065F46',
    stopMid: '#059669',
    stopEnd: '#14B8A6',
    glowPrimary: 'rgba(16, 185, 129, 0.34)',
    glowSecondary: 'rgba(45, 212, 191, 0.24)',
    patternColor: '#D1FAE5',
    accentColor: '#34D399',
    borderTint: 'rgba(52, 211, 153, 0.42)',
    kickerColor: '#D1FAE5',
    angle: 128,
  },
  // 2: Biology — Forest Teal / Bright Seafoam
  {
    id: 'emerald-biology',
    stopStart: '#0F5257',
    stopMid: '#0D9488',
    stopEnd: '#10B981',
    glowPrimary: 'rgba(20, 184, 166, 0.34)',
    glowSecondary: 'rgba(52, 211, 153, 0.22)',
    patternColor: '#CCFBF1',
    accentColor: '#2DD4BF',
    borderTint: 'rgba(45, 212, 191, 0.42)',
    kickerColor: '#CCFBF1',
    angle: 130,
  },
  // 3: General Mathematics — Royal Violet / Orchid Purple
  {
    id: 'indigo-math',
    stopStart: '#4C1D95',
    stopMid: '#6D28D9',
    stopEnd: '#A855F7',
    glowPrimary: 'rgba(139, 92, 246, 0.34)',
    glowSecondary: 'rgba(192, 132, 252, 0.24)',
    patternColor: '#EDE9FE',
    accentColor: '#C084FC',
    borderTint: 'rgba(167, 139, 250, 0.42)',
    kickerColor: '#F3E8FF',
    angle: 134,
  },
  // 4: Higher Mathematics — Deep Indigo / Cobalt Sky
  {
    id: 'dark-cyan-higher-math',
    stopStart: '#1E1B4B',
    stopMid: '#4338CA',
    stopEnd: '#3B82F6',
    glowPrimary: 'rgba(99, 102, 241, 0.34)',
    glowSecondary: 'rgba(59, 130, 246, 0.24)',
    patternColor: '#E0E7FF',
    accentColor: '#818CF8',
    borderTint: 'rgba(129, 140, 248, 0.42)',
    kickerColor: '#E0E7FF',
    angle: 132,
  },
  // 5: ICT — Bright Cyan / Azure Blue
  {
    id: 'deep-teal-ict',
    stopStart: '#0E4D64',
    stopMid: '#0891B2',
    stopEnd: '#2563EB',
    glowPrimary: 'rgba(6, 182, 212, 0.34)',
    glowSecondary: 'rgba(59, 130, 246, 0.24)',
    patternColor: '#CFFAFE',
    accentColor: '#22D3EE',
    borderTint: 'rgba(34, 211, 238, 0.42)',
    kickerColor: '#CFFAFE',
    angle: 126,
  },
  // 6: Bangla 1st Paper — Crimson Rose / Berry Pink
  {
    id: 'burgundy-bangla-1st',
    stopStart: '#881337',
    stopMid: '#BE123C',
    stopEnd: '#EC4899',
    glowPrimary: 'rgba(244, 63, 94, 0.34)',
    glowSecondary: 'rgba(236, 72, 153, 0.22)',
    patternColor: '#FFE4E6',
    accentColor: '#FB7185',
    borderTint: 'rgba(251, 113, 133, 0.42)',
    kickerColor: '#FFE4E6',
    angle: 134,
  },
  // 7: Bangla 2nd Paper — Ruby Terracotta / Coral
  {
    id: 'terracotta-bangla-2nd',
    stopStart: '#7F1D1D',
    stopMid: '#DC2626',
    stopEnd: '#F43F5E',
    glowPrimary: 'rgba(239, 68, 68, 0.34)',
    glowSecondary: 'rgba(251, 113, 133, 0.22)',
    patternColor: '#FEE2E2',
    accentColor: '#FCA5A5',
    borderTint: 'rgba(248, 113, 113, 0.42)',
    kickerColor: '#FEE2E2',
    angle: 128,
  },
  // 8: English 1st Paper — Burnt Tangerine / Warm Amber
  {
    id: 'sapphire-english-1st',
    stopStart: '#9A3412',
    stopMid: '#D97706',
    stopEnd: '#F59E0B',
    glowPrimary: 'rgba(245, 158, 11, 0.34)',
    glowSecondary: 'rgba(251, 146, 60, 0.24)',
    patternColor: '#FEF3C7',
    accentColor: '#FBBF24',
    borderTint: 'rgba(251, 191, 36, 0.42)',
    kickerColor: '#FEF3C7',
    angle: 130,
  },
  // 9: English 2nd Paper — Ocean Teal / Sky Blue
  {
    id: 'slate-teal-english-2nd',
    stopStart: '#115E59',
    stopMid: '#0369A1',
    stopEnd: '#0EA5E9',
    glowPrimary: 'rgba(14, 165, 233, 0.32)',
    glowSecondary: 'rgba(20, 184, 166, 0.22)',
    patternColor: '#E0F2FE',
    accentColor: '#38BDF8',
    borderTint: 'rgba(56, 189, 248, 0.40)',
    kickerColor: '#E0F2FE',
    angle: 128,
  },
  // 10: Bangladesh & Global Studies — Burnished Gold / Bronze
  {
    id: 'antique-gold-bgs',
    stopStart: '#713F12',
    stopMid: '#A16207',
    stopEnd: '#CA8A04',
    glowPrimary: 'rgba(234, 179, 8, 0.32)',
    glowSecondary: 'rgba(245, 158, 11, 0.20)',
    patternColor: '#FEF9C3',
    accentColor: '#FACC15',
    borderTint: 'rgba(250, 204, 21, 0.38)',
    kickerColor: '#FEF9C3',
    angle: 132,
  },
  // 11: Geography — Lush Forest / Lime Moss
  {
    id: 'olive-geography',
    stopStart: '#14532D',
    stopMid: '#15803D',
    stopEnd: '#65A30D',
    glowPrimary: 'rgba(34, 197, 94, 0.32)',
    glowSecondary: 'rgba(132, 204, 22, 0.22)',
    patternColor: '#DCFCE7',
    accentColor: '#4ADE80',
    borderTint: 'rgba(74, 222, 128, 0.38)',
    kickerColor: '#ECFCCB',
    angle: 130,
  },
  // 12: Accounting — Rich Jade / Bright Turquoise
  {
    id: 'jade-accounting',
    stopStart: '#064E3B',
    stopMid: '#047857',
    stopEnd: '#06B6D4',
    glowPrimary: 'rgba(16, 185, 129, 0.32)',
    glowSecondary: 'rgba(6, 182, 212, 0.22)',
    patternColor: '#D1FAE5',
    accentColor: '#34D399',
    borderTint: 'rgba(52, 211, 153, 0.38)',
    kickerColor: '#CFFAFE',
    angle: 130,
  },
  // 13: Business Entrepreneurship — Vibrant Copper / Coral Orange
  {
    id: 'copper-business',
    stopStart: '#7C2D12',
    stopMid: '#C2410C',
    stopEnd: '#F97316',
    glowPrimary: 'rgba(249, 115, 22, 0.32)',
    glowSecondary: 'rgba(251, 146, 60, 0.22)',
    patternColor: '#FFEDD5',
    accentColor: '#FB923C',
    borderTint: 'rgba(251, 146, 60, 0.38)',
    kickerColor: '#FFEDD5',
    angle: 128,
  },
  // 14: Finance & Banking — Royal Plum / Magenta Rose
  {
    id: 'plum-finance',
    stopStart: '#581C87',
    stopMid: '#9333EA',
    stopEnd: '#DB2777',
    glowPrimary: 'rgba(168, 85, 247, 0.32)',
    glowSecondary: 'rgba(236, 72, 153, 0.22)',
    patternColor: '#FAE8FF',
    accentColor: '#E879F9',
    borderTint: 'rgba(232, 121, 249, 0.38)',
    kickerColor: '#FCE7F3',
    angle: 134,
  },
  // 15: Religion — Royal Cobalt / Sky Indigo
  {
    id: 'royal-blue-religion',
    stopStart: '#1E3A8A',
    stopMid: '#2563EB',
    stopEnd: '#06B6D4',
    glowPrimary: 'rgba(59, 130, 246, 0.32)',
    glowSecondary: 'rgba(6, 182, 212, 0.22)',
    patternColor: '#DBEAFE',
    accentColor: '#60A5FA',
    borderTint: 'rgba(96, 165, 250, 0.40)',
    kickerColor: '#DBEAFE',
    angle: 132,
  },
] as const;

/**
 * Distinct colorful tonal variations within each subject's family,
 * so sibling chapters look rich, varied, and unmistakably colorful.
 */
const SUBJECT_CHAPTER_PALETTES: Record<LearnBannerDomainKey, readonly LearnBannerPalette[]> = {
  physics: [
    BANNER_PALETTES[0],
    {
      ...BANNER_PALETTES[0],
      id: 'deep-blue-physics-alt',
      stopStart: '#1E3A8A',
      stopMid: '#2563EB',
      stopEnd: '#38BDF8',
      glowPrimary: 'rgba(59, 130, 246, 0.34)',
      glowSecondary: 'rgba(56, 189, 248, 0.24)',
      angle: 140,
    },
    {
      ...BANNER_PALETTES[0],
      id: 'deep-blue-physics-slate',
      stopStart: '#0C4A6E',
      stopMid: '#0284C7',
      stopEnd: '#06B6D4',
      glowPrimary: 'rgba(6, 182, 212, 0.34)',
      glowSecondary: 'rgba(14, 165, 233, 0.24)',
      angle: 124,
    },
  ],
  chemistry: [
    BANNER_PALETTES[1],
    {
      ...BANNER_PALETTES[1],
      id: 'deep-violet-chemistry-alt',
      stopStart: '#064E3B',
      stopMid: '#10B981',
      stopEnd: '#06B6D4',
      glowPrimary: 'rgba(16, 185, 129, 0.34)',
      glowSecondary: 'rgba(6, 182, 212, 0.24)',
      angle: 138,
    },
    {
      ...BANNER_PALETTES[1],
      id: 'deep-violet-chemistry-dusk',
      stopStart: '#14532D',
      stopMid: '#16A34A',
      stopEnd: '#10B981',
      glowPrimary: 'rgba(34, 197, 94, 0.34)',
      glowSecondary: 'rgba(16, 185, 129, 0.24)',
      angle: 122,
    },
  ],
  biology: [
    BANNER_PALETTES[2],
    {
      ...BANNER_PALETTES[2],
      id: 'emerald-biology-alt',
      stopStart: '#115E59',
      stopMid: '#0D9488',
      stopEnd: '#22C55E',
      glowPrimary: 'rgba(20, 184, 166, 0.34)',
      glowSecondary: 'rgba(34, 197, 94, 0.22)',
      angle: 138,
    },
    {
      ...BANNER_PALETTES[2],
      id: 'emerald-biology-moss',
      stopStart: '#134E4A',
      stopMid: '#059669',
      stopEnd: '#84CC16',
      glowPrimary: 'rgba(16, 185, 129, 0.34)',
      glowSecondary: 'rgba(132, 204, 22, 0.22)',
      angle: 122,
    },
  ],
  math: [
    BANNER_PALETTES[3],
    {
      ...BANNER_PALETTES[3],
      id: 'indigo-math-alt',
      stopStart: '#581C87',
      stopMid: '#7C3AED',
      stopEnd: '#EC4899',
      glowPrimary: 'rgba(168, 85, 247, 0.34)',
      glowSecondary: 'rgba(236, 72, 153, 0.24)',
      angle: 142,
    },
    {
      ...BANNER_PALETTES[3],
      id: 'indigo-math-dusk',
      stopStart: '#3B0764',
      stopMid: '#6D28D9',
      stopEnd: '#6366F1',
      glowPrimary: 'rgba(124, 58, 237, 0.34)',
      glowSecondary: 'rgba(99, 102, 241, 0.24)',
      angle: 124,
    },
  ],
  'higher-math': [
    BANNER_PALETTES[4],
    {
      ...BANNER_PALETTES[4],
      id: 'dark-cyan-higher-math-alt',
      stopStart: '#312E81',
      stopMid: '#4F46E5',
      stopEnd: '#06B6D4',
      glowPrimary: 'rgba(99, 102, 241, 0.34)',
      glowSecondary: 'rgba(6, 182, 212, 0.24)',
      angle: 140,
    },
    {
      ...BANNER_PALETTES[4],
      id: 'dark-cyan-higher-math-slate',
      stopStart: '#1E1B4B',
      stopMid: '#6366F1',
      stopEnd: '#A855F7',
      glowPrimary: 'rgba(99, 102, 241, 0.34)',
      glowSecondary: 'rgba(168, 85, 247, 0.24)',
      angle: 122,
    },
  ],
  ict: [
    BANNER_PALETTES[5],
    {
      ...BANNER_PALETTES[5],
      id: 'deep-teal-ict-alt',
      stopStart: '#164E63',
      stopMid: '#0284C7',
      stopEnd: '#38BDF8',
      glowPrimary: 'rgba(6, 182, 212, 0.34)',
      glowSecondary: 'rgba(56, 189, 248, 0.24)',
      angle: 136,
    },
    {
      ...BANNER_PALETTES[5],
      id: 'deep-teal-ict-slate',
      stopStart: '#0F172A',
      stopMid: '#0891B2',
      stopEnd: '#14B8A6',
      glowPrimary: 'rgba(8, 145, 178, 0.34)',
      glowSecondary: 'rgba(20, 184, 166, 0.24)',
      angle: 120,
    },
  ],
  'bangla-1st': [
    BANNER_PALETTES[6],
    {
      ...BANNER_PALETTES[6],
      id: 'burgundy-bangla-1st-alt',
      stopStart: '#831843',
      stopMid: '#DB2777',
      stopEnd: '#F43F5E',
      glowPrimary: 'rgba(219, 39, 119, 0.34)',
      glowSecondary: 'rgba(244, 63, 94, 0.22)',
      angle: 124,
    },
  ],
  'bangla-2nd': [
    BANNER_PALETTES[7],
    {
      ...BANNER_PALETTES[7],
      id: 'terracotta-bangla-2nd-alt',
      stopStart: '#991B1B',
      stopMid: '#E11D48',
      stopEnd: '#FB7185',
      glowPrimary: 'rgba(225, 29, 72, 0.34)',
      glowSecondary: 'rgba(251, 113, 133, 0.22)',
      angle: 138,
    },
  ],
  'english-1st': [
    BANNER_PALETTES[8],
    {
      ...BANNER_PALETTES[8],
      id: 'sapphire-english-1st-alt',
      stopStart: '#7C2D12',
      stopMid: '#EA580C',
      stopEnd: '#FBBF24',
      glowPrimary: 'rgba(234, 88, 12, 0.34)',
      glowSecondary: 'rgba(251, 191, 36, 0.22)',
      angle: 140,
    },
  ],
  'english-2nd': [
    BANNER_PALETTES[9],
    {
      ...BANNER_PALETTES[9],
      id: 'slate-teal-english-2nd-alt',
      stopStart: '#0C4A6E',
      stopMid: '#0D9488',
      stopEnd: '#38BDF8',
      glowPrimary: 'rgba(13, 148, 136, 0.32)',
      glowSecondary: 'rgba(56, 189, 248, 0.22)',
      angle: 138,
    },
  ],
  bgs: [
    BANNER_PALETTES[10],
    {
      ...BANNER_PALETTES[10],
      id: 'antique-gold-bgs-alt',
      stopStart: '#78350F',
      stopMid: '#D97706',
      stopEnd: '#EAB308',
      glowPrimary: 'rgba(217, 119, 6, 0.32)',
      glowSecondary: 'rgba(234, 179, 8, 0.22)',
      angle: 122,
    },
  ],
  geography: [
    BANNER_PALETTES[11],
    {
      ...BANNER_PALETTES[11],
      id: 'olive-geography-alt',
      stopStart: '#166534',
      stopMid: '#16A34A',
      stopEnd: '#84CC16',
      glowPrimary: 'rgba(22, 163, 74, 0.32)',
      glowSecondary: 'rgba(132, 204, 22, 0.22)',
      angle: 140,
    },
  ],
  accounting: [
    BANNER_PALETTES[12],
    {
      ...BANNER_PALETTES[12],
      id: 'jade-accounting-alt',
      stopStart: '#065F46',
      stopMid: '#0D9488',
      stopEnd: '#22D3EE',
      glowPrimary: 'rgba(13, 148, 136, 0.32)',
      glowSecondary: 'rgba(34, 211, 238, 0.22)',
      angle: 122,
    },
  ],
  business: [
    BANNER_PALETTES[13],
    {
      ...BANNER_PALETTES[13],
      id: 'copper-business-alt',
      stopStart: '#9A3412',
      stopMid: '#EA580C',
      stopEnd: '#FB923C',
      glowPrimary: 'rgba(234, 88, 12, 0.32)',
      glowSecondary: 'rgba(251, 146, 60, 0.22)',
      angle: 138,
    },
  ],
  finance: [
    BANNER_PALETTES[14],
    {
      ...BANNER_PALETTES[14],
      id: 'plum-finance-alt',
      stopStart: '#6B21A8',
      stopMid: '#A855F7',
      stopEnd: '#EC4899',
      glowPrimary: 'rgba(168, 85, 247, 0.32)',
      glowSecondary: 'rgba(236, 72, 153, 0.22)',
      angle: 124,
    },
  ],
  religion: [
    BANNER_PALETTES[15],
    {
      ...BANNER_PALETTES[15],
      id: 'royal-blue-religion-alt',
      stopStart: '#1D4ED8',
      stopMid: '#0284C7',
      stopEnd: '#22D3EE',
      glowPrimary: 'rgba(37, 99, 235, 0.32)',
      glowSecondary: 'rgba(34, 211, 238, 0.22)',
      angle: 124,
    },
  ],
  humanities: [BANNER_PALETTES[10], BANNER_PALETTES[14]],
  agriculture: [BANNER_PALETTES[11], BANNER_PALETTES[2]],
  'general-science': [BANNER_PALETTES[9], BANNER_PALETTES[0]],
  general: BANNER_PALETTES,
};

const EXTRA_PALETTE_ENTRIES: readonly LearnBannerPalette[] = Object.values(
  SUBJECT_CHAPTER_PALETTES
).flat();

const REGULAR_PATTERNS: readonly LearnBannerPatternId[] = [
  'physics-waves',
  'chem-molecule',
  'bio-cell',
  'math-geometry',
  'math-graph-surface',
  'ict-circuit',
  'bangla-folio',
  'english-quill',
];

const REGULAR_LAYOUTS: readonly LearnBannerLayoutId[] = [
  'editorial-left',
  'split-accent',
  'balanced-center',
];

interface ChapterTopicRule {
  domainKey: LearnBannerDomainKey;
  keywords: string[];
  patternId: LearnBannerPatternId;
}

/** Deterministic chapter-name & topic rules (Bangla + English) */
const CHAPTER_TOPIC_RULES: readonly ChapterTopicRule[] = [
  // Physics chapters — wave, orbit, ray diagram, motion curve, circuit lines
  {
    domainKey: 'physics',
    keywords: [
      'গতি',
      'গতিবিদ্যা',
      'motion',
      'kinematics',
      'projectile',
      'প্রাস',
      'ত্বরণ',
      'বেগ',
      'সরণ',
      'trajectory',
    ],
    patternId: 'physics-motion',
  },
  {
    domainKey: 'physics',
    keywords: [
      'আলো',
      'আলোক',
      'optic',
      'optics',
      'prism',
      'প্রিজম',
      'light',
      'লেন্স',
      'দর্পণ',
      'প্রতিফলন',
      'প্রতিসরণ',
      'অপবর্তন',
      'ray',
    ],
    patternId: 'physics-optics',
  },
  {
    domainKey: 'physics',
    keywords: [
      'তড়িৎ',
      'তড়িৎ',
      'চলতড়িৎ',
      'স্থিরতড়িৎ',
      'বিদ্যুৎ',
      'চুম্বক',
      'চৌম্বক',
      'electric',
      'electricity',
      'magnetic',
      'circuit',
      'রোধ',
      'ধারক',
      'প্রবাহ',
    ],
    patternId: 'physics-electric',
  },
  {
    domainKey: 'physics',
    keywords: ['তরঙ্গ', 'শব্দ', 'wave', 'sound', 'পর্যাবৃত্ত', 'দোলন', 'oscillation'],
    patternId: 'physics-waves',
  },
  {
    domainKey: 'physics',
    keywords: [
      'ভেক্টর',
      'vector',
      'বলবিদ্যা',
      'mechanics',
      'কাজ, শক্তি',
      'কাজ শক্তি',
      'কাজ ও শক্তি',
      'work',
      'ক্ষমতা',
      'নিউটন',
      'বল',
      'force',
      'চাপ',
      'পদার্থের অবস্থা',
    ],
    patternId: 'physics-vector',
  },
  {
    domainKey: 'physics',
    keywords: ['মহাকর্ষ', 'অভিকর্ষ', 'gravitation', 'gravity', 'satellite', 'উপগ্রহ', 'গ্রহ', 'জ্যোতির্বিজ্ঞান'],
    patternId: 'physics-gravity',
  },
  {
    domainKey: 'physics',
    keywords: ['তাপ', 'বস্তুর ওপর তাপ', 'thermo', 'heat', 'আদর্শ গ্যাস', 'ideal gas', 'এনট্রপি', 'ক্যালোরি', 'গ্যাস'],
    patternId: 'physics-thermo',
  },
  {
    domainKey: 'physics',
    keywords: [
      'পরমাণু',
      'নিউক্লিয়ার',
      'নিউক্লিয়ার',
      'কোয়ান্টাম',
      'কোয়ান্টাম',
      'আধুনিক পদার্থ',
      'তেজস্ক্রিয়',
      'ইলেকট্রনিক্স',
      'সেমিকন্ডাক্টর',
      'ভৌত রাশি',
      'পরিমাপ',
      'ভৌত জগত',
      'quantum',
      'atomic',
      'nuclear',
    ],
    patternId: 'physics-orbital',
  },

  // Chemistry chapters — molecular structure, bonds, orbitals, periodic, flask
  {
    domainKey: 'chemistry',
    keywords: [
      'পরমাণুর গঠন',
      'পরমাণু গঠন',
      'পদার্থের গঠন',
      'atomic structure',
      'atomic model',
      'bohr',
      'বোর',
      'রাদারফোর্ড',
      'অরবিটাল',
      'orbital',
      'ইলেকট্রন বিন্যাস',
      'electron configuration',
    ],
    patternId: 'chem-orbital',
  },
  {
    domainKey: 'chemistry',
    keywords: [
      'পর্যায় সারণি',
      'পর্যায় সারণি',
      'মৌলের পর্যায়বৃত্ত',
      'মৌলের পর্যায়বৃত্ত',
      'পর্যায়বৃত্ত',
      'পর্যায়বৃত্ত',
      'periodic',
      'গুণগত রসায়ন',
      'গুণগত রসায়ন',
    ],
    patternId: 'chem-periodic',
  },
  {
    domainKey: 'chemistry',
    keywords: ['বন্ধন', 'সংকরায়ন', 'সংকরায়ণ', 'bonding', 'bond', 'hybridization', 'আয়নিক', 'সমযোজী'],
    patternId: 'chem-bond',
  },
  {
    domainKey: 'chemistry',
    keywords: [
      'জৈব',
      'হাইড্রোকার্বন',
      'বেঞ্জিন',
      'অ্যালকোহল',
      'organic',
      'hydrocarbon',
      'benzene',
      'পলিমার',
      'খনিজ সম্পদ',
      'জীবাশ্ম',
      'পরিবেশ রসায়ন',
      'পরিবেশ রসায়ন',
    ],
    patternId: 'chem-molecule',
  },
  {
    domainKey: 'chemistry',
    keywords: [
      'মোল',
      'পরিমাণগত',
      'জারণ',
      'বিজারণ',
      'অম্ল',
      'ক্ষার',
      'বিক্রিয়া',
      'বিক্রিয়া',
      'দ্রবণ',
      'রসায়ন ও শক্তি',
      'তড়িৎ রসায়ন',
      'তড়িৎ রসায়ন',
      'আমাদের জীবনে রসায়ন',
      'ল্যাবরেটরি',
      'acid',
      'base',
      'titration',
      'reaction',
      'mole',
    ],
    patternId: 'chem-flask',
  },

  // Biology chapters — cell, leaf veins, DNA, physiology/ECG
  {
    domainKey: 'biology',
    keywords: [
      'কোষ',
      'বিভাজন',
      'মাইটোসিস',
      'মিয়োসিস',
      'অণুজীব',
      'ভাইরাস',
      'ব্যাকটেরিয়া',
      'প্রতিরক্ষা',
      'cell',
      'mitosis',
      'microbe',
      'immunity',
    ],
    patternId: 'bio-cell',
  },
  {
    domainKey: 'biology',
    keywords: [
      'উদ্ভিদ',
      'জীবনীশক্তি',
      'পুষ্টি',
      'শৈবাল',
      'ছত্রাক',
      'ব্রায়োফাইটা',
      'আবৃতবীজী',
      'নগ্নবীজী',
      'টিস্যু',
      'সালোকসংশ্লেষণ',
      'শ্বসন',
      'botany',
      'plant',
      'leaf',
    ],
    patternId: 'bio-botany',
  },
  {
    domainKey: 'biology',
    keywords: [
      'রক্ত',
      'হৃৎপিণ্ড',
      'সংবহন',
      'সঞ্চালন',
      'পরিপাক',
      'রেচন',
      'স্নায়ু',
      'সমন্বয়',
      'চলন ও অঙ্গচালনা',
      'মানব শারীরতত্ত্ব',
      'heart',
      'blood',
      'circulation',
      'physiology',
    ],
    patternId: 'bio-heart',
  },
  {
    domainKey: 'biology',
    keywords: [
      'dna',
      'rna',
      'জিন',
      'জিনতত্ত্ব',
      'বংশগতি',
      'বিবর্তন',
      'জৈবপ্রযুক্তি',
      'প্রজনন',
      'জীবের প্রজনন',
      'জীবের বংশগতি',
      'শ্রেণিবিন্যাস',
      'genetics',
      'evolution',
      'biotech',
      'heredity',
    ],
    patternId: 'bio-helix',
  },

  // General Math & Higher Math chapters
  {
    domainKey: 'math',
    keywords: ['ম্যাট্রিক্স', 'নির্ণায়ক', 'নির্ণায়ক', 'matrix', 'determinant'],
    patternId: 'math-matrix',
  },
  {
    domainKey: 'math',
    keywords: ['ত্রিকোণমিতি', 'ত্রিকোণমিতিক', 'দূরত্ব ও উচ্চতা', 'trigonometry', 'সাইন', 'কস'],
    patternId: 'math-trig',
  },
  {
    domainKey: 'math',
    keywords: ['সম্পাদ্য', 'অঙ্কন', 'construction', 'compass', 'ব্যবহারিক জ্যামিতি'],
    patternId: 'math-compass',
  },
  {
    domainKey: 'math',
    keywords: [
      'সরলরেখা',
      'বৃত্ত',
      'কনিক',
      'পরাবৃত্ত',
      'উপবৃত্ত',
      'অধিবৃত্ত',
      'স্থানাঙ্ক',
      'circle',
      'straight line',
      'conic',
      'coordinate',
    ],
    patternId: 'math-conic',
  },
  {
    domainKey: 'math',
    keywords: [
      'জ্যামিতি',
      'রেখা',
      'কোণ',
      'ত্রিভুজ',
      'চতুর্ভুজ',
      'পরিমিতি',
      'ক্ষেত্রফল',
      'geometry',
      'triangle',
      'mensuration',
    ],
    patternId: 'math-geometry',
  },
  {
    domainKey: 'math',
    keywords: [
      'অন্তরীকরণ',
      'যোগজীকরণ',
      'ক্যালকুলাস',
      'লিমিট',
      'ফাংশন',
      'বাস্তব সংখ্যা',
      'অসমতা',
      'বীজগাণিতিক',
      'সূচক',
      'লগারিদম',
      'ধারা',
      'সমীকরণ',
      'বহুপদী',
      'calculus',
      'differentiation',
      'integration',
      'polynomial',
      'function',
      'algebra',
      'equation',
      'logarithm',
    ],
    patternId: 'math-calculus',
  },
  {
    domainKey: 'math',
    keywords: [
      'বিন্যাস',
      'সমাবেশ',
      'সম্ভাবনা',
      'পরিসংখ্যান',
      'দ্বিপদী',
      'সেট',
      'probability',
      'permutation',
      'combination',
      'binomial',
      'statistics',
      'set',
    ],
    patternId: 'math-stats',
  },
  {
    domainKey: 'higher-math',
    keywords: ['গ্রাফ', 'লেখচিত্র', 'ভেক্টর', 'ঘন জ্যামিতি', 'graph', 'surface', 'solid geometry'],
    patternId: 'math-graph-surface',
  },

  // ICT chapters
  {
    domainKey: 'ict',
    keywords: [
      'সংখ্যা পদ্ধতি',
      'ডিজিটাল ডিভাইস',
      'লজিক গেট',
      'বাইনারি',
      'বুলিয়ান',
      'number system',
      'logic gate',
      'binary',
      'boolean',
    ],
    patternId: 'ict-binary',
  },
  {
    domainKey: 'ict',
    keywords: [
      'কমিউনিকেশন',
      'নেটওয়ার্ক',
      'নেটওয়ার্ক',
      'টপোলজি',
      'বিশ্বগ্রাম',
      'ইন্টারনেট',
      'network',
      'communication',
      'topology',
    ],
    patternId: 'ict-network',
  },
  {
    domainKey: 'ict',
    keywords: [
      'মাল্টিমিডিয়া',
      'গ্রাফিক্স',
      'পিক্সেল',
      'ডিজিটাল কনটেন্ট',
      'multimedia',
      'graphics',
      'pixel',
    ],
    patternId: 'ict-pixels',
  },
  {
    domainKey: 'ict',
    keywords: [
      'html',
      'ওয়েব',
      'ওয়েব',
      'প্রোগ্রামিং',
      'অ্যালগরিদম',
      'ফ্লোচার্ট',
      'programming',
      'coding',
      'web design',
    ],
    patternId: 'ict-code',
  },
  {
    domainKey: 'ict',
    keywords: ['ডেটাবেজ', 'ডাটাবেজ', 'sql', 'database', 'হার্ডওয়্যার', 'সার্কিট'],
    patternId: 'ict-circuit',
  },

  // Commerce chapters
  {
    domainKey: 'accounting',
    keywords: ['জাবেদা', 'খতিয়ান', 'রেওয়ামিল', 'রেওয়ামিল', 'নগদান', 'হিসাব', 'আর্থিক বিবরণী', 'ledger', 'journal', 'trial balance'],
    patternId: 'acc-ledger',
  },
  {
    domainKey: 'business',
    keywords: ['উদ্যোগ', 'ব্যবসায়', 'ব্যবসায়', 'মালিকানা', 'বিপণন', 'ব্যবস্থাপনা', 'entrepreneurship', 'business', 'marketing'],
    patternId: 'biz-briefcase',
  },
  {
    domainKey: 'finance',
    keywords: ['অর্থায়ন', 'মূলধন', 'সুদ', 'মুদ্রা', 'ব্যাংক', 'ঝুঁকি', 'finance', 'banking', 'currency', 'capital', 'interest'],
    patternId: 'fin-graph',
  },

  // Geography & BGS chapters
  {
    domainKey: 'geography',
    keywords: ['মানচিত্র', 'বায়ুমণ্ডল', 'ভূমিরূপ', 'নদী', 'জলবায়ু', 'অক্ষাংশ', 'map', 'contour', 'climate', 'atmosphere'],
    patternId: 'geo-topo',
  },
  {
    domainKey: 'bgs',
    keywords: ['বিশ্ব', 'মানচিত্র', 'সংবিধান', 'মুক্তিযুদ্ধ', 'সৌরজগৎ', 'রাষ্ট্র', 'জাতিসংঘ', 'globe', 'world', 'history'],
    patternId: 'bgs-globe',
  },

  // Religion chapters
  {
    domainKey: 'religion',
    keywords: ['আকাইদ', 'ইবাদত', 'সালাত', 'যাকাত', 'সিয়াম', 'আখলাক', 'তাওহীদ', 'কুরআন', 'হাদিস', 'ধর্ম'],
    patternId: 'islamic-star',
  },

  // Agriculture
  {
    domainKey: 'agriculture',
    keywords: ['ফসল', 'মাটি', 'মৃত্তিকা', 'বনায়ন', 'মৎস্য', 'পশুপালন', 'crop', 'soil'],
    patternId: 'agri-botany',
  },
];

interface SubjectDomainRule {
  domainKey: LearnBannerDomainKey;
  keywords: string[];
  paletteId: string;
  defaultPattern: LearnBannerPatternId;
}

/**
 * Ordered specifically so 2nd-paper and specialized subjects match BEFORE broader prefixes
 * (e.g. "Higher Mathematics" before "Mathematics", "Bangla 2nd Paper" before "Bangla").
 */
const SUBJECT_DOMAIN_RULES: readonly SubjectDomainRule[] = [
  {
    domainKey: 'higher-math',
    keywords: ['higher math', 'higher mathematics', 'উচ্চতর গণিত', 'উচ্চতর গনিত', 'উচ্চতর'],
    paletteId: 'dark-cyan-higher-math',
    defaultPattern: 'math-graph-surface',
  },
  {
    domainKey: 'math',
    keywords: ['general math', 'general mathematics', 'mathematics', 'math', 'গণিত', 'গনিত', 'সাধারণ গণিত'],
    paletteId: 'indigo-math',
    defaultPattern: 'math-geometry',
  },
  {
    domainKey: 'physics',
    keywords: ['physics', 'পদার্থবিজ্ঞান', 'পদার্থ বিজ্ঞান', 'পদার্থ'],
    paletteId: 'deep-blue-physics',
    defaultPattern: 'physics-waves',
  },
  {
    domainKey: 'chemistry',
    keywords: ['chemistry', 'রসায়ন', 'রসায়ন'],
    paletteId: 'deep-violet-chemistry',
    defaultPattern: 'chem-molecule',
  },
  {
    domainKey: 'biology',
    keywords: ['biology', 'botany', 'zoology', 'জীববিজ্ঞান', 'জীব বিজ্ঞান'],
    paletteId: 'emerald-biology',
    defaultPattern: 'bio-cell',
  },
  {
    domainKey: 'ict',
    keywords: ['ict', 'computer', 'তথ্য ও যোগাযোগ', 'তথ্য প্রযুক্তি', 'তথ্য ও যোগাযোগ প্রযুক্তি'],
    paletteId: 'deep-teal-ict',
    defaultPattern: 'ict-circuit',
  },
  {
    domainKey: 'bgs',
    keywords: [
      'bangladesh & global',
      'bangladesh and global',
      'global studies',
      'bgs',
      'বাংলাদেশ ও বিশ্বপরিচয়',
      'বাংলাদেশ ও বিশ্বপরিচয়',
      'বিশ্বপরিচয়',
      'বিশ্বপরিচয়',
      'বিজিএস',
    ],
    paletteId: 'antique-gold-bgs',
    defaultPattern: 'bgs-globe',
  },
  {
    domainKey: 'bangla-2nd',
    keywords: [
      'bangla 2nd',
      'bangla ii',
      'bengali 2nd',
      'বাংলা ২য়',
      'বাংলা ২য়',
      'বাংলা দ্বিতীয়',
      'বাংলা দ্বিতীয়',
      'বাংলা ব্যাকরণ',
      'ব্যাকরণ ও নির্মিতি',
    ],
    paletteId: 'terracotta-bangla-2nd',
    defaultPattern: 'bangla-grammar',
  },
  {
    domainKey: 'bangla-1st',
    keywords: [
      'bangla 1st',
      'bangla i',
      'bangla',
      'bengali',
      'বাংলা ১ম',
      'বাংলা প্রথম',
      'বাংলা সাহিত্য',
      'বাংলা',
    ],
    paletteId: 'burgundy-bangla-1st',
    defaultPattern: 'bangla-folio',
  },
  {
    domainKey: 'english-2nd',
    keywords: [
      'english 2nd',
      'english ii',
      'ইংরেজি ২য়',
      'ইংরেজি ২য়',
      'ইংরেজী ২য়',
      'ইংরেজী ২য়',
      'ইংরেজি দ্বিতীয়',
      'ইংরেজি দ্বিতীয়',
      'english grammar',
    ],
    paletteId: 'slate-teal-english-2nd',
    defaultPattern: 'english-grammar',
  },
  {
    domainKey: 'english-1st',
    keywords: ['english 1st', 'english i', 'english', 'ইংরেজি', 'ইংরেজী'],
    paletteId: 'sapphire-english-1st',
    defaultPattern: 'english-quill',
  },
  {
    domainKey: 'geography',
    keywords: ['geography', 'ভূগোল ও পরিবেশ', 'ভূগোল'],
    paletteId: 'olive-geography',
    defaultPattern: 'geo-topo',
  },
  {
    domainKey: 'accounting',
    keywords: ['accounting', 'হিসাববিজ্ঞান', 'হিসাব বিজ্ঞান'],
    paletteId: 'jade-accounting',
    defaultPattern: 'acc-ledger',
  },
  {
    domainKey: 'business',
    keywords: [
      'business entrepreneurship',
      'entrepreneurship',
      'business studies',
      'business',
      'ব্যবসায় উদ্যোগ',
      'ব্যবসায় উদ্যোগ',
      'ব্যবসায় শিক্ষা',
      'ব্যবসায়',
    ],
    paletteId: 'copper-business',
    defaultPattern: 'biz-briefcase',
  },
  {
    domainKey: 'finance',
    keywords: ['finance & banking', 'finance and banking', 'finance', 'banking', 'ফিন্যান্স ও ব্যাংকিং', 'ফিন্যান্স', 'ব্যাংকিং'],
    paletteId: 'plum-finance',
    defaultPattern: 'fin-graph',
  },
  {
    domainKey: 'religion',
    keywords: [
      'religion',
      'islam',
      'islamic',
      'hindu',
      'buddhist',
      'christian',
      'ইসলাম ও নৈতিক শিক্ষা',
      'ইসলাম শিক্ষা',
      'ইসলাম',
      'হিন্দুধর্ম',
      'বৌদ্ধধর্ম',
      'খ্রিস্টধর্ম',
      'ধর্ম ও নৈতিক শিক্ষা',
      'ধর্ম',
    ],
    paletteId: 'royal-blue-religion',
    defaultPattern: 'islamic-star',
  },
  {
    domainKey: 'humanities',
    keywords: ['history', 'civics', 'sociology', 'psychology', 'logic', 'ইতিহাস', 'পৌরনীতি', 'সমাজবিজ্ঞান', 'সমাজকর্ম', 'মনোবিজ্ঞান', 'যুক্তিবিদ্যা'],
    paletteId: 'antique-gold-bgs',
    defaultPattern: 'humanities-pillars',
  },
  {
    domainKey: 'general-science',
    keywords: ['general science', 'science', 'বিজ্ঞান', 'সাধারণ বিজ্ঞান'],
    paletteId: 'slate-teal-english-2nd',
    defaultPattern: 'science-prism',
  },
  {
    domainKey: 'agriculture',
    keywords: ['agriculture', 'কৃষি', 'কৃষিশিক্ষা'],
    paletteId: 'olive-geography',
    defaultPattern: 'agri-botany',
  },
];

const PALETTE_BY_ID = new Map<string, LearnBannerPalette>([
  [FEATURED_FULL_LECTURE_PALETTE.id, FEATURED_FULL_LECTURE_PALETTE],
  ...BANNER_PALETTES.map((p): [string, LearnBannerPalette] => [p.id, p]),
  ...EXTRA_PALETTE_ENTRIES.map((p): [string, LearnBannerPalette] => [p.id, p]),
]);

export const FALLBACK_BANNER_SPEC: LearnBannerSpec = {
  cacheKey: 'fallback',
  kind: 'lecture',
  domainKey: 'general',
  isFeatured: false,
  palette: BANNER_PALETTES[0],
  patternId: 'math-geometry',
  layoutId: 'editorial-left',
  titleScale: 'lg',
  isFallback: true,
};

export function hashBannerSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

export function resolveTitleScale(title: string, isFeatured: boolean): LearnBannerTitleScale {
  const clean = String(title || '').trim();
  const len = clean.length;
  const hasBengali = /[\u0980-\u09FF]/.test(clean);
  const effectiveLen = hasBengali ? Math.round(len * 1.15) : len;

  if (isFeatured) {
    if (effectiveLen <= 18) return 'xl';
    if (effectiveLen <= 34) return 'lg';
    if (effectiveLen <= 54) return 'md';
    return 'sm';
  }

  if (effectiveLen <= 16) return 'xl';
  if (effectiveLen <= 30) return 'lg';
  if (effectiveLen <= 50) return 'md';
  return 'sm';
}

function matchSubjectDomain(text: string): SubjectDomainRule | null {
  const normalized = String(text || '').trim().toLowerCase();
  if (!normalized) return null;
  for (const rule of SUBJECT_DOMAIN_RULES) {
    if (rule.keywords.some((kw) => normalized.includes(kw))) {
      return rule;
    }
  }
  return null;
}

function matchChapterTopic(
  text: string,
  preferredDomain?: LearnBannerDomainKey,
  allowCrossDomain = true
): ChapterTopicRule | null {
  const normalized = String(text || '').trim().toLowerCase();
  if (!normalized) return null;

  // First pass: prefer topic rules matching the parent subject (higher-math & math share topic motifs)
  if (preferredDomain) {
    for (const rule of CHAPTER_TOPIC_RULES) {
      const matchesDomain =
        rule.domainKey === preferredDomain ||
        (preferredDomain === 'higher-math' && rule.domainKey === 'math') ||
        (preferredDomain === 'math' && rule.domainKey === 'higher-math');
      if (matchesDomain && rule.keywords.some((kw) => normalized.includes(kw))) {
        return rule;
      }
    }
    if (!allowCrossDomain) return null;
  }

  // Second pass: match any topic keyword only when parent subject is unknown/general
  for (const rule of CHAPTER_TOPIC_RULES) {
    if (rule.keywords.some((kw) => normalized.includes(kw))) {
      return rule;
    }
  }
  return null;
}

const memoryCache = new Map<string, LearnBannerSpec>();
let persistedRegistry: Record<string, CachedBannerRecord> | null = null;

function loadPersistedRegistry(): Record<string, CachedBannerRecord> {
  if (persistedRegistry) return persistedRegistry;
  persistedRegistry = {};
  try {
    if (typeof window === 'undefined' || !window.localStorage) return persistedRegistry;
    const raw = window.localStorage.getItem(BANNER_CACHE_STORAGE_KEY);
    if (!raw) return persistedRegistry;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      persistedRegistry = parsed as Record<string, CachedBannerRecord>;
    }
  } catch {
    persistedRegistry = {};
  }
  return persistedRegistry;
}

function savePersistedRecord(key: string, record: CachedBannerRecord): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const registry = loadPersistedRegistry();
    registry[key] = record;

    const keys = Object.keys(registry);
    if (keys.length > MAX_STORED_RECORDS) {
      const overflow = keys.length - MAX_STORED_RECORDS;
      for (let i = 0; i < overflow; i++) {
        delete registry[keys[i]];
      }
    }

    window.localStorage.setItem(BANNER_CACHE_STORAGE_KEY, JSON.stringify(registry));
  } catch {
    // Ignore storage quota / private mode restrictions cleanly
  }
}

export function clearBannerCacheForTests(): void {
  memoryCache.clear();
  persistedRegistry = null;
}

export function getOrGenerateLearnBanner(input: LearnBannerInput): LearnBannerSpec {
  try {
    const kind: LearnBannerKind = input.kind;
    const id = String(input.id || '').trim();
    const title = String(input.title || '').trim();
    const isFeatured = kind === 'lecture' && Boolean(input.isFullLecture);
    const subjectHint = String(input.subjectHint || '').trim();
    const titleScale = resolveTitleScale(title, isFeatured);

    const subjectRule = matchSubjectDomain(subjectHint);
    const titleRule = matchSubjectDomain(title);
    const hasParentSubject = Boolean(subjectRule);
    const topicRule = matchChapterTopic(
      title,
      subjectRule?.domainKey || titleRule?.domainKey,
      !hasParentSubject
    );

    const resolvedRule =
      kind === 'subject'
        ? matchSubjectDomain(`${title} ${subjectHint}`)
        : subjectRule ||
          titleRule ||
          (topicRule?.domainKey
            ? SUBJECT_DOMAIN_RULES.find((r) => r.domainKey === topicRule.domainKey) || null
            : null);

    const identity = id || title.toLowerCase();
    const domainTag: LearnBannerDomainKey = resolvedRule?.domainKey || 'general';
    const stableSeed =
      kind === 'subject'
        ? `${kind}:${identity}:${domainTag}`
        : `${kind}:${identity}:${domainTag}:${topicRule?.patternId || 'subject-default'}:${isFeatured ? 'featured' : 'regular'}`;
    const cacheKey = `${kind}_${hashBannerSeed(stableSeed).toString(36)}`;
    const memKey = `${cacheKey}_${titleScale}`;

    const cached = memoryCache.get(memKey);
    if (cached) return cached;

    const registry = loadPersistedRegistry();
    const stored = registry[cacheKey];
    if (
      stored &&
      stored.v === BANNER_CACHE_VERSION &&
      stored.isFeatured === isFeatured &&
      PALETTE_BY_ID.has(stored.paletteId)
    ) {
      const restored: LearnBannerSpec = {
        cacheKey,
        kind,
        domainKey: stored.domainKey || domainTag,
        isFeatured,
        palette: PALETTE_BY_ID.get(stored.paletteId)!,
        patternId: stored.patternId,
        layoutId: stored.layoutId,
        titleScale,
        isFallback: false,
      };
      memoryCache.set(memKey, restored);
      return restored;
    }

    let palette: LearnBannerPalette;
    let patternId: LearnBannerPatternId;
    let layoutId: LearnBannerLayoutId;
    const domainKey: LearnBannerDomainKey = resolvedRule?.domainKey || 'general';

    const primaryHash = hashBannerSeed(`${kind}|${identity}|v5`);
    const secondaryHash = hashBannerSeed(`pattern|${identity}|${kind}`);
    const layoutHash = hashBannerSeed(`layout|${identity}`);
    const isSecondPaper =
      /\b(2nd|ii)\b/i.test(title) ||
      title.includes('২য়') ||
      title.includes('২য়') ||
      title.includes('দ্বিতীয়') ||
      title.includes('দ্বিতীয়');

    if (isFeatured) {
      palette = FEATURED_FULL_LECTURE_PALETTE;
      patternId = 'featured-rays';
      layoutId = 'editorial-left';
    } else if (kind === 'subject') {
      if (resolvedRule && PALETTE_BY_ID.has(resolvedRule.paletteId)) {
        palette = PALETTE_BY_ID.get(resolvedRule.paletteId)!;
        patternId = resolvedRule.defaultPattern;
      } else {
        palette = BANNER_PALETTES[primaryHash % BANNER_PALETTES.length];
        patternId = REGULAR_PATTERNS[secondaryHash % REGULAR_PATTERNS.length];
      }
      layoutId = isSecondPaper ? 'split-accent' : 'editorial-left';
      // Ensure 2nd paper differs cleanly from 1st paper even if a shared domain matched
      if (isSecondPaper && resolvedRule?.domainKey === 'physics') {
        patternId = 'physics-electric';
      } else if (isSecondPaper && resolvedRule?.domainKey === 'chemistry') {
        patternId = 'chem-bond';
      } else if (isSecondPaper && resolvedRule?.domainKey === 'biology') {
        patternId = 'bio-helix';
      } else if (isSecondPaper && resolvedRule?.domainKey === 'math') {
        patternId = 'math-trig';
      } else if (isSecondPaper && resolvedRule?.domainKey === 'higher-math') {
        patternId = 'math-conic';
      }
    } else if (resolvedRule) {
      const familyPalettes = SUBJECT_CHAPTER_PALETTES[resolvedRule.domainKey] || [
        PALETTE_BY_ID.get(resolvedRule.paletteId) || BANNER_PALETTES[0],
      ];
      palette = familyPalettes[primaryHash % familyPalettes.length];
      // Topic-specific motif when recognized, else fall back cleanly to the parent subject's motif
      patternId = topicRule ? topicRule.patternId : resolvedRule.defaultPattern;
      layoutId = REGULAR_LAYOUTS[layoutHash % (kind === 'chapter' ? 2 : REGULAR_LAYOUTS.length)];
    } else {
      palette = BANNER_PALETTES[primaryHash % BANNER_PALETTES.length];
      patternId = REGULAR_PATTERNS[secondaryHash % REGULAR_PATTERNS.length];
      layoutId = REGULAR_LAYOUTS[layoutHash % REGULAR_LAYOUTS.length];
    }

    const spec: LearnBannerSpec = {
      cacheKey,
      kind,
      domainKey,
      isFeatured,
      palette,
      patternId,
      layoutId,
      titleScale,
      isFallback: false,
    };

    memoryCache.set(memKey, spec);
    savePersistedRecord(cacheKey, {
      domainKey,
      paletteId: palette.id,
      patternId,
      layoutId,
      isFeatured,
      v: BANNER_CACHE_VERSION,
    });

    return spec;
  } catch {
    return {
      ...FALLBACK_BANNER_SPEC,
      kind: input?.kind || 'lecture',
      isFeatured: input?.kind === 'lecture' && Boolean(input?.isFullLecture),
      palette:
        input?.kind === 'lecture' && input?.isFullLecture
          ? FEATURED_FULL_LECTURE_PALETTE
          : BANNER_PALETTES[0],
      titleScale: resolveTitleScale(input?.title || '', Boolean(input?.isFullLecture)),
    };
  }
}

export function buildBannerBackgroundStyle(palette: LearnBannerPalette): string {
  return [
    `radial-gradient(ellipse 56% 72% at 90% 42%, ${palette.glowPrimary} 0%, transparent 68%)`,
    `radial-gradient(ellipse 46% 58% at 76% 96%, ${palette.glowSecondary} 0%, transparent 66%)`,
    `linear-gradient(${palette.angle}deg, ${palette.stopStart} 0%, ${palette.stopMid} 54%, ${palette.stopEnd} 100%)`,
  ].join(', ');
}
