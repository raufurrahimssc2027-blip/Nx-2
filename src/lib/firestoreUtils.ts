import { auth } from './firebase';
import { formatGoogleDriveImageUrl } from './mediaUtils';
import { normalizeChapterSerial, sortChaptersByOrder } from './chapterOrderUtils';
import { normalizeCatalogType, resolveCoursePricing } from './coursePricing';

export { sortChaptersByOrder };
import {
  ClassItem,
  ClassSource,
  ClassSlide,
  Chapter,
  Course,
  CourseRoutine,
  Subject,
  CourseCategory,
  CourseCategoryAssignment,
  CourseDivision,
  SourceType,
  SlideSourceType,
  AcademicCourseType,
  CourseAccessItem,
  AccessStatus,
  AccessType,
  PaymentStatus,
  Coupon,
  SaleRecord,
  CourseResource,
} from '../types';
import {
  normalizeCategory,
  generateStableCategoryId,
  slugifyCategory,
} from './categoryService';

export const SLIDE_ICON_DEFAULT_LABELS: Record<string, string> = {
  FileText: 'নোটস (Notes)',
  CheckSquare: 'প্র্যাকটিস (Practice)',
  HelpCircle: 'প্রশ্ন ও উত্তর (Answers)',
  Award: 'সলিউশন (Solution)',
  BookOpen: 'বই / চ্যাপ্টার',
  Presentation: 'স্লাইডস',
  FileCode: 'কোড / ম্যাথ',
  Sparkles: 'স্পেশাল সাজেশন',
  Folder: 'ড্রাইভ ফোল্ডার',
  Globe: 'ওয়েবসাইট',
  Link: 'রিসোর্স লিংক',
  AlertCircle: 'গুরুত্বপূর্ণ তথ্য',
};

export function getDefaultSlideTitleForIcon(iconName?: string): string {
  const cleanIcon = (iconName || 'FileText').trim();
  return SLIDE_ICON_DEFAULT_LABELS[cleanIcon] || 'ক্লাস লেকচার স্লাইড';
}

/**
 * Recursively removes undefined values, converting undefined in objects to omitted keys or null,
 * and ensuring all nested objects, arrays, and primitive fields are 100% compliant with Firestore rules.
 * Preserves Date, Firestore FieldValues / Timestamps, and safe primitive values.
 */
export function sanitizeFirestoreData<T = any>(obj: T): T {
  if (obj === undefined) {
    return null as any;
  }
  if (obj === null) {
    return null as any;
  }
  if (typeof obj !== 'object') {
    return obj;
  }
  // Preserve Date instances
  if (obj instanceof Date) {
    return obj as any;
  }
  // Preserve Firestore FieldValue / Timestamp
  if (
    (obj as any)?._methodName || 
    typeof (obj as any)?.toDate === 'function' || 
    typeof (obj as any)?.isEqual === 'function'
  ) {
    return obj;
  }
  // Arrays: sanitize every element, ensure no undefined elements
  if (Array.isArray(obj)) {
    return obj
      .filter((item) => item !== undefined)
      .map((item) => sanitizeFirestoreData(item)) as any;
  }
  // Objects: iterate keys and strip or sanitize undefined
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) {
      continue;
    }
    result[key] = sanitizeFirestoreData(value);
  }
  return result as T;
}

export const MAX_FIRESTORE_COURSE_BYTES = 950_000;

export function estimateFirestoreDocBytes(data: unknown): number {
  try {
    const json = JSON.stringify(data) || '';
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(json).length;
    }
    return json.length * 2;
  } catch {
    return 0;
  }
}

export const RANDOM_ENROLL_OPTIONS = [2, 3, 4, 5, 6] as const;

/**
 * Calculates student-facing public enrollment count.
 * For each real enrollment (1..realCount), a random number from [2, 3, 4, 5, 6]
 * is added to the count. Computed deterministically based on courseId and enrollment index
 * so that counts remain stable across re-renders and page reloads while varying per student.
 */
