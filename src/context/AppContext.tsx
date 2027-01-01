import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef, startTransition } from 'react';
import { preloadCourseThumbnails } from '../lib/mediaUtils';
import {
  getCachedViewDataSync,
  hasCachedViewDataSync,
  setCachedViewData,
  clearAllUserViewCaches,
} from '../lib/appViewCache';
import { isFirebasePausedForReading, resetFirebaseReadingIsolation } from '../lib/firebaseReadingIsolation';
import { emitToast } from '../lib/toastStore';
import { clearPaidEbookPdfCacheForUser } from '../lib/ebookPdfCache';
import { clearPaidEbookDriveUrlsForUser } from '../lib/ebookLocalReaderService';
import {
  UserProfile,
  Course,
  Subject,
  ClassItem,
  SlideItem,
  LiveClassItem,
  NotificationItem,
  NavigationTab,
  ScreenView,
  CourseCategory,
  EnrollmentContactSettings,
  CourseAccessItem,
  UploaderRecord,
  ComboCourse,
  ComboEnrollment,
  CentralLibraryBundle,
  Ebook,
  PlatformRecord,
  PlatformInstructor,
} from '../types';
import {
  syncBrowserUrlForCatalogItem,
  clearCatalogParamsFromBrowserUrl,
  parseCourseOrComboDeepLink,
  savePendingCatalogDeepLink,
  readPendingCatalogDeepLink,
} from '../lib/courseShareLinks';
import {
  subscribeActiveCombos,
  subscribeAllCombos,
  subscribeStudentComboEnrollments
} from '../lib/comboService';
import {
  isAccessExpired,
  isAccessNotYetStarted,
  getAccessExpiryTimestamp,
  getRecordTimestamp,
} from '../lib/courseAccessService';
import {
  DEFAULT_ENROLLMENT_CONTACTS,
  subscribeEnrollmentContactSettings,
  saveEnrollmentContactSettings
} from '../lib/enrollmentContacts';
import {
  generateUniqueReferralCode,
  claimAndAssignUniqueReferralCode,
  findReferrerByCode
} from '../lib/referralService';
import { initFCMAndSaveToken, unregisterCurrentDeviceToken } from '../lib/notificationService';
import { unregisterNativeDeviceToken, triggerImmediateSystemNotification } from '../lib/nativeNotificationService';
import {
  buildDeviceNotificationPayload,
  selectNewDeviceNotificationsToFire,
  type DeviceNotifiableItem
} from '../lib/deviceNotificationHelper';
import { syncCourseSlidesAutoMcqApi } from '../lib/aiMcqJobService';
import {
  initialUser,
  mockCourses,
  mockLiveClasses,
  mockNotifications,
  initialCategories,
  starterSampleCourses,
  starterSampleLiveClasses
} from '../data/mockData';
import { auth, db, googleProvider, confirmFirestoreWrite, formatFirestoreErrorMessage } from '../lib/firebase';
import {
  sanitizeFirestoreData,
  buildSafeCourse,
  buildSafeCategory,
  calculatePublicEnrollment,
  sortSubjectsByOrder,
  sortChaptersByOrder,
  estimateFirestoreDocBytes,
  MAX_FIRESTORE_COURSE_BYTES,
} from '../lib/firestoreUtils';
import {
  buildAllCoursesChapterAlignmentPlan,
  buildCoursesChaptersFingerprint,
  hasUnalignedOrUnlinkedChapters,
  type AllCoursesChapterAlignmentPlan,
  type ChapterLibrarySnapshotLike,
} from '../lib/chapterOrderUtils';
import {
  fetchCentralLibrary,
  invalidateCentralLibraryCache,
} from '../lib/centralLibraryService';
import {
  resolveCourseLibraryId,
  resolveCourseWithCentralLibrary,
} from '../lib/centralLibraryResolver';
import {
  normalizeCategory,
  sortCategories,
  validateCategoryInput,
  buildCategoryRenameSyncPatches,
  buildDeleteCategoryCoursePatches,
  buildDeleteDivisionCoursePatches,
  buildMissingHomepageCategories,
  buildRemoveLegacyClass910Plan,
  getDeleteCategoryImpact,
  type CategoryDeleteResolution,
  type DivisionDeleteResolution,
} from '../lib/categoryService';
import {
  canDeleteInstructor,
  canDeletePlatform,
  dedupeValidInstructorIds,
  generateInstructorId,
  generatePlatformId,
  normalizePlatformInstructor,
  normalizePlatformRecord,
  validateCoursePlatformSelection,
  validateInstructorInput,
  validatePlatformInput,
} from '../lib/platformService';
import {
  findClassMetadata,
  findSlideMetadata,
  buildClassProgressDocId,
  buildSlideProgressDocId,
  getLocalStudentProgress,
  updateLocalProgressItem,
  subscribeStudentProgress,
  persistProgressItemToFirestore,
  migrateLegacyProgressIfNeeded,
  type StudentProgressItem,
} from '../lib/progressService';
import { isNativeAndroid, nativeGoogleSignIn, nativeGoogleSignOut } from '../lib/capacitor';
import { executeTopBackHandler } from '../lib/backHandler';
import {
  UserSession,
  getOrCreateSessionId,
  registerOrValidateSession,
  subscribeUserSessions,
  revokeUserSession,
  updateSessionHeartbeat,
  subscribeCurrentSessionWatcher,
  DeviceLimitReachedError,
} from '../lib/sessionService';
import {
  normalizeEmail,
  generateCanonicalAccountNumber,
  generateCanonicalRollNumber,
  generateCanonicalRegistrationNumber,
  isValidOmrRollNumber,
  isValidOmrRegistrationNumber,
  isSuperAdminEmail,
} from '../lib/studentIdentity';
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signInWithCredential,
  GoogleAuthProvider,
  getRedirectResult,
  signOut,
  updateProfile,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  EmailAuthProvider,
  linkWithCredential,
  linkWithPopup,
  reauthenticateWithCredential,
  unlink,
  type AuthCredential,
  User as FirebaseUser
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  onSnapshot,
  getDocs,
  query,
  where,
  limit,
  serverTimestamp,
  Timestamp,
  writeBatch
} from 'firebase/firestore';

interface ToastState {
  id: string;
  text: string;
  type: 'success' | 'info' | 'error' | 'warning';
}

export interface AuthCredentialConflict {
  email: string;
  pendingCredential: AuthCredential | null;
}

export interface ConflictResolutionResult {
  user: FirebaseUser;
  linked: boolean;
  alreadyLinkedToOther?: boolean;
  linkErrorCode?: string;
}

export interface SplitRecoveryResult {
  success: boolean;
  canonicalUid: string;
  unlinkedDuplicateUid?: string;
  googleLinked: boolean;
  needsGooglePopupVerifyClick?: boolean;
  needsGoogleReconnectClick?: boolean;
  errorCode?: string;
}

interface AppContextType {
  currentUser: UserProfile | null;
  isAdmin: boolean;
  courses: Course[];
  comboCourses: ComboCourse[];
  comboEnrollments: ComboEnrollment[];
  categories: CourseCategory[];
  platforms: PlatformRecord[];
  instructors: PlatformInstructor[];
  liveClasses: LiveClassItem[];
  notifications: NotificationItem[];
  activeTab: NavigationTab;
  currentView: ScreenView;
  viewHistory: ScreenView[];
  hideBottomNavigation: boolean;
  setHideBottomNavigation: (hide: boolean) => void;
  selectedCourse: Course | null;
  selectedSubject: Subject | null;
  selectedLearnSubjectId: string | null;
  selectedLearnChapterId: string | null;
  selectedClass: ClassItem | null;
  selectedSlide: SlideItem | null;
  selectedLiveClass: LiveClassItem | null;
  enrollmentModalCourse: Course | null;
  enrollmentModalCombo: ComboCourse | null;
  isOnline: boolean;
  toast: ToastState | null;
  authLoading: boolean;
  authInitializing: boolean;

  // Auth Actions
  loginWithGoogle: () => Promise<FirebaseUser | null>;
  loginWithEmail: (email: string, password: string) => Promise<FirebaseUser | null>;
  registerWithEmail: (email: string, password: string, name?: string) => Promise<FirebaseUser | null>;
  pendingAuthConflict: AuthCredentialConflict | null;
  clearPendingAuthConflict: () => void;
  resolveCredentialConflictWithEmail: (
    email: string,
    password: string,
    pendingCredential?: AuthCredential | null,
    options?: { stayOnCurrentView?: boolean }
  ) => Promise<ConflictResolutionResult>;
  recoverSplitGoogleToEmailAccount: (params: {
    email: string;
    password: string;
    stayOnCurrentView?: boolean;
  }) => Promise<SplitRecoveryResult>;
  linkEmailPasswordToAccount: (email: string, password: string) => Promise<boolean>;
  linkGoogleAccount: () => Promise<boolean>;
  resetPasswordEmail: (email: string) => Promise<void>;
  logoutUser: () => Promise<void>;
  activeSessions: UserSession[];
  currentSessionId: string;
  revokeSession: (sessionId: string, reason?: string) => Promise<void>;

  // Admin & Content Actions
  createCourse?: (course: Partial<Course>) => Promise<boolean>;
  updateCourse?: (courseId: string, course: Partial<Course>) => Promise<boolean>;
  deleteCourse?: (courseId: string) => Promise<boolean>;
  createCategory?: (categoryData: Partial<CourseCategory>) => Promise<CourseCategory | null>;
  updateCategory?: (categoryId: string, categoryData: Partial<CourseCategory>) => Promise<boolean>;
  deleteCategory?: (categoryId: string) => Promise<boolean>;
  deleteCategorySafely?: (categoryId: string, resolution?: CategoryDeleteResolution | null) => Promise<{ ok: boolean; error?: string; updatedCoursesCount?: number }>;
  deleteDivisionSafely?: (categoryId: string, divisionId: string, resolution?: DivisionDeleteResolution | null) => Promise<{ ok: boolean; error?: string; updatedCoursesCount?: number }>;
  syncHomepageCategoriesToFirestore?: () => Promise<{ ok: boolean; addedCount?: number; error?: string }>;
  removeLegacyClass910CategoryFromFirestore?: () => Promise<{ ok: boolean; removedCategoriesCount?: number; updatedCoursesCount?: number; error?: string }>;
  alignAllCoursesChaptersWithLibrary?: (options?: { silent?: boolean; libraryData?: ChapterLibrarySnapshotLike }) => Promise<{ ok: boolean; updatedCoursesCount?: number; updatedChaptersCount?: number; error?: string }>;
  centralLibrariesById: Record<string, CentralLibraryBundle | null>;
  centralLibraryLoadingIds: Record<string, boolean>;
  loadCentralLibraryForCourse: (
    course: Course | null | undefined,
    options?: { forceRefresh?: boolean }
  ) => Promise<CentralLibraryBundle | null>;
  invalidateCentralLibrary: (libraryId?: string | null) => void;
  deleteLiveClass?: (liveId: string) => Promise<boolean>;
  seedStarterDataToFirebase?: () => Promise<boolean>;
  createPlatform: (data: { name: string; thumbnailUrl?: string; isActive?: boolean }) => Promise<PlatformRecord | null>;
  updatePlatform: (platformId: string, data: { name: string; thumbnailUrl?: string; isActive?: boolean }) => Promise<boolean>;
  togglePlatformStatus: (platformId: string, isActive: boolean) => Promise<boolean>;
  deletePlatform: (platformId: string) => Promise<{ ok: boolean; error?: string }>;
  createInstructor: (data: { platformId: string; name: string; designation: string; photoUrl?: string; isActive?: boolean }) => Promise<PlatformInstructor | null>;
  updateInstructor: (instructorId: string, data: { platformId?: string; name: string; designation: string; photoUrl?: string; isActive?: boolean }) => Promise<boolean>;
  toggleInstructorStatus: (instructorId: string, isActive: boolean) => Promise<boolean>;
  deleteInstructor: (instructorId: string) => Promise<{ ok: boolean; error?: string }>;
  lastMutationError?: string | null;
  clearLastMutationError?: () => void;

  // General Actions
  showToast: (text: string, type?: 'success' | 'info' | 'error' | 'warning') => void;
  setActiveTab: (tab: NavigationTab) => void;
  requestedCoursesCategory: { categoryId: string; nonce: number } | null;
  openCoursesByCategory: (categoryId: string) => void;
  clearRequestedCoursesCategory: (nonce: number) => void;
  navigateTo: (view: ScreenView, payload?: any) => void;
  goBack: () => void;
  openCourseDetails: (courseId: string) => void;
  selectedPlatformId: string | null;
  selectedInstructorId: string | null;
  openPlatformDetails: (platformId: string) => void;
  openInstructorProfile: (instructorId: string) => void;
  selectedEbookId: string | null;
  selectedEbookSnapshot: Ebook | null;
  ebookDetailsPreviewMode: boolean;
  ebookDetailsAutoFullscreen: boolean;
  openEbookDetails: (ebookId: string, options?: { preview?: boolean; ebook?: Ebook; fullscreen?: boolean }) => void;
  accountSubTab: 'profile' | 'performance';
  setAccountSubTab: (subTab: 'profile' | 'performance') => void;
  openAccountPerformance: () => void;
  openLearnCourse: (courseId: string) => void;
  openCourseExams: (courseId: string) => void;
  openLearnSubject: (subjectId: string, courseId?: string) => void;
  openLearnChapter: (chapterId: string, subjectId?: string, courseId?: string) => void;
  openQuizCourse: (courseId: string) => void;
  openClassPlayer: (classId: string, courseId?: string) => void;
  openSlideViewer: (slide: SlideItem, classItem?: ClassItem) => void;
  openLiveClass: (liveId: string) => void;
  openComboDetails: (combo: ComboCourse) => void;
  selectedCombo: ComboCourse | null;
  openEnrollmentModal: (course: Course) => void;
  closeEnrollmentModal: () => void;
  openComboEnrollmentModal: (combo: ComboCourse) => void;
  closeComboEnrollmentModal: () => void;
  courseEnrollmentCounts: Record<string, number>;
  getCourseEnrollmentCount: (courseId: string, forAdmin?: boolean, courseObj?: Course) => number;
  getCourseRealEnrollmentCount: (courseId: string, courseObj?: Course) => number;
  toggleCompleteClass: (classId: string, courseId?: string, chapterId?: string) => void;
  toggleCompleteSlide: (slideId: string, courseId?: string, chapterId?: string, classId?: string) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  markNotificationAsRead: (id: string) => void;
  markAllNotificationsAsRead: () => void;
  openSlideById: (slideId?: string, classId?: string, courseId?: string, resourceUrl?: string) => void;
  getOverallStats: () => {
    totalEnrolled: number;
    totalCompletedClasses: number;
    totalAvailableClasses: number;
    overallPercentage: number;
    totalHoursStudied: number;
  };
  enrollmentContacts: EnrollmentContactSettings;
  updateEnrollmentContacts: (settings: {
    telegramUsername?: string;
    telegramDisplayName?: string;
    whatsappNumber?: string;
    whatsappDisplayName?: string;
  }) => Promise<boolean>;
  confirmEnrollmentRequestId: string | null;
  openEnrollmentConfirmation: (requestId: string) => void;
  openQuiz: (courseId?: string, chapterId?: string, quizId?: string) => void;
  openChapter: (courseId: string, chapterId: string) => void;
  selectedChapterTargetId: string | null;
  selectedQuizTarget: { courseId?: string; chapterId?: string; quizId?: string } | null;
  clearChapterTarget: () => void;
  clearQuizTarget: () => void;
  isCourseAccessExpired: (courseId: string) => boolean;
  getCourseAccessRecord: (courseId: string) => CourseAccessItem | null;
  hasActiveCourseAccess: (courseId: string) => boolean;
  isCourseAccessLoading: boolean;
  updateCurrentUserProfile: (patch: Partial<UserProfile>) => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);


export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Check if initial splash has been shown in current session
  const [currentView, setCurrentView] = useState<ScreenView>('splash');
  const [viewHistory, setViewHistory] = useState<ScreenView[]>(['splash']);
  const [activeTab, setActiveTabState] = useState<NavigationTab>('home');
  const [requestedCoursesCategory, setRequestedCoursesCategory] = useState<{
    categoryId: string;
    nonce: number;
  } | null>(null);
  const coursesCategoryReqNonceRef = useRef<number>(0);
  const [hideBottomNavigation, setHideBottomNavigation] = useState<boolean>(false);
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authInitializing, setAuthInitializing] = useState<boolean>(true);
  
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [activeSessions, setActiveSessions] = useState<UserSession[]>([]);
  const currentSessionId = getOrCreateSessionId();
  const [courses, setCourses] = useState<Course[]>(() => getCachedViewDataSync<Course[]>('pub:courses') ?? []);
  const [coursesLoaded, setCoursesLoaded] = useState<boolean>(() => hasCachedViewDataSync('pub:courses'));
  const [comboCourses, setComboCourses] = useState<ComboCourse[]>(
    () => getCachedViewDataSync<ComboCourse[]>('pub:comboCourses') ?? []
  );
  const [comboEnrollments, setComboEnrollments] = useState<ComboEnrollment[]>([]);
  const [categories, setCategories] = useState<CourseCategory[]>(
    () => getCachedViewDataSync<CourseCategory[]>('pub:categories') ?? []
  );
  const [platforms, setPlatforms] = useState<PlatformRecord[]>(
    () => getCachedViewDataSync<PlatformRecord[]>('pub:platforms') ?? []
  );
  const [instructors, setInstructors] = useState<PlatformInstructor[]>(
    () => getCachedViewDataSync<PlatformInstructor[]>('pub:instructors') ?? []
  );
  const [liveClasses, setLiveClasses] = useState<LiveClassItem[]>(
    () => getCachedViewDataSync<LiveClassItem[]>('pub:liveClasses') ?? []
  );
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [selectedPlatformId, setSelectedPlatformId] = useState<string | null>(null);
  const [selectedInstructorId, setSelectedInstructorId] = useState<string | null>(null);
  const selectedCourseIdRef = useRef<string | null>(null);
  const selectedPlatformIdRef = useRef<string | null>(null);
  const selectedInstructorIdRef = useRef<string | null>(null);
  selectedCourseIdRef.current = selectedCourseId;
  selectedPlatformIdRef.current = selectedPlatformId;
  selectedInstructorIdRef.current = selectedInstructorId;
  const navSnapshotStackRef = useRef<Array<{
    view: ScreenView;
    courseId: string | null;
    platformId: string | null;
    instructorId: string | null;
  }>>([{ view: 'splash', courseId: null, platformId: null, instructorId: null }]);
  const [selectedEbookId, setSelectedEbookId] = useState<string | null>(null);
  const [selectedEbookSnapshot, setSelectedEbookSnapshot] = useState<Ebook | null>(null);
  const [ebookDetailsPreviewMode, setEbookDetailsPreviewMode] = useState<boolean>(false);
  const [ebookDetailsAutoFullscreen, setEbookDetailsAutoFullscreen] = useState<boolean>(false);
  const [accountSubTab, setAccountSubTab] = useState<'profile' | 'performance'>('profile');
  const [selectedCombo, setSelectedCombo] = useState<ComboCourse | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedLearnSubjectId, setSelectedLearnSubjectId] = useState<string | null>(null);
  const [selectedLearnChapterId, setSelectedLearnChapterId] = useState<string | null>(null);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [selectedSlide, setSelectedSlide] = useState<SlideItem | null>(null);
  const [selectedLiveClass, setSelectedLiveClass] = useState<LiveClassItem | null>(null);
  const [enrollmentModalCourse, setEnrollmentModalCourse] = useState<Course | null>(null);
  const [enrollmentModalCombo, setEnrollmentModalCombo] = useState<ComboCourse | null>(null);
  const [courseEnrollmentCounts, setCourseEnrollmentCounts] = useState<Record<string, number>>({});
  const [enrollmentContacts, setEnrollmentContacts] = useState<EnrollmentContactSettings>(
    () => getCachedViewDataSync<EnrollmentContactSettings>('pub:enrollmentContacts') ?? DEFAULT_ENROLLMENT_CONTACTS
  );
  const [confirmEnrollmentRequestId, setConfirmEnrollmentRequestId] = useState<string | null>(null);
  const [myCourseAccessRecords, setMyCourseAccessRecords] = useState<Record<string, CourseAccessItem>>({});
  const [isCourseAccessLoading, setIsCourseAccessLoading] = useState<boolean>(() =>
    Boolean(auth.currentUser?.uid && !hasCachedViewDataSync(`u:${auth.currentUser.uid}:courseAccess`))
  );

  const [pendingAuthConflict, setPendingAuthConflict] = useState<AuthCredentialConflict | null>(null);
  const [holdWelcomeRedirect, setHoldWelcomeRedirect] = useState<boolean>(false);
  const holdWelcomeRedirectRef = useRef<boolean>(false);
  holdWelcomeRedirectRef.current = holdWelcomeRedirect;
  const clearPendingAuthConflict = useCallback(() => {
    setPendingAuthConflict(null);
    setHoldWelcomeRedirect(false);
  }, []);

  const [lastMutationError, setLastMutationError] = useState<string | null>(null);
  const clearLastMutationError = useCallback(() => {
    setLastMutationError(null);
  }, []);

  const [centralLibrariesById, setCentralLibrariesById] = useState<
    Record<string, CentralLibraryBundle | null>
  >({});
  const [centralLibraryLoadingIds, setCentralLibraryLoadingIds] = useState<
    Record<string, boolean>
  >({});
  const centralLibrariesRef = useRef<Record<string, CentralLibraryBundle | null>>({});
  centralLibrariesRef.current = centralLibrariesById;

  const manualAuthInProgressRef = useRef<boolean>(false);
  const deferMainNavigationRef = useRef<boolean>(false);
  const pendingLogoutRef = useRef<Promise<void> | null>(null);
  const prevAuthUidRef = useRef<string | null>(auth.currentUser?.uid || null);
  const currentViewRef = useRef<ScreenView>(currentView);
  currentViewRef.current = currentView;

  const withAuthTimeout = <T,>(promise: Promise<T>, ms: number, timeoutCode = 'AUTH_OP_TIMEOUT'): Promise<T> => {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(timeoutCode)), ms);
      promise
        .then((res) => {
          clearTimeout(timer);
          resolve(res);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  };

  // Check URL query parameters for enrollment confirmation link (e.g. ?confirm_enrollment=req_xxx)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const reqId = params.get('confirm_enrollment') || params.get('enrollment_request');
        if (reqId) {
          setConfirmEnrollmentRequestId(reqId);
          setCurrentView('admin_confirm_enrollment');
          setViewHistory(['main', 'admin_confirm_enrollment']);
        }
      } catch (err) {
        console.warn('[URL SearchParams check notice]:', err);
      }
    }
  }, []);

  // Sync real-time enrollment contact settings from Firestore
  useEffect(() => {
    const unsubContacts = subscribeEnrollmentContactSettings((contacts) => {
      setEnrollmentContacts(contacts);
      setCachedViewData('pub:enrollmentContacts', contacts);
    });
    return () => unsubContacts();
  }, []);

  const toast: ToastState | null = null;
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);

  // Network listener
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      showToast('ইন্টারনেট সংযোগ চালু হয়েছে', 'success');
    };
    const handleOffline = () => {
      setIsOnline(false);
      showToast("You're offline. Please check your internet connection.", 'error');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Helper to format timestamps for client state
  const formatTimestamp = (val: any): string => {
    if (!val) return new Date().toISOString();
    if (typeof val === 'string') return val;
    if (val?.toDate && typeof val.toDate === 'function') {
      return val.toDate().toISOString();
    }
    return new Date().toISOString();
  };

const SOLE_SUPER_ADMIN_EMAIL = 'raufurrahimssc2027@gmail.com';
const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  SOLE_SUPER_ADMIN_EMAIL,
  'eduvexeducation01@gmail.com',
]);
let legacyAdminPurgeAttempted = false;

// Helper to check sole Super Admin bootstrap email
const isBootstrappedSuperAdminEmail = (email?: string | null): boolean => {
  if (!email) return false;
  return email.toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL;
};

// Helper to check any bootstrapped admin email matching firestore.rules & server rolePermissions.ts
const isBootstrappedAdminEmail = (email?: string | null): boolean => {
  if (!email) return false;
  return BOOTSTRAPPED_ADMIN_EMAILS.has(email.toLowerCase().trim());
};

// Automatically clean up pre-existing/legacy admins when the sole Super Admin signs in
const purgeLegacyAdminsAsSuperAdmin = async (superUid: string) => {
  if (legacyAdminPurgeAttempted) return;
  legacyAdminPurgeAttempted = true;
  try {
    const adminsSnap = await getDocs(collection(db, 'admins'));
    const uidsToDemote = new Set<string>();
    const deletePromises: Promise<void>[] = [];

    adminsSnap.forEach((docSnap) => {
      const data = docSnap.data() || {};
      const email = (data.email || '').toLowerCase().trim();
      const targetUid = data.uid || docSnap.id;
      const isSoleSuper = email === SOLE_SUPER_ADMIN_EMAIL;
      const isBootstrappedAdmin = BOOTSTRAPPED_ADMIN_EMAILS.has(email);
      const isDelegatedBySoleSuper = data.role === 'admin' && normalizeEmail(data.grantedBy) === SOLE_SUPER_ADMIN_EMAIL;

      if (!isSoleSuper && !isBootstrappedAdmin && !isDelegatedBySoleSuper) {
        deletePromises.push(deleteDoc(doc(db, 'admins', docSnap.id)).catch(() => {}));
        if (targetUid && targetUid !== superUid && !targetUid.startsWith('super_')) {
          uidsToDemote.add(targetUid);
        }
      }
    });

    // Also demote any /users/{uid} docs still marked role: 'admin' or 'super_admin' that aren't authorized
    const usersAdminSnap = await getDocs(
      query(collection(db, 'users'), where('role', 'in', ['admin', 'super_admin']))
    );
    const authorizedAdminUids = new Set<string>();
    adminsSnap.forEach((docSnap) => {
      const data = docSnap.data() || {};
      const email = (data.email || '').toLowerCase().trim();
      if (
        email === SOLE_SUPER_ADMIN_EMAIL ||
        BOOTSTRAPPED_ADMIN_EMAILS.has(email) ||
        (data.active === true && data.role === 'admin' && normalizeEmail(data.grantedBy) === SOLE_SUPER_ADMIN_EMAIL)
      ) {
        authorizedAdminUids.add(data.uid || docSnap.id);
      }
    });

    usersAdminSnap.forEach((userDoc) => {
      const uData = userDoc.data() || {};
      const uEmail = (uData.email || '').toLowerCase().trim();
      if (uEmail !== SOLE_SUPER_ADMIN_EMAIL && !authorizedAdminUids.has(userDoc.id)) {
        uidsToDemote.add(userDoc.id);
      }
    });

    await Promise.all(deletePromises);
    await Promise.all(
      Array.from(uidsToDemote).map((uid) =>
        updateDoc(doc(db, 'users', uid), {
          role: 'student',
          updatedAt: serverTimestamp(),
        }).catch(() => {})
      )
    );
  } catch (err) {
    console.warn('[Admin Purge] Cleanup notice:', err);
  }
};

