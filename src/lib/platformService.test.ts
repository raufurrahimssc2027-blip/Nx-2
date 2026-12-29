import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Course, PlatformInstructor, PlatformRecord } from '../types';
import {
  canDeleteInstructor,
  canDeletePlatform,
  dedupeValidInstructorIds,
  getActivePlatforms,
  getCourseAssignedInstructors,
  getCoursesForInstructor,
  getCoursesForPlatform,
  getNameInitials,
  getPlatformInstructors,
  isCoursePublishedForStudents,
  normalizeExternalOrDriveImageUrl,
  resolvePlatformAvatarSrc,
  validateCoursePlatformSelection,
  validateInstructorInput,
  validatePlatformInput,
} from './platformService';

function makePlatform(id: string, name: string, isActive = true): PlatformRecord {
  return {
    id,
    name,
    thumbnailUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing',
    isActive,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeInstructor(
  id: string,
  platformId: string,
  name: string,
  designation: string,
  isActive = true
): PlatformInstructor {
  return {
    id,
    platformId,
    name,
    designation,
    photoUrl: 'https://drive.google.com/file/d/9ZyXwVuTsRqPoNmLkJiHgFeDcBa/view?usp=sharing',
    isActive,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeCourse(id: string, title: string, overrides: Partial<Course> = {}): Course {
  return {
    id,
    title,
    titleBn: title,
    shortDescription: '',
    shortDescriptionBn: '',
    description: '',
    descriptionBn: '',
    thumbnail: '',
    price: 1000,
    currency: '৳',
    category: 'uncategorized',
    categoryLabelBn: 'সাধারণ',
    categoryLabelEn: 'General',
    status: 'available',
    isFeatured: false,
    isPopular: false,
    isRecentlyAdded: false,
    instructor: { id: 'legacy', name: '', title: '', avatarUrl: '', institution: '' },
    subjectsCount: 0,
    classesCount: 0,
    slidesCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    subjects: [],
    ...overrides,
  };
}

describe('Platform & Instructor Management System (platformService)', () => {
  it('1. validates platforms, Drive thumbnail URLs, rejects unsafe schemes and duplicate names', () => {
    const existing = [makePlatform('plat_1', "Redwan's Method")];

    const valid = validatePlatformInput({
      name: '  10 Minute School  ',
      thumbnailUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing',
      existingPlatforms: existing,
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.name, '10 Minute School');
    }

    const dup = validatePlatformInput({
      name: "redwan's method",
      thumbnailUrl: '',
      existingPlatforms: existing,
    });
    assert.equal(dup.ok, false);

    const xss = validatePlatformInput({
      name: 'New Platform',
      thumbnailUrl: 'javascript:alert(1)',
      existingPlatforms: existing,
    });
    assert.equal(xss.ok, false);

    // Converts Drive share URLs cleanly for circular avatar rendering
    const avatarSrc = resolvePlatformAvatarSrc(
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing',
      320
    );
    assert.equal(
      avatarSrc,
      'https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUvWxYz&sz=w320'
    );

    // Raw Drive file ID becomes a safe https thumbnail URL
    assert.equal(
      normalizeExternalOrDriveImageUrl('1AbCdEfGhIjKlMnOpQrStUvWxYz'),
      'https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUvWxYz&sz=w800'
    );
    assert.equal(getNameInitials('Md. Redwan Ahmed'), 'MA');
  });

  it('2. validates instructors bound to an existing platform and filters active instructors per platform', () => {
    const platforms = [makePlatform('plat_a', 'Platform A', true), makePlatform('plat_b', 'Platform B', false)];

    const okInst = validateInstructorInput({
      platformId: 'plat_a',
      name: 'Dr. Hasan',
      designation: 'Senior Physics Instructor',
      photoUrl: '',
      existingPlatforms: platforms,
    });
    assert.equal(okInst.ok, true);

    const missingDesig = validateInstructorInput({
      platformId: 'plat_a',
      name: 'Dr. Hasan',
      designation: '   ',
      existingPlatforms: platforms,
    });
    assert.equal(missingDesig.ok, false);

    const missingPlat = validateInstructorInput({
      platformId: 'plat_missing',
      name: 'Dr. Hasan',
      designation: 'Mentor',
      existingPlatforms: platforms,
    });
    assert.equal(missingPlat.ok, false);

    const instructors = [
      makeInstructor('inst_1', 'plat_a', 'Alice', 'Physics', true),
      makeInstructor('inst_2', 'plat_a', 'Bob', 'Math', false),
      makeInstructor('inst_3', 'plat_b', 'Charlie', 'Chemistry', true),
    ];

    assert.deepEqual(
      getActivePlatforms(platforms).map((p) => p.id),
      ['plat_a']
    );
    assert.deepEqual(
      getPlatformInstructors(instructors, 'plat_a', { activeOnly: true }).map((i) => i.id),
      ['inst_1']
    );
    assert.deepEqual(
      getPlatformInstructors(instructors, 'plat_a', { activeOnly: false }).map((i) => i.id),
      ['inst_1', 'inst_2']
    );
  });

  it('3. enforces dependent platform -> multi-instructor selection, deduplication, and cross-platform rejection', () => {
    const platforms = [makePlatform('plat_a', 'Platform A'), makePlatform('plat_b', 'Platform B')];
    const instructors = [
      makeInstructor('inst_1', 'plat_a', 'Alice', 'Physics'),
      makeInstructor('inst_2', 'plat_a', 'Bob', 'Math'),
      makeInstructor('inst_3', 'plat_b', 'Charlie', 'Chemistry'),
    ];

    // Multi-select within same platform + deduplication
    const clean = dedupeValidInstructorIds(
      ['inst_1', 'inst_2', 'inst_1', 'inst_3'],
      'plat_a',
      instructors
    );
    assert.deepEqual(clean, ['inst_1', 'inst_2']);

    // Rejects cross-platform assignment in validation
    const crossCheck = validateCoursePlatformSelection({
      platformId: 'plat_a',
      instructorIds: ['inst_1', 'inst_3'],
      platforms,
      instructors,
    });
    assert.equal(crossCheck.ok, false);

    // Rejects instructors when no platform is selected
    const orphanInstCheck = validateCoursePlatformSelection({
      platformId: null,
      instructorIds: ['inst_1'],
      platforms,
      instructors,
    });
    assert.equal(orphanInstCheck.ok, false);

    // Allows legacy course with no platform and no instructors
    const legacyCheck = validateCoursePlatformSelection({
      platformId: null,
      instructorIds: [],
      platforms,
      instructors,
    });
    assert.equal(legacyCheck.ok, true);
  });

  it('4. blocks accidental deletion of referenced platforms/instructors while allowing unreferenced ones', () => {
    const instructors = [
      makeInstructor('inst_1', 'plat_a', 'Alice', 'Physics'),
    ];
    const courses = [
      makeCourse('c_1', 'Physics 101', { platformId: 'plat_a', instructorIds: ['inst_1'] }),
      makeCourse('c_legacy', 'Legacy Course'),
    ];

    const blockedPlat = canDeletePlatform('plat_a', instructors, courses);
    assert.equal(blockedPlat.allowed, false);
    assert.equal(blockedPlat.instructorCount, 1);
    assert.equal(blockedPlat.courseCount, 1);

    const freePlat = canDeletePlatform('plat_unused', instructors, courses);
    assert.equal(freePlat.allowed, true);

    const blockedInst = canDeleteInstructor('inst_1', courses);
    assert.equal(blockedInst.allowed, false);
    assert.equal(blockedInst.courseCount, 1);

    const freeInst = canDeleteInstructor('inst_unused', courses);
    assert.equal(freeInst.allowed, true);
  });

  it('5. derives courses dynamically for Platform Details, Instructor Profile, and Course Details while hiding inactive/archived entries', () => {
    const instructors = [
      makeInstructor('inst_1', 'plat_a', 'Alice', 'Physics', true),
      makeInstructor('inst_2', 'plat_a', 'Bob', 'Math', false),
      makeInstructor('inst_3', 'plat_a', 'Dana', 'Chemistry', true),
    ];

    const courses = [
      makeCourse('c_pub_1', 'Course 1', {
        platformId: 'plat_a',
        instructorIds: ['inst_1', 'inst_2'],
        status: 'available',
      }),
      makeCourse('c_pub_2', 'Course 2', {
        platformId: 'plat_a',
        instructorIds: ['inst_1', 'inst_3'],
        status: 'enrolled',
      }),
      makeCourse('c_archived', 'Old Course', {
        platformId: 'plat_a',
        instructorIds: ['inst_1'],
        status: 'archived' as unknown as Course['status'],
      }),
      makeCourse('c_legacy', 'Legacy Course', {
        status: 'available',
      }),
    ];

    assert.equal(isCoursePublishedForStudents(courses[0]), true);
    assert.equal(isCoursePublishedForStudents(courses[2]), false);

    assert.deepEqual(
      getCoursesForPlatform(courses, 'plat_a', { publishedOnly: true }).map((c) => c.id),
      ['c_pub_1', 'c_pub_2']
    );

    assert.deepEqual(
      getCoursesForInstructor(courses, 'inst_1', { publishedOnly: true }).map((c) => c.id),
      ['c_pub_1', 'c_pub_2']
    );

    // Course 1 only returns active selected instructor inst_1 (hides inactive inst_2 and unrelated inst_3)
    assert.deepEqual(
      getCourseAssignedInstructors(courses[0], instructors, { activeOnly: true }).map((i) => i.id),
      ['inst_1']
    );

    // Legacy course returns empty list cleanly without throwing
    assert.deepEqual(
      getCourseAssignedInstructors(courses[3], instructors, { activeOnly: true }),
      []
    );
  });
});
