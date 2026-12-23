import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Course, CourseCategory, CourseDivision } from '../types';
import {
  SAFE_ID_REGEX,
  buildCategoryRenameSyncPatches,
  buildCourseCategoriesPayload,
  buildCourseCategoryPayload,
  buildDeleteCategoryCoursePatches,
  buildDeleteDivisionCoursePatches,
  buildMissingHomepageCategories,
  buildRemoveLegacyClass910Plan,
  findCourseCategory,
  findCourseDivision,
  generateStableCategoryId,
  generateStableDivisionId,
  getActiveCategories,
  getActiveDivisions,
  getCategoryWatermark,
  getCourseCategoryAssignmentsForForm,
  getCoursesForCategory,
  getCoursesForDivision,
  getDeleteCategoryImpact,
  getDeleteDivisionImpact,
  getUnassignedDivisionCourses,
  getUncategorizedCourses,
  isCourseInCategory,
  isCourseInDivision,
  isLegacyClass910Label,
  isSafeCategoryThumbnailUrl,
  normalizeCategory,
  resolveCourseCategoryDisplay,
  slugifyCategory,
  validateCategoryInput,
  validateDivisionInput,
} from './categoryService';

function makeCourse(id: string, title: string, overrides: Partial<Course> = {}): Course {
  return {
    id,
    title,
    titleBn: title,
    category: 'uncategorized',
    subjects: [],
    price: 0,
    currency: '৳',
    status: 'published',
    ...overrides,
  } as Course;
}

