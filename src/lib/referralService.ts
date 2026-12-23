import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  runTransaction,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  Course,
  ReferralRecord,
  WalletTransaction,
  WithdrawalRequest,
  UserProfile,
  StudentWalletSummary,
  CommissionInputType,
} from '../types';

function withReferralTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('REFERRAL_TIMEOUT')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

/**
 * Fetch document directly from server to prevent stale cache,
 * with graceful timeout and fallback to getDoc if offline/slow.
 */
export async function getFreshDoc(docRef: any): Promise<any> {
  try {
    return await withReferralTimeout(getDocFromServer(docRef), 2500);
  } catch {
    return await withReferralTimeout(getDoc(docRef), 2500);
  }
}

/**
 * Clean Unique Referral Code Generator & Claimer
 * Assigns a permanent, unique referral code (e.g. NX12345) to a student.
 */
export function generateUniqueReferralCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'NX';
  for (let i = 0; i < 5; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

export async function findReferrerByCode(code: string): Promise<UserProfile | null> {
  if (!code || !code.trim()) return null;
  const cleanCode = code.trim().toUpperCase();
  try {
    // 1. Direct document lookup on publicly readable /referralCodes/{code}
    const codeRef = doc(db, 'referralCodes', cleanCode);
    const codeSnap = await withReferralTimeout(getDoc(codeRef), 2500);
    if (codeSnap.exists()) {
      const cData = codeSnap.data();
      return {
        id: cData.uid,
        uid: cData.uid,
        name: cData.name || 'শিক্ষার্থী',
        referralCode: cleanCode,
        accountNumber: cData.accountNumber || '',
        email: cData.email || '',
      } as UserProfile;
    }

    // 2. Fallback query on users collection (only succeeds if user has permissions)
    try {
      const q = query(collection(db, 'users'), where('referralCode', '==', cleanCode));
      const snap = await withReferralTimeout(getDocs(q), 2500);
      if (!snap.empty) {
        const docData = snap.docs[0].data();
        return { id: snap.docs[0].id, uid: snap.docs[0].id, ...docData } as UserProfile;
      }
    } catch {
      // Non-fatal fallback notice
    }

    return null;
  } catch (err) {
    console.warn('[findReferrerByCode notice]:', err);
    return null;
  }
}

export async function claimAndAssignUniqueReferralCode(
  studentUid: string,
  studentName?: string,
  accountNumber?: string
): Promise<string> {
  if (!studentUid) return '';

  const fallbackCode = `NX${studentUid.slice(0, 5).toUpperCase()}`;

  try {
    // 1. Check if user already has a referral code saved in profile
    const userRef = doc(db, 'users', studentUid);
    let userSnap: any = null;
    let permissionBlocked = false;
    try {
      userSnap = await withReferralTimeout(getDoc(userRef), 2200);
    } catch (readErr: any) {
      const code = readErr?.code || '';
      if (code === 'permission-denied' || String(readErr?.message || '').toLowerCase().includes('permission')) {
        permissionBlocked = true;
      }
      console.warn('[claimAndAssignUniqueReferralCode] User doc read notice:', readErr?.message || readErr);
    }

    if (userSnap && userSnap.exists()) {
      const uData = userSnap.data();
      if (uData.referralCode && typeof uData.referralCode === 'string' && uData.referralCode.trim()) {
        const existingCode = uData.referralCode.trim().toUpperCase();
        // Sync index in background without blocking auth completion
        getDoc(doc(db, 'referralCodes', existingCode))
          .then((existingRefDoc) => {
            if (!existingRefDoc.exists()) {
              return setDoc(doc(db, 'referralCodes', existingCode), {
                code: existingCode,
                uid: studentUid,
                name: studentName || uData.name || '',
                accountNumber: accountNumber || uData.accountNumber || '',
                createdAt: serverTimestamp(),
              });
            }
          })
          .catch(() => {});
        return existingCode;
      }
    }

    // Deterministic fallback when Firestore rules block user document access
    if (permissionBlocked) {
      return fallbackCode;
    }

    // 2. Generate a new unique code: NX + 5 alphanumeric characters
    let newCode = '';
    let isUnique = false;
    let attempts = 0;

    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Avoid ambiguous chars O, 0, 1, I

    while (!isUnique && attempts < 3) {
      attempts++;
      let randStr = '';
      for (let i = 0; i < 5; i++) {
        randStr += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      newCode = `NX${randStr}`;

      try {
        const codeRef = doc(db, 'referralCodes', newCode);
        const codeSnap = await withReferralTimeout(getDoc(codeRef), 2000);
        if (!codeSnap.exists()) {
          isUnique = true;
        }
      } catch (checkErr) {
        console.warn('[claimAndAssignUniqueReferralCode] Candidate check notice:', checkErr);
        break;
      }
    }

    if (!isUnique || !newCode) {
      newCode = fallbackCode;
    }

    // 3. Register in unique referralCodes collection (bounded timeout)
    await withReferralTimeout(
      setDoc(
        doc(db, 'referralCodes', newCode),
        {
          code: newCode,
          uid: studentUid,
          name: studentName || '',
          accountNumber: accountNumber || '',
          createdAt: serverTimestamp(),
        },
        { merge: true }
      ),
      2000
    ).catch((refRegErr) => {
      console.warn('[claimAndAssignUniqueReferralCode] referralCodes registration notice:', refRegErr);
    });

    // 4. Save permanently to user profile if user doc exists
    if (userSnap && userSnap.exists()) {
      updateDoc(userRef, {
        referralCode: newCode,
        updatedAt: serverTimestamp(),
      }).catch((updateErr) => {
        console.warn('[claimAndAssignUniqueReferralCode] Non-fatal user profile update notice:', updateErr);
      });
    }

    return newCode;
  } catch (err) {
    console.warn('[claimAndAssignUniqueReferralCode notice]:', err);
    return fallbackCode;
  }
}

export interface ValidationResult {
  isValid: boolean;
  error?: string;
  referralCode?: string;
  referrer?: {
    uid: string;
    name: string;
    email?: string;
    accountNumber?: string;
  };
  courseId?: string;
  courseTitle?: string;
  originalPrice?: number;
  discountType?: CommissionInputType;
  discountValue?: number;
  discountAmount?: number;
  finalPayablePrice?: number;
  commissionType?: CommissionInputType;
  commissionValue?: number;
  commissionAmount?: number;
  // Compatibility fields
  studentDiscountRate?: number;
  commissionRate?: number;
}

/**
 * Centralized Referral Code Validator
 * Validates:
 * 1. Referral code exists and belongs to a valid student.
 * 2. Student cannot use their own referral code (self-referral check).
 * 3. Course-wise Referral Policy is checked. If Referral OFF, returns invalid.
 * 4. Loads ONLY that specific course's Referral Policy to compute discount & commission.
 */
export async function validateReferralCode(params: {
  code: string;
  currentUserId?: string;
  courseId: string;
  coursePrice: number;
  currentUserReferralCode?: string;
  currentUserEmail?: string;
  adminId?: string;
  language?: 'bn' | 'en';
}): Promise<ValidationResult> {
  const isBn = params.language !== 'en';
  const cleanCode = (params.code || '').trim().toUpperCase();

  if (!cleanCode) {
    return {
      isValid: false,
      error: isBn ? 'রেফারেল কোড প্রদান করুন' : 'Please enter a referral code',
    };
  }

  try {
    // 1. Look up referrer from referralCodes collection (allowed for all authenticated & public users)
    let referrerUid = '';
    let referrerData: any = null;

    const refCodeDoc = await getDoc(doc(db, 'referralCodes', cleanCode));
    if (refCodeDoc.exists()) {
      referrerData = refCodeDoc.data();
      referrerUid = referrerData.uid;
    } else {
      // Fallback: Query users collection if user has permission
      try {
        const usersRef = collection(db, 'users');
        const q = query(usersRef, where('referralCode', '==', cleanCode));
        const snap = await getDocs(q);
        if (!snap.empty) {
          const referrerDoc = snap.docs[0];
          referrerData = referrerDoc.data();
          referrerUid = referrerDoc.id;
        }
      } catch {
        // Non-fatal query fallback notice
      }
    }

    if (!referrerUid || !referrerData) {
      return {
        isValid: false,
        error: isBn ? 'ইনভ্যালিড বা অকার্যকর রেফারেল কোড' : 'Invalid referral code',
      };
    }

    // 2. Check Self-Referral Guard
    const buyerUid = params.currentUserId || '';
    if (buyerUid && referrerUid === buyerUid) {
      return {
        isValid: false,
        error: isBn
          ? 'নিজের রেফারেল কোড ব্যবহার করে নিজেই কোর্স কিনতে পারবেন না'
          : 'Self-referral is not allowed',
      };
    }

    // 3. Fetch specific Course Document
    const courseRef = doc(db, 'courses', params.courseId);
    const courseSnap = await getFreshDoc(courseRef);

    if (!courseSnap.exists()) {
      return {
        isValid: false,
        error: isBn ? 'কোর্সটি খুঁজে পাওয়া যায়নি' : 'Course not found',
      };
    }

    const courseData = courseSnap.data() as Course;

    // 4. Check Course Referral Status (ON / OFF)
    const isReferralEnabled =
      courseData.referralEnabled !== undefined
        ? Boolean(courseData.referralEnabled)
        : Boolean(courseData.referralCommissionEnabled ?? courseData.referralDiscountEnabled ?? false);

    if (!isReferralEnabled) {
      return {
        isValid: false,
        error: isBn
          ? 'এই কোর্সটির জন্য রেফারেল সুবিধা আপাতত বন্ধ রয়েছে'
          : 'Referral program is disabled for this course',
      };
    }

    // 5. Load Course-Specific Referral Policy (Strictly Course-wise)
    const discountType: CommissionInputType = courseData.studentDiscountType === 'fixed' ? 'fixed' : 'percentage';
    const discountValue = Math.max(0, Number(courseData.studentDiscountValue ?? courseData.referralDiscountValue ?? 0));

    const commissionType: CommissionInputType = courseData.referrerCommissionType === 'fixed' ? 'fixed' : 'percentage';
    const commissionValue = Math.max(0, Number(courseData.referrerCommissionValue ?? courseData.referralCommissionValue ?? 0));

    // 6. Calculate Student Discount
    const origPrice = Math.max(0, Number(params.coursePrice) || 0);
    let discountAmount = 0;

    if (discountType === 'percentage') {
      discountAmount = Math.round(origPrice * (discountValue / 100));
    } else {
      discountAmount = Math.min(origPrice, discountValue);
    }
    discountAmount = Math.max(0, Math.min(origPrice, discountAmount));

    const finalPayablePrice = Math.max(0, origPrice - discountAmount);

    // 7. Calculate Referrer Commission (based on course policy and purchase price)
    let commissionAmount = 0;
    if (commissionType === 'percentage') {
      commissionAmount = Math.round(finalPayablePrice * (commissionValue / 100));
    } else {
      commissionAmount = Math.min(finalPayablePrice, commissionValue);
    }
    commissionAmount = Math.max(0, Math.min(finalPayablePrice, commissionAmount));

    return {
      isValid: true,
      referralCode: cleanCode,
      referrer: {
        uid: referrerUid,
        name: referrerData.name || referrerData.displayName || 'শিক্ষার্থী',
        email: referrerData.email || '',
        accountNumber: referrerData.accountNumber || '',
      },
      courseId: params.courseId,
      courseTitle: courseData.titleBn || courseData.title || '',
      originalPrice: origPrice,
      discountType,
      discountValue,
      discountAmount,
      finalPayablePrice,
      commissionType,
      commissionValue,
      commissionAmount,
      studentDiscountRate: discountType === 'percentage' ? discountValue : 0,
      commissionRate: commissionType === 'percentage' ? commissionValue : 0,
    };
  } catch (err: any) {
    console.error('[validateReferralCode error]:', err);
    return {
      isValid: false,
      error: isBn ? 'কোড যাচাই করার সময় ত্রুটি ঘটেছে' : 'Error validating code',
    };
  }
}

/**
 * Historical Transaction Creator & Processor
 * Saves the complete calculation snapshot into referralTransactions and walletTransactions.
 */
export async function processOrderReferralCommission(params: {
  id: string; // Sale or Enrollment Request ID
  studentUid: string;
  studentName?: string;
  studentEmail?: string;
  studentAccountNumber?: string;
  courseId: string;
  courseTitle: string;
  amountPaid: number;
  originalPrice: number;
  adminId?: string;
  referralCode: string;
  paymentStatus?: string;
  enrollmentStatus?: string;
}): Promise<boolean> {
  const { id, studentUid, courseId, referralCode, originalPrice, amountPaid } = params;

  if (!referralCode || !referralCode.trim() || !courseId) {
    return false;
  }

  const cleanCode = referralCode.trim().toUpperCase();

  try {
    // 1. Prevent Duplicate Referral Transaction for the same Order / Sale ID
    const referralTxId = `REF_${id}`;
    const refDocRef = doc(db, 'referralTransactions', referralTxId);
    const existingSnap = await getDoc(refDocRef);

    if (existingSnap.exists()) {
      console.warn(`[processOrderReferralCommission] Referral transaction ${referralTxId} already exists. Skipping duplicate.`);
      return true;
    }

    // 2. Validate referral code & load course-specific policy snapshot
    const valResult = await validateReferralCode({
      code: cleanCode,
      currentUserId: studentUid,
      courseId,
      coursePrice: originalPrice,
    });

    if (!valResult.isValid || !valResult.referrer) {
      console.warn(`[processOrderReferralCommission] Invalid referral code ${cleanCode} for order ${id}. Skipping.`);
      return false;
    }

    const referrer = valResult.referrer;
    const nowIso = new Date().toISOString();

    // 3. Create Complete Historical Transaction Snapshot
    const snapshotRecord: ReferralRecord = {
      id: referralTxId,
      referralId: referralTxId,
      referrerId: referrer.uid,
      referrerCode: cleanCode,
      referrerName: referrer.name,
      referrerEmail: referrer.email,
      referredUserId: studentUid,
      referredUserName: params.studentName || 'শিক্ষার্থী',
      referredUserEmail: params.studentEmail || '',
      referredUserAccountNumber: params.studentAccountNumber || '',
      orderId: id,
      courseId,
      courseTitle: valResult.courseTitle || params.courseTitle || 'Course',
      originalCoursePrice: originalPrice,
      coursePrice: amountPaid,
      discountType: valResult.discountType || 'percentage',
      discountValue: valResult.discountValue || 0,
      discountAmount: valResult.discountAmount || 0,
      commissionType: valResult.commissionType || 'percentage',
      commissionValue: valResult.commissionValue || 0,
      commissionRate: valResult.commissionRate || 0,
      commissionAmount: valResult.commissionAmount || 0,
      status: 'pending', // Starts as pending until confirmed/clearance
      createdAt: nowIso,
    };

    // Save to referralTransactions collection
    await setDoc(refDocRef, {
      ...snapshotRecord,
      serverCreatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Dual-write to referrals collection for backward compatibility
    try {
      await setDoc(doc(db, 'referrals', referralTxId), {
        ...snapshotRecord,
        serverCreatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {}

    // 4. Create corresponding Wallet Transaction
    const walletTxId = `wtx_${referralTxId}`;
    const walletDocRef = doc(db, 'walletTransactions', walletTxId);

    const walletTx: WalletTransaction = {
      id: walletTxId,
      transactionId: referralTxId,
      userId: referrer.uid,
      type: 'credit',
      amount: valResult.commissionAmount || 0,
      status: 'pending',
      source: 'referral_commission',
      orderId: id,
      referralId: referralTxId,
      description: `Referral Commission — ${valResult.courseTitle || params.courseTitle}`,
      descriptionBn: `রেফারেল কমিশন — ${valResult.courseTitle || params.courseTitle}`,
      createdAt: nowIso,
    };

    await setDoc(walletDocRef, {
      ...walletTx,
      serverCreatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return true;
  } catch (err) {
    console.error('[processOrderReferralCommission error]:', err);
    return false;
  }
}

export async function reverseReferralCommission(
  referralId: string,
  optionsOrAdminUser?: string | { adminUser?: string; reason?: string },
  reasonParam?: string
): Promise<boolean> {
  const options = typeof optionsOrAdminUser === 'string'
    ? { adminUser: optionsOrAdminUser, reason: reasonParam }
    : optionsOrAdminUser;
  return updateReferralCommissionStatus(referralId, 'reversed', options);
}

/**
 * Updates referral commission status and synchronizes wallet transaction status
 */
export async function updateReferralCommissionStatus(
  referralId: string,
  newStatus: 'pending' | 'available' | 'paid' | 'cancelled' | 'reversed',
  options?: { adminUser?: string; reason?: string }
): Promise<boolean> {
  if (!referralId) return false;

  try {
    const nowIso = new Date().toISOString();

    // 1. Update referralTransactions
    const refDoc = doc(db, 'referralTransactions', referralId);
    const refSnap = await getDoc(refDoc);

    if (refSnap.exists()) {
      await updateDoc(refDoc, {
        status: newStatus,
        updatedAt: serverTimestamp(),
        ...(newStatus === 'reversed' || newStatus === 'cancelled'
          ? { reversedAt: nowIso, reversedBy: options?.adminUser, reverseReason: options?.reason }
          : {}),
      });
    }

    // Mirror to referrals
    try {
      const legacyRefDoc = doc(db, 'referrals', referralId);
      const legacySnap = await getDoc(legacyRefDoc);
      if (legacySnap.exists()) {
        await updateDoc(legacyRefDoc, {
          status: newStatus,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {}

    // 2. Update walletTransactions
    const walletTxId = `wtx_${referralId}`;
    const walletDoc = doc(db, 'walletTransactions', walletTxId);
    const walletSnap = await getDoc(walletDoc);

    if (walletSnap.exists()) {
      const walletStatus = newStatus === 'reversed' ? 'reversed' : newStatus === 'cancelled' ? 'cancelled' : newStatus;
      await updateDoc(walletDoc, {
        status: walletStatus,
        updatedAt: serverTimestamp(),
      });
    }

    return true;
  } catch (err) {
    console.error('[updateReferralCommissionStatus error]:', err);
    return false;
  }
}

/**
 * Clean Wallet Balance Calculator
 * Exact matching of Available, Pending, Total Earned and Total Withdrawn
 */
export function calculateWalletBalances(transactions: WalletTransaction[]): StudentWalletSummary {
  let availableBalance = 0;
  let pendingBalance = 0;
  let totalEarned = 0;
  let totalWithdrawn = 0;

  for (const tx of transactions) {
    const amount = Number(tx.amount) || 0;
    if (amount <= 0) continue;

    if (tx.source === 'withdrawal') {
      if (tx.status === 'paid' || tx.status === 'completed' || tx.status === 'approved') {
        totalWithdrawn += amount;
      }
    } else {
      // Credit earnings (referral commission or manual adjustment)
      if (tx.status === 'available') {
        availableBalance += amount;
        totalEarned += amount;
      } else if (tx.status === 'pending') {
        pendingBalance += amount;
      } else if (tx.status === 'paid' || tx.status === 'completed') {
        totalEarned += amount;
      }
    }
  }

  // Net available balance = Available credits minus withdrawn amount
  const netAvailable = Math.max(0, availableBalance - totalWithdrawn);

  return {
    availableBalance: netAvailable,
    pendingBalance,
    totalEarned,
    totalWithdrawn,
  };
}

/**
 * Admin Manual Wallet Adjustment
 * Saves as a separate wallet transaction record without mutating original referral records.
 */
export async function addAdminWalletAdjustment(params: {
  studentUid: string;
  type: 'add' | 'deduct';
  amount: number;
  reason: string;
  adminUser?: { uid: string; email?: string; name?: string };
}): Promise<boolean> {
  const { studentUid, type, amount, reason, adminUser } = params;

  if (!studentUid || !amount || amount <= 0) return false;

  try {
    const adjId = `adj_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const walletDocRef = doc(db, 'walletTransactions', adjId);
    const nowIso = new Date().toISOString();

    const isAdd = type === 'add';
    const txType = isAdd ? 'credit' : 'debit';
    const description = `Admin Adjustment (${isAdd ? 'Credit' : 'Deduct'}): ${reason || 'Manual Correction'}`;
    const descriptionBn = `অ্যাডমিন অ্যাডজাস্টমেন্ট (${isAdd ? 'যোগ' : 'কর্তন'}): ${reason || 'ম্যানুয়াল বিষয়'}`;

    const tx: WalletTransaction = {
      id: adjId,
      transactionId: adjId,
      userId: studentUid,
      type: txType,
      amount,
      status: 'available',
      source: 'adjustment',
      description,
      descriptionBn,
      createdAt: nowIso,
    };

    await setDoc(walletDocRef, {
      ...tx,
      createdBy: adminUser?.email || adminUser?.uid || 'admin',
      serverCreatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return true;
  } catch (err) {
    console.error('[addAdminWalletAdjustment error]:', err);
    return false;
  }
}

/**
 * Student Requests Wallet Withdrawal
 */
export async function requestWithdrawal(params: {
  studentUid: string;
  studentName?: string;
  studentEmail?: string;
  accountNumber?: string;
  bkashNumber: string;
  amount: number;
}): Promise<boolean> {
  const { studentUid, studentName, studentEmail, accountNumber, bkashNumber, amount } = params;

  if (!studentUid || !bkashNumber || !amount || amount <= 0) return false;

  try {
    const withdrawalId = `wdr_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
    const wRef = doc(db, 'withdrawals', withdrawalId);
    const nowIso = new Date().toISOString();

    const requestPayload: WithdrawalRequest = {
      id: withdrawalId,
      withdrawalId,
      userId: studentUid,
      userName: studentName || 'Student',
      userEmail: studentEmail || '',
      userAccountNumber: accountNumber || '',
      accountNumber: accountNumber || '',
      bkashNumber,
      amount,
      status: 'pending',
      requestDate: nowIso,
      createdAt: nowIso,
    };

    await setDoc(wRef, {
      ...requestPayload,
      serverCreatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return true;
  } catch (err) {
    console.error('[requestWithdrawal error]:', err);
    return false;
  }
}

/**
 * Admin Processes Student Withdrawal Request
 */
export async function adminProcessWithdrawal(
  withdrawalId: string,
  action: 'approve' | 'mark_paid' | 'reject',
  adminUser: { uid: string; email?: string; name?: string },
  details?: { note?: string; trxId?: string }
): Promise<boolean> {
  if (!withdrawalId) return false;

  try {
    const wRef = doc(db, 'withdrawals', withdrawalId);
    const snap = await getDoc(wRef);

    if (!snap.exists()) return false;
    const wData = snap.data();

    const nowIso = new Date().toISOString();
    const newStatus = action === 'mark_paid' ? 'paid' : action === 'approve' ? 'approved' : 'rejected';

    await updateDoc(wRef, {
      status: newStatus,
      processedAt: nowIso,
      processedBy: adminUser?.email || adminUser?.uid || 'admin',
      adminNote: details?.note || '',
      ...(details?.trxId ? { transactionId: details.trxId } : {}),
      updatedAt: serverTimestamp(),
    });

    // Mirror debit transaction in walletTransactions if approved/paid
    if (action === 'approve' || action === 'mark_paid') {
      const debitTxId = `wtx_${withdrawalId}`;
      const debitRef = doc(db, 'walletTransactions', debitTxId);

      await setDoc(
        debitRef,
        {
          id: debitTxId,
          transactionId: withdrawalId,
          userId: wData.userId,
          type: 'debit',
          amount: Number(wData.amount) || 0,
          status: newStatus,
          source: 'withdrawal',
          withdrawalId,
          description: `Withdrawal payout to bKash (${wData.bkashNumber || ''})`,
          descriptionBn: `বিকাশে উত্তোলন অর্থ প্রদান (${wData.bkashNumber || ''})`,
          createdAt: nowIso,
          serverCreatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    return true;
  } catch (err) {
    console.error('[adminProcessWithdrawal error]:', err);
    return false;
  }
}

/**
 * Save Course Referral Policy directly on Course Document
 */
export async function saveCourseReferralPolicy(
  courseId: string,
  policy: {
    referralEnabled: boolean;
    studentDiscountType: CommissionInputType;
    studentDiscountValue: number;
    referrerCommissionType: CommissionInputType;
    referrerCommissionValue: number;
  }
): Promise<boolean> {
  if (!courseId) return false;

  try {
    const cRef = doc(db, 'courses', courseId);
    await updateDoc(cRef, {
      referralEnabled: Boolean(policy.referralEnabled),
      studentDiscountType: policy.studentDiscountType,
      studentDiscountValue: Math.max(0, Number(policy.studentDiscountValue) || 0),
      referrerCommissionType: policy.referrerCommissionType,
      referrerCommissionValue: Math.max(0, Number(policy.referrerCommissionValue) || 0),
      // Set legacy alias fields for backwards compatibility
      referralCommissionEnabled: Boolean(policy.referralEnabled),
      referralDiscountEnabled: Boolean(policy.referralEnabled),
      referralCommissionType: policy.referrerCommissionType,
      referralCommissionValue: Math.max(0, Number(policy.referrerCommissionValue) || 0),
      referralDiscountType: policy.studentDiscountType,
      referralDiscountValue: Math.max(0, Number(policy.studentDiscountValue) || 0),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    console.error('[saveCourseReferralPolicy error]:', err);
    return false;
  }
}

// ---------------- STUB/COMPATIBILITY SUBSCRIBERS ----------------
export const DEFAULT_REFERRAL_SETTINGS = {
  commissionEnabled: true,
  minimumWithdrawal: 100,
};

export function normalizePercentage(val: any, fallback: number = 0): number {
  const num = Number(val);
  if (isNaN(num)) return fallback;
  return Math.max(0, Math.min(100, num));
}

export async function getAdminReferralSettings(adminId?: string): Promise<any> {
  return DEFAULT_REFERRAL_SETTINGS;
}

export function subscribeReferralSettings(callback: (s: any) => void, ..._args: any[]) {
  callback(DEFAULT_REFERRAL_SETTINGS);
  return () => {};
}

export function subscribeCourseReferralPolicies(callback: (p: Record<string, any>) => void) {
  return onSnapshot(
    collection(db, 'courses'),
    (snap) => {
      const policies: Record<string, any> = {};
      snap.forEach((d) => {
        const data = d.data();
        policies[d.id] = {
          courseId: d.id,
          courseTitle: data.titleBn || data.title,
          referralEnabled: data.referralEnabled ?? data.referralCommissionEnabled ?? false,
          studentDiscountType: data.studentDiscountType || 'percentage',
          studentDiscountValue: data.studentDiscountValue ?? 0,
          referrerCommissionType: data.referrerCommissionType || 'percentage',
          referrerCommissionValue: data.referrerCommissionValue ?? 0,
        };
      });
      callback(policies);
    },
    (err) => {
      console.warn('[subscribeCourseReferralPolicies] Listener notice:', err);
      callback({});
    }
  );
}

export function subscribeCustomCommissionRules(callback: (r: any[]) => void) {
  callback([]);
  return () => {};
}

export function resolveAllCourseCommissions(params: { courses: Course[]; [key: string]: any }) {
  const activeCourses = (params.courses || []).filter((c) => {
    return c.referralEnabled !== undefined
      ? Boolean(c.referralEnabled)
      : Boolean(c.referralCommissionEnabled ?? c.referralDiscountEnabled ?? false);
  });

  return {
    courses: activeCourses,
    generalCommissionDisplay: 'Course-wise',
  };
}

export type ReferralValidationResult = ValidationResult;

export interface ReferralSettings {
  commissionEnabled: boolean;
  commissionType?: CommissionInputType;
  commissionValue?: number;
  commissionRate: number;
  fixedCommissionAmount?: number;
  discountEnabled?: boolean;
  discountType?: CommissionInputType;
  discountValue?: number;
  studentDiscountRate: number;
  studentDiscountAmount?: number;
  minimumWithdrawal: number;
  updatedAt?: string;
  updatedBy?: string;
}

export type CourseEffectiveCommissionDisplay = any;

