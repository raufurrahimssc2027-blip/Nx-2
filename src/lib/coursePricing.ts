import type {
  ComboCourse,
  Course,
  CourseCatalogType,
  CourseCategory,
} from '../types';
import {
  getActiveDivisions,
  isCourseInCategory,
  isCourseInDivision,
  resolveCourseCategoryDisplay,
} from './categoryService';

export type CourseTypeFilter = 'all' | 'combos' | 'single_subject' | 'free';
export type CourseSortOption =
  | 'popular'
  | 'newest'
  | 'price_low'
  | 'price_high'
  | 'discount_high';

export type ResolvedCourseKind = 'full_course' | 'single_subject' | 'combo' | 'free';

export interface CoursePricingResult {
  currency: string;
  isFree: boolean;
  originalPrice: number;
  discountedPrice: number;
  effectivePrice: number;
  hasDiscount: boolean;
  discountPercentage: number;
  savingsAmount: number;
  displayPrice: string;
  displayOriginalPrice: string;
  discountBadgeLabel: string | null;
  freeBadgeLabel: string;
}

export interface CoursePricingInput {
  isFree?: boolean;
  originalPrice: number | string | null | undefined;
  discountedPrice?: number | string | null | undefined;
  preBookingEnabled?: boolean;
  preBookingPrice?: number | string | null | undefined;
  preBookingEndAt?: string | null | undefined;
  preBookingLabel?: string | null | undefined;
}

export interface NormalizedCoursePricingPayload {
  isFree: boolean;
  originalPrice: number;
  discountedPrice: number;
  price: number;
  discountPrice: number;
  preBookingEnabled: boolean;
  preBookingPrice: number | null;
  preBookingEndAt: string | null;
  preBookingLabel: string | null;
}

export type CoursePriceValidationResult =
  | { ok: true; normalized: NormalizedCoursePricingPayload }
  | { ok: false; field: 'originalPrice' | 'discountedPrice' | 'preBookingPrice' | 'preBookingEndAt'; errorEn: string; errorBn: string };

export type PreBookingStatus = 'disabled' | 'active' | 'expired' | 'no_deadline';

export interface PreBookingState {
  enabled: boolean;
  status: PreBookingStatus;
  endAtMs: number | null;
  remainingMs: number;
  formattedCountdown: string;
  formattedDeadline: string;
  preBookingPrice: number | null;
  preBookingSavings: number;
  label: string;
}

export type CourseDiscoverySectionKey =
  | 'top_picks'
  | 'combos'
  | 'full_courses'
  | 'single_subject'
  | 'free';

export interface CourseDiscoverySection {
  key: CourseDiscoverySectionKey;
  courses: Course[];
  combos: ComboCourse[];
  totalCount: number;
}

export interface BuildCourseDiscoveryParams {
  courses: ReadonlyArray<Course>;
  combos: ReadonlyArray<ComboCourse>;
  categories: ReadonlyArray<CourseCategory>;
  selectedCategory: CourseCategory | null;
  selectedDivisionId: string;
  typeFilter: CourseTypeFilter;
  searchQuery?: string;
  sortBy?: CourseSortOption;
  getEnrolledCount?: (course: Course) => number;
}

export interface CourseDiscoveryResult {
  sections: CourseDiscoverySection[];
  totalItemsCount: number;
  matchedCoursesCount: number;
  matchedCombosCount: number;
}

type PricingCourseLike = Partial<
  Pick<Course, 'price' | 'discountPrice' | 'originalPrice' | 'discountedPrice' | 'isFree' | 'currency'>
>;

type FreeCourseLike = PricingCourseLike & Partial<Pick<Course, 'isDemo'>>;

/**
 * A course is considered free in the Student App when explicitly marked free (or ৳0)
 * OR flagged as a Demo course (`isDemo`) from the Admin Panel.
 */
export function isCourseFree(course: FreeCourseLike | null | undefined): boolean {
  if (!course) return true;
  return Boolean(course.isDemo) || resolveCoursePricing(course).isFree;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function toNonNegativeFinite(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || num < 0) return null;
  return roundMoney(num);
}

