import type {
  Chapter,
  ChapterLibraryCategory,
  ChapterLibraryChapter,
  ChapterLibrarySubject,
  Course,
  CourseCategory,
  Subject,
} from '../types';
import { normalizeLibraryName } from './chapterLibraryParser';

const BENGALI_DIGITS: Readonly<Record<string, string>> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

const MAX_CHAPTER_SERIAL = 9999;
const UNORDERED_CHAPTER_BASE = 100000;

const BENGALI_ORDINAL_ENTRIES: ReadonlyArray<[string, number]> = [
  ['প্রথম', 1],
  ['দ্বিতীয়', 2],
  ['দ্বিতিয়', 2],
  ['তৃতীয়', 3],
  ['তৃতিয়', 3],
  ['চতুর্থ', 4],
  ['পঞ্চম', 5],
  ['ষষ্ঠ', 6],
  ['সপ্তম', 7],
  ['অষ্টম', 8],
  ['নবম', 9],
  ['দশম', 10],
  ['একাদশ', 11],
  ['দ্বাদশ', 12],
  ['ত্রয়োদশ', 13],
  ['চতুর্দশ', 14],
  ['পঞ্চদশ', 15],
  ['ষোড়শ', 16],
  ['সপ্তদশ', 17],
  ['অষ্টাদশ', 18],
  ['ঊনবিংশ', 19],
  ['বিংশ', 20],
];

const BENGALI_ORDINAL_MAP = new Map<string, number>(
  BENGALI_ORDINAL_ENTRIES.map(([word, num]) => [word.normalize('NFC'), num])
);

const BENGALI_ORDINAL_PATTERN = Array.from(BENGALI_ORDINAL_MAP.keys())
  .sort((a, b) => b.length - a.length)
  .join('|');

const CHAPTER_WORD_BN = 'অধ্যায়'.normalize('NFC');
const CHAPTER_KEYWORD_PATTERN = `(?:chapter|chap\\.?|ch\\.?|${CHAPTER_WORD_BN})`;
const ORDINAL_SUFFIX_PATTERN = `(?:st|nd|rd|th|ম|${'য়'.normalize('NFC')}|র্থ|ষ্ঠ|শ|তম)`;

const LEADING_KEYWORD_NUM_RE = new RegExp(
  `^${CHAPTER_KEYWORD_PATTERN}\\s*[-–—:.ঃ#]?\\s*([0-9]{1,4})(?![0-9])`,
  'i'
);
const LEADING_NUM_KEYWORD_RE = new RegExp(
  `^([0-9]{1,4})\\s*${ORDINAL_SUFFIX_PATTERN}?\\s*[-–—:.ঃ]?\\s*${CHAPTER_KEYWORD_PATTERN}(?![a-z\\u0980-\\u09FF])`,
  'i'
);
const LEADING_BN_ORDINAL_KEYWORD_RE = new RegExp(
  `^(${BENGALI_ORDINAL_PATTERN})\\s*[-–—:.ঃ]?\\s*${CHAPTER_WORD_BN}(?![a-z\\u0980-\\u09FF])`,
  'i'
);
const LEADING_HASH_NUM_RE = /^#\s*([0-9]{1,3})(?![0-9])/;
const LEADING_BARE_SERIAL_RE = /^([0-9]{1,3})(?:\s*[.)ঃ]|\s*:(?=\s+\S)|\s*[-–—]\s+)(?![0-9])/;

const TRAILING_KEYWORD_NUM_RE = new RegExp(
  `(?:[(|[\\-–—/]\\s*)${CHAPTER_KEYWORD_PATTERN}\\s*[-–—:.ঃ#]?\\s*([0-9]{1,4})(?![0-9])\\s*[)\\]]?\\s*$`,
  'i'
);
const TRAILING_NUM_KEYWORD_RE = new RegExp(
  `(?:[(|[\\-–—/]\\s*)([0-9]{1,4})\\s*${ORDINAL_SUFFIX_PATTERN}?\\s*[-–—:.ঃ]?\\s*${CHAPTER_KEYWORD_PATTERN}\\s*[)\\]]?\\s*$`,
  'i'
);
const TRAILING_BN_ORDINAL_KEYWORD_RE = new RegExp(
  `(?:[(|[\\-–—/]\\s*)(${BENGALI_ORDINAL_PATTERN})\\s*[-–—:.ঃ]?\\s*${CHAPTER_WORD_BN}\\s*[)\\]]?\\s*$`,
  'i'
);

