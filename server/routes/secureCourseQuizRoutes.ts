import crypto from 'node:crypto';
import express, { type Request, type Response, type Router } from 'express';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { getAdminFirestorePrepared } from '../firebaseAdmin';
import {
  isActiveUploader,
  isAdmin,
  uploaderCanEditCourse,
  uploaderCanManageCourseQuizzes,
  verifyBearerAndResolveRole,
  type VerifiedCallerContext,
} from '../auth/rolePermissions';
import {
  assertSafePublicDestination,
  validateSlideUrl,
  validateVideoDurationUrl,
} from '../auth/urlSecurity';
import { mcqFsUpdateDoc } from '../mcqAi/mcqFirestoreBridge';

export interface SlideBinaryData {
  buffer: Buffer;
  mimeType: string;
  base64: string;
}

export interface SecureCourseQuizDeps {
  getClientDb: () => Firestore;
  resolveCaller?: (
    req: Request
  ) => Promise<{ ok: true; context: VerifiedCallerContext } | { ok: false; status: 401; error: string }>;
  getCourseDoc?: (
    courseId: string,
    idToken: string
  ) => Promise<{ exists: boolean; data: Record<string, any> | null }>;
  updateCourseSubjects?: (
    courseId: string,
    subjects: any[],
    updatedAt: string,
    idToken: string
  ) => Promise<void>;
  queryStudentCourseAccessDocs?: (params: {
    uid: string;
    email: string;
    courseId: string;
    idToken: string;
  }) => Promise<Array<Record<string, any>>>;
  queryQuizQuestions?: (params: {
    courseId: string;
    subjectId: string;
    chapterId: string;
    lectureId: string;
  }) => Promise<Array<{ id: string; data: Record<string, any> }>>;
  fetchImpl?: typeof fetch;
  fetchSlideContentFn?: (rawUrl: string) => Promise<SlideBinaryData>;
  generateSlideQuestionsFn?: (args: {
    slideData: SlideBinaryData;
    targetCount: number;
  }) => Promise<any[]>;
}

interface CachedQuiz {
  timestamp: number;
  contentHash: string;
  questions: any[];
  qualityLog?: any;
}

const slideQuizCache = new Map<string, CachedQuiz>();

function isSafeDocId(id: unknown): id is string {
  return typeof id === 'string' && id.trim().length > 0 && id.trim().length <= 128 && !id.includes('/');
}

function validateNoBodyIdentitySpoofing(
  body: Record<string, any> | undefined,
  ctx: VerifiedCallerContext
): { ok: true } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: true };

  const uidCandidates = [body.studentUid, body.uid];
  for (const rawUid of uidCandidates) {
    if (typeof rawUid === 'string' && rawUid.trim().length > 0) {
      if (rawUid.trim() !== ctx.uid) {
        return {
          ok: false,
          error: 'Identity spoofing rejected: request UID does not match authenticated user.',
        };
      }
    }
  }

  if (typeof body.studentId === 'string' && body.studentId.trim().length > 0) {
    const cleanId = body.studentId.trim();
    const matchesUid = cleanId === ctx.uid;
    const matchesEmail = Boolean(ctx.email && cleanId.toLowerCase() === ctx.email);
    if (!matchesUid && !matchesEmail) {
      return {
        ok: false,
        error: 'Identity spoofing rejected: request studentId does not match authenticated user.',
      };
    }
  }

  const emailCandidates = [body.studentEmail, body.userEmail];
  for (const rawEmail of emailCandidates) {
    if (typeof rawEmail === 'string' && rawEmail.trim().length > 0) {
      const cleanEmail = rawEmail.trim().toLowerCase();
      if (cleanEmail.includes('@') && (!ctx.email || cleanEmail !== ctx.email)) {
        return {
          ok: false,
          error: 'Identity spoofing rejected: request email does not match authenticated user.',
        };
      }
    }
  }

  if (typeof body.userRole === 'string' && body.userRole.trim().length > 0) {
    const claimedRole = body.userRole.trim().toLowerCase();
    if ((claimedRole === 'admin' || claimedRole === 'super_admin') && !isAdmin(ctx)) {
      return {
        ok: false,
        error: 'Role escalation rejected: caller does not hold Admin privileges.',
      };
    }
    if (claimedRole === 'uploader' && !isAdmin(ctx) && !isActiveUploader(ctx)) {
      return {
        ok: false,
        error: 'Role escalation rejected: caller does not hold active Uploader privileges.',
      };
    }
  }

  return { ok: true };
}

function getFirestoreDatabaseSegment(): string {
  const rawDb = (firebaseConfig.firestoreDatabaseId || '').trim();
  return rawDb && rawDb !== '(default)' ? rawDb : '(default)';
}

function fromFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return String(val.stringValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('arrayValue' in val) {
    const arr = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return arr.map((item: any) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const fields = val.mapValue?.fields || {};
    const obj: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      obj[k] = fromFirestoreValue(v);
    }
    return obj;
  }
  return undefined;
}

