import type { Course, PlatformInstructor, PlatformRecord } from '../types';
import { extractGoogleDriveFileId, formatGoogleDriveImageUrl } from './mediaUtils';

export const SAFE_PLATFORM_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
export const MAX_PLATFORM_NAME_LENGTH = 120;
export const MAX_INSTRUCTOR_NAME_LENGTH = 120;
export const MAX_INSTRUCTOR_DESIGNATION_LENGTH = 120;
export const MAX_PLATFORM_MEDIA_URL_LENGTH = 2048;

export interface ValidationFailure {
  ok: false;
  errorEn: string;
  errorBn: string;
}

export interface PlatformValidationSuccess {
  ok: true;
  name: string;
  thumbnailUrl: string;
}

export type PlatformValidationResult = PlatformValidationSuccess | ValidationFailure;

export interface InstructorValidationSuccess {
  ok: true;
  platformId: string;
  name: string;
  designation: string;
  photoUrl: string;
}

export type InstructorValidationResult = InstructorValidationSuccess | ValidationFailure;

export interface DeleteGuardResult {
  allowed: boolean;
  instructorCount: number;
  courseCount: number;
  reasonEn: string;
  reasonBn: string;
}

function makeSafeId(prefix: string, rawSeed: string): string {
  const slug = rawSeed
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  const rand = Math.random().toString(36).slice(2, 7);
  const stamp = Date.now().toString(36);
  const base = slug ? `${prefix}_${slug}_${stamp}_${rand}` : `${prefix}_${stamp}_${rand}`;
  return base.slice(0, 120);
}

export function generatePlatformId(name: string): string {
  return makeSafeId('plat', name || 'platform');
}

export function generateInstructorId(name: string): string {
  return makeSafeId('inst', name || 'instructor');
}

export function isValidPlatformEntityId(id?: string | null): boolean {
  return typeof id === 'string' && SAFE_PLATFORM_ID_REGEX.test(id.trim());
}

/**
 * Validates and normalizes an external image URL or Google Drive share link / file ID.
 * Returns normalized string (empty string allowed for fallback avatar) or null if unsafe.
 */
export function normalizeExternalOrDriveImageUrl(rawUrl?: string | null): string | null {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return '';
  if (trimmed.length > MAX_PLATFORM_MEDIA_URL_LENGTH) return null;

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return null;
  }

  // Raw Drive IDs or share links become valid https:// thumbnail URLs if no protocol present
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  const driveId = extractGoogleDriveFileId(trimmed, 'google_drive');
  if (driveId) {
    return `https://drive.google.com/thumbnail?id=${driveId}&sz=w800`;
  }

  return null;
}

export function resolvePlatformAvatarSrc(rawUrl?: string | null, size: number = 400): string {
  const safe = normalizeExternalOrDriveImageUrl(rawUrl);
  if (!safe) return '';
  return formatGoogleDriveImageUrl(safe, size);
}

export function getNameInitials(name?: string | null): string {
  const cleaned = typeof name === 'string' ? name.trim() : '';
  if (!cleaned) return '?';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
  }
  const first = Array.from(parts[0])[0] || '';
  const last = Array.from(parts[parts.length - 1])[0] || '';
  return `${first}${last}`.toUpperCase() || '?';
}

export function normalizePlatformRecord(raw: Partial<PlatformRecord> & { id?: string }): PlatformRecord {
  const now = new Date().toISOString();
  return {
    id: String(raw.id || '').trim(),
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    thumbnailUrl: typeof raw.thumbnailUrl === 'string' ? raw.thumbnailUrl.trim() : '',
    isActive: typeof raw.isActive === 'boolean' ? raw.isActive : true,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt.trim() ? raw.createdAt.trim() : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt.trim() : now,
    ...(typeof raw.createdBy === 'string' && raw.createdBy.trim() ? { createdBy: raw.createdBy.trim() } : {}),
    ...(typeof raw.updatedBy === 'string' && raw.updatedBy.trim() ? { updatedBy: raw.updatedBy.trim() } : {}),
  };
}

