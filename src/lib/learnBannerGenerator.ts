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
const BANNER_CACHE_VERSION = 6;
const MAX_STORED_RECORDS = 600;

export const FEATURED_FULL_LECTURE_PALETTE: LearnBannerPalette = {
  id: 'featured-obsidian-gold',
  stopStart: '#0D1017',
  stopMid: '#1C170E',
  stopEnd: '#332611',
  glowPrimary: 'rgba(196, 152, 68, 0.16)',
  glowSecondary: 'rgba(142, 106, 42, 0.10)',
  patternColor: '#E0C792',
  accentColor: '#C9A258',
  borderTint: 'rgba(209, 173, 104, 0.28)',
  kickerColor: '#ECE0C6',
  angle: 130,
};

/**
 * Deep, muted tonal palettes matching the SSC 2027 academic system.
 * Zero neon, zero pink, zero rainbow saturation — built for crisp white title contrast.
 */
export const BANNER_PALETTES: readonly LearnBannerPalette[] = [
  // 0: Physics — Blue / Cyan
  {
    id: 'deep-blue-physics',
    stopStart: '#061326',
    stopMid: '#0A2B52',
    stopEnd: '#0D4B73',
    glowPrimary: 'rgba(14, 165, 233, 0.22)',
    glowSecondary: 'rgba(56, 189, 248, 0.14)',
    patternColor: '#BAE6FD',
    accentColor: '#38BDF8',
    borderTint: 'rgba(56, 189, 248, 0.28)',
    kickerColor: '#E0F2FE',
    angle: 132,
  },
  // 1: Chemistry — Green / Emerald
  {
    id: 'deep-violet-chemistry',
    stopStart: '#051A13',
    stopMid: '#0A3628',
    stopEnd: '#0E523D',
    glowPrimary: 'rgba(16, 185, 129, 0.22)',
    glowSecondary: 'rgba(52, 211, 153, 0.14)',
    patternColor: '#A7F3D0',
    accentColor: '#34D399',
    borderTint: 'rgba(52, 211, 153, 0.28)',
    kickerColor: '#D1FAE5',
    angle: 128,
  },
  // 2: Biology — Teal / Green
  {
    id: 'emerald-biology',
    stopStart: '#051817',
    stopMid: '#0A3331',
    stopEnd: '#104E49',
    glowPrimary: 'rgba(20, 184, 166, 0.22)',
    glowSecondary: 'rgba(52, 211, 153, 0.12)',
    patternColor: '#99F6E4',
    accentColor: '#2DD4BF',
    borderTint: 'rgba(45, 212, 191, 0.28)',
    kickerColor: '#CCFBF1',
    angle: 130,
  },
  // 3: General Mathematics — Violet / Purple
  {
    id: 'indigo-math',
    stopStart: '#120A26',
    stopMid: '#26144D',
    stopEnd: '#3B1F76',
    glowPrimary: 'rgba(139, 92, 246, 0.22)',
    glowSecondary: 'rgba(167, 139, 250, 0.14)',
    patternColor: '#DDD6FE',
    accentColor: '#A78BFA',
    borderTint: 'rgba(167, 139, 250, 0.28)',
    kickerColor: '#EDE9FE',
    angle: 134,
  },
  // 4: Higher Mathematics — Indigo
  {
    id: 'dark-cyan-higher-math',
    stopStart: '#0A0E28',
    stopMid: '#171E54',
    stopEnd: '#252F7D',
    glowPrimary: 'rgba(99, 102, 241, 0.22)',
    glowSecondary: 'rgba(129, 140, 248, 0.14)',
    patternColor: '#C7D2FE',
    accentColor: '#818CF8',
    borderTint: 'rgba(129, 140, 248, 0.28)',
    kickerColor: '#E0E7FF',
    angle: 132,
  },
  // 5: ICT — Cyan / Blue
  {
    id: 'deep-teal-ict',
    stopStart: '#05151F',
    stopMid: '#0A2E41',
    stopEnd: '#104762',
    glowPrimary: 'rgba(6, 182, 212, 0.22)',
    glowSecondary: 'rgba(59, 130, 246, 0.14)',
    patternColor: '#A5F3FC',
    accentColor: '#22D3EE',
    borderTint: 'rgba(34, 211, 238, 0.28)',
    kickerColor: '#CFFAFE',
    angle: 126,
  },
  // 6: Bangla 1st Paper — Restrained Rose
  {
    id: 'burgundy-bangla-1st',
    stopStart: '#1B0A10',
    stopMid: '#361420',
    stopEnd: '#521E30',
    glowPrimary: 'rgba(190, 82, 108, 0.18)',
    glowSecondary: 'rgba(225, 118, 140, 0.10)',
    patternColor: '#F3CBD5',
    accentColor: '#E0899D',
    borderTint: 'rgba(224, 137, 157, 0.26)',
    kickerColor: '#F9E3E8',
    angle: 134,
  },
  // 7: Bangla 2nd Paper — Deep Rose / Wine
  {
    id: 'terracotta-bangla-2nd',
    stopStart: '#1E0C12',
    stopMid: '#3C1824',
    stopEnd: '#5B2537',
    glowPrimary: 'rgba(180, 86, 102, 0.18)',
    glowSecondary: 'rgba(138, 58, 72, 0.10)',
    patternColor: '#ECC6CE',
    accentColor: '#D68696',
    borderTint: 'rgba(214, 134, 150, 0.24)',
    kickerColor: '#F5DFE4',
    angle: 128,
  },
  // 8: English 1st Paper — Warm Amber
  {
    id: 'sapphire-english-1st',
    stopStart: '#1D1206',
    stopMid: '#3A230B',
    stopEnd: '#593610',
    glowPrimary: 'rgba(217, 119, 6, 0.20)',
    glowSecondary: 'rgba(251, 191, 36, 0.12)',
    patternColor: '#FDE68A',
    accentColor: '#FBBF24',
    borderTint: 'rgba(251, 191, 36, 0.26)',
    kickerColor: '#FEF3C7',
    angle: 130,
  },
  // 9: English 2nd Paper — Deep Amber / Bronze
  {
    id: 'slate-teal-english-2nd',
    stopStart: '#1B1105',
    stopMid: '#35220A',
    stopEnd: '#52340F',
    glowPrimary: 'rgba(202, 138, 4, 0.18)',
    glowSecondary: 'rgba(245, 158, 11, 0.10)',
    patternColor: '#FBE0A0',
    accentColor: '#F5B53B',
    borderTint: 'rgba(245, 181, 59, 0.24)',
    kickerColor: '#FDF0CF',
    angle: 128,
  },
  // 10: Bangladesh & Global Studies — Antique gold
  {
    id: 'antique-gold-bgs',
    stopStart: '#181207',
    stopMid: '#33260F',
    stopEnd: '#4F3B18',
    glowPrimary: 'rgba(178, 142, 74, 0.14)',
    glowSecondary: 'rgba(118, 92, 42, 0.10)',
    patternColor: '#E3D5B2',
    accentColor: '#C4AA76',
    borderTint: 'rgba(202, 178, 128, 0.20)',
    kickerColor: '#EFE6D1',
    angle: 132,
  },
  // 11: Geography — Olive green
  {
    id: 'olive-geography',
    stopStart: '#101409',
    stopMid: '#232B13',
    stopEnd: '#37441F',
    glowPrimary: 'rgba(128, 146, 82, 0.14)',
    glowSecondary: 'rgba(80, 96, 48, 0.10)',
    patternColor: '#D0D8BA',
    accentColor: '#A2B480',
    borderTint: 'rgba(170, 184, 138, 0.20)',
    kickerColor: '#E2E7D3',
    angle: 130,
  },
  // 12: Accounting — Jade green
  {
    id: 'jade-accounting',
    stopStart: '#071712',
    stopMid: '#103126',
    stopEnd: '#194D3C',
    glowPrimary: 'rgba(72, 152, 126, 0.14)',
    glowSecondary: 'rgba(38, 102, 82, 0.10)',
    patternColor: '#B9DACD',
    accentColor: '#80B9A5',
    borderTint: 'rgba(140, 190, 173, 0.20)',
    kickerColor: '#D4EAE1',
    angle: 130,
  },
  // 13: Business Entrepreneurship — Copper brown
  {
    id: 'copper-business',
    stopStart: '#1A0F08',
    stopMid: '#372011',
    stopEnd: '#57331C',
    glowPrimary: 'rgba(172, 110, 68, 0.14)',
    glowSecondary: 'rgba(112, 68, 38, 0.10)',
    patternColor: '#E0C8B7',
    accentColor: '#C09474',
    borderTint: 'rgba(198, 156, 128, 0.20)',
    kickerColor: '#EDE0D6',
    angle: 128,
  },
  // 14: Finance & Banking — Deep plum
  {
    id: 'plum-finance',
    stopStart: '#160B18',
    stopMid: '#2E1733',
    stopEnd: '#492551',
    glowPrimary: 'rgba(146, 94, 158, 0.14)',
    glowSecondary: 'rgba(94, 56, 106, 0.10)',
    patternColor: '#DAC3DE',
    accentColor: '#B08AB9',
    borderTint: 'rgba(184, 148, 192, 0.20)',
    kickerColor: '#E8DAEB',
    angle: 134,
  },
  // 15: Religion — Royal blue
  {
    id: 'royal-blue-religion',
    stopStart: '#070E24',
    stopMid: '#10204F',
    stopEnd: '#1B347A',
    glowPrimary: 'rgba(82, 114, 204, 0.14)',
    glowSecondary: 'rgba(46, 72, 148, 0.10)',
    patternColor: '#C3CFF0',
    accentColor: '#8EA2DC',
    borderTint: 'rgba(154, 174, 224, 0.20)',
    kickerColor: '#DAE2F5',
    angle: 132,
  },
] as const;

