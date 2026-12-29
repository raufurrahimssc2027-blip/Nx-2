import React, { useState, useEffect, useMemo, useRef, useCallback, Suspense, lazy, startTransition } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { TopBar } from '../../components/common/TopBar';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  getCachedViewDataSync,
  hasCachedViewDataSync,
  setCachedViewData,
  scheduleIdleTask,
} from '../../lib/appViewCache';

const loadAdminAnalyticsTab = () => import('./AdminAnalyticsTab').then((m) => ({ default: m.AdminAnalyticsTab }));
const loadAdminStudentAccessTab = () => import('./AdminStudentAccessTab').then((m) => ({ default: m.AdminStudentAccessTab }));
const loadAdminCourseManagerTab = () => import('./AdminCourseManagerTab').then((m) => ({ default: m.AdminCourseManagerTab }));
const loadAdminCategoryManagerTab = () => import('./AdminCategoryManagerTab').then((m) => ({ default: m.AdminCategoryManagerTab }));
const loadAdminPlatformManagerTab = () => import('./AdminPlatformManagerTab').then((m) => ({ default: m.AdminPlatformManagerTab }));
const loadAdminLiveClassTab = () => import('./AdminLiveClassTab').then((m) => ({ default: m.AdminLiveClassTab }));
const loadAdminAccessLogsTab = () => import('./AdminAccessLogsTab').then((m) => ({ default: m.AdminAccessLogsTab }));
const loadAdminManagementTab = () => import('./AdminManagementTab').then((m) => ({ default: m.AdminManagementTab }));
const loadAdminCouponManagerTab = () => import('./AdminCouponManagerTab').then((m) => ({ default: m.AdminCouponManagerTab }));
const loadAdminSalesManagerTab = () => import('./AdminSalesManagerTab').then((m) => ({ default: m.AdminSalesManagerTab }));
const loadAdminSettingsTab = () => import('./AdminSettingsTab').then((m) => ({ default: m.AdminSettingsTab }));
const loadAdminReferralManagerTab = () => import('./AdminReferralManagerTab').then((m) => ({ default: m.AdminReferralManagerTab }));
const loadAdminEnrollmentRequestsTab = () => import('./AdminEnrollmentRequestsTab').then((m) => ({ default: m.AdminEnrollmentRequestsTab }));
const loadAdminQuizManagerTab = () => import('./AdminQuizManagerTab').then((m) => ({ default: m.AdminQuizManagerTab }));
const loadAdminAiManagerTab = () => import('./AdminAiManagerTab').then((m) => ({ default: m.AdminAiManagerTab }));
const loadAdminAppUpdateTab = () => import('./AdminAppUpdateTab').then((m) => ({ default: m.AdminAppUpdateTab }));
const loadAdminCentralMcqManagerTab = () => import('./AdminCentralMcqManagerTab').then((m) => ({ default: m.AdminCentralMcqManagerTab }));
const loadAdminAiMcqGeneratorTab = () => import('./AdminAiMcqGeneratorTab').then((m) => ({ default: m.AdminAiMcqGeneratorTab }));
const loadAdminAiMcqLibraryTab = () => import('./AdminAiMcqLibraryTab').then((m) => ({ default: m.AdminAiMcqLibraryTab }));
const loadAdminUploaderManagerTab = () => import('./AdminUploaderManagerTab').then((m) => ({ default: m.AdminUploaderManagerTab }));
const loadAdminComboManagerTab = () => import('./AdminComboManagerTab').then((m) => ({ default: m.AdminComboManagerTab }));
const loadAdminEbookManagerTab = () => import('./AdminEbookManagerTab').then((m) => ({ default: m.AdminEbookManagerTab }));
const loadAdminHomepageManagerTab = () => import('./AdminHomepageManagerTab').then((m) => ({ default: m.AdminHomepageManagerTab }));

const PRIORITY_ADMIN_TAB_LOADERS: Array<() => Promise<unknown>> = [
  loadAdminAnalyticsTab,
  loadAdminCourseManagerTab,
  loadAdminEbookManagerTab,
  loadAdminStudentAccessTab,
  loadAdminEnrollmentRequestsTab,
  loadAdminSalesManagerTab,
  loadAdminCategoryManagerTab,
];

const AdminAnalyticsTab = lazy(loadAdminAnalyticsTab);
const AdminStudentAccessTab = lazy(loadAdminStudentAccessTab);
const AdminCourseManagerTab = lazy(loadAdminCourseManagerTab);
const AdminCategoryManagerTab = lazy(loadAdminCategoryManagerTab);
const AdminPlatformManagerTab = lazy(loadAdminPlatformManagerTab);
const AdminLiveClassTab = lazy(loadAdminLiveClassTab);
const AdminAccessLogsTab = lazy(loadAdminAccessLogsTab);
const AdminManagementTab = lazy(loadAdminManagementTab);
const AdminCouponManagerTab = lazy(loadAdminCouponManagerTab);
const AdminSalesManagerTab = lazy(loadAdminSalesManagerTab);
const AdminSettingsTab = lazy(loadAdminSettingsTab);
const AdminReferralManagerTab = lazy(loadAdminReferralManagerTab);
const AdminEnrollmentRequestsTab = lazy(loadAdminEnrollmentRequestsTab);
const AdminQuizManagerTab = lazy(loadAdminQuizManagerTab);
const AdminAiManagerTab = lazy(loadAdminAiManagerTab);
const AdminAppUpdateTab = lazy(loadAdminAppUpdateTab);
const AdminCentralMcqManagerTab = lazy(loadAdminCentralMcqManagerTab);
const AdminAiMcqGeneratorTab = lazy(loadAdminAiMcqGeneratorTab);
const AdminAiMcqLibraryTab = lazy(loadAdminAiMcqLibraryTab);
const AdminUploaderManagerTab = lazy(loadAdminUploaderManagerTab);
const AdminComboManagerTab = lazy(loadAdminComboManagerTab);
const AdminEbookManagerTab = lazy(loadAdminEbookManagerTab);
const AdminHomepageManagerTab = lazy(loadAdminHomepageManagerTab);
import { CourseAccessItem, UserProfile, LiveClassStatus, Course, AcademicCourseType, SaleRecord, AdminRecord } from '../../types';
import { buildSafeCourseAccessItem, sanitizeFirestoreData } from '../../lib/firestoreUtils';
import { resolveCoursePricing } from '../../lib/coursePricing';
import { syncCourseEnrolledCount } from '../../lib/courseEnrollmentSync';
import { reconcileCanonicalStudents, normalizeEmail, generateCanonicalAccountNumber, SOLE_SUPER_ADMIN_EMAIL } from '../../lib/studentIdentity';
import { findDuplicateUserGroups, executeDuplicateAccountMergeAndDelete } from '../../lib/duplicateAccountMerger';
import { pushBackHandler } from '../../lib/backHandler';
import { db, auth, confirmFirestoreWrite, formatFirestoreErrorMessage } from '../../lib/firebase';
import { processOrderReferralCommission, reverseReferralCommission } from '../../lib/referralService';
import { ensureAutoBackfillApi } from '../../lib/aiMcqJobService';
import {
  collection,
  onSnapshot,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  query,
  where,
  getDocs,
  limit,
} from 'firebase/firestore';
import {
  BarChart3,
  Users,
  BookOpen,
  Radio,
  FileText,
  Shield,
  ShieldCheck,
  ShieldAlert,
  UserCog,
  RefreshCw,
  Tag,
  DollarSign,
  MessageSquare,
  Gift,
  ClipboardCheck,
  BrainCircuit,
  Bot,
  Smartphone,
  Database,
  Sparkles,
  Library,
  Layers,
  LayoutDashboard,
  FolderTree,
  Building2,
} from 'lucide-react';

