import React, { useState } from 'react';
import { Course, Subject, Chapter, ClassItem, QuizQuestion } from '../../types';
import { getQuizQuestionsByLecture, getQuizQuestionsByChapter, importBatchQuizQuestions } from '../../lib/quizService';
import { extractLectureSlideLink } from '../../lib/quizAiService';
import {
  Upload,
  FileCode,
  CheckCircle2,
  AlertCircle,
  X,
  Loader2,
  FileText,
  Download,
  HelpCircle,
  Sparkles,
  Check,
  RefreshCw,
  Info,
  BookOpen,
  Copy,
  ExternalLink,
} from 'lucide-react';

export interface AdminImportMcqModalProps {
  isOpen: boolean;
  onClose: () => void;
  course: Course;
  subject: Subject;
  chapter: Chapter;
  lecture?: ClassItem | null;
  currentUserEmail?: string;
  onImportSuccess: () => void;
}

interface ParsedMcqItem {
  rawIndex: number;
  question: string;
  options: [string, string, string, string];
  correctAnswer: number; // 0..3
  explanation: string;
  source?: string;
}

interface ValidationIssue {
  rawIndex: number;
  reason: string;
}

export const AdminImportMcqModal: React.FC<AdminImportMcqModalProps> = ({
  isOpen,
  onClose,
  course,
  subject,
  chapter,
  lecture,
  currentUserEmail,
  onImportSuccess,
}) => {
  // Modal Step States: 'upload' | 'preview' | 'importing' | 'summary'
  const [modalStep, setModalStep] = useState<'upload' | 'preview' | 'importing' | 'summary'>('upload');

  // File & Raw JSON State
  const [fileName, setFileName] = useState<string>('');
  const [parseError, setParseError] = useState<string | null>(null);

  // Parsed Items & Validation
  const [validQuestions, setValidQuestions] = useState<ParsedMcqItem[]>([]);
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([]);

  // Summary Results State
  const [importSummary, setImportSummary] = useState<{
    totalInJson: number;
    importedCount: number;
    skippedDuplicates: number;
    failedCount: number;
  }>({ totalInJson: 0, importedCount: 0, skippedDuplicates: 0, failedCount: 0 });

  const [copiedAll, setCopiedAll] = useState<boolean>(false);

  if (!isOpen) return null;

  const lectures = chapter?.lectures || chapter?.classes || [];

  const handleCopyAllLinks = () => {
    const validUrls = lectures
      .map((lec) => extractLectureSlideLink(lec))
      .filter((url): url is string => Boolean(url));

    if (validUrls.length === 0) {
      alert('কোনো স্লাইড লিংক পাওয়া যায়নি।');
      return;
    }

    const textToCopy = validUrls.join('\n');
    navigator.clipboard.writeText(textToCopy).then(() => {
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2500);
    }).catch((err) => {
      console.error('Failed to copy links:', err);
    });
  };

  // Handle Drag & Drop / File Selection
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  const processFile = (file: File) => {
    if (!file.name.endsWith('.json')) {
      setParseError('অনুগ্রহ করে একটি বৈধ .json ফাইল আপলোড করুন।');
      return;
    }

    setFileName(file.name);
    setParseError(null);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        if (!text) {
          setParseError('আপলোড করা ফাইলটি খালি।');
          return;
        }
        parseAndValidateJson(text);
      } catch (err: any) {
        setParseError(`JSON ফাইল রিড করতে সমস্যা হয়েছে: ${err?.message || 'Invalid format'}`);
      }
    };
    reader.readAsText(file);
  };

  // Robust JSON Parsing & Validation
  const parseAndValidateJson = (jsonText: string) => {
    let parsed: any;
    try {
      parsed = JSON.parse(jsonText);
    } catch (e: any) {
      setParseError('JSON সিনট্যাক্স ভুল রয়েছে। অনুগ্রহ করে ফাইলের ফরম্যাট ফরম্যাট চ্যাক করুন।');
      return;
    }

    let rawList: any[] = [];
    if (Array.isArray(parsed)) {
      rawList = parsed;
    } else if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed.questions)) rawList = parsed.questions;
      else if (Array.isArray(parsed.data)) rawList = parsed.data;
      else if (Array.isArray(parsed.mcqs)) rawList = parsed.mcqs;
      else if (Array.isArray(parsed.items)) rawList = parsed.items;
    }

    if (rawList.length === 0) {
      setParseError('JSON ফাইলের ভেতরে কোনো প্রশ্ন পাওয়া যায়নি (questions array missing or empty)।');
      return;
    }

    const validItems: ParsedMcqItem[] = [];
    const issues: ValidationIssue[] = [];

    rawList.forEach((item, index) => {
      const idx = index + 1;
      if (!item || typeof item !== 'object') {
        issues.push({ rawIndex: idx, reason: 'প্রশ্ন অবজেক্ট স্ট্রাকচার সঠিক নয়।' });
        return;
      }

      // 1. Question Text
      const qText = item.question || item.title || item.prompt;
      if (!qText || typeof qText !== 'string' || !qText.trim()) {
        issues.push({ rawIndex: idx, reason: 'প্রশ্ন টেক্সট পাওয়া যায়নি।' });
        return;
      }

      // 2. Options Normalization (Object or Array)
      let optsArray: string[] = [];
      if (Array.isArray(item.options)) {
        optsArray = item.options.map((o: any) => String(o || '').trim());
      } else if (item.options && typeof item.options === 'object') {
        const oObj = item.options;
        // Check for A, B, C, D
        if ('A' in oObj || 'a' in oObj) {
          optsArray = [
            String(oObj.A || oObj.a || '').trim(),
            String(oObj.B || oObj.b || '').trim(),
            String(oObj.C || oObj.c || '').trim(),
            String(oObj.D || oObj.d || '').trim(),
          ];
        } else if ('0' in oObj || 0 in oObj) {
          optsArray = [
            String(oObj[0] || oObj['0'] || '').trim(),
            String(oObj[1] || oObj['1'] || '').trim(),
            String(oObj[2] || oObj['2'] || '').trim(),
            String(oObj[3] || oObj['3'] || '').trim(),
          ];
        } else {
          optsArray = Object.values(oObj).map((v) => String(v || '').trim());
        }
      }

      if (optsArray.length !== 4 || optsArray.some((opt) => !opt)) {
        issues.push({
          rawIndex: idx,
          reason: `অবশ্যই ৪টি অপশন থাকতে হবে (A, B, C, D)। পাওয়া গেছে ${optsArray.length}টি অপশন।`,
        });
        return;
      }

      // 3. Correct Answer Mapping (A/B/C/D, 0/1/2/3, or text match)
      let correctIdx = -1;
      const rawAns = item.correctAnswer ?? item.answer ?? item.correct;

      if (typeof rawAns === 'number' && rawAns >= 0 && rawAns <= 3) {
        correctIdx = rawAns;
      } else if (typeof rawAns === 'string') {
        const trimmedAns = rawAns.trim();
        const upperAns = trimmedAns.toUpperCase();

        if (upperAns === 'A' || upperAns === '0') correctIdx = 0;
        else if (upperAns === 'B' || upperAns === '1') correctIdx = 1;
        else if (upperAns === 'C' || upperAns === '2') correctIdx = 2;
        else if (upperAns === 'D' || upperAns === '3') correctIdx = 3;
        else {
          // Check if string matches option text
          const foundIdx = optsArray.findIndex((o) => o.toLowerCase() === trimmedAns.toLowerCase());
          if (foundIdx >= 0) correctIdx = foundIdx;
        }
      }

      if (correctIdx < 0 || correctIdx > 3) {
        issues.push({
          rawIndex: idx,
          reason: `সঠিক উত্তর (correctAnswer) সঠিক নয় ("A", "B", "C", "D" অথবা index 0..3 হতে হবে)।`,
        });
        return;
      }

      // 4. Explanation
      const expText = item.explanation || item.solution || item.exp || 'সঠিক উত্তর চিহ্নিত করা হয়েছে।';

      validItems.push({
        rawIndex: idx,
        question: qText.trim(),
        options: [optsArray[0], optsArray[1], optsArray[2], optsArray[3]],
        correctAnswer: correctIdx,
        explanation: String(expText).trim(),
        source: item.source || 'json_import',
      });
    });

    setValidQuestions(validItems);
    setValidationIssues(issues);

    if (validItems.length === 0) {
      setParseError('ফাইলের কোনো প্রশ্নই সঠিক ফরম্যাটে নেই। ত্রুটিসমূহ চেক করুন।');
    } else {
      setModalStep('preview');
    }
  };

  // Sample JSON Downloader Helper
  const downloadSampleJson = () => {
    const sampleData = {
      questions: [
        {
          questionId: "q001",
          question: "বিদ্যুৎ প্রবাহের এস.আই (SI) একক কি?",
          options: {
            A: "অ্যাম্পিয়ার (Ampere)",
            B: "ভোল্ট (Volt)",
            C: "ওহম (Ohm)",
            D: "ওয়াট (Watt)"
          },
          correctAnswer: "A",
          explanation: "বিদ্যুৎ প্রবাহের আন্তর্জাতিক SI একক হলো অ্যাম্পিয়ার (Ampere)।",
          source: "Physics Lecture Slide"
        },
        {
          questionId: "q002",
          question: "নিচের কোনটি পরিবাহী পদার্থ (Conductor)?",
          options: {
            A: "কাঁচ",
            B: "প্লাস্টিক",
            C: "তামা",
            D: "কাঠ"
          },
          correctAnswer: "C",
          explanation: "তামা (Copper) একটি উৎকৃষ্ট বিদ্যুৎ পরিবাহী ধাতু।",
          source: "Physics Lecture Slide"
        }
      ],
      totalQuestions: 2
    };

    const blob = new Blob([JSON.stringify(sampleData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexora_sample_mcq_bank.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Confirm Import Execution with Duplicate Protection
  const handleConfirmImport = async () => {
    if (validQuestions.length === 0) return;
    setModalStep('importing');

    try {
      // 1. Fetch existing questions for selected chapter/lecture from Firestore for duplicate protection
      let existingInDb: QuizQuestion[] = [];
      const targetPrefix = lecture ? lecture.id : chapter.id;

      if (lecture) {
        existingInDb = await getQuizQuestionsByLecture(course.id, subject.id, lecture.id);
      } else {
        existingInDb = await getQuizQuestionsByChapter(course.id, subject.id, chapter.id);
      }
      
      const existingTextSet = new Set<string>(
        existingInDb.map((q) => `${targetPrefix}_${q.question.trim().toLowerCase()}`)
      );

      const itemsToImport: Omit<QuizQuestion, 'id' | 'createdAt' | 'questionId'>[] = [];
      let skippedDuplicates = 0;
      const fileSeenSet = new Set<string>();

      // 2. Filter duplicate questions (by normalized prefix + question text)
      for (const item of validQuestions) {
        const normKey = `${targetPrefix}_${item.question.trim().toLowerCase()}`;

        if (existingTextSet.has(normKey) || fileSeenSet.has(normKey)) {
          skippedDuplicates++;
          continue;
        }

        fileSeenSet.add(normKey);

        itemsToImport.push({
          courseId: course.id.trim(),
          subjectId: subject.id.trim(),
          chapterId: (chapter?.id || lecture?.chapterId || '').trim(),
          lectureId: lecture?.id ? lecture.id.trim() : '',
          question: item.question,
          options: item.options,
          correctAnswer: item.correctAnswer,
          explanation: item.explanation,
          status: 'active',
          isActive: true,
          createdBy: currentUserEmail || 'Admin JSON Import',
          source: item.source || 'json_import',
        });
      }

      // 3. Batch import non-duplicate questions
      const importRes = await importBatchQuizQuestions(itemsToImport);

      setImportSummary({
        totalInJson: validQuestions.length,
        importedCount: importRes.importedCount,
        skippedDuplicates,
        failedCount: importRes.failedCount,
      });

      setModalStep('summary');
    } catch (err: any) {
      console.error('[AdminImportMcqModal] Import fatal error:', err);
      setImportSummary({
        totalInJson: validQuestions.length,
        importedCount: 0,
        skippedDuplicates: 0,
        failedCount: validQuestions.length,
      });
      setModalStep('summary');
    }
  };

  const optionLabels = ['A', 'B', 'C', 'D'];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-950/70 backdrop-blur-md overflow-y-auto touch-scroll animate-fade-in">
      <div className="relative w-full max-w-3xl max-h-[calc(100dvh-1rem)] sm:max-h-[90vh] bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        
        {/* Modal Header */}
        <div className="p-4 sm:p-6 border-b border-[var(--border-color)] flex items-center justify-between bg-[var(--surface-secondary)]/50 shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1 mr-2">
            <div className="w-10 h-10 rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Upload className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm sm:text-base font-bold text-[var(--text-heading)] truncate">
                Import MCQ JSON
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
                {course.title} → {subject.title} → {chapter?.titleBn || chapter?.title}{lecture ? ` → ${lecture.title}` : ''}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-heading)] hover:bg-[var(--surface-secondary)] transition-all cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">

          {/* STEP 1: FILE UPLOAD STATE */}
          {modalStep === 'upload' && (
            <div className="space-y-5">
              {/* Lecture Slide Links Section */}
              <div className="p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                      <BookOpen className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-[var(--text-heading)]">
                        Lecture Slide Links
                      </h4>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        অধ্যায়ের সকল লেকচারের স্লাইড লিংক ({lectures.length}টি লেকচার)
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={handleCopyAllLinks}
                    type="button"
                    className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer active:scale-95"
                  >
                    {copiedAll ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-white" />
                        <span>All slide links copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy All Links</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Scrollable Box for Lecture Slide Links */}
                <div className="max-h-48 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                  {lectures.length === 0 ? (
                    <div className="p-4 text-center text-xs text-[var(--text-secondary)]">
                      এই অধ্যায়ে কোনো লেকচার নেই।
                    </div>
                  ) : (
                    lectures.map((lec, idx) => {
                      const slideUrl = extractLectureSlideLink(lec);
                      const lecTitle = lec.title || `Lecture ${idx + 1}`;
                      const lecOrder = lec.order || idx + 1;

                      return (
                        <div
                          key={lec.id || idx}
                          className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-5 h-5 rounded-md bg-[var(--surface-secondary)] text-[var(--text-secondary)] font-mono font-bold text-[10px] flex items-center justify-center shrink-0">
                              {lecOrder}
                            </span>
                            <span className="font-semibold text-[var(--text-heading)] truncate" title={lecTitle}>
                              {lecTitle}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {slideUrl ? (
                              <div className="flex items-center gap-1.5 min-w-0">
                                <a
                                  href={slideUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-mono text-[11px] text-blue-600 dark:text-blue-400 hover:underline truncate max-w-[140px] min-[380px]:max-w-[180px] sm:max-w-[260px]"
                                  title={slideUrl}
                                >
                                  {slideUrl}
                                </a>
                                <button
                                  onClick={() => {
                                    navigator.clipboard.writeText(slideUrl);
                                  }}
                                  type="button"
                                  className="p-1 rounded-lg hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-heading)] cursor-pointer"
                                  title="Copy URL"
                                >
                                  <Copy className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium italic bg-amber-500/10 px-2 py-0.5 rounded-md">
                                No slide link available
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-xs text-blue-700 dark:text-blue-300 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <Info className="w-4 h-4 text-blue-500 shrink-0" />
                  <span>অ্যাডমিন কুইজ সোর্স অফ ট্রুথ (Source of Truth)</span>
                </div>
                <p>
                  সিলেক্ট করা অধ্যায় (<strong>{chapter?.titleBn || chapter?.title}</strong>{lecture ? ` - ${lecture.title}` : ''}) হবে সকল প্রশ্নের মূল অধ্যায়। JSON ফাইলের ভেতরের courseId/chapterId থেকে বেশি প্রাধান্য পাবে বর্তমান সিলেক্টেড এডমিন সেশন।
                </p>
              </div>

              {/* Upload Drop Zone */}
              <label className="border-2 border-dashed border-[var(--border-color)] hover:border-blue-500/50 rounded-3xl p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-all bg-[var(--surface-secondary)]/30 hover:bg-blue-500/5 group">
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <div className="w-14 h-14 rounded-2xl bg-blue-500/10 text-blue-500 flex items-center justify-center group-hover:scale-110 transition-transform mb-3">
                  <FileCode className="w-7 h-7" />
                </div>
                <h4 className="text-sm font-bold text-[var(--text-heading)]">
                  JSON ফাইল সিলেক্ট বা ড্রাগ এন্ড ড্রপ করুন
                </h4>
                <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-sm">
                  ফাইল অবশ্যই .json ফরম্যাটে হতে হবে এবং সর্বমোট প্রশ্ন সহ প্রশ্নের এরে (questions) থাকতে হবে।
                </p>
                <span className="mt-4 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold shadow-xs group-hover:bg-blue-700 transition-colors">
                  Choose JSON File
                </span>
              </label>

              {/* Parse Error Banner */}
              {parseError && (
                <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-600 dark:text-rose-400 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">ত্রুটি দেখা দিয়েছে</div>
                    <div>{parseError}</div>
                  </div>
                </div>
              )}

              {/* Sample Format Guidance & Download */}
              <div className="p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/30 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-blue-500" />
                    <span>প্রত্যাশিত JSON ফরম্যাট (Expected Format)</span>
                  </span>
                  <button
                    onClick={downloadSampleJson}
                    type="button"
                    className="text-xs text-blue-600 dark:text-blue-400 font-bold hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Sample JSON</span>
                  </button>
                </div>

                <pre className="p-3 rounded-xl bg-slate-950 text-emerald-400 font-mono text-[11px] overflow-x-auto leading-relaxed border border-slate-800">
{`{
  "questions": [
    {
      "questionId": "q001",
      "question": "বিদ্যুৎ প্রবাহের এস.আই (SI) একক কি?",
      "options": {
        "A": "অ্যাম্পিয়ার (Ampere)",
        "B": "ভোল্ট (Volt)",
        "C": "ওহম (Ohm)",
        "D": "ওয়াট (Watt)"
      },
      "correctAnswer": "A",
      "explanation": "বিদ্যুৎ প্রবাহের আন্তর্জাতিক SI একক হলো অ্যাম্পিয়ার (Ampere)।"
    }
  ],
  "totalQuestions": 50
}`}
                </pre>
              </div>
            </div>
          )}

          {/* STEP 2: PREVIEW STATE */}
          {modalStep === 'preview' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between bg-[var(--surface-secondary)] p-3.5 rounded-2xl border border-[var(--border-color)]">
                <div>
                  <div className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    <span>ফাইল ভ্যালিডেশন সফল ({validQuestions.length}টি প্রশ্ন)</span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                    ফাইল নাম: {fileName}
                  </div>
                </div>

                <button
                  onClick={() => {
                    setModalStep('upload');
                    setFileName('');
                  }}
                  className="text-xs text-blue-600 dark:text-blue-400 font-bold hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>অন্য ফাইল আপলোড করুন</span>
                </button>
              </div>

              {/* Validation Warning Notice if any questions were rejected */}
              {validationIssues.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-700 dark:text-amber-400 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
                    <span>{validationIssues.length}টি অকার্যকর প্রশ্ন বাদ দেওয়া হয়েছে</span>
                  </div>
                  <ul className="list-disc list-inside space-y-0.5 text-[11px] opacity-90 max-h-24 overflow-y-auto">
                    {validationIssues.map((iss, i) => (
                      <li key={i}>
                        Item #{iss.rawIndex}: {iss.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Questions List Scrollable Preview */}
              <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-1">
                {validQuestions.map((q, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-2xl bg-[var(--surface-secondary)]/40 border border-[var(--border-color)] space-y-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="w-6 h-6 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <h5 className="text-xs font-bold text-[var(--text-heading)] leading-snug">
                        {q.question}
                      </h5>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-8">
                      {q.options.map((opt, oIdx) => {
                        const isCorrect = oIdx === q.correctAnswer;
                        return (
                          <div
                            key={oIdx}
                            className={`px-3 py-2 rounded-xl text-xs font-medium border flex items-center justify-between ${
                              isCorrect
                                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-bold'
                                : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-primary)]'
                            }`}
                          >
                            <span>
                              <strong>{optionLabels[oIdx]}.</strong> {opt}
                            </span>
                            {isCorrect && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] bg-emerald-600 text-white font-bold ml-1 shrink-0">
                                Correct Answer
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="pl-8 text-[11px] text-[var(--text-secondary)] bg-[var(--surface-primary)] p-2.5 rounded-xl border border-[var(--border-color)]">
                      <strong className="text-[var(--text-heading)]">ব্যাখ্যা:</strong> {q.explanation}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* STEP 3: IMPORTING STATE */}
          {modalStep === 'importing' && (
            <div className="py-12 text-center space-y-4">
              <Loader2 className="w-12 h-12 animate-spin text-blue-600 mx-auto" />
              <h4 className="text-base font-bold text-[var(--text-heading)]">
                কুইজ প্রশ্ন ডাটাবেজে সংরক্ষণ করা হচ্ছে...
              </h4>
              <p className="text-xs text-[var(--text-secondary)] max-w-sm mx-auto">
                প্রশ্নগুলো ফায়ারস্টোর `quizQuestions` কালেকশনে যুক্ত হচ্ছে এবং ডুপ্লিকেট চেকিং করা হচ্ছে। অনুগ্রহ করে অপেক্ষা করুন।
              </p>
            </div>
          )}

          {/* STEP 4: SUMMARY RESULT STATE */}
          {modalStep === 'summary' && (
            <div className="space-y-5 py-2">
              <div className="text-center space-y-2">
                <div className="w-14 h-14 rounded-full bg-emerald-500/10 text-emerald-500 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h3 className="text-lg font-bold text-[var(--text-heading)]">
                  Import completed
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  প্রশ্নগুলো সফলভাবে লেকচারের প্রশ্ন ব্যাংকে যুক্ত করা হয়েছে।
                </p>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-center">
                  <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">Imported</div>
                  <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                    {importSummary.importedCount}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-center">
                  <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">Skipped duplicates</div>
                  <div className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">
                    {importSummary.skippedDuplicates}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-500/10 border border-[var(--border-color)] text-center">
                  <div className="text-xs font-semibold text-[var(--text-secondary)]">Failed</div>
                  <div className="text-2xl font-black text-[var(--text-heading)] mt-1">
                    {importSummary.failedCount}
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] text-xs text-[var(--text-secondary)] space-y-1">
                <div className="font-bold text-[var(--text-heading)]">নোট:</div>
                <p>
                  ডুপ্লিকেট মুক্ত {importSummary.importedCount}টি প্রশ্ন ফায়ারস্টোর কালেকশনে সেভ করা হয়েছে। এখন থেকে শিক্ষার্থীরা এই প্রশ্নের উপর কুইজ দিতে পারবে।
                </p>
              </div>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="p-5 sm:p-6 border-t border-[var(--border-color)] bg-[var(--surface-secondary)]/30 flex items-center justify-between shrink-0">
          <button
            onClick={onClose}
            disabled={modalStep === 'importing'}
            className="px-4 py-2.5 rounded-xl border border-[var(--border-color)] text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] text-xs font-bold cursor-pointer transition-all disabled:opacity-50"
          >
            {modalStep === 'summary' ? 'Close' : 'Cancel'}
          </button>

          {modalStep === 'preview' && (
            <button
              onClick={handleConfirmImport}
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md hover:shadow-lg transition-all cursor-pointer flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              <span>Import {validQuestions.length} Questions</span>
            </button>
          )}

          {modalStep === 'summary' && (
            <button
              onClick={() => {
                onImportSuccess();
                onClose();
              }}
              className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md transition-all cursor-pointer flex items-center gap-2"
            >
              <Check className="w-4 h-4" />
              <span>Question Bank রিফ্রেশ করুন</span>
            </button>
          )}
        </div>

      </div>
    </div>
  );
};