function parseOptionalInputNumber(
  raw: number | string | null | undefined
): { kind: 'empty' } | { kind: 'invalid' } | { kind: 'value'; value: number } {
  if (raw === undefined || raw === null) return { kind: 'empty' };
  if (typeof raw === 'string' && raw.trim() === '') return { kind: 'empty' };
  const num = typeof raw === 'number' ? raw : Number(raw.trim());
  if (!Number.isFinite(num)) return { kind: 'invalid' };
  return { kind: 'value', value: roundMoney(num) };
}

export function formatCurrencyAmount(amount: number, currency: string = '৳'): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? roundMoney(amount) : 0;
  const symbol = currency && currency.trim() ? currency.trim() : '৳';
  const normalizedSymbol = symbol.toUpperCase() === 'BDT' ? '৳' : symbol;
  return `${normalizedSymbol}${safe.toLocaleString('en-US', {
    maximumFractionDigits: Number.isInteger(safe) ? 0 : 2,
  })}`;
}

/**
 * Pure formula: round(((originalPrice - discountedPrice) / originalPrice) * 100).
 * Returns 0 whenever there is no valid positive discount.
 */
export function calculateDiscountPercentage(
  originalPrice: number,
  discountedPrice: number
): number {
  if (
    !Number.isFinite(originalPrice) ||
    !Number.isFinite(discountedPrice) ||
    originalPrice <= 0 ||
    discountedPrice < 0 ||
    discountedPrice >= originalPrice
  ) {
    return 0;
  }
  const pct = Math.round(((originalPrice - discountedPrice) / originalPrice) * 100);
  return Math.max(0, Math.min(100, pct));
}

/**
 * Resolves unified course pricing from canonical (originalPrice/discountedPrice/isFree)
 * or legacy (price/discountPrice) fields.
 *
 * Legacy safety: historical Firestore docs saved with `{ price: 2000, discountPrice: 0 }`
 * before `originalPrice`/`discountedPrice`/`isFree` existed treated `discountPrice: 0`
 * as "no discount" (not free). When `isFree` is not explicitly true and `discountedPrice`
 * is absent, `discountPrice === 0` with `price > 0` safely resolves as no discount (`price`).
 */
export function resolveCoursePricing(
  course: PricingCourseLike | null | undefined,
  currencyFallback: string = '৳'
): CoursePricingResult {
  const currency =
    course?.currency && course.currency.trim() ? course.currency.trim() : currencyFallback;
  const displaySymbol = currency.toUpperCase() === 'BDT' ? '৳' : currency;

  if (!course || course.isFree === true) {
    return {
      currency: displaySymbol,
      isFree: true,
      originalPrice: 0,
      discountedPrice: 0,
      effectivePrice: 0,
      hasDiscount: false,
      discountPercentage: 0,
      savingsAmount: 0,
      displayPrice: `${displaySymbol}0`,
      displayOriginalPrice: `${displaySymbol}0`,
      discountBadgeLabel: null,
      freeBadgeLabel: 'FREE',
    };
  }

  const rawOriginal =
    toNonNegativeFinite(course.originalPrice) ?? toNonNegativeFinite(course.price) ?? 0;

  let rawDiscounted: number;
  const hasCanonicalDiscounted =
    course.discountedPrice !== undefined && course.discountedPrice !== null;

  if (hasCanonicalDiscounted) {
    const parsed = toNonNegativeFinite(course.discountedPrice);
    rawDiscounted = parsed !== null ? parsed : rawOriginal;
  } else if (course.discountPrice !== undefined && course.discountPrice !== null) {
    const parsedLegacy = toNonNegativeFinite(course.discountPrice);
    if (parsedLegacy === null) {
      rawDiscounted = rawOriginal;
    } else if (parsedLegacy === 0 && rawOriginal > 0) {
      // Legacy fallback: buildSafeCourse previously defaulted omitted discountPrice to 0
      rawDiscounted = rawOriginal;
    } else {
      rawDiscounted = parsedLegacy;
    }
  } else {
    rawDiscounted = rawOriginal;
  }

  // Zero-price course is treated as free
  if (rawOriginal === 0 && rawDiscounted === 0) {
    return {
      currency: displaySymbol,
      isFree: true,
      originalPrice: 0,
      discountedPrice: 0,
      effectivePrice: 0,
      hasDiscount: false,
      discountPercentage: 0,
      savingsAmount: 0,
      displayPrice: `${displaySymbol}0`,
      displayOriginalPrice: `${displaySymbol}0`,
      discountBadgeLabel: null,
      freeBadgeLabel: 'FREE',
    };
  }

  // Guard against corrupted data where discountedPrice exceeds originalPrice
  const originalPrice = rawOriginal > 0 ? rawOriginal : rawDiscounted;
  const discountedPrice = rawDiscounted > originalPrice ? originalPrice : rawDiscounted;
  const savingsAmount = roundMoney(Math.max(0, originalPrice - discountedPrice));
  const hasDiscount = originalPrice > 0 && discountedPrice < originalPrice && savingsAmount > 0;
  const discountPercentage = hasDiscount
    ? calculateDiscountPercentage(originalPrice, discountedPrice)
    : 0;
  const isZeroAfterDiscount = hasCanonicalDiscounted && discountedPrice === 0;

  return {
    currency: displaySymbol,
    isFree: isZeroAfterDiscount,
    originalPrice,
    discountedPrice,
    effectivePrice: discountedPrice,
    hasDiscount,
    discountPercentage,
    savingsAmount,
    displayPrice: formatCurrencyAmount(discountedPrice, displaySymbol),
    displayOriginalPrice: formatCurrencyAmount(originalPrice, displaySymbol),
    discountBadgeLabel: hasDiscount && discountPercentage > 0 ? `${discountPercentage}% OFF` : null,
    freeBadgeLabel: 'FREE',
  };
}

