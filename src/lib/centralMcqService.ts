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
  serverTimestamp,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import {
  McqSubject,
  McqChapter,
  CentralMcqQuestion,
  McqImportHistory,
  CourseMcqLink,
  McqImportResult,
} from '../types';

import {
  normalizeMcqText,
  generateContentHash,
  validateMcqQuestionCandidate,
} from './centralMcqValidation';

export { normalizeMcqText, generateContentHash, validateMcqQuestionCandidate };

export const MCQ_SUBJECTS_COLLECTION = 'mcqSubjects';
export const MCQ_CHAPTERS_COLLECTION = 'mcqChapters';
export const CENTRAL_MCQ_BANK_COLLECTION = 'centralMcqBank';
export const MCQ_IMPORT_HISTORY_COLLECTION = 'mcqImportHistory';
export const COURSE_MCQ_LINKS_COLLECTION = 'courseMcqLinks';
export const AI_MCQ_GENERATION_JOBS_COLLECTION = 'aiMcqGenerationJobs';
export const CHAPTER_MCQ_TARGETS_COLLECTION = 'chapterMcqTargets';
export const MCQ_AUTO_BACKFILL_STATE_COLLECTION = 'mcqAutoBackfillState';
export const GEMINI_QUOTA_STATE_COLLECTION = 'geminiQuotaState';
export const AI_QUOTA_HISTORY_COLLECTION = 'aiQuotaHistory';

/**
 * Ensures a global subject exists in 'mcqSubjects' and returns its stable global subject ID.
 */
