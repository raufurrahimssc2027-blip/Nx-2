import { ClassItem, QuizQuestion } from '../types';
import {
  addQuizQuestion,
  getQuizQuestionsByLecture,
  deleteQuizQuestionsByLecture,
} from './quizService';
import { getAndroidVersionHeaders } from './appUpdateService';
import { buildApiUrl } from './apiConfig';
import { auth } from './firebase';

async function getAuthenticatedQuizHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch (err) {
    console.warn('[Quiz AI] Unable to acquire Firebase ID token:', err);
  }
  return headers;
}


export interface LectureQuizStatus {
  status: 'idle' | 'preparing' | 'ready' | 'failed';
  count: number;
  slideUrl?: string;
  contentHash?: string;
  error?: string;
  lastUpdated?: string;
}

// In-memory status store and event listeners for real-time reactivity
const statusMemoryCache = new Map<string, LectureQuizStatus>();
const statusListeners = new Set<(lectureId: string, status: LectureQuizStatus) => void>();

/**
 * Resilient fetch helper with retries and timeout for API endpoints
 */
async function safeFetchWithRetry(
  url: string,
  options: RequestInit,
  retries = 2,
  timeoutMs = 70000
): Promise<Response> {
  let lastError: any = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      if (attempt > 0) {
        console.log(`[Quiz AI Request Retry] Attempt ${attempt + 1}/${retries + 1} for ${url}...`);
        await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
      }

      const res = await fetch(url, {
        ...options,
        headers: {
          ...getAndroidVersionHeaders(),
          ...(options.headers || {}),
        },
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      return res;
    } catch (err: any) {
      clearTimeout(timeoutId);
      lastError = err;
      console.warn(`[Quiz AI Fetch Attempt ${attempt + 1} Failed]:`, err?.message || err);
    }
  }

  if (lastError?.name === 'AbortError') {
    throw new Error('কুইজ প্রসেসিং এ প্রত্যাশার চেয়ে বেশি সময় লেগেছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
  }

  throw new Error('সার্ভারের সাথে সংযোগ স্থাপন করা সম্ভব হয়নি। অনুগ্রহ করে আপনার ইন্টারনেট কানেকশন চেক করুন।');
}

/**
 * Subscribe to lecture quiz generation status updates across components.
 */
export function subscribeToLectureQuizStatus(
  listener: (lectureId: string, status: LectureQuizStatus) => void
): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

/**
 * Notify all subscribed components of a status change.
 */
function notifyStatusListeners(lectureId: string, status: LectureQuizStatus) {
  statusMemoryCache.set(lectureId, status);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = JSON.parse(localStorage.getItem('nexora_lecture_quiz_statuses') || '{}');
      stored[lectureId] = status;
      localStorage.setItem('nexora_lecture_quiz_statuses', JSON.stringify(stored));
    }
  } catch {}

  statusListeners.forEach((fn) => {
    try {
      fn(lectureId, status);
    } catch (e) {}
  });
}

/**
 * Get current quiz generation status for a lecture.
 */
export function getLectureQuizStatus(lectureId: string): LectureQuizStatus {
  if (!lectureId) return { status: 'idle', count: 0 };
  if (statusMemoryCache.has(lectureId)) {
    return statusMemoryCache.get(lectureId)!;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = JSON.parse(localStorage.getItem('nexora_lecture_quiz_statuses') || '{}');
      if (stored[lectureId]) {
        statusMemoryCache.set(lectureId, stored[lectureId]);
        return stored[lectureId];
      }
    }
  } catch {}
  return { status: 'idle', count: 0 };
}

/**
 * Sync status from Firestore if not in memory.
 */
export async function syncLectureQuizStatus(
  courseId: string,
  subjectId: string,
  lecture: ClassItem
): Promise<LectureQuizStatus> {
  if (!lecture || !lecture.id) return { status: 'idle', count: 0 };
  const current = getLectureQuizStatus(lecture.id);
  if (current.status === 'preparing') return current;

  const slideUrl = extractLectureSlideLink(lecture);
  try {
    const existing = await getQuizQuestionsByLecture(courseId, subjectId, lecture.id);
    if (existing.length > 0) {
      const status: LectureQuizStatus = {
        status: 'ready',
        count: existing.length,
        slideUrl: slideUrl || undefined,
        lastUpdated: new Date().toISOString(),
      };
      notifyStatusListeners(lecture.id, status);
      return status;
    }
  } catch (e) {}

  const idleStatus: LectureQuizStatus = {
    status: 'idle',
    count: 0,
    slideUrl: slideUrl || undefined,
  };
  return idleStatus;
}