function parseRestFields(fields: Record<string, any> | undefined): Record<string, any> {
  const out: Record<string, any> = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

async function runRestFieldQuery(
  collectionId: string,
  fieldPath: string,
  value: string,
  idToken: string
): Promise<Array<Record<string, any>>> {
  const projectId = encodeURIComponent((firebaseConfig.projectId || '').trim());
  const dbId = encodeURIComponent(getFirestoreDatabaseSegment());
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents:runQuery`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath },
            op: 'EQUAL',
            value: { stringValue: value },
          },
        },
        limit: 50,
      },
    }),
  });
  if (!res.ok) return [];
  const rows = (await res.json().catch(() => [])) as Array<{ document?: { name?: string; fields?: Record<string, any> } }>;
  return rows
    .filter((row) => Boolean(row.document?.fields))
    .map((row) => ({
      ...parseRestFields(row.document?.fields),
      _id: String(row.document?.name || '').split('/').pop() || '',
    }));
}

async function defaultGetCourseDoc(
  courseId: string,
  idToken: string,
  getClientDb: () => Firestore
): Promise<{ exists: boolean; data: Record<string, any> | null }> {
  const adminDb = getAdminFirestorePrepared();
  if (adminDb) {
    try {
      const snap = await adminDb.collection('courses').doc(courseId).get();
      return {
        exists: snap.exists,
        data: snap.exists ? ((snap.data() as Record<string, any>) || null) : null,
      };
    } catch {
      // Fallback below
    }
  }

  try {
    const projectId = encodeURIComponent((firebaseConfig.projectId || '').trim());
    const dbId = encodeURIComponent(getFirestoreDatabaseSegment());
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${dbId}/documents/courses/${encodeURIComponent(courseId)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: idToken ? { Authorization: `Bearer ${idToken}` } : {},
    });
    if (res.status === 404) return { exists: false, data: null };
    if (res.ok) {
      const json: any = await res.json().catch(() => null);
      if (json?.fields) {
        return { exists: true, data: parseRestFields(json.fields) };
      }
    }
  } catch {
    // Fallback below
  }

  const courseRef = doc(getClientDb(), 'courses', courseId);
  const courseSnap = await getDoc(courseRef);
  return {
    exists: courseSnap.exists(),
    data: courseSnap.exists() ? ((courseSnap.data() as Record<string, any>) || null) : null,
  };
}

async function defaultQueryStudentCourseAccessDocs(
  params: { uid: string; email: string; courseId: string; idToken: string },
  getClientDb: () => Firestore
): Promise<Array<Record<string, any>>> {
  const { uid, email, courseId, idToken } = params;
  const adminDb = getAdminFirestorePrepared();
  const docs: Array<Record<string, any>> = [];

  if (adminDb) {
    try {
      if (uid) {
        const [ca1, caUser1, enr1, enrUser1] = await Promise.all([
          adminDb.collection('courseAccess').where('studentUid', '==', uid).where('courseId', '==', courseId).get(),
          adminDb.collection('courseAccess').where('userId', '==', uid).where('courseId', '==', courseId).get(),
          adminDb.collection('enrollments').where('studentUid', '==', uid).where('courseId', '==', courseId).get(),
          adminDb.collection('enrollments').where('userId', '==', uid).where('courseId', '==', courseId).get(),
        ]);
        for (const snap of [ca1, caUser1, enr1, enrUser1]) {
          snap.forEach((d) => docs.push({ ...(d.data() as Record<string, any>), _id: d.id }));
        }
      }
      if (email) {
        const caEmail = await adminDb
          .collection('courseAccess')
          .where('studentEmail', '==', email)
          .where('courseId', '==', courseId)
          .get();
        caEmail.forEach((d) => docs.push({ ...(d.data() as Record<string, any>), _id: d.id }));
      }
      return docs;
    } catch {
      // Fall back to caller-authenticated Firestore REST
    }
  }

  if (idToken && uid) {
    const [caUid, caUser, enrUid, enrUser] = await Promise.all([
      runRestFieldQuery('courseAccess', 'studentUid', uid, idToken),
      runRestFieldQuery('courseAccess', 'userId', uid, idToken),
      runRestFieldQuery('enrollments', 'studentUid', uid, idToken),
      runRestFieldQuery('enrollments', 'userId', uid, idToken),
    ]);
    for (const row of [...caUid, ...caUser, ...enrUid, ...enrUser]) {
      if (String(row.courseId || '').trim() === courseId) {
        docs.push(row);
      }
    }
    return docs;
  }

  // Last-resort client DB read (may require rules when signed in)
  try {
    if (uid) {
      const q1 = query(
        collection(getClientDb(), 'courseAccess'),
        where('studentUid', '==', uid),
        where('courseId', '==', courseId)
      );
      const snap1 = await getDocs(q1);
      snap1.forEach((d) => docs.push({ ...(d.data() as Record<string, any>), _id: d.id }));
    }
  } catch {
    // Fail closed
  }
  return docs;
}

// Resolve Google Drive, Google Docs/Slides, and direct links into downloadable URLs
export function resolveDownloadableSlideUrl(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();

  if (trimmed.includes('drive.google.com') || trimmed.includes('docs.google.com/file')) {
    const fileIdMatch =
      trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
      trimmed.match(/\/open\?[^#]*[?&]id=([a-zA-Z0-9_-]+)/) ||
      trimmed.match(/\/uc\?[^#]*[?&]id=([a-zA-Z0-9_-]+)/) ||
      trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);

    if (fileIdMatch && fileIdMatch[1]) {
      return `https://drive.google.com/uc?export=download&id=${fileIdMatch[1]}&confirm=t`;
    }
  }

  if (trimmed.includes('docs.google.com/presentation')) {
    const presMatch =
      trimmed.match(/\/presentation\/d\/([a-zA-Z0-9_-]+)/) ||
      trimmed.match(/\/presentation\/d\/e\/([a-zA-Z0-9_-]+)/);
    if (presMatch && presMatch[1]) {
      return `https://docs.google.com/presentation/d/${presMatch[1]}/export/pdf`;
    }
  }

  if (trimmed.includes('docs.google.com/document')) {
    const docMatch = trimmed.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
    if (docMatch && docMatch[1]) {
      return `https://docs.google.com/document/d/${docMatch[1]}/export?format=pdf`;
    }
  }

  if (trimmed.includes('docs.google.com/spreadsheets')) {
    const sheetMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (sheetMatch && sheetMatch[1]) {
      return `https://docs.google.com/spreadsheets/d/${sheetMatch[1]}/export?format=pdf`;
    }
  }

  return trimmed;
}