const STRIP_LEADING_PREFIX_RE = new RegExp(
  `^(?:${CHAPTER_KEYWORD_PATTERN}\\s*[-–—:.ঃ#]?\\s*[0-9]{1,4}(?![0-9])` +
    `|[0-9]{1,4}\\s*${ORDINAL_SUFFIX_PATTERN}?\\s*[-–—:.ঃ]?\\s*${CHAPTER_KEYWORD_PATTERN}(?![a-z\\u0980-\\u09FF])` +
    `|(?:${BENGALI_ORDINAL_PATTERN})\\s*[-–—:.ঃ]?\\s*${CHAPTER_WORD_BN}(?![a-z\\u0980-\\u09FF])` +
    `|#\\s*[0-9]{1,3}(?![0-9])` +
    `|[0-9]{1,3}(?:\\s*[.)ঃ]|\\s*:(?=\\s+\\S)|\\s*[-–—]\\s+))` +
    `\\s*[-–—:.ঃ|/)\\]]*\\s*`,
  'i'
);

const STRIP_TRAILING_SUFFIX_RE = new RegExp(
  `\\s*(?:[(|[\\-–—/]\\s*)(?:${CHAPTER_KEYWORD_PATTERN}\\s*[-–—:.ঃ#]?\\s*[0-9]{1,4}` +
    `|[0-9]{1,4}\\s*${ORDINAL_SUFFIX_PATTERN}?\\s*[-–—:.ঃ]?\\s*${CHAPTER_KEYWORD_PATTERN}` +
    `|(?:${BENGALI_ORDINAL_PATTERN})\\s*[-–—:.ঃ]?\\s*${CHAPTER_WORD_BN})\\s*[)\\]]?\\s*$`,
  'i'
);

function toAsciiDigits(input: string): string {
  return input.replace(/[০-৯]/g, (digit) => BENGALI_DIGITS[digit] ?? digit);
}

/**
 * Canonical Unicode cleanup for Bengali/English text comparisons only (never for deterministic IDs).
 * Collapses NFC/NFD variants such as `অধ্যায়` vs `অধ্যায়` and `নিউটনিয়ান` vs `নিউটনিয়ান`.
 */
