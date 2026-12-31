export type Language = 'bn' | 'en';
export type ThemeMode = 'light' | 'dark' | 'system';

export type NavigationTab = 'home' | 'courses' | 'ebooks' | 'learn' | 'quiz' | 'performance' | 'account';

export type ScreenView = 
  | 'splash'
  | 'welcome'
  | 'main'
  | 'course_details'
  | 'class_player'
  | 'slide_viewer'
  | 'search'
  | 'notifications'
  | 'live_classes'
  | 'about'
  | 'privacy'
  | 'terms'
  | 'admin_panel'
  | 'admin_confirm_enrollment'
  | 'wallet'
  | 'refer_earn'
  | 'withdraw'
  | 'daily_streak'
  | 'combo_details'
  | 'profile'
  | 'learn_course'
  | 'learn_subject'
  | 'learn_chapter'
  | 'course_exams'
  | 'quiz_course'
  | 'ebook_details'
  | 'platform_details'
  | 'instructor_profile';

export type CourseStatus = 'available' | 'enrolled' | 'locked';
export type AcademicCourseType = 'SSC' | 'HSC';

export type AccessStatus = 'active' | 'revoked' | 'expired';
export type AccessType = 'purchase' | 'admin_granted';
export type PaymentStatus = 'paid' | 'free' | 'pending' | 'refunded' | 'failed';