export function normalizePlatformInstructor(
  raw: Partial<PlatformInstructor> & { id?: string }
): PlatformInstructor {
  const now = new Date().toISOString();
  return {
    id: String(raw.id || '').trim(),
    platformId: typeof raw.platformId === 'string' ? raw.platformId.trim() : '',
    name: typeof raw.name === 'string' ? raw.name.trim() : '',
    designation: typeof raw.designation === 'string' ? raw.designation.trim() : '',
    photoUrl: typeof raw.photoUrl === 'string' ? raw.photoUrl.trim() : '',
    isActive: typeof raw.isActive === 'boolean' ? raw.isActive : true,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt.trim() ? raw.createdAt.trim() : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt.trim() : now,
    ...(typeof raw.createdBy === 'string' && raw.createdBy.trim() ? { createdBy: raw.createdBy.trim() } : {}),
    ...(typeof raw.updatedBy === 'string' && raw.updatedBy.trim() ? { updatedBy: raw.updatedBy.trim() } : {}),
  };
}

export function validatePlatformInput(params: {
  name: string;
  thumbnailUrl?: string | null;
  existingPlatforms?: PlatformRecord[];
  editingPlatformId?: string | null;
}): PlatformValidationResult {
  const name = typeof params.name === 'string' ? params.name.trim() : '';
  if (!name) {
    return {
      ok: false,
      errorEn: 'Platform name is required.',
      errorBn: 'প্ল্যাটফর্মের নাম অবশ্যই দিতে হবে।',
    };
  }
  if (name.length > MAX_PLATFORM_NAME_LENGTH) {
    return {
      ok: false,
      errorEn: `Platform name cannot exceed ${MAX_PLATFORM_NAME_LENGTH} characters.`,
      errorBn: `প্ল্যাটফর্মের নাম সর্বোচ্চ ${MAX_PLATFORM_NAME_LENGTH} অক্ষরের মধ্যে হতে হবে।`,
    };
  }

  const normalizedName = name.toLowerCase();
  if (Array.isArray(params.existingPlatforms)) {
    const duplicate = params.existingPlatforms.find(
      (p) =>
        p.id !== params.editingPlatformId &&
        p.name.trim().toLowerCase() === normalizedName
    );
    if (duplicate) {
      return {
        ok: false,
        errorEn: 'A platform with this name already exists.',
        errorBn: 'এই নামে একটি প্ল্যাটফর্ম ইতোমধ্যেই রয়েছে।',
      };
    }
  }

  const safeThumbnail = normalizeExternalOrDriveImageUrl(params.thumbnailUrl);
  if (safeThumbnail === null) {
    return {
      ok: false,
      errorEn: 'Please provide a valid HTTPS or Google Drive image link for the platform thumbnail.',
      errorBn: 'থাম্বনেইলের জন্য একটি বৈধ Google Drive অথবা HTTPS ছবির লিংক দিন।',
    };
  }

  return {
    ok: true,
    name,
    thumbnailUrl: safeThumbnail,
  };
}