/**
 * Extracts and detects the real slide / document URL from a lecture object.
 * Checks all possible slide properties in the Nexora data schema.
 */
export function extractLectureSlideLink(lecture: ClassItem | any): string | null {
  if (!lecture) return null;

  // 1. Direct slide object
  if (lecture.slide && typeof lecture.slide === 'object') {
    const url = lecture.slide.url || lecture.slide.slideUrl || lecture.slide.embedUrl;
    if (typeof url === 'string' && url.trim().length > 0) {
      const trimmed = url.trim();
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:')) {
        return trimmed;
      }
    }
  }

  // 2. slides array
  if (Array.isArray(lecture.slides) && lecture.slides.length > 0) {
    for (const s of lecture.slides) {
      if (s && typeof s === 'object') {
        const url = s.url || s.slideUrl || s.embedUrl;
        if (typeof url === 'string' && url.trim().length > 0) {
          const trimmed = url.trim();
          if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:')) {
            return trimmed;
          }
        }
      }
    }
  }

  // 3. Direct lecture-level slide/document properties
  const directSlideFields = [
    lecture.slideUrl,
    lecture.slideLink,
    lecture.pdfUrl,
    lecture.documentUrl,
    lecture.attachmentUrl,
    lecture.notesUrl,
    lecture.noteUrl,
  ];
  for (const field of directSlideFields) {
    if (typeof field === 'string' && field.trim().length > 0) {
      const trimmed = field.trim();
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:')) {
        return trimmed;
      }
    }
  }

  // 4. In sources array (looking for PDF, slide, Google Drive, image)
  if (Array.isArray(lecture.sources)) {
    for (const src of lecture.sources) {
      if (src && typeof src.url === 'string' && src.url.trim().length > 0) {
        const u = src.url.trim();
        const type = (src.type || '').toLowerCase();
        if (
          type === 'pdf' ||
          type === 'slide' ||
          type === 'document' ||
          type === 'image' ||
          type === 'note' ||
          u.includes('drive.google.com') ||
          u.includes('docs.google.com') ||
          u.match(/\.(pdf|png|jpg|jpeg|webp|gif)($|\?)/i)
        ) {
          return u;
        }
      }
    }
  }

  return null;
}

/**
 * Extracts and detects the real video / YouTube URL from a lecture object (for backwards compatibility).
 */
export function extractLectureVideoUrl(lecture: ClassItem | any): string | null {
  if (!lecture) return null;

  const directFields = [
    lecture.videoUrl,
    lecture.youtubeUrl,
    lecture.sourceUrl,
    lecture.url,
    lecture.liveStreamUrl,
  ];

  for (const field of directFields) {
    if (typeof field === 'string' && field.trim().length > 0) {
      const trimmed = field.trim();
      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        return trimmed;
      }
    }
  }

  if (Array.isArray(lecture.sources)) {
    for (const src of lecture.sources) {
      if (src && typeof src.url === 'string' && src.url.trim().length > 0) {
        const trimmed = src.url.trim();
        if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
          return trimmed;
        }
      }
    }
  }

  return null;
}

export interface QuizAiGenerationParams {
  courseId: string;
  courseTitle?: string;
  subjectId: string;
  subjectTitle?: string;
  chapterId?: string;
  chapterTitle?: string;
  lecture: ClassItem;
  count: number;
  createdBy: string;
}

export interface QuizAiGenerationResult {
  success: boolean;
  generatedCount: number;
  savedCount: number;
  skippedCount: number;
  error?: string;
  qualityLog?: {
    rawGenerated: number;
    validQuestionsCount: number;
    metadataRejectedCount: number;
    contentInsufficientOrInvalidCount: number;
  };
}

/**
 * Admin AI Quiz generator: Sends the selected lecture's slide URL to Gemini
 * for real slide document/vision analysis, validates returned MCQs, and saves to database.
 */
