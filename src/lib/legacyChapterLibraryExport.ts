import type { Chapter, ClassItem, Course, CourseCategory, Subject } from '../types';
import {
  normalizeChapterMatchKey,
  normalizeChapterSerial,
  sortChaptersByOrder,
} from './chapterOrderUtils';

export const LEGACY_EXPORT_VERSION = '1.0.0';
export const DEFAULT_MAX_PART_BYTES = 250 * 1024;
export const LEGACY_LIBRARY_ONLY_NOTE =
  'Legacy chapterLibrary* collections store category, subject, and chapter names/numbers only (0 lectures or media URLs). All actual lectures, video URLs, multi-sources, PDFs, slides, and study materials live inside courses[].subjects[].chapters[].lectures[].';

export interface LegacyRawDoc extends Record<string, unknown> {
  id: string;
}

export interface LegacyExportRawInput {
  projectId: string;
  databaseId: string;
  storageBucket?: string;
  exportDate?: string;
  exportedBy?: string;
  libraryCategories: ReadonlyArray<LegacyRawDoc>;
  librarySubjects: ReadonlyArray<LegacyRawDoc>;
  libraryChapters: ReadonlyArray<LegacyRawDoc>;
  appCategories?: ReadonlyArray<CourseCategory>;
  courses?: ReadonlyArray<Course>;
  legacyTopLevelClasses?: ReadonlyArray<LegacyRawDoc>;
  includeCourseContent?: boolean;
  includeLegacyClasses?: boolean;
  maxPartBytes?: number;
  sourceNotes?: string[];
  truncatedCollections?: string[];
  totalDocsRead?: number;
}

export interface SuggestedCategoryMapping {
  legacyCategoryId: string;
  legacyCategoryName: string;
  suggestedCategoryId: string | null;
  suggestedCategoryName: string | null;
  suggestedDivisionId: string | null;
  suggestedDivisionName: string | null;
  matchType: 'exact_id' | 'exact_name' | 'level_division' | 'unmapped';
}

export interface LegacyExportSummary {
  totalLibraryCategories: number;
  totalLibrarySubjects: number;
  totalLibraryChapters: number;
  totalOrphanSubjects: number;
  totalOrphanChapters: number;
  totalAppCategories: number;
  totalAppDivisions: number;
  totalCourses: number;
  totalCourseSubjects: number;
  totalCourseChapters: number;
  linkedCourseChaptersCount: number;
  totalLibraryLectures: number;
  totalCourseLectures: number;
  totalLectures: number;
  totalLegacyTopLevelClasses: number;
  totalVideoUrls: number;
  totalPdfUrls: number;
  totalSlideUrls: number;
  totalStudyMaterials: number;
  includeCourseContent: boolean;
  includeLegacyClasses: boolean;
  truncatedCollections: string[];
  totalDocsRead?: number;
}

export interface LegacyExportCourseChapter extends Record<string, unknown> {
  id: string;
  subjectId: string;
  title: string;
  titleBn?: string;
  order: number;
  chapterNumber?: number;
  libraryChapterId?: string;
  isDemo?: boolean;
  lectures: Array<Record<string, unknown>>;
}

export interface LegacyExportCourseSubject extends Record<string, unknown> {
  id: string;
  courseId: string;
  title: string;
  titleBn?: string;
  order: number;
  sortOrder?: number;
  chapters: LegacyExportCourseChapter[];
  unassignedFlatClasses?: Array<Record<string, unknown>>;
}

export interface LegacyExportCourseRecord extends Record<string, unknown> {
  id: string;
  title: string;
  titleBn: string;
  status: string;
  category: string;
  categoryId?: string | null;
  categoryName?: string | null;
  divisionId?: string | null;
  divisionName?: string | null;
  classBatchId?: string | null;
  classBatchName?: string | null;
  assignedSections?: string[];
  routine?: Record<string, unknown> | null;
  resources?: Array<Record<string, unknown>>;
  subjects: LegacyExportCourseSubject[];
}

export interface LegacyExportLibraryCategoryTree {
  category: LegacyRawDoc;
  subjects: Array<{
    subject: LegacyRawDoc;
    chapters: LegacyRawDoc[];
  }>;
}

export interface LegacyExportValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

export interface LegacyExportValidationReport {
  isValid: boolean;
  errors: LegacyExportValidationIssue[];
  warnings: LegacyExportValidationIssue[];
  checkedFiles: number;
}

export interface LegacyExportFile {
  filename: string;
  kind: 'manifest' | 'single' | 'library_part' | 'course_part' | 'legacy_classes_part';
  partNumber?: number;
  totalParts?: number;
  label: string;
  byteSize: number;
  checksumFnv1a: string;
  recordCounts: Record<string, number>;
  json: string;
  isValidJson: boolean;
}

export interface LegacyExportBundle {
  bundleId: string;
  exportVersion: string;
  exportDate: string;
  projectId: string;
  databaseId: string;
  isSplit: boolean;
  summary: LegacyExportSummary;
  suggestedCategoryMappings: SuggestedCategoryMapping[];
  files: LegacyExportFile[];
  validation: LegacyExportValidationReport;
}

