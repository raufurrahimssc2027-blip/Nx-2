import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { resolveSubjectColorIdentity } from '../../lib/subjectColorIdentity';
import { resolveExamCardActionState } from '../../lib/examLogic';
import type { ExamAttemptRecord, StudentExamSummary, SubjectColorKey } from '../../types';
import {
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileBarChart2,
  Lock,
  Play,
  RotateCcw,
  Trophy,
} from 'lucide-react';

interface ExamThumbnailBannerProps {
  examName: string;
  subjectTitle: string;
  subjectCode?: string;
  subjectColorKey?: SubjectColorKey;
  phase: 'upcoming' | 'live' | 'ended';
  aspectClassName?: string;
}

/**
 * Reusable colorful, glowing, minimal exam-style thumbnail banner.
 * - Nexora corner brand mark (matches LearnGraphicBanner)
 * - Subject-coordinated vivid ambient glow over a deep matte canvas
 * - Subtle exam-precision geometric grid & corner ticks (zero clutter)
 * - Exam name prominently centered in crisp white typography
 */
export const ExamThumbnailBanner: React.FC<ExamThumbnailBannerProps> = ({
  examName,
  subjectTitle,
  subjectCode,
  subjectColorKey,
  phase,
  aspectClassName = 'aspect-[80/38]',
}) => {
  const { language } = useLanguage();
  const color = resolveSubjectColorIdentity(subjectTitle, subjectColorKey);

  const statusText =
    phase === 'upcoming'
      ? language === 'bn'
        ? 'আসন্ন'
        : 'UPCOMING'
      : phase === 'ended'
      ? language === 'bn'
        ? 'সম্পন্ন'
        : 'ENDED'
      : language === 'bn'
      ? 'চলমান'
      : 'LIVE';

  const statusStyleClass =
    phase === 'live'
      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-100'
      : phase === 'upcoming'
      ? 'bg-amber-500/20 border-amber-300/45 text-amber-100'
      : 'bg-white/10 border-white/25 text-white/85';

  return (
    <div
      className={`relative w-full overflow-hidden select-none isolate ${aspectClassName}`}
      style={{
        backgroundColor: '#070B14',
        backgroundImage: [
          `radial-gradient(circle at 20% 18%, rgba(${color.glowRgb}, 0.58) 0%, rgba(${color.glowRgb}, 0) 56%)`,
          `radial-gradient(circle at 82% 84%, rgba(${color.glowRgbSecondary}, 0.52) 0%, rgba(${color.glowRgbSecondary}, 0) 58%)`,
          `radial-gradient(circle at 50% 50%, rgba(${color.glowRgb}, 0.24) 0%, rgba(7, 11, 20, 0) 68%)`,
          `linear-gradient(135deg, #060A14 0%, #0D1528 50%, #070C18 100%)`,
        ].join(', '),
      }}
    >
      {/* Minimal Exam-Style Precision Grid & Corner Framing SVG */}
      <svg
        viewBox="0 0 640 304"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full"
      >
        {/* Soft perspective dot/line grid */}
        <g stroke={color.accentHex} strokeOpacity="0.14" strokeWidth="1">
          <line x1="0" y1="76" x2="640" y2="76" />
          <line x1="0" y1="152" x2="640" y2="152" />
          <line x1="0" y1="228" x2="640" y2="228" />
          <line x1="128" y1="0" x2="128" y2="304" />
          <line x1="256" y1="0" x2="256" y2="304" />
          <line x1="384" y1="0" x2="384" y2="304" />
          <line x1="512" y1="0" x2="512" y2="304" />
        </g>

        {/* Minimal glowing exam-ring accent behind centered title */}
        <circle
          cx="320"
          cy="152"
          r="112"
          stroke={color.accentHex}
          strokeOpacity="0.18"
          strokeWidth="1.25"
          strokeDasharray="6 8"
        />
        <circle
          cx="320"
          cy="152"
          r="148"
          stroke="white"
          strokeOpacity="0.06"
          strokeWidth="1"
        />

        {/* Subtle OMR-inspired corner bubble cluster (purely decorative, minimal) */}
        <g opacity="0.26" fill="none" stroke={color.accentHex} strokeWidth="1.4">
          <circle cx="52" cy="248" r="5" />
          <circle cx="68" cy="248" r="5" fill={color.accentHex} fillOpacity="0.65" />
          <circle cx="84" cy="248" r="5" />
          <circle cx="100" cy="248" r="5" />
        </g>

        {/* Precision corner framing brackets */}
        <g stroke={color.accentHex} strokeOpacity="0.55" strokeWidth="1.75" strokeLinecap="round">
          <path d="M18 38 V18 H38" />
          <path d="M622 266 V286 H602" />
        </g>
      </svg>

      {/* Subtle dark vignette keeping centered exam name razor sharp */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 78% 72% at 50% 50%, rgba(4,7,14,0.18) 0%, rgba(4,7,14,0.52) 100%)',
        }}
      />

      {/* Top Inner Glowing Hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
        style={{
          background: `linear-gradient(90deg, transparent 4%, ${color.accentHex} 50%, transparent 96%)`,
          opacity: 0.78,
        }}
      />

      {/* Top Row: Subject + Code (Left) & Minimal Nexora Corner Logo (Right) */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 px-3.5 pt-3 sm:px-5 sm:pt-3.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{
              backgroundColor: color.accentHex,
              boxShadow: `0 0 10px ${color.accentHex}`,
            }}
          />
          <span className="text-[11px] font-bold tracking-wide text-white/90 truncate drop-shadow-[0_1px_4px_rgba(0,0,0,0.6)]">
            {subjectTitle}
          </span>
          {subjectCode && (
            <span className="text-[10px] font-mono text-white/70 tabular-nums shrink-0">
              #{subjectCode}
            </span>
          )}
        </div>

        <img
          src="/nexora-mark-dark.png"
          alt="Nexora"
          draggable={false}
          className="w-5 h-5 sm:w-[22px] sm:h-[22px] object-contain shrink-0 opacity-95 drop-shadow-[0_1px_6px_rgba(0,0,0,0.65)]"
        />
      </div>

      {/* CENTER: Prominent Exam Name */}
      <div className="relative z-10 flex h-full w-full flex-col items-center justify-center px-5 sm:px-8 pt-7 pb-6 text-center">
        <h4 className="w-full max-w-[92%] text-lg sm:text-[1.45rem] font-extrabold text-white leading-[1.28] tracking-[0.005em] [text-wrap:balance] break-words line-clamp-2 drop-shadow-[0_2px_14px_rgba(0,0,0,0.68)]">
          {examName}
        </h4>
        <div
          aria-hidden="true"
          className="mt-2.5 h-[3px] w-12 rounded-full"
          style={{
            backgroundColor: color.accentHex,
            boxShadow: `0 0 12px ${color.accentHex}`,
          }}
        />
      </div>

      {/* Bottom Corner Status Badge (Opposite corner from logo) */}
      <div className="pointer-events-none absolute right-3.5 bottom-3 z-10 sm:right-5">
        <span
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-bold tracking-wider backdrop-blur-xs ${statusStyleClass}`}
        >
          {phase === 'live' && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
          )}
          {statusText}
        </span>
      </div>

      {/* Bottom Glowing Accent Line */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px]"
        style={{
          background: `linear-gradient(90deg, ${color.accentHex} 0%, rgba(${color.glowRgbSecondary}, 0.9) 55%, transparent 100%)`,
          boxShadow: `0 0 12px rgba(${color.glowRgb}, 0.7)`,
        }}
      />
    </div>
  );
};

interface StudentExamCardProps {
  exam: StudentExamSummary;
  subjectColorKey?: SubjectColorKey;
  serverNowMs: number;
  officialAttempt?: ExamAttemptRecord;
  latestPracticeAttempt?: ExamAttemptRecord;
  /** Opens the Exam Entry screen showing the exact two modes: OMR & এখানেই দিন */
  onOpenExam?: (exam: StudentExamSummary) => void;
  /** Optional dedicated retake handler; falls back to onOpenExam */
  onRetake?: (exam: StudentExamSummary) => void;
  /** Optional backward-compatible direct handlers */
  onAttendOnline?: (exam: StudentExamSummary, mode: 'online' | 'omr_digital') => void;
  onViewResult?: (exam: StudentExamSummary, attempt: ExamAttemptRecord) => void;
  /** Called when user clicks Result on an ended exam with no saved result or locked-no-answers OMR */
  onViewUnavailableResult?: (
    exam: StudentExamSummary,
    reason: 'no_attempt' | 'locked_no_answers',
    attempt?: ExamAttemptRecord
  ) => void;
  onViewLeaderboard?: (exam: StudentExamSummary) => void;
}

function formatScheduleDate(iso: string, language: 'bn' | 'en'): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const StudentExamCard: React.FC<StudentExamCardProps> = ({
  exam,
  subjectColorKey,
  serverNowMs,
  officialAttempt,
  latestPracticeAttempt,
  onOpenExam,
  onRetake,
  onAttendOnline,
  onViewResult,
  onViewUnavailableResult,
  onViewLeaderboard,
}) => {
  const { language } = useLanguage();
  const color = resolveSubjectColorIdentity(exam.subjectTitle, subjectColorKey);
  const actionState = resolveExamCardActionState({
    exam,
    serverNowMs,
    officialAttempt,
    latestPracticeAttempt,
  });
  const {
    phase,
    leaderboardReady,
    isLockedOmrWithSaved,
    isLockedOmrNoAnswers,
    hasInProgressOfficial,
    hasSubmittedOfficial,
    hasSubmittedPractice,
    resultAttempt,
    resultKind,
  } = actionState;

  const handleCardOpen = () => {
    if (onOpenExam) {
      onOpenExam(exam);
    } else if (onAttendOnline && phase !== 'upcoming') {
      onAttendOnline(exam, exam.onlineExamEnabled ? 'online' : 'omr_digital');
    }
  };

  const handleTakeExamClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (onOpenExam) {
      onOpenExam(exam);
    } else if (onAttendOnline) {
      onAttendOnline(exam, exam.onlineExamEnabled ? 'online' : 'omr_digital');
    }
  };

  const handleRetakeClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (onRetake) {
      onRetake(exam);
    } else if (onOpenExam) {
      onOpenExam(exam);
    } else if (onAttendOnline) {
      onAttendOnline(exam, exam.onlineExamEnabled ? 'online' : 'omr_digital');
    }
  };

  const handleResultClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (resultAttempt && onViewResult) {
      onViewResult(exam, resultAttempt);
      return;
    }
    if (resultKind === 'locked_no_answers' && onViewUnavailableResult) {
      onViewUnavailableResult(exam, 'locked_no_answers', officialAttempt);
      return;
    }
    if (onViewUnavailableResult) {
      onViewUnavailableResult(exam, 'no_attempt');
      return;
    }
    if (onOpenExam) {
      onOpenExam(exam);
    }
  };

  const handleLeaderboardClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (onViewLeaderboard) {
      onViewLeaderboard(exam);
    }
  };

  const scheduleLabel =
    phase === 'upcoming'
      ? `${language === 'bn' ? 'শুরু:' : 'Starts:'} ${formatScheduleDate(exam.startDateTime, language)}`
      : formatScheduleDate(exam.endDateTime || exam.startDateTime, language);

  return (
    <article
      id={`student-exam-card-${exam.id}`}
      role="button"
      tabIndex={0}
      onClick={handleCardOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleCardOpen();
        }
      }}
      className={`group rounded-2xl glass-panel border ${color.borderClass} overflow-hidden shadow-card transition-[border-color,box-shadow,transform] duration-200 hover:border-opacity-90 active:scale-[0.99] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]`}
      style={{
        ['--glow-rgb' as string]: color.glowRgb,
        ['--glow-rgb-2' as string]: color.glowRgbSecondary,
        boxShadow: `0 10px 28px -12px rgba(${color.glowRgb}, 0.36)`,
      }}
    >
      {/* Colorful Glowing Exam Thumbnail with Corner Nexora Logo & Centered Exam Name */}
      <ExamThumbnailBanner
        examName={exam.examName}
        subjectTitle={exam.subjectTitle}
        subjectCode={exam.subjectCode}
        subjectColorKey={subjectColorKey}
        phase={phase}
      />

      {/* Compact Minimal Metadata & Status Footer Below Thumbnail */}
      <div className="p-3.5 sm:p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
          <p className="font-semibold text-[var(--text-heading)] truncate max-w-full">
            {exam.chapterTitle}
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
            <span>
              {exam.totalQuestions} {language === 'bn' ? 'প্রশ্ন' : 'Q'}
            </span>
            <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
            <span>
              {exam.totalMarks} {language === 'bn' ? 'নম্বর' : 'marks'}
            </span>
            <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3 text-[var(--text-muted)]" />
              {exam.durationMinutes} {language === 'bn' ? 'মি.' : 'min'}
            </span>
            {exam.negativeMarking > 0 && (
              <>
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                <span>-{exam.negativeMarking}</span>
              </>
            )}
          </div>
        </div>

        {scheduleLabel && (
          <p className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] tabular-nums">
            <Calendar className="w-3 h-3 shrink-0" />
            <span>{scheduleLabel}</span>
          </p>
        )}

        {/* Status Strip + Conditional Phase Action Buttons */}
        <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
              {hasSubmittedOfficial && officialAttempt ? (
                !leaderboardReady ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    {language === 'bn' ? 'জমা সম্পন্ন · ফলাফল প্রকাশের অপেক্ষা' : 'Submitted · Result Pending'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    {language === 'bn' ? 'ফলাফল:' : 'Result:'}{' '}
                    {officialAttempt.obtainedMarks}/{officialAttempt.totalMarks}
                  </span>
                )
              ) : hasSubmittedPractice && latestPracticeAttempt ? (
                <span className="inline-flex items-center gap-1 font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  {latestPracticeAttempt.isLateSubmission
                    ? language === 'bn'
                      ? 'অনুশীলন/বিলম্বিত:'
                      : 'Practice/Late:'
                    : language === 'bn'
                    ? 'অনুশীলন:'
                    : 'Practice:'}{' '}
                  {latestPracticeAttempt.obtainedMarks}/{latestPracticeAttempt.totalMarks}
                </span>
              ) : isLockedOmrWithSaved ? (
                <span className="inline-flex items-center gap-1 font-semibold text-indigo-500 dark:text-indigo-300">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  {leaderboardReady
                    ? language === 'bn'
                      ? 'সংরক্ষিত · ফলাফল দেখুন'
                      : 'Saved · View Result'
                    : language === 'bn'
                    ? 'সংরক্ষিত · ফলাফলের অপেক্ষা'
                    : 'Saved · Result Pending'}
                </span>
              ) : isLockedOmrNoAnswers ? (
                <span className="inline-flex items-center gap-1 font-semibold text-violet-500 dark:text-violet-300">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  {language === 'bn' ? 'প্রবেশ সম্পন্ন · ফলাফল নেই' : 'Entered · No Result'}
                </span>
              ) : hasInProgressOfficial ? (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  {language === 'bn' ? 'চলমান অ্যাটেম্পট' : 'In Progress'}
                </span>
              ) : phase === 'ended' ? (
                <span className="text-[var(--text-muted)] font-medium">
                  {language === 'bn' ? 'OMR অনুশীলন উপলব্ধ' : 'OMR available'}
                </span>
              ) : phase === 'upcoming' ? (
                <span className="text-[var(--text-muted)] font-medium">
                  {language === 'bn' ? 'নির্ধারিত সময়ে শুরু' : 'Scheduled'}
                </span>
              ) : (
                <span className={`${color.textAccentClass} font-semibold`}>
                  {language === 'bn' ? 'OMR · এখানেই দিন' : 'OMR · Online'}
                </span>
              )}
            </div>

            {phase === 'upcoming' && (
              <ChevronRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--brand-primary)] group-hover:translate-x-0.5 transition-all shrink-0" />
            )}
          </div>

          {/* LIVE EXAM: Single Primary Action Button "পরীক্ষা দিন" */}
          {phase === 'live' && (
            <button
              id={`exam-card-take-btn-${exam.id}`}
              type="button"
              onClick={handleTakeExamClick}
              className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-[var(--brand-primary)] hover:opacity-92 text-white text-xs sm:text-[13px] font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98] cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>পরীক্ষা দিন</span>
            </button>
          )}

          {/* ENDED EXAM: Exactly Three Responsive Buttons — Retake, Result, Leaderboard */}
          {phase === 'ended' && (
            <div className="grid grid-cols-[minmax(0,0.88fr)_minmax(0,0.84fr)_minmax(0,1.28fr)] gap-1.5 sm:gap-2 w-full">
              <button
                id={`exam-card-retake-btn-${exam.id}`}
                type="button"
                onClick={handleRetakeClick}
                className="min-w-0 min-h-[38px] px-1.5 sm:px-2.5 py-1.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-input)] border border-[var(--border-color)] text-[var(--text-heading)] text-[10.5px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 transition-all active:scale-[0.97] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 text-sky-500" />
                <span className="whitespace-nowrap">Retake</span>
              </button>

              <button
                id={`exam-card-result-btn-${exam.id}`}
                type="button"
                onClick={handleResultClick}
                className="min-w-0 min-h-[38px] px-1.5 sm:px-2.5 py-1.5 rounded-xl bg-[var(--brand-primary)]/12 hover:bg-[var(--brand-primary)]/20 border border-[var(--brand-primary)]/30 text-[var(--brand-primary)] text-[10.5px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 transition-all active:scale-[0.97] cursor-pointer"
              >
                <FileBarChart2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span className="whitespace-nowrap">Result</span>
              </button>

              <button
                id={`exam-card-leaderboard-btn-${exam.id}`}
                type="button"
                onClick={handleLeaderboardClick}
                className="min-w-0 min-h-[38px] px-1.5 sm:px-2.5 py-1.5 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[10.5px] sm:text-xs font-bold inline-flex items-center justify-center gap-1 transition-all active:scale-[0.97] cursor-pointer"
              >
                <Trophy className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span className="whitespace-nowrap">Leaderboard</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
};

