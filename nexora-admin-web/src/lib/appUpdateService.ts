import { auth } from './firebase';
import { buildApiUrl } from './apiConfig';
import type {
  AppUpdateConfigFields,
  AppUpdateLinkTestResult,
  StoredAppUpdateDocument,
} from '../types/appUpdate';

const ALLOWED_DRIVE_HOSTS = new Set([
  'drive.google.com',
  'drive.usercontent.google.com',
  'docs.google.com',
]);

export function extractGoogleDriveFileId(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_DRIVE_HOSTS.has(host)) return null;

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

  return { valid: true, fileId };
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

async function getAdminAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('অ্যাডমিন সেশন পাওয়া যায়নি। অনুগ্রহ করে আবার লগইন করুন।');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function getAdminAppUpdateConfig(): Promise<{
  ok: boolean;
  config: StoredAppUpdateDocument;
}> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch(buildApiUrl('/api/admin/app-update'), {
    method: 'GET',
    headers,
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || 'App Update কনফিগারেশন লোড করা যায়নি।');
  }
  return data;
}

export async function saveAdminAppUpdateConfig(
  payload: AppUpdateConfigFields
): Promise<{ ok: boolean; config: StoredAppUpdateDocument }> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch(buildApiUrl('/api/admin/app-update'), {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || 'কনফিগারেশন সংরক্ষণ করা যায়নি।');
  }
  return data;
}

export async function publishAdminAppUpdateConfig(
  payload: AppUpdateConfigFields
): Promise<{ ok: boolean; config: StoredAppUpdateDocument }> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch(buildApiUrl('/api/admin/app-update/publish'), {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || 'আপডেট Publish করা যায়নি।');
  }
  return data;
}

export async function disableAdminAppUpdate(): Promise<{
  ok: boolean;
  config: StoredAppUpdateDocument;
}> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch(buildApiUrl('/api/admin/app-update/disable'), {
    method: 'POST',
    headers,
  });
  const data = await res.json();
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || 'আপডেট Disable করা যায়নি।');
  }
  return data;
}

export async function testAdminAppUpdateLink(
  apkDriveUrl: string
): Promise<AppUpdateLinkTestResult> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch(buildApiUrl('/api/admin/app-update/test-link'), {
    method: 'POST',
    headers,
    body: JSON.stringify({ apkDriveUrl }),
  });
  const data = await res.json();
  if (typeof data?.ok !== 'boolean') {
    throw new Error('ডাউনলোড লিংক যাচাই করা যায়নি।');
  }
  return data as AppUpdateLinkTestResult;
}
