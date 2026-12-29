import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import {
  CentralMcqQuestion,
  ChapterQuizSettings,
  Course,
  CourseMcqLink,
  McqChapter,
  McqSubject,
  QuizAttempt,
  QuizQuestion,
  QuizQuestionValidationResult,
} from '../types';
import { verifyStudentCourseAccess } from './courseAccessService';
import { buildApiUrl } from './apiConfig';
import { normalizeMcqText } from './centralMcqValidation';
import { resolveGlobalMappingForCourseChapter } from './courseMcqLinkService';
import { getCachedViewDataSync, hasCachedViewDataSync, setCachedViewData } from './appViewCache';

/**
 * FIRESTORE COLLECTION NAME FOR QUIZ QUESTIONS & ATTEMPTS
 */
export const QUIZ_QUESTIONS_COLLECTION = 'quizQuestions';
export const QUIZ_ATTEMPTS_COLLECTION = 'quizAttempts';
export const CHAPTER_QUIZ_SETTINGS_COLLECTION = 'chapterQuizSettings';
const CENTRAL_MCQ_BANK_COLLECTION = 'centralMcqBank';
const COURSE_MCQ_LINKS_COLLECTION = 'courseMcqLinks';
const MCQ_SUBJECTS_COLLECTION = 'mcqSubjects';
const MCQ_CHAPTERS_COLLECTION = 'mcqChapters';

/**
 * Validates that a quiz question conforms to the mandatory hierarchy & required fields:
 * Hierarchy: Course -> Subject -> Chapter -> Quiz
 * - courseId, subjectId, and chapterId are strictly mandatory.
 * - lectureId is optional for backwards compatibility with legacy lecture quizzes.
 * - question, options (min 2), correctAnswer (valid index), explanation are required.
 */
export function validateQuizQuestion(question: Partial<QuizQuestion>): QuizQuestionValidationResult {
  if (!question.courseId || typeof question.courseId !== 'string' || !question.courseId.trim()) {
    return { isValid: false, error: 'Course ID (courseId) is mandatory for every quiz question.' };
  }
  if (!question.subjectId || typeof question.subjectId !== 'string' || !question.subjectId.trim()) {
    return { isValid: false, error: 'Subject ID (subjectId) is mandatory for every quiz question.' };
  }
  if (!question.chapterId || typeof question.chapterId !== 'string' || !question.chapterId.trim()) {
    return { isValid: false, error: 'Chapter ID (chapterId) is mandatory. Every quiz question must belong to a chapter.' };
  }
  if (!question.question || typeof question.question !== 'string' || !question.question.trim()) {
    return { isValid: false, error: 'Question text is mandatory.' };
  }
  if (!Array.isArray(question.options) || question.options.length < 2) {
    return { isValid: false, error: 'Quiz question must have at least 2 options.' };
  }
  if (question.options.some((opt) => typeof opt !== 'string' || !opt.trim())) {
    return { isValid: false, error: 'All quiz question options must be non-empty strings.' };
  }
  const isDraftMissingAnswer =
    question.correctAnswer === null &&
    (question.status === 'inactive' || question.isActive === false || question.answerMissing === true);
  if (
    !isDraftMissingAnswer &&
    (typeof question.correctAnswer !== 'number' ||
      question.correctAnswer < 0 ||
      question.correctAnswer >= question.options.length)
  ) {
    return { isValid: false, error: 'Correct answer must be a valid option index (A-D) for active questions.' };
  }
  if (question.explanation !== undefined && typeof question.explanation !== 'string') {
    return { isValid: false, error: 'Explanation must be a string.' };
  }

  return { isValid: true };
}

/**
 * Helper to normalize any raw Firestore quiz question document into a valid QuizQuestion.
 * Robust across camelCase, snake_case, legacy lecture-level MCQs, and nullable answers.
 */
export function normalizeQuizQuestionDoc(raw: any, docId: string): QuizQuestion | null {
  if (!raw || typeof raw !== 'object') return null;

  const id = String(docId || raw.id || raw.questionId || raw.question_id || '').trim();
  if (!id) return null;

  const rawCourseId = String(raw.courseId || raw.course_id || raw.courseID || raw.crsId || '').trim();
  const rawSubjectId = String(raw.subjectId || raw.subject_id || raw.subjectID || raw.subId || '').trim();
  const rawChapterId = String(raw.chapterId || raw.chapter_id || raw.chapterID || raw.chapId || '').trim();
  const rawLectureId = String(raw.lectureId || raw.lecture_id || raw.lectureID || raw.lecId || '').trim();

  const questionText = String(raw.question || raw.questionText || raw.text || raw.title || '').trim();
  if (!questionText) return null;

  let options: string[] = [];
  if (Array.isArray(raw.options)) {
    options = raw.options.map((o: any) => String(o || '').trim());
  } else if (raw.options && typeof raw.options === 'object') {
    const oObj = raw.options as Record<string, any>;
    if ('A' in oObj || 'a' in oObj) {
      options = [
        String(oObj.A ?? oObj.a ?? '').trim(),
        String(oObj.B ?? oObj.b ?? '').trim(),
        String(oObj.C ?? oObj.c ?? '').trim(),
        String(oObj.D ?? oObj.d ?? '').trim(),
      ];
    } else {
      options = Object.values(oObj).map((o: any) => String(o || '').trim());
    }
  }

  let correctAnswer: number | null = null;
  if (raw.correctAnswer === null || raw.answerMissing === true) {
    correctAnswer = null;
  } else if (typeof raw.correctAnswer === 'number' && raw.correctAnswer >= 0 && raw.correctAnswer <= 3) {
    correctAnswer = raw.correctAnswer;
  } else if (typeof raw.correctAnswer === 'string' && raw.correctAnswer.trim()) {
    const parsed = parseInt(raw.correctAnswer, 10);
    if (!isNaN(parsed) && parsed >= 0 && parsed <= 3) {
      correctAnswer = parsed;
    } else {
      const letterIdx = ['a', 'b', 'c', 'd'].indexOf(raw.correctAnswer.toLowerCase().trim());
      if (letterIdx >= 0) correctAnswer = letterIdx;
    }
  }

  const rawExp = raw.explanation ?? raw.solution ?? raw.explanationBn ?? '';
  const explanation = typeof rawExp === 'string' ? rawExp.trim() : '';
  const answerMissing = correctAnswer === null;
  const status: 'active' | 'inactive' =
    answerMissing || raw.status === 'inactive' || raw.isActive === false ? 'inactive' : 'active';
  const isActive = status === 'active';

  return {
    ...raw,
    id,
    questionId: raw.questionId ? String(raw.questionId).trim() : id,
    externalQuestionId: raw.externalQuestionId ? String(raw.externalQuestionId).trim() : undefined,
    courseId: rawCourseId,
    subjectId: rawSubjectId,
    chapterId: rawChapterId,
    lectureId: rawLectureId,
    question: questionText,
    options,
    correctAnswer,
    answerMissing,
    explanation,
    status,
    isActive,
    createdAt: raw.createdAt || new Date().toISOString(),
    createdBy: raw.createdBy || '',
  };
}

export interface QuizDiagnosisResult {
  hasDiagnosis: boolean;
  reason: 'MATCH_FOUND' | 'COURSE_ID_MISMATCH' | 'CHAPTER_ID_MISMATCH' | 'ALL_INACTIVE' | 'NO_MCQS_EXIST' | 'INVALID_PARAMS';
  message: string;
  courseQuestionsCount: number;
  chapterQuestionsCount: number;
  existingChaptersInCourse: string[];
  existingCoursesForChapter: string[];
}

