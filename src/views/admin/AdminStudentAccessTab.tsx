import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { UserProfile, Course, CourseAccessItem, AcademicCourseType } from '../../types';
import { AnimatedView } from '../../components/common/AnimatedView';
import { StudentSessionsManagementCard } from '../../components/admin/StudentSessionsManagementCard';
import { resolveCoursePricing } from '../../lib/coursePricing';
import {
  Search,
  User,
  UserCheck,
  Shield,
  ShieldCheck,
  ShieldAlert,
  GraduationCap,
  BookOpen,
  Calendar,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Plus,
  Trash2,
  Edit2,
  ExternalLink,
  ChevronRight,
  Filter,
  UserPlus,
  RefreshCw,
  Sparkles,
  ArrowRight,
  Eye,
  KeyRound,
  DollarSign,
  Tag,
  FileText,
} from 'lucide-react';

interface AdminStudentAccessTabProps {
  students: UserProfile[];
  courses: Course[];
  accessRecords: CourseAccessItem[];
  onGrantAccess: (params: {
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
  }) => Promise<boolean>;
  onRevokeAccess: (accessId: string, studentUid: string, courseId: string) => Promise<boolean>;
  selectedStudent: UserProfile | null;
  onSelectStudent: (student: UserProfile | null) => void;
  isSuperAdmin?: boolean;
  adminUid?: string;
}

