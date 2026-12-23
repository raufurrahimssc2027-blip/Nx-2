import React, { useState } from 'react';
import { ClassItem } from '../../types';
import { extractLectureSlideLink, generateAndSaveLectureQuiz } from '../../lib/quizAiService';
import { Sparkles, X, CheckCircle2, AlertCircle, Loader2, FileText } from 'lucide-react';

interface AdminAiQuizModalProps {
  isOpen: boolean;
  onClose: () => void;
  courseId: string;
  courseTitle?: string;
  subjectId: string;
  subjectTitle?: string;
  chapterId?: string;
  chapterTitle?: string;
  lecture: ClassItem | null;
  createdBy?: string;
  onSuccess?: (savedCount: number) => void;
  onOpenQuizManager?: () => void;
}

export const AdminAiQuizModal: React.FC<AdminAiQuizModalProps> = ({
  isOpen,
  onClose,
  courseId,
  courseTitle = '',
  subjectId,
  subjectTitle = '',
  chapterId = '',
  chapterTitle = '',
  lecture,
  createdBy = 'Admin',
  onSuccess,
  onOpenQuizManager,
}) => {
  const [mcqCount, setMcqCount] = useState<number>(10);
  const [customCountInput, setCustomCountInput] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [debugInfo, setDebugInfo] = useState<{
    courseId: string;
    subjectId: string;
    chapterId: string;
    lectureId: string;
    slideUrl?: string;
    aiReturned?: number;
    saved?: number;
    skipped?: number;
    qualityLog?: {
      rawGenerated: number;
      validQuestionsCount: number;
      metadataRejectedCount: number;
      contentInsufficientOrInvalidCount: number;
    };
  } | null>(null);

  if (!isOpen || !lecture) return null;

  const slideUrl = extractLectureSlideLink(lecture);
  const hasSlide = Boolean(slideUrl);

  const handleGenerate = async () => {
    setFeedback(null);
    const targetCount = customCountInput ? parseInt(customCountInput, 10) || mcqCount : mcqCount;
    const finalCount = Math.min(100, Math.max(1, targetCount));

    console.log('[AI Slide Quiz Admin Flow]', {
      'Selected lectureId': lecture.id,
      'Lecture slide URL': slideUrl,
    });

    setDebugInfo({
      courseId,
      subjectId,
      chapterId: chapterId || lecture.chapterId || '(none)',
      lectureId: lecture.id,
      slideUrl: slideUrl || '(none)',
    });

    if (!hasSlide || !slideUrl) {
      setFeedback({
        type: 'error',
        message: 'এই lecture-এর slide পাওয়া যাচ্ছে না।',
      });
      return;
    }

    setIsGenerating(true);

    try {
      const result = await generateAndSaveLectureQuiz({
        courseId,
        courseTitle,
        subjectId,
        subjectTitle,
        chapterId: chapterId || lecture.chapterId,
        chapterTitle,
        lecture,
        count: finalCount,
        createdBy,
      });

      console.log('[AI Slide Quiz Admin Flow Result]', {
        'Selected lectureId': lecture.id,
        'AI questions returned': result.generatedCount,
        'Firestore questions saved': result.savedCount,
        'Skipped count': result.skippedCount,
      });

      setDebugInfo({
        courseId,
        subjectId,
        chapterId: chapterId || lecture.chapterId || '(none)',
        lectureId: lecture.id,
        slideUrl,
        aiReturned: result.generatedCount,
        saved: result.savedCount,
        skipped: result.skippedCount,
        qualityLog: result.qualityLog,
      });

      if (!result.success || result.savedCount === 0) {
        setFeedback({
          type: 'error',
          message: result.error || 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
        });
      } else {
        const successMsg = `Quiz generated successfully from slide: ${result.savedCount} questions`;
        setFeedback({ type: 'success', message: successMsg });
        if (onSuccess) {
          onSuccess(result.savedCount);
        }
      }
    } catch (err: any) {
      console.error('[AI Slide Quiz Admin Flow Error]', err);
      setFeedback({
        type: 'error',
        message: err?.message || 'এই slide থেকে পর্যাপ্ত educational question তৈরি করা সম্ভব হয়নি।',
      });
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-hidden overscroll-none">
      <div className="w-full max-w-lg max-h-[90dvh] bg-[var(--surface-primary)] border border-[var(--border-color)] rounded-3xl shadow-2xl overflow-hidden flex flex-col">
        {/* Modal Header */}
        <div className="flex items-center justify-between p-5 border-b border-[var(--border-color)] bg-[var(--surface-secondary)]/50 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center border border-purple-500/30">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[var(--text-heading)]">Slide-Based AI Quiz Generator</h3>
              <p className="text-xs text-[var(--text-secondary)]">Class Slide সরাসরি বিশ্লেষণ করে শিক্ষণীয় প্রশ্ন তৈরি</p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isGenerating}
            className="p-1.5 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Content Body */}
        <div className="p-5 space-y-4 text-xs overflow-y-auto overscroll-contain flex-1">
          {/* Selected Lecture Hierarchy Badge */}
          <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] space-y-1.5">
            <span className="text-[10px] uppercase font-bold text-purple-600 dark:text-purple-400 tracking-wider">
              Selected Hierarchy
            </span>
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[var(--text-heading)]">
              <span>{courseTitle || courseId}</span>
              <span className="text-[var(--text-muted)]">→</span>
              <span>{subjectTitle || subjectId}</span>
              {chapterTitle && (
                <>
                  <span className="text-[var(--text-muted)]">→</span>
                  <span>{chapterTitle}</span>
                </>
              )}
              <span className="text-[var(--text-muted)]">→</span>
              <span className="text-[var(--brand-primary)] font-bold">{lecture.titleBn || lecture.title}</span>
            </div>
          </div>

          {/* Slide Detection Status Preview */}
          {!hasSlide ? (
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-400 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <strong className="block font-bold">স্লাইড পাওয়া যায়নি!</strong>
                <p className="mt-0.5">এই lecture-এর slide পাওয়া যাচ্ছে না। এআই কুইজ তৈরির জন্য লেকচারে বৈধ স্লাইড/ডকুমেন্ট লিংক সংযুক্ত করুন।</p>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
              <FileText className="w-4 h-4 text-purple-500 shrink-0" />
              <span className="font-medium truncate">ক্লাস স্লাইড সংযুক্ত: <code className="text-[11px] font-mono">{slideUrl}</code></span>
            </div>
          )}

          {/* Question Count Selector */}
          <div className="space-y-2">
            <label className="block font-bold text-[var(--text-heading)]">
              কতগুলো MCQ প্রশ্ন তৈরি করতে চান?
            </label>
            <div className="grid grid-cols-4 gap-2">
              {([5, 10, 20, 30] as const).map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => setMcqCount(num)}
                  disabled={isGenerating}
                  className={`py-2.5 px-3 rounded-xl font-bold font-inter text-center transition-all cursor-pointer border ${
                    mcqCount === num
                      ? 'bg-purple-600 text-white border-purple-600 shadow-sm'
                      : 'bg-[var(--surface-secondary)] text-[var(--text-primary)] border-[var(--border-color)] hover:border-purple-500/40'
                  }`}
                >
                  {num} MCQs
                </button>
              ))}
            </div>
          </div>

          {/* Feedback Message */}
          {feedback && (
            <div
              className={`p-3.5 rounded-2xl border flex items-start gap-2.5 ${
                feedback.type === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-red-500/15 border-red-500/30 text-red-700 dark:text-red-300'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              )}
              <span className="font-medium leading-relaxed">{feedback.message}</span>
            </div>
          )}

          {/* Real-time Telemetry Debug Box */}
          {debugInfo && (
            <div className="p-3.5 rounded-2xl bg-slate-900/90 dark:bg-slate-950 text-slate-200 text-[11px] font-mono border border-slate-700/60 space-y-1.5">
              <div className="text-[10px] text-purple-400 font-bold uppercase tracking-wider mb-1">
                Generation Quality Check & Telemetry Log
              </div>
              <div>Selected lectureId: <span className="text-amber-400 font-semibold">{debugInfo.lectureId}</span></div>
              <div>Slide URL: <span className="text-cyan-400 font-semibold truncate block">{debugInfo.slideUrl}</span></div>
              
              {debugInfo.qualityLog ? (
                <div className="mt-2 pt-2 border-t border-slate-700/60 space-y-1 text-[11px]">
                  <div className="flex justify-between items-center text-slate-300">
                    <span>Educational questions generated:</span>
                    <span className="text-purple-300 font-bold">{debugInfo.qualityLog.rawGenerated}</span>
                  </div>
                  <div className="flex justify-between items-center text-emerald-400">
                    <span>Number of valid questions:</span>
                    <span className="font-bold">{debugInfo.qualityLog.validQuestionsCount}</span>
                  </div>
                  <div className="flex justify-between items-center text-amber-400">
                    <span>Rejected (Metadata-based):</span>
                    <span className="font-bold">{debugInfo.qualityLog.metadataRejectedCount}</span>
                  </div>
                  <div className="flex justify-between items-center text-rose-400">
                    <span>Rejected (Content insufficient / invalid format):</span>
                    <span className="font-bold">{debugInfo.qualityLog.contentInsufficientOrInvalidCount}</span>
                  </div>
                </div>
              ) : (
                <>
                  {debugInfo.aiReturned !== undefined && (
                    <div>AI questions returned: <span className="text-emerald-400 font-semibold">{debugInfo.aiReturned}</span></div>
                  )}
                  {debugInfo.saved !== undefined && (
                    <div>Firestore questions saved: <span className="text-green-400 font-bold">{debugInfo.saved}</span></div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Modal Actions Footer */}
        <div className="p-4 border-t border-[var(--border-color)] bg-[var(--surface-secondary)]/30 flex items-center justify-between gap-2">
          {onOpenQuizManager ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenQuizManager();
              }}
              disabled={isGenerating}
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 cursor-pointer font-inter"
            >
              Manage Questions
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isGenerating}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] transition-colors cursor-pointer"
            >
              বন্ধ করুন
            </button>
            <button
              type="button"
              onClick={handleGenerate}
              disabled={isGenerating || !hasSlide}
              className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-sm flex items-center gap-2 cursor-pointer font-inter"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Class slide analyze করা হচ্ছে...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  Generate Quiz ({mcqCount} MCQs)
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
