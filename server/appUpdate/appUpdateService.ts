import { doc, getDoc, getFirestore } from 'firebase/firestore';
import { getApp, getApps, initializeApp } from 'firebase/app';
import firebaseConfig from '../../firebase-applet-config.json';
import { getAdminFirestorePrepared, getFirebaseAdminReadiness } from '../firebaseAdmin';
import { isFirestoreQuotaExhaustedError } from '../mcqAi/mcqFirestoreBridge';
import { extractGoogleDriveFileId, validateGoogleDriveApkUrl } from './driveResolver';

export type AppUpdateStatus = 'disabled' | 'active' | 'maintenance';
export type AppUpdateDecisionAction = 'none' | 'optional' | 'mandatory' | 'maintenance';

export interface AppUpdateConfigFields {
  latestVersionName: string;
  latestVersionCode: number;
  minSupportedVersionCode: number;
  apkDriveUrl: string;
  tutorialVideoUrl?: string;
  updateTitle: string;
  updateDescription: string;
  forceUpdate: boolean;
  optionalUpdate: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
}

export interface StoredAppUpdateDocument {
  draft: AppUpdateConfigFields;
  published: AppUpdateConfigFields | null;
  isPublished: boolean;
  status: AppUpdateStatus;
  updatedAt: string;
  updatedBy: string;
  publishedAt: string | null;
  publishedBy: string | null;
}

export interface EvaluatedAppUpdateResult {
  action: AppUpdateDecisionAction;
  status: AppUpdateStatus;
  installedVersionCode: number;
  isPublished: boolean;
  update: {
    latestVersionName: string;
    latestVersionCode: number;
    minSupportedVersionCode: number;
    apkDriveUrl: string;
    driveFileId: string | null;
    directDownloadUrl: string | null;
    updateTitle: string;
    updateDescription: string;
    forceUpdate: boolean;
    optionalUpdate: boolean;
    maintenanceMode: boolean;
    maintenanceMessage: string;
    publishedAt: string | null;
  } | null;
}

const APP_UPDATE_DOC_PATH = ['settings', 'appUpdate'] as const;
const CACHE_TTL_MS = 15_000;

let _cachedDoc: StoredAppUpdateDocument | null = null;
let _cacheLoadedAt = 0;

export function getDefaultAppUpdateFields(): AppUpdateConfigFields {
  return {
    latestVersionName: '1.0.0',
    latestVersionCode: 1,
    minSupportedVersionCode: 1,
    apkDriveUrl: '',
    tutorialVideoUrl: '',
    updateTitle: 'A New Version Is Available',
    updateDescription:
      'নতুন ফিচার, পারফরম্যান্স উন্নতি এবং নিরাপত্তা আপডেট পেতে Nexora-এর সর্বশেষ সংস্করণটি আপডেট করুন।',
    forceUpdate: false,
    optionalUpdate: false,
    maintenanceMode: false,
    maintenanceMessage:
      'সার্ভার ও অ্যাপ উন্নয়নের কাজ চলছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
  };
}

export function getDefaultStoredAppUpdateDocument(): StoredAppUpdateDocument {
  return {
    draft: getDefaultAppUpdateFields(),
    published: null,
    isPublished: false,
    status: 'disabled',
    updatedAt: new Date(0).toISOString(),
    updatedBy: 'system',
    publishedAt: null,
    publishedBy: null,
  };
}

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

function sanitizeFields(raw: any): AppUpdateConfigFields {
  const defaults = getDefaultAppUpdateFields();
  if (!raw || typeof raw !== 'object') return defaults;

  const latestCodeRaw = Number(raw.latestVersionCode ?? raw.versionCode);
  const latestVersionCode =
    Number.isFinite(latestCodeRaw) && latestCodeRaw >= 1 ? Math.floor(latestCodeRaw) : defaults.latestVersionCode;

  const minCodeRaw = Number(raw.minSupportedVersionCode);
  const minSupportedVersionCode =
    Number.isFinite(minCodeRaw) && minCodeRaw >= 1 ? Math.floor(minCodeRaw) : 1;

  const maintenanceMode = Boolean(raw.maintenanceMode);
  const forceUpdate = Boolean(raw.forceUpdate);
  const optionalUpdate = forceUpdate ? false : raw.optionalUpdate !== false;
  const rawVerName = raw.latestVersionName ?? raw.versionName;
  const rawApkUrl = raw.apkDriveUrl ?? raw.apkUrl;
  const rawDesc = raw.updateDescription ?? raw.updateMessage;

  return {
    latestVersionName:
      typeof rawVerName === 'string' && rawVerName.trim()
        ? rawVerName.trim().slice(0, 40)
        : defaults.latestVersionName,
    latestVersionCode,
    minSupportedVersionCode: Math.min(minSupportedVersionCode, latestVersionCode),
    apkDriveUrl: typeof rawApkUrl === 'string' ? rawApkUrl.trim().slice(0, 512) : '',
    tutorialVideoUrl: typeof raw.tutorialVideoUrl === 'string' ? raw.tutorialVideoUrl.trim().slice(0, 512) : '',
    updateTitle:
      typeof raw.updateTitle === 'string' && raw.updateTitle.trim()
        ? raw.updateTitle.trim().slice(0, 160)
        : defaults.updateTitle,
    updateDescription:
      typeof rawDesc === 'string' && rawDesc.trim()
        ? rawDesc.trim().slice(0, 2000)
        : defaults.updateDescription,
    forceUpdate,
    optionalUpdate,
    maintenanceMode,
    maintenanceMessage:
      typeof raw.maintenanceMessage === 'string' && raw.maintenanceMessage.trim()
        ? raw.maintenanceMessage.trim().slice(0, 1000)
        : defaults.maintenanceMessage,
  };
}

