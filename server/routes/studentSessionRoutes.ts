import express, { type Request, type Response, type Router } from 'express';
import { getAuth } from 'firebase-admin/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  addDoc,
  serverTimestamp,
  query,
  where,
  getFirestore,
} from 'firebase/firestore';
import { getApp, getApps, initializeApp } from 'firebase/app';
import firebaseConfig from '../../firebase-applet-config.json';
import { getAdminApp, getAdminFirestorePrepared } from '../firebaseAdmin';
import { defaultVerifyAdminIdToken, type VerifiedAdminContext } from '../auth/adminAuthVerifier';

const SOLE_SUPER_ADMIN_EMAIL = 'raufurrahimssc2027@gmail.com';

function getFallbackClientDb() {
  const firebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
  const customDbId =
    firebaseConfig.firestoreDatabaseId &&
    firebaseConfig.firestoreDatabaseId !== '(default)' &&
    firebaseConfig.firestoreDatabaseId.trim().length > 0
      ? firebaseConfig.firestoreDatabaseId.trim()
      : undefined;
  return customDbId ? getFirestore(firebaseApp, customDbId) : getFirestore(firebaseApp);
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
  next();
}

/**
 * Record an audit log event into adminActivity collection
 */
async function recordSessionAuditLog(params: {
  action: 'revoke_student_session' | 'revoke_all_student_sessions';
  admin: VerifiedAdminContext;
  targetUserId: string;
  sessionId?: string;
  details?: Record<string, any>;
}) {
  const nowIso = new Date().toISOString();
  const adminDb = getAdminFirestorePrepared();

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

  try {
    if (adminDb) {
      await adminDb.collection('adminActivity').add(auditEntry);
      return;
    }
  } catch (err) {
    console.warn('[SessionAuditLog] Admin DB write failed, trying client db:', err);
  }

  try {
    const clientDb = getFallbackClientDb();
    await addDoc(collection(clientDb, 'adminActivity'), {
      ...auditEntry,
      timestamp: serverTimestamp(),
    });
  } catch (err) {
    console.error('[SessionAuditLog] Failed to record audit log:', err);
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
    if (!studentUid || typeof studentUid !== 'string' || !/^[a-zA-Z0-9_\-:.]{1,128}$/.test(studentUid)) {
      return res.status(400).json({ ok: false, error: 'Invalid student UID parameter.' });
    }

    try {
      const adminDb = getAdminFirestorePrepared();
      let sessions: any[] = [];

      if (adminDb) {
        try {
          const snapshot = await adminDb
            .collection('users')
            .doc(studentUid)
            .collection('sessions')
            .get();

          sessions = snapshot.docs.map((docSnap) => ({
            id: docSnap.id,
            ...docSnap.data(),
          }));
        } catch (dbErr) {
          console.warn('[StudentSessions] Admin DB fetch failed, using fallback client db:', dbErr);
        }
      }

      if (sessions.length === 0) {
        const clientDb = getFallbackClientDb();
        const snap = await getDocs(collection(clientDb, 'users', studentUid, 'sessions'));
        sessions = snap.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));
      }

      // Compute status for each session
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

        // Return clean, non-secret session details
        return {
          id: sess.id,
          userId: studentUid,
          deviceId: sess.deviceId || `DEV-${sess.id.slice(-8).toUpperCase()}`,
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

      // Sort: active sessions first (most recently active), then previous sessions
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

    if (!studentUid || typeof studentUid !== 'string' || !sessionId || typeof sessionId !== 'string') {
      return res.status(400).json({
        ok: false,
        error: 'Missing studentUid or sessionId parameter.',
      });
    }

    const verifiedAdmin = req.verifiedAdmin!;
    const nowIso = new Date().toISOString();
    const revocationReason = (reason || 'admin_force_logout').slice(0, 120);

    try {
      const adminDb = getAdminFirestorePrepared();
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
            await sessionRef.update({
              isActive: false,
              revokedAt: nowIso,
              revokedReason: revocationReason,
              revokedBy: verifiedAdmin.email,
            });
            updated = true;
          }
        } catch (dbErr) {
          console.warn('[StudentSessions] Admin DB session update failed, trying fallback client db:', dbErr);
        }
      }

      if (!updated) {
        try {
          const clientDb = getFallbackClientDb();
          const sessionDocRef = doc(clientDb, 'users', studentUid, 'sessions', sessionId);
          await updateDoc(sessionDocRef, {
            isActive: false,
            revokedAt: nowIso,
            revokedReason: revocationReason,
            revokedBy: verifiedAdmin.email,
          });
        } catch (clientDbErr) {
          console.warn('[StudentSessions] Client fallback DB update notice:', clientDbErr);
        }
      }

      try {
        const adminApp = getAdminApp();
        if (adminApp) {
          await getAuth(adminApp).revokeRefreshTokens(studentUid);
        }
      } catch (authErr) {
        console.warn('[StudentSessions] Notice on revokeRefreshTokens:', authErr);
      }

      // Record in Admin Audit Logs
      await recordSessionAuditLog({
        action: 'revoke_student_session',
        admin: verifiedAdmin,
        targetUserId: studentUid,
        sessionId,
        details: { reason: revocationReason },
      });

      console.log(`[StudentSessions] Admin ${verifiedAdmin.email} revoked session ${sessionId} for student ${studentUid}`);

      return res.status(200).json({
        ok: true,
        message: 'Device session successfully revoked and forced to logout.',
        sessionId,
        studentUid,
      });
    } catch (err: any) {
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

    if (!studentUid || typeof studentUid !== 'string' || !/^[a-zA-Z0-9_\-:.]{1,128}$/.test(studentUid)) {
      return res.status(400).json({
        ok: false,
        error: 'Invalid student UID parameter.',
      });
    }

    const verifiedAdmin = req.verifiedAdmin!;
    const nowIso = new Date().toISOString();
    const revocationReason = (reason || 'admin_logout_all').slice(0, 120);

    try {
      const adminDb = getAdminFirestorePrepared();
      let revokedCount = 0;

      if (adminDb) {
        try {
          const sessionsSnap = await adminDb
            .collection('users')
            .doc(studentUid)
            .collection('sessions')
            .where('isActive', '==', true)
            .get();

          const batch = adminDb.batch();
          sessionsSnap.docs.forEach((docSnap) => {
            batch.update(docSnap.ref, {
              isActive: false,
              revokedAt: nowIso,
              revokedReason: revocationReason,
              revokedBy: verifiedAdmin.email,
            });
            revokedCount++;
          });

          if (revokedCount > 0) {
            await batch.commit();
          }
        } catch (dbErr) {
          console.warn('[StudentSessions] Admin DB batch revoke-all failed, trying client db:', dbErr);
        }
      }

      if (revokedCount === 0) {
        const clientDb = getFallbackClientDb();
        const qActive = query(
          collection(clientDb, 'users', studentUid, 'sessions'),
          where('isActive', '==', true)
        );
        const snap = await getDocs(qActive);
        const batch = writeBatch(clientDb);
        snap.docs.forEach((docSnap) => {
          batch.update(docSnap.ref, {
            isActive: false,
            revokedAt: nowIso,
            revokedReason: revocationReason,
            revokedBy: verifiedAdmin.email,
          });
          revokedCount++;
        });
        if (revokedCount > 0) {
          await batch.commit();
        }
      }

      // Invalidate Firebase Auth refresh tokens if Admin SDK is available
      try {
        const adminApp = getAdminApp();
        if (adminApp) {
          await getAuth(adminApp).revokeRefreshTokens(studentUid);
          console.log(`[StudentSessions] Revoked Firebase Auth refresh tokens for student ${studentUid}`);
        }
      } catch (authErr) {
        console.warn('[StudentSessions] Notice on revokeRefreshTokens:', authErr);
      }

      // Record in Admin Audit Logs
      await recordSessionAuditLog({
        action: 'revoke_all_student_sessions',
        admin: verifiedAdmin,
        targetUserId: studentUid,
        details: { count: revokedCount, reason: revocationReason },
      });

      console.log(`[StudentSessions] Admin ${verifiedAdmin.email} revoked all ${revokedCount} sessions for student ${studentUid}`);

      return res.status(200).json({
        ok: true,
        message: `Successfully logged out student from all devices (${revokedCount} active sessions closed).`,
        revokedCount,
        studentUid,
      });
    } catch (err: any) {
      console.error('[StudentSessions] Error revoking all sessions for student:', studentUid, err);
      return res.status(500).json({
        ok: false,
        error: 'Failed to logout student from all devices.',
      });
    }
  });

  return router;
}
