import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
  query,
  where,
  limit,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { isNativeAndroid } from './capacitor';
import { isSuperAdminEmail } from './studentIdentity';
import type { UserSession, DeviceType, SessionStatus } from '../types';

export { type UserSession, type DeviceType, type SessionStatus };

export interface DeviceDetails {
  deviceInfo: string;
  deviceName: string;
  deviceType: DeviceType;
  platform: DeviceType;
  os: string;
  browser: string;
  appVersion: string;
  deviceId: string;
}

const LOCAL_SESSION_KEY = 'nexora_session_id';
const LOCAL_DEVICE_KEY = 'nexora_device_id';
const HEARTBEAT_MIN_INTERVAL_MS = 15 * 60 * 1000;
export const MAX_ACTIVE_SESSIONS = 2;

const lastHeartbeatWriteMsBySession = new Map<string, number>();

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

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '').toLowerCase();
  const msg = String((err as { message?: unknown }).message || err).toLowerCase();
  return code === 'permission-denied' || msg.includes('permission_denied') || msg.includes('missing or insufficient permissions');
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = String((err as { code?: unknown }).code || '').toLowerCase();
  const msg = String((err as { message?: unknown }).message || err).toLowerCase();
  return code === 'resource-exhausted' || msg.includes('resource_exhausted') || msg.includes('quota exceeded');
}

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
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
  throw new Error(JSON.stringify(errInfo));
}

function formatSessionAdminActionError(err: unknown, fallbackMessage: string): Error {
  if (isQuotaExceededError(err)) {
    return new Error(
      'Firestore daily quota exceeded (RESOURCE_EXHAUSTED). Quota resets daily at midnight Pacific Time.'
    );
  }
  if (err instanceof Error) return err;
  return new Error(fallbackMessage);
}

/**
 * Returns existing sessionId from localStorage, or generates a new one.
 */