/**
 * Derives combo pricing strictly from originalTotalPrice and sellingPrice (never stale stored %).
 */
export function resolveComboPricing(
  combo: Pick<ComboCourse, 'originalTotalPrice' | 'sellingPrice' | 'courseIds'>,
  allCourses?: ReadonlyArray<Course>,
  currencyFallback: string = '৳'
): CoursePricingResult {
  let rawOriginal = toNonNegativeFinite(combo.originalTotalPrice) ?? 0;
  if (rawOriginal <= 0 && allCourses && allCourses.length > 0) {
    const courseMap = new Map(allCourses.map((c) => [c.id, c]));
    rawOriginal = roundMoney(
      (combo.courseIds || []).reduce((sum, id) => {
        const matched = courseMap.get(id);
        return sum + (matched ? resolveCoursePricing(matched).effectivePrice : 0);
      }, 0)
    );
  }
  const parsedSelling = toNonNegativeFinite(combo.sellingPrice);
  const sellingPrice = parsedSelling !== null ? parsedSelling : rawOriginal;
  return resolveCoursePricing(
    {
      originalPrice: rawOriginal > 0 ? rawOriginal : sellingPrice,
      discountedPrice: sellingPrice,
      isFree: rawOriginal === 0 && sellingPrice === 0,
      currency: currencyFallback,
    },
    currencyFallback
  );
}

/**
 * Validates Admin pricing & pre-booking fields before saving to Firestore.
 */