/**
 * Subtle tonal variations strictly within each subject's own color family,
 * so sibling chapters stay clearly recognizable while avoiding flat repetition.
 */
const SUBJECT_CHAPTER_PALETTES: Record<LearnBannerDomainKey, readonly LearnBannerPalette[]> = {
  physics: [
    BANNER_PALETTES[0],
    {
      ...BANNER_PALETTES[0],
      id: 'deep-blue-physics-alt',
      stopStart: '#051121',
      stopMid: '#092547',
      stopEnd: '#0D4068',
      angle: 140,
    },
    {
      ...BANNER_PALETTES[0],
      id: 'deep-blue-physics-slate',
      stopStart: '#07172E',
      stopMid: '#0C325F',
      stopEnd: '#105482',
      angle: 124,
    },
  ],
  chemistry: [
    BANNER_PALETTES[1],
    {
      ...BANNER_PALETTES[1],
      id: 'deep-violet-chemistry-alt',
      stopStart: '#041610',
      stopMid: '#082E22',
      stopEnd: '#0C4634',
      angle: 138,
    },
    {
      ...BANNER_PALETTES[1],
      id: 'deep-violet-chemistry-dusk',
      stopStart: '#061F17',
      stopMid: '#0B3E2E',
      stopEnd: '#115D45',
      angle: 122,
    },
  ],
  biology: [
    BANNER_PALETTES[2],
    {
      ...BANNER_PALETTES[2],
      id: 'emerald-biology-alt',
      stopStart: '#041413',
      stopMid: '#082B29',
      stopEnd: '#0D423E',
      angle: 138,
    },
    {
      ...BANNER_PALETTES[2],
      id: 'emerald-biology-moss',
      stopStart: '#061D1B',
      stopMid: '#0C3B38',
      stopEnd: '#135953',
      angle: 122,
    },
  ],
  math: [
    BANNER_PALETTES[3],
    {
      ...BANNER_PALETTES[3],
      id: 'indigo-math-alt',
      stopStart: '#0F0820',
      stopMid: '#201142',
      stopEnd: '#321B66',
      angle: 142,
    },
    {
      ...BANNER_PALETTES[3],
      id: 'indigo-math-dusk',
      stopStart: '#150C2D',
      stopMid: '#2C1859',
      stopEnd: '#442585',
      angle: 124,
    },
  ],
  'higher-math': [
    BANNER_PALETTES[4],
    {
      ...BANNER_PALETTES[4],
      id: 'dark-cyan-higher-math-alt',
      stopStart: '#080B22',
      stopMid: '#131946',
      stopEnd: '#1F286B',
      angle: 140,
    },
    {
      ...BANNER_PALETTES[4],
      id: 'dark-cyan-higher-math-slate',
      stopStart: '#0C1130',
      stopMid: '#1B2361',
      stopEnd: '#2B368F',
      angle: 122,
    },
  ],
  ict: [
    BANNER_PALETTES[5],
    {
      ...BANNER_PALETTES[5],
      id: 'deep-teal-ict-alt',
      stopStart: '#04121B',
      stopMid: '#082737',
      stopEnd: '#0D3D54',
      angle: 136,
    },
    {
      ...BANNER_PALETTES[5],
      id: 'deep-teal-ict-slate',
      stopStart: '#061925',
      stopMid: '#0C354A',
      stopEnd: '#135170',
      angle: 120,
    },
  ],
  'bangla-1st': [
    BANNER_PALETTES[6],
    {
      ...BANNER_PALETTES[6],
      id: 'burgundy-bangla-1st-alt',
      stopStart: '#16080D',
      stopMid: '#2E101A',
      stopEnd: '#471928',
      angle: 124,
    },
  ],
  'bangla-2nd': [
    BANNER_PALETTES[7],
    {
      ...BANNER_PALETTES[7],
      id: 'terracotta-bangla-2nd-alt',
      stopStart: '#17090E',
      stopMid: '#31131D',
      stopEnd: '#4D1F2E',
      angle: 138,
    },
  ],
  'english-1st': [
    BANNER_PALETTES[8],
    {
      ...BANNER_PALETTES[8],
      id: 'sapphire-english-1st-alt',
      stopStart: '#170E05',
      stopMid: '#301D09',
      stopEnd: '#4C2E0D',
      angle: 140,
    },
  ],
  'english-2nd': [
    BANNER_PALETTES[9],
    {
      ...BANNER_PALETTES[9],
      id: 'slate-teal-english-2nd-alt',
      stopStart: '#150D04',
      stopMid: '#2B1B08',
      stopEnd: '#442B0C',
      angle: 138,
    },
  ],
  bgs: [
    BANNER_PALETTES[10],
    {
      ...BANNER_PALETTES[10],
      id: 'antique-gold-bgs-alt',
      stopStart: '#140F06',
      stopMid: '#2B200C',
      stopEnd: '#433214',
      angle: 122,
    },
  ],
  geography: [
    BANNER_PALETTES[11],
    {
      ...BANNER_PALETTES[11],
      id: 'olive-geography-alt',
      stopStart: '#0D1007',
      stopMid: '#1D2410',
      stopEnd: '#2F3A1A',
      angle: 140,
    },
  ],
  accounting: [
    BANNER_PALETTES[12],
    {
      ...BANNER_PALETTES[12],
      id: 'jade-accounting-alt',
      stopStart: '#06130F',
      stopMid: '#0D2920',
      stopEnd: '#154233',
      angle: 122,
    },
  ],
  business: [
    BANNER_PALETTES[13],
    {
      ...BANNER_PALETTES[13],
      id: 'copper-business-alt',
      stopStart: '#160C06',
      stopMid: '#2F1B0E',
      stopEnd: '#4A2B17',
      angle: 138,
    },
  ],
  finance: [
    BANNER_PALETTES[14],
    {
      ...BANNER_PALETTES[14],
      id: 'plum-finance-alt',
      stopStart: '#120914',
      stopMid: '#26132B',
      stopEnd: '#3E1F45',
      angle: 124,
    },
  ],
  religion: [
    BANNER_PALETTES[15],
    {
      ...BANNER_PALETTES[15],
      id: 'royal-blue-religion-alt',
      stopStart: '#060B1E',
      stopMid: '#0D1A42',
      stopEnd: '#162B67',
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