export function validateInstructorInput(params: {
  platformId: string;
  name: string;
  designation: string;
  photoUrl?: string | null;
  existingPlatforms?: PlatformRecord[];
}): InstructorValidationResult {
  const platformId = typeof params.platformId === 'string' ? params.platformId.trim() : '';
  if (!isValidPlatformEntityId(platformId)) {
    return {
      ok: false,
      errorEn: 'Please select a valid platform for this instructor.',
      errorBn: 'ইন্সট্রাক্টরের জন্য একটি বৈধ প্ল্যাটফর্ম নির্বাচন করুন।',
    };
  }
  if (Array.isArray(params.existingPlatforms)) {
    const exists = params.existingPlatforms.some((p) => p.id === platformId);
    if (!exists) {
      return {
        ok: false,
        errorEn: 'Selected platform could not be found.',
        errorBn: 'নির্বাচিত প্ল্যাটফর্মটি খুঁজে পাওয়া যায়নি।',
      };
    }
  }

  const name = typeof params.name === 'string' ? params.name.trim() : '';
  if (!name) {
    return {
      ok: false,
      errorEn: 'Instructor full name is required.',
      errorBn: 'ইন্সট্রাক্টরের পূর্ণ নাম অবশ্যই দিতে হবে।',
    };
  }
  if (name.length > MAX_INSTRUCTOR_NAME_LENGTH) {
    return {
      ok: false,
      errorEn: `Instructor name cannot exceed ${MAX_INSTRUCTOR_NAME_LENGTH} characters.`,
      errorBn: `ইন্সট্রাক্টরের নাম সর্বোচ্চ ${MAX_INSTRUCTOR_NAME_LENGTH} অক্ষরের মধ্যে হতে হবে।`,
    };
  }

  const designation = typeof params.designation === 'string' ? params.designation.trim() : '';
  if (!designation) {
    return {
      ok: false,
      errorEn: 'Instructor designation is required.',
      errorBn: 'ইন্সট্রাক্টরের পদবি অবশ্যই দিতে হবে।',
    };
  }
  if (designation.length > MAX_INSTRUCTOR_DESIGNATION_LENGTH) {
    return {
      ok: false,
      errorEn: `Designation cannot exceed ${MAX_INSTRUCTOR_DESIGNATION_LENGTH} characters.`,
      errorBn: `পদবি সর্বোচ্চ ${MAX_INSTRUCTOR_DESIGNATION_LENGTH} অক্ষরের মধ্যে হতে হবে।`,
    };
  }

  const safePhoto = normalizeExternalOrDriveImageUrl(params.photoUrl);
  if (safePhoto === null) {
    return {
      ok: false,
      errorEn: 'Please provide a valid HTTPS or Google Drive image link for the profile picture.',
      errorBn: 'প্রোফাইল ছবির জন্য একটি বৈধ Google Drive অথবা HTTPS লিংক দিন।',
    };
  }

  return {
    ok: true,
    platformId,
    name,
    designation,
    photoUrl: safePhoto,
  };
}

/**
 * Deduplicates instructor IDs and enforces strict membership inside the selected platformId.
 */
export function dedupeValidInstructorIds(
  instructorIds: unknown,
  platformId?: string | null,
  instructors?: PlatformInstructor[],
  options?: { activeOnly?: boolean }
): string[] {
  const cleanPlatformId = typeof platformId === 'string' ? platformId.trim() : '';
  if (!cleanPlatformId || !Array.isArray(instructorIds)) return [];

  const instructorMap = new Map<string, PlatformInstructor>();
  if (Array.isArray(instructors)) {
    for (const inst of instructors) {
      if (inst && inst.id) instructorMap.set(inst.id, inst);
    }
  }

  const seen = new Set<string>();
  const result: string[] = [];

  for (const rawId of instructorIds) {
    if (typeof rawId !== 'string') continue;
    const id = rawId.trim();
    if (!id || seen.has(id)) continue;

    if (instructors && instructors.length > 0) {
      const match = instructorMap.get(id);
      if (!match) continue;
      if (match.platformId !== cleanPlatformId) continue;
      if (options?.activeOnly && !match.isActive) continue;
    } else if (instructors && instructors.length === 0) {
      continue;
    }

    seen.add(id);
    result.push(id);
  }

  return result;
}

