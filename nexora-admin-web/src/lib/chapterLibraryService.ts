import {
  collection,
  doc,
  onSnapshot,
  setDoc,
  deleteDoc,
  writeBatch,
  type FirestoreError,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  ChapterLibraryCategory,
  ChapterLibrarySubject,
  ChapterLibraryChapter,
} from '../types';
import {
  ExistingChapterLibraryData,
  ParsedChapterLibraryResult,
  normalizeLibraryName,
  buildDeterministicCategoryId,
  buildDeterministicSubjectId,
  buildDeterministicChapterId,
  parseAndValidateChapterLibraryJson,
} from './chapterLibraryParser';
import { handleFirestoreError, OperationType, sanitizeFirestoreData } from './firestoreUtils';

export const CHAPTER_LIBRARY_CATEGORIES_COLLECTION = 'chapterLibraryCategories';
export const CHAPTER_LIBRARY_SUBJECTS_COLLECTION = 'chapterLibrarySubjects';
export const CHAPTER_LIBRARY_CHAPTERS_COLLECTION = 'chapterLibraryChapters';

const BATCH_LIMIT = 350;

export function subscribeChapterLibrary(
  onData: (data: ExistingChapterLibraryData) => void,
  onError?: (error: FirestoreError | Error) => void
): () => void {
  const state: ExistingChapterLibraryData = {
    categories: [],
    subjects: [],
    chapters: [],
  };

  const emit = () => {
    onData({
      categories: [...state.categories].sort((a, b) => {
        const oA = typeof a.order === 'number' ? a.order : 9999;
        const oB = typeof b.order === 'number' ? b.order : 9999;
        return oA !== oB ? oA - oB : a.name.localeCompare(b.name);
      }),
      subjects: [...state.subjects].sort((a, b) => {
        const oA = typeof a.order === 'number' ? a.order : 9999;
        const oB = typeof b.order === 'number' ? b.order : 9999;
        return oA !== oB ? oA - oB : a.name.localeCompare(b.name);
      }),
      chapters: [...state.chapters].sort((a, b) =>
        a.number !== b.number ? a.number - b.number : a.name.localeCompare(b.name)
      ),
    });
  };

  const unsubCategories = onSnapshot(
    collection(db, CHAPTER_LIBRARY_CATEGORIES_COLLECTION),
    (snapshot) => {
      state.categories = snapshot.docs.map((d) => ({
        ...(d.data() as ChapterLibraryCategory),
        id: d.id,
      }));
      emit();
    },
    (err) => {
      console.warn('[ChapterLibrary] Categories subscription notice:', err);
      onError?.(err);
    }
  );

  const unsubSubjects = onSnapshot(
    collection(db, CHAPTER_LIBRARY_SUBJECTS_COLLECTION),
    (snapshot) => {
      state.subjects = snapshot.docs.map((d) => ({
        ...(d.data() as ChapterLibrarySubject),
        id: d.id,
      }));
      emit();
    },
    (err) => {
      console.warn('[ChapterLibrary] Subjects subscription notice:', err);
      onError?.(err);
    }
  );

  const unsubChapters = onSnapshot(
    collection(db, CHAPTER_LIBRARY_CHAPTERS_COLLECTION),
    (snapshot) => {
      state.chapters = snapshot.docs.map((d) => ({
        ...(d.data() as ChapterLibraryChapter),
        id: d.id,
      }));
      emit();
    },
    (err) => {
      console.warn('[ChapterLibrary] Chapters subscription notice:', err);
      onError?.(err);
    }
  );

  return () => {
    unsubCategories();
    unsubSubjects();
    unsubChapters();
  };
}

