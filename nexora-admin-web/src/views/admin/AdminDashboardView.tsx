import React, { useState, useEffect, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { TopBar } from '../../components/common/TopBar';
import { AdminAnalyticsTab } from './AdminAnalyticsTab';
import { AdminStudentAccessTab } from './AdminStudentAccessTab';
import { AdminCourseManagerTab } from './AdminCourseManagerTab';
import { AdminCategoryManagerTab } from './AdminCategoryManagerTab';
import { AdminLiveClassTab } from './AdminLiveClassTab';
import { AdminAccessLogsTab } from './AdminAccessLogsTab';
import { AdminManagementTab } from './AdminManagementTab';
import { AdminCouponManagerTab } from './AdminCouponManagerTab';
import { AdminSalesManagerTab } from './AdminSalesManagerTab';
import { AdminSettingsTab } from './AdminSettingsTab';
import { AdminReferralManagerTab } from './AdminReferralManagerTab';
import { AdminEnrollmentRequestsTab } from './AdminEnrollmentRequestsTab';
import { AdminQuizManagerTab } from './AdminQuizManagerTab';
import { AdminAiManagerTab } from './AdminAiManagerTab';
import { TelegramBotManagementTab } from './TelegramBotManagementTab';
import { AdminAppUpdateTab } from './AdminAppUpdateTab';
import { CourseAccessItem, UserProfile, LiveClassStatus, Course, AcademicCourseType, SaleRecord, AdminRecord } from '../../types';
import { buildSafeCourseAccessItem, sanitizeFirestoreData } from '../../lib/firestoreUtils';
import { syncCourseEnrolledCount, reconcileAllCourseEnrollments } from '../../lib/courseEnrollmentSync';
import { getRecordTimestamp, getAccessExpiryTimestamp, isAccessExpired } from '../../lib/courseAccessService';
import { pushBackHandler } from '../../lib/backHandler';
import { db, auth } from '../../lib/firebase';
import { processOrderReferralCommission, reverseReferralCommission } from '../../lib/referralService';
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
} from 'firebase/firestore';
import {
  BarChart3,
  Users,
  BookOpen,
  FolderTree,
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
  Send,
  Smartphone,
} from 'lucide-react';

