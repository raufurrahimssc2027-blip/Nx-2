import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Course, CourseAccessItem, LiveClassItem, UserProfile, CourseCategory, SaleRecord, AdminRecord } from '../../types';
import { FirebaseDataHealthCard } from '../../components/admin/FirebaseDataHealthCard';
import { FirebaseQuotaCard } from '../../components/admin/FirebaseQuotaCard';
import { AnimatedView } from '../../components/common/AnimatedView';
import { isAdminProfile, normalizeEmail, SOLE_SUPER_ADMIN_EMAIL } from '../../lib/studentIdentity';
import { resolveCoursePricing } from '../../lib/coursePricing';
import {
  Users,
  GraduationCap,
  BookOpen,
  DollarSign,
  TrendingUp,
  Award,
  Radio,
  Calendar,
  Clock,
  Sparkles,
  ArrowUpRight,
  Receipt,
  Layers,
  CheckCircle2,
  Filter,
  Search,
  Tag,
  CreditCard,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  AreaChart,
  Area,
  CartesianGrid,
  Cell,
} from 'recharts';

interface AdminAnalyticsTabProps {
  students: UserProfile[];
  admins?: AdminRecord[];
  courses: Course[];
  accessRecords: CourseAccessItem[];
  liveClasses: LiveClassItem[];
  categories?: CourseCategory[];
  salesRecords?: SaleRecord[];
  isLoading?: boolean;
  isSuperAdmin?: boolean;
  adminUid?: string;
  adminEmail?: string;
  onSelectStudent: (student: UserProfile) => void;
  onSelectCourse: (course: Course) => void;
}

const PRIMARY_SUPER_ADMIN_EMAILS = [
  SOLE_SUPER_ADMIN_EMAIL,
];

const BAR_COLORS = [
  '#3b82f6', // Blue
  '#8b5cf6', // Purple
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#ec4899', // Pink
  '#06b6d4', // Cyan
  '#6366f1', // Indigo
  '#14b8a6', // Teal
];