type AdminTab = 'analytics' | 'sales' | 'students' | 'enrollment_requests' | 'admins' | 'uploaders' | 'combos' | 'ebooks' | 'coupons' | 'referrals' | 'categories' | 'platforms' | 'courses' | 'quizzes' | 'central_mcq_bank' | 'ai_mcq_generator' | 'ai_mcq_library' | 'ai' | 'app_update' | 'live' | 'logs' | 'settings' | 'homepage';

export const AdminDashboardView: React.FC = () => {
  const { language, t } = useLanguage();
  const {
    currentUser,
    courses,
    categories,
    liveClasses,
    goBack,
    showToast,
    createCourse,
    updateCourse,
    deleteCourse,
    deleteLiveClass,
    openEnrollmentConfirmation,
    openComboDetails,
  } = useApp();

  const adminUid = auth.currentUser?.uid || currentUser?.uid || '';
  const adminEmail = normalizeEmail(auth.currentUser?.email || currentUser?.email);
  const adminDisplayName = currentUser?.name || adminEmail || 'Admin';
  const isSuperAdminCaller = adminEmail === SOLE_SUPER_ADMIN_EMAIL;
  const scopeTag = isSuperAdminCaller ? 'super' : 'own';
  const usersCacheKey = adminUid ? `admin:${adminUid}:users` : '';
  const adminsCacheKey = adminUid ? `admin:${adminUid}:admins` : '';
  const accessCacheKey = adminUid ? `admin:${adminUid}:${scopeTag}:accessRecords` : '';
  const salesCacheKey = adminUid ? `admin:${adminUid}:${scopeTag}:salesRecords` : '';

  const [activeTab, setActiveTabState] = useState<AdminTab>('analytics');
  const activeTabRef = useRef<AdminTab>(activeTab);
  activeTabRef.current = activeTab;
  const [visitedTabs, setVisitedTabs] = useState<AdminTab[]>(['analytics']);
  const setActiveTab = useCallback((next: React.SetStateAction<AdminTab>) => {
    const resolved = typeof next === 'function' ? next(activeTabRef.current) : next;
    activeTabRef.current = resolved;
    startTransition(() => {
      setActiveTabState(resolved);
      setVisitedTabs((prevVisited) => (prevVisited.includes(resolved) ? prevVisited : [...prevVisited, resolved]));
    });
  }, []);

  const [rawUsers, setRawUsers] = useState<UserProfile[]>(() =>
    usersCacheKey ? getCachedViewDataSync<UserProfile[]>(usersCacheKey) ?? [] : []
  );
  const [adminRecords, setAdminRecords] = useState<AdminRecord[]>(() =>
    adminsCacheKey ? getCachedViewDataSync<AdminRecord[]>(adminsCacheKey) ?? [] : []
  );
  const [accessRecords, setAccessRecords] = useState<CourseAccessItem[]>(() =>
    accessCacheKey ? getCachedViewDataSync<CourseAccessItem[]>(accessCacheKey) ?? [] : []
  );
  const [salesRecords, setSalesRecords] = useState<SaleRecord[]>(() =>
    salesCacheKey ? getCachedViewDataSync<SaleRecord[]>(salesCacheKey) ?? [] : []
  );
  const [selectedStudent, setSelectedStudent] = useState<UserProfile | null>(null);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(
    () => !(usersCacheKey && hasCachedViewDataSync(usersCacheKey))
  );
  const [isMergingDuplicates, setIsMergingDuplicates] = useState<boolean>(false);
  const isMergingDuplicatesRef = useRef<boolean>(false);
  const attemptedDuplicateKeysRef = useRef<Set<string>>(new Set());
  const hasEnsuredAutoBackfillRef = useRef<boolean>(false);

  // Staggered idle preloading of the most frequently opened admin tabs for instant switching
  useEffect(() => {
    let cancelled = false;
    let cancelIdle: (() => void) | null = null;
    let timerId: number | null = null;
    let idx = 0;

    const loadNext = () => {
      if (cancelled || idx >= PRIORITY_ADMIN_TAB_LOADERS.length) return;
      const end = Math.min(idx + 2, PRIORITY_ADMIN_TAB_LOADERS.length);
      for (; idx < end; idx++) {
        void PRIORITY_ADMIN_TAB_LOADERS[idx]().catch(() => {});
      }
      if (idx < PRIORITY_ADMIN_TAB_LOADERS.length) {
        timerId = window.setTimeout(() => {
          if (!cancelled) {
            cancelIdle = scheduleIdleTask(loadNext, 1600);
          }
        }, 140);
      }
    };

    cancelIdle = scheduleIdleTask(loadNext, 1600);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      cancelIdle?.();
    };
  }, []);

  // Trigger silent idempotent AI MCQ backfill & crash recovery once per verified admin session
  useEffect(() => {
    if (hasEnsuredAutoBackfillRef.current) return;
    if (currentUser?.role !== 'admin' || !auth.currentUser?.uid) return;
    hasEnsuredAutoBackfillRef.current = true;
    void ensureAutoBackfillApi(false).catch(() => {});
  }, [currentUser?.role, currentUser?.uid]);

  // Intercept Android back press inside Admin Dashboard
  useEffect(() => {
    if (selectedStudent) {
      return pushBackHandler(() => {
        setSelectedStudent(null);
        return true;
      });
    }
  }, [selectedStudent]);

  useEffect(() => {
    if (activeTab !== 'analytics') {
      return pushBackHandler(() => {
        setActiveTab('analytics');
        return true;
      });
    }
  }, [activeTab]);

  const coursesRef = useRef<Course[]>(courses);
  useEffect(() => {
    coursesRef.current = courses;
  }, [courses]);

  // Firestore real-time listeners (bounded + mounted once to prevent read/write loops)
  useEffect(() => {
    try {
      const unsubUsers = onSnapshot(
        query(collection(db, 'users'), limit(500)),
        (snapshot) => {
          if (snapshot.empty && snapshot.metadata.fromCache && usersCacheKey && hasCachedViewDataSync(usersCacheKey)) {
            setIsLoadingData(false);
            return;
          }
          const usersList: UserProfile[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            let deterministicAcc = data.accountNumber;
            if (!deterministicAcc || typeof deterministicAcc !== 'string' || !deterministicAcc.startsWith('NX-')) {
              deterministicAcc = generateCanonicalAccountNumber(data.email, docSnap.id);
            }

            usersList.push({
              id: docSnap.id,
              uid: docSnap.id,
              role: (data.role || 'student') as 'student' | 'admin',
              accountNumber: deterministicAcc,
              name: data.name || (data.email ? data.email.split('@')[0] : 'শিক্ষার্থী'),
              nameSource: data.nameSource,
              email: normalizeEmail(data.email),
              emailVerified: typeof data.emailVerified === 'boolean' ? data.emailVerified : undefined,
              authProviders: Array.isArray(data.authProviders) ? data.authProviders : undefined,
              photoURL: data.photoURL || data.avatarUrl || '',
              avatarUrl: data.avatarUrl || data.photoURL || '',
              phone: data.phone || '+880 1700-000000',
              referralCode: data.referralCode || '',
              referredBy: data.referredBy,
              referredByCode: data.referredByCode,
              pendingReferralCode: data.pendingReferralCode || null,
              pendingReferralCourseId: data.pendingReferralCourseId || null,
              pendingReferralStatus: data.pendingReferralStatus || null,
              pendingReferralDiscountRate: data.pendingReferralDiscountRate || null,
              pendingReferralCommissionRate: data.pendingReferralCommissionRate || null,
              lastUsedReferralCode: data.lastUsedReferralCode || null,
              enrolledCourseIds: Array.isArray(data.enrolledCourseIds) ? data.enrolledCourseIds : [],
              completedClassIds: Array.isArray(data.completedClassIds) ? data.completedClassIds : [],
              completedSlideIds: Array.isArray(data.completedSlideIds) ? data.completedSlideIds : [],
              totalStudySeconds: Number(data.totalStudySeconds) || 0,
              joinedDate: data.joinedDate || '২০২৬',
              createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || new Date().toISOString(),
              updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : data.updatedAt || new Date().toISOString(),
              preferredLanguage: data.preferredLanguage || 'bn',
              preferredTheme: data.preferredTheme || 'light',
            });
          });
          setRawUsers(usersList);
          if (usersCacheKey) setCachedViewData(usersCacheKey, usersList);
          setIsLoadingData(false);
        },
        (err) => {
          console.warn('[Firestore Users listener error]:', err);
          setIsLoadingData(false);
        }
      );

      // Firestore real-time listener for admins collection (bounded)
      const unsubAdmins = onSnapshot(
        query(collection(db, 'admins'), limit(100)),
        (snapshot) => {
          if (snapshot.empty && snapshot.metadata.fromCache && adminsCacheKey && hasCachedViewDataSync(adminsCacheKey)) {
            return;
          }
          const byEmail = new Map<string, AdminRecord>();
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            const email = (data.email || '').toLowerCase().trim();
            const grantedByNorm = (data.grantedBy || '').toLowerCase().trim();
            const isSoleSuper = email === 'raufurrahimssc2027@gmail.com';
            const isBootstrappedRegular = email === 'eduvexeducation01@gmail.com';
            const isAuthorizedDelegated = data.role === 'admin' && grantedByNorm === 'raufurrahimssc2027@gmail.com';
            if (!isSoleSuper && !isBootstrappedRegular && !isAuthorizedDelegated) return;
            const record: AdminRecord = {
              id: docSnap.id,
              uid: data.uid || docSnap.id,
              email,
              name: data.name || (isBootstrappedRegular ? 'Eduvex Admin' : ''),
              photoURL: data.photoURL || '',
              role: (isSoleSuper ? 'super_admin' : 'admin') as any,
              active: isSoleSuper || isBootstrappedRegular ? true : data.active !== false,
              createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : (data.createdAt || new Date().toISOString()),
              createdBy: data.createdBy || (isBootstrappedRegular ? 'system_bootstrap' : 'System'),
              updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : (data.updatedAt || new Date().toISOString()),
            };
            const existing = email ? byEmail.get(email) : undefined;
            if (!existing || docSnap.id === data.uid) {
              byEmail.set(email || docSnap.id, record);
            }
          });
          const resolvedAdmins = Array.from(byEmail.values());
          setAdminRecords(resolvedAdmins);
          if (adminsCacheKey) setCachedViewData(adminsCacheKey, resolvedAdmins);
        },
        (err) => {
          console.warn('[Firestore Admins listener error]:', err);
        }
      );

      // Firestore real-time listener for courseAccess collection (scoped: super_admin sees all, regular admin sees only own grants)
      const accessListenerQuery = isSuperAdminCaller
        ? query(collection(db, 'courseAccess'), limit(1000))
        : query(collection(db, 'courseAccess'), where('grantedByUid', '==', adminUid), limit(1000));

      const unsubAccess = adminUid
        ? onSnapshot(
            accessListenerQuery,
            (snapshot) => {
              if (snapshot.empty && snapshot.metadata.fromCache && accessCacheKey && hasCachedViewDataSync(accessCacheKey)) {
                return;
              }
              const currentCourses = coursesRef.current;
              const records: CourseAccessItem[] = [];
              snapshot.forEach((docSnap) => {
                const data = docSnap.data();
                const matchingCourse = currentCourses.find((c) => c.id === data.courseId);
                const resolvedType: AcademicCourseType =
                  data.courseType === 'HSC'
                    ? 'HSC'
                    : data.courseType === 'SSC'
                    ? 'SSC'
                    : matchingCourse?.courseType || (matchingCourse?.category === 'hsc_science' ? 'HSC' : 'SSC');

                const amount = typeof data.amountPaid === 'number'
                  ? data.amountPaid
                  : (typeof data.enrollmentAmount === 'number'
                    ? data.enrollmentAmount
                    : (matchingCourse ? resolveCoursePricing(matchingCourse).effectivePrice : 0));

                records.push({
                  id: docSnap.id,
                  studentUid: data.studentUid || '',
                  studentId: data.studentId || '',
                  studentName: data.studentName || '',
                  studentEmail: data.studentEmail || '',
                  studentPhoto: data.studentPhoto || '',
                  courseId: data.courseId || '',
                  courseTitle: data.courseTitle || data.courseName || matchingCourse?.title || '',
                  courseTitleBn: data.courseTitleBn || matchingCourse?.titleBn || '',
                  courseName: data.courseName || data.courseTitle || matchingCourse?.title || '',
                  category: data.category || matchingCourse?.category || 'general',
                  categoryLabelBn: data.categoryLabelBn || matchingCourse?.categoryLabelBn || '',
                  categoryLabelEn: data.categoryLabelEn || matchingCourse?.categoryLabelEn || '',
                  courseType: resolvedType,
                  status: data.status || 'active',
                  accessType: data.accessType || (amount > 0 ? 'purchase' : 'admin_granted'),
                  paymentStatus: data.paymentStatus || (amount > 0 ? 'paid' : 'free'),
                  grantedBy: data.grantedBy || data.accessGrantedBy || 'Admin',
                  accessGrantedBy: data.accessGrantedBy || data.grantedBy || 'Admin',
                  grantedByUid: data.grantedByUid || '',
                  grantedByEmail: data.grantedByEmail || '',
                  grantedByName: data.grantedByName || '',
                  grantedAt: data.grantedAt || (data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt) || new Date().toISOString(),
                  startDate: data.startDate || new Date().toISOString(),
                  expiresAt: data.expiresAt || null,
                  adminNote: data.adminNote || '',
                  amountPaid: amount,
                  enrollmentAmount: amount,
                });
              });
              setAccessRecords(records);
              if (accessCacheKey) setCachedViewData(accessCacheKey, records);
            },
            (err) => {
              console.warn('[Firestore CourseAccess listener error]:', err);
            }
          )
        : () => {};

      // Firestore real-time listener for sales collection (scoped: super_admin sees all, regular admin sees only own revenue)
      const salesListenerQuery = isSuperAdminCaller
        ? query(collection(db, 'sales'), limit(1000))
        : query(collection(db, 'sales'), where('grantedByUid', '==', adminUid), limit(1000));

      const unsubSales = adminUid
        ? onSnapshot(
            salesListenerQuery,
            (snapshot) => {
              if (snapshot.empty && snapshot.metadata.fromCache && salesCacheKey && hasCachedViewDataSync(salesCacheKey)) {
                return;
              }
              const list: SaleRecord[] = [];
              snapshot.forEach((docSnap) => {
                const data = docSnap.data();
                list.push({
                  id: docSnap.id,
                  studentUid: data.studentUid || '',
                  studentId: data.studentId || data.studentUid || '',
                  studentName: data.studentName || 'Student',
                  studentEmail: data.studentEmail || '',
                  courseId: data.courseId || '',
                  courseTitle: data.courseTitle || '',
                  courseTitleBn: data.courseTitleBn || '',
                  courseCategory: data.category || data.courseCategory || 'academic',
                  grantedBy: data.grantedBy || data.confirmedBy || '',
                  grantedByUid: data.grantedByUid || '',
                  grantedByEmail: data.grantedByEmail || '',
                  grantedByName: data.grantedByName || data.confirmedByName || '',
                  confirmedBy: data.confirmedBy || '',
                  confirmedByName: data.confirmedByName || '',
                  originalPrice: Number(data.originalPrice) || Number(data.coursePrice) || 0,
                  amountPaid: typeof data.amountPaid === 'number' ? data.amountPaid : (Number(data.finalPrice) || 0),
                  finalPrice: typeof data.finalPrice === 'number' ? data.finalPrice : (Number(data.amountPaid) || 0),
                  discountAmount: Number(data.discountAmount) || 0,
                  couponCode: data.couponCode || '',
                  paymentStatus: data.paymentStatus || 'completed',
                  paymentMethod: data.paymentMethod || 'bkash',
                  transactionId: data.transactionId || '',
                  saleType: data.saleType || (data.isTest ? 'test' : 'paid'),
                  isTest: data.isTest === true || data.saleType === 'test',
                  date: data.date || (data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt) || new Date().toISOString(),
                  createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || new Date().toISOString(),
                  notes: data.notes || data.adminNotes || '',
                });
              });
              setSalesRecords(list);
              if (salesCacheKey) setCachedViewData(salesCacheKey, list);
            },
            (err) => {
              console.warn('[Firestore Sales listener error]:', err);
            }
          )
        : () => {};

      return () => {
        unsubUsers();
        unsubAdmins();
        unsubAccess();
        unsubSales();
      };
    } catch (err) {
      console.error('[AdminDashboard setup error]:', err);
      setIsLoadingData(false);
    }
  }, [adminUid, isSuperAdminCaller, accessCacheKey, salesCacheKey, usersCacheKey, adminsCacheKey]);

  // Reconciled canonical students list combining users, courseAccess, sales, and admins
  const allStudents = useMemo(
    () =>
      reconcileCanonicalStudents({
        rawUsers,
        accessRecords,
        salesRecords,
        adminRecords,
      }),
    [rawUsers, accessRecords, salesRecords, adminRecords]
  );

  const duplicateGroups = useMemo(
    () =>
      findDuplicateUserGroups({
        rawUsers,
        adminRecords,
        accessRecords,
        salesRecords,
        currentAuthUid: auth.currentUser?.uid || currentUser?.uid,
      }),
    [rawUsers, adminRecords, accessRecords, salesRecords, currentUser?.uid]
  );

  const runDuplicateMergeAndDelete = useCallback(
    async (manualTrigger = false) => {
      if (!isSuperAdminCaller || isMergingDuplicatesRef.current) return;
      if (duplicateGroups.length === 0) {
        if (manualTrigger) {
          showToast(
            language === 'bn'
              ? 'কোনো ডুপ্লিকেট অ্যাকাউন্ট পাওয়া যায়নি।'
              : 'No duplicate accounts found.',
            'info'
          );
        }
        return;
      }

      const batchKeys = duplicateGroups
        .flatMap((g) => g.secondaries.map((s) => s.uid || s.id))
        .filter((id): id is string => Boolean(id));
      if (!manualTrigger && batchKeys.every((id) => attemptedDuplicateKeysRef.current.has(id))) {
        return;
      }

      batchKeys.forEach((id) => attemptedDuplicateKeysRef.current.add(id));
      isMergingDuplicatesRef.current = true;
      setIsMergingDuplicates(true);

      try {
        const res = await executeDuplicateAccountMergeAndDelete({
          rawUsers,
          adminRecords,
          accessRecords,
          salesRecords,
          currentAuthUid: auth.currentUser?.uid || currentUser?.uid,
          currentAuthEmail: auth.currentUser?.email || currentUser?.email,
        });

        if (res.deletedCount > 0) {
          showToast(
            language === 'bn'
              ? `${res.mergedGroups}টি ইমেইলের ${res.deletedCount}টি ডুপ্লিকেট অ্যাকাউন্ট মার্জ করে মুছে ফেলা হয়েছে!`
              : `Merged ${res.mergedGroups} email account(s) and deleted ${res.deletedCount} duplicate profile(s).`,
            'success'
          );
        } else if (res.errors.length > 0 && manualTrigger) {
          showToast(res.errors[0], 'error');
        }
      } catch (err: any) {
        console.warn('[AdminDashboard] Duplicate merge notice:', err);
        if (manualTrigger) {
          showToast(err?.message || 'ডুপ্লিকেট মার্জ সম্পন্ন করা যায়নি।', 'error');
        }
      } finally {
        isMergingDuplicatesRef.current = false;
        setIsMergingDuplicates(false);
      }
    },
    [
      isSuperAdminCaller,
      duplicateGroups,
      rawUsers,
      adminRecords,
      accessRecords,
      salesRecords,
      currentUser?.uid,
      currentUser?.email,
      language,
      showToast,
    ]
  );

  // Automatically merge & delete duplicate same-email Firestore user docs when Super Admin opens Admin Dashboard
  useEffect(() => {
    if (!isLoadingData && isSuperAdminCaller && duplicateGroups.length > 0) {
      runDuplicateMergeAndDelete(false);
    }
  }, [isLoadingData, isSuperAdminCaller, duplicateGroups, runDuplicateMergeAndDelete]);

  // Grant or update course access to student
  const handleGrantAccess = async (params: {
    studentUid: string;
    studentId: string;
    studentName: string;
    studentEmail: string;
    studentPhoto?: string;
    courseId: string;
    courseTitle: string;
    courseTitleBn?: string;
    courseType?: AcademicCourseType;
    amountPaid?: number;
    startDate?: string;
    expiresAt?: string | null;
    adminNote?: string;
    referralCode?: string;
  }): Promise<boolean> => {
    try {
      // 1. Resolve student's authentic Firebase Auth UID
      let targetUid = (params.studentUid || '').trim();
      if (!targetUid || targetUid.startsWith('NX-')) {
        const found = rawUsers.find(
          (u) =>
            (params.studentEmail && u.email && u.email.toLowerCase().trim() === params.studentEmail.toLowerCase().trim()) ||
            (params.studentId && u.accountNumber === params.studentId)
        );
        if (found && (found.uid || found.id)) {
          targetUid = found.uid || found.id;
        }
      }

      if (!targetUid) {
        showToast(t('toastAccessGrantFailed'), 'error');
        return false;
      }

      // 2. Look for existing record in memory or Firestore to UPDATE rather than creating conflicting duplicates
      const existingInState = accessRecords.find(
        (a) =>
          ((a.studentUid && a.studentUid === targetUid) || ((a as any).userId && (a as any).userId === targetUid)) &&
          a.courseId === params.courseId
      );

      let resolvedAccessId = existingInState?.id;
      if (!resolvedAccessId && isSuperAdminCaller) {
        try {
          const qExisting = query(
            collection(db, 'courseAccess'),
            where('studentUid', '==', targetUid),
            where('courseId', '==', params.courseId)
          );
          const snapExisting = await getDocs(qExisting);
          if (!snapExisting.empty) {
            resolvedAccessId = snapExisting.docs[0].id;
          }
        } catch (qErr) {
          console.warn('[handleGrantAccess] query existing notice:', qErr);
        }
      }

      if (!resolvedAccessId) {
        resolvedAccessId = `access_${targetUid}_${params.courseId}`;
      }

      const matchingCourse = courses.find((c) => c.id === params.courseId);
      const resolvedCourseType: AcademicCourseType =
        params.courseType ||
        matchingCourse?.courseType ||
        (matchingCourse?.category === 'hsc_science' ? 'HSC' : 'SSC');

      const nowIso = new Date().toISOString();
      const finalAmount = typeof params.amountPaid === 'number'
        ? params.amountPaid
        : (matchingCourse ? resolveCoursePricing(matchingCourse).effectivePrice : 0);

      const wasActive = existingInState?.status === 'active' && (!existingInState.expiresAt || new Date(existingInState.expiresAt).getTime() > Date.now());

      const newAccessDoc = buildSafeCourseAccessItem({
        id: resolvedAccessId,
        studentUid: targetUid,
        userId: targetUid,
        studentId: params.studentId,
        studentName: params.studentName,
        studentEmail: params.studentEmail,
        studentPhoto: params.studentPhoto,
        courseId: params.courseId,
        courseTitle: params.courseTitle || matchingCourse?.title || '',
        courseTitleBn: params.courseTitleBn || matchingCourse?.titleBn || '',
        courseName: params.courseTitle || matchingCourse?.title || '',
        category: matchingCourse?.category || 'general',
        categoryLabelBn: matchingCourse?.categoryLabelBn || 'কোর্স',
        categoryLabelEn: matchingCourse?.categoryLabelEn || 'Course',
        courseType: resolvedCourseType,
        status: 'active',
        accessType: finalAmount > 0 ? 'purchase' : 'admin_granted',
        paymentStatus: finalAmount > 0 ? 'paid' : 'free',
        grantedBy: adminEmail || adminDisplayName || 'Admin',
        accessGrantedBy: adminEmail || adminDisplayName || 'Admin',
        grantedByUid: adminUid,
        grantedByEmail: adminEmail,
        grantedByName: adminDisplayName,
        grantedAt: nowIso,
        startDate: params.startDate || nowIso,
        expiresAt: params.expiresAt || null,
        adminNote: params.adminNote || 'Admin manual access grant',
        amountPaid: Number(finalAmount) || 0,
        enrollmentAmount: Number(finalAmount) || 0,
        createdAt: existingInState?.createdAt || nowIso,
        updatedAt: nowIso,
      });

      // 1. Write to courseAccess document in Firestore with exact studentUid, userId, and granting admin attribution
      await setDoc(
        doc(db, 'courseAccess', resolvedAccessId),
        {
          ...newAccessDoc,
          studentUid: targetUid,
          userId: targetUid,
          grantedByUid: adminUid,
          grantedByEmail: adminEmail,
          grantedByName: adminDisplayName,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      // Clean up any other conflicting duplicate records owned by caller (or any for super_admin)
      try {
        const qOther = isSuperAdminCaller
          ? query(
              collection(db, 'courseAccess'),
              where('studentUid', '==', targetUid),
              where('courseId', '==', params.courseId)
            )
          : query(
              collection(db, 'courseAccess'),
              where('studentUid', '==', targetUid),
              where('courseId', '==', params.courseId),
              where('grantedByUid', '==', adminUid)
            );
        const snapOther = await getDocs(qOther);
        for (const docOther of snapOther.docs) {
          if (docOther.id !== resolvedAccessId) {
            await deleteDoc(doc(db, 'courseAccess', docOther.id)).catch(() => {});
          }
        }
      } catch (cleanErr) {
        console.warn('[handleGrantAccess] clean duplicates notice:', cleanErr);
      }

      // Synchronize course document's aggregate enrolledCount if not already active
      if (!wasActive) {
        try {
          await syncCourseEnrolledCount(params.courseId, 1);
        } catch (syncErr) {
          console.warn('[grantManualCourseAccess] syncCourseEnrolledCount notice:', syncErr);
        }
      }

      // 2. Also write to enrollments collection for dual schema compatibility
      try {
        await setDoc(
          doc(db, 'enrollments', resolvedAccessId),
          {
            ...newAccessDoc,
            studentUid: targetUid,
            userId: targetUid,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } catch {}

      // 3. Write to sales collection if amountPaid > 0
      if (finalAmount > 0) {
        try {
          const originalPriceSnapshot = matchingCourse ? resolveCoursePricing(matchingCourse).effectivePrice : finalAmount;

          let effectiveReferralCode = (params.referralCode || '').trim();
          if (!effectiveReferralCode) {
            try {
              const uSnap = await getDoc(doc(db, 'users', targetUid));
              if (uSnap.exists()) {
                const uData = uSnap.data();
                if (uData.pendingReferralCode) {
                  if (!uData.pendingReferralCourseId || uData.pendingReferralCourseId === params.courseId) {
                    effectiveReferralCode = uData.pendingReferralCode.trim();
                  }
                }
              }
            } catch {}
          }

          await setDoc(doc(db, 'sales', resolvedAccessId), {
            id: resolvedAccessId,
            accessId: resolvedAccessId,
            studentUid: targetUid,
            userId: targetUid,
            studentId: params.studentId,
            studentName: params.studentName,
            studentEmail: params.studentEmail,
            courseId: params.courseId,
            courseTitle: params.courseTitle || matchingCourse?.title || '',
            amountPaid: finalAmount,
            originalPrice: originalPriceSnapshot,
            referralCode: effectiveReferralCode || null,
            paymentStatus: 'paid',
            grantedBy: adminEmail || adminDisplayName || 'Admin',
            grantedByUid: adminUid,
            grantedByEmail: adminEmail,
            grantedByName: adminDisplayName,
            confirmedBy: adminEmail || adminDisplayName || 'Admin',
            confirmedByName: adminDisplayName,
            date: nowIso,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          // Trigger referral commission calculation & ledger credit
          if (effectiveReferralCode) {
            processOrderReferralCommission({
              id: resolvedAccessId,
              studentUid: targetUid,
              studentName: params.studentName,
              studentEmail: params.studentEmail,
              studentAccountNumber: params.studentId,
              courseId: params.courseId,
              courseTitle: params.courseTitle || matchingCourse?.title || '',
              amountPaid: finalAmount,
              originalPrice: originalPriceSnapshot,
              adminId: matchingCourse?.adminId,
              referralCode: effectiveReferralCode,
              paymentStatus: 'paid',
              enrollmentStatus: 'active',
            }).catch((refErr) => console.warn('[Referral commission trigger notice]:', refErr));
          }
        } catch {}
      }

      // 4. Update student's enrolledCourseIds in users/{targetUid} and any alias UIDs sharing this email
      try {
        const cleanEmail = (params.studentEmail || '').toLowerCase().trim();
        const uidsToSync = new Set<string>([targetUid]);
        rawUsers.forEach((u) => {
          const uEmail = (u.email || '').toLowerCase().trim();
          const uId = u.uid || u.id;
          if (uId && cleanEmail && uEmail === cleanEmail) {
            uidsToSync.add(uId);
          }
        });

        for (const syncUid of Array.from(uidsToSync)) {
          const userDocRef = doc(db, 'users', syncUid);
          const userSnap = await getDoc(userDocRef);
          if (userSnap.exists()) {
            const currentEnrolled = userSnap.data()?.enrolledCourseIds || [];
            if (!currentEnrolled.includes(params.courseId)) {
              await updateDoc(userDocRef, {
                enrolledCourseIds: [...currentEnrolled, params.courseId],
                updatedAt: serverTimestamp(),
              }).catch(() => {});
            }
          } else if (syncUid === targetUid) {
            await setDoc(
              userDocRef,
              {
                uid: targetUid,
                id: targetUid,
                name: params.studentName || 'শিক্ষার্থী',
                email: params.studentEmail || '',
                accountNumber: params.studentId || '',
                role: 'student',
                enrolledCourseIds: [params.courseId],
                completedClassIds: [],
                completedSlideIds: [],
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          }
        }
      } catch (uErr) {
        console.warn('Update user doc enrolledCourseIds notice:', uErr);
      }

      showToast(`${t('toastAccessGranted')}: ${params.courseTitle}`, 'success');
      return true;
    } catch (err: any) {
      console.error('[Error granting course access]:', err);
      showToast(t('toastAccessGrantFailed'), 'error');
      return false;
    }
  };

  // Revoke course access from student
  const handleRevokeAccess = async (
    accessId: string,
    studentUid: string,
    courseId: string
  ): Promise<boolean> => {
    try {
      // 1. Update courseAccess document status to 'revoked'
      await setDoc(
        doc(db, 'courseAccess', accessId),
        {
          status: 'revoked',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      const matchedStudent = allStudents.find(
        (s) => s.uid === studentUid || s.id === studentUid || (s.aliasUids && s.aliasUids.includes(studentUid))
      );
      const uidsToRevoke = Array.from(
        new Set([studentUid, ...(matchedStudent?.aliasUids || [])].filter(Boolean))
      );

      // Clean up any duplicate active documents owned by caller (or any for super_admin)
      for (const aliasUid of uidsToRevoke) {
        try {
          const qDupes = isSuperAdminCaller
            ? query(
                collection(db, 'courseAccess'),
                where('studentUid', '==', aliasUid),
                where('courseId', '==', courseId)
              )
            : query(
                collection(db, 'courseAccess'),
                where('studentUid', '==', aliasUid),
                where('courseId', '==', courseId),
                where('grantedByUid', '==', adminUid)
              );
          const dupeSnaps = await getDocs(qDupes);
          for (const d of dupeSnaps.docs) {
            if (d.id !== accessId) {
              await updateDoc(doc(db, 'courseAccess', d.id), {
                status: 'revoked',
                updatedAt: serverTimestamp(),
              }).catch(() => {});
            }
          }
        } catch {}
      }

      // Synchronize course document's aggregate enrolledCount
      try {
        await syncCourseEnrolledCount(courseId, -1);
      } catch (syncErr) {
        console.warn('[handleRevokeAccess] syncCourseEnrolledCount notice:', syncErr);
      }

      // 2. Also update enrollments document status
      try {
        await setDoc(
          doc(db, 'enrollments', accessId),
          {
            status: 'revoked',
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } catch {}

      // 3. Remove courseId from student's enrolledCourseIds across all alias UIDs
      for (const aliasUid of uidsToRevoke) {
        try {
          const userDocRef = doc(db, 'users', aliasUid);
          const userSnap = await getDoc(userDocRef);
          if (userSnap.exists()) {
            const currentEnrolled = userSnap.data()?.enrolledCourseIds || [];
            const updatedEnrolled = currentEnrolled.filter((id: string) => id !== courseId);
            await updateDoc(userDocRef, {
              enrolledCourseIds: updatedEnrolled,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        } catch (uErr) {
          console.warn('Update user doc enrolledCourseIds revoke notice:', uErr);
        }
      }

      // 4. Reverse referral commission if this access generated any
      try {
        await reverseReferralCommission(accessId, currentUser?.email || 'Admin', 'Course access revoked');
      } catch (refErr) {
        console.warn('Notice reversing referral commission:', refErr);
      }

      showToast(t('toastAccessRevoked'), 'info');
      return true;
    } catch (err: any) {
      console.error('[Error revoking course access]:', err);
      showToast(t('toastAccessRevokeFailed'), 'error');
      return false;
    }
  };

  // Live Class actions
  const handleCreateLiveClass = async (liveClass: Partial<any>): Promise<boolean> => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      showToast('আপনার সেশন সক্রিয় নয় (unauthenticated)। অনুগ্রহ করে পুনরায় লগইন করুন।', 'error');
      return false;
    }
    const isGoogleAuth = fbUser.providerData.some((p) => p.providerId === 'google.com');
    if (!fbUser.emailVerified && !isGoogleAuth) {
      showToast('অ্যাডমিন হিসেবে লাইভ ক্লাস সংরক্ষণ করতে ইমেইল ভেরিফাইড হওয়া আবশ্যক (permission-denied)।', 'error');
      return false;
    }

    try {
      const liveId = liveClass.id || `live_${Date.now()}`;
      const liveRef = doc(db, 'liveClasses', liveId);
      const sanitizedPayload = sanitizeFirestoreData({
        ...liveClass,
        id: liveId,
      });
      await setDoc(liveRef, {
        ...sanitizedPayload,
        createdAt: serverTimestamp(),
      });
      await confirmFirestoreWrite({ verifyDocRef: liveRef, requireServerSnapExists: true });
      showToast(t('toastLiveScheduled'), 'success');
      return true;
    } catch (err: any) {
      console.error('Error creating live class:', err);
      showToast(formatFirestoreErrorMessage(err, t('toastLiveScheduleFailed')), 'error');
      return false;
    }
  };

  const handleUpdateLiveClassStatus = async (liveId: string, status: LiveClassStatus): Promise<boolean> => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      showToast('আপনার সেশন সক্রিয় নয় (unauthenticated)। অনুগ্রহ করে পুনরায় লগইন করুন।', 'error');
      return false;
    }

    try {
      const liveRef = doc(db, 'liveClasses', liveId);
      await updateDoc(liveRef, {
        status,
        updatedAt: serverTimestamp(),
      });
      await confirmFirestoreWrite({ verifyDocRef: liveRef, requireServerSnapExists: true });
      showToast(t('toastLiveStatusUpdated'), 'success');
      return true;
    } catch (err: any) {
      console.error('Error updating live status:', err);
      showToast(formatFirestoreErrorMessage(err, t('toastLiveStatusUpdateFailed')), 'error');
      return false;
    }
  };

  const handleDeleteCourse = async (courseId: string): Promise<boolean> => {
    if (!courseId) {
      showToast('কোর্স আইডি পাওয়া যায়নি (invalid-argument)', 'error');
      return false;
    }
    if (deleteCourse) {
      return await deleteCourse(courseId);
    }
    showToast('Course delete handler is unavailable.', 'error');
    return false;
  };

  const handleDeleteLiveClass = async (liveId: string): Promise<boolean> => {
    if (deleteLiveClass) {
      return await deleteLiveClass(liveId);
    }
    if (!auth.currentUser) {
      showToast('আপনার সেশন সক্রিয় নয় (unauthenticated)। অনুগ্রহ করে পুনরায় লগইন করুন।', 'error');
      return false;
    }
    try {
      await deleteDoc(doc(db, 'liveClasses', liveId));
      await confirmFirestoreWrite();
      showToast(t('toastLiveDeleted'), 'info');
      return true;
    } catch (err: any) {
      console.error('Error deleting live class:', err);
      showToast(formatFirestoreErrorMessage(err, t('toastLiveDeleteFailed')), 'error');
      return false;
    }
  };

  // Security Check: Only authenticated admins / super admins can access
  const callerEmailNorm = (currentUser?.email || auth.currentUser?.email || '').toLowerCase().trim();
  const isCallerAdmin =
    Boolean(auth.currentUser) &&
    (currentUser?.role === 'admin' ||
      (currentUser as any)?.role === 'super_admin' ||
      (currentUser as any)?.adminRole === 'admin' ||
      (currentUser as any)?.adminRole === 'super_admin' ||
      callerEmailNorm === SOLE_SUPER_ADMIN_EMAIL);

  if (!isCallerAdmin) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
        <AnimatedView className="w-full max-w-md" glow="rose" glowLevel={2}>
          <div className="p-8 rounded-3xl glass-panel border border-[var(--border-color)] max-w-md space-y-4 shadow-xl">
            <div className="w-14 h-14 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-7 h-7" />
            </div>
            <h2 className="nx-h2 text-[var(--text-heading)]">অননুমোদিত অ্যাক্সেস (Unauthorized)</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {t('onlyAdminsNotice')}
            </p>
            <button
              onClick={goBack}
              className="w-full py-2.5 rounded-xl btn-nexora-primary text-xs font-bold cursor-pointer"
            >
              ফিরে যান (Go Back)
            </button>
          </div>
        </AnimatedView>
      </div>
    );
  }

  return (
    <div id="admin-dashboard-master-view" className="min-h-screen app-canvas pb-28 transition-colors">
      {/* Top Header */}
      <TopBar title={t('adminControlPanel')} showBack onBack={goBack} showSearch={false} />

      <main className="max-w-6xl mx-auto px-4 pt-4 space-y-5">
        {/* Admin Hub Banner */}
        <AnimatedView glow="amber" glowSecondary="orange" glowIntensity="soft">
          <div className="p-5 sm:p-6 rounded-3xl glass-panel glass-tint-amber flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm">
            <div className="flex items-center gap-3.5">
              <div
                data-glow="amber"
                data-glow-level={1}
                className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/25 text-amber-600 dark:text-amber-400 flex items-center justify-center shadow-xs flex-shrink-0 glow-badge"
              >
                <Shield className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="nx-h1">
                    Nexora Admin Command Center
                  </h1>
                  <span className="px-2.5 py-0.5 rounded-full nx-caption font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                    {isSuperAdminCaller
                      ? t('superAdmin')
                      : language === 'bn'
                      ? 'অ্যাডমিন'
                      : 'Admin'}
                  </span>
                </div>
                <p className="nx-body text-[var(--text-secondary)] mt-0.5">
                  {t('adminHubSubtitle')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {isSuperAdminCaller && duplicateGroups.length > 0 && (
                <button
                  onClick={() => runDuplicateMergeAndDelete(true)}
                  disabled={isMergingDuplicates}
                  className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1.5 transition-all cursor-pointer shadow-xs active:scale-95 disabled:opacity-60"
                  title="একই ইমেইলের ডুপ্লিকেট অ্যাকাউন্টগুলো মার্জ করে অতিরিক্ত ডকুমেন্ট মুছে ফেলুন"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isMergingDuplicates ? 'animate-spin' : ''}`} />
                  <span>
                    {isMergingDuplicates
                      ? 'মার্জ হচ্ছে...'
                      : `ডুপ্লিকেট মার্জ (${duplicateGroups.length})`}
                  </span>
                </button>
              )}

              <button
                onClick={() => setActiveTab('settings')}
                data-glow={activeTab === 'settings' ? 'brand' : undefined}
                data-glow-level={activeTab === 'settings' ? 2 : undefined}
                data-glow-selected={activeTab === 'settings' ? 'true' : undefined}
                className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs active:scale-95 ${
                  activeTab === 'settings'
                    ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)] glow-tab-inline'
                    : 'bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border-[var(--border-color)] text-[var(--text-primary)]'
                }`}
                title="App Download ও কন্টাক্ট সেটিংস"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>সেটিংস ও App Download</span>
              </button>
            </div>
          </div>
        </AnimatedView>

        {/* Primary Navigation Tabs */}
        <AnimatedView staggerIndex={1} glow="brand" glowLevel={1} glowSize="sm">
          <div className="w-full flex p-1.5 rounded-2xl glass-dock shadow-sm overflow-x-auto no-scrollbar touch-scroll gap-1">
          <button
            onClick={() => setActiveTab('analytics')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'analytics'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>{t('adminTabAnalytics')}</span>
          </button>

          <button
            id="tab-btn-sales"
            onClick={() => setActiveTab('sales')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'sales'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <DollarSign className="w-4 h-4" />
            <span>{t('adminTabSales')}</span>
          </button>

          <button
            onClick={() => setActiveTab('students')}
            className={`flex-1 min-w-[140px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'students'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>{t('adminTabStudents')}</span>
          </button>

          <button
            id="tab-btn-enrollment-requests"
            onClick={() => setActiveTab('enrollment_requests')}
            className={`flex-1 min-w-[165px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'enrollment_requests'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>{language === 'bn' ? 'ভর্তি রিকোয়েস্ট' : 'Enrollment Requests'}</span>
          </button>

          {(currentUser?.email || '').toLowerCase().trim() === 'raufurrahimssc2027@gmail.com' && (
            <button
              onClick={() => setActiveTab('admins')}
              className={`flex-1 min-w-[150px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
                activeTab === 'admins'
                  ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{t('adminTabAdmins')}</span>
            </button>
          )}

          <button
            onClick={() => setActiveTab('uploaders')}
            className={`flex-1 min-w-[150px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'uploaders'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <UserCog className="w-4 h-4" />
            <span>{language === 'bn' ? 'আপলোডার' : 'Uploaders'}</span>
          </button>

          <button
            onClick={() => setActiveTab('combos')}
            className={`flex-1 min-w-[150px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'combos'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>{language === 'bn' ? 'মেগা কম্বো' : 'Mega Combos'}</span>
          </button>

          <button
            id="tab-btn-coupons"
            onClick={() => setActiveTab('coupons')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'coupons'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Tag className="w-4 h-4" />
            <span>{t('adminTabCoupons')}</span>
          </button>

          <button
            id="tab-btn-referrals"
            onClick={() => setActiveTab('referrals')}
            className={`flex-1 min-w-[155px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'referrals'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Gift className="w-4 h-4" />
            <span>{language === 'bn' ? 'রেফারেল ও ওয়ালেট' : 'Referrals & Wallet'}</span>
          </button>

          <button
            id="tab-btn-categories"
            onClick={() => setActiveTab('categories')}
            className={`flex-1 min-w-[175px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'categories'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FolderTree className="w-4 h-4" />
            <span>{language === 'bn' ? 'ক্যাটাগরি ম্যানেজমেন্ট' : 'Category Management'}</span>
          </button>

          <button
            id="tab-btn-platforms"
            onClick={() => setActiveTab('platforms')}
            className={`flex-1 min-w-[165px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'platforms'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>{language === 'bn' ? 'প্ল্যাটফর্ম ও ইন্সট্রাক্টর' : 'Platform Manager'}</span>
          </button>

          <button
            onClick={() => setActiveTab('courses')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'courses'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>{t('adminTabCourses')}</span>
          </button>

          <button
            id="tab-btn-ebooks"
            onClick={() => setActiveTab('ebooks')}
            className={`flex-1 min-w-[165px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'ebooks'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>{language === 'bn' ? 'ই-বুক ম্যানেজমেন্ট' : 'E-Book Management'}</span>
          </button>

          <button
            id="tab-btn-quizzes"
            onClick={() => setActiveTab('quizzes')}
            className={`flex-1 min-w-[155px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'quizzes'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BrainCircuit className="w-4 h-4" />
            <span>{language === 'bn' ? 'কুইজ ম্যানেজমেন্ট' : 'Quiz Management'}</span>
          </button>

          <button
            id="tab-btn-central-mcq"
            onClick={() => setActiveTab('central_mcq_bank')}
            className={`flex-1 min-w-[160px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'central_mcq_bank'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Database className="w-4 h-4" />
            <span>{language === 'bn' ? 'সেন্ট্রাল MCQ ব্যাংক' : 'Central MCQ Bank'}</span>
          </button>

          <button
            id="tab-btn-ai-mcq-generator"
            onClick={() => setActiveTab('ai_mcq_generator')}
            className={`flex-1 min-w-[165px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'ai_mcq_generator'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>{language === 'bn' ? 'AI MCQ জেনারেটর' : 'AI MCQ Generator'}</span>
          </button>

          <button
            id="tab-btn-ai-mcq-library"
            onClick={() => setActiveTab('ai_mcq_library')}
            className={`flex-1 min-w-[155px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'ai_mcq_library'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Library className="w-4 h-4" />
            <span>{language === 'bn' ? 'AI MCQ লাইব্রেরি' : 'AI MCQ Library'}</span>
          </button>

          <button
            id="tab-btn-ai"
            onClick={() => setActiveTab('ai')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'ai'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Bot className="w-4 h-4" />
            <span>{language === 'bn' ? 'এআই' : 'AI'}</span>
          </button>

          <button
            id="tab-btn-app-update"
            onClick={() => setActiveTab('app_update')}
            className={`flex-1 min-w-[155px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'app_update'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span>{language === 'bn' ? 'অ্যাপ আপডেট' : 'App Update'}</span>
          </button>


          <button
            onClick={() => setActiveTab('live')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'live'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Radio className="w-4 h-4" />
            <span>{t('adminTabLive')}</span>
          </button>

          <button
            id="tab-btn-logs"
            onClick={() => setActiveTab('logs')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'logs'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>{t('adminTabLogs')}</span>
          </button>

          <button
            id="tab-btn-settings"
            onClick={() => setActiveTab('settings')}
            className={`flex-1 min-w-[150px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'settings'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span>সেটিংস ও App Download</span>
          </button>

          <button
            id="tab-btn-homepage"
            onClick={() => setActiveTab('homepage')}
            className={`flex-1 min-w-[170px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'homepage'
                ? 'bg-[var(--brand-primary)] text-white glow-tab-inline'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <LayoutDashboard className="w-4 h-4" />
            <span>{language === 'bn' ? 'হোমপেজ কন্ট্রোলার' : 'Homepage Control'}</span>
          </button>
          </div>
        </AnimatedView>

        {/* Tab Content Display (visited tabs stay mounted with isolated Suspense for instant switching) */}
        <div className="pt-2">
          {(visitedTabs.includes('analytics') || activeTab === 'analytics') && (
            <div className={activeTab === 'analytics' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'analytics' || undefined}>
              <Suspense fallback={null}>
                <AdminAnalyticsTab
                  students={allStudents}
                  admins={adminRecords}
                  courses={courses}
                  accessRecords={accessRecords}
                  salesRecords={salesRecords}
                  liveClasses={liveClasses}
                  categories={categories}
                  isLoading={isLoadingData}
                  isSuperAdmin={isSuperAdminCaller}
                  adminUid={adminUid}
                  adminEmail={adminEmail}
                  onSelectStudent={(st) => {
                    setSelectedStudent(st);
                    setActiveTab('students');
                  }}
                  onSelectCourse={() => {
                    setActiveTab('courses');
                  }}
                />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('sales') || activeTab === 'sales') && (
            <div className={activeTab === 'sales' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'sales' || undefined}>
              <Suspense fallback={null}>
                <AdminSalesManagerTab
                  courses={courses}
                  students={allStudents}
                  accessRecords={accessRecords}
                  isSuperAdmin={isSuperAdminCaller}
                  adminUid={adminUid}
                  adminEmail={adminEmail}
                />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('students') || activeTab === 'students') && (
            <div className={activeTab === 'students' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'students' || undefined}>
              <Suspense fallback={null}>
                <AdminStudentAccessTab
                  students={allStudents}
                  courses={courses}
                  accessRecords={accessRecords}
                  onGrantAccess={handleGrantAccess}
                  onRevokeAccess={handleRevokeAccess}
                  selectedStudent={selectedStudent}
                  onSelectStudent={setSelectedStudent}
                  isSuperAdmin={isSuperAdminCaller}
                  adminUid={adminUid}
                />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('enrollment_requests') || activeTab === 'enrollment_requests') && (
            <div className={activeTab === 'enrollment_requests' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'enrollment_requests' || undefined}>
              <Suspense fallback={null}>
                <AdminEnrollmentRequestsTab
                  isSuperAdmin={isSuperAdminCaller}
                  adminUid={adminUid}
                  onOpenConfirmView={(requestId) => {
                    openEnrollmentConfirmation(requestId);
                  }}
                />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('admins') || activeTab === 'admins') &&
            (currentUser?.email || '').toLowerCase().trim() === 'raufurrahimssc2027@gmail.com' && (
              <div className={activeTab === 'admins' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'admins' || undefined}>
                <Suspense fallback={null}>
                  <AdminManagementTab allUsers={allStudents} />
                </Suspense>
              </div>
            )}

          {(visitedTabs.includes('uploaders') || activeTab === 'uploaders') && (
            <div className={activeTab === 'uploaders' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'uploaders' || undefined}>
              <Suspense fallback={null}>
                <AdminUploaderManagerTab allUsers={allStudents} />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('combos') || activeTab === 'combos') && (
            <div className={activeTab === 'combos' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'combos' || undefined}>
              <Suspense fallback={null}>
                <AdminComboManagerTab
                  courses={courses}
                  onOpenComboDetails={(combo) => {
                    if (openComboDetails) openComboDetails(combo);
                  }}
                />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('coupons') || activeTab === 'coupons') && (
            <div className={activeTab === 'coupons' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'coupons' || undefined}>
              <Suspense fallback={null}>
                <AdminCouponManagerTab courses={courses} />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('referrals') || activeTab === 'referrals') && (
            <div className={activeTab === 'referrals' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'referrals' || undefined}>
              <Suspense fallback={null}>
                <AdminReferralManagerTab students={allStudents} />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('categories') || activeTab === 'categories') && (
            <div className={activeTab === 'categories' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'categories' || undefined}>
              <Suspense fallback={null}>
                <AdminCategoryManagerTab onOpenCourses={() => setActiveTab('courses')} />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('platforms') || activeTab === 'platforms') && (
            <div className={activeTab === 'platforms' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'platforms' || undefined}>
              <Suspense fallback={null}>
                <AdminPlatformManagerTab />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('courses') || activeTab === 'courses') && (
            <div className={activeTab === 'courses' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'courses' || undefined}>
              <Suspense fallback={null}>
                <AdminCourseManagerTab
                  courses={courses}
                  isSuperAdmin={isSuperAdminCaller}
                  onCreateCourse={createCourse || (async () => false)}
                  onUpdateCourse={updateCourse || (async () => false)}
                  onDeleteCourse={handleDeleteCourse}
                  onOpenCategoryManagement={() => setActiveTab('categories')}
                />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('ebooks') || activeTab === 'ebooks') && (
            <div className={activeTab === 'ebooks' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'ebooks' || undefined}>
              <Suspense fallback={null}>
                <AdminEbookManagerTab />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('quizzes') || activeTab === 'quizzes') && (
            <div className={activeTab === 'quizzes' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'quizzes' || undefined}>
              <Suspense fallback={null}>
                <AdminQuizManagerTab />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('central_mcq_bank') || activeTab === 'central_mcq_bank') && (
            <div className={activeTab === 'central_mcq_bank' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'central_mcq_bank' || undefined}>
              <Suspense fallback={null}>
                <AdminCentralMcqManagerTab />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('ai_mcq_generator') || activeTab === 'ai_mcq_generator') && (
            <div className={activeTab === 'ai_mcq_generator' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'ai_mcq_generator' || undefined}>
              <Suspense fallback={null}>
                <AdminAiMcqGeneratorTab
                  onOpenAiLibrary={() => setActiveTab('ai_mcq_library')}
                  onOpenCentralBank={() => setActiveTab('central_mcq_bank')}
                />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('ai_mcq_library') || activeTab === 'ai_mcq_library') && (
            <div className={activeTab === 'ai_mcq_library' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'ai_mcq_library' || undefined}>
              <Suspense fallback={null}>
                <AdminAiMcqLibraryTab onOpenGenerator={() => setActiveTab('ai_mcq_generator')} />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('ai') || activeTab === 'ai') && (
            <div className={activeTab === 'ai' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'ai' || undefined}>
              <Suspense fallback={null}>
                <AdminAiManagerTab />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('app_update') || activeTab === 'app_update') && (
            <div className={activeTab === 'app_update' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'app_update' || undefined}>
              <Suspense fallback={null}>
                <AdminAppUpdateTab />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('live') || activeTab === 'live') && (
            <div className={activeTab === 'live' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'live' || undefined}>
              <Suspense fallback={null}>
                <AdminLiveClassTab
                  liveClasses={liveClasses}
                  courses={courses}
                  onCreateLiveClass={handleCreateLiveClass}
                  onUpdateLiveClassStatus={handleUpdateLiveClassStatus}
                  onDeleteLiveClass={handleDeleteLiveClass}
                  onUpdateCourse={updateCourse || (async () => false)}
                />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('logs') || activeTab === 'logs') && (
            <div className={activeTab === 'logs' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'logs' || undefined}>
              <Suspense fallback={null}>
                <AdminAccessLogsTab
                  accessRecords={accessRecords}
                  isSuperAdmin={isSuperAdminCaller}
                  adminUid={adminUid}
                  adminEmail={adminEmail}
                />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('settings') || activeTab === 'settings') && (
            <div className={activeTab === 'settings' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'settings' || undefined}>
              <Suspense fallback={null}>
                <AdminSettingsTab />
              </Suspense>
            </div>
          )}

          {(visitedTabs.includes('homepage') || activeTab === 'homepage') && (
            <div className={activeTab === 'homepage' ? 'block' : 'hidden'} aria-hidden={activeTab !== 'homepage' || undefined}>
              <Suspense fallback={null}>
                <AdminHomepageManagerTab />
              </Suspense>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
