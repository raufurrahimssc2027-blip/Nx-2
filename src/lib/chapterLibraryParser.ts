import {
  ChapterLibraryCategory,
  ChapterLibrarySubject,
  ChapterLibraryChapter,
} from '../types';

export interface ChapterLibraryExportChapter {
  number: number;
  name: string;
}

export interface ChapterLibraryExportSubject {
  name: string;
  chapters: ChapterLibraryExportChapter[];
}

export interface ChapterLibraryExportCategory {
  name: string;
  subjects: ChapterLibraryExportSubject[];
}

export interface ChapterLibraryExportDocument {
  categories: ChapterLibraryExportCategory[];
}

export interface ExistingChapterLibraryData {
  categories: ChapterLibraryCategory[];
  subjects: ChapterLibrarySubject[];
  chapters: ChapterLibraryChapter[];
}

export interface ParsedChapterLibraryDuplicateItem {
  level: 'category' | 'subject' | 'chapter';
  path: string;
  label: string;
  reason: string;
}

export interface ParsedChapterLibraryValidationError {
  path: string;
  message: string;
}

export interface ParsedChapterLibraryResult {
  isValid: boolean;
  errors: ParsedChapterLibraryValidationError[];
  duplicates: ParsedChapterLibraryDuplicateItem[];
  categoriesToCreate: ChapterLibraryCategory[];
  subjectsToCreate: ChapterLibrarySubject[];
  chaptersToCreate: ChapterLibraryChapter[];
  counts: {
    totalCategories: number;
    newCategories: number;
    duplicateCategories: number;
    totalSubjects: number;
    newSubjects: number;
    duplicateSubjects: number;
    totalChapters: number;
    newChapters: number;
    duplicateChapters: number;
  };
}

export const SAMPLE_CHAPTER_LIBRARY_JSON: ChapterLibraryExportDocument = {
  categories: [
    {
      name: 'HSC Science',
      subjects: [
        {
          name: 'Physics 1st Paper',
          chapters: [
            { number: 1, name: 'ভৌত জগৎ ও পরিমাপ' },
            { number: 2, name: 'ভেক্টর' },
            { number: 3, name: 'গতিবিদ্যা' },
            { number: 4, name: 'নিউটনিয়ান বলবিদ্যা' },
            { number: 5, name: 'কাজ, শক্তি ও ক্ষমতা' },
          ],
        },
        {
          name: 'Chemistry 1st Paper',
          chapters: [
            { number: 1, name: 'ল্যাবরেটরির নিরাপদ ব্যবহার' },
            { number: 2, name: 'গুণগত রসায়ন' },
            { number: 3, name: 'মৌলের পর্যায়বৃত্ত ধর্ম ও রাসায়নিক বন্ধন' },
          ],
        },
      ],
    },
    {
      name: 'SSC Science',
      subjects: [
        {
          name: 'Higher Mathematics',
          chapters: [
            { number: 1, name: 'সেট ও ফাংশন' },
            { number: 2, name: 'বীজগাণিতিক রাশি' },
            { number: 3, name: 'জ্যামিতি' },
          ],
        },
      ],
    },
  ],
};

export function generateSampleChapterLibraryJson(): string {
  return JSON.stringify(SAMPLE_CHAPTER_LIBRARY_JSON, null, 2);
}

