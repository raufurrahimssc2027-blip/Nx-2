import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { EnrollmentRequest } from '../../types';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  getEnrollmentRequest,
  confirmEnrollmentRequest,
  rejectEnrollmentRequest,
  generateEnrollmentConfirmationLink,
} from '../../lib/enrollmentRequestService';
import { getAdminReferralSettings, ReferralSettings } from '../../lib/referralService';
import {
  Shield,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  Clock,
  User,
  BookOpen,
  Gift,
  Copy,
  Check,
  ArrowLeft,
  AlertTriangle,
  LogIn,
  ExternalLink,
  Sparkles,
  KeyRound,
  Eye,
  EyeOff,
  AlertCircle,
  X,
  Layers,
} from 'lucide-react';

interface AdminEnrollmentConfirmViewProps {
  requestId: string;
  onBack?: () => void;
}

export const AdminEnrollmentConfirmView: React.FC<AdminEnrollmentConfirmViewProps> = ({
  requestId,
  onBack,
}) => {
  const { language } = useLanguage();
  const {
    currentUser,
    isAdmin,
    authInitializing,
    loginWithGoogle,
    pendingAuthConflict,
    clearPendingAuthConflict,
    resolveCredentialConflictWithEmail,
    navigateTo,
    showToast,
  } = useApp();

  const [request, setRequest] = useState<EnrollmentRequest | null>(null);
  const [referralSettings, setReferralSettings] = useState<ReferralSettings | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [showRejectModal, setShowRejectModal] = useState<boolean>(false);
  const [rejectReason, setRejectReason] = useState<string>('');

  // Admin credential verification modal state
  const [conflictModalOpen, setConflictModalOpen] = useState<boolean>(false);
  const [conflictEmail, setConflictEmail] = useState<string>('');
  const [conflictPassword, setConflictPassword] = useState<string>('');
  const [conflictShowPassword, setConflictShowPassword] = useState<boolean>(false);
  const [conflictPendingCred, setConflictPendingCred] = useState<any>(null);
  const [conflictLinkingLoading, setConflictLinkingLoading] = useState<boolean>(false);
  const [conflictError, setConflictError] = useState<string | null>(null);

  useEffect(() => {
    if (!currentUser && pendingAuthConflict) {
      setConflictEmail(pendingAuthConflict.email || '');
      setConflictPendingCred(pendingAuthConflict.pendingCredential || null);
      setConflictPassword('');
      setConflictError(null);
      setConflictModalOpen(true);
    }
  }, [currentUser, pendingAuthConflict]);

  // Fetch request on mount or when requestId changes
  useEffect(() => {
    let isMounted = true;
    if (!requestId) {
      setLoadError('কোনো রিকোয়েস্ট আইডি পাওয়া যায়নি (Missing request ID)');
      setIsLoading(false);
      return;
    }

    const fetchReq = async () => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const [data, settings] = await Promise.all([
          getEnrollmentRequest(requestId),
          getAdminReferralSettings(),
        ]);
        if (!isMounted) return;
        if (settings) {
          setReferralSettings(settings);
        }
        if (!data) {
          setLoadError('এনরোলমেন্ট রিকোয়েস্টটি সিস্টেমে পাওয়া যায়নি। লিংকটি সঠিক কিনা যাচাই করুন।');
        } else {
          setRequest(data);
        }
      } catch (err: any) {
        if (isMounted) {
          setLoadError(err?.message || 'রিকোয়েস্ট লোড করা সম্ভব হয়নি');
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    fetchReq();
    return () => {
      isMounted = false;
    };
  }, [requestId]);

  const handleCopyLink = () => {
    const link = generateEnrollmentConfirmationLink(requestId);
    navigator.clipboard.writeText(link);
    setCopiedLink(true);
    showToast('কনফার্মেশন লিংক সফলভাবে কপি করা হয়েছে!', 'success');
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleConfirm = async () => {
    if (!currentUser || !isAdmin) {
      showToast('শুধুমাত্র অনুমোদিত অ্যাডমিন কনফার্ম করতে পারেন', 'error');
      return;
    }
    if (!request) return;

    if (request.status === 'confirmed') {
      showToast('এই রিকোয়েস্টটি ইতিমধ্যে অনুমোদন করা হয়েছে', 'info');
      return;
    }

    setIsProcessing(true);
    try {
      const res = await confirmEnrollmentRequest(requestId, {
        uid: currentUser.uid,
        email: currentUser.email || '',
        name: currentUser.name || 'Administrator',
      });

      if (res.success && res.request) {
        setRequest(res.request);
        showToast('এনরোলমেন্ট সফলভাবে অনুমোদিত হয়েছে! কোর্স অ্যাক্সেস ও কমিশন সক্রিয় হয়েছে।', 'success');
      } else {
        showToast(res.error || 'কনফার্মেশন ব্যর্থ হয়েছে', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'কনফার্মেশন সম্পন্ন করতে ত্রুটি হয়েছে', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!currentUser || !isAdmin) {
      showToast('শুধুমাত্র অনুমোদিত অ্যাডমিন বাতিল করতে পারেন', 'error');
      return;
    }
    if (!request) return;

    setIsProcessing(true);
    try {
      const res = await rejectEnrollmentRequest(
        requestId,
        {
          uid: currentUser.uid,
          email: currentUser.email || '',
          name: currentUser.name || 'Administrator',
        },
        rejectReason.trim() || 'Admin rejected enrollment request'
      );

      if (res.success) {
        setRequest((prev) => (prev ? { ...prev, status: 'rejected', rejectReason: rejectReason.trim() } : null));
        setShowRejectModal(false);
        showToast('এনরোলমেন্ট রিকোয়েস্ট বাতিল করা হয়েছে', 'info');
      } else {
        showToast(res.error || 'রিকোয়েস্ট বাতিল ব্যর্থ হয়েছে', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'রিকোয়েস্ট বাতিল করতে ত্রুটি হয়েছে', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // 1. Auth Initializing State
  if (authInitializing) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="text-center space-y-3">
          <div className="w-12 h-12 border-4 border-[var(--brand-primary)] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-[var(--text-secondary)]">
            নিরাপত্তা যাচাই হচ্ছে / Verifying security...
          </p>
        </div>
      </div>
    );
  }

  // 2. Unauthenticated or active Admin Conflict Recovery Modal State
  if (!currentUser || conflictModalOpen) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <AnimatedView className="w-full max-w-md">
          <div className="w-full max-w-md p-6 sm:p-8 rounded-3xl glass-panel border border-[var(--border-color)] text-center shadow-xl space-y-5">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto border border-amber-500/20">
              <ShieldAlert className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <h2 className="nx-h2 text-[var(--text-heading)]">
                অ্যাডমিন লগইন প্রয়োজন
              </h2>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                এই এনরোলমেন্ট কনফার্মেশন পেজটি শুধুমাত্র অনুমোদিত নেক্সোরা অ্যাডমিনদের জন্য সংরক্ষিত। অনুগ্রহ করে অ্যাডমিন অ্যাকাউন্ট দিয়ে লগইন করুন।
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-left space-y-1 font-mono">
              <span className="text-[11px] text-[var(--text-muted)] uppercase block font-semibold">Request Token</span>
              <span className="font-bold text-[var(--text-primary)] break-all">{requestId}</span>
            </div>

            <button
              onClick={async () => {
                try {
                  await loginWithGoogle();
                } catch (err: any) {
                  if (err?.code === 'auth/account-exists-with-different-credential') {
                    setConflictEmail(err?.email || err?.customData?.email || '');
                    setConflictPendingCred(err?.pendingCredential || null);
                    setConflictPassword('');
                    setConflictError(null);
                    setConflictModalOpen(true);
                  } else if (err?.code === 'auth/unauthorized-domain') {
                    showToast(
                      `Firebase Authorized Domain required: Add "${window.location.hostname}" in Firebase Console Authentication settings.`,
                      'error'
                    );
                  } else if (err?.code !== 'auth/popup-closed-by-user' && err?.code !== 'auth/cancelled-popup-request') {
                    showToast(err?.message || 'Google Login failed', 'error');
                  }
                }
              }}
              className="w-full py-3.5 px-4 rounded-2xl btn-nexora-primary text-sm font-semibold flex items-center justify-center gap-2 shadow-md cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>অ্যাডমিন গুগল অ্যাকাউন্টে লগইন করুন</span>
            </button>

            <button
              onClick={() => {
                if (onBack) onBack();
                else navigateTo('main');
              }}
              className="w-full py-2.5 px-4 rounded-2xl btn-nexora-secondary text-xs font-semibold cursor-pointer"
            >
              প্রধান পাতায় ফিরুন
            </button>
          </div>
        </AnimatedView>

        {/* Admin Credential Conflict & Linking Modal */}
        {conflictModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
            <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl p-6 w-full max-w-md shadow-2xl space-y-4 text-left max-h-[90dvh] overflow-y-auto overscroll-contain">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="nx-h3 text-[var(--text-heading)]">
                      {language === 'bn' ? 'অ্যাডমিন গুগল সংযুক্তকরণ' : 'Link Admin Google Account'}
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] font-inter">
                      {conflictEmail}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setConflictModalOpen(false);
                    clearPendingAuthConflict();
                  }}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {language === 'bn'
                  ? 'এই ইমেইল দিয়ে ইতিপূর্বে পাসওয়ার্ড দিয়ে একটি অ্যাডমিন অ্যাকাউন্ট রয়েছে। বিদ্যমান অ্যাডমিন UID ও অনুমতি অক্ষুণ্ণ রাখতে পাসওয়ার্ড দিয়ে লগইন করুন।'
                  : 'An Email/Password account already exists for this email. Enter your password to sign in with your preserved Admin UID & privileges.'}
              </p>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setConflictError(null);
                  if (!conflictPassword) {
                    setConflictError(
                      language === 'bn' ? 'অনুগ্রহ করে অ্যাকাউন্টের পাসওয়ার্ড দিন।' : 'Please enter your password.'
                    );
                    return;
                  }
                  setConflictLinkingLoading(true);
                  try {
                    const res = await resolveCredentialConflictWithEmail(
                      conflictEmail,
                      conflictPassword,
                      conflictPendingCred,
                      { stayOnCurrentView: true }
                    );
                    clearPendingAuthConflict();
                    if (res.linked) {
                      showToast(
                        language === 'bn'
                          ? 'গুগল অ্যাকাউন্ট স্বয়ংক্রিয়ভাবে আপনার অ্যাডমিন অ্যাকাউন্টে যুক্ত হয়েছে!'
                          : 'Google account linked automatically to your existing admin UID!',
                        'success'
                      );
                    }
                    setConflictModalOpen(false);
                  } catch (authErr: any) {
                    const code = authErr?.code || '';
                    if (
                      code === 'auth/wrong-password' ||
                      code === 'auth/invalid-credential' ||
                      code === 'auth/invalid-login-credentials'
                    ) {
                      setConflictError(
                        language === 'bn'
                          ? 'পাসওয়ার্ড সঠিক নয়। অনুগ্রহ করে সঠিক পাসওয়ার্ড দিন।'
                          : 'Incorrect password. Please enter your valid password.'
                      );
                    } else {
                      setConflictError(authErr?.message || 'Login failed.');
                    }
                  } finally {
                    setConflictLinkingLoading(false);
                  }
                }}
                className="space-y-3.5"
              >
                <div>
                  <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">
                    {language === 'bn' ? 'অ্যাকাউন্টের পাসওয়ার্ড দিন' : 'Enter Account Password'}
                  </label>
                  <div className="relative">
                    <input
                      type={conflictShowPassword ? 'text' : 'password'}
                      value={conflictPassword}
                      onChange={(e) => setConflictPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/50 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--brand-primary)]"
                    />
                    <button
                      type="button"
                      onClick={() => setConflictShowPassword(!conflictShowPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] cursor-pointer"
                    >
                      {conflictShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {conflictError && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 text-xs flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{conflictError}</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConflictModalOpen(false);
                      clearPendingAuthConflict();
                    }}
                    className="px-4 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
                  >
                    {language === 'bn' ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={conflictLinkingLoading}
                    className="px-4 py-2 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:opacity-95 active:scale-95 transition-all cursor-pointer shadow-sm disabled:opacity-50 flex items-center gap-1.5"
                  >
                    {conflictLinkingLoading && (
                      <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    )}
                    <span>{language === 'bn' ? 'লগইন করুন' : 'Sign In'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // 3. Authenticated as Student (NOT Admin) State
  if (!isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <AnimatedView className="w-full max-w-md">
          <div className="w-full max-w-md p-6 sm:p-8 rounded-3xl glass-panel border border-rose-500/30 text-center shadow-xl space-y-5">
            <div className="w-16 h-16 rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto border border-rose-500/20">
              <ShieldAlert className="w-8 h-8" />
            </div>
            <div className="space-y-2">
              <h2 className="nx-h2 text-[var(--text-heading)]">
                অ্যাক্সেস অস্বীকৃত / Access Denied
              </h2>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                আপনি বর্তমানে একজন শিক্ষার্থী অ্যাকাউন্ট হিসেবে লগইন আছেন (<span className="font-semibold text-[var(--text-primary)]">{currentUser.email}</span>)।
                শুধুমাত্র অনুমোদিত নেক্সোরা অ্যাডমিনরা এনরোলমেন্ট নিশ্চিত বা অনুমোদন করতে পারেন।
              </p>
            </div>

            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-700 dark:text-rose-400 font-medium">
              নিরাপত্তা সতর্কতা: সাধারণ শিক্ষার্থী বা ব্যবহারকারীগণ এই পোর্টালে প্রবেশের অনুমতিপ্রাপ্ত নন।
            </div>

            <div className="space-y-2">
              <button
                onClick={() => {
                  if (onBack) onBack();
                  else navigateTo('main');
                }}
                className="w-full py-3 px-4 rounded-2xl btn-nexora-primary text-sm font-semibold cursor-pointer"
              >
                হোম স্ক্রিনে ফিরে যান
              </button>
            </div>
          </div>
        </AnimatedView>
      </div>
    );
  }

  // 4. Loading Request Details
  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-3 border-[var(--brand-primary)] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs font-medium text-[var(--text-secondary)]">
            রিকোয়েস্ট তথ্য লোড হচ্ছে...
          </p>
        </div>
      </div>
    );
  }

  // 5. Error Loading Request
  if (loadError || !request) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <AnimatedView className="w-full max-w-md">
          <div className="w-full max-w-md p-6 rounded-3xl glass-panel border border-[var(--border-color)] text-center shadow-lg space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="nx-h3 text-[var(--text-heading)]">রিকোয়েস্ট পাওয়া যায়নি</h3>
            <p className="text-xs text-[var(--text-secondary)]">{loadError}</p>
            <button
              onClick={() => {
                if (onBack) onBack();
                else navigateTo('admin_panel');
              }}
              className="w-full py-2.5 px-4 rounded-2xl btn-nexora-secondary text-xs font-semibold cursor-pointer"
            >
              অ্যাডমিন প্যানেলে ফিরে যান
            </button>
          </div>
        </AnimatedView>
      </div>
    );
  }

  const isConfirmed = request.status === 'confirmed';
  const isRejected = request.status === 'rejected';
  const isPending = request.status === 'pending';

  return (
    <div className="min-h-screen p-4 sm:p-6 flex flex-col justify-between max-w-2xl mx-auto space-y-6">
      {/* Top Bar / Header */}
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-[var(--border-color)]">
        <button
          onClick={() => {
            if (onBack) onBack();
            else navigateTo('admin_panel');
          }}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>অ্যাডমিন প্যানেল</span>
        </button>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>অ্যাডমিন অনুমোদন পোর্টাল</span>
          </span>
        </div>
      </div>

      {/* Main Confirmation Card */}
      <AnimatedView>
        <div className="p-6 sm:p-7 rounded-3xl glass-panel-solid border border-[var(--border-color)] shadow-xl space-y-6">
        {/* Title & Status Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold text-[var(--brand-primary)] uppercase tracking-wider">
              ম্যানুয়াল এনরোলমেন্ট অনুমোদন / Manual Enrollment Confirmation
            </span>
            <h1 className="text-lg sm:text-xl font-bold text-[var(--text-heading)]">
              রিকোয়েস্ট যাচাই ও কনফার্মেশন
            </h1>
            <div className="text-[11px] font-mono text-[var(--text-muted)] flex items-center gap-1.5">
              <span>ID:</span>
              <span className="font-bold text-[var(--text-primary)]">{request.id}</span>
            </div>
          </div>

          {/* Status Badge */}
          <div>
            {isPending && (
              <span className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-xs font-bold flex items-center gap-1.5">
                <Clock className="w-4 h-4" />
                <span>পেন্ডিং (PENDING)</span>
              </span>
            )}
            {isConfirmed && (
              <span className="px-3 py-1.5 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-xs font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>অনুমোদিত (CONFIRMED)</span>
              </span>
            )}
            {isRejected && (
              <span className="px-3 py-1.5 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-bold flex items-center gap-1.5">
                <XCircle className="w-4 h-4" />
                <span>বাতিল (REJECTED)</span>
              </span>
            )}
          </div>
        </div>

        {/* 9 Required Details Showcase */}
        <div className="space-y-4">
          {/* 1. Student Details */}
          <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2">
            <span className="text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>শিক্ষার্থী বিবরণ (Student Details)</span>
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs">
              <div>
                <span className="text-[11px] text-[var(--text-muted)] block">নাম (Name)</span>
                <span className="font-bold text-[var(--text-primary)]">{request.studentName}</span>
              </div>
              <div>
                <span className="text-[11px] text-[var(--text-muted)] block">ইমেইল (Email)</span>
                <span className="font-bold text-[var(--text-primary)] font-mono truncate block">
                  {request.studentEmail}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-[var(--text-muted)] block">স্টুডেন্ট আইডি (Account ID)</span>
                <span className="font-bold text-[var(--brand-primary)] font-mono">
                  {request.studentAccountNumber || 'NX-N/A'}
                </span>
              </div>
            </div>
          </div>

          {/* 2. Course / Combo Package Details */}
          <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider flex items-center gap-1.5">
                {request.isCombo ? (
                  <Layers className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                ) : (
                  <BookOpen className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                )}
                <span>
                  {request.isCombo
                    ? 'কম্বো প্যাকেজ বিবরণ (Combo Package Details)'
                    : 'কোর্স বিবরণ (Course Details)'}
                </span>
              </span>
              {request.isCombo && (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30">
                  {request.comboCourseIds?.length || 0} Courses Included
                </span>
              )}
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-xs">
              <div>
                <span className="text-[11px] text-[var(--text-muted)] block">
                  {request.isCombo ? 'প্যাকেজের নাম (Combo Name)' : 'কোর্সের নাম (Course Name)'}
                </span>
                <span className="font-bold text-sm text-[var(--text-heading)]">{request.courseTitle}</span>
              </div>
              <div className="sm:text-right">
                <span className="text-[11px] text-[var(--text-muted)] block">মূল মূল্য (Original Price)</span>
                <span className="font-extrabold text-sm font-inter text-[var(--text-primary)]">
                  ৳{request.coursePrice?.toLocaleString()}
                </span>
              </div>
            </div>
          </div>

          {/* 3. Referral Details, Discount & Expected Commission */}
          <div className="p-4 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--brand-primary)] uppercase tracking-wider flex items-center gap-1.5">
                <Gift className="w-3.5 h-3.5" />
                <span>রেফারেল ও কমিশন বিশ্লেষণ (Referral & Commission)</span>
              </span>
              {request.referralCode ? (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/30">
                  রেফারেল কোড ব্যবহৃত হয়েছে
                </span>
              ) : (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-600 dark:text-slate-400">
                  রেফারেল কোড ছাড়া
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 text-xs">
              {/* Referral Code Used */}
              <div className="p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
                <span className="text-[11px] text-[var(--text-muted)] block">রেফারেল কোড (Code)</span>
                <span className="font-bold font-mono text-[var(--text-heading)]">
                  {request.referralCode || 'প্রযোজ্য নয় (None)'}
                </span>
              </div>

              {/* Referral Code Owner */}
              <div className="p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
                <span className="text-[11px] text-[var(--text-muted)] block">কোড মালিক (Owner)</span>
                <span className="font-bold text-[var(--text-primary)] truncate block">
                  {request.referrerName || (request.referralCode ? 'নির্ধারিত' : 'প্রযোজ্য নয়')}
                </span>
                {request.referrerAccountNumber && (
                  <span className="text-[11px] font-mono text-[var(--text-muted)] block">
                    {request.referrerAccountNumber}
                  </span>
                )}
              </div>

              {/* Applied Discount */}
              <div className="p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
                <span className="text-[11px] text-[var(--text-muted)] block">প্রযুক্ত ছাড় (Discount)</span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400 font-inter">
                  {request.discountRate ? `${request.discountRate}% (-৳${request.discountAmount?.toLocaleString()})` : '৳০'}
                </span>
              </div>

              {/* Expected Commission (Admin View) */}
              <div className="p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
                <span className="text-[11px] text-[var(--text-muted)] block">প্রত্যাশিত কমিশন (Admin Only)</span>
                <span className="font-bold text-blue-600 dark:text-blue-400 font-inter">
                  {request.referralCode
                    ? (() => {
                        const commRate = request.commissionRate ?? (typeof referralSettings?.commissionRate === 'number' ? referralSettings.commissionRate : 0);
                        const expectedComm = request.expectedCommission ?? Math.round(((request.coursePrice || 0) * commRate) / 100);
                        return `৳${expectedComm.toLocaleString()} (${commRate}%)`;
                      })()
                    : '৳০'}
                </span>
              </div>
            </div>
          </div>

          {/* 4. Final Payable Amount Spotlight */}
          <div className="p-4 rounded-2xl bg-[var(--surface-primary)] border-2 border-[var(--brand-primary)]/30 flex items-center justify-between shadow-xs">
            <div>
              <span className="text-xs font-semibold text-[var(--text-secondary)] block">
                চূড়ান্ত প্রদেয় মূল্য (Final Payable Amount):
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                শিক্ষার্থী কর্তৃক পরিশোধযোগ্য নিশ্চিতকৃত মূল্য
              </span>
            </div>
            <div className="text-right">
              <span className="text-xl sm:text-2xl font-extrabold font-inter text-[var(--brand-primary)]">
                ৳{request.finalPayableAmount?.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Audit History & Timestamp Card */}
          <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1.5 text-[11px] text-[var(--text-secondary)]">
            <div className="flex items-center justify-between">
              <span>রিকোয়েস্ট তৈরির সময় (Created At):</span>
              <span className="font-semibold text-[var(--text-primary)]">
                {request.createdAt ? new Date(request.createdAt).toLocaleString('bn-BD') : 'N/A'}
              </span>
            </div>

            {request.confirmedAt && (
              <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400">
                <span>অনুমোদনের সময় (Confirmed At):</span>
                <span className="font-semibold">
                  {new Date(request.confirmedAt).toLocaleString('bn-BD')}
                </span>
              </div>
            )}

            {request.confirmedBy && (
              <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400">
                <span>অনুমোদনকারী (Confirmed By):</span>
                <span className="font-semibold font-mono">
                  {request.confirmedByName || request.confirmedBy}
                </span>
              </div>
            )}

            {request.rejectedAt && (
              <div className="flex items-center justify-between text-rose-600 dark:text-rose-400">
                <span>বাতিলের সময় (Rejected At):</span>
                <span className="font-semibold">
                  {new Date(request.rejectedAt).toLocaleString('bn-BD')}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Copy/Share Confirmation Link Section (Requirement 4) */}
        <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className="text-xs font-semibold text-[var(--text-heading)] flex items-center gap-1.5">
              <ExternalLink className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>কনফার্মেশন শেয়ার লিংক (Shareable Confirmation Link)</span>
            </span>
            <span className="text-[11px] text-[var(--text-muted)] block">
              এই লিংকটি শুধুমাত্র অনুমোদিত অ্যাডমিনরা অ্যাক্সেস করতে পারেন (টোকেন-সুরক্ষিত)
            </span>
          </div>

          <button
            type="button"
            onClick={handleCopyLink}
            className="px-3.5 py-2 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer shadow-xs active:scale-95 transition-all flex-shrink-0"
          >
            {copiedLink ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-500" />
                <span className="text-emerald-600 dark:text-emerald-400">কপি সম্পন্ন!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>লিংক কপি করুন (Copy Link)</span>
              </>
            )}
          </button>
        </div>

        {/* Action Controls: Confirm & Reject */}
        <div className="space-y-3 pt-2">
          {isPending && (
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                id="admin-confirm-enrollment-btn"
                type="button"
                onClick={handleConfirm}
                disabled={isProcessing}
                className="flex-1 py-3.5 px-5 rounded-2xl btn-nexora-primary text-sm font-bold flex items-center justify-center gap-2 shadow-lg active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50"
              >
                {isProcessing ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>কনফার্ম করা হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-5 h-5" />
                    <span>এনরোলমেন্ট নিশ্চিত করুন (Confirm Enrollment)</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowRejectModal(true)}
                disabled={isProcessing}
                className="py-3 px-4 rounded-2xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
              >
                <XCircle className="w-4 h-4" />
                <span>বাতিল করুন (Reject)</span>
              </button>
            </div>
          )}

          {isConfirmed && (
            <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-center space-y-1">
              <div className="flex items-center justify-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold text-sm">
                <CheckCircle2 className="w-5 h-5" />
                <span>এই এনরোলমেন্টটি সফলভাবে নিশ্চিত ও সক্রিয় করা হয়েছে!</span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                শিক্ষার্থী কোর্সটিতে পূর্ণ অ্যাক্সেস পেয়েছেন এবং প্রযোজ্য ক্ষেত্রে রেফারেল কমিশন সক্রিয় হয়েছে। পুনরায় কনফার্ম করার প্রয়োজন নেই।
              </p>
            </div>
          )}

          {isRejected && (
            <div className="p-4 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-center space-y-1">
              <div className="flex items-center justify-center gap-2 text-rose-600 dark:text-rose-400 font-bold text-sm">
                <XCircle className="w-5 h-5" />
                <span>এই এনরোলমেন্ট রিকোয়েস্টটি বাতিল করা হয়েছে।</span>
              </div>
              {request.rejectReason && (
                <p className="text-xs text-[var(--text-muted)]">কারণ: {request.rejectReason}</p>
              )}
            </div>
          )}
        </div>
        </div>
      </AnimatedView>

      {/* Reject Confirmation Dialog Modal */}
      {showRejectModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="w-full max-w-sm rounded-3xl glass-panel border border-[var(--border-color)] p-5 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain">
            <h3 className="nx-card-title text-[var(--text-heading)]">রিকোয়েস্ট বাতিল নিশ্চিতকরণ</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              আপনি কি নিশ্চিত যে এই রিকোয়েস্টটি বাতিল করতে চান? বাতিল করলে শিক্ষার্থী কোনো কোর্স অ্যাক্সেস পাবে না এবং কোনো রেফারেল কমিশন তৈরি হবে না।
            </p>
            <input
              type="text"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="বাতিল করার কারণ লিখুন (ঐচ্ছিক)"
              className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
            />
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleReject}
                disabled={isProcessing}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                {isProcessing ? 'বাতিল হচ্ছে...' : 'হ্যাঁ, বাতিল করুন'}
              </button>
              <button
                type="button"
                onClick={() => setShowRejectModal(false)}
                className="flex-1 py-2.5 rounded-xl btn-nexora-secondary text-xs font-semibold cursor-pointer"
              >
                ফিরে যান
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
