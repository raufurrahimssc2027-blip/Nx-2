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
import { runWithFirebaseNetworkEnabled } from './firebaseReadingIsolation';
import { buildApiUrl, getBackendBaseUrl, isHtmlOrCookieGateResponse } from './apiConfig';
import {
  EXPECTED_NEXORA_PACKAGE,
  shouldShowUpdatePopup,
} from './apkManifestParser';
import { extractYouTubeVideoId, normalizeYouTubeUrls } from './youtubeLiveUtils';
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
const APP_UPDATE_CACHE_KEY = 'nexora_app_update_cache_v1';
const APP_UPDATE_QUOTA_BACKOFF_KEY = 'nexora_app_update_quota_backoff_until';
const APP_UPDATE_COLLECTION = 'settings';
const APP_UPDATE_DOC_ID = 'appUpdate';

/**
 * Configurable cache TTL (ms) for online Android cold launches.
 * - Default 0: 1 server read per cold Android launch (so 1,000 launches ≈ 1,000 reads),
 *   ensuring newly published Force Updates take effect on the very next app launch.
 * - Trade-off: Increasing this value (e.g. 6 * 60 * 60 * 1000) reduces Spark Free reads
 *   further, but delays newly published updates until the TTL expires.
 */
export const APP_UPDATE_CACHE_TTL_MS = 0;

/**
 * Offline Policy:
 * If the server is unreachable or quota-exhausted, a previously verified Force Update
 * stored locally stays enforced only for up to 7 days from its last verified server fetch.
 * Older caches or non-forced updates always allow normal app usage so a failed request
 * can never cause an indefinite accidental lockout.
 */
export const APP_UPDATE_OFFLINE_FORCE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Backoff window after Firestore 429 / resource-exhausted to prevent retry loops. */
export const APP_UPDATE_QUOTA_BACKOFF_MS = 30 * 60 * 1000;

export const DEFAULT_UPDATE_TITLE = 'নতুন আপডেট এসেছে!';
export const DEFAULT_UPDATE_MESSAGE =
  'Nexora-এর নতুন ভার্সন প্রকাশিত হয়েছে। সর্বশেষ ফিচার ও উন্নত অভিজ্ঞতা পেতে অ্যাপটি আপডেট করুন।';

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

export interface ParsedApkReferenceVersion {
  versionCode: number;
  versionName: string;
}

/**
 * Extracts versionName and versionCode from GitHub APK filenames or release URLs
 * such as `Nexora-v1.0.15-code15.apk` or `nexora-apk-code-15`.
 */
export function extractVersionFromApkReference(
  rawInput: string
): ParsedApkReferenceVersion | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return null;

  const fullMatch = trimmed.match(/v(\d+(?:\.\d+)+)-code(\d+)/i);
  if (fullMatch) {
    const code = Number.parseInt(fullMatch[2], 10);
    if (Number.isInteger(code) && code >= 1 && code <= 10000000) {
      return {
        versionName: fullMatch[1].slice(0, 40),
        versionCode: code,
      };
    }
  }

  const tagMatch = trimmed.match(/nexora-apk-code-(\d+)/i);
  if (tagMatch) {
    const code = Number.parseInt(tagMatch[1], 10);
    if (Number.isInteger(code) && code >= 1 && code <= 10000000) {
      return {
        versionName: `1.0.${code}`,
        versionCode: code,
      };
    }
  }

  return null;
}

function isDisallowedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().trim();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '::1' ||
    host === '[::1]'
  ) {
    return true;
  }
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.)/.test(host)) {
    return true;
  }
  const m172 = host.match(/^172\.(\d+)\./);
  if (m172) {
    const second = Number.parseInt(m172[1], 10);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function validateApkDownloadUrlClient(rawUrl: string): {
  valid: boolean;
  sourceType: 'drive' | 'github' | 'direct' | null;
  fileId: string | null;
  normalizedShareUrl?: string;
  directDownloadUrl?: string;
  extractedVersion?: ParsedApkReferenceVersion | null;
  error?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      sourceType: null,
      fileId: null,
      error: 'APK ডাউনলোড লিংক দিন (Google Drive বা GitHub Release HTTPS লিংক)।',
    };
  }
  if (trimmed.length > 512) {
    return {
      valid: false,
      sourceType: null,
      fileId: null,
      error: 'ডাউনলোড লিংক ৫১২ অক্ষরের মধ্যে হতে হবে।',
    };
  }
  if (trimmed.length < 12) {
    return {
      valid: false,
      sourceType: null,
      fileId: null,
      error: 'সম্পূর্ণ সঠিক https:// ডাউনলোড লিংক দিন।',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      sourceType: null,
      fileId: null,
      error: 'ভুল URL ফরম্যাট। অনুগ্রহ করে সঠিক https:// লিংক পেস্ট করুন।',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      sourceType: null,
      fileId: null,
      error: 'নিরাপত্তার জন্য লিংক অবশ্যই https:// দিয়ে শুরু হতে হবে।',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (isDisallowedPrivateHost(host)) {
    return {
      valid: false,
      sourceType: null,
      fileId: null,
      error: 'লোকাল বা প্রাইভেট নেটওয়ার্ক URL অনুমোদিত নয়।',
    };
  }

  if (
    host === 'drive.google.com' ||
    host === 'drive.usercontent.google.com' ||
    host === 'docs.google.com'
  ) {
    const driveRes = validateGoogleDriveUrlClient(trimmed);
    return {
      valid: driveRes.valid,
      sourceType: driveRes.valid ? 'drive' : null,
      fileId: driveRes.fileId,
      normalizedShareUrl: driveRes.normalizedShareUrl,
      directDownloadUrl: driveRes.directDownloadUrl,
      extractedVersion: null,
      error: driveRes.error,
    };
  }

  const extractedVersion = extractVersionFromApkReference(trimmed);
  const isGitHubHost =
    host === 'github.com' ||
    host.endsWith('.github.com') ||
    host.endsWith('.githubusercontent.com');

  return {
    valid: true,
    sourceType: isGitHubHost ? 'github' : 'direct',
    fileId: null,
    normalizedShareUrl: trimmed,
    directDownloadUrl: trimmed,
    extractedVersion,
  };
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

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

export function validateYouTubeTutorialUrl(rawUrl?: string | null): {
  valid: boolean;
  isEmpty: boolean;
  videoId: string | null;
  watchUrl: string;
  embedUrl: string;
  error?: string;
} {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: true, isEmpty: true, videoId: null, watchUrl: '', embedUrl: '' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      isEmpty: false,
      videoId: null,
      watchUrl: '',
      embedUrl: '',
      error: 'সঠিক YouTube URL দিন (যেমন: https://youtu.be/... বা youtube.com/watch?v=... বা /shorts/...)।',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      isEmpty: false,
      videoId: null,
      watchUrl: '',
      embedUrl: '',
      error: 'নিরাপদ HTTPS YouTube লিংক ব্যবহার করুন।',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return {
      valid: false,
      isEmpty: false,
      videoId: null,
      watchUrl: '',
      embedUrl: '',
      error: 'শুধুমাত্র অফিশিয়াল YouTube (youtube.com, youtu.be, shorts) লিংক অনুমোদিত।',
    };
  }

  const videoId = extractYouTubeVideoId(trimmed);
  if (!videoId) {
    return {
      valid: false,
      isEmpty: false,
      videoId: null,
      watchUrl: '',
      embedUrl: '',
      error: 'YouTube লিংক থেকে Video ID শনাক্ত করা যায়নি।',
    };
  }

  const normalized = normalizeYouTubeUrls(videoId);
  return {
    valid: true,
    isEmpty: false,
    videoId,
    watchUrl: normalized.watchUrl,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&playsinline=1&modestbranding=1`,
  };
}

export function formatApkSize(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'Unknown';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Authoritative runtime platform guard for the Nexora Android APK Update System.
 * Strictly requires native Capacitor Android (no user-agent, viewport, touch, or URL heuristics).
 */
export function isNativeAndroidApk(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function getInstalledAndroidVersion(options?: {
  forceRefresh?: boolean;
}): Promise<InstalledAndroidVersion> {
  if (cachedInstalledVersion && !options?.forceRefresh) return cachedInstalledVersion;

  if (!isNativeAndroidApk()) {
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
  const tutorialRaw = raw.tutorialVideoUrl ?? raw.tutorialYoutubeUrl;

  return {
    latestVersionName:
      typeof versionNameRaw === 'string' && versionNameRaw.trim()
        ? versionNameRaw.trim().slice(0, 40)
        : defaults.latestVersionName,
    latestVersionCode,
    minSupportedVersionCode: Math.min(minSupportedVersionCode, latestVersionCode),
    apkDriveUrl: typeof apkUrlRaw === 'string' ? apkUrlRaw.trim().slice(0, 512) : '',
    tutorialVideoUrl: typeof tutorialRaw === 'string' ? tutorialRaw.trim().slice(0, 512) : '',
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
      latestVersionCode: empty.latestVersionCode,
      latestVersionName: empty.latestVersionName,
      packageName: EXPECTED_NEXORA_PACKAGE,
      apkUrl: '',
      updateTitle: empty.updateTitle,
      updateMessage: empty.updateDescription,
      changelog: '',
      enabled: false,
      forceUpdate: false,
      tutorialYoutubeUrl: '',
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
    (typeof raw.versionCode === 'number' || typeof raw.latestVersionCode === 'number') &&
    (typeof raw.versionName === 'string' || typeof raw.latestVersionName === 'string');
  const publishedSourceRaw = raw.published || (hasFlatMeta ? raw : null);
  const draftSourceRaw = raw.draft || (hasFlatMeta ? raw : publishedSourceRaw);

  // Merge top-level aliases so newer or legacy documents are read seamlessly
  const publishedSource = publishedSourceRaw
    ? {
        ...publishedSourceRaw,
        tutorialVideoUrl:
          publishedSourceRaw.tutorialVideoUrl ??
          publishedSourceRaw.tutorialYoutubeUrl ??
          raw.tutorialVideoUrl ??
          raw.tutorialYoutubeUrl ??
          '',
        forceUpdate:
          typeof publishedSourceRaw.forceUpdate === 'boolean'
            ? publishedSourceRaw.forceUpdate
            : Boolean(raw.forceUpdate),
      }
    : null;
  const draftSource = draftSourceRaw
    ? {
        ...draftSourceRaw,
        tutorialVideoUrl:
          draftSourceRaw.tutorialVideoUrl ??
          draftSourceRaw.tutorialYoutubeUrl ??
          raw.tutorialVideoUrl ??
          raw.tutorialYoutubeUrl ??
          '',
        forceUpdate:
          typeof draftSourceRaw.forceUpdate === 'boolean'
            ? draftSourceRaw.forceUpdate
            : Boolean(raw.forceUpdate),
      }
    : null;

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
  const resolvedCode = published?.latestVersionCode ?? draft.latestVersionCode;
  const resolvedName = published?.latestVersionName ?? draft.latestVersionName;
  const resolvedForce = Boolean(published?.forceUpdate ?? draft.forceUpdate);
  const resolvedTutorial = published?.tutorialVideoUrl ?? draft.tutorialVideoUrl ?? '';

  return {
    versionCode: resolvedCode,
    versionName: resolvedName,
    latestVersionCode: resolvedCode,
    latestVersionName: resolvedName,
    packageName: published?.packageName ?? EXPECTED_NEXORA_PACKAGE,
    apkUrl: published?.apkDriveUrl ?? draft.apkDriveUrl,
    updateTitle: published?.updateTitle ?? draft.updateTitle,
    updateMessage: published?.updateDescription ?? draft.updateDescription,
    changelog: published?.changelog ?? draft.changelog ?? '',
    enabled,
    forceUpdate: resolvedForce,
    tutorialYoutubeUrl: resolvedTutorial,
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
  const trimmedApkUrl = (pub.apkDriveUrl || '').trim();
  const directDownloadUrl = driveFileId
    ? `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveFileId)}&export=download&confirm=t`
    : trimmedApkUrl.startsWith('https://')
    ? trimmedApkUrl
    : null;
  const rawTutorial = (pub.tutorialVideoUrl || stored.tutorialYoutubeUrl || '').trim();
  const validTutorial = validateYouTubeTutorialUrl(rawTutorial);
  const safeTutorialUrl = !validTutorial.isEmpty && validTutorial.valid ? validTutorial.watchUrl : '';

  return {
    versionCode: pub.latestVersionCode,
    versionName: pub.latestVersionName,
    packageName: pub.packageName || EXPECTED_NEXORA_PACKAGE,
    apkUrl: pub.apkDriveUrl,
    latestVersionName: pub.latestVersionName,
    latestVersionCode: pub.latestVersionCode,
    minSupportedVersionCode: pub.minSupportedVersionCode,
    apkDriveUrl: pub.apkDriveUrl,
    tutorialVideoUrl: safeTutorialUrl,
    tutorialYoutubeUrl: safeTutorialUrl,
    driveFileId,
    directDownloadUrl,
    proxyDownloadUrl: null,
    updateTitle: pub.updateTitle || DEFAULT_UPDATE_TITLE,
    updateDescription: pub.updateDescription || DEFAULT_UPDATE_MESSAGE,
    changelog: pub.changelog || '',
    forceUpdate: Boolean(pub.forceUpdate),
    optionalUpdate: !pub.forceUpdate,
    maintenanceMode: pub.maintenanceMode,
    maintenanceMessage: pub.maintenanceMessage,
    publishedAt: stored.publishedAt,
  };
}

interface CachedAppUpdateRecord {
  fetchedAt: number;
  verified: boolean;
  doc: StoredAppUpdateDocument;
}

function readLocalUpdateCache(): CachedAppUpdateRecord | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(APP_UPDATE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedAppUpdateRecord;
    if (
      !parsed ||
      typeof parsed.fetchedAt !== 'number' ||
      parsed.verified !== true ||
      !parsed.doc
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalUpdateCache(docValue: StoredAppUpdateDocument): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const record: CachedAppUpdateRecord = {
      fetchedAt: Date.now(),
      verified: true,
      doc: docValue,
    };
    localStorage.setItem(APP_UPDATE_CACHE_KEY, JSON.stringify(record));
  } catch {
    // ignore storage limits
  }
}

function readQuotaBackoffUntil(): number {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const val = Number(localStorage.getItem(APP_UPDATE_QUOTA_BACKOFF_KEY));
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

function writeQuotaBackoffUntil(timestampMs: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(APP_UPDATE_QUOTA_BACKOFF_KEY, String(timestampMs));
  } catch {
    // ignore storage limits
  }
}

function evaluateNormalizedUpdate(
  normalized: StoredAppUpdateDocument,
  installed: InstalledAndroidVersion,
  options?: { fromCache?: boolean; forceOnly?: boolean }
): AppUpdateCheckResponse {
  const publicPayload = buildPublicPayload(normalized);

  if (!normalized.isPublished || !publicPayload) {
    return {
      ok: true,
      fromCache: options?.fromCache,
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

  if (!options?.forceOnly && normalized.status === 'maintenance' && publicPayload.maintenanceMode) {
    return {
      ok: true,
      fromCache: options?.fromCache,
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

  if (!needsUpdate) {
    return {
      ok: true,
      fromCache: options?.fromCache,
      checkedAt: new Date().toISOString(),
      platform: 'android',
      installedVersionCode: installed.versionCode,
      installedVersionName: installed.versionName,
      action: 'none',
      status: normalized.status,
      isPublished: true,
      update: publicPayload,
    };
  }

  if (options?.forceOnly && !publicPayload.forceUpdate) {
    return {
      ok: true,
      fromCache: true,
      checkedAt: new Date().toISOString(),
      platform: 'android',
      installedVersionCode: installed.versionCode,
      installedVersionName: installed.versionName,
      action: 'none',
      status: normalized.status,
      isPublished: true,
      update: publicPayload,
    };
  }

  const action: AppUpdateDecisionAction = publicPayload.forceUpdate ? 'mandatory' : 'optional';
  return {
    ok: true,
    fromCache: options?.fromCache,
    checkedAt: new Date().toISOString(),
    platform: 'android',
    installedVersionCode: installed.versionCode,
    installedVersionName: installed.versionName,
    action,
    status: normalized.status,
    isPublished: true,
    update: publicPayload,
  };
}

function buildOfflineFallbackResponse(
  installed: InstalledAndroidVersion,
  errorMsg: string,
  quotaExceeded = false
): AppUpdateCheckResponse {
  const cached = readLocalUpdateCache();
  if (cached && Date.now() - cached.fetchedAt <= APP_UPDATE_OFFLINE_FORCE_MAX_AGE_MS) {
    const evalResult = evaluateNormalizedUpdate(cached.doc, installed, {
      fromCache: true,
      forceOnly: true,
    });
    if (evalResult.action === 'mandatory') {
      return {
        ...evalResult,
        networkError: !quotaExceeded,
        quotaExceeded,
        error: errorMsg,
      };
    }
  }

  return {
    ok: false,
    networkError: !quotaExceeded,
    quotaExceeded,
    fromCache: Boolean(cached),
    platform: 'android',
    installedVersionCode: installed.versionCode,
    installedVersionName: installed.versionName,
    action: 'none',
    status: 'disabled',
    isPublished: false,
    update: null,
    error: errorMsg,
  };
}

/**
 * Zero-Firestore-read resume check: re-reads only the native Android versionCode
 * and re-evaluates against the already-fetched in-memory/cached update document.
 * Calling this on app resume ensures returning after installing a newer APK dismisses
 * the popup immediately, while returning from the browser without installing keeps it active.
 */
export async function recheckInstalledVersionAgainstUpdate(): Promise<AppUpdateCheckResponse | null> {
  if (!isNativeAndroidApk()) return null;

  const installed = await getInstalledAndroidVersion({ forceRefresh: true });
  if (!installed.isNativeAndroid) return null;

  // If startup check failed due to transient offline/timeout (and not quota exhaustion),
  // perform one clean server re-check now that the app resumed or came back online.
  if (
    !sessionUpdateCheckResult ||
    (sessionUpdateCheckResult.ok === false &&
      sessionUpdateCheckResult.networkError &&
      !sessionUpdateCheckResult.quotaExceeded &&
      typeof navigator !== 'undefined' &&
      navigator.onLine !== false)
  ) {
    const fresh = await checkForAppUpdate({ bypassSessionCache: true });
    if (fresh.ok) {
      sessionUpdateCheckResult = fresh;
    }
    return fresh;
  }

  const sourceDoc = readLocalUpdateCache()?.doc;
  const baseUpdate = sessionUpdateCheckResult?.update;

  if (sourceDoc) {
    const updated = evaluateNormalizedUpdate(sourceDoc, installed, {
      fromCache: Boolean(sessionUpdateCheckResult?.fromCache),
    });
    sessionUpdateCheckResult = updated;
    return updated;
  }

  if (baseUpdate && sessionUpdateCheckResult) {
    const needsUpdate = shouldShowUpdatePopup({
      enabled: sessionUpdateCheckResult.isPublished,
      publishedVersionCode: baseUpdate.latestVersionCode,
      installedVersionCode: installed.versionCode,
      packageName: baseUpdate.packageName || EXPECTED_NEXORA_PACKAGE,
      apkUrl: baseUpdate.apkUrl || baseUpdate.apkDriveUrl,
    });
    const nextAction: AppUpdateDecisionAction =
      sessionUpdateCheckResult.action === 'maintenance'
        ? 'maintenance'
        : needsUpdate
        ? baseUpdate.forceUpdate
          ? 'mandatory'
          : 'optional'
        : 'none';
    const nextRes: AppUpdateCheckResponse = {
      ...sessionUpdateCheckResult,
      installedVersionCode: installed.versionCode,
      installedVersionName: installed.versionName,
      action: nextAction,
    };
    sessionUpdateCheckResult = nextRes;
    return nextRes;
  }

  return sessionUpdateCheckResult;
}

/**
 * Lightweight single-launch Firestore update check for native Android only.
 * - Guaranteed at most 1 server read per launch session (deduplicated promise + in-memory cache).
 * - Never attaches onSnapshot, never polls, never writes to Firestore.
 * - Stores last verified response in localStorage; obeys documented 7-day offline Force Update policy.
 * - Backs off for 30 minutes after HTTP 429 / resource-exhausted to prevent retry loops.
 */
export async function checkForAppUpdate(options?: {
  bypassSessionCache?: boolean;
}): Promise<AppUpdateCheckResponse> {
  if (!isNativeAndroidApk()) {
    return {
      ok: true,
      platform: 'web',
      installedVersionCode: 1,
      installedVersionName: '1.0',
      action: 'none',
      status: 'disabled',
      isPublished: false,
      update: null,
    };
  }

  const installed = await getInstalledAndroidVersion();

  if (!installed.isNativeAndroid) {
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

  // Optional TTL short-circuit (0 by default so each cold launch reads once)
  if (!options?.bypassSessionCache && APP_UPDATE_CACHE_TTL_MS > 0) {
    const cached = readLocalUpdateCache();
    if (cached && Date.now() - cached.fetchedAt < APP_UPDATE_CACHE_TTL_MS) {
      const ttlResult = evaluateNormalizedUpdate(cached.doc, installed, { fromCache: true });
      sessionUpdateCheckResult = ttlResult;
      return ttlResult;
    }
  }

  const runSingleCheck = async (): Promise<AppUpdateCheckResponse> => {
    // Respect quota backoff window — zero retry loops on Spark 429 exhaustion
    const backoffUntil = readQuotaBackoffUntil();
    if (backoffUntil > Date.now()) {
      return buildOfflineFallbackResponse(
        installed,
        'Firestore quota cooldown active.',
        true
      );
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return buildOfflineFallbackResponse(installed, 'Offline');
    }

    try {
      const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Update check timed out')), 12000);
      });

      const snap = await Promise.race([getDocFromServer(ref), timeoutPromise]);
      if (!snap.exists()) {
        const emptyNormalized = normalizeAppUpdateDocument(null);
        writeLocalUpdateCache(emptyNormalized);
        return evaluateNormalizedUpdate(emptyNormalized, installed);
      }

      const normalized = normalizeAppUpdateDocument(snap.data());
      writeLocalUpdateCache(normalized);
      writeQuotaBackoffUntil(0);
      return evaluateNormalizedUpdate(normalized, installed);
    } catch (err: any) {
      const isQuota = isQuotaExceededError(err);
      if (isQuota) {
        writeQuotaBackoffUntil(Date.now() + APP_UPDATE_QUOTA_BACKOFF_MS);
      }
      console.warn('[AppUpdate] Skipping update fetch:', err?.message || err);
      return buildOfflineFallbackResponse(
        installed,
        err?.message || 'Unable to verify updates right now.',
        isQuota
      );
    }
  };

  const promise = runSingleCheck().then((res) => {
    if (!options?.bypassSessionCache) {
      // Cache ok or quota-backoff responses for this session; allow resume retry after transient offline/timeout
      if (res.ok || res.quotaExceeded) {
        sessionUpdateCheckResult = res;
      }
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

async function assertVerifiedAdminSession() {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('অ্যাডমিন সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় লগইন করুন।');
  }

  let isVerified = Boolean(user.emailVerified);
  try {
    let tokenResult = await user.getIdTokenResult(false);
    let claims = tokenResult?.claims as Record<string, any> | undefined;
    isVerified =
      Boolean(user.emailVerified) ||
      claims?.email_verified === true ||
      String(claims?.firebase?.sign_in_provider || '') === 'google.com';

    if (!isVerified) {
      tokenResult = await user.getIdTokenResult(true);
      claims = tokenResult?.claims as Record<string, any> | undefined;
      isVerified =
        claims?.email_verified === true ||
        String(claims?.firebase?.sign_in_provider || '') === 'google.com';
    }
  } catch {
    // Fall back to user.emailVerified if token refresh fails transiently
  }

  if (!isVerified) {
    throw new Error(
      `অ্যাডমিন হিসেবে আপডেট Publish করতে ইমেইল ভেরিফাইড হওয়া আবশ্যক (${user.email || user.uid})। ইমেইল ভেরিফাই করুন অথবা Google Sign-In দিয়ে লগইন করুন (permission-denied)।`
    );
  }

  return user;
}

function isQuotaExceededError(err: unknown): boolean {
  const code = typeof (err as any)?.code === 'string' ? (err as any).code.toLowerCase() : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return code === 'resource-exhausted' || msg.includes('quota exceeded');
}

export async function getDirectAdminAppUpdateConfig(): Promise<StoredAppUpdateDocument> {
  const path = `${APP_UPDATE_COLLECTION}/${APP_UPDATE_DOC_ID}`;
  try {
    const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);
    let snap;
    try {
      snap = await getDocFromServer(ref);
    } catch (serverErr) {
      if (isQuotaExceededError(serverErr)) {
        throw serverErr;
      }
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
  forceUpdate?: boolean;
  apkFileName?: string;
  apkFileSizeBytes?: number;
  tutorialVideoUrl?: string;
}

export async function publishDirectAppUpdate(
  input: PublishDirectAppUpdateInput
): Promise<StoredAppUpdateDocument> {
  const user = await assertVerifiedAdminSession();

  const cleanVersionCode = Math.floor(Number(input.versionCode));
  const cleanVersionName = (input.versionName || '').trim().slice(0, 40);

  if (input.packageName !== EXPECTED_NEXORA_PACKAGE) {
    throw new Error(`শুধুমাত্র ${EXPECTED_NEXORA_PACKAGE} প্যাকেজ অনুমোদিত।`);
  }
  if (!Number.isInteger(cleanVersionCode) || cleanVersionCode < 1 || cleanVersionCode > 10000000) {
    throw new Error('সঠিক Version Code (১ বা তার বেশি পূর্ণসংখ্যা) দিন।');
  }
  if (!cleanVersionName) {
    throw new Error('সঠিক Version Name দিন (যেমন: 1.0.15)।');
  }

  let normalizedUrl = (input.apkUrl || '').trim().slice(0, 512);
  if (input.enabled || normalizedUrl.length > 0) {
    const urlCheck = validateApkDownloadUrlClient(normalizedUrl);
    if (!urlCheck.valid) {
      throw new Error(urlCheck.error || 'সঠিক HTTPS APK ডাউনলোড লিংক দিন।');
    }
    normalizedUrl = (urlCheck.normalizedShareUrl || normalizedUrl).slice(0, 512);
  }

  const tutorialCheck = validateYouTubeTutorialUrl(input.tutorialVideoUrl);
  if (!tutorialCheck.valid) {
    throw new Error(tutorialCheck.error || 'সঠিক YouTube টিউটোরিয়াল লিংক দিন।');
  }

  const adminIdentity = (user.email || user.uid || 'admin').slice(0, 160);
  const nowIso = new Date().toISOString();
  const cleanTitle = (input.updateTitle || DEFAULT_UPDATE_TITLE).trim().slice(0, 160) || DEFAULT_UPDATE_TITLE;
  const cleanMessage = (input.updateMessage || DEFAULT_UPDATE_MESSAGE).trim().slice(0, 2000);
  const cleanChangelog = (input.changelog || '').trim().slice(0, 4000);
  const cleanTutorialUrl = tutorialCheck.isEmpty ? '' : tutorialCheck.watchUrl.slice(0, 512);
  const isForceUpdate = Boolean(input.forceUpdate);
  const cleanFileName = (input.apkFileName || '').trim().slice(0, 200) || null;
  const cleanFileSize =
    typeof input.apkFileSizeBytes === 'number' &&
    Number.isFinite(input.apkFileSizeBytes) &&
    input.apkFileSizeBytes > 0 &&
    input.apkFileSizeBytes <= 2147483647
      ? Math.floor(input.apkFileSizeBytes)
      : null;

  const snapshotFields: AppUpdateConfigFields = {
    latestVersionName: cleanVersionName,
    latestVersionCode: cleanVersionCode,
    minSupportedVersionCode: 1,
    apkDriveUrl: normalizedUrl,
    tutorialVideoUrl: cleanTutorialUrl,
    updateTitle: cleanTitle,
    updateDescription: cleanMessage,
    changelog: cleanChangelog,
    packageName: EXPECTED_NEXORA_PACKAGE,
    forceUpdate: isForceUpdate,
    optionalUpdate: !isForceUpdate,
    maintenanceMode: false,
    maintenanceMessage:
      'সার্ভার ও অ্যাপ উন্নয়নের কাজ চলছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
  };

  // Strictly matches deployed firestore.rules hasOnly allowlist on settings/appUpdate
  const payload = {
    versionCode: cleanVersionCode,
    versionName: cleanVersionName,
    packageName: EXPECTED_NEXORA_PACKAGE,
    apkUrl: normalizedUrl,
    updateTitle: cleanTitle,
    updateMessage: cleanMessage,
    changelog: cleanChangelog,
    enabled: Boolean(input.enabled),
    apkFileName: cleanFileName,
    apkFileSizeBytes: cleanFileSize,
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
    const verifiedSnap = await runWithFirebaseNetworkEnabled(async () => {
      await setDoc(ref, payload, { merge: false });
      return await confirmFirestoreWrite({
        verifyDocRef: ref,
        requireServerSnapExists: true,
        timeoutMs: 15000,
      });
    });
    const normalizedResult = normalizeAppUpdateDocument(
      verifiedSnap?.exists()
        ? verifiedSnap.data()
        : { ...payload, updatedAt: nowIso, publishedAt: nowIso }
    );
    sessionUpdateCheckResult = null;
    writeLocalUpdateCache(normalizedResult);
    return normalizedResult;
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
  const user = await assertVerifiedAdminSession();

  const current = await getDirectAdminAppUpdateConfig();
  const adminIdentity = user.email || user.uid;
  const pub = current.published || current.draft;
  const path = `${APP_UPDATE_COLLECTION}/${APP_UPDATE_DOC_ID}`;
  const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);

  const safeVersionCode =
    Number.isInteger(current.versionCode) && current.versionCode >= 1
      ? current.versionCode
      : Math.max(1, Math.floor(pub.latestVersionCode || 1));
  const safeVersionName = (current.versionName || pub.latestVersionName || '1.0.0').trim().slice(0, 40);
  const safeUpdateTitle = (current.updateTitle || pub.updateTitle || DEFAULT_UPDATE_TITLE).trim().slice(0, 160);

  const payload = {
    versionCode: safeVersionCode,
    versionName: safeVersionName || '1.0.0',
    packageName: EXPECTED_NEXORA_PACKAGE,
    apkUrl: (current.apkUrl ?? pub.apkDriveUrl ?? '').slice(0, 512),
    updateTitle: safeUpdateTitle || DEFAULT_UPDATE_TITLE,
    updateMessage: (current.updateMessage ?? pub.updateDescription ?? DEFAULT_UPDATE_MESSAGE).slice(0, 2000),
    changelog: (current.changelog ?? pub.changelog ?? '').slice(0, 4000),
    enabled: false,
    apkFileName: current.apkFileName ? current.apkFileName.slice(0, 200) : null,
    apkFileSizeBytes:
      typeof current.apkFileSizeBytes === 'number' && current.apkFileSizeBytes >= 0
        ? Math.floor(current.apkFileSizeBytes)
        : null,
    tutorialVideoUrl: pub.tutorialVideoUrl ? pub.tutorialVideoUrl.slice(0, 512) : null,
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
    const verifiedSnap = await confirmFirestoreWrite({
      verifyDocRef: ref,
      requireServerSnapExists: true,
    });
    sessionUpdateCheckResult = null;
    return normalizeAppUpdateDocument(verifiedSnap?.exists() ? verifiedSnap.data() : payload);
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
