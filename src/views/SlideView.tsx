import React, { useMemo, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { useEffectiveCourse } from '../hooks/useEffectiveCourse';
import { TopBar } from '../components/common/TopBar';
import { DocumentViewer } from '../components/media/DocumentViewer';
import { AnimatedView } from '../components/common/AnimatedView';
import { useLearningTimeTracker } from '../hooks/useLearningTimeTracker';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  FileText,
  Clock,
} from 'lucide-react';

export const SlideView: React.FC = () => {
  const { language, t } = useLanguage();
  const {
    selectedSlide,
    selectedClass,
    selectedCourse: rawSelectedCourse,
    courses,
    currentUser,
    toggleCompleteSlide,
    openSlideViewer,
    goBack,
    navigateTo,
    setSelectedCourseId,
    hasActiveCourseAccess,
    isCourseAccessExpired,
    getCourseAccessRecord,
    showToast,
  } = useApp();
  const { effectiveCourse: selectedCourse } = useEffectiveCourse(rawSelectedCourse);

  // Resolve target course ID for authorization
  const targetCourseId = useMemo(() => {
    if (selectedCourse?.id) return selectedCourse.id;
    if (selectedClass?.courseId) return selectedClass.courseId;
    if (selectedClass?.id) {
      for (const c of courses) {
        for (const s of c.subjects || []) {
          for (const cls of s.classes || []) {
            if (cls.id === selectedClass.id) return c.id;
          }
          for (const ch of s.chapters || []) {
            for (const lec of ch.lectures || ch.classes || []) {
              if (lec.id === selectedClass.id) return c.id;
            }
          }
        }
      }
    }
    if (selectedSlide?.id) {
      for (const c of courses) {
        for (const s of c.subjects || []) {
          for (const cls of s.classes || []) {
            if (cls.slide?.id === selectedSlide.id || cls.slides?.some((sl) => sl.id === selectedSlide.id)) return c.id;
          }
          for (const ch of s.chapters || []) {
            for (const lec of ch.lectures || ch.classes || []) {
              if (lec.slide?.id === selectedSlide.id || lec.slides?.some((sl) => sl.id === selectedSlide.id)) return c.id;
            }
          }
        }
      }
    }
    return null;
  }, [selectedCourse?.id, selectedClass?.id, selectedSlide?.id, courses]);

  const isUserAdmin = Boolean(
    currentUser && (
      currentUser.role === 'admin' ||
      currentUser.role === 'super_admin' ||
      currentUser.adminRole === 'admin' ||
      currentUser.adminRole === 'super_admin' ||
      (currentUser as any).role === 'super_admin'
    )
  );

  const isDemoAccess = Boolean(selectedClass?.isDemo || selectedCourse?.isDemo);
  const hasAccess = targetCourseId ? (isUserAdmin || isDemoAccess || hasActiveCourseAccess(targetCourseId)) : false;
  const isAccessExpired = targetCourseId ? (isUserAdmin ? false : isCourseAccessExpired(targetCourseId)) : false;
  const accessRecord = targetCourseId ? getCourseAccessRecord(targetCourseId) : null;

  // Real Learning Time Tracker: tracks active slide reading duration
  useLearningTimeTracker({
    userId: currentUser?.uid || currentUser?.id,
    type: 'slide',
    isActive: Boolean(selectedSlide && (isUserAdmin || isDemoAccess || (hasAccess && !isAccessExpired))),
    courseId: targetCourseId || undefined,
    itemId: selectedSlide?.id,
  });

  useEffect(() => {
    if (targetCourseId && !isUserAdmin && !isDemoAccess) {
      if (!hasAccess || isAccessExpired) {
        showToast(
          isAccessExpired
            ? (language === 'bn' ? 'অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে।' : 'Course access has expired.')
            : (language === 'bn' ? 'স্লাইড দেখতে সক্রিয় অ্যাক্সেস প্রয়োজন।' : 'Active access is required to view this slide.'),
          'error'
        );
      }
    }
  }, [targetCourseId, hasAccess, isAccessExpired, isDemoAccess, isUserAdmin, language, showToast]);

  // Strict Authorization & Expiry Guard for all non-admin users
  if (!isUserAdmin && targetCourseId && !isDemoAccess && (!hasAccess || isAccessExpired)) {
    return (
      <div id="slide-access-denied-view" className="min-h-screen pb-24 transition-colors">
        <TopBar title={language === 'bn' ? 'অ্যাক্সেস অস্বীকৃত' : 'Access Denied'} showBack onBack={goBack} showSearch={false} />
        <main className="max-w-md mx-auto px-4 pt-12 text-center space-y-4">
          <AnimatedView className="space-y-4">
          <div className="w-16 h-16 rounded-3xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center mx-auto shadow-lg">
            <Clock className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-heading)]">
              {isAccessExpired
                ? (language === 'bn' ? 'কোর্স অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে' : 'Course Access Has Expired')
                : (language === 'bn' ? 'স্লাইড দেখতে সক্রিয় অ্যাক্সেস প্রয়োজন' : 'You do not have access to this slide')}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {isAccessExpired
                ? (language === 'bn'
                    ? `অ্যাডমিন প্যানেল থেকে নির্ধারিত আপনার এই কোর্সের অ্যাক্সেসের মেয়াদ ${accessRecord?.expiresAt ? new Date(accessRecord.expiresAt).toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }) : ''} শেষ হয়ে গেছে। অনুগ্রহ করে মেয়াদ বৃদ্ধি বা রিনিউ করুন।`
                    : `Your access to this course expired on ${accessRecord?.expiresAt ? new Date(accessRecord.expiresAt).toLocaleDateString() : 'a previous date'}. Please contact admin or renew your access.`)
                : (language === 'bn'
                    ? 'স্লাইড ও ডকুমেন্টস দেখতে অনুগ্রহ করে এই কোর্সে এনরোল করুন।'
                    : 'Please enroll in this course to view slide notes.')}
            </p>
          </div>
          <div className="pt-3 flex flex-col gap-2.5">
            <button
              onClick={() => {
                if (targetCourseId) setSelectedCourseId(targetCourseId);
                navigateTo('course_details');
              }}
              className="w-full py-3 rounded-2xl btn-nexora-primary text-white text-xs font-bold shadow-md cursor-pointer"
            >
              {language === 'bn' ? 'কোর্স বিবরণীতে ফিরে যান' : 'Back to Course Details'}
            </button>
            <button
              onClick={goBack}
              className="w-full py-3 rounded-2xl btn-nexora-secondary text-xs font-medium cursor-pointer"
            >
              {language === 'bn' ? 'আগের পেজে যান' : 'Go Back'}
            </button>
          </div>
          </AnimatedView>
        </main>
      </div>
    );
  }

  if (!selectedSlide) {
    return (
      <div className="p-6 text-center">
        <p className="text-sm text-slate-500">Slide not selected.</p>
        <button
          onClick={goBack}
          className="mt-3 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold"
        >
          Go Back
        </button>
      </div>
    );
  }

  const slideTitle = language === 'bn' ? selectedSlide.titleBn : selectedSlide.title;
  const isCompleted = currentUser?.completedSlideIds.includes(selectedSlide.id);

  // Previous & Next slide navigation in same class
  const classSlides = selectedClass?.slides || [];
  const currentIndex = classSlides.findIndex((s) => s.id === selectedSlide.id);
  const prevSlide = currentIndex > 0 ? classSlides[currentIndex - 1] : null;
  const nextSlide = currentIndex >= 0 && currentIndex < classSlides.length - 1 ? classSlides[currentIndex + 1] : null;

  return (
    <div id="slide-viewer-screen" className="min-h-screen pb-24">
      <TopBar title={slideTitle} showBack onBack={goBack} showSearch={false} />

      <main className="max-w-2xl mx-auto px-4 pt-3 space-y-4">
        {/* Document Viewer Frame */}
        <AnimatedView>
          <DocumentViewer slide={selectedSlide} />
        </AnimatedView>

        {/* Slide Action Bar: Mark Completed + Next/Prev Navigation */}
        <AnimatedView>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-4 rounded-3xl glass-panel shadow-md">
          <button
            id="toggle-complete-slide-btn"
            onClick={() => toggleCompleteSlide(selectedSlide.id, targetCourseId, selectedClass?.chapterId, selectedClass?.id)}
            data-glow={isCompleted ? 'emerald' : 'brand'}
            data-glow-level={2}
            className={`px-4 py-2.5 rounded-2xl font-semibold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all button-text glow-control ${
              isCompleted
                ? 'bg-[var(--success-base)] text-white'
                : 'btn-nexora-primary'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{isCompleted ? t('markedCompleted') : t('markSlideComplete')}</span>
          </button>

          <div className="flex items-center justify-between sm:justify-end gap-2">
            <button
              id="prev-slide-btn"
              disabled={!prevSlide}
              onClick={() => prevSlide && openSlideViewer(prevSlide, selectedClass || undefined)}
              className="flex-1 sm:flex-initial px-3 py-2 rounded-xl glass-pill disabled:opacity-40 text-[var(--text-secondary)] font-semibold text-xs flex items-center justify-center gap-1 active:scale-95 transition-all button-text"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>{t('prevSlide')}</span>
            </button>

            <button
              id="next-slide-btn"
              disabled={!nextSlide}
              onClick={() => nextSlide && openSlideViewer(nextSlide, selectedClass || undefined)}
              className="flex-1 sm:flex-initial px-3 py-2 rounded-xl glass-pill disabled:opacity-40 text-[var(--text-secondary)] font-semibold text-xs flex items-center justify-center gap-1 active:scale-95 transition-all button-text"
            >
              <span>{t('nextSlide')}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
        </AnimatedView>

        {/* Back to Class button */}
        <AnimatedView>
        <button
          onClick={goBack}
          className="w-full py-3 rounded-2xl glass-panel text-[var(--text-secondary)] font-semibold text-xs flex items-center justify-center gap-2 hover:text-[var(--brand-primary)] active:scale-98 transition-all button-text cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('backToClass')}</span>
        </button>
        </AnimatedView>
      </main>
    </div>
  );
};
