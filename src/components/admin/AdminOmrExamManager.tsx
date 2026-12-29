import React, { useEffect, useMemo, useState } from 'react';
import {
  Chapter,
  ClassItem,
  Course,
  OmrExam,
  OmrExamStatus,
  OmrSetCode,
  QuizQuestion,
  SscSubjectCode,
  Subject,
} from '../../types';
import { getQuizQuestionsByLecture } from '../../lib/quizService';
import {
  MAX_OMR_QUESTIONS,
  OMR_SET_METADATA,
  canReshuffleExamSets,
  deleteOmrExam,
  listOmrExams,
  normalizeSafeOmrPdfUrl,
  publishOmrExam,
  saveOmrExam,
} from '../../lib/omrExamService';
import {
  buildVerifiedSubjectCodesFallbackList,
  findMatchingSubjectCode,
  listSscSubjectCodes,
} from '../../lib/subjectCodeService';
import { getChapterSerialNumber, sortChaptersByOrder } from '../../lib/chapterOrderUtils';
import { AnimatedView } from '../common/AnimatedView';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Edit2,
  Eye,
  FileCheck2,
  Hash,
  Layers,
  Link2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Shuffle,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';

interface AdminOmrExamManagerProps {
  courses: Course[];
  actorEmail: string;
  showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

const OPTION_LETTERS: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];
const SET_CODES: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];

