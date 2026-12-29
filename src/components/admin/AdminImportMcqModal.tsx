import React, { useEffect, useMemo, useState } from 'react';
import { Chapter, ClassItem, Course, OmrSetCode, QuizQuestion, Subject } from '../../types';
import {
  getQuizQuestionsByChapter,
  getQuizQuestionsByLecture,
  importBatchQuizQuestions,
  replaceLectureQuizQuestions,
} from '../../lib/quizService';
import { extractLectureSlideLink } from '../../lib/quizAiService';
import {
  AI_CONVERTER_SUPPORTED_FORMATS,
  AI_QUESTION_CONVERTER_PROMPT,
  ConvertedQuestionPreviewItem,
  QuestionJsonParseResult,
  copyAiConversionPrompt,
  copyTextReliably,
  mapPreviewItemToQuizPayload,
  parseAndValidateQuestionJson,
  revalidatePreviewItems,
} from '../../lib/aiQuestionConverter';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  Edit3,
  FileCode,
  FileText,
  Layers,
  Loader2,
  RefreshCw,
  Replace,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

export interface AdminImportMcqModalProps {
  isOpen: boolean;
  onClose: () => void;
  course: Pick<Course, 'id' | 'title'> & Partial<Course>;
  subject: Pick<Subject, 'id' | 'title'> & Partial<Subject>;
  chapter: Pick<Chapter, 'id' | 'title'> & Partial<Chapter>;
  lecture?: ClassItem | null;
  currentUserEmail?: string;
  onImportSuccess: () => void;
}

const OPTION_KEYS: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];