export function validateCoursePlatformSelection(params: {
  platformId?: string | null;
  instructorIds?: unknown;
  platforms: PlatformRecord[];
  instructors: PlatformInstructor[];
}):
  | { ok: true; platformId: string | null; instructorIds: string[] }
  | ValidationFailure {
  const rawPlatformId = typeof params.platformId === 'string' ? params.platformId.trim() : '';
  const rawInstructorIds = Array.isArray(params.instructorIds)
    ? params.instructorIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map((id) => id.trim())
    : [];

  if (!rawPlatformId) {
    if (rawInstructorIds.length > 0) {
      return {
        ok: false,
        errorEn: 'Select a platform before assigning platform instructors.',
        errorBn: 'ইন্সট্রাক্টর নির্বাচন করার আগে অনুগ্রহ করে একটি প্ল্যাটফর্ম নির্বাচন করুন।',
      };
    }
    return { ok: true, platformId: null, instructorIds: [] };
  }

  const platformExists = params.platforms.some((p) => p.id === rawPlatformId);
  if (!platformExists) {
    return {
      ok: false,
      errorEn: 'Selected platform does not exist.',
      errorBn: 'নির্বাচিত প্ল্যাটফর্মটি খুঁজে পাওয়া যায়নি।',
    };
  }

  const instMap = new Map(params.instructors.map((i) => [i.id, i]));
  const deduped: string[] = [];
  const seen = new Set<string>();

  for (const id of rawInstructorIds) {
    if (seen.has(id)) continue;
    const found = instMap.get(id);
    if (!found) {
      return {
        ok: false,
        errorEn: 'One or more selected instructors no longer exist.',
        errorBn: 'নির্বাচিত এক বা একাধিক ইন্সট্রাক্টর খুঁজে পাওয়া যায়নি।',
      };
    }
    if (found.platformId !== rawPlatformId) {
      return {
        ok: false,
        errorEn: `Instructor "${found.name}" does not belong to the selected platform.`,
        errorBn: `ইন্সট্রাক্টর "${found.name}" নির্বাচিত প্ল্যাটফর্মের অন্তর্ভুক্ত নন।`,
      };
    }
    seen.add(id);
    deduped.push(id);
  }

  return {
    ok: true,
    platformId: rawPlatformId,
    instructorIds: deduped,
  };
}

export function getActivePlatforms(platforms: PlatformRecord[]): PlatformRecord[] {
  return [...platforms]
    .filter((p) => Boolean(p && p.id && p.isActive))
    .sort((a, b) => {
      const timeA = Date.parse(a.createdAt || '') || 0;
      const timeB = Date.parse(b.createdAt || '') || 0;
      if (timeA !== timeB) return timeA - timeB;
      return a.name.localeCompare(b.name);
    });
}

export function getPlatformInstructors(
  instructors: PlatformInstructor[],
  platformId?: string | null,
  options?: { activeOnly?: boolean }
): PlatformInstructor[] {
  const cleanId = typeof platformId === 'string' ? platformId.trim() : '';
  if (!cleanId) return [];

  return [...instructors]
    .filter((inst) => {
      if (!inst || inst.platformId !== cleanId) return false;
      if (options?.activeOnly && !inst.isActive) return false;
      return true;
    })
    .sort((a, b) => {
      const timeA = Date.parse(a.createdAt || '') || 0;
      const timeB = Date.parse(b.createdAt || '') || 0;
      if (timeA !== timeB) return timeA - timeB;
      return a.name.localeCompare(b.name);
    });
}

/**
 * Determines whether a course is student-visible (published / non-archived / non-draft).
 */
export function isCoursePublishedForStudents(course?: Course | null): boolean {
  if (!course || !course.id) return false;
  const runtimeStatus = String(course.status || 'available').toLowerCase();
  if (runtimeStatus === 'archived' || runtimeStatus === 'draft') return false;
  if ((course as unknown as Record<string, unknown>).isPublished === false) return false;
  if ((course as unknown as Record<string, unknown>).isDraft === true) return false;
  return true;
}

export function getCoursesForPlatform(
  courses: Course[],
  platformId?: string | null,
  options?: { publishedOnly?: boolean }
): Course[] {
  const cleanId = typeof platformId === 'string' ? platformId.trim() : '';
  if (!cleanId) return [];
  return courses.filter((course) => {
    if (!course || course.platformId !== cleanId) return false;
    if (options?.publishedOnly && !isCoursePublishedForStudents(course)) return false;
    return true;
  });
}