export function calculatePublicEnrollment(courseId: string, realCount: number): number {
  const safeCount = Math.max(0, Math.floor(Number(realCount) || 0));
  if (safeCount <= 0) return 0;

  const id = courseId || 'course_default';
  let total = 0;

  for (let i = 1; i <= safeCount; i++) {
    let hash = 2166136261;
    const str = `${id}#enrollment_${i}`;
    for (let j = 0; j < str.length; j++) {
      hash ^= str.charCodeAt(j);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % RANDOM_ENROLL_OPTIONS.length;
    total += RANDOM_ENROLL_OPTIONS[idx];
  }

  return total;
}

/**
 * Validates and builds a completely safe ClassItem with no undefined properties.
 */
export function buildSafeClassItem(params: {
  id: string;
  courseId: string;
  subjectId: string;
  chapterId?: string;
  title: string;
  titleBn?: string;
  description?: string;
  descriptionBn?: string;
  durationMinutes?: number;
  durationSeconds?: number | null;
  order?: number;
  videoUrl?: string;
  sourceType?: SourceType;
  sourceLabel?: string;
  sources?: ClassSource[];
  pdfFiles?: CourseResource[];
  slides?: ClassSlide[];
  resources?: CourseResource[];
  slide?: ClassSlide | null;
  isCompleted?: boolean;
  isLive?: boolean;
  liveStatus?: 'live' | 'upcoming' | 'ended';
  liveStreamUrl?: string;
  liveScheduledAt?: string;
  isDemo?: boolean;
  lectureNumber?: number;
  lectureType?: 'regular' | 'full';
  libraryLectureId?: string;
  createdAt?: string;
  updatedAt?: string;
}): ClassItem {
  const cleanId = (params.id || `lec_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`).trim();
  const cleanCourseId = (params.courseId || '').trim();
  const cleanSubjectId = (params.subjectId || '').trim();
  const cleanChapterId = (params.chapterId || '').trim();
  const cleanTitle = (params.title || params.titleBn || '').trim();
  const cleanTitleBn = (params.titleBn || params.title || '').trim();

  if (!cleanId) {
    throw new Error('Class ID is required.');
  }
  if (!cleanCourseId) {
    throw new Error('Course ID is required.');
  }
  if (!cleanSubjectId) {
    throw new Error('Subject ID is required.');
  }
  if (!cleanTitle && !cleanTitleBn) {
    throw new Error('Class Title is required.');
  }

  const cleanVideoUrl = (params.videoUrl || '').trim();
  const cleanSourceType: SourceType = params.sourceType || 'youtube';
  const cleanSourceLabel = (params.sourceLabel || 'উৎস ১ — মূল ক্লাস লেকচার').trim();

  // 1. Validate & normalize sources array (video sources) with backward compatibility & deduplication
  let safeSources: ClassSource[] = [];
  const rawSources = Array.isArray(params.sources) ? params.sources : [];
  if (rawSources.length > 0) {
    safeSources = rawSources.map((s, idx) => ({
      id: s.id || `src_${cleanId}_${idx + 1}`,
      name: (s.name || cleanSourceLabel).trim(),
      nameBn: (s.nameBn || s.name || cleanSourceLabel).trim(),
      type: s.type || cleanSourceType,
      url: (s.url || '').trim(),
      description: (s.description || '').trim(),
      descriptionBn: (s.descriptionBn || '').trim(),
      order: typeof s.order === 'number' ? s.order : idx + 1,
    })).filter((s) => Boolean(s.url));
  }

  if (cleanVideoUrl && !safeSources.some((s) => s.url === cleanVideoUrl)) {
    safeSources.unshift({
      id: `src_${cleanId}_primary`,
      name: cleanSourceLabel,
      nameBn: cleanSourceLabel,
      type: cleanSourceType,
      url: cleanVideoUrl,
      order: 1,
    });
  }

  safeSources = safeSources.map((s, idx) => ({
    ...s,
    order: typeof s.order === 'number' ? s.order : idx + 1,
  }));

  const primaryVideoUrl = cleanVideoUrl || safeSources[0]?.url || '';

  // 2. Validate & normalize slides array with backward compatibility & deduplication
  let safeSlides: ClassSlide[] = [];
  const rawSlides = Array.isArray(params.slides) ? params.slides : [];
  if (rawSlides.length > 0) {
    safeSlides = rawSlides.map((sld, idx) => {
      const sUrl = (sld.url || sld.slideUrl || '').trim();
      const cleanIcon = (sld.icon || 'FileText').trim();
      const fallbackSlideTitle = getDefaultSlideTitleForIcon(cleanIcon);
      const resolvedTitle = (sld.title || sld.titleBn || fallbackSlideTitle).trim() || fallbackSlideTitle;
      const resolvedTitleBn = (sld.titleBn || sld.title || fallbackSlideTitle).trim() || fallbackSlideTitle;
      return {
        id: sld.id || `sld_${cleanId}_${idx + 1}`,
        classId: cleanId,
        title: resolvedTitle,
        titleBn: resolvedTitleBn,
        content: (sld.content || sld.description || '').trim(),
        description: (sld.description || sld.content || '').trim(),
        icon: cleanIcon,
        url: sUrl,
        slideUrl: sUrl,
        sourceType: (sld.sourceType as SlideSourceType) || 'google_slides',
        order: typeof sld.order === 'number' ? sld.order : idx + 1,
        isCompleted: Boolean(sld.isCompleted),
      };
    }).filter((sld) => Boolean(sld.url));
  }

  if (params.slide && (params.slide.url || params.slide.slideUrl)) {
    const rawSlideUrl = (params.slide.url || params.slide.slideUrl || '').trim();
    if (rawSlideUrl && !safeSlides.some((sld) => sld.url === rawSlideUrl)) {
      const cleanIcon = (params.slide.icon || 'FileText').trim();
      const fallbackSlideTitle = getDefaultSlideTitleForIcon(cleanIcon);
      const resolvedTitle = (params.slide.title || params.slide.titleBn || fallbackSlideTitle).trim() || fallbackSlideTitle;
      const resolvedTitleBn = (params.slide.titleBn || params.slide.title || fallbackSlideTitle).trim() || fallbackSlideTitle;
      safeSlides.push({
        id: params.slide.id || `sld_${cleanId}_${safeSlides.length + 1}`,
        classId: cleanId,
        title: resolvedTitle,
        titleBn: resolvedTitleBn,
        content: (params.slide.content || params.slide.description || '').trim(),
        description: (params.slide.description || params.slide.content || '').trim(),
        icon: cleanIcon,
        url: rawSlideUrl,
        slideUrl: rawSlideUrl,
        sourceType: (params.slide.sourceType as SlideSourceType) || 'google_slides',
        order: typeof params.slide.order === 'number' ? params.slide.order : safeSlides.length + 1,
        isCompleted: Boolean(params.slide.isCompleted),
      });
    }
  }

  const safeSlide: ClassSlide | null = safeSlides.length > 0 ? safeSlides[0] : null;

  // 3. Validate & normalize pdfFiles array
  let safePdfFiles: CourseResource[] = [];
  const rawPdfFiles = Array.isArray(params.pdfFiles) ? params.pdfFiles : [];
  if (rawPdfFiles.length > 0) {
    safePdfFiles = rawPdfFiles.map((pdf, idx) => ({
      id: pdf.id || `pdf_${cleanId}_${idx + 1}`,
      name: (pdf.name || 'PDF Document').trim(),
      url: (pdf.url || '').trim(),
      icon: pdf.icon || 'FileText',
      enabled: pdf.enabled !== undefined ? Boolean(pdf.enabled) : true,
      order: typeof pdf.order === 'number' ? pdf.order : idx + 1,
    })).filter((pdf) => Boolean(pdf.url));
  }

  // 4. Validate & normalize resources array
  let safeResources: CourseResource[] = [];
  const rawResources = Array.isArray(params.resources) ? params.resources : [];
  if (rawResources.length > 0) {
    safeResources = rawResources.map((res, idx) => ({
      id: res.id || `res_${cleanId}_${idx + 1}`,
      name: (res.name || 'Resource').trim(),
      url: (res.url || '').trim(),
      icon: res.icon || 'Link',
      enabled: res.enabled !== undefined ? Boolean(res.enabled) : true,
      order: typeof res.order === 'number' ? res.order : idx + 1,
    })).filter((res) => Boolean(res.url));
  }

  return {
    id: cleanId,
    courseId: cleanCourseId,
    subjectId: cleanSubjectId,
    chapterId: cleanChapterId,
    title: cleanTitle || cleanTitleBn,
    titleBn: cleanTitleBn || cleanTitle,
    description: (params.description || params.descriptionBn || '').trim(),
    descriptionBn: (params.descriptionBn || params.description || '').trim(),
    durationMinutes: typeof params.durationMinutes === 'number' ? params.durationMinutes : undefined,
    durationSeconds: typeof params.durationSeconds === 'number' ? params.durationSeconds : (params.durationSeconds === null ? null : undefined),
    order: Math.max(1, Number(params.order) || 1),
    videoUrl: primaryVideoUrl,
    sourceType: cleanSourceType,
    sourceLabel: cleanSourceLabel,
    sources: safeSources,
    pdfFiles: safePdfFiles,
    slides: safeSlides,
    resources: safeResources,
    slide: safeSlide,
    isCompleted: Boolean(params.isCompleted),
    isLive: Boolean(params.isLive),
    liveStatus: params.liveStatus || (params.isLive ? 'live' : undefined),
    liveStreamUrl: (params.liveStreamUrl || '').trim(),
    liveScheduledAt: (params.liveScheduledAt || '').trim(),
    isDemo: Boolean(params.isDemo),
    ...(typeof params.lectureNumber === 'number' && !isNaN(params.lectureNumber)
      ? { lectureNumber: Math.max(1, Math.floor(params.lectureNumber)) }
      : {}),
    ...(params.lectureType === 'full' || params.lectureType === 'regular'
      ? { lectureType: params.lectureType }
      : {}),
    ...(String(params.libraryLectureId || '').trim()
      ? { libraryLectureId: String(params.libraryLectureId).trim() }
      : {}),
    ...(params.createdAt ? { createdAt: params.createdAt } : {}),
    ...(params.updatedAt ? { updatedAt: params.updatedAt } : {}),
  };
}

/**
 * Validates and builds a safe Chapter inside a Subject.
 * Hierarchy: Course -> Subject -> Chapter -> Lecture
 */
export function buildSafeChapter(params: {
  id?: string;
  subjectId: string;
  title: string;
  titleBn?: string;
  order?: number;
  chapterNumber?: number;
  libraryChapterId?: string;
  lectures?: ClassItem[];
  classes?: ClassItem[];
  isDemo?: boolean;
}): Chapter {
  const cleanId = (params.id || `chap_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`).trim();
  const cleanSubjectId = (params.subjectId || '').trim();
  const cleanTitle = (params.title || params.titleBn || '').trim();
  const cleanTitleBn = (params.titleBn || params.title || '').trim();
  const safeChapterNumber = normalizeChapterSerial(params.chapterNumber);
  const safeLibraryChapterId = String(params.libraryChapterId || '').trim();
  const safeOrder =
    safeChapterNumber !== null
      ? safeChapterNumber
      : typeof params.order === 'number' && Number.isFinite(params.order) && params.order >= 1
      ? Math.floor(params.order)
      : 1;

  const rawLectures = Array.isArray(params.lectures)
    ? params.lectures
    : Array.isArray(params.classes)
    ? params.classes
    : [];

  const safeLectures: ClassItem[] = rawLectures.map((l) =>
    buildSafeClassItem({
      ...l,
      subjectId: cleanSubjectId,
      chapterId: cleanId,
    })
  );

  return {
    id: cleanId,
    subjectId: cleanSubjectId,
    title: cleanTitle || cleanTitleBn,
    titleBn: cleanTitleBn || cleanTitle,
    order: safeOrder,
    ...(safeChapterNumber !== null ? { chapterNumber: safeChapterNumber } : {}),
    ...(safeLibraryChapterId ? { libraryChapterId: safeLibraryChapterId } : {}),
    classesCount: safeLectures.length,
    lectures: safeLectures,
    classes: safeLectures,
    isDemo: Boolean(params.isDemo),
  };
}
export function sortSubjectsByOrder(subjects?: Subject[]): Subject[] {
  if (!Array.isArray(subjects) || subjects.length === 0) return [];
  return [...subjects].sort((a, b) => {
    const orderA = typeof a.sortOrder === 'number' && !isNaN(a.sortOrder)
      ? a.sortOrder
      : (typeof a.order === 'number' && !isNaN(a.order) ? a.order : 9999);
    const orderB = typeof b.sortOrder === 'number' && !isNaN(b.sortOrder)
      ? b.sortOrder
      : (typeof b.order === 'number' && !isNaN(b.order) ? b.order : 9999);
    return orderA - orderB;
  });
}

/**
 * Validates and builds a safe Subject with clean chapters & classes.
 * Hierarchy: Course -> Subject -> Chapter -> Lecture
 */
export function buildSafeSubject(params: {
  id?: string;
  courseId: string;
  title: string;
  titleBn?: string;
  iconName?: string;
  order?: number;
  sortOrder?: number;
  librarySubjectId?: string;
  chapters?: Chapter[];
  classes?: ClassItem[];
}): Subject {
  const cleanId = (params.id || `sub_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`).trim();
  const cleanCourseId = (params.courseId || '').trim();
  const cleanTitle = (params.title || params.titleBn || '').trim();
  const cleanTitleBn = (params.titleBn || params.title || '').trim();

  if (!cleanId || !cleanCourseId) {
    throw new Error('Subject ID and Course ID are required.');
  }

  let safeChapters: Chapter[] = [];

  if (Array.isArray(params.chapters) && params.chapters.length > 0) {
    safeChapters = sortChaptersByOrder(
      params.chapters.map((ch) =>
        buildSafeChapter({
          ...ch,
          subjectId: cleanId,
        })
      )
    );
  } else if (Array.isArray(params.classes) && params.classes.length > 0) {
    // Migration for existing subjects with flattened classes
    const defaultChapter = buildSafeChapter({
      id: `chap_${cleanId}_1`,
      subjectId: cleanId,
      title: cleanTitle || 'General',
      titleBn: cleanTitleBn || 'সাধারণ অধ্যায়',
      order: 1,
      lectures: params.classes,
    });
    safeChapters = [defaultChapter];
  }

  // Flattened lectures for fast access
  const allLectures: ClassItem[] = [];
  safeChapters.forEach((ch) => {
    (ch.lectures || []).forEach((lec) => {
      allLectures.push(lec);
    });
  });

  const resolvedSortOrder = typeof params.sortOrder === 'number' && !isNaN(params.sortOrder)
    ? params.sortOrder
    : (typeof params.order === 'number' && !isNaN(params.order) ? params.order : 1);

  return {
    id: cleanId,
    courseId: cleanCourseId,
    title: cleanTitle || cleanTitleBn,
    titleBn: cleanTitleBn || cleanTitle,
    iconName: params.iconName || 'BookOpen',
    order: resolvedSortOrder,
    sortOrder: resolvedSortOrder,
    ...(String(params.librarySubjectId || '').trim()
      ? { librarySubjectId: String(params.librarySubjectId).trim() }
      : {}),
    chaptersCount: safeChapters.length,
    classesCount: allLectures.length,
    chapters: safeChapters,
    classes: allLectures,
  };
}

/**
 * Validates and builds a completely safe Course document for Firestore.
 */
export function buildSafeCourse(course: Partial<Course>): Course {
  const cleanId = (course.id || `course_${Date.now()}`).trim();
  const cleanTitle = (course.title || course.titleBn || 'New Course').trim();
  const cleanTitleBn = (course.titleBn || course.title || 'নতুন কোর্স').trim();

  const rawSubjects = Array.isArray(course.subjects) ? course.subjects : [];
  const sortedRaw = sortSubjectsByOrder(rawSubjects);

  const safeSubjects: Subject[] = sortedRaw.map((s, idx) => {
    const resolvedOrder = typeof s.sortOrder === 'number' && !isNaN(s.sortOrder)
      ? s.sortOrder
      : (typeof s.order === 'number' && !isNaN(s.order) ? s.order : idx + 1);
    return buildSafeSubject({
      ...s,
      courseId: cleanId,
      order: resolvedOrder,
      sortOrder: resolvedOrder,
    });
  });

  let totalClasses = 0;
  let totalSlides = 0;

  safeSubjects.forEach((s) => {
    totalClasses += s.classes.length;
    s.classes.forEach((c) => {
      if (Array.isArray(c.slides) && c.slides.length > 0) {
        totalSlides += c.slides.length;
      } else if (c.slide && (c.slide.url || c.slide.slideUrl)) {
        totalSlides += 1;
      }
    });
  });

  // Clean and resolve instructor name with zero hardcoded admin name fallback
  const rawInstructorName = course.instructorName !== undefined
    ? course.instructorName
    : (course.instructor?.name !== undefined ? course.instructor.name : '');
  const cleanInstructorName = typeof rawInstructorName === 'string' ? rawInstructorName.trim() : '';

  const cleanInstructorTitle = typeof course.instructor?.title === 'string' ? course.instructor.title.trim() : '';
  const cleanInstructorAvatar = typeof course.instructor?.avatarUrl === 'string' ? course.instructor.avatarUrl.trim() : '';
  const cleanInstructorInstitution = typeof course.instructor?.institution === 'string' ? course.instructor.institution.trim() : '';

  let safeRoutine: CourseRoutine | null = null;
  if (course.routine && (course.routine.fileUrl || (course.routine as any).url)) {
    const rawUrl = (course.routine.fileUrl || (course.routine as any).url || '').trim();
    if (rawUrl) {
      const rawImages = Array.isArray(course.routine.images)
        ? course.routine.images.filter((img: any) => typeof img === 'string' && img.trim().length > 0).map((img: string) => img.trim())
        : [rawUrl];

      safeRoutine = {
        id: course.routine.id || `routine_${cleanId}`,
        courseId: cleanId,
        fileUrl: rawUrl,
        fileName: (course.routine.fileName || 'course_routine').trim(),
        fileType: course.routine.fileType === 'pdf' ? 'pdf' : 'image',
        fileSize: typeof course.routine.fileSize === 'number' ? course.routine.fileSize : undefined,
        storagePath: (course.routine.storagePath || '').trim() || undefined,
        uploadedAt: course.routine.uploadedAt || new Date().toISOString(),
        updatedAt: course.routine.updatedAt || new Date().toISOString(),
        images: rawImages.length > 0 ? rawImages : [rawUrl],
        driveLink: (course.routine.driveLink || '').trim() || undefined,
        originalDriveUrl: (course.routine.originalDriveUrl || '').trim() || undefined,
      };
    }
  }

  const safePricing = resolveCoursePricing(course);
  const safePreBookingEnabled = Boolean(course.preBookingEnabled);
  const parsedPreBookingPrice =
    course.preBookingPrice !== undefined && course.preBookingPrice !== null
      ? Number(course.preBookingPrice)
      : Number.NaN;
  const safePreBookingPrice =
    safePreBookingEnabled && Number.isFinite(parsedPreBookingPrice) && parsedPreBookingPrice >= 0
      ? Math.round(parsedPreBookingPrice * 100) / 100
      : null;
  const rawPreBookingEnd =
    typeof course.preBookingEndAt === 'string' ? course.preBookingEndAt.trim() : '';
  const parsedPreBookingEndMs = rawPreBookingEnd ? Date.parse(rawPreBookingEnd) : Number.NaN;
  const safePreBookingEndAt =
    safePreBookingEnabled && Number.isFinite(parsedPreBookingEndMs)
      ? new Date(parsedPreBookingEndMs).toISOString()
      : null;
  const safePreBookingLabel =
    safePreBookingEnabled && typeof course.preBookingLabel === 'string' && course.preBookingLabel.trim()
      ? course.preBookingLabel.trim().slice(0, 80)
      : null;

  return {
    id: cleanId,
    title: cleanTitle,
    titleBn: cleanTitleBn,
    shortDescription: (course.shortDescription || course.shortDescriptionBn || '').trim(),
    shortDescriptionBn: (course.shortDescriptionBn || course.shortDescription || '').trim(),
    description: (course.description || course.descriptionBn || '').trim(),
    descriptionBn: (course.descriptionBn || course.description || '').trim(),
    thumbnail: formatGoogleDriveImageUrl(course.thumbnail || ''),
    price: safePricing.originalPrice,
    discountPrice: safePricing.discountedPrice,
    ...(course.originalPrice !== undefined || course.discountedPrice !== undefined || course.isFree !== undefined
      ? {
          originalPrice: safePricing.originalPrice,
          discountedPrice: safePricing.discountedPrice,
          isFree: safePricing.isFree,
        }
      : {}),
    ...(course.catalogType !== undefined
      ? { catalogType: normalizeCatalogType(course.catalogType) }
      : {}),
    ...(course.preBookingEnabled !== undefined
      ? {
          preBookingEnabled: safePreBookingEnabled,
          preBookingPrice: safePreBookingPrice,
          preBookingEndAt: safePreBookingEndAt,
          preBookingLabel: safePreBookingLabel,
        }
      : {}),
    currency: course.currency || '৳',
    courseType: (course.courseType === 'HSC' ? 'HSC' : 'SSC') as AcademicCourseType,
    ...(course.categoryId !== undefined
      ? { categoryId: course.categoryId ? String(course.categoryId).trim() : null }
      : {}),
    ...(course.categoryName !== undefined
      ? { categoryName: course.categoryName ? String(course.categoryName).trim() : null }
      : {}),
    ...(course.divisionId !== undefined
      ? { divisionId: course.divisionId ? String(course.divisionId).trim() : null }
      : {}),
    ...(course.divisionName !== undefined
      ? { divisionName: course.divisionName ? String(course.divisionName).trim() : null }
      : {}),
    ...(course.categoryIds !== undefined
      ? {
          categoryIds: Array.isArray(course.categoryIds)
            ? Array.from(
                new Set(
                  course.categoryIds
                    .map((id) => (typeof id === 'string' ? id.trim() : ''))
                    .filter((id) => id.length > 0)
                )
              )
            : [],
        }
      : {}),
    ...(course.categoryAssignments !== undefined
      ? {
          categoryAssignments: Array.isArray(course.categoryAssignments)
            ? (() => {
                const seen = new Set<string>();
                const cleaned: CourseCategoryAssignment[] = [];
                for (const item of course.categoryAssignments) {
                  if (!item || typeof item !== 'object') continue;
                  const catId = typeof item.categoryId === 'string' ? item.categoryId.trim() : '';
                  if (!catId) continue;
                  const divId =
                    typeof item.divisionId === 'string' && item.divisionId.trim()
                      ? item.divisionId.trim()
                      : null;
                  const key = `${catId}::${divId || ''}`;
                  if (seen.has(key)) continue;
                  seen.add(key);
                  cleaned.push({
                    categoryId: catId,
                    categoryName:
                      typeof item.categoryName === 'string' && item.categoryName.trim()
                        ? item.categoryName.trim()
                        : null,
                    categoryLabelEn:
                      typeof item.categoryLabelEn === 'string' && item.categoryLabelEn.trim()
                        ? item.categoryLabelEn.trim()
                        : null,
                    categoryLabelBn:
                      typeof item.categoryLabelBn === 'string' && item.categoryLabelBn.trim()
                        ? item.categoryLabelBn.trim()
                        : null,
                    categorySlug:
                      typeof item.categorySlug === 'string' && item.categorySlug.trim()
                        ? item.categorySlug.trim()
                        : null,
                    divisionId: divId,
                    divisionName:
                      divId && typeof item.divisionName === 'string' && item.divisionName.trim()
                        ? item.divisionName.trim()
                        : null,
                  });
                }
                return cleaned;
              })()
            : [],
        }
      : {}),
    ...(course.libraryId !== undefined
      ? { libraryId: course.libraryId ? String(course.libraryId).trim() : null }
      : {}),
    ...(course.classBatchId !== undefined
      ? { classBatchId: course.classBatchId ? String(course.classBatchId).trim() : null }
      : {}),
    ...(course.classBatchName !== undefined
      ? { classBatchName: course.classBatchName ? String(course.classBatchName).trim() : null }
      : {}),
    category: course.category || 'uncategorized',
    categoryLabelBn: course.categoryLabelBn || 'সাধারণ',
    categoryLabelEn: course.categoryLabelEn || 'General',
    status: course.status || 'available',
    isFeatured: Boolean(course.isFeatured),
    ...(typeof course.featuredOrder === 'number' && !isNaN(course.featuredOrder) ? { featuredOrder: course.featuredOrder } : {}),
    assignedSections: Array.isArray(course.assignedSections)
      ? course.assignedSections.filter((s) => typeof s === 'string' && s.trim().length > 0)
      : [],
    isPopular: Boolean(course.isPopular),
    isRecentlyAdded: Boolean(course.isRecentlyAdded),
    isDemo: Boolean(course.isDemo),
    ...(course.platformId !== undefined
      ? { platformId: course.platformId ? String(course.platformId).trim() : null }
      : {}),
    ...(course.instructorIds !== undefined
      ? {
          instructorIds: Array.isArray(course.instructorIds)
            ? Array.from(
                new Set(
                  course.instructorIds
                    .map((id) => (typeof id === 'string' ? id.trim() : ''))
                    .filter((id) => id.length > 0)
                )
              )
            : [],
        }
      : {}),
    instructorName: cleanInstructorName,
    instructor: {
      id: course.instructor?.id || `inst_${Date.now()}`,
      name: cleanInstructorName,
      title: cleanInstructorTitle,
      avatarUrl: cleanInstructorAvatar,
      institution: cleanInstructorInstitution,
    },
    subjectsCount: safeSubjects.length,
    classesCount: totalClasses,
    slidesCount: totalSlides,
    ...(typeof course.totalDurationHours === 'number' && !isNaN(course.totalDurationHours)
      ? { totalDurationHours: Math.max(0, course.totalDurationHours) }
      : {}),
    enrolledCount: Math.max(0, Number(course.enrolledCount) || 0),
    ...(course.adminId ? { adminId: String(course.adminId).trim() } : {}),
    createdAt: course.createdAt || new Date().toISOString(),
    subjects: safeSubjects,
    routine: safeRoutine,
    telegramGroupLink: (course.telegramGroupLink || '').trim(),
    telegramChannelLink: (course.telegramChannelLink || '').trim(),
    resourceGroupName: (course.resourceGroupName || '').trim(),
    resources: Array.isArray(course.resources)
      ? course.resources
          .map((r: any, idx: number) => {
            const cleanName = typeof r?.name === 'string' ? r.name.trim() : '';
            const cleanUrl = typeof r?.url === 'string' ? r.url.trim() : '';
            return {
              id: r?.id || `res_${cleanId}_${idx + 1}`,
              name: cleanName || (cleanUrl ? 'Resource Link' : ''),
              url: cleanUrl,
              icon: typeof r?.icon === 'string' && r.icon.trim() ? r.icon.trim() : 'Link',
              enabled: typeof r?.enabled === 'boolean' ? r.enabled : true,
              order: typeof r?.order === 'number' ? r.order : idx,
            };
          })
          .filter((r) => Boolean(r.url))
          .sort((a, b) => a.order - b.order)
      : [],
    ...(typeof course.referralEnabled === 'boolean' ? { referralEnabled: course.referralEnabled } : {}),
    ...(course.studentDiscountType ? { studentDiscountType: course.studentDiscountType } : {}),
    ...(typeof course.studentDiscountValue === 'number' ? { studentDiscountValue: course.studentDiscountValue } : {}),
    ...(course.referrerCommissionType ? { referrerCommissionType: course.referrerCommissionType } : {}),
    ...(typeof course.referrerCommissionValue === 'number' ? { referrerCommissionValue: course.referrerCommissionValue } : {}),
    ...(course.referralCommissionType ? { referralCommissionType: course.referralCommissionType } : {}),
    ...(typeof course.referralCommissionValue === 'number' ? { referralCommissionValue: course.referralCommissionValue } : {}),
    ...(typeof course.referralCommissionRate === 'number' ? { referralCommissionRate: course.referralCommissionRate } : {}),
    ...(typeof course.referralCommissionAmount === 'number' ? { referralCommissionAmount: course.referralCommissionAmount } : {}),
    ...(typeof course.referralCommissionEnabled === 'boolean' ? { referralCommissionEnabled: course.referralCommissionEnabled } : {}),
    ...(course.adminReferralCommissionType ? { adminReferralCommissionType: course.adminReferralCommissionType } : {}),
    ...(typeof course.adminReferralCommissionValue === 'number' ? { adminReferralCommissionValue: course.adminReferralCommissionValue } : {}),
    ...(typeof course.adminReferralCommissionRate === 'number' ? { adminReferralCommissionRate: course.adminReferralCommissionRate } : {}),
    ...(typeof course.adminReferralCommissionAmount === 'number' ? { adminReferralCommissionAmount: course.adminReferralCommissionAmount } : {}),
    ...(typeof course.adminReferralCommissionEnabled === 'boolean' ? { adminReferralCommissionEnabled: course.adminReferralCommissionEnabled } : {}),
    ...(course.referralDiscountType ? { referralDiscountType: course.referralDiscountType } : {}),
    ...(typeof course.referralDiscountValue === 'number' ? { referralDiscountValue: course.referralDiscountValue } : {}),
    ...(typeof course.referralDiscountRate === 'number' ? { referralDiscountRate: course.referralDiscountRate } : {}),
    ...(typeof course.referralDiscountAmount === 'number' ? { referralDiscountAmount: course.referralDiscountAmount } : {}),
    ...(typeof course.referralDiscountEnabled === 'boolean' ? { referralDiscountEnabled: course.referralDiscountEnabled } : {}),
  };
}

/**
 * Validates and builds a safe CourseAccessItem document for Firestore with no undefined fields.
 */
export function buildSafeCourseAccessItem(params: {
  id?: string;
  studentUid: string;
  userId?: string;
  studentId: string;
  studentName?: string;
  studentEmail?: string;
  studentPhoto?: string;
  courseId: string;
  courseTitle: string;
  courseTitleBn?: string;
  courseName?: string;
  courseType?: string;
  category?: string;
  categoryLabelBn?: string;
  categoryLabelEn?: string;
  status?: AccessStatus;
  accessType?: AccessType;
  paymentStatus?: PaymentStatus;
  grantedBy: string;
  accessGrantedBy?: string;
  grantedByUid?: string;
  grantedByEmail?: string;
  grantedByName?: string;
  grantedAt?: string;
  startDate?: string;
  expiresAt?: string | null;
  adminNote?: string;
  amountPaid?: number;
  enrollmentAmount?: number;
  createdAt?: string;
  updatedAt?: string;
}): CourseAccessItem {
  const cleanId = (params.id || `acc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`).trim();
  const cleanStudentUid = (params.studentUid || '').trim();
  const cleanStudentId = (params.studentId || '').trim();
  const cleanCourseId = (params.courseId || '').trim();

  if (!cleanStudentUid) {
    throw new Error('Student UID is required for granting course access.');
  }
  if (!cleanCourseId) {
    throw new Error('Course ID is required for granting course access.');
  }

  const nowIso = new Date().toISOString();
  const rawAmount = params.amountPaid !== undefined ? Number(params.amountPaid) : Number(params.enrollmentAmount);
  const safeAmount = isNaN(rawAmount) ? 0 : Math.max(0, rawAmount);
  const safePaymentStatus: PaymentStatus = params.paymentStatus || (safeAmount > 0 ? 'paid' : 'free');
  const safeAccessType: AccessType = params.accessType || (safeAmount > 0 ? 'purchase' : 'admin_granted');
  const safeCourseTitle = (params.courseTitle || params.courseName || 'Course').trim();
  const safeCourseTitleBn = (params.courseTitleBn || safeCourseTitle || 'কোর্স').trim();
  const safeGrantedBy = (params.grantedBy || params.accessGrantedBy || 'Admin').trim();

  return {
    id: cleanId,
    studentUid: cleanStudentUid,
    userId: cleanStudentUid,
    studentId: cleanStudentId || 'NX-000000',
    studentName: (params.studentName || 'Student').trim(),
    studentEmail: (params.studentEmail || '').trim(),
    studentPhoto: (params.studentPhoto || '').trim(),
    courseId: cleanCourseId,
    courseTitle: safeCourseTitle,
    courseTitleBn: safeCourseTitleBn,
    courseName: safeCourseTitle,
    courseType: (params.courseType || params.category || 'General').trim(),
    category: (params.category || 'general').trim(),
    categoryLabelBn: (params.categoryLabelBn || 'কোর্স').trim(),
    categoryLabelEn: (params.categoryLabelEn || 'Course').trim(),
    status: (params.status || 'active') as AccessStatus,
    accessType: safeAccessType,
    paymentStatus: safePaymentStatus,
    grantedBy: safeGrantedBy,
    accessGrantedBy: safeGrantedBy,
    ...(params.grantedByUid ? { grantedByUid: params.grantedByUid.trim() } : {}),
    ...(params.grantedByEmail ? { grantedByEmail: params.grantedByEmail.toLowerCase().trim() } : {}),
    ...(params.grantedByName ? { grantedByName: params.grantedByName.trim() } : {}),
    grantedAt: params.grantedAt || nowIso,
    startDate: params.startDate || nowIso,
    expiresAt: params.expiresAt || null,
    adminNote: (params.adminNote || 'Admin manual access grant').trim(),
    amountPaid: safeAmount,
    enrollmentAmount: safeAmount,
    createdAt: params.createdAt || nowIso,
    updatedAt: params.updatedAt || nowIso,
  };
}

/**
 * Validates and builds a safe CourseCategory document for Firestore.
 */
export function buildSafeCategory(params: {
  id?: string;
  name?: string;
  slug?: string;
  nameEn?: string;
  nameBn?: string;
  thumbnail?: string;
  image?: string;
  hasDivisions?: boolean;
  divisions?: CourseDivision[];
  isActive?: boolean;
  sortOrder?: number;
  description?: string;
  descriptionBn?: string;
  icon?: string;
  color?: string;
  displayOrder?: number;
  createdAt?: string;
  updatedAt?: string;
  existingIds?: Iterable<string>;
}): CourseCategory {
  const cleanName = (params.name || params.nameEn || params.nameBn || '').trim();
  const cleanNameEn = (params.nameEn || cleanName).trim();
  const cleanNameBn = (params.nameBn || cleanName).trim();

  if (!cleanName && !cleanNameEn && !cleanNameBn) {
    throw new Error('Category name is required.');
  }

  const cleanSlug = slugifyCategory(params.slug || cleanNameEn || cleanName, 'cat');
  const rawId = (params.id || '').trim();
  const cleanId = rawId || generateStableCategoryId(cleanNameEn || cleanName, params.existingIds || []);
  const nowIso = new Date().toISOString();
  const resolvedThumb = params.thumbnail !== undefined
    ? params.thumbnail
    : (params.image || '');
  const formattedThumb = resolvedThumb && resolvedThumb.trim()
    ? formatGoogleDriveImageUrl(resolvedThumb.trim())
    : '';

  const normalized = normalizeCategory(
    {
      id: cleanId,
      name: cleanName || cleanNameEn,
      slug: cleanSlug,
      nameEn: cleanNameEn || cleanName,
      nameBn: cleanNameBn || cleanNameEn || cleanName,
      thumbnail: formattedThumb,
      image: formattedThumb,
      hasDivisions: params.hasDivisions === true,
      divisions: Array.isArray(params.divisions) ? params.divisions : [],
      isActive: params.isActive !== false,
      sortOrder:
        typeof params.sortOrder === 'number'
          ? params.sortOrder
          : (typeof params.displayOrder === 'number' ? params.displayOrder : 0),
      displayOrder:
        typeof params.sortOrder === 'number'
          ? params.sortOrder
          : (typeof params.displayOrder === 'number' ? params.displayOrder : 0),
      description: params.description || '',
      descriptionBn: params.descriptionBn || '',
      icon: params.icon || 'BookOpen',
      color: params.color || '',
      createdAt: params.createdAt || nowIso,
      updatedAt: params.updatedAt || nowIso,
    },
    cleanId
  );

  return normalized;
}

/**
 * Validates and builds a safe Coupon document for Firestore.
 */
export function buildSafeCoupon(params: {
  id?: string;
  code: string;
  discountType?: 'percentage';
  discountValue: number;
  applicableCourseIds?: string[];
  appliesToAllCourses?: boolean;
  active?: boolean;
  usageLimit?: number | null;
  usedCount?: number;
  expiresAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
}): Coupon {
  const cleanCode = (params.code || '').trim().toUpperCase();
  if (!cleanCode) {
    throw new Error('Coupon code is required.');
  }

  // Validate discount percentage (1% to 100%)
  const rawDiscount = Number(params.discountValue);
  if (isNaN(rawDiscount) || rawDiscount < 1 || rawDiscount > 100) {
    throw new Error('Discount percentage must be between 1% and 100%.');
  }
  const discountValue = Math.min(100, Math.max(1, Math.round(rawDiscount)));

  const cleanId = (params.id || `coupon_${cleanCode.toLowerCase()}_${Date.now()}`).trim();
  const appliesToAll = Boolean(params.appliesToAllCourses ?? (Array.isArray(params.applicableCourseIds) && params.applicableCourseIds.length === 0));
  const applicableCourseIds = appliesToAll
    ? []
    : Array.isArray(params.applicableCourseIds)
    ? Array.from(new Set(params.applicableCourseIds.filter(Boolean)))
    : [];

  const rawUsageLimit = params.usageLimit !== undefined && params.usageLimit !== null ? Number(params.usageLimit) : null;
  const usageLimit = rawUsageLimit !== null && !isNaN(rawUsageLimit) && rawUsageLimit > 0 ? Math.round(rawUsageLimit) : null;
  const usedCount = typeof params.usedCount === 'number' && !isNaN(params.usedCount) && params.usedCount >= 0 ? Math.round(params.usedCount) : 0;

  const nowIso = new Date().toISOString();

  return {
    id: cleanId,
    code: cleanCode,
    discountType: 'percentage',
    discountValue,
    applicableCourseIds,
    appliesToAllCourses: appliesToAll,
    active: params.active !== undefined ? Boolean(params.active) : true,
    usageLimit,
    usedCount,
    expiresAt: params.expiresAt || null,
    createdAt: params.createdAt || nowIso,
    updatedAt: params.updatedAt || nowIso,
    createdBy: (params.createdBy || 'admin').trim(),
  };
}

/**
 * Validates a coupon against a specific course, expiration date, and usage limits.
 */
export function validateCouponForCourse(
  coupon: Coupon | null | undefined,
  courseId: string
): { isValid: boolean; errorKey?: string; errorMessage?: string } {
  if (!coupon) {
    return { isValid: false, errorKey: 'couponNotFound', errorMessage: 'কুপনটি পাওয়া যায়নি।' };
  }

  if (!coupon.active) {
    return { isValid: false, errorKey: 'couponInactive', errorMessage: 'এই কুপনটি বর্তমানে নিষ্ক্রিয় রয়েছে।' };
  }

  // Check expiration date
  if (coupon.expiresAt) {
    const expiryTime = new Date(coupon.expiresAt).getTime();
    if (!isNaN(expiryTime) && expiryTime < Date.now()) {
      return { isValid: false, errorKey: 'couponExpired', errorMessage: 'এই কুপনটির মেয়াদ শেষ হয়ে গেছে।' };
    }
  }

  // Check usage limit
  if (coupon.usageLimit !== null && coupon.usageLimit !== undefined) {
    if (coupon.usedCount >= coupon.usageLimit) {
      return { isValid: false, errorKey: 'couponLimitReached', errorMessage: 'এই কুপনটির ব্যবহারের সর্বোচ্চ সীমা শেষ হয়ে গেছে।' };
    }
  }

  // Check course applicability
  if (!coupon.appliesToAllCourses) {
    if (!coupon.applicableCourseIds || !coupon.applicableCourseIds.includes(courseId)) {
      return { isValid: false, errorKey: 'couponNotApplicable', errorMessage: 'এই কুপনটি নির্বাচিত কোর্সের জন্য প্রযোজ্য নয়।' };
    }
  }

  return { isValid: true };
}

/**
 * Calculates exact discount amount and final price without floating point issues.
 */
export function calculateDiscount(
  originalPrice: number,
  discountPercentage: number
): { originalPrice: number; discountAmount: number; finalPrice: number } {
  const safeOriginal = Math.max(0, Math.round(originalPrice));
  const safePercentage = Math.min(100, Math.max(0, Math.round(discountPercentage)));

  if (safePercentage === 0 || safeOriginal === 0) {
    return {
      originalPrice: safeOriginal,
      discountAmount: 0,
      finalPrice: safeOriginal,
    };
  }

  const discountAmount = Math.round((safeOriginal * safePercentage) / 100);
  const finalPrice = Math.max(0, safeOriginal - discountAmount);

  return {
    originalPrice: safeOriginal,
    discountAmount,
    finalPrice,
  };
}

/**
 * Detects if a sales record is marked as test, or was generated with test accounts / test coupons / test indicators.
 */
export function isLikelyTestSale(sale: Partial<SaleRecord>): boolean {
  if (sale.isTest === true) return true;
  if (sale.saleType === 'test') return true;

  const notesLower = (sale.notes || '').toLowerCase();
  if (notesLower.includes('test') || notesLower.includes('demo') || notesLower.includes('পরীক্ষা')) {
    return true;
  }

  const emailLower = (sale.studentEmail || '').toLowerCase();
  if (
    emailLower.includes('test') ||
    emailLower.includes('example.com') ||
    emailLower.includes('demo') ||
    emailLower.includes('sample')
  ) {
    return true;
  }

  const nameLower = (sale.studentName || '').toLowerCase();
  if (nameLower.includes('test') || nameLower.includes('demo') || nameLower.includes('টেস্ট')) {
    return true;
  }

  const couponLower = (sale.couponCode || '').toLowerCase();
  if (couponLower.includes('test') || couponLower.includes('demo') || couponLower === 'test100' || couponLower === 'testsale') {
    return true;
  }

  const idLower = (sale.id || '').toLowerCase();
  if (idLower.includes('test') || idLower.includes('demo')) {
    return true;
  }

  return false;
}

/**
 * Builds a safe, validated SaleRecord object for Firestore writes.
 */
export function buildSafeSaleRecord(params: {
  id?: string;
  accessId?: string;
  courseId: string;
  courseTitle?: string;
  courseTitleBn?: string;
  courseCategory?: string;
  studentId: string;
  studentUid?: string;
  studentName?: string;
  studentEmail?: string;
  studentPhoto?: string;
  originalPrice?: number;
  discountAmount?: number;
  finalPrice?: number;
  amountPaid?: number;
  couponId?: string | null;
  couponCode?: string | null;
  discountPercentage?: number;
  paymentStatus?: PaymentStatus;
  paymentMethod?: string;
  saleType?: string;
  isTest?: boolean;
  notes?: string;
  grantedBy?: string;
  grantedByUid?: string;
  grantedByEmail?: string;
  grantedByName?: string;
  confirmedBy?: string;
  confirmedByName?: string;
  date?: string;
  createdAt?: string;
  updatedAt?: string;
}): SaleRecord {
  const cleanId = (params.id || `sale_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`).trim();
  const nowIso = new Date().toISOString();

  const originalPrice = Math.max(0, Number(params.originalPrice) || 0);
  const discountAmount = Math.max(0, Number(params.discountAmount) || 0);
  const finalPrice = Math.max(0, Number(params.finalPrice !== undefined ? params.finalPrice : (params.amountPaid !== undefined ? params.amountPaid : originalPrice - discountAmount)) || 0);
  const amountPaid = typeof params.amountPaid === 'number' ? Math.max(0, params.amountPaid) : finalPrice;

  const isTest = params.isTest !== undefined ? Boolean(params.isTest) : isLikelyTestSale(params);
  const saleType = params.saleType || (isTest ? 'test' : amountPaid > 0 ? 'paid' : 'manual');

  return {
    id: cleanId,
    accessId: params.accessId || cleanId,
    courseId: (params.courseId || '').trim(),
    courseTitle: (params.courseTitle || '').trim(),
    courseTitleBn: (params.courseTitleBn || params.courseTitle || '').trim(),
    courseCategory: (params.courseCategory || 'general').trim(),
    studentId: (params.studentId || 'NX-000001').trim(),
    studentUid: (params.studentUid || '').trim(),
    studentName: (params.studentName || 'Student').trim(),
    studentEmail: (params.studentEmail || '').trim(),
    studentPhoto: params.studentPhoto || '',
    ...(params.grantedBy ? { grantedBy: params.grantedBy.trim() } : {}),
    ...(params.grantedByUid ? { grantedByUid: params.grantedByUid.trim() } : {}),
    ...(params.grantedByEmail ? { grantedByEmail: params.grantedByEmail.toLowerCase().trim() } : {}),
    ...(params.grantedByName ? { grantedByName: params.grantedByName.trim() } : {}),
    ...(params.confirmedBy ? { confirmedBy: params.confirmedBy.trim() } : {}),
    ...(params.confirmedByName ? { confirmedByName: params.confirmedByName.trim() } : {}),
    originalPrice,
    discountAmount,
    finalPrice,
    amountPaid,
    couponId: params.couponId || null,
    couponCode: params.couponCode ? params.couponCode.toUpperCase().trim() : null,
    discountPercentage: typeof params.discountPercentage === 'number' ? Math.max(0, Math.min(100, params.discountPercentage)) : 0,
    paymentStatus: (params.paymentStatus || 'paid') as PaymentStatus,
    paymentMethod: params.paymentMethod || (isTest ? 'Test Mode' : 'Bkash/Nagad/Manual'),
    saleType,
    isTest,
    notes: (params.notes || '').trim(),
    date: params.date || nowIso,
    createdAt: params.createdAt || nowIso,
    updatedAt: params.updatedAt || nowIso,
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}