export function getOrCreateSessionId(): string {
  if (typeof window === 'undefined') {
    return `sess_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  }
  let sid = localStorage.getItem(LOCAL_SESSION_KEY);
  if (!sid || sid.trim() === '') {
    sid = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    localStorage.setItem(LOCAL_SESSION_KEY, sid);
  }
  return sid;
}

/**
 * Returns safe, non-secret unique device identifier stored locally on device.
 */
export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') {
    return `DEV-${Math.random().toString(36).substring(2, 10).toUpperCase()}`;
  }
  let did = localStorage.getItem(LOCAL_DEVICE_KEY);
  if (!did || !did.startsWith('DEV-')) {
    const raw =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()
        : Math.random().toString(36).substring(2, 10).toUpperCase();
    did = `DEV-${raw}`;
    localStorage.setItem(LOCAL_DEVICE_KEY, did);
  }
  return did;
}

/**
 * Generates human-friendly device & browser description without collecting sensitive PII.
 */
export function getDeviceDetails(): DeviceDetails {
  const deviceId = getOrCreateDeviceId();
  if (typeof window === 'undefined') {
    return {
      deviceInfo: 'Web Browser',
      deviceName: 'Web Client',
      deviceType: 'web',
      platform: 'web',
      os: 'Unknown OS',
      browser: 'Browser',
      appVersion: 'Web',
      deviceId,
    };
  }

  const isNative = isNativeAndroid();
  const ua = navigator.userAgent || '';
  let platform: DeviceType = 'unknown';
  let deviceName = 'Device';
  let os = 'Unknown OS';
  const appVersion = isNative ? '1.0.6' : 'Web 1.0.0';

  if (/android/i.test(ua) || isNative) {
    platform = 'android';
    const osVerMatch = ua.match(/Android\s+([0-9.]+)/i);
    os = osVerMatch ? `Android ${osVerMatch[1]}` : 'Android';

    const modelMatch =
      ua.match(/;\s*([A-Za-z0-9\s_-]+?)\s*Build/i) ||
      ua.match(/Android[^;]+;\s*([^;)]+)/i);
    if (
      modelMatch &&
      modelMatch[1] &&
      !modelMatch[1].includes('Android') &&
      !modelMatch[1].includes('wv')
    ) {
      const cleanModel = modelMatch[1].trim();
      deviceName = cleanModel.length > 2 ? cleanModel : 'Android Device';
    } else {
      deviceName = isNative ? 'Android Smartphone' : 'Android Device';
    }
  } else if (/ipad|iphone|ipod/i.test(ua)) {
    platform = 'ios';
    const isPad = /ipad/i.test(ua);
    deviceName = isPad ? 'iPad' : 'iPhone';
    const iosVerMatch = ua.match(/OS\s+([0-9_]+)/i);
    os = iosVerMatch ? `iOS ${iosVerMatch[1].replace(/_/g, '.')}` : 'iOS';
  } else if (/windows nt/i.test(ua)) {
    platform = 'windows';
    deviceName = 'Windows PC';
    if (/Windows NT 10.0/i.test(ua)) os = 'Windows 10/11';
    else if (/Windows NT 6.3/i.test(ua)) os = 'Windows 8.1';
    else if (/Windows NT 6.1/i.test(ua)) os = 'Windows 7';
    else os = 'Windows';
  } else if (/macintosh|mac os x/i.test(ua)) {
    platform = 'macos';
    deviceName = 'MacBook / Mac';
    const macVerMatch = ua.match(/Mac OS X\s+([0-9_]+)/i);
    os = macVerMatch ? `macOS ${macVerMatch[1].replace(/_/g, '.')}` : 'macOS';
  } else if (/linux/i.test(ua)) {
    platform = 'linux';
    deviceName = 'Linux Desktop';
    os = 'Linux';
  } else if (/cros/i.test(ua)) {
    platform = 'web';
    deviceName = 'Chromebook';
    os = 'ChromeOS';
  } else {
    platform = 'web';
    deviceName = 'Web Browser';
    os = 'Web';
  }

  let browser = 'Browser';
  if (isNative) {
    browser = 'Nexora Android App';
  } else if (/edg\/([0-9.]+)/i.test(ua)) {
    const ver = ua.match(/edg\/([0-9.]+)/i)?.[1]?.split('.')[0];
    browser = ver ? `Edge ${ver}` : 'Edge';
  } else if (/opr\/([0-9.]+)/i.test(ua) || /opera/i.test(ua)) {
    const ver = ua.match(/opr\/([0-9.]+)/i)?.[1]?.split('.')[0];
    browser = ver ? `Opera ${ver}` : 'Opera';
  } else if (/samsungbrowser\/([0-9.]+)/i.test(ua)) {
    const ver = ua.match(/samsungbrowser\/([0-9.]+)/i)?.[1]?.split('.')[0];
    browser = ver ? `Samsung Internet ${ver}` : 'Samsung Internet';
  } else if (/chrome\/([0-9.]+)/i.test(ua)) {
    const ver = ua.match(/chrome\/([0-9.]+)/i)?.[1]?.split('.')[0];
    browser = ver ? `Chrome ${ver}` : 'Chrome';
  } else if (/firefox\/([0-9.]+)/i.test(ua)) {
    const ver = ua.match(/firefox\/([0-9.]+)/i)?.[1]?.split('.')[0];
    browser = ver ? `Firefox ${ver}` : 'Firefox';
  } else if (/safari/i.test(ua) && !/chrome/i.test(ua)) {
    const ver = ua.match(/version\/([0-9.]+)/i)?.[1]?.split('.')[0];
    browser = ver ? `Safari ${ver}` : 'Safari';
  }

  const deviceInfo = `${deviceName} (${os} • ${browser})`;

  return {
    deviceInfo,
    deviceName,
    deviceType: platform,
    platform,
    os,
    browser,
    appVersion,
    deviceId,
  };
}

export class DeviceLimitReachedError extends Error {
  code = 'DEVICE_LIMIT_FULL';
  activeSessionsCount: number;
  constructor(activeCount: number = 2) {
    super(
      'Login limit reached. This account is currently active on 2 devices/browsers. Remove an existing session from Account → Login Sessions to continue.'
    );
    this.name = 'DeviceLimitReachedError';
    this.activeSessionsCount = activeCount;
  }
}

function withSessionTimeout<T>(
  promise: Promise<T>,
  ms: number,
  timeoutMessage: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(timeoutMessage)), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

/**
 * Pure check for whether a new session must be blocked by the active device limit.
 */
export function isDeviceLimitExceeded(
  otherActiveCount: number,
  isSuperAdmin: boolean,
  maxSessions: number = MAX_ACTIVE_SESSIONS
): boolean {
  if (isSuperAdmin) return false;
  return otherActiveCount >= maxSessions;
}

/**
 * Checks whether the given user is an active Super Admin exempt from the device login limit.
 * Derives identity strictly from the signed-in Firebase Auth user or protected /admins/{uid} doc,
 * failing closed (false) so regular admins, uploaders, and students always keep the 2-device limit.
 */
export async function hasUnlimitedDeviceSessions(userId: string): Promise<boolean> {
  if (!userId) return false;
  const signedInUser = auth.currentUser;
  if (signedInUser && signedInUser.uid === userId && isSuperAdminEmail(signedInUser.email)) {
    return true;
  }

  try {
    const adminSnap = await withSessionTimeout(
      getDoc(doc(db, 'admins', userId)),
      2500,
      'ADMIN_SESSION_CHECK_TIMEOUT'
    );
    if (adminSnap.exists()) {
      const data = adminSnap.data();
      return data?.active === true && data?.role === 'super_admin';
    }
  } catch {
    // Fail closed so non-super-admins keep the 2-device limit when role verification is unavailable
  }
  return false;
}

/**
 * Registers or validates a session for a user in Firestore.
 * Enforces maximum 2 active sessions hard limit for everyone except verified Super Admins
 * without stalling auth on slow connections.
 * Skips redundant heartbeat writes when already active and recently updated to conserve Firestore quota.
 */
export async function registerOrValidateSession(
  userId: string,
  sessionId?: string
): Promise<{ sessionId: string; activeCount: number }> {
  if (!userId) {
    throw new Error('UserId is required for session registration');
  }

  const targetSessionId = sessionId || getOrCreateSessionId();
  const device = getDeviceDetails();
  const sessionPath = `users/${userId}/sessions/${targetSessionId}`;
  const sessionDocRef = doc(db, 'users', userId, 'sessions', targetSessionId);
  const sessionsColRef = collection(db, 'users', userId, 'sessions');
  const activeQuery = query(
    sessionsColRef,
    where('isActive', '==', true),
    limit(MAX_ACTIVE_SESSIONS + 1)
  );
  const signedInUser = auth.currentUser;
  const isBootstrappedSuperAdmin = Boolean(
    signedInUser && signedInUser.uid === userId && isSuperAdminEmail(signedInUser.email)
  );

  try {
    let currentSessionSnap;
    let otherActiveSessions: UserSession[] = [];

    if (isBootstrappedSuperAdmin) {
      currentSessionSnap = await withSessionTimeout(
        getDoc(sessionDocRef),
        4500,
        'SESSION_CHECK_TIMEOUT'
      );
    } else {
      const [sessionSnap, activeSnaps] = await withSessionTimeout(
        Promise.all([getDoc(sessionDocRef), getDocs(activeQuery)]),
        4500,
        'SESSION_CHECK_TIMEOUT'
      );
      currentSessionSnap = sessionSnap;

      const activeDocs = activeSnaps.docs.map((d) => ({
        id: d.id,
        ...d.data(),
      })) as UserSession[];

      otherActiveSessions = activeDocs.filter((s) => s.id !== targetSessionId);
    }

    // If current session is already active, only refresh heartbeat if stale (>= 15 min) or device info changed
    if (currentSessionSnap.exists() && currentSessionSnap.data().isActive === true) {
      const existingData = currentSessionSnap.data();
      const lastActiveMs = new Date(existingData.lastActiveAt || existingData.createdAt || 0).getTime();
      const nowMs = Date.now();
      const heartbeatStale = !Number.isFinite(lastActiveMs) || nowMs - lastActiveMs >= HEARTBEAT_MIN_INTERVAL_MS;
      const metadataChanged =
        existingData.deviceInfo !== device.deviceInfo || existingData.appVersion !== device.appVersion;

      if (heartbeatStale || metadataChanged) {
        await withSessionTimeout(
          updateDoc(sessionDocRef, {
            lastActiveAt: new Date(nowMs).toISOString(),
            deviceInfo: device.deviceInfo,
            deviceName: device.deviceName,
            deviceType: device.deviceType,
            platform: device.platform,
            os: device.os,
            browser: device.browser,
            appVersion: device.appVersion,
            status: 'active',
          }),
          2500,
          'SESSION_HEARTBEAT_TIMEOUT'
        )
          .then(() => {
            lastHeartbeatWriteMsBySession.set(targetSessionId, nowMs);
          })
          .catch(() => {});
      } else {
        lastHeartbeatWriteMsBySession.set(targetSessionId, lastActiveMs);
      }

      return { sessionId: targetSessionId, activeCount: otherActiveSessions.length + 1 };
    }

    if (!isBootstrappedSuperAdmin && otherActiveSessions.length >= MAX_ACTIVE_SESSIONS) {
      const isUnlimited = await hasUnlimitedDeviceSessions(userId);
      if (isDeviceLimitExceeded(otherActiveSessions.length, isUnlimited, MAX_ACTIVE_SESSIONS)) {
        throw new DeviceLimitReachedError(otherActiveSessions.length);
      }
    }

    const nowMs = Date.now();
    await withSessionTimeout(
      runTransaction(db, async (transaction) => {
        const latestSnap = await transaction.get(sessionDocRef);
        const nowIso = new Date(nowMs).toISOString();
        const newSessionData = {
          id: targetSessionId,
          userId,
          deviceId: device.deviceId,
          deviceName: device.deviceName,
          deviceType: device.deviceType,
          platform: device.platform,
          os: device.os,
          browser: device.browser,
          appVersion: device.appVersion,
          deviceInfo: device.deviceInfo,
          isActive: true,
          status: 'active',
          createdAt: latestSnap.exists() ? latestSnap.data().createdAt || nowIso : nowIso,
          lastActiveAt: nowIso,
          revokedAt: null,
          revokedReason: null,
          revokedBy: null,
        };
        transaction.set(sessionDocRef, newSessionData, { merge: true });
      }),
      3500,
      'SESSION_WRITE_TIMEOUT'
    );
    lastHeartbeatWriteMsBySession.set(targetSessionId, nowMs);

    return { sessionId: targetSessionId, activeCount: otherActiveSessions.length + 1 };
  } catch (err: any) {
    if (err?.code === 'DEVICE_LIMIT_FULL' || err instanceof DeviceLimitReachedError) {
      throw err;
    }
    if (isQuotaExceededError(err)) {
      console.warn('[SessionService] Firestore quota exceeded during session check; skipping fallback write.');
      return { sessionId: targetSessionId, activeCount: 1 };
    }
    if (isPermissionDeniedError(err)) {
      console.warn('[SessionService] Permission denied checking session at', sessionPath);
      return { sessionId: targetSessionId, activeCount: 1 };
    }
    console.warn('[SessionService] Non-fatal session registration notice:', err?.message || err);
    setDoc(
      sessionDocRef,
      {
        id: targetSessionId,
        userId,
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        deviceType: device.deviceType,
        platform: device.platform,
        os: device.os,
        browser: device.browser,
        appVersion: device.appVersion,
        deviceInfo: device.deviceInfo,
        isActive: true,
        status: 'active',
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString(),
        revokedAt: null,
        revokedReason: null,
        revokedBy: null,
      },
      { merge: true }
    ).catch(() => {});
    return { sessionId: targetSessionId, activeCount: 1 };
  }
}

/**
 * Subscribes to all active sessions for a user in real-time.
 */
export function subscribeUserSessions(
  userId: string,
  currentSessionId: string,
  callback: (sessions: UserSession[]) => void
): () => void {
  if (!userId || !auth.currentUser) {
    callback([]);
    return () => {};
  }

  const sessionsPath = `users/${userId}/sessions`;
  const q = query(
    collection(db, 'users', userId, 'sessions'),
    where('isActive', '==', true),
    limit(10)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const list: UserSession[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as UserSession;
        list.push({
          ...data,
          id: docSnap.id,
          isCurrent: docSnap.id === currentSessionId,
        });
      });

      list.sort((a, b) => {
        if (a.isCurrent) return -1;
        if (b.isCurrent) return 1;
        const timeA = new Date(a.lastActiveAt || a.createdAt || 0).getTime();
        const timeB = new Date(b.lastActiveAt || b.createdAt || 0).getTime();
        return timeB - timeA;
      });

      callback(list);
    },
    (err) => {
      if (isPermissionDeniedError(err)) {
        console.warn('[SessionService] Permission denied listening to sessions at', sessionsPath);
        return;
      }
      console.warn('[SessionService] Session listener notice:', err);
    }
  );
}

/**
 * Revokes / Inactivates a specific session.
 */
export async function revokeUserSession(
  userId: string,
  sessionIdToRevoke: string,
  reason: string = 'manual_removal'
): Promise<void> {
  if (!userId || !sessionIdToRevoke || !auth.currentUser) return;

  const sessionDocRef = doc(db, 'users', userId, 'sessions', sessionIdToRevoke);
  await withSessionTimeout(
    updateDoc(sessionDocRef, {
      isActive: false,
      status: 'revoked',
      revokedAt: new Date().toISOString(),
      revokedReason: reason,
    }),
    2000,
    'SESSION_REVOKE_TIMEOUT'
  ).catch((err) => {
    console.warn('[SessionService] Non-fatal revoke notice:', err?.message || err);
  });
}

/**
 * Periodically updates the current session's heartbeat without an extra read.
 * Enforces a minimum 15-minute cooldown in memory to conserve Firestore quota.
 */
export async function updateSessionHeartbeat(
  userId: string,
  currentSessionId: string
): Promise<void> {
  if (!userId || !currentSessionId || auth.currentUser?.uid !== userId) return;

  const nowMs = Date.now();
  const lastWriteMs = lastHeartbeatWriteMsBySession.get(currentSessionId) || 0;
  if (nowMs - lastWriteMs < HEARTBEAT_MIN_INTERVAL_MS) {
    return;
  }

  try {
    const sessionDocRef = doc(db, 'users', userId, 'sessions', currentSessionId);
    await updateDoc(sessionDocRef, {
      lastActiveAt: new Date(nowMs).toISOString(),
    });
    lastHeartbeatWriteMsBySession.set(currentSessionId, nowMs);
  } catch (e) {
    console.debug('[SessionService] Heartbeat notice:', e);
  }
}

/**
 * Subscribes to the status of the CURRENT session.
 * If another device/admin invalidates or revokes this session (`isActive === false`),
 * the onRevoked callback is triggered immediately.
 */
export function subscribeCurrentSessionWatcher(
  userId: string,
  currentSessionId: string,
  onRevoked: (reason?: string) => void
): () => void {
  if (!userId || !currentSessionId || !auth.currentUser) return () => {};

  const sessionDocRef = doc(db, 'users', userId, 'sessions', currentSessionId);

  return onSnapshot(
    sessionDocRef,
    (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        if (data.isActive === false) {
          console.warn('[SessionService] Current session has been revoked from another device.');
          onRevoked(data.revokedReason || 'revoked');
        }
      }
    },
    (err) => {
      console.warn('[SessionService] Current session watcher notice:', err);
    }
  );
}

// =========================================================================
// ADMIN FUNCTIONS FOR STUDENT DEVICE & LOGIN SESSION MANAGEMENT
// =========================================================================

function mapAndSortStudentSessions(
  studentUid: string,
  rawDocs: Array<{ id: string; data: Record<string, any> }>
): UserSession[] {
  const now = Date.now();
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  const list: UserSession[] = rawDocs.map(({ id, data }) => {
    let status: SessionStatus = 'active';
    if (data.isActive === false) {
      status = 'revoked';
    } else {
      const lastActive = new Date(data.lastActiveAt || data.createdAt || 0).getTime();
      if (now - lastActive > THIRTY_DAYS_MS) {
        status = 'expired';
      }
    }
    return {
      ...(data as UserSession),
      id,
      userId: studentUid,
      deviceId: data.deviceId || `DEV-${id.slice(-8).toUpperCase()}`,
      deviceName: data.deviceName || data.deviceInfo || 'Unknown Device',
      deviceType: data.deviceType || data.platform || 'unknown',
      platform: data.platform || data.deviceType || 'unknown',
      os: data.os || data.platform || 'Unknown OS',
      browser: data.browser || 'Unknown Browser',
      appVersion: data.appVersion || 'Web',
      deviceInfo: data.deviceInfo || `${data.platform || 'Web'} • ${data.browser || 'Browser'}`,
      status,
      isActive: Boolean(data.isActive),
    };
  });

  list.sort((a, b) => {
    if (a.isActive && !b.isActive) return -1;
    if (!a.isActive && b.isActive) return 1;
    const timeA = new Date(a.lastActiveAt || a.createdAt || 0).getTime();
    const timeB = new Date(b.lastActiveAt || b.createdAt || 0).getTime();
    return timeB - timeA;
  });

  return list;
}

async function recordAdminSessionAuditLogClient(params: {
  action: 'revoke_student_session' | 'revoke_all_student_sessions';
  targetUserId: string;
  sessionId?: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  try {
    await addDoc(collection(db, 'adminActivity'), {
      performedBy: user.email || 'admin',
      performedByUid: user.uid,
      targetUserId: params.targetUserId,
      sessionId: params.sessionId || null,
      action: params.action,
      role: 'super_admin',
      details: params.details || {},
      timestamp: serverTimestamp(),
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    if (!isQuotaExceededError(err)) {
      console.warn('[SessionAuditLog] Non-fatal audit log notice:', err);
    }
  }
}

/**
 * Fetches sessions for a specific student directly via authenticated client Firestore SDK
 * (enforced by firestore.rules isAdmin()) with bounded reads and structured error handling.
 */
export async function getStudentSessionsAdmin(studentUid: string): Promise<UserSession[]> {
  if (!studentUid || !auth.currentUser) return [];

  const path = `users/${studentUid}/sessions`;
  try {
    const q = query(collection(db, 'users', studentUid, 'sessions'), limit(25));
    const snap = await getDocs(q);
    return mapAndSortStudentSessions(
      studentUid,
      snap.docs.map((d) => ({ id: d.id, data: d.data() }))
    );
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw formatSessionAdminActionError(err, 'Failed to load student login sessions.');
  }
}

/**
 * Revokes a student's session directly via authenticated Super Admin Firestore write
 * + non-blocking adminActivity audit entry.
 */
export async function revokeStudentSessionAdmin(
  studentUid: string,
  sessionId: string,
  reason: string = 'admin_force_logout'
): Promise<boolean> {
  if (!studentUid || !sessionId) return false;
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required to revoke student sessions.');
  }

  const path = `users/${studentUid}/sessions/${sessionId}`;
  const revocationReason = String(reason || 'admin_force_logout').slice(0, 120);

  try {
    const sessionRef = doc(db, 'users', studentUid, 'sessions', sessionId);
    await updateDoc(sessionRef, {
      isActive: false,
      status: 'revoked',
      revokedAt: new Date().toISOString(),
      revokedReason: revocationReason,
      revokedBy: user.email || 'admin',
    });

    void recordAdminSessionAuditLogClient({
      action: 'revoke_student_session',
      targetUserId: studentUid,
      sessionId,
      details: { reason: revocationReason },
    });

    return true;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    throw formatSessionAdminActionError(err, 'Failed to revoke student session.');
  }
}

/**
 * Revokes ALL active sessions for a student atomically via Firestore writeBatch
 * + non-blocking adminActivity audit entry.
 */
export async function revokeAllStudentSessionsAdmin(
  studentUid: string,
  reason: string = 'admin_logout_all'
): Promise<boolean> {
  if (!studentUid) return false;
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required to revoke student sessions.');
  }

  const path = `users/${studentUid}/sessions`;
  const revocationReason = String(reason || 'admin_logout_all').slice(0, 120);

  try {
    const qActive = query(
      collection(db, 'users', studentUid, 'sessions'),
      where('isActive', '==', true),
      limit(25)
    );
    const snap = await getDocs(qActive);
    const nowIso = new Date().toISOString();
    if (!snap.empty) {
      const batch = writeBatch(db);
      snap.docs.forEach((d) => {
        batch.update(d.ref, {
          isActive: false,
          status: 'revoked',
          revokedAt: nowIso,
          revokedReason: revocationReason,
          revokedBy: user.email || 'admin',
        });
      });
      await batch.commit();
    }

    void recordAdminSessionAuditLogClient({
      action: 'revoke_all_student_sessions',
      targetUserId: studentUid,
      details: { count: snap.size, reason: revocationReason },
    });

    return true;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    throw formatSessionAdminActionError(err, 'Failed to logout student from all devices.');
  }
}

/**
 * Subscribes to real-time changes in a student's sessions for the Admin panel.
 */
export function subscribeStudentSessionsAdmin(
  studentUid: string,
  callback: (sessions: UserSession[]) => void
): () => void {
  if (!studentUid || !auth.currentUser) {
    callback([]);
    return () => {};
  }

  const path = `users/${studentUid}/sessions`;
  const q = query(collection(db, 'users', studentUid, 'sessions'), limit(25));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = mapAndSortStudentSessions(
        studentUid,
        snapshot.docs.map((d) => ({ id: d.id, data: d.data() }))
      );
      callback(list);
    },
    (err) => {
      if (isPermissionDeniedError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch {
          // Listener callback must not throw unhandled async rejections
        }
        return;
      }
      console.warn('[SessionService] Admin student sessions listener notice:', err);
    }
  );
}