/**
 * Dynamically derives all courses taught by a given instructor via course.instructorIds.
 */
export function getCoursesForInstructor(
  courses: Course[],
  instructorId?: string | null,
  options?: { publishedOnly?: boolean }
): Course[] {
  const cleanId = typeof instructorId === 'string' ? instructorId.trim() : '';
  if (!cleanId) return [];
  return courses.filter((course) => {
    if (!course || !Array.isArray(course.instructorIds)) return false;
    if (!course.instructorIds.includes(cleanId)) return false;
    if (options?.publishedOnly && !isCoursePublishedForStudents(course)) return false;
    return true;
  });
}

/**
 * Resolves ONLY the instructors explicitly assigned in course.instructorIds.
 * Never pulls unrelated instructors from the course's platform.
 */
export function getCourseAssignedInstructors(
  course: Course | null | undefined,
  instructors: PlatformInstructor[],
  options?: { activeOnly?: boolean }
): PlatformInstructor[] {
  if (!course || !Array.isArray(course.instructorIds) || course.instructorIds.length === 0) {
    return [];
  }
  const instMap = new Map(instructors.map((i) => [i.id, i]));
  const cleanPlatformId = typeof course.platformId === 'string' ? course.platformId.trim() : '';
  const seen = new Set<string>();
  const resolved: PlatformInstructor[] = [];

  for (const rawId of course.instructorIds) {
    if (typeof rawId !== 'string') continue;
    const id = rawId.trim();
    if (!id || seen.has(id)) continue;
    const found = instMap.get(id);
    if (!found) continue;
    if (cleanPlatformId && found.platformId !== cleanPlatformId) continue;
    if (options?.activeOnly && !found.isActive) continue;
    seen.add(id);
    resolved.push(found);
  }

  return resolved;
}

export function canDeletePlatform(
  platformId: string,
  instructors: PlatformInstructor[],
  courses: Course[]
): DeleteGuardResult {
  const instructorCount = instructors.filter((i) => i.platformId === platformId).length;
  const courseCount = courses.filter((c) => c.platformId === platformId).length;

  if (instructorCount === 0 && courseCount === 0) {
    return {
      allowed: true,
      instructorCount: 0,
      courseCount: 0,
      reasonEn: '',
      reasonBn: '',
    };
  }

  return {
    allowed: false,
    instructorCount,
    courseCount,
    reasonEn: `Cannot delete this platform because it is referenced by ${instructorCount} instructor(s) and ${courseCount} course(s). Deactivate it instead.`,
    reasonBn: `এই প্ল্যাটফর্মের সাথে ${instructorCount} জন ইন্সট্রাক্টর এবং ${courseCount}টি কোর্স যুক্ত থাকায় এটি মুছে ফেলা যাবে না। চাইলে এটি নিষ্ক্রিয় (Deactivate) করতে পারেন।`,
  };
}

export function canDeleteInstructor(
  instructorId: string,
  courses: Course[]
): DeleteGuardResult {
  const courseCount = getCoursesForInstructor(courses, instructorId, { publishedOnly: false }).length;
  if (courseCount === 0) {
    return {
      allowed: true,
      instructorCount: 0,
      courseCount: 0,
      reasonEn: '',
      reasonBn: '',
    };
  }
  return {
    allowed: false,
    instructorCount: 0,
    courseCount,
    reasonEn: `Cannot delete this instructor because they are assigned to ${courseCount} course(s). Deactivate them instead.`,
    reasonBn: `এই ইন্সট্রাক্টর ${courseCount}টি কোর্সের সাথে যুক্ত থাকায় মুছে ফেলা যাবে না। চাইলে তাঁকে নিষ্ক্রিয় (Deactivate) করতে পারেন।`,
  };
}