function detectMimeType(buffer: Buffer, declaredContentType?: string | null, originalUrl?: string): string {
  if (!buffer || buffer.length < 4) return 'application/octet-stream';

  if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) return 'application/pdf';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buffer.length >= 6 && buffer.toString('ascii', 0, 3) === 'GIF') return 'image/gif';

  if (declaredContentType) {
    const ct = declaredContentType.toLowerCase();
    if (ct.includes('application/pdf')) return 'application/pdf';
    if (ct.includes('image/jpeg') || ct.includes('image/jpg')) return 'image/jpeg';
    if (ct.includes('image/png')) return 'image/png';
    if (ct.includes('image/webp')) return 'image/webp';
    if (ct.includes('image/gif')) return 'image/gif';
  }

  if (originalUrl) {
    const cleanUrl = originalUrl.split('?')[0].toLowerCase();
    if (cleanUrl.endsWith('.pdf')) return 'application/pdf';
    if (cleanUrl.endsWith('.jpg') || cleanUrl.endsWith('.jpeg')) return 'image/jpeg';
    if (cleanUrl.endsWith('.png')) return 'image/png';
    if (cleanUrl.endsWith('.webp')) return 'image/webp';
    if (cleanUrl.endsWith('.gif')) return 'image/gif';
  }

  return 'application/pdf';
}

async function fetchWithValidatedRedirects(
  initialUrl: string,
  init: RequestInit,
  fetchImpl: typeof fetch
): Promise<globalThis.Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop < 5; hop++) {
    const check = validateSlideUrl(currentUrl);
    if (!check.ok || !check.parsed) {
      throw new Error(check.error || 'Unsafe redirect destination.');
    }
    await assertSafePublicDestination(check.parsed);

    const response = await fetchImpl(currentUrl, {
      ...init,
      redirect: 'manual',
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return response;
      }
      const nextParsed = new URL(location, check.parsed);
      currentUrl = nextParsed.toString();
      continue;
    }

    return response;
  }

  throw new Error('Too many redirects while fetching slide URL.');
}

async function defaultFetchSlideContent(
  rawUrl: string,
  fetchImpl: typeof fetch
): Promise<SlideBinaryData> {
  const urlValidation = validateSlideUrl(rawUrl);
  if (!urlValidation.ok) {
    throw new Error(`Unsafe or invalid slide URL: ${urlValidation.error || 'Invalid URL'}`);
  }

  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:([^;]+);base64,(.+)$/);
    if (match) {
      const mimeType = match[1];
      const buffer = Buffer.from(match[2], 'base64');
      return { buffer, mimeType, base64: match[2] };
    }
    throw new Error('Invalid slide data URL.');
  }

  const downloadUrl = resolveDownloadableSlideUrl(trimmed);
  const downloadValidation = validateSlideUrl(downloadUrl);
  if (!downloadValidation.ok || !downloadValidation.parsed) {
    throw new Error(`Unsafe download slide URL: ${downloadValidation.error || 'Invalid URL'}`);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);

  try {
    const response = await fetchWithValidatedRedirects(
      downloadUrl,
      {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'application/pdf,image/png,image/jpeg,image/webp,image/*,*/*',
        },
      },
      fetchImpl
    );

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(`HTTP Error ${response.status}: ${response.statusText}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.length < 20) {
      throw new Error('Retrieved slide file is empty or too small');
    }

    const contentType = response.headers.get('content-type');
    const mimeType = detectMimeType(buffer, contentType, trimmed);

    if (
      buffer.length > 20 &&
      (buffer.toString('utf8', 0, 15).toLowerCase().includes('<!doctype html') ||
        buffer.toString('utf8', 0, 15).toLowerCase().includes('<html'))
    ) {
      if (trimmed.includes('drive.google.com')) {
        const fileIdMatch =
          trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
        if (fileIdMatch && fileIdMatch[1]) {
          const thumbUrl = `https://lh3.googleusercontent.com/d/${fileIdMatch[1]}`;
          const thumbRes = await fetchWithValidatedRedirects(thumbUrl, {}, fetchImpl);
          if (thumbRes.ok) {
            const thumbBuf = Buffer.from(await thumbRes.arrayBuffer());
            if (thumbBuf.length > 100) {
              const thumbMime = detectMimeType(thumbBuf, thumbRes.headers.get('content-type'), thumbUrl);
              return {
                buffer: thumbBuf,
                mimeType: thumbMime,
                base64: thumbBuf.toString('base64'),
              };
            }
          }
        }
      }
      throw new Error('Slide URL returned an HTML page instead of a document or image file');
    }

    const supportedMimes = [
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/bmp',
    ];
    if (!supportedMimes.includes(mimeType)) {
      throw new Error(`Unsupported slide mime type: ${mimeType}`);
    }

    return {
      buffer,
      mimeType,
      base64: buffer.toString('base64'),
    };
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