type AdminTab = 'analytics' | 'sales' | 'students' | 'enrollment_requests' | 'admins' | 'coupons' | 'referrals' | 'courses' | 'quizzes' | 'ai' | 'telegram_bot' | 'app_update' | 'categories' | 'live' | 'logs' | 'settings';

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
  } = useApp();

  const [activeTab, setActiveTab] = useState<AdminTab>('analytics');
  const [rawUsers, setRawUsers] = useState<UserProfile[]>([]);
  const [adminRecords, setAdminRecords] = useState<AdminRecord[]>([]);
  const [accessRecords, setAccessRecords] = useState<CourseAccessItem[]>([]);
  const [salesRecords, setSalesRecords] = useState<SaleRecord[]>([]);
  const [selectedStudent, setSelectedStudent] = useState<UserProfile | null>(null);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);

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

  // Firestore real-time listener for users collection
  useEffect(() => {
    try {
      const unsubUsers = onSnapshot(
        collection(db, 'users'),
        (snapshot) => {
          const usersList: UserProfile[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            let deterministicAcc = data.accountNumber;
            if (!deterministicAcc || typeof deterministicAcc !== 'string' || !deterministicAcc.startsWith('NX-')) {
              let hash = 0;
              const uidStr = docSnap.id || '';
              for (let i = 0; i < uidStr.length; i++) {
                hash = (hash * 31 + uidStr.charCodeAt(i)) >>> 0;
              }
              deterministicAcc = `NX-${100000 + (hash % 900000)}`;
            }

            usersList.push({
              id: docSnap.id,
              uid: docSnap.id,
              role: (data.role || 'student') as 'student' | 'admin',
              accountNumber: deterministicAcc,
              name: data.name || (data.email ? data.email.split('@')[0] : 'শিক্ষার্থী'),
              email: (data.email || '').toLowerCase().trim(),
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
              joinedDate: data.joinedDate || '২০২৬',
              createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || new Date().toISOString(),
              updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : data.updatedAt || new Date().toISOString(),
              preferredLanguage: data.preferredLanguage || 'bn',
              preferredTheme: data.preferredTheme || 'light',
            });
          });
          setRawUsers(usersList);
          setIsLoadingData(false);
        },
        (err) => {
          console.warn('[Firestore Users listener error]:', err);
          setIsLoadingData(false);
        }
      );

      // Firestore real-time listener for admins collection
      const unsubAdmins = onSnapshot(
        collection(db, 'admins'),
        (snapshot) => {
          const list: AdminRecord[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            const email = (data.email || '').toLowerCase().trim();
            const isSoleSuper = email === 'raufurrahimssc2027@gmail.com';
            const isAuthorizedDelegated = data.role === 'admin' && data.grantedBy === 'raufurrahimssc2027@gmail.com';
            if (!isSoleSuper && !isAuthorizedDelegated) return;
            list.push({
              id: docSnap.id,
              uid: data.uid || docSnap.id,
              email,
              name: data.name || '',
              photoURL: data.photoURL || '',
              role: (isSoleSuper ? 'super_admin' : 'admin') as any,
              active: data.active !== false,
              createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : (data.createdAt || new Date().toISOString()),
              createdBy: data.createdBy || 'System',
              updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : (data.updatedAt || new Date().toISOString()),
            });
          });
          setAdminRecords(list);
        },
        (err) => {
          console.warn('[Firestore Admins listener error]:', err);
        }
      );

      // Firestore real-time listener for courseAccess collection
      const unsubAccess = onSnapshot(
        collection(db, 'courseAccess'),
        (snapshot) => {
          const records: CourseAccessItem[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            const matchingCourse = courses.find((c) => c.id === data.courseId);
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
                : (matchingCourse ? (matchingCourse.discountPrice || matchingCourse.price || 0) : 0));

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
              grantedAt: data.grantedAt || (data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt) || new Date().toISOString(),
              startDate: data.startDate || new Date().toISOString(),
              expiresAt: data.expiresAt || null,
              adminNote: data.adminNote || '',
              amountPaid: amount,
              enrollmentAmount: amount,
            });
          });
          setAccessRecords(records);
          // Reconcile and heal all courses enrolledCount to match actual active enrollments
          reconcileAllCourseEnrollments().catch(() => {});
        },
        (err) => {
          console.warn('[Firestore CourseAccess listener error]:', err);
        }
      );

      // Firestore real-time listener for sales collection
      const unsubSales = onSnapshot(
        collection(db, 'sales'),
        (snapshot) => {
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
        },
        (err) => {
          console.warn('[Firestore Sales listener error]:', err);
        }
      );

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
  }, [courses]);

  // Reconciled students list combining users collection, courseAccess records, and sales records (deduplicated by email)
  const allStudents = useMemo(() => {
    const userMap = new Map<string, UserProfile>();
    const emailToUidMap = new Map<string, string>();
    const uidToCanonicalUidMap = new Map<string, string>();

    const accessUidSet = new Set<string>();
    const accessEmailSet = new Set<string>();
    accessRecords.forEach((rec) => {
      const uid = rec.studentUid || (rec as any).userId;
      if (uid) accessUidSet.add(uid);
      if (rec.studentEmail) accessEmailSet.add(rec.studentEmail.toLowerCase().trim());
    });

    const scoreUserProfile = (u: UserProfile): number => {
      const uid = u.uid || u.id || '';
      const email = (u.email || '').toLowerCase().trim();
      const emailLocal = email ? email.split('@')[0] : '';
      let score = 0;
      if (u.role === 'admin' || u.role === 'super_admin' || email === 'raufurrahimssc2027@gmail.com') score += 1000;
      if ((uid && accessUidSet.has(uid)) || (u.enrolledCourseIds && u.enrolledCourseIds.length > 0)) score += 300;
      if (email && accessEmailSet.has(email)) score += 50;
      if (u.photoURL || u.avatarUrl) score += 40;
      if (u.name && u.name.trim() !== 'শিক্ষার্থী' && u.name.trim() !== emailLocal) score += 20;
      if (u.referralCode) score += 10;
      return score;
    };

    const mergeSecondaryIntoPrimary = (primary: UserProfile, secondary: UserProfile): UserProfile => {
      const primaryUid = primary.uid || primary.id;
      const secondaryUid = secondary.uid || secondary.id;
      const email = (primary.email || secondary.email || '').toLowerCase().trim();
      const emailLocal = email ? email.split('@')[0] : '';

      const primaryHasRealName = primary.name && primary.name !== 'শিক্ষার্থী' && primary.name !== emailLocal;
      const secondaryHasRealName = secondary.name && secondary.name !== 'শিক্ষার্থী' && secondary.name !== emailLocal;

      const mergedAliases = Array.from(
        new Set([
          ...(primary.aliasUids || (primaryUid ? [primaryUid] : [])),
          ...(secondary.aliasUids || (secondaryUid ? [secondaryUid] : [])),
        ])
      );

      return {
        ...primary,
        aliasUids: mergedAliases,
        name: primaryHasRealName
          ? primary.name
          : secondaryHasRealName
          ? secondary.name
          : primary.name || secondary.name,
        photoURL: primary.photoURL || secondary.photoURL || '',
        avatarUrl: primary.avatarUrl || secondary.avatarUrl || primary.photoURL || secondary.photoURL || '',
        phone:
          primary.phone && primary.phone !== '+880 1700-000000'
            ? primary.phone
            : secondary.phone || primary.phone,
        referralCode: primary.referralCode || secondary.referralCode || '',
        referredBy: primary.referredBy || secondary.referredBy,
        referredByCode: primary.referredByCode || secondary.referredByCode,
        pendingReferralCode: primary.pendingReferralCode || secondary.pendingReferralCode || null,
        pendingReferralCourseId: primary.pendingReferralCourseId || secondary.pendingReferralCourseId || null,
        pendingReferralStatus: primary.pendingReferralStatus || secondary.pendingReferralStatus || null,
        pendingReferralDiscountRate: primary.pendingReferralDiscountRate || secondary.pendingReferralDiscountRate || null,
        pendingReferralCommissionRate: primary.pendingReferralCommissionRate || secondary.pendingReferralCommissionRate || null,
        lastUsedReferralCode: primary.lastUsedReferralCode || secondary.lastUsedReferralCode || null,
        completedClassIds: Array.from(
          new Set([...(primary.completedClassIds || []), ...(secondary.completedClassIds || [])])
        ),
        completedSlideIds: Array.from(
          new Set([...(primary.completedSlideIds || []), ...(secondary.completedSlideIds || [])])
        ),
      };
    };

    // Sort so highest-priority canonical account is processed first per email (recency as tie-breaker)
    const sortedRawUsers = [...rawUsers].sort((a, b) => {
      const diff = scoreUserProfile(b) - scoreUserProfile(a);
      if (diff !== 0) return diff;
      const tA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      const tB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
      return (Number.isFinite(tB) ? tB : 0) - (Number.isFinite(tA) ? tA : 0);
    });

    sortedRawUsers.forEach((u) => {
      const uid = u.uid || u.id;
      if (!uid) return;
      const email = (u.email || '').toLowerCase().trim();

      if (email && emailToUidMap.has(email)) {
        const canonicalUid = emailToUidMap.get(email)!;
        const existingPrimary = userMap.get(canonicalUid);
        if (existingPrimary) {
          userMap.set(canonicalUid, mergeSecondaryIntoPrimary(existingPrimary, u));
        }
        uidToCanonicalUidMap.set(uid, canonicalUid);
      } else {
        userMap.set(uid, {
          ...u,
          email,
          aliasUids: [uid],
          enrolledCourseIds: [],
        });
        uidToCanonicalUidMap.set(uid, uid);
        if (email) {
          emailToUidMap.set(email, uid);
        }
      }
    });

    // Group accessRecords by canonical student identifier -> courseId -> latest record
    const studentCourseAccessMap = new Map<string, Map<string, CourseAccessItem>>();

    // Cross-reference courseAccess to enrich missing fields or synthesize missing students
    accessRecords.forEach((rec) => {
      const rawStudentUid = rec.studentUid || (rec as any).userId;
      const studentEmail = (rec.studentEmail || '').toLowerCase().trim();
      const canonicalStudentUid =
        (rawStudentUid && uidToCanonicalUidMap.get(rawStudentUid)) ||
        (studentEmail && emailToUidMap.get(studentEmail)) ||
        rawStudentUid;
      const courseId = rec.courseId;

      if (courseId) {
        const key = canonicalStudentUid || studentEmail;

        if (key) {
          let cMap = studentCourseAccessMap.get(key);
          if (!cMap) {
            cMap = new Map<string, CourseAccessItem>();
            studentCourseAccessMap.set(key, cMap);
          }

          const existing = cMap.get(courseId);
          if (!existing) {
            cMap.set(courseId, rec);
          } else {
            const prevTime = getRecordTimestamp(existing);
            const currTime = getRecordTimestamp(rec);
            if (currTime >= prevTime) {
              cMap.set(courseId, rec);
            }
          }
        }
      }

      let targetUser: UserProfile | undefined = undefined;
      if (canonicalStudentUid && userMap.has(canonicalStudentUid)) {
        targetUser = userMap.get(canonicalStudentUid);
      } else if (studentEmail && emailToUidMap.has(studentEmail)) {
        targetUser = userMap.get(emailToUidMap.get(studentEmail)!);
      }

      if (targetUser) {
        if (!targetUser.email && studentEmail) {
          targetUser.email = studentEmail;
        }
        if ((!targetUser.name || targetUser.name === 'শিক্ষার্থী') && rec.studentName && rec.studentName !== 'শিক্ষার্থী') {
          targetUser.name = rec.studentName;
        }
        if (rec.studentId && (!targetUser.accountNumber || !targetUser.accountNumber.startsWith('NX-'))) {
          targetUser.accountNumber = rec.studentId;
        }
      } else if (rawStudentUid) {
        let hash = 0;
        for (let i = 0; i < rawStudentUid.length; i++) {
          hash = (hash * 31 + rawStudentUid.charCodeAt(i)) >>> 0;
        }
        const accNum = rec.studentId && rec.studentId.startsWith('NX-') ? rec.studentId : `NX-${100000 + (hash % 900000)}`;
        const synthUser: UserProfile = {
          id: rawStudentUid,
          uid: rawStudentUid,
          aliasUids: [rawStudentUid],
          role: 'student',
          accountNumber: accNum,
          name: rec.studentName || (studentEmail ? studentEmail.split('@')[0] : 'শিক্ষার্থী'),
          email: studentEmail,
          photoURL: rec.studentPhoto || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
          avatarUrl: rec.studentPhoto || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
          phone: '+880 1700-000000',
          enrolledCourseIds: [],
          completedClassIds: [],
          completedSlideIds: [],
          joinedDate: '২০২৬',
          createdAt: rec.grantedAt || new Date().toISOString(),
          updatedAt: rec.grantedAt || new Date().toISOString(),
          preferredLanguage: 'bn',
          preferredTheme: 'light',
        };
        userMap.set(rawStudentUid, synthUser);
        uidToCanonicalUidMap.set(rawStudentUid, rawStudentUid);
        if (studentEmail) emailToUidMap.set(studentEmail, rawStudentUid);
      }
    });

    // Populate active enrolledCourseIds for each student strictly from latest non-expired active access records
    userMap.forEach((u, uid) => {
      const email = (u.email || '').toLowerCase().trim();
      const cMap = studentCourseAccessMap.get(uid) || (email ? studentCourseAccessMap.get(email) : undefined);
      if (cMap) {
        const activeIds: string[] = [];
        cMap.forEach((rec, courseId) => {
          const isExp = isAccessExpired(getAccessExpiryTimestamp(rec)) || rec.status === 'expired';
          if (rec.status === 'active' && !isExp) {
            activeIds.push(courseId);
          }
        });
        u.enrolledCourseIds = activeIds;
      } else {
        u.enrolledCourseIds = [];
      }
    });

    // Cross-reference salesRecords to enrich missing fields or synthesize missing students
    salesRecords.forEach((sale) => {
      const rawStudentUid = sale.studentUid;
      const studentEmail = (sale.studentEmail || '').toLowerCase().trim();
      const canonicalStudentUid =
        (rawStudentUid && uidToCanonicalUidMap.get(rawStudentUid)) ||
        (studentEmail && emailToUidMap.get(studentEmail)) ||
        rawStudentUid;

      let targetUser: UserProfile | undefined = undefined;
      if (canonicalStudentUid && userMap.has(canonicalStudentUid)) {
        targetUser = userMap.get(canonicalStudentUid);
      } else if (studentEmail && emailToUidMap.has(studentEmail)) {
        targetUser = userMap.get(emailToUidMap.get(studentEmail)!);
      }

      if (targetUser) {
        if (!targetUser.email && studentEmail) {
          targetUser.email = studentEmail;
        }
        if ((!targetUser.name || targetUser.name === 'শিক্ষার্থী') && sale.studentName && sale.studentName !== 'Student' && sale.studentName !== 'শিক্ষার্থী') {
          targetUser.name = sale.studentName;
        }
        if (sale.studentId && (!targetUser.accountNumber || !targetUser.accountNumber.startsWith('NX-'))) {
          targetUser.accountNumber = sale.studentId;
        }
        if (sale.courseId && !targetUser.enrolledCourseIds.includes(sale.courseId)) {
          targetUser.enrolledCourseIds = [...targetUser.enrolledCourseIds, sale.courseId];
        }
      } else if (rawStudentUid) {
        let hash = 0;
        for (let i = 0; i < rawStudentUid.length; i++) {
          hash = (hash * 31 + rawStudentUid.charCodeAt(i)) >>> 0;
        }
        const accNum = sale.studentId && sale.studentId.startsWith('NX-') ? sale.studentId : `NX-${100000 + (hash % 900000)}`;
        const synthUser: UserProfile = {
          id: rawStudentUid,
          uid: rawStudentUid,
          aliasUids: [rawStudentUid],
          role: 'student',
          accountNumber: accNum,
          name: sale.studentName && sale.studentName !== 'Student' ? sale.studentName : (studentEmail ? studentEmail.split('@')[0] : 'শিক্ষার্থী'),
          email: studentEmail,
          photoURL: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
          avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
          phone: '+880 1700-000000',
          enrolledCourseIds: sale.courseId ? [sale.courseId] : [],
          completedClassIds: [],
          completedSlideIds: [],
          joinedDate: '২০২৬',
          createdAt: sale.date || new Date().toISOString(),
          updatedAt: sale.date || new Date().toISOString(),
          preferredLanguage: 'bn',
          preferredTheme: 'light',
        };
        userMap.set(rawStudentUid, synthUser);
        uidToCanonicalUidMap.set(rawStudentUid, rawStudentUid);
        if (studentEmail) emailToUidMap.set(studentEmail, rawStudentUid);

        // Auto-heal into Firestore users collection
        setDoc(doc(db, 'users', rawStudentUid), {
          uid: rawStudentUid,
          id: rawStudentUid,
          name: synthUser.name,
          email: synthUser.email,
          role: 'student',
          accountNumber: synthUser.accountNumber,
          enrolledCourseIds: synthUser.enrolledCourseIds,
          completedClassIds: [],
          completedSlideIds: [],
          joinedDate: synthUser.joinedDate,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          preferredLanguage: 'bn',
          preferredTheme: 'light',
        }, { merge: true }).catch(() => {});
      }
    });

    return Array.from(userMap.values());
  }, [rawUsers, accessRecords, salesRecords]);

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
      if (!resolvedAccessId) {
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
        : (matchingCourse?.discountPrice || matchingCourse?.price || 0);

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
        grantedBy: currentUser?.email || currentUser?.name || 'Admin',
        accessGrantedBy: currentUser?.email || currentUser?.name || 'Admin',
        grantedAt: nowIso,
        startDate: params.startDate || nowIso,
        expiresAt: params.expiresAt || null,
        adminNote: params.adminNote || 'Admin manual access grant',
        amountPaid: Number(finalAmount) || 0,
        enrollmentAmount: Number(finalAmount) || 0,
        createdAt: existingInState?.createdAt || nowIso,
        updatedAt: nowIso,
      });

      // 1. Write to courseAccess document in Firestore with exact studentUid and userId
      await setDoc(
        doc(db, 'courseAccess', resolvedAccessId),
        {
          ...newAccessDoc,
          studentUid: targetUid,
          userId: targetUid,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      // Clean up any other conflicting duplicate records for this student and course
      try {
        const qOther = query(
          collection(db, 'courseAccess'),
          where('studentUid', '==', targetUid),
          where('courseId', '==', params.courseId)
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
          const originalPriceSnapshot = matchingCourse?.discountPrice || matchingCourse?.price || finalAmount;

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

      // Clean up any duplicate active documents across all alias UIDs for this student & course in courseAccess
      for (const aliasUid of uidsToRevoke) {
        try {
          const qDupes = query(
            collection(db, 'courseAccess'),
            where('studentUid', '==', aliasUid),
            where('courseId', '==', courseId)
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
    try {
      const liveId = liveClass.id || `live_${Date.now()}`;
      const sanitizedPayload = sanitizeFirestoreData({
        ...liveClass,
        id: liveId,
      });
      await setDoc(doc(db, 'liveClasses', liveId), {
        ...sanitizedPayload,
        createdAt: serverTimestamp(),
      });
      showToast(t('toastLiveScheduled'), 'success');
      return true;
    } catch (err) {
      console.error('Error creating live class:', err);
      showToast(t('toastLiveScheduleFailed'), 'error');
      return false;
    }
  };

  const handleUpdateLiveClassStatus = async (liveId: string, status: LiveClassStatus): Promise<boolean> => {
    try {
      await updateDoc(doc(db, 'liveClasses', liveId), {
        status,
        updatedAt: serverTimestamp(),
      });
      showToast(t('toastLiveStatusUpdated'), 'success');
      return true;
    } catch (err) {
      console.error('Error updating live status:', err);
      showToast(t('toastLiveStatusUpdateFailed'), 'error');
      return false;
    }
  };

  const handleDeleteCourse = async (courseId: string): Promise<boolean> => {
    console.log('DELETE BUTTON CLICKED');
    console.log('COURSE ID:', courseId);
    console.log('FIRESTORE PATH:', `courses/${courseId}`);

    if (!courseId) {
      console.error('DELETE ERROR:', {
        code: 'invalid-argument',
        message: 'No course ID provided'
      });
      showToast('No course ID provided', 'error');
      return false;
    }

    console.log('DELETE CONFIRMED');
    console.log('DELETE STARTED');

    try {
      // 1. Direct deleteDoc execution on the exact 'courses' collection path
      const courseDocRef = doc(db, 'courses', courseId);
      console.log('[Firestore] Executing deleteDoc for:', courseDocRef.path);
      await deleteDoc(courseDocRef);

      // 2. State & Storage cleanup via AppContext deleteCourse
      if (deleteCourse) {
        await deleteCourse(courseId);
      }

      console.log('DELETE SUCCESS');
      showToast(t('deleteBtn') + ' successful', 'success');
      return true;
    } catch (err: any) {
      console.error('DELETE ERROR:', {
        code: err?.code || 'UNKNOWN',
        message: err?.message || String(err),
      });
      const errMsg = `[${err?.code || 'Error'}]: ${err?.message || 'Error deleting course'}`;
      showToast(errMsg, 'error');
      return false;
    }
  };

  const handleDeleteLiveClass = async (liveId: string): Promise<boolean> => {
    if (deleteLiveClass) {
      return await deleteLiveClass(liveId);
    }
    try {
      if (auth.currentUser) {
        await deleteDoc(doc(db, 'liveClasses', liveId));
      }
      showToast(t('toastLiveDeleted'), 'info');
      return true;
    } catch (err: any) {
      console.error('Error deleting live class:', err);
      showToast(err?.message || t('toastLiveDeleteFailed'), 'error');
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
      callerEmailNorm === 'raufurrahimssc2027@gmail.com');

  if (!isCallerAdmin) {
    return (
      <div className="min-h-screen bg-[var(--bg-main)] flex flex-col items-center justify-center p-6 text-center">
        <div className="p-8 rounded-3xl glass-panel border border-[var(--border-color)] max-w-md space-y-4 shadow-xl">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <h2 className="text-lg font-bold text-[var(--text-heading)]">অননুমোদিত অ্যাক্সেস (Unauthorized)</h2>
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
      </div>
    );
  }

  return (
    <div id="admin-dashboard-master-view" className="min-h-screen bg-[var(--bg-main)] app-canvas pb-28 transition-colors">
      {/* Top Header */}
      <TopBar title={t('adminControlPanel')} showBack onBack={goBack} showSearch={false} />

      <main className="max-w-6xl mx-auto px-4 pt-4 space-y-5">
        {/* Admin Hub Banner */}
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-primary)] flex items-center justify-center shadow-xs flex-shrink-0">
              <Shield className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-[var(--text-heading)]">
                  Nexora Admin Command Center
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[var(--surface-secondary)] text-[var(--text-primary)] border border-[var(--border-color)]">
                  {t('superAdmin')}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {t('adminHubSubtitle')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => setActiveTab('settings')}
              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs active:scale-95 ${
                activeTab === 'settings'
                  ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)] shadow-sm'
                  : 'bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border-[var(--border-color)] text-[var(--text-primary)]'
              }`}
              title="টেলিগ্রাম ও হোয়াটসঅ্যাপ ইউজারনেম সেটিংস"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>কন্টাক্ট চ্যানেল (WA / TG)</span>
            </button>
          </div>
        </div>

        {/* Primary Navigation Tabs */}
        <div className="w-full flex p-1.5 rounded-2xl glass-dock shadow-sm overflow-x-auto no-scrollbar touch-scroll gap-1">
          <button
            onClick={() => setActiveTab('analytics')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'analytics'
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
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
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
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
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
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
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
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
                  ? 'bg-[var(--brand-primary)] text-white shadow-md'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{t('adminTabAdmins')}</span>
            </button>
          )}

          <button
            id="tab-btn-coupons"
            onClick={() => setActiveTab('coupons')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'coupons'
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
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
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Gift className="w-4 h-4" />
            <span>{language === 'bn' ? 'রেফারেল ও ওয়ালেট' : 'Referrals & Wallet'}</span>
          </button>

          <button
            onClick={() => setActiveTab('courses')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'courses'
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>{t('adminTabCourses')}</span>
          </button>

          <button
            id="tab-btn-quizzes"
            onClick={() => setActiveTab('quizzes')}
            className={`flex-1 min-w-[155px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'quizzes'
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <BrainCircuit className="w-4 h-4" />
            <span>{language === 'bn' ? 'কুইজ ম্যানেজমেন্ট' : 'Quiz Management'}</span>
          </button>

          <button
            id="tab-btn-ai"
            onClick={() => setActiveTab('ai')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'ai'
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Bot className="w-4 h-4" />
            <span>{language === 'bn' ? 'এআই' : 'AI'}</span>
          </button>

          <button
            id="tab-btn-telegram-bot"
            onClick={() => setActiveTab('telegram_bot')}
            className={`flex-1 min-w-[165px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'telegram_bot'
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Send className="w-4 h-4" />
            <span>{language === 'bn' ? 'টেলিগ্রাম বট' : 'Telegram Bot'}</span>
          </button>

          <button
            id="tab-btn-app-update"
            onClick={() => setActiveTab('app_update')}
            className={`flex-1 min-w-[160px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'app_update'
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span>{language === 'bn' ? 'অ্যাপ আপডেট' : 'App Update'}</span>
          </button>

          <button
            onClick={() => setActiveTab('categories')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'categories'
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FolderTree className="w-4 h-4" />
            <span>{t('adminTabCategories')}</span>
          </button>

          <button
            onClick={() => setActiveTab('live')}
            className={`flex-1 min-w-[130px] py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer button-text ${
              activeTab === 'live'
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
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
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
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
                ? 'bg-[var(--brand-primary)] text-white shadow-md'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span>কন্টাক্ট সেটিংস (WA / TG)</span>
          </button>
        </div>

        {/* Tab Content Display */}
        <div className="pt-2">
          {activeTab === 'analytics' && (
            <AdminAnalyticsTab
              students={allStudents}
              admins={adminRecords}
              courses={courses}
              accessRecords={accessRecords}
              salesRecords={salesRecords}
              liveClasses={liveClasses}
              categories={categories}
              isLoading={isLoadingData}
              onSelectStudent={(st) => {
                setSelectedStudent(st);
                setActiveTab('students');
              }}
              onSelectCourse={() => {
                setActiveTab('courses');
              }}
            />
          )}

          {activeTab === 'sales' && (
            <AdminSalesManagerTab
              courses={courses}
              students={allStudents}
              accessRecords={accessRecords}
            />
          )}

          {activeTab === 'students' && (
            <AdminStudentAccessTab
              students={allStudents}
              courses={courses}
              accessRecords={accessRecords}
              onGrantAccess={handleGrantAccess}
              onRevokeAccess={handleRevokeAccess}
              selectedStudent={selectedStudent}
              onSelectStudent={setSelectedStudent}
            />
          )}

          {activeTab === 'enrollment_requests' && (
            <AdminEnrollmentRequestsTab
              onOpenConfirmView={(requestId) => {
                openEnrollmentConfirmation(requestId);
              }}
            />
          )}

          {activeTab === 'admins' && (currentUser?.email || '').toLowerCase().trim() === 'raufurrahimssc2027@gmail.com' && (
            <AdminManagementTab
              allUsers={allStudents}
            />
          )}

          {activeTab === 'coupons' && (
            <AdminCouponManagerTab
              courses={courses}
            />
          )}

          {activeTab === 'referrals' && (
            <AdminReferralManagerTab />
          )}

          {activeTab === 'courses' && (
            <AdminCourseManagerTab
              courses={courses}
              onCreateCourse={createCourse || (async () => false)}
              onUpdateCourse={updateCourse || (async () => false)}
              onDeleteCourse={handleDeleteCourse}
            />
          )}

          {activeTab === 'quizzes' && (
            <AdminQuizManagerTab />
          )}

          {activeTab === 'ai' && (
            <AdminAiManagerTab />
          )}

          {activeTab === 'telegram_bot' && (
            <TelegramBotManagementTab />
          )}

          {activeTab === 'app_update' && (
            <AdminAppUpdateTab />
          )}

          {activeTab === 'categories' && (
            <AdminCategoryManagerTab />
          )}

          {activeTab === 'live' && (
            <AdminLiveClassTab
              liveClasses={liveClasses}
              courses={courses}
              onCreateLiveClass={handleCreateLiveClass}
              onUpdateLiveClassStatus={handleUpdateLiveClassStatus}
              onDeleteLiveClass={handleDeleteLiveClass}
              onUpdateCourse={updateCourse || (async () => false)}
            />
          )}

          {activeTab === 'logs' && (
            <AdminAccessLogsTab accessRecords={accessRecords} />
          )}

          {activeTab === 'settings' && (
            <AdminSettingsTab />
          )}
        </div>
      </main>
    </div>
  );
};