export interface CourseAccessItem {
  id: string;
  studentUid: string;
  userId?: string; // alias for studentUid
  studentId: string; // 'NX-000001'
  studentName: string;
  studentEmail: string;
  studentPhoto?: string;
  courseId: string;
  courseTitle: string;
  courseTitleBn?: string;
  courseName?: string; // alias for courseTitle
  courseType?: string; // e.g. SSC, HSC, Programming, University, etc.
  category?: string;
  categoryLabelBn?: string;
  categoryLabelEn?: string;
  status: AccessStatus;
  accessType: AccessType;
  paymentStatus?: PaymentStatus;
  grantedBy: string; // Admin email or UID
  accessGrantedBy?: string; // alias for grantedBy
  grantedByUid?: string; // Firebase Auth UID of the granting admin
  grantedByEmail?: string; // Normalized email of the granting admin
  grantedByName?: string; // Display name of the granting admin
  grantedAt: string; // ISO date
  startDate?: string;
  expiresAt?: string | null;
  adminNote?: string;
  amountPaid: number; // Actual amount entered by Admin or paid
  enrollmentAmount?: number; // Snapshot of amountPaid
  referralCode?: string;
  adminId?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type SourceType = 
  | 'youtube' 
  | 'youtube_unlisted_live' 
  | 'youtube_live' 
  | 'mediadelivery' 
  | 'vidinfra'
  | 'iframe' 
  | 'direct_video' 
  | 'external_link';

export type VideoSourceType = SourceType;

export type SlideSourceType = 
  | 'google_docs' 
  | 'google_slides' 
  | 'iframe' 
  | 'pdf_embed'
  | 'external_doc';

export type NotificationType = 
  | 'new_course' 
  | 'new_subject'
  | 'new_chapter'
  | 'access_granted' 
  | 'live_reminder' 
  | 'new_class' 
  | 'new_material'
  | 'streak_reminder'
  | 'announcement' 
  | 'system';

export type LiveClassStatus = 'live' | 'upcoming' | 'ended';

export type AdminRole = 'admin' | 'super_admin';

export interface AdminRecord {
  id: string; // Document ID (usually uid or normalized email)
  uid: string;
  email: string;
  role: AdminRole;
  active: boolean;
  name?: string;
  photoURL?: string;
  createdAt: string;
  createdBy: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface UploaderPermissions {
  canCreateCourse?: boolean;
  canEditCourse?: boolean;
  canDeleteCourse?: boolean; // default false
  canManageCategories?: boolean;
  canManageRoutines?: boolean;
  canManageChapterLibrary?: boolean;
  canManageCourseQuizzes?: boolean;
  canPublishNotifications?: boolean;
  allowedCourseIds?: string[];
}

export interface UploaderRecord {
  uid: string;
  email: string;
  name?: string;
  photoURL?: string;
  role: 'uploader';
  active: boolean;
  permissions: UploaderPermissions;
  grantedBy: string;
  grantedByUid?: string;
  createdAt: string;
  createdBy: string;
  updatedAt?: string;
  updatedBy?: string;
  lastActiveAt?: string;
}

export interface UserProfile {
  id: string;
  uid?: string;
  aliasUids?: string[];
  emailVerified?: boolean;
  authProviders?: string[];
  role: 'student' | 'admin';
  adminRole?: AdminRole;
  uploaderRecord?: UploaderRecord;
  accountNumber: string; // E.g. 'NX-000001' (Uneditable)
  rollNumber?: string; // Auto-assigned 6-digit Roll Number matching the 6 OMR Roll columns
  registrationNumber?: string; // Auto-assigned 10-digit Registration Number matching the 10 OMR Registration columns
  name: string;
  fullName?: string;
  displayName?: string;
  nameSource?: 'custom' | 'google' | 'placeholder';
  email: string;
  avatarUrl: string;
  photoURL?: string;
  avatarStoragePath?: string;
  avatarSource?: 'custom' | 'removed' | 'google';
  phone?: string;
  phoneNumber?: string;
  institution?: string;
  academicLevel?: string;
  bio?: string;
  referralCode?: string; // Unique student referral code, e.g. "RAUF123"
  referredBy?: string; // UID of student who referred this user
  referredByCode?: string; // Referral code used at signup
  pendingReferralCode?: string | null; // Currently applied referral code awaiting enrollment
  pendingReferralCourseId?: string | null; // Course ID for pending referral application
  pendingReferralStatus?: 'pending' | 'completed' | 'cancelled' | null;
  pendingReferralDiscountRate?: number | null;
  pendingReferralDiscountType?: CommissionInputType | null;
  pendingReferralDiscountAmount?: number | null;
  pendingReferralCommissionRate?: number | null;
  pendingReferralAppliedAt?: any;
  lastUsedReferralCode?: string | null;
  enrolledCourseIds: string[];
  completedClassIds: string[];
  completedSlideIds: string[];
  joinedDate: string;
  createdAt?: string;
  updatedAt?: string;
  preferredLanguage: Language;
  preferredTheme: ThemeMode;
  dailyGoalHours?: number;
  totalStudySeconds?: number;
  notificationsEnabled?: boolean;
  streakNotifEnabled?: boolean;
  streakReminderTime?: string;
  timezone?: string;
  notificationsLastReadAt?: string;
}

export interface Instructor {
  id: string;
  name: string;
  title: string;
  avatarUrl: string;
  institution?: string;
}

/**
 * ClassSource: Multi-source content model for Class
 * Can be managed from Admin Panel (Add, Edit, Delete, Reorder)
 * The actual URL is stored internally and NEVER displayed raw in the student UI.
 */
export interface ClassSource {
  id: string;
  name: string;
  nameBn?: string;
  type: SourceType;
  url: string; // Stored internally, never shown raw to students
  description?: string;
  descriptionBn?: string;
  order?: number;
}

/**
 * ClassSlide: Maximum 1 Slide per Class
 * The actual document/slides URL is stored internally and NEVER displayed raw in the student UI.
 */
export interface ClassSlide {
  id: string;
  classId?: string;
  title: string;
  titleBn?: string;
  content?: string;
  url: string; // Stored internally (Google Docs/Slides/PDF/External)
  slideUrl?: string; // alias for backwards compatibility
  sourceType?: SlideSourceType | string;
  sourceLabel?: string;
  icon?: string;
  description?: string;
  pageCount?: number;
  order?: number;
  isCompleted?: boolean;
}

export type SlideItem = ClassSlide;

/**
 * ClassItem / Lecture: Represents one Lecture under a Chapter
 * Hierarchy: Course -> Subject -> Chapter -> Lecture
 */
export interface ClassItem {
  id: string;
  courseId: string;
  subjectId: string;
  chapterId?: string;
  title: string;
  titleBn: string;
  description: string;
  descriptionBn: string;
  durationMinutes?: number;
  durationSeconds?: number | null;
  order: number;
  // Primary default video
  videoUrl: string;
  sourceType: SourceType;
  sourceLabel?: string;
  // Multiple sources for this lecture
  sources: ClassSource[];
  // Multiple PDF attachments
  pdfFiles?: CourseResource[];
  // Multiple slide attachments
  slides?: ClassSlide[];
  // Multiple general learning resources
  resources?: CourseResource[];
  // Maximum 1 Slide per Class / Lecture
  slide?: ClassSlide | null;
  isCompleted?: boolean;
  // Live Streaming capability on any lecture (e.g. YouTube unlisted live stream)
  isLive?: boolean;
  liveStatus?: 'live' | 'upcoming' | 'ended';
  liveStreamUrl?: string;
  liveScheduledAt?: string;
  // Automatic AI Quiz Generation Status
  aiQuizStatus?: 'idle' | 'preparing' | 'ready' | 'failed';
  aiQuizCount?: number;
  aiQuizError?: string;
  aiQuizSlideHash?: string;
  isDemo?: boolean;
  // Smart Chapter-Based Upload metadata (additive & backward-compatible)
  lectureNumber?: number;
  lectureType?: 'regular' | 'full';
  /** Optional link to a central Category/Division Library lecture (`libraryLectures/{id}`) */
  libraryLectureId?: string;
  /** Non-persisted runtime flag when rendered from central library with no course-specific override yet */
  isCentralLibraryPlaceholder?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type LectureType = 'regular' | 'full';

export interface ChapterLibraryCategory {
  id: string;
  name: string;
  normalizedName: string;
  order: number;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

export interface ChapterLibrarySubject {
  id: string;
  categoryId: string;
  name: string;
  normalizedName: string;
  order: number;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

export interface ChapterLibraryChapter {
  id: string;
  categoryId: string;
  subjectId: string;
  number: number;
  name: string;
  normalizedName: string;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

export type CentralLibraryImportStatus =
  | 'idle'
  | 'pending'
  | 'validating'
  | 'importing'
  | 'completed'
  | 'failed';

export type CentralLibraryImportMode = 'merge' | 'replace';

export type CentralLibrarySourceFormat =
  | 'canonical'
  | 'legacy_library'
  | 'legacy_backup'
  | 'subjects_array'
  | 'legacy_migration';

export interface CategoryLibrary {
  id: string;
  categoryId: string;
  divisionId: string | null;
  categoryName: string;
  divisionName: string | null;
  version: number;
  active: boolean;
  importStatus: CentralLibraryImportStatus;
  activeImportId: string | null;
  subjectCount: number;
  chapterCount: number;
  lectureCount: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface CentralLibrarySubject {
  id: string;
  libraryId: string;
  categoryId: string;
  divisionId: string | null;
  name: string;
  nameBn?: string;
  normalizedName: string;
  iconName?: string;
  sortOrder: number;
  importVersion?: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CentralLibraryChapter {
  id: string;
  libraryId: string;
  subjectId: string;
  categoryId: string;
  divisionId: string | null;
  number: number;
  name: string;
  nameBn?: string;
  normalizedName: string;
  sortOrder: number;
  importVersion?: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CentralLibraryLecture {
  id: string;
  libraryId: string;
  subjectId: string;
  chapterId: string;
  categoryId: string;
  divisionId: string | null;
  title: string;
  titleBn?: string;
  normalizedTitle: string;
  description?: string;
  sortOrder: number;
  lectureNumber?: number;
  lectureType?: 'regular' | 'full';
  durationMinutes?: number;
  videoUrl?: string;
  sourceType?: SourceType;
  sources?: ClassSource[];
  pdfFiles?: CourseResource[];
  slides?: ClassSlide[];
  resources?: CourseResource[];
  isDemo?: boolean;
  importVersion?: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryImportCounts {
  totalSubjects: number;
  totalChapters: number;
  totalLectures: number;
  videoCount: number;
  pdfCount: number;
  slideCount: number;
  materialCount: number;
  newSubjects: number;
  updatedSubjects: number;
  duplicateSubjects: number;
  newChapters: number;
  updatedChapters: number;
  duplicateChapters: number;
  newLectures: number;
  updatedLectures: number;
  duplicateLectures: number;
  newRecords: number;
  updatedRecords: number;
  duplicateRecords: number;
  invalidRecords: number;
  deletedRecords?: number;
}

export interface LibraryImportHistoryRecord {
  id: string;
  libraryId: string;
  categoryId: string;
  divisionId: string | null;
  categoryName: string;
  divisionName: string | null;
  filename: string;
  sourceFormat: CentralLibrarySourceFormat;
  mode: CentralLibraryImportMode;
  status: Exclude<CentralLibraryImportStatus, 'idle'>;
  counts: LibraryImportCounts;
  errorSummary?: string;
  importedBy: string;
  importedByUid: string;
  createdAt: string;
  completedAt?: string;
}

export interface CentralLibraryBundle {
  library: CategoryLibrary;
  subjects: CentralLibrarySubject[];
  chapters: CentralLibraryChapter[];
  lectures: CentralLibraryLecture[];
}

export type LectureItem = ClassItem;

/**
 * Chapter: Represents a Chapter inside a Subject
 * Hierarchy: Course -> Subject -> Chapter -> Lecture
 */
export interface Chapter {
  id: string;
  subjectId: string;
  title: string;
  titleBn?: string;
  order: number;
  /** Canonical chapter serial from Chapter Library (1-based) */
  chapterNumber?: number;
  /** Optional source ChapterLibraryChapter document ID */
  libraryChapterId?: string;
  classesCount?: number;
  lectures: ClassItem[];
  // Backwards compatibility alias
  classes?: ClassItem[];
  isDemo?: boolean;
}

/**
 * Subject: Represents a Subject inside a Course
 * Hierarchy: Course -> Subject -> Chapter -> Lecture
 */
export interface Subject {
  id: string;
  courseId: string;
  title: string;
  titleBn?: string;
  iconName: string;
  order: number;
  sortOrder?: number;
  /** Optional admin-configurable subject color identity key */
  colorTheme?: SubjectColorKey;
  /** Optional link to a central Category/Division Library subject (`librarySubjects/{id}`) */
  librarySubjectId?: string;
  /** Non-persisted runtime flag when rendered solely from the central library */
  isCentralLibraryPlaceholder?: boolean;
  chaptersCount?: number;
  classesCount: number;
  chapters: Chapter[];
  // Flattened lectures for convenience / backwards compatibility
  classes: ClassItem[];
}

export interface CourseDivision {
  id: string;
  name: string;
  nameEn?: string;
  nameBn?: string;
  slug: string;
  sortOrder: number;
  isActive: boolean;
}

export interface CourseCategory {
  id: string;
  name?: string;
  slug: string;
  nameEn: string;
  nameBn: string;
  thumbnail?: string;
  image?: string;
  hasDivisions?: boolean;
  divisions?: CourseDivision[];
  isActive?: boolean;
  sortOrder?: number;
  description?: string;
  descriptionBn?: string;
  icon?: string;
  color?: string;
  displayOrder?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CourseRoutine {
  id?: string;
  courseId: string;
  fileUrl: string;
  fileName: string;
  fileType: 'image' | 'pdf';
  fileSize?: number;
  storagePath?: string;
  uploadedAt: string;
  updatedAt?: string;
  images?: string[];
  pages?: unknown[];
  title?: string;
  driveLink?: string;
  originalDriveUrl?: string;
}

export interface CourseResource {
  id: string;
  name: string;
  url: string;
  icon: string;
  enabled: boolean;
  order: number;
}

export interface ClassBatch {
  id: string;
  name: string;
  slug?: string;
  isActive: boolean;
  isVisibleOnHomepage: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt?: string;
}

export interface CourseCategoryAssignment {
  categoryId: string;
  categoryName?: string | null;
  categoryLabelEn?: string | null;
  categoryLabelBn?: string | null;
  categorySlug?: string | null;
  divisionId?: string | null;
  divisionName?: string | null;
}

/** Explicit course catalog format for Student App discovery filtering (distinct from AcademicCourseType SSC/HSC). */
export type CourseCatalogType = 'full_course' | 'single_subject' | 'combo';

export interface Course {
  id: string;
  title: string;
  titleBn: string;
  shortDescription: string;
  shortDescriptionBn: string;
  description: string;
  descriptionBn: string;
  thumbnail: string;
  /** Legacy/synced regular (original) price. Keep synchronized with originalPrice. */
  price: number;
  /** Legacy/synced offer (discounted) selling price. Keep synchronized with discountedPrice. */
  discountPrice?: number;
  /** Canonical original / real price before discount. */
  originalPrice?: number;
  /** Canonical discounted / offer price after discount (equals originalPrice when no discount). */
  discountedPrice?: number;
  /** Explicit flag marking a free course (৳0, displays FREE badge). */
  isFree?: boolean;
  /** Explicit catalog format used by Student App Course Type filter & section grouping. */
  catalogType?: CourseCatalogType;
  /** Optional pre-booking campaign configuration (no fake deadlines). */
  preBookingEnabled?: boolean;
  preBookingPrice?: number | null;
  preBookingEndAt?: string | null;
  preBookingLabel?: string | null;
  currency: string;
  courseType?: AcademicCourseType;
  classBatchId?: string | null;
  classBatchName?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  /** All unique stable category IDs assigned to this course (primary first). */
  categoryIds?: string[];
  /** Ordered list of assigned category (+ optional division) placements; index 0 is primary. */
  categoryAssignments?: CourseCategoryAssignment[];
  divisionId?: string | null;
  divisionName?: string | null;
  /** Auto-assigned central library ID derived from primary categoryId + divisionId */
  libraryId?: string | null;
  category: string;
  categoryLabelBn: string;
  categoryLabelEn: string;
  status: CourseStatus;
  isFeatured: boolean;
  featuredOrder?: number;
  isPopular: boolean;
  isRecentlyAdded: boolean;
  platformId?: string | null;
  instructorIds?: string[];
  instructorName?: string;
  instructor: Instructor;
  subjectsCount: number;
  classesCount: number;
  slidesCount: number;
  totalDurationHours?: number;
  enrolledCount?: number;
  adminId?: string;
  createdAt: string;
  subjects: Subject[];
  routine?: CourseRoutine | null;
  resources?: CourseResource[];
  telegramGroupLink?: string;
  telegramChannelLink?: string;
  resourceGroupName?: string;
  /** Course-specific Official Student Group card metadata */
  officialGroup?: CourseOfficialGroup | null;
  /** Course-specific Official Channel card metadata */
  officialChannel?: CourseOfficialChannel | null;
  isDemo?: boolean;
  contentVersion?: number;
  lastEditedBy?: string;
  lastEditedAt?: string;
  // Course-specific referral policy
  referralEnabled?: boolean;
  assignedSections?: string[];
  studentDiscountType?: CommissionInputType;
  studentDiscountValue?: number;
  referrerCommissionType?: CommissionInputType;
  referrerCommissionValue?: number;
  // Course-specific referral commission & discount settings (backwards compatibility)
  referralCommissionType?: CommissionInputType;
  referralCommissionValue?: number;
  referralCommissionRate?: number;
  referralCommissionAmount?: number;
  referralCommissionEnabled?: boolean;
  // Admin-specific referral commission settings for this course
  adminReferralCommissionType?: CommissionInputType;
  adminReferralCommissionValue?: number;
  adminReferralCommissionRate?: number;
  adminReferralCommissionAmount?: number;
  adminReferralCommissionEnabled?: boolean;
  referralDiscountType?: CommissionInputType;
  referralDiscountValue?: number;
  referralDiscountRate?: number;
  referralDiscountAmount?: number;
  referralDiscountEnabled?: boolean;
}

export interface PlatformRecord {
  id: string;
  name: string;
  thumbnailUrl: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  updatedBy?: string;
}

export interface PlatformInstructor {
  id: string;
  platformId: string;
  name: string;
  designation: string;
  photoUrl: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  updatedBy?: string;
}

export interface LiveClassItem {
  id: string;
  courseId: string;
  courseTitle: string;
  courseTitleBn: string;
  subjectTitle: string;
  subjectTitleBn: string;
  chapterId?: string;
  chapterTitle?: string;
  chapterTitleBn?: string;
  lectureId?: string;
  title: string;
  titleBn: string;
  instructorName: string;
  date: string;
  time: string;
  status: LiveClassStatus;
  sourceType: VideoSourceType;
  streamUrl: string;
  sourceLabel: string;
  thumbnail: string;
  attendeesCount?: number;
}

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  titleBn: string;
  message: string;
  messageBn: string;
  timestamp: string;
  createdAtMs?: number;
  isRead: boolean;
  targetAudience?: 'all_students' | 'enrolled_course' | 'specific_users';
  targetCourseId?: string;
  targetSubjectId?: string;
  targetChapterId?: string;
  targetClassId?: string;
  targetSlideId?: string;
  targetQuizId?: string;
  targetLiveId?: string;
  targetUserIds?: string[];
  link?: string;
  resourceUrl?: string;
  contentName?: string;
  courseTitle?: string;
  subjectTitle?: string;
  chapterTitle?: string;
  lectureTitle?: string;
  quizId?: string;
  chapterId?: string;
  courseId?: string;
  classId?: string;
  lectureId?: string;
  slideId?: string;
  liveId?: string;
  action?: string;
  data?: Record<string, any>;
  readAt?: string;
}

export type EnrollmentRequestStatus = 'pending' | 'confirmed' | 'approved' | 'rejected' | 'cancelled';

export interface EnrollmentRequest {
  id: string;
  token?: string;
  studentUid: string;
  studentName: string;
  studentEmail: string;
  studentAccountNumber?: string;
  courseId: string;
  courseTitle: string;
  coursePrice: number;
  currency?: string;
  referralCode?: string | null;
  referrerUid?: string | null;
  referrerName?: string | null;
  referrerAccountNumber?: string | null;
  discountRate?: number;
  discountAmount?: number;
  commissionRate?: number;
  expectedCommission?: number;
  finalPayableAmount: number;
  appliedCouponCode?: string | null;
  status: EnrollmentRequestStatus;
  requestDate?: string;
  telegramUsername?: string;
  whatsappNumber?: string;
  createdAt: string;
  confirmedAt?: string | null;
  confirmedBy?: string | null;
  confirmedByUid?: string | null;
  confirmedByEmail?: string | null;
  confirmedByName?: string | null;
  rejectedAt?: string | null;
  rejectedBy?: string | null;
  rejectedByUid?: string | null;
  rejectedByEmail?: string | null;
  rejectReason?: string | null;
  notes?: string;
  isCombo?: boolean;
  comboId?: string;
  comboName?: string;
  comboCourseIds?: string[];
}

export interface EnrollmentContactSettings {
  id?: string;
  telegramUsername: string; // e.g. "RaufurRahim"
  telegramDisplayName?: string; // e.g. "Nexora Education Admin"
  whatsappNumber: string; // e.g. "+8801306556832" or "8801306556832"
  whatsappDisplayName: string; // e.g. "Nexora Education" (shown to students on enrollment page, hiding phone number)
  appDownloadDriveUrl?: string; // Web-only homepage Android APK Google Drive share link
  appDownloadUpdatedAt?: string;
  appDownloadUpdatedBy?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AdminActivityItem {
  id: string;
  performedBy: string;
  performedByUid?: string;
  targetUserId: string;
  targetUserEmail?: string;
  targetUserName?: string;
  targetStudentId?: string;
  action: 'make_admin' | 'remove_admin' | 'add_admin' | 'update_role' | 'toggle_status';
  role?: AdminRole;
  status?: 'active' | 'inactive';
  timestamp: string;
  createdAt?: string;
  details?: string;
}

export type DiscountType = 'percentage';

export interface Coupon {
  id: string;
  code: string; // e.g. "SAVE20", uppercase
  discountType: DiscountType;
  discountValue: number; // 1 to 100
  applicableCourseIds: string[];
  appliesToAllCourses: boolean;
  active: boolean;
  usageLimit: number | null; // null for unlimited
  usedCount: number;
  expiresAt: string | null; // ISO string
  createdAt?: string;
  updatedAt?: string;
  createdBy?: string;
}

export type SaleType = 'paid' | 'manual' | 'test';

export interface SaleRecord {
  id: string;
  accessId?: string;
  courseId: string;
  courseTitle?: string;
  courseTitleBn?: string;
  courseCategory?: string;
  studentId: string; // Account Number, e.g. NX-000001
  studentUid?: string;
  studentName?: string;
  studentEmail?: string;
  studentPhoto?: string;
  adminId?: string;
  grantedBy?: string;
  grantedByUid?: string;
  grantedByEmail?: string;
  grantedByName?: string;
  confirmedBy?: string;
  confirmedByName?: string;
  originalPrice: number;
  discountAmount: number;
  finalPrice: number;
  amountPaid?: number;
  couponId?: string | null;
  couponCode?: string | null;
  discountPercentage?: number;
  paymentStatus: PaymentStatus;
  paymentMethod?: string;
  transactionId?: string;
  saleType?: SaleType | string;
  isTest?: boolean;
  notes?: string;
  date?: string;
  createdAt?: string;
  updatedAt?: string;
}

// ---------------- REFERRAL, WALLET & WITHDRAWAL SYSTEM TYPES ----------------

export type CommissionInputType = 'percentage' | 'fixed';

export interface AdminReferralSetting {
  id?: string;
  adminId: string;
  adminName?: string;
  adminEmail?: string;
  // Commission settings
  commissionType?: CommissionInputType; // 'percentage' | 'fixed'
  commissionValue?: number; // configured percentage or fixed amount
  commissionRate: number; // e.g. 10 (%) or equivalent percentage
  fixedCommissionAmount?: number; // e.g. 500 (৳) if fixed
  commissionEnabled?: boolean;
  // Discount settings
  discountType?: CommissionInputType; // 'percentage' | 'fixed'
  discountValue?: number; // configured percentage or fixed amount
  studentDiscountRate: number; // e.g. 5 (%) or equivalent percentage
  studentDiscountAmount?: number; // e.g. 200 (৳) if fixed
  discountEnabled?: boolean;
  minimumWithdrawal?: number; // Configurable minimum withdrawal in BDT (৳), e.g. 100
  updatedAt?: string;
  updatedBy?: string;
}

export interface ReferralSettings {
  commissionEnabled: boolean;
  commissionType?: CommissionInputType; // 'percentage' | 'fixed'
  commissionValue?: number;
  commissionRate: number; // Percentage, e.g. 10 (%)
  fixedCommissionAmount?: number;
  discountEnabled?: boolean;
  discountType?: CommissionInputType; // 'percentage' | 'fixed'
  discountValue?: number;
  studentDiscountRate: number; // Student discount percentage, e.g. 5 (%) or 7 (%)
  studentDiscountAmount?: number;
  minimumWithdrawal: number; // Minimum withdrawal amount in BDT (৳), e.g. 100
  updatedAt?: string;
  updatedBy?: string;
}

export interface CourseReferralPolicy {
  courseId: string;
  courseTitle?: string;
  isCustomPolicyActive?: boolean;
  // Student Referral Commission
  commissionEnabled?: boolean;
  commissionType?: CommissionInputType;
  commissionValue?: number;
  commissionRate?: number;
  commissionAmount?: number;
  // Admin Referral Commission
  adminCommissionEnabled?: boolean;
  adminCommissionType?: CommissionInputType;
  adminCommissionValue?: number;
  adminCommissionRate?: number;
  adminCommissionAmount?: number;
  // Student Discount
  discountEnabled?: boolean;
  discountType?: CommissionInputType;
  discountValue?: number;
  discountRate?: number;
  discountAmount?: number;
  updatedAt?: string;
  updatedBy?: string;
}

export type ReferralCommissionStatus = 'available' | 'pending' | 'approved' | 'paid' | 'cancelled' | 'reversed';

export interface CustomCommissionRule {
  id: string;
  userId: string; // Referrer user UID or 'all' for all students
  userName: string; // Referrer user name or 'All Students'
  userEmail: string; // Referrer email
  userReferralCode?: string; // Referrer referral code
  courseId: string; // Specific course ID or 'global'
  courseTitle: string; // Specific course title or 'All Courses (Global)'
  // Commission settings (Independent)
  commissionType?: CommissionInputType; // 'percentage' | 'fixed'
  commissionValue?: number; // Entered number value
  fixedCommissionAmount: number; // BDT amount (৳) - kept for 100% backward compatibility
  commissionRate?: number; // Percentage if percentage type
  // Discount settings (Independent)
  discountType?: CommissionInputType; // 'percentage' | 'fixed'
  discountValue?: number; // Entered number value
  studentDiscountAmount?: number; // BDT amount if fixed
  studentDiscountRate?: number; // Percentage if percentage type
  enabled: boolean;
  createdAt: string;
  createdBy?: string;
  updatedAt?: string;
}

export interface ReferralRecord {
  id: string;
  referralId: string;
  referrerId: string; // UID of referrer student
  referrerCode: string; // e.g. "RAUF123"
  referrerName?: string;
  referrerEmail?: string;
  referredUserId: string; // UID of new student who purchased
  referredUserName: string;
  referredUserEmail: string;
  referredUserAccountNumber?: string;
  orderId: string; // Course access / sale record ID
  courseId: string;
  courseTitle: string;
  coursePrice: number; // Verified amount paid (after discount)
  originalCoursePrice?: number; // Snapshot of original course price before discount
  commissionType?: 'percentage' | 'fixed'; // Type of commission applied
  commissionValue?: number; // Snapshot of configured commission value
  commissionRate: number; // Snapshot of applied referrer commission rate (e.g. 10%)
  fixedCommissionAmount?: number; // Snapshot of fixed commission amount if fixed rule applied
  discountType?: 'percentage' | 'fixed'; // Type of student discount applied
  discountValue?: number; // Snapshot of configured discount value
  fixedDiscountAmount?: number; // Snapshot of fixed student discount amount if applied
  studentDiscountRate?: number; // Snapshot of applied student referral discount rate (e.g. 7%)
  discountRate?: number; // Snapshot alias for applied student discount rate (e.g. 7%)
  discountAmount?: number; // Snapshot of student discount amount in BDT (৳)
  commissionAmount: number; // Calculated referrer commission in BDT (৳)
  adminCommissionType?: 'percentage' | 'fixed'; // Type of admin commission applied
  adminCommissionRate?: number; // Snapshot of applied admin referral commission rate (e.g. 3%)
  adminCommissionAmount?: number; // Calculated admin commission in BDT (৳)
  adminId?: string; // Admin whose settings were applied
  status: ReferralCommissionStatus;
  createdAt: string;
  completedAt?: string;
  reversedAt?: string;
  reversedBy?: string;
  reverseReason?: string;
}

export type WalletTransactionType = 'credit' | 'debit' | 'pending' | 'reversal';
export type WalletTransactionStatus = 'available' | 'pending' | 'completed' | 'paid' | 'approved' | 'reversed' | 'cancelled' | 'rejected';
export type WalletTransactionSource = 'referral_commission' | 'withdrawal' | 'reversal' | 'adjustment';

export interface WalletTransaction {
  id: string;
  transactionId: string;
  userId: string; // Student UID
  type: WalletTransactionType;
  amount: number; // In BDT (৳)
  status: WalletTransactionStatus;
  source: WalletTransactionSource;
  orderId?: string;
  referralId?: string;
  withdrawalId?: string;
  description: string;
  descriptionBn?: string;
  createdAt: string;
}

export type WithdrawalStatus = 'pending' | 'approved' | 'paid' | 'rejected' | 'cancelled';

export interface WithdrawalRequest {
  id: string;
  withdrawalId: string;
  userId: string; // Student UID
  userName: string;
  userEmail: string;
  userAccountNumber: string;
  accountNumber?: string;
  user?: any;
  requestDate?: string;
  amount: number; // In BDT (৳)
  bkashNumber: string; // e.g. 017XXXXXXXX
  status: WithdrawalStatus;
  createdAt: string;
  processedAt?: string;
  processedBy?: string;
  adminNote?: string;
  transactionId?: string; // Associated debit wallet transaction ID
}

export interface StudentWalletSummary {
  availableBalance: number;
  pendingBalance: number;
  totalEarned: number;
  totalWithdrawn: number;
}

// ---------------- QUIZ SYSTEM TYPES (STEP 1 FOUNDATION) ----------------

/**
 * QuizQuestion Data Model: Linked to Course -> Subject -> Chapter hierarchy
 * lectureId is optional for backwards compatibility with legacy lecture quizzes
 */
export interface QuizQuestion {
  id: string;
  questionId: string; // Unique question ID
  externalQuestionId?: string; // Optional external JSON ID (e.g., "Q001")
  courseId: string;
  subjectId: string;
  chapterId: string; // Chapter ID to which this quiz question belongs
  lectureId?: string; // Optional legacy / lecture-level link
  question: string;
  options: string[];
  /** Optional image attached to the question stem */
  imageUrl?: string;
  questionImageUrl?: string;
  /** Optional images aligned to each option index */
  optionImages?: Array<string | null>;
  correctAnswer: number | null; // 0-based index (0..3) or null when source lacks answer key
  answerMissing?: boolean; // True when correctAnswer is null and awaits admin completion
  explanation: string; // Solution and explanation for the question (may be empty "")
  board?: string; // Optional Exam Board metadata
  year?: string; // Optional Exam Year metadata
  importance?: string; // Optional Importance level
  globalSubjectId?: string; // Linked Central Global Subject ID
  globalChapterId?: string; // Linked Central Global Chapter ID
  slideUrl?: string; // Slide URL source
  contentHash?: string; // Content hash of analyzed slide
  source?: string; // Source metadata (e.g. 'json_import', 'manual', 'ai_question_converter')
  status?: 'active' | 'inactive';
  isActive?: boolean;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
}

export interface ChapterQuizSettings {
  id: string;
  courseId: string;
  subjectId: string;
  chapterId: string;
  status: 'active' | 'inactive';
  isAvailable: boolean;
  timeLimitMinutes?: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface QuizQuestionValidationResult {
  isValid: boolean;
  error?: string;
}

// ---------------- CENTRAL MCQ BANK SYSTEM TYPES (STEP 02) ----------------

export interface McqSubject {
  id: string;
  name: string;
  normalizedName: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface McqChapter {
  id: string;
  subjectId: string;
  name: string;
  normalizedName: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CentralMcqQuestion {
  id: string;
  questionId: string;
  globalSubjectId: string;
  globalChapterId: string;
  question: string;
  options: string[];
  correctAnswer: number; // 0-based index of correct option
  explanation: string;
  board?: string;
  year?: string;
  importance?: string;
  source?: string;
  importId?: string;
  contentHash: string; // deterministic hash for duplicate detection
  courseId?: string;
  lectureId?: string;
  slideSourceKey?: string;
  slideUrl?: string;
  status?: 'active' | 'inactive';
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
}

export interface McqImportHistory {
  id: string;
  filename: string;
  importedAt: string;
  adminId: string;
  adminEmail?: string;
  totalCount: number;
  insertedCount: number;
  duplicateCount: number;
  rejectedCount: number;
  failedCount: number;
  status: 'success' | 'partial' | 'failed';
  errors?: string[];
}

export interface CourseMcqLink {
  id: string;
  courseId: string;
  courseSubjectId: string;
  courseChapterId: string;
  globalSubjectId: string;
  globalChapterId: string;
  status: 'active' | 'inactive';
  createdAt: string;
  updatedAt?: string;
}

export interface McqImportResult {
  success: boolean;
  importId: string;
  totalCount: number;
  insertedCount: number;
  duplicateCount: number;
  rejectedCount: number;
  failedCount: number;
  errors: string[];
  affectedChapterIds?: string[];
}

export interface McqImportPreviewIssue {
  itemNumber: number;
  status: 'duplicate' | 'invalid' | 'unmapped';
  reason: string;
  questionPreview?: string;
  chapterRef?: string;
}

export interface McqImportPreviewResult {
  totalCount: number;
  validCount: number;
  duplicateCount: number;
  invalidCount: number;
  unmappedCount: number;
  issues: McqImportPreviewIssue[];
  sampleQuestions: Array<{
    question: string;
    subjectId: string;
    subjectName: string;
    chapterId: string;
    chapterName: string;
    board?: string;
    year?: string;
    importance?: string;
  }>;
  detectedSubjects: Array<{
    subjectId: string;
    subjectName: string;
    count: number;
  }>;
}

export type AiMcqJobStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'completed_with_warnings'
  | 'failed'
  | 'paused_quota'
  | 'needs_admin_action';

export type AiMcqSourceType =
  | 'google_slides'
  | 'google_docs'
  | 'google_drive_pdf'
  | 'google_drive_image'
  | 'google_drive_file';

export type AiMcqTriggerMode = 'auto_backfill' | 'auto_lecture' | 'manual';

export type GeminiQuotaStatus =
  | 'AVAILABLE'
  | 'NEAR_LIMIT'
  | 'QUOTA_EXCEEDED'
  | 'WAITING_FOR_RESET'
  | 'CONNECTION_ERROR'
  | 'UNKNOWN';

export type GeminiErrorCategory =
  | 'RATE_LIMIT_RPM'
  | 'RATE_LIMIT_TPM'
  | 'QUOTA_EXHAUSTED_DAILY'
  | 'SERVICE_OVERLOAD'
  | 'INVALID_API_KEY'
  | 'PERMISSION_DENIED_OR_BILLING'
  | 'UNKNOWN';

export interface GeminiQuotaMonitorState {
  connectionStatus: 'connected' | 'error' | 'untested';
  selectedModel: string;
  quotaStatus: GeminiQuotaStatus;
  requestsUsedToday: number;
  requestsUsedTotal: number;
  requestsRemaining: number | null;
  requestsRemainingNote: string;
  rpmLimit: number;
  rpdLimit: number;
  currentRpmUsed: number;
  tokensUsedToday: number;
  retryDelaySeconds: number | null;
  estimatedResetTimestamp: string | null;
  estimatedResetFormattedBd: string | null;
  resetTimeNote: string;
  lastSuccessfulRequestAt: string | null;
  lastQuotaErrorAt: string | null;
  lastErrorMessage: string | null;
  lastErrorCode: string | null;
  lastErrorCategory: GeminiErrorCategory | null;
  pendingJobsCount: number;
  pausedJobsCount: number;
  activeJobsCount: number;
  updatedAt: string;
}

export interface GeminiQuotaHistoryItem {
  id: string;
  timestamp: string;
  geminiModel: string;
  errorCategory: GeminiErrorCategory;
  httpStatus: number;
  retryDelaySeconds: number | null;
  providerResetTimestamp: string | null;
  jobId?: string;
  chapterId?: string;
  resumeTimestamp?: string | null;
  finalJobStatus?: string;
  message: string;
  createdAt: string;
}

export interface AiMcqGenerationJob {
  id: string;
  jobId: string;
  sourceUrl: string;
  sourceType: AiMcqSourceType;
  sourceFileId: string;
  sourceFileName: string;
  globalSubjectId: string;
  globalSubjectName?: string;
  globalChapterId: string;
  globalChapterName?: string;
  courseId?: string;
  courseSubjectId?: string;
  courseChapterId?: string;
  lectureId?: string;
  lectureTitle?: string;
  slideSourceKey?: string;
  triggerMode?: AiMcqTriggerMode;
  board?: string;
  year?: string;
  importance?: string;
  targetCount: number;
  status: AiMcqJobStatus;
  generatedCount: number;
  savedCount: number;
  duplicateCount: number;
  rejectedCount: number;
  warnings?: string[];
  errorDetails?: string;
  errorCode?: string;
  importId?: string;
  sourceContentHash?: string;
  retryCount?: number;
  quotaResetAt?: string;
  quotaPauseReason?: string;
  pausedAt?: string;
  resumeAt?: string;
  currentPass?: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  createdBy: string;
  createdByUid?: string;
}

export type ChapterMcqTargetStatus =
  | 'NOT_STARTED'
  | 'PROCESSING'
  | 'TARGET_REACHED'
  | 'INSUFFICIENT_SOURCE_CONTENT'
  | 'WAITING_FOR_NEW_SLIDES'
  | 'FAILED';

export interface ChapterMcqTargetRecord {
  id: string; // globalChapterId
  globalSubjectId: string;
  globalSubjectName: string;
  globalChapterId: string;
  globalChapterName: string;
  targetCount: number;
  totalUniqueCount: number;
  jsonCount: number;
  aiCount: number;
  remainingCount: number;
  status: ChapterMcqTargetStatus;
  discoveredLectureCount: number;
  processedSlideCount: number;
  pendingSlideCount: number;
  failedJobCount: number;
  discoveredSlideKeys?: string[];
  exhaustedSlideKeys?: string[];
  lastUpdatedAt: string;
  lastError?: string;
}

export type McqAutoBackfillStatus =
  | 'idle'
  | 'scanning'
  | 'completed'
  | 'paused'
  | 'failed';

export interface McqAutoBackfillState {
  id: 'global';
  status: McqAutoBackfillStatus;
  totalCourses: number;
  scannedCourses: number;
  totalLectures: number;
  eligibleSlidesFound: number;
  jobsCreated: number;
  skippedCompletedChapters: number;
  skippedAlreadyProcessedSlides: number;
  lastScanStartedAt?: string;
  lastScanCompletedAt?: string;
  lastError?: string;
  updatedAt: string;
}

/**
 * QuizStartConfig Data Model: Prepared in STEP 5 to configure a student quiz attempt
 */
export interface QuizStartConfig {
  courseId: string;
  subjectId: string;
  chapterId?: string | null;
  lectureId?: string | null;
  courseTitle: string;
  subjectTitle: string;
  chapterTitle?: string | null;
  lectureTitle?: string | null;
  totalAvailableQuestions: number;
  selectedQuestionCount: number;
  selectedTimeMinutes: number;
  mode?: 'exam' | 'practice';
  boardFilter?: string;
  yearFilter?: string;
  createdAt: string;
}

/**
 * QuizAttempt Data Model: Finalized in STEP 6 upon submission for STEP 7 result & analytics processing
 */
export interface QuizAttempt {
  id: string;
  attemptId: string;
  studentId: string;
  studentName?: string;
  studentEmail?: string;
  courseId: string;
  subjectId: string;
  chapterId?: string | null;
  lectureId?: string | null;
  courseTitle?: string;
  subjectTitle?: string;
  chapterTitle?: string | null;
  lectureTitle?: string | null;
  questionIds: string[];
  selectedAnswers: Record<string, number | null>; // Map questionId -> option index (or null if skipped)
  questions: QuizQuestion[]; // Ordered list of questions included in this attempt
  answeredCount: number;
  skippedCount: number;
  startedAt: string; // ISO string
  submittedAt: string; // ISO string
  timeLimitSeconds: number;
  timeTakenSeconds: number;
  status: 'completed' | 'auto_submitted';
}

export interface StudentProgressItem {
  id: string; // Deterministic ID: class_courseId_chapterId_classId or slide_...
  studentId: string;
  courseId: string;
  chapterId: string;
  classId: string;
  slideId?: string;
  type: 'class' | 'slide';
  isCompleted: boolean;
  completedAt: string | null;
  updatedAt?: any;
}

export type DeviceType = 'android' | 'ios' | 'windows' | 'macos' | 'linux' | 'web' | 'unknown';
export type SessionStatus = 'active' | 'revoked' | 'expired';

export interface UserSession {
  id: string;
  userId: string;
  deviceId?: string;
  deviceName?: string;
  deviceType?: DeviceType;
  platform: DeviceType;
  os?: string;
  browser?: string;
  appVersion?: string;
  deviceInfo: string;
  userAgent?: string;
  ipAddress?: string;
  isActive: boolean;
  status?: SessionStatus;
  createdAt: string;
  lastActiveAt: string;
  revokedAt?: string | null;
  revokedReason?: string | null;
  revokedBy?: string | null;
  isCurrent?: boolean;
}

export interface ComboCourse {
  id: string;
  name: string;
  description: string;
  thumbnailUrl: string;
  courseIds: string[];
  originalTotalPrice: number;
  sellingPrice: number;
  discountAmount: number;
  discountPercentage: number;
  isActive: boolean;
  isFeatured: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
}

export interface ComboEnrollment {
  id: string;
  studentUid: string;
  comboId: string;
  comboName?: string;
  purchasedCourseIds: string[];
  originalTotalPrice?: number;
  purchasePrice: number;
  purchaseStatus: 'active' | 'pending' | 'refunded';
  enrolledAt: string;
  paymentReference?: string;
  grantedBy?: string;
}

export * from './ebook';

// ---------------- PHASE 1: OMR EXAM ADMIN & SSC SUBJECT CODE LIBRARY ----------------

export type OmrSetCode = 'A' | 'B' | 'C' | 'D';

export interface SscSubjectCode {
  id: string;
  subjectName: string;
  subjectNameBn?: string;
  subjectCode: string;
  educationLevel: string;
  groupName?: string;
  isOptional: boolean;
  isActive: boolean;
  isVerifiedDefault?: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  updatedBy?: string;
}

export interface OmrQuestionSetAnswerEntry {
  position: number;
  questionId: string;
  externalQuestionId?: string;
  correctAnswer: OmrSetCode;
}

export interface OmrQuestionSet {
  setCode: OmrSetCode;
  setLabel: string;
  questionIds: string[];
  answerMap: Record<string, OmrQuestionSetAnswerEntry>;
  questionOrderMap: Record<string, number>;
}

export type OmrExamStatus = 'draft' | 'published';

export interface OmrExam {
  id: string;
  examName: string;
  courseId: string;
  courseTitle: string;
  subjectId: string;
  subjectTitle: string;
  subjectCodeId?: string | null;
  subjectCode: string;
  chapterId: string;
  chapterTitle: string;
  lectureIds: string[];
  lectureTitles: string[];
  questionIds: string[];
  totalQuestions: number;
  marksPerQuestion: number;
  negativeMarking: number;
  totalMarks: number;
  durationMinutes: number;
  startDateTime: string;
  endDateTime: string;
  onlineExamEnabled: boolean;
  omrExamEnabled: boolean;
  omrPdfUrl?: string | null;
  status: OmrExamStatus;
  setsLocked: boolean;
  hasStartedStudents: boolean;
  setsGeneratedAt: string;
  questionSets: {
    A: OmrQuestionSet;
    B: OmrQuestionSet;
    C: OmrQuestionSet;
    D: OmrQuestionSet;
  };
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy?: string;
}

// ---------------- COURSE EXPERIENCE, SUBJECT COLORS & CHAPTER EXAM SYSTEM ----------------

export type SubjectColorKey =
  | 'physics'
  | 'chemistry'
  | 'math'
  | 'higher-math'
  | 'biology'
  | 'english'
  | 'bangla'
  | 'ict'
  | 'amber'
  | 'teal'
  | 'violet'
  | 'blue'
  | 'emerald'
  | 'indigo'
  | 'rose'
  | 'cyan';

export interface CourseOfficialGroup {
  name: string;
  platform: string;
  url: string;
  description?: string;
  isVisible: boolean;
  updatedAt?: string;
}

export interface CourseOfficialChannel {
  title: string;
  platform: string;
  url: string;
  description?: string;
  isVisible: boolean;
  updatedAt?: string;
}

export interface CourseAnnouncement {
  id: string;
  courseId: string;
  title: string;
  message: string;
  attachmentUrl?: string | null;
  publishedAt: string;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy?: string;
}

export type ExamAttemptType = 'official' | 'practice';
export type ExamSubmissionMode = 'online' | 'omr_digital';
export type ExamAttemptModeCode = 'OMR' | 'ONLINE';

export interface StudentExamSummary {
  id: string;
  examName: string;
  courseId: string;
  courseTitle: string;
  subjectId: string;
  subjectTitle: string;
  subjectCodeId?: string | null;
  subjectCode: string;
  chapterId: string;
  chapterTitle: string;
  lectureIds: string[];
  lectureTitles: string[];
  totalQuestions: number;
  marksPerQuestion: number;
  negativeMarking: number;
  totalMarks: number;
  durationMinutes: number;
  startDateTime: string;
  endDateTime: string;
  onlineExamEnabled: boolean;
  omrExamEnabled: boolean;
  omrPdfUrl?: string | null;
  status: OmrExamStatus;
  setsLocked: boolean;
  hasStartedStudents: boolean;
  setsGeneratedAt: string;
  questionIds?: string[];
  setLabels?: Record<OmrSetCode, string>;
  /** Student-safe question snapshots (never includes correctAnswer or explanation) for 0-extra-read rendering */
  publicQuestions?: Array<{
    id: string;
    question: string;
    options: string[];
    imageUrl?: string;
    optionImages?: Array<string | null>;
  }>;
  /** Populated only by server when exam has ended (never leaked early) */
  questionSets?: OmrExam['questionSets'];
}

export interface ExamAttemptRecord {
  id: string;
  examId: string;
  courseId: string;
  subjectId: string;
  chapterId: string;
  studentUid: string;
  studentName: string;
  studentAccountNumber?: string;
  studentRegistrationNumber?: string;
  studentAvatarUrl?: string;
  attemptType: ExamAttemptType;
  mode: ExamSubmissionMode;
  /** Canonical examination mode code: strictly 'OMR' or 'ONLINE' */
  attemptMode?: ExamAttemptModeCode;
  isLateSubmission?: boolean;
  leaderboardEligible?: boolean;
  setCode: OmrSetCode;
  status: 'in_progress' | 'submitted';
  selectedAnswers: Record<string, number | string | null>;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  obtainedMarks: number;
  negativeDeduction: number;
  totalMarks: number;
  totalQuestions: number;
  percentage: number;
  timeTakenSeconds: number;
  startedAt: string;
  submittedAt?: string | null;
  deadlineAt?: string | null;
  updatedAt: string;
  /** Optional idempotency token preventing duplicate practice docs on retries */
  clientSubmissionId?: string;
  /** OMR one-time-entry lock metadata (enforced server-side & in Firestore rules) */
  omrEnteredAt?: string;
  omrExitedAt?: string | null;
  omrLocked?: boolean;
  omrHasSavedAnswers?: boolean;
  omrExitReason?: 'submitted' | 'exit_with_answers' | 'exit_no_answers' | 'reentry_blocked';
  /** Raw marks obtained before negative marking deduction */
  rawObtainedMarks?: number;
  questionResults?: Array<{
    questionId: string;
    position: number;
    question: string;
    options: string[];
    selectedAnswer: number | string | null;
    correctAnswer: number | string;
    isCorrect: boolean;
    isSkipped: boolean;
    explanation?: string;
  }>;
}

export interface ExamLeaderboardEntry {
  studentUid: string;
  studentName: string;
  studentAccountNumber: string;
  avatarUrl: string;
  examId: string;
  courseId: string;
  obtainedMarks: number;
  totalMarks: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  percentage: number;
  timeTakenSeconds: number;
  submittedAt: string;
  rank?: number;
}
