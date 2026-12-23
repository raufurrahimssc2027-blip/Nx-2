import {
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
} from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
} from 'firebase/firestore';
import { auth, db, getAppCheckTokenSafe } from './firebase';
import { buildApiUrl } from './apiConfig';
import { getAndroidVersionHeaders } from './appUpdateService';
import {
  AI_MCQ_GENERATION_JOBS_COLLECTION,
  CHAPTER_MCQ_TARGETS_COLLECTION,
  MCQ_AUTO_BACKFILL_STATE_COLLECTION,
  GEMINI_QUOTA_STATE_COLLECTION,
  AI_QUOTA_HISTORY_COLLECTION,
} from './centralMcqService';
import type {
  AiMcqGenerationJob,
  AiMcqSourceType,
  ChapterMcqTargetRecord,
  Course,
  McqAutoBackfillState,
  GeminiQuotaMonitorState,
  GeminiQuotaHistoryItem,
} from '../types';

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
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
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

// In-memory cache ONLY (never persisted to localStorage or sessionStorage)
let cachedDriveAccessToken: string | null = null;
let cachedDriveAccountEmail: string | null = null;
const driveStateListeners = new Set<() => void>();

function notifyDriveTokenListeners() {
  driveStateListeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

if (typeof window !== 'undefined') {
  onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedDriveAccessToken = null;
      cachedDriveAccountEmail = null;
      notifyDriveTokenListeners();
    }
  });
}

export function subscribeGoogleDriveConnectionState(listener: () => void): () => void {
  driveStateListeners.add(listener);
  return () => {
    driveStateListeners.delete(listener);
  };
}

export function getGoogleDriveConnectionState(): {
  connected: boolean;
  email: string | null;
} {
  return {
    connected: Boolean(cachedDriveAccessToken),
    email: cachedDriveAccountEmail,
  };
}

export function disconnectGoogleDriveToken(): void {
  cachedDriveAccessToken = null;
  cachedDriveAccountEmail = null;
  notifyDriveTokenListeners();
}

export function getActiveDriveAccessTokenInMemory(): string | null {
  return cachedDriveAccessToken;
}

/**
 * Obtains a short-lived Google Drive read-only OAuth access token via Firebase GoogleAuthProvider popup.
 * Token is kept strictly in memory and sent only via request headers to the verified backend.
 */
export async function connectGoogleDriveReadOnly(): Promise<{
  connected: boolean;
  email: string | null;
}> {
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/drive.readonly');
  provider.setCustomParameters({ prompt: 'consent select_account' });

  const current = auth.currentUser;
  const result = current
    ? await reauthenticateWithPopup(current, provider)
    : await signInWithPopup(auth, provider);

  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Google Drive অ্যাক্সেস টোকেন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় অনুমতি দিন।');
  }

  cachedDriveAccessToken = credential.accessToken;
  cachedDriveAccountEmail = result.user?.email || current?.email || null;
  notifyDriveTokenListeners();

  return {
    connected: true,
    email: cachedDriveAccountEmail,
  };
}

async function buildAuthorizedHeaders(includeDriveToken = true): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('অ্যাডমিন সেশন পাওয়া যায়নি। অনুগ্রহ করে পুনরায় লগইন করুন।');
  }

  const idToken = await user.getIdToken(true);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
    ...getAndroidVersionHeaders(),
  };

  const appCheckToken = await getAppCheckTokenSafe();
  if (appCheckToken) {
    headers['X-Firebase-AppCheck'] = appCheckToken;
  }

  if (includeDriveToken && cachedDriveAccessToken) {
    headers['X-Google-Drive-Token'] = cachedDriveAccessToken;
  }

  return headers;
}

export interface DriveSlideProbeResponse {
  ok: boolean;
  probe?: {
    ok: boolean;
    valid: boolean;
    fileId: string | null;
    sourceUrl: string;
    sourceKind: string | null;
    sourceType: AiMcqSourceType;
    fileName: string | null;
    mimeType: string | null;
    fileSize: number | null;
    accessMode: 'oauth' | 'public' | 'unknown';
    error?: string;
    errorCode?: string;
  };
  error?: string;
  errorCode?: string;
}

