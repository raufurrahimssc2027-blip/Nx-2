import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { useEffectiveCourse } from '../hooks/useEffectiveCourse';
import { TopBar } from '../components/common/TopBar';
import { SourceBadge } from '../components/common/SourceBadge';
import { getDirectImageUrl, DEFAULT_COURSE_THUMBNAIL } from '../lib/mediaUtils';
import { AnimatedView, AnimatedExpandCollapse } from '../components/common/AnimatedView';
import { ThumbnailImage } from '../components/common/ThumbnailImage';
import { resolveCourseCategoryDisplay } from '../lib/categoryService';
import { getCourseAssignedInstructors } from '../lib/platformService';
import { CircularDriveAvatar } from '../components/common/CircularDriveAvatar';
import { getChapterSerialNumber, sortChaptersByOrder } from '../lib/chapterOrderUtils';
import { resolveCoursePricing, resolvePreBookingState, formatCurrencyAmount } from '../lib/coursePricing';
import { CoursePreBookingBanner } from '../components/common/CoursePreBookingBanner';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { validateCouponForCourse, calculateDiscount } from '../lib/firestoreUtils';
import { getCachedViewDataSync, setCachedViewData } from '../lib/appViewCache';
import { ClassItem, Coupon } from '../types';
import { buildCourseShareUrl, shareCatalogLink } from '../lib/courseShareLinks';

import {
  BookOpen,
  Clock,
  Layers,
  CheckCircle2,
  Lock,
  Play,
  FileText,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  User,
  ShieldCheck,
  Share2,
  Users,
  RotateCcw,
  Calendar,
  PlayCircle,
  Sparkles,
  Info,
  ExternalLink,
  Tag,
  Copy,
  Check,
  Ticket,
} from 'lucide-react';
import { RoutineViewerModal } from '../components/routine/RoutineViewerModal';

