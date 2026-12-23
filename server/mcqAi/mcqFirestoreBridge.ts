import type { Request } from 'express';
import firebaseConfig from '../../firebase-applet-config.json';
import { getAdminFirestorePrepared } from '../firebaseAdmin';
import {
  extractBearerToken,
  isAdmin,
  resolveCallerAuthContext,
  type RoleResolutionDeps,
} from '../auth/rolePermissions';

export interface VerifiedMcqAdminCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  role: 'super_admin' | 'admin';
  idToken: string;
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

function buildRestDocUrl(docPath: string): string {
  const cleanPath = docPath
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `https://firestore.googleapis.com/v1/${buildRestBasePath()}/${cleanPath}`;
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

function encodeFieldsForRest(data: Record<string, any>): Record<string, Record<string, unknown>> {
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

function sanitizeUndefinedFields(obj: Record<string, any>): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      clean[k] = v;
    }
  }
  return clean;
}

export function isFirestoreQuotaExhaustedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; status?: unknown; message?: unknown };
  const code = e.code;
  const msg = String(e.message || err).toLowerCase();
  return (
    code === 8 ||
    code === '8' ||
    code === 'RESOURCE_EXHAUSTED' ||
    code === 'resource-exhausted' ||
    e.status === 429 ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('quota limit') ||
    msg.includes('(429)')
  );
}

function buildRestStatusError(status: number, message: string): Error & { status: number; code?: string } {
  const err = new Error(message) as Error & { status: number; code?: string };
  err.status = status;
  if (status === 429) {
    err.code = 'resource-exhausted';
  }
  return err;
}

export async function verifyCentralMcqAdminRequest(
  req: Request,
  deps: RoleResolutionDeps = {}
): Promise<
  | { ok: true; admin: VerifiedMcqAdminCaller }
  | { ok: false; status: 401 | 403; error: string }
> {
  const idToken = extractBearerToken(req);
  if (!idToken) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Missing Firebase Bearer token.',
    };
  }

  const resolved = await resolveCallerAuthContext(idToken, deps);
  if (!resolved.ok) {
    return {
      ok: false,
      status: 401,
      error: 'সেশন মেয়াদোত্তীর্ণ হয়েছে অথবা টোকেন সঠিক নয়। পুনরায় লগইন করুন।',
    };
  }

  const ctx = resolved.context;
  if (!isAdmin(ctx) || !ctx.adminRole) {
    return {
      ok: false,
      status: 403,
      error: 'Admin privileges required. Student and Uploader accounts cannot access Central MCQ AI administration.',
    };
  }

  return {
    ok: true,
    admin: {
      uid: ctx.uid,
      email: ctx.email || `${ctx.uid}@nexora.edu`,
      emailVerified: ctx.emailVerified,
      role: ctx.adminRole,
      idToken: ctx.idToken,
    },
  };
}

export async function mcqFsGetDoc(
  docPath: string,
  idToken?: string
): Promise<{ exists: boolean; data: Record<string, any> }> {
  const [collectionName, docId] = docPath.replace(/^\/+/, '').split('/');
  const adminDb = getAdminFirestorePrepared();
  if (adminDb && collectionName && docId) {
    try {
      const snap = await adminDb.collection(collectionName).doc(docId).get();
      return {
        exists: snap.exists,
        data: snap.exists ? ((snap.data() as Record<string, any>) || {}) : {},
      };
    } catch (err) {
      if (isFirestoreQuotaExhaustedError(err)) throw err;
      // Fall back to Firestore REST with caller token
    }
  }

  const headers: Record<string, string> = {};
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(buildRestDocUrl(docPath), { method: 'GET', headers });
  if (res.status === 404) {
    return { exists: false, data: {} };
  }
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw buildRestStatusError(res.status, json?.error?.message || `Firestore GET failed (${res.status})`);
  }
  return {
    exists: true,
    data: parseRestDocument(json).data,
  };
}

export async function mcqFsSetDoc(
  docPath: string,
  data: Record<string, any>,
  idToken?: string
): Promise<void> {
  const clean = sanitizeUndefinedFields(data);
  const [collectionName, docId] = docPath.replace(/^\/+/, '').split('/');
  const adminDb = getAdminFirestorePrepared();
  if (adminDb && collectionName && docId) {
    try {
      await adminDb.collection(collectionName).doc(docId).set(clean);
      return;
    } catch (err) {
      if (isFirestoreQuotaExhaustedError(err)) throw err;
      // Fall back to Firestore REST with caller token
    }
  }

  if (!idToken) {
    throw new Error('Missing caller auth token for Firestore REST write.');
  }

  const res = await fetch(buildRestDocUrl(docPath), {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields: encodeFieldsForRest(clean) }),
  });

  if (!res.ok) {
    const json: any = await res.json().catch(() => ({}));
    throw buildRestStatusError(res.status, json?.error?.message || `Firestore PATCH failed (${res.status})`);
  }
}