export async function verifyDriveSlideSource(
  sourceUrl: string
): Promise<DriveSlideProbeResponse> {
  const headers = await buildAuthorizedHeaders(true);
  const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/verify-source'), {
    method: 'POST',
    headers,
    body: JSON.stringify({ sourceUrl }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      probe: json?.probe,
      error: json?.error || `HTTP ${res.status}`,
      errorCode: json?.errorCode,
    };
  }
  return {
    ok: true,
    probe: json?.probe,
  };
}

export interface SubmitAiMcqJobInput {
  sourceUrl: string;
  globalSubjectId: string;
  globalChapterId: string;
  targetCount: number;
  board?: string;
  year?: string;
  importance?: string;
}

export async function createAiMcqGenerationJob(
  input: SubmitAiMcqJobInput
): Promise<{
  ok: boolean;
  job?: AiMcqGenerationJob;
  existingJob?: AiMcqGenerationJob | null;
  code?: string;
  error?: string;
}> {
  const headers = await buildAuthorizedHeaders(true);
  const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/jobs'), {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      code: json?.code,
      existingJob: json?.existingJob || null,
      error: json?.error || `Failed to submit job (${res.status})`,
    };
  }
  return {
    ok: true,
    job: json?.job,
  };
}

export async function fetchAiMcqGenerationJobsFromApi(): Promise<AiMcqGenerationJob[]> {
  const headers = await buildAuthorizedHeaders(false);
  const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/jobs'), {
    method: 'GET',
    headers,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Failed to load AI MCQ jobs (${res.status})`);
  }
  return Array.isArray(json?.jobs) ? (json.jobs as AiMcqGenerationJob[]) : [];
}

export async function fetchAiMcqGenerationJobById(
  jobId: string
): Promise<AiMcqGenerationJob | null> {
  const headers = await buildAuthorizedHeaders(false);
  const res = await fetch(
    buildApiUrl(`/api/admin/central-mcq-ai/jobs/${encodeURIComponent(jobId)}`),
    {
      method: 'GET',
      headers,
    }
  );
  if (res.status === 404) return null;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Failed to fetch job (${res.status})`);
  }
  return (json?.job as AiMcqGenerationJob) || null;
}

export async function retryAiMcqGenerationJobApi(jobId: string): Promise<{
  ok: boolean;
  job?: AiMcqGenerationJob;
  code?: string;
  error?: string;
}> {
  const headers = await buildAuthorizedHeaders(true);
  const res = await fetch(
    buildApiUrl(`/api/admin/central-mcq-ai/jobs/${encodeURIComponent(jobId)}/retry`),
    {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    }
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      code: json?.code,
      error: json?.error || `Failed to retry job (${res.status})`,
    };
  }
  return {
    ok: true,
    job: json?.job,
  };
}

export async function retryAllFailedAiMcqJobsApi(globalChapterId?: string): Promise<{
  ok: boolean;
  retriedCount: number;
  completedTargetCount: number;
  skippedCount: number;
  jobs: AiMcqGenerationJob[];
  errors?: Array<{ jobId: string; fileName: string; error: string }>;
  error?: string;
}> {
  const headers = await buildAuthorizedHeaders(true);
  const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/jobs/retry-failed'), {
    method: 'POST',
    headers,
    body: JSON.stringify(globalChapterId ? { globalChapterId } : {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      retriedCount: 0,
      completedTargetCount: 0,
      skippedCount: 0,
      jobs: [],
      error: json?.error || `Failed to retry failed jobs (${res.status})`,
    };
  }
  return {
    ok: true,
    retriedCount: Number(json?.retriedCount || 0),
    completedTargetCount: Number(json?.completedTargetCount || 0),
    skippedCount: Number(json?.skippedCount || 0),
    jobs: Array.isArray(json?.jobs) ? json.jobs : [],
    errors: Array.isArray(json?.errors) ? json.errors : [],
  };
}

/**
 * Live Firestore listener for admin AI MCQ generation jobs (bounded & auth-gated).
 */
