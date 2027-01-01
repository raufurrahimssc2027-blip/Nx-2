import React, { useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { TopBar } from '../components/common/TopBar';
import { EmptyState } from '../components/common/EmptyState';
import { AnimatedView } from '../components/common/AnimatedView';
import { ThumbnailImage } from '../components/common/ThumbnailImage';
import { getDirectImageUrl, DEFAULT_COURSE_THUMBNAIL } from '../lib/mediaUtils';
import {
  computeComboOwnershipSummary,
  getCourseEffectiveUnitPrice,
} from '../lib/comboPricing';
import { resolveComboPricing } from '../lib/coursePricing';
import { enrollInComboViaApi } from '../lib/comboService';
import type { Course } from '../types';
import { buildComboShareUrl, shareCatalogLink } from '../lib/courseShareLinks';
import {
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Layers,
  Loader2,
  Play,
  Share2,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';

export const ComboDetailsView: React.FC = () => {
  const { language } = useLanguage();
  const {
    selectedCombo,
    courses,
    currentUser,
    comboEnrollments,
    hasActiveCourseAccess,
    goBack,
    openCourseDetails,
    openComboEnrollmentModal,
    setActiveTab,
    navigateTo,
    showToast,
  } = useApp();

  const [isClaimingFree, setIsClaimingFree] = useState(false);

  const includedCourses = useMemo(() => {
    if (!selectedCombo) return [] as Course[];
    return (selectedCombo.courseIds || [])
      .map((cId) => courses.find((c) => c.id === cId))
      .filter((c): c is Course => Boolean(c));
  }, [selectedCombo, courses]);

  const ownership = useMemo(() => {
    if (!selectedCombo) {
      return {
        ownedCourseIds: [],
        missingCourseIds: [],
        hasDirectComboEnrollment: false,
        ownsAllIncludedCourses: false,
        ownsSomeCourses: false,
      };
    }
    return computeComboOwnershipSummary({
      combo: selectedCombo,
      hasActiveCourseAccess,
      comboEnrollments,
      studentUid: currentUser?.uid,
    });
  }, [selectedCombo, hasActiveCourseAccess, comboEnrollments, currentUser?.uid]);

  if (!selectedCombo) {
    return (
      <div className="min-h-screen app-canvas pb-28">
        <TopBar
          title={language === 'bn' ? 'কম্বো প্যাকেজ' : 'Combo Package'}
          showBack
          onBack={goBack}
          showSearch={false}
        />
        <div className="max-w-md mx-auto px-4 pt-20 text-center space-y-3">
          <div className="w-10 h-10 border-2 border-[var(--brand-primary)] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-[var(--text-secondary)]">
            {language === 'bn' ? 'কম্বো প্যাকেজ লোড হচ্ছে...' : 'Loading combo package...'}
          </p>
        </div>
      </div>
    );
  }

  const isEnrolledInCombo = ownership.ownsAllIncludedCourses || ownership.hasDirectComboEnrollment;
  const comboPricing = resolveComboPricing(selectedCombo, courses);
  const totalSavings = comboPricing.savingsAmount;
  const discountPct = comboPricing.discountPercentage;

  const handleShare = async () => {
    if (!selectedCombo) return;
    const shareUrl = buildComboShareUrl(selectedCombo.id);
    const titleText = language === 'bn' ? selectedCombo.nameBn || selectedCombo.name : selectedCombo.name;
    await shareCatalogLink({
      title: titleText,
      text: `Nexora Education Combo: ${titleText}`,
      url: shareUrl,
      onResult: (status) => {
        if (status === 'copied') {
          showToast(language === 'bn' ? 'কম্বো ডাইরেক্ট লিংক কপি করা হয়েছে' : 'Combo direct link copied', 'success');
        } else if (status === 'shared') {
          showToast(language === 'bn' ? 'কম্বো সফলভাবে শেয়ার করা হয়েছে' : 'Combo shared successfully', 'success');
        }
      },
    });
  };

  const handleComboCta = async () => {
    if (isEnrolledInCombo) {
      setActiveTab('learn');
      navigateTo('main');
      return;
    }

    if (!currentUser) {
      showToast(
        language === 'bn'
          ? 'কম্বো এনরোল করতে অনুগ্রহ করে লগইন করুন।'
          : 'Please sign in to enroll in this combo.',
        'info'
      );
      navigateTo('welcome');
      return;
    }

    if (selectedCombo.sellingPrice === 0) {
      setIsClaimingFree(true);
      const res = await enrollInComboViaApi(selectedCombo);
      setIsClaimingFree(false);
      if (res.success) {
        showToast(
          language === 'bn'
            ? 'ফ্রি কম্বো প্যাকেজের সব কোর্স সফলভাবে আনলক হয়েছে!'
            : 'Free combo unlocked! All included courses are now ready.',
          'success'
        );
      } else {
        showToast(
          res.error ||
            (language === 'bn' ? 'কম্বো আনলক করা যায়নি' : 'Failed to unlock combo package'),
          'error'
        );
      }
      return;
    }

    openComboEnrollmentModal(selectedCombo);
  };

  return (
    <div
      id="combo-details-screen"
      className="min-h-screen app-canvas pb-32 transition-colors"
    >
      <TopBar title={selectedCombo.name} showBack onBack={goBack} showSearch={false} />

      <main className="max-w-2xl mx-auto px-4 pt-4 space-y-4">
        {/* Combo Hero Banner */}
        <AnimatedView
          glow={isEnrolledInCombo ? 'emerald' : selectedCombo.isFeatured ? 'gold' : 'indigo'}
          glowSecondary={isEnrolledInCombo ? 'indigo' : discountPct > 0 ? 'emerald' : 'violet'}
          glowIntensity="soft"
        >
          <div className="relative aspect-video w-full rounded-3xl overflow-hidden shadow-lg bg-[var(--bg-secondary)] dark:bg-[#0B1B33] border border-slate-200/80 dark:border-white/10 card-ambient-glow">
            <ThumbnailImage
              src={getDirectImageUrl(selectedCombo.thumbnailUrl, DEFAULT_COURSE_THUMBNAIL, 960)}
              alt={selectedCombo.name}
              priority
              width={960}
              height={540}
              className="w-full h-full object-cover"
            />

            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/20 to-transparent pointer-events-none" />

            <div className="absolute top-3 left-3 flex items-center gap-2 flex-wrap">
              <span className="px-3 py-1 rounded-xl text-xs font-bold bg-indigo-600/95 backdrop-blur-md text-white border border-white/15 shadow-sm flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                <span>{language === 'bn' ? 'মেগা কম্বো' : 'Mega Combo'}</span>
              </span>

              {discountPct > 0 && (
                <span className="px-2.5 py-1 rounded-xl text-xs font-bold bg-emerald-600/95 backdrop-blur-md text-white border border-emerald-400/30 shadow-sm flex items-center gap-1 font-inter">
                  <Tag className="w-3.5 h-3.5" />
                  <span>
                    {language === 'bn' ? `${discountPct}% ছাড়` : `Save ${discountPct}%`}
                  </span>
                </span>
              )}

              {selectedCombo.isFeatured && (
                <span className="px-2.5 py-1 rounded-xl text-xs font-semibold bg-amber-500 text-slate-950 shadow-sm flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 fill-slate-950" />
                  <span>{language === 'bn' ? 'সেরা অফার' : 'Featured'}</span>
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleShare}
              className="absolute top-3 right-3 p-2.5 rounded-xl bg-slate-950/80 backdrop-blur-md text-white hover:bg-slate-900 active:scale-95 transition-all cursor-pointer shadow-sm border border-white/15"
              aria-label="Share Combo"
            >
              <Share2 className="w-4 h-4" />
            </button>

            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
              <span className="px-3 py-1 rounded-xl text-xs font-semibold bg-slate-950/80 backdrop-blur-md text-white border border-white/15 flex items-center gap-1.5 font-inter">
                <BookOpen className="w-3.5 h-3.5 text-indigo-300" />
                <span>
                  {includedCourses.length}{' '}
                  {language === 'bn' ? 'টি পূর্ণাঙ্গ কোর্স' : 'Master Courses Included'}
                </span>
              </span>
            </div>
          </div>
        </AnimatedView>

        {/* Combo Title, Description & Pricing Card */}
        <AnimatedView delay={40}>
          <div className="p-5 sm:p-6 rounded-3xl glass-panel space-y-4">
            <div className="space-y-1.5">
              <h1 className="nx-h1 app-heading">
                {selectedCombo.name}
              </h1>
              <p className="nx-body text-[var(--text-secondary)] bengali-desc whitespace-pre-wrap">
                {selectedCombo.description ||
                  (language === 'bn'
                    ? 'একসাথে একাধিক প্রিমিয়াম কোর্স নিয়ে সাশ্রয়ী মূল্যে পূর্ণাঙ্গ প্রস্তুতি নিন।'
                    : 'Unlock multiple existing master courses in one discounted bundle without missing a single lecture.')}
              </p>
            </div>

            {/* Partial ownership safety notice */}
            {ownership.ownsSomeCourses && !isEnrolledInCombo && (
              <div className="p-3.5 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/25 flex items-start gap-2.5 text-xs">
                <ShieldCheck className="w-4 h-4 text-[var(--brand-text-emphasis)] shrink-0 mt-0.5" />
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  {language === 'bn'
                    ? `আপনি ইতিমধ্যে এই কম্বোর ${ownership.ownedCourseIds.length}টি কোর্সে এনরোল আছেন। কম্বো এনরোল করলে আপনার আগের কোর্সের মেয়াদ ও অগ্রগতি অক্ষুণ্ণ থাকবে এবং বাকি ${ownership.missingCourseIds.length}টি নতুন কোর্স আনলক হবে।`
                    : `You already own ${ownership.ownedCourseIds.length} course(s) in this bundle. Enrolling will safely preserve your existing access, expiry dates, and progress while unlocking the remaining ${ownership.missingCourseIds.length} course(s).`}
                </p>
              </div>
            )}

            {/* Pricing Breakdown + Primary CTA */}
            <div className="pt-4 border-t border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)] block">
                  {language === 'bn' ? 'কম্বো অফার মূল্য:' : 'Combo Package Price:'}
                </span>
                <div className="flex items-baseline gap-2.5 font-inter">
                  <span className="text-2xl sm:text-3xl font-bold text-[var(--brand-primary)]">
                    {selectedCombo.sellingPrice === 0
                      ? language === 'bn'
                        ? 'ফ্রি (৳0)'
                        : 'Free (৳0)'
                      : `৳${selectedCombo.sellingPrice.toLocaleString()}`}
                  </span>
                  {selectedCombo.originalTotalPrice > selectedCombo.sellingPrice && (
                    <span className="text-sm text-[var(--text-muted)] line-through font-medium">
                      ৳{selectedCombo.originalTotalPrice.toLocaleString()}
                    </span>
                  )}
                </div>
                {totalSavings > 0 && (
                  <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 font-inter">
                    {language === 'bn'
                      ? `মোট সাশ্রয় ৳${totalSavings.toLocaleString()} (${discountPct}% ডিসকাউন্ট)`
                      : `You save ৳${totalSavings.toLocaleString()} (${discountPct}% off)`}
                  </p>
                )}
              </div>

              {isEnrolledInCombo ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-3.5 py-2 rounded-2xl bg-[var(--success-soft)] text-[var(--success-text)] border border-[var(--success-border)] text-xs font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{language === 'bn' ? 'ইতিমধ্যে এনরোল্ড' : 'Already Enrolled'}</span>
                  </span>
                  <button
                    type="button"
                    id="combo-start-learning-btn"
                    onClick={handleComboCta}
                    className="px-5 py-2.5 rounded-2xl btn-nexora-primary font-semibold text-xs sm:text-sm shadow-md active:scale-95 transition-all flex items-center gap-2 cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>{language === 'bn' ? 'শেখা শুরু করুন' : 'Start Learning'}</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  id="combo-enroll-cta-btn"
                  disabled={isClaimingFree}
                  onClick={handleComboCta}
                  className="w-full sm:w-auto px-6 py-3 rounded-2xl btn-nexora-primary font-semibold text-xs sm:text-sm shadow-md active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {isClaimingFree ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  <span>
                    {!currentUser
                      ? language === 'bn'
                        ? 'এনরোল করতে সাইন ইন করুন'
                        : 'Sign in to Enroll'
                      : selectedCombo.sellingPrice === 0
                      ? language === 'bn'
                        ? 'ফ্রি কম্বো আনলক করুন'
                        : 'Claim Free Combo Access'
                      : language === 'bn'
                      ? 'সম্পূর্ণ কম্বো অ্যাক্সেস নিন'
                      : 'Get Full Combo Access'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </AnimatedView>

        {/* Included Courses Dynamic Grid */}
        <div className="space-y-3 pt-1">
          <AnimatedView delay={70}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[var(--brand-primary)]" />
                <h2 className="nx-h2 app-heading">
                  {language === 'bn' ? 'অন্তর্ভুক্ত কোর্সসমূহ' : 'Included Courses'} (
                  <span className="font-inter">{includedCourses.length}</span>)
                </h2>
              </div>
              <span className="text-[11px] text-[var(--text-secondary)]">
                {language === 'bn' ? 'বিস্তারিত দেখতে ক্লিক করুন' : 'Tap any course for full syllabus'}
              </span>
            </div>
          </AnimatedView>

          {includedCourses.length === 0 ? (
            <AnimatedView>
              <div className="p-6 rounded-3xl glass-panel text-center text-xs text-[var(--text-secondary)]">
                {language === 'bn'
                  ? 'এই কম্বো প্যাকেজের কোর্স তালিকা হালনাগাদ হচ্ছে।'
                  : 'Courses for this combo package are being updated.'}
              </div>
            </AnimatedView>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {includedCourses.map((course, idx) => {
                const courseTitle = language === 'bn' ? course.titleBn || course.title : course.title;
                const courseDesc =
                  language === 'bn'
                    ? course.shortDescriptionBn || course.shortDescription
                    : course.shortDescription || course.shortDescriptionBn;
                const unitPrice = getCourseEffectiveUnitPrice(course);
                const alreadyOwned = hasActiveCourseAccess(course.id);

                return (
                  <AnimatedView key={course.id} staggerIndex={idx} className="h-full">
                    <div
                      id={`combo-included-course-${course.id}`}
                      onClick={() => openCourseDetails(course.id)}
                      className="h-full rounded-3xl glass-panel p-4 flex flex-col justify-between gap-3 hover:border-[var(--brand-primary)]/50 transition-all cursor-pointer active:scale-[0.99]"
                    >
                      <div className="flex items-start gap-3">
                        <div className="relative w-20 h-16 rounded-2xl overflow-hidden bg-[var(--bg-secondary)] border border-[var(--border-subtle)] shrink-0">
                          <ThumbnailImage
                            src={getDirectImageUrl(course.thumbnail, DEFAULT_COURSE_THUMBNAIL, 640)}
                            alt={courseTitle}
                            priority={idx < 4}
                            width={160}
                            height={128}
                            className="w-full h-full object-cover"
                          />
                        </div>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-1.5 flex-wrap">
                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-[var(--brand-soft)] text-[var(--brand-primary)]">
                                {language === 'bn' ? 'অন্তর্ভুক্ত' : 'Included'}
                              </span>
                              {alreadyOwned && (
                                <span className="px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-[var(--success-soft)] text-[var(--success-text)] border border-[var(--success-border)]">
                                  {language === 'bn' ? 'সংগ্রহীত' : 'Already Owned'}
                                </span>
                              )}
                            </div>
                            <span className="text-xs font-bold font-inter text-[var(--text-heading)]">
                              ৳{unitPrice.toLocaleString()}
                            </span>
                          </div>

                          <h3 className="nx-card-title line-clamp-2">
                            {courseTitle}
                          </h3>
                          {courseDesc && (
                            <p className="nx-secondary line-clamp-2">
                              {courseDesc}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-[var(--border-color)] flex items-center justify-between text-[11px]">
                        <span className="text-[var(--text-secondary)] font-medium font-inter">
                          {course.subjects?.length || course.subjectsCount || 0}{' '}
                          {language === 'bn' ? 'টি বিষয়' : 'Subjects'} • {course.classesCount || 0}{' '}
                          {language === 'bn' ? 'টি ক্লাস' : 'Classes'}
                        </span>
                        <span className="inline-flex items-center gap-1 font-semibold text-[var(--brand-primary)]">
                          <span>{language === 'bn' ? 'বিস্তারিত দেখুন' : 'View Course Details'}</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  </AnimatedView>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
