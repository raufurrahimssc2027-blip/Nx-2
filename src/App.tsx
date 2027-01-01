import React, { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, startTransition } from 'react';
import { NavigationTab, ScreenView } from './types';
import { LanguageProvider, useLanguage } from './context/LanguageContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { AppProvider, useApp } from './context/AppContext';
import { initCapacitorBridge, exitAndroidApp, hideNativeSplash, isNativeAndroid, syncNativeStatusBar } from './lib/capacitor';
import { executeTopBackHandler } from './lib/backHandler';
import { initNativeNotifications } from './lib/nativeNotificationService';
import { resetScrollVelocityTracker } from './components/common/AnimatedView';
import { scheduleIdleTask, shouldAvoidHeavyPrefetch } from './lib/appViewCache';
import { isFirebasePausedForReading } from './lib/firebaseReadingIsolation';
import { App as CapApp } from '@capacitor/app';
import {
  checkForAppUpdate,
  dismissOptionalUpdateForSession,
  isOptionalUpdateDismissed,
  recheckInstalledVersionAgainstUpdate,
} from './lib/appUpdateService';
import type { AppUpdateCheckResponse } from './types/appUpdate';

// Eager Boot & Primary Views
import { SplashScreen } from './views/SplashScreen';
import { WelcomeLoginView } from './views/WelcomeLoginView';
import { HomeView } from './views/HomeView';

// Common Shell Components
import { TopBar } from './components/common/TopBar';
import { BottomNavigation } from './components/common/BottomNavigation';
import { Toast } from './components/common/Toast';
import { OfflineBanner } from './components/common/OfflineBanner';
import { GlobalAmbientBackground } from './components/common/GlobalAmbientBackground';
import { FeatureComingSoonView } from './components/common/FeatureComingSoonView';
import {
  FEATURE_FLAGS,
  detectDirectFeatureDeepLink,
  requestOpenAiAssistant,
} from './config/featureFlags';

// Lazy-Loaded Secondary Views & Heavy Modules (with eager preloading for main nav tabs)
const loadCoursesView = () => import('./views/CoursesView').then((m) => ({ default: m.CoursesView }));
const loadEbooksView = () => import('./views/EbooksView').then((m) => ({ default: m.EbooksView }));
const loadLearnView = () => import('./views/LearnView').then((m) => ({ default: m.LearnView }));
const loadQuizView = () => import('./views/QuizView').then((m) => ({ default: m.QuizView }));
const loadPerformanceView = () => import('./views/PerformanceView').then((m) => ({ default: m.PerformanceView }));
const loadAccountView = () => import('./views/AccountView').then((m) => ({ default: m.AccountView }));

const loadEbookDetailsView = () => import('./views/EbookDetailsView').then((m) => ({ default: m.EbookDetailsView }));
const loadCourseDetailsView = () => import('./views/CourseDetailsView').then((m) => ({ default: m.CourseDetailsView }));
const loadComboDetailsView = () => import('./views/ComboDetailsView').then((m) => ({ default: m.ComboDetailsView }));
const loadPlatformDetailsView = () => import('./views/PlatformDetailsView').then((m) => ({ default: m.PlatformDetailsView }));
const loadInstructorProfileView = () => import('./views/InstructorProfileView').then((m) => ({ default: m.InstructorProfileView }));
const loadClassView = () => import('./views/ClassView').then((m) => ({ default: m.ClassView }));
const loadSlideView = () => import('./views/SlideView').then((m) => ({ default: m.SlideView }));
const loadLiveClassesView = () => import('./views/LiveClassesView').then((m) => ({ default: m.LiveClassesView }));
const loadNotificationsView = () => import('./views/NotificationsView').then((m) => ({ default: m.NotificationsView }));
const loadSearchView = () => import('./views/SearchView').then((m) => ({ default: m.SearchView }));
const loadInfoPagesView = () => import('./views/InfoPagesView').then((m) => ({ default: m.InfoPagesView }));
const loadAdminSecurityGate = () => import('./views/admin/AdminSecurityGate').then((m) => ({ default: m.AdminSecurityGate }));
const loadAdminEnrollmentConfirmView = () =>
  import('./views/admin/AdminEnrollmentConfirmView').then((m) => ({ default: m.AdminEnrollmentConfirmView }));
const loadReferralEarnView = () => import('./views/ReferralEarnView').then((m) => ({ default: m.ReferralEarnView }));
const loadWalletView = () => import('./views/WalletView').then((m) => ({ default: m.WalletView }));
const loadWithdrawalRequestView = () => import('./views/WithdrawalRequestView').then((m) => ({ default: m.WithdrawalRequestView }));
const loadDailyStreakDetailView = () => import('./views/DailyStreakDetailView').then((m) => ({ default: m.DailyStreakDetailView }));
const loadProfileView = () => import('./views/ProfileView').then((m) => ({ default: m.ProfileView }));
const loadLearnCourseView = () => import('./views/LearnCourseView').then((m) => ({ default: m.LearnCourseView }));
const loadCourseExamsView = () => import('./views/CourseExamsView').then((m) => ({ default: m.CourseExamsView }));
const loadLearnSubjectView = () => import('./views/LearnSubjectView').then((m) => ({ default: m.LearnSubjectView }));
const loadLearnChapterView = () => import('./views/LearnChapterView').then((m) => ({ default: m.LearnChapterView }));
const loadQuizCourseView = () => import('./views/QuizCourseView').then((m) => ({ default: m.QuizCourseView }));
const loadManualEnrollmentModal = () =>
  import('./components/common/ManualEnrollmentModal').then((m) => ({ default: m.ManualEnrollmentModal }));
