import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  X,
  Send,
  Copy,
  Check,
  ShieldCheck,
  HelpCircle,
  Tag,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Percent,
  MessageCircle,
  ExternalLink,
  Settings,
  RefreshCw,
  Gift,
  Link2,
  Layers,
} from 'lucide-react';
import { collection, query, where, getDocs, doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { validateCouponForCourse, calculateDiscount } from '../../lib/firestoreUtils';
import { resolveCoursePricing } from '../../lib/coursePricing';
import {
  buildTelegramLink,
  buildWhatsAppLink,
  cleanHandle,
} from '../../lib/enrollmentContacts';
import { validateReferralCode, ReferralValidationResult } from '../../lib/referralService';
import { createEnrollmentRequest, generateEnrollmentConfirmationLink } from '../../lib/enrollmentRequestService';
import { Coupon, Course } from '../../types';
import { pushBackHandler } from '../../lib/backHandler';

export const ManualEnrollmentModal: React.FC = () => {
  const {
    enrollmentModalCourse,
    enrollmentModalCombo,
    closeEnrollmentModal,
    closeComboEnrollmentModal,
    courses,
    currentUser,
    showToast,
    enrollmentContacts,
    updateEnrollmentContacts,
    setHideBottomNavigation,
  } = useApp();

  const isComboTarget = Boolean(enrollmentModalCombo && !enrollmentModalCourse);
  const activeModalKey = enrollmentModalCourse?.id || enrollmentModalCombo?.id || null;
  const handleCloseAll = React.useCallback(() => {
    closeEnrollmentModal();
    closeComboEnrollmentModal();
  }, [closeEnrollmentModal, closeComboEnrollmentModal]);

  // Intercept Android back button when Manual Enrollment Modal is open
  useEffect(() => {
    if (!activeModalKey) return;

    return pushBackHandler(() => {
      handleCloseAll();
      return true;
    });
  }, [activeModalKey, handleCloseAll]);

  useEffect(() => {
    if (activeModalKey) {
      setHideBottomNavigation(true);
    } else {
      setHideBottomNavigation(false);
    }
    return () => {
      setHideBottomNavigation(false);
    };
  }, [activeModalKey, setHideBottomNavigation]);
  const { language, t } = useLanguage();
  const [copiedId, setCopiedId] = useState(false);
  const [copiedMessage, setCopiedMessage] = useState(false);

  // Admin quick-edit states
  const [showAdminQuickEditor, setShowAdminQuickEditor] = useState(false);
  const [quickWa, setQuickWa] = useState(enrollmentContacts.whatsappNumber || '+8801306556832');
  const [quickWaName, setQuickWaName] = useState(enrollmentContacts.whatsappDisplayName || 'Nexora Education');
  const [quickTg, setQuickTg] = useState(enrollmentContacts.telegramUsername || 'RaufurRahim');
  const [quickTgName, setQuickTgName] = useState(enrollmentContacts.telegramDisplayName || '@RaufurRahim');
  const [isQuickSaving, setIsQuickSaving] = useState(false);

  // Coupon state
  const [couponInput, setCouponInput] = useState<string>('');
  const [appliedCoupon, setAppliedCoupon] = useState<Coupon | null>(null);
  const [isValidatingCoupon, setIsValidatingCoupon] = useState<boolean>(false);
  const [couponError, setCouponError] = useState<string>('');

  // Enrollment request tracking state
  const [createdRequestId, setCreatedRequestId] = useState<string | null>(null);
  const [createdConfirmLink, setCreatedConfirmLink] = useState<string | null>(null);
  const [isCreatingRequest, setIsCreatingRequest] = useState<boolean>(false);

  // Referral code state
  const [referralInput, setReferralInput] = useState<string>('');
  const [appliedReferral, setAppliedReferral] = useState<ReferralValidationResult | null>(null);
  const [isValidatingReferral, setIsValidatingReferral] = useState<boolean>(false);
  const [referralError, setReferralError] = useState<string>('');

  // Reset request link on course or combo change
  useEffect(() => {
    setCreatedRequestId(null);
    setCreatedConfirmLink(null);
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponError('');
  }, [activeModalKey]);

  const effectiveTargetCourse: Course | null = enrollmentModalCourse
    ? enrollmentModalCourse
    : enrollmentModalCombo
    ? {
        id: enrollmentModalCombo.id,
        title: enrollmentModalCombo.name,
        titleBn: enrollmentModalCombo.name,
        shortDescription: enrollmentModalCombo.description || '',
        shortDescriptionBn: enrollmentModalCombo.description || '',
        category: 'combo',
        categoryLabelBn: 'মেগা কম্বো',
        categoryLabelEn: 'Mega Combo',
        price: enrollmentModalCombo.originalTotalPrice,
        discountPrice: enrollmentModalCombo.sellingPrice,
        currency: 'BDT',
        thumbnail: enrollmentModalCombo.thumbnailUrl || '',
        banner: enrollmentModalCombo.thumbnailUrl || '',
        subjectsCount: 0,
        classesCount: 0,
        enrolledCount: 0,
        status: 'available',
        isFeatured: Boolean(enrollmentModalCombo.isFeatured),
        isPopular: false,
        isRecentlyAdded: false,
        createdAt: enrollmentModalCombo.createdAt || new Date().toISOString(),
        subjects: [],
      }
    : null;

  // Auto-restore pending referral application if student previously applied one
  useEffect(() => {
    if (!effectiveTargetCourse || !currentUser) return;
    const pendingCode = currentUser.pendingReferralCode;
    const pendingCourseId = currentUser.pendingReferralCourseId;
    if (pendingCode && (!pendingCourseId || pendingCourseId === effectiveTargetCourse.id) && !appliedReferral) {
      setReferralInput(pendingCode);
      const coursePrice =
        isComboTarget && enrollmentModalCombo
          ? enrollmentModalCombo.sellingPrice
          : resolveCoursePricing(effectiveTargetCourse).effectivePrice;
      validateReferralCode({
        code: pendingCode,
        currentUserId: currentUser.uid || currentUser.id,
        currentUserReferralCode: currentUser.referralCode,
        currentUserEmail: currentUser.email,
        coursePrice,
        courseId: effectiveTargetCourse.id,
        adminId: effectiveTargetCourse.adminId,
        language: language as 'bn' | 'en',
      }).then((res) => {
        if (res.isValid && res.referrer) {
          setAppliedReferral(res);
        }
      }).catch(() => {});
    }
  }, [effectiveTargetCourse?.id, currentUser?.uid, currentUser?.pendingReferralCode]);

  if (!effectiveTargetCourse || !currentUser) return null;

  const comboIncludedCourses = isComboTarget && enrollmentModalCombo
    ? enrollmentModalCombo.courseIds
        .map((cId) => courses.find((c) => c.id === cId))
        .filter(Boolean) as Course[]
    : [];

  const courseTitle =
    isComboTarget && enrollmentModalCombo
      ? enrollmentModalCombo.name
      : language === 'bn'
      ? effectiveTargetCourse.titleBn
      : effectiveTargetCourse.title;
  const originalPrice =
    isComboTarget && enrollmentModalCombo
      ? enrollmentModalCombo.sellingPrice
      : resolveCoursePricing(effectiveTargetCourse).effectivePrice;

  // Calculate pricing based on applied coupon and applied referral
  const couponDiscount = appliedCoupon
    ? calculateDiscount(originalPrice, appliedCoupon.discountValue).discountAmount
    : 0;

  const referralDiscount = appliedReferral?.discountAmount || 0;
  const totalDiscount = Math.min(originalPrice, couponDiscount + referralDiscount);
  const finalPriceToPay = Math.max(0, originalPrice - totalDiscount);

  const pricing = {
    originalPrice,
    discountAmount: totalDiscount,
    finalPrice: finalPriceToPay,
    discountPercentage: originalPrice > 0 ? Math.round((totalDiscount / originalPrice) * 100) : 0,
  };

  const handleCopyAccountNo = () => {
    navigator.clipboard.writeText(currentUser.accountNumber);
    setCopiedId(true);
    showToast(`${currentUser.accountNumber} ক্লিপবোর্ডে কপি করা হয়েছে`, 'success');
    setTimeout(() => setCopiedId(false), 2500);
  };

  // Handle Apply Coupon
  const handleApplyCoupon = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setCouponError('');
    const code = couponInput.trim().toUpperCase();

    if (!code) {
      setCouponError(t('enterCouponPlaceholder'));
      return;
    }

    setIsValidatingCoupon(true);
    try {
      // Query coupon by code in Firestore
      const couponsRef = collection(db, 'coupons');
      const q = query(couponsRef, where('code', '==', code));
      const snap = await getDocs(q);

      if (snap.empty) {
        setCouponError(t('couponNotFound'));
        setAppliedCoupon(null);
        setIsValidatingCoupon(false);
        return;
      }

      const docSnap = snap.docs[0];
      const data = docSnap.data();
      const coupon: Coupon = {
        id: docSnap.id,
        code: (data.code || docSnap.id).toUpperCase(),
        discountType: 'percentage',
        discountValue: typeof data.discountValue === 'number' ? data.discountValue : 0,
        applicableCourseIds: Array.isArray(data.applicableCourseIds) ? data.applicableCourseIds : [],
        appliesToAllCourses: data.appliesToAllCourses !== undefined ? Boolean(data.appliesToAllCourses) : true,
        active: data.active !== undefined ? Boolean(data.active) : true,
        usageLimit: typeof data.usageLimit === 'number' ? data.usageLimit : null,
        usedCount: typeof data.usedCount === 'number' ? data.usedCount : 0,
        expiresAt: data.expiresAt || null,
        createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt,
        createdBy: data.createdBy,
      };

      // Server/logic validation
      const validation = validateCouponForCourse(coupon, effectiveTargetCourse.id);
      if (!validation.isValid) {
        setCouponError(validation.errorMessage || t('invalidCoupon'));
        setAppliedCoupon(null);
        setIsValidatingCoupon(false);
        return;
      }

      setAppliedCoupon(coupon);
      setCouponError('');
      showToast(`${coupon.code} (${coupon.discountValue}% ${t('discount')}) প্রয়োগ করা হয়েছে!`, 'success');
    } catch (err: any) {
      console.error('[Error validating coupon]:', err);
      setCouponError('কুপন যাচাই করতে ব্যর্থ হয়েছে।');
      setAppliedCoupon(null);
    } finally {
      setIsValidatingCoupon(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponError('');
    showToast(t('couponRemoved'), 'info');
  };

  // Handle Apply Referral Code
  const handleApplyReferral = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setReferralError('');
    const code = referralInput.trim().toUpperCase();

    if (!code) {
      setReferralError(language === 'bn' ? 'রেফারেল কোড প্রদান করুন' : 'Please enter referral code');
      return;
    }

    setIsValidatingReferral(true);
    try {
      const res = await validateReferralCode({
        code: referralInput,
        currentUserId: currentUser?.uid || currentUser?.id,
        currentUserReferralCode: currentUser?.referralCode,
        currentUserEmail: currentUser?.email,
        coursePrice: originalPrice,
        courseId: effectiveTargetCourse.id,
        adminId: effectiveTargetCourse.adminId,
        language: language as 'bn' | 'en',
      });

      if (!res.isValid || !res.referrer) {
        setReferralError(res.error || (language === 'bn' ? 'রেফারেল কোডটি খুঁজে পাওয়া যায়নি' : 'Referral code not found'));
        setAppliedReferral(null);
        return;
      }

      setAppliedReferral(res);
      setReferralError('');
      showToast(
        language === 'bn'
          ? `রেফারেল কোড ${res.referralCode} যোগ করা হয়েছে!`
          : `Referral code ${res.referralCode} applied!`,
        'success'
      );

      // Record as pending referral code on student user profile for this course enrollment
      // Crucial: No commission is created or paid at this point. Status is strictly pending.
      try {
        if (currentUser?.uid) {
          await updateDoc(doc(db, 'users', currentUser.uid), {
            pendingReferralCode: res.referralCode,
            pendingReferralCourseId: effectiveTargetCourse.id,
            pendingReferralStatus: 'pending',
            pendingReferralDiscountRate: res.studentDiscountRate,
            pendingReferralDiscountType: res.discountType || 'percentage',
            pendingReferralDiscountAmount: res.discountAmount || 0,
            pendingReferralAppliedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch {}
    } catch (err: any) {
      console.error('[handleApplyReferral error]:', err);
      setReferralError(language === 'bn' ? 'রেফারেল কোড যাচাই করা যায়নি' : 'Could not validate referral code');
      setAppliedReferral(null);
    } finally {
      setIsValidatingReferral(false);
    }
  };

  const handleRemoveReferral = () => {
    setAppliedReferral(null);
    setReferralInput('');
    setReferralError('');
    showToast(language === 'bn' ? 'রেফারেল কোড মুছে ফেলা হয়েছে' : 'Referral code removed', 'info');
    try {
      if (currentUser?.uid) {
        updateDoc(doc(db, 'users', currentUser.uid), {
          pendingReferralCode: null,
          pendingReferralCourseId: null,
          pendingReferralStatus: null,
          pendingReferralDiscountRate: null,
          pendingReferralDiscountType: null,
          pendingReferralDiscountAmount: null,
          pendingReferralAppliedAt: null,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {}
  };

  const rawTgUser = enrollmentContacts.telegramUsername || 'RaufurRahim';
  const tgDisplayName = enrollmentContacts.telegramDisplayName || `@${cleanHandle(rawTgUser)}`;
  const rawWaNumber = enrollmentContacts.whatsappNumber || '+8801306556832';
  const waDisplayName = enrollmentContacts.whatsappDisplayName || 'Nexora Education';

  const couponSummaryText = appliedCoupon
    ? `\nCoupon Applied: ${appliedCoupon.code} (${appliedCoupon.discountValue}% Discount, -৳${couponDiscount.toLocaleString()})`
    : '';

  const referralSummaryText = appliedReferral
    ? `\nReferral Code Applied: ${appliedReferral.referralCode} (${appliedReferral.studentDiscountRate}% Student Discount, -৳${appliedReferral.discountAmount?.toLocaleString()})\nReferrer: ${appliedReferral.referrer?.name} (${appliedReferral.referrer?.accountNumber || appliedReferral.referralCode})`
    : '';

  const comboIncludedNamesText =
    isComboTarget && enrollmentModalCombo
      ? `\nIncluded Courses (${enrollmentModalCombo.courseIds.length}): ${
          comboIncludedCourses.length > 0
            ? comboIncludedCourses.map((c) => c.title).join(', ')
            : enrollmentModalCombo.courseIds.join(', ')
        }`
      : '';

  const rawEnrollmentMessage = `Hello Nexora Education Admin,\nI want to request enrollment for ${
    isComboTarget ? 'combo package' : 'course'
  }:\n"${effectiveTargetCourse.title}" (ID: ${effectiveTargetCourse.id})${comboIncludedNamesText}\n${
    isComboTarget ? 'Combo Selling Price' : 'Original Price'
  }: ৳${originalPrice.toLocaleString()}${couponSummaryText}${referralSummaryText}\nFinal Payable Price: ৳${finalPriceToPay.toLocaleString()}\n\nStudent Account ID: ${currentUser.accountNumber}\nStudent Email: ${currentUser.email}\nName: ${currentUser.name}`;

  const ensureEnrollmentRequest = async (channel: 'whatsapp' | 'telegram' | 'manual' = 'manual'): Promise<{ requestId: string; confirmLink: string } | null> => {
    if (!currentUser || !effectiveTargetCourse) return null;
    if (createdRequestId && createdConfirmLink) {
      return { requestId: createdRequestId, confirmLink: createdConfirmLink };
    }
    setIsCreatingRequest(true);
    try {
      const req = await createEnrollmentRequest({
        student: currentUser,
        course: effectiveTargetCourse,
        appliedReferral: appliedReferral
          ? {
              referralCode: appliedReferral.referralCode,
              referrer: appliedReferral.referrer,
              studentDiscountRate: appliedReferral.studentDiscountRate,
              discountAmount: appliedReferral.discountAmount || 0,
            }
          : null,
        appliedCoupon: appliedCoupon
          ? {
              code: appliedCoupon.code,
              discountValue: appliedCoupon.discountValue,
            }
          : null,
        originalPrice:
          isComboTarget && enrollmentModalCombo
            ? enrollmentModalCombo.originalTotalPrice
            : originalPrice,
        finalPrice: finalPriceToPay,
        ...(isComboTarget && enrollmentModalCombo
          ? {
              isCombo: true,
              comboId: enrollmentModalCombo.id,
              comboName: enrollmentModalCombo.name,
              comboCourseIds: enrollmentModalCombo.courseIds,
            }
          : {}),
      });

      const confirmLink = generateEnrollmentConfirmationLink(req.id);
      setCreatedRequestId(req.id);
      setCreatedConfirmLink(confirmLink);
      return { requestId: req.id, confirmLink };
    } catch (err: any) {
      console.warn('[Create Enrollment Request Notice]:', err);
      return null;
    } finally {
      setIsCreatingRequest(false);
    }
  };

  const handleOpenWhatsApp = async () => {
    let confirmLink = createdConfirmLink;
    if (!confirmLink) {
      const res = await ensureEnrollmentRequest('whatsapp');
      if (res) confirmLink = res.confirmLink;
    }
    const fullMsg = rawEnrollmentMessage + (confirmLink ? `\n\nAdmin One-Click Confirmation Link:\n${confirmLink}` : '');
    const whatsAppUrl = buildWhatsAppLink(rawWaNumber, fullMsg);
    window.open(whatsAppUrl, '_blank', 'noopener,noreferrer');
    showToast(
      language === 'bn'
        ? `হোয়াটসঅ্যাপে (${waDisplayName}) বার্তা ও নিশ্চিতকরণ লিংক পাঠানো হচ্ছে`
        : `WhatsApp (${waDisplayName}) window opened with verification link`,
      'success'
    );
  };

  const handleOpenTelegram = async () => {
    let confirmLink = createdConfirmLink;
    if (!confirmLink) {
      const res = await ensureEnrollmentRequest('telegram');
      if (res) confirmLink = res.confirmLink;
    }
    const fullMsg = rawEnrollmentMessage + (confirmLink ? `\n\nAdmin One-Click Confirmation Link:\n${confirmLink}` : '');
    const telegramUrl = buildTelegramLink(rawTgUser, fullMsg);
    window.open(telegramUrl, '_blank', 'noopener,noreferrer');
    showToast(
      language === 'bn'
        ? 'টেলিগ্রামে বার্তা ও নিশ্চিতকরণ লিংক পাঠানোর উইন্ডো খোলা হয়েছে'
        : 'Telegram window opened with verification link',
      'info'
    );
  };

  const handleCopyEnrollmentMessage = async () => {
    let confirmLink = createdConfirmLink;
    if (!confirmLink) {
      const res = await ensureEnrollmentRequest('manual');
      if (res) confirmLink = res.confirmLink;
    }
    const fullMsg = rawEnrollmentMessage + (confirmLink ? `\n\nAdmin One-Click Confirmation Link:\n${confirmLink}` : '');
    navigator.clipboard.writeText(fullMsg);
    setCopiedMessage(true);
    showToast('এনরোলমেন্ট মেসেজ সম্পূর্ণ কপি করা হয়েছে!', 'success');
    setTimeout(() => setCopiedMessage(false), 2500);
  };

  const handleQuickSaveContacts = async () => {
    if (!quickWa.trim() || !quickTg.trim()) {
      showToast('টেলিগ্রাম ইউজারনেম ও হোয়াটসঅ্যাপ নম্বর উভয়ই প্রদান করুন', 'error');
      return;
    }
    setIsQuickSaving(true);
    try {
      const ok = await updateEnrollmentContacts({
        whatsappNumber: quickWa.trim(),
        whatsappDisplayName: quickWaName.trim() || 'Nexora Education',
        telegramUsername: cleanHandle(quickTg),
        telegramDisplayName: quickTgName.trim() || `@${cleanHandle(quickTg)}`,
      });
      if (ok) {
        showToast('এনরোলমেন্ট কন্টাক্ট সেটিংস সফলভাবে আপডেট করা হয়েছে', 'success');
        setShowAdminQuickEditor(false);
      }
    } finally {
      setIsQuickSaving(false);
    }
  };

  return (
    <div
      id="manual-enrollment-modal-backdrop"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-hidden overscroll-none"
      onClick={handleCloseAll}
    >
      <div
        id="manual-enrollment-modal-content"
        data-glow="brand"
        data-glow-level={2}
        className="w-full max-w-lg glass-panel-solid rounded-3xl shadow-2xl p-4 sm:p-6 max-h-[90dvh] overflow-y-auto overscroll-contain border border-[var(--border-color)] glow-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-[var(--border-color)]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center flex-shrink-0 border border-[var(--brand-primary)]/20">
              {isComboTarget ? <Layers className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="nx-h2 text-[var(--text-heading)] app-heading">
                {t('enrollmentTitle')}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] font-normal">
                {t('brandName')}
              </p>
            </div>
          </div>
          <button
            id="close-enrollment-modal"
            onClick={handleCloseAll}
            className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] active:scale-95 transition-all cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Selected Course / Combo Summary Card */}
        <div className="my-4 p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold tracking-normal text-[var(--brand-primary)] uppercase">
              {isComboTarget
                ? language === 'bn'
                  ? 'মেগা কম্বো প্যাকেজ / Mega Combo Package'
                  : 'Mega Combo Package'
                : 'কোর্স বিবরণ / Course Selected'}
            </span>
            {isComboTarget && enrollmentModalCombo && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/20">
                {enrollmentModalCombo.courseIds.length}{' '}
                {language === 'bn' ? 'টি কোর্স অন্তর্ভুক্ত' : 'Courses Included'}
              </span>
            )}
          </div>
          <h3 className="nx-h3 text-[var(--text-heading)] mt-0.5 line-clamp-2">
            {courseTitle}
          </h3>
          {isComboTarget && comboIncludedCourses.length > 0 && (
            <p className="text-[11px] text-[var(--text-secondary)] mt-1 line-clamp-2">
              {comboIncludedCourses.map((c) => (language === 'bn' && c.titleBn ? c.titleBn : c.title)).join(' • ')}
            </p>
          )}

          {/* Pricing Breakdown */}
          <div className="mt-3 pt-3 border-t border-[var(--border-color)] space-y-1.5 text-xs">
            {isComboTarget && enrollmentModalCombo && enrollmentModalCombo.originalTotalPrice > enrollmentModalCombo.sellingPrice && (
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span>{language === 'bn' ? 'সব কোর্সের একত্রিত মূল্য:' : 'Combined Courses Value:'}</span>
                <span className="font-inter line-through">
                  {effectiveTargetCourse.currency} {enrollmentModalCombo.originalTotalPrice.toLocaleString()}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between text-[var(--text-secondary)]">
              <span>{isComboTarget ? (language === 'bn' ? 'কম্বো মূল্য:' : 'Combo Selling Price:') : `${t('originalPrice')}:`}</span>
              <span className="font-inter font-semibold text-[var(--text-primary)]">
                {effectiveTargetCourse.currency} {pricing.originalPrice.toLocaleString()}
              </span>
            </div>

            {appliedCoupon && (
              <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400 font-medium">
                <span className="flex items-center gap-1">
                  <Tag className="w-3.5 h-3.5" />
                  <span>{t('discount')} ({appliedCoupon.code} - {appliedCoupon.discountValue}%):</span>
                </span>
                <span className="font-inter font-bold">
                  - {effectiveTargetCourse.currency} {couponDiscount.toLocaleString()}
                </span>
              </div>
            )}

            {appliedReferral && (
              <div className="flex items-center justify-between text-[var(--brand-text-emphasis)] font-medium">
                <span className="flex items-center gap-1">
                  <Gift className="w-3.5 h-3.5" />
                  <span>
                    {language === 'bn' ? 'রেফারেল ছাড়' : 'Referral Discount'} ({appliedReferral.referralCode} - {appliedReferral.discountType === 'fixed' ? `৳${appliedReferral.discountAmount}` : `${appliedReferral.studentDiscountRate}%`}):
                  </span>
                </span>
                <span className="font-inter font-bold">
                  - {effectiveTargetCourse.currency} {referralDiscount.toLocaleString()}
                </span>
              </div>
            )}

            <div className="flex items-center justify-between pt-1.5 border-t border-[var(--border-color)] font-bold text-sm">
              <span className="text-[var(--text-heading)]">{t('finalPrice')}:</span>
              <span className="text-base font-inter text-[var(--brand-primary)] font-extrabold">
                {effectiveTargetCourse.currency} {pricing.finalPrice.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* Coupon Code Input & Application Section */}
        <div className="mb-4 p-3.5 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20 space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-[var(--brand-primary)] flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5" />
              <span>{t('haveCouponPrompt')}</span>
            </label>
            {appliedCoupon && (
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                <span>{appliedCoupon.code} Applied</span>
              </span>
            )}
          </div>

          {!appliedCoupon ? (
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => {
                    setCouponInput(e.target.value.toUpperCase().replace(/\s+/g, ''));
                    setCouponError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyCoupon();
                    }
                  }}
                  placeholder={t('enterCouponPlaceholder')}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-bold tracking-wider text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 uppercase"
                />
              </div>

              <button
                type="button"
                onClick={() => handleApplyCoupon()}
                disabled={isValidatingCoupon || !couponInput.trim()}
                className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isValidatingCoupon ? (
                  <span>{t('applyingCoupon')}</span>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{t('applyCoupon')}</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--surface-primary)] border border-emerald-500/30">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold text-xs">
                  %
                </div>
                <div>
                  <div className="text-xs font-bold font-mono text-[var(--text-heading)]">
                    {appliedCoupon.code}
                  </div>
                  <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                    {appliedCoupon.discountValue}% {t('discount')} ({t('couponSavingsBadge')}: ৳{couponDiscount.toLocaleString()})
                  </div>
                </div>
              </div>

              <button
                onClick={handleRemoveCoupon}
                className="text-xs font-semibold text-rose-500 hover:text-rose-700 p-1.5 rounded-lg hover:bg-rose-500/10 transition-colors cursor-pointer"
              >
                {t('removeCoupon')}
              </button>
            </div>
          )}

          {couponError && (
            <div className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5 pt-0.5">
              <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
              <span>{couponError}</span>
            </div>
          )}
        </div>

        {/* Referral Code Input & Application Section */}
        <div className="mb-4 p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-[var(--text-heading)] flex items-center gap-1.5">
              <Gift className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>{language === 'bn' ? 'রেফারেল কোড (ঐচ্ছিক)' : 'Referral Code (Optional)'}</span>
            </label>
            {appliedReferral && (
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/30 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                <span>{appliedReferral.referralCode} Applied</span>
              </span>
            )}
          </div>

          {!appliedReferral ? (
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={referralInput}
                  onChange={(e) => {
                    setReferralInput(e.target.value.toUpperCase().replace(/\s+/g, ''));
                    setReferralError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyReferral();
                    }
                  }}
                  placeholder={language === 'bn' ? 'রেফারেল কোড লিখুন (যেমন: NXREF)' : 'Enter referral code (e.g. NXREF)'}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-bold tracking-wider text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 uppercase"
                />
              </div>

              <button
                type="button"
                onClick={() => handleApplyReferral()}
                disabled={isValidatingReferral || !referralInput.trim()}
                className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isValidatingReferral ? (
                  <span>{language === 'bn' ? 'যাচাই হচ্ছে...' : 'Validating...'}</span>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{language === 'bn' ? 'প্রয়োগ করুন' : 'Apply'}</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--brand-primary)]/30 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] flex items-center justify-center font-bold text-xs">
                    <Gift className="w-3.5 h-3.5" />
                  </div>
                  <div>
                    <div className="text-xs font-bold font-mono text-[var(--text-heading)]">
                      {appliedReferral.referralCode}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {language === 'bn' ? 'রেফারার' : 'Referrer'}: {appliedReferral.referrer?.name}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRemoveReferral}
                  className="text-xs font-semibold text-rose-500 hover:text-rose-700 p-1.5 rounded-lg hover:bg-rose-500/10 transition-colors cursor-pointer"
                >
                  {language === 'bn' ? 'মুছে ফেলুন' : 'Remove'}
                </button>
              </div>

              {/* Show student discount %, discount amount, and final payable amount (referrer commission is strictly hidden) */}
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--border-color)] text-xs">
                <div className="p-2 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-center sm:text-left">
                  <span className="text-[11px] text-[var(--text-secondary)] block">
                    {appliedReferral.discountType === 'fixed'
                      ? (language === 'bn' ? 'ছাড়ের ধরন' : 'Discount Type')
                      : (language === 'bn' ? 'শিক্ষার্থী ছাড় (%)' : 'Student Discount %')}
                  </span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400 font-inter text-xs">
                    {appliedReferral.discountType === 'fixed' ? (language === 'bn' ? 'ফিক্সড' : 'Fixed') : `${appliedReferral.studentDiscountRate}%`}
                  </span>
                </div>

                <div className="p-2 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-center sm:text-left">
                  <span className="text-[11px] text-[var(--text-secondary)] block">
                    {language === 'bn' ? 'ছাড়ের পরিমাণ' : 'Discount Amount'}
                  </span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400 font-inter text-xs">
                    -৳{appliedReferral.discountAmount?.toLocaleString()}
                  </span>
                </div>

                <div className="p-2 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-center sm:text-left">
                  <span className="text-[11px] text-[var(--text-secondary)] block">
                    {language === 'bn' ? 'পরিশোধযোগ্য মূল্য' : 'Payable Amount'}
                  </span>
                  <span className="font-bold text-[var(--brand-primary)] font-inter text-xs">
                    ৳{pricing.finalPrice.toLocaleString()}
                  </span>
                </div>
              </div>

              <div className="mt-2 pt-2 border-t border-[var(--border-color)]/60 text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">ℹ️</span>
                <span>
                  {language === 'bn'
                    ? 'এই ছাড়টি শুধুমাত্র এই কোর্সে সফল এনরোলমেন্টের সময় কার্যকর হবে।'
                    : 'This discount applies only upon valid purchase/enrollment of this course.'}
                </span>
              </div>
            </div>
          )}

          {referralError && (
            <div className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5 pt-0.5">
              <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
              <span>{referralError}</span>
            </div>
          )}
        </div>

        {/* Student Identification Details (Permanent NX-000001) */}
        <div className="space-y-2.5 mb-5">
          <div className="p-3.5 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-[var(--brand-primary)]">
                {t('studentAccountNo')}
              </span>
              <button
                onClick={handleCopyAccountNo}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer button-text"
              >
                {copiedId ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    <span>{t('copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>{t('copyAccountNo')}</span>
                  </>
                )}
              </button>
            </div>
            <div className="text-lg font-inter font-bold text-[var(--brand-primary)] tracking-wider">
              {currentUser.accountNumber}
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between text-xs">
            <span className="text-[var(--text-secondary)] font-normal">{t('studentEmail')}</span>
            <span className="font-semibold text-[var(--text-primary)] font-inter">{currentUser.email}</span>
          </div>
        </div>

        {/* Step-by-Step Instructions */}
        <div className="mb-6 space-y-2 text-xs sm:text-sm text-[var(--text-secondary)] font-normal bengali-desc">
          <h4 className="font-semibold text-[var(--text-heading)] flex items-center gap-1.5 app-heading">
            <HelpCircle className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{t('enrollmentInstructionsHeader')}</span>
          </h4>
          <p className="pl-5 leading-relaxed">{t('enrollStep1')}</p>
          <p className="pl-5 leading-relaxed">{t('enrollStep2')}</p>
          <p className="pl-5 leading-relaxed">{t('enrollStep3')}</p>
        </div>

        {/* Generated Enrollment Request Status Card */}
        {createdRequestId ? (
          <div className="mb-4 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 space-y-2.5 animate-fadeIn">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 flex-shrink-0" />
                <span>ভর্তি রিকোয়েস্ট তৈরি হয়েছে</span>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-600 border border-amber-500/20">
                অ্যাডমিন অনুমোদনের অপেক্ষায়
              </span>
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] space-y-1">
              <div>
                রিকোয়েস্ট আইডি:{' '}
                <span className="font-mono font-bold text-[var(--text-primary)]">#{createdRequestId.slice(0, 10)}</span>
              </div>
              <div>অ্যাডমিনকে মেসেজ পাঠালে এই লিংকটির মাধ্যমে সরাসরি ১-ক্লিকে ভর্তি নিশ্চিত করা যাবে।</div>
            </div>
            {createdConfirmLink && (
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(createdConfirmLink);
                  showToast('অ্যাডমিন ভেরিফিকেশন লিংক কপি করা হয়েছে!', 'success');
                }}
                className="w-full py-2 px-3 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-emerald-500/30 text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>অ্যাডমিন কনফার্মেশন লিংক কপি করুন</span>
              </button>
            )}
          </div>
        ) : (
          <div className="mb-4">
            <button
              type="button"
              disabled={isCreatingRequest}
              onClick={() => ensureEnrollmentRequest('manual')}
              className="w-full py-2.5 px-3 rounded-2xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-dashed border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--brand-primary)] flex items-center justify-center gap-2 transition-all cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span>
                {isCreatingRequest
                  ? 'লিংক প্রস্তুত হচ্ছে...'
                  : 'ভর্তি রিকোয়েস্ট ও নিশ্চিতকরণ লিংক আগে থেকে তৈরি করুন'}
              </span>
            </button>
          </div>
        )}

        {/* Action Buttons: WhatsApp & Telegram */}
        <div className="space-y-2.5">
          {/* WhatsApp Primary Contact Button (Displays Nexora Education, hiding phone number) */}
          <button
            id="whatsapp-enrollment-action-btn"
            onClick={handleOpenWhatsApp}
            className="w-full py-3.5 px-4 rounded-2xl bg-[#25D366] hover:bg-[#20bd5a] text-white font-semibold text-sm flex items-center justify-center gap-2.5 shadow-md active:scale-[0.98] transition-all cursor-pointer button-text"
          >
            <MessageCircle className="w-4 h-4 fill-white" />
            <span>
              {language === 'bn'
                ? `হোয়াটসঅ্যাপে পাঠান (${waDisplayName})`
                : `Send via WhatsApp (${waDisplayName})`}
            </span>
          </button>

          {/* Telegram Contact Button */}
          <button
            id="telegram-enrollment-action-btn"
            onClick={handleOpenTelegram}
            className="w-full py-3 px-4 rounded-2xl bg-[#229ED9] hover:bg-[#1d8dc3] text-white font-semibold text-sm flex items-center justify-center gap-2.5 shadow-md active:scale-[0.98] transition-all cursor-pointer button-text"
          >
            <Send className="w-4 h-4" />
            <span>
              {language === 'bn'
                ? `টেলিগ্রামে পাঠান (${tgDisplayName})`
                : `Send via Telegram (${tgDisplayName})`}
            </span>
          </button>

          {/* Copy Formatted Message Button */}
          <button
            id="copy-enrollment-message-btn"
            type="button"
            onClick={handleCopyEnrollmentMessage}
            className="w-full py-2 px-4 rounded-2xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center gap-2 active:scale-98 transition-all cursor-pointer button-text"
          >
            {copiedMessage ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500" />
                <span className="text-emerald-600 dark:text-emerald-400">মেসেজ টেক্সট কপি করা হয়েছে!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>মেসেজ কপি করুন (Copy Message Text)</span>
              </>
            )}
          </button>

          <button
            id="cancel-enrollment-modal-btn"
            onClick={handleCloseAll}
            className="w-full py-2.5 px-4 rounded-2xl btn-nexora-secondary text-xs font-semibold active:scale-98 transition-colors cursor-pointer button-text"
          >
            {t('close')}
          </button>
        </div>

        {/* Contact Channels Footer (Hides phone number, shows brand name) */}
        <div className="mt-4 pt-3 border-t border-[var(--border-color)] flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)] font-normal text-center">
          <span>
            হোয়াটসঅ্যাপ: <span className="font-semibold text-emerald-600 dark:text-emerald-400">{waDisplayName}</span>
          </span>
          <span>•</span>
          <span>
            টেলিগ্রাম: <span className="font-semibold text-sky-600 dark:text-sky-400">{tgDisplayName}</span>
          </span>
        </div>

        {/* Admin Quick Handle Editor (Visible to Admins only) */}
        {currentUser?.role === 'admin' && (
          <div className="mt-3 pt-2 text-center">
            {!showAdminQuickEditor ? (
              <button
                type="button"
                onClick={() => {
                  setQuickWa(rawWaNumber);
                  setQuickWaName(waDisplayName);
                  setQuickTg(rawTgUser);
                  setQuickTgName(tgDisplayName);
                  setShowAdminQuickEditor(true);
                }}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
              >
                <Settings className="w-3 h-3" />
                <span>অ্যাডমিন: হোয়াটসঅ্যাপ নম্বর ও প্রদর্শনী নাম পরিবর্তন করুন</span>
              </button>
            ) : (
              <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2.5 text-left animate-in fade-in duration-150">
                <div className="flex items-center justify-between text-xs font-bold text-[var(--text-heading)]">
                  <span>অ্যাডমিন কন্টাক্ট কনফিগারেশন</span>
                  <button
                    type="button"
                    onClick={() => setShowAdminQuickEditor(false)}
                    className="text-[11px] text-rose-500 hover:underline cursor-pointer"
                  >
                    বাতিল
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">হোয়াটসঅ্যাপ নম্বর (গোপন):</label>
                    <input
                      type="text"
                      value={quickWa}
                      onChange={(e) => setQuickWa(e.target.value)}
                      placeholder="+8801306556832"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-semibold text-[var(--text-primary)]"
                    />
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5">শিক্ষার্থীরা নম্বরটি দেখতে পাবে না</p>
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">হোয়াটসঅ্যাপ প্রদর্শনী নাম:</label>
                    <input
                      type="text"
                      value={quickWaName}
                      onChange={(e) => setQuickWaName(e.target.value)}
                      placeholder="Nexora Education"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)]"
                    />
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5">শিক্ষার্থীদের এই নামটি প্রদর্শিত হবে</p>
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">টেলিগ্রাম ইউজারনেম:</label>
                    <input
                      type="text"
                      value={quickTg}
                      onChange={(e) => setQuickTg(e.target.value)}
                      placeholder="RaufurRahim"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-mono font-semibold text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">টেলিগ্রাম প্রদর্শনী নাম:</label>
                    <input
                      type="text"
                      value={quickTgName}
                      onChange={(e) => setQuickTgName(e.target.value)}
                      placeholder="@RaufurRahim"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)]"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isQuickSaving}
                  onClick={handleQuickSaveContacts}
                  className="w-full py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 shadow-sm"
                >
                  {isQuickSaving ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>সংরক্ষণ হচ্ছে...</span>
                    </>
                  ) : (
                    <span>পরিবর্তন সংরক্ষণ করুন (Save Settings)</span>
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
