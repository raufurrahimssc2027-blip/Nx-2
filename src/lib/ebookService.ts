import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { sendEmailVerification } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  auth,
  confirmFirestoreWrite,
  db,
  formatFirestoreErrorMessage,
  getAppCheckTokenSafe,
} from './firebase';
import { sanitizeFirestoreData } from './firestoreUtils';
import { SOLE_SUPER_ADMIN_EMAIL, normalizeEmail } from './studentIdentity';
import { buildApiUrl, isHtmlOrCookieGateResponse, isNativeWebViewOrigin } from './apiConfig';
import { getAndroidVersionHeaders } from './appUpdateService';
import { setCachedCatalogBooksIdb } from './ebookPdfCache';
import {
  connectGoogleDriveReadOnly,
  disconnectGoogleDriveToken,
  getActiveDriveAccessTokenInMemory,
  getGoogleDriveConnectionState,
  subscribeGoogleDriveConnectionState,
} from './aiMcqJobService';
import { buildCentralLibraryId } from './categoryService';
import {
  fetchCentralLibrary,
  LIBRARY_SUBJECTS_COLLECTION,
} from './centralLibraryService';
import {
  buildEbookDriveThumbnailUrl,
  canPublishWithDriveVerification,
  isValidEbookDriveFileId,
  parseEbookDriveLink,
} from './ebookDriveUtils';
import type {
  CentralLibrarySubject,
  Ebook,
  EbookDashboardStats,
  EbookDriveConfigStatus,
  EbookDriveConnectionStatus,
  EbookDriveValidationResult,
  EbookFormPayload,
  EbookPrivateSource,
  EbookStatus,
  UserBook,
} from '../types';

export {
  connectGoogleDriveReadOnly,
  disconnectGoogleDriveToken,
  getGoogleDriveConnectionState,
  subscribeGoogleDriveConnectionState,
};

export const EBOOKS_COLLECTION = 'ebooks';
export const EBOOK_PRIVATE_SOURCES_COLLECTION = 'ebookPrivateSources';
export const USER_BOOKS_COLLECTION = 'userBooks';
export const EBOOK_CATALOG_STORAGE_KEY = 'nx_eb_catalog_v1';
const ADMIN_EBOOKS_BACKUP_PREFIX = 'nx_admin_ebooks_backup_v1_';
const ADMIN_EBOOKS_BACKUP_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function isEbookQuotaError(err: unknown): boolean {
  const code = String((err as any)?.code || '').toLowerCase();
  const status = Number((err as any)?.status || 0);
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    code === 'resource-exhausted' ||
    code === 'resource_exhausted' ||
    code === '8' ||
    status === 429 ||
    msg.includes('resource-exhausted') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('(429)')
  );
}

export function clearStudentEbookCatalogCache(): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    window.localStorage.removeItem(EBOOK_CATALOG_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function writePublishedCatalogToBrowserCache(ebooks: Ebook[]): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    const publishedOnly = ebooks
      .filter((b) => b.status === 'published')
      .map((b) => {
        const clean = { ...b };
        if (clean.accessType !== 'free') {
          delete clean.pdfDriveFileId;
          delete clean.pdfSourceUrl;
        } else {
          if (!isValidEbookDriveFileId(clean.pdfDriveFileId)) {
            delete clean.pdfDriveFileId;
          }
          if (
            typeof clean.pdfSourceUrl !== 'string' ||
            !/^https:\/\/(drive|docs)\.google\.com\//i.test(clean.pdfSourceUrl.trim())
          ) {
            delete clean.pdfSourceUrl;
          }
        }
        return clean;
      });
    window.localStorage.setItem(
      EBOOK_CATALOG_STORAGE_KEY,
      JSON.stringify({ cachedAt: Date.now(), ebooks: publishedOnly })
    );
    void setCachedCatalogBooksIdb(publishedOnly);
  } catch {
    // Ignore storage quota errors
  }
}

