import {
  doc,
  enableNetwork,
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
export const DEFAULT_UPDATE_TITLE = 'নতুন আপডেট এসেছে!';
export const DEFAULT_UPDATE_MESSAGE =
  'Nexora-এর নতুন ভার্সন প্রকাশিত হয়েছে। সর্বশেষ ফিচার ও উন্নত অভিজ্ঞতা পেতে অ্যাপটি আপডেট করুন।';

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

export interface ParsedApkReferenceVersion {
  versionCode: number;
  versionName: string;
}

export function extractVersionFromApkReference(
  rawInput: string
): ParsedApkReferenceVersion | null {
  const trimmed = String(rawInput || '').trim();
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
  const trimmed = String(rawUrl || '').trim();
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
      error: 'সঠিক URL ফরম্যাটে লিংক দিন।',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      sourceType: null,
      fileId: null,
      error: 'নিরাপত্তার জন্য অবশ্যই https:// লিংক দিতে হবে।',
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

  if (ALLOWED_DRIVE_HOSTS.has(host)) {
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

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

export function extractYouTubeVideoId(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const shortMatch = trimmed.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
  if (shortMatch?.[1]) return shortMatch[1];
  const liveMatch = trimmed.match(/(?:youtube(?:-nocookie)?\.com\/live\/)([a-zA-Z0-9_-]{11})/);
  if (liveMatch?.[1]) return liveMatch[1];
  const fullMatch = trimmed.match(
    /(?:youtube(?:-nocookie)?\.com\/(?:watch\?.*v=|embed\/|shorts\/|v\/))([a-zA-Z0-9_-]{11})/
  );
  if (fullMatch?.[1]) return fullMatch[1];
  const vParamMatch = trimmed.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (vParamMatch?.[1]) return vParamMatch[1];
  return null;
}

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
      error: 'সঠিক YouTube URL দিন (watch, youtu.be বা shorts)।',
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
  if (!ALLOWED_YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())) {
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
  return {
    valid: true,
    isEmpty: false,
    videoId,
    watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&playsinline=1&modestbranding=1`,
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
    updatedAt: timestampToIso(raw.updatedAt) || nowZero,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : 'system',
    publishedAt: timestampToIso(raw.publishedAt),
    publishedBy: typeof raw.publishedBy === 'string' ? raw.publishedBy : null,
  };
}

function formatAdminUpdateError(err: unknown, fallbackBn: string): string {
  const code = typeof (err as any)?.code === 'string' ? (err as any).code.toLowerCase() : '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');

  if (code === 'resource-exhausted' || rawMessage.toLowerCase().includes('quota exceeded')) {
    return 'Firebase Firestore-এর দৈনিক কোটা শেষ হয়ে গেছে (resource-exhausted / Quota exceeded)। কোটা রিসেট না হওয়া পর্যন্ত অথবা Firebase Console-এ Blaze প্ল্যান চালু না করা পর্যন্ত নতুন আপডেট সংরক্ষণ বা পড়া যাবে না।';
  }
  if (code === 'permission-denied') {
    return 'অনুমতি নেই (permission-denied): শুধুমাত্র ভেরিফাইড অ্যাডমিন Firebase-এ আপডেট Publish করতে পারবেন। Google Sign-In দিয়ে লগইন করে চেষ্টা করুন।';
  }
  if (code === 'unauthenticated') {
    return 'সেশন মেয়াদোত্তীর্ণ বা লগইন নেই (unauthenticated): পুনরায় লগইন করে চেষ্টা করুন।';
  }
  if (code === 'unavailable' || rawMessage.toLowerCase().includes('offline')) {
    return 'Firebase সার্ভারে সংযোগ পাওয়া যায়নি (unavailable): ইন্টারনেট সংযোগ যাচাই করে আবার চেষ্টা করুন।';
  }
  if (code) {
    return `[${code}] ${rawMessage || fallbackBn}`;
  }
  return rawMessage || fallbackBn;
}

function isQuotaExceededError(err: unknown): boolean {
  const code = typeof (err as any)?.code === 'string' ? (err as any).code.toLowerCase() : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return code === 'resource-exhausted' || msg.includes('quota exceeded');
}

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

export async function getDirectAdminAppUpdateConfig(): Promise<StoredAppUpdateDocument> {
  const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);
  try {
    await enableNetwork(db).catch(() => {});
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
    throw new Error(
      formatAdminUpdateError(err, 'App Update কনফিগারেশন Firestore থেকে লোড করা যায়নি।')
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

  const ref = doc(db, APP_UPDATE_COLLECTION, APP_UPDATE_DOC_ID);
  try {
    await enableNetwork(db).catch(() => {});
    await setDoc(ref, payload, { merge: false });
    const verifiedSnap = await getDocFromServer(ref);
    if (!verifiedSnap.exists()) {
      throw new Error('সার্ভারে আপডেট ডকুমেন্ট সংরক্ষণ নিশ্চিত করা যায়নি।');
    }
    return normalizeAppUpdateDocument(
      verifiedSnap.exists()
        ? verifiedSnap.data()
        : { ...payload, updatedAt: nowIso, publishedAt: nowIso }
    );
  } catch (err) {
    throw new Error(formatAdminUpdateError(err, 'Firestore-এ আপডেট মেটাডেটা সংরক্ষণ করা যায়নি।'));
  }
}

export async function disableDirectAppUpdate(): Promise<StoredAppUpdateDocument> {
  const user = await assertVerifiedAdminSession();

  const current = await getDirectAdminAppUpdateConfig();
  const adminIdentity = user.email || user.uid;
  const pub = current.published || current.draft;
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
    await enableNetwork(db).catch(() => {});
    await setDoc(ref, payload, { merge: false });
    const verifiedSnap = await getDocFromServer(ref);
    if (!verifiedSnap.exists()) {
      throw new Error('সার্ভারে আপডেট Disable নিশ্চিত করা যায়নি।');
    }
    return normalizeAppUpdateDocument(verifiedSnap.data());
  } catch (err) {
    throw new Error(formatAdminUpdateError(err, 'আপডেট Disable করা যায়নি।'));
  }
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