export function mapCentralMcqToQuizQuestion(
  central: CentralMcqQuestion,
  context: { courseId: string; subjectId: string; chapterId: string }
): QuizQuestion {
  const isInactive = central.status === 'inactive';
  return {
    id: central.id || central.questionId,
    questionId: central.questionId || central.id,
    courseId: context.courseId,
    subjectId: context.subjectId,
    chapterId: context.chapterId,
    question: central.question,
    options: Array.isArray(central.options) ? [...central.options] : [],
    correctAnswer: central.correctAnswer,
    explanation: central.explanation || 'সঠিক উত্তর চিহ্নিত করা হয়েছে।',
    board: central.board || undefined,
    year: central.year || undefined,
    importance: central.importance || undefined,
    globalSubjectId: central.globalSubjectId,
    globalChapterId: central.globalChapterId,
    contentHash: central.contentHash,
    source: central.source || 'central_mcq_bank',
    status: isInactive ? 'inactive' : 'active',
    isActive: !isInactive,
    createdAt: central.createdAt || new Date().toISOString(),
    updatedAt: central.updatedAt,
    createdBy: central.createdBy,
  };
}

export function buildQuizQuestionDedupKey(q: Pick<QuizQuestion, 'question' | 'options' | 'contentHash'>): string {
  if (q.contentHash && String(q.contentHash).trim()) {
    return `hash:${String(q.contentHash).trim()}`;
  }
  const stem = normalizeMcqText(q.question || '');
  const opts = (q.options || []).map((o) => normalizeMcqText(o)).sort().join('|');
  return `text:${stem}::${opts}`;
}

export function mergeLegacyAndCentralQuizQuestions(params: {
  legacyQuestions: QuizQuestion[];
  centralQuestions: CentralMcqQuestion[];
  courseId: string;
  subjectId: string;
  chapterId: string;
}): QuizQuestion[] {
  const { legacyQuestions, centralQuestions, courseId, subjectId, chapterId } = params;
  const merged: QuizQuestion[] = [];
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();

  for (const q of legacyQuestions) {
    if (!q?.id || seenIds.has(q.id)) continue;
    const textKey = `text:${normalizeMcqText(q.question || '')}::${(q.options || [])
      .map((o) => normalizeMcqText(o))
      .sort()
      .join('|')}`;
    const hashKey = q.contentHash ? `hash:${String(q.contentHash).trim()}` : '';
    if (seenKeys.has(textKey) || (hashKey && seenKeys.has(hashKey))) continue;
    seenIds.add(q.id);
    seenKeys.add(textKey);
    if (hashKey) seenKeys.add(hashKey);
    merged.push(q);
  }

  for (const central of centralQuestions) {
    const mapped = mapCentralMcqToQuizQuestion(central, {
      courseId,
      subjectId,
      chapterId,
    });
    if (!mapped.id || seenIds.has(mapped.id)) continue;
    const textKey = `text:${normalizeMcqText(mapped.question || '')}::${(mapped.options || [])
      .map((o) => normalizeMcqText(o))
      .sort()
      .join('|')}`;
    const hashKey = mapped.contentHash ? `hash:${String(mapped.contentHash).trim()}` : '';
    if (seenKeys.has(textKey) || (hashKey && seenKeys.has(hashKey))) continue;
    seenIds.add(mapped.id);
    seenKeys.add(textKey);
    if (hashKey) seenKeys.add(hashKey);
    merged.push(mapped);
  }

  return merged;
}

export function filterQuizQuestionsByMetadata(
  questions: QuizQuestion[],
  filters?: { boardFilter?: string; yearFilter?: string }
): QuizQuestion[] {
  const boardFilter = String(filters?.boardFilter || '').trim();
  const yearFilter = String(filters?.yearFilter || '').trim();

  return questions.filter((q) => {
    if (boardFilter && boardFilter !== 'all') {
      const qBoard = String(q.board || '').trim().toLowerCase();
      if (qBoard !== boardFilter.toLowerCase()) return false;
    }
    if (yearFilter && yearFilter !== 'all') {
      const qYear = String(q.year || '').trim();
      if (qYear !== yearFilter) return false;
    }
    return true;
  });
}

/**
 * Fetches Central MCQ Bank questions linked to a specific Course Chapter via courseMcqLinks
 * (with strict read-only auto-resolution fallback if links have not been persisted yet).
 */
export async function getLinkedCentralMcqQuestionsForChapter(
  courseId: string,
  subjectId: string,
  chapterId: string
): Promise<CentralMcqQuestion[]> {
  const cleanCourseId = String(courseId || '').trim();
  const cleanSubId = String(subjectId || '').trim();
  const cleanChId = String(chapterId || '').trim();
  if (!cleanChId) return [];

  const targetGlobalChapterIds = new Set<string>();

  try {
    if (cleanCourseId) {
      const linksSnap = await getDocs(
        query(
          collection(db, COURSE_MCQ_LINKS_COLLECTION),
          where('courseId', '==', cleanCourseId),
          where('courseChapterId', '==', cleanChId)
        )
      );
      linksSnap.forEach((docSnap) => {
        const link = docSnap.data() as CourseMcqLink;
        if (link && link.status !== 'inactive' && link.globalChapterId) {
          if (!cleanSubId || !link.courseSubjectId || link.courseSubjectId === cleanSubId) {
            targetGlobalChapterIds.add(link.globalChapterId);
          }
        }
      });
    }

    // Strict read-only resolution fallback for existing/older courses not yet synced
    if (targetGlobalChapterIds.size === 0) {
      if (cleanChId.startsWith('chap_g_')) {
        targetGlobalChapterIds.add(cleanChId);
      } else if (cleanCourseId) {
        const [courseSnap, subSnap, chapSnap] = await Promise.all([
          getDoc(doc(db, 'courses', cleanCourseId)).catch(() => null),
          getDocs(collection(db, MCQ_SUBJECTS_COLLECTION)).catch(() => null),
          getDocs(collection(db, MCQ_CHAPTERS_COLLECTION)).catch(() => null),
        ]);

        if (courseSnap?.exists() && subSnap && chapSnap) {
          const courseData = { ...(courseSnap.data() as Course), id: courseSnap.id };
          const courseSubjects = Array.isArray(courseData.subjects) ? courseData.subjects : [];
          let matchedCourseSub = cleanSubId
            ? courseSubjects.find((s) => s.id === cleanSubId)
            : undefined;
          let matchedCourseChap = matchedCourseSub?.chapters?.find((c) => c.id === cleanChId);

          if (!matchedCourseChap) {
            for (const s of courseSubjects) {
              const found = (s.chapters || []).find((c) => c.id === cleanChId);
              if (found) {
                matchedCourseSub = s;
                matchedCourseChap = found;
                break;
              }
            }
          }

          if (matchedCourseSub && matchedCourseChap) {
            const globalSubjects = subSnap.docs.map((d) => d.data() as McqSubject);
            const globalChapters = chapSnap.docs.map((d) => d.data() as McqChapter);
            const resolved = resolveGlobalMappingForCourseChapter({
              course: courseData,
              courseSubject: matchedCourseSub,
              courseChapter: matchedCourseChap,
              globalSubjects,
              globalChapters,
              existingLinks: [],
            });
            if (resolved.status === 'linked' && resolved.globalChapter?.id) {
              targetGlobalChapterIds.add(resolved.globalChapter.id);
            }
          }
        }
      }
    }

    if (targetGlobalChapterIds.size === 0) {
      return [];
    }

    const centralSnapList = await Promise.allSettled(
      Array.from(targetGlobalChapterIds).map((globalChapId) =>
        getDocs(
          query(
            collection(db, CENTRAL_MCQ_BANK_COLLECTION),
            where('globalChapterId', '==', globalChapId)
          )
        )
      )
    );

    const centralMap = new Map<string, CentralMcqQuestion>();
    for (const res of centralSnapList) {
      if (res.status !== 'fulfilled') continue;
      res.value.forEach((docSnap) => {
        const data = docSnap.data() as CentralMcqQuestion;
        const id = docSnap.id || data.id || data.questionId;
        if (id && data?.question) {
          centralMap.set(id, { ...data, id, questionId: data.questionId || id });
        }
      });
    }

    return Array.from(centralMap.values());
  } catch (err) {
    console.warn('[QuizService] Central MCQ link fetch notice:', err);
    return [];
  }
}

