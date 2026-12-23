import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import { Course, Subject, Chapter, ClassItem, ClassSource, ClassSlide, SourceType, CourseRoutine, CommissionInputType, LectureType } from '../../types';
import { buildSafeCourse, buildSafeSubject, buildSafeChapter, buildSafeClassItem, sanitizeFirestoreData, getDefaultSlideTitleForIcon, SLIDE_ICON_DEFAULT_LABELS } from '../../lib/firestoreUtils';
import { formatGoogleDriveImageUrl, isGoogleDriveUrl, DEFAULT_COURSE_THUMBNAIL } from '../../lib/mediaUtils';
import { extractYouTubeVideoId } from '../../lib/youtubeLiveUtils';
import { sendNewClassNotification } from '../../lib/notificationService';
import { CourseRoutineModal } from '../../components/routine/CourseRoutineModal';
import { AdminAiQuizModal } from '../../components/admin/AdminAiQuizModal';
import { AdminQuizManagerModal } from '../../components/admin/AdminQuizManagerModal';
import { AdminSubjectReorderModal } from '../../components/admin/AdminSubjectReorderModal';
import { ChapterLibraryManager } from '../../components/admin/ChapterLibraryManager';
import { CourseFormChapterSelector } from '../../components/admin/CourseFormChapterSelector';
import { CourseSubjectSelector } from '../../components/admin/CourseSubjectSelector';
import { LectureMultiSelectorPanel } from '../../components/admin/LectureMultiSelectorPanel';
import { DraftCourseChapterItem, mergeDraftChaptersIntoCourseSubjects, isChapterTitleInCourseSubject } from '../../lib/courseChapterMerger';
import {
  DraftCourseSubjectItem,
  DraftLectureSelectionItem,
  isLectureDuplicateInChapter,
  isSubjectTitleInCourse,
  mergeDraftSubjectsIntoCourseSubjects,
} from '../../lib/courseHierarchyLibrary';
import { isLectureItemFullLecture } from '../../lib/smartCourseUploadPlanner';
import {
  triggerAutomaticLectureQuizGeneration,
  getLectureQuizStatus,
  subscribeToLectureQuizStatus,
  syncLectureQuizStatus,
  extractLectureSlideLink,
  LectureQuizStatus,
} from '../../lib/quizAiService';
import {
  Plus,
  Check,
  Edit2,
  Trash2,
  BookOpen,
  Presentation,
  Folder,
  FileCode,
  Send,
  FolderPlus,
  FilePlus,
  Video,
  FileText,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  XCircle,
  Save,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Shield,
  Layers,
  Sparkles,
  PlayCircle,
  Clock,
  HelpCircle,
  User,
  Users,
  Radio,
  Calendar,
  Loader2,
  RefreshCw,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  GripVertical,
  Globe,
  Link as LinkIcon,
  MessageSquare,
  Megaphone,
  Eye,
  EyeOff,
  CheckSquare,
  Award,
  Library,
} from 'lucide-react';
import { CourseResource } from '../../types';

const RESOURCE_ICONS = [
  { name: 'Link', label: 'Link' },
  { name: 'Globe', label: 'Globe' },
  { name: 'Message', label: 'Message' },
  { name: 'Megaphone', label: 'Announcement' },
  { name: 'File', label: 'Document' },
  { name: 'Book', label: 'Book' },
  { name: 'Play', label: 'Play' },
  { name: 'Group', label: 'Group' },
  { name: 'External', label: 'External' },
  { name: 'Send', label: 'Telegram' },
];

const RESOURCE_ICON_MAP: Record<string, any> = {
  Link: LinkIcon,
  Globe: Globe,
  Message: MessageSquare,
  Megaphone: Megaphone,
  File: FileText,
  Book: BookOpen,
  Play: PlayCircle,
  Group: Users,
  External: ExternalLink,
  Send: Send,
};

const SLIDE_CUSTOM_ICONS = [
  { name: 'FileText', label: SLIDE_ICON_DEFAULT_LABELS.FileText, icon: FileText },
  { name: 'CheckSquare', label: SLIDE_ICON_DEFAULT_LABELS.CheckSquare, icon: CheckSquare },
  { name: 'HelpCircle', label: SLIDE_ICON_DEFAULT_LABELS.HelpCircle, icon: HelpCircle },
  { name: 'Award', label: SLIDE_ICON_DEFAULT_LABELS.Award, icon: Award },
  { name: 'BookOpen', label: SLIDE_ICON_DEFAULT_LABELS.BookOpen, icon: BookOpen },
  { name: 'Presentation', label: SLIDE_ICON_DEFAULT_LABELS.Presentation, icon: Presentation },
  { name: 'FileCode', label: SLIDE_ICON_DEFAULT_LABELS.FileCode, icon: FileCode },
  { name: 'Sparkles', label: SLIDE_ICON_DEFAULT_LABELS.Sparkles, icon: Sparkles },
  { name: 'Folder', label: SLIDE_ICON_DEFAULT_LABELS.Folder, icon: Folder },
  { name: 'Globe', label: SLIDE_ICON_DEFAULT_LABELS.Globe, icon: Globe },
];

const getSlideIconComponent = (iconName?: string) => {
  switch (iconName) {
    case 'CheckSquare': return CheckSquare;
    case 'HelpCircle': return HelpCircle;
    case 'Award': return Award;
    case 'BookOpen': return BookOpen;
    case 'Presentation': return Presentation;
    case 'FileCode': return FileCode;
    case 'Sparkles': return Sparkles;
    case 'Folder': return Folder;
    case 'Link': return LinkIcon;
    case 'Globe': return Globe;
    case 'AlertCircle': return AlertCircle;
    case 'FileText':
    default:
      return FileText;
  }
};

