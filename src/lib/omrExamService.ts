import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, confirmFirestoreWrite, db, formatFirestoreErrorMessage } from './firebase';
import { getCachedViewDataSync, removeCachedViewData, setCachedViewData } from './appViewCache';
import { sanitizeExamImageUrl, sanitizeOptionImages } from './examLogic';
import type {
  OmrExam,
  OmrExamStatus,
  OmrQuestionSet,
  OmrQuestionSetAnswerEntry,
  OmrSetCode,
  QuizQuestion,
} from '../types';

export const OMR_EXAMS_COLLECTION = 'omrExams';
export const OMR_EXAM_PUBLIC_COLLECTION = 'omrExamPublic';
export const MAX_OMR_QUESTIONS = 40;

export function normalizeSafeOmrPdfUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString().slice(0, 1000);
  } catch {
    return null;
  }
}

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

function throwOmrFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string,
  diagnostics?: Record<string, unknown>
): never {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
    },
    ...(diagnostics ? { diagnostics } : {}),
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(formatFirestoreErrorMessage(error, errInfo.error));
}

export const OMR_SET_METADATA: Record<OmrSetCode, { setCode: OmrSetCode; setLabel: string }> = {
  A: { setCode: 'A', setLabel: 'Set A (ক)' },
  B: { setCode: 'B', setLabel: 'Set B (খ)' },
  C: { setCode: 'C', setLabel: 'Set C (গ)' },
  D: { setCode: 'D', setLabel: 'Set D (ঘ)' },
};

const OPTION_LETTERS: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];

export function shuffleArrayCopy<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildSingleOmrSet(
  setCode: OmrSetCode,
  orderedQuestions: QuizQuestion[]
): OmrQuestionSet {
  const questionIds: string[] = [];
  const answerMap: Record<string, OmrQuestionSetAnswerEntry> = {};
  const questionOrderMap: Record<string, number> = {};

  orderedQuestions.forEach((q, idx) => {
    const position = idx + 1;
    const qId = String(q.id || q.questionId).trim();
    const ansIndex = typeof q.correctAnswer === 'number' ? q.correctAnswer : -1;
    if (ansIndex < 0 || ansIndex > 3) {
      throw new Error(`Question "${q.question.slice(0, 40)}" is missing a valid answer (A-D).`);
    }

    questionIds.push(qId);
    questionOrderMap[qId] = position;
    answerMap[String(position)] = {
      position,
      questionId: qId,
      ...(q.externalQuestionId ? { externalQuestionId: q.externalQuestionId } : {}),
      correctAnswer: OPTION_LETTERS[ansIndex],
    };
  });

  return {
    setCode,
    setLabel: OMR_SET_METADATA[setCode].setLabel,
    questionIds,
    answerMap,
    questionOrderMap,
  };
}

/**
 * Generates 4 independent shuffled sets (Set A/B/C/D) containing the exact same selected questions
 * with persisted position-to-answer mappings per set.
 */
export function generateFourOmrQuestionSets(
  selectedQuestions: QuizQuestion[],
  rng: () => number = Math.random
): {
  questionIds: string[];
  questionSets: {
    A: OmrQuestionSet;
    B: OmrQuestionSet;
    C: OmrQuestionSet;
    D: OmrQuestionSet;
  };
} {
  if (!Array.isArray(selectedQuestions) || selectedQuestions.length === 0) {
    throw new Error('At least 1 valid question must be selected to generate OMR sets.');
  }

  // Deduplicate selected questions while preserving order
  const uniqueMap = new Map<string, QuizQuestion>();
  for (const q of selectedQuestions) {
    const qId = String(q.id || q.questionId || '').trim();
    if (!qId) continue;
    if (typeof q.correctAnswer !== 'number' || q.correctAnswer < 0 || q.correctAnswer > 3) {
      throw new Error(
        `Question "${q.question?.slice(0, 50) || qId}" cannot be added to an OMR exam because correctAnswer is missing.`
      );
    }
    if (!uniqueMap.has(qId)) {
      uniqueMap.set(qId, { ...q, id: qId, questionId: q.questionId || qId });
    }
  }

  const dedupedQuestions = Array.from(uniqueMap.values());
  if (dedupedQuestions.length === 0) {
    throw new Error('At least 1 valid question must be selected to generate OMR sets.');
  }
  if (dedupedQuestions.length > MAX_OMR_QUESTIONS) {
    throw new Error(`Maximum ${MAX_OMR_QUESTIONS} MCQ questions allowed per OMR exam.`);
  }
  const canonicalQuestionIds = dedupedQuestions.map((q) => q.id);

  // Produce distinct permutations across Set A, B, C, D when pool size permits (>= 2 questions)
  const usedSignatures = new Set<string>();
  const pickDistinctShuffle = (): QuizQuestion[] => {
    let candidate = shuffleArrayCopy(dedupedQuestions, rng);
    if (dedupedQuestions.length < 2) return candidate;

    for (let attempt = 0; attempt < 8; attempt++) {
      const sig = candidate.map((q) => q.id).join('|');
      if (!usedSignatures.has(sig)) {
        usedSignatures.add(sig);
        return candidate;
      }
      candidate = shuffleArrayCopy(dedupedQuestions, rng);
    }
    usedSignatures.add(candidate.map((q) => q.id).join('|'));
    return candidate;
  };

  return {
    questionIds: canonicalQuestionIds,
    questionSets: {
      A: buildSingleOmrSet('A', pickDistinctShuffle()),
      B: buildSingleOmrSet('B', pickDistinctShuffle()),
      C: buildSingleOmrSet('C', pickDistinctShuffle()),
      D: buildSingleOmrSet('D', pickDistinctShuffle()),
    },
  };
}

