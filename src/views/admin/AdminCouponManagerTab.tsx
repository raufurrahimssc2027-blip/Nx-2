import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { Coupon, Course } from '../../types';
import { AnimatedView } from '../../components/common/AnimatedView';
import { db, auth } from '../../lib/firebase';
import {
  collection,
  onSnapshot,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { sanitizeFirestoreData, buildSafeCoupon } from '../../lib/firestoreUtils';
import { resolveCoursePricing } from '../../lib/coursePricing';
import {
  Tag,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  XCircle,
  Clock,
  Percent,
  Layers,
  Edit2,
  Trash2,
  Copy,
  Check,
  Calendar,
  Users,
  AlertCircle,
  X,
  Sparkles,
  TrendingUp,
  BookOpen,
} from 'lucide-react';

interface AdminCouponManagerTabProps {
  courses: Course[];
}

export const AdminCouponManagerTab: React.FC<AdminCouponManagerTabProps> = ({ courses }) => {
  const { language, t } = useLanguage();
  const { showToast } = useApp();

  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'inactive' | 'expired'>('all');

  // Modal states
  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [editingCoupon, setEditingCoupon] = useState<Coupon | null>(null);
  const [couponToDelete, setCouponToDelete] = useState<Coupon | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Form states for Create/Edit
  const [formCode, setFormCode] = useState<string>('');
  const [formDiscountValue, setFormDiscountValue] = useState<number>(20);
  const [formAppliesToAll, setFormAppliesToAll] = useState<boolean>(true);
  const [formSelectedCourseIds, setFormSelectedCourseIds] = useState<string[]>([]);
  const [formActive, setFormActive] = useState<boolean>(true);
  const [formHasUsageLimit, setFormHasUsageLimit] = useState<boolean>(false);
  const [formUsageLimit, setFormUsageLimit] = useState<string>('');
  const [formHasExpiry, setFormHasExpiry] = useState<boolean>(false);
  const [formExpiryDate, setFormExpiryDate] = useState<string>('');
  const [formError, setFormError] = useState<string>('');

  // Course search filter inside modal
  const [courseSearchModal, setCourseSearchModal] = useState<string>('');

  // Real-time Firestore listener for /coupons
  useEffect(() => {
    setIsLoading(true);
    const unsubCoupons = onSnapshot(
      collection(db, 'coupons'),
      (snapshot) => {
        const list: Coupon[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          list.push({
            id: docSnap.id,
            code: (data.code || docSnap.id).toUpperCase(),
            discountType: 'percentage',
            discountValue: typeof data.discountValue === 'number' ? data.discountValue : 20,
            applicableCourseIds: Array.isArray(data.applicableCourseIds) ? data.applicableCourseIds : [],
            appliesToAllCourses: data.appliesToAllCourses !== undefined ? Boolean(data.appliesToAllCourses) : true,
            active: data.active !== undefined ? Boolean(data.active) : true,
            usageLimit: typeof data.usageLimit === 'number' ? data.usageLimit : null,
            usedCount: typeof data.usedCount === 'number' ? data.usedCount : 0,
            expiresAt: data.expiresAt || null,
            createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || new Date().toISOString(),
            updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : data.updatedAt || new Date().toISOString(),
            createdBy: data.createdBy || 'Admin',
          });
        });

        // Sort: newest first
        list.sort((a, b) => {
          const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return tB - tA;
        });

        setCoupons(list);
        setIsLoading(false);
      },
      (err) => {
        console.warn('[Firestore Coupons error]:', err);
        setIsLoading(false);
      }
    );

    return () => unsubCoupons();
  }, []);

  // Copy code to clipboard
  const handleCopyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    showToast(`${code} ক্লিপবোর্ডে কপি করা হয়েছে`, 'success');
    setTimeout(() => setCopiedCode(null), 2500);
  };

  // Open Create Modal
  const handleOpenCreateModal = () => {
    setEditingCoupon(null);
    setFormCode('');
    setFormDiscountValue(20);
    setFormAppliesToAll(true);
    setFormSelectedCourseIds([]);
    setFormActive(true);
    setFormHasUsageLimit(false);
    setFormUsageLimit('');
    setFormHasExpiry(false);
    setFormExpiryDate('');
    setFormError('');
    setCourseSearchModal('');
    setIsCreateModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEditModal = (coupon: Coupon) => {
    setEditingCoupon(coupon);
    setFormCode(coupon.code);
    setFormDiscountValue(coupon.discountValue);
    setFormAppliesToAll(coupon.appliesToAllCourses);
    setFormSelectedCourseIds(coupon.applicableCourseIds || []);
    setFormActive(coupon.active);
    setFormHasUsageLimit(coupon.usageLimit !== null && coupon.usageLimit > 0);
    setFormUsageLimit(coupon.usageLimit ? String(coupon.usageLimit) : '');
    setFormHasExpiry(Boolean(coupon.expiresAt));
    if (coupon.expiresAt) {
      try {
        const d = new Date(coupon.expiresAt);
        const isoLocal = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        setFormExpiryDate(isoLocal);
      } catch {
        setFormExpiryDate('');
      }
    } else {
      setFormExpiryDate('');
    }
    setFormError('');
    setCourseSearchModal('');
    setIsCreateModalOpen(true);
  };

  // Toggle active/inactive status directly
  const handleToggleStatus = async (coupon: Coupon) => {
    try {
      const couponRef = doc(db, 'coupons', coupon.id);
      await updateDoc(couponRef, {
        active: !coupon.active,
        updatedAt: serverTimestamp(),
      });
      showToast(t('couponStatusUpdated'), 'success');
    } catch (err: any) {
      console.error('[Error updating coupon status]:', err);
      showToast('কুপন স্ট্যাটাস আপডেট করতে সমস্যা হয়েছে', 'error');
    }
  };

  // Delete coupon
  const handleDeleteCouponConfirm = async () => {
    if (!couponToDelete) return;
    try {
      const couponRef = doc(db, 'coupons', couponToDelete.id);
      await deleteDoc(couponRef);
      showToast(t('couponDeleted'), 'success');
      setCouponToDelete(null);
    } catch (err: any) {
      console.error('[Error deleting coupon]:', err);
      showToast('কুপন মুছে ফেলা সম্ভব হয়নি', 'error');
    }
  };

  // Submit Create or Edit Coupon
  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const cleanCode = formCode.trim().toUpperCase();
    if (!cleanCode) {
      setFormError('অনুগ্রহ করে কুপন কোড প্রদান করুন।');
      return;
    }

    // Check for duplicate code (if creating new, or if changing code in edit)
    const duplicate = coupons.find(
      (c) => c.code.toUpperCase() === cleanCode && (!editingCoupon || c.id !== editingCoupon.id)
    );
    if (duplicate) {
      setFormError(t('duplicateCouponCode'));
      return;
    }

    if (formDiscountValue < 1 || formDiscountValue > 100) {
      setFormError('ছাড়ের শতাংশ ১% থেকে ১০০% এর মধ্যে হতে হবে।');
      return;
    }

    if (!formAppliesToAll && formSelectedCourseIds.length === 0) {
      setFormError('অনুগ্রহ করে অন্তত একটি প্রযোজ্য কোর্স নির্বাচন করুন অথবা "সব কোর্স" সিলেক্ট করুন।');
      return;
    }

    let limitNum: number | null = null;
    if (formHasUsageLimit) {
      const parsed = parseInt(formUsageLimit, 10);
      if (isNaN(parsed) || parsed < 1) {
        setFormError('ব্যবহারের সীমা একটি ধনাত্মক পূর্ণসংখ্যা হতে হবে।');
        return;
      }
      limitNum = parsed;
    }

    let expiryIso: string | null = null;
    if (formHasExpiry && formExpiryDate) {
      try {
        const d = new Date(formExpiryDate);
        if (isNaN(d.getTime())) {
          setFormError('সঠিক মেয়াদ শেষের তারিখ ও সময় নির্বাচন করুন।');
          return;
        }
        expiryIso = d.toISOString();
      } catch {
        setFormError('সঠিক মেয়াদ শেষের তারিখ ও সময় নির্বাচন করুন।');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const couponId = editingCoupon?.id || `coupon_${cleanCode.toLowerCase()}_${Date.now()}`;
      const couponData = buildSafeCoupon({
        id: couponId,
        code: cleanCode,
        discountType: 'percentage',
        discountValue: formDiscountValue,
        appliesToAllCourses: formAppliesToAll,
        applicableCourseIds: formAppliesToAll ? [] : formSelectedCourseIds,
        active: formActive,
        usageLimit: limitNum,
        usedCount: editingCoupon?.usedCount || 0,
        expiresAt: expiryIso,
        createdBy: editingCoupon?.createdBy || auth.currentUser?.email || 'admin',
      });

      const couponDocRef = doc(db, 'coupons', couponId);
      await setDoc(
        couponDocRef,
        sanitizeFirestoreData({
          ...couponData,
          createdAt: editingCoupon ? editingCoupon.createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
        { merge: true }
      );

      showToast(editingCoupon ? t('couponUpdated') : t('couponCreated'), 'success');
      setIsCreateModalOpen(false);
      setEditingCoupon(null);
    } catch (err: any) {
      console.error('[Error saving coupon]:', err);
      setFormError(err.message || 'কুপন সংরক্ষণ করতে সমস্যা হয়েছে।');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filtered & Searched coupons list
  const filteredCoupons = useMemo(() => {
    return coupons.filter((coupon) => {
      // Status filter
      const isExpired = coupon.expiresAt ? new Date(coupon.expiresAt).getTime() < Date.now() : false;
      if (filterStatus === 'active' && (!coupon.active || isExpired)) return false;
      if (filterStatus === 'inactive' && coupon.active) return false;
      if (filterStatus === 'expired' && !isExpired) return false;

      // Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const codeMatch = coupon.code.toLowerCase().includes(query);
        const discountMatch = `${coupon.discountValue}%`.includes(query);
        const courseMatch = coupon.applicableCourseIds.some((cId) => {
          const found = courses.find((c) => c.id === cId);
          return (
            found?.title.toLowerCase().includes(query) ||
            found?.titleBn.toLowerCase().includes(query)
          );
        });
        if (!codeMatch && !discountMatch && !courseMatch) return false;
      }

      return true;
    });
  }, [coupons, filterStatus, searchQuery, courses]);

  // Statistics calculation
  const stats = useMemo(() => {
    const total = coupons.length;
    const now = Date.now();
    const activeCount = coupons.filter(
      (c) => c.active && (!c.expiresAt || new Date(c.expiresAt).getTime() >= now)
    ).length;
    const totalUsed = coupons.reduce((sum, c) => sum + (c.usedCount || 0), 0);
    const maxDiscount = coupons.length > 0 ? Math.max(...coupons.map((c) => c.discountValue)) : 0;

    return {
      total,
      activeCount,
      totalUsed,
      maxDiscount,
    };
  }, [coupons]);

  // Filtered courses in modal
  const filteredModalCourses = useMemo(() => {
    if (!courseSearchModal.trim()) return courses;
    const q = courseSearchModal.toLowerCase();
    return courses.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.titleBn.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q)
    );
  }, [courses, courseSearchModal]);

  return (
    <div id="admin-coupon-manager" className="space-y-6">
      {/* Header Banner */}
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-[var(--border-color)]">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center">
                <Tag className="w-4 h-4" />
              </div>
              <h2 className="nx-h2 text-[var(--text-heading)] app-heading">
                {t('couponManagement')}
              </h2>
            </div>
            <p className="text-xs text-[var(--text-secondary)] font-normal bengali-desc">
              {t('couponManagementSubtitle')}
            </p>
          </div>

          <button
            id="btn-create-coupon"
            onClick={handleOpenCreateModal}
            className="px-5 py-2.5 rounded-2xl btn-nexora-primary text-xs font-semibold shadow-md active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer button-text"
          >
            <Plus className="w-4 h-4" />
            <span>{t('createCoupon')}</span>
          </button>
        </div>
      </AnimatedView>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <AnimatedView staggerIndex={0} className="h-full">
          <div className="p-4 rounded-2xl glass-panel shadow-2xs border border-[var(--border-color)] h-full">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">{t('totalCoupons')}</span>
              <Tag className="w-4 h-4 text-[var(--brand-primary)]" />
            </div>
            <div className="text-xl font-bold font-inter text-[var(--text-heading)]">{stats.total}</div>
          </div>
        </AnimatedView>

        <AnimatedView staggerIndex={1} className="h-full">
          <div className="p-4 rounded-2xl glass-panel shadow-2xs border border-[var(--border-color)] h-full">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">{t('activeCoupons')}</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            </div>
            <div className="text-xl font-bold font-inter text-emerald-600 dark:text-emerald-400">
              {stats.activeCount}
            </div>
          </div>
        </AnimatedView>

        <AnimatedView staggerIndex={2} className="h-full">
          <div className="p-4 rounded-2xl glass-panel shadow-2xs border border-[var(--border-color)] h-full">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">{t('totalCouponsUsed')}</span>
              <Users className="w-4 h-4 text-blue-500" />
            </div>
            <div className="text-xl font-bold font-inter text-[var(--text-heading)]">{stats.totalUsed}</div>
          </div>
        </AnimatedView>

        <AnimatedView staggerIndex={3} className="h-full">
          <div className="p-4 rounded-2xl glass-panel shadow-2xs border border-[var(--border-color)] h-full">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">{t('maxDiscountGiven')}</span>
              <Percent className="w-4 h-4 text-purple-500" />
            </div>
            <div className="text-xl font-bold font-inter text-purple-600 dark:text-purple-400">
              {stats.maxDiscount}%
            </div>
          </div>
        </AnimatedView>
      </div>

      {/* Search & Filter Controls */}
      <AnimatedView staggerIndex={1}>
        <div className="p-4 rounded-2xl glass-panel shadow-2xs flex flex-col sm:flex-row gap-3 items-center justify-between border border-[var(--border-color)]">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('couponSearchPlaceholder')}
            className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 w-full sm:w-auto overflow-x-auto pb-1 sm:pb-0">
          <button
            onClick={() => setFilterStatus('all')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
              filterStatus === 'all'
                ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t('filterAll')} ({coupons.length})
          </button>
          <button
            onClick={() => setFilterStatus('active')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
              filterStatus === 'active'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t('statusActive')}
          </button>
          <button
            onClick={() => setFilterStatus('inactive')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
              filterStatus === 'inactive'
                ? 'bg-slate-700 text-white shadow-xs'
                : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t('statusInactive')}
          </button>
          <button
            onClick={() => setFilterStatus('expired')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
              filterStatus === 'expired'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t('expiryDate')}
          </button>
        </div>
        </div>
      </AnimatedView>

      {/* Coupon List Table / Cards */}
      {isLoading ? (
        <AnimatedView>
          <div className="p-12 text-center glass-panel rounded-3xl">
            <div className="w-8 h-8 border-3 border-[var(--brand-primary)] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-xs text-[var(--text-secondary)]">কুপন ডাটা লোড হচ্ছে...</p>
          </div>
        </AnimatedView>
      ) : filteredCoupons.length === 0 ? (
        <AnimatedView>
          <div className="p-12 text-center glass-panel rounded-3xl border border-[var(--border-color)]">
            <Tag className="w-12 h-12 text-[var(--text-muted)] mx-auto mb-3 opacity-40" />
            <h3 className="nx-h3 text-[var(--text-heading)] mb-1">{t('noCouponsFound')}</h3>
            <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto mb-5 font-normal">
              {t('noCouponsFoundDesc')}
            </p>
            <button
              onClick={handleOpenCreateModal}
              className="px-5 py-2.5 rounded-2xl btn-nexora-primary text-xs font-semibold inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>{t('createCoupon')}</span>
            </button>
          </div>
        </AnimatedView>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredCoupons.map((coupon, idx) => {
            const isExpired = coupon.expiresAt ? new Date(coupon.expiresAt).getTime() < Date.now() : false;
            const isLimitReached = coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit;
            const isFullyActive = coupon.active && !isExpired && !isLimitReached;

            // Resolve course names
            const applicableCourseTitles = coupon.appliesToAllCourses
              ? t('allCoursesApplicable')
              : coupon.applicableCourseIds
                  .map((id) => {
                    const c = courses.find((crs) => crs.id === id);
                    return c ? (language === 'bn' ? c.titleBn : c.title) : id;
                  })
                  .join(', ');

            return (
              <AnimatedView key={coupon.id} staggerIndex={idx} className="h-full">
                <div
                  className={`p-5 rounded-3xl glass-panel shadow-sm border transition-all relative flex flex-col justify-between h-full ${
                    !isFullyActive
                      ? 'border-slate-300 dark:border-slate-800 opacity-80'
                      : 'border-[var(--brand-primary)]/30 hover:border-[var(--brand-primary)]/60'
                  }`}
                >
                <div>
                  {/* Top Bar: Code Badge + Discount Badge + Status */}
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-2">
                      <div className="px-3.5 py-1.5 rounded-xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/30 flex items-center gap-2">
                        <Tag className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                        <span className="font-mono font-bold text-sm tracking-wider text-[var(--brand-primary)]">
                          {coupon.code}
                        </span>
                        <button
                          onClick={() => handleCopyCode(coupon.code)}
                          title="Copy Code"
                          className="text-[var(--brand-primary)] hover:text-blue-700 cursor-pointer"
                        >
                          {copiedCode === coupon.code ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      <span className="px-2.5 py-1 rounded-xl text-xs font-bold bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                        {coupon.discountValue}% OFF
                      </span>
                    </div>

                    {/* Status Badge & Toggle */}
                    <button
                      onClick={() => handleToggleStatus(coupon)}
                      title="Toggle Status"
                      className="cursor-pointer"
                    >
                      {isExpired ? (
                        <span className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          <span>{t('couponExpired')}</span>
                        </span>
                      ) : isLimitReached ? (
                        <span className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" />
                          <span>{t('couponLimitReached')}</span>
                        </span>
                      ) : coupon.active ? (
                        <span className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{t('statusActive')}</span>
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-300 dark:border-slate-700 flex items-center gap-1">
                          <XCircle className="w-3 h-3" />
                          <span>{t('statusInactive')}</span>
                        </span>
                      )}
                    </button>
                  </div>

                  {/* Applicable Courses Info */}
                  <div className="mb-3 space-y-1">
                    <span className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                      {t('applicableCourses')}:
                    </span>
                    <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]">
                      {coupon.appliesToAllCourses ? (
                        <div className="flex items-center gap-1.5 font-medium text-[var(--brand-primary)]">
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>{t('allCoursesApplicable')}</span>
                        </div>
                      ) : (
                        <div className="flex items-start gap-1.5">
                          <BookOpen className="w-3.5 h-3.5 text-blue-500 mt-0.5 flex-shrink-0" />
                          <span className="line-clamp-2 leading-relaxed">{applicableCourseTitles}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Usage & Expiry Details */}
                  <div className="grid grid-cols-2 gap-2 text-xs py-2 border-t border-[var(--border-color)]">
                    <div>
                      <span className="text-[11px] text-[var(--text-secondary)] block font-medium">
                        {t('usageLimit')}:
                      </span>
                      <div className="font-semibold text-[var(--text-primary)] font-inter mt-0.5 flex items-center gap-1">
                        <Users className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <span>
                          {coupon.usedCount} /{' '}
                          {coupon.usageLimit !== null ? coupon.usageLimit : t('unlimited')}
                        </span>
                      </div>
                    </div>

                    <div>
                      <span className="text-[11px] text-[var(--text-secondary)] block font-medium">
                        {t('expiryDate')}:
                      </span>
                      <div className="font-semibold text-[var(--text-primary)] font-inter mt-0.5 flex items-center gap-1 text-[11.5px]">
                        <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <span>
                          {coupon.expiresAt
                            ? new Date(coupon.expiresAt).toLocaleDateString('bn-BD', {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              })
                            : t('noExpiry')}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Card Actions Footer */}
                <div className="pt-3 border-t border-[var(--border-color)] flex items-center justify-between gap-2 mt-3">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {coupon.createdAt
                      ? new Date(coupon.createdAt).toLocaleDateString()
                      : ''}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleOpenEditModal(coupon)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-primary)] hover:bg-[var(--surface-tertiary)] text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>{t('editCoupon')}</span>
                    </button>

                    <button
                      onClick={() => setCouponToDelete(coupon)}
                      className="p-1.5 rounded-xl text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-all cursor-pointer"
                      title={t('deleteCoupon')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                </div>
              </AnimatedView>
            );
          })}
        </div>
      )}

      {/* Create / Edit Coupon Modal */}
      {isCreateModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-hidden overscroll-none"
          onClick={() => setIsCreateModalOpen(false)}
        >
          <div
            className="w-full max-w-xl glass-panel-solid rounded-3xl shadow-2xl p-5 sm:p-6 max-h-[90dvh] overflow-y-auto overscroll-contain border border-[var(--border-color)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center">
                  <Tag className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="nx-h3 text-[var(--text-heading)] app-heading">
                    {editingCoupon ? t('editCoupon') : t('createCoupon')}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {editingCoupon ? `Editing: ${editingCoupon.code}` : 'ফায়ারস্টোরে নতুন কুপন সংরক্ষণ'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="mt-4 space-y-4">
              {formError && (
                <div className="p-3 rounded-2xl bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Coupon Code */}
              <div>
                <label className="text-xs font-semibold text-[var(--text-heading)] block mb-1">
                  {t('couponCode')} *
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                    placeholder="SAVE20"
                    maxLength={20}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-sm font-mono font-bold tracking-wider text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40 uppercase"
                    required
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-[var(--text-muted)] uppercase">
                    Uppercase
                  </span>
                </div>
              </div>

              {/* Discount Percentage */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-[var(--text-heading)]">
                    {t('discountPercentage')} (%) *
                  </label>
                  <span className="text-sm font-bold font-inter text-[var(--brand-primary)]">
                    {formDiscountValue}%
                  </span>
                </div>

                <div className="space-y-2">
                  <input
                    type="range"
                    min={1}
                    max={100}
                    value={formDiscountValue}
                    onChange={(e) => setFormDiscountValue(Number(e.target.value))}
                    className="w-full accent-[var(--brand-primary)] cursor-pointer"
                  />

                  {/* Preset quick buttons */}
                  <div className="flex items-center gap-2">
                    {[5, 10, 20, 30, 50, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setFormDiscountValue(pct)}
                        className={`flex-1 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                          formDiscountValue === pct
                            ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                            : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Course Selection */}
              <div className="space-y-2 pt-2 border-t border-[var(--border-color)]">
                <label className="text-xs font-semibold text-[var(--text-heading)] block">
                  {t('applicableCourses')} *
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setFormAppliesToAll(true);
                      setFormSelectedCourseIds([]);
                    }}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                      formAppliesToAll
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-primary)] shadow-xs'
                        : 'border-[var(--border-color)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-xs mb-0.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{t('allCoursesApplicable')}</span>
                    </div>
                    <p className="text-[11px] opacity-80">প্ল্যাটফর্মের সকল পেইড কোর্সে কাজ করবে</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFormAppliesToAll(false)}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                      !formAppliesToAll
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-primary)] shadow-xs'
                        : 'border-[var(--border-color)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-semibold text-xs mb-0.5">
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>{t('specificCoursesApplicable')}</span>
                    </div>
                    <p className="text-[11px] opacity-80">
                      {formSelectedCourseIds.length} টি কোর্স নির্বাচিত
                    </p>
                  </button>
                </div>

                {/* Specific Course Multi-Select Box */}
                {!formAppliesToAll && (
                  <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2 mt-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                      <input
                        type="text"
                        value={courseSearchModal}
                        onChange={(e) => setCourseSearchModal(e.target.value)}
                        placeholder="কোর্স সার্চ করুন..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-[var(--surface-tertiary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
                      />
                    </div>

                    <div className="max-h-44 overflow-y-auto space-y-1 pr-1">
                      {filteredModalCourses.map((course) => {
                        const isChecked = formSelectedCourseIds.includes(course.id);
                        return (
                          <label
                            key={course.id}
                            className={`flex items-center gap-2.5 p-2 rounded-xl text-xs cursor-pointer transition-colors ${
                              isChecked
                                ? 'bg-[var(--brand-soft)] text-[var(--brand-primary)] font-semibold'
                                : 'hover:bg-[var(--surface-tertiary)] text-[var(--text-secondary)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setFormSelectedCourseIds((prev) => [...prev, course.id]);
                                } else {
                                  setFormSelectedCourseIds((prev) => prev.filter((id) => id !== course.id));
                                }
                              }}
                              className="rounded text-[var(--brand-primary)] focus:ring-0"
                            />
                            <span className="truncate">
                              {language === 'bn' ? course.titleBn : course.title} ({(() => { const p = resolveCoursePricing(course); return p.isFree ? (language === 'bn' ? 'ফ্রি' : 'Free') : p.displayPrice; })()})
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Usage Limit & Expiry Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--border-color)]">
                {/* Usage Limit */}
                <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-[var(--text-heading)]">
                      {t('usageLimit')}
                    </label>
                    <input
                      type="checkbox"
                      checked={formHasUsageLimit}
                      onChange={(e) => setFormHasUsageLimit(e.target.checked)}
                      className="rounded text-[var(--brand-primary)]"
                    />
                  </div>
                  {formHasUsageLimit ? (
                    <input
                      type="number"
                      min={1}
                      value={formUsageLimit}
                      onChange={(e) => setFormUsageLimit(e.target.value)}
                      placeholder="যেমন: ৫০"
                      className="w-full px-3 py-1.5 rounded-xl bg-[var(--surface-tertiary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
                      required={formHasUsageLimit}
                    />
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)]">{t('unlimited')}</p>
                  )}
                </div>

                {/* Expiry Date */}
                <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-[var(--text-heading)]">
                      {t('expiryDate')}
                    </label>
                    <input
                      type="checkbox"
                      checked={formHasExpiry}
                      onChange={(e) => setFormHasExpiry(e.target.checked)}
                      className="rounded text-[var(--brand-primary)]"
                    />
                  </div>
                  {formHasExpiry ? (
                    <input
                      type="datetime-local"
                      value={formExpiryDate}
                      onChange={(e) => setFormExpiryDate(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-xl bg-[var(--surface-tertiary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
                      required={formHasExpiry}
                    />
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)]">{t('noExpiry')}</p>
                  )}
                </div>
              </div>

              {/* Status Toggle */}
              <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-between">
                <div>
                  <span className="text-xs font-semibold text-[var(--text-heading)] block">
                    {t('couponStatus')}
                  </span>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {formActive ? 'কুপনটি অবিলম্বে ব্যবহারযোগ্য হবে' : 'কুপনটি সাময়িকভাবে বন্ধ থাকবে'}
                  </p>
                </div>

                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formActive}
                    onChange={(e) => setFormActive(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-slate-300 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                </label>
              </div>

              {/* Modal Buttons */}
              <div className="flex items-center gap-2 pt-3 border-t border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="flex-1 py-2.5 rounded-2xl btn-nexora-secondary text-xs font-semibold cursor-pointer"
                >
                  {t('close')}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 py-2.5 rounded-2xl btn-nexora-primary text-xs font-semibold shadow-md cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting
                    ? 'সংরক্ষণ হচ্ছে...'
                    : editingCoupon
                    ? t('couponUpdated')
                    : t('createCoupon')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {couponToDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-md flex items-center justify-center p-4 overflow-hidden overscroll-none"
          onClick={() => setCouponToDelete(null)}
        >
          <div
            className="w-full max-w-md glass-panel-solid rounded-3xl p-6 shadow-2xl border border-[var(--border-color)] space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1.5">
              <h3 className="nx-h3 text-[var(--text-heading)] app-heading">
                {t('confirmDeleteCouponTitle')}
              </h3>
              <p className="text-xs text-[var(--text-secondary)] font-normal bengali-desc">
                {t('confirmDeleteCouponDesc')}
              </p>
              <div className="p-2 rounded-xl bg-[var(--surface-secondary)] font-mono font-bold text-sm text-rose-600 mt-2">
                {couponToDelete.code} ({couponToDelete.discountValue}% OFF)
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                onClick={() => setCouponToDelete(null)}
                className="flex-1 py-2.5 rounded-2xl btn-nexora-secondary text-xs font-semibold cursor-pointer"
              >
                {t('close')}
              </button>
              <button
                onClick={handleDeleteCouponConfirm}
                className="flex-1 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-md active:scale-95 transition-all cursor-pointer"
              >
                {t('deleteCoupon')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