export function subscribeAiMcqGenerationJobs(
  onUpdate: (jobs: AiMcqGenerationJob[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!auth.currentUser?.uid) {
    onUpdate([]);
    return () => {};
  }

  const jobsQuery = query(
    collection(db, AI_MCQ_GENERATION_JOBS_COLLECTION),
    limit(150)
  );

  return onSnapshot(
    jobsQuery,
    (snapshot) => {
      const list: AiMcqGenerationJob[] = snapshot.docs.map((d) => {
        const data = d.data() as AiMcqGenerationJob;
        return {
          ...data,
          id: data.id || d.id,
          jobId: data.jobId || d.id,
        };
      });
      list.sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      );
      onUpdate(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, AI_MCQ_GENERATION_JOBS_COLLECTION);
      } catch (wrappedErr: any) {
        if (onError) onError(wrappedErr);
      }
    }
  );
}

/**
 * Triggers automatic slide discovery & MCQ generation for a newly created/updated course.
 */
export async function syncCourseSlidesAutoMcqApi(
  courseId: string,
  course?: Course
): Promise<{
  ok: boolean;
  discoveredSlides?: number;
  jobsCreated?: number;
  updatedChapters?: ChapterMcqTargetRecord[];
  error?: string;
}> {
  if (!auth.currentUser?.uid || !courseId) return { ok: false };
  try {
    const headers = await buildAuthorizedHeaders(true);
    const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/sync-course'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ courseId, course }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      discoveredSlides: json?.discoveredSlides,
      jobsCreated: json?.jobsCreated,
      updatedChapters: json?.updatedChapters,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Course slide sync failed.' };
  }
}

/**
 * Ensures full automatic backfill across all existing courses/chapters/lectures has run & resumes safely.
 */
export async function ensureAutoBackfillApi(force = false): Promise<{
  ok: boolean;
  backfillState?: McqAutoBackfillState;
  error?: string;
}> {
  if (!auth.currentUser?.uid) return { ok: false };
  try {
    const headers = await buildAuthorizedHeaders(true);
    const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/backfill/ensure'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ force }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      backfillState: json?.backfillState,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Backfill ensure request failed.' };
  }
}

/**
 * Recalculates shared 100-MCQ chapter targets after JSON imports, single edits, or deletes.
 */