export function normalizeLibraryName(value: string): string {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function fnv1aHex(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function toAsciiSafeSlug(value: string, maxLen = 28): string {
  const cleaned = String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return 'item';
  return cleaned.slice(0, maxLen);
}

/**
 * Generates deterministic Firestore-rule-compliant IDs matching ^[a-zA-Z0-9_-]+$
 */
export function buildDeterministicCategoryId(categoryName: string): string {
  const norm = normalizeLibraryName(categoryName);
  return `clib_cat_${toAsciiSafeSlug(norm)}_${fnv1aHex(norm)}`;
}

export function buildDeterministicSubjectId(categoryId: string, subjectName: string): string {
  const norm = normalizeLibraryName(subjectName);
  return `clib_sub_${toAsciiSafeSlug(norm)}_${fnv1aHex(`${categoryId}::${norm}`)}`;
}

export function buildDeterministicChapterId(
  categoryId: string,
  subjectId: string,
  chapterNumber: number,
  chapterName: string
): string {
  const norm = normalizeLibraryName(chapterName);
  const safeNum = Math.max(1, Math.floor(Number(chapterNumber) || 1));
  return `clib_chap_${safeNum}_${toAsciiSafeSlug(norm, 20)}_${fnv1aHex(`${categoryId}::${subjectId}::${safeNum}::${norm}`)}`;
}

export function parseAndValidateChapterLibraryJson(
  rawJsonText: string,
  existingLibrary: ExistingChapterLibraryData = { categories: [], subjects: [], chapters: [] },
  createdBy = 'Admin'
): ParsedChapterLibraryResult {
  const errors: ParsedChapterLibraryValidationError[] = [];
  const duplicates: ParsedChapterLibraryDuplicateItem[] = [];
  const categoriesToCreate: ChapterLibraryCategory[] = [];
  const subjectsToCreate: ChapterLibrarySubject[] = [];
  const chaptersToCreate: ChapterLibraryChapter[] = [];

  const counts = {
    totalCategories: 0,
    newCategories: 0,
    duplicateCategories: 0,
    totalSubjects: 0,
    newSubjects: 0,
    duplicateSubjects: 0,
    totalChapters: 0,
    newChapters: 0,
    duplicateChapters: 0,
  };

  if (!rawJsonText || typeof rawJsonText !== 'string' || !rawJsonText.trim()) {
    return {
      isValid: false,
      errors: [{ path: '$', message: 'JSON content cannot be empty.' }],
      duplicates,
      categoriesToCreate,
      subjectsToCreate,
      chaptersToCreate,
      counts,
    };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch (err: any) {
    return {
      isValid: false,
      errors: [
        {
          path: '$',
          message: `Invalid JSON syntax: ${err?.message || 'Unable to parse JSON.'}`,
        },
      ],
      duplicates,
      categoriesToCreate,
      subjectsToCreate,
      chaptersToCreate,
      counts,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      isValid: false,
      errors: [{ path: '$', message: 'Root JSON value must be an object containing a "categories" array.' }],
      duplicates,
      categoriesToCreate,
      subjectsToCreate,
      chaptersToCreate,
      counts,
    };
  }

  if (!Array.isArray(parsed.categories) || parsed.categories.length === 0) {
    return {
      isValid: false,
      errors: [{ path: '$.categories', message: '"categories" must be a non-empty array.' }],
      duplicates,
      categoriesToCreate,
      subjectsToCreate,
      chaptersToCreate,
      counts,
    };
  }

  const nowIso = new Date().toISOString();

  // Build quick lookup maps from existing library
  const existingCategoryByNorm = new Map<string, ChapterLibraryCategory>();
  existingLibrary.categories.forEach((cat) => {
    existingCategoryByNorm.set(normalizeLibraryName(cat.normalizedName || cat.name), cat);
  });

  const existingSubjectByCatAndNorm = new Map<string, ChapterLibrarySubject>();
  existingLibrary.subjects.forEach((sub) => {
    const key = `${sub.categoryId}::${normalizeLibraryName(sub.normalizedName || sub.name)}`;
    existingSubjectByCatAndNorm.set(key, sub);
  });

  const existingChapterNameKeys = new Set<string>();
  const existingChapterNumKeys = new Set<string>();
  existingLibrary.chapters.forEach((ch) => {
    existingChapterNameKeys.add(`${ch.categoryId}::${ch.subjectId}::${normalizeLibraryName(ch.normalizedName || ch.name)}`);
    existingChapterNumKeys.add(`${ch.categoryId}::${ch.subjectId}::num_${ch.number}`);
  });

  // Track entries within the imported JSON batch itself
  const batchCategoryMap = new Map<string, ChapterLibraryCategory>();
  const batchSubjectMap = new Map<string, ChapterLibrarySubject>();
  const batchChapterNameKeys = new Set<string>();
  const batchChapterNumKeys = new Set<string>();

  let nextCategoryOrder =
    existingLibrary.categories.reduce((max, c) => Math.max(max, Number(c.order) || 0), 0) + 1;

  parsed.categories.forEach((rawCat: any, catIdx: number) => {
    const catPath = `categories[${catIdx}]`;
    if (!rawCat || typeof rawCat !== 'object' || Array.isArray(rawCat)) {
      errors.push({ path: catPath, message: 'Category entry must be an object.' });
      return;
    }

    const catName = typeof rawCat.name === 'string' ? rawCat.name.trim().replace(/\s+/g, ' ') : '';
    if (!catName) {
      errors.push({ path: `${catPath}.name`, message: 'Category "name" must be a non-empty string.' });
      return;
    }
    if (catName.length > 160) {
      errors.push({ path: `${catPath}.name`, message: 'Category "name" exceeds 160 characters.' });
      return;
    }

    if (!Array.isArray(rawCat.subjects)) {
      errors.push({ path: `${catPath}.subjects`, message: '"subjects" must be an array.' });
      return;
    }

    counts.totalCategories += 1;
    const catNorm = normalizeLibraryName(catName);

    let resolvedCategory: ChapterLibraryCategory | undefined =
      existingCategoryByNorm.get(catNorm) || batchCategoryMap.get(catNorm);

    if (resolvedCategory) {
      counts.duplicateCategories += 1;
      duplicates.push({
        level: 'category',
        path: catPath,
        label: catName,
        reason: existingCategoryByNorm.has(catNorm)
          ? 'Already exists in library (new subjects/chapters will merge safely)'
          : 'Duplicate category entry within JSON file',
      });
    } else {
      const catId = buildDeterministicCategoryId(catName);
      resolvedCategory = {
        id: catId,
        name: catName,
        normalizedName: catNorm,
        order: nextCategoryOrder++,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: createdBy.slice(0, 160),
      };
      batchCategoryMap.set(catNorm, resolvedCategory);
      categoriesToCreate.push(resolvedCategory);
      counts.newCategories += 1;
    }

    const existingSubjectsInCat = existingLibrary.subjects.filter(
      (s) => s.categoryId === resolvedCategory!.id
    );
    let nextSubjectOrder =
      existingSubjectsInCat.reduce((max, s) => Math.max(max, Number(s.order) || 0), 0) + 1;

    rawCat.subjects.forEach((rawSub: any, subIdx: number) => {
      const subPath = `${catPath}.subjects[${subIdx}]`;
      if (!rawSub || typeof rawSub !== 'object' || Array.isArray(rawSub)) {
        errors.push({ path: subPath, message: 'Subject entry must be an object.' });
        return;
      }

      const subName = typeof rawSub.name === 'string' ? rawSub.name.trim().replace(/\s+/g, ' ') : '';
      if (!subName) {
        errors.push({ path: `${subPath}.name`, message: 'Subject "name" must be a non-empty string.' });
        return;
      }
      if (subName.length > 160) {
        errors.push({ path: `${subPath}.name`, message: 'Subject "name" exceeds 160 characters.' });
        return;
      }

      if (!Array.isArray(rawSub.chapters)) {
        errors.push({ path: `${subPath}.chapters`, message: '"chapters" must be an array.' });
        return;
      }

      counts.totalSubjects += 1;
      const subNorm = normalizeLibraryName(subName);
      const subLookupKey = `${resolvedCategory!.id}::${subNorm}`;

      let resolvedSubject: ChapterLibrarySubject | undefined =
        existingSubjectByCatAndNorm.get(subLookupKey) || batchSubjectMap.get(subLookupKey);

      if (resolvedSubject) {
        counts.duplicateSubjects += 1;
        duplicates.push({
          level: 'subject',
          path: subPath,
          label: `${catName} -> ${subName}`,
          reason: existingSubjectByCatAndNorm.has(subLookupKey)
            ? 'Already exists under this category (new chapters will merge safely)'
            : 'Duplicate subject entry within JSON file',
        });
      } else {
        const subId = buildDeterministicSubjectId(resolvedCategory!.id, subName);
        resolvedSubject = {
          id: subId,
          categoryId: resolvedCategory!.id,
          name: subName,
          normalizedName: subNorm,
          order: nextSubjectOrder++,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: createdBy.slice(0, 160),
        };
        batchSubjectMap.set(subLookupKey, resolvedSubject);
        subjectsToCreate.push(resolvedSubject);
        counts.newSubjects += 1;
      }

      rawSub.chapters.forEach((rawChap: any, chapIdx: number) => {
        const chapPath = `${subPath}.chapters[${chapIdx}]`;
        if (!rawChap || typeof rawChap !== 'object' || Array.isArray(rawChap)) {
          errors.push({ path: chapPath, message: 'Chapter entry must be an object with "number" and "name".' });
          return;
        }

        const parsedNum = Number(rawChap.number);
        if (!Number.isFinite(parsedNum) || parsedNum <= 0 || parsedNum > 10000) {
          errors.push({
            path: `${chapPath}.number`,
            message: 'Chapter "number" must be a positive number between 1 and 10000.',
          });
          return;
        }

        const chapName = typeof rawChap.name === 'string' ? rawChap.name.trim().replace(/\s+/g, ' ') : '';
        if (!chapName) {
          errors.push({ path: `${chapPath}.name`, message: 'Chapter "name" must be a non-empty string.' });
          return;
        }
        if (chapName.length > 240) {
          errors.push({ path: `${chapPath}.name`, message: 'Chapter "name" exceeds 240 characters.' });
          return;
        }

        counts.totalChapters += 1;
        const chapNumber = Math.floor(parsedNum);
        const chapNorm = normalizeLibraryName(chapName);
        const nameKey = `${resolvedCategory!.id}::${resolvedSubject!.id}::${chapNorm}`;
        const numKey = `${resolvedCategory!.id}::${resolvedSubject!.id}::num_${chapNumber}`;

        const existsInLibrary =
          existingChapterNameKeys.has(nameKey) || existingChapterNumKeys.has(numKey);
        const existsInBatch =
          batchChapterNameKeys.has(nameKey) || batchChapterNumKeys.has(numKey);

        if (existsInLibrary || existsInBatch) {
          counts.duplicateChapters += 1;
          duplicates.push({
            level: 'chapter',
            path: chapPath,
            label: `${catName} -> ${subName} -> Ch ${chapNumber}: ${chapName}`,
            reason: existsInLibrary
              ? 'Already exists in library (chapter number or name conflict skipped safely)'
              : 'Duplicate chapter number or name within JSON file',
          });
          return;
        }

        batchChapterNameKeys.add(nameKey);
        batchChapterNumKeys.add(numKey);

        const chapId = buildDeterministicChapterId(
          resolvedCategory!.id,
          resolvedSubject!.id,
          chapNumber,
          chapName
        );

        chaptersToCreate.push({
          id: chapId,
          categoryId: resolvedCategory!.id,
          subjectId: resolvedSubject!.id,
          number: chapNumber,
          name: chapName,
          normalizedName: chapNorm,
          createdAt: nowIso,
          updatedAt: nowIso,
          createdBy: createdBy.slice(0, 160),
        });
        counts.newChapters += 1;
      });
    });
  });

  return {
    isValid: errors.length === 0,
    errors,
    duplicates,
    categoriesToCreate,
    subjectsToCreate,
    chaptersToCreate,
    counts,
  };
}

export function exportChapterLibraryToJson(data: ExistingChapterLibraryData): string {
  const sortedCategories = [...data.categories].sort((a, b) => {
    const oA = typeof a.order === 'number' ? a.order : 9999;
    const oB = typeof b.order === 'number' ? b.order : 9999;
    return oA !== oB ? oA - oB : a.name.localeCompare(b.name);
  });

  const exportDoc: ChapterLibraryExportDocument = {
    categories: sortedCategories.map((cat) => {
      const catSubjects = data.subjects
        .filter((s) => s.categoryId === cat.id)
        .sort((a, b) => {
          const oA = typeof a.order === 'number' ? a.order : 9999;
          const oB = typeof b.order === 'number' ? b.order : 9999;
          return oA !== oB ? oA - oB : a.name.localeCompare(b.name);
        });

      return {
        name: cat.name,
        subjects: catSubjects.map((sub) => {
          const subChapters = data.chapters
            .filter((ch) => ch.categoryId === cat.id && ch.subjectId === sub.id)
            .sort((a, b) => (a.number !== b.number ? a.number - b.number : a.name.localeCompare(b.name)));

          return {
            name: sub.name,
            chapters: subChapters.map((ch) => ({
              number: ch.number,
              name: ch.name,
            })),
          };
        }),
      };
    }),
  };

  return JSON.stringify(exportDoc, null, 2);
}
