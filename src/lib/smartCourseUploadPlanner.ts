import {
  Course,
  Subject,
  Chapter,
  ClassItem,
  ClassSource,
  ClassSlide,
  CourseResource,
  SourceType,
  SlideSourceType,
} from '../types';
import { normalizeLibraryName } from './chapterLibraryParser';
import {
  getChapterSerialNumber,
  normalizeChapterSerial,
  sortChaptersByOrder,
} from './chapterOrderUtils';

export type SmartResourceKind = 'video' | 'pdf' | 'slide' | 'note' | 'link';

export interface SmartUploadAttachment {
  id: string;
  chapterPlanId: string;
  lectureDraftId: string;
  kind: SmartResourceKind;
  title: string;
  uploadMode: 'file' | 'url';
  file?: File | null;
  fileName?: string;
  fileSize?: number;
  mimeType?: string;
  url: string;
  sourceType?: SourceType;
  slideSourceType?: SlideSourceType;
  status: 'pending' | 'uploading' | 'uploaded' | 'error';
  progress: number;
  storagePath?: string;
  errorMessage?: string;
}

export interface ChapterLectureDraft {
  id: string;
  mode: 'existing' | 'new';
  existingLectureId?: string;
  lectureType: 'regular' | 'full';
  lectureNumber?: number;
  title: string;
  titleBn?: string;
  description?: string;
  videoUrl?: string;
  allowOverwriteExisting?: boolean;
  status: 'ready' | 'uploading' | 'published' | 'failed';
  errorMessage?: string;
}

export interface ChapterPlanState {
  id: string;
  libraryChapterId?: string;
  existingChapterId?: string;
  chapterNumber: number;
  chapterName: string;
  lectures: ChapterLectureDraft[];
}

export interface SmartUploadValidationIssue {
  scope: 'general' | 'chapter' | 'lecture' | 'attachment';
  targetId?: string;
  message: string;
}

export const MAX_SMART_VIDEO_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_SMART_DOCUMENT_BYTES = 50 * 1024 * 1024; // 50 MB

export function isSafeResourceUrl(rawUrl: string): boolean {
  const clean = String(rawUrl || '').trim();
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function inferVideoSourceType(url: string): SourceType {
  const lower = String(url || '').toLowerCase();
  if (lower.includes('youtube.com/live/') || lower.includes('/live/')) return 'youtube_live';
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) return 'youtube';
  if (lower.includes('player.vidinfra.com') || lower.includes('vidinfra.com')) return 'vidinfra';
  if (lower.includes('iframe.mediadelivery.net') || lower.includes('mediadelivery.net')) return 'mediadelivery';
  if (
    lower.includes('vimeo.com') ||
    lower.includes('drive.google.com') ||
    lower.includes('docs.google.com')
  ) {
    return 'iframe';
  }
  if (
    lower.includes('.m3u8') ||
    lower.includes('.mp4') ||
    lower.includes('.webm') ||
    lower.includes('.mov') ||
    lower.includes('firebasestorage.googleapis.com')
  ) {
    return 'direct_video';
  }
  return 'external_link';
}

export function inferSlideSourceType(url: string, mimeType?: string): SlideSourceType {
  const lower = String(url || '').toLowerCase();
  const mime = String(mimeType || '').toLowerCase();
  if (lower.includes('docs.google.com/presentation')) return 'google_slides';
  if (lower.includes('docs.google.com/document')) return 'google_docs';
  if (mime === 'application/pdf' || lower.includes('.pdf')) return 'pdf_embed';
  if (lower.includes('canva.com') || lower.includes('drive.google.com')) return 'iframe';
  return 'external_doc';
}

