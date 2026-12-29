import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { StackedFeaturedCourseSlider } from '../components/home/StackedFeaturedCourseSlider';
import { AnimatedView } from '../components/common/AnimatedView';
import { ClassWiseSectionGrid } from '../components/home/ClassWiseSectionGrid';
import { PlatformsSection } from '../components/home/PlatformsSection';
import { PopularCoursesSection } from '../components/home/PopularCoursesSection';
import { LearningFeaturesSection } from '../components/home/LearningFeaturesSection';
import { TestimonialsSection } from '../components/home/TestimonialsSection';
import { MobileAppPromoSection } from '../components/home/MobileAppPromoSection';
import { HomepageSupportSection } from '../components/home/HomepageSupportSection';
import { HomepageFaqSection } from '../components/home/HomepageFaqSection';
import { HomepageFooterSection } from '../components/home/HomepageFooterSection';
import {
  HeroHiCard,
  HeroStructuredLearning,
  CourseOpenDemoSection,
} from '../components/home/HeroSection';
import {
  HomepageConfiguration,
  HomepageSectionType,
  DEFAULT_HOMEPAGE_CONFIG,
} from '../types/homepage';
import {
  getCachedHomepageConfigurationSync,
  getHomepageConfiguration,
  normalizeHomepageSections,
} from '../services/homepageService';

export const HomeView: React.FC = React.memo(() => {
  const { language } = useLanguage();
  const {
    courses,
    categories,
    setActiveTab,
  } = useApp();

  const [homepageConfig, setHomepageConfig] = useState<HomepageConfiguration>(
    () => getCachedHomepageConfigurationSync() || DEFAULT_HOMEPAGE_CONFIG
  );
  const faqRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getHomepageConfiguration()
      .then((config) => {
        setHomepageConfig(config);
      })
      .catch((err) => {
        console.warn('Failed to load homepage configuration in HomeView:', err);
      });
  }, []);

  const featuredCourses = useMemo(
    () => courses.filter((c) => Boolean(c.isFeatured) && (c.status as string) !== 'archived'),
    [courses]
  );

  const sectionMap = useMemo(() => {
    const normalized = normalizeHomepageSections(
      homepageConfig.sections && homepageConfig.sections.length > 0
        ? homepageConfig.sections
        : DEFAULT_HOMEPAGE_CONFIG.sections
    );
    return new Map(normalized.map((sec) => [sec.type, sec]));
  }, [homepageConfig]);

  const isSectionVisible = (type: HomepageSectionType): boolean => {
    const sec = sectionMap.get(type);
    return sec ? sec.isVisible : true;
  };

  const getSectionTitle = (type: HomepageSectionType): string | undefined => {
    const sec = sectionMap.get(type);
    if (!sec) return undefined;
    return language === 'bn' ? sec.titleBn || sec.title : sec.title;
  };

  const handleBrowseCourses = useCallback(() => {
    setActiveTab('courses');
  }, [setActiveTab]);

  const scrollToFaq = useCallback(() => {
    if (faqRef.current) {
      faqRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, []);

  const showHero = isSectionVisible('hero_section');
  const showFeatured = isSectionVisible('featured_slider') && featuredCourses.length > 0;
  const showCourseOpenDemo = isSectionVisible('course_open_demo');
  const showClassCategories = isSectionVisible('course_categories');
  const showPlatformsSection = isSectionVisible('platforms_section');
  const showPopularCourses = isSectionVisible('popular_courses');
  const showLiveFeature = isSectionVisible('live_recorded_classes');
  const showPracticeFeature = isSectionVisible('practice_sheets');
  const showQuizFeature = isSectionVisible('regular_exam_quiz');
  const showLearningFeatures = showLiveFeature || showPracticeFeature || showQuizFeature;
  const showReviews = isSectionVisible('student_reviews');
  const showAppPromo = !Capacitor.isNativePlatform() && isSectionVisible('app_promotion');
  const showSupport = isSectionVisible('support_contact');
  const showFaq = isSectionVisible('faq_section');
  const showFooter = isSectionVisible('footer_section');

  return (
    <div id="home-dashboard-view" className="space-y-6 pb-28 max-w-2xl mx-auto px-4 pt-3">
      {/* 01. HI CARD (GOOD MORNING) */}
      {showHero && <HeroHiCard />}

      {/* 03. STRUCTURED LEARNING SECTION (02. Daily Streak Bar moved to PerformanceView) */}
      {showHero && <HeroStructuredLearning />}

      {/* 04. HERO FEATURED COURSE CARD */}
      {showFeatured && (
        <AnimatedView yOffset={16}>
          <StackedFeaturedCourseSlider courses={courses} showHeader={false} />
        </AnimatedView>
      )}

      {/* 05. COURSE OPEN DEMO SECTION */}
      {showCourseOpenDemo && (
        <CourseOpenDemoSection onBrowseCourses={handleBrowseCourses} />
      )}

      {/* 06. DYNAMIC CATEGORY SECTION GRID */}
      {showClassCategories && (
        <ClassWiseSectionGrid courses={courses} categories={categories} />
      )}

      {/* 06B. INDEPENDENT PLATFORMS SECTION */}
      {showPlatformsSection && (
        <PlatformsSection title={getSectionTitle('platforms_section')} />
      )}

      {/* 07. MOST POPULAR COURSES (+ Single Browse All Courses Button directly below) */}
      {showPopularCourses && (
        <PopularCoursesSection
          courses={courses}
          title={getSectionTitle('popular_courses')}
          onBrowseAll={handleBrowseCourses}
        />
      )}

      {/* 08-11. LEARNING FEATURES (Header + Live + Practice Sheet + Quiz, rendered once) */}
      {showLearningFeatures && (
        <LearningFeaturesSection
          showLive={showLiveFeature}
          showPractice={showPracticeFeature}
          showQuiz={showQuizFeature}
        />
      )}

      {/* 12. STUDENT REVIEWS */}
      {showReviews && (
        <AnimatedView yOffset={16}>
          <TestimonialsSection />
        </AnimatedView>
      )}

      {/* 13. APP DOWNLOAD SECTION */}
      {showAppPromo && (
        <AnimatedView yOffset={16}>
          <MobileAppPromoSection />
        </AnimatedView>
      )}

      {/* 14. FAQ (with support jump card if enabled) */}
      {showSupport && (
        <AnimatedView yOffset={16}>
          <HomepageSupportSection onOpenFaq={scrollToFaq} />
        </AnimatedView>
      )}

      {showFaq && (
        <div ref={faqRef}>
          <AnimatedView yOffset={16}>
            <HomepageFaqSection />
          </AnimatedView>
        </div>
      )}

      {/* 15. FOOTER */}
      {showFooter && (
        <AnimatedView yOffset={16}>
          <HomepageFooterSection />
        </AnimatedView>
      )}
    </div>
  );
});
