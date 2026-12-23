import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { doc, getDoc } from 'firebase/firestore';
import { storage, db } from './firebase';
import { Course } from '../types';
import { buildSafeCourse } from './firestoreUtils';
import { sendNewClassNotification } from './notificationService';
import { triggerAutomaticLectureQuizGeneration } from './quizAiService';
import {
  ChapterPlanState,
  SmartUploadAttachment,
  MergedSmartPlanResult,
  validateSmartUploadPlan,
  buildMergedCourseFromSmartPlan,
} from './smartCourseUploadPlanner';

export * from './smartCourseUploadPlanner';

function sanitizeFileName(name: string): string {
  const clean = String(name || 'resource')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean.slice(0, 80) || 'resource';
}

export async function uploadSmartResourceFile(params: {
  courseId: string;
  chapterKey: string;
  lectureKey: string;
  file: File;
  onProgress?: (progress: number) => void;
}): Promise<{ downloadUrl: string; storagePath: string }> {
  const { courseId, chapterKey, lectureKey, file, onProgress } = params;
  const safeCourseId = sanitizeFileName(courseId);
  const safeChapterKey = sanitizeFileName(chapterKey);
  const safeLectureKey = sanitizeFileName(lectureKey);
  const safeFile = sanitizeFileName(file.name);
  const storagePath = `courses/${safeCourseId}/smart_uploads/${safeChapterKey}/${safeLectureKey}/${Date.now()}_${safeFile}`;
  const storageRef = ref(storage, storagePath);

  return new Promise((resolve, reject) => {
    const uploadTask = uploadBytesResumable(storageRef, file, {
      contentType: file.type || undefined,
    });

    uploadTask.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.totalBytes > 0) {
          const pct = Math.min(100, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
          onProgress?.(pct);
        }
      },
      (error) => {
        reject(new Error(error?.message || `Storage upload failed for "${file.name}".`));
      },
      async () => {
        try {
          const downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
          onProgress?.(100);
          resolve({ downloadUrl, storagePath });
        } catch (err: any) {
          reject(new Error(err?.message || `Failed to obtain download URL for "${file.name}".`));
        }
      }
    );
  });
}

export interface PublishSmartCoursePlanResult {
  success: boolean;
  updatedAttachments: SmartUploadAttachment[];
  mergedResult?: MergedSmartPlanResult;
  failedAttachmentIds: string[];
  errorMessage?: string;
}

