import {
  AdminRecord,
  CourseAccessItem,
  SaleRecord,
  UserProfile,
} from '../types';
import {
  getAccessExpiryTimestamp,
  getRecordTimestamp,
  isAccessExpired,
} from './courseAccessService';

export const SOLE_SUPER_ADMIN_EMAIL = 'raufurrahimssc2027@gmail.com';

export function normalizeEmail(email?: string | null): string {
  if (!email) return '';
  const clean = email.replace(/\s+/g, '').toLowerCase().trim();
  return clean.endsWith('@googlemail.com')
    ? clean.slice(0, -'@googlemail.com'.length) + '@gmail.com'
    : clean;
}

export function isSuperAdminEmail(email?: string | null): boolean {
  return normalizeEmail(email) === SOLE_SUPER_ADMIN_EMAIL;
}

export function isSuperAdminProfile(user?: Partial<UserProfile> | null): boolean {
  if (!user) return false;
  if (isSuperAdminEmail(user.email)) return true;
  if ((user as { role?: string }).role === 'super_admin') return true;
  if (user.adminRole === 'super_admin') return true;
  return false;
}

export const OMR_ROLL_DIGIT_COUNT = 6;
export const OMR_REGISTRATION_DIGIT_COUNT = 10;

export function isValidOmrRollNumber(value?: string | null): boolean {
  return /^\d{6}$/.test(String(value || '').trim());
}

export function isValidOmrRegistrationNumber(value?: string | null): boolean {
  return /^\d{10}$/.test(String(value || '').trim());
}

/**
 * Generates a deterministic Nexora student ID (`NX-XXXXXX`) seeded by normalized email
 * so the exact same Gmail receives the exact same student ID regardless of provider or UID.
 */
export function generateCanonicalAccountNumber(
  email?: string | null,
  uid?: string | null
): string {
  const normEmail = normalizeEmail(email);
  const seed = normEmail || (uid || '').trim();
  if (!seed) return 'NX-100001';
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return `NX-${100000 + (hash % 900000)}`;
}

function hashSeed32(seed: string, initial: number, multiplier: number): number {
  let h = initial >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, multiplier) >>> 0;
  }
  // Avalanche mix
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Generates a deterministic 6-digit Roll Number matching the 6 columns on the official Nexora OMR Sheet.
 */
export function generateCanonicalRollNumber(
  email?: string | null,
  uid?: string | null
): string {
  const normEmail = normalizeEmail(email);
  const seed = normEmail || (uid || '').trim();
  if (!seed) return '100001';
  const h = hashSeed32(`roll:${seed}`, 0x811c9dc5, 0x01000193);
  return String(100000 + (h % 900000)).padStart(OMR_ROLL_DIGIT_COUNT, '0');
}

/**
 * Generates a deterministic 10-digit Registration Number matching the 10 columns on the official Nexora OMR Sheet.
 */
export function generateCanonicalRegistrationNumber(
  email?: string | null,
  uid?: string | null
): string {
  const normEmail = normalizeEmail(email);
  const seed = normEmail || (uid || '').trim();
  if (!seed) return '1000000001';
  const hi = hashSeed32(`regA:${seed}`, 0x9e3779b9, 0x85ebca6b);
  const lo = hashSeed32(`regB:${seed}`, 0x243f6a88, 0x9e3779b1);
  // Combine into safe 53-bit integer (< 2^53) over a 9,000,000,000 space for uniform 10-digit codes
  const combined = ((hi & 0x1fffff) * 4294967296) + lo;
  return String(1000000000 + (combined % 9000000000)).padStart(
    OMR_REGISTRATION_DIGIT_COUNT,
    '0'
  );
}

