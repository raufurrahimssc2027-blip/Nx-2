import React, { useState, useEffect, useCallback } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { UserProfile, UserSession } from '../../types';
import {
  subscribeStudentSessionsAdmin,
  getStudentSessionsAdmin,
  revokeStudentSessionAdmin,
  revokeAllStudentSessionsAdmin,
  MAX_ACTIVE_SESSIONS,
} from '../../lib/sessionService';
import { SOLE_SUPER_ADMIN_EMAIL, normalizeEmail, isSuperAdminProfile } from '../../lib/studentIdentity';
import {
  Smartphone,
  Monitor,
  Laptop,
  Globe,
  LogOut,
  Trash2,
  RefreshCw,
  Shield,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Clock,
  Calendar,
  CheckCircle2,
  XCircle,
  Eye,
  X,
  HardDrive,
  Info,
} from 'lucide-react';

interface StudentSessionsManagementCardProps {
  student: UserProfile;
}

export const StudentSessionsManagementCard: React.FC<StudentSessionsManagementCardProps> = ({
  student,
}) => {
  const { language } = useLanguage();
  const { currentUser, showToast } = useApp();
  const isBn = language === 'bn';

  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionInProgress, setActionInProgress] = useState(false);

  // Modals state
  const [inspectSession, setInspectSession] = useState<UserSession | null>(null);
  const [sessionToRevoke, setSessionToRevoke] = useState<UserSession | null>(null);
  const [isRevokeAllOpen, setIsRevokeAllOpen] = useState(false);

  // Super Admin Check
  const currentEmail = normalizeEmail(currentUser?.email);
  const isSuperAdmin = isSuperAdminProfile(currentUser);
  const isTargetSuperAdmin = isSuperAdminProfile(student);

  const studentUid = student.uid || student.id;

  // Real-time listener on student sessions
  useEffect(() => {
    if (!studentUid) {
      setSessions([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsubscribe = subscribeStudentSessionsAdmin(studentUid, (updatedList) => {
      setSessions(updatedList);
      setLoading(false);
    });

    return () => {
      unsubscribe();
    };
  }, [studentUid]);

  // Manual refresh
  const handleManualRefresh = useCallback(async () => {
    if (!studentUid || refreshing) return;
    setRefreshing(true);
    try {
      const freshList = await getStudentSessionsAdmin(studentUid);
      setSessions(freshList);
      showToast?.(
        isBn ? 'সেশন তালিকা সফলভাবে রিফ্রেশ হয়েছে' : 'Sessions refreshed successfully',
        'success'
      );
    } catch (e: any) {
      console.warn('[StudentSessions] Manual refresh notice:', e);
      showToast?.(e?.message || (isBn ? 'সেশন লোড করা যায়নি' : 'Failed to load sessions'), 'error');
    } finally {
      setRefreshing(false);
    }
  }, [studentUid, refreshing, isBn, showToast]);

  // Handle single session revoke
  const handleConfirmRevokeSingle = async () => {
    if (!sessionToRevoke || !studentUid || actionInProgress) return;
    if (!isSuperAdmin) {
      showToast?.(
        isBn
          ? 'শুধুমাত্র সুপার অ্যাডমিন ডিভাইস রিমুভ করতে পারবেন'
          : 'Only Super Admin can remove devices',
        'error'
      );
      setSessionToRevoke(null);
      return;
    }

    setActionInProgress(true);
    try {
      const ok = await revokeStudentSessionAdmin(
        studentUid,
        sessionToRevoke.id,
        `admin_force_logout_by_${currentEmail || 'admin'}`
      );
      if (ok) {
        showToast?.(
          isBn
            ? `${sessionToRevoke.deviceName || 'ডিভাইসটি'} সফলভাবে রিমুভ ও লগআউট করা হয়েছে`
            : `${sessionToRevoke.deviceName || 'Device'} was revoked and logged out`,
          'success'
        );
      } else {
        showToast?.(
          isBn ? 'সেশন রিমুভ করা সম্ভব হয়নি' : 'Failed to revoke session',
          'error'
        );
      }
    } catch (err: any) {
      showToast?.(err?.message || 'Error revoking session', 'error');
    } finally {
      setActionInProgress(false);
      setSessionToRevoke(null);
    }
  };

  // Handle revoke all sessions
  const handleConfirmRevokeAll = async () => {
    if (!studentUid || actionInProgress) return;
    if (!isSuperAdmin) {
      showToast?.(
        isBn
          ? 'শুধুমাত্র সুপার অ্যাডমিন সকল ডিভাইস লগআউট করতে পারবেন'
          : 'Only Super Admin can logout all devices',
        'error'
      );
      setIsRevokeAllOpen(false);
      return;
    }

    setActionInProgress(true);
    try {
      const ok = await revokeAllStudentSessionsAdmin(
        studentUid,
        `admin_logout_all_by_${currentEmail || 'admin'}`
      );
      if (ok) {
        showToast?.(
          isBn
            ? 'শিক্ষার্থীর সকল সক্রিয় ডিভাইস থেকে সফলভাবে লগআউট করা হয়েছে'
            : 'Successfully logged out all devices for this student',
          'success'
        );
      } else {
        showToast?.(
          isBn ? 'সকল ডিভাইস লগআউট করা সম্ভব হয়নি' : 'Failed to revoke all devices',
          'error'
        );
      }
    } catch (err: any) {
      showToast?.(err?.message || 'Error revoking all sessions', 'error');
    } finally {
      setActionInProgress(false);
      setIsRevokeAllOpen(false);
    }
  };

  const activeSessions = sessions.filter((s) => s.isActive && s.status !== 'revoked');
  const previousSessions = sessions.filter((s) => !s.isActive || s.status === 'revoked');

  const getDeviceIcon = (type?: string, platform?: string) => {
    const p = (type || platform || '').toLowerCase();
    if (p.includes('android')) return <Smartphone className="w-5 h-5 text-emerald-500" />;
    if (p.includes('ios') || p.includes('iphone') || p.includes('ipad'))
      return <Smartphone className="w-5 h-5 text-indigo-500" />;
    if (p.includes('windows')) return <Monitor className="w-5 h-5 text-blue-500" />;
    if (p.includes('mac')) return <Laptop className="w-5 h-5 text-purple-500" />;
    if (p.includes('linux')) return <Monitor className="w-5 h-5 text-amber-500" />;
    return <Globe className="w-5 h-5 text-[var(--brand-primary)]" />;
  };

  const formatTimestamp = (iso?: string | null) => {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return iso;
      return d.toLocaleString(isBn ? 'bn-BD' : 'en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-5 shadow-sm">
      {/* 1. Header with Title & Action Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/20">
              <HardDrive className="w-4 h-4" />
            </div>
            <h3 className="text-sm sm:text-base font-bold text-[var(--text-heading)]">
              {isBn ? 'ডিভাইস ও লগইন সেশন' : 'Devices & Login Sessions'}
            </h3>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            {isBn
              ? 'শিক্ষার্থীর সক্রিয় ডিভাইস, প্ল্যাটফর্ম এবং লগইন সেশন পরিচালনা করুন'
              : "Manage student's active devices, platforms, and login sessions"}
          </p>
        </div>

        {/* Action Buttons: Refresh & Logout All */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleManualRefresh}
            disabled={refreshing || loading}
            title={isBn ? 'তালিকা রিফ্রেশ করুন' : 'Refresh sessions list'}
            className="p-2 sm:px-3 sm:py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-heading)] text-xs font-semibold border border-[var(--border-color)] transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
          </button>

          <button
            onClick={() => setIsRevokeAllOpen(true)}
            disabled={activeSessions.length === 0 || actionInProgress || !isSuperAdmin}
            title={
              !isSuperAdmin
                ? isBn
                  ? 'শুধুমাত্র সুপার অ্যাডমিনের অনুমতি আছে'
                  : 'Requires Super Admin privileges'
                : isBn
                ? 'সকল সক্রিয় ডিভাইস লগআউট করুন'
                : 'Logout student from all devices'
            }
            className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer ${
              activeSessions.length > 0 && isSuperAdmin
                ? 'bg-rose-500/10 hover:bg-rose-500 text-rose-600 hover:text-white border border-rose-500/30'
                : 'bg-[var(--surface-secondary)] text-[var(--text-muted)] border border-[var(--border-color)] opacity-60 cursor-not-allowed'
            }`}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{isBn ? 'সকল ডিভাইস থেকে লগআউট' : 'Logout From All Devices'}</span>
          </button>
        </div>
      </div>

      {/* 2. Permission Notice for Non-Super Admin */}
      {!isSuperAdmin && (
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 flex-shrink-0 mt-0.5 text-amber-500" />
          <div className="space-y-0.5">
            <span className="font-bold">
              {isBn ? 'শুধুমাত্র সুপার অ্যাডমিন অনুমতি' : 'Super Admin Permission Notice'}
            </span>
            <p className="text-[11px] opacity-90">
              {isBn
                ? `শিক্ষার্থীর সেশন বা ডিভাইস ফোর্স লগআউট করার অধিকার শুধুমাত্র প্রধান সুপার অ্যাডমিন (${SOLE_SUPER_ADMIN_EMAIL})-এর রয়েছে। বর্তমান মোডটি কেবল তথ্য দেখার জন্য।`
                : `Only Super Admin (${SOLE_SUPER_ADMIN_EMAIL}) can force logout or revoke student devices. Currently in read-only view.`}
            </p>
          </div>
        </div>
      )}

      {/* 3. Session Statistics Badges */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div className="px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>
            {isBn ? 'সক্রিয় সেশন' : 'Active Sessions'}: {activeSessions.length} /{' '}
            {isTargetSuperAdmin ? (isBn ? 'আনলিমিটেড' : 'Unlimited') : MAX_ACTIVE_SESSIONS}
          </span>
        </div>
        <div className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-secondary)] font-medium flex items-center gap-1.5">
          <Clock className="w-3.5 h-3.5" />
          <span>
            {isBn ? 'পূর্ববর্তী / মেয়াদোত্তীর্ণ' : 'Previous / Expired'}: {previousSessions.length}
          </span>
        </div>
        <div className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-secondary)] font-mono text-[11px] ml-auto">
          UID: <span className="text-[var(--text-heading)]">{studentUid.slice(0, 10)}...</span>
        </div>
      </div>

      {/* 4. Device Cards Grid */}
      {loading ? (
        <div className="py-8 text-center space-y-2">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-[var(--brand-primary)]" />
          <p className="text-xs text-[var(--text-secondary)]">
            {isBn ? 'ডিভাইস সেশন লোড হচ্ছে...' : 'Loading device sessions...'}
          </p>
        </div>
      ) : sessions.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-center space-y-2">
          <Smartphone className="w-8 h-8 mx-auto text-[var(--text-muted)]" />
          <p className="text-xs font-semibold text-[var(--text-heading)]">
            {isBn ? 'কোনো লগইন সেশন পাওয়া যায়নি' : 'No Login Sessions Found'}
          </p>
          <p className="text-[11px] text-[var(--text-secondary)] max-w-sm mx-auto">
            {isBn
              ? 'এই শিক্ষার্থীর অ্যাকাউন্টে এখনও কোনো ডিভাইস থেকে সফল লগইন তথ্য রেকর্ড করা হয়নি।'
              : 'No login sessions have been recorded for this student account yet.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {sessions.map((sess) => {
            const isActive = sess.isActive && sess.status !== 'revoked';
            const isRevoked = !sess.isActive || sess.status === 'revoked';
            const isExpired = sess.status === 'expired';

            return (
              <div
                key={sess.id}
                className={`p-4 rounded-2xl border transition-all space-y-3 relative overflow-hidden ${
                  isActive
                    ? 'bg-[var(--surface-secondary)] border-emerald-500/30 hover:border-emerald-500/50 shadow-xs'
                    : 'bg-[var(--surface-secondary)]/60 border-[var(--border-color)] opacity-85'
                }`}
              >
                {/* Status Indicator Bar */}
                <div
                  className={`absolute top-0 left-0 right-0 h-1 ${
                    isActive
                      ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                      : isRevoked
                      ? 'bg-rose-500/50'
                      : 'bg-amber-500/50'
                  }`}
                />

                {/* Device Title & Status Badge */}
                <div className="flex items-start justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-2xs flex-shrink-0">
                      {getDeviceIcon(sess.deviceType, sess.platform)}
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] truncate">
                        {sess.deviceName || sess.deviceInfo || 'Unknown Device'}
                      </h4>
                      <p className="text-[11px] text-[var(--text-secondary)] truncate">
                        {sess.os || 'Unknown OS'} • {sess.browser || 'Browser'}
                      </p>
                    </div>
                  </div>

                  {/* Status Badge */}
                  <div className="flex-shrink-0">
                    {isActive ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        {isBn ? 'সক্রিয়' : 'Active'}
                      </span>
                    ) : isRevoked ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 flex items-center gap-1">
                        <XCircle className="w-2.5 h-2.5" />
                        {isBn ? 'বাতিলকৃত' : 'Revoked'}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5" />
                        {isBn ? 'মেয়াদোত্তীর্ণ' : 'Expired'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Device Details Grid */}
                <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 border-t border-[var(--border-color)]/60">
                  <div className="space-y-0.5">
                    <span className="text-[var(--text-secondary)] block text-[10px]">
                      {isBn ? 'ডিভাইস আইডি' : 'Device Identifier'}
                    </span>
                    <span className="font-mono font-bold text-[var(--brand-primary)] bg-[var(--surface-primary)] px-2 py-0.5 rounded-md border border-[var(--border-color)] inline-block">
                      {sess.deviceId || `DEV-${sess.id.slice(-8).toUpperCase()}`}
                    </span>
                  </div>

                  <div className="space-y-0.5">
                    <span className="text-[var(--text-secondary)] block text-[10px]">
                      {isBn ? 'অ্যাপ ভার্সন' : 'App Version'}
                    </span>
                    <span className="font-inter font-semibold text-[var(--text-heading)]">
                      {sess.appVersion || 'Web 1.0.0'}
                    </span>
                  </div>

                  <div className="space-y-0.5">
                    <span className="text-[var(--text-secondary)] block text-[10px]">
                      {isBn ? 'লগইন সময়' : 'Login Date'}
                    </span>
                    <span className="font-inter text-[var(--text-secondary)] truncate block">
                      {formatTimestamp(sess.createdAt)}
                    </span>
                  </div>

                  <div className="space-y-0.5">
                    <span className="text-[var(--text-secondary)] block text-[10px]">
                      {isBn ? 'সর্বশেষ সক্রিয়' : 'Last Active'}
                    </span>
                    <span className="font-inter text-[var(--text-heading)] font-medium truncate block">
                      {formatTimestamp(sess.lastActiveAt)}
                    </span>
                  </div>
                </div>

                {/* Revocation Information (if revoked) */}
                {isRevoked && (sess.revokedAt || sess.revokedReason) && (
                  <div className="p-2 rounded-xl bg-rose-500/5 border border-rose-500/15 text-[10px] text-rose-600 dark:text-rose-400 space-y-0.5">
                    <div className="font-semibold flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      <span>{isBn ? 'সেশন বাতিলের তথ্য:' : 'Revocation details:'}</span>
                    </div>
                    <div className="opacity-90">
                      {sess.revokedAt && (
                        <span>{formatTimestamp(sess.revokedAt)} • </span>
                      )}
                      <span>{sess.revokedReason || 'Admin force logout'}</span>
                      {sess.revokedBy && <span> ({sess.revokedBy})</span>}
                    </div>
                  </div>
                )}

                {/* Action Buttons: View Details & Remove Device */}
                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-color)]/60">
                  <button
                    onClick={() => setInspectSession(sess)}
                    className="px-2.5 py-1.5 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--border-color)] text-[var(--text-secondary)] hover:text-[var(--text-heading)] text-xs font-semibold border border-[var(--border-color)] transition-all flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{isBn ? 'বিস্তারিত' : 'View Details'}</span>
                  </button>

                  {isActive && (
                    <button
                      onClick={() => setSessionToRevoke(sess)}
                      disabled={!isSuperAdmin || actionInProgress}
                      title={
                        !isSuperAdmin
                          ? isBn
                            ? 'শুধুমাত্র সুপার অ্যাডমিনের অনুমতি আছে'
                            : 'Requires Super Admin privileges'
                          : isBn
                          ? 'এই ডিভাইসটি অবিলম্বে লগআউট করুন'
                          : 'Force logout this device'
                      }
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1 cursor-pointer shadow-2xs ${
                        isSuperAdmin
                          ? 'bg-rose-500/10 hover:bg-rose-500 text-rose-600 hover:text-white border border-rose-500/20'
                          : 'bg-[var(--surface-primary)] text-[var(--text-muted)] border border-[var(--border-color)] opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{isBn ? 'ডিভাইস সরান' : 'Remove This Device'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 1: VIEW SESSION DETAILS MODAL                               */}
      {/* ================================================================= */}
      {inspectSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-hidden overscroll-none">
          <div className="relative w-full max-w-lg p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-2xl space-y-5 max-h-[90dvh] overflow-y-auto overscroll-contain">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)]">
                  {getDeviceIcon(inspectSession.deviceType, inspectSession.platform)}
                </div>
                <div>
                  <h3 className="text-base font-bold text-[var(--text-heading)]">
                    {isBn ? 'সেশনের বিস্তারিত তথ্য' : 'Session & Device Details'}
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {inspectSession.deviceName || 'Device'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setInspectSession(null)}
                className="p-2 rounded-xl hover:bg-[var(--border-color)] text-[var(--text-secondary)] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Metadata Table */}
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                <span className="text-[var(--text-secondary)]">{isBn ? 'ডিভাইস নাম / মডেল' : 'Device Name / Model'}</span>
                <span className="font-semibold text-[var(--text-heading)] text-right">
                  {inspectSession.deviceName || inspectSession.deviceInfo || '—'}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                <span className="text-[var(--text-secondary)]">{isBn ? 'প্ল্যাটফর্ম টাইপ' : 'Device Type'}</span>
                <span className="font-semibold text-[var(--text-heading)] uppercase text-right">
                  {inspectSession.deviceType || inspectSession.platform || '—'}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                <span className="text-[var(--text-secondary)]">{isBn ? 'অপারেটিং সিস্টেম' : 'Operating System'}</span>
                <span className="font-semibold text-[var(--text-heading)] text-right">
                  {inspectSession.os || '—'}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                <span className="text-[var(--text-secondary)]">{isBn ? 'ব্রাউজার / ক্লায়েন্ট' : 'Browser / Client'}</span>
                <span className="font-semibold text-[var(--text-heading)] text-right">
                  {inspectSession.browser || '—'}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                <span className="text-[var(--text-secondary)]">{isBn ? 'নেক্সোরা অ্যাপ সংস্করণ' : 'Nexora App Version'}</span>
                <span className="font-semibold text-[var(--text-heading)] text-right">
                  {inspectSession.appVersion || 'Web'}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                <span className="text-[var(--text-secondary)]">{isBn ? 'ডিভাইস আইডেন্টিফায়ার' : 'Device Identifier'}</span>
                <span className="font-mono font-bold text-[var(--brand-primary)] bg-[var(--surface-secondary)] px-2 py-0.5 rounded border border-[var(--border-color)] text-right">
                  {inspectSession.deviceId || `DEV-${inspectSession.id.slice(-8).toUpperCase()}`}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                <span className="text-[var(--text-secondary)]">{isBn ? 'সেশন আইডি' : 'Session ID'}</span>
                <span className="font-mono text-[11px] text-[var(--text-secondary)] truncate max-w-[200px] text-right">
                  {inspectSession.id}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                <span className="text-[var(--text-secondary)]">{isBn ? 'লগইন সময়' : 'Login Date & Time'}</span>
                <span className="font-semibold text-[var(--text-heading)] text-right">
                  {formatTimestamp(inspectSession.createdAt)}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                <span className="text-[var(--text-secondary)]">{isBn ? 'সর্বশেষ সক্রিয় সময়' : 'Last Active Date & Time'}</span>
                <span className="font-semibold text-[var(--text-heading)] text-right">
                  {formatTimestamp(inspectSession.lastActiveAt)}
                </span>
              </div>

              <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                <span className="text-[var(--text-secondary)]">{isBn ? 'সেশন স্ট্যাটাস' : 'Session Status'}</span>
                <span className="font-bold text-right">
                  {inspectSession.isActive ? (
                    <span className="text-emerald-500">Active</span>
                  ) : inspectSession.status === 'revoked' ? (
                    <span className="text-rose-500">Revoked</span>
                  ) : (
                    <span className="text-amber-500">Expired</span>
                  )}
                </span>
              </div>

              {inspectSession.revokedAt && (
                <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                  <span className="text-[var(--text-secondary)]">{isBn ? 'বাতিলের সময়' : 'Revoked At'}</span>
                  <span className="font-semibold text-rose-500 text-right">
                    {formatTimestamp(inspectSession.revokedAt)}
                  </span>
                </div>
              )}

              {inspectSession.revokedReason && (
                <div className="flex justify-between py-1.5 border-b border-[var(--border-color)]/60">
                  <span className="text-[var(--text-secondary)]">{isBn ? 'বাতিলের কারণ' : 'Revoked Reason'}</span>
                  <span className="font-semibold text-[var(--text-heading)] text-right">
                    {inspectSession.revokedReason}
                  </span>
                </div>
              )}

              {inspectSession.revokedBy && (
                <div className="flex justify-between py-1.5">
                  <span className="text-[var(--text-secondary)]">{isBn ? 'বাতিলকারী' : 'Revoked By'}</span>
                  <span className="font-semibold text-[var(--text-heading)] text-right">
                    {inspectSession.revokedBy}
                  </span>
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-color)]">
              <button
                onClick={() => setInspectSession(null)}
                className="px-4 py-2 rounded-2xl bg-[var(--surface-secondary)] hover:bg-[var(--border-color)] text-xs font-semibold text-[var(--text-heading)] transition-all cursor-pointer"
              >
                {isBn ? 'বন্ধ করুন' : 'Close'}
              </button>

              {inspectSession.isActive && isSuperAdmin && (
                <button
                  onClick={() => {
                    const toRevoke = inspectSession;
                    setInspectSession(null);
                    setSessionToRevoke(toRevoke);
                  }}
                  className="px-4 py-2 rounded-2xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer shadow-md"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isBn ? 'ডিভাইস ফোর্স লগআউট' : 'Force Logout Device'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 2: SINGLE DEVICE FORCE LOGOUT CONFIRMATION MODAL            */}
      {/* ================================================================= */}
      {sessionToRevoke && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-hidden overscroll-none">
          <div className="relative w-full max-w-md p-6 rounded-3xl glass-panel border border-rose-500/30 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto border border-rose-500/20">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-base font-bold text-[var(--text-heading)]">
                {isBn ? 'ডিভাইস ফোর্স লগআউট করবেন?' : 'Force Logout This Device?'}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {isBn
                  ? 'আপনি কি নিশ্চিত যে এই ডিভাইসটি অবিলম্বে রিমুভ ও লগআউট করতে চান?'
                  : 'Are you sure you want to immediately revoke and logout this device?'}
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">{isBn ? 'ডিভাইস:' : 'Device:'}</span>
                <span className="font-bold text-[var(--text-heading)]">
                  {sessionToRevoke.deviceName || sessionToRevoke.deviceInfo}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">{isBn ? 'ডিভাইস আইডি:' : 'Device ID:'}</span>
                <span className="font-mono text-[var(--brand-primary)]">
                  {sessionToRevoke.deviceId || `DEV-${sessionToRevoke.id.slice(-8).toUpperCase()}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">{isBn ? 'শিক্ষার্থী:' : 'Student:'}</span>
                <span className="font-medium text-[var(--text-heading)]">
                  {student.name} ({student.accountNumber})
                </span>
              </div>
            </div>

            <p className="text-[11px] text-rose-600 dark:text-rose-400 bg-rose-500/10 p-2.5 rounded-xl border border-rose-500/20 leading-relaxed">
              {isBn
                ? '⚠️ এই ডিভাইস থেকে শিক্ষার্থীর লগইন সেশন অবিলম্বে বন্ধ হয়ে যাবে এবং অ্যাপ তাকে স্বয়ংক্রিয়ভাবে লগইন স্ক্রিনে পাঠিয়ে দেবে। শিক্ষার্থীর কোর্স বা অগ্রগতি অপরিবর্তিত থাকবে।'
                : '⚠️ The student will be disconnected immediately on this device and redirected to login. Enrolled courses and learning progress will remain untouched.'}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSessionToRevoke(null)}
                disabled={actionInProgress}
                className="px-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-[var(--border-color)] text-xs font-semibold text-[var(--text-heading)] transition-all cursor-pointer"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleConfirmRevokeSingle}
                disabled={actionInProgress}
                className="px-4 py-2.5 rounded-2xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-semibold shadow-md active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {actionInProgress ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isBn ? 'হ্যাঁ, লগআউট করুন' : 'Confirm Force Logout'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODAL 3: LOGOUT ALL DEVICES CONFIRMATION MODAL                    */}
      {/* ================================================================= */}
      {isRevokeAllOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-hidden overscroll-none">
          <div className="relative w-full max-w-md p-6 rounded-3xl glass-panel border border-rose-500/30 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto border border-rose-500/20">
              <LogOut className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-base font-bold text-[var(--text-heading)]">
                {isBn ? 'সকল ডিভাইস থেকে লগআউট করবেন?' : 'Logout From All Devices?'}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {isBn
                  ? `আপনি কি নিশ্চিত যে ${student.name}-এর সকল সক্রিয় ডিভাইস সেশন বন্ধ করতে চান?`
                  : `Are you sure you want to revoke all active sessions for ${student.name}?`}
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">{isBn ? 'শিক্ষার্থী:' : 'Student:'}</span>
                <span className="font-bold text-[var(--text-heading)]">{student.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">{isBn ? 'স্টুডেন্ট আইডি:' : 'Student ID:'}</span>
                <span className="font-mono text-[var(--brand-primary)]">{student.accountNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">{isBn ? 'সক্রিয় সেশন সংখ্যা:' : 'Active Sessions:'}</span>
                <span className="font-bold text-rose-600 dark:text-rose-400">
                  {activeSessions.length} {isBn ? 'টি ডিভাইস' : 'devices'}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-rose-600 dark:text-rose-400 bg-rose-500/10 p-2.5 rounded-xl border border-rose-500/20 leading-relaxed">
              {isBn
                ? '⚠️ এটি শিক্ষার্থীর সমস্ত সক্রিয় ফোন, পিসি ও ব্রাউজার থেকে তাকে তাত্ক্ষণিকভাবে লগআউট করবে। অ্যাকাউন্টের কেনা কোর্স, রেফারেল ও অগ্রগতি সম্পূর্ণ অক্ষত থাকবে।'
                : '⚠️ This will immediately invalidate sessions on all active phones, tablets, and browsers. The student will be prompted to log in again. All course enrollments and progress remain intact.'}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsRevokeAllOpen(false)}
                disabled={actionInProgress}
                className="px-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] hover:bg-[var(--border-color)] text-xs font-semibold text-[var(--text-heading)] transition-all cursor-pointer"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={handleConfirmRevokeAll}
                disabled={actionInProgress}
                className="px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-md active:scale-95 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {actionInProgress ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LogOut className="w-3.5 h-3.5" />
                )}
                <span>{isBn ? 'সকল ডিভাইস লগআউট নিশ্চিত করুন' : 'Confirm Logout All'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
