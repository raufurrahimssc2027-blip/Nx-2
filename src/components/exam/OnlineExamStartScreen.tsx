import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  Info,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  User,
} from 'lucide-react';
import { NexoraLogo } from '../branding/NexoraLogo';
import { resolveSubjectColorIdentity } from '../../lib/subjectColorIdentity';
import type { ExamAttemptRecord, StudentExamSummary } from '../../types';
import type { ExamSchedulePhase } from '../../lib/examLogic';

interface OnlineExamStartScreenProps {
  exam: StudentExamSummary;
  language: 'bn' | 'en';
  phase: ExamSchedulePhase;
  isAuthenticated: boolean;
  studentName: string;
  studentRoll: string;
  studentReg: string;
  existingOfficialAttempt?: ExamAttemptRecord | null;
  activeLocalAttempt?: ExamAttemptRecord | null;
  isStarting: boolean;
  startError?: string | null;
  onBack: () => void;
  onConfirmStart: () => void;
}

export const OnlineExamStartScreen: React.FC<OnlineExamStartScreenProps> = ({
  exam,
  language,
  phase,
  isAuthenticated,
  studentName,
  studentRoll,
  studentReg,
  existingOfficialAttempt,
  activeLocalAttempt,
  isStarting,
  startError,
  onBack,
  onConfirmStart,
}) => {
  const [isReadyConfirmed, setIsReadyConfirmed] = useState(false);

  const color = resolveSubjectColorIdentity(exam.subjectTitle);
  const subjectCodeDisplay = (exam.subjectCode || '').trim();
  const hasOfficialSubmitted = existingOfficialAttempt?.status === 'submitted';
  const isResuming = Boolean(activeLocalAttempt && activeLocalAttempt.status === 'in_progress');
  const isOnlineDisabled = exam.onlineExamEnabled === false;
  const isUpcoming = phase === 'upcoming';
  const isPracticeMode = hasOfficialSubmitted || phase === 'ended';
  const missingIdentity = !studentRoll.trim() || !studentReg.trim();

  const canStart =
    isAuthenticated &&
    !isOnlineDisabled &&
    !isUpcoming &&
    (isResuming || isReadyConfirmed) &&
    !isStarting;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain safe-top safe-bottom">
      <div className="max-w-2xl mx-auto px-3 sm:px-4 pt-3 pb-16 space-y-4">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            id="online-start-back-btn"
            onClick={onBack}
            disabled={isStarting}
            className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{language === 'bn' ? 'ফিরে যান' : 'Back'}</span>
          </button>
          <div className="flex items-center gap-2">
            <NexoraLogo variant="icon" size={22} />
            <span className="text-xs font-bold text-[var(--text-heading)]">
              {language === 'bn' ? 'এখানেই দিন' : 'Online Exam'}
            </span>
          </div>
        </div>

        {/* Exam header card */}
        <section
          className={`p-4 sm:p-5 rounded-2xl glass-panel border ${color.borderClass} shadow-card space-y-4`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`text-xs font-extrabold uppercase tracking-wider ${color.textAccentClass}`}>
                  {exam.subjectTitle}
                </span>
                {subjectCodeDisplay && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] font-mono font-bold text-[var(--text-heading)]">
                    #{subjectCodeDisplay}
                  </span>
                )}
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold text-[var(--text-heading)] leading-snug">
                {exam.examName}
              </h2>
              {exam.chapterTitle && (
                <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span>{exam.chapterTitle}</span>
                </p>
              )}
            </div>
            <span className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center tabular-nums">
            <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/75 border border-[var(--border-subtle)]">
              <p className="text-sm font-extrabold text-[var(--text-heading)]">{exam.totalQuestions}</p>
              <p className="text-[10px] text-[var(--text-muted)] font-medium">
                {language === 'bn' ? 'মোট প্রশ্ন' : 'Questions'}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/75 border border-[var(--border-subtle)]">
              <p className="text-sm font-extrabold text-[var(--text-heading)]">{exam.totalMarks}</p>
              <p className="text-[10px] text-[var(--text-muted)] font-medium">
                {language === 'bn' ? 'পূর্ণমান' : 'Total Marks'}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/75 border border-[var(--border-subtle)]">
              <p className="text-sm font-extrabold text-[var(--text-heading)]">
                {exam.durationMinutes} {language === 'bn' ? 'মি.' : 'min'}
              </p>
              <p className="text-[10px] text-[var(--text-muted)] font-medium">
                {language === 'bn' ? 'সময়সীমা' : 'Duration'}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/75 border border-[var(--border-subtle)]">
              <p className="text-sm font-extrabold text-red-600 dark:text-red-400">
                {exam.negativeMarking > 0 ? `-${exam.negativeMarking}` : '0'}
              </p>
              <p className="text-[10px] text-[var(--text-muted)] font-medium">
                {language === 'bn' ? 'নেগেটিভ মার্কিং' : 'Negative Mark'}
              </p>
            </div>
          </div>
        </section>

        {/* Student identity panel */}
        <section className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3">
          <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
            <User className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'পরীক্ষার্থীর তথ্য' : 'Candidate Information'}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
              <p className="text-[10px] text-[var(--text-muted)]">
                {language === 'bn' ? 'শিক্ষার্থীর নাম' : 'Student Name'}
              </p>
              <p className="font-bold text-[var(--text-heading)] truncate mt-0.5">
                {studentName || '—'}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
              <p className="text-[10px] text-[var(--text-muted)]">
                {language === 'bn' ? 'রোল নম্বর' : 'Roll Number'}
              </p>
              <p className="font-mono font-bold text-[var(--text-heading)] truncate mt-0.5">
                {studentRoll || (language === 'bn' ? 'তথ্য নেই' : 'Not set')}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
              <p className="text-[10px] text-[var(--text-muted)]">
                {language === 'bn' ? 'রেজিস্ট্রেশন নম্বর' : 'Registration Number'}
              </p>
              <p className="font-mono font-bold text-[var(--text-heading)] truncate mt-0.5">
                {studentReg || (language === 'bn' ? 'তথ্য নেই' : 'Not set')}
              </p>
            </div>
          </div>

          {missingIdentity && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {language === 'bn'
                  ? 'আপনার রোল বা রেজিস্ট্রেশন নম্বর অসম্পূর্ণ। আপনি চাইলে এখনো পরীক্ষা দিতে পারেন, তবে প্রোফাইল থেকে তথ্য হালনাগাদ করার পরামর্শ দেওয়া হলো।'
                  : 'Your Roll or Registration number is missing. You may still proceed, though updating your profile is recommended.'}
              </span>
            </div>
          )}
        </section>

        {/* Status / mode notices */}
        {isResuming ? (
          <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
            <RotateCcw className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                {language === 'bn'
                  ? 'চলমান পরীক্ষা পুনরায় শুরু হচ্ছে'
                  : 'Resuming your active attempt'}
              </p>
              <p className="opacity-90 mt-0.5 leading-relaxed">
                {language === 'bn'
                  ? 'আপনার সংরক্ষিত উত্তর ও অবশিষ্ট সময় সার্ভার ঘড়ি অনুযায়ী যাচাই করে ফিরিয়ে আনা হবে।'
                  : 'Your saved answers will be restored and remaining time will be verified against the server clock.'}
              </p>
            </div>
          </div>
        ) : isPracticeMode ? (
          <div className="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-500/25 text-xs text-sky-800 dark:text-sky-200 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              {hasOfficialSubmitted
                ? language === 'bn'
                  ? 'আপনি ইতিমধ্যে এই পরীক্ষার অফিশিয়াল অ্যাটেম্পট সম্পন্ন করেছেন। এই পরীক্ষাটি অনুশীলন হিসেবে গণ্য হবে এবং আপনার অফিশিয়াল ফলাফল বা লিডারবোর্ডে কোনো প্রভাব ফেলবে না।'
                  : 'You have already completed your official attempt. This session will be recorded as Practice and will not change your official score or leaderboard rank.'
                : language === 'bn'
                ? 'পরীক্ষার নির্ধারিত সময় শেষ হয়েছে। এটি অনুশীলন/বিলম্বিত অ্যাটেম্পট হিসেবে জমা হবে এবং অফিশিয়াল লিডারবোর্ডে যুক্ত হবে না।'
                : 'The exam deadline has passed. This attempt will count as Late Practice and will not rank on the official leaderboard.'}
            </p>
          </div>
        ) : null}

        {!isAuthenticated && (
          <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {language === 'bn'
                ? 'পরীক্ষা শুরু করতে অনুগ্রহ করে আপনার অ্যাকাউন্টে লগইন করুন।'
                : 'Please sign in to your student account before starting this exam.'}
            </span>
          </div>
        )}

        {isOnlineDisabled && (
          <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {language === 'bn'
                ? 'এই পরীক্ষার জন্য বর্তমানে অনলাইন (এখানেই দিন) মোড বন্ধ আছে।'
                : 'Online exam mode is currently disabled for this exam.'}
            </span>
          </div>
        )}

        {isUpcoming && (
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
            <Clock className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {language === 'bn'
                ? 'এই পরীক্ষাটি এখনো শুরু হয়নি। নির্ধারিত সময়ে শুরু হবে।'
                : 'This exam has not started yet. Please return at the scheduled start time.'}
            </span>
          </div>
        )}

        {/* Exam instructions */}
        <section className="p-4 sm:p-5 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-heading)] flex items-center gap-1.5">
            <Info className="w-4 h-4 text-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'পরীক্ষার নির্দেশাবলী' : 'Exam Instructions'}</span>
          </h3>
          <ul className="space-y-2 text-xs text-[var(--text-secondary)] leading-relaxed list-disc pl-4">
            <li>
              {language === 'bn'
                ? 'সকল প্রশ্ন একই পেজে উপর থেকে নিচে ক্রমানুসারে সাজানো থাকবে — আপনি স্বাভাবিকভাবে স্ক্রল করে সব প্রশ্নের উত্তর দিতে পারবেন।'
                : 'All assigned MCQ questions appear together on one continuous scrollable page.'}
            </li>
            <li>
              {language === 'bn'
                ? 'প্রতিটি প্রশ্নের জন্য শুধুমাত্র একটি অপশন নির্বাচন করা যাবে। জমা দেওয়ার আগে যেকোনো উত্তর পরিবর্তন বা মুছে ফেলা যাবে।'
                : 'Select one option per question. You may change or clear your selection anytime before final submission.'}
            </li>
            <li>
              {language === 'bn'
                ? 'পরীক্ষা শুরু করার পর সার্ভার সময় অনুযায়ী কাউন্টডাউন চালু হবে। পেজ রিফ্রেশ বা অ্যাপ বন্ধ করলেও সময় রিসেট হবে না।'
                : 'The countdown timer starts when you click Start Exam and relies on trusted server timestamps — refreshing or reopening will not reset the clock.'}
            </li>
            <li>
              {language === 'bn'
                ? 'আপনার উত্তরগুলো স্বয়ংক্রিয়ভাবে ডিভাইসে সংরক্ষিত থাকে। সময় শেষ হলে সর্বশেষ সংরক্ষিত উত্তরগুলো স্বয়ংক্রিয়ভাবে জমা হয়ে যাবে।'
                : 'Your selected answers are automatically saved locally for recovery. When time reaches zero, the exam auto-submits using your latest saved answers.'}
            </li>
            <li>
              {exam.negativeMarking > 0
                ? language === 'bn'
                  ? `প্রতিটি ভুল উত্তরের জন্য ${exam.negativeMarking} নম্বর কাটা যাবে। অনুত্তরিত প্রশ্নের জন্য কোনো নম্বর কাটা হবে না।`
                  : `Each incorrect answer deducts ${exam.negativeMarking} mark(s). Unanswered questions carry zero penalty.`
                : language === 'bn'
                ? 'এই পরীক্ষায় কোনো নেগেটিভ মার্কিং নেই।'
                : 'There is no negative marking for this exam.'}
            </li>
            <li>
              {language === 'bn'
                ? 'পরীক্ষা চলাকালীন সঠিক উত্তর দেখানো হবে না। OMR এবং এখানেই দিন — উভয় মাধ্যম মিলিয়ে শুধুমাত্র প্রথম বৈধ জমাটি অফিশিয়াল হিসেবে গণ্য হবে।'
                : 'Correct answers are never shown during the exam. Across OMR and Online modes, only your first eligible live submission counts as Official.'}
            </li>
          </ul>
        </section>

        {startError && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{startError}</span>
          </div>
        )}

        {/* Confirmation checkbox + Start button */}
        <section className="p-4 sm:p-5 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3.5 shadow-card">
          {!isResuming && (
            <label
              htmlFor="online-exam-ready-checkbox"
              className="flex items-start gap-3 cursor-pointer select-none"
            >
              <input
                id="online-exam-ready-checkbox"
                type="checkbox"
                checked={isReadyConfirmed}
                onChange={(e) => setIsReadyConfirmed(e.target.checked)}
                disabled={isStarting || !isAuthenticated || isOnlineDisabled || isUpcoming}
                className="mt-0.5 w-4 h-4 accent-[var(--brand-primary)] rounded cursor-pointer shrink-0"
              />
              <span className="text-xs font-semibold text-[var(--text-heading)] leading-relaxed">
                {language === 'bn'
                  ? 'আমি উপরের সকল নির্দেশাবলী পড়েছি এবং পরীক্ষা শুরু করার জন্য প্রস্তুত।'
                  : 'I have read all exam instructions above and confirm I am ready to start.'}
              </span>
            </label>
          )}

          <button
            id="online-exam-start-btn"
            type="button"
            disabled={!canStart}
            onClick={onConfirmStart}
            className="w-full min-h-[48px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
          >
            {isStarting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{language === 'bn' ? 'পরীক্ষা প্রস্তুত হচ্ছে...' : 'Starting Exam...'}</span>
              </>
            ) : isResuming ? (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>{language === 'bn' ? 'পরীক্ষা পুনরায় শুরু করুন' : 'Resume Exam'}</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                <span>{language === 'bn' ? 'পরীক্ষা শুরু করুন (Start Exam)' : 'Start Exam'}</span>
              </>
            )}
          </button>
        </section>
      </div>
    </div>
  );
};
