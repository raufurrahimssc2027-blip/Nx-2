import { getAuth } from 'firebase-admin/auth';
import { getAdminApp, getAdminFirestorePrepared } from '../firebaseAdmin';

export const SOLE_SUPER_ADMIN_EMAIL = 'raufurrahimssc2027@gmail.com';
export const BOOTSTRAPPED_ADMIN_EMAILS = new Set(['eduvexeducation01@gmail.com']);

export interface VerifiedAdminContext {
  uid: string;
  email: string;
  role: 'super_admin' | 'admin';
}

export type AdminAuthVerifier = (
  idToken: string
) => Promise<{ ok: true; admin: VerifiedAdminContext } | { ok: false; status: 401 | 403; error: string }>;

declare global {
  namespace Express {
    interface Request {
      verifiedAdmin?: VerifiedAdminContext;
    }
  }
}

export async function defaultVerifyAdminIdToken(
  idToken: string
): Promise<{ ok: true; admin: VerifiedAdminContext } | { ok: false; status: 401 | 403; error: string }> {
  const adminApp = getAdminApp();
  if (!adminApp) {
    return {
      ok: false,
      status: 401,
      error: 'Firebase Admin SDK is not initialized on the server.',
    };
  }

  try {
    const decoded = await getAuth(adminApp).verifyIdToken(idToken);
    const email = (decoded.email || '').toLowerCase().trim();
    const uid = (decoded.uid || '').trim();
    const isVerifiedEmail = Boolean(
      decoded.email_verified || decoded.firebase?.sign_in_provider === 'google.com'
    );

    if (!uid) {
      return { ok: false, status: 401, error: 'Invalid authentication token.' };
    }

    if (isVerifiedEmail && email === SOLE_SUPER_ADMIN_EMAIL) {
      return {
        ok: true,
        admin: { uid, email, role: 'super_admin' },
      };
    }

    if (isVerifiedEmail && email && BOOTSTRAPPED_ADMIN_EMAILS.has(email)) {
      return {
        ok: true,
        admin: { uid, email, role: 'admin' },
      };
    }

    const db = getAdminFirestorePrepared();
    if (!db) {
      return { ok: false, status: 403, error: 'Admin verification database unavailable.' };
    }

    const snap = await db.collection('admins').doc(uid).get();
    if (snap.exists) {
      const data = snap.data() as Record<string, unknown> | undefined;
      if (
        data?.active === true &&
        data?.role === 'admin' &&
        String(data?.grantedBy || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL
      ) {
        return {
          ok: true,
          admin: { uid, email: email || String(data.email || ''), role: 'admin' },
        };
      }
    }

    if (isVerifiedEmail && email) {
      const inviteQuery = await db.collection('admins').where('email', '==', email).get();
      const validInvite = inviteQuery.docs.find((d) => {
        const fd = d.data() as Record<string, unknown>;
        return (
          fd.active === true &&
          fd.role === 'admin' &&
          String(fd.grantedBy || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL
        );
      });
      if (validInvite) {
        return {
          ok: true,
          admin: { uid, email, role: 'admin' },
        };
      }
    }

    return { ok: false, status: 403, error: 'Admin privileges required.' };
  } catch {
    return { ok: false, status: 401, error: 'Invalid or expired Firebase ID token.' };
  }
}
