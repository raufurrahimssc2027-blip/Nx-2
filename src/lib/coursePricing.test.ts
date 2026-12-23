import test from 'node:test';
import assert from 'node:assert/strict';
import type { ComboCourse, Course, CourseCategory } from '../types';
import {
  buildCourseDiscoverySections,
  calculateDiscountPercentage,
  formatPreBookingCountdown,
  getDefaultSelectedCategoryId,
  isCourseFree,
  matchesCourseTypeFilter,
  resolveComboPricing,
  resolveCourseKind,
  resolveCoursePricing,
  resolvePreBookingState,
  validateCoursePricingInput,
} from './coursePricing';

function makeCourse(overrides: Partial<Course> = {}): Course {
  return {
    id: overrides.id || 'c_1',
    title: overrides.title || 'Sample Course',
    titleBn: overrides.titleBn || 'নমুনা কোর্স',
    shortDescription: '',
    shortDescriptionBn: '',
    description: '',
    descriptionBn: '',
    thumbnail: '',
    price: 2000,
    discountPrice: 2000,
    currency: '৳',
    category: 'uncategorized',
    categoryLabelBn: 'সাধারণ',
    categoryLabelEn: 'General',
    status: 'available',
    isFeatured: false,
    isPopular: false,
    isRecentlyAdded: false,
    instructor: { id: 'i1', name: 'Teacher', title: '', avatarUrl: '', institution: '' },
    subjectsCount: 1,
    classesCount: 10,
    slidesCount: 5,
    createdAt: '2026-01-01T00:00:00.000Z',
    subjects: [],
    ...overrides,
  };
}

function makeCombo(overrides: Partial<ComboCourse> = {}): ComboCourse {
  return {
    id: overrides.id || 'combo_1',
    name: overrides.name || 'Science Combo',
    description: 'Bundle',
    thumbnailUrl: '',
    courseIds: overrides.courseIds || ['c_phys', 'c_chem'],
    originalTotalPrice: 10000,
    sellingPrice: 7000,
    discountAmount: 3000,
    discountPercentage: 99, // intentionally stale to verify derived calculation
    isActive: true,
    isFeatured: false,
    displayOrder: 1,
    createdAt: '2026-01-05T00:00:00.000Z',
    updatedAt: '2026-01-05T00:00:00.000Z',
    ...overrides,
  };
}

const categories: CourseCategory[] = [
  {
    id: 'cat_class8',
    name: 'Class 8',
    nameEn: 'Class 8',
    nameBn: 'Class 8',
    slug: 'class-8',
    sortOrder: 1,
    isActive: true,
    hasDivisions: false,
    divisions: [],
  },
  {
    id: 'cat_ssc27',
    name: 'SSC 2027',
    nameEn: 'SSC 2027',
    nameBn: 'SSC 2027',
    slug: 'ssc-2027',
    sortOrder: 2,
    isActive: true,
    hasDivisions: true,
    divisions: [
      { id: 'div_sci', name: 'Science', slug: 'science', sortOrder: 1, isActive: true },
      { id: 'div_hum', name: 'Humanities', slug: 'humanities', sortOrder: 2, isActive: true },
    ],
  },
];

test('1. calculateDiscountPercentage matches exact specification examples', () => {
  assert.equal(calculateDiscountPercentage(2000, 1500), 25);
  assert.equal(calculateDiscountPercentage(3000, 2100), 30);
  assert.equal(calculateDiscountPercentage(1000, 800), 20);
  assert.equal(calculateDiscountPercentage(2500, 2000), 20);
  assert.equal(calculateDiscountPercentage(2500, 2500), 0);
  assert.equal(calculateDiscountPercentage(2000, 2000), 0);
  assert.equal(calculateDiscountPercentage(0, 0), 0);
  assert.equal(calculateDiscountPercentage(1000, 1200), 0);
});

