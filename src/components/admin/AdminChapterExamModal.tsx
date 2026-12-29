import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  copyAiConversionPrompt,
  mapPreviewItemToQuizPayload,
  parseAndValidateQuestionJson,
} from '../../lib/aiQuestionConverter';
import { addQuizQuestion } from '../../lib/quizService';
import {
  deleteOmrExam,
  listOmrExams,
  publishOmrExam,
  saveOmrExam,
} from '../../lib/omrExamService';
import {
  buildVerifiedSubjectCodesFallbackList,
  findMatchingSubjectCode,
  listSscSubjectCodes,
} from '../../lib/subjectCodeService';
import { buildDefaultChapterExamTitle } from '../../lib/examLogic';
import type {
  Chapter,
  Course,
  OmrExam,
  OmrExamStatus,
  OmrQuestionSetAnswerEntry,
  OmrSetCode,
  QuizQuestion,
  Subject,
} from '../../types';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Copy,
  Edit2,
  FileJson,
  Loader2,
  Lock,
  Plus,
  Rocket,
  Trash2,
  X,
} from 'lucide-react';

interface AdminChapterExamModalProps {
  isOpen: boolean;
  onClose: () => void;
  course: Course;
  subject: Subject;
  chapter: Chapter;
  chapterSerial: number;
  actorEmail: string;
  showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void;
}