/**
 * Retrieve all quiz questions for a specific chapter (Legacy quizQuestions + Linked Central MCQ Bank).
 * Primary filter: exact courseId + chapterId matching + courseMcqLinks resolution (zero DB duplication).
 */
export async function getQuizQuestionsByChapter(
  courseId: string,
  subjectId: string,
  chapterId: string,
  onDiagnose?: (diagnosis: QuizDiagnosisResult) => void
): Promise<QuizQuestion[]> {
  const cleanChId = String(chapterId || '').trim();
  const cleanCourseId = String(courseId || '').trim();
  const cleanSubId = String(subjectId || '').trim();

  if (!cleanChId) {
    if (onDiagnose) {
      onDiagnose({
        hasDiagnosis: true,
        reason: 'INVALID_PARAMS',
        message: 'Chapter ID is missing.',
        courseQuestionsCount: 0,
        chapterQuestionsCount: 0,
        existingChaptersInCourse: [],
        existingCoursesForChapter: [],
      });
    }
    return [];
  }

  const rawDocsMap = new Map<string, { id: string; data: any }>();
  let centralLinkedQuestions: CentralMcqQuestion[] = [];

  try {
    // 1. Fetch legacy chapter questions + linked Central MCQ Bank pool in parallel
    const queries = [
      query(collection(db, QUIZ_QUESTIONS_COLLECTION), where('chapterId', '==', cleanChId)),
    ];

    if (cleanCourseId) {
      queries.push(
        query(collection(db, QUIZ_QUESTIONS_COLLECTION), where('courseId', '==', cleanCourseId))
      );
    }

    const [snapshots, linkedCentral] = await Promise.all([
      Promise.allSettled(queries.map((q) => getDocs(q))),
      getLinkedCentralMcqQuestionsForChapter(cleanCourseId, cleanSubId, cleanChId),
    ]);

    centralLinkedQuestions = linkedCentral;

    snapshots.forEach((snapResult) => {
      if (snapResult.status === 'fulfilled') {
        snapResult.value.forEach((docSnap) => {
          rawDocsMap.set(docSnap.id, { id: docSnap.id, data: docSnap.data() });
        });
      } else {
        console.warn('[QuizService] Sub-query failed, proceeding with other results:', snapResult.reason);
      }
    });
  } catch (error) {
    console.warn('[QuizService] Notice fetching questions for chapter:', error);
  }

  // 2. Also check local storage cache for newly added or offline questions
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const local = JSON.parse(localStorage.getItem('nexora_local_quiz_questions') || '[]');
      if (Array.isArray(local)) {
        local.forEach((item: any) => {
          const docId = String(item.id || item.questionId || '').trim();
          if (docId && !rawDocsMap.has(docId)) {
            rawDocsMap.set(docId, { id: docId, data: item });
          }
        });
      }
    }
  } catch (e) {
    console.warn('[QuizService] Local question check warning:', e);
  }

  // 3. Normalize all fetched legacy documents
  const allNormalizedDocs: QuizQuestion[] = [];
  rawDocsMap.forEach((entry) => {
    const normalized = normalizeQuizQuestionDoc(entry.data, entry.id);
    if (normalized) {
      allNormalizedDocs.push(normalized);
    }
  });

  // 4. Filter legacy questions strictly for this exact Course and Chapter
  const matchedQuestionMap = new Map<string, QuizQuestion>();
  let inactiveMatchCount = 0;

  allNormalizedDocs.forEach((q) => {
    const courseMatches = !cleanCourseId || q.courseId === cleanCourseId;
    const chapterMatches = q.chapterId === cleanChId;

    if (courseMatches && chapterMatches) {
      if (q.status === 'inactive' || q.isActive === false) {
        inactiveMatchCount++;
      }
      matchedQuestionMap.set(q.id, q);
    }
  });

  // Count inactive Central MCQs cleanly too
  for (const c of centralLinkedQuestions) {
    if (c.status === 'inactive') {
      inactiveMatchCount++;
    }
  }

  const legacyMatchedQuestions = Array.from(matchedQuestionMap.values());
  const matchedQuestions = mergeLegacyAndCentralQuizQuestions({
    legacyQuestions: legacyMatchedQuestions,
    centralQuestions: centralLinkedQuestions,
    courseId: cleanCourseId,
    subjectId: cleanSubId,
    chapterId: cleanChId,
  });

  // 5. Diagnostic calculation if 0 questions are found
  const courseQuestions = allNormalizedDocs.filter((q) => cleanCourseId && q.courseId === cleanCourseId);
  const chapterQuestions = allNormalizedDocs.filter((q) => q.chapterId === cleanChId);

  const distinctChaptersInCourse = Array.from(
    new Set(courseQuestions.map((q) => q.chapterId).filter(Boolean))
  );
  const distinctCoursesForChapter = Array.from(
    new Set(chapterQuestions.map((q) => q.courseId).filter(Boolean))
  );

  let diagnosis: QuizDiagnosisResult;

  if (matchedQuestions.length > 0) {
    diagnosis = {
      hasDiagnosis: false,
      reason: 'MATCH_FOUND',
      message: `Successfully found ${matchedQuestions.length} questions (${legacyMatchedQuestions.length} course-local, ${centralLinkedQuestions.length} linked Central MCQ Bank) for course "${cleanCourseId}" and chapter "${cleanChId}".`,
      courseQuestionsCount: courseQuestions.length,
      chapterQuestionsCount: chapterQuestions.length,
      existingChaptersInCourse: distinctChaptersInCourse,
      existingCoursesForChapter: distinctCoursesForChapter,
    };
  } else if (inactiveMatchCount > 0) {
    diagnosis = {
      hasDiagnosis: true,
      reason: 'ALL_INACTIVE',
      message: `Found ${inactiveMatchCount} MCQs for chapter "${cleanChId}" in course "${cleanCourseId}", but all are currently set to inactive.`,
      courseQuestionsCount: courseQuestions.length,
      chapterQuestionsCount: chapterQuestions.length,
      existingChaptersInCourse: distinctChaptersInCourse,
      existingCoursesForChapter: distinctCoursesForChapter,
    };
    console.warn(`[QuizService Diagnosis] ALL_INACTIVE:`, diagnosis.message);
  } else if (chapterQuestions.length > 0 && cleanCourseId && !distinctCoursesForChapter.includes(cleanCourseId)) {
    diagnosis = {
      hasDiagnosis: true,
      reason: 'COURSE_ID_MISMATCH',
      message: `Course ID mismatch: ${chapterQuestions.length} MCQs exist for chapterId "${cleanChId}", but their saved courseId is [${distinctCoursesForChapter.join(', ')}], while current courseId is "${cleanCourseId}".`,
      courseQuestionsCount: courseQuestions.length,
      chapterQuestionsCount: chapterQuestions.length,
      existingChaptersInCourse: distinctChaptersInCourse,
      existingCoursesForChapter: distinctCoursesForChapter,
    };
    console.warn(`[QuizService Diagnosis] COURSE_ID_MISMATCH:`, diagnosis.message);
  } else if (courseQuestions.length > 0 && !distinctChaptersInCourse.includes(cleanChId)) {
    diagnosis = {
      hasDiagnosis: true,
      reason: 'CHAPTER_ID_MISMATCH',
      message: `Chapter ID mismatch: Course "${cleanCourseId}" has ${courseQuestions.length} MCQs, but none match chapterId "${cleanChId}". MCQs exist for chapter(s): [${distinctChaptersInCourse.join(', ')}].`,
      courseQuestionsCount: courseQuestions.length,
      chapterQuestionsCount: chapterQuestions.length,
      existingChaptersInCourse: distinctChaptersInCourse,
      existingCoursesForChapter: distinctCoursesForChapter,
    };
    console.warn(`[QuizService Diagnosis] CHAPTER_ID_MISMATCH:`, diagnosis.message);
  } else {
    diagnosis = {
      hasDiagnosis: true,
      reason: 'NO_MCQS_EXIST',
      message: `No MCQs found in database for courseId "${cleanCourseId}" and chapterId "${cleanChId}".`,
      courseQuestionsCount: courseQuestions.length,
      chapterQuestionsCount: chapterQuestions.length,
      existingChaptersInCourse: distinctChaptersInCourse,
      existingCoursesForChapter: distinctCoursesForChapter,
    };
    console.warn(`[QuizService Diagnosis] NO_MCQS_EXIST:`, diagnosis.message);
  }

  if (onDiagnose) {
    onDiagnose(diagnosis);
  }

  return matchedQuestions;
}

