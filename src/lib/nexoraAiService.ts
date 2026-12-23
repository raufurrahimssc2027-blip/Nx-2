import { doc, getDoc, getDocFromServer, onSnapshot, setDoc } from 'firebase/firestore';
import { getAndroidVersionHeaders } from './appUpdateService';
import { buildApiUrl } from './apiConfig';
import {
  auth,
  confirmFirestoreWrite,
  db,
  formatFirestoreErrorMessage,
  getAppCheckTokenSafe,
} from './firebase';
import {
  DEFAULT_AI_DAILY_LIMIT,
  DEFAULT_AI_MODEL,
  isSupportedFreeGeminiModel,
  sanitizeAiModel,
  sanitizeDailyLimit,
  type SupportedGeminiModelId,
} from './aiModels';

export interface AiChatMessage {
  role: 'user' | 'model';
  content: string;
  timestamp?: string;
}

export interface SendAiChatParams {
  studentUid?: string;
  studentEmail?: string;
  guestId?: string;
  userRole?: string;
  messages: AiChatMessage[];
  image?: {
    base64: string;
    mimeType: string;
  };
}

export interface SendAiChatResult {
  success: boolean;
  reply?: string;
  model?: string;
  disabled?: boolean;
  limitReached?: boolean;
  quotaExhausted?: boolean;
  rateLimited?: boolean;
  authRequired?: boolean;
  configMissing?: boolean;
  error?: string;
  usage?: {
    count: number;
    dailyLimit: number;
    remaining: number;
    date: string;
  };
}

export interface AiSettings {
  enabled: boolean;
  model: SupportedGeminiModelId;
  dailyLimit: number;
  updatedAt?: string;
  updatedBy?: string;
}

export function getBangladeshDateKey(now = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = formatter.formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (year && month && day) {
      return `${year}-${month}-${day}`;
    }
  } catch (err) {
    console.warn('[Nexora AI] Asia/Dhaka date formatting notice:', err);
  }
  return now.toISOString().split('T')[0];
}

async function getAuthHeaders(includeAndroidHeaders = true): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (includeAndroidHeaders) {
    Object.assign(headers, getAndroidVersionHeaders());
  }

  try {
    const user = auth.currentUser;
    if (user) {
      const token = await user.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }
  } catch (err) {
    console.warn('[Nexora AI] ID token lookup notice:', err);
  }

  try {
    const appCheckToken = await getAppCheckTokenSafe();
    if (appCheckToken) {
      headers['X-Firebase-AppCheck'] = appCheckToken;
    }
  } catch {
    // Optional App Check
  }

  return headers;
}

function parseAiSettingsData(data?: Record<string, any>): AiSettings {
  return {
    enabled: typeof data?.enabled === 'boolean' ? data.enabled : true,
    model: sanitizeAiModel(data?.model),
    dailyLimit: sanitizeDailyLimit(data?.dailyLimit ?? DEFAULT_AI_DAILY_LIMIT),
    updatedAt: typeof data?.updatedAt === 'string' ? data.updatedAt : '',
    updatedBy: typeof data?.updatedBy === 'string' ? data.updatedBy : '',
  };
}

/**
 * Send chat prompt to Nexora AI Assistant via server-side API (works on Web and Android APK).
 */