export function isAdminProfile(
  user: Partial<UserProfile>,
  adminEmails?: Set<string>,
  adminUids?: Set<string>
): boolean {
  const email = normalizeEmail(user.email);
  const uid = user.uid || user.id || '';
  if (email === SOLE_SUPER_ADMIN_EMAIL) return true;
  if (user.role === 'admin' || (user as any).role === 'super_admin') return true;
  if (user.adminRole === 'admin' || user.adminRole === 'super_admin') return true;
  if (email && adminEmails?.has(email)) return true;
  if (uid && adminUids?.has(uid)) return true;
  return false;
}

export function hasVerifiedIdentitySignal(
  user: UserProfile,
  context: {
    accessUidSet: Set<string>;
    salesUidSet: Set<string>;
    adminEmails: Set<string>;
    adminUids: Set<string>;
  }
): boolean {
  const uid = user.uid || user.id || '';
  const photo = (user.photoURL || user.avatarUrl || '').toLowerCase();
  const hasGoogleAvatar =
    photo.includes('googleusercontent.com') || photo.includes('ggpht.com');
  const providers = Array.isArray(user.authProviders) ? user.authProviders : [];
  const hasLinkedProviders =
    providers.includes('google.com') && providers.includes('password');

  if (isAdminProfile(user, context.adminEmails, context.adminUids)) return true;
  if (user.emailVerified === true) return true;
  if (hasLinkedProviders || providers.includes('google.com')) return true;
  if (hasGoogleAvatar && user.emailVerified !== false) return true;
  if (uid && (context.accessUidSet.has(uid) || context.salesUidSet.has(uid))) {
    return true;
  }
  return false;
}

export function isPlaceholderUserName(
  name?: string | null,
  email?: string | null,
  nameSource?: string | null
): boolean {
  const clean = (name || '').trim();
  if (!clean || clean === 'শিক্ষার্থী' || clean === 'Student') return true;
  if (nameSource === 'placeholder') return true;
  const normalizedEmail = normalizeEmail(email);
  const emailLocal = normalizedEmail ? normalizedEmail.split('@')[0] : '';
  if (emailLocal && clean.toLowerCase() === emailLocal.toLowerCase()) return true;
  return false;
}

function isEmailRegistrationDoc(u: UserProfile): boolean {
  if (u.nameSource === 'custom') return true;
  if (u.nameSource === 'google') return false;
  const providers = Array.isArray(u.authProviders) ? u.authProviders : [];
  if (providers.includes('password') && !providers.includes('google.com')) return true;
  const photo = (u.photoURL || u.avatarUrl || '').toLowerCase();
  const hasGooglePhoto = photo.includes('googleusercontent.com') || photo.includes('ggpht.com');
  if (!providers.includes('google.com') && !hasGooglePhoto && u.emailVerified !== true) {
    return true;
  }
  return false;
}

/**
 * Enforces cross-provider display name precedence:
 * 1. Explicit custom name entered during Email registration / profile setup wins across BOTH Email and Google.
 * 2. If no custom name was provided (blank / placeholder), fall back to Gmail/Google displayName.
 */
export function resolvePreferredMergedName(
  docs: UserProfile[],
  email?: string | null
): { name: string; nameSource: 'custom' | 'google' | 'placeholder' } {
  const normEmail = normalizeEmail(email || docs[0]?.email);
  const emailLocal = normEmail ? normEmail.split('@')[0] : '';

  // 1. Explicit custom name source
  const explicitCustom = docs.find(
    (d) =>
      d.nameSource === 'custom' &&
      !isPlaceholderUserName(d.name, normEmail, d.nameSource)
  );
  if (explicitCustom?.name?.trim()) {
    return { name: explicitCustom.name.trim(), nameSource: 'custom' };
  }

  // 2. Real (non-placeholder) name from an Email-registered doc
  const emailRegisteredReal = docs.find(
    (d) =>
      isEmailRegistrationDoc(d) &&
      !isPlaceholderUserName(d.name, normEmail, d.nameSource)
  );
  if (emailRegisteredReal?.name?.trim()) {
    return { name: emailRegisteredReal.name.trim(), nameSource: 'custom' };
  }

  // 3. Real name from Gmail / Google-linked doc
  const anyReal = docs.find(
    (d) => !isPlaceholderUserName(d.name, normEmail, d.nameSource)
  );
  if (anyReal?.name?.trim()) {
    return { name: anyReal.name.trim(), nameSource: 'google' };
  }

  // 4. Placeholder fallback
  const firstNonEmpty = docs.find((d) => Boolean((d.name || '').trim()));
  return {
    name: firstNonEmpty?.name?.trim() || emailLocal || 'শিক্ষার্থী',
    nameSource: 'placeholder',
  };
}