/**
 * Retrieve all quiz questions for a specific lecture.
 * Hierarchy validation: Verifies that questions belong to the requested courseId, subjectId, and lectureId.
 */
export async function getQuizQuestionsByLecture(
  courseId: string,
  subjectId: string,
  lectureId: string
): Promise<QuizQuestion[]> {
  if (!lectureId) {
    return [];
  }

  const questionMap = new Map<string, QuizQuestion>();
  const trimmedLecId = lectureId.trim();

  console.log(`[Quiz Debug] Quiz query lectureId: ${trimmedLecId} (courseId: ${courseId}, subjectId: ${subjectId})`);

  try {
    const q = query(
      collection(db, QUIZ_QUESTIONS_COLLECTION),
      where('lectureId', '==', trimmedLecId)
    );
    const snapshot = await getDocs(q);

    snapshot.forEach((docSnap) => {
      const normalized = normalizeQuizQuestionDoc(docSnap.data(), docSnap.id);
      if (normalized && normalized.lectureId && normalized.lectureId.trim() === trimmedLecId) {
        questionMap.set(normalized.id, normalized);
      }
    });
    const result = Array.from(questionMap.values());
    console.log(`[Quiz Debug] Final total questions fetched from Firestore for lecture: ${result.length}`);
    return result;
  } catch (error) {
    console.warn('[QuizService] Notice fetching questions for lecture from Firestore:', error);
    return [];
  }
}

/**
 * Retrieve or initialize chapter quiz settings (status, availability, timer)
 */
export async function getChapterQuizSettings(
  courseId: string,
  subjectId: string,
  chapterId: string
): Promise<ChapterQuizSettings> {
  const cleanCourseId = (courseId || '').trim();
  const cleanSubId = (subjectId || '').trim();
  const cleanChId = (chapterId || '').trim();
  const docId = `${cleanCourseId}__${cleanSubId}__${cleanChId}`;

  const defaultSettings: ChapterQuizSettings = {
    id: docId,
    courseId: cleanCourseId,
    subjectId: cleanSubId,
    chapterId: cleanChId,
    status: 'active',
    isAvailable: true,
  };

  if (!cleanChId) return defaultSettings;

  try {
    const docRef = doc(db, CHAPTER_QUIZ_SETTINGS_COLLECTION, docId);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const data = docSnap.data() as Partial<ChapterQuizSettings>;
      return {
        ...defaultSettings,
        ...data,
        id: docId,
        courseId: cleanCourseId,
        subjectId: cleanSubId,
        chapterId: cleanChId,
        status: data.status || (data.isAvailable === false ? 'inactive' : 'active'),
        isAvailable: data.isAvailable !== false && data.status !== 'inactive',
      };
    }
  } catch (err) {
    console.warn('[QuizService] Error fetching chapter quiz settings from Firestore:', err);
  }

  // Local storage fallback
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = JSON.parse(localStorage.getItem('nexora_chapter_quiz_settings') || '{}');
      if (stored[docId]) {
        return {
          ...defaultSettings,
          ...stored[docId],
        };
      }
    }
  } catch {}

  return defaultSettings;
}

/**
 * Update chapter quiz settings (enable/disable quiz availability, status, etc.)
 */
export async function updateChapterQuizSettings(
  courseId: string,
  subjectId: string,
  chapterId: string,
  updates: Partial<ChapterQuizSettings>
): Promise<{ success: boolean; settings?: ChapterQuizSettings; error?: string }> {
  const cleanCourseId = (courseId || '').trim();
  const cleanSubId = (subjectId || '').trim();
  const cleanChId = (chapterId || '').trim();
  const docId = `${cleanCourseId}__${cleanSubId}__${cleanChId}`;

  if (!cleanChId) {
    return { success: false, error: 'Chapter ID is required to update quiz settings.' };
  }

  const newSettings: ChapterQuizSettings = {
    id: docId,
    courseId: cleanCourseId,
    subjectId: cleanSubId,
    chapterId: cleanChId,
    status: updates.status || (updates.isAvailable === false ? 'inactive' : 'active'),
    isAvailable: updates.isAvailable !== false && updates.status !== 'inactive',
    timeLimitMinutes: updates.timeLimitMinutes,
    updatedAt: new Date().toISOString(),
    updatedBy: updates.updatedBy || 'Admin',
  };

  try {
    const docRef = doc(db, CHAPTER_QUIZ_SETTINGS_COLLECTION, docId);
    await setDoc(docRef, newSettings, { merge: true });
  } catch (err: any) {
    console.warn('[QuizService] Error saving chapter quiz settings to Firestore:', err);
  }

  // Update local storage
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = JSON.parse(localStorage.getItem('nexora_chapter_quiz_settings') || '{}');
      stored[docId] = newSettings;
      localStorage.setItem('nexora_chapter_quiz_settings', JSON.stringify(stored));
    }
  } catch {}

  return { success: true, settings: newSettings };
}

/**
 * Authoritative Student & Admin Quiz Questions Retrieval with Backend Security Verification
 */