export function validateCoursePricingInput(
  input: CoursePricingInput
): CoursePriceValidationResult {
  const isFree = Boolean(input.isFree);
  let originalPrice = 0;
  let discountedPrice = 0;

  if (!isFree) {
    const parsedOriginal = parseOptionalInputNumber(input.originalPrice);
    if (parsedOriginal.kind === 'empty' || parsedOriginal.kind === 'invalid') {
      return {
        ok: false,
        field: 'originalPrice',
        errorEn: 'Original price is required and must be a valid number.',
        errorBn: 'মূল মূল্য (Original Price) একটি সঠিক সংখ্যায় লিখুন।',
      };
    }
    if (parsedOriginal.value <= 0) {
      return {
        ok: false,
        field: 'originalPrice',
        errorEn: 'Original price must be greater than 0. Enable Free Course for ৳0 courses.',
        errorBn: 'মূল মূল্য ০-এর বেশি হতে হবে। ফ্রি কোর্সের জন্য "Free Course" চালু করুন।',
      };
    }
    originalPrice = parsedOriginal.value;

    const parsedDiscounted = parseOptionalInputNumber(input.discountedPrice);
    if (parsedDiscounted.kind === 'invalid') {
      return {
        ok: false,
        field: 'discountedPrice',
        errorEn: 'Discounted price must be a valid number.',
        errorBn: 'ডিসকাউন্ট মূল্য (Discounted Price) একটি সঠিক সংখ্যায় লিখুন।',
      };
    }
    if (parsedDiscounted.kind === 'empty') {
      discountedPrice = originalPrice;
    } else if (parsedDiscounted.value < 0) {
      return {
        ok: false,
        field: 'discountedPrice',
        errorEn: 'Discounted price cannot be negative.',
        errorBn: 'ডিসকাউন্ট মূল্য ঋণাত্মক (negative) হতে পারবে না।',
      };
    } else if (parsedDiscounted.value > originalPrice) {
      return {
        ok: false,
        field: 'discountedPrice',
        errorEn: 'Discounted price cannot be greater than the original price.',
        errorBn: 'ডিসকাউন্ট মূল্য মূল মূল্যের (Original Price) চেয়ে বেশি হতে পারবে না।',
      };
    } else {
      discountedPrice = parsedDiscounted.value;
    }
  }

  const preBookingEnabled = Boolean(input.preBookingEnabled);
  let preBookingPrice: number | null = null;
  let preBookingEndAt: string | null = null;
  const cleanLabel =
    typeof input.preBookingLabel === 'string' && input.preBookingLabel.trim().length > 0
      ? input.preBookingLabel.trim().slice(0, 80)
      : null;

  if (preBookingEnabled) {
    const parsedPrePrice = parseOptionalInputNumber(input.preBookingPrice);
    if (parsedPrePrice.kind === 'invalid') {
      return {
        ok: false,
        field: 'preBookingPrice',
        errorEn: 'Pre-booking price must be a valid number.',
        errorBn: 'প্রি-বুকিং মূল্য একটি সঠিক সংখ্যায় লিখুন।',
      };
    }
    if (parsedPrePrice.kind === 'value') {
      if (parsedPrePrice.value < 0) {
        return {
          ok: false,
          field: 'preBookingPrice',
          errorEn: 'Pre-booking price cannot be negative.',
          errorBn: 'প্রি-বুকিং মূল্য ঋণাত্মক হতে পারবে না।',
        };
      }
      if (!isFree && parsedPrePrice.value > discountedPrice) {
        return {
          ok: false,
          field: 'preBookingPrice',
          errorEn: 'Pre-booking price cannot exceed the course offer price.',
          errorBn: 'প্রি-বুকিং মূল্য কোর্সের অফার মূল্যের চেয়ে বেশি হতে পারবে না।',
        };
      }
      preBookingPrice = parsedPrePrice.value;
    }

    const rawEnd = typeof input.preBookingEndAt === 'string' ? input.preBookingEndAt.trim() : '';
    if (rawEnd) {
      const parsedMs = Date.parse(rawEnd);
      if (!Number.isFinite(parsedMs)) {
        return {
          ok: false,
          field: 'preBookingEndAt',
          errorEn: 'Pre-booking deadline must be a valid date and time.',
          errorBn: 'প্রি-বুকিং শেষ হওয়ার তারিখ ও সময় সঠিক নয়।',
        };
      }
      preBookingEndAt = new Date(parsedMs).toISOString();
    }
  }

  return {
    ok: true,
    normalized: {
      isFree,
      originalPrice,
      discountedPrice,
      price: originalPrice,
      discountPrice: discountedPrice,
      preBookingEnabled,
      preBookingPrice,
      preBookingEndAt,
      preBookingLabel: preBookingEnabled ? cleanLabel : null,
    },
  };
}

