import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  query,
  where,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
} from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import { db, auth } from './firebase';
import { isAccessExpired, getAccessExpiryTimestamp } from './courseAccessService';
import { buildApiUrl } from './apiConfig';
import { ClassItem, Course, Subject, Chapter, NotificationItem, NotificationType } from '../types';

/**
 * Register Service Worker and Request Notification Permission for Students on Web
 */
export async function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (Capacitor.isNativePlatform() || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
      scope: '/',
    });
    console.log('[NotificationService] ServiceWorker registered with scope:', registration.scope);
    return registration;
  } catch (err) {
    console.warn('[NotificationService] ServiceWorker registration notice:', err);
    return null;
  }
}

/**
 * Initializes FCM / Web Push for a logged-in student and securely saves FCM Token to Firestore and server.
 */
export async function initFCMAndSaveToken(studentUid: string): Promise<string | null> {
  if (Capacitor.isNativePlatform() || !studentUid || typeof window === 'undefined' || !('Notification' in window)) {
    return null;
  }

  try {
    const swReg = await registerNotificationServiceWorker();

    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }

    if (permission !== 'granted') {
      console.log('[NotificationService] Notification permission not granted:', permission);
      return null;
    }

    let token: string | null = null;
    const vapidKey = (import.meta as any).env?.VITE_FIREBASE_VAPID_KEY?.trim?.() || '';

    // If VAPID key is configured, try real Firebase Cloud Messaging Web SDK
    if (vapidKey && swReg) {
      try {
        const { getMessaging, getToken } = await import('firebase/messaging');
        const messaging = getMessaging();
        token = await getToken(messaging, {
          vapidKey,
          serviceWorkerRegistration: swReg,
        });
      } catch (fcmErr) {
        console.warn('[NotificationService] Web FCM getToken notice:', fcmErr);
      }
    }

    // Fallback device token for Web push identification if FCM VAPID is absent
    if (!token) {
      let storedToken = localStorage.getItem(`nexora_fcm_token_${studentUid}`);
      if (!storedToken) {
        storedToken = `web_device_${studentUid}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      }
      token = storedToken;
    }

    localStorage.setItem(`nexora_fcm_token_${studentUid}`, token);

    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Dhaka';

    // 1. Update Firestore user document directly
    try {
      const userRef = doc(db, 'users', studentUid);
      await updateDoc(userRef, {
        fcmTokens: arrayUnion(token),
        fcmToken: token,
        timezone,
        lastNotificationTokenUpdate: serverTimestamp(),
      });
    } catch (dbErr) {
      console.warn('[NotificationService] Firestore token update notice:', dbErr);
    }

    // 2. Register with server endpoint using Bearer auth
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const url = buildApiUrl('/api/notifications/register-token');
      if (url) {
        await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            token,
            studentUid,
            platform: 'web',
            timezone,
          }),
        });
      }
    } catch (srvErr) {
      console.warn('[NotificationService] Server token registration notice:', srvErr);
    }

    return token;
  } catch (err) {
    console.warn('[NotificationService] Token registration notice:', err);
    return null;
  }
}

/**
 * Unregisters the current device's FCM token upon logout or account switch.
 */
export async function unregisterCurrentDeviceToken(studentUid: string): Promise<void> {
  if (!studentUid || typeof window === 'undefined') return;

  const tokenKey = `nexora_fcm_token_${studentUid}`;
  const token = localStorage.getItem(tokenKey);
  if (!token) return;

  try {
    // 1. Notify server
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const url = buildApiUrl('/api/notifications/unregister-token');
      if (url) {
        await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            token,
            studentUid,
          }),
        });
      }
    } catch (e) {
      console.warn('[NotificationService] Server unregister notice:', e);
    }

    // 2. Remove from Firestore
    try {
      const userRef = doc(db, 'users', studentUid);
      await updateDoc(userRef, {
        fcmTokens: arrayRemove(token),
        updatedAt: serverTimestamp(),
      });
    } catch (dbErr) {
      console.warn('[NotificationService] Firestore token removal notice:', dbErr);
    }

    localStorage.removeItem(tokenKey);
    console.log('[NotificationService] Successfully unregistered device token for user:', studentUid);
  } catch (err) {
    console.warn('[NotificationService] Unregister token error:', err);
  }
}

/**
 * Removes an invalid or expired FCM token from a student's record
 */
export async function removeInvalidFCMToken(studentUid: string, token: string): Promise<void> {
  if (!studentUid || !token) return;
  try {
    const userRef = doc(db, 'users', studentUid);
    await updateDoc(userRef, {
      fcmTokens: arrayRemove(token),
      updatedAt: serverTimestamp(),
    });
    console.log('[NotificationService] Removed stale FCM token for user:', studentUid);
  } catch (err) {
    console.warn('[NotificationService] Remove token notice:', err);
  }
}

/**
 * Fetches all currently active, non-expired, non-revoked enrolled student UIDs for a course.
 */
export async function getActiveEnrolledStudentsForCourse(courseId: string): Promise<{
  activeStudentUids: string[];
  studentTokensMap: Record<string, string[]>;
}> {
  const cleanCourseId = (courseId || '').trim();
  if (!cleanCourseId) {
    return { activeStudentUids: [], studentTokensMap: {} };
  }

  const activeStudentUidsSet = new Set<string>();
  const studentTokensMap: Record<string, string[]> = {};

  try {
    // 1. Query courseAccess collection for active status
    const accessQuery = query(
      collection(db, 'courseAccess'),
      where('courseId', '==', cleanCourseId),
      where('status', '==', 'active')
    );
    const accessSnap = await getDocs(accessQuery);

    accessSnap.forEach((docSnap) => {
      const data = docSnap.data();
      const uid = data.studentUid || data.userId;
      if (!uid) return;

      const expTimestamp = getAccessExpiryTimestamp(data);
      if (!isAccessExpired(expTimestamp)) {
        activeStudentUidsSet.add(uid);
      }
    });

    // 2. Query users collection for enrolledCourseIds
    const usersQuery = query(
      collection(db, 'users'),
      where('enrolledCourseIds', 'array-contains', cleanCourseId)
    );
    const usersSnap = await getDocs(usersQuery);

    usersSnap.forEach((uSnap) => {
      const uData = uSnap.data();
      const uid = uSnap.id || uData.uid;

      const isAdminUser =
        uData.role === 'admin' ||
        uData.role === 'super_admin' ||
        uData.adminRole === 'admin' ||
        uData.adminRole === 'super_admin';

      if (isAdminUser) {
        activeStudentUidsSet.delete(uid);
        return;
      }

      if (uid && !isAdminUser) {
        activeStudentUidsSet.add(uid);
        if (Array.isArray(uData.fcmTokens) && uData.fcmTokens.length > 0) {
          studentTokensMap[uid] = uData.fcmTokens;
        } else if (uData.fcmToken) {
          studentTokensMap[uid] = [uData.fcmToken];
        }
      }
    });

    // Final filter: ensure no admins slipped through
    const finalActiveUids: string[] = [];
    for (const uid of Array.from(activeStudentUidsSet)) {
      try {
        const uDoc = await getDoc(doc(db, 'users', uid));
        if (uDoc.exists()) {
          const uData = uDoc.data();
          const isAdmin =
            uData.role === 'admin' ||
            uData.role === 'super_admin' ||
            uData.adminRole === 'admin' ||
            uData.adminRole === 'super_admin';
          if (!isAdmin) {
            finalActiveUids.push(uid);
            if (Array.isArray(uData.fcmTokens)) {
              studentTokensMap[uid] = uData.fcmTokens;
            }
          }
        } else {
          finalActiveUids.push(uid);
        }
      } catch {
        finalActiveUids.push(uid);
      }
    }

    return {
      activeStudentUids: finalActiveUids,
      studentTokensMap,
    };
  } catch (err) {
    console.error('[NotificationService] Error resolving active course students:', err);
    return { activeStudentUids: [], studentTokensMap: {} };
  }
}

/**
 * Helper to dispatch push notifications through backend with Admin Auth
 */
async function dispatchBackendPush(payload: {
  notificationId: string;
  title: string;
  body: string;
  tokens: string[];
  targetStudentUids: string[];
  channelId?: string;
  data: Record<string, string>;
}): Promise<void> {
  try {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    const url = buildApiUrl('/api/notifications/send-push');
    if (!url) return;

    await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.warn('[NotificationService] Backend push dispatch notice:', err);
  }
}

export interface SendNewCourseNotificationParams {
  course: Course;
  adminUid?: string;
}

/**
 * Triggers notification + push when a new course is published.
 * Audience: All Students
 */
export async function sendNewCourseNotification(
  params: SendNewCourseNotificationParams
): Promise<{ success: boolean; notificationId?: string }> {
  const { course } = params;
  if (!course || !course.id) return { success: false };

  try {
    const notifId = `notif_crs_${course.id}`;
    // Deduplication check
    const existingSnap = await getDoc(doc(db, 'notifications', notifId));
    if (existingSnap.exists()) {
      console.log(`[NotificationService] Duplicate course notification skipped for ${course.id}`);
      return { success: true, notificationId: notifId };
    }

    const title = 'নতুন কোর্স যুক্ত হয়েছে';
    const titleBn = 'নতুন কোর্স যুক্ত হয়েছে';
    const courseTitle = course.titleBn || course.title || 'নতুন কোর্স';
    const message = `${courseTitle} কোর্সটি এখন এভেইলেবল! এখনই যুক্ত হন।`;
    const messageBn = `${courseTitle} কোর্সটি এখন এভেইলেবল! এখনই যুক্ত হন।`;
    const nowMs = Date.now();
    const timestamp = new Date(nowMs).toLocaleDateString('bn-BD', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const notifDoc: Record<string, any> = {
      id: notifId,
      type: 'new_course' as NotificationType,
      title,
      titleBn,
      message,
      messageBn,
      timestamp,
      createdAtMs: nowMs,
      targetAudience: 'all_students',
      targetCourseId: course.id,
      courseTitle,
      contentName: courseTitle,
      action: 'open_course',
      createdAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'notifications', notifId), notifDoc);

    // Push to all students
    void dispatchBackendPush({
      notificationId: notifId,
      title,
      body: message,
      tokens: [],
      targetStudentUids: [], // Backend resolves all active students
      channelId: 'nexora_classes',
      data: {
        courseId: course.id,
        action: 'open_course',
      },
    });

    return { success: true, notificationId: notifId };
  } catch (err) {
    console.error('[NotificationService] Error sending new course notification:', err);
    return { success: false };
  }
}

export interface SendNewSubjectNotificationParams {
  courseId: string;
  courseTitle: string;
  courseTitleBn?: string;
  subject: Subject;
  adminUid?: string;
}

/**
 * Triggers notification + push when a new subject is added to a course.
 * Audience: Enrolled students of the course
 */
export async function sendNewSubjectNotification(
  params: SendNewSubjectNotificationParams
): Promise<{ success: boolean; notificationId?: string }> {
  const { courseId, courseTitle, courseTitleBn, subject } = params;
  if (!courseId || !subject || !subject.id) return { success: false };

  try {
    const notifId = `notif_sub_${courseId}_${subject.id}`;
    const existingSnap = await getDoc(doc(db, 'notifications', notifId));
    if (existingSnap.exists()) {
      return { success: true, notificationId: notifId };
    }

    const targetCourseName = courseTitleBn || courseTitle || 'কোর্স';
    const targetSubjectName = subject.titleBn || subject.title || 'বিষয়';
    const title = 'নতুন বিষয় যুক্ত হয়েছে';
    const titleBn = 'নতুন বিষয় যুক্ত হয়েছে';
    const message = `${targetCourseName} কোর্সে "${targetSubjectName}" বিষয় যুক্ত করা হয়েছে।`;
    const messageBn = message;
    const nowMs = Date.now();
    const timestamp = new Date(nowMs).toLocaleDateString('bn-BD', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const { activeStudentUids, studentTokensMap } = await getActiveEnrolledStudentsForCourse(courseId);

    const notifDoc: Record<string, any> = {
      id: notifId,
      type: 'new_subject' as NotificationType,
      title,
      titleBn,
      message,
      messageBn,
      timestamp,
      createdAtMs: nowMs,
      targetAudience: 'enrolled_course',
      targetCourseId: courseId,
      targetSubjectId: subject.id,
      courseTitle: targetCourseName,
      subjectTitle: targetSubjectName,
      contentName: targetSubjectName,
      targetUserIds: activeStudentUids,
      action: 'open_subject',
      createdAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'notifications', notifId), notifDoc);

    const allTokens: string[] = [];
    Object.values(studentTokensMap).forEach((tokens) => {
      tokens.forEach((t) => {
        if (t && !allTokens.includes(t)) allTokens.push(t);
      });
    });

    void dispatchBackendPush({
      notificationId: notifId,
      title,
      body: message,
      tokens: allTokens,
      targetStudentUids: activeStudentUids,
      channelId: 'nexora_classes',
      data: {
        courseId,
        subjectId: subject.id,
        action: 'open_subject',
      },
    });

    return { success: true, notificationId: notifId };
  } catch (err) {
    console.error('[NotificationService] Error sending new subject notification:', err);
    return { success: false };
  }
}

export interface SendNewChapterNotificationParams {
  courseId: string;
  courseTitle: string;
  courseTitleBn?: string;
  subjectId?: string;
  subjectTitle?: string;
  chapter: Chapter;
  adminUid?: string;
}

/**
 * Triggers notification + push when a new chapter is created.
 * Audience: Enrolled students of the course
 */
export async function sendNewChapterNotification(
  params: SendNewChapterNotificationParams
): Promise<{ success: boolean; notificationId?: string }> {
  const { courseId, courseTitle, courseTitleBn, subjectId, subjectTitle, chapter } = params;
  if (!courseId || !chapter || !chapter.id) return { success: false };

  try {
    const notifId = `notif_ch_${courseId}_${chapter.id}`;
    const existingSnap = await getDoc(doc(db, 'notifications', notifId));
    if (existingSnap.exists()) {
      return { success: true, notificationId: notifId };
    }

    const targetCourseName = courseTitleBn || courseTitle || 'কোর্স';
    const targetChapterName = chapter.titleBn || chapter.title || 'অধ্যায়';
    const title = 'নতুন অধ্যায় যুক্ত হয়েছে';
    const titleBn = 'নতুন অধ্যায় যুক্ত হয়েছে';
    const message = `${targetCourseName}${subjectTitle ? ` — ${subjectTitle}` : ''}\n"${targetChapterName}" অধ্যায়টি এখন উন্মুক্ত!`;
    const messageBn = message;
    const nowMs = Date.now();
    const timestamp = new Date(nowMs).toLocaleDateString('bn-BD', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const { activeStudentUids, studentTokensMap } = await getActiveEnrolledStudentsForCourse(courseId);

    const notifDoc: Record<string, any> = {
      id: notifId,
      type: 'new_chapter' as NotificationType,
      title,
      titleBn,
      message,
      messageBn,
      timestamp,
      createdAtMs: nowMs,
      targetAudience: 'enrolled_course',
      targetCourseId: courseId,
      targetSubjectId: subjectId || null,
      targetChapterId: chapter.id,
      courseTitle: targetCourseName,
      subjectTitle: subjectTitle || null,
      chapterTitle: targetChapterName,
      contentName: targetChapterName,
      targetUserIds: activeStudentUids,
      action: 'open_chapter',
      createdAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'notifications', notifId), notifDoc);

    const allTokens: string[] = [];
    Object.values(studentTokensMap).forEach((tokens) => {
      tokens.forEach((t) => {
        if (t && !allTokens.includes(t)) allTokens.push(t);
      });
    });

    void dispatchBackendPush({
      notificationId: notifId,
      title,
      body: message,
      tokens: allTokens,
      targetStudentUids: activeStudentUids,
      channelId: 'nexora_classes',
      data: {
        courseId,
        chapterId: chapter.id,
        action: 'open_chapter',
      },
    });

    return { success: true, notificationId: notifId };
  } catch (err) {
    console.error('[NotificationService] Error sending new chapter notification:', err);
    return { success: false };
  }
}

export interface SendNewClassNotificationParams {
  courseId: string;
  courseTitle: string;
  courseTitleBn?: string;
  chapterId: string;
  chapterTitle: string;
  chapterTitleBn?: string;
  lecture: ClassItem;
  adminUid?: string;
}

/**
 * Triggers automatic Push Notification when a new class/lecture is uploaded and published.
 */
export async function sendNewClassNotification(
  params: SendNewClassNotificationParams
): Promise<{ success: boolean; notificationId?: string; sentCount?: number }> {
  const {
    courseId,
    courseTitle,
    courseTitleBn,
    chapterId,
    chapterTitle,
    chapterTitleBn,
    lecture,
  } = params;

  if (!courseId || !lecture || !lecture.id) {
    console.warn('[NotificationService] Aborting notification send: Missing course or lecture metadata.');
    return { success: false };
  }

  try {
    const notifId = `notif_cls_${lecture.id}`;
    const existingSnap = await getDoc(doc(db, 'notifications', notifId));
    if (existingSnap.exists()) {
      console.log(`[NotificationService] Duplicate notice skipped: Notification for class ${lecture.id} was already dispatched.`);
      return { success: true, notificationId: notifId, sentCount: 0 };
    }

    const { activeStudentUids, studentTokensMap } = await getActiveEnrolledStudentsForCourse(courseId);

    const targetCourseName = courseTitleBn || courseTitle || 'কোর্স';
    const targetChapterName = chapterTitleBn || chapterTitle || 'অধ্যায়';
    const targetLectureTitle = lecture.titleBn || lecture.title || 'নতুন লেকচার';

    const title = 'নতুন ক্লাস যোগ হয়েছে';
    const titleBn = 'নতুন ক্লাস যোগ হয়েছে';
    const message = `${targetCourseName} — ${targetChapterName}\n${targetLectureTitle}-এর নতুন ক্লাস এখন available।`;
    const messageBn = message;
    const nowMs = Date.now();
    const timestamp = new Date(nowMs).toLocaleDateString('bn-BD', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const newNotificationDoc: Record<string, any> = {
      id: notifId,
      type: 'new_class' as NotificationType,
      title,
      titleBn,
      message,
      messageBn,
      timestamp,
      createdAtMs: nowMs,
      targetAudience: 'enrolled_course',
      targetCourseId: courseId,
      targetChapterId: chapterId,
      targetClassId: lecture.id,
      targetUserIds: activeStudentUids,
      courseTitle: targetCourseName,
      chapterTitle: targetChapterName,
      lectureTitle: targetLectureTitle,
      contentName: targetLectureTitle,
      action: 'open_class',
      createdAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'notifications', notifId), newNotificationDoc);

    const allTokens: string[] = [];
    Object.values(studentTokensMap).forEach((tokens) => {
      tokens.forEach((t) => {
        if (t && !allTokens.includes(t)) {
          allTokens.push(t);
        }
      });
    });

    void dispatchBackendPush({
      notificationId: notifId,
      title,
      body: message,
      tokens: allTokens,
      targetStudentUids: activeStudentUids,
      channelId: 'nexora_classes',
      data: {
        courseId,
        chapterId,
        targetClassId: lecture.id,
        action: 'open_class',
      },
    });

    console.log(`[NotificationService] Successfully sent new class notification for ${targetLectureTitle} to ${activeStudentUids.length} active students.`);
    return { success: true, notificationId: notifId, sentCount: activeStudentUids.length };
  } catch (err) {
    console.error('[NotificationService] Error sending new class notification:', err);
    return { success: false };
  }
}

export interface SendNewMaterialNotificationParams {
  courseId: string;
  courseTitle: string;
  courseTitleBn?: string;
  chapterId?: string;
  chapterTitle?: string;
  lectureId: string;
  lectureTitle: string;
  lectureTitleBn?: string;
  materialType: 'slide' | 'pdf' | 'notes' | 'resource';
  materialTitle: string;
  materialTitleBn?: string;
  resourceUrl?: string;
  slideId?: string;
  adminUid?: string;
}

/**
 * Triggers notification + push when an admin attaches or adds a Slide, PDF, or study material to a class.
 * Works for both newly created lectures and editing/appending to existing lectures.
 * Audience: Enrolled students of the course
 */
export async function sendNewMaterialNotification(
  params: SendNewMaterialNotificationParams
): Promise<{ success: boolean; notificationId?: string }> {
  const {
    courseId,
    courseTitle,
    courseTitleBn,
    chapterId,
    chapterTitle,
    lectureId,
    lectureTitle,
    lectureTitleBn,
    materialType,
    materialTitle,
    materialTitleBn,
    resourceUrl,
    slideId,
  } = params;

  if (!courseId || !lectureId || !materialTitle) return { success: false };

  try {
    const rawMaterialKey = slideId || materialTitle.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();
    const notifId = `notif_mat_${lectureId}_${rawMaterialKey}`;
    const existingSnap = await getDoc(doc(db, 'notifications', notifId));
    if (existingSnap.exists()) {
      return { success: true, notificationId: notifId };
    }

    const targetCourseName = courseTitleBn || courseTitle || 'কোর্স';
    const targetLectureName = lectureTitleBn || lectureTitle || 'লেকচার';
    const cleanMaterialName = materialTitleBn || materialTitle;
    const isSlide = materialType === 'slide';
    const title = isSlide ? 'নতুন স্লাইড যুক্ত হয়েছে' : 'নতুন স্টাডি মেটেরিয়াল';
    const titleBn = title;
    const message = `${targetCourseName} — ${targetLectureName}\nনতুন মেটেরিয়াল "${cleanMaterialName}" যুক্ত করা হয়েছে।`;
    const messageBn = message;
    const nowMs = Date.now();
    const timestamp = new Date(nowMs).toLocaleDateString('bn-BD', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const { activeStudentUids, studentTokensMap } = await getActiveEnrolledStudentsForCourse(courseId);

    const notifDoc: Record<string, any> = {
      id: notifId,
      type: 'new_material' as NotificationType,
      title,
      titleBn,
      message,
      messageBn,
      timestamp,
      createdAtMs: nowMs,
      targetAudience: 'enrolled_course',
      targetCourseId: courseId,
      targetChapterId: chapterId || null,
      targetClassId: lectureId,
      targetSlideId: slideId || null,
      resourceUrl: resourceUrl || null,
      courseTitle: targetCourseName,
      chapterTitle: chapterTitle || null,
      lectureTitle: targetLectureName,
      contentName: cleanMaterialName,
      targetUserIds: activeStudentUids,
      action: isSlide ? 'open_slide' : 'open_pdf',
      createdAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'notifications', notifId), notifDoc);

    const allTokens: string[] = [];
    Object.values(studentTokensMap).forEach((tokens) => {
      tokens.forEach((t) => {
        if (t && !allTokens.includes(t)) allTokens.push(t);
      });
    });

    void dispatchBackendPush({
      notificationId: notifId,
      title,
      body: message,
      tokens: allTokens,
      targetStudentUids: activeStudentUids,
      channelId: 'nexora_classes',
      data: {
        courseId,
        chapterId: chapterId || '',
        targetClassId: lectureId,
        targetSlideId: slideId || '',
        resourceUrl: resourceUrl || '',
        action: isSlide ? 'open_slide' : 'open_pdf',
      },
    });

    return { success: true, notificationId: notifId };
  } catch (err) {
    console.error('[NotificationService] Error sending new material notification:', err);
    return { success: false };
  }
}

export interface SendLiveClassNotificationParams {
  courseId?: string;
  courseTitle?: string;
  courseTitleBn?: string;
  liveClassId: string;
  liveClassTitle: string;
  liveClassTitleBn?: string;
  isNowLive?: boolean;
  scheduledStartTime?: string;
  adminUid?: string;
}

/**
 * Triggers notification + push when a Live Class is scheduled or starts streaming.
 */
export async function sendLiveClassNotification(
  params: SendLiveClassNotificationParams
): Promise<{ success: boolean; notificationId?: string }> {
  const {
    courseId,
    courseTitle,
    courseTitleBn,
    liveClassId,
    liveClassTitle,
    liveClassTitleBn,
    isNowLive = false,
  } = params;

  if (!liveClassId || !liveClassTitle) return { success: false };

  try {
    const notifId = `notif_live_${liveClassId}_${isNowLive ? 'live' : 'scheduled'}`;
    const existingSnap = await getDoc(doc(db, 'notifications', notifId));
    if (existingSnap.exists()) {
      return { success: true, notificationId: notifId };
    }

    const targetCourseName = courseTitleBn || courseTitle || '';
    const cleanLiveTitle = liveClassTitleBn || liveClassTitle;
    const title = isNowLive ? '🔴 লাইভ ক্লাস শুরু হয়েছে!' : '📅 আসন্ন লাইভ ক্লাস';
    const titleBn = title;
    const message = targetCourseName
      ? `${targetCourseName}: "${cleanLiveTitle}" ${isNowLive ? 'এখন লাইভ চলছে। এখনই ক্লাসে যোগ দিন!' : 'নির্ধারিত হয়েছে।'}`
      : `"${cleanLiveTitle}" ${isNowLive ? 'এখন লাইভ চলছে। এখনই ক্লাসে যোগ দিন!' : 'নির্ধারিত হয়েছে।'}`;
    const messageBn = message;
    const nowMs = Date.now();
    const timestamp = new Date(nowMs).toLocaleDateString('bn-BD', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    let targetStudentUids: string[] = [];
    let allTokens: string[] = [];

    if (courseId) {
      const { activeStudentUids, studentTokensMap } = await getActiveEnrolledStudentsForCourse(courseId);
      targetStudentUids = activeStudentUids;
      Object.values(studentTokensMap).forEach((tokens) => {
        tokens.forEach((t) => {
          if (t && !allTokens.includes(t)) allTokens.push(t);
        });
      });
    }

    const notifDoc: Record<string, any> = {
      id: notifId,
      type: 'live_reminder' as NotificationType,
      title,
      titleBn,
      message,
      messageBn,
      timestamp,
      createdAtMs: nowMs,
      targetAudience: courseId ? 'enrolled_course' : 'all_students',
      targetCourseId: courseId || null,
      targetLiveId: liveClassId,
      courseTitle: targetCourseName || null,
      contentName: cleanLiveTitle,
      targetUserIds: courseId ? targetStudentUids : null,
      action: 'open_live',
      createdAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'notifications', notifId), notifDoc);

    void dispatchBackendPush({
      notificationId: notifId,
      title,
      body: message,
      tokens: allTokens,
      targetStudentUids,
      channelId: 'nexora_live',
      data: {
        courseId: courseId || '',
        liveId: liveClassId,
        action: 'open_live',
      },
    });

    return { success: true, notificationId: notifId };
  } catch (err) {
    console.error('[NotificationService] Error sending live class notification:', err);
    return { success: false };
  }
}

/**
 * General Announcement / System Notification sender
 */
export async function sendAnnouncementNotification(params: {
  title: string;
  titleBn?: string;
  message: string;
  messageBn?: string;
  targetCourseId?: string;
  targetChapterId?: string;
  targetClassId?: string;
  targetQuizId?: string;
  targetLiveId?: string;
  action?: string;
  targetUserIds?: string[];
}): Promise<boolean> {
  try {
    const notifId = `notif_ann_${Date.now()}`;
    const nowMs = Date.now();
    const timestamp = new Date(nowMs).toLocaleDateString('bn-BD', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const newDoc: Record<string, any> = {
      id: notifId,
      type: 'announcement' as NotificationType,
      title: params.title,
      titleBn: params.titleBn || params.title,
      message: params.message,
      messageBn: params.messageBn || params.message,
      timestamp,
      createdAtMs: nowMs,
      targetAudience: params.targetCourseId ? 'enrolled_course' : 'all_students',
      targetCourseId: params.targetCourseId || null,
      targetChapterId: params.targetChapterId || null,
      targetClassId: params.targetClassId || null,
      targetQuizId: params.targetQuizId || null,
      targetLiveId: params.targetLiveId || null,
      action: params.action || 'open_notifications',
      targetUserIds: params.targetUserIds || null,
      createdAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'notifications', notifId), newDoc);

    let activeTokens: string[] = [];
    let targetUids: string[] = params.targetUserIds || [];

    if (params.targetCourseId && targetUids.length === 0) {
      const res = await getActiveEnrolledStudentsForCourse(params.targetCourseId);
      targetUids = res.activeStudentUids;
      Object.values(res.studentTokensMap).forEach((tokens) => {
        tokens.forEach((t) => {
          if (t && !activeTokens.includes(t)) activeTokens.push(t);
        });
      });
    }

    void dispatchBackendPush({
      notificationId: notifId,
      title: params.title,
      body: params.message,
      tokens: activeTokens,
      targetStudentUids: targetUids,
      channelId: 'nexora_general',
      data: {
        courseId: params.targetCourseId || '',
        chapterId: params.targetChapterId || '',
        targetClassId: params.targetClassId || '',
        quizId: params.targetQuizId || '',
        liveId: params.targetLiveId || '',
        action: params.action || 'open_notifications',
      },
    });

    return true;
  } catch (err) {
    console.error('[NotificationService] Error sending announcement:', err);
    return false;
  }
}
