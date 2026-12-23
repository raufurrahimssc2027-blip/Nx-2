/**
 * Centralized Nexora E-Book System TypeScript models (Phase 01).
 *
 * Timestamp convention: ISO 8601 UTC strings (matches Course, ComboCourse, QuizAttempt, etc.).
 * Security note: `pdfDriveFileId` and `pdfSourceUrl` are stored exclusively in the admin-only
 * `ebookPrivateSources/{ebookId}` Firestore collection and NEVER exposed to students.
 */

export type EbookAccessType = 'free' | 'paid';

export type EbookStatus = 'draft' | 'published' | 'archived';

export type EbookDriveAccessMode = 'oauth_server' | 'oauth_admin' | 'public' | 'unknown';

export type EbookDriveErrorCode =
  | 'INVALID_URL'
  | 'UNSUPPORTED_HOST'
  | 'PRIVATE_OR_AUTH_REQUIRED'
  | 'DRIVE_OAUTH_SETUP_REQUIRED'
  | 'NOT_FOUND'
  | 'QUOTA_EXCEEDED'
  | 'UNSUPPORTED_FILE_TYPE'
  | 'FILE_TOO_LARGE'
  | 'PDF_PARSE_ERROR'
  | 'NETWORK_ERROR';

/**
 * Public-safe E-Book catalog record stored in `ebooks/{ebookId}`.
 * Private PDF URLs and Drive file references live in `ebookPrivateSources/{ebookId}`.
 */
