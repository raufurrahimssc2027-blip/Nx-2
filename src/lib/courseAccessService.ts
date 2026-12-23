import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  updateDoc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from './firebase';
import { CourseAccessItem, AccessStatus } from '../types';

/**
 * Checks whether an expiry timestamp is in the past.
 * Returns false if expiresAt is null or undefined (Lifetime access).
 */
export function isAccessExpired(expiresAt?: any): boolean {
  if (!expiresAt) return false;
  let time: number;
  if (typeof expiresAt === 'object' && expiresAt.toDate) {
    time = expiresAt.toDate().getTime();
  } else if (typeof expiresAt === 'number') {
    time = expiresAt;
  } else {
    time = new Date(expiresAt).getTime();
  }
  if (isNaN(time)) return false;
  return time <= Date.now();
}

/**
 * Checks whether a start timestamp is in the future.
 * Returns false if startDate is null or undefined (immediate access).
 */
export function isAccessNotYetStarted(startDate?: any): boolean {
  if (!startDate) return false;
  let time: number;
  if (typeof startDate === 'object' && startDate.toDate) {
    time = startDate.toDate().getTime();
  } else if (typeof startDate === 'number') {
    time = startDate;
  } else {
    time = new Date(startDate).getTime();
  }
  if (isNaN(time)) return false;
  return time > Date.now();
}

/**
 * Safely extracts a numeric timestamp (ms since epoch) from a document record's time fields.
 * Gracefully handles Firestore Timestamps, ISO strings, numbers, and pending FieldValue objects.
 */
export function getRecordTimestamp(item: any): number {
  if (!item) return 0;
  const rawTs = item.updatedAt || item.grantedAt || item.createdAt;
  if (!rawTs) return 0;

  if (typeof rawTs === 'number') {
    return rawTs;
  }
  if (typeof rawTs === 'object') {
    if (typeof rawTs.toDate === 'function') {
      return rawTs.toDate().getTime();
    }
    if (typeof rawTs.seconds === 'number') {
      return rawTs.seconds * 1000;
    }
    // Pending serverTimestamp FieldValue object
    return Date.now() + 1000;
  }
  if (typeof rawTs === 'string') {
    const parsed = new Date(rawTs).getTime();
    if (!isNaN(parsed)) return parsed;
  }
  return 0;
}

/**
 * Extracts expiry timestamp across different potential key names.
 */
export function getAccessExpiryTimestamp(item: any): string | null {
  if (!item) return null;
  return item.expiresAt || item.expiryDate || item.endDate || item.accessEndDate || item.validUntil || null;
}

/**
 * Formats an expiry date string for display in UI.
 */
