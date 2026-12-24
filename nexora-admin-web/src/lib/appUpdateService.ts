import {
  doc,
  getDoc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  Timestamp,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { buildApiUrl } from './apiConfig';
import { EXPECTED_NEXORA_PACKAGE } from './apkManifestParser';
import type {
  AppUpdateConfigFields,
  AppUpdateLinkTestResult,
  AppUpdateStatus,
  StoredAppUpdateDocument,
} from '../types/appUpdate';

const APP_UPDATE_COLLECTION = 'settings';
const APP_UPDATE_DOC_ID = 'appUpdate';
const DEFAULT_UPDATE_TITLE = 'New Update Available';
const DEFAULT_UPDATE_MESSAGE =
  'Nexora-এর নতুন ভার্সন এসেছে। নতুন ফিচার ও উন্নত অভিজ্ঞতা পেতে এখনই আপডেট করুন।';

const ALLOWED_DRIVE_HOSTS = new Set([
  'drive.google.com',
  'drive.usercontent.google.com',
  'docs.google.com',
]);

function timestampToIso(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof (value as any)?.toDate === 'function') {
    try {
      return (value as any).toDate().toISOString();
    } catch {
      return null;
    }
  }
  return null;
}

export function extractGoogleDriveFileId(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_DRIVE_HOSTS.has(parsed.hostname.toLowerCase())) return null;

    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{10,120}$/.test(idParam.trim())) {
      return idParam.trim();
    }

    const pathMatch =
      parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,120})(?:\/|$)/i) ||
      parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]{10,120})(?:\/|$)/i);
    if (pathMatch?.[1]) {
      return pathMatch[1];
    }
  } catch {
    return null;
  }

  return null;
}

export function validateGoogleDriveUrlClient(rawUrl: string): {
  valid: boolean;
  fileId: string | null;
  normalizedShareUrl?: string;
  directDownloadUrl?: string;
  error?: string;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, fileId: null, error: 'Google Drive APK শেয়ার লিংক প্রদান করুন।' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, fileId: null, error: 'সঠিক URL ফরম্যাটে Google Drive লিংক দিন।' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, fileId: null, error: 'নিরাপত্তার জন্য অবশ্যই HTTPS Google Drive লিংক দিতে হবে।' };
  }

  if (!ALLOWED_DRIVE_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      valid: false,
      fileId: null,
      error: 'শুধুমাত্র অফিশিয়াল Google Drive (drive.google.com) লিংক অনুমোদিত।',
    };
  }

  const fileId = extractGoogleDriveFileId(trimmed);
  if (!fileId) {
    return {
      valid: false,
      fileId: null,
      error: 'লিংক থেকে Google Drive File ID শনাক্ত করা যায়নি।',
    };
  }

  return {
    valid: true,
    fileId,
    normalizedShareUrl: `https://drive.google.com/file/d/${fileId}/view?usp=sharing`,
    directDownloadUrl: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
  };
}

export function formatApkSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'Unknown size';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
}

export function getDefaultAppUpdateFields(): AppUpdateConfigFields {
  return {
    latestVersionName: '1.0.0',
    latestVersionCode: 1,
    minSupportedVersionCode: 1,
    apkDriveUrl: '',
    tutorialVideoUrl: '',
    updateTitle: DEFAULT_UPDATE_TITLE,
    updateDescription: DEFAULT_UPDATE_MESSAGE,
    changelog: '',
    packageName: EXPECTED_NEXORA_PACKAGE,
    forceUpdate: false,
    optionalUpdate: true,
    maintenanceMode: false,
    maintenanceMessage:
      'সার্ভার ও অ্যাপ উন্নয়নের কাজ চলছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
  };
}