export function normalizeUnicodeComparisonText(input?: string | null): string {
  return String(input || '')
    .normalize('NFC')
    .replace(/\u00A0/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
}

/**
 * Produces a punctuation-insensitive, NFC-normalized comparison key for matching
 * chapter and subject titles reliably across Bengali/English spacing and Unicode variants.
 */
export function normalizeChapterMatchKey(value?: string | null): string {
  const cleaned = toAsciiDigits(normalizeUnicodeComparisonText(value))
    .toLowerCase()
    .replace(/[\-_–—−:ঃ।|/,.;()[\]{}'"`~!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

/**
 * Strips leading/trailing chapter serial labels such as "অধ্যায় ৫:", "5.",
 * "৫ম অধ্যায় -", or "(Chapter 5)" so prefixed titles match unprefixed Chapter Library names.
 */
export function stripChapterNumberPrefix(value?: string | null): string {
  const ascii = toAsciiDigits(normalizeUnicodeComparisonText(value));
  if (!ascii) return '';
  let result = ascii.replace(STRIP_LEADING_PREFIX_RE, '').trim();
  result = result.replace(STRIP_TRAILING_SUFFIX_RE, '').trim();
  return result;
}

/**
 * Normalizes a numeric chapter serial into a positive integer (1..9999), or null if invalid.
 */
export function normalizeChapterSerial(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
    return null;
  }
  return Math.min(MAX_CHAPTER_SERIAL, Math.floor(value));
}

/**
 * Extracts an explicit chapter serial number from a title, supporting:
 * - "Chapter 5: Pressure", "Ch 02 - Motion", "অধ্যায় ৫: পদার্থের অবস্থা", "অধ্যায় ০৩"
 * - "5th Chapter: ...", "৫ম অধ্যায়: ...", "১ম অধ্যায় - ..."
 * - "প্রথম অধ্যায়", "দ্বিতীয় অধ্যায়", ... up to "বিংশ অধ্যায়"
 * - "5. Pressure", "০৫. চাপ", "5) Pressure", "5 - Pressure", "#5 Pressure"
 * - Trailing "(অধ্যায় ৫)", "(Chapter 5)", "- অধ্যায় ৫", "(দ্বিতীয় অধ্যায়)"
 */
export function parseLeadingChapterNumber(title?: string | null): number | null {
  const normalized = normalizeUnicodeComparisonText(title);
  if (!normalized) return null;
  const ascii = toAsciiDigits(normalized);

  const keywordMatch = ascii.match(LEADING_KEYWORD_NUM_RE);
  if (keywordMatch) return normalizeChapterSerial(Number.parseInt(keywordMatch[1], 10));

  const ordinalNumMatch = ascii.match(LEADING_NUM_KEYWORD_RE);
  if (ordinalNumMatch) return normalizeChapterSerial(Number.parseInt(ordinalNumMatch[1], 10));

  const ordinalWordMatch = ascii.match(LEADING_BN_ORDINAL_KEYWORD_RE);
  if (ordinalWordMatch) {
    const mapped = BENGALI_ORDINAL_MAP.get(ordinalWordMatch[1].normalize('NFC'));
    if (mapped) return mapped;
  }

  const hashMatch = ascii.match(LEADING_HASH_NUM_RE);
  if (hashMatch) return normalizeChapterSerial(Number.parseInt(hashMatch[1], 10));

  const bareMatch = ascii.match(LEADING_BARE_SERIAL_RE);
  if (bareMatch) return normalizeChapterSerial(Number.parseInt(bareMatch[1], 10));

  const trailingKw = ascii.match(TRAILING_KEYWORD_NUM_RE);
  if (trailingKw) return normalizeChapterSerial(Number.parseInt(trailingKw[1], 10));

  const trailingOrd = ascii.match(TRAILING_NUM_KEYWORD_RE);
  if (trailingOrd) return normalizeChapterSerial(Number.parseInt(trailingOrd[1], 10));

  const trailingWord = ascii.match(TRAILING_BN_ORDINAL_KEYWORD_RE);
  if (trailingWord) {
    const mapped = BENGALI_ORDINAL_MAP.get(trailingWord[1].normalize('NFC'));
    if (mapped) return mapped;
  }

  return null;
}

type ChapterOrderLike = Pick<Chapter, 'chapterNumber' | 'order' | 'title' | 'titleBn'>;

function resolveExplicitChapterSerial(chapter: ChapterOrderLike | null | undefined): number | null {
  if (!chapter) return null;
  const fromField = normalizeChapterSerial(chapter.chapterNumber);
  if (fromField !== null) return fromField;

  const fromTitleBn = parseLeadingChapterNumber(chapter.titleBn);
  if (fromTitleBn !== null) return fromTitleBn;

  const fromTitle = parseLeadingChapterNumber(chapter.title);
  if (fromTitle !== null) return fromTitle;

  return null;
}

/**
 * Resolves the canonical 1-based serial number for a chapter:
 * 1. Explicit `chapterNumber` (e.g. from Chapter Library)
 * 2. Explicit chapter serial parsed from `titleBn` / `title` (for legacy chapters)
 * 3. Positive numeric `order`
 * 4. `fallbackIndex + 1`
 */
export function getChapterSerialNumber(
  chapter: ChapterOrderLike | null | undefined,
  fallbackIndex: number = 0
): number {
  const explicit = resolveExplicitChapterSerial(chapter);
  if (explicit !== null) return explicit;

  const fromOrder = normalizeChapterSerial(chapter?.order);
  if (fromOrder !== null) return fromOrder;

  return Math.max(1, Math.floor(fallbackIndex) + 1);
}

/**
 * Sorts chapters in ascending order of their canonical Chapter Library / serial number.
 * Uses a stable tie-breaker preferring chapters with an explicit chapterNumber/prefix,
 * then original array index.
 */
export function sortChaptersByOrder<T extends ChapterOrderLike = Chapter>(
  chapters?: ReadonlyArray<T> | null
): T[] {
  if (!Array.isArray(chapters) || chapters.length <= 1) {
    return Array.isArray(chapters) ? [...chapters] : [];
  }

  return chapters
    .map((chapter, index) => {
      const explicit = resolveExplicitChapterSerial(chapter);
      const fromOrder = normalizeChapterSerial(chapter?.order);
      const key =
        explicit !== null
          ? explicit
          : fromOrder !== null
          ? fromOrder
          : UNORDERED_CHAPTER_BASE + index;
      return {
        chapter,
        index,
        key,
        hasExplicit: explicit !== null ? 0 : 1,
      };
    })
    .sort((a, b) => {
      if (a.key !== b.key) return a.key - b.key;
      if (a.hasExplicit !== b.hasExplicit) return a.hasExplicit - b.hasExplicit;
      return a.index - b.index;
    })
    .map((entry) => entry.chapter);
}

/**
 * Keeps queued draft chapters ordered by Chapter Library number ascending,
 * with unnumbered manual drafts placed afterward in insertion order.
 */
export function sortDraftCourseChapters<T extends { chapterNumber?: number; title?: string }>(
  drafts: ReadonlyArray<T>
): T[] {
  if (drafts.length <= 1) return [...drafts];
  return drafts
    .map((draft, index) => {
      const num =
        normalizeChapterSerial(draft.chapterNumber) ??
        parseLeadingChapterNumber(draft.title);
      return {
        draft,
        index,
        key: num !== null ? num : UNORDERED_CHAPTER_BASE + index,
      };
    })
    .sort((a, b) => (a.key !== b.key ? a.key - b.key : a.index - b.index))
    .map((entry) => entry.draft);
}

/**
 * Formats a chapter serial badge matching Nexora's Learn & Quiz card typography
 * (e.g. "অধ্যায় 02" in Bengali UI, "Chapter 02" in English UI).
 */
export function formatChapterSerialLabel(
  serial: number,
  language: 'bn' | 'en' | string
): string {
  const safe = Math.max(1, Math.floor(Number.isFinite(serial) ? serial : 1));
  const padded = safe < 10 ? `0${safe}` : String(safe);
  return language === 'bn' ? `অধ্যায় ${padded}` : `Chapter ${padded}`;
}

export type LibraryChapterRef = Pick<ChapterLibraryChapter, 'id' | 'number' | 'name'>;

function buildChapterLookupKeys(title?: string | null, titleBn?: string | null): {
  exact: string[];
  stripped: string[];
} {
  const exactSet = new Set<string>();
  const strippedSet = new Set<string>();

  for (const raw of [title, titleBn]) {
    if (!raw) continue;
    const legacyNorm = normalizeLibraryName(raw);
    if (legacyNorm) exactSet.add(legacyNorm);
    const matchKey = normalizeChapterMatchKey(raw);
    if (matchKey) exactSet.add(matchKey);

    const stripped = normalizeChapterMatchKey(stripChapterNumberPrefix(raw));
    if (stripped.length >= 2) {
      strippedSet.add(stripped);
    }
  }

  return {
    exact: Array.from(exactSet),
    stripped: Array.from(strippedSet),
  };
}

function indexLibraryChapters(libraryChapters: ReadonlyArray<LibraryChapterRef>) {
  const byId = new Map<string, LibraryChapterRef>();
  const byExact = new Map<string, LibraryChapterRef>();
  const byStripped = new Map<string, LibraryChapterRef>();

  for (const lib of libraryChapters) {
    if (!lib?.id) continue;
    byId.set(lib.id, lib);
    const { exact, stripped } = buildChapterLookupKeys(lib.name, undefined);
    for (const k of exact) {
      if (!byExact.has(k)) byExact.set(k, lib);
    }
    for (const k of stripped) {
      if (!byStripped.has(k)) byStripped.set(k, lib);
    }
  }

  return { byId, byExact, byStripped };
}

function findLibraryMatchForChapter(
  ch: Pick<Chapter, 'libraryChapterId' | 'title' | 'titleBn'>,
  index: ReturnType<typeof indexLibraryChapters>
): LibraryChapterRef | undefined {
  if (ch.libraryChapterId) {
    const byId = index.byId.get(ch.libraryChapterId);
    if (byId) return byId;
  }

  const { exact, stripped } = buildChapterLookupKeys(ch.title, ch.titleBn);
  for (const k of exact) {
    const hit = index.byExact.get(k);
    if (hit) return hit;
  }
  for (const k of stripped) {
    const hit = index.byStripped.get(k) || index.byExact.get(k);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Aligns saved course chapters of a single subject against its scoped Chapter Library
 * records, filling/updating `chapterNumber`, `order`, and `libraryChapterId` while
 * preserving all chapter IDs, titles, lectures, and resources untouched.
 */
export function alignSubjectChaptersWithLibrary(
  chapters: ReadonlyArray<Chapter> | null | undefined,
  libraryChapters: ReadonlyArray<LibraryChapterRef> | null | undefined,
  options?: { persistTitleParsedSerials?: boolean }
): { chapters: Chapter[]; updatedCount: number } {
  const list = Array.isArray(chapters) ? chapters : [];
  if (list.length === 0) {
    return { chapters: [], updatedCount: 0 };
  }

  const hasLibrary = Array.isArray(libraryChapters) && libraryChapters.length > 0;
  const libIndex = hasLibrary ? indexLibraryChapters(libraryChapters) : null;
  const persistTitleParsed = Boolean(options?.persistTitleParsedSerials);

  let updatedCount = 0;
  const aligned = list.map((ch) => {
    const matched = libIndex ? findLibraryMatchForChapter(ch, libIndex) : undefined;
    if (matched) {
      const libNum = normalizeChapterSerial(matched.number);
      if (libNum !== null) {
        const needsUpdate =
          ch.chapterNumber !== libNum ||
          ch.order !== libNum ||
          ch.libraryChapterId !== matched.id;

        if (!needsUpdate) return ch;
        updatedCount += 1;
        return {
          ...ch,
          chapterNumber: libNum,
          order: libNum,
          libraryChapterId: matched.id,
        };
      }
    }

    if (persistTitleParsed && normalizeChapterSerial(ch.chapterNumber) === null) {
      const parsed =
        parseLeadingChapterNumber(ch.titleBn) ?? parseLeadingChapterNumber(ch.title);
      if (parsed !== null) {
        updatedCount += 1;
        return {
          ...ch,
          chapterNumber: parsed,
          order: parsed,
        };
      }
    }

    return ch;
  });

  const sorted = sortChaptersByOrder(aligned);
  const orderChanged = sorted.some((ch, idx) => ch.id !== list[idx]?.id);

  return {
    chapters: sorted,
    updatedCount: updatedCount > 0 ? updatedCount : orderChanged ? 1 : 0,
  };
}

export type AcademicLevelKey =
  | 'class_6'
  | 'class_7'
  | 'class_8'
  | 'ssc_9_10'
  | 'hsc_11_12'
  | 'admission';

const ACADEMIC_LEVEL_PATTERNS: ReadonlyArray<[AcademicLevelKey, RegExp]> = [
  ['class_6', new RegExp('(?<![a-z0-9])class[\\s_\\-]*6(?![0-9])|6ষ্ঠ|৬ষ্ঠ|ষষ্ঠ|(?<![a-z0-9])6th\\s*class'.normalize('NFC'), 'i')],
  ['class_7', new RegExp('(?<![a-z0-9])class[\\s_\\-]*7(?![0-9])|7ম|৭ম|সপ্তম|(?<![a-z0-9])7th\\s*class'.normalize('NFC'), 'i')],
  ['class_8', new RegExp('(?<![a-z0-9])class[\\s_\\-]*8(?![0-9])|8ম|৮ম|অষ্টম|(?<![a-z])jsc(?![a-z])'.normalize('NFC'), 'i')],
  [
    'ssc_9_10',
    new RegExp(
      '(?<![a-z])ssc(?![a-z])|এসএসসি|(?<![a-z0-9])class[\\s_\\-]*(?:9|10)(?![0-9])|9ম|৯ম|10ম|১০ম|নবম|দশম|(?<![0-9])9\\s*[-–—_/&,]\\s*10(?![0-9])|(?<![a-z])dakhil(?![a-z])|দাখিল'.normalize('NFC'),
      'i'
    ),
  ],
  [
    'hsc_11_12',
    new RegExp(
      '(?<![a-z])hsc(?![a-z])|এইচএসসি|(?<![a-z0-9])class[\\s_\\-]*(?:11|12)(?![0-9])|একাদশ|দ্বাদশ|(?<![0-9])11\\s*[-–—_/&,]\\s*12(?![0-9])|(?<![a-z])inter(?:mediate)?(?![a-z])|(?<![a-z])alim(?![a-z])|আলিম'.normalize('NFC'),
      'i'
    ),
  ],
  [
    'admission',
    new RegExp('admission|ভর্তি|varsity|ভার্সিটি|medical|মেডিকেল|engineering|ইঞ্জিনিয়ারিং|buet|gst'.normalize('NFC'), 'i'),
  ],
];

const DIVISION_ALIAS_GROUPS: ReadonlyArray<[string, RegExp]> = [
  ['science', new RegExp('(?<![a-z])sci(?:ence)?(?![a-z])|বিজ্ঞান'.normalize('NFC'), 'i')],
  ['commerce', new RegExp('commerce|business|ব্যবসায়|কমার্স|বাণিজ্য'.normalize('NFC'), 'i')],
  ['humanities', new RegExp('humanit(?:y|ies)|(?<![a-z])arts(?![a-z])|মানবিক'.normalize('NFC'), 'i')],
];

function detectAcademicLevelsFromTexts(texts: ReadonlyArray<string | null | undefined>): Set<AcademicLevelKey> {
  const levels = new Set<AcademicLevelKey>();
  for (const raw of texts) {
    if (!raw) continue;
    const text = toAsciiDigits(normalizeUnicodeComparisonText(raw)).toLowerCase();
    if (!text) continue;
    for (const [level, re] of ACADEMIC_LEVEL_PATTERNS) {
      if (re.test(text)) levels.add(level);
    }
  }
  return levels;
}

function detectDivisionKeysFromTexts(texts: ReadonlyArray<string | null | undefined>): Set<string> {
  const divs = new Set<string>();
  for (const raw of texts) {
    if (!raw) continue;
    const text = normalizeUnicodeComparisonText(raw).toLowerCase();
    if (!text) continue;
    for (const [key, re] of DIVISION_ALIAS_GROUPS) {
      if (re.test(text)) divs.add(key);
    }
  }
  return divs;
}

export interface ChapterLibrarySnapshotLike {
  categories: ReadonlyArray<Pick<ChapterLibraryCategory, 'id' | 'name' | 'normalizedName'>>;
  subjects: ReadonlyArray<Pick<ChapterLibrarySubject, 'id' | 'categoryId' | 'name' | 'normalizedName'>>;
  chapters: ReadonlyArray<Pick<ChapterLibraryChapter, 'id' | 'categoryId' | 'subjectId' | 'number' | 'name' | 'normalizedName'>>;
}

function getCourseCategoryContextTexts(
  course: Course,
  appCategories: ReadonlyArray<CourseCategory> = []
): string[] {
  const matchedCat = appCategories.find(
    (c) =>
      (course.categoryId && c.id === course.categoryId) ||
      (course.category && (c.id === course.category || c.slug === course.category)) ||
      (course.categoryName &&
        normalizeChapterMatchKey(c.name || c.nameEn || c.nameBn) ===
          normalizeChapterMatchKey(course.categoryName))
  );

  const matchedDiv =
    matchedCat?.divisions?.find((d) => course.divisionId && d.id === course.divisionId) || null;

  return [
    course.categoryId,
    course.category,
    course.categoryName,
    course.categoryLabelEn,
    course.categoryLabelBn,
    course.divisionName,
    course.classBatchId,
    course.classBatchName,
    ...(Array.isArray(course.assignedSections) ? course.assignedSections : []),
    matchedCat?.id,
    matchedCat?.slug,
    matchedCat?.name,
    matchedCat?.nameEn,
    matchedCat?.nameBn,
    matchedDiv?.name,
    matchedDiv?.nameEn,
    matchedDiv?.nameBn,
  ]
    .map((v) => String(v || '').trim())
    .filter((v) => v && v.toLowerCase() !== 'uncategorized' && v.toLowerCase() !== 'general');
}

function getCourseAcademicLevel(
  course: Course,
  contextTexts: ReadonlyArray<string>
): AcademicLevelKey | null {
  const fromContext = detectAcademicLevelsFromTexts(contextTexts);
  if (fromContext.size === 1) return Array.from(fromContext)[0];
  if (fromContext.size > 1) return null;

  // Fallback to course title only when category metadata has no level (e.g. after legacy uncategorize)
  const fromTitle = detectAcademicLevelsFromTexts([course.title, course.titleBn]);
  if (fromTitle.size === 1) return Array.from(fromTitle)[0];
  return null;
}

function getCategoryMatchTier(
  libCat: Pick<ChapterLibraryCategory, 'id' | 'name' | 'normalizedName'>,
  courseExactKeys: ReadonlySet<string>,
  courseLevel: AcademicLevelKey | null,
  courseDivisions: ReadonlySet<string>
): number {
  const libKeys = [
    normalizeChapterMatchKey(libCat.id),
    normalizeChapterMatchKey(libCat.name),
    normalizeChapterMatchKey(libCat.normalizedName),
  ].filter(Boolean);

  if (libKeys.some((k) => courseExactKeys.has(k))) return 50;

  const libLevels = detectAcademicLevelsFromTexts([libCat.name, libCat.normalizedName, libCat.id]);
  const libLevel = libLevels.size === 1 ? Array.from(libLevels)[0] : null;
  if (courseLevel !== null && libLevel !== null && courseLevel !== libLevel) {
    return -100; // Incompatible academic level (e.g. SSC vs HSC)
  }

  const libDivs = detectDivisionKeysFromTexts([libCat.name, libCat.normalizedName]);
  if (courseDivisions.size > 0 && libDivs.size > 0) {
    const sharesDiv = Array.from(libDivs).some((d) => courseDivisions.has(d));
    if (!sharesDiv) return -20;
    if (courseLevel !== null && libLevel === courseLevel) return 40;
    return 20;
  }

  if (courseLevel !== null && libLevel === courseLevel) return 30;
  return 0;
}

/**
 * Resolves the single best-matching Chapter Library subject's chapters for a given
 * course subject, combining existing `libraryChapterId` links, NFC-normalized subject
 * name matching, academic-level/division category compatibility, and unambiguous
 * chapter-title overlap. Blocks cross-level mismatches (e.g. SSC vs HSC).
 */
export function resolveBestLibraryChaptersForSubject(
  course: Course,
  subject: Pick<Subject, 'id' | 'title' | 'titleBn' | 'chapters'>,
  libraryData: ChapterLibrarySnapshotLike,
  appCategories: ReadonlyArray<CourseCategory> = []
): LibraryChapterRef[] {
  if (
    !libraryData ||
    libraryData.subjects.length === 0 ||
    libraryData.chapters.length === 0
  ) {
    return [];
  }

  const savedChapters = Array.isArray(subject.chapters) ? subject.chapters : [];
  if (savedChapters.length === 0) return [];

  const catById = new Map(libraryData.categories.map((c) => [c.id, c]));
  const chaptersByLibSubId = new Map<string, LibraryChapterRef[]>();
  const libSubIdByChapId = new Map<string, string>();
  for (const ch of libraryData.chapters) {
    if (!ch?.id || !ch?.subjectId) continue;
    const bucket = chaptersByLibSubId.get(ch.subjectId);
    if (bucket) bucket.push(ch);
    else chaptersByLibSubId.set(ch.subjectId, [ch]);
    libSubIdByChapId.set(ch.id, ch.subjectId);
  }

  const contextTexts = getCourseCategoryContextTexts(course, appCategories);
  const courseExactKeys = new Set(contextTexts.map((t) => normalizeChapterMatchKey(t)).filter(Boolean));
  const courseLevel = getCourseAcademicLevel(course, contextTexts);
  const courseDivisions = detectDivisionKeysFromTexts([
    ...contextTexts,
    course.title,
    course.titleBn,
  ]);

  const subjectKeys = new Set(
    [subject.title, subject.titleBn]
      .map((t) => normalizeChapterMatchKey(t))
      .filter(Boolean)
  );

  // Track any library subjects already linked by saved chapters
  const linkedCounts = new Map<string, number>();
  for (const ch of savedChapters) {
    if (!ch.libraryChapterId) continue;
    const linkedSubId = libSubIdByChapId.get(ch.libraryChapterId);
    if (linkedSubId) {
      linkedCounts.set(linkedSubId, (linkedCounts.get(linkedSubId) || 0) + 1);
    }
  }

  interface CandidateScore {
    libSubId: string;
    chapters: LibraryChapterRef[];
    linkCount: number;
    nameMatch: boolean;
    overlapCount: number;
    catTier: number;
    score: number;
    matchedSerialMap: Map<string, number>;
  }

  const evaluateSubject = (
    libSub: Pick<ChapterLibrarySubject, 'id' | 'categoryId' | 'name' | 'normalizedName'>,
    nameMatch: boolean
  ): CandidateScore | null => {
    const libChapters = chaptersByLibSubId.get(libSub.id);
    if (!libChapters || libChapters.length === 0) return null;

    const libCat = catById.get(libSub.categoryId);
    const catTier = libCat
      ? getCategoryMatchTier(libCat, courseExactKeys, courseLevel, courseDivisions)
      : 0;
    const linkCount = linkedCounts.get(libSub.id) || 0;

    // Never match across incompatible academic levels unless already explicitly linked by ID
    if (catTier <= -100 && linkCount === 0) return null;

    const libIndex = indexLibraryChapters(libChapters);
    const matchedSerialMap = new Map<string, number>();
    let overlapCount = 0;

    for (const ch of savedChapters) {
      const hit = findLibraryMatchForChapter(ch, libIndex);
      if (hit) {
        overlapCount += 1;
        const serial = normalizeChapterSerial(hit.number);
        if (serial !== null) {
          matchedSerialMap.set(ch.id, serial);
        }
      }
    }

    if (linkCount === 0 && overlapCount === 0) return null;

    const score =
      linkCount * 1000 +
      overlapCount * 100 +
      (nameMatch ? 60 : 0) +
      catTier;

    return {
      libSubId: libSub.id,
      chapters: libChapters,
      linkCount,
      nameMatch,
      overlapCount,
      catTier,
      score,
      matchedSerialMap,
    };
  };

  // Pass 1: Library subjects linked by ID or matching normalized subject title
  const primaryCandidates: CandidateScore[] = [];
  for (const libSub of libraryData.subjects) {
    const isLinked = linkedCounts.has(libSub.id);
    const nameMatch =
      subjectKeys.has(normalizeChapterMatchKey(libSub.name)) ||
      subjectKeys.has(normalizeChapterMatchKey(libSub.normalizedName));
    if (!isLinked && !nameMatch) continue;
    const scored = evaluateSubject(libSub, nameMatch);
    if (scored) primaryCandidates.push(scored);
  }

  if (primaryCandidates.length > 0) {
    primaryCandidates.sort((a, b) => b.score - a.score);
    const best = primaryCandidates[0];
    const runnerUp = primaryCandidates[1];
    if (!runnerUp || best.score > runnerUp.score) {
      return best.chapters;
    }
    // Only accept a tie when all overlapping chapter serials agree
    const agrees = Array.from(best.matchedSerialMap.entries()).every(([chapId, num]) => {
      const other = runnerUp.matchedSerialMap.get(chapId);
      return other === undefined || other === num;
    });
    return agrees ? best.chapters : [];
  }

  // Pass 2: Safe chapter-overlap fallback when subject title differs (e.g. bilingual or shortened)
  const fallbackCandidates: CandidateScore[] = [];
  for (const libSub of libraryData.subjects) {
    const scored = evaluateSubject(libSub, false);
    if (scored && scored.overlapCount > 0) {
      fallbackCandidates.push(scored);
    }
  }

  if (fallbackCandidates.length === 0) return [];
  fallbackCandidates.sort((a, b) => b.score - a.score);
  const best = fallbackCandidates[0];
  const runnerUp = fallbackCandidates[1];

  // Require an unambiguous winner (strictly higher score, or all matched serials identical)
  if (runnerUp && best.score === runnerUp.score) {
    const agrees = Array.from(best.matchedSerialMap.entries()).every(([chapId, num]) => {
      const other = runnerUp.matchedSerialMap.get(chapId);
      return other === undefined || other === num;
    });
    if (!agrees) return [];
  }

  return best.chapters;
}

export interface PlannedCourseChapterAlignment {
  courseId: string;
  updatedSubjects: Subject[];
  updatedSubjectsCount: number;
  updatedChaptersCount: number;
}

export interface AllCoursesChapterAlignmentPlan {
  courseUpdates: PlannedCourseChapterAlignment[];
  totalCourses: number;
  totalSubjects: number;
  totalChapters: number;
}

/**
 * Computes a complete, non-destructive alignment plan across all courses so existing
 * and newly added chapters match their Chapter Library serial number and sort in
 * ascending order. Also persists serials parsed from chapter titles when no library
 * match exists. Never deletes courses, subjects, chapters, or lectures.
 */
export function buildAllCoursesChapterAlignmentPlan(
  courses: ReadonlyArray<Course>,
  libraryData: ChapterLibrarySnapshotLike,
  appCategories: ReadonlyArray<CourseCategory> = []
): AllCoursesChapterAlignmentPlan {
  const courseUpdates: PlannedCourseChapterAlignment[] = [];
  let totalSubjects = 0;
  let totalChapters = 0;

  for (const course of courses) {
    if (!course?.id || !Array.isArray(course.subjects) || course.subjects.length === 0) {
      continue;
    }

    let courseChanged = false;
    let updatedSubjectsCount = 0;
    let updatedChaptersCount = 0;

    const updatedSubjects = course.subjects.map((sub) => {
      const rawChapters = Array.isArray(sub.chapters) ? sub.chapters : [];
      if (rawChapters.length === 0) return sub;

      const resolvedLibChapters = resolveBestLibraryChaptersForSubject(
        course,
        sub,
        libraryData,
        appCategories
      );
      const { chapters: aligned, updatedCount } = alignSubjectChaptersWithLibrary(
        rawChapters,
        resolvedLibChapters,
        { persistTitleParsedSerials: true }
      );

      if (updatedCount > 0) {
        courseChanged = true;
        updatedSubjectsCount += 1;
        updatedChaptersCount += updatedCount;
        return {
          ...sub,
          chapters: aligned,
        };
      }
      return sub;
    });

    if (courseChanged) {
      courseUpdates.push({
        courseId: course.id,
        updatedSubjects,
        updatedSubjectsCount,
        updatedChaptersCount,
      });
      totalSubjects += updatedSubjectsCount;
      totalChapters += updatedChaptersCount;
    }
  }

  return {
    courseUpdates,
    totalCourses: courseUpdates.length,
    totalSubjects,
    totalChapters,
  };
}

/**
 * Fast pre-check so the admin auto-aligner skips even reading the Chapter Library
 * when every chapter across all courses is already linked, numbered, and sorted.
 */
export function hasUnalignedOrUnlinkedChapters(courses: ReadonlyArray<Course>): boolean {
  for (const course of courses) {
    for (const sub of course?.subjects || []) {
      const chapters = Array.isArray(sub?.chapters) ? sub.chapters : [];
      if (chapters.length === 0) continue;

      const sorted = sortChaptersByOrder(chapters);
      for (let i = 0; i < chapters.length; i++) {
        const ch = chapters[i];
        if (sorted[i]?.id !== ch.id) return true;
        const explicit = normalizeChapterSerial(ch.chapterNumber);
        if (explicit === null) return true;
        if (normalizeChapterSerial(ch.order) !== explicit) return true;
        if (!String(ch.libraryChapterId || '').trim()) return true;
      }
    }
  }
  return false;
}

function fnv1aHashHex(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Produces a compact fingerprint of all course chapter metadata and category links
 * so automatic admin alignment runs at most once per unique curriculum state.
 */
export function buildCoursesChaptersFingerprint(
  courses: ReadonlyArray<Course>,
  categories: ReadonlyArray<CourseCategory> = []
): string {
  const parts: string[] = [];
  const sortedCourses = [...courses].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (const c of sortedCourses) {
    parts.push(
      `C:${c.id}|${c.categoryId || ''}|${c.category || ''}|${c.divisionId || ''}|${c.divisionName || ''}|${(c.assignedSections || []).join(',')}`
    );
    for (const s of c.subjects || []) {
      parts.push(`S:${s.id}|${s.title || ''}|${s.titleBn || ''}`);
      for (const ch of s.chapters || []) {
        parts.push(
          `H:${ch.id}|${ch.title || ''}|${ch.titleBn || ''}|${ch.chapterNumber ?? ''}|${ch.order ?? ''}|${ch.libraryChapterId || ''}`
        );
      }
    }
  }
  const sortedCats = [...categories].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (const cat of sortedCats) {
    parts.push(`K:${cat.id}|${cat.slug || ''}|${cat.name || ''}|${cat.nameEn || ''}|${cat.nameBn || ''}`);
  }
  const joined = parts.join('\n');
  return `${joined.length}_${fnv1aHashHex(joined)}`;
}