const loadNexoraAIFloatingButton = () =>
  import('./components/ai/NexoraAIFloatingButton').then((m) => ({ default: m.NexoraAIFloatingButton }));

let mainTabsPreloaded = false;
export function preloadMainTabChunks() {
  // In Vite dev preview, unbundled module imports trigger hundreds of HTTP requests
  // across the preview proxy; load tabs on demand in dev, preload only in production.
  if (import.meta.env.DEV || mainTabsPreloaded) return;
  mainTabsPreloaded = true;
  void loadCoursesView();
  if (!FEATURE_FLAGS.EBOOKS_COMING_SOON) {
    void loadEbooksView();
  }
  void loadLearnView();
  void loadQuizView();
  void loadPerformanceView();
  void loadAccountView();
}

const PRIMARY_SECONDARY_LOADERS: Array<() => Promise<unknown>> = [
  loadCourseDetailsView,
  loadLearnCourseView,
  loadCourseExamsView,
  loadLearnSubjectView,
  loadLearnChapterView,
  loadQuizCourseView,
  loadComboDetailsView,
  loadPlatformDetailsView,
  loadInstructorProfileView,
  loadNotificationsView,
  loadSearchView,
  loadProfileView,
  loadLiveClassesView,
  loadDailyStreakDetailView,
  loadWalletView,
  loadReferralEarnView,
  loadWithdrawalRequestView,
  loadInfoPagesView,
  loadManualEnrollmentModal,
  loadNexoraAIFloatingButton,
];

const HEAVY_SECONDARY_LOADERS: Array<() => Promise<unknown>> = [
  ...(FEATURE_FLAGS.EBOOKS_COMING_SOON ? [] : [loadEbookDetailsView]),
  loadClassView,
  loadSlideView,
];

let primarySecondaryPreloaded = false;
function preloadPrimarySecondaryChunks(): () => void {
  if (import.meta.env.DEV || primarySecondaryPreloaded) return () => {};
  primarySecondaryPreloaded = true;
  let cancelled = false;
  let cancelIdle: (() => void) | null = null;
  let timerId: number | null = null;
  let idx = 0;

  const runNextBatch = () => {
    if (cancelled || idx >= PRIMARY_SECONDARY_LOADERS.length) return;
    // Load 2 lightweight chunks per idle slice to keep rendering and scrolling at 60fps
    const batchEnd = Math.min(idx + 2, PRIMARY_SECONDARY_LOADERS.length);
    for (; idx < batchEnd; idx++) {
      void PRIMARY_SECONDARY_LOADERS[idx]().catch(() => {});
    }
    if (idx < PRIMARY_SECONDARY_LOADERS.length) {
      timerId = window.setTimeout(() => {
        if (!cancelled) {
          cancelIdle = scheduleIdleTask(runNextBatch, 1800);
        }
      }, 120);
    }
  };

  cancelIdle = scheduleIdleTask(runNextBatch, 1800);
  return () => {
    cancelled = true;
    if (timerId !== null) window.clearTimeout(timerId);
    cancelIdle?.();
    if (idx < PRIMARY_SECONDARY_LOADERS.length) {
      primarySecondaryPreloaded = false;
    }
  };
}

let heavySecondaryPreloaded = false;
function preloadHeavySecondaryChunks(): () => void {
  if (import.meta.env.DEV || heavySecondaryPreloaded || shouldAvoidHeavyPrefetch()) return () => {};
  heavySecondaryPreloaded = true;
  let cancelled = false;
  let cancelIdle: (() => void) | null = null;
  let timerId: number | null = null;
  let idx = 0;

  const runNext = () => {
    if (cancelled || idx >= HEAVY_SECONDARY_LOADERS.length) return;
    void HEAVY_SECONDARY_LOADERS[idx++]().catch(() => {});
    if (idx < HEAVY_SECONDARY_LOADERS.length) {
      timerId = window.setTimeout(() => {
        if (!cancelled) {
          cancelIdle = scheduleIdleTask(runNext, 2500);
        }
      }, 220);
    }
  };

  cancelIdle = scheduleIdleTask(runNext, 2500);
  return () => {
    cancelled = true;
    if (timerId !== null) window.clearTimeout(timerId);
    cancelIdle?.();
    if (idx < HEAVY_SECONDARY_LOADERS.length) {
      heavySecondaryPreloaded = false;
    }
  };
}

let adminChunkPreloaded = false;
function preloadAdminChunk(): void {
  if (import.meta.env.DEV || adminChunkPreloaded) return;
  adminChunkPreloaded = true;
  void loadAdminSecurityGate().catch(() => {
    adminChunkPreloaded = false;
  });
}