export async function getAuthorizedChapterQuizQuestions(params: {
  courseId: string;
  subjectId: string;
  chapterId: string;
  studentUid?: string;
  studentEmail?: string;
  userRole?: string;
  count?: number;
  boardFilter?: string;
  yearFilter?: string;
}): Promise<{
  success: boolean;
  authorized: boolean;
  questions: QuizQuestion[];
  totalAvailable?: number;
  error?: string;
}> {
  const {
    courseId,
    subjectId,
    chapterId,
    studentUid,
    studentEmail,
    userRole,
    count = 10,
    boardFilter,
    yearFilter,
  } = params;

  try {
    const isAdmin = userRole === 'admin' || userRole === 'super_admin';

    // 1. Verify Student Course Access (Active & Not Expired)
    if (!isAdmin) {
      if (!studentUid) {
        return {
          success: false,
          authorized: false,
          questions: [],
          error: 'কুইজে অংশ নিতে অনুগ্রহ করে সাইন ইন করুন।',
        };
      }

      const accessCheck = await verifyStudentCourseAccess(studentUid || '', courseId, studentEmail, userRole);
      if (!accessCheck.hasAccess || accessCheck.isExpired) {
        return {
          success: false,
          authorized: false,
          questions: [],
          error: accessCheck.isExpired
            ? 'আপনার এই কোর্সের অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে।'
            : 'আপনি এই কোর্সে এনরোল করেননি বা আপনার সক্রিয় অ্যাক্সেস নেই।',
        };
      }

      // 2. Verify Chapter belongs to Course
      try {
        const courseDoc = await getDoc(doc(db, 'courses', courseId));
        if (courseDoc.exists()) {
          const cData = courseDoc.data();
          const subjects = Array.isArray(cData?.subjects) ? cData.subjects : [];
          let foundCh: any = null;
          let foundSub: any = null;

          // First try to find in requested subject
          if (subjectId) {
            foundSub = subjects.find((s: any) => s.id === subjectId);
            if (foundSub) {
              foundCh = (foundSub.chapters || []).find((c: any) => c.id === chapterId);
            }
          }

          // If not found in specified subject, search across all subjects of this course
          if (!foundCh) {
            for (const s of subjects) {
              const ch = (s.chapters || []).find((c: any) => c.id === chapterId);
              if (ch) {
                foundCh = ch;
                foundSub = s;
                break;
              }
            }
          }

          if (!foundCh && subjects.length > 0) {
            console.warn(`[QuizService] Chapter "${chapterId}" not found in course document "${courseId}". Proceeding with database quiz check.`);
          }
        }
      } catch (e) {
        console.warn('[QuizService] Course chapter verification warning:', e);
      }

      // 3. Verify Chapter Quiz Availability / Status
      const settings = await getChapterQuizSettings(courseId, subjectId, chapterId);
      if (!settings.isAvailable || settings.status === 'inactive') {
        return {
          success: false,
          authorized: false,
          questions: [],
          error: 'এই অধ্যায়ের কুইজ বর্তমানে নিষ্ক্রিয় বা বন্ধ রয়েছে। অনুগ্রহ করে পরে চেষ্টা করুন।',
        };
      }
    }

    // 4. Fetch strictly filtered questions for this exact Course + Subject + Chapter
    let diagnosisResult: QuizDiagnosisResult | null = null;
    const existing = await getQuizQuestionsByChapter(courseId, subjectId, chapterId, (diag) => {
      diagnosisResult = diag;
    });

    // Only serve active, answered questions to students; admins see all
    const activeQuestions = isAdmin
      ? existing
      : existing.filter(
          (q) =>
            q.status !== 'inactive' &&
            q.isActive !== false &&
            typeof q.correctAnswer === 'number' &&
            q.correctAnswer >= 0 &&
            q.correctAnswer <= 3
        );

    // Apply optional student Board / Year filters
    const validQuestions = filterQuizQuestionsByMetadata(activeQuestions, {
      boardFilter,
      yearFilter,
    });

    const shuffled = [...validQuestions].sort(() => 0.5 - Math.random());
    return {
      success: true,
      authorized: true,
      questions: validQuestions,
      selectedQuestions: shuffled.slice(0, count),
      totalAvailable: validQuestions.length,
      diagnosis: diagnosisResult,
    } as any;
  } catch (dbErr: any) {
    return {
      success: false,
      authorized: false,
      questions: [],
      error: dbErr?.message || 'প্রশ্ন লোড করতে সমস্যা হয়েছে।',
    };
  }
}

export async function getAuthorizedLectureQuizQuestions(params: {
  courseId: string;
  subjectId: string;
  chapterId?: string | null;
  lectureId: string;
  studentUid?: string;
  studentEmail?: string;
  userRole?: string;
  count?: number;
}): Promise<{
  success: boolean;
  authorized: boolean;
  questions: QuizQuestion[];
  totalAvailable?: number;
  error?: string;
}> {
  const {
    courseId,
    subjectId,
    chapterId,
    lectureId,
    studentUid,
    studentEmail,
    userRole,
    count = 10,
  } = params;

  try {
    const apiUrl = buildApiUrl('/api/quiz/get-questions');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      const token = await auth.currentUser?.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // Proceed without header if token acquisition fails; server will enforce 401
    }

    const res = await fetch(apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        courseId: courseId.trim(),
        subjectId: subjectId.trim(),
        chapterId: chapterId ? chapterId.trim() : null,
        lectureId: lectureId.trim(),
        count,
      }),
    });

    if (res.status === 403 || res.status === 401) {
      const errData = await res.json().catch(() => ({}));
      return {
        success: false,
        authorized: false,
        questions: [],
        error:
          errData.error ||
          'আপনি এই কোর্সে এনরোল করেননি অথবা আপনার অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে।',
      };
    }

    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.questions)) {
        return {
          success: true,
          authorized: true,
          questions: data.questions,
          totalAvailable: data.totalAvailable || data.questions.length,
        };
      }
    }
  } catch (apiErr) {
    console.warn('[QuizService] Backend question endpoint notice, fallback to direct Firestore:', apiErr);
  }

  // Fallback: Direct Firestore retrieval with student authorization check
  try {
    const isUserAdmin = userRole === 'admin' || userRole === 'super_admin';
    if (!isUserAdmin) {
      if (!studentUid && !studentEmail) {
        return {
          success: false,
          authorized: false,
          questions: [],
          error: 'কুইজে অংশ নিতে অনুগ্রহ করে সাইন ইন করুন।',
        };
      }

      const accessCheck = await verifyStudentCourseAccess(studentUid || '', courseId, studentEmail, userRole);
      if (!accessCheck.hasAccess || accessCheck.isExpired) {
        return {
          success: false,
          authorized: false,
          questions: [],
          error: accessCheck.isExpired
            ? 'আপনার এই কোর্সের অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে।'
            : 'আপনি এই কোর্সে এনরোল করেননি বা আপনার সক্রিয় অ্যাক্সেস নেই।',
        };
      }
    }

    const existing = await getQuizQuestionsByLecture(courseId, subjectId, lectureId);
    const activeExisting = existing.filter(
      (q) =>
        q.status !== 'inactive' &&
        q.isActive !== false &&
        typeof q.correctAnswer === 'number' &&
        q.correctAnswer >= 0 &&
        q.correctAnswer <= 3
    );
    const shuffled = [...activeExisting].sort(() => 0.5 - Math.random());
    return {
      success: true,
      authorized: true,
      questions: shuffled.slice(0, count),
      totalAvailable: activeExisting.length,
    };
  } catch (dbErr: any) {
    return {
      success: false,
      authorized: false,
      questions: [],
      error: dbErr?.message || 'প্রশ্ন লোড করতে সমস্যা হয়েছে।',
    };
  }
}

/**
 * Retrieve all quiz questions for a specific course.
 */
export async function getQuizQuestionsByCourse(courseId: string): Promise<QuizQuestion[]> {
  if (!courseId) return [];
  try {
    const q = query(
      collection(db, QUIZ_QUESTIONS_COLLECTION),
      where('courseId', '==', courseId)
    );
    const snapshot = await getDocs(q);
    const questions: QuizQuestion[] = [];

    snapshot.forEach((docSnap) => {
      const data = docSnap.data() as QuizQuestion;
      // Validate that question has mandatory lectureId
      if (data.lectureId) {
        questions.push({
          ...data,
          id: docSnap.id,
          questionId: data.questionId || docSnap.id,
        });
      }
    });

    return questions;
  } catch (error) {
    console.warn('[QuizService] Notice fetching questions for course:', error);
    return [];
  }
}

/**
 * Admin Foundation: Add a new quiz question linked to Course -> Subject -> Chapter
 */
