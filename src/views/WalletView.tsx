import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { TopBar } from '../components/common/TopBar';
import { AnimatedView } from '../components/common/AnimatedView';
import {
  WalletTransaction,
  StudentWalletSummary,
  CourseReferralPolicy,
  CustomCommissionRule,
} from '../types';
import {
  subscribeReferralSettings,
  DEFAULT_REFERRAL_SETTINGS,
  calculateWalletBalances,
  subscribeCourseReferralPolicies,
  subscribeCustomCommissionRules,
  resolveAllCourseCommissions,
  CourseEffectiveCommissionDisplay,
} from '../lib/referralService';
import { db } from '../lib/firebase';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { getDirectImageUrl, DEFAULT_COURSE_THUMBNAIL } from '../lib/mediaUtils';
import { getCachedViewDataSync, hasCachedViewDataSync, setCachedViewData } from '../lib/appViewCache';
import {
  Wallet,
  ArrowUpRight,
  ArrowDownLeft,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Gift,
  ChevronRight,
  RefreshCw,
  Plus,
  ShieldCheck,
  TrendingUp,
  BookOpen,
  Sparkles,
  Percent,
} from 'lucide-react';

export const WalletView: React.FC = () => {
  const { language, t } = useLanguage();
  const { currentUser, navigateTo, showToast, courses: globalCourses } = useApp();

  const studentUid = currentUser?.uid || currentUser?.id || '';

  const [settings, setSettings] = useState(
    () => getCachedViewDataSync<typeof DEFAULT_REFERRAL_SETTINGS>('pub:refSettings') ?? DEFAULT_REFERRAL_SETTINGS
  );
  const [transactions, setTransactions] = useState<WalletTransaction[]>(() =>
    studentUid ? getCachedViewDataSync<WalletTransaction[]>(`u:${studentUid}:walletTransactions`) ?? [] : []
  );
  const [filterType, setFilterType] = useState<'all' | 'credit' | 'debit'>('all');
  const [isLoading, setIsLoading] = useState<boolean>(
    () => Boolean(studentUid && !hasCachedViewDataSync(`u:${studentUid}:walletTransactions`))
  );

  // Realtime course-wise policies (reuses already-live globalCourses from AppContext)
  const [coursePolicies, setCoursePolicies] = useState<Record<string, CourseReferralPolicy>>(
    () => getCachedViewDataSync<Record<string, CourseReferralPolicy>>('pub:courseRefPolicies') ?? {}
  );
  const [customRules, setCustomRules] = useState<CustomCommissionRule[]>(
    () => getCachedViewDataSync<CustomCommissionRule[]>('pub:customRefRules') ?? []
  );

  // Subscribe to settings
  useEffect(() => {
    const unsub = subscribeReferralSettings(
      (s) => {
        setSettings(s);
        setCachedViewData('pub:refSettings', s);
      },
      studentUid,
      currentUser?.email
    );
    return () => unsub();
  }, [studentUid, currentUser?.email]);

  // Subscribe to realtime course-wise referral policies
  useEffect(() => {
    const unsub = subscribeCourseReferralPolicies((policies) => {
      setCoursePolicies(policies);
      setCachedViewData('pub:courseRefPolicies', policies);
    });
    return () => unsub();
  }, []);

  // Subscribe to custom commission rules
  useEffect(() => {
    const unsub = subscribeCustomCommissionRules((rules) => {
      setCustomRules(rules);
      setCachedViewData('pub:customRefRules', rules);
    });
    return () => unsub();
  }, []);

  // Realtime subscription to student's wallet transactions
  useEffect(() => {
    if (!studentUid) {
      setTransactions([]);
      setIsLoading(false);
      return;
    }

    const txCacheKey = `u:${studentUid}:walletTransactions`;
    const cachedTx = getCachedViewDataSync<WalletTransaction[]>(txCacheKey);
    if (Array.isArray(cachedTx)) {
      setTransactions(cachedTx);
      setIsLoading(false);
    }

    const q = query(
      collection(db, 'walletTransactions'),
      where('userId', '==', studentUid)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        if (snap.empty && snap.metadata.fromCache && hasCachedViewDataSync(txCacheKey)) {
          setIsLoading(false);
          return;
        }
        const list: WalletTransaction[] = [];
        snap.forEach((d) => {
          const data = d.data();
          list.push({
            id: d.id,
            transactionId: data.transactionId || d.id,
            userId: data.userId,
            type: data.type || 'credit',
            amount: Number(data.amount) || 0,
            status: data.status || 'available',
            source: data.source || 'referral_commission',
            orderId: data.orderId,
            referralId: data.referralId,
            withdrawalId: data.withdrawalId,
            description: data.description || '',
            descriptionBn: data.descriptionBn || data.description || '',
            createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || new Date().toISOString(),
          });
        });
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setTransactions(list);
        setCachedViewData(txCacheKey, list);
        setIsLoading(false);
      },
      (err) => {
        console.warn('[Wallet transactions listener error]:', err);
        setIsLoading(false);
      }
    );

    return () => unsub();
  }, [studentUid]);

  const summary = useMemo(() => {
    return calculateWalletBalances(transactions);
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    if (filterType === 'all') return transactions;
    return transactions.filter((tx) => tx.type === filterType);
  }, [transactions, filterType]);

  // Reuse live courses already synchronized by AppContext (avoids duplicate Firestore listener)
  const effectiveCourses = globalCourses || [];

  // Resolve course-wise commission policies deterministically
  const commissionAnalysis = useMemo(() => {
    return resolveAllCourseCommissions({
      courses: effectiveCourses,
      settings,
      coursePolicies,
      customRules,
      studentUid,
    });
  }, [effectiveCourses, settings, coursePolicies, customRules, studentUid]);

  const canWithdraw = summary.availableBalance >= settings.minimumWithdrawal;

  const isCommFixed = settings.commissionType === 'fixed' || (Number(settings.fixedCommissionAmount) > 0 && !settings.commissionRate);
  const commDisplay = commissionAnalysis.generalCommissionDisplay || (
    isCommFixed
      ? `৳${settings.fixedCommissionAmount ?? settings.commissionValue ?? settings.commissionRate ?? 0}`
      : `${settings.commissionRate ?? settings.commissionValue ?? 0}%`
  );

  return (
    <div id="student-wallet-view" className="min-h-screen pb-28 transition-colors">
      <TopBar title={t('myWalletTitle')} showBack={true} />

      <div className="max-w-md mx-auto px-4 pt-3 space-y-4">
        {/* Main Balance Hero Card */}
        <AnimatedView glow="emerald" glowSecondary="blue" glowIntensity="soft">
        <div className="p-5 rounded-3xl bg-gradient-to-br from-[#0C234B] via-[#102F61] to-[#0A1D40] dark:from-[#0B1E3E] dark:via-[#102A54] dark:to-[#091834] text-white shadow-xl relative overflow-hidden border border-sky-400/25 card-ambient-glow">
          <div className="absolute top-0 right-0 w-44 h-44 bg-[radial-gradient(circle,rgba(16,185,129,0.22)_0%,rgba(16,185,129,0)_70%)] rounded-full pointer-events-none" />
          <div className="absolute -bottom-10 -left-10 w-40 h-40 bg-[radial-gradient(circle,rgba(59,130,246,0.22)_0%,rgba(59,130,246,0)_70%)] rounded-full pointer-events-none" />

          <div className="relative z-10 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-emerald-400" />
                <span>{t('availableBalance')}</span>
              </span>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 font-bold border border-purple-500/30">
                  {language === 'bn' ? 'কমিশন' : 'Commission'}: {commDisplay}
                </span>
                <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/30">
                  {language === 'bn' ? 'উত্তোলনযোগ্য' : 'Ready to withdraw'}
                </span>
              </div>
            </div>

            <div>
              <span className="text-3xl sm:text-4xl font-extrabold text-white font-inter tracking-tight">
                ৳{summary.availableBalance.toLocaleString('en-US')}
              </span>
              <span className="text-xs text-slate-400 ml-1.5">BDT</span>
            </div>

            {/* Quick Stats Grid */}
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/10 text-center">
              <div className="space-y-0.5">
                <span className="text-[11px] text-slate-400 block">{t('pendingBalance')}</span>
                <span className="text-xs font-bold text-amber-300 font-inter">
                  ৳{summary.pendingBalance}
                </span>
              </div>

              <div className="space-y-0.5">
                <span className="text-[11px] text-slate-400 block">{t('totalWithdrawn')}</span>
                <span className="text-xs font-bold text-blue-300 font-inter">
                  ৳{summary.totalWithdrawn}
                </span>
              </div>

              <div className="space-y-0.5">
                <span className="text-[11px] text-slate-400 block">{t('totalEarned')}</span>
                <span className="text-xs font-bold text-purple-300 font-inter">
                  ৳{summary.totalEarned}
                </span>
              </div>
            </div>

            {/* Withdraw Action Button */}
            <div className="pt-2">
              <button
                id="wallet-withdraw-btn"
                onClick={() => {
                  if (canWithdraw) {
                    navigateTo('withdraw');
                  } else {
                    showToast(
                      `${language === 'bn' ? 'সর্বনিম্ন উত্তোলনের পরিমাণ' : 'Minimum withdrawal is'} ৳${settings.minimumWithdrawal}`,
                      'error'
                    );
                  }
                }}
                disabled={!canWithdraw}
                className={`w-full py-3 px-4 rounded-2xl font-bold text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer ${
                  canWithdraw
                    ? 'bg-emerald-600 hover:bg-emerald-500 active:scale-98 text-white'
                    : 'bg-white/10 text-white/50 cursor-not-allowed'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>{t('withdrawFunds')}</span>
              </button>

              <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2 px-1">
                <span>{t('minimumWithdrawal')}: ৳{settings.minimumWithdrawal}</span>
                <button
                  onClick={() => navigateTo('refer_earn')}
                  className="text-amber-300 hover:underline flex items-center gap-1 cursor-pointer font-semibold"
                >
                  <Gift className="w-3 h-3" />
                  <span>
                    {language === 'bn'
                      ? `রেফার করুন ও আয় করুন (${commDisplay})`
                      : `Refer & Earn (${commDisplay})`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
        </AnimatedView>

        {/* CASE B: Course-wise Referral Commission Section (Displayed when policies differ per course) */}
        {commissionAnalysis.hasDiverseCommissions && commissionAnalysis.courseCommissions.length > 0 && (
          <div id="course-wise-referral-comm-section" className="space-y-3">
            <AnimatedView>
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center flex-shrink-0">
                  <Sparkles className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="nx-card-title text-[var(--text-primary)]">
                    {language === 'bn' ? 'কোর্স ভিত্তিক রেফারেল কমিশন' : 'Course-wise Referral Commission'}
                  </h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {language === 'bn'
                      ? 'কোর্স অনুযায়ী নির্ধারিত রেফারেল কমিশন তালিকা'
                      : 'Specific commission rates applicable for each course'}
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[var(--surface-sunken)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                {commissionAnalysis.courseCommissions.length} {language === 'bn' ? 'টি কোর্স' : 'Courses'}
              </span>
            </div>
            </AnimatedView>

            <div className="space-y-2.5">
              {commissionAnalysis.courseCommissions.map((item, idx) => {
                const directImg = getDirectImageUrl(item.thumbnail);
                return (
                  <AnimatedView key={item.courseId} staggerIndex={idx}>
                  <div
                    className="p-3 rounded-2xl glass-panel border border-[var(--border-subtle)] flex items-center gap-3 hover:border-purple-500/30 transition-all shadow-2xs"
                  >
                    {/* Course REAL Thumbnail */}
                    <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl overflow-hidden flex-shrink-0 bg-[var(--surface-sunken)] border border-[var(--border-subtle)] relative">
                      <img
                        src={directImg}
                        alt={item.courseTitle}
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.src = DEFAULT_COURSE_THUMBNAIL;
                        }}
                      />
                    </div>

                    {/* Course Title & Details */}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[11px] font-bold px-1.5 py-0.5 rounded-md ${
                            item.isCustom
                              ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/20'
                              : 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border border-slate-500/20'
                          }`}
                        >
                          {language === 'bn' ? item.ruleSourceBn : (item.isCustom ? 'Custom Policy' : 'Default Policy')}
                        </span>
                        {item.price > 0 && (
                          <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                            ৳{item.price}
                          </span>
                        )}
                      </div>

                      <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate leading-tight">
                        {language === 'bn' ? (item.courseTitleBn || item.courseTitle) : item.courseTitle}
                      </h4>

                      <div className="flex items-center gap-1.5 pt-0.5">
                        <span className="text-[11px] text-[var(--text-secondary)] font-medium">
                          {language === 'bn' ? 'কমিশন:' : 'Commission:'}
                        </span>
                        <span
                          className={`text-xs font-black px-2 py-0.5 rounded-lg ${
                            item.commissionType === 'fixed'
                              ? 'bg-purple-600 text-white shadow-2xs'
                              : 'bg-emerald-600 text-white shadow-2xs'
                          }`}
                        >
                          {item.commissionType === 'fixed'
                            ? `৳${item.commissionValue} ${language === 'bn' ? 'ফিক্সড' : 'Fixed'}`
                            : `${item.commissionValue}%`}
                        </span>
                      </div>
                    </div>
                  </div>
                  </AnimatedView>
                );
              })}
            </div>
          </div>
        )}

        {/* Transactions Ledger Card */}
        <div className="space-y-3">
          <AnimatedView>
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <h3 className="nx-card-title text-[var(--text-primary)] flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>{t('transactionHistory')}</span>
            </h3>

            {/* Filter Pills */}
            <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[var(--surface-sunken)] border border-[var(--border-subtle)]">
              {(['all', 'credit', 'debit'] as const).map((type) => (
                <button
                  key={type}
                  onClick={() => setFilterType(type)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                    filterType === type
                      ? 'bg-[var(--surface-elevated)] text-[var(--brand-primary)] shadow-xs font-bold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {type === 'all'
                    ? language === 'bn' ? 'সকল' : 'All'
                    : type === 'credit'
                    ? language === 'bn' ? 'আয়' : 'Credits'
                    : language === 'bn' ? 'উত্তোলন' : 'Debits'}
                </button>
              ))}
            </div>
          </div>
          </AnimatedView>

          {/* Transactions List */}
          {filteredTransactions.length === 0 ? (
            <AnimatedView>
            <div className="p-8 rounded-3xl glass-panel border border-[var(--border-subtle)] text-center space-y-2">
              <Wallet className="w-8 h-8 text-[var(--text-muted)] mx-auto opacity-50" />
              <p className="text-xs font-semibold text-[var(--text-secondary)]">
                {t('noTransactionsYet')}
              </p>
              <button
                onClick={() => navigateTo('refer_earn')}
                className="text-xs font-bold text-[var(--brand-primary)] hover:underline pt-1 inline-block cursor-pointer"
              >
                {language === 'bn' ? '→ বন্ধুদের রেফার করে আয় শুরু করুন' : '→ Refer friends to start earning'}
              </button>
            </div>
            </AnimatedView>
          ) : (
            <div className="space-y-2">
              {filteredTransactions.map((tx, idx) => {
                const isCredit = tx.type === 'credit';
                const isDebit = tx.type === 'debit';
                const isPending = tx.status === 'pending';
                const isCompleted = tx.status === 'completed' || tx.status === 'paid' || tx.status === 'available';
                const isRejected = tx.status === 'rejected' || tx.status === 'cancelled';

                return (
                  <AnimatedView key={tx.id} staggerIndex={idx}>
                  <div
                    className="p-3.5 rounded-2xl glass-panel border border-[var(--border-subtle)] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5 ${
                          isCredit
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : isDebit
                            ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {isCredit ? (
                          <ArrowDownLeft className="w-4 h-4" />
                        ) : (
                          <ArrowUpRight className="w-4 h-4" />
                        )}
                      </div>

                      <div className="space-y-0.5">
                        <p className="text-xs font-bold text-[var(--text-primary)]">
                          {language === 'bn' ? tx.descriptionBn || tx.description : tx.description}
                        </p>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {new Date(tx.createdAt).toLocaleString('bn-BD', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <span
                            className={`text-[11px] font-bold px-1.5 py-0.5 rounded-md ${
                              isPending
                                ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                : isCompleted
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {isPending
                              ? language === 'bn' ? 'অপেক্ষমাণ' : 'Pending'
                              : isCompleted
                              ? language === 'bn' ? 'সফল' : 'Completed'
                              : language === 'bn' ? 'বাতিল' : 'Rejected'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="text-right">
                      <span
                        className={`text-sm font-bold font-inter ${
                          isCredit
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {isCredit ? `+৳${tx.amount}` : `-৳${tx.amount}`}
                      </span>
                    </div>
                  </div>
                  </AnimatedView>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

