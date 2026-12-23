import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { auth } from './firebase';
import { buildApiUrl, getBackendBaseUrl } from './apiConfig';
import type {
  ApkDownloadProgress,
  AppUpdateCheckResponse,
  AppUpdateConfigFields,
  AppUpdateLinkTestResult,
  InstalledAndroidVersion,
  StoredAppUpdateDocument,
} from '../types/appUpdate';

interface NexoraAppUpdatePluginInterface {
  getAppVersion(): Promise<{ packageName: string; versionName: string; versionCode: number }>;
  canRequestPackageInstalls(): Promise<{ allowed: boolean }>;
  openInstallUnknownAppsSettings(): Promise<{ opened: boolean }>;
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

let cachedInstalledVersion: InstalledAndroidVersion | null = null;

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
  error?: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, fileId: null, error: 'Google Drive APK URL is required.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { valid: false, fileId: null, error: 'URL must start with https://' };
    }
    const fileId = extractGoogleDriveFileId(trimmed);
    if (!fileId) {
      return {
        valid: false,
        fileId: null,
        error: 'Valid Google Drive file link required (e.g., https://drive.google.com/file/d/FILE_ID/view).',
      };
    }
    return { valid: true, fileId };
  } catch {
    return { valid: false, fileId: null, error: 'Invalid URL format.' };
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
      packageName: 'com.nexora.education',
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
      packageName: info?.packageName || 'com.nexora.education',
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
        packageName: capInfo?.id || 'com.nexora.education',
        versionCode: Number.isFinite(buildNum) && buildNum >= 1 ? Math.floor(buildNum) : 1,
        versionName: capInfo?.version || '1.0',
      };
      return cachedInstalledVersion;
    } catch {
      cachedInstalledVersion = {
        isNativeAndroid: true,
        packageName: 'com.nexora.education',
        versionCode: 1,
        versionName: '1.0',
      };
      return cachedInstalledVersion;
    }
  }
}

/**
 * Returns version headers for backend minimum-version enforcement when running on native Android.
 */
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

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = 6500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks backend `/api/app-update/check` using installed Android versionCode.
 * Never falsely blocks users during temporary network outages.
 */
export async function checkForAppUpdate(options?: {
  forceEvenOnWeb?: boolean;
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

  let targetUrl: string;
  try {
    const query = new URLSearchParams({
      platform: 'android',
      versionCode: String(installed.versionCode),
      versionName: installed.versionName,
    });
    targetUrl = buildApiUrl(`/api/app-update/check?${query.toString()}`);
  } catch (err: any) {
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
      error: err?.message || 'Backend URL unavailable',
    };
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(
        targetUrl,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            ...getAndroidVersionHeaders(),
          },
        },
        6500
      );

      if (!res.ok) {
        if (attempt === 0 && res.status >= 500) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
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
          error: `HTTP ${res.status}`,
        };
      }

      const data = (await res.json()) as AppUpdateCheckResponse;
      return data;
    } catch (err: any) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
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
        error: err?.message || 'Network check timed out',
      };
    }
  }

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
  };
}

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
    // Web preview fallback: open server proxy or Drive download URL safely without window.open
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

// --- ADMIN PANEL API HELPERS ---

async function adminApiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('অ্যাডমিন সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় সাইন ইন করুন।');
  }
  const token = await user.getIdToken();
  const res = await fetch(buildApiUrl(path), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface AdminAppUpdateResponse {
  ok: boolean;
  config: StoredAppUpdateDocument;
  draftDriveFileId: string | null;
  publishedDriveFileId: string | null;
}

export async function getAdminAppUpdateConfig(): Promise<AdminAppUpdateResponse> {
  return adminApiFetch<AdminAppUpdateResponse>('/api/admin/app-update', {
    method: 'GET',
  });
}

export async function saveAdminAppUpdateConfig(
  payload: AppUpdateConfigFields
): Promise<AdminAppUpdateResponse> {
  return adminApiFetch<AdminAppUpdateResponse>('/api/admin/app-update', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function publishAdminAppUpdateConfig(
  payload: AppUpdateConfigFields
): Promise<AdminAppUpdateResponse> {
  return adminApiFetch<AdminAppUpdateResponse>('/api/admin/app-update/publish', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function disableAdminAppUpdate(): Promise<AdminAppUpdateResponse> {
  return adminApiFetch<AdminAppUpdateResponse>('/api/admin/app-update/disable', {
    method: 'POST',
  });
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
  const data = (await res.json().catch(() => ({}))) as AppUpdateLinkTestResult;
  return data;
}
