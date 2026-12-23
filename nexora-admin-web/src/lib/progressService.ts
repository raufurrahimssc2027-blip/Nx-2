import {
  collection,
  doc,
  setDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import type { Course, ClassItem, ClassSlide } from '../types';

export interface StudentProgressItem {
  id: string; // Deterministic ID: class_courseId_chapterId_classId or slide_...
  studentId: string;
  courseId: string;
  chapterId: string;
  classId: string;
  slideId?: string;
  type: 'class' | 'slide';
  isCompleted: boolean;
  completedAt: string | null;
  updatedAt?: any;
}

export interface LocalProgressCache {
  studentId: string;
  completedClassIds: string[];
  completedSlideIds: string[];
  records: Record<string, StudentProgressItem>;
  updatedAt: number;
}

const STORAGE_PREFIX = 'nexora_progress_v2_';

/**
 * Sanitize string for clean, valid Firestore doc ID: alphanumeric, underscores, hyphens
 */
export function sanitizeProgressKey(str: string): string {
  const cleaned = String(str || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || 'general';
}

/**
 * Deterministic Doc ID for a Class/Lecture progress record
 * e.g. class_course123_chapter456_lec789
 */
export function buildClassProgressDocId(
  courseId: string,
  chapterId: string,
  classId: string
): string {
  return `class_${sanitizeProgressKey(courseId)}_${sanitizeProgressKey(chapterId)}_${sanitizeProgressKey(classId)}`;
}

/**
 * Deterministic Doc ID for a Slide progress record
 * e.g. slide_course123_chapter456_lec789_slide001
 */
export function buildSlideProgressDocId(
  courseId: string,
  chapterId: string,
  classId: string,
  slideId: string
): string {
  return `slide_${sanitizeProgressKey(courseId)}_${sanitizeProgressKey(chapterId)}_${sanitizeProgressKey(classId)}_${sanitizeProgressKey(slideId)}`;
}

/**
 * Find class hierarchy (courseId, subjectId, chapterId, and ClassItem) from courses state
 */
export function findClassMetadata(
  classId: string,
  courses: Course[]
): { courseId: string; subjectId: string; chapterId: string; classItem: ClassItem | null } {
  if (!classId || !Array.isArray(courses)) {
    return { courseId: '', subjectId: '', chapterId: '', classItem: null };
  }

  for (const course of courses) {
    for (const subject of course.subjects || []) {
      // Check inside subject.chapters
      for (const chapter of subject.chapters || []) {
        const found = (chapter.lectures || chapter.classes || []).find((c) => c.id === classId);
        if (found) {
          return {
            courseId: course.id,
            subjectId: subject.id,
            chapterId: chapter.id,
            classItem: found,
          };
        }
      }
      // Check inside subject.classes
      const foundInClasses = (subject.classes || []).find((c) => c.id === classId);
      if (foundInClasses) {
        return {
          courseId: course.id,
          subjectId: subject.id,
          chapterId: foundInClasses.chapterId || subject.chapters?.[0]?.id || 'general_chapter',
          classItem: foundInClasses,
        };
      }
    }
  }

  return { courseId: '', subjectId: '', chapterId: '', classItem: null };
}

/**
 * Find slide hierarchy from courses state
 */
export function findSlideMetadata(
  slideId: string,
  courses: Course[]
): {
  courseId: string;
  subjectId: string;
  chapterId: string;
  classId: string;
  slideItem: ClassSlide | null;
} {
  if (!slideId || !Array.isArray(courses)) {
    return { courseId: '', subjectId: '', chapterId: '', classId: '', slideItem: null };
  }

  for (const course of courses) {
    for (const subject of course.subjects || []) {
      const allClassItems: ClassItem[] = [
        ...(subject.classes || []),
        ...(subject.chapters || []).flatMap((ch) => ch.lectures || ch.classes || []),
      ];

      for (const cls of allClassItems) {
        if (cls.slide?.id === slideId) {
          return {
            courseId: course.id,
            subjectId: subject.id,
            chapterId: cls.chapterId || subject.chapters?.[0]?.id || 'general_chapter',
            classId: cls.id,
            slideItem: cls.slide,
          };
        }
        const foundInSlides = (cls.slides || []).find((s) => s.id === slideId);
        if (foundInSlides) {
          return {
            courseId: course.id,
            subjectId: subject.id,
            chapterId: cls.chapterId || subject.chapters?.[0]?.id || 'general_chapter',
            classId: cls.id,
            slideItem: foundInSlides,
          };
        }
      }
    }
  }

  return { courseId: '', subjectId: '', chapterId: '', classId: '', slideItem: null };
}

/**
 * Safe local storage reader for student progress
 */
export function getLocalStudentProgress(studentId: string): LocalProgressCache {
  const empty: LocalProgressCache = {
    studentId,
    completedClassIds: [],
    completedSlideIds: [],
    records: {},
    updatedAt: Date.now(),
  };

  if (!studentId || typeof window === 'undefined' || !window.localStorage) {
    return empty;
  }

  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${studentId}`);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;

    return {
      studentId,
      completedClassIds: Array.isArray(parsed.completedClassIds) ? parsed.completedClassIds : [],
      completedSlideIds: Array.isArray(parsed.completedSlideIds) ? parsed.completedSlideIds : [],
      records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch (e) {
    console.warn('[ProgressService] Failed reading local progress:', e);
    return empty;
  }
}

/**
 * Safe local storage writer for student progress
 */
export function saveLocalStudentProgress(cache: LocalProgressCache): void {
  if (!cache?.studentId || typeof window === 'undefined' || !window.localStorage) {
    return;
  }

  try {
    window.localStorage.setItem(
      `${STORAGE_PREFIX}${cache.studentId}`,
      JSON.stringify({
        ...cache,
        updatedAt: Date.now(),
      })
    );
  } catch (e) {
    console.warn('[ProgressService] Failed writing local progress to localStorage:', e);
  }
}

/**
 * Optimistically update local item state
 */
export function updateLocalProgressItem(
  studentId: string,
  item: StudentProgressItem
): LocalProgressCache {
  const cache = getLocalStudentProgress(studentId);
  const records = { ...cache.records, [item.id]: item };

  let completedClassIds = [...cache.completedClassIds];
  let completedSlideIds = [...cache.completedSlideIds];

  if (item.type === 'class') {
    if (item.isCompleted) {
      if (!completedClassIds.includes(item.classId)) {
        completedClassIds.push(item.classId);
      }
    } else {
      completedClassIds = completedClassIds.filter((id) => id !== item.classId);
    }
  } else if (item.type === 'slide' && item.slideId) {
    if (item.isCompleted) {
      if (!completedSlideIds.includes(item.slideId)) {
        completedSlideIds.push(item.slideId);
      }
    } else {
      completedSlideIds = completedSlideIds.filter((id) => id !== item.slideId);
    }
  }

  const updatedCache: LocalProgressCache = {
    studentId,
    completedClassIds,
    completedSlideIds,
    records,
    updatedAt: Date.now(),
  };

  saveLocalStudentProgress(updatedCache);
  return updatedCache;
}

/**
 * Real-time Firestore listener for student's progress subcollection: users/{studentId}/progress
 * Returns unsubscribe function.
 */
export function subscribeStudentProgress(
  studentId: string,
  onSync: (progress: {
    completedClassIds: string[];
    completedSlideIds: string[];
    records: Record<string, StudentProgressItem>;
  }) => void
): Unsubscribe {
  if (!studentId) {
    return () => {};
  }

  const progressColRef = collection(db, 'users', studentId, 'progress');

  return onSnapshot(
    progressColRef,
    (snapshot) => {
      const records: Record<string, StudentProgressItem> = {};
      const completedClassIdsSet = new Set<string>();
      const completedSlideIdsSet = new Set<string>();

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (!data) return;

        const record: StudentProgressItem = {
          id: docSnap.id,
          studentId: data.studentId || studentId,
          courseId: data.courseId || '',
          chapterId: data.chapterId || '',
          classId: data.classId || '',
          slideId: data.slideId || undefined,
          type: data.type === 'slide' ? 'slide' : 'class',
          isCompleted: Boolean(data.isCompleted),
          completedAt: data.completedAt || null,
          updatedAt: data.updatedAt,
        };

        records[docSnap.id] = record;

        if (record.isCompleted) {
          if (record.type === 'class' && record.classId) {
            completedClassIdsSet.add(record.classId);
          } else if (record.type === 'slide' && record.slideId) {
            completedSlideIdsSet.add(record.slideId);
          }
        }
      });

      const completedClassIds = Array.from(completedClassIdsSet);
      const completedSlideIds = Array.from(completedSlideIdsSet);

      // Save to local storage for offline / instant load
      saveLocalStudentProgress({
        studentId,
        completedClassIds,
        completedSlideIds,
        records,
        updatedAt: Date.now(),
      });

      onSync({
        completedClassIds,
        completedSlideIds,
        records,
      });
    },
    (error) => {
      console.warn('[ProgressService] Progress subcollection listener warning:', error);
    }
  );
}

/**
 * Save single progress record to Firestore: users/{studentId}/progress/{item.id}
 * Also dual-writes completed arrays to users/{studentId} for cross-compatibility.
 */
export async function persistProgressItemToFirestore(
  item: StudentProgressItem,
  allCompletedClassIds: string[],
  allCompletedSlideIds: string[]
): Promise<void> {
  if (!item.studentId || !item.id) return;

  try {
    const itemDocRef = doc(db, 'users', item.studentId, 'progress', item.id);
    const payload = {
      id: item.id,
      studentId: item.studentId,
      courseId: item.courseId || '',
      chapterId: item.chapterId || '',
      classId: item.classId || '',
      slideId: item.slideId || null,
      type: item.type,
      isCompleted: Boolean(item.isCompleted),
      completedAt: item.completedAt || null,
      updatedAt: serverTimestamp(),
    };

    // 1. Write deterministic progress document in subcollection
    await setDoc(itemDocRef, payload, { merge: true });

    // 2. Dual-write to user root document for backwards compatibility and admin dashboards
    const userDocRef = doc(db, 'users', item.studentId);
    await setDoc(
      userDocRef,
      {
        completedClassIds: allCompletedClassIds,
        completedSlideIds: allCompletedSlideIds,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err) {
    // Keep in local cache; Firestore offline sync will retry automatically
    console.warn('[ProgressService] Notice while persisting progress to Firestore:', err);
  }
}

/**
 * Backfill / migrate any existing legacy array progress into the new deterministic subcollection.
 * Requirement 11: preserve/migrate existing data.
 */
export async function migrateLegacyProgressIfNeeded(
  studentId: string,
  legacyClassIds: string[],
  legacySlideIds: string[],
  courses: Course[]
): Promise<void> {
  if (!studentId || typeof window === 'undefined') return;

  const migrationKey = `nexora_migrated_progress_${studentId}`;
  try {
    if (window.localStorage.getItem(migrationKey) === 'true') {
      return; // Already migrated
    }
  } catch {}

  const safeClassIds = Array.isArray(legacyClassIds) ? legacyClassIds : [];
  const safeSlideIds = Array.isArray(legacySlideIds) ? legacySlideIds : [];

  if (safeClassIds.length === 0 && safeSlideIds.length === 0) {
    try {
      window.localStorage.setItem(migrationKey, 'true');
    } catch {}
    return;
  }

  try {
    // Check existing records in subcollection first to avoid duplicate work
    const snap = await getDocs(collection(db, 'users', studentId, 'progress'));
    const existingClassIds = new Set<string>();
    const existingSlideIds = new Set<string>();

    snap.forEach((d) => {
      const data = d.data();
      if (data?.type === 'class' && data?.classId) existingClassIds.add(data.classId);
      if (data?.type === 'slide' && data?.slideId) existingSlideIds.add(data.slideId);
    });

    const nowIso = new Date().toISOString();

    // Migrate missing class progress
    for (const classId of safeClassIds) {
      if (!existingClassIds.has(classId)) {
        const meta = findClassMetadata(classId, courses);
        const docId = buildClassProgressDocId(meta.courseId, meta.chapterId, classId);
        const itemDocRef = doc(db, 'users', studentId, 'progress', docId);
        await setDoc(
          itemDocRef,
          {
            id: docId,
            studentId,
            courseId: meta.courseId || 'legacy_course',
            chapterId: meta.chapterId || 'legacy_chapter',
            classId,
            type: 'class',
            isCompleted: true,
            completedAt: nowIso,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    }

    // Migrate missing slide progress
    for (const slideId of safeSlideIds) {
      if (!existingSlideIds.has(slideId)) {
        const meta = findSlideMetadata(slideId, courses);
        const docId = buildSlideProgressDocId(
          meta.courseId,
          meta.chapterId,
          meta.classId,
          slideId
        );
        const itemDocRef = doc(db, 'users', studentId, 'progress', docId);
        await setDoc(
          itemDocRef,
          {
            id: docId,
            studentId,
            courseId: meta.courseId || 'legacy_course',
            chapterId: meta.chapterId || 'legacy_chapter',
            classId: meta.classId || 'legacy_class',
            slideId,
            type: 'slide',
            isCompleted: true,
            completedAt: nowIso,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    }

    try {
      window.localStorage.setItem(migrationKey, 'true');
    } catch {}
    console.log('[ProgressService] Legacy progress migrated successfully for student:', studentId);
  } catch (migrationErr) {
    console.warn('[ProgressService] Notice during legacy progress migration:', migrationErr);
  }
}
