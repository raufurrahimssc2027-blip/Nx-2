import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { doc, setDoc, deleteDoc } from 'firebase/firestore';
import { storage, db, confirmFirestoreWrite, formatFirestoreErrorMessage } from './firebase';
import { CourseRoutine } from '../types';
import { sanitizeFirestoreData } from './firestoreUtils';
import {
  formatGoogleDriveImageUrl,
  extractGoogleDriveFileId,
  getGoogleDrivePreviewUrl,
  getGoogleDriveOriginalUrl,
  isGoogleDriveUrl,
} from './mediaUtils';

export const MAX_ROUTINE_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20MB

export const ALLOWED_ROUTINE_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
];

export const ALLOWED_ROUTINE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'];

/**
 * Validates if the file is an allowed image or PDF.
 */
export function validateRoutineFile(file: File): { valid: boolean; error?: string } {
  if (!file) {
    return { valid: false, error: 'কোনো ফাইল নির্বাচন করা হয়নি' };
  }

  const extension = '.' + file.name.split('.').pop()?.toLowerCase();
  const isValidMime = ALLOWED_ROUTINE_MIME_TYPES.includes(file.type.toLowerCase());
  const isValidExt = ALLOWED_ROUTINE_EXTENSIONS.includes(extension);

  if (!isValidMime && !isValidExt) {
    return {
      valid: false,
      error: 'শুধুমাত্র ইমেজ (JPG, PNG, WebP) অথবা PDF ফাইল আপলোড করা যাবে।',
    };
  }

  if (file.size > MAX_ROUTINE_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: `ফাইলের সাইজ সর্বোচ্চ ২০ MB হতে পারে (বর্তমান: ${(file.size / (1024 * 1024)).toFixed(1)} MB)।`,
    };
  }

  return { valid: true };
}

/**
 * Converts a file to base64 data URL for fallback persistence if cloud bucket is offline
 */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to convert file to data URL'));
      }
    };
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

/**
 * Uploads course routine file to Firebase Storage (or graceful Base64 fallback if storage bucket rules restrict direct writes),
 * and syncs the routine metadata document in Firestore /courseRoutines/{courseId}.
 */
export async function uploadCourseRoutineFile(
  courseId: string,
  file: File,
  previousRoutine?: CourseRoutine | null
): Promise<CourseRoutine> {
  const validation = validateRoutineFile(file);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid file');
  }

  const cleanCourseId = courseId.trim();
  const fileExt = '.' + file.name.split('.').pop()?.toLowerCase();
  const isPdf = file.type.includes('pdf') || fileExt === '.pdf';
  const fileType: 'image' | 'pdf' = isPdf ? 'pdf' : 'image';
  const cleanFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `course_routines/${cleanCourseId}/${Date.now()}_${cleanFileName}`;

  let fileUrl = '';
  let finalStoragePath: string | undefined = storagePath;

  // Try Firebase Storage first
  try {
    const storageRef = ref(storage, storagePath);
    const uploadResult = await uploadBytes(storageRef, file, {
      contentType: file.type || (isPdf ? 'application/pdf' : 'image/jpeg'),
      customMetadata: {
        courseId: cleanCourseId,
        originalName: file.name,
        uploadedAt: new Date().toISOString(),
      },
    });
    fileUrl = await getDownloadURL(uploadResult.ref);
  } catch (storageErr: any) {
    console.warn('[Firebase Storage] Primary upload threw:', storageErr?.message || storageErr);
    // If Firebase Storage is blocked by rules or unavailable, fall back to base64 if <= 2.5MB
    if (file.size <= 2.5 * 1024 * 1024) {
      fileUrl = await fileToDataUrl(file);
      finalStoragePath = undefined;
    } else {
      throw new Error(
        `Firebase Storage এ ফাইল আপলোড করতে সমস্যা হয়েছে: ${storageErr?.message || 'Bucket error'}. ফাইল সাইজ ছোট করুন অথবা Firebase Storage পারমিশন যাচাই করুন।`
      );
    }
  }

  // If there was a previous storage file, clean it up asynchronously
  if (previousRoutine?.storagePath && previousRoutine.storagePath !== finalStoragePath) {
    try {
      const oldRef = ref(storage, previousRoutine.storagePath);
      await deleteObject(oldRef);
    } catch {
      // Ignore cleanup error of old file
    }
  }

  const newRoutine: CourseRoutine = {
    id: `routine_${cleanCourseId}`,
    courseId: cleanCourseId,
    fileUrl,
    fileName: file.name,
    fileType,
    fileSize: file.size,
    storagePath: finalStoragePath,
    uploadedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    images: [fileUrl],
  };

  // Sync to Firestore collection /courseRoutines/{courseId} and verify server persistence
  try {
    const routineDocRef = doc(db, 'courseRoutines', cleanCourseId);
    await setDoc(routineDocRef, sanitizeFirestoreData(newRoutine), { merge: true });
    await confirmFirestoreWrite({ verifyDocRef: routineDocRef, requireServerSnapExists: true });
  } catch (dbErr) {
    console.error('[Firestore] Error updating /courseRoutines collection:', dbErr);
    throw new Error(
      formatFirestoreErrorMessage(dbErr, 'রুটিন ফাইল Firebase-এ সংরক্ষণ করা যায়নি।')
    );
  }

  return newRoutine;
}

