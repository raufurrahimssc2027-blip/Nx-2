/**
 * Pure parser, validator, exporter, and legacy-converter for the NEXORA
 * Category/Division-based Central Chapter Library.
 *
 * ZERO Firebase imports so all logic runs deterministically in Node unit tests
 * and in-browser live validation without any network calls.
 */
import type {
  CentralLibraryBundle,
  CentralLibraryChapter,
  CentralLibraryImportMode,
  CentralLibraryLecture,
  CentralLibrarySourceFormat,
  CentralLibrarySubject,
  ClassSlide,
  ClassSource,
  CourseResource,
  LibraryImportCounts,
  SourceType,
} from '../types';
import { isValidFirestoreDocId, slugifyCategory } from './categoryService';
import {
  normalizeChapterMatchKey,
  normalizeChapterSerial,
  normalizeUnicodeComparisonText,
} from './chapterOrderUtils';
import type { LegacyExportRawInput, LegacyRawDoc } from './legacyChapterLibraryExport';

export const CENTRAL_LIBRARY_EXPORT_VERSION = '2.0.0';

const MAX_SUBJECT_NAME_LEN = 200;
const MAX_CHAPTER_NAME_LEN = 300;
const MAX_LECTURE_TITLE_LEN = 300;
const MAX_DESCRIPTION_LEN = 2000;
const MAX_URL_LEN = 2048;
const MAX_SOURCES_PER_LECTURE = 20;
const MAX_PDFS_PER_LECTURE = 30;
const MAX_SLIDES_PER_LECTURE = 20;
const MAX_RESOURCES_PER_LECTURE = 30;

const VALID_SOURCE_TYPES = new Set<string>([
  'youtube',
  'vimeo',
  'google_drive',
  'direct_mp4',
  'hls',
  'iframe',
  'embed',
  'facebook',
  'dailymotion',
  'external_link',
]);

export interface CentralLibraryValidationIssue {
  path: string;
  message: string;
  code:
    | 'SYNTAX'
    | 'CONTEXT'
    | 'FORMAT'
    | 'REQUIRED'
    | 'TYPE'
    | 'BOUNDS'
    | 'DUPLICATE_ID'
    | 'DUPLICATE_NAME'
    | 'DUPLICATE_NUMBER'
    | 'INVALID_URL'
    | 'CONFLICT'
    | 'ID_RESCOPED';
}

export interface PreviewLectureNode {
  id: string;
  title: string;
  titleBn?: string;
  sortOrder: number;
  lectureNumber?: number;
  lectureType?: 'regular' | 'full';
  status: 'new' | 'update' | 'duplicate';
  hasVideo: boolean;
  pdfCount: number;
  slideCount: number;
  materialCount: number;
}

export interface PreviewChapterNode {
  id: string;
  number: number;
  name: string;
  nameBn?: string;
  sortOrder: number;
  status: 'new' | 'update' | 'duplicate';
  lectures: PreviewLectureNode[];
}

export interface PreviewSubjectNode {
  id: string;
  name: string;
  nameBn?: string;
  sortOrder: number;
  status: 'new' | 'update' | 'duplicate';
  chapters: PreviewChapterNode[];
}

export interface ParsedCentralLibraryImport {
  isValid: boolean;
  sourceFormat: CentralLibrarySourceFormat;
  mode: CentralLibraryImportMode;
  errors: CentralLibraryValidationIssue[];
  warnings: CentralLibraryValidationIssue[];
  counts: LibraryImportCounts;
  subjectsToWrite: CentralLibrarySubject[];
  chaptersToWrite: CentralLibraryChapter[];
  lecturesToWrite: CentralLibraryLecture[];
  subjectIdsToDelete: string[];
  chapterIdsToDelete: string[];
  lectureIdsToDelete: string[];
  previewSubjects: PreviewSubjectNode[];
  /** Resulting active totals for `categoryLibraries/{id}` after commit */
  resultingTotals: {
    subjectCount: number;
    chapterCount: number;
    lectureCount: number;
  };
}

