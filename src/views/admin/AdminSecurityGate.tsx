import React, { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { useApp } from '../../context/AppContext';
import { auth, db } from '../../lib/firebase';
import { clearAdminPanelUnlockToken } from '../../lib/adminPanelPasswordApi';
import { getCachedViewDataSync, hasCachedViewDataSync, setCachedViewData } from '../../lib/appViewCache';
import { AdminDashboardView } from './AdminDashboardView';
import { UploaderDashboardView } from '../uploader/UploaderDashboardView';
import { AnimatedView } from '../../components/common/AnimatedView';
import { ShieldAlert, ArrowLeft, MailCheck, RefreshCw } from 'lucide-react';

const LEGACY_PIN_SESSION_KEYS = ['nexora_admin_unlocked_token'];
const LEGACY_PIN_LOCAL_KEYS = ['nexora_admin_failed_attempts', 'nexora_admin_lockout_until'];

export const AdminSecurityGate: React.FC = () => {
  const { currentUser, goBack } = useApp();
  const [fbUser, setFbUser] = useState(auth.currentUser);
  const [isRefreshingVerification, setIsRefreshingVerification] = useState<boolean>(false);

  const activeUid = fbUser?.uid || currentUser?.uid || '';
  const uploaderCacheKey = activeUid ? `u:${activeUid}:isUploader` : '';
  const userEmail = (currentUser?.email || fbUser?.email || '').toLowerCase().trim();
  const isBootstrappedAdmin =
    (userEmail === 'raufurrahimssc2027@gmail.com' ||
      userEmail === 'eduvexeducation01@gmail.com') &&
    Boolean(fbUser);
  const roleStr = String(currentUser?.role || '').toLowerCase();
  const adminRoleStr = String((currentUser as any)?.adminRole || '').toLowerCase();
  const isGoogleAuth = Boolean(fbUser?.providerData?.some((p) => p.providerId === 'google.com'));
  const isEmailVerified = Boolean(fbUser?.emailVerified || isGoogleAuth);

  const isUserAdmin =
    Boolean(fbUser) &&
    (roleStr === 'admin' ||
      roleStr === 'super_admin' ||
      adminRoleStr === 'admin' ||
      adminRoleStr === 'super_admin' ||
      isBootstrappedAdmin);

  const [isUploader, setIsUploader] = useState<boolean>(
    () =>
      Boolean(currentUser?.uploaderRecord?.active) ||
      Boolean(uploaderCacheKey && getCachedViewDataSync<boolean>(uploaderCacheKey))
  );
  const [checkingUploader, setCheckingUploader] = useState<boolean>(
    () =>
      Boolean(
        activeUid &&
          !isUserAdmin &&
          currentUser?.uploaderRecord === undefined &&
          !(uploaderCacheKey && hasCachedViewDataSync(uploaderCacheKey))
      )
  );

  // Clean up any legacy admin panel lock storage entries safely
  useEffect(() => {
    clearAdminPanelUnlockToken();
    try {
      LEGACY_PIN_SESSION_KEYS.forEach((key) => sessionStorage.removeItem(key));
      LEGACY_PIN_LOCAL_KEYS.forEach((key) => localStorage.removeItem(key));
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setFbUser(nextUser);
    });
    return () => unsubscribe();
  }, []);

  // Verify uploader status in /uploaders/{uid} (silently in background for verified admins & cached users)
  useEffect(() => {
    const uid = fbUser?.uid || currentUser?.uid;
    if (!uid) {
      setIsUploader(false);
      setCheckingUploader(false);
      return;
    }

    const cacheKey = `u:${uid}:isUploader`;
    if (hasCachedViewDataSync(cacheKey)) {
      setIsUploader(Boolean(getCachedViewDataSync<boolean>(cacheKey)));
      setCheckingUploader(false);
    }

    let cancelled = false;
    const checkUploaderStatus = async () => {
      try {
        const uploaderRef = doc(db, 'uploaders', uid);
        const snap = await getDoc(uploaderRef);
        const active = snap.exists() && snap.data()?.active === true;
        if (!cancelled) {
          setIsUploader(active);
          setCachedViewData(cacheKey, active);
        }
      } catch (err) {
        console.error('[AdminSecurityGate] Error verifying uploader status:', err);
        if (!cancelled && !hasCachedViewDataSync(cacheKey)) {
          setIsUploader(Boolean(currentUser?.uploaderRecord?.active));
        }
      } finally {
        if (!cancelled) {
          setCheckingUploader(false);
        }
      }
    };

    void checkUploaderStatus();
    return () => {
      cancelled = true;
    };
  }, [fbUser?.uid, currentUser?.uid]);

  // If active uploader, render Uploader Dashboard directly
  if (isUploader) {
    return <UploaderDashboardView />;
  }

  // Only show a brief check for uncached, non-admin accounts (verified admins enter immediately)
  if (checkingUploader && !isUserAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-indigo-600 border-t-transparent animate-spin" />
      </div>
    );
  }

  const handleRefreshVerification = async () => {
    if (!auth.currentUser || isRefreshingVerification) return;
    setIsRefreshingVerification(true);
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      setFbUser(auth.currentUser);
    } finally {
      setIsRefreshingVerification(false);
    }
  };

  if (!isUserAdmin) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <AnimatedView className="w-full max-w-md" glow="rose" glowLevel={2}>
          <div className="p-8 rounded-3xl glass-panel border border-[var(--border-color)] w-full space-y-5 shadow-2xl">
            <div className="w-16 h-16 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto border border-rose-500/20 shadow-inner">
              <ShieldAlert className="w-9 h-9 stroke-[2.2px]" />
            </div>
            <div className="space-y-1.5">
              <h2 className="nx-h2 text-[var(--text-heading)]">অননুমোদিত প্রবেশাধিকার</h2>
              <p className="text-xs text-rose-500 font-semibold uppercase tracking-wider">
                Access Forbidden (HTTP 403)
              </p>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed bg-[var(--surface-secondary)] p-3.5 rounded-2xl border border-[var(--border-color)]">
              এই পৃষ্ঠাটি শুধুমাত্র প্ল্যাটফর্মের নির্ধারিত ও ভেরিফাইড অ্যাডমিনিস্ট্রেটরদের জন্য সংরক্ষিত। সাধারণ শিক্ষার্থী অ্যাকাউন্ট থেকে এখানে প্রবেশের অনুমতি নেই।
            </p>
            <button
              onClick={goBack}
              className="w-full py-3 rounded-2xl btn-nexora-primary text-xs font-bold flex items-center justify-center gap-2 cursor-pointer shadow-md active:scale-95 transition-all"
            >
              <ArrowLeft className="w-4 h-4" />
              ফিরে যান (Return to App)
            </button>
          </div>
        </AnimatedView>
      </div>
    );
  }

  if (!isEmailVerified) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <AnimatedView className="w-full max-w-md" glow="amber" glowLevel={2}>
          <div className="p-8 rounded-3xl glass-panel border border-[var(--border-color)] w-full space-y-5 shadow-2xl">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center mx-auto border border-amber-500/20 shadow-inner">
              <MailCheck className="w-9 h-9 stroke-[2.2px]" />
            </div>
            <div className="space-y-1.5">
              <h2 className="nx-h2 text-[var(--text-heading)]">ইমেইল ভেরিফিকেশন আবশ্যক</h2>
              <p className="text-xs text-amber-600 dark:text-amber-400 font-semibold uppercase tracking-wider">
                Email Verification Required (permission-denied)
              </p>
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed bg-[var(--surface-secondary)] p-3.5 rounded-2xl border border-[var(--border-color)]">
              Firebase-এ কোর্স, বিষয়, অধ্যায় বা লেকচার সংরক্ষণের জন্য আপনার অ্যাডমিন অ্যাকাউন্টটির ইমেইল ভেরিফাইড হওয়া প্রয়োজন। আপনার ইনবক্স থেকে ভেরিফিকেশন লিংক নিশ্চিত করুন অথবা Google অ্যাকাউন্ট দিয়ে সাইন ইন করুন।
            </p>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handleRefreshVerification}
                disabled={isRefreshingVerification}
                className="w-full py-3 rounded-2xl btn-nexora-primary text-xs font-bold flex items-center justify-center gap-2 cursor-pointer shadow-md active:scale-95 transition-all disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${isRefreshingVerification ? 'animate-spin' : ''}`} />
                <span>{isRefreshingVerification ? 'যাচাই হচ্ছে...' : 'ভেরিফিকেশন স্ট্যাটাস রিফ্রেশ করুন'}</span>
              </button>
              <button
                type="button"
                onClick={goBack}
                className="w-full py-2.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center gap-2 cursor-pointer transition-all"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>ফিরে যান (Return to App)</span>
              </button>
            </div>
          </div>
        </AnimatedView>
      </div>
    );
  }

  return <AdminDashboardView />;
};
