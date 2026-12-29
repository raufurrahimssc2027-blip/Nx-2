export type HomepageSectionType =
  | 'hero_section'
  | 'featured_slider'
  | 'moving_subject_bar'
  | 'class_6'
  | 'class_7'
  | 'class_8'
  | 'class_9'
  | 'class_10'
  | 'ssc_27'
  | 'ssc_28'
  | 'hsc_27'
  | 'hsc_28'
  | 'course_open_demo'
  | 'popular_courses'
  | 'browse_all_courses'
  | 'live_recorded_classes'
  | 'practice_sheets'
  | 'regular_exam_quiz'
  | 'student_reviews'
  | 'app_promotion'
  | 'support_contact'
  | 'faq_section'
  | 'footer_section'
  // Backward compatibility aliases
  | 'hero_banner'
  | 'announcement'
  | 'featured_courses'
  | 'learning_hub'
  | 'course_categories'
  | 'platforms_section'
  | 'mcq_quick_access'
  | 'student_statistics';

export interface CourseSectionMeta {
  id: string; // 'class_6', 'class_7', 'class_8', 'class_9', 'class_10', 'ssc_27', 'ssc_28', 'hsc_27', 'hsc_28'
  labelEn: string;
  labelBn: string;
  num: string;
  color: 'emerald' | 'teal' | 'cyan' | 'sky' | 'blue' | 'indigo' | 'violet' | 'purple';
  bgGradient: string;
  borderColor: string;
}

export const AVAILABLE_COURSE_SECTIONS: CourseSectionMeta[] = [
  { id: 'class_6', labelEn: 'Class 6', labelBn: '৬ষ্ঠ শ্রেণি', num: '6', color: 'emerald', bgGradient: 'from-emerald-950/40 to-slate-900/80', borderColor: 'border-emerald-500/30' },
  { id: 'class_7', labelEn: 'Class 7', labelBn: '৭ম শ্রেণি', num: '7', color: 'teal', bgGradient: 'from-teal-950/40 to-slate-900/80', borderColor: 'border-teal-500/30' },
  { id: 'class_8', labelEn: 'Class 8', labelBn: '৮ম শ্রেণি', num: '8', color: 'cyan', bgGradient: 'from-cyan-950/40 to-slate-900/80', borderColor: 'border-cyan-500/30' },
  { id: 'class_9', labelEn: 'Class 9', labelBn: '৯ম শ্রেণি', num: '9', color: 'sky', bgGradient: 'from-sky-950/40 to-slate-900/80', borderColor: 'border-sky-500/30' },
  { id: 'class_10', labelEn: 'Class 10', labelBn: '১০ম শ্রেণি', num: '10', color: 'blue', bgGradient: 'from-blue-950/40 to-slate-900/80', borderColor: 'border-blue-500/30' },
  { id: 'ssc_27', labelEn: 'SSC 27', labelBn: 'এসএসসি ২৭', num: '27', color: 'blue', bgGradient: 'from-blue-950/40 to-slate-900/80', borderColor: 'border-blue-500/30' },
  { id: 'ssc_28', labelEn: 'SSC 28', labelBn: 'এসএসসি ২৮', num: '28', color: 'indigo', bgGradient: 'from-indigo-950/40 to-slate-900/80', borderColor: 'border-indigo-500/30' },
  { id: 'hsc_27', labelEn: 'HSC 27', labelBn: 'এইচএসসি ২৭', num: '27', color: 'violet', bgGradient: 'from-violet-950/40 to-slate-900/80', borderColor: 'border-violet-500/30' },
  { id: 'hsc_28', labelEn: 'HSC 28', labelBn: 'এইচএসসি ২৮', num: '28', color: 'purple', bgGradient: 'from-purple-950/40 to-slate-900/80', borderColor: 'border-purple-500/30' },
];

export interface HomepageSection {
  id: string;
  type: HomepageSectionType;
  title: string;
  titleBn?: string;
  isVisible: boolean;
  displayOrder: number;
  config?: Record<string, any>;
  createdAt?: string;
  updatedAt?: string;
}

export interface HomepageBanner {
  id: string;
  title: string;
  titleBn?: string;
  subtitle?: string;
  subtitleBn?: string;
  imageUrl: string;
  linkUrl?: string;
  actionText?: string;
  actionTextBn?: string;
  isVisible: boolean;
  displayOrder: number;
  startDate?: string | null;
  endDate?: string | null;
  createdAt?: string;
}

