import { doc, getDoc, getDocFromServer, onSnapshot, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  DEFAULT_AI_DAILY_LIMIT,
  DEFAULT_AI_MODEL,
  isSupportedFreeGeminiModel,
  sanitizeAiModel,
  sanitizeDailyLimit,
  type SupportedGeminiModelId,
} from './aiModels';

export interface AiSettings {
  enabled: boolean;
  model: SupportedGeminiModelId;
  dailyLimit: number;
  updatedAt?: string;
  updatedBy?: string;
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
    console.warn('[Admin Web AI Settings Error]:', err);
  }

  return {
    enabled: true,
    model: DEFAULT_AI_MODEL,
    dailyLimit: DEFAULT_AI_DAILY_LIMIT,
    updatedAt: '',
    updatedBy: '',
  };
}

export function subscribeToAiSettings(onChange: (settings: AiSettings) => void): () => void {
  const ref = doc(db, 'ai_config', 'global');
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.exists()) {
        onChange(parseAiSettingsData(snap.data() as Record<string, any>));
      }
    },
    (err) => {
      console.warn('[Admin Web AI Settings Snapshot Error]:', err);
    }
  );
}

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
    await getDocFromServer(ref);
    return { success: true, config: payload };
  } catch (err: any) {
    console.error('[Admin Web Save AI Settings Error]:', err);
    const code = typeof err?.code === 'string' ? err.code : '';
    if (code === 'permission-denied') {
      return {
        success: false,
        error: 'অনুমতি নেই (permission-denied): শুধুমাত্র ভেরিফাইড অ্যাডমিন AI সেটিংস পরিবর্তন করতে পারবেন।',
      };
    }
    return {
      success: false,
      error: err?.message || 'AI সেটিংস সংরক্ষণ ব্যর্থ হয়েছে।',
    };
  }
}
