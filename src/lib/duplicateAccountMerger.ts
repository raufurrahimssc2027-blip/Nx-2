import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import { AdminRecord, CourseAccessItem, SaleRecord, UserProfile } from '../types';
import {
  generateCanonicalAccountNumber,
  isAdminProfile,
  normalizeEmail,
  resolvePreferredMergedName,
  scoreUserProfileWithContext,
  SOLE_SUPER_ADMIN_EMAIL,
} from './studentIdentity';
import {
  getAccessExpiryTimestamp,
  getRecordTimestamp,
  isAccessExpired,
} from './courseAccessService';
import { reconcileAllCourseEnrollments } from './courseEnrollmentSync';

export interface DuplicateUserGroup {
  email: string;
  primary: UserProfile;
  secondaries: UserProfile[];
  resolvedName: { name: string; nameSource: 'custom' | 'google' | 'placeholder' };
}

export interface DuplicateMergeResult {
  mergedGroups: number;
  deletedCount: number;
  migratedRefs: number;
  errors: string[];
}

export function findDuplicateUserGroups(params: {
  rawUsers: UserProfile[];
  adminRecords?: AdminRecord[];
  accessRecords?: CourseAccessItem[];
  salesRecords?: SaleRecord[];
  currentAuthUid?: string;
}): DuplicateUserGroup[] {
  const {
    rawUsers,
    adminRecords = [],
    accessRecords = [],
    salesRecords = [],
    currentAuthUid,
  } = params;

  const accessUidSet = new Set<string>();
  const accessEmailSet = new Set<string>();
  const salesUidSet = new Set<string>();

  accessRecords.forEach((rec) => {
    const uid = rec.studentUid || (rec as any).userId;
    if (uid) accessUidSet.add(uid);
    const e = normalizeEmail(rec.studentEmail);
    if (e) accessEmailSet.add(e);
  });

  salesRecords.forEach((sale) => {
    if (sale.studentUid) salesUidSet.add(sale.studentUid);
  });

  const adminEmails = new Set<string>([SOLE_SUPER_ADMIN_EMAIL]);
  const adminUids = new Set<string>();
  adminRecords.forEach((adm) => {
    if (adm.active === false) return;
    const e = normalizeEmail(adm.email);
    if (e) adminEmails.add(e);
    if (adm.uid) adminUids.add(adm.uid);
    if (adm.id) adminUids.add(adm.id);
  });

  const scoreCtx = {
    adminEmails,
    adminUids,
    accessUidSet,
    accessEmailSet,
    salesUidSet,
    currentAuthUid,
  };

  const byEmail = new Map<string, UserProfile[]>();
  rawUsers.forEach((u) => {
    const email = normalizeEmail(u.email);
    const uid = u.uid || u.id;
    if (!email || !uid) return;
    const list = byEmail.get(email) || [];
    list.push(u);
    byEmail.set(email, list);
  });

  const groups: DuplicateUserGroup[] = [];
  byEmail.forEach((docs, email) => {
    if (docs.length < 2) return;
    const sorted = [...docs].sort((a, b) => {
      const diff =
        scoreUserProfileWithContext(b, scoreCtx) -
        scoreUserProfileWithContext(a, scoreCtx);
      if (diff !== 0) return diff;
      const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return (Number.isFinite(tA) ? tA : 0) - (Number.isFinite(tB) ? tB : 0);
    });

    const primary = sorted[0];
    const secondaries = sorted.slice(1);
    const resolvedName = resolvePreferredMergedName(sorted, email);
    groups.push({ email, primary, secondaries, resolvedName });
  });

  return groups;
}

async function migrateSimpleUidField(
  collectionName: string,
  fieldName: string,
  secondaryUid: string,
  primaryUid: string,
  extraFields?: Record<string, any>
): Promise<number> {
  let count = 0;
  const q = query(collection(db, collectionName), where(fieldName, '==', secondaryUid));
  const snap = await getDocs(q);
  for (const d of snap.docs) {
    await updateDoc(doc(db, collectionName, d.id), {
      [fieldName]: primaryUid,
      ...(extraFields || {}),
      updatedAt: serverTimestamp(),
    });
    count += 1;
  }
  return count;
}

