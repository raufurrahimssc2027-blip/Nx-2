import React, { useState, useMemo, useEffect } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { UserProfile, AdminActivityItem, AdminRecord, AdminRole } from '../../types';
import { db, confirmFirestoreWrite, formatFirestoreErrorMessage } from '../../lib/firebase';
import { AnimatedView } from '../../components/common/AnimatedView';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  serverTimestamp,
  onSnapshot,
  query,
  orderBy,
  limit,
  getDocs,
  where
} from 'firebase/firestore';
import {
  Shield,
  ShieldCheck,
  ShieldAlert,
  Search,
  User,
  UserCheck,
  UserMinus,
  UserPlus,
  Mail,
  Calendar,
  Clock,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  ChevronRight,
  Sparkles,
  History,
  Lock,
  Copy,
  Check,
  BadgeCheck,
  KeyRound,
  FileText,
  ToggleLeft,
  ToggleRight,
  Crown,
  Edit3,
  X
} from 'lucide-react';

import { handleFirestoreError, OperationType } from '../../lib/firestoreUtils';

interface AdminManagementTabProps {
  allUsers: UserProfile[];
  onRefreshUsers?: () => void;
}

const SOLE_SUPER_ADMIN_EMAIL = 'raufurrahimssc2027@gmail.com';
const BOOTSTRAPPED_REGULAR_ADMIN_EMAIL = 'eduvexeducation01@gmail.com';
const PRIMARY_SUPER_ADMIN_EMAILS = [
  SOLE_SUPER_ADMIN_EMAIL,
];
const BOOTSTRAPPED_REGULAR_ADMIN_EMAILS = [
  BOOTSTRAPPED_REGULAR_ADMIN_EMAIL,
];