function sanitizeFields(raw: any): AppUpdateConfigFields {
  const defaults = getDefaultAppUpdateFields();
  if (!raw || typeof raw !== 'object') return defaults;

  const rawCode = Number(raw.latestVersionCode ?? raw.versionCode);
  const latestVersionCode =
    Number.isFinite(rawCode) && rawCode >= 1 ? Math.floor(rawCode) : defaults.latestVersionCode;

  const rawMin = Number(raw.minSupportedVersionCode);
  const minSupportedVersionCode =
    Number.isFinite(rawMin) && rawMin >= 1 ? Math.floor(rawMin) : 1;

  const versionNameRaw = raw.latestVersionName ?? raw.versionName;
  const apkUrlRaw = raw.apkDriveUrl ?? raw.apkUrl;
  const msgRaw = raw.updateDescription ?? raw.updateMessage;

  return {
    latestVersionName:
      typeof versionNameRaw === 'string' && versionNameRaw.trim()
        ? versionNameRaw.trim().slice(0, 40)
        : defaults.latestVersionName,
    latestVersionCode,
    minSupportedVersionCode: Math.min(minSupportedVersionCode, latestVersionCode),
    apkDriveUrl: typeof apkUrlRaw === 'string' ? apkUrlRaw.trim().slice(0, 512) : '',
    tutorialVideoUrl: typeof raw.tutorialVideoUrl === 'string' ? raw.tutorialVideoUrl.trim().slice(0, 512) : '',
    updateTitle:
      typeof raw.updateTitle === 'string' && raw.updateTitle.trim()
        ? raw.updateTitle.trim().slice(0, 160)
        : defaults.updateTitle,
    updateDescription:
      typeof msgRaw === 'string' && msgRaw.trim()
        ? msgRaw.trim().slice(0, 2000)
        : defaults.updateDescription,
    changelog: typeof raw.changelog === 'string' ? raw.changelog.trim().slice(0, 4000) : '',
    packageName:
      typeof raw.packageName === 'string' && raw.packageName.trim()
        ? raw.packageName.trim()
        : EXPECTED_NEXORA_PACKAGE,
    apkFileName: typeof raw.apkFileName === 'string' ? raw.apkFileName : undefined,
    apkFileSizeBytes:
      typeof raw.apkFileSizeBytes === 'number' && Number.isFinite(raw.apkFileSizeBytes)
        ? raw.apkFileSizeBytes
        : undefined,
    forceUpdate: Boolean(raw.forceUpdate),
    optionalUpdate: raw.forceUpdate ? false : raw.optionalUpdate !== false,
    maintenanceMode: Boolean(raw.maintenanceMode),
    maintenanceMessage:
      typeof raw.maintenanceMessage === 'string' && raw.maintenanceMessage.trim()
        ? raw.maintenanceMessage.trim().slice(0, 1000)
        : defaults.maintenanceMessage,
  };
}

