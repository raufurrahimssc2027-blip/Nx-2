import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { AnimatedView } from '../components/common/AnimatedView';
import { CourseCard } from '../components/common/CourseCard';
import { ComboDiscoveryCard } from '../components/common/ComboDiscoveryCard';
import {
  buildCourseDiscoverySections,
  getDefaultSelectedCategoryId,
  type CourseDiscoverySectionKey,
  type CourseSortOption,
  type CourseTypeFilter,
} from '../lib/coursePricing';
import {
  getActiveCategories,
  getActiveDivisions,
  getCategoryDisplayName,
  getDivisionDisplayName,
} from '../lib/categoryService';
import type { Course } from '../types';
import { ArrowUpDown, Search, X } from 'lucide-react';

const ALL_CATEGORIES_ID = '__all__';

const COURSE_TYPE_OPTIONS: ReadonlyArray<{
  id: CourseTypeFilter;
  labelEn: string;
  labelBn: string;
}> = [
  { id: 'all', labelEn: 'All', labelBn: 'সকল' },
  { id: 'combos', labelEn: 'Combos', labelBn: 'কম্বো' },
  { id: 'single_subject', labelEn: 'Single subject', labelBn: 'একক বিষয়' },
  { id: 'free', labelEn: 'Free', labelBn: 'ফ্রি' },
];

