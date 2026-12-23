import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  ReferralRecord,
  WithdrawalRequest,
  WalletTransaction,
  Course,
  UserProfile,
  CommissionInputType,
} from '../../types';
import {
  adminProcessWithdrawal,
  updateReferralCommissionStatus,
  addAdminWalletAdjustment,
  saveCourseReferralPolicy,
} from '../../lib/referralService';
import { db } from '../../lib/firebase';
import { collection, onSnapshot, query, orderBy, getDocs } from 'firebase/firestore';
import { reconcileCanonicalStudents, normalizeEmail } from '../../lib/studentIdentity';
import {
  DollarSign,
  TrendingUp,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Search,
  Filter,
  User,
  Hash,
  Loader2,
  RefreshCw,
  Sparkles,
  Plus,
  BookOpen,
  Receipt,
  Coins,
  ChevronRight,
  GraduationCap,
  ArrowUpRight,
  ArrowDownLeft,
  Calendar,
} from 'lucide-react';

interface AdminReferralManagerTabProps {
  students?: UserProfile[];
}

export const AdminReferralManagerTab: React.FC<AdminReferralManagerTabProps> = ({ students: propStudents }) => {
  const { language } = useLanguage();
  const { currentUser, showToast, courses } = useApp();

  const [activeSubTab, setActiveSubTab] = useState<'transactions' | 'withdrawals' | 'coursePolicies'>('transactions');

  // Realtime Collections
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [localUsersList, setLocalUsersList] = useState<UserProfile[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const usersList = useMemo(() => propStudents ?? localUsersList, [propStudents, localUsersList]);

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Transaction Snapshot Detail Modal
  const [selectedReferral, setSelectedReferral] = useState<ReferralRecord | null>(null);

  // Withdrawal Action Modal
  const [selectedWithdrawal, setSelectedWithdrawal] = useState<WithdrawalRequest | null>(null);
  const [actionType, setActionType] = useState<'approve' | 'mark_paid' | 'reject' | null>(null);
  const [actionNote, setActionNote] = useState<string>('');
  const [trxIdInput, setTrxIdInput] = useState<string>('');
  const [isProcessingAction, setIsProcessingAction] = useState<boolean>(false);

  // Wallet Manual Adjustment Modal
  const [isAdjModalOpen, setIsAdjModalOpen] = useState<boolean>(false);
  const [adjStudentUid, setAdjStudentUid] = useState<string>('');
  const [adjType, setAdjType] = useState<'add' | 'deduct'>('add');
  const [adjAmount, setAdjAmount] = useState<number>(100);
  const [adjReason, setAdjReason] = useState<string>('');
  const [isSavingAdj, setIsSavingAdj] = useState<boolean>(false);

  // Course Referral Policy Editing Modal State
  const [editingPolicyCourse, setEditingPolicyCourse] = useState<Course | null>(null);
  const [policyForm, setPolicyForm] = useState<{
    referralEnabled: boolean;
    studentDiscountType: CommissionInputType;
    studentDiscountValue: number;
    referrerCommissionType: CommissionInputType;
    referrerCommissionValue: number;
  }>({
    referralEnabled: true,
    studentDiscountType: 'percentage',
    studentDiscountValue: 5,
    referrerCommissionType: 'percentage',
    referrerCommissionValue: 10,
  });
  const [isSavingPolicy, setIsSavingPolicy] = useState<boolean>(false);

  // Subscribe to Referral Transactions
  useEffect(() => {
    const q = query(collection(db, 'referralTransactions'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: ReferralRecord[] = [];
        snap.forEach((d) => {
          const data = d.data();
          list.push({
            id: d.id,
            referralId: data.referralId || d.id,
            referrerId: data.referrerId || '',
            referrerCode: data.referrerCode || '',
            referrerName: data.referrerName || 'N/A',
            referrerEmail: data.referrerEmail || '',
            referredUserId: data.referredUserId || '',
            referredUserName: data.referredUserName || 'N/A',
            referredUserEmail: data.referredUserEmail || '',
            referredUserAccountNumber: data.referredUserAccountNumber || '',
            orderId: data.orderId || '',
            courseId: data.courseId || '',
            courseTitle: data.courseTitle || 'N/A',
            coursePrice: Number(data.coursePrice) || 0,
            originalCoursePrice: Number(data.originalCoursePrice || data.coursePrice) || 0,
            discountType: data.discountType || 'percentage',
            discountValue: Number(data.discountValue) || 0,
            discountAmount: Number(data.discountAmount) || 0,
            commissionType: data.commissionType || 'percentage',
            commissionValue: Number(data.commissionValue) || 0,
            commissionRate: Number(data.commissionRate || data.commissionValue) || 0,
            commissionAmount: Number(data.commissionAmount) || 0,
            status: data.status || 'pending',
            createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || new Date().toISOString(),
          });
        });
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setReferrals(list);
        setIsLoading(false);
      },
      (err) => {
        console.warn('[AdminReferralManagerTab referrals notice]:', err);
        setIsLoading(false);
      }
    );

    // Subscribe to Withdrawals
    const unsubWithdrawals = onSnapshot(
      collection(db, 'withdrawals'),
      (snap) => {
        const wList: WithdrawalRequest[] = [];
        snap.forEach((d) => {
          const data = d.data();
          wList.push({
            id: d.id,
            withdrawalId: data.withdrawalId || d.id,
            userId: data.userId,
            userName: data.userName || 'Student',
            userEmail: data.userEmail || '',
            userAccountNumber: data.userAccountNumber || data.accountNumber || '',
            accountNumber: data.accountNumber || '',
            bkashNumber: data.bkashNumber || '',
            amount: Number(data.amount) || 0,
            status: data.status || 'pending',
            requestDate: data.requestDate || data.createdAt || new Date().toISOString(),
            createdAt: data.createdAt || data.requestDate || new Date().toISOString(),
            processedAt: data.processedAt,
            processedBy: data.processedBy,
            transactionId: data.transactionId,
            adminNote: data.adminNote,
          });
        });
        wList.sort((a, b) => new Date(b.requestDate).getTime() - new Date(a.requestDate).getTime());
        setWithdrawals(wList);
      },
      (err) => {
        console.warn('[AdminReferralManagerTab withdrawals notice]:', err);
      }
    );

    // Fetch canonical users for dropdown only when parent didn't pass canonical students prop
    let unsubUsers = () => {};
    if (!propStudents) {
      unsubUsers = onSnapshot(
        collection(db, 'users'),
        (snap) => {
          const raw: UserProfile[] = [];
          snap.forEach((d) => {
            const data = d.data();
            raw.push({
              id: d.id,
              uid: d.id,
              ...data,
              email: normalizeEmail(data.email),
              emailVerified: typeof data.emailVerified === 'boolean' ? data.emailVerified : undefined,
              authProviders: Array.isArray(data.authProviders) ? data.authProviders : undefined,
            } as UserProfile);
          });
          setLocalUsersList(reconcileCanonicalStudents({ rawUsers: raw }));
        },
        (err) => {
          console.warn('[AdminReferralManagerTab users notice]:', err);
        }
      );
    }

    return () => {
      unsub();
      unsubWithdrawals();
      unsubUsers();
    };
  }, [propStudents]);

  // Filtered Referral Records
  const filteredReferrals = useMemo(() => {
    return referrals.filter((ref) => {
      if (statusFilter !== 'all' && ref.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesCode = (ref.referrerCode || '').toLowerCase().includes(q);
        const matchesReferrer = (ref.referrerName || '').toLowerCase().includes(q) || (ref.referrerEmail || '').toLowerCase().includes(q);
        const matchesBuyer = (ref.referredUserName || '').toLowerCase().includes(q) || (ref.referredUserEmail || '').toLowerCase().includes(q);
        const matchesCourse = (ref.courseTitle || '').toLowerCase().includes(q);
        return matchesCode || matchesReferrer || matchesBuyer || matchesCourse;
      }
      return true;
    });
  }, [referrals, statusFilter, searchQuery]);

  // Overall Statistics Snapshot
  const stats = useMemo(() => {
    let totalSales = 0;
    let totalDiscount = 0;
    let totalCommission = 0;
    let pendingCommission = 0;
    let availableCommission = 0;
    let paidCommission = 0;

    for (const ref of referrals) {
      if (ref.status !== 'cancelled' && ref.status !== 'reversed') {
        totalSales += ref.coursePrice || 0;
        totalDiscount += ref.discountAmount || 0;
        totalCommission += ref.commissionAmount || 0;

        if (ref.status === 'pending') pendingCommission += ref.commissionAmount || 0;
        else if (ref.status === 'available') availableCommission += ref.commissionAmount || 0;
        else if (ref.status === 'paid') paidCommission += ref.commissionAmount || 0;
      }
    }

    return {
      totalSales,
      totalDiscount,
      totalCommission,
      pendingCommission,
      availableCommission,
      paidCommission,
    };
  }, [referrals]);

  // Handle Withdrawal Process
  const handleProcessWithdrawal = async () => {
    if (!selectedWithdrawal || !actionType) return;
    setIsProcessingAction(true);
    try {
      const ok = await adminProcessWithdrawal(
        selectedWithdrawal.id,
        actionType,
        { uid: currentUser?.uid || 'admin', email: currentUser?.email },
        { note: actionNote, trxId: trxIdInput }
      );

      if (ok) {
        showToast(
          language === 'bn' ? 'উইথড্রয়াল প্রসেস সফল হয়েছে!' : 'Withdrawal processed successfully!',
          'success'
        );
        setSelectedWithdrawal(null);
        setActionType(null);
        setActionNote('');
        setTrxIdInput('');
      } else {
        showToast('প্রসেস করা সম্ভব হয়নি', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'Error processing withdrawal', 'error');
    } finally {
      setIsProcessingAction(false);
    }
  };

  // Handle Manual Wallet Adjustment
  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjStudentUid) {
      showToast(language === 'bn' ? 'শিক্ষার্থী নির্বাচন করুন' : 'Select a student', 'error');
      return;
    }
    if (!adjAmount || adjAmount <= 0) {
      showToast(language === 'bn' ? 'সঠিক টাকার পরিমাণ দিন' : 'Enter valid amount', 'error');
      return;
    }

    setIsSavingAdj(true);
    try {
      const ok = await addAdminWalletAdjustment({
        studentUid: adjStudentUid,
        type: adjType,
        amount: adjAmount,
        reason: adjReason,
        adminUser: { uid: currentUser?.uid || 'admin', email: currentUser?.email },
      });

      if (ok) {
        showToast(
          language === 'bn' ? 'ওয়ালেট অ্যাডজাস্টমেন্ট সম্পন্ন হয়েছে!' : 'Wallet adjustment saved!',
          'success'
        );
        setIsAdjModalOpen(false);
        setAdjStudentUid('');
        setAdjAmount(100);
        setAdjReason('');
      } else {
        showToast('অ্যাডজাস্টমেন্ট ব্যর্থ হয়েছে', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'Error saving adjustment', 'error');
    } finally {
      setIsSavingAdj(false);
    }
  };

  // Handle Course Policy Save
  const handleSaveCoursePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPolicyCourse) return;
    setIsSavingPolicy(true);
    try {
      const ok = await saveCourseReferralPolicy(editingPolicyCourse.id, policyForm);
      if (ok) {
        showToast(
          language === 'bn' ? 'কোর্স রেফারেল কনফিগারেশন সফলভাবে সংরক্ষিত হয়েছে!' : 'Course referral policy saved successfully!',
          'success'
        );
        setEditingPolicyCourse(null);
      } else {
        showToast(
          language === 'bn' ? 'কনফিগারেশন সংরক্ষণ করা সম্ভব হয়নি' : 'Failed to save policy',
          'error'
        );
      }
    } catch (err: any) {
      showToast(err?.message || 'Error saving policy', 'error');
    } finally {
      setIsSavingPolicy(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header & Title */}
      <AnimatedView>
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-2 border-b border-[var(--border-color)]">
          <div>
            <h2 className="nx-h2 text-[var(--text-heading)] flex items-center gap-2">
              <Coins className="w-5 h-5 text-emerald-500" />
              <span>{language === 'bn' ? 'রেফারেল ও ওয়ালেট ম্যানেজমেন্ট' : 'Referral & Wallet Manager'}</span>
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {language === 'bn' ? 'কোর্স-ভিত্তিক রেফারেল পলিসি ও কমিশন ট্রানজেকশন কন্ট্রোল' : 'Course-wise Referral Policies and Transaction Control'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setIsAdjModalOpen(true)}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{language === 'bn' ? 'ম্যানুয়াল ওয়ালেট অ্যাডজাস্টমেন্ট' : 'Manual Wallet Adjustment'}</span>
          </button>
        </div>
      </AnimatedView>

      {/* Top Overview Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <AnimatedView staggerIndex={0} className="h-full">
          <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1 h-full card-ambient-glow">
            <span className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider block">
              {language === 'bn' ? 'মোট রেফারেল সেলস' : 'Total Sales'}
            </span>
            <span className="text-base font-extrabold text-[var(--text-heading)] font-inter block">
              ৳{stats.totalSales.toLocaleString('en-US')}
            </span>
          </div>
        </AnimatedView>

        <AnimatedView staggerIndex={1} className="h-full" glow="blue" glowIntensity="subtle" glowSize="sm">
          <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1 h-full card-ambient-glow">
            <span className="text-[11px] font-bold text-blue-500 uppercase tracking-wider block">
              {language === 'bn' ? 'মোট ছাত্র ডিসকাউন্ট' : 'Total Discount'}
            </span>
            <span className="text-base font-extrabold text-blue-600 dark:text-blue-400 font-inter block">
              ৳{stats.totalDiscount.toLocaleString('en-US')}
            </span>
          </div>
        </AnimatedView>

        <AnimatedView staggerIndex={2} className="h-full" glow="purple" glowIntensity="subtle" glowSize="sm">
          <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1 h-full card-ambient-glow">
            <span className="text-[11px] font-bold text-purple-500 uppercase tracking-wider block">
              {language === 'bn' ? 'মোট কমিশন' : 'Total Commission'}
            </span>
            <span className="text-base font-extrabold text-purple-600 dark:text-purple-400 font-inter block">
              ৳{stats.totalCommission.toLocaleString('en-US')}
            </span>
          </div>
        </AnimatedView>

        <AnimatedView staggerIndex={3} className="h-full" glow="amber" glowIntensity="subtle" glowSize="sm">
          <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1 h-full card-ambient-glow">
            <span className="text-[11px] font-bold text-amber-500 uppercase tracking-wider block">
              {language === 'bn' ? 'পেন্ডিং কমিশন' : 'Pending'}
            </span>
            <span className="text-base font-extrabold text-amber-600 dark:text-amber-400 font-inter block">
              ৳{stats.pendingCommission.toLocaleString('en-US')}
            </span>
          </div>
        </AnimatedView>

        <AnimatedView staggerIndex={4} className="h-full" glow="emerald" glowIntensity="subtle" glowSize="sm">
          <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1 h-full card-ambient-glow">
            <span className="text-[11px] font-bold text-emerald-500 uppercase tracking-wider block">
              {language === 'bn' ? 'প্রাপ্য (Available)' : 'Available'}
            </span>
            <span className="text-base font-extrabold text-emerald-600 dark:text-emerald-400 font-inter block">
              ৳{stats.availableCommission.toLocaleString('en-US')}
            </span>
          </div>
        </AnimatedView>

        <AnimatedView staggerIndex={5} className="h-full" glow="indigo" glowIntensity="subtle" glowSize="sm">
          <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1 h-full card-ambient-glow">
            <span className="text-[11px] font-bold text-indigo-500 uppercase tracking-wider block">
              {language === 'bn' ? 'পরিশোধিত (Paid)' : 'Paid Out'}
            </span>
            <span className="text-base font-extrabold text-indigo-600 dark:text-indigo-400 font-inter block">
              ৳{stats.paidCommission.toLocaleString('en-US')}
            </span>
          </div>
        </AnimatedView>
      </div>

      {/* Sub-Tab Navigation Header */}
      <div className="flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
        <button
          type="button"
          onClick={() => setActiveSubTab('transactions')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeSubTab === 'transactions'
              ? 'bg-[var(--brand-primary)] text-white shadow-xs'
              : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:bg-[var(--surface-primary)]'
          }`}
        >
          {language === 'bn' ? 'রেফারেল ট্রানজেকশনসমূহ' : 'Referral Transactions'} ({referrals.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('withdrawals')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeSubTab === 'withdrawals'
              ? 'bg-[var(--brand-primary)] text-white shadow-xs'
              : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:bg-[var(--surface-primary)]'
          }`}
        >
          {language === 'bn' ? 'উইথড্রয়াল রিকোয়েস্ট' : 'Withdrawal Requests'} ({withdrawals.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('coursePolicies')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeSubTab === 'coursePolicies'
              ? 'bg-[var(--brand-primary)] text-white shadow-xs'
              : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:bg-[var(--surface-primary)]'
          }`}
        >
          {language === 'bn' ? 'কোর্স পলিসি তালিকা' : 'Course Policies'} ({courses.length})
        </button>
      </div>

      {/* TAB 1: REFERRAL TRANSACTIONS */}
      {activeSubTab === 'transactions' && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <AnimatedView>
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-[var(--surface-secondary)] rounded-2xl border border-[var(--border-color)] card-ambient-glow">
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder={language === 'bn' ? 'রেফারার, ছাত্র বা কোর্স খুঁজুন...' : 'Search referrer, student, course...'}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden"
                />
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  {language === 'bn' ? 'স্ট্যাটাস:' : 'Status:'}
                </span>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden font-medium"
                >
                  <option value="all">{language === 'bn' ? 'সব স্ট্যাটাস' : 'All Status'}</option>
                  <option value="pending">Pending</option>
                  <option value="available">Available</option>
                  <option value="paid">Paid</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
            </div>
          </AnimatedView>

          {/* Transactions Table */}
          <AnimatedView staggerIndex={1}>
            <div className="rounded-2xl border border-[var(--border-color)] overflow-hidden bg-[var(--surface-primary)] card-ambient-glow">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--surface-secondary)] border-b border-[var(--border-color)] text-[var(--text-secondary)] uppercase font-bold text-[11px]">
                  <tr>
                    <th className="p-3">ট্রানজেকশন আইডি</th>
                    <th className="p-3">রেফারার (Referrer)</th>
                    <th className="p-3">ক্রেতা শিক্ষার্থী (Buyer)</th>
                    <th className="p-3">কোর্স</th>
                    <th className="p-3 text-right">মূল্য / পেড</th>
                    <th className="p-3 text-right">কমিশন (BDT)</th>
                    <th className="p-3 text-center">স্ট্যাটাস</th>
                    <th className="p-3 text-center font-bold">অ্যাকশন</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)]">
                  {filteredReferrals.length > 0 ? (
                    filteredReferrals.map((ref) => (
                      <tr key={ref.id} className="hover:bg-[var(--surface-secondary)]/50 transition-colors">
                        <td className="p-3 font-mono font-bold text-[var(--text-heading)]">
                          {ref.referralId || ref.id}
                        </td>
                        <td className="p-3">
                          <div className="font-bold text-[var(--text-heading)]">{ref.referrerName}</div>
                          <div className="text-[11px] text-emerald-600 font-mono font-semibold">{ref.referrerCode}</div>
                        </td>
                        <td className="p-3">
                          <div className="font-medium text-[var(--text-primary)]">{ref.referredUserName}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{ref.referredUserEmail}</div>
                        </td>
                        <td className="p-3 font-semibold text-[var(--text-primary)]">
                          {ref.courseTitle}
                        </td>
                        <td className="p-3 text-right font-inter">
                          <span className="line-through text-[var(--text-muted)] mr-1">৳{ref.originalCoursePrice || ref.coursePrice}</span>
                          <span className="font-bold text-[var(--text-heading)]">৳{ref.coursePrice}</span>
                        </td>
                        <td className="p-3 text-right font-inter font-bold text-purple-600 dark:text-purple-400">
                          ৳{ref.commissionAmount}
                        </td>
                        <td className="p-3 text-center">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                              ref.status === 'available'
                                ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'
                                : ref.status === 'pending'
                                ? 'bg-amber-500/10 text-amber-600 border border-amber-500/20'
                                : ref.status === 'paid'
                                ? 'bg-blue-500/10 text-blue-600 border border-blue-500/20'
                                : 'bg-red-500/10 text-red-600 border border-red-500/20'
                            }`}
                          >
                            {ref.status}
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          <button
                            type="button"
                            onClick={() => setSelectedReferral(ref)}
                            className="px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] hover:bg-[var(--surface-tertiary)] border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-heading)] transition-colors cursor-pointer"
                          >
                            স্নাপশট দেখুন
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-[var(--text-muted)]">
                        কোনো রেফারেল ট্রানজেকশন পাওয়া যায়নি
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            </div>
          </AnimatedView>
        </div>
      )}

      {/* TAB 2: WITHDRAWAL REQUESTS */}
      {activeSubTab === 'withdrawals' && (
        <AnimatedView>
          <div className="rounded-2xl border border-[var(--border-color)] overflow-hidden bg-[var(--surface-primary)] card-ambient-glow">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--surface-secondary)] border-b border-[var(--border-color)] text-[var(--text-secondary)] uppercase font-bold text-[11px]">
                <tr>
                  <th className="p-3">শিক্ষার্থী</th>
                  <th className="p-3">বিকাশ নম্বর</th>
                  <th className="p-3 text-right">পরিমাণ (BDT)</th>
                  <th className="p-3">তারিখ</th>
                  <th className="p-3 text-center">স্ট্যাটাস</th>
                  <th className="p-3 text-center font-bold">অ্যাকশন</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {withdrawals.length > 0 ? (
                  withdrawals.map((w) => (
                    <tr key={w.id} className="hover:bg-[var(--surface-secondary)]/50 transition-colors">
                      <td className="p-3">
                        <div className="font-bold text-[var(--text-heading)]">{w.userName}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{w.userEmail}</div>
                      </td>
                      <td className="p-3 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        {w.bkashNumber}
                      </td>
                      <td className="p-3 text-right font-inter font-black text-sm text-[var(--text-heading)]">
                        ৳{w.amount}
                      </td>
                      <td className="p-3 text-[var(--text-secondary)]">
                        {new Date(w.requestDate).toLocaleDateString('bn-BD')}
                      </td>
                      <td className="p-3 text-center">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                            w.status === 'paid'
                              ? 'bg-blue-500/10 text-blue-600 border border-blue-500/20'
                              : w.status === 'approved'
                              ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20'
                              : w.status === 'pending'
                              ? 'bg-amber-500/10 text-amber-600 border border-amber-500/20'
                              : 'bg-red-500/10 text-red-600 border border-red-500/20'
                          }`}
                        >
                          {w.status}
                        </span>
                      </td>
                      <td className="p-3 text-center space-x-1">
                        {w.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedWithdrawal(w);
                              setActionType('approve');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold hover:bg-emerald-700 cursor-pointer"
                          >
                            অনুমোদন
                          </button>
                        )}
                        {(w.status === 'pending' || w.status === 'approved') && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedWithdrawal(w);
                              setActionType('mark_paid');
                            }}
                            className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-bold hover:bg-blue-700 cursor-pointer"
                          >
                            পেড করুন
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-[var(--text-muted)]">
                      কোনো উইথড্রয়াল রিকোয়েস্ট নেই
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
          </div>
        </AnimatedView>
      )}

      {/* TAB 3: COURSE POLICIES OVERVIEW & CONFIGURATION */}
      {activeSubTab === 'coursePolicies' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {courses.map((c, idx) => {
            const isEnabled = c.referralEnabled !== undefined
              ? Boolean(c.referralEnabled)
              : Boolean(c.referralCommissionEnabled ?? c.referralDiscountEnabled ?? false);

            const discountType = c.studentDiscountType === 'fixed' ? 'fixed' : 'percentage';
            const discountVal = c.studentDiscountValue ?? c.referralDiscountValue ?? 0;

            const commissionType = c.referrerCommissionType === 'fixed' ? 'fixed' : 'percentage';
            const commissionVal = c.referrerCommissionValue ?? c.referralCommissionValue ?? 0;

            return (
              <AnimatedView key={c.id} staggerIndex={idx} className="h-full">
                <div className="p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)] space-y-3 shadow-2xs h-full card-ambient-glow">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-[var(--text-heading)] truncate flex-1">{c.titleBn || c.title}</h4>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        isEnabled ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20' : 'bg-gray-500/10 text-gray-400 border border-gray-500/20'
                      }`}
                    >
                      {isEnabled ? 'ON' : 'OFF'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPolicyCourse(c);
                        setPolicyForm({
                          referralEnabled: isEnabled,
                          studentDiscountType: discountType,
                          studentDiscountValue: discountVal,
                          referrerCommissionType: commissionType,
                          referrerCommissionValue: commissionVal,
                        });
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] hover:bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-bold border border-[var(--border-color)] hover:border-[var(--brand-primary)]/30 transition-all cursor-pointer"
                    >
                      {language === 'bn' ? 'পলিসি কনফিগার' : 'Configure Policy'}
                    </button>
                  </div>
                </div>

                {isEnabled ? (
                  <div className="grid grid-cols-2 gap-2 text-xs pt-1 font-inter">
                    <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)] space-y-0.5">
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                        {language === 'bn' ? 'ছাত্র ডিসকাউন্ট' : 'Student Discount'}
                      </span>
                      <span className="font-extrabold text-sm text-[var(--brand-primary)]">
                        {discountType === 'fixed' ? `৳${discountVal}` : `${discountVal}%`}
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)] block">
                        {discountType === 'fixed' ? 'Fixed Amount (৳)' : 'Percentage (%)'}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)] space-y-0.5">
                      <span className="text-[11px] font-semibold text-[var(--text-secondary)] block">
                        {language === 'bn' ? 'রেফারার কমিশন' : 'Referrer Commission'}
                      </span>
                      <span className="font-extrabold text-sm text-emerald-600 dark:text-emerald-400">
                        {commissionType === 'fixed' ? `৳${commissionVal}` : `${commissionVal}%`}
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)] block">
                        {commissionType === 'fixed' ? 'Fixed Amount (৳)' : 'Percentage (%)'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-[var(--text-muted)] italic py-1">
                    {language === 'bn' ? 'এই কোর্সে রেফারেল বন্ধ রাখা হয়েছে।' : 'Referral program disabled for this course.'}
                  </p>
                )}
                </div>
              </AnimatedView>
            );
          })}
        </div>
      )}

      {/* MODAL 1: HISTORICAL SNAPSHOT DETAILS */}
      {selectedReferral && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <div className="w-full max-w-lg bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl p-5 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
              <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2">
                <Receipt className="w-4 h-4 text-emerald-500" />
                <span>রেফারেল ট্রানজেকশন স্নাপশট (Snapshot)</span>
              </h3>
              <button
                type="button"
                onClick={() => setSelectedReferral(null)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 p-3 bg-[var(--surface-secondary)] rounded-2xl font-mono">
                <div>
                  <span className="text-[11px] text-[var(--text-muted)] block">ট্রানজেকশন আইডি</span>
                  <span className="font-bold text-[var(--text-heading)]">{selectedReferral.id}</span>
                </div>
                <div>
                  <span className="text-[11px] text-[var(--text-muted)] block">তারিখ</span>
                  <span className="font-bold text-[var(--text-heading)]">
                    {new Date(selectedReferral.createdAt).toLocaleString('bn-BD')}
                  </span>
                </div>
              </div>

              {/* Course Info */}
              <div className="p-3 bg-[var(--surface-secondary)]/50 rounded-2xl space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)] font-bold block">কোর্স বিবরণ</span>
                <div className="font-bold text-sm text-[var(--text-heading)]">{selectedReferral.courseTitle}</div>
                <div className="flex justify-between text-xs pt-1 border-t border-[var(--border-color)]">
                  <span>মূল্য (Original): ৳{selectedReferral.originalCoursePrice || selectedReferral.coursePrice}</span>
                  <span className="font-bold text-emerald-600">পরিশোধিত মূল্য: ৳{selectedReferral.coursePrice}</span>
                </div>
              </div>

              {/* Calculation Breakdown */}
              <div className="grid grid-cols-2 gap-2">
                <div className="p-3 rounded-2xl bg-blue-500/10 border border-blue-500/20 space-y-1">
                  <span className="text-[11px] font-bold text-blue-600 block">ছাত্র ডিসকাউন্ট স্নাপশট</span>
                  <div className="font-bold text-sm text-blue-700 font-inter">
                    {selectedReferral.discountType === 'fixed'
                      ? `৳${selectedReferral.discountValue}`
                      : `${selectedReferral.discountValue}%`}
                    <span className="text-xs ml-1 font-normal">(৳{selectedReferral.discountAmount})</span>
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-purple-500/10 border border-purple-500/20 space-y-1">
                  <span className="text-[11px] font-bold text-purple-600 block">রেফারার কমিশন স্নাপশট</span>
                  <div className="font-bold text-sm text-purple-700 font-inter">
                    {selectedReferral.commissionType === 'fixed'
                      ? `৳${selectedReferral.commissionValue}`
                      : `${selectedReferral.commissionValue}%`}
                    <span className="text-xs ml-1 font-normal">(৳{selectedReferral.commissionAmount})</span>
                  </div>
                </div>
              </div>

              {/* Referrer & Buyer */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-3 bg-[var(--surface-secondary)] rounded-2xl space-y-0.5">
                  <span className="text-[11px] text-[var(--text-muted)] font-bold block">রেফারার (Referrer)</span>
                  <div className="font-bold text-[var(--text-heading)]">{selectedReferral.referrerName}</div>
                  <div className="text-[11px] font-mono text-emerald-600">{selectedReferral.referrerCode}</div>
                </div>

                <div className="p-3 bg-[var(--surface-secondary)] rounded-2xl space-y-0.5">
                  <span className="text-[11px] text-[var(--text-muted)] font-bold block">ক্রেতা (Buyer)</span>
                  <div className="font-bold text-[var(--text-heading)]">{selectedReferral.referredUserName}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">{selectedReferral.referredUserEmail}</div>
                </div>
              </div>
            </div>

            <div className="pt-2 text-right">
              <button
                type="button"
                onClick={() => setSelectedReferral(null)}
                className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-xs font-bold text-[var(--text-heading)] hover:bg-[var(--surface-tertiary)] cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: MANUAL WALLET ADJUSTMENT */}
      {isAdjModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <form
            onSubmit={handleSaveAdjustment}
            className="w-full max-w-md bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl p-5 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto overscroll-contain"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
              <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2">
                <Coins className="w-4 h-4 text-emerald-500" />
                <span>ম্যানুয়াল ওয়ালেট অ্যাডজাস্টমেন্ট</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsAdjModalOpen(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  শিক্ষার্থী নির্বাচন করুন *
                </label>
                <select
                  value={adjStudentUid}
                  onChange={(e) => setAdjStudentUid(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden font-medium"
                >
                  <option value="">-- স্টুডেন্ট সিলেক্ট করুন --</option>
                  {usersList.map((u) => (
                    <option key={u.uid || u.id} value={u.uid || u.id}>
                      {u.name || 'Student'} ({u.email || u.accountNumber || u.uid})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">ধরন</label>
                  <select
                    value={adjType}
                    onChange={(e) => setAdjType(e.target.value as 'add' | 'deduct')}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden font-bold"
                  >
                    <option value="add">যোগ করুন (Credit)</option>
                    <option value="deduct">কর্তন করুন (Deduct)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">পরিমাণ (৳)</label>
                  <input
                    type="number"
                    min="1"
                    value={adjAmount}
                    onChange={(e) => setAdjAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden font-inter font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  কারণ / নোট (Reason) *
                </label>
                <input
                  type="text"
                  placeholder="যেমন: বোনাস প্রদান বা সংশোধন"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden font-mixed"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsAdjModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-xs font-bold text-[var(--text-heading)] hover:bg-[var(--surface-tertiary)] cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={isSavingAdj}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-xs cursor-pointer disabled:opacity-50"
              >
                {isSavingAdj ? 'সংরক্ষণ হচ্ছে...' : 'সংরক্ষণ করুন'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 3: WITHDRAWAL ACTION */}
      {selectedWithdrawal && actionType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <div className="w-full max-w-md bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl p-5 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto overscroll-contain">
            <h3 className="nx-card-title text-[var(--text-heading)]">
              উইথড্রয়াল প্রসেস ({actionType === 'mark_paid' ? 'Mark as Paid' : 'Approve'})
            </h3>

            <div className="space-y-3 text-xs">
              <p className="text-[var(--text-secondary)]">
                শিক্ষার্থী: <span className="font-bold text-[var(--text-heading)]">{selectedWithdrawal.userName}</span>
                <br />
                বিকাশ নম্বর: <span className="font-bold font-mono text-emerald-600">{selectedWithdrawal.bkashNumber}</span>
                <br />
                পরিমাণ: <span className="font-extrabold text-sm text-[var(--text-heading)]">৳{selectedWithdrawal.amount}</span>
              </p>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  বিকাশ ট্রানজেকশন আইডি (TrxID)
                </label>
                <input
                  type="text"
                  placeholder="e.g. 9J2831K2"
                  value={trxIdInput}
                  onChange={(e) => setTrxIdInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">অ্যাডমিন নোট (ঐচ্ছিক)</label>
                <input
                  type="text"
                  placeholder="নোট লিখুন..."
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedWithdrawal(null);
                  setActionType(null);
                }}
                className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-xs font-bold cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={isProcessingAction}
                onClick={handleProcessWithdrawal}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 cursor-pointer disabled:opacity-50"
              >
                {isProcessingAction ? 'প্রসেস হচ্ছে...' : 'নিশ্চিত করুন'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: COURSE REFERRAL POLICY EDITING */}
      {editingPolicyCourse && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <form
            onSubmit={handleSaveCoursePolicy}
            className="w-full max-w-md bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl p-5 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto overscroll-contain"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
              <div>
                <h3 className="nx-card-title text-[var(--text-heading)] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-500" />
                  <span>{language === 'bn' ? 'কোর্স রেফারেল পলিসি কনফিগারেশন' : 'Course Referral Policy Config'}</span>
                </h3>
                <p className="text-[11px] text-[var(--brand-primary)] font-semibold mt-0.5 truncate max-w-xs">
                  {editingPolicyCourse.titleBn || editingPolicyCourse.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPolicyCourse(null)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              {/* Enable / Disable Switch */}
              <div className="p-3 bg-[var(--surface-secondary)] rounded-2xl flex items-center justify-between border border-[var(--border-color)]">
                <div>
                  <label className="text-xs font-bold text-[var(--text-heading)] block">
                    {language === 'bn' ? 'রেফারেল প্রোগ্রাম সক্রিয়' : 'Referral Program Active'}
                  </label>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {language === 'bn' ? 'এই কোর্সে রেফারেল ডিসকাউন্ট ও কমিশন প্রযোজ্য হবে' : 'Allow referral discounts and commissions'}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={policyForm.referralEnabled}
                  onChange={(e) => setPolicyForm({ ...policyForm, referralEnabled: e.target.checked })}
                  className="w-5 h-5 text-emerald-600 rounded accent-emerald-600 cursor-pointer"
                />
              </div>

              {policyForm.referralEnabled && (
                <div className="space-y-3">
                  {/* 1. Referrer Commission Config */}
                  <div className="p-3 bg-[var(--surface-secondary)] rounded-2xl border border-[var(--border-color)] space-y-2">
                    <label className="block text-xs font-bold text-[var(--text-heading)]">
                      {language === 'bn' ? '১. রেফারার কমিশন (Referrer Commission)' : '1. Referrer Commission'}
                    </label>
                    
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-[var(--surface-primary)] rounded-xl text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setPolicyForm({ ...policyForm, referrerCommissionType: 'percentage' })}
                        className={`py-1.5 rounded-lg text-center transition-all cursor-pointer ${
                          policyForm.referrerCommissionType === 'percentage'
                            ? 'bg-emerald-600 text-white shadow-xs font-bold'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        পার্সেন্টেজ (%)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPolicyForm({ ...policyForm, referrerCommissionType: 'fixed' })}
                        className={`py-1.5 rounded-lg text-center transition-all cursor-pointer ${
                          policyForm.referrerCommissionType === 'fixed'
                            ? 'bg-emerald-600 text-white shadow-xs font-bold'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        নির্দিষ্ট টাকা (৳)
                      </button>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                        {policyForm.referrerCommissionType === 'percentage'
                          ? (language === 'bn' ? 'কমিশন পার্সেন্টেজ (%)' : 'Commission Percentage (%)')
                          : (language === 'bn' ? 'কমিশন টাকার পরিমাণ (৳)' : 'Commission Fixed Amount (৳)')}
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          min="0"
                          value={policyForm.referrerCommissionValue}
                          onChange={(e) => setPolicyForm({ ...policyForm, referrerCommissionValue: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl font-inter font-bold focus:border-emerald-500"
                          placeholder={policyForm.referrerCommissionType === 'percentage' ? 'যেমন: 10' : 'যেমন: 100'}
                        />
                        <span className="absolute right-3 top-2 text-xs text-[var(--text-muted)] font-bold font-inter">
                          {policyForm.referrerCommissionType === 'percentage' ? '%' : '৳'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 2. Student Discount Config */}
                  <div className="p-3 bg-[var(--surface-secondary)] rounded-2xl border border-[var(--border-color)] space-y-2">
                    <label className="block text-xs font-bold text-[var(--text-heading)]">
                      {language === 'bn' ? '২. ছাত্র ডিসকাউন্ট (Student Discount)' : '2. Student Discount'}
                    </label>

                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-[var(--surface-primary)] rounded-xl text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setPolicyForm({ ...policyForm, studentDiscountType: 'percentage' })}
                        className={`py-1.5 rounded-lg text-center transition-all cursor-pointer ${
                          policyForm.studentDiscountType === 'percentage'
                            ? 'bg-[var(--brand-primary)] text-white shadow-xs font-bold'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        পার্সেন্টেজ (%)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPolicyForm({ ...policyForm, studentDiscountType: 'fixed' })}
                        className={`py-1.5 rounded-lg text-center transition-all cursor-pointer ${
                          policyForm.studentDiscountType === 'fixed'
                            ? 'bg-[var(--brand-primary)] text-white shadow-xs font-bold'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        নির্দিষ্ট টাকা (৳)
                      </button>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1">
                        {policyForm.studentDiscountType === 'percentage'
                          ? (language === 'bn' ? 'ডিসকাউন্ট পার্সেন্টেজ (%)' : 'Discount Percentage (%)')
                          : (language === 'bn' ? 'ডিসকাউন্ট টাকার পরিমাণ (৳)' : 'Discount Fixed Amount (৳)')}
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          min="0"
                          value={policyForm.studentDiscountValue}
                          onChange={(e) => setPolicyForm({ ...policyForm, studentDiscountValue: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl font-inter font-bold focus:border-[var(--brand-primary)]"
                          placeholder={policyForm.studentDiscountType === 'percentage' ? 'যেমন: 5' : 'যেমন: 50'}
                        />
                        <span className="absolute right-3 top-2 text-xs text-[var(--text-muted)] font-bold font-inter">
                          {policyForm.studentDiscountType === 'percentage' ? '%' : '৳'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-color)]">
              <button
                type="button"
                onClick={() => setEditingPolicyCourse(null)}
                className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-xs font-bold text-[var(--text-heading)] hover:bg-[var(--surface-tertiary)] cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={isSavingPolicy}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-xs cursor-pointer disabled:opacity-50"
              >
                {isSavingPolicy ? 'সংরক্ষণ হচ্ছে...' : 'সংরক্ষণ করুন'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