export async function generateAndSaveLectureQuiz(
  params: QuizAiGenerationParams
): Promise<QuizAiGenerationResult> {
  const {
    courseId,
    subjectId,
    chapterId,
    lecture,
    count,
    createdBy,
  } = params;

  // 1. Extract slide URL
  const slideUrl = extractLectureSlideLink(lecture);
  if (!slideUrl) {
    console.warn('[AI Quiz Slide] No slide found in lecture:', lecture.id);
    return {
      success: false,
      generatedCount: 0,
      savedCount: 0,
      skippedCount: 0,
      error: 'এই lecture-এর slide পাওয়া যাচ্ছে না।',
    };
  }

  console.log('[AI Quiz Slide] Admin generating quiz from slide:', {
    lectureId: lecture.id,
    slideUrl,
    count,
  });

  // 2. Call backend server endpoint
  try {
    const apiUrl = buildApiUrl('/api/quiz/generate-from-slide');
    const headers = await getAuthenticatedQuizHeaders();
    const res = await safeFetchWithRetry(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        courseId: courseId.trim(),
        subjectId: subjectId.trim(),
        chapterId: (chapterId || lecture.chapterId || '').trim(),
        lectureId: lecture.id.trim(),
        slideUrl,
        count,
        requestedQuestionCount: count,
      }),
    });

    const data = await res.json();
    if (!res.ok || !data.success || !Array.isArray(data.questions)) {
      console.error('[AI Quiz Slide] Backend error:', data);
      return {
        success: false,
        generatedCount: 0,
        savedCount: 0,
        skippedCount: 0,
        error: data.errorBn || data.error || 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
      };
    }

    const rawQuestions = data.questions;
    console.log('[AI Quiz Slide] AI questions returned from slide:', rawQuestions.length);

    // 3. Fetch existing questions for duplicate protection
    const existingQuestions = await getQuizQuestionsByLecture(courseId, subjectId, lecture.id);
    const existingTextSet = new Set(
      existingQuestions.map((q) => q.question.trim().toLowerCase())
    );

    let savedCount = 0;
    let skippedCount = 0;
    let lastSaveError: string | undefined;

    // 4. Strict Validation and Save Loop
    for (const rawQ of rawQuestions) {
      if (!Array.isArray(rawQ.options) || rawQ.options.length !== 4) {
        skippedCount++;
        continue;
      }

      if (
        typeof rawQ.correctAnswer !== 'number' ||
        rawQ.correctAnswer < 0 ||
        rawQ.correctAnswer > 3
      ) {
        skippedCount++;
        continue;
      }

      if (
        !rawQ.question ||
        typeof rawQ.question !== 'string' ||
        !rawQ.question.trim() ||
        !rawQ.explanation ||
        typeof rawQ.explanation !== 'string' ||
        !rawQ.explanation.trim()
      ) {
        skippedCount++;
        continue;
      }

      const qTextClean = rawQ.question.trim();
      const qTextLower = qTextClean.toLowerCase();

      if (existingTextSet.has(qTextLower)) {
        skippedCount++;
        continue;
      }

      const newQuestionPayload = {
        courseId: courseId.trim(),
        subjectId: subjectId.trim(),
        lectureId: lecture.id.trim(),
        chapterId: (chapterId || lecture.chapterId || '').trim(),
        question: qTextClean,
        options: rawQ.options.map((opt: any) => String(opt).trim()),
        correctAnswer: rawQ.correctAnswer,
        explanation: rawQ.explanation.trim(),
        createdBy: createdBy || 'Admin',
      };

      const saveResult = await addQuizQuestion(newQuestionPayload);
      if (saveResult.success) {
        savedCount++;
        existingTextSet.add(qTextLower);
      } else {
        skippedCount++;
        lastSaveError = saveResult.error;
        console.error('[AI Quiz Slide] Failed to save question:', saveResult.error);
      }
    }

    console.log('[AI Quiz Slide] Questions saved:', savedCount, 'Skipped:', skippedCount);

    if (savedCount === 0 && skippedCount > 0) {
      return {
        success: false,
        generatedCount: rawQuestions.length,
        savedCount: 0,
        skippedCount,
        error: lastSaveError || 'তৈরি করা প্রশ্নগুলো পূর্বে রেকর্ড করা ছিল অথবা ভ্যালিডেশন ব্যর্থ হয়েছে।',
        qualityLog: data.qualityLog,
      };
    }

    return {
      success: true,
      generatedCount: rawQuestions.length,
      savedCount,
      skippedCount,
      qualityLog: data.qualityLog,
    };
  } catch (err: any) {
    console.error('[AI Quiz Slide Fatal Error]:', err);
    return {
      success: false,
      generatedCount: 0,
      savedCount: 0,
      skippedCount: 0,
      error: err?.message || 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
    };
  }
}

