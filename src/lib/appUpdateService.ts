import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import {
  doc,
  getDoc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  Timestamp,
} from 'firebase/firestore';
import {
  auth,
  confirmFirestoreWrite,
  db,
  formatFirestoreErrorMessage,
} from './firebase';
import { buildApiUrl, getBackendBaseUrl, isHtmlOrCookieGateResponse } from './apiConfig';
import {
  EXPECTED_NEXORA_PACKAGE,
  shouldShowUpdatePopup,
} from './apkManifestParser';
import type {
  ApkDownloadProgress,
  AppUpdateCheckResponse,
  AppUpdateConfigFields,
  AppUpdateDecisionAction,
  AppUpdateLinkTestResult,
  AppUpdateStatus,
  InstalledAndroidVersion,
  PublicAppUpdatePayload,
  StoredAppUpdateDocument,
} from '../types/appUpdate';

interface NexoraAppUpdatePluginInterface {
  getAppVersion(): Promise<{ packageName: string; versionName: string; versionCode: number }>;
  canRequestPackageInstalls(): Promise<{ allowed: boolean }>;
  openInstallUnknownAppsSettings(): Promise<{ opened: boolean }>;
  openExternalUrl(options: { url: string }): Promise<{ opened: boolean }>;
  startApkDownload(options: {
    downloadUrl: string;
    fallbackProxyUrl?: string;
    fileName?: string;
  }): Promise<{ started: boolean; downloadId?: number; totalBytes?: number; filePath?: string }>;
  cancelDownload(): Promise<{ cancelled: boolean }>;
  getDownloadStatus(): Promise<ApkDownloadProgress>;
  installDownloadedApk(options?: {
    filePath?: string;
  }): Promise<{ started: boolean; needsPermission: boolean }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (progress: ApkDownloadProgress) => void
  ): Promise<PluginListenerHandle>;
}

const NexoraAppUpdate = registerPlugin<NexoraAppUpdatePluginInterface>('NexoraAppUpdate');

const SESSION_DISMISS_PREFIX = 'nexora_optional_update_dismissed_v_';
const APP_UPDATE_COLLECTION = 'settings';
const APP_UPDATE_DOC_ID = 'appUpdate';
const DEFAULT_UPDATE_TITLE = 'New Update Available';
const DEFAULT_UPDATE_MESSAGE =
  'Nexora-এর নতুন ভার্সন এসেছে। নতুন ফিচার ও উন্নত অভিজ্ঞতা পেতে এখনই আপডেট করুন।';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

function logAndThrowFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  fallbackBn: string
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(formatFirestoreErrorMessage(error, fallbackBn));
}

