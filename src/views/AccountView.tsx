import React, { useState, useEffect, Suspense, lazy, startTransition } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { useApp } from '../context/AppContext';
import { db } from '../lib/firebase';
import { collection, query, where, onSnapshot, doc, updateDoc } from 'firebase/firestore';
import { subscribeReferralSettings, DEFAULT_REFERRAL_SETTINGS } from '../lib/referralService';
import { ReferralSettings } from '../types';
import { getStreakData, saveStreakData } from '../lib/streakService';
import { UserAvatar } from '../components/common/UserAvatar';
import { AnimatedView } from '../components/common/AnimatedView';
import { AppearanceAccentSection } from '../components/profile/AppearanceAccentSection';
import {
  Mail,
  Globe,
  Sun,
  Moon,
  Monitor,
  Bell,
  Info,
  Lock,
  FileText,
  LogOut,
  Send,
  ChevronRight,
  Copy,
  Check,
  Smartphone,
  Laptop,
  Gift,
  Wallet,
  ArrowUpRight,
  ShieldCheck,
  Trash2,
  AlertTriangle,
  AlertCircle,
  ExternalLink,
  X,
  BookOpen,
  UserCog,
  BarChart3,
  User,
} from 'lucide-react';
import { UserSession, MAX_ACTIVE_SESSIONS } from '../lib/sessionService';
import { isSuperAdminProfile } from '../lib/studentIdentity';
import {
  checkNotificationPermission,
  requestNotificationPermission,
  createAndroidNotificationChannels,
  triggerImmediateSystemNotification,
} from '../lib/nativeNotificationService';
import { UpdateTutorialSection } from '../components/update/UpdateTutorialSection';
import { getCachedViewDataSync, setCachedViewData, scheduleIdleTask } from '../lib/appViewCache';

const loadPerformanceView = () =>
  import('./PerformanceView').then((m) => ({ default: m.PerformanceView }));
const PerformanceView = lazy(loadPerformanceView);