export interface HomepageAnnouncement {
  id: string;
  message: string;
  messageBn?: string;
  linkUrl?: string;
  linkText?: string;
  linkTextBn?: string;
  type: 'info' | 'warning' | 'success' | 'urgent';
  isVisible: boolean;
  displayOrder: number;
  createdAt?: string;
}

export type HomepagePublishingState = 'published' | 'draft' | 'scheduled';

export interface HomepageConfiguration {
  id: string; // 'homepage_config'
  publishingState: HomepagePublishingState;
  sections: HomepageSection[];
  banners: HomepageBanner[];
  announcements: HomepageAnnouncement[];
  updatedAt: string;
  updatedBy?: string;
  version: number;
}

export const CANONICAL_HOMEPAGE_SECTION_ORDER: HomepageSectionType[] = [
  'hero_section',
  'featured_slider',
  'course_open_demo',
  'course_categories',
  'platforms_section',
  'popular_courses',
  'live_recorded_classes',
  'practice_sheets',
  'regular_exam_quiz',
  'student_reviews',
  'app_promotion',
  'support_contact',
  'faq_section',
  'footer_section',
];

export const DEFAULT_HOMEPAGE_SECTIONS: HomepageSection[] = [
  { id: 'sec_hero', type: 'hero_section', title: 'Hi Card & Structured Learning', titleBn: 'শুভ সকাল ও গোছানো পড়াশোনা', isVisible: true, displayOrder: 1 },
  { id: 'sec_featured_slider', type: 'featured_slider', title: 'Hero Featured Course Card', titleBn: 'ফিচার্ড কোর্স স্লাইডার', isVisible: true, displayOrder: 2 },
  { id: 'sec_course_open_demo', type: 'course_open_demo', title: 'Course Open & Demo Section', titleBn: 'কোর্স ও ডেমো ক্লাস', isVisible: true, displayOrder: 3 },
  { id: 'sec_course_categories', type: 'course_categories', title: 'Class & Batch Categories', titleBn: 'শুরু করো তোমার গতিতে', isVisible: true, displayOrder: 4 },
  { id: 'sec_platforms', type: 'platforms_section', title: 'Learning Platforms', titleBn: 'প্ল্যাটফর্মসমূহ', isVisible: true, displayOrder: 5 },
  { id: 'sec_popular', type: 'popular_courses', title: 'Most Popular Courses', titleBn: 'জনপ্রিয় কোর্সসমূহ', isVisible: true, displayOrder: 6 },
  { id: 'sec_live_recorded', type: 'live_recorded_classes', title: 'Learn in Live', titleBn: 'লাইভ ও রেকর্ডেড ক্লাস', isVisible: true, displayOrder: 7 },
  { id: 'sec_practice', type: 'practice_sheets', title: 'Practice Sheet', titleBn: 'প্র্যাকটিস শীট', isVisible: true, displayOrder: 8 },
  { id: 'sec_quiz', type: 'regular_exam_quiz', title: 'Quiz Section', titleBn: 'নিয়মিত পরীক্ষা ও কুইজ', isVisible: true, displayOrder: 9 },
  { id: 'sec_reviews', type: 'student_reviews', title: 'Student Reviews', titleBn: 'শিক্ষার্থীদের প্রতিক্রিয়া', isVisible: true, displayOrder: 10 },
  { id: 'sec_app_promo', type: 'app_promotion', title: 'App Download Section', titleBn: 'মোবাইল অ্যাপ', isVisible: true, displayOrder: 11 },
  { id: 'sec_support', type: 'support_contact', title: 'Support & Contact', titleBn: 'সাপোর্ট ও যোগাযোগ', isVisible: true, displayOrder: 12 },
  { id: 'sec_faq', type: 'faq_section', title: 'FAQ', titleBn: 'সাধারণ প্রশ্নোত্তর (FAQ)', isVisible: true, displayOrder: 13 },
  { id: 'sec_footer', type: 'footer_section', title: 'Footer', titleBn: 'ফুটার', isVisible: true, displayOrder: 14 },
];

export const DEFAULT_HOMEPAGE_CONFIG: HomepageConfiguration = {
  id: 'homepage_config',
  publishingState: 'published',
  sections: DEFAULT_HOMEPAGE_SECTIONS,
  banners: [],
  announcements: [],
  updatedAt: new Date().toISOString(),
  version: 1,
};