// Authoritative admin resolution from Firestore /admins collection
const resolveUserAdminStatus = async (
  fbUser: FirebaseUser
): Promise<{ isAdmin: boolean; adminRole?: 'admin' | 'super_admin' }> => {
  if (!fbUser || !fbUser.uid) {
    return { isAdmin: false, adminRole: undefined };
  }

  const userEmail = (fbUser.email || '').toLowerCase().trim();
  if (!userEmail) {
    return { isAdmin: false, adminRole: undefined };
  }

  // Check if email is verified or user authenticated via Google provider
  const isGoogleAuth = fbUser.providerData.some((p) => p.providerId === 'google.com');
  const isVerifiedOrGoogle = fbUser.emailVerified || isGoogleAuth;

  // 0. Bootstrap Super Admin check exclusively for SOLE_SUPER_ADMIN_EMAIL
  if (isBootstrappedSuperAdminEmail(userEmail)) {
    const bootstrapRef = doc(db, 'admins', fbUser.uid);
    setDoc(
      bootstrapRef,
      {
        id: fbUser.uid,
        uid: fbUser.uid,
        email: userEmail,
        name: fbUser.displayName || 'Primary Super Admin',
        photoURL: fbUser.photoURL || '',
        role: 'super_admin',
        active: true,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    )
      .then(() => {
        purgeLegacyAdminsAsSuperAdmin(fbUser.uid);
      })
      .catch(() => {});

    return {
      isAdmin: true,
      adminRole: 'super_admin',
    };
  }

  // 0b. Bootstrapped Admin check (matches firestore.rules isBootstrappedAdmin() & server rolePermissions.ts)
  if (isBootstrappedAdminEmail(userEmail) && isVerifiedOrGoogle) {
    return {
      isAdmin: true,
      adminRole: 'admin',
    };
  }

  try {
    // 1. Authoritative check: Check direct document in /admins/{uid} in Firestore (preferring server truth)
    const adminDocRef = doc(db, 'admins', fbUser.uid);
    let adminDocSnap;
    try {
      adminDocSnap = await withAuthTimeout(getDocFromServer(adminDocRef), 3500, 'ADMIN_DOC_TIMEOUT');
    } catch {
      try {
        adminDocSnap = await withAuthTimeout(getDoc(adminDocRef), 2200, 'ADMIN_DOC_TIMEOUT');
      } catch {
        try {
          adminDocSnap = await getDocFromCache(adminDocRef);
        } catch {
          // Cache miss or offline
        }
      }
    }

    if (adminDocSnap && adminDocSnap.exists()) {
      const data = adminDocSnap.data();
      // Only delegated 'admin' explicitly granted by the sole Super Admin is recognized
      if (data.active === true && data.role === 'admin' && normalizeEmail(data.grantedBy) === SOLE_SUPER_ADMIN_EMAIL) {
        return {
          isAdmin: true,
          adminRole: 'admin',
        };
      } else {
        return {
          isAdmin: false,
          adminRole: undefined,
        };
      }
    }

    // 2. Check if a delegated admin was invited by email by the sole Super Admin and claim /admins/{uid}
    if (isVerifiedOrGoogle) {
      try {
        const q = query(collection(db, 'admins'), where('email', '==', userEmail));
        const emailQuerySnap = await withAuthTimeout(getDocs(q), 3500, 'ADMIN_QUERY_TIMEOUT');
        if (!emailQuerySnap.empty) {
          const foundDoc =
            emailQuerySnap.docs.find((d) => {
              const fd = d.data();
              return fd.active === true && fd.role === 'admin' && normalizeEmail(fd.grantedBy) === SOLE_SUPER_ADMIN_EMAIL;
            }) || emailQuerySnap.docs[0];
          const foundData = foundDoc.data();
          if (
            foundData.active === true &&
            foundData.role === 'admin' &&
            normalizeEmail(foundData.grantedBy) === SOLE_SUPER_ADMIN_EMAIL
          ) {
            // Claim /admins/{uid} so Firestore Security Rules (isAuthorizedDelegatedAdmin) & backend routes succeed
            if (foundDoc.id !== fbUser.uid) {
              try {
                await setDoc(adminDocRef, {
                  id: fbUser.uid,
                  uid: fbUser.uid,
                  email: userEmail,
                  name: foundData.name || fbUser.displayName || 'Admin',
                  photoURL: foundData.photoURL || fbUser.photoURL || '',
                  role: 'admin',
                  grantedBy: SOLE_SUPER_ADMIN_EMAIL,
                  active: true,
                  inviteDocId: foundDoc.id,
                  createdBy: SOLE_SUPER_ADMIN_EMAIL,
                  updatedAt: serverTimestamp(),
                });
                await confirmFirestoreWrite({ timeoutMs: 6000 });
                // Sync users/{uid}.role to 'admin' now that /admins/{uid} satisfies isAdmin() in firestore.rules
                updateDoc(doc(db, 'users', fbUser.uid), {
                  role: 'admin',
                  updatedAt: serverTimestamp(),
                }).catch(() => {});
              } catch (claimErr) {
                console.warn('[Admin Resolver] Could not claim /admins/{uid} doc:', claimErr);
              }
            }
            return {
              isAdmin: true,
              adminRole: 'admin',
            };
          } else {
            return {
              isAdmin: false,
              adminRole: undefined,
            };
          }
        }
      } catch (queryErr) {
        console.warn('[Admin Resolver] Email query notice:', queryErr);
      }
    }

    // 3. Regular student account
    return {
      isAdmin: false,
      adminRole: undefined,
    };
  } catch (err: any) {
    console.warn('[Admin Resolver] Notice resolving admin status:', err?.message || err);
    return { isAdmin: false, adminRole: undefined };
  }
};

  // Helper to ensure user profile exists in Firestore with strict RBAC
  const ensureUserProfileInFirestore = async (
    fbUser: FirebaseUser,
    customName?: string,
    referralCodeUsed?: string
  ): Promise<UserProfile> => {
    const userDocRef = doc(db, 'users', fbUser.uid);
    const photo = fbUser.photoURL || '';
    const nowIso = new Date().toISOString();

    // Authoritatively resolve admin status against Firestore /admins collection
    const adminStatus = await resolveUserAdminStatus(fbUser);
    const resolvedRole: 'admin' | 'student' = adminStatus.isAdmin ? 'admin' : 'student';

    let uploaderRecord: UploaderRecord | undefined = undefined;
    try {
      const uploaderDocRef = doc(db, 'uploaders', fbUser.uid);
      const uploaderSnap = await getDoc(uploaderDocRef);
      if (uploaderSnap.exists()) {
        uploaderRecord = uploaderSnap.data() as UploaderRecord;
      }
    } catch (err) {
      console.warn('[Uploader Resolver] Notice fetching uploader record:', err);
    }

    try {
      let snap;
      try {
        snap = await withAuthTimeout(getDoc(userDocRef), 2500, 'USER_DOC_TIMEOUT');
      } catch (netErr: any) {
        try {
          snap = await getDocFromCache(userDocRef);
        } catch {
          // Document may not exist in cache yet
        }
      }

      if (snap && snap.exists()) {
        const rawData = snap.data() || {};
        console.log('[Firestore] Existing user document found for UID:', fbUser.uid, 'Firestore role:', rawData.role, 'Resolved role:', resolvedRole);

        const updateData: Record<string, any> = {
          updatedAt: serverTimestamp(),
          role: resolvedRole, // Synchronize authoritative role
        };

        // Heal UID if missing
        if (!rawData.uid) {
          updateData.uid = fbUser.uid;
        }

        // Heal email if missing or empty
        const resolvedEmail = normalizeEmail(rawData.email || fbUser.email);
        if ((!rawData.email || rawData.email !== resolvedEmail) && resolvedEmail) {
          updateData.email = resolvedEmail;
        }

        // Preserve explicit registration/profile name across BOTH Email and Google providers;
        // fall back to Google/Gmail displayName only if no custom name was provided.
        const trimmedCustom = (customName || '').trim();
        const fbDisplay = (fbUser.displayName || '').trim();
        const currentName = (rawData.name || '').trim();
        const emailLocal = resolvedEmail ? resolvedEmail.split('@')[0] : '';
        const isPlaceholderName =
          !currentName ||
          currentName === 'শিক্ষার্থী' ||
          currentName === 'Student' ||
          rawData.nameSource === 'placeholder' ||
          (Boolean(emailLocal) && currentName.toLowerCase() === emailLocal.toLowerCase());

        if (trimmedCustom) {
          updateData.name = trimmedCustom;
          updateData.nameSource = 'custom';
          if (fbDisplay !== trimmedCustom) {
            updateProfile(fbUser, { displayName: trimmedCustom }).catch(() => {});
          }
        } else if (isPlaceholderName && fbDisplay && rawData.nameSource !== 'custom') {
          updateData.name = fbDisplay;
          updateData.nameSource = 'google';
        } else if (!isPlaceholderName && currentName && fbDisplay !== currentName) {
          // Keep Firestore's custom/resolved name authoritative across Google logins too
          updateProfile(fbUser, { displayName: currentName }).catch(() => {});
        }

        // Heal Photo ONLY if missing AND user did not explicitly remove or upload a custom avatar
        const hasRemovedAvatar = rawData.avatarSource === 'removed';
        const hasCustomAvatar = rawData.avatarSource === 'custom';
        if (!hasRemovedAvatar && !hasCustomAvatar) {
          if (fbUser.photoURL && !rawData.photoURL) {
            updateData.photoURL = fbUser.photoURL;
          }
          if (photo && !rawData.avatarUrl) {
            updateData.avatarUrl = photo;
          }
        }

        // Heal Account Number if missing or not conforming
        let resolvedAccountNumber = rawData.accountNumber;
        if (!resolvedAccountNumber || typeof resolvedAccountNumber !== 'string' || !resolvedAccountNumber.startsWith('NX-')) {
          resolvedAccountNumber = generateCanonicalAccountNumber(resolvedEmail, fbUser.uid);
          updateData.accountNumber = resolvedAccountNumber;
        }

        // Auto-assign / heal 6-digit Roll Number matching OMR Sheet (6 boxes)
        let resolvedRollNumber = typeof rawData.rollNumber === 'string' ? rawData.rollNumber.trim() : '';
        if (!isValidOmrRollNumber(resolvedRollNumber)) {
          resolvedRollNumber = generateCanonicalRollNumber(resolvedEmail, fbUser.uid);
          updateData.rollNumber = resolvedRollNumber;
        }

        // Auto-assign / heal 10-digit Registration Number matching OMR Sheet (10 boxes)
        let resolvedRegistrationNumber =
          typeof rawData.registrationNumber === 'string' ? rawData.registrationNumber.trim() : '';
        if (!isValidOmrRegistrationNumber(resolvedRegistrationNumber)) {
          resolvedRegistrationNumber = generateCanonicalRegistrationNumber(resolvedEmail, fbUser.uid);
          updateData.registrationNumber = resolvedRegistrationNumber;
        }

        // Heal joinedDate if missing
        if (!rawData.joinedDate) {
          updateData.joinedDate = new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' });
        }

        // Heal createdAt if missing
        if (!rawData.createdAt) {
          updateData.createdAt = serverTimestamp();
        }

        // Ensure user has a 100% unique referral code registered atomically
        let resolvedRefCode = rawData.referralCode;
        if (!resolvedRefCode) {
          resolvedRefCode = await claimAndAssignUniqueReferralCode(
            fbUser.uid,
            updateData.name || rawData.name || customName || fbUser.displayName,
            resolvedAccountNumber
          );
          updateData.referralCode = resolvedRefCode;
        }

        try {
          await setDoc(userDocRef, updateData, { merge: true });
        } catch (updateErr) {
          console.warn('[Firestore] Profile update notice:', updateErr);
        }

        const cachedProgress = getLocalStudentProgress(fbUser.uid);
        const resolvedCompletedClassIds = Array.from(
          new Set([
            ...cachedProgress.completedClassIds,
            ...(Array.isArray(rawData.completedClassIds) ? rawData.completedClassIds : []),
          ])
        );
        const resolvedCompletedSlideIds = Array.from(
          new Set([
            ...cachedProgress.completedSlideIds,
            ...(Array.isArray(rawData.completedSlideIds) ? rawData.completedSlideIds : []),
          ])
        );

        const fbProviders = fbUser.providerData
          .map((p) => p?.providerId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0);
        const isGoogleLinked = fbProviders.includes('google.com');

        const resolvedPhoto = hasRemovedAvatar
          ? ''
          : (rawData.photoURL ?? (hasCustomAvatar ? '' : photo)) || '';
        const resolvedAvatar = hasRemovedAvatar
          ? ''
          : (rawData.avatarUrl ?? rawData.photoURL ?? (hasCustomAvatar ? '' : photo)) || '';
        const resolvedName =
          updateData.name ||
          rawData.displayName ||
          rawData.name ||
          customName?.trim() ||
          fbUser.displayName?.trim() ||
          (resolvedEmail ? resolvedEmail.split('@')[0] : 'শিক্ষার্থী');
        const resolvedPhone = (rawData.phoneNumber || rawData.phone || '').trim();

        const profile: UserProfile = {
          id: fbUser.uid,
          uid: fbUser.uid,
          emailVerified: fbUser.emailVerified || isGoogleLinked,
          authProviders: fbProviders,
          role: resolvedRole,
          adminRole: adminStatus.adminRole,
          accountNumber: resolvedAccountNumber,
          rollNumber: resolvedRollNumber,
          registrationNumber: resolvedRegistrationNumber,
          name: resolvedName,
          fullName: (rawData.fullName || resolvedName).trim(),
          displayName: (rawData.displayName || resolvedName).trim(),
          nameSource: updateData.nameSource || rawData.nameSource,
          email: resolvedEmail,
          photoURL: resolvedPhoto,
          avatarUrl: resolvedAvatar,
          avatarStoragePath: rawData.avatarStoragePath || '',
          avatarSource: rawData.avatarSource,
          phone: resolvedPhone,
          phoneNumber: resolvedPhone,
          institution: rawData.institution || '',
          academicLevel: rawData.academicLevel || '',
          bio: rawData.bio || '',
          referralCode: resolvedRefCode,
          referredBy: rawData.referredBy,
          referredByCode: rawData.referredByCode,
          enrolledCourseIds: Array.isArray(rawData.enrolledCourseIds) ? rawData.enrolledCourseIds : [],
          completedClassIds: resolvedCompletedClassIds,
          completedSlideIds: resolvedCompletedSlideIds,
          joinedDate: rawData.joinedDate || updateData.joinedDate || new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }),
          createdAt: formatTimestamp(rawData.createdAt),
          updatedAt: formatTimestamp(rawData.updatedAt),
          preferredLanguage: rawData.preferredLanguage || 'bn',
          preferredTheme: rawData.preferredTheme || 'light',
          dailyGoalHours: typeof rawData.dailyGoalHours === 'number' ? rawData.dailyGoalHours : undefined,
          totalStudySeconds: Number(rawData.totalStudySeconds) || 0,
          uploaderRecord,
        };
        return profile;
      } else {
        // Document does not exist yet -> Create new user doc in users/{uid} with student role by default
        console.log('[Firestore] Creating new user document in Firestore users/' + fbUser.uid, 'Role:', resolvedRole);
        const trimmedCustom = (customName || '').trim();
        const fbDisplay = (fbUser.displayName || '').trim();
        const email = normalizeEmail(fbUser.email);
        const accountNumber = generateCanonicalAccountNumber(email, fbUser.uid);
        const rollNumber = generateCanonicalRollNumber(email, fbUser.uid);
        const registrationNumber = generateCanonicalRegistrationNumber(email, fbUser.uid);
        const joinedDate = new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' });
        const emailLocal = email ? email.split('@')[0] : '';
        const name = trimmedCustom || fbDisplay || emailLocal || 'শিক্ষার্থী';
        const nameSource: 'custom' | 'google' | 'placeholder' = trimmedCustom
          ? 'custom'
          : fbDisplay
          ? 'google'
          : 'placeholder';
        
        // Atomically claim a 100% unique referral code with collision prevention
        const referralCode = await claimAndAssignUniqueReferralCode(fbUser.uid, name, accountNumber);

        // Check if referral code was supplied at signup or in storage
        let refCodeCandidate = (referralCodeUsed || '').trim().toUpperCase();
        if (!refCodeCandidate) {
          try {
            refCodeCandidate = (localStorage.getItem('nexora_ref_code') || '').trim().toUpperCase();
          } catch {}
        }

        let referredByUid: string | undefined = undefined;
        let referredByCleanCode: string | undefined = undefined;

        if (refCodeCandidate) {
          try {
            const referrer = await findReferrerByCode(refCodeCandidate);
            const referrerId = referrer?.uid || referrer?.id;
            // Strict checks: referrer must exist, cannot be self-referral, and cannot match student's own referral code
            if (
              referrer &&
              referrerId &&
              referrerId !== fbUser.uid &&
              (referrer.referralCode || '').toUpperCase() !== referralCode.toUpperCase()
            ) {
              referredByUid = referrerId;
              referredByCleanCode = referrer.referralCode || refCodeCandidate;
              console.log('[Referral] Linked new student to referrer:', referredByCleanCode, referredByUid);
              try {
                localStorage.removeItem('nexora_ref_code');
              } catch {}
            } else {
              console.warn('[Referral] Invalid or self-referral rejected for student:', fbUser.uid);
            }
          } catch (refErr) {
            console.warn('[Referral lookup notice]:', refErr);
          }
        }

        const cachedProgress = getLocalStudentProgress(fbUser.uid);

        const newDocData: Record<string, any> = {
          id: fbUser.uid,
          uid: fbUser.uid,
          name,
          fullName: name,
          displayName: name,
          nameSource,
          email,
          role: resolvedRole,
          photoURL: photo,
          avatarUrl: photo,
          avatarSource: photo ? 'google' : undefined,
          accountNumber,
          rollNumber,
          registrationNumber,
          referralCode,
          enrolledCourseIds: [],
          completedClassIds: cachedProgress.completedClassIds,
          completedSlideIds: cachedProgress.completedSlideIds,
          joinedDate,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          preferredLanguage: 'bn',
          preferredTheme: 'light',
        };

        if (referredByUid && referredByCleanCode) {
          newDocData.referredBy = referredByUid;
          newDocData.referredByCode = referredByCleanCode;
        }

        try {
          await withAuthTimeout(setDoc(userDocRef, newDocData, { merge: true }), 2500, 'USER_CREATE_TIMEOUT');
          console.log('[Firestore] Successfully created users/' + fbUser.uid + ' document with role:', resolvedRole);
        } catch (saveErr) {
          console.warn('[Firestore] User profile creation deferred/notice:', saveErr);
        }

        const fbProvidersNew = fbUser.providerData
          .map((p) => p?.providerId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0);
        const isGoogleNew = fbProvidersNew.includes('google.com');

        const newProfile: UserProfile = {
          id: fbUser.uid,
          uid: fbUser.uid,
          emailVerified: fbUser.emailVerified || isGoogleNew,
          authProviders: fbProvidersNew,
          role: resolvedRole,
          adminRole: adminStatus.adminRole,
          accountNumber,
          rollNumber,
          registrationNumber,
          name,
          fullName: name,
          displayName: name,
          nameSource,
          email,
          photoURL: photo,
          avatarUrl: photo,
          avatarSource: photo ? 'google' : undefined,
          referralCode,
          referredBy: referredByUid,
          referredByCode: referredByCleanCode,
          enrolledCourseIds: [],
          completedClassIds: cachedProgress.completedClassIds,
          completedSlideIds: cachedProgress.completedSlideIds,
          joinedDate,
          createdAt: nowIso,
          updatedAt: nowIso,
          preferredLanguage: 'bn',
          preferredTheme: 'light',
          uploaderRecord,
        };
        return newProfile;
      }
    } catch (err: any) {
      console.warn('[Firestore] Notice ensuring user profile document:', err?.message || err);
      const cachedProgress = getLocalStudentProgress(fbUser.uid);
      const fallbackEmail = normalizeEmail(fbUser.email);
      const fallbackProviders = fbUser.providerData
        .map((p) => p?.providerId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0);
      return {
        id: fbUser.uid,
        uid: fbUser.uid,
        emailVerified: fbUser.emailVerified || fallbackProviders.includes('google.com'),
        authProviders: fallbackProviders,
        role: resolvedRole,
        adminRole: adminStatus.adminRole,
        accountNumber: generateCanonicalAccountNumber(fallbackEmail, fbUser.uid),
        rollNumber: generateCanonicalRollNumber(fallbackEmail, fbUser.uid),
        registrationNumber: generateCanonicalRegistrationNumber(fallbackEmail, fbUser.uid),
        name: customName?.trim() || fbUser.displayName || (fallbackEmail ? fallbackEmail.split('@')[0] : 'শিক্ষার্থী'),
        email: fallbackEmail,
        photoURL: photo,
        avatarUrl: photo,
        referralCode: `NX${fbUser.uid.slice(0, 5).toUpperCase()}`,
        enrolledCourseIds: [],
        completedClassIds: cachedProgress.completedClassIds,
        completedSlideIds: cachedProgress.completedSlideIds,
        joinedDate: new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }),
        createdAt: nowIso,
        updatedAt: nowIso,
        preferredLanguage: 'bn',
        preferredTheme: 'light',
        uploaderRecord,
      };
    }
  };

  const buildOptimisticUserProfile = (fbUser: FirebaseUser, customName?: string): UserProfile => {
    const fbProviders = fbUser.providerData
      .map((p) => p?.providerId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    const isGoogleAuth = fbProviders.includes('google.com');
    const isVerifiedOrGoogle = fbUser.emailVerified || isGoogleAuth;
    const isSuper = isBootstrappedSuperAdminEmail(fbUser.email);
    const isBootstrappedAdmin = isVerifiedOrGoogle && isBootstrappedAdminEmail(fbUser.email);
    const cachedProgress = getLocalStudentProgress(fbUser.uid);
    const nowIso = new Date().toISOString();
    const normEmail = normalizeEmail(fbUser.email);

    const cachedProfile = getCachedViewDataSync<UserProfile>(`u:${fbUser.uid}:profile`);
    if (cachedProfile && cachedProfile.uid === fbUser.uid) {
      const mergedClasses = Array.from(
        new Set([...(cachedProfile.completedClassIds || []), ...cachedProgress.completedClassIds])
      );
      const mergedSlides = Array.from(
        new Set([...(cachedProfile.completedSlideIds || []), ...cachedProgress.completedSlideIds])
      );
      return {
        ...cachedProfile,
        id: fbUser.uid,
        uid: fbUser.uid,
        email: normEmail || cachedProfile.email,
        emailVerified: isVerifiedOrGoogle,
        authProviders: fbProviders.length > 0 ? fbProviders : cachedProfile.authProviders,
        role: (isSuper || isBootstrappedAdmin ? 'admin' : cachedProfile.role || 'student') as 'student' | 'admin',
        adminRole: isSuper
          ? 'super_admin'
          : isBootstrappedAdmin
          ? cachedProfile.adminRole || 'admin'
          : cachedProfile.adminRole,
        name:
          customName?.trim() ||
          cachedProfile.name ||
          fbUser.displayName?.trim() ||
          (normEmail ? normEmail.split('@')[0] : 'শিক্ষার্থী'),
        rollNumber: isValidOmrRollNumber(cachedProfile.rollNumber)
          ? cachedProfile.rollNumber
          : generateCanonicalRollNumber(normEmail || cachedProfile.email, fbUser.uid),
        registrationNumber: isValidOmrRegistrationNumber(cachedProfile.registrationNumber)
          ? cachedProfile.registrationNumber
          : generateCanonicalRegistrationNumber(normEmail || cachedProfile.email, fbUser.uid),
        enrolledCourseIds: Array.isArray(cachedProfile.enrolledCourseIds) ? cachedProfile.enrolledCourseIds : [],
        completedClassIds: mergedClasses,
        completedSlideIds: mergedSlides,
      };
    }

    return {
      id: fbUser.uid,
      uid: fbUser.uid,
      emailVerified: isVerifiedOrGoogle,
      authProviders: fbProviders,
      role: isSuper || isBootstrappedAdmin ? 'admin' : 'student',
      adminRole: isSuper ? 'super_admin' : isBootstrappedAdmin ? 'admin' : undefined,
      accountNumber: generateCanonicalAccountNumber(normEmail, fbUser.uid),
      rollNumber: generateCanonicalRollNumber(normEmail, fbUser.uid),
      registrationNumber: generateCanonicalRegistrationNumber(normEmail, fbUser.uid),
      name: customName?.trim() || fbUser.displayName?.trim() || (normEmail ? normEmail.split('@')[0] : 'শিক্ষার্থী'),
      email: normEmail,
      photoURL: fbUser.photoURL || '',
      avatarUrl: fbUser.photoURL || '',
      referralCode: `NX${fbUser.uid.slice(0, 5).toUpperCase()}`,
      enrolledCourseIds: [],
      completedClassIds: cachedProgress.completedClassIds,
      completedSlideIds: cachedProgress.completedSlideIds,
      joinedDate: new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }),
      createdAt: nowIso,
      updatedAt: nowIso,
      preferredLanguage: 'bn',
      preferredTheme: 'light',
    };
  };

  // Persist signed-in user profile in idle SWR cache for instant cold-start hydration
  useEffect(() => {
    if (currentUser?.uid && auth.currentUser?.uid === currentUser.uid) {
      setCachedViewData(`u:${currentUser.uid}:profile`, currentUser);
    }
  }, [currentUser]);

  // Bounded profile sync: guarantees UI enters Home within <=4.5s even on slow Firestore networks
  const syncUserProfileSafely = async (
    fbUser: FirebaseUser,
    customName?: string
  ): Promise<UserProfile> => {
    const syncPromise = ensureUserProfileInFirestore(fbUser, customName);
    try {
      return await withAuthTimeout(syncPromise, 4500, 'PROFILE_SYNC_TIMEOUT');
    } catch {
      // Let background sync finish silently and update currentUser when ready
      syncPromise
        .then((fullProfile) => {
          setCurrentUser((prev) => (prev && prev.uid === fbUser.uid ? { ...prev, ...fullProfile } : prev));
        })
        .catch(() => {});
      return buildOptimisticUserProfile(fbUser, customName);
    }
  };

  // Guarantee signed-in user never remains stranded on the login screen (unless conflict/split recovery is in progress)
  useEffect(() => {
    if (
      currentUser &&
      currentView === 'welcome' &&
      !deferMainNavigationRef.current &&
      !holdWelcomeRedirect
    ) {
      setCurrentView('main');
      setActiveTabState('home');
      setViewHistory(['main']);
    }
  }, [currentUser, currentView, holdWelcomeRedirect]);

  // Firebase Auth State Listener, Redirect Result & Firestore Profile Sync
  useEffect(() => {
    // Check for any pending redirect auth result (web/PWA browsers)
    getRedirectResult(auth)
      .then(async (result) => {
        if (result?.user) {
          console.log('[Google Auth] Redirect login succeeded for:', result.user.email);
          manualAuthInProgressRef.current = true;
          try {
            try {
              await registerOrValidateSession(result.user.uid, currentSessionId);
            } catch (sessionErr: any) {
              if (sessionErr?.code === 'DEVICE_LIMIT_FULL') {
                clearAllUserViewCaches();
                await signOut(auth).catch(() => {});
                setCurrentUser(null);
                showToast('এই অ্যাকাউন্টটি ইতিমধ্যে ২টি ডিভাইসে লগইন করা আছে।', 'warning');
                return;
              }
            }
            const profile = await syncUserProfileSafely(result.user);
            setCurrentUser(profile);
            if (!deferMainNavigationRef.current && currentViewRef.current === 'welcome') {
              setCurrentView('main');
              setActiveTabState('home');
              setViewHistory(['main']);
            }
          } finally {
            manualAuthInProgressRef.current = false;
            setAuthInitializing(false);
          }
        }
      })
      .catch((err: any) => {
        if (err?.code === 'auth/account-exists-with-different-credential') {
          const pendingCred = GoogleAuthProvider.credentialFromError(err);
          const conflictEmail = String(err?.customData?.email || '')
            .replace(/\s+/g, '')
            .toLowerCase();
          console.warn('[Google Auth] Redirect credential conflict detected for:', conflictEmail);
          setPendingAuthConflict({
            email: conflictEmail,
            pendingCredential: pendingCred,
          });
          setAuthInitializing(false);
          return;
        }
        console.warn('[Google Auth] Redirect check notice:', err);
      });

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (pendingLogoutRef.current) {
        try {
          await withAuthTimeout(pendingLogoutRef.current, 1500, 'LOGOUT_WAIT_TIMEOUT');
        } catch {}
      }

      const nextUid = fbUser?.uid || null;
      if (prevAuthUidRef.current && prevAuthUidRef.current !== nextUid) {
        void clearPaidEbookPdfCacheForUser(prevAuthUidRef.current);
        clearPaidEbookDriveUrlsForUser(prevAuthUidRef.current);
        if (nextUid) {
          clearAllUserViewCaches(prevAuthUidRef.current);
        } else {
          clearAllUserViewCaches();
        }
      }
      prevAuthUidRef.current = nextUid;

      if (fbUser) {
        try {
          localStorage.setItem(
            'nexora_last_auth_user',
            JSON.stringify({ uid: fbUser.uid, ts: Date.now() })
          );
        } catch {}

        // Skip duplicate Firestore transactions when loginWith*/registerWith* is actively handling it
        if (manualAuthInProgressRef.current) {
          setAuthInitializing(false);
          return;
        }

        // Restore the signed-in session into UI immediately so users never flash or stall on the login screen
        // while Firestore session validation / profile sync runs (or when Firestore is slow/quota-limited).
        setCurrentUser((prev) => (prev?.uid === fbUser.uid ? prev : buildOptimisticUserProfile(fbUser)));
        if (
          currentViewRef.current === 'welcome' &&
          !deferMainNavigationRef.current &&
          !holdWelcomeRedirectRef.current
        ) {
          setCurrentView('main');
          setActiveTabState('home');
          setViewHistory(['main']);
        }
        setAuthInitializing(false);

        const restoredUid = fbUser.uid;
        void (async () => {
          try {
            // Hard 2-Session Limit check and heartbeat validation on background restore
            try {
              await registerOrValidateSession(restoredUid, currentSessionId);
            } catch (sessionErr: any) {
              if (sessionErr?.code === 'DEVICE_LIMIT_FULL') {
                if (auth.currentUser?.uid !== restoredUid) return;
                console.warn('[Auth Listener] Device limit full on session restore, signing out:', sessionErr);
                try {
                  localStorage.removeItem('nexora_last_auth_user');
                } catch {}
                clearAllUserViewCaches();
                resetFirebaseReadingIsolation();
                void clearPaidEbookPdfCacheForUser(restoredUid);
                clearPaidEbookDriveUrlsForUser(restoredUid);
                await signOut(auth).catch(() => {});
                setCurrentUser(null);
                setCurrentView('welcome');
                setViewHistory(['welcome']);
                showToast('এই অ্যাকাউন্টটি ইতিমধ্যে ২টি ডিভাইসে লগইন করা আছে।', 'warning');
                return;
              }
            }

            if (auth.currentUser?.uid !== restoredUid) return;
            const profile = await syncUserProfileSafely(fbUser);
            if (auth.currentUser?.uid !== restoredUid) return;
            setCurrentUser((prev) => (prev && prev.uid === restoredUid ? { ...prev, ...profile } : profile));
          } catch (err) {
            console.warn('[Auth Listener] Notice during background profile sync, keeping local session:', err);
          }
        })();
        return;
      }

      try {
        localStorage.removeItem('nexora_last_auth_user');
      } catch {}
      setCurrentUser(null);
      setAuthInitializing(false);
    });

    return () => unsubscribe();
  }, []);

  // Real-time listener for current user's profile, course access & progress subcollection
  useEffect(() => {
    if (!currentUser?.uid) return;

    // 1. Subscribe to student's persistent progress subcollection: users/{uid}/progress
    const unsubProgress = subscribeStudentProgress(currentUser.uid, (progressData) => {
      setCurrentUser((prev) => {
        if (!prev || prev.uid !== currentUser.uid) return prev;
        const currentClassSet = new Set(prev.completedClassIds || []);
        const currentSlideSet = new Set(prev.completedSlideIds || []);

        const hasSameClasses =
          progressData.completedClassIds.length === currentClassSet.size &&
          progressData.completedClassIds.every((id) => currentClassSet.has(id));
        const hasSameSlides =
          progressData.completedSlideIds.length === currentSlideSet.size &&
          progressData.completedSlideIds.every((id) => currentSlideSet.has(id));

        if (hasSameClasses && hasSameSlides) {
          return prev;
        }

        return {
          ...prev,
          completedClassIds: progressData.completedClassIds,
          completedSlideIds: progressData.completedSlideIds,
        };
      });
    });

    // 2. Listen to user document updates (e.g. role change or manual profile update)
    const unsubUserDoc = onSnapshot(
      doc(db, 'users', currentUser.uid),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data() || {};
          setCurrentUser((prev) => {
            if (!prev) return null;
            const fbCurr = auth.currentUser;
            const liveProviders =
              fbCurr && fbCurr.uid === prev.uid
                ? fbCurr.providerData
                    .map((p) => p?.providerId)
                    .filter((id): id is string => typeof id === 'string' && id.length > 0)
                : prev.authProviders;
            const liveEmailVerified =
              fbCurr && fbCurr.uid === prev.uid
                ? fbCurr.emailVerified || Boolean(liveProviders?.includes('google.com'))
                : prev.emailVerified;
            const resolvedSnapPhoto =
              data.avatarSource === 'removed'
                ? ''
                : typeof data.photoURL === 'string'
                ? data.photoURL
                : prev.photoURL;
            const resolvedSnapAvatar =
              data.avatarSource === 'removed'
                ? ''
                : typeof data.avatarUrl === 'string'
                ? data.avatarUrl
                : typeof data.photoURL === 'string'
                ? data.photoURL
                : prev.avatarUrl;
            const resolvedSnapName = data.displayName || data.name || prev.name;
            const resolvedSnapPhone =
              typeof data.phoneNumber === 'string'
                ? data.phoneNumber
                : typeof data.phone === 'string'
                ? data.phone
                : prev.phoneNumber || prev.phone || '';

            const snapEmailLower = (data.email || prev.email || '').toLowerCase().trim();
            const isVerifiedBootstrappedAdmin =
              liveEmailVerified && isBootstrappedAdminEmail(snapEmailLower);

            return {
              ...prev,
              ...data,
              authProviders: liveProviders,
              emailVerified: liveEmailVerified,
              role: (isVerifiedBootstrappedAdmin ? 'admin' : (data.role || prev.role)) as 'student' | 'admin',
              name: resolvedSnapName,
              fullName: typeof data.fullName === 'string' ? data.fullName : prev.fullName || resolvedSnapName,
              displayName: typeof data.displayName === 'string' ? data.displayName : prev.displayName || resolvedSnapName,
              photoURL: resolvedSnapPhoto,
              avatarUrl: resolvedSnapAvatar,
              phone: resolvedSnapPhone,
              phoneNumber: resolvedSnapPhone,
              institution: typeof data.institution === 'string' ? data.institution : prev.institution || '',
              academicLevel: typeof data.academicLevel === 'string' ? data.academicLevel : prev.academicLevel || '',
              bio: typeof data.bio === 'string' ? data.bio : prev.bio || '',
              createdAt: data.createdAt ? formatTimestamp(data.createdAt) : prev.createdAt,
              updatedAt: data.updatedAt ? formatTimestamp(data.updatedAt) : prev.updatedAt,
              accountNumber: data.accountNumber || prev.accountNumber,
              rollNumber: isValidOmrRollNumber(data.rollNumber)
                ? String(data.rollNumber).trim()
                : isValidOmrRollNumber(prev.rollNumber)
                ? prev.rollNumber
                : generateCanonicalRollNumber(snapEmailLower, prev.uid),
              registrationNumber: isValidOmrRegistrationNumber(data.registrationNumber)
                ? String(data.registrationNumber).trim()
                : isValidOmrRegistrationNumber(prev.registrationNumber)
                ? prev.registrationNumber
                : generateCanonicalRegistrationNumber(snapEmailLower, prev.uid),
              enrolledCourseIds: prev.enrolledCourseIds || [],
              completedClassIds: Array.isArray(data.completedClassIds)
                ? Array.from(new Set([...prev.completedClassIds, ...data.completedClassIds]))
                : prev.completedClassIds,
              completedSlideIds: Array.isArray(data.completedSlideIds)
                ? Array.from(new Set([...prev.completedSlideIds, ...data.completedSlideIds]))
                : prev.completedSlideIds,
            };
          });
        }
      },
      (err) => {
        console.warn('[Firestore User listener warning]:', err);
      }
    );

    // Listen to courseAccess collection for this student in real-time
    // Only super_admin queries the entire courseAccess collection globally; regular admins stay scoped to their own student records here.
    const isSuperAdminAccount =
      isSuperAdminEmail(currentUser.email) ||
      (currentUser as any).role === 'super_admin' ||
      currentUser.adminRole === 'super_admin';
    const isAdmin = isSuperAdminAccount;
    const accessCacheKey = `u:${currentUser.uid}:courseAccess`;
    const countsCacheKey = `admin:${currentUser.uid}:enrollmentCounts`;
    const accessQuery = isSuperAdminAccount
      ? collection(db, 'courseAccess')
      : query(collection(db, 'courseAccess'), where('studentUid', '==', currentUser.uid));

    const cachedAccess = getCachedViewDataSync<Record<string, CourseAccessItem>>(accessCacheKey);
    if (cachedAccess) {
      setMyCourseAccessRecords(cachedAccess);
      setIsCourseAccessLoading(false);
    } else {
      setIsCourseAccessLoading(true);
    }
    if (isSuperAdminAccount) {
      const cachedCounts = getCachedViewDataSync<Record<string, number>>(countsCacheKey);
      if (cachedCounts) {
        setCourseEnrollmentCounts(cachedCounts);
      }
    }

    const unsubAccess = onSnapshot(
      accessQuery,
      (snapshot) => {
        if (snapshot.empty && snapshot.metadata.fromCache && hasCachedViewDataSync(accessCacheKey)) {
          setIsCourseAccessLoading(false);
          return;
        }
        const activeCourseIds = new Set<string>();
        const expiredOrRevokedCourseIds = new Set<string>();
        const studentAccessMap: Record<string, CourseAccessItem> = {};
        const counts: Record<string, number> = {};
        const nowTime = Date.now();

        // 1. Group student records by courseId, keeping the most recent document
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() as CourseAccessItem;
          const courseId = data.courseId;

          const expiryDate = data.expiresAt || (data as any).expiryDate;
          const isExpired = expiryDate ? new Date(expiryDate).getTime() <= nowTime : false;

          // Count active enrollments across app (for admins)
          if (isAdmin && data.status === 'active' && !isExpired && courseId) {
            counts[courseId] = (counts[courseId] || 0) + 1;
          }

          const isForThisStudent =
            data.studentUid === currentUser.uid ||
            (data as any).userId === currentUser.uid;
          
          if (isForThisStudent && courseId) {
            const currentItem: CourseAccessItem = {
              ...data,
              id: docSnap.id,
              expiresAt: expiryDate || null,
            };

            const existing = studentAccessMap[courseId];
            if (!existing) {
              studentAccessMap[courseId] = currentItem;
            } else {
              const prevTime = getRecordTimestamp(existing);
              const currTime = getRecordTimestamp(currentItem);
              
              if (currTime >= prevTime) {
                studentAccessMap[courseId] = currentItem;
              }
            }
          }
        });

        // 2. Classify active vs expired/revoked based on the latest authoritative record
        Object.entries(studentAccessMap).forEach(([cId, item]) => {
          const isExpired = item.expiresAt ? new Date(item.expiresAt).getTime() <= nowTime : false;
          if (item.status === 'active' && !isExpired) {
            activeCourseIds.add(cId);
          } else {
            expiredOrRevokedCourseIds.add(cId);
            if (isExpired && item.status === 'active' && !isFirebasePausedForReading()) {
              updateDoc(doc(db, 'courseAccess', item.id), {
                status: 'expired',
                updatedAt: serverTimestamp(),
              }).catch(() => {});
            }
          }
        });

        if (isAdmin) {
          setCourseEnrollmentCounts(counts);
          setCachedViewData(countsCacheKey, counts);
        }
        setMyCourseAccessRecords(studentAccessMap);
        setCachedViewData(accessCacheKey, studentAccessMap);
        setIsCourseAccessLoading(false);

        // Update currentUser.enrolledCourseIds strictly to activeCourseIds matching this student's access records
        const validEnrolledList = Array.from(activeCourseIds);
        setCurrentUser((prev) => {
          if (!prev) return null;

          // Protect Admin accounts: Admins have automatic full access to all courses,
          // never overwrite or clear admin enrolled courses based on student collection records
          const isUserAdminAccount =
            prev.role === 'admin' ||
            prev.role === 'super_admin' ||
            prev.adminRole === 'admin' ||
            prev.adminRole === 'super_admin' ||
            (prev as any).role === 'super_admin';

          if (isUserAdminAccount) {
            return prev;
          }

          const prevEnrolled = prev.enrolledCourseIds || [];
          if (
            validEnrolledList.length === prevEnrolled.length &&
            validEnrolledList.every((id) => prevEnrolled.includes(id))
          ) {
            return prev;
          }

          // Sync cleaned list to Firestore user profile document as well
          if (currentUser.uid && !isFirebasePausedForReading()) {
            updateDoc(doc(db, 'users', currentUser.uid), {
              enrolledCourseIds: validEnrolledList,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }

          return { ...prev, enrolledCourseIds: validEnrolledList };
        });
      },
      (err) => {
        console.warn('[Firestore courseAccess student listener notice]:', err);
        setIsCourseAccessLoading(false);
      }
    );

    return () => {
      unsubProgress();
      unsubUserDoc();
      unsubAccess();
    };
  }, [currentUser?.uid, currentUser?.role, currentUser?.adminRole]);

  // Automatic legacy progress migration to deterministic subcollection
  useEffect(() => {
    if (currentUser?.uid && courses.length > 0 && !isFirebasePausedForReading()) {
      migrateLegacyProgressIfNeeded(
        currentUser.uid,
        currentUser.completedClassIds || [],
        currentUser.completedSlideIds || [],
        courses
      ).catch((err) => {
        console.warn('[Progress] Legacy migration notice:', err);
      });
    }
  }, [currentUser?.uid, courses.length]);

  // Periodic Real-Time Access Expiry Enforcement Timer (every 30 seconds + on visibility change)
  useEffect(() => {
    if (!currentUser?.uid) return;

    const checkAndEnforceExpiries = () => {
      if (isFirebasePausedForReading()) return;
      const now = Date.now();
      let hasChange = false;
      const newlyExpiredCourseIds: string[] = [];

      Object.values(myCourseAccessRecords).forEach((record: CourseAccessItem) => {
        if (record.status === 'active' && record.expiresAt) {
          const expTime = new Date(record.expiresAt).getTime();
          if (!isNaN(expTime) && expTime <= now) {
            hasChange = true;
            if (record.courseId) newlyExpiredCourseIds.push(record.courseId);
            // Sync Firestore courseAccess document
            updateDoc(doc(db, 'courseAccess', record.id), {
              status: 'expired',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      });

      if (hasChange && newlyExpiredCourseIds.length > 0) {
        setCurrentUser((prev) => {
          if (!prev) return null;
          const updated = prev.enrolledCourseIds.filter((id) => !newlyExpiredCourseIds.includes(id));
          if (currentUser.uid) {
            updateDoc(doc(db, 'users', currentUser.uid), {
              enrolledCourseIds: updated,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
          return { ...prev, enrolledCourseIds: updated };
        });

        // If user is currently playing a class in an expired course, exit player
        if (
          currentView === 'class_player' &&
          selectedCourseId &&
          newlyExpiredCourseIds.includes(selectedCourseId)
        ) {
          showToast('আপনার কোর্স অ্যাক্সেসের মেয়াদ শেষ হয়ে গেছে।', 'warning');
          navigateTo('course_details');
        }
      }
    };

    const intervalId = setInterval(checkAndEnforceExpiries, 30000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkAndEnforceExpiries();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [currentUser?.uid, myCourseAccessRecords, currentView, selectedCourseId]);

  // Firestore Real-time Listener for Courses collection (bounded for fast startup & quota safety)
  useEffect(() => {
    const cachedCourses = getCachedViewDataSync<Course[]>('pub:courses');
    if (Array.isArray(cachedCourses) && cachedCourses.length > 0) {
      const activeCached = cachedCourses.filter((c) => (c.status as string) !== 'archived');
      preloadCourseThumbnails(
        activeCached.filter((c) => c.isFeatured).slice(0, 6).map((c) => c.thumbnail),
        960,
        true
      );
      preloadCourseThumbnails(
        activeCached.slice(0, 8).map((c) => c.thumbnail),
        640,
        true
      );
    }
    try {
      const coursesQuery = query(collection(db, 'courses'), limit(200));
      const unsubCourses = onSnapshot(
        coursesQuery,
        (snapshot) => {
          if (!snapshot.empty) {
            const list: Course[] = [];
            snapshot.forEach((docSnap) => {
              const data = docSnap.data();
              const rawSubjects = Array.isArray(data.subjects) ? data.subjects : [];
              const sortedSubjects = sortSubjectsByOrder(rawSubjects).map((sub) => {
                if (!Array.isArray(sub.chapters) || sub.chapters.length <= 1) return sub;
                return {
                  ...sub,
                  chapters: sortChaptersByOrder(sub.chapters),
                };
              });
              const courseObj: Course = {
                ...data,
                id: docSnap.id,
                subjects: sortedSubjects,
              } as Course;
              list.push(courseObj);
            });
            console.log('[Firestore] Synced courses from Firestore:', list.length);
            setCourses(list);
            setCoursesLoaded(true);
            setCachedViewData('pub:courses', list);
            const activeCourses = list
              .filter((c) => (c.status as string) !== 'archived')
              .sort((a, b) => {
                const featDiff = (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0);
                if (featDiff !== 0) return featDiff;
                return (b.isPopular ? 1 : 0) - (a.isPopular ? 1 : 0);
              });
            const featuredHeroUrls = activeCourses
              .filter((c) => c.isFeatured)
              .slice(0, 6)
              .map((c) => c.thumbnail);
            const priorityCardUrls = activeCourses.slice(0, 8).map((c) => c.thumbnail);
            const remainingCardUrls = activeCourses.slice(8).map((c) => c.thumbnail);

            // Preload hero/featured 960px + top cards 640px at high priority, then warm remaining thumbnails
            preloadCourseThumbnails(featuredHeroUrls, 960, true);
            preloadCourseThumbnails(priorityCardUrls, 640, true);
            if (remainingCardUrls.length > 0) {
              preloadCourseThumbnails(remainingCardUrls, 640, false);
            }
          } else if (!snapshot.metadata.fromCache || !hasCachedViewDataSync('pub:courses')) {
            console.log('[Firestore] Courses collection is empty.');
            setCourses([]);
            setCoursesLoaded(true);
            if (!snapshot.metadata.fromCache) {
              setCachedViewData('pub:courses', []);
            }
          }
        },
        (err) => {
          console.warn('[Firestore Courses listener warning]:', err);
        }
      );

      return () => unsubCourses();
    } catch (err) {
      console.warn('[Firestore setup courses listener notice]:', err);
    }
  }, []);

  // Firestore Real-time Listener for LiveClasses collection
  useEffect(() => {
    try {
      const liveQuery = query(collection(db, 'liveClasses'), limit(100));
      const unsubLive = onSnapshot(
        liveQuery,
        (snapshot) => {
          if (!snapshot.empty) {
            const list: LiveClassItem[] = [];
            snapshot.forEach((docSnap) => {
              const data = docSnap.data();
              list.push({
                ...data,
                id: docSnap.id,
              } as LiveClassItem);
            });
            console.log('[Firestore] Synced liveClasses from Firestore:', list.length);
            setLiveClasses(list);
            setCachedViewData('pub:liveClasses', list);
            preloadCourseThumbnails(
              list.slice(0, 12).map((item) => item.thumbnail),
              640,
              false
            );
          } else if (!snapshot.metadata.fromCache) {
            console.log('[Firestore] LiveClasses collection is empty.');
            setLiveClasses([]);
            setCachedViewData('pub:liveClasses', []);
          }
        },
        (err) => {
          console.warn('[Firestore LiveClasses listener warning]:', err);
        }
      );

      return () => unsubLive();
    } catch (err) {
      console.warn('[Firestore setup liveClasses listener notice]:', err);
    }
  }, []);

  // Firestore Real-time Listener for Categories collection
  useEffect(() => {
    try {
      const categoriesQuery = query(collection(db, 'categories'), limit(100));
      const unsubCategories = onSnapshot(
        categoriesQuery,
        (snapshot) => {
          if (!snapshot.empty) {
            const rawList: CourseCategory[] = [];
            snapshot.forEach((docSnap) => {
              const data = docSnap.data();
              rawList.push(normalizeCategory(data as Partial<CourseCategory>, docSnap.id));
            });
            const list = sortCategories(rawList);
            console.log('[Firestore] Synced categories from Firestore:', list.length);
            setCategories(list);
            setCachedViewData('pub:categories', list);
          } else if (!snapshot.metadata.fromCache) {
            console.log('[Firestore] Categories collection is empty.');
            setCategories([]);
            setCachedViewData('pub:categories', []);
          }
        },
        (err) => {
          console.warn('[Firestore Categories listener warning]:', err);
        }
      );

      return () => unsubCategories();
    } catch (err) {
      console.warn('[Firestore setup categories listener notice]:', err);
    }
  }, []);

  // Firestore Real-time Listener for Platforms collection
  useEffect(() => {
    try {
      const platformsQuery = query(collection(db, 'platforms'), limit(200));
      const unsubPlatforms = onSnapshot(
        platformsQuery,
        (snapshot) => {
          const list: PlatformRecord[] = [];
          snapshot.forEach((docSnap) => {
            list.push(normalizePlatformRecord({ ...(docSnap.data() as Partial<PlatformRecord>), id: docSnap.id }));
          });
          list.sort((a, b) => (Date.parse(a.createdAt || '') || 0) - (Date.parse(b.createdAt || '') || 0));
          setPlatforms(list);
          setCachedViewData('pub:platforms', list);
        },
        (err) => {
          console.warn('[Firestore Platforms listener warning]:', err);
        }
      );
      return () => unsubPlatforms();
    } catch (err) {
      console.warn('[Firestore setup platforms listener notice]:', err);
    }
  }, []);

  // Firestore Real-time Listener for Instructors collection
  useEffect(() => {
    try {
      const instructorsQuery = query(collection(db, 'instructors'), limit(500));
      const unsubInstructors = onSnapshot(
        instructorsQuery,
        (snapshot) => {
          const list: PlatformInstructor[] = [];
          snapshot.forEach((docSnap) => {
            list.push(normalizePlatformInstructor({ ...(docSnap.data() as Partial<PlatformInstructor>), id: docSnap.id }));
          });
          list.sort((a, b) => (Date.parse(a.createdAt || '') || 0) - (Date.parse(b.createdAt || '') || 0));
          setInstructors(list);
          setCachedViewData('pub:instructors', list);
        },
        (err) => {
          console.warn('[Firestore Instructors listener warning]:', err);
        }
      );
      return () => unsubInstructors();
    } catch (err) {
      console.warn('[Firestore setup instructors listener notice]:', err);
    }
  }, []);

  // Firestore Real-time Listener for ComboCourses (admin sees all; others see active)
  useEffect(() => {
    if (authInitializing) return;
    const isAdminUser = Boolean(
      currentUser &&
        (currentUser.role === 'admin' ||
          currentUser.role === 'super_admin' ||
          currentUser.adminRole === 'admin' ||
          currentUser.adminRole === 'super_admin')
    );

    const comboCacheKey =
      isAdminUser && currentUser?.uid ? `admin:${currentUser.uid}:comboCourses` : 'pub:comboCourses';
    const cachedCombos = getCachedViewDataSync<ComboCourse[]>(comboCacheKey);
    if (Array.isArray(cachedCombos)) {
      setComboCourses(cachedCombos);
    }

    const handleComboUpdate = (list: ComboCourse[]) => {
      if (
        list.length === 0 &&
        typeof navigator !== 'undefined' &&
        !navigator.onLine &&
        hasCachedViewDataSync(comboCacheKey)
      ) {
        return;
      }
      setComboCourses(list);
      setCachedViewData(comboCacheKey, list);
      preloadCourseThumbnails(
        list.filter((c) => c.isActive).map((c) => c.thumbnailUrl),
        640,
        false
      );
      setSelectedCombo((prev) => {
        if (!prev) return null;
        return list.find((c) => c.id === prev.id) || prev;
      });
    };

    const unsubCombos = isAdminUser
      ? subscribeAllCombos(handleComboUpdate)
      : subscribeActiveCombos(handleComboUpdate);

    return () => {
      unsubCombos();
    };
  }, [authInitializing, currentUser?.uid, currentUser?.role, currentUser?.adminRole]);

  // Firestore Real-time Listener for signed-in student's ComboEnrollments
  useEffect(() => {
    if (!currentUser?.uid) {
      setComboEnrollments([]);
      return;
    }
    const cacheKey = `u:${currentUser.uid}:comboEnrollments`;
    const cached = getCachedViewDataSync<ComboEnrollment[]>(cacheKey);
    if (Array.isArray(cached)) {
      setComboEnrollments(cached);
    }
    const unsubComboEnrollments = subscribeStudentComboEnrollments(currentUser.uid, (list) => {
      if (
        list.length === 0 &&
        typeof navigator !== 'undefined' &&
        !navigator.onLine &&
        hasCachedViewDataSync(cacheKey)
      ) {
        return;
      }
      setComboEnrollments(list);
      setCachedViewData(cacheKey, list);
    });
    return () => {
      unsubComboEnrollments();
    };
  }, [currentUser?.uid]);

  // Per-User Persistent Notification Read States (subcollection /users/{uid}/notificationStates + local cache)
  const [readNotifIds, setReadNotifIds] = useState<Set<string>>(() => {
    try {
      const uid = auth.currentUser?.uid;
      if (uid && typeof window !== 'undefined') {
        const stored = localStorage.getItem(`nexora_notif_states_${uid}`);
        if (stored) return new Set(JSON.parse(stored));
      }
    } catch {}
    return new Set<string>();
  });
  const readNotifIdsRef = useRef<Set<string>>(readNotifIds);
  useEffect(() => {
    readNotifIdsRef.current = readNotifIds;
    setNotifications((prev) => prev.filter((n) => !readNotifIds.has(n.id)));
  }, [readNotifIds]);

  // Real-time listener for /users/{uid}/notificationStates
  useEffect(() => {
    const uid = currentUser?.uid;
    if (!uid) {
      setReadNotifIds(new Set());
      return;
    }

    try {
      const stored = localStorage.getItem(`nexora_notif_states_${uid}`);
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed)) {
            setReadNotifIds(new Set(parsed));
          }
        } catch {}
      }

      const statesRef = collection(db, 'users', uid, 'notificationStates');
      const unsub = onSnapshot(
        statesRef,
        (snap) => {
          const ids = new Set<string>();
          snap.forEach((d) => {
            if (d.data()?.isRead) {
              ids.add(d.id);
            }
          });
          setReadNotifIds((prev) => {
            const merged = new Set([...Array.from(prev), ...Array.from(ids)]);
            try {
              localStorage.setItem(`nexora_notif_states_${uid}`, JSON.stringify(Array.from(merged)));
            } catch {}
            return merged;
          });
        },
        (err) => {
          console.warn('[Firestore notificationStates listener notice]:', err);
        }
      );

      return () => unsub();
    } catch (err) {
      console.warn('[Firestore setup notificationStates notice]:', err);
    }
  }, [currentUser?.uid]);

  const notificationsEnabledRef = useRef<boolean>(currentUser?.notificationsEnabled !== false);
  notificationsEnabledRef.current = currentUser?.notificationsEnabled !== false;

  // Real-time listener for notifications collection with Audience Isolation & Persistent Read State
  useEffect(() => {
    if (authInitializing || !currentUser?.uid || !auth.currentUser) {
      setNotifications([]);
      return;
    }

    const notifCacheKey = `u:${currentUser.uid}:notifications`;
    const cachedNotifs = getCachedViewDataSync<NotificationItem[]>(notifCacheKey);
    if (Array.isArray(cachedNotifs)) {
      setNotifications(cachedNotifs.filter((n) => !readNotifIdsRef.current.has(n.id)));
    }

    const shownStorageKey = `nexora_shown_device_notifs_${currentUser.uid}`;
    let shownDeviceNotifIds: string[] = [];
    try {
      const rawShown = localStorage.getItem(shownStorageKey);
      if (rawShown) {
        const parsed = JSON.parse(rawShown);
        if (Array.isArray(parsed)) {
          shownDeviceNotifIds = parsed.filter((id): id is string => typeof id === 'string');
        }
      }
    } catch {
      shownDeviceNotifIds = [];
    }
    let isInitialSnapshot = true;

    try {
      const notificationsQuery = query(collection(db, 'notifications'), limit(100));
      const unsubNotifs = onSnapshot(
        notificationsQuery,
        (snapshot) => {
          if (!snapshot.empty) {
            const list: NotificationItem[] = [];
            const deviceNotifCandidates: DeviceNotifiableItem[] = [];
            const userUid = currentUser?.uid;
            const isUserAdminAccount = Boolean(
              currentUser && (
                currentUser.role === 'admin' ||
                currentUser.role === 'super_admin' ||
                currentUser.adminRole === 'admin' ||
                currentUser.adminRole === 'super_admin'
              )
            );
            const lastReadTime = currentUser?.notificationsLastReadAt
              ? new Date(currentUser.notificationsLastReadAt).getTime()
              : 0;

            snapshot.forEach((docSnap) => {
              const data = docSnap.data();
              const targetUids = Array.isArray(data.targetUserIds)
                ? data.targetUserIds
                : Array.isArray(data.targetStudentUids)
                  ? data.targetStudentUids
                  : null;
              const targetAudience =
                data.targetAudience ||
                (targetUids && targetUids.length > 0 ? 'enrolled_course' : 'all_students');

              // Audience Filter Guard:
              // - If notification targets enrolled/specific users, only include if userUid is targeted OR if user is admin
              const isTargetedAudience =
                targetAudience === 'enrolled_course' ||
                targetAudience === 'enrolled_students' ||
                targetAudience === 'specific_users';
              if (isTargetedAudience && !isUserAdminAccount) {
                if (!userUid || !targetUids || !targetUids.includes(userUid)) {
                  return;
                }
              }

              const createdAtMs = typeof data.createdAtMs === 'number'
                ? data.createdAtMs
                : (data.createdAt?.toDate ? data.createdAt.toDate().getTime() : 0);

              const isItemRead =
                readNotifIdsRef.current.has(docSnap.id) ||
                (lastReadTime > 0 && createdAtMs > 0 && createdAtMs <= lastReadTime) ||
                Boolean(data.isRead);

              if (isItemRead) {
                return;
              }

              const notifItem: NotificationItem = {
                id: docSnap.id,
                title: data.title || '',
                titleBn: data.titleBn || data.title || '',
                message: data.message || '',
                messageBn: data.messageBn || data.message || '',
                type: data.type || 'system',
                timestamp: data.timestamp || new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
                createdAtMs,
                isRead: isItemRead,
                targetAudience,
                targetCourseId: data.targetCourseId || undefined,
                targetSubjectId: data.targetSubjectId || undefined,
                targetChapterId: data.targetChapterId || undefined,
                targetClassId: data.targetClassId || undefined,
                targetSlideId: data.targetSlideId || undefined,
                targetQuizId: data.targetQuizId || undefined,
                targetLiveId: data.targetLiveId || undefined,
                resourceUrl: data.resourceUrl || undefined,
                contentName: data.contentName || undefined,
                courseTitle: data.courseTitle || undefined,
                subjectTitle: data.subjectTitle || undefined,
                chapterTitle: data.chapterTitle || undefined,
                lectureTitle: data.lectureTitle || undefined,
                link: data.link || '',
              };

              list.push(notifItem);
              deviceNotifCandidates.push({
                ...notifItem,
                action: typeof data.action === 'string' ? data.action : undefined,
              });
            });

            // Sort newest first by createdAtMs or timestamp
            list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
            setNotifications(list);
            setCachedViewData(notifCacheKey, list);

            const { toFire, nextShownIds } = selectNewDeviceNotificationsToFire({
              incomingList: deviceNotifCandidates,
              alreadyShownIds: shownDeviceNotifIds,
              isInitialLoad: isInitialSnapshot,
              notificationsEnabled: notificationsEnabledRef.current,
            });

            const shownChanged =
              nextShownIds.length !== shownDeviceNotifIds.length ||
              nextShownIds.some((id, idx) => id !== shownDeviceNotifIds[idx]);
            shownDeviceNotifIds = nextShownIds;
            if (shownChanged) {
              try {
                localStorage.setItem(shownStorageKey, JSON.stringify(nextShownIds));
              } catch {
                // ignore storage quota errors
              }
            }

            isInitialSnapshot = false;

            for (const item of toFire) {
              const payload = buildDeviceNotificationPayload(item, 'bn');
              void triggerImmediateSystemNotification(payload);
            }
          } else if (!snapshot.metadata.fromCache) {
            isInitialSnapshot = false;
            setNotifications([]);
            setCachedViewData(notifCacheKey, []);
          }
        },
        (err) => {
          console.warn('[Firestore Notifications listener notice]:', err);
        }
      );

      return () => unsubNotifs();
    } catch (err) {
      console.warn('[Firestore setup notifications notice]:', err);
    }
  }, [authInitializing, currentUser?.uid, currentUser?.role, currentUser?.notificationsLastReadAt]);

  // FCM Token Registration for Logged-In Student Devices
  useEffect(() => {
    if (currentUser?.uid && currentUser.role !== 'admin') {
      initFCMAndSaveToken(currentUser.uid).catch((err) => {
        console.warn('[FCM Token Register notice]:', err);
      });
    }
  }, [currentUser?.uid, currentUser?.role]);

  const showToast = useCallback((text: string, type: 'success' | 'info' | 'error' | 'warning' = 'info') => {
    emitToast(text, type);
  }, []);

  const navigateTo = useCallback((view: ScreenView, payload?: any) => {
    startTransition(() => {
      if (view === 'main' || view === 'welcome') {
        clearCatalogParamsFromBrowserUrl();
      }
      const nextCourseId =
        payload && typeof payload === 'object' && 'courseId' in payload
          ? (payload.courseId ?? null)
          : selectedCourseIdRef.current;
      const nextPlatformId =
        payload && typeof payload === 'object' && 'platformId' in payload
          ? (payload.platformId ?? null)
          : selectedPlatformIdRef.current;
      const nextInstructorId =
        payload && typeof payload === 'object' && 'instructorId' in payload
          ? (payload.instructorId ?? null)
          : selectedInstructorIdRef.current;

      const cleanedStack =
        view !== 'splash'
          ? navSnapshotStackRef.current.filter((item) => item.view !== 'splash')
          : navSnapshotStackRef.current;
      navSnapshotStackRef.current = [
        ...cleanedStack,
        {
          view,
          courseId: nextCourseId,
          platformId: nextPlatformId,
          instructorId: nextInstructorId,
        },
      ];

      setViewHistory((prev) => {
        const cleaned = view !== 'splash' ? prev.filter((v) => v !== 'splash') : prev;
        const next = [...cleaned, view];
        try {
          if (typeof window !== 'undefined' && window.history) {
            window.history.pushState(
              { nexoraApp: true, view, tab: activeTab, depth: next.length },
              '',
              window.location.pathname + window.location.search
            );
          }
        } catch (e) {
          console.warn('[Navigation] History push notice:', e);
        }
        return next;
      });
      setCurrentView(view);
    });
  }, [activeTab]);

  const goBack = useCallback(() => {
    startTransition(() => {
      if (viewHistory.length > 1) {
        const nextHistory = [...viewHistory];
        nextHistory.pop(); // remove current
        const prevView = nextHistory[nextHistory.length - 1];
        if (navSnapshotStackRef.current.length > 1) {
          navSnapshotStackRef.current = navSnapshotStackRef.current.slice(0, -1);
          const restored = navSnapshotStackRef.current[navSnapshotStackRef.current.length - 1];
          if (restored) {
            selectedCourseIdRef.current = restored.courseId;
            selectedPlatformIdRef.current = restored.platformId;
            selectedInstructorIdRef.current = restored.instructorId;
            setSelectedCourseId(restored.courseId);
            setSelectedPlatformId(restored.platformId);
            setSelectedInstructorId(restored.instructorId);
          }
        }
        setViewHistory(nextHistory);
        setCurrentView(prevView);
      } else if (currentView !== 'main' && currentView !== 'welcome' && currentView !== 'splash') {
        navSnapshotStackRef.current = [{ view: 'main', courseId: null, platformId: null, instructorId: null }];
        setCurrentView('main');
        setViewHistory(['main']);
      } else if (activeTab !== 'home') {
        setActiveTabState('home');
        navSnapshotStackRef.current = [{ view: 'main', courseId: null, platformId: null, instructorId: null }];
        setCurrentView('main');
        setViewHistory(['main']);
      } else {
        setCurrentView('main');
      }
    });
  }, [viewHistory, currentView, activeTab]);

  const setActiveTab = useCallback((tab: NavigationTab) => {
    const resolvedTab: NavigationTab = tab === 'performance' ? 'account' : tab;
    if (resolvedTab === activeTab && currentView === 'main' && tab !== 'performance') {
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }
    startTransition(() => {
      if (tab === 'performance') {
        setAccountSubTab('performance');
      }
      setActiveTabState(resolvedTab);
      if (currentView !== 'main') {
        setCurrentView('main');
      }
      setViewHistory((prev) => (prev.length === 1 && prev[0] === 'main' ? prev : ['main']));
    });
    try {
      if (typeof window !== 'undefined' && window.history && resolvedTab !== 'home') {
        window.history.pushState(
          { nexoraApp: true, view: 'main', tab: resolvedTab, depth: 1 },
          '',
          window.location.pathname + window.location.search
        );
      }
    } catch (e) {
      console.warn('[Navigation] Tab history push notice:', e);
    }
  }, [activeTab, currentView]);

  const openEbookDetails = useCallback((ebookId: string, options?: { preview?: boolean; ebook?: Ebook; fullscreen?: boolean }) => {
    const cleanId = (ebookId || '').trim();
    if (!cleanId) return;
    setSelectedEbookId(cleanId);
    setSelectedEbookSnapshot(options?.ebook && options.ebook.id === cleanId ? options.ebook : null);
    setEbookDetailsPreviewMode(Boolean(options?.preview));
    setEbookDetailsAutoFullscreen(Boolean(options?.fullscreen));
    navigateTo('ebook_details');
  }, [navigateTo]);

  const openAccountPerformance = useCallback(() => {
    startTransition(() => {
      setAccountSubTab('performance');
    });
    setActiveTab('account');
  }, [setActiveTab]);

  const openCoursesByCategory = useCallback((categoryId: string) => {
    const cleanId = (categoryId || '').trim();
    if (cleanId) {
      coursesCategoryReqNonceRef.current += 1;
      setRequestedCoursesCategory({
        categoryId: cleanId,
        nonce: coursesCategoryReqNonceRef.current,
      });
    }
    setActiveTab('courses');
  }, [setActiveTab]);

  const clearRequestedCoursesCategory = useCallback((nonce: number) => {
    setRequestedCoursesCategory((prev) => (prev && prev.nonce === nonce ? null : prev));
  }, []);

  // Sync Android WebView and browser popstate back events
  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Initial root history state registration
    try {
      if (window.history && !window.history.state?.nexoraApp) {
        window.history.replaceState(
          { nexoraApp: true, view: currentView, tab: activeTab, depth: 0 },
          '',
          window.location.href
        );
      }
    } catch {}

    const handlePopState = (event: PopStateEvent) => {
      // 1. Check if an active overlay / modal handler intercepts the back action
      if (executeTopBackHandler()) {
        try {
          window.history.pushState(
            { nexoraApp: true, view: currentView, tab: activeTab, depth: viewHistory.length },
            '',
            window.location.pathname + window.location.search
          );
        } catch {}
        return;
      }

      // 2. If state contains destination view, navigate accordingly
      const state = event.state;
      if (state && state.nexoraApp) {
        if (state.view) {
          setCurrentView(state.view);
        }
        if (state.tab) {
          setActiveTabState(state.tab);
        }
        setViewHistory((prev) => {
          if (prev.length > 1) {
            const next = [...prev];
            next.pop();
            return next;
          }
          return [state.view || 'main'];
        });
        return;
      }

      // 3. Fallback to in-app back logic
      if (viewHistory.length > 1) {
        const nextHistory = [...viewHistory];
        nextHistory.pop();
        const prevView = nextHistory[nextHistory.length - 1];
        setViewHistory(nextHistory);
        setCurrentView(prevView);
      } else if (currentView !== 'main' && currentView !== 'welcome' && currentView !== 'splash') {
        setCurrentView('main');
        setViewHistory(['main']);
      } else if (activeTab !== 'home') {
        setActiveTabState('home');
        setViewHistory(['main']);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [currentView, activeTab, viewHistory]);

  // Auth Methods with Firebase SDK
  const waitPendingLogoutIfAny = async () => {
    if (pendingLogoutRef.current) {
      await withAuthTimeout(pendingLogoutRef.current, 1500, 'LOGOUT_WAIT_TIMEOUT').catch(() => {});
      pendingLogoutRef.current = null;
    }
  };

  const loginWithGoogle = async (): Promise<FirebaseUser | null> => {
    setAuthLoading(true);
    manualAuthInProgressRef.current = true;
    try {
      await waitPendingLogoutIfAny();
      let user: FirebaseUser | null = null;

      // On native Android APK, use Google Play Services native account picker exclusively.
      // Never redirect to external Chrome on https://localhost (it cannot return to the APK).
      if (isNativeAndroid()) {
        const idToken = await nativeGoogleSignIn();
        if (!idToken) {
          return null;
        }
        const credential = GoogleAuthProvider.credential(idToken);
        try {
          const userCred = await withAuthTimeout(
            signInWithCredential(auth, credential),
            15000,
            'GOOGLE_CREDENTIAL_TIMEOUT'
          );
          user = userCred.user;
        } catch (credErr: any) {
          if (credErr?.code === 'auth/account-exists-with-different-credential') {
            const conflictEmail = String(credErr?.customData?.email || '')
              .replace(/\s+/g, '')
              .toLowerCase();
            credErr.pendingCredential = credential;
            credErr.email = conflictEmail;
            setPendingAuthConflict({
              email: conflictEmail,
              pendingCredential: credential,
            });
          }
          throw credErr;
        }
      } else {
        // Web / PWA Google Sign-In
        try {
          const result = await signInWithPopup(auth, googleProvider);
          user = result.user;
        } catch (popupErr: any) {
          if (popupErr?.code === 'auth/account-exists-with-different-credential') {
            const pendingCred = GoogleAuthProvider.credentialFromError(popupErr);
            const conflictEmail = String(popupErr?.customData?.email || '')
              .replace(/\s+/g, '')
              .toLowerCase();
            popupErr.pendingCredential = pendingCred;
            popupErr.email = conflictEmail;
            setPendingAuthConflict({
              email: conflictEmail,
              pendingCredential: pendingCred,
            });
            throw popupErr;
          }

          if (
            popupErr?.code === 'auth/popup-closed-by-user' ||
            popupErr?.code === 'auth/cancelled-popup-request'
          ) {
            console.log('[Google Auth] Sign-in window closed by user.');
            return null;
          }

          if (popupErr?.code === 'auth/unauthorized-domain') {
            const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'current domain';
            console.warn(
              `[Google Auth] Domain "${currentHost}" is not authorized in Firebase Console.`
            );
            throw popupErr;
          }

          if (
            popupErr?.code === 'auth/popup-blocked' ||
            popupErr?.code === 'auth/operation-not-supported-in-this-environment'
          ) {
            console.log('[Google Auth] Popup blocked on web, attempting redirect...');
            await signInWithRedirect(auth, googleProvider);
            return null;
          }
          throw popupErr;
        }
      }

      if (user) {
        try {
          await registerOrValidateSession(user.uid, currentSessionId);
        } catch (sessionErr: any) {
          if (sessionErr?.code === 'DEVICE_LIMIT_FULL') {
            await signOut(auth).catch(() => {});
            setCurrentUser(null);
            throw sessionErr;
          }
        }

        console.log('[Google Auth] Sign-in successful for:', user.email, 'UID:', user.uid);
        const profile = await syncUserProfileSafely(user);
        setPendingAuthConflict(null);
        setCurrentUser(profile);
        if (!deferMainNavigationRef.current && currentViewRef.current === 'welcome') {
          setCurrentView('main');
          setActiveTabState('home');
          setViewHistory(['main']);
        }
        return user;
      }
      return null;
    } catch (err: any) {
      const code = err?.code || '';
      const expectedCodes = new Set([
        'auth/popup-closed-by-user',
        'auth/cancelled-popup-request',
        'auth/unauthorized-domain',
        'auth/native-google-not-configured',
        'auth/native-google-sha1-mismatch',
        'auth/account-exists-with-different-credential',
        'DEVICE_LIMIT_FULL',
      ]);
      if (expectedCodes.has(code)) {
        console.warn('[Google Auth] Sign-in notice:', code);
      } else {
        console.error('[Google Auth] Sign-in failed:', err);
      }
      throw err;
    } finally {
      manualAuthInProgressRef.current = false;
      setAuthLoading(false);
    }
  };

  const loginWithEmail = async (email: string, password: string): Promise<FirebaseUser | null> => {
    setAuthLoading(true);
    manualAuthInProgressRef.current = true;
    try {
      await waitPendingLogoutIfAny();
      const cleanEmail = normalizeEmail(email);
      const userCred = await withAuthTimeout(
        signInWithEmailAndPassword(auth, cleanEmail, password),
        15000,
        'EMAIL_LOGIN_TIMEOUT'
      );
      const user = userCred.user;
      if (user) {
        try {
          await registerOrValidateSession(user.uid, currentSessionId);
        } catch (sessionErr: any) {
          if (sessionErr?.code === 'DEVICE_LIMIT_FULL') {
            await signOut(auth).catch(() => {});
            setCurrentUser(null);
            throw sessionErr;
          }
        }

        console.log('[Email Auth] Sign-in successful for:', user.email, 'UID:', user.uid);
        const profile = await syncUserProfileSafely(user);
        setCurrentUser(profile);
        if (!deferMainNavigationRef.current && currentViewRef.current === 'welcome') {
          setCurrentView('main');
          setActiveTabState('home');
          setViewHistory(['main']);
        }
        return user;
      }
      return null;
    } catch (err: any) {
      if (err?.message === 'EMAIL_LOGIN_TIMEOUT') {
        const netErr: any = new Error('Network request timed out.');
        netErr.code = 'auth/network-request-failed';
        throw netErr;
      }
      const code = err?.code || '';
      const expectedCodes = new Set([
        'auth/invalid-credential',
        'auth/invalid-login-credentials',
        'auth/wrong-password',
        'auth/user-not-found',
        'auth/invalid-email',
        'auth/user-disabled',
        'auth/too-many-requests',
        'auth/operation-not-allowed',
        'DEVICE_LIMIT_FULL',
      ]);
      if (expectedCodes.has(code)) {
        console.warn('[Email Auth] Sign-in notice:', code);
      } else {
        console.error('[Email Auth] Sign-in failed:', err);
      }
      throw err;
    } finally {
      manualAuthInProgressRef.current = false;
      setAuthLoading(false);
    }
  };

  /**
   * Resolves `auth/account-exists-with-different-credential` cleanly without a premature unmount race:
   * 1. Authenticates the existing Email/Password account (preserving its Firebase UID & Admin/Student records).
   * 2. Links the pending Google credential BEFORE updating currentUser or navigating away from Welcome/Admin Confirm.
   * 3. Handles `auth/credential-already-in-use` safely without deleting or merging either account.
   */
  const resolveCredentialConflictWithEmail = async (
    email: string,
    password: string,
    pendingCredential?: AuthCredential | null,
    options?: { stayOnCurrentView?: boolean }
  ): Promise<ConflictResolutionResult> => {
    setAuthLoading(true);
    manualAuthInProgressRef.current = true;
    deferMainNavigationRef.current = true;
    try {
      await waitPendingLogoutIfAny();
      const cleanEmail = normalizeEmail(email);
      const credToLink = pendingCredential ?? pendingAuthConflict?.pendingCredential ?? null;
      const emailCred = EmailAuthProvider.credential(cleanEmail, password);

      const userCred = await withAuthTimeout(
        signInWithEmailAndPassword(auth, cleanEmail, password),
        15000,
        'EMAIL_LOGIN_TIMEOUT'
      );
      const user = userCred.user;
      if (!user) {
        throw new Error('Authentication failed.');
      }

      try {
        await registerOrValidateSession(user.uid, currentSessionId);
      } catch (sessionErr: any) {
        if (sessionErr?.code === 'DEVICE_LIMIT_FULL') {
          await signOut(auth).catch(() => {});
          setCurrentUser(null);
          throw sessionErr;
        }
      }

      let linked = false;
      let alreadyLinkedToOther = false;
      let linkErrorCode: string | undefined;

      if (credToLink) {
        try {
          await linkWithCredential(user, credToLink);
          await user.reload().catch(() => {});
          await user.getIdToken(true).catch(() => {});
          linked = true;
          console.log('[Auth] Conflict resolved & Google credential linked to preserved UID:', user.uid);
        } catch (linkErr: any) {
          linkErrorCode = linkErr?.code || '';
          if (linkErrorCode === 'auth/provider-already-linked') {
            await user.reload().catch(() => {});
            await user.getIdToken(true).catch(() => {});
            linked = true;
          } else if (linkErrorCode === 'auth/credential-already-in-use') {
            // Automatically detach google.com from any legacy split UID sharing the exact verified Gmail
            // and re-attach onto the canonical Email UID A, preserving UID A & its NX ID.
            alreadyLinkedToOther = true;
            try {
              const splitRes = await withAuthTimeout(
                signInWithCredential(auth, credToLink),
                12000,
                'SPLIT_GOOGLE_RECOVER_TIMEOUT'
              );
              const splitUser = splitRes.user;
              if (
                splitUser &&
                splitUser.uid !== user.uid &&
                normalizeEmail(splitUser.email) === cleanEmail &&
                (splitUser.emailVerified || splitUser.providerData.some((p) => p.providerId === 'google.com'))
              ) {
                await unlink(splitUser, GoogleAuthProvider.PROVIDER_ID);
                const restoredA = await withAuthTimeout(
                  signInWithCredential(auth, emailCred),
                  12000,
                  'RESTORE_CANONICAL_TIMEOUT'
                );
                try {
                  await linkWithCredential(restoredA.user, credToLink);
                  linked = true;
                  alreadyLinkedToOther = false;
                } catch {
                  // OAuth token may be single-use; attempt direct re-link cleanly on native/web
                  try {
                    if (isNativeAndroid()) {
                      const freshTok = await nativeGoogleSignIn();
                      if (freshTok) {
                        await linkWithCredential(restoredA.user, GoogleAuthProvider.credential(freshTok));
                        linked = true;
                        alreadyLinkedToOther = false;
                      }
                    } else {
                      await linkWithPopup(restoredA.user, googleProvider);
                      linked = true;
                      alreadyLinkedToOther = false;
                    }
                  } catch {
                    // Canonical UID A remains signed in; duplicate Google provider already detached from UID B
                  }
                }
              }
            } catch (recoverErr) {
              console.warn('[Auth] Auto-unify split Google notice:', recoverErr);
            } finally {
              if (auth.currentUser?.uid !== user.uid) {
                await signInWithCredential(auth, emailCred).catch(() => {});
              }
            }
          } else {
            console.warn('[Auth] Conflict credential link notice:', linkErr);
          }
        }
      }

      const refreshedUser = auth.currentUser || user;
      const profile = await syncUserProfileSafely(refreshedUser);
      setPendingAuthConflict(null);
      setHoldWelcomeRedirect(false);
      setCurrentUser(profile);

      if (!options?.stayOnCurrentView && currentViewRef.current === 'welcome') {
        setCurrentView('main');
        setActiveTabState('home');
        setViewHistory(['main']);
      }

      return {
        user: refreshedUser,
        linked,
        alreadyLinkedToOther,
        linkErrorCode,
      };
    } catch (err: any) {
      if (err?.message === 'EMAIL_LOGIN_TIMEOUT') {
        const netErr: any = new Error('Network request timed out.');
        netErr.code = 'auth/network-request-failed';
        throw netErr;
      }
      throw err;
    } finally {
      deferMainNavigationRef.current = false;
      manualAuthInProgressRef.current = false;
      setAuthLoading(false);
    }
  };

  /**
   * 100% Free Client-SDK Dual-Proof Split-UID Recovery:
   * Safely unifies a legacy split-UID setup where UID A has Email/Password (canonical account
   * preserving Admin/Super Admin roles, /admins/{uid}, enrollments, and wallet) and UID B has
   * Google Sign-In (`google.com`) under the exact same verified email.
   *
   * Security & Safety guarantees:
   * - Requires interactive proof of Email/Password (UID A) AND interactive Google Sign-In (UID B).
   * - Never deletes any Firebase Auth user or Firestore document.
   * - Never merges solely by unverified email match.
   * - Always restores canonical UID A session in `finally` if anything fails or is cancelled.
   */
  const recoverSplitGoogleToEmailAccount = async (params: {
    email: string;
    password: string;
    stayOnCurrentView?: boolean;
  }): Promise<SplitRecoveryResult> => {
    const cleanEmail = params.email.replace(/\s+/g, '').toLowerCase().trim();
    const cleanPassword = params.password;
    if (!cleanEmail || !cleanPassword) {
      const err: any = new Error('Email and password are required to verify ownership.');
      err.code = 'auth/invalid-credential';
      throw err;
    }

    setAuthLoading(true);
    manualAuthInProgressRef.current = true;
    deferMainNavigationRef.current = true;

    const emailCred = EmailAuthProvider.credential(cleanEmail, cleanPassword);
    let canonicalUid = '';
    let canonicalUser: FirebaseUser | null = null;
    let duplicateUid: string | undefined;

    try {
      await waitPendingLogoutIfAny();

      // Step 1: Verify ownership of canonical Email/Password UID A
      const currentFb = auth.currentUser;
      const isAlreadySignedInAsCanonicalEmail =
        Boolean(currentFb) &&
        (currentFb!.email || '').replace(/\s+/g, '').toLowerCase().trim() === cleanEmail &&
        currentFb!.providerData.some((p) => p.providerId === 'password');

      if (isAlreadySignedInAsCanonicalEmail && currentFb) {
        const reauth = await withAuthTimeout(
          reauthenticateWithCredential(currentFb, emailCred),
          15000,
          'REAUTH_TIMEOUT'
        );
        canonicalUser = reauth.user;
      } else {
        // If currently signed into UID B on this device, detach this device's ephemeral session slot on B first
        if (currentFb?.uid) {
          await withAuthTimeout(
            revokeUserSession(currentFb.uid, currentSessionId, 'split_uid_recovery_switch'),
            1200,
            'SESSION_REVOKE_TIMEOUT'
          ).catch(() => {});
        }
        const signInA = await withAuthTimeout(
          signInWithEmailAndPassword(auth, cleanEmail, cleanPassword),
          15000,
          'EMAIL_LOGIN_TIMEOUT'
        );
        canonicalUser = signInA.user;
      }

      if (!canonicalUser) {
        throw new Error('Could not verify Email/Password account ownership.');
      }
      canonicalUid = canonicalUser.uid;

      // Step 2: Obtain live proof of duplicate Google UID B ownership
      let googleSignedInUser: FirebaseUser | null = null;
      try {
        if (isNativeAndroid()) {
          const idToken = await nativeGoogleSignIn();
          if (!idToken) {
            const cancelErr: any = new Error('Google verification cancelled.');
            cancelErr.code = 'auth/popup-closed-by-user';
            throw cancelErr;
          }
          const gCred = GoogleAuthProvider.credential(idToken);
          const gRes = await withAuthTimeout(
            signInWithCredential(auth, gCred),
            15000,
            'GOOGLE_CREDENTIAL_TIMEOUT'
          );
          googleSignedInUser = gRes.user;
        } else {
          const popupRes = await signInWithPopup(auth, googleProvider);
          googleSignedInUser = popupRes.user;
        }
      } catch (gErr: any) {
        // Always ensure user is restored to canonical UID A
        await signInWithCredential(auth, emailCred).catch(() => {});
        const code = gErr?.code || '';
        if (code === 'auth/popup-blocked' || code === 'auth/cancelled-popup-request') {
          const restoredProfile = await syncUserProfileSafely(auth.currentUser || canonicalUser);
          setCurrentUser(restoredProfile);
          return {
            success: false,
            canonicalUid,
            googleLinked: false,
            needsGooglePopupVerifyClick: true,
            errorCode: code,
          };
        }
        throw gErr;
      }

      if (!googleSignedInUser) {
        await signInWithCredential(auth, emailCred).catch(() => {});
        return {
          success: false,
          canonicalUid,
          googleLinked: false,
          errorCode: 'auth/popup-closed-by-user',
        };
      }

      // Verify exact email match & verified identity strictly before touching Google provider
      const googleEmail = (googleSignedInUser.email || '').replace(/\s+/g, '').toLowerCase().trim();
      const hasGoogleProvider = googleSignedInUser.providerData.some(
        (p) => p.providerId === GoogleAuthProvider.PROVIDER_ID
      );
      if (googleEmail !== cleanEmail || (!googleSignedInUser.emailVerified && !hasGoogleProvider)) {
        await signInWithCredential(auth, emailCred).catch(() => {});
        const mismatchErr: any = new Error(
          'নির্বাচিত গুগল অ্যাকাউন্টটির ইমেইল আপনার মূল অ্যাকাউন্টের সাথে মিলছে না।'
        );
        mismatchErr.code = 'auth/email-mismatch';
        throw mismatchErr;
      }

      // If Firebase already signed directly into canonical UID A, linking is already done!
      if (googleSignedInUser.uid === canonicalUid) {
        const finalUserA = auth.currentUser || googleSignedInUser;
        await finalUserA.getIdToken(true).catch(() => {});
        await finalUserA.reload().catch(() => {});
        await registerOrValidateSession(finalUserA.uid, currentSessionId).catch(() => {});
        const profile = await syncUserProfileSafely(finalUserA);
        setPendingAuthConflict(null);
        setCurrentUser(profile);
        if (!params.stayOnCurrentView && currentViewRef.current === 'welcome') {
          setCurrentView('main');
          setActiveTabState('home');
          setViewHistory(['main']);
        }
        return {
          success: true,
          canonicalUid,
          googleLinked: true,
        };
      }

      // Step 3: Unlink `google.com` ONLY from duplicate UID B (never delete UID B or Firestore docs!)
      duplicateUid = googleSignedInUser.uid;
      await unlink(googleSignedInUser, GoogleAuthProvider.PROVIDER_ID);
      console.log('[Auth Recovery] Unlinked google.com from duplicate UID:', duplicateUid);

      // Step 4: Restore canonical UID A session immediately
      const restoredCredA = await withAuthTimeout(
        signInWithCredential(auth, emailCred),
        15000,
        'RESTORE_CANONICAL_TIMEOUT'
      );
      const restoredUserA = restoredCredA.user;

      // Step 5: Link Google provider cleanly onto canonical UID A
      let googleLinked = false;
      let needsGoogleReconnectClick = false;
      try {
        if (isNativeAndroid()) {
          const freshIdToken = await nativeGoogleSignIn();
          if (freshIdToken) {
            await linkWithCredential(restoredUserA, GoogleAuthProvider.credential(freshIdToken));
            googleLinked = true;
          } else {
            needsGoogleReconnectClick = true;
          }
        } else {
          await linkWithPopup(restoredUserA, googleProvider);
          googleLinked = true;
        }
      } catch (relinkErr: any) {
        const relinkCode = relinkErr?.code || '';
        if (relinkCode === 'auth/provider-already-linked') {
          googleLinked = true;
        } else if (
          relinkCode === 'auth/popup-blocked' ||
          relinkCode === 'auth/cancelled-popup-request' ||
          relinkCode === 'auth/popup-closed-by-user'
        ) {
          needsGoogleReconnectClick = true;
        } else {
          console.warn('[Auth Recovery] Post-unlink Google attach notice:', relinkErr);
          needsGoogleReconnectClick = true;
        }
      }

      const finalUser = auth.currentUser || restoredUserA;
      await finalUser.getIdToken(true).catch(() => {});
      await finalUser.reload().catch(() => {});
      await registerOrValidateSession(finalUser.uid, currentSessionId).catch(() => {});
      const profile = await syncUserProfileSafely(finalUser);
      setPendingAuthConflict(null);
      if (googleLinked && !needsGoogleReconnectClick) {
        setHoldWelcomeRedirect(false);
      } else if (needsGoogleReconnectClick && !params.stayOnCurrentView) {
        setHoldWelcomeRedirect(true);
      }
      setCurrentUser(profile);

      if (
        !params.stayOnCurrentView &&
        googleLinked &&
        !needsGoogleReconnectClick &&
        currentViewRef.current === 'welcome'
      ) {
        setCurrentView('main');
        setActiveTabState('home');
        setViewHistory(['main']);
      }

      return {
        success: true,
        canonicalUid: finalUser.uid,
        unlinkedDuplicateUid: duplicateUid,
        googleLinked,
        needsGoogleReconnectClick,
      };
    } catch (err: any) {
      // Safety net: never leave user stranded on duplicate UID B if canonical UID A was verified
      if (canonicalUid && auth.currentUser?.uid !== canonicalUid) {
        await signInWithCredential(auth, emailCred).catch(() => {});
      }
      if (err?.message === 'EMAIL_LOGIN_TIMEOUT' || err?.message === 'REAUTH_TIMEOUT') {
        const netErr: any = new Error('Network request timed out.');
        netErr.code = 'auth/network-request-failed';
        throw netErr;
      }
      throw err;
    } finally {
      deferMainNavigationRef.current = false;
      manualAuthInProgressRef.current = false;
      setAuthLoading(false);
    }
  };

  const registerWithEmail = async (
    email: string,
    password: string,
    name?: string
  ): Promise<FirebaseUser | null> => {
    setAuthLoading(true);
    manualAuthInProgressRef.current = true;
    try {
      await waitPendingLogoutIfAny();
      const cleanName = (name || '').trim();
      const cleanEmail = normalizeEmail(email);

      // 100% Free Client-SDK registration:
      // With Firebase's "Link accounts that use the same email" (ONE_ACCOUNT_PER_EMAIL)
      // policy enabled on project nexora-2023, Firebase Auth natively enforces email
      // uniqueness across both Email/Password and Google providers and rejects duplicate
      // registrations with `auth/email-already-in-use` without unauthenticated Firestore
      // reads or paid backend Admin SDK endpoints.
      const userCred = await withAuthTimeout(
        createUserWithEmailAndPassword(auth, cleanEmail, password),
        15000,
        'EMAIL_REGISTER_TIMEOUT'
      );
      const user = userCred.user;
      if (user) {
        if (cleanName) {
          await withAuthTimeout(
            updateProfile(user, { displayName: cleanName }),
            2500,
            'PROFILE_NAME_TIMEOUT'
          ).catch((profileErr) => {
            console.warn('[Email Auth] Display name update notice:', profileErr);
          });
        }

        try {
          await registerOrValidateSession(user.uid, currentSessionId);
        } catch (sessionErr: any) {
          if (sessionErr?.code === 'DEVICE_LIMIT_FULL') {
            await signOut(auth).catch(() => {});
            setCurrentUser(null);
            throw sessionErr;
          }
        }

        console.log('[Email Auth] Registration successful for:', user.email, 'UID:', user.uid);
        const profile = await syncUserProfileSafely(user, cleanName);
        setCurrentUser(profile);
        setCurrentView('main');
        setActiveTabState('home');
        setViewHistory(['main']);
        return user;
      }
      return null;
    } catch (err: any) {
      if (err?.message === 'EMAIL_REGISTER_TIMEOUT') {
        const netErr: any = new Error('Network request timed out.');
        netErr.code = 'auth/network-request-failed';
        throw netErr;
      }
      const code = err?.code || '';
      const expectedCodes = new Set([
        'auth/email-already-in-use',
        'auth/invalid-email',
        'auth/weak-password',
        'auth/password-does-not-meet-requirements',
        'auth/operation-not-allowed',
        'DEVICE_LIMIT_FULL',
      ]);
      if (expectedCodes.has(code)) {
        console.warn('[Email Auth] Registration notice:', code);
      } else {
        console.error('[Email Auth] Registration failed:', err);
      }
      throw err;
    } finally {
      manualAuthInProgressRef.current = false;
      setAuthLoading(false);
    }
  };

  const linkEmailPasswordToAccount = async (email: string, password: string): Promise<boolean> => {
    const currentUserFb = auth.currentUser;
    if (!currentUserFb) {
      throw new Error('No authenticated user found for account linking.');
    }
    setAuthLoading(true);
    try {
      const cleanEmail = email.replace(/\s+/g, '').toLowerCase().trim();
      const credential = EmailAuthProvider.credential(cleanEmail, password);
      await linkWithCredential(currentUserFb, credential);
      const refreshed = auth.currentUser || currentUserFb;
      await refreshed.getIdToken(true).catch(() => {});
      await refreshed.reload().catch(() => {});
      const updatedProfile = await syncUserProfileSafely(refreshed);
      setCurrentUser(updatedProfile);
      console.log('[Auth] Successfully linked Email/Password credential to UID:', refreshed.uid);
      return true;
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/provider-already-linked') {
        const refreshed = auth.currentUser || currentUserFb;
        await refreshed.getIdToken(true).catch(() => {});
        await refreshed.reload().catch(() => {});
        const updatedProfile = await syncUserProfileSafely(refreshed);
        setCurrentUser(updatedProfile);
        return true;
      }
      const expectedPasswordLinkCodes = new Set([
        'auth/credential-already-in-use',
        'auth/email-already-in-use',
        'auth/requires-recent-login',
        'auth/weak-password',
        'auth/password-does-not-meet-requirements',
      ]);
      if (expectedPasswordLinkCodes.has(code)) {
        console.warn('[Auth] Email/Password link notice:', code);
      } else {
        console.error('[Auth] Failed to link Email/Password:', err);
      }
      if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
        const conflictErr: any = new Error(
          'এই ইমেইল ও পাসওয়ার্ডটি ইতিমধ্যে অন্য একটি মূল অ্যাকাউন্টে ব্যবহৃত হচ্ছে।'
        );
        conflictErr.code = code;
        throw conflictErr;
      } else if (code === 'auth/requires-recent-login') {
        const recentErr: any = new Error('নিরাপত্তার কারণে পুনরায় লগইন করে তারপর চেষ্টা করুন।');
        recentErr.code = code;
        throw recentErr;
      }
      throw err;
    } finally {
      setAuthLoading(false);
    }
  };

  const linkGoogleAccount = async (): Promise<boolean> => {
    const currentUserFb = auth.currentUser;
    if (!currentUserFb) {
      throw new Error('No authenticated user found for account linking.');
    }
    setAuthLoading(true);
    try {
      if (isNativeAndroid()) {
        const idToken = await nativeGoogleSignIn();
        if (!idToken) return false;
        const credential = GoogleAuthProvider.credential(idToken);
        await linkWithCredential(currentUserFb, credential);
      } else {
        await linkWithPopup(currentUserFb, googleProvider);
      }
      const refreshed = auth.currentUser || currentUserFb;
      await refreshed.getIdToken(true).catch(() => {});
      await refreshed.reload().catch(() => {});
      const updatedProfile = await syncUserProfileSafely(refreshed);
      setHoldWelcomeRedirect(false);
      setCurrentUser(updatedProfile);
      console.log('[Auth] Successfully linked Google credential to UID:', refreshed.uid);
      return true;
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return false;
      }
      if (code === 'auth/provider-already-linked') {
        const refreshed = auth.currentUser || currentUserFb;
        await refreshed.getIdToken(true).catch(() => {});
        await refreshed.reload().catch(() => {});
        const updatedProfile = await syncUserProfileSafely(refreshed);
        setHoldWelcomeRedirect(false);
        setCurrentUser(updatedProfile);
        return true;
      }
      const expectedGoogleLinkCodes = new Set([
        'auth/credential-already-in-use',
        'auth/email-already-in-use',
        'auth/requires-recent-login',
        'auth/popup-blocked',
        'auth/native-google-not-configured',
        'auth/native-google-sha1-mismatch',
      ]);
      if (expectedGoogleLinkCodes.has(code)) {
        console.warn('[Auth] Google link notice:', code);
      } else {
        console.error('[Auth] Failed to link Google account:', err);
      }
      if (code === 'auth/credential-already-in-use') {
        const dupErr: any = new Error('এই গুগল অ্যাকাউন্টটি ইতিমধ্যে অন্য একটি অ্যাকাউন্টে যুক্ত রয়েছে।');
        dupErr.code = code;
        throw dupErr;
      } else if (code === 'auth/requires-recent-login') {
        const recentErr: any = new Error('নিরাপত্তার কারণে পুনরায় লগইন করে তারপর আবার চেষ্টা করুন।');
        recentErr.code = code;
        throw recentErr;
      } else if (code === 'auth/popup-blocked') {
        const popupErr: any = new Error('ব্রাউজার গুগল পপআপ ব্লক করেছে। অনুগ্রহ করে পপআপ অনুমতি দিয়ে আবার ক্লিক করুন।');
        popupErr.code = code;
        throw popupErr;
      }
      throw err;
    } finally {
      setAuthLoading(false);
    }
  };

  const resetPasswordEmail = async (email: string): Promise<void> => {
    setAuthLoading(true);
    try {
      const cleanEmail = normalizeEmail(email);
      await sendPasswordResetEmail(auth, cleanEmail);
      console.log('[Email Auth] Password reset email sent to:', cleanEmail);
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/invalid-email' || code === 'auth/user-not-found') {
        console.warn('[Email Auth] Password reset notice:', code);
      } else {
        console.error('[Email Auth] Password reset failed:', err);
      }
      throw err;
    } finally {
      setAuthLoading(false);
    }
  };

  const logoutUser = async () => {
    const uidToRevoke = currentUser?.uid;
    const sessionToRevoke = currentSessionId;

    // Reset UI immediately with zero loading state or blocking spinners
    try {
      localStorage.removeItem('nexora_last_auth_user');
    } catch {}
    clearAllUserViewCaches();
    resetFirebaseReadingIsolation();
    void clearPaidEbookPdfCacheForUser(uidToRevoke);
    if (uidToRevoke) {
      clearPaidEbookDriveUrlsForUser(uidToRevoke);
    }
    prevAuthUidRef.current = null;
    setAuthLoading(false);
    manualAuthInProgressRef.current = false;
    setCurrentUser(null);
    setMyCourseAccessRecords({});
    setActiveSessions([]);
    setSelectedCourseId(null);
    setSelectedCombo(null);
    setComboEnrollments([]);
    setEnrollmentModalCourse(null);
    setEnrollmentModalCombo(null);
    setSelectedClassId(null);
    setSelectedSlide(null);
    setSelectedLiveClass(null);
    setCurrentView('welcome');
    setActiveTabState('home');
    setViewHistory(['welcome']);
    showToast('আপনি সফলভাবে লগআউট করেছেন', 'info');

    const cleanupPromise = (async () => {
      try {
        if (uidToRevoke && sessionToRevoke) {
          await withAuthTimeout(
            revokeUserSession(uidToRevoke, sessionToRevoke, 'user_logout'),
            1200,
            'LOGOUT_REVOKE_TIMEOUT'
          ).catch(() => {});
        }
        if (uidToRevoke) {
          await unregisterCurrentDeviceToken(uidToRevoke).catch(() => {});
          await unregisterNativeDeviceToken(uidToRevoke).catch(() => {});
        }
        await nativeGoogleSignOut().catch(() => {});
        await signOut(auth).catch(() => {});
      } catch (err) {
        console.warn('[Auth] Background SignOut notice:', err);
      }
    })();

    pendingLogoutRef.current = cleanupPromise;
    cleanupPromise.finally(() => {
      if (pendingLogoutRef.current === cleanupPromise) {
        pendingLogoutRef.current = null;
      }
    });
  };

  // User Sessions Subscription, Heartbeat, and Revocation Watcher
  useEffect(() => {
    if (!currentUser?.uid) {
      setActiveSessions([]);
      return;
    }

    // 1. Real-time active sessions subscription for Account -> Login Sessions section
    const unsubSessions = subscribeUserSessions(currentUser.uid, currentSessionId, (sessions) => {
      setActiveSessions(sessions);
    });

    // 2. Watch current session status: If revoked by user from another device, immediately log out and notify
    const unsubWatcher = subscribeCurrentSessionWatcher(currentUser.uid, currentSessionId, async () => {
      showToast(
        'এই ডিভাইসটির লগইন সেশন বন্ধ করা হয়েছে। অনুগ্রহ করে আবার লগইন করুন।',
        'warning'
      );
      try {
        await signOut(auth);
      } catch (e) {}
      try {
        localStorage.removeItem('nexora_last_auth_user');
      } catch {}
      clearAllUserViewCaches();
      resetFirebaseReadingIsolation();
      void clearPaidEbookPdfCacheForUser(currentUser.uid);
      clearPaidEbookDriveUrlsForUser(currentUser.uid);
      prevAuthUidRef.current = null;
      setCurrentUser(null);
      setCurrentView('welcome');
      setViewHistory(['welcome']);
    });

    // 3. Periodic heartbeat (every 15 minutes, visible tab only to save Firestore write quota)
    const heartbeatInterval = setInterval(() => {
      if ((typeof document !== 'undefined' && document.hidden) || isFirebasePausedForReading()) return;
      updateSessionHeartbeat(currentUser.uid, currentSessionId);
    }, 15 * 60 * 1000);

    return () => {
      unsubSessions();
      unsubWatcher();
      clearInterval(heartbeatInterval);
    };
  }, [currentUser?.uid, currentSessionId]);

  const revokeSession = useCallback(
    async (sessionIdToRevoke: string, reason: string = 'manual_removal') => {
      if (!currentUser?.uid || !sessionIdToRevoke) return;
      await revokeUserSession(currentUser.uid, sessionIdToRevoke, reason);
      if (sessionIdToRevoke === currentSessionId) {
        await logoutUser();
      }
    },
    [currentUser?.uid, currentSessionId]
  );

  // Find active course / subject / class objects
  const selectedCourse = courses.find((c) => c.id === selectedCourseId) || null;
  const resolvedSelectedCourse = useMemo(() => {
    if (!selectedCourse) return null;
    const libId = resolveCourseLibraryId(selectedCourse, categories);
    if (!libId) return selectedCourse;
    const bundle = centralLibrariesById[libId];
    return resolveCourseWithCentralLibrary(selectedCourse, bundle) || selectedCourse;
  }, [selectedCourse, categories, centralLibrariesById]);
  
  let selectedSubject: Subject | null = null;
  let selectedClass: ClassItem | null = null;

  if (resolvedSelectedCourse && selectedClassId) {
    for (const sub of resolvedSelectedCourse.subjects || []) {
      let cls = sub.classes?.find((c) => c.id === selectedClassId);
      if (!cls && sub.chapters) {
        for (const chap of sub.chapters) {
          const found = (chap.lectures || chap.classes || []).find((c) => c.id === selectedClassId);
          if (found) {
            cls = found;
            break;
          }
        }
      }
      if (cls) {
        selectedClass = cls;
        selectedSubject = sub;
        break;
      }
    }
  } else if (!selectedCourse && selectedClassId) {
    // Search across all courses (including already-cached central library overlays)
    for (const rawCourse of courses) {
      const libId = resolveCourseLibraryId(rawCourse, categories);
      const c =
        (libId ? resolveCourseWithCentralLibrary(rawCourse, centralLibrariesById[libId]) : null) ||
        rawCourse;
      for (const sub of c.subjects || []) {
        let cls = sub.classes?.find((cl) => cl.id === selectedClassId);
        if (!cls && sub.chapters) {
          for (const chap of sub.chapters) {
            const found = (chap.lectures || chap.classes || []).find((cl) => cl.id === selectedClassId);
            if (found) {
              cls = found;
              break;
            }
          }
        }
        if (cls) {
          selectedClass = cls;
          selectedSubject = sub;
          break;
        }
      }
      if (selectedClass) break;
    }
  }

  const [selectedChapterTargetId, setSelectedChapterTargetId] = useState<string | null>(null);
  const [selectedQuizTarget, setSelectedQuizTarget] = useState<{ courseId?: string; chapterId?: string; quizId?: string } | null>(null);

  const clearChapterTarget = useCallback(() => {
    setSelectedChapterTargetId(null);
  }, []);

  const clearQuizTarget = useCallback(() => {
    setSelectedQuizTarget(null);
  }, []);

  const openCourseDetails = useCallback((courseId: string, chapterId?: string) => {
    if (!courseId) return;
    const courseExists = courses.some((c) => c.id === courseId);
    const isBn = typeof window !== 'undefined' && localStorage.getItem('nexora_lang') === 'en' ? false : true;
    if (!courseExists && courses.length > 0 && coursesLoaded) {
      showToast(
        isBn ? 'কোর্সটি পাওয়া যায়নি বা সরিয়ে ফেলা হয়েছে।' : 'Course not found or no longer available.',
        'warning'
      );
      return;
    }
    selectedCourseIdRef.current = courseId;
    setSelectedCourseId(courseId);
    if (chapterId) {
      setSelectedChapterTargetId(chapterId);
    }
    syncBrowserUrlForCatalogItem({ kind: 'course', courseId, chapterId });
    navigateTo('course_details', { courseId });
  }, [courses, coursesLoaded, navigateTo, showToast]);

  const openPlatformDetails = useCallback((platformId: string) => {
    if (!platformId) return;
    selectedPlatformIdRef.current = platformId;
    setSelectedPlatformId(platformId);
    navigateTo('platform_details', { platformId });
  }, [navigateTo]);

  const openInstructorProfile = useCallback((instructorId: string) => {
    if (!instructorId) return;
    selectedInstructorIdRef.current = instructorId;
    setSelectedInstructorId(instructorId);
    navigateTo('instructor_profile', { instructorId });
  }, [navigateTo]);

  const openLearnCourse = useCallback((courseId: string) => {
    if (!courseId) return;
    setSelectedCourseId(courseId);
    setSelectedLearnSubjectId(null);
    setSelectedLearnChapterId(null);
    navigateTo('learn_course');
  }, [navigateTo]);

  const openCourseExams = useCallback((courseId: string) => {
    if (!courseId) return;
    setSelectedCourseId(courseId);
    navigateTo('course_exams');
  }, [navigateTo]);

  const openLearnSubject = useCallback((subjectId: string, courseId?: string) => {
    if (!subjectId) return;
    if (courseId) {
      setSelectedCourseId(courseId);
    }
    setSelectedLearnSubjectId(subjectId);
    setSelectedLearnChapterId(null);
    navigateTo('learn_subject');
  }, [navigateTo]);

  const openLearnChapter = useCallback((chapterId: string, subjectId?: string, courseId?: string) => {
    if (!chapterId) return;
    if (courseId) {
      setSelectedCourseId(courseId);
    }
    if (subjectId) {
      setSelectedLearnSubjectId(subjectId);
    }
    setSelectedLearnChapterId(chapterId);
    navigateTo('learn_chapter');
  }, [navigateTo]);

  const openQuizCourse = useCallback((courseId: string) => {
    if (!courseId) return;
    setSelectedCourseId(courseId);
    navigateTo('quiz_course');
  }, [navigateTo]);

  const openChapter = useCallback((courseId: string, chapterId: string) => {
    openCourseDetails(courseId, chapterId);
  }, [openCourseDetails]);

  const openQuiz = (courseId?: string, chapterId?: string, quizId?: string) => {
    let targetCourseId = courseId;
    if (!targetCourseId && chapterId) {
      for (const c of courses) {
        for (const sub of c.subjects || []) {
          for (const ch of sub.chapters || []) {
            if (ch.id === chapterId) {
              targetCourseId = c.id;
              break;
            }
          }
          if (targetCourseId) break;
        }
        if (targetCourseId) break;
      }
    }

    setSelectedQuizTarget({ courseId: targetCourseId, chapterId, quizId });
    if (targetCourseId) {
      setSelectedCourseId(targetCourseId);
      navigateTo('quiz_course');
      return;
    }

    setActiveTab('quiz');
    if (currentView !== 'main') {
      navigateTo('main');
    }
  };

  const isCourseAccessExpired = useCallback(
    (courseId: string): boolean => {
      if (!currentUser) return false;
      // Requirement: Admin course access NEVER expires or revokes
      const isUserAdminAccount =
        currentUser.role === 'admin' ||
        currentUser.role === 'super_admin' ||
        currentUser.adminRole === 'admin' ||
        currentUser.adminRole === 'super_admin' ||
        (currentUser as any).role === 'super_admin';

      if (isUserAdminAccount) return false;
      if (!courseId) return false;
      const record = myCourseAccessRecords[courseId];
      if (record) {
        if (record.status === 'expired') return true;
        const expTimestamp = getAccessExpiryTimestamp(record);
        return isAccessExpired(expTimestamp);
      }
      return false;
    },
    [currentUser, myCourseAccessRecords]
  );

  const getCourseAccessRecord = useCallback(
    (courseId: string): CourseAccessItem | null => {
      const record = myCourseAccessRecords[courseId];
      if (record) return record;

      // For admin accounts, provide a virtual active lifetime access record so all UI consumers see active status
      const isUserAdminAccount = Boolean(
        currentUser && (
          currentUser.role === 'admin' ||
          currentUser.role === 'super_admin' ||
          currentUser.adminRole === 'admin' ||
          currentUser.adminRole === 'super_admin' ||
          (currentUser as any).role === 'super_admin'
        )
      );

      if (isUserAdminAccount && courseId) {
        return {
          id: `admin_auto_${courseId}`,
          studentUid: currentUser?.uid || 'admin',
          studentEmail: currentUser?.email || 'admin@nexora.com',
          courseId,
          status: 'active',
          grantedAt: currentUser?.createdAt || new Date().toISOString(),
          expiresAt: null, // Lifetime permanent access
          notes: 'Admin Automatic Full Access',
        } as unknown as CourseAccessItem;
      }

      return null;
    },
    [currentUser, myCourseAccessRecords]
  );

  const hasActiveCourseAccess = useCallback(
    (courseId: string, targetStudentUid?: string): boolean => {
      if (!courseId) return false;

      const studentUid = targetStudentUid || currentUser?.uid;
      if (!studentUid) return false;

      // REQUIREMENT:
      // - সকল Admin account-এর জন্য সব course-এর automatic full access থাকবে।
      // - Admin-কে আলাদাভাবে কোনো course-এ enrollment/access grant করতে হবে না।
      // - নতুন কোনো course তৈরি হলেও সব Admin-এর কাছে automatically access থাকবে।
      // - Admin-এর course access কখনো expire/revoke হবে না।
      // - Student-এর enrollment/access/expiry/revocation system Admin-এর access-এর ওপর কোনো প্রভাব ফেলবে না।
      const isCurrentUserAdmin = Boolean(
        currentUser && (
          currentUser.role === 'admin' ||
          currentUser.role === 'super_admin' ||
          currentUser.adminRole === 'admin' ||
          currentUser.adminRole === 'super_admin' ||
          (currentUser as any).role === 'super_admin'
        )
      );

      // When checking for the logged-in admin user, grant automatic full access unconditionally
      if ((!targetStudentUid || targetStudentUid === currentUser?.uid) && isCurrentUserAdmin) {
        return true;
      }

      // If targetStudentUid is another user, check student's records (preserving student access logic unchanged)
      const record = myCourseAccessRecords[courseId];
      if (!record) {
        // Strict single source of truth: No explicit record means NO access for students.
        return false;
      }

      // Student UID isolation
      const recordStudentUid = record.studentUid || (record as any).userId;
      if (recordStudentUid && recordStudentUid !== studentUid) {
        return false;
      }

      const status = (record.status || '').toLowerCase().trim();
      if (status === 'revoked' || status === 'inactive' || status === 'cancelled' || status === 'expired') {
        return false;
      }

      if (status !== 'active') {
        return false;
      }

      if (isAccessNotYetStarted(record.startDate || (record as any).accessStartDate)) {
        return false;
      }

      const expTimestamp = getAccessExpiryTimestamp(record);
      if (isAccessExpired(expTimestamp)) {
        return false;
      }

      return true;
    },
    [currentUser, courses, myCourseAccessRecords]
  );

  const openClassPlayer = (classId: string, courseId?: string) => {
    let targetCourseId = courseId || selectedCourseId;
    if (!targetCourseId && classId) {
      for (const c of courses) {
        for (const sub of c.subjects || []) {
          for (const cls of sub.classes || []) {
            if (cls.id === classId) {
              targetCourseId = c.id;
              break;
            }
          }
          for (const ch of sub.chapters || []) {
            for (const lec of ch.lectures || ch.classes || []) {
              if (lec.id === classId) {
                targetCourseId = c.id;
                break;
              }
            }
          }
        }
      }
    }

    const isCurrentUserAdmin = Boolean(
      currentUser && (
        currentUser.role === 'admin' ||
        currentUser.role === 'super_admin' ||
        currentUser.adminRole === 'admin' ||
        currentUser.adminRole === 'super_admin' ||
        (currentUser as any).role === 'super_admin'
      )
    );

    // Check if this class/chapter/course is marked as Demo
    let isClassDemo = false;
    if (classId) {
      for (const rawC of courses) {
        if (targetCourseId && rawC.id !== targetCourseId) continue;
        const libId = resolveCourseLibraryId(rawC, categoriesRef.current);
        const c =
          (libId ? resolveCourseWithCentralLibrary(rawC, centralLibrariesRef.current[libId]) : null) ||
          rawC;
        if (c.isDemo) {
          isClassDemo = true;
          break;
        }
        for (const sub of c.subjects || []) {
          for (const cls of sub.classes || []) {
            if (cls.id === classId && cls.isDemo) {
              isClassDemo = true;
              break;
            }
          }
          if (isClassDemo) break;
          for (const ch of sub.chapters || []) {
            const isChapDemo = Boolean((ch as any).isDemo);
            for (const lec of ch.lectures || ch.classes || []) {
              if (lec.id === classId && (lec.isDemo || isChapDemo)) {
                isClassDemo = true;
                break;
              }
            }
            if (isClassDemo) break;
          }
          if (isClassDemo) break;
        }
        if (isClassDemo) break;
      }
    }

    // Admin has unrestricted access; Demo classes require no enrollment
    if (!isCurrentUserAdmin && !isClassDemo && targetCourseId) {
      const hasAccess = hasActiveCourseAccess(targetCourseId);
      const isExpired = isCourseAccessExpired(targetCourseId);

      if (!hasAccess) {
        showToast(
          isExpired
            ? 'এই কোর্সের অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে।'
            : 'এই ক্লাসে প্রবেশ করতে অনুগ্রহ করে এনরোল করুন।',
          'warning'
        );
        setSelectedCourseId(targetCourseId);
        navigateTo('course_details');
        return;
      }
    }

    if (targetCourseId) {
      setSelectedCourseId(targetCourseId);
    }
    setSelectedClassId(classId);
    navigateTo('class_player');
  };

  // Deep Link & Service Worker Notification Click Handler (Tap Action)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleDeepLinkOpen = (params: { courseId?: string; chapterId?: string; classId?: string }) => {
      const { courseId, classId } = params;
      if (classId) {
        console.log('[Notification Tap] Navigating directly to Class Player:', classId);
        openClassPlayer(classId);
      } else if (courseId) {
        console.log('[Notification Tap] Navigating directly to Course Details:', courseId);
        openCourseDetails(courseId);
      }
    };

    // 1. Process URL Query Params on Load
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const action = urlParams.get('action');
      const classId = urlParams.get('classId');
      const courseId = urlParams.get('courseId');

      if (action === 'open_class' && classId) {
        window.history.replaceState({}, document.title, window.location.pathname);
        setTimeout(() => {
          handleDeepLinkOpen({ courseId: courseId || undefined, classId });
        }, 500);
      }
    } catch (err) {
      console.warn('[Notification Deep Link notice]:', err);
    }

    // 2. Listen for Service Worker postMessage
    const handleSwMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'NEXORA_NOTIFICATION_CLICK') {
        const { courseId, chapterId, classId } = event.data.data || {};
        handleDeepLinkOpen({ courseId, chapterId, classId });
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [openClassPlayer, openCourseDetails]);

  const openSlideViewer = (slide: SlideItem, classItem?: ClassItem) => {
    let targetCourseId = selectedCourseId || classItem?.courseId || null;
    if (!targetCourseId && classItem) {
      for (const c of courses) {
        for (const sub of c.subjects || []) {
          for (const cls of sub.classes || []) {
            if (cls.id === classItem.id) {
              targetCourseId = c.id;
              break;
            }
          }
          for (const ch of sub.chapters || []) {
            for (const lec of ch.lectures || ch.classes || []) {
              if (lec.id === classItem.id) {
                targetCourseId = c.id;
                break;
              }
            }
          }
        }
      }
    }
    if (!targetCourseId && slide) {
      for (const c of courses) {
        for (const sub of c.subjects || []) {
          for (const cls of sub.classes || []) {
            if (cls.slide?.id === slide.id || cls.slides?.some((s) => s.id === slide.id)) {
              targetCourseId = c.id;
              break;
            }
          }
          for (const ch of sub.chapters || []) {
            for (const lec of ch.lectures || ch.classes || []) {
              if (lec.slide?.id === slide.id || lec.slides?.some((s) => s.id === slide.id)) {
                targetCourseId = c.id;
                break;
              }
            }
          }
        }
      }
    }

    const isCurrentUserAdmin = Boolean(
      currentUser && (
        currentUser.role === 'admin' ||
        currentUser.role === 'super_admin' ||
        currentUser.adminRole === 'admin' ||
        currentUser.adminRole === 'super_admin' ||
        (currentUser as any).role === 'super_admin'
      )
    );

    // Check if associated class/chapter/course is a Demo
    let isSlideDemo = Boolean(classItem?.isDemo);
    if (!isSlideDemo && slide?.id) {
      for (const c of courses) {
        if (targetCourseId && c.id !== targetCourseId) continue;
        if (c.isDemo) {
          isSlideDemo = true;
          break;
        }
        for (const sub of c.subjects || []) {
          for (const cls of sub.classes || []) {
            if (cls.isDemo && (cls.slide?.id === slide.id || cls.slides?.some((s) => s.id === slide.id))) {
              isSlideDemo = true;
              break;
            }
          }
          if (isSlideDemo) break;
          for (const ch of sub.chapters || []) {
            const isChapDemo = Boolean((ch as any).isDemo);
            for (const lec of ch.lectures || ch.classes || []) {
              if ((lec.isDemo || isChapDemo) && (lec.slide?.id === slide.id || lec.slides?.some((s) => s.id === slide.id))) {
                isSlideDemo = true;
                break;
              }
            }
            if (isSlideDemo) break;
          }
          if (isSlideDemo) break;
        }
        if (isSlideDemo) break;
      }
    }

    if (!isCurrentUserAdmin && !isSlideDemo && targetCourseId) {
      const hasAccess = hasActiveCourseAccess(targetCourseId);
      const isExpired = isCourseAccessExpired(targetCourseId);

      if (!hasAccess) {
        showToast(
          isExpired
            ? 'এই কোর্সের অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে।'
            : 'স্লাইড দেখতে কোর্সে এনরোল করুন।',
          'warning'
        );
        setSelectedCourseId(targetCourseId);
        navigateTo('course_details');
        return;
      }
    }

    if (targetCourseId) {
      setSelectedCourseId(targetCourseId);
    }
    setSelectedSlide(slide);
    if (classItem) {
      setSelectedClassId(classItem.id);
    }
    navigateTo('slide_viewer');
  };

  const openLiveClass = (liveId: string) => {
    const live = liveClasses.find((l) => l.id === liveId);
    if (live) {
      const isCurrentUserAdmin = Boolean(
        currentUser && (
          currentUser.role === 'admin' ||
          currentUser.role === 'super_admin' ||
          currentUser.adminRole === 'admin' ||
          currentUser.adminRole === 'super_admin' ||
          (currentUser as any).role === 'super_admin'
        )
      );

      if (!isCurrentUserAdmin && live.courseId) {
        const hasAccess = hasActiveCourseAccess(live.courseId);
        const isExpired = isCourseAccessExpired(live.courseId);
        if (!hasAccess) {
          showToast(
            isExpired
              ? 'এই কোর্সের অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে।'
              : 'লাইভ ক্লাসে প্রবেশ করতে সক্রিয় অ্যাক্সেস প্রয়োজন।',
            'warning'
          );
          setSelectedCourseId(live.courseId);
          navigateTo('course_details');
          return;
        }
      }
      setSelectedLiveClass(live);
      // Map to class player with live stream
      setSelectedClassId(null);
      navigateTo('class_player', { liveStream: live });
    }
  };

  const openComboDetails = useCallback((comboOrId: ComboCourse | string) => {
    if (!comboOrId) return;
    const comboId = typeof comboOrId === 'string' ? comboOrId : comboOrId.id;
    const comboObj = typeof comboOrId === 'string' ? comboCourses.find((c) => c.id === comboOrId) || null : comboOrId;
    if (comboObj) {
      setSelectedCombo(comboObj);
    } else if (comboId) {
      const found = comboCourses.find((c) => c.id === comboId);
      if (found) {
        setSelectedCombo(found);
      }
    }
    syncBrowserUrlForCatalogItem({ kind: 'combo', comboId });
    navigateTo('combo_details');
  }, [comboCourses, navigateTo]);

  // Catalog Course & Combo Share Deep Link Opening Handler
  useEffect(() => {
    if (typeof window === 'undefined' || authInitializing) return;

    const link = parseCourseOrComboDeepLink(window.location) || readPendingCatalogDeepLink();
    if (!link) return;

    if (!currentUser) {
      savePendingCatalogDeepLink(link);
      return;
    }

    if (link.kind === 'course') {
      if (coursesLoaded || courses.length > 0) {
        openCourseDetails(link.courseId, link.chapterId);
      }
    } else if (link.kind === 'combo') {
      if (comboCourses.length > 0) {
        const found = comboCourses.find((c) => c.id === link.comboId);
        if (found) {
          openComboDetails(found);
        } else {
          openComboDetails(link.comboId);
        }
      }
    }
  }, [authInitializing, currentUser, coursesLoaded, courses, comboCourses, openCourseDetails, openComboDetails]);

  const openEnrollmentModal = (course: Course) => {
    setEnrollmentModalCombo(null);
    setEnrollmentModalCourse(course);
  };

  const closeEnrollmentModal = () => {
    setEnrollmentModalCourse(null);
  };

  const openComboEnrollmentModal = (combo: ComboCourse) => {
    setEnrollmentModalCourse(null);
    setEnrollmentModalCombo(combo);
  };

  const closeComboEnrollmentModal = () => {
    setEnrollmentModalCombo(null);
  };

  const openEnrollmentConfirmation = (requestId: string) => {
    setConfirmEnrollmentRequestId(requestId);
    setCurrentView('admin_confirm_enrollment');
    setViewHistory((prev) => [...prev, 'admin_confirm_enrollment']);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const updateEnrollmentContacts = async (settings: {
    telegramUsername?: string;
    telegramDisplayName?: string;
    whatsappNumber?: string;
    whatsappDisplayName?: string;
  }): Promise<boolean> => {
    try {
      await saveEnrollmentContactSettings(settings, currentUser?.email || currentUser?.name || 'Admin');
      return true;
    } catch (err: any) {
      console.error('[Error updating enrollment contacts]:', err);
      showToast('কন্টাক্ট তথ্য আপডেট করতে সমস্যা হয়েছে: ' + (err?.message || ''), 'error');
      return false;
    }
  };

  const toggleCompleteClass = (classId: string, customCourseId?: string, customChapterId?: string) => {
    if (!currentUser?.uid) return;

    // 1. Resolve hierarchy metadata
    const meta = findClassMetadata(classId, courses);
    const targetCourseId = customCourseId || meta.courseId || selectedCourseId || '';
    const targetChapterId = customChapterId || meta.chapterId || selectedClass?.chapterId || '';
    const targetClass = meta.classItem || (selectedClass?.id === classId ? selectedClass : null);

    // 2. Access control verification (Requirement 9)
    const isAdmin = currentUser.role === 'admin' || (currentUser as any).adminRole === 'super_admin';
    const isDemoClass = Boolean(targetClass?.isDemo);
    const hasAccess = isAdmin || isDemoClass || (targetCourseId ? hasActiveCourseAccess(targetCourseId) : true);

    if (!hasAccess) {
      showToast(
        currentUser?.preferredLanguage === 'en'
          ? 'Active course enrollment is required to track class progress'
          : 'এই ক্লাসের অগ্রগতি সংরক্ষণ করতে কোর্সে অ্যাক্সেস থাকতে হবে',
        'error'
      );
      return;
    }

    // 3. Determine next completed state
    const isAlreadyCompleted = (currentUser.completedClassIds || []).includes(classId);
    const nextCompletedState = !isAlreadyCompleted;

    const updatedCompletedClassIds = nextCompletedState
      ? Array.from(new Set([...(currentUser.completedClassIds || []), classId]))
      : (currentUser.completedClassIds || []).filter((id) => id !== classId);

    // 4. Update React state immediately (instant UI feedback)
    setCurrentUser({
      ...currentUser,
      completedClassIds: updatedCompletedClassIds,
    });

    // 5. Update local storage cache immediately (instant persistence across app restart/reload)
    const docId = buildClassProgressDocId(targetCourseId, targetChapterId, classId);
    const progressRecord: StudentProgressItem = {
      id: docId,
      studentId: currentUser.uid,
      courseId: targetCourseId,
      chapterId: targetChapterId,
      classId,
      type: 'class',
      isCompleted: nextCompletedState,
      completedAt: nextCompletedState ? new Date().toISOString() : null,
      updatedAt: new Date().toISOString(),
    };

    updateLocalProgressItem(currentUser.uid, progressRecord);

    // 6. Persist to Firestore asynchronously (deterministic document in subcollection + dual write)
    persistProgressItemToFirestore(progressRecord, updatedCompletedClassIds, currentUser.completedSlideIds || []).catch(
      (err) => {
        console.warn('[Progress] Firestore sync notice:', err);
      }
    );

    // 7. Update classes in local courses state for any component that reads cls.isCompleted directly
    setCourses((prev) =>
      prev.map((course) => ({
        ...course,
        subjects: (course.subjects || []).map((subject) => ({
          ...subject,
          classes: (subject.classes || []).map((cls) =>
            cls.id === classId ? { ...cls, isCompleted: nextCompletedState } : cls
          ),
          chapters: (subject.chapters || []).map((chapter) => ({
            ...chapter,
            lectures: (chapter.lectures || []).map((cls) =>
              cls.id === classId ? { ...cls, isCompleted: nextCompletedState } : cls
            ),
            classes: (chapter.classes || []).map((cls) =>
              cls.id === classId ? { ...cls, isCompleted: nextCompletedState } : cls
            ),
          })),
        })),
      }))
    );

    showToast(
      isAlreadyCompleted ? 'ক্লাস চিহ্নিতকরণ প্রত্যাহার করা হয়েছে' : 'ক্লাস সফলভাবে সম্পন্ন হয়েছে! 🎉',
      'success'
    );
  };

  const toggleCompleteSlide = (
    slideId: string,
    customCourseId?: string,
    customChapterId?: string,
    customClassId?: string
  ) => {
    if (!currentUser?.uid) return;

    // 1. Resolve hierarchy metadata
    const meta = findSlideMetadata(slideId, courses);
    const targetCourseId = customCourseId || meta.courseId || selectedCourseId || '';
    const targetChapterId = customChapterId || meta.chapterId || selectedClass?.chapterId || '';
    const targetClassId = customClassId || meta.classId || selectedClass?.id || '';

    // 2. Access control verification (Requirement 9)
    const isAdmin = currentUser.role === 'admin' || (currentUser as any).adminRole === 'super_admin';
    const isDemo = Boolean(selectedClass?.isDemo);
    const hasAccess = isAdmin || isDemo || (targetCourseId ? hasActiveCourseAccess(targetCourseId) : true);

    if (!hasAccess) {
      showToast(
        currentUser?.preferredLanguage === 'en'
          ? 'Active course enrollment is required to track slide progress'
          : 'এই স্লাইডের অগ্রগতি সংরক্ষণ করতে কোর্সে অ্যাক্সেস থাকতে হবে',
        'error'
      );
      return;
    }

    // 3. Determine next completed state
    const isAlreadyCompleted = (currentUser.completedSlideIds || []).includes(slideId);
    const nextCompletedState = !isAlreadyCompleted;

    const updatedCompletedSlideIds = nextCompletedState
      ? Array.from(new Set([...(currentUser.completedSlideIds || []), slideId]))
      : (currentUser.completedSlideIds || []).filter((id) => id !== slideId);

    // 4. Update React state immediately
    setCurrentUser({
      ...currentUser,
      completedSlideIds: updatedCompletedSlideIds,
    });

    // 5. Update local storage cache immediately
    const docId = buildSlideProgressDocId(targetCourseId, targetChapterId, targetClassId, slideId);
    const progressRecord: StudentProgressItem = {
      id: docId,
      studentId: currentUser.uid,
      courseId: targetCourseId,
      chapterId: targetChapterId,
      classId: targetClassId,
      slideId,
      type: 'slide',
      isCompleted: nextCompletedState,
      completedAt: nextCompletedState ? new Date().toISOString() : null,
      updatedAt: new Date().toISOString(),
    };

    updateLocalProgressItem(currentUser.uid, progressRecord);

    // 6. Persist to Firestore
    persistProgressItemToFirestore(progressRecord, currentUser.completedClassIds || [], updatedCompletedSlideIds).catch(
      (err) => {
        console.warn('[Progress] Firestore sync notice:', err);
      }
    );

    showToast(
      isAlreadyCompleted ? 'স্লাইড চিহ্নিতকরণ প্রত্যাহার করা হয়েছে' : 'স্লাইড পড়া সম্পন্ন হয়েছে ✓',
      'success'
    );
  };

  const markNotificationRead = (id: string) => {
    // 1. Optimistic React state update: remove read notification from list immediately
    setNotifications((prev) => prev.filter((n) => n.id !== id));

    const uid = currentUser?.uid;
    if (!uid) return;

    // 2. Optimistic local cache update
    setReadNotifIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      try {
        localStorage.setItem(`nexora_notif_states_${uid}`, JSON.stringify(Array.from(next)));
      } catch {}
      return next;
    });

    // 3. Persist to Firestore subcollection /users/{uid}/notificationStates/{id}
    try {
      const stateRef = doc(db, 'users', uid, 'notificationStates', id);
      void setDoc(
        stateRef,
        {
          id,
          notificationId: id,
          isRead: true,
          readAt: serverTimestamp(),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      ).catch((err) => {
        console.warn('[NotificationState] Firestore save notice:', err);
      });
    } catch (e) {
      console.warn('[NotificationState] Save error:', e);
    }
  };

  const markAllNotificationsRead = () => {
    const allIds = notifications.map((n) => n.id);
    const nowIso = new Date().toISOString();

    // 1. Optimistic React state: clear all read notifications from list immediately
    setNotifications([]);
    showToast('সকল নোটিফিকেশন পঠিত হিসেবে চিহ্নিত করা হয়েছে', 'info');

    const uid = currentUser?.uid;
    if (!uid) return;

    // Update currentUser local notificationsLastReadAt so snapshot listeners don't re-populate before user doc updates
    setCurrentUser((prev) => (prev ? { ...prev, notificationsLastReadAt: nowIso } : prev));

    // 2. Optimistic local cache
    setReadNotifIds((prev) => {
      const next = new Set([...Array.from(prev), ...allIds]);
      try {
        localStorage.setItem(`nexora_notif_states_${uid}`, JSON.stringify(Array.from(next)));
      } catch {}
      return next;
    });

    // 3. Persist notificationsLastReadAt to user document
    try {
      const userRef = doc(db, 'users', uid);
      void updateDoc(userRef, {
        notificationsLastReadAt: nowIso,
        updatedAt: nowIso,
      }).catch((e) => {
        console.warn('[NotificationState] Update notificationsLastReadAt notice:', e);
      });
    } catch {}

    // 4. Chunked batch persist to individual notificationStates documents
    for (let i = 0; i < allIds.length; i += 450) {
      try {
        const chunk = allIds.slice(i, i + 450);
        const batch = writeBatch(db);
        chunk.forEach((nid) => {
          const stateRef = doc(db, 'users', uid, 'notificationStates', nid);
          batch.set(
            stateRef,
            {
              id: nid,
              notificationId: nid,
              isRead: true,
              readAt: serverTimestamp(),
              updatedAt: nowIso,
            },
            { merge: true }
          );
        });
        void batch.commit().catch((err) => {
          console.warn('[NotificationState] Batch save notice:', err);
        });
      } catch (e) {
        console.warn('[NotificationState] Batch prepare error:', e);
      }
    }
  };

  const openSlideById = (slideId?: string, classId?: string, courseId?: string, resourceUrl?: string) => {
    let foundSlide: SlideItem | null = null;
    let foundClass: ClassItem | null = null;
    let foundCourseId = courseId;

    for (const c of courses) {
      if (courseId && c.id !== courseId) continue;
      for (const s of c.subjects || []) {
        for (const cls of s.classes || []) {
          if (classId && cls.id !== classId) continue;
          if (Array.isArray(cls.slides)) {
            const match = cls.slides.find((sl) =>
              (slideId && sl.id === slideId) ||
              (resourceUrl && (sl.url === resourceUrl || sl.driveUrl === resourceUrl))
            );
            if (match) {
              foundSlide = match;
              foundClass = cls;
              foundCourseId = c.id;
              break;
            }
          }
        }
        if (foundSlide) break;
      }
      if (foundSlide) break;
    }

    if (foundSlide) {
      if (foundCourseId) setSelectedCourseId(foundCourseId);
      if (foundClass) setSelectedClassId(foundClass.id);
      setSelectedSlide(foundSlide);
      navigateTo('slide_viewer');
    } else if (resourceUrl || slideId) {
      const fallbackSlide: SlideItem = {
        id: slideId || `slide_${Date.now()}`,
        title: 'স্টাডি মেটেরিয়াল / স্লাইড',
        titleBn: 'স্টাডি মেটেরিয়াল / স্লাইড',
        url: resourceUrl || '',
        slideUrl: resourceUrl || '',
        icon: 'FileText',
      };
      if (foundCourseId) setSelectedCourseId(foundCourseId);
      if (classId) setSelectedClassId(classId);
      setSelectedSlide(fallbackSlide);
      navigateTo('slide_viewer');
    }
  };

  const getOverallStats = useCallback(() => {
    if (!currentUser) {
      return {
        totalEnrolled: 0,
        totalCompletedClasses: 0,
        totalAvailableClasses: 0,
        overallPercentage: 0,
        totalHoursStudied: 0,
      };
    }

    const enrolledCourses = courses.filter((c) =>
      hasActiveCourseAccess(c.id)
    );

    let totalClasses = 0;
    enrolledCourses.forEach((c) => {
      c.subjects.forEach((s) => {
        totalClasses += s.classes.length;
      });
    });

    const completedCount = currentUser.completedClassIds.length;
    const pct = totalClasses > 0 ? Math.min(100, Math.round((completedCount / totalClasses) * 100)) : 0;

    return {
      totalEnrolled: enrolledCourses.length,
      totalCompletedClasses: completedCount,
      totalAvailableClasses: totalClasses,
      overallPercentage: pct,
      totalHoursStudied: 0,
    };
  }, [currentUser, courses, hasActiveCourseAccess]);

  // Real enrollment count (actual enrolled students)
  const getCourseRealEnrollmentCount = useCallback(
    (courseId: string, courseObj?: Course): number => {
      const targetCourse = courseObj || courses.find((c) => c.id === courseId);
      const fromAccess = courseEnrollmentCounts[courseId] || 0;
      const fromCourse = typeof targetCourse?.enrolledCount === 'number' ? targetCourse.enrolledCount : 0;
      return Math.max(fromAccess, fromCourse);
    },
    [courses, courseEnrollmentCounts]
  );

  // Enrollment count with public random additions from [2, 3, 4, 5, 6] per real enrollment
  // If 1 student enrolls, public view adds a random count from [2, 3, 4, 5, 6], while admin displays real
  const getCourseEnrollmentCount = useCallback(
    (courseId: string, forAdmin: boolean = false, courseObj?: Course): number => {
      const real = getCourseRealEnrollmentCount(courseId, courseObj);
      if (forAdmin) {
        return real;
      }
      // Public student-facing view: each enrollment adds a random number from [2, 3, 4, 5, 6]
      return calculatePublicEnrollment(courseId, real);
    },
    [getCourseRealEnrollmentCount]
  );

  // Helper to verify admin authority directly against Firebase Auth + Firestore /admins
  const verifyCurrentAdminDetailed = async (): Promise<{ ok: boolean; error?: string }> => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      return {
        ok: false,
        error: 'আপনার সেশন সক্রিয় নয় (unauthenticated)। অনুগ্রহ করে পুনরায় লগইন করে চেষ্টা করুন।',
      };
    }

    let isGoogleAuth = fbUser.providerData.some((p) => p.providerId === 'google.com');
    let isVerified = fbUser.emailVerified || isGoogleAuth;
    if (!isVerified) {
      try {
        await fbUser.reload();
        isGoogleAuth = fbUser.providerData.some((p) => p.providerId === 'google.com');
        isVerified = fbUser.emailVerified || isGoogleAuth;
      } catch {
        // Keep token status if reload fails transiently
      }
    }

    if (!isVerified) {
      return {
        ok: false,
        error: 'অ্যাডমিন হিসেবে Firebase-এ সেভ করতে আপনার ইমেইল ভেরিফাইড হওয়া আবশ্যক (permission-denied)।',
      };
    }

    if (isBootstrappedAdminEmail(fbUser.email)) {
      return { ok: true };
    }

    const adminRef = doc(db, 'admins', fbUser.uid);
    try {
      const adminSnap = await getDocFromServer(adminRef);
      if (adminSnap.exists()) {
        const data = adminSnap.data();
        if (
          data?.active === true &&
          (data?.role === 'super_admin' ||
            (data?.role === 'admin' && normalizeEmail(data?.grantedBy) === SOLE_SUPER_ADMIN_EMAIL))
        ) {
          return { ok: true };
        }
        return {
          ok: false,
          error: 'অননুমোদিত (permission-denied): আপনার অ্যাডমিন অ্যাকাউন্টটি সক্রিয় নয় বা অনুমোদিত নয়।',
        };
      }

      // Attempt self-claim if invited by email under /admins/{inviteDocId}
      const userEmail = normalizeEmail(fbUser.email);
      if (userEmail) {
        const inviteQ = query(collection(db, 'admins'), where('email', '==', userEmail));
        const inviteSnaps = await getDocs(inviteQ);
        const validInvite = inviteSnaps.docs.find((d) => {
          const fd = d.data();
          return fd.active === true && fd.role === 'admin' && normalizeEmail(fd.grantedBy) === SOLE_SUPER_ADMIN_EMAIL;
        });
        if (validInvite) {
          const inviteData = validInvite.data();
          await setDoc(adminRef, {
            id: fbUser.uid,
            uid: fbUser.uid,
            email: userEmail,
            name: inviteData.name || fbUser.displayName || 'Admin',
            photoURL: inviteData.photoURL || fbUser.photoURL || '',
            role: 'admin',
            grantedBy: SOLE_SUPER_ADMIN_EMAIL,
            active: true,
            inviteDocId: validInvite.id,
            createdBy: SOLE_SUPER_ADMIN_EMAIL,
            updatedAt: serverTimestamp(),
          });
          await confirmFirestoreWrite({ verifyDocRef: adminRef, requireServerSnapExists: true });
          return { ok: true };
        }
      }

      return {
        ok: false,
        error: 'অননুমোদিত (permission-denied): Firestore /admins তালিকায় আপনার ভেরিফাইড অ্যাডমিন রেকর্ড নেই।',
      };
    } catch (err: any) {
      console.error('[verifyCurrentAdmin] Failed to verify admin record:', err);
      return {
        ok: false,
        error: formatFirestoreErrorMessage(err, 'অ্যাডমিন অনুমোদন যাচাই ব্যর্থ হয়েছে'),
      };
    }
  };

  // Admin Educational Content Management Actions
  const createCourse = async (courseData: Partial<Course>): Promise<boolean> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন নতুন কোর্স তৈরি করতে পারেন';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return false;
    }

    try {
      const courseId = (courseData.id || `course_${Date.now()}`).trim();
      let validatedPlatformId: string | null | undefined = courseData.platformId;
      let validatedInstructorIds: string[] | undefined = courseData.instructorIds;
      if (courseData.platformId !== undefined || courseData.instructorIds !== undefined) {
        const platCheck = validateCoursePlatformSelection({
          platformId: courseData.platformId,
          instructorIds: courseData.instructorIds,
          platforms: platformsRef.current,
          instructors: instructorsRef.current,
        });
        if (!platCheck.ok) {
          const errBn = (platCheck as { errorBn?: string }).errorBn || 'প্ল্যাটফর্ম বা ইন্সট্রাক্টর নির্বাচন সঠিক নয়।';
          setLastMutationError(errBn);
          showToast(errBn, 'error');
          return false;
        }
        validatedPlatformId = platCheck.platformId;
        validatedInstructorIds = platCheck.instructorIds;
      }

      const autoLibraryId =
        courseData.libraryId !== undefined
          ? courseData.libraryId
          : resolveCourseLibraryId({ ...courseData, id: courseId } as Course, categoriesRef.current);
      const safeCourse = buildSafeCourse({
        ...courseData,
        ...(courseData.platformId !== undefined || courseData.instructorIds !== undefined
          ? { platformId: validatedPlatformId, instructorIds: validatedInstructorIds }
          : {}),
        id: courseId,
        libraryId: autoLibraryId,
      });
      const sanitizedCourse = sanitizeFirestoreData(safeCourse);
      const docBytes = estimateFirestoreDocBytes(sanitizedCourse);
      if (docBytes > MAX_FIRESTORE_COURSE_BYTES) {
        const msg = `কোর্স ডেটা সাইজ সীমা (${Math.round(docBytes / 1024)} KB) অতিক্রম করেছে`;
        console.error('[Firestore] Course create payload exceeds safe size:', docBytes);
        setLastMutationError(msg);
        showToast(msg, 'error');
        return false;
      }

      const courseRef = doc(db, 'courses', courseId);
      console.log('[Firestore] Creating course document:', courseId, `(${docBytes} bytes)`);
      await setDoc(courseRef, sanitizedCourse);
      await confirmFirestoreWrite({ verifyDocRef: courseRef, requireServerSnapExists: true });

      setCourses((prev) => [safeCourse, ...prev.filter((c) => c.id !== courseId)]);
      void syncCourseSlidesAutoMcqApi(courseId, safeCourse).catch(() => {});
      void import('../lib/courseMcqLinkService')
        .then(({ syncAllCourseMcqLinksInFirestore }) =>
          syncAllCourseMcqLinksInFirestore({ courses: [safeCourse] })
        )
        .catch(() => {});
      showToast('কোর্স সফলভাবে Firebase-এ সংরক্ষিত হয়েছে', 'success');
      return true;
    } catch (err: any) {
      console.error('[Firestore] Error creating course:', {
        code: err?.code,
        message: err?.message,
        path: courseData?.id ? `courses/${courseData.id}` : 'courses',
      });
      const errMsg = formatFirestoreErrorMessage(err, 'কোর্স তৈরি ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return false;
    }
  };

  const updateCourse = async (courseId: string, courseData: Partial<Course>): Promise<boolean> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const errMessage = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন কোর্স সম্পাদনা করতে পারবেন (permission-denied)';
      console.error('UPDATE ERROR:', {
        resourceType: 'course',
        documentId: courseId,
        firestorePath: `courses/${courseId}`,
        error: errMessage,
      });
      setLastMutationError(errMessage);
      showToast(errMessage, 'error');
      return false;
    }

    const currentUid = auth.currentUser?.uid || '';
    const currentRole = currentUser?.role || 'unknown';

    try {
      const courseRef = doc(db, 'courses', courseId);
      let serverCourseData: Partial<Course> | undefined;
      try {
        const serverSnap = await getDocFromServer(courseRef);
        if (serverSnap.exists()) {
          serverCourseData = {
            ...(serverSnap.data() as Partial<Course>),
            id: serverSnap.id,
          };
        }
      } catch (fetchErr: any) {
        const msg = formatFirestoreErrorMessage(
          fetchErr,
          'Firebase সার্ভার থেকে কোর্স ডেটা যাচাই করা যায়নি। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।'
        );
        console.error('UPDATE ERROR (SERVER READ FAILED):', {
          resourceType: 'course',
          documentId: courseId,
          code: fetchErr?.code,
          error: fetchErr?.message || fetchErr,
        });
        setLastMutationError(msg);
        showToast(msg, 'error');
        return false;
      }

      // Merge live server state -> local state -> explicit partial updates so untouched fields survive
      const existingCourse = serverCourseData || courses.find((c) => c.id === courseId);
      const mergedDraft: Partial<Course> = {
        ...(existingCourse || {}),
        ...courseData,
        id: courseId,
      };
      if ('platformId' in courseData || 'instructorIds' in courseData) {
        const normalizedCandidateInstructors =
          'platformId' in courseData && !('instructorIds' in courseData)
            ? dedupeValidInstructorIds(
                mergedDraft.instructorIds,
                mergedDraft.platformId,
                instructorsRef.current
              )
            : mergedDraft.instructorIds;
        const platCheck = validateCoursePlatformSelection({
          platformId: mergedDraft.platformId,
          instructorIds: normalizedCandidateInstructors,
          platforms: platformsRef.current,
          instructors: instructorsRef.current,
        });
        if (!platCheck.ok) {
          const errBn = (platCheck as { errorBn?: string }).errorBn || 'প্ল্যাটফর্ম বা ইন্সট্রাক্টর নির্বাচন সঠিক নয়।';
          setLastMutationError(errBn);
          showToast(errBn, 'error');
          return false;
        }
        mergedDraft.platformId = platCheck.platformId;
        mergedDraft.instructorIds = platCheck.instructorIds;
      }

      const categoryTouched =
        'categoryId' in courseData ||
        'categoryIds' in courseData ||
        'categoryAssignments' in courseData ||
        'divisionId' in courseData ||
        'category' in courseData ||
        'divisionName' in courseData;
      const autoLibraryId =
        courseData.libraryId !== undefined
          ? courseData.libraryId
          : categoryTouched || mergedDraft.libraryId === undefined
            ? resolveCourseLibraryId(mergedDraft as Course, categoriesRef.current)
            : mergedDraft.libraryId;
      const safeCourse = buildSafeCourse({
        ...mergedDraft,
        id: courseId,
        libraryId: autoLibraryId,
      });
      const sanitizedDoc = sanitizeFirestoreData(safeCourse);
      const docBytes = estimateFirestoreDocBytes(sanitizedDoc);
      if (docBytes > MAX_FIRESTORE_COURSE_BYTES) {
        const msg = `কোর্স ডকুমেন্ট সাইজ সীমা (${Math.round(docBytes / 1024)} KB) অতিক্রম করেছে। অতিরিক্ত ডেটা কমিয়ে আবার চেষ্টা করুন।`;
        console.error('UPDATE ERROR (SIZE LIMIT):', {
          resourceType: 'course',
          documentId: courseId,
          docBytes,
        });
        setLastMutationError(msg);
        showToast(msg, 'error');
        return false;
      }

      console.log('[Firestore] Updating course document:', courseId, `(${docBytes} bytes)`);
      await setDoc(courseRef, sanitizedDoc, { merge: true });
      await confirmFirestoreWrite({ verifyDocRef: courseRef, requireServerSnapExists: true });

      setCourses((prev) => {
        const exists = prev.some((c) => c.id === courseId);
        return exists
          ? prev.map((c) => (c.id === courseId ? safeCourse : c))
          : [safeCourse, ...prev];
      });

      console.log('UPDATE SUCCESS:', {
        resourceType: 'course',
        documentId: courseId,
        firestorePath: `courses/${courseId}`,
        docBytes,
      });
      void syncCourseSlidesAutoMcqApi(courseId, safeCourse).catch(() => {});
      void import('../lib/courseMcqLinkService')
        .then(({ syncAllCourseMcqLinksInFirestore }) =>
          syncAllCourseMcqLinksInFirestore({ courses: [safeCourse] })
        )
        .catch(() => {});
      showToast('কোর্স সফলভাবে Firebase-এ আপডেট করা হয়েছে', 'success');
      return true;
    } catch (err: any) {
      console.error('UPDATE ERROR:', {
        resourceType: 'course',
        documentId: courseId,
        firestorePath: `courses/${courseId}`,
        currentUserUid: currentUid,
        currentUserRole: currentRole,
        error: err?.message || err,
        code: err?.code,
      });
      const errMsg = formatFirestoreErrorMessage(err, 'কোর্স আপডেট ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return false;
    }
  };

  // Robust Course Deletion with Admin Firestore verification and safe related data handling
  const deleteCourse = async (courseId: string): Promise<boolean> => {
    setLastMutationError(null);
    console.log('DELETE BUTTON CLICKED');
    console.log('COURSE ID:', courseId);
    console.log('FIRESTORE PATH:', `courses/${courseId}`);

    if (!courseId) {
      const msg = 'কোর্স আইডি পাওয়া যায়নি';
      console.error('DELETE ERROR: No course ID provided');
      setLastMutationError(msg);
      showToast(msg, 'error');
      return false;
    }

    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন কোর্স মুছতে পারবেন';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return false;
    }

    console.log('DELETE CONFIRMATION: true');
    console.log('DELETE STARTED');

    try {
      console.log('[Firestore] Deleting document courses/' + courseId);
      const courseDocRef = doc(db, 'courses', courseId);
      await deleteDoc(courseDocRef);
      await confirmFirestoreWrite();
      console.log('[Firestore] Successfully deleted courses/' + courseId);

      // Handle related content documents safely
      try {
        const classesQ = query(collection(db, 'classes'), where('courseId', '==', courseId));
        const classSnaps = await getDocs(classesQ);
        if (!classSnaps.empty) {
          const batch = writeBatch(db);
          classSnaps.forEach((clsDoc) => {
            batch.delete(clsDoc.ref);
          });
          await batch.commit();
        }
      } catch (relatedErr) {
        console.warn('[Firestore] Related class cleanup notice (non-fatal):', relatedErr);
      }

      // Clean up course-specific referral settings safely
      try {
        await deleteDoc(doc(db, 'referralSettings', 'courseWise', 'courses', courseId));
        await deleteDoc(doc(db, 'referralSettings', courseId));
      } catch (refErr) {
        console.warn('[Firestore] Referral settings cleanup notice (non-fatal):', refErr);
      }

      // Safely update active student enrolledCourseIds list
      try {
        const usersQ = query(collection(db, 'users'), where('enrolledCourseIds', 'array-contains', courseId));
        const userSnaps = await getDocs(usersQ);
        if (!userSnaps.empty) {
          for (const uDoc of userSnaps.docs) {
            const currentEnrolled = uDoc.data().enrolledCourseIds || [];
            const updatedEnrolled = currentEnrolled.filter((id: string) => id !== courseId);
            await updateDoc(uDoc.ref, {
              enrolledCourseIds: updatedEnrolled,
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch (enrollErr) {
        console.warn('[Firestore] Student enrollment cleanup notice (non-fatal):', enrollErr);
      }

      // Update local context state only after confirmed Firestore deletion
      setCourses((prev) => prev.filter((c) => c.id !== courseId));
      if (selectedCourseId === courseId) {
        setSelectedCourseId(null);
      }

      console.log('DELETE SUCCESS');
      showToast('কোর্সটি সফলভাবে মুছে ফেলা হয়েছে (Course deleted successfully)', 'success');
      return true;
    } catch (err: any) {
      console.error('DELETE ERROR:', err);
      const errMsg = formatFirestoreErrorMessage(err, 'কোর্স মুছে ফেলা ব্যর্থ হয়েছে। দয়া করে আবার চেষ্টা করুন।');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return false;
    }
  };

  // Robust Live Class Deletion
  const deleteLiveClass = async (liveId: string): Promise<boolean> => {
    setLastMutationError(null);
    console.log('DELETE BUTTON CLICKED');
    console.log('LIVE ID:', liveId);
    console.log('FIRESTORE PATH:', `liveClasses/${liveId}`);

    if (!liveId) {
      const msg = 'লাইভ ক্লাস আইডি পাওয়া যায়নি';
      console.error('DELETE ERROR: No live class ID provided');
      setLastMutationError(msg);
      showToast(msg, 'error');
      return false;
    }

    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন লাইভ ক্লাস মুছতে পারবেন';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return false;
    }

    console.log('DELETE CONFIRMATION: true');
    console.log('DELETE STARTED');

    try {
      console.log('[Firestore] Deleting document liveClasses/' + liveId);
      await deleteDoc(doc(db, 'liveClasses', liveId));
      await confirmFirestoreWrite();
      console.log('[Firestore] Deleted document liveClasses/' + liveId);

      setLiveClasses((prev) => prev.filter((l) => l.id !== liveId));
      console.log('DELETE SUCCESS');
      showToast('লাইভ ক্লাস সফলভাবে মুছে ফেলা হয়েছে', 'info');
      return true;
    } catch (err: any) {
      console.error('DELETE ERROR:', err);
      const errMsg = formatFirestoreErrorMessage(err, 'লাইভ ক্লাস মুছে ফেলা ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return false;
    }
  };

  // Dynamic Category Management Methods
  const createCategory = async (categoryData: Partial<CourseCategory>): Promise<CourseCategory | null> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ক্যাটাগরি তৈরি করতে পারবেন';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return null;
    }

    try {
      const validation = validateCategoryInput({
        name: categoryData.name || categoryData.nameEn || '',
        nameBn: categoryData.nameBn || '',
        slug: categoryData.slug,
        thumbnail: categoryData.thumbnail ?? categoryData.image ?? '',
        description: categoryData.description,
        descriptionBn: categoryData.descriptionBn,
        sortOrder:
          categoryData.sortOrder !== undefined
            ? Number(categoryData.sortOrder)
            : (categoryData.displayOrder !== undefined ? Number(categoryData.displayOrder) : categories.length + 1),
        existingCategories: categories,
      });

      if (!validation.ok) {
        setLastMutationError(validation.error);
        showToast(validation.error, 'error');
        return null;
      }

      const nextOrder =
        categoryData.sortOrder !== undefined
          ? Number(categoryData.sortOrder)
          : (categoryData.displayOrder !== undefined ? Number(categoryData.displayOrder) : categories.length + 1);

      const safe = buildSafeCategory({
        id: categoryData.id,
        name: categoryData.name || categoryData.nameEn || categoryData.nameBn,
        slug: validation.slug,
        nameEn: categoryData.nameEn || categoryData.name || categoryData.nameBn,
        nameBn: categoryData.nameBn || categoryData.name || categoryData.nameEn,
        thumbnail: categoryData.thumbnail ?? categoryData.image ?? '',
        image: categoryData.thumbnail ?? categoryData.image ?? '',
        hasDivisions: categoryData.hasDivisions === true,
        divisions: Array.isArray(categoryData.divisions) ? categoryData.divisions : [],
        isActive: categoryData.isActive !== false,
        sortOrder: nextOrder,
        displayOrder: nextOrder,
        description: categoryData.description || '',
        descriptionBn: categoryData.descriptionBn || '',
        icon: categoryData.icon || 'BookOpen',
        color: categoryData.color || '',
        existingIds: categories.map((c) => c.id),
      });

      const sanitized = sanitizeFirestoreData(safe);
      const catRef = doc(db, 'categories', safe.id);

      await setDoc(catRef, sanitized);
      await confirmFirestoreWrite({ verifyDocRef: catRef, requireServerSnapExists: true });

      const normalized = normalizeCategory(safe, safe.id);
      setCategories((prev) =>
        sortCategories([...prev.filter((c) => c.id !== normalized.id), normalized])
      );

      showToast('ক্যাটাগরি সফলভাবে Firebase-এ তৈরি করা হয়েছে', 'success');
      return normalized;
    } catch (err: any) {
      console.error('[Firestore] Failed to create category:', err);
      const errMsg = formatFirestoreErrorMessage(err, 'ক্যাটাগরি তৈরি ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return null;
    }
  };

  const commitCoursePatchesInBatches = async (
    patches: Array<{ courseId: string; patch: Partial<Course> }>,
    finalCategoryOp?: (batch: ReturnType<typeof writeBatch>) => void
  ): Promise<void> => {
    const CHUNK_SIZE = 440;
    if (patches.length === 0) {
      if (finalCategoryOp) {
        const batch = writeBatch(db);
        finalCategoryOp(batch);
        await batch.commit();
      }
      return;
    }

    for (let i = 0; i < patches.length; i += CHUNK_SIZE) {
      const slice = patches.slice(i, i + CHUNK_SIZE);
      const isLastChunk = i + CHUNK_SIZE >= patches.length;
      const batch = writeBatch(db);
      for (const item of slice) {
        batch.update(doc(db, 'courses', item.courseId), sanitizeFirestoreData(item.patch) as any);
      }
      if (isLastChunk && finalCategoryOp) {
        finalCategoryOp(batch);
      }
      await batch.commit();
    }
  };

  const applyLocalCoursePatches = (patches: Array<{ courseId: string; patch: Partial<Course> }>) => {
    if (patches.length === 0) return;
    const patchMap = new Map(patches.map((p) => [p.courseId, p.patch]));
    setCourses((prev) =>
      prev.map((course) => {
        const patch = patchMap.get(course.id);
        return patch ? ({ ...course, ...patch } as Course) : course;
      })
    );
  };

  const updateCategory = async (categoryId: string, categoryData: Partial<CourseCategory>): Promise<boolean> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ক্যাটাগরি আপডেট করতে পারবেন';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return false;
    }

    try {
      const existingRaw = categories.find((c) => c.id === categoryId);
      if (!existingRaw) {
        const msg = 'ক্যাটাগরি খুঁজে পাওয়া যায়নি';
        setLastMutationError(msg);
        showToast(msg, 'error');
        return false;
      }
      const existing = normalizeCategory(existingRaw, categoryId);

      const nextName =
        categoryData.name !== undefined
          ? categoryData.name
          : (categoryData.nameEn !== undefined ? categoryData.nameEn : existing.name);
      const nextNameEn =
        categoryData.nameEn !== undefined
          ? categoryData.nameEn
          : (categoryData.name !== undefined ? categoryData.name : existing.nameEn);
      const nextNameBn =
        categoryData.nameBn !== undefined ? categoryData.nameBn : existing.nameBn;
      const nextSlug =
        categoryData.slug !== undefined && categoryData.slug.trim()
          ? categoryData.slug
          : existing.slug;
      const nextThumb =
        categoryData.thumbnail !== undefined
          ? categoryData.thumbnail
          : (categoryData.image !== undefined ? categoryData.image : existing.thumbnail);
      const nextOrder =
        categoryData.sortOrder !== undefined
          ? Number(categoryData.sortOrder)
          : (categoryData.displayOrder !== undefined ? Number(categoryData.displayOrder) : existing.sortOrder);

      const validation = validateCategoryInput({
        name: nextName,
        nameBn: nextNameBn,
        slug: nextSlug,
        thumbnail: nextThumb,
        description: categoryData.description !== undefined ? categoryData.description : existing.description,
        descriptionBn: categoryData.descriptionBn !== undefined ? categoryData.descriptionBn : existing.descriptionBn,
        sortOrder: nextOrder,
        existingCategories: categories,
        editingCategoryId: categoryId,
      });

      if (!validation.ok) {
        setLastMutationError(validation.error);
        showToast(validation.error, 'error');
        return false;
      }

      const safe = buildSafeCategory({
        ...existing,
        ...categoryData,
        id: categoryId, // Preserve stable immutable ID
        name: nextName || nextNameEn || nextNameBn,
        nameEn: nextNameEn || nextName || nextNameBn,
        nameBn: nextNameBn || nextName || nextNameEn,
        slug: validation.slug,
        thumbnail: nextThumb,
        image: nextThumb,
        hasDivisions: categoryData.hasDivisions !== undefined ? categoryData.hasDivisions : existing.hasDivisions,
        divisions: categoryData.divisions !== undefined ? categoryData.divisions : existing.divisions,
        isActive: categoryData.isActive !== undefined ? categoryData.isActive : existing.isActive,
        sortOrder: nextOrder,
        displayOrder: nextOrder,
        createdAt: existing.createdAt,
        updatedAt: new Date().toISOString(),
      });

      const normalized = normalizeCategory(safe, categoryId);
      const sanitized = sanitizeFirestoreData(normalized);
      const catRef = doc(db, 'categories', categoryId);

      // Sync denormalized category/division display labels on linked courses (never altering stable IDs)
      const syncPatches = buildCategoryRenameSyncPatches(courses, normalized);
      await commitCoursePatchesInBatches(syncPatches, (batch) => {
        batch.set(catRef, sanitized);
      });
      await confirmFirestoreWrite({ verifyDocRef: catRef, requireServerSnapExists: true });

      setCategories((prev) =>
        sortCategories(prev.map((c) => (c.id === categoryId ? normalized : c)))
      );
      applyLocalCoursePatches(syncPatches);

      showToast('ক্যাটাগরি সফলভাবে Firebase-এ আপডেট করা হয়েছে', 'success');
      return true;
    } catch (err: any) {
      console.error('[Firestore] Failed to update category:', err);
      const errMsg = formatFirestoreErrorMessage(err, 'ক্যাটাগরি আপডেট ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return false;
    }
  };

  const deleteCategorySafely = async (
    categoryId: string,
    resolution?: CategoryDeleteResolution | null
  ): Promise<{ ok: boolean; error?: string; updatedCoursesCount?: number }> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ক্যাটাগরি মুছতে পারবেন';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }

    const targetRaw = categories.find((c) => c.id === categoryId);
    if (!targetRaw) {
      const msg = 'ক্যাটাগরি খুঁজে পাওয়া যায়নি';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }

    const targetCategory = normalizeCategory(targetRaw, categoryId);
    const plan = buildDeleteCategoryCoursePatches({
      courses,
      categoryToDelete: targetCategory,
      allCategories: categories,
      resolution,
    });

    if (!plan.ok) {
      setLastMutationError(plan.error);
      showToast(plan.error, 'error');
      return { ok: false, error: plan.error };
    }

    try {
      const catRef = doc(db, 'categories', categoryId);
      await commitCoursePatchesInBatches(plan.patches, (batch) => {
        batch.delete(catRef);
      });
      await confirmFirestoreWrite();

      applyLocalCoursePatches(plan.patches);
      setCategories((prev) => prev.filter((c) => c.id !== categoryId));
      showToast(
        plan.patches.length > 0
          ? `ক্যাটাগরি মুছে ফেলা হয়েছে এবং ${plan.patches.length}টি কোর্স নিরাপদে আপডেট হয়েছে`
          : 'ক্যাটাগরি মুছে ফেলা হয়েছে',
        'success'
      );
      return { ok: true, updatedCoursesCount: plan.patches.length };
    } catch (err: any) {
      console.error('[Firestore] Failed to safely delete category:', err);
      const errMsg = formatFirestoreErrorMessage(err, 'ক্যাটাগরি মুছে ফেলা ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return { ok: false, error: errMsg };
    }
  };

  const deleteDivisionSafely = async (
    categoryId: string,
    divisionId: string,
    resolution?: DivisionDeleteResolution | null
  ): Promise<{ ok: boolean; error?: string; updatedCoursesCount?: number }> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন বিভাগ মুছতে পারবেন';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }

    const parentRaw = categories.find((c) => c.id === categoryId);
    if (!parentRaw) {
      const msg = 'ক্যাটাগরি খুঁজে পাওয়া যায়নি';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }

    const parentCategory = normalizeCategory(parentRaw, categoryId);
    if (!parentCategory.divisions.some((d) => d.id === divisionId)) {
      const msg = 'বিভাগ খুঁজে পাওয়া যায়নি';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }

    const plan = buildDeleteDivisionCoursePatches({
      courses,
      category: parentCategory,
      divisionIdToDelete: divisionId,
      allCategories: categories,
      resolution,
    });

    if (!plan.ok) {
      setLastMutationError(plan.error);
      showToast(plan.error, 'error');
      return { ok: false, error: plan.error };
    }

    try {
      const remainingDivisions = parentCategory.divisions.filter((d) => d.id !== divisionId);
      const updatedCategory = normalizeCategory(
        {
          ...parentCategory,
          divisions: remainingDivisions,
          updatedAt: new Date().toISOString(),
        },
        categoryId
      );

      const catRef = doc(db, 'categories', categoryId);
      await commitCoursePatchesInBatches(plan.patches, (batch) => {
        batch.set(catRef, sanitizeFirestoreData(updatedCategory));
      });
      await confirmFirestoreWrite({ verifyDocRef: catRef, requireServerSnapExists: true });

      applyLocalCoursePatches(plan.patches);
      setCategories((prev) =>
        sortCategories(prev.map((c) => (c.id === categoryId ? updatedCategory : c)))
      );

      showToast(
        plan.patches.length > 0
          ? `বিভাগ মুছে ফেলা হয়েছে এবং ${plan.patches.length}টি কোর্স নিরাপদে আপডেট হয়েছে`
          : 'বিভাগ মুছে ফেলা হয়েছে',
        'success'
      );
      return { ok: true, updatedCoursesCount: plan.patches.length };
    } catch (err: any) {
      console.error('[Firestore] Failed to safely delete division:', err);
      const errMsg = formatFirestoreErrorMessage(err, 'বিভাগ মুছে ফেলা ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return { ok: false, error: errMsg };
    }
  };

  const deleteCategory = async (categoryId: string): Promise<boolean> => {
    const existing = categories.find((c) => c.id === categoryId);
    if (existing) {
      const impact = getDeleteCategoryImpact(courses, existing);
      if (impact.requiresResolution) {
        const msg = `এই ক্যাটাগরিতে ${impact.affectedCourses.length}টি কোর্স যুক্ত আছে। মুছে ফেলার আগে সেগুলো অন্য ক্যাটাগরিতে স্থানান্তর বা আলাদা করুন।`;
        setLastMutationError(msg);
        showToast(msg, 'error');
        return false;
      }
    }
    const result = await deleteCategorySafely(categoryId, null);
    return result.ok;
  };

  const syncHomepageCategoriesToFirestore = async (): Promise<{
    ok: boolean;
    addedCount?: number;
    error?: string;
  }> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ক্যাটাগরি যোগ করতে পারবেন';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }

    const missing = buildMissingHomepageCategories(categories);
    if (missing.length === 0) {
      showToast('সব হোমপেজ ক্যাটাগরি ইতিমধ্যেই যুক্ত আছে।', 'info');
      return { ok: true, addedCount: 0 };
    }

    try {
      const batch = writeBatch(db);
      const prepared = missing.map((cat) => normalizeCategory(buildSafeCategory(cat), cat.id));
      for (const cat of prepared) {
        batch.set(doc(db, 'categories', cat.id), sanitizeFirestoreData(cat));
      }
      await batch.commit();
      await confirmFirestoreWrite();

      setCategories((prev) => {
        const existingIds = new Set(prev.map((c) => c.id));
        const toAppend = prepared.filter((c) => !existingIds.has(c.id));
        return sortCategories([...prev, ...toAppend]);
      });

      showToast(`হোমপেজের ${prepared.length}টি ক্যাটাগরি সফলভাবে যোগ করা হয়েছে।`, 'success');
      return { ok: true, addedCount: prepared.length };
    } catch (err: any) {
      console.error('[Firestore] Failed to sync homepage categories:', err);
      const errMsg = formatFirestoreErrorMessage(err, 'হোমপেজ ক্যাটাগরি যোগ করা ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return { ok: false, error: errMsg };
    }
  };

  const removeLegacyClass910CategoryFromFirestore = async (): Promise<{
    ok: boolean;
    removedCategoriesCount?: number;
    updatedCoursesCount?: number;
    error?: string;
  }> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ক্যাটাগরি পরিবর্তন করতে পারবেন';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }

    const plan = buildRemoveLegacyClass910Plan(courses, categories);
    if (plan.legacyCategories.length === 0 && plan.coursePatches.length === 0) {
      showToast('কোনো পুরোনো নবম-দশম ক্যাটাগরি পাওয়া যায়নি।', 'info');
      return { ok: true, removedCategoriesCount: 0, updatedCoursesCount: 0 };
    }

    try {
      await commitCoursePatchesInBatches(plan.coursePatches, (batch) => {
        for (const cat of plan.legacyCategories) {
          batch.delete(doc(db, 'categories', cat.id));
        }
      });
      await confirmFirestoreWrite();

      applyLocalCoursePatches(plan.coursePatches);
      if (plan.legacyCategories.length > 0) {
        const removedIds = new Set(plan.legacyCategories.map((c) => c.id));
        setCategories((prev) => prev.filter((c) => !removedIds.has(c.id)));
      }

      showToast(
        `পুরোনো নবম-দশম ক্যাটাগরি সরানো হয়েছে (${plan.coursePatches.length}টি কোর্স আপডেট)।`,
        'success'
      );
      return {
        ok: true,
        removedCategoriesCount: plan.legacyCategories.length,
        updatedCoursesCount: plan.coursePatches.length,
      };
    } catch (err: any) {
      console.error('[Firestore] Failed to remove legacy Class 9-10 category:', err);
      const errMsg = formatFirestoreErrorMessage(err, 'পুরোনো নবম-দশম ক্যাটাগরি সরানো ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return { ok: false, error: errMsg };
    }
  };

  const coursesRef = useRef<Course[]>(courses);
  coursesRef.current = courses;
  const categoriesRef = useRef<CourseCategory[]>(categories);
  categoriesRef.current = categories;
  const platformsRef = useRef<PlatformRecord[]>(platforms);
  platformsRef.current = platforms;
  const instructorsRef = useRef<PlatformInstructor[]>(instructors);
  instructorsRef.current = instructors;

  // --- ADMIN PLATFORM & INSTRUCTOR CRUD ACTIONS ---
  const createPlatform = async (data: {
    name: string;
    thumbnailUrl?: string;
    isActive?: boolean;
  }): Promise<PlatformRecord | null> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন প্ল্যাটফর্ম তৈরি করতে পারবেন।';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return null;
    }

    const validation = validatePlatformInput({
      name: data.name,
      thumbnailUrl: data.thumbnailUrl,
      existingPlatforms: platformsRef.current,
    });
    if (!validation.ok) {
      const errBn = (validation as { errorBn?: string }).errorBn || 'প্ল্যাটফর্মের তথ্য সঠিক নয়।';
      setLastMutationError(errBn);
      showToast(errBn, 'error');
      return null;
    }

    const now = new Date().toISOString();
    const id = generatePlatformId(validation.name);
    const record: PlatformRecord = normalizePlatformRecord({
      id,
      name: validation.name,
      thumbnailUrl: validation.thumbnailUrl,
      isActive: typeof data.isActive === 'boolean' ? data.isActive : true,
      createdAt: now,
      updatedAt: now,
      ...(currentUser?.uid ? { createdBy: currentUser.uid, updatedBy: currentUser.uid } : {}),
    });

    try {
      const platRef = doc(db, 'platforms', id);
      await setDoc(platRef, sanitizeFirestoreData(record));
      await confirmFirestoreWrite({ verifyDocRef: platRef, requireServerSnapExists: true });
      setPlatforms((prev) => [...prev.filter((p) => p.id !== id), record]);
      showToast('প্ল্যাটফর্ম সফলভাবে তৈরি করা হয়েছে!', 'success');
      return record;
    } catch (err: any) {
      const errMsg = formatFirestoreErrorMessage(err, 'প্ল্যাটফর্ম তৈরি করতে ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return null;
    }
  };

  const updatePlatform = async (
    platformId: string,
    data: { name: string; thumbnailUrl?: string; isActive?: boolean }
  ): Promise<boolean> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন প্ল্যাটফর্ম সম্পাদনা করতে পারবেন।';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return false;
    }

    const existing = platformsRef.current.find((p) => p.id === platformId);
    if (!existing) {
      showToast('প্ল্যাটফর্মটি খুঁজে পাওয়া যায়নি।', 'error');
      return false;
    }

    const validation = validatePlatformInput({
      name: data.name,
      thumbnailUrl: data.thumbnailUrl,
      existingPlatforms: platformsRef.current,
      editingPlatformId: platformId,
    });
    if (!validation.ok) {
      const errBn = (validation as { errorBn?: string }).errorBn || 'প্ল্যাটফর্মের তথ্য সঠিক নয়।';
      setLastMutationError(errBn);
      showToast(errBn, 'error');
      return false;
    }

    const updated = normalizePlatformRecord({
      ...existing,
      name: validation.name,
      thumbnailUrl: validation.thumbnailUrl,
      isActive: typeof data.isActive === 'boolean' ? data.isActive : existing.isActive,
      updatedAt: new Date().toISOString(),
      ...(currentUser?.uid ? { updatedBy: currentUser.uid } : {}),
    });

    try {
      const platRef = doc(db, 'platforms', platformId);
      await setDoc(platRef, sanitizeFirestoreData(updated));
      await confirmFirestoreWrite({ verifyDocRef: platRef, requireServerSnapExists: true });
      setPlatforms((prev) => prev.map((p) => (p.id === platformId ? updated : p)));
      showToast('প্ল্যাটফর্ম সফলভাবে আপডেট করা হয়েছে!', 'success');
      return true;
    } catch (err: any) {
      const errMsg = formatFirestoreErrorMessage(err, 'প্ল্যাটফর্ম আপডেট করতে ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return false;
    }
  };

  const togglePlatformStatus = async (platformId: string, isActive: boolean): Promise<boolean> => {
    const existing = platformsRef.current.find((p) => p.id === platformId);
    if (!existing) return false;
    return updatePlatform(platformId, {
      name: existing.name,
      thumbnailUrl: existing.thumbnailUrl,
      isActive,
    });
  };

  const deletePlatform = async (platformId: string): Promise<{ ok: boolean; error?: string }> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন প্ল্যাটফর্ম মুছতে পারবেন।';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }

    const guard = canDeletePlatform(platformId, instructorsRef.current, coursesRef.current);
    if (!guard.allowed) {
      setLastMutationError(guard.reasonBn);
      showToast(guard.reasonBn, 'warning');
      return { ok: false, error: guard.reasonBn };
    }

    try {
      await deleteDoc(doc(db, 'platforms', platformId));
      await confirmFirestoreWrite();
      setPlatforms((prev) => prev.filter((p) => p.id !== platformId));
      showToast('প্ল্যাটফর্ম সফলভাবে মুছে ফেলা হয়েছে।', 'success');
      return { ok: true };
    } catch (err: any) {
      const errMsg = formatFirestoreErrorMessage(err, 'প্ল্যাটফর্ম মুছতে ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return { ok: false, error: errMsg };
    }
  };

  const createInstructor = async (data: {
    platformId: string;
    name: string;
    designation: string;
    photoUrl?: string;
    isActive?: boolean;
  }): Promise<PlatformInstructor | null> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ইন্সট্রাক্টর যোগ করতে পারবেন।';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return null;
    }

    const validation = validateInstructorInput({
      platformId: data.platformId,
      name: data.name,
      designation: data.designation,
      photoUrl: data.photoUrl,
      existingPlatforms: platformsRef.current,
    });
    if (!validation.ok) {
      const errBn = (validation as { errorBn?: string }).errorBn || 'ইন্সট্রাক্টরের তথ্য সঠিক নয়।';
      setLastMutationError(errBn);
      showToast(errBn, 'error');
      return null;
    }

    const now = new Date().toISOString();
    const id = generateInstructorId(validation.name);
    const record = normalizePlatformInstructor({
      id,
      platformId: validation.platformId,
      name: validation.name,
      designation: validation.designation,
      photoUrl: validation.photoUrl,
      isActive: typeof data.isActive === 'boolean' ? data.isActive : true,
      createdAt: now,
      updatedAt: now,
      ...(currentUser?.uid ? { createdBy: currentUser.uid, updatedBy: currentUser.uid } : {}),
    });

    try {
      const instRef = doc(db, 'instructors', id);
      await setDoc(instRef, sanitizeFirestoreData(record));
      await confirmFirestoreWrite({ verifyDocRef: instRef, requireServerSnapExists: true });
      setInstructors((prev) => [...prev.filter((i) => i.id !== id), record]);
      showToast('ইন্সট্রাক্টর প্রোফাইল সফলভাবে তৈরি হয়েছে!', 'success');
      return record;
    } catch (err: any) {
      const errMsg = formatFirestoreErrorMessage(err, 'ইন্সট্রাক্টর যোগ করতে ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return null;
    }
  };

  const updateInstructor = async (
    instructorId: string,
    data: {
      platformId?: string;
      name: string;
      designation: string;
      photoUrl?: string;
      isActive?: boolean;
    }
  ): Promise<boolean> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ইন্সট্রাক্টর সম্পাদনা করতে পারবেন।';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return false;
    }

    const existing = instructorsRef.current.find((i) => i.id === instructorId);
    if (!existing) {
      showToast('ইন্সট্রাক্টর প্রোফাইল খুঁজে পাওয়া যায়নি।', 'error');
      return false;
    }

    const targetPlatformId = data.platformId || existing.platformId;
    const validation = validateInstructorInput({
      platformId: targetPlatformId,
      name: data.name,
      designation: data.designation,
      photoUrl: data.photoUrl,
      existingPlatforms: platformsRef.current,
    });
    if (!validation.ok) {
      const errBn = (validation as { errorBn?: string }).errorBn || 'ইন্সট্রাক্টরের তথ্য সঠিক নয়।';
      setLastMutationError(errBn);
      showToast(errBn, 'error');
      return false;
    }

    const updated = normalizePlatformInstructor({
      ...existing,
      platformId: validation.platformId,
      name: validation.name,
      designation: validation.designation,
      photoUrl: validation.photoUrl,
      isActive: typeof data.isActive === 'boolean' ? data.isActive : existing.isActive,
      updatedAt: new Date().toISOString(),
      ...(currentUser?.uid ? { updatedBy: currentUser.uid } : {}),
    });

    try {
      const instRef = doc(db, 'instructors', instructorId);
      await setDoc(instRef, sanitizeFirestoreData(updated));
      await confirmFirestoreWrite({ verifyDocRef: instRef, requireServerSnapExists: true });
      setInstructors((prev) => prev.map((i) => (i.id === instructorId ? updated : i)));
      showToast('ইন্সট্রাক্টর প্রোফাইল আপডেট করা হয়েছে!', 'success');
      return true;
    } catch (err: any) {
      const errMsg = formatFirestoreErrorMessage(err, 'ইন্সট্রাক্টর আপডেট করতে ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return false;
    }
  };

  const toggleInstructorStatus = async (instructorId: string, isActive: boolean): Promise<boolean> => {
    const existing = instructorsRef.current.find((i) => i.id === instructorId);
    if (!existing) return false;
    return updateInstructor(instructorId, {
      platformId: existing.platformId,
      name: existing.name,
      designation: existing.designation,
      photoUrl: existing.photoUrl,
      isActive,
    });
  };

  const deleteInstructor = async (instructorId: string): Promise<{ ok: boolean; error?: string }> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ইন্সট্রাক্টর মুছতে পারবেন।';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return { ok: false, error: msg };
    }

    const guard = canDeleteInstructor(instructorId, coursesRef.current);
    if (!guard.allowed) {
      setLastMutationError(guard.reasonBn);
      showToast(guard.reasonBn, 'warning');
      return { ok: false, error: guard.reasonBn };
    }

    try {
      await deleteDoc(doc(db, 'instructors', instructorId));
      await confirmFirestoreWrite();
      setInstructors((prev) => prev.filter((i) => i.id !== instructorId));
      showToast('ইন্সট্রাক্টর প্রোফাইল মুছে ফেলা হয়েছে।', 'success');
      return { ok: true };
    } catch (err: any) {
      const errMsg = formatFirestoreErrorMessage(err, 'ইন্সট্রাক্টর মুছতে ব্যর্থ হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return { ok: false, error: errMsg };
    }
  };

  const autoAlignInFlightRef = useRef<boolean>(false);
  const lastAutoAlignFingerprintRef = useRef<string>('');

  const CHAPTER_ALIGN_FINGERPRINT_KEY = 'nexora_chapter_align_fp_v2';
  const clearChapterAlignmentCache = useCallback(() => {
    try {
      window.localStorage?.removeItem(CHAPTER_ALIGN_FINGERPRINT_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const loadCentralLibraryForCourse = useCallback(
    async (
      course: Course | null | undefined,
      options?: { forceRefresh?: boolean }
    ): Promise<CentralLibraryBundle | null> => {
      const libraryId = resolveCourseLibraryId(course, categoriesRef.current);
      if (!libraryId) return null;

      if (!options?.forceRefresh && libraryId in centralLibrariesRef.current) {
        return centralLibrariesRef.current[libraryId] ?? null;
      }

      setCentralLibraryLoadingIds((prev) =>
        prev[libraryId] ? prev : { ...prev, [libraryId]: true }
      );
      try {
        const bundle = await fetchCentralLibrary(libraryId, {
          forceRefresh: Boolean(options?.forceRefresh),
          includeInactive: false,
        });
        setCentralLibrariesById((prev) => ({ ...prev, [libraryId]: bundle }));
        return bundle;
      } catch (err) {
        console.warn(`[CentralLibrary] Failed to load library ${libraryId}:`, err);
        setCentralLibrariesById((prev) =>
          libraryId in prev ? prev : { ...prev, [libraryId]: null }
        );
        return null;
      } finally {
        setCentralLibraryLoadingIds((prev) => {
          if (!prev[libraryId]) return prev;
          const next = { ...prev };
          delete next[libraryId];
          return next;
        });
      }
    },
    []
  );

  const invalidateCentralLibrary = useCallback((libraryId?: string | null) => {
    invalidateCentralLibraryCache(libraryId);
    if (libraryId) {
      const clean = libraryId.endsWith('::admin') ? libraryId.slice(0, -7) : libraryId;
      setCentralLibrariesById((prev) => {
        if (!(clean in prev)) return prev;
        const next = { ...prev };
        delete next[clean];
        return next;
      });
    } else {
      setCentralLibrariesById({});
    }
    clearChapterAlignmentCache();
  }, [clearChapterAlignmentCache]);

  const alignAllCoursesChaptersWithLibrary = useCallback(
    async (options?: {
      silent?: boolean;
      libraryData?: ChapterLibrarySnapshotLike;
    }): Promise<{
      ok: boolean;
      updatedCoursesCount?: number;
      updatedChaptersCount?: number;
      error?: string;
    }> => {
      const silent = Boolean(options?.silent);
      if (autoAlignInFlightRef.current) {
        return { ok: true, updatedCoursesCount: 0, updatedChaptersCount: 0 };
      }

      if (!silent) {
        setLastMutationError(null);
      }

      const adminCheck = await verifyCurrentAdminDetailed();
      if (!adminCheck.ok) {
        const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন অধ্যায়ের সিরিয়াল সাজাতে পারবেন';
        if (!silent) {
          setLastMutationError(msg);
          showToast(msg, 'error');
        }
        return { ok: false, error: msg };
      }

      autoAlignInFlightRef.current = true;
      try {
        const latestCourses = coursesRef.current;
        const latestCategories = categoriesRef.current;
        if (latestCourses.length === 0) {
          if (!silent) {
            showToast('সাজানোর মতো কোনো কোর্স পাওয়া যায়নি।', 'info');
          }
          return { ok: true, updatedCoursesCount: 0, updatedChaptersCount: 0 };
        }

        let plan: AllCoursesChapterAlignmentPlan;
        if (options?.libraryData) {
          plan = buildAllCoursesChapterAlignmentPlan(
            latestCourses,
            options.libraryData,
            latestCategories
          );
        } else {
          // Load only the distinct active Central Libraries referenced by courses with chapters
          const distinctLibIds = new Set<string>();
          for (const course of latestCourses) {
            const hasChapters = (course.subjects || []).some(
              (s) => Array.isArray(s.chapters) && s.chapters.length > 0
            );
            if (!hasChapters) continue;
            const libId = resolveCourseLibraryId(course, latestCategories);
            if (libId) distinctLibIds.add(libId);
          }

          const bundlesByLibId = new Map<string, CentralLibraryBundle | null>();
          const idsList = Array.from(distinctLibIds);
          if (idsList.length > 0) {
            const settled = await Promise.allSettled(
              idsList.map(async (id) => ({
                id,
                bundle: await fetchCentralLibrary(id, { includeInactive: false }),
              }))
            );
            for (const entry of settled) {
              if (entry.status === 'fulfilled') {
                bundlesByLibId.set(entry.value.id, entry.value.bundle);
              }
            }
          }

          const combinedUpdates: AllCoursesChapterAlignmentPlan['courseUpdates'] = [];
          let totalSubjects = 0;
          let totalChapters = 0;

          for (const course of latestCourses) {
            const libId = resolveCourseLibraryId(course, latestCategories);
            const bundle = libId ? bundlesByLibId.get(libId) : null;
            const scopedSnapshot: ChapterLibrarySnapshotLike =
              bundle && bundle.library?.active
                ? {
                    categories: [
                      {
                        id: bundle.library.id,
                        name: bundle.library.divisionName
                          ? `${bundle.library.categoryName} ${bundle.library.divisionName}`
                          : bundle.library.categoryName,
                        normalizedName: (
                          bundle.library.divisionName
                            ? `${bundle.library.categoryName} ${bundle.library.divisionName}`
                            : bundle.library.categoryName
                        )
                          .toLowerCase()
                          .trim(),
                      },
                    ],
                    subjects: bundle.subjects
                      .filter((s) => s.active)
                      .map((s) => ({
                        id: s.id,
                        categoryId: bundle.library.id,
                        name: s.name,
                        normalizedName: s.normalizedName,
                      })),
                    chapters: bundle.chapters
                      .filter((c) => c.active)
                      .map((c) => ({
                        id: c.id,
                        categoryId: bundle.library.id,
                        subjectId: c.subjectId,
                        number: c.number,
                        name: c.name,
                        normalizedName: c.normalizedName,
                      })),
                  }
                : { categories: [], subjects: [], chapters: [] };

            const singlePlan = buildAllCoursesChapterAlignmentPlan(
              [course],
              scopedSnapshot,
              latestCategories
            );
            if (singlePlan.courseUpdates.length > 0) {
              combinedUpdates.push(...singlePlan.courseUpdates);
              totalSubjects += singlePlan.totalSubjects;
              totalChapters += singlePlan.totalChapters;
            }
          }

          plan = {
            courseUpdates: combinedUpdates,
            totalCourses: combinedUpdates.length,
            totalSubjects,
            totalChapters,
          };
        }

        if (plan.totalCourses === 0) {
          const cleanFp = buildCoursesChaptersFingerprint(latestCourses, latestCategories);
          lastAutoAlignFingerprintRef.current = cleanFp;
          try {
            window.localStorage?.setItem(CHAPTER_ALIGN_FINGERPRINT_KEY, cleanFp);
          } catch {
            // Ignore storage errors
          }
          if (!silent) {
            showToast('সব কোর্সের অধ্যায় ইতিমধ্যেই লাইব্রেরি সিরিয়াল অনুযায়ী সাজানো আছে।', 'info');
          }
          return { ok: true, updatedCoursesCount: 0, updatedChaptersCount: 0 };
        }

        const courseById = new Map<string, Course>(latestCourses.map((c) => [c.id, c]));
        const safeUpdates: Array<{
          course: Course;
          updatedChaptersCount: number;
          payload: Record<string, any>;
        }> = [];

        for (const item of plan.courseUpdates) {
          const existing = courseById.get(item.courseId);
          if (!existing) continue;
          const safeCourse = buildSafeCourse({
            ...existing,
            id: existing.id,
            subjects: item.updatedSubjects,
          });
          const payload = sanitizeFirestoreData({
            subjects: safeCourse.subjects,
            subjectsCount: safeCourse.subjectsCount,
            classesCount: safeCourse.classesCount,
            slidesCount: safeCourse.slidesCount,
          });
          const docBytes = estimateFirestoreDocBytes(sanitizeFirestoreData(safeCourse));
          if (docBytes > MAX_FIRESTORE_COURSE_BYTES) {
            console.warn(
              `[ChapterAlign] Skipping oversized course ${existing.id} (${Math.round(docBytes / 1024)} KB)`
            );
            continue;
          }
          safeUpdates.push({
            course: safeCourse,
            updatedChaptersCount: item.updatedChaptersCount,
            payload,
          });
        }

        if (safeUpdates.length === 0) {
          if (!silent) {
            showToast('কোনো কোর্স আপডেট করা যায়নি (ডকুমেন্ট সাইজ সীমা)।', 'warning');
          }
          return { ok: true, updatedCoursesCount: 0, updatedChaptersCount: 0 };
        }

        // Keep batches compact (15 courses max) to stay safely under Firestore's 10 MiB batch payload limit
        const CHUNK_SIZE = 15;
        for (let i = 0; i < safeUpdates.length; i += CHUNK_SIZE) {
          const slice = safeUpdates.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const entry of slice) {
            batch.update(doc(db, 'courses', entry.course.id), entry.payload);
          }
          await batch.commit();
        }
        await confirmFirestoreWrite();

        const updatedMap = new Map<string, Course>(safeUpdates.map((u) => [u.course.id, u.course]));
        const nextCourses = latestCourses.map((c) => updatedMap.get(c.id) || c);
        const totalUpdatedChapters = safeUpdates.reduce((sum, u) => sum + u.updatedChaptersCount, 0);

        const nextFp = buildCoursesChaptersFingerprint(nextCourses, latestCategories);
        lastAutoAlignFingerprintRef.current = nextFp;
        try {
          window.localStorage?.setItem(CHAPTER_ALIGN_FINGERPRINT_KEY, nextFp);
        } catch {
          // Ignore storage errors
        }

        setCourses((prev) => prev.map((c) => updatedMap.get(c.id) || c));

        showToast(
          `${safeUpdates.length}টি কোর্সের ${totalUpdatedChapters}টি অধ্যায় লাইব্রেরি সিরিয়াল অনুযায়ী সাজানো হয়েছে।`,
          'success'
        );
        return {
          ok: true,
          updatedCoursesCount: safeUpdates.length,
          updatedChaptersCount: totalUpdatedChapters,
        };
      } catch (err: any) {
        console.warn('[ChapterAlign] Auto-alignment skipped or failed:', err);
        clearChapterAlignmentCache();
        const errMsg = formatFirestoreErrorMessage(
          err,
          'অধ্যায়ের সিরিয়াল চ্যাপ্টার লাইব্রেরির সাথে মেলানো যায়নি।'
        );
        if (!silent) {
          setLastMutationError(errMsg);
          showToast(errMsg, 'error');
        }
        return { ok: false, error: errMsg };
      } finally {
        autoAlignInFlightRef.current = false;
      }
    },
    []
  );

  // 1-Click Database Starter Seed Function
  const seedStarterDataToFirebase = async (): Promise<boolean> => {
    setLastMutationError(null);
    const adminCheck = await verifyCurrentAdminDetailed();
    if (!adminCheck.ok) {
      const msg = adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ডাটাবেজ সিড করতে পারবেন';
      setLastMutationError(msg);
      showToast(msg, 'error');
      return false;
    }

    try {
      showToast('ডাটাবেজে প্রাথমিক কোর্স ও ক্যাটাগরি ডাটা সংরক্ষিত হচ্ছে...', 'info');

      // 1. Seed categories
      for (const cat of initialCategories) {
        const safe = buildSafeCategory(cat);
        await setDoc(doc(db, 'categories', safe.id), sanitizeFirestoreData(safe), { merge: true });
      }

      // 2. Seed starter master courses
      for (const crs of starterSampleCourses) {
        const safe = buildSafeCourse(crs);
        await setDoc(doc(db, 'courses', safe.id), sanitizeFirestoreData(safe), { merge: true });
      }

      // 3. Seed starter live classes
      for (const live of starterSampleLiveClasses) {
        await setDoc(doc(db, 'liveClasses', live.id), sanitizeFirestoreData(live), { merge: true });
      }

      await confirmFirestoreWrite({ timeoutMs: 15000 });

      setCategories(initialCategories);
      setCourses(starterSampleCourses);
      setLiveClasses(starterSampleLiveClasses);

      showToast('সকল প্রাথমিক কোর্স, সাবজেক্ট ও ক্যাটাগরি ডাটাবেজে সফলভাবে সংরক্ষিত হয়েছে!', 'success');
      return true;
    } catch (err: any) {
      console.error('[Firestore Seed Error]:', err);
      const errMsg = formatFirestoreErrorMessage(err, 'ডাটাবেজে সিড করতে সমস্যা হয়েছে');
      setLastMutationError(errMsg);
      showToast(errMsg, 'error');
      return false;
    }
  };

  const isCurrentUserAdmin = Boolean(
    currentUser && (
      currentUser.role === 'admin' ||
      currentUser.role === 'super_admin' ||
      currentUser.adminRole === 'admin' ||
      currentUser.adminRole === 'super_admin' ||
      (currentUser as any).role === 'super_admin'
    )
  );

  const isAdmin = isCurrentUserAdmin;

  // Automatically align older unlinked/unsorted course chapters against the Chapter Library
  // once per unique curriculum state when an admin is signed in (runs outside onSnapshot).
  useEffect(() => {
    if (authInitializing || !isCurrentUserAdmin || !auth.currentUser?.uid) return;
    if (!coursesLoaded || courses.length === 0) return;
    if (autoAlignInFlightRef.current) return;
    if (!hasUnalignedOrUnlinkedChapters(courses)) return;

    const fingerprint = buildCoursesChaptersFingerprint(courses, categories);
    if (lastAutoAlignFingerprintRef.current === fingerprint) return;
    try {
      if (window.localStorage?.getItem(CHAPTER_ALIGN_FINGERPRINT_KEY) === fingerprint) {
        lastAutoAlignFingerprintRef.current = fingerprint;
        return;
      }
    } catch {
      // Ignore storage access errors
    }

    lastAutoAlignFingerprintRef.current = fingerprint;
    let timerFired = false;
    const timerId = window.setTimeout(() => {
      timerFired = true;
      void alignAllCoursesChaptersWithLibrary({ silent: true });
    }, 2500);

    return () => {
      window.clearTimeout(timerId);
      if (!timerFired && lastAutoAlignFingerprintRef.current === fingerprint) {
        lastAutoAlignFingerprintRef.current = '';
      }
    };
  }, [
    authInitializing,
    isCurrentUserAdmin,
    coursesLoaded,
    courses,
    categories,
    alignAllCoursesChaptersWithLibrary,
  ]);

  const updateCurrentUserProfile = useCallback((patch: Partial<UserProfile>) => {
    setCurrentUser((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        ...patch,
      };
    });
  }, []);

  const contextValue = useMemo(
    () => ({
      currentUser,
      isAdmin,
      courses,
      comboCourses,
      comboEnrollments,
      categories,
      platforms,
      instructors,
      liveClasses,
      notifications,
      activeTab,
      currentView,
      hideBottomNavigation,
      setHideBottomNavigation,
      selectedCourse,
      selectedCombo,
      selectedSubject,
      selectedLearnSubjectId,
      selectedLearnChapterId,
      selectedClass,
      selectedSlide,
      selectedLiveClass,
      enrollmentModalCourse,
      enrollmentModalCombo,
      isOnline,
      toast,
      authLoading,
      authInitializing,
      loginWithGoogle,
      loginWithEmail,
      registerWithEmail,
      pendingAuthConflict,
      clearPendingAuthConflict,
      resolveCredentialConflictWithEmail,
      recoverSplitGoogleToEmailAccount,
      linkEmailPasswordToAccount,
      linkGoogleAccount,
      resetPasswordEmail,
      logoutUser,
      activeSessions,
      currentSessionId,
      revokeSession,
      createCourse,
      updateCourse,
      deleteCourse,
      createCategory,
      updateCategory,
      deleteCategory,
      deleteCategorySafely,
      deleteDivisionSafely,
      syncHomepageCategoriesToFirestore,
      removeLegacyClass910CategoryFromFirestore,
      alignAllCoursesChaptersWithLibrary,
      deleteLiveClass,
      seedStarterDataToFirebase,
      createPlatform,
      updatePlatform,
      togglePlatformStatus,
      deletePlatform,
      createInstructor,
      updateInstructor,
      toggleInstructorStatus,
      deleteInstructor,
      lastMutationError,
      clearLastMutationError,
      showToast,
      setActiveTab,
      requestedCoursesCategory,
      openCoursesByCategory,
      clearRequestedCoursesCategory,
      navigateTo,
      goBack,
      openCourseDetails,
      selectedPlatformId,
      selectedInstructorId,
      openPlatformDetails,
      openInstructorProfile,
      selectedEbookId,
      selectedEbookSnapshot,
      ebookDetailsPreviewMode,
      ebookDetailsAutoFullscreen,
      openEbookDetails,
      accountSubTab,
      setAccountSubTab,
      openAccountPerformance,
      openLearnCourse,
      openCourseExams,
      openLearnSubject,
      openLearnChapter,
      openQuizCourse,
      openComboDetails,
      openClassPlayer,
      openChapter,
      openQuiz,
      selectedChapterTargetId,
      selectedQuizTarget,
      clearChapterTarget,
      clearQuizTarget,
      openSlideViewer,
      openLiveClass,
      openEnrollmentModal,
      closeEnrollmentModal,
      openComboEnrollmentModal,
      closeComboEnrollmentModal,
      confirmEnrollmentRequestId,
      openEnrollmentConfirmation,
      isCourseAccessExpired,
      getCourseAccessRecord,
      hasActiveCourseAccess,
      isCourseAccessLoading,
      enrollmentContacts,
      updateEnrollmentContacts,
      courseEnrollmentCounts,
      getCourseEnrollmentCount,
      getCourseRealEnrollmentCount,
      toggleCompleteClass,
      toggleCompleteSlide,
      viewHistory,
      markNotificationRead,
      markAllNotificationsRead,
      markNotificationAsRead: markNotificationRead,
      markAllNotificationsAsRead: markAllNotificationsRead,
      openSlideById,
      getOverallStats,
      updateCurrentUserProfile,
      centralLibrariesById,
      centralLibraryLoadingIds,
      loadCentralLibraryForCourse,
      invalidateCentralLibrary,
    }),
    // Only recompute provider value when core reactive data/navigation/auth state changes
    [
      currentUser,
      isAdmin,
      courses,
      comboCourses,
      comboEnrollments,
      categories,
      platforms,
      instructors,
      centralLibrariesById,
      centralLibraryLoadingIds,
      loadCentralLibraryForCourse,
      invalidateCentralLibrary,
      liveClasses,
      notifications,
      activeTab,
      currentView,
      hideBottomNavigation,
      selectedCourse,
      selectedCombo,
      selectedSubject,
      selectedLearnSubjectId,
      selectedLearnChapterId,
      selectedClass,
      selectedSlide,
      selectedLiveClass,
      enrollmentModalCourse,
      enrollmentModalCombo,
      isOnline,
      authLoading,
      authInitializing,
      pendingAuthConflict,
      activeSessions,
      currentSessionId,
      lastMutationError,
      selectedChapterTargetId,
      selectedQuizTarget,
      confirmEnrollmentRequestId,
      isCourseAccessLoading,
      enrollmentContacts,
      courseEnrollmentCounts,
      viewHistory,
      hasActiveCourseAccess,
      isCourseAccessExpired,
      getCourseAccessRecord,
      getCourseEnrollmentCount,
      getCourseRealEnrollmentCount,
      showToast,
      setActiveTab,
      requestedCoursesCategory,
      openCoursesByCategory,
      clearRequestedCoursesCategory,
      navigateTo,
      goBack,
      openCourseDetails,
      selectedPlatformId,
      selectedInstructorId,
      openPlatformDetails,
      openInstructorProfile,
      selectedEbookId,
      selectedEbookSnapshot,
      ebookDetailsPreviewMode,
      ebookDetailsAutoFullscreen,
      openEbookDetails,
      accountSubTab,
      setAccountSubTab,
      openAccountPerformance,
      openLearnCourse,
      openCourseExams,
      openLearnSubject,
      openLearnChapter,
      openQuizCourse,
      openChapter,
      getOverallStats,
      updateCurrentUserProfile,
    ]
  );

  return (
    <AppContext.Provider value={contextValue}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};