function fnv1aHex(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length * 2;
}

/**
 * Losslessly converts arbitrary Firestore records (including Timestamp, Date,
 * nested arrays, and unknown custom fields) into plain JSON-serializable values.
 */
export function sanitizeForJsonExport(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return undefined;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') return Number.isFinite(value) ? value : null;
  if (t === 'bigint') return value.toString();
  if (t === 'function' || t === 'symbol') return undefined;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    if (seen.has(obj)) return '[Circular]';

    // Firestore Timestamp instance
    if (typeof obj.toDate === 'function') {
      try {
        const d = (obj.toDate as () => Date)();
        return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
      } catch {
        return null;
      }
    }

    // Plain serialized Firestore Timestamp shape { seconds, nanoseconds }
    if (
      typeof obj.seconds === 'number' &&
      typeof obj.nanoseconds === 'number' &&
      Object.keys(obj).every((k) => k === 'seconds' || k === 'nanoseconds' || k === 'type')
    ) {
      const ms = obj.seconds * 1000 + Math.floor(obj.nanoseconds / 1_000_000);
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? obj.seconds : d.toISOString();
    }

    seen.add(obj);

    if (Array.isArray(obj)) {
      const out = obj
        .map((item) => sanitizeForJsonExport(item, seen))
        .filter((item) => item !== undefined);
      seen.delete(obj);
      return out;
    }

    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      const v = obj[key];
      if (v === null) {
        out[key] = null;
        continue;
      }
      const cleaned = sanitizeForJsonExport(v, seen);
      if (cleaned !== undefined) {
        out[key] = cleaned;
      }
    }
    seen.delete(obj);
    return out;
  }

  return undefined;
}

function asNonEmptyString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isProbablyValidUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function detectLevelToken(text: string): string | null {
  const norm = normalizeChapterMatchKey(text);
  if (!norm) return null;
  if (/\bhsc\b|এইচএসসি|একাদশ|দ্বাদশ|class\s*(11|12)/.test(norm)) return 'hsc';
  if (/\bssc\b|এসএসসি|নবম|দশম|class\s*(9|10)/.test(norm)) return 'ssc';
  if (/class\s*8|৮ম|অষ্টম|jsc/.test(norm)) return 'class_8';
  if (/class\s*7|৭ম|সপ্তম/.test(norm)) return 'class_7';
  if (/class\s*6|৬ষ্ঠ|ষষ্ঠ/.test(norm)) return 'class_6';
  if (/admission|ভর্তি|varsity|ভার্সিটি|medical|engineering/.test(norm)) return 'admission';
  return null;
}

function detectDivisionToken(text: string): string | null {
  const norm = normalizeChapterMatchKey(text);
  if (!norm) return null;
  if (/\bsci(?:ence)?\b|বিজ্ঞান/.test(norm)) return 'science';
  if (/commerce|business|ব্যবসা|বাণিজ্য|কমার্স/.test(norm)) return 'commerce';
  if (/humanit(?:y|ies)|\barts\b|মানবিক/.test(norm)) return 'humanities';
  return null;
}

function buildSuggestedCategoryMappings(
  libraryCategories: ReadonlyArray<LegacyRawDoc>,
  appCategories: ReadonlyArray<CourseCategory>
): SuggestedCategoryMapping[] {
  return libraryCategories.map((libCat) => {
    const legacyId = String(libCat.id || '');
    const legacyName = asNonEmptyString(libCat.name) || legacyId;
    const legacyKey = normalizeChapterMatchKey(legacyName);

    const exactById = appCategories.find((c) => c.id === legacyId);
    if (exactById) {
      return {
        legacyCategoryId: legacyId,
        legacyCategoryName: legacyName,
        suggestedCategoryId: exactById.id,
        suggestedCategoryName: exactById.name || exactById.nameEn || exactById.nameBn || exactById.id,
        suggestedDivisionId: null,
        suggestedDivisionName: null,
        matchType: 'exact_id',
      };
    }

    const exactByName = appCategories.find((c) =>
      [c.name, c.nameEn, c.nameBn, c.slug].some((v) => normalizeChapterMatchKey(v) === legacyKey)
    );
    if (exactByName) {
      return {
        legacyCategoryId: legacyId,
        legacyCategoryName: legacyName,
        suggestedCategoryId: exactByName.id,
        suggestedCategoryName:
          exactByName.name || exactByName.nameEn || exactByName.nameBn || exactByName.id,
        suggestedDivisionId: null,
        suggestedDivisionName: null,
        matchType: 'exact_name',
      };
    }

    const level = detectLevelToken(legacyName);
    const divToken = detectDivisionToken(legacyName);
    if (level) {
      const levelMatches = appCategories.filter(
        (c) => detectLevelToken([c.name, c.nameEn, c.nameBn, c.slug, c.id].join(' ')) === level
      );
      if (levelMatches.length === 1) {
        const target = levelMatches[0];
        const matchedDiv =
          divToken && Array.isArray(target.divisions)
            ? target.divisions.find(
                (d) => detectDivisionToken([d.name, d.nameEn, d.nameBn, d.slug].join(' ')) === divToken
              ) || null
            : null;
        return {
          legacyCategoryId: legacyId,
          legacyCategoryName: legacyName,
          suggestedCategoryId: target.id,
          suggestedCategoryName: target.name || target.nameEn || target.nameBn || target.id,
          suggestedDivisionId: matchedDiv ? matchedDiv.id : null,
          suggestedDivisionName: matchedDiv
            ? matchedDiv.name || matchedDiv.nameEn || matchedDiv.nameBn || matchedDiv.id
            : null,
          matchType: 'level_division',
        };
      }
    }

    return {
      legacyCategoryId: legacyId,
      legacyCategoryName: legacyName,
      suggestedCategoryId: null,
      suggestedCategoryName: null,
      suggestedDivisionId: null,
      suggestedDivisionName: null,
      matchType: 'unmapped',
    };
  });
}