export const AdminAnalyticsTab: React.FC<AdminAnalyticsTabProps> = ({
  students,
  admins,
  courses,
  accessRecords,
  liveClasses,
  categories = [],
  salesRecords,
  isLoading = false,
  isSuperAdmin = false,
  adminUid = '',
  adminEmail = '',
  onSelectStudent,
  onSelectCourse,
}) => {
  const { language, t } = useLanguage();
  const normAdminEmail = normalizeEmail(adminEmail);
  const [salesCategoryFilter, setSalesCategoryFilter] = useState<string>('all');
  const [salesTypeFilter, setSalesTypeFilter] = useState<'all' | 'purchase' | 'admin_granted'>('all');
  const [salesSearchQuery, setSalesSearchQuery] = useState('');

  // Course map for rapid metadata lookup
  const courseMap = useMemo(() => {
    const map = new Map<string, Course>();
    courses.forEach((c) => map.set(c.id, c));
    return map;
  }, [courses]);

  // Admin Identifiers Set (to strictly exclude Admins and all their linked alias UIDs from Student analytics)
  const adminSet = useMemo(() => {
    const emails = new Set<string>(PRIMARY_SUPER_ADMIN_EMAILS.map((e) => normalizeEmail(e)));
    const uids = new Set<string>();

    if (admins && admins.length > 0) {
      admins.forEach((a) => {
        if (a.active === false) return;
        const email = normalizeEmail(a.email);
        if (email) emails.add(email);
        if (a.uid) uids.add(a.uid);
        if (a.id) uids.add(a.id);
      });
    }

    students.forEach((s) => {
      if (isAdminProfile(s, emails, uids)) {
        const email = normalizeEmail(s.email);
        if (email) emails.add(email);
        if (s.uid) uids.add(s.uid);
        if (s.id) uids.add(s.id);
        s.aliasUids?.forEach((aUid) => uids.add(aUid));
      }
    });

    return { emails, uids };
  }, [admins, students]);

  // Registered Students: Canonical non-admin user profiles produced by reconcileCanonicalStudents
  // (deduplicated strictly by canonical UID so unverified collisions remain separated instead of blindly suppressed by email)
  const registeredStudents = useMemo(() => {
    const seen = new Set<string>();
    const list: UserProfile[] = [];

    students.forEach((s) => {
      const uid = s.uid || s.id || s.accountNumber;
      const hasAdminAlias = s.aliasUids?.some((aUid) => adminSet.uids.has(aUid)) ?? false;
      const isAdmin = isAdminProfile(s, adminSet.emails, adminSet.uids) || hasAdminAlias;

      if (!isAdmin && uid && !seen.has(uid)) {
        seen.add(uid);
        list.push(s);
      }
    });

    return list;
  }, [students, adminSet]);

  // Defensive ownership filter for Normal Admin
  const isOwnedRecord = (rec: { grantedByUid?: string; grantedByEmail?: string; grantedBy?: string; confirmedBy?: string }): boolean => {
    if (isSuperAdmin) return true;
    if (adminUid && rec.grantedByUid) return rec.grantedByUid === adminUid;
    const recEmail = normalizeEmail(rec.grantedByEmail || rec.grantedBy || rec.confirmedBy);
    if (normAdminEmail && recEmail) return recEmail === normAdminEmail;
    return false;
  };

  const scopedAccessRecords = useMemo(
    () => (isSuperAdmin ? accessRecords : accessRecords.filter((a) => isOwnedRecord(a))),
    [accessRecords, isSuperAdmin, adminUid, normAdminEmail]
  );

  // Non-revoked active access records
  const nonRevokedRecords = useMemo(
    () => scopedAccessRecords.filter((a) => a.status !== 'revoked'),
    [scopedAccessRecords]
  );

  const activeAccessRecords = useMemo(
    () => scopedAccessRecords.filter((a) => a.status === 'active'),
    [scopedAccessRecords]
  );

  // Active student keys from courseAccess records
  const activeStudentKeys = useMemo(() => {
    const set = new Set<string>();
    activeAccessRecords.forEach((a) => {
      if (a.studentUid) set.add(a.studentUid);
      if ((a as any).userId) set.add((a as any).userId);
      if (a.studentId) set.add(a.studentId);
      const email = normalizeEmail(a.studentEmail);
      if (email) set.add(email);
    });
    return set;
  }, [activeAccessRecords]);

  // Active Students: Super Admin platform metric only
  const activeStudents = useMemo(() => {
    if (!isSuperAdmin) return [];
    return registeredStudents.filter((s) => {
      const email = normalizeEmail(s.email);
      const uid = s.uid || s.id;
      const accountNo = s.accountNumber;
      const aliasMatched = s.aliasUids?.some((aUid) => activeStudentKeys.has(aUid)) ?? false;
      const hasActiveRecord =
        aliasMatched ||
        (uid && activeStudentKeys.has(uid)) ||
        (accountNo && activeStudentKeys.has(accountNo)) ||
        (email && activeStudentKeys.has(email)) ||
        (Array.isArray(s.enrolledCourseIds) && s.enrolledCourseIds.length > 0);

      const isNotBlocked = (s as any).status !== 'blocked' && (s as any).status !== 'inactive';
      return hasActiveRecord && isNotBlocked;
    });
  }, [registeredStudents, activeStudentKeys, isSuperAdmin]);

  // Strict check for confirmed/completed paid sale (excludes test, free, manual zero-paid, pending, failed, refunded, cancelled)
  const isConfirmedPaidSale = (s: SaleRecord): boolean => {
    if (s.isTest || s.saleType === 'test') return false;
    const status = String(s.paymentStatus || '').toLowerCase().trim();
    if (['pending', 'failed', 'refunded', 'cancelled', 'canceled', 'free', 'unpaid'].includes(status)) return false;
    const amt = typeof s.amountPaid === 'number' ? s.amountPaid : Number(s.finalPrice) || 0;
    if (amt <= 0) return false;
    if (status && !['paid', 'completed', 'confirmed', 'success', 'succeeded'].includes(status)) return false;
    return true;
  };

  // Strict check for confirmed paid access record fallback
  const isConfirmedPaidAccess = (a: CourseAccessItem): boolean => {
    if (a.status === 'revoked') return false;
    const status = String((a as any).paymentStatus || '').toLowerCase().trim();
    if (['pending', 'failed', 'refunded', 'cancelled', 'canceled', 'free', 'unpaid'].includes(status)) return false;
    const amt = typeof a.amountPaid === 'number' ? a.amountPaid : Number(a.enrollmentAmount) || 0;
    if (amt <= 0) return false;
    if (a.accessType !== 'purchase' && status === 'free') return false;
    return true;
  };

  // Scoped valid sales records (confirmed paid only, excluding test/failed/refunded/pending/free)
  const validSalesRecords = useMemo(() => {
    if (!salesRecords) return null;
    return salesRecords.filter((s) => isOwnedRecord(s) && isConfirmedPaidSale(s));
  }, [salesRecords, isSuperAdmin, adminUid, normAdminEmail]);

  // Core metrics
  const totalStudents = activeStudents.length;
  const activeStudentsCount = activeStudents.length;
  const totalRegisteredUsers = isSuperAdmin ? registeredStudents.length : 0;
  const totalCourses = courses.length;
  const totalCourseEnrollments = isSuperAdmin ? activeAccessRecords.length : 0;

  // Total Revenue: SUM of actual confirmed paid amounts only. Free grants are never included.
  const totalRevenue = useMemo(() => {
    if (validSalesRecords !== null) {
      return validSalesRecords.reduce((sum, item) => {
        const amt = typeof item.amountPaid === 'number' ? item.amountPaid : Number(item.finalPrice) || 0;
        return sum + Math.max(0, amt);
      }, 0);
    }
    return nonRevokedRecords.reduce((sum, item) => {
      if (!isConfirmedPaidAccess(item)) return sum;
      const amount = typeof item.amountPaid === 'number' ? item.amountPaid : Number(item.enrollmentAmount) || 0;
      return sum + Math.max(0, amount);
    }, 0);
  }, [validSalesRecords, nonRevokedRecords]);

  // Paid Sales: confirmed paid orders only
  const paidSales = useMemo(() => {
    if (validSalesRecords !== null) return validSalesRecords.length;
    return nonRevokedRecords.filter((a) => isConfirmedPaidAccess(a)).length;
  }, [validSalesRecords, nonRevokedRecords]);

  // Free / Manual Grants: kept strictly separate from paid sales & revenue
  const freeGrants = useMemo(() => {
    return activeAccessRecords.filter((a) => {
      const amount = typeof a.amountPaid === 'number' ? a.amountPaid : Number(a.enrollmentAmount) || 0;
      return a.accessType === 'admin_granted' || amount <= 0;
    }).length;
  }, [activeAccessRecords]);

  // Time-based calculations (Today, This Week, This Month)
  const { todayRevenue, todaySales, weekRevenue, weekSales, monthRevenue, monthSales } = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    let tRev = 0, tSale = 0;
    let wRev = 0, wSale = 0;
    let mRev = 0, mSale = 0;

    if (validSalesRecords !== null) {
      validSalesRecords.forEach((sale) => {
        const itemTime = sale.date || sale.createdAt ? new Date(sale.date || sale.createdAt || '').getTime() : new Date().getTime();
        const amount = typeof sale.amountPaid === 'number' ? sale.amountPaid : (Number(sale.finalPrice) || 0);
        const isPaidSale = amount > 0;

        if (itemTime >= startOfToday) {
          tRev += amount;
          if (isPaidSale) tSale += 1;
        }
        if (itemTime >= startOfWeek) {
          wRev += amount;
          if (isPaidSale) wSale += 1;
        }
        if (itemTime >= startOfMonth) {
          mRev += amount;
          if (isPaidSale) mSale += 1;
        }
      });
    } else {
      nonRevokedRecords.forEach((rec) => {
        if (!isConfirmedPaidAccess(rec)) return;
        const itemTime = rec.grantedAt ? new Date(rec.grantedAt).getTime() : 0;
        const amount = typeof rec.amountPaid === 'number' ? rec.amountPaid : Number(rec.enrollmentAmount) || 0;

        if (itemTime >= startOfToday) {
          tRev += amount;
          tSale += 1;
        }
        if (itemTime >= startOfWeek) {
          wRev += amount;
          wSale += 1;
        }
        if (itemTime >= startOfMonth) {
          mRev += amount;
          mSale += 1;
        }
      });
    }

    return {
      todayRevenue: tRev,
      todaySales: tSale,
      weekRevenue: wRev,
      weekSales: wSale,
      monthRevenue: mRev,
      monthSales: mSale,
    };
  }, [validSalesRecords, nonRevokedRecords]);

  // Course-wise metrics for charts and popular courses
  const courseAnalyticsData = useMemo(() => {
    return courses.map((course) => {
      const recordsForCourse = scopedAccessRecords.filter((r) => r.courseId === course.id);
      const activeForCourse = recordsForCourse.filter((r) => r.status === 'active');
      const salesForCourse = validSalesRecords !== null
        ? validSalesRecords.filter((s) => s.courseId === course.id)
        : null;

      const paidForCourse = salesForCourse !== null
        ? salesForCourse
        : activeForCourse.filter((r) => isConfirmedPaidAccess(r));

      const grantedForCourse = activeForCourse.filter((r) => {
        const amt = typeof r.amountPaid === 'number' ? r.amountPaid : Number(r.enrollmentAmount) || 0;
        return r.accessType === 'admin_granted' || amt <= 0;
      });

      const revenue = salesForCourse !== null
        ? salesForCourse.reduce((acc, curr) => {
            const amt = typeof curr.amountPaid === 'number' ? curr.amountPaid : Number(curr.finalPrice) || 0;
            return acc + Math.max(0, amt);
          }, 0)
        : recordsForCourse
            .filter((r) => isConfirmedPaidAccess(r))
            .reduce((acc, curr) => {
              const amt = typeof curr.amountPaid === 'number' ? curr.amountPaid : Number(curr.enrollmentAmount) || 0;
              return acc + Math.max(0, amt);
            }, 0);

      const courseTitle = language === 'bn' ? (course.titleBn || course.title) : (course.title || course.titleBn);
      const categoryLabel = language === 'bn' 
        ? (course.categoryLabelBn || course.category || 'কোর্স') 
        : (course.categoryLabelEn || course.category || 'Course');

      const fromAccess = activeForCourse.length;
      const fromCourse = typeof course.enrolledCount === 'number' ? course.enrolledCount : 0;
      const real = isSuperAdmin ? Math.max(fromAccess, fromCourse) : 0;

      return {
        id: course.id,
        title: courseTitle,
        shortTitle: courseTitle.length > 16 ? courseTitle.slice(0, 16) + '...' : courseTitle,
        category: course.category || 'general',
        categoryLabel,
        courseType: course.courseType || 'Standard',
        enrollments: real,
        paidCount: paidForCourse.length,
        grantedCount: grantedForCourse.length,
        revenue,
        price: resolveCoursePricing(course).effectivePrice,
      };
    }).sort((a, b) => b.revenue - a.revenue || b.paidCount - a.paidCount || (isSuperAdmin ? b.enrollments - a.enrollments : 0));
  }, [courses, scopedAccessRecords, validSalesRecords, language, isSuperAdmin]);

  // Super Admin: Per-admin confirmed paid revenue breakdown
  const adminRevenueBreakdown = useMemo(() => {
    if (!isSuperAdmin) return [];
    const map = new Map<string, { key: string; name: string; email: string; revenue: number; paidCount: number; grantsCount: number }>();

    const ensure = (key: string, name: string, email: string) => {
      if (!map.has(key)) {
        map.set(key, { key, name, email, revenue: 0, paidCount: 0, grantsCount: 0 });
      }
      return map.get(key)!;
    };

    if (admins && admins.length > 0) {
      admins.forEach((a) => {
        const key = a.uid || normalizeEmail(a.email) || a.id;
        if (!key) return;
        ensure(key, a.name || a.email || 'Admin', a.email || '');
      });
    }

    const paidSource = validSalesRecords !== null ? validSalesRecords : [];
    if (paidSource.length > 0) {
      paidSource.forEach((sale) => {
        const email = normalizeEmail(sale.grantedByEmail || sale.grantedBy || sale.confirmedBy);
        const key = sale.grantedByUid || email || 'direct';
        const name = sale.grantedByName || sale.confirmedByName || sale.grantedByEmail || sale.grantedBy || (language === 'bn' ? 'সরাসরি / সিস্টেম' : 'Direct / System');
        const entry = ensure(key, name, email);
        const amt = typeof sale.amountPaid === 'number' ? sale.amountPaid : Number(sale.finalPrice) || 0;
        entry.revenue += Math.max(0, amt);
        entry.paidCount += 1;
      });
    } else if (validSalesRecords === null) {
      nonRevokedRecords.forEach((rec) => {
        if (!isConfirmedPaidAccess(rec)) return;
        const email = normalizeEmail(rec.grantedByEmail || rec.grantedBy);
        const key = rec.grantedByUid || email || 'direct';
        const name = rec.grantedByName || rec.grantedByEmail || rec.grantedBy || (language === 'bn' ? 'সরাসরি / সিস্টেম' : 'Direct / System');
        const entry = ensure(key, name, email);
        const amt = typeof rec.amountPaid === 'number' ? rec.amountPaid : Number(rec.enrollmentAmount) || 0;
        entry.revenue += Math.max(0, amt);
        entry.paidCount += 1;
      });
    }

    activeAccessRecords.forEach((rec) => {
      const email = normalizeEmail(rec.grantedByEmail || rec.grantedBy);
      const key = rec.grantedByUid || email || 'direct';
      const name = rec.grantedByName || rec.grantedByEmail || rec.grantedBy || (language === 'bn' ? 'সরাসরি / সিস্টেম' : 'Direct / System');
      const entry = ensure(key, name, email);
      entry.grantsCount += 1;
    });

    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue || b.grantsCount - a.grantsCount);
  }, [isSuperAdmin, admins, validSalesRecords, nonRevokedRecords, activeAccessRecords, language]);

  // Most Popular Courses (Top 5)
  const popularCourses = useMemo(() => {
    return courseAnalyticsData.slice(0, 5);
  }, [courseAnalyticsData]);

  // Dynamic Category List for filtering
  const availableCategoryFilters = useMemo(() => {
    const catMap = new Map<string, { id: string; nameEn: string; nameBn: string }>();
    
    // Add from categories prop
    categories.forEach((cat) => {
      catMap.set(cat.slug || cat.id, {
        id: cat.slug || cat.id,
        nameEn: cat.nameEn || cat.nameBn,
        nameBn: cat.nameBn || cat.nameEn,
      });
    });

    // Also scan courses for any extra categories
    courses.forEach((c) => {
      if (c.category && !catMap.has(c.category)) {
        catMap.set(c.category, {
          id: c.category,
          nameEn: c.categoryLabelEn || c.category,
          nameBn: c.categoryLabelBn || c.category,
        });
      }
    });

    return Array.from(catMap.values());
  }, [categories, courses]);

  // Filtered Sales History
  const filteredSalesHistory = useMemo(() => {
    const q = salesSearchQuery.toLowerCase().trim();

    return [...nonRevokedRecords]
      .filter((rec) => {
        const matchingCourse = courseMap.get(rec.courseId);
        const recCategory = (rec.category || matchingCourse?.category || '').toLowerCase();

        if (salesCategoryFilter !== 'all' && recCategory !== salesCategoryFilter.toLowerCase()) {
          return false;
        }

        if (salesTypeFilter !== 'all' && rec.accessType !== salesTypeFilter) {
          return false;
        }

        if (!q) return true;

        const sId = (rec.studentId || '').toLowerCase();
        const sName = (rec.studentName || '').toLowerCase();
        const sEmail = (rec.studentEmail || '').toLowerCase();
        const cTitle = (rec.courseTitle || rec.courseName || '').toLowerCase();
        const cTitleBn = (rec.courseTitleBn || '').toLowerCase();
        const note = (rec.adminNote || '').toLowerCase();

        return (
          sId.includes(q) ||
          sName.includes(q) ||
          sEmail.includes(q) ||
          cTitle.includes(q) ||
          cTitleBn.includes(q) ||
          note.includes(q)
        );
      })
      .sort((a, b) => new Date(b.grantedAt || 0).getTime() - new Date(a.grantedAt || 0).getTime());
  }, [nonRevokedRecords, salesCategoryFilter, salesTypeFilter, salesSearchQuery, courseMap]);

  // Live Class metrics
  const activeLiveClasses = useMemo(() => liveClasses.filter((l) => l.status === 'live'), [liveClasses]);
  const upcomingLiveClasses = useMemo(() => liveClasses.filter((l) => l.status === 'upcoming'), [liveClasses]);

  return (
    <div id="admin-analytics-tab-content" className="space-y-6">
      {/* Firebase Quota Usage & Remaining Units Monitor */}
      <FirebaseQuotaCard
        totalDocsAcrossCollections={
          totalRegisteredUsers +
          (admins?.length || 0) +
          totalCourses +
          accessRecords.length +
          (validSalesRecords?.length ?? salesRecords?.length ?? 0) +
          categories.length +
          liveClasses.length
        }
      />

      {/* Firebase Production Health & Single Source of Truth Diagnostic Card */}
      {isSuperAdmin && (
        <FirebaseDataHealthCard
          usersCount={totalRegisteredUsers}
          adminsCount={admins?.length || 0}
          coursesCount={totalCourses}
          accessCount={accessRecords.length}
          salesCount={validSalesRecords?.length ?? salesRecords?.length ?? 0}
          categoriesCount={categories.length}
          liveClassesCount={liveClasses.length}
        />
      )}

      {/* 1. Top Key Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {isSuperAdmin ? (
          <>
            {/* Total Students (Super Admin Only) */}
            <AnimatedView staggerIndex={0} className="h-full" glow="blue" glowIntensity="subtle" glowSize="sm">
              <div className="p-4 sm:p-5 rounded-3xl glass-panel shadow-sm border border-[var(--border-color)] h-full">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('totalStudentsLabel')}</span>
                  <div className="w-8 h-8 rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                    <GraduationCap className="w-4 h-4" />
                  </div>
                </div>
                <div className="mt-3 flex items-baseline gap-2 flex-wrap tabular-nums">
                  {isLoading ? (
                    <span className="inline-block w-12 h-8 bg-[var(--surface-secondary)] animate-pulse rounded-lg" />
                  ) : (
                    <span className="text-2xl sm:text-3xl font-bold font-inter text-[var(--text-heading)]">
                      {totalStudents}
                    </span>
                  )}
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    ({t('registeredLabel')}: {isLoading ? '...' : totalRegisteredUsers})
                  </span>
                </div>
                <div className="mt-2 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1 tabular-nums">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('activeStudentsLabel')}: {isLoading ? '...' : activeStudentsCount} {t('studentsSuffix')}</span>
                </div>
              </div>
            </AnimatedView>

            {/* Total Courses & Enrollments (Super Admin Only) */}
            <AnimatedView staggerIndex={1} className="h-full" glow="purple" glowIntensity="subtle" glowSize="sm">
              <div className="p-4 sm:p-5 rounded-3xl glass-panel shadow-sm border border-[var(--border-color)] h-full">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('totalCoursesLabel')}</span>
                  <div className="w-8 h-8 rounded-2xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                    <BookOpen className="w-4 h-4" />
                  </div>
                </div>
                <div className="mt-3 flex items-baseline gap-2 flex-wrap tabular-nums">
                  {isLoading ? (
                    <span className="inline-block w-12 h-8 bg-[var(--surface-secondary)] animate-pulse rounded-lg" />
                  ) : (
                    <span className="text-2xl sm:text-3xl font-bold font-inter text-[var(--text-heading)]">
                      {totalCourses}
                    </span>
                  )}
                  <span className="text-[11px] text-[var(--text-secondary)]">{t('publishedCoursesSuffix')}</span>
                </div>
                <div className="mt-2 text-[11px] text-[var(--text-secondary)] font-medium flex items-center gap-1 tabular-nums">
                  <Layers className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                  <span>{t('totalEnrollmentsLabel')}: {isLoading ? '...' : totalCourseEnrollments}</span>
                </div>
              </div>
            </AnimatedView>
          </>
        ) : (
          <>
            {/* Normal Admin: Personal Active Access Grants */}
            <AnimatedView staggerIndex={0} className="h-full" glow="blue" glowIntensity="subtle" glowSize="sm">
              <div className="p-4 sm:p-5 rounded-3xl glass-panel shadow-sm border border-[var(--border-color)] h-full">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    {language === 'bn' ? 'আমার প্রদত্ত অ্যাক্সেস' : 'My Access Grants'}
                  </span>
                  <div className="w-8 h-8 rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                </div>
                <div className="mt-3 flex items-baseline gap-2 tabular-nums">
                  {isLoading ? (
                    <span className="inline-block w-12 h-8 bg-[var(--surface-secondary)] animate-pulse rounded-lg" />
                  ) : (
                    <span className="text-2xl sm:text-3xl font-bold font-inter text-[var(--text-heading)]">
                      {activeAccessRecords.length}
                    </span>
                  )}
                </div>
                <div className="mt-2 text-[11px] text-[var(--text-secondary)] font-medium tabular-nums">
                  {language === 'bn' ? `ফ্রি/ম্যানুয়াল: ${freeGrants}` : `Free / manual: ${freeGrants}`}
                </div>
              </div>
            </AnimatedView>

            {/* Normal Admin: Courses Count Only (No Enrollment Totals) */}
            <AnimatedView staggerIndex={1} className="h-full" glow="purple" glowIntensity="subtle" glowSize="sm">
              <div className="p-4 sm:p-5 rounded-3xl glass-panel shadow-sm border border-[var(--border-color)] h-full">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('totalCoursesLabel')}</span>
                  <div className="w-8 h-8 rounded-2xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                    <BookOpen className="w-4 h-4" />
                  </div>
                </div>
                <div className="mt-3 flex items-baseline gap-2 flex-wrap tabular-nums">
                  {isLoading ? (
                    <span className="inline-block w-12 h-8 bg-[var(--surface-secondary)] animate-pulse rounded-lg" />
                  ) : (
                    <span className="text-2xl sm:text-3xl font-bold font-inter text-[var(--text-heading)]">
                      {totalCourses}
                    </span>
                  )}
                  <span className="text-[11px] text-[var(--text-secondary)]">{t('publishedCoursesSuffix')}</span>
                </div>
                <div className="mt-2 text-[11px] text-[var(--text-secondary)] font-medium">
                  {language === 'bn' ? 'প্রকাশিত কোর্স' : 'Published catalog'}
                </div>
              </div>
            </AnimatedView>
          </>
        )}

        {/* Paid Sales */}
        <AnimatedView staggerIndex={2} className="h-full" glow="amber" glowIntensity="subtle" glowSize="sm">
          <div className="p-4 sm:p-5 rounded-3xl glass-panel shadow-sm border border-[var(--border-color)] h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                {isSuperAdmin ? t('paidSalesLabel') : language === 'bn' ? 'আমার পেইড সেল' : 'My Paid Sales'}
              </span>
              <div className="w-8 h-8 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Receipt className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-2 flex-wrap tabular-nums">
              {isLoading ? (
                <span className="inline-block w-12 h-8 bg-[var(--surface-secondary)] animate-pulse rounded-lg" />
              ) : (
                <span className="text-2xl sm:text-3xl font-bold font-inter text-[var(--text-heading)]">
                  {paidSales}
                </span>
              )}
              <span className="text-[11px] text-[var(--text-secondary)]">{t('ordersCompletedSuffix')}</span>
            </div>
            <div className="mt-2 text-[11px] text-[var(--text-secondary)] font-medium flex items-center gap-1.5 flex-wrap tabular-nums">
              <span className="text-amber-600 dark:text-amber-400 font-semibold">
                {language === 'bn' ? 'পেইড' : 'Paid'}: {isLoading ? '...' : paidSales}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                {t('manualGrantLabel')}: {isLoading ? '...' : freeGrants}
              </span>
            </div>
          </div>
        </AnimatedView>

        {/* Revenue (Personal for Normal Admin / Total Platform for Super Admin) */}
        <AnimatedView staggerIndex={3} className="h-full" glow="emerald" glowIntensity="subtle" glowSize="sm">
          <div className="p-4 sm:p-5 rounded-3xl glass-panel shadow-sm border border-[var(--border-color)] h-full">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                {isSuperAdmin ? t('totalRevenueLabel') : language === 'bn' ? 'আমার সেলস রেভিনিউ' : 'My Sales Revenue'}
              </span>
              <div className="w-8 h-8 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <DollarSign className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-1 tabular-nums">
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">৳</span>
              {isLoading ? (
                <span className="inline-block w-20 h-8 bg-[var(--surface-secondary)] animate-pulse rounded-lg" />
              ) : (
                <span className="text-2xl sm:text-3xl font-bold font-inter text-[var(--text-heading)]">
                  {totalRevenue.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US')}
                </span>
              )}
            </div>
            <div className="mt-2 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{language === 'bn' ? 'নিশ্চিতকৃত পেমেন্ট' : 'Confirmed payments'}</span>
            </div>
          </div>
        </AnimatedView>
      </div>

      {/* 2. Sales & Revenue Time Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4">
        {/* Today's Sales & Revenue */}
        <AnimatedView staggerIndex={0} className="h-full" glow="blue" glowIntensity="subtle" glowSize="sm">
          <div className="p-4.5 rounded-3xl glass-panel border border-[var(--border-color)] flex items-center justify-between shadow-sm h-full">
            <div>
              <span className="text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider block">
                {t('todaySalesRevenue')}
              </span>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-xl font-bold font-inter text-[var(--brand-primary)]">
                  ৳ {todayRevenue.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US')}
                </span>
                <span className="text-xs text-[var(--text-secondary)] font-inter">({todaySales} {t('salesCountSuffix')})</span>
              </div>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 text-xs font-semibold">
              {t('todayLabel')}
            </div>
          </div>
        </AnimatedView>

        {/* This Week's Sales & Revenue */}
        <AnimatedView staggerIndex={1} className="h-full" glow="indigo" glowIntensity="subtle" glowSize="sm">
          <div className="p-4.5 rounded-3xl glass-panel border border-[var(--border-color)] flex items-center justify-between shadow-sm h-full">
            <div>
              <span className="text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider block">
                {t('thisWeekSalesRevenue')}
              </span>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-xl font-bold font-inter text-[var(--brand-primary)]">
                  ৳ {weekRevenue.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US')}
                </span>
                <span className="text-xs text-[var(--text-secondary)] font-inter">({weekSales} {t('salesCountSuffix')})</span>
              </div>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-xs font-semibold">
              {t('thisWeekLabel')}
            </div>
          </div>
        </AnimatedView>

        {/* This Month's Sales & Revenue */}
        <AnimatedView staggerIndex={2} className="h-full" glow="emerald" glowIntensity="subtle" glowSize="sm">
          <div className="p-4.5 rounded-3xl glass-panel border border-[var(--border-color)] flex items-center justify-between shadow-sm h-full">
            <div>
              <span className="text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider block">
                {t('thisMonthSalesRevenue')}
              </span>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="text-xl font-bold font-inter text-emerald-600 dark:text-emerald-400">
                  ৳ {monthRevenue.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US')}
                </span>
                <span className="text-xs text-[var(--text-secondary)] font-inter">({monthSales} {t('salesCountSuffix')})</span>
              </div>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-semibold">
              {t('thisMonthLabel')}
            </div>
          </div>
        </AnimatedView>
      </div>

      {/* 3. Interactive Charts Section */}
      <div className={`grid grid-cols-1 ${isSuperAdmin ? 'lg:grid-cols-2' : ''} gap-4`}>
        {/* Course-wise Enrollment Count Chart (Super Admin Only) */}
        {isSuperAdmin && (
          <AnimatedView staggerIndex={0} className="h-full" glow="blue" glowLevel={1}>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm h-full">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    {t('courseWiseEnrollmentsChart')}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    {t('courseWiseEnrollmentsSub')}
                  </p>
                </div>
                <span className="text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-500/10 px-2.5 py-1 rounded-xl shrink-0">
                  {t('barChartBadge')}
                </span>
              </div>

              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={courseAnalyticsData} margin={{ top: 10, right: 10, left: -20, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                    <XAxis
                      dataKey="shortTitle"
                      tick={{ fontSize: 10, fill: 'var(--text-secondary)' }}
                      angle={-15}
                      textAnchor="end"
                      interval={0}
                    />
                    <YAxis tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--surface-glass-solid)',
                        backdropFilter: 'blur(10px)',
                        borderColor: 'var(--border-color)',
                        borderRadius: '1rem',
                        boxShadow: 'var(--shadow-modal-depth), 0 0 24px -8px rgba(59,130,246,0.22)',
                        fontSize: '12px',
                      }}
                      formatter={(val: any, name: string) => [
                        `${val} ${t('countUnit')}`,
                        name === 'enrollments' ? t('totalStudentsLabel') : name,
                      ]}
                    />
                    <Bar dataKey="enrollments" fill="#3b82f6" radius={[6, 6, 0, 0]} activeBar={{ fillOpacity: 1 }}>
                      {courseAnalyticsData.map((_, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={BAR_COLORS[index % BAR_COLORS.length]}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </AnimatedView>
        )}

        {/* Course-wise Revenue Chart */}
        <AnimatedView staggerIndex={isSuperAdmin ? 1 : 0} className="h-full" glow="emerald" glowLevel={1}>
          <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm h-full">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {isSuperAdmin ? t('courseSalesRevenueChart') : language === 'bn' ? 'আমার কোর্স-ভিত্তিক রেভিনিউ' : 'My Course-wise Revenue'}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t('courseSalesRevenueSub')}
                </p>
              </div>
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-xl">
                {t('areaChartBadge')}
              </span>
            </div>

            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={courseAnalyticsData} margin={{ top: 10, right: 10, left: 0, bottom: 20 }}>
                  <defs>
                    <linearGradient id="revenueGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis
                    dataKey="shortTitle"
                    tick={{ fontSize: 10, fill: 'var(--text-secondary)' }}
                    angle={-15}
                    textAnchor="end"
                    interval={0}
                  />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--surface-glass-solid)',
                      backdropFilter: 'blur(10px)',
                      borderColor: 'var(--border-color)',
                      borderRadius: '1rem',
                      boxShadow: 'var(--shadow-modal-depth), 0 0 24px -8px rgba(16,185,129,0.22)',
                      fontSize: '12px',
                    }}
                    formatter={(val: any) => [`৳ ${Number(val).toLocaleString()}`, t('revenueTooltipLabel')]}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="#10b981"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#revenueGrad)"
                    activeDot={{ r: 5, fill: '#10b981', stroke: 'rgba(16,185,129,0.35)', strokeWidth: 6 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </AnimatedView>
      </div>

      {/* Super Admin: Admin-wise Sales Revenue Breakdown */}
      {isSuperAdmin && adminRevenueBreakdown.length > 0 && (
        <AnimatedView glow="indigo" glowLevel={1}>
          <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-indigo-500 shrink-0" />
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {language === 'bn' ? 'অ্যাডমিন-ভিত্তিক সেলস ও রেভিনিউ' : 'Admin-wise Sales & Revenue'}
                </h3>
              </div>
              <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {language === 'bn' ? 'মোট:' : 'Total:'} ৳ {totalRevenue.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US')}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-color)] text-[var(--text-secondary)]">
                    <th className="pb-2.5 pr-3 font-semibold">{language === 'bn' ? 'অ্যাডমিন' : 'Admin'}</th>
                    <th className="pb-2.5 px-2 font-semibold text-center whitespace-nowrap">{language === 'bn' ? 'পেইড সেল' : 'Paid Sales'}</th>
                    <th className="pb-2.5 px-2 font-semibold text-center whitespace-nowrap">{language === 'bn' ? 'সক্রিয় গ্রান্ট' : 'Active Grants'}</th>
                    <th className="pb-2.5 pl-2 font-semibold text-right whitespace-nowrap">{language === 'bn' ? 'রেভিনিউ' : 'Revenue'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)]">
                  {adminRevenueBreakdown.map((row) => (
                    <tr key={row.key} className="hover:bg-[var(--surface-secondary)]/50 transition-colors">
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-[var(--text-heading)]">{row.name}</div>
                        {row.email && <div className="text-[11px] text-[var(--text-muted)] font-mono">{row.email}</div>}
                      </td>
                      <td className="py-2.5 px-2 text-center font-semibold tabular-nums text-[var(--text-primary)]">{row.paidCount}</td>
                      <td className="py-2.5 px-2 text-center tabular-nums text-[var(--text-secondary)]">{row.grantsCount}</td>
                      <td className="py-2.5 pl-2 text-right font-bold tabular-nums text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                        ৳ {row.revenue.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </AnimatedView>
      )}

      {/* 4. Popular Courses & Live Classes Status Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Course Sales Summary Table (2 Cols) */}
        <AnimatedView staggerIndex={0} className="lg:col-span-2 h-full" glow="amber" glowLevel={1}>
          <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm h-full">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Award className="w-5 h-5 text-amber-500 shrink-0" />
              <h3 className="nx-h3 text-[var(--text-heading)]">
                {isSuperAdmin ? t('mostPopularCoursesTitle') : language === 'bn' ? 'কোর্স-ভিত্তিক আমার সেলস' : 'My Sales by Course'}
              </h3>
            </div>
            <span className="text-xs text-[var(--text-secondary)] font-medium shrink-0">{t('top5Courses')}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-[var(--text-secondary)]">
                  <th className="pb-3 pr-2 font-semibold">{t('colCourseName')}</th>
                  <th className="pb-3 px-2 font-semibold text-center">{t('categories')}</th>
                  {isSuperAdmin && (
                    <th className="pb-3 px-2 font-semibold text-center whitespace-nowrap">{t('colTotalStudents')}</th>
                  )}
                  <th className="pb-3 px-2 font-semibold text-center whitespace-nowrap">{t('colPaidGrant')}</th>
                  <th className="pb-3 pl-2 font-semibold text-right whitespace-nowrap">{t('colTotalRevenue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {popularCourses.map((item, idx) => (
                  <tr key={item.id} className="hover:bg-[var(--surface-secondary)]/50 transition-colors">
                    <td className="py-3 pr-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-5 h-5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold font-inter text-[11px] flex items-center justify-center shrink-0 tabular-nums">
                          {idx + 1}
                        </span>
                        <span className="font-semibold text-[var(--text-heading)] line-clamp-1">
                          {item.title}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-2 text-center text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                      {item.categoryLabel}
                    </td>
                    {isSuperAdmin && (
                      <td className="py-3 px-2 text-center font-bold font-inter tabular-nums text-[var(--brand-primary)]">
                        {item.enrollments}
                      </td>
                    )}
                    <td className="py-3 px-2 text-center text-[11px] text-[var(--text-secondary)] font-inter tabular-nums whitespace-nowrap">
                      <span className="text-blue-600 dark:text-blue-400 font-semibold">{item.paidCount}</span> /{' '}
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{item.grantedCount}</span>
                    </td>
                    <td className="py-3 pl-2 text-right font-bold font-inter tabular-nums text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                      ৳ {item.revenue.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </AnimatedView>

        {/* Live Classes Status Card (1 Col) */}
        <AnimatedView
          staggerIndex={1}
          className="h-full"
          glow={activeLiveClasses.length > 0 ? 'rose' : 'blue'}
          glowLevel={activeLiveClasses.length > 0 ? 2 : 1}
        >
          <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 flex flex-col justify-between shadow-sm h-full">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Radio className="w-5 h-5 text-rose-500 animate-pulse" />
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {t('liveClassStatusTitle')}
                </h3>
              </div>
              <span className="text-xs text-[var(--text-secondary)]">{t('realtimeBadge')}</span>
            </div>

            <div className="mt-4 space-y-3">
              {/* Active Live */}
              <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                  <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">{t('activeLiveSessions')}</span>
                </div>
                <span className="text-sm font-bold font-inter text-rose-600 dark:text-rose-400">
                  {activeLiveClasses.length} {t('countUnit')}
                </span>
              </div>

              {/* Upcoming Live */}
              <div className="p-3 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <Calendar className="w-4 h-4 text-blue-500" />
                  <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">{t('upcomingScheduledLive')}</span>
                </div>
                <span className="text-sm font-bold font-inter text-blue-600 dark:text-blue-400">
                  {upcomingLiveClasses.length} {t('countUnit')}
                </span>
              </div>
            </div>

            {/* List of active/upcoming titles */}
            <div className="mt-3 space-y-2">
              {[...activeLiveClasses, ...upcomingLiveClasses].slice(0, 3).map((live) => (
                <div key={live.id} className="p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs">
                  <div className="font-semibold text-[var(--text-heading)] line-clamp-1">
                    {language === 'bn' ? (live.titleBn || live.title) : (live.title || live.titleBn)}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 flex items-center justify-between">
                    <span>{live.instructorName}</span>
                    <span className="font-inter">{live.date} {live.time}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border-color)] text-[11px] text-[var(--text-secondary)]">
            {t('youtubeUnlistedActive')}
          </div>
          </div>
        </AnimatedView>
      </div>

      {/* 5. Complete Sales History & Recent Transactions (With Dynamic Category Filters) */}
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm">
        <div className="flex flex-col md:flex-row gap-3 items-start md:items-center justify-between">
          <div>
            <h3 className="nx-h3 text-[var(--text-heading)] flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[var(--brand-primary)]" />
              <span>{t('salesHistoryTitle')}</span>
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {t('salesHistorySub')} ({filteredSalesHistory.length} {t('salesCountSuffix')})
            </p>
          </div>

          {/* Search & Dynamic Filters */}
          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            {/* Search Input */}
            <div className="relative flex-1 sm:w-60">
              <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={salesSearchQuery}
                onChange={(e) => setSalesSearchQuery(e.target.value)}
                placeholder={t('searchLogsPlaceholder')}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] text-[var(--text-primary)]"
              />
            </div>

            {/* Dynamic Category Filter: All or any category created by admin */}
            <select
              value={salesCategoryFilter}
              onChange={(e) => setSalesCategoryFilter(e.target.value)}
              className="p-1.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-semibold text-[var(--text-heading)]"
            >
              <option value="all">{t('filterAllCourses')}</option>
              {availableCategoryFilters.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {language === 'bn' ? cat.nameBn : cat.nameEn}
                </option>
              ))}
            </select>

            {/* Access Type Filter: All / Purchase / Admin */}
            <select
              value={salesTypeFilter}
              onChange={(e) => setSalesTypeFilter(e.target.value as any)}
              className="p-1.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
            >
              <option value="all">{t('filterAllTypes')}</option>
              <option value="purchase">{t('filterPurchaseType')}</option>
              <option value="admin_granted">{t('filterAdminType')}</option>
            </select>
          </div>
        </div>

        {filteredSalesHistory.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
            {t('noSalesRecords')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-[var(--text-secondary)]">
                  <th className="pb-3 font-semibold">{t('colDateTime')}</th>
                  <th className="pb-3 font-semibold">{t('colStudent')}</th>
                  <th className="pb-3 font-semibold">{t('colCourseName')}</th>
                  <th className="pb-3 font-semibold text-center">{t('categories')}</th>
                  <th className="pb-3 font-semibold text-right">{t('amountReceivedLabel')}</th>
                  {isSuperAdmin && (
                    <th className="pb-3 font-semibold text-center">
                      {language === 'bn' ? 'প্রদানকারী' : 'Granted By'}
                    </th>
                  )}
                  <th className="pb-3 font-semibold text-center">{t('colAccessType')}</th>
                  <th className="pb-3 font-semibold text-center">{t('colStatus')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {filteredSalesHistory.map((log) => {
                  const matchingCourse = courseMap.get(log.courseId);
                  const amount = typeof log.amountPaid === 'number' 
                    ? log.amountPaid 
                    : (typeof log.enrollmentAmount === 'number' ? log.enrollmentAmount : 0);
                  const catLabel = language === 'bn'
                    ? (log.categoryLabelBn || matchingCourse?.categoryLabelBn || log.category || matchingCourse?.category || 'কোর্স')
                    : (log.categoryLabelEn || matchingCourse?.categoryLabelEn || log.category || matchingCourse?.category || 'Course');

                  return (
                    <tr key={log.id} className="hover:bg-[var(--surface-secondary)]/50 transition-colors">
                      <td className="py-3 text-[11px] font-inter text-[var(--text-secondary)] whitespace-nowrap">
                        {log.grantedAt
                          ? new Date(log.grantedAt).toLocaleDateString(language === 'bn' ? 'bn-BD' : 'en-US', {
                              year: 'numeric',
                              month: 'short',
                              day: 'numeric',
                            })
                          : '—'}
                      </td>
                      <td className="py-3 pr-2">
                        <div>
                          <span className="font-semibold text-[var(--text-heading)] block">
                            {log.studentName || log.studentEmail}
                          </span>
                          <span className="text-[11px] font-mono text-[var(--brand-primary)] font-bold">
                            {log.studentId || 'ID: NX-000000'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 pr-2">
                        <span className="font-medium text-[var(--text-heading)] line-clamp-1">
                          {language === 'bn' ? (log.courseTitleBn || log.courseTitle || log.courseName) : (log.courseTitle || log.courseName || log.courseTitleBn)}
                        </span>
                      </td>
                      <td className="py-3 text-center">
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]">
                          {catLabel}
                        </span>
                      </td>
                      <td className="py-3 text-right font-bold font-inter text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                        ৳ {amount.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US')}
                      </td>
                      {isSuperAdmin && (
                        <td className="py-3 text-center text-[11px] text-[var(--text-secondary)] max-w-[130px] truncate" title={log.grantedByEmail || log.grantedBy || ''}>
                          {log.grantedByName || log.grantedByEmail || log.grantedBy || '—'}
                        </td>
                      )}
                      <td className="py-3 text-center">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            log.accessType === 'purchase' || amount > 0
                              ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                              : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {log.accessType === 'purchase' || amount > 0 ? t('accessTypePaid') : t('accessTypeAdmin')}
                        </span>
                      </td>
                      <td className="py-3 text-center">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            log.status === 'active'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {log.status === 'active' ? t('statusActive') : t('statusRevoked')}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </AnimatedView>
    </div>
  );
};