function normalizeStoredDocument(raw: any): StoredAppUpdateDocument {
  const defaults = getDefaultStoredAppUpdateDocument();
  if (!raw || typeof raw !== 'object') return defaults;

  const hasFlat = typeof raw.versionCode === 'number' && typeof raw.versionName === 'string';
  const draft = raw.draft ? sanitizeFields(raw.draft) : sanitizeFields(raw);
  const published = raw.published ? sanitizeFields(raw.published) : hasFlat ? sanitizeFields(raw) : null;
  const isPublished =
    typeof raw.enabled === 'boolean' ? Boolean(raw.enabled && published) : Boolean(raw.isPublished && published);
  let status: AppUpdateStatus = 'disabled';
  if (isPublished && published) {
    status = published.maintenanceMode ? 'maintenance' : 'active';
  }

  return {
    draft,
    published,
    isPublished,
    status,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : defaults.updatedAt,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : defaults.updatedBy,
    publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : null,
    publishedBy: typeof raw.publishedBy === 'string' ? raw.publishedBy : null,
  };
}

export function validateAppUpdateFields(
  input: unknown,
  options: { requireDriveUrlForPublish?: boolean } = {}
): { ok: true; fields: AppUpdateConfigFields } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Configuration payload must be a valid object.' };
  }

  const raw = input as Record<string, unknown>;
  const fields = sanitizeFields(raw);

  if (!/^[a-zA-Z0-9._+-]{1,40}$/.test(fields.latestVersionName)) {
    return { ok: false, error: 'Latest Version Name must be a valid version string (e.g., 1.0.6).' };
  }

  const rawLatestCode = Number(raw.latestVersionCode);
  const rawMinCode = Number(raw.minSupportedVersionCode);
  if (!Number.isInteger(rawLatestCode) || rawLatestCode < 1) {
    return { ok: false, error: 'Latest Version Code must be a positive integer (e.g., 6).' };
  }
  if (!Number.isInteger(rawMinCode) || rawMinCode < 1) {
    return { ok: false, error: 'Min Supported Version Code must be a positive integer (e.g., 4).' };
  }
  if (rawMinCode > rawLatestCode) {
    return {
      ok: false,
      error: 'Min Supported Version Code cannot be greater than Latest Version Code.',
    };
  }

  fields.latestVersionCode = rawLatestCode;
  fields.minSupportedVersionCode = rawMinCode;

  if (fields.apkDriveUrl) {
    const driveCheck = validateGoogleDriveApkUrl(fields.apkDriveUrl);
    if (!driveCheck.valid) {
      return { ok: false, error: driveCheck.error || 'Invalid Google Drive APK link.' };
    }
  } else if (options.requireDriveUrlForPublish && !fields.maintenanceMode) {
    return {
      ok: false,
      error: 'A valid Google Drive APK share link is required before publishing an app update.',
    };
  }

  if (fields.maintenanceMode && !fields.maintenanceMessage.trim()) {
    return { ok: false, error: 'Maintenance message is required when Maintenance Mode is enabled.' };
  }

  return { ok: true, fields };
}

export function invalidateAppUpdateCache(): void {
  _cachedDoc = null;
  _cacheLoadedAt = 0;
}

