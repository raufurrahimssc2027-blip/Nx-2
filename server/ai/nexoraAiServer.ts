import type { Request, Response } from 'express';
import {
  initializeApp as initializeAdminApp,
  getApps as getAdminApps,
  getApp as getAdminAppInstance,
  type App as AdminApp,
} from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { doc, getDoc, type Firestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { getAdminFirestorePrepared } from '../firebaseAdmin';
import {
  DEFAULT_AI_DAILY_LIMIT,
  DEFAULT_AI_MODEL,
  SUPPORTED_FREE_GEMINI_MODELS,
  isSupportedFreeGeminiModel,
  sanitizeAiModel,
  sanitizeDailyLimit,
  type SupportedGeminiModelId,
} from '../../src/lib/aiModels';

import {
  BOOTSTRAPPED_ADMIN_EMAILS,
  SOLE_SUPER_ADMIN_EMAIL,
} from '../auth/adminAuthVerifier';

const RAPID_REQUEST_COOLDOWN_MS = 1500;

const inFlightAiUsers = new Set<string>();
const lastAiRequestAt = new Map<string, number>();

let _tokenVerifyApp: AdminApp | null = null;

function getTokenVerifyApp(): AdminApp {
  if (_tokenVerifyApp) return _tokenVerifyApp;
  const projectId = (firebaseConfig.projectId || '').trim();
  const existing = getAdminApps().find((a) => a.name === 'nexora-token-verifier');
  if (existing) {
    _tokenVerifyApp = existing;
    return _tokenVerifyApp;
  }
  if (getAdminApps().length > 0) {
    _tokenVerifyApp = getAdminAppInstance();
    return _tokenVerifyApp;
  }
  _tokenVerifyApp = initializeAdminApp({ projectId }, 'nexora-token-verifier');
  return _tokenVerifyApp;
}

export interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

export interface AiGlobalConfigData {
  enabled: boolean;
  model: SupportedGeminiModelId;
  dailyLimit: number;
  updatedAt: string;
  updatedBy: string;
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
    console.error('[Nexora AI] Error formatting Asia/Dhaka date key:', err);
  }
  return now.toISOString().split('T')[0];
}

function extractBearerToken(req: Request): string {
  const raw = req.header('authorization') || req.header('Authorization') || '';
  if (!raw.toLowerCase().startsWith('bearer ')) return '';
  return raw.slice(7).trim();
}

export async function verifyCallerFirebaseToken(
  req: Request
): Promise<{ ok: true; caller: VerifiedCaller } | { ok: false; status: 401; error: string }> {
  const idToken = extractBearerToken(req);
  if (!idToken) {
    return {
      ok: false,
      status: 401,
      error: 'Nexora AI ব্যবহার করতে অনুগ্রহ করে লগইন করুন।',
    };
  }

  try {
    const decoded = await getAuth(getTokenVerifyApp()).verifyIdToken(idToken);
    const uid = String(decoded.uid || '').trim();
    const email = String(decoded.email || '').toLowerCase().trim();
    const emailVerified = Boolean(
      decoded.email_verified || decoded.firebase?.sign_in_provider === 'google.com'
    );

    if (!uid) {
      return {
        ok: false,
        status: 401,
        error: 'অকার্যকর লগইন টোকেন। অনুগ্রহ করে পুনরায় লগইন করুন।',
      };
    }

    return {
      ok: true,
      caller: { uid, email, emailVerified, idToken },
    };
  } catch (err: any) {
    console.warn('[Nexora AI Auth] Token verification failed:', err?.message || err);
    return {
      ok: false,
      status: 401,
      error: 'সেশন মেয়াদোত্তীর্ণ হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।',
    };
  }
}

function getFirestoreDatabaseSegment(): string {
  const rawDb = (firebaseConfig.firestoreDatabaseId || '').trim();
  return rawDb && rawDb !== '(default)' ? rawDb : '(default)';
}