export function formatPreBookingCountdown(remainingMs: number): string {
  const safeSec = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(safeSec / 86400);
  const hours = Math.floor((safeSec % 86400) / 3600);
  const minutes = Math.floor((safeSec % 3600) / 60);
  const seconds = safeSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(days)}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
}

/**
 * Resolves pre-booking display state without ever fabricating a deadline.
 */
export function resolvePreBookingState(
  course: Partial<
    Pick<
      Course,
      | 'preBookingEnabled'
      | 'preBookingPrice'
      | 'preBookingEndAt'
      | 'preBookingLabel'
      | 'price'
      | 'discountPrice'
      | 'originalPrice'
      | 'discountedPrice'
      | 'isFree'
      | 'currency'
    >
  >,
  nowMs: number = Date.now(),
  language: 'bn' | 'en' = 'en'
): PreBookingState {
  if (!course?.preBookingEnabled) {
    return {
      enabled: false,
      status: 'disabled',
      endAtMs: null,
      remainingMs: 0,
      formattedCountdown: '00d 00h 00m 00s',
      formattedDeadline: '',
      preBookingPrice: null,
      preBookingSavings: 0,
      label: '',
    };
  }

  const pricing = resolveCoursePricing(course);
  const preBookingPrice = toNonNegativeFinite(course.preBookingPrice);
  const preBookingSavings =
    preBookingPrice !== null ? roundMoney(Math.max(0, pricing.effectivePrice - preBookingPrice)) : 0;
  const label =
    typeof course.preBookingLabel === 'string' && course.preBookingLabel.trim()
      ? course.preBookingLabel.trim()
      : language === 'bn'
        ? 'প্রি-বুকিং চলছে'
        : 'Pre-book';

  const rawEnd = typeof course.preBookingEndAt === 'string' ? course.preBookingEndAt.trim() : '';
  const parsedEndMs = rawEnd ? Date.parse(rawEnd) : Number.NaN;

  if (!Number.isFinite(parsedEndMs)) {
    return {
      enabled: true,
      status: 'no_deadline',
      endAtMs: null,
      remainingMs: 0,
      formattedCountdown: '',
      formattedDeadline: '',
      preBookingPrice,
      preBookingSavings,
      label,
    };
  }

  let formattedDeadline = '';
  try {
    formattedDeadline = new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(parsedEndMs));
  } catch {
    formattedDeadline = new Date(parsedEndMs).toISOString().slice(0, 16).replace('T', ' ');
  }

  const remainingMs = parsedEndMs - nowMs;
  if (remainingMs > 0) {
    return {
      enabled: true,
      status: 'active',
      endAtMs: parsedEndMs,
      remainingMs,
      formattedCountdown: formatPreBookingCountdown(remainingMs),
      formattedDeadline,
      preBookingPrice,
      preBookingSavings,
      label,
    };
  }

  return {
    enabled: true,
    status: 'expired',
    endAtMs: parsedEndMs,
    remainingMs: 0,
    formattedCountdown: '00d 00h 00m 00s',
    formattedDeadline,
    preBookingPrice,
    preBookingSavings,
    label: language === 'bn' ? 'প্রি-বুকিং শেষ' : 'Pre-booking closed',
  };
}

/**
 * Normalizes explicit catalogType without guessing from course title.
 * Only courses explicitly marked as `combo` appear under Combos;
 * all other non-free courses (including legacy `full_course` or unset) default to `single_subject`.
 */
export function normalizeCatalogType(raw: unknown): CourseCatalogType {
  if (raw === 'combo') {
    return 'combo';
  }
  return 'single_subject';
}

export function resolveCourseKind(course: Course): ResolvedCourseKind {
  if (isCourseFree(course)) {
    return 'free';
  }
  return normalizeCatalogType(course.catalogType);
}

export function getCourseKindLabel(
  course: Course,
  language: 'bn' | 'en' = 'en'
): string {
  const kind = resolveCourseKind(course);
  if (language === 'bn') {
    if (kind === 'free') return 'ফ্রি কোর্স';
    if (kind === 'combo') return 'কম্বো';
    if (kind === 'single_subject') return 'একক বিষয়';
    return 'ফুল কোর্স';
  }
  if (kind === 'free') return 'Free';
  if (kind === 'combo') return 'Combo';
  if (kind === 'single_subject') return 'Single subject';
  return 'Full course';
}

