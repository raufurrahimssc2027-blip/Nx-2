import React, { useState, useEffect } from 'react';
import { NexoraLogo } from '../components/branding/NexoraLogo';
import { AnimatedView } from '../components/common/AnimatedView';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { useApp } from '../context/AppContext';
import { getNativeApkSignatureInfo, isNativeAndroid, NativeApkSignatureInfo } from '../lib/capacitor';
import { normalizeEmail } from '../lib/studentIdentity';
import { parseCourseOrComboDeepLink } from '../lib/courseShareLinks';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  Globe,
  Sun,
  Moon,
  AlertCircle,
  Loader2,
  ChevronDown,
  CheckCircle2,
  Smartphone,
  Mail,
  Lock,
  Eye,
  EyeOff,
  User,
  ArrowLeft,
  KeyRound,
  Sparkles,
  Copy,
  Check,
  ExternalLink,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';

export const WelcomeLoginView: React.FC = () => {
  const { language, setLanguage, t } = useLanguage();
  const { setThemeMode, resolvedTheme } = useTheme();
  const {
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    pendingAuthConflict,
    clearPendingAuthConflict,
    resolveCredentialConflictWithEmail,
    resetPasswordEmail,
    authLoading,
    navigateTo,
    showToast,
  } = useApp();

  const [authMode, setAuthMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDeviceLimit, setIsDeviceLimit] = useState<boolean>(false);
  const [isUnauthorizedDomain, setIsUnauthorizedDomain] = useState<boolean>(false);
  const [copiedDomain, setCopiedDomain] = useState<boolean>(false);
  const [nativeSha1Info, setNativeSha1Info] = useState<NativeApkSignatureInfo | null>(null);
  const [copiedSha1, setCopiedSha1] = useState<boolean>(false);
  const [resetEmailSent, setResetEmailSent] = useState<boolean>(false);

  const [suggestRegister, setSuggestRegister] = useState<boolean>(false);
  const [suggestLogin, setSuggestLogin] = useState<boolean>(false);

  // Automatic 1-step password confirmation if Firebase emits account-exists-with-different-credential
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [conflictEmail, setConflictEmail] = useState('');
  const [conflictPassword, setConflictPassword] = useState('');
  const [conflictShowPassword, setConflictShowPassword] = useState(false);
  const [conflictPendingCred, setConflictPendingCred] = useState<any>(null);
  const [conflictLinkingLoading, setConflictLinkingLoading] = useState(false);
  const [conflictError, setConflictError] = useState<string | null>(null);

  const isDark = resolvedTheme === 'dark';

  const [hasPendingDeepLink, setHasPendingDeepLink] = useState(false);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('nexora_pending_course_deeplink_v1');
      if (raw || parseCourseOrComboDeepLink(window.location)) {
        setHasPendingDeepLink(true);
      }
    } catch {}
  }, []);

  // Open password verification automatically if Google sign-in hits account-exists-with-different-credential
  useEffect(() => {
    if (pendingAuthConflict) {
      setConflictEmail(pendingAuthConflict.email || '');
      setConflictPendingCred(pendingAuthConflict.pendingCredential || null);
      setConflictPassword('');
      setConflictError(null);
      setConflictModalOpen(true);
    }
  }, [pendingAuthConflict]);

  const copyTextSafely = async (value: string) => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {}
    try {
      const el = document.createElement('textarea');
      el.value = value;
      el.setAttribute('readonly', '');
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      return true;
    } catch {
      return false;
    }
  };

  const toggleLanguage = () => {
    setLanguage(language === 'bn' ? 'en' : 'bn');
  };

  const toggleTheme = () => {
    setThemeMode(isDark ? 'light' : 'dark');
  };

  const switchMode = (mode: 'login' | 'register' | 'forgot') => {
    setAuthMode(mode);
    setErrorMessage(null);
    setIsDeviceLimit(false);
    setIsUnauthorizedDomain(false);
    setNativeSha1Info(null);
    setSuggestRegister(false);
    setSuggestLogin(false);
    setResetEmailSent(false);
  };

  const normalizeEmailInput = (raw: string): string => {
    return normalizeEmail(raw);
  };

  const parseFirebaseError = (errorCode: string, rawMessage?: string): string => {
    switch (errorCode) {
      case 'auth/invalid-email':
      case 'auth/missing-email':
        return t('invalidEmailError');
      case 'auth/user-not-found':
        return language === 'bn'
          ? 'এই ইমেইলে কোনো অ্যাকাউন্ট পাওয়া যায়নি। নিচের বাটনে ক্লিক করে নতুন অ্যাকাউন্ট তৈরি করুন।'
          : 'No account found with this email. Please create a new account.';
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
      case 'auth/invalid-login-credentials':
        return language === 'bn'
          ? 'ইমেইল বা পাসওয়ার্ড সঠিক নয়, অথবা এই ইমেইলে এখনও অ্যাকাউন্ট তৈরি করা হয়নি।'
          : 'Invalid email or password, or no account has been registered with this email yet.';
      case 'auth/email-already-in-use':
        return language === 'bn'
          ? 'এই ইমেইল দিয়ে ইতিমধ্যে একটি অ্যাকাউন্ট রয়েছে। নতুন অ্যাকাউন্ট না খুলে অনুগ্রহ করে আপনার আগের মাধ্যম (Email/Password অথবা Continue with Google) দিয়ে লগইন করুন।'
          : 'An account is already registered with this email. Please sign in using your existing method (Email/Password or Continue with Google).';
      case 'auth/account-exists-with-different-credential':
        return language === 'bn'
          ? 'এই ইমেইল দিয়ে ইতিপূর্বে পাসওয়ার্ড দিয়ে অ্যাকাউন্ট তৈরি করা হয়েছে। অনুগ্রহ করে ইমেইল ও পাসওয়ার্ড দিয়ে লগইন করুন।'
          : 'An account already exists with the same email using password. Please sign in with email and password.';
      case 'auth/weak-password':
        return t('weakPasswordError');
      case 'auth/password-does-not-meet-requirements':
        return language === 'bn'
          ? 'পাসওয়ার্ডটি নিরাপত্তার শর্ত পূরণ করেনি (কমপক্ষে ৬ অক্ষর ও প্রয়োজনীয় সংখ্যা/অক্ষর ব্যবহার করুন)।'
          : rawMessage || 'Password does not meet security requirements.';
      case 'auth/missing-password':
        return language === 'bn'
          ? 'অনুগ্রহ করে একটি পাসওয়ার্ড প্রদান করুন।'
          : 'Please enter a password.';
      case 'auth/operation-not-allowed':
        return language === 'bn'
          ? 'Firebase Console-এ Email/Password সাইন-ইন মেথড চালু করা নেই। Authentication > Sign-in method থেকে চালু করুন।'
          : 'Email/Password sign-in is not enabled in Firebase Console (Authentication > Sign-in method).';
      case 'auth/app-not-authorized':
      case 'auth/app-not-verified':
        return language === 'bn'
          ? 'এই অ্যাপটি Firebase-এ অনুমোদিত নয়। SHA-1 বা package name যাচাই করুন।'
          : 'This app is not authorized for Firebase Authentication.';
      case 'auth/network-request-failed':
        return t('networkAuthError');
      case 'auth/popup-closed-by-user':
        return language === 'bn'
          ? 'Google সাইন-ইন উইন্ডো বন্ধ করা হয়েছে।'
          : 'Google sign-in popup closed.';
      case 'auth/too-many-requests':
        return language === 'bn'
          ? 'অতিরিক্ত চেষ্টার কারণে সাময়িক স্থগিত। কিছুক্ষণ পর চেষ্টা করুন।'
          : 'Too many requests. Please try again in a few moments.';
      case 'auth/unauthorized-domain':
        return language === 'bn'
          ? 'ডোমেইন অনুমোদিত নয়। Firebase Console-এ আপনার বর্তমান ডোমেইন যুক্ত করুন।'
          : 'Unauthorized domain. Please authorize domain in Firebase Console.';
      case 'auth/user-disabled':
        return language === 'bn'
          ? 'এই অ্যাকাউন্টটি নিষ্ক্রিয় করা হয়েছে।'
          : 'This account has been disabled.';
      case 'auth/native-google-not-configured':
        return language === 'bn'
          ? 'Android অ্যাপে সরাসরি Google লগইনের জন্য Firebase Console থেকে Web Client ID (google-services.json) সেট করা নেই। আপাতত নিচে ইমেইল ও পাসওয়ার্ড দিয়ে লগইন বা রেজিস্টার করুন।'
          : 'Native Android Google Sign-In requires Web Client ID in google-services.json. Please sign in or register using Email & Password below.';
      case 'auth/native-google-sha1-mismatch':
        return language === 'bn'
          ? 'এই APK-র SHA-1 ফিঙ্গারপ্রিন্ট Firebase Console-এ যুক্ত করা নেই। Firebase-এ SHA-1 যোগ করে নতুন google-services.json দিন অথবা ইমেইল দিয়ে লগইন করুন।'
          : 'Android APK SHA-1 fingerprint is not registered in Firebase Console. Please register SHA-1 or use Email & Password.';
      case 'auth/native-google-no-token':
        return language === 'bn'
          ? 'Google থেকে ভেরিফিকেশন টোকেন পাওয়া যায়নি। আবার চেষ্টা করুন অথবা ইমেইল দিয়ে লগইন করুন।'
          : 'Could not retrieve verification token from Google. Please retry or use Email & Password.';
      default:
        return errorCode ? `${t('generalAuthError')} (${errorCode})` : t('generalAuthError');
    }
  };

  const handleEmailAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setIsDeviceLimit(false);
    setSuggestRegister(false);
    setSuggestLogin(false);

    const emailInputEl = (document.getElementById('auth-email') as HTMLInputElement)?.value || '';
    const passwordInputEl = (document.getElementById('auth-password') as HTMLInputElement)?.value || '';
    const nameInputEl = (document.getElementById('auth-fullname') as HTMLInputElement)?.value || '';

    const rawEmail = email || emailInputEl;
    const cleanEmail = normalizeEmailInput(rawEmail);
    const finalPassword = password || passwordInputEl;
    const finalName = name || nameInputEl;

    if (!cleanEmail) {
      const msg = language === 'bn' ? 'অনুগ্রহ করে একটি ইমেইল অ্যাড্রেস লিখুন।' : 'Please enter an email address.';
      setErrorMessage(msg);
      showToast(msg, 'warning');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      setErrorMessage(t('invalidEmailError'));
      showToast(t('invalidEmailError'), 'warning');
      return;
    }

    if (!finalPassword) {
      const msg = language === 'bn' ? 'অনুগ্রহ করে পাসওয়ার্ড দিন।' : 'Please enter your password.';
      setErrorMessage(msg);
      showToast(msg, 'warning');
      return;
    }

    if (authMode === 'register') {
      const cleanName = finalName.trim();
      if (finalPassword.length < 6) {
        setErrorMessage(t('weakPasswordError'));
        showToast(t('weakPasswordError'), 'warning');
        return;
      }

      try {
        const user = await registerWithEmail(cleanEmail, finalPassword, cleanName || undefined);
        if (user) {
          showToast(t('authSuccessRegister'), 'success');
        }
      } catch (err: any) {
        handleAuthError(err);
      }
    } else {
      // Login mode
      try {
        const user = await loginWithEmail(cleanEmail, finalPassword);
        if (user) {
          showToast(t('authSuccessLogin'), 'success');
        }
      } catch (err: any) {
        handleAuthError(err);
      }
    }
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    const emailInputEl = (document.getElementById('reset-email') as HTMLInputElement)?.value || '';
    const cleanEmail = normalizeEmailInput(email || emailInputEl);
    if (!cleanEmail) {
      const msg = language === 'bn' ? 'অনুগ্রহ করে একটি ইমেইল অ্যাড্রেস লিখুন।' : 'Please enter your email address.';
      setErrorMessage(msg);
      showToast(msg, 'warning');
      return;
    }

    try {
      await resetPasswordEmail(cleanEmail);
      setResetEmailSent(true);
      showToast(
        language === 'bn'
          ? 'পাসওয়ার্ড রিসেট লিংক আপনার ইমেইলে পাঠানো হয়েছে!'
          : 'Password reset link sent to your email!',
        'success'
      );
    } catch (err: any) {
      const code = err?.code || '';
      const msg = parseFirebaseError(code, err?.message);
      setErrorMessage(msg);
      showToast(msg, 'error');
    }
  };

  const handleAuthError = (err: any) => {
    if (err?.code === 'DEVICE_LIMIT_FULL') {
      setIsDeviceLimit(true);
      setIsUnauthorizedDomain(false);
      setNativeSha1Info(null);
      setErrorMessage(
        language === 'bn'
          ? 'এই অ্যাকাউন্টটি ইতিমধ্যে ২টি ডিভাইসে লগইন করা আছে। নতুন করে লগইন করতে অন্য ডিভাইস থেকে সেশন রিমুভ করুন।'
          : 'This account is already logged in on 2 devices/browsers. Remove an existing login session from Account → Login Sessions to log in here.'
      );
      showToast(
        language === 'bn' ? 'লগইন লিমিট পূর্ণ হয়েছে (২/২)' : 'Device Limit Full (2/2)',
        'warning'
      );
      return;
    }
    setIsDeviceLimit(false);

    if (err?.code === 'auth/unauthorized-domain') {
      setIsUnauthorizedDomain(true);
      setNativeSha1Info(null);
      const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
      const domainMsg =
        language === 'bn'
          ? `বর্তমান ডোমেইন (${currentHost}) Firebase Console-এ অনুমোদিত নয়। অনুগ্রহ করে নিচে দেওয়া নির্দেশিকা অনুযায়ী ডোমেইন যুক্ত করুন বা সরাসরি ইমেইল দিয়ে লগইন করুন।`
          : `Current domain (${currentHost}) is not authorized in Firebase Console. Please authorize the domain below or sign in with email.`;
      setErrorMessage(domainMsg);
      showToast(domainMsg, 'error');
      return;
    }

    setIsUnauthorizedDomain(false);
    const code = err?.code || '';
    if (
      code === 'auth/native-google-sha1-mismatch' ||
      ((code === 'auth/app-not-authorized' || code === 'auth/app-not-verified') && isNativeAndroid())
    ) {
      const detectedInfo = err?.signatureInfo || getNativeApkSignatureInfo() || {
        packageName: 'com.nexora.education',
        sha1: '8A:97:48:0F:24:2B:41:AA:67:B4:AD:D3:E5:80:9F:B3:F5:98:95:8C',
        sha256: 'E7:F5:53:86:F6:FC:3F:E5:57:3F:1B:77:33:57:D9:11:D0:2F:28:E1:CE:47:5F:AF:65:8B:D8:DB:B6:F0:F4:3D',
      };
      setNativeSha1Info(detectedInfo);
    } else {
      setNativeSha1Info(null);
    }

    if (code === 'auth/account-exists-with-different-credential') {
      const detectedEmail = err?.email || err?.customData?.email || email;
      setConflictEmail(detectedEmail || '');
      setConflictPendingCred(err?.pendingCredential || null);
      setConflictPassword('');
      setConflictError(null);
      setConflictModalOpen(true);
      return;
    }

    if (
      authMode === 'login' &&
      (code === 'auth/invalid-credential' ||
        code === 'auth/invalid-login-credentials' ||
        code === 'auth/user-not-found')
    ) {
      setSuggestRegister(true);
      setSuggestLogin(false);
    } else if (authMode === 'register' && code === 'auth/email-already-in-use') {
      setSuggestLogin(true);
      setSuggestRegister(false);
    } else {
      setSuggestRegister(false);
      setSuggestLogin(false);
    }
    if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
      const msg = parseFirebaseError(code, err?.message);
      setErrorMessage(msg);
      showToast(msg, 'error');
    }
  };

  const handleResolveConflictSubmit = async (e: React.FormEvent) => {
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
      // Authenticate existing Email/Password UID & automatically link pending Google credential before navigating to main
      const res = await resolveCredentialConflictWithEmail(
        conflictEmail,
        conflictPassword,
        conflictPendingCred
      );

      clearPendingAuthConflict();
      if (res.linked) {
        showToast(
          language === 'bn'
            ? 'গুগল অ্যাকাউন্ট স্বয়ংক্রিয়ভাবে আপনার অ্যাকাউন্টে যুক্ত হয়েছে!'
            : 'Google sign-in verified and linked automatically!',
          'success'
        );
      } else {
        showToast(
          language === 'bn' ? 'সফলভাবে লগইন সম্পন্ন হয়েছে!' : 'Signed in successfully!',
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
      } else if (code === 'DEVICE_LIMIT_FULL') {
        setConflictError(
          language === 'bn'
            ? 'এই অ্যাকাউন্টটি ইতিমধ্যে ২টি ডিভাইসে লগইন করা আছে।'
            : 'This account is already logged in on 2 devices.'
        );
      } else {
        setConflictError(authErr?.message || 'Login failed.');
      }
    } finally {
      setConflictLinkingLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMessage(null);
    setIsDeviceLimit(false);
    setIsUnauthorizedDomain(false);
    setNativeSha1Info(null);
    try {
      const user = await loginWithGoogle();
      if (user) {
        showToast(
          language === 'bn'
            ? 'Google অ্যাকাউন্ট দিয়ে সফলভাবে প্রবেশ করেছেন!'
            : 'Signed in with Google successfully!',
          'success'
        );
      }
    } catch (err: any) {
      handleAuthError(err);
    }
  };

  return (
    <div
      id="welcome-login-screen"
      className={`min-h-[100dvh] w-full flex flex-col justify-between items-center px-4 pt-[max(0.85rem,env(safe-area-inset-top,0.85rem))] pb-[max(1rem,env(safe-area-inset-bottom,1rem))] relative overflow-x-hidden overflow-y-auto selection:bg-[var(--brand-soft)] transition-colors duration-300 ${
        isDark ? 'text-slate-100' : 'text-slate-800'
      }`}
    >
      {/* Background Composition — Refined Ambient Lighting & Fine Tech Grid */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
        {/* Subtle Geometric Matrix Pattern */}
        <div
          className={`absolute inset-0 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:28px_28px] ${
            isDark ? 'opacity-25' : 'opacity-40'
          }`}
        />
      </div>

      {/* Top Header Controls (Language & Theme) */}
      <header className="relative z-10 w-full max-w-sm sm:max-w-md flex items-center justify-between pt-0.5 pb-1">
        {/* Language Selector Pill */}
        <button
          id="welcome-lang-toggle"
          type="button"
          onClick={toggleLanguage}
          className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-all duration-200 cursor-pointer active:scale-95 backdrop-blur-xs shadow-xs ${
            isDark
              ? 'bg-[#0E172A]/80 border-slate-700/70 text-slate-200 hover:border-[var(--brand-primary)]/60 hover:bg-[#13203C]'
              : 'bg-white/85 border-slate-200/90 text-slate-700 hover:border-[var(--brand-primary)]/50 hover:bg-white'
          }`}
        >
          <Globe className="w-3.5 h-3.5 text-[var(--brand-text-emphasis)]" />
          <span>{language === 'bn' ? 'বাংলা' : 'English'}</span>
          <ChevronDown className="w-3.5 h-3.5 opacity-70 text-[var(--brand-text-emphasis)]" />
        </button>

        {/* Day / Night Theme Button */}
        <button
          id="welcome-theme-toggle"
          type="button"
          onClick={toggleTheme}
          className={`p-2 rounded-full border transition-all duration-200 cursor-pointer active:scale-95 backdrop-blur-xs shadow-xs ${
            isDark
              ? 'bg-[#0E172A]/80 border-slate-700/70 text-slate-200 hover:border-[var(--brand-primary)]/60 hover:bg-[#13203C]'
              : 'bg-white/85 border-slate-200/90 text-slate-700 hover:border-[var(--brand-primary)]/50 hover:bg-white'
          }`}
          aria-label="Toggle Theme"
        >
          {isDark ? (
            <Sun className="w-4 h-4 text-amber-400" />
          ) : (
            <Moon className="w-4 h-4 text-slate-700" />
          )}
        </button>
      </header>

      {/* Center Brand & Form Showcase */}
      <main className="relative z-10 w-full max-w-sm sm:max-w-md my-auto py-2.5 flex flex-col items-center">
        {hasPendingDeepLink && (
          <div className="mb-3 px-3 py-2 rounded-2xl bg-blue-500/10 border border-blue-500/30 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center gap-2 max-w-xs text-center animate-pulse">
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>
              {language === 'bn'
                ? 'শেয়ার করা কোর্স বা কম্বো দেখতে অনুগ্রহ করে সাইন ইন করুন'
                : 'Please sign in to view the shared course or combo'}
            </span>
          </div>
        )}
        {/* Nexora Emblem & Brand Showcase */}
        <AnimatedView className="flex flex-col items-center text-center space-y-2 mb-3">
          {/* Exact transparent Nexora full logo */}
          <div className="transition-transform duration-300 hover:scale-[1.03]">
            <NexoraLogo variant="full" size="md" lightMode={!isDark} />
          </div>

          {/* Tagline */}
          <p
            className={`text-[11px] sm:text-xs font-medium max-w-xs leading-relaxed px-1 line-clamp-2 ${
              isDark ? 'text-slate-300' : 'text-slate-600'
            }`}
          >
            {t('welcomeSubtitle')}
          </p>

          {/* Feature Highlights Pills */}
          <div className="flex items-center justify-center gap-2 pt-0.5">
            <div
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border backdrop-blur-xs transition-colors ${
                isDark
                  ? 'bg-[#0E172A]/70 border-slate-700/60 text-slate-300'
                  : 'bg-white/80 border-slate-200/80 text-slate-600'
              }`}
            >
              <CheckCircle2 className="w-3 h-3 text-[var(--brand-text-emphasis)]" />
              <span>{language === 'bn' ? 'লাইভ ও রেকর্ডেড ক্লাস' : 'Live & Recorded'}</span>
            </div>

            <div
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border backdrop-blur-xs transition-colors ${
                isDark
                  ? 'bg-[#0E172A]/70 border-slate-700/60 text-slate-300'
                  : 'bg-white/80 border-slate-200/80 text-slate-600'
              }`}
            >
              <CheckCircle2 className="w-3 h-3 text-[var(--brand-text-emphasis)]" />
              <span>{language === 'bn' ? 'ইন্টারেক্টিভ স্লাইডস' : 'Interactive Slides'}</span>
            </div>
          </div>
        </AnimatedView>

        {/* Compact Segmented Switch (Login vs Register) */}
        {authMode !== 'forgot' && (
          <AnimatedView className="w-full" staggerIndex={1}>
          <div
            role="tablist"
            className={`w-full grid grid-cols-2 p-1 rounded-xl border mb-3 text-xs font-semibold transition-all duration-200 shadow-2xs backdrop-blur-xs ${
              isDark
                ? 'bg-[#0B1325]/90 border-slate-800 text-slate-400'
                : 'bg-slate-200/70 border-slate-300/60 text-slate-600'
            }`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={authMode === 'login'}
              onClick={() => switchMode('login')}
              className={`py-2 px-3 rounded-lg transition-all duration-200 cursor-pointer text-center ${
                authMode === 'login'
                  ? isDark
                    ? 'bg-[#18233C] text-white shadow-xs border border-white/5 font-semibold'
                    : 'bg-white text-slate-900 shadow-xs border border-black/5 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {t('tabLogin')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authMode === 'register'}
              onClick={() => switchMode('register')}
              className={`py-2 px-3 rounded-lg transition-all duration-200 cursor-pointer text-center ${
                authMode === 'register'
                  ? isDark
                    ? 'bg-[#18233C] text-white shadow-xs border border-white/5 font-semibold'
                    : 'bg-white text-slate-900 shadow-xs border border-black/5 font-semibold'
                  : 'hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {t('tabRegister')}
            </button>
          </div>
          </AnimatedView>
        )}

        {/* Premium Layered Card Surface */}
        <AnimatedView className="w-full" staggerIndex={2} glow="brand" glowIntensity="subtle">
        <div
          className={`w-full rounded-2xl sm:rounded-3xl border p-4 sm:p-5 text-left transition-all duration-300 relative overflow-hidden card-ambient-glow ${
            isDark
              ? 'bg-[#0D162A]/95 border-slate-800/90 text-slate-100 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.5)]'
              : 'bg-white/98 border-slate-200/90 text-slate-800 shadow-[0_15px_35px_-10px_rgba(0,0,0,0.06)]'
          }`}
        >
          {/* Subtle Top Hairline Highlight */}
          <div
            className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--brand-primary)]/40 to-transparent pointer-events-none"
            aria-hidden="true"
          />

          {/* Error Banner */}
          {errorMessage && (
            isDeviceLimit ? (
              <div
                className={`p-3.5 mb-3.5 rounded-xl border flex items-start gap-2.5 text-xs animate-in fade-in duration-200 ${
                  isDark
                    ? 'bg-amber-950/40 border-amber-800/60 text-amber-200'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                }`}
              >
                <div className="w-7 h-7 rounded-lg bg-amber-500/20 text-amber-500 flex items-center justify-center shrink-0 mt-0.5">
                  <Smartphone className="w-3.5 h-3.5" />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <h4 className="font-bold text-xs text-amber-600 dark:text-amber-400">
                    {language === 'bn' ? 'Device Limit Full (ডিভাইস লিমিট পূর্ণ)' : 'Device Limit Full'}
                  </h4>
                  <p className="text-[11px] leading-relaxed opacity-90">{errorMessage}</p>
                </div>
              </div>
            ) : isUnauthorizedDomain ? (
              <div
                className={`p-3.5 sm:p-4 mb-3.5 rounded-2xl border text-xs animate-in fade-in duration-200 ${
                  isDark
                    ? 'bg-amber-950/40 border-amber-500/50 text-amber-100'
                    : 'bg-amber-50/95 border-amber-300 text-amber-950 shadow-sm'
                }`}
              >
                <div className="flex items-start gap-2.5 mb-2.5">
                  <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center shrink-0 mt-0.5">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h4 className="font-bold text-xs sm:text-sm text-amber-600 dark:text-amber-400">
                      {language === 'bn' ? 'Firebase Authorized Domain প্রয়োজন' : 'Firebase Authorized Domain Setup Required'}
                    </h4>
                    <p className="text-[11px] leading-relaxed opacity-90 mt-0.5">
                      {language === 'bn'
                        ? 'Google Sign-In সফল করতে আপনার বর্তমান প্রিভিউ ডোমেইনটি Firebase Authentication-এ যোগ করতে হবে।'
                        : 'Google OAuth requires your current app domain to be added to Firebase Console Authorized Domains.'}
                    </p>
                  </div>
                </div>

                {/* Domain Pill & Copy Action */}
                <div className="flex items-center gap-2 p-2 rounded-xl bg-black/20 dark:bg-black/50 border border-amber-500/25 mb-3 font-mono text-[11px]">
                  <span className="flex-1 truncate select-all text-amber-300 dark:text-amber-200 font-medium">
                    {typeof window !== 'undefined' ? window.location.hostname : 'current-domain'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== 'undefined') {
                        navigator.clipboard.writeText(window.location.hostname);
                        setCopiedDomain(true);
                        setTimeout(() => setCopiedDomain(false), 2500);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 flex items-center gap-1 font-sans text-[11px] font-semibold transition-colors cursor-pointer shrink-0"
                  >
                    {copiedDomain ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedDomain ? (language === 'bn' ? 'কপি হয়েছে!' : 'Copied!') : (language === 'bn' ? 'কপি করুন' : 'Copy')}</span>
                  </button>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <a
                    href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs transition-colors shadow-sm cursor-pointer"
                  >
                    <span>{language === 'bn' ? 'Firebase Console ওপেন করুন' : 'Open Firebase Auth Settings'}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-semibold text-xs transition-colors cursor-pointer"
                  >
                    <span>{language === 'bn' ? 'পুনরায় চেষ্টা করুন' : 'Try Google Sign-In Again'}</span>
                  </button>
                </div>

                {/* Direct Alternative Hint */}
                <div className="mt-3 pt-2.5 border-t border-amber-500/20 text-[10px] text-amber-700 dark:text-amber-300/80">
                  <span className="font-semibold">{language === 'bn' ? 'টিপ:' : 'Tip:'}</span>{' '}
                  {language === 'bn'
                    ? 'আপনি নিচে ইমেইল ও পাসওয়ার্ড দিয়ে অবিলম্বে নতুন অ্যাকাউন্ট তৈরি বা লগইন করতে পারেন (ডোমেইন অনুমোদনের প্রয়োজন নেই)।'
                    : 'You can also sign in or register instantly with Email & Password below without domain authorization.'}
                </div>
              </div>
            ) : nativeSha1Info ? (
              <div
                className={`p-3.5 sm:p-4 mb-3.5 rounded-2xl border text-xs animate-in fade-in duration-200 ${
                  isDark
                    ? 'bg-amber-950/40 border-amber-500/50 text-amber-100'
                    : 'bg-amber-50/95 border-amber-300 text-amber-950 shadow-sm'
                }`}
              >
                <div className="flex items-start gap-2.5 mb-2.5">
                  <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center shrink-0 mt-0.5">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h4 className="font-bold text-xs sm:text-sm text-amber-600 dark:text-amber-400">
                      {language === 'bn' ? 'Android SHA-1 ফিঙ্গারপ্রিন্ট মিলছে না' : 'Android SHA-1 Fingerprint Mismatch'}
                    </h4>
                    <p className="text-[11px] leading-relaxed opacity-90 mt-0.5">
                      {language === 'bn'
                        ? `আপনার APK-র এই SHA-1 কোডটি Firebase Console (${nativeSha1Info.packageName}) অ্যাপে যোগ করে google-services.json আপডেট করুন:`
                        : `Add this exact APK SHA-1 to Firebase Console (${nativeSha1Info.packageName}) and update google-services.json:`}
                    </p>
                  </div>
                </div>

                {/* Live Detected SHA-1 & Copy */}
                {nativeSha1Info.sha1 && (
                  <div className="flex items-center gap-2 p-2 rounded-xl bg-black/20 dark:bg-black/50 border border-amber-500/25 mb-2.5 font-mono text-[10px] sm:text-[11px]">
                    <span className="flex-1 break-all select-all text-amber-800 dark:text-amber-200 font-medium">
                      {nativeSha1Info.sha1}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyTextSafely(nativeSha1Info.sha1);
                        if (ok) {
                          setCopiedSha1(true);
                          setTimeout(() => setCopiedSha1(false), 2500);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-500/25 hover:bg-amber-500/35 text-amber-900 dark:text-amber-200 flex items-center gap-1 font-sans text-[11px] font-semibold transition-colors cursor-pointer shrink-0"
                    >
                      {copiedSha1 ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedSha1 ? (language === 'bn' ? 'কপি হয়েছে!' : 'Copied!') : (language === 'bn' ? 'SHA-1 কপি' : 'Copy SHA-1')}</span>
                    </button>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs transition-colors cursor-pointer"
                  >
                    <span>{language === 'bn' ? 'পুনরায় চেষ্টা করুন' : 'Try Google Sign-In Again'}</span>
                  </button>
                </div>

                <div className="mt-2.5 pt-2 border-t border-amber-500/20 text-[10px] text-amber-800 dark:text-amber-300/80">
                  <span className="font-semibold">{language === 'bn' ? 'টিপ:' : 'Tip:'}</span>{' '}
                  {language === 'bn'
                    ? 'আপাতত নিচে ইমেইল ও পাসওয়ার্ড দিয়ে অবিলম্বে লগইন বা রেজিস্টার করতে পারেন।'
                    : 'You can sign in or register immediately using Email & Password below.'}
                </div>
              </div>
            ) : (
              <div
                className={`p-3 mb-3.5 rounded-xl border text-xs animate-in fade-in duration-200 ${
                  isDark
                    ? 'bg-red-950/40 border-red-900/60 text-red-300'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  <div className="space-y-2 flex-1 min-w-0">
                    <span className="leading-snug block">{errorMessage}</span>
                    {suggestRegister && authMode === 'login' && (
                      <button
                        type="button"
                        onClick={() => switchMode('register')}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg btn-nexora-primary font-semibold text-[11px] transition-colors cursor-pointer"
                      >
                        <span>
                          {language === 'bn'
                            ? 'নতুন অ্যাকাউন্ট তৈরি করুন (Register)'
                            : 'Create New Account (Register)'}
                        </span>
                      </button>
                    )}
                    {suggestLogin && authMode === 'register' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => switchMode('login')}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg btn-nexora-primary font-semibold text-[11px] transition-colors cursor-pointer"
                        >
                          <span>
                            {language === 'bn'
                              ? 'লগইনে যান (Sign In)'
                              : 'Go to Sign In'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => switchMode('forgot')}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-semibold text-[11px] transition-colors cursor-pointer"
                        >
                          <span>
                            {language === 'bn'
                              ? 'পাসওয়ার্ড সেট / রিসেট করুন'
                              : 'Set / Reset Password'}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          )}

          {/* FORGOT PASSWORD MODE */}
          {authMode === 'forgot' ? (
            <div className="space-y-3.5 animate-in fade-in duration-200">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`p-2 rounded-xl border transition-colors cursor-pointer active:scale-95 ${
                    isDark
                      ? 'border-slate-700/80 bg-[#121B30] text-slate-300 hover:bg-slate-800'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                  aria-label="Back to login"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-base font-bold truncate">
                    {language === 'bn' ? 'পাসওয়ার্ড রিসেট' : 'Reset Password'}
                  </h2>
                  <p className={`text-[11px] truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                    {language === 'bn' ? 'পাসওয়ার্ড পুনরুদ্ধারের লিংক পান' : 'Receive a password reset link'}
                  </p>
                </div>
              </div>

              {resetEmailSent ? (
                <div
                  className={`p-4 rounded-xl border text-center space-y-3 animate-in fade-in duration-200 ${
                    isDark
                      ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  <div className="w-10 h-10 rounded-full bg-emerald-500/20 text-emerald-500 mx-auto flex items-center justify-center">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-xs font-bold">
                      {language === 'bn' ? 'রিসেট লিংক পাঠানো হয়েছে' : 'Reset Link Sent'}
                    </h4>
                    <p className="text-[11px] leading-relaxed opacity-90">
                      {language === 'bn'
                        ? 'আপনার ইমেইলের ইনবক্স বা স্প্যাম ফোল্ডার চেক করে পাসওয়ার্ড রিসেট করুন।'
                        : 'Please check your email inbox or spam folder to reset your password.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="w-full h-11 mt-1 rounded-xl btn-nexora-primary font-semibold text-xs transition-all cursor-pointer active:scale-[0.985]"
                  >
                    {language === 'bn' ? 'লগইনে ফিরে যান' : 'Back to Sign In'}
                  </button>
                </div>
              ) : (
                <form onSubmit={handleForgotPasswordSubmit} className="space-y-3.5">
                  <div className="space-y-1 group">
                    <label
                      htmlFor="reset-email"
                      className={`block text-[11px] font-semibold transition-colors ${
                        isDark ? 'text-slate-300' : 'text-slate-700'
                      } group-focus-within:text-[var(--brand-text-emphasis)]`}
                    >
                      {t('emailLabel')}
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 transition-colors group-focus-within:text-[var(--brand-primary)]">
                        <Mail className="w-4 h-4" />
                      </div>
                      <input
                        id="reset-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={t('emailPlaceholder')}
                        autoComplete="email"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        inputMode="email"
                        required
                        className={`w-full h-11 pl-10 pr-3.5 text-xs sm:text-sm rounded-xl border transition-all duration-200 outline-none focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 ${
                          isDark
                            ? 'bg-[#091122] border-slate-700/80 text-white placeholder-slate-500'
                            : 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:bg-white'
                        }`}
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full h-11 rounded-xl btn-nexora-primary active:scale-[0.985] font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all duration-200 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {authLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{language === 'bn' ? 'পাঠানো হচ্ছে...' : 'Sending...'}</span>
                      </>
                    ) : (
                      <>
                        <KeyRound className="w-4 h-4" />
                        <span>{language === 'bn' ? 'রিসেট লিংক পাঠান' : 'Send Reset Link'}</span>
                      </>
                    )}
                  </button>
                </form>
              )}
            </div>
          ) : (
            /* LOGIN & REGISTER MODES */
            <form onSubmit={handleEmailAuthSubmit} className="space-y-3">
              {/* Full Name field (Register only) */}
              {authMode === 'register' && (
                <div className="space-y-1 group animate-in fade-in duration-200">
                  <label
                    htmlFor="auth-fullname"
                    className={`flex items-center justify-between text-[11px] font-semibold transition-colors ${
                      isDark ? 'text-slate-300' : 'text-slate-700'
                    } group-focus-within:text-[var(--brand-text-emphasis)]`}
                  >
                    <span>{t('fullNameLabel')}</span>
                    <span className={`text-[10px] font-normal ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {language === 'bn' ? 'ঐচ্ছিক (না দিলে Gmail নাম ব্যবহৃত হবে)' : 'Optional (uses Gmail name if empty)'}
                    </span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 transition-colors group-focus-within:text-[var(--brand-primary)]">
                      <User className="w-4 h-4" />
                    </div>
                    <input
                      id="auth-fullname"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t('fullNamePlaceholder')}
                      autoComplete="name"
                      className={`w-full h-11 pl-10 pr-3.5 text-xs sm:text-sm rounded-xl border transition-all duration-200 outline-none focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 ${
                        isDark
                          ? 'bg-[#091122] border-slate-700/80 text-white placeholder-slate-500'
                          : 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:bg-white'
                      }`}
                    />
                  </div>
                </div>
              )}

              {/* Email Address */}
              <div className="space-y-1 group">
                <label
                  htmlFor="auth-email"
                  className={`block text-[11px] font-semibold transition-colors ${
                    isDark ? 'text-slate-300' : 'text-slate-700'
                  } group-focus-within:text-[var(--brand-text-emphasis)]`}
                >
                  {t('emailLabel')}
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 transition-colors group-focus-within:text-[var(--brand-primary)]">
                    <Mail className="w-4 h-4" />
                  </div>
                  <input
                    id="auth-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('emailPlaceholder')}
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    inputMode="email"
                    required
                    className={`w-full h-11 pl-10 pr-3.5 text-xs sm:text-sm rounded-xl border transition-all duration-200 outline-none focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 ${
                      isDark
                        ? 'bg-[#091122] border-slate-700/80 text-white placeholder-slate-500'
                        : 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:bg-white'
                    }`}
                  />
                </div>
              </div>

              {/* Password */}
              <div className="space-y-1 group">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="auth-password"
                    className={`block text-[11px] font-semibold transition-colors ${
                      isDark ? 'text-slate-300' : 'text-slate-700'
                    } group-focus-within:text-[var(--brand-text-emphasis)]`}
                  >
                    {t('passwordLabel')}
                  </label>

                  {/* Discreet Forgot Password Link in Login Mode */}
                  {authMode === 'login' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-[11px] font-medium transition-colors hover:underline cursor-pointer text-[var(--brand-text-emphasis)]"
                    >
                      {language === 'bn' ? 'পাসওয়ার্ড ভুলে গেছেন?' : 'Forgot password?'}
                    </button>
                  )}
                </div>

                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 transition-colors group-focus-within:text-[var(--brand-primary)]">
                    <Lock className="w-4 h-4" />
                  </div>
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('passwordPlaceholder')}
                    autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    className={`w-full h-11 pl-10 pr-10 text-xs sm:text-sm rounded-xl border transition-all duration-200 outline-none focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 ${
                      isDark
                        ? 'bg-[#091122] border-slate-700/80 text-white placeholder-slate-500'
                        : 'bg-slate-50 border-slate-200 text-slate-900 placeholder-slate-400 focus:bg-white'
                    }`}
                  />
                  {/* Password Visibility Toggle */}
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-200 transition-colors cursor-pointer min-w-[40px] justify-center"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Primary Action Button (Sign In or Create Account) */}
              <button
                type="submit"
                id="email-auth-submit-btn"
                disabled={authLoading}
                className="w-full h-11 mt-1 rounded-xl btn-nexora-primary active:scale-[0.985] font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all duration-200 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {authLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t('authLoading')}</span>
                  </>
                ) : (
                  <span>{authMode === 'register' ? t('registerButton') : t('loginButton')}</span>
                )}
              </button>

              {/* Refined Divider */}
              <div className="relative flex items-center justify-center my-2.5">
                <div
                  className={`border-t w-full ${isDark ? 'border-slate-800' : 'border-slate-200'}`}
                />
                <span
                  className={`absolute px-2.5 text-[10px] font-semibold uppercase tracking-widest ${
                    isDark ? 'bg-[#0D162A] text-slate-500' : 'bg-white text-slate-400'
                  }`}
                >
                  {t('orContinueWith')}
                </span>
              </div>

              {/* Google Sign-In Button */}
              <button
                id="google-login-action-btn"
                type="button"
                onClick={handleGoogleSignIn}
                disabled={authLoading}
                className={`w-full h-11 px-4 rounded-xl border active:scale-[0.985] transition-all duration-200 flex items-center justify-center gap-2.5 font-semibold text-xs sm:text-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                  isDark
                    ? 'bg-[#121B30] border-slate-700/80 text-slate-100 hover:bg-[#182542] hover:border-slate-600 shadow-2xs'
                    : 'bg-white border-slate-200 text-slate-800 shadow-2xs hover:border-slate-300 hover:bg-slate-50/90'
                }`}
              >
                {/* Crisp Google 'G' Logo */}
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.36 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 10.04 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.36 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
                  />
                </svg>
                <span>{t('continueWithGoogle')}</span>
              </button>
            </form>
          )}
        </div>
        </AnimatedView>
      </main>

      {/* Account Conflict & Google Linking Modal */}
      {conflictModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
          <div data-glow="amber" data-glow-level={2} className="glass-modal rounded-3xl p-6 w-full max-w-md space-y-4 text-left max-h-[90dvh] overflow-y-auto overscroll-contain glow-modal">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-[var(--text-heading)]">
                    {language === 'bn' ? 'গুগল অ্যাকাউন্ট সংযুক্তকরণ' : 'Link Google Account'}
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
                ? 'এই ইমেইল দিয়ে ইতিপূর্বে পাসওয়ার্ড দিয়ে একটি অ্যাকাউন্ট তৈরি করা হয়েছে। লগইন করতে আপনার অ্যাকাউন্টের পাসওয়ার্ড দিন।'
                : 'An account with this email already exists with password. Enter your password to sign in under your existing account.'}
            </p>

            <form onSubmit={handleResolveConflictSubmit} className="space-y-3.5">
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
                  className="px-4 py-2 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer button-text"
                >
                  {language === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={conflictLinkingLoading}
                  className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold hover:opacity-95 active:scale-95 transition-all cursor-pointer shadow-sm disabled:opacity-50 flex items-center gap-1.5 button-text"
                >
                  {conflictLinkingLoading && (
                    <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  )}
                  <span>{language === 'bn' ? 'লগইন করুন' : 'Sign In'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bottom Footer & Legal Links */}
      <footer className="relative z-10 w-full max-w-sm sm:max-w-md pb-0.5 text-center">
        <p
          className={`text-[10px] sm:text-[11px] leading-relaxed font-normal px-2 ${
            isDark ? 'text-slate-400' : 'text-slate-500'
          }`}
        >
          {t('termsAgreementPrefix')}{' '}
          <button
            type="button"
            onClick={() => navigateTo('terms')}
            className="font-semibold hover:underline cursor-pointer text-[var(--brand-text-emphasis)]"
          >
            {t('termsOfService')}
          </button>{' '}
          {t('and')}{' '}
          <button
            type="button"
            onClick={() => navigateTo('privacy')}
            className="font-semibold hover:underline cursor-pointer text-[var(--brand-text-emphasis)]"
          >
            {t('privacyPolicy')}
          </button>{' '}
          {t('termsAgreementSuffix')}
        </p>
      </footer>
    </div>
  );
};