test('2. resolveCoursePricing handles discounted, equal, free, and legacy docs safely', () => {
  const disc = resolveCoursePricing({ originalPrice: 2000, discountedPrice: 1500, currency: '৳' });
  assert.equal(disc.isFree, false);
  assert.equal(disc.hasDiscount, true);
  assert.equal(disc.discountPercentage, 25);
  assert.equal(disc.effectivePrice, 1500);
  assert.equal(disc.discountBadgeLabel, '25% OFF');
  assert.equal(disc.displayPrice, '৳1,500');
  assert.equal(disc.displayOriginalPrice, '৳2,000');

  const eq = resolveCoursePricing({ originalPrice: 2500, discountedPrice: 2500 });
  assert.equal(eq.hasDiscount, false);
  assert.equal(eq.discountPercentage, 0);
  assert.equal(eq.discountBadgeLabel, null);

  const freeFlag = resolveCoursePricing({ isFree: true, originalPrice: 2000, discountedPrice: 1500 });
  assert.equal(freeFlag.isFree, true);
  assert.equal(freeFlag.effectivePrice, 0);
  assert.equal(freeFlag.displayPrice, '৳0');
  assert.equal(freeFlag.discountBadgeLabel, null);

  const zeroBoth = resolveCoursePricing({ price: 0, discountPrice: 0 });
  assert.equal(zeroBoth.isFree, true);
  assert.equal(zeroBoth.effectivePrice, 0);

  // Legacy doc where buildSafeCourse defaulted omitted discountPrice to 0 must NOT become free
  const legacyPaid = resolveCoursePricing({ price: 2000, discountPrice: 0 });
  assert.equal(legacyPaid.isFree, false);
  assert.equal(legacyPaid.effectivePrice, 2000);
  assert.equal(legacyPaid.hasDiscount, false);
  assert.equal(legacyPaid.discountBadgeLabel, null);

  // Corrupt doc where discounted > original never yields negative discount
  const corrupt = resolveCoursePricing({ originalPrice: 1000, discountedPrice: 1500 });
  assert.equal(corrupt.hasDiscount, false);
  assert.equal(corrupt.discountPercentage, 0);
});

test('3. resolveComboPricing derives percentage from prices, ignoring stale stored value', () => {
  const combo = makeCombo({ originalTotalPrice: 10000, sellingPrice: 7000, discountPercentage: 99 });
  const pricing = resolveComboPricing(combo);
  assert.equal(pricing.discountPercentage, 30);
  assert.equal(pricing.discountBadgeLabel, '30% OFF');
  assert.equal(pricing.savingsAmount, 3000);
});

test('4. validateCoursePricingInput enforces all paid, free, and pre-booking rules', () => {
  const badZero = validateCoursePricingInput({ isFree: false, originalPrice: 0, discountedPrice: 0 });
  assert.equal(badZero.ok, false);

  const badHigher = validateCoursePricingInput({ isFree: false, originalPrice: 1000, discountedPrice: 1500 });
  assert.equal(badHigher.ok, false);

  const badNeg = validateCoursePricingInput({ isFree: false, originalPrice: 1000, discountedPrice: -50 });
  assert.equal(badNeg.ok, false);

  const badEmpty = validateCoursePricingInput({ isFree: false, originalPrice: '', discountedPrice: '' });
  assert.equal(badEmpty.ok, false);

  const goodEqual = validateCoursePricingInput({ isFree: false, originalPrice: '2000', discountedPrice: '' });
  assert.equal(goodEqual.ok, true);
  if (goodEqual.ok) {
    assert.equal(goodEqual.normalized.originalPrice, 2000);
    assert.equal(goodEqual.normalized.discountedPrice, 2000);
    assert.equal(goodEqual.normalized.price, 2000);
    assert.equal(goodEqual.normalized.discountPrice, 2000);
  }

  const goodFree = validateCoursePricingInput({ isFree: true, originalPrice: '', discountedPrice: '' });
  assert.equal(goodFree.ok, true);
  if (goodFree.ok) {
    assert.equal(goodFree.normalized.isFree, true);
    assert.equal(goodFree.normalized.price, 0);
    assert.equal(goodFree.normalized.discountPrice, 0);
  }

  const badPrePrice = validateCoursePricingInput({
    isFree: false,
    originalPrice: 2000,
    discountedPrice: 1500,
    preBookingEnabled: true,
    preBookingPrice: 1600,
  });
  assert.equal(badPrePrice.ok, false);

  const badPreDate = validateCoursePricingInput({
    isFree: false,
    originalPrice: 2000,
    discountedPrice: 1500,
    preBookingEnabled: true,
    preBookingEndAt: 'not-a-date',
  });
  assert.equal(badPreDate.ok, false);

  const goodPre = validateCoursePricingInput({
    isFree: false,
    originalPrice: 2000,
    discountedPrice: 1500,
    preBookingEnabled: true,
    preBookingPrice: 1200,
    preBookingEndAt: '2027-01-10T18:00:00Z',
  });
  assert.equal(goodPre.ok, true);
  if (goodPre.ok) {
    assert.equal(goodPre.normalized.preBookingPrice, 1200);
    assert.equal(goodPre.normalized.preBookingEndAt, '2027-01-10T18:00:00.000Z');
  }
});