function toLocalDateTimeInputValue(isoOrEmpty?: string, offsetHours = 0): string {
  const base = isoOrEmpty ? new Date(isoOrEmpty) : new Date(Date.now() + offsetHours * 3600 * 1000);
  if (isNaN(base.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}T${pad(base.getHours())}:${pad(base.getMinutes())}`;
}

export const AdminOmrExamManager: React.FC<AdminOmrExamManagerProps> = ({
  courses,
  actorEmail,
  showToast,
}) => {
  const [exams, setExams] = useState<OmrExam[]>([]);
  const [subjectCodeLibrary, setSubjectCodeLibrary] = useState<SscSubjectCode[]>([]);
  const [isLoadingExams, setIsLoadingExams] = useState<boolean>(true);
  const [searchExams, setSearchExams] = useState<string>('');

  // Builder Modal State
  const [isBuilderOpen, setIsBuilderOpen] = useState<boolean>(false);
  const [editingExam, setEditingExam] = useState<OmrExam | null>(null);

  // Builder Form Fields
  const [examName, setExamName] = useState<string>('');
  const [courseId, setCourseId] = useState<string>('');
  const [subjectId, setSubjectId] = useState<string>('');
  const [subjectCodeId, setSubjectCodeId] = useState<string | null>(null);
  const [subjectCode, setSubjectCode] = useState<string>('');
  const [chapterId, setChapterId] = useState<string>('');
  const [selectedLectureIds, setSelectedLectureIds] = useState<string[]>([]);

  // Lecture Question Pool
  const [lectureQuestionsPool, setLectureQuestionsPool] = useState<QuizQuestion[]>([]);
  const [skippedMissingCount, setSkippedMissingCount] = useState<number>(0);
  const [isLoadingPool, setIsLoadingPool] = useState<boolean>(false);
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>([]);
  const [questionPoolSearch, setQuestionPoolSearch] = useState<string>('');
  const [randomCountInput, setRandomCountInput] = useState<number>(25);

  // Exam Settings
  const [marksPerQuestion, setMarksPerQuestion] = useState<number>(1);
  const [negativeMarking, setNegativeMarking] = useState<number>(0);
  const [durationMinutes, setDurationMinutes] = useState<number>(30);
  const [startDateTime, setStartDateTime] = useState<string>(() => toLocalDateTimeInputValue(undefined, 1));
  const [endDateTime, setEndDateTime] = useState<string>(() => toLocalDateTimeInputValue(undefined, 3));
  const [onlineExamEnabled, setOnlineExamEnabled] = useState<boolean>(true);
  const [omrExamEnabled, setOmrExamEnabled] = useState<boolean>(true);
  const [omrPdfUrl, setOmrPdfUrl] = useState<string>('');
  const [status, setStatus] = useState<OmrExamStatus>('draft');
  const [forceRegenerateSets, setForceRegenerateSets] = useState<boolean>(false);
  const [isSavingExam, setIsSavingExam] = useState<boolean>(false);

  // Inspector & Action States
  const [inspectingExam, setInspectingExam] = useState<OmrExam | null>(null);
  const [activeSetTab, setActiveSetTab] = useState<OmrSetCode>('A');
  const [inspectedQuestionsMap, setInspectedQuestionsMap] = useState<Record<string, QuizQuestion>>({});
  const [isLoadingInspector, setIsLoadingInspector] = useState<boolean>(false);
  const [publishingExamId, setPublishingExamId] = useState<string | null>(null);
  const [deletingExam, setDeletingExam] = useState<OmrExam | null>(null);
  const [isDeletingExam, setIsDeletingExam] = useState<boolean>(false);

  const loadInitialData = async () => {
    setIsLoadingExams(true);
    try {
      const [examList, libraryList] = await Promise.all([listOmrExams(), listSscSubjectCodes()]);
      setExams(examList);
      setSubjectCodeLibrary(
        libraryList.length > 0 ? libraryList : buildVerifiedSubjectCodesFallbackList()
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to load OMR exams.', 'error');
    } finally {
      setIsLoadingExams(false);
    }
  };

  useEffect(() => {
    loadInitialData();
  }, []);

  // Cascading selected course/subject/chapter objects
  const selectedCourse: Course | null = useMemo(
    () => courses.find((c) => c.id === courseId) || null,
    [courses, courseId]
  );
  const selectedSubject: Subject | null = useMemo(
    () => selectedCourse?.subjects?.find((s) => s.id === subjectId) || null,
    [selectedCourse, subjectId]
  );
  const sortedChapters: Chapter[] = useMemo(
    () => (selectedSubject?.chapters ? sortChaptersByOrder(selectedSubject.chapters) : []),
    [selectedSubject]
  );
  const selectedChapter: Chapter | null = useMemo(
    () => sortedChapters.find((ch) => ch.id === chapterId) || null,
    [sortedChapters, chapterId]
  );
  const chapterLectures: ClassItem[] = useMemo(() => {
    if (!selectedChapter) return [];
    return Array.isArray(selectedChapter.lectures) && selectedChapter.lectures.length > 0
      ? selectedChapter.lectures
      : selectedChapter.classes || [];
  }, [selectedChapter]);

  // Auto-load lecture questions whenever selectedLectureIds change inside open builder
  useEffect(() => {
    if (!isBuilderOpen) return;
    let cancelled = false;

    const loadLecturesPool = async () => {
      if (!courseId || !subjectId || selectedLectureIds.length === 0) {
        setLectureQuestionsPool([]);
        setSkippedMissingCount(0);
        return;
      }

      setIsLoadingPool(true);
      try {
        const results = await Promise.all(
          selectedLectureIds.map((lecId) => getQuizQuestionsByLecture(courseId, subjectId, lecId))
        );
        if (cancelled) return;

        const uniqueAll = new Map<string, QuizQuestion>();
        for (const list of results) {
          for (const q of list) {
            if (q?.id && !uniqueAll.has(q.id)) {
              uniqueAll.set(q.id, q);
            }
          }
        }

        const allQuestions = Array.from(uniqueAll.values());
        const validActive = allQuestions.filter(
          (q) =>
            q.status !== 'inactive' &&
            typeof q.correctAnswer === 'number' &&
            q.correctAnswer >= 0 &&
            q.correctAnswer <= 3
        );
        const skippedCount = allQuestions.length - validActive.length;

        setLectureQuestionsPool(validActive);
        setSkippedMissingCount(skippedCount);

        // Keep only selected IDs that are still in the pool (unless editing a locked exam)
        if (!editingExam || canReshuffleExamSets(editingExam)) {
          setSelectedQuestionIds((prev) =>
            prev.filter((id) => validActive.some((q) => q.id === id))
          );
        }
      } catch (err) {
        if (!cancelled) {
          showToast('Failed to load questions from selected lectures.', 'error');
        }
      } finally {
        if (!cancelled) setIsLoadingPool(false);
      }
    };

    loadLecturesPool();
    return () => {
      cancelled = true;
    };
  }, [isBuilderOpen, courseId, subjectId, selectedLectureIds.join('|')]);

  const isEditingLocked = Boolean(editingExam && !canReshuffleExamSets(editingExam));

  const openCreateBuilder = () => {
    setEditingExam(null);
    setExamName('');
    setCourseId('');
    setSubjectId('');
    setSubjectCodeId(null);
    setSubjectCode('');
    setChapterId('');
    setSelectedLectureIds([]);
    setLectureQuestionsPool([]);
    setSkippedMissingCount(0);
    setSelectedQuestionIds([]);
    setQuestionPoolSearch('');
    setMarksPerQuestion(1);
    setNegativeMarking(0.25);
    setDurationMinutes(30);
    setStartDateTime(toLocalDateTimeInputValue(undefined, 1));
    setEndDateTime(toLocalDateTimeInputValue(undefined, 3));
    setOnlineExamEnabled(true);
    setOmrExamEnabled(true);
    setOmrPdfUrl('');
    setStatus('draft');
    setForceRegenerateSets(false);
    setIsBuilderOpen(true);
  };

  const openEditBuilder = (exam: OmrExam) => {
    setEditingExam(exam);
    setExamName(exam.examName);
    setCourseId(exam.courseId);
    setSubjectId(exam.subjectId);
    setSubjectCodeId(exam.subjectCodeId || null);
    setSubjectCode(exam.subjectCode || '');
    setChapterId(exam.chapterId);
    setSelectedLectureIds(exam.lectureIds || []);
    setSelectedQuestionIds(exam.questionIds || []);
    setQuestionPoolSearch('');
    setMarksPerQuestion(exam.marksPerQuestion);
    setNegativeMarking(exam.negativeMarking);
    setDurationMinutes(exam.durationMinutes);
    setStartDateTime(toLocalDateTimeInputValue(exam.startDateTime));
    setEndDateTime(toLocalDateTimeInputValue(exam.endDateTime));
    setOnlineExamEnabled(exam.onlineExamEnabled);
    setOmrExamEnabled(exam.omrExamEnabled);
    setOmrPdfUrl(exam.omrPdfUrl || '');
    setStatus(exam.status);
    setForceRegenerateSets(false);
    setIsBuilderOpen(true);
  };

  const handleCourseChange = (nextCourseId: string) => {
    if (isEditingLocked) return;
    setCourseId(nextCourseId);
    setSubjectId('');
    setSubjectCodeId(null);
    setSubjectCode('');
    setChapterId('');
    setSelectedLectureIds([]);
    setSelectedQuestionIds([]);
  };

  const handleSubjectChange = (nextSubjectId: string) => {
    if (isEditingLocked) return;
    setSubjectId(nextSubjectId);
    setChapterId('');
    setSelectedLectureIds([]);
    setSelectedQuestionIds([]);

    const nextSubject = selectedCourse?.subjects?.find((s) => s.id === nextSubjectId);
    if (nextSubject) {
      const match =
        findMatchingSubjectCode(nextSubject.title || '', subjectCodeLibrary) ||
        findMatchingSubjectCode(nextSubject.titleBn || '', subjectCodeLibrary);
      if (match) {
        setSubjectCodeId(match.id);
        setSubjectCode(match.subjectCode);
      } else {
        setSubjectCodeId(null);
        setSubjectCode('');
      }
    }
  };

  const handleChapterChange = (nextChapterId: string) => {
    if (isEditingLocked) return;
    setChapterId(nextChapterId);
    setSelectedLectureIds([]);
    setSelectedQuestionIds([]);
  };

  const toggleLectureSelection = (lecId: string) => {
    if (isEditingLocked) return;
    setSelectedLectureIds((prev) =>
      prev.includes(lecId) ? prev.filter((id) => id !== lecId) : [...prev, lecId]
    );
  };

  const toggleSelectAllLectures = () => {
    if (isEditingLocked) return;
    if (selectedLectureIds.length === chapterLectures.length) {
      setSelectedLectureIds([]);
    } else {
      setSelectedLectureIds(chapterLectures.map((l) => l.id));
    }
  };

  const toggleQuestionSelection = (qId: string) => {
    if (isEditingLocked) return;
    setSelectedQuestionIds((prev) => {
      if (prev.includes(qId)) return prev.filter((id) => id !== qId);
      if (prev.length >= MAX_OMR_QUESTIONS) {
        showToast(`Maximum ${MAX_OMR_QUESTIONS} MCQ questions allowed per OMR exam.`, 'warning');
        return prev;
      }
      return [...prev, qId];
    });
  };

  const handleSelectRandomQuestions = () => {
    if (isEditingLocked || lectureQuestionsPool.length === 0) return;
    const maxSelectable = Math.min(lectureQuestionsPool.length, MAX_OMR_QUESTIONS);
    const count = Math.max(1, Math.min(randomCountInput || 1, maxSelectable));
    const shuffled = [...lectureQuestionsPool].sort(() => Math.random() - 0.5);
    setSelectedQuestionIds(shuffled.slice(0, count).map((q) => q.id));
    if (randomCountInput > MAX_OMR_QUESTIONS) {
      showToast(`Capped at ${MAX_OMR_QUESTIONS} MCQ questions (OMR sheet limit).`, 'info');
    }
  };

  const filteredPoolQuestions = useMemo(() => {
    const qLower = questionPoolSearch.trim().toLowerCase();
    if (!qLower) return lectureQuestionsPool;
    return lectureQuestionsPool.filter(
      (q) =>
        q.question.toLowerCase().includes(qLower) ||
        (q.externalQuestionId && q.externalQuestionId.toLowerCase().includes(qLower))
    );
  }, [lectureQuestionsPool, questionPoolSearch]);

  const lectureTitleById = useMemo(() => {
    const map: Record<string, string> = {};
    chapterLectures.forEach((l, idx) => {
      map[l.id] = l.titleBn || l.title || `Lecture ${idx + 1}`;
    });
    return map;
  }, [chapterLectures]);

  const computedTotalQuestions = isEditingLocked && editingExam
    ? editingExam.totalQuestions
    : selectedQuestionIds.length;
  const computedTotalMarks = Number((computedTotalQuestions * (Number(marksPerQuestion) || 0)).toFixed(2));

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();

    const selectedQuestionsForSave = isEditingLocked && editingExam
      ? editingExam.questionIds.map((id) => {
          const found = lectureQuestionsPool.find((q) => q.id === id);
          return (
            found ||
            ({
              id,
              questionId: id,
              courseId: editingExam.courseId,
              subjectId: editingExam.subjectId,
              chapterId: editingExam.chapterId,
              question: id,
              options: ['A', 'B', 'C', 'D'],
              correctAnswer: 0,
              explanation: '',
            } as QuizQuestion)
          );
        })
      : lectureQuestionsPool.filter((q) => selectedQuestionIds.includes(q.id));

    const resolvedLectureTitles = isEditingLocked && editingExam
      ? editingExam.lectureTitles
      : selectedLectureIds.map((id) => lectureTitleById[id] || id);

    setIsSavingExam(true);
    try {
      const saved = await saveOmrExam({
        existingExam: editingExam,
        examName,
        courseId: isEditingLocked && editingExam ? editingExam.courseId : courseId,
        courseTitle:
          isEditingLocked && editingExam
            ? editingExam.courseTitle
            : selectedCourse?.titleBn || selectedCourse?.title || courseId,
        subjectId: isEditingLocked && editingExam ? editingExam.subjectId : subjectId,
        subjectTitle:
          isEditingLocked && editingExam
            ? editingExam.subjectTitle
            : selectedSubject?.titleBn || selectedSubject?.title || subjectId,
        subjectCodeId,
        subjectCode,
        chapterId: isEditingLocked && editingExam ? editingExam.chapterId : chapterId,
        chapterTitle:
          isEditingLocked && editingExam
            ? editingExam.chapterTitle
            : selectedChapter?.titleBn || selectedChapter?.title || chapterId,
        lectureIds: isEditingLocked && editingExam ? editingExam.lectureIds : selectedLectureIds,
        lectureTitles: resolvedLectureTitles,
        selectedQuestions: selectedQuestionsForSave,
        marksPerQuestion: Number(marksPerQuestion),
        negativeMarking: Number(negativeMarking),
        durationMinutes: Math.round(Number(durationMinutes)),
        startDateTime: startDateTime ? new Date(startDateTime).toISOString() : '',
        endDateTime: endDateTime ? new Date(endDateTime).toISOString() : '',
        onlineExamEnabled,
        omrExamEnabled,
        omrPdfUrl: omrPdfUrl.trim() || null,
        status,
        forceRegenerateSets: isEditingLocked ? false : forceRegenerateSets,
        actorEmail,
      });

      setExams((prev) => {
        const exists = prev.some((ex) => ex.id === saved.id);
        return exists ? prev.map((ex) => (ex.id === saved.id ? saved : ex)) : [saved, ...prev];
      });

      showToast(
        editingExam
          ? 'OMR Exam updated successfully.'
          : 'OMR Exam created with 4 shuffled question sets (Set A, B, C, D).',
        'success'
      );
      setIsBuilderOpen(false);
    } catch (err: any) {
      showToast(err?.message || 'Failed to save OMR exam.', 'error');
    } finally {
      setIsSavingExam(false);
    }
  };

  const handlePublishExam = async (exam: OmrExam) => {
    setPublishingExamId(exam.id);
    try {
      const updated = await publishOmrExam(exam, actorEmail);
      setExams((prev) => prev.map((item) => (item.id === exam.id ? updated : item)));
      showToast(`"${exam.examName}" published and 4 question sets permanently locked.`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Failed to publish exam.', 'error');
    } finally {
      setPublishingExamId(null);
    }
  };

  const handleDeleteExamConfirmed = async () => {
    if (!deletingExam) return;
    setIsDeletingExam(true);
    try {
      await deleteOmrExam(deletingExam.id);
      setExams((prev) => prev.filter((item) => item.id !== deletingExam.id));
      showToast(`"${deletingExam.examName}" deleted.`, 'info');
      setDeletingExam(null);
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete exam.', 'error');
    } finally {
      setIsDeletingExam(false);
    }
  };

  const openInspector = async (exam: OmrExam) => {
    setInspectingExam(exam);
    setActiveSetTab('A');
    setIsLoadingInspector(true);
    try {
      const results = await Promise.all(
        (exam.lectureIds || []).map((lecId) =>
          getQuizQuestionsByLecture(exam.courseId, exam.subjectId, lecId)
        )
      );
      const qMap: Record<string, QuizQuestion> = {};
      results.forEach((list) => {
        list.forEach((q) => {
          if (q?.id) qMap[q.id] = q;
        });
      });
      setInspectedQuestionsMap(qMap);
    } catch {
      setInspectedQuestionsMap({});
    } finally {
      setIsLoadingInspector(false);
    }
  };

  const filteredExams = useMemo(() => {
    const q = searchExams.trim().toLowerCase();
    if (!q) return exams;
    return exams.filter(
      (ex) =>
        ex.examName.toLowerCase().includes(q) ||
        ex.subjectTitle.toLowerCase().includes(q) ||
        ex.subjectCode.toLowerCase().includes(q) ||
        ex.courseTitle.toLowerCase().includes(q)
    );
  }, [exams, searchExams]);

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <AnimatedView>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-600 text-white flex items-center justify-center shadow-sm shrink-0">
                <ClipboardList className="w-5 h-5" />
              </div>
              <div>
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  OMR Exam Management &amp; 4-Set Generator (Set A, B, C, D)
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                  Create OMR &amp; Online exams from Lecture question pools with automatic SSC Subject Codes and locked 4-set shuffling (Set A/ক, B/খ, C/গ, D/ঘ).
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={openCreateBuilder}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create OMR Exam</span>
              </button>

              <button
                onClick={loadInitialData}
                disabled={isLoadingExams}
                className="px-3 py-2 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingExams ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search exam name, subject or SSC code..."
                value={searchExams}
                onChange={(e) => setSearchExams(e.target.value)}
                className="w-full pl-8 pr-3 py-2 rounded-xl text-xs bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
              />
            </div>

            <div className="text-xs text-[var(--text-secondary)] font-semibold">
              Total Exams: <span className="text-[var(--text-heading)] font-bold">{exams.length}</span>
            </div>
          </div>
        </div>
      </AnimatedView>

      {/* Exams List */}
      {isLoadingExams ? (
        <div className="p-12 text-center text-xs text-[var(--text-secondary)] space-y-2">
          <Loader2 className="w-7 h-7 animate-spin text-[var(--brand-primary)] mx-auto" />
          <div>Loading OMR Exams...</div>
        </div>
      ) : filteredExams.length === 0 ? (
        <div className="p-10 rounded-3xl border border-dashed border-[var(--border-color)] bg-[var(--surface-primary)] text-center space-y-3">
          <ClipboardList className="w-10 h-10 text-emerald-500 mx-auto" />
          <h4 className="text-sm font-bold text-[var(--text-heading)]">
            {exams.length === 0 ? 'No OMR Exams Created Yet' : 'No Matching OMR Exams'}
          </h4>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            Click "Create OMR Exam" to pick Course → Subject → Chapter → Lecture(s), select questions, and generate 4 locked shuffled sets (Set A–D).
          </p>
          {exams.length === 0 && (
            <button
              onClick={openCreateBuilder}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create First OMR Exam</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredExams.map((exam) => {
            const locked = !canReshuffleExamSets(exam);
            return (
              <div
                key={exam.id}
                className="p-5 rounded-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-3.5 shadow-xs hover:border-[var(--brand-primary)]/40 transition-all"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-bold text-[var(--text-heading)]">{exam.examName}</h4>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                          exam.status === 'published'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                            : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                        }`}
                      >
                        {exam.status === 'published' ? 'Published' : 'Draft'}
                      </span>
                      {locked && (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 flex items-center gap-1">
                          <Lock className="w-3 h-3" /> 4 Sets Locked
                        </span>
                      )}
                      {exam.subjectCode && (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-mono font-bold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                          SSC Code: {exam.subjectCode}
                        </span>
                      )}
                      {normalizeSafeOmrPdfUrl(exam.omrPdfUrl) ? (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20 inline-flex items-center gap-1">
                          <Link2 className="w-3 h-3" /> OMR PDF Linked
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-muted)] border border-[var(--border-color)]">
                          No OMR PDF
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-[var(--text-secondary)] flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold text-[var(--text-heading)]">{exam.courseTitle}</span>
                      <span>•</span>
                      <span>{exam.subjectTitle}</span>
                      <span>•</span>
                      <span>{exam.chapterTitle}</span>
                      <span>•</span>
                      <span>{exam.lectureIds?.length || 0} Lecture(s)</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      onClick={() => openInspector(exam)}
                      className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Inspect 4 Sets (A–D)</span>
                    </button>

                    {exam.status === 'draft' && (
                      <button
                        onClick={() => handlePublishExam(exam)}
                        disabled={publishingExamId === exam.id}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {publishingExamId === exam.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Rocket className="w-3.5 h-3.5" />
                        )}
                        <span>Publish &amp; Lock</span>
                      </button>
                    )}

                    <button
                      onClick={() => openEditBuilder(exam)}
                      className="p-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-amber-500/10 hover:text-amber-600 text-[var(--text-secondary)] border border-[var(--border-color)] cursor-pointer"
                      title="Edit Exam"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>

                    <button
                      onClick={() => setDeletingExam(exam)}
                      disabled={exam.hasStartedStudents}
                      className="p-2 rounded-xl bg-[var(--surface-secondary)] hover:bg-rose-500/10 hover:text-rose-600 text-[var(--text-secondary)] border border-[var(--border-color)] cursor-pointer disabled:opacity-40"
                      title={
                        exam.hasStartedStudents
                          ? 'Cannot delete after students started'
                          : 'Delete Exam'
                      }
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Metadata Chips */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs pt-2 border-t border-[var(--border-color)]">
                  <div className="p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                    <div className="text-[10px] text-[var(--text-muted)] font-semibold">Questions</div>
                    <div className="font-bold text-[var(--text-heading)]">{exam.totalQuestions} MCQs</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                    <div className="text-[10px] text-[var(--text-muted)] font-semibold">Total Marks</div>
                    <div className="font-bold text-emerald-600 dark:text-emerald-400">
                      {exam.totalMarks} ({exam.marksPerQuestion}/q)
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                    <div className="text-[10px] text-[var(--text-muted)] font-semibold">Negative Mark</div>
                    <div className="font-bold text-rose-500">-{exam.negativeMarking}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                    <div className="text-[10px] text-[var(--text-muted)] font-semibold">Duration</div>
                    <div className="font-bold text-[var(--text-heading)]">{exam.durationMinutes} min</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)]">
                    <div className="text-[10px] text-[var(--text-muted)] font-semibold">Modes</div>
                    <div className="font-bold text-blue-600 dark:text-blue-400">
                      {[exam.onlineExamEnabled && 'Online', exam.omrExamEnabled && 'OMR']
                        .filter(Boolean)
                        .join(' + ')}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* CREATE / EDIT OMR EXAM BUILDER MODAL */}
      {isBuilderOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-hidden overscroll-none">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-4xl w-full p-5 sm:p-6 space-y-5 shadow-2xl max-h-[92dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-color)]">
              <div className="flex items-center gap-2.5">
                <ClipboardList className="w-5 h-5 text-emerald-500" />
                <div>
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    {editingExam ? `Edit OMR Exam — ${editingExam.examName}` : 'Create New OMR Exam'}
                  </h3>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Automatic 4-Set Generation (Set A/ক, B/খ, C/গ, D/ঘ) from Lecture MCQ Pool
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsBuilderOpen(false)}
                className="p-1.5 rounded-xl hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isEditingLocked && (
              <div className="p-3.5 rounded-2xl bg-indigo-500/10 border border-indigo-500/25 text-xs text-indigo-700 dark:text-indigo-300 flex items-start gap-2">
                <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <strong>4-Set Lock Active:</strong> Because this exam is published or locked, its Course, Lectures, Selected Questions, and Set A–D shuffle order cannot be altered or reshuffled. You may still adjust title, schedule, or scoring metadata.
                </div>
              </div>
            )}

            <form onSubmit={handleSaveExam} className="space-y-5 text-xs">
              {/* 1. Basic Exam Name & Hierarchy */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">
                    Exam Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. SSC Physics Chapter 2 — OMR Model Test 1"
                    value={examName}
                    onChange={(e) => setExamName(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">
                    Course <span className="text-rose-500">*</span>
                  </label>
                  <select
                    required
                    disabled={isEditingLocked}
                    value={courseId}
                    onChange={(e) => handleCourseChange(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] disabled:opacity-60"
                  >
                    <option value="">-- Select Course --</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.titleBn || c.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">
                    Subject <span className="text-rose-500">*</span>
                  </label>
                  <select
                    required
                    disabled={isEditingLocked || !courseId}
                    value={subjectId}
                    onChange={(e) => handleSubjectChange(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] disabled:opacity-60"
                  >
                    <option value="">-- Select Subject --</option>
                    {(selectedCourse?.subjects || []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.titleBn || s.title}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Auto-loaded SSC Subject Code + Library Override */}
                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)] flex items-center justify-between">
                    <span>SSC Subject Code (Auto-Loaded)</span>
                    {subjectCode && (
                      <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                        Active: {subjectCode}
                      </span>
                    )}
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={subjectCodeId || ''}
                      onChange={(e) => {
                        const chosen = subjectCodeLibrary.find((s) => s.id === e.target.value);
                        if (chosen) {
                          setSubjectCodeId(chosen.id);
                          setSubjectCode(chosen.subjectCode);
                        } else {
                          setSubjectCodeId(null);
                        }
                      }}
                      className="flex-1 p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)]"
                    >
                      <option value="">-- Select from SSC Code Library --</option>
                      {subjectCodeLibrary
                        .filter((s) => s.isActive)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            [{s.subjectCode}] {s.subjectName} {s.subjectNameBn ? `(${s.subjectNameBn})` : ''}
                          </option>
                        ))}
                    </select>
                    <input
                      type="text"
                      placeholder="Code"
                      value={subjectCode}
                      onChange={(e) => setSubjectCode(e.target.value)}
                      className="w-24 p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] font-mono font-bold text-center text-[var(--text-primary)]"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">
                    Chapter <span className="text-rose-500">*</span>
                  </label>
                  <select
                    required
                    disabled={isEditingLocked || !subjectId}
                    value={chapterId}
                    onChange={(e) => handleChapterChange(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] disabled:opacity-60"
                  >
                    <option value="">-- Select Chapter --</option>
                    {sortedChapters.map((ch, idx) => (
                      <option key={ch.id} value={ch.id}>
                        #{getChapterSerialNumber(ch, idx)} — {ch.titleBn || ch.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 2. Lecture Multi-Select */}
              {chapterId && (
                <div className="p-4 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-[var(--brand-primary)]" />
                      Select Lecture(s) ({selectedLectureIds.length}/{chapterLectures.length}) <span className="text-rose-500">*</span>
                    </span>
                    {!isEditingLocked && chapterLectures.length > 0 && (
                      <button
                        type="button"
                        onClick={toggleSelectAllLectures}
                        className="text-[11px] font-bold text-[var(--brand-primary)] hover:underline cursor-pointer"
                      >
                        {selectedLectureIds.length === chapterLectures.length ? 'Deselect All' : 'Select All Lectures'}
                      </button>
                    )}
                  </div>

                  {chapterLectures.length === 0 ? (
                    <div className="text-[11px] text-amber-600 dark:text-amber-400">
                      No lectures found inside this chapter yet. Add lectures under Course Management first.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                      {chapterLectures.map((lec, idx) => {
                        const checked = selectedLectureIds.includes(lec.id);
                        return (
                          <label
                            key={lec.id}
                            className={`p-2.5 rounded-xl border flex items-center gap-2 cursor-pointer transition-all ${
                              checked
                                ? 'bg-[var(--brand-primary)]/10 border-[var(--brand-primary)]/40 text-[var(--text-heading)] font-bold'
                                : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)]'
                            } ${isEditingLocked ? 'opacity-70 cursor-not-allowed' : ''}`}
                          >
                            <input
                              type="checkbox"
                              disabled={isEditingLocked}
                              checked={checked}
                              onChange={() => toggleLectureSelection(lec.id)}
                              className="w-4 h-4 rounded text-[var(--brand-primary)]"
                            />
                            <span className="truncate">
                              L{idx + 1}: {lec.titleBn || lec.title}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 3. Question Subset Selection from Lecture Pool */}
              {!isEditingLocked && selectedLectureIds.length > 0 && (
                <div className="p-4 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-[var(--text-heading)] flex items-center gap-2">
                        <span>Question Pool Selection</span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            selectedQuestionIds.length > MAX_OMR_QUESTIONS
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                              : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          Selected: {selectedQuestionIds.length} / {MAX_OMR_QUESTIONS} Max ({lectureQuestionsPool.length} Valid)
                        </span>
                        {isLoadingPool && <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--brand-primary)]" />}
                      </div>
                      {skippedMissingCount > 0 && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">
                          {skippedMissingCount} inactive / missing-answer (`null`) draft questions are excluded from OMR exam selection until answered.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="flex items-center gap-1 bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-lg px-2 py-1">
                        <input
                          type="number"
                          min={1}
                          max={Math.min(MAX_OMR_QUESTIONS, Math.max(1, lectureQuestionsPool.length))}
                          value={randomCountInput}
                          onChange={(e) => setRandomCountInput(Number(e.target.value))}
                          className="w-12 bg-transparent text-center font-bold text-[var(--text-heading)] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleSelectRandomQuestions}
                          disabled={lectureQuestionsPool.length === 0}
                          className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer disabled:opacity-40"
                        >
                          Pick Random
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const capped = lectureQuestionsPool.slice(0, MAX_OMR_QUESTIONS).map((q) => q.id);
                          setSelectedQuestionIds(capped);
                          if (lectureQuestionsPool.length > MAX_OMR_QUESTIONS) {
                            showToast(
                              `Selected first ${MAX_OMR_QUESTIONS} questions (OMR maximum limit).`,
                              'info'
                            );
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 font-bold text-[11px] cursor-pointer"
                      >
                        Select Max {Math.min(MAX_OMR_QUESTIONS, lectureQuestionsPool.length || MAX_OMR_QUESTIONS)}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedQuestionIds([])}
                        className="px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] text-[var(--text-secondary)] font-bold text-[11px] cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  {lectureQuestionsPool.length > 0 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Filter loaded lecture questions..."
                        value={questionPoolSearch}
                        onChange={(e) => setQuestionPoolSearch(e.target.value)}
                        className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-primary)] focus:outline-none"
                      />
                    </div>
                  )}

                  {lectureQuestionsPool.length === 0 && !isLoadingPool ? (
                    <div className="p-4 rounded-xl bg-amber-500/5 border border-amber-500/20 text-amber-700 dark:text-amber-300 text-xs">
                      No active valid MCQs found under the selected Lecture(s). Upload or assign MCQs to these lectures in the Question Bank first.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                      {filteredPoolQuestions.map((q, idx) => {
                        const checked = selectedQuestionIds.includes(q.id);
                        const ansLetter =
                          typeof q.correctAnswer === 'number' ? OPTION_LETTERS[q.correctAnswer] : '?';
                        return (
                          <label
                            key={q.id}
                            className={`p-2.5 rounded-xl border flex items-start gap-2.5 cursor-pointer transition-all ${
                              checked
                                ? 'bg-emerald-500/10 border-emerald-500/35'
                                : 'bg-[var(--surface-primary)] border-[var(--border-color)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleQuestionSelection(q.id)}
                              className="w-4 h-4 mt-0.5 rounded text-emerald-600 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface-secondary)] text-[var(--text-heading)]">
                                  {q.externalQuestionId || `#${idx + 1}`}
                                </span>
                                <span className="font-bold text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                                  Ans: {ansLetter}
                                </span>
                                {q.lectureId && lectureTitleById[q.lectureId] && (
                                  <span className="text-[10px] text-[var(--text-muted)] truncate max-w-[180px]">
                                    {lectureTitleById[q.lectureId]}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-[var(--text-heading)] mt-1 line-clamp-2">
                                {q.question}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* 4. Scoring, Schedule & Modes */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">Marks / Question *</label>
                  <input
                    type="number"
                    step="0.25"
                    min="0.25"
                    required
                    value={marksPerQuestion}
                    onChange={(e) => setMarksPerQuestion(Number(e.target.value))}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">Negative Marking</label>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    required
                    value={negativeMarking}
                    onChange={(e) => setNegativeMarking(Number(e.target.value))}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">Duration (Minutes) *</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">Total Marks (Auto)</label>
                  <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 font-black text-emerald-600 dark:text-emerald-400">
                    {computedTotalMarks} ({computedTotalQuestions} Q)
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">Start Date &amp; Time *</label>
                  <input
                    type="datetime-local"
                    required
                    value={startDateTime}
                    onChange={(e) => setStartDateTime(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-[var(--text-heading)]">End Date &amp; Time *</label>
                  <input
                    type="datetime-local"
                    required
                    value={endDateTime}
                    onChange={(e) => setEndDateTime(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="p-3 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center gap-2 cursor-pointer font-semibold text-[var(--text-heading)]">
                  <input
                    type="checkbox"
                    checked={onlineExamEnabled}
                    onChange={(e) => setOnlineExamEnabled(e.target.checked)}
                    className="w-4 h-4 rounded text-[var(--brand-primary)]"
                  />
                  <span>Online Exam Enabled</span>
                </label>

                <label className="p-3 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] flex items-center gap-2 cursor-pointer font-semibold text-[var(--text-heading)]">
                  <input
                    type="checkbox"
                    checked={omrExamEnabled}
                    onChange={(e) => setOmrExamEnabled(e.target.checked)}
                    className="w-4 h-4 rounded text-[var(--brand-primary)]"
                  />
                  <span>OMR Exam Enabled</span>
                </label>

                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as OmrExamStatus)}
                  disabled={isEditingLocked}
                  className="p-3 rounded-xl bg-[var(--bg-main)] border border-[var(--border-color)] font-bold text-[var(--text-heading)] disabled:opacity-60"
                >
                  <option value="draft">Save as Draft (Editable Sets)</option>
                  <option value="published">Publish &amp; Lock 4 Sets</option>
                </select>
              </div>

              {/* Official OMR PDF Link (editable anytime, URL only — no PDF uploads) */}
              <div className="p-3.5 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="admin-omr-pdf-url"
                    className="font-bold text-[var(--text-heading)] flex items-center gap-1.5"
                  >
                    <Link2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                    <span>Official OMR PDF Link (URL)</span>
                  </label>
                  {normalizeSafeOmrPdfUrl(omrPdfUrl) && (
                    <a
                      href={normalizeSafeOmrPdfUrl(omrPdfUrl)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-bold text-teal-600 dark:text-teal-400 hover:underline"
                    >
                      Open Link
                    </a>
                  )}
                </div>
                <input
                  id="admin-omr-pdf-url"
                  type="url"
                  placeholder="https://example.com/nexora-official-omr-sheet.pdf"
                  value={omrPdfUrl}
                  onChange={(e) => setOmrPdfUrl(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] font-mono text-[11px]"
                />
                <p className="text-[11px] text-[var(--text-muted)]">
                  Shown to students on the OMR exam screen under &ldquo;OMR নেই? প্রিন্ট করুন&rdquo;. Store only the external PDF URL (no duplicate file uploads).
                </p>
              </div>

              {editingExam && !isEditingLocked && (
                <label className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-center gap-2 cursor-pointer text-amber-700 dark:text-amber-300 font-semibold">
                  <input
                    type="checkbox"
                    checked={forceRegenerateSets}
                    onChange={(e) => setForceRegenerateSets(e.target.checked)}
                    className="w-4 h-4 rounded text-amber-600"
                  />
                  <span>Regenerate fresh 4 shuffled sets (Set A, B, C, D) on save</span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-color)]">
                <button
                  type="button"
                  onClick={() => setIsBuilderOpen(false)}
                  className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingExam}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSavingExam && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {editingExam ? 'Update OMR Exam' : 'Create Exam & Generate 4 Sets'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 4-SET INSPECTOR MODAL (Set A/ক, B/খ, C/গ, D/ঘ) */}
      {inspectingExam && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-hidden overscroll-none">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-4xl w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[92dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[var(--border-color)]">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Shuffle className="w-5 h-5 text-indigo-500" />
                  <h3 className="nx-h3 text-[var(--text-heading)]">
                    4-Set Inspector — {inspectingExam.examName}
                  </h3>
                  {!canReshuffleExamSets(inspectingExam) && (
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                      <Lock className="w-3 h-3" /> Locked
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                  All 4 sets contain the same {inspectingExam.totalQuestions} questions in independent locked orders with persisted position-to-answer keys.
                </p>
              </div>

              <button
                onClick={() => setInspectingExam(null)}
                className="p-1.5 rounded-xl hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Set A / B / C / D Tabs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {SET_CODES.map((code) => {
                const meta = OMR_SET_METADATA[code];
                const active = activeSetTab === code;
                const setObj = inspectingExam.questionSets[code];
                return (
                  <button
                    key={code}
                    onClick={() => setActiveSetTab(code)}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                        : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-heading)] hover:border-indigo-500/40'
                    }`}
                  >
                    <div className="text-xs font-black">{meta.setLabel}</div>
                    <div className={`text-[11px] ${active ? 'text-indigo-100' : 'text-[var(--text-secondary)]'}`}>
                      {setObj.questionIds.length} Questions
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Persisted Answer Map Summary Strip */}
            <div className="p-3.5 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] space-y-2">
              <div className="text-xs font-bold text-[var(--text-heading)]">
                Answer Key ({OMR_SET_METADATA[activeSetTab].setLabel}):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {inspectingExam.questionSets[activeSetTab].questionIds.map((qId, idx) => {
                  const pos = idx + 1;
                  const ansEntry = inspectingExam.questionSets[activeSetTab].answerMap[String(pos)];
                  return (
                    <span
                      key={`${activeSetTab}-${qId}-${pos}`}
                      className="px-2 py-1 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-[11px] font-mono font-bold text-[var(--text-heading)]"
                    >
                      {pos}:{ansEntry?.correctAnswer || '?'}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Question List for Selected Set */}
            {isLoadingInspector ? (
              <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
                <Loader2 className="w-6 h-6 animate-spin text-indigo-500 mx-auto mb-2" />
                Loading question details...
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[45dvh] overflow-y-auto pr-1">
                {inspectingExam.questionSets[activeSetTab].questionIds.map((qId, idx) => {
                  const pos = idx + 1;
                  const ansEntry = inspectingExam.questionSets[activeSetTab].answerMap[String(pos)];
                  const qObj = inspectedQuestionsMap[qId];
                  return (
                    <div
                      key={`${activeSetTab}-row-${qId}`}
                      className="p-3.5 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] space-y-2"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 font-black text-xs flex items-center justify-center shrink-0">
                            {pos}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[var(--text-heading)]">
                              {qObj ? qObj.question : `Question ID: ${qId}`}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono">
                              QuestionID: {qId}
                              {ansEntry?.externalQuestionId ? ` (${ansEntry.externalQuestionId})` : ''}
                            </div>
                          </div>
                        </div>

                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-mono font-black text-xs shrink-0">
                          Ans: {ansEntry?.correctAnswer || '?'}
                        </span>
                      </div>

                      {qObj?.options && qObj.options.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-9">
                          {qObj.options.map((opt, optIdx) => {
                            const letter = OPTION_LETTERS[optIdx];
                            const isAns = letter === ansEntry?.correctAnswer;
                            return (
                              <div
                                key={optIdx}
                                className={`px-2.5 py-1.5 rounded-lg border text-[11px] ${
                                  isAns
                                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300 font-bold'
                                    : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)]'
                                }`}
                              >
                                <span className="font-mono font-bold mr-1.5">{letter}.</span>
                                {opt}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* DELETE CONFIRM MODAL */}
      {deletingExam && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4 overflow-hidden overscroll-none">
          <div className="bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl text-center">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="nx-h3 text-[var(--text-heading)]">Delete OMR Exam?</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              "{deletingExam.examName}" and its 4 generated question sets will be deleted.
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                onClick={() => setDeletingExam(null)}
                disabled={isDeletingExam}
                className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-primary)] font-semibold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteExamConfirmed}
                disabled={isDeletingExam}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isDeletingExam && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Delete Exam</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