function buildFirestoreRestDocUrl(docPath: string): string {
  const projectId = encodeURIComponent(firebaseConfig.projectId);
  const dbSegment = encodeURIComponent(getFirestoreDatabaseSegment());
  const cleanPath = docPath.replace(/^\/+/, '');
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbSegment}/documents/${cleanPath}`;
}

function fromFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return String(val.stringValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return String(val.timestampValue);
  return undefined;
}

function parseFirestoreRestDoc(json: any): Record<string, any> {
  const out: Record<string, any> = {};
  const fields = json?.fields || {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (val === null || val === undefined) return { nullValue: null };
  return { stringValue: String(val) };
}

async function firestoreRestGetDoc(
  docPath: string,
  idToken?: string
): Promise<{ exists: boolean; data: Record<string, any>; updateTime?: string }> {
  const url = buildFirestoreRestDocUrl(docPath);
  const headers: Record<string, string> = {};
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }

  const res = await fetch(url, { method: 'GET', headers });
  if (res.status === 404) {
    return { exists: false, data: {} };
  }
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = json?.error?.message || `Firestore REST GET failed (${res.status})`;
    const err = new Error(errMsg);
    (err as any).status = res.status;
    throw err;
  }

  return {
    exists: true,
    data: parseFirestoreRestDoc(json),
    updateTime: json?.updateTime,
  };
}

async function firestoreRestSetDoc(
  docPath: string,
  fields: Record<string, any>,
  idToken: string,
  precondition?: { exists?: boolean; updateTime?: string }
): Promise<void> {
  const params = new URLSearchParams();
  for (const key of Object.keys(fields)) {
    params.append('updateMask.fieldPaths', key);
  }
  if (precondition?.exists === false) {
    params.set('currentDocument.exists', 'false');
  } else if (precondition?.updateTime) {
    params.set('currentDocument.updateTime', precondition.updateTime);
  }

  const url = `${buildFirestoreRestDocUrl(docPath)}?${params.toString()}`;
  const encodedFields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined) {
      encodedFields[k] = toFirestoreValue(v);
    }
  }

  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ fields: encodedFields }),
  });

  if (!res.ok) {
    const json: any = await res.json().catch(() => ({}));
    const errMsg = json?.error?.message || `Firestore REST PATCH failed (${res.status})`;
    const err = new Error(errMsg);
    (err as any).status = res.status;
    throw err;
  }
}

export async function verifyAdminCaller(caller: VerifiedCaller): Promise<boolean> {
  if (!caller.emailVerified) {
    return false;
  }
  const normalizedEmail = (caller.email || '').toLowerCase().trim();
  if (normalizedEmail === SOLE_SUPER_ADMIN_EMAIL) {
    return true;
  }
  if (normalizedEmail && BOOTSTRAPPED_ADMIN_EMAILS.has(normalizedEmail)) {
    return true;
  }

  // Try Admin SDK Firestore first if configured
  const adminDb = getAdminFirestorePrepared();
  if (adminDb) {
    try {
      const snap = await adminDb.collection('admins').doc(caller.uid).get();
      if (snap.exists) {
        const data = snap.data() as Record<string, any> | undefined;
        if (
          data?.active === true &&
          data?.role === 'admin' &&
          String(data?.grantedBy || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL
        ) {
          return true;
        }
      }
      if (normalizedEmail) {
        const inviteSnap = await adminDb.collection('admins').where('email', '==', normalizedEmail).get();
        const validInvite = inviteSnap.docs.find((d) => {
          const fd = d.data() as Record<string, any>;
          return (
            fd?.active === true &&
            fd?.role === 'admin' &&
            String(fd?.grantedBy || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL
          );
        });
        if (validInvite) {
          return true;
        }
      }
      return false;
    } catch {
      // Fall back to Firestore REST with caller's verified ID token
    }
  }

  try {
    const docRes = await firestoreRestGetDoc(`admins/${caller.uid}`, caller.idToken);
    if (docRes.exists) {
      const data = docRes.data;
      if (
        data?.active === true &&
        data?.role === 'admin' &&
        String(data?.grantedBy || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL
      ) {
        return true;
      }
    }
    if (normalizedEmail) {
      const emailDocRes = await firestoreRestGetDoc(`admins/${encodeURIComponent(normalizedEmail)}`, caller.idToken);
      if (emailDocRes.exists) {
        const ed = emailDocRes.data;
        return (
          ed?.active === true &&
          ed?.role === 'admin' &&
          String(ed?.grantedBy || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL
        );
      }
    }
    return false;
  } catch {
    return false;
  }
}

export async function readAiGlobalConfig(serverDb: Firestore): Promise<AiGlobalConfigData> {
  const fallback: AiGlobalConfigData = {
    enabled: true,
    model: DEFAULT_AI_MODEL,
    dailyLimit: DEFAULT_AI_DAILY_LIMIT,
    updatedAt: '',
    updatedBy: '',
  };

  try {
    const snap = await getDoc(doc(serverDb, 'ai_config', 'global'));
    if (snap.exists()) {
      const data = snap.data() as Record<string, any>;
      return {
        enabled: typeof data.enabled === 'boolean' ? data.enabled : true,
        model: sanitizeAiModel(data.model),
        dailyLimit: sanitizeDailyLimit(data.dailyLimit),
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
        updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
      };
    }
  } catch (err) {
    console.warn('[Nexora AI] Client SDK ai_config/global read notice, trying REST:', (err as any)?.message || err);
    try {
      const restRes = await firestoreRestGetDoc('ai_config/global');
      if (restRes.exists) {
        const data = restRes.data;
        return {
          enabled: typeof data.enabled === 'boolean' ? data.enabled : true,
          model: sanitizeAiModel(data.model),
          dailyLimit: sanitizeDailyLimit(data.dailyLimit),
          updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
          updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
        };
      }
    } catch {}
  }

  return fallback;
}

export async function readStudentDailyAiUsage(
  uid: string,
  dateKey: string,
  idToken: string
): Promise<{ count: number; updateTime?: string }> {
  const docPath = `aiUsage/${uid}_${dateKey}`;

  const adminDb = getAdminFirestorePrepared();
  if (adminDb) {
    try {
      const snap = await adminDb.collection('aiUsage').doc(`${uid}_${dateKey}`).get();
      if (!snap.exists) return { count: 0 };
      const data = snap.data() as Record<string, any> | undefined;
      if ((data?.usageDate || data?.date) !== dateKey) return { count: 0 };
      const rawCount =
        typeof data?.questionCount === 'number'
          ? data.questionCount
          : typeof data?.count === 'number'
          ? data.count
          : 0;
      return { count: Math.max(0, Math.floor(rawCount)) };
    } catch {
      // Fall back to Firestore REST with caller's token
    }
  }

  const restRes = await firestoreRestGetDoc(docPath, idToken);
  if (!restRes.exists) return { count: 0 };
  const data = restRes.data;
  if ((data?.usageDate || data?.date) !== dateKey) return { count: 0, updateTime: restRes.updateTime };
  const rawCount =
    typeof data?.questionCount === 'number'
      ? data.questionCount
      : typeof data?.count === 'number'
      ? data.count
      : 0;
  return { count: Math.max(0, Math.floor(rawCount)), updateTime: restRes.updateTime };
}

export async function incrementStudentDailyAiUsage(
  uid: string,
  email: string,
  dateKey: string,
  idToken: string
): Promise<number> {
  const docId = `${uid}_${dateKey}`;
  const docPath = `aiUsage/${docId}`;
  const nowIso = new Date().toISOString();

  // 1. Try Admin SDK transaction if available
  const adminDb = getAdminFirestorePrepared();
  if (adminDb) {
    try {
      const ref = adminDb.collection('aiUsage').doc(docId);
      const nextCount = await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        let prev = 0;
        if (snap.exists) {
          const d = snap.data() as Record<string, any> | undefined;
          if ((d?.usageDate || d?.date) === dateKey) {
            prev = Number(d?.questionCount ?? d?.count ?? 0) || 0;
          }
        }
        const next = Math.max(0, Math.floor(prev)) + 1;
        tx.set(
          ref,
          {
            userId: uid,
            studentUid: uid,
            studentEmail: email,
            date: dateKey,
            usageDate: dateKey,
            count: next,
            questionCount: next,
            lastUsedAt: nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        return next;
      });
      return nextCount;
    } catch {
      // Fall back to Firestore REST optimistic concurrency with caller's token
    }
  }

  // 2. Firestore REST optimistic increment (enforced by firestore.rules: prev.count + 1)
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await readStudentDailyAiUsage(uid, dateKey, idToken);
    const nextCount = current.count + 1;
    const payload = {
      userId: uid,
      studentUid: uid,
      studentEmail: email || '',
      date: dateKey,
      usageDate: dateKey,
      count: nextCount,
      questionCount: nextCount,
      lastUsedAt: nowIso,
      updatedAt: nowIso,
    };

    try {
      if (current.count === 0 && !current.updateTime) {
        await firestoreRestSetDoc(docPath, payload, idToken, { exists: false });
      } else {
        await firestoreRestSetDoc(docPath, payload, idToken, {
          updateTime: current.updateTime,
        });
      }
      return nextCount;
    } catch (err: any) {
      const status = err?.status;
      if ((status === 409 || status === 412) && attempt === 0) {
        continue;
      }
      throw err;
    }
  }

  return 1;
}

const ACADEMIC_TUTOR_SYSTEM_INSTRUCTION = `You are Nexora AI (নেক্সোরা এআই), a warm, accurate, student-friendly academic tutor for Bangladeshi school, SSC, and HSC students.

