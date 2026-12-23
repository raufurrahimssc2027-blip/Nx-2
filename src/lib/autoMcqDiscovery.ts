import type {
  Chapter,
  ClassItem,
  Course,
  CourseMcqLink,
  McqChapter,
  McqSubject,
  Subject,
} from '../types';
import {
  isVideoOrUnsupportedSlideUrl,
  normalizeMcqText,
  parseAndValidateLectureSlideSourceUrl,
  type AiMcqDetectedSourceKind,
} from './centralMcqValidation';

export interface DiscoveredLectureSlide {
  slideKey: string; // canonical key e.g. gdrive_<fileId> or url_<hash>
  sourceUrl: string;
  sourceFileId: string;
  sourceKind: AiMcqDetectedSourceKind;
  fileNameHint: string;
  courseId: string;
  courseTitle: string;
  courseSubjectId: string;
  courseSubjectName: string;
  courseChapterId: string;
  courseChapterName: string;
  lectureId: string;
  lectureTitle: string;
  globalSubjectId: string;
  globalSubjectName: string;
  globalChapterId: string;
  globalChapterName: string;
}

export interface DiscoveredChapterInventory {
  globalSubjectId: string;
  globalSubjectName: string;
  globalChapterId: string;
  globalChapterName: string;
  lectureIds: Set<string>;
  slides: DiscoveredLectureSlide[];
}

export interface DiscoveredCoursesScanSummary {
  totalCourses: number;
  totalLectures: number;
  eligibleSlidesFound: number;
  chaptersById: Map<string, DiscoveredChapterInventory>;
  allSlides: DiscoveredLectureSlide[];
  newSubjectsToCreate: McqSubject[];
  newChaptersToCreate: McqChapter[];
  newLinksToCreate: CourseMcqLink[];
}

const SLIDE_OR_DOC_SOURCE_TYPES = new Set([
  'pdf',
  'slide',
  'slides',
  'document',
  'doc',
  'image',
  'note',
  'pdf_embed',
  'google_slides',
  'google_docs',
  'external_doc',
]);

/**
 * Strips common academic chapter numbering prefixes (e.g. "Chapter 1: Vector", "অধ্যায় ১ - ভেক্টর")
 * so identically named chapters across courses or JSON imports resolve to the same canonical stem.
 */