const CoursesView = lazy(loadCoursesView);
const EbooksView = lazy(loadEbooksView);
const EbookDetailsView = lazy(loadEbookDetailsView);
const CourseDetailsView = lazy(loadCourseDetailsView);
const ComboDetailsView = lazy(loadComboDetailsView);
const PlatformDetailsView = lazy(loadPlatformDetailsView);
const InstructorProfileView = lazy(loadInstructorProfileView);
const LearnView = lazy(loadLearnView);
const QuizView = lazy(loadQuizView);
const ClassView = lazy(loadClassView);
const SlideView = lazy(loadSlideView);
const LiveClassesView = lazy(loadLiveClassesView);
const PerformanceView = lazy(loadPerformanceView);
const AccountView = lazy(loadAccountView);
const NotificationsView = lazy(loadNotificationsView);
const SearchView = lazy(loadSearchView);
const InfoPagesView = lazy(loadInfoPagesView);
const AdminSecurityGate = lazy(loadAdminSecurityGate);
const AdminEnrollmentConfirmView = lazy(loadAdminEnrollmentConfirmView);
const ReferralEarnView = lazy(loadReferralEarnView);
const WalletView = lazy(loadWalletView);
const WithdrawalRequestView = lazy(loadWithdrawalRequestView);
const DailyStreakDetailView = lazy(loadDailyStreakDetailView);
const ProfileView = lazy(loadProfileView);
const LearnCourseView = lazy(loadLearnCourseView);
const CourseExamsView = lazy(loadCourseExamsView);
const LearnSubjectView = lazy(loadLearnSubjectView);
const LearnChapterView = lazy(loadLearnChapterView);
const QuizCourseView = lazy(loadQuizCourseView);
const ManualEnrollmentModal = lazy(loadManualEnrollmentModal);
const NexoraAIFloatingButton = lazy(loadNexoraAIFloatingButton);
const MandatoryUpdateScreen = lazy(() =>
  import('./components/update/MandatoryUpdateScreen').then((m) => ({ default: m.MandatoryUpdateScreen }))
);
const OptionalUpdateDialog = lazy(() =>
  import('./components/update/OptionalUpdateDialog').then((m) => ({ default: m.OptionalUpdateDialog }))
);

const ALL_MAIN_TABS: NavigationTab[] = ['home', 'courses', 'ebooks', 'learn', 'quiz', 'account'];