export interface OnDemandQuizParams {
  courseId: string;
  courseTitle?: string;
  subjectId: string;
  subjectTitle?: string;
  chapterId?: string;
  chapterTitle?: string;
  lecture: ClassItem;
  count: number;
  userEmail?: string;
  timeLimitMinutes?: number;
}

export interface OnDemandQuizResult {
  success: boolean;
  questions: QuizQuestion[];
  error?: string;
  cached?: boolean;
  qualityLog?: {
    rawGenerated: number;
    validQuestionsCount: number;
    metadataRejectedCount: number;
    contentInsufficientOrInvalidCount: number;
  };
}

/**
 * Student On-Demand Slide AI Quiz Generator:
 * Sends the actual lecture slide link to Gemini vision and document understanding.
 * Returns valid educational MCQs directly grounded strictly in the slide's visual notes & formulas.
 */
export async function generateOnDemandQuizQuestions(
  params: OnDemandQuizParams
): Promise<OnDemandQuizResult> {
  const {
    courseId,
    subjectId,
    chapterId,
    lecture,
    count,
    userEmail,
  } = params;

  // 1. Extract slide link
  const slideUrl = extractLectureSlideLink(lecture);
  if (!slideUrl) {
    console.warn('[OnDemandSlideQuiz] No slide link found for lecture:', lecture.id);
    return {
      success: false,
      questions: [],
      error: 'এই lecture-এর slide পাওয়া যাচ্ছে না।',
    };
  }

  const targetCount = Math.min(50, Math.max(1, count));

  console.log('[OnDemandSlideQuiz] Requesting Slide-Based AI Quiz:', {
    lectureId: lecture.id,
    slideUrl,
    targetCount,
  });

  // 2. Check if Firestore question bank already has questions for this lecture
  let existingBank: QuizQuestion[] = [];
  try {
    existingBank = await getQuizQuestionsByLecture(courseId, subjectId, lecture.id);
    if (existingBank && existingBank.length >= targetCount) {
      console.log(`[OnDemandSlideQuiz] Found ${existingBank.length} existing questions in bank. Serving directly.`);
      const shuffled = [...existingBank].sort(() => 0.5 - Math.random());
      return {
        success: true,
        questions: shuffled.slice(0, targetCount),
        cached: true,
      };
    }
  } catch (dbErr) {
    console.warn('[OnDemandSlideQuiz] Note checking existing bank:', dbErr);
  }

  // 3. Request fresh AI generation via server API
  try {
    const apiUrl = buildApiUrl('/api/quiz/generate-from-slide');
    const headers = await getAuthenticatedQuizHeaders();

    const res = await safeFetchWithRetry(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        courseId: courseId.trim(),
        subjectId: subjectId.trim(),
        chapterId: (chapterId || lecture.chapterId || '').trim(),
        lectureId: lecture.id.trim(),
        slideUrl,
        count: targetCount,
        requestedQuestionCount: targetCount,
      }),
    });

    let data: any = {};
    try {
      data = await res.json();
    } catch (parseErr) {
      data = {};
    }

    if (!res.ok || !data.success || !Array.isArray(data.questions)) {
      // If server returned an error but we have some existing questions in DB, fallback to those
      if (existingBank && existingBank.length > 0) {
        console.log(`[OnDemandSlideQuiz] API error, falling back to ${existingBank.length} existing questions.`);
        const shuffled = [...existingBank].sort(() => 0.5 - Math.random());
        return {
          success: true,
          questions: shuffled.slice(0, targetCount),
          cached: true,
        };
      }

      return {
        success: false,
        questions: [],
        error: data.errorBn || data.error || 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
      };
    }

    const rawQuestions = data.questions;
    const generatedQuestions: QuizQuestion[] = [];
    const timestamp = new Date().toISOString();

    for (let i = 0; i < rawQuestions.length; i++) {
      const rawQ = rawQuestions[i];

      // Validate options (exactly 4)
      if (!Array.isArray(rawQ.options) || rawQ.options.length !== 4) continue;
      // Validate correct answer index (0..3)
      if (
        typeof rawQ.correctAnswer !== 'number' ||
        rawQ.correctAnswer < 0 ||
        rawQ.correctAnswer > 3
      ) {
        continue;
      }
      // Validate question & explanation
      if (
        !rawQ.question ||
        typeof rawQ.question !== 'string' ||
        !rawQ.question.trim() ||
        !rawQ.explanation ||
        typeof rawQ.explanation !== 'string' ||
        !rawQ.explanation.trim()
      ) {
        continue;
      }

      const qItem: QuizQuestion = {
        id: `gen_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 7)}`,
        questionId: `gen_${Date.now()}_${i}`,
        courseId: courseId.trim(),
        subjectId: subjectId.trim(),
        chapterId: (chapterId || lecture.chapterId || '').trim(),
        lectureId: lecture.id.trim(),
        question: rawQ.question.trim(),
        options: rawQ.options.map((opt: any) => String(opt).trim()),
        correctAnswer: rawQ.correctAnswer,
        explanation: rawQ.explanation.trim(),
        createdBy: userEmail || 'AI Slide Quiz Generator',
        createdAt: timestamp,
      };

      generatedQuestions.push(qItem);

      // Save asynchronously in background for student history review
      addQuizQuestion(qItem).catch((err) => {
        console.warn('[OnDemandSlideQuiz] Background question save note:', err);
      });
    }

    if (generatedQuestions.length === 0) {
      if (existingBank && existingBank.length > 0) {
        return {
          success: true,
          questions: existingBank.slice(0, targetCount),
          cached: true,
        };
      }

      return {
        success: false,
        questions: [],
        error: 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
      };
    }

    return {
      success: true,
      questions: generatedQuestions,
      cached: Boolean(data.cached),
    };
  } catch (err: any) {
    console.error('[OnDemandSlideQuiz] Error:', err);

    // If fetch failed (e.g. network glitch) but existing bank has questions, return existing bank
    if (existingBank && existingBank.length > 0) {
      console.log(`[OnDemandSlideQuiz] Network error, falling back to ${existingBank.length} existing bank questions.`);
      const shuffled = [...existingBank].sort(() => 0.5 - Math.random());
      return {
        success: true,
        questions: shuffled.slice(0, targetCount),
        cached: true,
      };
    }

    return {
      success: false,
      questions: [],
      error: err?.name === 'AbortError'
        ? 'স্লাইড বিশ্লেষণে বেশি সময় লেগেছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।'
        : (err?.message || 'AI প্রশ্ন তৈরিতে একটি ত্রুটি ঘটেছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।'),
    };
  }
}

