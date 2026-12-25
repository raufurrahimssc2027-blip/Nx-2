import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { SaleRecord, Course, UserProfile, CourseAccessItem } from '../../types';
import { db, auth } from '../../lib/firebase';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  collection,
  onSnapshot,
  doc,
  deleteDoc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  query,
  where,
  serverTimestamp,
  runTransaction,
} from 'firebase/firestore';
import { isLikelyTestSale, buildSafeSaleRecord } from '../../lib/firestoreUtils';
import { resolveCoursePricing } from '../../lib/coursePricing';
import { syncCourseEnrolledCount } from '../../lib/courseEnrollmentSync';
import { processOrderReferralCommission } from '../../lib/referralService';
import { normalizeEmail } from '../../lib/studentIdentity';
import {
  DollarSign,
  TrendingUp,
  CreditCard,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Filter,
  Search,
  Tag,
  FlaskConical,
  User,
  BookOpen,
  Calendar,
  X,
  Plus,
  Sparkles,
  ShieldCheck,
  HelpCircle,
  Clock,
  ArrowUpDown,
  RefreshCw,
} from 'lucide-react';

interface AdminSalesManagerTabProps {
  courses: Course[];
  students: UserProfile[];
  accessRecords: CourseAccessItem[];
  onSaleDeleted?: (saleId: string) => void;
  isSuperAdmin?: boolean;
  adminUid?: string;
  adminEmail?: string;
}