function collectLectureMediaCounts(
  lecture: ClassItem,
  counters: {
    videos: number;
    pdfs: number;
    slides: number;
    materials: number;
    invalidUrlWarnings: number;
  }
) {
  const seenVideos = new Set<string>();
  const addVideo = (raw?: string | null) => {
    const u = asNonEmptyString(raw);
    if (!u || seenVideos.has(u)) return;
    seenVideos.add(u);
    counters.videos += 1;
    if (!isProbablyValidUrl(u)) counters.invalidUrlWarnings += 1;
  };

  addVideo(lecture.videoUrl);
  addVideo(lecture.liveStreamUrl);
  if (Array.isArray(lecture.sources)) {
    for (const src of lecture.sources) {
      addVideo(src?.url);
    }
  }

  if (Array.isArray(lecture.pdfFiles)) {
    for (const pdf of lecture.pdfFiles) {
      const u = asNonEmptyString(pdf?.url);
      if (u) {
        counters.pdfs += 1;
        if (!isProbablyValidUrl(u)) counters.invalidUrlWarnings += 1;
      }
    }
  }

  const seenSlides = new Set<string>();
  const addSlide = (raw?: string | null) => {
    const u = asNonEmptyString(raw);
    if (!u || seenSlides.has(u)) return;
    seenSlides.add(u);
    counters.slides += 1;
    if (!isProbablyValidUrl(u)) counters.invalidUrlWarnings += 1;
  };
  if (lecture.slide) {
    addSlide(lecture.slide.url || lecture.slide.slideUrl);
  }
  if (Array.isArray(lecture.slides)) {
    for (const s of lecture.slides) {
      addSlide(s?.url || s?.slideUrl);
    }
  }

  if (Array.isArray(lecture.resources)) {
    for (const r of lecture.resources) {
      const u = asNonEmptyString(r?.url);
      if (u) {
        counters.materials += 1;
        if (!isProbablyValidUrl(u)) counters.invalidUrlWarnings += 1;
      }
    }
  }
}

