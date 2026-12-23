import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { UploaderRecord, UploaderPermissions } from '../types';
import { logContentAudit } from './contentAuditService';

export const DEFAULT_UPLOADER_PERMISSIONS: UploaderPermissions = {
  canCreateCourse: true,
  canEditCourse: true,
  canDeleteCourse: false,
  canManageCategories: false,
  canManageRoutines: true,
  canManageChapterLibrary: true,
  canManageCourseQuizzes: true,
  canPublishNotifications: false,
  allowedCourseIds: [],
};

export async function fetchUploaders(): Promise<UploaderRecord[]> {
  try {
    const querySnapshot = await getDocs(collection(db, 'uploaders'));
    const uploaders: UploaderRecord[] = [];
    querySnapshot.forEach((docSnap) => {
      uploaders.push(docSnap.data() as UploaderRecord);
    });
    return uploaders;
  } catch (err) {
    console.error('[UploaderService] Error fetching uploaders:', err);
    return [];
  }
}

export async function fetchUploaderByUid(uid: string): Promise<UploaderRecord | null> {
  if (!uid) return null;
  try {
    const docRef = doc(db, 'uploaders', uid);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      return docSnap.data() as UploaderRecord;
    }
    return null;
  } catch (err) {
    console.error('[UploaderService] Error fetching uploader:', err);
    return null;
  }
}

export async function saveUploader(
  uploader: {
    uid: string;
    email: string;
    name?: string;
    photoURL?: string;
    active: boolean;
    permissions: UploaderPermissions;
  },
  isNew: boolean
): Promise<{ success: boolean; error?: string }> {
  try {
    const currentUser = auth.currentUser;
    const adminUid = currentUser?.uid || 'admin';
    const adminEmail = currentUser?.email || 'admin@nexora.edu';

    const cleanUid = uploader.uid.trim();
    if (!cleanUid) {
      return { success: false, error: 'Valid Firebase UID or Email is required.' };
    }

    const docRef = doc(db, 'uploaders', cleanUid);
    const existingSnap = await getDoc(docRef);

    const now = new Date().toISOString();
    const record: UploaderRecord = {
      uid: cleanUid,
      email: uploader.email.toLowerCase().trim(),
      name: (uploader.name || uploader.email.split('@')[0]).trim(),
      photoURL: uploader.photoURL || '',
      role: 'uploader',
      active: uploader.active,
      permissions: {
        ...DEFAULT_UPLOADER_PERMISSIONS,
        ...(uploader.permissions || {}),
      },
      grantedBy: adminEmail,
      grantedByUid: adminUid,
      createdAt: existingSnap.exists() ? (existingSnap.data() as UploaderRecord).createdAt || now : now,
      createdBy: existingSnap.exists() ? (existingSnap.data() as UploaderRecord).createdBy || adminEmail : adminEmail,
      updatedAt: now,
      updatedBy: adminEmail,
    };

    await setDoc(docRef, record, { merge: true });

    await logContentAudit({
      action: isNew ? 'uploader_create' : 'uploader_update',
      resourceType: 'uploader',
      resourceId: cleanUid,
      resourceTitle: record.email,
      summary: `${isNew ? 'Created' : 'Updated'} uploader account for ${record.email} (active: ${record.active})`,
    });

    return { success: true };
  } catch (err: any) {
    console.error('[UploaderService] Error saving uploader:', err);
    return { success: false, error: err?.message || 'Failed to save uploader record.' };
  }
}

export async function setUploaderActiveStatus(uid: string, active: boolean): Promise<{ success: boolean; error?: string }> {
  try {
    const docRef = doc(db, 'uploaders', uid);
    const docSnap = await getDoc(docRef);
    if (!docSnap.exists()) {
      return { success: false, error: 'Uploader record not found.' };
    }
    const data = docSnap.data() as UploaderRecord;
    const now = new Date().toISOString();

    await updateDoc(docRef, {
      active,
      updatedAt: now,
    });

    await logContentAudit({
      action: active ? 'uploader_update' : 'uploader_deactivate',
      resourceType: 'uploader',
      resourceId: uid,
      resourceTitle: data.email,
      summary: `Set uploader ${data.email} active status to ${active}`,
    });

    return { success: true };
  } catch (err: any) {
    console.error('[UploaderService] Error updating uploader status:', err);
    return { success: false, error: err?.message || 'Failed to update uploader status.' };
  }
}

export async function removeUploaderRecord(uid: string): Promise<{ success: boolean; error?: string }> {
  try {
    const docRef = doc(db, 'uploaders', uid);
    const docSnap = await getDoc(docRef);
    const data = docSnap.exists() ? (docSnap.data() as UploaderRecord) : null;

    await deleteDoc(docRef);

    await logContentAudit({
      action: 'uploader_remove',
      resourceType: 'uploader',
      resourceId: uid,
      resourceTitle: data?.email || uid,
      summary: `Removed uploader record for ${data?.email || uid}`,
    });

    return { success: true };
  } catch (err: any) {
    console.error('[UploaderService] Error removing uploader:', err);
    return { success: false, error: err?.message || 'Failed to remove uploader.' };
  }
}