export function normalizeAppUpdateDocument(raw: any): StoredAppUpdateDocument {
  const nowZero = new Date(0).toISOString();
  if (!raw || typeof raw !== 'object') {
    const empty = getDefaultAppUpdateFields();
    return {
      versionCode: empty.latestVersionCode,
      versionName: empty.latestVersionName,
      packageName: EXPECTED_NEXORA_PACKAGE,
      apkUrl: '',
      updateTitle: empty.updateTitle,
      updateMessage: empty.updateDescription,
      changelog: '',
      enabled: false,
      draft: empty,
      published: null,
      isPublished: false,
      status: 'disabled',
      updatedAt: nowZero,
      updatedBy: 'system',
      publishedAt: null,
      publishedBy: null,
    };
  }

  const hasFlatMeta =
    typeof raw.versionCode === 'number' && typeof raw.versionName === 'string';
  const publishedSource = raw.published || (hasFlatMeta ? raw : null);
  const draftSource = raw.draft || (hasFlatMeta ? raw : publishedSource);

  const draft = sanitizeFields(draftSource);
  const published = publishedSource ? sanitizeFields(publishedSource) : null;

  const enabled =
    typeof raw.enabled === 'boolean'
      ? raw.enabled
      : Boolean(raw.isPublished && published);

  let status: AppUpdateStatus = 'disabled';
  if (enabled && published) {
    status = published.maintenanceMode ? 'maintenance' : 'active';
  }

  return {
    versionCode: published?.latestVersionCode ?? draft.latestVersionCode,
    versionName: published?.latestVersionName ?? draft.latestVersionName,
    packageName: published?.packageName ?? EXPECTED_NEXORA_PACKAGE,
    apkUrl: published?.apkDriveUrl ?? draft.apkDriveUrl,
    updateTitle: published?.updateTitle ?? draft.updateTitle,
    updateMessage: published?.updateDescription ?? draft.updateDescription,
    changelog: published?.changelog ?? draft.changelog ?? '',
    enabled,
    apkFileName:
      typeof raw.apkFileName === 'string' ? raw.apkFileName : published?.apkFileName,
    apkFileSizeBytes:
      typeof raw.apkFileSizeBytes === 'number'
        ? raw.apkFileSizeBytes
        : published?.apkFileSizeBytes,
    draft,
    published,
    isPublished: enabled && Boolean(published),
    status,
    updatedAt: timestampToIso(raw.updatedAt) || nowZero,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : 'system',
    publishedAt: timestampToIso(raw.publishedAt),
    publishedBy: typeof raw.publishedBy === 'string' ? raw.publishedBy : null,
  };
}

export async function getDirectAdminAppUpdateConfig(): Promise<StoredAppUpdateDocument> {
  const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);
  let snap;
  try {
    snap = await getDocFromServer(ref);
  } catch {
    snap = await getDoc(ref);
  }
  return normalizeAppUpdateDocument(snap.exists() ? snap.data() : null);
}

export interface PublishDirectAppUpdateInput {
  versionCode: number;
  versionName: string;
  packageName: string;
  apkUrl: string;
  updateTitle: string;
  updateMessage: string;
  changelog: string;
  enabled: boolean;
  apkFileName?: string;
  apkFileSizeBytes?: number;
  tutorialVideoUrl?: string;
}

export async function publishDirectAppUpdate(
  input: PublishDirectAppUpdateInput
): Promise<StoredAppUpdateDocument> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('অ্যাডমিন সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় লগইন করুন।');
  }
  if (input.packageName !== EXPECTED_NEXORA_PACKAGE) {
    throw new Error(`শুধুমাত্র ${EXPECTED_NEXORA_PACKAGE} প্যাকেজ অনুমোদিত।`);
  }
  if (!Number.isInteger(input.versionCode) || input.versionCode < 1) {
    throw new Error('সঠিক versionCode পাওয়া যায়নি।');
  }
  if (!input.versionName.trim()) {
    throw new Error('সঠিক versionName পাওয়া যায়নি।');
  }

  const driveCheck = validateGoogleDriveUrlClient(input.apkUrl);
  if (input.enabled && !driveCheck.valid) {
    throw new Error(driveCheck.error || 'সঠিক Google Drive APK শেয়ার লিংক দিন।');
  }

  const adminIdentity = user.email || user.uid;
  const nowIso = new Date().toISOString();
  const normalizedUrl = driveCheck.normalizedShareUrl || input.apkUrl.trim();
  const cleanTitle = (input.updateTitle || DEFAULT_UPDATE_TITLE).trim().slice(0, 160);
  const cleanMessage = (input.updateMessage || DEFAULT_UPDATE_MESSAGE).trim().slice(0, 2000);
  const cleanChangelog = (input.changelog || '').trim().slice(0, 4000);
  const cleanTutorialUrl = (input.tutorialVideoUrl || '').trim().slice(0, 512);

  const snapshotFields: AppUpdateConfigFields = {
    latestVersionName: input.versionName.trim(),
    latestVersionCode: input.versionCode,
    minSupportedVersionCode: 1,
    apkDriveUrl: normalizedUrl,
    tutorialVideoUrl: cleanTutorialUrl,
    updateTitle: cleanTitle,
    updateDescription: cleanMessage,
    changelog: cleanChangelog,
    packageName: EXPECTED_NEXORA_PACKAGE,
    forceUpdate: false,
    optionalUpdate: true,
    maintenanceMode: false,
    maintenanceMessage:
      'সার্ভার ও অ্যাপ উন্নয়নের কাজ চলছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
  };

  const payload = {
    versionCode: input.versionCode,
    versionName: input.versionName.trim(),
    packageName: EXPECTED_NEXORA_PACKAGE,
    apkUrl: normalizedUrl,
    updateTitle: cleanTitle,
    updateMessage: cleanMessage,
    changelog: cleanChangelog,
    enabled: Boolean(input.enabled),
    apkFileName: input.apkFileName ? input.apkFileName.slice(0, 200) : null,
    apkFileSizeBytes:
      typeof input.apkFileSizeBytes === 'number' && input.apkFileSizeBytes > 0
        ? Math.floor(input.apkFileSizeBytes)
        : null,
    tutorialVideoUrl: cleanTutorialUrl || null,
    isPublished: Boolean(input.enabled),
    status: input.enabled ? ('active' as const) : ('disabled' as const),
    draft: snapshotFields,
    published: snapshotFields,
    updatedAt: serverTimestamp(),
    updatedBy: adminIdentity,
    publishedAt: serverTimestamp(),
    publishedBy: adminIdentity,
  };

  const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);
  await setDoc(ref, payload, { merge: false });
  const verifiedSnap = await getDocFromServer(ref);
  return normalizeAppUpdateDocument(
    verifiedSnap.exists()
      ? verifiedSnap.data()
      : { ...payload, updatedAt: nowIso, publishedAt: nowIso }
  );
}

