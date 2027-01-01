import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { TopBar } from '../components/common/TopBar';
import { AnimatedView } from '../components/common/AnimatedView';
import {
  ReferralRecord,
  WalletTransaction,
  StudentWalletSummary,
  Course,
} from '../types';
import {
  calculateWalletBalances,
  claimAndAssignUniqueReferralCode,
} from '../lib/referralService';
import { db } from '../lib/firebase';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { getCachedViewDataSync, hasCachedViewDataSync, setCachedViewData } from '../lib/appViewCache';
import {
  Copy,
  Check,
  Share2,
  Wallet,
  Users,
  Sparkles,
  BookOpen,
  ArrowRight,
  Receipt,
  CheckCircle2,
  Clock,
  AlertCircle,
} from 'lucide-react';

export const ReferralEarnView: React.FC = () => {
  const { language, t } = useLanguage();
  const { currentUser, navigateTo, showToast, courses: globalCourses } = useApp();

  const studentUid = currentUser?.uid || currentUser?.id || '';

  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [myReferrals, setMyReferrals] = useState<ReferralRecord[]>(() =>
    studentUid ? getCachedViewDataSync<ReferralRecord[]>(`u:${studentUid}:referrals`) ?? [] : []
  );
  const [referredUsersCount, setReferredUsersCount] = useState<number>(0);
  const [resolvedCode, setResolvedCode] = useState<string>(currentUser?.referralCode || '');
  const [walletSummary, setWalletSummary] = useState<StudentWalletSummary>(
    () =>
      (studentUid ? getCachedViewDataSync<StudentWalletSummary>(`u:${studentUid}:walletSummary`) : undefined) ?? {
        availableBalance: 0,
        pendingBalance: 0,
        totalEarned: 0,
        totalWithdrawn: 0,
      }
  );
  const [isLoading, setIsLoading] = useState<boolean>(
    () => Boolean(studentUid && !hasCachedViewDataSync(`u:${studentUid}:referrals`))
  );

  // Ensure unique referral code is loaded or claimed
  useEffect(() => {
    if (currentUser?.referralCode) {
      setResolvedCode(currentUser.referralCode);
    } else if (studentUid) {
      claimAndAssignUniqueReferralCode(
        studentUid,
        currentUser?.name,
        currentUser?.accountNumber
      ).then((code) => {
        if (code) setResolvedCode(code);
      }).catch((err) => {
        console.warn('Error fetching referral code:', err);
      });
    }
  }, [currentUser?.referralCode, studentUid, currentUser?.name, currentUser?.accountNumber]);

  const myCode = resolvedCode || currentUser?.referralCode || 'NX12345';
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://nexora.app';
  const shareLink = `${origin}/?ref=${myCode}`;

  // Reuse live courses already synchronized by AppContext (avoids duplicate Firestore listener)
  const effectiveCourses = globalCourses || [];

  // Filter only active courses with referral enabled
  const activeReferralCourses = useMemo(() => {
    return effectiveCourses.filter((c) => {
      if (c.referralEnabled !== undefined) return Boolean(c.referralEnabled);
      return Boolean(c.referralCommissionEnabled ?? c.referralDiscountEnabled ?? false);
    });
  }, [effectiveCourses]);

  // Check if all active referral courses share the EXACT same policy (CASE A vs CASE B)
  const policyResolution = useMemo(() => {
    if (activeReferralCourses.length === 0) {
      return { isUniform: true, uniformPolicy: null, courseGroups: [] };
    }

    const first = activeReferralCourses[0];
    const firstDiscType = first.studentDiscountType || 'percentage';
    const firstDiscVal = first.studentDiscountValue ?? 0;
    const firstCommType = first.referrerCommissionType || 'percentage';
    const firstCommVal = first.referrerCommissionValue ?? 0;

    let isUniform = true;

    for (const c of activeReferralCourses) {
      const dType = c.studentDiscountType || 'percentage';
      const dVal = c.studentDiscountValue ?? 0;
      const cType = c.referrerCommissionType || 'percentage';
      const cVal = c.referrerCommissionValue ?? 0;

      if (dType !== firstDiscType || dVal !== firstDiscVal || cType !== firstCommType || cVal !== firstCommVal) {
        isUniform = false;
        break;
      }
    }

    if (isUniform) {
      return {
        isUniform: true,
        uniformPolicy: {
          discountType: firstDiscType,
          discountValue: firstDiscVal,
          commissionType: firstCommType,
          commissionValue: firstCommVal,
        },
        courseGroups: [],
      };
    }

    // CASE B: Group courses by policy key
    const groupsMap = new Map<string, { policy: any; courses: Course[] }>();
    for (const c of activeReferralCourses) {
      const dType = c.studentDiscountType || 'percentage';
      const dVal = c.studentDiscountValue ?? 0;
      const cType = c.referrerCommissionType || 'percentage';
      const cVal = c.referrerCommissionValue ?? 0;

      const key = `${dType}_${dVal}__${cType}_${cVal}`;
      if (!groupsMap.has(key)) {
        groupsMap.set(key, {
          policy: {
            discountType: dType,
            discountValue: dVal,
            commissionType: cType,
            commissionValue: cVal,
          },
          courses: [],
        });
      }
      groupsMap.get(key)!.courses.push(c);
    }

    return {
      isUniform: false,
      uniformPolicy: null,
      courseGroups: Array.from(groupsMap.values()),
    };
  }, [activeReferralCourses]);

  // Realtime subscription for student's referrals
  useEffect(() => {
    if (!studentUid) {
      setMyReferrals([]);
      setIsLoading(false);
      return;
    }

    const refCacheKey = `u:${studentUid}:referrals`;
    const summaryCacheKey = `u:${studentUid}:walletSummary`;
    const cachedRefs = getCachedViewDataSync<ReferralRecord[]>(refCacheKey);
    if (Array.isArray(cachedRefs)) {
      setMyReferrals(cachedRefs);
      setIsLoading(false);
    }
    const cachedSummary = getCachedViewDataSync<StudentWalletSummary>(summaryCacheKey);
    if (cachedSummary) {
      setWalletSummary(cachedSummary);
    }

    const refQuery = query(
      collection(db, 'referralTransactions'),
      where('referrerId', '==', studentUid)
    );

    const unsubRef = onSnapshot(
      refQuery,
      (snap) => {
        if (snap.empty && snap.metadata.fromCache && hasCachedViewDataSync(refCacheKey)) {
          setIsLoading(false);
          return;
        }
        const list: ReferralRecord[] = [];
        snap.forEach((d) => {
          const data = d.data();
          list.push({
            id: d.id,
            referralId: data.referralId || d.id,
            referrerId: data.referrerId,
            referrerCode: data.referrerCode,
            referrerName: data.referrerName,
            referredUserId: data.referredUserId,
            referredUserName: data.referredUserName || 'শিক্ষার্থী',
            referredUserEmail: data.referredUserEmail,
            orderId: data.orderId,
            courseId: data.courseId,
            courseTitle: data.courseTitle,
            coursePrice: data.coursePrice,
            commissionAmount: data.commissionAmount,
            status: data.status,
            createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || new Date().toISOString(),
          } as ReferralRecord);
        });
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setMyReferrals(list);
        setCachedViewData(refCacheKey, list);
        setIsLoading(false);
      },
      (err) => {
        console.warn('[Referrals listener notice]:', err);
        setIsLoading(false);
      }
    );

    // Subscribe to student's walletTransactions
    const txQuery = query(
      collection(db, 'walletTransactions'),
      where('userId', '==', studentUid)
    );

    const unsubTx = onSnapshot(
      txQuery,
      (snap) => {
        if (snap.empty && snap.metadata.fromCache && hasCachedViewDataSync(summaryCacheKey)) {
          return;
        }
        const txList: WalletTransaction[] = [];
        snap.forEach((d) => txList.push(d.data() as WalletTransaction));
        const nextSummary = calculateWalletBalances(txList);
        setWalletSummary(nextSummary);
        setCachedViewData(summaryCacheKey, nextSummary);
      },
      (err) => {
        console.warn('[WalletTx listener notice]:', err);
      }
    );

    return () => {
      unsubRef();
      unsubTx();
    };
  }, [studentUid]);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(myCode);
      setCopiedCode(true);
      showToast(language === 'bn' ? 'রেফারেল কোড কপি করা হয়েছে!' : 'Referral code copied!', 'success');
      setTimeout(() => setCopiedCode(false), 2500);
    } catch {
      showToast(language === 'bn' ? 'রেফারেল কোড কপি করা হয়েছে!' : 'Referral code copied!', 'info');
    }
  };

  const handleShare = async () => {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'Nexora রেফার করুন ও আয় করুন',
          text: `নেক্সোরাতে আমার রেফারেল কোড ${myCode} ব্যবহার করে ভর্তি হন এবং ডিসকাউন্ট পান!`,
          url: shareLink,
        });
        return;
      } catch {}
    }

    try {
      await navigator.clipboard.writeText(shareLink);
      setCopiedLink(true);
      showToast(language === 'bn' ? 'রেফারেল লিংক কপি করা হয়েছে!' : 'Referral link copied!', 'success');
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      showToast(language === 'bn' ? 'রেফারেল লিংক কপি করা হয়েছে!' : 'Referral link copied!', 'info');
    }
  };

  return (
    <div id="referral-earn-view" className="min-h-screen pb-28 transition-colors">
      <TopBar title={language === 'bn' ? 'রেফার করুন ও আয় করুন' : 'Refer & Earn'} showBack={true} />

      <div className="max-w-md mx-auto px-4 pt-3 space-y-4">
        {/* Title */}
        <AnimatedView>
        <div className="text-center pt-1 pb-1">
          <h1 className="nx-h1">
            {language === 'bn' ? 'রেফার করুন ও ইনকাম করুন' : 'Refer & Earn'}
          </h1>
          <p className="nx-body text-[var(--text-secondary)] mt-1 bengali-desc">
            {language === 'bn' ? 'বন্ধুকে রেফার করুন, প্রতি এনরোলমেন্টে কমিশন ও ওয়ালেট ক্যাশ পান' : 'Share referral code, get commission on every enrollment'}
          </p>
        </div>
        </AnimatedView>

        {/* SECTION 1: MY REFERRAL CODE CARD */}
        <AnimatedView glow="emerald" glowSecondary="teal" glowIntensity="medium">
        <div className="p-4 rounded-3xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-lg space-y-3 relative overflow-hidden card-ambient-glow">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-100 uppercase tracking-wider">
              {language === 'bn' ? 'আপনার ইউনিক রেফারেল কোড' : 'Your Unique Referral Code'}
            </span>
            <div className="w-7 h-7 rounded-full bg-white/20 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-emerald-100" />
            </div>
          </div>

          <div className="flex items-center justify-between p-3 rounded-2xl bg-black/20 border border-white/20 backdrop-blur-xs">
            <span className="text-2xl font-black font-mono tracking-widest text-amber-300">
              {myCode}
            </span>
            <button
              type="button"
              onClick={handleCopyCode}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-emerald-800 text-xs font-bold transition-all active:scale-95 cursor-pointer shadow-xs"
            >
              {copiedCode ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4 text-emerald-800" />}
              <span>{copiedCode ? (language === 'bn' ? 'কপি হয়েছে' : 'Copied') : (language === 'bn' ? 'কপি করুন' : 'Copy')}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleShare}
            className="w-full py-2.5 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
            <span>{copiedLink ? (language === 'bn' ? 'লিংক কপি হয়েছে!' : 'Link Copied!') : (language === 'bn' ? 'রেফারেল লিংক শেয়ার করুন' : 'Share Referral Link')}</span>
          </button>
        </div>
        </AnimatedView>

        {/* SECTION 2: REFERRAL BENEFITS (POLICY DISPLAY) */}
        <div className="space-y-3">
          <AnimatedView>
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <BookOpen className="w-3.5 h-3.5" />
            </div>
            <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)]">
              {language === 'bn' ? 'কোর্স ভিত্তিক রেফারেল সুবিধা' : 'Course-wise Referral Benefits'}
            </h3>
          </div>
          </AnimatedView>

          {activeReferralCourses.length === 0 ? (
            <AnimatedView>
            <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] text-center text-xs text-[var(--text-muted)] card-ambient-glow">
              {language === 'bn' ? 'বর্তমানে কোনো কোর্সে রেফারেল প্রোগ্রাম সক্রিয় নেই।' : 'No active referral courses available currently.'}
            </div>
            </AnimatedView>
          ) : policyResolution.isUniform && policyResolution.uniformPolicy ? (
            /* CASE A: Single Uniform Policy Card */
            <AnimatedView glow="emerald" glowIntensity="subtle">
            <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-emerald-500/30 space-y-3 card-ambient-glow">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--text-heading)]">
                  {language === 'bn' ? 'সকল কোর্সে একই রেফারেল সুবিধা' : 'Standard Referral Reward (All Courses)'}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                  {activeReferralCourses.length} {language === 'bn' ? 'টি কোর্স' : 'Courses'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs font-inter">
                <div data-glow="brand" className="p-3 rounded-xl bg-[var(--brand-soft)]/50 border border-[var(--brand-primary)]/30 adaptive-glow-edge adaptive-glow--subtle">
                  <span className="text-[10px] font-bold text-[var(--brand-text-emphasis)] block">বন্ধুর ছাড় (Student Discount)</span>
                  <span className="text-lg font-black text-[var(--brand-text-emphasis)]">
                    {policyResolution.uniformPolicy.discountType === 'fixed'
                      ? `৳${policyResolution.uniformPolicy.discountValue}`
                      : `${policyResolution.uniformPolicy.discountValue}%`}
                  </span>
                </div>

                <div data-glow="emerald" className="p-3 rounded-xl bg-[var(--surface-primary)] border border-emerald-500/30 adaptive-glow-edge adaptive-glow--subtle">
                  <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 block">আপনার কমিশন (Referrer Earn)</span>
                  <span className="text-lg font-black text-emerald-700 dark:text-emerald-300">
                    {policyResolution.uniformPolicy.commissionType === 'fixed'
                      ? `৳${policyResolution.uniformPolicy.commissionValue}`
                      : `${policyResolution.uniformPolicy.commissionValue}%`}
                  </span>
                </div>
              </div>
            </div>
            </AnimatedView>
          ) : (
            /* CASE B: Grouped/Course-wise Policy Cards */
            <div className="space-y-3">
              {policyResolution.courseGroups.map((group, idx) => (
                <AnimatedView key={idx} staggerIndex={idx}>
                <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-3 card-ambient-glow">
                  <div className="grid grid-cols-2 gap-2 text-xs font-inter">
                    <div data-glow="brand" className="p-2.5 rounded-xl bg-[var(--brand-soft)]/50 border border-[var(--brand-primary)]/20 adaptive-glow-edge adaptive-glow--subtle">
                      <span className="text-[10px] font-bold text-[var(--brand-text-emphasis)] block">বন্ধুর ছাড়</span>
                      <span className="text-base font-extrabold text-[var(--brand-text-emphasis)]">
                        {group.policy.discountType === 'fixed' ? `৳${group.policy.discountValue}` : `${group.policy.discountValue}%`}
                      </span>
                    </div>

                    <div data-glow="emerald" className="p-2.5 rounded-xl bg-[var(--surface-primary)] border border-emerald-500/20 adaptive-glow-edge adaptive-glow--subtle">
                      <span className="text-[10px] font-bold text-emerald-600 block">আপনার কমিশন</span>
                      <span className="text-base font-extrabold text-emerald-700">
                        {group.policy.commissionType === 'fixed' ? `৳${group.policy.commissionValue}` : `${group.policy.commissionValue}%`}
                      </span>
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] font-bold text-[var(--text-secondary)] block mb-1.5 uppercase">
                      {language === 'bn' ? 'প্রযোজ্য কোর্সসমূহ:' : 'Applicable Courses:'}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {group.courses.map((c) => (
                        <span key={c.id} className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-heading)]">
                          {c.titleBn || c.title}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
                </AnimatedView>
              ))}
            </div>
          )}
        </div>

        {/* SECTION 3: MY EARNINGS SUMMARY */}
        <AnimatedView>
        <div className="p-4 rounded-3xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-3 card-ambient-glow">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
              <Wallet className="w-4 h-4 text-emerald-500" />
              <span>{language === 'bn' ? 'আপনার মোট রেফারেল ইনকাম' : 'My Referral Earnings'}</span>
            </span>
            <button
              type="button"
              onClick={() => navigateTo('wallet')}
              className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <span>{language === 'bn' ? 'ওয়ালেট খুলুন' : 'View Wallet'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs font-inter">
            <div className="p-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-0.5">
              <span className="text-[10px] text-[var(--text-secondary)] font-bold block">{language === 'bn' ? 'প্রাপ্য ব্যালেন্স (Available)' : 'Available Balance'}</span>
              <span className="text-lg font-black text-emerald-600">৳{walletSummary.availableBalance}</span>
            </div>

            <div className="p-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-0.5">
              <span className="text-[10px] text-[var(--text-secondary)] font-bold block">{language === 'bn' ? 'পেন্ডিং ইনকাম' : 'Pending'}</span>
              <span className="text-lg font-black text-amber-600">৳{walletSummary.pendingBalance}</span>
            </div>
          </div>
        </div>
        </AnimatedView>

        {/* SECTION 4: MY REFERRAL HISTORY LIST */}
        <div className="space-y-3">
          <AnimatedView>
          <h3 className="text-xs font-bold text-[var(--text-heading)]">
            {language === 'bn' ? 'রেফারেল ট্রানজেকশন হিস্ট্রি' : 'Referral Transaction History'} ({myReferrals.length})
          </h3>
          </AnimatedView>

          <div className="space-y-2">
            {myReferrals.length > 0 ? (
              myReferrals.map((ref, idx) => (
                <AnimatedView key={ref.id} staggerIndex={idx}>
                <div className="p-3 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-center justify-between text-xs card-ambient-glow">
                  <div>
                    <span className="font-bold text-[var(--text-heading)] block">{ref.courseTitle}</span>
                    <span className="text-[10px] text-[var(--text-secondary)] block">
                      {ref.referredUserName} ({new Date(ref.createdAt).toLocaleDateString('bn-BD')})
                    </span>
                  </div>

                  <div className="text-right">
                    <span className="font-black text-sm font-inter text-emerald-600 block">
                      +৳{ref.commissionAmount}
                    </span>
                    <span
                      className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full ${
                        ref.status === 'available'
                          ? 'bg-emerald-500/10 text-emerald-600'
                          : ref.status === 'pending'
                          ? 'bg-amber-500/10 text-amber-600'
                          : 'bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)]'
                      }`}
                    >
                      {ref.status}
                    </span>
                  </div>
                </div>
                </AnimatedView>
              ))
            ) : (
              <AnimatedView>
              <div className="p-6 rounded-2xl bg-[var(--surface-secondary)] text-center text-xs text-[var(--text-muted)] card-ambient-glow">
                {language === 'bn' ? 'এখনো কোনো রেফারেল ইনকাম হয়নি। বন্ধুদের কাছে শেয়ার করুন!' : 'No referral earnings yet. Share code with friends!'}
              </div>
              </AnimatedView>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
