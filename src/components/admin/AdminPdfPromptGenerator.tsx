import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  FileCode2,
  Layers,
  RefreshCw,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  buildNexoraMcqJsonExample,
  buildNexoraMcqSchemaReference,
  computeSubjectCatalogSignature,
  generatePdfToJsonPrompt,
  type GeneratedPdfPromptResult,
  type PdfPromptGeneratorOptions,
} from '../../lib/pdfJsonPromptGenerator';
import type { McqChapter, McqSubject } from '../../types';

export interface AdminPdfPromptGeneratorProps {
  subjects: McqSubject[];
  chapters: McqChapter[];
  isLoadingCatalog: boolean;
  onRefreshCatalog: () => Promise<void> | void;
}

async function copyCompleteTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for restricted Android WebView / HTTP contexts
    }
  }

  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    try {
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      document.body.removeChild(textarea);
      return false;
    }
  }

  return false;
}

export const AdminPdfPromptGenerator: React.FC<AdminPdfPromptGeneratorProps> = ({
  subjects,
  chapters,
  isLoadingCatalog,
  onRefreshCatalog,
}) => {
  const { language } = useLanguage();
  const { showToast } = useApp();

  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [examFocus, setExamFocus] =
    useState<NonNullable<PdfPromptGeneratorOptions['strictExamFocus']>>('mixed');
  const [generatedResult, setGeneratedResult] = useState<GeneratedPdfPromptResult | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState<boolean>(false);
  const [copiedExample, setCopiedExample] = useState<boolean>(false);
  const [isChaptersExpanded, setIsChaptersExpanded] = useState<boolean>(true);
  const [activePreviewPane, setActivePreviewPane] = useState<'prompt' | 'schema' | 'example'>('prompt');
  const [isRegeneratingFromFirestore, setIsRegeneratingFromFirestore] = useState<boolean>(false);
  const [pendingRegenerateAfterFetch, setPendingRegenerateAfterFetch] = useState<boolean>(false);

  const sortedSubjects = useMemo(
    () => [...subjects].sort((a, b) => a.name.localeCompare(b.name)),
    [subjects]
  );

  useEffect(() => {
    if (sortedSubjects.length === 0) {
      setSelectedSubjectId('');
      return;
    }
    const stillExists = sortedSubjects.some((s) => s.id === selectedSubjectId);
    if (!stillExists) {
      setSelectedSubjectId(sortedSubjects[0].id);
    }
  }, [sortedSubjects, selectedSubjectId]);

  const selectedSubject = useMemo(
    () => sortedSubjects.find((s) => s.id === selectedSubjectId) || null,
    [sortedSubjects, selectedSubjectId]
  );

  const subjectChapters = useMemo(() => {
    if (!selectedSubject) return [];
    return chapters
      .filter((c) => c.subjectId === selectedSubject.id)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [chapters, selectedSubject]);

  const currentCatalogSignature = useMemo(
    () => computeSubjectCatalogSignature(selectedSubject, subjectChapters),
    [selectedSubject, subjectChapters]
  );

  const isCatalogChangedSinceGeneration = Boolean(
    generatedResult &&
      generatedResult.subjectId === selectedSubject?.id &&
      generatedResult.catalogSignature !== currentCatalogSignature
  );

  const liveSchemaReference = useMemo(() => buildNexoraMcqSchemaReference(), []);
  const liveExampleJson = useMemo(() => {
    if (!selectedSubject) return '';
    return buildNexoraMcqJsonExample(selectedSubject, subjectChapters);
  }, [selectedSubject, subjectChapters]);

  useEffect(() => {
    if (generatedResult && selectedSubject && generatedResult.subjectId !== selectedSubject.id) {
      setGeneratedResult(null);
      setCopiedPrompt(false);
    }
  }, [selectedSubject, generatedResult]);

  useEffect(() => {
    if (!pendingRegenerateAfterFetch || isLoadingCatalog) return;
    setPendingRegenerateAfterFetch(false);
    setIsRegeneratingFromFirestore(false);

    if (!selectedSubject || subjectChapters.length === 0) {
      setGeneratedResult(null);
      return;
    }

    const fresh = generatePdfToJsonPrompt({
      subject: selectedSubject,
      chapters: subjectChapters,
      options: { strictExamFocus: examFocus },
    });
    setGeneratedResult(fresh);
    setActivePreviewPane('prompt');
    showToast(
      language === 'bn'
        ? `সর্বশেষ ${fresh.chapterCount}টি অধ্যায়সহ সম্পূর্ণ প্রম্পট রিজেনারেট হয়েছে।`
        : `Prompt regenerated with latest ${fresh.chapterCount} chapters from Firestore.`,
      'success'
    );
  }, [
    pendingRegenerateAfterFetch,
    isLoadingCatalog,
    selectedSubject,
    subjectChapters,
    examFocus,
    language,
    showToast,
  ]);

  const handleGeneratePrompt = () => {
    if (!selectedSubject) {
      showToast(
        language === 'bn' ? 'প্রথমে একটি বিষয় নির্বাচন করুন।' : 'Please select a Global Subject first.',
        'error'
      );
      return;
    }
    if (subjectChapters.length === 0) {
      showToast(
        language === 'bn'
          ? 'এই বিষয়ে কোনো অধ্যায় পাওয়া যায়নি। আগে অন্তত একটি অধ্যায় যুক্ত করুন।'
          : 'No chapters exist in Firestore for this subject yet.',
        'error'
      );
      return;
    }

    const result = generatePdfToJsonPrompt({
      subject: selectedSubject,
      chapters: subjectChapters,
      options: { strictExamFocus: examFocus },
    });
    setGeneratedResult(result);
    setCopiedPrompt(false);
    setActivePreviewPane('prompt');
    showToast(
      language === 'bn'
        ? `${result.chapterCount}টি অধ্যায়সহ সম্পূর্ণ এক-ফাইল প্রম্পট তৈরি হয়েছে।`
        : `Generated complete single-file prompt with ${result.chapterCount} chapters.`,
      'success'
    );
  };

  const handleRegeneratePrompt = async () => {
    if (!selectedSubject) return;
    setIsRegeneratingFromFirestore(true);
    setCopiedPrompt(false);
    setPendingRegenerateAfterFetch(true);
    try {
      await onRefreshCatalog();
    } catch {
      setPendingRegenerateAfterFetch(false);
      setIsRegeneratingFromFirestore(false);
      showToast(
        language === 'bn' ? 'সর্বশেষ অধ্যায় লোড করতে সমস্যা হয়েছে।' : 'Failed to refresh catalog.',
        'error'
      );
    }
  };

  const handleCopyCompletePrompt = async () => {
    let promptToCopy = generatedResult?.prompt || '';
    if (
      !promptToCopy ||
      isCatalogChangedSinceGeneration ||
      generatedResult?.subjectId !== selectedSubject?.id
    ) {
      if (!selectedSubject || subjectChapters.length === 0) {
        showToast(
          language === 'bn'
            ? 'কপি করার জন্য বৈধ বিষয় ও অধ্যায় নির্বাচন করুন।'
            : 'Select a valid subject with chapters before copying.',
          'error'
        );
        return;
      }
      const fresh = generatePdfToJsonPrompt({
        subject: selectedSubject,
        chapters: subjectChapters,
        options: { strictExamFocus: examFocus },
      });
      setGeneratedResult(fresh);
      promptToCopy = fresh.prompt;
    }

    const ok = await copyCompleteTextToClipboard(promptToCopy);
    if (ok) {
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 3000);
      showToast(
        language === 'bn'
          ? `সম্পূর্ণ প্রম্পট কপি হয়েছে (${promptToCopy.length.toLocaleString()} অক্ষর)।`
          : `Complete prompt copied to clipboard (${promptToCopy.length.toLocaleString()} chars).`,
        'success'
      );
    } else {
      showToast(
        language === 'bn'
          ? 'ক্লিপবোর্ডে কপি করা যায়নি। নিচের বক্স থেকে ম্যানুয়ালি কপি করুন।'
          : 'Clipboard access blocked. Please select and copy from the prompt box below.',
        'error'
      );
    }
  };

  const handleCopyExampleJson = async () => {
    if (!liveExampleJson) return;
    const ok = await copyCompleteTextToClipboard(liveExampleJson);
    if (ok) {
      setCopiedExample(true);
      setTimeout(() => setCopiedExample(false), 2500);
      showToast(
        language === 'bn' ? 'JSON উদাহরণ কপি হয়েছে।' : 'JSON example copied.',
        'success'
      );
    }
  };

  const canGenerate = Boolean(selectedSubject && subjectChapters.length > 0 && !isLoadingCatalog);

  return (
    <section
      aria-labelledby="ai-pdf-prompt-generator-heading"
      className="rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)] overflow-hidden card-ambient-glow"
    >
      {/* Top Header Bar */}
      <div className="px-4 sm:px-6 py-4 border-b border-[var(--border-color)] bg-[var(--surface-secondary)]/50 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h2
              id="ai-pdf-prompt-generator-heading"
              className="text-sm sm:text-base font-bold text-[var(--text-heading)]"
            >
              {language === 'bn'
                ? '১. AI PDF-to-JSON Prompt Generator (একটি সম্পূর্ণ বিষয়ভিত্তিক JSON ফাইল)'
                : '1. AI PDF-to-JSON Prompt Generator (Complete Subject-wise JSON)'}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {language === 'bn'
                ? 'এখানে কোন PDF আপলোড বা Gemini API খরচ হয় না। প্রম্পট কপি করে Gemini / ChatGPT / Claude-এ সম্পূর্ণ PDF সহ পেস্ট করুন এবং পাওয়া একটি সম্পূর্ণ JSON ফাইল "Manual JSON Import" ট্যাবে আপলোড করুন।'
                : 'No PDF upload or API key needed. Copy the complete Subject prompt, paste with your PDF in Gemini / ChatGPT / Claude to get ONE complete JSON file, then upload it in Manual JSON Import.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleRegeneratePrompt}
          disabled={isLoadingCatalog || isRegeneratingFromFirestore || !selectedSubject}
          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] hover:bg-[var(--surface-hover)] text-xs font-semibold text-[var(--text-primary)] flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`w-4 h-4 ${isLoadingCatalog || isRegeneratingFromFirestore ? 'animate-spin' : ''}`}
          />
          <span>{language === 'bn' ? 'ফায়ারস্টোর সিঙ্ক ও রিজেনারেট' : 'Regenerate Prompt'}</span>
        </button>
      </div>

      {/* Empty Global Subjects State */}
      {sortedSubjects.length === 0 ? (
        <div className="p-8 text-center space-y-3">
          <BookOpen className="w-10 h-10 mx-auto text-[var(--text-secondary)] opacity-50" />
          <div className="space-y-1">
            <p className="text-sm font-bold text-[var(--text-heading)]">
              {language === 'bn'
                ? 'ফায়ারস্টোরে কোনো Global Subject পাওয়া যায়নি'
                : 'No Global Subjects Found in Firestore'}
            </p>
            <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
              {language === 'bn'
                ? 'প্রম্পট তৈরি করতে আগে Manual JSON Import অথবা Course Chapter Links থেকে বিষয় ও অধ্যায় যুক্ত করুন।'
                : 'Add Global Subjects & Chapters via Manual JSON Import or Course Chapter Links first so real Firestore IDs populate this generator.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onRefreshCatalog()}
            disabled={isLoadingCatalog}
            className="min-h-[44px] px-4 py-2 rounded-xl btn-nexora-primary text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${isLoadingCatalog ? 'animate-spin' : ''}`} />
            <span>{language === 'bn' ? 'ক্যাটালগ রিফ্রেশ করুন' : 'Refresh Global Catalog'}</span>
          </button>
        </div>
      ) : (
        <div className="p-4 sm:p-6 space-y-5">
          {/* Controls Grid */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
            {/* Subject Dropdown */}
            <div className="md:col-span-7 space-y-1.5">
              <label
                htmlFor="pdf-prompt-subject-select"
                className="block text-xs font-bold text-[var(--text-heading)]"
              >
                {language === 'bn' ? 'বিষয় নির্বাচন করুন (Global Subject)' : 'Select Global Subject'}
              </label>
              <select
                id="pdf-prompt-subject-select"
                value={selectedSubjectId}
                onChange={(e) => setSelectedSubjectId(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs sm:text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              >
                {sortedSubjects.map((sub) => {
                  const count = chapters.filter((c) => c.subjectId === sub.id).length;
                  return (
                    <option key={sub.id} value={sub.id}>
                      {sub.name} ({count} {language === 'bn' ? 'অধ্যায়' : 'chapters'})
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Focus Mode */}
            <div className="md:col-span-5 space-y-1.5">
              <label
                htmlFor="pdf-prompt-exam-focus"
                className="block text-xs font-bold text-[var(--text-heading)]"
              >
                {language === 'bn' ? 'PDF প্রশ্নের ধরন' : 'PDF Question Focus'}
              </label>
              <select
                id="pdf-prompt-exam-focus"
                value={examFocus}
                onChange={(e) =>
                  setExamFocus(e.target.value as NonNullable<PdfPromptGeneratorOptions['strictExamFocus']>)
                }
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs sm:text-sm font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]"
              >
                <option value="mixed">
                  {language === 'bn' ? 'সর্বজনীন (বোর্ড + পাঠ্যবই + টেস্ট)' : 'Mixed (Board + Book + Test)'}
                </option>
                <option value="hsc_ssc_board">
                  {language === 'bn' ? 'বোর্ড পরীক্ষা (Board Metadata Focus)' : 'SSC/HSC Board Focus'}
                </option>
                <option value="admission_conceptual">
                  {language === 'bn' ? 'ভর্তি পরীক্ষা (Admission / Analytical)' : 'Admission / Conceptual'}
                </option>
              </select>
            </div>
          </div>

          {/* Output Guarantee Note */}
          <div className="px-4 py-3 rounded-xl border border-blue-500/20 bg-blue-500/5 text-xs text-[var(--text-primary)]">
            {language === 'bn'
              ? 'আউটপুট নীতি: কোন ব্যাচ বা ১০০-প্রশ্নের সীমা নেই — PDF-এ ৫০০ বা ১,০০০+ MCQ থাকলেও একটাই সম্পূর্ণ Subject-wise JSON ফাইল (.json) তৈরির নির্দেশ দেওয়া হবে।'
              : 'Single Complete File Policy: No batch splitting and no artificial 100-question limit — extracts all readable MCQs from the entire PDF into ONE complete Subject-wise JSON file.'}
          </div>

          {/* Selected Subject Identity & Counts Row */}
          {selectedSubject && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="px-4 py-3 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/40">
                <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  {language === 'bn' ? 'নির্বাচিত বিষয় (Subject Name)' : 'Selected Subject Name'}
                </span>
                <span className="mt-1 block text-sm font-bold text-[var(--text-heading)] truncate">
                  {selectedSubject.name}
                </span>
              </div>

              <div className="px-4 py-3 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/40">
                <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  {language === 'bn' ? 'ফায়ারস্টোর Subject ID' : 'Actual Global Subject ID'}
                </span>
                <code className="mt-1 block text-xs font-mono text-blue-600 dark:text-blue-400 break-all">
                  {selectedSubject.id}
                </code>
              </div>

              <div className="px-4 py-3 rounded-xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/40">
                <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  {language === 'bn' ? 'মোট অধ্যায় সংখ্যা' : 'Total Chapters Loaded'}
                </span>
                <span className="mt-1 block text-sm font-bold font-mono tabular-nums text-[var(--text-heading)]">
                  {subjectChapters.length}
                </span>
              </div>
            </div>
          )}

          {/* Zero Chapters Warning */}
          {selectedSubject && subjectChapters.length === 0 && (
            <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/10 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-800 dark:text-amber-300 space-y-1">
                <p className="font-bold">
                  {language === 'bn'
                    ? `"${selectedSubject.name}" বিষয়ের অধীনে ফায়ারস্টোরে কোনো অধ্যায় নেই`
                    : `No chapters found in Firestore for "${selectedSubject.name}"`}
                </p>
                <p>
                  {language === 'bn'
                    ? 'সঠিক chapterId ম্যাপিং ছাড়া AI প্রম্পট তৈরি করা নিরাপদ নয়। আগে এই বিষয়ে অধ্যায় যুক্ত করে তারপর রিজেনারেট করুন।'
                    : 'Every MCQ must map strictly to a real Firestore chapterId. Add chapters to this subject first, then click Regenerate Prompt.'}
                </p>
              </div>
            </div>
          )}

          {/* Full Chapter Library Preview (All chapters, zero truncation) */}
          {selectedSubject && subjectChapters.length > 0 && (
            <div className="rounded-xl border border-[var(--border-color)] overflow-hidden">
              <button
                type="button"
                onClick={() => setIsChaptersExpanded((prev) => !prev)}
                className="w-full min-h-[44px] px-4 py-2.5 bg-[var(--surface-secondary)]/50 hover:bg-[var(--surface-secondary)] flex items-center justify-between text-left cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                  <span className="text-xs font-bold text-[var(--text-heading)]">
                    {language === 'bn'
                      ? `সম্পূর্ণ অধ্যায় তালিকা (${subjectChapters.length}টি — কোনো কাটছাঁট ছাড়াই প্রম্পটে যুক্ত হবে)`
                      : `Complete Chapter Library (${subjectChapters.length} Chapters — All Injected Into Prompt)`}
                  </span>
                </div>
                {isChaptersExpanded ? (
                  <ChevronUp className="w-4 h-4 text-[var(--text-secondary)]" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[var(--text-secondary)]" />
                )}
              </button>

              {isChaptersExpanded && (
                <div className="max-h-60 overflow-y-auto divide-y divide-[var(--border-color)] bg-[var(--surface-primary)]">
                  {subjectChapters.map((chap, idx) => (
                    <div
                      key={chap.id}
                      className="px-4 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs hover:bg-[var(--surface-secondary)]/30"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono tabular-nums text-[11px] text-[var(--text-secondary)] w-7 shrink-0">
                          {idx + 1}.
                        </span>
                        <span className="font-medium text-[var(--text-heading)] truncate">
                          {chap.name}
                        </span>
                      </div>
                      <code className="text-[11px] font-mono text-[var(--text-secondary)] pl-9 sm:pl-0 break-all shrink-0">
                        {chap.id}
                      </code>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Staleness Notice */}
          {isCatalogChangedSinceGeneration && (
            <div className="px-4 py-3 rounded-xl border border-amber-500/30 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
              <span>
                {language === 'bn'
                  ? 'সর্বশেষ প্রম্পট তৈরির পর ফায়ারস্টোরের বিষয়/অধ্যায় তালিকা পরিবর্তিত হয়েছে। আপডেট পেতে প্রম্পট পুনরায় তৈরি করুন।'
                  : 'Firestore chapters changed after this prompt was generated. Regenerate to include the latest chapter IDs.'}
              </span>
              <button
                type="button"
                onClick={handleGeneratePrompt}
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold whitespace-nowrap cursor-pointer"
              >
                {language === 'bn' ? 'এখনই আপডেট করুন' : 'Update Prompt Now'}
              </button>
            </div>
          )}

          {/* Primary Action Buttons */}
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5">
            <button
              type="button"
              onClick={handleGeneratePrompt}
              disabled={!canGenerate}
              className="min-h-[44px] px-5 py-2.5 rounded-xl btn-nexora-primary text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              <span>{language === 'bn' ? 'প্রম্পট তৈরি করুন' : 'Generate Prompt'}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyCompletePrompt}
              disabled={!canGenerate}
              className={`min-h-[44px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer border transition-colors disabled:opacity-50 ${
                copiedPrompt
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] text-[var(--text-heading)] border-[var(--border-color)]'
              }`}
            >
              {copiedPrompt ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>
                {copiedPrompt
                  ? language === 'bn'
                    ? 'সম্পূর্ণ প্রম্পট কপি হয়েছে!'
                    : 'Complete Prompt Copied!'
                  : language === 'bn'
                  ? 'সম্পূর্ণ প্রম্পট কপি করুন'
                  : 'Copy Complete Prompt'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleRegeneratePrompt}
              disabled={isLoadingCatalog || isRegeneratingFromFirestore || !selectedSubject}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-hover)] text-[var(--text-primary)] border border-[var(--border-color)] text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${isLoadingCatalog || isRegeneratingFromFirestore ? 'animate-spin' : ''}`}
              />
              <span>{language === 'bn' ? 'পুনরায় জেনারেট' : 'Regenerate Prompt'}</span>
            </button>
          </div>

          {/* Preview Switcher: Complete Prompt / JSON Schema / JSON Example */}
          <div className="rounded-xl border border-[var(--border-color)] overflow-hidden">
            <div className="px-3 sm:px-4 py-2.5 border-b border-[var(--border-color)] bg-[var(--surface-secondary)]/50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActivePreviewPane('prompt')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    activePreviewPane === 'prompt'
                      ? 'bg-[var(--brand-primary)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-heading)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'পূর্ণ প্রম্পট প্রিভিউ' : 'Full Prompt Preview'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActivePreviewPane('schema')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    activePreviewPane === 'schema'
                      ? 'bg-[var(--brand-primary)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-heading)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'JSON স্কিমা' : 'JSON Import Schema'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActivePreviewPane('example')}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    activePreviewPane === 'example'
                      ? 'bg-[var(--brand-primary)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-heading)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'পূর্ণ JSON উদাহরণ' : 'Complete JSON Example'}</span>
                </button>
              </div>

              {generatedResult && activePreviewPane === 'prompt' && (
                <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[var(--text-secondary)]">
                  <span>{generatedResult.chapterCount} chapters</span>
                  <span>{generatedResult.lineCount.toLocaleString()} lines</span>
                  <span>{generatedResult.characterCount.toLocaleString()} chars</span>
                </div>
              )}

              {activePreviewPane === 'example' && liveExampleJson && (
                <button
                  type="button"
                  onClick={handleCopyExampleJson}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--surface-primary)] hover:bg-[var(--surface-hover)] text-[11px] font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedExample ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedExample ? 'Copied' : 'Copy Example'}</span>
                </button>
              )}
            </div>

            {activePreviewPane === 'prompt' && (
              <div className="bg-slate-950 text-slate-100">
                {generatedResult ? (
                  <textarea
                    readOnly
                    aria-label="Generated AI PDF-to-JSON Prompt"
                    value={generatedResult.prompt}
                    className="w-full h-96 p-4 bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed focus:outline-none resize-y"
                  />
                ) : (
                  <div className="p-8 text-center space-y-2 text-slate-400">
                    <Terminal className="w-8 h-8 mx-auto opacity-60" />
                    <p className="text-xs font-medium text-slate-300">
                      {language === 'bn'
                        ? 'সকল অধ্যায়ের ID ও নেক্সোরার JSON স্কিমা সহ প্রম্পট দেখতে "প্রম্পট তৈরি করুন" অথবা "সম্পূর্ণ প্রম্পট কপি করুন" বাটনে ক্লিক করুন।'
                        : 'Click "Generate Prompt" or "Copy Complete Prompt" to build the complete prompt with all real Firestore chapter IDs and Nexora JSON schema.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {activePreviewPane === 'schema' && (
              <pre className="p-4 bg-slate-950 text-emerald-300 font-mono text-xs leading-relaxed overflow-x-auto max-h-96">
                {liveSchemaReference}
              </pre>
            )}

            {activePreviewPane === 'example' && (
              <pre className="p-4 bg-slate-950 text-sky-300 font-mono text-xs leading-relaxed overflow-x-auto max-h-96">
                {liveExampleJson || '// Select a subject first'}
              </pre>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