export function matchesCourseTypeFilter(
  course: Course,
  filter: CourseTypeFilter
): boolean {
  if (filter === 'all') return true;
  const kind = resolveCourseKind(course);
  if (filter === 'free') return kind === 'free';
  if (filter === 'combos') return kind === 'combo';
  if (filter === 'single_subject') return kind === 'single_subject';
  return true;
}

export function isComboInCategoryAndDivision(
  combo: ComboCourse,
  courseMap: ReadonlyMap<string, Course>,
  selectedCategory: CourseCategory | null,
  selectedDivisionId: string
): boolean {
  if (!combo || combo.isActive !== true) return false;
  if (!selectedCategory) return true;

  const includedCourses = (combo.courseIds || [])
    .map((id) => courseMap.get(id))
    .filter((c): c is Course => Boolean(c));

  if (includedCourses.length === 0) return false;

  const activeDivisions = getActiveDivisions(selectedCategory);
  if (selectedDivisionId !== 'all' && activeDivisions.length > 0) {
    return includedCourses.some((c) =>
      isCourseInDivision(c, selectedCategory, selectedDivisionId)
    );
  }

  return includedCourses.some((c) => isCourseInCategory(c, selectedCategory));
}

export function getDefaultSelectedCategoryId(
  activeCategories: ReadonlyArray<CourseCategory>,
  courses: ReadonlyArray<Course>,
  combos: ReadonlyArray<ComboCourse> = []
): string | null {
  if (activeCategories.length === 0) return null;
  const courseMap = new Map(courses.map((c) => [c.id, c]));
  const firstWithContent = activeCategories.find(
    (cat) =>
      courses.some((c) => isCourseInCategory(c, cat)) ||
      combos.some((combo) => isComboInCategoryAndDivision(combo, courseMap, cat, 'all'))
  );
  return firstWithContent ? firstWithContent.id : activeCategories[0].id;
}