export async function publishSmartCoursePlan(params: {
  course: Course;
  subjectId?: string;
  subjectName: string;
  chapterPlans: ChapterPlanState[];
  attachments: SmartUploadAttachment[];
  adminEmail?: string;
  onUpdateCourse: (courseId: string, course: Partial<Course>) => Promise<boolean>;
  onAttachmentUpdate?: (
    attachmentId: string,
    patch: Partial<SmartUploadAttachment>
  ) => void;
  sendNotifications?: boolean;
  triggerQuizzes?: boolean;
}): Promise<PublishSmartCoursePlanResult> {
  const {
    course,
    subjectId,
    subjectName,
    chapterPlans,
    attachments,
    adminEmail,
    onUpdateCourse,
    onAttachmentUpdate,
    sendNotifications = true,
    triggerQuizzes = true,
  } = params;

  const validation = validateSmartUploadPlan({
    course,
    subjectName,
    chapterPlans,
    attachments,
  });

  if (!validation.isValid) {
    return {
      success: false,
      updatedAttachments: attachments,
      failedAttachmentIds: [],
      errorMessage: validation.issues[0]?.message || 'Validation failed.',
    };
  }

  const nextAttachments: SmartUploadAttachment[] = attachments.map((a) => ({ ...a }));
  const failedAttachmentIds: string[] = [];

  for (let i = 0; i < nextAttachments.length; i++) {
    const att = nextAttachments[i];
    if (att.uploadMode !== 'file') continue;
    if (att.status === 'uploaded' && att.url) continue;
    if (!att.file) {
      failedAttachmentIds.push(att.id);
      nextAttachments[i] = {
        ...att,
        status: 'error',
        errorMessage: 'Selected file reference is missing.',
      };
      onAttachmentUpdate?.(att.id, {
        status: 'error',
        errorMessage: 'Selected file reference is missing.',
      });
      continue;
    }

    nextAttachments[i] = {
      ...att,
      status: 'uploading',
      progress: 0,
      errorMessage: undefined,
    };
    onAttachmentUpdate?.(att.id, {
      status: 'uploading',
      progress: 0,
      errorMessage: undefined,
    });

    try {
      const uploaded = await uploadSmartResourceFile({
        courseId: course.id,
        chapterKey: att.chapterPlanId,
        lectureKey: att.lectureDraftId,
        file: att.file,
        onProgress: (pct) => {
          onAttachmentUpdate?.(att.id, { progress: pct });
        },
      });

      nextAttachments[i] = {
        ...nextAttachments[i],
        status: 'uploaded',
        progress: 100,
        url: uploaded.downloadUrl,
        storagePath: uploaded.storagePath,
        errorMessage: undefined,
      };
      onAttachmentUpdate?.(att.id, {
        status: 'uploaded',
        progress: 100,
        url: uploaded.downloadUrl,
        storagePath: uploaded.storagePath,
        errorMessage: undefined,
      });
    } catch (err: any) {
      const errMsg = err?.message || 'File upload failed.';
      failedAttachmentIds.push(att.id);
      nextAttachments[i] = {
        ...nextAttachments[i],
        status: 'error',
        errorMessage: errMsg,
      };
      onAttachmentUpdate?.(att.id, {
        status: 'error',
        errorMessage: errMsg,
      });
    }
  }

  if (failedAttachmentIds.length > 0) {
    return {
      success: false,
      updatedAttachments: nextAttachments,
      failedAttachmentIds,
      errorMessage: `${failedAttachmentIds.length} file upload(s) failed. Use "Retry Failed Uploads" without losing your form entries.`,
    };
  }

  let latestCourse = course;
  try {
    const liveSnap = await getDoc(doc(db, 'courses', course.id));
    if (liveSnap.exists()) {
      latestCourse = { ...(liveSnap.data() as Course), id: liveSnap.id };
    }
  } catch (fetchErr) {
    console.warn('[SmartUpload] Live Firestore course fetch fallback:', fetchErr);
  }

  const mergedResult = buildMergedCourseFromSmartPlan({
    course: latestCourse,
    subjectId,
    subjectName,
    chapterPlans,
    attachments: nextAttachments,
  });

  const safeCourse = buildSafeCourse(mergedResult.updatedCourse);
  const saved = await onUpdateCourse(course.id, safeCourse);
  if (!saved) {
    return {
      success: false,
      updatedAttachments: nextAttachments,
      failedAttachmentIds: [],
      errorMessage: 'Failed to persist course update to Firestore.',
    };
  }

  mergedResult.updatedCourse = safeCourse;

  if (mergedResult.newlyCreatedLectures.length > 0) {
    mergedResult.newlyCreatedLectures.forEach((item) => {
      if (sendNotifications) {
        sendNewClassNotification({
          courseId: course.id,
          courseTitle: safeCourse.title,
          courseTitleBn: safeCourse.titleBn,
          chapterId: item.chapterId,
          chapterTitle: item.chapterTitle,
          chapterTitleBn: item.chapterTitle,
          lecture: item.lecture,
        }).catch((err) => {
          console.warn('[SmartUpload] New lecture notification notice:', err);
        });
      }

      if (triggerQuizzes && (item.lecture.slide?.url || (item.lecture.slides && item.lecture.slides.length > 0))) {
        triggerAutomaticLectureQuizGeneration({
          courseId: course.id,
          subjectId: item.subjectId,
          chapterId: item.chapterId,
          lecture: item.lecture,
          adminEmail: adminEmail || 'Admin',
        }).catch((err) => {
          console.warn('[SmartUpload] Auto quiz generation notice:', err);
        });
      }
    });
  }

  return {
    success: true,
    updatedAttachments: nextAttachments,
    mergedResult,
    failedAttachmentIds: [],
  };
}