export const AdminStudentAccessTab: React.FC<AdminStudentAccessTabProps> = ({
  students,
  courses,
  accessRecords,
  onGrantAccess,
  onRevokeAccess,
  selectedStudent,
  onSelectStudent,
  isSuperAdmin = false,
}) => {
  const { language, t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [filterRole, setFilterRole] = useState<'all' | 'student' | 'admin'>('all');
  
  // Grant Access Modal / Form State
  const [isGrantModalOpen, setIsGrantModalOpen] = useState(false);
  const [grantCourseIds, setGrantCourseIds] = useState<string[]>([]);
  const [grantCourseAmounts, setGrantCourseAmounts] = useState<Record<string, number>>({});
  const [expiryPreset, setExpiryPreset] = useState<'lifetime' | '1month' | '3months' | '6months' | '1year' | 'custom'>('lifetime');
  const [customExpiryDate, setCustomExpiryDate] = useState('');
  const [adminNote, setAdminNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Filter students based on search (ID, name, email, phone, referral code)
  const filteredStudents = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    return students.filter((s) => {
      const matchRole = filterRole === 'all' || s.role === filterRole;
      if (!matchRole) return false;
      if (!query) return true;

      const idMatch =
        (s.accountNumber || '').toLowerCase().includes(query) ||
        (s.id || '').toLowerCase().includes(query) ||
        (s.uid || '').toLowerCase().includes(query);
      const nameMatch = (s.name || '').toLowerCase().includes(query);
      const emailMatch = (s.email || '').toLowerCase().includes(query);
      const phoneMatch = ((s as any).phone || '').toLowerCase().includes(query);
      const refMatch = ((s as any).referralCode || '').toLowerCase().includes(query);

      return idMatch || nameMatch || emailMatch || phoneMatch || refMatch;
    });
  }, [students, searchQuery, filterRole]);

  // If a student is selected, compute their specific records (across canonical & alias UIDs)
  const studentAccessRecords = useMemo(() => {
    if (!selectedStudent) return [];
    const studentUids = new Set<string>([
      ...(selectedStudent.aliasUids || []),
      ...(selectedStudent.uid ? [selectedStudent.uid] : []),
      ...(selectedStudent.id ? [selectedStudent.id] : []),
    ]);
    const studentEmail = (selectedStudent.email || '').toLowerCase().trim();
    const studentAccNum = (selectedStudent.accountNumber || '').toLowerCase().trim();

    return accessRecords.filter((a) => {
      if (a.studentUid && studentUids.has(a.studentUid)) return true;
      if ((a as any).userId && studentUids.has((a as any).userId)) return true;
      if (a.id && studentUids.has(a.id)) return true;
      if (studentAccNum && (a.studentId || '').toLowerCase().trim() === studentAccNum) return true;
      if (studentEmail && (a.studentEmail || '').toLowerCase().trim() === studentEmail) return true;
      return false;
    });
  }, [selectedStudent, accessRecords]);

  // Helper to count active courses visible to current caller (all for super_admin, own grants for regular admin)
  const getScopedActiveCourseCount = (student: UserProfile): number => {
    if (isSuperAdmin) return student.enrolledCourseIds?.length || 0;
    const studentUids = new Set<string>([
      ...(student.aliasUids || []),
      ...(student.uid ? [student.uid] : []),
      ...(student.id ? [student.id] : []),
    ]);
    const studentEmail = (student.email || '').toLowerCase().trim();
    const studentAccNum = (student.accountNumber || '').toLowerCase().trim();
    const seenCourseIds = new Set<string>();
    accessRecords.forEach((a) => {
      if (a.status !== 'active' || !a.courseId) return;
      const matches =
        (a.studentUid && studentUids.has(a.studentUid)) ||
        ((a as any).userId && studentUids.has((a as any).userId)) ||
        (studentAccNum && (a.studentId || '').toLowerCase().trim() === studentAccNum) ||
        (studentEmail && (a.studentEmail || '').toLowerCase().trim() === studentEmail);
      if (matches) seenCourseIds.add(a.courseId);
    });
    return seenCourseIds.size;
  };

  // Compute student courses with progress (scoped: regular admin sees only courses they granted)
  const studentEnrolledCoursesWithProgress = useMemo(() => {
    if (!selectedStudent) return [];
    const visibleCourseIds = isSuperAdmin
      ? selectedStudent.enrolledCourseIds || []
      : Array.from(
          new Set(
            studentAccessRecords
              .filter((a) => a.status === 'active' && a.courseId)
              .map((a) => a.courseId)
          )
        );

    return courses
      .filter((c) => visibleCourseIds.includes(c.id))
      .map((course) => {
        let totalClasses = 0;
        course.subjects.forEach((s) => {
          totalClasses += s.classes.length;
        });

        const completedClassesCount = course.subjects.reduce((sum, s) => {
          return sum + s.classes.filter((cl) => selectedStudent.completedClassIds?.includes(cl.id)).length;
        }, 0);

        const progressPct = totalClasses > 0 ? Math.round((completedClassesCount / totalClasses) * 100) : 0;

        // Find access record for this course
        const accessRec = studentAccessRecords.find((a) => a.courseId === course.id && a.status === 'active');

        return {
          course,
          totalClasses,
          completedClassesCount,
          progressPct,
          accessRecord: accessRec,
        };
      });
  }, [selectedStudent, courses, studentAccessRecords, isSuperAdmin]);

  // Compute Total spent by student
  const studentTotalSpent = useMemo(() => {
    return studentAccessRecords
      .filter((a) => a.status !== 'revoked')
      .reduce((sum, a) => sum + (typeof a.amountPaid === 'number' ? a.amountPaid : 0), 0);
  }, [studentAccessRecords]);

  // Handle Grant Access Submission
  const handleGrantAccessSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStudent || grantCourseIds.length === 0) return;

    setIsSubmitting(true);

    let expiryDate: string | null = null;
    const now = new Date();

    if (expiryPreset === '1month') {
      expiryDate = new Date(now.setMonth(now.getMonth() + 1)).toISOString();
    } else if (expiryPreset === '3months') {
      expiryDate = new Date(now.setMonth(now.getMonth() + 3)).toISOString();
    } else if (expiryPreset === '6months') {
      expiryDate = new Date(now.setMonth(now.getMonth() + 6)).toISOString();
    } else if (expiryPreset === '1year') {
      expiryDate = new Date(now.setFullYear(now.getFullYear() + 1)).toISOString();
    } else if (expiryPreset === 'custom' && customExpiryDate) {
      expiryDate = new Date(customExpiryDate).toISOString();
    }

    try {
      for (const cId of grantCourseIds) {
        const course = courses.find((c) => c.id === cId);
        if (!course) continue;

        const finalAmount =
          grantCourseAmounts[course.id] !== undefined
            ? grantCourseAmounts[course.id]
            : resolveCoursePricing(course).effectivePrice;

        const finalType: AcademicCourseType =
          course.courseType || (course.category === 'hsc_science' ? 'HSC' : 'SSC');

        const effectiveStudentRefCode =
          (!selectedStudent.pendingReferralCourseId || selectedStudent.pendingReferralCourseId === course.id)
            ? (selectedStudent.pendingReferralCode || selectedStudent.referredByCode)
            : selectedStudent.referredByCode;

        await onGrantAccess({
          studentUid: selectedStudent.uid || selectedStudent.id,
          studentId: selectedStudent.accountNumber,
          studentName: selectedStudent.name,
          studentEmail: selectedStudent.email,
          studentPhoto: selectedStudent.avatarUrl || selectedStudent.photoURL,
          courseId: course.id,
          courseTitle: course.title,
          courseTitleBn: course.titleBn,
          courseType: finalType,
          amountPaid: Number(finalAmount) || 0,
          startDate: new Date().toISOString(),
          expiresAt: expiryDate,
          adminNote: adminNote.trim() || 'Admin Granted Access',
          referralCode: effectiveStudentRefCode || undefined,
        });
      }

      // Reset modal
      setIsGrantModalOpen(false);
      setGrantCourseIds([]);
      setGrantCourseAmounts({});
      setAdminNote('');
      setExpiryPreset('lifetime');
    } catch (err) {
      console.error('Error granting access:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRevokeSingle = async (accessId: string, courseId: string) => {
    if (!selectedStudent) return;
    if (window.confirm(t('confirmRevoke'))) {
      await onRevokeAccess(accessId, selectedStudent.uid || selectedStudent.id, courseId);
    }
  };

  return (
    <div id="admin-student-access-tab" className="space-y-6">
      {/* 1. Search and Filter Bar */}
      <AnimatedView>
        <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row gap-3 items-center justify-between shadow-sm">
        {/* Search Input */}
        <div className="relative w-full md:max-w-md">
          <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('searchStudentsPlaceholder')}
            className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] border border-[var(--border-color)] focus:outline-none focus:border-[var(--brand-primary)]"
          />
        </div>

        {/* Role Filters */}
        <div className="flex items-center gap-2 w-full md:w-auto justify-end">
          <Filter className="w-3.5 h-3.5 text-[var(--text-secondary)]" />
          <span className="text-xs text-[var(--text-secondary)] font-medium">{t('roleLabel')}</span>
          <div className="flex p-1 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
            <button
              onClick={() => setFilterRole('all')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                filterRole === 'all'
                  ? 'bg-[var(--brand-primary)] text-white shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t('roleAll')} ({students.length})
            </button>
            <button
              onClick={() => setFilterRole('student')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                filterRole === 'student'
                  ? 'bg-[var(--brand-primary)] text-white shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t('roleStudents')}
            </button>
            <button
              onClick={() => setFilterRole('admin')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                filterRole === 'admin'
                  ? 'bg-[var(--brand-primary)] text-white shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t('roleAdmins')}
            </button>
          </div>
        </div>
        </div>
      </AnimatedView>

      {/* 2. Main Content Grid: Student List (Left) + Student Profile & Access (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Side: Students List */}
        <div className={`space-y-3 ${selectedStudent ? 'lg:col-span-5' : 'lg:col-span-12'}`}>
          <div className="flex items-center justify-between px-1">
            <h3 className="nx-card-title text-[var(--text-heading)]">
              {t('studentListTitle')} ({filteredStudents.length})
            </h3>
            <span className="text-xs text-[var(--text-secondary)]">
              {t('studentListSubtitle')}
            </span>
          </div>

          <div className="space-y-2.5 max-h-[700px] overflow-y-auto pr-1">
            {filteredStudents.length === 0 ? (
              <AnimatedView>
                <div className="p-8 rounded-3xl glass-panel text-center text-xs text-[var(--text-secondary)] border border-[var(--border-color)]">
                  {t('noStudentsFound')}
                </div>
              </AnimatedView>
            ) : (
              filteredStudents.map((student, idx) => {
                const isSelected = selectedStudent?.uid === student.uid || selectedStudent?.id === student.id;
                const activeCount = getScopedActiveCourseCount(student);

                return (
                  <AnimatedView key={student.uid || student.id} staggerIndex={Math.min(idx, 6)} yOffset={16}>
                    <div
                      onClick={() => onSelectStudent(student)}
                      className={`p-3.5 sm:p-4 rounded-3xl transition-all cursor-pointer border flex items-center justify-between ${
                        isSelected
                          ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] shadow-md ring-1 ring-[var(--brand-primary)]/30'
                          : 'glass-panel hover:border-[var(--brand-primary)]/40 border-[var(--border-color)]'
                      }`}
                    >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={student.avatarUrl || student.photoURL || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100'}
                        alt={student.name}
                        className="w-10 h-10 rounded-2xl object-cover ring-1 ring-[var(--border-color)] flex-shrink-0"
                        referrerPolicy="no-referrer"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-xs text-[var(--text-heading)] truncate">
                            {student.name}
                          </span>
                          <span
                            className={`px-2 py-0.2 rounded-full text-[11px] font-bold uppercase ${
                              student.role === 'admin'
                                ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400'
                                : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                            }`}
                          >
                            {student.role}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                          {student.email}
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <span className="font-mono text-[11px] font-bold text-[var(--brand-primary)] bg-[var(--surface-secondary)] px-2 py-0.5 rounded-lg border border-[var(--border-color)]">
                            {student.accountNumber || 'NX-000000'}
                          </span>
                          <span className="text-[11px] text-[var(--text-secondary)] font-inter">
                            {activeCount} {t('activeCoursesCountSuffix')}
                          </span>
                        </div>
                      </div>
                    </div>

                      <ChevronRight className={`w-4 h-4 flex-shrink-0 ${isSelected ? 'text-[var(--brand-primary)]' : 'text-[var(--text-muted)]'}`} />
                    </div>
                  </AnimatedView>
                );
              })
            )}
          </div>
        </div>

        {/* Right Side: Detailed Student Profile & Course Access Management */}
        {selectedStudent && (
          <div className="lg:col-span-7 space-y-4">
            {/* Header Profile Card */}
            <AnimatedView>
              <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <img
                    src={selectedStudent.avatarUrl || selectedStudent.photoURL || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150'}
                    alt={selectedStudent.name}
                    className="w-14 h-14 rounded-2xl object-cover ring-2 ring-[var(--brand-primary)]/40 flex-shrink-0"
                    referrerPolicy="no-referrer"
                  />
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="nx-h2 text-[var(--text-heading)]">
                        {selectedStudent.name}
                      </h2>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400">
                        {selectedStudent.role.toUpperCase()}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">{selectedStudent.email}</p>
                    <div className="flex items-center gap-2 mt-1.5">
                      <span className="px-2.5 py-0.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-mono font-bold border border-[var(--brand-primary)]/30">
                        Student ID: {selectedStudent.accountNumber || 'NX-000000'}
                      </span>
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        {t('joinedPrefix')} {selectedStudent.joinedDate || '2026'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Primary Action: Grant Course Access Button */}
                <button
                  onClick={() => setIsGrantModalOpen(true)}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-2xl btn-nexora-primary text-xs font-semibold shadow-md active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t('grantAccessBtn')}</span>
                </button>
              </div>

              {/* Student Summary Stats */}
              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[var(--border-color)] text-center">
                <div className="p-2.5 rounded-2xl bg-[var(--surface-secondary)]">
                  <span className="text-xs font-semibold text-[var(--text-secondary)] block">{t('statEnrolledCourses')}</span>
                  <span className="text-base font-bold font-inter text-[var(--text-heading)]">
                    {isSuperAdmin
                      ? selectedStudent.enrolledCourseIds?.length || 0
                      : studentEnrolledCoursesWithProgress.length}{' '}
                    {t('coursesCountUnit')}
                  </span>
                </div>
                <div className="p-2.5 rounded-2xl bg-[var(--surface-secondary)]">
                  <span className="text-xs font-semibold text-[var(--text-secondary)] block">{t('statPaidPurchases')}</span>
                  <span className="text-base font-bold font-inter text-blue-600 dark:text-blue-400">
                    {studentAccessRecords.filter((a) => a.accessType === 'purchase' && a.status === 'active').length} {t('coursesCountUnit')}
                  </span>
                </div>
                <div className="p-2.5 rounded-2xl bg-[var(--surface-secondary)]">
                  <span className="text-xs font-semibold text-[var(--text-secondary)] block">{t('statTotalSpent')}</span>
                  <span className="text-base font-bold font-inter text-emerald-600 dark:text-emerald-400">
                    ৳ {studentTotalSpent.toLocaleString()}
                  </span>
                </div>
              </div>
              </div>
            </AnimatedView>

            {/* 3. Manage Course Access Section */}
            <AnimatedView staggerIndex={1}>
              <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[var(--brand-primary)]" />
                  <h3 className="nx-card-title text-[var(--text-heading)]">
                    {t('courseAccessAndProgressTitle')}
                  </h3>
                </div>
                <span className="text-xs text-[var(--text-secondary)]">
                  {studentEnrolledCoursesWithProgress.length} {t('activeCoursesTotal')}
                </span>
              </div>

              {studentEnrolledCoursesWithProgress.length === 0 ? (
                <div className="p-6 rounded-2xl bg-[var(--surface-secondary)] text-center text-xs text-[var(--text-secondary)]">
                  {t('noAccessForStudent')}
                </div>
              ) : (
                <div className="space-y-3">
                  {studentEnrolledCoursesWithProgress.map(({ course, totalClasses, completedClassesCount, progressPct, accessRecord }) => {
                    const isGranted = accessRecord?.accessType === 'admin_granted';

                    return (
                      <div
                        key={course.id}
                        className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <span className="text-[11px] font-semibold text-[var(--brand-primary)] block uppercase">
                              {language === 'bn' ? (course.categoryLabelBn || course.categoryLabelEn) : (course.categoryLabelEn || course.categoryLabelBn)}
                            </span>
                            <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] line-clamp-1">
                              {language === 'bn' ? (course.titleBn || course.title) : (course.title || course.titleBn)}
                            </h4>
                            <div className="flex items-center gap-2 mt-1">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                                  isGranted
                                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                                    : 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20'
                                }`}
                              >
                                {isGranted ? t('accessTypeAdmin') : t('accessTypePaid')}
                              </span>

                              {accessRecord?.expiresAt ? (
                                <span className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1 font-inter">
                                  <Clock className="w-3 h-3 text-amber-500" />
                                  {t('expiresOn')} {new Date(accessRecord.expiresAt).toLocaleDateString(language === 'bn' ? 'bn-BD' : 'en-US')}
                                </span>
                              ) : (
                                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                                  ✓ {t('lifetimeAccess')}
                                </span>
                              )}
                            </div>
                            {accessRecord?.adminNote && (
                              <div className="text-[11px] text-[var(--text-secondary)] italic mt-1">
                                {t('adminNotePrefix')} {accessRecord.adminNote}
                              </div>
                            )}
                          </div>

                          {/* Revoke Access Button */}
                          <button
                            onClick={() => handleRevokeSingle(accessRecord?.id || `acc_${course.id}`, course.id)}
                            className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500 text-rose-600 hover:text-white dark:text-rose-400 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs"
                            title={t('revokeAccessBtn')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{t('revokeAccessBtn')}</span>
                          </button>
                        </div>

                        {/* Progress Bar */}
                        <div>
                          <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)] mb-1">
                            <span>{t('progressLabel')} {progressPct}%</span>
                            <span className="font-inter">
                              {completedClassesCount} / {totalClasses} {t('classesCompletedOfTotal')}
                            </span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-[var(--border-color)] overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-[var(--brand-primary)] to-emerald-500 rounded-full transition-all duration-500"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              </div>
            </AnimatedView>

            {/* 4. Student Devices & Login Sessions Management */}
            <AnimatedView staggerIndex={2}>
              <StudentSessionsManagementCard student={selectedStudent} />
            </AnimatedView>

            {/* 5. Complete Student Purchase & Access Logs Table */}
            <AnimatedView staggerIndex={3}>
              <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-3 shadow-sm">
              <h3 className="nx-card-title text-[var(--text-heading)]">
                {t('accessHistoryAuditTitle')}
              </h3>

              {studentAccessRecords.length === 0 ? (
                <div className="text-xs text-[var(--text-secondary)] text-center py-4">
                  {t('noHistoryFound')}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-color)] text-[var(--text-secondary)]">
                        <th className="pb-2 font-semibold">{t('colCourse')}</th>
                        <th className="pb-2 font-semibold">{t('colType')}</th>
                        <th className="pb-2 font-semibold">{t('colStatus')}</th>
                        <th className="pb-2 font-semibold text-right">{t('colDate')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-color)]">
                      {studentAccessRecords.map((rec) => (
                        <tr key={rec.id}>
                          <td className="py-2.5 font-medium text-[var(--text-heading)]">
                            {language === 'bn' ? (rec.courseTitleBn || rec.courseTitle) : (rec.courseTitle || rec.courseTitleBn)}
                          </td>
                          <td className="py-2.5">
                            <span className="text-[11px] font-semibold">{rec.accessType === 'purchase' ? t('accessTypePaid') : t('accessTypeAdmin')}</span>
                          </td>
                          <td className="py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                                rec.status === 'active'
                                  ? 'bg-emerald-500/10 text-emerald-600'
                                  : 'bg-rose-500/10 text-rose-600'
                              }`}
                            >
                              {rec.status === 'active' ? t('statusActive') : t('statusRevoked')}
                            </span>
                          </td>
                          <td className="py-2.5 text-right font-inter text-[var(--text-secondary)]">
                            {rec.grantedAt ? new Date(rec.grantedAt).toLocaleDateString(language === 'bn' ? 'bn-BD' : 'en-US') : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              </div>
            </AnimatedView>
          </div>
        )}
      </div>

      {/* 5. Grant Course Access Modal */}
      {isGrantModalOpen && selectedStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm overflow-hidden overscroll-none">
          <div className="w-full max-w-lg p-6 rounded-3xl glass-modal bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {t('grantModalTitle')}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {t('studentPrefix')} <span className="font-bold text-[var(--brand-primary)]">{selectedStudent.name}</span> ({selectedStudent.accountNumber})
                </p>
              </div>
              <button
                onClick={() => setIsGrantModalOpen(false)}
                className="p-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleGrantAccessSubmit} className="space-y-4">
              {/* Select Courses & Amount Received */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5">
                  {t('selectCoursesLabel')}
                </label>
                <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                  {courses.map((course) => {
                    const isAlreadyEnrolled = selectedStudent.enrolledCourseIds?.includes(course.id);
                    const isChecked = grantCourseIds.includes(course.id);
                    const courseTypeVal = course.courseType || (course.category === 'hsc_science' ? 'HSC' : 'SSC');
                    const defaultCoursePrice = resolveCoursePricing(course).effectivePrice;
                    const currentAmount =
                      grantCourseAmounts[course.id] !== undefined
                        ? grantCourseAmounts[course.id]
                        : defaultCoursePrice;

                    const catBadgeLabel = language === 'bn'
                      ? (course.categoryLabelBn || course.courseType || course.category || 'কোর্স')
                      : (course.categoryLabelEn || course.courseType || course.category || 'Course');

                    return (
                      <div
                        key={course.id}
                        className={`p-3 rounded-2xl border transition-all ${
                          isChecked
                            ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] shadow-xs'
                            : 'bg-[var(--surface-secondary)] border-[var(--border-color)] hover:border-[var(--brand-primary)]/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <label className="flex items-start gap-2.5 min-w-0 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={isAlreadyEnrolled}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setGrantCourseIds((prev) => [...prev, course.id]);
                                  if (grantCourseAmounts[course.id] === undefined) {
                                    let suggestedPrice = defaultCoursePrice;
                                    if (
                                      (!selectedStudent.pendingReferralCourseId || selectedStudent.pendingReferralCourseId === course.id)
                                    ) {
                                      let discAmt = 0;
                                      if (selectedStudent.pendingReferralDiscountType === 'fixed' && selectedStudent.pendingReferralDiscountAmount) {
                                        discAmt = Math.min(defaultCoursePrice, selectedStudent.pendingReferralDiscountAmount);
                                      } else if (selectedStudent.pendingReferralDiscountRate) {
                                        discAmt = Math.round(defaultCoursePrice * (selectedStudent.pendingReferralDiscountRate / 100));
                                      }
                                      suggestedPrice = Math.max(0, defaultCoursePrice - discAmt);
                                    }
                                    setGrantCourseAmounts((prev) => ({
                                      ...prev,
                                      [course.id]: suggestedPrice,
                                    }));
                                  }
                                } else {
                                  setGrantCourseIds((prev) => prev.filter((id) => id !== course.id));
                                }
                              }}
                              className="mt-0.5 rounded text-[var(--brand-primary)] focus:ring-[var(--brand-primary)]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold uppercase tracking-wider bg-[var(--surface-primary)] text-[var(--brand-primary)] border border-[var(--border-color)]">
                                  {catBadgeLabel}
                                </span>
                                <span className="text-xs font-bold text-[var(--text-heading)] line-clamp-1">
                                  {language === 'bn' ? (course.titleBn || course.title) : (course.title || course.titleBn)}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 mt-1 text-[11px] text-[var(--text-secondary)] font-inter">
                                <span>
                                  {t('feePrefix')} ৳ {defaultCoursePrice.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US')}
                                </span>
                              </div>
                            </div>
                          </label>

                          {isAlreadyEnrolled ? (
                            <span className="text-[11px] font-bold text-emerald-600 bg-emerald-500/10 px-2.5 py-1 rounded-full shrink-0">
                              {t('alreadyActiveBadge')}
                            </span>
                          ) : null}
                        </div>

                        {/* Amount Received / Paid Amount input for selected course */}
                        {isChecked && !isAlreadyEnrolled && (
                          <div className="mt-2.5 pt-2.5 border-t border-[var(--border-color)]/60 flex items-center justify-between gap-3">
                            <label className="text-[11px] font-semibold text-[var(--text-heading)] shrink-0 flex items-center gap-1">
                              <span>{t('amountReceivedLabel')}:</span>
                            </label>
                            <div className="relative max-w-[150px] w-full">
                              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-[var(--brand-primary)]">
                                ৳
                              </span>
                              <input
                                type="number"
                                min="0"
                                required
                                value={currentAmount}
                                onChange={(e) => {
                                  const val = e.target.value === '' ? 0 : Number(e.target.value);
                                  setGrantCourseAmounts((prev) => ({
                                    ...prev,
                                    [course.id]: val,
                                  }));
                                }}
                                placeholder="0"
                                className="w-full pl-7 pr-3 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-bold font-inter text-[var(--text-heading)] focus:border-[var(--brand-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--brand-primary)]"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Expiry Options */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5">
                  {t('accessDurationLabel')}
                </label>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  {[
                    { id: 'lifetime', label: t('durationLifetime') },
                    { id: '1month', label: t('duration1Month') },
                    { id: '3months', label: t('duration3Months') },
                    { id: '6months', label: t('duration6Months') },
                    { id: '1year', label: t('duration1Year') },
                    { id: 'custom', label: t('durationCustom') },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setExpiryPreset(opt.id as any)}
                      className={`py-2 px-2.5 rounded-xl border text-center font-medium transition-all ${
                        expiryPreset === opt.id
                          ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)] shadow-2xs'
                          : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border-[var(--border-color)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {expiryPreset === 'custom' && (
                  <div className="mt-2">
                    <input
                      type="date"
                      value={customExpiryDate}
                      onChange={(e) => setCustomExpiryDate(e.target.value)}
                      className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)]"
                    />
                  </div>
                )}
              </div>

              {/* Admin Note */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5">
                  {t('adminNoteLabel')}
                </label>
                <input
                  type="text"
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder={t('adminNotePlaceholder')}
                  className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs text-[var(--text-primary)] border border-[var(--border-color)] focus:outline-none focus:border-[var(--brand-primary)]"
                />
              </div>

              {/* Actions */}
              <div className="pt-3 border-t border-[var(--border-color)] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsGrantModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  type="submit"
                  disabled={grantCourseIds.length === 0 || isSubmitting}
                  className="px-5 py-2.5 rounded-xl btn-nexora-primary text-xs font-semibold shadow-md active:scale-95 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <span>{t('grantingBtn')}</span>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>{t('confirmGrantBtn')} ({grantCourseIds.length} {t('coursesCountUnit')})</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
