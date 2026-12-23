import React, { useState, useEffect } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { UploaderRecord, UploaderPermissions, UserProfile } from '../../types';
import { fetchUploaders, saveUploader, setUploaderActiveStatus, removeUploaderRecord, DEFAULT_UPLOADER_PERMISSIONS } from '../../lib/uploaderService';
import { collection, query, orderBy, limit, getDocs } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  Search,
  UserCheck,
  Edit3,
  CheckCircle2,
  AlertTriangle,
  History,
  X,
  GraduationCap,
  Sparkles
} from 'lucide-react';

interface AdminUploaderManagerTabProps {
  allUsers?: UserProfile[];
}

export const AdminUploaderManagerTab: React.FC<AdminUploaderManagerTabProps> = ({ allUsers = [] }) => {
  const { language } = useLanguage();
  const { showToast, currentUser } = useApp();

  const [uploaders, setUploaders] = useState<UploaderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'students' | 'uploaders'>('all');

  // Audit logs state
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);

  // Dialog states for editing permissions
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUploader, setEditingUploader] = useState<UploaderRecord | null>(null);
  const [formPermissions, setFormPermissions] = useState<UploaderPermissions>(DEFAULT_UPLOADER_PERMISSIONS);
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    loadUploadersList();
    loadAuditLogs();
  }, []);

  const loadUploadersList = async () => {
    setLoading(true);
    const data = await fetchUploaders();
    setUploaders(data || []);
    setLoading(false);
  };

  const loadAuditLogs = async () => {
    try {
      setLoadingLogs(true);
      const q = query(collection(db, 'contentAuditLogs'), orderBy('createdAt', 'desc'), limit(50));
      const snap = await getDocs(q);
      const logs: any[] = [];
      snap.forEach((d) => logs.push(d.data()));
      setAuditLogs(logs);
    } catch (err) {
      console.error('[AdminUploaderManagerTab] Error loading audit logs:', err);
      setAuditLogs([]);
    } finally {
      setLoadingLogs(false);
    }
  };

  const uploaderMap = new Map<string, UploaderRecord>();
  const safeUploaders = Array.isArray(uploaders) ? uploaders : [];
  safeUploaders.forEach((u) => {
    if (u?.uid) uploaderMap.set(u.uid, u);
  });

  const handleMakeUploader = async (user: UserProfile) => {
    const uid = user.uid || user.id;
    if (!uid || !user.email) {
      showToast('User UID and email are required for promotion.', 'error');
      return;
    }

    if (currentUser?.uid === uid) {
      showToast('Security Error: You cannot promote yourself.', 'error');
      return;
    }

    setIsProcessing(true);
    const result = await saveUploader(
      {
        uid,
        email: user.email,
        name: user.name || user.email.split('@')[0],
        photoURL: user.photoURL || '',
        active: true,
        permissions: DEFAULT_UPLOADER_PERMISSIONS,
      },
      true
    );
    setIsProcessing(false);

    if (result.success) {
      showToast(`Successfully promoted ${user.email} to Uploader.`, 'success');
      loadUploadersList();
      loadAuditLogs();
    } else {
      showToast(result.error || 'Failed to promote member to uploader.', 'error');
    }
  };

  const handleRemoveUploader = async (uid: string, email: string) => {
    if (currentUser?.uid === uid) {
      showToast('Security Error: You cannot demote yourself.', 'error');
      return;
    }
    if (!window.confirm(`Are you sure you want to remove uploader privileges for ${email}? The user will return to normal Student status with all data preserved.`)) {
      return;
    }

    setIsProcessing(true);
    const res = await removeUploaderRecord(uid);
    setIsProcessing(false);

    if (res.success) {
      showToast(`Successfully removed uploader privileges for ${email}.`, 'success');
      loadUploadersList();
      loadAuditLogs();
    } else {
      showToast(res.error || 'Failed to remove uploader', 'error');
    }
  };

  const handleToggleStatus = async (uid: string, currentActive: boolean) => {
    if (currentUser?.uid === uid) {
      showToast('Security Error: You cannot modify your own status.', 'error');
      return;
    }
    const res = await setUploaderActiveStatus(uid, !currentActive);
    if (res.success) {
      showToast(`Uploader status updated to ${!currentActive ? 'Active' : 'Inactive'}`, 'success');
      loadUploadersList();
      loadAuditLogs();
    } else {
      showToast(res.error || 'Failed to update status', 'error');
    }
  };

  const handleOpenEditModal = (uploader: UploaderRecord) => {
    setEditingUploader(uploader);
    setFormPermissions({
      ...DEFAULT_UPLOADER_PERMISSIONS,
      ...(uploader.permissions || {}),
    });
    setIsModalOpen(true);
  };

  const handleSavePermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUploader) return;

    setIsProcessing(true);
    const result = await saveUploader(
      {
        uid: editingUploader.uid,
        email: editingUploader.email,
        name: editingUploader.name,
        photoURL: editingUploader.photoURL,
        active: editingUploader.active,
        permissions: formPermissions,
      },
      false
    );
    setIsProcessing(false);

    if (result.success) {
      showToast('Uploader permissions updated successfully.', 'success');
      setIsModalOpen(false);
      loadUploadersList();
      loadAuditLogs();
    } else {
      showToast(result.error || 'Failed to update permissions.', 'error');
    }
  };

  // Safe users array mapping
  const safeUsers = Array.isArray(allUsers) ? allUsers : [];
  const membersList = safeUsers.map((user) => {
    const uid = user?.uid || user?.id || '';
    const uploaderRecord = uid ? uploaderMap.get(uid) : undefined;
    const isUploader = Boolean(uploaderRecord && uploaderRecord.active);
    const isInactiveUploader = Boolean(uploaderRecord && !uploaderRecord.active);
    return {
      user: user || {},
      uid,
      uploaderRecord,
      isUploader,
      isInactiveUploader,
    };
  });

  const filteredMembers = membersList.filter(({ user, isUploader, isInactiveUploader }) => {
    const matchesSearch =
      (user?.email || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (user?.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (user?.accountNumber || '').toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchesSearch) return false;
    if (roleFilter === 'students') return !isUploader && !isInactiveUploader;
    if (roleFilter === 'uploaders') return isUploader || isInactiveUploader;
    return true;
  });

  const safeAuditLogs = Array.isArray(auditLogs) ? auditLogs : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="glass-panel p-6 rounded-3xl shadow-sm border border-[var(--border-color)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h2 className="nx-h2 text-slate-900 dark:text-white flex items-center gap-2">
            <UserCheck className="w-6 h-6 text-indigo-600" />
            Simplified One-Click Uploader Management
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Instantly promote any existing member to an Uploader or demote back to Student with zero account setup required.
          </p>
        </div>
      </div>

      {/* Search & Role Filters */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search by member name, email, or ID..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:text-white"
          />
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            onClick={() => setRoleFilter('all')}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium transition ${roleFilter === 'all' ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}
          >
            All Members ({membersList.length})
          </button>
          <button
            onClick={() => setRoleFilter('students')}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium transition ${roleFilter === 'students' ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}
          >
            Students ({membersList.filter((m) => !m.isUploader && !m.isInactiveUploader).length})
          </button>
          <button
            onClick={() => setRoleFilter('uploaders')}
            className={`px-3.5 py-2 rounded-xl text-xs font-medium transition ${roleFilter === 'uploaders' ? 'bg-violet-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}
          >
            Uploaders ({membersList.filter((m) => m.isUploader || m.isInactiveUploader).length})
          </button>
        </div>
      </div>

      {/* Members & Uploaders Table */}
      <div className="glass-panel rounded-3xl shadow-sm border border-[var(--border-color)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="py-3.5 px-6">Member Profile</th>
                <th className="py-3.5 px-6">Role & Status</th>
                <th className="py-3.5 px-6">Uploader Permissions</th>
                <th className="py-3.5 px-6">Account ID</th>
                <th className="py-3.5 px-6 text-right">One-Click Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-500">
                    Loading members...
                  </td>
                </tr>
              ) : filteredMembers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-slate-500">
                    No matching members found.
                  </td>
                </tr>
              ) : (
                filteredMembers.map(({ user, uid, uploaderRecord, isUploader, isInactiveUploader }) => (
                  <tr key={uid || user?.id || Math.random()} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition">
                    <td className="py-4 px-6">
                      <div className="font-medium text-slate-900 dark:text-white flex items-center gap-2">
                        {user?.name || 'Student'}
                        {user?.uid === currentUser?.uid && (
                          <span className="px-1.5 py-0.5 bg-blue-50 text-blue-600 text-[11px] font-semibold rounded">You</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">{user?.email}</div>
                    </td>
                    <td className="py-4 px-6">
                      {isUploader ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-400">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Uploader (Active)
                        </span>
                      ) : isInactiveUploader ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-400">
                          <AlertTriangle className="w-3.5 h-3.5" /> Uploader (Inactive)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                          <GraduationCap className="w-3.5 h-3.5" /> Student
                        </span>
                      )}
                    </td>
                    <td className="py-4 px-6">
                      {uploaderRecord ? (
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {uploaderRecord.permissions?.canCreateCourse && <span className="px-2 py-0.5 bg-indigo-50 dark:bg-indigo-950 text-indigo-600 text-[11px] rounded">Create</span>}
                          {uploaderRecord.permissions?.canEditCourse && <span className="px-2 py-0.5 bg-blue-50 dark:bg-blue-950 text-blue-600 text-[11px] rounded">Edit</span>}
                          {uploaderRecord.permissions?.canDeleteCourse && <span className="px-2 py-0.5 bg-rose-50 dark:bg-rose-950 text-rose-600 text-[11px] rounded">Delete</span>}
                          {uploaderRecord.permissions?.canManageRoutines && <span className="px-2 py-0.5 bg-purple-50 dark:bg-purple-950 text-purple-600 text-[11px] rounded">Routines</span>}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400 italic">Standard student access</span>
                      )}
                    </td>
                    <td className="py-4 px-6 font-mono text-xs text-slate-500">
                      {user?.accountNumber || uid?.slice(0, 10) || 'N/A'}
                    </td>
                    <td className="py-4 px-6 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {isUploader || isInactiveUploader ? (
                          <>
                            <button
                              onClick={() => handleOpenEditModal(uploaderRecord!)}
                              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium rounded-lg transition flex items-center gap-1.5"
                              title="Configure Permissions"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Permissions
                            </button>
                            <button
                              onClick={() => handleToggleStatus(uid, uploaderRecord!.active)}
                              className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-medium rounded-lg transition"
                            >
                              {uploaderRecord!.active ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              onClick={() => handleRemoveUploader(uid, user?.email)}
                              disabled={currentUser?.uid === uid}
                              className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-medium rounded-lg transition disabled:opacity-50"
                              title="Demote to Student"
                            >
                              Remove Uploader
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => handleMakeUploader(user)}
                            disabled={isProcessing || currentUser?.uid === uid}
                            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl shadow-sm transition flex items-center gap-1.5 disabled:opacity-50"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            Make Uploader
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Content Audit Logs Section */}
      <div className="glass-panel rounded-3xl p-6 shadow-sm border border-[var(--border-color)] space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <History className="w-5 h-5 text-indigo-600" />
              Content Audit Log Trail
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Immutable record of all role promotions, demotions, and content mutations.
            </p>
          </div>
          <button
            onClick={loadAuditLogs}
            className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-xs font-medium rounded-lg text-slate-700 dark:text-slate-300 transition"
          >
            Refresh Logs
          </button>
        </div>

        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 uppercase">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Actor</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Resource</th>
                <th className="py-2.5 px-4">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {loadingLogs ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Loading audit logs...
                  </td>
                </tr>
              ) : safeAuditLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No audit logs recorded yet.
                  </td>
                </tr>
              ) : (
                safeAuditLogs.map((log, idx) => (
                  <tr key={log?.id || idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                      {log?.timestamp ? new Date(log.timestamp).toLocaleString() : 'Recent'}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-white">{log?.actorEmail || 'unknown'}</div>
                      <div className="text-[11px] text-indigo-600 capitalize">Role: {log?.actorRole || 'admin'}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                      {log?.action || 'action'}
                    </td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded text-[11px]">
                        {log?.resourceType || 'resource'}: {String(log?.resourceId || '').slice(0, 10)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300 max-w-xs truncate" title={log?.summary}>
                      {log?.summary || ''}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Permissions Modal */}
      {isModalOpen && editingUploader && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-6">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Configure Permissions for {editingUploader?.email}
              </h3>
              <button onClick={() => setIsModalOpen(false)} className="p-1 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-slate-500">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePermissions} className="space-y-4">
              <div>
                <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-3">
                  Granular Permissions
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={formPermissions.canCreateCourse ?? true}
                      onChange={(e) => setFormPermissions({ ...formPermissions, canCreateCourse: e.target.checked })}
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    Can Create Courses
                  </label>
                  <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={formPermissions.canEditCourse ?? true}
                      onChange={(e) => setFormPermissions({ ...formPermissions, canEditCourse: e.target.checked })}
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    Can Edit Courses
                  </label>
                  <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={formPermissions.canDeleteCourse ?? false}
                      onChange={(e) => setFormPermissions({ ...formPermissions, canDeleteCourse: e.target.checked })}
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    Can Delete Courses (Danger)
                  </label>
                  <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={formPermissions.canManageRoutines ?? true}
                      onChange={(e) => setFormPermissions({ ...formPermissions, canManageRoutines: e.target.checked })}
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    Can Manage Routines
                  </label>
                  <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={formPermissions.canManageChapterLibrary ?? true}
                      onChange={(e) => setFormPermissions({ ...formPermissions, canManageChapterLibrary: e.target.checked })}
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    Can Manage Chapter Library
                  </label>
                  <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={formPermissions.canManageCourseQuizzes ?? true}
                      onChange={(e) => setFormPermissions({ ...formPermissions, canManageCourseQuizzes: e.target.checked })}
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    Can Manage Course Quizzes
                  </label>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-300 font-medium rounded-xl text-sm transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-xl text-sm transition shadow disabled:opacity-50"
                >
                  {isProcessing ? 'Saving...' : 'Save Permissions'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
