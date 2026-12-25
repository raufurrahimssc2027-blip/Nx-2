import type { Course, CourseCategory, CourseCategoryAssignment, CourseDivision } from '../types';
import { AVAILABLE_COURSE_SECTIONS } from '../types/homepage';

export const MAX_CATEGORY_NAME_LENGTH = 80;
export const MAX_CATEGORY_DESCRIPTION_LENGTH = 300;
export const MAX_DIVISION_NAME_LENGTH = 80;
export const MAX_DIVISIONS_PER_CATEGORY = 50;
export const MAX_CATEGORY_THUMBNAIL_URL_LENGTH = 2048;

export const CATEGORY_ACCENT_PRESETS: ReadonlyArray<{
  key: string;
  label: string;
  hex: string;
}> = [
  { key: 'emerald', label: 'Emerald', hex: '#10b981' },
  { key: 'teal', label: 'Teal', hex: '#14b8a6' },
  { key: 'cyan', label: 'Cyan', hex: '#06b6d4' },
  { key: 'sky', label: 'Sky', hex: '#0ea5e9' },
  { key: 'blue', label: 'Blue', hex: '#3b82f6' },
  { key: 'indigo', label: 'Indigo', hex: '#6366f1' },
  { key: 'violet', label: 'Violet', hex: '#8b5cf6' },
  { key: 'purple', label: 'Purple', hex: '#a855f7' },
];

export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export interface NormalizedCourseCategory extends CourseCategory {
  id: string;
  name: string;
  slug: string;
  nameEn: string;
  nameBn: string;
  thumbnail: string;
  image: string;
  hasDivisions: boolean;
  divisions: CourseDivision[];
  isActive: boolean;
  sortOrder: number;
  displayOrder: number;
  description: string;
  descriptionBn: string;
  icon: string;
  color: string;
  createdAt: string;
  updatedAt: string;
}

export type CategoryDeleteResolution =
  | { mode: 'reassign'; targetCategoryId: string; targetDivisionId?: string | null }
  | { mode: 'clear' };

export type DivisionDeleteResolution =
  | { mode: 'reassign'; targetDivisionId: string }
  | { mode: 'clear' };

export interface CourseCategoryAssignmentInput {
  categoryId: string;
  divisionId?: string | null;
}

export interface CourseCategoryPayload {
  categoryId: string | null;
  categoryName: string | null;
  category: string;
  categoryLabelEn: string;
  categoryLabelBn: string;
  divisionId: string | null;
  divisionName: string | null;
  libraryId: string | null;
  categoryIds: string[];
  categoryAssignments: CourseCategoryAssignment[];
}

export interface CourseCategoryDisplay {
  categoryName: string;
  divisionName: string | null;
  combined: string;
  /** Compact summary such as "SSC 27 · Science +1" when assigned to multiple placements. */
  summary: string;
  /** Ordered list of all formatted "Category" or "Category · Division" labels for this course. */
  allLabels: string[];
  category: NormalizedCourseCategory | null;
  division: CourseDivision | null;
  isUncategorized: boolean;
}

function stableShortHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 8) || '0';
}

function toIsoString(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  if (value && typeof value === 'object' && typeof (value as { toDate?: () => Date }).toDate === 'function') {
    try {
      const date = (value as { toDate: () => Date }).toDate();
      if (!isNaN(date.getTime())) return date.toISOString();
    } catch {
      return fallback;
    }
  }
  if (value instanceof Date && !isNaN(value.getTime())) {
    return value.toISOString();
  }
  return fallback;
}

export function isValidFirestoreDocId(value: string): boolean {
  return typeof value === 'string' && SAFE_ID_REGEX.test(value);
}

/**
 * Computes the deterministic central Chapter Library document ID for a Category
 * (when `divisionId` is null/empty) or a Category + Division pair.
 * Guaranteed to match `^[a-zA-Z0-9_-]{1,128}$` or return `null` when `categoryId` is empty.
 */
export function buildCentralLibraryId(
  categoryId: string | null | undefined,
  divisionId?: string | null
): string | null {
  const cleanCat = String(categoryId || '').trim();
  if (!cleanCat) return null;
  const safeCat = isValidFirestoreDocId(cleanCat) ? cleanCat : slugifyCategory(cleanCat, 'cat');

  const cleanDiv = String(divisionId || '').trim();
  if (!cleanDiv) {
    const direct = `clib_cat_${safeCat}`;
    if (direct.length <= 128 && isValidFirestoreDocId(direct)) return direct;
    const hash = stableShortHash(cleanCat);
    return `clib_cat_${safeCat.slice(0, 118 - hash.length)}_${hash}`;
  }

  const safeDiv = isValidFirestoreDocId(cleanDiv) ? cleanDiv : slugifyCategory(cleanDiv, 'div');
  const direct = `clib_div_${safeCat}__${safeDiv}`;
  if (direct.length <= 128 && isValidFirestoreDocId(direct)) return direct;
  const hash = stableShortHash(`${cleanCat}::${cleanDiv}`);
  const halfBudget = Math.max(12, Math.floor((116 - hash.length) / 2));
  return `clib_div_${safeCat.slice(0, halfBudget)}__${safeDiv.slice(0, halfBudget)}_${hash}`;
}

export function isSafeCategoryThumbnailUrl(value?: string | null): boolean {
  const trimmed = String(value || '').trim();
  if (!trimmed) return true;
  if (trimmed.length > MAX_CATEGORY_THUMBNAIL_URL_LENGTH) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function slugifyCategory(input: string, fallbackPrefix: string = 'cat'): string {
  const raw = String(input || '').trim();
  const ascii = raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s_-]/g, '')
    .replace(/[\s_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);

  if (ascii) return ascii;
  const safePrefix = fallbackPrefix.replace(/[^a-zA-Z0-9_-]/g, '') || 'cat';
  if (raw) {
    return `${safePrefix}_${stableShortHash(raw)}`;
  }
  return `${safePrefix}_${Date.now().toString(36)}`;
}