export async function mcqFsUpdateDoc(
  docPath: string,
  updates: Record<string, any>,
  idToken?: string
): Promise<void> {
  const clean = sanitizeUndefinedFields(updates);
  const [collectionName, docId] = docPath.replace(/^\/+/, '').split('/');
  const adminDb = getAdminFirestorePrepared();
  if (adminDb && collectionName && docId) {
    try {
      await adminDb.collection(collectionName).doc(docId).set(clean, { merge: true });
      return;
    } catch (err) {
      if (isFirestoreQuotaExhaustedError(err)) throw err;
      // Fall back to Firestore REST
    }
  }

  if (!idToken) {
    throw new Error('Missing caller auth token for Firestore REST update.');
  }

  const params = new URLSearchParams();
  for (const key of Object.keys(clean)) {
    params.append('updateMask.fieldPaths', key);
  }
  const url = `${buildRestDocUrl(docPath)}?${params.toString()}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields: encodeFieldsForRest(clean) }),
  });

  if (!res.ok) {
    const json: any = await res.json().catch(() => ({}));
    throw new Error(json?.error?.message || `Firestore update PATCH failed (${res.status})`);
  }
}

export async function mcqFsListCollection(
  collectionName: string,
  idToken?: string
): Promise<Array<{ id: string; data: Record<string, any> }>> {
  const adminDb = getAdminFirestorePrepared();
  if (adminDb) {
    try {
      const snap = await adminDb.collection(collectionName).get();
      return snap.docs.map((d) => ({ id: d.id, data: (d.data() as Record<string, any>) || {} }));
    } catch (err) {
      if (isFirestoreQuotaExhaustedError(err)) throw err;
      // Fall back to Firestore REST
    }
  }

  const results: Array<{ id: string; data: Record<string, any> }> = [];
  let pageToken = '';
  const headers: Record<string, string> = {};
  if (idToken) headers.Authorization = `Bearer ${idToken}`;

  for (let page = 0; page < 50; page++) {
    const params = new URLSearchParams({ pageSize: '300' });
    if (pageToken) params.set('pageToken', pageToken);

    const url = `${buildRestDocUrl(collectionName)}?${params.toString()}`;
    const res = await fetch(url, { method: 'GET', headers });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error?.message || `Firestore list failed (${res.status})`);
    }
    const docs = Array.isArray(json?.documents) ? json.documents : [];
    for (const d of docs) {
      results.push(parseRestDocument(d));
    }
    pageToken = typeof json?.nextPageToken === 'string' ? json.nextPageToken : '';
    if (!pageToken) break;
  }

  return results;
}

export async function mcqFsBatchSetDocs(
  collectionName: string,
  items: Array<{ docId: string; data: Record<string, any> }>,
  idToken?: string
): Promise<void> {
  if (items.length === 0) return;

  const CHUNK_SIZE = 400;
  const adminDb = getAdminFirestorePrepared();

  if (adminDb) {
    try {
      for (let i = 0; i < items.length; i += CHUNK_SIZE) {
        const chunk = items.slice(i, i + CHUNK_SIZE);
        const batch = adminDb.batch();
        for (const item of chunk) {
          batch.set(
            adminDb.collection(collectionName).doc(item.docId),
            sanitizeUndefinedFields(item.data)
          );
        }
        await batch.commit();
      }
      return;
    } catch (err) {
      if (isFirestoreQuotaExhaustedError(err)) throw err;
      // Fall back to Firestore REST commit
    }
  }

  if (!idToken) {
    throw new Error('Missing caller auth token for Firestore REST batch commit.');
  }

  const basePath = buildRestBasePath();
  const commitUrl = `https://firestore.googleapis.com/v1/${basePath}:commit`;

  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE);
    const writes = chunk.map((item) => ({
      update: {
        name: `${basePath}/${collectionName}/${item.docId.replace(/\//g, '_')}`,
        fields: encodeFieldsForRest(sanitizeUndefinedFields(item.data)),
      },
    }));

    const res = await fetch(commitUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ writes }),
    });

    if (!res.ok) {
      const json: any = await res.json().catch(() => ({}));
      throw new Error(json?.error?.message || `Firestore batch commit failed (${res.status})`);
    }
  }
}