export async function addQuizQuestion(
  questionData: Omit<QuizQuestion, 'id' | 'createdAt' | 'questionId'> & {
    id?: string;
    questionId?: string;
    createdAt?: string;
  }
): Promise<{ success: boolean; id?: string; error?: string }> {
  const validation = validateQuizQuestion(questionData);
  if (!validation.isValid) {
    return { success: false, error: validation.error };
  }

  try {
    const docRef = doc(collection(db, QUIZ_QUESTIONS_COLLECTION));
    const newId = questionData.id || docRef.id;

    const isMissingAnswer = questionData.correctAnswer === null;
    const resolvedStatus: 'active' | 'inactive' = isMissingAnswer
      ? 'inactive'
      : questionData.status || (questionData.isActive === false ? 'inactive' : 'active');

    const payload: QuizQuestion = {
      id: newId,
      questionId: newId,
      externalQuestionId: questionData.externalQuestionId
        ? String(questionData.externalQuestionId).trim()
        : undefined,
      courseId: questionData.courseId.trim(),
      subjectId: questionData.subjectId.trim(),
      chapterId: questionData.chapterId.trim(),
      lectureId: questionData.lectureId ? questionData.lectureId.trim() : '',
      question: questionData.question.trim(),
      options: questionData.options.map((opt) => opt.trim()),
      correctAnswer: isMissingAnswer ? null : questionData.correctAnswer,
      answerMissing: isMissingAnswer,
      explanation: typeof questionData.explanation === 'string' ? questionData.explanation.trim() : '',
      slideUrl: questionData.slideUrl ? String(questionData.slideUrl).trim() : undefined,
      contentHash: questionData.contentHash ? String(questionData.contentHash).trim() : undefined,
      source: questionData.source || 'manual',
      status: resolvedStatus,
      isActive: resolvedStatus === 'active',
      createdAt: questionData.createdAt || new Date().toISOString(),
      createdBy: questionData.createdBy || '',
    };

    try {
      await setDoc(doc(db, QUIZ_QUESTIONS_COLLECTION, newId), payload);
    } catch (dbErr: any) {
      console.error('[QuizService] Firestore write error:', dbErr);
      return { success: false, error: dbErr?.message || 'Database write failed' };
    }

    // Always update local cache for immediate availability
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const local = JSON.parse(localStorage.getItem('nexora_local_quiz_questions') || '[]');
        const idx = local.findIndex((q: QuizQuestion) => q.id === newId);
        if (idx >= 0) local[idx] = payload;
        else local.push(payload);
        localStorage.setItem('nexora_local_quiz_questions', JSON.stringify(local));
      }
    } catch (e) {}

    return { success: true, id: newId };
  } catch (error: any) {
    console.error('[QuizService] Error adding quiz question:', error);
    return { success: false, error: error?.message || 'Failed to add quiz question' };
  }
}

/**
 * Import a batch of parsed quiz questions into Firestore quizQuestions collection with batch writing.
 */
export async function importBatchQuizQuestions(
  questions: Omit<QuizQuestion, 'id' | 'createdAt' | 'questionId'>[]
): Promise<{ success: boolean; importedCount: number; failedCount: number; importedIds?: string[]; error?: string }> {
  if (!questions || questions.length === 0) {
    return { success: true, importedCount: 0, failedCount: 0, importedIds: [] };
  }

  const chunkSize = 400; // Firestore batch limit is 500
  let totalImported = 0;
  let totalFailed = 0;
  const createdPayloads: QuizQuestion[] = [];
  const importedIds: string[] = [];

  for (let i = 0; i < questions.length; i += chunkSize) {
    const chunk = questions.slice(i, i + chunkSize);
    const batch = writeBatch(db);

    chunk.forEach((qData) => {
      const docRef = doc(collection(db, QUIZ_QUESTIONS_COLLECTION));
      const docId = docRef.id;
      const isMissingAnswer = qData.correctAnswer === null || qData.answerMissing === true;
      const resolvedStatus: 'active' | 'inactive' = isMissingAnswer
        ? 'inactive'
        : qData.status || (qData.isActive === false ? 'inactive' : 'active');

      const payload: QuizQuestion = {
        id: docId,
        questionId: docId,
        externalQuestionId: qData.externalQuestionId
          ? String(qData.externalQuestionId).trim()
          : undefined,
        courseId: qData.courseId.trim(),
        subjectId: qData.subjectId.trim(),
        chapterId: qData.chapterId ? qData.chapterId.trim() : '',
        lectureId: qData.lectureId ? qData.lectureId.trim() : '',
        question: qData.question.trim(),
        options: qData.options.map((opt) => opt.trim()),
        correctAnswer: isMissingAnswer ? null : qData.correctAnswer,
        answerMissing: isMissingAnswer,
        explanation: typeof qData.explanation === 'string' ? qData.explanation.trim() : '',
        status: resolvedStatus,
        isActive: resolvedStatus === 'active',
        createdAt: new Date().toISOString(),
        createdBy: qData.createdBy || 'Admin JSON Import',
        source: qData.source || 'json_import',
      };

      createdPayloads.push(payload);
      importedIds.push(docId);
      batch.set(docRef, payload);
    });

    try {
      await batch.commit();
      totalImported += chunk.length;
    } catch (batchErr) {
      console.error('[QuizService] Batch import write failed:', batchErr);
      totalFailed += chunk.length;
    }
  }

  // Update local storage cache as well
  try {
    if (typeof window !== 'undefined' && window.localStorage && createdPayloads.length > 0) {
      const local = JSON.parse(localStorage.getItem('nexora_local_quiz_questions') || '[]');
      const localMap = new Map<string, QuizQuestion>();
      if (Array.isArray(local)) {
        local.forEach((q) => { if (q.id) localMap.set(q.id, q); });
      }
      createdPayloads.forEach((q) => localMap.set(q.id, q));
      localStorage.setItem('nexora_local_quiz_questions', JSON.stringify(Array.from(localMap.values())));
    }
  } catch (e) {
    console.warn('[QuizService] Local cache update error on import:', e);
  }

  return {
    success: totalFailed === 0,
    importedCount: totalImported,
    failedCount: totalFailed,
    importedIds,
  };
}

/**
 * Replace all questions for a specific lecture cleanly without mixing old and new items.
 */
export async function replaceLectureQuizQuestions(params: {
  lectureId: string;
  questions: Omit<QuizQuestion, 'id' | 'createdAt' | 'questionId'>[];
}): Promise<{
  success: boolean;
  deletedCount: number;
  importedCount: number;
  failedCount: number;
  error?: string;
}> {
  const trimmedLectureId = String(params.lectureId || '').trim();
  if (!trimmedLectureId) {
    return {
      success: false,
      deletedCount: 0,
      importedCount: 0,
      failedCount: params.questions.length,
      error: 'Lecture ID is required for replace mode.',
    };
  }

  const deletedRes = await deleteQuizQuestionsByLecture(trimmedLectureId);
  const importRes = await importBatchQuizQuestions(
    params.questions.map((q) => ({
      ...q,
      lectureId: trimmedLectureId,
    }))
  );

  return {
    success: importRes.success,
    deletedCount: deletedRes.count,
    importedCount: importRes.importedCount,
    failedCount: importRes.failedCount,
    error: importRes.error,
  };
}

/**
 * Admin Foundation: Update an existing quiz question
 */
export async function updateQuizQuestion(
  questionId: string,
  updates: Partial<QuizQuestion>,
  expectedHierarchy?: { courseId?: string; subjectId?: string; chapterId?: string; lectureId?: string }
): Promise<{ success: boolean; error?: string }> {
  if (!questionId) {
    return { success: false, error: 'Question ID is required' };
  }

  try {
    const docRef = doc(db, QUIZ_QUESTIONS_COLLECTION, questionId);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) {
      return { success: false, error: 'Quiz question not found' };
    }

    const currentData = docSnap.data() as QuizQuestion;

    // Strict Hierarchy Mismatch Guard:
    if (expectedHierarchy) {
      if (
        (expectedHierarchy.courseId && currentData.courseId !== expectedHierarchy.courseId) ||
        (expectedHierarchy.subjectId && currentData.subjectId !== expectedHierarchy.subjectId) ||
        (expectedHierarchy.chapterId && currentData.chapterId !== expectedHierarchy.chapterId) ||
        (expectedHierarchy.lectureId && currentData.lectureId && currentData.lectureId !== expectedHierarchy.lectureId)
      ) {
        return {
          success: false,
          error: 'Hierarchy Mismatch Error: Question hierarchy does not match target parameters. Update rejected.',
        };
      }
    }

    const effectiveCorrectAnswer =
      updates.correctAnswer !== undefined ? updates.correctAnswer : currentData.correctAnswer;
    const isMissingAnswer = effectiveCorrectAnswer === null;

    // Preserve relationship identifiers strictly
    const safeUpdates: Partial<QuizQuestion> = {
      ...updates,
      courseId: currentData.courseId,
      subjectId: currentData.subjectId,
      chapterId: currentData.chapterId || updates.chapterId || '',
      lectureId: currentData.lectureId || updates.lectureId || '',
      questionId: currentData.questionId || questionId,
      correctAnswer: effectiveCorrectAnswer,
      answerMissing: isMissingAnswer,
      status: isMissingAnswer
        ? 'inactive'
        : updates.status || (updates.isActive === false ? 'inactive' : currentData.status || 'active'),
      isActive: isMissingAnswer
        ? false
        : updates.isActive !== undefined
        ? updates.isActive
        : updates.status
        ? updates.status !== 'inactive'
        : currentData.isActive !== false,
      updatedAt: new Date().toISOString(),
    };

    const mergedData = { ...currentData, ...safeUpdates };

    const validation = validateQuizQuestion(mergedData);
    if (!validation.isValid) {
      return { success: false, error: validation.error };
    }

    await updateDoc(docRef, safeUpdates);

    // Update local storage
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const local = JSON.parse(localStorage.getItem('nexora_local_quiz_questions') || '[]');
        if (Array.isArray(local)) {
          const idx = local.findIndex((q: QuizQuestion) => q.id === questionId);
          if (idx >= 0) {
            local[idx] = mergedData;
            localStorage.setItem('nexora_local_quiz_questions', JSON.stringify(local));
          }
        }
      }
    } catch (e) {}

    return { success: true };
  } catch (error: any) {
    console.error('[QuizService] Error updating quiz question:', error);
    return { success: false, error: error?.message || 'Failed to update quiz question' };
  }
}

