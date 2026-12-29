import type { ComboCourse, ComboEnrollment, Course } from '../types';
import { resolveCoursePricing } from './coursePricing';

export interface ComboPriceCalculation {
  courseIds: string[];
  matchedCourses: Course[];
  missingCourseIds: string[];
  originalTotalPrice: number;
  sellingPrice: number;
  discountAmount: number;
  discountPercentage: number;
}

export interface ComboOwnershipSummary {
  ownedCourseIds: string[];
  missingCourseIds: string[];
  hasDirectComboEnrollment: boolean;
  ownsAllIncludedCourses: boolean;
  ownsSomeCourses: boolean;
}

export function getCourseEffectiveUnitPrice(
  course: Partial<Pick<Course, 'price' | 'discountPrice' | 'originalPrice' | 'discountedPrice' | 'isFree' | 'currency'>>
): number {
  return Math.round(resolveCoursePricing(course).effectivePrice);
}

export function dedupeCourseIds(courseIds: unknown): string[] {
  if (!Array.isArray(courseIds)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of courseIds) {
    if (typeof raw !== 'string') continue;
    const clean = raw.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
  }
  return result;
}

const BENGALI_TO_ASCII_DIGITS: Record<string, string> = {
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

export function normalizeComboPriceInput(raw: unknown): number | string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw === 'number') return raw;
  if (typeof raw !== 'string') return Number.NaN;

  const trimmed = raw.trim();
  if (!trimmed) return '';

  const normalizedDigits = trimmed.replace(/[০-৯]/g, (d) => BENGALI_TO_ASCII_DIGITS[d] || d);
  const cleaned = normalizedDigits.replace(/[,৳\s]/g, '').replace(/^(bdt|tk)\.?/i, '').trim();
  if (!cleaned) return '';

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : Number.NaN;
}

export function calculateComboPricing(
  rawCourseIds: unknown,
  allCourses: Course[],
  rawSellingPrice?: number | string | null
): ComboPriceCalculation {
  const courseIds = dedupeCourseIds(rawCourseIds);
  const courseMap = new Map<string, Course>();
  for (const c of allCourses) {
    if (c && c.id) {
      courseMap.set(c.id, c);
    }
  }

  const matchedCourses: Course[] = [];
  const missingCourseIds: string[] = [];

  for (const cId of courseIds) {
    const match = courseMap.get(cId);
    if (match) {
      matchedCourses.push(match);
    } else {
      missingCourseIds.push(cId);
    }
  }

  const originalTotalPrice = matchedCourses.reduce(
    (sum, c) => sum + getCourseEffectiveUnitPrice(c),
    0
  );

  const normalizedSelling = normalizeComboPriceInput(rawSellingPrice);
  const parsedSelling =
    normalizedSelling === undefined || normalizedSelling === null || normalizedSelling === ''
      ? originalTotalPrice
      : Number(normalizedSelling);

  const sellingPrice =
    Number.isFinite(parsedSelling) && parsedSelling >= 0
      ? Math.round(parsedSelling)
      : originalTotalPrice;

  const discountAmount = Math.max(0, originalTotalPrice - sellingPrice);
  const discountPercentage =
    originalTotalPrice > 0 ? Math.round((discountAmount / originalTotalPrice) * 100) : 0;

  return {
    courseIds,
    matchedCourses,
    missingCourseIds,
    originalTotalPrice,
    sellingPrice,
    discountAmount,
    discountPercentage,
  };
}

export function validateComboInput(params: {
  name?: string;
  courseIds: unknown;
  sellingPrice?: number | string | null;
  allCourses: Course[];
}): { valid: true; pricing: ComboPriceCalculation } | { valid: false; error: string } {
  const cleanName = typeof params.name === 'string' ? params.name.trim() : '';
  if (!cleanName) {
    return { valid: false, error: 'Combo name is required.' };
  }
  if (cleanName.length > 160) {
    return { valid: false, error: 'Combo name must be 160 characters or fewer.' };
  }

  const rawPrice = normalizeComboPriceInput(params.sellingPrice);
  if (rawPrice !== undefined && rawPrice !== null && rawPrice !== '') {
    const numericPrice = Number(rawPrice);
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      return { valid: false, error: 'Combo selling price cannot be negative.' };
    }
  }

  const pricing = calculateComboPricing(params.courseIds, params.allCourses, rawPrice);
  if (pricing.courseIds.length === 0) {
    return { valid: false, error: 'A combo course must include at least one valid course.' };
  }
  if (pricing.missingCourseIds.length > 0) {
    return {
      valid: false,
      error: `Selected course(s) no longer exist: ${pricing.missingCourseIds.join(', ')}`,
    };
  }

  return { valid: true, pricing };
}

export function computeComboOwnershipSummary(params: {
  combo: ComboCourse;
  hasActiveCourseAccess: (courseId: string) => boolean;
  comboEnrollments?: ComboEnrollment[];
  studentUid?: string | null;
}): ComboOwnershipSummary {
  const uniqueIds = dedupeCourseIds(params.combo.courseIds || []);
  const ownedCourseIds = uniqueIds.filter((cId) => params.hasActiveCourseAccess(cId));
  const missingCourseIds = uniqueIds.filter((cId) => !ownedCourseIds.includes(cId));

  const hasDirectComboEnrollment = Boolean(
    params.studentUid &&
      (params.comboEnrollments || []).some(
        (e) =>
          e.comboId === params.combo.id &&
          e.studentUid === params.studentUid &&
          e.purchaseStatus === 'active'
      )
  );

  const ownsAllIncludedCourses =
    uniqueIds.length > 0 && missingCourseIds.length === 0;

  return {
    ownedCourseIds,
    missingCourseIds,
    hasDirectComboEnrollment,
    ownsAllIncludedCourses,
    ownsSomeCourses: ownedCourseIds.length > 0 && !ownsAllIncludedCourses,
  };
}