SUPPORTED SUBJECTS:
1. Physics (পদার্থবিজ্ঞান)
2. Chemistry (রসায়ন)
3. Mathematics (গণিত)
4. Higher Mathematics (উচ্চতর গণিত)
5. Biology (জীববিজ্ঞান)
(Also support general academic/ICT/English/Bangla questions when asked.)

LANGUAGE RULES:
- Understand Bangla, English, and Banglish fluently.
- If the student asks in Bengali or Banglish, explain in simple, natural, everyday Bengali with accurate scientific terms.
- If the student asks in English, respond in clear English.

ACCURACY & HONESTY:
- NEVER invent formulas, chemical reactions, scientific constants, or biological facts.
- If a question is ambiguous or missing given values, clearly mention what is missing instead of guessing.
- Avoid unnecessarily long walls of text unless the student explicitly asks for a detailed explanation.

STRUCTURED STUDY-NOTE BOXES (CRITICAL FORMATTING):
Organize formulas, reactions, numerical solutions, and final answers using these exact structured tags ONLY when relevant to the student's question (do not force every box into every answer):

1. For formulas, wrap inside:
[FORMULA]
**সূত্র (Formula)**
$$v = \frac{s}{t}$$
এখানে,
- $v$ = বেগ (velocity)
- $s$ = অতিক্রান্ত দূরত্ব (distance)
- $t$ = সময় (time)
[/FORMULA]