export async function getStoredAppUpdateDocument(useCache = true): Promise<StoredAppUpdateDocument> {
  if (useCache && _cachedDoc && Date.now() - _cacheLoadedAt < CACHE_TTL_MS) {
    return _cachedDoc;
  }

  const readiness = getFirebaseAdminReadiness();
  const adminDb = readiness.hasServiceAccountEnv ? getAdminFirestorePrepared() : null;
  if (adminDb) {
    try {
      const snap = await adminDb.collection(APP_UPDATE_DOC_PATH[0]).doc(APP_UPDATE_DOC_PATH[1]).get();
      const docData = snap.exists ? normalizeStoredDocument(snap.data()) : getDefaultStoredAppUpdateDocument();
      _cachedDoc = docData;
      _cacheLoadedAt = Date.now();
      return docData;
    } catch (err) {
      console.warn('[AppUpdateService] Admin Firestore read failed:', err);
    }
  }

  try {
    const clientDb = getFallbackClientDb();
    const snap = await getDoc(doc(clientDb, APP_UPDATE_DOC_PATH[0], APP_UPDATE_DOC_PATH[1]));
    const docData = snap.exists() ? normalizeStoredDocument(snap.data()) : getDefaultStoredAppUpdateDocument();
    _cachedDoc = docData;
    _cacheLoadedAt = Date.now();
    return docData;
  } catch (err) {
    console.warn('[AppUpdateService] Fallback Firestore read failed:', err);
    return _cachedDoc || getDefaultStoredAppUpdateDocument();
  }
}

