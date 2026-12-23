export type AiMcqDetectedSourceKind =
  | 'google_slides'
  | 'google_docs'
  | 'google_drive_file'
  | 'direct_document_url';

export interface ParsedGoogleDriveSourceUrl {
  valid: boolean;
  sourceUrl: string;
  fileId: string | null;
  sourceKind: AiMcqDetectedSourceKind | null;
  canonicalKey?: string | null;
  error?: string;
}

export interface McqValidationOptions {
  minOptionsCount?: number;
  exactOptionsCount?: number;
  allowDefaultExplanation?: boolean;
  rejectMetadataQuestions?: boolean;
}

export interface ValidatedMcqCandidate {
  question: string;
  options: string[];
  correctAnswer: number;
  explanation: string;
  board?: string;
  year?: string;
  importance?: string;
}

export interface McqCandidateValidationResult {
  valid: boolean;
  reason?: string;
  sanitized?: ValidatedMcqCandidate;
}

export const CHAPTER_MCQ_TARGET = 100;
export const MIN_AI_MCQ_TARGET_COUNT = 50;
export const MAX_AI_MCQ_TARGET_COUNT = 100;
export const DEFAULT_AI_MCQ_TARGET_COUNT = 100;

const ALLOWED_DRIVE_INPUT_HOSTS = new Set([
  'drive.google.com',
  'docs.google.com',
  'drive.usercontent.google.com',
]);

const VIDEO_OR_NON_SLIDE_HOST_PATTERNS = [
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'vimeo.com',
  'player.vimeo.com',
  'mediadelivery.net',
  'vidinfra.com',
  't.me',
  'telegram.me',
  'facebook.com',
  'fb.watch',
  'zoom.us',
];

const PRIVATE_OR_LOCAL_HOSTS = [
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '169.254.169.254',
  'metadata.google.internal',
];

const METADATA_QUESTION_KEYWORDS = [
  'কোর্সের নাম',
  'কোন কোর্স',
  'which course',
  'course name',
  'course title',
  'বিষয়ের নাম',
  'বিষয়ের নাম',
  'কোন বিষয়',
  'কোন বিষয়',
  'which subject',
  'subject name',
  'subject title',
  'অধ্যায়ের নাম',
  'অধ্যায়ের নাম',
  'কোন অধ্যায়',
  'কোন অধ্যায়',
  'which chapter',
  'chapter name',
  'chapter number',
  'লেকচারের নাম',
  'লেকচার নম্বর',
  'কোন লেকচার',
  'which lecture',
  'lecture name',
  'lecture title',
  'শিক্ষকের নাম',
  'ইনস্ট্রাক্টর',
  'ইন্সট্রাক্টর',
  'teacher name',
  'instructor name',
  'স্লাইড নম্বর',
  'কত নম্বর স্লাইড',
  'কোন স্লাইডে',
  'slide number',
  'page number',
  'file name',
  'ফাইলের নাম',
  'আপলোড তারিখ',
  'upload date',
  'pdf file',
];

/**
 * Normalizes text for robust catalog matching and deduplication across frontend & backend.
 */
export function normalizeMcqText(text: string): string {
  if (!text || typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\u0980-\u09FF\s]/g, '') // preserve English & Bengali letters/digits/spaces
    .replace(/\s+/g, ' ');
}

/**
 * Generates an identical deterministic SHA-256 hex content hash in both Browser and Node.js.
 */
