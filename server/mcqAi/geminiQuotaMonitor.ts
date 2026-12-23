import type {
  GeminiErrorCategory,
  GeminiQuotaHistoryItem,
  GeminiQuotaMonitorState,
  GeminiQuotaStatus,
} from '../../src/types';
import {
  DEFAULT_AI_MODEL,
  SUPPORTED_FREE_GEMINI_MODELS,
  sanitizeAiModel,
} from '../../src/lib/aiModels';
import {
  isFirestoreQuotaExhaustedError,
  mcqFsGetDoc,
  mcqFsListCollection,
  mcqFsSetDoc,
  mcqFsUpdateDoc,
} from './mcqFirestoreBridge';

const QUOTA_STATE_DOC = 'geminiQuotaState/global';
const QUOTA_HISTORY_COLLECTION = 'aiQuotaHistory';
const JOBS_COLLECTION = 'aiMcqGenerationJobs';

export const GEMINI_FREE_RPM_LIMIT = 15;
export const GEMINI_FREE_RPD_LIMIT = 1500;

// In-memory sliding window for requests in the last 60 seconds
const requestTimestamps: number[] = [];

// In-memory monitor state initialized with safe defaults
let currentMonitorState: GeminiQuotaMonitorState = {
  connectionStatus: 'untested',
  selectedModel: DEFAULT_AI_MODEL,
  quotaStatus: 'UNKNOWN',
  requestsUsedToday: 0,
  requestsUsedTotal: 0,
  requestsRemaining: null,
  requestsRemainingNote: 'Exact remaining quota unavailable.',
  rpmLimit: GEMINI_FREE_RPM_LIMIT,
  rpdLimit: GEMINI_FREE_RPD_LIMIT,
  currentRpmUsed: 0,
  tokensUsedToday: 0,
  retryDelaySeconds: null,
  estimatedResetTimestamp: null,
  estimatedResetFormattedBd: null,
  resetTimeNote: 'Reset time not provided by Gemini.',
  lastSuccessfulRequestAt: null,
  lastQuotaErrorAt: null,
  lastErrorMessage: null,
  lastErrorCode: null,
  lastErrorCategory: null,
  pendingJobsCount: 0,
  pausedJobsCount: 0,
  activeJobsCount: 0,
  updatedAt: new Date().toISOString(),
};

let activeDayKey = getDhakaDateString();
let autoResumeTimer: NodeJS.Timeout | null = null;
let scheduledResumeTimestamp: number | null = null;
let registeredResumeHandler: (() => Promise<void>) | null = null;
let firestoreQuotaCooldownUntilMs = 0;

const FIRESTORE_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;

export function markFirestoreQuotaCooldown(): void {
  firestoreQuotaCooldownUntilMs = Date.now() + FIRESTORE_QUOTA_COOLDOWN_MS;
}

export function isFirestoreInQuotaCooldown(): boolean {
  return Date.now() < firestoreQuotaCooldownUntilMs;
}

function getDhakaDateString(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().split('T')[0];
  }
}