export function canReshuffleExamSets(exam: Pick<OmrExam, 'status' | 'setsLocked' | 'hasStartedStudents'>): boolean {
  return exam.status !== 'published' && !exam.setsLocked && !exam.hasStartedStudents;
}

export interface SaveOmrExamInput {
  existingExam?: OmrExam | null;
  examName: string;
  courseId: string;
  courseTitle: string;
  subjectId: string;
  subjectTitle: string;
  subjectCodeId?: string | null;
  subjectCode: string;
  chapterId: string;
  chapterTitle: string;
  lectureIds: string[];
  lectureTitles: string[];
  selectedQuestions: QuizQuestion[];
  marksPerQuestion: number;
  negativeMarking: number;
  durationMinutes: number;
  startDateTime: string;
  endDateTime: string;
  onlineExamEnabled: boolean;
  omrExamEnabled: boolean;
  omrPdfUrl?: string | null;
  status: OmrExamStatus;
  forceRegenerateSets?: boolean;
  actorEmail: string;
}

export function validateOmrExamInput(input: SaveOmrExamInput): string | null {
  if (!input.examName.trim()) return 'Exam name is required.';
  if (!input.courseId.trim()) return 'Course is required.';
  if (!input.subjectId.trim()) return 'Subject is required.';
  if (!input.chapterId.trim()) return 'Chapter is required.';
  if (!input.lectureIds.length) return 'Select at least one Lecture.';
  if (!input.selectedQuestions.length) return 'Select at least one Question from the Lecture pool.';
  if (input.selectedQuestions.length > MAX_OMR_QUESTIONS) {
    return `Maximum ${MAX_OMR_QUESTIONS} questions allowed per OMR exam.`;
  }
  if (input.omrPdfUrl && input.omrPdfUrl.trim() && !normalizeSafeOmrPdfUrl(input.omrPdfUrl)) {
    return 'OMR PDF link must be a valid https:// or http:// URL.';
  }
  if (!Number.isFinite(input.marksPerQuestion) || input.marksPerQuestion <= 0 || input.marksPerQuestion > 100) {
    return 'Marks per question must be between 0.01 and 100.';
  }
  if (!Number.isFinite(input.negativeMarking) || input.negativeMarking < 0 || input.negativeMarking > 100) {
    return 'Negative marking must be between 0 and 100.';
  }
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 1 || input.durationMinutes > 600) {
    return 'Exam duration must be between 1 and 600 minutes.';
  }
  if (!input.startDateTime || !input.endDateTime) {
    return 'Start and end date/time are required.';
  }
  if (new Date(input.endDateTime).getTime() <= new Date(input.startDateTime).getTime()) {
    return 'End date/time must be after start date/time.';
  }
  if (!input.onlineExamEnabled && !input.omrExamEnabled) {
    return 'Enable at least one mode: Online Exam or OMR Exam.';
  }
  return null;
}

const ADMIN_OMR_EXAMS_CACHE_KEY = 'admin:omrExamList';