export async function importChapterLibraryEntries(
  parsed: ParsedChapterLibraryResult,
  adminEmail = 'Admin'
): Promise<{ createdCategories: number; createdSubjects: number; createdChapters: number }> {
  if (!parsed.isValid) {
    throw new Error('Cannot import invalid Chapter Library JSON payload.');
  }

  const nowIso = new Date().toISOString();
  const operations: Array<{ collectionName: string; id: string; payload: Record<string, any> }> = [];

  parsed.categoriesToCreate.forEach((cat) => {
    operations.push({
      collectionName: CHAPTER_LIBRARY_CATEGORIES_COLLECTION,
      id: cat.id,
      payload: sanitizeFirestoreData({
        ...cat,
        createdAt: cat.createdAt || nowIso,
        updatedAt: nowIso,
        createdBy: (cat.createdBy || adminEmail || 'Admin').slice(0, 160),
      }),
    });
    // Also sync to main course categories collection so it appears as a course category
    operations.push({
      collectionName: 'categories',
      id: cat.id,
      payload: sanitizeFirestoreData({
        id: cat.id,
        slug: cat.id,
        nameEn: cat.name,
        nameBn: cat.name,
        description: 'Auto-synced from Chapter Library',
        descriptionBn: 'চ্যাপ্টার লাইব্রেরি থেকে স্বয়ংক্রিয়ভাবে যুক্ত ক্যাটাগরি',
        icon: 'FolderTree',
        color: '#3b82f6',
        displayOrder: cat.order || 1,
        createdAt: cat.createdAt || nowIso,
        updatedAt: nowIso,
      }),
    });
  });

  parsed.subjectsToCreate.forEach((sub) => {
    operations.push({
      collectionName: CHAPTER_LIBRARY_SUBJECTS_COLLECTION,
      id: sub.id,
      payload: sanitizeFirestoreData({
        ...sub,
        createdAt: sub.createdAt || nowIso,
        updatedAt: nowIso,
        createdBy: (sub.createdBy || adminEmail || 'Admin').slice(0, 160),
      }),
    });
  });

  parsed.chaptersToCreate.forEach((chap) => {
    operations.push({
      collectionName: CHAPTER_LIBRARY_CHAPTERS_COLLECTION,
      id: chap.id,
      payload: sanitizeFirestoreData({
        ...chap,
        createdAt: chap.createdAt || nowIso,
        updatedAt: nowIso,
        createdBy: (chap.createdBy || adminEmail || 'Admin').slice(0, 160),
      }),
    });
  });

  try {
    for (let i = 0; i < operations.length; i += BATCH_LIMIT) {
      const chunk = operations.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      chunk.forEach((op) => {
        batch.set(doc(db, op.collectionName, op.id), op.payload, { merge: true });
      });
      await batch.commit();
    }

    return {
      createdCategories: parsed.categoriesToCreate.length,
      createdSubjects: parsed.subjectsToCreate.length,
      createdChapters: parsed.chaptersToCreate.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'chapterLibrary/*');
  }
}