function toLocalDateTimeInput(isoOrEmpty?: string, offsetHours = 0): string {
  const base = isoOrEmpty
    ? new Date(isoOrEmpty)
    : new Date(Date.now() + offsetHours * 3600 * 1000);
  if (isNaN(base.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}T${pad(base.getHours())}:${pad(base.getMinutes())}`;
}

export const AdminChapterExamModal: React.FC<AdminChapterExamModalProps> = ({
  isOpen,
  onClose,
  course,
  subject,
  chapter,
  chapterSerial,
  actorEmail,
  showToast,
}) => {
  const [chapterExams, setChapterExams] = useState<OmrExam[]>([]);
  const [isLoadingExams, setIsLoadingExams] = useState(false);
  const [editingExam, setEditingExam] = useState<OmrExam | null>(null);

  // Prefilled form state
  const [examName, setExamName] = useState('');
  const [subjectCode, setSubjectCode] = useState('');
  const [subjectCodeId, setSubjectCodeId] = useState<string | null>(null);
  const [selectedLectureIds, setSelectedLectureIds] = useState<string[]>([]);
  const [marksPerQuestion, setMarksPerQuestion] = useState(1);
  const [negativeMarking, setNegativeMarking] = useState(0);
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [startDateTime, setStartDateTime] = useState(() => toLocalDateTimeInput(undefined, 0));
  const [endDateTime, setEndDateTime] = useState(() => toLocalDateTimeInput(undefined, 24));
  const [onlineExamEnabled, setOnlineExamEnabled] = useState(true);
  const [omrExamEnabled, setOmrExamEnabled] = useState(true);
  const [status, setStatus] = useState<OmrExamStatus>('draft');

  // Chapter question pool + direct JSON import
  const [poolQuestions, setPoolQuestions] = useState<QuizQuestion[]>([]);
  const [missingAnswerCount, setMissingAnswerCount] = useState(0);
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>([]);
  const [isLoadingPool, setIsLoadingPool] = useState(false);
  const [showJsonImporter, setShowJsonImporter] = useState(false);
  const [jsonInput, setJsonInput] = useState('');
  const [isImportingJson, setIsImportingJson] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Inspector for 4 OMR sets
  const [inspectingExam, setInspectingExam] = useState<OmrExam | null>(null);
  const [activeSet, setActiveSet] = useState<OmrSetCode>('A');

  const lectures = useMemo(
    () => chapter.lectures || chapter.classes || [],
    [chapter]
  );

  const loadChapterQuestions = async () => {
    setIsLoadingPool(true);
    try {
      const snap = await getDocs(
        query(
          collection(db, 'quizQuestions'),
          where('courseId', '==', course.id),
          where('chapterId', '==', chapter.id),
          limit(300)
        )
      );
      const valid: QuizQuestion[] = [];
      let missing = 0;
      snap.docs.forEach((d) => {
        const q = { ...(d.data() as QuizQuestion), id: d.id };
        if (typeof q.correctAnswer === 'number' && q.correctAnswer >= 0 && q.correctAnswer <= 3) {
          valid.push(q);
        } else {
          missing += 1;
        }
      });
      setPoolQuestions(valid);
      setMissingAnswerCount(missing);
    } catch (err) {
      console.warn('[AdminChapterExamModal] Question load notice:', err);
    } finally {
      setIsLoadingPool(false);
    }
  };

  const loadExams = async () => {
    setIsLoadingExams(true);
    try {
      const all = await listOmrExams();
      setChapterExams(
        all.filter((e) => e.courseId === course.id && e.chapterId === chapter.id)
      );
    } finally {
      setIsLoadingExams(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setEditingExam(null);
    setInspectingExam(null);
    setExamName(buildDefaultChapterExamTitle(chapterSerial, chapter.titleBn || chapter.title));
    setSelectedLectureIds(lectures.map((l) => l.id));
    setMarksPerQuestion(1);
    setNegativeMarking(0);
    setDurationMinutes(30);
    setStartDateTime(toLocalDateTimeInput(undefined, 0));
    setEndDateTime(toLocalDateTimeInput(undefined, 24));
    setOnlineExamEnabled(true);
    setOmrExamEnabled(true);
    setStatus('draft');
    setSelectedQuestionIds([]);
    setShowJsonImporter(false);
    setJsonInput('');

    void loadExams();
    void loadChapterQuestions();
    void listSscSubjectCodes().then((lib) => {
      const source = lib.length > 0 ? lib : buildVerifiedSubjectCodesFallbackList();
      const matched = findMatchingSubjectCode(`${subject.title} ${subject.titleBn || ''}`, source);
      if (matched) {
        setSubjectCode(matched.subjectCode);
        setSubjectCodeId(matched.id);
      } else {
        setSubjectCode('');
        setSubjectCodeId(null);
      }
    });
  }, [isOpen, course.id, subject.id, chapter.id]);

  // Filter displayed pool by selected lectures (while always including chapter-direct questions without lectureId)
  const visiblePoolQuestions = useMemo(() => {
    const selectedSet = new Set(selectedLectureIds);
    return poolQuestions.filter(
      (q) => !q.lectureId || selectedSet.size === 0 || selectedSet.has(q.lectureId)
    );
  }, [poolQuestions, selectedLectureIds]);

  const handleCopyAiPrompt = async () => {
    const ok = await copyAiConversionPrompt();
    showToast(
      ok
        ? 'AI Conversion Prompt copied! Paste it into your AI assistant with TXT/Image/PDF.'
        : 'Could not copy prompt automatically.',
      ok ? 'success' : 'error'
    );
  };

  const handleDirectChapterJsonImport = async () => {
    if (!jsonInput.trim()) {
      showToast('Paste valid Nexora MCQ JSON first.', 'warning');
      return;
    }
    setIsImportingJson(true);
    try {
      const parsed = parseAndValidateQuestionJson(jsonInput);
      if (parsed.syntaxError) {
        showToast(parsed.syntaxError, 'error');
        return;
      }
      let addedValid = 0;
      let addedDraft = 0;
      const newValidIds: string[] = [];

      for (const item of parsed.items) {
        if (item.status === 'invalid' || item.status === 'duplicate') continue;
        const payload = mapPreviewItemToQuizPayload(item, {
          courseId: course.id,
          subjectId: subject.id,
          chapterId: chapter.id,
          lectureId: undefined,
          createdBy: actorEmail,
          source: 'ai_question_converter',
          allowMissingAnswerAsDraft: true,
        });
        const res = await addQuizQuestion(payload);
        if (res.success && res.id) {
          if (typeof payload.correctAnswer === 'number' && payload.correctAnswer >= 0 && payload.correctAnswer <= 3) {
            addedValid += 1;
            newValidIds.push(res.id);
          } else {
            addedDraft += 1;
          }
        }
      }

      await loadChapterQuestions();
      setSelectedQuestionIds((prev) => Array.from(new Set([...prev, ...newValidIds])));
      setJsonInput('');
      setShowJsonImporter(false);
      showToast(
        `Imported ${addedValid} ready question(s)${addedDraft > 0 ? ` and ${addedDraft} draft(s) missing answer keys` : ''}.`,
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'JSON import failed.', 'error');
    } finally {
      setIsImportingJson(false);
    }
  };

  const handleEditExistingExam = (exam: OmrExam) => {
    setEditingExam(exam);
    setExamName(exam.examName);
    setSubjectCode(exam.subjectCode);
    setSubjectCodeId(exam.subjectCodeId ?? null);
    setSelectedLectureIds(exam.lectureIds || []);
    setSelectedQuestionIds(exam.questionIds || []);
    setMarksPerQuestion(exam.marksPerQuestion);
    setNegativeMarking(exam.negativeMarking);
    setDurationMinutes(exam.durationMinutes);
    setStartDateTime(toLocalDateTimeInput(exam.startDateTime));
    setEndDateTime(toLocalDateTimeInput(exam.endDateTime));
    setOnlineExamEnabled(exam.onlineExamEnabled);
    setOmrExamEnabled(exam.omrExamEnabled);
    setStatus(exam.status);
  };

  const handleSaveExam = async (targetStatus?: OmrExamStatus) => {
    const finalStatus = targetStatus || status;
    const selectedQuestions = poolQuestions.filter((q) =>
      selectedQuestionIds.includes(q.id)
    );
    if (selectedQuestions.length === 0) {
      showToast('Select at least one valid MCQ question (with answer A–D).', 'warning');
      return;
    }

    const effectiveLectureIds =
      selectedLectureIds.length > 0
        ? selectedLectureIds
        : lectures.length > 0
        ? [lectures[0].id]
        : ['chapter_direct'];
    const effectiveLectureTitles = effectiveLectureIds.map((id) => {
      if (id === 'chapter_direct') return `${chapter.titleBn || chapter.title} Direct Pool`;
      const found = lectures.find((l) => l.id === id);
      return found?.titleBn || found?.title || 'Lecture';
    });

    setIsSaving(true);
    try {
      const saved = await saveOmrExam({
        existingExam: editingExam,
        examName: examName.trim(),
        courseId: course.id,
        courseTitle: course.titleBn || course.title,
        subjectId: subject.id,
        subjectTitle: subject.titleBn || subject.title,
        subjectCodeId,
        subjectCode: subjectCode.trim() || 'GEN',
        chapterId: chapter.id,
        chapterTitle: chapter.titleBn || chapter.title,
        lectureIds: effectiveLectureIds,
        lectureTitles: effectiveLectureTitles,
        selectedQuestions,
        marksPerQuestion: Number(marksPerQuestion) || 1,
        negativeMarking: Math.max(0, Number(negativeMarking) || 0),
        durationMinutes: Math.max(1, Math.round(Number(durationMinutes) || 30)),
        startDateTime: new Date(startDateTime).toISOString(),
        endDateTime: new Date(endDateTime).toISOString(),
        onlineExamEnabled,
        omrExamEnabled,
        status: finalStatus,
        actorEmail,
      });

      setChapterExams((prev) => {
        const exists = prev.some((e) => e.id === saved.id);
        return exists ? prev.map((e) => (e.id === saved.id ? saved : e)) : [saved, ...prev];
      });
      setEditingExam(null);
      showToast(
        finalStatus === 'published'
          ? 'Chapter exam published & 4 OMR sets locked!'
          : 'Chapter exam saved as draft with 4 OMR sets!',
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Could not save chapter exam.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-3xl max-h-[92dvh] rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-color)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-[var(--brand-primary)] truncate">
              {course.titleBn || course.title} · {subject.titleBn || subject.title}
            </p>
            <h3 className="text-sm sm:text-base font-bold text-[var(--text-heading)] truncate flex items-center gap-1.5">
              <ClipboardList className="w-4 h-4 text-[var(--brand-primary)] shrink-0" />
              <span>Chapter Exams — {chapter.titleBn || chapter.title}</span>
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-[var(--surface-secondary)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Existing Exams in this Chapter */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-[var(--text-secondary)] uppercase tracking-wider">
              Existing Exams ({chapterExams.length})
            </p>
            {isLoadingExams ? (
              <div className="py-3 flex justify-center">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--brand-primary)]" />
              </div>
            ) : chapterExams.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No exams created for this chapter yet.
              </p>
            ) : (
              <div className="space-y-2">
                {chapterExams.map((ex) => (
                  <div
                    key={ex.id}
                    className="p-3 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/40 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                        {ex.examName}
                        {ex.setsLocked && <Lock className="w-3 h-3 text-amber-500" />}
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                            ex.status === 'published'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                              : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                          }`}
                        >
                          {ex.status}
                        </span>
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {ex.totalQuestions} Q · {ex.totalMarks} marks · {ex.durationMinutes} min · Code: {ex.subjectCode}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setInspectingExam(inspectingExam?.id === ex.id ? null : ex);
                          setActiveSet('A');
                        }}
                        className="px-2 py-1 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-[11px] font-semibold cursor-pointer"
                      >
                        4 Sets
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditExistingExam(ex)}
                        className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--brand-primary)] cursor-pointer"
                        title="Edit"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      {ex.status === 'draft' && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const pub = await publishOmrExam(ex, actorEmail);
                              setChapterExams((prev) => prev.map((item) => (item.id === pub.id ? pub : item)));
                              showToast('Exam published!', 'success');
                            } catch (err: any) {
                              showToast(err?.message || 'Publish failed', 'error');
                            }
                          }}
                          className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-500/10 cursor-pointer"
                          title="Publish"
                        >
                          <Rocket className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {!ex.hasStartedStudents && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await deleteOmrExam(ex.id);
                              setChapterExams((prev) => prev.filter((item) => item.id !== ex.id));
                              showToast('Exam deleted.', 'success');
                            } catch (err: any) {
                              showToast(err?.message || 'Delete failed', 'error');
                            }
                          }}
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-red-500 cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {inspectingExam && (
              <div className="p-3 rounded-xl border border-[var(--brand-primary)]/30 bg-[var(--brand-soft)]/30 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[var(--text-heading)]">
                    4-Set OMR Key — {inspectingExam.examName}
                  </p>
                  <div className="flex items-center gap-1">
                    {(['A', 'B', 'C', 'D'] as OmrSetCode[]).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setActiveSet(s)}
                        className={`w-7 h-7 rounded-lg text-xs font-bold cursor-pointer ${
                          activeSet === s
                            ? 'bg-[var(--brand-primary)] text-white'
                            : 'bg-[var(--surface-primary)] border border-[var(--border-color)]'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px] font-mono tabular-nums">
                  {(
                    Object.values(
                      inspectingExam.questionSets[activeSet]?.answerMap || {}
                    ) as OmrQuestionSetAnswerEntry[]
                  )
                    .sort((a, b) => a.position - b.position)
                    .map((entry) => (
                      <span
                        key={entry.position}
                        className="px-2 py-0.5 rounded bg-[var(--surface-primary)] border border-[var(--border-color)]"
                      >
                        {entry.position}:{entry.correctAnswer}
                      </span>
                    ))}
                </div>
              </div>
            )}
          </div>

          {/* Prefilled Create / Edit Form */}
          <div className="p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/30 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-[var(--text-heading)]">
                {editingExam ? `Editing: ${editingExam.examName}` : 'Create New Chapter Exam'}
              </p>
              {editingExam && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingExam(null);
                    setExamName(buildDefaultChapterExamTitle(chapterSerial));
                  }}
                  className="text-xs font-semibold text-[var(--brand-primary)] cursor-pointer"
                >
                  + Switch to New
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">
                  Exam Title
                </label>
                <input
                  type="text"
                  value={examName}
                  onChange={(e) => setExamName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-heading)]"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">
                  Subject Code
                </label>
                <input
                  type="text"
                  value={subjectCode}
                  onChange={(e) => setSubjectCode(e.target.value)}
                  placeholder="e.g. 136"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs text-[var(--text-heading)] font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">
                  Marks / Q
                </label>
                <input
                  type="number"
                  step="0.25"
                  min="0.25"
                  value={marksPerQuestion}
                  onChange={(e) => setMarksPerQuestion(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">
                  Negative Mark
                </label>
                <input
                  type="number"
                  step="0.25"
                  min="0"
                  value={negativeMarking}
                  onChange={(e) => setNegativeMarking(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs tabular-nums"
                />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">
                  Duration (min)
                </label>
                <input
                  type="number"
                  min="1"
                  max="600"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">
                  Start Date & Time
                </label>
                <input
                  type="datetime-local"
                  value={startDateTime}
                  onChange={(e) => setStartDateTime(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-[var(--text-secondary)] block mb-1">
                  End Date & Time (Leaderboard Unlocks After)
                </label>
                <input
                  type="datetime-local"
                  value={endDateTime}
                  onChange={(e) => setEndDateTime(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlineExamEnabled}
                  onChange={(e) => setOnlineExamEnabled(e.target.checked)}
                  className="rounded accent-[var(--brand-primary)]"
                />
                <span>Online Exam</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={omrExamEnabled}
                  onChange={(e) => setOmrExamEnabled(e.target.checked)}
                  className="rounded accent-[var(--brand-primary)]"
                />
                <span>OMR Mode (4 Sets)</span>
              </label>
            </div>

            {/* Direct JSON / AI Question Converter */}
            <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-[var(--text-heading)]">
                  Question Pool ({selectedQuestionIds.length} selected / {visiblePoolQuestions.length} ready)
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyAiPrompt()}
                    className="px-2.5 py-1.5 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy AI Prompt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowJsonImporter((v) => !v)}
                    className="px-2.5 py-1.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <FileJson className="w-3 h-3" />
                    <span>Direct JSON Import</span>
                  </button>
                </div>
              </div>

              {missingAnswerCount > 0 && (
                <p className="text-[11px] text-amber-600 dark:text-amber-300 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {missingAnswerCount} draft question(s) in this chapter lack answer keys and are excluded until completed.
                  </span>
                </p>
              )}

              {showJsonImporter && (
                <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--brand-primary)]/30 space-y-2">
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    Paste JSON generated by an external AI assistant (no lecture selection required — saved directly to this chapter pool).
                  </p>
                  <textarea
                    rows={5}
                    value={jsonInput}
                    onChange={(e) => setJsonInput(e.target.value)}
                    placeholder='[{"question":"...","options":["...","...","...","..."],"correctAnswer":0,"explanation":""}]'
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-input)] border border-[var(--border-color)] text-[11px] font-mono"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowJsonImporter(false)}
                      className="px-3 py-1.5 rounded-lg bg-[var(--surface-secondary)] text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isImportingJson}
                      onClick={() => void handleDirectChapterJsonImport()}
                      className="px-3 py-1.5 rounded-lg btn-nexora-primary text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                    >
                      {isImportingJson && <Loader2 className="w-3 h-3 animate-spin" />}
                      <span>Validate & Import</span>
                    </button>
                  </div>
                </div>
              )}

              {lectures.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {lectures.map((lec) => {
                    const active = selectedLectureIds.includes(lec.id);
                    return (
                      <button
                        key={lec.id}
                        type="button"
                        onClick={() =>
                          setSelectedLectureIds((prev) =>
                            prev.includes(lec.id)
                              ? prev.filter((id) => id !== lec.id)
                              : [...prev, lec.id]
                          )
                        }
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                          active
                            ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)]/40 text-[var(--brand-primary)]'
                            : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {lec.titleBn || lec.title}
                      </button>
                    );
                  })}
                </div>
              )}

              {isLoadingPool ? (
                <div className="py-4 flex justify-center">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--brand-primary)]" />
                </div>
              ) : visiblePoolQuestions.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-2">
                  No ready questions in this chapter yet. Use Direct JSON Import above or add MCQs in a lecture.
                </p>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedQuestionIds(visiblePoolQuestions.map((q) => q.id))}
                      className="text-[var(--brand-primary)] font-semibold hover:underline cursor-pointer"
                    >
                      Select All ({visiblePoolQuestions.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedQuestionIds([])}
                      className="text-[var(--text-muted)] hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                    {visiblePoolQuestions.map((q, idx) => {
                      const checked = selectedQuestionIds.includes(q.id);
                      return (
                        <label
                          key={q.id}
                          className={`p-2 rounded-lg border text-xs flex items-start gap-2 cursor-pointer ${
                            checked
                              ? 'bg-[var(--brand-soft)]/50 border-[var(--brand-primary)]/40'
                              : 'bg-[var(--surface-primary)] border-[var(--border-color)]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedQuestionIds((prev) =>
                                prev.includes(q.id)
                                  ? prev.filter((id) => id !== q.id)
                                  : [...prev, q.id]
                              )
                            }
                            className="mt-0.5 rounded accent-[var(--brand-primary)]"
                          />
                          <span className="line-clamp-2 leading-snug text-[var(--text-heading)]">
                            {idx + 1}. {q.question}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-[var(--border-color)] flex flex-wrap items-center justify-end gap-2 shrink-0 bg-[var(--surface-primary)]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[var(--surface-secondary)] text-xs font-semibold cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSaveExam('draft')}
            className="px-4 py-2 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{editingExam ? 'Save Draft Changes' : 'Save Draft (4 Sets)'}</span>
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSaveExam('published')}
            className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rocket className="w-3.5 h-3.5" />}
            <span>Publish Exam</span>
          </button>
        </div>
      </div>
    </div>
  );
};
