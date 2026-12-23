import { db } from './firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  increment,
  serverTimestamp,
  query,
  where,
} from 'firebase/firestore';

/**
 * Calculates the exact count of unique active enrollments for a given courseId from Firestore.
 */
export async function calculateActualCourseEnrollments(courseId: string): Promise<number> {
  if (!courseId) return 0;
  try {
    const q = query(
      collection(db, 'courseAccess'),
      where('courseId', '==', courseId),
      where('status', '==', 'active')
    );
    const snap = await getDocs(q);
    const nowTime = Date.now();
    let count = 0;

    snap.forEach((d) => {
      const data = d.data();
      const expiryDate = data.expiresAt || data.expiryDate;
      const isExpired = expiryDate ? new Date(expiryDate).getTime() <= nowTime : false;
      if (!isExpired) {
        count++;
      }
    });

    return count;
  } catch (err) {
    console.warn('[calculateActualCourseEnrollments] Notice:', err);
    return 0;
  }
}

/**
 * Synchronizes the enrolledCount in courses/{courseId} with the actual active enrollments.
 * Ensures the aggregate count is always accurate for all users including students.
 */
export async function syncCourseEnrolledCount(courseId: string, delta?: number): Promise<void> {
  if (!courseId) return;

  try {
    const courseRef = doc(db, 'courses', courseId);
    
    // If delta is provided, attempt quick atomic increment first
    if (typeof delta === 'number' && delta !== 0) {
      const courseSnap = await getDoc(courseRef);
      if (courseSnap.exists()) {
        const currentCount = Number(courseSnap.data()?.enrolledCount) || 0;
        const newCount = Math.max(0, currentCount + delta);
        await updateDoc(courseRef, {
          enrolledCount: newCount,
          updatedAt: serverTimestamp(),
        });
        return;
      }
    }

    // Full accurate recalculation from source of truth
    const accurateCount = await calculateActualCourseEnrollments(courseId);
    const courseSnap = await getDoc(courseRef);
    if (courseSnap.exists()) {
      await updateDoc(courseRef, {
        enrolledCount: accurateCount,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('[syncCourseEnrolledCount] Notice:', err);
  }
}

/**
 * Reconciles and syncs enrolledCount for all courses in the system.
 * Useful when an admin loads the dashboard to self-heal any discrepancies.
 */
export async function reconcileAllCourseEnrollments(): Promise<void> {
  try {
    const coursesSnap = await getDocs(collection(db, 'courses'));
    if (coursesSnap.empty) return;

    // Get all active courseAccess records
    const accessSnap = await getDocs(
      query(collection(db, 'courseAccess'), where('status', '==', 'active'))
    );
    const nowTime = Date.now();
    const counts: Record<string, number> = {};

    accessSnap.forEach((d) => {
      const data = d.data();
      const courseId = data.courseId;
      if (!courseId) return;

      const expiryDate = data.expiresAt || data.expiryDate;
      const isExpired = expiryDate ? new Date(expiryDate).getTime() <= nowTime : false;
      if (!isExpired) {
        counts[courseId] = (counts[courseId] || 0) + 1;
      }
    });

    for (const cDoc of coursesSnap.docs) {
      const courseId = cDoc.id;
      const realActive = counts[courseId] || 0;
      const existingCount = Number(cDoc.data()?.enrolledCount) || 0;

      if (existingCount !== realActive) {
        await updateDoc(cDoc.ref, {
          enrolledCount: realActive,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('[reconcileAllCourseEnrollments] Notice:', err);
  }
}