export async function generateContentHash(question: string, options: string[]): Promise<string> {
  const cleanQ = normalizeMcqText(question);
  const cleanOpts = (options || []).map((o) => normalizeMcqText(o)).sort().join('|');
  const raw = `${cleanQ}::${cleanOpts}`;

  try {
    const subtle = globalThis?.crypto?.subtle;
    if (subtle) {
      const msgUint8 = new TextEncoder().encode(raw);
      const hashBuffer = await subtle.digest('SHA-256', msgUint8);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fallback below if WebCrypto subtle is unavailable in a restricted runtime
  }

  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    const char = raw.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return `hash_${Math.abs(hash).toString(16)}_${raw.length}`;
}

export async function generateDeterministicKeyHash(input: string): Promise<string> {
  const clean = String(input || '').trim();
  try {
    const subtle = globalThis?.crypto?.subtle;
    if (subtle) {
      const msgUint8 = new TextEncoder().encode(clean);
      const hashBuffer = await subtle.digest('SHA-256', msgUint8);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {}
  let h = 0;
  for (let i = 0; i < clean.length; i++) {
    h = (h << 5) - h + clean.charCodeAt(i);
    h |= 0;
  }
  return `k_${Math.abs(h).toString(16)}_${clean.length}`;
}

export function clampAiMcqTargetCount(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_AI_MCQ_TARGET_COUNT;
  const rounded = Math.round(num);
  if (rounded < MIN_AI_MCQ_TARGET_COUNT) return MIN_AI_MCQ_TARGET_COUNT;
  if (rounded > MAX_AI_MCQ_TARGET_COUNT) return MAX_AI_MCQ_TARGET_COUNT;
  return rounded;
}

export function isValidAiMcqTargetCount(raw: unknown): boolean {
  const num = Number(raw);
  return (
    Number.isInteger(num) &&
    num >= MIN_AI_MCQ_TARGET_COUNT &&
    num <= MAX_AI_MCQ_TARGET_COUNT
  );
}

export function clampAutoMcqChapterGapTarget(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return CHAPTER_MCQ_TARGET;
  const rounded = Math.round(num);
  if (rounded < 1) return 1;
  if (rounded > CHAPTER_MCQ_TARGET) return CHAPTER_MCQ_TARGET;
  return rounded;
}

export function isValidAutoMcqTargetCount(raw: unknown): boolean {
  const num = Number(raw);
  return Number.isInteger(num) && num >= 1 && num <= CHAPTER_MCQ_TARGET;
}

export function isVideoOrUnsupportedSlideUrl(rawUrl: string): boolean {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim().toLowerCase() : '';
  if (!trimmed) return true;
  if (/\.(mp4|m3u8|webm|mov|mkv|avi|mp3|wav)($|\?|#)/i.test(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      VIDEO_OR_NON_SLIDE_HOST_PATTERNS.some(
        (p) => host === p || host.endsWith(`.${p}`)
      )
    ) {
      return true;
    }
    if (
      PRIVATE_OR_LOCAL_HOSTS.some((p) => host === p || host.endsWith(`.${p}`)) ||
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * Validates any lecture slide URL (Google Drive/Docs/Slides OR safe HTTPS Firebase Storage / PDF / image URLs)
 * while strictly blocking non-HTTPS, video links, and internal/private hosts.
 */
export function parseAndValidateLectureSlideSourceUrl(
  rawUrl: string,
  options?: { allowDirectPdfOrStorageUrl?: boolean }
): ParsedGoogleDriveSourceUrl {
  const driveResult = parseAndValidateGoogleDriveSourceUrl(rawUrl);
  if (driveResult.valid && driveResult.fileId) {
    return {
      ...driveResult,
      canonicalKey: `gdrive_${driveResult.fileId}`,
    };
  }

  if (!options?.allowDirectPdfOrStorageUrl) {
    return driveResult;
  }

  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return driveResult;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return driveResult;
  }

  if (parsed.protocol !== 'https:' || isVideoOrUnsupportedSlideUrl(trimmed)) {
    return driveResult;
  }

  const host = parsed.hostname.toLowerCase();
  const pathLower = parsed.pathname.toLowerCase();
  const isFirebaseStorage =
    host === 'firebasestorage.googleapis.com' ||
    host === 'storage.googleapis.com' ||
    host.endsWith('.firebasestorage.app');
  const isDirectDocOrImage = /\.(pdf|png|jpg|jpeg|webp|gif|txt)$/i.test(pathLower);

  if (!isFirebaseStorage && !isDirectDocOrImage) {
    return driveResult;
  }

  // Build deterministic alphanumeric safe ID from URL
  let hashNum = 2166136261;
  for (let i = 0; i < trimmed.length; i++) {
    hashNum ^= trimmed.charCodeAt(i);
    hashNum = Math.imul(hashNum, 16777619);
  }
  const safeId = `url_${(hashNum >>> 0).toString(16)}_${trimmed.length}`;
  return {
    valid: true,
    sourceUrl: trimmed,
    fileId: safeId,
    sourceKind: 'direct_document_url',
    canonicalKey: safeId,
  };
}

/**
 * Strictly validates Google Drive / Google Slides / Google Docs HTTPS URLs and extracts the File ID.
 */
export function parseAndValidateGoogleDriveSourceUrl(rawUrl: string): ParsedGoogleDriveSourceUrl {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    return {
      valid: false,
      sourceUrl: '',
      fileId: null,
      sourceKind: null,
      error: 'Google Drive, Slides, Docs, or PDF URL is required.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      sourceUrl: trimmed,
      fileId: null,
      sourceKind: null,
      error: 'Invalid URL format. Please paste a full https://drive.google.com/... or https://docs.google.com/... link.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      sourceUrl: trimmed,
      fileId: null,
      sourceKind: null,
      error: 'Only HTTPS Google Drive / Docs / Slides links are permitted.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_DRIVE_INPUT_HOSTS.has(host)) {
    return {
      valid: false,
      sourceUrl: trimmed,
      fileId: null,
      sourceKind: null,
      error: 'Only official Google Drive or Google Docs/Slides links (drive.google.com / docs.google.com) are allowed.',
    };
  }

  // Determine source kind
  let sourceKind: AiMcqDetectedSourceKind = 'google_drive_file';
  if (host === 'docs.google.com') {
    if (parsed.pathname.includes('/presentation/')) {
      sourceKind = 'google_slides';
    } else if (parsed.pathname.includes('/document/')) {
      sourceKind = 'google_docs';
    }
  }

  // Extract File ID safely (avoid matching /d/e/ published token as raw file id unless explicitly matched)
  let fileId: string | null = null;
  const idParam = parsed.searchParams.get('id');
  if (idParam && /^[a-zA-Z0-9_-]{10,120}$/.test(idParam.trim())) {
    fileId = idParam.trim();
  }

  if (!fileId) {
    const pathMatch =
      parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,120})/) ||
      parsed.pathname.match(/\/presentation\/d\/(?!e\/)([a-zA-Z0-9_-]{10,120})/) ||
      parsed.pathname.match(/\/document\/d\/(?!e\/)([a-zA-Z0-9_-]{10,120})/) ||
      parsed.pathname.match(/\/d\/(?!e\/)([a-zA-Z0-9_-]{10,120})/);

    if (pathMatch && pathMatch[1]) {
      fileId = pathMatch[1];
    }
  }

  if (!fileId) {
    return {
      valid: false,
      sourceUrl: trimmed,
      fileId: null,
      sourceKind,
      error:
        'Could not extract a valid Google Drive File ID. Use a standard share link such as https://drive.google.com/file/d/FILE_ID/view or https://docs.google.com/presentation/d/FILE_ID/edit.',
    };
  }

  return {
    valid: true,
    sourceUrl: trimmed,
    fileId,
    sourceKind,
  };
}

/**
 * Shared MCQ candidate validator used across BOTH JSON imports and Gemini AI generation.
 */
export function validateMcqQuestionCandidate(
  raw: any,
  opts: McqValidationOptions = {}
): McqCandidateValidationResult {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: 'Invalid object format.' };
  }

  const minOptions = opts.minOptionsCount ?? 2;
  const exactOptions = opts.exactOptionsCount;
  const allowDefaultExplanation = opts.allowDefaultExplanation ?? false;
  const rejectMetadata = opts.rejectMetadataQuestions ?? false;

  const questionText = String(raw.question || raw.text || raw.title || '').trim();
  if (!questionText || questionText.length < 4) {
    return { valid: false, reason: 'Missing or too short question text.' };
  }

  if (rejectMetadata) {
    const qLower = questionText.toLowerCase();
    const hitKeyword = METADATA_QUESTION_KEYWORDS.find((kw) => qLower.includes(kw.toLowerCase()));
    if (hitKeyword) {
      return { valid: false, reason: `Rejected administrative/metadata question ("${hitKeyword}").` };
    }
  }

  let options: string[] = [];
  if (Array.isArray(raw.options)) {
    options = raw.options.map((o: any) => String(o ?? '').trim());
  } else if (raw.options && typeof raw.options === 'object') {
    options = Object.values(raw.options).map((o: any) => String(o ?? '').trim());
  }

  if (exactOptions !== undefined && options.length !== exactOptions) {
    return {
      valid: false,
      reason: `Question must have exactly ${exactOptions} options (found ${options.length}).`,
    };
  }

  if (options.length < minOptions || options.some((o) => !o)) {
    return {
      valid: false,
      reason: `Question must have at least ${minOptions} non-empty options.`,
    };
  }

  // Ensure options inside the same question are distinct after normalization
  const normalizedOptionSet = new Set(options.map((o) => normalizeMcqText(o)).filter(Boolean));
  if (normalizedOptionSet.size < options.length) {
    return {
      valid: false,
      reason: 'Question contains duplicate or empty normalized options.',
    };
  }

  let correctAnswer = -1;
  if (typeof raw.correctAnswer === 'number' && Number.isInteger(raw.correctAnswer)) {
    correctAnswer = raw.correctAnswer;
  } else if (typeof raw.correctAnswer === 'string') {
    const trimmedAns = raw.correctAnswer.trim();
    const parsed = parseInt(trimmedAns, 10);
    if (!Number.isNaN(parsed) && String(parsed) === trimmedAns) {
      correctAnswer = parsed;
    } else {
      const letterIdx = ['a', 'b', 'c', 'd'].indexOf(trimmedAns.toLowerCase());
      if (letterIdx >= 0) {
        correctAnswer = letterIdx;
      } else {
        const bnLetterIdx = ['ক', 'খ', 'গ', 'ঘ'].indexOf(trimmedAns);
        if (bnLetterIdx >= 0) correctAnswer = bnLetterIdx;
      }
    }
  }

  if (correctAnswer < 0 || correctAnswer >= options.length) {
    return {
      valid: false,
      reason: `Invalid correctAnswer index (${correctAnswer}) for ${options.length} options.`,
    };
  }

  const rawExp = String(raw.explanation ?? raw.solution ?? '').trim();
  const explanation = rawExp || (allowDefaultExplanation ? 'ব্যাখ্যা প্রদান করা হয়নি।' : '');
  if (!explanation) {
    return { valid: false, reason: 'Missing required explanation/solution.' };
  }

  const board = String(raw.board || raw.boardName || '').trim() || undefined;
  const year = String(raw.year || raw.examYear || '').trim() || undefined;
  const importance = String(raw.importance || '').trim() || undefined;

  return {
    valid: true,
    sanitized: {
      question: questionText,
      options,
      correctAnswer,
      explanation,
      board,
      year,
      importance,
    },
  };
}