function getTimestamp(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function sortCoursesList(
  list: Course[],
  sortBy: CourseSortOption,
  getEnrolledCount: (course: Course) => number,
  prioritizeFeaturedOrder: boolean = false
): Course[] {
  const copy = [...list];
  copy.sort((a, b) => {
    if (prioritizeFeaturedOrder && sortBy === 'popular') {
      const aOrd =
        typeof a.featuredOrder === 'number' && a.featuredOrder > 0
          ? a.featuredOrder
          : Number.MAX_SAFE_INTEGER;
      const bOrd =
        typeof b.featuredOrder === 'number' && b.featuredOrder > 0
          ? b.featuredOrder
          : Number.MAX_SAFE_INTEGER;
      if (aOrd !== bOrd) return aOrd - bOrd;
    }

    if (sortBy === 'newest') {
      return getTimestamp(b.createdAt) - getTimestamp(a.createdAt);
    }
    if (sortBy === 'price_low') {
      const pa = isCourseFree(a) ? 0 : resolveCoursePricing(a).effectivePrice;
      const pb = isCourseFree(b) ? 0 : resolveCoursePricing(b).effectivePrice;
      return pa - pb;
    }
    if (sortBy === 'price_high') {
      const pa = isCourseFree(a) ? 0 : resolveCoursePricing(a).effectivePrice;
      const pb = isCourseFree(b) ? 0 : resolveCoursePricing(b).effectivePrice;
      return pb - pa;
    }
    if (sortBy === 'discount_high') {
      const pa = isCourseFree(a) ? null : resolveCoursePricing(a);
      const pb = isCourseFree(b) ? null : resolveCoursePricing(b);
      const pctA = pa ? pa.discountPercentage : 0;
      const pctB = pb ? pb.discountPercentage : 0;
      if (pctB !== pctA) {
        return pctB - pctA;
      }
      return (pb ? pb.savingsAmount : 0) - (pa ? pa.savingsAmount : 0);
    }

    // Default: popular
    if ((b.isPopular ? 1 : 0) !== (a.isPopular ? 1 : 0)) {
      return (b.isPopular ? 1 : 0) - (a.isPopular ? 1 : 0);
    }
    const enrollDiff = getEnrolledCount(b) - getEnrolledCount(a);
    if (enrollDiff !== 0) return enrollDiff;
    return getTimestamp(b.createdAt) - getTimestamp(a.createdAt);
  });
  return copy;
}

function sortCombosList(
  list: ComboCourse[],
  allCourses: ReadonlyArray<Course>,
  sortBy: CourseSortOption
): ComboCourse[] {
  const copy = [...list];
  copy.sort((a, b) => {
    if (sortBy === 'newest') {
      return getTimestamp(b.createdAt) - getTimestamp(a.createdAt);
    }
    if (sortBy === 'price_low') {
      return (
        resolveComboPricing(a, allCourses).effectivePrice -
        resolveComboPricing(b, allCourses).effectivePrice
      );
    }
    if (sortBy === 'price_high') {
      return (
        resolveComboPricing(b, allCourses).effectivePrice -
        resolveComboPricing(a, allCourses).effectivePrice
      );
    }
    if (sortBy === 'discount_high') {
      const pa = resolveComboPricing(a, allCourses);
      const pb = resolveComboPricing(b, allCourses);
      if (pb.discountPercentage !== pa.discountPercentage) {
        return pb.discountPercentage - pa.discountPercentage;
      }
      return pb.savingsAmount - pa.savingsAmount;
    }
    if ((b.isFeatured ? 1 : 0) !== (a.isFeatured ? 1 : 0)) {
      return (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0);
    }
    return (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0);
  });
  return copy;
}

/**
 * Pure discovery pipeline covering category, conditional division, course type,
 * search, sorting, deduplicated section grouping, and empty-section omission.
 */
export function buildCourseDiscoverySections(
  params: BuildCourseDiscoveryParams
): CourseDiscoveryResult {
  const {
    courses,
    combos,
    categories,
    selectedCategory,
    selectedDivisionId,
    typeFilter,
    searchQuery = '',
    sortBy = 'popular',
    getEnrolledCount = (c) => Number(c.enrolledCount) || 0,
  } = params;

  const courseMap = new Map<string, Course>();
  for (const c of courses) {
    if (c && c.id) courseMap.set(c.id, c);
  }

  const activeDivisions = selectedCategory ? getActiveDivisions(selectedCategory) : [];
  const effectiveDivisionId =
    selectedCategory &&
    selectedDivisionId !== 'all' &&
    activeDivisions.some((d) => d.id === selectedDivisionId)
      ? selectedDivisionId
      : 'all';

  let matchedCourses = [...courses];
  if (selectedCategory) {
    matchedCourses = matchedCourses.filter((c) => isCourseInCategory(c, selectedCategory));
    if (effectiveDivisionId !== 'all') {
      matchedCourses = matchedCourses.filter((c) =>
        isCourseInDivision(c, selectedCategory, effectiveDivisionId)
      );
    }
  }

  let matchedCombos = combos.filter((combo) =>
    isComboInCategoryAndDivision(combo, courseMap, selectedCategory, effectiveDivisionId)
  );

  const q = searchQuery.trim().toLowerCase();
  if (q) {
    matchedCourses = matchedCourses.filter((c) => {
      const liveEn = resolveCourseCategoryDisplay(c, categories, 'en');
      const liveBn = resolveCourseCategoryDisplay(c, categories, 'bn');
      return (
        (c.title || '').toLowerCase().includes(q) ||
        (c.titleBn || '').toLowerCase().includes(q) ||
        (c.shortDescription || '').toLowerCase().includes(q) ||
        (c.shortDescriptionBn || '').toLowerCase().includes(q) ||
        (c.categoryLabelEn || '').toLowerCase().includes(q) ||
        (c.categoryLabelBn || '').toLowerCase().includes(q) ||
        liveEn.combined.toLowerCase().includes(q) ||
        liveBn.combined.toLowerCase().includes(q) ||
        liveEn.allLabels.some((label) => label.toLowerCase().includes(q)) ||
        liveBn.allLabels.some((label) => label.toLowerCase().includes(q))
      );
    });

    matchedCombos = matchedCombos.filter((combo) => {
      if (
        (combo.name || '').toLowerCase().includes(q) ||
        (combo.description || '').toLowerCase().includes(q)
      ) {
        return true;
      }
      return (combo.courseIds || []).some((id) => {
        const included = courseMap.get(id);
        if (!included) return false;
        return (
          (included.title || '').toLowerCase().includes(q) ||
          (included.titleBn || '').toLowerCase().includes(q)
        );
      });
    });
  }

  const sections: CourseDiscoverySection[] = [];
  const pushSection = (
    key: CourseDiscoverySectionKey,
    sectionCourses: Course[],
    sectionCombos: ComboCourse[] = []
  ) => {
    const totalCount = sectionCourses.length + sectionCombos.length;
    if (totalCount > 0) {
      sections.push({ key, courses: sectionCourses, combos: sectionCombos, totalCount });
    }
  };

  if (typeFilter === 'all') {
    const topPicks = sortCoursesList(
      matchedCourses.filter((c) => Boolean(c.isFeatured)),
      sortBy,
      getEnrolledCount,
      true
    );
    const seenIds = new Set(topPicks.map((c) => c.id));
    const remaining = matchedCourses.filter((c) => !seenIds.has(c.id));

    const comboFlagCourses = sortCoursesList(
      remaining.filter((c) => resolveCourseKind(c) === 'combo'),
      sortBy,
      getEnrolledCount
    );
    const sortedCombos = sortCombosList(matchedCombos, courses, sortBy);
    const fullCourses = sortCoursesList(
      remaining.filter((c) => resolveCourseKind(c) === 'full_course'),
      sortBy,
      getEnrolledCount
    );
    const singleSubjectCourses = sortCoursesList(
      remaining.filter((c) => resolveCourseKind(c) === 'single_subject'),
      sortBy,
      getEnrolledCount
    );
    const freeCourses = sortCoursesList(
      remaining.filter((c) => resolveCourseKind(c) === 'free'),
      sortBy,
      getEnrolledCount
    );

    pushSection('top_picks', topPicks);
    pushSection('combos', comboFlagCourses, sortedCombos);
    pushSection('full_courses', fullCourses);
    pushSection('single_subject', singleSubjectCourses);
    pushSection('free', freeCourses);
  } else if (typeFilter === 'combos') {
    const comboCoursesList = sortCoursesList(
      matchedCourses.filter((c) => matchesCourseTypeFilter(c, 'combos')),
      sortBy,
      getEnrolledCount
    );
    const sortedCombos = sortCombosList(matchedCombos, courses, sortBy);
    pushSection('combos', comboCoursesList, sortedCombos);
  } else if (typeFilter === 'single_subject') {
    const singleCoursesList = sortCoursesList(
      matchedCourses.filter((c) => matchesCourseTypeFilter(c, 'single_subject')),
      sortBy,
      getEnrolledCount
    );
    pushSection('single_subject', singleCoursesList);
  } else if (typeFilter === 'free') {
    const freeCoursesList = sortCoursesList(
      matchedCourses.filter((c) => matchesCourseTypeFilter(c, 'free')),
      sortBy,
      getEnrolledCount
    );
    const freeCombosList = sortCombosList(
      matchedCombos.filter((combo) => resolveComboPricing(combo, courses).isFree),
      courses,
      sortBy
    );
    pushSection('free', freeCoursesList, freeCombosList);
  }

  let totalCourses = 0;
  let totalCombos = 0;
  for (const s of sections) {
    totalCourses += s.courses.length;
    totalCombos += s.combos.length;
  }

  return {
    sections,
    totalItemsCount: totalCourses + totalCombos,
    matchedCoursesCount: totalCourses,
    matchedCombosCount: totalCombos,
  };
}

/**
 * Helper to convert an ISO timestamp to an HTML datetime-local input value (local time).
 */
export function isoToDateTimeLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