test('5. resolvePreBookingState handles active, expired, and no-deadline without fabricating dates', () => {
  const now = Date.parse('2026-12-18T10:00:00Z');
  const active = resolvePreBookingState(
    {
      originalPrice: 2000,
      discountedPrice: 1500,
      preBookingEnabled: true,
      preBookingPrice: 1200,
      preBookingEndAt: '2026-12-19T12:30:45Z',
    },
    now,
    'en'
  );
  assert.equal(active.status, 'active');
  assert.equal(active.formattedCountdown, '01d 02h 30m 45s');
  assert.equal(active.preBookingSavings, 300);

  const expired = resolvePreBookingState(
    {
      preBookingEnabled: true,
      preBookingEndAt: '2026-12-17T10:00:00Z',
    },
    now,
    'en'
  );
  assert.equal(expired.status, 'expired');
  assert.equal(expired.remainingMs, 0);

  const noDeadline = resolvePreBookingState({ preBookingEnabled: true }, now, 'en');
  assert.equal(noDeadline.status, 'no_deadline');
  assert.equal(noDeadline.formattedCountdown, '');
  assert.equal(noDeadline.formattedDeadline, '');

  assert.equal(formatPreBookingCountdown(-500), '00d 00h 00m 00s');
});

test('6. resolveCourseKind defaults non-combo/non-free to single_subject, honors combo, and treats isDemo as free', () => {
  const titledComboButUnmarked = makeCourse({ title: 'Mega Combo 2027', originalPrice: 2000, discountedPrice: 1500 });
  assert.equal(resolveCourseKind(titledComboButUnmarked), 'single_subject');

  const legacyFull = makeCourse({ title: 'Legacy Full', catalogType: 'full_course', originalPrice: 2000, discountedPrice: 2000 });
  assert.equal(resolveCourseKind(legacyFull), 'single_subject');

  const titledFreeButPaid = makeCourse({ title: 'Free Trial Batch', originalPrice: 500, discountedPrice: 500 });
  assert.equal(resolveCourseKind(titledFreeButPaid), 'single_subject');

  const explicitCombo = makeCourse({ title: 'Bundle', catalogType: 'combo', originalPrice: 4000, discountedPrice: 3000 });
  assert.equal(resolveCourseKind(explicitCombo), 'combo');

  const explicitSingle = makeCourse({ title: 'Physics', catalogType: 'single_subject', originalPrice: 800, discountedPrice: 600 });
  assert.equal(resolveCourseKind(explicitSingle), 'single_subject');

  // Demo course is always treated as free even when a stored paid price remains
  const demoWithStoredPrice = makeCourse({ title: 'Chem Demo', isDemo: true, originalPrice: 3000, discountedPrice: 3000 });
  assert.equal(isCourseFree(demoWithStoredPrice), true);
  assert.equal(resolveCourseKind(demoWithStoredPrice), 'free');
  assert.equal(resolveCoursePricing(demoWithStoredPrice).originalPrice, 3000);
  assert.equal(matchesCourseTypeFilter(demoWithStoredPrice, 'free'), true);
  assert.equal(matchesCourseTypeFilter(demoWithStoredPrice, 'single_subject'), false);
  assert.equal(matchesCourseTypeFilter(demoWithStoredPrice, 'combos'), false);
});