export async function getOrCreateGlobalSubject(subjectName: string): Promise<string> {
  const cleanName = String(subjectName || '').trim();
  if (!cleanName) throw new Error('Subject name is mandatory.');
  const norm = normalizeMcqText(cleanName);
  const subjectId = `sub_g_${norm.replace(/\s+/g, '_').slice(0, 48)}`;

  const subRef = doc(db, MCQ_SUBJECTS_COLLECTION, subjectId);
  const subSnap = await getDoc(subRef);

  if (!subSnap.exists()) {
    const newSubject: McqSubject = {
      id: subjectId,
      name: cleanName,
      normalizedName: norm,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await setDoc(subRef, newSubject);
  }

  return subjectId;
}

/**
 * Ensures a global chapter exists in 'mcqChapters' under the given global subject ID.
 */
export async function getOrCreateGlobalChapter(globalSubjectId: string, chapterName: string): Promise<string> {
  const cleanName = String(chapterName || '').trim();
  if (!cleanName) throw new Error('Chapter name is mandatory.');
  const norm = normalizeMcqText(cleanName);
  const chapterId = `chap_g_${globalSubjectId}_${norm.replace(/\s+/g, '_').slice(0, 48)}`;

  const chapRef = doc(db, MCQ_CHAPTERS_COLLECTION, chapterId);
  const chapSnap = await getDoc(chapRef);

  if (!chapSnap.exists()) {
    const newChapter: McqChapter = {
      id: chapterId,
      subjectId: globalSubjectId,
      name: cleanName,
      normalizedName: norm,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await setDoc(chapRef, newChapter);
  }

  return chapterId;
}

import type {
  McqImportPreviewIssue,
  McqImportPreviewResult,
} from '../types';

export function extractMcqItemsFromRawJson(rawJsonData: any): any[] {
  if (Array.isArray(rawJsonData)) {
    return rawJsonData;
  }
  if (rawJsonData && typeof rawJsonData === 'object') {
    if (Array.isArray(rawJsonData.questions)) return rawJsonData.questions;
    if (Array.isArray(rawJsonData.mcqs)) return rawJsonData.mcqs;
    return [rawJsonData];
  }
  return [];
}

export function resolveImportSubjectAndChapterIds(params: {
  raw: any;
  subjectsById: Map<string, McqSubject>;
  subjectsByNorm: Map<string, McqSubject>;
  chaptersById: Map<string, McqChapter>;
  chaptersBySubAndNorm: Map<string, McqChapter>;
}):
  | {
      ok: true;
      mode: 'existing' | 'create_by_name';
      subjectId: string;
      subjectName: string;
      chapterId: string;
      chapterName: string;
    }
  | {
      ok: false;
      reason: string;
      chapterRef?: string;
    } {
  const { raw, subjectsById, subjectsByNorm, chaptersById, chaptersBySubAndNorm } = params;

  const explicitSubId = String(raw?.globalSubjectId || raw?.subjectId || '').trim();
  const rawSubName = String(raw?.subjectName || raw?.subject || raw?.sub || '').trim();
  const explicitChapId = String(raw?.globalChapterId || raw?.chapterId || '').trim();
  const rawChapName = String(raw?.chapterName || raw?.chapter || raw?.chap || '').trim();

  // 1. Resolve Subject
  let matchedSubject: McqSubject | undefined;
  if (explicitSubId) {
    matchedSubject = subjectsById.get(explicitSubId);
    if (!matchedSubject) {
      return {
        ok: false,
        reason: `Unknown Subject ID "${explicitSubId}" not found in Central MCQ catalog.`,
        chapterRef: explicitChapId || rawChapName,
      };
    }
  } else if (rawSubName) {
    matchedSubject = subjectsByNorm.get(normalizeMcqText(rawSubName));
  } else {
    return {
      ok: false,
      reason: 'Missing Subject identifier (globalSubjectId/subjectId or subjectName).',
      chapterRef: explicitChapId || rawChapName,
    };
  }

  // 2. Reject explicit uncertain / unmapped markers immediately
  if (
    explicitChapId &&
    ['uncertain', 'unmapped', 'unknown', 'none', 'na', 'n/a'].includes(explicitChapId.toLowerCase())
  ) {
    return {
      ok: false,
      reason: 'Question chapter was marked uncertain/unmapped and requires manual review.',
      chapterRef: explicitChapId,
    };
  }

  // 3. Resolve Chapter when explicit globalChapterId / chapterId is supplied
  if (explicitChapId) {
    const matchedChapter = chaptersById.get(explicitChapId);
    if (!matchedChapter) {
      return {
        ok: false,
        reason: `Unknown Chapter ID "${explicitChapId}" not found in Firestore mcqChapters.`,
        chapterRef: explicitChapId,
      };
    }
    if (matchedSubject && matchedChapter.subjectId !== matchedSubject.id) {
      return {
        ok: false,
        reason: `Chapter ID "${explicitChapId}" belongs to a different Subject ("${matchedChapter.subjectId}", expected "${matchedSubject.id}").`,
        chapterRef: explicitChapId,
      };
    }
    const finalSub = matchedSubject || subjectsById.get(matchedChapter.subjectId);
    return {
      ok: true,
      mode: 'existing',
      subjectId: finalSub?.id || matchedChapter.subjectId,
      subjectName: finalSub?.name || rawSubName || matchedChapter.subjectId,
      chapterId: matchedChapter.id,
      chapterName: matchedChapter.name,
    };
  }

  // 4. Legacy name-only JSON support (no explicit chapterId supplied)
  const effectiveChapName = rawChapName || 'General Chapter';
  const effectiveSubName = matchedSubject?.name || rawSubName || 'General Subject';

  if (matchedSubject) {
    const existingChap = chaptersBySubAndNorm.get(
      `${matchedSubject.id}::${normalizeMcqText(effectiveChapName)}`
    );
    if (existingChap) {
      return {
        ok: true,
        mode: 'existing',
        subjectId: matchedSubject.id,
        subjectName: matchedSubject.name,
        chapterId: existingChap.id,
        chapterName: existingChap.name,
      };
    }
  }

  return {
    ok: true,
    mode: 'create_by_name',
    subjectId: matchedSubject?.id || '',
    subjectName: effectiveSubName,
    chapterId: '',
    chapterName: effectiveChapName,
  };
}

/**
 * Pure & async pre-import preview analyzer: validates schema, Subject/Chapter IDs,
 * and checks both intra-file and database duplicates BEFORE writing to Firestore.
 */
export async function analyzeCentralMcqJsonForPreview(params: {
  rawJsonData: any;
  subjects: McqSubject[];
  chapters: McqChapter[];
  existingHashes: Set<string>;
}): Promise<McqImportPreviewResult> {
  const { rawJsonData, subjects, chapters, existingHashes } = params;
  const items = extractMcqItemsFromRawJson(rawJsonData);

  const subjectsById = new Map<string, McqSubject>();
  const subjectsByNorm = new Map<string, McqSubject>();
  for (const s of subjects) {
    if (!s?.id) continue;
    subjectsById.set(s.id, s);
    const norm = normalizeMcqText(s.normalizedName || s.name);
    if (norm) subjectsByNorm.set(norm, s);
  }

  const chaptersById = new Map<string, McqChapter>();
  const chaptersBySubAndNorm = new Map<string, McqChapter>();
  for (const c of chapters) {
    if (!c?.id) continue;
    chaptersById.set(c.id, c);
    if (c.subjectId) {
      chaptersBySubAndNorm.set(`${c.subjectId}::${normalizeMcqText(c.normalizedName || c.name)}`, c);
    }
  }

  const seenHashes = new Set<string>(existingHashes);
  const issues: McqImportPreviewIssue[] = [];
  const sampleQuestions: McqImportPreviewResult['sampleQuestions'] = [];
  const detectedSubjectCounts = new Map<string, { subjectId: string; subjectName: string; count: number }>();

  let validCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;
  let unmappedCount = 0;

  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    const itemNumber = i + 1;
    const questionPreview = String(raw?.question || raw?.text || '').trim().slice(0, 90);

    const validation = validateMcqQuestionCandidate(raw, {
      minOptionsCount: 2,
      allowDefaultExplanation: true,
      rejectMetadataQuestions: false,
    });

    if (!validation.valid || !validation.sanitized) {
      invalidCount++;
      issues.push({
        itemNumber,
        status: 'invalid',
        reason: validation.reason || 'Validation failed.',
        questionPreview,
      });
      continue;
    }

    const mapping = resolveImportSubjectAndChapterIds({
      raw,
      subjectsById,
      subjectsByNorm,
      chaptersById,
      chaptersBySubAndNorm,
    });

    if ('reason' in mapping) {
      unmappedCount++;
      issues.push({
        itemNumber,
        status: 'unmapped',
        reason: mapping.reason,
        questionPreview,
        chapterRef: mapping.chapterRef,
      });
      continue;
    }

    const contentHash = await generateContentHash(
      validation.sanitized.question,
      validation.sanitized.options
    );

    if (seenHashes.has(contentHash)) {
      duplicateCount++;
      issues.push({
        itemNumber,
        status: 'duplicate',
        reason: 'Duplicate MCQ (already present in Central Bank or repeated inside JSON).',
        questionPreview,
      });
      continue;
    }

    seenHashes.add(contentHash);
    validCount++;

    const subKey = mapping.subjectId || `name::${normalizeMcqText(mapping.subjectName)}`;
    const existingSubEntry = detectedSubjectCounts.get(subKey);
    if (existingSubEntry) {
      existingSubEntry.count++;
    } else {
      detectedSubjectCounts.set(subKey, {
        subjectId: mapping.subjectId || '(new)',
        subjectName: mapping.subjectName,
        count: 1,
      });
    }

    if (sampleQuestions.length < 6) {
      sampleQuestions.push({
        question: validation.sanitized.question,
        subjectId: mapping.subjectId || '(new)',
        subjectName: mapping.subjectName,
        chapterId: mapping.chapterId || '(new)',
        chapterName: mapping.chapterName,
        board: validation.sanitized.board,
        year: validation.sanitized.year,
        importance: validation.sanitized.importance,
      });
    }
  }

  return {
    totalCount: items.length,
    validCount,
    duplicateCount,
    invalidCount,
    unmappedCount,
    issues,
    sampleQuestions,
    detectedSubjects: Array.from(detectedSubjectCounts.values()),
  };
}

/**
 * Fetches live Firestore catalog + existing hashes and runs full pre-import preview analysis.
 */
export async function previewCentralMcqJsonImport(
  rawJsonData: any
): Promise<McqImportPreviewResult> {
  const [subjects, chapters, existingSnap] = await Promise.all([
    getCentralMcqSubjects(),
    getCentralMcqChapters(),
    getDocs(collection(db, CENTRAL_MCQ_BANK_COLLECTION)).catch(() => null),
  ]);

  const existingHashes = new Set<string>();
  if (existingSnap) {
    existingSnap.forEach((d) => {
      const data = d.data();
      if (data?.contentHash) existingHashes.add(data.contentHash);
    });
  }

  return analyzeCentralMcqJsonForPreview({
    rawJsonData,
    subjects,
    chapters,
    existingHashes,
  });
}

/**
 * Parses and validates incoming JSON MCQ data, verifying Subject & Chapter IDs,
 * performing duplicate detection via content hashes, batch chunking into Firestore,
 * and refreshing Course chapter links automatically.
 */
export async function importCentralMcqBatch(
  filename: string,
  rawJsonData: any,
  adminUid: string,
  adminEmail?: string
): Promise<McqImportResult> {
  const errors: string[] = [];
  let totalCount = 0;
  let insertedCount = 0;
  let duplicateCount = 0;
  let rejectedCount = 0;
  let failedCount = 0;

  const importId = `imp_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
  const importedAt = new Date().toISOString();

  // 1. Parse JSON structure safely
  const items = extractMcqItemsFromRawJson(rawJsonData);

  totalCount = items.length;
  if (totalCount === 0) {
    return {
      success: false,
      importId,
      totalCount: 0,
      insertedCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      failedCount: 0,
      errors: ['No valid MCQ questions found in JSON data.'],
    };
  }

  // Preload existing catalogs & content hashes to validate IDs accurately and prevent duplicates
  const [existingSubjects, existingChapters, existingBankSnap] = await Promise.all([
    getCentralMcqSubjects(),
    getCentralMcqChapters(),
    getDocs(collection(db, CENTRAL_MCQ_BANK_COLLECTION)).catch((err) => {
      console.warn('[CentralMcqService] Warning preloading existing hashes:', err);
      return null;
    }),
  ]);

  const subjectsById = new Map<string, McqSubject>();
  const subjectsByNorm = new Map<string, McqSubject>();
  for (const s of existingSubjects) {
    if (!s?.id) continue;
    subjectsById.set(s.id, s);
    const norm = normalizeMcqText(s.normalizedName || s.name);
    if (norm) subjectsByNorm.set(norm, s);
  }

  const chaptersById = new Map<string, McqChapter>();
  const chaptersBySubAndNorm = new Map<string, McqChapter>();
  for (const c of existingChapters) {
    if (!c?.id) continue;
    chaptersById.set(c.id, c);
    if (c.subjectId) {
      chaptersBySubAndNorm.set(`${c.subjectId}::${normalizeMcqText(c.normalizedName || c.name)}`, c);
    }
  }

  const existingHashes = new Set<string>();
  if (existingBankSnap) {
    existingBankSnap.forEach((d) => {
      const data = d.data();
      if (data?.contentHash) existingHashes.add(data.contentHash);
    });
  }

  const validQuestionsToInsert: CentralMcqQuestion[] = [];

  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    const itemNum = i + 1;

    const validation = validateMcqQuestionCandidate(raw, {
      minOptionsCount: 2,
      allowDefaultExplanation: true,
      rejectMetadataQuestions: false,
    });

    if (!validation.valid || !validation.sanitized) {
      rejectedCount++;
      errors.push(`Item #${itemNum}: ${validation.reason || 'Validation failed.'}`);
      continue;
    }

    const mapping = resolveImportSubjectAndChapterIds({
      raw,
      subjectsById,
      subjectsByNorm,
      chaptersById,
      chaptersBySubAndNorm,
    });

    if ('reason' in mapping) {
      rejectedCount++;
      errors.push(`Item #${itemNum}: ${mapping.reason}`);
      continue;
    }

    const { question: questionText, options, correctAnswer, explanation, board, year, importance } =
      validation.sanitized;

    try {
      let globalSubjectId = mapping.subjectId;
      let globalChapterId = mapping.chapterId;

      if (!globalSubjectId) {
        globalSubjectId = await getOrCreateGlobalSubject(mapping.subjectName);
        if (!subjectsById.has(globalSubjectId)) {
          const createdSub: McqSubject = {
            id: globalSubjectId,
            name: mapping.subjectName,
            normalizedName: normalizeMcqText(mapping.subjectName),
          };
          subjectsById.set(globalSubjectId, createdSub);
          subjectsByNorm.set(createdSub.normalizedName, createdSub);
        }
      }

      if (!globalChapterId) {
        globalChapterId = await getOrCreateGlobalChapter(globalSubjectId, mapping.chapterName);
        if (!chaptersById.has(globalChapterId)) {
          const createdChap: McqChapter = {
            id: globalChapterId,
            subjectId: globalSubjectId,
            name: mapping.chapterName,
            normalizedName: normalizeMcqText(mapping.chapterName),
          };
          chaptersById.set(globalChapterId, createdChap);
          chaptersBySubAndNorm.set(
            `${globalSubjectId}::${createdChap.normalizedName}`,
            createdChap
          );
        }
      }

      const contentHash = await generateContentHash(questionText, options);

      if (existingHashes.has(contentHash)) {
        duplicateCount++;
        continue;
      }
      existingHashes.add(contentHash);

      const qId = `mcq_c_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
      const newMcq: CentralMcqQuestion = {
        id: qId,
        questionId: qId,
        globalSubjectId,
        globalChapterId,
        question: questionText,
        options,
        correctAnswer,
        explanation,
        board,
        year,
        importance,
        source: String(raw.source || 'json_import').trim(),
        importId,
        contentHash,
        status: 'active',
        createdAt: importedAt,
        updatedAt: importedAt,
        createdBy: adminEmail || adminUid,
      };

      validQuestionsToInsert.push(newMcq);
    } catch (parseErr: any) {
      failedCount++;
      errors.push(`Item #${itemNum}: Subject/Chapter mapping error: ${parseErr?.message || parseErr}`);
    }
  }

  const affectedChapterIdsSet = new Set<string>();

  // 2. Perform chunked Firestore writes (batches of 400 documents max)
  const CHUNK_SIZE = 400;
  for (let c = 0; c < validQuestionsToInsert.length; c += CHUNK_SIZE) {
    const chunk = validQuestionsToInsert.slice(c, c + CHUNK_SIZE);
    try {
      const batch = writeBatch(db);
      for (const item of chunk) {
        const docRef = doc(db, CENTRAL_MCQ_BANK_COLLECTION, item.id);
        batch.set(docRef, item);
      }
      await batch.commit();
      insertedCount += chunk.length;
      for (const item of chunk) {
        if (item.globalChapterId) affectedChapterIdsSet.add(item.globalChapterId);
      }
    } catch (batchErr: any) {
      failedCount += chunk.length;
      errors.push(`Batch commit error at chunk ${c}: ${batchErr?.message || batchErr}`);
    }
  }

  const overallStatus =
    insertedCount > 0 && failedCount === 0 && rejectedCount === 0
      ? 'success'
      : insertedCount > 0
      ? 'partial'
      : 'failed';

  // 3. Record import history in mcqImportHistory
  const historyId = `hist_${importId}`;
  try {
    const historyDoc: McqImportHistory = {
      id: historyId,
      filename: filename || 'mcq_import.json',
      importedAt,
      adminId: adminUid,
      adminEmail: adminEmail || '',
      totalCount,
      insertedCount,
      duplicateCount,
      rejectedCount,
      failedCount,
      status: overallStatus,
      errors: errors.slice(0, 50),
    };
    await setDoc(doc(db, MCQ_IMPORT_HISTORY_COLLECTION, historyId), historyDoc);
  } catch (histErr) {
    console.warn('[CentralMcqService] Warning saving import history:', histErr);
  }

  // 4. Automatically sync courseMcqLinks so all matching Course Chapters expose imported Central MCQs
  if (insertedCount > 0) {
    void import('./courseMcqLinkService')
      .then(({ syncAllCourseMcqLinksInFirestore }) => syncAllCourseMcqLinksInFirestore())
      .catch(() => {});
  }

  return {
    success: insertedCount > 0,
    importId,
    totalCount,
    insertedCount,
    duplicateCount,
    rejectedCount,
    failedCount,
    errors,
    affectedChapterIds: Array.from(affectedChapterIdsSet),
  };
}

