import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, confirmFirestoreWrite, db, formatFirestoreErrorMessage } from './firebase';
import type {
  Course,
  CourseAnnouncement,
  CourseOfficialChannel,
  CourseOfficialGroup,
} from '../types';

export const COURSE_ANNOUNCEMENTS_COLLECTION = 'courseAnnouncements';

function throwSectionError(error: unknown, operation: string, path: string): never {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType: operation,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(formatFirestoreErrorMessage(error, errInfo.error));
}

export function isValidSafeExternalUrl(raw?: string | null): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Resolves the effective Official Group metadata for a course, gracefully falling back
 * to legacy `telegramGroupLink` only if the new structured field is absent.
 */
export function resolveCourseOfficialGroup(course: Course | null | undefined): CourseOfficialGroup | null {
  if (!course) return null;
  if (course.officialGroup !== undefined && course.officialGroup !== null) {
    return course.officialGroup;
  }
  if (course.telegramGroupLink && isValidSafeExternalUrl(course.telegramGroupLink)) {
    return {
      name: `${course.titleBn || course.title} Student Group`,
      platform: 'Telegram',
      url: course.telegramGroupLink.trim(),
      description: '',
      isVisible: true,
    };
  }
  return null;
}

/**
 * Resolves the effective Official Channel metadata for a course, gracefully falling back
 * to legacy `telegramChannelLink` only if the new structured field is absent.
 */
export function resolveCourseOfficialChannel(course: Course | null | undefined): CourseOfficialChannel | null {
  if (!course) return null;
  if (course.officialChannel !== undefined && course.officialChannel !== null) {
    return course.officialChannel;
  }
  if (course.telegramChannelLink && isValidSafeExternalUrl(course.telegramChannelLink)) {
    return {
      title: `${course.titleBn || course.title} Official Channel`,
      platform: 'Telegram',
      url: course.telegramChannelLink.trim(),
      description: '',
      isVisible: true,
    };
  }
  return null;
}

export async function listCourseAnnouncements(
  courseId: string,
  options?: { includeUnpublished?: boolean }
): Promise<CourseAnnouncement[]> {
  const cleanCourseId = (courseId || '').trim();
  if (!cleanCourseId) return [];

  try {
    const col = collection(db, COURSE_ANNOUNCEMENTS_COLLECTION);
    const q = options?.includeUnpublished
      ? query(col, where('courseId', '==', cleanCourseId), limit(100))
      : query(
          col,
          where('courseId', '==', cleanCourseId),
          where('isPublished', '==', true),
          limit(50)
        );
    const snap = await getDocs(q);
    const items: CourseAnnouncement[] = snap.docs.map((d) => ({
      ...(d.data() as CourseAnnouncement),
      id: d.id,
    }));
    items.sort((a, b) => {
      const tA = new Date(a.publishedAt || a.createdAt || 0).getTime();
      const tB = new Date(b.publishedAt || b.createdAt || 0).getTime();
      return tB - tA;
    });
    return items;
  } catch (error) {
    console.warn('[CourseSections] Could not load announcements:', error);
    return [];
  }
}

export interface SaveCourseAnnouncementInput {
  existing?: CourseAnnouncement | null;
  courseId: string;
  title: string;
  message: string;
  attachmentUrl?: string | null;
  publishedAt?: string;
  isPublished: boolean;
  actorEmail: string;
}

export async function saveCourseAnnouncement(
  input: SaveCourseAnnouncementInput
): Promise<CourseAnnouncement> {
  const cleanCourseId = input.courseId.trim();
  const cleanTitle = input.title.trim();
  const cleanMessage = input.message.trim();
  if (!cleanCourseId) throw new Error('Course ID is required.');
  if (!cleanTitle) throw new Error('Announcement title is required.');
  if (!cleanMessage) throw new Error('Announcement message is required.');

  const attachmentUrl = input.attachmentUrl?.trim() ? input.attachmentUrl.trim() : null;
  if (attachmentUrl && !isValidSafeExternalUrl(attachmentUrl)) {
    throw new Error('Attachment link must start with https:// or http://');
  }

  const now = new Date().toISOString();
  const id =
    input.existing?.id || `cann_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const safeActor = (input.actorEmail || 'Admin').trim().slice(0, 160) || 'Admin';

  const payload: CourseAnnouncement = {
    id,
    courseId: cleanCourseId.slice(0, 128),
    title: cleanTitle.slice(0, 200),
    message: cleanMessage.slice(0, 4000),
    attachmentUrl: attachmentUrl ? attachmentUrl.slice(0, 1024) : null,
    publishedAt: (input.publishedAt || input.existing?.publishedAt || now).slice(0, 64),
    isPublished: Boolean(input.isPublished),
    createdAt: (input.existing?.createdAt || now).slice(0, 64),
    updatedAt: now.slice(0, 64),
    createdBy: (input.existing?.createdBy || safeActor).slice(0, 160),
    updatedBy: safeActor,
  };

  const docRef = doc(db, COURSE_ANNOUNCEMENTS_COLLECTION, id);
  try {
    await setDoc(docRef, payload, { merge: false });
    await confirmFirestoreWrite({ verifyDocRef: docRef, requireServerSnapExists: true });
    return payload;
  } catch (error) {
    throwSectionError(
      error,
      input.existing ? 'update' : 'create',
      `${COURSE_ANNOUNCEMENTS_COLLECTION}/${id}`
    );
  }
}

export async function toggleCourseAnnouncementPublished(
  announcement: CourseAnnouncement,
  nextPublished: boolean,
  actorEmail: string
): Promise<CourseAnnouncement> {
  const now = new Date().toISOString();
  const docRef = doc(db, COURSE_ANNOUNCEMENTS_COLLECTION, announcement.id);
  const safeActor = (actorEmail || 'Admin').trim().slice(0, 160) || 'Admin';
  try {
    await updateDoc(docRef, {
      isPublished: nextPublished,
      updatedAt: now,
      updatedBy: safeActor,
    });
    await confirmFirestoreWrite({ verifyDocRef: docRef });
    return {
      ...announcement,
      isPublished: nextPublished,
      updatedAt: now,
      updatedBy: safeActor,
    };
  } catch (error) {
    throwSectionError(error, 'update', `${COURSE_ANNOUNCEMENTS_COLLECTION}/${announcement.id}`);
  }
}

export async function deleteCourseAnnouncement(announcementId: string): Promise<void> {
  const docRef = doc(db, COURSE_ANNOUNCEMENTS_COLLECTION, announcementId);
  try {
    await deleteDoc(docRef);
    await confirmFirestoreWrite();
  } catch (error) {
    throwSectionError(error, 'delete', `${COURSE_ANNOUNCEMENTS_COLLECTION}/${announcementId}`);
  }
}