/**
 * Helper to clean local storage cache for deleted question IDs
 */
export function cleanLocalStorageQuestions(idsToRemove: string[]) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const local = JSON.parse(localStorage.getItem('nexora_local_quiz_questions') || '[]');
      if (Array.isArray(local)) {
        const removeSet = new Set(idsToRemove);
        const filtered = local.filter(
          (q: QuizQuestion) => !removeSet.has(q.id) && !removeSet.has(q.questionId)
        );
        localStorage.setItem('nexora_local_quiz_questions', JSON.stringify(filtered));
      }
    }
  } catch (e) {
    console.warn('[QuizService] Local storage cleanup warning:', e);
  }
}

/**
 * Admin Foundation: Delete a single quiz question with hierarchy safety verification
 */
export async function deleteQuizQuestion(
  questionId: string,
  expectedHierarchy?: string | { courseId?: string; subjectId?: string; chapterId?: string; lectureId?: string }
): Promise<{ success: boolean; error?: string }> {
  if (!questionId) {
    return { success: false, error: 'Question ID is required' };
  }

  try {
    const docRef = doc(db, QUIZ_QUESTIONS_COLLECTION, questionId);
    const docSnap = await getDoc(docRef);

    if (!docSnap.exists()) {
      cleanLocalStorageQuestions([questionId]);
      return { success: false, error: 'প্রশ্নটি ডাটাবেজে পাওয়া যায়নি।' };
    }

    const data = docSnap.data() as QuizQuestion;

    // Safety hierarchy check
    if (expectedHierarchy) {
      if (typeof expectedHierarchy === 'string') {
        if (data.lectureId && data.lectureId !== expectedHierarchy) {
          return {
            success: false,
            error: 'Hierarchy Mismatch Error: Question does not belong to the selected lecture.',
          };
        }
      } else {
        if (expectedHierarchy.courseId && data.courseId && data.courseId !== expectedHierarchy.courseId) {
          return {
            success: false,
            error: 'Hierarchy Mismatch Error: Question courseId does not match.',
          };
        }
        if (expectedHierarchy.subjectId && data.subjectId && data.subjectId !== expectedHierarchy.subjectId) {
          return {
            success: false,
            error: 'Hierarchy Mismatch Error: Question subjectId does not match.',
          };
        }
        if (expectedHierarchy.chapterId && data.chapterId && data.chapterId !== expectedHierarchy.chapterId) {
          return {
            success: false,
            error: 'Hierarchy Mismatch Error: Question chapterId does not match.',
          };
        }
        if (expectedHierarchy.lectureId && data.lectureId && data.lectureId !== expectedHierarchy.lectureId) {
          return {
            success: false,
            error: 'Hierarchy Mismatch Error: Question lectureId does not match.',
          };
        }
      }
    }

    await deleteDoc(docRef);
    cleanLocalStorageQuestions([questionId]);
    return { success: true };
  } catch (error: any) {
    console.error('[QuizService] Error deleting quiz question:', error);
    return { success: false, error: error?.message || 'Failed to delete quiz question' };
  }
}

/**
 * Admin Foundation: Delete multiple quiz questions in batch with hierarchy safety
 */
export async function deleteBatchQuizQuestions(
  questionIds: string[],
  hierarchy: { courseId: string; subjectId: string; chapterId?: string; lectureId?: string }
): Promise<{ success: boolean; deletedCount: number; error?: string }> {
  if (!questionIds || questionIds.length === 0) {
    return { success: false, deletedCount: 0, error: 'No question IDs provided' };
  }

  try {
    const validRefs: ReturnType<typeof doc>[] = [];
    const validIds: string[] = [];

    // Verify each document exists and matches hierarchy safety checks
    for (const qId of questionIds) {
      if (!qId) continue;
      const docRef = doc(db, QUIZ_QUESTIONS_COLLECTION, qId);
      const docSnap = await getDoc(docRef);

      if (docSnap.exists()) {
        const data = docSnap.data() as QuizQuestion;
        if (
          (!hierarchy.courseId || data.courseId === hierarchy.courseId) &&
          (!hierarchy.subjectId || data.subjectId === hierarchy.subjectId) &&
          (!hierarchy.chapterId || data.chapterId === hierarchy.chapterId) &&
          (!hierarchy.lectureId || data.lectureId === hierarchy.lectureId)
        ) {
          validRefs.push(docRef);
          validIds.push(qId);
        } else {
          console.warn(`[QuizService] Batch delete skipped ${qId} due to hierarchy mismatch.`);
        }
      }
    }

    if (validRefs.length === 0) {
      return {
        success: false,
        deletedCount: 0,
        error: 'সিলেক্ট করা প্রশ্নগুলো ডাটাবেজে পাওয়া যায়নি বা অন্য অধ্যায়ের অন্তর্ভুক্ত।',
      };
    }

    // Process in batches of 400 (Firestore batch limit is 500)
    const chunkSize = 400;
    let totalDeleted = 0;

    for (let i = 0; i < validRefs.length; i += chunkSize) {
      const chunk = validRefs.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      chunk.forEach((ref) => batch.delete(ref));
      await batch.commit();
      totalDeleted += chunk.length;
    }

    cleanLocalStorageQuestions(validIds);

    return { success: true, deletedCount: totalDeleted };
  } catch (error: any) {
    console.error('[QuizService] Error in bulk delete:', error);
    return { success: false, deletedCount: 0, error: error?.message || 'Bulk delete failed' };
  }
}

/**
 * Delete all quiz questions for a specific chapter
 */
export async function deleteQuizQuestionsByChapter(
  courseId: string,
  subjectId: string,
  chapterId: string
): Promise<{ success: boolean; count: number; error?: string }> {
  if (!chapterId) return { success: false, count: 0, error: 'Chapter ID is required' };
  const cleanChId = chapterId.trim();
  const cleanCourseId = (courseId || '').trim();
  const cleanSubId = (subjectId || '').trim();
  let deletedCount = 0;
  const deletedIds: string[] = [];

  try {
    const q = query(
      collection(db, QUIZ_QUESTIONS_COLLECTION),
      where('chapterId', '==', cleanChId)
    );
    const snapshot = await getDocs(q);
    const deletePromises = snapshot.docs
      .filter((docSnap) => {
        const d = docSnap.data() as QuizQuestion;
        return (!cleanCourseId || d.courseId === cleanCourseId) && (!cleanSubId || d.subjectId === cleanSubId);
      })
      .map(async (docSnap) => {
        await deleteDoc(docSnap.ref);
        deletedCount++;
        deletedIds.push(docSnap.id);
      });
    await Promise.all(deletePromises);
  } catch (error: any) {
    console.error('[QuizService] Error deleting questions for chapter from Firestore:', error);
  }

  cleanLocalStorageQuestions(deletedIds);
  return { success: true, count: deletedCount };
}

