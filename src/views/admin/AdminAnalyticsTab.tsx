import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Course, CourseAccessItem, LiveClassItem, UserProfile, CourseCategory, SaleRecord, AdminRecord } from '../../types';
import { FirebaseDataHealthCard } from '../../components/admin/FirebaseDataHealthCard';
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
  onSelectStudent,
  onSelectCourse,
}) => {
  const { language, t } = useLanguage();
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

  // Non-revoked active access records
  const nonRevokedRecords = useMemo(
    () => accessRecords.filter((a) => a.status !== 'revoked'),
    [accessRecords]
  );

  const activeAccessRecords = useMemo(
    () => accessRecords.filter((a) => a.status === 'active'),
    [accessRecords]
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

  // Active Students: Registered students with active status & active access/enrollment across canonical or alias UIDs
  const activeStudents = useMemo(() => {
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
        (isSuperAdmin && Array.isArray(s.enrolledCourseIds) && s.enrolledCourseIds.length > 0);

      const isNotBlocked = (s as any).status !== 'blocked' && (s as any).status !== 'inactive';
      return hasActiveRecord && isNotBlocked;
    });
  }, [registeredStudents, activeStudentKeys, isSuperAdmin]);

  // Filter valid sales records (excluding test mode records)
  const validSalesRecords = useMemo(() => {
    if (!salesRecords) return null;
    return salesRecords.filter((s) => 
      !s.isTest && 
      s.saleType !== 'test' && 
      s.paymentStatus !== 'failed' && 
      s.paymentStatus !== 'refunded'
    );
  }, [salesRecords]);

  // Core metrics: reflects genuine data only (for regular admin, registered count reflects students they granted access to)
  const totalStudents = activeStudents.length;
  const activeStudentsCount = activeStudents.length;
  const totalRegisteredUsers = isSuperAdmin ? registeredStudents.length : activeStudents.length;
  const totalCourses = courses.length;
  const totalCourseEnrollments = activeAccessRecords.length;

  // Total Revenue: SUM of actual paid amounts from successful/completed orders only. Never calculate from course price alone.
  const totalRevenue = useMemo(() => {
    if (validSalesRecords !== null) {
      return validSalesRecords.reduce((sum, item) => {
        const amt = typeof item.amountPaid === 'number' ? item.amountPaid : (Number(item.finalPrice) || 0);
        return sum + Math.max(0, amt);
      }, 0);
    }
    return nonRevokedRecords.reduce((sum, item) => {
      if (item.accessType === 'purchase' || (typeof item.amountPaid === 'number' && item.amountPaid > 0)) {
        const amount = typeof item.amountPaid === 'number' 
          ? item.amountPaid 
          : (typeof item.enrollmentAmount === 'number' ? item.enrollmentAmount : 0);
        return sum + Math.max(0, amount);
      }
      return sum;
    }, 0);
  }, [validSalesRecords, nonRevokedRecords]);

  // Paid Sales: successfully completed paid orders only
  const paidSales = useMemo(() => {
    if (validSalesRecords !== null) {
      return validSalesRecords.filter((s) => {
        const amt = typeof s.amountPaid === 'number' ? s.amountPaid : (Number(s.finalPrice) || 0);
        return amt > 0;
      }).length;
    }
    return nonRevokedRecords.filter((a) => {
      const amount = typeof a.amountPaid === 'number' ? a.amountPaid : (Number(a.enrollmentAmount) || 0);
      return a.accessType === 'purchase' || amount > 0;
    }).length;
  }, [validSalesRecords, nonRevokedRecords]);

  // Manual Grants: manually granted access, separate from paid sales
  const freeGrants = useMemo(() => {
    return activeAccessRecords.filter((a) => {
      const amount = typeof a.amountPaid === 'number' ? a.amountPaid : (Number(a.enrollmentAmount) || 0);
      return a.accessType === 'admin_granted' || amount === 0;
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
        const itemTime = rec.grantedAt ? new Date(rec.grantedAt).getTime() : new Date().getTime();
        const amount = typeof rec.amountPaid === 'number' 
          ? rec.amountPaid 
          : (typeof rec.enrollmentAmount === 'number' ? rec.enrollmentAmount : 0);
        const isPaidSale = rec.accessType === 'purchase' || amount > 0;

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
      const recordsForCourse = accessRecords.filter((r) => r.courseId === course.id);
      const activeForCourse = recordsForCourse.filter((r) => r.status === 'active');
      const salesForCourse = validSalesRecords !== null
        ? validSalesRecords.filter((s) => s.courseId === course.id)
        : null;

      const paidForCourse = salesForCourse !== null
        ? salesForCourse.filter((s) => {
            const amt = typeof s.amountPaid === 'number' ? s.amountPaid : (Number(s.finalPrice) || 0);
            return amt > 0;
          })
        : activeForCourse.filter((r) => {
            const amt = typeof r.amountPaid === 'number' ? r.amountPaid : (Number(r.enrollmentAmount) || 0);
            return amt > 0;
          });

      const grantedForCourse = activeForCourse.filter((r) => {
        const amt = typeof r.amountPaid === 'number' ? r.amountPaid : (Number(r.enrollmentAmount) || 0);
        return amt === 0;
      });

      const revenue = salesForCourse !== null
        ? salesForCourse.reduce((acc, curr) => {
            const amt = typeof curr.amountPaid === 'number' ? curr.amountPaid : (Number(curr.finalPrice) || 0);
            return acc + Math.max(0, amt);
          }, 0)
        : recordsForCourse
            .filter((r) => r.status !== 'revoked')
            .reduce((acc, curr) => {
              const amt = typeof curr.amountPaid === 'number' ? curr.amountPaid : (Number(curr.enrollmentAmount) || 0);
              return acc + Math.max(0, amt);
            }, 0);

      const courseTitle = language === 'bn' ? (course.titleBn || course.title) : (course.title || course.titleBn);
      const categoryLabel = language === 'bn' 
        ? (course.categoryLabelBn || course.category || 'কোর্স') 
        : (course.categoryLabelEn || course.category || 'Course');

      const fromAccess = activeForCourse.length;
      const fromCourse = typeof course.enrolledCount === 'number' ? course.enrolledCount : 0;
      const real = isSuperAdmin ? Math.max(fromAccess, fromCourse) : fromAccess;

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
    }).sort((a, b) => b.revenue - a.revenue || b.enrollments - a.enrollments);
  }, [courses, accessRecords, validSalesRecords, language, isSuperAdmin]);

  // Most Popular Courses (Top 5 by revenue & enrollment)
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

      {/* 1. Top Key Metric Cards (Category-Independent) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Total Students */}
        <AnimatedView staggerIndex={0} className="h-full" glow="blue" glowIntensity="subtle" glowSize="sm">
          <div className="p-4 sm:p-5 rounded-3xl glass-panel shadow-sm border border-[var(--border-color)] h-full">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('totalStudentsLabel')}</span>
              <div className="w-8 h-8 rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <GraduationCap className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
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
            <div className="mt-2 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{t('activeStudentsLabel')}: {isLoading ? '...' : activeStudentsCount} {t('studentsSuffix')}</span>
            </div>
          </div>
        </AnimatedView>

        {/* Total Courses */}
        <AnimatedView staggerIndex={1} className="h-full" glow="purple" glowIntensity="subtle" glowSize="sm">
          <div className="p-4 sm:p-5 rounded-3xl glass-panel shadow-sm border border-[var(--border-color)] h-full">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('totalCoursesLabel')}</span>
              <div className="w-8 h-8 rounded-2xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                <BookOpen className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              {isLoading ? (
                <span className="inline-block w-12 h-8 bg-[var(--surface-secondary)] animate-pulse rounded-lg" />
              ) : (
                <span className="text-2xl sm:text-3xl font-bold font-inter text-[var(--text-heading)]">
                  {totalCourses}
                </span>
              )}
              <span className="text-[11px] text-[var(--text-secondary)]">{t('publishedCoursesSuffix')}</span>
            </div>
            <div className="mt-2 text-[11px] text-[var(--text-secondary)] font-medium flex items-center gap-1">
              <Layers className="w-3.5 h-3.5 text-purple-500" />
              <span>{t('totalEnrollmentsLabel')}: {isLoading ? '...' : totalCourseEnrollments}</span>
            </div>
          </div>
        </AnimatedView>

        {/* Paid Sales */}
        <AnimatedView staggerIndex={2} className="h-full" glow="amber" glowIntensity="subtle" glowSize="sm">
          <div className="p-4 sm:p-5 rounded-3xl glass-panel shadow-sm border border-[var(--border-color)] h-full">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('paidSalesLabel')}</span>
              <div className="w-8 h-8 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <Receipt className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              {isLoading ? (
                <span className="inline-block w-12 h-8 bg-[var(--surface-secondary)] animate-pulse rounded-lg" />
              ) : (
                <span className="text-2xl sm:text-3xl font-bold font-inter text-[var(--text-heading)]">
                  {paidSales}
                </span>
              )}
              <span className="text-[11px] text-[var(--text-secondary)]">{t('ordersCompletedSuffix')}</span>
            </div>
            <div className="mt-2 text-[11px] text-[var(--text-secondary)] font-medium flex items-center gap-2">
              <span className="text-amber-600 dark:text-amber-400 font-semibold">{t('paidSalesLabel')}: {isLoading ? '...' : paidSales}</span>
              <span>•</span>
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{t('manualGrantLabel')}: {isLoading ? '...' : freeGrants}</span>
            </div>
          </div>
        </AnimatedView>

        {/* Total Revenue */}
        <AnimatedView staggerIndex={3} className="h-full" glow="emerald" glowIntensity="subtle" glowSize="sm">
          <div className="p-4 sm:p-5 rounded-3xl glass-panel shadow-sm border border-[var(--border-color)] h-full">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">{t('totalRevenueLabel')}</span>
              <div className="w-8 h-8 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <DollarSign className="w-4 h-4" />
              </div>
            </div>
            <div className="mt-3 flex items-baseline gap-1">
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
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t('realtimeFirestoreData')}</span>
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

      {/* 3. Interactive Charts Section (Category-Independent) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Course-wise Enrollment Count Chart */}
        <AnimatedView staggerIndex={0} className="h-full" glow="blue" glowLevel={1}>
          <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm h-full">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {t('courseWiseEnrollmentsChart')}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t('courseWiseEnrollmentsSub')}
                </p>
              </div>
              <span className="text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-500/10 px-2.5 py-1 rounded-xl">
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

        {/* Course-wise Revenue Chart */}
        <AnimatedView staggerIndex={1} className="h-full" glow="emerald" glowLevel={1}>
          <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm h-full">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {t('courseSalesRevenueChart')}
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

      {/* 4. Popular Courses & Live Classes Status Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Most Popular Courses Table (2 Cols) */}
        <AnimatedView staggerIndex={0} className="lg:col-span-2 h-full" glow="amber" glowLevel={1}>
          <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm h-full">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Award className="w-5 h-5 text-amber-500" />
              <h3 className="nx-h3 text-[var(--text-heading)]">
                {t('mostPopularCoursesTitle')}
              </h3>
            </div>
            <span className="text-xs text-[var(--text-secondary)] font-medium">{t('top5Courses')}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-[var(--text-secondary)]">
                  <th className="pb-3 font-semibold">{t('colCourseName')}</th>
                  <th className="pb-3 font-semibold text-center">{t('categories')}</th>
                  <th className="pb-3 font-semibold text-center">{t('colTotalStudents')}</th>
                  <th className="pb-3 font-semibold text-center">{t('colPaidGrant')}</th>
                  <th className="pb-3 font-semibold text-right">{t('colTotalRevenue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {popularCourses.map((item, idx) => (
                  <tr key={item.id} className="hover:bg-[var(--surface-secondary)]/50 transition-colors">
                    <td className="py-3 pr-2">
                      <div className="flex items-center gap-2.5">
                        <span className="w-5 h-5 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold font-inter text-[11px] flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="font-semibold text-[var(--text-heading)] line-clamp-1">
                          {item.title}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 text-center">
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]">
                        {item.categoryLabel}
                      </span>
                    </td>
                    <td className="py-3 text-center font-bold font-inter text-[var(--brand-primary)]">
                      {item.enrollments}
                    </td>
                    <td className="py-3 text-center text-[11px] text-[var(--text-secondary)] font-inter">
                      <span className="text-blue-600 dark:text-blue-400 font-semibold">{item.paidCount}</span> /{' '}
                      <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{item.grantedCount}</span>
                    </td>
                    <td className="py-3 text-right font-bold font-inter text-emerald-600 dark:text-emerald-400">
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