function fnv1aBase36(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

export function buildScopedLibraryEntityId(
  prefix: 'cls' | 'clc' | 'cll',
  libraryId: string,
  seed: string
): string {
  const libHash = fnv1aBase36(libraryId).slice(0, 6);
  const seedHash = fnv1aBase36(`${libraryId}::${seed}`).slice(0, 10);
  const slug = slugifyCategory(seed, prefix).slice(0, 32);
  const candidate = `${prefix}_${libHash}_${slug}_${seedHash}`;
  return candidate.length <= 128 && isValidFirestoreDocId(candidate)
    ? candidate
    : `${prefix}_${libHash}_${seedHash}`;
}

export function normalizeCentralLibraryKey(value: unknown): string {
  const str = normalizeUnicodeComparisonText(typeof value === 'string' ? value : String(value ?? ''));
  return str.replace(/\s+/g, ' ').toLowerCase();
}

export function isSafeHttpUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.length > MAX_URL_LEN) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function emptyCounts(): LibraryImportCounts {
  return {
    totalSubjects: 0,
    totalChapters: 0,
    totalLectures: 0,
    videoCount: 0,
    pdfCount: 0,
    slideCount: 0,
    materialCount: 0,
    newSubjects: 0,
    updatedSubjects: 0,
    duplicateSubjects: 0,
    newChapters: 0,
    updatedChapters: 0,
    duplicateChapters: 0,
    newLectures: 0,
    updatedLectures: 0,
    duplicateLectures: 0,
    newRecords: 0,
    updatedRecords: 0,
    duplicateRecords: 0,
    invalidRecords: 0,
    deletedRecords: 0,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function coerceString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function coerceOrder(value: unknown, fallback: number): number {
  const num = Number(value);
  if (Number.isFinite(num) && num >= 0 && num <= 100000) {
    return Math.floor(num);
  }
  return fallback;
}

function coerceChapterNumber(value: unknown): number | null {
  if (typeof value === 'number') return normalizeChapterSerial(value);
  if (typeof value === 'string') {
    const ascii = value
      .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
      .trim();
    if (!ascii || !/^\d+$/.test(ascii)) return null;
    return normalizeChapterSerial(Number.parseInt(ascii, 10));
  }
  return null;
}

interface RawExtractedSubject {
  id?: string;
  name: unknown;
  nameBn?: unknown;
  sortOrder?: unknown;
  iconName?: unknown;
  chapters: unknown;
  path: string;
}

function buildSubjectsFromFlatLegacyCollections(collections: {
  chapterLibraryCategories?: unknown;
  chapterLibrarySubjects?: unknown;
  chapterLibraryChapters?: unknown;
}): RawExtractedSubject[] {
  const rawSubs = Array.isArray(collections.chapterLibrarySubjects)
    ? collections.chapterLibrarySubjects
    : [];
  const rawChaps = Array.isArray(collections.chapterLibraryChapters)
    ? collections.chapterLibraryChapters
    : [];

  const chaptersBySubId = new Map<string, Array<Record<string, unknown>>>();
  for (const ch of rawChaps) {
    if (!isPlainObject(ch)) continue;
    const subId = coerceString(ch.subjectId);
    if (!subId) continue;
    const list = chaptersBySubId.get(subId);
    if (list) list.push(ch);
    else chaptersBySubId.set(subId, [ch]);
  }

  return rawSubs.map((sub, idx): RawExtractedSubject => {
    const obj = isPlainObject(sub) ? sub : {};
    const subId = coerceString(obj.id);
    const chaps = (chaptersBySubId.get(subId) || []).sort(
      (a, b) => (coerceChapterNumber(a.number) ?? 9999) - (coerceChapterNumber(b.number) ?? 9999)
    );
    return {
      id: subId || undefined,
      name: obj.name ?? obj.title,
      nameBn: obj.nameBn ?? obj.titleBn,
      sortOrder: obj.sortOrder ?? obj.order ?? idx + 1,
      iconName: obj.iconName,
      chapters: chaps,
      path: `collections.chapterLibrarySubjects[${idx}]`,
    };
  });
}

function mergeLegacyCategorySubjects(rawSubjects: RawExtractedSubject[]): RawExtractedSubject[] {
  const merged = new Map<
    string,
    {
      entry: RawExtractedSubject;
      chapters: Array<Record<string, unknown>>;
      seenChapKeys: Set<string>;
    }
  >();
  const invalidPassThrough: RawExtractedSubject[] = [];

  for (const sub of rawSubjects) {
    const nameStr = coerceString(sub.name);
    const key = normalizeChapterMatchKey(nameStr) || normalizeCentralLibraryKey(nameStr);
    if (!key) {
      invalidPassThrough.push(sub);
      continue;
    }

    let bucket = merged.get(key);
    if (!bucket) {
      bucket = {
        entry: { ...sub, chapters: [] },
        chapters: [],
        seenChapKeys: new Set<string>(),
      };
      merged.set(key, bucket);
    }

    const list = Array.isArray(sub.chapters) ? sub.chapters : [];
    for (const rawCh of list) {
      if (!isPlainObject(rawCh)) {
        bucket.chapters.push(rawCh as unknown as Record<string, unknown>);
        continue;
      }
      const chNum = coerceChapterNumber(rawCh.number ?? rawCh.chapterNumber);
      const chName = coerceString(rawCh.name ?? rawCh.title);
      const chKey = `${chNum ?? ''}::${normalizeChapterMatchKey(chName) || normalizeCentralLibraryKey(chName)}`;
      if (chKey !== '::' && bucket.seenChapKeys.has(chKey)) continue;
      bucket.seenChapKeys.add(chKey);
      bucket.chapters.push(rawCh);
    }
  }

  const out: RawExtractedSubject[] = [];
  for (const bucket of merged.values()) {
    bucket.chapters.sort(
      (a, b) =>
        (coerceChapterNumber(a?.number ?? a?.chapterNumber) ?? 9999) -
        (coerceChapterNumber(b?.number ?? b?.chapterNumber) ?? 9999)
    );
    out.push({
      ...bucket.entry,
      chapters: bucket.chapters,
    });
  }
  return [...out, ...invalidPassThrough];
}

function detectAndExtractSubjects(
  parsed: unknown,
  overrideSourceFormat?: CentralLibrarySourceFormat
): {
  ok: true;
  sourceFormat: CentralLibrarySourceFormat;
  subjects: RawExtractedSubject[];
  warnings: CentralLibraryValidationIssue[];
} | {
  ok: false;
  error: CentralLibraryValidationIssue;
} {
  const warnings: CentralLibraryValidationIssue[] = [];

  if (Array.isArray(parsed)) {
    return {
      ok: true,
      sourceFormat: overrideSourceFormat || 'subjects_array',
      subjects: parsed.map((item, idx) => {
        const obj = isPlainObject(item) ? item : {};
        return {
          id: coerceString(obj.id) || undefined,
          name: obj.name ?? obj.title,
          nameBn: obj.nameBn ?? obj.titleBn,
          sortOrder: obj.sortOrder ?? obj.order ?? idx + 1,
          iconName: obj.iconName,
          chapters: obj.chapters,
          path: `$[${idx}]`,
        };
      }),
      warnings,
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      error: {
        path: '$',
        code: 'FORMAT',
        message: 'Root JSON must be an object (e.g. { "subjects": [...] }) or an array of subjects.',
      },
    };
  }

  // 1. Canonical format: { subjects: [...] }
  if (Array.isArray(parsed.subjects)) {
    return {
      ok: true,
      sourceFormat: overrideSourceFormat || 'canonical',
      subjects: parsed.subjects.map((item, idx) => {
        const obj = isPlainObject(item) ? item : {};
        return {
          id: coerceString(obj.id) || undefined,
          name: obj.name ?? obj.title,
          nameBn: obj.nameBn ?? obj.titleBn,
          sortOrder: obj.sortOrder ?? obj.order ?? idx + 1,
          iconName: obj.iconName,
          chapters: obj.chapters,
          path: `subjects[${idx}]`,
        };
      }),
      warnings,
    };
  }

  // 2. Legacy Chapter Library JSON: { categories: [{ name, subjects: [...] }] }
  if (Array.isArray(parsed.categories)) {
    const collected: RawExtractedSubject[] = [];
    parsed.categories.forEach((cat, cIdx) => {
      if (!isPlainObject(cat) || !Array.isArray(cat.subjects)) return;
      cat.subjects.forEach((sub, sIdx) => {
        const obj = isPlainObject(sub) ? sub : {};
        collected.push({
          id: coerceString(obj.id) || undefined,
          name: obj.name ?? obj.title,
          nameBn: obj.nameBn ?? obj.titleBn,
          sortOrder: obj.sortOrder ?? obj.order ?? collected.length + 1,
          iconName: obj.iconName,
          chapters: obj.chapters,
          path: `categories[${cIdx}].subjects[${sIdx}]`,
        });
      });
    });
    if (parsed.categories.length > 1) {
      warnings.push({
        path: 'categories',
        code: 'FORMAT',
        message: `Detected legacy JSON with ${parsed.categories.length} categories; matching subjects will be consolidated into this single Category/Division library.`,
      });
    }
    return {
      ok: true,
      sourceFormat: overrideSourceFormat || 'legacy_library',
      subjects: parsed.categories.length > 1 ? mergeLegacyCategorySubjects(collected) : collected,
      warnings,
    };
  }

  // 3. Phase 01 Full Backup JSON: { legacyChapterLibrary: { collections, tree } }
  if (isPlainObject(parsed.legacyChapterLibrary)) {
    const legacy = parsed.legacyChapterLibrary;
    if (isPlainObject(legacy.collections)) {
      const flat = buildSubjectsFromFlatLegacyCollections(
        legacy.collections as {
          chapterLibraryCategories?: unknown;
          chapterLibrarySubjects?: unknown;
          chapterLibraryChapters?: unknown;
        }
      );
      if (flat.length > 0) {
        return {
          ok: true,
          sourceFormat: overrideSourceFormat || 'legacy_backup',
          subjects: mergeLegacyCategorySubjects(flat),
          warnings,
        };
      }
    }
    if (Array.isArray(legacy.tree)) {
      const collected: RawExtractedSubject[] = [];
      legacy.tree.forEach((cat, cIdx) => {
        if (!isPlainObject(cat) || !Array.isArray(cat.subjects)) return;
        cat.subjects.forEach((sub, sIdx) => {
          const obj = isPlainObject(sub) ? sub : {};
          collected.push({
            id: coerceString(obj.id) || undefined,
            name: obj.name ?? obj.title,
            nameBn: obj.nameBn ?? obj.titleBn,
            sortOrder: obj.sortOrder ?? obj.order ?? collected.length + 1,
            iconName: obj.iconName,
            chapters: obj.chapters,
            path: `legacyChapterLibrary.tree[${cIdx}].subjects[${sIdx}]`,
          });
        });
      });
      return {
        ok: true,
        sourceFormat: overrideSourceFormat || 'legacy_backup',
        subjects: mergeLegacyCategorySubjects(collected),
        warnings,
      };
    }
  }

  // 4. Phase 01 individual part file: { collections: { chapterLibrarySubjects, chapterLibraryChapters } }
  if (isPlainObject(parsed.collections)) {
    const flat = buildSubjectsFromFlatLegacyCollections(
      parsed.collections as {
        chapterLibraryCategories?: unknown;
        chapterLibrarySubjects?: unknown;
        chapterLibraryChapters?: unknown;
      }
    );
    return {
      ok: true,
      sourceFormat: overrideSourceFormat || 'legacy_backup',
      subjects: mergeLegacyCategorySubjects(flat),
      warnings,
    };
  }

  // 5. Top-level flat legacy collections: { chapterLibrarySubjects, chapterLibraryChapters }
  if (
    Array.isArray(parsed.chapterLibrarySubjects) ||
    Array.isArray(parsed.chapterLibraryChapters)
  ) {
    const flat = buildSubjectsFromFlatLegacyCollections(
      parsed as {
        chapterLibraryCategories?: unknown;
        chapterLibrarySubjects?: unknown;
        chapterLibraryChapters?: unknown;
      }
    );
    return {
      ok: true,
      sourceFormat: overrideSourceFormat || 'legacy_backup',
      subjects: mergeLegacyCategorySubjects(flat),
      warnings,
    };
  }

  return {
    ok: false,
    error: {
      path: '$',
      code: 'FORMAT',
      message:
        'Unsupported JSON structure. Expected { "subjects": [...] }, { "categories": [...] }, a Phase 01 backup JSON, or a top-level array of subjects.',
    },
  };
}

function stableJsonEqual(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  } catch {
    return false;
  }
}

export function parseAndValidateCentralLibraryJson(params: {
  rawJsonText: string;
  libraryId: string | null | undefined;
  categoryId: string | null | undefined;
  divisionId?: string | null;
  mode: CentralLibraryImportMode;
  existingBundle?: CentralLibraryBundle | null;
  sourceFormatOverride?: CentralLibrarySourceFormat;
  nowIso?: string;
}): ParsedCentralLibraryImport {
  const nowIso = params.nowIso || new Date().toISOString();
  const mode: CentralLibraryImportMode = params.mode === 'replace' ? 'replace' : 'merge';
  const errors: CentralLibraryValidationIssue[] = [];
  const warnings: CentralLibraryValidationIssue[] = [];
  const counts = emptyCounts();

  const fail = (
    sourceFormat: CentralLibrarySourceFormat = params.sourceFormatOverride || 'canonical'
  ): ParsedCentralLibraryImport => {
    counts.invalidRecords = Math.max(counts.invalidRecords, errors.length);
    return {
      isValid: false,
      sourceFormat,
      mode,
      errors,
      warnings,
      counts,
      subjectsToWrite: [],
      chaptersToWrite: [],
      lecturesToWrite: [],
      subjectIdsToDelete: [],
      chapterIdsToDelete: [],
      lectureIdsToDelete: [],
      previewSubjects: [],
      resultingTotals: {
        subjectCount: params.existingBundle?.subjects.length || 0,
        chapterCount: params.existingBundle?.chapters.length || 0,
        lectureCount: params.existingBundle?.lectures.length || 0,
      },
    };
  };

  const libraryId = String(params.libraryId || '').trim();
  const categoryId = String(params.categoryId || '').trim();
  const divisionId = params.divisionId ? String(params.divisionId).trim() : null;

  if (!libraryId || !isValidFirestoreDocId(libraryId)) {
    errors.push({
      path: '$',
      code: 'CONTEXT',
      message: 'Target library context (libraryId) is missing or invalid.',
    });
    return fail();
  }
  if (!categoryId || !isValidFirestoreDocId(categoryId)) {
    errors.push({
      path: '$',
      code: 'CONTEXT',
      message: 'Target Category context (categoryId) is missing or invalid.',
    });
    return fail();
  }
  if (divisionId !== null && !isValidFirestoreDocId(divisionId)) {
    errors.push({
      path: '$',
      code: 'CONTEXT',
      message: 'Target Division context (divisionId) is invalid.',
    });
    return fail();
  }

  const trimmedText = String(params.rawJsonText || '').trim();
  if (!trimmedText) {
    errors.push({
      path: '$',
      code: 'SYNTAX',
      message: 'JSON input is empty. Paste JSON or upload a .json file.',
    });
    return fail();
  }

  let parsedRoot: unknown;
  try {
    parsedRoot = JSON.parse(trimmedText);
  } catch (err) {
    errors.push({
      path: '$',
      code: 'SYNTAX',
      message: `Invalid JSON syntax: ${err instanceof Error ? err.message : 'Unable to parse JSON.'}`,
    });
    return fail();
  }

  const extracted = detectAndExtractSubjects(parsedRoot, params.sourceFormatOverride);
  if ('error' in extracted) {
    errors.push(extracted.error);
    return fail();
  }

  const sourceFormat = extracted.sourceFormat;
  warnings.push(...extracted.warnings);

  if (extracted.subjects.length === 0) {
    errors.push({
      path: 'subjects',
      code: 'REQUIRED',
      message: 'JSON contains 0 subjects. Add at least one subject before importing.',
    });
    return fail(sourceFormat);
  }

  // Index existing library bundle (strictly scoped to this libraryId)
  const existingSubjects = (params.existingBundle?.subjects || []).filter(
    (s) => s.libraryId === libraryId
  );
  const existingChapters = (params.existingBundle?.chapters || []).filter(
    (c) => c.libraryId === libraryId
  );
  const existingLectures = (params.existingBundle?.lectures || []).filter(
    (l) => l.libraryId === libraryId
  );
  const nextVersion = (params.existingBundle?.library?.version || 0) + 1;

  const existingSubById = new Map<string, CentralLibrarySubject>(
    existingSubjects.map((s) => [s.id, s])
  );
  const existingSubByKey = new Map<string, CentralLibrarySubject>();
  for (const s of existingSubjects) {
    const k1 = normalizeCentralLibraryKey(s.normalizedName || s.name);
    const k2 = normalizeChapterMatchKey(s.name);
    if (k1 && !existingSubByKey.has(k1)) existingSubByKey.set(k1, s);
    if (k2 && !existingSubByKey.has(k2)) existingSubByKey.set(k2, s);
  }

  const existingChapById = new Map<string, CentralLibraryChapter>(
    existingChapters.map((c) => [c.id, c])
  );
  const existingChapBySubAndNum = new Map<string, CentralLibraryChapter>();
  const existingChapBySubAndKey = new Map<string, CentralLibraryChapter>();
  for (const c of existingChapters) {
    existingChapBySubAndNum.set(`${c.subjectId}::${c.number}`, c);
    const k1 = normalizeCentralLibraryKey(c.normalizedName || c.name);
    const k2 = normalizeChapterMatchKey(c.name);
    if (k1 && !existingChapBySubAndKey.has(`${c.subjectId}::${k1}`)) {
      existingChapBySubAndKey.set(`${c.subjectId}::${k1}`, c);
    }
    if (k2 && !existingChapBySubAndKey.has(`${c.subjectId}::${k2}`)) {
      existingChapBySubAndKey.set(`${c.subjectId}::${k2}`, c);
    }
  }

  const existingLecById = new Map<string, CentralLibraryLecture>(
    existingLectures.map((l) => [l.id, l])
  );
  const existingLecByChapAndKey = new Map<string, CentralLibraryLecture>();
  const existingLecByChapAndNum = new Map<string, CentralLibraryLecture>();
  for (const l of existingLectures) {
    const k = normalizeCentralLibraryKey(l.normalizedTitle || l.title);
    if (k && !existingLecByChapAndKey.has(`${l.chapterId}::${k}`)) {
      existingLecByChapAndKey.set(`${l.chapterId}::${k}`, l);
    }
    if (typeof l.lectureNumber === 'number' && l.lectureNumber >= 1) {
      existingLecByChapAndNum.set(`${l.chapterId}::${l.lectureNumber}`, l);
    }
  }

  // Track duplicates within the incoming payload
  const seenInputIds = new Set<string>();
  const seenSubjectKeys = new Set<string>();
  const seenResolvedSubIds = new Set<string>();
  const seenResolvedChapIds = new Set<string>();
  const seenResolvedLecIds = new Set<string>();

  const subjectsToWrite: CentralLibrarySubject[] = [];
  const chaptersToWrite: CentralLibraryChapter[] = [];
  const lecturesToWrite: CentralLibraryLecture[] = [];
  const previewSubjects: PreviewSubjectNode[] = [];

  const libHashPrefix = fnv1aBase36(libraryId).slice(0, 6);

  extracted.subjects.forEach((rawSub, sIdx) => {
    const subPath = rawSub.path || `subjects[${sIdx}]`;
    const subName = normalizeUnicodeComparisonText(coerceString(rawSub.name));
    const subNameBn = normalizeUnicodeComparisonText(coerceString(rawSub.nameBn));

    if (!subName) {
      errors.push({ path: `${subPath}.name`, code: 'REQUIRED', message: 'Subject name is required.' });
      counts.invalidRecords += 1;
      return;
    }
    if (subName.length > MAX_SUBJECT_NAME_LEN) {
      errors.push({
        path: `${subPath}.name`,
        code: 'BOUNDS',
        message: `Subject name exceeds ${MAX_SUBJECT_NAME_LEN} characters.`,
      });
      counts.invalidRecords += 1;
      return;
    }

    const rawSubId = coerceString(rawSub.id);
    if (rawSubId) {
      if (seenInputIds.has(`sub:${rawSubId}`)) {
        errors.push({
          path: `${subPath}.id`,
          code: 'DUPLICATE_ID',
          message: `Duplicate subject ID "${rawSubId}" inside JSON.`,
        });
        counts.invalidRecords += 1;
        return;
      }
      seenInputIds.add(`sub:${rawSubId}`);
    }

    const subNorm = normalizeCentralLibraryKey(subName);
    const subMatchKey = normalizeChapterMatchKey(subName) || subNorm;
    if (seenSubjectKeys.has(subMatchKey)) {
      errors.push({
        path: `${subPath}.name`,
        code: 'DUPLICATE_NAME',
        message: `Duplicate subject "${subName}" inside JSON.`,
      });
      counts.invalidRecords += 1;
      return;
    }
    seenSubjectKeys.add(subMatchKey);

    counts.totalSubjects += 1;

    // Match existing subject inside this libraryId
    let existingSub: CentralLibrarySubject | undefined;
    if (rawSubId && existingSubById.has(rawSubId)) {
      existingSub = existingSubById.get(rawSubId);
    } else {
      existingSub = existingSubByKey.get(subNorm) || existingSubByKey.get(subMatchKey);
    }

    // Never reuse an external ID that belongs to a different library!
    let resolvedSubId: string;
    if (existingSub) {
      resolvedSubId = existingSub.id;
    } else if (
      rawSubId &&
      isValidFirestoreDocId(rawSubId) &&
      rawSubId.startsWith(`cls_${libHashPrefix}_`)
    ) {
      resolvedSubId = rawSubId;
    } else {
      if (rawSubId && rawSubId.startsWith('cls_') && !rawSubId.startsWith(`cls_${libHashPrefix}_`)) {
        warnings.push({
          path: `${subPath}.id`,
          code: 'ID_RESCOPED',
          message: `Subject "${subName}" ID was safely scoped to this Category/Division library to avoid colliding with another library.`,
        });
      }
      resolvedSubId = buildScopedLibraryEntityId('cls', libraryId, subNorm);
    }
    while (seenResolvedSubIds.has(resolvedSubId)) {
      resolvedSubId = buildScopedLibraryEntityId('cls', libraryId, `${subNorm}_${sIdx}`);
    }
    seenResolvedSubIds.add(resolvedSubId);

    const sortOrder = coerceOrder(rawSub.sortOrder, sIdx + 1);
    const iconName = coerceString(rawSub.iconName).slice(0, 60) || existingSub?.iconName || 'BookOpen';

    const nextSub: CentralLibrarySubject = {
      id: resolvedSubId,
      libraryId,
      categoryId,
      divisionId,
      name: subName,
      ...(subNameBn ? { nameBn: subNameBn.slice(0, MAX_SUBJECT_NAME_LEN) } : {}),
      normalizedName: subNorm,
      iconName,
      sortOrder,
      importVersion: nextVersion,
      active: true,
      createdAt: existingSub?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    let subStatus: 'new' | 'update' | 'duplicate' = 'new';
    if (!existingSub) {
      counts.newSubjects += 1;
      subjectsToWrite.push(nextSub);
    } else {
      const changed =
        existingSub.name !== nextSub.name ||
        (existingSub.nameBn || '') !== (nextSub.nameBn || '') ||
        existingSub.sortOrder !== nextSub.sortOrder ||
        (existingSub.iconName || 'BookOpen') !== (nextSub.iconName || 'BookOpen') ||
        existingSub.active !== true;
      if (changed) {
        subStatus = 'update';
        counts.updatedSubjects += 1;
        subjectsToWrite.push(nextSub);
      } else {
        subStatus = 'duplicate';
        counts.duplicateSubjects += 1;
        if (mode === 'replace') {
          subjectsToWrite.push(nextSub);
        }
      }
    }

    const previewChapters: PreviewChapterNode[] = [];
    if (rawSub.chapters !== undefined && !Array.isArray(rawSub.chapters)) {
      errors.push({
        path: `${subPath}.chapters`,
        code: 'TYPE',
        message: `Subject "${subName}" chapters must be an array.`,
      });
      counts.invalidRecords += 1;
    } else {
      const rawChapters = Array.isArray(rawSub.chapters) ? rawSub.chapters : [];
      const seenChapNumbers = new Set<number>();
      const seenChapNames = new Set<string>();

      rawChapters.forEach((rawChap, cIdx) => {
        const chapPath = `${subPath}.chapters[${cIdx}]`;
        if (!isPlainObject(rawChap)) {
          errors.push({
            path: chapPath,
            code: 'TYPE',
            message: 'Chapter entry must be an object.',
          });
          counts.invalidRecords += 1;
          return;
        }

        const chapName = normalizeUnicodeComparisonText(
          coerceString(rawChap.name ?? rawChap.title)
        );
        const chapNameBn = normalizeUnicodeComparisonText(
          coerceString(rawChap.nameBn ?? rawChap.titleBn)
        );
        const chapNum = coerceChapterNumber(
          rawChap.number ?? rawChap.chapterNumber ?? (rawChap.order !== undefined ? rawChap.order : cIdx + 1)
        );

        if (!chapName) {
          errors.push({
            path: `${chapPath}.name`,
            code: 'REQUIRED',
            message: `Chapter name is required under "${subName}".`,
          });
          counts.invalidRecords += 1;
          return;
        }
        if (chapName.length > MAX_CHAPTER_NAME_LEN) {
          errors.push({
            path: `${chapPath}.name`,
            code: 'BOUNDS',
            message: `Chapter name exceeds ${MAX_CHAPTER_NAME_LEN} characters.`,
          });
          counts.invalidRecords += 1;
          return;
        }
        if (chapNum === null || chapNum < 1 || chapNum > 10000) {
          errors.push({
            path: `${chapPath}.number`,
            code: 'BOUNDS',
            message: `Chapter "${chapName}" must have a valid positive integer number (1–10000).`,
          });
          counts.invalidRecords += 1;
          return;
        }

        const rawChapId = coerceString(rawChap.id);
        if (rawChapId) {
          if (seenInputIds.has(`chap:${rawChapId}`)) {
            errors.push({
              path: `${chapPath}.id`,
              code: 'DUPLICATE_ID',
              message: `Duplicate chapter ID "${rawChapId}" inside JSON.`,
            });
            counts.invalidRecords += 1;
            return;
          }
          seenInputIds.add(`chap:${rawChapId}`);
        }

        const chapNorm = normalizeCentralLibraryKey(chapName);
        const chapMatchKey = normalizeChapterMatchKey(chapName) || chapNorm;

        if (seenChapNumbers.has(chapNum)) {
          errors.push({
            path: `${chapPath}.number`,
            code: 'DUPLICATE_NUMBER',
            message: `Duplicate chapter number ${chapNum} inside subject "${subName}".`,
          });
          counts.invalidRecords += 1;
          return;
        }
        seenChapNumbers.add(chapNum);

        if (seenChapNames.has(chapMatchKey)) {
          errors.push({
            path: `${chapPath}.name`,
            code: 'DUPLICATE_NAME',
            message: `Duplicate chapter "${chapName}" inside subject "${subName}".`,
          });
          counts.invalidRecords += 1;
          return;
        }
        seenChapNames.add(chapMatchKey);

        counts.totalChapters += 1;

        let existingChap: CentralLibraryChapter | undefined;
        if (rawChapId && existingChapById.has(rawChapId)) {
          const candidate = existingChapById.get(rawChapId);
          if (candidate && candidate.subjectId === resolvedSubId) {
            existingChap = candidate;
          }
        }
        if (!existingChap) {
          existingChap =
            existingChapBySubAndKey.get(`${resolvedSubId}::${chapNorm}`) ||
            existingChapBySubAndKey.get(`${resolvedSubId}::${chapMatchKey}`) ||
            existingChapBySubAndNum.get(`${resolvedSubId}::${chapNum}`);
        }

        let resolvedChapId: string;
        if (existingChap) {
          resolvedChapId = existingChap.id;
        } else if (
          rawChapId &&
          isValidFirestoreDocId(rawChapId) &&
          rawChapId.startsWith(`clc_${libHashPrefix}_`)
        ) {
          resolvedChapId = rawChapId;
        } else {
          resolvedChapId = buildScopedLibraryEntityId(
            'clc',
            libraryId,
            `${resolvedSubId}_${chapNum}_${chapNorm}`
          );
        }
        while (seenResolvedChapIds.has(resolvedChapId)) {
          resolvedChapId = buildScopedLibraryEntityId(
            'clc',
            libraryId,
            `${resolvedSubId}_${chapNum}_${cIdx}`
          );
        }
        seenResolvedChapIds.add(resolvedChapId);

        const chapSortOrder = coerceOrder(rawChap.sortOrder ?? rawChap.order, chapNum);

        const nextChap: CentralLibraryChapter = {
          id: resolvedChapId,
          libraryId,
          subjectId: resolvedSubId,
          categoryId,
          divisionId,
          number: chapNum,
          name: chapName,
          ...(chapNameBn ? { nameBn: chapNameBn.slice(0, MAX_CHAPTER_NAME_LEN) } : {}),
          normalizedName: chapNorm,
          sortOrder: chapSortOrder,
          importVersion: nextVersion,
          active: true,
          createdAt: existingChap?.createdAt || nowIso,
          updatedAt: nowIso,
        };

        let chapStatus: 'new' | 'update' | 'duplicate' = 'new';
        if (!existingChap) {
          counts.newChapters += 1;
          chaptersToWrite.push(nextChap);
        } else {
          const changed =
            existingChap.name !== nextChap.name ||
            (existingChap.nameBn || '') !== (nextChap.nameBn || '') ||
            existingChap.number !== nextChap.number ||
            existingChap.sortOrder !== nextChap.sortOrder ||
            existingChap.active !== true;
          if (changed) {
            chapStatus = 'update';
            counts.updatedChapters += 1;
            chaptersToWrite.push(nextChap);
          } else {
            chapStatus = 'duplicate';
            counts.duplicateChapters += 1;
            if (mode === 'replace') {
              chaptersToWrite.push(nextChap);
            }
          }
        }

        // Lectures
        const previewLectures: PreviewLectureNode[] = [];
        const rawLecturesField =
          rawChap.lectures !== undefined ? rawChap.lectures : rawChap.classes;

        if (rawLecturesField !== undefined && !Array.isArray(rawLecturesField)) {
          errors.push({
            path: `${chapPath}.lectures`,
            code: 'TYPE',
            message: `Chapter "${chapName}" lectures must be an array.`,
          });
          counts.invalidRecords += 1;
        } else if (Array.isArray(rawLecturesField)) {
          const seenLecKeys = new Set<string>();

          rawLecturesField.forEach((rawLec, lIdx) => {
            const lecPath = `${chapPath}.lectures[${lIdx}]`;
            if (!isPlainObject(rawLec)) {
              errors.push({
                path: lecPath,
                code: 'TYPE',
                message: 'Lecture entry must be an object.',
              });
              counts.invalidRecords += 1;
              return;
            }

            const lecTitle = normalizeUnicodeComparisonText(
              coerceString(rawLec.title ?? rawLec.name)
            );
            const lecTitleBn = normalizeUnicodeComparisonText(
              coerceString(rawLec.titleBn ?? rawLec.nameBn)
            );

            if (!lecTitle) {
              errors.push({
                path: `${lecPath}.title`,
                code: 'REQUIRED',
                message: `Lecture title is required under "${chapName}".`,
              });
              counts.invalidRecords += 1;
              return;
            }
            if (lecTitle.length > MAX_LECTURE_TITLE_LEN) {
              errors.push({
                path: `${lecPath}.title`,
                code: 'BOUNDS',
                message: `Lecture title exceeds ${MAX_LECTURE_TITLE_LEN} characters.`,
              });
              counts.invalidRecords += 1;
              return;
            }

            const rawLecId = coerceString(rawLec.id);
            if (rawLecId) {
              if (seenInputIds.has(`lec:${rawLecId}`)) {
                errors.push({
                  path: `${lecPath}.id`,
                  code: 'DUPLICATE_ID',
                  message: `Duplicate lecture ID "${rawLecId}" inside JSON.`,
                });
                counts.invalidRecords += 1;
                return;
              }
              seenInputIds.add(`lec:${rawLecId}`);
            }

            const lecNorm = normalizeCentralLibraryKey(lecTitle);
            if (seenLecKeys.has(lecNorm)) {
              warnings.push({
                path: `${lecPath}.title`,
                code: 'DUPLICATE_NAME',
                message: `Duplicate lecture title "${lecTitle}" in "${chapName}" — check if intentional.`,
              });
            }
            seenLecKeys.add(lecNorm);

            // Validate URLs strictly
            const videoUrl = coerceString(rawLec.videoUrl);
            if (videoUrl && !isSafeHttpUrl(videoUrl)) {
              errors.push({
                path: `${lecPath}.videoUrl`,
                code: 'INVALID_URL',
                message: `Lecture "${lecTitle}" has an invalid or unsupported videoUrl (only http/https allowed).`,
              });
              counts.invalidRecords += 1;
              return;
            }

            const rawSourceType = coerceString(rawLec.sourceType).toLowerCase();
            const sourceType: SourceType | undefined = rawSourceType
              ? VALID_SOURCE_TYPES.has(rawSourceType)
                ? (rawSourceType as SourceType)
                : 'external_link'
              : undefined;

            const safeSources: ClassSource[] = [];
            if (Array.isArray(rawLec.sources)) {
              for (let i = 0; i < Math.min(rawLec.sources.length, MAX_SOURCES_PER_LECTURE); i++) {
                const s = rawLec.sources[i];
                if (!isPlainObject(s)) continue;
                const u = coerceString(s.url);
                if (!u) continue;
                if (!isSafeHttpUrl(u)) {
                  errors.push({
                    path: `${lecPath}.sources[${i}].url`,
                    code: 'INVALID_URL',
                    message: `Invalid source URL in lecture "${lecTitle}".`,
                  });
                  counts.invalidRecords += 1;
                  return;
                }
                const st = coerceString(s.type).toLowerCase();
                safeSources.push({
                  id: coerceString(s.id) || `src_${lIdx + 1}_${i + 1}`,
                  name: coerceString(s.name) || `Source ${i + 1}`,
                  ...(coerceString(s.nameBn) ? { nameBn: coerceString(s.nameBn) } : {}),
                  type: (VALID_SOURCE_TYPES.has(st) ? st : 'youtube') as SourceType,
                  url: u,
                  order: coerceOrder(s.order, i + 1),
                });
              }
            }

            const safePdfs: CourseResource[] = [];
            const singlePdfUrl = coerceString(rawLec.pdfUrl);
            if (singlePdfUrl) {
              if (!isSafeHttpUrl(singlePdfUrl)) {
                errors.push({
                  path: `${lecPath}.pdfUrl`,
                  code: 'INVALID_URL',
                  message: `Invalid pdfUrl in lecture "${lecTitle}".`,
                });
                counts.invalidRecords += 1;
                return;
              }
              safePdfs.push({
                id: `pdf_${lIdx + 1}_1`,
                name: coerceString(rawLec.pdfTitle) || `${lecTitle} PDF`,
                url: singlePdfUrl,
                icon: 'FileText',
                enabled: true,
                order: 1,
              });
            }
            if (Array.isArray(rawLec.pdfFiles)) {
              for (let i = 0; i < rawLec.pdfFiles.length && safePdfs.length < MAX_PDFS_PER_LECTURE; i++) {
                const p = rawLec.pdfFiles[i];
                const u = typeof p === 'string' ? p.trim() : isPlainObject(p) ? coerceString(p.url) : '';
                if (!u) continue;
                if (!isSafeHttpUrl(u)) {
                  errors.push({
                    path: `${lecPath}.pdfFiles[${i}].url`,
                    code: 'INVALID_URL',
                    message: `Invalid PDF URL in lecture "${lecTitle}".`,
                  });
                  counts.invalidRecords += 1;
                  return;
                }
                if (safePdfs.some((x) => x.url === u)) continue;
                const obj = isPlainObject(p) ? p : {};
                safePdfs.push({
                  id: coerceString(obj.id) || `pdf_${lIdx + 1}_${safePdfs.length + 1}`,
                  name: coerceString(obj.name ?? obj.title) || `PDF ${safePdfs.length + 1}`,
                  url: u,
                  icon: coerceString(obj.icon) || 'FileText',
                  enabled: obj.enabled !== false,
                  order: coerceOrder(obj.order, safePdfs.length + 1),
                });
              }
            }

            const safeSlides: ClassSlide[] = [];
            const singleSlideUrl =
              coerceString(rawLec.slideUrl) ||
              (isPlainObject(rawLec.slide) ? coerceString(rawLec.slide.url ?? rawLec.slide.slideUrl) : '');
            if (singleSlideUrl) {
              if (!isSafeHttpUrl(singleSlideUrl)) {
                errors.push({
                  path: `${lecPath}.slideUrl`,
                  code: 'INVALID_URL',
                  message: `Invalid slide URL in lecture "${lecTitle}".`,
                });
                counts.invalidRecords += 1;
                return;
              }
              const sObj = isPlainObject(rawLec.slide) ? rawLec.slide : {};
              safeSlides.push({
                id: coerceString(sObj.id) || `sld_${lIdx + 1}_1`,
                title: coerceString(sObj.title ?? rawLec.slideTitle) || `${lecTitle} Slide`,
                ...(coerceString(sObj.titleBn) ? { titleBn: coerceString(sObj.titleBn) } : {}),
                url: singleSlideUrl,
                slideUrl: singleSlideUrl,
                sourceType: coerceString(sObj.sourceType) || 'google_slides',
                icon: coerceString(sObj.icon) || 'FileText',
                order: 1,
              });
            }
            if (Array.isArray(rawLec.slides)) {
              for (let i = 0; i < rawLec.slides.length && safeSlides.length < MAX_SLIDES_PER_LECTURE; i++) {
                const s = rawLec.slides[i];
                const u = typeof s === 'string' ? s.trim() : isPlainObject(s) ? coerceString(s.url ?? s.slideUrl) : '';
                if (!u) continue;
                if (!isSafeHttpUrl(u)) {
                  errors.push({
                    path: `${lecPath}.slides[${i}].url`,
                    code: 'INVALID_URL',
                    message: `Invalid slide URL in lecture "${lecTitle}".`,
                  });
                  counts.invalidRecords += 1;
                  return;
                }
                if (safeSlides.some((x) => x.url === u)) continue;
                const obj = isPlainObject(s) ? s : {};
                safeSlides.push({
                  id: coerceString(obj.id) || `sld_${lIdx + 1}_${safeSlides.length + 1}`,
                  title: coerceString(obj.title ?? obj.name) || `Slide ${safeSlides.length + 1}`,
                  ...(coerceString(obj.titleBn) ? { titleBn: coerceString(obj.titleBn) } : {}),
                  url: u,
                  slideUrl: u,
                  sourceType: coerceString(obj.sourceType) || 'google_slides',
                  icon: coerceString(obj.icon) || 'FileText',
                  order: coerceOrder(obj.order, safeSlides.length + 1),
                });
              }
            }

            const safeResources: CourseResource[] = [];
            if (Array.isArray(rawLec.resources)) {
              for (
                let i = 0;
                i < rawLec.resources.length && safeResources.length < MAX_RESOURCES_PER_LECTURE;
                i++
              ) {
                const r = rawLec.resources[i];
                const u = typeof r === 'string' ? r.trim() : isPlainObject(r) ? coerceString(r.url) : '';
                if (!u) continue;
                if (!isSafeHttpUrl(u)) {
                  errors.push({
                    path: `${lecPath}.resources[${i}].url`,
                    code: 'INVALID_URL',
                    message: `Invalid resource URL in lecture "${lecTitle}".`,
                  });
                  counts.invalidRecords += 1;
                  return;
                }
                const obj = isPlainObject(r) ? r : {};
                safeResources.push({
                  id: coerceString(obj.id) || `res_${lIdx + 1}_${safeResources.length + 1}`,
                  name: coerceString(obj.name ?? obj.title) || `Material ${safeResources.length + 1}`,
                  url: u,
                  icon: coerceString(obj.icon) || 'Link',
                  enabled: obj.enabled !== false,
                  order: coerceOrder(obj.order, safeResources.length + 1),
                });
              }
            }

            const lecSortOrder = coerceOrder(rawLec.sortOrder ?? rawLec.order, lIdx + 1);
            const rawLecNum = Number(rawLec.lectureNumber);
            const lectureNumber =
              Number.isFinite(rawLecNum) && rawLecNum >= 1 && rawLecNum <= 10000
                ? Math.floor(rawLecNum)
                : undefined;
            const rawLecType = coerceString(rawLec.lectureType).toLowerCase();
            const lectureType: 'regular' | 'full' | undefined =
              rawLecType === 'full' ? 'full' : rawLecType === 'regular' ? 'regular' : undefined;
            const rawDur = Number(rawLec.durationMinutes);
            const durationMinutes =
              Number.isFinite(rawDur) && rawDur >= 0 && rawDur <= 10000
                ? Math.round(rawDur)
                : undefined;
            const description = coerceString(rawLec.description).slice(0, MAX_DESCRIPTION_LEN);
            const isDemo = rawLec.isDemo === true ? true : undefined;

            counts.totalLectures += 1;
            const hasVideo = Boolean(videoUrl || safeSources.length > 0);
            if (hasVideo) counts.videoCount += 1;
            counts.pdfCount += safePdfs.length;
            counts.slideCount += safeSlides.length;
            counts.materialCount += safeResources.length;

            let existingLec: CentralLibraryLecture | undefined;
            if (rawLecId && existingLecById.has(rawLecId)) {
              const candidate = existingLecById.get(rawLecId);
              if (candidate && candidate.chapterId === resolvedChapId) {
                existingLec = candidate;
              }
            }
            if (!existingLec) {
              existingLec =
                existingLecByChapAndKey.get(`${resolvedChapId}::${lecNorm}`) ||
                (lectureNumber !== undefined
                  ? existingLecByChapAndNum.get(`${resolvedChapId}::${lectureNumber}`)
                  : undefined);
            }

            let resolvedLecId: string;
            if (existingLec) {
              resolvedLecId = existingLec.id;
            } else if (
              rawLecId &&
              isValidFirestoreDocId(rawLecId) &&
              rawLecId.startsWith(`cll_${libHashPrefix}_`)
            ) {
              resolvedLecId = rawLecId;
            } else {
              resolvedLecId = buildScopedLibraryEntityId(
                'cll',
                libraryId,
                `${resolvedChapId}_${lIdx + 1}_${lecNorm}`
              );
            }
            while (seenResolvedLecIds.has(resolvedLecId)) {
              resolvedLecId = buildScopedLibraryEntityId(
                'cll',
                libraryId,
                `${resolvedChapId}_${lIdx + 1}_${lecNorm}_${seenResolvedLecIds.size}`
              );
            }
            seenResolvedLecIds.add(resolvedLecId);

            const nextLec: CentralLibraryLecture = {
              id: resolvedLecId,
              libraryId,
              subjectId: resolvedSubId,
              chapterId: resolvedChapId,
              categoryId,
              divisionId,
              title: lecTitle,
              ...(lecTitleBn ? { titleBn: lecTitleBn.slice(0, MAX_LECTURE_TITLE_LEN) } : {}),
              normalizedTitle: lecNorm,
              ...(description ? { description } : {}),
              sortOrder: lecSortOrder,
              ...(lectureNumber !== undefined ? { lectureNumber } : {}),
              ...(lectureType ? { lectureType } : {}),
              ...(durationMinutes !== undefined ? { durationMinutes } : {}),
              ...(videoUrl ? { videoUrl } : {}),
              ...(sourceType ? { sourceType } : {}),
              ...(safeSources.length > 0 ? { sources: safeSources } : {}),
              ...(safePdfs.length > 0 ? { pdfFiles: safePdfs } : {}),
              ...(safeSlides.length > 0 ? { slides: safeSlides } : {}),
              ...(safeResources.length > 0 ? { resources: safeResources } : {}),
              ...(isDemo !== undefined ? { isDemo } : {}),
              importVersion: nextVersion,
              active: true,
              createdAt: existingLec?.createdAt || nowIso,
              updatedAt: nowIso,
            };

            let lecStatus: 'new' | 'update' | 'duplicate' = 'new';
            if (!existingLec) {
              counts.newLectures += 1;
              lecturesToWrite.push(nextLec);
            } else {
              const changed =
                existingLec.title !== nextLec.title ||
                (existingLec.titleBn || '') !== (nextLec.titleBn || '') ||
                (existingLec.description || '') !== (nextLec.description || '') ||
                existingLec.sortOrder !== nextLec.sortOrder ||
                existingLec.lectureNumber !== nextLec.lectureNumber ||
                existingLec.lectureType !== nextLec.lectureType ||
                existingLec.durationMinutes !== nextLec.durationMinutes ||
                (existingLec.videoUrl || '') !== (nextLec.videoUrl || '') ||
                (existingLec.sourceType || '') !== (nextLec.sourceType || '') ||
                Boolean(existingLec.isDemo) !== Boolean(nextLec.isDemo) ||
                !stableJsonEqual(existingLec.sources || [], nextLec.sources || []) ||
                !stableJsonEqual(existingLec.pdfFiles || [], nextLec.pdfFiles || []) ||
                !stableJsonEqual(existingLec.slides || [], nextLec.slides || []) ||
                !stableJsonEqual(existingLec.resources || [], nextLec.resources || []) ||
                existingLec.active !== true;
              if (changed) {
                lecStatus = 'update';
                counts.updatedLectures += 1;
                lecturesToWrite.push(nextLec);
              } else {
                lecStatus = 'duplicate';
                counts.duplicateLectures += 1;
                if (mode === 'replace') {
                  lecturesToWrite.push(nextLec);
                }
              }
            }

            previewLectures.push({
              id: resolvedLecId,
              title: lecTitle,
              ...(lecTitleBn ? { titleBn: lecTitleBn } : {}),
              sortOrder: lecSortOrder,
              lectureNumber,
              lectureType,
              status: lecStatus,
              hasVideo,
              pdfCount: safePdfs.length,
              slideCount: safeSlides.length,
              materialCount: safeResources.length,
            });
          });
        }

        previewLectures.sort((a, b) => a.sortOrder - b.sortOrder);
        previewChapters.push({
          id: resolvedChapId,
          number: chapNum,
          name: chapName,
          ...(chapNameBn ? { nameBn: chapNameBn } : {}),
          sortOrder: chapSortOrder,
          status: chapStatus,
          lectures: previewLectures,
        });
      });
    }

    previewChapters.sort((a, b) => a.number - b.number || a.sortOrder - b.sortOrder);
    previewSubjects.push({
      id: resolvedSubId,
      name: subName,
      ...(subNameBn ? { nameBn: subNameBn } : {}),
      sortOrder,
      status: subStatus,
      chapters: previewChapters,
    });
  });

  previewSubjects.sort((a, b) => a.sortOrder - b.sortOrder);

  counts.newRecords = counts.newSubjects + counts.newChapters + counts.newLectures;
  counts.updatedRecords = counts.updatedSubjects + counts.updatedChapters + counts.updatedLectures;
  counts.duplicateRecords =
    counts.duplicateSubjects + counts.duplicateChapters + counts.duplicateLectures;

  let subjectIdsToDelete: string[] = [];
  let chapterIdsToDelete: string[] = [];
  let lectureIdsToDelete: string[] = [];

  if (mode === 'replace') {
    subjectIdsToDelete = existingSubjects
      .filter((s) => !seenResolvedSubIds.has(s.id))
      .map((s) => s.id);
    chapterIdsToDelete = existingChapters
      .filter((c) => !seenResolvedChapIds.has(c.id))
      .map((c) => c.id);
    lectureIdsToDelete = existingLectures
      .filter((l) => !seenResolvedLecIds.has(l.id))
      .map((l) => l.id);
    counts.deletedRecords =
      subjectIdsToDelete.length + chapterIdsToDelete.length + lectureIdsToDelete.length;
  }

  const resultingTotals =
    mode === 'replace'
      ? {
          subjectCount: seenResolvedSubIds.size,
          chapterCount: seenResolvedChapIds.size,
          lectureCount: seenResolvedLecIds.size,
        }
      : {
          subjectCount: new Set([...existingSubjects.map((s) => s.id), ...seenResolvedSubIds]).size,
          chapterCount: new Set([...existingChapters.map((c) => c.id), ...seenResolvedChapIds]).size,
          lectureCount: new Set([...existingLectures.map((l) => l.id), ...seenResolvedLecIds]).size,
        };

  if (errors.length > 0) {
    return fail(sourceFormat);
  }

  return {
    isValid: true,
    sourceFormat,
    mode,
    errors,
    warnings,
    counts,
    subjectsToWrite,
    chaptersToWrite,
    lecturesToWrite,
    subjectIdsToDelete,
    chapterIdsToDelete,
    lectureIdsToDelete,
    previewSubjects,
    resultingTotals,
  };
}

/**
 * Exports a Central Library bundle into clean, re-importable, formatted JSON.
 */
export function exportCentralLibraryToJson(
  bundle: CentralLibraryBundle,
  options?: { includeMetadata?: boolean; nowIso?: string }
): string {
  const includeMetadata = options?.includeMetadata !== false;
  const sortedSubjects = [...bundle.subjects].sort((a, b) => a.sortOrder - b.sortOrder);

  const chaptersBySub = new Map<string, CentralLibraryChapter[]>();
  for (const ch of bundle.chapters) {
    const list = chaptersBySub.get(ch.subjectId);
    if (list) list.push(ch);
    else chaptersBySub.set(ch.subjectId, [ch]);
  }

  const lecturesByChap = new Map<string, CentralLibraryLecture[]>();
  for (const lec of bundle.lectures) {
    const list = lecturesByChap.get(lec.chapterId);
    if (list) list.push(lec);
    else lecturesByChap.set(lec.chapterId, [lec]);
  }

  const subjects = sortedSubjects.map((sub) => {
    const chaps = [...(chaptersBySub.get(sub.id) || [])].sort(
      (a, b) => a.number - b.number || a.sortOrder - b.sortOrder
    );
    return {
      ...(includeMetadata ? { id: sub.id } : {}),
      name: sub.name,
      ...(sub.nameBn ? { nameBn: sub.nameBn } : {}),
      sortOrder: sub.sortOrder,
      ...(sub.iconName && sub.iconName !== 'BookOpen' ? { iconName: sub.iconName } : {}),
      chapters: chaps.map((ch) => {
        const lecs = [...(lecturesByChap.get(ch.id) || [])].sort(
          (a, b) => a.sortOrder - b.sortOrder
        );
        return {
          ...(includeMetadata ? { id: ch.id } : {}),
          number: ch.number,
          name: ch.name,
          ...(ch.nameBn ? { nameBn: ch.nameBn } : {}),
          sortOrder: ch.sortOrder,
          ...(lecs.length > 0
            ? {
                lectures: lecs.map((lec) => ({
                  ...(includeMetadata ? { id: lec.id } : {}),
                  title: lec.title,
                  ...(lec.titleBn ? { titleBn: lec.titleBn } : {}),
                  sortOrder: lec.sortOrder,
                  ...(lec.lectureNumber !== undefined ? { lectureNumber: lec.lectureNumber } : {}),
                  ...(lec.lectureType ? { lectureType: lec.lectureType } : {}),
                  ...(lec.durationMinutes !== undefined
                    ? { durationMinutes: lec.durationMinutes }
                    : {}),
                  ...(lec.description ? { description: lec.description } : {}),
                  ...(lec.videoUrl ? { videoUrl: lec.videoUrl } : {}),
                  ...(lec.sourceType ? { sourceType: lec.sourceType } : {}),
                  ...(lec.sources && lec.sources.length > 0 ? { sources: lec.sources } : {}),
                  ...(lec.pdfFiles && lec.pdfFiles.length > 0 ? { pdfFiles: lec.pdfFiles } : {}),
                  ...(lec.slides && lec.slides.length > 0 ? { slides: lec.slides } : {}),
                  ...(lec.resources && lec.resources.length > 0
                    ? { resources: lec.resources }
                    : {}),
                  ...(lec.isDemo ? { isDemo: true } : {}),
                })),
              }
            : {}),
        };
      }),
    };
  });

  if (!includeMetadata) {
    return JSON.stringify({ subjects }, null, 2);
  }

  return JSON.stringify(
    {
      exportVersion: CENTRAL_LIBRARY_EXPORT_VERSION,
      exportDate: options?.nowIso || new Date().toISOString(),
      libraryId: bundle.library.id,
      categoryId: bundle.library.categoryId,
      categoryName: bundle.library.categoryName,
      divisionId: bundle.library.divisionId,
      divisionName: bundle.library.divisionName,
      version: bundle.library.version,
      summary: {
        totalSubjects: bundle.subjects.length,
        totalChapters: bundle.chapters.length,
        totalLectures: bundle.lectures.length,
      },
      subjects,
    },
    null,
    2
  );
}

export interface LegacyCategorySummary {
  id: string;
  name: string;
  subjectCount: number;
  chapterCount: number;
}

export function summarizeLegacyLibraryCategories(
  raw: Pick<LegacyExportRawInput, 'libraryCategories' | 'librarySubjects' | 'libraryChapters'>
): LegacyCategorySummary[] {
  const subsByCat = new Map<string, LegacyRawDoc[]>();
  for (const s of raw.librarySubjects) {
    const cid = coerceString(s.categoryId) || '__orphan__';
    const list = subsByCat.get(cid);
    if (list) list.push(s);
    else subsByCat.set(cid, [s]);
  }
  const chapsBySub = new Map<string, number>();
  for (const c of raw.libraryChapters) {
    const sid = coerceString(c.subjectId);
    if (!sid) continue;
    chapsBySub.set(sid, (chapsBySub.get(sid) || 0) + 1);
  }

  const summaries: LegacyCategorySummary[] = raw.libraryCategories.map((cat) => {
    const subs = subsByCat.get(cat.id) || [];
    const chapCount = subs.reduce((acc, s) => acc + (chapsBySub.get(s.id) || 0), 0);
    return {
      id: cat.id,
      name: coerceString(cat.name) || cat.id,
      subjectCount: subs.length,
      chapterCount: chapCount,
    };
  });

  const orphanSubs = subsByCat.get('__orphan__') || [];
  if (orphanSubs.length > 0) {
    summaries.push({
      id: '__orphan__',
      name: 'Unassigned Legacy Subjects',
      subjectCount: orphanSubs.length,
      chapterCount: orphanSubs.reduce((acc, s) => acc + (chapsBySub.get(s.id) || 0), 0),
    });
  }

  return summaries;
}

/**
 * Converts real read-only legacy `chapterLibrary*` collections into a clean,
 * copyable canonical `{ subjects: [...] }` JSON string for preview, backup copy,
 * and safe migration into `SSC 27 → Science` (or any target Category/Division).
 */
export function convertLegacyLibraryToCentralJson(
  raw: Pick<LegacyExportRawInput, 'libraryCategories' | 'librarySubjects' | 'libraryChapters'>,
  options?: {
    selectedLegacyCategoryIds?: ReadonlyArray<string>;
    targetLabel?: string;
    includeMetadata?: boolean;
  }
): {
  json: string;
  subjectCount: number;
  chapterCount: number;
  legacyCategoryCount: number;
} {
  const filterSet =
    options?.selectedLegacyCategoryIds && options.selectedLegacyCategoryIds.length > 0
      ? new Set(options.selectedLegacyCategoryIds)
      : null;

  const filteredSubjects = raw.librarySubjects.filter((s) => {
    if (!filterSet) return true;
    const cid = coerceString(s.categoryId) || '__orphan__';
    return filterSet.has(cid);
  });
  const allowedSubIds = new Set(filteredSubjects.map((s) => s.id));
  const filteredChapters = raw.libraryChapters.filter((c) =>
    allowedSubIds.has(coerceString(c.subjectId))
  );

  const flat = buildSubjectsFromFlatLegacyCollections({
    chapterLibraryCategories: raw.libraryCategories,
    chapterLibrarySubjects: filteredSubjects,
    chapterLibraryChapters: filteredChapters,
  });
  const merged = mergeLegacyCategorySubjects(flat);

  let chapterCount = 0;
  const subjects = merged.map((sub, idx) => {
    const rawChaps = Array.isArray(sub.chapters) ? sub.chapters : [];
    const seenNums = new Set<number>();
    const chapters: Array<{ number: number; name: string; sortOrder: number; legacyId?: string }> = [];

    for (let i = 0; i < rawChaps.length; i++) {
      const ch = rawChaps[i];
      if (!isPlainObject(ch)) continue;
      const name = normalizeUnicodeComparisonText(coerceString(ch.name ?? ch.title));
      if (!name) continue;
      let num = coerceChapterNumber(ch.number) ?? i + 1;
      while (seenNums.has(num)) num += 1;
      seenNums.add(num);
      chapters.push({
        number: num,
        name,
        sortOrder: num,
      });
    }
    chapters.sort((a, b) => a.number - b.number);
    chapterCount += chapters.length;
    return {
      name: normalizeUnicodeComparisonText(coerceString(sub.name)) || `Subject ${idx + 1}`,
      sortOrder: coerceOrder(sub.sortOrder, idx + 1),
      chapters,
    };
  });

  const payload =
    options?.includeMetadata === false
      ? { subjects }
      : {
          exportVersion: CENTRAL_LIBRARY_EXPORT_VERSION,
          exportDate: new Date().toISOString(),
          source: 'legacy_chapter_library_migration',
          ...(options?.targetLabel ? { targetLibrary: options.targetLabel } : {}),
          summary: {
            totalSubjects: subjects.length,
            totalChapters: chapterCount,
            totalLectures: 0,
          },
          subjects,
        };

  return {
    json: JSON.stringify(payload, null, 2),
    subjectCount: subjects.length,
    chapterCount,
    legacyCategoryCount: filterSet ? filterSet.size : raw.libraryCategories.length,
  };
}

export function generateCentralLibrarySampleJson(): string {
  return JSON.stringify(
    {
      subjects: [
        {
          name: 'Physics',
          nameBn: 'পদার্থবিজ্ঞান',
          sortOrder: 1,
          chapters: [
            {
              number: 1,
              name: 'ভৌত রাশি ও পরিমাপ',
              lectures: [
                {
                  title: 'Lecture 01: পরিমাপ ও একক',
                  sortOrder: 1,
                  lectureNumber: 1,
                },
              ],
            },
            {
              number: 2,
              name: 'গতি',
            },
            {
              number: 3,
              name: 'বল',
            },
          ],
        },
        {
          name: 'Chemistry',
          nameBn: 'রসায়ন',
          sortOrder: 2,
          chapters: [
            { number: 1, name: 'রসায়নের ধারণা' },
            { number: 2, name: 'পদার্থের অবস্থা' },
          ],
        },
      ],
    },
    null,
    2
  );
}