export function stripChapterNumberPrefix(name: string): string {
  const clean = String(name || '').trim();
  const stripped = clean
    .replace(/^(?:chapter|chap|ch|অধ্যায়|অধ্যায়)\s*[-:.#]?\s*[0-9০-৯]+\s*[-:–—.]?\s*/i, '')
    .trim();
  return normalizeMcqText(stripped || clean);
}

export function buildDeterministicGlobalSubjectId(subjectName: string): string {
  const norm = normalizeMcqText(subjectName);
  return `sub_g_${norm.replace(/\s+/g, '_').slice(0, 48)}`;
}

export function buildDeterministicGlobalChapterId(
  globalSubjectId: string,
  chapterName: string
): string {
  const norm = normalizeMcqText(chapterName);
  return `chap_g_${globalSubjectId}_${norm.replace(/\s+/g, '_').slice(0, 48)}`;
}

/**
 * Extracts ALL valid, eligible slide/document URLs from a Lecture object without picking up
 * video streams, YouTube links, Telegram links, or unsupported endpoints.
 */
export function extractEligibleLectureSlideLinks(
  lecture: ClassItem | any
): Array<{
  slideKey: string;
  sourceUrl: string;
  sourceFileId: string;
  sourceKind: AiMcqDetectedSourceKind;
  fileNameHint: string;
}> {
  if (!lecture || typeof lecture !== 'object') return [];

  const rawCandidates: Array<{ url: string; label?: string; allowDirectPdf?: boolean }> = [];

  const pushCandidate = (url: unknown, label?: unknown, allowDirectPdf = true) => {
    if (typeof url !== 'string') return;
    const trimmed = url.trim();
    if (!trimmed || !trimmed.startsWith('https://')) return;
    if (isVideoOrUnsupportedSlideUrl(trimmed)) return;
    rawCandidates.push({
      url: trimmed,
      label: typeof label === 'string' && label.trim() ? label.trim() : undefined,
      allowDirectPdf,
    });
  };

  // 1. Primary lecture.slide object
  if (lecture.slide && typeof lecture.slide === 'object') {
    pushCandidate(
      lecture.slide.url || lecture.slide.slideUrl || lecture.slide.embedUrl,
      lecture.slide.titleBn || lecture.slide.title,
      true
    );
  }

  // 2. lecture.slides[] array
  if (Array.isArray(lecture.slides)) {
    for (const s of lecture.slides) {
      if (s && typeof s === 'object') {
        pushCandidate(
          s.url || s.slideUrl || s.embedUrl,
          s.titleBn || s.title,
          true
        );
      }
    }
  }

  // 3. Direct slide/document properties
  const directFields = [
    lecture.slideUrl,
    lecture.slideLink,
    lecture.pdfUrl,
    lecture.documentUrl,
    lecture.attachmentUrl,
    lecture.notesUrl,
    lecture.noteUrl,
  ];
  for (const field of directFields) {
    pushCandidate(field, lecture.titleBn || lecture.title, true);
  }

  // 4. lecture.pdfFiles[] attachments (Smart Upload & manual PDFs)
  if (Array.isArray(lecture.pdfFiles)) {
    for (const pdf of lecture.pdfFiles) {
      if (pdf && typeof pdf === 'object') {
        pushCandidate(pdf.url, pdf.name || lecture.title, true);
      }
    }
  }

  // 5. lecture.sources[] ONLY when explicitly a slide/doc/pdf/Drive source
  if (Array.isArray(lecture.sources)) {
    for (const src of lecture.sources) {
      if (!src || typeof src.url !== 'string') continue;
      const srcType = String(src.type || '').trim().toLowerCase();
      const urlLower = src.url.trim().toLowerCase();
      const looksLikeSlideOrDrive =
        SLIDE_OR_DOC_SOURCE_TYPES.has(srcType) ||
        urlLower.includes('drive.google.com') ||
        urlLower.includes('docs.google.com') ||
        /\.(pdf|png|jpg|jpeg|webp|gif)($|\?|#)/i.test(urlLower);

      if (looksLikeSlideOrDrive) {
        pushCandidate(src.url, src.nameBn || src.name || lecture.title, true);
      }
    }
  }

  const seenKeys = new Set<string>();
  const results: Array<{
    slideKey: string;
    sourceUrl: string;
    sourceFileId: string;
    sourceKind: AiMcqDetectedSourceKind;
    fileNameHint: string;
  }> = [];

  for (const cand of rawCandidates) {
    const parsed = parseAndValidateLectureSlideSourceUrl(cand.url, {
      allowDirectPdfOrStorageUrl: cand.allowDirectPdf,
    });
    if (!parsed.valid || !parsed.fileId || !parsed.sourceKind) continue;

    const slideKey = parsed.canonicalKey || `${parsed.sourceKind}_${parsed.fileId}`;
    if (seenKeys.has(slideKey)) continue;
    seenKeys.add(slideKey);

    results.push({
      slideKey,
      sourceUrl: parsed.sourceUrl,
      sourceFileId: parsed.fileId,
      sourceKind: parsed.sourceKind,
      fileNameHint:
        cand.label ||
        String(lecture.titleBn || lecture.title || `Lecture_${parsed.fileId.slice(0, 8)}`),
    });
  }

  return results;
}

function resolveDisplayTitle(item: { title?: string; titleBn?: string } | any, fallback: string): string {
  const primary = String(item?.title || '').trim();
  const secondary = String(item?.titleBn || '').trim();
  return primary || secondary || fallback;
}

/**
 * Purely scans an array of courses against existing Global Subjects, Global Chapters, and courseMcqLinks
 * to resolve every eligible slide cleanly to its shared Global Subject & Global Chapter.
 */
export function scanCoursesForEligibleSlides(params: {
  courses: Course[];
  existingSubjects: McqSubject[];
  existingChapters: McqChapter[];
  existingLinks: CourseMcqLink[];
  nowIso?: string;
}): DiscoveredCoursesScanSummary {
  const nowIso = params.nowIso || new Date().toISOString();
  const subjectsById = new Map<string, McqSubject>();
  const subjectsByNorm = new Map<string, McqSubject>();
  for (const s of params.existingSubjects) {
    if (!s?.id) continue;
    subjectsById.set(s.id, s);
    const norm = normalizeMcqText(s.normalizedName || s.name);
    if (norm) subjectsByNorm.set(norm, s);
  }

  const chaptersById = new Map<string, McqChapter>();
  const chaptersBySubAndNorm = new Map<string, McqChapter>();
  const chaptersBySubAndStem = new Map<string, McqChapter>();
  for (const c of params.existingChapters) {
    if (!c?.id || !c?.subjectId) continue;
    chaptersById.set(c.id, c);
    const norm = normalizeMcqText(c.normalizedName || c.name);
    if (norm) chaptersBySubAndNorm.set(`${c.subjectId}::${norm}`, c);
    const stem = stripChapterNumberPrefix(c.name);
    if (stem) chaptersBySubAndStem.set(`${c.subjectId}::${stem}`, c);
  }

  const activeLinkByCourseTriple = new Map<string, CourseMcqLink>();
  for (const l of params.existingLinks) {
    if (!l || l.status === 'inactive') continue;
    if (l.courseId && l.courseSubjectId && l.courseChapterId) {
      activeLinkByCourseTriple.set(
        `${l.courseId}::${l.courseSubjectId}::${l.courseChapterId}`,
        l
      );
    }
  }

  const newSubjectsMap = new Map<string, McqSubject>();
  const newChaptersMap = new Map<string, McqChapter>();
  const newLinksMap = new Map<string, CourseMcqLink>();
  const discoveredByGlobalChapter = new Map<string, DiscoveredChapterInventory>();
  const allSlides: DiscoveredLectureSlide[] = [];
  let totalLectures = 0;

  const ensureSubject = (rawName: string): McqSubject => {
    const cleanName = String(rawName || '').trim() || 'General Subject';
    const norm = normalizeMcqText(cleanName) || 'general subject';
    const existing = subjectsByNorm.get(norm);
    if (existing) return existing;

    const id = buildDeterministicGlobalSubjectId(cleanName);
    const byId = subjectsById.get(id);
    if (byId) return byId;

    const created: McqSubject = {
      id,
      name: cleanName,
      normalizedName: norm,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    subjectsById.set(id, created);
    subjectsByNorm.set(norm, created);
    newSubjectsMap.set(id, created);
    return created;
  };

  const ensureChapter = (subject: McqSubject, rawName: string): McqChapter => {
    const cleanName = String(rawName || '').trim() || 'General Chapter';
    const norm = normalizeMcqText(cleanName) || 'general chapter';
    const exactKey = `${subject.id}::${norm}`;
    const existingExact = chaptersBySubAndNorm.get(exactKey);
    if (existingExact) return existingExact;

    const stem = stripChapterNumberPrefix(cleanName);
    const existingStem = stem ? chaptersBySubAndStem.get(`${subject.id}::${stem}`) : undefined;
    if (existingStem) return existingStem;

    const id = buildDeterministicGlobalChapterId(subject.id, cleanName);
    const byId = chaptersById.get(id);
    if (byId) return byId;

    const created: McqChapter = {
      id,
      subjectId: subject.id,
      name: cleanName,
      normalizedName: norm,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    chaptersById.set(id, created);
    chaptersBySubAndNorm.set(exactKey, created);
    if (stem) chaptersBySubAndStem.set(`${subject.id}::${stem}`, created);
    newChaptersMap.set(id, created);
    return created;
  };

  for (const course of params.courses || []) {
    if (!course?.id) continue;
    const courseTitle = resolveDisplayTitle(course, course.id);
    const subjects: Subject[] = Array.isArray(course.subjects) ? course.subjects : [];

    for (const subject of subjects) {
      if (!subject?.id) continue;
      const subjectName = resolveDisplayTitle(subject, 'General Subject');
      const chapters: Chapter[] = Array.isArray(subject.chapters) ? subject.chapters : [];

      for (const chapter of chapters) {
        if (!chapter?.id) continue;
        const chapterName = resolveDisplayTitle(chapter, 'General Chapter');
        const linkKey = `${course.id}::${subject.id}::${chapter.id}`;
        const existingLink = activeLinkByCourseTriple.get(linkKey);

        let globalSub: McqSubject;
        let globalChap: McqChapter;

        if (
          existingLink &&
          subjectsById.has(existingLink.globalSubjectId) &&
          chaptersById.has(existingLink.globalChapterId)
        ) {
          globalSub = subjectsById.get(existingLink.globalSubjectId)!;
          globalChap = chaptersById.get(existingLink.globalChapterId)!;
        } else {
          globalSub = ensureSubject(subjectName);
          globalChap = ensureChapter(globalSub, chapterName);

          if (!existingLink) {
            const safeCourse = course.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
            const safeSub = subject.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
            const safeChap = chapter.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
            const linkId = `link_${safeCourse}_${safeSub}_${safeChap}`;
            const linkDoc: CourseMcqLink = {
              id: linkId,
              courseId: course.id,
              courseSubjectId: subject.id,
              courseChapterId: chapter.id,
              globalSubjectId: globalSub.id,
              globalChapterId: globalChap.id,
              status: 'active',
              createdAt: nowIso,
              updatedAt: nowIso,
            };
            activeLinkByCourseTriple.set(linkKey, linkDoc);
            newLinksMap.set(linkId, linkDoc);
          }
        }

        let inv = discoveredByGlobalChapter.get(globalChap.id);
        if (!inv) {
          inv = {
            globalSubjectId: globalSub.id,
            globalSubjectName: globalSub.name,
            globalChapterId: globalChap.id,
            globalChapterName: globalChap.name,
            lectureIds: new Set<string>(),
            slides: [],
          };
          discoveredByGlobalChapter.set(globalChap.id, inv);
        }

        const lectures: ClassItem[] = Array.isArray(chapter.lectures)
          ? chapter.lectures
          : Array.isArray(chapter.classes)
          ? chapter.classes
          : [];

        for (const lecture of lectures) {
          if (!lecture?.id) continue;
          totalLectures++;

          const eligibleSlides = extractEligibleLectureSlideLinks(lecture);
          if (eligibleSlides.length === 0) continue;

          inv.lectureIds.add(lecture.id);
          const lectureTitle = resolveDisplayTitle(lecture, lecture.id);

          for (const slide of eligibleSlides) {
            const discovered: DiscoveredLectureSlide = {
              slideKey: slide.slideKey,
              sourceUrl: slide.sourceUrl,
              sourceFileId: slide.sourceFileId,
              sourceKind: slide.sourceKind,
              fileNameHint: slide.fileNameHint,
              courseId: course.id,
              courseTitle,
              courseSubjectId: subject.id,
              courseSubjectName: subjectName,
              courseChapterId: chapter.id,
              courseChapterName: chapterName,
              lectureId: lecture.id,
              lectureTitle,
              globalSubjectId: globalSub.id,
              globalSubjectName: globalSub.name,
              globalChapterId: globalChap.id,
              globalChapterName: globalChap.name,
            };
            inv.slides.push(discovered);
            allSlides.push(discovered);
          }
        }
      }
    }
  }

  return {
    totalCourses: (params.courses || []).length,
    totalLectures,
    eligibleSlidesFound: allSlides.length,
    chaptersById: discoveredByGlobalChapter,
    allSlides,
    newSubjectsToCreate: Array.from(newSubjectsMap.values()),
    newChaptersToCreate: Array.from(newChaptersMap.values()),
    newLinksToCreate: Array.from(newLinksMap.values()),
  };
}