export const CoursesView: React.FC = React.memo(() => {
  const { language, t } = useLanguage();
  const isBn = language === 'bn';
  const {
    courses,
    categories,
    comboCourses,
    comboEnrollments,
    openComboDetails,
    hasActiveCourseAccess,
    getCourseEnrollmentCount,
    currentUser,
    activeTab,
    requestedCoursesCategory,
    clearRequestedCoursesCategory,
  } = useApp();

  const activeCategories = useMemo(() => getActiveCategories(categories), [categories]);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    () =>
      requestedCoursesCategory?.categoryId ||
      getDefaultSelectedCategoryId(getActiveCategories(categories), courses, comboCourses)
  );
  const [selectedDivisionId, setSelectedDivisionId] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<CourseTypeFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<CourseSortOption>('popular');

  const userPickedCategoryRef = useRef(Boolean(requestedCoursesCategory?.categoryId));
  const lastAppliedRequestNonceRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Apply category deep-link from Home class cards (even for 0-course categories or repeated clicks)
  useEffect(() => {
    if (activeTab !== 'courses' || !requestedCoursesCategory) return;
    const { categoryId, nonce } = requestedCoursesCategory;
    if (lastAppliedRequestNonceRef.current === nonce) return;

    lastAppliedRequestNonceRef.current = nonce;
    userPickedCategoryRef.current = true;
    setSelectedCategoryId(categoryId);
    setSelectedDivisionId('all');
    setTypeFilter('all');
    setSearchQuery('');
    setIsSearchOpen(false);

    let didComplete = false;
    let innerRaf = 0;
    const outerRaf = requestAnimationFrame(() => {
      innerRaf = requestAnimationFrame(() => {
        didComplete = true;
        if (typeof window !== 'undefined') {
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
        clearRequestedCoursesCategory(nonce);
      });
    });

    return () => {
      cancelAnimationFrame(outerRaf);
      if (innerRaf) cancelAnimationFrame(innerRaf);
      if (!didComplete && lastAppliedRequestNonceRef.current === nonce) {
        lastAppliedRequestNonceRef.current = null;
      }
    };
  }, [activeTab, requestedCoursesCategory, clearRequestedCoursesCategory]);

  // Sync default category on initial hydration and recover safely if the active category is deleted/deactivated
  useEffect(() => {
    if (selectedCategoryId === ALL_CATEGORIES_ID) {
      return;
    }

    if (activeCategories.length === 0) {
      if (selectedCategoryId !== null) {
        setSelectedCategoryId(null);
      }
      return;
    }

    const stillExists =
      selectedCategoryId !== null &&
      activeCategories.some((c) => c.id === selectedCategoryId);

    if (!stillExists) {
      userPickedCategoryRef.current = false;
      setSelectedCategoryId(
        getDefaultSelectedCategoryId(activeCategories, courses, comboCourses)
      );
      setSelectedDivisionId('all');
      return;
    }

  }, [activeCategories, selectedCategoryId, courses, comboCourses, categories]);

  const isAllCategoriesSelected =
    selectedCategoryId === ALL_CATEGORIES_ID || activeCategories.length === 0;

  const selectedCategory = useMemo(
    () =>
      selectedCategoryId && selectedCategoryId !== ALL_CATEGORIES_ID
        ? activeCategories.find((c) => c.id === selectedCategoryId) || null
        : null,
    [activeCategories, selectedCategoryId]
  );

  const selectedCategoryDivisions = useMemo(
    () => (selectedCategory ? getActiveDivisions(selectedCategory) : []),
    [selectedCategory]
  );

  // Safely reset division if the selected division is removed or hidden
  useEffect(() => {
    if (
      selectedDivisionId !== 'all' &&
      !selectedCategoryDivisions.some((d) => d.id === selectedDivisionId)
    ) {
      setSelectedDivisionId('all');
    }
  }, [selectedDivisionId, selectedCategoryDivisions]);

  useEffect(() => {
    if (isSearchOpen) {
      searchInputRef.current?.focus();
    }
  }, [isSearchOpen]);

  const handleSelectCategory = useCallback((categoryId: string) => {
    userPickedCategoryRef.current = true;
    setSelectedCategoryId(categoryId);
    setSelectedDivisionId('all');
  }, []);

  const enrollmentLookup = useCallback(
    (course: Course) => getCourseEnrollmentCount(course.id, false, course),
    [getCourseEnrollmentCount]
  );

  const discovery = useMemo(
    () =>
      buildCourseDiscoverySections({
        courses,
        combos: comboCourses,
        categories,
        selectedCategory,
        selectedDivisionId,
        typeFilter,
        searchQuery,
        sortBy,
        getEnrolledCount: enrollmentLookup,
      }),
    [
      courses,
      comboCourses,
      categories,
      selectedCategory,
      selectedDivisionId,
      typeFilter,
      searchQuery,
      sortBy,
      enrollmentLookup,
    ]
  );

  const selectedCategoryName = selectedCategory
    ? getCategoryDisplayName(selectedCategory, language)
    : '';

  const hasSecondaryFilters =
    searchQuery.trim().length > 0 ||
    selectedDivisionId !== 'all' ||
    typeFilter !== 'all';

  const handleResetFilters = useCallback(() => {
    setSearchQuery('');
    setIsSearchOpen(false);
    setSelectedDivisionId('all');
    setTypeFilter('all');
  }, []);

  const getSectionCopy = (key: CourseDiscoverySectionKey, count: number) => {
    if (key === 'top_picks') {
      return {
        eyebrow: isBn ? 'সেরা বাছাই' : 'TOP PICKS',
        countText: isBn ? `${count}টি বাছাই` : `${count} ${count === 1 ? 'pick' : 'picks'}`,
        heading: selectedCategoryName
          ? isBn
            ? `${selectedCategoryName}-এর জন্য বাছাইকৃত।`
            : `Picked for ${selectedCategoryName}.`
          : isBn
            ? 'তোমার জন্য সেরা বাছাই।'
            : 'Top picks for you.',
      };
    }
    if (key === 'combos') {
      return {
        eyebrow: isBn ? 'কম্বো প্যাকেজ' : 'COMBOS',
        countText: isBn ? `${count}টি কোর্স` : `${count} ${count === 1 ? 'course' : 'courses'}`,
        heading: null,
      };
    }
    if (key === 'full_courses') {
      return {
        eyebrow: isBn ? 'ফুল কোর্স' : 'FULL COURSES',
        countText: isBn ? `${count}টি কোর্স` : `${count} ${count === 1 ? 'course' : 'courses'}`,
        heading: null,
      };
    }
    if (key === 'single_subject') {
      return {
        eyebrow: isBn ? 'একক বিষয়' : 'SINGLE SUBJECT COURSES',
        countText: isBn ? `${count}টি কোর্স` : `${count} ${count === 1 ? 'course' : 'courses'}`,
        heading: null,
      };
    }
    return {
      eyebrow: isBn ? 'ফ্রি কোর্স' : 'FREE',
      countText: isBn ? `${count}টি কোর্স` : `${count} ${count === 1 ? 'course' : 'courses'}`,
      heading: isBn ? 'কোনো ফি ছাড়াই শেখো।' : 'Learn without paying.',
    };
  };

  return (
    <div
      id="courses-discovery-view"
      className="max-w-6xl mx-auto px-4 pt-3 pb-28 space-y-5"
    >
      {/* Stacked Filter Rows (Wrapped Categories -> Conditional Divisions -> Segmented Course Type Track) */}
      <div className="space-y-2.5">
        {/* Row 1: Wrapped Dynamic Category Pills (including All) */}
        {activeCategories.length > 0 && (
          <div
            role="group"
            aria-label={isBn ? 'ক্যাটাগরি নির্বাচন' : 'Category selector'}
            className="flex flex-wrap items-center gap-1.5 sm:gap-2"
          >
            <button
              id="course-cat-pill-all"
              type="button"
              aria-pressed={isAllCategoriesSelected}
              onClick={() => handleSelectCategory(ALL_CATEGORIES_ID)}
              className={`px-3.5 py-1.5 rounded-full text-xs leading-tight whitespace-nowrap border transition-colors cursor-pointer ${
                isAllCategoriesSelected
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] border-[var(--btn-primary-bg)] font-semibold'
                  : 'bg-white dark:bg-[#061121] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/[0.13] hover:border-[var(--brand-primary)]/55 font-medium'
              }`}
            >
              {isBn ? 'সকল' : 'All'}
            </button>
            {activeCategories.map((cat) => {
              const isActive = !isAllCategoriesSelected && selectedCategory?.id === cat.id;
              return (
                <button
                  key={cat.id}
                  id={`course-cat-pill-${cat.id}`}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => handleSelectCategory(cat.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs leading-tight whitespace-nowrap border transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] border-[var(--btn-primary-bg)] font-semibold'
                      : 'bg-white dark:bg-[#061121] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/[0.13] hover:border-[var(--brand-primary)]/55 font-medium'
                  }`}
                >
                  {getCategoryDisplayName(cat, language)}
                </button>
              );
            })}
          </div>
        )}

        {/* Row 2: Conditional Division Selector (subtle blue-tinted outline when active; hidden when no divisions) */}
        {!isAllCategoriesSelected && selectedCategoryDivisions.length > 0 && (
          <div
            role="group"
            aria-label={isBn ? 'বিভাগ নির্বাচন' : 'Division selector'}
            className="flex flex-wrap items-center gap-1.5 sm:gap-2"
          >
            <button
              id="course-div-pill-all"
              type="button"
              aria-pressed={selectedDivisionId === 'all'}
              onClick={() => setSelectedDivisionId('all')}
              className={`px-3 py-1 rounded-full text-[11.5px] leading-tight whitespace-nowrap border transition-colors cursor-pointer ${
                selectedDivisionId === 'all'
                  ? 'bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border-[var(--brand-primary)]/60 font-semibold'
                  : 'bg-white/70 dark:bg-transparent text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/[0.11] hover:border-[var(--brand-primary)]/45 font-medium'
              }`}
            >
              {isBn ? 'সকল' : 'All'}
            </button>
            {selectedCategoryDivisions.map((div) => {
              const isActive = selectedDivisionId === div.id;
              return (
                <button
                  key={div.id}
                  id={`course-div-pill-${div.id}`}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setSelectedDivisionId(div.id)}
                  className={`px-3 py-1 rounded-full text-[11.5px] leading-tight whitespace-nowrap border transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border-[var(--brand-primary)]/60 font-semibold'
                      : 'bg-white/70 dark:bg-transparent text-slate-600 dark:text-slate-400 border-slate-200 dark:border-white/[0.11] hover:border-[var(--brand-primary)]/45 font-medium'
                  }`}
                >
                  {getDivisionDisplayName(div, language)}
                </button>
              );
            })}
          </div>
        )}

        {/* Row 3: Unified Segmented Course Type Track + Compact Search/Sort Controls */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div
            role="group"
            aria-label={isBn ? 'কোর্সের ধরন' : 'Course type filter'}
            className="inline-flex items-center p-1 rounded-full bg-slate-100 dark:bg-[#081526] border border-slate-200 dark:border-white/[0.09] max-w-full overflow-x-auto no-scrollbar [-webkit-overflow-scrolling:touch]"
          >
            {COURSE_TYPE_OPTIONS.map((opt) => {
              const isActive = typeFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  id={`course-type-pill-${opt.id}`}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setTypeFilter(opt.id)}
                  className={`px-3.5 py-1 rounded-full text-[11.5px] sm:text-xs leading-tight whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 font-medium'
                  }`}
                >
                  {isBn ? opt.labelBn : opt.labelEn}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              id="courses-search-toggle-btn"
              type="button"
              aria-expanded={isSearchOpen || searchQuery.length > 0}
              aria-label={isBn ? 'কোর্স খুঁজুন' : 'Search courses'}
              onClick={() => {
                if (isSearchOpen && searchQuery) {
                  setSearchQuery('');
                  setIsSearchOpen(false);
                } else {
                  setIsSearchOpen((prev) => !prev);
                }
              }}
              className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors cursor-pointer ${
                isSearchOpen || searchQuery
                  ? 'bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border-[var(--brand-primary)]/50'
                  : 'bg-white dark:bg-[#081526] text-slate-500 dark:text-slate-400 border-slate-200 dark:border-white/[0.10] hover:border-[var(--brand-primary)]/50'
              }`}
            >
              {isSearchOpen ? <X className="w-3.5 h-3.5" /> : <Search className="w-3.5 h-3.5" />}
            </button>

            <div className="relative">
              <ArrowUpDown className="w-3 h-3 text-slate-400 dark:text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                id="course-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as CourseSortOption)}
                aria-label={isBn ? 'সাজান' : 'Sort courses'}
                className="h-8 pl-7 pr-6 rounded-full text-[11px] font-medium bg-white dark:bg-[#081526] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/[0.10] focus:border-[var(--brand-primary)] focus:outline-none cursor-pointer"
              >
                <option value="popular" className="bg-white dark:bg-[#081526]">
                  {t('sortPopular')}
                </option>
                <option value="newest" className="bg-white dark:bg-[#081526]">
                  {t('sortNewest')}
                </option>
                <option value="price_low" className="bg-white dark:bg-[#081526]">
                  {t('sortPriceLowHigh')}
                </option>
                <option value="price_high" className="bg-white dark:bg-[#081526]">
                  {t('sortPriceHighLow')}
                </option>
                <option value="discount_high" className="bg-white dark:bg-[#081526]">
                  {isBn ? 'সর্বোচ্চ ডিসকাউন্ট' : 'Highest Discount'}
                </option>
              </select>
            </div>
          </div>
        </div>

        {/* Expandable slim search input */}
        {(isSearchOpen || searchQuery.length > 0) && (
          <div className="relative pt-0.5">
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              id="courses-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isBn ? 'কোর্স, বিষয় বা ব্যাচ খুঁজুন...' : 'Search courses or subjects...'
              }
              aria-label={isBn ? 'কোর্স খুঁজুন' : 'Search courses'}
              className="w-full pl-9 pr-9 py-2 rounded-full text-xs sm:text-sm bg-white dark:bg-[#081526] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-white/[0.12] focus:border-[var(--brand-primary)] focus:outline-none transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={isBn ? 'খোঁজা মুছুন' : 'Clear search'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Dynamic Course Content Sections (Empty sections are omitted) */}
      {discovery.sections.length === 0 ? (
        <AnimatedView glow={false} yOffset={14}>
          <div
            id="courses-empty-state"
            className="rounded-2xl bg-white dark:bg-[#081526] border border-slate-200/90 dark:border-white/[0.08] py-14 px-6 text-center space-y-3"
          >
            <p className="nx-card-title text-slate-800 dark:text-slate-100">
              {isBn ? 'এই ফিল্টারে এখনো কোনো কোর্স নেই' : 'Nothing in this filter yet'}
            </p>
            {hasSecondaryFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-4 py-1.5 rounded-full text-xs font-semibold bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/35 hover:bg-[var(--brand-soft-hover)] transition-colors cursor-pointer"
              >
                {isBn ? 'ফিল্টার রিসেট করুন' : 'Reset filters'}
              </button>
            )}
          </div>
        </AnimatedView>
      ) : (
        <div className="space-y-8 pt-1">
          {discovery.sections.map((section, sectionIdx) => {
            const copy = getSectionCopy(section.key, section.totalCount);
            return (
              <section
                key={section.key}
                id={`course-section-${section.key}`}
                className="space-y-3.5"
              >
                <AnimatedView glow={false} yOffset={14} staggerIndex={sectionIdx}>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="nx-overline text-[var(--brand-text-emphasis)]">
                        {copy.eyebrow}
                      </span>
                      <span className="nx-meta text-slate-500 dark:text-slate-400 tabular-nums font-inter font-normal">
                        {copy.countText}
                      </span>
                    </div>
                    {copy.heading && (
                      <h2 className="nx-h2 text-slate-900 dark:text-white">
                        {copy.heading}
                      </h2>
                    )}
                  </div>
                </AnimatedView>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-stretch">
                  {section.combos.map((combo, idx) => (
                    <ComboDiscoveryCard
                      key={`combo-${combo.id}`}
                      combo={combo}
                      allCourses={courses}
                      categories={categories}
                      comboEnrollments={comboEnrollments}
                      studentUid={currentUser?.uid}
                      hasActiveCourseAccess={hasActiveCourseAccess}
                      language={language}
                      priority={sectionIdx === 0 && idx < 2}
                      staggerIndex={idx}
                      onOpen={openComboDetails}
                    />
                  ))}
                  {section.courses.map((course, idx) => (
                    <CourseCard
                      key={course.id}
                      course={course}
                      priority={sectionIdx === 0 && section.combos.length + idx < 2}
                      staggerIndex={section.combos.length + idx}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
});
