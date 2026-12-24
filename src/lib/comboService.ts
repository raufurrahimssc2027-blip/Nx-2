import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  where,
  limit,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, auth, confirmFirestoreWrite } from './firebase';
import { buildApiUrl, isHtmlOrCookieGateResponse } from './apiConfig';
import { calculateComboPricing, dedupeCourseIds, validateComboInput } from './comboPricing';
import { OperationType, handleFirestoreError, sanitizeFirestoreData } from './firestoreUtils';
import { logContentAudit } from './contentAuditService';
import type { ComboCourse, ComboEnrollment, Course } from '../types';

async function getBearerAuthHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function normalizeComboDoc(id: string, raw: Record<string, any>): ComboCourse {
  const courseIds = dedupeCourseIds(raw.courseIds);
  const originalTotalPrice = Math.max(0, Number(raw.originalTotalPrice) || 0);
  const sellingPrice = Math.max(0, Number(raw.sellingPrice) || 0);
  const discountAmount =
    typeof raw.discountAmount === 'number'
      ? Math.max(0, raw.discountAmount)
      : Math.max(0, originalTotalPrice - sellingPrice);
  const discountPercentage =
    typeof raw.discountPercentage === 'number'
      ? Math.max(0, Math.min(100, raw.discountPercentage))
      : originalTotalPrice > 0
      ? Math.round((discountAmount / originalTotalPrice) * 100)
      : 0;

  return {
    id,
    name: String(raw.name || 'Mega Combo'),
    description: String(raw.description || ''),
    thumbnailUrl: String(raw.thumbnailUrl || ''),
    courseIds,
    originalTotalPrice,
    sellingPrice,
    discountAmount,
    discountPercentage,
    isActive: Boolean(raw.isActive),
    isFeatured: Boolean(raw.isFeatured),
    displayOrder: Number(raw.displayOrder) || 0,
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
    createdBy: String(raw.createdBy || ''),
  };
}

function sortCombos(list: ComboCourse[]): ComboCourse[] {
  return [...list].sort((a, b) => {
    const orderDiff = (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0);
    if (orderDiff !== 0) return orderDiff;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });
}

export function subscribeActiveCombos(
  callback: (combos: ComboCourse[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, 'comboCourses'),
    where('isActive', '==', true),
    limit(100)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => normalizeComboDoc(d.id, d.data()));
      callback(sortCombos(list));
    },
    (err) => {
      console.warn('[ComboService] Active combos listener notice:', err);
      if (onError) onError(err);
    }
  );
}

export function subscribeAllCombos(
  callback: (combos: ComboCourse[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'comboCourses'), limit(200));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => normalizeComboDoc(d.id, d.data()));
      callback(sortCombos(list));
    },
    (err) => {
      console.warn('[ComboService] Admin combos listener notice:', err);
      if (onError) onError(err);
    }
  );
}

export function subscribeStudentComboEnrollments(
  studentUid: string,
  callback: (enrollments: ComboEnrollment[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!studentUid) {
    callback([]);
    return () => {};
  }
  const q = query(
    collection(db, 'comboEnrollments'),
    where('studentUid', '==', studentUid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({
        ...(d.data() as ComboEnrollment),
        id: d.id,
      }));
      callback(list);
    },
    (err) => {
      console.warn('[ComboService] Student combo enrollments listener notice:', err);
      if (onError) onError(err);
    }
  );
}

export function subscribeAllComboEnrollments(
  callback: (enrollments: ComboEnrollment[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'comboEnrollments'), limit(500));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => ({
        ...(d.data() as ComboEnrollment),
        id: d.id,
      }));
      callback(list);
    },
    (err) => {
      console.warn('[ComboService] Admin combo enrollments listener notice:', err);
      if (onError) onError(err);
    }
  );
}

export async function fetchComboCourses(includeInactive = false): Promise<ComboCourse[]> {
  try {
    const q = includeInactive
      ? query(collection(db, 'comboCourses'), limit(200))
      : query(collection(db, 'comboCourses'), where('isActive', '==', true), limit(100));
    const snap = await getDocs(q);
    const combos = snap.docs.map((d) => normalizeComboDoc(d.id, d.data()));
    return sortCombos(combos);
  } catch (err) {
    console.error('[ComboService] Error fetching combo courses:', err);
    return [];
  }
}

export async function fetchComboById(comboId: string): Promise<ComboCourse | null> {
  if (!comboId) return null;
  try {
    const ref = doc(db, 'comboCourses', comboId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return normalizeComboDoc(snap.id, snap.data());
    }
    return null;
  } catch (err) {
    console.error('[ComboService] Error fetching combo by id:', err);
    return null;
  }
}

export async function fetchStudentComboEnrollments(studentUid: string): Promise<ComboEnrollment[]> {
  if (!studentUid) return [];
  try {
    const q = query(
      collection(db, 'comboEnrollments'),
      where('studentUid', '==', studentUid),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as ComboEnrollment), id: d.id }));
  } catch (err) {
    console.error('[ComboService] Error fetching student combo enrollments:', err);
    return [];
  }
}