export function formatAccessExpiryDate(
  expiresAt?: string | null,
  locale: 'bn' | 'en' = 'bn'
): string {
  if (!expiresAt) {
    return locale === 'bn' ? 'আজীবন মেয়াদ (Lifetime)' : 'Lifetime Access';
  }
  const date = new Date(expiresAt);
  if (isNaN(date.getTime())) {
    return expiresAt;
  }
  return date.toLocaleDateString(locale === 'bn' ? 'bn-BD' : 'en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Fetches the active or latest course access record for a given student & course from Firestore courseAccess.
 * This is the SINGLE SOURCE OF TRUTH for access dates.
 */
export async function getStudentCourseAccess(
  studentUid: string,
  courseId: string,
  _studentEmail?: string | null
): Promise<CourseAccessItem | null> {
  const cleanUid = (studentUid || '').trim();
  const cleanCourseId = (courseId || '').trim();
  if (!cleanUid || !cleanCourseId) return null;

  try {
    const accessDocs: CourseAccessItem[] = [];

    // 1. Direct query by studentUid & courseId
    const q = query(
      collection(db, 'courseAccess'),
      where('studentUid', '==', cleanUid),
      where('courseId', '==', cleanCourseId)
    );
    const snap = await getDocs(q);
    snap.forEach((d) => accessDocs.push({ ...d.data(), id: d.id } as CourseAccessItem));

    // 2. Also check if stored under userId field
    const qUser = query(
      collection(db, 'courseAccess'),
      where('userId', '==', cleanUid),
      where('courseId', '==', cleanCourseId)
    );
    const snapUser = await getDocs(qUser);
    snapUser.forEach((d) => {
      if (!accessDocs.some((x) => x.id === d.id)) {
        accessDocs.push({ ...d.data(), id: d.id } as CourseAccessItem);
      }
    });

    // 3. Check enrollments collection as well
    const qEnr = query(
      collection(db, 'enrollments'),
      where('studentUid', '==', cleanUid),
      where('courseId', '==', cleanCourseId)
    );
    const snapEnr = await getDocs(qEnr);
    snapEnr.forEach((d) => {
      if (!accessDocs.some((x) => x.id === d.id)) {
        accessDocs.push({ ...d.data(), id: d.id } as CourseAccessItem);
      }
    });

    // 4. Check direct document key fallbacks e.g. access_{uid}_{courseId}
    if (accessDocs.length === 0) {
      const directDoc1 = await getDoc(doc(db, 'courseAccess', `access_${cleanUid}_${cleanCourseId}`));
      if (directDoc1.exists()) {
        accessDocs.push({ ...directDoc1.data(), id: directDoc1.id } as CourseAccessItem);
      }
      const enrSnap = await getDoc(doc(db, 'enrollments', `access_${cleanUid}_${cleanCourseId}`));
      if (enrSnap.exists() && !accessDocs.some((x) => x.id === enrSnap.id)) {
        accessDocs.push({ ...enrSnap.data(), id: enrSnap.id } as CourseAccessItem);
      }
    }

    if (accessDocs.length > 0) {
      // Sort by latest update/granted timestamp descending so the most recent decision is authoritative
      accessDocs.sort((a, b) => getRecordTimestamp(b) - getRecordTimestamp(a));
      return accessDocs[0];
    }

    return null;
  } catch (err) {
    console.warn('[courseAccessService] getStudentCourseAccess notice:', err);
    return null;
  }
}

/**
 * Fetches the courseAccess record for a Referral entry.
 * Referral section calls this so it NEVER generates or duplicates dates,
 * but reads directly from the Admin Panel's courseAccess record.
 */
export async function fetchAccessRecordForReferral(params: {
  studentUid?: string;
  courseId?: string;
  orderId?: string;
}): Promise<CourseAccessItem | null> {
  const { studentUid, courseId, orderId } = params;

  try {
    // A. If orderId is provided, check directly
    if (orderId) {
      const snap = await getDoc(doc(db, 'courseAccess', orderId));
      if (snap.exists()) {
        return { ...snap.data(), id: snap.id } as CourseAccessItem;
      }
    }

    // B. If studentUid and courseId are provided
    if (studentUid && courseId) {
      return await getStudentCourseAccess(studentUid, courseId);
    }

    return null;
  } catch (err) {
    console.warn('[courseAccessService] fetchAccessRecordForReferral notice:', err);
    return null;
  }
}

/**
 * Evaluates a course access record:
 * - If status is 'active' but expiresAt has passed, sets status to 'expired' in Firestore
 * - Removes courseId from users/{studentUid}.enrolledCourseIds
 * Returns whether student has valid, active, non-expired access.
 */
export async function enforceAndVerifyAccess(
  record: CourseAccessItem
): Promise<{ hasAccess: boolean; isExpired: boolean; status: AccessStatus }> {
  if (!record) {
    return { hasAccess: false, isExpired: false, status: 'revoked' };
  }

  if ((record.status as string) === 'revoked' || (record.status as string) === 'inactive') {
    return { hasAccess: false, isExpired: false, status: 'revoked' };
  }

  const expTimestamp = getAccessExpiryTimestamp(record);
  const expired = isAccessExpired(expTimestamp);
  const notStarted = isAccessNotYetStarted(record.startDate || (record as any).accessStartDate);

  if (expired) {
    // If not already marked expired in Firestore, update it
    if (record.status !== 'expired') {
      try {
        await updateDoc(doc(db, 'courseAccess', record.id), {
          status: 'expired',
          updatedAt: serverTimestamp(),
        });
        // Also update enrollments if exists
        try {
          await updateDoc(doc(db, 'enrollments', record.id), {
            status: 'expired',
            updatedAt: serverTimestamp(),
          });
        } catch {}
      } catch (err) {
        console.warn('[courseAccessService] update status to expired notice:', err);
      }
    }

    // Prune from student's enrolledCourseIds in users collection
    if (record.studentUid && record.courseId) {
      try {
        const userRef = doc(db, 'users', record.studentUid);
        const uSnap = await getDoc(userRef);
        if (uSnap.exists()) {
          const currentEnrolled = (uSnap.data()?.enrolledCourseIds || []) as string[];
          if (currentEnrolled.includes(record.courseId)) {
            const updated = currentEnrolled.filter((c) => c !== record.courseId);
            await updateDoc(userRef, {
              enrolledCourseIds: updated,
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch (uErr) {
        console.warn('[courseAccessService] prune user enrolledCourseIds notice:', uErr);
      }
    }

    return { hasAccess: false, isExpired: true, status: 'expired' };
  }

  if (notStarted) {
    return { hasAccess: false, isExpired: false, status: 'revoked' };
  }

  // Active and valid!
  return { hasAccess: record.status === 'active', isExpired: false, status: record.status };
}

/**
 * Comprehensive verification for student course access.
 * Validates against Firestore courseAccess database record.
 */
export async function verifyStudentCourseAccess(
  studentUid: string,
  courseId: string,
  studentEmail?: string | null,
  userRole?: string
): Promise<{
  hasAccess: boolean;
  isExpired: boolean;
  expiresAt: string | null;
  startDate?: string;
  status: AccessStatus;
  record: CourseAccessItem | null;
}> {
  // 1. Admin Account Bypass: Admins always have lifetime active access to all courses
  if (userRole === 'admin' || userRole === 'super_admin') {
    return {
      hasAccess: true,
      isExpired: false,
      expiresAt: null,
      status: 'active',
      record: null,
    };
  }

  if (studentUid) {
    try {
      const adminDoc = await getDoc(doc(db, 'admins', studentUid));
      if (adminDoc.exists() && adminDoc.data()?.active === true) {
        return {
          hasAccess: true,
          isExpired: false,
          expiresAt: null,
          status: 'active',
          record: null,
        };
      }
    } catch {}
  }

  if ((!studentUid && !studentEmail) || !courseId) {
    return {
      hasAccess: false,
      isExpired: false,
      expiresAt: null,
      status: 'revoked',
      record: null,
    };
  }

  const record = await getStudentCourseAccess(studentUid, courseId, studentEmail);
  if (!record) {
    return {
      hasAccess: false,
      isExpired: false,
      expiresAt: null,
      status: 'revoked',
      record: null,
    };
  }

  const enforcement = await enforceAndVerifyAccess(record);

  return {
    hasAccess: enforcement.hasAccess,
    isExpired: enforcement.isExpired,
    expiresAt: record.expiresAt || null,
    startDate: record.startDate || record.grantedAt,
    status: enforcement.status,
    record,
  };
}

/**
 * Synchronous client-side check for whether a student currently has active, non-expired access
 * to a specific course, given their access records map and profile.
 */
export function checkStudentCourseAccessSync(params: {
  courseId: string;
  currentUser: { uid?: string; id?: string; role?: string; enrolledCourseIds?: string[] } | null;
  accessRecords: Record<string, CourseAccessItem>;
}): { hasAccess: boolean; isExpired: boolean; reason?: string } {
  const { courseId, currentUser, accessRecords } = params;

  if (!currentUser) {
    return { hasAccess: false, isExpired: false, reason: 'NOT_LOGGED_IN' };
  }

  const isUserAdminAccount =
    currentUser.role === 'admin' ||
    currentUser.role === 'super_admin' ||
    (currentUser as any).adminRole === 'admin' ||
    (currentUser as any).adminRole === 'super_admin' ||
    (currentUser as any).role === 'super_admin';

  if (isUserAdminAccount) {
    return { hasAccess: true, isExpired: false };
  }

  if (!courseId) {
    return { hasAccess: false, isExpired: false, reason: 'NO_COURSE_SPECIFIED' };
  }

  const record = accessRecords[courseId];
  if (record) {
    // Check student UID isolation if present on record
    const recordStudentUid = record.studentUid || (record as any).userId;
    if (recordStudentUid && currentUser.uid && recordStudentUid !== currentUser.uid) {
      return { hasAccess: false, isExpired: false, reason: 'STUDENT_MISMATCH' };
    }

    const status = record.status as string;
    if (status === 'revoked' || status === 'inactive' || status === 'cancelled') {
      return { hasAccess: false, isExpired: false, reason: 'REVOKED' };
    }

    const expTimestamp = getAccessExpiryTimestamp(record);
    if (isAccessExpired(expTimestamp) || record.status === 'expired') {
      return { hasAccess: false, isExpired: true, reason: 'EXPIRED' };
    }

    if (isAccessNotYetStarted(record.startDate || (record as any).accessStartDate)) {
      return { hasAccess: false, isExpired: false, reason: 'NOT_STARTED' };
    }

    if (record.status === 'active') {
      return { hasAccess: true, isExpired: false };
    }

    return { hasAccess: false, isExpired: false, reason: 'NOT_ACTIVE' };
  }

  // If no explicit access record exists for this student and course, access is strictly denied.
  // Never fall back to enrolledCourseIds, cached state, or all courses.
  return { hasAccess: false, isExpired: false, reason: 'NO_ACCESS_RECORD' };
}

/**
 * Admin Panel function: Updates the access expiry date for a student's course.
 * - Saves new expiresAt to courseAccess & enrollments collections in Firebase
 * - If new expiry is in the past: sets status to 'expired' and revokes access from student
 * - If new expiry is extended/future: sets status to 'active' and restores enrolledCourseIds
 * - Both Admin Panel and Referral section read from this same document, ensuring instant sync!
 */
export async function updateCourseAccessExpiry(params: {
  accessId: string;
  studentUid: string;
  courseId: string;
  newExpiresAt: string | null;
  adminIdentifier?: string;
}): Promise<{ success: boolean; error?: string }> {
  const { accessId, studentUid, courseId, newExpiresAt, adminIdentifier } = params;

  if (!accessId || !studentUid || !courseId) {
    return { success: false, error: 'Missing accessId, studentUid, or courseId' };
  }

  try {
    const isExpiredNow = isAccessExpired(newExpiresAt);
    const newStatus: AccessStatus = isExpiredNow ? 'expired' : 'active';

    const updatePayload: Record<string, any> = {
      expiresAt: newExpiresAt,
      status: newStatus,
      updatedAt: serverTimestamp(),
    };
    if (adminIdentifier) {
      updatePayload.expiryUpdatedBy = adminIdentifier;
    }

    // 1. Update courseAccess document
    await setDoc(doc(db, 'courseAccess', accessId), updatePayload, { merge: true });

    // 2. Also update enrollments document if present
    try {
      await setDoc(doc(db, 'enrollments', accessId), updatePayload, { merge: true });
    } catch {}

    // 3. Update user profile enrolledCourseIds array
    try {
      const userRef = doc(db, 'users', studentUid);
      const uSnap = await getDoc(userRef);
      if (uSnap.exists()) {
        const currentEnrolled = (uSnap.data()?.enrolledCourseIds || []) as string[];
        let updated: string[];
        if (isExpiredNow) {
          updated = currentEnrolled.filter((c) => c !== courseId);
        } else {
          updated = Array.from(new Set([...currentEnrolled, courseId]));
        }
        await updateDoc(userRef, {
          enrolledCourseIds: updated,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (uErr) {
      console.warn('[courseAccessService] update user profile notice:', uErr);
    }

    return { success: true };
  } catch (err: any) {
    console.error('[courseAccessService] updateCourseAccessExpiry error:', err);
    return { success: false, error: err?.message || 'Failed to update access expiry' };
  }
}