/**
 * Saves Google Drive image or PDF links as a course routine.
 * Automatically converts Google Drive links into usable preview/embed/image URLs
 * while preserving the original Drive URL as fallback.
 */
export async function saveCourseRoutineDriveLinks(
  courseId: string,
  rawLinksText: string,
  previousRoutine?: CourseRoutine | null,
  selectedFileType?: 'image' | 'pdf'
): Promise<CourseRoutine> {
  if (!rawLinksText || !rawLinksText.trim()) {
    throw new Error('অনুগ্রহ করে অন্তত একটি গুগল ড্রাইভ লিংক প্রদান করুন।');
  }

  const cleanCourseId = courseId.trim();

  // Split by newline or comma
  const rawLinks = rawLinksText
    .split(/[\n,]+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLinks.length === 0) {
    throw new Error('কোনো সঠিক লিংক খুঁজে পাওয়া যায়নি।');
  }

  const firstLink = rawLinks[0];

  // Detect file type: explicit parameter > auto detect by file extension/keyword in link > default image
  let fileType: 'image' | 'pdf' = selectedFileType || 'image';
  if (!selectedFileType) {
    if (/\.pdf/i.test(rawLinksText) || /pdf/i.test(rawLinksText)) {
      fileType = 'pdf';
    }
  }

  let primaryFileUrl = '';
  let formattedImages: string[] = [];
  const originalDriveUrl = getGoogleDriveOriginalUrl(firstLink);

  if (fileType === 'pdf') {
    // For PDF Google Drive link: convert to Google Drive preview iframe URL
    primaryFileUrl = getGoogleDrivePreviewUrl(firstLink);
  } else {
    // For Image Google Drive links: convert to fast thumbnail image URLs
    formattedImages = rawLinks.map((link) => formatGoogleDriveImageUrl(link, 1600));
    primaryFileUrl = formattedImages[0] || formatGoogleDriveImageUrl(firstLink);
  }

  const newRoutine: CourseRoutine = {
    id: `routine_${cleanCourseId}`,
    courseId: cleanCourseId,
    fileUrl: primaryFileUrl,
    fileName:
      fileType === 'pdf'
        ? 'কোর্স রুটিন (PDF)'
        : rawLinks.length > 1
        ? `কোর্স রুটিন (${rawLinks.length}টি ইমেজ)`
        : 'কোর্স রুটিন ছবি',
    fileType,
    uploadedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    images: formattedImages,
    driveLink: rawLinksText.trim(),
    originalDriveUrl: originalDriveUrl || firstLink,
  };

  // Delete previous Storage file if it was a storage upload
  if (previousRoutine?.storagePath) {
    try {
      const oldRef = ref(storage, previousRoutine.storagePath);
      await deleteObject(oldRef);
    } catch {
      // Ignore cleanup error
    }
  }

  // Sync to Firestore collection /courseRoutines/{courseId} and verify server persistence
  try {
    const routineDocRef = doc(db, 'courseRoutines', cleanCourseId);
    await setDoc(routineDocRef, sanitizeFirestoreData(newRoutine), { merge: true });
    await confirmFirestoreWrite({ verifyDocRef: routineDocRef, requireServerSnapExists: true });
  } catch (dbErr) {
    console.error('[Firestore] Error saving routine Drive link to /courseRoutines:', dbErr);
    throw new Error(
      formatFirestoreErrorMessage(dbErr, 'রুটিন লিংক Firebase-এ সংরক্ষণ করা যায়নি।')
    );
  }

  return newRoutine;
}

/**
 * Deletes a course routine from Firebase Storage and Firestore.
 */
export async function deleteCourseRoutineFile(routine: CourseRoutine): Promise<void> {
  if (!routine) return;

  // 1. Delete from Firebase Storage if storagePath exists
  if (routine.storagePath) {
    try {
      const fileRef = ref(storage, routine.storagePath);
      await deleteObject(fileRef);
    } catch (err: any) {
      console.warn('[Firebase Storage] Delete file notice:', err?.message || err);
    }
  }

  // 2. Delete from Firestore /courseRoutines/{courseId}
  if (routine.courseId) {
    try {
      const routineDocRef = doc(db, 'courseRoutines', routine.courseId);
      await deleteDoc(routineDocRef);
      await confirmFirestoreWrite({ verifyDocRef: routineDocRef });
    } catch (err) {
      console.error('[Firestore] Delete routine doc error:', err);
      throw new Error(
        formatFirestoreErrorMessage(err, 'রুটিনটি Firebase থেকে মুছে ফেলা যায়নি।')
      );
    }
  }
}

/**
 * Format bytes to readable string (e.g. 1.2 MB or 450 KB)
 */
export function formatRoutineFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Cross-platform helper to download or view the routine file
 * Works on Android APK webviews and desktop/mobile browsers.
 */
export function downloadRoutineFile(routine: CourseRoutine, customName?: string): void {
  if (!routine?.fileUrl) return;

  const fileName = customName || routine.fileName || `routine_${routine.courseId || 'course'}.${routine.fileType === 'pdf' ? 'pdf' : 'png'}`;

  // If data URL, trigger direct anchor download
  if (routine.fileUrl.startsWith('data:')) {
    const a = document.createElement('a');
    a.href = routine.fileUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return;
  }

  // For external / Firebase Storage URLs: open in new window/tab, or create link with target="_blank"
  const a = document.createElement('a');
  a.href = routine.fileUrl;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