export async function sendNexoraAiChat(params: SendAiChatParams): Promise<SendAiChatResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 60000);

  try {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        success: false,
        error: 'ইন্টারনেট সংযোগ নেই। আপনার সংযোগটি পরীক্ষা করে আবার চেষ্টা করুন।',
      };
    }

    if (!auth.currentUser) {
      return {
        success: false,
        authRequired: true,
        error: 'Nexora AI ব্যবহার করতে অনুগ্রহ করে লগইন করুন।',
      };
    }

    const authHeaders = await getAuthHeaders(true);
    const apiUrl = buildApiUrl('/api/ai/chat');
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify(params),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    const data: any = await response.json().catch(() => ({}));

    if (!response.ok || !data?.success) {
      if (data?.disabled) {
        return {
          success: false,
          disabled: true,
          error:
            data.error ||
            'Nexora AI সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
        };
      }

      if (data?.limitReached) {
        return {
          success: false,
          limitReached: true,
          error:
            data.error ||
            'আজকের AI প্রশ্নের সীমা শেষ হয়েছে। আগামীকাল আবার প্রশ্ন করতে পারবে।',
          usage: data.usage,
        };
      }

      if (data?.quotaExhausted || response.status === 429) {
        const isQuota = Boolean(data?.quotaExhausted);
        return {
          success: false,
          quotaExhausted: isQuota,
          rateLimited: Boolean(data?.rateLimited) || !isQuota,
          error:
            data?.error ||
            (isQuota
              ? 'Gemini Free Tier-এর সার্ভার ক্যাপাসিটি সাময়িকভাবে পূর্ণ হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।'
              : 'অনুগ্রহ করে একসাথে বারবার রিকোয়েস্ট পাঠাবেন না। একটু পর চেষ্টা করুন।'),
          usage: data?.usage,
        };
      }

      if (response.status === 401 || data?.authRequired) {
        return {
          success: false,
          authRequired: true,
          error: data?.error || 'Nexora AI ব্যবহার করতে অনুগ্রহ করে লগইন করুন।',
        };
      }

      if (data?.configMissing || response.status === 503) {
        return {
          success: false,
          configMissing: Boolean(data?.configMissing),
          error:
            data?.error || 'AI সেবায় সাময়িক সমস্যা হয়েছে। একটু পর আবার চেষ্টা করুন।',
        };
      }

      return {
        success: false,
        error: data?.error || 'উত্তর তৈরি করা যাচ্ছে না। আবার চেষ্টা করুন।',
        usage: data?.usage,
      };
    }

    return {
      success: true,
      reply: data.reply,
      model: data.model,
      usage: data.usage,
    };
  } catch (err: any) {
    clearTimeout(timeoutId);
    console.error('[Nexora AI Client Error]:', err);

    if (err?.name === 'AbortError') {
      return {
        success: false,
        error: 'অনুরোধের সময় শেষ হয়ে গেছে। দয়া করে আবার চেষ্টা করুন।',
      };
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        success: false,
        error: 'ইন্টারনেট সংযোগ নেই। আপনার সংযোগটি পরীক্ষা করে আবার চেষ্টা করুন।',
      };
    }

    return {
      success: false,
      error: 'সার্ভারের সাথে সংযোগ স্থাপন করতে সমস্যা হচ্ছে। পরে আবার চেষ্টা করুন।',
    };
  }
}

/**
 * Optimize and resize images before sending to AI
 */
export async function optimizeImage(
  base64: string,
  maxWidth = 1024,
  maxHeight = 1024,
  quality = 0.72
): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.src = base64;
    img.onload = () => {
      const canvas = document.createElement('canvas');
      let width = img.width;
      let height = img.height;

      if (width > height) {
        if (width > maxWidth) {
          height *= maxWidth / width;
          width = maxWidth;
        }
      } else if (height > maxHeight) {
        width *= maxHeight / height;
        height = maxHeight;
      }

      canvas.width = Math.max(1, Math.round(width));
      canvas.height = Math.max(1, Math.round(height));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not get canvas context'));
        return;
      }

      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const optimizedBase64 = canvas.toDataURL('image/jpeg', quality);
      resolve({
        base64: optimizedBase64,
        mimeType: 'image/jpeg',
      });
    };
    img.onerror = () => reject(new Error('Image loading failed'));
  });
}

/**
 * Fetch current Nexora AI settings from Firestore (`ai_config/global`), falling back to `/api/ai/settings`.
 */
export async function fetchAiSettings(): Promise<AiSettings> {
  try {
    const ref = doc(db, 'ai_config', 'global');
    let snap = null;
    try {
      snap = await getDocFromServer(ref);
    } catch {
      snap = await getDoc(ref);
    }

    if (snap && snap.exists()) {
      return parseAiSettingsData(snap.data() as Record<string, any>);
    }
  } catch (err) {
    console.warn('[Nexora AI Settings Firestore Error]:', err);
  }

  try {
    const apiUrl = buildApiUrl('/api/ai/settings');
    const res = await fetch(apiUrl);
    const data = await res.json();
    if (data && data.success) {
      return parseAiSettingsData(data);
    }
  } catch (err) {
    console.warn('[Nexora AI Settings API Error]:', err);
  }

  return {
    enabled: true,
    model: DEFAULT_AI_MODEL,
    dailyLimit: DEFAULT_AI_DAILY_LIMIT,
    updatedAt: '',
    updatedBy: '',
  };
}

/**
 * Subscribe live to Firestore `ai_config/global` so Admin updates apply immediately across Web & APK.
 */
export function subscribeToAiSettings(onChange: (settings: AiSettings) => void): () => void {
  const ref = doc(db, 'ai_config', 'global');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onChange(parseAiSettingsData(snap.data() as Record<string, any>));
      } else {
        onChange({
          enabled: true,
          model: DEFAULT_AI_MODEL,
          dailyLimit: DEFAULT_AI_DAILY_LIMIT,
          updatedAt: '',
          updatedBy: '',
        });
      }
    },
    (err) => {
      console.warn('[Nexora AI Settings Snapshot Error]:', err);
    }
  );
}

