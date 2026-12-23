import React, { useState, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { CourseAccessItem } from '../../types';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  Search,
  Filter,
  ShieldCheck,
  Receipt,
  Clock,
  CheckCircle2,
  XCircle,
  FileSpreadsheet,
} from 'lucide-react';

interface AdminAccessLogsTabProps {
  accessRecords: CourseAccessItem[];
  isSuperAdmin?: boolean;
}

export const AdminAccessLogsTab: React.FC<AdminAccessLogsTabProps> = ({ accessRecords, isSuperAdmin = false }) => {
  const { language, t } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'revoked'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'purchase' | 'admin_granted'>('all');

  const filteredLogs = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return accessRecords.filter((rec) => {
      if (statusFilter !== 'all' && rec.status !== statusFilter) return false;
      if (typeFilter !== 'all' && rec.accessType !== typeFilter) return false;
      if (!q) return true;

      const nameMatch = (rec.studentName || '').toLowerCase().includes(q);
      const emailMatch = (rec.studentEmail || '').toLowerCase().includes(q);
      const idMatch = (rec.studentId || '').toLowerCase().includes(q);
      const courseMatch = (rec.courseTitle || '').toLowerCase().includes(q);
      const noteMatch = (rec.adminNote || '').toLowerCase().includes(q);

      return nameMatch || emailMatch || idMatch || courseMatch || noteMatch;
    });
  }, [accessRecords, searchQuery, statusFilter, typeFilter]);

  return (
    <div id="admin-access-logs-tab" className="space-y-6">
      {/* Search & Filters */}
      <AnimatedView>
        <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row gap-3 items-center justify-between shadow-sm">
          <div className="relative w-full md:max-w-md">
            <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('searchLogsPlaceholder')}
              className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] text-xs text-[var(--text-primary)] border border-[var(--border-color)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            {/* Status Filter */}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="p-2 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-medium"
            >
              <option value="all">{t('filterAllStatus')}</option>
              <option value="active">{t('filterActiveStatus')}</option>
              <option value="revoked">{t('filterRevokedStatus')}</option>
            </select>

            {/* Type Filter */}
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as any)}
              className="p-2 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-medium"
            >
              <option value="all">{t('filterAllTypes')}</option>
              <option value="purchase">{t('filterPurchaseType')}</option>
              <option value="admin_granted">{t('filterAdminType')}</option>
            </select>
          </div>
        </div>
      </AnimatedView>

      {/* Logs Table */}
      <AnimatedView staggerIndex={1}>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4 shadow-sm">
        <h3 className="nx-h3 text-[var(--text-heading)]">
          {t('completeAuditTrailTitle')} ({filteredLogs.length} {t('recordsCountUnit')})
        </h3>

        {filteredLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
            {t('noLogsFound')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-color)] text-[var(--text-secondary)]">
                  <th className="pb-3 font-semibold">{t('colStudent')}</th>
                  <th className="pb-3 font-semibold">{t('colCourseName')}</th>
                  <th className="pb-3 font-semibold text-center">{t('colAccessType')}</th>
                  <th className="pb-3 font-semibold text-center">{t('colStatus')}</th>
                  <th className="pb-3 font-semibold">{t('colGrantedByNote')}</th>
                  <th className="pb-3 font-semibold text-right">{t('colDateTime')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color)]">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[var(--surface-secondary)]/50 transition-colors">
                    <td className="py-3 pr-2">
                      <span className="font-semibold text-[var(--text-heading)] block">{log.studentName || log.studentEmail}</span>
                      <span className="text-[11px] font-mono text-[var(--brand-primary)] font-bold">{log.studentId}</span>
                    </td>
                    <td className="py-3 pr-2 font-medium text-[var(--text-heading)]">
                      {language === 'bn' ? (log.courseTitleBn || log.courseTitle) : (log.courseTitle || log.courseTitleBn)}
                    </td>
                    <td className="py-3 text-center">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                          log.accessType === 'purchase'
                            ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                            : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {log.accessType === 'purchase' ? t('accessTypePaid') : t('accessTypeAdmin')}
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
                    <td className="py-3 pr-2 text-[11px] text-[var(--text-secondary)]">
                      <div>{log.grantedBy || 'System'}</div>
                      {log.adminNote && <div className="italic text-[11px] text-[var(--text-muted)]">"{log.adminNote}"</div>}
                    </td>
                    <td className="py-3 text-right font-inter text-[11px] text-[var(--text-secondary)]">
                      {log.grantedAt ? new Date(log.grantedAt).toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US') : '—'}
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
  );
};