describe('NEXORA Dynamic Category & Division Management (categoryService)', () => {
  it('1. creates a category with divisions disabled and zero auto-created default divisions', () => {
    const validation = validateCategoryInput({
      name: 'SSC 2027',
      existingCategories: [],
    });
    assert.equal(validation.ok, true);
    if (!validation.ok) return;
    assert.equal(validation.slug, 'ssc_2027');

    const id = generateStableCategoryId('SSC 2027');
    assert.match(id, SAFE_ID_REGEX);

    const ssc = normalizeCategory({ id, name: 'SSC 2027', slug: validation.slug, sortOrder: 1 });
    assert.equal(ssc.hasDivisions, false);
    assert.deepEqual(ssc.divisions, []);
    assert.deepEqual(getActiveDivisions(ssc), []);
    assert.equal(ssc.isActive, true);
  });

  it('2. returns only active categories sorted by sortOrder for the Home Page (no hardcoded defaults)', () => {
    assert.deepEqual(getActiveCategories([]), []);

    const hidden = normalizeCategory({ id: 'cat_hidden', name: 'Draft Batch', isActive: false, sortOrder: 0 });
    const hsc = normalizeCategory({ id: 'cat_hsc', name: 'HSC 2027', isActive: true, sortOrder: 3 });
    const ssc = normalizeCategory({ id: 'cat_ssc', name: 'SSC 2027', isActive: true, sortOrder: 1 });
    const cls6 = normalizeCategory({ id: 'cat_c6', name: 'Class 6', isActive: true, sortOrder: 2 });

    const active = getActiveCategories([hidden, hsc, ssc, cls6]);
    assert.deepEqual(
      active.map((c) => c.id),
      ['cat_ssc', 'cat_c6', 'cat_hsc']
    );
  });

  it('3. enables divisions on a category without auto-creating default divisions', () => {
    const sscEnabled = normalizeCategory({
      id: 'cat_ssc_2027',
      name: 'SSC 2027',
      hasDivisions: true,
    });
    assert.equal(sscEnabled.hasDivisions, true);
    assert.deepEqual(sscEnabled.divisions, []);
    assert.deepEqual(getActiveDivisions(sscEnabled), []);
  });

  it('4. adds unique divisions, enforces duplicate checks, and sorts by sortOrder', () => {
    const divisions: CourseDivision[] = [];
    for (const [idx, label] of ['Humanities', 'Science', 'Business Studies'].entries()) {
      const check = validateDivisionInput({ name: label, existingDivisions: divisions });
      assert.equal(check.ok, true);
      if (!check.ok) continue;
      const divId = generateStableDivisionId(
        label,
        divisions.map((d) => d.id)
      );
      assert.match(divId, SAFE_ID_REGEX);
      divisions.push({
        id: divId,
        name: label,
        slug: check.slug,
        sortOrder: idx === 0 ? 3 : idx,
        isActive: true,
      });
    }

    const dupName = validateDivisionInput({ name: 'science', existingDivisions: divisions });
    assert.equal(dupName.ok, false);

    const dupSlug = validateDivisionInput({ name: 'Sci', slug: 'science', existingDivisions: divisions });
    assert.equal(dupSlug.ok, false);

    const ssc = normalizeCategory({
      id: 'cat_ssc_2027',
      name: 'SSC 2027',
      hasDivisions: true,
      divisions,
    });

    assert.deepEqual(
      getActiveDivisions(ssc).map((d) => d.name),
      ['Science', 'Business Studies', 'Humanities']
    );
  });

  it('5. saves canonical categoryId, categoryName, divisionId, divisionName on course payload', () => {
    const science: CourseDivision = { id: 'div_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true };
    const ssc = normalizeCategory({
      id: 'cat_ssc_2027',
      name: 'SSC 2027',
      nameEn: 'SSC 2027',
      nameBn: 'এসএসসি ২০২৭',
      hasDivisions: true,
      divisions: [science],
    });

    const payload = buildCourseCategoryPayload(ssc, science);
    assert.equal(payload.categoryId, 'cat_ssc_2027');
    assert.equal(payload.categoryName, 'SSC 2027');
    assert.equal(payload.divisionId, 'div_sci');
    assert.equal(payload.divisionName, 'Science');
    assert.equal(payload.category, 'ssc_2027');
  });

  it('6. enforces strict category and division isolation without cross-leaking', () => {
    const science: CourseDivision = { id: 'div_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true };
    const business: CourseDivision = { id: 'div_bus', name: 'Business Studies', slug: 'business_studies', sortOrder: 2, isActive: true };
    const humanities: CourseDivision = { id: 'div_hum', name: 'Humanities', slug: 'humanities', sortOrder: 3, isActive: true };
    const ssc = normalizeCategory({
      id: 'cat_ssc_2027',
      name: 'SSC 2027',
      hasDivisions: true,
      divisions: [science, business, humanities],
    });
    const hsc = normalizeCategory({
      id: 'cat_hsc_2027',
      name: 'HSC 2027',
      hasDivisions: true,
      divisions: [{ id: 'div_hsc_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true }],
    });
    const class6 = normalizeCategory({ id: 'cat_class_6', name: 'Class 6', hasDivisions: false });

    const physics = makeCourse('crs_phy', 'Class 6 Business Physics Bridge', {
      ...buildCourseCategoryPayload(ssc, science),
      assignedSections: ['class_6', 'hsc_2027'], // stale legacy tag must be ignored once categoryId is set
    });

    assert.equal(isCourseInCategory(physics, ssc), true);
    assert.equal(isCourseInCategory(physics, class6), false);
    assert.equal(isCourseInCategory(physics, hsc), false);

    assert.equal(isCourseInDivision(physics, ssc, science), true);
    assert.equal(isCourseInDivision(physics, ssc, business), false);
    assert.equal(isCourseInDivision(physics, ssc, humanities), false);
    assert.deepEqual(getCoursesForDivision([physics], ssc, 'div_sci').map((c) => c.id), ['crs_phy']);
    assert.deepEqual(getCoursesForDivision([physics], ssc, 'div_bus'), []);
    assert.deepEqual(getCoursesForDivision([physics], ssc, 'div_hum'), []);

    // Foreign division passed against a category with divisions enabled is rejected (null)
    const wrongPayload = buildCourseCategoryPayload(hsc, science);
    assert.equal(wrongPayload.divisionId, null);
    assert.equal(wrongPayload.divisionName, null);
  });

  it('7. strips division fields for categories without divisions and displays courses directly', () => {
    const science: CourseDivision = { id: 'div_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true };
    const class6 = normalizeCategory({ id: 'cat_class_6', name: 'Class 6', hasDivisions: false });

    const payload = buildCourseCategoryPayload(class6, science);
    assert.equal(payload.categoryId, 'cat_class_6');
    assert.equal(payload.divisionId, null);
    assert.equal(payload.divisionName, null);

    const math = makeCourse('crs_math6', 'Class 6 Math', payload);
    assert.deepEqual(getCoursesForCategory([math], class6).map((c) => c.id), ['crs_math6']);
    assert.equal(getActiveDivisions(class6).length, 0);
  });

  it('8. generates safe deterministic slugs and Firestore IDs for Bengali-only names', () => {
    const slugA = slugifyCategory('নবম শ্রেণি');
    const slugB = slugifyCategory('নবম শ্রেণি');
    assert.equal(slugA, slugB);
    assert.match(slugA, SAFE_ID_REGEX);

    const catId = generateStableCategoryId('নবম শ্রেণি');
    assert.match(catId, SAFE_ID_REGEX);

    const divId = generateStableDivisionId('বিজ্ঞান');
    assert.match(divId, SAFE_ID_REGEX);
  });

  it('9. updates live display names and emits sync patches without altering stable IDs on rename', () => {
    const science: CourseDivision = { id: 'div_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true };
    const sscOriginal = normalizeCategory({
      id: 'cat_ssc_2027',
      name: 'SSC 2027',
      hasDivisions: true,
      divisions: [science],
    });
    const physics = makeCourse('crs_phy', 'Physics 1st', buildCourseCategoryPayload(sscOriginal, science));

    const sscRenamed = normalizeCategory({
      ...sscOriginal,
      name: 'SSC 2027 Academic',
      nameEn: 'SSC 2027 Academic',
      nameBn: 'এসএসসি ২০২৭ একাডেমিক',
      slug: 'ssc_2027_academic',
      divisions: [{ ...science, name: 'Pure Science', nameEn: 'Pure Science', nameBn: 'বিজ্ঞান' }],
    });

    const displayEn = resolveCourseCategoryDisplay(physics, [sscRenamed], 'en');
    assert.equal(displayEn.categoryName, 'SSC 2027 Academic');
    assert.equal(displayEn.divisionName, 'Pure Science');
    assert.equal(displayEn.combined, 'SSC 2027 Academic · Pure Science');
    assert.equal(displayEn.isUncategorized, false);

    const patches = buildCategoryRenameSyncPatches([physics], sscRenamed);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].courseId, 'crs_phy');
    assert.equal(patches[0].patch.categoryName, 'SSC 2027 Academic');
    assert.equal(patches[0].patch.divisionName, 'Pure Science');
    assert.equal(patches[0].patch.categoryId, undefined);
    assert.equal(patches[0].patch.divisionId, undefined);
  });

  it('10. derives compact Home Page card watermarks from dynamic category names', () => {
    assert.equal(getCategoryWatermark({ id: '1', slug: 'ssc_2027', name: 'SSC 2027', nameEn: 'SSC 2027', nameBn: 'SSC 2027', displayOrder: 1 }), '27');
    assert.equal(getCategoryWatermark({ id: '2', slug: 'class_6', name: 'Class 6', nameEn: 'Class 6', nameBn: 'Class 6', displayOrder: 2 }), '6');
    assert.equal(getCategoryWatermark({ id: '3', slug: 'admission', name: 'Admission', nameEn: 'Admission', nameBn: 'Admission', displayOrder: 3 }), 'AD');
    assert.equal(getCategoryWatermark({ id: '4', slug: 'model_test', name: 'Model Test', nameEn: 'Model Test', nameBn: 'Model Test', displayOrder: 4 }), 'MT');
  });

  it('11. blocks unsafe category/division deletion and computes safe reassign or clear patches', () => {
    const science: CourseDivision = { id: 'div_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true };
    const business: CourseDivision = { id: 'div_bus', name: 'Business Studies', slug: 'business_studies', sortOrder: 2, isActive: true };
    const ssc = normalizeCategory({
      id: 'cat_ssc',
      name: 'SSC 2027',
      hasDivisions: true,
      divisions: [science, business],
    });
    const hsc = normalizeCategory({ id: 'cat_hsc', name: 'HSC 2027', hasDivisions: false });
    const physics = makeCourse('crs_phy', 'Physics', {
      ...buildCourseCategoryPayload(ssc, science),
      assignedSections: ['ssc_2027', 'extra_legacy'],
    });
    const allCats: CourseCategory[] = [ssc, hsc];

    // Impact checks
    assert.equal(getDeleteCategoryImpact([physics], ssc).requiresResolution, true);
    assert.equal(getDeleteDivisionImpact([physics], ssc, 'div_sci').requiresResolution, true);

    // Missing or invalid resolution rejected
    assert.equal(
      buildDeleteCategoryCoursePatches({ courses: [physics], categoryToDelete: ssc, allCategories: allCats }).ok,
      false
    );
    assert.equal(
      buildDeleteCategoryCoursePatches({
        courses: [physics],
        categoryToDelete: ssc,
        allCategories: allCats,
        resolution: { mode: 'reassign', targetCategoryId: 'cat_ssc' },
      }).ok,
      false
    );
    assert.equal(
      buildDeleteDivisionCoursePatches({ courses: [physics], category: ssc, divisionIdToDelete: 'div_sci' }).ok,
      false
    );
    assert.equal(
      buildDeleteDivisionCoursePatches({
        courses: [physics],
        category: ssc,
        divisionIdToDelete: 'div_sci',
        resolution: { mode: 'reassign', targetDivisionId: 'div_sci' },
      }).ok,
      false
    );

    // Category reassignment moves course & strips deleted legacy section without deleting course
    const catReassign = buildDeleteCategoryCoursePatches({
      courses: [physics],
      categoryToDelete: ssc,
      allCategories: allCats,
      resolution: { mode: 'reassign', targetCategoryId: 'cat_hsc' },
    });
    assert.equal(catReassign.ok, true);
    if (catReassign.ok) {
      assert.equal(catReassign.patches.length, 1);
      assert.equal(catReassign.patches[0].patch.categoryId, 'cat_hsc');
      assert.equal(catReassign.patches[0].patch.divisionId, null);
      assert.deepEqual(catReassign.patches[0].patch.assignedSections, ['extra_legacy']);
    }

    // Category clear resets to uncategorized
    const catClear = buildDeleteCategoryCoursePatches({
      courses: [physics],
      categoryToDelete: ssc,
      allCategories: allCats,
      resolution: { mode: 'clear' },
    });
    assert.equal(catClear.ok, true);
    if (catClear.ok) {
      assert.equal(catClear.patches[0].patch.categoryId, null);
      assert.equal(catClear.patches[0].patch.category, 'uncategorized');
    }

    // Division reassignment keeps parent category intact
    const divReassign = buildDeleteDivisionCoursePatches({
      courses: [physics],
      category: ssc,
      divisionIdToDelete: 'div_sci',
      resolution: { mode: 'reassign', targetDivisionId: 'div_bus' },
    });
    assert.equal(divReassign.ok, true);
    if (divReassign.ok) {
      assert.equal(divReassign.patches[0].patch.categoryId, 'cat_ssc');
      assert.equal(divReassign.patches[0].patch.divisionId, 'div_bus');
    }

    // Division clear leaves course inside parent category without a division
    const divClear = buildDeleteDivisionCoursePatches({
      courses: [physics],
      category: ssc,
      divisionIdToDelete: 'div_sci',
      resolution: { mode: 'clear' },
    });
    assert.equal(divClear.ok, true);
    if (divClear.ok) {
      assert.equal(divClear.patches[0].patch.categoryId, 'cat_ssc');
      assert.equal(divClear.patches[0].patch.divisionId, null);
    }

    // Unused category deletes cleanly with 0 patches
    const unused = normalizeCategory({ id: 'cat_empty', name: 'Unused' });
    const unusedDelete = buildDeleteCategoryCoursePatches({
      courses: [physics],
      categoryToDelete: unused,
      allCategories: [...allCats, unused],
    });
    assert.equal(unusedDelete.ok, true);
    if (unusedDelete.ok) {
      assert.deepEqual(unusedDelete.patches, []);
    }
  });

  it('12. preserves strict legacy fallback and rejects unsafe thumbnail URLs', () => {
    const class6 = normalizeCategory({ id: 'cat_c6', name: 'Class 6', slug: 'class_6' });
    const class7 = normalizeCategory({ id: 'cat_c7', name: 'Class 7', slug: 'class_7' });
    const ssc = normalizeCategory({
      id: 'cat_ssc',
      name: 'SSC 2027',
      hasDivisions: true,
      divisions: [{ id: 'div_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true }],
    });

    const legacyClass6 = makeCourse('crs_leg6', 'Legacy Bangla', {
      category: 'general',
      assignedSections: ['class_6'],
    });
    const uncategorized = makeCourse('crs_uncat', 'Orphan Course', {
      category: 'uncategorized',
      assignedSections: ['nonexistent_slug'],
    });
    const sscNoDiv = makeCourse('crs_ssc_gen', 'SSC General English', {
      categoryId: 'cat_ssc',
      categoryName: 'SSC 2027',
      category: 'ssc_2027',
    });

    assert.equal(isCourseInCategory(legacyClass6, class6), true);
    assert.equal(isCourseInCategory(legacyClass6, class7), false);
    assert.equal(findCourseCategory(legacyClass6, [class6, class7])?.id, 'cat_c6');
    assert.equal(findCourseDivision(sscNoDiv, ssc), null);
    assert.deepEqual(getUnassignedDivisionCourses([sscNoDiv], ssc).map((c) => c.id), ['crs_ssc_gen']);
    assert.deepEqual(getUncategorizedCourses([legacyClass6, uncategorized], [class6, class7]).map((c) => c.id), ['crs_uncat']);

    // Safe thumbnail URL validation
    assert.equal(isSafeCategoryThumbnailUrl(''), true);
    assert.equal(isSafeCategoryThumbnailUrl('https://cdn.example.com/banner.jpg'), true);
    assert.equal(isSafeCategoryThumbnailUrl('http://cdn.example.com/banner.png'), true);
    assert.equal(isSafeCategoryThumbnailUrl('javascript:alert(1)'), false);
    assert.equal(isSafeCategoryThumbnailUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeCategoryThumbnailUrl('file:///etc/passwd'), false);

    const badThumbValidation = validateCategoryInput({
      name: 'Unsafe',
      thumbnail: 'javascript:alert(1)',
      existingCategories: [],
    });
    assert.equal(badThumbValidation.ok, false);
  });

  it('13. builds only missing homepage categories (Class 6..HSC 28) with zero auto-created divisions', () => {
    const allMissing = buildMissingHomepageCategories([], '2026-12-17T00:00:00.000Z');
    assert.equal(allMissing.length, 9);
    assert.deepEqual(
      allMissing.map((c) => c.id),
      ['class_6', 'class_7', 'class_8', 'class_9', 'class_10', 'ssc_27', 'ssc_28', 'hsc_27', 'hsc_28']
    );
    for (const cat of allMissing) {
      assert.equal(cat.hasDivisions, false);
      assert.deepEqual(cat.divisions, []);
      assert.equal(cat.isActive, true);
      assert.equal(cat.createdAt, '2026-12-17T00:00:00.000Z');
    }

    // Skips duplicates matched by id, slug, English name, or Bengali name
    const existing: CourseCategory[] = [
      normalizeCategory({ id: 'class_6', name: 'Sixth' }),
      normalizeCategory({ id: 'custom_7', slug: 'class_7', name: 'Grade Seven' }),
      normalizeCategory({ id: 'custom_8', name: 'Class 8' }),
      normalizeCategory({ id: 'custom_ssc27', name: 'এসএসসি ২৭', nameBn: 'এসএসসি ২৭' }),
    ];
    const remaining = buildMissingHomepageCategories(existing);
    assert.deepEqual(
      remaining.map((c) => c.id),
      ['class_9', 'class_10', 'ssc_28', 'hsc_27', 'hsc_28']
    );

    // Idempotent once all are present
    assert.deepEqual(buildMissingHomepageCategories(allMissing), []);
  });

  it('14. detects legacy combined Class 9-10 / নবম-দশম labels without matching standalone Class 9 or Class 10', () => {
    const positives = [
      'নবম-দশম',
      'নবম ও দশম',
      'নবম-দশম শ্রেণি',
      '৯ম-১০ম শ্রেণি',
      '৯-১০',
      'nobom_doshom',
      'ssc_nobom_doshom',
      'Nobom Doshom',
      'nabam-dasham',
      'nobom_o_doshom',
      'nine_ten',
      'nine-to-ten',
      'class_nine_and_ten',
      'Class 9-10',
      'class_9_10',
      'cat_class910',
      'SSC (9-10)',
      'IX-X',
      'class_ix_x',
      '9 & 10',
      '9 to 10',
      '9_to_10',
    ];
    for (const label of positives) {
      assert.equal(isLegacyClass910Label(label), true, `Expected "${label}" to match`);
    }

    const negatives = [
      '',
      null,
      undefined,
      'Class 9',
      'class_9',
      '৯ম শ্রেণি',
      'নবম শ্রেণি',
      'Class 10',
      'class_10',
      '১০ম শ্রেণি',
      'দশম শ্রেণি',
      'SSC 27',
      'HSC 28',
      '2019-10',
      '9-100',
      'Class 9-12',
    ];
    for (const label of negatives) {
      assert.equal(isLegacyClass910Label(label), false, `Expected "${String(label)}" NOT to match`);
    }
  });

  it('15. plans non-destructive legacy Class 9-10 removal while preserving courses and unrelated tags', () => {
    const legacyCat = normalizeCategory({
      id: 'cat_old_910',
      slug: 'old_batch',
      name: 'Class 9-10',
      nameBn: 'নবম-দশম',
    });
    const class9 = normalizeCategory({ id: 'class_9', name: 'Class 9', nameBn: '৯ম শ্রেণি' });
    const class10 = normalizeCategory({ id: 'class_10', name: 'Class 10', nameBn: '১০ম শ্রেণি' });
    const ssc27 = normalizeCategory({ id: 'ssc_27', name: 'SSC 27', nameBn: 'এসএসসি ২৭' });

    const cPrimaryAndMixedSections = makeCourse('c1', 'General Math', {
      categoryId: 'cat_old_910',
      categoryName: 'Class 9-10',
      category: 'old_batch',
      divisionId: 'div_sci',
      divisionName: 'Science',
      assignedSections: ['class_9_10', 'ssc_27'],
    });
    const cPrimaryOnlyKeepSections = makeCourse('c2', 'Higher Math', {
      categoryId: 'cat_old_910',
      category: 'নবম-দশম',
      assignedSections: ['ssc_27'],
    });
    const cSectionOnly = makeCourse('c3', 'Bangla', {
      categoryId: 'class_9',
      categoryName: 'Class 9',
      category: 'class_9',
      assignedSections: ['class_9', 'নবম-দশম'],
    });
    const cBatchOnly = makeCourse('c4', 'ICT', {
      categoryId: 'ssc_27',
      categoryName: 'SSC 27',
      category: 'ssc_27',
      classBatchId: 'nobom_doshom',
      classBatchName: 'নবম-দশম',
    });
    const cUntouched = makeCourse('c5', 'Class 10 English', {
      categoryId: 'class_10',
      categoryName: 'Class 10',
      category: 'class_10',
      assignedSections: ['class_10'],
    });

    const plan = buildRemoveLegacyClass910Plan(
      [cPrimaryAndMixedSections, cPrimaryOnlyKeepSections, cSectionOnly, cBatchOnly, cUntouched],
      [legacyCat, class9, class10, ssc27]
    );

    assert.deepEqual(plan.legacyCategories.map((c) => c.id), ['cat_old_910']);
    assert.deepEqual(plan.affectedCourses.map((c) => c.id), ['c1', 'c2', 'c3', 'c4']);

    const byId = new Map(plan.coursePatches.map((p) => [p.courseId, p.patch]));

    // c1: clears primary + division, strips class_9_10, keeps ssc_27
    assert.equal(byId.get('c1')?.categoryId, null);
    assert.equal(byId.get('c1')?.category, 'uncategorized');
    assert.equal(byId.get('c1')?.divisionId, null);
    assert.deepEqual(byId.get('c1')?.assignedSections, ['ssc_27']);

    // c2: clears primary, does not touch clean assignedSections
    assert.equal(byId.get('c2')?.categoryId, null);
    assert.equal(byId.get('c2')?.assignedSections, undefined);

    // c3: preserves primary class_9, strips legacy tag from assignedSections
    assert.equal(byId.get('c3')?.categoryId, undefined);
    assert.deepEqual(byId.get('c3')?.assignedSections, ['class_9']);

    // c4: clears only legacy classBatch fields, preserves ssc_27 primary
    assert.equal(byId.get('c4')?.categoryId, undefined);
    assert.equal(byId.get('c4')?.classBatchId, null);
    assert.equal(byId.get('c4')?.classBatchName, null);
  });

  it('16. handles omitted/string hasDivisions flags and preserves explicit disable while supporting string divisions', () => {
    const omittedWithDivs = normalizeCategory({
      id: 'cat_ssc_27',
      name: 'SSC 27',
      divisions: ['Science', { id: 'div_hum', name: 'Humanities', slug: 'humanities', sortOrder: 2, isActive: true }] as unknown as CourseDivision[],
    });
    assert.equal(omittedWithDivs.hasDivisions, true);
    assert.equal(omittedWithDivs.divisions.length, 2);
    assert.equal(getActiveDivisions(omittedWithDivs).length, 2);
    // Unnormalized input passed straight into getActiveDivisions behaves identically
    assert.equal(
      getActiveDivisions({
        id: 'cat_raw',
        slug: 'raw',
        nameEn: 'Raw',
        nameBn: 'Raw',
        divisions: [{ id: 'div_a', name: 'Science', slug: 'science', sortOrder: 1, isActive: true }],
      }).length,
      1
    );

    const stringTrue = normalizeCategory({
      id: 'cat_str',
      name: 'HSC 27',
      hasDivisions: 'true' as unknown as boolean,
      divisions: [],
    });
    assert.equal(stringTrue.hasDivisions, true);

    const explicitFalse = normalizeCategory({
      id: 'cat_disabled',
      name: 'Class 9',
      hasDivisions: false,
      divisions: [{ id: 'div_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true }],
    });
    assert.equal(explicitFalse.hasDivisions, false);
    assert.equal(explicitFalse.divisions.length, 1);
    assert.deepEqual(getActiveDivisions(explicitFalse), []);
  });

  it('17. assigns multiple categories and per-category divisions with primary libraryId and strict isolation', () => {
    const sscSci: CourseDivision = { id: 'div_ssc_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true };
    const sscHum: CourseDivision = { id: 'div_ssc_hum', name: 'Humanities', slug: 'humanities', sortOrder: 2, isActive: true };
    const hscSci: CourseDivision = { id: 'div_hsc_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true };
    const hscBus: CourseDivision = { id: 'div_hsc_bus', name: 'Business', slug: 'business', sortOrder: 2, isActive: true };

    const ssc = normalizeCategory({
      id: 'cat_ssc_27',
      name: 'SSC 27',
      nameBn: 'এসএসসি ২৭',
      hasDivisions: true,
      divisions: [sscSci, sscHum],
    });
    const hsc = normalizeCategory({
      id: 'cat_hsc_27',
      name: 'HSC 27',
      nameBn: 'এইচএসসি ২৭',
      hasDivisions: true,
      divisions: [hscSci, hscBus],
    });
    const class10 = normalizeCategory({
      id: 'cat_class_10',
      name: 'Class 10',
      nameBn: 'দশম শ্রেণি',
      hasDivisions: false,
    });
    const class6 = normalizeCategory({
      id: 'cat_class_6',
      name: 'Class 6',
      hasDivisions: false,
    });
    const allCats = [ssc, hsc, class10, class6];

    // Deduplicates identical rows, ignores blanks/unknowns, preserves primary order (index 0)
    const payload = buildCourseCategoriesPayload(
      [
        { categoryId: '', divisionId: '' },
        { categoryId: 'cat_ssc_27', divisionId: 'div_ssc_sci' },
        { categoryId: 'cat_ssc_27', divisionId: 'div_ssc_sci' },
        { categoryId: 'cat_hsc_27', divisionId: 'div_hsc_bus' },
        { categoryId: 'cat_class_10', divisionId: 'div_ssc_sci' }, // stripped because hasDivisions is false
        { categoryId: 'cat_unknown', divisionId: '' },
      ],
      allCats
    );

    assert.equal(payload.categoryId, 'cat_ssc_27');
    assert.equal(payload.divisionId, 'div_ssc_sci');
    assert.equal(payload.libraryId, 'clib_div_cat_ssc_27__div_ssc_sci');
    assert.deepEqual(payload.categoryIds, ['cat_ssc_27', 'cat_hsc_27', 'cat_class_10']);
    assert.equal(payload.categoryAssignments.length, 3);
    assert.equal(payload.categoryAssignments[2].divisionId, null);

    const course = makeCourse('crs_multi', 'Bridge Course', {
      ...payload,
      assignedSections: ['cat_class_6'], // stale legacy tag must stay ignored
    });

    assert.equal(isCourseInCategory(course, ssc), true);
    assert.equal(isCourseInCategory(course, hsc), true);
    assert.equal(isCourseInCategory(course, class10), true);
    assert.equal(isCourseInCategory(course, class6), false);

    // Division matching is strictly scoped to each category's own assignment
    assert.equal(isCourseInDivision(course, ssc, 'div_ssc_sci'), true);
    assert.equal(isCourseInDivision(course, ssc, 'div_ssc_hum'), false);
    assert.equal(isCourseInDivision(course, hsc, 'div_hsc_bus'), true);
    assert.equal(isCourseInDivision(course, hsc, 'div_hsc_sci'), false);
    assert.deepEqual(getCoursesForCategory([course], class10).map((c) => c.id), ['crs_multi']);
    assert.deepEqual(getCoursesForDivision([course], hsc, 'div_hsc_bus').map((c) => c.id), ['crs_multi']);
    assert.deepEqual(getCoursesForDivision([course], hsc, 'div_hsc_sci'), []);

    // Supports multiple divisions under the same category while keeping categoryIds deduplicated
    const multiDivPayload = buildCourseCategoriesPayload(
      [
        { categoryId: 'cat_ssc_27', divisionId: 'div_ssc_sci' },
        { categoryId: 'cat_ssc_27', divisionId: 'div_ssc_hum' },
      ],
      allCats
    );
    assert.deepEqual(multiDivPayload.categoryIds, ['cat_ssc_27']);
    assert.equal(multiDivPayload.categoryAssignments.length, 2);
    const multiDivCourse = makeCourse('crs_ssc_both', 'Bangla 1st', multiDivPayload);
    assert.equal(isCourseInDivision(multiDivCourse, ssc, 'div_ssc_sci'), true);
    assert.equal(isCourseInDivision(multiDivCourse, ssc, 'div_ssc_hum'), true);
  });

  it('18. supports multi-category hydration, display summaries, rename sync, and safe delete promotion', () => {
    const sscSci: CourseDivision = { id: 'div_ssc_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true };
    const sscHum: CourseDivision = { id: 'div_ssc_hum', name: 'Humanities', slug: 'humanities', sortOrder: 2, isActive: true };
    const ssc = normalizeCategory({
      id: 'cat_ssc_27',
      name: 'SSC 27',
      nameEn: 'SSC 27',
      nameBn: 'এসএসসি ২৭',
      hasDivisions: true,
      divisions: [sscSci, sscHum],
    });
    const class10 = normalizeCategory({
      id: 'cat_class_10',
      name: 'Class 10',
      nameEn: 'Class 10',
      nameBn: 'দশম শ্রেণি',
      hasDivisions: false,
    });
    const class9 = normalizeCategory({
      id: 'cat_class_9',
      name: 'Class 9',
      nameEn: 'Class 9',
      nameBn: 'নবম শ্রেণি',
      hasDivisions: false,
    });
    const allCats = [ssc, class10, class9];

    const course = makeCourse(
      'crs_bio',
      'Biology Full',
      buildCourseCategoriesPayload(
        [
          { categoryId: 'cat_ssc_27', divisionId: 'div_ssc_sci' },
          { categoryId: 'cat_class_10', divisionId: '' },
        ],
        allCats
      )
    );

    // Form hydration restores both rows in order
    assert.deepEqual(getCourseCategoryAssignmentsForForm(course, allCats), [
      { categoryId: 'cat_ssc_27', divisionId: 'div_ssc_sci' },
      { categoryId: 'cat_class_10', divisionId: '' },
    ]);

    // Display returns primary combined, compact summary, and allLabels
    const displayEn = resolveCourseCategoryDisplay(course, allCats, 'en');
    assert.equal(displayEn.combined, 'SSC 27 · Science');
    assert.equal(displayEn.summary, 'SSC 27 · Science +1');
    assert.deepEqual(displayEn.allLabels, ['SSC 27 · Science', 'Class 10']);

    // Renaming a secondary category updates categoryAssignments without touching primary fields
    const class10Renamed = normalizeCategory({ ...class10, name: 'Grade 10', nameEn: 'Grade 10', slug: 'grade_10' });
    const renamePatches = buildCategoryRenameSyncPatches([course], class10Renamed);
    assert.equal(renamePatches.length, 1);
    assert.equal(renamePatches[0].patch.categoryName, undefined);
    assert.equal(renamePatches[0].patch.categoryAssignments?.[1]?.categoryName, 'Grade 10');

    // Clearing the primary category promotes the remaining secondary category instead of uncategorizing
    const clearPrimary = buildDeleteCategoryCoursePatches({
      courses: [course],
      categoryToDelete: ssc,
      allCategories: allCats,
      resolution: { mode: 'clear' },
    });
    assert.equal(clearPrimary.ok, true);
    if (clearPrimary.ok) {
      assert.equal(clearPrimary.patches[0].patch.categoryId, 'cat_class_10');
      assert.equal(clearPrimary.patches[0].patch.divisionId, null);
      assert.equal(clearPrimary.patches[0].patch.libraryId, 'clib_cat_cat_class_10');
      assert.deepEqual(clearPrimary.patches[0].patch.categoryIds, ['cat_class_10']);
    }

    // Reassigning primary category onto an already-assigned secondary category deduplicates cleanly
    const reassignIntoExisting = buildDeleteCategoryCoursePatches({
      courses: [course],
      categoryToDelete: ssc,
      allCategories: allCats,
      resolution: { mode: 'reassign', targetCategoryId: 'cat_class_10' },
    });
    assert.equal(reassignIntoExisting.ok, true);
    if (reassignIntoExisting.ok) {
      assert.deepEqual(reassignIntoExisting.patches[0].patch.categoryIds, ['cat_class_10']);
      assert.equal(reassignIntoExisting.patches[0].patch.categoryAssignments?.length, 1);
    }

    // Reassigning primary category onto a new category keeps secondary intact
    const reassignIntoNew = buildDeleteCategoryCoursePatches({
      courses: [course],
      categoryToDelete: ssc,
      allCategories: allCats,
      resolution: { mode: 'reassign', targetCategoryId: 'cat_class_9' },
    });
    assert.equal(reassignIntoNew.ok, true);
    if (reassignIntoNew.ok) {
      assert.equal(reassignIntoNew.patches[0].patch.categoryId, 'cat_class_9');
      assert.deepEqual(reassignIntoNew.patches[0].patch.categoryIds, ['cat_class_9', 'cat_class_10']);
    }

    // Reassigning a division in a secondary category preserves the primary category
    const secondaryDivCourse = makeCourse(
      'crs_sec_div',
      'General Science',
      buildCourseCategoriesPayload(
        [
          { categoryId: 'cat_class_10', divisionId: '' },
          { categoryId: 'cat_ssc_27', divisionId: 'div_ssc_sci' },
        ],
        allCats
      )
    );
    const divReassign = buildDeleteDivisionCoursePatches({
      courses: [secondaryDivCourse],
      category: ssc,
      divisionIdToDelete: 'div_ssc_sci',
      allCategories: allCats,
      resolution: { mode: 'reassign', targetDivisionId: 'div_ssc_hum' },
    });
    assert.equal(divReassign.ok, true);
    if (divReassign.ok) {
      assert.equal(divReassign.patches[0].patch.categoryId, 'cat_class_10');
      assert.equal(divReassign.patches[0].patch.divisionId, null);
      assert.equal(divReassign.patches[0].patch.categoryAssignments?.[1]?.divisionId, 'div_ssc_hum');
    }
  });
});
