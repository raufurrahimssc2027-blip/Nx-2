import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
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
  CourseAccessItem
} from '../types';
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
import {
  initialUser,
  mockCourses,
  mockLiveClasses,
  mockNotifications,
  initialCategories,
  starterSampleCourses,
  starterSampleLiveClasses
} from '../data/mockData';
import { auth, db, googleProvider } from '../lib/firebase';
import {
  sanitizeFirestoreData,
  buildSafeCourse,
  buildSafeCategory,
  calculatePublicEnrollment,
  sortSubjectsByOrder,
  estimateFirestoreDocBytes,
  MAX_FIRESTORE_COURSE_BYTES,
} from '../lib/firestoreUtils';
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
import { isNativeAndroid, nativeGoogleSignIn } from '../lib/capacitor';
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
  User as FirebaseUser
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromCache,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  onSnapshot,
  getDocs,
  query,
  where,
  serverTimestamp,
  Timestamp,
  writeBatch
} from 'firebase/firestore';

interface ToastState {
  id: string;
  text: string;
  type: 'success' | 'info' | 'error' | 'warning';
}

interface AppContextType {
  currentUser: UserProfile | null;
  isAdmin: boolean;
  courses: Course[];
  categories: CourseCategory[];
  liveClasses: LiveClassItem[];
  notifications: NotificationItem[];
  activeTab: NavigationTab;
  currentView: ScreenView;
  viewHistory: ScreenView[];
  hideBottomNavigation: boolean;
  setHideBottomNavigation: (hide: boolean) => void;
  selectedCourse: Course | null;
  selectedSubject: Subject | null;
  selectedClass: ClassItem | null;
  selectedSlide: SlideItem | null;
  selectedLiveClass: LiveClassItem | null;
  enrollmentModalCourse: Course | null;
  isOnline: boolean;
  toast: ToastState | null;
  authLoading: boolean;
  authInitializing: boolean;

  // Auth Actions
  loginWithGoogle: () => Promise<FirebaseUser | null>;
  loginWithEmail: (email: string, password: string) => Promise<FirebaseUser | null>;
  registerWithEmail: (email: string, password: string, name?: string) => Promise<FirebaseUser | null>;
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
  deleteLiveClass?: (liveId: string) => Promise<boolean>;
  seedStarterDataToFirebase?: () => Promise<boolean>;

  // General Actions
  showToast: (text: string, type?: 'success' | 'info' | 'error' | 'warning') => void;
  setActiveTab: (tab: NavigationTab) => void;
  navigateTo: (view: ScreenView, payload?: any) => void;
  goBack: () => void;
  openCourseDetails: (courseId: string) => void;
  openClassPlayer: (classId: string, courseId?: string) => void;
  openSlideViewer: (slide: SlideItem, classItem?: ClassItem) => void;
  openLiveClass: (liveId: string) => void;
  openEnrollmentModal: (course: Course) => void;
  closeEnrollmentModal: () => void;
  courseEnrollmentCounts: Record<string, number>;
  getCourseEnrollmentCount: (courseId: string, forAdmin?: boolean, courseObj?: Course) => number;
  getCourseRealEnrollmentCount: (courseId: string, courseObj?: Course) => number;
  toggleCompleteClass: (classId: string, courseId?: string, chapterId?: string) => void;
  toggleCompleteSlide: (slideId: string, courseId?: string, chapterId?: string, classId?: string) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  markNotificationAsRead: (id: string) => void;
  markAllNotificationsAsRead: () => void;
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
}

const AppContext = createContext<AppContextType | undefined>(undefined);


export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Check if initial splash has been shown in current session
  const [currentView, setCurrentView] = useState<ScreenView>('splash');
  const [viewHistory, setViewHistory] = useState<ScreenView[]>(['splash']);
  const [activeTab, setActiveTabState] = useState<NavigationTab>('home');
  const [hideBottomNavigation, setHideBottomNavigation] = useState<boolean>(false);
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authInitializing, setAuthInitializing] = useState<boolean>(true);
  
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [activeSessions, setActiveSessions] = useState<UserSession[]>([]);
  const currentSessionId = getOrCreateSessionId();
  const [courses, setCourses] = useState<Course[]>([]);
  const [categories, setCategories] = useState<CourseCategory[]>([]);
  const [liveClasses, setLiveClasses] = useState<LiveClassItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [selectedSlide, setSelectedSlide] = useState<SlideItem | null>(null);
  const [selectedLiveClass, setSelectedLiveClass] = useState<LiveClassItem | null>(null);
  const [enrollmentModalCourse, setEnrollmentModalCourse] = useState<Course | null>(null);
  const [courseEnrollmentCounts, setCourseEnrollmentCounts] = useState<Record<string, number>>({});
  const [enrollmentContacts, setEnrollmentContacts] = useState<EnrollmentContactSettings>(DEFAULT_ENROLLMENT_CONTACTS);
  const [confirmEnrollmentRequestId, setConfirmEnrollmentRequestId] = useState<string | null>(null);
  const [myCourseAccessRecords, setMyCourseAccessRecords] = useState<Record<string, CourseAccessItem>>({});
  const [isCourseAccessLoading, setIsCourseAccessLoading] = useState<boolean>(true);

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
    });
    return () => unsubContacts();
  }, []);

  const [toast, setToast] = useState<ToastState | null>(null);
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
let legacyAdminPurgeAttempted = false;

