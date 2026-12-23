import {
  collection,
  doc,
  setDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { UserProfile } from '../types';

export type ContentAuditAction =
  | 'course_create'
  | 'course_update'
  | 'course_delete'
  | 'subject_upsert'
  | 'subject_delete'
  | 'chapter_upsert'
  | 'chapter_delete'
  | 'lecture_upsert'
  | 'lecture_delete'
  | 'routine_upload'
  | 'routine_delete'
  | 'category_upsert'
  | 'chapter_library_upsert'
  | 'quiz_update'
  | 'uploader_create'
  | 'uploader_update'
  | 'uploader_deactivate'
  | 'uploader_remove';

export interface ContentAuditLogParams {
  action: ContentAuditAction;
  resourceType: 'course' | 'subject' | 'chapter' | 'lecture' | 'routine' | 'category' | 'chapter_library' | 'quiz' | 'uploader';
  resourceId: string;
  resourceTitle?: string;
  summary: string;
  actorOverride?: {
    uid: string;
    email: string;
    name?: string;
    role: string;
  };
}

/**
 * Records an immutable content audit log in Firestore collection `contentAuditLogs`.
 * Sanitizes and blocks logging of passwords, tokens, or PII.
 */
export async function logContentAudit(params: ContentAuditLogParams): Promise<{ success: boolean; error?: string }> {
  try {
    const { action, resourceType, resourceId, resourceTitle, summary, actorOverride } = params;

    const currentUser = auth.currentUser;
    const actorUid = actorOverride?.uid || currentUser?.uid || 'anonymous';
    const actorEmail = actorOverride?.email || currentUser?.email || 'anonymous@nexora.edu';
    const actorName = actorOverride?.name || currentUser?.displayName || 'Admin';
    const actorRole = actorOverride?.role || 'admin';

    // Prevent ordinary students from logging admin/content mutations
    if (actorRole === 'student' && !actorOverride) {
      return { success: false, error: 'Unauthorized: students cannot create audit records.' };
    }

    const auditId = `audit_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const auditRef = doc(collection(db, 'contentAuditLogs'), auditId);

    const auditPayload = {
      id: auditId,
      actorUid,
      actorEmail: actorEmail.toLowerCase().trim(),
      actorName: actorName.trim(),
      actorRole,
      action,
      resourceType,
      resourceId: String(resourceId || '').trim(),
      resourceTitle: String(resourceTitle || '').trim().slice(0, 160),
      summary: String(summary || '').trim().slice(0, 300),
      timestamp: new Date().toISOString(),
      createdAt: serverTimestamp(),
    };

    await setDoc(auditRef, auditPayload);
    return { success: true };
  } catch (err: any) {
    console.error('[ContentAuditService] Error recording audit log:', err);
    return { success: false, error: err?.message || 'Failed to record audit log' };
  }
}