function readAdminEbooksBackup(uid: string): { ebooks: Ebook[]; totalReaders: number } | null {
  if (!uid || typeof window === 'undefined' || typeof window.localStorage === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${ADMIN_EBOOKS_BACKUP_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { cachedAt?: number; ebooks?: Ebook[]; totalReaders?: number };
    if (!parsed || !Array.isArray(parsed.ebooks)) return null;
    if (typeof parsed.cachedAt === 'number' && Date.now() - parsed.cachedAt > ADMIN_EBOOKS_BACKUP_TTL_MS) {
      return null;
    }
    return {
      ebooks: parsed.ebooks,
      totalReaders: typeof parsed.totalReaders === 'number' ? parsed.totalReaders : 0,
    };
  } catch {
    return null;
  }
}

function writeAdminEbooksBackup(uid: string, ebooks: Ebook[], totalReaders: number): void {
  if (!uid || typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${ADMIN_EBOOKS_BACKUP_PREFIX}${uid}`,
      JSON.stringify({ cachedAt: Date.now(), ebooks, totalReaders })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export interface SubjectLibraryOption {
  id: string;
  name: string;
  nameBn?: string;
  source: 'library' | 'mcq_bank';
}

export interface EbookSaveDiagnostics {
  writeStatus: 'success' | 'failed';
  documentId: string;
  verified: boolean;
  privateSourceVerified: boolean;
  persistedVia: 'api' | 'firestore_direct';
  status: EbookStatus;
  verifiedAt: string;
  projectId: string;
  databaseId: string;
}

export interface EbookSaveResult {
  ebook: Ebook;
  diagnostics: EbookSaveDiagnostics;
}

const FIRESTORE_SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  SOLE_SUPER_ADMIN_EMAIL,
  'eduvexeducation01@gmail.com',
]);
const ALLOWED_PDF_ACCESS_MODES = new Set(['oauth_server', 'oauth_admin', 'public', 'unknown']);

export function computeEbookDashboardStats(
  ebooks: Ebook[],
  totalReaders = 0
): EbookDashboardStats {
  return {
    totalBooks: ebooks.length,
    publishedBooks: ebooks.filter((b) => b.status === 'published').length,
    draftBooks: ebooks.filter((b) => b.status === 'draft').length,
    archivedBooks: ebooks.filter((b) => b.status === 'archived').length,
    freeBooks: ebooks.filter((b) => b.accessType === 'free').length,
    paidBooks: ebooks.filter((b) => b.accessType === 'paid').length,
    totalReaders,
  };
}

export function getFirestoreUpgradeUrl(): string {
  const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
  return `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${dbId}/data?openUpgradeDialog=true`;
}

export async function sendAdminVerificationEmail(): Promise<{
  ok: boolean;
  email: string;
  error?: string;
}> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.email) {
    return {
      ok: false,
      email: '',
      error: 'No active signed-in email account found. Please sign in again.',
    };
  }
  try {
    await sendEmailVerification(fbUser);
    return { ok: true, email: fbUser.email };
  } catch (err: any) {
    return {
      ok: false,
      email: fbUser.email,
      error: err?.message || 'Could not send verification email right now. Please try again in a minute.',
    };
  }
}

/**
 * Verifies admin authority directly against Firebase Auth + Firestore `/admins/{uid}`
 * (including email-invite lookup & `/admins/{uid}` self-claim), mirroring Class Management's
 * `verifyCurrentAdminDetailed()` pattern and matching `firestore.rules`.
 * Uses 0 Firestore reads for bootstrapped admin emails and force-refreshes token claims
 * if the cached token still shows email_verified as false.
 */
export async function verifyCurrentEbookAdminDetailed(): Promise<{ ok: boolean; error?: string }> {
  if (!auth.currentUser && typeof auth.authStateReady === 'function') {
    await Promise.race([
      auth.authStateReady(),
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]);
  }

  const fbUser = auth.currentUser;
  if (!fbUser) {
    return {
      ok: false,
      error: 'আপনার সেশন সক্রিয় নয় (unauthenticated)। অনুগ্রহ করে পুনরায় লগইন করে চেষ্টা করুন।',
    };
  }

  const userEmail = normalizeEmail(fbUser.email);

  let isGoogleAuth = fbUser.providerData.some((p) => p.providerId === 'google.com');
  let isVerified = fbUser.emailVerified || isGoogleAuth;

  // Match firestore.rules hasVerifiedEmail() against ACTUAL ID token claims
  // (providerData can include google.com even if the current session token is an unverified password session).
  try {
    let tokenResult = await fbUser.getIdTokenResult(false);
    let claims = tokenResult?.claims as Record<string, any> | undefined;
    let tokenVerified =
      claims?.email_verified === true ||
      String(claims?.firebase?.sign_in_provider || '') === 'google.com';

    if (!tokenVerified) {
      await fbUser.reload().catch(() => {});
      tokenResult = await fbUser.getIdTokenResult(true);
      claims = tokenResult?.claims as Record<string, any> | undefined;
      tokenVerified =
        claims?.email_verified === true ||
        String(claims?.firebase?.sign_in_provider || '') === 'google.com';
    }

    isVerified = tokenVerified;
  } catch {
    // Fall back to user object check if token check fails transiently (e.g. offline)
  }

  if (!isVerified) {
    return {
      ok: false,
      error: `অ্যাডমিন হিসেবে Firebase-এ সেভ করতে আপনার ইমেইল ভেরিফাইড হওয়া আবশ্যক (${userEmail || fbUser.uid})। ইমেইল ভেরিফাই করে "Re-check" চাপুন অথবা সরাসরি Google Sign-In দিয়ে লগইন করুন (permission-denied)।`,
    };
  }

  if (BOOTSTRAPPED_ADMIN_EMAILS.has(userEmail)) {
    return { ok: true };
  }

  try {
    const adminRef = doc(db, 'admins', fbUser.uid);
    // Prefer standard getDoc first to conserve Firestore quota; check server only if doc is absent in cache.
    let adminSnap = await getDoc(adminRef);
    if (!adminSnap.exists()) {
      try {
        adminSnap = await getDocFromServer(adminRef);
      } catch (serverErr: any) {
        const code = String(serverErr?.code || '').toLowerCase();
        if (code === 'resource-exhausted') {
          throw serverErr;
        }
      }
    }

    if (adminSnap.exists()) {
      const data = adminSnap.data();
      if (
        data?.active === true &&
        data?.role === 'admin' &&
        normalizeEmail(data?.grantedBy) === SOLE_SUPER_ADMIN_EMAIL
      ) {
        return { ok: true };
      }
      return {
        ok: false,
        error: `অননুমোদিত (permission-denied): ${userEmail || fbUser.uid} অ্যাকাউন্টটি Firestore /admins-এ সক্রিয় বা অনুমোদিত নয়।`,
      };
    }

    // Step 2 (mirrors Class Management AppContext.verifyCurrentAdminDetailed):
    // Look up email-based delegated admin invite & claim /admins/{uid} so firestore.rules passes.
    if (userEmail) {
      const inviteQ = query(collection(db, 'admins'), where('email', '==', userEmail));
      const inviteSnaps = await getDocs(inviteQ);
      const validInvite = inviteSnaps.docs.find((d) => {
        const fd = d.data();
        return (
          fd?.active === true &&
          fd?.role === 'admin' &&
          normalizeEmail(fd?.grantedBy) === SOLE_SUPER_ADMIN_EMAIL
        );
      });
      if (validInvite) {
        const inviteData = validInvite.data();
        await setDoc(adminRef, {
          id: fbUser.uid,
          uid: fbUser.uid,
          email: userEmail,
          name: inviteData.name || fbUser.displayName || 'Admin',
          photoURL: inviteData.photoURL || fbUser.photoURL || '',
          role: 'admin',
          grantedBy: SOLE_SUPER_ADMIN_EMAIL,
          active: true,
          inviteDocId: validInvite.id,
          createdBy: SOLE_SUPER_ADMIN_EMAIL,
          updatedAt: serverTimestamp(),
        });
        await confirmFirestoreWrite({ verifyDocRef: adminRef, requireServerSnapExists: true });
        return { ok: true };
      }
    }

    return {
      ok: false,
      error: `অননুমোদিত (permission-denied): Firestore /admins তালিকায় (${userEmail || fbUser.uid}) আপনার ভেরিফাইড অ্যাডমিন রেকর্ড নেই।`,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: formatEbookFirestoreError(err, 'অ্যাডমিন অনুমোদন যাচাই ব্যর্থ হয়েছে।'),
    };
  }
}

function clampIsoTimestamp(value: string | null | undefined, fallback: string): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return fallback;
  return raw.slice(0, 64);
}

function buildSafeEbookDocuments(params: {
  payload: EbookFormPayload;
  ebookId: string;
  actor: string;
  existingPublic: Partial<Ebook> | null;
  existingPrivate: Partial<EbookPrivateSource> | null;
}): { publicDoc: Ebook; privateDoc: EbookPrivateSource } {
  const { payload, ebookId, actor, existingPublic, existingPrivate } = params;

  const title = String(payload.title || '').trim().slice(0, 200);
  const author = String(payload.author || '').trim().slice(0, 160);
  const description = String(payload.description || '').trim().slice(0, 4000);
  if (!title) {
    throw new Error('Book title is required.');
  }
  if (!author) {
    throw new Error('Author name is required.');
  }

  const parsedThumb = parseEbookDriveLink(payload.thumbnailLink || payload.thumbnailDriveFileId || '');
  const parsedPdf = parseEbookDriveLink(payload.pdfLink || payload.pdfDriveFileId || '');
  if (!parsedThumb.valid || !parsedThumb.fileId) {
    throw new Error(parsedThumb.error || 'Invalid Google Drive thumbnail link or file ID.');
  }
  if (!parsedPdf.valid || !parsedPdf.fileId) {
    throw new Error(parsedPdf.error || 'Invalid Google Drive PDF link or file ID.');
  }

  const primaryClassBatchId = String(payload.classBatchId || '').trim();
  const primaryClassBatchName = String(payload.classBatchName || primaryClassBatchId).trim().slice(0, 160);
  const divisionId = payload.divisionId && String(payload.divisionId).trim()
    ? String(payload.divisionId).trim()
    : null;
  const divisionName = payload.divisionName && String(payload.divisionName).trim()
    ? String(payload.divisionName).trim().slice(0, 160)
    : null;
  const subjectId = String(payload.subjectId || '').trim();
  const subjectName = String(payload.subjectName || subjectId).trim().slice(0, 200);

  if (!FIRESTORE_SAFE_ID_REGEX.test(ebookId)) {
    throw new Error(`Invalid E-Book ID format: "${ebookId}".`);
  }
  if (!FIRESTORE_SAFE_ID_REGEX.test(primaryClassBatchId)) {
    throw new Error(`Invalid Class/Batch ID format for Firestore rules: "${primaryClassBatchId}".`);
  }
  if (divisionId && !FIRESTORE_SAFE_ID_REGEX.test(divisionId)) {
    throw new Error(`Invalid Division ID format for Firestore rules: "${divisionId}".`);
  }
  if (!FIRESTORE_SAFE_ID_REGEX.test(subjectId)) {
    throw new Error(`Invalid Subject ID format for Firestore rules: "${subjectId}".`);
  }

  const isPaid = payload.accessType === 'paid';
  const regularPrice = isPaid
    ? Math.min(10000000, Math.max(0, Math.round(Number(payload.regularPrice ?? payload.price) || 0)))
    : null;
  const rawDiscount =
    isPaid && payload.discountedPrice !== null && payload.discountedPrice !== undefined && String(payload.discountedPrice) !== ''
      ? Math.round(Number(payload.discountedPrice))
      : null;
  if (isPaid && regularPrice !== null && rawDiscount !== null && rawDiscount >= regularPrice) {
    throw new Error('Discounted price must be lower than the regular price.');
  }
  const discountedPrice =
    isPaid && regularPrice && rawDiscount !== null && rawDiscount > 0 && rawDiscount < regularPrice
      ? Math.min(10000000, rawDiscount)
      : null;
  const effectivePrice = isPaid ? discountedPrice ?? regularPrice ?? 0 : 0;

  if (isPaid && effectivePrice <= 0) {
    throw new Error('Paid e-books must have a positive price.');
  }

  const requestedStatus: EbookStatus =
    payload.status === 'published' || payload.status === 'archived' ? payload.status : 'draft';
  const thumbnailVerified = Boolean(payload.thumbnailVerified);
  const pdfVerified = Boolean(payload.pdfVerified);

  if (requestedStatus === 'published') {
    const check = canPublishWithDriveVerification({
      thumbnailVerified,
      pdfVerified,
      thumbnailDriveFileId: parsedThumb.fileId,
      pdfDriveFileId: parsedPdf.fileId,
    });
    if (!check.allowed) {
      const err = new Error(
        check.reason ||
          'This file could not be verified as publicly accessible (Anyone with the link — Viewer). Update sharing settings in Google Drive or save as Draft.'
      ) as Error & { canSaveAsDraft?: boolean };
      err.canSaveAsDraft = true;
      throw err;
    }
  }

  const orderedIds: string[] = [];
  const orderedNames: string[] = [];
  const seenIds = new Set<string>();
  const rawIds =
    Array.isArray(payload.classBatchIds) && payload.classBatchIds.length > 0
      ? payload.classBatchIds
      : [primaryClassBatchId];
  const rawNames = Array.isArray(payload.classBatchNames) ? payload.classBatchNames : [];

  for (let i = 0; i < rawIds.length && orderedIds.length < 30; i++) {
    const id = String(rawIds[i] || '').trim();
    if (!id || seenIds.has(id) || !FIRESTORE_SAFE_ID_REGEX.test(id)) continue;
    seenIds.add(id);
    const label = String(rawNames[i] || (id === primaryClassBatchId ? primaryClassBatchName : id))
      .trim()
      .slice(0, 160);
    orderedIds.push(id);
    orderedNames.push(label || id);
  }
  if (orderedIds.length === 0) {
    orderedIds.push(primaryClassBatchId);
    orderedNames.push(primaryClassBatchName || primaryClassBatchId);
  }

  const totalPages = Math.min(50000, Math.max(0, Math.floor(Number(payload.totalPages) || 0)));
  const previewEnabled = Boolean(payload.previewEnabled);
  const previewPages = previewEnabled
    ? Math.min(5000, totalPages > 0 ? Math.min(totalPages, Math.max(1, Math.floor(Number(payload.previewPages) || 1))) : Math.max(1, Math.floor(Number(payload.previewPages) || 1)))
    : 0;

  const rawMode = String(payload.pdfAccessMode || existingPrivate?.accessMode || 'unknown').trim();
  const safeAccessMode = (
    ALLOWED_PDF_ACCESS_MODES.has(rawMode) ? rawMode : 'unknown'
  ) as EbookPrivateSource['accessMode'];

  const rawFileSize = payload.pdfFileSizeBytes ?? existingPrivate?.pdfFileSizeBytes ?? null;
  const safeFileSize =
    typeof rawFileSize === 'number' && Number.isFinite(rawFileSize) && rawFileSize >= 0
      ? Math.min(5000000000, rawFileSize)
      : null;

  const nowIso = new Date().toISOString();
  const createdAt = clampIsoTimestamp(existingPublic?.createdAt, nowIso);
  const createdBy = String(existingPublic?.createdBy || actor || 'admin').trim().slice(0, 160) || 'admin';
  const safePdfMimeType = payload.pdfMimeType
    ? String(payload.pdfMimeType).trim().slice(0, 100)
    : existingPublic?.pdfMimeType
    ? String(existingPublic.pdfMimeType).trim().slice(0, 100)
    : null;
  const safeDriveVerifiedAt = payload.driveVerifiedAt
    ? clampIsoTimestamp(payload.driveVerifiedAt, nowIso)
    : existingPublic?.driveVerifiedAt
    ? clampIsoTimestamp(existingPublic.driveVerifiedAt, nowIso)
    : null;
  const safePdfFileName = payload.pdfFileName
    ? String(payload.pdfFileName).trim().slice(0, 260)
    : existingPrivate?.pdfFileName
    ? String(existingPrivate.pdfFileName).trim().slice(0, 260)
    : null;
  const safeCurrency = String(payload.currency || existingPublic?.currency || 'BDT').trim().slice(0, 10) || 'BDT';

  const publicDoc: Ebook = {
    id: ebookId,
    title,
    author,
    description,
    thumbnailDriveFileId: parsedThumb.fileId,
    thumbnailSourceUrl: buildEbookDriveThumbnailUrl(parsedThumb.fileId, 800).slice(0, 2048),
    ...(isPaid
      ? {}
      : {
          pdfDriveFileId: parsedPdf.fileId,
          pdfSourceUrl: parsedPdf.normalizedShareUrl.slice(0, 2048),
        }),
    classBatchId: orderedIds[0],
    classBatchName: orderedNames[0],
    classBatchIds: orderedIds,
    classBatchNames: orderedNames,
    divisionId,
    divisionName,
    subjectId,
    subjectName: subjectName || subjectId,
    accessType: isPaid ? 'paid' : 'free',
    price: effectivePrice,
    regularPrice,
    discountedPrice,
    currency: safeCurrency,
    totalPages,
    previewEnabled,
    previewPages,
    status: requestedStatus,
    thumbnailVerified,
    pdfVerified,
    pdfMimeType: safePdfMimeType,
    pdfFileSizeBytes: safeFileSize,
    pdfAccessMode: safeAccessMode,
    driveVerifiedAt: safeDriveVerifiedAt,
    createdAt,
    updatedAt: nowIso,
    createdBy,
  };

  const privateDoc: EbookPrivateSource = {
    id: ebookId,
    ebookId,
    pdfDriveFileId: parsedPdf.fileId,
    pdfSourceUrl: parsedPdf.normalizedShareUrl.slice(0, 2048),
    thumbnailDriveFileId: parsedThumb.fileId,
    thumbnailSourceUrl: parsedThumb.normalizedShareUrl.slice(0, 2048),
    pdfFileName: safePdfFileName,
    pdfMimeType: safePdfMimeType || 'application/pdf',
    pdfFileSizeBytes: safeFileSize,
    totalPagesDetected: totalPages > 0 ? totalPages : null,
    accessMode: safeAccessMode,
    verifiedBy: String(actor || 'admin').trim().slice(0, 160),
    verifiedAt: safeDriveVerifiedAt,
    createdAt: clampIsoTimestamp(existingPrivate?.createdAt, createdAt),
    updatedAt: nowIso,
  };

  return { publicDoc, privateDoc };
}

export function formatEbookFirestoreError(err: unknown, fallback: string): string {
  const code = typeof (err as any)?.code === 'string' ? String((err as any).code).toLowerCase() : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  if (
    code === 'resource-exhausted' ||
    lower.includes('quota exceeded') ||
    lower.includes('resource_exhausted') ||
    lower.includes('(429)')
  ) {
    const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
    return `Free daily Firestore quota exceeded on ${firebaseConfig.projectId}/${dbId}. Reads and writes are temporarily paused until quota resets (midnight Pacific) or the plan is upgraded: ${getFirestoreUpgradeUrl()}`;
  }
  if (code === 'permission-denied' || lower.includes('permission_denied') || lower.includes('missing or insufficient permissions')) {
    const activeEmail = auth.currentUser?.email ? ` (${auth.currentUser.email})` : '';
    return `Firestore permission denied${activeEmail}. Verify you are signed in with a verified Admin account and the e-book fields match security rules.`;
  }
  if (code === 'unauthenticated') {
    return 'Authentication required. Please sign in again and retry.';
  }
  if (code === 'unavailable' || lower.includes('offline') || lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Network error: could not reach Firebase Firestore. Check your connection and retry.';
  }
  return formatFirestoreErrorMessage(err, fallback);
}

async function buildAuthorizedHeaders(options: { includeJson?: boolean; includeDriveToken?: boolean } = {}): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin session expired. Please sign in again.');
  }
  const idToken = await user.getIdToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    ...getAndroidVersionHeaders(),
  };
  if (options.includeJson !== false) {
    headers['Content-Type'] = 'application/json';
  }
  const appCheckToken = await getAppCheckTokenSafe();
  if (appCheckToken) {
    headers['X-Firebase-AppCheck'] = appCheckToken;
  }
  if (options.includeDriveToken !== false) {
    const driveToken = getActiveDriveAccessTokenInMemory();
    if (driveToken) {
      headers['X-Google-Drive-Token'] = driveToken;
    }
  }
  return headers;
}

/**
 * Loads reusable subjects strictly from the existing Subject Library (`librarySubjects`)
 * without creating duplicate subject entries. Falls back to all subjects under the
 * selected category when no division-specific library exists yet.
 */
export async function loadSubjectsForClassBatch(
  categoryId: string,
  divisionId?: string | null
): Promise<SubjectLibraryOption[]> {
  const cleanCat = String(categoryId || '').trim();
  if (!cleanCat) return [];

  const libId = buildCentralLibraryId(cleanCat, divisionId || null);
  if (libId) {
    try {
      const bundle = await fetchCentralLibrary(libId, { includeInactive: true });
      if (bundle && bundle.subjects.length > 0) {
        return bundle.subjects
          .filter((s) => s.active !== false)
          .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
          .map((s) => ({
            id: s.id,
            name: s.name,
            nameBn: s.nameBn,
            source: 'library' as const,
          }));
      }
    } catch {
      // Fallback to category-level query below
    }
  }

  try {
    const snap = await getDocs(
      query(
        collection(db, LIBRARY_SUBJECTS_COLLECTION),
        where('categoryId', '==', cleanCat),
        limit(300)
      )
    );
    const list: CentralLibrarySubject[] = snap.docs
      .map((d) => ({ ...(d.data() as CentralLibrarySubject), id: d.id }))
      .filter((s) => s.active !== false)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

    // Deduplicate by normalized name so divisions don't show duplicate labels if querying broadly
    const seen = new Set<string>();
    const options: SubjectLibraryOption[] = [];
    for (const s of list) {
      const key = (s.normalizedName || s.name || '').trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      options.push({
        id: s.id,
        name: s.name,
        nameBn: s.nameBn,
        source: 'library',
      });
    }
    return options;
  } catch {
    return [];
  }
}

export async function fetchAdminEbookDriveStatus(): Promise<EbookDriveConfigStatus> {
  const headers = await buildAuthorizedHeaders({ includeJson: false, includeDriveToken: false });
  const res = await fetch(buildApiUrl('/api/admin/ebooks/drive-status'), {
    method: 'GET',
    headers,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error || 'Could not inspect Google Drive configuration.');
  }
  return {
    serverDriveConfigured: Boolean(json.serverDriveConfigured),
    serverDriveMode: json.serverDriveMode || 'none',
    missingHints: Array.isArray(json.missingHints) ? json.missingHints : [],
  };
}

export async function fetchAdminDriveOAuthStatus(): Promise<EbookDriveConnectionStatus> {
  const headers = await buildAuthorizedHeaders({ includeJson: false, includeDriveToken: false });
  const res = await fetch(buildApiUrl('/api/admin/ebooks/drive-oauth/status'), {
    method: 'GET',
    headers,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.ok || !json.status) {
    throw new Error(json?.error || 'Could not load Google Drive connection status.');
  }
  return json.status as EbookDriveConnectionStatus;
}

export async function requestAdminDriveOAuthUrl(): Promise<
  | { ok: true; authUrl: string; redirectUri: string }
  | { ok: false; error: string; missingEnvKeys: string[] }
> {
  const headers = await buildAuthorizedHeaders({ includeJson: true, includeDriveToken: false });
  const res = await fetch(buildApiUrl('/api/admin/ebooks/drive-oauth/url'), {
    method: 'POST',
    headers,
    credentials: 'include',
  });
  const json = await res.json().catch(() => ({}));
  if (res.ok && json?.ok && typeof json.authUrl === 'string') {
    return {
      ok: true,
      authUrl: json.authUrl,
      redirectUri: String(json.redirectUri || ''),
    };
  }
  return {
    ok: false,
    error: json?.error || 'Server Google OAuth is not configured.',
    missingEnvKeys: Array.isArray(json?.missingEnvKeys) ? json.missingEnvKeys : [],
  };
}

export async function verifyAdminDriveOAuthConnection(): Promise<{
  ok: boolean;
  status: EbookDriveConnectionStatus;
  message: string;
}> {
  const headers = await buildAuthorizedHeaders({ includeJson: true, includeDriveToken: true });
  const res = await fetch(buildApiUrl('/api/admin/ebooks/drive-oauth/verify'), {
    method: 'POST',
    headers,
  });
  const json = await res.json().catch(() => ({}));
  if (!json?.status) {
    throw new Error(json?.error || 'Could not verify Google Drive connection.');
  }
  return {
    ok: Boolean(json.ok),
    status: json.status as EbookDriveConnectionStatus,
    message: String(json.message || ''),
  };
}

export async function disconnectAdminDriveOAuth(): Promise<EbookDriveConnectionStatus> {
  const headers = await buildAuthorizedHeaders({ includeJson: true, includeDriveToken: false });
  const res = await fetch(buildApiUrl('/api/admin/ebooks/drive-oauth/disconnect'), {
    method: 'POST',
    headers,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.ok || !json.status) {
    throw new Error(json?.error || 'Could not disconnect Google Drive.');
  }
  return json.status as EbookDriveConnectionStatus;
}

function buildClientSideDriveValidationFallback(
  params: { thumbnailLink?: string; pdfLink?: string },
  reasonNote?: string
): EbookDriveValidationResult {
  const thumbRaw = (params.thumbnailLink || '').trim();
  const pdfRaw = (params.pdfLink || '').trim();

  const thumbParsed = thumbRaw ? parseEbookDriveLink(thumbRaw) : null;
  const pdfParsed = pdfRaw ? parseEbookDriveLink(pdfRaw) : null;

  const thumbnail = thumbParsed
    ? {
        ok: thumbParsed.valid,
        valid: thumbParsed.valid,
        fileId: thumbParsed.fileId,
        normalizedShareUrl: thumbParsed.normalizedShareUrl,
        fileName: null,
        mimeType: thumbParsed.valid ? 'image/*' : null,
        fileSizeBytes: null,
        accessMode: 'unknown' as const,
        error: thumbParsed.valid ? undefined : thumbParsed.error,
        errorCode: thumbParsed.valid ? undefined : thumbParsed.errorCode,
      }
    : null;

  const pdf = pdfParsed
    ? {
        ok: pdfParsed.valid,
        valid: pdfParsed.valid,
        fileId: pdfParsed.fileId,
        normalizedShareUrl: pdfParsed.normalizedShareUrl,
        pdfPreviewUrl: pdfParsed.pdfPreviewUrl,
        pdfDownloadUrl: pdfParsed.pdfDownloadUrl,
        fileName: null,
        mimeType: pdfParsed.valid ? 'application/pdf' : null,
        fileSizeBytes: null,
        accessMode: 'unknown' as const,
        error: pdfParsed.valid ? undefined : pdfParsed.error,
        errorCode: pdfParsed.valid ? undefined : pdfParsed.errorCode,
      }
    : null;

  const hasThumbError = Boolean(thumbnail && !thumbnail.ok);
  const hasPdfError = Boolean(pdf && !pdf.ok);
  const canPublish = Boolean((!thumbRaw || thumbnail?.ok) && (!pdfRaw || pdf?.ok) && (thumbnail?.ok || pdf?.ok));

  return {
    ok: !hasThumbError && !hasPdfError && Boolean(thumbRaw || pdfRaw),
    canPublish,
    thumbnail,
    pdf,
    serverDriveConfigured: false,
    serverDriveMode: 'public_link',
    adminTokenProvided: false,
    message: canPublish
      ? reasonNote ||
        'লিংক ফরম্যাট ডিভাইসেই যাচাই করা হয়েছে (সার্ভার যাচাই উপলব্ধ নয়)। অনুগ্রহ করে Google Drive-এ "Anyone with the link — Viewer" চালু রাখুন।'
      : pdf?.error || thumbnail?.error || 'সঠিক Google Drive লিংক অথবা File ID দিন।',
  };
}

export async function validateEbookDriveLinksViaApi(params: {
  thumbnailLink?: string;
  pdfLink?: string;
}): Promise<EbookDriveValidationResult> {
  try {
    const headers = await buildAuthorizedHeaders({ includeJson: true, includeDriveToken: false });
    const res = await fetch(buildApiUrl('/api/admin/ebooks/validate-drive'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        thumbnailLink: params.thumbnailLink || '',
        pdfLink: params.pdfLink || '',
      }),
    });

    if (isHtmlOrCookieGateResponse(res)) {
      return buildClientSideDriveValidationFallback(
        params,
        'APK থেকে ব্যাকএন্ড যাচাই সার্ভার পাওয়া যায়নি (preview cookie gate), তাই লিংক ফরম্যাট ডিভাইসেই যাচাই করা হয়েছে। Firebase-এ সেভ করতে পারবেন; Google Drive শেয়ারিং "Anyone with the link — Viewer" রাখুন।'
      );
    }

    const json = await res.json().catch(() => null);
    if (json && typeof json.ok === 'boolean') {
      return json as EbookDriveValidationResult;
    }

    // Respect explicit JSON auth/validation errors from a real reachable backend
    if (res.status >= 400 && res.status < 500 && json?.error) {
      const apiErr = new Error(String(json.error)) as Error & { isExplicitBackendError?: boolean };
      apiErr.isExplicitBackendError = true;
      throw apiErr;
    }

    return buildClientSideDriveValidationFallback(
      params,
      isNativeWebViewOrigin()
        ? 'সার্ভার যাচাই রেসপন্স পাওয়া যায়নি, তাই লিংক ফরম্যাট ডিভাইসেই যাচাই করা হয়েছে।'
        : 'Drive verification endpoint unavailable; validated link format locally.'
    );
  } catch (err: any) {
    if (err?.isExplicitBackendError) {
      throw err;
    }
    // Only fall back on transport/CORS/non-JSON errors; rethrow unexpected non-transport errors on web
    const msg = String(err?.message || '');
    const isTransportFailure =
      err?.name === 'TypeError' ||
      err?.name === 'BackendApiConfigError' ||
      /failed to fetch|networkerror|load failed|cors|redirect/i.test(msg);
    if (isTransportFailure || isNativeWebViewOrigin()) {
      return buildClientSideDriveValidationFallback(
        params,
        'সার্ভারে সংযোগ পাওয়া যায়নি, তাই লিংক ফরম্যাট ডিভাইসেই যাচাই করা হয়েছে। Firebase-এ সরাসরি সেভ করতে পারবেন; Google Drive শেয়ারিং "Anyone with the link — Viewer" রাখুন।'
      );
    }
    throw err;
  }
}

async function syncAdminEbookCacheToServer(payload: {
  ebooks?: Ebook[];
  deletedId?: string;
  replaceAll?: boolean;
}): Promise<void> {
  if (!auth.currentUser) return;
  try {
    const headers = await buildAuthorizedHeaders({ includeJson: true, includeDriveToken: false });
    await fetch(buildApiUrl('/api/admin/ebooks/cache-sync'), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    // Best-effort cache warm-up; never block admin operations
  }
}

export async function fetchAdminEbooksAndStats(): Promise<{
  ebooks: Ebook[];
  stats: EbookDashboardStats;
}> {
  const adminCheck = await verifyCurrentEbookAdminDetailed();
  if (!adminCheck.ok) {
    throw new Error(adminCheck.error || 'Admin privileges required to load e-books.');
  }

  const adminUid = auth.currentUser?.uid || '';

  // Direct authenticated Firestore read (mirrors Class Management architecture — zero Express hop)
  const readCollectionSafely = async (colName: string) => {
    try {
      return await getDocs(query(collection(db, colName), limit(500)));
    } catch (colErr: any) {
      const detail = formatEbookFirestoreError(colErr, `Failed to load ${colName} from Firestore.`);
      const wrapped = new Error(`[${colName}] ${detail}`) as Error & { code?: unknown };
      if (colErr?.code) wrapped.code = colErr.code;
      throw wrapped;
    }
  };

  try {
    const [booksSnap, privSnap, userBooksSnap] = await Promise.all([
      readCollectionSafely(EBOOKS_COLLECTION),
      readCollectionSafely(EBOOK_PRIVATE_SOURCES_COLLECTION),
      readCollectionSafely(USER_BOOKS_COLLECTION),
    ]);

    const privMap = new Map<string, Partial<EbookPrivateSource>>();
    privSnap.docs.forEach((d) => {
      privMap.set(d.id, d.data() as Partial<EbookPrivateSource>);
    });

    const ebooks: Ebook[] = booksSnap.docs
      .map((d) => {
        const data = d.data() as Ebook;
        const priv = privMap.get(d.id);
        return {
          ...data,
          id: d.id,
          pdfDriveFileId: priv?.pdfDriveFileId || '',
          pdfSourceUrl: priv?.pdfSourceUrl || '',
        };
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const readers = new Set<string>();
    userBooksSnap.docs.forEach((d) => {
      const ub = d.data() as Partial<UserBook>;
      if (ub.status === 'active' && ub.userId) {
        readers.add(ub.userId);
      }
    });

    // Warm local backup, student catalog cache, and server metadata cache (so student reads use 0 Firestore quota)
    writeAdminEbooksBackup(adminUid, ebooks, readers.size);
    writePublishedCatalogToBrowserCache(ebooks);
    void syncAdminEbookCacheToServer({ ebooks, replaceAll: true });

    return {
      ebooks,
      stats: computeEbookDashboardStats(ebooks, readers.size),
    };
  } catch (fsErr: any) {
    if (isEbookQuotaError(fsErr)) {
      const backup = readAdminEbooksBackup(adminUid);
      if (backup && backup.ebooks.length > 0) {
        writePublishedCatalogToBrowserCache(backup.ebooks);
        void syncAdminEbookCacheToServer({ ebooks: backup.ebooks, replaceAll: true });
        return {
          ebooks: backup.ebooks,
          stats: computeEbookDashboardStats(backup.ebooks, backup.totalReaders),
        };
      }
    }
    if (fsErr instanceof Error && fsErr.message.startsWith('[')) {
      throw fsErr;
    }
    throw new Error(formatEbookFirestoreError(fsErr, 'Failed to load e-books from Firestore.'));
  }
}

export async function saveEbookViaApi(
  payload: EbookFormPayload,
  options?: { existingBook?: Ebook | null }
): Promise<EbookSaveResult> {
  // 1. Verify admin authority exactly like Class Management (`verifyCurrentAdminDetailed`)
  const adminCheck = await verifyCurrentEbookAdminDetailed();
  if (!adminCheck.ok) {
    throw new Error(adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ই-বুক সংরক্ষণ করতে পারবেন (permission-denied)');
  }

  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin session expired. Please sign in again.');
  }

  const isEdit = Boolean(payload.id && payload.id.trim());
  const ebookId = isEdit
    ? payload.id!.trim()
    : `ebook_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const pubRef = doc(db, EBOOKS_COLLECTION, ebookId);
  const privRef = doc(db, EBOOK_PRIVATE_SOURCES_COLLECTION, ebookId);

  // 2. Reuse already-loaded existingBook on edit to save Firestore reads; only read server doc if missing
  let existingPublic: Partial<Ebook> | null = options?.existingBook?.id === ebookId ? options.existingBook : null;
  let existingPrivate: Partial<EbookPrivateSource> | null =
    options?.existingBook?.id === ebookId
      ? {
          id: ebookId,
          ebookId,
          pdfDriveFileId: options.existingBook.pdfDriveFileId || '',
          pdfSourceUrl: options.existingBook.pdfSourceUrl || '',
          thumbnailDriveFileId: options.existingBook.thumbnailDriveFileId || '',
          thumbnailSourceUrl: options.existingBook.thumbnailSourceUrl || '',
          pdfMimeType: options.existingBook.pdfMimeType || 'application/pdf',
          pdfFileSizeBytes: options.existingBook.pdfFileSizeBytes ?? null,
          accessMode: options.existingBook.pdfAccessMode || 'unknown',
          createdAt: options.existingBook.createdAt,
          updatedAt: options.existingBook.updatedAt,
        }
      : null;

  if (isEdit && !existingPublic) {
    try {
      const [pubSnap, privSnap] = await Promise.all([
        getDocFromServer(pubRef),
        getDocFromServer(privRef),
      ]);
      if (pubSnap.exists()) existingPublic = pubSnap.data() as Partial<Ebook>;
      if (privSnap.exists()) existingPrivate = privSnap.data() as Partial<EbookPrivateSource>;
    } catch (readErr: any) {
      throw new Error(formatEbookFirestoreError(readErr, 'Failed to verify existing e-book before update.'));
    }
  }

  // 3. Validate & sanitize payload to match firestore.rules exactly (mirrors buildSafeCourse + sanitizeFirestoreData)
  const actor = String(user.email || user.uid).trim();
  const { publicDoc, privateDoc } = buildSafeEbookDocuments({
    payload,
    ebookId,
    actor,
    existingPublic,
    existingPrivate,
  });

  const sanitizedPublic = sanitizeFirestoreData(publicDoc);
  const sanitizedPrivate = sanitizeFirestoreData(privateDoc);

  // 4. Write directly to Firebase Firestore & verify both documents on server (single read per doc)
  try {
    await Promise.all([
      setDoc(pubRef, sanitizedPublic),
      setDoc(privRef, sanitizedPrivate),
    ]);

    await confirmFirestoreWrite({ timeoutMs: 15000, verifyDocRef: pubRef, requireServerSnapExists: true });

    const [verifyPubSnap, verifyPrivSnap] = await Promise.all([
      getDocFromServer(pubRef),
      getDocFromServer(privRef),
    ]);

    if (!verifyPubSnap.exists()) {
      throw new Error(`Firestore write verification failed: ${EBOOKS_COLLECTION}/${ebookId} was not found on server.`);
    }
    const verifiedPub = verifyPubSnap.data() as Partial<Ebook>;
    if (verifiedPub.id !== ebookId || verifiedPub.status !== publicDoc.status) {
      throw new Error(`Firestore write verification mismatch on ${EBOOKS_COLLECTION}/${ebookId}.`);
    }
    if (!verifyPrivSnap.exists()) {
      throw new Error(`Firestore write verification failed: ${EBOOK_PRIVATE_SOURCES_COLLECTION}/${ebookId} was not found on server.`);
    }
    const verifiedPriv = verifyPrivSnap.data() as Partial<EbookPrivateSource>;
    if (verifiedPriv.pdfDriveFileId !== privateDoc.pdfDriveFileId) {
      throw new Error(`Firestore private source verification mismatch on ${EBOOK_PRIVATE_SOURCES_COLLECTION}/${ebookId}.`);
    }

    const savedEbook: Ebook = {
      ...publicDoc,
      ...(verifiedPub as Ebook),
      id: ebookId,
      pdfDriveFileId: String(verifiedPriv.pdfDriveFileId || ''),
      pdfSourceUrl: String(verifiedPriv.pdfSourceUrl || ''),
    };

    clearStudentEbookCatalogCache();
    void syncAdminEbookCacheToServer({ ebooks: [savedEbook], replaceAll: false });

    return {
      ebook: savedEbook,
      diagnostics: {
        writeStatus: 'success',
        documentId: ebookId,
        verified: true,
        privateSourceVerified: true,
        persistedVia: 'firestore_direct',
        status: (verifiedPub.status || publicDoc.status) as EbookStatus,
        verifiedAt: new Date().toISOString(),
        projectId: firebaseConfig.projectId,
        databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
      },
    };
  } catch (fsErr: any) {
    throw new Error(formatEbookFirestoreError(fsErr, 'Failed to save e-book to Firestore.'));
  }
}

export async function updateEbookStatusViaApi(
  ebookId: string,
  status: EbookStatus,
  currentBook?: Ebook | null,
  verificationMetadata?: {
    thumbnailVerified: boolean;
    pdfVerified: boolean;
    driveVerifiedAt: string;
    totalPages?: number;
  }
): Promise<{ verified: boolean; status: EbookStatus }> {
  const adminCheck = await verifyCurrentEbookAdminDetailed();
  if (!adminCheck.ok) {
    throw new Error(adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ই-বুক স্ট্যাটাস পরিবর্তন করতে পারবেন।');
  }

  const cleanId = String(ebookId || '').trim();
  if (!FIRESTORE_SAFE_ID_REGEX.test(cleanId)) {
    throw new Error(`Invalid E-Book ID format: "${cleanId}".`);
  }

  const ref = doc(db, EBOOKS_COLLECTION, cleanId);

  try {
    if (status === 'published') {
      let targetThumbVerified =
        verificationMetadata !== undefined
          ? Boolean(verificationMetadata.thumbnailVerified)
          : Boolean(currentBook?.thumbnailVerified);
      let targetPdfVerified =
        verificationMetadata !== undefined
          ? Boolean(verificationMetadata.pdfVerified)
          : Boolean(currentBook?.pdfVerified);
      let targetThumbId = currentBook?.thumbnailDriveFileId || '';
      let targetPdfId = currentBook?.pdfDriveFileId || '';

      if (!currentBook || !targetThumbId || !targetPdfId) {
        const [pubSnap, privSnap] = await Promise.all([
          getDocFromServer(ref),
          getDocFromServer(doc(db, EBOOK_PRIVATE_SOURCES_COLLECTION, cleanId)),
        ]);
        if (!pubSnap.exists()) {
          throw new Error('E-book not found in Firestore.');
        }
        const pub = pubSnap.data() as Partial<Ebook>;
        const priv = privSnap.exists() ? (privSnap.data() as Partial<EbookPrivateSource>) : null;
        if (verificationMetadata === undefined) {
          targetThumbVerified = Boolean(pub.thumbnailVerified);
          targetPdfVerified = Boolean(pub.pdfVerified);
        }
        targetThumbId = String(pub.thumbnailDriveFileId || '');
        targetPdfId = String(priv?.pdfDriveFileId || '');
      }

      const check = canPublishWithDriveVerification({
        thumbnailVerified: targetThumbVerified,
        pdfVerified: targetPdfVerified,
        thumbnailDriveFileId: targetThumbId,
        pdfDriveFileId: targetPdfId,
      });
      if (!check.allowed) {
        throw new Error(check.reason || 'Please verify Thumbnail and PDF before publishing.');
      }
    }

    const updateFields: Record<string, any> = {
      status,
      updatedAt: new Date().toISOString(),
    };
    if (verificationMetadata) {
      updateFields.thumbnailVerified = verificationMetadata.thumbnailVerified;
      updateFields.pdfVerified = verificationMetadata.pdfVerified;
      updateFields.driveVerifiedAt = verificationMetadata.driveVerifiedAt;
      if (verificationMetadata.totalPages && verificationMetadata.totalPages > 0) {
        updateFields.totalPages = verificationMetadata.totalPages;
      }
    }

    await updateDoc(ref, updateFields);
    await confirmFirestoreWrite({ timeoutMs: 15000, verifyDocRef: ref, requireServerSnapExists: true });
    const verifySnap = await getDocFromServer(ref);
    if (!verifySnap.exists() || verifySnap.data()?.status !== status) {
      throw new Error(`Status verification failed for ${EBOOKS_COLLECTION}/${cleanId}.`);
    }
    const updatedBook: Ebook = {
      ...(currentBook || ({} as Ebook)),
      ...(verifySnap.data() as Ebook),
      id: cleanId,
      status,
      ...(currentBook?.pdfDriveFileId ? { pdfDriveFileId: currentBook.pdfDriveFileId } : {}),
    };
    clearStudentEbookCatalogCache();
    void syncAdminEbookCacheToServer({ ebooks: [updatedBook], replaceAll: false });

    return { verified: true, status };
  } catch (fsErr: any) {
    throw new Error(formatEbookFirestoreError(fsErr, 'Failed to update e-book status.'));
  }
}

export async function deleteEbookViaApi(
  ebookId: string,
  force = false
): Promise<{
  deleted: boolean;
  hasPurchases?: boolean;
  purchaseCount?: number;
  error?: string;
}> {
  const adminCheck = await verifyCurrentEbookAdminDetailed();
  if (!adminCheck.ok) {
    throw new Error(adminCheck.error || 'অননুমোদিত: শুধুমাত্র অ্যাডমিন ই-বুক মুছতে পারবেন।');
  }

  const cleanId = String(ebookId || '').trim();
  if (!FIRESTORE_SAFE_ID_REGEX.test(cleanId)) {
    throw new Error(`Invalid E-Book ID format: "${cleanId}".`);
  }

  try {
    if (!force) {
      const purchaseSnap = await getDocs(
        query(collection(db, USER_BOOKS_COLLECTION), where('ebookId', '==', cleanId), limit(25))
      );
      if (!purchaseSnap.empty) {
        return {
          deleted: false,
          hasPurchases: true,
          purchaseCount: purchaseSnap.size,
          error: `${purchaseSnap.size} student record(s) reference this e-book. Archive it instead to preserve reading progress and access history.`,
        };
      }
    }

    const pubRef = doc(db, EBOOKS_COLLECTION, cleanId);
    const privRef = doc(db, EBOOK_PRIVATE_SOURCES_COLLECTION, cleanId);
    await Promise.all([deleteDoc(pubRef), deleteDoc(privRef)]);
    await confirmFirestoreWrite({ timeoutMs: 12000 });

    const verifySnap = await getDocFromServer(pubRef);
    if (verifySnap.exists()) {
      throw new Error(`Delete verification failed: ${EBOOKS_COLLECTION}/${cleanId} still exists in Firestore.`);
    }

    clearStudentEbookCatalogCache();
    void syncAdminEbookCacheToServer({ deletedId: cleanId });

    return { deleted: true };
  } catch (fsErr: any) {
    throw new Error(formatEbookFirestoreError(fsErr, 'Failed to delete e-book from Firestore.'));
  }
}

/**
 * Fetches an authenticated PDF blob for Admin preview (never exposes raw Drive PDF links).
 */
export async function fetchAdminEbookPdfBlob(ebookId: string): Promise<Blob> {
  const headers = await buildAuthorizedHeaders({ includeJson: false, includeDriveToken: false });
  const res = await fetch(buildApiUrl(`/api/admin/ebooks/${encodeURIComponent(ebookId)}/pdf`), {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json?.error || `PDF preview unavailable (HTTP ${res.status}).`);
  }
  return res.blob();
}

export async function fetchAdminPreviewDrivePdfBlob(fileId: string): Promise<Blob> {
  const headers = await buildAuthorizedHeaders({ includeJson: false, includeDriveToken: false });
  const res = await fetch(
    buildApiUrl(`/api/admin/ebooks/preview-drive-pdf?fileId=${encodeURIComponent(fileId)}`),
    {
      method: 'GET',
      headers,
    }
  );
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json?.error || `PDF preview unavailable (HTTP ${res.status}).`);
  }
  return res.blob();
}

export async function fetchAdminEbookThumbnailBlob(ebookId: string): Promise<Blob> {
  const headers = await buildAuthorizedHeaders({ includeJson: false, includeDriveToken: false });
  const res = await fetch(buildApiUrl(`/api/admin/ebooks/${encodeURIComponent(ebookId)}/thumbnail`), {
    method: 'GET',
    headers,
  });
  if (!res.ok) {
    throw new Error('Thumbnail preview unavailable.');
  }
  return res.blob();
}