export const AdminSalesManagerTab: React.FC<AdminSalesManagerTabProps> = ({
  courses,
  students,
  accessRecords,
  onSaleDeleted,
  isSuperAdmin = false,
  adminUid,
  adminEmail,
}) => {
  const { language, t } = useLanguage();
  const { showToast, currentUser } = useApp();
  const effectiveAdminUid = adminUid || currentUser?.uid || '';
  const effectiveAdminEmail = normalizeEmail(adminEmail || currentUser?.email);
  const effectiveAdminName = currentUser?.name || effectiveAdminEmail || 'Admin';

  const [salesRecords, setSalesRecords] = useState<SaleRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'test' | 'paid' | 'manual'>('all');
  const [selectedCourseFilter, setSelectedCourseFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'amount_desc' | 'amount_asc'>('newest');

  // Deletion Modal State
  const [saleToDelete, setSaleToDelete] = useState<SaleRecord | null>(null);
  const [removeAccessWithSale, setRemoveAccessWithSale] = useState<boolean>(true);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  // Create Test Sale Modal State
  const [isCreateTestModalOpen, setIsCreateTestModalOpen] = useState<boolean>(false);
  const [testStudentId, setTestStudentId] = useState<string>('');
  const [testCourseId, setTestCourseId] = useState<string>('');
  const [testAmount, setTestAmount] = useState<string>('1200');
  const [testOriginalPrice, setTestOriginalPrice] = useState<string>('1500');
  const [testCouponCode, setTestCouponCode] = useState<string>('TEST20');
  const [testNotes, setTestNotes] = useState<string>('Test sale created for verification');
  const [isCreatingTest, setIsCreatingTest] = useState<boolean>(false);

  // Student lookup map (including alias UIDs from canonical reconciliation)
  const studentMap = useMemo(() => {
    const map = new Map<string, UserProfile>();
    students.forEach((s) => {
      if (s.uid) map.set(s.uid, s);
      if (s.id) map.set(s.id, s);
      s.aliasUids?.forEach((aUid) => map.set(aUid, s));
      if (s.accountNumber) map.set(s.accountNumber, s);
      const email = normalizeEmail(s.email);
      if (email) map.set(email, s);
    });
    return map;
  }, [students]);

  // Course lookup map
  const courseMap = useMemo(() => {
    const map = new Map<string, Course>();
    courses.forEach((c) => map.set(c.id, c));
    return map;
  }, [courses]);

  // 1. Real-time Firestore Listener for /sales collection (scoped: super_admin sees all, regular admin sees only own sales)
  useEffect(() => {
    setIsLoading(true);
    if (!isSuperAdmin && !effectiveAdminUid) {
      setSalesRecords([]);
      setIsLoading(false);
      return;
    }
    try {
      const salesColRef = collection(db, 'sales');
      const salesQuery = isSuperAdmin
        ? salesColRef
        : query(salesColRef, where('grantedByUid', '==', effectiveAdminUid));
      const unsubscribe = onSnapshot(
        salesQuery,
        (snapshot) => {
          const list: SaleRecord[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            const id = docSnap.id;
            const matchingStudent =
              studentMap.get(data.studentUid || '') ||
              studentMap.get(data.studentId || '') ||
              studentMap.get((data.studentEmail || '').toLowerCase());
            const matchingCourse = courseMap.get(data.courseId || '');

            const originalPrice =
              typeof data.originalPrice === 'number'
                ? data.originalPrice
                : typeof matchingCourse?.price === 'number'
                ? matchingCourse.price
                : typeof data.amountPaid === 'number'
                ? data.amountPaid
                : 0;

            const amountPaid =
              typeof data.amountPaid === 'number'
                ? data.amountPaid
                : typeof data.finalPrice === 'number'
                ? data.finalPrice
                : originalPrice;

            const discountAmount =
              typeof data.discountAmount === 'number'
                ? data.discountAmount
                : Math.max(0, originalPrice - amountPaid);

            const isTest = data.isTest === true || isLikelyTestSale({ ...data, id });

            const resolvedRecord: SaleRecord = {
              id,
              accessId: data.accessId || id,
              courseId: data.courseId || matchingCourse?.id || '',
              courseTitle: data.courseTitle || (language === 'bn' ? matchingCourse?.titleBn : matchingCourse?.title) || matchingCourse?.title || 'Course',
              courseTitleBn: data.courseTitleBn || matchingCourse?.titleBn || data.courseTitle || 'কোর্স',
              courseCategory: data.courseCategory || matchingCourse?.category || 'general',
              studentId: data.studentId || matchingStudent?.accountNumber || 'NX-000000',
              studentUid: data.studentUid || matchingStudent?.uid || matchingStudent?.id || '',
              studentName: data.studentName || matchingStudent?.name || 'Student',
              studentEmail: data.studentEmail || matchingStudent?.email || '',
              studentPhoto: data.studentPhoto || matchingStudent?.photoURL || matchingStudent?.avatarUrl || '',
              grantedBy: data.grantedBy || data.confirmedBy || '',
              grantedByUid: data.grantedByUid || '',
              grantedByEmail: data.grantedByEmail || '',
              grantedByName: data.grantedByName || data.confirmedByName || '',
              confirmedBy: data.confirmedBy || '',
              confirmedByName: data.confirmedByName || '',
              originalPrice,
              discountAmount,
              finalPrice: amountPaid,
              amountPaid,
              couponId: data.couponId || null,
              couponCode: data.couponCode || null,
              discountPercentage: typeof data.discountPercentage === 'number' ? data.discountPercentage : 0,
              paymentStatus: data.paymentStatus || (amountPaid > 0 ? 'paid' : 'free'),
              paymentMethod: data.paymentMethod || (isTest ? 'Test Mode' : 'Online / Bkash'),
              saleType: data.saleType || (isTest ? 'test' : amountPaid > 0 ? 'paid' : 'manual'),
              isTest,
              notes: data.notes || '',
              date: data.date || (data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt) || new Date().toISOString(),
              createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : data.createdAt || new Date().toISOString(),
              updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : data.updatedAt || new Date().toISOString(),
            };

            if (!isSuperAdmin) {
              const recUid = resolvedRecord.grantedByUid || '';
              const recEmail = normalizeEmail(resolvedRecord.grantedByEmail || resolvedRecord.grantedBy || resolvedRecord.confirmedBy);
              const ownsByUid = effectiveAdminUid && recUid ? recUid === effectiveAdminUid : false;
              const ownsByEmail = !recUid && effectiveAdminEmail && recEmail ? recEmail === effectiveAdminEmail : false;
              if (!ownsByUid && !ownsByEmail) return;
            }

            list.push(resolvedRecord);
          });

          // Sort records
          list.sort((a, b) => {
            const timeA = new Date(a.date || a.createdAt || 0).getTime();
            const timeB = new Date(b.date || b.createdAt || 0).getTime();
            return timeB - timeA;
          });

          setSalesRecords(list);
          setIsLoading(false);
        },
        (err) => {
          console.warn('[Firestore Sales Listener Notice]:', err);
          setIsLoading(false);
        }
      );

      return () => unsubscribe();
    } catch (err) {
      console.error('[AdminSalesManagerTab setup error]:', err);
      setIsLoading(false);
    }
  }, [studentMap, courseMap, language, isSuperAdmin, effectiveAdminUid]);

  // If a sale is marked as test, default removeAccessWithSale to true
  useEffect(() => {
    if (saleToDelete) {
      setRemoveAccessWithSale(Boolean(saleToDelete.isTest || saleToDelete.saleType === 'test'));
    }
  }, [saleToDelete]);

  const isConfirmedPaidSale = (sale: SaleRecord): boolean => {
    const isTest = Boolean(sale.isTest || sale.saleType === 'test');
    if (isTest) return false;
    const status = String(sale.paymentStatus || '').toLowerCase().trim();
    if (['pending', 'failed', 'refunded', 'cancelled', 'canceled', 'free', 'unpaid'].includes(status)) return false;
    const amt = typeof sale.amountPaid === 'number' ? sale.amountPaid : sale.finalPrice || 0;
    if (amt <= 0) return false;
    if (status && !['paid', 'completed', 'confirmed', 'success', 'succeeded'].includes(status)) return false;
    return true;
  };

  // Core Financial Metric Calculations (confirmed paid sales only; free grants excluded from revenue)
  const { totalRevenue, totalPaidSalesCount, totalTestSalesCount, totalDiscountsGranted, totalValidSalesCount } = useMemo(() => {
    let rev = 0;
    let paidCount = 0;
    let testCount = 0;
    let totalDisc = 0;
    let validCount = 0;

    salesRecords.forEach((sale) => {
      const isTest = Boolean(sale.isTest || sale.saleType === 'test');
      const amt = typeof sale.amountPaid === 'number' ? sale.amountPaid : sale.finalPrice || 0;

      if (isTest) {
        testCount += 1;
      } else {
        validCount += 1;
        if (isConfirmedPaidSale(sale)) {
          rev += amt;
          paidCount += 1;
        }
      }

      if (!isTest && typeof sale.discountAmount === 'number' && sale.discountAmount > 0 && isConfirmedPaidSale(sale)) {
        totalDisc += sale.discountAmount;
      }
    });

    return {
      totalRevenue: rev,
      totalPaidSalesCount: paidCount,
      totalTestSalesCount: testCount,
      totalDiscountsGranted: totalDisc,
      totalValidSalesCount: validCount,
    };
  }, [salesRecords]);

  // Super Admin: Per-admin confirmed revenue summary
  const adminRevenueRows = useMemo(() => {
    if (!isSuperAdmin) return [];
    const map = new Map<string, { key: string; name: string; email: string; revenue: number; paidCount: number; freeCount: number }>();

    salesRecords.forEach((sale) => {
      if (sale.isTest || sale.saleType === 'test') return;
      const email = normalizeEmail(sale.grantedByEmail || sale.grantedBy || sale.confirmedBy);
      const key = sale.grantedByUid || email || 'direct';
      const name = sale.grantedByName || sale.confirmedByName || sale.grantedByEmail || sale.grantedBy || (language === 'bn' ? 'সরাসরি / সিস্টেম' : 'Direct / System');
      if (!map.has(key)) {
        map.set(key, { key, name, email, revenue: 0, paidCount: 0, freeCount: 0 });
      }
      const entry = map.get(key)!;
      const amt = typeof sale.amountPaid === 'number' ? sale.amountPaid : sale.finalPrice || 0;
      if (isConfirmedPaidSale(sale)) {
        entry.revenue += amt;
        entry.paidCount += 1;
      } else {
        entry.freeCount += 1;
      }
    });

    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue || b.paidCount - a.paidCount);
  }, [isSuperAdmin, salesRecords, language]);

  // Filtered & Sorted Sales Records
  const displayedSales = useMemo(() => {
    return salesRecords
      .filter((sale) => {
        // Search filter
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const matchStudent = (sale.studentName || '').toLowerCase().includes(q);
          const matchEmail = (sale.studentEmail || '').toLowerCase().includes(q);
          const matchId = (sale.studentId || '').toLowerCase().includes(q);
          const matchCourse = (sale.courseTitle || '').toLowerCase().includes(q) || (sale.courseTitleBn || '').toLowerCase().includes(q);
          const matchCoupon = (sale.couponCode || '').toLowerCase().includes(q);
          const matchNotes = (sale.notes || '').toLowerCase().includes(q);

          if (!matchStudent && !matchEmail && !matchId && !matchCourse && !matchCoupon && !matchNotes) {
            return false;
          }
        }

        // Category filter
        if (selectedCourseFilter !== 'all' && sale.courseId !== selectedCourseFilter) {
          return false;
        }

        // Tab filter
        const isTest = Boolean(sale.isTest || sale.saleType === 'test');
        const amt = typeof sale.amountPaid === 'number' ? sale.amountPaid : 0;

        if (selectedFilter === 'test') {
          return isTest;
        }
        if (selectedFilter === 'paid') {
          return isConfirmedPaidSale(sale);
        }
        if (selectedFilter === 'manual') {
          return !isTest && !isConfirmedPaidSale(sale);
        }

        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'newest') {
          return new Date(b.date || b.createdAt || 0).getTime() - new Date(a.date || a.createdAt || 0).getTime();
        }
        if (sortBy === 'oldest') {
          return new Date(a.date || a.createdAt || 0).getTime() - new Date(b.date || b.createdAt || 0).getTime();
        }
        if (sortBy === 'amount_desc') {
          return (b.amountPaid || 0) - (a.amountPaid || 0);
        }
        if (sortBy === 'amount_asc') {
          return (a.amountPaid || 0) - (b.amountPaid || 0);
        }
        return 0;
      });
  }, [salesRecords, searchQuery, selectedFilter, selectedCourseFilter, sortBy]);

  // Robust Deletion Handler
  // Fulfills Requirements 5, 6, 7, 8, 9, 14
  const handleExecuteDeleteSale = async () => {
    if (!saleToDelete) return;
    setIsDeleting(true);

    const saleId = saleToDelete.id;
    const studentUid = saleToDelete.studentUid;
    const courseId = saleToDelete.courseId;
    const studentId = saleToDelete.studentId;

    console.log('[Firestore] Initiating Safe Delete for Sale:', {
      saleId,
      studentUid,
      courseId,
      removeAccess: removeAccessWithSale,
    });

    try {
      // 1. Delete actual Firestore sales record /sales/{saleId}
      const saleDocRef = doc(db, 'sales', saleId);
      await deleteDoc(saleDocRef);
      console.log('[Firestore] Deleted sales document:', saleDocRef.path);

      // 2. If user chose to "Remove Access + Delete Sale", clean up course access & enrollment
      if (removeAccessWithSale && courseId) {
        // A. Remove/Revoke from courseAccess collection
        try {
          if (saleToDelete.accessId) {
            await deleteDoc(doc(db, 'courseAccess', saleToDelete.accessId));
          }
          // Also query any courseAccess docs owned by caller (or any for super_admin) matching this student & course
          if (studentUid) {
            const accQ = isSuperAdmin
              ? query(
                  collection(db, 'courseAccess'),
                  where('studentUid', '==', studentUid),
                  where('courseId', '==', courseId)
                )
              : query(
                  collection(db, 'courseAccess'),
                  where('studentUid', '==', studentUid),
                  where('courseId', '==', courseId),
                  where('grantedByUid', '==', effectiveAdminUid)
                );
            const accSnaps = await getDocs(accQ);
            for (const aDoc of accSnaps.docs) {
              await deleteDoc(aDoc.ref);
            }
          }
        } catch (accErr) {
          console.warn('[Firestore] courseAccess cleanup notice:', accErr);
        }

        // B. Remove/Revoke from enrollments collection
        try {
          if (saleToDelete.accessId) {
            await deleteDoc(doc(db, 'enrollments', saleToDelete.accessId));
          }
          if (studentUid) {
            const enrQ = isSuperAdmin
              ? query(
                  collection(db, 'enrollments'),
                  where('studentUid', '==', studentUid),
                  where('courseId', '==', courseId)
                )
              : query(
                  collection(db, 'enrollments'),
                  where('studentUid', '==', studentUid),
                  where('courseId', '==', courseId),
                  where('grantedByUid', '==', effectiveAdminUid)
                );
            const enrSnaps = await getDocs(enrQ);
            for (const eDoc of enrSnaps.docs) {
              await deleteDoc(eDoc.ref);
            }
          }
        } catch (enrErr) {
          console.warn('[Firestore] enrollments cleanup notice:', enrErr);
        }

        // C. Update users/{studentUid}.enrolledCourseIds array to remove courseId
        // CRITICAL: DOES NOT DELETE THE USER ACCOUNT
        try {
          if (studentUid) {
            const userRef = doc(db, 'users', studentUid);
            const userSnap = await getDoc(userRef);
            if (userSnap.exists()) {
              const currentEnrolled: string[] = userSnap.data()?.enrolledCourseIds || [];
              const updated = currentEnrolled.filter((c) => c !== courseId);
              await updateDoc(userRef, {
                enrolledCourseIds: updated,
                updatedAt: serverTimestamp(),
              });
              console.log('[Firestore] Updated student enrolledCourseIds:', updated);
            }
          }
        } catch (userErr) {
          console.warn('[Firestore] user enrolledCourseIds cleanup notice:', userErr);
        }

        // Synchronize course document's aggregate enrolledCount
        try {
          await syncCourseEnrolledCount(courseId, -1);
        } catch (syncErr) {
          console.warn('[handleConfirmDeleteSale] syncCourseEnrolledCount notice:', syncErr);
        }

        // D. Clean up associated referral and commission records if created for this sale
        try {
          const refQ = query(collection(db, 'referrals'), where('orderId', '==', saleId));
          const refSnaps = await getDocs(refQ);
          for (const rDoc of refSnaps.docs) {
            const rData = rDoc.data();
            if (rData.referrerId && typeof rData.commissionAmount === 'number' && rData.commissionAmount > 0) {
              try {
                const refUserRef = doc(db, 'users', rData.referrerId);
                await runTransaction(db, async (txn) => {
                  const uSnap = await txn.get(refUserRef);
                  if (uSnap.exists()) {
                    const uData = uSnap.data();
                    const curBal = typeof uData.walletBalance === 'number' ? uData.walletBalance : 0;
                    const curEarned = typeof uData.totalCommissionEarned === 'number' ? uData.totalCommissionEarned : 0;
                    const curCount = typeof uData.referralCount === 'number' ? uData.referralCount : 0;
                    txn.update(refUserRef, {
                      walletBalance: Math.max(0, curBal - rData.commissionAmount),
                      totalCommissionEarned: Math.max(0, curEarned - rData.commissionAmount),
                      referralCount: Math.max(0, curCount - 1),
                      updatedAt: serverTimestamp(),
                    });
                  }
                });
              } catch (wErr) {
                console.warn('[Firestore] error reverting referrer wallet on sale deletion:', wErr);
              }
            }
            await deleteDoc(rDoc.ref);
            try {
              await deleteDoc(doc(db, 'walletTransactions', `tx_comm_${rDoc.id}`));
            } catch {}
          }
        } catch (refCleanErr) {
          console.warn('[Firestore] referral cleanup notice:', refCleanErr);
        }
      }

      // 3. Immediately update local state so UI & Revenue recalculate instantly
      setSalesRecords((prev) => prev.filter((s) => s.id !== saleId));

      if (onSaleDeleted) {
        onSaleDeleted(saleId);
      }

      showToast(t('deleteSaleSuccessToast'), 'success');
      setSaleToDelete(null);
    } catch (err: any) {
      console.error('[Firestore] Error deleting sales record:', err);
      showToast(err?.message || t('deleteSaleFailedToast'), 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // Toggle Test status on a sale record
  const handleToggleTestStatus = async (sale: SaleRecord) => {
    const nextIsTest = !sale.isTest;
    try {
      await updateDoc(doc(db, 'sales', sale.id), {
        isTest: nextIsTest,
        saleType: nextIsTest ? 'test' : sale.amountPaid && sale.amountPaid > 0 ? 'paid' : 'manual',
        updatedAt: serverTimestamp(),
      });
      setSalesRecords((prev) =>
        prev.map((s) =>
          s.id === sale.id
            ? { ...s, isTest: nextIsTest, saleType: nextIsTest ? 'test' : (s.amountPaid || 0) > 0 ? 'paid' : 'manual' }
            : s
        )
      );
      showToast(
        nextIsTest ? 'রেকর্ডটি টেস্ট সেল হিসেবে চিহ্নিত করা হয়েছে' : 'রেকর্ডটি আসল বিক্রয় হিসেবে চিহ্নিত করা হয়েছে',
        'info'
      );
    } catch (err: any) {
      showToast('স্ট্যাটাস পরিবর্তন ব্যর্থ হয়েছে', 'error');
    }
  };

  // Create a simulated Test Sale (useful for testing deletion flow)
  const handleCreateTestSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testCourseId) {
      showToast('অনুগ্রহ করে একটি কোর্স নির্বাচন করুন', 'error');
      return;
    }

    setIsCreatingTest(true);
    try {
      const matchingCourse = courses.find((c) => c.id === testCourseId);
      const targetStudent =
        students.find((s) => s.uid === testStudentId || s.accountNumber === testStudentId || s.email === testStudentId) ||
        students[0] ||
        currentUser;

      const matchingPricing = matchingCourse ? resolveCoursePricing(matchingCourse) : null;
      const numOriginal = Number(testOriginalPrice) || matchingPricing?.originalPrice || 1500;
      const numPaid =
        testAmount !== '' && Number.isFinite(Number(testAmount))
          ? Number(testAmount)
          : (matchingPricing ? matchingPricing.effectivePrice : 1200);
      const numDiscount = Math.max(0, numOriginal - numPaid);

      const testSaleId = `test_sale_${Date.now()}`;
      const nowIso = new Date().toISOString();

      const newTestSale = buildSafeSaleRecord({
        id: testSaleId,
        accessId: testSaleId,
        courseId: testCourseId,
        courseTitle: matchingCourse?.title || 'Test Course',
        courseTitleBn: matchingCourse?.titleBn || matchingCourse?.title || 'টেস্ট কোর্স',
        courseCategory: matchingCourse?.category || 'general',
        studentId: targetStudent?.accountNumber || 'NX-999999',
        studentUid: targetStudent?.uid || targetStudent?.id || 'test_uid',
        studentName: targetStudent?.name || 'Test Student',
        studentEmail: targetStudent?.email || 'test.student@example.com',
        studentPhoto: targetStudent?.photoURL || targetStudent?.avatarUrl || '',
        originalPrice: numOriginal,
        discountAmount: numDiscount,
        finalPrice: numPaid,
        amountPaid: numPaid,
        couponId: testCouponCode ? 'test_coupon_id' : null,
        couponCode: testCouponCode ? testCouponCode.toUpperCase().trim() : null,
        discountPercentage: numOriginal > 0 ? Math.round((numDiscount / numOriginal) * 100) : 0,
        paymentStatus: 'paid',
        paymentMethod: 'Test Simulation',
        saleType: 'test',
        isTest: true,
        notes: testNotes || 'Simulated test sale',
        grantedBy: effectiveAdminEmail || effectiveAdminName || 'Admin Test Simulator',
        grantedByUid: effectiveAdminUid,
        grantedByEmail: effectiveAdminEmail,
        grantedByName: effectiveAdminName,
        confirmedBy: effectiveAdminEmail || effectiveAdminName || 'Admin Test Simulator',
        confirmedByName: effectiveAdminName,
        date: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      // Write to Firestore /sales/{testSaleId}
      await setDoc(doc(db, 'sales', testSaleId), {
        ...newTestSale,
        grantedByUid: effectiveAdminUid,
        grantedByEmail: effectiveAdminEmail,
        grantedByName: effectiveAdminName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Also create matching courseAccess entry so "Remove Access + Delete Sale" can be tested
      await setDoc(doc(db, 'courseAccess', testSaleId), {
        id: testSaleId,
        studentUid: targetStudent?.uid || 'test_uid',
        studentId: targetStudent?.accountNumber || 'NX-999999',
        studentName: targetStudent?.name || 'Test Student',
        studentEmail: targetStudent?.email || 'test.student@example.com',
        courseId: testCourseId,
        courseTitle: matchingCourse?.title || 'Test Course',
        courseTitleBn: matchingCourse?.titleBn || 'টেস্ট কোর্স',
        status: 'active',
        accessType: 'purchase',
        paymentStatus: 'paid',
        amountPaid: numPaid,
        grantedBy: effectiveAdminEmail || 'Admin Test Simulator',
        grantedByUid: effectiveAdminUid,
        grantedByEmail: effectiveAdminEmail,
        grantedByName: effectiveAdminName,
        grantedAt: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Add to student's enrolledCourseIds if studentUid exists
      if (targetStudent?.uid) {
        try {
          const uDocRef = doc(db, 'users', targetStudent.uid);
          const uSnap = await getDoc(uDocRef);
          if (uSnap.exists()) {
            const currentEnrolled: string[] = uSnap.data()?.enrolledCourseIds || [];
            if (!currentEnrolled.includes(testCourseId)) {
              await updateDoc(uDocRef, {
                enrolledCourseIds: [...currentEnrolled, testCourseId],
                updatedAt: serverTimestamp(),
              });
            }
          }
        } catch {}
      }

      // If a referral code was entered in the coupon field or pending on student, process commission
      const effectiveReferralCode = testCouponCode || targetStudent?.pendingReferralCode || targetStudent?.referredByCode;
      if (effectiveReferralCode && numPaid > 0 && targetStudent?.uid) {
        processOrderReferralCommission({
          id: testSaleId,
          studentUid: targetStudent.uid,
          studentName: targetStudent.name,
          studentEmail: targetStudent.email,
          studentAccountNumber: targetStudent.accountNumber,
          courseId: testCourseId,
          courseTitle: matchingCourse?.title || 'Test Course',
          amountPaid: numPaid,
          originalPrice: numOriginal,
          adminId: matchingCourse?.adminId,
          referralCode: effectiveReferralCode,
          paymentStatus: 'paid',
          enrollmentStatus: 'active',
        }).catch((refErr) => console.warn('[Test sale referral trigger notice]:', refErr));
      }

      setSalesRecords((prev) => [newTestSale, ...prev.filter((s) => s.id !== testSaleId)]);
      showToast('টেস্ট সেল সফলভাবে তৈরি করা হয়েছে! আপনি এখন এটি মুছে পরীক্ষা করতে পারেন।', 'success');
      setIsCreateTestModalOpen(false);
      setSelectedFilter('test');
    } catch (err: any) {
      console.error('[Error creating test sale]:', err);
      showToast('টেস্ট সেল তৈরি ব্যর্থ হয়েছে', 'error');
    } finally {
      setIsCreatingTest(false);
    }
  };

  return (
    <div id="admin-sales-revenue-manager-tab" className="space-y-6">
      {/* Top Banner & Action Header */}
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-600 text-white flex items-center justify-center shadow-md flex-shrink-0">
              <DollarSign className="w-6 h-6" />
            </div>
            <div>
              <h2 className="nx-h2 text-[var(--text-heading)]">
                {isSuperAdmin ? t('salesManagementTitle') : language === 'bn' ? 'আমার সেলস ও রেভিনিউ' : 'My Sales & Revenue'}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {isSuperAdmin
                  ? t('salesManagementSubtitle')
                  : language === 'bn'
                  ? 'আপনার নিশ্চিতকৃত পেইড সেল ও ট্রানজাকশন হিস্ট্রি'
                  : 'Your confirmed paid sales and transaction history'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              onClick={() => {
                if (courses.length > 0) setTestCourseId(courses[0].id);
                if (students.length > 0) setTestStudentId(students[0].accountNumber);
                setIsCreateTestModalOpen(true);
              }}
              className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-tertiary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-95 transition-all cursor-pointer"
            >
              <FlaskConical className="w-4 h-4 text-amber-500 shrink-0" />
              <span>+ টেস্ট সেল তৈরি করুন</span>
            </button>
          </div>
        </div>
      </AnimatedView>

      {/* Financial Metric Cards Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Valid Gross Revenue */}
        <AnimatedView staggerIndex={0} className="h-full" glow="emerald" glowIntensity="subtle" glowSize="sm">
          <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-2 shadow-sm h-full">
            <div className="flex items-center justify-between gap-2 text-[var(--text-secondary)]">
              <span className="text-xs font-medium">
                {isSuperAdmin ? t('totalGrossRevenue') : language === 'bn' ? 'আমার মোট রেভিনিউ' : 'My Total Revenue'}
              </span>
              <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center shrink-0">
                <DollarSign className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl sm:text-2xl font-bold font-inter tabular-nums text-emerald-600 dark:text-emerald-400">
              ৳ {totalRevenue.toLocaleString()}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1 tabular-nums">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>{totalPaidSalesCount} {t('paidSalesCount')}</span>
            </div>
          </div>
        </AnimatedView>

        {/* Paid Sales Count */}
        <AnimatedView staggerIndex={1} className="h-full" glow="blue" glowIntensity="subtle" glowSize="sm">
          <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-2 shadow-sm h-full">
            <div className="flex items-center justify-between text-[var(--text-secondary)]">
              <span className="text-xs font-medium">{t('paidSalesCount')}</span>
              <div className="w-8 h-8 rounded-xl bg-blue-500/10 text-blue-600 flex items-center justify-center">
                <CreditCard className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl sm:text-2xl font-bold font-inter text-[var(--text-heading)]">
              {totalPaidSalesCount}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              {t('totalSalesRecords')}: {salesRecords.length}
            </div>
          </div>
        </AnimatedView>

        {/* Test Sales Detected */}
        <AnimatedView staggerIndex={2} className="h-full" glow="amber" glowIntensity="subtle" glowSize="sm">
          <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-2 shadow-sm h-full">
            <div className="flex items-center justify-between text-[var(--text-secondary)]">
              <span className="text-xs font-medium">{t('testSalesDetected')}</span>
              <div className="w-8 h-8 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
                <FlaskConical className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl sm:text-2xl font-bold font-inter text-amber-600 dark:text-amber-400">
              {totalTestSalesCount}
            </div>
            <div className="text-[11px] text-amber-600/80 dark:text-amber-400/80">
              {totalTestSalesCount > 0 ? 'অপসারণের জন্য প্রস্তুত' : 'কোন টেস্ট সেল নেই'}
            </div>
          </div>
        </AnimatedView>

        {/* Coupon Discounts Granted */}
        <AnimatedView staggerIndex={3} className="h-full" glow="purple" glowIntensity="subtle" glowSize="sm">
          <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-2 shadow-sm h-full">
            <div className="flex items-center justify-between gap-2 text-[var(--text-secondary)]">
              <span className="text-xs font-medium">কুপন ডিসকাউন্ট</span>
              <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-600 flex items-center justify-center shrink-0">
                <Tag className="w-4 h-4" />
              </div>
            </div>
            <div className="text-xl sm:text-2xl font-bold font-inter tabular-nums text-purple-600 dark:text-purple-400">
              ৳ {totalDiscountsGranted.toLocaleString()}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              প্রদত্ত মোট ছাড়
            </div>
          </div>
        </AnimatedView>
      </div>

      {/* Super Admin Only: Admin-wise Sales Revenue Breakdown */}
      {isSuperAdmin && adminRevenueRows.length > 0 && (
        <AnimatedView>
          <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-3.5 shadow-sm">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--border-color)]">
              <h3 className="nx-h3 text-[var(--text-heading)]">
                {language === 'bn' ? 'অ্যাডমিন-ভিত্তিক রেভিনিউ সারাংশ' : 'Admin-wise Revenue Summary'}
              </h3>
              <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                ৳ {totalRevenue.toLocaleString()}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {adminRevenueRows.map((row) => (
                <div
                  key={row.key}
                  className="p-3.5 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[var(--text-heading)] truncate">{row.name}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] tabular-nums mt-0.5">
                      {row.paidCount} {language === 'bn' ? 'পেইড' : 'paid'}
                      {row.freeCount > 0 ? ` · ${row.freeCount} ${language === 'bn' ? 'ফ্রি' : 'free'}` : ''}
                    </div>
                  </div>
                  <div className="text-sm font-bold font-inter tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                    ৳ {row.revenue.toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </AnimatedView>
      )}

      {/* Controls, Filters & Search Bar */}
      <AnimatedView>
        <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="শিক্ষার্থীর নাম, ইমেইল, স্টুডেন্ট আইডি (NX-000001), কোর্স বা কুপন কোড দিয়ে খুঁজুন..."
              className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Course Dropdown Filter */}
          <div className="flex items-center gap-2">
            <select
              value={selectedCourseFilter}
              onChange={(e) => setSelectedCourseFilter(e.target.value)}
              className="px-3 py-2.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 cursor-pointer"
            >
              <option value="all">সকল কোর্স (All Courses)</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {language === 'bn' ? (c.titleBn || c.title) : c.title}
                </option>
              ))}
            </select>

            {/* Sorting Dropdown */}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="px-3 py-2.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 cursor-pointer"
            >
              <option value="newest">সর্বশেষ তারিখ (Newest)</option>
              <option value="oldest">প্রাচীনতম (Oldest)</option>
              <option value="amount_desc">সর্বোচ্চ টাকা (Highest)</option>
              <option value="amount_asc">সর্বনিম্ন টাকা (Lowest)</option>
            </select>
          </div>
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            onClick={() => setSelectedFilter('all')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
              selectedFilter === 'all'
                ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            সকল ট্রানজাকশন ({salesRecords.length})
          </button>

          <button
            onClick={() => setSelectedFilter('test')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-all cursor-pointer ${
              selectedFilter === 'test'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-[var(--surface-secondary)] text-amber-600 dark:text-amber-400 hover:bg-amber-500/10'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>টেস্ট রেকর্ডস ({totalTestSalesCount})</span>
          </button>

          <button
            onClick={() => setSelectedFilter('paid')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-all cursor-pointer ${
              selectedFilter === 'paid'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-[var(--surface-secondary)] text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>পেইড বিক্রয় ({totalPaidSalesCount})</span>
          </button>

          <button
            onClick={() => setSelectedFilter('manual')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
              selectedFilter === 'manual'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-[var(--surface-secondary)] text-blue-600 dark:text-blue-400 hover:bg-blue-500/10'
            }`}
          >
            ম্যানুয়াল / ফ্রি গ্রান্ট
          </button>
        </div>
        </div>
      </AnimatedView>

      {/* Sales Records List Table */}
      <AnimatedView>
        <div className="rounded-3xl glass-panel border border-[var(--border-color)] overflow-hidden shadow-sm">
        <div className="p-4 sm:p-5 border-b border-[var(--border-color)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h3 className="nx-h3 text-[var(--text-heading)]">
              সেলস ও পেমেন্ট হিস্ট্রি
            </h3>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]">
              {displayedSales.length} টি রেকর্ড
            </span>
          </div>
          <span className="text-[11px] text-[var(--text-secondary)] hidden sm:inline-block">
            {t('onlySalesDeletedNote')}
          </span>
        </div>

        {isLoading ? (
          <div className="p-12 text-center text-xs text-[var(--text-muted)]">
            <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-[var(--brand-primary)]" />
            <span>সেলস ডাটা লোড হচ্ছে...</span>
          </div>
        ) : displayedSales.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-[var(--surface-secondary)] text-[var(--text-muted)] flex items-center justify-center mx-auto">
              <DollarSign className="w-6 h-6" />
            </div>
            <h4 className="text-sm font-bold text-[var(--text-heading)]">
              {t('noSalesFound')}
            </h4>
            <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
              {t('noSalesFoundDesc')}
            </p>
          </div>
        ) : (
          <>
          {/* Mobile Card List */}
          <div className="md:hidden divide-y divide-[var(--border-color)]">
            {displayedSales.map((sale) => {
              const isTest = Boolean(sale.isTest || sale.saleType === 'test');
              const isPaidConfirmed = isConfirmedPaidSale(sale);
              const amt = typeof sale.amountPaid === 'number' ? sale.amountPaid : sale.finalPrice || 0;
              return (
                <div
                  key={sale.id}
                  className={`p-4 space-y-2.5 ${isTest ? 'bg-amber-500/5 dark:bg-amber-500/10' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-[var(--text-heading)] break-words">
                        {sale.studentName}
                      </div>
                      <div className="text-[11px] font-mono text-[var(--brand-primary)] font-semibold mt-0.5">
                        {sale.studentId}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold font-inter tabular-nums text-sm text-[var(--text-heading)]">
                        ৳ {amt.toLocaleString()}
                      </div>
                      <div className={`text-[11px] font-semibold ${isTest ? 'text-amber-600 dark:text-amber-400' : isPaidConfirmed ? 'text-emerald-600 dark:text-emerald-400' : 'text-blue-600 dark:text-blue-400'}`}>
                        {isTest ? 'TEST' : isPaidConfirmed ? 'PAID' : (sale.paymentStatus || 'FREE').toUpperCase()}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs font-medium text-[var(--text-primary)] break-words">
                    {sale.courseTitle || 'Course'}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                    <span className="tabular-nums">
                      {new Date(sale.date || sale.createdAt || '').toLocaleDateString('bn-BD', {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })}
                      {isSuperAdmin && (sale.grantedByName || sale.confirmedByName || sale.grantedByEmail)
                        ? ` · ${sale.grantedByName || sale.confirmedByName || sale.grantedByEmail}`
                        : ''}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => handleToggleTestStatus(sale)}
                        className="p-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--surface-secondary)] text-[var(--text-muted)] hover:text-amber-500 cursor-pointer"
                        title={isTest ? 'আসল বিক্রয় হিসেবে চিহ্নিত করুন' : 'টেস্ট সেল হিসেবে চিহ্নিত করুন'}
                      >
                        <FlaskConical className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setSaleToDelete(sale)}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                        title="রেকর্ড মুছুন"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-[var(--surface-secondary)]/70 text-[var(--text-secondary)] border-b border-[var(--border-color)] font-semibold">
                  <th className="py-3 px-4">শিক্ষার্থী (Student & ID)</th>
                  <th className="py-3 px-4">কোর্স (Course)</th>
                  <th className="py-3 px-4">মূল্য ও ছাড়</th>
                  <th className="py-3 px-4">পরিশোধ (Paid)</th>
                  <th className="py-3 px-4">ধরণ (Type)</th>
                  {isSuperAdmin && (
                    <th className="py-3 px-4">প্রদানকারী (By)</th>
                  )}
                  <th className="py-3 px-4">তারিখ (Date)</th>
                  <th className="py-3 px-4 text-right">অ্যাকশন (Action)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {displayedSales.map((sale) => {
                  const isTest = Boolean(sale.isTest || sale.saleType === 'test');
                  const amt = typeof sale.amountPaid === 'number' ? sale.amountPaid : (sale.finalPrice || 0);

                  return (
                    <tr
                      key={sale.id}
                      className={`hover:bg-[var(--surface-secondary)]/50 transition-colors ${
                        isTest ? 'bg-amber-500/5 dark:bg-amber-500/10' : ''
                      }`}
                    >
                      {/* Student Info */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          {sale.studentPhoto ? (
                            <img
                              src={sale.studentPhoto}
                              alt={sale.studentName}
                              className="w-9 h-9 rounded-xl object-cover ring-1 ring-[var(--border-color)] flex-shrink-0"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center font-bold text-xs flex-shrink-0">
                              {sale.studentName?.charAt(0) || 'S'}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-[var(--text-heading)] truncate max-w-[160px]">
                              {sale.studentName}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[160px] font-mono">
                              {sale.studentEmail}
                            </div>
                            <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded text-[9.5px] font-mono font-bold bg-[var(--surface-secondary)] text-[var(--brand-primary)] border border-[var(--border-color)]">
                              {sale.studentId}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Course */}
                      <td className="py-3.5 px-4">
                        <div className="min-w-0 max-w-[180px]">
                          <div className="font-medium text-[var(--text-heading)] truncate">
                            {sale.courseTitle || 'Course'}
                          </div>
                          <span className="text-[11px] text-[var(--text-secondary)] uppercase">
                            {sale.courseCategory}
                          </span>
                        </div>
                      </td>

                      {/* Original Price & Discount */}
                      <td className="py-3.5 px-4">
                        <div className="space-y-0.5">
                          <div className="text-[var(--text-secondary)] line-through font-mono text-[11px]">
                            ৳ {sale.originalPrice?.toLocaleString()}
                          </div>
                          {sale.discountAmount > 0 ? (
                            <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                              <Tag className="w-3 h-3" />
                              <span>
                                -৳{sale.discountAmount} {sale.couponCode ? `(${sale.couponCode})` : ''}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[var(--text-muted)]">কোন ছাড় নেই</span>
                          )}
                        </div>
                      </td>

                      {/* Amount Paid */}
                      <td className="py-3.5 px-4">
                        <div className="font-bold font-inter text-sm text-[var(--text-heading)]">
                          ৳ {amt.toLocaleString()}
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                            isConfirmedPaidSale(sale) ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{sale.paymentStatus}</span>
                        </span>
                      </td>

                      {/* Sale Type / Test Indicator */}
                      <td className="py-3.5 px-4">
                        {isTest ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400">
                            <FlaskConical className="w-3 h-3" />
                            <span>TEST</span>
                          </span>
                        ) : isConfirmedPaidSale(sale) ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                            <CreditCard className="w-3 h-3" />
                            <span>PAID</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400">
                            <span>{(sale.paymentStatus || 'MANUAL').toUpperCase()}</span>
                          </span>
                        )}
                      </td>

                      {/* Granted By (Super Admin Only) */}
                      {isSuperAdmin && (
                        <td className="py-3.5 px-4 text-[11px] text-[var(--text-secondary)] max-w-[140px] truncate" title={sale.grantedByEmail || sale.grantedBy || sale.confirmedBy || ''}>
                          {sale.grantedByName || sale.confirmedByName || sale.grantedByEmail || sale.grantedBy || sale.confirmedBy || '—'}
                        </td>
                      )}

                      {/* Date */}
                      <td className="py-3.5 px-4 text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                        <div>
                          {new Date(sale.date || sale.createdAt || '').toLocaleDateString('bn-BD', {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })}
                        </div>
                        <div className="text-[9.5px] text-[var(--text-muted)] font-mono">
                          {new Date(sale.date || sale.createdAt || '').toLocaleTimeString('en-US', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Toggle Test Flag */}
                          <button
                            onClick={() => handleToggleTestStatus(sale)}
                            title={isTest ? 'আসল বিক্রয় হিসেবে চিহ্নিত করুন' : 'টেস্ট সেল হিসেবে চিহ্নিত করুন'}
                            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                              isTest
                                ? 'bg-amber-500/10 border-amber-500/30 text-amber-600'
                                : 'bg-[var(--surface-secondary)] border-[var(--border-color)] text-[var(--text-muted)] hover:text-amber-500'
                            }`}
                          >
                            <FlaskConical className="w-3.5 h-3.5" />
                          </button>

                          {/* Delete Action Button */}
                          {/* Requirement 3 & 4 */}
                          {isTest ? (
                            <button
                              onClick={() => setSaleToDelete(sale)}
                              className="px-2.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-all active:scale-95"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">{t('deleteTestSaleBtn')}</span>
                              <span className="sm:hidden">মুছুন</span>
                            </button>
                          ) : (
                            <button
                              onClick={() => setSaleToDelete(sale)}
                              className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl text-rose-500 hover:bg-rose-500/10 transition-colors text-xs font-medium flex items-center gap-1 cursor-pointer"
                              title="রেকর্ড মুছুন"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">{t('deleteSaleBtn')}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
        </div>
      </AnimatedView>

      {/* Delete Confirmation Modal */}
      {/* Fulfills Requirements 5, 7, 8, 9 */}
      {saleToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs overflow-hidden overscroll-none">
          <div className="w-full max-w-md bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl p-6 shadow-2xl space-y-5 max-h-[90dvh] overflow-y-auto overscroll-contain">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-rose-500/10 text-rose-600 flex items-center justify-center flex-shrink-0">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    {t('deleteSaleModalTitle')}
                  </h3>
                  <span className="text-[11px] text-[var(--text-muted)] font-mono">
                    ID: {saleToDelete.id}
                  </span>
                </div>
              </div>
              <button
                onClick={() => !isDeleting && setSaleToDelete(null)}
                disabled={isDeleting}
                className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Prompt Warning Text (Requirement 5) */}
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-600 dark:text-rose-400 space-y-1 font-medium">
              <p className="font-bold text-sm">
                "{t('deleteSaleWarningPrompt')}"
              </p>
              <p className="text-[11px] opacity-90">
                {t('deleteSaleWarningPromptBn')}
              </p>
            </div>

            {/* Sale Record Summary Details */}
            <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">শিক্ষার্থী (Student):</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {saleToDelete.studentName} ({saleToDelete.studentId})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">কোর্স (Course):</span>
                <span className="font-semibold text-[var(--text-primary)] truncate max-w-[200px]">
                  {saleToDelete.courseTitle}
                </span>
              </div>
              <div className="flex justify-between pt-1 border-t border-[var(--border-color)]">
                <span className="text-[var(--text-secondary)] font-bold">বাদ যাবে (Amount to remove):</span>
                <span className="font-bold font-inter text-rose-600 dark:text-rose-400 text-sm">
                  ৳ {saleToDelete.amountPaid?.toLocaleString()}
                </span>
              </div>
            </div>

            {/* Optional Course Access Removal (Requirement 8) */}
            <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1.5">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={removeAccessWithSale}
                  onChange={(e) => setRemoveAccessWithSale(e.target.checked)}
                  className="mt-0.5 rounded text-[var(--brand-primary)] focus:ring-[var(--brand-primary)] cursor-pointer"
                />
                <div className="text-xs">
                  <span className="font-semibold text-[var(--text-heading)] block">
                    {t('removeAccessAndSaleOption')}
                  </span>
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {t('removeAccessAndSaleDesc')}
                  </span>
                </div>
              </label>
            </div>

            {/* Safeguard Notice (Requirement 7 & 9) */}
            <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5 leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-emerald-500 flex-shrink-0" />
              <span>{t('studentAccountSafeNotice')}</span>
            </p>

            {/* Action Buttons */}
            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setSaleToDelete(null)}
                disabled={isDeleting}
                className="flex-1 py-2.5 px-4 rounded-xl btn-nexora-secondary text-xs font-semibold cursor-pointer"
              >
                {t('cancelBtn')}
              </button>
              <button
                type="button"
                onClick={handleExecuteDeleteSale}
                disabled={isDeleting}
                className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-xs font-bold shadow-md flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{t('confirmDelete')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Test Sale Modal */}
      {isCreateTestModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs overflow-hidden overscroll-none">
          <div className="w-full max-w-md bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl p-6 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
                  <FlaskConical className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    টেস্ট সেল তৈরি করুন
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    ডিলিট ও রেভিনিউ রিক্যালকুলেশন পরীক্ষা করার জন্য
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsCreateTestModalOpen(false)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTestSale} className="space-y-3.5 text-xs">
              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">
                  কোর্স নির্বাচন করুন:
                </label>
                <select
                  value={testCourseId}
                  onChange={(e) => setTestCourseId(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {language === 'bn' ? (c.titleBn || c.title) : c.title} ({(() => { const p = resolveCoursePricing(c); return p.isFree ? (language === 'bn' ? 'ফ্রি' : 'Free') : p.displayPrice; })()})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">
                  শিক্ষার্থী নির্বাচন / আইডি:
                </label>
                <select
                  value={testStudentId}
                  onChange={(e) => setTestStudentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                >
                  {students.map((s) => (
                    <option key={s.id} value={s.accountNumber}>
                      {s.name} ({s.accountNumber}) - {s.email}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">
                    মূল কোর্স ফি (৳):
                  </label>
                  <input
                    type="number"
                    value={testOriginalPrice}
                    onChange={(e) => setTestOriginalPrice(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] font-inter font-bold"
                  />
                </div>
                <div>
                  <label className="font-semibold text-[var(--text-primary)] block mb-1">
                    পরিশোধিত টাকা (৳):
                  </label>
                  <input
                    type="number"
                    value={testAmount}
                    onChange={(e) => setTestAmount(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] font-inter font-bold text-emerald-600"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">
                  টেস্ট কুপন কোড (ঐচ্ছিক):
                </label>
                <input
                  type="text"
                  value={testCouponCode}
                  onChange={(e) => setTestCouponCode(e.target.value.toUpperCase())}
                  placeholder="e.g. TEST20"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] uppercase font-mono"
                />
              </div>

              <div>
                <label className="font-semibold text-[var(--text-primary)] block mb-1">
                  নোট (Notes):
                </label>
                <input
                  type="text"
                  value={testNotes}
                  onChange={(e) => setTestNotes(e.target.value)}
                  placeholder="Test note"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateTestModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl btn-nexora-secondary font-semibold"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={isCreatingTest}
                  className="flex-1 py-2.5 rounded-xl btn-nexora-primary font-semibold flex items-center justify-center gap-1.5"
                >
                  {isCreatingTest ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>তৈরি করুন</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