/**
 * Delete all existing quiz questions for a specific lecture.
 * Used during slide updates or full quiz regenerations to ensure old and new questions are never mixed.
 */
export async function deleteQuizQuestionsByLecture(
  lectureId: string
): Promise<{ success: boolean; count: number; error?: string }> {
  if (!lectureId) return { success: false, count: 0, error: 'Lecture ID is required' };
  const trimmedLecId = lectureId.trim();
  let deletedCount = 0;

  try {
    const q = query(
      collection(db, QUIZ_QUESTIONS_COLLECTION),
      where('lectureId', '==', trimmedLecId)
    );
    const snapshot = await getDocs(q);
    const deletePromises = snapshot.docs.map(async (docSnap) => {
      await deleteDoc(docSnap.ref);
      deletedCount++;
    });
    await Promise.all(deletePromises);
  } catch (error: any) {
    console.error('[QuizService] Error deleting questions for lecture from Firestore:', error);
  }

  // Also clean local storage cache
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const local = JSON.parse(localStorage.getItem('nexora_local_quiz_questions') || '[]');
      if (Array.isArray(local)) {
        const filtered = local.filter(
          (q: QuizQuestion) => !q.lectureId || q.lectureId.trim() !== trimmedLecId
        );
        localStorage.setItem('nexora_local_quiz_questions', JSON.stringify(filtered));
      }
    }
  } catch (e) {
    console.warn('[QuizService] Local question cleanup error:', e);
  }

  return { success: true, count: deletedCount };
}

/**
 * STEP 6 Foundation: Save student quiz attempt for STEP 7 result & analytics processing
 */
export async function saveQuizAttempt(
  attempt: QuizAttempt
): Promise<{ success: boolean; id?: string; error?: string }> {
  const attemptId = attempt.attemptId || attempt.id || `attempt_${Date.now()}`;
  const activeUid = auth.currentUser?.uid;
  const payload: QuizAttempt = JSON.parse(
    JSON.stringify({
      ...attempt,
      id: attemptId,
      attemptId,
      studentId: activeUid || attempt.studentId,
      studentEmail: auth.currentUser?.email || attempt.studentEmail || '',
      submittedAt: attempt.submittedAt || new Date().toISOString(),
    })
  );

  // Always cache locally for instant offline/fallback access
  try {
    const localAttempts = JSON.parse(localStorage.getItem('nexora_saved_attempts') || '[]');
    const filtered = Array.isArray(localAttempts)
      ? localAttempts.filter((a: QuizAttempt) => (a.id || a.attemptId) !== attemptId)
      : [];
    filtered.push(payload);
    localStorage.setItem('nexora_saved_attempts', JSON.stringify(filtered));
  } catch (e) {
    console.warn('[QuizService] Error saving fallback attempt to localStorage:', e);
  }

  if (!activeUid) {
    return { success: true, id: attemptId };
  }

  try {
    const docRef = doc(db, QUIZ_ATTEMPTS_COLLECTION, attemptId);
    await setDoc(docRef, payload);
    return { success: true, id: attemptId };
  } catch (error: any) {
    console.warn('[QuizService] Quiz attempt Firestore save notice (cached locally):', error);
    return { success: true, id: attemptId, error: error?.message };
  }
}

function mergeLocalSavedQuizAttempts(
  attemptMap: Map<string, QuizAttempt>,
  effectiveStudentId: string,
  studentId: string,
  studentEmail?: string
): boolean {
  let foundLocal = false;
  try {
    const localSaved = JSON.parse(localStorage.getItem('nexora_saved_attempts') || '[]');
    if (Array.isArray(localSaved)) {
      localSaved.forEach((data: QuizAttempt) => {
        if (
          (data.studentId === effectiveStudentId || data.studentId === studentId || (studentEmail && data.studentEmail === studentEmail)) &&
          (data.status === 'completed' || data.status === 'auto_submitted')
        ) {
          const key = data.id || data.attemptId;
          if (!attemptMap.has(key)) {
            attemptMap.set(key, data);
          }
          foundLocal = true;
        }
      });
    }
  } catch (e) {
    console.warn('[QuizService] Error parsing local saved attempts:', e);
  }
  return foundLocal;
}

/**
 * Synchronous read of already-cached quiz attempts for a student (0 network, 0 Firestore calls).
 */
export function getCachedStudentQuizAttemptsSync(
  studentId: string,
  studentEmail?: string
): { attempts: QuizAttempt[]; hasCached: boolean } {
  const activeUid = auth.currentUser?.uid;
  const effectiveStudentId = activeUid || studentId;
  if (!effectiveStudentId && !studentEmail) {
    return { attempts: [], hasCached: false };
  }

  const attemptMap = new Map<string, QuizAttempt>();
  const cacheKey = effectiveStudentId ? `u:${effectiveStudentId}:quizAttempts` : '';
  const hasCachedEntry = Boolean(cacheKey && hasCachedViewDataSync(cacheKey));
  const cached = cacheKey ? getCachedViewDataSync<QuizAttempt[]>(cacheKey) : undefined;
  if (Array.isArray(cached)) {
    cached.forEach((data) => {
      if (data && (data.status === 'completed' || data.status === 'auto_submitted')) {
        attemptMap.set(data.id || data.attemptId, data);
      }
    });
  }

  const foundLocal = mergeLocalSavedQuizAttempts(attemptMap, effectiveStudentId, studentId, studentEmail);
  const attempts = Array.from(attemptMap.values());
  attempts.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
  return { attempts, hasCached: hasCachedEntry || foundLocal };
}

/**
 * STEP 8 Foundation: Fetch submitted quiz attempts for a specific student only
 */
export async function getStudentQuizAttempts(studentId: string, studentEmail?: string): Promise<QuizAttempt[]> {
  const activeUid = auth.currentUser?.uid;
  const effectiveStudentId = activeUid || studentId;
  if (!effectiveStudentId && !studentEmail) return [];

  const attemptMap = new Map<string, QuizAttempt>();
  let firestoreSucceeded = false;

  if (activeUid) {
    try {
      const q = query(
        collection(db, QUIZ_ATTEMPTS_COLLECTION),
        where('studentId', '==', activeUid)
      );
      const snapshot = await getDocs(q);
      firestoreSucceeded = true;
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as QuizAttempt;
        if (
          (data.studentId === activeUid || data.studentId === studentId || (studentEmail && data.studentEmail === studentEmail)) &&
          (data.status === 'completed' || data.status === 'auto_submitted')
        ) {
          attemptMap.set(data.id || data.attemptId, data);
        }
      });
    } catch (error) {
      console.warn('[QuizService] Student quiz attempts Firestore fetch notice (using local cache):', error);
      // Preserve previously cached attempts on transient offline/quota failures
      const fallbackCached = getCachedViewDataSync<QuizAttempt[]>(`u:${effectiveStudentId}:quizAttempts`);
      if (Array.isArray(fallbackCached)) {
        fallbackCached.forEach((data) => {
          if (data && (data.status === 'completed' || data.status === 'auto_submitted')) {
            attemptMap.set(data.id || data.attemptId, data);
          }
        });
      }
    }
  }

  // Combine with fallback local attempts for this student
  mergeLocalSavedQuizAttempts(attemptMap, effectiveStudentId, studentId, studentEmail);

  const result = Array.from(attemptMap.values());
  // Sort descending by submittedAt date
  result.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

  if (effectiveStudentId && (firestoreSucceeded || result.length > 0)) {
    setCachedViewData(`u:${effectiveStudentId}:quizAttempts`, result);
  }
  return result;
}