export function scoreUserProfileWithContext(
  u: UserProfile,
  ctx: {
    adminEmails: Set<string>;
    adminUids: Set<string>;
    accessUidSet: Set<string>;
    accessEmailSet: Set<string>;
    salesUidSet: Set<string>;
    currentAuthUid?: string;
  }
): number {
  const uid = u.uid || u.id || '';
  const email = normalizeEmail(u.email);
  let score = 0;

  if (ctx.currentAuthUid && uid === ctx.currentAuthUid) score += 2000;
  if (isAdminProfile(u, ctx.adminEmails, ctx.adminUids)) score += 1000;
  if (
    (uid && (ctx.accessUidSet.has(uid) || ctx.salesUidSet.has(uid))) ||
    (Array.isArray(u.enrolledCourseIds) && u.enrolledCourseIds.length > 0)
  ) {
    score += 300;
  }
  if (u.emailVerified === true) score += 150;
  if (Array.isArray(u.authProviders) && u.authProviders.length > 1) score += 120;
  if (email && ctx.accessEmailSet.has(email)) score += 50;
  if (u.photoURL || u.avatarUrl) score += 40;
  if (!isPlaceholderUserName(u.name, email, u.nameSource)) score += 20;
  if (u.referralCode) score += 10;
  if (u.emailVerified === false) score -= 250;
  return score;
}

export interface ReconcileStudentsParams {
  rawUsers: UserProfile[];
  accessRecords?: CourseAccessItem[];
  salesRecords?: SaleRecord[];
  adminRecords?: AdminRecord[];
}

/**
 * Produces a canonical, deduplicated student directory from raw Firestore `/users`,
 * `courseAccess`, `sales`, and `admins` records.
 */
