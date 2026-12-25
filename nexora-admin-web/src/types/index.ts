export type Language = 'bn' | 'en';
export type ThemeMode = 'light' | 'dark' | 'system';

export type NavigationTab = 'home' | 'courses' | 'learn' | 'quiz' | 'performance' | 'account';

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
  | 'daily_streak';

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

export interface UserProfile {
  id: string;
  uid?: string;
  aliasUids?: string[];
  emailVerified?: boolean;
  authProviders?: string[];
  role: 'student' | 'admin' | 'super_admin';
  adminRole?: AdminRole;
  accountNumber: string; // E.g. 'NX-000001' (Uneditable)
  name: string;
  nameSource?: 'custom' | 'google' | 'placeholder';
  email: string;
  avatarUrl: string;
  photoURL?: string;
  phone?: string;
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
  // Maximum 1 Slide per Class / Lecture
  slide?: ClassSlide | null;
  // Array alias for backwards compatibility
  slides?: ClassSlide[];
  // Multiple general learning resources
  resources?: CourseResource[];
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
  sortOrder?: number;
  isActive?: boolean;
}

export interface CourseCategory {
  id: string;
  name?: string;
  slug: string;
  nameEn: string;
  nameBn: string;
  hasDivisions?: boolean;
  divisions?: Array<CourseDivision | string>;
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

export interface Course {
  id: string;
  title: string;
  titleBn: string;
  shortDescription: string;
  shortDescriptionBn: string;
  description: string;
  descriptionBn: string;
  thumbnail: string;
  price: number;
  discountPrice?: number;
  currency: string;
  courseType?: AcademicCourseType;
  categoryId?: string | null;
  categoryName?: string | null;
  divisionId?: string | null;
  divisionName?: string | null;
  libraryId?: string | null;
  category: string;
  categoryLabelBn: string;
  categoryLabelEn: string;
  status: CourseStatus;
  isFeatured: boolean;
  featuredOrder?: number;
  isPopular: boolean;
  isRecentlyAdded: boolean;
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
  isDemo?: boolean;
  // Course-specific referral policy
  referralEnabled?: boolean;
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
  confirmedByName?: string | null;
  rejectedAt?: string | null;
  rejectedBy?: string | null;
  rejectReason?: string | null;
  notes?: string;
}

export interface EnrollmentContactSettings {
  id?: string;
  telegramUsername: string; // e.g. "RaufurRahim"
  telegramDisplayName?: string; // e.g. "Nexora Education Admin"
  whatsappNumber: string; // e.g. "+8801306556832" or "8801306556832"
  whatsappDisplayName: string; // e.g. "Nexora Education" (shown to students on enrollment page, hiding phone number)
  appDownloadDriveUrl?: string;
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
  courseId: string;
  subjectId: string;
  chapterId: string; // Chapter ID to which this quiz question belongs
  lectureId?: string; // Optional legacy link
  question: string;
  options: string[];
  correctAnswer: number; // 0-based index of the correct option
  explanation: string; // Solution and explanation for the question
  slideUrl?: string; // Slide URL source
  contentHash?: string; // Content hash of analyzed slide
  source?: string; // Source metadata (e.g. 'json_import', 'manual', 'Gemini AI')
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