export async function saveComboCourseViaApi(
  comboData: Partial<ComboCourse>,
  allCourses: Course[]
): Promise<{ success: boolean; error?: string; combo?: ComboCourse }> {
  const validation = validateComboInput({
    name: comboData.name,
    courseIds: comboData.courseIds,
    sellingPrice: comboData.sellingPrice,
    allCourses,
  });

  if (!validation.valid) {
    const errMsg = 'error' in validation ? validation.error : 'Invalid combo data.';
    return { success: false, error: errMsg };
  }

  const isUpdate = Boolean(comboData.id);
  const endpoint = isUpdate
    ? buildApiUrl(`/api/admin/combos/${encodeURIComponent(comboData.id!)}`)
    : buildApiUrl('/api/admin/combos');

  try {
    const headers = await getBearerAuthHeaders();
    const res = await fetch(endpoint, {
      method: isUpdate ? 'PUT' : 'POST',
      headers,
      body: JSON.stringify({
        id: comboData.id,
        name: comboData.name?.trim(),
        description: (comboData.description || '').trim(),
        thumbnailUrl: (comboData.thumbnailUrl || '').trim(),
        courseIds: validation.pricing.courseIds,
        sellingPrice: validation.pricing.sellingPrice,
        isActive: comboData.isActive ?? true,
        isFeatured: comboData.isFeatured ?? false,
        displayOrder: Number(comboData.displayOrder) || 0,
      }),
    });

    if (!isHtmlOrCookieGateResponse(res)) {
      const json: any = await res.json().catch(() => ({}));
      if (res.ok && json?.ok && json?.combo) {
        return { success: true, combo: json.combo as ComboCourse };
      }

      // Return explicit server authorization or validation errors immediately
      if (res.status >= 400 && res.status < 500 && json?.error) {
        return { success: false, error: json.error };
      }
    }
  } catch (networkErr) {
    console.warn('[ComboService] Backend API fallback to Firestore for admin combo save:', networkErr);
  }

  // Fallback for offline/static preview environments where Express server is unavailable
  const comboId = comboData.id || `combo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `comboCourses/${comboId}`;
  try {
    const pricing = calculateComboPricing(
      comboData.courseIds,
      allCourses,
      comboData.sellingPrice
    );
    const nowIso = new Date().toISOString();
    const existingRef = doc(db, 'comboCourses', comboId);
    const existingSnap = await getDoc(existingRef);
    const isNew = !existingSnap.exists();
    const adminEmail = auth.currentUser?.email || auth.currentUser?.uid || 'admin@nexora.edu';

    const record: ComboCourse = {
      id: comboId,
      name: (comboData.name || 'Mega Combo').trim(),
      description: (comboData.description || '').trim(),
      thumbnailUrl: (comboData.thumbnailUrl || '').trim(),
      courseIds: pricing.courseIds,
      originalTotalPrice: pricing.originalTotalPrice,
      sellingPrice: pricing.sellingPrice,
      discountAmount: pricing.discountAmount,
      discountPercentage: pricing.discountPercentage,
      isActive: comboData.isActive ?? true,
      isFeatured: comboData.isFeatured ?? false,
      displayOrder: Number(comboData.displayOrder) || 0,
      createdAt: isNew ? nowIso : String(existingSnap.data()?.createdAt || nowIso),
      updatedAt: nowIso,
      createdBy: isNew ? adminEmail : String(existingSnap.data()?.createdBy || adminEmail),
    };

    await setDoc(existingRef, sanitizeFirestoreData(record), { merge: true });
    await confirmFirestoreWrite({ verifyDocRef: existingRef, requireServerSnapExists: true });

    await logContentAudit({
      action: isNew ? 'course_create' : 'course_update',
      resourceType: 'course',
      resourceId: comboId,
      resourceTitle: record.name,
      summary: `${isNew ? 'Created' : 'Updated'} combo package: ${record.name} (৳${record.sellingPrice}, ${record.courseIds.length} courses)`,
    }).catch(() => {});

    return { success: true, combo: record };
  } catch (err: any) {
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch (wrapped: any) {
      return { success: false, error: err?.message || wrapped?.message || 'Failed to save combo.' };
    }
    return { success: false, error: err?.message || 'Failed to save combo.' };
  }
}

export async function deleteComboCourseViaApi(
  comboId: string,
  comboName: string
): Promise<{ success: boolean; error?: string }> {
  if (!comboId) return { success: false, error: 'Missing combo ID.' };

  try {
    const headers = await getBearerAuthHeaders();
    const res = await fetch(buildApiUrl(`/api/admin/combos/${encodeURIComponent(comboId)}`), {
      method: 'DELETE',
      headers,
    });
    if (!isHtmlOrCookieGateResponse(res)) {
      const json: any = await res.json().catch(() => ({}));
      if (res.ok && json?.ok) {
        return { success: true };
      }
      if (res.status >= 400 && res.status < 500 && json?.error) {
        return { success: false, error: json.error };
      }
    }
  } catch (networkErr) {
    console.warn('[ComboService] Backend API fallback to Firestore for admin combo delete:', networkErr);
  }

  const path = `comboCourses/${comboId}`;
  try {
    await deleteDoc(doc(db, 'comboCourses', comboId));
    await logContentAudit({
      action: 'course_delete',
      resourceType: 'course',
      resourceId: comboId,
      resourceTitle: comboName,
      summary: `Deleted combo course package: ${comboName} (individual courses preserved)`,
    }).catch(() => {});
    return { success: true };
  } catch (err: any) {
    try {
      handleFirestoreError(err, OperationType.DELETE, path);
    } catch (wrapped: any) {
      return { success: false, error: err?.message || wrapped?.message || 'Failed to delete combo.' };
    }
    return { success: false, error: err?.message || 'Failed to delete combo.' };
  }
}

export async function enrollInComboViaApi(combo: ComboCourse): Promise<{
  success: boolean;
  alreadyEnrolled?: boolean;
  requiresAdminConfirmation?: boolean;
  requestId?: string;
  unlockedCourseIds?: string[];
  error?: string;
}> {
  if (!combo?.id) {
    return { success: false, error: 'Invalid combo package.' };
  }
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { success: false, error: 'Please sign in to enroll in this combo.' };
  }

  try {
    const headers = await getBearerAuthHeaders();
    const res = await fetch(buildApiUrl(`/api/combos/${encodeURIComponent(combo.id)}/enroll`), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sellingPrice: combo.sellingPrice,
      }),
    });
    const json: any = await res.json().catch(() => ({}));
    if (res.ok && json?.ok) {
      return {
        success: true,
        alreadyEnrolled: Boolean(json.alreadyEnrolled),
        requiresAdminConfirmation: Boolean(json.requiresAdminConfirmation),
        requestId: json.requestId,
        unlockedCourseIds: Array.isArray(json.unlockedCourseIds) ? json.unlockedCourseIds : combo.courseIds,
      };
    }
    if (res.status >= 400 && res.status < 500) {
      return { success: false, error: json?.error || `Enrollment failed (${res.status})` };
    }
  } catch (networkErr) {
    console.warn('[ComboService] Enroll API notice:', networkErr);
  }

  // Direct Firestore fallback ONLY for free (৳0) active combos if backend API unreachable
  if (combo.sellingPrice === 0 && combo.isActive) {
    const studentUid = currentUser.uid;
    const nowIso = new Date().toISOString();
    const enrollmentId = `combo_enroll_${studentUid}_${combo.id}`;
    const courseIds = dedupeCourseIds(combo.courseIds || []);
    try {
      const enrollmentPayload: ComboEnrollment = {
        id: enrollmentId,
        studentUid,
        comboId: combo.id,
        comboName: combo.name,
        purchasedCourseIds: courseIds,
        originalTotalPrice: combo.originalTotalPrice,
        purchasePrice: 0,
        purchaseStatus: 'active',
        enrolledAt: nowIso,
        paymentReference: `COMBO_FREE_${Date.now()}`,
        grantedBy: 'Combo Free Enrollment',
      };
      await setDoc(doc(db, 'comboEnrollments', enrollmentId), sanitizeFirestoreData(enrollmentPayload), {
        merge: true,
      });

      for (const cId of courseIds) {
        const accessId = `access_${studentUid}_${cId}`;
        const existingSnap = await getDoc(doc(db, 'courseAccess', accessId));
        if (existingSnap.exists() && existingSnap.data()?.status === 'active') {
          continue;
        }
        await setDoc(
          doc(db, 'courseAccess', accessId),
          sanitizeFirestoreData({
            id: accessId,
            studentUid,
            userId: studentUid,
            studentEmail: currentUser.email || '',
            studentName: currentUser.displayName || 'Student',
            courseId: cId,
            status: 'active',
            accessType: 'purchase',
            paymentStatus: 'paid',
            amountPaid: 0,
            comboId: combo.id,
            comboName: combo.name,
            grantedBy: 'Combo Free Enrollment',
            grantedAt: nowIso,
            startDate: nowIso,
            expiresAt: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          { merge: true }
        );
      }

      return { success: true, unlockedCourseIds: courseIds };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to unlock free combo.' };
    }
  }

  return {
    success: false,
    requiresAdminConfirmation: true,
    error: 'Paid combo packages require enrollment confirmation.',
  };
}

export async function grantComboAccessViaApi(params: {
  comboId: string;
  studentUid: string;
  studentName?: string;
  studentEmail?: string;
  studentAccountNumber?: string;
  amountPaid?: number;
  expiresAt?: string | null;
}): Promise<{
  success: boolean;
  newlyGrantedCourseIds?: string[];
  preservedCourseIds?: string[];
  error?: string;
}> {
  try {
    const headers = await getBearerAuthHeaders();
    const res = await fetch(buildApiUrl('/api/admin/combos/grant'), {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const json: any = await res.json().catch(() => ({}));
    if (res.ok && json?.ok) {
      return {
        success: true,
        newlyGrantedCourseIds: json.newlyGrantedCourseIds || [],
        preservedCourseIds: json.preservedCourseIds || [],
      };
    }
    return { success: false, error: json?.error || `Grant failed (${res.status})` };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to grant combo access.' };
  }
}