async function defaultGenerateSlideQuestions(args: {
  slideData: SlideBinaryData;
  targetCount: number;
}): Promise<any[]> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY configuration is missing or invalid.');
  }

  const { slideData, targetCount } = args;
  const { GoogleGenAI, Type } = await import('@google/genai');
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const promptText = `
You are a master academic examiner and university professor.
Carefully review and analyze the visual, document, and text content of the provided class lecture slide(s) / document.
Your task is to generate up to ${targetCount} high-quality, academic Multiple Choice Questions (MCQs) in Bengali (বাংলা) strictly based ONLY on the actual educational content clearly presented in these slides.

STRICT MANDATORY RULES & CONSTRAINTS:

1. ABSOLUTE BAN ON METADATA & ADMINISTRATIVE QUESTIONS:
   - NEVER generate questions about the course name, subject name, chapter name, lecture title, teacher/instructor name, slide number, page number, file name, upload date, or any course administrative details.
   - NEVER ask questions like: "এই কোর্সটির নাম কি?", "কোন অধ্যায়ে এটি অন্তর্ভুক্ত?", "লেকচার নম্বর কত?", "শিক্ষকের নাম কি?", "এই স্লাইডটি কার?", "কোন স্লাইডে এটি আছে?".
   - Metadata may ONLY be used internally by you to locate content. It MUST NEVER become the subject of a quiz question.

2. QUESTIONS MUST TEST ACTUAL LESSON CONCEPTS:
   - Generate questions testing:
     * Core academic concepts & scientific definitions taught in the slide
     * Scientific laws, rules, principles, subatomic/biological/chemical structures
     * Formula applications, calculations, and mathematical derivations shown
     * Cause and effect relationships between concepts taught
     * Conceptual scenarios and comparisons between ideas in the slide
     * Diagrams, circuit labels, graphs, tables, and handwritten formulas

3. STRICT SOURCE TRUTH:
   - Use ONLY information that is explicitly presented in the slide content.
   - Do NOT use outside/general textbook knowledge not shown in the slide.
   - If handwritten text, formula, or diagram is present, transcribe and analyze its educational meaning.

4. QUESTION QUALITY & FORMAT:
   - Every question must be a real academic/exam MCQ in Bengali (বাংলা).
   - Exactly 4 options per question.
   - Exactly 1 correct option index (0, 1, 2, or 3).
   - A clear, step-by-step educational explanation/solution in Bengali.
   - Prioritize conceptual understanding over word-for-word rote memorization.
   - Avoid duplicate or repetitive questions.
   - If the slide content is limited and cannot produce ${targetCount} valid questions without inventing fake topics, generate ONLY the maximum valid educational questions supported. Quality > Quantity.
`;

  const candidateModels = [
    'gemini-flash-latest',
    'gemini-3.1-flash-lite',
    'gemini-3.1-pro-preview',
    'gemini-3.8-flash',
  ];

  let response: any = null;
  let lastError: any = null;
  const delay = (ms: number) => new Promise((res) => setTimeout(res, ms));

  for (const modelName of candidateModels) {
    let retries = 0;
    const maxRetries = 2;

    while (retries <= maxRetries) {
      try {
        response = await ai.models.generateContent({
          model: modelName,
          contents: [
            {
              inlineData: {
                mimeType: slideData.mimeType,
                data: slideData.base64,
              },
            },
            { text: promptText },
          ],
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              description: 'List of educational MCQs generated from the lecture slide',
              items: {
                type: Type.OBJECT,
                properties: {
                  question: { type: Type.STRING, description: 'Educational question text in Bengali' },
                  options: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Array of exactly 4 options in Bengali',
                  },
                  correctAnswer: {
                    type: Type.INTEGER,
                    description: '0-based index of correct option (0, 1, 2, 3)',
                  },
                  explanation: {
                    type: Type.STRING,
                    description: 'Step-by-step explanation in Bengali grounded in slide content',
                  },
                },
                required: ['question', 'options', 'correctAnswer', 'explanation'],
              },
            },
          },
        });
        if (response && response.text) break;
        break;
      } catch (modelErr: any) {
        lastError = modelErr;
        const status = modelErr?.status || modelErr?.response?.status;
        if (status === 429) break;
        if (status === 503 && retries < maxRetries) {
          retries++;
          await delay(1000 * retries);
          continue;
        }
        break;
      }
    }
    if (response && response.text) break;
  }

  if (!response || !response.text) {
    throw new Error(lastError?.message || 'Slide analysis failed');
  }

  const parsedQuestions = JSON.parse(response.text);
  if (!Array.isArray(parsedQuestions)) {
    throw new Error('Invalid AI question payload.');
  }
  return parsedQuestions;
}