export interface AutoQuizTriggerParams {
  courseId: string;
  subjectId: string;
  chapterId?: string;
  lecture: ClassItem;
  adminEmail?: string;
  force?: boolean;
  onStatusChange?: (status: LectureQuizStatus) => void;
}

/**
 * AUTOMATIC BACKGROUND GENERATOR:
 * Whenever an ADMIN creates a NEW lecture/class and saves it successfully,
 * automatically start generating a 50-question MCQ bank from the lecture slide in the background.
 *
 * Non-blocking, duplicate-protected, with real-time status reporting.
 */
export async function triggerAutomaticLectureQuizGeneration(
  params: AutoQuizTriggerParams
): Promise<{ success: boolean; count: number; error?: string }> {
  const { courseId, subjectId, chapterId, lecture, adminEmail, force, onStatusChange } = params;
  if (!lecture || !lecture.id) {
    return { success: false, count: 0, error: 'Invalid lecture' };
  }

  const lectureId = lecture.id;

  const updateStatus = (status: LectureQuizStatus) => {
    notifyStatusListeners(lectureId, status);
    if (onStatusChange) {
      try {
        onStatusChange(status);
      } catch (e) {}
    }
  };

  // 1. Detect slide link from the lecture
  const slideUrl = extractLectureSlideLink(lecture);
  if (!slideUrl) {
    console.warn(`[Auto AI Quiz] Lecture ${lectureId} has no slide. Skipping AI generation.`);
    const failedStatus: LectureQuizStatus = {
      status: 'failed',
      count: 0,
      error: 'Slide source unavailable — Quiz generation failed.',
      lastUpdated: new Date().toISOString(),
    };
    updateStatus(failedStatus);
    return { success: false, count: 0, error: 'Slide source unavailable — Quiz generation failed.' };
  }

  // 2. Duplicate Protection: Check if 50 questions already exist for this lecture
  if (!force) {
    try {
      const existing = await getQuizQuestionsByLecture(courseId, subjectId, lectureId);
      if (existing.length >= 50) {
        console.log(`[Auto AI Quiz] Lecture ${lectureId} already has ${existing.length} questions in bank. Duplicate generation skipped.`);
        const readyStatus: LectureQuizStatus = {
          status: 'ready',
          count: existing.length,
          slideUrl,
          lastUpdated: new Date().toISOString(),
        };
        updateStatus(readyStatus);
        return { success: true, count: existing.length };
      }
    } catch (e) {
      console.warn('[Auto AI Quiz] Notice checking existing questions:', e);
    }
  }

  // 3. Mark state as "Preparing" immediately for UI indicators
  const preparingStatus: LectureQuizStatus = {
    status: 'preparing',
    count: 0,
    slideUrl,
    lastUpdated: new Date().toISOString(),
  };
  updateStatus(preparingStatus);

  console.log(`[Auto AI Quiz] Starting background 50-question MCQ generation for lecture: "${lecture.title || lectureId}" from slide: ${slideUrl}`);

  // 4. Request 50-question bank generation from Gemini multimodal endpoint
  try {
    const apiUrl = buildApiUrl('/api/quiz/generate-from-slide');
    const headers = await getAuthenticatedQuizHeaders();

    const res = await safeFetchWithRetry(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        courseId: courseId.trim(),
        subjectId: subjectId.trim(),
        chapterId: (chapterId || lecture.chapterId || '').trim(),
        lectureId: lectureId.trim(),
        slideUrl,
        count: 50,
        requestedQuestionCount: 50,
      }),
    });

    const data = await res.json();
    if (!res.ok || !data.success || !Array.isArray(data.questions) || data.questions.length === 0) {
      const errMsg = data.errorBn || data.error || 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।';
      const failedStatus: LectureQuizStatus = {
        status: 'failed',
        count: 0,
        slideUrl,
        error: errMsg,
        lastUpdated: new Date().toISOString(),
      };
      updateStatus(failedStatus);
      return { success: false, count: 0, error: errMsg };
    }

    const rawQuestions = data.questions;
    console.log(`[Auto AI Quiz] Received ${rawQuestions.length} raw questions from Gemini. Validating and saving to Firestore...`);

    // 5. Clean previous outdated questions for this lecture to ensure old and new versions are never mixed
    try {
      await deleteQuizQuestionsByLecture(lectureId);
    } catch (cleanErr) {
      console.warn('[Auto AI Quiz] Clean old questions notice:', cleanErr);
    }

    // 6. Save new 50 questions to Firestore
    let savedCount = 0;
    const timestamp = new Date().toISOString();

    for (let i = 0; i < rawQuestions.length; i++) {
      const q = rawQuestions[i];
      if (
        !q ||
        !q.question ||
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
        continue;
      }

      const qId = `q_auto_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 6)}`;
      const saveRes = await addQuizQuestion({
        id: qId,
        questionId: qId,
        courseId: courseId.trim(),
        subjectId: subjectId.trim(),
        chapterId: (chapterId || lecture.chapterId || '').trim(),
        lectureId: lectureId.trim(),
        question: q.question.trim(),
        options: q.options.map((opt: any) => String(opt).trim()),
        correctAnswer: q.correctAnswer,
        explanation: q.explanation.trim(),
        slideUrl,
        contentHash: data.contentHash || '',
        createdAt: timestamp,
        createdBy: adminEmail || 'AI Auto Generator',
      });

      if (saveRes.success) {
        savedCount++;
      }
    }

    if (savedCount === 0) {
      const failedStatus: LectureQuizStatus = {
        status: 'failed',
        count: 0,
        slideUrl,
        error: 'প্রশ্নগুলো ডাটাবেজে সংরক্ষণ করা সম্ভব হয়নি।',
        lastUpdated: new Date().toISOString(),
      };
      updateStatus(failedStatus);
      return { success: false, count: 0, error: 'Failed to save questions' };
    }

    const readyStatus: LectureQuizStatus = {
      status: 'ready',
      count: savedCount,
      slideUrl,
      contentHash: data.contentHash || '',
      lastUpdated: new Date().toISOString(),
    };
    updateStatus(readyStatus);
    console.log(`[Auto AI Quiz] Successfully generated and stored ${savedCount} questions for lecture "${lecture.title || lectureId}"`);
    return { success: true, count: savedCount };
  } catch (err: any) {
    console.error('[Auto AI Quiz Error]:', err);
    const failedStatus: LectureQuizStatus = {
      status: 'failed',
      count: 0,
      slideUrl,
      error: err?.message || 'AI কুইজ তৈরিতে ত্রুটি দেখা দিয়েছে।',
      lastUpdated: new Date().toISOString(),
    };
    updateStatus(failedStatus);
    return { success: false, count: 0, error: err?.message || 'Generation failed' };
  }
}
