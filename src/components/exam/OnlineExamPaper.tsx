import React from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Loader2,
  Lock,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { MathFormattedText } from '../ai/MathFormattedText';
import { sanitizeExamImageUrl } from '../../lib/examLogic';
import type { OmrSetCode } from '../../types';
import type { StudentExamQuestion } from '../../lib/studentExamService';

const OPTION_LETTERS: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];
const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

function formatQuestionNumber(num: number, language: 'bn' | 'en'): string {
  const padded = num < 10 ? `0${num}` : String(num);
  if (language === 'bn') {
    return padded.replace(/\d/g, (d) => BN_DIGITS[Number(d)] || d);
  }
  return padded;
}

interface OnlineExamPaperProps {
  questions: StudentExamQuestion[];
  selectedAnswers: Record<string, number | string | null>;
  language: 'bn' | 'en';
  totalCount: number;
  answeredCount: number;
  unansweredCount: number;
  isLocked: boolean;
  isSubmitting: boolean;
  isAutoSubmitting: boolean;
  timeExpired: boolean;
  submissionError: string | null;
  onSelectOption: (questionId: string, optionIndex: number) => void;
  onClearOption: (questionId: string) => void;
  onRequestSubmit: () => void;
  onRetrySubmit: () => void;
}

export const OnlineExamPaper: React.FC<OnlineExamPaperProps> = ({
  questions,
  selectedAnswers,
  language,
  totalCount,
  answeredCount,
  unansweredCount,
  isLocked,
  isSubmitting,
  isAutoSubmitting,
  timeExpired,
  submissionError,
  onSelectOption,
  onClearOption,
  onRequestSubmit,
  onRetrySubmit,
}) => {
  return (
    <>
      {/* Lock / Auto-submit / Retry Banner */}
      {isAutoSubmitting && (
        <div
          id="online-exam-autosubmit-banner"
          className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2.5"
        >
          <Loader2 className="w-4 h-4 animate-spin shrink-0 text-amber-600" />
          <span className="font-bold">
            {language === 'bn'
              ? 'সময় শেষ! আপনার সর্বশেষ সংরক্ষিত উত্তরগুলো স্বয়ংক্রিয়ভাবে জমা হচ্ছে...'
              : 'Time is up! Automatically submitting your latest saved answers...'}
          </span>
        </div>
      )}

      {submissionError && (
        <div
          id="online-exam-submit-error-banner"
          className="p-4 rounded-2xl bg-red-500/12 border border-red-500/35 text-xs text-red-800 dark:text-red-200 space-y-2.5"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            <div className="space-y-0.5">
              <p className="font-extrabold">
                {language === 'bn' ? 'জমা দেওয়া যায়নি — উত্তর সংরক্ষিত আছে' : 'Submission Failed — Answers Preserved'}
              </p>
              <p className="leading-relaxed opacity-90">{submissionError}</p>
            </div>
          </div>
          <button
            type="button"
            id="online-exam-retry-submit-btn"
            disabled={isSubmitting}
            onClick={onRetrySubmit}
            className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>{language === 'bn' ? 'পুনরায় জমা দিন (Retry)' : 'Retry Submission'}</span>
          </button>
        </div>
      )}

      {timeExpired && !isAutoSubmitting && !submissionError && (
        <div className="p-3 rounded-xl bg-red-500/12 border border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-center gap-2 font-bold">
          <Lock className="w-4 h-4 shrink-0" />
          <span>
            {language === 'bn'
              ? 'পরীক্ষার সময় শেষ হয়েছে — উত্তরপত্র লক করা হয়েছে।'
              : 'Exam time has expired — answer editing is now locked.'}
          </span>
        </div>
      )}

      {/* Single continuous vertically scrollable exam paper (NO Next / Previous buttons) */}
      <div className="space-y-3.5" id="online-exam-scrollable-paper">
        {questions.map((q, idx) => {
          const selectedVal = selectedAnswers[q.id];
          const isAnswered =
            selectedVal !== null && selectedVal !== undefined && selectedVal !== '';
          const safeQuestionImage = sanitizeExamImageUrl(q.imageUrl);

          return (
            <article
              key={q.id}
              id={`exam-question-${idx + 1}`}
              className={`p-4 sm:p-5 rounded-2xl glass-panel border shadow-sm space-y-3.5 transition-colors ${
                isAnswered ? 'border-[var(--brand-primary)]/45' : 'border-[var(--border-color)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-bold">
                  {language === 'bn'
                    ? `প্রশ্ন ${formatQuestionNumber(idx + 1, 'bn')}`
                    : `Question ${formatQuestionNumber(idx + 1, 'en')}`}
                </span>

                <div className="flex items-center gap-2">
                  {isAnswered && (
                    <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {language === 'bn' ? 'নির্বাচিত' : 'Selected'}
                    </span>
                  )}
                  {isAnswered && !isLocked && (
                    <button
                      type="button"
                      onClick={() => onClearOption(q.id)}
                      aria-label={language === 'bn' ? 'উত্তর মুছুন' : `Clear answer for question ${idx + 1}`}
                      className="px-2 py-0.5 rounded-md bg-[var(--surface-secondary)] hover:bg-red-500/12 hover:text-red-500 text-[10px] font-bold text-[var(--text-muted)] inline-flex items-center gap-0.5 transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                      <span>{language === 'bn' ? 'মুছুন' : 'Clear'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Full question stem with Bengali, LaTeX, chemistry & equation support — never truncated */}
              <div className="text-sm sm:text-base font-bold text-[var(--text-heading)] leading-relaxed whitespace-pre-wrap break-words">
                <MathFormattedText
                  content={q.question}
                  className="!text-sm sm:!text-base !font-bold !text-[var(--text-heading)] !space-y-1.5"
                />
              </div>

              {safeQuestionImage && (
                <div className="rounded-xl overflow-hidden border border-[var(--border-color)] bg-[var(--surface-secondary)]/50">
                  <img
                    src={safeQuestionImage}
                    alt={language === 'bn' ? `প্রশ্ন ${idx + 1} এর চিত্র` : `Question ${idx + 1} figure`}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full max-h-80 object-contain mx-auto"
                  />
                </div>
              )}

              <div className="space-y-2">
                {q.options.map((optionText, optIdx) => {
                  const isSelected = selectedVal === optIdx;
                  const letter = OPTION_LETTERS[optIdx] || String(optIdx + 1);
                  const safeOptionImage = sanitizeExamImageUrl(q.optionImages?.[optIdx]);

                  return (
                    <button
                      key={optIdx}
                      type="button"
                      disabled={isLocked}
                      onClick={() => onSelectOption(q.id, optIdx)}
                      aria-pressed={isSelected}
                      className={`w-full min-h-[48px] p-3 rounded-xl text-left transition-all duration-150 border flex items-start justify-between gap-3 ${
                        isLocked ? 'cursor-not-allowed opacity-85' : 'cursor-pointer'
                      } ${
                        isSelected
                          ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] text-[var(--brand-primary)] shadow-xs'
                          : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--brand-primary)]/45 hover:bg-[var(--surface-secondary)]/50'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span
                          className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                            isSelected
                              ? 'bg-[var(--brand-primary)] text-white'
                              : 'bg-[var(--surface-secondary)] text-[var(--text-primary)]'
                          }`}
                        >
                          {letter}
                        </span>
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="text-xs sm:text-sm font-medium leading-snug whitespace-pre-wrap break-words">
                            <MathFormattedText
                              content={optionText}
                              className="!text-xs sm:!text-sm !font-medium !leading-snug !space-y-1 !text-inherit"
                            />
                          </div>
                          {safeOptionImage && (
                            <div className="rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40">
                              <img
                                src={safeOptionImage}
                                alt={
                                  language === 'bn'
                                    ? `অপশন ${letter} এর চিত্র`
                                    : `Option ${letter} figure`
                                }
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="max-h-40 object-contain"
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 mt-1 ${
                          isSelected
                            ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                            : 'border-[var(--border-color)]'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </article>
          );
        })}
      </div>

      {/* Bottom submission area (NO Next / Previous buttons) */}
      <section
        id="exam-bottom-submit-area"
        className="p-4 sm:p-5 rounded-2xl glass-panel border border-[var(--border-color)] shadow-card space-y-3.5 card-ambient-glow"
      >
        <div className="grid grid-cols-3 gap-2.5 text-center text-xs tabular-nums">
          <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/70">
            <p className="text-base font-extrabold text-[var(--text-heading)]">{totalCount}</p>
            <p className="text-[11px] text-[var(--text-muted)]">
              {language === 'bn' ? 'মোট প্রশ্ন' : 'Total Questions'}
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-500/10">
            <p className="text-base font-extrabold text-emerald-600 dark:text-emerald-400">
              {answeredCount}
            </p>
            <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
              {language === 'bn' ? 'উত্তর দেওয়া হয়েছে' : 'Answered'}
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-amber-500/10">
            <p className="text-base font-extrabold text-amber-600 dark:text-amber-400">
              {unansweredCount}
            </p>
            <p className="text-[11px] text-amber-700/80 dark:text-amber-300/80">
              {language === 'bn' ? 'অনুত্তরিত' : 'Unanswered'}
            </p>
          </div>
        </div>

        <button
          id="exam-submit-paper-btn"
          type="button"
          disabled={isSubmitting || isAutoSubmitting}
          onClick={timeExpired ? onRetrySubmit : onRequestSubmit}
          className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed shadow-sm"
        >
          {isSubmitting || isAutoSubmitting ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Send className="w-4 h-4" />
          )}
          <span>
            {timeExpired
              ? language === 'bn'
                ? 'সংরক্ষিত উত্তর জমা দিন'
                : 'Submit Saved Answers'
              : language === 'bn'
              ? 'পরীক্ষা জমা দিন'
              : 'Submit Exam'}
          </span>
        </button>
      </section>
    </>
  );
};