export function formatBangladeshTime(dateInput: Date | string | number): string {
  try {
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return String(dateInput);
    return new Intl.DateTimeFormat('bn-BD', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(d) + ' (BST)';
  } catch {
    return new Date(dateInput).toISOString();
  }
}

export function registerQuotaResumeHandler(handler: () => Promise<void>): void {
  registeredResumeHandler = handler;
}

function pruneSlidingWindow(): number {
  const now = Date.now();
  const threshold = now - 60000;
  while (requestTimestamps.length > 0 && requestTimestamps[0] < threshold) {
    requestTimestamps.shift();
  }
  return requestTimestamps.length;
}

function checkDayRollover(): void {
  const today = getDhakaDateString();
  if (today !== activeDayKey) {
    activeDayKey = today;
    currentMonitorState.requestsUsedToday = 0;
    currentMonitorState.tokensUsedToday = 0;
    if (currentMonitorState.quotaStatus === 'QUOTA_EXCEEDED') {
      currentMonitorState.quotaStatus = 'AVAILABLE';
      currentMonitorState.retryDelaySeconds = null;
      currentMonitorState.estimatedResetTimestamp = null;
      currentMonitorState.estimatedResetFormattedBd = null;
      currentMonitorState.resetTimeNote = 'Reset time not provided by Gemini.';
    }
  }
}

export interface AnalyzedGeminiError {
  isQuotaOrRateLimit: boolean;
  category: GeminiErrorCategory;
  httpStatus: number;
  retryDelaySeconds: number | null;
  estimatedResetIso: string | null;
  providerSuppliedReset: boolean;
  message: string;
  code: string;
  adminActionRequired: boolean;
  recommendedStatus: GeminiQuotaStatus;
}

/**
 * Accurately analyzes Gemini errors without guessing or fabricating data.
 */
export function analyzeGeminiError(err: any): AnalyzedGeminiError {
  const message = String(err?.message || err?.error?.message || err || 'Gemini API call failed.');
  const status = Number(err?.status || err?.statusCode || err?.response?.status || 0);
  const code = String(err?.code || err?.error?.code || (status ? `HTTP_${status}` : 'UNKNOWN_ERROR'));

  let retryDelaySeconds: number | null = null;
  let providerSuppliedReset = false;

  // 1. Check for response headers (e.g. retry-after)
  const retryHeader = err?.response?.headers?.get?.('retry-after') || err?.headers?.['retry-after'];
  if (retryHeader) {
    const sec = parseFloat(String(retryHeader).trim());
    if (!isNaN(sec) && sec > 0) {
      retryDelaySeconds = Math.ceil(sec);
      providerSuppliedReset = true;
    }
  }

  // 2. Check structured error details (Google RPC RetryInfo)
  if (!retryDelaySeconds && Array.isArray(err?.errorDetails || err?.details)) {
    for (const d of err.errorDetails || err.details) {
      if (d?.retryDelay) {
        if (typeof d.retryDelay === 'string') {
          const match = d.retryDelay.match(/(\d+(?:\.\d+)?)\s*s/);
          if (match) {
            retryDelaySeconds = Math.ceil(parseFloat(match[1]));
            providerSuppliedReset = true;
          }
        } else if (typeof d.retryDelay.seconds === 'number') {
          retryDelaySeconds = Math.ceil(d.retryDelay.seconds);
          providerSuppliedReset = true;
        }
      }
    }
  }

  // 3. Check regex patterns inside message (e.g. "retry after 32s" or "Please retry after 45.2s")
  if (!retryDelaySeconds) {
    const delayMatch = message.match(/(?:retry(?:-after|\s+after|\s+in)?[:\s]+)(\d+(?:\.\d+)?)\s*(s|sec|seconds|m|min|minutes|h|hours)?/i);
    if (delayMatch) {
      const val = parseFloat(delayMatch[1]);
      const unit = (delayMatch[2] || 's').toLowerCase();
      if (!isNaN(val) && val > 0) {
        if (unit.startsWith('h')) retryDelaySeconds = Math.ceil(val * 3600);
        else if (unit.startsWith('m')) retryDelaySeconds = Math.ceil(val * 60);
        else retryDelaySeconds = Math.ceil(val);
        providerSuppliedReset = true;
      }
    }
  }

  const lowerMsg = message.toLowerCase();

  // Categorize based on official Gemini status codes and patterns
  if (
    lowerMsg.includes('api_key_invalid') ||
    lowerMsg.includes('api key not valid') ||
    (status === 400 && lowerMsg.includes('api key'))
  ) {
    return {
      isQuotaOrRateLimit: false,
      category: 'INVALID_API_KEY',
      httpStatus: status || 400,
      retryDelaySeconds: null,
      estimatedResetIso: null,
      providerSuppliedReset: false,
      message,
      code: 'API_KEY_INVALID',
      adminActionRequired: true,
      recommendedStatus: 'CONNECTION_ERROR',
    };
  }

  if (
    status === 403 ||
    lowerMsg.includes('permission_denied') ||
    lowerMsg.includes('billing') ||
    lowerMsg.includes('not enabled')
  ) {
    return {
      isQuotaOrRateLimit: false,
      category: 'PERMISSION_DENIED_OR_BILLING',
      httpStatus: status || 403,
      retryDelaySeconds: null,
      estimatedResetIso: null,
      providerSuppliedReset: false,
      message,
      code: 'PERMISSION_DENIED_OR_BILLING',
      adminActionRequired: true,
      recommendedStatus: 'CONNECTION_ERROR',
    };
  }

  if (
    status === 503 ||
    status === 500 ||
    lowerMsg.includes('overloaded') ||
    lowerMsg.includes('unavailable') ||
    lowerMsg.includes('high load')
  ) {
    return {
      isQuotaOrRateLimit: false,
      category: 'SERVICE_OVERLOAD',
      httpStatus: status || 503,
      retryDelaySeconds: retryDelaySeconds || 15,
      estimatedResetIso: retryDelaySeconds ? new Date(Date.now() + retryDelaySeconds * 1000).toISOString() : null,
      providerSuppliedReset,
      message,
      code: 'SERVICE_OVERLOAD',
      adminActionRequired: false,
      recommendedStatus: 'WAITING_FOR_RESET',
    };
  }

  if (status === 429 || lowerMsg.includes('resource_exhausted') || lowerMsg.includes('quota exceeded')) {
    const isDaily =
      lowerMsg.includes('per day') ||
      lowerMsg.includes('daily') ||
      lowerMsg.includes('free_tier_requests_per_day') ||
      (retryDelaySeconds !== null && retryDelaySeconds > 180);

    const isTpm = lowerMsg.includes('tokens per minute') || lowerMsg.includes('tpm');

    const category: GeminiErrorCategory = isDaily
      ? 'QUOTA_EXHAUSTED_DAILY'
      : isTpm
      ? 'RATE_LIMIT_TPM'
      : 'RATE_LIMIT_RPM';

    const finalDelay = retryDelaySeconds || (isDaily ? 3600 : 45);
    const estimatedResetIso = new Date(Date.now() + finalDelay * 1000).toISOString();

    return {
      isQuotaOrRateLimit: true,
      category,
      httpStatus: 429,
      retryDelaySeconds: finalDelay,
      estimatedResetIso,
      providerSuppliedReset,
      message,
      code: 'RESOURCE_EXHAUSTED',
      adminActionRequired: false,
      recommendedStatus: isDaily ? 'QUOTA_EXCEEDED' : 'WAITING_FOR_RESET',
    };
  }

  return {
    isQuotaOrRateLimit: false,
    category: 'UNKNOWN',
    httpStatus: status || 500,
    retryDelaySeconds: null,
    estimatedResetIso: null,
    providerSuppliedReset: false,
    message,
    code,
    adminActionRequired: false,
    recommendedStatus: 'UNKNOWN',
  };
}

/**
 * Call on each successful Gemini API call
 */
export async function recordGeminiApiSuccess(tokensEstimated = 450, idToken?: string): Promise<void> {
  checkDayRollover();
  requestTimestamps.push(Date.now());
  const currentRpm = pruneSlidingWindow();

  currentMonitorState.connectionStatus = 'connected';
  currentMonitorState.requestsUsedToday++;
  currentMonitorState.requestsUsedTotal++;
  currentMonitorState.tokensUsedToday += tokensEstimated;
  currentMonitorState.currentRpmUsed = currentRpm;
  currentMonitorState.lastSuccessfulRequestAt = new Date().toISOString();
  currentMonitorState.updatedAt = new Date().toISOString();

  if (currentRpm >= GEMINI_FREE_RPM_LIMIT - 2 || currentMonitorState.requestsUsedToday >= GEMINI_FREE_RPD_LIMIT - 100) {
    currentMonitorState.quotaStatus = 'NEAR_LIMIT';
  } else {
    currentMonitorState.quotaStatus = 'AVAILABLE';
  }

  // Clear previous transient errors on successful response
  if (currentMonitorState.quotaStatus === 'AVAILABLE') {
    currentMonitorState.retryDelaySeconds = null;
    currentMonitorState.estimatedResetTimestamp = null;
    currentMonitorState.estimatedResetFormattedBd = null;
    currentMonitorState.resetTimeNote = 'Reset time not provided by Gemini.';
  }

  await persistQuotaState(idToken).catch(() => {});
}

/**
 * Call when a Gemini error occurs during MCQ generation
 */
export async function recordGeminiApiError(
  err: any,
  meta?: { jobId?: string; chapterId?: string; model?: string },
  idToken?: string
): Promise<AnalyzedGeminiError> {
  checkDayRollover();
  const analysis = analyzeGeminiError(err);
  const nowIso = new Date().toISOString();

  currentMonitorState.selectedModel = meta?.model || currentMonitorState.selectedModel;
  currentMonitorState.connectionStatus = analysis.adminActionRequired ? 'error' : currentMonitorState.connectionStatus;
  currentMonitorState.quotaStatus = analysis.recommendedStatus;
  currentMonitorState.lastQuotaErrorAt = nowIso;
  currentMonitorState.lastErrorMessage = analysis.message;
  currentMonitorState.lastErrorCode = analysis.code;
  currentMonitorState.lastErrorCategory = analysis.category;
  currentMonitorState.retryDelaySeconds = analysis.retryDelaySeconds;
  currentMonitorState.updatedAt = nowIso;

  if (analysis.estimatedResetIso && analysis.retryDelaySeconds) {
    currentMonitorState.estimatedResetTimestamp = analysis.estimatedResetIso;
    currentMonitorState.estimatedResetFormattedBd = formatBangladeshTime(analysis.estimatedResetIso);
    currentMonitorState.resetTimeNote = analysis.providerSuppliedReset
      ? `Provider reported retry delay: ${analysis.retryDelaySeconds}s`
      : 'Estimated cooldown based on quota type.';
  } else {
    currentMonitorState.estimatedResetTimestamp = null;
    currentMonitorState.estimatedResetFormattedBd = null;
    currentMonitorState.resetTimeNote = 'Reset time not provided by Gemini.';
  }

  // Store in audit history collection (skip during Firestore quota cooldown)
  if (!isFirestoreInQuotaCooldown()) {
    try {
      const historyId = `qh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const historyItem: GeminiQuotaHistoryItem = {
        id: historyId,
        timestamp: nowIso,
        geminiModel: currentMonitorState.selectedModel,
        errorCategory: analysis.category,
        httpStatus: analysis.httpStatus,
        retryDelaySeconds: analysis.retryDelaySeconds,
        providerResetTimestamp: analysis.providerSuppliedReset ? analysis.estimatedResetIso : null,
        jobId: meta?.jobId,
        chapterId: meta?.chapterId,
        resumeTimestamp: analysis.estimatedResetIso,
        finalJobStatus: analysis.isQuotaOrRateLimit ? 'paused_quota' : analysis.adminActionRequired ? 'needs_admin_action' : 'failed',
        message: analysis.message,
        createdAt: nowIso,
      };
      await mcqFsSetDoc(`${QUOTA_HISTORY_COLLECTION}/${historyId}`, historyItem, idToken);
    } catch (histErr) {
      if (isFirestoreQuotaExhaustedError(histErr)) {
        markFirestoreQuotaCooldown();
      } else {
        console.warn('[GeminiQuotaMonitor] History write notice:', histErr);
      }
    }
  }

  await persistQuotaState(idToken).catch(() => {});

  // Schedule auto-resume if it's a rate/quota limit with retry delay
  if (analysis.isQuotaOrRateLimit && analysis.retryDelaySeconds) {
    scheduleAutomaticResume(analysis.retryDelaySeconds);
  }

  return analysis;
}

/**
 * Schedules auto-resume of paused jobs with exponential jitter
 */
export function scheduleAutomaticResume(delaySeconds: number): void {
  const safeDelayMs = Math.max(5000, delaySeconds * 1000 + Math.floor(Math.random() * 2500));
  scheduledResumeTimestamp = Date.now() + safeDelayMs;

  if (autoResumeTimer) {
    clearTimeout(autoResumeTimer);
  }

  autoResumeTimer = setTimeout(async () => {
    autoResumeTimer = null;
    scheduledResumeTimestamp = null;
    if (isFirestoreInQuotaCooldown()) {
      console.info('[GeminiQuotaMonitor] Skipping automatic job resume while Firestore quota cooldown is active.');
      return;
    }
    console.log('[GeminiQuotaMonitor] Quota cooldown elapsed. Triggering automatic job resume...');
    if (registeredResumeHandler) {
      try {
        await registeredResumeHandler();
      } catch (resumeErr) {
        if (isFirestoreQuotaExhaustedError(resumeErr)) {
          markFirestoreQuotaCooldown();
          console.info('[GeminiQuotaMonitor] Automatic job resume deferred: Firestore quota exhausted (will retry after cooldown).');
          scheduleAutomaticResume(Math.ceil(FIRESTORE_QUOTA_COOLDOWN_MS / 1000));
        } else {
          console.warn('[GeminiQuotaMonitor] Error in resume handler:', resumeErr);
        }
      }
    }
  }, safeDelayMs);
}

/**
 * Returns the current comprehensive monitor state including pending and paused job counts
 */
export async function getGeminiQuotaMonitorState(idToken?: string): Promise<GeminiQuotaMonitorState> {
  checkDayRollover();
  currentMonitorState.currentRpmUsed = pruneSlidingWindow();

  if (!isFirestoreInQuotaCooldown()) {
    try {
      const [persistedRes, jobDocs] = await Promise.all([
        mcqFsGetDoc(QUOTA_STATE_DOC, idToken).catch((err) => {
          if (isFirestoreQuotaExhaustedError(err)) markFirestoreQuotaCooldown();
          return { exists: false, data: {} };
        }),
        mcqFsListCollection(JOBS_COLLECTION, idToken).catch((err) => {
          if (isFirestoreQuotaExhaustedError(err)) markFirestoreQuotaCooldown();
          return [];
        }),
      ]);

      let pendingCount = 0;
      let pausedCount = 0;
      let activeCount = 0;

      for (const j of jobDocs) {
        const st = j.data?.status;
        if (st === 'pending') pendingCount++;
        else if (st === 'paused_quota') pausedCount++;
        else if (st === 'processing') activeCount++;
      }

      currentMonitorState.pendingJobsCount = pendingCount;
      currentMonitorState.pausedJobsCount = pausedCount;
      currentMonitorState.activeJobsCount = activeCount;

      if (persistedRes.exists) {
        const p = persistedRes.data as Partial<GeminiQuotaMonitorState>;
        if (typeof p.requestsUsedToday === 'number') {
          currentMonitorState.requestsUsedToday = Math.max(currentMonitorState.requestsUsedToday, p.requestsUsedToday);
        }
        if (typeof p.requestsUsedTotal === 'number') {
          currentMonitorState.requestsUsedTotal = Math.max(currentMonitorState.requestsUsedTotal, p.requestsUsedTotal);
        }
        if (p.lastSuccessfulRequestAt && (!currentMonitorState.lastSuccessfulRequestAt || p.lastSuccessfulRequestAt > currentMonitorState.lastSuccessfulRequestAt)) {
          currentMonitorState.lastSuccessfulRequestAt = p.lastSuccessfulRequestAt;
        }
      }
    } catch (err) {
      if (isFirestoreQuotaExhaustedError(err)) markFirestoreQuotaCooldown();
    }
  }

  return { ...currentMonitorState };
}

/**
 * Persists current state to Firestore
 */
async function persistQuotaState(idToken?: string): Promise<void> {
  if (isFirestoreInQuotaCooldown()) return;
  try {
    await mcqFsSetDoc(QUOTA_STATE_DOC, currentMonitorState, idToken);
  } catch (err) {
    if (isFirestoreQuotaExhaustedError(err)) markFirestoreQuotaCooldown();
  }
}

/**
 * Fetches recent quota history items for Admin Panel
 */
export async function getRecentQuotaHistory(limitCount = 20, idToken?: string): Promise<GeminiQuotaHistoryItem[]> {
  if (isFirestoreInQuotaCooldown()) {
    return [];
  }
  try {
    const docs = await mcqFsListCollection(QUOTA_HISTORY_COLLECTION, idToken);
    const list = docs.map((d) => ({
      ...(d.data as GeminiQuotaHistoryItem),
      id: d.id,
    }));
    list.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
    return list.slice(0, limitCount);
  } catch (err) {
    if (isFirestoreQuotaExhaustedError(err)) {
      markFirestoreQuotaCooldown();
    }
    return [];
  }
}

/**
 * Actively probes the Gemini API with a minimal ping to verify connectivity and quota status
 */
export async function probeGeminiConnection(idToken?: string): Promise<{
  ok: boolean;
  status: GeminiQuotaStatus;
  model: string;
  message?: string;
  analysis?: any;
}> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.length < 10) {
    const err = new Error('GEMINI_API_KEY is missing or invalid on the server.');
    const analysis = await recordGeminiApiError(err, undefined, idToken);
    currentMonitorState.connectionStatus = 'error';
    return {
      ok: false,
      status: currentMonitorState.quotaStatus,
      model: currentMonitorState.selectedModel,
      message: 'GEMINI_API_KEY সার্ভার এনভায়রনমেন্টে কনফিগার করা নেই বা অকার্যকর।',
      analysis,
    };
  }

  try {
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey });
    await ai.models.generateContent({
      model: currentMonitorState.selectedModel,
      contents: [{ text: 'Ping' }],
      config: {
        maxOutputTokens: 2,
        temperature: 0.1,
      },
    });

    await recordGeminiApiSuccess(50, idToken);
    currentMonitorState.connectionStatus = 'connected';
    await persistQuotaState(idToken).catch(() => {});

    return {
      ok: true,
      status: currentMonitorState.quotaStatus,
      model: currentMonitorState.selectedModel,
      message: 'Gemini API সংযোগ সফল এবং সক্রিয় রয়েছে।',
    };
  } catch (err: any) {
    const analysis = await recordGeminiApiError(err, undefined, idToken);
    currentMonitorState.connectionStatus = 'error';
    await persistQuotaState(idToken).catch(() => {});
    return {
      ok: false,
      status: currentMonitorState.quotaStatus,
      model: currentMonitorState.selectedModel,
      message: err?.message || 'Gemini API সংযোগ ব্যর্থ হয়েছে।',
      analysis,
    };
  }
}

/**
 * Updates selected Gemini model in monitor state
 */
export async function setSelectedModel(modelId: string, idToken?: string): Promise<GeminiQuotaMonitorState> {
  const sanitized = sanitizeAiModel(modelId);
  currentMonitorState.selectedModel = sanitized;
  currentMonitorState.updatedAt = new Date().toISOString();
  await persistQuotaState(idToken).catch(() => {});
  return { ...currentMonitorState };
}