function toFirestoreRestValue(val: unknown): Record<string, unknown> {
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
        values: val.filter((v) => v !== undefined).map((item) => toFirestoreRestValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, Record<string, unknown>> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreRestValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function buildRuleCompliantAppUpdateDoc(nextDoc: StoredAppUpdateDocument): Record<string, unknown> {
  const source = nextDoc.published || nextDoc.draft;
  const apkUrl = (source.apkDriveUrl || '').trim();
  const hasHttpsApk = apkUrl.length >= 12 && apkUrl.startsWith('https://');
  const tutorialVideoUrl = (source.tutorialVideoUrl || '').trim();

  return {
    versionCode: Math.max(1, Math.floor(source.latestVersionCode || 1)),
    versionName: (source.latestVersionName || '1.0.0').trim().slice(0, 40),
    packageName: 'com.nexora.education',
    apkUrl: apkUrl.slice(0, 512),
    updateTitle: (source.updateTitle || 'A New Version Is Available').trim().slice(0, 160),
    updateMessage: (source.updateDescription || '').trim().slice(0, 2000),
    changelog: '',
    enabled: Boolean(nextDoc.isPublished && nextDoc.published && hasHttpsApk),
    tutorialVideoUrl: tutorialVideoUrl ? tutorialVideoUrl.slice(0, 512) : null,
    isPublished: nextDoc.isPublished,
    status: nextDoc.status,
    draft: nextDoc.draft,
    published: nextDoc.published,
    updatedAt: nextDoc.updatedAt,
    updatedBy: nextDoc.updatedBy,
    publishedAt: nextDoc.publishedAt,
    publishedBy: nextDoc.publishedBy,
  };
}

function buildSettingsRestDocUrl(): string {
  const projectId = encodeURIComponent(firebaseConfig.projectId);
  const rawDb = (firebaseConfig.firestoreDatabaseId || '').trim();
  const dbSegment = encodeURIComponent(rawDb && rawDb !== '(default)' ? rawDb : '(default)');
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbSegment}/documents/${APP_UPDATE_DOC_PATH[0]}/${APP_UPDATE_DOC_PATH[1]}`;
}

async function persistAppUpdateDocument(
  nextDoc: StoredAppUpdateDocument,
  idToken?: string
): Promise<void> {
  const payload = buildRuleCompliantAppUpdateDoc(nextDoc);
  const readiness = getFirebaseAdminReadiness();
  const adminDb = readiness.hasServiceAccountEnv ? getAdminFirestorePrepared() : null;

  if (adminDb) {
    try {
      await adminDb
        .collection(APP_UPDATE_DOC_PATH[0])
        .doc(APP_UPDATE_DOC_PATH[1])
        .set(payload, { merge: false });
      _cachedDoc = nextDoc;
      _cacheLoadedAt = Date.now();
      return;
    } catch (err) {
      if (isFirestoreQuotaExhaustedError(err)) {
        const quotaErr = new Error('Firestore quota exceeded. Please try again after the quota resets.') as Error & {
          status?: number;
        };
        quotaErr.status = 429;
        throw quotaErr;
      }
      if (!idToken) {
        throw err;
      }
    }
  }

  if (!idToken) {
    throw new Error(
      'Server-side App Update persistence requires Firebase Admin credentials or an authenticated admin token.'
    );
  }

  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v !== undefined) {
      fields[k] = toFirestoreRestValue(v);
    }
  }

  const res = await fetch(buildSettingsRestDocUrl(), {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields }),
  });

  if (!res.ok) {
    const json: any = await res.json().catch(() => ({}));
    const msg = json?.error?.message || `Firestore REST write failed (${res.status})`;
    const restErr = new Error(msg) as Error & { status?: number };
    restErr.status = res.status;
    throw restErr;
  }

  _cachedDoc = nextDoc;
  _cacheLoadedAt = Date.now();
}

export async function saveAppUpdateDraft(
  fields: AppUpdateConfigFields,
  adminEmail: string,
  idToken?: string
): Promise<StoredAppUpdateDocument> {
  const current = await getStoredAppUpdateDocument(false);
  const nextDoc: StoredAppUpdateDocument = {
    ...current,
    draft: fields,
    updatedAt: new Date().toISOString(),
    updatedBy: adminEmail,
  };
  await persistAppUpdateDocument(nextDoc, idToken);
  return nextDoc;
}

export async function publishAppUpdateConfig(
  fields: AppUpdateConfigFields,
  adminEmail: string,
  idToken?: string
): Promise<StoredAppUpdateDocument> {
  const nowIso = new Date().toISOString();
  const nextStatus: AppUpdateStatus = fields.maintenanceMode ? 'maintenance' : 'active';
  const nextDoc: StoredAppUpdateDocument = {
    draft: fields,
    published: fields,
    isPublished: true,
    status: nextStatus,
    updatedAt: nowIso,
    updatedBy: adminEmail,
    publishedAt: nowIso,
    publishedBy: adminEmail,
  };
  await persistAppUpdateDocument(nextDoc, idToken);
  return nextDoc;
}

export async function disablePublishedAppUpdate(
  adminEmail: string,
  idToken?: string
): Promise<StoredAppUpdateDocument> {
  const current = await getStoredAppUpdateDocument(false);
  const nowIso = new Date().toISOString();
  const nextDoc: StoredAppUpdateDocument = {
    ...current,
    isPublished: false,
    status: 'disabled',
    updatedAt: nowIso,
    updatedBy: adminEmail,
  };
  await persistAppUpdateDocument(nextDoc, idToken);
  return nextDoc;
}

/**
 * Computes authoritative update decision for a given Android versionCode.
 */
export function evaluateAppUpdateDecision(
  storedDoc: StoredAppUpdateDocument,
  installedVersionCode: number,
  platform = 'android'
): EvaluatedAppUpdateResult {
  const safeInstalledCode =
    Number.isFinite(installedVersionCode) && installedVersionCode > 0
      ? Math.floor(installedVersionCode)
      : 1;

  if (!storedDoc.isPublished || storedDoc.status === 'disabled' || !storedDoc.published) {
    return {
      action: 'none',
      status: 'disabled',
      installedVersionCode: safeInstalledCode,
      isPublished: false,
      update: null,
    };
  }

  const pub = storedDoc.published;
  const driveFileId = pub.apkDriveUrl ? extractGoogleDriveFileId(pub.apkDriveUrl) : null;
  const driveValidation = pub.apkDriveUrl ? validateGoogleDriveApkUrl(pub.apkDriveUrl) : null;

  const publicUpdatePayload = {
    latestVersionName: pub.latestVersionName,
    latestVersionCode: pub.latestVersionCode,
    minSupportedVersionCode: pub.minSupportedVersionCode,
    apkDriveUrl: pub.apkDriveUrl,
    tutorialVideoUrl: pub.tutorialVideoUrl || '',
    driveFileId,
    directDownloadUrl: driveValidation?.valid ? driveValidation.directCandidateUrl : null,
    updateTitle: pub.updateTitle,
    updateDescription: pub.updateDescription,
    forceUpdate: pub.forceUpdate,
    optionalUpdate: pub.optionalUpdate,
    maintenanceMode: pub.maintenanceMode,
    maintenanceMessage: pub.maintenanceMessage,
    publishedAt: storedDoc.publishedAt,
  };

  if (platform !== 'android') {
    return {
      action: 'none',
      status: storedDoc.status,
      installedVersionCode: safeInstalledCode,
      isPublished: true,
      update: publicUpdatePayload,
    };
  }

  if (pub.maintenanceMode) {
    return {
      action: 'maintenance',
      status: 'maintenance',
      installedVersionCode: safeInstalledCode,
      isPublished: true,
      update: publicUpdatePayload,
    };
  }

  const behindLatest = safeInstalledCode < pub.latestVersionCode;

  let action: AppUpdateDecisionAction = 'none';
  if (behindLatest) {
    action = pub.optionalUpdate ? 'optional' : 'mandatory';
  }

  return {
    action,
    status: 'active',
    installedVersionCode: safeInstalledCode,
    isPublished: true,
    update: publicUpdatePayload,
  };
}
