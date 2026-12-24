import express, { type Request, type Response, type Router } from 'express';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  getAdminApp,
  getAdminFirestorePrepared,
  getFirebaseAdminReadiness,
} from '../firebaseAdmin';
import { defaultVerifyAdminIdToken, type VerifiedAdminContext } from '../auth/adminAuthVerifier';
import { isFirestoreQuotaExhaustedError } from '../mcqAi/mcqFirestoreBridge';

const SOLE_SUPER_ADMIN_EMAIL = 'raufurrahimssc2027@gmail.com';
const SAFE_ID_REGEX = /^[a-zA-Z0-9_\-:.]{1,128}$/;

declare global {
  namespace Express {
    interface Request {
      callerIdToken?: string;
    }
  }
}

function getFirestoreDatabaseSegment(): string {
  const rawDb = (firebaseConfig.firestoreDatabaseId || '').trim();
  return rawDb && rawDb !== '(default)' ? rawDb : '(default)';
}

function buildRestBasePath(): string {
  const projectId = encodeURIComponent(firebaseConfig.projectId);
  const dbSegment = encodeURIComponent(getFirestoreDatabaseSegment());
  return `projects/${projectId}/databases/${dbSegment}/documents`;
}

function buildRestPathUrl(pathSegments: string[]): string {
  const encoded = pathSegments.map((seg) => encodeURIComponent(seg)).join('/');
  return `https://firestore.googleapis.com/v1/${buildRestBasePath()}/${encoded}`;
}

function fromFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return String(val.stringValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val) {
    const arr = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return arr.map((item: any) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const fields = val.mapValue?.fields || {};
    const obj: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      obj[k] = fromFirestoreValue(v);
    }
    return obj;
  }
  return undefined;
}

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((v) => v !== undefined).map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFieldsForRest(data: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

function parseRestDocument(json: any): { id: string; data: Record<string, any> } {
  const fullName = String(json?.name || '');
  const id = fullName.split('/').pop() || '';
  const data: Record<string, any> = {};
  const fields = json?.fields || {};
  for (const [k, v] of Object.entries(fields)) {
    data[k] = fromFirestoreValue(v);
  }
  return { id, data };
}

function buildRestStatusError(status: number, message: string): Error & { status: number; code?: string } {
  const err = new Error(message) as Error & { status: number; code?: string };
  err.status = status;
  if (status === 429) {
    err.code = 'resource-exhausted';
  } else if (status === 403) {
    err.code = 'permission-denied';
  }
  return err;
}

async function listStudentSessionsViaRest(
  studentUid: string,
  idToken: string
): Promise<Array<{ id: string; [key: string]: any }>> {
  const url = `${buildRestPathUrl(['users', studentUid, 'sessions'])}?pageSize=25`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: 'application/json',
    },
  });
  if (res.status === 404) return [];
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw buildRestStatusError(
      res.status,
      json?.error?.message || `Firestore session list failed (${res.status})`
    );
  }
  const docs = Array.isArray(json?.documents) ? json.documents : [];
  return docs.map((d: any) => {
    const parsed = parseRestDocument(d);
    return { id: parsed.id, ...parsed.data };
  });
}