export async function getCentralMcqSubjects(): Promise<McqSubject[]> {
  try {
    const snap = await getDocs(collection(db, MCQ_SUBJECTS_COLLECTION));
    return snap.docs.map((d) => d.data() as McqSubject);
  } catch (err) {
    console.warn('[CentralMcqService] Error fetching subjects:', err);
    return [];
  }
}

export async function getCentralMcqChapters(subjectId?: string): Promise<McqChapter[]> {
  try {
    let q = query(collection(db, MCQ_CHAPTERS_COLLECTION));
    if (subjectId) {
      q = query(collection(db, MCQ_CHAPTERS_COLLECTION), where('subjectId', '==', subjectId));
    }
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as McqChapter);
  } catch (err) {
    console.warn('[CentralMcqService] Error fetching chapters:', err);
    return [];
  }
}

export async function getAllCentralMcqQuestions(): Promise<CentralMcqQuestion[]> {
  try {
    const snap = await getDocs(collection(db, CENTRAL_MCQ_BANK_COLLECTION));
    return snap.docs.map((d) => d.data() as CentralMcqQuestion);
  } catch (err) {
    console.warn('[CentralMcqService] Error fetching all central MCQs:', err);
    return [];
  }
}

export async function updateCentralMcqQuestion(questionId: string, updates: Partial<CentralMcqQuestion>): Promise<boolean> {
  try {
    const ref = doc(db, CENTRAL_MCQ_BANK_COLLECTION, questionId);
    await updateDoc(ref, {
      ...updates,
      updatedAt: new Date().toISOString(),
    });
    return true;
  } catch (err) {
    console.error('[CentralMcqService] Error updating MCQ:', err);
    return false;
  }
}