export async function recalculateChapterTargetsApi(chapterIds?: string[]): Promise<{
  ok: boolean;
  updatedChapters?: ChapterMcqTargetRecord[];
  error?: string;
}> {
  if (!auth.currentUser?.uid) return { ok: false };
  try {
    const headers = await buildAuthorizedHeaders(false);
    const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/recalculate-targets'), {
      method: 'POST',
      headers,
      body: JSON.stringify({ chapterIds }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      updatedChapters: json?.updatedChapters,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Recalculation failed.' };
  }
}

export async function fetchAutoMcqDashboardApi(): Promise<{
  backfillState: McqAutoBackfillState | null;
  chapterTargets: ChapterMcqTargetRecord[];
  jobs: AiMcqGenerationJob[];
}> {
  const headers = await buildAuthorizedHeaders(false);
  const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/dashboard'), {
    method: 'GET',
    headers,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Failed to load dashboard (${res.status})`);
  }
  return {
    backfillState: json?.backfillState || null,
    chapterTargets: Array.isArray(json?.chapterTargets) ? json.chapterTargets : [],
    jobs: Array.isArray(json?.jobs) ? json.jobs : [],
  };
}

export function subscribeChapterMcqTargets(
  onUpdate: (targets: ChapterMcqTargetRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!auth.currentUser?.uid) {
    onUpdate([]);
    return () => {};
  }

  const targetsQuery = query(
    collection(db, CHAPTER_MCQ_TARGETS_COLLECTION),
    limit(400)
  );

  return onSnapshot(
    targetsQuery,
    (snapshot) => {
      const list: ChapterMcqTargetRecord[] = snapshot.docs.map((d) => {
        const data = d.data() as ChapterMcqTargetRecord;
        return {
          ...data,
          id: data.id || d.id,
          globalChapterId: data.globalChapterId || d.id,
        };
      });
      list.sort((a, b) => {
        if (a.status === 'PROCESSING' && b.status !== 'PROCESSING') return -1;
        if (b.status === 'PROCESSING' && a.status !== 'PROCESSING') return 1;
        return (a.globalChapterName || '').localeCompare(b.globalChapterName || '');
      });
      onUpdate(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, CHAPTER_MCQ_TARGETS_COLLECTION);
      } catch (wrappedErr: any) {
        if (onError) onError(wrappedErr);
      }
    }
  );
}

export function subscribeMcqAutoBackfillState(
  onUpdate: (state: McqAutoBackfillState | null) => void,
  onError?: (err: Error) => void
): () => void {
  if (!auth.currentUser?.uid) {
    onUpdate(null);
    return () => {};
  }

  const docRef = doc(db, MCQ_AUTO_BACKFILL_STATE_COLLECTION, 'global');
  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate({ ...(snap.data() as McqAutoBackfillState), id: 'global' });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `${MCQ_AUTO_BACKFILL_STATE_COLLECTION}/global`);
      } catch (wrappedErr: any) {
        if (onError) onError(wrappedErr);
      }
    }
  );
}

export function subscribeGeminiQuotaState(
  onUpdate: (state: GeminiQuotaMonitorState | null) => void,
  onError?: (err: Error) => void
): () => void {
  if (!auth.currentUser?.uid) {
    onUpdate(null);
    return () => {};
  }

  const docRef = doc(db, GEMINI_QUOTA_STATE_COLLECTION, 'global');
  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(snap.data() as GeminiQuotaMonitorState);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `${GEMINI_QUOTA_STATE_COLLECTION}/global`);
      } catch (wrappedErr: any) {
        if (onError) onError(wrappedErr);
      }
    }
  );
}

export async function fetchGeminiQuotaStateApi(): Promise<GeminiQuotaMonitorState> {
  const headers = await buildAuthorizedHeaders(false);
  const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/quota-status'), {
    method: 'GET',
    headers,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Failed to fetch Gemini quota state (${res.status})`);
  }
  return json.quotaState;
}

export async function probeGeminiConnectionApi(): Promise<{
  ok: boolean;
  status: string;
  model: string;
  message?: string;
  analysis?: any;
}> {
  const headers = await buildAuthorizedHeaders(false);
  const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/quota-probe'), {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  const json = await res.json().catch(() => ({}));
  return {
    ok: Boolean(json.ok),
    status: json.status || 'UNKNOWN',
    model: json.model || '',
    message: json.message || json.error,
    analysis: json.analysis,
  };
}

export async function resumePausedJobsApi(): Promise<{
  ok: boolean;
  resumedCount: number;
  jobs: AiMcqGenerationJob[];
  quotaState?: GeminiQuotaMonitorState;
  error?: string;
}> {
  const headers = await buildAuthorizedHeaders(true);
  const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/quota-resume'), {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      resumedCount: 0,
      jobs: [],
      error: json?.error || 'পজ হওয়া কাজগুলো পুনরায় চালু করা যায়নি।',
    };
  }
  return {
    ok: true,
    resumedCount: Number(json.resumedCount || 0),
    jobs: Array.isArray(json.jobs) ? json.jobs : [],
    quotaState: json.quotaState,
  };
}

export async function fetchQuotaHistoryApi(limitCount = 20): Promise<GeminiQuotaHistoryItem[]> {
  const headers = await buildAuthorizedHeaders(false);
  const res = await fetch(buildApiUrl(`/api/admin/central-mcq-ai/quota-history?limit=${limitCount}`), {
    method: 'GET',
    headers,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Failed to fetch quota history (${res.status})`);
  }
  return Array.isArray(json.history) ? json.history : [];
}

export async function updateGeminiModelApi(model: string): Promise<GeminiQuotaMonitorState> {
  const headers = await buildAuthorizedHeaders(false);
  const res = await fetch(buildApiUrl('/api/admin/central-mcq-ai/quota-model'), {
    method: 'POST',
    headers,
    body: JSON.stringify({ model }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Failed to update model (${res.status})`);
  }
  return json.quotaState;
}


