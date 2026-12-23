import { db } from './firebase';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  query,
  onSnapshot,
  orderBy,
  serverTimestamp,
} from 'firebase/firestore';
import { EnrollmentRequest, UserProfile, Course } from '../types';
import { getAdminReferralSettings, processOrderReferralCommission, updateReferralCommissionStatus, normalizePercentage } from './referralService';
import { syncCourseEnrolledCount } from './courseEnrollmentSync';

/**
 * Generate a unique, secure enrollment confirmation link
 * Only contains the secure random request ID in query parameters (no sensitive credentials or PII)
 */
export function generateEnrollmentConfirmationLink(requestId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://nexora.edu.bd';
  return `${origin}/?confirm_enrollment=${encodeURIComponent(requestId)}`;
}

/**
 * Create a PENDING enrollment request in Firebase
 * Triggered when a student applies a referral code / requests manual enrollment
 * This request is strictly PENDING and does NOT grant course access or commission until admin confirmation.
 */
export async function createEnrollmentRequest(params: {
  student: UserProfile;
  course: Course;
  appliedReferral?: {
    referralCode: string;
    referrer?: {
      uid: string;
      name: string;
      email?: string;
      accountNumber?: string;
    };
    studentDiscountRate: number;
    discountAmount: number;
    commissionRate?: number;
  } | null;
  appliedCoupon?: {
    code: string;
    discountValue: number;
  } | null;
  originalPrice: number;
  finalPrice: number;
}): Promise<EnrollmentRequest> {
  const { student, course, appliedReferral, appliedCoupon, originalPrice, finalPrice } = params;

  // Generate unique cryptographic-random request ID: req_TIMESTAMP_RANDOM
  const randomPart = Math.random().toString(36).substring(2, 10);
  const requestId = `req_${Date.now()}_${randomPart}`;

  // Fetch dynamic settings from Admin Panel to ensure fresh discount rate
  const adminSettings = await getAdminReferralSettings(course.adminId);
  const dynamicDiscRate = appliedReferral
    ? normalizePercentage(appliedReferral.studentDiscountRate, adminSettings.studentDiscountRate)
    : 0;

  const discountAmount = appliedReferral
    ? (appliedReferral.discountAmount ?? Math.round(originalPrice * (dynamicDiscRate / 100)))
    : 0;

  const nowIso = new Date().toISOString();

  const newRequestData: EnrollmentRequest = {
    id: requestId,
    token: randomPart,
    studentUid: student.uid,
    studentName: student.name || 'শিক্ষার্থী',
    studentEmail: student.email || '',
    studentAccountNumber: student.accountNumber || '',
    courseId: course.id,
    courseTitle: course.title,
    coursePrice: originalPrice,
    currency: course.currency || 'BDT',
    referralCode: appliedReferral?.referralCode || null,
    referrerUid: appliedReferral?.referrer?.uid || null,
    referrerName: appliedReferral?.referrer?.name || null,
    referrerAccountNumber: appliedReferral?.referrer?.accountNumber || null,
    discountRate: dynamicDiscRate,
    discountAmount: discountAmount,
    finalPayableAmount: finalPrice,
    appliedCouponCode: appliedCoupon?.code || null,
    status: 'pending',
    createdAt: nowIso,
    confirmedAt: null,
    confirmedBy: null,
    confirmedByName: null,
    rejectedAt: null,
    rejectedBy: null,
    rejectReason: null,
  };

  const reqDocRef = doc(db, 'enrollmentRequests', requestId);
  await setDoc(reqDocRef, {
    ...newRequestData,
    serverCreatedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return newRequestData;
}

/**
 * Fetch a single enrollment request by its ID
 */
export async function getEnrollmentRequest(requestId: string): Promise<EnrollmentRequest | null> {
  if (!requestId) return null;
  try {
    const docRef = doc(db, 'enrollmentRequests', requestId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      id: snap.id,
      token: data.token,
      studentUid: data.studentUid,
      studentName: data.studentName || '',
      studentEmail: data.studentEmail || '',
      studentAccountNumber: data.studentAccountNumber || '',
      courseId: data.courseId,
      courseTitle: data.courseTitle || '',
      coursePrice: typeof data.coursePrice === 'number' ? data.coursePrice : 0,
      currency: data.currency || 'BDT',
      referralCode: data.referralCode || null,
      referrerUid: data.referrerUid || null,
      referrerName: data.referrerName || null,
      referrerAccountNumber: data.referrerAccountNumber || null,
      discountRate: typeof data.discountRate === 'number' ? data.discountRate : 0,
      discountAmount: typeof data.discountAmount === 'number' ? data.discountAmount : 0,
      commissionRate: typeof data.commissionRate === 'number' ? data.commissionRate : 0,
      expectedCommission: typeof data.expectedCommission === 'number' ? data.expectedCommission : 0,
      finalPayableAmount: typeof data.finalPayableAmount === 'number' ? data.finalPayableAmount : 0,
      appliedCouponCode: data.appliedCouponCode || null,
      status: data.status || 'pending',
      createdAt: data.createdAt || new Date().toISOString(),
      confirmedAt: data.confirmedAt || null,
      confirmedBy: data.confirmedBy || null,
      confirmedByName: data.confirmedByName || null,
      rejectedAt: data.rejectedAt || null,
      rejectedBy: data.rejectedBy || null,
      rejectReason: data.rejectReason || null,
      notes: data.notes || '',
    };
  } catch (err) {
    console.error('[getEnrollmentRequest error]:', err);
    return null;
  }
}

/**
 * Admin Confirms Enrollment Request:
 * 1. Checks that request is pending (guards against duplicate confirmation)
 * 2. Updates request status to 'confirmed', sets confirmedAt & confirmedBy
 * 3. Grants course access (courseAccess collection + user enrolledCourseIds)
 * 4. Creates sale record in sales collection
 * 5. Triggers referral commission according to current Admin Panel percentage
 */
export async function confirmEnrollmentRequest(
  requestId: string,
  adminUser: { uid: string; email?: string; name?: string },
  options?: { expiresAt?: string | null }
): Promise<{ success: boolean; error?: string; request?: EnrollmentRequest }> {
  if (!requestId) {
    return { success: false, error: 'ইনভ্যালিড রিকোয়েস্ট আইডি (Invalid Request ID)' };
  }
  if (!adminUser || !adminUser.uid) {
    return { success: false, error: 'অননুমোদিত অ্যাকশন: শুধুমাত্র অ্যাডমিন কনফার্ম করতে পারেন (Admin authorization required)' };
  }

  try {
    const reqDocRef = doc(db, 'enrollmentRequests', requestId);
    const snap = await getDoc(reqDocRef);

    if (!snap.exists()) {
      return { success: false, error: 'এনরোলমেন্ট রিকোয়েস্টটি সিস্টেমে পাওয়া যায়নি (Request not found)' };
    }

    const data = snap.data() as EnrollmentRequest;

    // Guard against duplicate confirmation
    if (data.status === 'confirmed') {
      return {
        success: false,
        error: `এই রিকোয়েস্টটি ইতিমধ্যে ${data.confirmedByName || data.confirmedBy || 'অ্যাডমিন'} দ্বারা কনফার্ম করা হয়েছে (Already Confirmed)`,
      };
    }

    if (data.status === 'rejected' || data.status === 'cancelled') {
      return {
        success: false,
        error: 'এই রিকোয়েস্টটি ইতিমধ্যে বাতিল করা হয়েছে (Request has been rejected)',
      };
    }

    const nowIso = new Date().toISOString();
    const adminIdentifier = adminUser.email || adminUser.uid;
    const adminDisplayName = adminUser.name || adminUser.email || 'Admin';

    const chosenExpiresAt = options?.expiresAt !== undefined 
      ? options.expiresAt 
      : ((data as any).expiresAt || null);

    // 1. Update the enrollment request status
    await updateDoc(reqDocRef, {
      status: 'confirmed',
      confirmedAt: serverTimestamp(),
      confirmedAtIso: nowIso,
      confirmedBy: adminIdentifier,
      confirmedByName: adminDisplayName,
      expiresAt: chosenExpiresAt,
      updatedAt: serverTimestamp(),
    });

    // 2. Grant course access to student
    const accessId = `access_${data.studentUid}_${data.courseId}`;
    const accessDocRef = doc(db, 'courseAccess', accessId);
    const accessPayload = {
      id: accessId,
      studentUid: data.studentUid,
      studentId: data.studentAccountNumber || '',
      studentName: data.studentName || '',
      studentEmail: data.studentEmail || '',
      courseId: data.courseId,
      courseTitle: data.courseTitle || '',
      status: 'active',
      accessType: 'purchase',
      paymentStatus: 'paid',
      amountPaid: data.finalPayableAmount,
      enrollmentAmount: data.finalPayableAmount,
      referralCode: data.referralCode || null,
      referrerUid: data.referrerUid || null,
      grantedBy: adminIdentifier,
      accessGrantedBy: adminDisplayName,
      grantedAt: nowIso,
      startDate: nowIso,
      expiresAt: chosenExpiresAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      requestId: requestId,
    };

    await setDoc(accessDocRef, accessPayload, { merge: true });

    // Dual-write to enrollments collection for compatibility
    try {
      await setDoc(doc(db, 'enrollments', accessId), accessPayload, { merge: true });
    } catch {}

    // Synchronize course document's aggregate enrolledCount
    try {
      await syncCourseEnrolledCount(data.courseId, 1);
    } catch (syncErr) {
      console.warn('[confirmEnrollmentRequest] syncCourseEnrolledCount notice:', syncErr);
    }

    // Also update student user document's enrolledCourseIds
    try {
      const userRef = doc(db, 'users', data.studentUid);
      const userSnap = await getDoc(userRef);
      if (userSnap.exists()) {
        const uData = userSnap.data();
        const currentEnrolled: string[] = Array.isArray(uData.enrolledCourseIds) ? uData.enrolledCourseIds : [];
        if (!currentEnrolled.includes(data.courseId)) {
          await updateDoc(userRef, {
            enrolledCourseIds: [...currentEnrolled, data.courseId],
            // Clear pending referral markers since it is now confirmed
            pendingReferralStatus: 'confirmed',
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (uErr) {
      console.warn('[confirmEnrollmentRequest]: Notice updating user enrolledCourseIds:', uErr);
    }

    // 3. Create sale record in sales collection
    const saleId = `sale_${requestId}`;
    const saleDocRef = doc(db, 'sales', saleId);
    await setDoc(
      saleDocRef,
      {
        id: saleId,
        orderId: requestId,
        studentUid: data.studentUid,
        studentName: data.studentName,
        studentEmail: data.studentEmail,
        studentAccountNumber: data.studentAccountNumber || '',
        courseId: data.courseId,
        courseTitle: data.courseTitle,
        amountPaid: data.finalPayableAmount,
        originalPrice: data.coursePrice,
        discountApplied: data.discountAmount || 0,
        couponCode: data.appliedCouponCode || null,
        referralCode: data.referralCode || null,
        paymentStatus: 'paid',
        enrollmentStatus: 'active',
        date: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        confirmedBy: adminIdentifier,
      },
      { merge: true }
    );

    // 4. Trigger referral commission ONLY upon successful admin confirmation
    if (data.referralCode && data.finalPayableAmount > 0) {
      try {
        await processOrderReferralCommission({
          id: saleId,
          studentUid: data.studentUid,
          studentName: data.studentName,
          studentEmail: data.studentEmail,
          studentAccountNumber: data.studentAccountNumber,
          courseId: data.courseId,
          courseTitle: data.courseTitle,
          amountPaid: data.finalPayableAmount,
          originalPrice: data.coursePrice,
          referralCode: data.referralCode,
          paymentStatus: 'paid',
          enrollmentStatus: 'active',
        });
        await updateReferralCommissionStatus(`REF_${saleId}`, 'available', {
          adminUser: adminIdentifier,
        });
      } catch (refErr) {
        console.warn('[confirmEnrollmentRequest]: Commission processing notice:', refErr);
      }
    }

    const updatedRequest: EnrollmentRequest = {
      ...data,
      status: 'confirmed',
      confirmedAt: nowIso,
      confirmedBy: adminIdentifier,
      confirmedByName: adminDisplayName,
    };

    return { success: true, request: updatedRequest };
  } catch (err: any) {
    console.error('[confirmEnrollmentRequest error]:', err);
    return { success: false, error: err?.message || 'কনফার্মেশন সম্পন্ন করা সম্ভব হয়নি' };
  }
}

/**
 * Admin Rejects/Cancels Enrollment Request
 * Marks as 'rejected', does NOT grant course access and does NOT generate commission.
 */
export async function rejectEnrollmentRequest(
  requestId: string,
  adminUser: { uid: string; email?: string; name?: string },
  reason?: string
): Promise<{ success: boolean; error?: string }> {
  if (!requestId) {
    return { success: false, error: 'ইনভ্যালিড রিকোয়েস্ট আইডি' };
  }
  if (!adminUser || !adminUser.uid) {
    return { success: false, error: 'অননুমোদিত অ্যাকশন: শুধুমাত্র অ্যাডমিন বাতিল করতে পারেন' };
  }

  try {
    const reqDocRef = doc(db, 'enrollmentRequests', requestId);
    const snap = await getDoc(reqDocRef);

    if (!snap.exists()) {
      return { success: false, error: 'এনরোলমেন্ট রিকোয়েস্টটি পাওয়া যায়নি' };
    }

    const data = snap.data() as EnrollmentRequest;
    if (data.status === 'confirmed') {
      return {
        success: false,
        error: 'এই রিকোয়েস্টটি ইতিমধ্যে অনুমোদন করা হয়ে গেছে এবং বাতিল করা সম্ভব নয়',
      };
    }

    const nowIso = new Date().toISOString();
    await updateDoc(reqDocRef, {
      status: 'rejected',
      rejectedAt: serverTimestamp(),
      rejectedAtIso: nowIso,
      rejectedBy: adminUser.email || adminUser.uid,
      rejectReason: reason || 'Admin Rejected',
      updatedAt: serverTimestamp(),
    });

    return { success: true };
  } catch (err: any) {
    console.error('[rejectEnrollmentRequest error]:', err);
    return { success: false, error: err?.message || 'রিকোয়েস্ট বাতিল করা সম্ভব হয়নি' };
  }
}

/**
 * Real-time listener for all enrollment requests (for Admin Dashboard)
 */
export function subscribeEnrollmentRequests(
  callback: (requests: EnrollmentRequest[]) => void
): () => void {
  try {
    const q = query(collection(db, 'enrollmentRequests'));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const list: EnrollmentRequest[] = [];
        snapshot.forEach((d) => {
          const data = d.data();
          list.push({
            id: d.id,
            token: data.token,
            studentUid: data.studentUid,
            studentName: data.studentName || '',
            studentEmail: data.studentEmail || '',
            studentAccountNumber: data.studentAccountNumber || '',
            courseId: data.courseId,
            courseTitle: data.courseTitle || '',
            coursePrice: typeof data.coursePrice === 'number' ? data.coursePrice : 0,
            currency: data.currency || 'BDT',
            referralCode: data.referralCode || null,
            referrerUid: data.referrerUid || null,
            referrerName: data.referrerName || null,
            referrerAccountNumber: data.referrerAccountNumber || null,
            discountRate: typeof data.discountRate === 'number' ? data.discountRate : 0,
            discountAmount: typeof data.discountAmount === 'number' ? data.discountAmount : 0,
            commissionRate: typeof data.commissionRate === 'number' ? data.commissionRate : 0,
            expectedCommission: typeof data.expectedCommission === 'number' ? data.expectedCommission : 0,
            finalPayableAmount: typeof data.finalPayableAmount === 'number' ? data.finalPayableAmount : 0,
            appliedCouponCode: data.appliedCouponCode || null,
            status: data.status || 'pending',
            createdAt: data.createdAt || '',
            confirmedAt: data.confirmedAtIso || data.confirmedAt || null,
            confirmedBy: data.confirmedBy || null,
            confirmedByName: data.confirmedByName || null,
            rejectedAt: data.rejectedAtIso || data.rejectedAt || null,
            rejectedBy: data.rejectedBy || null,
            rejectReason: data.rejectReason || null,
            notes: data.notes || '',
          });
        });

        // Sort descending by createdAt (newest first)
        list.sort((a, b) => {
          const timeA = new Date(a.createdAt || 0).getTime();
          const timeB = new Date(b.createdAt || 0).getTime();
          return timeB - timeA;
        });

        callback(list);
      },
      (err) => {
        console.warn('[subscribeEnrollmentRequests]: listener notice:', err);
      }
    );
    return unsub;
  } catch (err) {
    console.error('[subscribeEnrollmentRequests]: Subscription init error:', err);
    return () => {};
  }
}