test('7. buildCourseDiscoverySections filters by category, division, type (combo/single/free+demo), deduplicates All, and hides empty sections', () => {
  const featuredSci = makeCourse({
    id: 'c_feat',
    title: 'SSC 27 Science FRB',
    categoryId: 'cat_ssc27',
    divisionId: 'div_sci',
    isFeatured: true,
    featuredOrder: 1,
    originalPrice: 5000,
    discountedPrice: 3500,
    catalogType: 'full_course',
  });
  const singleSci = makeCourse({
    id: 'c_phys',
    title: 'Physics Single',
    categoryId: 'cat_ssc27',
    divisionId: 'div_sci',
    catalogType: 'single_subject',
    originalPrice: 1000,
    discountedPrice: 800,
  });
  const comboCourseSci = makeCourse({
    id: 'c_combo_flag',
    title: 'Physics + Chem Pack',
    categoryId: 'cat_ssc27',
    divisionId: 'div_sci',
    catalogType: 'combo',
    originalPrice: 3000,
    discountedPrice: 2400,
  });
  const noDivSsc = makeCourse({
    id: 'c_nodiv',
    title: 'Common Bangla',
    categoryId: 'cat_ssc27',
    divisionId: null,
    catalogType: 'single_subject',
    originalPrice: 1000,
    discountedPrice: 500,
  });
  const freeSci = makeCourse({
    id: 'c_free',
    title: 'Free Science Guide',
    categoryId: 'cat_ssc27',
    divisionId: 'div_sci',
    isFree: true,
    price: 0,
    discountPrice: 0,
  });
  const demoSci = makeCourse({
    id: 'c_demo',
    title: 'Chemistry Demo',
    categoryId: 'cat_ssc27',
    divisionId: 'div_sci',
    isDemo: true,
    originalPrice: 3000,
    discountedPrice: 3000,
  });
  const humCourse = makeCourse({
    id: 'c_hum',
    title: 'History',
    categoryId: 'cat_ssc27',
    divisionId: 'div_hum',
    originalPrice: 2000,
    discountedPrice: 2000,
  });
  const sciCombo = makeCombo({ id: 'combo_sci', courseIds: ['c_phys', 'c_feat'] });
  const allCourses = [featuredSci, singleSci, comboCourseSci, noDivSsc, freeSci, demoSci, humCourse];
  const ssc27 = categories[1];

  // Default category skips empty Class 8 and picks SSC 2027
  assert.equal(getDefaultSelectedCategoryId(categories, allCourses, [sciCombo]), 'cat_ssc27');

  // All filter under SSC 27 -> Science (excludes humCourse AND noDivSsc; deduplicates featuredSci)
  const sciAll = buildCourseDiscoverySections({
    courses: allCourses,
    combos: [sciCombo],
    categories,
    selectedCategory: ssc27,
    selectedDivisionId: 'div_sci',
    typeFilter: 'all',
  });
  assert.deepEqual(
    sciAll.sections.map((s) => s.key),
    ['top_picks', 'combos', 'single_subject', 'free']
  );
  const allRenderedCourseIds = sciAll.sections.flatMap((s) => s.courses.map((c) => c.id));
  assert.deepEqual(allRenderedCourseIds.sort(), ['c_combo_flag', 'c_demo', 'c_feat', 'c_free', 'c_phys']);
  assert.equal(sciAll.matchedCombosCount, 1);

  // Combos filter returns explicit combo courses AND active combo bundles for SSC 27 Science
  const sciCombos = buildCourseDiscoverySections({
    courses: allCourses,
    combos: [sciCombo],
    categories,
    selectedCategory: ssc27,
    selectedDivisionId: 'div_sci',
    typeFilter: 'combos',
  });
  assert.deepEqual(sciCombos.sections[0].courses.map((c) => c.id), ['c_combo_flag']);
  assert.deepEqual(sciCombos.sections[0].combos.map((c) => c.id), ['combo_sci']);

  // Humanities -> combos should be empty (sciCombo and c_combo_flag must not leak into Humanities)
  const humCombos = buildCourseDiscoverySections({
    courses: allCourses,
    combos: [sciCombo],
    categories,
    selectedCategory: ssc27,
    selectedDivisionId: 'div_hum',
    typeFilter: 'combos',
  });
  assert.equal(humCombos.totalItemsCount, 0);
  assert.equal(humCombos.sections.length, 0);

  // Humanities -> free should be empty (Science free/demo must not leak)
  const humFree = buildCourseDiscoverySections({
    courses: allCourses,
    combos: [sciCombo],
    categories,
    selectedCategory: ssc27,
    selectedDivisionId: 'div_hum',
    typeFilter: 'free',
  });
  assert.equal(humFree.totalItemsCount, 0);

  // Free filter under SSC 27 Science includes both isFree and isDemo courses
  const sciFree = buildCourseDiscoverySections({
    courses: allCourses,
    combos: [sciCombo],
    categories,
    selectedCategory: ssc27,
    selectedDivisionId: 'div_sci',
    typeFilter: 'free',
  });
  assert.deepEqual(sciFree.sections[0].courses.map((c) => c.id).sort(), ['c_demo', 'c_free']);

  // Single subject filter includes all non-combo, non-free/demo courses (including legacy full_course & unmarked), sorted by discount
  const singleSorted = buildCourseDiscoverySections({
    courses: allCourses,
    combos: [sciCombo],
    categories,
    selectedCategory: ssc27,
    selectedDivisionId: 'all',
    typeFilter: 'single_subject',
    sortBy: 'discount_high',
  });
  assert.deepEqual(
    singleSorted.sections[0].courses.map((c) => c.id),
    ['c_nodiv', 'c_feat', 'c_phys', 'c_hum']
  );

  // Class 8 (empty category) returns 0 items across all filters
  const class8All = buildCourseDiscoverySections({
    courses: allCourses,
    combos: [sciCombo],
    categories,
    selectedCategory: categories[0],
    selectedDivisionId: 'all',
    typeFilter: 'all',
  });
  assert.equal(class8All.totalItemsCount, 0);
});