export async function deleteCentralMcqQuestion(questionId: string): Promise<boolean> {
  try {
    await deleteDoc(doc(db, CENTRAL_MCQ_BANK_COLLECTION, questionId));
    return true;
  } catch (err) {
    console.error('[CentralMcqService] Error deleting MCQ:', err);
    return false;
  }
}

export async function bulkDeleteCentralMcqQuestions(questionIds: string[]): Promise<boolean> {
  try {
    const batch = writeBatch(db);
    for (const id of questionIds) {
      batch.delete(doc(db, CENTRAL_MCQ_BANK_COLLECTION, id));
    }
    await batch.commit();
    return true;
  } catch (err) {
    console.error('[CentralMcqService] Error bulk deleting MCQs:', err);
    return false;
  }
}

/**
 * Fetches all central MCQ questions matching a global subject and chapter
 */
export async function getCentralMcqQuestions(globalSubjectId: string, globalChapterId: string): Promise<CentralMcqQuestion[]> {
  if (!globalSubjectId || !globalChapterId) return [];
  try {
    const q = query(
      collection(db, CENTRAL_MCQ_BANK_COLLECTION),
      where('globalSubjectId', '==', globalSubjectId),
      where('globalChapterId', '==', globalChapterId),
      where('status', '==', 'active')
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CentralMcqQuestion);
  } catch (err) {
    console.warn('[CentralMcqService] Error fetching central MCQs:', err);
    return [];
  }
}

/**
 * Fetches all import history records (Admin only)
 */
export async function getMcqImportHistories(): Promise<McqImportHistory[]> {
  try {
    const snap = await getDocs(collection(db, MCQ_IMPORT_HISTORY_COLLECTION));
    const list = snap.docs.map((d) => d.data() as McqImportHistory);
    list.sort((a, b) => new Date(b.importedAt).getTime() - new Date(a.importedAt).getTime());
    return list;
  } catch (err) {
    console.warn('[CentralMcqService] Error fetching import history:', err);
    return [];
  }
}