function serializeCourseForExport(
  course: Course,
  counters: {
    courseSubjects: number;
    courseChapters: number;
    linkedCourseChapters: number;
    courseLectures: number;
    videos: number;
    pdfs: number;
    slides: number;
    materials: number;
    invalidUrlWarnings: number;
  }
): LegacyExportCourseRecord {
  const sortedSubjects = [...(Array.isArray(course.subjects) ? course.subjects : [])].sort(
    (a, b) => {
      const oA = typeof a.sortOrder === 'number' ? a.sortOrder : a.order ?? 9999;
      const oB = typeof b.sortOrder === 'number' ? b.sortOrder : b.order ?? 9999;
      return oA - oB;
    }
  );

  const exportSubjects: LegacyExportCourseSubject[] = sortedSubjects.map((sub: Subject) => {
    counters.courseSubjects += 1;
    const rawChapters = Array.isArray(sub.chapters) ? sortChaptersByOrder(sub.chapters) : [];
    const seenLectureIds = new Set<string>();

    const exportChapters: LegacyExportCourseChapter[] = rawChapters.map((ch: Chapter) => {
      counters.courseChapters += 1;
      if (asNonEmptyString(ch.libraryChapterId)) {
        counters.linkedCourseChapters += 1;
      }
      const rawLectures = Array.isArray(ch.lectures)
        ? ch.lectures
        : Array.isArray(ch.classes)
        ? ch.classes
        : [];
      const uniqueLectures: Array<Record<string, unknown>> = [];
      for (const lec of rawLectures) {
        if (!lec) continue;
        if (lec.id) {
          if (seenLectureIds.has(lec.id)) continue;
          seenLectureIds.add(lec.id);
        }
        counters.courseLectures += 1;
        collectLectureMediaCounts(lec, counters);
        uniqueLectures.push(sanitizeForJsonExport(lec) as Record<string, unknown>);
      }

      const cleanedChapter = (sanitizeForJsonExport({
        ...ch,
        lectures: undefined,
        classes: undefined,
      }) || {}) as Record<string, unknown>;

      return {
        ...cleanedChapter,
        id: String(ch.id || ''),
        subjectId: String(ch.subjectId || sub.id || ''),
        title: String(ch.title || ''),
        titleBn: ch.titleBn,
        order: Number.isFinite(ch.order) ? ch.order : 0,
        chapterNumber: normalizeChapterSerial(ch.chapterNumber) ?? undefined,
        libraryChapterId: asNonEmptyString(ch.libraryChapterId) || undefined,
        isDemo: ch.isDemo,
        lectures: uniqueLectures,
      };
    });

    // Rescue any legacy flat `subject.classes` entries not already inside a chapter
    const unassignedFlatClasses: Array<Record<string, unknown>> = [];
    if (Array.isArray(sub.classes)) {
      for (const flat of sub.classes) {
        if (!flat) continue;
        if (flat.id && seenLectureIds.has(flat.id)) continue;
        if (flat.id) seenLectureIds.add(flat.id);
        counters.courseLectures += 1;
        collectLectureMediaCounts(flat, counters);
        unassignedFlatClasses.push(sanitizeForJsonExport(flat) as Record<string, unknown>);
      }
    }

    const cleanedSub = (sanitizeForJsonExport({
      ...sub,
      chapters: undefined,
      classes: undefined,
    }) || {}) as Record<string, unknown>;

    const result: LegacyExportCourseSubject = {
      ...cleanedSub,
      id: String(sub.id || ''),
      courseId: String(sub.courseId || course.id || ''),
      title: String(sub.title || ''),
      titleBn: sub.titleBn,
      order: Number.isFinite(sub.order) ? sub.order : 0,
      sortOrder: sub.sortOrder,
      chapters: exportChapters,
    };
    if (unassignedFlatClasses.length > 0) {
      result.unassignedFlatClasses = unassignedFlatClasses;
    }
    return result;
  });

  if (Array.isArray(course.resources)) {
    for (const r of course.resources) {
      const u = asNonEmptyString(r?.url);
      if (u) {
        counters.materials += 1;
        if (!isProbablyValidUrl(u)) counters.invalidUrlWarnings += 1;
      }
    }
  }

  return {
    id: String(course.id || ''),
    title: String(course.title || ''),
    titleBn: String(course.titleBn || ''),
    status: String(course.status || 'published'),
    category: String(course.category || ''),
    categoryId: course.categoryId ?? null,
    categoryName: course.categoryName ?? null,
    divisionId: course.divisionId ?? null,
    divisionName: course.divisionName ?? null,
    classBatchId: course.classBatchId ?? null,
    classBatchName: course.classBatchName ?? null,
    assignedSections: Array.isArray(course.assignedSections) ? [...course.assignedSections] : [],
    routine: course.routine ? (sanitizeForJsonExport(course.routine) as Record<string, unknown>) : null,
    resources: Array.isArray(course.resources)
      ? (sanitizeForJsonExport(course.resources) as Array<Record<string, unknown>>)
      : [],
    subjects: exportSubjects,
  };
}

function makeExportFile(
  filename: string,
  kind: LegacyExportFile['kind'],
  label: string,
  payload: unknown,
  recordCounts: Record<string, number>,
  partNumber?: number,
  totalParts?: number
): LegacyExportFile {
  const json = JSON.stringify(payload, null, 2);
  let isValidJson = false;
  try {
    JSON.parse(json);
    isValidJson = true;
  } catch {
    isValidJson = false;
  }
  return {
    filename,
    kind,
    partNumber,
    totalParts,
    label,
    byteSize: utf8ByteLength(json),
    checksumFnv1a: fnv1aHex(json),
    recordCounts,
    json,
    isValidJson,
  };
}