export const CourseDetailsView: React.FC = () => {
  const { language, t } = useLanguage();
  const {
    selectedCourse: rawSelectedCourse,
    categories,
    platforms,
    instructors,
    currentUser,
    openEnrollmentModal,
    openLearnCourse,
    openClassPlayer,
    openSlideViewer,
    openPlatformDetails,
    openInstructorProfile,
    goBack,
    showToast,
    getCourseEnrollmentCount,
    isCourseAccessExpired,
    getCourseAccessRecord,
    hasActiveCourseAccess,
    isCourseAccessLoading,
    selectedChapterTargetId,
    clearChapterTarget,
  } = useApp();
  const { effectiveCourse: selectedCourse } = useEffectiveCourse(rawSelectedCourse);

  const assignedPlatform = useMemo(() => {
    if (!selectedCourse?.platformId) return null;
    return platforms.find((p) => p.id === selectedCourse.platformId && p.isActive) || null;
  }, [platforms, selectedCourse?.platformId]);

  const assignedPlatformInstructors = useMemo(() => {
    return getCourseAssignedInstructors(selectedCourse, instructors, { activeOnly: true });
  }, [selectedCourse, instructors]);

  const [activeContentTab, setActiveContentTab] = useState<'syllabus' | 'demo'>('syllabus');
  const [expandedSubjects, setExpandedSubjects] = useState<Record<string, boolean>>({
    sub_phy_1st: true,
    sub_web_core: true,
  });
  const [isRoutineModalOpen, setIsRoutineModalOpen] = useState(false);

  // Active coupons for course offer banner
  const [activeCoupons, setActiveCoupons] = useState<Coupon[]>(
    () => getCachedViewDataSync<Coupon[]>('pub:activeCoupons') ?? []
  );
  const [copiedCouponCode, setCopiedCouponCode] = useState<string | null>(null);
  const copyFeedbackTimerRef = useRef<number | null>(null);

  // Dynamically extract and scope Demo Chapters and Lectures strictly belonging to this Course
  const demoData = useMemo(() => {
    if (!selectedCourse || !selectedCourse.subjects) {
      return { chapters: [], totalCount: 0 };
    }

    const result: Array<{
      id: string;
      title: string;
      titleBn?: string;
      subjectId: string;
      subjectTitle: string;
      subjectTitleBn?: string;
      lectures: ClassItem[];
    }> = [];

    let count = 0;

    for (const subject of selectedCourse.subjects) {
      const subTitle = subject.title || subject.titleBn || '';
      const subTitleBn = subject.titleBn || subject.title || '';

      // 1. Check chapters inside subject
      if (subject.chapters && subject.chapters.length > 0) {
        for (const chapter of sortChaptersByOrder(subject.chapters)) {
          const chapTitle = chapter.title || chapter.titleBn || '';
          const chapTitleBn = chapter.titleBn || chapter.title || '';
          const rawLectures = chapter.lectures || chapter.classes || [];
          const isChapDemo = Boolean((chapter as any).isDemo || selectedCourse.isDemo);

          // Filter only demo lectures
          const demoLectures = rawLectures.filter((l) => Boolean(l.isDemo || isChapDemo));

          if (demoLectures.length > 0) {
            result.push({
              id: chapter.id,
              title: chapTitle,
              titleBn: chapTitleBn,
              subjectId: subject.id,
              subjectTitle: subTitle,
              subjectTitleBn: subTitleBn,
              lectures: demoLectures,
            });
            count += demoLectures.length;
          }
        }
      }

      // 2. Direct classes in subject (if not belonging to a chapter)
      if (subject.classes && subject.classes.length > 0) {
        const directClasses = subject.classes.filter(
          (cls) => !cls.chapterId || !subject.chapters?.some((ch) => ch.id === cls.chapterId)
        );
        const demoDirect = directClasses.filter((l) => Boolean(l.isDemo || selectedCourse.isDemo));

        if (demoDirect.length > 0) {
          result.push({
            id: `sub_direct_${subject.id}`,
            title: subTitle,
            titleBn: subTitleBn,
            subjectId: subject.id,
            subjectTitle: subTitle,
            subjectTitleBn: subTitleBn,
            lectures: demoDirect,
          });
          count += demoDirect.length;
        }
      }
    }

    return { chapters: result, totalCount: count };
  }, [selectedCourse]);

  // Smart expandable course description state
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState<boolean>(false);
  const [isLongDescription, setIsLongDescription] = useState<boolean>(false);
  const descriptionContentRef = useRef<HTMLDivElement>(null);
  const descriptionCardRef = useRef<HTMLDivElement>(null);

  const description = selectedCourse
    ? (language === 'bn'
        ? (selectedCourse.descriptionBn || selectedCourse.description)
        : (selectedCourse.description || selectedCourse.descriptionBn))
    : '';

  // Reset expansion and copy state when course selection changes
  useEffect(() => {
    setIsDescriptionExpanded(false);
    setCopiedCouponCode(null);
  }, [selectedCourse?.id]);

  // Cleanup copy feedback timer on unmount
  useEffect(() => {
    return () => {
      if (copyFeedbackTimerRef.current !== null) {
        window.clearTimeout(copyFeedbackTimerRef.current);
      }
    };
  }, []);

  // Fetch active coupons for the selected paid course (cached + resilient on quota/offline)
  useEffect(() => {
    if (!selectedCourse?.id || selectedCourse.isFree || selectedCourse.isDemo) return;
    let cancelled = false;

    const loadCoupons = async () => {
      try {
        const snap = await getDocs(query(collection(db, 'coupons'), where('active', '==', true)));
        if (cancelled) return;
        const parsed: Coupon[] = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          parsed.push({
            id: docSnap.id,
            code: String(data.code || docSnap.id).trim().toUpperCase(),
            discountType: 'percentage',
            discountValue: typeof data.discountValue === 'number' ? data.discountValue : 0,
            applicableCourseIds: Array.isArray(data.applicableCourseIds) ? data.applicableCourseIds : [],
            appliesToAllCourses:
              data.appliesToAllCourses !== undefined ? Boolean(data.appliesToAllCourses) : true,
            active: data.active !== undefined ? Boolean(data.active) : true,
            usageLimit: typeof data.usageLimit === 'number' ? data.usageLimit : null,
            usedCount: typeof data.usedCount === 'number' ? data.usedCount : 0,
            expiresAt: data.expiresAt || null,
            createdAt: data.createdAt?.toDate
              ? data.createdAt.toDate().toISOString()
              : data.createdAt || undefined,
            updatedAt: data.updatedAt?.toDate
              ? data.updatedAt.toDate().toISOString()
              : data.updatedAt || undefined,
            createdBy: data.createdBy || undefined,
          });
        });
        setActiveCoupons(parsed);
        setCachedViewData('pub:activeCoupons', parsed);
      } catch (err) {
        console.warn('[CourseDetailsView coupons fetch skipped]:', err);
      }
    };

    void loadCoupons();
    return () => {
      cancelled = true;
    };
  }, [selectedCourse?.id, selectedCourse?.isFree, selectedCourse?.isDemo]);

  // Coupons valid specifically for the current course, highest discount first
  const applicableCoupons = useMemo(() => {
    if (!selectedCourse?.id) return [];
    return activeCoupons
      .filter((c) => c.discountValue > 0 && validateCouponForCourse(c, selectedCourse.id).isValid)
      .sort((a, b) => b.discountValue - a.discountValue);
  }, [activeCoupons, selectedCourse?.id]);

  // Deep Link Auto-expansion & Scroll for target chapter
  useEffect(() => {
    if (!selectedChapterTargetId || !selectedCourse?.subjects) return;

    let targetSubjectId: string | null = null;
    for (const sub of selectedCourse.subjects) {
      if (sub.chapters && sub.chapters.some((ch) => ch.id === selectedChapterTargetId)) {
        targetSubjectId = sub.id;
        break;
      }
    }

    if (targetSubjectId) {
      setActiveContentTab('syllabus');
      setExpandedSubjects((prev) => ({ ...prev, [targetSubjectId!]: true }));

      const timer = setTimeout(() => {
        const el = document.getElementById(`chap_${selectedChapterTargetId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.add('ring-2', 'ring-blue-500', 'rounded-2xl');
          setTimeout(() => {
            el.classList.remove('ring-2', 'ring-blue-500');
          }, 3000);
        }
        clearChapterTarget();
      }, 400);

      return () => clearTimeout(timer);
    }
  }, [selectedChapterTargetId, selectedCourse, clearChapterTarget]);

  // Determine if description requires Show More / Show Less truncation
  useEffect(() => {
    if (!description) {
      setIsLongDescription(false);
      return;
    }
    const trimmed = description.trim();
    const lineCount = trimmed.split('\n').filter(Boolean).length;
    if (trimmed.length > 220 || lineCount > 4) {
      setIsLongDescription(true);
      return;
    }
    if (descriptionContentRef.current) {
      const scrollH = descriptionContentRef.current.scrollHeight;
      setIsLongDescription(scrollH > 125);
    } else {
      setIsLongDescription(trimmed.length > 180 || lineCount > 3);
    }
  }, [description]);

  if (!selectedCourse) {
    return (
      <div className="min-h-screen app-canvas pb-28">
        <TopBar
          title={language === 'bn' ? 'কোর্স বিস্তারিত' : 'Course Details'}
          showBack
          onBack={goBack}
          showSearch={false}
        />
        <div className="max-w-md mx-auto px-4 pt-20 text-center space-y-3">
          <div className="w-10 h-10 border-2 border-[var(--brand-primary)] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-[var(--text-secondary)]">
            {language === 'bn' ? 'কোর্সের তথ্য লোড হচ্ছে...' : 'Loading course details...'}
          </p>
        </div>
      </div>
    );
  }

  const title = language === 'bn' ? selectedCourse.titleBn : selectedCourse.title;
  const shortDescription = language === 'bn' ? (selectedCourse.shortDescriptionBn || selectedCourse.shortDescription) : (selectedCourse.shortDescription || selectedCourse.shortDescriptionBn);
  const resolvedCategory = resolveCourseCategoryDisplay(selectedCourse, categories, language);
  const category =
    resolvedCategory.allLabels.length > 0
      ? resolvedCategory.allLabels.join(', ')
      : resolvedCategory.combined;

  const isUserAdmin = Boolean(
    currentUser && (
      currentUser.role === 'admin' ||
      currentUser.role === 'super_admin' ||
      currentUser.adminRole === 'admin' ||
      currentUser.adminRole === 'super_admin' ||
      (currentUser as any).role === 'super_admin'
    )
  );

  const isAccessExpired = isUserAdmin ? false : isCourseAccessExpired(selectedCourse.id);
  const courseAccessRecord = getCourseAccessRecord(selectedCourse.id);
  const isEnrolled = isUserAdmin || hasActiveCourseAccess(selectedCourse.id);
  const coursePricing = resolveCoursePricing(selectedCourse);
  const isDemoCourse = Boolean(selectedCourse.isDemo);
  const isFreeDisplay = coursePricing.isFree || isDemoCourse;
  const effectivePrice = isFreeDisplay ? 0 : coursePricing.effectivePrice;
  const preBooking = resolvePreBookingState(selectedCourse, Date.now(), language);
  const isPreBookingOpen = preBooking.status === 'active' || preBooking.status === 'no_deadline';
  const displayedEnrollment = getCourseEnrollmentCount(selectedCourse.id, false, selectedCourse);

  const toggleSubjectAccordion = (subId: string) => {
    setExpandedSubjects((prev) => ({ ...prev, [subId]: !prev[subId] }));
  };

  const handleShare = async () => {
    if (!selectedCourse) return;
    const shareUrl = buildCourseShareUrl(selectedCourse.id);
    const titleText = language === 'bn' ? selectedCourse.titleBn || selectedCourse.title : selectedCourse.title;
    await shareCatalogLink({
      title: titleText,
      text: `Nexora Education: ${titleText}`,
      url: shareUrl,
      onResult: (status) => {
        if (status === 'copied') {
          showToast(language === 'bn' ? 'কোর্সের ডাইরেক্ট লিংক কপি করা হয়েছে' : 'Course direct link copied', 'success');
        } else if (status === 'shared') {
          showToast(language === 'bn' ? 'কোর্সটি সফলভাবে শেয়ার করা হয়েছে' : 'Course shared successfully', 'success');
        }
      },
    });
  };

  const handleCopyCoupon = async (code: string) => {
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) return;

    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(cleanCode);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = cleanCode;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    setCopiedCouponCode(cleanCode);
    if (copyFeedbackTimerRef.current !== null) {
      window.clearTimeout(copyFeedbackTimerRef.current);
    }
    copyFeedbackTimerRef.current = window.setTimeout(() => {
      setCopiedCouponCode((prev) => (prev === cleanCode ? null : prev));
    }, 2200);

    showToast(
      language === 'bn'
        ? `${cleanCode} কুপন কোড কপি করা হয়েছে`
        : `Coupon ${cleanCode} copied`,
      copied ? 'success' : 'info'
    );
  };

  return (
    <div id="course-details-screen" className="min-h-screen app-canvas pb-32 transition-colors">
      <TopBar title={title} showBack onBack={goBack} showSearch={false} />

      <main className="max-w-2xl mx-auto px-4 pt-4 space-y-4">
        {/* Course Hero Banner Image */}
        <AnimatedView
          glow={isAccessExpired ? 'red' : selectedCourse.isFeatured ? 'gold' : isEnrolled ? 'emerald' : 'blue'}
          glowSecondary={isAccessExpired ? undefined : selectedCourse.isFeatured ? 'blue' : isEnrolled ? 'blue' : undefined}
          glowIntensity="soft"
        >
        <div className="relative aspect-video w-full rounded-3xl overflow-hidden shadow-lg bg-[var(--bg-secondary)] dark:bg-[#0B1B33] border border-slate-200/80 dark:border-white/10 card-ambient-glow">
          <ThumbnailImage
            src={getDirectImageUrl(selectedCourse.thumbnail, DEFAULT_COURSE_THUMBNAIL, 960)}
            alt={title}
            priority
            width={960}
            height={540}
            className="w-full h-full object-cover"
          />

          <div className="absolute top-3 left-3 flex items-center gap-2 flex-wrap">
            <span className="px-3 py-1 rounded-xl text-xs font-bold bg-slate-950/80 backdrop-blur-md text-white border border-white/15 shadow-sm">
              {category}
            </span>
            <span className="px-2.5 py-1 rounded-xl text-xs font-semibold bg-emerald-950/80 backdrop-blur-md text-emerald-300 border border-emerald-500/30 shadow-sm flex items-center gap-1.5 font-mixed">
              <Users className="w-3.5 h-3.5 text-emerald-400" />
              <span>{displayedEnrollment} {t('studentsEnrolledBadge')}</span>
            </span>
          </div>

          <button
            onClick={handleShare}
            className="absolute top-3 right-3 p-2.5 rounded-xl bg-slate-950/80 backdrop-blur-md text-white hover:bg-slate-900 active:scale-95 transition-all cursor-pointer shadow-sm border border-white/15"
            aria-label="Share"
          >
            <Share2 className="w-4 h-4" />
          </button>
        </div>
        </AnimatedView>

        {/* Access Expired Notification Banner */}
        {isAccessExpired && (
          <AnimatedView>
          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 shadow-xs">
            <Clock className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-xs font-bold text-amber-700 dark:text-amber-400">
                {language === 'bn' ? 'কোর্স অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে (Access Expired)' : 'Course Access Expired'}
              </p>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                {language === 'bn'
                  ? `অ্যাডমিন প্যানেল থেকে নির্ধারিত আপনার এই কোর্সের মেয়াদ ${courseAccessRecord?.expiresAt ? new Date(courseAccessRecord.expiresAt).toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }) : ''}-এ শেষ হয়েছে। কোর্স কনটেন্ট পুনরায় দেখতে দয়া করে আবার এনরোল করুন।`
                  : `Your course access expired on ${courseAccessRecord?.expiresAt ? new Date(courseAccessRecord.expiresAt).toLocaleDateString() : 'a previous date'}. Please re-enroll to regain access.`}
              </p>
            </div>
          </div>
          </AnimatedView>
        )}

        {/* Title, Category & Price */}
        <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel space-y-3">
          {assignedPlatform && (
            <button
              type="button"
              onClick={() => openPlatformDetails(assignedPlatform.id)}
              className="group min-h-[40px] inline-flex items-center gap-2.5 pr-3 pl-1.5 py-1.5 rounded-full bg-blue-500/8 hover:bg-blue-500/15 border border-blue-500/20 hover:border-blue-500/40 transition-all cursor-pointer"
            >
              <CircularDriveAvatar
                src={assignedPlatform.thumbnailUrl}
                name={assignedPlatform.name}
                variant="platform"
                sizePx={160}
                sizeClass="w-7 h-7"
                textSizeClass="text-[10px]"
              />
              <span className="text-xs font-bold text-blue-700 dark:text-blue-300 group-hover:underline truncate max-w-[220px]">
                {assignedPlatform.name}
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-blue-500/80 group-hover:translate-x-0.5 transition-transform shrink-0" />
            </button>
          )}

          <h1 className="nx-h1 app-heading">
            {title}
          </h1>

          <p className="nx-body text-[var(--text-secondary)] bengali-desc">
            {shortDescription}
          </p>

          {/* Pricing Row */}
          <div className="pt-4 border-t border-[var(--border-color)] flex items-center justify-between gap-3 flex-wrap">
            <div>
              <span className="nx-meta block font-medium text-[var(--text-secondary)]">
                {language === 'bn' ? 'কোর্স ফি (Fee):' : 'Course Fee:'}
              </span>
              <div className="flex items-center gap-2 font-inter tabular-nums flex-wrap mt-0.5">
                {isFreeDisplay ? (
                  <>
                    <span className="text-2xl font-bold text-[var(--brand-primary)]">
                      {language === 'bn' ? 'ফ্রি' : 'Free'}
                    </span>
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      {coursePricing.currency}0
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                      FREE
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-2xl font-bold text-[var(--brand-primary)]">
                      {coursePricing.displayPrice}
                    </span>
                    {coursePricing.hasDiscount && (
                      <span className="text-xs sm:text-sm text-[var(--text-muted)] line-through font-medium">
                        {coursePricing.displayOriginalPrice}
                      </span>
                    )}
                    {coursePricing.discountBadgeLabel && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#10b981] text-slate-950">
                        {coursePricing.discountBadgeLabel}
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>

            {isEnrolled ? (
              <div className="flex items-center gap-2 flex-wrap">
                <div className="px-4 py-2 rounded-2xl bg-[var(--success-soft)] text-[var(--success-text)] font-semibold text-xs border border-[var(--success-border)] flex items-center gap-1.5 shadow-2xs">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isDemoCourse ? (language === 'bn' ? 'ফ্রি ডেমো' : 'Free Demo') : t('statusEnrolled')}</span>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                {demoData.totalCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveContentTab('demo');
                      const firstDemo = demoData.chapters[0]?.lectures[0];
                      if (firstDemo) {
                        openClassPlayer(firstDemo.id, selectedCourse.id);
                      }
                    }}
                    className="px-3.5 py-2.5 rounded-2xl bg-[var(--brand-soft)] hover:bg-[var(--brand-soft-hover)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/30 font-bold text-xs shadow-xs active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <PlayCircle className="w-4 h-4" />
                    <span>{language === 'bn' ? 'ফ্রি ডেমো দেখুন' : 'Watch Free Demo'}</span>
                  </button>
                )}
                <button
                  id="details-enroll-action-btn"
                  onClick={() => openEnrollmentModal(selectedCourse)}
                  className="px-5 py-2.5 sm:py-3 rounded-2xl btn-nexora-primary font-semibold text-xs sm:text-sm shadow-md active:scale-95 transition-all flex items-center gap-2 cursor-pointer button-text"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {isPreBookingOpen
                      ? (language === 'bn' ? 'প্রি-বুক করুন' : 'Pre-book Now')
                      : isFreeDisplay
                        ? (language === 'bn' ? 'ফ্রিতে এনরোল করুন' : 'Enroll Free')
                        : t('enrollNow')}
                  </span>
                </button>
              </div>
            )}
          </div>

          {(isUserAdmin || !isEnrolled) && selectedCourse.preBookingEnabled && (
            <CoursePreBookingBanner course={selectedCourse} language={language} showDeadline />
          )}

          {/* Applicable Course Coupon Offer Banner */}
          {!isFreeDisplay && (!isEnrolled || isUserAdmin) && applicableCoupons.length > 0 && (
            <div
              id="course-coupon-offer-banner"
              className="rounded-2xl bg-gradient-to-r from-emerald-500/10 via-teal-500/5 to-emerald-500/10 dark:from-emerald-950/40 dark:via-[#0B2030] dark:to-emerald-950/40 border border-emerald-500/30 p-3.5 space-y-3 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2 px-0.5">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/30">
                    <Ticket className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>{language === 'bn' ? 'কুপন ডিসকাউন্ট অফার' : 'Coupon Discount Offer'}</span>
                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-inter text-[10px] font-extrabold uppercase">
                        {language === 'bn' ? 'স্পেশাল' : 'Special'}
                      </span>
                    </h4>
                    <p className="text-[11px] text-[var(--text-secondary)]">
                      {language === 'bn' ? 'কোড কপি করে এনরোল করার সময় ব্যবহার করুন' : 'Copy code and apply during enrollment'}
                    </p>
                  </div>
                </div>
                {applicableCoupons.length > 1 && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-inter text-[11px] font-bold shrink-0">
                    {applicableCoupons.length} {language === 'bn' ? 'টি কুপন' : 'available'}
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {applicableCoupons.map((coupon) => {
                  const isCopied = copiedCouponCode === coupon.code;
                  const { finalPrice } = calculateDiscount(effectivePrice, coupon.discountValue);
                  const currency = coursePricing.currency || '৳';
                  const formattedFinalPrice = formatCurrencyAmount(finalPrice, currency);

                  return (
                    <div
                      key={coupon.id}
                      className="group relative rounded-xl bg-white/90 dark:bg-[#0B1B2B]/90 border border-emerald-500/25 p-3 flex items-center justify-between gap-3 shadow-2xs hover:border-emerald-500/50 transition-all duration-200"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-mono font-bold text-xs border border-emerald-500/30 tracking-wider">
                            <Ticket className="w-3 h-3 shrink-0 opacity-80" />
                            <span>{coupon.code}</span>
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-inter text-xs font-extrabold tabular-nums">
                            {coupon.discountValue}% OFF
                          </span>
                        </div>

                        <div className="flex items-center gap-2.5 flex-wrap text-[11px] text-[var(--text-secondary)] font-medium tabular-nums">
                          <span>
                            {language === 'bn' ? 'ছাড়ের পর মূল্য:' : 'With coupon:'}{' '}
                            <strong className="text-[var(--text-heading)] font-inter font-bold">
                              {formattedFinalPrice}
                            </strong>
                          </span>
                          {coupon.expiresAt && (
                            <>
                              <span className="opacity-40">•</span>
                              <span className="text-amber-600 dark:text-amber-400">
                                {language === 'bn' ? 'মেয়াদ:' : 'Valid:'}{' '}
                                {new Date(coupon.expiresAt).toLocaleDateString(
                                  language === 'bn' ? 'bn-BD' : 'en-US',
                                  { day: 'numeric', month: 'short' }
                                )}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleCopyCoupon(coupon.code)}
                        aria-label={
                          language === 'bn'
                            ? `${coupon.code} কুপন কোড কপি করুন`
                            : `Copy coupon code ${coupon.code}`
                        }
                        className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold shrink-0 inline-flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shadow-2xs ${
                          isCopied
                            ? 'bg-emerald-600 text-white shadow-emerald-500/20'
                            : 'bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)]'
                        }`}
                      >
                        {isCopied ? (
                          <>
                            <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
                            <span>{language === 'bn' ? 'কপি হয়েছে' : 'Copied'}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 shrink-0" />
                            <span>{language === 'bn' ? 'কপি কোড' : 'Copy'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

        {/* Course Description Section */}
        {description && (
          <div
            ref={descriptionCardRef}
            id="course-description-card"
            className="p-5 rounded-3xl glass-panel space-y-3 transition-all"
          >
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)]">
                <FileText className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-bold text-[var(--text-heading)]">
                {language === 'bn' ? 'কোর্স বিবরণ (Description)' : 'Course Description'}
              </h3>
            </div>

            <div className="relative">
              <div
                ref={descriptionContentRef}
                className={`text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap bengali-desc break-words transition-all duration-300 ease-in-out ${
                  isLongDescription && !isDescriptionExpanded
                    ? 'max-h-[116px] overflow-hidden'
                    : 'max-h-none'
                }`}
              >
                {description}
              </div>

              {/* Bottom fade/gradient mask indication when collapsed */}
              {isLongDescription && !isDescriptionExpanded && (
                <div
                  className="absolute bottom-0 left-0 right-0 h-14 pointer-events-none transition-opacity duration-300 bg-gradient-to-t from-[var(--surface-primary)]/90 via-[var(--surface-primary)]/50 to-transparent dark:from-[var(--surface-primary)]/95 dark:via-[var(--surface-primary)]/60 dark:to-transparent"
                  aria-hidden="true"
                />
              )}
            </div>

            {/* Smart Show More / Show Less Toggle Button */}
            {isLongDescription && (
              <div className="pt-0.5 flex justify-start">
                <button
                  type="button"
                  id="toggle-course-description-btn"
                  onClick={() => {
                    if (isDescriptionExpanded) {
                      setIsDescriptionExpanded(false);
                      // Smooth scroll adjustment so user doesn't jump away
                      if (descriptionCardRef.current) {
                        const rect = descriptionCardRef.current.getBoundingClientRect();
                        if (rect.top < 64) {
                          descriptionCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                        }
                      }
                    } else {
                      setIsDescriptionExpanded(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-primary)] hover:text-[var(--brand-text-emphasis)] active:scale-95 transition-all cursor-pointer group py-1 select-none"
                >
                  <span>
                    {isDescriptionExpanded
                      ? (language === 'bn' ? 'সংক্ষেপ করুন' : 'Show Less')
                      : (language === 'bn' ? 'সম্পূর্ণ বিবরণ দেখুন' : 'Show More')}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-300 ${
                      isDescriptionExpanded ? 'rotate-180' : 'group-hover:translate-y-0.5'
                    }`}
                  />
                </button>
              </div>
            )}
          </div>
        )}
        </div>
        </AnimatedView>

        {/* Course Metrics & Stats Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <AnimatedView staggerIndex={0} className="h-full" glow="brand" glowIntensity="subtle" glowSize="sm">
          <div className="h-full p-3 rounded-2xl glass-panel text-center shadow-2xs">
            <BookOpen className="w-4 h-4 text-[var(--brand-primary)] mx-auto mb-1" />
            <span className="text-sm sm:text-base font-bold font-inter text-[var(--text-heading)] block">
              {selectedCourse.classesCount}
            </span>
            <span className="text-[10px] text-[var(--text-secondary)] font-medium">{t('totalClasses')}</span>
          </div>
          </AnimatedView>

          <AnimatedView staggerIndex={1} className="h-full" glow="sky" glowIntensity="subtle" glowSize="sm">
          <div className="h-full p-3 rounded-2xl glass-panel text-center shadow-2xs">
            <Layers className="w-4 h-4 text-[var(--brand-secondary)] mx-auto mb-1" />
            <span className="text-sm sm:text-base font-bold font-inter text-[var(--text-heading)] block">
              {selectedCourse.slidesCount}
            </span>
            <span className="text-[10px] text-[var(--text-secondary)] font-medium">{t('totalSlides')}</span>
          </div>
          </AnimatedView>

          <AnimatedView staggerIndex={2} className="h-full" glow="purple" glowIntensity="subtle" glowSize="sm">
          <div className="h-full p-3 rounded-2xl glass-panel text-center shadow-2xs">
            <FileText className="w-4 h-4 text-purple-500 mx-auto mb-1" />
            <span className="text-sm sm:text-base font-bold font-inter text-[var(--text-heading)] block">
              {selectedCourse.subjectsCount}
            </span>
            <span className="text-[10px] text-[var(--text-secondary)] font-medium">{t('totalSubjects')}</span>
          </div>
          </AnimatedView>

          <AnimatedView staggerIndex={3} className="h-full" glow="emerald" glowIntensity="subtle" glowSize="sm">
          <div className="h-full p-3 rounded-2xl glass-panel text-center shadow-2xs">
            <Users className="w-4 h-4 text-emerald-500 mx-auto mb-1" />
            <span className="text-sm sm:text-base font-bold font-inter text-emerald-600 dark:text-emerald-400 block">
              {displayedEnrollment}
            </span>
            <span className="text-[10px] text-[var(--text-secondary)] font-medium">{t('enrolledStudentsLabel')}</span>
          </div>
          </AnimatedView>
        </div>

        {/* Course Instructors Section */}
        {(() => {
          if (assignedPlatformInstructors.length > 0) {
            return (
              <AnimatedView>
                <div className="p-4 sm:p-5 rounded-3xl glass-panel space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--brand-primary)] tracking-normal">
                      {language === 'bn' ? 'কোর্স ইন্সট্রাক্টরবৃন্দ' : 'Course Instructors'}
                    </span>
                    <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                      {language === 'bn'
                        ? `${assignedPlatformInstructors.length} জন`
                        : `${assignedPlatformInstructors.length} instructor${assignedPlatformInstructors.length === 1 ? '' : 's'}`}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {assignedPlatformInstructors.map((inst) => (
                      <button
                        key={inst.id}
                        type="button"
                        onClick={() => openInstructorProfile(inst.id)}
                        className="group w-full min-h-[64px] p-3 rounded-2xl bg-[var(--surface-primary)]/75 hover:bg-[var(--brand-soft)] border border-[var(--border-color)] hover:border-[var(--brand-primary)]/40 flex items-center gap-3 text-left transition-all cursor-pointer"
                      >
                        <CircularDriveAvatar
                          src={inst.photoUrl}
                          name={inst.name}
                          variant="instructor"
                          sizePx={240}
                          sizeClass="w-11 h-11"
                          textSizeClass="text-xs"
                        />
                        <div className="min-w-0 flex-1">
                          <h4 className="text-sm font-bold text-[var(--text-heading)] truncate group-hover:text-[var(--brand-text-emphasis)] transition-colors">
                            {inst.name}
                          </h4>
                          <p className="text-xs text-[var(--text-secondary)] truncate">
                            {inst.designation}
                          </p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[var(--text-tertiary)] group-hover:text-[var(--brand-primary)] group-hover:translate-x-0.5 transition-all shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              </AnimatedView>
            );
          }

          const legacyInstName = (selectedCourse.instructorName || selectedCourse.instructor?.name || '').trim();
          if (!legacyInstName) {
            return null;
          }
          const instTitle = (selectedCourse.instructor?.title || '').trim();
          const instAvatar = selectedCourse.instructor?.avatarUrl;

          return (
            <AnimatedView>
            <div className="p-4 sm:p-5 rounded-3xl glass-panel flex items-center gap-3.5">
              {instAvatar ? (
                <img
                  src={instAvatar}
                  alt={legacyInstName}
                  className="w-12 h-12 rounded-2xl object-cover ring-2 ring-[var(--brand-primary)]/40 flex-shrink-0 bg-[var(--surface-secondary)]"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-12 h-12 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center ring-2 ring-[var(--brand-primary)]/20 flex-shrink-0">
                  <User className="w-6 h-6" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <span className="text-[10px] font-semibold text-[var(--brand-primary)] tracking-normal">
                  {t('instructor')}
                </span>
                <h4 className="text-sm sm:text-base font-semibold text-[var(--text-heading)] truncate leading-snug">
                  {legacyInstName}
                </h4>
                {instTitle ? (
                  <p className="text-xs text-[var(--text-secondary)] truncate font-normal">
                    {instTitle}
                  </p>
                ) : null}
              </div>
            </div>
            </AnimatedView>
          );
        })()}

        {/* Course Routine quick button if routine exists */}
        {(selectedCourse.routine?.fileUrl || (selectedCourse.routine?.pages && selectedCourse.routine.pages.length > 0)) && (
          <AnimatedView>
          <div className="p-4 rounded-3xl glass-panel flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center flex-shrink-0">
                <Calendar className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)] truncate">
                  {language === 'bn' ? 'ক্লাস ও পরীক্ষার রুটিন' : 'Class & Exam Routine'}
                </h4>
                <p className="text-[11px] text-[var(--text-secondary)] truncate">
                  {selectedCourse.routine?.title || (language === 'bn' ? 'রুটিন দেখতে ক্লিক করুন' : 'Click to view full routine')}
                </p>
              </div>
            </div>
            <button
              onClick={() => setIsRoutineModalOpen(true)}
              className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-xs active:scale-95 transition-all cursor-pointer flex-shrink-0"
            >
              {language === 'bn' ? 'রুটিন দেখুন' : 'View Routine'}
            </button>
          </div>
          </AnimatedView>
        )}

        {/* Content Navigation Tabs (Syllabus vs Demo) */}
        <AnimatedView className="pt-2">
          <div className="flex items-center gap-2 p-1.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
            <button
              type="button"
              id="course-syllabus-tab-btn"
              onClick={() => setActiveContentTab('syllabus')}
              className={`flex-1 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer ${
                activeContentTab === 'syllabus'
                  ? 'bg-[var(--surface-primary)] text-[var(--text-heading)] shadow-xs border border-[var(--border-color)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <BookOpen className={`w-4 h-4 ${activeContentTab === 'syllabus' ? 'text-[var(--brand-primary)]' : 'text-[var(--text-muted)]'}`} />
              <span>{t('syllabus')}</span>
              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-[var(--surface-secondary)] text-[var(--text-secondary)] font-inter">
                {selectedCourse.classesCount}
              </span>
            </button>

            <button
              type="button"
              id="course-demo-tab-btn"
              onClick={() => setActiveContentTab('demo')}
              className={`flex-1 py-2.5 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer ${
                activeContentTab === 'demo'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <PlayCircle className="w-4 h-4" />
              <span>{language === 'bn' ? 'ডেমো ক্লাস' : 'Demo'}</span>
              <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full font-inter ${
                activeContentTab === 'demo'
                  ? 'bg-white/20 text-[var(--btn-primary-text)]'
                  : demoData.totalCount > 0
                  ? 'bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/30'
                  : 'bg-[var(--surface-secondary)] text-[var(--text-muted)]'
              }`}>
                {demoData.totalCount}
              </span>
            </button>
          </div>
        </AnimatedView>

        {/* TAB 1: SYLLABUS ACCORDION */}
        {activeContentTab === 'syllabus' && (
          <div className="space-y-3 pt-1">
            <AnimatedView>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h3 className="nx-h3 section-heading">
                  {t('syllabus')}
                </h3>
                {demoData.totalCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveContentTab('demo')}
                    className="px-2 py-0.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/25 text-[10px] font-semibold hover:bg-[var(--brand-soft-hover)] transition-all cursor-pointer flex items-center gap-1 font-inter"
                  >
                    <span>{demoData.totalCount} {language === 'bn' ? 'টি ডেমো' : 'Demo'}</span>
                    <ChevronRight className="w-3 h-3" />
                  </button>
                )}
              </div>
              <span className="text-xs text-[var(--text-secondary)] font-medium">
                <span className="font-inter font-semibold">{selectedCourse.subjects.length}</span> {t('totalSubjects')}
              </span>
            </div>
            </AnimatedView>

            {selectedCourse.subjects.length === 0 ? (
              <AnimatedView>
              <div className="p-6 rounded-2xl glass-panel text-center text-xs text-[var(--text-secondary)]">
                {language === 'bn' ? 'সিলেবাস দ্রুত হালনাগাদ করা হচ্ছে।' : 'Syllabus is being updated.'}
              </div>
              </AnimatedView>
            ) : (
              <div className="space-y-3">
                {selectedCourse.subjects.map((subject, sIdx) => {
                  const subTitle = language === 'bn' ? subject.titleBn : subject.title;
                  const isExpanded = expandedSubjects[subject.id] ?? false;

                  return (
                    <AnimatedView key={subject.id} staggerIndex={sIdx}>
                    <div
                      className="rounded-3xl glass-panel overflow-hidden shadow-2xs"
                    >
                      {/* Subject Header Toggle */}
                      <button
                        onClick={() => toggleSubjectAccordion(subject.id)}
                        className="w-full p-4 sm:p-4.5 flex items-center justify-between text-left hover:bg-[var(--surface-secondary)] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 pr-2">
                          <span className="text-[10px] font-semibold text-[var(--brand-primary)] tracking-normal">
                            {language === 'bn' ? `বিষয় ${sIdx + 1}` : `Subject ${sIdx + 1}`}
                          </span>
                          <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)] truncate leading-snug">
                            {subTitle}
                          </h4>
                          <span className="text-[11px] text-[var(--text-secondary)] font-normal">
                            <span className="font-inter font-medium">{subject.classes.length}</span> {t('classesCountSuffix')}
                          </span>
                        </div>
                        {isExpanded ? (
                          <ChevronUp className="w-5 h-5 text-[var(--text-muted)] flex-shrink-0" />
                        ) : (
                          <ChevronDown className="w-5 h-5 text-[var(--text-muted)] flex-shrink-0" />
                        )}
                      </button>

                      {/* Chapters / Classes in Subject */}
                      <AnimatedExpandCollapse isOpen={isExpanded}>
                        <div className="px-4 pb-3 pt-2 border-t border-[var(--border-color)] space-y-3">
                          {subject.chapters && subject.chapters.length > 0 ? (
                            sortChaptersByOrder(subject.chapters).map((chap, chIdx) => {
                              const chapTitle = language === 'bn' ? (chap.titleBn || chap.title) : (chap.title || chap.titleBn);
                              const chapSerial = getChapterSerialNumber(chap, chIdx);
                              const lectures = chap.lectures || chap.classes || [];

                              return (
                                <div id={`chap_${chap.id}`} key={`${chap.id || 'chap'}_${sIdx}_${chIdx}`} className="space-y-1.5 pt-1 transition-all duration-300">
                                  <div className="flex items-center gap-2 py-1 px-2 rounded-lg bg-[var(--surface-secondary)]/60 text-xs font-bold text-[var(--text-heading)]">
                                    <span className="text-[10px] font-mono text-[var(--brand-primary)]">
                                      {sIdx + 1}.{chapSerial}
                                    </span>
                                    <span>{chapTitle}</span>
                                    <span className="text-[10px] font-normal text-[var(--text-secondary)] ml-auto">
                                      {lectures.length} {t('classesCountSuffix')}
                                    </span>
                                  </div>

                                  <div className="divide-y divide-[var(--border-color)] pl-2">
                                    {lectures.map((cls, cIdx) => {
                                      const clsTitle = language === 'bn' ? (cls.titleBn || cls.title) : cls.title;
                                      const isCompleted = currentUser?.completedClassIds.includes(cls.id);
                                      const isLectureLive = Boolean(cls.isLive || cls.liveStatus === 'live');
                                      const isLectureUpcoming = cls.liveStatus === 'upcoming';

                                      return (
                                        <div
                                          key={`${cls.id}_${sIdx}_${chIdx}_${cIdx}`}
                                          className={`py-2.5 flex items-start justify-between gap-3 group rounded-xl px-1.5 transition-all ${
                                            isLectureLive ? 'bg-red-500/10 border border-red-500/25 my-1' : ''
                                          }`}
                                        >
                                          <div className="flex items-start gap-2.5 min-w-0">
                                            <div
                                              className={`w-6 h-6 rounded-lg flex items-center justify-center flex-shrink-0 text-[11px] font-semibold mt-0.5 font-inter ${
                                                isLectureLive
                                                  ? 'bg-red-600 text-white animate-pulse'
                                                  : isCompleted
                                                  ? 'bg-[var(--success-soft)] text-[var(--success-text)] border border-[var(--success-border)]'
                                                  : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                                              }`}
                                            >
                                              {isLectureLive ? '●' : isCompleted ? '✓' : cIdx + 1}
                                            </div>

                                            <div className="min-w-0">
                                              <div className="flex items-center gap-1.5 flex-wrap">
                                                <h5 className={`text-xs font-semibold line-clamp-1 leading-snug ${isLectureLive ? 'text-red-600 dark:text-red-400 font-bold' : 'text-[var(--text-heading)]'}`}>
                                                  {clsTitle}
                                                </h5>
                                                {cls.isDemo && (
                                                  <span className="px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/30 text-[9px] font-bold font-inter shrink-0 uppercase tracking-wider">
                                                    DEMO
                                                  </span>
                                                )}
                                                {isLectureLive && (
                                                  <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-bold animate-pulse font-inter flex items-center gap-1 shadow-xs shrink-0">
                                                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                                                    <span>LIVE</span>
                                                  </span>
                                                )}
                                                {isLectureUpcoming && (
                                                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[9px] font-semibold font-inter shrink-0">
                                                    ⏳ UPCOMING
                                                  </span>
                                                )}
                                              </div>

                                              {(() => {
                                                const realSourcesCount =
                                                  (cls.sources || []).filter((s) => Boolean(s?.url?.trim())).length ||
                                                  (cls.videoUrl?.trim() ? 1 : 0);
                                                const clsSlides = (
                                                  Array.isArray(cls.slides) && cls.slides.length > 0
                                                    ? cls.slides
                                                    : cls.slide
                                                    ? [cls.slide]
                                                    : []
                                                ).filter((s) => Boolean(s?.url?.trim() || s?.slideUrl?.trim()));
                                                return (
                                                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                                    <span className="text-[10px] text-[var(--text-secondary)] font-medium">
                                                      <span className="font-inter">{realSourcesCount}</span> {language === 'bn' ? 'টি উৎস' : realSourcesCount === 1 ? 'source' : 'sources'}
                                                    </span>
                                                    {clsSlides.length > 0 && (
                                                      <>
                                                        <span className="text-[10px] text-[var(--text-muted)]">•</span>
                                                        <button
                                                          type="button"
                                                          onClick={() => openSlideViewer(clsSlides[0], cls)}
                                                          className="text-[10px] text-[var(--brand-primary)] hover:underline font-medium cursor-pointer"
                                                        >
                                                          {clsSlides.length} {language === 'bn' ? 'টি স্লাইড' : clsSlides.length === 1 ? 'Slide' : 'Slides'}
                                                        </button>
                                                      </>
                                                    )}
                                                    {realSourcesCount > 0 && (
                                                      <SourceBadge sourceType={cls.sources?.[0]?.type || cls.sourceType} size="sm" />
                                                    )}
                                                  </div>
                                                );
                                              })()}
                                            </div>
                                          </div>

                                          {/* Play Class or Locked Button */}
                                          {isEnrolled || cls.isDemo ? (
                                            <button
                                              id={`play-class-btn-${cls.id}`}
                                              onClick={() => openClassPlayer(cls.id, selectedCourse.id)}
                                              className={`p-1.5 rounded-lg active:scale-95 transition-all flex-shrink-0 cursor-pointer shadow-2xs ${
                                                isLectureLive
                                                  ? 'bg-red-600 hover:bg-red-700 text-white animate-pulse'
                                                  : 'bg-[var(--brand-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-[var(--brand-on-primary)]'
                                              }`}
                                              title={isLectureLive ? (language === 'bn' ? 'লাইভ ক্লাসে জয়েন করুন' : 'Join Live Lecture') : (cls.isDemo ? 'Watch Demo' : 'Play Lecture')}
                                            >
                                              <Play className="w-3 h-3 fill-current" />
                                            </button>
                                          ) : (
                                            <div className="p-1.5 rounded-lg bg-[var(--surface-secondary)] text-[var(--text-disabled)] border border-[var(--border-subtle)] flex-shrink-0" title={t('accessRequired')}>
                                              <Lock className="w-3 h-3" />
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })
                          ) : (
                            <div className="divide-y divide-[var(--border-color)]">
                              {subject.classes.map((cls, cIdx) => {
                                const clsTitle = language === 'bn' ? (cls.titleBn || cls.title) : cls.title;
                                const isCompleted = currentUser?.completedClassIds.includes(cls.id);
                                const isLectureLive = Boolean(cls.isLive || cls.liveStatus === 'live');
                                const isLectureUpcoming = cls.liveStatus === 'upcoming';

                                return (
                                  <div
                                    key={`${cls.id}_sub_${sIdx}_${cIdx}`}
                                    className={`py-3 flex items-start justify-between gap-3 group rounded-xl px-2 transition-all ${
                                      isLectureLive ? 'bg-red-500/10 border border-red-500/25 my-1' : ''
                                    }`}
                                  >
                                    <div className="flex items-start gap-3 min-w-0">
                                      <div
                                        className={`w-7 h-7 rounded-xl flex items-center justify-center flex-shrink-0 text-xs font-semibold mt-0.5 font-inter ${
                                          isLectureLive
                                            ? 'bg-red-600 text-white animate-pulse'
                                            : isCompleted
                                            ? 'bg-[var(--success-soft)] text-[var(--success-text)] border border-[var(--success-border)]'
                                            : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                                        }`}
                                      >
                                        {isLectureLive ? '●' : isCompleted ? '✓' : cIdx + 1}
                                      </div>

                                      <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <h5 className={`text-xs font-semibold line-clamp-1 leading-snug ${isLectureLive ? 'text-red-600 dark:text-red-400 font-bold' : 'text-[var(--text-heading)]'}`}>
                                            {clsTitle}
                                          </h5>
                                          {cls.isDemo && (
                                            <span className="px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/30 text-[9px] font-bold font-inter shrink-0 uppercase tracking-wider">
                                              DEMO
                                            </span>
                                          )}
                                          {isLectureLive && (
                                            <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-bold animate-pulse font-inter flex items-center gap-1 shadow-xs shrink-0">
                                              <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                                              <span>LIVE</span>
                                            </span>
                                          )}
                                          {isLectureUpcoming && (
                                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[9px] font-semibold font-inter shrink-0">
                                              ⏳ UPCOMING
                                            </span>
                                          )}
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2 mt-1">
                                          <span className="text-[10px] text-[var(--text-secondary)] font-medium">
                                            <span className="font-inter">{cls.sources?.length || 1}</span> {language === 'bn' ? 'টি উৎস' : 'sources'}
                                          </span>
                                          {(cls.slide || cls.slides?.[0]) && (
                                            <>
                                              <span className="text-[10px] text-[var(--text-muted)]">•</span>
                                              <button
                                                type="button"
                                                onClick={() => openSlideViewer(cls.slide || cls.slides![0], cls)}
                                                className="text-[10px] text-[var(--brand-primary)] hover:underline font-medium cursor-pointer"
                                              >
                                                1 {language === 'bn' ? 'টি স্লাইড' : 'Slide'}
                                              </button>
                                            </>
                                          )}
                                          <SourceBadge sourceType={cls.sources?.[0]?.type || cls.sourceType} size="sm" />
                                        </div>
                                      </div>
                                    </div>

                                    {/* Play Class or Locked Button */}
                                    {isEnrolled || cls.isDemo ? (
                                      <button
                                        id={`play-class-btn-${cls.id}`}
                                        onClick={() => openClassPlayer(cls.id, selectedCourse.id)}
                                        className={`p-2 rounded-xl active:scale-95 transition-all flex-shrink-0 cursor-pointer shadow-2xs ${
                                          isLectureLive
                                            ? 'bg-red-600 hover:bg-red-700 text-white animate-pulse'
                                            : 'bg-[var(--brand-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary)] hover:text-[var(--brand-on-primary)]'
                                        }`}
                                        title={isLectureLive ? (language === 'bn' ? 'লাইভ ক্লাসে জয়েন করুন' : 'Join Live Lecture') : (cls.isDemo ? 'Watch Demo' : 'Play Lecture')}
                                      >
                                        <Play className="w-3.5 h-3.5 fill-current" />
                                      </button>
                                    ) : (
                                      <div className="p-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-disabled)] border border-[var(--border-subtle)] flex-shrink-0" title={t('accessRequired')}>
                                        <Lock className="w-3.5 h-3.5" />
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </AnimatedExpandCollapse>
                    </div>
                    </AnimatedView>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: DEDICATED DEMO SECTION (Admin-marked demo content only) */}
        {activeContentTab === 'demo' && (
          <div id="course-demo-section" className="space-y-4 pt-1">
            {/* Demo Header Card */}
            <AnimatedView>
            <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--brand-primary)]/25 bg-[var(--brand-soft)]/50 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center border border-[var(--brand-primary)]/25">
                    <PlayCircle className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-[var(--text-heading)]">
                      {language === 'bn' ? 'ডেমো ক্লাস (Demo)' : 'Demo'}
                    </h3>
                    <p className="text-[10px] sm:text-xs text-[var(--brand-text-emphasis)] font-semibold">
                      {language === 'bn' ? 'অ্যাডমিন কর্তৃক নির্ধারিত ডেমো কনটেন্ট (Admin-marked demo content only)' : 'Admin-marked demo content only'}
                    </p>
                  </div>
                </div>

                <span className="px-2.5 py-1 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/30 text-xs font-bold font-inter shrink-0">
                  {demoData.totalCount} {language === 'bn' ? 'টি ডেমো' : 'Demo'}
                </span>
              </div>

              <p className="text-xs text-[var(--text-secondary)] leading-relaxed pt-1">
                {language === 'bn'
                  ? 'এই কোর্সের ফ্রি ডেমো লেকচারসমূহ। এখানে কোনো এনরোলমেন্ট বা ফি ছাড়াই সরাসরি ক্লিক করে ক্লাসগুলো দেখতে পারবেন।'
                  : 'Free preview demo lectures of this course. You can watch all marked demo lectures directly without any enrollment or fee.'}
              </p>
            </div>
            </AnimatedView>

            {/* Empty State: If no demo lectures marked by admin */}
            {demoData.chapters.length === 0 ? (
              <AnimatedView>
              <div className="p-8 sm:p-10 rounded-3xl glass-panel text-center space-y-3 border border-dashed border-[var(--border-color)]">
                <div className="w-14 h-14 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/25 text-[var(--brand-primary)] flex items-center justify-center mx-auto shadow-sm">
                  <PlayCircle className="w-7 h-7" />
                </div>
                <div className="space-y-1">
                  <h4 className="text-sm sm:text-base font-bold text-[var(--text-heading)]">
                    {language === 'bn' ? 'কোনো ডেমো ক্লাস উপলব্ধ নেই' : 'No demo available'}
                  </h4>
                  <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto leading-relaxed">
                    {language === 'bn'
                      ? 'এই নির্দিষ্ট কোর্সে বর্তমানে কোনো ডেমো লেকচার নির্ধারণ করা হয়নি। সম্পূর্ণ কোর্স দেখতে এনরোল করুন অথবা সিলেবাস ট্যাবটি দেখুন।'
                      : 'No demo lectures have been marked for this course yet. Please enroll or view the syllabus tab to explore the course.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveContentTab('syllabus')}
                  className="mt-2 px-4 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-input)] text-xs font-semibold text-[var(--text-heading)] border border-[var(--border-color)] transition-all cursor-pointer inline-flex items-center gap-1.5"
                >
                  <BookOpen className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                  <span>{language === 'bn' ? 'সম্পূর্ণ সিলেবাস দেখুন' : 'View Full Syllabus'}</span>
                </button>
              </div>
              </AnimatedView>
            ) : (
              /* Demo Chapters & Lectures List strictly scoped to this Course */
              <div className="space-y-3.5">
                {demoData.chapters.map((chap, chapIdx) => {
                  const chapTitle = language === 'bn' ? (chap.titleBn || chap.title) : chap.title;
                  const subTitle = language === 'bn' ? (chap.subjectTitleBn || chap.subjectTitle) : chap.subjectTitle;

                  return (
                    <AnimatedView key={chap.id || `demo_chap_${chapIdx}`} staggerIndex={chapIdx}>
                    <div
                      className="rounded-3xl glass-panel overflow-hidden border border-[var(--brand-primary)]/20 shadow-xs"
                    >
                      {/* Chapter / Subject Header */}
                      <div className="p-3.5 sm:p-4 bg-[var(--surface-secondary)]/70 border-b border-[var(--border-color)] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          {subTitle && (
                            <span className="text-[10px] font-semibold text-[var(--brand-primary)] uppercase tracking-wider block truncate">
                              {subTitle}
                            </span>
                          )}
                          <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] truncate">
                            {chapTitle}
                          </h4>
                        </div>
                        <span className="px-2 py-0.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/25 text-[10px] font-bold font-inter shrink-0">
                          {chap.lectures.length} {language === 'bn' ? 'টি ডেমো ক্লাস' : 'Demo Class'}
                        </span>
                      </div>

                      {/* Demo Lectures in Chapter */}
                      <div className="divide-y divide-[var(--border-color)] p-2 sm:p-2.5">
                        {chap.lectures.map((cls, lIdx) => {
                          const clsTitle = language === 'bn' ? (cls.titleBn || cls.title) : cls.title;
                          const isCompleted = currentUser?.completedClassIds.includes(cls.id);
                          const isLectureLive = Boolean(cls.isLive || cls.liveStatus === 'live');
                          const isLectureUpcoming = cls.liveStatus === 'upcoming';

                          return (
                            <div
                              key={`${cls.id}_demo_${chapIdx}_${lIdx}`}
                              className="py-3 px-2 sm:px-3 flex items-center justify-between gap-3 group rounded-2xl hover:bg-[var(--surface-secondary)]/50 transition-all"
                            >
                              <div className="flex items-start gap-3 min-w-0">
                                <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/30 flex items-center justify-center flex-shrink-0 text-xs font-bold font-inter mt-0.5">
                                  {isLectureLive ? '●' : isCompleted ? '✓' : lIdx + 1}
                                </div>

                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <h5 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)] line-clamp-1 leading-snug">
                                      {clsTitle}
                                    </h5>
                                    <span className="px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/30 text-[9px] font-bold font-inter shrink-0 uppercase tracking-wider">
                                      DEMO
                                    </span>
                                    {isLectureLive && (
                                      <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-bold animate-pulse font-inter flex items-center gap-1 shadow-xs shrink-0">
                                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                                        <span>LIVE</span>
                                      </span>
                                    )}
                                    {isLectureUpcoming && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[9px] font-semibold font-inter shrink-0">
                                        ⏳ UPCOMING
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 mt-1">
                                    <span className="text-[10px] text-[var(--text-secondary)] font-medium">
                                      <span className="font-inter">{cls.sources?.length || 1}</span> {language === 'bn' ? 'টি উৎস' : 'sources'}
                                    </span>
                                    {(cls.slide || cls.slides?.[0]) && (
                                      <>
                                        <span className="text-[10px] text-[var(--text-muted)]">•</span>
                                        <button
                                          type="button"
                                          onClick={() => openSlideViewer(cls.slide || cls.slides![0], cls)}
                                          className="text-[10px] text-[var(--brand-primary)] hover:underline font-medium cursor-pointer"
                                        >
                                          1 {language === 'bn' ? 'টি স্লাইড' : 'Slide'}
                                        </button>
                                      </>
                                    )}
                                    <SourceBadge sourceType={cls.sources?.[0]?.type || cls.sourceType} size="sm" />
                                  </div>
                                </div>
                              </div>

                              {/* Play Demo Button - Triggers direct viewing flow without enrollment prompt */}
                              <button
                                id={`play-demo-btn-${cls.id}`}
                                onClick={() => openClassPlayer(cls.id, selectedCourse.id)}
                                className="px-3 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-bold active:scale-95 transition-all flex items-center gap-1.5 shadow-xs cursor-pointer flex-shrink-0"
                                title={language === 'bn' ? 'ডেমো ক্লাস দেখুন' : 'Watch Demo'}
                              >
                                <Play className="w-3.5 h-3.5 fill-current" />
                                <span className="hidden sm:inline">{language === 'bn' ? 'দেখুন' : 'Watch'}</span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    </AnimatedView>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Floating Bottom Sticky Bar for Enrollment / Continue */}
      <div
        id="course-enrollment-bottom-bar-container"
        className="fixed bottom-[calc(max(env(safe-area-inset-bottom,0px),var(--nexora-safe-bottom,0px))+0.625rem)] sm:bottom-[calc(max(env(safe-area-inset-bottom,0px),var(--nexora-safe-bottom,0px))+1rem)] left-0 right-0 z-30 px-2.5 sm:px-4 pointer-events-none flex justify-center"
      >
        <div className="relative w-full max-w-2xl mx-auto">
          {/* 
            DEDICATED STATIC GLASS BACKGROUND LAYER:
            Exact same implementation as Home BottomNavigation.
            Android WebView / APK compatible: keeps backdrop-filter static, no repaint invalidations, clean blur.
          */}
          <div className="absolute inset-0 rounded-3xl glass-dock pointer-events-none" />

          {/* Interactive Bar Content */}
          <div className="pointer-events-auto relative z-10 p-3 sm:p-3.5 flex items-center justify-between gap-2 sm:gap-4">
            <div className="min-w-0 flex-1">
              <span className="text-[10px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider block truncate">
                {isUserAdmin
                  ? (language === 'bn' ? 'অ্যাডমিন অ্যাকাউন্ট' : 'Admin Account')
                  : (isAccessExpired
                    ? (language === 'bn' ? 'অ্যাক্সেস স্ট্যাটাস' : 'Access Status')
                    : (isEnrolled ? 'স্ট্যাটাস' : 'এককালীন ফি'))}
              </span>
              <div className="flex items-baseline gap-1.5 font-inter tabular-nums truncate">
                <span className={`text-sm sm:text-lg font-bold truncate ${isAccessExpired ? 'text-amber-500' : 'text-[var(--brand-primary)]'}`}>
                  {isUserAdmin
                    ? (language === 'bn' ? 'পূর্ণ অ্যাক্সেস সক্রিয়' : 'Full Access Active')
                    : (isAccessExpired
                      ? (language === 'bn' ? 'মেয়াদ উত্তীর্ণ' : 'Expired')
                      : (isEnrolled
                        ? (isDemoCourse
                          ? (language === 'bn' ? 'ফ্রি ডেমো সক্রিয়' : 'Free Demo Active')
                          : 'এনরোল করা আছে')
                        : isFreeDisplay
                          ? (language === 'bn' ? `ফ্রি (${coursePricing.currency}0)` : `Free (${coursePricing.currency}0)`)
                          : coursePricing.displayPrice))}
                </span>
                {!isUserAdmin && !isAccessExpired && !isEnrolled && !isFreeDisplay && coursePricing.hasDiscount && (
                  <span className="text-xs text-[var(--text-muted)] line-through shrink-0">
                    {coursePricing.displayOriginalPrice}
                  </span>
                )}
              </div>
            </div>

            {isEnrolled ? (
              <button
                onClick={() => openLearnCourse(selectedCourse.id)}
                className="px-4 sm:px-6 py-2.5 rounded-2xl btn-nexora-primary font-semibold text-xs sm:text-sm shadow-md active:scale-95 transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer button-text shrink-0"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>{t('goToLearn')}</span>
              </button>
            ) : isAccessExpired ? (
              <button
                id="sticky-enroll-action-btn"
                onClick={() => openEnrollmentModal(selectedCourse)}
                className="px-4 sm:px-6 py-2.5 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs sm:text-sm shadow-md active:scale-95 transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer button-text shrink-0"
              >
                <RotateCcw className="w-4 h-4" />
                <span>{language === 'bn' ? 'পুনরায় এনরোল করুন' : 'Renew Access'}</span>
              </button>
            ) : (
              <button
                id="sticky-enroll-action-btn"
                onClick={() => openEnrollmentModal(selectedCourse)}
                className="px-4 sm:px-6 py-2.5 rounded-2xl btn-nexora-primary font-semibold text-xs sm:text-sm shadow-md active:scale-95 transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer button-text shrink-0"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {isPreBookingOpen
                    ? (language === 'bn' ? 'প্রি-বুক করুন' : 'Pre-book Now')
                    : isFreeDisplay
                      ? (language === 'bn' ? 'ফ্রিতে এনরোল' : 'Enroll Free')
                      : t('enrollNow')}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {selectedCourse.routine && (
        <RoutineViewerModal
          isOpen={isRoutineModalOpen}
          onClose={() => setIsRoutineModalOpen(false)}
          routine={selectedCourse.routine}
          courseTitle={title}
        />
      )}

    </div>
  );
};