// Helper to check sole Super Admin bootstrap email
const isBootstrappedSuperAdminEmail = (email?: string | null): boolean => {
  if (!email) return false;
  return email.toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL;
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
      const isDelegatedBySoleSuper = data.role === 'admin' && data.grantedBy === SOLE_SUPER_ADMIN_EMAIL;

      if (!isSoleSuper && !isDelegatedBySoleSuper) {
        deletePromises.push(deleteDoc(doc(db, 'admins', docSnap.id)).catch(() => {}));
        if (targetUid && targetUid !== superUid && !targetUid.startsWith('super_')) {
          uidsToDemote.add(targetUid);
        }
      }
    });

    const usersAdminSnap = await getDocs(
      query(collection(db, 'users'), where('role', 'in', ['admin', 'super_admin']))
    );
    const authorizedAdminUids = new Set<string>();
    adminsSnap.forEach((docSnap) => {
      const data = docSnap.data() || {};
      const email = (data.email || '').toLowerCase().trim();
      if (
        email === SOLE_SUPER_ADMIN_EMAIL ||
        (data.active === true && data.role === 'admin' && data.grantedBy === SOLE_SUPER_ADMIN_EMAIL)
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

  try {
    // 1. Authoritative check: Check direct document in /admins/{uid} in Firestore
    const adminDocRef = doc(db, 'admins', fbUser.uid);
    let adminDocSnap;
    try {
      adminDocSnap = await getDoc(adminDocRef);
    } catch (err: any) {
      try {
        adminDocSnap = await getDocFromCache(adminDocRef);
      } catch {
        // Cache miss or offline
      }
    }

    if (adminDocSnap && adminDocSnap.exists()) {
      const data = adminDocSnap.data();
      if (data.active === true && data.role === 'admin' && data.grantedBy === SOLE_SUPER_ADMIN_EMAIL) {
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

    // 2. Check if a delegated admin was invited by email by the sole Super Admin
    if (isVerifiedOrGoogle) {
      try {
        const q = query(collection(db, 'admins'), where('email', '==', userEmail));
        const emailQuerySnap = await getDocs(q);
        if (!emailQuerySnap.empty) {
          const foundDoc = emailQuerySnap.docs[0];
          const foundData = foundDoc.data();
          if (
            foundData.active === true &&
            foundData.role === 'admin' &&
            foundData.grantedBy === SOLE_SUPER_ADMIN_EMAIL
          ) {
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

    try {
      let snap;
      try {
        snap = await getDoc(userDocRef);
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
        const resolvedEmail = (rawData.email || fbUser.email || '').toLowerCase().trim();
        if (!rawData.email && resolvedEmail) {
          updateData.email = resolvedEmail;
        }

        // Heal Name: If rawData.name is missing, empty, or generic 'শিক্ষার্থী', and we have a customName or displayName
        const candidateName = customName?.trim() || fbUser.displayName?.trim() || '';
        const currentName = (rawData.name || '').trim();
        if (candidateName && (!currentName || currentName === 'শিক্ষার্থী')) {
          updateData.name = candidateName;
        }

        // Heal Photo if missing
        if (fbUser.photoURL && !rawData.photoURL) {
          updateData.photoURL = fbUser.photoURL;
        }
        if (photo && !rawData.avatarUrl) {
          updateData.avatarUrl = photo;
        }

        // Heal Account Number if missing or not conforming
        let resolvedAccountNumber = rawData.accountNumber;
        if (!resolvedAccountNumber || typeof resolvedAccountNumber !== 'string' || !resolvedAccountNumber.startsWith('NX-')) {
          let hash = 0;
          for (let i = 0; i < fbUser.uid.length; i++) {
            hash = (hash * 31 + fbUser.uid.charCodeAt(i)) >>> 0;
          }
          resolvedAccountNumber = `NX-${100000 + (hash % 900000)}`;
          updateData.accountNumber = resolvedAccountNumber;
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

        const profile: UserProfile = {
          id: fbUser.uid,
          uid: fbUser.uid,
          role: resolvedRole,
          adminRole: adminStatus.adminRole,
          accountNumber: resolvedAccountNumber,
          name: updateData.name || rawData.name || customName?.trim() || fbUser.displayName?.trim() || (resolvedEmail ? resolvedEmail.split('@')[0] : 'শিক্ষার্থী'),
          email: resolvedEmail,
          photoURL: rawData.photoURL || photo,
          avatarUrl: rawData.avatarUrl || rawData.photoURL || photo,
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
        };
        return profile;
      } else {
        // Document does not exist yet -> Create new user doc in users/{uid} with student role by default
        console.log('[Firestore] Creating new user document in Firestore users/' + fbUser.uid, 'Role:', resolvedRole);
        let hash = 0;
        for (let i = 0; i < fbUser.uid.length; i++) {
          hash = (hash * 31 + fbUser.uid.charCodeAt(i)) >>> 0;
        }
        const accountNumber = `NX-${100000 + (hash % 900000)}`;
        const joinedDate = new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' });
        const name = customName?.trim() || fbUser.displayName?.trim() || (fbUser.email ? fbUser.email.split('@')[0] : 'শিক্ষার্থী');
        const email = (fbUser.email || '').toLowerCase().trim();
        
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
          email,
          role: resolvedRole,
          photoURL: photo,
          avatarUrl: photo,
          accountNumber,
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
          await setDoc(userDocRef, newDocData, { merge: true });
          console.log('[Firestore] Successfully created users/' + fbUser.uid + ' document with role:', resolvedRole);
        } catch (saveErr) {
          console.warn('[Firestore] User profile creation notice:', saveErr);
        }

        const newProfile: UserProfile = {
          id: fbUser.uid,
          uid: fbUser.uid,
          role: resolvedRole,
          adminRole: adminStatus.adminRole,
          accountNumber,
          name,
          email,
          photoURL: photo,
          avatarUrl: photo,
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
        };
        return newProfile;
      }
    } catch (err: any) {
      console.warn('[Firestore] Notice ensuring user profile document:', err?.message || err);
      let hash = 0;
      for (let i = 0; i < fbUser.uid.length; i++) {
        hash = (hash * 31 + fbUser.uid.charCodeAt(i)) >>> 0;
      }
      const cachedProgress = getLocalStudentProgress(fbUser.uid);
      return {
        id: fbUser.uid,
        uid: fbUser.uid,
        role: resolvedRole,
        adminRole: adminStatus.adminRole,
        accountNumber: `NX-${100000 + (hash % 900000)}`,
        name: customName?.trim() || fbUser.displayName || 'শিক্ষার্থী',
        email: fbUser.email || '',
        photoURL: photo,
        avatarUrl: photo,
        referralCode: generateUniqueReferralCode(),
        enrolledCourseIds: [],
        completedClassIds: cachedProgress.completedClassIds,
        completedSlideIds: cachedProgress.completedSlideIds,
        joinedDate: new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }),
        createdAt: nowIso,
        updatedAt: nowIso,
        preferredLanguage: 'bn',
        preferredTheme: 'light',
      };
    }
  };

  // Firebase Auth State Listener, Redirect Result & Firestore Profile Sync
  useEffect(() => {
    // Check for any pending redirect auth result (useful for mobile WebView redirect logins)
    getRedirectResult(auth)
      .then(async (result) => {
        if (result?.user) {
          console.log('[Google Auth] Redirect login succeeded for:', result.user.email);
          const profile = await ensureUserProfileInFirestore(result.user);
          setCurrentUser(profile);
          setCurrentView('main');
          setActiveTabState('home');
          setViewHistory(['main']);
        }
      })
      .catch((err) => {
        console.warn('[Google Auth] Redirect check notice:', err);
      });

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        try {
          // Hard 2-Session Limit check and heartbeat validation on background restore
          try {
            await registerOrValidateSession(fbUser.uid, currentSessionId);
          } catch (sessionErr: any) {
            if (sessionErr?.code === 'DEVICE_LIMIT_FULL') {
              console.warn('[Auth Listener] Device limit full on session restore, signing out:', sessionErr);
              await signOut(auth).catch(() => {});
              setCurrentUser(null);
              setAuthInitializing(false);
              return;
            }
          }

          const profile = await ensureUserProfileInFirestore(fbUser);
          setCurrentUser(profile);
        } catch (err) {
          console.warn('[Auth Listener] Notice during profile sync, applying resilient local session:', err);
          const isSuper = isBootstrappedSuperAdminEmail(fbUser.email);
          let hash = 0;
          for (let i = 0; i < fbUser.uid.length; i++) {
            hash = (hash * 31 + fbUser.uid.charCodeAt(i)) >>> 0;
          }
          const cachedProgress = getLocalStudentProgress(fbUser.uid);
          setCurrentUser({
            id: fbUser.uid,
            uid: fbUser.uid,
            role: isSuper ? 'admin' : 'student',
            adminRole: isSuper ? 'super_admin' : undefined,
            accountNumber: `NX-${100000 + (hash % 900000)}`,
            name: fbUser.displayName || (fbUser.email ? fbUser.email.split('@')[0] : 'শিক্ষার্থী'),
            email: fbUser.email || '',
            photoURL: fbUser.photoURL || '',
            avatarUrl: fbUser.photoURL || '',
            enrolledCourseIds: [],
            completedClassIds: cachedProgress.completedClassIds,
            completedSlideIds: cachedProgress.completedSlideIds,
            joinedDate: new Date().toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            preferredLanguage: 'bn',
            preferredTheme: 'light',
          });
        }
      } else {
        setCurrentUser(null);
      }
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
            return {
              ...prev,
              ...data,
              role: (data.role || prev.role) as 'student' | 'admin',
              name: data.name || prev.name,
              accountNumber: data.accountNumber || prev.accountNumber,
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
    const isAdmin = currentUser.role === 'admin' || (currentUser as any).adminRole === 'super_admin';
    const accessQuery = isAdmin
      ? collection(db, 'courseAccess')
      : query(collection(db, 'courseAccess'), where('studentUid', '==', currentUser.uid));

    setIsCourseAccessLoading(true);

    const unsubAccess = onSnapshot(
      accessQuery,
      (snapshot) => {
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
            if (isExpired && item.status === 'active') {
              updateDoc(doc(db, 'courseAccess', item.id), {
                status: 'expired',
                updatedAt: serverTimestamp(),
              }).catch(() => {});
            }
          }
        });

        if (isAdmin) {
          setCourseEnrollmentCounts(counts);
        }
        setMyCourseAccessRecords(studentAccessMap);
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
          if (currentUser.uid) {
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
  }, [currentUser?.uid, currentUser?.email, currentUser?.accountNumber]);

  // Automatic legacy progress migration to deterministic subcollection
  useEffect(() => {
    if (currentUser?.uid && courses.length > 0) {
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

  // Firestore Real-time Listener for Courses collection
  useEffect(() => {
    try {
      const unsubCourses = onSnapshot(
        collection(db, 'courses'),
        (snapshot) => {
          if (!snapshot.empty) {
            const list: Course[] = [];
            snapshot.forEach((docSnap) => {
              const data = docSnap.data();
              const rawSubjects = Array.isArray(data.subjects) ? data.subjects : [];
              const courseObj: Course = {
                ...data,
                id: docSnap.id,
                subjects: sortSubjectsByOrder(rawSubjects),
              } as Course;
              list.push(courseObj);
            });
            console.log('[Firestore] Synced courses from Firestore:', list.length);
            setCourses(list);
          } else {
            console.log('[Firestore] Courses collection is empty.');
            setCourses([]);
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
      const unsubLive = onSnapshot(
        collection(db, 'liveClasses'),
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
          } else {
            console.log('[Firestore] LiveClasses collection is empty.');
            setLiveClasses([]);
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
      const unsubCategories = onSnapshot(
        collection(db, 'categories'),
        (snapshot) => {
          if (!snapshot.empty) {
            const list: CourseCategory[] = [];
            snapshot.forEach((docSnap) => {
              const data = docSnap.data();
              list.push({
                ...data,
                id: docSnap.id,
              } as CourseCategory);
            });
            list.sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
            console.log('[Firestore] Synced categories from Firestore:', list.length);
            setCategories(list);
          } else {
            console.log('[Firestore] Categories collection is empty.');
            setCategories([]);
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

  // Per-User Persistent Notification Read States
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

  // Real-time listener for notifications collection with Audience Isolation & Persistent Read State
  useEffect(() => {
    try {
      const unsubNotifs = onSnapshot(
        collection(db, 'notifications'),
        (snapshot) => {
          if (!snapshot.empty) {
            const list: NotificationItem[] = [];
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
              const targetUids = Array.isArray(data.targetUserIds) ? data.targetUserIds : null;
              const targetAudience = data.targetAudience || (targetUids && targetUids.length > 0 ? 'enrolled_course' : 'all_students');

              if (targetAudience === 'enrolled_course' && targetUids && targetUids.length > 0 && !isUserAdminAccount) {
                if (!userUid || !targetUids.includes(userUid)) {
                  return;
                }
              }

              const createdAtMs = typeof data.createdAtMs === 'number'
                ? data.createdAtMs
                : (data.createdAt?.toDate ? data.createdAt.toDate().getTime() : 0);

              const isItemRead =
                readNotifIds.has(docSnap.id) ||
                (lastReadTime > 0 && createdAtMs > 0 && createdAtMs <= lastReadTime) ||
                Boolean(data.isRead);

              list.push({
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
              });
            });

            list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
            setNotifications(list);
          } else {
            setNotifications([]);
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
  }, [currentUser?.uid, currentUser?.role, currentUser?.notificationsLastReadAt, readNotifIds]);

  // FCM Token Registration for Logged-In Student Devices
  useEffect(() => {
    if (currentUser?.uid && currentUser.role !== 'admin') {
      initFCMAndSaveToken(currentUser.uid).catch((err) => {
        console.warn('[FCM Token Register notice]:', err);
      });
    }
  }, [currentUser?.uid, currentUser?.role]);

  const showToast = (text: string, type: 'success' | 'info' | 'error' | 'warning' = 'info') => {
    const id = Math.random().toString(36).substring(7);
    setToast({ id, text, type });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3800);
  };

  const navigateTo = (view: ScreenView, payload?: any) => {
    setViewHistory((prev) => {
      const next = [...prev, view];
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
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const goBack = () => {
    if (viewHistory.length > 1) {
      const nextHistory = [...viewHistory];
      nextHistory.pop(); // remove current
      const prevView = nextHistory[nextHistory.length - 1];
      setViewHistory(nextHistory);
      setCurrentView(prevView);
    } else if (currentView !== 'main' && currentView !== 'welcome' && currentView !== 'splash') {
      setCurrentView('main');
      setViewHistory(['main']);
    } else if (activeTab !== 'home') {
      setActiveTabState('home');
      setCurrentView('main');
      setViewHistory(['main']);
    } else {
      setCurrentView('main');
    }
  };

  const setActiveTab = (tab: NavigationTab) => {
    setActiveTabState(tab);
    setCurrentView('main');
    setViewHistory(['main']);
    try {
      if (typeof window !== 'undefined' && window.history && tab !== 'home') {
        window.history.pushState(
          { nexoraApp: true, view: 'main', tab, depth: 1 },
          '',
          window.location.pathname + window.location.search
        );
      }
    } catch (e) {
      console.warn('[Navigation] Tab history push notice:', e);
    }
  };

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
  const loginWithGoogle = async (): Promise<FirebaseUser | null> => {
    setAuthLoading(true);
    try {
      let user: FirebaseUser | null = null;

      // Check if running on native Android APK
      if (isNativeAndroid()) {
        try {
          const idToken = await nativeGoogleSignIn();
          if (idToken) {
            const credential = GoogleAuthProvider.credential(idToken);
            const userCred = await signInWithCredential(auth, credential);
            user = userCred.user;
          }
        } catch (nativeErr: any) {
          console.warn('[Google Auth] Native sign-in attempt notice:', nativeErr);
          // If native fails or cancelled, don't throw if user cancelled
          if (nativeErr?.message?.includes('cancel') || nativeErr === 'user cancelled') {
            return null;
          }
        }
      }

      // If user is not yet signed in (web or fallback)
      if (!user) {
        try {
          const result = await signInWithPopup(auth, googleProvider);
          user = result.user;
        } catch (popupErr: any) {
          if (
            popupErr?.code === 'auth/popup-closed-by-user' ||
            popupErr?.code === 'auth/cancelled-popup-request'
          ) {
            console.log('[Google Auth] Sign-in window closed by user.');
            return null;
          }
          
          // If popup is blocked/unsupported in WebView or iframe, fallback to redirect
          if (
            popupErr?.code === 'auth/popup-blocked' ||
            popupErr?.code === 'auth/operation-not-supported-in-this-environment' ||
            popupErr?.code === 'auth/unauthorized-domain'
          ) {
            console.log('[Google Auth] Popup blocked or in WebView, attempting redirect...');
            await signInWithRedirect(auth, googleProvider);
            return null;
          }
          throw popupErr;
        }
      }

      if (user) {
        // Enforce the 2-session hard limit atomically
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
        const profile = await ensureUserProfileInFirestore(user);
        setCurrentUser(profile);
        setCurrentView('main');
        setActiveTabState('home');
        setViewHistory(['main']);
        return user;
      }
      return null;
    } catch (err: any) {
      console.error('[Google Auth] Sign-in failed:', err);
      throw err;
    } finally {
      setAuthLoading(false);
    }
  };

  const loginWithEmail = async (email: string, password: string): Promise<FirebaseUser | null> => {
    setAuthLoading(true);
    try {
      const userCred = await signInWithEmailAndPassword(auth, email.trim(), password);
      const user = userCred.user;
      if (user) {
        // Enforce the 2-session hard limit atomically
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
        const profile = await ensureUserProfileInFirestore(user);
        setCurrentUser(profile);
        setCurrentView('main');
        setActiveTabState('home');
        setViewHistory(['main']);
        return user;
      }
      return null;
    } catch (err: any) {
      console.error('[Email Auth] Sign-in failed:', err);
      throw err;
    } finally {
      setAuthLoading(false);
    }
  };

  const registerWithEmail = async (
    email: string,
    password: string,
    name?: string
  ): Promise<FirebaseUser | null> => {
    setAuthLoading(true);
    try {
      const cleanName = (name || '').trim();
      const userCred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const user = userCred.user;
      if (user) {
        if (cleanName) {
          try {
            await updateProfile(user, { displayName: cleanName });
          } catch (profileErr) {
            console.warn('[Email Auth] Display name update notice:', profileErr);
          }
        }

        // Enforce the 2-session hard limit atomically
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
        // Ensure student profile in Firestore - standard student account with no elevated privileges
        const profile = await ensureUserProfileInFirestore(user, cleanName);
        setCurrentUser(profile);
        setCurrentView('main');
        setActiveTabState('home');
        setViewHistory(['main']);
        return user;
      }
      return null;
    } catch (err: any) {
      console.error('[Email Auth] Registration failed:', err);
      throw err;
    } finally {
      setAuthLoading(false);
    }
  };

  const resetPasswordEmail = async (email: string): Promise<void> => {
    setAuthLoading(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      console.log('[Email Auth] Password reset email sent to:', email);
    } catch (err: any) {
      console.error('[Email Auth] Password reset failed:', err);
      throw err;
    } finally {
      setAuthLoading(false);
    }
  };

  const logoutUser = async () => {
    setAuthLoading(true);
    try {
      if (currentUser?.uid && currentSessionId) {
        await revokeUserSession(currentUser.uid, currentSessionId, 'user_logout').catch(() => {});
      }
      await signOut(auth);
      setCurrentUser(null);
      setCurrentView('welcome');
      setViewHistory(['welcome']);
      showToast('আপনি সফলভাবে লগআউট করেছেন', 'info');
    } catch (err: any) {
      console.warn('[Auth] SignOut notice:', err);
      setCurrentUser(null);
      setCurrentView('welcome');
      setViewHistory(['welcome']);
    } finally {
      setAuthLoading(false);
    }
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
      setCurrentUser(null);
      setCurrentView('welcome');
      setViewHistory(['welcome']);
    });

    // 3. Periodic heartbeat (every 5 minutes)
    const heartbeatInterval = setInterval(() => {
      updateSessionHeartbeat(currentUser.uid, currentSessionId);
    }, 5 * 60 * 1000);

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
  
  let selectedSubject: Subject | null = null;
  let selectedClass: ClassItem | null = null;

  if (selectedCourse && selectedClassId) {
    for (const sub of selectedCourse.subjects) {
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
    // Search across all courses
    for (const c of courses) {
      for (const sub of c.subjects) {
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

  const openCourseDetails = (courseId: string, chapterId?: string) => {
    if (!courseId) return;
    const courseExists = courses.some((c) => c.id === courseId);
    const isBn = typeof window !== 'undefined' && localStorage.getItem('nexora_lang') === 'en' ? false : true;
    if (!courseExists && courses.length > 0) {
      showToast(
        isBn ? 'কোর্সটি পাওয়া যায়নি বা সরিয়ে ফেলা হয়েছে।' : 'Course not found or no longer available.',
        'warning'
      );
      return;
    }
    setSelectedCourseId(courseId);
    if (chapterId) {
      setSelectedChapterTargetId(chapterId);
    }
    navigateTo('course_details');
  };

  const openChapter = (courseId: string, chapterId: string) => {
    openCourseDetails(courseId, chapterId);
  };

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

    if (targetCourseId) {
      setSelectedCourseId(targetCourseId);
    }
    setSelectedQuizTarget({ courseId: targetCourseId, chapterId, quizId });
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
      const course = courses.find((c) => c.id === courseId);
      if (course && course.isDemo) {
        return true;
      }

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
      for (const c of courses) {
        if (targetCourseId && c.id !== targetCourseId) continue;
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
    let targetCourseId = selectedCourseId;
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

  const openEnrollmentModal = (course: Course) => {
    setEnrollmentModalCourse(course);
  };

  const closeEnrollmentModal = () => {
    setEnrollmentModalCourse(null);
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
    setNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );

    const uid = currentUser?.uid;
    if (!uid) return;

    setReadNotifIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      try {
        localStorage.setItem(`nexora_notif_states_${uid}`, JSON.stringify(Array.from(next)));
      } catch {}
      return next;
    });

    try {
      const stateRef = doc(db, 'users', uid, 'notificationStates', id);
      void setDoc(
        stateRef,
        {
          isRead: true,
          readAt: serverTimestamp(),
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
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    showToast('সকল নোটিফিকেশন পঠিত হিসেবে চিহ্নিত করা হয়েছে', 'info');

    const uid = currentUser?.uid;
    if (!uid) return;

    const allIds = notifications.map((n) => n.id);
    const nowIso = new Date().toISOString();

    setReadNotifIds((prev) => {
      const next = new Set([...Array.from(prev), ...allIds]);
      try {
        localStorage.setItem(`nexora_notif_states_${uid}`, JSON.stringify(Array.from(next)));
      } catch {}
      return next;
    });

    try {
      const userRef = doc(db, 'users', uid);
      void updateDoc(userRef, {
        notificationsLastReadAt: nowIso,
        updatedAt: nowIso,
      }).catch((e) => {
        console.warn('[NotificationState] Update notificationsLastReadAt notice:', e);
      });
    } catch {}

    allIds.forEach((nid) => {
      try {
        const stateRef = doc(db, 'users', uid, 'notificationStates', nid);
        void setDoc(stateRef, { isRead: true, readAt: serverTimestamp() }, { merge: true }).catch(() => {});
      } catch {}
    });
  };

  const getOverallStats = () => {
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
  };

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
  const verifyCurrentAdmin = async (): Promise<boolean> => {
    const fbUser = auth.currentUser;
    if (!fbUser) return false;
    const isGoogleAuth = fbUser.providerData.some((p) => p.providerId === 'google.com');
    const isVerified = fbUser.emailVerified || isGoogleAuth;
    if (!isVerified) return false;
    if (isBootstrappedSuperAdminEmail(fbUser.email)) return true;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', fbUser.uid));
      const data = adminSnap.data();
      return (
        adminSnap.exists() &&
        data?.active === true &&
        (data?.role === 'super_admin' ||
          (data?.role === 'admin' && data?.grantedBy === SOLE_SUPER_ADMIN_EMAIL))
      );
    } catch (err) {
      console.error('[verifyCurrentAdmin] Failed to verify admin record:', err);
      return false;
    }
  };

  // Admin Educational Content Management Actions
  const createCourse = async (courseData: Partial<Course>): Promise<boolean> => {
    if (!auth.currentUser) {
      showToast('কোর্স তৈরি করতে প্রথমে লগইন করুন', 'error');
      return false;
    }

    try {
      const isAdminUser = await verifyCurrentAdmin();
      if (!isAdminUser) {
        showToast('অননুমোদিত: শুধুমাত্র অ্যাডমিন নতুন কোর্স তৈরি করতে পারেন', 'error');
        return false;
      }

      const courseId = (courseData.id || `course_${Date.now()}`).trim();
      const safeCourse = buildSafeCourse({
        ...courseData,
        id: courseId,
      });
      const sanitizedCourse = sanitizeFirestoreData(safeCourse);
      const docBytes = estimateFirestoreDocBytes(sanitizedCourse);
      if (docBytes > MAX_FIRESTORE_COURSE_BYTES) {
        const msg = `কোর্স ডেটা সাইজ সীমা (${Math.round(docBytes / 1024)} KB) অতিক্রম করেছে`;
        console.error('[Firestore] Course create payload exceeds safe size:', docBytes);
        showToast(msg, 'error');
        return false;
      }

      console.log('[Firestore] Creating course document:', courseId, `(${docBytes} bytes)`);
      await setDoc(doc(db, 'courses', courseId), sanitizedCourse);
      setCourses((prev) => [safeCourse, ...prev.filter((c) => c.id !== courseId)]);
      showToast('কোর্স সফলভাবে তৈরি হয়েছে', 'success');
      return true;
    } catch (err: any) {
      console.error('[Firestore] Error creating course:', {
        code: err?.code,
        message: err?.message,
        path: courseData?.id ? `courses/${courseData.id}` : 'courses',
      });
      const errMsg = err?.code === 'permission-denied'
        ? 'অনুমতি নেই: শুধুমাত্র যাচাইকৃত অ্যাডমিন কোর্স তৈরি করতে পারবেন (permission-denied)'
        : `${err?.code ? `[${err.code}] ` : ''}${err?.message || 'কোর্স তৈরি ব্যর্থ হয়েছে'}`;
      showToast(errMsg, 'error');
      return false;
    }
  };

  const updateCourse = async (courseId: string, courseData: Partial<Course>): Promise<boolean> => {
    if (!auth.currentUser) {
      const msg = 'আপনার সেশন সক্রিয় নয়। অনুগ্রহ করে পুনরায় লগইন করে সেভ করুন।';
      console.error('UPDATE ERROR:', {
        resourceType: 'course',
        documentId: courseId,
        firestorePath: `courses/${courseId}`,
        error: msg,
      });
      showToast(msg, 'error');
      return false;
    }

    const currentUid = auth.currentUser.uid;
    const currentRole = currentUser?.role || 'unknown';

    try {
      const isAdminUser = await verifyCurrentAdmin();
      if (!isAdminUser) {
        const errMessage = 'অননুমোদিত: শুধুমাত্র অ্যাডমিন কোর্স সম্পাদনা/মুছতে পারবেন (Permission Denied)';
        console.error('UPDATE ERROR:', {
          resourceType: 'course',
          documentId: courseId,
          firestorePath: `courses/${courseId}`,
          error: errMessage,
        });
        showToast(errMessage, 'error');
        return false;
      }

      const courseRef = doc(db, 'courses', courseId);
      let serverCourseData: Partial<Course> | undefined;
      try {
        const serverSnap = await getDoc(courseRef);
        if (serverSnap.exists()) {
          serverCourseData = {
            ...(serverSnap.data() as Partial<Course>),
            id: serverSnap.id,
          };
        }
      } catch (fetchErr) {
        console.warn('[Firestore] Pre-update course read fallback to local snapshot:', fetchErr);
      }

      // Merge live server state -> local state -> explicit partial updates so untouched fields survive
      const existingCourse = serverCourseData || courses.find((c) => c.id === courseId);
      const safeCourse = buildSafeCourse({
        ...(existingCourse || {}),
        ...courseData,
        id: courseId,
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
        showToast(msg, 'error');
        return false;
      }

      console.log('[Firestore] Updating course document:', courseId, `(${docBytes} bytes)`);
      await setDoc(courseRef, sanitizedDoc, { merge: true });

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
      showToast('কোর্স সফলভাবে আপডেট করা হয়েছে', 'success');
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
      const errMsg = err?.code === 'permission-denied'
        ? 'অনুমতি নেই: শুধুমাত্র অ্যাডমিন কোর্স পরিবর্তন করতে পারবেন (Permission Denied)'
        : `${err?.code ? `[${err.code}] ` : ''}${err?.message || 'কোর্স আপডেট ব্যর্থ হয়েছে'}`;
      showToast(errMsg, 'error');
      return false;
    }
  };

  // Robust Course Deletion with Admin Firestore verification and safe related data handling
  const deleteCourse = async (courseId: string): Promise<boolean> => {
    console.log('DELETE BUTTON CLICKED');
    console.log('COURSE ID:', courseId);
    console.log('FIRESTORE PATH:', `courses/${courseId}`);

    if (!courseId) {
      console.error('DELETE ERROR: No course ID provided');
      showToast('কোর্স আইডি পাওয়া যায়নি', 'error');
      return false;
    }

    console.log('DELETE CONFIRMATION: true');
    console.log('DELETE STARTED');

    try {
      // 1. Directly execute deleteDoc on the Firestore document if user is authenticated
      if (auth.currentUser) {
        console.log('[Firestore] Deleting document courses/' + courseId);
        const courseDocRef = doc(db, 'courses', courseId);
        await deleteDoc(courseDocRef);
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
      }

      // 2. Update local context state immediately so it disappears from UI
      setCourses((prev) => prev.filter((c) => c.id !== courseId));
      if (selectedCourseId === courseId) {
        setSelectedCourseId(null);
      }

      console.log('DELETE SUCCESS');
      showToast('কোর্সটি সফলভাবে মুছে ফেলা হয়েছে (Course deleted successfully)', 'success');
      return true;
    } catch (err: any) {
      console.error('DELETE ERROR:', err);
      const errMsg = err?.code === 'permission-denied'
        ? 'অনুমতি নেই: শুধুমাত্র অ্যাডমিন ইউজার মুছে ফেলতে পারেন (Permission Denied)'
        : (err?.message || 'কোর্স মুছে ফেলা ব্যর্থ হয়েছে। দয়া করে আবার চেষ্টা করুন।');
      showToast(errMsg, 'error');
      return false;
    }
  };

  // Robust Live Class Deletion
  const deleteLiveClass = async (liveId: string): Promise<boolean> => {
    console.log('DELETE BUTTON CLICKED');
    console.log('COURSE ID:', liveId);
    console.log('FIRESTORE PATH:', `liveClasses/${liveId}`);

    if (!liveId) {
      console.error('DELETE ERROR: No live class ID provided');
      showToast('লাইভ ক্লাস আইডি পাওয়া যায়নি', 'error');
      return false;
    }

    console.log('DELETE CONFIRMATION: true');
    console.log('DELETE STARTED');

    try {
      if (auth.currentUser) {
        console.log('[Firestore] Deleting document liveClasses/' + liveId);
        await deleteDoc(doc(db, 'liveClasses', liveId));
        console.log('[Firestore] Deleted document liveClasses/' + liveId);
      }

      setLiveClasses((prev) => prev.filter((l) => l.id !== liveId));
      console.log('DELETE SUCCESS');
      showToast('লাইভ ক্লাস সফলভাবে মুছে ফেলা হয়েছে', 'info');
      return true;
    } catch (err: any) {
      console.error('DELETE ERROR:', err);
      const errMsg = err?.code === 'permission-denied'
        ? 'অনুমতি নেই: শুধুমাত্র অ্যাডমিন লাইভ ক্লাস মুছতে পারবেন (Permission Denied)'
        : (err?.message || 'লাইভ ক্লাস মুছে ফেলা ব্যর্থ হয়েছে');
      showToast(errMsg, 'error');
      return false;
    }
  };

  // Dynamic Category Management Methods
  const createCategory = async (categoryData: Partial<CourseCategory>): Promise<CourseCategory | null> => {
    try {
      const safe = buildSafeCategory({
        id: categoryData.id,
        slug: categoryData.slug,
        nameEn: categoryData.nameEn || categoryData.nameBn || 'New Category',
        nameBn: categoryData.nameBn || categoryData.nameEn || 'নতুন ক্যাটাগরি',
        description: categoryData.description || '',
        descriptionBn: categoryData.descriptionBn || '',
        icon: categoryData.icon || 'Sparkles',
        color: categoryData.color || '#2563eb',
        displayOrder: categoryData.displayOrder !== undefined ? categoryData.displayOrder : categories.length + 1,
      });

      const sanitized = sanitizeFirestoreData(safe);

      if (auth.currentUser) {
        await setDoc(doc(db, 'categories', safe.id), sanitized, { merge: true });
      }

      // Synchronously update local state for immediate responsiveness
      setCategories((prev) => {
        const exists = prev.some((c) => c.id === safe.id);
        if (exists) {
          return prev.map((c) => (c.id === safe.id ? safe : c));
        }
        return [...prev, safe].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
      });

      showToast('ক্যাটাগরি সফলভাবে তৈরি করা হয়েছে', 'success');
      return safe;
    } catch (err: any) {
      console.error('[Firestore] Failed to create category:', err);
      showToast('ক্যাটাগরি তৈরি ব্যর্থ হয়েছে', 'error');
      return null;
    }
  };

  const updateCategory = async (categoryId: string, categoryData: Partial<CourseCategory>): Promise<boolean> => {
    try {
      const existing = categories.find((c) => c.id === categoryId);
      const safe = buildSafeCategory({
        ...(existing || {}),
        ...categoryData,
        id: categoryId,
        nameEn: categoryData.nameEn || existing?.nameEn || '',
        nameBn: categoryData.nameBn || existing?.nameBn || '',
        updatedAt: new Date().toISOString(),
      });

      const sanitized = sanitizeFirestoreData(safe);

      if (auth.currentUser) {
        await setDoc(doc(db, 'categories', categoryId), sanitized, { merge: true });
      }

      setCategories((prev) =>
        prev.map((c) => (c.id === categoryId ? safe : c)).sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
      );

      showToast('ক্যাটাগরি সফলভাবে আপডেট করা হয়েছে', 'success');
      return true;
    } catch (err: any) {
      console.error('[Firestore] Failed to update category:', err);
      showToast('ক্যাটাগরি আপডেট ব্যর্থ হয়েছে', 'error');
      return false;
    }
  };

  const deleteCategory = async (categoryId: string): Promise<boolean> => {
    try {
      if (auth.currentUser) {
        await deleteDoc(doc(db, 'categories', categoryId));
      }

      setCategories((prev) => prev.filter((c) => c.id !== categoryId));
      showToast('ক্যাটাগরি মুছে ফেলা হয়েছে', 'info');
      return true;
    } catch (err: any) {
      console.error('[Firestore] Failed to delete category:', err);
      showToast('ক্যাটাগরি মুছে ফেলা ব্যর্থ হয়েছে', 'error');
      return false;
    }
  };

  // 1-Click Database Starter Seed Function
  const seedStarterDataToFirebase = async (): Promise<boolean> => {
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

      setCategories(initialCategories);
      setCourses(starterSampleCourses);
      setLiveClasses(starterSampleLiveClasses);

      showToast('সকল প্রাথমিক কোর্স, সাবজেক্ট ও ক্যাটাগরি ডাটাবেজে সফলভাবে সংরক্ষিত হয়েছে!', 'success');
      return true;
    } catch (err: any) {
      console.error('[Firestore Seed Error]:', err);
      showToast('ডাটাবেজে সিড করতে সমস্যা হয়েছে: ' + (err?.message || ''), 'error');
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

  return (
    <AppContext.Provider
      value={{
        currentUser,
        isAdmin,
        courses,
        categories,
        liveClasses,
        notifications,
        activeTab,
        currentView,
        hideBottomNavigation,
        setHideBottomNavigation,
        selectedCourse,
        selectedSubject,
        selectedClass,
        selectedSlide,
        selectedLiveClass,
        enrollmentModalCourse,
        isOnline,
        toast,
        authLoading,
        authInitializing,
        loginWithGoogle,
        loginWithEmail,
        registerWithEmail,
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
        deleteLiveClass,
        seedStarterDataToFirebase,
        showToast,
        setActiveTab,
        navigateTo,
        goBack,
        openCourseDetails,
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
        getOverallStats,
      }}
    >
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

