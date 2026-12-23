import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { EnrollmentRequest } from '../../types';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  subscribeEnrollmentRequests,
  confirmEnrollmentRequest,
  rejectEnrollmentRequest,
  generateEnrollmentConfirmationLink,
} from '../../lib/enrollmentRequestService';
import { subscribeReferralSettings, ReferralSettings } from '../../lib/referralService';
import {
  Clock,
  CheckCircle2,
  XCircle,
  Search,
  Copy,
  Check,
  ExternalLink,
  User,
  BookOpen,
  Gift,
  RefreshCw,
  Eye,
  CheckCheck,
  Layers,
} from 'lucide-react';

interface AdminEnrollmentRequestsTabProps {
  onOpenConfirmView?: (requestId: string) => void;
  isSuperAdmin?: boolean;
  adminUid?: string;
}

export const AdminEnrollmentRequestsTab: React.FC<AdminEnrollmentRequestsTabProps> = ({
  onOpenConfirmView,
  isSuperAdmin = false,
  adminUid,
}) => {
  const { currentUser, isAdmin, showToast, navigateTo } = useApp();
  const effectiveAdminUid = adminUid || currentUser?.uid || '';
  const [requests, setRequests] = useState<EnrollmentRequest[]>([]);
  const [referralSettings, setReferralSettings] = useState<ReferralSettings | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'confirmed' | 'rejected'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);

  useEffect(() => {
    const unsubRequests = subscribeEnrollmentRequests(
      (data) => {
        setRequests(data);
      },
      { isSuperAdmin, adminUid: effectiveAdminUid }
    );
    const unsubSettings = subscribeReferralSettings((settings) => {
      setReferralSettings(settings);
    });
    return () => {
      unsubRequests();
      unsubSettings();
    };
  }, [isSuperAdmin, effectiveAdminUid]);

  const handleCopyLink = (req: EnrollmentRequest, e: React.MouseEvent) => {
    e.stopPropagation();
    const link = generateEnrollmentConfirmationLink(req.id);
    navigator.clipboard.writeText(link);
    setCopiedId(req.id);
    showToast(`কনফার্মেশন লিংক কপি করা হয়েছে: ${req.courseTitle}`, 'success');
    setTimeout(() => {
      setCopiedId((curr) => (curr === req.id ? null : curr));
    }, 2500);
  };

  const handleQuickConfirm = async (req: EnrollmentRequest, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!currentUser || !isAdmin) {
      showToast('শুধুমাত্র অ্যাডমিন কনফার্ম করতে পারেন', 'error');
      return;
    }

    if (req.status === 'confirmed') {
      showToast('এই রিকোয়েস্টটি ইতিমধ্যে কনফার্ম করা হয়েছে', 'info');
      return;
    }

    setProcessingId(req.id);
    try {
      const res = await confirmEnrollmentRequest(req.id, {
        uid: currentUser.uid,
        email: currentUser.email || '',
        name: currentUser.name || 'Admin',
      });

      if (res.success) {
        showToast(`সফলভাবে কনফার্ম করা হয়েছে! শিক্ষার্থী "${req.studentName}" কোর্সে অ্যাক্সেস পেয়েছেন।`, 'success');
      } else {
        showToast(res.error || 'কনফার্মেশন ব্যর্থ হয়েছে', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'কনফার্মেশন সম্পন্ন করতে ত্রুটি হয়েছে', 'error');
    } finally {
      setProcessingId(null);
    }
  };

  const handleQuickReject = async (req: EnrollmentRequest, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!currentUser || !isAdmin) {
      showToast('শুধুমাত্র অ্যাডমিন বাতিল করতে পারেন', 'error');
      return;
    }

    setProcessingId(req.id);
    try {
      const res = await rejectEnrollmentRequest(
        req.id,
        {
          uid: currentUser.uid,
          email: currentUser.email || '',
          name: currentUser.name || 'Admin',
        },
        'Admin rejected from dashboard'
      );

      if (res.success) {
        showToast('এনরোলমেন্ট রিকোয়েস্ট বাতিল করা হয়েছে', 'info');
      } else {
        showToast(res.error || 'বাতিল করা সম্ভব হয়নি', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'বাতিল করতে ত্রুটি হয়েছে', 'error');
    } finally {
      setProcessingId(null);
    }
  };

  const filteredRequests = requests.filter((r) => {
    if (filter !== 'all' && r.status !== filter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const matchStudent = r.studentName?.toLowerCase().includes(q) ||
        r.studentEmail?.toLowerCase().includes(q) ||
        r.studentAccountNumber?.toLowerCase().includes(q);
      const matchCourse = r.courseTitle?.toLowerCase().includes(q);
      const matchRef = r.referralCode?.toLowerCase().includes(q) ||
        r.referrerName?.toLowerCase().includes(q);
      const matchId = r.id?.toLowerCase().includes(q);
      return matchStudent || matchCourse || matchRef || matchId;
    }
    return true;
  });

  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const confirmedCount = requests.filter((r) => r.status === 'confirmed').length;
  const rejectedCount = requests.filter((r) => r.status === 'rejected').length;

  return (
    <div className="space-y-5">
      {/* Top Banner & Stats */}
      <AnimatedView glow={pendingCount > 0 ? 'amber' : 'blue'} glowLevel={1}>
        <div className="p-5 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h2 className="nx-h2 text-[var(--text-heading)]">
                ম্যানুয়াল এনরোলমেন্ট কনফার্মেশন
              </h2>
              {pendingCount > 0 && (
                <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 text-amber-600 dark:text-amber-400 text-xs font-bold border border-amber-500/30 animate-pulse">
                  {pendingCount} পেন্ডিং
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              শিক্ষার্থী কর্তৃক দাখিলকৃত কোর্স এনরোলমেন্ট রিকোয়েস্ট যাচাই ও অনুমোদন করুন। রেফারেল কমিশন শুধুমাত্র সফল কনফার্মেশনের পরই স্বয়ংক্রিয়ভাবে সক্রিয় হবে।
            </p>
          </div>

          {/* Quick Stat Badges */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="px-3 py-1.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs">
              <span className="text-[var(--text-muted)] mr-1.5">মোট:</span>
              <span className="font-bold text-[var(--text-primary)]">{requests.length}</span>
            </div>
            <div className="px-3 py-1.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-600 dark:text-amber-400">
              <span className="mr-1.5 font-medium">পেন্ডিং:</span>
              <span className="font-bold">{pendingCount}</span>
            </div>
            <div className="px-3 py-1.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-600 dark:text-emerald-400">
              <span className="mr-1.5 font-medium">অনুমোদিত:</span>
              <span className="font-bold">{confirmedCount}</span>
            </div>
          </div>
        </div>
      </AnimatedView>

      {/* Filter and Search Bar */}
      <AnimatedView staggerIndex={1}>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] overflow-x-auto text-xs font-semibold">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
              filter === 'all'
                ? 'bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-xs font-bold'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            সকল ({requests.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('pending')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
              filter === 'pending'
                ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 font-bold shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            পেন্ডিং ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('confirmed')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
              filter === 'confirmed'
                ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 font-bold shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            অনুমোদিত ({confirmedCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('rejected')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer ${
              filter === 'rejected'
                ? 'bg-rose-500/20 text-rose-600 dark:text-rose-400 font-bold shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            বাতিল ({rejectedCount})
          </button>
        </div>

        {/* Search Input */}
        <div className="relative sm:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="শিক্ষার্থী, কোর্স বা রেফারেল কোড খুঁজুন..."
            className="w-full pl-9 pr-3.5 py-2 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-hidden focus:border-[var(--brand-primary)]"
          />
        </div>
        </div>
      </AnimatedView>

      {/* Requests List */}
      {filteredRequests.length === 0 ? (
        <AnimatedView>
          <div className="p-12 text-center rounded-3xl glass-panel border border-[var(--border-color)] space-y-2">
            <Clock className="w-10 h-10 text-[var(--text-muted)] mx-auto opacity-50" />
            <h3 className="nx-card-title text-[var(--text-heading)]">কোনো রিকোয়েস্ট পাওয়া যায়নি</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              {searchQuery
                ? 'অনুসন্ধানের সাথে কোনো এনরোলমেন্ট রিকোয়েস্ট মেলেনি।'
                : 'বর্তমানে এই ক্যাটাগরিতে কোনো এনরোলমেন্ট রিকোয়েস্ট নেই।'}
            </p>
          </div>
        </AnimatedView>
      ) : (
        <div className="grid grid-cols-1 gap-3.5">
          {filteredRequests.map((req, idx) => {
            const isItemPending = req.status === 'pending';
            const isItemConfirmed = req.status === 'confirmed';
            const isItemRejected = req.status === 'rejected';

            return (
              <AnimatedView key={req.id} staggerIndex={Math.min(idx, 6)}>
                <div
                  className="p-4 sm:p-5 rounded-3xl glass-panel-solid border border-[var(--border-color)] hover:border-[var(--brand-primary)]/40 transition-all shadow-xs space-y-3.5"
                >
                {/* Header Row: ID, Course, Status */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2 border-b border-[var(--border-color)]">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-[var(--text-heading)]">
                        {req.courseTitle}
                      </span>
                      {req.isCombo && (
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30 inline-flex items-center gap-1">
                          <Layers className="w-3 h-3" />
                          Combo ({req.comboCourseIds?.length || 0} Courses)
                        </span>
                      )}
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-[var(--surface-secondary)] text-[var(--text-muted)] border border-[var(--border-color)]">
                        {req.id}
                      </span>
                    </div>
                    <span className="text-[11px] text-[var(--text-muted)] block">
                      জমা: {new Date(req.createdAt).toLocaleString('bn-BD')}
                    </span>
                  </div>

                  {/* Status Indicator */}
                  <div className="flex items-center gap-2">
                    {isItemPending && (
                      <span className="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-xs font-bold flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        <span>পেন্ডিং</span>
                      </span>
                    )}
                    {isItemConfirmed && (
                      <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-xs font-bold flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>অনুমোদিত</span>
                      </span>
                    )}
                    {isItemRejected && (
                      <span className="px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold flex items-center gap-1">
                        <XCircle className="w-3.5 h-3.5" />
                        <span>বাতিল</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Details Grid: Student, Referral, Financials */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  {/* Student Info */}
                  <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1">
                    <span className="text-[11px] uppercase font-semibold text-[var(--text-muted)] block">
                      শিক্ষার্থী (Student)
                    </span>
                    <span className="font-bold text-[var(--text-primary)] block truncate">
                      {req.studentName}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-secondary)] block truncate">
                      {req.studentEmail}
                    </span>
                    <span className="text-[11px] font-mono text-[var(--brand-primary)] font-semibold block">
                      ID: {req.studentAccountNumber || 'NX-N/A'}
                    </span>
                  </div>

                  {/* Referral Info */}
                  <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1">
                    <span className="text-[11px] uppercase font-semibold text-[var(--text-muted)] block">
                      রেফারেল তথ্য (Referral)
                    </span>
                    {req.referralCode ? (
                      <>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-[var(--text-heading)]">
                            {req.referralCode}
                          </span>
                          <span className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold">
                            (মালিক: {req.referrerName || 'নির্ধারিত'})
                          </span>
                        </div>
                        <span className="text-[11px] text-[var(--text-muted)] block">
                          ছাড়: {req.discountRate}% (-৳{req.discountAmount?.toLocaleString()})
                        </span>
                        <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium block">
                          {(() => {
                            const commRate = req.commissionRate ?? (typeof referralSettings?.commissionRate === 'number' ? referralSettings.commissionRate : 0);
                            const expectedComm = req.expectedCommission ?? Math.round(((req.coursePrice || 0) * commRate) / 100);
                            return `প্রত্যাশিত কমিশন: ৳${expectedComm.toLocaleString()} (${commRate}%)`;
                          })()}
                        </span>
                      </>
                    ) : (
                      <span className="text-[11px] text-[var(--text-muted)] italic block pt-1">
                        কোনো রেফারেল কোড নেই (No referral used)
                      </span>
                    )}
                  </div>

                  {/* Pricing Breakdown */}
                  <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1">
                    <span className="text-[11px] uppercase font-semibold text-[var(--text-muted)] block">
                      অর্থপ্রদানের তথ্য (Payment)
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[var(--text-secondary)]">মূল মূল্য:</span>
                      <span className="font-inter font-semibold text-[var(--text-primary)]">
                        ৳{req.coursePrice?.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-0.5 border-t border-[var(--border-color)]/60">
                      <span className="font-bold text-[var(--text-heading)]">চূড়ান্ত প্রদেয়:</span>
                      <span className="font-inter font-extrabold text-sm text-[var(--brand-primary)]">
                        ৳{req.finalPayableAmount?.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Audit Line for Confirmed/Rejected */}
                {req.confirmedAt && (
                  <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>
                      অনুমোদনকারী: {req.confirmedByName || req.confirmedBy} (
                      {new Date(req.confirmedAt).toLocaleString('bn-BD')})
                    </span>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {/* Left: Copy & Open Link (Requirement 4) */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={(e) => handleCopyLink(req, e)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 transition-all"
                      title="কনফার্মেশন পেজের সিকিউর লিংক কপি করুন"
                    >
                      {copiedId === req.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                          <span className="text-emerald-600 dark:text-emerald-400">কপি সম্পন্ন!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>লিংক কপি করুন</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (onOpenConfirmView) {
                          onOpenConfirmView(req.id);
                        } else {
                          window.location.search = `?confirm_enrollment=${encodeURIComponent(req.id)}`;
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer transition-all"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>পেজ ওপেন করুন</span>
                    </button>
                  </div>

                  {/* Right: Confirm & Reject Actions */}
                  {isItemPending && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => handleQuickConfirm(req, e)}
                        disabled={processingId === req.id}
                        className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer disabled:opacity-50"
                      >
                        {processingId === req.id ? (
                          <>
                            <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            <span>কনফার্ম হচ্ছে...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4" />
                            <span>কনফার্ম করুন</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={(e) => handleQuickReject(req, e)}
                        disabled={processingId === req.id}
                        className="px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>বাতিল</span>
                      </button>
                    </div>
                  )}
                </div>
                </div>
              </AnimatedView>
            );
          })}
        </div>
      )}
    </div>
  );
};
