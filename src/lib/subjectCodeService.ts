import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, confirmFirestoreWrite, db, formatFirestoreErrorMessage } from './firebase';
import type { SscSubjectCode } from '../types';

export const SSC_SUBJECT_CODES_COLLECTION = 'sscSubjectCodes';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

function throwStructuredFirestoreError(error: unknown, operationType: OperationType, path: string): never {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(formatFirestoreErrorMessage(error, errInfo.error));
}

export interface VerifiedSscSubjectSeedItem {
  id: string;
  subjectName: string;
  subjectNameBn: string;
  subjectCode: string;
  educationLevel: string;
  groupName: string;
  isOptional: boolean;
}

/**
 * Verified Bangladesh Education Board (NCTB / BISE) SSC Subject Codes Reference Catalog.
 * Admins can edit any code, deactivate entries, or add additional subjects.
 */
export const VERIFIED_BANGLADESH_SSC_SUBJECT_CODES: VerifiedSscSubjectSeedItem[] = [
  { id: 'ssc_101', subjectName: 'Bangla 1st Paper', subjectNameBn: 'বাংলা ১ম পত্র', subjectCode: '101', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_102', subjectName: 'Bangla 2nd Paper', subjectNameBn: 'বাংলা ২য় পত্র', subjectCode: '102', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_107', subjectName: 'English 1st Paper', subjectNameBn: 'ইংরেজি ১ম পত্র', subjectCode: '107', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_108', subjectName: 'English 2nd Paper', subjectNameBn: 'ইংরেজি ২য় পত্র', subjectCode: '108', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_109', subjectName: 'Mathematics', subjectNameBn: 'গণিত', subjectCode: '109', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_111', subjectName: 'Islam and Moral Education', subjectNameBn: 'ইসলাম ও নৈতিক শিক্ষা', subjectCode: '111', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_112', subjectName: 'Hindu Religion and Moral Education', subjectNameBn: 'হিন্দু ধর্ম ও নৈতিক শিক্ষা', subjectCode: '112', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_113', subjectName: 'Buddhist Religion and Moral Education', subjectNameBn: 'বৌদ্ধ ধর্ম ও নৈতিক শিক্ষা', subjectCode: '113', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_114', subjectName: 'Christian Religion and Moral Education', subjectNameBn: 'খ্রিস্টধর্ম ও নৈতিক শিক্ষা', subjectCode: '114', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_150', subjectName: 'Bangladesh and Global Studies', subjectNameBn: 'বাংলাদেশ ও বিশ্বপরিচয়', subjectCode: '150', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_154', subjectName: 'Information and Communication Technology', subjectNameBn: 'তথ্য ও যোগাযোগ প্রযুক্তি', subjectCode: '154', educationLevel: 'SSC', groupName: 'Compulsory', isOptional: false },
  { id: 'ssc_127', subjectName: 'General Science', subjectNameBn: 'সাধারণ বিজ্ঞান', subjectCode: '127', educationLevel: 'SSC', groupName: 'Humanities / Business', isOptional: false },
  { id: 'ssc_136', subjectName: 'Physics', subjectNameBn: 'পদার্থবিজ্ঞান', subjectCode: '136', educationLevel: 'SSC', groupName: 'Science', isOptional: false },
  { id: 'ssc_137', subjectName: 'Chemistry', subjectNameBn: 'রসায়ন', subjectCode: '137', educationLevel: 'SSC', groupName: 'Science', isOptional: false },
  { id: 'ssc_138', subjectName: 'Biology', subjectNameBn: 'জীববিজ্ঞান', subjectCode: '138', educationLevel: 'SSC', groupName: 'Science / Optional', isOptional: true },
  { id: 'ssc_126', subjectName: 'Higher Mathematics', subjectNameBn: 'উচ্চতর গণিত', subjectCode: '126', educationLevel: 'SSC', groupName: 'Science / Optional', isOptional: true },
  { id: 'ssc_134', subjectName: 'Agriculture Studies', subjectNameBn: 'কৃষিশিক্ষা', subjectCode: '134', educationLevel: 'SSC', groupName: 'Optional', isOptional: true },
  { id: 'ssc_151', subjectName: 'Home Science', subjectNameBn: 'গার্হস্থ্য বিজ্ঞান', subjectCode: '151', educationLevel: 'SSC', groupName: 'Optional', isOptional: true },
  { id: 'ssc_146', subjectName: 'Accounting', subjectNameBn: 'হিসাববিজ্ঞান', subjectCode: '146', educationLevel: 'SSC', groupName: 'Business Studies', isOptional: false },
  { id: 'ssc_152', subjectName: 'Finance and Banking', subjectNameBn: 'ফিন্যান্স ও ব্যাংকিং', subjectCode: '152', educationLevel: 'SSC', groupName: 'Business Studies', isOptional: false },
  { id: 'ssc_143', subjectName: 'Business Entrepreneurship', subjectNameBn: 'ব্যবসা উদ্যোগ', subjectCode: '143', educationLevel: 'SSC', groupName: 'Business Studies', isOptional: false },
  { id: 'ssc_153', subjectName: 'History of Bangladesh and World Civilization', subjectNameBn: 'বাংলাদেশের ইতিহাস ও বিশ্বসভ্যতা', subjectCode: '153', educationLevel: 'SSC', groupName: 'Humanities', isOptional: false },
  { id: 'ssc_110', subjectName: 'Geography and Environment', subjectNameBn: 'ভূগোল ও পরিবেশ', subjectCode: '110', educationLevel: 'SSC', groupName: 'Humanities', isOptional: false },
  { id: 'ssc_140', subjectName: 'Civics and Citizenship', subjectNameBn: 'পৌরনীতি ও নাগরিকতা', subjectCode: '140', educationLevel: 'SSC', groupName: 'Humanities', isOptional: false },
  { id: 'ssc_141', subjectName: 'Economics', subjectNameBn: 'অর্থনীতি', subjectCode: '141', educationLevel: 'SSC', groupName: 'Humanities', isOptional: false },
];