function packIntoChunks<T>(
  items: ReadonlyArray<T>,
  maxBytes: number,
  estimateItemBytes: (item: T) => number,
  overheadBytes = 1024
): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = overheadBytes;

  for (const item of items) {
    const size = estimateItemBytes(item) + 4;
    if (current.length > 0 && currentBytes + size > maxBytes) {
      chunks.push(current);
      current = [item];
      currentBytes = overheadBytes + size;
    } else {
      current.push(item);
      currentBytes += size;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Builds and round-trip validates the complete Phase 01 legacy Chapter Library
 * (and optional course-embedded content) JSON backup bundle.
 * Never fabricates records: if input arrays are empty, exports empty arrays with 0 counts.
 */
export function buildAndValidateLegacyLibraryExport(
  input: LegacyExportRawInput
): LegacyExportBundle {
  const exportDate = input.exportDate || new Date().toISOString();
  const dateTag = exportDate.slice(0, 10);
  const bundleId = `nexora_legacy_export_${dateTag}_${fnv1aHex(`${input.projectId}|${exportDate}`)}`;
  const includeCourseContent = input.includeCourseContent !== false;
  const includeLegacyClasses = Boolean(input.includeLegacyClasses);
  const maxPartBytes =
    typeof input.maxPartBytes === 'number' && Number.isFinite(input.maxPartBytes)
      ? Math.max(0, Math.floor(input.maxPartBytes))
      : DEFAULT_MAX_PART_BYTES;

  const errors: LegacyExportValidationIssue[] = [];
  const warnings: LegacyExportValidationIssue[] = [];

  if (Array.isArray(input.truncatedCollections) && input.truncatedCollections.length > 0) {
    errors.push({
      severity: 'error',
      code: 'TRUNCATED_COLLECTION',
      message: `Pagination cap reached for: ${input.truncatedCollections.join(', ')}. Export may be incomplete.`,
    });
  }

  // Clean & sort raw legacy library documents losslessly
  const cleanLibCategories: LegacyRawDoc[] = input.libraryCategories
    .map((doc): LegacyRawDoc => ({
      ...((sanitizeForJsonExport(doc) as Record<string, unknown>) || {}),
      id: String(doc.id || ''),
    }))
    .sort((a, b) => {
      const oA = typeof a.order === 'number' ? a.order : 9999;
      const oB = typeof b.order === 'number' ? b.order : 9999;
      if (oA !== oB) return oA - oB;
      return asNonEmptyString(a.name).localeCompare(asNonEmptyString(b.name));
    });

  const cleanLibSubjects: LegacyRawDoc[] = input.librarySubjects
    .map((doc): LegacyRawDoc => ({
      ...((sanitizeForJsonExport(doc) as Record<string, unknown>) || {}),
      id: String(doc.id || ''),
    }))
    .sort((a, b) => {
      const oA = typeof a.order === 'number' ? a.order : 9999;
      const oB = typeof b.order === 'number' ? b.order : 9999;
      if (oA !== oB) return oA - oB;
      return asNonEmptyString(a.name).localeCompare(asNonEmptyString(b.name));
    });

  const cleanLibChapters: LegacyRawDoc[] = input.libraryChapters
    .map((doc): LegacyRawDoc => ({
      ...((sanitizeForJsonExport(doc) as Record<string, unknown>) || {}),
      id: String(doc.id || ''),
    }))
    .sort((a, b) => {
      const nA = typeof a.number === 'number' ? a.number : 9999;
      const nB = typeof b.number === 'number' ? b.number : 9999;
      if (nA !== nB) return nA - nB;
      return asNonEmptyString(a.name).localeCompare(asNonEmptyString(b.name));
    });

  // Integrity checks on legacy library collections
  const checkDuplicateIds = (docs: LegacyRawDoc[], label: string) => {
    const seen = new Set<string>();
    for (const d of docs) {
      if (!d.id) {
        errors.push({ severity: 'error', code: 'MISSING_ID', message: `${label} record is missing an id.` });
        continue;
      }
      if (seen.has(d.id)) {
        errors.push({ severity: 'error', code: 'DUPLICATE_ID', message: `Duplicate ${label} id: ${d.id}` });
      }
      seen.add(d.id);
    }
    return seen;
  };

  const catIds = checkDuplicateIds(cleanLibCategories, 'chapterLibraryCategories');
  const subIds = checkDuplicateIds(cleanLibSubjects, 'chapterLibrarySubjects');
  checkDuplicateIds(cleanLibChapters, 'chapterLibraryChapters');

  const orphanSubjects: LegacyRawDoc[] = [];
  for (const sub of cleanLibSubjects) {
    if (!asNonEmptyString(sub.name)) {
      warnings.push({ severity: 'warning', code: 'EMPTY_SUBJECT_NAME', message: `Subject ${sub.id} has an empty name.` });
    }
    const cid = asNonEmptyString(sub.categoryId);
    if (!cid || !catIds.has(cid)) {
      orphanSubjects.push(sub);
    }
  }
  if (orphanSubjects.length > 0) {
    warnings.push({
      severity: 'warning',
      code: 'ORPHAN_SUBJECTS',
      message: `${orphanSubjects.length} legacy library subject(s) reference a missing categoryId (still preserved in orphanSubjects).`,
    });
  }

  const orphanChapters: LegacyRawDoc[] = [];
  for (const ch of cleanLibChapters) {
    if (!asNonEmptyString(ch.name)) {
      warnings.push({ severity: 'warning', code: 'EMPTY_CHAPTER_NAME', message: `Chapter ${ch.id} has an empty name.` });
    }
    const num = Number(ch.number);
    if (!Number.isFinite(num) || num <= 0) {
      warnings.push({ severity: 'warning', code: 'INVALID_CHAPTER_NUMBER', message: `Chapter ${ch.id} has non-positive number (${String(ch.number)}).` });
    }
    const sid = asNonEmptyString(ch.subjectId);
    if (!sid || !subIds.has(sid)) {
      orphanChapters.push(ch);
    }
  }
  if (orphanChapters.length > 0) {
    warnings.push({
      severity: 'warning',
      code: 'ORPHAN_CHAPTERS',
      message: `${orphanChapters.length} legacy library chapter(s) reference a missing subjectId (still preserved in orphanChapters).`,
    });
  }

  // Nested readable tree (mirrors flat records without dropping orphans)
  const tree: LegacyExportLibraryCategoryTree[] = cleanLibCategories.map((cat) => {
    const subs = cleanLibSubjects.filter((s) => s.categoryId === cat.id);
    return {
      category: cat,
      subjects: subs.map((sub) => ({
        subject: sub,
        chapters: cleanLibChapters.filter((ch) => ch.subjectId === sub.id),
      })),
    };
  });

  const appCategories = Array.isArray(input.appCategories) ? input.appCategories : [];
  const cleanAppCategories = appCategories.map((c) => sanitizeForJsonExport(c) as Record<string, unknown>);
  const totalAppDivisions = appCategories.reduce(
    (sum, c) => sum + (Array.isArray(c.divisions) ? c.divisions.length : 0),
    0
  );
  const suggestedCategoryMappings = buildSuggestedCategoryMappings(cleanLibCategories, appCategories);

  // Course content & relationships backup
  const mediaCounters = {
    courseSubjects: 0,
    courseChapters: 0,
    linkedCourseChapters: 0,
    courseLectures: 0,
    videos: 0,
    pdfs: 0,
    slides: 0,
    materials: 0,
    invalidUrlWarnings: 0,
  };

  const exportedCourses: LegacyExportCourseRecord[] = includeCourseContent
    ? [...(Array.isArray(input.courses) ? input.courses : [])]
        .sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')))
        .map((c) => serializeCourseForExport(c, mediaCounters))
    : [];

  if (mediaCounters.invalidUrlWarnings > 0) {
    warnings.push({
      severity: 'warning',
      code: 'NON_HTTP_URLS',
      message: `${mediaCounters.invalidUrlWarnings} media/resource URL(s) inside courses are not standard http(s) URLs (preserved verbatim in backup).`,
    });
  }

  const cleanLegacyClasses: LegacyRawDoc[] = includeLegacyClasses
    ? (input.legacyTopLevelClasses || []).map((doc) => ({
        ...((sanitizeForJsonExport(doc) as Record<string, unknown>) || {}),
        id: String(doc.id || ''),
      }))
    : [];

  const summary: LegacyExportSummary = {
    totalLibraryCategories: cleanLibCategories.length,
    totalLibrarySubjects: cleanLibSubjects.length,
    totalLibraryChapters: cleanLibChapters.length,
    totalOrphanSubjects: orphanSubjects.length,
    totalOrphanChapters: orphanChapters.length,
    totalAppCategories: cleanAppCategories.length,
    totalAppDivisions,
    totalCourses: exportedCourses.length,
    totalCourseSubjects: mediaCounters.courseSubjects,
    totalCourseChapters: mediaCounters.courseChapters,
    linkedCourseChaptersCount: mediaCounters.linkedCourseChapters,
    totalLibraryLectures: 0,
    totalCourseLectures: mediaCounters.courseLectures,
    totalLectures: mediaCounters.courseLectures + cleanLegacyClasses.length,
    totalLegacyTopLevelClasses: cleanLegacyClasses.length,
    totalVideoUrls: mediaCounters.videos,
    totalPdfUrls: mediaCounters.pdfs,
    totalSlideUrls: mediaCounters.slides,
    totalStudyMaterials: mediaCounters.materials,
    includeCourseContent,
    includeLegacyClasses,
    truncatedCollections: Array.isArray(input.truncatedCollections) ? [...input.truncatedCollections] : [],
    totalDocsRead: input.totalDocsRead,
  };

  const basePayload = {
    exportVersion: LEGACY_EXPORT_VERSION,
    exportFormat: 'nexora-legacy-chapter-library-full-backup',
    bundleId,
    exportDate,
    exportedBy: input.exportedBy || null,
    firebase: {
      projectId: input.projectId,
      firestoreDatabaseId: input.databaseId,
      storageBucket: input.storageBucket || `${input.projectId}.firebasestorage.app`,
    },
    architectureNote: LEGACY_LIBRARY_ONLY_NOTE,
    sourceNotes: Array.isArray(input.sourceNotes) ? [...input.sourceNotes] : [],
    summary,
    appCategories: cleanAppCategories,
    suggestedCategoryMappings,
    legacyChapterLibrary: {
      collections: {
        chapterLibraryCategories: cleanLibCategories,
        chapterLibrarySubjects: cleanLibSubjects,
        chapterLibraryChapters: cleanLibChapters,
      },
      tree,
      orphans: {
        subjects: orphanSubjects,
        chapters: orphanChapters,
      },
    },
    ...(includeCourseContent ? { courseContentBackup: exportedCourses } : {}),
    ...(includeLegacyClasses ? { legacyTopLevelClasses: cleanLegacyClasses } : {}),
  };

  const singleFilename = `nexora-legacy-library-backup-${dateTag}.json`;
  const singleFile = makeExportFile(
    singleFilename,
    'single',
    'Complete Backup JSON',
    basePayload,
    {
      libraryCategories: cleanLibCategories.length,
      librarySubjects: cleanLibSubjects.length,
      libraryChapters: cleanLibChapters.length,
      courses: exportedCourses.length,
      lectures: summary.totalLectures,
    }
  );

  let files: LegacyExportFile[] = [];
  let isSplit = false;

  if (maxPartBytes === 0 || singleFile.byteSize <= maxPartBytes) {
    files = [singleFile];
  } else {
    isSplit = true;
    const manifestFilename = `nexora-legacy-library-backup-${dateTag}-manifest.json`;

    interface DraftPart {
      kind: Exclude<LegacyExportFile['kind'], 'manifest' | 'single'>;
      label: string;
      recordCounts: Record<string, number>;
      buildBody: (partNumber: number, totalParts: number) => Record<string, unknown>;
    }
    const draftParts: DraftPart[] = [];

    // 1. Legacy library flat records split cleanly by collection without breaking records
    const libCategoryChunks = packIntoChunks(cleanLibCategories, maxPartBytes, (d) =>
      utf8ByteLength(JSON.stringify(d, null, 2))
    );
    const libSubjectChunks = packIntoChunks(cleanLibSubjects, maxPartBytes, (d) =>
      utf8ByteLength(JSON.stringify(d, null, 2))
    );
    const libChapterChunks = packIntoChunks(cleanLibChapters, maxPartBytes, (d) =>
      utf8ByteLength(JSON.stringify(d, null, 2))
    );

    const combinedLibEstimate = utf8ByteLength(
      JSON.stringify({
        categories: cleanLibCategories,
        subjects: cleanLibSubjects,
        chapters: cleanLibChapters,
        orphans: { subjects: orphanSubjects, chapters: orphanChapters },
      }, null, 2)
    );

    if (combinedLibEstimate + 1024 <= maxPartBytes) {
      draftParts.push({
        kind: 'library_part',
        label: 'Legacy Library (All)',
        recordCounts: {
          libraryCategories: cleanLibCategories.length,
          librarySubjects: cleanLibSubjects.length,
          libraryChapters: cleanLibChapters.length,
        },
        buildBody: (partNumber, totalParts) => ({
          exportVersion: LEGACY_EXPORT_VERSION,
          partType: 'legacy_chapter_library',
          bundleId,
          manifestFile: manifestFilename,
          partNumber,
          totalParts,
          exportDate,
          firebase: basePayload.firebase,
          architectureNote: LEGACY_LIBRARY_ONLY_NOTE,
          collections: {
            chapterLibraryCategories: cleanLibCategories,
            chapterLibrarySubjects: cleanLibSubjects,
            chapterLibraryChapters: cleanLibChapters,
          },
          tree,
          orphans: {
            subjects: orphanSubjects,
            chapters: orphanChapters,
          },
        }),
      });
    } else {
      libCategoryChunks.forEach((chunk, idx) => {
        draftParts.push({
          kind: 'library_part',
          label: `Library Categories (${idx + 1}/${libCategoryChunks.length})`,
          recordCounts: { libraryCategories: chunk.length, librarySubjects: 0, libraryChapters: 0 },
          buildBody: (partNumber, totalParts) => ({
            exportVersion: LEGACY_EXPORT_VERSION,
            partType: 'legacy_library_categories',
            bundleId,
            manifestFile: manifestFilename,
            partNumber,
            totalParts,
            exportDate,
            collections: { chapterLibraryCategories: chunk },
          }),
        });
      });
      libSubjectChunks.forEach((chunk, idx) => {
        draftParts.push({
          kind: 'library_part',
          label: `Library Subjects (${idx + 1}/${libSubjectChunks.length})`,
          recordCounts: { libraryCategories: 0, librarySubjects: chunk.length, libraryChapters: 0 },
          buildBody: (partNumber, totalParts) => ({
            exportVersion: LEGACY_EXPORT_VERSION,
            partType: 'legacy_library_subjects',
            bundleId,
            manifestFile: manifestFilename,
            partNumber,
            totalParts,
            exportDate,
            collections: { chapterLibrarySubjects: chunk },
          }),
        });
      });
      libChapterChunks.forEach((chunk, idx) => {
        draftParts.push({
          kind: 'library_part',
          label: `Library Chapters (${idx + 1}/${libChapterChunks.length})`,
          recordCounts: { libraryCategories: 0, librarySubjects: 0, libraryChapters: chunk.length },
          buildBody: (partNumber, totalParts) => ({
            exportVersion: LEGACY_EXPORT_VERSION,
            partType: 'legacy_library_chapters',
            bundleId,
            manifestFile: manifestFilename,
            partNumber,
            totalParts,
            exportDate,
            collections: { chapterLibraryChapters: chunk },
          }),
        });
      });
    }

    // 2. Course content parts
    if (includeCourseContent && exportedCourses.length > 0) {
      const courseChunks = packIntoChunks(exportedCourses, maxPartBytes, (c) =>
        utf8ByteLength(JSON.stringify(c, null, 2))
      );
      courseChunks.forEach((chunk, idx) => {
        const chunkLectures = chunk.reduce(
          (sum, c) =>
            sum +
            c.subjects.reduce(
              (sSum, s) =>
                sSum +
                s.chapters.reduce((cSum, ch) => cSum + ch.lectures.length, 0) +
                (s.unassignedFlatClasses?.length || 0),
              0
            ),
          0
        );
        draftParts.push({
          kind: 'course_part',
          label: `Courses & Lectures (${idx + 1}/${courseChunks.length})`,
          recordCounts: { courses: chunk.length, lectures: chunkLectures },
          buildBody: (partNumber, totalParts) => ({
            exportVersion: LEGACY_EXPORT_VERSION,
            partType: 'course_content_backup',
            bundleId,
            manifestFile: manifestFilename,
            partNumber,
            totalParts,
            exportDate,
            courseContentBackup: chunk,
          }),
        });
      });
    }

    // 3. Legacy top-level classes parts
    if (includeLegacyClasses && cleanLegacyClasses.length > 0) {
      const classChunks = packIntoChunks(cleanLegacyClasses, maxPartBytes, (d) =>
        utf8ByteLength(JSON.stringify(d, null, 2))
      );
      classChunks.forEach((chunk, idx) => {
        draftParts.push({
          kind: 'legacy_classes_part',
          label: `Legacy Classes (${idx + 1}/${classChunks.length})`,
          recordCounts: { legacyTopLevelClasses: chunk.length, lectures: chunk.length },
          buildBody: (partNumber, totalParts) => ({
            exportVersion: LEGACY_EXPORT_VERSION,
            partType: 'legacy_top_level_classes',
            bundleId,
            manifestFile: manifestFilename,
            partNumber,
            totalParts,
            exportDate,
            legacyTopLevelClasses: chunk,
          }),
        });
      });
    }

    const totalParts = draftParts.length;
    const padWidth = Math.max(2, String(totalParts).length);
    const partFiles = draftParts.map((draft, idx) => {
      const partNumber = idx + 1;
      const filename = `nexora-legacy-library-backup-${dateTag}-part-${String(partNumber).padStart(padWidth, '0')}-of-${String(totalParts).padStart(padWidth, '0')}.json`;
      const file = makeExportFile(
        filename,
        draft.kind,
        `Part ${partNumber}: ${draft.label}`,
        draft.buildBody(partNumber, totalParts),
        draft.recordCounts,
        partNumber,
        totalParts
      );
      if (file.byteSize > maxPartBytes) {
        warnings.push({
          severity: 'warning',
          code: 'OVERSIZED_SINGLE_PART',
          message: `${filename} is ${Math.ceil(file.byteSize / 1024)} KB because a single course/record exceeds the ${Math.ceil(maxPartBytes / 1024)} KB split target (kept intact so JSON stays independently valid).`,
        });
      }
      return file;
    });

    const manifestPayload = {
      exportVersion: LEGACY_EXPORT_VERSION,
      exportFormat: 'nexora-legacy-chapter-library-backup-manifest',
      bundleId,
      exportDate,
      exportedBy: input.exportedBy || null,
      firebase: basePayload.firebase,
      architectureNote: LEGACY_LIBRARY_ONLY_NOTE,
      sourceNotes: basePayload.sourceNotes,
      summary,
      appCategories: cleanAppCategories,
      suggestedCategoryMappings,
      totalParts,
      parts: partFiles.map((pf) => ({
        partNumber: pf.partNumber,
        filename: pf.filename,
        kind: pf.kind,
        byteSize: pf.byteSize,
        checksumFnv1a: pf.checksumFnv1a,
        recordCounts: pf.recordCounts,
      })),
    };

    const manifestFile = makeExportFile(
      manifestFilename,
      'manifest',
      `Manifest (${totalParts} parts)`,
      manifestPayload,
      { parts: totalParts }
    );

    files = [manifestFile, ...partFiles];
  }

  // Round-trip cross-file validation
  let sumCats = 0;
  let sumSubs = 0;
  let sumChaps = 0;
  let sumCourses = 0;
  let sumLectures = 0;

  for (const file of files) {
    if (!file.isValidJson) {
      errors.push({
        severity: 'error',
        code: 'INVALID_JSON_OUTPUT',
        message: `${file.filename} failed JSON.parse validation.`,
      });
      continue;
    }
    if (file.kind === 'manifest') continue;
    sumCats += file.recordCounts.libraryCategories || 0;
    sumSubs += file.recordCounts.librarySubjects || 0;
    sumChaps += file.recordCounts.libraryChapters || 0;
    sumCourses += file.recordCounts.courses || 0;
    sumLectures += file.recordCounts.lectures || 0;
  }

  if (
    sumCats !== summary.totalLibraryCategories ||
    sumSubs !== summary.totalLibrarySubjects ||
    sumChaps !== summary.totalLibraryChapters ||
    sumCourses !== summary.totalCourses ||
    sumLectures !== summary.totalLectures
  ) {
    errors.push({
      severity: 'error',
      code: 'COUNT_MISMATCH',
      message: 'Exported file record totals do not match the computed summary counts.',
    });
  }

  return {
    bundleId,
    exportVersion: LEGACY_EXPORT_VERSION,
    exportDate,
    projectId: input.projectId,
    databaseId: input.databaseId,
    isSplit,
    summary,
    suggestedCategoryMappings,
    files,
    validation: {
      isValid: errors.length === 0,
      errors,
      warnings,
      checkedFiles: files.length,
    },
  };
}