function resolveCommittedSlideEntries(
  existingSlides: ClassSlide[],
  draftEntry: { title: string; url: string; icon: string; description: string },
  editingIdx: number | null,
  _fallbackTitle?: string
): ClassSlide[] {
  const nextSlides = Array.isArray(existingSlides) ? [...existingSlides] : [];
  const rawUrl = (draftEntry.url || '').trim();
  if (!rawUrl) {
    return nextSlides.map((s, idx) => ({ ...s, order: idx + 1 }));
  }

  const existingIcon =
    editingIdx !== null && editingIdx >= 0 && editingIdx < nextSlides.length
      ? nextSlides[editingIdx]?.icon
      : undefined;
  const resolvedIcon = (draftEntry.icon || existingIcon || 'FileText').trim();
  const rawTitle = (draftEntry.title || '').trim() || getDefaultSlideTitleForIcon(resolvedIcon);
  if (editingIdx !== null && editingIdx >= 0 && editingIdx < nextSlides.length) {
    nextSlides[editingIdx] = {
      ...nextSlides[editingIdx],
      title: rawTitle,
      titleBn: rawTitle,
      url: rawUrl,
      slideUrl: rawUrl,
      icon: resolvedIcon,
      description: (draftEntry.description || '').trim(),
    };
  } else if (!nextSlides.some((s) => (s.url || s.slideUrl || '').trim() === rawUrl)) {
    nextSlides.push({
      id: `sld_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      title: rawTitle,
      titleBn: rawTitle,
      url: rawUrl,
      slideUrl: rawUrl,
      icon: resolvedIcon,
      description: (draftEntry.description || '').trim(),
      sourceType: 'google_slides',
      order: nextSlides.length + 1,
    });
  }

  return nextSlides.map((s, idx) => ({ ...s, order: idx + 1 }));
}

interface AdminCourseManagerTabProps {
  courses: Course[];
  onCreateCourse: (course: Partial<Course>) => Promise<boolean>;
  onUpdateCourse: (courseId: string, course: Partial<Course>) => Promise<boolean>;
  onDeleteCourse: (courseId: string) => Promise<boolean>;
}

export const AdminCourseManagerTab: React.FC<AdminCourseManagerTabProps> = ({
  courses,
  onCreateCourse,
  onUpdateCourse,
  onDeleteCourse,
}) => {
  const { language, t } = useLanguage();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const {
    currentUser,
    categories,
    createCategory,
    showToast,
    getCourseRealEnrollmentCount,
    getCourseEnrollmentCount,
  } = useApp();
  const [selectedCourse, setSelectedCourse] = useState<Course | null>(courses[0] || null);
  const [queuedCourseChapters, setQueuedCourseChapters] = useState<DraftCourseChapterItem[]>([]);
  const [courseFormError, setCourseFormError] = useState<string | null>(null);
  const [queuedModalSubjects, setQueuedModalSubjects] = useState<DraftCourseSubjectItem[]>([]);
  const [subjectModalError, setSubjectModalError] = useState<string | null>(null);
  const [chapterModalQueued, setChapterModalQueued] = useState<DraftCourseChapterItem[]>([]);
  const [chapterModalError, setChapterModalError] = useState<string | null>(null);
  const [isLibraryManagerModalOpen, setIsLibraryManagerModalOpen] = useState(false);
  const [lectureAddMode, setLectureAddMode] = useState<'new' | 'existing'>('new');
  const [selectedExistingLectureId, setSelectedExistingLectureId] = useState<string>('');
  const [lectureTypeInput, setLectureTypeInput] = useState<LectureType>('regular');
  const [queuedLectures, setQueuedLectures] = useState<DraftLectureSelectionItem[]>([]);
  const [lectureFormError, setLectureFormError] = useState<string | null>(null);

  // Expanded Accordion State
  const [expandedSubjects, setExpandedSubjects] = useState<Record<string, boolean>>({});
  const [expandedChapters, setExpandedChapters] = useState<Record<string, boolean>>({});

  // Course Modals
  const [isCreateCourseModalOpen, setIsCreateCourseModalOpen] = useState(false);
  const [isEditCourseModalOpen, setIsEditCourseModalOpen] = useState(false);
  const [courseToDelete, setCourseToDelete] = useState<{ id: string; title: string } | null>(null);
  const [isDeletingCourse, setIsDeletingCourse] = useState(false);
  const [isRoutineModalOpen, setIsRoutineModalOpen] = useState(false);
  const [routineTargetCourse, setRoutineTargetCourse] = useState<Course | null>(null);

  // Quick Category Add Modal State
  const [isQuickAddCategoryOpen, setIsQuickAddCategoryOpen] = useState(false);
  const [isSavingQuickCategory, setIsSavingQuickCategory] = useState(false);
  const [quickCategoryForm, setQuickCategoryForm] = useState({
    nameBn: '',
    nameEn: '',
    slug: '',
    color: '#3b82f6',
    icon: 'BookOpen',
  });

  // Subject Modals & Deletion & Reordering
  const [isCreateSubjectModalOpen, setIsCreateSubjectModalOpen] = useState(false);
  const [subjectNameInput, setSubjectNameInput] = useState('');
  const [isEditSubjectModalOpen, setIsEditSubjectModalOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<{ id: string; title: string } | null>(null);
  const [subjectToDelete, setSubjectToDelete] = useState<{ id: string; title: string } | null>(null);
  const [isDeletingSubject, setIsDeletingSubject] = useState(false);
  const [isReorderSubjectsModalOpen, setIsReorderSubjectsModalOpen] = useState(false);
  const [isSavingSubjectOrder, setIsSavingSubjectOrder] = useState(false);

  // Chapter Modals & Deletion
  const [isCreateChapterModalOpen, setIsCreateChapterModalOpen] = useState(false);
  const [targetSubjectForChapter, setTargetSubjectForChapter] = useState<{ id: string; title: string } | null>(null);
  const [chapterNameInput, setChapterNameInput] = useState('');
  const [isEditChapterModalOpen, setIsEditChapterModalOpen] = useState(false);
  const [editingChapter, setEditingChapter] = useState<{ subjectId: string; id: string; title: string } | null>(null);
  const [chapterToDelete, setChapterToDelete] = useState<{ subjectId: string; chapterId: string; title: string } | null>(null);
  const [isDeletingChapter, setIsDeletingChapter] = useState(false);

  // Lecture Modals & Deletion
  const [isAddLectureModalOpen, setIsAddLectureModalOpen] = useState(false);
  const [targetChapterForLecture, setTargetChapterForLecture] = useState<{
    subjectId: string;
    chapterId: string;
    chapterTitle: string;
  } | null>(null);
  const [isEditLectureModalOpen, setIsEditLectureModalOpen] = useState(false);
  const [editingLecture, setEditingLecture] = useState<{
    subjectId: string;
    chapterId: string;
    lecture: ClassItem;
  } | null>(null);
  const [lectureToDelete, setLectureToDelete] = useState<{
    subjectId: string;
    chapterId: string;
    lectureId: string;
    title: string;
  } | null>(null);
  const [isDeletingLecture, setIsDeletingLecture] = useState(false);

  // AI Quiz Generator Target State
  const [aiQuizTarget, setAiQuizTarget] = useState<{
    subjectId: string;
    subjectTitle: string;
    chapterId: string;
    chapterTitle: string;
    lecture: ClassItem;
  } | null>(null);

  // Quiz Manager Target State
  const [quizManagerTarget, setQuizManagerTarget] = useState<{
    subjectId: string;
    subjectTitle: string;
    chapterId: string;
    chapterTitle: string;
    lecture: ClassItem;
  } | null>(null);

  // Automatic AI Quiz Generation Statuses for Lectures
  const [lectureQuizStatuses, setLectureQuizStatuses] = useState<Record<string, LectureQuizStatus>>({});

  // Subscribe to real-time lecture quiz status updates
  useEffect(() => {
    const unsubscribe = subscribeToLectureQuizStatus((lectureId, status) => {
      setLectureQuizStatuses((prev) => ({
        ...prev,
        [lectureId]: status,
      }));
    });
    return () => {
      unsubscribe();
    };
  }, []);

  // Sync quiz status for all lectures in the selected course
  useEffect(() => {
    if (!selectedCourse || !selectedCourse.subjects) return;
    selectedCourse.subjects.forEach((sub) => {
      (sub.chapters || []).forEach((ch) => {
        (ch.lectures || ch.classes || []).forEach((lec) => {
          syncLectureQuizStatus(selectedCourse.id, sub.id, lec).then((status) => {
            setLectureQuizStatuses((prev) => ({
              ...prev,
              [lec.id]: status,
            }));
          });
        });
      });
    });
  }, [selectedCourse?.id]);

  // Loading States
  const [isSaving, setIsSaving] = useState(false);

  // Division helpers kept compatible with the main Nexora app schema
  const normalizeCategoryDivisions = (cat: (typeof categories)[number] | null | undefined) => {
    if (!cat || !Array.isArray(cat.divisions)) return [];
    const seen = new Set<string>();
    const list: Array<{ id: string; name: string; nameEn: string; nameBn: string; slug: string; sortOrder: number; isActive: boolean }> = [];
    cat.divisions.forEach((raw, idx) => {
      const obj = typeof raw === 'string' ? { name: raw } : raw;
      if (!obj || typeof obj !== 'object') return;
      const name = String(obj.name || obj.nameEn || obj.nameBn || '').trim();
      if (!name) return;
      const slug =
        String(obj.slug || name)
          .toLowerCase()
          .trim()
          .replace(/[^a-z0-9\s_-]/g, '')
          .replace(/[\s_-]+/g, '_')
          .replace(/^_+|_+$/g, '') || `div_${idx + 1}`;
      const id = String(obj.id || '').trim() || `div_${slug}_${idx + 1}`;
      if (seen.has(id)) return;
      seen.add(id);
      list.push({
        id,
        name,
        nameEn: String(obj.nameEn || name).trim(),
        nameBn: String(obj.nameBn || name).trim(),
        slug,
        sortOrder: Number.isFinite(Number(obj.sortOrder)) ? Math.floor(Number(obj.sortOrder)) : idx + 1,
        isActive: obj.isActive !== false,
      });
    });
    return list.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  };

  const categoryHasDivisionsEnabled = (cat: (typeof categories)[number] | null | undefined) => {
    if (!cat) return false;
    const divs = normalizeCategoryDivisions(cat);
    const flag = cat.hasDivisions as unknown;
    return flag === true || flag === 'true' || ((flag === undefined || flag === null) && divs.length > 0);
  };

  const getSelectableDivisionsForCategory = (
    cat: (typeof categories)[number] | null | undefined,
    currentDivisionId: string = ''
  ) => {
    if (!cat || !categoryHasDivisionsEnabled(cat)) return [];
    const all = normalizeCategoryDivisions(cat);
    const active = all.filter((d) => d.isActive !== false);
    if (currentDivisionId && !active.some((d) => d.id === currentDivisionId)) {
      const existing = all.find((d) => d.id === currentDivisionId);
      if (existing) return [...active, existing];
    }
    return active;
  };

  const findCategoryForCourseForm = (categoryId?: string | null, categorySlugOrId?: string | null) => {
    const cid = String(categoryId || '').trim();
    if (cid) {
      const byId = categories.find((c) => c.id === cid);
      if (byId) return byId;
    }
    const key = String(categorySlugOrId || '').trim();
    if (!key) return undefined;
    return categories.find((c) => c.slug === key || c.id === key);
  };

  const buildCourseLibraryId = (categoryId?: string | null, hasDivs?: boolean, divisionId?: string | null) => {
    const safeCat = String(categoryId || '').trim();
    if (!safeCat || !/^[a-zA-Z0-9_-]{1,128}$/.test(safeCat)) return null;
    if (hasDivs) {
      const safeDiv = String(divisionId || '').trim();
      if (!safeDiv || !/^[a-zA-Z0-9_-]{1,128}$/.test(safeDiv)) return null;
      const direct = `clib_div_${safeCat}__${safeDiv}`;
      return direct.length <= 128 ? direct : null;
    }
    const direct = `clib_cat_${safeCat}`;
    return direct.length <= 128 ? direct : null;
  };

  // Form Initial Template
  const initialCourseState = {
    title: '',
    titleBn: '',
    categoryId: (categories[0]?.id || '') as string,
    categoryName: (categories[0]?.name || categories[0]?.nameEn || categories[0]?.nameBn || '') as string,
    divisionId: '',
    divisionName: '',
    category: (categories[0]?.slug || categories[0]?.id || 'hsc_science') as string,
    categoryLabelBn: categories[0]?.nameBn || 'এইচএসসি বিজ্ঞান',
    categoryLabelEn: categories[0]?.nameEn || 'HSC Science',
    price: 3000,
    discountPrice: 2490,
    currency: '৳',
    thumbnail: 'https://images.unsplash.com/photo-1636466497217-26a8cbeaf0aa?w=600',
    description: '',
    descriptionBn: '',
    shortDescription: '',
    shortDescriptionBn: '',
    instructorName: '',
    instructorTitle: '',
    instructorAvatar: '',
    enrolledCount: 0,
    telegramGroupLink: '',
    telegramChannelLink: '',
    resourceGroupName: '',
    resources: [] as CourseResource[],
    isDemo: false,
    referralEnabled: true,
    studentDiscountType: 'percentage' as CommissionInputType,
    studentDiscountValue: 5,
    referrerCommissionType: 'percentage' as CommissionInputType,
    referrerCommissionValue: 10,
  };

  // Dedicated Create Course Form State (Completely isolated from Edit)
  const [createCourseForm, setCreateCourseForm] = useState(initialCourseState);

  // Dedicated Edit Course State and Form (Guarantees editing one course never touches another)
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [editCourseForm, setEditCourseForm] = useState(initialCourseState);

  const editCategoryHydratedRef = useRef<string | null>(null);

  // Keep category in sync with available categories if empty in create form
  useEffect(() => {
    if (categories.length > 0 && !createCourseForm.category) {
      const first = categories[0];
      setCreateCourseForm((prev) => ({
        ...prev,
        categoryId: first.id || '',
        categoryName: first.name || first.nameEn || first.nameBn || '',
        divisionId: '',
        divisionName: '',
        category: first.slug || first.id,
        categoryLabelBn: first.nameBn,
        categoryLabelEn: first.nameEn,
      }));
    }
  }, [categories]);

  // Hydrate edit course category & division if categories arrive after opening modal
  useEffect(() => {
    if (!isEditCourseModalOpen) {
      editCategoryHydratedRef.current = null;
      return;
    }
    if (!editingCourse || categories.length === 0) return;
    if (editCategoryHydratedRef.current === editingCourse.id) return;
    editCategoryHydratedRef.current = editingCourse.id;
    const matchedCat = findCategoryForCourseForm(editingCourse.categoryId, editingCourse.category);
    if (!matchedCat) return;
    const divs = getSelectableDivisionsForCategory(matchedCat, editingCourse.divisionId || '');
    const matchedDiv =
      divs.find((d) => editingCourse.divisionId && d.id === editingCourse.divisionId) ||
      divs.find(
        (d) =>
          editingCourse.divisionName &&
          (d.name.toLowerCase() === editingCourse.divisionName.trim().toLowerCase() ||
            d.nameEn.toLowerCase() === editingCourse.divisionName.trim().toLowerCase() ||
            d.nameBn.toLowerCase() === editingCourse.divisionName.trim().toLowerCase())
      ) ||
      null;
    setEditCourseForm((prev) => ({
      ...prev,
      categoryId: prev.categoryId || matchedCat.id || '',
      categoryName: prev.categoryName || matchedCat.name || matchedCat.nameEn || matchedCat.nameBn || '',
      divisionId: prev.divisionId || matchedDiv?.id || '',
      divisionName: prev.divisionName || matchedDiv?.name || '',
    }));
  }, [isEditCourseModalOpen, editingCourse, categories]);

  const handleQuickCategorySubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const bnName = quickCategoryForm.nameBn.trim();
    const enName = quickCategoryForm.nameEn.trim();
    if (!bnName && !enName) {
      showToast('ক্যাটাগরির নাম প্রদান করুন (Category name is required)', 'error');
      return;
    }

    setIsSavingQuickCategory(true);
    try {
      const generatedSlug =
        quickCategoryForm.slug.trim() ||
        (enName || bnName)
          .toLowerCase()
          .trim()
          .replace(/[^\w\s-]/g, '')
          .replace(/[\s_-]+/g, '_') ||
        `cat_${Date.now()}`;

      if (createCategory) {
        const newCat = await createCategory({
          id: generatedSlug,
          slug: generatedSlug,
          nameBn: bnName || enName,
          nameEn: enName || bnName,
          color: quickCategoryForm.color || '#3b82f6',
          icon: quickCategoryForm.icon || 'BookOpen',
          displayOrder: categories.length + 1,
        });

        if (newCat) {
          // Immediately select newly added category in the active course form
          if (isEditCourseModalOpen) {
            setEditCourseForm((prev) => ({
              ...prev,
              categoryId: newCat.id || '',
              categoryName: newCat.name || newCat.nameEn || newCat.nameBn || '',
              divisionId: '',
              divisionName: '',
              category: newCat.slug || newCat.id,
              categoryLabelBn: newCat.nameBn,
              categoryLabelEn: newCat.nameEn,
            }));
          } else {
            setCreateCourseForm((prev) => ({
              ...prev,
              categoryId: newCat.id || '',
              categoryName: newCat.name || newCat.nameEn || newCat.nameBn || '',
              divisionId: '',
              divisionName: '',
              category: newCat.slug || newCat.id,
              categoryLabelBn: newCat.nameBn,
              categoryLabelEn: newCat.nameEn,
            }));
          }

          setIsQuickAddCategoryOpen(false);
          setQuickCategoryForm({
            nameBn: '',
            nameEn: '',
            slug: '',
            color: '#3b82f6',
            icon: 'BookOpen',
          });
        }
      }
    } finally {
      setIsSavingQuickCategory(false);
    }
  };

  // Lecture Form State
  const [lectureForm, setLectureForm] = useState({
    title: '',
    titleBn: '',
    description: '',
    videoUrl: '',
    sourceType: 'youtube' as SourceType,
    sourceLabel: 'Source 1 — Main Lecture',
    sourceLabelBn: 'উৎস ১ — মূল ক্লাস লেকচার',
    sources: [] as ClassSource[],
    pdfFiles: [] as CourseResource[],
    slides: [] as ClassSlide[],
    resources: [] as CourseResource[],
    hasSlide: true,
    slideTitle: '',
    slideTitleBn: '',
    slideUrl: '',
    slideSourceType: 'google_slides' as const,
    isLive: false,
    liveStatus: 'live' as 'live' | 'upcoming' | 'ended',
    liveStreamUrl: '',
    liveScheduledAt: '',
    isDemo: false,
  });

  // Edit Lecture Form State
  const [editLectureForm, setEditLectureForm] = useState({
    title: '',
    titleBn: '',
    description: '',
    videoUrl: '',
    sourceType: 'youtube' as SourceType,
    sourceLabelBn: 'উৎস ১ — মূল ক্লাস লেকচার',
    sources: [] as ClassSource[],
    pdfFiles: [] as CourseResource[],
    slides: [] as ClassSlide[],
    resources: [] as CourseResource[],
    hasSlide: true,
    slideTitleBn: '',
    slideUrl: '',
    isLive: false,
    liveStatus: 'live' as 'live' | 'upcoming' | 'ended',
    liveStreamUrl: '',
    liveScheduledAt: '',
    isDemo: false,
  });

  // Slide Customization Sub-Form for Add Class Modal
  const [addSlideEntry, setAddSlideEntry] = useState({
    title: '',
    url: '',
    icon: 'FileText',
    description: '',
  });
  const [editingAddSlideIdx, setEditingAddSlideIdx] = useState<number | null>(null);

  // Slide Customization Sub-Form for Edit Class Modal
  const [editSlideEntry, setEditSlideEntry] = useState({
    title: '',
    url: '',
    icon: 'FileText',
    description: '',
  });
  const [editingEditSlideIdx, setEditingEditSlideIdx] = useState<number | null>(null);

  // Quick Live Broadcast Control State
  const [liveQuickTarget, setLiveQuickTarget] = useState<{
    subjectId: string;
    chapterId: string;
    lecture: ClassItem;
  } | null>(null);
  const [liveQuickUrl, setLiveQuickUrl] = useState('');
  const [liveQuickStatus, setLiveQuickStatus] = useState<'live' | 'upcoming' | 'ended'>('live');
  const [liveQuickScheduledAt, setLiveQuickScheduledAt] = useState('');

  // Sync selectedCourse when courses change
  useEffect(() => {
    if (selectedCourse) {
      const match = courses.find((c) => c.id === selectedCourse.id);
      if (match) {
        setSelectedCourse(match);
      } else {
        setSelectedCourse(courses[0] || null);
      }
    } else if (courses.length > 0) {
      setSelectedCourse(courses[0]);
    }
  }, [courses, selectedCourse?.id]);

  const getLatestCourse = (courseId?: string | null): Course | null => {
    if (courseId) {
      const fresh = courses.find((c) => c.id === courseId);
      if (fresh) return fresh;
    }
    if (selectedCourse) {
      const freshSelected = courses.find((c) => c.id === selectedCourse.id);
      return freshSelected || selectedCourse;
    }
    return courses[0] || null;
  };

  // Expand all subjects and chapters by default when course is selected
  useEffect(() => {
    if (selectedCourse && selectedCourse.subjects) {
      const subState: Record<string, boolean> = {};
      const chapState: Record<string, boolean> = {};
      selectedCourse.subjects.forEach((sub) => {
        subState[sub.id] = true;
        (sub.chapters || []).forEach((ch) => {
          chapState[ch.id] = true;
        });
      });
      setExpandedSubjects((prev) => ({ ...subState, ...prev }));
      setExpandedChapters((prev) => ({ ...chapState, ...prev }));
    }
  }, [selectedCourse?.id]);

  const toggleSubjectExpand = (subjectId: string) => {
    setExpandedSubjects((prev) => ({
      ...prev,
      [subjectId]: !prev[subjectId],
    }));
  };

  const toggleChapterExpand = (chapterId: string) => {
    setExpandedChapters((prev) => ({
      ...prev,
      [chapterId]: !prev[chapterId],
    }));
  };

  // ==========================================
  // RESOURCE MANAGEMENT HELPERS
  // ==========================================
  const addResource = (isEdit: boolean) => {
    const targetForm = isEdit ? editCourseForm : createCourseForm;
    const newResource: CourseResource = {
      id: `res_${Date.now()}`,
      name: '',
      url: '',
      icon: 'Link',
      enabled: true,
      order: targetForm.resources?.length || 0,
    };
    
    if (isEdit) {
      setEditCourseForm(prev => ({
        ...prev,
        resources: [...(prev.resources || []), newResource]
      }));
    } else {
      setCreateCourseForm(prev => ({
        ...prev,
        resources: [...(prev.resources || []), newResource]
      }));
    }
  };

  const updateResource = (isEdit: boolean, resId: string, updates: Partial<CourseResource>) => {
    if (isEdit) {
      setEditCourseForm(prev => ({
        ...prev,
        resources: (prev.resources || []).map(r => r.id === resId ? { ...r, ...updates } : r)
      }));
    } else {
      setCreateCourseForm(prev => ({
        ...prev,
        resources: (prev.resources || []).map(r => r.id === resId ? { ...r, ...updates } : r)
      }));
    }
  };

  const removeResource = (isEdit: boolean, resId: string) => {
    if (isEdit) {
      setEditCourseForm(prev => ({
        ...prev,
        resources: (prev.resources || []).filter(r => r.id !== resId)
      }));
    } else {
      setCreateCourseForm(prev => ({
        ...prev,
        resources: (prev.resources || []).filter(r => r.id !== resId)
      }));
    }
  };
  
  const moveResource = (isEdit: boolean, index: number, direction: 'up' | 'down') => {
    const targetForm = isEdit ? editCourseForm : createCourseForm;
    const setForm = isEdit ? setEditCourseForm : setCreateCourseForm;
    
    if (!targetForm.resources) return;
    
    const newResources = [...targetForm.resources];
    const newIndex = direction === 'up' ? index - 1 : index + 1;
    
    if (newIndex < 0 || newIndex >= newResources.length) return;
    
    [newResources[index], newResources[newIndex]] = [newResources[newIndex], newResources[index]];
    
    // Update orders
    const updatedResources = newResources.map((r, i) => ({ ...r, order: i }));
    
    setForm(prev => ({
      ...prev,
      resources: updatedResources
    }));
  };

  // Lecture Multi-Resource Helpers
  const addLectureSource = (isEdit: boolean) => {
    const setter = isEdit ? setEditLectureForm : setLectureForm;
    const target = isEdit ? editLectureForm : lectureForm;
    const newSrc: ClassSource = {
      id: `src_${Date.now()}`,
      name: `Source ${(target.sources?.length || 0) + 1}`,
      nameBn: `উৎস ${(target.sources?.length || 0) + 1}`,
      type: 'youtube',
      url: '',
      order: target.sources?.length || 0,
    };
    setter((prev) => ({ ...prev, sources: [...(prev.sources || []), newSrc] }));
  };

  const updateLectureSource = (isEdit: boolean, id: string, updates: Partial<ClassSource>) => {
    const setter = isEdit ? setEditLectureForm : setLectureForm;
    setter((prev) => ({
      ...prev,
      sources: (prev.sources || []).map((s) => (s.id === id ? { ...s, ...updates } : s)),
    }));
  };

  const removeLectureSource = (isEdit: boolean, id: string) => {
    const setter = isEdit ? setEditLectureForm : setLectureForm;
    setter((prev) => ({
      ...prev,
      sources: (prev.sources || []).filter((s) => s.id !== id),
    }));
  };

  const addLecturePdf = (isEdit: boolean) => {
    const setter = isEdit ? setEditLectureForm : setLectureForm;
    const target = isEdit ? editLectureForm : lectureForm;
    const newPdf: CourseResource = {
      id: `pdf_${Date.now()}`,
      name: '',
      url: '',
      icon: 'FileText',
      enabled: true,
      order: target.pdfFiles?.length || 0,
    };
    setter((prev) => ({ ...prev, pdfFiles: [...(prev.pdfFiles || []), newPdf] }));
  };

  const updateLecturePdf = (isEdit: boolean, id: string, updates: Partial<CourseResource>) => {
    const setter = isEdit ? setEditLectureForm : setLectureForm;
    setter((prev) => ({
      ...prev,
      pdfFiles: (prev.pdfFiles || []).map((p) => (p.id === id ? { ...p, ...updates } : p)),
    }));
  };

  const removeLecturePdf = (isEdit: boolean, id: string) => {
    const setter = isEdit ? setEditLectureForm : setLectureForm;
    setter((prev) => ({
      ...prev,
      pdfFiles: (prev.pdfFiles || []).filter((p) => p.id !== id),
    }));
  };

  const addLectureGeneralResource = (isEdit: boolean) => {
    const setter = isEdit ? setEditLectureForm : setLectureForm;
    const target = isEdit ? editLectureForm : lectureForm;
    const newRes: CourseResource = {
      id: `res_${Date.now()}`,
      name: '',
      url: '',
      icon: 'Link',
      enabled: true,
      order: target.resources?.length || 0,
    };
    setter((prev) => ({ ...prev, resources: [...(prev.resources || []), newRes] }));
  };

  const updateLectureGeneralResource = (isEdit: boolean, id: string, updates: Partial<CourseResource>) => {
    const setter = isEdit ? setEditLectureForm : setLectureForm;
    setter((prev) => ({
      ...prev,
      resources: (prev.resources || []).map((r) => (r.id === id ? { ...r, ...updates } : r)),
    }));
  };

  const removeLectureGeneralResource = (isEdit: boolean, id: string) => {
    const setter = isEdit ? setEditLectureForm : setLectureForm;
    setter((prev) => ({
      ...prev,
      resources: (prev.resources || []).filter((r) => r.id !== id),
    }));
  };

  // ==========================================
  // 1. COURSE OPERATIONS
  // ==========================================
  const handleOpenCreateCourse = () => {
    setCreateCourseForm({
      ...initialCourseState,
      categoryId: categories[0]?.id || '',
      categoryName: categories[0]?.name || categories[0]?.nameEn || categories[0]?.nameBn || '',
      divisionId: '',
      divisionName: '',
      category: categories[0]?.slug || categories[0]?.id || 'hsc_science',
      categoryLabelBn: categories[0]?.nameBn || 'এইচএসসি বিজ্ঞান',
      categoryLabelEn: categories[0]?.nameEn || 'HSC Science',
    });
    setQueuedCourseChapters([]);
    setCourseFormError(null);
    setIsCreateCourseModalOpen(true);
  };

  const handleCreateCourseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCourseFormError(null);
    const cleanTitle = (createCourseForm.title || createCourseForm.titleBn || '').trim();
    const cleanTitleBn = (createCourseForm.titleBn || createCourseForm.title || '').trim();

    if (!cleanTitle && !cleanTitleBn) {
      const msg = language === 'bn' ? 'কোর্সের শিরোনাম আবশ্যক' : 'Course title is required';
      setCourseFormError(msg);
      showToast(msg, 'error');
      return;
    }

    // Validate & clean resources (ignore completely blank placeholder rows; require URL if name is provided)
    const nonEmptyCourseResources = (createCourseForm.resources || [])
      .map((res) => ({
        ...res,
        name: (res.name || '').trim(),
        url: (res.url || '').trim(),
      }))
      .filter((res) => Boolean(res.name || res.url));

    for (const res of nonEmptyCourseResources) {
      if (res.enabled && !res.url) {
        const msg = language === 'bn' ? 'সবগুলো সক্রিয় রিসোর্সের ইউআরএল প্রদান করুন' : 'Please provide a URL for all enabled resources';
        setCourseFormError(msg);
        showToast(msg, 'error');
        return;
      }
    }

    setIsSaving(true);
    try {
      const selectedCat = findCategoryForCourseForm(createCourseForm.categoryId, createCourseForm.category);
      const hasDivs = categoryHasDivisionsEnabled(selectedCat);
      const selectedDiv =
        selectedCat && hasDivs && createCourseForm.divisionId
          ? getSelectableDivisionsForCategory(selectedCat, createCourseForm.divisionId).find(
              (d) => d.id === createCourseForm.divisionId
            ) || null
          : null;
      const catLabelBn = selectedCat ? selectedCat.nameBn : (createCourseForm.categoryLabelBn || createCourseForm.category);
      const catLabelEn = selectedCat ? selectedCat.nameEn : (createCourseForm.categoryLabelEn || createCourseForm.category);
      const catName = selectedCat ? (selectedCat.name || selectedCat.nameEn || selectedCat.nameBn || '') : null;

      const newCourseId = `course_${Date.now()}`;
      const cleanInstructorName = (createCourseForm.instructorName || '').trim();
      const cleanInstructorTitle = (createCourseForm.instructorTitle || '').trim();
      const cleanInstructorAvatar = (createCourseForm.instructorAvatar || '').trim();

      const numPrice = Math.max(0, Number(createCourseForm.price) || 0);
      const numDiscount = Math.max(0, Number(createCourseForm.discountPrice) || 0);
      const finalDiscount = numDiscount > 0 ? numDiscount : numPrice;
      const finalRegular = numPrice > 0 ? Math.max(numPrice, finalDiscount) : finalDiscount;

      const mergedSubjects = mergeDraftChaptersIntoCourseSubjects({
        courseId: newCourseId,
        existingSubjects: [],
        draftChapters: queuedCourseChapters,
      });

      const safeCourse = buildSafeCourse({
        id: newCourseId,
        title: cleanTitle || cleanTitleBn,
        titleBn: cleanTitleBn || cleanTitle,
        categoryId: selectedCat?.id || null,
        categoryName: catName,
        divisionId: selectedDiv?.id || null,
        divisionName: selectedDiv?.name || null,
        libraryId: buildCourseLibraryId(selectedCat?.id, hasDivs, selectedDiv?.id),
        category: createCourseForm.category,
        categoryLabelBn: catLabelBn,
        categoryLabelEn: catLabelEn,
        price: finalRegular,
        discountPrice: finalDiscount,
        currency: '৳',
        thumbnail: formatGoogleDriveImageUrl(createCourseForm.thumbnail || ''),
        description: createCourseForm.description || createCourseForm.descriptionBn || '',
        descriptionBn: createCourseForm.descriptionBn || createCourseForm.description || '',
        shortDescription: createCourseForm.shortDescription || createCourseForm.shortDescriptionBn || '',
        shortDescriptionBn: createCourseForm.shortDescriptionBn || createCourseForm.shortDescription || '',
        status: 'available',
        instructorName: cleanInstructorName,
        instructor: {
          id: `inst_${Date.now()}`,
          name: cleanInstructorName,
          title: cleanInstructorTitle,
          avatarUrl: cleanInstructorAvatar,
          institution: '',
        },
        subjectsCount: mergedSubjects.length,
        classesCount: 0,
        slidesCount: 0,
        enrolledCount: Math.max(0, Number(createCourseForm.enrolledCount) || 0),
        telegramGroupLink: (createCourseForm.telegramGroupLink || '').trim(),
        telegramChannelLink: (createCourseForm.telegramChannelLink || '').trim(),
        resourceGroupName: createCourseForm.resourceGroupName?.trim() || '',
        resources: nonEmptyCourseResources.filter((r) => Boolean(r.url)),
        isDemo: Boolean(createCourseForm.isDemo),
        referralEnabled: Boolean(createCourseForm.referralEnabled),
        studentDiscountType: createCourseForm.studentDiscountType || 'percentage',
        studentDiscountValue: Math.max(0, Number(createCourseForm.studentDiscountValue) || 0),
        referrerCommissionType: createCourseForm.referrerCommissionType || 'percentage',
        referrerCommissionValue: Math.max(0, Number(createCourseForm.referrerCommissionValue) || 0),
        referralCommissionEnabled: Boolean(createCourseForm.referralEnabled),
        referralDiscountEnabled: Boolean(createCourseForm.referralEnabled),
        createdAt: new Date().toISOString(),
        subjects: mergedSubjects,
      });

      const success = await onCreateCourse(safeCourse);
      if (success) {
        setIsCreateCourseModalOpen(false);
        setQueuedCourseChapters([]);
        setCourseFormError(null);
        setSelectedCourse(safeCourse);
        showToast(
          language === 'bn'
            ? `কোর্স তৈরি হয়েছে${queuedCourseChapters.length > 0 ? ` (${queuedCourseChapters.length} টি অধ্যায়সহ)` : ''}`
            : `Course created${queuedCourseChapters.length > 0 ? ` with ${queuedCourseChapters.length} chapter(s)` : ''}`,
          'success'
        );
      } else {
        setCourseFormError(
          language === 'bn'
            ? 'কোর্স সংরক্ষণ করা যায়নি। আপনার তথ্য ও নির্বাচিত অধ্যায়সমূহ অপরিবর্তিত রাখা হয়েছে, পুনরায় চেষ্টা করুন।'
            : 'Unable to save course. Your form inputs and selected chapters have been preserved — please try again.'
        );
      }
    } catch (err: any) {
      console.error('Error creating course:', err);
      const errMsg = err?.message || 'Failed to create course';
      setCourseFormError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenEditCourse = (course: Course) => {
    // CRITICAL: Explicitly set editingCourse AND selectedCourse to the target course
    setEditingCourse(course);
    setSelectedCourse(course);

    editCategoryHydratedRef.current = categories.length > 0 ? course.id : null;
    const selectedCat = findCategoryForCourseForm(course.categoryId, course.category);
    const availableDivs = getSelectableDivisionsForCategory(selectedCat, course.divisionId || '');
    const selectedDiv =
      availableDivs.find((d) => course.divisionId && d.id === course.divisionId) ||
      availableDivs.find(
        (d) =>
          course.divisionName &&
          (d.name.toLowerCase() === course.divisionName.trim().toLowerCase() ||
            d.nameEn.toLowerCase() === course.divisionName.trim().toLowerCase() ||
            d.nameBn.toLowerCase() === course.divisionName.trim().toLowerCase())
      ) ||
      null;
    const existingInstName = course.instructorName !== undefined
      ? course.instructorName
      : (course.instructor?.name !== undefined ? course.instructor.name : '');

    const regPrice = course.price !== undefined ? course.price : 0;
    const discPrice = course.discountPrice !== undefined ? course.discountPrice : regPrice;

    setEditCourseForm({
      title: course.title || '',
      titleBn: course.titleBn || '',
      categoryId: selectedCat?.id || course.categoryId || '',
      categoryName: selectedCat ? (selectedCat.name || selectedCat.nameEn || selectedCat.nameBn || '') : (course.categoryName || ''),
      divisionId: selectedDiv?.id || '',
      divisionName: selectedDiv?.name || '',
      category: selectedCat ? (selectedCat.slug || selectedCat.id) : (course.category || (categories[0]?.slug || 'hsc_science')),
      categoryLabelBn: selectedCat ? selectedCat.nameBn : (course.categoryLabelBn || 'ক্যাটাগরি'),
      categoryLabelEn: selectedCat ? selectedCat.nameEn : (course.categoryLabelEn || 'Category'),
      price: regPrice,
      discountPrice: discPrice,
      currency: course.currency || '৳',
      thumbnail: course.thumbnail || '',
      description: course.description || '',
      descriptionBn: course.descriptionBn || '',
      shortDescription: course.shortDescription || '',
      shortDescriptionBn: course.shortDescriptionBn || '',
      instructorName: typeof existingInstName === 'string' ? existingInstName.trim() : '',
      instructorTitle: (course.instructor?.title || '').trim(),
      instructorAvatar: (course.instructor?.avatarUrl || '').trim(),
      enrolledCount: course.enrolledCount !== undefined ? course.enrolledCount : 0,
      telegramGroupLink: (course as any).telegramGroupLink || '',
      telegramChannelLink: (course as any).telegramChannelLink || '',
      resourceGroupName: course.resourceGroupName || '',
      resources: Array.isArray(course.resources) ? [...course.resources] : [],
      isDemo: Boolean(course.isDemo),
      referralEnabled: course.referralEnabled !== undefined
        ? Boolean(course.referralEnabled)
        : Boolean(course.referralCommissionEnabled ?? course.referralDiscountEnabled ?? false),
      studentDiscountType: (course.studentDiscountType || course.referralDiscountType || 'percentage') as CommissionInputType,
      studentDiscountValue: course.studentDiscountValue !== undefined ? Number(course.studentDiscountValue) : Number(course.referralDiscountValue || 0),
      referrerCommissionType: (course.referrerCommissionType || course.referralCommissionType || 'percentage') as CommissionInputType,
      referrerCommissionValue: course.referrerCommissionValue !== undefined ? Number(course.referrerCommissionValue) : Number(course.referralCommissionValue || 0),
    });
    setQueuedCourseChapters([]);
    setCourseFormError(null);
    setIsEditCourseModalOpen(true);
  };

  const handleEditCourseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCourseFormError(null);
    const activeTargetId = editingCourse?.id || selectedCourse?.id;
    const targetCourse = getLatestCourse(activeTargetId) || editingCourse || selectedCourse;
    if (!targetCourse) {
      const msg = language === 'bn' ? 'কোনো কোর্স পাওয়া যায়নি' : 'No course found to update';
      setCourseFormError(msg);
      showToast(msg, 'error');
      return;
    }

    const cleanTitle = (editCourseForm.title || editCourseForm.titleBn || '').trim();
    const cleanTitleBn = (editCourseForm.titleBn || editCourseForm.title || '').trim();

    if (!cleanTitle && !cleanTitleBn) {
      const msg = language === 'bn' ? 'কোর্সের শিরোনাম আবশ্যক' : 'Course title is required';
      setCourseFormError(msg);
      showToast(msg, 'error');
      return;
    }

    // Validate & clean resources (ignore completely blank placeholder rows; require URL if name is provided)
    const nonEmptyCourseResources = (editCourseForm.resources || [])
      .map((res) => ({
        ...res,
        name: (res.name || '').trim(),
        url: (res.url || '').trim(),
      }))
      .filter((res) => Boolean(res.name || res.url));

    for (const res of nonEmptyCourseResources) {
      if (res.enabled && !res.url) {
        const msg = language === 'bn' ? 'সবগুলো সক্রিয় রিসোর্সের ইউআরএল প্রদান করুন' : 'Please provide a URL for all enabled resources';
        setCourseFormError(msg);
        showToast(msg, 'error');
        return;
      }
    }

    setIsSaving(true);
    try {
      const selectedCat = findCategoryForCourseForm(editCourseForm.categoryId, editCourseForm.category);
      const hasDivs = categoryHasDivisionsEnabled(selectedCat);
      const selectedDiv =
        selectedCat && hasDivs && editCourseForm.divisionId
          ? getSelectableDivisionsForCategory(selectedCat, editCourseForm.divisionId).find(
              (d) => d.id === editCourseForm.divisionId
            ) || null
          : null;
      const catLabelBn = selectedCat ? selectedCat.nameBn : (editCourseForm.categoryLabelBn || editCourseForm.category);
      const catLabelEn = selectedCat ? selectedCat.nameEn : (editCourseForm.categoryLabelEn || editCourseForm.category);
      const catName = selectedCat ? (selectedCat.name || selectedCat.nameEn || selectedCat.nameBn || '') : null;

      const cleanInstructorName = (editCourseForm.instructorName || '').trim();
      const cleanInstructorTitle = (editCourseForm.instructorTitle || '').trim();
      const cleanInstructorAvatar = (editCourseForm.instructorAvatar || '').trim();

      const numPrice = Math.max(0, Number(editCourseForm.price) || 0);
      const numDiscount = Math.max(0, Number(editCourseForm.discountPrice) || 0);

      // Selling/Offer Price is what users pay; Regular Price is strikethrough/reference price
      const finalDiscountPrice = numDiscount > 0 ? numDiscount : numPrice;
      const finalRegularPrice = numPrice > 0 ? Math.max(numPrice, finalDiscountPrice) : finalDiscountPrice;

      const mergedSubjects = mergeDraftChaptersIntoCourseSubjects({
        courseId: targetCourse.id,
        existingSubjects: targetCourse.subjects || [],
        draftChapters: queuedCourseChapters,
      });

      const updatedCourse = buildSafeCourse({
        ...targetCourse,
        id: targetCourse.id, // Strictly ensure the exact target course document ID is preserved
        title: cleanTitle || cleanTitleBn,
        titleBn: cleanTitleBn || cleanTitle,
        categoryId: selectedCat?.id || null,
        categoryName: catName,
        divisionId: selectedDiv?.id || null,
        divisionName: selectedDiv?.name || null,
        libraryId: buildCourseLibraryId(selectedCat?.id, hasDivs, selectedDiv?.id),
        category: editCourseForm.category,
        categoryLabelBn: catLabelBn,
        categoryLabelEn: catLabelEn,
        price: finalRegularPrice,
        discountPrice: finalDiscountPrice,
        thumbnail: formatGoogleDriveImageUrl(editCourseForm.thumbnail || targetCourse.thumbnail || ''),
        description: editCourseForm.description || '',
        descriptionBn: editCourseForm.descriptionBn || '',
        shortDescription: editCourseForm.shortDescription || '',
        shortDescriptionBn: editCourseForm.shortDescriptionBn || '',
        enrolledCount: Math.max(0, Number(editCourseForm.enrolledCount) || 0),
        telegramGroupLink: (editCourseForm.telegramGroupLink || '').trim(),
        telegramChannelLink: (editCourseForm.telegramChannelLink || '').trim(),
        resourceGroupName: editCourseForm.resourceGroupName?.trim() || '',
        resources: nonEmptyCourseResources.filter((r) => Boolean(r.url)),
        isDemo: Boolean(editCourseForm.isDemo),
        referralEnabled: Boolean(editCourseForm.referralEnabled),
        studentDiscountType: editCourseForm.studentDiscountType || 'percentage',
        studentDiscountValue: Math.max(0, Number(editCourseForm.studentDiscountValue) || 0),
        referrerCommissionType: editCourseForm.referrerCommissionType || 'percentage',
        referrerCommissionValue: Math.max(0, Number(editCourseForm.referrerCommissionValue) || 0),
        referralCommissionEnabled: Boolean(editCourseForm.referralEnabled),
        referralDiscountEnabled: Boolean(editCourseForm.referralEnabled),
        instructorName: cleanInstructorName,
        instructor: {
          ...(targetCourse.instructor || {}),
          id: targetCourse.instructor?.id || `inst_${Date.now()}`,
          name: cleanInstructorName,
          title: cleanInstructorTitle,
          avatarUrl: cleanInstructorAvatar || targetCourse.instructor?.avatarUrl || '',
          institution: targetCourse.instructor?.institution || '',
        },
        // Strictly preserve all existing subjects, chapters, lectures, PDFs, notes & slides while merging newly selected chapters
        subjects: mergedSubjects,
        subjectsCount: mergedSubjects.length,
        classesCount: targetCourse.classesCount || 0,
        slidesCount: targetCourse.slidesCount || 0,
      });

      console.log(`[Admin Course Manager] Saving edits for course ID: "${targetCourse.id}" ("${updatedCourse.title}")`);

      const success = await onUpdateCourse(targetCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setEditingCourse(null);
        setQueuedCourseChapters([]);
        setCourseFormError(null);
        setIsEditCourseModalOpen(false);
        showToast(
          language === 'bn'
            ? `কোর্স আপডেট হয়েছে${queuedCourseChapters.length > 0 ? ` (+${queuedCourseChapters.length} টি অধ্যায়)` : ''}`
            : `Course updated${queuedCourseChapters.length > 0 ? ` (+${queuedCourseChapters.length} chapter(s))` : ''}`,
          'success'
        );
      } else {
        setCourseFormError(
          language === 'bn'
            ? 'কোর্স আপডেট সংরক্ষণ ব্যর্থ হয়েছে। আপনার সব পরিবর্তন ও নির্বাচিত অধ্যায় অপরিবর্তিত রাখা হয়েছে, পুনরায় চেষ্টা করুন।'
            : 'Failed to save course changes. Your inputs and queued chapters remain intact — please retry.'
        );
      }
    } catch (err: any) {
      console.error('Error updating course:', err);
      const errMsg = err?.message || 'Failed to update course';
      setCourseFormError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDeleteCourse = async () => {
    if (!courseToDelete) return;
    setIsDeletingCourse(true);
    try {
      const success = await onDeleteCourse(courseToDelete.id);
      if (success) {
        setCourseToDelete(null);
      }
    } catch (err: any) {
      console.error('Delete course error:', err);
      showToast(err?.message || 'Failed to delete course', 'error');
    } finally {
      setIsDeletingCourse(false);
    }
  };

  const handleOpenRoutineModal = (course: Course) => {
    setRoutineTargetCourse(course);
    setIsRoutineModalOpen(true);
  };

  const handleRoutineUpdated = async (routine: CourseRoutine | null) => {
    if (!routineTargetCourse) return;
    const latestCourse = getLatestCourse(routineTargetCourse.id) || routineTargetCourse;
    try {
      const updatedCourse = buildSafeCourse({
        ...latestCourse,
        routine,
      });

      const success = await onUpdateCourse(latestCourse.id, updatedCourse);
      if (!success) {
        throw new Error('Failed to save routine update to Firebase');
      }
      if (selectedCourse?.id === latestCourse.id) {
        setSelectedCourse(updatedCourse);
      }
      setRoutineTargetCourse(updatedCourse);
    } catch (err: any) {
      console.error('[AdminCourseManagerTab] Error updating course routine:', err);
      showToast(err?.message || 'কোর্স রুটিন আপডেট ব্যর্থ হয়েছে', 'error');
      throw err;
    }
  };

  // ==========================================
  // 2. SUBJECT OPERATIONS (Library Multi-Select + Manual Add, Edit, Delete)
  // ==========================================
  const handleOpenCreateSubject = () => {
    setSubjectNameInput('');
    setQueuedModalSubjects([]);
    setSubjectModalError(null);
    setIsCreateSubjectModalOpen(true);
  };

  const handleCreateSubjectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubjectModalError(null);
    if (!selectedCourse) return;

    const existingSubs = selectedCourse.subjects || [];
    const effectiveDrafts: DraftCourseSubjectItem[] = [...queuedModalSubjects];
    const cleanManualName = subjectNameInput.trim().replace(/\s+/g, ' ');

    if (cleanManualName) {
      const dupCheck = isSubjectTitleInCourse({
        existingSubjects: existingSubs,
        subjectTitle: cleanManualName,
        queuedSubjects: effectiveDrafts,
      });
      if (dupCheck.existsSaved || dupCheck.existsQueued) {
        setSubjectModalError(
          language === 'bn'
            ? `"${cleanManualName}" সাবজেক্টটি ইতিমধ্যেই যুক্ত আছে। অনুগ্রহ করে ডুপ্লিকেট বাদ দিন।`
            : `"${cleanManualName}" is already in this course or selected list.`
        );
        return;
      }
      effectiveDrafts.push({
        id: `draft_sub_man_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: cleanManualName,
        source: 'manual',
      });
    }

    if (effectiveDrafts.length === 0) {
      setSubjectModalError(
        language === 'bn'
          ? 'অনুগ্রহ করে লাইব্রেরি থেকে অন্তত একটি সাবজেক্ট বাছাই করুন অথবা ম্যানুয়াল নাম লিখুন।'
          : 'Please select at least one Subject from the Library or enter a manual Subject name.'
      );
      return;
    }

    setIsSaving(true);
    try {
      const { updatedSubjects, addedSubjectIds } = mergeDraftSubjectsIntoCourseSubjects({
        courseId: selectedCourse.id,
        existingSubjects: existingSubs,
        draftSubjects: effectiveDrafts,
      });

      if (addedSubjectIds.length === 0) {
        setSubjectModalError(
          language === 'bn'
            ? 'নির্বাচিত সাবজেক্টগুলো ইতিমধ্যেই এই কোর্সে রয়েছে।'
            : 'All selected subjects already exist in this course.'
        );
        setIsSaving(false);
        return;
      }

      const updatedCourse = buildSafeCourse({
        ...selectedCourse,
        subjects: updatedSubjects,
      });

      const success = await onUpdateCourse(selectedCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setExpandedSubjects((prev) => {
          const next = { ...prev };
          addedSubjectIds.forEach((sid) => {
            next[sid] = true;
          });
          return next;
        });
        setIsCreateSubjectModalOpen(false);
        setSubjectNameInput('');
        setQueuedModalSubjects([]);
        setSubjectModalError(null);
        showToast(
          language === 'bn'
            ? `${addedSubjectIds.length} টি সাবজেক্ট সফলভাবে যুক্ত হয়েছে`
            : `${addedSubjectIds.length} subject(s) added successfully`,
          'success'
        );
      } else {
        setSubjectModalError(
          language === 'bn'
            ? 'সাবজেক্ট সংরক্ষণ ব্যর্থ হয়েছে। আপনার বাছাই ও ইনপুট সংরক্ষিত আছে — পুনরায় চেষ্টা করুন।'
            : 'Failed to save subjects. Your selections are preserved — please retry.'
        );
      }
    } catch (err: any) {
      console.error('Error creating subject:', err);
      const msg = err?.message || 'Failed to create subject';
      setSubjectModalError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenEditSubject = (sub: Subject) => {
    setEditingSubject({ id: sub.id, title: sub.title || sub.titleBn || '' });
    setSubjectNameInput(sub.title || sub.titleBn || '');
    setIsEditSubjectModalOpen(true);
  };

  const handleEditSubjectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const latestCourse = getLatestCourse(selectedCourse?.id);
    if (!latestCourse || !editingSubject) return;
    const cleanName = subjectNameInput.trim();
    if (!cleanName) {
      showToast(language === 'bn' ? 'বিষয়ের নাম আবশ্যক' : 'Subject name is required', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const updatedSubjects = (latestCourse.subjects || []).map((sub) => {
        if (sub.id === editingSubject.id) {
          return buildSafeSubject({
            ...sub,
            title: cleanName,
            titleBn: cleanName,
          });
        }
        return buildSafeSubject(sub);
      });

      const updatedCourse = buildSafeCourse({
        ...latestCourse,
        subjects: updatedSubjects,
      });

      const success = await onUpdateCourse(latestCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setIsEditSubjectModalOpen(false);
        setEditingSubject(null);
        setSubjectNameInput('');
      }
    } catch (err: any) {
      console.error('Error editing subject:', err);
      showToast(err?.message || 'Failed to update subject', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDeleteSubject = async () => {
    const latestCourse = getLatestCourse(selectedCourse?.id);
    if (!latestCourse || !subjectToDelete) return;
    setIsDeletingSubject(true);
    try {
      const remaining = (latestCourse.subjects || []).filter((s) => s.id !== subjectToDelete.id);
      const updatedSubjects = remaining.map((s, idx) =>
        buildSafeSubject({
          ...s,
          order: idx + 1,
          sortOrder: idx + 1,
        })
      );

      const updatedCourse = buildSafeCourse({
        ...latestCourse,
        subjects: updatedSubjects,
      });

      const success = await onUpdateCourse(latestCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setSubjectToDelete(null);
      }
    } catch (err: any) {
      console.error('Error deleting subject:', err);
      showToast(err?.message || 'Failed to delete subject', 'error');
    } finally {
      setIsDeletingSubject(false);
    }
  };

  // Subject Reordering Handlers
  const handleSaveSubjectOrder = async (reorderedSubjects: Subject[]) => {
    const latestCourse = getLatestCourse(selectedCourse?.id);
    if (!latestCourse) return;
    setIsSavingSubjectOrder(true);
    try {
      const updatedSubjects = reorderedSubjects.map((sub, idx) =>
        buildSafeSubject({
          ...sub,
          courseId: latestCourse.id,
          order: idx + 1,
          sortOrder: idx + 1,
        })
      );

      const updatedCourse = buildSafeCourse({
        ...latestCourse,
        subjects: updatedSubjects,
      });

      const success = await onUpdateCourse(latestCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        showToast(
          language === 'bn' ? 'বিষয়সমূহের ক্রম সফলভাবে হালনাগাদ করা হয়েছে' : 'Subject order updated successfully',
          'success'
        );
        setIsReorderSubjectsModalOpen(false);
      }
    } catch (err: any) {
      console.error('Error saving subject order:', err);
      showToast(err?.message || 'Failed to save subject order', 'error');
    } finally {
      setIsSavingSubjectOrder(false);
    }
  };

  const handleQuickMoveSubject = async (subjectId: string, direction: 'up' | 'down') => {
    const latestCourse = getLatestCourse(selectedCourse?.id);
    if (!latestCourse || !latestCourse.subjects) return;
    const currentList = [...latestCourse.subjects];
    const idx = currentList.findIndex((s) => s.id === subjectId);
    if (idx === -1) return;
    if (direction === 'up' && idx === 0) return;
    if (direction === 'down' && idx === currentList.length - 1) return;

    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    const temp = currentList[idx];
    currentList[idx] = currentList[targetIdx];
    currentList[targetIdx] = temp;

    const updatedSubjects = currentList.map((s, i) =>
      buildSafeSubject({
        ...s,
        order: i + 1,
        sortOrder: i + 1,
      })
    );

    const updatedCourse = buildSafeCourse({
      ...latestCourse,
      subjects: updatedSubjects,
    });

    const success = await onUpdateCourse(latestCourse.id, updatedCourse);
    if (success) {
      setSelectedCourse(updatedCourse);
      showToast(
        language === 'bn' ? 'বিষয়ের ক্রম পরিবর্তিত হয়েছে' : 'Subject order changed',
        'success'
      );
    }
  };

  // ==========================================
  // 3. CHAPTER OPERATIONS (Exact Name, Edit, Delete)
  // ==========================================
  const handleOpenCreateChapter = (sub: Subject) => {
    setTargetSubjectForChapter({ id: sub.id, title: sub.title || sub.titleBn || '' });
    setChapterNameInput('');
    setChapterModalQueued([]);
    setChapterModalError(null);
    setIsCreateChapterModalOpen(true);
  };

  const handleCreateChapterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setChapterModalError(null);
    if (!selectedCourse || !targetSubjectForChapter) return;

    const cleanFallbackName = chapterNameInput.trim().replace(/\s+/g, ' ');
    const effectiveDrafts: DraftCourseChapterItem[] = [...chapterModalQueued];

    if (cleanFallbackName) {
      const chapCheck = isChapterTitleInCourseSubject({
        existingSubjects: selectedCourse.subjects || [],
        targetSubjectId: targetSubjectForChapter.id,
        targetSubjectName: targetSubjectForChapter.title,
        chapterTitle: cleanFallbackName,
        queuedChapters: effectiveDrafts,
      });
      if (chapCheck.existsSaved || chapCheck.existsQueued) {
        setChapterModalError(
          language === 'bn'
            ? `"${cleanFallbackName}" অধ্যায়টি ইতিমধ্যেই যুক্ত আছে। অনুগ্রহ করে ডুপ্লিকেট বাদ দিন।`
            : `"${cleanFallbackName}" already exists or is already selected.`
        );
        return;
      }
      effectiveDrafts.push({
        id: `draft_man_${Date.now()}`,
        subjectName: targetSubjectForChapter.title,
        targetSubjectId: targetSubjectForChapter.id,
        title: cleanFallbackName,
        source: 'manual',
      });
    }

    if (effectiveDrafts.length === 0) {
      setChapterModalError(
        language === 'bn'
          ? 'অনুগ্রহ করে চ্যাপ্টার লাইব্রেরি থেকে অন্তত একটি অধ্যায় বাছাই করুন অথবা ম্যানুয়ালি নাম লিখুন।'
          : 'Please select at least one chapter from the library or enter a manual chapter name.'
      );
      return;
    }

    setIsSaving(true);
    try {
      const mergedSubjects = mergeDraftChaptersIntoCourseSubjects({
        courseId: selectedCourse.id,
        existingSubjects: selectedCourse.subjects || [],
        draftChapters: effectiveDrafts,
      });

      const targetSubBefore = (selectedCourse.subjects || []).find((s) => s.id === targetSubjectForChapter.id);
      const beforeChapterIds = new Set((targetSubBefore?.chapters || []).map((c) => c.id));
      const targetSubAfter = mergedSubjects.find((s) => s.id === targetSubjectForChapter.id);
      const newlyCreatedIds = (targetSubAfter?.chapters || [])
        .filter((c) => !beforeChapterIds.has(c.id))
        .map((c) => c.id);

      const updatedCourse = buildSafeCourse({
        ...selectedCourse,
        subjects: mergedSubjects,
      });

      const success = await onUpdateCourse(selectedCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setExpandedChapters((prev) => {
          const next = { ...prev };
          newlyCreatedIds.forEach((cid) => {
            next[cid] = true;
          });
          return next;
        });
        setIsCreateChapterModalOpen(false);
        setTargetSubjectForChapter(null);
        setChapterNameInput('');
        setChapterModalQueued([]);
        setChapterModalError(null);
        showToast(
          language === 'bn'
            ? `${newlyCreatedIds.length || effectiveDrafts.length} টি অধ্যায় সফলভাবে যুক্ত হয়েছে`
            : `${newlyCreatedIds.length || effectiveDrafts.length} chapter(s) added successfully`,
          'success'
        );
      } else {
        setChapterModalError(
          language === 'bn'
            ? 'অধ্যায় সংরক্ষণ ব্যর্থ হয়েছে। আপনার বাছাইকৃত অধ্যায়গুলো সংরক্ষিত আছে — পুনরায় চেষ্টা করুন।'
            : 'Failed to save chapters. Your selections are preserved — please retry.'
        );
      }
    } catch (err: any) {
      console.error('Error creating chapter:', err);
      const msg = err?.message || 'Failed to create chapter';
      setChapterModalError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenEditChapter = (subjectId: string, ch: Chapter) => {
    setEditingChapter({ subjectId, id: ch.id, title: ch.title || ch.titleBn || '' });
    setChapterNameInput(ch.title || ch.titleBn || '');
    setIsEditChapterModalOpen(true);
  };

  const handleEditChapterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const latestCourse = getLatestCourse(selectedCourse?.id);
    if (!latestCourse || !editingChapter) return;
    const cleanName = chapterNameInput.trim();
    if (!cleanName) {
      showToast(language === 'bn' ? 'অধ্যায়ের নাম আবশ্যক' : 'Chapter name is required', 'error');
      return;
    }

    setIsSaving(true);
    try {
      const updatedSubjects = (latestCourse.subjects || []).map((sub) => {
        if (sub.id === editingChapter.subjectId) {
          const updatedChapters = (sub.chapters || []).map((ch) => {
            if (ch.id === editingChapter.id) {
              return buildSafeChapter({
                ...ch,
                title: cleanName,
                titleBn: cleanName,
              });
            }
            return buildSafeChapter(ch);
          });
          return buildSafeSubject({
            ...sub,
            chapters: updatedChapters,
          });
        }
        return buildSafeSubject(sub);
      });

      const updatedCourse = buildSafeCourse({
        ...latestCourse,
        subjects: updatedSubjects,
      });

      const success = await onUpdateCourse(latestCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setIsEditChapterModalOpen(false);
        setEditingChapter(null);
        setChapterNameInput('');
      }
    } catch (err: any) {
      console.error('Error editing chapter:', err);
      showToast(err?.message || 'Failed to update chapter', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDeleteChapter = async () => {
    const latestCourse = getLatestCourse(selectedCourse?.id);
    if (!latestCourse || !chapterToDelete) return;
    setIsDeletingChapter(true);
    try {
      const updatedSubjects = (latestCourse.subjects || []).map((sub) => {
        if (sub.id === chapterToDelete.subjectId) {
          const filteredChapters = (sub.chapters || [])
            .filter((ch) => ch.id !== chapterToDelete.chapterId)
            .map((ch) => buildSafeChapter(ch));
          return buildSafeSubject({
            ...sub,
            chapters: filteredChapters,
          });
        }
        return buildSafeSubject(sub);
      });

      const updatedCourse = buildSafeCourse({
        ...latestCourse,
        subjects: updatedSubjects,
      });

      const success = await onUpdateCourse(latestCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setChapterToDelete(null);
      }
    } catch (err: any) {
      console.error('Error deleting chapter:', err);
      showToast(err?.message || 'Failed to delete chapter', 'error');
    } finally {
      setIsDeletingChapter(false);
    }
  };

  // ==========================================
  // 4. LECTURE OPERATIONS (Add, Edit, Delete)
  // ==========================================
  const handleOpenAddLecture = (subjectId: string, chapter: Chapter) => {
    setTargetChapterForLecture({
      subjectId,
      chapterId: chapter.id,
      chapterTitle: chapter.title || chapter.titleBn || '',
    });
    setLectureForm({
      title: '',
      titleBn: '',
      description: '',
      videoUrl: '',
      sourceType: 'youtube',
      sourceLabel: 'Source 1 — Main Lecture',
      sourceLabelBn: 'উৎস ১ — মূল ক্লাস লেকচার',
      sources: [],
      pdfFiles: [],
      slides: [],
      resources: [],
      hasSlide: true,
      slideTitle: '',
      slideTitleBn: '',
      slideUrl: '',
      slideSourceType: 'google_slides',
      isLive: false,
      liveStatus: 'live',
      liveStreamUrl: '',
      liveScheduledAt: '',
      isDemo: false,
    });
    setAddSlideEntry({
      title: '',
      url: '',
      icon: 'FileText',
      description: '',
    });
    setEditingAddSlideIdx(null);
    setLectureAddMode('new');
    setSelectedExistingLectureId((chapter.lectures || chapter.classes || [])[0]?.id || '');
    setLectureTypeInput('regular');
    setQueuedLectures([]);
    setLectureFormError(null);
    setIsAddLectureModalOpen(true);
  };

  // Slide management handlers for Add Modal
  const handleAddOrUpdateSlideInAddForm = () => {
    const rawUrl = addSlideEntry.url.trim();
    const resolvedIcon = (addSlideEntry.icon || 'FileText').trim();
    const rawTitle = addSlideEntry.title.trim() || getDefaultSlideTitleForIcon(resolvedIcon);
    if (!rawUrl) {
      showToast(language === 'bn' ? 'স্লাইড বা ডকুমেন্টের লিংক দিন' : 'Please provide slide or document URL', 'error');
      return;
    }

    if (editingAddSlideIdx !== null) {
      setLectureForm((prev) => {
        const nextSlides = [...prev.slides];
        nextSlides[editingAddSlideIdx] = {
          ...nextSlides[editingAddSlideIdx],
          title: rawTitle,
          titleBn: rawTitle,
          url: rawUrl,
          slideUrl: rawUrl,
          icon: addSlideEntry.icon || 'FileText',
          description: addSlideEntry.description.trim(),
        };
        return {
          ...prev,
          slides: nextSlides,
          hasSlide: true,
          slideTitleBn: nextSlides[0]?.titleBn || '',
          slideUrl: nextSlides[0]?.url || '',
        };
      });
      setEditingAddSlideIdx(null);
    } else {
      const newEntry: ClassSlide = {
        id: `sld_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        title: rawTitle,
        titleBn: rawTitle,
        url: rawUrl,
        slideUrl: rawUrl,
        icon: addSlideEntry.icon || 'FileText',
        description: addSlideEntry.description.trim(),
        sourceType: 'google_slides',
        order: lectureForm.slides.length + 1,
      };
      setLectureForm((prev) => {
        const nextSlides = [...prev.slides, newEntry];
        return {
          ...prev,
          slides: nextSlides,
          hasSlide: true,
          slideTitleBn: nextSlides[0]?.titleBn || '',
          slideUrl: nextSlides[0]?.url || '',
        };
      });
    }

    setAddSlideEntry({
      title: '',
      url: '',
      icon: 'FileText',
      description: '',
    });
  };

  const handleEditSlideInAddForm = (index: number) => {
    const target = lectureForm.slides[index];
    if (!target) return;
    setAddSlideEntry({
      title: target.titleBn || target.title || '',
      url: target.url || target.slideUrl || '',
      icon: target.icon || 'FileText',
      description: target.description || '',
    });
    setEditingAddSlideIdx(index);
  };

  const handleCancelEditSlideInAddForm = () => {
    setAddSlideEntry({
      title: '',
      url: '',
      icon: 'FileText',
      description: '',
    });
    setEditingAddSlideIdx(null);
  };

  const handleDeleteSlideInAddForm = (index: number) => {
    setLectureForm((prev) => {
      const nextSlides = prev.slides.filter((_, i) => i !== index);
      return {
        ...prev,
        slides: nextSlides,
        hasSlide: true,
        slideTitleBn: nextSlides[0]?.titleBn || '',
        slideUrl: nextSlides[0]?.url || '',
      };
    });
    if (editingAddSlideIdx === index) {
      handleCancelEditSlideInAddForm();
    }
  };

  const handleMoveSlideInAddForm = (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= lectureForm.slides.length) return;
    setLectureForm((prev) => {
      const nextSlides = [...prev.slides];
      const temp = nextSlides[index];
      nextSlides[index] = nextSlides[targetIdx];
      nextSlides[targetIdx] = temp;
      return {
        ...prev,
        slides: nextSlides.map((s, idx) => ({ ...s, order: idx + 1 })),
      };
    });
  };

  const handleAddLectureSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLectureFormError(null);
    const latestCourse = getLatestCourse(selectedCourse?.id);
    if (!latestCourse || !targetChapterForLecture) return;

    const targetSub = (latestCourse.subjects || []).find((s) => s.id === targetChapterForLecture.subjectId);
    const targetChap = (targetSub?.chapters || []).find((c) => c.id === targetChapterForLecture.chapterId);
    const existingChapterLectures = (targetChap?.lectures || targetChap?.classes || []).map((l) => buildSafeClassItem(l));
    const chapterHasFullLecture = existingChapterLectures.some((l) => isLectureItemFullLecture(l));

    // Auto-commit any typed slide entry in addSlideEntry even if Admin didn't click "+ এই স্লাইড এন্ট্রি যুক্ত করুন"
    const committedSlidesFromForm = resolveCommittedSlideEntries(
      lectureForm.slides,
      addSlideEntry,
      editingAddSlideIdx
    );
    const cleanExtraSources = (lectureForm.sources || [])
      .map((s) => ({ ...s, url: (s.url || '').trim(), name: (s.name || '').trim(), nameBn: (s.nameBn || '').trim() }))
      .filter((s) => Boolean(s.url));
    const cleanPdfFiles = (lectureForm.pdfFiles || [])
      .map((p) => ({ ...p, url: (p.url || '').trim(), name: (p.name || '').trim() || 'PDF Document' }))
      .filter((p) => Boolean(p.url));
    const cleanResources = (lectureForm.resources || [])
      .map((r) => ({ ...r, url: (r.url || '').trim(), name: (r.name || '').trim() || 'Resource Link' }))
      .filter((r) => Boolean(r.url));

    if (lectureAddMode === 'existing') {
      const chosenExisting = existingChapterLectures.find((l) => l.id === selectedExistingLectureId);
      if (!chosenExisting) {
        setLectureFormError(
          language === 'bn'
            ? 'অনুগ্রহ করে একটি বিদ্যমান লেকচার নির্বাচন করুন।'
            : 'Please select an existing lecture from this chapter.'
        );
        return;
      }

      const cleanVideoUrl = lectureForm.videoUrl.trim();
      let newSlidesToAppend: ClassSlide[] = [...committedSlidesFromForm];
      if (newSlidesToAppend.length === 0 && lectureForm.slideUrl.trim()) {
        const legacyIcon = (addSlideEntry.icon || 'FileText').trim();
        const resolvedLegacyTitle = (lectureForm.slideTitleBn || lectureForm.slideTitle || '').trim() || getDefaultSlideTitleForIcon(legacyIcon);
        newSlidesToAppend = [{
          id: `sld_${chosenExisting.id}_${Date.now()}`,
          classId: chosenExisting.id,
          title: resolvedLegacyTitle,
          titleBn: resolvedLegacyTitle,
          url: lectureForm.slideUrl.trim(),
          slideUrl: lectureForm.slideUrl.trim(),
          sourceType: lectureForm.slideSourceType || 'google_slides',
          icon: legacyIcon,
          order: (chosenExisting.slides || []).length + 1,
        }];
      }

      if (
        !cleanVideoUrl &&
        cleanExtraSources.length === 0 &&
        newSlidesToAppend.length === 0 &&
        cleanPdfFiles.length === 0 &&
        cleanResources.length === 0
      ) {
        setLectureFormError(
          language === 'bn'
            ? 'বিদ্যমান লেকচারে যুক্ত করার জন্য অন্তত একটি ভিডিও ইউআরএল, স্লাইড, PDF বা রিসোর্স দিন।'
            : 'Provide at least a video URL, slide, PDF, or resource link to attach to the existing lecture.'
        );
        return;
      }

      setIsSaving(true);
      try {
        const mergedSources = [...(chosenExisting.sources || [])];
        if (cleanVideoUrl && !mergedSources.some((s) => s.url === cleanVideoUrl)) {
          mergedSources.push({
            id: `src_${chosenExisting.id}_${Date.now()}`,
            name: lectureForm.sourceLabelBn || `Source ${mergedSources.length + 1}`,
            nameBn: lectureForm.sourceLabelBn || `উৎস ${mergedSources.length + 1}`,
            type: lectureForm.sourceType || 'youtube',
            url: cleanVideoUrl,
            order: mergedSources.length + 1,
          });
        }
        cleanExtraSources.forEach((src) => {
          const cleanU = (src.url || '').trim();
          if (cleanU && !mergedSources.some((s) => s.url === cleanU)) {
            mergedSources.push({
              ...src,
              url: cleanU,
              order: mergedSources.length + 1,
            });
          }
        });

        const existingSlides = Array.isArray(chosenExisting.slides)
          ? [...chosenExisting.slides]
          : chosenExisting.slide
          ? [chosenExisting.slide]
          : [];
        const mergedSlides = [...existingSlides];
        newSlidesToAppend.forEach((sld) => {
          const sUrl = (sld.url || sld.slideUrl || '').trim();
          if (sUrl && !mergedSlides.some((ex) => (ex.url || ex.slideUrl || '').trim() === sUrl)) {
            mergedSlides.push(sld);
          }
        });
        const orderedSlides = mergedSlides.map((s, idx) => ({ ...s, order: idx + 1 }));

        const mergedPdfs = [...(chosenExisting.pdfFiles || [])];
        cleanPdfFiles.forEach((pdf) => {
          const pUrl = (pdf.url || '').trim();
          if (pUrl && !mergedPdfs.some((ex) => ex.url.trim() === pUrl)) {
            mergedPdfs.push({ ...pdf, url: pUrl, order: mergedPdfs.length + 1 });
          }
        });

        const mergedResources = [...(chosenExisting.resources || [])];
        cleanResources.forEach((res) => {
          const rUrl = (res.url || '').trim();
          if (rUrl && !mergedResources.some((ex) => ex.url.trim() === rUrl)) {
            mergedResources.push({ ...res, url: rUrl, order: mergedResources.length + 1 });
          }
        });

        const updatedLecture = buildSafeClassItem({
          ...chosenExisting,
          videoUrl: chosenExisting.videoUrl || cleanVideoUrl,
          sources: mergedSources,
          slides: orderedSlides,
          slide: orderedSlides.length > 0 ? orderedSlides[0] : chosenExisting.slide || null,
          pdfFiles: mergedPdfs,
          resources: mergedResources,
          updatedAt: new Date().toISOString(),
        });

        const updatedSubjects = (latestCourse.subjects || []).map((sub) => {
          if (sub.id !== targetChapterForLecture.subjectId) return buildSafeSubject(sub);
          return buildSafeSubject({
            ...sub,
            chapters: (sub.chapters || []).map((ch) => {
              if (ch.id !== targetChapterForLecture.chapterId) return buildSafeChapter(ch);
              return buildSafeChapter({
                ...ch,
                lectures: existingChapterLectures.map((l) => (l.id === chosenExisting.id ? updatedLecture : l)),
              });
            }),
          });
        });

        const updatedCourse = buildSafeCourse({
          ...latestCourse,
          subjects: updatedSubjects,
        });

        const success = await onUpdateCourse(latestCourse.id, updatedCourse);
        if (success) {
          setSelectedCourse(updatedCourse);
          setAddSlideEntry({ title: '', url: '', icon: 'FileText', description: '' });
          setEditingAddSlideIdx(null);
          setIsAddLectureModalOpen(false);
          setTargetChapterForLecture(null);
          showToast(
            language === 'bn' ? 'বিদ্যমান লেকচার সফলভাবে আপডেট হয়েছে' : 'Existing lecture updated successfully',
            'success'
          );
        } else {
          setLectureFormError(
            language === 'bn'
              ? 'লেকচার আপডেট সংরক্ষণ করা যায়নি। আপনার ইনপুট অপরিবর্তিত আছে — পুনরায় চেষ্টা করুন।'
              : 'Failed to update existing lecture. Your inputs are preserved — please retry.'
          );
        }
      } catch (err: any) {
        const msg = err?.message || 'Failed to update lecture';
        setLectureFormError(msg);
        showToast(msg, 'error');
      } finally {
        setIsSaving(false);
      }
      return;
    }

    const effectiveDrafts: DraftLectureSelectionItem[] = [...queuedLectures];
    const cleanManualTitle = (lectureForm.titleBn || lectureForm.title || '').trim().replace(/\s+/g, ' ');

    if (cleanManualTitle) {
      const manualEffectiveType: LectureType =
        lectureTypeInput === 'full' || isLectureItemFullLecture({ title: cleanManualTitle })
          ? 'full'
          : 'regular';

      const dupCheck = isLectureDuplicateInChapter({
        existingLectures: existingChapterLectures,
        queuedLectures: effectiveDrafts,
        title: cleanManualTitle,
        lectureType: manualEffectiveType,
      });

      if (dupCheck.isDuplicate) {
        setLectureFormError(
          language === 'bn'
            ? `"${cleanManualTitle}" ইতিমধ্যেই এই অধ্যায়ে যুক্ত বা নির্বাচিত আছে।`
            : dupCheck.reason || `"${cleanManualTitle}" already exists in this chapter.`
        );
        return;
      }

      const numMatch = cleanManualTitle.match(/\blecture\s*(\d+)\b/i);
      const parsedNum = numMatch ? Number(numMatch[1]) : undefined;
      effectiveDrafts.push({
        id: `draft_lec_man_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        title: cleanManualTitle,
        source: 'manual',
        lectureNumber: manualEffectiveType === 'regular' && parsedNum && parsedNum > 0 ? parsedNum : undefined,
        lectureType: manualEffectiveType,
      });
    }

    if (effectiveDrafts.length === 0) {
      setLectureFormError(
        language === 'bn'
          ? 'অনুগ্রহ করে অন্তত একটি ডিফল্ট লেকচার নির্বাচন করুন অথবা কাস্টম লেকচারের শিরোনাম লিখুন।'
          : 'Please select at least one default lecture option or enter a custom lecture title.'
      );
      return;
    }

    const fullInBatchCount = effectiveDrafts.filter(
      (d) => d.lectureType === 'full' || isLectureItemFullLecture({ title: d.title, lectureType: d.lectureType })
    ).length;

    if (fullInBatchCount > 1 || (fullInBatchCount > 0 && chapterHasFullLecture)) {
      setLectureFormError(
        language === 'bn'
          ? 'প্রতি অধ্যায়ে সর্বোচ্চ ১টি Full Lecture যুক্ত করা যাবে।'
          : 'Only one Full Lecture is allowed per chapter.'
      );
      return;
    }

    setIsSaving(true);
    try {
      const nowBase = Date.now();
      const nowIso = new Date(nowBase).toISOString();
      const isSingleBatch = effectiveDrafts.length === 1;
      const startOrder = existingChapterLectures.length;
      const extractedLiveId = extractYouTubeVideoId(lectureForm.liveStreamUrl);

      const createdLectures: ClassItem[] = effectiveDrafts.map((draft, idx) => {
        const newLectureId = `lec_${nowBase}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
        const rawVideoUrl = (draft.optionalVideoUrl || lectureForm.videoUrl || '').trim();
        const liveResolvedUrl =
          isSingleBatch && extractedLiveId
            ? `https://www.youtube.com/watch?v=${extractedLiveId}`
            : '';
        const effectiveVideoUrl = rawVideoUrl || liveResolvedUrl;

        let effectiveSlides: ClassSlide[] = committedSlidesFromForm.map((sld, sIdx) => ({
          ...sld,
          id: `sld_${newLectureId}_${sIdx + 1}`,
          classId: newLectureId,
          order: sIdx + 1,
        }));
        if (effectiveSlides.length === 0 && lectureForm.slideUrl.trim()) {
          const legacyIcon = (addSlideEntry.icon || 'FileText').trim();
          const resolvedLegacyTitle = (lectureForm.slideTitleBn || lectureForm.slideTitle || '').trim() || getDefaultSlideTitleForIcon(legacyIcon);
          effectiveSlides = [{
            id: `sld_${newLectureId}_1`,
            classId: newLectureId,
            title: resolvedLegacyTitle,
            titleBn: resolvedLegacyTitle,
            url: lectureForm.slideUrl.trim(),
            slideUrl: lectureForm.slideUrl.trim(),
            sourceType: lectureForm.slideSourceType || 'google_slides',
            icon: legacyIcon,
            order: 1,
          }];
        }

        const primarySource: ClassSource = {
          id: `src_${newLectureId}_1`,
          name: lectureForm.sourceLabelBn || 'উৎস ১ — মূল ক্লাস লেকচার',
          nameBn: lectureForm.sourceLabelBn || 'উৎস ১ — মূল ক্লাস লেকচার',
          type: lectureForm.sourceType || 'youtube',
          url: effectiveVideoUrl,
          order: 1,
        };

        const extraSourcesCloned = cleanExtraSources.map((src, sIdx) => ({
          ...src,
          id: `src_${newLectureId}_ex_${sIdx + 1}`,
          url: (src.url || '').trim(),
          order: sIdx + 2,
        }));

        const sourcesList: ClassSource[] = effectiveVideoUrl
          ? [primarySource, ...extraSourcesCloned.filter((s) => s.url !== effectiveVideoUrl)]
          : extraSourcesCloned;

        const pdfsCloned = cleanPdfFiles.map((pdf, pIdx) => ({
          ...pdf,
          id: `pdf_${newLectureId}_${pIdx + 1}`,
          order: pIdx + 1,
        }));

        const resourcesCloned = cleanResources.map((res, rIdx) => ({
          ...res,
          id: `res_${newLectureId}_${rIdx + 1}`,
          order: rIdx + 1,
        }));

        return buildSafeClassItem({
          id: newLectureId,
          courseId: latestCourse.id,
          subjectId: targetChapterForLecture.subjectId,
          chapterId: targetChapterForLecture.chapterId,
          title: draft.title,
          titleBn: draft.title,
          description: lectureForm.description || '',
          descriptionBn: lectureForm.description || '',
          lectureNumber: draft.lectureNumber,
          lectureType: draft.lectureType,
          order: startOrder + idx + 1,
          sourceType: lectureForm.sourceType || 'youtube',
          sourceLabel: lectureForm.sourceLabelBn || 'উৎস ১ — মূল ক্লাস লেকচার',
          sources: sourcesList,
          pdfFiles: pdfsCloned,
          slide: effectiveSlides.length > 0 ? effectiveSlides[0] : null,
          slides: effectiveSlides,
          resources: resourcesCloned,
          isCompleted: false,
          isLive: isSingleBatch ? Boolean(lectureForm.isLive && (lectureForm.liveStatus === 'live' || !lectureForm.liveStatus)) : false,
          liveStatus: isSingleBatch && lectureForm.isLive ? (lectureForm.liveStatus || 'live') : 'ended',
          liveStreamUrl: isSingleBatch ? (liveResolvedUrl || (lectureForm.liveStreamUrl || '').trim()) : '',
          videoUrl: effectiveVideoUrl,
          liveScheduledAt: isSingleBatch ? (lectureForm.liveScheduledAt || '').trim() : '',
          isDemo: Boolean(lectureForm.isDemo),
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      });

      const updatedSubjects = (latestCourse.subjects || []).map((sub) => {
        if (sub.id === targetChapterForLecture.subjectId) {
          const updatedChapters = (sub.chapters || []).map((ch) => {
            if (ch.id === targetChapterForLecture.chapterId) {
              const currentLectures = (ch.lectures || ch.classes || []).map((l) => buildSafeClassItem(l));
              return buildSafeChapter({
                ...ch,
                lectures: [...currentLectures, ...createdLectures],
              });
            }
            return buildSafeChapter(ch);
          });
          return buildSafeSubject({
            ...sub,
            chapters: updatedChapters,
          });
        }
        return buildSafeSubject(sub);
      });

      const updatedCourse = buildSafeCourse({
        ...latestCourse,
        subjects: updatedSubjects,
      });

      const success = await onUpdateCourse(latestCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setAddSlideEntry({ title: '', url: '', icon: 'FileText', description: '' });
        setEditingAddSlideIdx(null);
        setIsAddLectureModalOpen(false);
        setQueuedLectures([]);
        setTargetChapterForLecture(null);
        showToast(
          language === 'bn'
            ? `${createdLectures.length} টি লেকচার সফলভাবে যুক্ত হয়েছে`
            : `${createdLectures.length} lecture(s) successfully added`,
          'success'
        );

        createdLectures.forEach((createdLec) => {
          sendNewClassNotification({
            courseId: latestCourse.id,
            courseTitle: latestCourse.title,
            courseTitleBn: latestCourse.titleBn,
            chapterId: targetChapterForLecture.chapterId,
            chapterTitle: targetChapterForLecture.chapterTitle,
            lecture: createdLec,
            adminUid: currentUser?.uid,
          }).catch((notifErr) => {
            console.warn('[AdminCourseManagerTab] Automatic push notification notice:', notifErr);
          });

          if (createdLec.slides && createdLec.slides.length > 0 && createdLec.slides[0]?.url) {
            triggerAutomaticLectureQuizGeneration({
              courseId: latestCourse.id,
              subjectId: targetChapterForLecture.subjectId,
              chapterId: targetChapterForLecture.chapterId,
              lecture: createdLec,
              adminEmail: currentUser?.email || 'Admin',
              force: true,
              onStatusChange: (status) => {
                setLectureQuizStatuses((prev) => ({
                  ...prev,
                  [createdLec.id]: status,
                }));
              },
            });
          }
        });
      } else {
        setLectureFormError(
          language === 'bn'
            ? 'লেকচার সংরক্ষণ ব্যর্থ হয়েছে। আপনার ইনপুট অপরিবর্তিত আছে — পুনরায় চেষ্টা করুন।'
            : 'Failed to save lecture. Your inputs are preserved — please retry.'
        );
      }
    } catch (err: any) {
      console.error('Error adding lecture:', err);
      const errMsg = err?.message || 'Failed to add lecture';
      setLectureFormError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleOpenEditLecture = (subjectId: string, chapterId: string, lecture: ClassItem) => {
    setEditingLecture({ subjectId, chapterId, lecture });
    const firstSrc = lecture.sources?.[0];
    const resolvedPrimaryUrl = (lecture.videoUrl || firstSrc?.url || '').trim();
    const extraOnlySources = Array.isArray(lecture.sources)
      ? lecture.sources.filter((s, idx) => !(idx === 0 && (s.url || '').trim() === resolvedPrimaryUrl))
      : [];
    const initialSlides: ClassSlide[] = Array.isArray(lecture.slides) && lecture.slides.length > 0
      ? [...lecture.slides]
      : (lecture.slide ? [lecture.slide] : []);

    setEditLectureForm({
      title: lecture.title || lecture.titleBn || '',
      titleBn: lecture.titleBn || lecture.title || '',
      description: lecture.descriptionBn || lecture.description || '',
      videoUrl: resolvedPrimaryUrl,
      sourceType: lecture.sourceType || firstSrc?.type || 'youtube',
      sourceLabelBn: lecture.sourceLabel || firstSrc?.nameBn || firstSrc?.name || 'উৎস ১ — মূল ক্লাস লেকচার',
      sources: extraOnlySources,
      pdfFiles: Array.isArray(lecture.pdfFiles) ? [...lecture.pdfFiles] : [],
      slides: initialSlides,
      resources: Array.isArray(lecture.resources) ? [...lecture.resources] : [],
      hasSlide: true,
      slideTitleBn: initialSlides[0]?.titleBn || initialSlides[0]?.title || '',
      slideUrl: initialSlides[0]?.url || initialSlides[0]?.slideUrl || '',
      isLive: Boolean(lecture.isLive || lecture.liveStatus === 'live' || lecture.liveStatus === 'upcoming'),
      liveStatus: lecture.liveStatus || (lecture.isLive ? 'live' : 'ended'),
      liveStreamUrl: lecture.liveStreamUrl || '',
      liveScheduledAt: lecture.liveScheduledAt || '',
      isDemo: Boolean(lecture.isDemo),
    });
    setEditSlideEntry({
      title: '',
      url: '',
      icon: 'FileText',
      description: '',
    });
    setEditingEditSlideIdx(null);
    setLectureFormError(null);
    setIsEditLectureModalOpen(true);
  };

  // Slide management handlers for Edit Modal
  const handleAddOrUpdateSlideInEditForm = () => {
    const rawUrl = editSlideEntry.url.trim();
    const resolvedIcon = (editSlideEntry.icon || 'FileText').trim();
    const rawTitle = editSlideEntry.title.trim() || getDefaultSlideTitleForIcon(resolvedIcon);
    if (!rawUrl) {
      showToast(language === 'bn' ? 'স্লাইড বা ডকুমেন্টের লিংক দিন' : 'Please provide slide or document URL', 'error');
      return;
    }

    if (editingEditSlideIdx !== null) {
      setEditLectureForm((prev) => {
        const nextSlides = [...prev.slides];
        nextSlides[editingEditSlideIdx] = {
          ...nextSlides[editingEditSlideIdx],
          title: rawTitle,
          titleBn: rawTitle,
          url: rawUrl,
          slideUrl: rawUrl,
          icon: editSlideEntry.icon || 'FileText',
          description: editSlideEntry.description.trim(),
        };
        return {
          ...prev,
          slides: nextSlides,
          hasSlide: true,
          slideTitleBn: nextSlides[0]?.titleBn || '',
          slideUrl: nextSlides[0]?.url || '',
        };
      });
      setEditingEditSlideIdx(null);
    } else {
      const newEntry: ClassSlide = {
        id: `sld_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        title: rawTitle,
        titleBn: rawTitle,
        url: rawUrl,
        slideUrl: rawUrl,
        icon: editSlideEntry.icon || 'FileText',
        description: editSlideEntry.description.trim(),
        sourceType: 'google_slides',
        order: editLectureForm.slides.length + 1,
      };
      setEditLectureForm((prev) => {
        const nextSlides = [...prev.slides, newEntry];
        return {
          ...prev,
          slides: nextSlides,
          hasSlide: true,
          slideTitleBn: nextSlides[0]?.titleBn || '',
          slideUrl: nextSlides[0]?.url || '',
        };
      });
    }

    setEditSlideEntry({
      title: '',
      url: '',
      icon: 'FileText',
      description: '',
    });
  };

  const handleEditSlideInEditForm = (index: number) => {
    const target = editLectureForm.slides[index];
    if (!target) return;
    setEditSlideEntry({
      title: target.titleBn || target.title || '',
      url: target.url || target.slideUrl || '',
      icon: target.icon || 'FileText',
      description: target.description || '',
    });
    setEditingEditSlideIdx(index);
  };

  const handleCancelEditSlideInEditForm = () => {
    setEditSlideEntry({
      title: '',
      url: '',
      icon: 'FileText',
      description: '',
    });
    setEditingEditSlideIdx(null);
  };

  const handleDeleteSlideInEditForm = (index: number) => {
    setEditLectureForm((prev) => {
      const nextSlides = prev.slides.filter((_, i) => i !== index);
      return {
        ...prev,
        slides: nextSlides,
        hasSlide: true,
        slideTitleBn: nextSlides[0]?.titleBn || '',
        slideUrl: nextSlides[0]?.url || '',
      };
    });
    if (editingEditSlideIdx === index) {
      handleCancelEditSlideInEditForm();
    }
  };

  const handleMoveSlideInEditForm = (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= editLectureForm.slides.length) return;
    setEditLectureForm((prev) => {
      const nextSlides = [...prev.slides];
      const temp = nextSlides[index];
      nextSlides[index] = nextSlides[targetIdx];
      nextSlides[targetIdx] = temp;
      return {
        ...prev,
        slides: nextSlides.map((s, idx) => ({ ...s, order: idx + 1 })),
      };
    });
  };

  const handleEditLectureSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLectureFormError(null);
    const latestCourse = getLatestCourse(selectedCourse?.id);
    if (!latestCourse || !editingLecture) return;
    const cleanTitle = (editLectureForm.titleBn || editLectureForm.title || '').trim();
    if (!cleanTitle) {
      const msg = language === 'bn' ? 'লেকচারের শিরোনাম আবশ্যক' : 'Lecture title is required';
      setLectureFormError(msg);
      showToast(msg, 'error');
      return;
    }

    setIsSaving(true);
    try {
      const { subjectId, chapterId, lecture } = editingLecture;
      const cleanVideoUrl = editLectureForm.videoUrl.trim();
      const extractedLiveId = extractYouTubeVideoId(editLectureForm.liveStreamUrl);

      let effectiveSlides = resolveCommittedSlideEntries(
        editLectureForm.slides,
        editSlideEntry,
        editingEditSlideIdx
      );
      if (effectiveSlides.length === 0 && editLectureForm.slideUrl.trim()) {
        const legacyIcon = (editSlideEntry.icon || 'FileText').trim();
        const resolvedLegacyTitle = (editLectureForm.slideTitleBn || '').trim() || getDefaultSlideTitleForIcon(legacyIcon);
        effectiveSlides = [{
          id: lecture.slide?.id || `sld_${lecture.id}`,
          classId: lecture.id,
          title: resolvedLegacyTitle,
          titleBn: resolvedLegacyTitle,
          url: editLectureForm.slideUrl.trim(),
          slideUrl: editLectureForm.slideUrl.trim(),
          sourceType: 'google_slides',
          icon: legacyIcon,
          order: 1,
        }];
      }

      const effectiveRecordedVideoUrl = cleanVideoUrl || (extractedLiveId ? `https://www.youtube.com/watch?v=${extractedLiveId}` : '');
      const primarySource: ClassSource = {
        id: lecture.sources?.[0]?.id || `src_${lecture.id}_1`,
        name: editLectureForm.sourceLabelBn || 'উৎস ১ — মূল ক্লাস লেকচার',
        nameBn: editLectureForm.sourceLabelBn || 'উৎস ১ — মূল ক্লাস লেকচার',
        type: editLectureForm.sourceType || 'youtube',
        url: effectiveRecordedVideoUrl,
        order: 1,
      };
      const extraSources = (editLectureForm.sources || [])
        .map((s) => ({
          ...s,
          url: (s.url || '').trim(),
          name: (s.name || '').trim(),
          nameBn: (s.nameBn || '').trim(),
        }))
        .filter((s) => Boolean(s.url));
      const sourcesList: ClassSource[] = effectiveRecordedVideoUrl
        ? [primarySource, ...extraSources.filter((s) => s.url !== effectiveRecordedVideoUrl && s.id !== primarySource.id)]
        : extraSources;

      const cleanPdfFiles = (editLectureForm.pdfFiles || [])
        .map((p) => ({ ...p, url: (p.url || '').trim(), name: (p.name || '').trim() || 'PDF Document' }))
        .filter((p) => Boolean(p.url));

      const cleanResources = (editLectureForm.resources || [])
        .map((r) => ({ ...r, url: (r.url || '').trim(), name: (r.name || '').trim() || 'Resource Link' }))
        .filter((r) => Boolean(r.url));

      const safeLecture = buildSafeClassItem({
        id: lecture.id,
        courseId: latestCourse.id,
        subjectId,
        chapterId,
        title: cleanTitle,
        titleBn: cleanTitle,
        description: editLectureForm.description || '',
        descriptionBn: editLectureForm.description || '',
        order: lecture.order || 1,
        lectureNumber: lecture.lectureNumber,
        lectureType: lecture.lectureType,
        durationMinutes: lecture.durationMinutes,
        durationSeconds: lecture.durationSeconds,
        videoUrl: effectiveRecordedVideoUrl,
        sourceType: editLectureForm.sourceType || 'youtube',
        sourceLabel: editLectureForm.sourceLabelBn || 'উৎস ১ — মূল ক্লাস লেকচার',
        sources: sourcesList,
        pdfFiles: cleanPdfFiles,
        slide: effectiveSlides.length > 0 ? effectiveSlides[0] : null,
        slides: effectiveSlides,
        resources: cleanResources,
        isCompleted: Boolean(lecture.isCompleted),
        isLive: Boolean(editLectureForm.isLive && (editLectureForm.liveStatus === 'live' || !editLectureForm.liveStatus)),
        liveStatus: editLectureForm.isLive ? (editLectureForm.liveStatus || 'live') : 'ended',
        liveStreamUrl: extractedLiveId ? `https://www.youtube.com/watch?v=${extractedLiveId}` : (editLectureForm.liveStreamUrl || '').trim(),
        liveScheduledAt: (editLectureForm.liveScheduledAt || '').trim(),
        isDemo: Boolean(editLectureForm.isDemo),
        createdAt: lecture.createdAt,
        updatedAt: new Date().toISOString(),
      });

      const updatedSubjects = (latestCourse.subjects || []).map((sub) => {
        if (sub.id === subjectId) {
          const updatedChapters = (sub.chapters || []).map((ch) => {
            if (ch.id === chapterId) {
              const currentLectures = (ch.lectures || ch.classes || []).map((l) =>
                l.id === lecture.id ? safeLecture : buildSafeClassItem(l)
              );
              return buildSafeChapter({
                ...ch,
                lectures: currentLectures,
              });
            }
            return buildSafeChapter(ch);
          });
          return buildSafeSubject({
            ...sub,
            chapters: updatedChapters,
          });
        }
        return buildSafeSubject(sub);
      });

      const updatedCourse = buildSafeCourse({
        ...latestCourse,
        subjects: updatedSubjects,
      });

      const success = await onUpdateCourse(latestCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setEditSlideEntry({ title: '', url: '', icon: 'FileText', description: '' });
        setEditingEditSlideIdx(null);
        setIsEditLectureModalOpen(false);
        setEditingLecture(null);
        showToast(
          language === 'bn'
            ? 'লেকচার সফলভাবে আপডেট করা হয়েছে'
            : 'Lecture successfully updated',
          'success'
        );

        const oldSlideUrl = extractLectureSlideLink(lecture);
        const newSlideUrl = extractLectureSlideLink(safeLecture);
        if (newSlideUrl && newSlideUrl !== oldSlideUrl) {
          triggerAutomaticLectureQuizGeneration({
            courseId: latestCourse.id,
            subjectId,
            chapterId,
            lecture: safeLecture,
            adminEmail: currentUser?.email || 'Admin',
            force: true,
            onStatusChange: (status) => {
              setLectureQuizStatuses((prev) => ({
                ...prev,
                [safeLecture.id]: status,
              }));
            },
          });
        }
      } else {
        setLectureFormError(
          language === 'bn'
            ? 'লেকচারের পরিবর্তন সংরক্ষণ করা যায়নি। আপনার সব তথ্য অপরিবর্তিত আছে — পুনরায় চেষ্টা করুন।'
            : 'Failed to save lecture edits. Your inputs remain intact — please retry.'
        );
      }
    } catch (err: any) {
      console.error('Error editing lecture:', err);
      const errMsg = err?.message || 'Failed to edit lecture';
      setLectureFormError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickLiveAction = async (
    target: { subjectId: string; chapterId: string; lecture: ClassItem },
    status: 'live' | 'upcoming' | 'ended',
    streamUrl?: string,
    scheduledAt?: string
  ) => {
    const latestCourse = getLatestCourse(selectedCourse?.id);
    if (!latestCourse) return;
    setIsSaving(true);
    try {
      const { subjectId, chapterId, lecture } = target;
      const effectiveUrl = streamUrl !== undefined ? streamUrl.trim() : (lecture.liveStreamUrl || lecture.videoUrl || '').trim();
      const extractedVideoId = extractYouTubeVideoId(effectiveUrl);

      const hasLiveUrl = Boolean(effectiveUrl && extractedVideoId);
      const isNowLive = status === 'live' && hasLiveUrl;

      const canonicalYtUrl = extractedVideoId ? `https://www.youtube.com/watch?v=${extractedVideoId}` : effectiveUrl;
      const existingVideoUrl = (lecture.videoUrl || '').trim();
      const recordedVideoUrl = (existingVideoUrl && !existingVideoUrl.includes('dQw4w9WgXcQ'))
        ? existingVideoUrl
        : (canonicalYtUrl || existingVideoUrl);

      const updatedLecture = buildSafeClassItem({
        ...lecture,
        isLive: isNowLive,
        liveStatus: hasLiveUrl ? status : 'ended',
        liveStreamUrl: hasLiveUrl ? (canonicalYtUrl || effectiveUrl) : '',
        videoUrl: recordedVideoUrl,
        liveScheduledAt: scheduledAt !== undefined ? scheduledAt.trim() : (lecture.liveScheduledAt || ''),
        updatedAt: new Date().toISOString(),
      });

      const updatedSubjects = (latestCourse.subjects || []).map((sub) => {
        if (sub.id === subjectId) {
          const updatedChapters = (sub.chapters || []).map((ch) => {
            if (ch.id === chapterId) {
              const currentLectures = (ch.lectures || ch.classes || []).map((l) =>
                l.id === lecture.id ? updatedLecture : buildSafeClassItem(l)
              );
              return buildSafeChapter({
                ...ch,
                lectures: currentLectures,
              });
            }
            return buildSafeChapter(ch);
          });
          return buildSafeSubject({
            ...sub,
            chapters: updatedChapters,
          });
        }
        return buildSafeSubject(sub);
      });

      const updatedCourse = buildSafeCourse({
        ...latestCourse,
        subjects: updatedSubjects,
      });

      const success = await onUpdateCourse(latestCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setLiveQuickTarget(null);
      }
    } catch (err: any) {
      console.error('Error toggling live status:', err);
      showToast(err?.message || 'Failed to update live stream status', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDeleteLecture = async () => {
    const latestCourse = getLatestCourse(selectedCourse?.id);
    if (!latestCourse || !lectureToDelete) return;
    setIsDeletingLecture(true);
    try {
      const { subjectId, chapterId, lectureId } = lectureToDelete;

      const updatedSubjects = (latestCourse.subjects || []).map((sub) => {
        if (sub.id === subjectId) {
          const updatedChapters = (sub.chapters || []).map((ch) => {
            if (ch.id === chapterId) {
              const filteredLectures = (ch.lectures || ch.classes || [])
                .filter((l) => l.id !== lectureId)
                .map((l) => buildSafeClassItem(l));
              return buildSafeChapter({
                ...ch,
                lectures: filteredLectures,
              });
            }
            return buildSafeChapter(ch);
          });
          return buildSafeSubject({
            ...sub,
            chapters: updatedChapters,
          });
        }
        return buildSafeSubject(sub);
      });

      const updatedCourse = buildSafeCourse({
        ...latestCourse,
        subjects: updatedSubjects,
      });

      const success = await onUpdateCourse(latestCourse.id, updatedCourse);
      if (success) {
        setSelectedCourse(updatedCourse);
        setLectureToDelete(null);
      }
    } catch (err: any) {
      console.error('Error deleting lecture:', err);
      showToast(err?.message || 'Failed to delete lecture', 'error');
    } finally {
      setIsDeletingLecture(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-5 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-[var(--text-heading)] flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[var(--brand-primary)]" />
            {t('courseManagerTitle')}
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">{t('courseManagerSubtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            id="btn-open-chapter-library-modal"
            onClick={() => setIsLibraryManagerModalOpen(true)}
            className="px-3.5 py-2.5 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] text-xs font-semibold text-[var(--text-primary)] active:scale-95 transition-all flex items-center gap-2 cursor-pointer"
          >
            <Library className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'চ্যাপ্টার লাইব্রেরি JSON' : 'Chapter Library JSON'}</span>
          </button>
          <button
            id="btn-open-create-course-modal"
            onClick={handleOpenCreateCourse}
            className="px-4 py-2.5 rounded-2xl btn-nexora-primary text-xs font-semibold shadow-md active:scale-95 transition-all flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {t('createNewCourseBtn')}
          </button>
        </div>
      </div>

      {/* Main Grid: Course List & Course Detail / Hierarchy Manager */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Course Selector Sidebar (4 Cols) */}
        <div className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              {t('availableCourses')} ({courses.length})
            </span>
          </div>

          <div className="space-y-2.5 max-h-[700px] overflow-y-auto pr-1">
            {courses.map((course) => {
              const isSelected = selectedCourse?.id === course.id;
              const totalLectures = (course.subjects || []).reduce(
                (sum, s) => sum + (s.classesCount || s.classes?.length || 0),
                0
              );
              const realEnrollment = getCourseRealEnrollmentCount(course.id, course);

              return (
                <div
                  key={course.id}
                  id={`course-card-${course.id}`}
                  onClick={() => setSelectedCourse(course)}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer text-left ${
                    isSelected
                      ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] shadow-sm ring-1 ring-[var(--brand-primary)]/20'
                      : 'bg-[var(--surface-primary)] border border-[var(--border-color)] hover:border-[var(--border-glass)] hover:bg-[var(--surface-secondary)]/50'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <img
                      src={formatGoogleDriveImageUrl(course.thumbnail) || DEFAULT_COURSE_THUMBNAIL}
                      alt={course.title}
                      className="w-14 h-14 rounded-xl object-cover bg-[var(--surface-secondary)] shrink-0 border border-[var(--border-color)]"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.src = DEFAULT_COURSE_THUMBNAIL;
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/20 font-inter">
                          {course.courseType || 'HSC'}
                        </span>
                        <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                          {course.subjects?.length || 0} {t('subjectsCountUnit')}
                        </span>
                        <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                          • {totalLectures} {t('lecturesCountUnit')}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-[var(--text-heading)] truncate mt-1">
                        {language === 'bn' && course.titleBn ? course.titleBn : course.title}
                      </h4>
                      <div className="flex items-center gap-1 text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                        <User className="w-3 h-3 text-[var(--brand-primary)] shrink-0" />
                        <span className="truncate font-medium text-[var(--text-secondary)]">
                          {(course.instructorName || course.instructor?.name || '').trim() || t('instructorNotAssigned')}
                        </span>
                      </div>
                      <div className="flex items-center justify-between mt-1">
                        <span className="text-xs font-semibold text-[var(--brand-primary)] font-inter">
                          {course.currency}
                          {course.discountPrice || course.price}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            id={`btn-routine-course-${course.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenRoutineModal(course);
                            }}
                            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                              course.routine?.fileUrl
                                ? 'border dark:text-emerald-300 dark:bg-emerald-950/30 dark:border-emerald-800/40'
                                : 'text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--brand-soft)]'
                            }`}
                            style={
                              !isDark && course.routine?.fileUrl
                                ? { color: '#15803D', backgroundColor: '#DCFCE7', borderColor: '#BBF7D0' }
                                : undefined
                            }
                            title="কোর্স রুটিন (Routine)"
                          >
                            <Calendar className="w-3.5 h-3.5" />
                          </button>
                          <button
                            id={`btn-edit-course-${course.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenEditCourse(course);
                            }}
                            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] rounded-lg transition-colors cursor-pointer"
                            title={t('editCourseBtn')}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            id={`btn-delete-course-${course.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setCourseToDelete({ id: course.id, title: course.titleBn || course.title });
                            }}
                            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--error-text)] hover:bg-[var(--error-soft)] rounded-lg transition-colors cursor-pointer"
                            title="Delete Course"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Real Enrollment Info */}
                      <div className="flex items-center gap-1.5 mt-2 pt-1.5 border-t border-[var(--border-color)]/60 text-[10px] flex-wrap font-mixed">
                        <span className="flex items-center gap-1 font-semibold text-[var(--text-secondary)]">
                          <Users className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                          <span>ভর্তি: <strong className="font-inter text-emerald-600 dark:text-emerald-400">{realEnrollment}</strong> জন</span>
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Selected Course Hierarchy Manager (8 Cols) */}
        <div className="lg:col-span-8 space-y-4">
          {selectedCourse ? (
            <div className="bg-[var(--surface-primary)] rounded-3xl border border-[var(--border-color)] p-5 sm:p-6 shadow-sm space-y-6">
              {/* Active Course Banner */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--border-color)]">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/20 font-inter">
                      {selectedCourse.categoryLabelBn || selectedCourse.courseType || 'HSC'}
                    </span>
                    <span className="text-xs text-[var(--text-muted)]">
                      ID: <span className="font-mono text-[var(--text-secondary)]">{selectedCourse.id}</span>
                    </span>
                  </div>
                  <h3 className="text-lg sm:text-xl font-bold text-[var(--text-heading)] mt-1">
                    {language === 'bn' && selectedCourse.titleBn ? selectedCourse.titleBn : selectedCourse.title}
                  </h3>
                  <div className="flex items-center gap-1.5 mt-1 text-xs text-[var(--text-secondary)]">
                    <User className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                    <span>
                      {t('instructor')}: <strong className="text-[var(--text-heading)] font-semibold">{(selectedCourse.instructorName || selectedCourse.instructor?.name || '').trim() || t('instructorNotAssigned')}</strong>
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    id="btn-course-routine"
                    onClick={() => handleOpenRoutineModal(selectedCourse)}
                    className="px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                    title="কোর্স রুটিন আপলোড / পরিবর্তন"
                  >
                    <Calendar className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                    <span>রুটিন</span>
                    {selectedCourse.routine?.fileUrl && (
                      <span
                        className="w-2 h-2 rounded-full bg-emerald-500"
                        style={isDark ? undefined : { backgroundColor: '#15803D' }}
                        title="রুটিন সংযুক্ত আছে"
                      />
                    )}
                  </button>
                  <button
                    id="btn-edit-active-course"
                    onClick={() => handleOpenEditCourse(selectedCourse)}
                    className="px-3.5 py-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                    {t('editCourseBtn')}
                  </button>
                  <button
                    id="btn-add-subject"
                    onClick={handleOpenCreateSubject}
                    className="px-3.5 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {t('newSubjectBtn')}
                  </button>
                  <button
                    id="btn-delete-active-course"
                    onClick={() =>
                      setCourseToDelete({ id: selectedCourse.id, title: selectedCourse.titleBn || selectedCourse.title })
                    }
                    className="p-2 text-[var(--text-muted)] hover:text-[var(--error-text)] hover:bg-[var(--error-soft)] rounded-xl transition-colors cursor-pointer"
                    title="Delete Course"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Real Enrollment Status Card (Admin Real vs Student 5x) */}
              <div
                className="p-4 rounded-2xl border dark:bg-emerald-950/25 dark:border-emerald-800/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-2xs"
                style={isDark ? undefined : { backgroundColor: '#DCFCE7', borderColor: '#BBF7D0' }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className="p-2.5 rounded-xl dark:bg-emerald-900/30 dark:text-emerald-300 shrink-0 flex items-center justify-center"
                    style={isDark ? undefined : { backgroundColor: '#BBF7D0', color: '#15803D' }}
                  >
                    <Users className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className="text-xs sm:text-sm font-bold dark:text-emerald-200 font-mixed"
                        style={isDark ? undefined : { color: '#15803D' }}
                      >
                        প্রকৃত ভর্তি (Real Enrolled):{' '}
                        <strong
                          className="font-inter text-base dark:text-emerald-300 font-extrabold"
                          style={isDark ? undefined : { color: '#15803D' }}
                        >
                          {getCourseRealEnrollmentCount(selectedCourse.id, selectedCourse)}
                        </strong>{' '}
                        জন শিক্ষার্থী
                      </span>
                      <span
                        className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold border dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-800/50"
                        style={isDark ? undefined : { backgroundColor: '#BBF7D0', color: '#15803D', borderColor: '#BBF7D0' }}
                      >
                        Admin Only View
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Hierarchy: Subjects -> Chapters -> Lectures */}
              <div className="space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h4 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[var(--brand-primary)]" />
                    {t('syllabusAndSourcesTitle')}
                  </h4>
                  <div className="flex items-center gap-2">
                    {selectedCourse.subjects && selectedCourse.subjects.length > 1 && (
                      <button
                        id="btn-open-reorder-subjects-modal"
                        type="button"
                        onClick={() => setIsReorderSubjectsModalOpen(true)}
                        className="px-3 py-1.5 rounded-xl border border-[var(--brand-primary)]/30 bg-[var(--brand-soft)]/60 text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition-all active:scale-95 cursor-pointer"
                        title={language === 'bn' ? 'বিষয়সমূহের ক্রম পরিবর্তন' : 'Reorder Subjects'}
                      >
                        <ArrowUpDown className="w-3.5 h-3.5" />
                        <span>{language === 'bn' ? 'বিষয় ক্রম সাজান' : 'Reorder Subjects'}</span>
                      </button>
                    )}
                    <span className="text-xs text-[var(--text-secondary)] font-medium">
                      {selectedCourse.subjects?.length || 0} {t('subjectsCountUnit')}
                    </span>
                  </div>
                </div>

                {/* If No Subjects */}
                {(!selectedCourse.subjects || selectedCourse.subjects.length === 0) && (
                  <div className="p-8 text-center border-2 border-dashed border-[var(--border-color)] rounded-2xl bg-[var(--surface-secondary)]/30">
                    <BookOpen className="w-10 h-10 text-[var(--text-disabled)] mx-auto mb-3" />
                    <p className="text-sm text-[var(--text-secondary)] font-medium mb-3">{t('noSubjectsFound')}</p>
                    <button
                      id="btn-create-first-subject"
                      onClick={handleOpenCreateSubject}
                      className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm active:scale-95 transition-all cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {t('newSubjectBtn')}
                    </button>
                  </div>
                )}

                {/* List of Subjects */}
                <div className="space-y-3">
                  {(selectedCourse.subjects || []).map((subject, subIdx) => {
                    const isSubExpanded = expandedSubjects[subject.id] ?? true;
                    const chapters = subject.chapters || [];
                    const subjectTitle = subject.title || subject.titleBn || '';

                    return (
                      <div
                        key={subject.id}
                        id={`subject-container-${subject.id}`}
                        className="border border-[var(--border-color)] rounded-2xl bg-[var(--surface-secondary)]/40 overflow-hidden"
                      >
                        {/* 1. SUBJECT HEADER */}
                        <div
                          onClick={() => toggleSubjectExpand(subject.id)}
                          className="p-3.5 bg-[var(--surface-primary)] flex items-center justify-between cursor-pointer select-none hover:bg-[var(--surface-secondary)]/60 transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-6 h-6 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-bold flex items-center justify-center shrink-0 font-inter border border-[var(--brand-primary)]/20">
                              {subIdx + 1}
                            </span>
                            <div className="min-w-0">
                              <h5 className="text-sm font-bold text-[var(--text-heading)] truncate">
                                {subjectTitle}
                              </h5>
                              <span className="text-[11px] text-[var(--text-secondary)]">
                                {chapters.length} {t('chaptersCountUnit')} • {subject.classesCount || 0}{' '}
                                {t('lecturesCountUnit')}
                              </span>
                            </div>
                          </div>

                          {/* Subject Action Buttons */}
                          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                            {/* Quick Move Up / Down Buttons */}
                            {selectedCourse.subjects && selectedCourse.subjects.length > 1 && (
                              <div className="flex items-center border border-[var(--border-color)] rounded-lg bg-[var(--surface-secondary)]/60 p-0.5 mr-0.5">
                                <button
                                  id={`btn-quick-move-up-${subject.id}`}
                                  type="button"
                                  onClick={() => handleQuickMoveSubject(subject.id, 'up')}
                                  disabled={subIdx === 0}
                                  className="p-1 text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-primary)] rounded transition-colors disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
                                  title={language === 'bn' ? 'উপরে নিন (Move Up)' : 'Move Up'}
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  id={`btn-quick-move-down-${subject.id}`}
                                  type="button"
                                  onClick={() => handleQuickMoveSubject(subject.id, 'down')}
                                  disabled={subIdx === (selectedCourse.subjects?.length || 0) - 1}
                                  className="p-1 text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-primary)] rounded transition-colors disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
                                  title={language === 'bn' ? 'নিচে নিন (Move Down)' : 'Move Down'}
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                              </div>
                            )}

                            <button
                              id={`btn-add-chapter-to-${subject.id}`}
                              onClick={() => handleOpenCreateChapter(subject)}
                              className="px-2.5 py-1 text-xs font-semibold bg-[var(--success-soft)] text-[var(--success-text)] hover:bg-[var(--success-soft)]/80 border border-[var(--success-border)] rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                              title="Add Chapter"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              {t('newChapterBtn')}
                            </button>
                            <button
                              id={`btn-edit-subject-${subject.id}`}
                              onClick={() => handleOpenEditSubject(subject)}
                              className="p-1.5 text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] rounded-lg transition-colors cursor-pointer"
                              title={t('editSubjectBtn')}
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              id={`btn-delete-subject-${subject.id}`}
                              onClick={() => setSubjectToDelete({ id: subject.id, title: subjectTitle })}
                              className="p-1.5 text-[var(--text-muted)] hover:text-[var(--error-text)] hover:bg-[var(--error-soft)] rounded-lg transition-colors cursor-pointer"
                              title={t('deleteSubjectBtn')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => toggleSubjectExpand(subject.id)}
                              className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              {isSubExpanded ? (
                                <ChevronUp className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        {/* 2. SUBJECT BODY: CHAPTERS LIST */}
                        {isSubExpanded && (
                          <div className="p-3.5 space-y-3 border-t border-[var(--border-color)]">
                            {chapters.length === 0 ? (
                              <div className="p-4 text-center border border-dashed border-[var(--border-color)] rounded-xl bg-[var(--surface-primary)]">
                                <FolderPlus className="w-6 h-6 text-[var(--text-disabled)] mx-auto mb-1.5" />
                                <p className="text-xs text-[var(--text-secondary)] mb-2">
                                  {t('noChaptersInSubject')}
                                </p>
                                <button
                                  id={`btn-create-first-chapter-${subject.id}`}
                                  onClick={() => handleOpenCreateChapter(subject)}
                                  className="px-3 py-1.5 bg-[var(--success-base)] hover:bg-[var(--success-text)] text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1 shadow-sm cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  {t('newChapterBtn')}
                                </button>
                              </div>
                            ) : (
                              chapters.map((chapter, chapIdx) => {
                                const isChapExpanded = expandedChapters[chapter.id] ?? true;
                                const lectures = chapter.lectures || chapter.classes || [];
                                const chapterTitle = chapter.title || chapter.titleBn || '';

                                return (
                                  <div
                                    key={chapter.id}
                                    id={`chapter-container-${chapter.id}`}
                                    className="border border-[var(--border-color)] rounded-xl bg-[var(--surface-primary)] overflow-hidden shadow-2xs"
                                  >
                                    {/* CHAPTER HEADER */}
                                    <div
                                      onClick={() => toggleChapterExpand(chapter.id)}
                                      className="p-3 bg-[var(--surface-secondary)]/70 flex items-center justify-between cursor-pointer select-none hover:bg-[var(--surface-secondary)] transition-colors"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span className="text-[11px] font-bold text-[var(--brand-primary)] font-mono">
                                          {subIdx + 1}.{chapIdx + 1}
                                        </span>
                                        <h6 className="text-xs font-bold text-[var(--text-heading)] truncate">
                                          {chapterTitle}
                                        </h6>
                                        <span className="text-[10px] font-medium text-[var(--text-secondary)] px-1.5 py-0.5 rounded bg-[var(--surface-primary)] border border-[var(--border-color)]">
                                          {lectures.length} {t('lecturesCountUnit')}
                                        </span>
                                      </div>

                                      {/* Chapter Action Buttons */}
                                      <div
                                        className="flex items-center gap-1 shrink-0"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        <button
                                          id={`btn-add-lecture-to-${chapter.id}`}
                                          onClick={() => handleOpenAddLecture(subject.id, chapter)}
                                          className="px-2 py-0.5 text-[11px] font-semibold bg-[var(--brand-soft)] text-[var(--brand-primary)] hover:bg-[var(--brand-soft-hover)] border border-[var(--brand-primary)]/20 rounded-md transition-colors flex items-center gap-1 cursor-pointer"
                                          title="Add Lecture"
                                        >
                                          <Plus className="w-3 h-3" />
                                          {t('addLectureBtn')}
                                        </button>
                                        <button
                                          id={`btn-edit-chapter-${chapter.id}`}
                                          onClick={() => handleOpenEditChapter(subject.id, chapter)}
                                          className="p-1 text-[var(--text-muted)] hover:text-[var(--brand-primary)] hover:bg-[var(--surface-primary)] rounded transition-colors cursor-pointer"
                                          title={t('editChapterBtn')}
                                        >
                                          <Edit2 className="w-3 h-3" />
                                        </button>
                                        <button
                                          id={`btn-delete-chapter-${chapter.id}`}
                                          onClick={() =>
                                            setChapterToDelete({
                                              subjectId: subject.id,
                                              chapterId: chapter.id,
                                              title: chapterTitle,
                                            })
                                          }
                                          className="p-1 text-[var(--text-muted)] hover:text-[var(--error-text)] hover:bg-[var(--error-soft)] rounded transition-colors cursor-pointer"
                                          title={t('deleteChapterBtn')}
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                        <button
                                          onClick={() => toggleChapterExpand(chapter.id)}
                                          className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                                        >
                                          {isChapExpanded ? (
                                            <ChevronUp className="w-3.5 h-3.5" />
                                          ) : (
                                            <ChevronDown className="w-3.5 h-3.5" />
                                          )}
                                        </button>
                                      </div>
                                    </div>

                                    {/* CHAPTER BODY: LECTURES LIST */}
                                    {isChapExpanded && (
                                      <div className="p-2.5 space-y-2 border-t border-[var(--border-color)]">
                                        {lectures.length === 0 ? (
                                          <div className="p-3 text-center text-xs text-[var(--text-muted)]">
                                            {t('noLecturesInChapter')}
                                          </div>
                                        ) : (
                                          lectures.map((lec) => {
                                            const lecTitle = lec.title || lec.titleBn || '';
                                            const hasSlide = Boolean(
                                              lec.slide?.url ||
                                                lec.slide?.slideUrl ||
                                                lec.slides?.[0]?.url ||
                                                lec.slides?.[0]?.slideUrl
                                            );

                                            const isLecLive = Boolean(lec.isLive || lec.liveStatus === 'live');
                                            const isLecUpcoming = lec.liveStatus === 'upcoming';

                                            return (
                                              <div
                                                key={lec.id}
                                                id={`lecture-item-${lec.id}`}
                                                className={`flex items-center justify-between p-2 rounded-lg transition-colors border ${
                                                  isLecLive
                                                    ? 'bg-red-500/10 border-red-500/30'
                                                    : 'bg-[var(--surface-secondary)]/50 hover:bg-[var(--surface-secondary)] border-[var(--border-subtle)]'
                                                }`}
                                              >
                                                <div className="flex items-center gap-2 min-w-0">
                                                  <PlayCircle className={`w-4 h-4 shrink-0 ${isLecLive ? 'text-red-600 animate-pulse' : 'text-[var(--brand-primary)]'}`} />
                                                  <span className={`text-xs font-semibold truncate ${isLecLive ? 'text-red-600 dark:text-red-400' : 'text-[var(--text-heading)]'}`}>
                                                    {lecTitle}
                                                  </span>
                                                  {isLecLive && (
                                                    <span className="px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-bold animate-pulse font-inter flex items-center gap-1 shrink-0">
                                                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                                                      LIVE
                                                    </span>
                                                  )}
                                                  {isLecUpcoming && (
                                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[9px] font-semibold font-inter shrink-0">
                                                      ⏳ UPCOMING
                                                    </span>
                                                  )}
                                                  {hasSlide && (
                                                    <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-[var(--warning-soft)] text-[var(--warning-text)] border border-[var(--warning-border)] shrink-0">
                                                      Slide
                                                    </span>
                                                  )}
                                                </div>

                                                <div className="flex items-center gap-1.5 shrink-0">



                                                  {/* Quick Live Button */}
                                                  <button
                                                    id={`btn-live-toggle-${lec.id}`}
                                                    onClick={() => {
                                                      setLiveQuickTarget({ subjectId: subject.id, chapterId: chapter.id, lecture: lec });
                                                      setLiveQuickUrl(lec.liveStreamUrl || lec.videoUrl || '');
                                                      setLiveQuickStatus(isLecLive ? 'live' : (lec.liveStatus || 'live'));
                                                      setLiveQuickScheduledAt(lec.liveScheduledAt || '');
                                                    }}
                                                    className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 transition-all cursor-pointer font-inter ${
                                                      isLecLive
                                                        ? 'bg-red-600 hover:bg-red-700 text-white animate-pulse shadow-xs'
                                                        : isLecUpcoming
                                                        ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-400 border border-amber-500/30'
                                                        : 'bg-[var(--surface-primary)] hover:bg-red-500/15 text-[var(--text-secondary)] hover:text-red-600 border border-[var(--border-color)]'
                                                    }`}
                                                    title={isLecLive ? 'Currently LIVE! Click to manage or end' : 'Go Live with YouTube Unlisted'}
                                                  >
                                                    <Radio className="w-3 h-3" />
                                                    <span>
                                                      {isLecLive
                                                        ? 'LIVE'
                                                        : isLecUpcoming
                                                        ? 'UPCOMING'
                                                        : '🔴 Go Live'}
                                                    </span>
                                                  </button>

                                                  <button
                                                    id={`btn-edit-lecture-${lec.id}`}
                                                    onClick={() =>
                                                      handleOpenEditLecture(subject.id, chapter.id, lec)
                                                    }
                                                    className="p-1 text-[var(--text-muted)] hover:text-[var(--brand-primary)] rounded transition-colors cursor-pointer"
                                                    title={t('editLectureBtn')}
                                                  >
                                                    <Edit2 className="w-3 h-3" />
                                                  </button>
                                                  <button
                                                    id={`btn-delete-lecture-${lec.id}`}
                                                    onClick={() =>
                                                      setLectureToDelete({
                                                        subjectId: subject.id,
                                                        chapterId: chapter.id,
                                                        lectureId: lec.id,
                                                        title: lecTitle,
                                                      })
                                                    }
                                                    className="p-1 text-[var(--text-muted)] hover:text-[var(--error-text)] rounded transition-colors cursor-pointer"
                                                    title={t('deleteLectureBtn')}
                                                  >
                                                    <Trash2 className="w-3 h-3" />
                                                  </button>
                                                </div>
                                              </div>
                                            );
                                          })
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="p-12 text-center bg-[var(--surface-primary)] rounded-3xl border border-[var(--border-color)] text-[var(--text-muted)] shadow-sm">
              {t('selectCoursePrompt')}
            </div>
          )}
        </div>
      </div>

      {/* ==================================================== */}
      {/* MODAL 1: CREATE COURSE MODAL */}
      {/* ==================================================== */}
      {isCreateCourseModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl space-y-4 my-8 max-h-[90vh] flex flex-col text-left">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)] shrink-0">
              <h3 className="text-base font-bold text-[var(--text-heading)]">{t('createCourseModalTitle')}</h3>
              <button
                onClick={() => setIsCreateCourseModalOpen(false)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateCourseSubmit} className="space-y-3.5 text-left overflow-y-auto pr-1 flex-1">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {t('courseNameBnLabel')} *
                </label>
                <input
                  id="input-course-title-bn"
                  type="text"
                  required
                  placeholder={language === 'bn' ? 'যেমন: এইচএসসি ২৫ ফিজিক্স সাইকেল ১' : 'e.g. HSC 26 Physics Special'}
                  value={createCourseForm.titleBn}
                  onChange={(e) => setCreateCourseForm({ ...createCourseForm, titleBn: e.target.value, title: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)]"
                />
              </div>

              {/* Instructor Name Field */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {t('instructorNameLabel')}
                </label>
                <input
                  id="input-course-instructor-name"
                  type="text"
                  placeholder={language === 'bn' ? 'যেমন: Engr. Rahim বা Mr. Karim' : 'e.g. Engr. Rahim or Mr. Karim'}
                  value={createCourseForm.instructorName}
                  onChange={(e) => setCreateCourseForm({ ...createCourseForm, instructorName: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-[var(--text-heading)]">
                      {t('categoryLabel')} *
                    </label>
                    <button
                      id="btn-inline-add-category"
                      type="button"
                      onClick={() => {
                        setQuickCategoryForm({
                          nameBn: '',
                          nameEn: '',
                          slug: '',
                          color: '#3b82f6',
                          icon: 'BookOpen',
                        });
                        setIsQuickAddCategoryOpen(true);
                      }}
                      className="text-[11px] font-semibold text-[var(--brand-primary)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{t('addNewCategoryBtn')}</span>
                    </button>
                  </div>
                  <select
                    id="select-course-category"
                    value={createCourseForm.category}
                    onChange={(e) => {
                      const selectedSlug = e.target.value;
                      const matchedCat = categories.find((c) => c.slug === selectedSlug || c.id === selectedSlug);
                      setCreateCourseForm({
                        ...createCourseForm,
                        categoryId: matchedCat?.id || '',
                        categoryName: matchedCat ? (matchedCat.name || matchedCat.nameEn || matchedCat.nameBn || '') : '',
                        divisionId: '',
                        divisionName: '',
                        category: selectedSlug,
                        categoryLabelBn: matchedCat ? matchedCat.nameBn : selectedSlug,
                        categoryLabelEn: matchedCat ? matchedCat.nameEn : selectedSlug,
                      });
                    }}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-medium"
                  >
                    {categories
                      .filter((c) => c.isActive !== false || c.id === createCourseForm.categoryId || (c.slug || c.id) === createCourseForm.category)
                      .map((cat) => {
                        const divCount = getSelectableDivisionsForCategory(cat).length;
                        return (
                          <option key={cat.id || cat.slug} value={cat.slug || cat.id}>
                            {language === 'bn' ? (cat.nameBn || cat.nameEn || cat.name) : (cat.nameEn || cat.name || cat.nameBn)}
                            {divCount > 0 ? (language === 'bn' ? ` (${divCount}টি বিভাগ)` : ` (${divCount} div)`) : ''}
                          </option>
                        );
                      })}
                  </select>
                  {(() => {
                    const matchedCat = findCategoryForCourseForm(createCourseForm.categoryId, createCourseForm.category);
                    const divs = getSelectableDivisionsForCategory(matchedCat, createCourseForm.divisionId);
                    if (divs.length === 0) return null;
                    return (
                      <div className="mt-2.5">
                        <label
                          htmlFor="select-create-course-division"
                          className="block text-xs font-semibold text-[var(--text-heading)] mb-1"
                        >
                          {language === 'bn' ? 'বিভাগ (Division)' : 'Division'}
                        </label>
                        <select
                          id="select-create-course-division"
                          value={createCourseForm.divisionId}
                          onChange={(e) => {
                            const divId = e.target.value;
                            const div = divs.find((d) => d.id === divId) || null;
                            setCreateCourseForm((prev) => ({
                              ...prev,
                              categoryId: matchedCat?.id || prev.categoryId,
                              categoryName: matchedCat ? (matchedCat.name || matchedCat.nameEn || matchedCat.nameBn || '') : prev.categoryName,
                              divisionId: div ? div.id : '',
                              divisionName: div ? div.name : '',
                            }));
                          }}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--brand-primary)]/50 rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-medium"
                        >
                          <option value="">
                            {language === 'bn' ? '-- বিভাগ নির্বাচন করুন --' : '-- Select Division --'}
                          </option>
                          {divs.map((div) => (
                            <option key={div.id} value={div.id}>
                              {language === 'bn' ? div.nameBn : div.nameEn}
                              {!div.isActive ? (language === 'bn' ? ' (লুকানো)' : ' (Hidden)') : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })()}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {language === 'bn' ? 'বিক্রয় মূল্য / অফার ফি (৳) *' : 'Selling Price (৳) *'}
                  </label>
                  <input
                    id="input-course-price"
                    type="number"
                    value={createCourseForm.discountPrice}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setCreateCourseForm({
                        ...createCourseForm,
                        discountPrice: val,
                        price: createCourseForm.price ? Math.max(createCourseForm.price, val) : val,
                      });
                    }}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-inter"
                  />
                  <p className="text-[10px] text-emerald-800 dark:text-emerald-400 mt-1 font-medium">
                    * স্টুডেন্টরা এই মূল্যে কোর্সটি কিনতে পারবে।
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {language === 'bn' ? 'নিয়মিত মূল্য (৳)' : 'Regular Price (৳)'}
                  </label>
                  <input
                    id="input-course-regular-price"
                    type="number"
                    value={createCourseForm.price}
                    onChange={(e) => setCreateCourseForm({ ...createCourseForm, price: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-inter"
                  />
                  <p className="text-[10px] text-[var(--text-muted)] mt-1">
                    কাটাকুটি (Original) মূল্য হিসেবে প্রদর্শিত হবে।
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {language === 'bn' ? 'ইন্সট্রাক্টর পদবি (ঐচ্ছিক)' : 'Instructor Title (Optional)'}
                  </label>
                  <input
                    id="input-course-instructor-title"
                    type="text"
                    placeholder={language === 'bn' ? 'যেমন: সিনিয়র ফ্যাকাল্টি' : 'e.g. Senior Faculty'}
                    value={createCourseForm.instructorTitle}
                    onChange={(e) => setCreateCourseForm({ ...createCourseForm, instructorTitle: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                  />
                </div>
              </div>

              {/* Real Enrolled Count Field with 5x Preview Note */}
              <div
                className="p-3 rounded-2xl border dark:bg-emerald-950/20 dark:border-emerald-800/30 space-y-1.5"
                style={isDark ? undefined : { backgroundColor: '#DCFCE7', borderColor: '#BBF7D0' }}
              >
                <div className="flex items-center justify-between">
                  <label
                    className="block text-xs font-semibold dark:text-emerald-200 flex items-center gap-1.5 font-mixed"
                    style={isDark ? undefined : { color: '#15803D' }}
                  >
                    <Users
                      className="w-3.5 h-3.5 dark:text-emerald-400"
                      style={isDark ? undefined : { color: '#15803D' }}
                    />
                    <span>{language === 'bn' ? 'প্রকৃত শিক্ষার্থী ভর্তি সংখ্যা (আসল)' : 'Base Enrolled Count (Real)'}</span>
                  </label>
                  <span
                    className="text-[11px] font-semibold dark:text-emerald-300 font-inter"
                    style={isDark ? undefined : { color: '#15803D' }}
                  >
                    (র‍্যান্ডম ২-৬ গুণ)
                  </span>
                </div>
                <input
                  id="input-course-enrolled-count"
                  type="number"
                  min="0"
                  value={createCourseForm.enrolledCount}
                  onChange={(e) => setCreateCourseForm({ ...createCourseForm, enrolledCount: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[#BBF7D0] dark:border-[var(--border-color)] rounded-xl focus:border-[#15803D] dark:focus:border-emerald-400 focus:outline-hidden font-inter transition-colors"
                />
                <p
                  className="text-[10px] dark:text-emerald-300/70 leading-relaxed font-mixed"
                  style={isDark ? undefined : { color: '#15803D' }}
                >
                  * শিক্ষার্থী ও কোর্স কার্ডে প্রতিটি ভর্তির জন্য ২, ৩, ৪, ৫ বা ৬ এর মধ্য থেকে আলাদা আলাদা সংখ্যা র‍্যান্ডমভাবে যোগ হয়ে দৃশ্যমান হবে। অ্যাডমিন প্যানেলে আসল সংখ্যা সংরক্ষিত থাকবে।
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-[var(--text-heading)]">
                    {t('thumbnailUrlLabel')}
                  </label>
                  {isGoogleDriveUrl(createCourseForm.thumbnail) && (
                    <span
                      className="text-[10px] font-semibold border dark:text-emerald-300 dark:bg-emerald-950/40 dark:border-emerald-800/50 px-2 py-0.5 rounded-full flex items-center gap-1"
                      style={isDark ? undefined : { backgroundColor: '#DCFCE7', color: '#15803D', borderColor: '#BBF7D0' }}
                    >
                      <Sparkles
                        className="w-2.5 h-2.5 dark:text-emerald-400"
                        style={isDark ? undefined : { color: '#15803D' }}
                      />
                      Google Drive লিংক কনভার্টেড
                    </span>
                  )}
                </div>
                <input
                  id="input-course-thumbnail"
                  type="text"
                  placeholder={language === 'bn' ? 'গুগল ড্রাইভ লিংক (drive.google.com/file/d/...) অথবা ইমেজ URL' : 'Google Drive link (drive.google.com/file/d/...) or image URL'}
                  value={createCourseForm.thumbnail}
                  onChange={(e) => {
                    const val = e.target.value;
                    const formatted = formatGoogleDriveImageUrl(val);
                    setCreateCourseForm({ ...createCourseForm, thumbnail: formatted });
                  }}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                />
                <p className="text-[10px] text-[var(--text-muted)] mt-1 flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-amber-500 shrink-0" />
                  <span>
                    {language === 'bn' 
                      ? 'গুগল ড্রাইভের শেয়ার লিংক পেস্ট করতে পারেন (ড্রাইভে ছবির Access "Anyone with the link" দেওয়া থাকতে হবে)।' 
                      : 'You can paste Google Drive share links (Make sure Drive file access is set to "Anyone with the link").'}
                  </span>
                </p>

                {/* Live Thumbnail Preview */}
                {createCourseForm.thumbnail && (
                  <div className="mt-2 p-2 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/30">
                    <div className="text-[10px] font-medium text-[var(--text-secondary)] mb-1">
                      {language === 'bn' ? 'থাম্বনেইল প্রিভিউ:' : 'Thumbnail Preview:'}
                    </div>
                    <div className="relative aspect-video w-full max-h-32 rounded-lg overflow-hidden bg-slate-900 border border-[var(--border-color)]">
                      <img
                        src={formatGoogleDriveImageUrl(createCourseForm.thumbnail) || DEFAULT_COURSE_THUMBNAIL}
                        alt="Course Thumbnail Preview"
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.src = DEFAULT_COURSE_THUMBNAIL;
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Course Description Field */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {language === 'bn' ? 'কোর্স বিবরণ (Course Description)' : 'Course Description'}
                  </label>
                  <textarea
                    rows={4}
                    placeholder={language === 'bn' ? 'কোর্সের বিস্তারিত বিবরণ লিখুন...' : 'Write course description here...'}
                    value={createCourseForm.descriptionBn}
                    onChange={(e) => setCreateCourseForm({ ...createCourseForm, descriptionBn: e.target.value, description: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)] resize-none font-mixed"
                  />
                </div>
              </div>

              {/* Demo Course Checkbox */}
              <div className="p-3.5 bg-blue-500/5 dark:bg-blue-500/10 border border-blue-500/20 rounded-2xl flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-[var(--text-heading)]">
                    {language === 'bn' ? 'ডেমো কোর্স (ফ্রি প্রিভিউ)' : 'Demo Course (Free Preview)'}
                  </h4>
                  <p className="text-[10px] text-[var(--text-secondary)]">
                    {language === 'bn' ? 'অনুমোদন বা এনরোলমেন্ট ছাড়াই স্টুডেন্টরা সরাসরি প্রবেশ করতে পারবে।' : 'Students can access directly without enrollment or payment.'}
                  </p>
                </div>
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    id="checkbox-create-course-is-demo"
                    checked={createCourseForm.isDemo}
                    onChange={(e) => setCreateCourseForm({ ...createCourseForm, isDemo: e.target.checked })}
                    className="w-4 h-4 text-blue-600 rounded accent-blue-600 cursor-pointer"
                  />
                  <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                    {createCourseForm.isDemo ? (language === 'bn' ? 'সক্রিয়' : 'Active') : (language === 'bn' ? 'বন্ধ' : 'Off')}
                  </span>
                </label>
              </div>

              {/* Links & Resources Section */}
              <div className="p-3.5 bg-[var(--surface-secondary)] rounded-2xl border border-[var(--border-color)] space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-600 flex items-center justify-center border border-purple-500/20">
                      <LinkIcon className="w-4 h-4" />
                    </div>
                    <h4 className="text-xs font-bold text-[var(--text-heading)]">লিংক ও রিসোর্স (Links & Resources)</h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => addResource(false)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 text-white text-[10px] font-bold hover:bg-purple-700 transition-colors shadow-sm cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    যুক্ত করুন
                  </button>
                </div>

                <div className="px-1 pb-1">
                  <label className="block text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider mb-1 px-1">
                    {language === 'bn' ? 'গ্রুপের নাম (Group Name)' : 'Link Group Name'}
                  </label>
                  <input
                    id="input-create-course-resource-group-name"
                    type="text"
                    placeholder={language === 'bn' ? 'যেমন: Student Community (ফাঁকা রাখলে "Links" দেখাবে)' : 'e.g. Student Community (fallback: "Links")'}
                    value={createCourseForm.resourceGroupName}
                    onChange={(e) => setCreateCourseForm({ ...createCourseForm, resourceGroupName: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-1 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)]"
                  />
                </div>

                <div className="space-y-3">
                  {createCourseForm.resources && createCourseForm.resources.length > 0 ? (
                    createCourseForm.resources.map((res, idx) => {
                      const IconComponent = RESOURCE_ICON_MAP[res.icon] || LinkIcon;
                      return (
                        <div key={res.id} className={`p-3 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] space-y-3 transition-all ${!res.enabled ? 'opacity-60 bg-[var(--surface-secondary)] grayscale-[0.5]' : ''}`}>
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 flex-1">
                              <div className="flex flex-col gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => moveResource(false, idx, 'up')}
                                  disabled={idx === 0}
                                  className="p-1 rounded-md hover:bg-[var(--surface-secondary)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ChevronUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveResource(false, idx, 'down')}
                                  disabled={idx === (createCourseForm.resources?.length || 0) - 1}
                                  className="p-1 rounded-md hover:bg-[var(--surface-secondary)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ChevronDown className="w-3 h-3" />
                                </button>
                              </div>
                              
                              <div className="flex-1 space-y-2">
                                <div className="flex gap-2">
                                  <div className="w-9 h-9 shrink-0 relative group">
                                    <div className="w-full h-full rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-center text-[var(--text-primary)]">
                                      <IconComponent className="w-4 h-4" />
                                    </div>
                                    <select
                                      value={res.icon}
                                      onChange={(e) => updateResource(false, res.id, { icon: e.target.value })}
                                      className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                                    >
                                      {RESOURCE_ICONS.map(i => (
                                        <option key={i.name} value={i.name}>{i.label}</option>
                                      ))}
                                    </select>
                                  </div>
                                  <input
                                    type="text"
                                    placeholder="নাম (যেমন: Discussion Group)"
                                    value={res.name}
                                    onChange={(e) => updateResource(false, res.id, { name: e.target.value })}
                                    className="flex-1 px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:border-purple-500 focus:outline-hidden"
                                  />
                                </div>
                              </div>
                            </div>
                            
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => updateResource(false, res.id, { enabled: !res.enabled })}
                                title={res.enabled ? "Disable" : "Enable"}
                                className={`p-2 rounded-lg transition-colors cursor-pointer ${res.enabled ? 'text-green-500 bg-green-500/10 hover:bg-green-500/20' : 'text-gray-400 bg-gray-400/10 hover:bg-gray-400/20'}`}
                              >
                                {res.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm('Delete this resource?')) {
                                    removeResource(false, res.id);
                                  }
                                }}
                                className="p-2 rounded-lg text-red-500 bg-red-500/10 hover:bg-red-500/20 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          
                          <div>
                            <input
                              type="text"
                              placeholder="URL (https://...)"
                              value={res.url}
                              onChange={(e) => updateResource(false, res.id, { url: e.target.value })}
                              className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:border-purple-500 focus:outline-hidden font-mono"
                            />
                          </div>
                        </div>
                      )
                    })
                  ) : (
                    <div className="py-8 flex flex-col items-center justify-center border-2 border-dashed border-[var(--border-color)] rounded-2xl opacity-50">
                      <LinkIcon className="w-6 h-6 mb-2" />
                      <p className="text-[10px] font-medium">কোনো রিসোর্স নেই</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Referral Policy Section */}
              <div className="p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/50 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/20">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-[var(--text-heading)]">
                        {language === 'bn' ? 'রেফারেল পলিসি (Course Referral Policy)' : 'Course Referral Policy'}
                      </h4>
                      <p className="text-[10px] text-[var(--text-secondary)]">
                        {language === 'bn' ? 'শুধুমাত্র এই নির্দিষ্ট কোর্সের জন্য নিজস্ব রেফারেল পলিসি সেট করুন' : 'Set custom referral policy for this course'}
                      </p>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="checkbox-create-course-referral-enabled"
                      checked={createCourseForm.referralEnabled}
                      onChange={(e) => setCreateCourseForm({ ...createCourseForm, referralEnabled: e.target.checked })}
                      className="w-4 h-4 text-emerald-600 rounded accent-emerald-600 cursor-pointer"
                    />
                    <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      {createCourseForm.referralEnabled ? (language === 'bn' ? 'সক্রিয় (ON)' : 'ON') : (language === 'bn' ? 'বন্ধ (OFF)' : 'OFF')}
                    </span>
                  </label>
                </div>

                {createCourseForm.referralEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--border-color)]">
                    {/* Student Discount */}
                    <div className="p-3 bg-[var(--surface-primary)] rounded-xl border border-[var(--border-color)] space-y-2">
                      <label className="block text-xs font-bold text-[var(--text-heading)]">
                        {language === 'bn' ? 'শিক্ষার্থী ছাড় (Student Discount)' : 'Student Discount'}
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 p-1 bg-[var(--surface-secondary)] rounded-lg text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setCreateCourseForm({ ...createCourseForm, studentDiscountType: 'percentage' })}
                          className={`py-1 rounded-md text-center transition-colors cursor-pointer ${createCourseForm.studentDiscountType === 'percentage' ? 'bg-[var(--brand-primary)] text-white shadow-xs' : 'text-[var(--text-secondary)]'}`}
                        >
                          পার্সেন্টেজ (%)
                        </button>
                        <button
                          type="button"
                          onClick={() => setCreateCourseForm({ ...createCourseForm, studentDiscountType: 'fixed' })}
                          className={`py-1 rounded-md text-center transition-colors cursor-pointer ${createCourseForm.studentDiscountType === 'fixed' ? 'bg-[var(--brand-primary)] text-white shadow-xs' : 'text-[var(--text-secondary)]'}`}
                        >
                          নির্দিষ্ট টাকা (৳)
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          type="number"
                          min="0"
                          value={createCourseForm.studentDiscountValue}
                          onChange={(e) => setCreateCourseForm({ ...createCourseForm, studentDiscountValue: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:border-[var(--brand-primary)] font-inter font-bold"
                          placeholder={createCourseForm.studentDiscountType === 'percentage' ? 'যেমন: 5' : 'যেমন: 50'}
                        />
                        <span className="absolute right-3 top-2 text-xs text-[var(--text-muted)] font-bold">
                          {createCourseForm.studentDiscountType === 'percentage' ? '%' : '৳'}
                        </span>
                      </div>
                    </div>

                    {/* Referrer Commission */}
                    <div className="p-3 bg-[var(--surface-primary)] rounded-xl border border-[var(--border-color)] space-y-2">
                      <label className="block text-xs font-bold text-[var(--text-heading)]">
                        {language === 'bn' ? 'রেফারার কমিশন (Referrer Commission)' : 'Referrer Commission'}
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 p-1 bg-[var(--surface-secondary)] rounded-lg text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setCreateCourseForm({ ...createCourseForm, referrerCommissionType: 'percentage' })}
                          className={`py-1 rounded-md text-center transition-colors cursor-pointer ${createCourseForm.referrerCommissionType === 'percentage' ? 'bg-emerald-600 text-white shadow-xs' : 'text-[var(--text-secondary)]'}`}
                        >
                          পার্সেন্টেজ (%)
                        </button>
                        <button
                          type="button"
                          onClick={() => setCreateCourseForm({ ...createCourseForm, referrerCommissionType: 'fixed' })}
                          className={`py-1 rounded-md text-center transition-colors cursor-pointer ${createCourseForm.referrerCommissionType === 'fixed' ? 'bg-emerald-600 text-white shadow-xs' : 'text-[var(--text-secondary)]'}`}
                        >
                          নির্দিষ্ট টাকা (৳)
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          type="number"
                          min="0"
                          value={createCourseForm.referrerCommissionValue}
                          onChange={(e) => setCreateCourseForm({ ...createCourseForm, referrerCommissionValue: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:border-emerald-500 font-inter font-bold"
                          placeholder={createCourseForm.referrerCommissionType === 'percentage' ? 'যেমন: 10' : 'যেমন: 100'}
                        />
                        <span className="absolute right-3 top-2 text-xs text-[var(--text-muted)] font-bold">
                          {createCourseForm.referrerCommissionType === 'percentage' ? '%' : '৳'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Integrated Chapter Selection Section (Imported Library + Manual) */}
              <CourseFormChapterSelector
                existingSubjects={[]}
                queuedChapters={queuedCourseChapters}
                onChangeQueuedChapters={setQueuedCourseChapters}
                courseCategory={createCourseForm.category}
                courseCategoryLabelEn={createCourseForm.categoryLabelEn}
                courseCategoryLabelBn={createCourseForm.categoryLabelBn}
                appCategories={categories}
                onOpenLibraryManager={() => setIsLibraryManagerModalOpen(true)}
              />

              {courseFormError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{courseFormError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3">
                <button
                  type="button"
                  onClick={() => setIsCreateCourseModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  id="btn-submit-create-course"
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 text-xs font-semibold btn-nexora-primary rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? t('savingBtn') : t('publishCourseBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL 1B: EDIT COURSE MODAL */}
      {/* ==================================================== */}
      {isEditCourseModalOpen && (editingCourse || selectedCourse) && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl space-y-4 my-8 max-h-[90vh] flex flex-col text-left">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)] shrink-0">
              <div>
                <h3 className="text-base font-bold text-[var(--text-heading)]">{t('editCourseModalTitle')}</h3>
                <p className="text-xs text-[var(--brand-primary)] font-medium mt-0.5 truncate max-w-sm">
                  {(editingCourse || selectedCourse)?.titleBn || (editingCourse || selectedCourse)?.title}
                </p>
              </div>
              <button
                onClick={() => {
                  setIsEditCourseModalOpen(false);
                  setEditingCourse(null);
                }}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditCourseSubmit} className="space-y-3.5 text-left overflow-y-auto pr-1 flex-1">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {t('courseNameBnLabel')} *
                </label>
                <input
                  id="input-edit-course-title-bn"
                  type="text"
                  required
                  value={editCourseForm.titleBn}
                  onChange={(e) => setEditCourseForm({ ...editCourseForm, titleBn: e.target.value, title: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden"
                />
              </div>

              {/* Editable Instructor Name Field */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {t('instructorNameLabel')}
                </label>
                <input
                  id="input-edit-course-instructor-name"
                  type="text"
                  placeholder={language === 'bn' ? 'যেমন: Engr. Rahim বা Mr. Karim' : 'e.g. Engr. Rahim or Mr. Karim'}
                  value={editCourseForm.instructorName}
                  onChange={(e) => setEditCourseForm({ ...editCourseForm, instructorName: e.target.value })}
                  className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-[var(--text-heading)]">
                      {t('categoryLabel')} *
                    </label>
                    <button
                      id="btn-inline-add-category-edit"
                      type="button"
                      onClick={() => {
                        setQuickCategoryForm({
                          nameBn: '',
                          nameEn: '',
                          slug: '',
                          color: '#3b82f6',
                          icon: 'BookOpen',
                        });
                        setIsQuickAddCategoryOpen(true);
                      }}
                      className="text-[11px] font-semibold text-[var(--brand-primary)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{t('addNewCategoryBtn')}</span>
                    </button>
                  </div>
                  <select
                    id="select-edit-course-category"
                    value={editCourseForm.category}
                    onChange={(e) => {
                      const selectedSlug = e.target.value;
                      const matchedCat = categories.find((c) => c.slug === selectedSlug || c.id === selectedSlug);
                      setEditCourseForm({
                        ...editCourseForm,
                        categoryId: matchedCat?.id || '',
                        categoryName: matchedCat ? (matchedCat.name || matchedCat.nameEn || matchedCat.nameBn || '') : '',
                        divisionId: '',
                        divisionName: '',
                        category: selectedSlug,
                        categoryLabelBn: matchedCat ? matchedCat.nameBn : selectedSlug,
                        categoryLabelEn: matchedCat ? matchedCat.nameEn : selectedSlug,
                      });
                    }}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-medium"
                  >
                    {categories
                      .filter((c) => c.isActive !== false || c.id === editCourseForm.categoryId || (c.slug || c.id) === editCourseForm.category)
                      .map((cat) => {
                        const divCount = getSelectableDivisionsForCategory(cat).length;
                        return (
                          <option key={cat.id || cat.slug} value={cat.slug || cat.id}>
                            {language === 'bn' ? (cat.nameBn || cat.nameEn || cat.name) : (cat.nameEn || cat.name || cat.nameBn)}
                            {divCount > 0 ? (language === 'bn' ? ` (${divCount}টি বিভাগ)` : ` (${divCount} div)`) : ''}
                          </option>
                        );
                      })}
                  </select>
                  {(() => {
                    const matchedCat = findCategoryForCourseForm(editCourseForm.categoryId, editCourseForm.category);
                    const divs = getSelectableDivisionsForCategory(matchedCat, editCourseForm.divisionId);
                    if (divs.length === 0) return null;
                    return (
                      <div className="mt-2.5">
                        <label
                          htmlFor="select-edit-course-division"
                          className="block text-xs font-semibold text-[var(--text-heading)] mb-1"
                        >
                          {language === 'bn' ? 'বিভাগ (Division)' : 'Division'}
                        </label>
                        <select
                          id="select-edit-course-division"
                          value={editCourseForm.divisionId}
                          onChange={(e) => {
                            const divId = e.target.value;
                            const div = divs.find((d) => d.id === divId) || null;
                            setEditCourseForm((prev) => ({
                              ...prev,
                              categoryId: matchedCat?.id || prev.categoryId,
                              categoryName: matchedCat ? (matchedCat.name || matchedCat.nameEn || matchedCat.nameBn || '') : prev.categoryName,
                              divisionId: div ? div.id : '',
                              divisionName: div ? div.name : '',
                            }));
                          }}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--brand-primary)]/50 rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-medium"
                        >
                          <option value="">
                            {language === 'bn' ? '-- বিভাগ নির্বাচন করুন --' : '-- Select Division --'}
                          </option>
                          {divs.map((div) => (
                            <option key={div.id} value={div.id}>
                              {language === 'bn' ? div.nameBn : div.nameEn}
                              {!div.isActive ? (language === 'bn' ? ' (লুকানো)' : ' (Hidden)') : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })()}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {language === 'bn' ? 'বিক্রয় মূল্য / অফার ফি (৳) *' : 'Selling Price (৳) *'}
                  </label>
                  <input
                    id="input-edit-course-price"
                    type="number"
                    value={editCourseForm.discountPrice}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setEditCourseForm({
                        ...editCourseForm,
                        discountPrice: val,
                        price: editCourseForm.price ? Math.max(editCourseForm.price, val) : val,
                      });
                    }}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-inter"
                  />
                  <p className="text-[10px] text-emerald-800 dark:text-emerald-400 mt-1 font-medium">
                    * স্টুডেন্টরা এই মূল্যে কোর্সটি কিনতে পারবে।
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {language === 'bn' ? 'নিয়মিত মূল্য (৳)' : 'Regular Price (৳)'}
                  </label>
                  <input
                    id="input-edit-course-regular-price"
                    type="number"
                    value={editCourseForm.price}
                    onChange={(e) => setEditCourseForm({ ...editCourseForm, price: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-inter"
                  />
                  <p className="text-[10px] text-[var(--text-muted)] mt-1">
                    কাটাকুটি (Original) মূল্য হিসেবে প্রদর্শিত হবে।
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {language === 'bn' ? 'ইন্সট্রাক্টর পদবি (ঐচ্ছিক)' : 'Instructor Title (Optional)'}
                  </label>
                  <input
                    id="input-edit-course-instructor-title"
                    type="text"
                    placeholder={language === 'bn' ? 'যেমন: সিনিয়র ফ্যাকাল্টি' : 'e.g. Senior Faculty'}
                    value={editCourseForm.instructorTitle}
                    onChange={(e) => setEditCourseForm({ ...editCourseForm, instructorTitle: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                  />
                </div>
              </div>

              {/* Real Enrolled Count Field with 5x Preview Note */}
              <div
                className="p-3 rounded-2xl border dark:bg-emerald-950/20 dark:border-emerald-800/30 space-y-1.5"
                style={isDark ? undefined : { backgroundColor: '#DCFCE7', borderColor: '#BBF7D0' }}
              >
                <div className="flex items-center justify-between">
                  <label
                    className="block text-xs font-semibold dark:text-emerald-200 flex items-center gap-1.5 font-mixed"
                    style={isDark ? undefined : { color: '#15803D' }}
                  >
                    <Users
                      className="w-3.5 h-3.5 dark:text-emerald-400"
                      style={isDark ? undefined : { color: '#15803D' }}
                    />
                    <span>{language === 'bn' ? 'প্রকৃত শিক্ষার্থী ভর্তি সংখ্যা (আসল)' : 'Base Enrolled Count (Real)'}</span>
                  </label>
                  <span
                    className="text-[11px] font-semibold dark:text-emerald-300 font-inter"
                    style={isDark ? undefined : { color: '#15803D' }}
                  >
                    (র‍্যান্ডম ২-৬ গুণ)
                  </span>
                </div>
                <input
                  id="input-edit-course-enrolled-count"
                  type="number"
                  min="0"
                  value={editCourseForm.enrolledCount}
                  onChange={(e) => setEditCourseForm({ ...editCourseForm, enrolledCount: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[#BBF7D0] dark:border-[var(--border-color)] rounded-xl focus:border-[#15803D] dark:focus:border-emerald-400 focus:outline-hidden font-inter transition-colors"
                />
                <p
                  className="text-[10px] dark:text-emerald-300/70 leading-relaxed font-mixed"
                  style={isDark ? undefined : { color: '#15803D' }}
                >
                  * শিক্ষার্থী ও কোর্স কার্ডে প্রতিটি ভর্তির জন্য ২, ৩, ৪, ৫ বা ৬ এর মধ্য থেকে আলাদা আলাদা সংখ্যা র‍্যান্ডমভাবে যোগ হয়ে দৃশ্যমান হবে। অ্যাডমিন প্যানেলে আসল সংখ্যা সংরক্ষিত থাকবে।
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-[var(--text-heading)]">
                    {t('thumbnailUrlLabel')}
                  </label>
                  {isGoogleDriveUrl(editCourseForm.thumbnail) && (
                    <span
                      className="text-[10px] font-semibold border dark:text-emerald-300 dark:bg-emerald-950/40 dark:border-emerald-800/50 px-2 py-0.5 rounded-full flex items-center gap-1"
                      style={isDark ? undefined : { backgroundColor: '#DCFCE7', color: '#15803D', borderColor: '#BBF7D0' }}
                    >
                      <Sparkles
                        className="w-2.5 h-2.5 dark:text-emerald-400"
                        style={isDark ? undefined : { color: '#15803D' }}
                      />
                      Google Drive লিংক কনভার্টেড
                    </span>
                  )}
                </div>
                <input
                  id="input-edit-course-thumbnail"
                  type="text"
                  placeholder={language === 'bn' ? 'গুগল ড্রাইভ লিংক (drive.google.com/file/d/...) অথবা ইমেজ URL' : 'Google Drive link (drive.google.com/file/d/...) or image URL'}
                  value={editCourseForm.thumbnail}
                  onChange={(e) => {
                    const val = e.target.value;
                    const formatted = formatGoogleDriveImageUrl(val);
                    setEditCourseForm({ ...editCourseForm, thumbnail: formatted });
                  }}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                />
                <p className="text-[10px] text-[var(--text-muted)] mt-1 flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-amber-500 shrink-0" />
                  <span>
                    {language === 'bn' 
                      ? 'গুগল ড্রাইভের শেয়ার লিংক পেস্ট করতে পারেন (ড্রাইভে ছবির Access "Anyone with the link" দেওয়া থাকতে হবে)।' 
                      : 'You can paste Google Drive share links (Make sure Drive file access is set to "Anyone with the link").'}
                  </span>
                </p>

                {/* Live Thumbnail Preview */}
                {editCourseForm.thumbnail && (
                  <div className="mt-2 p-2 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/30">
                    <div className="text-[10px] font-medium text-[var(--text-secondary)] mb-1">
                      {language === 'bn' ? 'থাম্বনেইল প্রিভিউ:' : 'Thumbnail Preview:'}
                    </div>
                    <div className="relative aspect-video w-full max-h-32 rounded-lg overflow-hidden bg-slate-900 border border-[var(--border-color)]">
                      <img
                        src={formatGoogleDriveImageUrl(editCourseForm.thumbnail) || DEFAULT_COURSE_THUMBNAIL}
                        alt="Course Thumbnail Preview"
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.src = DEFAULT_COURSE_THUMBNAIL;
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Course Description Field */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {language === 'bn' ? 'কোর্স বিবরণ (Course Description)' : 'Course Description'}
                  </label>
                  <textarea
                    rows={4}
                    placeholder={language === 'bn' ? 'কোর্সের বিস্তারিত বিবরণ লিখুন...' : 'Write course description here...'}
                    value={editCourseForm.descriptionBn}
                    onChange={(e) => setEditCourseForm({ ...editCourseForm, descriptionBn: e.target.value, description: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)] resize-none font-mixed"
                  />
                </div>
              </div>

              {/* Demo Course Checkbox */}
              <div className="p-3.5 bg-blue-500/5 dark:bg-blue-500/10 border border-blue-500/20 rounded-2xl flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-[var(--text-heading)]">
                    {language === 'bn' ? 'ডেমো কোর্স (ফ্রি প্রিভিউ)' : 'Demo Course (Free Preview)'}
                  </h4>
                  <p className="text-[10px] text-[var(--text-secondary)]">
                    {language === 'bn' ? 'অনুমোদন বা এনরোলমেন্ট ছাড়াই স্টুডেন্টরা সরাসরি প্রবেশ করতে পারবে।' : 'Students can access directly without enrollment or payment.'}
                  </p>
                </div>
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    id="checkbox-edit-course-is-demo"
                    checked={editCourseForm.isDemo}
                    onChange={(e) => setEditCourseForm({ ...editCourseForm, isDemo: e.target.checked })}
                    className="w-4 h-4 text-blue-600 rounded accent-blue-600 cursor-pointer"
                  />
                  <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                    {editCourseForm.isDemo ? (language === 'bn' ? 'সক্রিয়' : 'Active') : (language === 'bn' ? 'বন্ধ' : 'Off')}
                  </span>
                </label>
              </div>

              {/* Referral Policy Section */}
              <div className="p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/50 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/20">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-[var(--text-heading)]">
                        {language === 'bn' ? 'রেফারেল পলিসি (Course Referral Policy)' : 'Course Referral Policy'}
                      </h4>
                      <p className="text-[10px] text-[var(--text-secondary)]">
                        {language === 'bn' ? 'শুধুমাত্র এই নির্দিষ্ট কোর্সের জন্য নিজস্ব রেফারেল পলিসি সেট করুন' : 'Set custom referral policy for this course'}
                      </p>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="checkbox-edit-course-referral-enabled"
                      checked={editCourseForm.referralEnabled}
                      onChange={(e) => setEditCourseForm({ ...editCourseForm, referralEnabled: e.target.checked })}
                      className="w-4 h-4 text-emerald-600 rounded accent-emerald-600 cursor-pointer"
                    />
                    <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      {editCourseForm.referralEnabled ? (language === 'bn' ? 'সক্রিয় (ON)' : 'ON') : (language === 'bn' ? 'বন্ধ (OFF)' : 'OFF')}
                    </span>
                  </label>
                </div>

                {editCourseForm.referralEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--border-color)]">
                    {/* Student Discount */}
                    <div className="p-3 bg-[var(--surface-primary)] rounded-xl border border-[var(--border-color)] space-y-2">
                      <label className="block text-xs font-bold text-[var(--text-heading)]">
                        {language === 'bn' ? 'শিক্ষার্থী ছাড় (Student Discount)' : 'Student Discount'}
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 p-1 bg-[var(--surface-secondary)] rounded-lg text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setEditCourseForm({ ...editCourseForm, studentDiscountType: 'percentage' })}
                          className={`py-1 rounded-md text-center transition-colors cursor-pointer ${editCourseForm.studentDiscountType === 'percentage' ? 'bg-[var(--brand-primary)] text-white shadow-xs' : 'text-[var(--text-secondary)]'}`}
                        >
                          পার্সেন্টেজ (%)
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditCourseForm({ ...editCourseForm, studentDiscountType: 'fixed' })}
                          className={`py-1 rounded-md text-center transition-colors cursor-pointer ${editCourseForm.studentDiscountType === 'fixed' ? 'bg-[var(--brand-primary)] text-white shadow-xs' : 'text-[var(--text-secondary)]'}`}
                        >
                          নির্দিষ্ট টাকা (৳)
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          type="number"
                          min="0"
                          value={editCourseForm.studentDiscountValue}
                          onChange={(e) => setEditCourseForm({ ...editCourseForm, studentDiscountValue: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:border-[var(--brand-primary)] font-inter font-bold"
                          placeholder={editCourseForm.studentDiscountType === 'percentage' ? 'যেমন: 5' : 'যেমন: 50'}
                        />
                        <span className="absolute right-3 top-2 text-xs text-[var(--text-muted)] font-bold">
                          {editCourseForm.studentDiscountType === 'percentage' ? '%' : '৳'}
                        </span>
                      </div>
                    </div>

                    {/* Referrer Commission */}
                    <div className="p-3 bg-[var(--surface-primary)] rounded-xl border border-[var(--border-color)] space-y-2">
                      <label className="block text-xs font-bold text-[var(--text-heading)]">
                        {language === 'bn' ? 'রেফারার কমিশন (Referrer Commission)' : 'Referrer Commission'}
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 p-1 bg-[var(--surface-secondary)] rounded-lg text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setEditCourseForm({ ...editCourseForm, referrerCommissionType: 'percentage' })}
                          className={`py-1 rounded-md text-center transition-colors cursor-pointer ${editCourseForm.referrerCommissionType === 'percentage' ? 'bg-emerald-600 text-white shadow-xs' : 'text-[var(--text-secondary)]'}`}
                        >
                          পার্সেন্টেজ (%)
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditCourseForm({ ...editCourseForm, referrerCommissionType: 'fixed' })}
                          className={`py-1 rounded-md text-center transition-colors cursor-pointer ${editCourseForm.referrerCommissionType === 'fixed' ? 'bg-emerald-600 text-white shadow-xs' : 'text-[var(--text-secondary)]'}`}
                        >
                          নির্দিষ্ট টাকা (৳)
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          type="number"
                          min="0"
                          value={editCourseForm.referrerCommissionValue}
                          onChange={(e) => setEditCourseForm({ ...editCourseForm, referrerCommissionValue: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:border-emerald-500 font-inter font-bold"
                          placeholder={editCourseForm.referrerCommissionType === 'percentage' ? 'যেমন: 10' : 'যেমন: 100'}
                        />
                        <span className="absolute right-3 top-2 text-xs text-[var(--text-muted)] font-bold">
                          {editCourseForm.referrerCommissionType === 'percentage' ? '%' : '৳'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Links & Resources Section */}
              <div className="p-3.5 bg-[var(--surface-secondary)] rounded-2xl border border-[var(--border-color)] space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-600 flex items-center justify-center border border-purple-500/20">
                      <LinkIcon className="w-4 h-4" />
                    </div>
                    <h4 className="text-xs font-bold text-[var(--text-heading)]">লিংক ও রিসোর্স (Links & Resources)</h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => addResource(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 text-white text-[10px] font-bold hover:bg-purple-700 transition-colors shadow-sm cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    যুক্ত করুন
                  </button>
                </div>

                <div className="px-1 pb-1">
                  <label className="block text-[10px] font-bold text-[var(--text-secondary)] uppercase tracking-wider mb-1 px-1">
                    {language === 'bn' ? 'গ্রুপের নাম (Group Name)' : 'Link Group Name'}
                  </label>
                  <input
                    id="input-edit-course-resource-group-name"
                    type="text"
                    placeholder={language === 'bn' ? 'যেমন: Student Community (ফাঁকা রাখলে "Links" দেখাবে)' : 'e.g. Student Community (fallback: "Links")'}
                    value={editCourseForm.resourceGroupName}
                    onChange={(e) => setEditCourseForm({ ...editCourseForm, resourceGroupName: e.target.value })}
                    className="w-full px-3.5 py-2.5 text-xs bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-1 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)]"
                  />
                </div>

                <div className="space-y-3">
                  {editCourseForm.resources && editCourseForm.resources.length > 0 ? (
                    editCourseForm.resources.map((res, idx) => {
                      const IconComponent = RESOURCE_ICON_MAP[res.icon] || LinkIcon;
                      return (
                        <div key={res.id} className={`p-3 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] space-y-3 transition-all ${!res.enabled ? 'opacity-60 bg-[var(--surface-secondary)] grayscale-[0.5]' : ''}`}>
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 flex-1">
                              <div className="flex flex-col gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => moveResource(true, idx, 'up')}
                                  disabled={idx === 0}
                                  className="p-1 rounded-md hover:bg-[var(--surface-secondary)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ChevronUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveResource(true, idx, 'down')}
                                  disabled={idx === (editCourseForm.resources?.length || 0) - 1}
                                  className="p-1 rounded-md hover:bg-[var(--surface-secondary)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ChevronDown className="w-3 h-3" />
                                </button>
                              </div>
                              
                              <div className="flex-1 space-y-2">
                                <div className="flex gap-2">
                                  <div className="w-9 h-9 shrink-0 relative group">
                                    <div className="w-full h-full rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-center text-[var(--text-primary)]">
                                      <IconComponent className="w-4 h-4" />
                                    </div>
                                    <select
                                      value={res.icon}
                                      onChange={(e) => updateResource(true, res.id, { icon: e.target.value })}
                                      className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                                    >
                                      {RESOURCE_ICONS.map(i => (
                                        <option key={i.name} value={i.name}>{i.label}</option>
                                      ))}
                                    </select>
                                  </div>
                                  <input
                                    type="text"
                                    placeholder="নাম (যেমন: Discussion Group)"
                                    value={res.name}
                                    onChange={(e) => updateResource(true, res.id, { name: e.target.value })}
                                    className="flex-1 px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:border-purple-500 focus:outline-hidden"
                                  />
                                </div>
                              </div>
                            </div>
                            
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => updateResource(true, res.id, { enabled: !res.enabled })}
                                title={res.enabled ? "Disable" : "Enable"}
                                className={`p-2 rounded-lg transition-colors cursor-pointer ${res.enabled ? 'text-green-500 bg-green-500/10 hover:bg-green-500/20' : 'text-gray-400 bg-gray-400/10 hover:bg-gray-400/20'}`}
                              >
                                {res.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm('Delete this resource?')) {
                                    removeResource(true, res.id);
                                  }
                                }}
                                className="p-2 rounded-lg text-red-500 bg-red-500/10 hover:bg-red-500/20 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          
                          <div>
                            <input
                              type="text"
                              placeholder="URL (https://...)"
                              value={res.url}
                              onChange={(e) => updateResource(true, res.id, { url: e.target.value })}
                              className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:border-purple-500 focus:outline-hidden font-mono"
                            />
                          </div>
                        </div>
                      )
                    })
                  ) : (
                    <div className="py-8 flex flex-col items-center justify-center border-2 border-dashed border-[var(--border-color)] rounded-2xl opacity-50">
                      <LinkIcon className="w-6 h-6 mb-2" />
                      <p className="text-[10px] font-medium">কোনো রিসোর্স নেই</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Integrated Chapter Selection Section (Existing Preserved + Imported Library + Manual) */}
              <CourseFormChapterSelector
                existingSubjects={(editingCourse || selectedCourse)?.subjects || []}
                queuedChapters={queuedCourseChapters}
                onChangeQueuedChapters={setQueuedCourseChapters}
                courseCategory={editCourseForm.category}
                courseCategoryLabelEn={editCourseForm.categoryLabelEn}
                courseCategoryLabelBn={editCourseForm.categoryLabelBn}
                appCategories={categories}
                onOpenLibraryManager={() => setIsLibraryManagerModalOpen(true)}
              />

              {courseFormError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{courseFormError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditCourseModalOpen(false);
                    setEditingCourse(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  id="btn-submit-edit-course"
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 text-xs font-semibold btn-nexora-primary rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? t('savingBtn') : t('saveChangesBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* QUICK ADD CATEGORY MODAL */}
      {/* ==================================================== */}
      {isQuickAddCategoryOpen && (
        <div className="fixed inset-0 z-60 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-sm w-full p-5 shadow-2xl space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-[var(--brand-primary)]" />
                <h4 className="text-sm font-bold text-[var(--text-heading)]">
                  {t('createCategoryModalTitle')}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setIsQuickAddCategoryOpen(false)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg cursor-pointer"
              >
                <XCircle className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-left">
              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                  {t('categoryNameBnLabel')} *
                </label>
                <input
                  id="input-quick-cat-name-bn"
                  type="text"
                  placeholder="যেমন: এইচএসসি বিজ্ঞান"
                  value={quickCategoryForm.nameBn}
                  onChange={(e) => setQuickCategoryForm((prev) => ({ ...prev, nameBn: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                  {t('categoryNameEnLabel')} *
                </label>
                <input
                  id="input-quick-cat-name-en"
                  type="text"
                  placeholder="e.g. HSC Science"
                  value={quickCategoryForm.nameEn}
                  onChange={(e) => {
                    const enVal = e.target.value;
                    const slugGen = enVal
                      .toLowerCase()
                      .trim()
                      .replace(/[^\w\s-]/g, '')
                      .replace(/[\s_-]+/g, '_');
                    setQuickCategoryForm((prev) => ({
                      ...prev,
                      nameEn: enVal,
                      slug: slugGen,
                    }));
                  }}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                  {t('categorySlugLabel')}
                </label>
                <input
                  id="input-quick-cat-slug"
                  type="text"
                  placeholder="e.g. hsc_science"
                  value={quickCategoryForm.slug}
                  onChange={(e) => setQuickCategoryForm((prev) => ({ ...prev, slug: e.target.value }))}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-mono"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsQuickAddCategoryOpen(false)}
                  className="px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] rounded-xl cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  id="btn-submit-quick-category"
                  type="button"
                  disabled={isSavingQuickCategory}
                  onClick={() => handleQuickCategorySubmit()}
                  className="px-4 py-1.5 text-xs font-semibold btn-nexora-primary rounded-xl shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {isSavingQuickCategory ? t('savingBtn') : t('publishCourseBtn')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL 2: CREATE SUBJECT MODAL (Library Selection + Manual Entry) */}
      {/* ==================================================== */}
      {isCreateSubjectModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl space-y-4 my-8 max-h-[90vh] flex flex-col text-left">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)] shrink-0">
              <div>
                <h3 className="text-base font-bold text-[var(--text-heading)]">{t('createSubjectModalTitle')}</h3>
                {selectedCourse && (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Course: <span className="font-semibold text-[var(--brand-primary)]">{selectedCourse.titleBn || selectedCourse.title}</span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setIsCreateSubjectModalOpen(false)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubjectSubmit} className="space-y-4 text-left overflow-y-auto pr-1 flex-1">
              <CourseSubjectSelector
                existingSubjects={selectedCourse?.subjects || []}
                courseCategory={selectedCourse?.category}
                courseCategoryLabelEn={selectedCourse?.categoryLabelEn}
                courseCategoryLabelBn={selectedCourse?.categoryLabelBn}
                appCategories={categories}
                queuedSubjects={queuedModalSubjects}
                onChangeQueuedSubjects={setQueuedModalSubjects}
                manualSubjectInput={subjectNameInput}
                onChangeManualSubjectInput={(val) => {
                  setSubjectNameInput(val);
                  if (subjectModalError) setSubjectModalError(null);
                }}
                onOpenLibraryManager={() => setIsLibraryManagerModalOpen(true)}
              />

              {subjectModalError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{subjectModalError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsCreateSubjectModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  id="btn-submit-create-subject"
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 text-xs font-semibold btn-nexora-primary rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {isSaving
                    ? t('savingBtn')
                    : queuedModalSubjects.length > 0
                    ? language === 'bn'
                      ? `${queuedModalSubjects.length + (subjectNameInput.trim() ? 1 : 0)} টি সাবজেক্ট সংরক্ষণ করুন`
                      : `Save ${queuedModalSubjects.length + (subjectNameInput.trim() ? 1 : 0)} Subject(s)`
                    : t('saveChangesBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL 3: EDIT SUBJECT MODAL (Subject Name only) */}
      {/* ==================================================== */}
      {isEditSubjectModalOpen && editingSubject && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <h3 className="text-base font-bold text-[var(--text-heading)]">{t('editSubjectModalTitle')}</h3>
              <button
                onClick={() => setIsEditSubjectModalOpen(false)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditSubjectSubmit} className="space-y-4 text-left">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5">
                  {t('subjectNameLabel')} *
                </label>
                <input
                  id="input-edit-subject-name"
                  type="text"
                  required
                  value={subjectNameInput}
                  onChange={(e) => setSubjectNameInput(e.target.value)}
                  autoFocus
                  className="w-full px-3.5 py-2.5 text-sm bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:border-[var(--brand-primary)] focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditSubjectModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  id="btn-submit-edit-subject"
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 text-xs font-semibold btn-nexora-primary rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? t('savingBtn') : t('saveChangesBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL 4: CREATE CHAPTER MODAL (Library Selection + Manual Creation) */}
      {/* ==================================================== */}
      {isCreateChapterModalOpen && targetSubjectForChapter && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl space-y-4 my-8 max-h-[90vh] flex flex-col text-left">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)] shrink-0">
              <div>
                <h3 className="text-base font-bold text-[var(--text-heading)]">{t('createChapterModalTitle')}</h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Subject: <span className="font-semibold text-[var(--brand-primary)]">{targetSubjectForChapter.title}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateChapterModalOpen(false)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateChapterSubmit} className="space-y-4 text-left overflow-y-auto pr-1 flex-1">
              <CourseFormChapterSelector
                existingSubjects={selectedCourse?.subjects || []}
                queuedChapters={chapterModalQueued}
                onChangeQueuedChapters={setChapterModalQueued}
                fixedTargetSubject={targetSubjectForChapter}
                courseCategory={selectedCourse?.category}
                courseCategoryLabelEn={selectedCourse?.categoryLabelEn}
                courseCategoryLabelBn={selectedCourse?.categoryLabelBn}
                appCategories={categories}
                manualChapterInput={chapterNameInput}
                onChangeManualChapterInput={(val) => {
                  setChapterNameInput(val);
                  if (chapterModalError) setChapterModalError(null);
                }}
                onOpenLibraryManager={() => setIsLibraryManagerModalOpen(true)}
              />

              {chapterModalError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{chapterModalError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsCreateChapterModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  id="btn-submit-create-chapter"
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 text-xs font-semibold btn-nexora-primary rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {isSaving
                    ? t('savingBtn')
                    : chapterModalQueued.length > 0
                    ? language === 'bn'
                      ? `${chapterModalQueued.length} টি অধ্যায় সংরক্ষণ করুন`
                      : `Save ${chapterModalQueued.length} Chapter(s)`
                    : t('saveChangesBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL 5: EDIT CHAPTER MODAL (Chapter Name only) */}
      {/* ==================================================== */}
      {isEditChapterModalOpen && editingChapter && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <h3 className="text-base font-bold text-[var(--text-heading)]">{t('editChapterModalTitle')}</h3>
              <button
                onClick={() => setIsEditChapterModalOpen(false)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditChapterSubmit} className="space-y-4 text-left">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5">
                  {t('chapterNameLabel')} *
                </label>
                <input
                  id="input-edit-chapter-name"
                  type="text"
                  required
                  value={chapterNameInput}
                  onChange={(e) => setChapterNameInput(e.target.value)}
                  autoFocus
                  className="w-full px-3.5 py-2.5 text-sm bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:border-[var(--brand-primary)] focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditChapterModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  id="btn-submit-edit-chapter"
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 text-xs font-semibold btn-nexora-primary rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? t('savingBtn') : t('saveChangesBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL 6: ADD LECTURE MODAL */}
      {/* ==================================================== */}
      {isAddLectureModalOpen && targetChapterForLecture && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-xl w-full p-5 sm:p-6 shadow-2xl space-y-4 my-8 max-h-[90vh] flex flex-col text-left">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)] shrink-0">
              <div>
                <h3 className="text-base font-bold text-[var(--text-heading)]">{t('addLectureModalTitle')}</h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Chapter: <span className="font-semibold text-[var(--brand-primary)]">{targetChapterForLecture.chapterTitle}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsAddLectureModalOpen(false)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddLectureSubmit} className="space-y-3.5 text-left overflow-y-auto pr-1 flex-1">
              {(() => {
                const modalSubject = (selectedCourse?.subjects || []).find((s) => s.id === targetChapterForLecture.subjectId);
                const modalChapter = (modalSubject?.chapters || []).find((c) => c.id === targetChapterForLecture.chapterId);
                const existingLecs = (modalChapter?.lectures || modalChapter?.classes || []);

                return (
                  <div className="space-y-3">
                    {existingLecs.length > 0 && (
                      <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                        <button
                          type="button"
                          onClick={() => {
                            setLectureAddMode('new');
                            setLectureFormError(null);
                          }}
                          className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                            lectureAddMode === 'new'
                              ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {language === 'bn' ? '+ নতুন লেকচার যুক্ত করুন' : '+ Add New Lecture(s)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setLectureAddMode('existing');
                            setLectureFormError(null);
                            if (!selectedExistingLectureId && existingLecs[0]?.id) {
                              setSelectedExistingLectureId(existingLecs[0].id);
                            }
                          }}
                          className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                            lectureAddMode === 'existing'
                              ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {language === 'bn'
                            ? `বিদ্যমান লেকচারে যুক্ত (${existingLecs.length})`
                            : `Select Existing Lecture (${existingLecs.length})`}
                        </button>
                      </div>
                    )}

                    {lectureAddMode === 'existing' && existingLecs.length > 0 ? (
                      <div className="p-3 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] space-y-2">
                        <label className="block text-xs font-semibold text-[var(--text-heading)]">
                          {language === 'bn' ? 'বিদ্যমান লেকচার নির্বাচন করুন *' : 'Select Existing Lecture *'}
                        </label>
                        <select
                          value={selectedExistingLectureId}
                          onChange={(e) => setSelectedExistingLectureId(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                        >
                          {existingLecs.map((lec, idx) => (
                            <option key={lec.id} value={lec.id}>
                              {idx + 1}. {lec.titleBn || lec.title}
                              {isLectureItemFullLecture(lec) ? ' (Full Lecture)' : ''}
                            </option>
                          ))}
                        </select>
                        <p className="text-[10px] text-[var(--text-secondary)]">
                          {language === 'bn'
                            ? 'নিচে দেয়া ভিডিও সোর্স বা স্লাইড এই নির্বাচিত লেকচারে নিরাপদে যুক্ত হবে; পুরনো কোনো ভিডিও বা রিসোর্স মুছবে না।'
                            : 'New video sources or slides added below will be appended safely without removing existing content.'}
                        </p>
                      </div>
                    ) : (
                      <LectureMultiSelectorPanel
                        existingLectures={existingLecs}
                        queuedLectures={queuedLectures}
                        onChangeQueuedLectures={setQueuedLectures}
                        manualTitleInput={lectureForm.titleBn || lectureForm.title}
                        onChangeManualTitleInput={(val) => {
                          setLectureForm((prev) => ({
                            ...prev,
                            title: val,
                            titleBn: val,
                          }));
                          if (lectureFormError) setLectureFormError(null);
                        }}
                        manualLectureType={lectureTypeInput}
                        onChangeManualLectureType={setLectureTypeInput}
                      />
                    )}
                  </div>
                );
              })()}

              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  Source Type
                </label>
                <select
                  id="select-lecture-source-type"
                  value={lectureForm.sourceType}
                  onChange={(e) => setLectureForm({ ...lectureForm, sourceType: e.target.value as SourceType })}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                >
                  <option value="youtube">YouTube Unlisted</option>
                  <option value="direct_video">Google Drive / Gemini / Direct MP4</option>
                  <option value="custom_hls">Custom HLS / CDN</option>
                  <option value="vimeo">Private Embed / Iframe</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {t('videoUrlPrivateLabel')}
                </label>
                <input
                  id="input-lecture-video-url"
                  type="text"
                  placeholder="YouTube, Google Drive, Gemini Storage, MP4 or Embed Link"
                  value={lectureForm.videoUrl}
                  onChange={(e) => setLectureForm({ ...lectureForm, videoUrl: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-mono"
                />
              </div>

              {/* Live Stream Configuration */}
              <div className="p-3.5 bg-red-500/5 rounded-2xl border border-red-500/20 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Radio className="w-4 h-4 text-red-600" />
                    <span className="text-xs font-bold text-[var(--text-heading)]">
                      🔴 YouTube Unlisted Live Stream
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="checkbox-lecture-is-live"
                      checked={lectureForm.isLive}
                      onChange={(e) =>
                        setLectureForm({
                          ...lectureForm,
                          isLive: e.target.checked,
                          liveStatus: e.target.checked ? 'live' : 'ended',
                        })
                      }
                      className="w-4 h-4 text-red-600 rounded accent-red-600"
                    />
                    <span className="text-xs font-semibold text-red-600 dark:text-red-400">
                      লাইভ ক্লাস হিসেবে নিন
                    </span>
                  </label>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-red-500/10">
                  <div className="flex items-center gap-2">
                    <PlayCircle className="w-4 h-4 text-blue-600" />
                    <span className="text-xs font-bold text-[var(--text-heading)]">
                      Demo Class / Free Preview
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="checkbox-lecture-is-demo"
                      checked={lectureForm.isDemo}
                      onChange={(e) =>
                        setLectureForm({
                          ...lectureForm,
                          isDemo: e.target.checked,
                        })
                      }
                      className="w-4 h-4 text-blue-600 rounded accent-blue-600"
                    />
                    <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                      ডেমো ক্লাস হিসেবে দেখান
                    </span>
                  </label>
                </div>

                {lectureForm.isLive && (
                  <div className="space-y-2 pt-1 border-t border-red-500/15">
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                        লাইভ স্ট্যাটাস (Status)
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setLectureForm({ ...lectureForm, liveStatus: 'live' })}
                          className={`px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-all ${
                            lectureForm.liveStatus === 'live'
                              ? 'bg-red-600 text-white shadow-xs'
                              : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                          }`}
                        >
                          <span>🔴 Live Now</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setLectureForm({ ...lectureForm, liveStatus: 'upcoming' })}
                          className={`px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-all ${
                            lectureForm.liveStatus === 'upcoming'
                              ? 'bg-amber-600 text-white shadow-xs'
                              : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                          }`}
                        >
                          <span>⏳ Upcoming</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setLectureForm({ ...lectureForm, liveStatus: 'ended' })}
                          className={`px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-all ${
                            lectureForm.liveStatus === 'ended'
                              ? 'bg-slate-700 text-white shadow-xs'
                              : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                          }`}
                        >
                          <span>⏹️ Ended</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                        YouTube Unlisted Live Link
                      </label>
                      <input
                        id="input-lecture-live-stream-url"
                        type="text"
                        placeholder="https://www.youtube.com/watch?v=... or https://youtube.com/live/..."
                        value={lectureForm.liveStreamUrl}
                        onChange={(e) => setLectureForm({ ...lectureForm, liveStreamUrl: e.target.value })}
                        className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-red-500 focus:outline-hidden font-mono"
                      />
                      <p className="text-[10px] text-[var(--text-secondary)] mt-1">
                        💡 এই আনলিস্টেড লাইভ লিংকটি সুরক্ষিতভাবে নেক্সোরা প্লেয়ারে চলবে।
                      </p>
                    </div>

                    {lectureForm.liveStatus === 'upcoming' && (
                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                          শিডিউল / সময় নোট (ঐচ্ছিক)
                        </label>
                        <input
                          id="input-lecture-live-schedule"
                          type="text"
                          placeholder="যেমন: আজ রাত ৮:০০ টা"
                          value={lectureForm.liveScheduledAt}
                          onChange={(e) => setLectureForm({ ...lectureForm, liveScheduledAt: e.target.value })}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Multi-Slide Attachment with Custom Editor */}
              <div className="p-4 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)] space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Presentation className="w-4 h-4 text-[var(--brand-primary)]" />
                    <div>
                      <h4 className="text-xs font-bold text-[var(--text-heading)]">
                        {language === 'bn' ? 'লেকচার স্লাইড ও স্টাডি শিট' : 'Lecture Slides & Study Materials'}
                      </h4>
                      <p className="text-[10px] text-[var(--text-secondary)]">
                        {language === 'bn'
                          ? 'কাস্টম নাম, আইকন ও লিংক সহ একাধিক স্লাইড যুক্ত ও নিয়ন্ত্রণ করুন'
                          : 'Attach multiple slides with custom names, icons and URLs'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-1">
                    {lectureForm.slides.length > 0 ? (
                      <div className="space-y-2">
                        <p className="text-[11px] font-semibold text-[var(--text-heading)] flex items-center justify-between">
                          <span>{language === 'bn' ? 'সংযুক্ত স্লাইডসমূহ:' : 'Attached Slides:'}</span>
                          <span className="text-[10px] text-[var(--text-secondary)] font-normal">
                            মোট: {lectureForm.slides.length} টি
                          </span>
                        </p>
                        {lectureForm.slides.map((sld, sIdx) => {
                          const IconC = getSlideIconComponent(sld.icon);
                          const isBeingEdited = editingAddSlideIdx === sIdx;
                          return (
                            <div
                              key={sld.id || sIdx}
                              className={`p-2.5 rounded-xl border transition-all flex items-center justify-between gap-2.5 ${
                                isBeingEdited
                                  ? 'bg-[var(--brand-soft)]/40 border-[var(--brand-primary)]'
                                  : 'bg-[var(--surface-primary)] border-[var(--border-color)]'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-8 h-8 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                                  <IconC className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-bold text-[var(--text-heading)] truncate">
                                      {sld.titleBn || sld.title}
                                    </span>
                                    <span className="text-[10px] text-[var(--text-muted)] bg-[var(--surface-secondary)] px-1.5 py-0.2 rounded-md shrink-0">
                                      #{sIdx + 1}
                                    </span>
                                  </div>
                                  {sld.description && (
                                    <p className="text-[10px] text-[var(--text-secondary)] truncate">
                                      {sld.description}
                                    </p>
                                  )}
                                  <p className="text-[10px] text-[var(--text-muted)] truncate max-w-[200px] sm:max-w-xs font-mono">
                                    {sld.url || sld.slideUrl}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={sIdx === 0}
                                  onClick={() => handleMoveSlideInAddForm(sIdx, 'up')}
                                  className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={sIdx === lectureForm.slides.length - 1}
                                  onClick={() => handleMoveSlideInAddForm(sIdx, 'down')}
                                  className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleEditSlideInAddForm(sIdx)}
                                  className="p-1 rounded-lg text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSlideInAddForm(sIdx)}
                                  className="p-1 rounded-lg text-red-500 hover:bg-red-500/10 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-[var(--text-muted)] italic">
                        {language === 'bn'
                          ? 'নিচে স্লাইডের নাম, আইকন ও লিংক দিয়ে "যুক্ত করুন" বাটনে ক্লিক করুন (অথবা সরাসরি সংরক্ষণ করুন)।'
                          : 'Enter slide details below and click Add (or save directly).'}
                      </p>
                    )}

                    <div className="p-3.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--brand-primary)]/30 space-y-3">
                      <div className="flex items-center justify-between pb-1 border-b border-[var(--border-color)]">
                        <span className="text-xs font-bold text-[var(--brand-primary)] flex items-center gap-1.5">
                          <Plus className="w-3.5 h-3.5" />
                          <span>
                            {editingAddSlideIdx !== null
                              ? (language === 'bn' ? 'স্লাইড এন্ট্রি সম্পাদনা' : 'Edit Slide Entry')
                              : (language === 'bn' ? 'নতুন স্লাইড / শিট এন্ট্রি যোগ করুন' : 'Add Slide Entry')}
                          </span>
                        </span>
                        {editingAddSlideIdx !== null && (
                          <button
                            type="button"
                            onClick={handleCancelEditSlideInAddForm}
                            className="text-[11px] text-[var(--text-secondary)] hover:text-red-500 cursor-pointer"
                          >
                            {language === 'bn' ? 'সম্পাদনা বাতিল' : 'Cancel Edit'}
                          </button>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                          {language === 'bn' ? 'কাস্টম প্রদর্শিত নাম (ঐচ্ছিক)' : 'Custom Display Name (Optional)'}
                        </label>
                        <input
                          id="input-lecture-slide-title"
                          type="text"
                          placeholder={
                            language === 'bn'
                              ? `খালি রাখলে অটো নাম হবে: ${getDefaultSlideTitleForIcon(addSlideEntry.icon)}`
                              : `Optional — defaults to "${getDefaultSlideTitleForIcon(addSlideEntry.icon)}"`
                          }
                          value={addSlideEntry.title}
                          onChange={(e) => {
                            const val = e.target.value;
                            setAddSlideEntry((prev) => ({ ...prev, title: val }));
                            setLectureForm((prev) => ({ ...prev, slideTitleBn: val, slideTitle: val }));
                          }}
                          className="w-full px-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                          {language === 'bn' ? 'কাস্টম আইকন নির্বাচন করুন' : 'Select Icon'}
                        </label>
                        <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                          {SLIDE_CUSTOM_ICONS.map((ico) => {
                            const IconComponent = ico.icon;
                            const isSelected = addSlideEntry.icon === ico.name;
                            return (
                              <button
                                key={ico.name}
                                type="button"
                                onClick={() => setAddSlideEntry((prev) => ({ ...prev, icon: ico.name }))}
                                className={`px-2 py-1.5 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                                  isSelected
                                    ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)] shadow-xs'
                                    : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border-[var(--border-color)] hover:border-[var(--brand-primary)]/40 hover:text-[var(--text-primary)]'
                                }`}
                              >
                                <IconComponent className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{ico.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                          {language === 'bn' ? 'স্লাইড / ফাইল ইউআরএল *' : 'Slide / File URL *'}
                        </label>
                        <input
                          id="input-lecture-slide-url"
                          type="text"
                          placeholder={t('slideUrlPlaceholder')}
                          value={addSlideEntry.url}
                          onChange={(e) => {
                            const val = e.target.value;
                            setAddSlideEntry((prev) => ({ ...prev, url: val }));
                            setLectureForm((prev) => ({ ...prev, slideUrl: val }));
                          }}
                          className="w-full px-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden font-mono"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                          {language === 'bn' ? 'সংক্ষিপ্ত বিবরণ বা নোট (ঐচ্ছিক)' : 'Description / Note (Optional)'}
                        </label>
                        <input
                          type="text"
                          placeholder={language === 'bn' ? 'যেমন: পেজ ১-২০ গুরুত্বপূর্ণ সূত্রাবলী' : 'e.g. Important formula summary'}
                          value={addSlideEntry.description}
                          onChange={(e) => setAddSlideEntry((prev) => ({ ...prev, description: e.target.value }))}
                          className="w-full px-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={handleAddOrUpdateSlideInAddForm}
                        className="w-full py-2 rounded-xl btn-nexora-primary text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          {editingAddSlideIdx !== null
                            ? (language === 'bn' ? 'স্লাইড এন্ট্রি হালনাগাদ করুন' : 'Update Slide Entry')
                            : (language === 'bn' ? '+ এই স্লাইড এন্ট্রি যুক্ত করুন' : '+ Add This Slide Entry')}
                        </span>
                      </button>
                    </div>
                  </div>
              </div>

              {/* Extra Video Sources, PDF Files, and Resource Links (Add Modal) */}
              <div className="p-4 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)] space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                      <Video className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                      <span>{language === 'bn' ? 'অতিরিক্ত ভিডিও উৎস (ঐচ্ছিক)' : 'Extra Video Sources (Optional)'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => addLectureSource(false)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-semibold hover:opacity-90 cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{language === 'bn' ? 'উৎস যুক্ত' : 'Add Source'}</span>
                    </button>
                  </div>
                  {(lectureForm.sources || []).map((src, idx) => (
                    <div key={src.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] items-center">
                      <input
                        type="text"
                        placeholder={language === 'bn' ? 'উৎসের নাম' : 'Source Name'}
                        value={src.nameBn || src.name}
                        onChange={(e) => updateLectureSource(false, src.id, { name: e.target.value, nameBn: e.target.value })}
                        className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden"
                      />
                      <select
                        value={src.type}
                        onChange={(e) => updateLectureSource(false, src.id, { type: e.target.value as SourceType })}
                        className="sm:col-span-3 px-2 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden"
                      >
                        <option value="youtube">YouTube</option>
                        <option value="direct_video">Drive / MP4</option>
                        <option value="custom_hls">HLS / CDN</option>
                        <option value="vimeo">Embed / iFrame</option>
                      </select>
                      <input
                        type="text"
                        placeholder="https://..."
                        value={src.url}
                        onChange={(e) => updateLectureSource(false, src.id, { url: e.target.value })}
                        className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => removeLectureSource(false, src.id)}
                        className="sm:col-span-1 p-1.5 text-red-500 hover:bg-red-500/10 rounded-lg justify-self-end cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2 pt-2 border-t border-[var(--border-color)]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                      <span>{language === 'bn' ? 'PDF ফাইল / নোটস (ঐচ্ছিক)' : 'PDF Files / Notes (Optional)'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => addLecturePdf(false)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-semibold hover:opacity-90 cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{language === 'bn' ? 'PDF যুক্ত' : 'Add PDF'}</span>
                    </button>
                  </div>
                  {(lectureForm.pdfFiles || []).map((pdf, idx) => (
                    <div key={pdf.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] items-center">
                      <input
                        type="text"
                        placeholder={language === 'bn' ? 'PDF শিরোনাম' : 'PDF Title'}
                        value={pdf.name}
                        onChange={(e) => updateLecturePdf(false, pdf.id, { name: e.target.value })}
                        className="sm:col-span-5 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden"
                      />
                      <input
                        type="text"
                        placeholder="PDF URL / Drive Link"
                        value={pdf.url}
                        onChange={(e) => updateLecturePdf(false, pdf.id, { url: e.target.value })}
                        className="sm:col-span-6 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => removeLecturePdf(false, pdf.id)}
                        className="sm:col-span-1 p-1.5 text-red-500 hover:bg-red-500/10 rounded-lg justify-self-end cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2 pt-2 border-t border-[var(--border-color)]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                      <LinkIcon className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                      <span>{language === 'bn' ? 'অতিরিক্ত রিসোর্স লিংক (ঐচ্ছিক)' : 'Resource Links (Optional)'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => addLectureGeneralResource(false)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-semibold hover:opacity-90 cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{language === 'bn' ? 'রিসোর্স যুক্ত' : 'Add Resource'}</span>
                    </button>
                  </div>
                  {(lectureForm.resources || []).map((res, idx) => (
                    <div key={res.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] items-center">
                      <input
                        type="text"
                        placeholder={language === 'bn' ? 'রিসোর্সের নাম' : 'Resource Title'}
                        value={res.name}
                        onChange={(e) => updateLectureGeneralResource(false, res.id, { name: e.target.value })}
                        className="sm:col-span-5 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden"
                      />
                      <input
                        type="text"
                        placeholder="https://..."
                        value={res.url}
                        onChange={(e) => updateLectureGeneralResource(false, res.id, { url: e.target.value })}
                        className="sm:col-span-6 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => removeLectureGeneralResource(false, res.id)}
                        className="sm:col-span-1 p-1.5 text-red-500 hover:bg-red-500/10 rounded-lg justify-self-end cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {lectureFormError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{lectureFormError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsAddLectureModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  id="btn-submit-add-lecture"
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 text-xs font-semibold btn-nexora-primary rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {isSaving
                    ? t('savingBtn')
                    : lectureAddMode === 'new' && queuedLectures.length > 0
                    ? language === 'bn'
                      ? `${queuedLectures.length + ((lectureForm.titleBn || lectureForm.title).trim() ? 1 : 0)} টি লেকচার সংরক্ষণ করুন`
                      : `Save ${queuedLectures.length + ((lectureForm.titleBn || lectureForm.title).trim() ? 1 : 0)} Lecture(s)`
                    : t('publishClassBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL 7: EDIT LECTURE MODAL */}
      {/* ==================================================== */}
      {isEditLectureModalOpen && editingLecture && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-2xl w-full p-6 shadow-2xl space-y-4 my-8 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)] shrink-0">
              <div>
                <h3 className="text-base font-bold text-[var(--text-heading)]">{t('editLectureModalTitle')}</h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  লেকচার আইডি: <span className="font-mono text-[var(--brand-primary)]">{editingLecture.lecture.id}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsEditLectureModalOpen(false);
                  setEditingLecture(null);
                }}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditLectureSubmit} className="space-y-3.5 text-left overflow-y-auto pr-1 flex-1">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {t('lectureTitleLabel')} *
                </label>
                <input
                  id="input-edit-lecture-title"
                  type="text"
                  required
                  value={editLectureForm.titleBn}
                  onChange={(e) =>
                    setEditLectureForm({ ...editLectureForm, titleBn: e.target.value, title: e.target.value })
                  }
                  className="w-full px-3.5 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    Source Type
                  </label>
                  <select
                    id="select-edit-lecture-source-type"
                    value={editLectureForm.sourceType}
                    onChange={(e) =>
                      setEditLectureForm({ ...editLectureForm, sourceType: e.target.value as SourceType })
                    }
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                  >
                    <option value="youtube">YouTube Unlisted</option>
                    <option value="direct_video">Google Drive / Gemini / Direct MP4</option>
                    <option value="custom_hls">Custom HLS / CDN</option>
                    <option value="vimeo">Private Embed / Iframe</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    {t('videoUrlPrivateLabel')}
                  </label>
                  <input
                    id="input-edit-lecture-video-url"
                    type="text"
                    placeholder="YouTube, Google Drive, Gemini Storage, MP4 or Embed Link"
                    value={editLectureForm.videoUrl}
                    onChange={(e) => setEditLectureForm({ ...editLectureForm, videoUrl: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden font-mono"
                  />
                </div>
              </div>

              {/* Live Stream Configuration */}
              <div className="p-3.5 bg-red-500/5 rounded-2xl border border-red-500/20 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Radio className="w-4 h-4 text-red-600" />
                    <span className="text-xs font-bold text-[var(--text-heading)]">
                      🔴 YouTube Unlisted Live Stream
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="checkbox-edit-lecture-is-live"
                      checked={editLectureForm.isLive}
                      onChange={(e) =>
                        setEditLectureForm({
                          ...editLectureForm,
                          isLive: e.target.checked,
                          liveStatus: e.target.checked ? 'live' : 'ended',
                        })
                      }
                      className="w-4 h-4 text-red-600 rounded accent-red-600"
                    />
                    <span className="text-xs font-semibold text-red-600 dark:text-red-400">
                      লাইভ ক্লাস হিসেবে নির্ধারণ করুন
                    </span>
                  </label>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-red-500/10">
                  <div className="flex items-center gap-2">
                    <PlayCircle className="w-4 h-4 text-blue-600" />
                    <span className="text-xs font-bold text-[var(--text-heading)]">
                      Demo Class / Free Preview
                    </span>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="checkbox-edit-lecture-is-demo"
                      checked={editLectureForm.isDemo}
                      onChange={(e) =>
                        setEditLectureForm({
                          ...editLectureForm,
                          isDemo: e.target.checked,
                        })
                      }
                      className="w-4 h-4 text-blue-600 rounded accent-blue-600"
                    />
                    <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                      ডেমো ক্লাস হিসেবে নির্ধারণ করুন
                    </span>
                  </label>
                </div>

                {editLectureForm.isLive && (
                  <div className="space-y-2 pt-1 border-t border-red-500/15">
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                        লাইভ স্ট্যাটাস (Status)
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setEditLectureForm({ ...editLectureForm, liveStatus: 'live' })}
                          className={`px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-all ${
                            editLectureForm.liveStatus === 'live'
                              ? 'bg-red-600 text-white shadow-xs'
                              : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                          }`}
                        >
                          <span>🔴 Live Now</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditLectureForm({ ...editLectureForm, liveStatus: 'upcoming' })}
                          className={`px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-all ${
                            editLectureForm.liveStatus === 'upcoming'
                              ? 'bg-amber-600 text-white shadow-xs'
                              : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                          }`}
                        >
                          <span>⏳ Upcoming</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditLectureForm({ ...editLectureForm, liveStatus: 'ended' })}
                          className={`px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer transition-all ${
                            editLectureForm.liveStatus === 'ended'
                              ? 'bg-slate-700 text-white shadow-xs'
                              : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                          }`}
                        >
                          <span>⏹️ Ended</span>
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                        YouTube Unlisted Live Link
                      </label>
                      <input
                        id="input-edit-lecture-live-stream-url"
                        type="text"
                        placeholder="https://www.youtube.com/watch?v=... or https://youtube.com/live/..."
                        value={editLectureForm.liveStreamUrl}
                        onChange={(e) => setEditLectureForm({ ...editLectureForm, liveStreamUrl: e.target.value })}
                        className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-red-500 focus:outline-hidden font-mono"
                      />
                    </div>

                    {editLectureForm.liveStatus === 'upcoming' && (
                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                          শিডিউল / সময় নোট (ঐচ্ছিক)
                        </label>
                        <input
                          id="input-edit-lecture-live-schedule"
                          type="text"
                          placeholder="যেমন: আজ রাত ৮:০০ টা"
                          value={editLectureForm.liveScheduledAt}
                          onChange={(e) => setEditLectureForm({ ...editLectureForm, liveScheduledAt: e.target.value })}
                          className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Description */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {language === 'bn' ? 'ক্লাসের সংক্ষিপ্ত বিবরণ (ঐচ্ছিক)' : 'Class Description (Optional)'}
                </label>
                <textarea
                  rows={2}
                  placeholder={language === 'bn' ? 'এই ক্লাসে কী কী আলোচনা করা হবে...' : 'Brief lecture overview...'}
                  value={editLectureForm.description}
                  onChange={(e) => setEditLectureForm({ ...editLectureForm, description: e.target.value })}
                  className="w-full px-3.5 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden resize-none"
                />
              </div>

              {/* Multi-Slide Attachment with Custom Editor (Edit Modal) */}
              <div className="p-4 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)] space-y-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Presentation className="w-4 h-4 text-[var(--brand-primary)]" />
                    <div>
                      <h4 className="text-xs font-bold text-[var(--text-heading)]">
                        {language === 'bn' ? 'লেকচার স্লাইড ও স্টাডি শিট' : 'Lecture Slides & Study Materials'}
                      </h4>
                      <p className="text-[10px] text-[var(--text-secondary)]">
                        {language === 'bn'
                          ? 'কাস্টম নাম, আইকন ও লিংক সহ একাধিক স্লাইড যুক্ত ও নিয়ন্ত্রণ করুন'
                          : 'Customize slide display names, icons and URLs'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 pt-1">
                    {editLectureForm.slides.length > 0 ? (
                      <div className="space-y-2">
                        <p className="text-[11px] font-semibold text-[var(--text-heading)] flex items-center justify-between">
                          <span>{language === 'bn' ? 'সংযুক্ত স্লাইডসমূহ:' : 'Attached Slides:'}</span>
                          <span className="text-[10px] text-[var(--text-secondary)] font-normal">
                            মোট: {editLectureForm.slides.length} টি
                          </span>
                        </p>
                        {editLectureForm.slides.map((sld, sIdx) => {
                          const IconC = getSlideIconComponent(sld.icon);
                          const isBeingEdited = editingEditSlideIdx === sIdx;
                          return (
                            <div
                              key={sld.id || sIdx}
                              className={`p-2.5 rounded-xl border transition-all flex items-center justify-between gap-2.5 ${
                                isBeingEdited
                                  ? 'bg-[var(--brand-soft)]/40 border-[var(--brand-primary)]'
                                  : 'bg-[var(--surface-primary)] border-[var(--border-color)]'
                              }`}
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-8 h-8 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                                  <IconC className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-bold text-[var(--text-heading)] truncate">
                                      {sld.titleBn || sld.title}
                                    </span>
                                    <span className="text-[10px] text-[var(--text-muted)] bg-[var(--surface-secondary)] px-1.5 py-0.2 rounded-md shrink-0">
                                      #{sIdx + 1}
                                    </span>
                                  </div>
                                  {sld.description && (
                                    <p className="text-[10px] text-[var(--text-secondary)] truncate">
                                      {sld.description}
                                    </p>
                                  )}
                                  <p className="text-[10px] text-[var(--text-muted)] truncate max-w-[200px] sm:max-w-xs font-mono">
                                    {sld.url || sld.slideUrl}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={sIdx === 0}
                                  onClick={() => handleMoveSlideInEditForm(sIdx, 'up')}
                                  className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={sIdx === editLectureForm.slides.length - 1}
                                  onClick={() => handleMoveSlideInEditForm(sIdx, 'down')}
                                  className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] disabled:opacity-30 cursor-pointer"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleEditSlideInEditForm(sIdx)}
                                  className="p-1 rounded-lg text-[var(--brand-primary)] hover:bg-[var(--brand-soft)] cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteSlideInEditForm(sIdx)}
                                  className="p-1 rounded-lg text-red-500 hover:bg-red-500/10 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-[var(--text-muted)] italic">
                        {language === 'bn'
                          ? 'নিচে স্লাইডের নাম, আইকন ও লিংক দিয়ে "যুক্ত করুন" বাটনে ক্লিক করুন (অথবা সরাসরি সংরক্ষণ করুন)।'
                          : 'Enter slide details below and click Add (or save directly).'}
                      </p>
                    )}

                    <div className="p-3.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--brand-primary)]/30 space-y-3">
                      <div className="flex items-center justify-between pb-1 border-b border-[var(--border-color)]">
                        <span className="text-xs font-bold text-[var(--brand-primary)] flex items-center gap-1.5">
                          <Plus className="w-3.5 h-3.5" />
                          <span>
                            {editingEditSlideIdx !== null
                              ? (language === 'bn' ? 'স্লাইড এন্ট্রি সম্পাদনা' : 'Edit Slide Entry')
                              : (language === 'bn' ? 'নতুন স্লাইড / শিট এন্ট্রি যোগ করুন' : 'Add Slide Entry')}
                          </span>
                        </span>
                        {editingEditSlideIdx !== null && (
                          <button
                            type="button"
                            onClick={handleCancelEditSlideInEditForm}
                            className="text-[11px] text-[var(--text-secondary)] hover:text-red-500 cursor-pointer"
                          >
                            {language === 'bn' ? 'সম্পাদনা বাতিল' : 'Cancel Edit'}
                          </button>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                          {language === 'bn' ? 'কাস্টম প্রদর্শিত নাম (ঐচ্ছিক)' : 'Custom Display Name (Optional)'}
                        </label>
                        <input
                          id="input-edit-lecture-slide-title"
                          type="text"
                          placeholder={
                            language === 'bn'
                              ? `খালি রাখলে অটো নাম হবে: ${getDefaultSlideTitleForIcon(editSlideEntry.icon)}`
                              : `Optional — defaults to "${getDefaultSlideTitleForIcon(editSlideEntry.icon)}"`
                          }
                          value={editSlideEntry.title}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditSlideEntry((prev) => ({ ...prev, title: val }));
                            setEditLectureForm((prev) => ({ ...prev, slideTitleBn: val }));
                          }}
                          className="w-full px-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                          {language === 'bn' ? 'কাস্টম আইকন নির্বাচন করুন' : 'Select Icon'}
                        </label>
                        <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                          {SLIDE_CUSTOM_ICONS.map((ico) => {
                            const IconComponent = ico.icon;
                            const isSelected = editSlideEntry.icon === ico.name;
                            return (
                              <button
                                key={ico.name}
                                type="button"
                                onClick={() => setEditSlideEntry((prev) => ({ ...prev, icon: ico.name }))}
                                className={`px-2 py-1.5 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                                  isSelected
                                    ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)] shadow-xs'
                                    : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border-[var(--border-color)] hover:border-[var(--brand-primary)]/40 hover:text-[var(--text-primary)]'
                                }`}
                              >
                                <IconComponent className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{ico.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                          {language === 'bn' ? 'স্লাইড / ফাইল ইউআরএল *' : 'Slide / File URL *'}
                        </label>
                        <input
                          id="input-edit-lecture-slide-url"
                          type="text"
                          placeholder={t('slideUrlPlaceholder')}
                          value={editSlideEntry.url}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditSlideEntry((prev) => ({ ...prev, url: val }));
                            setEditLectureForm((prev) => ({ ...prev, slideUrl: val }));
                          }}
                          className="w-full px-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden font-mono"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1">
                          {language === 'bn' ? 'সংক্ষিপ্ত বিবরণ বা নোট (ঐচ্ছিক)' : 'Description / Note (Optional)'}
                        </label>
                        <input
                          type="text"
                          placeholder={language === 'bn' ? 'যেমন: পেজ ১-২০ গুরুত্বপূর্ণ সূত্রাবলী' : 'e.g. Important formula summary'}
                          value={editSlideEntry.description}
                          onChange={(e) => setEditSlideEntry((prev) => ({ ...prev, description: e.target.value }))}
                          className="w-full px-3 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-hidden"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={handleAddOrUpdateSlideInEditForm}
                        className="w-full py-2 rounded-xl btn-nexora-primary text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          {editingEditSlideIdx !== null
                            ? (language === 'bn' ? 'স্লাইড এন্ট্রি হালনাগাদ করুন' : 'Update Slide Entry')
                            : (language === 'bn' ? '+ এই স্লাইড এন্ট্রি যুক্ত করুন' : '+ Add This Slide Entry')}
                        </span>
                      </button>
                    </div>
                  </div>
              </div>

              {/* Extra Video Sources, PDF Files, and Resource Links (Edit Modal) */}
              <div className="p-4 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)] space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                      <Video className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                      <span>{language === 'bn' ? 'অতিরিক্ত ভিডিও উৎস (ঐচ্ছিক)' : 'Extra Video Sources (Optional)'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => addLectureSource(true)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-semibold hover:opacity-90 cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{language === 'bn' ? 'উৎস যুক্ত' : 'Add Source'}</span>
                    </button>
                  </div>
                  {(editLectureForm.sources || []).map((src, idx) => (
                    <div key={src.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] items-center">
                      <input
                        type="text"
                        placeholder={language === 'bn' ? 'উৎসের নাম' : 'Source Name'}
                        value={src.nameBn || src.name}
                        onChange={(e) => updateLectureSource(true, src.id, { name: e.target.value, nameBn: e.target.value })}
                        className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden"
                      />
                      <select
                        value={src.type}
                        onChange={(e) => updateLectureSource(true, src.id, { type: e.target.value as SourceType })}
                        className="sm:col-span-3 px-2 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden"
                      >
                        <option value="youtube">YouTube</option>
                        <option value="direct_video">Drive / MP4</option>
                        <option value="custom_hls">HLS / CDN</option>
                        <option value="vimeo">Embed / iFrame</option>
                      </select>
                      <input
                        type="text"
                        placeholder="https://..."
                        value={src.url}
                        onChange={(e) => updateLectureSource(true, src.id, { url: e.target.value })}
                        className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => removeLectureSource(true, src.id)}
                        className="sm:col-span-1 p-1.5 text-red-500 hover:bg-red-500/10 rounded-lg justify-self-end cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2 pt-2 border-t border-[var(--border-color)]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                      <span>{language === 'bn' ? 'PDF ফাইল / নোটস (ঐচ্ছিক)' : 'PDF Files / Notes (Optional)'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => addLecturePdf(true)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-semibold hover:opacity-90 cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{language === 'bn' ? 'PDF যুক্ত' : 'Add PDF'}</span>
                    </button>
                  </div>
                  {(editLectureForm.pdfFiles || []).map((pdf, idx) => (
                    <div key={pdf.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] items-center">
                      <input
                        type="text"
                        placeholder={language === 'bn' ? 'PDF শিরোনাম' : 'PDF Title'}
                        value={pdf.name}
                        onChange={(e) => updateLecturePdf(true, pdf.id, { name: e.target.value })}
                        className="sm:col-span-5 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden"
                      />
                      <input
                        type="text"
                        placeholder="PDF URL / Drive Link"
                        value={pdf.url}
                        onChange={(e) => updateLecturePdf(true, pdf.id, { url: e.target.value })}
                        className="sm:col-span-6 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => removeLecturePdf(true, pdf.id)}
                        className="sm:col-span-1 p-1.5 text-red-500 hover:bg-red-500/10 rounded-lg justify-self-end cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="space-y-2 pt-2 border-t border-[var(--border-color)]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                      <LinkIcon className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                      <span>{language === 'bn' ? 'অতিরিক্ত রিসোর্স লিংক (ঐচ্ছিক)' : 'Resource Links (Optional)'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => addLectureGeneralResource(true)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-semibold hover:opacity-90 cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{language === 'bn' ? 'রিসোর্স যুক্ত' : 'Add Resource'}</span>
                    </button>
                  </div>
                  {(editLectureForm.resources || []).map((res, idx) => (
                    <div key={res.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] items-center">
                      <input
                        type="text"
                        placeholder={language === 'bn' ? 'রিসোর্সের নাম' : 'Resource Title'}
                        value={res.name}
                        onChange={(e) => updateLectureGeneralResource(true, res.id, { name: e.target.value })}
                        className="sm:col-span-5 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden"
                      />
                      <input
                        type="text"
                        placeholder="https://..."
                        value={res.url}
                        onChange={(e) => updateLectureGeneralResource(true, res.id, { url: e.target.value })}
                        className="sm:col-span-6 px-2.5 py-1.5 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:outline-hidden font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => removeLectureGeneralResource(true, res.id)}
                        className="sm:col-span-1 p-1.5 text-red-500 hover:bg-red-500/10 rounded-lg justify-self-end cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {lectureFormError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{lectureFormError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditLectureModalOpen(false);
                    setEditingLecture(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  id="btn-submit-edit-lecture"
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 text-xs font-semibold btn-nexora-primary rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {isSaving ? t('savingBtn') : t('saveChangesBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* MODAL 8: QUICK LIVE BROADCAST CONTROL */}
      {/* ==================================================== */}
      {liveQuickTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-red-500/30 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 my-8">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-red-600/10 text-red-600 flex items-center justify-center border border-red-500/20">
                  <Radio className="w-4 h-4 animate-pulse" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-heading)]">
                    লাইভ ব্রডকাস্ট কন্ট্রোল
                  </h3>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    ইউটিউব আনলিস্টেড লাইভ স্ট্রিমিং
                  </p>
                </div>
              </div>
              <button
                onClick={() => setLiveQuickTarget(null)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-[var(--surface-secondary)]/60 rounded-2xl border border-[var(--border-subtle)] space-y-1">
              <p className="text-[11px] text-[var(--text-secondary)]">নির্বাচিত লেকচার:</p>
              <h4 className="text-xs font-bold text-[var(--text-heading)]">
                {liveQuickTarget.lecture.title || liveQuickTarget.lecture.titleBn}
              </h4>
              <div className="flex items-center gap-2 pt-1">
                {Boolean(liveQuickTarget.lecture.isLive || liveQuickTarget.lecture.liveStatus === 'live') ? (
                  <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[9px] font-bold font-inter animate-pulse flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                    বর্তমানে লাইভ চলছে
                  </span>
                ) : liveQuickTarget.lecture.liveStatus === 'upcoming' ? (
                  <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-600 text-[9px] font-bold font-inter">
                    ⏳ শিডিউল করা আছে
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-gray-500/20 text-[var(--text-muted)] text-[9px] font-semibold font-inter">
                    ⏹️ অফলাইন / রেকর্ডেড
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-3 text-left">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1.5">
                  ব্রডকাস্ট স্ট্যাটাস নির্বাচন করুন
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setLiveQuickStatus('live')}
                    className={`px-2.5 py-2 rounded-xl text-xs font-bold flex flex-col items-center gap-1 cursor-pointer transition-all ${
                      liveQuickStatus === 'live'
                        ? 'bg-red-600 text-white shadow-md ring-2 ring-red-600/30'
                        : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border border-[var(--border-color)] hover:border-red-500/50'
                    }`}
                  >
                    <span className="text-sm">🔴</span>
                    <span>Live Now</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLiveQuickStatus('upcoming')}
                    className={`px-2.5 py-2 rounded-xl text-xs font-bold flex flex-col items-center gap-1 cursor-pointer transition-all ${
                      liveQuickStatus === 'upcoming'
                        ? 'bg-amber-600 text-white shadow-md ring-2 ring-amber-600/30'
                        : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border border-[var(--border-color)] hover:border-amber-500/50'
                    }`}
                  >
                    <span className="text-sm">⏳</span>
                    <span>Upcoming</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLiveQuickStatus('ended')}
                    className={`px-2.5 py-2 rounded-xl text-xs font-bold flex flex-col items-center gap-1 cursor-pointer transition-all ${
                      liveQuickStatus === 'ended'
                        ? 'bg-slate-700 text-white shadow-md ring-2 ring-slate-700/30'
                        : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border border-[var(--border-color)] hover:border-gray-500/50'
                    }`}
                  >
                    <span className="text-sm">⏹️</span>
                    <span>End Live</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  YouTube Unlisted Live Link *
                </label>
                <input
                  id="input-quick-live-url"
                  type="text"
                  placeholder="https://www.youtube.com/watch?v=... or https://youtube.com/live/..."
                  value={liveQuickUrl}
                  onChange={(e) => setLiveQuickUrl(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-red-500 focus:outline-hidden font-mono"
                />
                
                {/* Auto Extracted YouTube Video ID & Auto-detection info */}
                {(() => {
                  const extractedId = extractYouTubeVideoId(liveQuickUrl);
                  if (extractedId) {
                    return (
                      <div className="mt-2 p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/40 text-emerald-800 dark:text-emerald-300 text-[11px] space-y-1">
                        <div className="flex items-center gap-1.5 font-bold font-mono text-emerald-900 dark:text-emerald-200">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                          <span>YouTube Video ID: {extractedId}</span>
                        </div>
                        <p className="text-[10px] text-emerald-800/80 dark:text-emerald-300/80 leading-tight">
                          ⚡ ম্যানুয়াল কন্ট্রোল: 'Live Now' চাপলে সাথে সাথে হোম পেজে লাইভ বার সক্রিয় হবে এবং 'End Live' চাপলে সাথে সাথে লাইভ বার অদৃশ্য হয়ে যাবে।
                        </p>
                      </div>
                    );
                  }
                  return (
                    <p className="text-[10px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                      💡 আপনার ইউটিউব লাইভ লিংকটি এখানে পেস্ট করুন। সিস্টেম স্বয়ংক্রিয়ভাবে ভিডিও আইডি এক্সট্র্যাক্ট করবে।
                    </p>
                  );
                })()}
              </div>

              {liveQuickStatus === 'upcoming' && (
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                    শিডিউল সময় বা নোট (ঐচ্ছিক)
                  </label>
                  <input
                    id="input-quick-live-scheduled-at"
                    type="text"
                    placeholder="যেমন: আজ রাত ৮:০০ টা"
                    value={liveQuickScheduledAt}
                    onChange={(e) => setLiveQuickScheduledAt(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:outline-hidden"
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border-color)]">
                {Boolean(liveQuickTarget.lecture.liveStreamUrl || liveQuickTarget.lecture.isLive) ? (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => handleQuickLiveAction(liveQuickTarget, 'ended', '')}
                    className="px-3 py-2 text-xs font-semibold bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 rounded-xl transition-all cursor-pointer border border-red-500/30 disabled:opacity-50"
                  >
                    🗑️ রিমুভ লাইভ URL
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLiveQuickTarget(null)}
                    className="px-3 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
                  >
                    বাতিল
                  </button>
                  <button
                    id="btn-confirm-quick-live"
                    type="button"
                    disabled={isSaving}
                    onClick={() =>
                      handleQuickLiveAction(
                        liveQuickTarget,
                        liveQuickStatus,
                        liveQuickUrl,
                        liveQuickScheduledAt
                      )
                    }
                    className={`px-4 py-2 text-xs font-bold rounded-xl transition-all shadow-md cursor-pointer disabled:opacity-50 text-white ${
                      liveQuickStatus === 'live'
                        ? 'bg-red-600 hover:bg-red-700 ring-2 ring-red-600/30'
                        : liveQuickStatus === 'upcoming'
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-slate-700 hover:bg-slate-800'
                    }`}
                  >
                    {isSaving
                      ? 'সংরক্ষণ হচ্ছে...'
                      : liveQuickStatus === 'live'
                      ? '🔴 লাইভ শুরু করুন'
                      : liveQuickStatus === 'upcoming'
                      ? '⏳ শিডিউল সংরক্ষণ'
                      : 'সংরক্ষণ করুন'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================== */}
      {/* DELETE CONFIRMATION DIALOGS */}
      {/* ==================================================== */}

      {/* Delete Course Dialog */}
      {courseToDelete && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-sm w-full p-6 shadow-2xl text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-[var(--error-soft)] text-[var(--error-text)] border border-[var(--error-border)] mx-auto flex items-center justify-center">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-[var(--text-heading)]">{t('deleteCourseDialogTitle')}</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              "{courseToDelete.title}" {t('deleteCourseDialogDesc')}
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCourseToDelete(null)}
                className="px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
              >
                {t('cancelBtn')}
              </button>
              <button
                id="btn-confirm-delete-course"
                type="button"
                disabled={isDeletingCourse}
                onClick={handleConfirmDeleteCourse}
                className="px-4 py-2.5 text-xs font-semibold bg-[var(--error-base)] hover:bg-[var(--error-text)] text-white rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
              >
                {isDeletingCourse ? t('deletingBtn') : t('deleteBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Subject Dialog */}
      {subjectToDelete && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-sm w-full p-6 shadow-2xl text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-[var(--error-soft)] text-[var(--error-text)] border border-[var(--error-border)] mx-auto flex items-center justify-center">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-[var(--text-heading)]">{t('deleteSubjectDialogTitle')}</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              "{subjectToDelete.title}" {t('deleteSubjectDialogDesc')}
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSubjectToDelete(null)}
                className="px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
              >
                {t('cancelBtn')}
              </button>
              <button
                id="btn-confirm-delete-subject"
                type="button"
                disabled={isDeletingSubject}
                onClick={handleConfirmDeleteSubject}
                className="px-4 py-2.5 text-xs font-semibold bg-[var(--error-base)] hover:bg-[var(--error-text)] text-white rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
              >
                {isDeletingSubject ? t('deletingBtn') : t('deleteBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Chapter Dialog */}
      {chapterToDelete && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-sm w-full p-6 shadow-2xl text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-[var(--error-soft)] text-[var(--error-text)] border border-[var(--error-border)] mx-auto flex items-center justify-center">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-[var(--text-heading)]">{t('deleteChapterDialogTitle')}</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              "{chapterToDelete.title}" {t('deleteChapterDialogDesc')}
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setChapterToDelete(null)}
                className="px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
              >
                {t('cancelBtn')}
              </button>
              <button
                id="btn-confirm-delete-chapter"
                type="button"
                disabled={isDeletingChapter}
                onClick={handleConfirmDeleteChapter}
                className="px-4 py-2.5 text-xs font-semibold bg-[var(--error-base)] hover:bg-[var(--error-text)] text-white rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
              >
                {isDeletingChapter ? t('deletingBtn') : t('deleteBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Lecture Dialog */}
      {lectureToDelete && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-sm w-full p-6 shadow-2xl text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-[var(--error-soft)] text-[var(--error-text)] border border-[var(--error-border)] mx-auto flex items-center justify-center">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-[var(--text-heading)]">{t('deleteLectureDialogTitle')}</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              "{lectureToDelete.title}" {t('deleteLectureDialogDesc')}
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLectureToDelete(null)}
                className="px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] rounded-xl transition-colors cursor-pointer"
              >
                {t('cancelBtn')}
              </button>
              <button
                id="btn-confirm-delete-lecture"
                type="button"
                disabled={isDeletingLecture}
                onClick={handleConfirmDeleteLecture}
                className="px-4 py-2.5 text-xs font-semibold bg-[var(--error-base)] hover:bg-[var(--error-text)] text-white rounded-xl transition-all shadow-md disabled:opacity-50 cursor-pointer"
              >
                {isDeletingLecture ? t('deletingBtn') : t('deleteBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Course Routine Management Modal */}
      {isRoutineModalOpen && routineTargetCourse && (
        <CourseRoutineModal
          isOpen={isRoutineModalOpen}
          onClose={() => {
            setIsRoutineModalOpen(false);
            setRoutineTargetCourse(null);
          }}
          course={routineTargetCourse}
          onRoutineUpdated={handleRoutineUpdated}
        />
      )}

      {/* Admin AI Quiz MCQ Generator Modal */}
      {aiQuizTarget && selectedCourse && (
        <AdminAiQuizModal
          isOpen={Boolean(aiQuizTarget)}
          onClose={() => setAiQuizTarget(null)}
          courseId={selectedCourse.id}
          courseTitle={selectedCourse.titleBn || selectedCourse.title}
          subjectId={aiQuizTarget.subjectId}
          subjectTitle={aiQuizTarget.subjectTitle}
          chapterId={aiQuizTarget.chapterId}
          chapterTitle={aiQuizTarget.chapterTitle}
          lecture={aiQuizTarget.lecture}
          createdBy={currentUser?.email || 'Admin'}
          onSuccess={(count) => {
            showToast(`${count} টি নতুন AI MCQ প্রশ্ন সফলভাবে সংরক্ষণ করা হয়েছে!`, 'success');
          }}
          onOpenQuizManager={() => {
            setQuizManagerTarget({ ...aiQuizTarget });
          }}
        />
      )}

      {/* Admin Quiz Questions Manager Modal */}
      {quizManagerTarget && selectedCourse && (
        <AdminQuizManagerModal
          isOpen={Boolean(quizManagerTarget)}
          onClose={() => setQuizManagerTarget(null)}
          courseId={selectedCourse.id}
          courseTitle={selectedCourse.titleBn || selectedCourse.title}
          subjectId={quizManagerTarget.subjectId}
          subjectTitle={quizManagerTarget.subjectTitle}
          chapterId={quizManagerTarget.chapterId}
          chapterTitle={quizManagerTarget.chapterTitle}
          lecture={quizManagerTarget.lecture}
          createdBy={currentUser?.email || 'Admin'}
          onOpenAiGenerator={() => {
            const target = quizManagerTarget;
            setQuizManagerTarget(null);
            setAiQuizTarget(target);
          }}
        />
      )}

      {/* Admin Subject Reorder Modal */}
      {isReorderSubjectsModalOpen && selectedCourse && (
        <AdminSubjectReorderModal
          isOpen={isReorderSubjectsModalOpen}
          onClose={() => setIsReorderSubjectsModalOpen(false)}
          course={selectedCourse}
          onSave={handleSaveSubjectOrder}
          isSaving={isSavingSubjectOrder}
        />
      )}

      {/* Inline Chapter Library JSON Modal (preserves open Course Add/Edit forms underneath) */}
      {isLibraryManagerModalOpen && (
        <div className="fixed inset-0 z-[60] bg-black/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-4xl w-full p-4 sm:p-6 shadow-2xl my-6 max-h-[92vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-[var(--border-color)] shrink-0">
              <div className="flex items-center gap-2">
                <Library className="w-5 h-5 text-[var(--brand-primary)]" />
                <h3 className="text-base font-bold text-[var(--text-heading)]">
                  {language === 'bn' ? 'চ্যাপ্টার লাইব্রেরি JSON ম্যানেজার' : 'Chapter Library JSON Manager'}
                </h3>
              </div>
              <button
                type="button"
                id="btn-close-chapter-library-modal"
                onClick={() => setIsLibraryManagerModalOpen(false)}
                className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] rounded-xl transition-colors cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>
            <div className="overflow-y-auto pr-1 flex-1">
              <ChapterLibraryManager />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