export async function disableDirectAppUpdate(): Promise<StoredAppUpdateDocument> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('অ্যাডমিন সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় লগইন করুন।');
  }

  const current = await getDirectAdminAppUpdateConfig();
  const adminIdentity = user.email || user.uid;
  const pub = current.published || current.draft;
  const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);

  const payload = {
    versionCode: current.versionCode ?? pub.latestVersionCode ?? 1,
    versionName: current.versionName ?? pub.latestVersionName ?? '1.0.0',
    packageName: EXPECTED_NEXORA_PACKAGE,
    apkUrl: current.apkUrl ?? pub.apkDriveUrl ?? '',
    updateTitle: current.updateTitle ?? pub.updateTitle ?? DEFAULT_UPDATE_TITLE,
    updateMessage: current.updateMessage ?? pub.updateDescription ?? DEFAULT_UPDATE_MESSAGE,
    changelog: current.changelog ?? pub.changelog ?? '',
    enabled: false,
    apkFileName: current.apkFileName ?? null,
    apkFileSizeBytes: current.apkFileSizeBytes ?? null,
    tutorialVideoUrl: pub.tutorialVideoUrl || null,
    isPublished: false,
    status: 'disabled' as const,
    draft: current.draft,
    published: current.published,
    updatedAt: serverTimestamp(),
    updatedBy: adminIdentity,
    publishedAt: current.publishedAt || null,
    publishedBy: current.publishedBy || null,
  };

  await setDoc(ref, payload, { merge: false });
  const verifiedSnap = await getDocFromServer(ref);
  return normalizeAppUpdateDocument(verifiedSnap.exists() ? verifiedSnap.data() : payload);
}

export async function testAdminAppUpdateLink(
  apkDriveUrl: string
): Promise<AppUpdateLinkTestResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('অ্যাডমিন সেশন পাওয়া যায়নি।');
  }
  const token = await user.getIdToken();
  const res = await fetch(buildApiUrl('/api/admin/app-update/test-link'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ apkDriveUrl }),
  });
  return (await res.json().catch(() => ({}))) as AppUpdateLinkTestResult;
}