export const AccountView: React.FC = () => {
  const { language, setLanguage, t } = useLanguage();
  const { themeMode, setThemeMode, resolvedTheme } = useTheme();
  const {
    currentUser,
    logoutUser,
    navigateTo,
    showToast,
    activeSessions,
    currentSessionId,
    revokeSession,
    accountSubTab,
    setAccountSubTab,
  } = useApp();

  const isSuperAdmin = isSuperAdminProfile(currentUser);

  const [copiedAccount, setCopiedAccount] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [streakNotifEnabled, setStreakNotifEnabled] = useState(true);
  const [streakTime, setStreakTime] = useState('19:00');
  const [osPermissionGranted, setOsPermissionGranted] = useState<boolean>(true);
  const [showPermissionGuide, setShowPermissionGuide] = useState<boolean>(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [sessionToRemove, setSessionToRemove] = useState<UserSession | null>(null);
  const [isRevoking, setIsRevoking] = useState(false);
  const accountStudentUid = currentUser?.uid || currentUser?.id || '';
  const [hasVisitedPerformance, setHasVisitedPerformance] = useState<boolean>(
    () => accountSubTab === 'performance'
  );
  const [walletBalance, setWalletBalance] = useState<number>(() =>
    accountStudentUid ? getCachedViewDataSync<number>(`u:${accountStudentUid}:walletBalance`) ?? 0 : 0
  );
  const [referralSettings, setReferralSettings] = useState<ReferralSettings>(DEFAULT_REFERRAL_SETTINGS);
  const [showTutorialModal, setShowTutorialModal] = useState(false);

  useEffect(() => {
    if (accountSubTab === 'performance') {
      setHasVisitedPerformance(true);
    }
  }, [accountSubTab]);

  useEffect(() => {
    const cancel = scheduleIdleTask(() => {
      void loadPerformanceView().catch(() => {});
    }, 1500);
    return cancel;
  }, []);

  useEffect(() => {
    checkNotificationPermission().then((res) => {
      setOsPermissionGranted(res.granted);
    });
    if (currentUser && typeof currentUser.notificationsEnabled === 'boolean') {
      setNotificationsEnabled(currentUser.notificationsEnabled);
    }
  }, [currentUser?.notificationsEnabled]);

  const handleToggleNotifications = async () => {
    const nextVal = !notificationsEnabled;
    if (nextVal) {
      const status = await checkNotificationPermission();
      if (!status.granted) {
        const granted = await requestNotificationPermission();
        if (!granted) {
          setOsPermissionGranted(false);
          setShowPermissionGuide(true);
          showToast(
            language === 'bn'
              ? 'অ্যান্ড্রয়েড নোটিফিকেশন পারমিশন বন্ধ রয়েছে'
              : 'Android notification permission is disabled',
            'warning'
          );
          return;
        }
      }
      setOsPermissionGranted(true);
      await createAndroidNotificationChannels();
    }

    setNotificationsEnabled(nextVal);

    if (currentUser?.uid) {
      const userRef = doc(db, 'users', currentUser.uid);
      void updateDoc(userRef, {
        notificationsEnabled: nextVal,
        updatedAt: new Date().toISOString(),
      }).catch((e) => {
        console.warn('[AccountView] update notificationsEnabled notice:', e);
      });
    }

    showToast(
      nextVal
        ? (language === 'bn' ? 'পুশ নোটিফিকেশন চালু করা হয়েছে' : 'Push notifications enabled')
        : (language === 'bn' ? 'নোটিফিকেশন বন্ধ করা হয়েছে' : 'Notifications disabled'),
      nextVal ? 'success' : 'info'
    );
  };

  const formatLastActive = (isoString?: string): string => {
    if (!isoString) return t('activeNow');
    const diffMs = Date.now() - new Date(isoString).getTime();
    const diffMins = Math.floor(diffMs / (60 * 1000));
    if (diffMins < 2) return t('activeNow');
    if (diffMins < 60) return language === 'bn' ? `${diffMins} মিনিট আগে` : `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return language === 'bn' ? `${diffHours} ঘণ্টা আগে` : `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    return language === 'bn' ? `${diffDays} দিন আগে` : `${diffDays}d ago`;
  };

  const handleConfirmRemoveSession = async () => {
    if (!sessionToRemove) return;
    setIsRevoking(true);
    try {
      await revokeSession(sessionToRemove.id, 'manual_removal');
      showToast(t('sessionRemovedSuccess'), 'success');
      setSessionToRemove(null);
    } catch (e: any) {
      console.warn('[AccountView] Error revoking session:', e);
      showToast(e?.message || 'সেশন বন্ধ করতে সমস্যা হয়েছে', 'error');
    } finally {
      setIsRevoking(false);
    }
  };

  const getPlatformIcon = (platform: string) => {
    switch (platform) {
      case 'windows':
      case 'macos':
      case 'linux':
        return <Laptop className="w-4 h-4 text-[var(--brand-primary)]" />;
      case 'android':
      case 'ios':
        return <Smartphone className="w-4 h-4 text-[var(--brand-primary)]" />;
      case 'web':
      default:
        return <Globe className="w-4 h-4 text-[var(--brand-primary)]" />;
    }
  };

  useEffect(() => {
    if (currentUser?.uid) {
      getStreakData(currentUser.uid).then((data) => {
        setStreakNotifEnabled(data.notificationEnabled);
        setStreakTime(data.reminderTime || '19:00');
      });
    }
  }, [currentUser?.uid]);

  const handleToggleStreakNotif = async () => {
    if (!currentUser?.uid) return;
    const newStatus = !streakNotifEnabled;
    setStreakNotifEnabled(newStatus);
    const data = await getStreakData(currentUser.uid);
    await saveStreakData(currentUser.uid, {
      ...data,
      notificationEnabled: newStatus,
    });
    showToast(
      newStatus
        ? 'ডেইলি স্ট্রিক নোটিফিকেশন চালু করা হয়েছে'
        : 'ডেইলি স্ট্রিক নোটিফিকেশন বন্ধ করা হয়েছে',
      'success'
    );
  };

  const handleStreakTimeChange = async (newVal: string) => {
    if (!currentUser?.uid) return;
    setStreakTime(newVal);
    const data = await getStreakData(currentUser.uid);
    await saveStreakData(currentUser.uid, {
      ...data,
      reminderTime: newVal,
    });
    showToast(
      language === 'bn'
        ? `ডেইলি রিমাইন্ডার সময় পরিবর্তন করা হয়েছে: ${newVal}`
        : `Daily reminder time updated to: ${newVal}`,
      'success'
    );
  };

  useEffect(() => {
    const studentUid = currentUser?.uid || currentUser?.id;
    const unsub = subscribeReferralSettings((s) => setReferralSettings(s), studentUid, currentUser?.email);
    return () => unsub();
  }, [currentUser?.uid, currentUser?.id, currentUser?.email]);

  useEffect(() => {
    const studentUid = currentUser?.uid || currentUser?.id;
    if (!studentUid) {
      setWalletBalance(0);
      return;
    }
    const cacheKey = `u:${studentUid}:walletBalance`;
    const cached = getCachedViewDataSync<number>(cacheKey);
    if (typeof cached === 'number' && Number.isFinite(cached)) {
      setWalletBalance(cached);
    }

    const q = query(
      collection(db, 'walletTransactions'),
      where('userId', '==', studentUid)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        if (snap.empty && snap.metadata.fromCache && typeof getCachedViewDataSync<number>(cacheKey) === 'number') {
          return;
        }
        let balance = 0;
        snap.forEach((d) => {
          const tx = d.data();
          if (tx.status === 'available' || tx.status === 'completed') {
            if (tx.type === 'credit') balance += Number(tx.amount) || 0;
          }
          if (tx.type === 'debit' && tx.status !== 'rejected') {
            balance -= Number(tx.amount) || 0;
          }
        });
        const nextBalance = Math.max(0, balance);
        setWalletBalance(nextBalance);
        setCachedViewData(cacheKey, nextBalance);
      },
      () => {}
    );

    return () => unsub();
  }, [currentUser?.uid, currentUser?.id]);

  const handleCopyAccount = () => {
    if (currentUser?.accountNumber) {
      navigator.clipboard.writeText(currentUser.accountNumber);
      setCopiedAccount(true);
      showToast(`${currentUser.accountNumber} কপি হয়েছে`, 'success');
      setTimeout(() => setCopiedAccount(false), 2000);
    }
  };

  const handleOpenTelegramSupport = () => {
    window.open('https://t.me/RaufurRahim', '_blank', 'noopener,noreferrer');
  };

  return (
    <div id="account-settings-screen" className="space-y-4 max-w-2xl mx-auto pt-3">
      {/* Profile | Performance Segmented Switcher */}
      <div className="px-4">
        <div
          role="tablist"
          aria-label={language === 'bn' ? 'প্রোফাইল ও পারফরম্যান্স' : 'Profile and Performance'}
          className="grid grid-cols-2 p-1 rounded-2xl glass-dock border border-[var(--border-color)]"
        >
          <button
            id="account-subtab-profile"
            type="button"
            role="tab"
            aria-selected={accountSubTab === 'profile'}
            onClick={() => startTransition(() => setAccountSubTab('profile'))}
            className={`min-h-10 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
              accountSubTab === 'profile'
                ? 'btn-nexora-primary shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <User className="w-4 h-4 shrink-0" />
            <span>{t('navAccount')}</span>
          </button>
          <button
            id="account-subtab-performance"
            type="button"
            role="tab"
            aria-selected={accountSubTab === 'performance'}
            onPointerDown={() => {
              void loadPerformanceView().catch(() => {});
            }}
            onClick={() => {
              setHasVisitedPerformance(true);
              startTransition(() => setAccountSubTab('performance'));
            }}
            className={`min-h-10 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
              accountSubTab === 'performance'
                ? 'btn-nexora-primary shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BarChart3 className="w-4 h-4 shrink-0" />
            <span>{t('navPerformance')}</span>
          </button>
        </div>
      </div>

      {(hasVisitedPerformance || accountSubTab === 'performance') && (
        <div
          className={accountSubTab === 'performance' ? 'block' : 'hidden'}
          aria-hidden={accountSubTab !== 'performance' || undefined}
        >
          <Suspense fallback={null}>
            <PerformanceView />
          </Suspense>
        </div>
      )}

      <div
        className={accountSubTab === 'profile' ? 'space-y-5 pb-28 px-4' : 'hidden'}
        aria-hidden={accountSubTab !== 'profile' || undefined}
      >
      {/* Student Profile Card (Uneditable NX-000001) */}
      <AnimatedView glow="brand" glowSecondary="brand" glowIntensity="subtle">
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4">
        <div className="flex items-center gap-4">
          <UserAvatar
            src={currentUser?.avatarUrl || currentUser?.photoURL}
            name={currentUser?.name}
            size="xl"
            className="ring-2 ring-[var(--brand-primary)]/30 rounded-2xl"
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="nx-h2 truncate app-heading">
                {currentUser?.name || 'শিক্ষার্থী'}
              </h2>
              {currentUser?.role === 'admin' ? (
                <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 uppercase tracking-wider font-inter">
                  Admin
                </span>
              ) : (
                <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/30 uppercase tracking-wider font-inter">
                  Student
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-secondary)] truncate flex items-center gap-1.5 mt-0.5 font-normal">
              <Mail className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span className="font-inter">{currentUser?.email}</span>
            </p>
          </div>
        </div>

        {/* Permanent Student Account Number Display */}
        <div className="p-3.5 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20 flex items-center justify-between">
          <div>
            <span className="text-[10px] font-semibold text-[var(--brand-primary)] uppercase tracking-normal block">
              {t('accountNumberLabel')}
            </span>
            <span className="text-sm font-inter font-bold text-[var(--brand-primary)] tracking-tight">
              {currentUser?.accountNumber || 'NX-000001'}
            </span>
          </div>

          <button
            onClick={handleCopyAccount}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold glass-pill text-[var(--brand-primary)] flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer shadow-2xs button-text"
          >
            {copiedAccount ? (
              <>
                <Check className="w-3.5 h-3.5 text-[var(--success-base)]" />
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

        {/* Auto-assigned OMR Roll (6 digits) & Registration (10 digits) */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="px-3.5 py-2.5 rounded-2xl bg-[var(--surface-secondary)]/70 border border-[var(--border-color)]">
            <span className="text-[10px] font-semibold text-[var(--text-muted)] block">
              {language === 'bn' ? 'OMR রোল (৬ ঘর)' : 'OMR Roll (6 digits)'}
            </span>
            <span className="text-xs sm:text-sm font-mono font-bold text-[var(--text-heading)] tracking-wide">
              {currentUser?.rollNumber || '—'}
            </span>
          </div>
          <div className="px-3.5 py-2.5 rounded-2xl bg-[var(--surface-secondary)]/70 border border-[var(--border-color)]">
            <span className="text-[10px] font-semibold text-[var(--text-muted)] block">
              {language === 'bn' ? 'OMR রেজি. (১০ ঘর)' : 'OMR Reg. (10 digits)'}
            </span>
            <span className="text-xs sm:text-sm font-mono font-bold text-[var(--text-heading)] tracking-wide">
              {currentUser?.registrationNumber || '—'}
            </span>
          </div>
        </div>

        {/* My Profile & Account Settings Entry Button */}
        <button
          id="account-my-profile-btn"
          type="button"
          onClick={() => navigateTo('profile')}
          className="w-full min-h-11 px-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)]/70 dark:bg-white/[0.04] hover:bg-[var(--brand-soft)] border border-[var(--border-color)] hover:border-[var(--brand-primary)]/40 text-[var(--text-heading)] hover:text-[var(--brand-primary)] flex items-center justify-between gap-3 transition-[border-color,background-color,color,transform] active:scale-[0.99] cursor-pointer shadow-2xs"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <UserCog className="w-4 h-4" />
            </div>
            <div className="text-left min-w-0">
              <span className="block text-xs sm:text-sm font-bold leading-tight truncate">
                {t('accountSettingsOption')}
              </span>
              <span className="block text-[11px] text-[var(--text-muted)] truncate font-normal">
                {language === 'bn'
                  ? 'ছবি, নাম, প্রতিষ্ঠান, ফোন ও নিরাপত্তা তথ্য পরিবর্তন করুন'
                  : 'Edit photo, name, institution, phone & security'}
              </span>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </button>

        {/* Performance Analytics Quick Entry Button */}
        <button
          id="account-performance-btn"
          type="button"
          onClick={() => setAccountSubTab('performance')}
          className="w-full min-h-11 px-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)]/70 dark:bg-white/[0.04] hover:bg-sky-500/10 border border-[var(--border-color)] hover:border-sky-500/40 text-[var(--text-heading)] hover:text-sky-600 dark:hover:text-sky-400 flex items-center justify-between gap-3 transition-[border-color,background-color,color,transform] active:scale-[0.99] cursor-pointer shadow-2xs"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" />
            </div>
            <div className="text-left min-w-0">
              <span className="block text-xs sm:text-sm font-bold leading-tight truncate">
                {t('navPerformance')}
              </span>
              <span className="block text-[11px] text-[var(--text-muted)] truncate font-normal">
                {language === 'bn'
                  ? 'স্টাডি টাইম, স্ট্রিক, কুইজ পরিসংখ্যান ও লিডারবোর্ড দেখুন'
                  : 'View study time, streaks, quiz stats & leaderboard'}
              </span>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        </button>
      </div>
      </AnimatedView>

      {/* Admin Panel / Uploader Dashboard Quick Access Banner */}
      {(currentUser?.role === 'admin' || currentUser?.uploaderRecord?.active || (currentUser?.email && (
        currentUser.email.toLowerCase().trim() === 'raufurrahimssc2027@gmail.com' ||
        currentUser.email.toLowerCase().trim() === 'eduvexeducation01@gmail.com'
      ))) && (
        <AnimatedView
          delay={40}
          glow={currentUser?.uploaderRecord?.active ? 'violet' : 'amber'}
          glowSecondary={currentUser?.uploaderRecord?.active ? 'pink' : 'orange'}
          glowIntensity="soft"
        >
          <div
            onClick={() => navigateTo('admin_panel')}
            className={`p-5 rounded-3xl glass-panel nexora-soft-card nexora-soft-sheen ${
              currentUser?.uploaderRecord?.active ? 'glass-tint-violet' : 'glass-tint-amber'
            } shadow-sm cursor-pointer transition-[border-color,transform] active:scale-[0.99] flex items-center justify-between gap-4 relative overflow-hidden`}
          >
          <div className="flex items-center gap-3.5">
            <div className={`w-11 h-11 rounded-2xl border flex items-center justify-center flex-shrink-0 ${
              currentUser?.uploaderRecord?.active
                ? 'bg-violet-500/15 text-violet-600 dark:text-violet-400 border-violet-500/25'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/25'
            }`}>
              {currentUser?.uploaderRecord?.active ? <BookOpen className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="nx-h3 leading-tight">
                  {currentUser?.uploaderRecord?.active ? 'আপলোডার ও কোর্স ম্যানেজমেন্ট ড্যাশবোর্ড' : 'অ্যাডমিন ড্যাশবোর্ড ও অ্যাক্সেস কন্ট্রোল'}
                </h3>
                <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wide uppercase border ${
                  currentUser?.uploaderRecord?.active
                    ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                }`}>
                  {currentUser?.uploaderRecord?.active ? 'Uploader Workspace' : 'PIN Locked'}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {currentUser?.uploaderRecord?.active ? 'কোর্স, লেকচার, পিডিএফ, স্লাইড এবং রুটিন পরিচালনা করুন' : 'কোর্স অ্যাক্সেস ম্যানেজমেন্ট, সেলস অ্যানালিটিক্স ও লাইভ ক্লাস পরিচালনা'}
              </p>
            </div>
          </div>

          <ChevronRight className="w-5 h-5 text-[var(--text-muted)] flex-shrink-0" />
          </div>
        </AnimatedView>
      )}

      {/* Student Referral & Wallet Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* My Wallet Card */}
        <AnimatedView className="h-full" staggerIndex={0} glow="emerald" glowIntensity="soft" glowSize="sm">
          <div
            id="account-wallet-card"
            onClick={() => navigateTo('wallet')}
            className="h-full p-4 rounded-3xl glass-panel hover:border-emerald-500/40 nexora-soft-card nexora-soft-sheen transition-[border-color,transform] cursor-pointer shadow-sm active:scale-[0.99] flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
                <Wallet className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)] leading-tight">
                  {t('myWalletTitle')}
                </h4>
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 font-inter">
                  ৳{walletBalance.toLocaleString('en-US')}
                </span>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
          </div>
        </AnimatedView>

        {/* Refer & Earn Card */}
        <AnimatedView className="h-full" staggerIndex={1} glow="purple" glowIntensity="soft" glowSize="sm">
          <div
            id="account-refer-card"
            onClick={() => navigateTo('refer_earn')}
            className="h-full p-4 rounded-3xl glass-panel hover:border-purple-500/40 nexora-soft-card nexora-soft-sheen transition-[border-color,transform] cursor-pointer shadow-sm active:scale-[0.99] flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center flex-shrink-0">
                <Gift className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-xs sm:text-sm font-bold text-[var(--text-primary)] leading-tight">
                  {t('referralTitle')}
                </h4>
                <span className="text-[11px] text-[var(--text-muted)] font-mono font-bold">
                  কোড: {currentUser?.referralCode || 'NX1001'} • {referralSettings.commissionType === 'fixed' ? `৳${referralSettings.fixedCommissionAmount ?? referralSettings.commissionValue ?? referralSettings.commissionRate ?? 0}` : `${referralSettings.commissionRate ?? referralSettings.commissionValue ?? 0}%`} কমিশন
                </span>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
          </div>
        </AnimatedView>
      </div>

      {/* App Settings Group */}
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel shadow-md space-y-4">
        <h3 className="nx-overline">
          {t('settingsHeader')}
        </h3>

        {/* Language Selector */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center">
              <Globe className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] leading-snug">
                {t('languageSetting')}
              </h4>
            </div>
          </div>

          <div className="flex p-1 rounded-xl glass-dock">
            <button
              onClick={() => setLanguage('bn')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer button-text ${
                language === 'bn'
                  ? 'btn-nexora-primary shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              বাংলা
            </button>
            <button
              onClick={() => setLanguage('en')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold font-inter transition-all cursor-pointer button-text ${
                language === 'en'
                  ? 'btn-nexora-primary shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              English
            </button>
          </div>
        </div>

        {/* Theme Selector (Light / Dark / System) */}
        <div className="flex items-center justify-between pt-3 border-t border-[var(--border-color)]">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Sun className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] leading-snug">
                {t('themeSetting')}
              </h4>
            </div>
          </div>

          <div className="flex p-1 rounded-xl glass-dock">
            <button
              onClick={() => setThemeMode('light')}
              className={`p-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                themeMode === 'light'
                  ? 'btn-nexora-primary shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
              title={t('themeLight')}
            >
              <Sun className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setThemeMode('dark')}
              className={`p-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                themeMode === 'dark'
                  ? 'btn-nexora-primary shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
              title={t('themeDark')}
            >
              <Moon className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setThemeMode('system')}
              className={`p-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                themeMode === 'system'
                  ? 'btn-nexora-primary shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
              title={t('themeSystem')}
            >
              <Monitor className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Notifications Toggle */}
        <div className="flex items-center justify-between pt-3 border-t border-[var(--border-color)]">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] leading-snug">
                {t('notificationSettings')}
              </h4>
              <p className="nx-caption font-normal">{t('notificationSettingsDesc')}</p>
            </div>
          </div>

          <button
            onClick={handleToggleNotifications}
            className={`w-10 h-6 rounded-full transition-colors relative flex items-center px-0.5 cursor-pointer ${
              notificationsEnabled ? 'bg-[var(--brand-primary)]' : 'bg-[var(--surface-secondary)] border border-[var(--border-color)]'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-full bg-white transition-transform ${
                notificationsEnabled ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* OS Permission Warning Banner if blocked in Android Settings */}
        {!osPermissionGranted && (
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-start justify-between gap-3 text-xs text-amber-700 dark:text-amber-300">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-bold text-[11px]">
                  {language === 'bn' ? 'অ্যান্ড্রয়েড নোটিফিকেশন বন্ধ আছে' : 'Android Notifications Blocked'}
                </p>
                <p className="text-[10px] opacity-90 leading-tight">
                  {language === 'bn'
                    ? 'স্ট্যাটাস বারে নোটিফিকেশন পেতে অ্যান্ড্রয়েড সেটিংস থেকে পারমিশন চালু করুন।'
                    : 'Enable notification permission in phone settings to receive alerts.'}
                </p>
              </div>
            </div>
            <button
              onClick={() => setShowPermissionGuide(true)}
              className="px-2.5 py-1 rounded-xl bg-amber-500 text-white text-[10px] font-bold shrink-0 hover:opacity-90 cursor-pointer"
            >
              {language === 'bn' ? 'চালু করুন' : 'Enable'}
            </button>
          </div>
        )}

        {/* Daily Streak Notifications settings toggle */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-[var(--border-color)]">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] flex items-center justify-center">
              <span className="text-base">🔥</span>
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] leading-snug">
                {language === 'bn' ? 'ডেইলি স্ট্রিক নোটিফিকেশন' : 'Daily Streak Notifications'}
              </h4>
              <p className="text-[10px] text-[var(--text-muted)] font-normal">
                {language === 'bn' 
                  ? 'আপনার স্ট্রিক ধরে রাখার রিমাইন্ডার এবং রিস্ক অ্যালার্ট' 
                  : 'Get reminders to complete your activity and protect your streak'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 self-end sm:self-center">
            {/* Confgurable Reminder Time */}
            {streakNotifEnabled && (
              <div className="flex items-center gap-1.5 bg-[var(--brand-soft)] border border-[var(--brand-primary)]/15 px-2.5 py-1 rounded-xl">
                <span className="text-[10px] font-semibold text-[var(--brand-primary)] font-inter">Time:</span>
                <input
                  type="time"
                  value={streakTime}
                  onChange={(e) => handleStreakTimeChange(e.target.value)}
                  className="bg-transparent text-xs font-bold text-[var(--brand-primary)] outline-none cursor-pointer font-inter"
                />
              </div>
            )}

            <button
              onClick={handleToggleStreakNotif}
              className={`w-10 h-6 rounded-full transition-colors relative flex items-center px-0.5 cursor-pointer ${
                streakNotifEnabled ? 'bg-[var(--brand-primary)]' : 'bg-[var(--surface-secondary)] border border-[var(--border-color)]'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full bg-white transition-transform ${
                  streakNotifEnabled ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>
      </AnimatedView>

      {/* Appearance & Dynamic Accent Color Section */}
      <AnimatedView>
        <AppearanceAccentSection />
      </AnimatedView>

      {/* Login Sessions & Device Management Section */}
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel shadow-md space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] leading-snug truncate">
                {t('loginSessionsTitle')}
              </h3>
              <p className="text-[10px] sm:text-[11px] text-[var(--text-muted)] font-normal line-clamp-1">
                {t('loginSessionsSubtitle')}
              </p>
            </div>
          </div>

          {/* Active Sessions Ratio Badge */}
          <div className={`px-2.5 py-1 rounded-full text-[11px] font-bold font-inter shrink-0 border flex items-center gap-1 ${
            !isSuperAdmin && activeSessions.length >= MAX_ACTIVE_SESSIONS
              ? 'bg-amber-500/15 border-amber-500/30 text-amber-600 dark:text-amber-400'
              : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
          }`}>
            <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
            <span>
              {isSuperAdmin
                ? language === 'bn'
                  ? `${activeSessions.length || 1}টি সক্রিয় • আনলিমিটেড`
                  : `${activeSessions.length || 1} active • Unlimited`
                : language === 'bn'
                ? `২টির মধ্যে ${activeSessions.length || 1}টি সক্রিয়`
                : `${activeSessions.length || 1} of ${MAX_ACTIVE_SESSIONS} active`}
            </span>
          </div>
        </div>

        {/* Sessions List */}
        <div className="space-y-2.5 pt-1">
          {activeSessions.length === 0 ? (
            // Fallback for current session when initializing
            <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                  <Smartphone className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-[var(--text-heading)] font-inter">
                      {t('thisDevice')}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] text-[10px] font-semibold">
                      {t('currentSession')}
                    </span>
                  </div>
                  <p className="text-[10px] text-emerald-500 font-medium">
                    {t('activeNow')}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            activeSessions.map((session) => {
              const isCurrent = session.isCurrent || session.id === currentSessionId;
              return (
                <div
                  key={session.id}
                  className={`p-3.5 rounded-2xl border transition-colors flex items-center justify-between gap-3 ${
                    isCurrent
                      ? 'bg-[var(--brand-soft)]/60 border-[var(--brand-primary)]/30 shadow-2xs'
                      : 'bg-[var(--surface-secondary)]/40 border-[var(--border-color)] hover:border-[var(--brand-primary)]/20'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[var(--surface-main)] text-[var(--brand-primary)] flex items-center justify-center shrink-0 shadow-2xs border border-[var(--border-color)]">
                      {getPlatformIcon(session.platform)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-[var(--text-heading)] font-inter truncate">
                          {session.deviceInfo || 'Unknown Device'}
                        </span>
                        {isCurrent && (
                          <span className="px-2 py-0.5 rounded-full bg-[var(--brand-soft)] border border-[var(--brand-primary)]/25 text-[var(--brand-text-emphasis)] text-[9px] font-bold">
                            {t('thisDevice')}
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-[var(--text-muted)] font-normal flex items-center gap-1.5 pt-0.5">
                        <span className={`w-1.5 h-1.5 rounded-full ${isCurrent ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                        <span>{isCurrent ? t('activeNow') : formatLastActive(session.lastActiveAt || session.createdAt)}</span>
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={() => setSessionToRemove(session)}
                    className={`px-3 py-1.5 rounded-xl font-semibold text-[11px] transition-[color,background-color,border-color,transform] flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95 ${
                      isCurrent
                        ? 'text-[var(--text-muted)] hover:text-[var(--error-text)] hover:bg-[var(--error-soft)] border border-transparent hover:border-[var(--error-border)]'
                        : 'text-[var(--error-text)] bg-[var(--error-soft)] border border-[var(--error-border)] hover:bg-[var(--error-base)] hover:text-white'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t('removeSession')}</span>
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
      </AnimatedView>

      {/* Remove Session Confirmation Dialog */}
      {sessionToRemove && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <div data-glow="red" data-glow-level={2} className="max-w-sm w-full p-5 sm:p-6 rounded-3xl glass-modal space-y-4 text-center max-h-[90dvh] overflow-y-auto overscroll-contain glow-modal">
            <div className="w-12 h-12 rounded-2xl bg-[var(--error-soft)] text-[var(--error-text)] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="space-y-1.5">
              <h4 className="text-sm sm:text-base font-bold text-[var(--text-heading)]">
                {sessionToRemove.id === currentSessionId
                  ? t('removeCurrentSessionConfirmTitle')
                  : t('removeSessionConfirmTitle')}
              </h4>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed bengali-desc">
                {sessionToRemove.id === currentSessionId
                  ? t('removeCurrentSessionConfirmDesc')
                  : t('removeSessionConfirmDesc')}
              </p>
              <div className="pt-2">
                <span className="inline-block px-3 py-1 rounded-xl bg-[var(--surface-secondary)] text-[11px] font-bold text-[var(--text-primary)] font-inter">
                  {sessionToRemove.deviceInfo}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                onClick={handleConfirmRemoveSession}
                disabled={isRevoking}
                className="flex-1 py-2.5 rounded-2xl bg-[var(--error-base)] hover:opacity-90 text-white font-bold text-xs shadow-md cursor-pointer disabled:opacity-60 button-text"
              >
                {isRevoking ? 'অপেক্ষা করুন...' : (language === 'bn' ? 'হ্যাঁ, বন্ধ করুন' : 'Yes, Remove')}
              </button>
              <button
                onClick={() => setSessionToRemove(null)}
                disabled={isRevoking}
                className="flex-1 py-2.5 rounded-2xl glass-pill text-[var(--text-secondary)] font-bold text-xs cursor-pointer button-text"
              >
                {t('cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Support & Information Links */}
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel shadow-md space-y-1 divide-y divide-[var(--border-color)]">
        <h3 className="nx-overline pb-2">
          {t('supportAndInfo')}
        </h3>

        {/* Telegram Direct Support */}
        <button
          onClick={handleOpenTelegramSupport}
          className="w-full py-3 flex items-center justify-between text-left hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <Send className="w-4 h-4 text-[var(--brand-primary)]" />
            <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
              {t('contactSupport')}
            </span>
          </div>
          <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
        </button>

        {/* About Nexora */}
        <button
          onClick={() => navigateTo('about')}
          className="w-full py-3 flex items-center justify-between text-left hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <Info className="w-4 h-4 text-[var(--text-muted)]" />
            <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
              {t('aboutNexora')}
            </span>
          </div>
          <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
        </button>

        {/* Privacy Policy */}
        <button
          onClick={() => navigateTo('privacy')}
          className="w-full py-3 flex items-center justify-between text-left hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <Lock className="w-4 h-4 text-[var(--text-muted)]" />
            <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
              {t('privacyPolicyTitle')}
            </span>
          </div>
          <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
        </button>

        {/* Terms & Conditions */}
        <button
          onClick={() => navigateTo('terms')}
          className="w-full py-3 flex items-center justify-between text-left hover:text-[var(--brand-primary)] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <FileText className="w-4 h-4 text-[var(--text-muted)]" />
            <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
              {t('termsConditionsTitle')}
            </span>
          </div>
          <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
        </button>

        {/* App Installation & Tutorial Guide Button */}
        <button
          onClick={() => setShowTutorialModal(true)}
          className="w-full py-3 flex items-center justify-between text-left hover:text-[var(--brand-primary)] transition-colors cursor-pointer pt-3 border-t border-[var(--border-color)]"
        >
          <div className="flex items-center gap-3">
            <Smartphone className="w-4 h-4 text-[var(--brand-text-emphasis)]" />
            <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
              অ্যাপ ইনস্টল ও টিউটোরিয়াল নির্দেশিকা
            </span>
          </div>
          <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
        </button>

        {/* App Version Info */}
        <div className="pt-3 flex items-center justify-between text-xs text-[var(--text-secondary)] border-t border-[var(--border-color)]">
          <span className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-[var(--text-muted)]" />
            <span>{t('appVersion')}</span>
          </span>
          <span className="font-inter text-[11px] font-semibold">{t('appVersionVal')}</span>
        </div>
      </div>
      </AnimatedView>

      {/* App Installation Tutorial Modal */}
      {showTutorialModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <div data-glow="brand" data-glow-level={2} className="max-w-md w-full p-5 sm:p-6 rounded-3xl glass-modal space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain glow-modal">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--text-heading)]">
                Nexora Installation & Tutorial
              </h3>
              <button
                onClick={() => setShowTutorialModal(false)}
                className="p-2 rounded-xl hover:bg-slate-500/10 text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <UpdateTutorialSection isDark={resolvedTheme === 'dark'} />
            <div className="pt-2">
              <button
                onClick={() => setShowTutorialModal(false)}
                className="w-full py-2.5 rounded-2xl btn-nexora-primary font-bold text-xs cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Android Notification Permission Guide Modal */}
      {showPermissionGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <div data-glow="amber" data-glow-level={2} className="max-w-sm w-full p-5 sm:p-6 rounded-3xl glass-modal space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain glow-modal">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center mx-auto">
              <Bell className="w-6 h-6 animate-bounce" />
            </div>

            <div className="space-y-2 text-center">
              <h4 className="text-sm sm:text-base font-bold text-[var(--text-heading)]">
                {language === 'bn' ? 'অ্যান্ড্রয়েড নোটিফিকেশন চালু করুন' : 'Enable Android Notifications'}
              </h4>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed bengali-desc">
                {language === 'bn'
                  ? 'লাইভ ক্লাস, নতুন লেকচার ও ডেইলি স্ট্রিক রিমাইন্ডারের নোটিফিকেশন সরাসরি ফোনের স্ট্যাটাস বারে পেতে নিচের ধাপগুলো অনুসরণ করুন:'
                  : 'To receive instant alerts for live classes, new lectures, and daily streak reminders in your phone status bar, follow these steps:'}
              </p>
            </div>

            {/* Step-by-Step Instructions */}
            <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)]/70 border border-[var(--border-color)] space-y-2.5 text-left text-xs">
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">1</span>
                <span className="text-[var(--text-primary)]">
                  {language === 'bn' ? 'ফোনের' : 'Open phone'} <strong>Settings</strong> {language === 'bn' ? 'ওপেন করুন' : ''}
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">2</span>
                <span className="text-[var(--text-primary)]">
                  <strong>Apps</strong> → <strong>Nexora</strong> {language === 'bn' ? 'সিলেক্ট করুন' : ''}
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">3</span>
                <span className="text-[var(--text-primary)]">
                  <strong>Notifications</strong> {language === 'bn' ? 'অপশনে যান' : 'tab'}
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <span className="w-5 h-5 rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5">4</span>
                <span className="text-[var(--text-primary)]">
                  <strong>Allow notifications</strong> {language === 'bn' ? 'অন করুন' : 'toggle ON'}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-center gap-3 pt-1">
              <button
                onClick={async () => {
                  const res = await requestNotificationPermission();
                  if (res) {
                    setOsPermissionGranted(true);
                    setNotificationsEnabled(true);
                    setShowPermissionGuide(false);
                    showToast(
                      language === 'bn' ? 'নোটিফিকেশন সফলভাবে চালু হয়েছে!' : 'Notifications successfully enabled!',
                      'success'
                    );
                    triggerImmediateSystemNotification({
                      title: 'Nexora Notifications Enabled',
                      body: language === 'bn' ? 'নেক্সোরা নোটিফিকেশন সফলভাবে সক্রিয় হয়েছে।' : 'You will now receive all course updates in your status bar.',
                    });
                  } else {
                    showToast(
                      language === 'bn' ? 'দয়া করে সেটিংস থেকে Allow করুন' : 'Please allow from device settings',
                      'warning'
                    );
                  }
                }}
                className="flex-1 py-2.5 rounded-2xl btn-nexora-primary font-bold text-xs shadow-md cursor-pointer button-text"
              >
                {language === 'bn' ? 'পুনরায় চেষ্টা করুন' : 'Check & Allow'}
              </button>
              <button
                onClick={() => setShowPermissionGuide(false)}
                className="flex-1 py-2.5 rounded-2xl glass-pill text-[var(--text-secondary)] font-bold text-xs cursor-pointer button-text"
              >
                {t('cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Logout Action */}
      <AnimatedView glow="red" glowIntensity={showLogoutConfirm ? 'soft' : 'subtle'} glowSize="sm">
        <div className="p-1">
          {showLogoutConfirm ? (
            <div className="p-5 rounded-3xl bg-[var(--error-soft)] border border-[var(--error-border)] text-center space-y-3 glass-panel">
              <p className="text-xs sm:text-sm font-bold text-[var(--error-text)]">
                {t('logoutConfirm')}
              </p>
              <div className="flex items-center justify-center gap-3">
                <button
                  onClick={() => {
                    setShowLogoutConfirm(false);
                    logoutUser();
                  }}
                  className="px-5 py-2.5 rounded-2xl bg-[var(--error-base)] hover:opacity-90 text-white font-bold text-xs shadow-md cursor-pointer button-text"
                >
                  {t('logout')}
                </button>
                <button
                  onClick={() => setShowLogoutConfirm(false)}
                  className="px-5 py-2.5 rounded-2xl glass-pill text-[var(--text-secondary)] font-bold text-xs cursor-pointer button-text"
                >
                  {t('cancel')}
                </button>
              </div>
            </div>
          ) : (
            <button
              id="logout-trigger-btn"
              onClick={() => setShowLogoutConfirm(true)}
              className="w-full py-3.5 rounded-3xl glass-panel text-[var(--error-text)] hover:bg-[var(--error-soft)] active:scale-[0.98] transition-all font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-2xs cursor-pointer border-[var(--error-border)] button-text"
            >
              <LogOut className="w-4 h-4" />
              <span>{t('logout')}</span>
            </button>
          )}
        </div>
      </AnimatedView>

      <div className="text-center pt-2">
        <p className="text-[11px] text-[var(--text-muted)] font-medium">
          {t('copyright')}
        </p>
      </div>
      </div>
    </div>
  );
};