export function reconcileCanonicalStudents({
  rawUsers,
  accessRecords = [],
  salesRecords = [],
  adminRecords = [],
}: ReconcileStudentsParams): UserProfile[] {
  const userMap = new Map<string, UserProfile>();
  const emailToUidMap = new Map<string, string>();
  const uidToCanonicalUidMap = new Map<string, string>();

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
    accessUidSet,
    accessEmailSet,
    salesUidSet,
    adminEmails,
    adminUids,
  };

  const scoreUserProfile = (u: UserProfile): number =>
    scoreUserProfileWithContext(u, scoreCtx);

  const mergeSecondaryIntoPrimary = (
    primary: UserProfile,
    secondary: UserProfile
  ): UserProfile => {
    const primaryUid = primary.uid || primary.id;
    const secondaryUid = secondary.uid || secondary.id;
    const email = normalizeEmail(primary.email || secondary.email);
    const resolvedName = resolvePreferredMergedName([primary, secondary], email);

    const mergedAliases = Array.from(
      new Set([
        ...(primary.aliasUids || (primaryUid ? [primaryUid] : [])),
        ...(secondary.aliasUids || (secondaryUid ? [secondaryUid] : [])),
      ])
    );

    const mergedProviders = Array.from(
      new Set([
        ...(Array.isArray(primary.authProviders) ? primary.authProviders : []),
        ...(Array.isArray(secondary.authProviders) ? secondary.authProviders : []),
      ])
    );

    return {
      ...primary,
      aliasUids: mergedAliases,
      authProviders: mergedProviders.length > 0 ? mergedProviders : primary.authProviders,
      emailVerified:
        primary.emailVerified === true || secondary.emailVerified === true
          ? true
          : primary.emailVerified,
      name: resolvedName.name,
      nameSource: resolvedName.nameSource,
      photoURL: primary.photoURL || secondary.photoURL || '',
      avatarUrl:
        primary.avatarUrl ||
        secondary.avatarUrl ||
        primary.photoURL ||
        secondary.photoURL ||
        '',
      phone:
        primary.phone && primary.phone !== '+880 1700-000000'
          ? primary.phone
          : secondary.phone || primary.phone,
      rollNumber: isValidOmrRollNumber(primary.rollNumber)
        ? primary.rollNumber
        : isValidOmrRollNumber(secondary.rollNumber)
        ? secondary.rollNumber
        : generateCanonicalRollNumber(email, primaryUid || secondaryUid),
      registrationNumber: isValidOmrRegistrationNumber(primary.registrationNumber)
        ? primary.registrationNumber
        : isValidOmrRegistrationNumber(secondary.registrationNumber)
        ? secondary.registrationNumber
        : generateCanonicalRegistrationNumber(email, primaryUid || secondaryUid),
      referralCode: primary.referralCode || secondary.referralCode || '',
      referredBy: primary.referredBy || secondary.referredBy,
      referredByCode: primary.referredByCode || secondary.referredByCode,
      pendingReferralCode:
        primary.pendingReferralCode || secondary.pendingReferralCode || null,
      pendingReferralCourseId:
        primary.pendingReferralCourseId || secondary.pendingReferralCourseId || null,
      pendingReferralStatus:
        primary.pendingReferralStatus || secondary.pendingReferralStatus || null,
      pendingReferralDiscountRate:
        primary.pendingReferralDiscountRate ||
        secondary.pendingReferralDiscountRate ||
        null,
      pendingReferralCommissionRate:
        primary.pendingReferralCommissionRate ||
        secondary.pendingReferralCommissionRate ||
        null,
      lastUsedReferralCode:
        primary.lastUsedReferralCode || secondary.lastUsedReferralCode || null,
      completedClassIds: Array.from(
        new Set([
          ...(primary.completedClassIds || []),
          ...(secondary.completedClassIds || []),
        ])
      ),
      completedSlideIds: Array.from(
        new Set([
          ...(primary.completedSlideIds || []),
          ...(secondary.completedSlideIds || []),
        ])
      ),
    };
  };

  // Process highest-scoring canonical profile first per normalized email
  const sortedRawUsers = [...rawUsers].sort((a, b) => {
    const diff = scoreUserProfile(b) - scoreUserProfile(a);
    if (diff !== 0) return diff;
    const tA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
    const tB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
    return (Number.isFinite(tB) ? tB : 0) - (Number.isFinite(tA) ? tA : 0);
  });

  sortedRawUsers.forEach((u) => {
    const uid = u.uid || u.id;
    if (!uid) return;
    const email = normalizeEmail(u.email);

    const existingCanonicalUid = email ? emailToUidMap.get(email) : undefined;
    const existingPrimary = existingCanonicalUid
      ? userMap.get(existingCanonicalUid)
      : undefined;

    // Automatically count and reconcile all profiles sharing the exact same normalized email
    // into 1 canonical student account (preserving aliasUids, enrollments, roles, and metadata).
    if (email && existingPrimary && existingCanonicalUid) {
      userMap.set(existingCanonicalUid, mergeSecondaryIntoPrimary(existingPrimary, u));
      uidToCanonicalUidMap.set(uid, existingCanonicalUid);
    } else {
      userMap.set(uid, {
        ...u,
        email,
        rollNumber: isValidOmrRollNumber(u.rollNumber)
          ? u.rollNumber
          : generateCanonicalRollNumber(email, uid),
        registrationNumber: isValidOmrRegistrationNumber(u.registrationNumber)
          ? u.registrationNumber
          : generateCanonicalRegistrationNumber(email, uid),
        aliasUids: Array.isArray(u.aliasUids) && u.aliasUids.length > 0 ? u.aliasUids : [uid],
        enrolledCourseIds: [],
      });
      uidToCanonicalUidMap.set(uid, uid);
      if (email && !emailToUidMap.has(email)) {
        emailToUidMap.set(email, uid);
      }
    }
  });

  // Group courseAccess records by canonical student key -> courseId -> latest record
  const studentCourseAccessMap = new Map<string, Map<string, CourseAccessItem>>();

  accessRecords.forEach((rec) => {
    const rawStudentUid = rec.studentUid || (rec as any).userId;
    const studentEmail = normalizeEmail(rec.studentEmail);
    const canonicalStudentUid =
      (rawStudentUid && uidToCanonicalUidMap.get(rawStudentUid)) ||
      (studentEmail && emailToUidMap.get(studentEmail)) ||
      rawStudentUid;
    const courseId = rec.courseId;

    if (courseId) {
      const key = canonicalStudentUid || studentEmail;
      if (key) {
        let cMap = studentCourseAccessMap.get(key);
        if (!cMap) {
          cMap = new Map<string, CourseAccessItem>();
          studentCourseAccessMap.set(key, cMap);
        }
        const existing = cMap.get(courseId);
        if (!existing || getRecordTimestamp(rec) >= getRecordTimestamp(existing)) {
          cMap.set(courseId, rec);
        }
      }
    }

    let targetUser: UserProfile | undefined;
    if (canonicalStudentUid && userMap.has(canonicalStudentUid)) {
      targetUser = userMap.get(canonicalStudentUid);
    } else if (studentEmail && emailToUidMap.has(studentEmail)) {
      targetUser = userMap.get(emailToUidMap.get(studentEmail)!);
    }

    if (targetUser) {
      if (!targetUser.email && studentEmail) {
        targetUser.email = studentEmail;
      }
      if (
        (!targetUser.name || targetUser.name === 'শিক্ষার্থী') &&
        rec.studentName &&
        rec.studentName !== 'শিক্ষার্থী'
      ) {
        targetUser.name = rec.studentName;
      }
      if (
        rec.studentId &&
        (!targetUser.accountNumber || !targetUser.accountNumber.startsWith('NX-'))
      ) {
        targetUser.accountNumber = rec.studentId;
      }
    } else if (rawStudentUid) {
      const accNum =
        rec.studentId && rec.studentId.startsWith('NX-')
          ? rec.studentId
          : generateCanonicalAccountNumber(studentEmail, rawStudentUid);
      const synthUser: UserProfile = {
        id: rawStudentUid,
        uid: rawStudentUid,
        aliasUids: [rawStudentUid],
        role: 'student',
        accountNumber: accNum,
        rollNumber: generateCanonicalRollNumber(studentEmail, rawStudentUid),
        registrationNumber: generateCanonicalRegistrationNumber(studentEmail, rawStudentUid),
        name: rec.studentName || (studentEmail ? studentEmail.split('@')[0] : 'শিক্ষার্থী'),
        email: studentEmail,
        photoURL:
          rec.studentPhoto ||
          'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
        avatarUrl:
          rec.studentPhoto ||
          'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
        phone: '+880 1700-000000',
        enrolledCourseIds: [],
        completedClassIds: [],
        completedSlideIds: [],
        joinedDate: '২০২৬',
        createdAt: rec.grantedAt || new Date().toISOString(),
        updatedAt: rec.grantedAt || new Date().toISOString(),
        preferredLanguage: 'bn',
        preferredTheme: 'light',
      };
      userMap.set(rawStudentUid, synthUser);
      uidToCanonicalUidMap.set(rawStudentUid, rawStudentUid);
      if (studentEmail && !emailToUidMap.has(studentEmail)) {
        emailToUidMap.set(studentEmail, rawStudentUid);
      }
    }
  });

  // Populate active enrolledCourseIds from latest authoritative access records
  userMap.forEach((u, uid) => {
    const email = normalizeEmail(u.email);
    const cMap =
      studentCourseAccessMap.get(uid) ||
      (email ? studentCourseAccessMap.get(email) : undefined);
    if (cMap) {
      const activeIds: string[] = [];
      cMap.forEach((rec, courseId) => {
        const isExp =
          isAccessExpired(getAccessExpiryTimestamp(rec)) || rec.status === 'expired';
        if (rec.status === 'active' && !isExp) {
          activeIds.push(courseId);
        }
      });
      u.enrolledCourseIds = activeIds;
    } else {
      u.enrolledCourseIds = [];
    }
  });

  // Cross-reference salesRecords to enrich missing metadata or synthesize missing students
  salesRecords.forEach((sale) => {
    const rawStudentUid = sale.studentUid;
    const studentEmail = normalizeEmail(sale.studentEmail);
    const canonicalStudentUid =
      (rawStudentUid && uidToCanonicalUidMap.get(rawStudentUid)) ||
      (studentEmail && emailToUidMap.get(studentEmail)) ||
      rawStudentUid;

    let targetUser: UserProfile | undefined;
    if (canonicalStudentUid && userMap.has(canonicalStudentUid)) {
      targetUser = userMap.get(canonicalStudentUid);
    } else if (studentEmail && emailToUidMap.has(studentEmail)) {
      targetUser = userMap.get(emailToUidMap.get(studentEmail)!);
    }

    if (targetUser) {
      if (!targetUser.email && studentEmail) {
        targetUser.email = studentEmail;
      }
      if (
        (!targetUser.name || targetUser.name === 'শিক্ষার্থী') &&
        sale.studentName &&
        sale.studentName !== 'Student' &&
        sale.studentName !== 'শিক্ষার্থী'
      ) {
        targetUser.name = sale.studentName;
      }
      if (
        sale.studentId &&
        (!targetUser.accountNumber || !targetUser.accountNumber.startsWith('NX-'))
      ) {
        targetUser.accountNumber = sale.studentId;
      }
      if (sale.courseId && !targetUser.enrolledCourseIds.includes(sale.courseId)) {
        targetUser.enrolledCourseIds = [...targetUser.enrolledCourseIds, sale.courseId];
      }
    } else if (rawStudentUid) {
      const accNum =
        sale.studentId && sale.studentId.startsWith('NX-')
          ? sale.studentId
          : generateCanonicalAccountNumber(studentEmail, rawStudentUid);
      const synthUser: UserProfile = {
        id: rawStudentUid,
        uid: rawStudentUid,
        aliasUids: [rawStudentUid],
        role: 'student',
        accountNumber: accNum,
        rollNumber: generateCanonicalRollNumber(studentEmail, rawStudentUid),
        registrationNumber: generateCanonicalRegistrationNumber(studentEmail, rawStudentUid),
        name:
          sale.studentName && sale.studentName !== 'Student'
            ? sale.studentName
            : studentEmail
            ? studentEmail.split('@')[0]
            : 'শিক্ষার্থী',
        email: studentEmail,
        photoURL:
          'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
        avatarUrl:
          'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
        phone: '+880 1700-000000',
        enrolledCourseIds: sale.courseId ? [sale.courseId] : [],
        completedClassIds: [],
        completedSlideIds: [],
        joinedDate: '২০২৬',
        createdAt: sale.date || sale.createdAt || new Date().toISOString(),
        updatedAt: sale.date || sale.createdAt || new Date().toISOString(),
        preferredLanguage: 'bn',
        preferredTheme: 'light',
      };
      userMap.set(rawStudentUid, synthUser);
      uidToCanonicalUidMap.set(rawStudentUid, rawStudentUid);
      if (studentEmail && !emailToUidMap.has(studentEmail)) {
        emailToUidMap.set(studentEmail, rawStudentUid);
      }
    }
  });

  return Array.from(userMap.values());
}