async function migrateCourseAccessCollection(
  collectionName: 'courseAccess' | 'enrollments',
  secondaryUid: string,
  primaryUid: string,
  primaryName: string,
  primaryEmail: string,
  primaryAccountNumber: string
): Promise<number> {
  let migrated = 0;
  const seenDocIds = new Set<string>();
  const secondaryDocs: Array<{ id: string; data: Record<string, any> }> = [];

  for (const field of ['studentUid', 'userId'] as const) {
    const snap = await getDocs(
      query(collection(db, collectionName), where(field, '==', secondaryUid))
    );
    snap.forEach((d) => {
      if (!seenDocIds.has(d.id)) {
        seenDocIds.add(d.id);
        secondaryDocs.push({ id: d.id, data: d.data() || {} });
      }
    });
  }

  for (const item of secondaryDocs) {
    const courseId = String(item.data.courseId || '').trim();
    if (!courseId) {
      await updateDoc(doc(db, collectionName, item.id), {
        studentUid: primaryUid,
        userId: primaryUid,
        studentId: primaryAccountNumber,
        studentName: primaryName,
        studentEmail: primaryEmail,
        updatedAt: serverTimestamp(),
      });
      migrated += 1;
      continue;
    }

    // Check if primaryUid already has an access document for this exact course
    const primarySnap = await getDocs(
      query(
        collection(db, collectionName),
        where('studentUid', '==', primaryUid),
        where('courseId', '==', courseId)
      )
    );

    if (!primarySnap.empty) {
      const existingPrimary = primarySnap.docs[0];
      const existingData = existingPrimary.data() || {};
      const secActive =
        item.data.status === 'active' &&
        !isAccessExpired(getAccessExpiryTimestamp(item.data as any));
      const primActive =
        existingData.status === 'active' &&
        !isAccessExpired(getAccessExpiryTimestamp(existingData as any));

      if (
        (secActive && !primActive) ||
        (secActive === primActive &&
          getRecordTimestamp(item.data as any) > getRecordTimestamp(existingData as any))
      ) {
        await setDoc(
          doc(db, collectionName, existingPrimary.id),
          {
            ...item.data,
            id: existingPrimary.id,
            studentUid: primaryUid,
            userId: primaryUid,
            studentId: primaryAccountNumber,
            studentName: primaryName,
            studentEmail: primaryEmail,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
      await deleteDoc(doc(db, collectionName, item.id));
      migrated += 1;
    } else {
      const canonicalAccessId = `access_${primaryUid}_${courseId}`;
      await setDoc(
        doc(db, collectionName, canonicalAccessId),
        {
          ...item.data,
          id: canonicalAccessId,
          studentUid: primaryUid,
          userId: primaryUid,
          studentId: primaryAccountNumber,
          studentName: primaryName,
          studentEmail: primaryEmail,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      if (item.id !== canonicalAccessId) {
        await deleteDoc(doc(db, collectionName, item.id));
      }
      migrated += 1;
    }
  }

  return migrated;
}

/**
 * Physically merges duplicate same-email Firestore `/users/{uid}` profiles into the
 * single canonical primary `/users/{primaryUid}` document, migrates dependent records,
 * and deletes redundant `/users/{secondaryUid}` documents.
 *
 * Strictly gated on verified Super Admin (`raufurrahimssc2027@gmail.com`) per `firestore.rules`.
 */
export async function executeDuplicateAccountMergeAndDelete(params: {
  rawUsers: UserProfile[];
  adminRecords?: AdminRecord[];
  accessRecords?: CourseAccessItem[];
  salesRecords?: SaleRecord[];
  currentAuthUid?: string;
  currentAuthEmail?: string | null;
}): Promise<DuplicateMergeResult> {
  const callerEmail = normalizeEmail(params.currentAuthEmail);
  if (callerEmail !== SOLE_SUPER_ADMIN_EMAIL) {
    return { mergedGroups: 0, deletedCount: 0, migratedRefs: 0, errors: [] };
  }

  const groups = findDuplicateUserGroups(params);
  if (groups.length === 0) {
    return { mergedGroups: 0, deletedCount: 0, migratedRefs: 0, errors: [] };
  }

  const adminEmails = new Set<string>([SOLE_SUPER_ADMIN_EMAIL]);
  const adminUids = new Set<string>();
  (params.adminRecords || []).forEach((adm) => {
    if (adm.active === false) return;
    const e = normalizeEmail(adm.email);
    if (e) adminEmails.add(e);
    if (adm.uid) adminUids.add(adm.uid);
    if (adm.id) adminUids.add(adm.id);
  });

  let mergedGroups = 0;
  let deletedCount = 0;
  let migratedRefs = 0;
  const errors: string[] = [];

  for (const group of groups) {
    const primary = group.primary;
    const primaryUid = primary.uid || primary.id;
    if (!primaryUid) continue;

    try {
      const allDocs = [primary, ...group.secondaries];

      const mergedProviders = Array.from(
        new Set(
          allDocs.flatMap((d) =>
            Array.isArray(d.authProviders) ? d.authProviders : []
          )
        )
      );

      const mergedCompletedClassIds = Array.from(
        new Set(allDocs.flatMap((d) => d.completedClassIds || []))
      );
      const mergedCompletedSlideIds = Array.from(
        new Set(allDocs.flatMap((d) => d.completedSlideIds || []))
      );
      const mergedEnrolledCourseIds = Array.from(
        new Set(allDocs.flatMap((d) => d.enrolledCourseIds || []))
      );

      const bestPhoto =
        allDocs.find((d) => Boolean((d.photoURL || '').trim()))?.photoURL ||
        allDocs.find((d) => Boolean((d.avatarUrl || '').trim()))?.avatarUrl ||
        '';
      const bestAvatar =
        allDocs.find((d) => Boolean((d.avatarUrl || '').trim()))?.avatarUrl ||
        bestPhoto;

      const bestPhone =
        allDocs.find((d) => d.phone && d.phone !== '+880 1700-000000')?.phone ||
        primary.phone ||
        '';

      const totalStudySeconds = allDocs.reduce(
        (acc, d) => acc + (Number(d.totalStudySeconds) || 0),
        0
      );

      const bestRole: 'student' | 'admin' = allDocs.some((d) =>
        isAdminProfile(d, adminEmails, adminUids)
      )
        ? 'admin'
        : 'student';

      const bestReferralCode =
        allDocs.find((d) => Boolean((d.referralCode || '').trim()))?.referralCode ||
        '';

      const bestReferredBy =
        allDocs.find(
          (d) =>
            Boolean((d.referredBy || '').trim()) &&
            !allDocs.some((x) => (x.uid || x.id) === d.referredBy)
        )?.referredBy || null;
      const bestReferredByCode =
        allDocs.find((d) => Boolean((d.referredByCode || '').trim()))?.referredByCode ||
        null;

      const canonicalAccountNumber =
        primary.accountNumber && primary.accountNumber.startsWith('NX-')
          ? primary.accountNumber
          : allDocs.find((d) => d.accountNumber && d.accountNumber.startsWith('NX-'))
              ?.accountNumber ||
            generateCanonicalAccountNumber(group.email, primaryUid);

      const primaryUpdate: Record<string, any> = {
        id: primaryUid,
        uid: primaryUid,
        accountNumber: canonicalAccountNumber,
        email: group.email,
        name: group.resolvedName.name,
        nameSource: group.resolvedName.nameSource,
        role: bestRole,
        emailVerified: allDocs.some((d) => d.emailVerified === true),
        photoURL: bestPhoto,
        avatarUrl: bestAvatar,
        completedClassIds: mergedCompletedClassIds,
        completedSlideIds: mergedCompletedSlideIds,
        enrolledCourseIds: mergedEnrolledCourseIds,
        totalStudySeconds,
        updatedAt: serverTimestamp(),
      };

      if (mergedProviders.length > 0) {
        primaryUpdate.authProviders = mergedProviders;
      }
      if (bestPhone) {
        primaryUpdate.phone = bestPhone;
      }
      if (bestReferralCode) {
        primaryUpdate.referralCode = bestReferralCode;
      }
      if (bestReferredBy) {
        primaryUpdate.referredBy = bestReferredBy;
      }
      if (bestReferredByCode) {
        primaryUpdate.referredByCode = bestReferredByCode;
      }

      await setDoc(doc(db, 'users', primaryUid), primaryUpdate, { merge: true });

      for (const sec of group.secondaries) {
        const secondaryUid = sec.uid || sec.id;
        if (!secondaryUid || secondaryUid === primaryUid) continue;
        // Safety guard: never delete the currently signed-in Super Admin doc
        if (params.currentAuthUid && secondaryUid === params.currentAuthUid) continue;

        migratedRefs += await migrateCourseAccessCollection(
          'courseAccess',
          secondaryUid,
          primaryUid,
          group.resolvedName.name,
          group.email,
          canonicalAccountNumber
        );
        migratedRefs += await migrateCourseAccessCollection(
          'enrollments',
          secondaryUid,
          primaryUid,
          group.resolvedName.name,
          group.email,
          canonicalAccountNumber
        );
        migratedRefs += await migrateSimpleUidField(
          'enrollmentRequests',
          'studentUid',
          secondaryUid,
          primaryUid,
          {
            studentId: canonicalAccountNumber,
            studentAccountNumber: canonicalAccountNumber,
            studentName: group.resolvedName.name,
            studentEmail: group.email,
          }
        );
        migratedRefs += await migrateSimpleUidField(
          'sales',
          'studentUid',
          secondaryUid,
          primaryUid,
          {
            studentId: canonicalAccountNumber,
            studentName: group.resolvedName.name,
            studentEmail: group.email,
          }
        );
        migratedRefs += await migrateSimpleUidField(
          'referrals',
          'referrerId',
          secondaryUid,
          primaryUid
        );
        migratedRefs += await migrateSimpleUidField(
          'referrals',
          'referredUserId',
          secondaryUid,
          primaryUid
        );
        migratedRefs += await migrateSimpleUidField(
          'referralTransactions',
          'referrerId',
          secondaryUid,
          primaryUid
        );
        migratedRefs += await migrateSimpleUidField(
          'referralTransactions',
          'referredUserId',
          secondaryUid,
          primaryUid
        );
        migratedRefs += await migrateSimpleUidField(
          'walletTransactions',
          'userId',
          secondaryUid,
          primaryUid
        );
        migratedRefs += await migrateSimpleUidField(
          'withdrawals',
          'userId',
          secondaryUid,
          primaryUid
        );
        migratedRefs += await migrateSimpleUidField(
          'withdrawalRequests',
          'userId',
          secondaryUid,
          primaryUid
        );
        migratedRefs += await migrateSimpleUidField(
          'quizAttempts',
          'studentId',
          secondaryUid,
          primaryUid,
          { studentName: group.resolvedName.name, studentEmail: group.email }
        );
        migratedRefs += await migrateSimpleUidField(
          'userDailyActivity',
          'userId',
          secondaryUid,
          primaryUid
        );
        migratedRefs += await migrateSimpleUidField(
          'referralCodes',
          'uid',
          secondaryUid,
          primaryUid,
          {
            name: group.resolvedName.name,
            accountNumber: canonicalAccountNumber,
          }
        );
        migratedRefs += await migrateSimpleUidField(
          'users',
          'referredBy',
          secondaryUid,
          primaryUid
        );

        // Clean up subcollection sessions on duplicate doc
        try {
          const sessionSnap = await getDocs(
            collection(db, 'users', secondaryUid, 'sessions')
          );
          for (const sDoc of sessionSnap.docs) {
            await deleteDoc(doc(db, 'users', secondaryUid, 'sessions', sDoc.id)).catch(
              () => {}
            );
          }
        } catch {
          // Ignore subcollection read failures
        }

        // Delete redundant secondary user document permanently
        await deleteDoc(doc(db, 'users', secondaryUid));
        deletedCount += 1;
      }

      mergedGroups += 1;
    } catch (err: any) {
      console.error(`[DuplicateMerger] Failed merging ${group.email}:`, err);
      errors.push(`${group.email}: ${err?.message || 'Merge failed'}`);
    }
  }

  if (deletedCount > 0 || migratedRefs > 0) {
    await reconcileAllCourseEnrollments().catch(() => {});
  }

  return { mergedGroups, deletedCount, migratedRefs, errors };
}