export const AdminImportMcqModal: React.FC<AdminImportMcqModalProps> = ({
  isOpen,
  onClose,
  course,
  subject,
  chapter,
  lecture = null,
  currentUserEmail,
  onImportSuccess,
}) => {
  const lectures = useMemo(
    () => (Array.isArray(chapter?.lectures) && chapter.lectures.length > 0 ? chapter.lectures : chapter?.classes || []),
    [chapter]
  );

  // Target Lecture selection (locked if modal opened directly from a specific lecture)
  const [selectedLectureId, setSelectedLectureId] = useState<string>(lecture?.id || '');
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');

  // Step state
  const [modalStep, setModalStep] = useState<'upload' | 'preview' | 'importing' | 'summary'>('upload');
  const [inputMode, setInputMode] = useState<'paste' | 'file'>('paste');

  // AI Question Converter UI state
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);
  const [showPromptText, setShowPromptText] = useState<boolean>(false);
  const [copiedAllLinks, setCopiedAllLinks] = useState<boolean>(false);

  // Raw JSON & Parse state
  const [fileName, setFileName] = useState<string>('');
  const [jsonTextInput, setJsonTextInput] = useState<string>('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [isValidating, setIsValidating] = useState<boolean>(false);

  // Preview items & validation state
  const [existingDbQuestions, setExistingDbQuestions] = useState<QuizQuestion[]>([]);
  const [previewItems, setPreviewItems] = useState<ConvertedQuestionPreviewItem[]>([]);
  const [unreadableNotes, setUnreadableNotes] = useState<QuestionJsonParseResult['unreadableOrAmbiguous']>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'valid' | 'missing_answer' | 'duplicate' | 'invalid'>('all');
  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);

  // Summary state
  const [importSummary, setImportSummary] = useState<{
    totalProcessed: number;
    importedCount: number;
    replacedCount: number;
    draftMissingCount: number;
    skippedDuplicates: number;
    failedCount: number;
  }>({
    totalProcessed: 0,
    importedCount: 0,
    replacedCount: 0,
    draftMissingCount: 0,
    skippedDuplicates: 0,
    failedCount: 0,
  });

  useEffect(() => {
    if (isOpen) {
      setSelectedLectureId(lecture?.id || '');
      setImportMode('append');
    }
  }, [isOpen, lecture?.id]);

  const activeLecture = useMemo(
    () => lectures.find((l) => l.id === selectedLectureId) || lecture || null,
    [lectures, selectedLectureId, lecture]
  );

  const liveValidation = useMemo(() => {
    return revalidatePreviewItems(previewItems, existingDbQuestions);
  }, [previewItems, existingDbQuestions]);

  if (!isOpen) return null;

  const handleCopyPrompt = async () => {
    const ok = await copyAiConversionPrompt();
    if (ok) {
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2500);
    }
  };

  const handleCopyAllLinks = async () => {
    const validUrls = lectures
      .map((lec) => extractLectureSlideLink(lec))
      .filter((url): url is string => Boolean(url));
    if (validUrls.length === 0) return;
    const ok = await copyTextReliably(validUrls.join('\n'));
    if (ok) {
      setCopiedAllLinks(true);
      setTimeout(() => setCopiedAllLinks(false), 2500);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json') && !file.name.toLowerCase().endsWith('.txt')) {
      setParseError('অনুগ্রহ করে একটি বৈধ .json অথবা .txt JSON ফাইল আপলোড করুন।');
      return;
    }
    setFileName(file.name);
    setParseError(null);
    const reader = new FileReader();
    reader.onload = async (event) => {
      const text = String(event.target?.result || '');
      setJsonTextInput(text);
      await runValidationAndPreview(text, file.name);
    };
    reader.readAsText(file);
  };

  const runValidationAndPreview = async (rawText: string, sourceLabel?: string) => {
    setIsValidating(true);
    setParseError(null);
    try {
      const existing = activeLecture
        ? await getQuizQuestionsByLecture(course.id, subject.id, activeLecture.id)
        : await getQuizQuestionsByChapter(course.id, subject.id, chapter.id);

      setExistingDbQuestions(existing);
      const result = parseAndValidateQuestionJson(
        rawText,
        existing,
        sourceLabel ? 'json_import' : 'ai_question_converter'
      );

      if (result.syntaxError) {
        setParseError(result.syntaxError);
        return;
      }

      if (sourceLabel) setFileName(sourceLabel);
      else if (!fileName) setFileName('Pasted Converter JSON');

      setPreviewItems(result.items);
      setUnreadableNotes(result.unreadableOrAmbiguous);
      setStatusFilter('all');
      setEditingRowKey(null);
      setModalStep('preview');
    } catch (err: any) {
      setParseError(err?.message || 'JSON যাচাই করতে সমস্যা হয়েছে।');
    } finally {
      setIsValidating(false);
    }
  };

  const updatePreviewItem = (
    rowKey: string,
    updater: (prev: ConvertedQuestionPreviewItem) => ConvertedQuestionPreviewItem
  ) => {
    setPreviewItems((prev) => {
      const next = prev.map((item) => (item.rowKey === rowKey ? updater(item) : item));
      return revalidatePreviewItems(next, existingDbQuestions).items;
    });
  };

  const removePreviewItem = (rowKey: string) => {
    setPreviewItems((prev) => {
      const filtered = prev.filter((item) => item.rowKey !== rowKey);
      return revalidatePreviewItems(filtered, existingDbQuestions).items;
    });
  };

  const toggleItemSelected = (rowKey: string) => {
    setPreviewItems((prev) =>
      prev.map((item) => {
        if (item.rowKey !== rowKey) return item;
        if (item.status === 'invalid' || (item.status === 'duplicate' && item.duplicateSource === 'batch')) {
          return item;
        }
        return { ...item, selected: !item.selected };
      })
    );
  };

  const selectAllValid = () => {
    setPreviewItems((prev) =>
      prev.map((item) => ({
        ...item,
        selected: item.status === 'valid',
      }))
    );
  };

  const selectAllImportableIncludingMissing = () => {
    setPreviewItems((prev) =>
      prev.map((item) => ({
        ...item,
        selected: item.status === 'valid' || item.status === 'missing_answer',
      }))
    );
  };

  const executeImport = async (itemsToProcess: ConvertedQuestionPreviewItem[]) => {
    if (itemsToProcess.length === 0) return;
    setModalStep('importing');

    try {
      const targetChapterId = (chapter?.id || activeLecture?.chapterId || '').trim();
      const targetLectureId = activeLecture?.id ? activeLecture.id.trim() : '';

      const dbExisting =
        importMode === 'replace' && targetLectureId
          ? []
          : targetLectureId
          ? await getQuizQuestionsByLecture(course.id, subject.id, targetLectureId)
          : await getQuizQuestionsByChapter(course.id, subject.id, targetChapterId);

      const dbStemSet = new Set(dbExisting.map((q) => q.question.trim().toLowerCase()));
      const seenInBatch = new Set<string>();

      const payloads: Omit<QuizQuestion, 'id' | 'createdAt' | 'questionId'>[] = [];
      let skippedDuplicates = 0;
      let draftMissingCount = 0;

      for (const item of itemsToProcess) {
        if (item.status === 'invalid') continue;
        const normKey = item.question.trim().toLowerCase();
        if (!normKey || seenInBatch.has(normKey) || dbStemSet.has(normKey)) {
          skippedDuplicates++;
          continue;
        }
        seenInBatch.add(normKey);

        if (item.correctAnswer === null) {
          draftMissingCount++;
        }

        payloads.push(
          mapPreviewItemToQuizPayload(item, {
            courseId: course.id,
            subjectId: subject.id,
            chapterId: targetChapterId,
            lectureId: targetLectureId,
            createdBy: currentUserEmail || 'Admin',
            source: item.source || 'ai_question_converter',
          })
        );
      }

      if (importMode === 'replace' && targetLectureId) {
        const replaceRes = await replaceLectureQuizQuestions({
          lectureId: targetLectureId,
          questions: payloads,
        });
        setImportSummary({
          totalProcessed: itemsToProcess.length,
          importedCount: replaceRes.importedCount,
          replacedCount: replaceRes.deletedCount,
          draftMissingCount,
          skippedDuplicates,
          failedCount: replaceRes.failedCount,
        });
      } else {
        const batchRes = await importBatchQuizQuestions(payloads);
        setImportSummary({
          totalProcessed: itemsToProcess.length,
          importedCount: batchRes.importedCount,
          replacedCount: 0,
          draftMissingCount,
          skippedDuplicates,
          failedCount: batchRes.failedCount,
        });
      }

      setModalStep('summary');
    } catch (err) {
      console.error('[AdminImportMcqModal] Import error:', err);
      setImportSummary({
        totalProcessed: itemsToProcess.length,
        importedCount: 0,
        replacedCount: 0,
        draftMissingCount: 0,
        skippedDuplicates: 0,
        failedCount: itemsToProcess.length,
      });
      setModalStep('summary');
    }
  };

  const downloadSampleJson = () => {
    const sampleData = {
      questions: [
        {
          id: 'Q001',
          question: 'বিদ্যুৎ প্রবাহের এস.আই (SI) একক কোনটি?',
          options: {
            A: 'অ্যাম্পিয়ার (Ampere)',
            B: 'ভোল্ট (Volt)',
            C: 'ওহম (Ohm)',
            D: 'ওয়াট (Watt)',
          },
          correctAnswer: 'A',
          explanation: 'আন্তর্জাতিক পদ্ধতিতে (SI) বিদ্যুৎ প্রবাহের একক হলো অ্যাম্পিয়ার।',
        },
        {
          id: 'Q002',
          question: 'নিচের কোনটি পরিবাহী পদার্থ?',
          options: {
            A: 'কাঁচ',
            B: 'প্লাস্টিক',
            C: 'তামা',
            D: 'শুকনো কাঠ',
          },
          correctAnswer: null,
          explanation: '',
        },
      ],
    };

    const blob = new Blob([JSON.stringify(sampleData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nexora_ai_converter_sample.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const validatedItems = liveValidation.items;
  const summary = liveValidation.summary;
  const selectedImportableItems = validatedItems.filter(
    (item) => item.selected && (item.status === 'valid' || item.status === 'missing_answer')
  );
  const allValidItems = validatedItems.filter((item) => item.status === 'valid');

  const filteredPreviewItems = validatedItems.filter((item) => {
    if (statusFilter === 'all') return true;
    return item.status === statusFilter;
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-950/75 backdrop-blur-md overflow-hidden overscroll-none">
      <div className="relative w-full max-w-4xl max-h-[92dvh] bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-[var(--border-color)] flex items-center justify-between bg-[var(--surface-secondary)]/50 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1 mr-2">
            <div className="w-10 h-10 rounded-2xl bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/30 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm sm:text-base font-bold text-[var(--text-heading)] truncate">
                AI Question Converter & JSON Import
              </h3>
              <p className="text-[11px] sm:text-xs text-[var(--text-secondary)] truncate">
                {course.titleBn || course.title} → {subject.titleBn || subject.title} →{' '}
                {chapter?.titleBn || chapter?.title}
                {activeLecture ? ` → ${activeLecture.titleBn || activeLecture.title}` : ' (Chapter Level)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-heading)] hover:bg-[var(--surface-secondary)] transition-all cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto overscroll-contain space-y-5 flex-1">
          {modalStep === 'upload' && (
            <div className="space-y-5">
              {/* Target Lecture Assignment & Mode */}
              <div className="p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/40 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="space-y-1.5">
                  <label className="font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                    <span>Target Lecture (লেকচার অ্যাসাইনমেন্ট)</span>
                  </label>
                  <select
                    value={selectedLectureId}
                    onChange={(e) => {
                      setSelectedLectureId(e.target.value);
                      if (!e.target.value) setImportMode('append');
                    }}
                    disabled={Boolean(lecture?.id)}
                    className="w-full px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] font-semibold focus:outline-none disabled:opacity-75"
                  >
                    <option value="">পুরো অধ্যায় (All Chapter Pool — No specific lecture)</option>
                    {lectures.map((lec, idx) => (
                      <option key={lec.id} value={lec.id}>
                        #{lec.order || idx + 1} — {lec.titleBn || lec.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                    <Replace className="w-3.5 h-3.5 text-amber-500" />
                    <span>Import Mode</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setImportMode('append')}
                      className={`px-3 py-2 rounded-xl border font-bold text-xs cursor-pointer transition-all ${
                        importMode === 'append'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)]'
                      }`}
                    >
                      Add Questions
                    </button>
                    <button
                      type="button"
                      disabled={!activeLecture}
                      onClick={() => setImportMode('replace')}
                      title={activeLecture ? 'Replace existing questions in this lecture' : 'Select a lecture first'}
                      className={`px-3 py-2 rounded-xl border font-bold text-xs cursor-pointer transition-all disabled:opacity-45 disabled:cursor-not-allowed ${
                        importMode === 'replace'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)]'
                      }`}
                    >
                      Replace Lecture
                    </button>
                  </div>
                </div>

                {importMode === 'replace' && activeLecture && (
                  <div className="md:col-span-2 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-semibold flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      Replace Mode সক্রিয়: ইমপোর্ট করলে "{activeLecture.titleBn || activeLecture.title}" লেকচারের আগের প্রশ্নগুলো মুছে নতুন প্রশ্ন সেভ হবে (ভিডিও/স্লাইড/PDF অপরিবর্তিত থাকবে)।
                    </span>
                  </div>
                )}
              </div>

              {/* AI QUESTION CONVERTER SUBSECTION */}
              <div className="p-4 sm:p-5 rounded-2xl border border-indigo-500/30 bg-indigo-500/5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[10px] font-extrabold uppercase tracking-wider">
                        AI Question Converter
                      </span>
                      <span className="text-[11px] text-[var(--text-secondary)] font-medium">
                        Supported Sources: {AI_CONVERTER_SUPPORTED_FORMATS.join(' · ')}
                      </span>
                    </div>
                    <h4 className="text-sm font-bold text-[var(--text-heading)]">
                      প্রশ্নপত্র (TXT / Image / PDF / Scanned PDF) থেকে JSON তৈরি করুন
                    </h4>
                  </div>

                  <button
                    type="button"
                    onClick={handleCopyPrompt}
                    className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer shrink-0 active:scale-95 ${
                      copiedPrompt
                        ? 'bg-emerald-600 text-white'
                        : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                    }`}
                  >
                    {copiedPrompt ? (
                      <>
                        <Check className="w-4 h-4" />
                        <span>Prompt Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>Copy AI Conversion Prompt</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Explicit 6-Step External AI Workflow */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-[11px]">
                  {[
                    { step: 'STEP 1', text: 'উপরের "Copy AI Conversion Prompt" বাটনে ক্লিক করুন।' },
                    { step: 'STEP 2', text: 'আপনার পছন্দের AI অ্যাসিস্ট্যান্ট (ChatGPT, Gemini, Claude) ওপেন করুন।' },
                    { step: 'STEP 3', text: 'কপি করা প্রম্পট পেস্ট করে TXT, Image বা PDF প্রশ্নপত্র আপলোড করুন।' },
                    { step: 'STEP 4', text: 'AI কে সব প্রশ্ন Nexora JSON ফরম্যাটে রূপান্তর করতে বলুন এবং JSON কপি করুন।' },
                    { step: 'STEP 5', text: 'নিচের JSON এডিটরে পেস্ট করুন বা ফাইল আপলোড করে Validate করুন।' },
                    { step: 'STEP 6', text: 'Preview-তে প্রশ্ন এডিট বা Missing Answer ঠিক করে Import করুন।' },
                  ].map((s) => (
                    <div
                      key={s.step}
                      className="p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-start gap-2"
                    >
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 font-bold text-[10px] shrink-0">
                        {s.step}
                      </span>
                      <span className="text-[var(--text-secondary)] leading-snug">{s.text}</span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1">
                  <span className="text-[var(--text-muted)]">
                    নোট: ফাইল কনভার্সন আপনার এক্সটার্নাল AI অ্যাসিস্ট্যান্টে সম্পন্ন হবে; Nexora পেস্ট করা JSON যাচাই ও সেভ করে।
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowPromptText((v) => !v)}
                    className="text-indigo-600 dark:text-indigo-400 font-bold flex items-center gap-1 hover:underline cursor-pointer"
                  >
                    <span>{showPromptText ? 'Hide Prompt' : 'View Prompt'}</span>
                    {showPromptText ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {showPromptText && (
                  <pre className="p-3 rounded-xl bg-slate-950 text-slate-200 font-mono text-[11px] max-h-48 overflow-y-auto whitespace-pre-wrap border border-slate-800">
                    {AI_QUESTION_CONVERTER_PROMPT}
                  </pre>
                )}
              </div>

              {/* Dual JSON Input Mode Tabs (Paste JSON vs Upload .json) */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-xl p-1 bg-[var(--surface-secondary)] border border-[var(--border-color)]">
                    <button
                      type="button"
                      onClick={() => setInputMode('paste')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                        inputMode === 'paste'
                          ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      <span>Paste JSON Editor</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInputMode('file')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                        inputMode === 'file'
                          ? 'bg-[var(--brand-primary)] text-white shadow-xs'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload .json File</span>
                    </button>
                  </div>

                  <button
                    onClick={downloadSampleJson}
                    type="button"
                    className="text-xs text-blue-600 dark:text-blue-400 font-bold hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Sample JSON</span>
                  </button>
                </div>

                {inputMode === 'paste' ? (
                  <div className="space-y-2.5">
                    <textarea
                      rows={8}
                      value={jsonTextInput}
                      onChange={(e) => {
                        setJsonTextInput(e.target.value);
                        if (parseError) setParseError(null);
                      }}
                      placeholder={`এখানে AI থেকে পাওয়া JSON পেস্ট করুন...\n{\n  "questions": [\n    {\n      "id": "Q001",\n      "question": "...",\n      "options": { "A": "...", "B": "...", "C": "...", "D": "..." },\n      "correctAnswer": "A",\n      "explanation": ""\n    }\n  ]\n}`}
                      className="w-full p-3.5 rounded-2xl bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-primary)] font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/40"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setJsonTextInput('');
                          setParseError(null);
                        }}
                        disabled={!jsonTextInput}
                        className="px-3 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] cursor-pointer disabled:opacity-40"
                      >
                        Clear Editor
                      </button>

                      <button
                        type="button"
                        disabled={!jsonTextInput.trim() || isValidating}
                        onClick={() => runValidationAndPreview(jsonTextInput)}
                        className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-sm"
                      >
                        {isValidating ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4" />
                        )}
                        <span>Validate & Preview Questions</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <label className="border-2 border-dashed border-[var(--border-color)] hover:border-blue-500/50 rounded-3xl p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-all bg-[var(--surface-secondary)]/30 hover:bg-blue-500/5 group">
                    <input
                      type="file"
                      accept=".json,.txt,application/json,text/plain"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                    <div className="w-12 h-12 rounded-2xl bg-blue-500/10 text-blue-500 flex items-center justify-center group-hover:scale-105 transition-transform mb-3">
                      <FileCode className="w-6 h-6" />
                    </div>
                    <h4 className="text-sm font-bold text-[var(--text-heading)]">
                      JSON ফাইল সিলেক্ট বা ড্রাগ এন্ড ড্রপ করুন
                    </h4>
                    <p className="text-xs text-[var(--text-secondary)] mt-1">
                      .json ফরম্যাটের প্রশ্ন ব্যাংক আপলোড করুন ({`{ "questions": [...] }`})
                    </p>
                    <span className="mt-4 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold shadow-xs">
                      Choose JSON File
                    </span>
                  </label>
                )}
              </div>

              {parseError && (
                <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">JSON Validation Error</div>
                    <div className="mt-0.5">{parseError}</div>
                  </div>
                </div>
              )}

              {/* Preserved Lecture Slide Links Reference */}
              {lectures.length > 0 && (
                <div className="p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/30 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-heading)]">
                      <BookOpen className="w-4 h-4 text-purple-500" />
                      <span>Lecture Slide Links ({lectures.length})</span>
                    </div>
                    <button
                      onClick={handleCopyAllLinks}
                      type="button"
                      className="px-3 py-1 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      {copiedAllLinks ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedAllLinks ? 'Copied!' : 'Copy All Slide Links'}</span>
                    </button>
                  </div>
                  <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                    {lectures.map((lec, idx) => {
                      const slideUrl = extractLectureSlideLink(lec);
                      return (
                        <div
                          key={lec.id || idx}
                          className="px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="font-semibold text-[var(--text-heading)] truncate">
                            #{lec.order || idx + 1} {lec.titleBn || lec.title}
                          </span>
                          {slideUrl ? (
                            <a
                              href={slideUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 dark:text-blue-400 font-mono truncate max-w-[200px] hover:underline"
                            >
                              {slideUrl}
                            </a>
                          ) : (
                            <span className="text-[var(--text-muted)] italic">No slide link</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: VALIDATION SUMMARY & EDITABLE QUESTION PREVIEW */}
          {modalStep === 'preview' && (
            <div className="space-y-4">
              {/* Top Back / File Info */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-2xl bg-[var(--surface-secondary)]/60 border border-[var(--border-color)] text-xs">
                <div>
                  <div className="font-bold text-[var(--text-heading)]">
                    Preview & Validation: {fileName || 'Converter Output'}
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    Target: {activeLecture ? `Lecture "${activeLecture.titleBn || activeLecture.title}" (${importMode === 'replace' ? 'Replace Mode' : 'Append Mode'})` : `Chapter "${chapter.titleBn || chapter.title}"`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalStep('upload')}
                  className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>JSON পরিবর্তন করুন</span>
                </button>
              </div>

              {/* 5 Validation Metrics Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className={`p-3 rounded-2xl border cursor-pointer transition-all ${
                    statusFilter === 'all'
                      ? 'bg-blue-500/15 border-blue-500/40'
                      : 'bg-[var(--surface-secondary)]/40 border-[var(--border-color)]'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-[var(--text-secondary)]">Total</div>
                  <div className="text-lg font-black text-[var(--text-heading)] tabular-nums">{summary.total}</div>
                </button>

                <button
                  type="button"
                  onClick={() => setStatusFilter('valid')}
                  className={`p-3 rounded-2xl border cursor-pointer transition-all ${
                    statusFilter === 'valid'
                      ? 'bg-emerald-500/15 border-emerald-500/40'
                      : 'bg-emerald-500/5 border-emerald-500/20'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">Valid</div>
                  <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 tabular-nums">{summary.valid}</div>
                </button>

                <button
                  type="button"
                  onClick={() => setStatusFilter('missing_answer')}
                  className={`p-3 rounded-2xl border cursor-pointer transition-all ${
                    statusFilter === 'missing_answer'
                      ? 'bg-amber-500/15 border-amber-500/40'
                      : 'bg-amber-500/5 border-amber-500/20'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">Missing Ans</div>
                  <div className="text-lg font-black text-amber-600 dark:text-amber-400 tabular-nums">{summary.missingAnswers}</div>
                </button>

                <button
                  type="button"
                  onClick={() => setStatusFilter('duplicate')}
                  className={`p-3 rounded-2xl border cursor-pointer transition-all ${
                    statusFilter === 'duplicate'
                      ? 'bg-purple-500/15 border-purple-500/40'
                      : 'bg-purple-500/5 border-purple-500/20'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-purple-600 dark:text-purple-400">Duplicate</div>
                  <div className="text-lg font-black text-purple-600 dark:text-purple-400 tabular-nums">{summary.duplicate}</div>
                </button>

                <button
                  type="button"
                  onClick={() => setStatusFilter('invalid')}
                  className={`p-3 rounded-2xl border cursor-pointer transition-all col-span-2 sm:col-span-1 ${
                    statusFilter === 'invalid'
                      ? 'bg-rose-500/15 border-rose-500/40'
                      : 'bg-rose-500/5 border-rose-500/20'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">Invalid</div>
                  <div className="text-lg font-black text-rose-600 dark:text-rose-400 tabular-nums">{summary.invalid}</div>
                </button>
              </div>

              {/* Unreadable/Ambiguous AI Notes */}
              {unreadableNotes.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>AI Reported {unreadableNotes.length} Unreadable / Ambiguous Item(s)</span>
                  </div>
                  <ul className="list-disc list-inside space-y-0.5 text-[11px]">
                    {unreadableNotes.map((note, idx) => (
                      <li key={idx}>
                        <strong>{note.reference}:</strong> {note.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Selection Helpers Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={selectAllValid}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-500/30 cursor-pointer"
                  >
                    Select All Valid ({summary.valid})
                  </button>
                  {summary.missingAnswers > 0 && (
                    <button
                      type="button"
                      onClick={selectAllImportableIncludingMissing}
                      className="px-3 py-1.5 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 font-bold border border-amber-500/30 cursor-pointer"
                    >
                      Include Missing-Answer Drafts ({summary.valid + summary.missingAnswers})
                    </button>
                  )}
                </div>
                <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                  Selected: {selectedImportableItems.length} / {summary.total}
                </span>
              </div>

              {/* Editable Question Cards */}
              <div className="space-y-3 max-h-[46vh] overflow-y-auto pr-1">
                {filteredPreviewItems.map((item) => {
                  const isEditing = editingRowKey === item.rowKey;
                  const canSelect =
                    item.status === 'valid' ||
                    item.status === 'missing_answer' ||
                    (item.status === 'duplicate' && item.duplicateSource === 'database');

                  const badgeClass =
                    item.status === 'valid'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                      : item.status === 'missing_answer'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                      : item.status === 'duplicate'
                      ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';

                  const badgeLabel =
                    item.status === 'valid'
                      ? 'Valid'
                      : item.status === 'missing_answer'
                      ? 'Missing Answer (null)'
                      : item.status === 'duplicate'
                      ? item.duplicateSource === 'database'
                        ? 'Duplicate in DB'
                        : 'Duplicate in JSON'
                      : 'Invalid';

                  return (
                    <div
                      key={item.rowKey}
                      className="p-4 rounded-2xl bg-[var(--surface-secondary)]/35 border border-[var(--border-color)] space-y-3 text-xs"
                    >
                      {/* Row Top Bar */}
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            disabled={!canSelect}
                            onChange={() => toggleItemSelected(item.rowKey)}
                            className="w-4 h-4 mt-1 rounded border-[var(--border-color)] text-blue-600 cursor-pointer disabled:opacity-40"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded-md bg-[var(--surface-primary)] border border-[var(--border-color)] font-mono text-[11px] font-bold">
                                #{item.rawIndex} · {item.externalId || 'NO_ID'}
                              </span>
                              <span className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${badgeClass}`}>
                                {badgeLabel}
                              </span>
                            </div>
                            {!isEditing && (
                              <p className="font-bold text-[var(--text-heading)] leading-snug break-words">
                                {item.question || <span className="text-rose-500 italic">(Empty question)</span>}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setEditingRowKey(isEditing ? null : item.rowKey)}
                            className="px-2.5 py-1.5 rounded-lg bg-[var(--surface-primary)] hover:bg-blue-500/10 text-[var(--text-secondary)] hover:text-blue-600 border border-[var(--border-color)] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>{isEditing ? 'Done' : 'Edit'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => removePreviewItem(item.rowKey)}
                            className="p-1.5 rounded-lg bg-[var(--surface-primary)] hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-600 border border-[var(--border-color)] cursor-pointer"
                            title="Remove from preview"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Errors & Warnings */}
                      {(item.errors.length > 0 || item.warnings.length > 0) && (
                        <div className="pl-6 space-y-1 text-[11px]">
                          {item.errors.map((err, i) => (
                            <div key={i} className="text-rose-600 dark:text-rose-400 font-semibold">
                              • {err}
                            </div>
                          ))}
                          {item.warnings.map((w, i) => (
                            <div key={i} className="text-amber-600 dark:text-amber-400 font-medium">
                              • {w}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Inline Editor vs Read-Only Options */}
                      {isEditing ? (
                        <div className="pl-6 space-y-3 pt-2 border-t border-[var(--border-color)]">
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                            <div className="space-y-1">
                              <label className="text-[11px] font-bold text-[var(--text-secondary)]">Question ID</label>
                              <input
                                type="text"
                                value={item.externalId}
                                onChange={(e) =>
                                  updatePreviewItem(item.rowKey, (prev) => ({ ...prev, externalId: e.target.value }))
                                }
                                className="w-full px-2.5 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] font-mono text-xs"
                              />
                            </div>
                            <div className="sm:col-span-3 space-y-1">
                              <label className="text-[11px] font-bold text-[var(--text-secondary)]">Question Text</label>
                              <input
                                type="text"
                                value={item.question}
                                onChange={(e) =>
                                  updatePreviewItem(item.rowKey, (prev) => ({ ...prev, question: e.target.value }))
                                }
                                className="w-full px-2.5 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {OPTION_KEYS.map((key) => (
                              <div key={key} className="flex items-center gap-1.5">
                                <span className="w-6 h-6 rounded-lg bg-[var(--surface-primary)] border border-[var(--border-color)] font-bold text-[11px] flex items-center justify-center shrink-0">
                                  {key}
                                </span>
                                <input
                                  type="text"
                                  value={item.options[key]}
                                  onChange={(e) =>
                                    updatePreviewItem(item.rowKey, (prev) => ({
                                      ...prev,
                                      options: { ...prev.options, [key]: e.target.value },
                                    }))
                                  }
                                  placeholder={`Option ${key}`}
                                  className="flex-1 px-2.5 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs"
                                />
                              </div>
                            ))}
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <label className="text-[11px] font-bold text-[var(--text-secondary)]">Correct Answer</label>
                              <div className="grid grid-cols-5 gap-1">
                                {([...OPTION_KEYS, null] as const).map((choice) => (
                                  <button
                                    key={choice || 'null'}
                                    type="button"
                                    onClick={() =>
                                      updatePreviewItem(item.rowKey, (prev) => ({
                                        ...prev,
                                        correctAnswer: choice,
                                        errors: prev.errors.filter((e) => !e.includes('correctAnswer')),
                                      }))
                                    }
                                    className={`py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                                      item.correctAnswer === choice
                                        ? choice === null
                                          ? 'bg-amber-600 text-white border-amber-600'
                                          : 'bg-emerald-600 text-white border-emerald-600'
                                        : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)]'
                                    }`}
                                  >
                                    {choice || 'null'}
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div className="space-y-1">
                              <label className="text-[11px] font-bold text-[var(--text-secondary)]">Explanation (Optional)</label>
                              <input
                                type="text"
                                value={item.explanation}
                                onChange={(e) =>
                                  updatePreviewItem(item.rowKey, (prev) => ({ ...prev, explanation: e.target.value }))
                                }
                                placeholder="ব্যাখ্যা (ঐচ্ছিক)..."
                                className="w-full px-2.5 py-1.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs"
                              />
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="pl-6 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            {OPTION_KEYS.map((key) => {
                              const isCorrect = item.correctAnswer === key;
                              return (
                                <div
                                  key={key}
                                  className={`px-2.5 py-1.5 rounded-xl border text-[11px] flex items-center justify-between gap-2 ${
                                    isCorrect
                                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-bold'
                                      : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-primary)]'
                                  }`}
                                >
                                  <span className="truncate">
                                    <strong>{key}.</strong> {item.options[key] || <em className="text-rose-500">Empty</em>}
                                  </span>
                                  {isCorrect && <Check className="w-3.5 h-3.5 shrink-0 text-emerald-500" />}
                                </div>
                              );
                            })}
                          </div>
                          {item.explanation && (
                            <div className="text-[11px] text-[var(--text-secondary)] bg-[var(--surface-primary)] px-2.5 py-1.5 rounded-xl border border-[var(--border-color)]">
                              <strong>Explanation:</strong> {item.explanation}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 3: IMPORTING */}
          {modalStep === 'importing' && (
            <div className="py-14 text-center space-y-3">
              <Loader2 className="w-10 h-10 animate-spin text-blue-600 mx-auto" />
              <h4 className="text-sm font-bold text-[var(--text-heading)]">
                প্রশ্নগুলো ডাটাবেজে সংরক্ষণ করা হচ্ছে...
              </h4>
              <p className="text-xs text-[var(--text-secondary)]">
                {importMode === 'replace' && activeLecture
                  ? `লেকচার "${activeLecture.titleBn || activeLecture.title}" এর প্রশ্ন Replace করা হচ্ছে...`
                  : 'ডুপ্লিকেট চেক করে প্রশ্ন সেভ করা হচ্ছে...'}
              </p>
            </div>
          )}

          {/* STEP 4: SUMMARY */}
          {modalStep === 'summary' && (
            <div className="space-y-4 py-2 text-center">
              <div className="w-14 h-14 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[var(--text-heading)]">Import Completed</h3>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {activeLecture
                    ? `Lecture "${activeLecture.titleBn || activeLecture.title}" updated.`
                    : `Chapter "${chapter.titleBn || chapter.title}" updated.`}
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
                  <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">Imported</div>
                  <div className="text-xl font-black text-emerald-600 dark:text-emerald-400">{importSummary.importedCount}</div>
                </div>
                <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20">
                  <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">Draft (No Ans)</div>
                  <div className="text-xl font-black text-amber-600 dark:text-amber-400">{importSummary.draftMissingCount}</div>
                </div>
                <div className="p-3 rounded-2xl bg-purple-500/10 border border-purple-500/20">
                  <div className="text-[11px] font-semibold text-purple-600 dark:text-purple-400">Skipped Dups</div>
                  <div className="text-xl font-black text-purple-600 dark:text-purple-400">{importSummary.skippedDuplicates}</div>
                </div>
                <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20">
                  <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">Failed</div>
                  <div className="text-xl font-black text-rose-600 dark:text-rose-400">{importSummary.failedCount}</div>
                </div>
              </div>
              {importSummary.replacedCount > 0 && (
                <p className="text-xs text-[var(--text-secondary)]">
                  আগের {importSummary.replacedCount} টি প্রশ্ন প্রতিস্থাপন (Replace) করা হয়েছে।
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 border-t border-[var(--border-color)] bg-[var(--surface-secondary)]/30 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={modalStep === 'importing'}
            className="px-4 py-2 rounded-xl border border-[var(--border-color)] text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {modalStep === 'summary' ? 'Close' : 'Cancel'}
          </button>

          {modalStep === 'preview' && (
            <div className="flex flex-wrap items-center gap-2">
              {allValidItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => executeImport(allValidItems)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Import All Valid ({allValidItems.length})</span>
                </button>
              )}

              <button
                type="button"
                disabled={selectedImportableItems.length === 0}
                onClick={() => executeImport(selectedImportableItems)}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                <Upload className="w-4 h-4" />
                <span>Import Selected ({selectedImportableItems.length})</span>
              </button>
            </div>
          )}

          {modalStep === 'summary' && (
            <button
              type="button"
              onClick={() => {
                onImportSuccess();
                onClose();
              }}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Check className="w-4 h-4" />
              <span>Done & Refresh</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
