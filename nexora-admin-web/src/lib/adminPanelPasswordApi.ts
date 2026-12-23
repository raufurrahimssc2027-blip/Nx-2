import { buildApiUrl } from './apiConfig';
import { auth } from './firebase';

interface InMemoryPanelUnlockState {
  uid: string;
  token: string;
  expiresAt: number;
}

let inMemoryUnlockState: InMemoryPanelUnlockState | null = null;

export interface AdminPanelPasswordStatus {
  unlocked: boolean;
  isCustom: boolean;
  updatedAt: string | null;
}

export function clearAdminPanelUnlockToken(): void {
  inMemoryUnlockState = null;
}

export function getAdminPanelUnlockToken(expectedUid?: string): string | null {
  if (!inMemoryUnlockState) return null;
  const currentUid = expectedUid || auth.currentUser?.uid || '';
  if (!currentUid || inMemoryUnlockState.uid !== currentUid) {
    inMemoryUnlockState = null;
    return null;
  }
  if (Date.now() >= inMemoryUnlockState.expiresAt) {
    inMemoryUnlockState = null;
    return null;
  }
  return inMemoryUnlockState.token;
}

async function getAdminAuthContext(): Promise<{ uid: string; idToken: string }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('অ্যাডমিন অ্যাকাউন্টে সাইন ইন করা নেই।');
  }
  const idToken = await user.getIdToken();
  return { uid: user.uid, idToken };
}

async function parseJsonSafe(res: Response): Promise<Record<string, any>> {
  try {
    return (await res.json()) as Record<string, any>;
  } catch {
    return {};
  }
}

export async function fetchAdminPanelPasswordStatus(): Promise<AdminPanelPasswordStatus> {
  const { uid, idToken } = await getAdminAuthContext();
  const unlockToken = getAdminPanelUnlockToken(uid);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
  };
  if (unlockToken) {
    headers['X-Admin-Panel-Token'] = unlockToken;
  }

  const res = await fetch(buildApiUrl('/api/admin/panel-password/status'), {
    method: 'GET',
    headers,
  });
  const data = await parseJsonSafe(res);

  if (!res.ok || data.ok !== true) {
    throw new Error(data.error || 'অ্যাডমিন নিরাপত্তা যাচাই করা যায়নি।');
  }

  if (!data.unlocked) {
    clearAdminPanelUnlockToken();
  }

  return {
    unlocked: Boolean(data.unlocked),
    isCustom: Boolean(data.isCustom),
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
  };
}

export async function verifyAdminPanelPassword(password: string): Promise<{ unlocked: boolean; expiresAt: number }> {
  const { uid, idToken } = await getAdminAuthContext();

  const res = await fetch(buildApiUrl('/api/admin/panel-password/verify'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ password }),
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || data.ok !== true || !data.unlockToken) {
    throw new Error(data.error || 'ভুল পাসওয়ার্ড! আবার চেষ্টা করুন।');
  }

  const expiresAt = typeof data.expiresAt === 'number' ? data.expiresAt : Date.now() + 12 * 60 * 60 * 1000;
  inMemoryUnlockState = {
    uid,
    token: String(data.unlockToken),
    expiresAt,
  };

  return {
    unlocked: true,
    expiresAt,
  };
}

export async function changeAdminPanelPassword(
  currentPassword: string,
  newPassword: string
): Promise<{ updatedAt: string }> {
  const { uid, idToken } = await getAdminAuthContext();

  const res = await fetch(buildApiUrl('/api/admin/panel-password/change'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ currentPassword, newPassword }),
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || data.ok !== true) {
    throw new Error(data.error || 'পাসওয়ার্ড পরিবর্তন করা যায়নি।');
  }

  if (data.unlockToken) {
    inMemoryUnlockState = {
      uid,
      token: String(data.unlockToken),
      expiresAt: typeof data.expiresAt === 'number' ? data.expiresAt : Date.now() + 12 * 60 * 60 * 1000,
    };
  }

  return {
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
  };
}

export async function lockAdminPanel(): Promise<void> {
  const currentToken = inMemoryUnlockState?.token || '';
  clearAdminPanelUnlockToken();

  try {
    const user = auth.currentUser;
    if (!user) return;
    const idToken = await user.getIdToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    };
    if (currentToken) {
      headers['X-Admin-Panel-Token'] = currentToken;
    }
    await fetch(buildApiUrl('/api/admin/panel-password/lock'), {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
  } catch {
    // Token is already cleared from in-memory state
  }
}
