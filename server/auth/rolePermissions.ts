import type { Request } from 'express';
import {
  initializeApp as initializeAdminApp,
  getApps as getAdminApps,
  getApp as getAdminAppInstance,
  type App as AdminApp,
} from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { getAdminFirestorePrepared } from '../firebaseAdmin';

export const SOLE_SUPER_ADMIN_EMAIL = 'raufurrahimssc2027@gmail.com';
export const BOOTSTRAP_SUPERADMIN_EMAILS = new Set([
  SOLE_SUPER_ADMIN_EMAIL,
]);
export const BOOTSTRAP_ADMIN_EMAILS = new Set([
  'eduvexeducation01@gmail.com',
]);

export interface UploaderPermissions {
  canCreateCourse?: boolean;
  canEditCourse?: boolean;
  canDeleteCourse?: boolean;
  canManageCategories?: boolean;
  canManageRoutines?: boolean;
  canManageChapterLibrary?: boolean;
  canManageCourseQuizzes?: boolean;
  canPublishNotifications?: boolean;
  courseScope?: 'all' | 'selected';
  allowedCourseIds?: string[];
}

export interface UploaderRecord {
  uid: string;
  email: string;
  active: boolean;
  role: 'uploader';
  displayName?: string;
  permissions: UploaderPermissions;
}

export type CallerRole = 'super_admin' | 'admin' | 'uploader' | 'student';

export interface VerifiedCallerContext {
  uid: string;
  email: string;
  emailVerified: boolean;
  role: CallerRole;
  idToken: string;
  adminRole?: 'super_admin' | 'admin';
  uploader: UploaderRecord | null;
}

export interface DecodedFirebaseIdentity {
  uid: string;
  email?: string;
  email_verified?: boolean;
  firebase?: { sign_in_provider?: string };
}

export interface RoleStoreAdapter {
  getAdminDoc(uid: string, email: string, emailVerified: boolean, idToken: string): Promise<Record<string, any> | null>;
  getUploaderDoc(uid: string, email: string, emailVerified: boolean, idToken: string): Promise<Record<string, any> | null>;
}

export interface RoleResolutionDeps {
  verifyIdToken?: (idToken: string) => Promise<DecodedFirebaseIdentity>;
  roleStore?: RoleStoreAdapter;
}

let _roleVerifyApp: AdminApp | null = null;

function getRoleVerifierApp(): AdminApp {
  if (_roleVerifyApp) return _roleVerifyApp;
  const projectId = (firebaseConfig.projectId || '').trim();
  const existing = getAdminApps().find((a) => a.name === 'nexora-role-verifier');
  if (existing) {
    _roleVerifyApp = existing;
    return _roleVerifyApp;
  }
  if (getAdminApps().length > 0) {
    _roleVerifyApp = getAdminAppInstance();
    return _roleVerifyApp;
  }
  _roleVerifyApp = initializeAdminApp({ projectId }, 'nexora-role-verifier');
  return _roleVerifyApp;
}

export function extractBearerToken(req: Request): string {
  const raw = req.header('authorization') || req.header('Authorization') || '';
  if (!raw.toLowerCase().startsWith('bearer ')) return '';
  return raw.slice(7).trim();
}

function getFirestoreDatabaseSegment(): string {
  const rawDb = (firebaseConfig.firestoreDatabaseId || '').trim();
  return rawDb && rawDb !== '(default)' ? rawDb : '(default)';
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

function parseRestFields(fields: Record<string, any> | undefined): Record<string, any> {
  const data: Record<string, any> = {};
  if (!fields || typeof fields !== 'object') return data;
  for (const [k, v] of Object.entries(fields)) {
    data[k] = fromFirestoreValue(v);
  }
  return data;
}

async function readCollectionDocViaRest(
  collectionName: string,
  docId: string,
  idToken: string
): Promise<Record<string, any> | null> {
  const projectId = encodeURIComponent((firebaseConfig.projectId || '').trim());
  const dbId = encodeURIComponent(getFirestoreDatabaseSegment());
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404 || !res.ok) return null;
  const json: any = await res.json().catch(() => null);
  if (!json?.fields) return null;
  return parseRestFields(json.fields);
}

