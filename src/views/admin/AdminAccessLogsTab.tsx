import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { CourseAccessItem } from '../../types';
import { AnimatedView } from '../../components/common/AnimatedView';
import { normalizeEmail } from '../../lib/studentIdentity';
import {
  Search,
  UserCheck,
  Calendar,
} from 'lucide-react';

interface AdminAccessLogsTabProps {
  accessRecords: CourseAccessItem[];
  isSuperAdmin?: boolean;
  adminUid?: string;
  adminEmail?: string;
}

export const AdminAccessLogsTab: React.FC<AdminAccessLogsTabProps> = ({
  accessRecords,
  isSuperAdmin = false,
  adminUid = '',
  adminEmail = '',
}) => {
  const { language, t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'revoked'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'purchase' | 'admin_granted'>('all');

  const normAdminEmail = normalizeEmail(adminEmail);

  const isOwnedByCurrentAdmin = (rec: CourseAccessItem): boolean => {
    if (adminUid && rec.grantedByUid) {
      return rec.grantedByUid === adminUid;
    }
    const recEmail = normalizeEmail(rec.grantedByEmail || (rec as any).grantedBy);
    if (normAdminEmail && recEmail) {
      return recEmail === normAdminEmail;
    }
    return false;
  };

  // Defensively scope access logs so Normal Admin only sees records they personally granted
  const scopedLogs = useMemo(() => {
    if (isSuperAdmin) return accessRecords;
    return accessRecords.filter((rec) => isOwnedByCurrentAdmin(rec));
  }, [accessRecords, isSuperAdmin, adminUid, normAdminEmail]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return [...scopedLogs]
      .filter((rec) => {
        if (statusFilter !== 'all' && rec.status !== statusFilter) return false;
        if (typeFilter !== 'all' && rec.accessType !== typeFilter) return false;
        if (!q) return true;

        const nameMatch = (rec.studentName || '').toLowerCase().includes(q);
        const emailMatch = (rec.studentEmail || '').toLowerCase().includes(q);
        const idMatch = (rec.studentId || '').toLowerCase().includes(q);
        const courseMatch = (rec.courseTitle || rec.courseTitleBn || rec.courseName || '').toLowerCase().includes(q);
        const noteMatch = (rec.adminNote || '').toLowerCase().includes(q);
        const grantorMatch = isSuperAdmin
          ? `${rec.grantedByName || ''} ${rec.grantedByEmail || ''} ${rec.grantedBy || ''}`.toLowerCase().includes(q)
          : false;

        return nameMatch || emailMatch || idMatch || courseMatch || noteMatch || grantorMatch;
      })
      .sort((a, b) => new Date(b.grantedAt || 0).getTime() - new Date(a.grantedAt || 0).getTime());
  }, [scopedLogs, searchQuery, statusFilter, typeFilter, isSuperAdmin]);

  const activeCount = useMemo(() => scopedLogs.filter((r) => r.status === 'active').length, [scopedLogs]);
  const revokedCount = useMemo(() => scopedLogs.filter((r) => r.status === 'revoked').length, [scopedLogs]);

  const formatGrantedBy = (log: CourseAccessItem): string => {
    if (!isSuperAdmin) {
      return language === 'bn' ? 'আপনি দিয়েছেন' : 'Granted by you';
    }
    return log.grantedByName || log.grantedByEmail || log.grantedBy || 'System';
  };

  return (
    <div id="admin-access-logs-tab" className="space-y-5">
      {/* Search & Filters */}
      <AnimatedView>
        <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row gap-3 md:items-center justify-between shadow-sm">
          <div className="relative w-full md:max-w-md">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('searchLogsPlaceholder')}
              className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] text-xs text-[var(--text-primary)] border border-[var(--border-color)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="flex-1 sm:flex-initial px-3 py-2 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-medium text-[var(--text-primary)] cursor-pointer"
            >
              <option value="all">{t('filterAllStatus')}</option>
              <option value="active">{t('filterActiveStatus')}</option>
              <option value="revoked">{t('filterRevokedStatus')}</option>
            </select>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as any)}
              className="flex-1 sm:flex-initial px-3 py-2 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-medium text-[var(--text-primary)] cursor-pointer"
            >
              <option value="all">{t('filterAllTypes')}</option>
              <option value="purchase">{t('filterPurchaseType')}</option>
              <option value="admin_granted">{t('filterAdminType')}</option>
            </select>
          </div>
        </div>
      </AnimatedView>

      {/* Access History Container */}
      <AnimatedView staggerIndex={1}>
        <div className="p-4 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-[var(--border-color)]">
            <h3 className="nx-h3 text-[var(--text-heading)]">
              {isSuperAdmin
                ? t('completeAuditTrailTitle')
                : language === 'bn'
                ? 'আমার অ্যাক্সেস হিস্ট্রি'
                : 'My Access History'}
            </h3>
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] tabular-nums flex-wrap">
              <span>{filteredLogs.length} {t('recordsCountUnit')}</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                {activeCount} {t('statusActive')}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-rose-600 dark:text-rose-400 font-medium">
                {revokedCount} {t('statusRevoked')}
              </span>
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-secondary)]">
              {t('noLogsFound')}
            </div>
          ) : (
            <>
              {/* Mobile Card List */}
              <div className="md:hidden divide-y divide-[var(--border-color)]">
                {filteredLogs.map((log) => {
                  const courseTitle =
                    language === 'bn'
                      ? log.courseTitleBn || log.courseTitle || log.courseName
                      : log.courseTitle || log.courseName || log.courseTitleBn;
                  const grantedDate = log.grantedAt
                    ? new Date(log.grantedAt).toLocaleDateString(language === 'bn' ? 'bn-BD' : 'en-US', {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })
                    : '—';

                  return (
                    <div key={log.id} className="py-3.5 first:pt-1 last:pb-1 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-sm text-[var(--text-heading)] break-words">
                            {log.studentName || log.studentEmail || '—'}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--brand-primary)] font-semibold mt-0.5">
                            {log.studentId || log.studentEmail || '—'}
                          </div>
                        </div>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0 whitespace-nowrap ${
                            log.status === 'active'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {log.status === 'active' ? t('statusActive') : t('statusRevoked')}
                        </span>
                      </div>

                      <div className="text-xs font-medium text-[var(--text-primary)] break-words">
                        {courseTitle || '—'}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                        <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-300 font-medium">
                          <UserCheck className="w-3 h-3 shrink-0" />
                          <span>{formatGrantedBy(log)}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Calendar className="w-3 h-3 shrink-0" />
                          <span>{grantedDate}</span>
                        </span>
                        <span>
                          {log.accessType === 'purchase' ? t('accessTypePaid') : t('accessTypeAdmin')}
                        </span>
                      </div>

                      {log.adminNote && (
                        <div className="text-[11px] italic text-[var(--text-muted)] break-words">
                          &ldquo;{log.adminNote}&rdquo;
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-color)] text-[var(--text-secondary)]">
                      <th className="pb-3 pr-3 font-semibold">{t('colStudent')}</th>
                      <th className="pb-3 pr-3 font-semibold">{t('colCourseName')}</th>
                      <th className="pb-3 px-2 font-semibold text-center whitespace-nowrap">{t('colAccessType')}</th>
                      <th className="pb-3 px-2 font-semibold text-center whitespace-nowrap">{t('colStatus')}</th>
                      <th className="pb-3 px-2 font-semibold">{t('colGrantedByNote')}</th>
                      <th className="pb-3 pl-2 font-semibold text-right whitespace-nowrap">{t('colDateTime')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-color)]">
                    {filteredLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[var(--surface-secondary)]/50 transition-colors">
                        <td className="py-3 pr-3 align-top">
                          <span className="font-semibold text-[var(--text-heading)] block">
                            {log.studentName || log.studentEmail}
                          </span>
                          <span className="text-[11px] font-mono text-[var(--brand-primary)] font-semibold">
                            {log.studentId || log.studentEmail || '—'}
                          </span>
                        </td>
                        <td className="py-3 pr-3 font-medium text-[var(--text-heading)] align-top max-w-[260px] break-words">
                          {language === 'bn'
                            ? log.courseTitleBn || log.courseTitle || log.courseName
                            : log.courseTitle || log.courseName || log.courseTitleBn}
                        </td>
                        <td className="py-3 px-2 text-center align-top whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                              log.accessType === 'purchase'
                                ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                                : 'bg-violet-500/10 text-violet-600 dark:text-violet-300'
                            }`}
                          >
                            {log.accessType === 'purchase' ? t('accessTypePaid') : t('accessTypeAdmin')}
                          </span>
                        </td>
                        <td className="py-3 px-2 text-center align-top whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                              log.status === 'active'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {log.status === 'active' ? t('statusActive') : t('statusRevoked')}
                          </span>
                        </td>
                        <td className="py-3 px-2 text-[11px] text-[var(--text-secondary)] align-top">
                          <div className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
                            <UserCheck className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                            <span>{formatGrantedBy(log)}</span>
                          </div>
                          {log.adminNote && (
                            <div className="italic text-[11px] text-[var(--text-muted)] mt-0.5 max-w-[240px] break-words">
                              &ldquo;{log.adminNote}&rdquo;
                            </div>
                          )}
                        </td>
                        <td className="py-3 pl-2 text-right font-inter tabular-nums text-[11px] text-[var(--text-secondary)] align-top whitespace-nowrap">
                          {log.grantedAt ? new Date(log.grantedAt).toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </AnimatedView>
    </div>
  );
};