/**
 * Save Nexora AI settings directly to Firestore `ai_config/global` (Admin only, confirmed against server).
 */
export async function saveAiSettings(params: {
  enabled: boolean;
  model: SupportedGeminiModelId;
  dailyLimit: number;
  userEmail?: string;
}): Promise<{ success: boolean; error?: string; config?: AiSettings }> {
  if (!auth.currentUser) {
    return {
      success: false,
      error: 'সেটিংস পরিবর্তন করতে অনুগ্রহ করে অ্যাডমিন অ্যাকাউন্টে লগইন করুন।',
    };
  }

  if (!isSupportedFreeGeminiModel(params.model)) {
    return {
      success: false,
      error: 'অনুগ্রহ করে অনুমোদিত ফ্রি-টিয়ার Gemini মডেল নির্বাচন করুন।',
    };
  }

  const numericLimit = Number(params.dailyLimit);
  if (!Number.isInteger(numericLimit) || numericLimit < 1 || numericLimit > 1000) {
    return {
      success: false,
      error: 'দৈনিক প্রশ্নের সীমা ১ থেকে ১০০০-এর মধ্যে একটি পূর্ণসংখ্যা হতে হবে।',
    };
  }

  const payload: AiSettings = {
    enabled: Boolean(params.enabled),
    model: params.model,
    dailyLimit: numericLimit,
    updatedAt: new Date().toISOString(),
    updatedBy: (auth.currentUser.email || params.userEmail || auth.currentUser.uid).toLowerCase(),
  };

  try {
    const ref = doc(db, 'ai_config', 'global');
    await setDoc(ref, payload, { merge: true });
    await confirmFirestoreWrite({ verifyDocRef: ref, requireServerSnapExists: true });
    return { success: true, config: payload };
  } catch (err: any) {
    console.error('[Nexora AI Save Settings Error]:', err);
    return {
      success: false,
      error: formatFirestoreErrorMessage(err, 'AI সেটিংস সংরক্ষণ ব্যর্থ হয়েছে।'),
    };
  }
}

export function getOrCreateGuestId(): string {
  if (typeof window === 'undefined') return 'guest';
  let guestId = localStorage.getItem('nexora_ai_guest_id');
  if (!guestId) {
    guestId = 'guest_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now().toString(36);
    localStorage.setItem('nexora_ai_guest_id', guestId);
  }
  return guestId;
}

/**
 * Fetch authenticated student's daily AI question usage (Asia/Dhaka date reset).
 */
export async function fetchUserAiUsage(
  studentUid?: string
): Promise<{ count: number; dailyLimit: number; remaining: number; date: string }> {
  const todayKey = getBangladeshDateKey();
  const effectiveUid = studentUid || auth.currentUser?.uid;
  const settings = await fetchAiSettings();
  const dailyLimit = sanitizeDailyLimit(settings.dailyLimit);

  if (!effectiveUid) {
    return {
      count: 0,
      dailyLimit,
      remaining: dailyLimit,
      date: todayKey,
    };
  }

  try {
    const usageRef = doc(db, 'aiUsage', `${effectiveUid}_${todayKey}`);
    let snap = null;
    try {
      snap = await getDocFromServer(usageRef);
    } catch {
      snap = await getDoc(usageRef);
    }

    if (snap && snap.exists()) {
      const data = snap.data() as Record<string, any>;
      const rawCount =
        typeof data?.questionCount === 'number'
          ? data.questionCount
          : typeof data?.count === 'number'
          ? data.count
          : 0;
      const count = Math.max(0, Math.floor(rawCount));
      return {
        count,
        dailyLimit,
        remaining: Math.max(0, dailyLimit - count),
        date: todayKey,
      };
    }
    return {
      count: 0,
      dailyLimit,
      remaining: dailyLimit,
      date: todayKey,
    };
  } catch (err) {
    console.warn('[Nexora AI Usage Firestore Error]:', err);
  }

  try {
    const headers = await getAuthHeaders(true);
    if (headers.Authorization) {
      const apiUrl = buildApiUrl('/api/ai/usage');
      const res = await fetch(apiUrl, { headers });
      const data = await res.json();
      if (data && data.success) {
        const limit = sanitizeDailyLimit(data.dailyLimit ?? dailyLimit);
        const count = Math.max(0, Math.floor(Number(data.count || 0)));
        return {
          count,
          dailyLimit: limit,
          remaining: Math.max(0, limit - count),
          date: data.date || todayKey,
        };
      }
    }
  } catch (err) {
    console.warn('[Nexora AI Usage API Error]:', err);
  }

  return {
    count: 0,
    dailyLimit,
    remaining: dailyLimit,
    date: todayKey,
  };
}