async function updateSessionViaRest(
  studentUid: string,
  sessionId: string,
  updates: Record<string, unknown>,
  idToken: string
): Promise<void> {
  const params = new URLSearchParams();
  for (const key of Object.keys(updates)) {
    params.append('updateMask.fieldPaths', key);
  }
  params.set('currentDocument.exists', 'true');
  const url = `${buildRestPathUrl(['users', studentUid, 'sessions', sessionId])}?${params.toString()}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields: encodeFieldsForRest(updates) }),
  });
  if (!res.ok) {
    const json: any = await res.json().catch(() => ({}));
    throw buildRestStatusError(
      res.status,
      json?.error?.message || `Firestore session update failed (${res.status})`
    );
  }
}

async function addAuditLogViaRest(
  auditEntry: Record<string, unknown>,
  idToken: string
): Promise<void> {
  const url = buildRestPathUrl(['adminActivity']);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields: encodeFieldsForRest(auditEntry) }),
  });
  if (!res.ok) {
    const json: any = await res.json().catch(() => ({}));
    throw buildRestStatusError(
      res.status,
      json?.error?.message || `Firestore audit log write failed (${res.status})`
    );
  }
}

function extractBearerToken(req: Request): string {
  const raw = req.header('authorization') || req.header('Authorization') || '';
  if (!raw.toLowerCase().startsWith('bearer ')) return '';
  return raw.slice(7).trim();
}

/**
 * Middleware ensuring ONLY verified Super Admins can manage student sessions
 */
async function superAdminOnlyMiddleware(
  req: Request,
  res: Response,
  next: () => void
) {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({
      ok: false,
      error: 'Authentication required. Bearer ID token missing.',
    });
  }

  const verified = await defaultVerifyAdminIdToken(token);
  if (!verified.ok) {
    const err = verified as { ok: false; status: 401 | 403; error: string };
    return res.status(err.status || 401).json({
      ok: false,
      error: err.error || 'Authentication failed',
    });
  }

  // Security Check: Only Super Admin (SOLE_SUPER_ADMIN_EMAIL or verified super_admin role)
  if (
    verified.admin.role !== 'super_admin' &&
    verified.admin.email.toLowerCase().trim() !== SOLE_SUPER_ADMIN_EMAIL
  ) {
    return res.status(403).json({
      ok: false,
      error: 'Security Restriction: Only authorized Super Admins can manage student device sessions.',
    });
  }

  req.verifiedAdmin = verified.admin;
  req.callerIdToken = token;
  next();
}

/**
 * Record an audit log event into adminActivity collection using Admin SDK (when configured)
 * or the authenticated Super Admin's Firebase ID token via Firestore REST API.
 * Never uses unauthenticated client SDK writes on the server.
 */
async function recordSessionAuditLog(params: {
  action: 'revoke_student_session' | 'revoke_all_student_sessions';
  admin: VerifiedAdminContext;
  idToken: string;
  targetUserId: string;
  sessionId?: string;
  details?: Record<string, any>;
}) {
  const nowIso = new Date().toISOString();
  const auditEntry = {
    performedBy: params.admin.email,
    performedByUid: params.admin.uid,
    targetUserId: params.targetUserId,
    sessionId: params.sessionId || null,
    action: params.action,
    role: params.admin.role,
    details: params.details || {},
    timestamp: new Date(),
    createdAt: nowIso,
  };

  const readiness = getFirebaseAdminReadiness();
  if (readiness.hasServiceAccountEnv) {
    const adminDb = getAdminFirestorePrepared();
    if (adminDb) {
      try {
        await adminDb.collection('adminActivity').add(auditEntry);
        return;
      } catch (err) {
        if (isFirestoreQuotaExhaustedError(err)) {
          console.warn('[SessionAuditLog] Skipped due to Firestore quota limit.');
          return;
        }
        console.warn('[SessionAuditLog] Admin DB write failed, falling back to caller-authenticated REST:', err);
      }
    }
  }

  try {
    await addAuditLogViaRest(auditEntry, params.idToken);
  } catch (err) {
    if (isFirestoreQuotaExhaustedError(err)) {
      console.warn('[SessionAuditLog] Audit log skipped due to Firestore quota limit.');
      return;
    }
    console.warn('[SessionAuditLog] Non-fatal audit log notice:', err);
  }
}

export function createStudentSessionRouter(): Router {
  const router = express.Router();

  // All student session admin management routes require Super Admin authorization
  router.use(superAdminOnlyMiddleware);

  /**
   * GET /api/admin/student-sessions/:studentUid
   * Returns all active and previous sessions for the specified student
   */
  router.get('/:studentUid', async (req: Request, res: Response) => {
    const { studentUid } = req.params;
    if (!studentUid || typeof studentUid !== 'string' || !SAFE_ID_REGEX.test(studentUid)) {
      return res.status(400).json({ ok: false, error: 'Invalid student UID parameter.' });
    }

    try {
      const readiness = getFirebaseAdminReadiness();
      const adminDb = readiness.hasServiceAccountEnv ? getAdminFirestorePrepared() : null;
      let sessions: any[] = [];
      let loadedFromAdmin = false;

      if (adminDb) {
        try {
          const snapshot = await adminDb
            .collection('users')
            .doc(studentUid)
            .collection('sessions')
            .limit(25)
            .get();

          sessions = snapshot.docs.map((docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
          }));
          loadedFromAdmin = true;
        } catch (dbErr) {
          if (isFirestoreQuotaExhaustedError(dbErr)) {
            return res.status(429).json({
              ok: false,
              code: 'RESOURCE_EXHAUSTED',
              error: 'Firestore daily quota exceeded. Quota resets daily at midnight Pacific Time.',
            });
          }
          console.warn('[StudentSessions] Admin DB fetch failed, using caller-authenticated REST:', dbErr);
        }
      }

      if (!loadedFromAdmin) {
        sessions = await listStudentSessionsViaRest(studentUid, req.callerIdToken!);
      }

      const now = Date.now();
      const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

      const sanitizedSessions = sessions.map((sess) => {
        let status = 'active';
        if (sess.isActive === false) {
          status = 'revoked';
        } else {
          const lastActiveTime = new Date(sess.lastActiveAt || sess.createdAt || 0).getTime();
          if (now - lastActiveTime > THIRTY_DAYS_MS) {
            status = 'expired';
          }
        }

        return {
          id: sess.id,
          userId: studentUid,
          deviceId: sess.deviceId || `DEV-${String(sess.id).slice(-8).toUpperCase()}`,
          deviceName: sess.deviceName || sess.deviceInfo || 'Unknown Device',
          deviceType: sess.deviceType || sess.platform || 'unknown',
          platform: sess.platform || sess.deviceType || 'unknown',
          os: sess.os || sess.platform || 'Unknown OS',
          browser: sess.browser || 'Unknown Browser',
          appVersion: sess.appVersion || 'Web',
          deviceInfo: sess.deviceInfo || `${sess.platform || 'Web'} • ${sess.browser || 'Browser'}`,
          isActive: Boolean(sess.isActive),
          status,
          createdAt: sess.createdAt || new Date(0).toISOString(),
          lastActiveAt: sess.lastActiveAt || sess.createdAt || new Date(0).toISOString(),
          revokedAt: sess.revokedAt || null,
          revokedReason: sess.revokedReason || null,
          revokedBy: sess.revokedBy || null,
        };
      });

      sanitizedSessions.sort((a, b) => {
        if (a.isActive && !b.isActive) return -1;
        if (!a.isActive && b.isActive) return 1;
        const timeA = new Date(a.lastActiveAt).getTime();
        const timeB = new Date(b.lastActiveAt).getTime();
        return timeB - timeA;
      });

      const totalActive = sanitizedSessions.filter((s) => s.isActive && s.status === 'active').length;
      const totalPrevious = sanitizedSessions.filter((s) => !s.isActive || s.status !== 'active').length;

      return res.status(200).json({
        ok: true,
        studentUid,
        totalSessions: sanitizedSessions.length,
        totalActive,
        totalPrevious,
        sessions: sanitizedSessions,
      });
    } catch (err: any) {
      if (isFirestoreQuotaExhaustedError(err)) {
        return res.status(429).json({
          ok: false,
          code: 'RESOURCE_EXHAUSTED',
          error: 'Firestore daily quota exceeded. Quota resets daily at midnight Pacific Time.',
        });
      }
      console.error('[StudentSessions] Error fetching sessions for student:', studentUid, err);
      return res.status(500).json({
        ok: false,
        error: 'Failed to retrieve student login sessions.',
      });
    }
  });

  /**
   * POST /api/admin/student-sessions/:studentUid/revoke
   * Revokes a single specific session of the student
   */
  router.post('/:studentUid/revoke', async (req: Request, res: Response) => {
    const { studentUid } = req.params;
    const { sessionId, reason } = req.body || {};

    if (
      !studentUid ||
      typeof studentUid !== 'string' ||
      !SAFE_ID_REGEX.test(studentUid) ||
      !sessionId ||
      typeof sessionId !== 'string' ||
      !SAFE_ID_REGEX.test(sessionId)
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Invalid or missing studentUid or sessionId parameter.',
      });
    }

    const verifiedAdmin = req.verifiedAdmin!;
    const callerIdToken = req.callerIdToken!;
    const nowIso = new Date().toISOString();
    const revocationReason = String(reason || 'admin_force_logout').slice(0, 120);
    const revokeFields = {
      isActive: false,
      status: 'revoked',
      revokedAt: nowIso,
      revokedReason: revocationReason,
      revokedBy: verifiedAdmin.email,
    };

    try {
      const readiness = getFirebaseAdminReadiness();
      const adminDb = readiness.hasServiceAccountEnv ? getAdminFirestorePrepared() : null;
      let updated = false;

      if (adminDb) {
        try {
          const sessionRef = adminDb
            .collection('users')
            .doc(studentUid)
            .collection('sessions')
            .doc(sessionId);

          const snap = await sessionRef.get();
          if (snap.exists) {
            await sessionRef.update(revokeFields);
            updated = true;
          }
        } catch (dbErr) {
          if (isFirestoreQuotaExhaustedError(dbErr)) {
            return res.status(429).json({
              ok: false,
              code: 'RESOURCE_EXHAUSTED',
              error: 'Firestore daily quota exceeded. Quota resets daily at midnight Pacific Time.',
            });
          }
          console.warn('[StudentSessions] Admin DB session update failed, using caller-authenticated REST:', dbErr);
        }
      }

      if (!updated) {
        try {
          await updateSessionViaRest(studentUid, sessionId, revokeFields, callerIdToken);
        } catch (restErr: any) {
          if (isFirestoreQuotaExhaustedError(restErr)) {
            return res.status(429).json({
              ok: false,
              code: 'RESOURCE_EXHAUSTED',
              error: 'Firestore daily quota exceeded. Quota resets daily at midnight Pacific Time.',
            });
          }
          if (restErr?.status !== 404) {
            throw restErr;
          }
        }
      }

      // Only invoke Admin Auth token revocation when explicit service account credentials are configured
      // (avoids 403 Identity Toolkit API errors from preview sandbox ADC credentials).
      if (readiness.hasServiceAccountEnv) {
        try {
          const adminApp = getAdminApp();
          if (adminApp) {
            await getAuth(adminApp).revokeRefreshTokens(studentUid);
          }
        } catch (authErr) {
          console.warn('[StudentSessions] Notice on revokeRefreshTokens:', authErr);
        }
      }

      await recordSessionAuditLog({
        action: 'revoke_student_session',
        admin: verifiedAdmin,
        idToken: callerIdToken,
        targetUserId: studentUid,
        sessionId,
        details: { reason: revocationReason },
      });

      return res.status(200).json({
        ok: true,
        message: 'Device session successfully revoked and forced to logout.',
        sessionId,
        studentUid,
      });
    } catch (err: any) {
      if (isFirestoreQuotaExhaustedError(err)) {
        return res.status(429).json({
          ok: false,
          code: 'RESOURCE_EXHAUSTED',
          error: 'Firestore daily quota exceeded. Quota resets daily at midnight Pacific Time.',
        });
      }
      console.error('[StudentSessions] Error revoking session:', err);
      return res.status(500).json({
        ok: false,
        error: 'Failed to revoke student session.',
      });
    }
  });

  /**
   * POST /api/admin/student-sessions/:studentUid/revoke-all
   * Revokes ALL active sessions for the student, forcing logout across all devices
   */
  router.post('/:studentUid/revoke-all', async (req: Request, res: Response) => {
    const { studentUid } = req.params;
    const { reason } = req.body || {};

    if (!studentUid || typeof studentUid !== 'string' || !SAFE_ID_REGEX.test(studentUid)) {
      return res.status(400).json({
        ok: false,
        error: 'Invalid student UID parameter.',
      });
    }

    const verifiedAdmin = req.verifiedAdmin!;
    const callerIdToken = req.callerIdToken!;
    const nowIso = new Date().toISOString();
    const revocationReason = String(reason || 'admin_logout_all').slice(0, 120);
    const revokeFields = {
      isActive: false,
      status: 'revoked',
      revokedAt: nowIso,
      revokedReason: revocationReason,
      revokedBy: verifiedAdmin.email,
    };

    try {
      const readiness = getFirebaseAdminReadiness();
      const adminDb = readiness.hasServiceAccountEnv ? getAdminFirestorePrepared() : null;
      let revokedCount = 0;
      let handledByAdmin = false;

      if (adminDb) {
        try {
          const sessionsSnap = await adminDb
            .collection('users')
            .doc(studentUid)
            .collection('sessions')
            .where('isActive', '==', true)
            .limit(25)
            .get();

          const batch = adminDb.batch();
          sessionsSnap.docs.forEach((docSnap) => {
            batch.update(docSnap.ref, revokeFields);
            revokedCount++;
          });

          if (revokedCount > 0) {
            await batch.commit();
          }
          handledByAdmin = true;
        } catch (dbErr) {
          if (isFirestoreQuotaExhaustedError(dbErr)) {
            return res.status(429).json({
              ok: false,
              code: 'RESOURCE_EXHAUSTED',
              error: 'Firestore daily quota exceeded. Quota resets daily at midnight Pacific Time.',
            });
          }
          console.warn('[StudentSessions] Admin DB batch revoke-all failed, using caller-authenticated REST:', dbErr);
        }
      }

      if (!handledByAdmin) {
        const allSessions = await listStudentSessionsViaRest(studentUid, callerIdToken);
        const activeSessions = allSessions.filter((s) => s.isActive === true);
        await Promise.all(
          activeSessions.map((s) =>
            updateSessionViaRest(studentUid, s.id, revokeFields, callerIdToken)
          )
        );
        revokedCount = activeSessions.length;
      }

      if (readiness.hasServiceAccountEnv) {
        try {
          const adminApp = getAdminApp();
          if (adminApp) {
            await getAuth(adminApp).revokeRefreshTokens(studentUid);
          }
        } catch (authErr) {
          console.warn('[StudentSessions] Notice on revokeRefreshTokens:', authErr);
        }
      }

      await recordSessionAuditLog({
        action: 'revoke_all_student_sessions',
        admin: verifiedAdmin,
        idToken: callerIdToken,
        targetUserId: studentUid,
        details: { count: revokedCount, reason: revocationReason },
      });

      return res.status(200).json({
        ok: true,
        message: `Successfully logged out student from all devices (${revokedCount} active sessions closed).`,
        revokedCount,
        studentUid,
      });
    } catch (err: any) {
      if (isFirestoreQuotaExhaustedError(err)) {
        return res.status(429).json({
          ok: false,
          code: 'RESOURCE_EXHAUSTED',
          error: 'Firestore daily quota exceeded. Quota resets daily at midnight Pacific Time.',
        });
      }
      console.error('[StudentSessions] Error revoking all sessions for student:', studentUid, err);
      return res.status(500).json({
        ok: false,
        error: 'Failed to logout student from all devices.',
      });
    }
  });

  return router;
}