export const AdminManagementTab: React.FC<AdminManagementTabProps> = ({
  allUsers,
}) => {
  const { language, t } = useLanguage();
  const { currentUser, showToast } = useApp();

  // Firestore /admins collection state
  const [adminRecords, setAdminRecords] = useState<AdminRecord[]>([]);
  const [loadingAdmins, setLoadingAdmins] = useState(true);

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'super_admin' | 'admin' | 'inactive'>('all');
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);

  // Dialog States
  const [isAddAdminDialogOpen, setIsAddAdminDialogOpen] = useState(false);
  const [isEditAdminDialogOpen, setIsEditAdminDialogOpen] = useState(false);
  const [isRemoveAdminDialogOpen, setIsRemoveAdminDialogOpen] = useState(false);
  const [targetAdminForEdit, setTargetAdminForEdit] = useState<AdminRecord | null>(null);
  const [targetUserForAction, setTargetUserForAction] = useState<UserProfile | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // Add Admin Form State
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<AdminRole>('admin');
  const [newAdminActive, setNewAdminActive] = useState<boolean>(true);
  const [selectedStudentForNewAdmin, setSelectedStudentForNewAdmin] = useState<UserProfile | null>(null);

  // Copied UID helper state
  const [copiedUid, setCopiedUid] = useState<string | null>(null);

  // Admin Activity Audit Log
  const [activities, setActivities] = useState<AdminActivityItem[]>([]);
  const [loadingActivities, setLoadingActivities] = useState(true);

  // Real-time listener for Firestore /admins collection (with automatic purge of legacy unauthorized records)
  useEffect(() => {
    const purgedIds = new Set<string>();
    const isSoleSuperViewer = (currentUser?.email || '').toLowerCase().trim() === SOLE_SUPER_ADMIN_EMAIL;

    try {
      const unsubAdmins = onSnapshot(
        collection(db, 'admins'),
        (snapshot) => {
          const byEmail = new Map<string, AdminRecord>();
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            const email = (data.email || '').toLowerCase().trim();
            const grantedByNorm = (data.grantedBy || '').toLowerCase().trim();
            const isSoleSuper = email === SOLE_SUPER_ADMIN_EMAIL;
            const isBootstrappedRegular = BOOTSTRAPPED_REGULAR_ADMIN_EMAILS.includes(email);
            const isAuthorizedDelegated =
              data.role === 'admin' && grantedByNorm === SOLE_SUPER_ADMIN_EMAIL;

            if (!isSoleSuper && !isBootstrappedRegular && !isAuthorizedDelegated) {
              // Automatically purge any leftover legacy/unauthorized admin record
              if (isSoleSuperViewer && !purgedIds.has(docSnap.id)) {
                purgedIds.add(docSnap.id);
                deleteDoc(doc(db, 'admins', docSnap.id)).catch(() => {});
                const targetUid = data.uid || docSnap.id;
                if (targetUid && !targetUid.startsWith('super_') && !targetUid.startsWith('admin_bootstrap_')) {
                  updateDoc(doc(db, 'users', targetUid), {
                    role: 'student',
                    updatedAt: serverTimestamp(),
                  }).catch(() => {});
                }
              }
              return;
            }

            const record: AdminRecord = {
              id: docSnap.id,
              uid: data.uid || docSnap.id,
              email,
              name: data.name || (isBootstrappedRegular ? 'Eduvex Admin' : ''),
              photoURL: data.photoURL || '',
              role: (isSoleSuper ? 'super_admin' : 'admin') as AdminRole,
              active: isSoleSuper || isBootstrappedRegular ? true : data.active !== false,
              createdAt: data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : (data.createdAt || new Date().toISOString()),
              createdBy: data.createdBy || (isBootstrappedRegular ? 'system_bootstrap' : 'System'),
              updatedAt: data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : (data.updatedAt || new Date().toISOString()),
            };

            const key = email || docSnap.id;
            const existing = byEmail.get(key);
            if (!existing || docSnap.id === data.uid) {
              byEmail.set(key, record);
            }
          });

          const list: AdminRecord[] = Array.from(byEmail.values());

          // Ensure bootstrapped regular admin exists in display even if Firestore doc is absent
          BOOTSTRAPPED_REGULAR_ADMIN_EMAILS.forEach((adminEmail) => {
            const exists = list.some((a) => a.email.toLowerCase() === adminEmail.toLowerCase());
            if (!exists) {
              list.unshift({
                id: `bootstrap_${adminEmail}`,
                uid: `admin_bootstrap_${adminEmail}`,
                email: adminEmail,
                name: 'Eduvex Admin',
                role: 'admin',
                active: true,
                createdAt: new Date().toISOString(),
                createdBy: 'system_bootstrap',
              });
            }
          });

          // Ensure sole super admin exists in display even if firestore bootstrapping is pending
          PRIMARY_SUPER_ADMIN_EMAILS.forEach((superEmail) => {
            const exists = list.some((a) => a.email.toLowerCase() === superEmail.toLowerCase());
            if (!exists) {
              list.unshift({
                id: `bootstrap_${superEmail}`,
                uid: `super_${superEmail}`,
                email: superEmail,
                name: 'Primary Super Admin',
                role: 'super_admin',
                active: true,
                createdAt: new Date().toISOString(),
                createdBy: 'system_bootstrap',
              });
            }
          });

          setAdminRecords(list);
          setLoadingAdmins(false);
        },
        (error) => {
          console.warn('[Firestore] admins listener notice:', error);
          setLoadingAdmins(false);
        }
      );

      return () => unsubAdmins();
    } catch (err) {
      console.warn('[Firestore] Setup admins listener notice:', err);
      setLoadingAdmins(false);
    }
  }, [currentUser?.email]);

  // Real-time listener for Admin Activity collection
  useEffect(() => {
    try {
      const q = query(
        collection(db, 'adminActivity'),
        orderBy('timestamp', 'desc'),
        limit(30)
      );

      const unsubscribe = onSnapshot(
        q,
        (snapshot) => {
          const list: AdminActivityItem[] = [];
          snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            list.push({
              id: docSnap.id,
              performedBy: data.performedBy || 'Administrator',
              performedByUid: data.performedByUid || '',
              targetUserId: data.targetUserId || '',
              targetUserEmail: data.targetUserEmail || '',
              targetUserName: data.targetUserName || '',
              targetStudentId: data.targetStudentId || '',
              action: data.action || 'make_admin',
              timestamp: data.timestamp?.toDate ? data.timestamp.toDate().toISOString() : (data.createdAt || new Date().toISOString()),
              createdAt: data.createdAt || new Date().toISOString(),
              details: data.details || '',
            });
          });
          setActivities(list);
          setLoadingActivities(false);
        },
        (error) => {
          console.warn('[Firestore] adminActivity listener notice:', error);
          setLoadingActivities(false);
        }
      );

      return () => unsubscribe();
    } catch (err) {
      console.warn('[Firestore] Setup adminActivity listener notice:', err);
      setLoadingActivities(false);
    }
  }, []);

  // Filtered Admin Records
  const filteredAdmins = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return adminRecords.filter((admin) => {
      if (roleFilter === 'super_admin' && admin.role !== 'super_admin') return false;
      if (roleFilter === 'admin' && admin.role !== 'admin') return false;
      if (roleFilter === 'inactive' && admin.active !== false) return false;

      if (!q) return true;
      const emailMatch = (admin.email || '').toLowerCase().includes(q);
      const nameMatch = (admin.name || '').toLowerCase().includes(q);
      const uidMatch = (admin.uid || admin.id || '').toLowerCase().includes(q);
      return emailMatch || nameMatch || uidMatch;
    });
  }, [adminRecords, searchQuery, roleFilter]);

  // Copy UID helper
  const handleCopyUid = (uid: string) => {
    navigator.clipboard.writeText(uid);
    setCopiedUid(uid);
    showToast('Firebase UID কপি করা হয়েছে', 'success');
    setTimeout(() => setCopiedUid(null), 2000);
  };

  const isCurrentSuperAdmin = useMemo(() => {
    const email = (currentUser?.email || '').toLowerCase().trim();
    return email === SOLE_SUPER_ADMIN_EMAIL;
  }, [currentUser]);

  const isSelf = (admin: AdminRecord) => {
    const myUid = currentUser?.uid || currentUser?.id;
    const myEmail = (currentUser?.email || '').toLowerCase().trim();
    return admin.uid === myUid || admin.email.toLowerCase() === myEmail;
  };

  const isPrimarySuperAdmin = (admin: AdminRecord) => {
    return PRIMARY_SUPER_ADMIN_EMAILS.includes(admin.email.toLowerCase().trim());
  };

  const isBootstrappedRegularAdmin = (admin: AdminRecord) => {
    return BOOTSTRAPPED_REGULAR_ADMIN_EMAILS.includes(admin.email.toLowerCase().trim());
  };

  // Open Add Admin Dialog
  const handleOpenAddAdmin = () => {
    setNewAdminEmail('');
    setNewAdminName('');
    setNewAdminRole('admin');
    setNewAdminActive(true);
    setSelectedStudentForNewAdmin(null);
    setIsAddAdminDialogOpen(true);
  };

  // Select student to autofill Add Admin
  const handleSelectStudentForAdmin = (student: UserProfile) => {
    setSelectedStudentForNewAdmin(student);
    setNewAdminEmail(student.email);
    setNewAdminName(student.name);
  };

  // Execute Add Admin
  const handleConfirmAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCurrentSuperAdmin) {
      showToast('শুধুমাত্র একমাত্র সুপার অ্যাডমিন নতুন অ্যাডমিন যোগ করতে পারেন', 'error');
      return;
    }
    const cleanEmail = newAdminEmail.toLowerCase().trim();

    if (!cleanEmail || !cleanEmail.includes('@')) {
      showToast('অনুগ্রহ করে সঠিক গুগল অ্যাকাউন্ট ইমেইল দিন', 'error');
      return;
    }

    if (cleanEmail === SOLE_SUPER_ADMIN_EMAIL) {
      showToast('এই অ্যাকাউন্ট ইতিমধ্যেই একমাত্র সুপার অ্যাডমিন', 'error');
      return;
    }

    // Check if email already exists in admin records
    const alreadyExists = adminRecords.some((a) => a.email.toLowerCase() === cleanEmail);
    if (alreadyExists) {
      showToast('এই ইমেইল ইতিমধ্যে অ্যাডমিন তালিকায় যুক্ত আছে', 'error');
      return;
    }

    setIsProcessing(true);
    try {
      // 1. Find if this user already has a document in /users
      let targetUid = selectedStudentForNewAdmin?.uid || selectedStudentForNewAdmin?.id;
      let matchedStudent = selectedStudentForNewAdmin;

      if (!targetUid) {
        // Check already-loaded users case-insensitively first (saves a Firestore read and handles mixed-case emails)
        const localMatch = allUsers.find((u) => (u.email || '').toLowerCase().trim() === cleanEmail);
        if (localMatch) {
          targetUid = localMatch.uid || localMatch.id;
          matchedStudent = localMatch;
        } else {
          // Query users by email
          const userQuery = query(collection(db, 'users'), where('email', '==', cleanEmail));
          const userSnap = await getDocs(userQuery);
          if (!userSnap.empty) {
            const userDoc = userSnap.docs[0];
            targetUid = userDoc.id;
            matchedStudent = {
              id: userDoc.id,
              uid: userDoc.id,
              ...(userDoc.data() as any),
            };
          }
        }
      }

      // If user doc found, document ID is targetUid; otherwise use cleanEmail sanitized & clamped for isValidId
      const adminDocId = targetUid || cleanEmail.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 120);
      const adminDocRef = doc(db, 'admins', adminDocId);

      // Only regular 'admin' role can be granted; super_admin is exclusive to SOLE_SUPER_ADMIN_EMAIL
      const assignedRole: AdminRole = 'admin';

      const adminPayload = {
        id: adminDocId,
        uid: targetUid || adminDocId,
        email: cleanEmail,
        name: newAdminName.trim() || matchedStudent?.name || 'Admin',
        photoURL: matchedStudent?.photoURL || matchedStudent?.avatarUrl || '',
        role: assignedRole,
        grantedBy: SOLE_SUPER_ADMIN_EMAIL,
        active: newAdminActive,
        createdAt: serverTimestamp(),
        createdBy: SOLE_SUPER_ADMIN_EMAIL,
        updatedAt: serverTimestamp(),
      };

      await setDoc(adminDocRef, adminPayload, { merge: true });
      await confirmFirestoreWrite({ verifyDocRef: adminDocRef, requireServerSnapExists: true });

      // If target user already exists in /users, update their role to 'admin'
      if (targetUid && newAdminActive) {
        try {
          await updateDoc(doc(db, 'users', targetUid), {
            role: 'admin',
            updatedAt: serverTimestamp(),
          });
        } catch (uErr) {
          console.warn('[Add Admin] update user doc role warning:', uErr);
        }
      }

      // Record audit log (non-blocking so a transient log failure never falsely reports admin save failure)
      try {
        await addDoc(collection(db, 'adminActivity'), {
          performedBy: currentUser?.name ? `${currentUser.name} (${currentUser.email})` : SOLE_SUPER_ADMIN_EMAIL,
          performedByUid: currentUser?.uid || '',
          targetUserId: targetUid || adminDocId,
          targetUserEmail: cleanEmail,
          targetUserName: newAdminName || matchedStudent?.name || 'Admin',
          targetStudentId: matchedStudent?.accountNumber || '',
          action: 'add_admin',
          role: assignedRole,
          active: newAdminActive,
          timestamp: serverTimestamp(),
          createdAt: new Date().toISOString(),
        });
      } catch (logErr) {
        console.warn('[Add Admin] audit log warning:', logErr);
      }

      showToast('সফলভাবে অ্যাডমিন যোগ করা হয়েছে', 'success');
      setIsAddAdminDialogOpen(false);
    } catch (err: any) {
      console.error('[Add Admin error]:', err);
      showToast(formatFirestoreErrorMessage(err, 'অ্যাডমিন যোগ করা ব্যর্থ হয়েছে'), 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // Open Edit Admin Dialog
  const handleOpenEditAdmin = (admin: AdminRecord) => {
    if (!isCurrentSuperAdmin || isPrimarySuperAdmin(admin) || isBootstrappedRegularAdmin(admin)) {
      showToast('সিস্টেম সংরক্ষিত অ্যাডমিনের রোল পরিবর্তন করা যাবে না', 'error');
      return;
    }
    setTargetAdminForEdit(admin);
    setIsEditAdminDialogOpen(true);
  };

  // Confirm Edit Admin (Update status; role stays regular 'admin')
  const handleConfirmEditAdmin = async (_newRole: AdminRole, newActive: boolean) => {
    if (!targetAdminForEdit || !isCurrentSuperAdmin) return;

    if (isPrimarySuperAdmin(targetAdminForEdit) || isBootstrappedRegularAdmin(targetAdminForEdit)) {
      showToast('সিস্টেম সংরক্ষিত অ্যাডমিন পরিবর্তন করা সম্ভব নয়', 'error');
      return;
    }

    if (isSelf(targetAdminForEdit) && !newActive) {
      showToast('আপনি নিজের অ্যাকাউন্ট নিষ্ক্রিয় করতে পারবেন না', 'error');
      return;
    }

    const enforcedRole: AdminRole = 'admin';
    setIsProcessing(true);
    try {
      const adminDocRef = doc(db, 'admins', targetAdminForEdit.id);
      await setDoc(adminDocRef, {
        role: enforcedRole,
        grantedBy: SOLE_SUPER_ADMIN_EMAIL,
        active: newActive,
        updatedAt: serverTimestamp(),
      }, { merge: true });

      // Keep any sibling invite/UID /admins doc with same email synchronized
      const targetEmailNorm = (targetAdminForEdit.email || '').toLowerCase().trim();
      if (targetEmailNorm) {
        const siblingSnaps = await getDocs(query(collection(db, 'admins'), where('email', '==', targetEmailNorm)));
        for (const sDoc of siblingSnaps.docs) {
          if (sDoc.id !== targetAdminForEdit.id) {
            await setDoc(doc(db, 'admins', sDoc.id), {
              role: enforcedRole,
              grantedBy: SOLE_SUPER_ADMIN_EMAIL,
              active: newActive,
              updatedAt: serverTimestamp(),
            }, { merge: true });
          }
        }
      }

      await confirmFirestoreWrite({ verifyDocRef: adminDocRef, requireServerSnapExists: true });

      // If deactivated, update users/{uid} role to 'student'
      if (targetAdminForEdit.uid && !targetAdminForEdit.uid.startsWith('super_')) {
        try {
          await updateDoc(doc(db, 'users', targetAdminForEdit.uid), {
            role: newActive ? 'admin' : 'student',
            updatedAt: serverTimestamp(),
          });
        } catch (uErr) {
          console.warn('[Edit Admin] update user role warning:', uErr);
        }
      }

      // Record audit log
      await addDoc(collection(db, 'adminActivity'), {
        performedBy: currentUser?.name ? `${currentUser.name} (${currentUser.email})` : SOLE_SUPER_ADMIN_EMAIL,
        performedByUid: currentUser?.uid || '',
        targetUserId: targetAdminForEdit.uid,
        targetUserEmail: targetAdminForEdit.email,
        targetUserName: targetAdminForEdit.name || 'Admin',
        action: newActive ? 'update_role' : 'deactivate_admin',
        role: enforcedRole,
        active: newActive,
        timestamp: serverTimestamp(),
        createdAt: new Date().toISOString(),
      });

      showToast('অ্যাডমিন তথ্য সফলভাবে আপডেট করা হয়েছে', 'success');
      setIsEditAdminDialogOpen(false);
      setTargetAdminForEdit(null);
    } catch (err: any) {
      console.error('[Edit Admin error]:', err);
      showToast(formatFirestoreErrorMessage(err, 'অ্যাডমিন আপডেট ব্যর্থ হয়েছে'), 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // Open Remove Admin Dialog
  const handleOpenRemoveAdmin = (admin: AdminRecord) => {
    if (isPrimarySuperAdmin(admin) || isBootstrappedRegularAdmin(admin)) {
      showToast('সিস্টেম সংরক্ষিত অ্যাডমিন অ্যাকাউন্ট মুছে ফেলা যাবে না', 'error');
      return;
    }

    if (isSelf(admin)) {
      showToast('আপনি নিজের অ্যাডমিন পদ অপসারণ করতে পারবেন না', 'error');
      return;
    }

    setTargetAdminForEdit(admin);
    setIsRemoveAdminDialogOpen(true);
  };

  // Execute Remove Admin (Hard delete from /admins and set users/{uid}.role = 'student')
  const handleConfirmRemoveAdmin = async () => {
    if (!targetAdminForEdit) return;

    setIsProcessing(true);
    try {
      // 1. Delete doc (and any sibling invite/UID doc for same email) from /admins
      await deleteDoc(doc(db, 'admins', targetAdminForEdit.id));
      const targetEmailNorm = (targetAdminForEdit.email || '').toLowerCase().trim();
      if (targetEmailNorm) {
        const siblingSnaps = await getDocs(query(collection(db, 'admins'), where('email', '==', targetEmailNorm)));
        for (const sDoc of siblingSnaps.docs) {
          if (sDoc.id !== targetAdminForEdit.id) {
            await deleteDoc(doc(db, 'admins', sDoc.id));
          }
        }
      }
      await confirmFirestoreWrite();

      // 2. Set user role to 'student' in /users
      if (targetAdminForEdit.uid && !targetAdminForEdit.uid.startsWith('super_')) {
        try {
          await updateDoc(doc(db, 'users', targetAdminForEdit.uid), {
            role: 'student',
            updatedAt: serverTimestamp(),
          });
        } catch (uErr) {
          console.warn('[Remove Admin] user role reset notice:', uErr);
        }
      }

      // 3. Audit log
      await addDoc(collection(db, 'adminActivity'), {
        performedBy: currentUser?.name ? `${currentUser.name} (${currentUser.email})` : (currentUser?.email || 'Super Admin'),
        performedByUid: currentUser?.uid || '',
        targetUserId: targetAdminForEdit.uid,
        targetUserEmail: targetAdminForEdit.email,
        targetUserName: targetAdminForEdit.name || 'Admin',
        action: 'remove_admin',
        timestamp: serverTimestamp(),
        createdAt: new Date().toISOString(),
      });

      showToast('অ্যাডমিন সফলভাবে অপসারণ করা হয়েছে', 'success');
      setIsRemoveAdminDialogOpen(false);
      setTargetAdminForEdit(null);
    } catch (err: any) {
      console.error('[Remove Admin error]:', err);
      showToast(formatFirestoreErrorMessage(err, 'অ্যাডমিন অপসারণ ব্যর্থ হয়েছে'), 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div id="admin-management-tab" className="space-y-8">
      {/* Header Info Banner & Action */}
      <AnimatedView glow="amber" glowLevel={1}>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col md:flex-row gap-4 items-start md:items-center justify-between shadow-sm">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 flex items-center justify-center flex-shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h2 className="nx-h2 text-[var(--text-heading)] flex items-center gap-2">
                {t('adminManagement')}
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500/20 text-amber-600 dark:text-amber-400 font-inter">
                  {adminRecords.length} {t('totalAdminsCount')}
                </span>
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {t('adminManagementSubtitle')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
            {/* Add Admin Button */}
            <button
              id="add-admin-btn"
              onClick={handleOpenAddAdmin}
              className="px-4 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-md cursor-pointer transition-all active:scale-95"
            >
              <UserPlus className="w-4 h-4 text-slate-950" />
              <span>+ অ্যাডমিন যোগ করুন (Add Admin)</span>
            </button>
          </div>
        </div>
      </AnimatedView>

      {/* SECTION 1: Authorized Administrators Directory from Firestore /admins */}
      <div className="space-y-4">
        <AnimatedView>
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
          <div>
            <h3 className="nx-h3 text-[var(--text-heading)] flex items-center gap-2">
              <Shield className="w-4 h-4 text-amber-500" />
              {t('adminListTitle')}
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              {t('adminListSubtitle')} ({filteredAdmins.length})
            </p>
          </div>

          {/* Role Filter Tabs */}
          <div className="flex p-1 rounded-2xl glass-dock w-full sm:w-auto overflow-x-auto">
            <button
              onClick={() => setRoleFilter('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                roleFilter === 'all'
                  ? 'btn-nexora-primary shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              সকল ({adminRecords.length})
            </button>
            <button
              onClick={() => setRoleFilter('super_admin')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                roleFilter === 'super_admin'
                  ? 'btn-nexora-primary shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Super Admin ({adminRecords.filter((a) => a.role === 'super_admin').length})
            </button>
            <button
              onClick={() => setRoleFilter('admin')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                roleFilter === 'admin'
                  ? 'btn-nexora-primary shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Admin ({adminRecords.filter((a) => a.role === 'admin').length})
            </button>
          </div>
        </div>

        {/* Search Field */}
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ইমেইল বা নাম দিয়ে অ্যাডমিন খুঁজুন..."
            className="w-full pl-10 pr-4 py-2 rounded-2xl bg-[var(--surface-secondary)] text-xs text-[var(--text-primary)] border border-[var(--border-color)] focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
            </div>
          </div>
        </AnimatedView>

        {loadingAdmins ? (
          <AnimatedView>
            <div className="p-8 text-center glass-panel rounded-3xl border border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
              অ্যাডমিন তালিকা লোড হচ্ছে...
            </div>
          </AnimatedView>
        ) : filteredAdmins.length === 0 ? (
          <AnimatedView>
            <div className="p-8 text-center glass-panel rounded-3xl border border-[var(--border-color)] text-xs text-[var(--text-secondary)]">
              {t('noAdminsFound')}
            </div>
          </AnimatedView>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredAdmins.map((admin, idx) => {
              const isMe = isSelf(admin);
              const isPrimary = isPrimarySuperAdmin(admin);
              const isBootstrappedRegular = isBootstrappedRegularAdmin(admin);

              return (
                <AnimatedView
                  key={admin.id}
                  staggerIndex={Math.min(idx, 6)}
                  className="h-full"
                >
                  <div
                    id={`admin-card-${admin.id}`}
                    className={`p-5 rounded-3xl glass-panel border transition-all duration-200 flex flex-col justify-between gap-4 shadow-sm hover:shadow-md h-full ${
                      isPrimary
                        ? 'border-amber-500/60 bg-amber-500/5 ring-1 ring-amber-500/30'
                        : isMe
                        ? 'border-blue-500/50 bg-blue-500/5 ring-1 ring-blue-500/20'
                        : 'border-[var(--border-color)]'
                    }`}
                  >
                  <div className="flex items-start gap-3.5">
                    <div className={`relative w-12 h-12 rounded-2xl overflow-hidden ring-2 flex-shrink-0 flex items-center justify-center font-bold text-base font-inter ${
                      admin.role === 'super_admin'
                        ? 'ring-amber-500/50 bg-amber-500/20 text-amber-600 dark:text-amber-400'
                        : 'ring-blue-500/40 bg-blue-500/15 text-blue-600 dark:text-blue-400'
                    }`}>
                      {admin.photoURL ? (
                        <img
                          src={admin.photoURL}
                          alt={admin.name || admin.email}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : admin.role === 'super_admin' ? (
                        <Crown className="w-6 h-6" />
                      ) : (
                        <User className="w-6 h-6" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h4 className="text-sm font-bold text-[var(--text-heading)] truncate">
                          {admin.name || 'Admin'}
                        </h4>
                        {admin.role === 'super_admin' ? (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/40 flex items-center gap-1 font-inter">
                            <Crown className="w-3 h-3" />
                            Super Admin
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-500/20 text-blue-700 dark:text-blue-300 border border-blue-500/30 font-inter">
                            Admin
                          </span>
                        )}
                        {isMe && (
                          <span className="px-1.5 py-0.2 rounded-full text-[11px] font-bold bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-inter">
                            You
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-[var(--text-secondary)] truncate flex items-center gap-1 mt-1 font-inter">
                        <Mail className="w-3 h-3 text-[var(--brand-primary)] flex-shrink-0" />
                        <span className="truncate">{admin.email}</span>
                      </p>

                      <div className="flex items-center gap-2 mt-1.5">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          admin.active
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                        }`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${admin.active ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                          {admin.active ? 'Active (সক্রিয়)' : 'Inactive (নিষ্ক্রিয়)'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Metadata & UID */}
                  <div className="pt-3 border-t border-[var(--border-color)]/60 text-[11px] text-[var(--text-secondary)] space-y-1 font-inter">
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>Created by: {admin.createdBy || 'System'}</span>
                    </div>

                    <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--text-muted)]">
                      <span className="truncate">UID: {admin.uid?.slice(0, 14)}...</span>
                      {admin.uid && (
                        <button
                          onClick={() => handleCopyUid(admin.uid)}
                          className="hover:text-[var(--text-primary)] cursor-pointer flex items-center gap-0.5 p-0.5"
                          title="Copy UID"
                        >
                          {copiedUid === admin.uid ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Action Buttons */}
                  {!isPrimary && !isBootstrappedRegular && (
                    <div className="pt-2 flex items-center gap-2">
                      <button
                        onClick={() => handleOpenEditAdmin(admin)}
                        className="flex-1 py-2 px-3 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--border-color)] text-[var(--text-primary)] text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer border border-[var(--border-color)]"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-amber-500" />
                        <span>স্ট্যাটাস পরিবর্তন</span>
                      </button>

                      {!isMe && (
                        <button
                          onClick={() => handleOpenRemoveAdmin(admin)}
                          className="py-2 px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 text-xs font-semibold flex items-center justify-center transition-all cursor-pointer"
                          title="Remove Admin"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                  </div>
                </AnimatedView>
              );
            })}
          </div>
        )}
      </div>

      {/* SECTION 2: Search Students in Firestore & Promote / Demote */}
      <div className="space-y-5 pt-4">
        <AnimatedView>
          <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-5 shadow-sm">
          <div>
            <h3 className="nx-h3 text-[var(--text-heading)] flex items-center gap-2">
              <Search className="w-4 h-4 text-[var(--brand-primary)]" />
              {t('searchUserTitle')}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {t('searchUserSubtitle')}
            </p>
          </div>

          {/* Student picker */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[400px] overflow-y-auto pr-1">
            {allUsers.map((user) => {
              const isUserAdmin = adminRecords.some((a) => a.email.toLowerCase() === user.email.toLowerCase() && a.active);

              return (
                <div
                  key={user.id}
                  className="p-3.5 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/40 hover:bg-[var(--surface-secondary)] flex items-center justify-between gap-3 transition-all"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-xl overflow-hidden ring-1 ring-[var(--border-color)] flex-shrink-0 bg-[var(--brand-soft)] flex items-center justify-center font-bold text-xs text-[var(--brand-primary)]">
                      {user.photoURL || user.avatarUrl ? (
                        <img
                          src={user.photoURL || user.avatarUrl}
                          alt={user.name}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <User className="w-4 h-4" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <h5 className="text-xs font-bold text-[var(--text-heading)] truncate">
                          {user.name}
                        </h5>
                        {isUserAdmin ? (
                          <span className="px-1.5 py-0.2 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-600">
                            Admin
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.2 rounded-full text-[11px] font-bold bg-blue-500/15 text-blue-600">
                            Student
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)] truncate font-inter">
                        {user.email}
                      </p>
                    </div>
                  </div>

                  <div className="flex-shrink-0">
                    {!isUserAdmin && (
                      <button
                        onClick={() => {
                          setNewAdminRole('admin');
                          setNewAdminActive(true);
                          handleSelectStudentForAdmin(user);
                          setIsAddAdminDialogOpen(true);
                        }}
                        className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 border border-amber-500/30 flex items-center gap-1 cursor-pointer transition-all active:scale-95"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Make Admin</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        </AnimatedView>
      </div>

      {/* SECTION 3: Admin Activity Audit Trail */}
      <div className="space-y-4 pt-2">
        <AnimatedView>
          <div className="flex items-center justify-between px-1">
            <div>
              <h3 className="nx-h3 text-[var(--text-heading)] flex items-center gap-2">
                <History className="w-4 h-4 text-[var(--brand-primary)]" />
                {t('adminActivityTitle')}
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                {activities.length} {t('recordsCountUnit')}
              </p>
            </div>
          </div>
        </AnimatedView>

        <AnimatedView staggerIndex={1}>
          <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm">
          {loadingActivities ? (
            <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
              লগ লোড হচ্ছে...
            </div>
          ) : activities.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
              {t('noAdminActivity')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-color)] text-[var(--text-secondary)]">
                    <th className="pb-3 font-semibold">{t('colDateTime')}</th>
                    <th className="pb-3 font-semibold">{t('colTargetUser')}</th>
                    <th className="pb-3 font-semibold">{t('colAction')}</th>
                    <th className="pb-3 font-semibold">{t('colPerformedBy')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-color)]">
                  {activities.map((act) => {
                    const formattedDate = act.timestamp
                      ? new Date(act.timestamp).toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : 'Recently';

                    return (
                      <tr key={act.id} className="hover:bg-[var(--surface-secondary)]/50 transition-colors">
                        <td className="py-3 text-[var(--text-secondary)] font-inter text-[11px] whitespace-nowrap">
                          {formattedDate}
                        </td>
                        <td className="py-3">
                          <div className="font-bold text-[var(--text-primary)]">
                            {act.targetUserName || 'User'}
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)] font-inter">
                            {act.targetUserEmail}
                          </div>
                        </td>
                        <td className="py-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                            <ShieldCheck className="w-3 h-3 text-amber-500" />
                            {act.action}
                          </span>
                        </td>
                        <td className="py-3 text-[var(--text-secondary)] font-inter text-[11px] whitespace-nowrap">
                          {act.performedBy}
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

      {/* MODAL: Add New Admin */}
      {isAddAdminDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-hidden overscroll-none">
          <div
            id="add-admin-modal"
            className="w-full max-w-lg p-6 rounded-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-2xl space-y-5 max-h-[90dvh] overflow-y-auto overscroll-contain"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    নতুন অ্যাডমিন যুক্ত করুন (Add Admin)
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    গুগল অ্যাকাউন্ট ইমেইল দিয়ে নতুন অ্যাডমিন অনুমতি প্রদান করুন
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsAddAdminDialogOpen(false)}
                className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmAddAdmin} className="space-y-4">
              {/* Google Email Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)] block">
                  গুগল অ্যাকাউন্ট ইমেইল (Google Account Email) *
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[var(--text-secondary)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    placeholder="example@gmail.com"
                    className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] text-xs text-[var(--text-primary)] border border-[var(--border-color)] focus:outline-none focus:ring-2 focus:ring-amber-500 font-inter"
                  />
                </div>
              </div>

              {/* Name Input */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)] block">
                  অ্যাডমিনের নাম (Display Name - ঐচ্ছিক)
                </label>
                <input
                  type="text"
                  value={newAdminName}
                  onChange={(e) => setNewAdminName(e.target.value)}
                  placeholder="যেমন: মো: রাউফুর রাহিম"
                  className="w-full px-4 py-2.5 rounded-2xl bg-[var(--surface-secondary)] text-xs text-[var(--text-primary)] border border-[var(--border-color)] focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              {/* Role Selection - Delegated Admin only (Super Admin is exclusive) */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)] block">
                  অ্যাডমিন রোল (Admin Role)
                </label>
                <div className="p-3.5 rounded-2xl border border-blue-500 bg-blue-500/10 ring-1 ring-blue-500/30 text-left">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-bold text-[var(--text-primary)]">Admin (Delegated)</span>
                    <Shield className="w-4 h-4 text-blue-500" />
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    কোর্স, লাইভ ক্লাস, কুপন ও শিক্ষার্থী ম্যানেজমেন্ট (Super Admin পদ শুধুমাত্র প্রাথমিক অ্যাকাউন্টের জন্য সংরক্ষিত)
                  </p>
                </div>
              </div>

              {/* Status Selection */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)] block">
                  স্ট্যাটাস (Status) *
                </label>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="radio"
                      name="adminStatus"
                      checked={newAdminActive === true}
                      onChange={() => setNewAdminActive(true)}
                      className="accent-amber-500"
                    />
                    <span>Active (সক্রিয় - সাথে সাথে এক্সেস পাবে)</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="radio"
                      name="adminStatus"
                      checked={newAdminActive === false}
                      onChange={() => setNewAdminActive(false)}
                      className="accent-amber-500"
                    />
                    <span>Inactive (নিষ্ক্রিয়)</span>
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => setIsAddAdminDialogOpen(false)}
                  disabled={isProcessing}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] transition-all cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>

                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-5 py-2.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-slate-950 flex items-center gap-2 transition-all active:scale-95 cursor-pointer shadow-md"
                >
                  {isProcessing ? (
                    <span>যুক্ত হচ্ছে...</span>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4 text-slate-950" />
                      <span>অ্যাডমিন অনুমোদন করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Edit Role & Status */}
      {isEditAdminDialogOpen && targetAdminForEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-hidden overscroll-none">
          <div className="w-full max-w-md p-6 rounded-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-2xl space-y-5 max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <Edit3 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    অ্যাডমিন রোল ও স্ট্যাটাস পরিবর্তন
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] font-inter">
                    {targetAdminForEdit.email}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsEditAdminDialogOpen(false)}
                className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="p-3 rounded-2xl border border-blue-500/40 bg-blue-500/10 text-xs font-bold text-blue-600 dark:text-blue-400 text-center">
                Role: Admin (Super Admin পদ শুধুমাত্র {SOLE_SUPER_ADMIN_EMAIL} এর জন্য সংরক্ষিত)
              </div>

              <div className="pt-2 border-t border-[var(--border-color)]">
                <label className="text-xs font-semibold text-[var(--text-primary)] block mb-2">
                  অ্যাক্টিভেশন স্ট্যাটাস:
                </label>
                <button
                  type="button"
                  onClick={() => handleConfirmEditAdmin(targetAdminForEdit.role, !targetAdminForEdit.active)}
                  disabled={isProcessing}
                  className={`w-full p-3 rounded-2xl border flex items-center justify-between transition-all cursor-pointer ${
                    targetAdminForEdit.active
                      ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  <span className="text-xs font-bold">
                    {targetAdminForEdit.active ? '● বর্তমানে সক্রিয় (Active)' : '○ বর্তমানে নিষ্ক্রিয় (Inactive)'}
                  </span>
                  <span className="text-xs underline font-semibold">
                    {targetAdminForEdit.active ? 'নিষ্ক্রিয় করুন' : 'সক্রিয় করুন'}
                  </span>
                </button>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setIsEditAdminDialogOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] transition-all cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Remove Admin Confirmation */}
      {isRemoveAdminDialogOpen && targetAdminForEdit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-hidden overscroll-none">
          <div className="w-full max-w-md p-6 rounded-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-2xl space-y-5 max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 flex items-center justify-center flex-shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  অ্যাডমিন অপসারণ করতে চান?
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  এই অ্যাকাউন্টকে সাধারণ শিক্ষার্থী রোলে রূপান্তর করা হবে।
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs space-y-1">
              <p className="font-bold text-[var(--text-primary)]">{targetAdminForEdit.name || 'Admin'}</p>
              <p className="text-[var(--text-secondary)] font-inter">{targetAdminForEdit.email}</p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsRemoveAdminDialogOpen(false)}
                disabled={isProcessing}
                className="px-4 py-2.5 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] transition-all cursor-pointer"
              >
                {t('cancelBtn')}
              </button>

              <button
                type="button"
                onClick={handleConfirmRemoveAdmin}
                disabled={isProcessing}
                className="px-5 py-2.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-2 transition-all active:scale-95 cursor-pointer shadow-md"
              >
                {isProcessing ? 'অপসারণ হচ্ছে...' : 'অপসারণ নিশ্চিত করুন'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