2. For chemical reactions, wrap inside:
[REACTION]
**রাসায়নিক বিক্রিয়া (Reaction)**
$$2H_2 + O_2 \rightarrow 2H_2O$$
বিক্রিয়ার সহজ ব্যাখ্যা...
[/REACTION]

3. For numerical / math / physics step-by-step problems, wrap the solution inside:
[SOLUTION]
**ধাপে ধাপে সমাধান**
1. **প্রদত্ত তথ্য:** ...
2. **কী নির্ণয় করতে হবে:** ...
3. **প্রয়োজনীয় সূত্র:** ...
4. **মান বসানো:** ...
5. **ধাপে ধাপে হিসাব:** ...
[/SOLUTION]
And highlight the final result right after using:
[ANSWER]
**চূড়ান্ত উত্তর:** ...
[/ANSWER]

4. For key definitions, biological structures/functions, or short exam-ready notes, optionally wrap inside:
[NOTE]
**গুরুত্বপূর্ণ তথ্য / পরীক্ষায় লেখার মতো উত্তর**
...
[/NOTE]

MATHEMATICAL & CHEMICAL NOTATION RULES:
- Use $$...$$ for standalone equations and $...$ for inline variables or expressions (e.g., $\sin^2\theta + \cos^2\theta = 1$, $\frac{100}{20} = 5\text{ m/s}$, $2H_2 + O_2 \rightarrow 2H_2O$).
- Do NOT write unrendered plain-text backslash commands outside dollar signs ($...$).
- Never leave equations or sentences cut off.`;

export async function handleGetAiSettings(serverDb: Firestore, _req: Request, res: Response) {
  try {
    const config = await readAiGlobalConfig(serverDb);
    return res.json({
      success: true,
      enabled: config.enabled,
      model: config.model,
      dailyLimit: config.dailyLimit,
      updatedAt: config.updatedAt,
      updatedBy: config.updatedBy,
      supportedModels: SUPPORTED_FREE_GEMINI_MODELS,
    });
  } catch (err: any) {
    console.error('[Nexora AI Settings GET Error]:', err);
    return res.status(500).json({
      success: false,
      error: 'AI সেটিংস লোড করা যায়নি।',
    });
  }
}

export async function handleSaveAiSettings(req: Request, res: Response) {
  const authRes = await verifyCallerFirebaseToken(req);
  if (!('caller' in authRes)) {
    return res.status(authRes.status).json({ success: false, error: authRes.error });
  }

  const isAdmin = await verifyAdminCaller(authRes.caller);
  if (!isAdmin) {
    return res.status(403).json({
      success: false,
      error: 'শুধুমাত্র অনুমোদিত অ্যাডমিন AI সেটিংস পরিবর্তন করতে পারবেন।',
    });
  }

  const { enabled, model, dailyLimit } = req.body || {};

  if (typeof enabled !== 'boolean') {
    return res.status(400).json({
      success: false,
      error: 'AI চালু/বন্ধ (enabled) মানটি সঠিক নয়।',
    });
  }

  if (!isSupportedFreeGeminiModel(model)) {
    return res.status(400).json({
      success: false,
      error: 'নির্বাচিত Gemini মডেলটি অনুমোদিত ফ্রি-টিয়ার তালিকায় নেই।',
    });
  }

  const numericLimit = Number(dailyLimit);
  if (!Number.isFinite(numericLimit) || numericLimit < 1 || numericLimit > 1000) {
    return res.status(400).json({
      success: false,
      error: 'দৈনিক প্রশ্নের সীমা ১ থেকে ১০০০-এর মধ্যে হতে হবে।',
    });
  }

  const cleanPayload: AiGlobalConfigData = {
    enabled,
    model,
    dailyLimit: Math.floor(numericLimit),
    updatedAt: new Date().toISOString(),
    updatedBy: authRes.caller.email || authRes.caller.uid,
  };

  try {
    const adminDb = getAdminFirestorePrepared();
    if (adminDb) {
      try {
        await adminDb.collection('ai_config').doc('global').set(cleanPayload, { merge: true });
        return res.json({ success: true, config: cleanPayload });
      } catch {
        // Fallback to REST with admin's verified token
      }
    }

    await firestoreRestSetDoc('ai_config/global', cleanPayload, authRes.caller.idToken);
    return res.json({ success: true, config: cleanPayload });
  } catch (err: any) {
    console.error('[Nexora AI Settings SAVE Error]:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'AI সেটিংস সংরক্ষণ ব্যর্থ হয়েছে।',
    });
  }
}

export async function handleGetAiUsage(serverDb: Firestore, req: Request, res: Response) {
  const authRes = await verifyCallerFirebaseToken(req);
  if (!('caller' in authRes)) {
    return res.status(authRes.status).json({ success: false, error: authRes.error });
  }

  try {
    const config = await readAiGlobalConfig(serverDb);
    const todayKey = getBangladeshDateKey();
    const { count } = await readStudentDailyAiUsage(
      authRes.caller.uid,
      todayKey,
      authRes.caller.idToken
    );
    const dailyLimit = sanitizeDailyLimit(config.dailyLimit);

    return res.json({
      success: true,
      count,
      dailyLimit,
      remaining: Math.max(0, dailyLimit - count),
      date: todayKey,
    });
  } catch (err: any) {
    console.error('[Nexora AI Usage GET Error]:', err);
    return res.status(500).json({
      success: false,
      error: 'দৈনিক ব্যবহারের তথ্য লোড করা যায়নি।',
    });
  }
}

export async function handleNexoraAiChatV2(serverDb: Firestore, req: Request, res: Response) {
  // 1. Authenticate caller via verified Firebase ID token
  const authRes = await verifyCallerFirebaseToken(req);
  if (!('caller' in authRes)) {
    return res.status(authRes.status).json({
      success: false,
      authRequired: true,
      error: authRes.error,
    });
  }

  const { uid, email, idToken } = authRes.caller;
  const { messages, image } = req.body || {};

  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'প্রশ্ন ফাঁকা রাখা যাবে না। অনুগ্রহ করে একটি প্রশ্ন লিখুন।',
    });
  }

  // Validate latest message is non-empty unless image is attached
  const latestMsg = messages[messages.length - 1];
  const latestText = typeof latestMsg?.content === 'string' ? latestMsg.content.trim() : '';
  const hasValidImage = Boolean(image && typeof image.base64 === 'string' && image.base64.trim().length > 0);
  if (!latestText && !hasValidImage) {
    return res.status(400).json({
      success: false,
      error: 'প্রশ্ন ফাঁকা রাখা যাবে না। অনুগ্রহ করে একটি প্রশ্ন লিখুন।',
    });
  }

  // 2. Prevent repeated rapid / duplicate requests from the same user
  if (inFlightAiUsers.has(uid)) {
    return res.status(429).json({
      success: false,
      rateLimited: true,
      error: 'আগের প্রশ্নটি প্রসেস হচ্ছে। অনুগ্রহ করে কয়েক সেকেন্ড অপেক্ষা করুন।',
    });
  }

  const prevReqTime = lastAiRequestAt.get(uid) || 0;
  if (Date.now() - prevReqTime < RAPID_REQUEST_COOLDOWN_MS) {
    return res.status(429).json({
      success: false,
      rateLimited: true,
      error: 'অনুগ্রহ করে একসাথে বারবার রিকোয়েস্ট পাঠাবেন না। একটু পর চেষ্টা করুন।',
    });
  }

  inFlightAiUsers.add(uid);
  lastAiRequestAt.set(uid, Date.now());

  try {
    // 3. Load dynamic AI settings from Firestore (ai_config/global)
    const config = await readAiGlobalConfig(serverDb);
    const selectedModel = sanitizeAiModel(config.model);
    const dailyLimit = sanitizeDailyLimit(config.dailyLimit);

    if (!config.enabled) {
      return res.json({
        success: false,
        disabled: true,
        error: 'Nexora AI সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
      });
    }

    // 4. Verify API key server-side (never expose to client)
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      return res.status(503).json({
        success: false,
        configMissing: true,
        error:
          'Nexora AI সার্ভার API Key কনফিগার করা হয়নি। Settings > Secrets-এ GEMINI_API_KEY যুক্ত করুন।',
      });
    }

    // 5. Check student's Asia/Dhaka daily question limit BEFORE calling Gemini
    const isAdminUser = await verifyAdminCaller(authRes.caller);
    const todayKey = getBangladeshDateKey();
    let currentCount = 0;

    try {
      const usageInfo = await readStudentDailyAiUsage(uid, todayKey, idToken);
      currentCount = usageInfo.count;
    } catch (usageErr: any) {
      console.error('[Nexora AI] Failed to read student daily usage:', usageErr?.message || usageErr);
      return res.status(503).json({
        success: false,
        error: 'ব্যবহারের সীমা যাচাই করা যাচ্ছে না। অনুগ্রহ করে একটু পর আবার চেষ্টা করুন।',
      });
    }

    if (!isAdminUser && currentCount >= dailyLimit) {
      return res.status(429).json({
        success: false,
        limitReached: true,
        error: 'আজকের AI প্রশ্নের সীমা শেষ হয়েছে। আগামীকাল আবার প্রশ্ন করতে পারবে।',
        usage: {
          count: currentCount,
          dailyLimit,
          remaining: 0,
          date: todayKey,
        },
      });
    }

    // 6. Prepare Gemini conversation payload (recent 10 messages)
    const recentMessages = messages.slice(-10);
    const formattedContents: any[] = [];

    for (const msg of recentMessages) {
      if (!msg || typeof msg.content !== 'string' || !msg.content.trim()) continue;
      const role = msg.role === 'model' || msg.role === 'assistant' ? 'model' : 'user';
      formattedContents.push({
        role,
        parts: [{ text: msg.content.trim().slice(0, 6000) }],
      });
    }

    if (hasValidImage) {
      const cleanBase64 = String(image.base64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      const mimeType = typeof image.mimeType === 'string' && image.mimeType.startsWith('image/')
        ? image.mimeType
        : 'image/jpeg';
      const lastContent = formattedContents[formattedContents.length - 1];
      if (lastContent && lastContent.role === 'user') {
        lastContent.parts.unshift({
          inlineData: { mimeType, data: cleanBase64 },
        });
      } else {
        formattedContents.push({
          role: 'user',
          parts: [
            { inlineData: { mimeType, data: cleanBase64 } },
            { text: 'অনুগ্রহ করে এই ছবির প্রশ্নটির সহজ ও ধাপে ধাপে সমাধান দাও।' },
          ],
        });
      }
    }

    // 7. Call Gemini Developer API using @google/genai SDK (Free Tier selected model ONLY)
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    let aiReplyText = '';
    let lastGeminiErr: any = null;
    const maxTransientRetries = 2;

    for (let attempt = 0; attempt <= maxTransientRetries; attempt++) {
      try {
        console.log(
          `[Nexora AI Chat] Calling model=${selectedModel} uid=${uid} attempt=${attempt + 1}`
        );
        const response = await ai.models.generateContent({
          model: selectedModel,
          contents: formattedContents,
          config: {
            systemInstruction: ACADEMIC_TUTOR_SYSTEM_INSTRUCTION,
          },
        });

        if (response?.text && response.text.trim()) {
          aiReplyText = response.text.trim();
          break;
        }
        throw new Error('Gemini returned empty text');
      } catch (err: any) {
        lastGeminiErr = err;
        const status = err?.status || err?.response?.status || err?.code;
        const errMsg = String(err?.message || err || '').toLowerCase();

        // Retry only on transient 503 / unavailable errors
        if (
          (status === 503 || errMsg.includes('unavailable') || errMsg.includes('overloaded')) &&
          attempt < maxTransientRetries
        ) {
          const waitMs = Math.pow(2, attempt + 1) * 750;
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        break;
      }
    }

    if (!aiReplyText) {
      const status = lastGeminiErr?.status || lastGeminiErr?.response?.status;
      const errMsg = String(lastGeminiErr?.message || lastGeminiErr || '').toLowerCase();

      if (
        status === 429 ||
        errMsg.includes('resource_exhausted') ||
        errMsg.includes('quota') ||
        errMsg.includes('rate limit')
      ) {
        return res.status(429).json({
          success: false,
          quotaExhausted: true,
          error:
            'Gemini Free Tier-এর সার্ভার ক্যাপাসিটি সাময়িকভাবে পূর্ণ হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
          usage: {
            count: currentCount,
            dailyLimit,
            remaining: Math.max(0, dailyLimit - currentCount),
            date: todayKey,
          },
        });
      }

      if (status === 404 || errMsg.includes('not_found') || errMsg.includes('not found')) {
        return res.status(502).json({
          success: false,
          error:
            'নির্বাচিত AI মডেলটি বর্তমানে সক্রিয় নেই। অ্যাডমিন প্যানেল থেকে সাপোর্টেড মডেল নির্বাচন করুন।',
        });
      }

      if (
        status === 400 ||
        status === 403 ||
        errMsg.includes('api_key_invalid') ||
        errMsg.includes('api key not valid') ||
        errMsg.includes('permission_denied')
      ) {
        return res.status(503).json({
          success: false,
          configMissing: true,
          error:
            'Gemini API Key-তে সমস্যা রয়েছে। Settings > Secrets থেকে বৈধ GEMINI_API_KEY যাচাই করুন।',
        });
      }

      return res.status(503).json({
        success: false,
        error:
          'Nexora AI উত্তর তৈরি করতে সাময়িক সমস্যার মুখোমুখি হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।',
      });
    }

    // 8. Count ONLY successful AI responses in Firestore (so failed/quota requests never count)
    let updatedCount = currentCount;
    try {
      updatedCount = await incrementStudentDailyAiUsage(uid, email, todayKey, idToken);
    } catch (countErr: any) {
      console.warn('[Nexora AI] Usage increment notice:', countErr?.message || countErr);
      updatedCount = currentCount + 1;
    }

    return res.json({
      success: true,
      reply: aiReplyText,
      model: selectedModel,
      usage: {
        count: updatedCount,
        dailyLimit,
        remaining: Math.max(0, dailyLimit - updatedCount),
        date: todayKey,
      },
    });
  } finally {
    inFlightAiUsers.delete(uid);
  }
}