export async function listOmrExams(): Promise<OmrExam[]> {
  try {
    const q = query(
      collection(db, OMR_EXAMS_COLLECTION),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    const exams = snap.docs.map((d) => ({
      ...(d.data() as OmrExam),
      id: d.id,
    }));
    setCachedViewData(ADMIN_OMR_EXAMS_CACHE_KEY, exams);
    return exams;
  } catch (error) {
    console.warn('[OmrExamService] List notice (using cache):', error);
    const cached = getCachedViewDataSync<OmrExam[]>(ADMIN_OMR_EXAMS_CACHE_KEY);
    return Array.isArray(cached) ? cached : [];
  }
}

export async function saveOmrExam(input: SaveOmrExamInput): Promise<OmrExam> {
  const errMsg = validateOmrExamInput(input);
  if (errMsg) throw new Error(errMsg);

  const now = new Date().toISOString();
  const existing = input.existingExam || null;
  const examId = existing?.id || `omrexam_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const isLockedExisting = existing ? !canReshuffleExamSets(existing) : false;

  let questionIds: string[];
  let questionSets: OmrExam['questionSets'];
  let setsGeneratedAt: string;

  if (existing && isLockedExisting) {
    // Locked exam: NEVER reshuffle or mutate question sets
    questionIds = existing.questionIds;
    questionSets = existing.questionSets;
    setsGeneratedAt = existing.setsGeneratedAt;
  } else if (existing && !input.forceRegenerateSets) {
    const existingIdSig = [...existing.questionIds].sort().join('|');
    const nextIdSig = input.selectedQuestions.map((q) => q.id || q.questionId).sort().join('|');
    if (existingIdSig === nextIdSig) {
      questionIds = existing.questionIds;
      questionSets = existing.questionSets;
      setsGeneratedAt = existing.setsGeneratedAt;
    } else {
      const generated = generateFourOmrQuestionSets(input.selectedQuestions);
      questionIds = generated.questionIds;
      questionSets = generated.questionSets;
      setsGeneratedAt = now;
    }
  } else {
    const generated = generateFourOmrQuestionSets(input.selectedQuestions);
    questionIds = generated.questionIds;
    questionSets = generated.questionSets;
    setsGeneratedAt = now;
  }

  const totalQuestions = questionIds.length;
  const totalMarks = Number((totalQuestions * input.marksPerQuestion).toFixed(2));
  const setsLocked = existing?.setsLocked || input.status === 'published' || Boolean(existing?.hasStartedStudents);

  const safeActor = (input.actorEmail || 'Admin').trim().slice(0, 160) || 'Admin';
  const safeDuration = Math.max(1, Math.min(600, Math.round(Number(input.durationMinutes) || 1)));
  const safeSubjectCodeId =
    input.subjectCodeId && /^[a-zA-Z0-9_\-]+$/.test(input.subjectCodeId.trim()) && input.subjectCodeId.trim().length <= 128
      ? input.subjectCodeId.trim()
      : null;

  const payload: OmrExam = {
    id: examId,
    examName: input.examName.trim().slice(0, 300),
    courseId: input.courseId.trim().slice(0, 128),
    courseTitle: (input.courseTitle.trim() || input.courseId.trim()).slice(0, 300),
    subjectId: input.subjectId.trim().slice(0, 128),
    subjectTitle: (input.subjectTitle.trim() || input.subjectId.trim()).slice(0, 300),
    subjectCodeId: safeSubjectCodeId,
    subjectCode: input.subjectCode.trim().slice(0, 60),
    chapterId: input.chapterId.trim().slice(0, 128),
    chapterTitle: (input.chapterTitle.trim() || input.chapterId.trim()).slice(0, 300),
    lectureIds: input.lectureIds.map((id) => id.trim()).filter(Boolean).slice(0, 100),
    lectureTitles: input.lectureTitles.map((t) => t.trim() || 'Lecture').filter(Boolean).slice(0, 100),
    questionIds,
    totalQuestions: Math.round(totalQuestions),
    marksPerQuestion: Number(input.marksPerQuestion),
    negativeMarking: Number(input.negativeMarking),
    totalMarks,
    durationMinutes: safeDuration,
    startDateTime: input.startDateTime.slice(0, 64),
    endDateTime: input.endDateTime.slice(0, 64),
    onlineExamEnabled: Boolean(input.onlineExamEnabled),
    omrExamEnabled: Boolean(input.omrExamEnabled),
    omrPdfUrl:
      input.omrPdfUrl !== undefined
        ? normalizeSafeOmrPdfUrl(input.omrPdfUrl)
        : normalizeSafeOmrPdfUrl(existing?.omrPdfUrl),
    status: input.status,
    setsLocked,
    hasStartedStudents: Boolean(existing?.hasStartedStudents),
    setsGeneratedAt: setsGeneratedAt.slice(0, 64),
    questionSets,
    createdAt: (existing?.createdAt || now).slice(0, 64),
    updatedAt: now.slice(0, 64),
    createdBy: (existing?.createdBy || safeActor).slice(0, 160),
    updatedBy: safeActor,
  };

  const docRef = doc(db, OMR_EXAMS_COLLECTION, examId);
  const performWrite = async () => {
    if (existing) {
      await setDoc(docRef, payload, { merge: false });
      await confirmFirestoreWrite({ verifyDocRef: docRef });
    } else {
      await setDoc(docRef, payload);
      await confirmFirestoreWrite({ verifyDocRef: docRef, requireServerSnapExists: true });
    }
  };
  try {
    try {
      await performWrite();
    } catch (firstErr: any) {
      if (firstErr?.code === 'permission-denied' && auth.currentUser) {
        // Force-refresh ID token once in case email_verified/admin claim changed since login
        await auth.currentUser.getIdToken(true);
        await performWrite();
      } else {
        throw firstErr;
      }
    }
    await syncPublicExamProjection(payload, input.selectedQuestions);
    return payload;
  } catch (error) {
    throwOmrFirestoreError(
      error,
      existing ? OperationType.UPDATE : OperationType.CREATE,
      `${OMR_EXAMS_COLLECTION}/${examId}`,
      {
        idLen: payload.id.length,
        examNameLen: payload.examName.length,
        courseIdLen: payload.courseId.length,
        subjectIdLen: payload.subjectId.length,
        chapterIdLen: payload.chapterId.length,
        subjectCodeId: payload.subjectCodeId,
        subjectCodeLen: payload.subjectCode.length,
        lectureIdsCount: payload.lectureIds.length,
        lectureTitlesCount: payload.lectureTitles.length,
        questionIdsCount: payload.questionIds.length,
        totalQuestions: payload.totalQuestions,
        marksPerQuestion: payload.marksPerQuestion,
        negativeMarking: payload.negativeMarking,
        totalMarks: payload.totalMarks,
        durationMinutes: payload.durationMinutes,
        startDateTime: payload.startDateTime,
        endDateTime: payload.endDateTime,
        onlineExamEnabled: payload.onlineExamEnabled,
        omrExamEnabled: payload.omrExamEnabled,
        status: payload.status,
        setsLocked: payload.setsLocked,
        hasStartedStudents: payload.hasStartedStudents,
        questionSetKeys: Object.keys(payload.questionSets || {}),
        setSizes: {
          A: payload.questionSets?.A?.questionIds?.length ?? -1,
          B: payload.questionSets?.B?.questionIds?.length ?? -1,
          C: payload.questionSets?.C?.questionIds?.length ?? -1,
          D: payload.questionSets?.D?.questionIds?.length ?? -1,
        },
        createdByLen: payload.createdBy.length,
        updatedByLen: payload.updatedBy?.length ?? 0,
      }
    );
  }
}

async function syncPublicExamProjection(
  exam: OmrExam,
  selectedQuestions?: QuizQuestion[]
): Promise<void> {
  try {
    const publicRef = doc(db, OMR_EXAM_PUBLIC_COLLECTION, exam.id);
    // Build student-safe question snapshots (STRICTLY no correctAnswer, no explanation)
    const publicQuestions =
      Array.isArray(selectedQuestions) && selectedQuestions.length > 0
        ? exam.questionIds
            .map((qId) => {
              const found = selectedQuestions.find(
                (q) => String(q.id || q.questionId || '').trim() === qId
              );
              if (!found) return null;
              const safeImg = sanitizeExamImageUrl(found.questionImageUrl || found.imageUrl);
              const safeOptImgs = sanitizeOptionImages(found.optionImages);
              return {
                id: String(found.id || found.questionId).trim(),
                question: String(found.question || '').slice(0, 4000),
                options: (Array.isArray(found.options) ? found.options : ['A', 'B', 'C', 'D'])
                  .slice(0, 6)
                  .map((o) => String(o || '').slice(0, 1000)),
                ...(safeImg ? { imageUrl: safeImg } : {}),
                ...(safeOptImgs ? { optionImages: safeOptImgs } : {}),
              };
            })
            .filter(Boolean)
        : undefined;

    await setDoc(
      publicRef,
      {
        id: exam.id,
        examName: exam.examName,
        courseId: exam.courseId,
        courseTitle: exam.courseTitle,
        subjectId: exam.subjectId,
        subjectTitle: exam.subjectTitle,
        subjectCodeId: exam.subjectCodeId ?? null,
        subjectCode: exam.subjectCode,
        chapterId: exam.chapterId,
        chapterTitle: exam.chapterTitle,
        lectureIds: exam.lectureIds,
        lectureTitles: exam.lectureTitles,
        questionIds: exam.questionIds,
        totalQuestions: exam.totalQuestions,
        marksPerQuestion: exam.marksPerQuestion,
        negativeMarking: exam.negativeMarking,
        totalMarks: exam.totalMarks,
        durationMinutes: exam.durationMinutes,
        startDateTime: exam.startDateTime,
        endDateTime: exam.endDateTime,
        onlineExamEnabled: exam.onlineExamEnabled,
        omrExamEnabled: exam.omrExamEnabled,
        omrPdfUrl: normalizeSafeOmrPdfUrl(exam.omrPdfUrl),
        status: exam.status,
        setsLocked: exam.setsLocked,
        hasStartedStudents: exam.hasStartedStudents,
        setsGeneratedAt: exam.setsGeneratedAt,
        setLabels: {
          A: exam.questionSets?.A?.setLabel || 'Set A (ক)',
          B: exam.questionSets?.B?.setLabel || 'Set B (খ)',
          C: exam.questionSets?.C?.setLabel || 'Set C (গ)',
          D: exam.questionSets?.D?.setLabel || 'Set D (ঘ)',
        },
        ...(publicQuestions && publicQuestions.length > 0 ? { publicQuestions } : {}),
        updatedAt: exam.updatedAt,
      },
      { merge: true }
    );

    // Keep client SWR cache fresh so students see updates immediately with 0 extra reads
    removeCachedViewData(`pub:examList:${exam.courseId}`);
    if (publicQuestions && publicQuestions.length > 0) {
      const normalized = publicQuestions.map((q: any, idx: number) => ({
        id: q.id,
        position: idx + 1,
        question: q.question,
        options: q.options,
        ...(q.imageUrl ? { imageUrl: q.imageUrl } : {}),
        ...(q.optionImages ? { optionImages: q.optionImages } : {}),
      }));
      (['A', 'B', 'C', 'D'] as OmrSetCode[]).forEach((code) => {
        setCachedViewData(`pub:examQ:${exam.id}:${code}`, normalized);
      });
    } else {
      (['A', 'B', 'C', 'D'] as OmrSetCode[]).forEach((code) => {
        removeCachedViewData(`pub:examQ:${exam.id}:${code}`);
      });
    }
  } catch (err) {
    console.warn('[OmrExamService] Public projection sync notice:', err);
  }
}

export async function publishOmrExam(exam: OmrExam, actorEmail: string): Promise<OmrExam> {
  const updated: OmrExam = {
    ...exam,
    status: 'published',
    setsLocked: true,
    updatedAt: new Date().toISOString(),
    updatedBy: actorEmail || 'Admin',
  };
  const docRef = doc(db, OMR_EXAMS_COLLECTION, exam.id);
  try {
    await updateDoc(docRef, {
      status: 'published',
      setsLocked: true,
      updatedAt: updated.updatedAt,
      updatedBy: updated.updatedBy,
    });
    await confirmFirestoreWrite({ verifyDocRef: docRef }).catch(() => {});
    await syncPublicExamProjection(updated).catch(() => {});
  } catch (error) {
    console.warn('[OmrExamService] publishOmrExam quota/network fallback:', error);
  }
  return updated;
}

export async function deleteOmrExam(examId: string): Promise<void> {
  const docRef = doc(db, OMR_EXAMS_COLLECTION, examId);
  try {
    const snap = await getDoc(docRef);
    const courseId = snap.exists() ? String(snap.data()?.courseId || '') : '';
    if (snap.exists() && snap.data()?.hasStartedStudents) {
      throw new Error('Cannot delete an exam after students have started taking it.');
    }
    await deleteDoc(docRef);
    await deleteDoc(doc(db, OMR_EXAM_PUBLIC_COLLECTION, examId)).catch(() => {});
    if (courseId) removeCachedViewData(`pub:examList:${courseId}`);
    (['A', 'B', 'C', 'D'] as OmrSetCode[]).forEach((code) => {
      removeCachedViewData(`pub:examQ:${examId}:${code}`);
    });
    await confirmFirestoreWrite();
  } catch (error) {
    throwOmrFirestoreError(error, OperationType.DELETE, `${OMR_EXAMS_COLLECTION}/${examId}`);
  }
}
