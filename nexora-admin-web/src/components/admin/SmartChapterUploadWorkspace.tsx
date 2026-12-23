import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FilePlus,
  FolderPlus,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { Chapter, ClassItem, Course, Subject } from '../../types';
import {
  ExistingChapterLibraryData,
  normalizeLibraryName,
} from '../../lib/chapterLibraryParser';
import {
  saveManualHierarchyToLibrary,
  subscribeChapterLibrary,
} from '../../lib/chapterLibraryService';
import {
  ChapterLectureDraft,
  ChapterPlanState,
  SmartResourceKind,
  SmartUploadAttachment,
  hasFullLectureInChapter,
  inferSlideSourceType,
  inferVideoSourceType,
  isLectureItemFullLecture,
  isSafeResourceUrl,
  publishSmartCoursePlan,
  suggestNextLectureNumber,
  validateSmartUploadPlan,
} from '../../lib/smartCourseUploadService';

interface SmartChapterUploadWorkspaceProps {
  courses: Course[];
  selectedCourseId?: string;
  onSelectCourseId?: (courseId: string) => void;
  onUpdateCourse: (courseId: string, course: Partial<Course>) => Promise<boolean>;
}

function createUid(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function inferAttachmentKindFromFile(file: File): SmartResourceKind {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi)$/.test(name)) return 'video';
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (
    mime.includes('presentation') ||
    mime.includes('powerpoint') ||
    /\.(ppt|pptx|key)$/.test(name)
  ) {
    return 'slide';
  }
  if (mime.startsWith('image/') || mime === 'text/plain' || /\.(doc|docx|txt)$/.test(name)) {
    return 'note';
  }
  return 'pdf';
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const SmartChapterUploadWorkspace: React.FC<SmartChapterUploadWorkspaceProps> = ({
  courses,
  selectedCourseId: externalCourseId,
  onSelectCourseId,
  onUpdateCourse,
}) => {
  const { currentUser, showToast } = useApp();
  const { language } = useLanguage();
  const isBn = language === 'bn';

  const [library, setLibrary] = useState<ExistingChapterLibraryData>({
    categories: [],
    subjects: [],
    chapters: [],
  });

  const [activeCourseId, setActiveCourseId] = useState<string>(
    externalCourseId || courses[0]?.id || ''
  );

  useEffect(() => {
    if (externalCourseId && externalCourseId !== activeCourseId) {
      setActiveCourseId(externalCourseId);
    } else if (!activeCourseId && courses[0]?.id) {
      setActiveCourseId(courses[0].id);
    }
  }, [externalCourseId, courses, activeCourseId]);

  useEffect(() => {
    const unsub = subscribeChapterLibrary(
      (data) => setLibrary(data),
      () => {}
    );
    return () => unsub();
  }, []);

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === activeCourseId) || courses[0] || null,
    [courses, activeCourseId]
  );

  const [categorySearch, setCategorySearch] = useState<string>('');
  const [selectedLibCategoryId, setSelectedLibCategoryId] = useState<string>('');
  const [useManualCategory, setUseManualCategory] = useState<boolean>(false);
  const [manualCategoryName, setManualCategoryName] = useState<string>('');

  const [subjectSearch, setSubjectSearch] = useState<string>('');
  const [selectedLibSubjectId, setSelectedLibSubjectId] = useState<string>('');
  const [selectedCourseSubjectId, setSelectedCourseSubjectId] = useState<string>('');
  const [useManualSubject, setUseManualSubject] = useState<boolean>(false);
  const [manualSubjectName, setManualSubjectName] = useState<string>('');

  const [isChapterDropdownOpen, setIsChapterDropdownOpen] = useState<boolean>(false);
  const [chapterSearch, setChapterSearch] = useState<string>('');
  const [manualChapterNum, setManualChapterNum] = useState<string>('1');
  const [manualChapterName, setManualChapterName] = useState<string>('');
  const [saveCustomToLibrary, setSaveCustomToLibrary] = useState<boolean>(true);

  const [chapterPlans, setChapterPlans] = useState<ChapterPlanState[]>([]);
  const [expandedChapterCards, setExpandedChapterCards] = useState<Record<string, boolean>>({});
  const [existingLectureSearches, setExistingLectureSearches] = useState<Record<string, string>>({});
  const [attachments, setAttachments] = useState<SmartUploadAttachment[]>([]);

  const [urlDraft, setUrlDraft] = useState<{
    chapterPlanId: string;
    lectureDraftId: string;
    kind: SmartResourceKind;
    title: string;
    url: string;
  }>({
    chapterPlanId: '',
    lectureDraftId: '',
    kind: 'video',
    title: '',
    url: '',
  });

  const multiFileInputRef = useRef<HTMLInputElement | null>(null);
  const [defaultTargetChapterId, setDefaultTargetChapterId] = useState<string>('');
  const [defaultTargetLectureId, setDefaultTargetLectureId] = useState<string>('');

  const [sendNotifications, setSendNotifications] = useState<boolean>(true);
  const [triggerQuizzes, setTriggerQuizzes] = useState<boolean>(true);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [publishSummary, setPublishSummary] = useState<{
    createdCount: number;
    updatedCount: number;
    filesUploaded: number;
  } | null>(null);

  const effectiveCategoryName = useMemo(() => {
    if (useManualCategory) return manualCategoryName.trim();
    const cat = library.categories.find((c) => c.id === selectedLibCategoryId);
    return cat?.name || manualCategoryName.trim();
  }, [useManualCategory, manualCategoryName, library.categories, selectedLibCategoryId]);

  const effectiveSubjectName = useMemo(() => {
    if (useManualSubject) return manualSubjectName.trim();
    const libSub = library.subjects.find((s) => s.id === selectedLibSubjectId);
    if (libSub) return libSub.name;
    const courseSub = activeCourse?.subjects?.find((s) => s.id === selectedCourseSubjectId);
    return courseSub?.title || courseSub?.titleBn || manualSubjectName.trim();
  }, [
    useManualSubject,
    manualSubjectName,
    library.subjects,
    selectedLibSubjectId,
    activeCourse?.subjects,
    selectedCourseSubjectId,
  ]);

  const matchedCourseSubject: Subject | undefined = useMemo(() => {
    if (!activeCourse?.subjects) return undefined;
    if (selectedCourseSubjectId) {
      const byId = activeCourse.subjects.find((s) => s.id === selectedCourseSubjectId);
      if (byId) return byId;
    }
    const normTarget = normalizeLibraryName(effectiveSubjectName);
    if (!normTarget) return undefined;
    return activeCourse.subjects.find(
      (s) =>
        normalizeLibraryName(s.title || s.titleBn || '') === normTarget ||
        normalizeLibraryName(s.titleBn || s.title || '') === normTarget
    );
  }, [activeCourse?.subjects, selectedCourseSubjectId, effectiveSubjectName]);

  const filteredCategories = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    return library.categories.filter((c) => !q || c.name.toLowerCase().includes(q));
  }, [library.categories, categorySearch]);

  const subjectsForCategory = useMemo(() => {
    const q = subjectSearch.trim().toLowerCase();
    return library.subjects
      .filter((s) => !selectedLibCategoryId || s.categoryId === selectedLibCategoryId)
      .filter((s) => !q || s.name.toLowerCase().includes(q));
  }, [library.subjects, selectedLibCategoryId, subjectSearch]);

  const availableChapterOptions = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        libraryChapterId?: string;
        existingChapterId?: string;
        number: number;
        name: string;
        fromCourse: boolean;
      }
    >();

    if (selectedLibSubjectId) {
      library.chapters
        .filter((ch) => ch.subjectId === selectedLibSubjectId)
        .forEach((ch) => {
          const norm = normalizeLibraryName(ch.name);
          map.set(norm, {
            key: `lib_${ch.id}`,
            libraryChapterId: ch.id,
            number: ch.number,
            name: ch.name,
            fromCourse: false,
          });
        });
    }

    if (matchedCourseSubject?.chapters) {
      matchedCourseSubject.chapters.forEach((ch, idx) => {
        const name = (ch.title || ch.titleBn || `Chapter ${idx + 1}`).trim();
        const norm = normalizeLibraryName(name);
        const prev = map.get(norm);
        map.set(norm, {
          key: prev?.key || `course_${ch.id}`,
          libraryChapterId: prev?.libraryChapterId,
          existingChapterId: ch.id,
          number: prev?.number ?? (typeof ch.order === 'number' ? ch.order : idx + 1),
          name,
          fromCourse: true,
        });
      });
    }

    const q = chapterSearch.trim().toLowerCase();
    return Array.from(map.values())
      .filter((opt) => !q || opt.name.toLowerCase().includes(q) || String(opt.number).includes(q))
      .sort((a, b) => (a.number !== b.number ? a.number - b.number : a.name.localeCompare(b.name)));
  }, [selectedLibSubjectId, library.chapters, matchedCourseSubject, chapterSearch]);

  useEffect(() => {
    if (chapterPlans.length === 0) {
      setDefaultTargetChapterId('');
      setDefaultTargetLectureId('');
      return;
    }
    const activeChap =
      chapterPlans.find((c) => c.id === defaultTargetChapterId) || chapterPlans[0];
    if (activeChap && activeChap.id !== defaultTargetChapterId) {
      setDefaultTargetChapterId(activeChap.id);
    }
    const activeLec =
      activeChap?.lectures.find((l) => l.id === defaultTargetLectureId) ||
      activeChap?.lectures[0];
    if (activeLec && activeLec.id !== defaultTargetLectureId) {
      setDefaultTargetLectureId(activeLec.id);
    } else if (!activeLec && defaultTargetLectureId) {
      setDefaultTargetLectureId('');
    }
  }, [chapterPlans, defaultTargetChapterId, defaultTargetLectureId]);

  const findExistingCourseChapter = (plan: ChapterPlanState): Chapter | undefined => {
    if (!matchedCourseSubject?.chapters) return undefined;
    return matchedCourseSubject.chapters.find(
      (c) =>
        (plan.existingChapterId && c.id === plan.existingChapterId) ||
        normalizeLibraryName(c.title || c.titleBn || '') === normalizeLibraryName(plan.chapterName)
    );
  };

  const toggleSelectChapterOption = (opt: {
    libraryChapterId?: string;
    existingChapterId?: string;
    number: number;
    name: string;
  }) => {
    const norm = normalizeLibraryName(opt.name);
    const existsIdx = chapterPlans.findIndex(
      (p) =>
        (opt.libraryChapterId && p.libraryChapterId === opt.libraryChapterId) ||
        (opt.existingChapterId && p.existingChapterId === opt.existingChapterId) ||
        normalizeLibraryName(p.chapterName) === norm
    );

    if (existsIdx >= 0) {
      const removedId = chapterPlans[existsIdx].id;
      setChapterPlans((prev) => prev.filter((p) => p.id !== removedId));
      setAttachments((prev) => prev.filter((a) => a.chapterPlanId !== removedId));
      return;
    }

    const planId = createUid('cplan');
    const existingCourseChapter = matchedCourseSubject?.chapters?.find(
      (c) =>
        (opt.existingChapterId && c.id === opt.existingChapterId) ||
        normalizeLibraryName(c.title || c.titleBn || '') === norm
    );
    const nextNum = suggestNextLectureNumber(existingCourseChapter, []);

    const initialDraft: ChapterLectureDraft = {
      id: createUid('ldraft'),
      mode: 'new',
      lectureType: 'regular',
      lectureNumber: nextNum,
      title: `Lecture ${nextNum}`,
      titleBn: `লেকচার ${nextNum}`,
      status: 'ready',
    };

    const newPlan: ChapterPlanState = {
      id: planId,
      libraryChapterId: opt.libraryChapterId,
      existingChapterId: opt.existingChapterId || existingCourseChapter?.id,
      chapterNumber: opt.number,
      chapterName: opt.name,
      lectures: [initialDraft],
    };

    setChapterPlans((prev) =>
      [...prev, newPlan].sort((a, b) => a.chapterNumber - b.chapterNumber)
    );
    setExpandedChapterCards((prev) => ({ ...prev, [planId]: true }));
  };

  const handleSelectAllChapters = () => {
    const nextPlans: ChapterPlanState[] = [...chapterPlans];
    availableChapterOptions.forEach((opt) => {
      const norm = normalizeLibraryName(opt.name);
      const already = nextPlans.some(
        (p) =>
          (opt.libraryChapterId && p.libraryChapterId === opt.libraryChapterId) ||
          normalizeLibraryName(p.chapterName) === norm
      );
      if (!already) {
        const existingCourseChapter = matchedCourseSubject?.chapters?.find(
          (c) =>
            (opt.existingChapterId && c.id === opt.existingChapterId) ||
            normalizeLibraryName(c.title || c.titleBn || '') === norm
        );
        const nextNum = suggestNextLectureNumber(existingCourseChapter, []);
        const planId = createUid('cplan');
        nextPlans.push({
          id: planId,
          libraryChapterId: opt.libraryChapterId,
          existingChapterId: opt.existingChapterId || existingCourseChapter?.id,
          chapterNumber: opt.number,
          chapterName: opt.name,
          lectures: [
            {
              id: createUid('ldraft'),
              mode: 'new',
              lectureType: 'regular',
              lectureNumber: nextNum,
              title: `Lecture ${nextNum}`,
              titleBn: `লেকচার ${nextNum}`,
              status: 'ready',
            },
          ],
        });
        setExpandedChapterCards((prev) => ({ ...prev, [planId]: true }));
      }
    });
    setChapterPlans(nextPlans.sort((a, b) => a.chapterNumber - b.chapterNumber));
  };

  const handleClearSelectedChapters = () => {
    setChapterPlans([]);
    setAttachments([]);
  };

  const handleAddManualChapter = () => {
    const cleanName = manualChapterName.trim();
    const num = Math.max(1, Math.floor(Number(manualChapterNum) || chapterPlans.length + 1));
    if (!cleanName) {
      showToast(isBn ? 'অধ্যায়ের নাম লিখুন' : 'Enter chapter name', 'error');
      return;
    }

    const norm = normalizeLibraryName(cleanName);
    if (chapterPlans.some((p) => normalizeLibraryName(p.chapterName) === norm)) {
      showToast(isBn ? 'এই অধ্যায়টি আগেই সিলেক্ট করা আছে' : 'Chapter already selected', 'info');
      return;
    }

    const existingCourseChapter = matchedCourseSubject?.chapters?.find(
      (c) => normalizeLibraryName(c.title || c.titleBn || '') === norm
    );
    const nextNum = suggestNextLectureNumber(existingCourseChapter, []);
    const planId = createUid('cplan');

    setChapterPlans((prev) => [
      ...prev,
      {
        id: planId,
        existingChapterId: existingCourseChapter?.id,
        chapterNumber: num,
        chapterName: cleanName,
        lectures: [
          {
            id: createUid('ldraft'),
            mode: 'new',
            lectureType: 'regular',
            lectureNumber: nextNum,
            title: `Lecture ${nextNum}`,
            titleBn: `লেকচার ${nextNum}`,
            status: 'ready',
          },
        ],
      },
    ]);
    setExpandedChapterCards((prev) => ({ ...prev, [planId]: true }));
    setManualChapterName('');
    setManualChapterNum(String(num + 1));
  };

  const handleAddRegularLecture = (planId: string) => {
    setChapterPlans((prev) =>
      prev.map((plan) => {
        if (plan.id !== planId) return plan;
        const existingChapter = findExistingCourseChapter(plan);
        const nextNum = suggestNextLectureNumber(existingChapter, plan.lectures);
        return {
          ...plan,
          lectures: [
            ...plan.lectures,
            {
              id: createUid('ldraft'),
              mode: 'new',
              lectureType: 'regular',
              lectureNumber: nextNum,
              title: `Lecture ${nextNum}`,
              titleBn: `লেকচার ${nextNum}`,
              status: 'ready',
            },
          ],
        };
      })
    );
  };

  const handleAddFullLecture = (planId: string) => {
    const plan = chapterPlans.find((p) => p.id === planId);
    if (!plan) return;
    const existingChapter = findExistingCourseChapter(plan);
    const fullCheck = hasFullLectureInChapter(existingChapter, plan.lectures);

    if (fullCheck.existsInCourse) {
      showToast(
        isBn
          ? 'এই অধ্যায়ে আগে থেকেই একটি ফুল লেকচার আছে। বাম পাশ থেকে বিদ্যমান ফুল লেকচারটি সিলেক্ট করুন।'
          : 'This chapter already has a Full Lecture. Select the existing Full Lecture on the left to attach materials.',
        'info'
      );
      return;
    }

    if (fullCheck.existsNewInQueue) {
      showToast(
        isBn
          ? 'এই অধ্যায়ের কিউ-তে ইতিমধ্যে একটি নতুন ফুল লেকচার যোগ করা হয়েছে।'
          : 'A new Full Lecture is already queued for this chapter.',
        'info'
      );
      return;
    }

    setChapterPlans((prev) =>
      prev.map((p) =>
        p.id !== planId
          ? p
          : {
              ...p,
              lectures: [
                ...p.lectures,
                {
                  id: createUid('ldraft_full'),
                  mode: 'new',
                  lectureType: 'full',
                  title: 'Full Lecture',
                  titleBn: 'ফুল লেকচার',
                  status: 'ready',
                },
              ],
            }
      )
    );
  };

  const handleSelectExistingLecture = (planId: string, lec: ClassItem) => {
    const plan = chapterPlans.find((p) => p.id === planId);
    if (!plan) return;
    if (plan.lectures.some((d) => d.mode === 'existing' && d.existingLectureId === lec.id)) {
      showToast(
        isBn ? 'এই লেকচারটি ইতিমধ্যে কিউ-তে সিলেক্ট করা আছে।' : 'This existing lecture is already in the queue.',
        'info'
      );
      return;
    }

    const isFull = isLectureItemFullLecture(lec);
    const draft: ChapterLectureDraft = {
      id: createUid('ldraft_ex'),
      mode: 'existing',
      existingLectureId: lec.id,
      lectureType: isFull ? 'full' : 'regular',
      lectureNumber: lec.lectureNumber,
      title: lec.title || lec.titleBn || 'Existing Lecture',
      titleBn: lec.titleBn || lec.title || 'বিদ্যমান লেকচার',
      allowOverwriteExisting: false,
      status: 'ready',
    };

    setChapterPlans((prev) =>
      prev.map((p) =>
        p.id !== planId ? p : { ...p, lectures: [...p.lectures, draft] }
      )
    );
  };

  const handleUpdateLectureDraft = (
    planId: string,
    draftId: string,
    patch: Partial<ChapterLectureDraft>
  ) => {
    setChapterPlans((prev) =>
      prev.map((plan) =>
        plan.id !== planId
          ? plan
          : {
              ...plan,
              lectures: plan.lectures.map((d) =>
                d.id === draftId ? { ...d, ...patch } : d
              ),
            }
      )
    );
  };

  const handleMoveLectureDraft = (
    planId: string,
    draftIdx: number,
    direction: 'up' | 'down'
  ) => {
    setChapterPlans((prev) =>
      prev.map((plan) => {
        if (plan.id !== planId) return plan;
        const targetIdx = direction === 'up' ? draftIdx - 1 : draftIdx + 1;
        if (targetIdx < 0 || targetIdx >= plan.lectures.length) return plan;
        const copy = [...plan.lectures];
        const [moved] = copy.splice(draftIdx, 1);
        copy.splice(targetIdx, 0, moved);
        return { ...plan, lectures: copy };
      })
    );
  };

  const handleRemoveLectureDraft = (planId: string, draftId: string) => {
    setChapterPlans((prev) =>
      prev.map((plan) =>
        plan.id !== planId
          ? plan
          : { ...plan, lectures: plan.lectures.filter((d) => d.id !== draftId) }
      )
    );
    setAttachments((prev) => prev.filter((a) => a.lectureDraftId !== draftId));
  };

  const handleFilesSelected = (
    e: React.ChangeEvent<HTMLInputElement>,
    explicitChapterId?: string,
    explicitLectureId?: string
  ) => {
    const files: File[] = e.target.files ? Array.from<File>(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;

    const targetChapId = explicitChapterId || defaultTargetChapterId || chapterPlans[0]?.id || '';
    const targetChap = chapterPlans.find((c) => c.id === targetChapId);
    const targetLecId =
      explicitLectureId || defaultTargetLectureId || targetChap?.lectures[0]?.id || '';

    if (!targetChapId || !targetLecId) {
      showToast(
        isBn
          ? 'ফাইল সংযুক্ত করার আগে অন্তত একটি অধ্যায় এবং লেকচার তৈরি করুন।'
          : 'Create/select at least one chapter and lecture before attaching files.',
        'error'
      );
      return;
    }

    const newAtts: SmartUploadAttachment[] = files.map((file) => ({
      id: createUid('att'),
      chapterPlanId: targetChapId,
      lectureDraftId: targetLecId,
      kind: inferAttachmentKindFromFile(file),
      title: file.name.replace(/\.[^/.]+$/, ''),
      uploadMode: 'file',
      file,
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type,
      url: '',
      status: 'pending',
      progress: 0,
    }));

    setAttachments((prev) => [...prev, ...newAtts]);
  };

  const handleAddUrlAttachment = () => {
    const targetChapId = urlDraft.chapterPlanId || defaultTargetChapterId || chapterPlans[0]?.id || '';
    const targetChap = chapterPlans.find((c) => c.id === targetChapId);
    const targetLecId =
      urlDraft.lectureDraftId || defaultTargetLectureId || targetChap?.lectures[0]?.id || '';

    if (!targetChapId || !targetLecId) {
      showToast(
        isBn ? 'অধ্যায় এবং লেকচার নির্বাচন করুন' : 'Select chapter and lecture',
        'error'
      );
      return;
    }
    if (!urlDraft.title.trim()) {
      showToast(isBn ? 'রিসোর্সের নাম দিন' : 'Enter resource title', 'error');
      return;
    }
    if (!isSafeResourceUrl(urlDraft.url)) {
      showToast(
        isBn ? 'সঠিক http:// বা https:// লিংক দিন' : 'Enter a valid http:// or https:// URL',
        'error'
      );
      return;
    }

    const cleanUrl = urlDraft.url.trim();
    const newAtt: SmartUploadAttachment = {
      id: createUid('att_url'),
      chapterPlanId: targetChapId,
      lectureDraftId: targetLecId,
      kind: urlDraft.kind,
      title: urlDraft.title.trim(),
      uploadMode: 'url',
      url: cleanUrl,
      sourceType: urlDraft.kind === 'video' ? inferVideoSourceType(cleanUrl) : undefined,
      slideSourceType: urlDraft.kind === 'slide' ? inferSlideSourceType(cleanUrl) : undefined,
      status: 'uploaded',
      progress: 100,
    };

    setAttachments((prev) => [...prev, newAtt]);
    setUrlDraft((prev) => ({ ...prev, title: '', url: '' }));
  };

  const handleUpdateAttachment = (attId: string, patch: Partial<SmartUploadAttachment>) => {
    setAttachments((prev) =>
      prev.map((a) => (a.id === attId ? { ...a, ...patch } : a))
    );
  };

  const handleRemoveAttachment = (attId: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== attId));
  };

  const validation = useMemo(
    () =>
      validateSmartUploadPlan({
        course: activeCourse,
        subjectName: effectiveSubjectName,
        chapterPlans,
        attachments,
      }),
    [activeCourse, effectiveSubjectName, chapterPlans, attachments]
  );

  const failedAttachmentsCount = useMemo(
    () => attachments.filter((a) => a.status === 'error').length,
    [attachments]
  );

  const totalQueuedLectures = useMemo(
    () => chapterPlans.reduce((sum, p) => sum + p.lectures.length, 0),
    [chapterPlans]
  );

  const handlePublishQueue = async () => {
    if (isPublishing) return;
    if (!activeCourse) {
      showToast(isBn ? 'একটি কোর্স নির্বাচন করুন' : 'Select a course first', 'error');
      return;
    }

    let effectiveAttachments = attachments;
    const pendingUrl = urlDraft.url.trim();
    const pendingTitle = urlDraft.title.trim();
    if (pendingUrl || pendingTitle) {
      if (!pendingUrl || !isSafeResourceUrl(pendingUrl)) {
        showToast(
          isBn ? 'সঠিক http:// বা https:// লিংক দিন' : 'Enter a valid http:// or https:// URL',
          'error'
        );
        return;
      }
      const targetChapId = urlDraft.chapterPlanId || defaultTargetChapterId || chapterPlans[0]?.id || '';
      const targetChap = chapterPlans.find((c) => c.id === targetChapId);
      const targetLecId =
        urlDraft.lectureDraftId || defaultTargetLectureId || targetChap?.lectures[0]?.id || '';
      if (!targetChapId || !targetLecId) {
        showToast(
          isBn ? 'অধ্যায় এবং লেকচার নির্বাচন করুন' : 'Select chapter and lecture',
          'error'
        );
        return;
      }
      const defaultTitleByKind: Record<string, string> = {
        video: 'Class Video',
        slide: 'Lecture Slide',
        pdf: 'Lecture PDF',
        note: 'Lecture Note',
        link: 'Resource Link',
      };
      const committedAtt: SmartUploadAttachment = {
        id: createUid('att_url'),
        chapterPlanId: targetChapId,
        lectureDraftId: targetLecId,
        kind: urlDraft.kind,
        title: pendingTitle || defaultTitleByKind[urlDraft.kind] || 'Resource Link',
        uploadMode: 'url',
        url: pendingUrl,
        sourceType: urlDraft.kind === 'video' ? inferVideoSourceType(pendingUrl) : undefined,
        slideSourceType: urlDraft.kind === 'slide' ? inferSlideSourceType(pendingUrl) : undefined,
        status: 'uploaded',
        progress: 100,
      };
      effectiveAttachments = [...attachments, committedAtt];
      setAttachments(effectiveAttachments);
      setUrlDraft((prev) => ({ ...prev, title: '', url: '' }));
    }

    const effectiveValidation = validateSmartUploadPlan({
      course: activeCourse,
      subjectName: effectiveSubjectName,
      chapterPlans,
      attachments: effectiveAttachments,
    });
    if (!effectiveValidation.isValid) {
      showToast(effectiveValidation.issues[0]?.message || 'Validation failed', 'error');
      return;
    }

    setIsPublishing(true);
    setPublishSummary(null);

    setChapterPlans((prev) =>
      prev.map((p) => ({
        ...p,
        lectures: p.lectures.map((d) => ({ ...d, status: 'uploading', errorMessage: undefined })),
      }))
    );

    try {
      const result = await publishSmartCoursePlan({
        course: activeCourse,
        subjectId: matchedCourseSubject?.id,
        subjectName: effectiveSubjectName,
        chapterPlans,
        attachments: effectiveAttachments,
        adminEmail: currentUser?.email || 'Admin',
        onUpdateCourse,
        sendNotifications,
        triggerQuizzes,
        onAttachmentUpdate: (attId, patch) => {
          setAttachments((prev) =>
            prev.map((a) => (a.id === attId ? { ...a, ...patch } : a))
          );
        },
      });

      setAttachments(result.updatedAttachments);

      if (!result.success) {
        setChapterPlans((prev) =>
          prev.map((p) => ({
            ...p,
            lectures: p.lectures.map((d) => {
              const hasFailedAtt = result.updatedAttachments.some(
                (a) => a.lectureDraftId === d.id && a.status === 'error'
              );
              return {
                ...d,
                status: hasFailedAtt ? 'failed' : 'ready',
                errorMessage: hasFailedAtt ? 'Attachment upload failed' : undefined,
              };
            }),
          }))
        );
        showToast(result.errorMessage || 'Upload failed', 'error');
        return;
      }

      if (saveCustomToLibrary && effectiveCategoryName && effectiveSubjectName) {
        saveManualHierarchyToLibrary({
          categoryName: effectiveCategoryName,
          subjectName: effectiveSubjectName,
          chapters: chapterPlans.map((p) => ({
            number: p.chapterNumber,
            name: p.chapterName,
          })),
          existingLibrary: library,
          adminEmail: currentUser?.email || 'Admin',
        }).catch((err) => {
          console.warn('[SmartUpload] Library auto-save notice:', err);
        });
      }

      setChapterPlans((prev) =>
        prev.map((p) => ({
          ...p,
          lectures: p.lectures.map((d) => ({ ...d, status: 'published', errorMessage: undefined })),
        }))
      );

      const createdCount = result.mergedResult?.newlyCreatedLectures.length || 0;
      const updatedCount = result.mergedResult?.updatedExistingLectures.length || 0;
      const filesUploaded = result.updatedAttachments.filter((a) => a.uploadMode === 'file').length;

      setPublishSummary({
        createdCount,
        updatedCount,
        filesUploaded,
      });

      showToast(
        isBn
          ? `সফলভাবে পাবলিশ হয়েছে: ${createdCount} টি নতুন লেকচার, ${updatedCount} টি আপডেট`
          : `Published successfully: ${createdCount} new lecture(s), ${updatedCount} updated`,
        'success'
      );
    } catch (err: any) {
      setChapterPlans((prev) =>
        prev.map((p) => ({
          ...p,
          lectures: p.lectures.map((d) => ({ ...d, status: 'failed' })),
        }))
      );
      showToast(err?.message || 'Unexpected error during publish', 'error');
    } finally {
      setIsPublishing(false);
    }
  };

  const handleResetAfterPublish = () => {
    setChapterPlans([]);
    setAttachments([]);
    setPublishSummary(null);
  };

  return (
    <div className="space-y-5">
      <div className="p-5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border-color)]">
          <div>
            <h3 className="text-base sm:text-lg font-bold text-[var(--text-heading)] flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[var(--brand-primary)]" />
              {isBn
                ? 'স্মার্ট চ্যাপ্টার-ভিত্তিক বাল্ক আপলোড (Mode B)'
                : 'Smart Chapter-Based Bulk Upload (Mode B)'}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {isBn
                ? 'একাধিক অধ্যায় ও লেকচার একসাথে সিলেক্ট করে রিসোর্স ম্যাপ এবং পাবলিশ করুন। পূর্বের কোনো ডাটা মুছে যাবে না।'
                : 'Select multiple chapters, configure new or existing lectures independently, map resources, and publish safely.'}
            </p>
          </div>
          <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
            {chapterPlans.length} {isBn ? 'অধ্যায়' : 'Chapters'} • {totalQueuedLectures}{' '}
            {isBn ? 'লেকচার' : 'Lectures'} • {attachments.length}{' '}
            {isBn ? 'রিসোর্স' : 'Resources'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[var(--text-heading)]">
              1. {isBn ? 'টার্গেট কোর্স নির্বাচন করুন' : 'Target Course'}
            </label>
            <select
              value={activeCourse?.id || ''}
              onChange={(e) => {
                setActiveCourseId(e.target.value);
                onSelectCourseId?.(e.target.value);
                setSelectedCourseSubjectId('');
              }}
              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
            >
              {courses.length === 0 ? (
                <option value="">{isBn ? 'কোনো কোর্স নেই' : 'No courses available'}</option>
              ) : (
                courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {isBn && c.titleBn ? c.titleBn : c.title}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-[var(--text-heading)]">
                2. {isBn ? 'ক্যাটাগরি / ক্লাস' : 'Category / Class'}
              </label>
              <button
                type="button"
                onClick={() => setUseManualCategory((prev) => !prev)}
                className="text-[11px] font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
              >
                {useManualCategory
                  ? isBn
                    ? 'লাইব্রেরি থেকে বাছুন'
                    : 'Use Library'
                  : isBn
                  ? '+ ম্যানুয়াল ইনপুট'
                  : '+ Manual Input'}
              </button>
            </div>

            {useManualCategory ? (
              <input
                type="text"
                value={manualCategoryName}
                onChange={(e) => setManualCategoryName(e.target.value)}
                placeholder={isBn ? 'যেমন: HSC Science' : 'e.g. HSC Science'}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
            ) : (
              <div className="space-y-1.5">
                {library.categories.length > 5 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={categorySearch}
                      onChange={(e) => setCategorySearch(e.target.value)}
                      placeholder={isBn ? 'ক্যাটাগরি খুঁজুন...' : 'Filter categories...'}
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] text-[var(--text-primary)]"
                    />
                  </div>
                )}
                <select
                  value={selectedLibCategoryId}
                  onChange={(e) => {
                    setSelectedLibCategoryId(e.target.value);
                    setSelectedLibSubjectId('');
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                >
                  <option value="">
                    {isBn ? '-- ক্যাটাগরি নির্বাচন করুন (ঐচ্ছিক) --' : '-- Select Category (Optional) --'}
                  </option>
                  {filteredCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-[var(--text-heading)]">
                3. {isBn ? 'বিষয় (Subject)' : 'Subject'} *
              </label>
              <button
                type="button"
                onClick={() => setUseManualSubject((prev) => !prev)}
                className="text-[11px] font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
              >
                {useManualSubject
                  ? isBn
                    ? 'ড্রপডাউন থেকে বাছুন'
                    : 'Use Dropdown'
                  : isBn
                  ? '+ ম্যানুয়াল বিষয়'
                  : '+ Manual Subject'}
              </button>
            </div>

            {useManualSubject ? (
              <input
                type="text"
                value={manualSubjectName}
                onChange={(e) => setManualSubjectName(e.target.value)}
                placeholder={isBn ? 'যেমন: Physics 1st Paper' : 'e.g. Physics 1st Paper'}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
              />
            ) : (
              <div className="space-y-1.5">
                {subjectsForCategory.length > 5 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={subjectSearch}
                      onChange={(e) => setSubjectSearch(e.target.value)}
                      placeholder={isBn ? 'বিষয় খুঁজুন...' : 'Filter subjects...'}
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] text-[var(--text-primary)]"
                    />
                  </div>
                )}
                <select
                  value={
                    selectedLibSubjectId
                      ? `lib:${selectedLibSubjectId}`
                      : selectedCourseSubjectId
                      ? `course:${selectedCourseSubjectId}`
                      : ''
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val.startsWith('lib:')) {
                      setSelectedLibSubjectId(val.slice(4));
                      setSelectedCourseSubjectId('');
                    } else if (val.startsWith('course:')) {
                      setSelectedCourseSubjectId(val.slice(7));
                      setSelectedLibSubjectId('');
                    } else {
                      setSelectedLibSubjectId('');
                      setSelectedCourseSubjectId('');
                    }
                  }}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-primary)]"
                >
                  <option value="">
                    {isBn ? '-- বিষয় নির্বাচন করুন --' : '-- Select Subject --'}
                  </option>
                  {subjectsForCategory.length > 0 && (
                    <optgroup label={isBn ? 'চ্যাপ্টার লাইব্রেরি থেকে' : 'From Chapter Library'}>
                      {subjectsForCategory.map((s) => (
                        <option key={`lib_${s.id}`} value={`lib:${s.id}`}>
                          {s.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {(activeCourse?.subjects || []).length > 0 && (
                    <optgroup label={isBn ? 'কোর্সের বিদ্যমান বিষয়' : 'Existing Course Subjects'}>
                      {(activeCourse?.subjects || []).map((s) => (
                        <option key={`course_${s.id}`} value={`course:${s.id}`}>
                          {s.titleBn || s.title}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            )}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-[var(--brand-primary)]" />
                4. {isBn ? 'একাধিক অধ্যায় নির্বাচন করুন (Multi-Select Chapters)' : 'Multi-Select Chapters'}
              </h4>
              <p className="text-[11px] text-[var(--text-secondary)]">
                {isBn
                  ? 'লাইব্রেরি বা কোর্স থেকে একসাথে একাধিক অধ্যায় বেছে নিন অথবা নিচে ম্যানুয়ালি যোগ করুন।'
                  : 'Check one or more chapters from the dropdown or add custom chapters manually.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsChapterDropdownOpen((prev) => !prev)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                {isBn ? 'অধ্যায় তালিকা খুলুন' : 'Browse Chapters'} ({availableChapterOptions.length})
                {isChapterDropdownOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
              {availableChapterOptions.length > 0 && (
                <button
                  type="button"
                  onClick={handleSelectAllChapters}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  {isBn ? 'সব সিলেক্ট করুন' : 'Select All'}
                </button>
              )}
              {chapterPlans.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelectedChapters}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] text-xs font-semibold text-[var(--text-secondary)] hover:text-rose-500 cursor-pointer whitespace-nowrap"
                >
                  {isBn ? 'সব বাদ দিন' : 'Clear Selection'}
                </button>
              )}
            </div>
          </div>

          {isChapterDropdownOpen && (
            <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={chapterSearch}
                  onChange={(e) => setChapterSearch(e.target.value)}
                  placeholder={isBn ? 'অধ্যায়ের নাম বা নম্বর লিখুন...' : 'Search chapter number or title...'}
                  className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                />
              </div>

              {availableChapterOptions.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-3 text-center">
                  {isBn
                    ? 'উপরে লাইব্রেরি থেকে বিষয় নির্বাচন করুন অথবা নিচে ম্যানুয়ালি অধ্যায় যোগ করুন।'
                    : 'Select a subject above or add a custom chapter manually below.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                  {availableChapterOptions.map((opt) => {
                    const isChecked = chapterPlans.some(
                      (p) => normalizeLibraryName(p.chapterName) === normalizeLibraryName(opt.name)
                    );
                    return (
                      <label
                        key={opt.key}
                        className={`flex items-center gap-2 p-2.5 rounded-xl border text-xs cursor-pointer transition-colors ${
                          isChecked
                            ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] text-[var(--text-heading)]'
                            : 'bg-[var(--surface-secondary)]/50 border-[var(--border-color)] text-[var(--text-primary)]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectChapterOption(opt)}
                          className="w-4 h-4 accent-[var(--brand-primary)] shrink-0"
                        />
                        <span className="font-bold text-[var(--brand-primary)] tabular-nums shrink-0">
                          {opt.number}.
                        </span>
                        <span className="truncate font-medium flex-1">{opt.name}</span>
                        {opt.fromCourse && (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
                            Course
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {chapterPlans.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {chapterPlans.map((plan) => (
                <span
                  key={plan.id}
                  className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--brand-primary)]/40 text-xs font-semibold text-[var(--text-heading)]"
                >
                  <span className="text-[var(--brand-primary)] tabular-nums">
                    {isBn ? `অধ্যায় ${plan.chapterNumber}` : `Ch ${plan.chapterNumber}`}:
                  </span>
                  <span>{plan.chapterName}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setChapterPlans((prev) => prev.filter((p) => p.id !== plan.id));
                      setAttachments((prev) => prev.filter((a) => a.chapterPlanId !== plan.id));
                    }}
                    className="p-0.5 rounded-md hover:bg-rose-500/15 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                    aria-label={`Remove ${plan.chapterName}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1 items-center">
            <div className="sm:col-span-2">
              <input
                type="number"
                min={1}
                value={manualChapterNum}
                onChange={(e) => setManualChapterNum(e.target.value)}
                placeholder="No."
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] tabular-nums"
              />
            </div>
            <div className="sm:col-span-7">
              <input
                type="text"
                value={manualChapterName}
                onChange={(e) => setManualChapterName(e.target.value)}
                placeholder={isBn ? 'কাস্টম অধ্যায়ের নাম লিখুন (যেমন: ভেক্টর)' : 'Custom chapter name (e.g. Vector)'}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              />
            </div>
            <div className="sm:col-span-3">
              <button
                type="button"
                onClick={handleAddManualChapter}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--brand-soft)] border border-[var(--border-color)] text-xs font-semibold text-[var(--brand-primary)] flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                {isBn ? 'ম্যানুয়াল অধ্যায় যোগ' : 'Add Manual Chapter'}
              </button>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={saveCustomToLibrary}
              onChange={(e) => setSaveCustomToLibrary(e.target.checked)}
              className="w-4 h-4 accent-[var(--brand-primary)]"
            />
            <span>
              {isBn
                ? 'কাস্টম ক্যাটাগরি/বিষয়/অধ্যায়গুলো পাবলিশের সময় চ্যাপ্টার নেম লাইব্রেরিতেও সংরক্ষণ করুন'
                : 'Save custom category/subject/chapter entries to Chapter Name Library on publish'}
            </span>
          </label>
        </div>
      </div>

      {chapterPlans.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between px-1">
            <h4 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[var(--brand-primary)]" />
              {isBn
                ? 'অধ্যায়-ভিত্তিক লেকচার বিল্ডার (বিদ্যমান নির্বাচন + নতুন লেকচার + ফুল লেকচার)'
                : 'Chapter-Wise Lecture Builder (Existing + New + Full Lecture)'}
            </h4>
          </div>

          {chapterPlans.map((plan) => {
            const isOpen = expandedChapterCards[plan.id] ?? true;
            const existingChapter = findExistingCourseChapter(plan);
            const existingLectures = existingChapter?.lectures || existingChapter?.classes || [];
            const searchKey = (existingLectureSearches[plan.id] || '').trim().toLowerCase();
            const filteredExisting = existingLectures.filter(
              (l) =>
                !searchKey ||
                (l.title || '').toLowerCase().includes(searchKey) ||
                (l.titleBn || '').toLowerCase().includes(searchKey)
            );
            const fullCheck = hasFullLectureInChapter(existingChapter, plan.lectures);

            return (
              <div
                key={plan.id}
                className="rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] overflow-hidden"
              >
                <div
                  onClick={() =>
                    setExpandedChapterCards((prev) => ({ ...prev, [plan.id]: !isOpen }))
                  }
                  className="p-4 bg-[var(--surface-secondary)]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    ) : (
                      <ChevronUp className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    )}
                    <span className="text-xs font-bold text-[var(--brand-primary)] tabular-nums shrink-0">
                      {isBn ? `অধ্যায় ${plan.chapterNumber}` : `Chapter ${plan.chapterNumber}`}
                    </span>
                    <h5 className="text-sm font-bold text-[var(--text-heading)] truncate">
                      {plan.chapterName}
                    </h5>
                    <span className="text-[11px] text-[var(--text-secondary)] tabular-nums shrink-0">
                      ({plan.lectures.length} {isBn ? 'কিউ' : 'queued'})
                    </span>
                  </div>

                  <div
                    className="flex flex-wrap items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => handleAddRegularLecture(plan.id)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {isBn ? '+ লেকচার যোগ' : '+ Add Lecture'}
                    </button>
                    <button
                      type="button"
                      disabled={fullCheck.existsInCourse || fullCheck.existsNewInQueue}
                      onClick={() => handleAddFullLecture(plan.id)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/30 text-xs font-semibold flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {isBn ? '+ ফুল লেকচার' : '+ Add Full Lecture'}
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="p-4 space-y-4 border-t border-[var(--border-color)]">
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                      <div className="lg:col-span-4 p-3.5 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-[var(--text-heading)]">
                            {isBn ? '(A) বিদ্যমান লেকচার নির্বাচন' : '(A) Select Existing Lecture'}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                            {existingLectures.length}
                          </span>
                        </div>

                        {existingLectures.length === 0 ? (
                          <p className="text-[11px] text-[var(--text-muted)] py-4 text-center">
                            {isBn
                              ? 'এই অধ্যায়ে এখনো কোনো পূর্বের লেকচার নেই।'
                              : 'No existing lectures in this chapter yet.'}
                          </p>
                        ) : (
                          <>
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                value={existingLectureSearches[plan.id] || ''}
                                onChange={(e) =>
                                  setExistingLectureSearches((prev) => ({
                                    ...prev,
                                    [plan.id]: e.target.value,
                                  }))
                                }
                                placeholder={isBn ? 'বিদ্যমান লেকচার খুঁজুন...' : 'Search existing...'}
                                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                              />
                            </div>

                            <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                              {filteredExisting.map((lec) => {
                                const alreadyAdded = plan.lectures.some(
                                  (d) => d.mode === 'existing' && d.existingLectureId === lec.id
                                );
                                const isFull = isLectureItemFullLecture(lec);
                                return (
                                  <button
                                    key={lec.id}
                                    type="button"
                                    disabled={alreadyAdded}
                                    onClick={() => handleSelectExistingLecture(plan.id, lec)}
                                    className="w-full text-left p-2.5 rounded-lg bg-[var(--surface-primary)] hover:bg-[var(--brand-soft)]/50 border border-[var(--border-color)] flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                  >
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold text-[var(--text-heading)] truncate">
                                        {lec.titleBn || lec.title}
                                      </div>
                                      <div className="text-[10px] text-[var(--text-secondary)]">
                                        {isFull
                                          ? 'Full Lecture'
                                          : lec.lectureNumber
                                          ? `Lecture #${lec.lectureNumber}`
                                          : 'Regular'}{' '}
                                        • {(lec.pdfFiles?.length || 0) + (lec.slides?.length || 0) + (lec.resources?.length || 0)}{' '}
                                        {isBn ? 'ফাইল' : 'files'}
                                      </div>
                                    </div>
                                    <span className="text-[11px] font-bold text-[var(--brand-primary)] shrink-0">
                                      {alreadyAdded
                                        ? isBn
                                          ? 'যুক্ত'
                                          : 'Added'
                                        : isBn
                                        ? '+ যোগ'
                                        : '+ Attach'}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        )}
                      </div>

                      <div className="lg:col-span-8 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-[var(--text-heading)]">
                            {isBn
                              ? '(B) নির্ধারিত লেকচারসমূহ (একসাথে কনফিগার করুন)'
                              : '(B) Configured Lectures in This Chapter'}
                          </span>
                        </div>

                        {plan.lectures.length === 0 ? (
                          <div className="p-6 rounded-xl border border-dashed border-[var(--border-color)] text-center text-xs text-[var(--text-muted)]">
                            {isBn
                              ? 'উপর থেকে "+ লেকচার যোগ" অথবা বাম পাশ থেকে বিদ্যমান লেকচার সিলেক্ট করুন।'
                              : 'Click "+ Add Lecture" above or select an existing lecture on the left.'}
                          </div>
                        ) : (
                          plan.lectures.map((draft, draftIdx) => {
                            const draftAtts = attachments.filter(
                              (a) => a.chapterPlanId === plan.id && a.lectureDraftId === draft.id
                            );

                            return (
                              <div
                                key={draft.id}
                                className="p-3.5 rounded-xl bg-[var(--surface-secondary)]/40 border border-[var(--border-color)] space-y-3"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <span className="text-[11px] font-bold text-[var(--brand-primary)] tabular-nums">
                                      {draft.lectureType === 'full'
                                        ? 'FULL LECTURE'
                                        : `LECTURE #${draft.lectureNumber || draftIdx + 1}`}
                                    </span>
                                    <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                                      ({draft.mode === 'existing'
                                        ? isBn
                                          ? 'বিদ্যমান লেকচার'
                                          : 'Existing'
                                        : isBn
                                        ? 'নতুন লেকচার'
                                        : 'New'})
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={draftIdx === 0}
                                      onClick={() => handleMoveLectureDraft(plan.id, draftIdx, 'up')}
                                      className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-25 cursor-pointer"
                                      aria-label="Move lecture up"
                                    >
                                      <ArrowUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={draftIdx === plan.lectures.length - 1}
                                      onClick={() => handleMoveLectureDraft(plan.id, draftIdx, 'down')}
                                      className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-25 cursor-pointer"
                                      aria-label="Move lecture down"
                                    >
                                      <ArrowDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveLectureDraft(plan.id, draft.id)}
                                      className="p-1.5 rounded text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                                      aria-label="Remove lecture from queue"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                                  {draft.lectureType === 'regular' && (
                                    <div className="sm:col-span-3">
                                      <label className="block text-[10px] font-semibold text-[var(--text-secondary)] mb-1">
                                        {isBn ? 'নম্বর' : 'Lec No.'}
                                      </label>
                                      <input
                                        type="number"
                                        min={1}
                                        disabled={draft.mode === 'existing' && !draft.allowOverwriteExisting}
                                        value={draft.lectureNumber ?? draftIdx + 1}
                                        onChange={(e) =>
                                          handleUpdateLectureDraft(plan.id, draft.id, {
                                            lectureNumber: Math.max(1, Number(e.target.value) || 1),
                                          })
                                        }
                                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] tabular-nums disabled:opacity-60"
                                      />
                                    </div>
                                  )}

                                  <div
                                    className={
                                      draft.lectureType === 'regular' ? 'sm:col-span-9' : 'sm:col-span-12'
                                    }
                                  >
                                    <label className="block text-[10px] font-semibold text-[var(--text-secondary)] mb-1">
                                      {isBn ? 'লেকচারের শিরোনাম' : 'Lecture Title'}
                                    </label>
                                    <input
                                      type="text"
                                      disabled={draft.mode === 'existing' && !draft.allowOverwriteExisting}
                                      value={draft.title}
                                      onChange={(e) =>
                                        handleUpdateLectureDraft(plan.id, draft.id, {
                                          title: e.target.value,
                                          titleBn: e.target.value,
                                        })
                                      }
                                      placeholder="e.g. Lecture 1 — Vector Addition"
                                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                                    />
                                  </div>

                                  <div className="sm:col-span-12">
                                    <label className="block text-[10px] font-semibold text-[var(--text-secondary)] mb-1">
                                      {isBn
                                        ? 'সরাসরি ভিডিও লিংক (YouTube / Drive / MP4 — ঐচ্ছিক)'
                                        : 'Direct Video URL (YouTube / Drive / MP4 — optional)'}
                                    </label>
                                    <input
                                      type="url"
                                      value={draft.videoUrl || ''}
                                      onChange={(e) =>
                                        handleUpdateLectureDraft(plan.id, draft.id, {
                                          videoUrl: e.target.value,
                                        })
                                      }
                                      placeholder="https://youtube.com/watch?v=... or upload video file below"
                                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                                    />
                                  </div>
                                </div>

                                {draft.mode === 'existing' && (
                                  <label className="inline-flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(draft.allowOverwriteExisting)}
                                      onChange={(e) =>
                                        handleUpdateLectureDraft(plan.id, draft.id, {
                                          allowOverwriteExisting: e.target.checked,
                                        })
                                      }
                                      className="w-3.5 h-3.5 accent-[var(--brand-primary)]"
                                    />
                                    <span>
                                      {isBn
                                        ? 'বিদ্যমান শিরোনাম/মূল ভিডিও ওভাররাইট করার অনুমতি দিন (ডিফল্ট: শুধু নতুন রিসোর্স যুক্ত হবে)'
                                        : 'Allow overwriting existing title/primary video (default: additive resource attach only)'}
                                    </span>
                                  </label>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-color)]/60">
                                  <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                                    {draftAtts.length}{' '}
                                    {isBn ? 'টি সংযুক্ত রিসোর্স/ফাইল' : 'mapped resource(s)'}
                                  </span>
                                  <label className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[var(--surface-primary)] hover:bg-[var(--brand-soft)] border border-[var(--border-color)] text-[11px] font-semibold text-[var(--brand-primary)] flex items-center gap-1 cursor-pointer">
                                    <Upload className="w-3 h-3" />
                                    {isBn ? 'ফাইল সংযুক্ত করুন' : 'Attach File(s)'}
                                    <input
                                      type="file"
                                      multiple
                                      accept="video/*,application/pdf,.ppt,.pptx,.doc,.docx,.txt,image/*"
                                      className="hidden"
                                      onChange={(e) => handleFilesSelected(e, plan.id, draft.id)}
                                    />
                                  </label>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {chapterPlans.length > 0 && (
        <div className="p-5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
                <FilePlus className="w-4 h-4 text-[var(--brand-primary)]" />
                {isBn
                  ? 'রিসোর্স ও ফাইল ম্যাপিং (ভিডিও, পিডিএফ, স্লাইড, নোট, লিংক)'
                  : 'Resource Upload & File -> Chapter -> Lecture Mapping'}
              </h4>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {isBn
                  ? 'একাধিক ফাইল বা লিংক যোগ করে প্রতিটি রিসোর্স নির্দিষ্ট অধ্যায় ও লেকচারে ম্যাপ করুন।'
                  : 'Pick multiple files or add links and assign each one explicitly to a Chapter and Lecture.'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <input
                ref={multiFileInputRef}
                type="file"
                multiple
                accept="video/*,application/pdf,.ppt,.pptx,.doc,.docx,.txt,image/*"
                className="hidden"
                onChange={(e) => handleFilesSelected(e)}
              />
              <button
                type="button"
                onClick={() => multiFileInputRef.current?.click()}
                className="min-h-[40px] px-3.5 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {isBn ? 'মাল্টি-ফাইল নির্বাচন করুন' : 'Select Multi-Files'}
              </button>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
            <div className="md:col-span-2">
              <label className="block text-[10px] font-semibold text-[var(--text-secondary)] mb-1">
                {isBn ? 'ধরন' : 'Type'}
              </label>
              <select
                value={urlDraft.kind}
                onChange={(e) =>
                  setUrlDraft((prev) => ({
                    ...prev,
                    kind: e.target.value as SmartResourceKind,
                  }))
                }
                className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              >
                <option value="video">Video Link</option>
                <option value="slide">Slide URL</option>
                <option value="pdf">PDF URL</option>
                <option value="note">Note URL</option>
                <option value="link">External Link</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block text-[10px] font-semibold text-[var(--text-secondary)] mb-1">
                {isBn ? 'অধ্যায় -> লেকচার' : 'Chapter -> Lecture'}
              </label>
              <select
                value={
                  urlDraft.chapterPlanId && urlDraft.lectureDraftId
                    ? `${urlDraft.chapterPlanId}::${urlDraft.lectureDraftId}`
                    : defaultTargetChapterId && defaultTargetLectureId
                    ? `${defaultTargetChapterId}::${defaultTargetLectureId}`
                    : ''
                }
                onChange={(e) => {
                  const [cId, lId] = e.target.value.split('::');
                  setUrlDraft((prev) => ({
                    ...prev,
                    chapterPlanId: cId || '',
                    lectureDraftId: lId || '',
                  }));
                }}
                className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              >
                {chapterPlans.map((c) =>
                  c.lectures.map((l) => (
                    <option key={`${c.id}::${l.id}`} value={`${c.id}::${l.id}`}>
                      Ch {c.chapterNumber}: {c.chapterName} → {l.title}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block text-[10px] font-semibold text-[var(--text-secondary)] mb-1">
                {isBn ? 'রিসোর্সের নাম' : 'Resource Title'}
              </label>
              <input
                type="text"
                value={urlDraft.title}
                onChange={(e) =>
                  setUrlDraft((prev) => ({ ...prev, title: e.target.value }))
                }
                placeholder={isBn ? 'যেমন: লেকচার স্লাইড PDF' : 'e.g. Lecture Slide PDF'}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-[10px] font-semibold text-[var(--text-secondary)] mb-1">
                URL (https://)
              </label>
              <input
                type="url"
                value={urlDraft.url}
                onChange={(e) =>
                  setUrlDraft((prev) => ({ ...prev, url: e.target.value }))
                }
                placeholder="https://..."
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
              />
            </div>

            <div className="md:col-span-1">
              <button
                type="button"
                onClick={handleAddUrlAttachment}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/30 text-xs font-semibold flex items-center justify-center cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          {attachments.length > 0 && (
            <div className="space-y-2">
              {attachments.map((att) => {
                const selectedChap = chapterPlans.find((c) => c.id === att.chapterPlanId);
                const chapLectures = selectedChap?.lectures || [];

                return (
                  <div
                    key={att.id}
                    className="p-3 rounded-xl bg-[var(--surface-secondary)]/40 border border-[var(--border-color)] space-y-2"
                  >
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center">
                      <div className="lg:col-span-2">
                        <select
                          value={att.kind}
                          disabled={att.status === 'uploading' || att.status === 'uploaded'}
                          onChange={(e) =>
                            handleUpdateAttachment(att.id, {
                              kind: e.target.value as SmartResourceKind,
                            })
                          }
                          className="w-full min-h-[36px] px-2 py-1 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                        >
                          <option value="video">Video</option>
                          <option value="pdf">PDF</option>
                          <option value="slide">Slide</option>
                          <option value="note">Note</option>
                          <option value="link">Link</option>
                        </select>
                      </div>

                      <div className="lg:col-span-3">
                        <input
                          type="text"
                          value={att.title}
                          onChange={(e) =>
                            handleUpdateAttachment(att.id, { title: e.target.value })
                          }
                          placeholder="Title"
                          className="w-full min-h-[36px] px-2.5 py-1 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                        />
                      </div>

                      <div className="lg:col-span-3">
                        <select
                          value={att.chapterPlanId}
                          onChange={(e) => {
                            const nextChap = chapterPlans.find((c) => c.id === e.target.value);
                            handleUpdateAttachment(att.id, {
                              chapterPlanId: e.target.value,
                              lectureDraftId: nextChap?.lectures[0]?.id || '',
                            });
                          }}
                          className="w-full min-h-[36px] px-2 py-1 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                        >
                          {chapterPlans.map((c) => (
                            <option key={c.id} value={c.id}>
                              Ch {c.chapterNumber}: {c.chapterName}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="lg:col-span-3">
                        <select
                          value={att.lectureDraftId}
                          onChange={(e) =>
                            handleUpdateAttachment(att.id, { lectureDraftId: e.target.value })
                          }
                          className="w-full min-h-[36px] px-2 py-1 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)]"
                        >
                          {chapLectures.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.title} ({l.lectureType === 'full' ? 'Full' : `#${l.lectureNumber || '?'}`})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="lg:col-span-1 flex items-center justify-end gap-1">
                        <button
                          type="button"
                          disabled={att.status === 'uploading'}
                          onClick={() => handleRemoveAttachment(att.id)}
                          className="p-1.5 rounded text-[var(--text-muted)] hover:text-rose-500 cursor-pointer disabled:opacity-40"
                          aria-label="Remove attachment"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                      <span className="truncate max-w-md">
                        {att.uploadMode === 'file'
                          ? `${att.fileName} (${formatBytes(att.fileSize)})`
                          : att.url}
                      </span>

                      <span className="tabular-nums font-semibold">
                        {att.status === 'pending' && (isBn ? 'অপেক্ষমাণ' : 'Ready')}
                        {att.status === 'uploading' && `${att.progress}%`}
                        {att.status === 'uploaded' && (
                          <span className="text-emerald-600 dark:text-emerald-400">
                            {isBn ? 'আপলোড সম্পন্ন (100%)' : 'Uploaded (100%)'}
                          </span>
                        )}
                        {att.status === 'error' && (
                          <span className="text-rose-600 dark:text-rose-400">
                            {att.errorMessage || 'Failed'}
                          </span>
                        )}
                      </span>
                    </div>

                    {(att.status === 'uploading' || att.status === 'error') && (
                      <div className="w-full h-1.5 rounded-full bg-[var(--surface-primary)] overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            att.status === 'error' ? 'bg-rose-500' : 'bg-[var(--brand-primary)]'
                          }`}
                          style={{ width: `${att.progress}%` }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="p-5 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-[var(--text-heading)] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[var(--brand-primary)]" />
              {isBn ? 'বাল্ক আপলোড কিউ ও পাবলিশিং' : 'Bulk Upload Queue & Publishing'}
            </h4>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {isBn
                ? 'কোর্স ও অধ্যায় অনুযায়ী সকল লেকচার এবং ফাইলের অবস্থা যাচাই করে পাবলিশ করুন।'
                : 'Review chapter-wise lecture queue, progress, and publish safely to Firestore.'}
            </p>
          </div>
          {publishSummary && (
            <button
              type="button"
              onClick={handleResetAfterPublish}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] cursor-pointer whitespace-nowrap"
            >
              {isBn ? 'নতুন ব্যাচ শুরু করুন' : 'Start New Batch'}
            </button>
          )}
        </div>

        {chapterPlans.length > 0 && (
          <div className="space-y-2">
            {chapterPlans.map((plan) =>
              plan.lectures.map((draft) => {
                const mappedCount = attachments.filter(
                  (a) => a.chapterPlanId === plan.id && a.lectureDraftId === draft.id
                ).length;

                return (
                  <div
                    key={draft.id}
                    className="p-3 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-[var(--text-heading)] truncate">
                        Ch {plan.chapterNumber}: {plan.chapterName} → {draft.title}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {draft.lectureType === 'full'
                          ? 'Full Lecture'
                          : `Regular Lecture #${draft.lectureNumber || '-'}`}{' '}
                        • {draft.mode === 'existing' ? 'Existing' : 'New'} •{' '}
                        {mappedCount + (draft.videoUrl?.trim() ? 1 : 0)}{' '}
                        {isBn ? 'টি রিসোর্স' : 'resource(s)'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-[11px] font-bold ${
                          draft.status === 'published'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : draft.status === 'failed'
                            ? 'text-rose-600 dark:text-rose-400'
                            : draft.status === 'uploading'
                            ? 'text-[var(--brand-primary)]'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {draft.status === 'ready' && (isBn ? 'প্রস্তুত' : 'Ready')}
                        {draft.status === 'uploading' && (isBn ? 'আপলোড হচ্ছে...' : 'Uploading...')}
                        {draft.status === 'published' && (isBn ? 'পাবলিশড' : 'Published')}
                        {draft.status === 'failed' && (isBn ? 'ব্যর্থ' : 'Failed')}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {!validation.isValid && chapterPlans.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-1">
            <div className="text-xs font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              {isBn ? 'পাবলিশের আগে সমাধান করুন:' : 'Resolve before publishing:'}
            </div>
            <ul className="space-y-0.5 text-[11px] text-[var(--text-secondary)]">
              {validation.issues.map((issue, idx) => (
                <li key={idx}>• {issue.message}</li>
              ))}
            </ul>
          </div>
        )}

        {publishSummary && (
          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300 font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {isBn
                ? `সফল! ${publishSummary.createdCount} টি নতুন লেকচার তৈরি, ${publishSummary.updatedCount} টি বিদ্যমান লেকচার আপডেট এবং ${publishSummary.filesUploaded} টি ফাইল আপলোড হয়েছে।`
                : `Success! ${publishSummary.createdCount} new lecture(s) created, ${publishSummary.updatedCount} existing lecture(s) updated, and ${publishSummary.filesUploaded} file(s) uploaded.`}
            </span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[var(--border-color)]">
          <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--text-secondary)]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={sendNotifications}
                onChange={(e) => setSendNotifications(e.target.checked)}
                className="w-4 h-4 accent-[var(--brand-primary)]"
              />
              <span>{isBn ? 'শিক্ষার্থীদের নোটিফিকেশন পাঠান' : 'Notify enrolled students'}</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={triggerQuizzes}
                onChange={(e) => setTriggerQuizzes(e.target.checked)}
                className="w-4 h-4 accent-[var(--brand-primary)]"
              />
              <span>{isBn ? 'স্লাইড থাকলে অটো কুইজ তৈরি' : 'Auto-generate AI quiz from slides'}</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {failedAttachmentsCount > 0 && (
              <button
                type="button"
                disabled={isPublishing}
                onClick={handlePublishQueue}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {isBn
                  ? `ব্যর্থ আপলোড পুনরায় চেষ্টা (${failedAttachmentsCount})`
                  : `Retry Failed Uploads (${failedAttachmentsCount})`}
              </button>
            )}

            <button
              type="button"
              disabled={isPublishing || !validation.isValid || totalQueuedLectures === 0}
              onClick={handlePublishQueue}
              className="min-h-[44px] px-5 py-2.5 rounded-xl btn-nexora-primary text-xs font-bold flex items-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {isPublishing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {isBn ? 'আপলোড ও পাবলিশ হচ্ছে...' : 'Uploading & Publishing...'}
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  {isBn ? 'কিউ পাবলিশ করুন' : 'Publish All Queued Chapters'}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