export function createSecureCourseAndQuizRouter(deps: SecureCourseQuizDeps): Router {
  const router = express.Router();
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const resolveCaller = deps.resolveCaller || ((req: Request) => verifyBearerAndResolveRole(req));
  const getCourseDoc =
    deps.getCourseDoc || ((courseId: string, idToken: string) => defaultGetCourseDoc(courseId, idToken, deps.getClientDb));
  const queryStudentAccessDocs =
    deps.queryStudentCourseAccessDocs ||
    ((params: { uid: string; email: string; courseId: string; idToken: string }) =>
      defaultQueryStudentCourseAccessDocs(params, deps.getClientDb));

  const updateCourseSubjects =
    deps.updateCourseSubjects ||
    (async (courseId: string, subjects: any[], updatedAt: string, idToken: string) => {
      const adminDb = getAdminFirestorePrepared();
      if (adminDb) {
        try {
          await adminDb.collection('courses').doc(courseId).update({ subjects, updatedAt });
          return;
        } catch {
          // Fall back to caller-authenticated Firestore REST update
        }
      }
      await mcqFsUpdateDoc(`courses/${courseId}`, { subjects, updatedAt }, idToken);
    });

  const fetchSlideContentFn =
    deps.fetchSlideContentFn || ((rawUrl: string) => defaultFetchSlideContent(rawUrl, fetchImpl));
  const generateSlideQuestionsFn = deps.generateSlideQuestionsFn || defaultGenerateSlideQuestions;

  async function verifyCourseQuizAccessAndHierarchy(params: {
    ctx: VerifiedCallerContext;
    courseId: string;
    subjectId: string;
    chapterId?: string | null;
    lectureId?: string | null;
    requireContentManager?: boolean;
  }): Promise<
    | { authorized: true; courseData: Record<string, any>; lectureData: any }
    | { authorized: false; status: 400 | 403 | 404; error: string }
  > {
    const { ctx, courseId, subjectId, chapterId, lectureId, requireContentManager } = params;

    if (!isSafeDocId(courseId) || !isSafeDocId(subjectId)) {
      return {
        authorized: false,
        status: 400,
        error: 'Invalid or missing courseId or subjectId.',
      };
    }

    const callerIsAdmin = isAdmin(ctx);
    const callerIsActiveUploader = isActiveUploader(ctx);

    if (requireContentManager) {
      const permitted =
        callerIsAdmin || (callerIsActiveUploader && uploaderCanManageCourseQuizzes(ctx, courseId));
      if (!permitted) {
        return {
          authorized: false,
          status: 403,
          error: 'Admin or authorized Uploader quiz-management permission required.',
        };
      }
    } else if (callerIsAdmin) {
      // Authorized via Admin role
    } else if (callerIsActiveUploader) {
      if (!uploaderCanManageCourseQuizzes(ctx, courseId)) {
        return {
          authorized: false,
          status: 403,
          error: 'Uploader does not have quiz permission for this course.',
        };
      }
    } else {
      // Standard Student (or inactive Uploader without active privileges): must have active non-expired enrollment
      if (ctx.uploader && !ctx.uploader.active) {
        return {
          authorized: false,
          status: 403,
          error: 'Inactive Uploader accounts are not permitted.',
        };
      }

      let isEnrolled = false;
      let isExpired = false;
      try {
        const accessDocs = await queryStudentAccessDocs({
          uid: ctx.uid,
          email: ctx.email,
          courseId,
          idToken: ctx.idToken,
        });

        if (accessDocs.length > 0) {
          accessDocs.sort((a, b) => {
            const tA = new Date(a.updatedAt || a.grantedAt || a.createdAt || 0).getTime();
            const tB = new Date(b.updatedAt || b.grantedAt || b.createdAt || 0).getTime();
            return tB - tA;
          });
          const latest = accessDocs[0];
          const expTime = latest.expiresAt ? new Date(latest.expiresAt).getTime() : NaN;
          const hasExpiredDate = !Number.isNaN(expTime) && expTime <= Date.now();

          if (latest.status === 'revoked' || latest.status === 'inactive') {
            isEnrolled = false;
            isExpired = false;
          } else if (latest.status === 'expired' || hasExpiredDate) {
            isEnrolled = false;
            isExpired = true;
          } else if (latest.status === 'active') {
            isEnrolled = true;
            isExpired = false;
          }
        }
      } catch {
        // Fail closed
      }

      if (!isEnrolled || isExpired) {
        return {
          authorized: false,
          status: 403,
          error: isExpired
            ? 'আপনার এই কোর্সের অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে।'
            : 'আপনি এই কোর্সে এনরোল করেননি বা আপনার সক্রিয় অ্যাক্সেস নেই। কুইজে অংশ নিতে প্রথমে কোর্সে এনরোল করুন।',
        };
      }
    }

    // Verify Course -> Subject -> Chapter -> Lecture hierarchy
    const courseResult = await getCourseDoc(courseId, ctx.idToken);
    if (!courseResult.exists || !courseResult.data) {
      return { authorized: false, status: 404, error: 'The requested course does not exist.' };
    }

    const courseData = courseResult.data;
    const subjects = Array.isArray(courseData.subjects) ? courseData.subjects : [];
    const targetSubject = subjects.find((s: any) => s?.id === subjectId);
    if (!targetSubject) {
      return {
        authorized: false,
        status: 403,
        error: 'The requested subject does not belong to this course.',
      };
    }

    let foundChapter: any = null;
    if (chapterId && Array.isArray(targetSubject.chapters)) {
      foundChapter = targetSubject.chapters.find((ch: any) => ch?.id === chapterId);
      if (!foundChapter) {
        return {
          authorized: false,
          status: 403,
          error: 'The requested chapter does not belong to this subject.',
        };
      }
    }

    let foundLecture: any = null;
    if (lectureId) {
      if (foundChapter) {
        const chapterLectures = foundChapter.lectures || foundChapter.classes || [];
        foundLecture = chapterLectures.find((l: any) => l?.id === lectureId);
      } else {
        if (Array.isArray(targetSubject.classes)) {
          foundLecture = targetSubject.classes.find((l: any) => l?.id === lectureId);
        }
        if (!foundLecture && Array.isArray(targetSubject.chapters)) {
          for (const ch of targetSubject.chapters) {
            const chLecs = ch?.lectures || ch?.classes || [];
            const matched = chLecs.find((l: any) => l?.id === lectureId);
            if (matched) {
              foundLecture = matched;
              break;
            }
          }
        }
      }

      if (!foundLecture) {
        return {
          authorized: false,
          status: 403,
          error: 'The requested lecture does not belong to this subject/course.',
        };
      }
    }

    return {
      authorized: true,
      courseData,
      lectureData: foundLecture,
    };
  }

  // 1. Authenticated + SSRF-safe Video Duration Endpoint
  router.get('/video-duration', async (req: Request, res: Response) => {
    try {
      const auth = await resolveCaller(req);
      if (!auth.ok) {
        return res.status(401).json({
          success: false,
          durationSeconds: null,
          error: 'Authentication required.',
        });
      }

      const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
      const urlCheck = validateVideoDurationUrl(rawUrl);
      if (!urlCheck.ok) {
        return res.status(400).json({
          success: false,
          durationSeconds: null,
          error: urlCheck.error || 'Invalid video URL.',
        });
      }

      if (urlCheck.provider === 'youtube' && urlCheck.ytId) {
        const apiKey = process.env.YOUTUBE_API_KEY || process.env.GEMINI_API_KEY;
        if (apiKey && apiKey !== 'MY_GEMINI_API_KEY') {
          try {
            const ytApiUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
            ytApiUrl.searchParams.set('part', 'contentDetails');
            ytApiUrl.searchParams.set('id', urlCheck.ytId);
            ytApiUrl.searchParams.set('key', apiKey);
            await assertSafePublicDestination(ytApiUrl);
            const apiRes = await fetchImpl(ytApiUrl.toString());
            if (apiRes.ok) {
              const apiData = (await apiRes.json()) as any;
              if (apiData.items && apiData.items.length > 0) {
                const isoDuration = apiData.items[0].contentDetails?.duration;
                if (isoDuration) {
                  const matchIso = isoDuration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
                  if (matchIso) {
                    const totalSec =
                      Number(matchIso[1] || 0) * 3600 +
                      Number(matchIso[2] || 0) * 60 +
                      Number(matchIso[3] || 0);
                    if (totalSec > 0) {
                      return res.json({ success: true, durationSeconds: totalSec, source: 'youtube_api' });
                    }
                  }
                }
              }
            }
          } catch (e) {
            console.warn('[VideoDuration] YouTube API fetch notice:', e);
          }
        }

        try {
          const watchUrl = new URL(`https://www.youtube.com/watch?v=${urlCheck.ytId}`);
          await assertSafePublicDestination(watchUrl);
          const pageRes = await fetchImpl(watchUrl.toString(), {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Accept-Language': 'en-US,en;q=0.9',
            },
          });
          if (pageRes.ok) {
            const html = await pageRes.text();
            const lenMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
            if (lenMatch && lenMatch[1]) {
              const sec = parseInt(lenMatch[1], 10);
              if (!Number.isNaN(sec) && sec > 0) {
                return res.json({ success: true, durationSeconds: sec, source: 'youtube_html' });
              }
            }
            const approxMatch = html.match(/"approxDurationMs"\s*:\s*"(\d+)"/);
            if (approxMatch && approxMatch[1]) {
              const ms = parseInt(approxMatch[1], 10);
              if (!Number.isNaN(ms) && ms > 0) {
                return res.json({
                  success: true,
                  durationSeconds: Math.round(ms / 1000),
                  source: 'youtube_html_approx',
                });
              }
            }
            const itemPropMatch = html.match(/itemprop="duration"\s+content="([^"]+)"/);
            if (itemPropMatch && itemPropMatch[1]) {
              const matchIso = itemPropMatch[1].match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
              if (matchIso) {
                const totalSec =
                  Number(matchIso[1] || 0) * 3600 +
                  Number(matchIso[2] || 0) * 60 +
                  Number(matchIso[3] || 0);
                if (totalSec > 0) {
                  return res.json({ success: true, durationSeconds: totalSec, source: 'youtube_itemprop' });
                }
              }
            }
          }
        } catch (e) {
          console.warn('[VideoDuration] YouTube HTML fetch notice:', e);
        }
      }

      if (urlCheck.provider === 'vimeo' && urlCheck.normalizedUrl) {
        try {
          const oembedUrl = new URL(
            `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(urlCheck.normalizedUrl)}`
          );
          await assertSafePublicDestination(oembedUrl);
          const vimeoRes = await fetchImpl(oembedUrl.toString());
          if (vimeoRes.ok) {
            const vimeoData = (await vimeoRes.json()) as any;
            if (vimeoData.duration && typeof vimeoData.duration === 'number') {
              return res.json({
                success: true,
                durationSeconds: Math.round(vimeoData.duration),
                source: 'vimeo_oembed',
              });
            }
          }
        } catch (e) {
          console.warn('[VideoDuration] Vimeo fetch notice:', e);
        }
      }

      return res.json({ success: false, durationSeconds: null, error: 'Duration unavailable' });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        durationSeconds: null,
        error: err?.message || 'Server error',
      });
    }
  });

  // 2. Secured Course Lecture Duration Update Endpoint (Admin or permitted Uploader ONLY)
  router.post('/lectures/update-duration', async (req: Request, res: Response) => {
    try {
      const auth = await resolveCaller(req);
      if (!auth.ok) {
        return res.status(401).json({
          success: false,
          error: 'Authentication required.',
        });
      }

      const ctx = auth.context;
      const spoofCheck = validateNoBodyIdentitySpoofing(req.body, ctx);
      if (spoofCheck.ok === false) {
        const spoofErr = spoofCheck as { ok: false; error: string };
        return res.status(403).json({
          success: false,
          error: spoofErr.error,
        });
      }

      const rawCourseId = req.body?.courseId;
      const rawLectureId = req.body?.lectureId;
      const rawDurationSeconds = req.body?.durationSeconds;

      if (!isSafeDocId(rawCourseId) || !isSafeDocId(rawLectureId)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid or missing courseId or lectureId.',
        });
      }

      if (
        typeof rawDurationSeconds !== 'number' ||
        !Number.isFinite(rawDurationSeconds) ||
        rawDurationSeconds <= 0 ||
        rawDurationSeconds > 86400
      ) {
        return res.status(400).json({
          success: false,
          error: 'durationSeconds must be a valid positive number within bounds.',
        });
      }

      const courseId = rawCourseId.trim();
      const lectureId = rawLectureId.trim();
      const durationSeconds = Math.round(rawDurationSeconds);

      const permitted = isAdmin(ctx) || uploaderCanEditCourse(ctx, courseId);
      if (!permitted) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: Admin or course-edit Uploader permission required.',
        });
      }

      const courseSnap = await getCourseDoc(courseId, ctx.idToken);
      if (!courseSnap.exists || !courseSnap.data) {
        return res.status(404).json({ success: false, error: 'Course not found' });
      }

      let updated = false;
      const newSubjects = (courseSnap.data.subjects || []).map((sub: any) => {
        const newClasses = (sub.classes || []).map((cls: any) => {
          if (cls.id === lectureId) {
            updated = true;
            return {
              ...cls,
              durationSeconds,
              durationMinutes: Math.ceil(durationSeconds / 60),
            };
          }
          return cls;
        });
        const newChapters = (sub.chapters || []).map((ch: any) => {
          const newChClasses = (ch.classes || ch.lectures || []).map((cls: any) => {
            if (cls.id === lectureId) {
              updated = true;
              return {
                ...cls,
                durationSeconds,
                durationMinutes: Math.ceil(durationSeconds / 60),
              };
            }
            return cls;
          });
          return {
            ...ch,
            classes: newChClasses,
            lectures: newChClasses,
          };
        });
        return {
          ...sub,
          classes: newClasses,
          chapters: newChapters,
        };
      });

      if (!updated) {
        return res.status(404).json({ success: false, error: 'Lecture not found in course' });
      }

      await updateCourseSubjects(courseId, newSubjects, new Date().toISOString(), ctx.idToken);
      return res.json({ success: true, durationSeconds });
    } catch (err: any) {
      console.error('[API] Error updating lecture duration:', err);
      return res.status(500).json({ success: false, error: err?.message || 'Server error' });
    }
  });

  // 3. Secured Slide Quiz Generation Handler (used by student, admin, and on-demand endpoints)
  async function handleSlideQuizGeneration(
    req: Request,
    res: Response,
    options: { requireContentManager?: boolean } = {}
  ) {
    const auth = await resolveCaller(req);
    if (!auth.ok) {
      return res.status(401).json({
        success: false,
        authorized: false,
        error: 'Authentication required.',
        questions: [],
      });
    }

    const ctx = auth.context;
    const spoofCheck = validateNoBodyIdentitySpoofing(req.body, ctx);
    if (spoofCheck.ok === false) {
      const spoofErr = spoofCheck as { ok: false; error: string };
      return res.status(403).json({
        success: false,
        authorized: false,
        error: spoofErr.error,
        questions: [],
      });
    }

    const {
      courseId = '',
      subjectId = '',
      chapterId,
      lectureId,
      slideUrl,
      slideUrls,
      count,
      requestedQuestionCount,
    } = req.body || {};

    const authCheck = await verifyCourseQuizAccessAndHierarchy({
      ctx,
      courseId: String(courseId || '').trim(),
      subjectId: String(subjectId || '').trim(),
      chapterId: typeof chapterId === 'string' ? chapterId.trim() : null,
      lectureId: typeof lectureId === 'string' ? lectureId.trim() : null,
      requireContentManager: options.requireContentManager,
    });

    if (!authCheck.authorized) {
      const errRes = authCheck as { authorized: false; status: 400 | 403 | 404; error: string };
      return res.status(errRes.status).json({
        success: false,
        authorized: false,
        error: errRes.error,
        errorBn: errRes.error,
        questions: [],
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if ((!apiKey || apiKey === 'MY_GEMINI_API_KEY') && !deps.generateSlideQuestionsFn) {
      return res.status(400).json({
        error: 'GEMINI_API_KEY configuration is missing or invalid.',
      });
    }

    let targetSlideUrl = slideUrl;
    if (!targetSlideUrl && Array.isArray(slideUrls) && slideUrls.length > 0) {
      targetSlideUrl = slideUrls[0];
    }

    if (!targetSlideUrl || typeof targetSlideUrl !== 'string' || targetSlideUrl.trim().length === 0) {
      return res.status(400).json({
        error: 'এই lecture-এর slide পাওয়া যাচ্ছে না।',
        errorBn: 'এই lecture-এর slide পাওয়া যাচ্ছে না।',
        code: 'SLIDE_NOT_FOUND',
      });
    }

    const slideUrlValidation = validateSlideUrl(targetSlideUrl);
    if (!slideUrlValidation.ok) {
      return res.status(400).json({
        success: false,
        error: slideUrlValidation.error || 'Invalid slide URL.',
        code: 'INVALID_SLIDE_URL',
      });
    }

    const targetCount = Math.min(50, Math.max(1, Number(requestedQuestionCount || count) || 10));

    let slideData: SlideBinaryData;
    try {
      slideData = await fetchSlideContentFn(targetSlideUrl);
    } catch (fetchErr: any) {
      const msg = fetchErr?.message || '';
      if (msg.includes('Unsupported slide mime type')) {
        return res.status(415).json({
          error: 'এই slide format থেকে quiz তৈরি করা যাচ্ছে না।',
          errorBn: 'এই slide format থেকে quiz তৈরি করা যাচ্ছে না।',
          code: 'UNSUPPORTED_FORMAT',
          details: msg,
        });
      }
      if (msg.includes('Unsafe') || msg.includes('Blocked')) {
        return res.status(400).json({
          error: msg,
          code: 'INVALID_SLIDE_URL',
        });
      }
      return res.status(404).json({
        error: 'এই lecture-এর slide পাওয়া যাচ্ছে না।',
        errorBn: 'এই lecture-এর slide পাওয়া যাচ্ছে না।',
        code: 'SLIDE_FETCH_FAILED',
        details: msg,
      });
    }

    const contentHash = crypto.createHash('sha256').update(slideData.buffer).digest('hex').substring(0, 16);
    const cacheKey = `${String(lectureId || 'lec').trim()}_${contentHash}_${targetCount}`;

    const cached = slideQuizCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < 24 * 60 * 60 * 1000) {
      return res.json({
        success: true,
        questions: cached.questions,
        cached: true,
        slideMimeType: slideData.mimeType,
      });
    }

    try {
      const parsedQuestions = await generateSlideQuestionsFn({ slideData, targetCount });
      if (!Array.isArray(parsedQuestions) || parsedQuestions.length === 0) {
        return res.status(422).json({
          error: 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
          errorBn: 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
        });
      }

      const metadataKeywords = [
        'কোর্সের নাম', 'কোন কোর্স', 'which course', 'course name', 'course title',
        'বিষয়ের নাম', 'কোন বিষয়', 'which subject', 'subject name', 'subject title',
        'অধ্যায়ের নাম', 'কোন অধ্যায়', 'which chapter', 'chapter name', 'chapter number',
        'লেকচারের নাম', 'লেকচার নম্বর', 'কোন লেকচার', 'which lecture', 'lecture name', 'lecture title',
        'শিক্ষকের নাম', 'ইনস্ট্রাক্টর', 'ইন্সট্রাক্টর', 'teacher name', 'instructor name',
        'স্লাইড নম্বর', 'কত নম্বর স্লাইড', 'slide number', 'page number', 'file name', 'ফাইলের নাম',
        'আপলোড তারিখ', 'upload date', 'ভিডিও দৈর্ঘ্য', 'video length', 'pdf file',
      ];

      let metadataRejectedCount = 0;
      let contentInsufficientOrInvalidCount = 0;
      const validQuestions: any[] = [];
      const questionTextSet = new Set<string>();

      for (const q of parsedQuestions) {
        if (
          !q ||
          typeof q.question !== 'string' ||
          !q.question.trim() ||
          !Array.isArray(q.options) ||
          q.options.length !== 4 ||
          typeof q.correctAnswer !== 'number' ||
          q.correctAnswer < 0 ||
          q.correctAnswer > 3 ||
          !q.explanation ||
          typeof q.explanation !== 'string' ||
          !q.explanation.trim()
        ) {
          contentInsufficientOrInvalidCount++;
          continue;
        }

        const qText = q.question.trim();
        const qLower = qText.toLowerCase();
        if (metadataKeywords.some((keyword) => qLower.includes(keyword.toLowerCase()))) {
          metadataRejectedCount++;
          continue;
        }

        if (questionTextSet.has(qLower)) {
          contentInsufficientOrInvalidCount++;
          continue;
        }

        questionTextSet.add(qLower);
        validQuestions.push({
          ...q,
          question: qText,
          options: q.options.map((opt: any) => String(opt).trim()),
          explanation: q.explanation.trim(),
        });
      }

      const qualityLog = {
        rawGenerated: parsedQuestions.length,
        validQuestionsCount: validQuestions.length,
        metadataRejectedCount,
        contentInsufficientOrInvalidCount,
      };

      if (validQuestions.length === 0) {
        return res.status(422).json({
          error: 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
          errorBn: 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
          qualityLog,
        });
      }

      slideQuizCache.set(cacheKey, {
        timestamp: Date.now(),
        contentHash,
        questions: validQuestions,
        qualityLog,
      });

      return res.json({
        success: true,
        questions: validQuestions,
        cached: false,
        slideMimeType: slideData.mimeType,
        contentHash,
        qualityLog,
      });
    } catch (err: any) {
      console.error('[Slide AI Quiz Fatal Error]:', err);
      return res.status(422).json({
        error: 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
        errorBn: 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
        details: err?.message,
      });
    }
  }

  // 4. Secured Saved Quiz Questions Retrieval Endpoint
  router.post('/quiz/get-questions', async (req: Request, res: Response) => {
    const auth = await resolveCaller(req);
    if (!auth.ok) {
      return res.status(401).json({
        success: false,
        authorized: false,
        error: 'Authentication required.',
        questions: [],
      });
    }

    const ctx = auth.context;
    const spoofCheck = validateNoBodyIdentitySpoofing(req.body, ctx);
    if (spoofCheck.ok === false) {
      const spoofErr = spoofCheck as { ok: false; error: string };
      return res.status(403).json({
        success: false,
        authorized: false,
        error: spoofErr.error,
        questions: [],
      });
    }

    const { courseId = '', subjectId = '', chapterId, lectureId, count } = req.body || {};

    const authResult = await verifyCourseQuizAccessAndHierarchy({
      ctx,
      courseId: String(courseId || '').trim(),
      subjectId: String(subjectId || '').trim(),
      chapterId: typeof chapterId === 'string' ? chapterId.trim() : null,
      lectureId: typeof lectureId === 'string' ? lectureId.trim() : null,
    });

    if (!authResult.authorized) {
      const errRes = authResult as { authorized: false; status: 400 | 403 | 404; error: string };
      return res.status(errRes.status).json({
        success: false,
        authorized: false,
        error: errRes.error,
        questions: [],
      });
    }

    const trimmedLecId = String(lectureId || '').trim();
    const trimmedChId = String(chapterId || '').trim();
    const cleanCourseId = String(courseId || '').trim();
    const targetCount = Math.max(1, Number(count) || 10);

    try {
      const questionMap = new Map<string, any>();

      if (deps.queryQuizQuestions) {
        const docs = await deps.queryQuizQuestions({
          courseId: cleanCourseId,
          subjectId: String(subjectId || '').trim(),
          chapterId: trimmedChId,
          lectureId: trimmedLecId,
        });
        for (const entry of docs) {
          questionMap.set(entry.id, {
            ...entry.data,
            id: entry.id,
            questionId: entry.data.questionId || entry.id,
          });
        }
      } else if (trimmedLecId) {
        const q = query(
          collection(deps.getClientDb(), 'quizQuestions'),
          where('lectureId', '==', trimmedLecId)
        );
        const snapshot = await getDocs(q);
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          if (data && data.lectureId && data.lectureId.trim() === trimmedLecId) {
            const id = docSnap.id || data.id || data.questionId;
            questionMap.set(id, { ...data, id, questionId: data.questionId || id });
          }
        });
      } else if (trimmedChId) {
        const rawDocsMap = new Map<string, { id: string; data: any }>();
        const queries = [
          query(collection(deps.getClientDb(), 'quizQuestions'), where('chapterId', '==', trimmedChId)),
        ];
        if (cleanCourseId) {
          queries.push(
            query(collection(deps.getClientDb(), 'quizQuestions'), where('courseId', '==', cleanCourseId))
          );
        }
        const snapshots = await Promise.allSettled(queries.map((q) => getDocs(q)));
        snapshots.forEach((snapResult) => {
          if (snapResult.status === 'fulfilled') {
            snapResult.value.forEach((docSnap) => {
              rawDocsMap.set(docSnap.id, { id: docSnap.id, data: docSnap.data() });
            });
          }
        });

        rawDocsMap.forEach((entry) => {
          const raw = entry.data;
          if (!raw) return;
          const qId = String(entry.id || raw.id || raw.questionId || raw.question_id || '').trim();
          const dCourseId = String(raw.courseId || raw.course_id || raw.courseID || raw.crsId || '').trim();
          const dChId = String(raw.chapterId || raw.chapter_id || raw.chapterID || raw.chapId || '').trim();
          const dSubId = String(raw.subjectId || raw.subject_id || raw.subjectID || raw.subId || '').trim();
          const qText = String(raw.question || raw.questionText || raw.text || raw.title || '').trim();
          const status = raw.status === 'inactive' || raw.isActive === false ? 'inactive' : 'active';
          if (!qId || !qText) return;

          if ((!cleanCourseId || dCourseId === cleanCourseId) && dChId === trimmedChId) {
            questionMap.set(qId, {
              ...raw,
              id: qId,
              questionId: qId,
              courseId: dCourseId,
              subjectId: dSubId,
              chapterId: dChId,
              question: qText,
              status,
              isActive: status === 'active',
            });
          }
        });
      }

      const allQuestions = Array.from(questionMap.values());
      const shuffled = [...allQuestions].sort(() => 0.5 - Math.random());
      return res.json({
        success: true,
        authorized: true,
        totalAvailable: allQuestions.length,
        questions: shuffled.slice(0, targetCount),
      });
    } catch (err: any) {
      console.error('[Quiz API] Error querying quiz questions:', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to retrieve saved questions from database.',
        questions: [],
      });
    }
  });

  // 5. Quiz Generation Endpoints
  router.post('/quiz/generate-from-slide', (req, res) =>
    handleSlideQuizGeneration(req, res, { requireContentManager: false })
  );
  router.post('/admin/generate-quiz', (req, res) =>
    handleSlideQuizGeneration(req, res, { requireContentManager: true })
  );
  router.post('/student/generate-quiz', (req, res) =>
    handleSlideQuizGeneration(req, res, { requireContentManager: false })
  );
  router.post('/quiz/generate-on-demand', (req, res) =>
    handleSlideQuizGeneration(req, res, { requireContentManager: false })
  );

  return router;
}