export function buildVerifiedSubjectCodesFallbackList(): SscSubjectCode[] {
  const now = new Date().toISOString();
  return VERIFIED_BANGLADESH_SSC_SUBJECT_CODES.map((item) => ({
    ...item,
    isActive: true,
    isVerifiedDefault: true,
    createdAt: now,
    updatedAt: now,
    createdBy: 'Verified SSC Reference',
  }));
}

function normalizeSubjectLabel(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[\(\)\[\]\.\-_:,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SUBJECT_ALIASES: Record<string, string[]> = {
  '101': ['bangla 1st', 'bangla 1st paper', 'বাংলা ১ম', 'বাংলা প্রথম পত্র'],
  '102': ['bangla 2nd', 'bangla 2nd paper', 'বাংলা ২য়', 'বাংলা দ্বিতীয় পত্র'],
  '107': ['english 1st', 'english 1st paper', 'ইংরেজি ১ম', 'ইংরেজি প্রথম পত্র'],
  '108': ['english 2nd', 'english 2nd paper', 'ইংরেজি ২য়', 'ইংরেজি দ্বিতীয় পত্র'],
  '109': ['math', 'mathematics', 'general math', 'গণিত', 'সাধারণ গণিত'],
  '126': ['higher math', 'higher mathematics', 'উচ্চতর গণিত'],
  '136': ['physics', 'পদার্থবিজ্ঞান', 'পদার্থ বিজ্ঞান'],
  '137': ['chemistry', 'রসায়ন', 'রসায়ন'],
  '138': ['biology', 'জীববিজ্ঞান', 'জীব বিজ্ঞান'],
  '154': ['ict', 'information and communication technology', 'তথ্য ও যোগাযোগ প্রযুক্তি'],
  '150': ['bgs', 'bangladesh and global studies', 'বাংলাদেশ ও বিশ্বপরিচয়', 'বাংলাদেশ ও বিশ্বপরিচয়'],
  '111': ['islam', 'islam and moral education', 'ইসলাম', 'ইসলাম ও নৈতিক শিক্ষা'],
  '127': ['science', 'general science', 'বিজ্ঞান', 'সাধারণ বিজ্ঞান'],
  '134': ['agriculture', 'agriculture studies', 'কৃষিশিক্ষা', 'কৃষি শিক্ষা'],
  '146': ['accounting', 'হিসাববিজ্ঞান', 'হিসাব বিজ্ঞান'],
  '152': ['finance', 'finance and banking', 'ফিন্যান্স', 'ফিন্যান্স ও ব্যাংকিং'],
  '143': ['business entrepreneurship', 'ব্যবসা উদ্যোগ', 'ব্যবসায় উদ্যোগ'],
  '153': ['history', 'ইতিহাস', 'বাংলাদেশের ইতিহাস'],
  '110': ['geography', 'ভূগোল', 'ভূগোল ও পরিবেশ'],
  '140': ['civics', 'পৌরনীতি', 'পৌরনীতি ও নাগরিকতা'],
  '141': ['economics', 'অর্থনীতি'],
};

/**
 * Automatically finds the best matching SSC subject code entry for a course Subject title.
 * Ranks exact matches highest, followed by longest alias / name match so specific subjects
 * (e.g. "পদার্থবিজ্ঞান", "Higher Mathematics") beat shorter substrings ("বিজ্ঞান", "Math").
 */
export function findMatchingSubjectCode(
  subjectTitle: string,
  library: SscSubjectCode[]
): SscSubjectCode | null {
  const active = library.filter((item) => item.isActive);
  if (active.length === 0 || !subjectTitle.trim()) return null;

  const normInput = normalizeSubjectLabel(subjectTitle);

  // 1. Exact subjectName, subjectNameBn, or exact alias match
  const exact = active.find((item) => {
    const enNorm = normalizeSubjectLabel(item.subjectName);
    const bnNorm = normalizeSubjectLabel(item.subjectNameBn || '');
    const codeAliases = (SUBJECT_ALIASES[item.subjectCode] || []).map(normalizeSubjectLabel);
    return enNorm === normInput || bnNorm === normInput || codeAliases.includes(normInput);
  });
  if (exact) return exact;

  // 2. Partial / alias match scored by longest matched phrase length descending
  let bestMatch: SscSubjectCode | null = null;
  let bestScore = 0;

  for (const item of active) {
    const candidates = [
      normalizeSubjectLabel(item.subjectName),
      normalizeSubjectLabel(item.subjectNameBn || ''),
      ...(SUBJECT_ALIASES[item.subjectCode] || []).map(normalizeSubjectLabel),
    ].filter((c) => c.length >= 2);

    for (const candidate of candidates) {
      if (normInput.includes(candidate) || candidate.includes(normInput)) {
        const overlapScore = normInput.includes(candidate) ? candidate.length : normInput.length;
        if (overlapScore > bestScore) {
          bestScore = overlapScore;
          bestMatch = item;
        }
      }
    }
  }

  return bestMatch;
}

export async function listSscSubjectCodes(): Promise<SscSubjectCode[]> {
  try {
    const q = query(collection(db, SSC_SUBJECT_CODES_COLLECTION), limit(150));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({
      ...(d.data() as SscSubjectCode),
      id: d.id,
    }));
    items.sort((a, b) => a.subjectCode.localeCompare(b.subjectCode));
    return items;
  } catch (error) {
    console.warn('[SubjectCodeService] List notice:', error);
    return [];
  }
}

export async function saveSscSubjectCode(params: {
  id?: string;
  subjectName: string;
  subjectNameBn?: string;
  subjectCode: string;
  educationLevel: string;
  groupName?: string;
  isOptional: boolean;
  isActive: boolean;
  actorEmail: string;
}): Promise<SscSubjectCode> {
  const cleanName = params.subjectName.trim();
  const cleanCode = params.subjectCode.trim();
  const cleanLevel = params.educationLevel.trim() || 'SSC';
  if (!cleanName) throw new Error('Subject name is required.');
  if (!cleanCode) throw new Error('Subject code is required.');

  const now = new Date().toISOString();
  const docId =
    params.id?.trim() ||
    `subcode_${cleanLevel.toLowerCase().replace(/[^a-z0-9]/g, '')}_${cleanCode.replace(/[^a-zA-Z0-9_-]/g, '')}_${Date.now()}`;

  const docRef = doc(db, SSC_SUBJECT_CODES_COLLECTION, docId);
  const payload: Record<string, any> = {
    id: docId,
    subjectName: cleanName,
    subjectCode: cleanCode,
    educationLevel: cleanLevel,
    isOptional: Boolean(params.isOptional),
    isActive: Boolean(params.isActive),
    updatedAt: now,
    updatedBy: params.actorEmail || 'Admin',
  };

  if (params.subjectNameBn && params.subjectNameBn.trim()) {
    payload.subjectNameBn = params.subjectNameBn.trim();
  }
  if (params.groupName && params.groupName.trim()) {
    payload.groupName = params.groupName.trim();
  }

  try {
    if (params.id) {
      await updateDoc(docRef, payload);
      await confirmFirestoreWrite({ verifyDocRef: docRef });
      return {
        ...(payload as SscSubjectCode),
        createdAt: now,
      };
    } else {
      payload.createdAt = now;
      payload.createdBy = params.actorEmail || 'Admin';
      payload.isVerifiedDefault = false;
      await setDoc(docRef, payload);
      await confirmFirestoreWrite({ verifyDocRef: docRef, requireServerSnapExists: true });
      return payload as SscSubjectCode;
    }
  } catch (error) {
    throwStructuredFirestoreError(
      error,
      params.id ? OperationType.UPDATE : OperationType.CREATE,
      `${SSC_SUBJECT_CODES_COLLECTION}/${docId}`
    );
  }
}

export async function toggleSscSubjectCodeActive(
  subjectCodeId: string,
  nextActive: boolean,
  actorEmail: string
): Promise<void> {
  const docRef = doc(db, SSC_SUBJECT_CODES_COLLECTION, subjectCodeId);
  try {
    await updateDoc(docRef, {
      isActive: nextActive,
      updatedAt: new Date().toISOString(),
      updatedBy: actorEmail || 'Admin',
    });
    await confirmFirestoreWrite({ verifyDocRef: docRef });
  } catch (error) {
    throwStructuredFirestoreError(
      error,
      OperationType.UPDATE,
      `${SSC_SUBJECT_CODES_COLLECTION}/${subjectCodeId}`
    );
  }
}

/**
 * Explicitly invoked by Admin (never auto-run on mount) to load verified Bangladesh SSC codes.
 */
export async function seedVerifiedBangladeshSscCodes(
  actorEmail: string,
  existingIds: string[] = []
): Promise<{ addedCount: number }> {
  const existingSet = new Set(existingIds);
  const toCreate = VERIFIED_BANGLADESH_SSC_SUBJECT_CODES.filter((item) => !existingSet.has(item.id));
  if (toCreate.length === 0) return { addedCount: 0 };

  const now = new Date().toISOString();
  const batch = writeBatch(db);

  toCreate.forEach((item) => {
    const ref = doc(db, SSC_SUBJECT_CODES_COLLECTION, item.id);
    batch.set(ref, {
      id: item.id,
      subjectName: item.subjectName,
      subjectNameBn: item.subjectNameBn,
      subjectCode: item.subjectCode,
      educationLevel: item.educationLevel,
      groupName: item.groupName,
      isOptional: item.isOptional,
      isActive: true,
      isVerifiedDefault: true,
      createdAt: now,
      updatedAt: now,
      createdBy: actorEmail || 'Admin',
      updatedBy: actorEmail || 'Admin',
    });
  });

  try {
    await batch.commit();
    await confirmFirestoreWrite();
    return { addedCount: toCreate.length };
  } catch (error) {
    throwStructuredFirestoreError(error, OperationType.WRITE, SSC_SUBJECT_CODES_COLLECTION);
  }
}