export interface Ebook {
  id: string;
  title: string;
  author: string;
  description: string;
  thumbnailDriveFileId: string;
  thumbnailSourceUrl: string;
  /** Supplied on free books for Firebase-free reading; for paid books, strictly admin/server-only from `ebookPrivateSources/{id}`. */
  pdfDriveFileId?: string;
  /** Supplied on free books only; for paid books, strictly admin/server-only from `ebookPrivateSources/{id}`. */
  pdfSourceUrl?: string;
  classBatchId: string;
  classBatchName: string;
  /** Optional ordered list of assigned Class/Batch IDs (index 0 matches primary `classBatchId`). */
  classBatchIds?: string[];
  /** Optional parallel list of assigned Class/Batch display names (index 0 matches primary `classBatchName`). */
  classBatchNames?: string[];
  divisionId?: string | null;
  divisionName?: string | null;
  subjectId: string;
  subjectName: string;
  accessType: EbookAccessType;
  price: number;
  regularPrice?: number | null;
  discountedPrice?: number | null;
  currency: string;
  totalPages: number;
  previewEnabled: boolean;
  previewPages: number;
  status: EbookStatus;
  /** Optional verification metadata recorded when backend validates Drive files. */
  thumbnailVerified?: boolean;
  pdfVerified?: boolean;
  pdfMimeType?: string | null;
  pdfFileSizeBytes?: number | null;
  pdfAccessMode?: EbookDriveAccessMode;
  driveVerifiedAt?: string | null;
  /** Timestamp strings (ISO 8601). */
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

/**
 * Admin/server-only confidential Drive PDF source stored in `ebookPrivateSources/{ebookId}`.
 * Firestore rules deny all non-admin reads and writes.
 */
export interface EbookPrivateSource {
  id: string; // matches ebooks/{ebookId}
  ebookId: string;
  pdfDriveFileId: string;
  pdfSourceUrl: string;
  thumbnailDriveFileId: string;
  thumbnailSourceUrl: string;
  pdfFileName?: string | null;
  pdfMimeType?: string | null;
  pdfFileSizeBytes?: number | null;
  totalPagesDetected?: number | null;
  accessMode: EbookDriveAccessMode;
  verifiedBy?: string;
  verifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type UserBookStatus = 'active' | 'revoked' | 'expired';

export type UserBookAccessSource = 'free_claim' | 'purchase' | 'admin_granted';

/**
 * Student E-Book entitlement record stored in `userBooks/{userBookId}`.
 * Deterministic ID convention: `ub_${userId}_${ebookId}`.
 * Never trusts client-supplied payment or purchase status for paid books.
 */
export interface UserBook {
  id: string;
  userId: string;
  ebookId: string;
  ebookTitle?: string;
  accessType: EbookAccessType;
  accessSource: UserBookAccessSource;
  status: UserBookStatus;
  paymentStatus: 'free' | 'paid' | 'pending' | 'refunded';
  amountPaid: number;
  currency: string;
  paymentReference?: string | null;
  grantedBy?: string | null;
  purchasedAt: string;
  expiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Per-student reading position & completion tracking stored in `ebookReadingProgress/{progressId}`.
 * Deterministic ID convention: `erp_${userId}_${ebookId}`.
 */
export interface EbookReadingProgress {
  id: string;
  userId: string;
  ebookId: string;
  currentPage: number;
  totalPages: number;
  percentComplete: number; // 0-100
  lastZoom?: number;
  isCompleted: boolean;
  lastReadAt: string;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Per-student saved page bookmark stored in `ebookBookmarks/{bookmarkId}`.
 */
export interface EbookBookmark {
  id: string;
  userId: string;
  ebookId: string;
  pageNumber: number;
  label?: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Reading session analytics record stored in `ebookReadingSessions/{sessionId}`.
 */
export interface EbookReadingSession {
  id: string;
  userId: string;
  ebookId: string;
  startedAt: string;
  endedAt?: string | null;
  durationSeconds: number;
  startPage: number;
  endPage: number;
  pagesRead: number;
  devicePlatform?: 'web' | 'android' | 'ios';
  createdAt: string;
  updatedAt: string;
}

export interface EbookDriveFileCheck {
  ok: boolean;
  valid: boolean;
  fileId: string | null;
  normalizedShareUrl: string;
  pdfPreviewUrl?: string;
  pdfDownloadUrl?: string;
  fileName: string | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
  accessMode: EbookDriveAccessMode;
  totalPages?: number | null;
  pageCountSource?: 'pdf_lib' | 'heuristic' | 'unavailable';
  error?: string;
  errorCode?: EbookDriveErrorCode;
  configurationRequired?: boolean;
}

export interface EbookDriveValidationResult {
  ok: boolean;
  canPublish: boolean;
  thumbnail: EbookDriveFileCheck | null;
  pdf: EbookDriveFileCheck | null;
  serverDriveConfigured: boolean;
  serverDriveMode: 'public_link' | 'oauth_refresh_token' | 'service_account' | 'none';
  adminTokenProvided: boolean;
  message?: string;
}

export interface EbookDashboardStats {
  totalBooks: number;
  publishedBooks: number;
  draftBooks: number;
  archivedBooks: number;
  freeBooks: number;
  paidBooks: number;
  totalReaders: number;
}

export interface EbookFormPayload {
  id?: string;
  title: string;
  author: string;
  description: string;
  thumbnailLink: string;
  pdfLink: string;
  thumbnailDriveFileId: string;
  pdfDriveFileId: string;
  classBatchId: string;
  classBatchName: string;
  classBatchIds?: string[];
  classBatchNames?: string[];
  divisionId?: string | null;
  divisionName?: string | null;
  subjectId: string;
  subjectName: string;
  accessType: EbookAccessType;
  price: number;
  regularPrice?: number | null;
  discountedPrice?: number | null;
  currency: string;
  totalPages: number;
  previewEnabled: boolean;
  previewPages: number;
  status: EbookStatus;
  thumbnailVerified: boolean;
  pdfVerified: boolean;
  pdfFileName?: string | null;
  pdfMimeType?: string | null;
  pdfFileSizeBytes?: number | null;
  pdfAccessMode?: EbookDriveAccessMode;
  driveVerifiedAt?: string | null;
}

export interface EbookListFilters {
  search: string;
  status: 'all' | EbookStatus;
  accessType: 'all' | EbookAccessType;
  classBatchId: string;
  subjectId: string;
}

export interface EbookAdminPageResult {
  items: Ebook[];
  total: number;
  page: number;
  pageSize: number;
}

export interface EbookDriveConfigStatus {
  serverDriveConfigured: boolean;
  serverDriveMode: 'public_link' | 'oauth_persistent' | 'oauth_refresh_token' | 'service_account' | 'none';
  missingHints: string[];
}

export type EbookDriveConnectionState =
  | 'not_connected'
  | 'connecting'
  | 'connected'
  | 'expired'
  | 'error';

export interface EbookDriveConnectionStatus {
  state: EbookDriveConnectionState;
  oauthConfigured: boolean;
  encryptionConfigured: boolean;
  connectedEmail: string | null;
  source: 'oauth_persistent' | 'env_refresh_token' | 'service_account' | 'admin_session' | 'none';
  redirectUri: string;
  devCallbackUrl: string;
  sharedCallbackUrl: string;
  connectedAt: string | null;
  lastVerifiedAt: string | null;
  expiresAt: string | null;
  lastError: string | null;
  missingEnvKeys: string[];
}