const AppContent: React.FC = () => {
  const {
    currentUser,
    currentView,
    activeTab,
    goBack,
    setActiveTab,
    viewHistory,
    confirmEnrollmentRequestId,
    navigateTo,
    showToast,
    hideBottomNavigation,
    enrollmentModalCourse,
    enrollmentModalCombo,
    openClassPlayer,
    openCourseDetails,
    openChapter,
    openQuiz,
    openLiveClass,
    openSlideById,
    markNotificationRead,
  } = useApp();
  const { resolvedTheme } = useTheme();
  const { language } = useLanguage();
  const lastBackPressTimeRef = useRef<number>(0);

  // Keep visited main tabs AND the main dashboard shell mounted across sub-views for instant 0ms switching & back navigation
  const [hasMountedMain, setHasMountedMain] = useState<boolean>(() => currentView === 'main');
  const [visitedTabs, setVisitedTabs] = useState<NavigationTab[]>(() => [activeTab]);
  const prevTabRef = useRef<NavigationTab>(activeTab);
  const prevViewRef = useRef<ScreenView>(currentView);
  const currentViewRef = useRef<ScreenView>(currentView);
  currentViewRef.current = currentView;
  const displayTabRef = useRef<NavigationTab>(activeTab);
  displayTabRef.current = activeTab;
  const tabScrollRef = useRef<Partial<Record<NavigationTab, number>>>({});
  const prewarmStartedRef = useRef<boolean>(false);
  const lastWindowScrollAtRef = useRef<number>(0);

  // Android APK Update System state
  const [appUpdateResult, setAppUpdateResult] = useState<AppUpdateCheckResponse | null>(null);
  const appUpdateResultRef = useRef<AppUpdateCheckResponse | null>(null);
  appUpdateResultRef.current = appUpdateResult;
  const [isRecheckingUpdate, setIsRecheckingUpdate] = useState(false);
  const [optionalDismissedVersion, setOptionalDismissedVersion] = useState<number | null>(null);

  const isNativeAndroidApk = isNativeAndroid();

  const runAppUpdateCheck = React.useCallback(async () => {
    if (!isNativeAndroid() || isFirebasePausedForReading()) return;
    setIsRecheckingUpdate(true);
    try {
      const res = await checkForAppUpdate();
      if (res.ok) {
        setAppUpdateResult(res);
      }
    } finally {
      setIsRecheckingUpdate(false);
    }
  }, []);

  const recheckInstalledOnResume = React.useCallback(async () => {
    if (!isNativeAndroid()) return;
    setIsRecheckingUpdate(true);
    try {
      const refreshed = await recheckInstalledVersionAgainstUpdate();
      if (refreshed && refreshed.ok) {
        setAppUpdateResult(refreshed);
      }
    } finally {
      setIsRecheckingUpdate(false);
    }
  }, []);

  // Check for Android APK updates once per native Android cold launch (at most 1 Firestore read),
  // and re-read ONLY native Android versionCode on app resume (0 Firestore reads).
  useEffect(() => {
    if (!isNativeAndroid()) {
      return;
    }

    let isDisposed = false;
    const startupTimer = window.setTimeout(() => {
      void runAppUpdateCheck();
    }, 650);

    const handleOnline = () => {
      if (!isDisposed && !appUpdateResultRef.current?.ok) {
        void recheckInstalledOnResume();
      }
    };
    window.addEventListener('online', handleOnline);

    let removeAppStateListener: (() => Promise<void>) | null = null;
    void CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive && !isDisposed) {
        void recheckInstalledOnResume();
      }
    })
      .then((handle) => {
        if (isDisposed) {
          void handle.remove();
        } else {
          removeAppStateListener = () => handle.remove();
        }
      })
      .catch(() => {
        // Ignore listener setup errors on unsupported WebView environments
      });

    return () => {
      isDisposed = true;
      window.clearTimeout(startupTimer);
      window.removeEventListener('online', handleOnline);
      if (removeAppStateListener) {
        void removeAppStateListener();
      }
    };
  }, [runAppUpdateCheck, recheckInstalledOnResume]);

  // Preload JS bundles immediately on app boot (during splash) so chunks are already cached before user interaction
  useEffect(() => {
    const timer = window.setTimeout(() => {
      preloadMainTabChunks();
    }, 120);
    return () => window.clearTimeout(timer);
  }, []);

  // Ensure clicked tab is added immediately without an artificial rAF stall
  useEffect(() => {
    if (!visitedTabs.includes(activeTab)) {
      setVisitedTabs((prev) => (prev.includes(activeTab) ? prev : [...prev, activeTab]));
    }
  }, [activeTab, visitedTabs]);

  // Keep main shell alive across sub-views; cleanly unmount and reset on logout ('welcome')
  useEffect(() => {
    if (currentView === 'main') {
      setHasMountedMain(true);
    } else if (currentView === 'welcome') {
      setHasMountedMain(false);
      setVisitedTabs(['home']);
      prewarmStartedRef.current = false;
      tabScrollRef.current = {};
    }
  }, [currentView]);

  // Background pre-mount remaining main tabs once main view settles & is not actively scrolling (production only)
  useEffect(() => {
    if (import.meta.env.DEV || !hasMountedMain || prewarmStartedRef.current) return;
    prewarmStartedRef.current = true;
    preloadMainTabChunks();

    let cancelled = false;
    const timers: number[] = [];
    const idleCancels: Array<() => void> = [];
    const remainingTabs = ALL_MAIN_TABS.filter((tab) => tab !== displayTabRef.current);

    const scheduleTabMount = (tab: NavigationTab, delayMs: number) => {
      const t = window.setTimeout(() => {
        if (cancelled) return;
        const cancelIdle = scheduleIdleTask(() => {
          if (cancelled) return;
          if (performance.now() - lastWindowScrollAtRef.current < 700) {
            scheduleTabMount(tab, 700);
            return;
          }
          startTransition(() => {
            setVisitedTabs((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
          });
        }, 1600);
        idleCancels.push(cancelIdle);
      }, delayMs);
      timers.push(t);
    };

    remainingTabs.forEach((tab, idx) => {
      scheduleTabMount(tab, 1500 + idx * 420);
    });

    return () => {
      cancelled = true;
      timers.forEach((t) => window.clearTimeout(t));
      idleCancels.forEach((c) => c());
    };
  }, [hasMountedMain]);

  // Staggered idle prefetching of secondary views after main dashboard settles so route navigation is instant
  useEffect(() => {
    if (!hasMountedMain) return;
    let cancelPrimary: (() => void) | null = null;
    let cancelHeavy: (() => void) | null = null;

    const primaryTimer = window.setTimeout(() => {
      cancelPrimary = preloadPrimarySecondaryChunks();
    }, 1200);

    const heavyTimer = window.setTimeout(() => {
      cancelHeavy = preloadHeavySecondaryChunks();
    }, 2400);

    return () => {
      window.clearTimeout(primaryTimer);
      window.clearTimeout(heavyTimer);
      cancelPrimary?.();
      cancelHeavy?.();
    };
  }, [hasMountedMain]);

  // Preload admin portal gate quietly for admin/super_admin/uploader accounts
  const isStaffUser = Boolean(
    currentUser &&
      (currentUser.role === 'admin' ||
        currentUser.role === 'super_admin' ||
        currentUser.adminRole === 'admin' ||
        currentUser.adminRole === 'super_admin' ||
        currentUser.uploaderRecord?.active)
  );
  useEffect(() => {
    if (!hasMountedMain || !isStaffUser) return;
    let cancelIdle: (() => void) | null = null;
    const timer = window.setTimeout(() => {
      cancelIdle = scheduleIdleTask(() => {
        preloadAdminChunk();
      }, 2000);
    }, 900);
    return () => {
      window.clearTimeout(timer);
      cancelIdle?.();
    };
  }, [hasMountedMain, isStaffUser]);

  const displayTab: NavigationTab = activeTab;

  const allMainTabsMounted = visitedTabs.length >= ALL_MAIN_TABS.length;

  // Stamp idle prewarm scroll timestamp only while background tabs are still mounting (zero scroll-frame DOM reads)
  useEffect(() => {
    if (allMainTabsMounted) return;
    const handleScroll = () => {
      lastWindowScrollAtRef.current = performance.now();
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [allMainTabsMounted]);

  useLayoutEffect(() => {
    const prevView = prevViewRef.current;
    const prevTab = prevTabRef.current;

    if (prevView !== currentView) {
      if (prevView === 'main') {
        tabScrollRef.current[prevTab] = window.scrollY || window.pageYOffset || 0;
      }
      prevViewRef.current = currentView;
      prevTabRef.current = displayTab;

      if (currentView === 'main') {
        const targetY = tabScrollRef.current[displayTab] ?? 0;
        window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
        resetScrollVelocityTracker();
        // Only trigger tab-enter animation when switching to a different tab (not returning to the same mounted tab)
        if (prevTab !== displayTab) {
          window.dispatchEvent(new CustomEvent('nexora-tab-enter', { detail: { tab: displayTab } }));
        }
      } else {
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        resetScrollVelocityTracker();
      }
      return;
    }

    if (currentView === 'main' && prevTab !== displayTab) {
      tabScrollRef.current[prevTab] = window.scrollY || window.pageYOffset || 0;
      prevTabRef.current = displayTab;
      const targetY = tabScrollRef.current[displayTab] ?? 0;
      window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
      resetScrollVelocityTracker();
      window.dispatchEvent(new CustomEvent('nexora-tab-enter', { detail: { tab: displayTab } }));
    }
  }, [displayTab, currentView]);

  // Safety handoff if app launches directly into a non-splash deep-link view
  useEffect(() => {
    if (currentView !== 'splash') {
      hideNativeSplash(200);
    }
  }, [currentView]);

  const lastAppliedFeatureDeepLinkRef = useRef<string | null>(null);
  const isPastSplashForDeepLink = currentView !== 'splash';

  // Route direct URLs, query parameters, and hash links for E-Books and AI Assistant
  useEffect(() => {
    if (!isPastSplashForDeepLink || currentView === 'welcome' || currentView === 'admin_panel') {
      return;
    }

    const applyFeatureDeepLink = () => {
      if (typeof window === 'undefined') return;
      const locKey = `${window.location.pathname}|${window.location.search}|${window.location.hash}`;
      if (lastAppliedFeatureDeepLinkRef.current === locKey) return;

      const feature = detectDirectFeatureDeepLink(window.location);
      if (!feature) return;

      lastAppliedFeatureDeepLinkRef.current = locKey;
      if (feature === 'ebooks') {
        setActiveTab('ebooks');
        if (currentViewRef.current !== 'main') {
          navigateTo('main');
        }
      } else if (feature === 'ai') {
        requestOpenAiAssistant();
      }
    };

    applyFeatureDeepLink();
    window.addEventListener('hashchange', applyFeatureDeepLink);
    window.addEventListener('popstate', applyFeatureDeepLink);
    return () => {
      window.removeEventListener('hashchange', applyFeatureDeepLink);
      window.removeEventListener('popstate', applyFeatureDeepLink);
    };
  }, [isPastSplashForDeepLink, currentView, setActiveTab, navigateTo]);

  const isPastSplash = currentView !== 'splash';
  const navActionsRef = useRef({
    openClassPlayer,
    openCourseDetails,
    openChapter,
    openQuiz,
    openLiveClass,
    openSlideById,
    markNotificationRead,
    setActiveTab,
    navigateTo,
    showToast,
  });
  navActionsRef.current = {
    openClassPlayer,
    openCourseDetails,
    openChapter,
    openQuiz,
    openLiveClass,
    openSlideById,
    markNotificationRead,
    setActiveTab,
    navigateTo,
    showToast,
  };

  // Initialize Android Native Notifications & Deep-Link Destination Routing after splash finishes
  useEffect(() => {
    if (!isPastSplash) return;

    const timer = window.setTimeout(() => {
      if (isFirebasePausedForReading()) return;
      initNativeNotifications({
        uid: currentUser?.uid,
        isReady: true,
        onNavigate: (destination) => {
          const { type, params } = destination;
          const actions = navActionsRef.current;
          console.log('[App DeepLink Route] Navigating to:', type, params);

          switch (type) {
            case 'slide':
              actions.openSlideById(params?.slideId, params?.classId, params?.courseId, params?.resourceUrl);
              break;
            case 'class':
              if (params?.classId) {
                actions.openClassPlayer(params.classId, params.courseId);
              }
              break;
            case 'chapter':
              if (params?.courseId && params?.chapterId) {
                actions.openChapter(params.courseId, params.chapterId);
              } else if (params?.courseId) {
                actions.openCourseDetails(params.courseId, params.chapterId);
              }
              break;
            case 'course':
              if (params?.courseId) {
                actions.openCourseDetails(params.courseId, params.chapterId);
              }
              break;
            case 'quiz':
              actions.openQuiz(params?.courseId, params?.chapterId, params?.quizId);
              break;
            case 'live':
              if (params?.liveId) {
                actions.openLiveClass(params.liveId);
              } else {
                actions.setActiveTab('home');
                actions.navigateTo('main');
              }
              break;
            case 'daily_streak':
              actions.navigateTo('daily_streak');
              break;
            case 'notifications':
            default:
              actions.navigateTo('notifications');
              break;
          }
        },
        onNotificationOpened: (id: string) => {
          navActionsRef.current.markNotificationRead(id);
        },
        onToast: (msg: string, type?: 'info' | 'success' | 'error' | 'warning') => {
          navActionsRef.current.showToast(msg, type || 'info');
        },
      }).catch((err) => {
        console.warn('[App] Native notification setup notice:', err);
      });
    }, 500);

    return () => window.clearTimeout(timer);
  }, [currentUser?.uid, isPastSplash]);

  // Sync Native Status Bar cleanly only when theme resolves/changes
  useEffect(() => {
    syncNativeStatusBar(resolvedTheme === 'dark');
  }, [resolvedTheme]);

  // Global modal scroll lock & viewport-fixed enforcement whenever any popup overlay is open
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    let rafId = 0;

    const runSync = () => {
      rafId = 0;
      const candidates = document.querySelectorAll('.fixed.inset-0');
      if (candidates.length === 0) {
        document.documentElement.classList.remove('nexora-modal-open');
        return;
      }

      let hasVisibleModal = false;
      for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i] as HTMLElement;
        if (
          el.id === 'nexora-splash-screen' ||
          el.hasAttribute('data-splash-screen') ||
          el.hasAttribute('data-ambient-layer')
        ) {
          continue;
        }
        if (el.getClientRects().length === 0) {
          continue;
        }
        const style = window.getComputedStyle(el);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.pointerEvents === 'none' ||
          style.opacity === '0'
        ) {
          continue;
        }
        hasVisibleModal = true;
        break;
      }
      document.documentElement.classList.toggle('nexora-modal-open', hasVisibleModal);
    };

    const scheduleSync = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(runSync);
      }
    };

    runSync();

    const observer = new MutationObserver((mutations) => {
      let relevant = false;
      const modalCurrentlyOpen = document.documentElement.classList.contains('nexora-modal-open');
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === 'childList') {
          if (modalCurrentlyOpen) {
            if (m.removedNodes.length > 0) {
              relevant = true;
              break;
            }
            continue;
          }
          for (let j = 0; j < m.addedNodes.length; j++) {
            const node = m.addedNodes[j];
            if (node.nodeType === 1) {
              const el = node as Element;
              if (el.hasAttribute?.('data-animated-view') || el.hasAttribute?.('data-animated-inner')) {
                continue;
              }
              if (
                (el.classList?.contains('fixed') && el.classList?.contains('inset-0')) ||
                el.getAttribute?.('role') === 'dialog' ||
                el.querySelector?.('.fixed.inset-0')
              ) {
                relevant = true;
                break;
              }
            }
          }
          if (relevant) break;
        } else if (m.type === 'attributes') {
          const el = m.target as Element;
          const isFixedBackdrop = el.classList?.contains('fixed') && el.classList?.contains('inset-0');
          if (isFixedBackdrop || (modalCurrentlyOpen && (el.getAttribute('aria-hidden') !== null || el.hasAttribute('hidden')))) {
            relevant = true;
            break;
          }
        }
      }
      if (relevant) {
        scheduleSync();
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'aria-hidden'],
    });
    window.addEventListener('resize', scheduleSync, { passive: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', scheduleSync);
      document.documentElement.classList.remove('nexora-modal-open');
    };
  }, []);

  // Keep latest back/exit logic in refs so native bridge listeners register ONCE without teardown on navigation
  const backHandlerRef = useRef<() => boolean>(() => false);
  const exitHandlerRef = useRef<() => void>(() => {});

  backHandlerRef.current = () => {
    // 1. Give priority to active overlays / modals / full-screen views
    if (executeTopBackHandler()) {
      return true;
    }

    // 2. If there is view history (> 1), go back to previous screen
    if (viewHistory.length > 1) {
      goBack();
      return true;
    }

    // 3. If inside any sub-screen, navigate back
    if (currentView !== 'main' && currentView !== 'welcome' && currentView !== 'splash') {
      goBack();
      return true;
    }

    // 4. If in main dashboard but not on home tab, switch to home tab first
    if (currentView === 'main' && activeTab !== 'home') {
      setActiveTab('home');
      return true;
    }

    // 5. At true Root Home screen: require double-tap back within 2s to exit
    const now = Date.now();
    if (now - lastBackPressTimeRef.current < 2000) {
      exitAndroidApp();
      return false;
    }
    lastBackPressTimeRef.current = now;
    showToast(
      language === 'bn' ? 'অ্যাপ বন্ধ করতে আবার ব্যাক চাপুন' : 'Press back again to exit app',
      'info'
    );
    return true;
  };

  exitHandlerRef.current = () => {
    const now = Date.now();
    if (now - lastBackPressTimeRef.current < 2000) {
      exitAndroidApp();
      return;
    }
    lastBackPressTimeRef.current = now;
    showToast(
      language === 'bn' ? 'অ্যাপ বন্ধ করতে আবার ব্যাক চাপুন' : 'Press back again to exit app',
      'info'
    );
  };

  // Register Android Native Back Button and Bridge once on mount
  useEffect(() => {
    const cleanup = initCapacitorBridge({
      isDark: resolvedTheme === 'dark',
      onBackButton: () => backHandlerRef.current(),
      onExitApp: () => exitHandlerRef.current(),
    });

    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Route Non-Main Views (unmounted cleanly on exit so video/PDF players free memory immediately)
  const renderSubView = () => {
    switch (currentView) {
      case 'splash':
        return <SplashScreen key="splash" />;

      case 'welcome':
        return <div key="welcome" className="animate-fade-in"><WelcomeLoginView /></div>;

      case 'course_details':
        return <div key="course_details" className="animate-fade-in"><CourseDetailsView /></div>;

      case 'ebook_details':
        return (
          <div key="ebook_details" className="animate-fade-in">
            {FEATURE_FLAGS.EBOOKS_COMING_SOON ? (
              <FeatureComingSoonView feature="ebooks" onBack={goBack} />
            ) : (
              <EbookDetailsView />
            )}
          </div>
        );

      case 'combo_details':
        return <div key="combo_details" className="animate-fade-in"><ComboDetailsView /></div>;

      case 'platform_details':
        return <div key="platform_details" className="animate-fade-in"><PlatformDetailsView /></div>;

      case 'instructor_profile':
        return <div key="instructor_profile" className="animate-fade-in"><InstructorProfileView /></div>;

      case 'class_player':
        return <div key="class_player" className="animate-fade-in"><ClassView /></div>;

      case 'slide_viewer':
        return <div key="slide_viewer" className="animate-fade-in"><SlideView /></div>;

      case 'notifications':
        return <div key="notifications" className="animate-fade-in"><NotificationsView /></div>;

      case 'search':
        return <div key="search" className="animate-fade-in"><SearchView /></div>;

      case 'about':
        return <div key="about" className="animate-fade-in"><InfoPagesView pageType="about" /></div>;

      case 'privacy':
        return <div key="privacy" className="animate-fade-in"><InfoPagesView pageType="privacy" /></div>;

      case 'terms':
        return <div key="terms" className="animate-fade-in"><InfoPagesView pageType="terms" /></div>;

      case 'admin_panel':
        return <div key="admin_panel" className="animate-fade-in"><AdminSecurityGate /></div>;

      case 'admin_confirm_enrollment':
        return (
          <div key="admin_confirm_enrollment" className="animate-fade-in">
            <AdminEnrollmentConfirmView
              requestId={confirmEnrollmentRequestId || ''}
              onBack={() => navigateTo('admin_panel')}
            />
          </div>
        );

      case 'refer_earn':
        return <div key="refer_earn" className="animate-fade-in"><ReferralEarnView /></div>;

      case 'wallet':
        return <div key="wallet" className="animate-fade-in"><WalletView /></div>;

      case 'withdraw':
        return <div key="withdraw" className="animate-fade-in"><WithdrawalRequestView /></div>;

      case 'live_classes':
        return <div key="live_classes" className="animate-fade-in"><LiveClassesView /></div>;

      case 'daily_streak':
        return <div key="daily_streak" className="animate-fade-in"><DailyStreakDetailView /></div>;

      case 'profile':
        return <div key="profile" className="animate-fade-in"><ProfileView /></div>;

      case 'learn_course':
        return <div key="learn_course" className="animate-fade-in"><LearnCourseView /></div>;

      case 'course_exams':
        return <div key="course_exams" className="animate-fade-in"><CourseExamsView /></div>;

      case 'learn_subject':
        return <div key="learn_subject" className="animate-fade-in"><LearnSubjectView /></div>;

      case 'learn_chapter':
        return <div key="learn_chapter" className="animate-fade-in"><LearnChapterView /></div>;

      case 'quiz_course':
        return <div key="quiz_course" className="animate-fade-in"><QuizCourseView /></div>;

      case 'main':
      default:
        return null;
    }
  };

  const keepMainMounted = (hasMountedMain || currentView === 'main') && currentView !== 'welcome';
  const showMainShell = currentView === 'main';
  const showBottomNav = currentView === 'main' && !hideBottomNavigation;

  const isMandatoryOrMaintenance =
    isNativeAndroidApk &&
    currentView !== 'splash' &&
    appUpdateResult?.ok === true &&
    Boolean(appUpdateResult.update) &&
    (appUpdateResult.action === 'mandatory' || appUpdateResult.action === 'maintenance');

  const showOptionalDialog =
    isNativeAndroidApk &&
    !isMandatoryOrMaintenance &&
    currentView === 'main' &&
    appUpdateResult?.ok === true &&
    appUpdateResult.action === 'optional' &&
    Boolean(appUpdateResult.update) &&
    optionalDismissedVersion !== appUpdateResult.update?.latestVersionCode &&
    !isOptionalUpdateDismissed(appUpdateResult.update?.latestVersionCode || 0);

  return (
    <div className="min-h-screen min-h-[100dvh] w-full text-[var(--text-primary)] antialiased selection:bg-[var(--btn-primary-bg)] selection:text-[var(--btn-primary-text)] bg-[var(--bg-main)] relative isolate flex flex-col">
      {/* Shared Global Ambient Lighting Layer (Neutral tonal canvas; element-level color-adaptive glows) */}
      <GlobalAmbientBackground />

      {/* Offline Connectivity Status Warning */}
      <OfflineBanner />

      {/* Persistent Main Dashboard Shell: stays mounted when visiting sub-views so Back is instant with 0 remounts */}
      {keepMainMounted && (
        <div
          aria-hidden={!showMainShell || undefined}
          className={
            showMainShell
              ? 'min-h-screen app-canvas flex flex-col justify-between transition-colors w-full relative overflow-x-clip'
              : 'hidden'
          }
        >
          {/* Sticky Header TopBar */}
          <TopBar />

          {/* Cached Tab Panes: isolated Suspense boundaries so one lazy tab never blanks the active view */}
          <main className={`flex-1 w-full mx-auto ${displayTab === 'ebooks' ? 'max-w-5xl' : 'max-w-2xl'}`}>
            {(visitedTabs.includes('home') || displayTab === 'home') && (
              <div data-tab-pane="home" className={displayTab === 'home' ? 'block animate-tab-enter' : 'hidden'}>
                <HomeView />
              </div>
            )}
            {(visitedTabs.includes('courses') || displayTab === 'courses') && (
              <div data-tab-pane="courses" className={displayTab === 'courses' ? 'block animate-tab-enter' : 'hidden'}>
                <Suspense fallback={null}>
                  <CoursesView />
                </Suspense>
              </div>
            )}
            {(visitedTabs.includes('ebooks') || displayTab === 'ebooks') && (
              <div data-tab-pane="ebooks" className={displayTab === 'ebooks' ? 'block animate-tab-enter' : 'hidden'}>
                {FEATURE_FLAGS.EBOOKS_COMING_SOON ? (
                  <FeatureComingSoonView feature="ebooks" onBack={() => setActiveTab('home')} />
                ) : (
                  <Suspense fallback={null}>
                    <EbooksView />
                  </Suspense>
                )}
              </div>
            )}
            {(visitedTabs.includes('learn') || displayTab === 'learn') && (
              <div data-tab-pane="learn" className={displayTab === 'learn' ? 'block animate-tab-enter' : 'hidden'}>
                <Suspense fallback={null}>
                  <LearnView />
                </Suspense>
              </div>
            )}
            {(visitedTabs.includes('quiz') || displayTab === 'quiz') && (
              <div data-tab-pane="quiz" className={displayTab === 'quiz' ? 'block animate-tab-enter' : 'hidden'}>
                <Suspense fallback={null}>
                  <QuizView />
                </Suspense>
              </div>
            )}
            {(visitedTabs.includes('performance') || displayTab === 'performance') && (
              <div data-tab-pane="performance" className={displayTab === 'performance' ? 'block animate-tab-enter' : 'hidden'}>
                <Suspense fallback={null}>
                  <PerformanceView />
                </Suspense>
              </div>
            )}
            {(visitedTabs.includes('account') || displayTab === 'account') && (
              <div data-tab-pane="account" className={displayTab === 'account' ? 'block animate-tab-enter' : 'hidden'}>
                <Suspense fallback={null}>
                  <AccountView />
                </Suspense>
              </div>
            )}
          </main>
        </div>
      )}

      {/* Active Sub-View Container (paired with startTransition so previous screen stays painted until ready) */}
      <Suspense fallback={null}>
        {renderSubView()}
      </Suspense>

      {/* Persistent Global Bottom Navigation Ribbon (kept mounted across sub-views so indicator never resets) */}
      {keepMainMounted && currentView !== 'splash' && (
        <div className={showBottomNav ? '' : 'hidden'} aria-hidden={!showBottomNav || undefined}>
          <BottomNavigation />
        </div>
      )}

      {/* Global Manual Enrollment Modal (only mount lazy chunk when requested) */}
      {(enrollmentModalCourse || enrollmentModalCombo) && (
        <Suspense fallback={null}>
          <ManualEnrollmentModal />
        </Suspense>
      )}

      {/* Floating Nexora AI Assistant Button (deferred past splash & welcome) */}
      {currentView !== 'splash' &&
        currentView !== 'welcome' &&
        currentView !== 'class_player' &&
        currentView !== 'admin_panel' &&
        !isMandatoryOrMaintenance && (
          <Suspense fallback={null}>
            <NexoraAIFloatingButton />
          </Suspense>
        )}

      {/* Mandatory Update / Maintenance Full-Screen Gate */}
      {isMandatoryOrMaintenance && appUpdateResult?.update && (
        <Suspense fallback={null}>
          <MandatoryUpdateScreen
            mode={appUpdateResult.action === 'maintenance' ? 'maintenance' : 'mandatory'}
            installedVersionName={appUpdateResult.installedVersionName || '1.0'}
            installedVersionCode={appUpdateResult.installedVersionCode}
            update={appUpdateResult.update}
            onRecheck={recheckInstalledOnResume}
            isRechecking={isRecheckingUpdate}
          />
        </Suspense>
      )}

      {/* Optional Update Dialog (Dismissible with Later for current session) */}
      {showOptionalDialog && appUpdateResult?.update && (
        <Suspense fallback={null}>
          <OptionalUpdateDialog
            installedVersionName={appUpdateResult.installedVersionName || '1.0'}
            installedVersionCode={appUpdateResult.installedVersionCode}
            update={appUpdateResult.update}
            onDismissLater={() => {
              const code = appUpdateResult.update?.latestVersionCode || 0;
              dismissOptionalUpdateForSession(code);
              setOptionalDismissedVersion(code);
            }}
          />
        </Suspense>
      )}

      {/* Toast Notification Container */}
      <Toast />
    </div>
  );
};

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  declare props: Readonly<{ children: React.ReactNode }>;
  declare state: Readonly<{ hasError: boolean }>;

  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[AppErrorBoundary] Recovered from runtime error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen min-h-[100dvh] w-full flex flex-col items-center justify-center px-6 text-center bg-[#F8FAFC] dark:bg-[#060A12] text-slate-900 dark:text-slate-100 relative isolate">
          <GlobalAmbientBackground variant="subtle" />
          <div className="max-w-sm w-full rounded-3xl glass-panel-solid p-6 shadow-lg space-y-4">
            <h2 className="text-lg font-bold">অ্যাপ রিলোড করা প্রয়োজন</h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              একটি সাময়িক ত্রুটির কারণে স্ক্রিন লোড হতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full h-11 rounded-xl btn-nexora-primary text-sm font-semibold transition-colors cursor-pointer"
            >
              পুনরায় চালু করুন
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  return (
    <AppErrorBoundary>
      <LanguageProvider>
        <ThemeProvider>
          <AppProvider>
            <AppContent />
          </AppProvider>
        </ThemeProvider>
      </LanguageProvider>
    </AppErrorBoundary>
  );
}

export default App;