export async function upsertLibraryCategory(params: {
  id?: string;
  name: string;
  order?: number;
  createdAt?: string;
  createdBy?: string;
}): Promise<ChapterLibraryCategory> {
  const cleanName = (params.name || '').trim().replace(/\s+/g, ' ');
  if (!cleanName) throw new Error('Category name is required.');
  if (cleanName.length > 160) throw new Error('Category name must be 160 characters or fewer.');

  const norm = normalizeLibraryName(cleanName);
  const id = (params.id || buildDeterministicCategoryId(cleanName)).trim();
  const nowIso = new Date().toISOString();

  const record: ChapterLibraryCategory = {
    id,
    name: cleanName,
    normalizedName: norm,
    order: typeof params.order === 'number' && !isNaN(params.order) ? Math.max(0, Math.floor(params.order)) : 1,
    createdAt: params.createdAt || nowIso,
    updatedAt: nowIso,
    createdBy: (params.createdBy || 'Admin').slice(0, 160),
  };

  try {
    await setDoc(
      doc(db, CHAPTER_LIBRARY_CATEGORIES_COLLECTION, id),
      sanitizeFirestoreData(record),
      { merge: true }
    );
    // Also sync to main course categories collection
    await setDoc(
      doc(db, 'categories', id),
      sanitizeFirestoreData({
        id,
        slug: id,
        nameEn: cleanName,
        nameBn: cleanName,
        description: 'Auto-synced from Chapter Library',
        descriptionBn: 'চ্যাপ্টার লাইব্রেরি থেকে স্বয়ংক্রিয়ভাবে যুক্ত ক্যাটাগরি',
        icon: 'FolderTree',
        color: '#3b82f6',
        displayOrder: record.order,
        createdAt: record.createdAt,
        updatedAt: nowIso,
      }),
      { merge: true }
    );
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${CHAPTER_LIBRARY_CATEGORIES_COLLECTION}/${id}`);
  }
}

export async function deleteLibraryCategory(
  categoryId: string,
  allSubjects: ChapterLibrarySubject[],
  allChapters: ChapterLibraryChapter[]
): Promise<void> {
  const cleanId = (categoryId || '').trim();
  if (!cleanId) return;

  const childSubjects = allSubjects.filter((s) => s.categoryId === cleanId);
  const childChapters = allChapters.filter((ch) => ch.categoryId === cleanId);

  const refs = [
    ...childChapters.map((ch) => doc(db, CHAPTER_LIBRARY_CHAPTERS_COLLECTION, ch.id)),
    ...childSubjects.map((s) => doc(db, CHAPTER_LIBRARY_SUBJECTS_COLLECTION, s.id)),
    doc(db, CHAPTER_LIBRARY_CATEGORIES_COLLECTION, cleanId),
  ];

  try {
    for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
      const chunk = refs.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      chunk.forEach((ref) => batch.delete(ref));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${CHAPTER_LIBRARY_CATEGORIES_COLLECTION}/${cleanId}`);
  }
}

export async function upsertLibrarySubject(params: {
  id?: string;
  categoryId: string;
  name: string;
  order?: number;
  createdAt?: string;
  createdBy?: string;
}): Promise<ChapterLibrarySubject> {
  const cleanCategoryId = (params.categoryId || '').trim();
  const cleanName = (params.name || '').trim().replace(/\s+/g, ' ');
  if (!cleanCategoryId) throw new Error('Category ID is required.');
  if (!cleanName) throw new Error('Subject name is required.');
  if (cleanName.length > 160) throw new Error('Subject name must be 160 characters or fewer.');

  const norm = normalizeLibraryName(cleanName);
  const id = (params.id || buildDeterministicSubjectId(cleanCategoryId, cleanName)).trim();
  const nowIso = new Date().toISOString();

  const record: ChapterLibrarySubject = {
    id,
    categoryId: cleanCategoryId,
    name: cleanName,
    normalizedName: norm,
    order: typeof params.order === 'number' && !isNaN(params.order) ? Math.max(0, Math.floor(params.order)) : 1,
    createdAt: params.createdAt || nowIso,
    updatedAt: nowIso,
    createdBy: (params.createdBy || 'Admin').slice(0, 160),
  };

  try {
    await setDoc(
      doc(db, CHAPTER_LIBRARY_SUBJECTS_COLLECTION, id),
      sanitizeFirestoreData(record),
      { merge: true }
    );
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${CHAPTER_LIBRARY_SUBJECTS_COLLECTION}/${id}`);
  }
}

export async function deleteLibrarySubject(
  subjectId: string,
  allChapters: ChapterLibraryChapter[]
): Promise<void> {
  const cleanId = (subjectId || '').trim();
  if (!cleanId) return;

  const childChapters = allChapters.filter((ch) => ch.subjectId === cleanId);
  const refs = [
    ...childChapters.map((ch) => doc(db, CHAPTER_LIBRARY_CHAPTERS_COLLECTION, ch.id)),
    doc(db, CHAPTER_LIBRARY_SUBJECTS_COLLECTION, cleanId),
  ];

  try {
    for (let i = 0; i < refs.length; i += BATCH_LIMIT) {
      const chunk = refs.slice(i, i + BATCH_LIMIT);
      const batch = writeBatch(db);
      chunk.forEach((ref) => batch.delete(ref));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${CHAPTER_LIBRARY_SUBJECTS_COLLECTION}/${cleanId}`);
  }
}