export function isLectureItemFullLecture(
  lec: Partial<Pick<ClassItem, 'lectureType' | 'title' | 'titleBn'>>
): boolean {
  if (lec.lectureType === 'full') return true;
  const candidates = [normalizeLibraryName(lec.title || ''), normalizeLibraryName(lec.titleBn || '')].filter(Boolean);
  return candidates.some(
    (text) =>
      text === 'full lecture' ||
      text.startsWith('full lecture ') ||
      text.startsWith('full lecture:') ||
      text.startsWith('full lecture -') ||
      text.startsWith('full lecture —') ||
      text === 'ফুল লেকচার' ||
      text.startsWith('ফুল লেকচার ') ||
      text.startsWith('ফুল লেকচার:') ||
      text.startsWith('ফুল লেকচার -') ||
      text.startsWith('ফুল লেকচার —')
  );
}

export function extractLectureNumberFromItem(lec: ClassItem): number | null {
  if (isLectureItemFullLecture(lec)) return null;
  if (typeof lec.lectureNumber === 'number' && !isNaN(lec.lectureNumber) && lec.lectureNumber > 0) {
    return Math.floor(lec.lectureNumber);
  }
  const title = String(lec.title || lec.titleBn || '');
  const match = title.match(/(?:lecture|lec|লেকচার)\s*[-:#.]?\s*(\d+)/i);
  if (match && match[1]) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return typeof lec.order === 'number' && lec.order > 0 ? Math.floor(lec.order) : null;
}

export function suggestNextLectureNumber(
  existingChapter?: Chapter | null,
  drafts: ChapterLectureDraft[] = []
): number {
  let maxNumber = 0;

  const existingLectures = existingChapter?.lectures || existingChapter?.classes || [];
  existingLectures.forEach((lec) => {
    const num = extractLectureNumberFromItem(lec);
    if (num && num > maxNumber) {
      maxNumber = num;
    }
  });

  drafts.forEach((draft) => {
    if (draft.lectureType === 'regular' && typeof draft.lectureNumber === 'number' && draft.lectureNumber > maxNumber) {
      maxNumber = Math.floor(draft.lectureNumber);
    }
  });

  return maxNumber + 1;
}

export function hasFullLectureInChapter(
  existingChapter?: Chapter | null,
  drafts: ChapterLectureDraft[] = []
): {
  existsInCourse: boolean;
  existsNewInQueue: boolean;
  existsExistingInQueue: boolean;
  existingLecture?: ClassItem;
} {
  const existingLectures = existingChapter?.lectures || existingChapter?.classes || [];
  const existingLecture = existingLectures.find((lec) => isLectureItemFullLecture(lec));

  const existsNewInQueue = drafts.some((d) => d.mode === 'new' && d.lectureType === 'full');
  const existsExistingInQueue = drafts.some((d) => d.mode === 'existing' && d.lectureType === 'full');

  return {
    existsInCourse: Boolean(existingLecture),
    existsNewInQueue,
    existsExistingInQueue,
    existingLecture,
  };
}

export function validateSmartUploadPlan(params: {
  course: Course | null | undefined;
  subjectName: string;
  chapterPlans: ChapterPlanState[];
  attachments: SmartUploadAttachment[];
}): { isValid: boolean; issues: SmartUploadValidationIssue[] } {
  const issues: SmartUploadValidationIssue[] = [];
  const { course, subjectName, chapterPlans, attachments } = params;

  if (!course || !course.id) {
    issues.push({ scope: 'general', message: 'Please select a target course first.' });
  }

  if (!String(subjectName || '').trim()) {
    issues.push({ scope: 'general', message: 'Please select or enter a subject name.' });
  }

  if (!Array.isArray(chapterPlans) || chapterPlans.length === 0) {
    issues.push({ scope: 'general', message: 'Please select or add at least one chapter.' });
  }

  const matchedSubject = course?.subjects?.find(
    (s) =>
      normalizeLibraryName(s.title || s.titleBn || '') === normalizeLibraryName(subjectName) ||
      normalizeLibraryName(s.titleBn || s.title || '') === normalizeLibraryName(subjectName)
  );

  chapterPlans.forEach((plan) => {
    if (!String(plan.chapterName || '').trim()) {
      issues.push({
        scope: 'chapter',
        targetId: plan.id,
        message: 'Chapter name cannot be empty.',
      });
    }

    if (!Array.isArray(plan.lectures) || plan.lectures.length === 0) {
      issues.push({
        scope: 'chapter',
        targetId: plan.id,
        message: `Chapter "${plan.chapterName || `#${plan.chapterNumber}`}" has no queued lectures.`,
      });
      return;
    }

    const existingChapter = matchedSubject?.chapters?.find(
      (c) =>
        (plan.existingChapterId && c.id === plan.existingChapterId) ||
        normalizeLibraryName(c.title || c.titleBn || '') === normalizeLibraryName(plan.chapterName)
    );

    const existingCourseLectures = existingChapter?.lectures || existingChapter?.classes || [];
    const courseHasFull = existingCourseLectures.some((lec) => isLectureItemFullLecture(lec));

    const seenExistingIds = new Set<string>();
    let newFullCount = 0;

    plan.lectures.forEach((draft) => {
      if (draft.mode === 'existing') {
        if (!draft.existingLectureId) {
          issues.push({
            scope: 'lecture',
            targetId: draft.id,
            message: `Existing lecture selection is missing in chapter "${plan.chapterName}".`,
          });
        } else if (seenExistingIds.has(draft.existingLectureId)) {
          issues.push({
            scope: 'lecture',
            targetId: draft.id,
            message: `Duplicate existing lecture "${draft.title}" selected in chapter "${plan.chapterName}".`,
          });
        } else {
          seenExistingIds.add(draft.existingLectureId);
        }
      } else {
        if (!String(draft.title || draft.titleBn || '').trim()) {
          issues.push({
            scope: 'lecture',
            targetId: draft.id,
            message: `Lecture title is required in chapter "${plan.chapterName}".`,
          });
        }
        if (draft.lectureType === 'full') {
          newFullCount += 1;
          if (courseHasFull) {
            issues.push({
              scope: 'lecture',
              targetId: draft.id,
              message: `Chapter "${plan.chapterName}" already has a Full Lecture. Select the existing Full Lecture instead of creating a duplicate.`,
            });
          }
          if (newFullCount > 1) {
            issues.push({
              scope: 'lecture',
              targetId: draft.id,
              message: `Only one new Full Lecture can be queued for chapter "${plan.chapterName}".`,
            });
          }
        }
      }

      if (draft.videoUrl && draft.videoUrl.trim() && !isSafeResourceUrl(draft.videoUrl)) {
        issues.push({
          scope: 'lecture',
          targetId: draft.id,
          message: `Invalid video URL for lecture "${draft.title || 'Untitled'}". Only http/https URLs are permitted.`,
        });
      }
    });
  });

  attachments.forEach((att) => {
    const parentChapter = chapterPlans.find((c) => c.id === att.chapterPlanId);
    const parentLecture = parentChapter?.lectures.find((l) => l.id === att.lectureDraftId);
    if (!parentChapter || !parentLecture) {
      issues.push({
        scope: 'attachment',
        targetId: att.id,
        message: `Attachment "${att.title || att.fileName || 'File'}" is missing a valid chapter/lecture mapping.`,
      });
      return;
    }

    if (att.uploadMode === 'url') {
      if (!isSafeResourceUrl(att.url)) {
        issues.push({
          scope: 'attachment',
          targetId: att.id,
          message: `Attachment "${att.title || 'Link'}" must use a valid http:// or https:// URL.`,
        });
      }
    } else {
      const size = att.file?.size ?? att.fileSize ?? 0;
      if (!att.file && !att.url) {
        issues.push({
          scope: 'attachment',
          targetId: att.id,
          message: `File missing for attachment "${att.title || att.fileName || 'File'}".`,
        });
      }
      if (att.kind === 'video' && size > MAX_SMART_VIDEO_BYTES) {
        issues.push({
          scope: 'attachment',
          targetId: att.id,
          message: `Video file "${att.fileName || att.title}" exceeds the 500 MB Firebase Storage limit. Use a YouTube/Drive link for larger videos.`,
        });
      } else if (att.kind !== 'video' && size > MAX_SMART_DOCUMENT_BYTES) {
        issues.push({
          scope: 'attachment',
          targetId: att.id,
          message: `File "${att.fileName || att.title}" exceeds the 50 MB limit.`,
        });
      }
    }
  });

  return {
    isValid: issues.length === 0,
    issues,
  };
}

export interface MergedSmartPlanResult {
  updatedCourse: Course;
  subjectId: string;
  touchedChapterIds: string[];
  newlyCreatedLectures: Array<{
    subjectId: string;
    chapterId: string;
    chapterTitle: string;
    lecture: ClassItem;
  }>;
  updatedExistingLectures: Array<{
    subjectId: string;
    chapterId: string;
    chapterTitle: string;
    lecture: ClassItem;
  }>;
}

export function buildMergedCourseFromSmartPlan(params: {
  course: Course;
  subjectId?: string;
  subjectName: string;
  chapterPlans: ChapterPlanState[];
  attachments: SmartUploadAttachment[];
  nowIso?: string;
}): MergedSmartPlanResult {
  const { course, subjectId: explicitSubjectId, subjectName, chapterPlans, attachments } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const cleanSubjectName = subjectName.trim();
  const normSubName = normalizeLibraryName(cleanSubjectName);

  const existingSubjects: Subject[] = Array.isArray(course.subjects) ? [...course.subjects] : [];
  let targetSubjectIndex = existingSubjects.findIndex(
    (s) =>
      (explicitSubjectId && s.id === explicitSubjectId) ||
      normalizeLibraryName(s.title || s.titleBn || '') === normSubName ||
      normalizeLibraryName(s.titleBn || s.title || '') === normSubName
  );

  let targetSubject: Subject;
  if (targetSubjectIndex >= 0) {
    targetSubject = {
      ...existingSubjects[targetSubjectIndex],
      chapters: [...(existingSubjects[targetSubjectIndex].chapters || [])],
      classes: [...(existingSubjects[targetSubjectIndex].classes || [])],
    };
  } else {
    const maxOrder = existingSubjects.reduce(
      (max, s) => Math.max(max, Number(s.sortOrder ?? s.order ?? 0)),
      0
    );
    const newSubId = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    targetSubject = {
      id: newSubId,
      courseId: course.id,
      title: cleanSubjectName,
      titleBn: cleanSubjectName,
      iconName: 'BookOpen',
      order: maxOrder + 1,
      sortOrder: maxOrder + 1,
      chaptersCount: 0,
      classesCount: 0,
      chapters: [],
      classes: [],
    };
    existingSubjects.push(targetSubject);
    targetSubjectIndex = existingSubjects.length - 1;
  }

  const touchedChapterIds: string[] = [];
  const newlyCreatedLectures: MergedSmartPlanResult['newlyCreatedLectures'] = [];
  const updatedExistingLectures: MergedSmartPlanResult['updatedExistingLectures'] = [];

  const updatedChapters: Chapter[] = [...(targetSubject.chapters || [])];

  chapterPlans.forEach((plan, planIdx) => {
    const cleanChapName = plan.chapterName.trim();
    const normChapName = normalizeLibraryName(cleanChapName);

    let chapIdx = updatedChapters.findIndex(
      (ch) =>
        (plan.existingChapterId && ch.id === plan.existingChapterId) ||
        (plan.libraryChapterId && ch.libraryChapterId === plan.libraryChapterId) ||
        normalizeLibraryName(ch.title || ch.titleBn || '') === normChapName ||
        normalizeLibraryName(ch.titleBn || ch.title || '') === normChapName
    );

    const planSerial = normalizeChapterSerial(plan.chapterNumber);
    const cleanLibChapId = String(plan.libraryChapterId || '').trim();

    let targetChapter: Chapter;
    if (chapIdx >= 0) {
      const existingCh = updatedChapters[chapIdx];
      const baseLectures = [...(existingCh.lectures || existingCh.classes || [])];
      const shouldSyncSerial =
        planSerial !== null &&
        (Boolean(cleanLibChapId) || normalizeChapterSerial(existingCh.chapterNumber) === null);
      targetChapter = {
        ...existingCh,
        ...(shouldSyncSerial ? { chapterNumber: planSerial, order: planSerial } : {}),
        ...(cleanLibChapId && !existingCh.libraryChapterId ? { libraryChapterId: cleanLibChapId } : {}),
        lectures: baseLectures,
        classes: baseLectures,
      };
    } else {
      const newChapId = `chap_${Date.now()}_${planIdx}_${Math.random().toString(36).slice(2, 6)}`;
      const maxExistingOrder = updatedChapters.reduce(
        (max, ch, idx) => Math.max(max, getChapterSerialNumber(ch, idx)),
        0
      );
      const resolvedOrder = planSerial !== null ? planSerial : maxExistingOrder + 1;
      targetChapter = {
        id: newChapId,
        subjectId: targetSubject.id,
        title: cleanChapName,
        titleBn: cleanChapName,
        order: resolvedOrder,
        ...(planSerial !== null ? { chapterNumber: planSerial } : {}),
        ...(cleanLibChapId ? { libraryChapterId: cleanLibChapId } : {}),
        classesCount: 0,
        lectures: [],
        classes: [],
      };
      updatedChapters.push(targetChapter);
      chapIdx = updatedChapters.length - 1;
    }

    if (!touchedChapterIds.includes(targetChapter.id)) {
      touchedChapterIds.push(targetChapter.id);
    }

    const chapterLectures: ClassItem[] = [...(targetChapter.lectures || targetChapter.classes || [])];

    plan.lectures.forEach((draft, draftIdx) => {
      const mappedAttachments = attachments.filter(
        (att) =>
          att.chapterPlanId === plan.id &&
          att.lectureDraftId === draft.id &&
          att.url &&
          isSafeResourceUrl(att.url)
      );

      const newVideoSources: ClassSource[] = [];
      if (draft.videoUrl && isSafeResourceUrl(draft.videoUrl)) {
        newVideoSources.push({
          id: `src_direct_${Date.now()}_${draftIdx}`,
          name: `${draft.title || 'Lecture'} Video`,
          nameBn: `${draft.titleBn || draft.title || 'লেকচার'} ভিডিও`,
          type: inferVideoSourceType(draft.videoUrl),
          url: draft.videoUrl.trim(),
          order: 1,
        });
      }

      const newSlides: ClassSlide[] = [];
      const newPdfs: CourseResource[] = [];
      const newResources: CourseResource[] = [];

      mappedAttachments.forEach((att, attIdx) => {
        const cleanUrl = att.url.trim();
        const cleanLabel = (att.title || att.fileName || `Resource ${attIdx + 1}`).trim();

        if (att.kind === 'video') {
          newVideoSources.push({
            id: `src_${Date.now()}_${draftIdx}_${attIdx}`,
            name: cleanLabel,
            nameBn: cleanLabel,
            type: att.sourceType || inferVideoSourceType(cleanUrl),
            url: cleanUrl,
            order: newVideoSources.length + 1,
          });
        } else if (att.kind === 'slide') {
          newSlides.push({
            id: `sld_${Date.now()}_${draftIdx}_${attIdx}`,
            classId: draft.existingLectureId || 'pending',
            title: cleanLabel,
            titleBn: cleanLabel,
            description: cleanLabel,
            content: cleanLabel,
            icon: 'Presentation',
            url: cleanUrl,
            slideUrl: cleanUrl,
            sourceType: att.slideSourceType || inferSlideSourceType(cleanUrl, att.mimeType),
            order: newSlides.length + 1,
            isCompleted: false,
          });
        } else if (att.kind === 'pdf') {
          newPdfs.push({
            id: `pdf_${Date.now()}_${draftIdx}_${attIdx}`,
            name: cleanLabel,
            url: cleanUrl,
            icon: 'FileText',
            enabled: true,
            order: newPdfs.length + 1,
          });
        } else {
          // note or link
          newResources.push({
            id: `res_${Date.now()}_${draftIdx}_${attIdx}`,
            name: cleanLabel,
            url: cleanUrl,
            icon: att.kind === 'note' ? 'File' : 'Link',
            enabled: true,
            order: newResources.length + 1,
          });
        }
      });

      if (draft.mode === 'existing' && draft.existingLectureId) {
        const existingIdx = chapterLectures.findIndex((l) => l.id === draft.existingLectureId);
        if (existingIdx >= 0) {
          const prev = chapterLectures[existingIdx];

          const mergedSources: ClassSource[] = [...(prev.sources || [])];
          newVideoSources.forEach((src) => {
            if (!mergedSources.some((s) => s.url === src.url)) {
              mergedSources.push({ ...src, order: mergedSources.length + 1 });
            }
          });

          const mergedSlides: ClassSlide[] = [...(prev.slides || [])];
          if (prev.slide && (prev.slide.url || prev.slide.slideUrl)) {
            const pUrl = (prev.slide.url || prev.slide.slideUrl || '').trim();
            if (pUrl && !mergedSlides.some((s) => (s.url || s.slideUrl) === pUrl)) {
              mergedSlides.unshift(prev.slide);
            }
          }
          newSlides.forEach((sld) => {
            if (!mergedSlides.some((s) => (s.url || s.slideUrl) === sld.url)) {
              mergedSlides.push({ ...sld, classId: prev.id, order: mergedSlides.length + 1 });
            }
          });

          const mergedPdfs: CourseResource[] = [...(prev.pdfFiles || [])];
          newPdfs.forEach((pdf) => {
            if (!mergedPdfs.some((p) => p.url === pdf.url)) {
              mergedPdfs.push({ ...pdf, order: mergedPdfs.length + 1 });
            }
          });

          const mergedResources: CourseResource[] = [...(prev.resources || [])];
          newResources.forEach((res) => {
            if (!mergedResources.some((r) => r.url === res.url)) {
              mergedResources.push({ ...res, order: mergedResources.length + 1 });
            }
          });

          const shouldOverwrite = Boolean(draft.allowOverwriteExisting);
          const resolvedTitle =
            shouldOverwrite && draft.title.trim() ? draft.title.trim() : prev.title;
          const resolvedTitleBn =
            shouldOverwrite && (draft.titleBn || draft.title).trim()
              ? (draft.titleBn || draft.title).trim()
              : prev.titleBn || prev.title;

          const resolvedVideoUrl =
            shouldOverwrite && newVideoSources[0]?.url
              ? newVideoSources[0].url
              : prev.videoUrl || mergedSources[0]?.url || '';

          const resolvedSourceType =
            shouldOverwrite && newVideoSources[0]?.type
              ? newVideoSources[0].type
              : prev.sourceType || mergedSources[0]?.type || 'youtube';

          const mergedLecture: ClassItem = {
            ...prev,
            title: resolvedTitle,
            titleBn: resolvedTitleBn,
            description:
              shouldOverwrite && draft.description?.trim()
                ? draft.description.trim()
                : prev.description || '',
            videoUrl: resolvedVideoUrl,
            sourceType: resolvedSourceType,
            sources: mergedSources,
            slides: mergedSlides,
            slide: mergedSlides[0] || prev.slide || null,
            pdfFiles: mergedPdfs,
            resources: mergedResources,
            lectureType: prev.lectureType || draft.lectureType,
            updatedAt: nowIso,
          };

          chapterLectures[existingIdx] = mergedLecture;
          updatedExistingLectures.push({
            subjectId: targetSubject.id,
            chapterId: targetChapter.id,
            chapterTitle: targetChapter.title,
            lecture: mergedLecture,
          });
          return;
        }
      }

      // Create new lecture (Regular or Full Lecture)
      const lecId = `lec_${Date.now()}_${planIdx}_${draftIdx}_${Math.random().toString(36).slice(2, 6)}`;
      const cleanTitle = (draft.title || draft.titleBn || '').trim() ||
        (draft.lectureType === 'full' ? 'Full Lecture' : `Lecture ${draft.lectureNumber || draftIdx + 1}`);
      const cleanTitleBn = (draft.titleBn || draft.title || '').trim() || cleanTitle;

      const finalSources: ClassSource[] = newVideoSources.map((src, idx) => ({
        ...src,
        id: `src_${lecId}_${idx + 1}`,
        order: idx + 1,
      }));
      const finalSlides: ClassSlide[] = newSlides.map((sld, idx) => ({
        ...sld,
        id: `sld_${lecId}_${idx + 1}`,
        classId: lecId,
        order: idx + 1,
      }));

      const nextOrder = chapterLectures.length + 1;
      const newLecture: ClassItem = {
        id: lecId,
        courseId: course.id,
        subjectId: targetSubject.id,
        chapterId: targetChapter.id,
        title: cleanTitle,
        titleBn: cleanTitleBn,
        description: (draft.description || '').trim(),
        descriptionBn: (draft.description || '').trim(),
        order: nextOrder,
        videoUrl: finalSources[0]?.url || '',
        sourceType: finalSources[0]?.type || 'youtube',
        sourceLabel: finalSources[0]?.name || 'উৎস ১ — মূল ক্লাস লেকচার',
        sources: finalSources,
        pdfFiles: newPdfs,
        slides: finalSlides,
        resources: newResources,
        slide: finalSlides[0] || null,
        isCompleted: false,
        lectureType: draft.lectureType,
        ...(draft.lectureType === 'regular' && typeof draft.lectureNumber === 'number'
          ? { lectureNumber: Math.max(1, Math.floor(draft.lectureNumber)) }
          : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      chapterLectures.push(newLecture);
      newlyCreatedLectures.push({
        subjectId: targetSubject.id,
        chapterId: targetChapter.id,
        chapterTitle: targetChapter.title,
        lecture: newLecture,
      });
    });

    updatedChapters[chapIdx] = {
      ...targetChapter,
      lectures: chapterLectures,
      classes: chapterLectures,
      classesCount: chapterLectures.length,
    };
  });

  const sortedChapters = sortChaptersByOrder(updatedChapters);

  const flattenedSubjectLectures: ClassItem[] = [];
  sortedChapters.forEach((ch) => {
    (ch.lectures || ch.classes || []).forEach((lec) => {
      flattenedSubjectLectures.push(lec);
    });
  });

  existingSubjects[targetSubjectIndex] = {
    ...targetSubject,
    chapters: sortedChapters,
    classes: flattenedSubjectLectures,
    chaptersCount: sortedChapters.length,
    classesCount: flattenedSubjectLectures.length,
  };

  let totalClasses = 0;
  let totalSlides = 0;
  existingSubjects.forEach((sub) => {
    const clsList = sub.classes || [];
    totalClasses += clsList.length;
    clsList.forEach((c) => {
      if (Array.isArray(c.slides) && c.slides.length > 0) {
        totalSlides += c.slides.length;
      } else if (c.slide && (c.slide.url || c.slide.slideUrl)) {
        totalSlides += 1;
      }
    });
  });

  const updatedCourse: Course = {
    ...course,
    subjects: existingSubjects,
    subjectsCount: existingSubjects.length,
    classesCount: totalClasses,
    slidesCount: totalSlides,
  };

  return {
    updatedCourse,
    subjectId: targetSubject.id,
    touchedChapterIds,
    newlyCreatedLectures,
    updatedExistingLectures,
  };
}