export function generateStableCategoryId(name: string, existingIds: Iterable<string> = []): string {
  const used = new Set(Array.from(existingIds, (id) => String(id || '').trim()).filter(Boolean));
  const baseSlug = slugifyCategory(name, 'cat').slice(0, 48);
  const stamp = Date.now().toString(36);
  for (let attempt = 0; attempt < 20; attempt++) {
    const suffix = Math.random().toString(36).slice(2, 6);
    const candidate = `cat_${baseSlug}_${stamp}${attempt > 0 ? attempt : ''}${suffix}`.slice(0, 128);
    if (!used.has(candidate) && isValidFirestoreDocId(candidate)) {
      return candidate;
    }
  }
  return `cat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function generateStableDivisionId(name: string, existingIds: Iterable<string> = []): string {
  const used = new Set(Array.from(existingIds, (id) => String(id || '').trim()).filter(Boolean));
  const baseSlug = slugifyCategory(name, 'div').slice(0, 48);
  const stamp = Date.now().toString(36);
  for (let attempt = 0; attempt < 20; attempt++) {
    const suffix = Math.random().toString(36).slice(2, 6);
    const candidate = `div_${baseSlug}_${stamp}${attempt > 0 ? attempt : ''}${suffix}`.slice(0, 128);
    if (!used.has(candidate) && isValidFirestoreDocId(candidate)) {
      return candidate;
    }
  }
  return `div_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizeDivision(
  raw: Partial<CourseDivision> | string | null | undefined,
  index: number = 0
): CourseDivision | null {
  const srcObj: Partial<CourseDivision> | null =
    typeof raw === 'string' ? { name: raw } : raw && typeof raw === 'object' ? raw : null;
  if (!srcObj) return null;
  const primaryName = String(srcObj.name || srcObj.nameEn || srcObj.nameBn || '')
    .trim()
    .slice(0, MAX_DIVISION_NAME_LENGTH);
  if (!primaryName) return null;
  const nameEn = String(srcObj.nameEn || primaryName).trim().slice(0, MAX_DIVISION_NAME_LENGTH);
  const nameBn = String(srcObj.nameBn || primaryName).trim().slice(0, MAX_DIVISION_NAME_LENGTH);
  const slug = slugifyCategory(srcObj.slug || primaryName, 'div');
  const rawId = String(srcObj.id || '').trim();
  const id = isValidFirestoreDocId(rawId) ? rawId : `div_${slug}_${stableShortHash(`${primaryName}:${index}`)}`;
  const parsedOrder = Number(srcObj.sortOrder);
  const sortOrder = Number.isFinite(parsedOrder) ? Math.max(0, Math.min(99999, Math.floor(parsedOrder))) : index + 1;

  return {
    id,
    name: primaryName,
    nameEn,
    nameBn,
    slug,
    sortOrder,
    isActive: srcObj.isActive !== false,
  };
}

export function sortDivisions(divisions: ReadonlyArray<CourseDivision>): CourseDivision[] {
  return [...divisions].sort((a, b) => {
    const orderDiff = (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0);
    if (orderDiff !== 0) return orderDiff;
    return (a.name || '').localeCompare(b.name || '');
  });
}

export function normalizeCategory(
  raw: Partial<CourseCategory> | null | undefined,
  fallbackId?: string
): NormalizedCourseCategory {
  const nowIso = new Date().toISOString();
  const src = raw && typeof raw === 'object' ? raw : {};
  const primaryName = String(src.name || src.nameEn || src.nameBn || 'Untitled Category')
    .trim()
    .slice(0, MAX_CATEGORY_NAME_LENGTH);
  const nameEn = String(src.nameEn || primaryName).trim().slice(0, MAX_CATEGORY_NAME_LENGTH);
  const nameBn = String(src.nameBn || primaryName).trim().slice(0, MAX_CATEGORY_NAME_LENGTH);

  const rawSlugSource = String(src.slug || '').trim();
  const slug = rawSlugSource
    ? slugifyCategory(rawSlugSource, 'cat')
    : slugifyCategory(primaryName, 'cat');

  const candidateId = String(fallbackId || src.id || slug).trim();
  const id = isValidFirestoreDocId(candidateId) ? candidateId : slugifyCategory(candidateId || primaryName, 'cat');

  const rawThumb = String(src.thumbnail || src.image || '').trim();
  const safeThumb = isSafeCategoryThumbnailUrl(rawThumb) ? rawThumb : '';

  const seenDivIds = new Set<string>();
  const normalizedDivs: CourseDivision[] = [];
  if (Array.isArray(src.divisions)) {
    for (let i = 0; i < src.divisions.length && normalizedDivs.length < MAX_DIVISIONS_PER_CATEGORY; i++) {
      const normalized = normalizeDivision(src.divisions[i], i);
      if (normalized && !seenDivIds.has(normalized.id)) {
        seenDivIds.add(normalized.id);
        normalizedDivs.push(normalized);
      }
    }
  }

  const rawOrder = src.sortOrder !== undefined ? Number(src.sortOrder) : Number(src.displayOrder);
  const sortOrder = Number.isFinite(rawOrder) ? Math.max(0, Math.min(99999, Math.floor(rawOrder))) : 0;

  const rawHasDivisions = (src as { hasDivisions?: unknown }).hasDivisions;
  const hasDivisions =
    typeof rawHasDivisions === 'boolean'
      ? rawHasDivisions
      : typeof rawHasDivisions === 'string'
        ? rawHasDivisions.trim().toLowerCase() === 'true'
        : normalizedDivs.length > 0;

  return {
    id,
    name: primaryName,
    slug,
    nameEn,
    nameBn,
    thumbnail: safeThumb,
    image: safeThumb,
    hasDivisions,
    divisions: sortDivisions(normalizedDivs),
    isActive: src.isActive !== false,
    sortOrder,
    displayOrder: sortOrder,
    description: String(src.description || '').trim().slice(0, MAX_CATEGORY_DESCRIPTION_LENGTH),
    descriptionBn: String(src.descriptionBn || '').trim().slice(0, MAX_CATEGORY_DESCRIPTION_LENGTH),
    icon: String(src.icon || 'BookOpen').trim().slice(0, 60) || 'BookOpen',
    color: String(src.color || '').trim().slice(0, 40),
    createdAt: toIsoString(src.createdAt, nowIso),
    updatedAt: toIsoString(src.updatedAt, nowIso),
  };
}

export function sortCategories(categories: ReadonlyArray<CourseCategory>): NormalizedCourseCategory[] {
  return categories
    .map((cat) => normalizeCategory(cat, cat.id))
    .sort((a, b) => {
      const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return a.name.localeCompare(b.name);
    });
}

export function getActiveCategories(categories: ReadonlyArray<CourseCategory>): NormalizedCourseCategory[] {
  return sortCategories(categories).filter((cat) => cat.isActive !== false);
}

export function getActiveDivisions(category: CourseCategory | null | undefined): CourseDivision[] {
  if (!category || !Array.isArray(category.divisions)) {
    return [];
  }
  const seenDivIds = new Set<string>();
  const normalizedDivs: CourseDivision[] = [];
  for (let i = 0; i < category.divisions.length && normalizedDivs.length < MAX_DIVISIONS_PER_CATEGORY; i++) {
    const normalized = normalizeDivision(
      category.divisions[i] as unknown as Partial<CourseDivision> | string,
      i
    );
    if (normalized && !seenDivIds.has(normalized.id)) {
      seenDivIds.add(normalized.id);
      normalizedDivs.push(normalized);
    }
  }
  const rawHas = (category as unknown as { hasDivisions?: unknown }).hasDivisions;
  const hasDivisions =
    typeof rawHas === 'boolean'
      ? rawHas
      : typeof rawHas === 'string'
        ? rawHas.trim().toLowerCase() === 'true'
        : normalizedDivs.length > 0;
  if (!hasDivisions) {
    return [];
  }
  return sortDivisions(normalizedDivs).filter((div) => div.isActive !== false);
}

export function getCategoryDisplayName(
  category: CourseCategory | null | undefined,
  language: 'bn' | 'en' | string
): string {
  if (!category) return '';
  if (language === 'bn') {
    return (category.nameBn || category.name || category.nameEn || '').trim();
  }
  return (category.nameEn || category.name || category.nameBn || '').trim();
}

export function getDivisionDisplayName(
  division: CourseDivision | null | undefined,
  language: 'bn' | 'en' | string
): string {
  if (!division) return '';
  if (language === 'bn') {
    return (division.nameBn || division.name || division.nameEn || '').trim();
  }
  return (division.nameEn || division.name || division.nameBn || '').trim();
}

function normKey(value?: string | null): string {
  return String(value || '').trim().toLowerCase();
}

/**
 * Returns the deduplicated, ordered list of explicit category (+ optional division)
 * assignments stored on a course (`categoryAssignments`, falling back to `categoryId`
 * and appending any unrepresented `categoryIds`). Does not read legacy `assignedSections`.
 */
export function getExplicitCourseCategoryAssignments(
  course: Course | null | undefined
): CourseCategoryAssignment[] {
  if (!course) return [];
  const result: CourseCategoryAssignment[] = [];
  const seen = new Set<string>();

  const pushUnique = (entry: CourseCategoryAssignment) => {
    const catId = String(entry.categoryId || '').trim();
    if (!catId) return;
    const divId = String(entry.divisionId || '').trim() || null;
    const key = `${catId}::${divId || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    result.push({
      categoryId: catId,
      categoryName: entry.categoryName ? String(entry.categoryName).trim() : null,
      categoryLabelEn: entry.categoryLabelEn ? String(entry.categoryLabelEn).trim() : null,
      categoryLabelBn: entry.categoryLabelBn ? String(entry.categoryLabelBn).trim() : null,
      categorySlug: entry.categorySlug ? String(entry.categorySlug).trim() : null,
      divisionId: divId,
      divisionName: entry.divisionName ? String(entry.divisionName).trim() : null,
    });
  };

  if (Array.isArray(course.categoryAssignments) && course.categoryAssignments.length > 0) {
    for (const raw of course.categoryAssignments) {
      if (!raw || typeof raw !== 'object') continue;
      pushUnique(raw);
    }
  }

  const primaryCatId = String(course.categoryId || '').trim();
  if (result.length === 0 && primaryCatId) {
    const primaryDivId = String(course.divisionId || '').trim() || null;
    pushUnique({
      categoryId: primaryCatId,
      categoryName: course.categoryName ?? null,
      categoryLabelEn: course.categoryLabelEn ?? null,
      categoryLabelBn: course.categoryLabelBn ?? null,
      categorySlug: course.category ?? null,
      divisionId: primaryDivId,
      divisionName: course.divisionName ?? null,
    });
  }

  if (Array.isArray(course.categoryIds) && course.categoryIds.length > 0) {
    const representedCats = new Set(result.map((r) => r.categoryId));
    for (const rawId of course.categoryIds) {
      const catId = String(rawId || '').trim();
      if (!catId || representedCats.has(catId)) continue;
      representedCats.add(catId);
      pushUnique({ categoryId: catId, divisionId: null });
    }
  }

  return result;
}

/**
 * Resolves a course's current category/division assignments into clean form rows
 * (`{ categoryId, divisionId }[]`) for initializing the course editor.
 */
export function getCourseCategoryAssignmentsForForm(
  course: Course | null | undefined,
  categories: ReadonlyArray<CourseCategory>
): Array<{ categoryId: string; divisionId: string }> {
  if (!course) return [];
  const explicit = getExplicitCourseCategoryAssignments(course);
  const rows: Array<{ categoryId: string; divisionId: string }> = [];
  const seen = new Set<string>();
  const pushRow = (categoryId: string, divisionId: string) => {
    const key = `${categoryId}::${divisionId}`;
    if (!categoryId || seen.has(key)) return;
    seen.add(key);
    rows.push({ categoryId, divisionId });
  };

  if (explicit.length > 0) {
    if (!Array.isArray(categories) || categories.length === 0) {
      for (const entry of explicit) {
        pushRow(entry.categoryId, entry.divisionId || '');
      }
      return rows;
    }
    for (const entry of explicit) {
      const rawCat =
        categories.find((c) => c.id === entry.categoryId) ||
        categories.find((c) => normKey(c.slug) === normKey(entry.categoryId)) ||
        null;
      if (!rawCat) continue;
      const cat = normalizeCategory(rawCat, rawCat.id);
      if (!cat.hasDivisions) {
        pushRow(cat.id, '');
        continue;
      }
      const divId = String(entry.divisionId || '').trim();
      const matchedDiv = divId
        ? cat.divisions.find((d) => d.id === divId) || null
        : entry.divisionName
          ? cat.divisions.find((d) => matchesDivisionName(d, entry.divisionName!)) || null
          : null;
      pushRow(cat.id, matchedDiv ? matchedDiv.id : '');
    }
    return rows;
  }

  if (!Array.isArray(categories) || categories.length === 0) return [];
  for (const rawCat of categories) {
    if (!isCourseInCategory(course, rawCat)) continue;
    const cat = normalizeCategory(rawCat, rawCat.id);
    const matchedDiv = cat.hasDivisions ? findCourseDivision(course, cat) : null;
    pushRow(cat.id, matchedDiv ? matchedDiv.id : '');
  }
  return rows;
}

function matchesDivisionName(divObj: CourseDivision, rawName: string): boolean {
  const key = normKey(rawName);
  if (!key) return false;
  return (
    key === normKey(divObj.name) ||
    key === normKey(divObj.nameEn) ||
    key === normKey(divObj.nameBn) ||
    key === normKey(divObj.slug)
  );
}

/**
 * Determines whether a course belongs to the given category.
 * When explicit category assignments (`categoryAssignments`, `categoryId`, or `categoryIds`)
 * are present, matches strictly by stable ID so a course never leaks into an unrelated
 * category (even if titles or stale legacy fields look similar).
 * Legacy courses without explicit IDs fall back to exact ID/slug match against
 * `category`, `assignedSections`, or `classBatchId`.
 */
export function isCourseInCategory(
  course: Course,
  category: CourseCategory
): boolean {
  if (!course || !category || !category.id) return false;

  const explicit = getExplicitCourseCategoryAssignments(course);
  if (explicit.length > 0) {
    return explicit.some((entry) => entry.categoryId === category.id);
  }

  const catIdKey = normKey(category.id);
  const catSlugKey = normKey(category.slug);
  const legacyCategory = normKey(course.category);

  if (legacyCategory && legacyCategory !== 'uncategorized' && (legacyCategory === catIdKey || (catSlugKey && legacyCategory === catSlugKey))) {
    return true;
  }

  const legacyBatchId = normKey(course.classBatchId);
  if (legacyBatchId && (legacyBatchId === catIdKey || (catSlugKey && legacyBatchId === catSlugKey))) {
    return true;
  }

  if (Array.isArray(course.assignedSections) && course.assignedSections.length > 0) {
    return course.assignedSections.some((sec) => {
      const secKey = normKey(sec);
      return Boolean(secKey && (secKey === catIdKey || (catSlugKey && secKey === catSlugKey)));
    });
  }

  return false;
}

export function getCoursesForCategory(
  courses: ReadonlyArray<Course>,
  category: CourseCategory
): Course[] {
  return courses.filter((course) => isCourseInCategory(course, category));
}

export function isCourseInDivision(
  course: Course,
  category: CourseCategory,
  division: CourseDivision | string
): boolean {
  if (!isCourseInCategory(course, category)) return false;

  const targetDivId = typeof division === 'string' ? division : division.id;
  if (!targetDivId) return false;

  const divObj =
    typeof division === 'string'
      ? (category.divisions || []).find((d) => d.id === targetDivId)
      : division;

  const explicit = getExplicitCourseCategoryAssignments(course);
  if (explicit.length > 0) {
    const forCategory = explicit.filter((entry) => entry.categoryId === category.id);
    if (forCategory.length === 0) return false;
    return forCategory.some((entry) => {
      const entryDivId = String(entry.divisionId || '').trim();
      if (entryDivId) {
        return entryDivId === targetDivId;
      }
      if (!entry.divisionName || !divObj) return false;
      return matchesDivisionName(divObj, entry.divisionName);
    });
  }

  const explicitDivisionId = String(course.divisionId || '').trim();
  if (explicitDivisionId) {
    return explicitDivisionId === targetDivId;
  }

  const legacyDivisionName = normKey(course.divisionName);
  if (!legacyDivisionName || !divObj) return false;

  return matchesDivisionName(divObj, legacyDivisionName);
}

export function getCoursesForDivision(
  courses: ReadonlyArray<Course>,
  category: CourseCategory,
  divisionId: string
): Course[] {
  const divObj = (category.divisions || []).find((d) => d.id === divisionId);
  return courses.filter((course) => isCourseInDivision(course, category, divObj || divisionId));
}

export function getUnassignedDivisionCourses(
  courses: ReadonlyArray<Course>,
  category: CourseCategory,
  onlyActiveDivisions: boolean = true
): Course[] {
  const categoryCourses = getCoursesForCategory(courses, category);
  const divs = onlyActiveDivisions ? getActiveDivisions(category) : sortDivisions(category.divisions || []);
  if (divs.length === 0) return categoryCourses;
  return categoryCourses.filter((course) => !divs.some((div) => isCourseInDivision(course, category, div)));
}

export function findCourseCategory(
  course: Course,
  categories: ReadonlyArray<CourseCategory>
): NormalizedCourseCategory | null {
  if (!course || !Array.isArray(categories) || categories.length === 0) return null;
  const explicit = getExplicitCourseCategoryAssignments(course);
  if (explicit.length > 0) {
    for (const entry of explicit) {
      const exact = categories.find((cat) => cat.id === entry.categoryId);
      if (exact) return normalizeCategory(exact, exact.id);
    }
    return null;
  }
  const matched = categories.find((cat) => isCourseInCategory(course, cat));
  return matched ? normalizeCategory(matched, matched.id) : null;
}

export function findCourseDivision(
  course: Course,
  category: CourseCategory | null | undefined
): CourseDivision | null {
  if (!course || !category || !Array.isArray(category.divisions) || category.divisions.length === 0) {
    return null;
  }
  const explicit = getExplicitCourseCategoryAssignments(course);
  if (explicit.length > 0) {
    const forCategory = explicit.filter((entry) => entry.categoryId === category.id);
    for (const entry of forCategory) {
      const entryDivId = String(entry.divisionId || '').trim();
      if (entryDivId) {
        const matched = category.divisions.find((div) => div.id === entryDivId);
        if (matched) return matched;
      }
    }
    return category.divisions.find((div) => isCourseInDivision(course, category, div)) || null;
  }
  const explicitDivId = String(course.divisionId || '').trim();
  if (explicitDivId) {
    return category.divisions.find((div) => div.id === explicitDivId) || null;
  }
  return category.divisions.find((div) => isCourseInDivision(course, category, div)) || null;
}

export function getUncategorizedCourses(
  courses: ReadonlyArray<Course>,
  categories: ReadonlyArray<CourseCategory>
): Course[] {
  return courses.filter((course) => !categories.some((cat) => isCourseInCategory(course, cat)));
}

function formatSummaryLabel(primaryCombined: string, allLabels: string[]): string {
  if (!primaryCombined) return allLabels[0] || '';
  const extraCount = Math.max(0, allLabels.length - 1);
  return extraCount > 0 ? `${primaryCombined} +${extraCount}` : primaryCombined;
}

/**
 * Resolves live display entries for all category (+ optional division) placements
 * assigned to a course, in primary-first order.
 */
export function resolveCourseCategoryDisplays(
  course: Course | null | undefined,
  categories: ReadonlyArray<CourseCategory>,
  language: 'bn' | 'en' | string = 'en'
): CourseCategoryDisplay[] {
  if (!course) return [];

  const explicit = getExplicitCourseCategoryAssignments(course);
  const items: CourseCategoryDisplay[] = [];
  const seenLabels = new Set<string>();

  const pushEntry = (item: Omit<CourseCategoryDisplay, 'summary' | 'allLabels'>) => {
    const key = normKey(item.combined);
    if (!key || seenLabels.has(key)) return;
    seenLabels.add(key);
    items.push({
      ...item,
      summary: item.combined,
      allLabels: [item.combined],
    });
  };

  if (explicit.length > 0) {
    for (const entry of explicit) {
      const rawCat = Array.isArray(categories)
        ? categories.find((c) => c.id === entry.categoryId) || null
        : null;
      if (rawCat) {
        const normCat = normalizeCategory(rawCat, rawCat.id);
        const catName = getCategoryDisplayName(normCat, language);
        let matchedDiv: CourseDivision | null = null;
        if (normCat.hasDivisions) {
          if (entry.divisionId) {
            matchedDiv = normCat.divisions.find((d) => d.id === entry.divisionId) || null;
          } else if (entry.divisionName) {
            matchedDiv = normCat.divisions.find((d) => matchesDivisionName(d, entry.divisionName!)) || null;
          }
        }
        const divName = matchedDiv ? getDivisionDisplayName(matchedDiv, language) : null;
        pushEntry({
          categoryName: catName,
          divisionName: divName,
          combined: divName ? `${catName} · ${divName}` : catName,
          category: normCat,
          division: matchedDiv,
          isUncategorized: false,
        });
      } else {
        const fallbackCatName =
          language === 'bn'
            ? (entry.categoryLabelBn || entry.categoryName || entry.categoryLabelEn || '').trim()
            : (entry.categoryName || entry.categoryLabelEn || entry.categoryLabelBn || '').trim();
        if (fallbackCatName && normKey(fallbackCatName) !== 'uncategorized' && fallbackCatName !== 'ক্যাটাগরিবিহীন') {
          const fallbackDivName = String(entry.divisionName || '').trim() || null;
          pushEntry({
            categoryName: fallbackCatName,
            divisionName: fallbackDivName,
            combined: fallbackDivName ? `${fallbackCatName} · ${fallbackDivName}` : fallbackCatName,
            category: null,
            division: null,
            isUncategorized: false,
          });
        }
      }
    }
  } else if (Array.isArray(categories) && categories.length > 0) {
    for (const rawCat of categories) {
      if (!isCourseInCategory(course, rawCat)) continue;
      const normCat = normalizeCategory(rawCat, rawCat.id);
      const catName = getCategoryDisplayName(normCat, language);
      const matchedDiv = normCat.hasDivisions ? findCourseDivision(course, normCat) : null;
      const divName = matchedDiv ? getDivisionDisplayName(matchedDiv, language) : null;
      pushEntry({
        categoryName: catName,
        divisionName: divName,
        combined: divName ? `${catName} · ${divName}` : catName,
        category: normCat,
        division: matchedDiv,
        isUncategorized: false,
      });
    }
  }

  if (items.length > 0) {
    const allLabels = items.map((i) => i.combined);
    return items.map((item) => ({
      ...item,
      allLabels,
      summary: formatSummaryLabel(item.combined, allLabels),
    }));
  }

  return [];
}

/**
 * Resolves live display names for a course's category and division by stable ID first,
 * falling back cleanly to denormalized course labels so legacy courses keep readable badges.
 * Also populates `allLabels` and `summary` for courses assigned to multiple categories.
 */
export function resolveCourseCategoryDisplay(
  course: Course | null | undefined,
  categories: ReadonlyArray<CourseCategory>,
  language: 'bn' | 'en' | string = 'en'
): CourseCategoryDisplay {
  if (!course) {
    return {
      categoryName: '',
      divisionName: null,
      combined: '',
      summary: '',
      allLabels: [],
      category: null,
      division: null,
      isUncategorized: true,
    };
  }

  const allDisplays = resolveCourseCategoryDisplays(course, categories, language);
  if (allDisplays.length > 0) {
    return allDisplays[0];
  }

  const rawCategory = normKey(course.category);
  const explicit = getExplicitCourseCategoryAssignments(course);
  const isExplicitlyUncategorized =
    explicit.length === 0 &&
    (!rawCategory || rawCategory === 'uncategorized' || rawCategory === 'general');

  const fallbackCatName =
    language === 'bn'
      ? (course.categoryLabelBn || course.categoryName || course.categoryLabelEn || '').trim()
      : (course.categoryName || course.categoryLabelEn || course.categoryLabelBn || '').trim();
  const fallbackDivName = String(course.divisionName || '').trim() || null;

  const displayCat =
    fallbackCatName && normKey(fallbackCatName) !== 'uncategorized' && fallbackCatName !== 'ক্যাটাগরিবিহীন'
      ? fallbackCatName
      : (language === 'bn' ? 'সাধারণ' : 'General');
  const combined = fallbackDivName ? `${displayCat} · ${fallbackDivName}` : displayCat;

  return {
    categoryName: displayCat,
    divisionName: fallbackDivName,
    combined,
    summary: combined,
    allLabels: combined ? [combined] : [],
    category: null,
    division: null,
    isUncategorized: isExplicitlyUncategorized,
  };
}

/**
 * Builds the canonical course fields linking a course to a single category and optional division.
 * Keeps legacy `category`, `categoryLabelEn`, `categoryLabelBn` and multi-category arrays in sync.
 */
export function buildCourseCategoryPayload(
  category: CourseCategory | null | undefined,
  division?: CourseDivision | null
): CourseCategoryPayload {
  if (!category) {
    return {
      categoryId: null,
      categoryName: null,
      category: 'uncategorized',
      categoryLabelEn: 'Uncategorized',
      categoryLabelBn: 'ক্যাটাগরিবিহীন',
      divisionId: null,
      divisionName: null,
      libraryId: null,
      categoryIds: [],
      categoryAssignments: [],
    };
  }

  const normalized = normalizeCategory(category, category.id);
  const validDivision =
    normalized.hasDivisions && division
      ? normalized.divisions.find((d) => d.id === division.id) || null
      : null;

  // Enforce strict division isolation: when a category has divisions enabled,
  // a course only binds to a central library once a valid division is selected.
  const libraryId = normalized.hasDivisions
    ? validDivision
      ? buildCentralLibraryId(normalized.id, validDivision.id)
      : null
    : buildCentralLibraryId(normalized.id, null);

  const assignment: CourseCategoryAssignment = {
    categoryId: normalized.id,
    categoryName: normalized.name,
    categoryLabelEn: normalized.nameEn || normalized.name,
    categoryLabelBn: normalized.nameBn || normalized.name,
    categorySlug: normalized.slug || normalized.id,
    divisionId: validDivision ? validDivision.id : null,
    divisionName: validDivision ? validDivision.name : null,
  };

  return {
    categoryId: normalized.id,
    categoryName: normalized.name,
    category: normalized.slug || normalized.id,
    categoryLabelEn: normalized.nameEn || normalized.name,
    categoryLabelBn: normalized.nameBn || normalized.name,
    divisionId: validDivision ? validDivision.id : null,
    divisionName: validDivision ? validDivision.name : null,
    libraryId,
    categoryIds: [normalized.id],
    categoryAssignments: [assignment],
  };
}

/**
 * Builds the canonical course fields for one or more category (+ optional division)
 * assignments. Index 0 becomes the primary `categoryId`/`divisionId`/`libraryId` used
 * for backward compatibility and the Central Chapter Library source.
 */
export function buildCourseCategoriesPayload(
  assignments: ReadonlyArray<CourseCategoryAssignmentInput | null | undefined>,
  allCategories: ReadonlyArray<CourseCategory>
): CourseCategoryPayload {
  const byId = new Map<string, NormalizedCourseCategory>();
  const bySlug = new Map<string, NormalizedCourseCategory>();
  for (const rawCat of allCategories || []) {
    if (!rawCat) continue;
    const norm = normalizeCategory(rawCat, rawCat.id);
    byId.set(norm.id, norm);
    if (norm.slug) bySlug.set(normKey(norm.slug), norm);
  }

  const normalizedAssignments: CourseCategoryAssignment[] = [];
  const seenKeys = new Set<string>();
  const categoryIds: string[] = [];
  const seenCatIds = new Set<string>();
  let primaryCat: NormalizedCourseCategory | null = null;
  let primaryDiv: CourseDivision | null = null;

  for (const item of assignments || []) {
    const rawCatId = String(item?.categoryId || '').trim();
    if (!rawCatId) continue;
    const cat = byId.get(rawCatId) || bySlug.get(normKey(rawCatId)) || null;
    if (!cat) continue;

    const rawDivId = String(item?.divisionId || '').trim();
    const validDiv =
      cat.hasDivisions && rawDivId
        ? cat.divisions.find((d) => d.id === rawDivId) || null
        : null;

    const dedupeKey = `${cat.id}::${validDiv ? validDiv.id : ''}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    if (!primaryCat) {
      primaryCat = cat;
      primaryDiv = validDiv;
    }
    if (!seenCatIds.has(cat.id)) {
      seenCatIds.add(cat.id);
      categoryIds.push(cat.id);
    }

    normalizedAssignments.push({
      categoryId: cat.id,
      categoryName: cat.name,
      categoryLabelEn: cat.nameEn || cat.name,
      categoryLabelBn: cat.nameBn || cat.name,
      categorySlug: cat.slug || cat.id,
      divisionId: validDiv ? validDiv.id : null,
      divisionName: validDiv ? validDiv.name : null,
    });
  }

  if (!primaryCat) {
    return buildCourseCategoryPayload(null, null);
  }

  const base = buildCourseCategoryPayload(primaryCat, primaryDiv);
  return {
    ...base,
    categoryIds,
    categoryAssignments: normalizedAssignments,
  };
}

/**
 * Rebuilds a payload from structured assignments while preserving already-stored
 * denormalized labels for any category ID absent from `knownCategories`.
 */
function rebuildPayloadPreservingKnown(
  entries: ReadonlyArray<CourseCategoryAssignment>,
  knownCategories: ReadonlyArray<CourseCategory>
): CourseCategoryPayload {
  const byId = new Map<string, NormalizedCourseCategory>();
  for (const rawCat of knownCategories || []) {
    if (!rawCat) continue;
    const norm = normalizeCategory(rawCat, rawCat.id);
    byId.set(norm.id, norm);
  }

  const deduped: CourseCategoryAssignment[] = [];
  const seenKeys = new Set<string>();
  const categoryIds: string[] = [];
  const seenCatIds = new Set<string>();

  for (const raw of entries) {
    const catId = String(raw?.categoryId || '').trim();
    if (!catId) continue;
    const knownCat = byId.get(catId) || null;
    if (knownCat) {
      const rawDivId = String(raw.divisionId || '').trim();
      const validDiv =
        knownCat.hasDivisions && rawDivId
          ? knownCat.divisions.find((d) => d.id === rawDivId) || null
          : null;
      const key = `${knownCat.id}::${validDiv ? validDiv.id : ''}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      if (!seenCatIds.has(knownCat.id)) {
        seenCatIds.add(knownCat.id);
        categoryIds.push(knownCat.id);
      }
      deduped.push({
        categoryId: knownCat.id,
        categoryName: knownCat.name,
        categoryLabelEn: knownCat.nameEn || knownCat.name,
        categoryLabelBn: knownCat.nameBn || knownCat.name,
        categorySlug: knownCat.slug || knownCat.id,
        divisionId: validDiv ? validDiv.id : null,
        divisionName: validDiv ? validDiv.name : null,
      });
    } else {
      const divId = String(raw.divisionId || '').trim() || null;
      const key = `${catId}::${divId || ''}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      if (!seenCatIds.has(catId)) {
        seenCatIds.add(catId);
        categoryIds.push(catId);
      }
      deduped.push({
        categoryId: catId,
        categoryName: raw.categoryName ?? null,
        categoryLabelEn: raw.categoryLabelEn ?? null,
        categoryLabelBn: raw.categoryLabelBn ?? null,
        categorySlug: raw.categorySlug ?? null,
        divisionId: divId,
        divisionName: divId ? (raw.divisionName ?? null) : null,
      });
    }
  }

  if (deduped.length === 0) {
    return buildCourseCategoryPayload(null, null);
  }

  const first = deduped[0];
  const firstCat = byId.get(first.categoryId) || null;
  if (firstCat) {
    const firstDiv = first.divisionId
      ? firstCat.divisions.find((d) => d.id === first.divisionId) || null
      : null;
    const base = buildCourseCategoryPayload(firstCat, firstDiv);
    return {
      ...base,
      categoryIds,
      categoryAssignments: deduped,
    };
  }

  return {
    categoryId: first.categoryId,
    categoryName: first.categoryName ?? null,
    category: first.categorySlug || first.categoryId,
    categoryLabelEn: first.categoryLabelEn || first.categoryName || '',
    categoryLabelBn: first.categoryLabelBn || first.categoryName || '',
    divisionId: first.divisionId ?? null,
    divisionName: first.divisionName ?? null,
    libraryId: buildCentralLibraryId(first.categoryId, first.divisionId ?? null),
    categoryIds,
    categoryAssignments: deduped,
  };
}

export function validateCategoryInput(params: {
  name: string;
  nameBn?: string;
  slug?: string;
  thumbnail?: string;
  description?: string;
  descriptionBn?: string;
  sortOrder?: number;
  existingCategories: ReadonlyArray<CourseCategory>;
  editingCategoryId?: string | null;
}): { ok: true; slug: string; error?: undefined } | { ok: false; error: string; slug?: undefined } {
  const cleanName = String(params.name || '').trim();
  const cleanNameBn = String(params.nameBn || '').trim();
  if (!cleanName && !cleanNameBn) {
    return { ok: false, error: 'Category name is required.' };
  }
  const primary = cleanName || cleanNameBn;
  if (primary.length > MAX_CATEGORY_NAME_LENGTH || cleanNameBn.length > MAX_CATEGORY_NAME_LENGTH) {
    return { ok: false, error: `Category name must be ${MAX_CATEGORY_NAME_LENGTH} characters or fewer.` };
  }
  if ((params.description || '').trim().length > MAX_CATEGORY_DESCRIPTION_LENGTH) {
    return { ok: false, error: `Description must be ${MAX_CATEGORY_DESCRIPTION_LENGTH} characters or fewer.` };
  }
  if ((params.descriptionBn || '').trim().length > MAX_CATEGORY_DESCRIPTION_LENGTH) {
    return { ok: false, error: `Bengali description must be ${MAX_CATEGORY_DESCRIPTION_LENGTH} characters or fewer.` };
  }
  if (!isSafeCategoryThumbnailUrl(params.thumbnail)) {
    return { ok: false, error: 'Thumbnail URL must be a valid http:// or https:// link.' };
  }
  if (params.sortOrder !== undefined && (!Number.isFinite(params.sortOrder) || params.sortOrder < 0 || params.sortOrder > 99999)) {
    return { ok: false, error: 'Sort order must be a number between 0 and 99999.' };
  }

  const slug = slugifyCategory(params.slug || primary, 'cat');
  const slugCollision = params.existingCategories.find(
    (cat) => cat.id !== params.editingCategoryId && normKey(cat.slug) === normKey(slug)
  );
  if (slugCollision) {
    return { ok: false, error: `A category with slug "${slug}" already exists.` };
  }

  const nameCollision = params.existingCategories.find(
    (cat) =>
      cat.id !== params.editingCategoryId &&
      normKey(cat.name || cat.nameEn) === normKey(primary)
  );
  if (nameCollision) {
    return { ok: false, error: `A category named "${primary}" already exists.` };
  }

  return { ok: true, slug };
}

export function validateDivisionInput(params: {
  name: string;
  nameBn?: string;
  slug?: string;
  sortOrder?: number;
  existingDivisions: ReadonlyArray<CourseDivision>;
  editingDivisionId?: string | null;
}): { ok: true; slug: string; error?: undefined } | { ok: false; error: string; slug?: undefined } {
  const cleanName = String(params.name || '').trim();
  const cleanNameBn = String(params.nameBn || '').trim();
  if (!cleanName && !cleanNameBn) {
    return { ok: false, error: 'Division name is required.' };
  }
  const primary = cleanName || cleanNameBn;
  if (primary.length > MAX_DIVISION_NAME_LENGTH || cleanNameBn.length > MAX_DIVISION_NAME_LENGTH) {
    return { ok: false, error: `Division name must be ${MAX_DIVISION_NAME_LENGTH} characters or fewer.` };
  }
  if (!params.editingDivisionId && params.existingDivisions.length >= MAX_DIVISIONS_PER_CATEGORY) {
    return { ok: false, error: `A category can have at most ${MAX_DIVISIONS_PER_CATEGORY} divisions.` };
  }
  if (params.sortOrder !== undefined && (!Number.isFinite(params.sortOrder) || params.sortOrder < 0 || params.sortOrder > 99999)) {
    return { ok: false, error: 'Sort order must be a number between 0 and 99999.' };
  }

  const slug = slugifyCategory(params.slug || primary, 'div');
  const slugCollision = params.existingDivisions.find(
    (div) => div.id !== params.editingDivisionId && normKey(div.slug) === normKey(slug)
  );
  if (slugCollision) {
    return { ok: false, error: `A division with slug "${slug}" already exists in this category.` };
  }

  const nameCollision = params.existingDivisions.find(
    (div) => div.id !== params.editingDivisionId && normKey(div.name || div.nameEn) === normKey(primary)
  );
  if (nameCollision) {
    return { ok: false, error: `A division named "${primary}" already exists in this category.` };
  }

  return { ok: true, slug };
}

export function getDeleteCategoryImpact(
  courses: ReadonlyArray<Course>,
  category: CourseCategory
): { affectedCourses: Course[]; requiresResolution: boolean } {
  const affectedCourses = getCoursesForCategory(courses, category);
  return {
    affectedCourses,
    requiresResolution: affectedCourses.length > 0,
  };
}

export function getDeleteDivisionImpact(
  courses: ReadonlyArray<Course>,
  category: CourseCategory,
  divisionId: string
): { affectedCourses: Course[]; requiresResolution: boolean } {
  const affectedCourses = getCoursesForDivision(courses, category, divisionId);
  return {
    affectedCourses,
    requiresResolution: affectedCourses.length > 0,
  };
}

export interface PlannedCoursePatch {
  courseId: string;
  patch: Partial<Course>;
}

/**
 * Validates resolution rules and computes safe per-course patches prior to deleting a category.
 * Course documents are never deleted; assigned courses are reassigned or explicitly cleared.
 */
export function buildDeleteCategoryCoursePatches(params: {
  courses: ReadonlyArray<Course>;
  categoryToDelete: CourseCategory;
  allCategories: ReadonlyArray<CourseCategory>;
  resolution?: CategoryDeleteResolution | null;
}): { ok: true; patches: PlannedCoursePatch[]; error?: undefined } | { ok: false; error: string; patches?: undefined } {
  const { affectedCourses } = getDeleteCategoryImpact(params.courses, params.categoryToDelete);
  if (affectedCourses.length === 0) {
    return { ok: true, patches: [] };
  }

  if (!params.resolution) {
    return {
      ok: false,
      error: `Cannot delete "${params.categoryToDelete.name || params.categoryToDelete.nameEn}" while ${affectedCourses.length} course(s) are assigned. Reassign or clear them first.`,
    };
  }

  const deletedIdKey = normKey(params.categoryToDelete.id);
  const deletedSlugKey = normKey(params.categoryToDelete.slug);
  const stripLegacySections = (course: Course): string[] => {
    if (!Array.isArray(course.assignedSections)) return [];
    return course.assignedSections.filter((sec) => {
      const k = normKey(sec);
      return k !== deletedIdKey && k !== deletedSlugKey;
    });
  };

  const remainingCatalog = params.allCategories.filter((c) => c.id !== params.categoryToDelete.id);

  if (params.resolution.mode === 'clear') {
    return {
      ok: true,
      patches: affectedCourses.map((course) => {
        const current = getExplicitCourseCategoryAssignments(course);
        const remaining = current.filter((entry) => entry.categoryId !== params.categoryToDelete.id);
        const payload = rebuildPayloadPreservingKnown(remaining, remainingCatalog);
        return {
          courseId: course.id,
          patch: {
            ...payload,
            assignedSections: stripLegacySections(course),
            classBatchId: null,
            classBatchName: null,
          },
        };
      }),
    };
  }

  const { targetCategoryId, targetDivisionId } = params.resolution;
  if (!targetCategoryId || targetCategoryId === params.categoryToDelete.id) {
    return { ok: false, error: 'Please choose a different target category for reassignment.' };
  }

  const rawTarget = params.allCategories.find((c) => c.id === targetCategoryId);
  if (!rawTarget) {
    return { ok: false, error: 'The selected target category does not exist.' };
  }
  const targetCategory = normalizeCategory(rawTarget, rawTarget.id);

  let targetDivision: CourseDivision | null = null;
  if (targetDivisionId) {
    if (!targetCategory.hasDivisions) {
      return { ok: false, error: 'The target category does not have divisions enabled.' };
    }
    targetDivision = targetCategory.divisions.find((d) => d.id === targetDivisionId) || null;
    if (!targetDivision) {
      return { ok: false, error: 'The selected target division does not exist in the target category.' };
    }
  }

  const replacementEntry: CourseCategoryAssignment = {
    categoryId: targetCategory.id,
    categoryName: targetCategory.name,
    categoryLabelEn: targetCategory.nameEn || targetCategory.name,
    categoryLabelBn: targetCategory.nameBn || targetCategory.name,
    categorySlug: targetCategory.slug || targetCategory.id,
    divisionId: targetDivision ? targetDivision.id : null,
    divisionName: targetDivision ? targetDivision.name : null,
  };

  return {
    ok: true,
    patches: affectedCourses.map((course) => {
      const current = getExplicitCourseCategoryAssignments(course);
      const nextEntries =
        current.length > 0
          ? current.map((entry) =>
              entry.categoryId === params.categoryToDelete.id ? replacementEntry : entry
            )
          : [replacementEntry];
      const payload = rebuildPayloadPreservingKnown(nextEntries, remainingCatalog);
      return {
        courseId: course.id,
        patch: {
          ...payload,
          assignedSections: stripLegacySections(course),
          classBatchId: null,
          classBatchName: null,
        },
      };
    }),
  };
}

/**
 * Validates resolution rules and computes safe per-course patches prior to deleting a division.
 * Parent category linkage and unrelated category assignments are preserved; course documents are never deleted.
 */
export function buildDeleteDivisionCoursePatches(params: {
  courses: ReadonlyArray<Course>;
  category: CourseCategory;
  divisionIdToDelete: string;
  allCategories?: ReadonlyArray<CourseCategory>;
  resolution?: DivisionDeleteResolution | null;
}): { ok: true; patches: PlannedCoursePatch[]; error?: undefined } | { ok: false; error: string; patches?: undefined } {
  const normalizedCategory = normalizeCategory(params.category, params.category.id);
  const targetToDelete = normalizedCategory.divisions.find((d) => d.id === params.divisionIdToDelete);
  const { affectedCourses } = getDeleteDivisionImpact(params.courses, normalizedCategory, params.divisionIdToDelete);

  if (affectedCourses.length === 0) {
    return { ok: true, patches: [] };
  }

  if (!params.resolution) {
    const label = targetToDelete?.name || params.divisionIdToDelete;
    return {
      ok: false,
      error: `Cannot delete division "${label}" while ${affectedCourses.length} course(s) are assigned. Reassign or clear their division first.`,
    };
  }

  const knownCategories: CourseCategory[] = [
    ...(params.allCategories || []).filter((c) => c.id !== normalizedCategory.id),
    normalizedCategory,
  ];

  const isTargetDivisionEntry = (entry: CourseCategoryAssignment): boolean => {
    if (entry.categoryId !== normalizedCategory.id) return false;
    const entryDivId = String(entry.divisionId || '').trim();
    if (entryDivId) return entryDivId === params.divisionIdToDelete;
    return Boolean(targetToDelete && entry.divisionName && matchesDivisionName(targetToDelete, entry.divisionName));
  };

  if (params.resolution.mode === 'clear') {
    return {
      ok: true,
      patches: affectedCourses.map((course) => {
        const current = getExplicitCourseCategoryAssignments(course);
        const nextEntries =
          current.length > 0
            ? current.map((entry) =>
                isTargetDivisionEntry(entry)
                  ? { ...entry, divisionId: null, divisionName: null }
                  : entry
              )
            : [{ categoryId: normalizedCategory.id, divisionId: null, divisionName: null }];
        const payload = rebuildPayloadPreservingKnown(nextEntries, knownCategories);
        return {
          courseId: course.id,
          patch: {
            ...payload,
          },
        };
      }),
    };
  }

  const { targetDivisionId } = params.resolution;
  if (!targetDivisionId || targetDivisionId === params.divisionIdToDelete) {
    return { ok: false, error: 'Please choose a different target division for reassignment.' };
  }

  const targetDivision = normalizedCategory.divisions.find((d) => d.id === targetDivisionId);
  if (!targetDivision) {
    return { ok: false, error: 'The selected target division does not exist in this category.' };
  }

  return {
    ok: true,
    patches: affectedCourses.map((course) => {
      const current = getExplicitCourseCategoryAssignments(course);
      const nextEntries =
        current.length > 0
          ? current.map((entry) =>
              isTargetDivisionEntry(entry)
                ? { ...entry, divisionId: targetDivision.id, divisionName: targetDivision.name }
                : entry
            )
          : [{ categoryId: normalizedCategory.id, divisionId: targetDivision.id, divisionName: targetDivision.name }];
      const payload = rebuildPayloadPreservingKnown(nextEntries, knownCategories);
      return {
        courseId: course.id,
        patch: {
          ...payload,
        },
      };
    }),
  };
}

/**
 * Computes denormalized label sync patches for courses linked to a category after a rename
 * (or division rename) while leaving stable IDs and all other course fields intact.
 */
export function buildCategoryRenameSyncPatches(
  courses: ReadonlyArray<Course>,
  updatedCategory: CourseCategory
): PlannedCoursePatch[] {
  const normalized = normalizeCategory(updatedCategory, updatedCategory.id);
  const patches: PlannedCoursePatch[] = [];

  for (const course of courses) {
    const isPrimary = String(course.categoryId || '').trim() === normalized.id;
    const rawAssignments = Array.isArray(course.categoryAssignments) ? course.categoryAssignments : null;
    const hasAssignmentMatch = Boolean(
      rawAssignments && rawAssignments.some((entry) => entry && entry.categoryId === normalized.id)
    );
    if (!isPrimary && !hasAssignmentMatch) continue;

    const patch: Partial<Course> = {};
    let changed = false;

    if (isPrimary) {
      if (course.categoryName !== normalized.name) {
        patch.categoryName = normalized.name;
        changed = true;
      }
      if (course.category !== normalized.slug) {
        patch.category = normalized.slug;
        changed = true;
      }
      if (course.categoryLabelEn !== normalized.nameEn) {
        patch.categoryLabelEn = normalized.nameEn;
        changed = true;
      }
      if (course.categoryLabelBn !== normalized.nameBn) {
        patch.categoryLabelBn = normalized.nameBn;
        changed = true;
      }

      const courseDivId = String(course.divisionId || '').trim();
      if (courseDivId) {
        const matchedDiv = normalized.divisions.find((d) => d.id === courseDivId);
        if (matchedDiv && course.divisionName !== matchedDiv.name) {
          patch.divisionName = matchedDiv.name;
          changed = true;
        }
      }
    }

    if (rawAssignments && hasAssignmentMatch) {
      let assignmentsChanged = false;
      const nextAssignments = rawAssignments.map((entry) => {
        if (!entry || entry.categoryId !== normalized.id) return entry;
        const entryDivId = String(entry.divisionId || '').trim();
        const matchedDiv = entryDivId
          ? normalized.divisions.find((d) => d.id === entryDivId) || null
          : null;
        const nextDivName = matchedDiv ? matchedDiv.name : (entry.divisionName ?? null);
        if (
          entry.categoryName !== normalized.name ||
          entry.categoryLabelEn !== normalized.nameEn ||
          entry.categoryLabelBn !== normalized.nameBn ||
          entry.categorySlug !== normalized.slug ||
          entry.divisionName !== nextDivName
        ) {
          assignmentsChanged = true;
          return {
            ...entry,
            categoryName: normalized.name,
            categoryLabelEn: normalized.nameEn,
            categoryLabelBn: normalized.nameBn,
            categorySlug: normalized.slug,
            divisionName: nextDivName,
          };
        }
        return entry;
      });
      if (assignmentsChanged) {
        patch.categoryAssignments = nextAssignments;
        changed = true;
      }
    }

    if (changed) {
      patches.push({ courseId: course.id, patch });
    }
  }

  return patches;
}

/**
 * Derives a compact 1-2 character decorative watermark from a dynamic category name
 * (e.g., "Class 6" -> "6", "SSC 2027" -> "27", "Admission" -> "AD").
 */
export function getCategoryWatermark(category: CourseCategory): string {
  const label = (category.nameEn || category.name || category.nameBn || category.slug || '').trim();
  const digitMatches = label.match(/\d+/g);
  if (digitMatches && digitMatches.length > 0) {
    const lastDigits = digitMatches[digitMatches.length - 1];
    if (lastDigits.length >= 4) {
      return lastDigits.slice(-2);
    }
    return lastDigits.slice(0, 3);
  }
  const words = label.split(/[\s_-]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return label.slice(0, 2).toUpperCase() || 'NX';
}

export function hashCategoryKey(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/**
 * Returns the canonical homepage section categories (Class 6..HSC 28) that are not
 * yet present in `existingCategories`, matching by id, slug, or normalized EN/BN name.
 * Preserves `hasDivisions: false` and `divisions: []` (no auto-created default divisions).
 */
export function buildMissingHomepageCategories(
  existingCategories: ReadonlyArray<CourseCategory>,
  nowIso: string = new Date().toISOString()
): NormalizedCourseCategory[] {
  const existingKeys = new Set<string>();
  for (const cat of existingCategories) {
    for (const candidate of [cat.id, cat.slug, cat.name, cat.nameEn, cat.nameBn]) {
      const k = normKey(candidate);
      if (k) existingKeys.add(k);
    }
  }

  const hexByColorKey = new Map(CATEGORY_ACCENT_PRESETS.map((p) => [p.key, p.hex]));
  const missing: NormalizedCourseCategory[] = [];

  AVAILABLE_COURSE_SECTIONS.forEach((sec, idx) => {
    const candidates = [sec.id, sec.labelEn, sec.labelBn].map((v) => normKey(v));
    if (candidates.some((k) => k && existingKeys.has(k))) {
      return;
    }

    const colorHex = hexByColorKey.get(sec.color) || '#3b82f6';
    const order = idx + 1;
    missing.push(
      normalizeCategory(
        {
          id: sec.id,
          slug: sec.id,
          name: sec.labelEn,
          nameEn: sec.labelEn,
          nameBn: sec.labelBn,
          thumbnail: '',
          image: '',
          hasDivisions: false,
          divisions: [],
          isActive: true,
          sortOrder: order,
          displayOrder: order,
          description: '',
          descriptionBn: '',
          icon: 'GraduationCap',
          color: colorHex,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        sec.id
      )
    );
  });

  return missing;
}

/**
 * Identifies legacy combined "Class 9-10" / "নবম-দশম" / "৯ম-১০ম" labels without
 * matching standalone "Class 9" (`class_9`) or "Class 10" (`class_10`) categories.
 */
export function isLegacyClass910Label(value?: string | null): boolean {
  const raw = String(value || '').normalize('NFC').trim().toLowerCase();
  if (!raw) return false;

  // Bengali combined Class 9-10 ("নবম-দশম", "নবম ও দশম", "৯ম-১০ম", "৯-১০")
  const hasNineBn = /নবম|৯ম|(?<![০-৯])৯(?![০-৯])/.test(raw);
  const hasTenBn = /দশম|১০ম|(?<![০-৯])১০(?![০-৯])/.test(raw);
  if (hasNineBn && hasTenBn) return true;

  // Romanized / English word forms ("nobom doshom", "nobom_doshom", "nabam-dasham", "nine-ten", "nine_ten")
  if (/(?<![a-z])n[oa]b[oa]m[\s\-–—_/&,o]*d[oa]sh[oa]m(?![a-z])/.test(raw)) return true;
  if (/(?<![a-z])nine[\s\-–—_/&,]*(?:and[\s_\-]+|to[\s_\-]+)?ten(?![a-z])/.test(raw)) return true;

  // Roman numerals ("ix-x", "class ix-x")
  if (/(?<![a-z])ix\s*[-–—_/&,]\s*x(?![a-z])/.test(raw)) return true;

  // Numeric combined forms ("class_9_10", "class 9-10", "9-10", "class910", "9 & 10", "9 to 10")
  if (/(?<![a-z0-9])class[_\-\s]*9[_\-\s]*10(?![a-z0-9])/.test(raw)) return true;
  if (/(?<![0-9])9\s*[-–—_/&,]\s*10(?![0-9])/.test(raw)) return true;
  if (/(?<![0-9])9[\s_\-]+(?:and|to)[\s_\-]+10(?![0-9])/.test(raw)) return true;

  return false;
}

export interface LegacyClass910RemovalPlan {
  legacyCategories: NormalizedCourseCategory[];
  affectedCourses: Course[];
  coursePatches: PlannedCoursePatch[];
}

/**
 * Computes an atomic, non-destructive cleanup plan to remove legacy "নবম-দশম" / "Class 9-10"
 * categories and clear those stale category references from existing courses.
 * Preserves unrelated `assignedSections` (such as `ssc_27` or `class_9`) and never deletes courses.
 */
export function buildRemoveLegacyClass910Plan(
  courses: ReadonlyArray<Course>,
  categories: ReadonlyArray<CourseCategory>
): LegacyClass910RemovalPlan {
  const legacyCategories = categories
    .map((cat) => normalizeCategory(cat, cat.id))
    .filter(
      (cat) =>
        isLegacyClass910Label(cat.id) ||
        isLegacyClass910Label(cat.slug) ||
        isLegacyClass910Label(cat.name) ||
        isLegacyClass910Label(cat.nameEn) ||
        isLegacyClass910Label(cat.nameBn)
    );

  const legacyCatKeys = new Set<string>();
  for (const cat of legacyCategories) {
    legacyCatKeys.add(normKey(cat.id));
    legacyCatKeys.add(normKey(cat.slug));
  }

  const matchesLegacy = (val?: string | null): boolean => {
    const k = normKey(val);
    if (!k) return false;
    return legacyCatKeys.has(k) || isLegacyClass910Label(val);
  };

  const affectedCourses: Course[] = [];
  const coursePatches: PlannedCoursePatch[] = [];
  const emptyPayload = buildCourseCategoryPayload(null, null);

  const remainingCatalog = categories.filter(
    (cat) => !legacyCategories.some((leg) => leg.id === cat.id)
  );

  for (const course of courses) {
    if (!course?.id) continue;
    const primaryMatches =
      matchesLegacy(course.categoryId) ||
      matchesLegacy(course.categoryName) ||
      matchesLegacy(course.category) ||
      matchesLegacy(course.categoryLabelEn) ||
      matchesLegacy(course.categoryLabelBn);

    const explicitAssignments = getExplicitCourseCategoryAssignments(course);
    const cleanedAssignments = explicitAssignments.filter(
      (entry) =>
        !matchesLegacy(entry.categoryId) &&
        !matchesLegacy(entry.categoryName) &&
        !matchesLegacy(entry.categorySlug) &&
        !matchesLegacy(entry.categoryLabelEn) &&
        !matchesLegacy(entry.categoryLabelBn)
    );
    const assignmentsChanged = cleanedAssignments.length !== explicitAssignments.length;

    const batchMatches =
      matchesLegacy(course.classBatchId) || matchesLegacy(course.classBatchName);

    const rawSections = Array.isArray(course.assignedSections) ? course.assignedSections : [];
    const cleanedSections = rawSections.filter((sec) => !matchesLegacy(sec));
    const sectionsChanged = cleanedSections.length !== rawSections.length;

    if (!primaryMatches && !assignmentsChanged && !batchMatches && !sectionsChanged) continue;

    const patch: Partial<Course> = {};
    if (primaryMatches || assignmentsChanged) {
      if (cleanedAssignments.length > 0) {
        Object.assign(patch, rebuildPayloadPreservingKnown(cleanedAssignments, remainingCatalog));
      } else {
        Object.assign(patch, emptyPayload);
      }
    }
    if (batchMatches) {
      patch.classBatchId = null;
      patch.classBatchName = null;
    }
    if (sectionsChanged) {
      patch.assignedSections = cleanedSections;
    }

    affectedCourses.push(course);
    coursePatches.push({ courseId: course.id, patch });
  }

  return { legacyCategories, affectedCourses, coursePatches };
}

export interface Ssc27ScienceTargetMatch {
  category: NormalizedCourseCategory | null;
  division: CourseDivision | null;
}

/**
 * Locates the existing SSC 27 / SSC 2027 category and its Science division
 * without creating anything automatically or touching unrelated categories (such as HSC 27).
 */
export function findSsc27ScienceTarget(
  categories: ReadonlyArray<CourseCategory>
): Ssc27ScienceTargetMatch {
  const isSsc27Label = (value?: string | null): boolean => {
    const raw = String(value || '')
      .normalize('NFC')
      .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
      .trim()
      .toLowerCase();
    if (!raw) return false;
    if (/(?<![a-z])hsc(?![a-z])|এইচএসসি/.test(raw)) return false;
    const hasSsc = /(?<![a-z])ssc(?![a-z])|এসএসসি/.test(raw);
    const has27 = /(?<![0-9])(2027|27)(?![0-9])/.test(raw);
    return hasSsc && has27;
  };

  const isScienceLabel = (value?: string | null): boolean => {
    const raw = String(value || '').normalize('NFC').trim().toLowerCase();
    if (!raw) return false;
    return /(?<![a-z])sci(?:ence)?(?![a-z])|বিজ্ঞান/.test(raw);
  };

  const normalized = categories.map((c) => normalizeCategory(c, c.id));
  const exactId = normalized.find((c) => {
    const k = normKey(c.id);
    const s = normKey(c.slug);
    return k === 'ssc_27' || k === 'ssc-27' || k === 'ssc_2027' || s === 'ssc_27' || s === 'ssc_2027';
  });
  const byLabel =
    exactId ||
    normalized.find(
      (c) =>
        isSsc27Label(c.id) ||
        isSsc27Label(c.slug) ||
        isSsc27Label(c.name) ||
        isSsc27Label(c.nameEn) ||
        isSsc27Label(c.nameBn)
    ) ||
    null;

  if (!byLabel) {
    return { category: null, division: null };
  }

  const matchedDiv =
    byLabel.divisions.find(
      (d) =>
        normKey(d.slug) === 'science' ||
        isScienceLabel(d.name) ||
        isScienceLabel(d.nameEn) ||
        isScienceLabel(d.nameBn) ||
        isScienceLabel(d.slug)
    ) || null;

  return { category: byLabel, division: matchedDiv };
}