async function queryCollectionByEmailViaRest(
  collectionName: string,
  email: string,
  idToken: string
): Promise<Array<Record<string, any>>> {
  const projectId = encodeURIComponent((firebaseConfig.projectId || '').trim());
  const dbId = encodeURIComponent(getFirestoreDatabaseSegment());
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents:runQuery`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: collectionName }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'email' },
            op: 'EQUAL',
            value: { stringValue: email },
          },
        },
        limit: 5,
      },
    }),
  });
  if (!res.ok) return [];
  const rows = (await res.json().catch(() => [])) as Array<{ document?: { name?: string; fields?: Record<string, any> } }>;
  return rows
    .filter((row) => Boolean(row.document?.fields))
    .map((row) => {
      const id = String(row.document?.name || '').split('/').pop() || '';
      return {
        ...parseRestFields(row.document?.fields),
        uid: parseRestFields(row.document?.fields).uid || id,
      };
    });
}

function isValidAdminDocument(data: Record<string, any> | null | undefined): boolean {
  if (!data || data.active !== true) return false;
  const role = String(data.role || '').trim();
  const docEmail = String(data.email || '').toLowerCase().trim();
  const grantedBy = String(data.grantedBy || '').toLowerCase().trim();

  if (docEmail === SOLE_SUPER_ADMIN_EMAIL || BOOTSTRAP_ADMIN_EMAILS.has(docEmail)) {
    return true;
  }
  if (role === 'super_admin') {
    return docEmail === SOLE_SUPER_ADMIN_EMAIL;
  }
  return role === 'admin' && grantedBy === SOLE_SUPER_ADMIN_EMAIL;
}

const ROLE_STORE_CACHE_TTL_MS = 5 * 60 * 1000;
const ROLE_STORE_CACHE_MAX_ENTRIES = 2000;

interface CachedRoleDoc {
  value: Record<string, any> | null;
  cachedAt: number;
}

const adminDocCache = new Map<string, CachedRoleDoc>();
const uploaderDocCache = new Map<string, CachedRoleDoc>();

function readRoleCache(cache: Map<string, CachedRoleDoc>, key: string): { hit: boolean; value: Record<string, any> | null } {
  const entry = cache.get(key);
  if (!entry) return { hit: false, value: null };
  if (Date.now() - entry.cachedAt >= ROLE_STORE_CACHE_TTL_MS) {
    cache.delete(key);
    return { hit: false, value: null };
  }
  return { hit: true, value: entry.value };
}

function writeRoleCache(cache: Map<string, CachedRoleDoc>, key: string, value: Record<string, any> | null): void {
  if (cache.size >= ROLE_STORE_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, cachedAt: Date.now() });
}

const defaultRoleStore: RoleStoreAdapter = {
  async getAdminDoc(uid, email, emailVerified, idToken) {
    const cacheKey = `${uid}::${email}::${emailVerified ? '1' : '0'}`;
    const cached = readRoleCache(adminDocCache, cacheKey);
    if (cached.hit) return cached.value;

    const adminDb = getAdminFirestorePrepared();
    if (adminDb) {
      try {
        const snap = await adminDb.collection('admins').doc(uid).get();
        if (snap.exists) {
          const data = snap.data() as Record<string, any>;
          if (isValidAdminDocument(data)) {
            writeRoleCache(adminDocCache, cacheKey, data);
            return data;
          }
        }
        if (emailVerified && email) {
          const inviteSnap = await adminDb.collection('admins').where('email', '==', email).get();
          const matched = inviteSnap.docs.find((d) => isValidAdminDocument(d.data() as Record<string, any>));
          if (matched) {
            const data = matched.data() as Record<string, any>;
            writeRoleCache(adminDocCache, cacheKey, data);
            return data;
          }
        }
        writeRoleCache(adminDocCache, cacheKey, null);
        return null;
      } catch {
        // Fallback to caller-authenticated Firestore REST lookup
      }
    }

    try {
      const restDoc = await readCollectionDocViaRest('admins', uid, idToken);
      if (isValidAdminDocument(restDoc)) {
        writeRoleCache(adminDocCache, cacheKey, restDoc);
        return restDoc;
      }

      if (emailVerified && email) {
        const invites = await queryCollectionByEmailViaRest('admins', email, idToken);
        const matched = invites.find((d) => isValidAdminDocument(d));
        if (matched) {
          writeRoleCache(adminDocCache, cacheKey, matched);
          return matched;
        }
      }
    } catch {
      // Ignore lookup failures and fail closed (do not cache failed lookups)
    }

    return null;
  },

  async getUploaderDoc(uid, email, emailVerified, idToken) {
    const cacheKey = `${uid}::${email}::${emailVerified ? '1' : '0'}`;
    const cached = readRoleCache(uploaderDocCache, cacheKey);
    if (cached.hit) return cached.value;

    const adminDb = getAdminFirestorePrepared();
    if (adminDb) {
      try {
        const snap = await adminDb.collection('uploaders').doc(uid).get();
        if (snap.exists) {
          const data = { ...(snap.data() as Record<string, any>), uid };
          writeRoleCache(uploaderDocCache, cacheKey, data);
          return data;
        }
        if (emailVerified && email) {
          const inviteSnap = await adminDb.collection('uploaders').where('email', '==', email).get();
          if (!inviteSnap.empty) {
            const first = inviteSnap.docs[0];
            const data = { ...(first.data() as Record<string, any>), uid: first.id };
            writeRoleCache(uploaderDocCache, cacheKey, data);
            return data;
          }
        }
        writeRoleCache(uploaderDocCache, cacheKey, null);
        return null;
      } catch {
        // Fallback to caller-authenticated Firestore REST lookup
      }
    }

    try {
      const restDoc = await readCollectionDocViaRest('uploaders', uid, idToken);
      if (restDoc) {
        const data = { ...restDoc, uid };
        writeRoleCache(uploaderDocCache, cacheKey, data);
        return data;
      }

      if (emailVerified && email) {
        const invites = await queryCollectionByEmailViaRest('uploaders', email, idToken);
        if (invites.length > 0) {
          writeRoleCache(uploaderDocCache, cacheKey, invites[0]);
          return invites[0];
        }
      }
    } catch {
      // Ignore lookup failures and fail closed (do not cache failed lookups)
    }

    return null;
  },
};

function normalizeUploaderRecord(uid: string, email: string, data: Record<string, any>): UploaderRecord | null {
  const role = String(data.role || '').trim();
  if (role !== 'uploader') {
    return null;
  }

  const rawPerms = (data.permissions && typeof data.permissions === 'object' ? data.permissions : {}) as Record<string, any>;
  const allowedCourseIds = Array.isArray(rawPerms.allowedCourseIds)
    ? rawPerms.allowedCourseIds
        .filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id: string) => id.trim())
    : undefined;

  return {
    uid: String(data.uid || uid).trim(),
    email: String(data.email || email).toLowerCase().trim(),
    active: data.active === true,
    role: 'uploader',
    displayName: typeof data.displayName === 'string' ? data.displayName.trim() : undefined,
    permissions: {
      canCreateCourse: rawPerms.canCreateCourse === true,
      canEditCourse: rawPerms.canEditCourse === true,
      canDeleteCourse: rawPerms.canDeleteCourse === true,
      canManageCategories: rawPerms.canManageCategories === true,
      canManageRoutines: rawPerms.canManageRoutines === true,
      canManageChapterLibrary: rawPerms.canManageChapterLibrary === true,
      canManageCourseQuizzes: rawPerms.canManageCourseQuizzes === true,
      canPublishNotifications:
        typeof rawPerms.canPublishNotifications === 'boolean'
          ? rawPerms.canPublishNotifications
          : undefined,
      courseScope: rawPerms.courseScope === 'selected' ? 'selected' : 'all',
      allowedCourseIds,
    },
  };
}

export async function defaultVerifyFirebaseIdToken(idToken: string): Promise<DecodedFirebaseIdentity> {
  const decoded = await getAuth(getRoleVerifierApp()).verifyIdToken(idToken);
  return {
    uid: String(decoded.uid || '').trim(),
    email: decoded.email,
    email_verified: decoded.email_verified,
    firebase: decoded.firebase,
  };
}

/**
 * Verifies a Firebase Bearer token and authoritatively resolves the caller's role
 * from bootstrap superadmins, /admins/{uid}, and /uploaders/{uid}.
 * Admin always takes precedence over Uploader. Client-supplied roles are never consulted.
 */
export async function resolveCallerAuthContext(
  idToken: string,
  deps: RoleResolutionDeps = {}
): Promise<
  | { ok: true; context: VerifiedCallerContext }
  | { ok: false; status: 401; error: string }
> {
  const cleanToken = String(idToken || '').trim();
  if (!cleanToken) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Missing Firebase Bearer token.',
    };
  }

  const verifyFn = deps.verifyIdToken || defaultVerifyFirebaseIdToken;
  const store = deps.roleStore || defaultRoleStore;

  let decoded: DecodedFirebaseIdentity;
  try {
    decoded = await verifyFn(cleanToken);
  } catch {
    return {
      ok: false,
      status: 401,
      error: 'Invalid or expired Firebase authentication token.',
    };
  }

  const uid = String(decoded.uid || '').trim();
  const email = String(decoded.email || '').toLowerCase().trim();
  const emailVerified = Boolean(
    decoded.email_verified || decoded.firebase?.sign_in_provider === 'google.com'
  );

  if (!uid) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid Firebase user identity.',
    };
  }

  // 1a. Sole Super Admin check (requires verified email)
  if (emailVerified && email === SOLE_SUPER_ADMIN_EMAIL) {
    return {
      ok: true,
      context: {
        uid,
        email,
        emailVerified: true,
        role: 'super_admin',
        adminRole: 'super_admin',
        idToken: cleanToken,
        uploader: null,
      },
    };
  }

  // 1b. Bootstrapped regular Admin check (requires verified email, matches firestore.rules isBootstrappedAdmin)
  if (emailVerified && email && BOOTSTRAP_ADMIN_EMAILS.has(email)) {
    return {
      ok: true,
      context: {
        uid,
        email,
        emailVerified: true,
        role: 'admin',
        adminRole: 'admin',
        idToken: cleanToken,
        uploader: null,
      },
    };
  }

  // 2. Admin doc verification (/admins/{uid} or verified email invite)
  const adminDoc = await store.getAdminDoc(uid, email, emailVerified, cleanToken);
  if (isValidAdminDocument(adminDoc)) {
    const resolvedEmail = email || String(adminDoc?.email || '').toLowerCase().trim();
    const resolvedAdminRole =
      resolvedEmail === SOLE_SUPER_ADMIN_EMAIL ? 'super_admin' : 'admin';
    return {
      ok: true,
      context: {
        uid,
        email: resolvedEmail,
        emailVerified,
        role: resolvedAdminRole,
        adminRole: resolvedAdminRole,
        idToken: cleanToken,
        uploader: null,
      },
    };
  }

  // 3. Uploader doc verification (/uploaders/{uid})
  const uploaderDoc = await store.getUploaderDoc(uid, email, emailVerified, cleanToken);
  if (uploaderDoc) {
    const uploader = normalizeUploaderRecord(uid, email, uploaderDoc);
    if (uploader && uploader.active === true) {
      return {
        ok: true,
        context: {
          uid,
          email: email || uploader.email,
          emailVerified,
          role: 'uploader',
          idToken: cleanToken,
          uploader,
        },
      };
    }

    // Inactive uploader resolves safely as non-privileged student with disabled uploader reference
    return {
      ok: true,
      context: {
        uid,
        email: email || String(uploaderDoc.email || '').toLowerCase().trim(),
        emailVerified,
        role: 'student',
        idToken: cleanToken,
        uploader: uploader || null,
      },
    };
  }

  // 4. Standard Student identity
  return {
    ok: true,
    context: {
      uid,
      email,
      emailVerified,
      role: 'student',
      idToken: cleanToken,
      uploader: null,
    },
  };
}

export async function verifyBearerAndResolveRole(
  req: Request,
  deps: RoleResolutionDeps = {}
): Promise<
  | { ok: true; context: VerifiedCallerContext }
  | { ok: false; status: 401; error: string }
> {
  const idToken = extractBearerToken(req);
  if (!idToken) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Missing Firebase Bearer token.',
    };
  }
  return resolveCallerAuthContext(idToken, deps);
}

// --- REUSABLE BACKEND PERMISSION HELPERS ---

export function isSuperAdmin(ctx: VerifiedCallerContext | null | undefined): boolean {
  return Boolean(ctx && ctx.role === 'super_admin');
}

export function isAdmin(ctx: VerifiedCallerContext | null | undefined): boolean {
  return Boolean(ctx && (ctx.role === 'super_admin' || ctx.role === 'admin'));
}

export function isActiveUploader(ctx: VerifiedCallerContext | null | undefined): boolean {
  return Boolean(
    ctx &&
      ctx.role === 'uploader' &&
      ctx.uploader &&
      ctx.uploader.active === true &&
      ctx.uploader.role === 'uploader'
  );
}

export function uploaderHasCourseScopeAccess(
  ctx: VerifiedCallerContext | null | undefined,
  courseId: string
): boolean {
  if (!isActiveUploader(ctx) || !ctx?.uploader) return false;
  const cleanCourseId = String(courseId || '').trim();
  if (!cleanCourseId) return false;

  const perms = ctx.uploader.permissions || {};
  if (perms.courseScope === 'selected') {
    return Array.isArray(perms.allowedCourseIds) && perms.allowedCourseIds.includes(cleanCourseId);
  }
  if (Array.isArray(perms.allowedCourseIds) && perms.allowedCourseIds.length > 0) {
    return perms.allowedCourseIds.includes(cleanCourseId);
  }
  return true;
}

export function uploaderCanEditCourse(
  ctx: VerifiedCallerContext | null | undefined,
  courseId: string
): boolean {
  if (!isActiveUploader(ctx) || !ctx?.uploader) return false;
  if (ctx.uploader.permissions?.canEditCourse !== true) return false;
  return uploaderHasCourseScopeAccess(ctx, courseId);
}

export function uploaderCanManageRoutines(
  ctx: VerifiedCallerContext | null | undefined
): boolean {
  if (!isActiveUploader(ctx) || !ctx?.uploader) return false;
  return ctx.uploader.permissions?.canManageRoutines === true;
}

export function uploaderCanManageCourseQuizzes(
  ctx: VerifiedCallerContext | null | undefined,
  courseId?: string
): boolean {
  if (!isActiveUploader(ctx) || !ctx?.uploader) return false;
  if (ctx.uploader.permissions?.canManageCourseQuizzes !== true) return false;
  if (typeof courseId === 'string' && courseId.trim().length > 0) {
    return uploaderHasCourseScopeAccess(ctx, courseId);
  }
  return true;
}

export function uploaderCanPublishCourseUpdateNotification(
  ctx: VerifiedCallerContext | null | undefined,
  courseId: string
): boolean {
  if (!isActiveUploader(ctx) || !ctx?.uploader) return false;
  const perms = ctx.uploader.permissions || {};
  if (perms.canPublishNotifications === false) return false;

  const hasContentPermission =
    perms.canPublishNotifications === true ||
    perms.canEditCourse === true ||
    perms.canCreateCourse === true;

  if (!hasContentPermission) return false;
  return uploaderHasCourseScopeAccess(ctx, courseId);
}