let cachedInstalledVersion: InstalledAndroidVersion | null = null;
let sessionUpdateCheckPromise: Promise<AppUpdateCheckResponse> | null = null;
let sessionUpdateCheckResult: AppUpdateCheckResponse | null = null;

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
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host !== 'drive.google.com' &&
      host !== 'drive.usercontent.google.com' &&
      host !== 'docs.google.com'
    ) {
      return null;
    }

    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[a-zA-Z0-9_-]{10,120}$/.test(idParam.trim())) {
      return idParam.trim();
    }

    const pathMatch =
      parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,120})/) ||
      parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]{10,120})/);
    if (pathMatch && pathMatch[1]) {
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
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, fileId: null, error: 'Google Drive APK লিংক প্রদান করুন।' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { valid: false, fileId: null, error: 'নিরাপত্তার জন্য লিংক অবশ্যই https:// দিয়ে শুরু হতে হবে।' };
    }
    const fileId = extractGoogleDriveFileId(trimmed);
    if (!fileId) {
      return {
        valid: false,
        fileId: null,
        error:
          'সঠিক Google Drive ফাইল শেয়ার লিংক দিন (যেমন: https://drive.google.com/file/d/FILE_ID/view)।',
      };
    }
    return {
      valid: true,
      fileId,
      normalizedShareUrl: `https://drive.google.com/file/d/${fileId}/view?usp=sharing`,
      directDownloadUrl: `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
    };
  } catch {
    return { valid: false, fileId: null, error: 'ভুল URL ফরম্যাট। অনুগ্রহ করে সঠিক Google Drive লিংক পেস্ট করুন।' };
  }
}

export function formatApkSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'Unknown';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export async function getInstalledAndroidVersion(): Promise<InstalledAndroidVersion> {
  if (cachedInstalledVersion) return cachedInstalledVersion;

  const isNativeAndroid =
    Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  if (!isNativeAndroid) {
    cachedInstalledVersion = {
      isNativeAndroid: false,
      packageName: EXPECTED_NEXORA_PACKAGE,
      versionCode: 1,
      versionName: '1.0',
    };
    return cachedInstalledVersion;
  }

  try {
    const info = await NexoraAppUpdate.getAppVersion();
    const code = Number(info?.versionCode);
    cachedInstalledVersion = {
      isNativeAndroid: true,
      packageName: info?.packageName || EXPECTED_NEXORA_PACKAGE,
      versionCode: Number.isFinite(code) && code >= 1 ? Math.floor(code) : 1,
      versionName: info?.versionName || '1.0',
    };
    return cachedInstalledVersion;
  } catch {
    try {
      const capInfo = await CapApp.getInfo();
      const buildNum = Number(capInfo?.build);
      cachedInstalledVersion = {
        isNativeAndroid: true,
        packageName: capInfo?.id || EXPECTED_NEXORA_PACKAGE,
        versionCode: Number.isFinite(buildNum) && buildNum >= 1 ? Math.floor(buildNum) : 1,
        versionName: capInfo?.version || '1.0',
      };
      return cachedInstalledVersion;
    } catch {
      cachedInstalledVersion = {
        isNativeAndroid: true,
        packageName: EXPECTED_NEXORA_PACKAGE,
        versionCode: 1,
        versionName: '1.0',
      };
      return cachedInstalledVersion;
    }
  }
}

export function getAndroidVersionHeaders(): Record<string, string> {
  if (!cachedInstalledVersion?.isNativeAndroid) return {};
  return {
    'X-Nexora-Platform': 'android',
    'X-Nexora-Version-Code': String(cachedInstalledVersion.versionCode),
    'X-Nexora-Version-Name': cachedInstalledVersion.versionName,
  };
}

export function isOptionalUpdateDismissed(versionCode: number): boolean {
  try {
    return sessionStorage.getItem(`${SESSION_DISMISS_PREFIX}${versionCode}`) === '1';
  } catch {
    return false;
  }
}

export function dismissOptionalUpdateForSession(versionCode: number): void {
  try {
    sessionStorage.setItem(`${SESSION_DISMISS_PREFIX}${versionCode}`, '1');
  } catch {
    // ignore storage limits
  }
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

  const updatedAt = timestampToIso(raw.updatedAt) || nowZero;
  const publishedAt = timestampToIso(raw.publishedAt);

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
    updatedAt,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : 'system',
    publishedAt,
    publishedBy: typeof raw.publishedBy === 'string' ? raw.publishedBy : null,
  };
}

function buildPublicPayload(stored: StoredAppUpdateDocument): PublicAppUpdatePayload | null {
  const pub = stored.published;
  if (!pub) return null;

  const driveFileId = pub.apkDriveUrl ? extractGoogleDriveFileId(pub.apkDriveUrl) : null;
  const directDownloadUrl = driveFileId
    ? `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveFileId)}&export=download&confirm=t`
    : null;

  return {
    versionCode: pub.latestVersionCode,
    versionName: pub.latestVersionName,
    packageName: pub.packageName || EXPECTED_NEXORA_PACKAGE,
    apkUrl: pub.apkDriveUrl,
    latestVersionName: pub.latestVersionName,
    latestVersionCode: pub.latestVersionCode,
    minSupportedVersionCode: pub.minSupportedVersionCode,
    apkDriveUrl: pub.apkDriveUrl,
    tutorialVideoUrl: pub.tutorialVideoUrl || '',
    driveFileId,
    directDownloadUrl,
    proxyDownloadUrl: null,
    updateTitle: pub.updateTitle || DEFAULT_UPDATE_TITLE,
    updateDescription: pub.updateDescription || DEFAULT_UPDATE_MESSAGE,
    changelog: pub.changelog || '',
    forceUpdate: pub.forceUpdate,
    optionalUpdate: pub.optionalUpdate,
    maintenanceMode: pub.maintenanceMode,
    maintenanceMessage: pub.maintenanceMessage,
    publishedAt: stored.publishedAt,
  };
}

/**
 * Lightweight single-launch Firestore update check for native Android only.
 * Cached in module memory for the session (no onSnapshot, no repeated retry loops,
 * safe offline or on missing document).
 */
export async function checkForAppUpdate(options?: {
  forceEvenOnWeb?: boolean;
  bypassSessionCache?: boolean;
}): Promise<AppUpdateCheckResponse> {
  const installed = await getInstalledAndroidVersion();

  if (!installed.isNativeAndroid && !options?.forceEvenOnWeb) {
    return {
      ok: true,
      platform: 'web',
      installedVersionCode: installed.versionCode,
      installedVersionName: installed.versionName,
      action: 'none',
      status: 'disabled',
      isPublished: false,
      update: null,
    };
  }

  if (!options?.bypassSessionCache) {
    if (sessionUpdateCheckResult) {
      return sessionUpdateCheckResult;
    }
    if (sessionUpdateCheckPromise) {
      return sessionUpdateCheckPromise;
    }
  }

  const runSingleCheck = async (): Promise<AppUpdateCheckResponse> => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        ok: false,
        networkError: true,
        platform: 'android',
        installedVersionCode: installed.versionCode,
        installedVersionName: installed.versionName,
        action: 'none',
        status: 'disabled',
        isPublished: false,
        update: null,
        error: 'Offline',
      };
    }

    try {
      const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Update check timed out')), 6000);
      });

      const snap = await Promise.race([getDoc(ref), timeoutPromise]);
      if (!snap.exists()) {
        return {
          ok: true,
          checkedAt: new Date().toISOString(),
          platform: 'android',
          installedVersionCode: installed.versionCode,
          installedVersionName: installed.versionName,
          action: 'none',
          status: 'disabled',
          isPublished: false,
          update: null,
        };
      }

      const normalized = normalizeAppUpdateDocument(snap.data());
      const publicPayload = buildPublicPayload(normalized);

      if (!normalized.isPublished || !publicPayload) {
        return {
          ok: true,
          checkedAt: new Date().toISOString(),
          platform: 'android',
          installedVersionCode: installed.versionCode,
          installedVersionName: installed.versionName,
          action: 'none',
          status: 'disabled',
          isPublished: false,
          update: null,
        };
      }

      if (normalized.status === 'maintenance' && publicPayload.maintenanceMode) {
        return {
          ok: true,
          checkedAt: new Date().toISOString(),
          platform: 'android',
          installedVersionCode: installed.versionCode,
          installedVersionName: installed.versionName,
          action: 'maintenance',
          status: 'maintenance',
          isPublished: true,
          update: publicPayload,
        };
      }

      const needsUpdate = shouldShowUpdatePopup({
        enabled: Boolean(normalized.enabled),
        publishedVersionCode: publicPayload.latestVersionCode,
        installedVersionCode: installed.versionCode,
        packageName: publicPayload.packageName || EXPECTED_NEXORA_PACKAGE,
        apkUrl: publicPayload.apkUrl || publicPayload.apkDriveUrl,
      });

      let action: AppUpdateDecisionAction = 'none';
      if (needsUpdate) {
        action = publicPayload.forceUpdate && !publicPayload.optionalUpdate ? 'mandatory' : 'optional';
      }

      return {
        ok: true,
        checkedAt: new Date().toISOString(),
        platform: 'android',
        installedVersionCode: installed.versionCode,
        installedVersionName: installed.versionName,
        action,
        status: normalized.status,
        isPublished: true,
        update: publicPayload,
      };
    } catch (err: any) {
      // Never block or crash app startup on transient Firestore / network issues
      console.warn('[AppUpdate] Skipping update popup due to check issue:', err?.message || err);
      return {
        ok: false,
        networkError: true,
        platform: 'android',
        installedVersionCode: installed.versionCode,
        installedVersionName: installed.versionName,
        action: 'none',
        status: 'disabled',
        isPublished: false,
        update: null,
        error: err?.message || 'Unable to verify updates right now.',
      };
    }
  };

  const promise = runSingleCheck().then((res) => {
    if (res.ok && !options?.bypassSessionCache) {
      sessionUpdateCheckResult = res;
    }
    sessionUpdateCheckPromise = null;
    return res;
  });

  if (!options?.bypassSessionCache) {
    sessionUpdateCheckPromise = promise;
  }

  return promise;
}

/**
 * Opens an external Google Drive / APK link safely using Android ACTION_VIEW on native
 * Capacitor Android, or a safe programmatic anchor click on web/preview.
 */
export async function openExternalUpdateUrl(
  rawUrl: string
): Promise<{ opened: boolean; error?: string }> {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { opened: false, error: 'ডাউনলোড লিংক পাওয়া যায়নি।' };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { opened: false, error: 'অবৈধ ডাউনলোড লিংক।' };
    }
  } catch {
    return { opened: false, error: 'অবৈধ ডাউনলোড URL।' };
  }

  const installed = await getInstalledAndroidVersion();
  if (installed.isNativeAndroid) {
    try {
      const res = await NexoraAppUpdate.openExternalUrl({ url: trimmed });
      if (res?.opened) {
        return { opened: true };
      }
      return { opened: false, error: 'ডিভাইসে ব্রাউজার বা Google Drive ওপেন করা যায়নি।' };
    } catch (err: any) {
      return {
        opened: false,
        error:
          err?.message ||
          'ডাউনলোড লিংক ওপেন করা যায়নি। অনুগ্রহ করে ফোনের ব্রাউজার যাচাই করে আবার চেষ্টা করুন।',
      };
    }
  }

  if (typeof document !== 'undefined') {
    try {
      const anchor = document.createElement('a');
      anchor.href = trimmed;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      return { opened: true };
    } catch (err: any) {
      return { opened: false, error: err?.message || 'লিংক খোলা যায়নি।' };
    }
  }

  return { opened: false, error: 'ব্রাউজার এনভায়রনমেন্ট পাওয়া যায়নি।' };
}

// --- DIRECT FIRESTORE ADMIN OPERATIONS ---

export async function getDirectAdminAppUpdateConfig(): Promise<StoredAppUpdateDocument> {
  const path = `${APP_UPDATE_COLLECTION}/${APP_UPDATE_DOC_ID}`;
  try {
    const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);
    let snap;
    try {
      snap = await getDocFromServer(ref);
    } catch {
      snap = await getDoc(ref);
    }
    return normalizeAppUpdateDocument(snap.exists() ? snap.data() : null);
  } catch (err) {
    logAndThrowFirestoreError(
      err,
      OperationType.GET,
      path,
      'App Update কনফিগারেশন Firestore থেকে লোড করা যায়নি।'
    );
  }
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

  const path = `${APP_UPDATE_COLLECTION}/${APP_UPDATE_DOC_ID}`;
  const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);

  try {
    await setDoc(ref, payload, { merge: false });
    await confirmFirestoreWrite({ verifyDocRef: ref, requireServerSnapExists: true });
    const verifiedSnap = await getDocFromServer(ref);
    sessionUpdateCheckResult = null;
    return normalizeAppUpdateDocument(
      verifiedSnap.exists()
        ? verifiedSnap.data()
        : { ...payload, updatedAt: nowIso, publishedAt: nowIso }
    );
  } catch (err) {
    logAndThrowFirestoreError(
      err,
      OperationType.WRITE,
      path,
      'Firestore-এ আপডেট মেটাডেটা সংরক্ষণ করা যায়নি।'
    );
  }
}

export async function disableDirectAppUpdate(): Promise<StoredAppUpdateDocument> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('অ্যাডমিন সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় লগইন করুন।');
  }

  const current = await getDirectAdminAppUpdateConfig();
  const adminIdentity = user.email || user.uid;
  const pub = current.published || current.draft;
  const path = `${APP_UPDATE_COLLECTION}/${APP_UPDATE_DOC_ID}`;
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

  try {
    await setDoc(ref, payload, { merge: false });
    await confirmFirestoreWrite({ verifyDocRef: ref, requireServerSnapExists: true });
    const verifiedSnap = await getDocFromServer(ref);
    sessionUpdateCheckResult = null;
    return normalizeAppUpdateDocument(verifiedSnap.exists() ? verifiedSnap.data() : payload);
  } catch (err) {
    logAndThrowFirestoreError(
      err,
      OperationType.WRITE,
      path,
      'আপডেট Disable করা যায়নি।'
    );
  }
}

// --- LEGACY NATIVE / SERVER COMPATIBILITY EXPORTS ---

export function resolveProxyDownloadUrl(proxyPath?: string | null): string {
  if (!proxyPath) return '';
  if (proxyPath.startsWith('https://') || proxyPath.startsWith('http://')) return proxyPath;
  try {
    return buildApiUrl(proxyPath);
  } catch {
    const base = getBackendBaseUrl();
    return base ? `${base}${proxyPath.startsWith('/') ? '' : '/'}${proxyPath}` : '';
  }
}

export async function startNativeApkDownload(params: {
  downloadUrl: string;
  fallbackProxyPath?: string | null;
  versionName?: string;
}): Promise<{ started: boolean; filePath?: string; webFallbackTriggered?: boolean }> {
  const installed = await getInstalledAndroidVersion();
  const safeVer = (params.versionName || 'latest').replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileName = `nexora-update-${safeVer}.apk`;
  const fallbackProxyUrl = resolveProxyDownloadUrl(params.fallbackProxyPath);

  if (!installed.isNativeAndroid) {
    const href = fallbackProxyUrl || params.downloadUrl;
    if (href && typeof document !== 'undefined') {
      const a = document.createElement('a');
      a.href = href;
      a.download = fileName;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    return { started: true, webFallbackTriggered: true };
  }

  const res = await NexoraAppUpdate.startApkDownload({
    downloadUrl: params.downloadUrl,
    fallbackProxyUrl,
    fileName,
  });
  return { started: Boolean(res?.started), filePath: res?.filePath };
}

export async function cancelNativeApkDownload(): Promise<void> {
  const installed = await getInstalledAndroidVersion();
  if (!installed.isNativeAndroid) return;
  await NexoraAppUpdate.cancelDownload();
}

export async function getNativeDownloadStatus(): Promise<ApkDownloadProgress> {
  const installed = await getInstalledAndroidVersion();
  if (!installed.isNativeAndroid) {
    return { status: 'idle', downloadedBytes: 0, totalBytes: 0, percent: 0 };
  }
  return await NexoraAppUpdate.getDownloadStatus();
}

export async function canRequestPackageInstalls(): Promise<boolean> {
  const installed = await getInstalledAndroidVersion();
  if (!installed.isNativeAndroid) return true;
  const res = await NexoraAppUpdate.canRequestPackageInstalls();
  return Boolean(res?.allowed);
}

export async function openInstallUnknownAppsSettings(): Promise<boolean> {
  const installed = await getInstalledAndroidVersion();
  if (!installed.isNativeAndroid) return false;
  const res = await NexoraAppUpdate.openInstallUnknownAppsSettings();
  return Boolean(res?.opened);
}

export async function installDownloadedApk(
  filePath?: string
): Promise<{ started: boolean; needsPermission: boolean }> {
  const installed = await getInstalledAndroidVersion();
  if (!installed.isNativeAndroid) {
    return { started: false, needsPermission: false };
  }
  return await NexoraAppUpdate.installDownloadedApk(filePath ? { filePath } : {});
}

export async function subscribeApkDownloadProgress(
  listener: (progress: ApkDownloadProgress) => void
): Promise<() => void> {
  const installed = await getInstalledAndroidVersion();
  if (!installed.isNativeAndroid) {
    return () => {};
  }
  const handle = await NexoraAppUpdate.addListener('downloadProgress', listener);
  return () => {
    void handle.remove();
  };
}

export async function testAdminAppUpdateLink(
  apkDriveUrl: string
): Promise<AppUpdateLinkTestResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('অ্যাডমিন সেশন পাওয়া যায়নি।');
  }
  const localCheck = validateGoogleDriveUrlClient(apkDriveUrl);
  try {
    const token = await user.getIdToken();
    const res = await fetch(buildApiUrl('/api/admin/app-update/test-link'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ apkDriveUrl }),
    });
    if (!isHtmlOrCookieGateResponse(res)) {
      const data = (await res.json().catch(() => null)) as AppUpdateLinkTestResult | null;
      if (data && typeof data.ok === 'boolean') {
        return data;
      }
    }
  } catch {
    // Fall through to client-side URL format check when APK cannot reach preview backend
  }

  return {
    ok: localCheck.valid,
    valid: localCheck.valid,
    fileId: localCheck.fileId,
    normalizedShareUrl: localCheck.normalizedShareUrl,
    resolvedDownloadUrl: localCheck.fileId
      ? `https://drive.usercontent.google.com/download?id=${localCheck.fileId}&export=download&confirm=t`
      : null,
    fileName: null,
    contentType: null,
    contentLength: null,
    isApkZipSignature: false,
    requiresConfirmationBypass: Boolean(localCheck.fileId),
    error: localCheck.valid
      ? 'সার্ভার লিংক টেস্ট এখন উপলব্ধ নয়; তবে লিংক ফরম্যাট সঠিক। Google Drive-এ "Anyone with the link — Viewer" চালু রাখুন।'
      : localCheck.error || 'সঠিক Google Drive APK শেয়ার লিংক দিন।',
  };
}