export async function upsertLibraryChapter(params: {
  id?: string;
  categoryId: string;
  subjectId: string;
  number: number;
  name: string;
  createdAt?: string;
  createdBy?: string;
}): Promise<ChapterLibraryChapter> {
  const cleanCategoryId = (params.categoryId || '').trim();
  const cleanSubjectId = (params.subjectId || '').trim();
  const cleanName = (params.name || '').trim().replace(/\s+/g, ' ');
  const safeNum = Math.max(1, Math.min(10000, Math.floor(Number(params.number) || 1)));

  if (!cleanCategoryId || !cleanSubjectId) {
    throw new Error('Category ID and Subject ID are required.');
  }
  if (!cleanName) throw new Error('Chapter name is required.');
  if (cleanName.length > 240) throw new Error('Chapter name must be 240 characters or fewer.');

  const norm = normalizeLibraryName(cleanName);
  const id = (
    params.id || buildDeterministicChapterId(cleanCategoryId, cleanSubjectId, safeNum, cleanName)
  ).trim();
  const nowIso = new Date().toISOString();

  const record: ChapterLibraryChapter = {
    id,
    categoryId: cleanCategoryId,
    subjectId: cleanSubjectId,
    number: safeNum,
    name: cleanName,
    normalizedName: norm,
    createdAt: params.createdAt || nowIso,
    updatedAt: nowIso,
    createdBy: (params.createdBy || 'Admin').slice(0, 160),
  };

  try {
    await setDoc(
      doc(db, CHAPTER_LIBRARY_CHAPTERS_COLLECTION, id),
      sanitizeFirestoreData(record),
      { merge: true }
    );
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${CHAPTER_LIBRARY_CHAPTERS_COLLECTION}/${id}`);
  }
}

export async function deleteLibraryChapter(chapterId: string): Promise<void> {
  const cleanId = (chapterId || '').trim();
  if (!cleanId) return;
  try {
    await deleteDoc(doc(db, CHAPTER_LIBRARY_CHAPTERS_COLLECTION, cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${CHAPTER_LIBRARY_CHAPTERS_COLLECTION}/${cleanId}`);
  }
}

export async function saveManualHierarchyToLibrary(params: {
  categoryName: string;
  subjectName: string;
  chapters: Array<{ number: number; name: string }>;
  existingLibrary: ExistingChapterLibraryData;
  adminEmail?: string;
}): Promise<{ createdCategories: number; createdSubjects: number; createdChapters: number }> {
  const cleanCat = (params.categoryName || '').trim();
  const cleanSub = (params.subjectName || '').trim();
  if (!cleanCat || !cleanSub || params.chapters.length === 0) {
    return { createdCategories: 0, createdSubjects: 0, createdChapters: 0 };
  }

  const payload = JSON.stringify({
    categories: [
      {
        name: cleanCat,
        subjects: [
          {
            name: cleanSub,
            chapters: params.chapters.map((ch, idx) => ({
              number: Math.max(1, Math.floor(Number(ch.number) || idx + 1)),
              name: (ch.name || '').trim(),
            })),
          },
        ],
      },
    ],
  });

  const parsed = parseAndValidateChapterLibraryJson(
    payload,
    params.existingLibrary,
    params.adminEmail || 'Admin'
  );
  if (!parsed.isValid) {
    return { createdCategories: 0, createdSubjects: 0, createdChapters: 0 };
  }

  return importChapterLibraryEntries(parsed, params.adminEmail || 'Admin');
}
