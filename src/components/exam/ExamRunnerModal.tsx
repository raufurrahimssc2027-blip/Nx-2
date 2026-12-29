import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { pushBackHandler } from '../../lib/backHandler';
import { NexoraLogo } from '../branding/NexoraLogo';
import { ExamThumbnailBanner } from './StudentExamCard';
import { resolveSubjectColorIdentity } from '../../lib/subjectColorIdentity';
import { getExamSchedulePhase, isLeaderboardUnlocked, toAttemptModeCode } from '../../lib/examLogic';
import { normalizeSafeOmrPdfUrl } from '../../lib/omrExamService';
import {
  NEXORA_ORIGINAL_OMR_CALIBRATION,
  buildOmrReviewRows,
  type OmrRowDetectionState,
} from '../../lib/omrScannerCalibration';
import {
  scanOmrImageFile,
  validateOmrScanMetadata,
  type OmrScanResult,
} from '../../lib/omrScannerEngine';
import {
  generateCanonicalRegistrationNumber,
  generateCanonicalRollNumber,
} from '../../lib/studentIdentity';
import {
  fetchExamLeaderboard,
  fetchExamQuestionsForStudent,
  getActiveLocalExamAttemptSync,
  persistActiveExamDraft,
  prepareInstantExamSessionSync,
  startOrResumeExamAttempt,
  submitStudentExamAttempt,
  type StudentExamQuestion,
} from '../../lib/studentExamService';
import type {
  ExamAttemptRecord,
  ExamLeaderboardEntry,
  ExamSubmissionMode,
  OmrSetCode,
  StudentExamSummary,
} from '../../types';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileText,
  HelpCircle,
  Image as ImageIcon,
  Info,
  Loader2,
  Lock,
  Printer,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Send,
  ShieldCheck,
  Trash2,
  Trophy,
  Upload,
  X,
  XCircle,
} from 'lucide-react';

const OPTION_LETTERS: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];
const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

function formatQuestionNumber(num: number, language: 'bn' | 'en'): string {
  const padded = num < 10 ? `0${num}` : String(num);
  if (language === 'bn') {
    return padded.replace(/\d/g, (d) => BN_DIGITS[Number(d)] || d);
  }
  return padded;
}

export type ExamModalMode =
  | {
      kind: 'entry';
      exam: StudentExamSummary;
      existingOfficialAttempt?: ExamAttemptRecord | null;
      latestPracticeAttempt?: ExamAttemptRecord | null;
      serverNowMsHint?: number;
    }
  | {
      kind: 'take';
      exam: StudentExamSummary;
      mode: ExamSubmissionMode;
      existingOfficialAttempt?: ExamAttemptRecord | null;
      serverNowMsHint?: number;
    }
  | { kind: 'result'; exam: StudentExamSummary; attempt: ExamAttemptRecord }
  | { kind: 'leaderboard'; exam: StudentExamSummary };

interface ExamRunnerModalProps {
  state: ExamModalMode | null;
  onClose: () => void;
  onAttemptUpdated: (attempt: ExamAttemptRecord) => void;
}

function formatSeconds(secs: number): string {
  const safe = Math.max(0, Math.floor(secs));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatDateTime(iso: string | null | undefined, language: 'bn' | 'en'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatRemainingTime(ms: number, language: 'bn' | 'en'): string {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSecs / 3600);
  const m = Math.floor((totalSecs % 3600) / 60);
  const s = totalSecs % 60;
  if (language === 'bn') {
    if (h > 0) return `${h} ঘণ্টা ${m} মিনিট ${s} সেকেন্ড`;
    if (m > 0) return `${m} মিনিট ${s} সেকেন্ড`;
    return `${s} সেকেন্ড`;
  }
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export const ExamRunnerModal: React.FC<ExamRunnerModalProps> = ({
  state,
  onClose,
  onAttemptUpdated,
}) => {
  const { language } = useLanguage();
  const { currentUser, showToast, setHideBottomNavigation } = useApp();

  // Internal active mode lets users seamlessly move from Entry -> Take -> Result
  // and from Entry -> Leaderboard -> Back to Entry
  const [internalMode, setInternalMode] = useState<ExamModalMode | null>(state);

  useEffect(() => {
    setInternalMode(state);
  }, [state]);

  const active = internalMode;

  // Take mode state (0ms instant open when embedded or cached)
  const [isLoading, setIsLoading] = useState(false);
  const [hasHydrated, setHasHydrated] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<ExamAttemptRecord | null>(null);
  const [questions, setQuestions] = useState<StudentExamQuestion[]>([]);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number | string | null>>({});
  const [timeLeftSecs, setTimeLeftSecs] = useState<number>(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitConfirmOpen, setIsSubmitConfirmOpen] = useState(false);
  const [isExitConfirmOpen, setIsExitConfirmOpen] = useState(false);
  const [resultViewAttempt, setResultViewAttempt] = useState<ExamAttemptRecord | null>(null);

  // OMR photo preview (strictly local memory — ZERO Firebase Storage uploads, released on Review)
  const [omrPreviewUrl, setOmrPreviewUrl] = useState<string | null>(null);
  const [omrFileName, setOmrFileName] = useState<string>('');
  const [omrScanResult, setOmrScanResult] = useState<OmrScanResult | null>(null);
  const [omrScanError, setOmrScanError] = useState<string | null>(null);
  const [isCheckingImage, setIsCheckingImage] = useState(false);
  const [omrStep, setOmrStep] = useState<'paper_capture' | 'review'>('paper_capture');
  const [omrRowFlags, setOmrRowFlags] = useState<Record<string, OmrRowDetectionState>>({});
  const omrFileInputRef = useRef<HTMLInputElement | null>(null);
  const omrCameraInputRef = useRef<HTMLInputElement | null>(null);

  // Leaderboard state
  const [lbLocked, setLbLocked] = useState(false);
  const [lbUnlocksAt, setLbUnlocksAt] = useState('');
  const [lbEntries, setLbEntries] = useState<ExamLeaderboardEntry[]>([]);

  // Live timer for official schedule countdown
  const [nowMsLive, setNowMsLive] = useState<number>(Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNowMsLive(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Guards against duplicate submission & timer drift on backgrounding
  const autoSubmitDoneRef = useRef(false);
  const submitInFlightRef = useRef(false);
  const clockOffsetMsRef = useRef(0);

  // Clean up object URLs on unmount or replacement
  useEffect(() => {
    return () => {
      if (omrPreviewUrl && omrPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(omrPreviewUrl);
      }
    };
  }, [omrPreviewUrl]);

  // Hide bottom navigation and lock background scroll while full-page exam modal is open
  useEffect(() => {
    if (!active) return;
    setHideBottomNavigation(true);
    const rootEl = document.documentElement;
    rootEl.classList.add('nexora-modal-open');
    return () => {
      setHideBottomNavigation(false);
      rootEl.classList.remove('nexora-modal-open');
    };
  }, [Boolean(active), setHideBottomNavigation]);

  // Android hardware back press handling
  useEffect(() => {
    if (!active) return;
    return pushBackHandler(() => {
      if (active.kind === 'take' && !resultViewAttempt && !loadError && questions.length > 0) {
        if (isSubmitConfirmOpen) {
          setIsSubmitConfirmOpen(false);
        } else {
          setIsExitConfirmOpen((prev) => !prev);
        }
        return true;
      }
      if (
        (active.kind === 'leaderboard' || active.kind === 'result') &&
        state?.kind === 'entry'
      ) {
        setInternalMode(state);
        setResultViewAttempt(null);
        return true;
      }
      onClose();
      return true;
    });
  }, [active, state, resultViewAttempt, loadError, questions.length, isSubmitConfirmOpen, onClose]);

  // Hydrate active mode synchronously BEFORE browser paint (0ms instant start)
  useLayoutEffect(() => {
    if (!active) {
      setHasHydrated(false);
      return;
    }

    setLoadError(null);
    setResultViewAttempt(null);
    setIsSubmitConfirmOpen(false);
    setIsExitConfirmOpen(false);
    autoSubmitDoneRef.current = false;
    submitInFlightRef.current = false;

    let cancelled = false;

    if (active.kind === 'entry') {
      setIsLoading(false);
      setHasHydrated(true);
      setAttempt(null);
      setQuestions([]);
      setSelectedAnswers({});
      return;
    }

    if (active.kind === 'result') {
      setResultViewAttempt(active.attempt);
      setIsLoading(false);
      setHasHydrated(true);
      return;
    }

    if (active.kind === 'leaderboard') {
      setIsLoading(true);
      setHasHydrated(true);
      setLbEntries([]);
      setLbLocked(false);
      fetchExamLeaderboard(active.exam)
        .then((res) => {
          if (cancelled) return;
          setLbLocked(res.locked);
          setLbUnlocksAt(res.unlocksAt);
          setLbEntries(res.entries);
        })
        .catch((err: any) => {
          if (cancelled) return;
          setLoadError(err?.message || 'Could not load leaderboard.');
        })
        .finally(() => {
          if (!cancelled) setIsLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    // kind === 'take': reset OMR preview & step when starting a new session
    setOmrPreviewUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    setOmrFileName('');
    setOmrScanResult(null);
    setOmrScanError(null);
    setOmrStep('paper_capture');
    setOmrRowFlags({});

    const serverHint =
      typeof active.serverNowMsHint === 'number' && Number.isFinite(active.serverNowMsHint)
        ? active.serverNowMsHint
        : Date.now();
    clockOffsetMsRef.current = serverHint - Date.now();

    // Try 0ms synchronous bootstrap first
    const instant = prepareInstantExamSessionSync({
      exam: active.exam,
      mode: active.mode,
      studentName: currentUser?.name || currentUser?.displayName || 'Student',
      studentAccountNumber: currentUser?.accountNumber,
      studentRegistrationNumber: currentUser?.registrationNumber,
      studentAvatarUrl: currentUser?.avatarUrl || currentUser?.photoURL,
      existingOfficialAttempt: active.existingOfficialAttempt,
      serverNowMsHint: serverHint,
    });

    if (instant) {
      setAttempt(instant.attempt);
      setQuestions(instant.questions);
      setSelectedAnswers(instant.selectedAnswers);
      setTimeLeftSecs(instant.timeLeftSecs);
      setIsLoading(false);
      setHasHydrated(true);
      return () => {
        cancelled = true;
      };
    }

    // Fallback when questions are not embedded or cached locally yet
    setIsLoading(true);
    setHasHydrated(false);
    setAttempt(null);
    setQuestions([]);
    setSelectedAnswers({});

    (async () => {
      try {
        const startRes = await startOrResumeExamAttempt({
          exam: active.exam,
          mode: active.mode,
          studentName: currentUser?.name || currentUser?.displayName || 'Student',
          studentAccountNumber: currentUser?.accountNumber,
          studentRegistrationNumber: currentUser?.registrationNumber,
          studentAvatarUrl: currentUser?.avatarUrl || currentUser?.photoURL,
          existingOfficialAttempt: active.existingOfficialAttempt,
          serverNowMsHint: serverHint,
        });
        if (cancelled) return;

        clockOffsetMsRef.current = startRes.serverNowMs - Date.now();

        const qRes = await fetchExamQuestionsForStudent({
          exam: active.exam,
          setCode: startRes.attempt.setCode,
        });
        if (cancelled) return;

        let initialAnswers: Record<string, number | string | null> = {
          ...(startRes.attempt.selectedAnswers || {}),
        };
        try {
          const localKey = `nexora_exam_draft_${startRes.attempt.studentUid}_${startRes.attempt.id}`;
          const raw = window.localStorage.getItem(localKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.selectedAnswers && typeof parsed.selectedAnswers === 'object') {
              initialAnswers = { ...initialAnswers, ...parsed.selectedAnswers };
            }
          }
        } catch {
          // ignore
        }

        const deadlineMs = startRes.attempt.deadlineAt
          ? new Date(startRes.attempt.deadlineAt).getTime()
          : startRes.serverNowMs + active.exam.durationMinutes * 60 * 1000;
        const remaining = Math.max(0, Math.round((deadlineMs - startRes.serverNowMs) / 1000));

        setAttempt(startRes.attempt);
        setQuestions(qRes.questions);
        setSelectedAnswers(initialAnswers);
        setTimeLeftSecs(remaining);
      } catch (err: any) {
        if (!cancelled) setLoadError(err?.message || 'Unable to start exam.');
      } finally {
        if (!cancelled) {
          setIsLoading(false);
          setHasHydrated(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [active]);

  // Countdown timer driven by real deadline timestamp delta (resilient to tab switching / backgrounding)
  useEffect(() => {
    if (!active || active.kind !== 'take' || !attempt || resultViewAttempt || isLoading) return;

    const deadlineMs = attempt.deadlineAt
      ? new Date(attempt.deadlineAt).getTime()
      : Date.now() + clockOffsetMsRef.current + active.exam.durationMinutes * 60 * 1000;

    const tick = () => {
      const approxServerNow = Date.now() + clockOffsetMsRef.current;
      const remaining = Math.max(0, Math.ceil((deadlineMs - approxServerNow) / 1000));
      setTimeLeftSecs(remaining);
      if (remaining <= 0 && !autoSubmitDoneRef.current && !submitInFlightRef.current) {
        autoSubmitDoneRef.current = true;
        void handleSubmit();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, attempt, resultViewAttempt, isLoading]);

  const answeredCount = useMemo(() => {
    return Object.values(selectedAnswers).filter(
      (v) => v !== null && v !== undefined && v !== ''
    ).length;
  }, [selectedAnswers]);

  const studentIdDisplay = (currentUser?.accountNumber || '').trim();
  const studentRollDisplay = (
    currentUser?.rollNumber ||
    generateCanonicalRollNumber(currentUser?.email, currentUser?.uid)
  ).trim();
  const studentRegDisplay = (
    currentUser?.registrationNumber ||
    generateCanonicalRegistrationNumber(currentUser?.email, currentUser?.uid)
  ).trim();

  const omrValidation = useMemo(() => {
    if (!active || active.kind !== 'take' || !attempt || attempt.mode !== 'omr_digital') {
      return null;
    }
    return validateOmrScanMetadata({
      scan: omrScanResult,
      profileRollNumber: studentRollDisplay,
      profileRegistrationNumber: studentRegDisplay,
      expectedSubjectCode: active.exam.subjectCode,
      assignedSetCode: attempt.setCode,
      language,
    });
  }, [
    active,
    attempt,
    omrScanResult,
    studentRollDisplay,
    studentRegDisplay,
    language,
  ]);

  if (!active) return null;

  const exam = active.exam;
  const color = resolveSubjectColorIdentity(exam.subjectTitle);
  const isOmrMode = attempt?.mode === 'omr_digital';
  const totalCount = questions.length || exam.totalQuestions || 0;
  const unansweredCount = Math.max(0, totalCount - answeredCount);
  const isLowTime = timeLeftSecs > 0 && timeLeftSecs <= 60;
  const subjectCodeDisplay = (exam.subjectCode || '').trim();

  const handleSelectOption = (key: string, value: number | string) => {
    setSelectedAnswers((prev) => {
      const next = { ...prev, [key]: value };
      if (attempt) {
        // Strictly local React state + synchronous localStorage — ZERO Firestore writes per tap
        persistActiveExamDraft(attempt, next);
      }
      return next;
    });
  };

  const handleOmrFileSelected = async (file: File | null | undefined) => {
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) {
      showToast(
        language === 'bn'
          ? 'অনুগ্রহ করে একটি বৈধ ছবি নির্বাচন করুন (JPG/PNG)।'
          : 'Please select a valid image file (JPG/PNG).',
        'error'
      );
      return;
    }

    const url = URL.createObjectURL(file);
    setOmrPreviewUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return url;
    });
    setOmrFileName(file.name);
    setOmrScanError(null);
    setIsCheckingImage(true);

    const activeQuestionCount = Math.min(40, Math.max(1, totalCount || exam.totalQuestions || 40));

    try {
      const scanRes = await scanOmrImageFile(file, {
        totalQuestions: activeQuestionCount,
        language,
      });

      setOmrScanResult(scanRes);

      if (!scanRes.ok) {
        const msg =
          scanRes.errorMessage ||
          (language === 'bn'
            ? 'OMR শিটটি শনাক্ত করা যায়নি। পুনরায় স্পষ্ট ছবি তুলুন।'
            : 'Could not decode OMR sheet. Please retake a clearer photo.');
        setOmrScanError(msg);
        showToast(msg, 'error');
        return;
      }

      // Extract active MCQ rows 1..N (unused rows >N strictly excluded)
      const nextAnswers: Record<string, number | string | null> = {};
      const nextFlags: Record<string, OmrRowDetectionState> = {};
      for (let q = 1; q <= activeQuestionCount; q++) {
        const posKey = String(q);
        nextAnswers[posKey] = scanRes.selectedAnswers[posKey] ?? null;
        const st = scanRes.rowStates[posKey];
        if (st === 'unclear' || st === 'multiple_marked') {
          nextFlags[posKey] = st;
        }
      }

      let updatedAttempt = attempt;
      if (attempt && scanRes.setCodeValid && scanRes.setCode && scanRes.setCode !== attempt.setCode) {
        updatedAttempt = { ...attempt, setCode: scanRes.setCode };
        setAttempt(updatedAttempt);
        void fetchExamQuestionsForStudent({ exam, setCode: scanRes.setCode })
          .then((qRes) => {
            if (Array.isArray(qRes?.questions) && qRes.questions.length > 0) {
              setQuestions(qRes.questions);
            }
          })
          .catch(() => {
            // Non-blocking: server grading always resolves canonical questionSets[setCode]
          });
      }

      setSelectedAnswers(nextAnswers);
      setOmrRowFlags(nextFlags);
      if (updatedAttempt) {
        persistActiveExamDraft(updatedAttempt, nextAnswers);
      }

      // Strictly release captured photo from local memory before entering the photo-free Review Screen
      setOmrPreviewUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return null;
      });
      setOmrFileName('');
      setOmrScanError(null);
      setOmrStep('review');
    } catch (err: any) {
      const msg =
        err?.message ||
        (language === 'bn'
          ? 'ছবিটি প্রসেস করা যায়নি। পুনরায় ছবি তুলুন।'
          : 'Failed to process image. Please retake.');
      setOmrScanError(msg);
      showToast(msg, 'error');
    } finally {
      setIsCheckingImage(false);
    }
  };

  const handleSubmit = async () => {
    if (!attempt || submitInFlightRef.current || isSubmitting || resultViewAttempt) return;
    submitInFlightRef.current = true;
    setIsSubmitConfirmOpen(false);
    setIsSubmitting(true);
    try {
      const finalized = await submitStudentExamAttempt({
        exam,
        attempt,
        questions,
        selectedAnswers,
        studentName: currentUser?.name || currentUser?.displayName || 'Student',
        studentAccountNumber: studentIdDisplay || currentUser?.accountNumber,
        studentRegistrationNumber: studentRegDisplay || currentUser?.registrationNumber,
        studentAvatarUrl: currentUser?.avatarUrl || currentUser?.photoURL,
      });
      setResultViewAttempt(finalized);
      onAttemptUpdated(finalized);
      showToast(
        finalized.attemptType === 'official'
          ? language === 'bn'
            ? 'পরীক্ষা সফলভাবে জমা হয়েছে!'
            : 'Official exam submitted successfully!'
          : finalized.isLateSubmission
          ? language === 'bn'
            ? 'বিলম্বিত অনুশীলন জমা সম্পন্ন হয়েছে (লিডারবোর্ড-বহির্ভূত)।'
            : 'Late practice attempt submitted (not ranked on leaderboard).'
          : language === 'bn'
          ? 'অনুশীলন জমা সম্পন্ন হয়েছে!'
          : 'Practice attempt completed!',
        'success'
      );
    } catch (err: any) {
      submitInFlightRef.current = false;
      showToast(
        language === 'bn'
          ? `${err?.message || 'নেটওয়ার্ক সমস্যার কারণে জমা দেওয়া যায়নি।'} আপনার যাচাই করা উত্তরগুলো সংরক্ষিত আছে — আবার চেষ্টা করুন।`
          : `${err?.message || 'Failed to submit exam.'} Your reviewed answers are preserved — please retry.`,
        'error'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExitRequest = () => {
    if (active.kind === 'take' && attempt && !resultViewAttempt && !loadError && !isLoading) {
      setIsExitConfirmOpen(true);
      return;
    }
    if ((active.kind === 'leaderboard' || active.kind === 'result') && state?.kind === 'entry') {
      setInternalMode(state);
      setResultViewAttempt(null);
      return;
    }
    onClose();
  };

  const handleLaunchMode = (mode: ExamSubmissionMode) => {
    const existingOfficial =
      active.kind === 'entry'
        ? active.existingOfficialAttempt || null
        : active.kind === 'take'
        ? active.existingOfficialAttempt || null
        : null;
    const serverHint =
      active.kind === 'entry' || active.kind === 'take' ? active.serverNowMsHint : undefined;

    setInternalMode({
      kind: 'take',
      exam,
      mode,
      existingOfficialAttempt: existingOfficial,
      serverNowMsHint: serverHint,
    });
  };

  const safeOmrPdfUrl = normalizeSafeOmrPdfUrl(exam.omrPdfUrl);

  const handleOpenOmrReviewStep = () => {
    // Strictly release local image preview when transitioning to the photo-free Review Screen
    setOmrPreviewUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    setOmrFileName('');
    setOmrStep('review');
  };

  const handleClearOmrRow = (posKey: string) => {
    setSelectedAnswers((prev) => {
      const next = { ...prev, [posKey]: null };
      if (attempt) persistActiveExamDraft(attempt, next);
      return next;
    });
    setOmrRowFlags((prev) => {
      const copy = { ...prev };
      delete copy[posKey];
      return copy;
    });
  };

  // Entry view derived state
  const entryServerNow =
    active.kind === 'entry' && typeof active.serverNowMsHint === 'number'
      ? active.serverNowMsHint
      : Date.now();
  const entryPhase = getExamSchedulePhase(exam, entryServerNow);
  const entryLeaderboardReady = isLeaderboardUnlocked(exam, entryServerNow);
  const entryOfficial = active.kind === 'entry' ? active.existingOfficialAttempt : null;
  const entryPractice = active.kind === 'entry' ? active.latestPracticeAttempt : null;
  const entryLocalDraft =
    active.kind === 'entry' && currentUser?.uid
      ? getActiveLocalExamAttemptSync(currentUser.uid, exam.id)
      : null;
  const hasOfficialSubmitted = entryOfficial?.status === 'submitted';
  const hasPracticeSubmitted = entryPractice?.status === 'submitted';
  const isPracticeOrLateNext = hasOfficialSubmitted || entryPhase === 'ended';

  const resultModeCode = resultViewAttempt
    ? resultViewAttempt.attemptMode || toAttemptModeCode(resultViewAttempt.mode)
    : 'ONLINE';

  const endLimitMs = exam?.endDateTime ? new Date(exam.endDateTime).getTime() : 0;
  const isOfficialScheduleActive =
    resultViewAttempt?.attemptType === 'official' &&
    Number.isFinite(endLimitMs) &&
    endLimitMs > nowMsLive;
  const scheduleRemainingMs = Math.max(0, endLimitMs - nowMsLive);

  const modalContent = (
    <div
      id="exam-engine-fullscreen"
      className="fixed inset-0 z-[90] h-[100dvh] w-full flex flex-col overflow-hidden bg-[var(--bg-main)] isolate"
      role="region"
      aria-label={exam.examName}
    >
      {/* ===================== RESULT VIEW ===================== */}
      {resultViewAttempt ? (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain safe-top safe-bottom">
          <div className="max-w-2xl mx-auto px-3 sm:px-4 pt-3 pb-16 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleExitRequest}
              className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{language === 'bn' ? 'ফিরে যান' : 'Back'}</span>
            </button>

            <div className="flex items-center gap-2 min-w-0">
              {subjectCodeDisplay && (
                <span className="px-2 py-0.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-mono font-bold shrink-0">
                  {subjectCodeDisplay}
                </span>
              )}
              <span className="text-xs font-bold text-[var(--text-heading)] truncate">
                {exam.examName}
              </span>
            </div>
          </div>

          {isOfficialScheduleActive ? (
            /* ===================== SUBMITTED & RESULT PENDING COUNTDOWN VIEW ===================== */
            <div className="p-6 sm:p-8 rounded-3xl glass-panel border border-emerald-500/30 shadow-lg text-center space-y-5 card-ambient-glow">
              <div className="w-16 h-16 mx-auto rounded-3xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shadow-md">
                <CheckCircle2 className="w-9 h-9" />
              </div>

              <div className="space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  {language === 'bn' ? 'পরীক্ষা সফলভাবে জমা হয়েছে' : 'Exam Submitted Successfully'}
                </span>
                <h3 className="text-xl sm:text-2xl font-black text-[var(--text-heading)]">
                  {language === 'bn' ? 'আপনার উত্তরপত্র গৃহীত হয়েছে!' : 'Your Answers Are Submitted!'}
                </h3>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
                  {language === 'bn'
                    ? 'আপনার উত্তরপত্র সুরক্ষিতভাবে সিস্টেমে রেকর্ড করা হয়েছে। অফিশিয়াল পরীক্ষার সময় শেষ হওয়ার পর স্বয়ংক্রিয়ভাবে আপনার সম্পূর্ণ ফলাফল ও উত্তর প্রকাশিত হবে।'
                    : 'Your answers have been securely recorded. Full scores, rankings, and explanations will be released once the official exam window ends.'}
                </p>
              </div>

              {/* Prominent Live Countdown Card */}
              <div className="p-4 sm:p-5 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                <div className="flex items-center justify-center gap-2 text-amber-700 dark:text-amber-300 text-xs font-bold uppercase tracking-wider">
                  <Clock className="w-4 h-4 text-amber-600" />
                  <span>{language === 'bn' ? 'অফিশিয়াল পরীক্ষার সময় শেষ হতে বাকি' : 'Exam Ends In'}</span>
                </div>
                <div className="text-2xl sm:text-3xl font-black font-mono text-amber-600 dark:text-amber-400 tabular-nums">
                  {formatRemainingTime(scheduleRemainingMs, language)}
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {language === 'bn' ? 'ফলাফল ও মেধা তালিকা প্রকাশের সময়:' : 'Result Release Time:'}{' '}
                  <span className="font-semibold text-[var(--text-heading)]">
                    {formatDateTime(exam.endDateTime, language)}
                  </span>
                </p>
              </div>

              {/* Identity & Exam Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-left text-xs">
                <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/80 border border-[var(--border-color)]">
                  <span className="text-[10px] text-[var(--text-muted)] block">{language === 'bn' ? 'শিক্ষার্থী' : 'Student'}</span>
                  <span className="font-bold text-[var(--text-heading)] truncate block">{resultViewAttempt.studentName}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/80 border border-[var(--border-color)]">
                  <span className="text-[10px] text-[var(--text-muted)] block">{language === 'bn' ? 'রোল / আইডি' : 'Roll / ID'}</span>
                  <span className="font-bold font-mono text-[var(--text-heading)] truncate block">{studentRollDisplay || resultViewAttempt.studentAccountNumber}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/80 border border-[var(--border-color)]">
                  <span className="text-[10px] text-[var(--text-muted)] block">{language === 'bn' ? 'সেট কোড' : 'Set Code'}</span>
                  <span className="font-bold font-mono text-emerald-600 dark:text-emerald-400 block">Set {resultViewAttempt.setCode}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/80 border border-[var(--border-color)]">
                  <span className="text-[10px] text-[var(--text-muted)] block">{language === 'bn' ? 'মাধ্যম' : 'Mode'}</span>
                  <span className="font-bold text-[var(--brand-primary)] block">{resultModeCode === 'OMR' ? 'OMR' : 'অনলাইন'}</span>
                </div>
              </div>

              {/* Informative Guidance Banner */}
              <div className="p-3.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-secondary)] flex items-start gap-2.5 text-left">
                <Info className="w-4 h-4 text-[var(--brand-primary)] shrink-0 mt-0.5" />
                <p className="leading-relaxed text-[11px]">
                  {language === 'bn'
                    ? 'পরীক্ষা চলাকালীন সততা বজায় রাখতে রেজাল্ট সাময়িকভাবে স্থগিত রাখা হয়েছে। উপরে প্রদর্শিত সময় শেষ হলে স্বয়ংক্রিয়ভাবে রেজাল্ট আনলক হবে। আপনি নির্দ্বিধায় অন্য পেজে যেতে পারেন এবং সময় শেষ হলে পুনরায় এখানে এসে রেজাল্ট ও মেধা তালিকা দেখতে পারবেন।'
                    : 'To maintain exam integrity while peers are taking the exam, solutions and scores remain locked until the exam period closes. You may exit and return anytime after the scheduled end time.'}
                </p>
              </div>

              {/* Actions */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setNowMsLive(Date.now());
                    if (Date.now() >= endLimitMs) {
                      showToast(language === 'bn' ? 'পরীক্ষার সময় সম্পন্ন হয়েছে! ফলাফল আনলক হচ্ছে...' : 'Exam finished! Revealing results...', 'success');
                    } else {
                      showToast(
                        language === 'bn'
                          ? `পরীক্ষার সময় শেষ হতে এখনো ${formatRemainingTime(Math.max(0, endLimitMs - Date.now()), language)} বাকি আছে। নির্ধারিত সময় শেষ হলে এসে চেক করুন।`
                          : `Exam is still in progress. ${formatRemainingTime(Math.max(0, endLimitMs - Date.now()), language)} remaining.`,
                        'info'
                      );
                    }
                  }}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-heading)] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95"
                >
                  <RefreshCw className="w-4 h-4 text-amber-500" />
                  <span>{language === 'bn' ? 'ফলাফল চেক করুন' : 'Check for Result'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleExitRequest}
                  className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[var(--brand-primary)] hover:opacity-90 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-md"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{language === 'bn' ? 'কোর্স পরীক্ষায় ফিরে যান' : 'Back to Course Exams'}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="p-5 sm:p-6 rounded-2xl glass-panel border border-[var(--border-color)] shadow-sm text-center space-y-4 card-ambient-glow">
            {/* Attempt Classification & Mode Strip */}
            <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-bold">
              <span
                className={`px-2.5 py-1 rounded-lg border ${
                  resultViewAttempt.attemptType === 'official'
                    ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : resultViewAttempt.isLateSubmission
                    ? 'bg-amber-500/12 border-amber-500/30 text-amber-700 dark:text-amber-300'
                    : 'bg-sky-500/12 border-sky-500/30 text-sky-700 dark:text-sky-300'
                }`}
              >
                {resultViewAttempt.attemptType === 'official'
                  ? language === 'bn'
                    ? 'অফিশিয়াল ফলাফল'
                    : 'Official Attempt'
                  : resultViewAttempt.isLateSubmission
                  ? language === 'bn'
                    ? 'অনুশীলন / বিলম্বিত'
                    : 'Practice / Late'
                  : language === 'bn'
                  ? 'অনুশীলন ফলাফল'
                  : 'Practice Attempt'}
              </span>

              <span className="px-2.5 py-1 rounded-lg border border-[var(--border-color)] bg-[var(--surface-secondary)] text-[var(--text-heading)]">
                {resultModeCode === 'OMR' ? 'OMR' : language === 'bn' ? 'এখানেই দিন (ONLINE)' : 'ONLINE'}
              </span>

              <span
                className={`px-2.5 py-1 rounded-lg border ${
                  resultViewAttempt.leaderboardEligible ?? resultViewAttempt.attemptType === 'official'
                    ? 'bg-violet-500/12 border-violet-500/30 text-violet-700 dark:text-violet-300'
                    : 'bg-[var(--surface-secondary)] border-[var(--border-color)] text-[var(--text-muted)]'
                }`}
              >
                {resultViewAttempt.leaderboardEligible ?? resultViewAttempt.attemptType === 'official'
                  ? language === 'bn'
                    ? 'লিডারবোর্ড যোগ্য'
                    : 'Leaderboard Eligible'
                  : language === 'bn'
                  ? 'লিডারবোর্ড-বহির্ভূত'
                  : 'Not Ranked'}
              </span>
            </div>

            <div>
              <p className="text-xs text-[var(--text-secondary)]">
                {language === 'bn' ? 'চূড়ান্ত প্রাপ্ত নম্বর' : 'Final Score'}
              </p>
              <p className="text-4xl font-extrabold text-[var(--brand-primary)] tabular-nums mt-0.5">
                {resultViewAttempt.obtainedMarks}{' '}
                <span className="text-lg font-semibold text-[var(--text-muted)]">
                  / {resultViewAttempt.totalMarks}
                </span>
              </p>
              <p className="text-xs text-[var(--text-secondary)] tabular-nums mt-1">
                {resultViewAttempt.percentage}% · {formatSeconds(resultViewAttempt.timeTakenSeconds)}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2.5 pt-2 border-t border-[var(--border-subtle)] text-xs tabular-nums">
              <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 mx-auto mb-0.5" />
                <p className="font-extrabold text-base">{resultViewAttempt.correctCount}</p>
                <p className="text-[11px]">{language === 'bn' ? 'সঠিক' : 'Correct'}</p>
              </div>
              <div className="p-3 rounded-xl bg-red-500/10 text-red-600 dark:text-red-300">
                <XCircle className="w-4 h-4 mx-auto mb-0.5" />
                <p className="font-extrabold text-base">{resultViewAttempt.wrongCount}</p>
                <p className="text-[11px]">{language === 'bn' ? 'ভুল' : 'Wrong'}</p>
              </div>
              <div className="p-3 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-300">
                <HelpCircle className="w-4 h-4 mx-auto mb-0.5" />
                <p className="font-extrabold text-base">{resultViewAttempt.skippedCount}</p>
                <p className="text-[11px]">{language === 'bn' ? 'অনুত্তরিত' : 'Unanswered'}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-[var(--border-subtle)] text-left text-[11px]">
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[var(--text-muted)]">{language === 'bn' ? 'পরীক্ষা আইডি' : 'Exam ID'}</p>
                <p className="font-mono font-bold text-[var(--text-heading)] truncate">{exam.id}</p>
              </div>
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[var(--text-muted)]">{language === 'bn' ? 'শিক্ষার্থী আইডি' : 'Student ID'}</p>
                <p className="font-mono font-bold text-[var(--text-heading)] truncate">
                  {resultViewAttempt.studentAccountNumber || studentIdDisplay}
                </p>
              </div>
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[var(--text-muted)]">{language === 'bn' ? 'নেগেটিভ কর্তন' : 'Negative Marks'}</p>
                <p className="font-bold text-red-600 dark:text-red-400 tabular-nums">
                  {resultViewAttempt.negativeDeduction > 0 ? `-${resultViewAttempt.negativeDeduction}` : '0'}
                </p>
              </div>
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[var(--text-muted)]">{language === 'bn' ? 'জমার সময়' : 'Submitted At'}</p>
                <p className="font-semibold text-[var(--text-heading)] truncate tabular-nums">
                  {formatDateTime(resultViewAttempt.submittedAt || resultViewAttempt.updatedAt, language)}
                </p>
              </div>
            </div>
          </div>

          {Array.isArray(resultViewAttempt.questionResults) &&
            resultViewAttempt.questionResults.length > 0 && (
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-[var(--text-secondary)] uppercase tracking-wider px-1">
                  {language === 'bn' ? 'উত্তর পর্যালোচনা' : 'Answer Review'}
                </h4>
                {resultViewAttempt.questionResults.map((r) => (
                  <div
                    key={`${r.questionId}_${r.position}`}
                    className="p-4 rounded-2xl border border-[var(--border-color)] glass-panel space-y-1.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-[var(--text-heading)] leading-snug text-sm">
                        {formatQuestionNumber(r.position, language)}. {r.question}
                      </p>
                      <span
                        className={`text-[11px] font-bold shrink-0 ${
                          r.isSkipped
                            ? 'text-amber-500'
                            : r.isCorrect
                            ? 'text-emerald-500'
                            : 'text-red-500'
                        }`}
                      >
                        {r.isSkipped
                          ? language === 'bn'
                            ? 'অনুত্তরিত'
                            : 'Unanswered'
                          : r.isCorrect
                          ? language === 'bn'
                            ? 'সঠিক'
                            : 'Correct'
                          : language === 'bn'
                          ? 'ভুল'
                          : 'Incorrect'}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                      {language === 'bn' ? 'আপনার উত্তর:' : 'Yours:'}{' '}
                      <strong className="text-[var(--text-heading)]">
                        {r.selectedAnswer || '—'}
                      </strong>{' '}
                      · {language === 'bn' ? 'সঠিক:' : 'Correct:'}{' '}
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        {r.correctAnswer}
                      </strong>
                    </p>
                    {r.explanation && (
                      <p className="text-xs text-[var(--text-secondary)] pt-1.5 border-t border-[var(--border-subtle)] leading-relaxed">
                        <span className="font-bold">
                          {language === 'bn' ? 'ব্যাখ্যা: ' : 'Explanation: '}
                        </span>
                        {r.explanation}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
            </>
          )}
        </div>
        </div>
      ) : active.kind === 'leaderboard' ? (
        /* ===================== LEADERBOARD VIEW ===================== */
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain safe-top safe-bottom">
          <div className="max-w-2xl mx-auto px-3 sm:px-4 pt-3 pb-16 space-y-4">
          <div className="p-3.5 sm:p-4 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-sm flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              <button
                type="button"
                onClick={handleExitRequest}
                aria-label="Back"
                className="w-8 h-8 rounded-xl bg-[var(--surface-secondary)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              {subjectCodeDisplay && (
                <span className="px-2 py-0.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-mono font-bold tabular-nums shrink-0">
                  {subjectCodeDisplay}
                </span>
              )}
              <h3 className="text-sm font-bold text-[var(--text-heading)] truncate">
                {exam.examName}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-8 h-8 rounded-xl bg-[var(--surface-secondary)] hover:bg-red-500/10 hover:text-red-500 transition-colors flex items-center justify-center text-[var(--text-primary)] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 rounded-2xl glass-panel border border-[var(--border-color)]">
            {isLoading ? (
              <div className="py-12 flex justify-center">
                <Loader2 className="w-7 h-7 animate-spin text-[var(--brand-primary)]" />
              </div>
            ) : loadError ? (
              <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 text-xs flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{loadError}</span>
              </div>
            ) : lbLocked ? (
              <div className="py-12 px-4 text-center space-y-2">
                <Lock className="w-9 h-9 mx-auto text-amber-500" />
                <h4 className="text-base font-bold text-[var(--text-heading)]">
                  {language === 'bn' ? 'লিডারবোর্ড এখনো লক করা আছে' : 'Leaderboard is locked'}
                </h4>
                <p className="text-xs text-[var(--text-secondary)]">
                  {language === 'bn'
                    ? `পরীক্ষার নির্ধারিত সময় শেষ হলে (${formatDateTime(lbUnlocksAt, language)}) লিডারবোর্ড প্রকাশিত হবে।`
                    : `Unlocks after the exam deadline (${formatDateTime(lbUnlocksAt, language)}).`}
                </p>
              </div>
            ) : lbEntries.length === 0 ? (
              <div className="py-12 text-center space-y-2 text-[var(--text-secondary)]">
                <Trophy className="w-9 h-9 mx-auto text-[var(--text-muted)]" />
                <p className="text-sm font-semibold">
                  {language === 'bn'
                    ? 'এখনো কোনো অফিশিয়াল ফলাফল জমা হয়নি।'
                    : 'No official submissions yet.'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {lbEntries.map((entry) => {
                  const isMe = currentUser?.uid === entry.studentUid;
                  return (
                    <div
                      key={entry.studentUid}
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
                        isMe
                          ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)]/40'
                          : 'bg-[var(--surface-secondary)]/60 border-[var(--border-color)]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-lg text-xs font-extrabold flex items-center justify-center shrink-0 tabular-nums ${
                            entry.rank === 1
                              ? 'bg-amber-500 text-slate-950'
                              : entry.rank === 2
                              ? 'bg-slate-300 text-slate-900'
                              : entry.rank === 3
                              ? 'bg-amber-700 text-white'
                              : 'bg-[var(--surface-primary)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {entry.rank}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[var(--text-heading)] truncate">
                            {entry.studentName}
                            {isMe ? (language === 'bn' ? ' (আপনি)' : ' (You)') : ''}
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)] tabular-nums truncate">
                            {entry.studentAccountNumber} · {formatSeconds(entry.timeTakenSeconds)}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <p className="text-sm font-extrabold text-[var(--brand-primary)]">
                          {entry.obtainedMarks}/{entry.totalMarks}
                        </p>
                        <p className="text-[11px] text-[var(--text-secondary)]">{entry.percentage}%</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        </div>
      ) : active.kind === 'entry' ? (
        /* ===================== EXAM ENTRY SCREEN (EXACTLY TWO MODES) ===================== */
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain safe-top safe-bottom">
          <div className="max-w-2xl mx-auto px-3 sm:px-4 pt-3 pb-16 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-primary)] text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer active:scale-95"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{language === 'bn' ? 'ফিরে যান' : 'Back'}</span>
            </button>
            <div className="flex items-center gap-2">
              <NexoraLogo variant="icon" size={22} />
              <span className="text-xs font-bold text-[var(--text-heading)]">Nexora Exam</span>
            </div>
          </div>

          {/* Exam Metadata Card with Matching Glowing Thumbnail */}
          <div
            className={`rounded-2xl glass-panel border ${color.borderClass} overflow-hidden shadow-card`}
            style={{
              ['--glow-rgb' as string]: color.glowRgb,
              ['--glow-rgb-2' as string]: color.glowRgbSecondary,
              boxShadow: `0 12px 32px -14px rgba(${color.glowRgb}, 0.42)`,
            }}
          >
            <ExamThumbnailBanner
              examName={exam.examName}
              subjectTitle={exam.subjectTitle}
              subjectCode={subjectCodeDisplay}
              phase={entryPhase}
              aspectClassName="aspect-[80/34]"
            />
            <div className="p-4 sm:p-5 space-y-4">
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
                  <p className="text-xs text-[var(--text-secondary)]">{exam.chapterTitle}</p>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 inline-flex items-center gap-1 ${
                    entryPhase === 'live'
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                      : entryPhase === 'upcoming'
                      ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/30'
                      : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                  }`}
                >
                  {entryPhase === 'live' && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  )}
                  {entryPhase === 'live'
                    ? language === 'bn'
                      ? 'চলমান'
                      : 'Live'
                    : entryPhase === 'upcoming'
                    ? language === 'bn'
                      ? 'আসন্ন'
                      : 'Upcoming'
                    : language === 'bn'
                    ? 'সম্পন্ন'
                    : 'Completed'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center tabular-nums">
                <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
                  <p className="text-sm font-extrabold text-[var(--text-heading)]">{exam.totalQuestions}</p>
                  <p className="text-[10px] text-[var(--text-muted)] font-medium">
                    {language === 'bn' ? 'মোট প্রশ্ন' : 'Questions'}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
                  <p className="text-sm font-extrabold text-[var(--text-heading)]">{exam.totalMarks}</p>
                  <p className="text-[10px] text-[var(--text-muted)] font-medium">
                    {language === 'bn' ? 'পূর্ণমান' : 'Full Marks'}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
                  <p className="text-sm font-extrabold text-red-600 dark:text-red-400">
                    {exam.negativeMarking > 0 ? `-${exam.negativeMarking}` : '0'}
                  </p>
                  <p className="text-[10px] text-[var(--text-muted)] font-medium">
                    {language === 'bn' ? 'নেগেটিভ' : 'Negative'}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/70 border border-[var(--border-subtle)]">
                  <p className="text-sm font-extrabold text-[var(--text-heading)]">
                    {exam.durationMinutes} {language === 'bn' ? 'মি.' : 'min'}
                  </p>
                  <p className="text-[10px] text-[var(--text-muted)] font-medium">
                    {language === 'bn' ? 'সময়' : 'Duration'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[var(--text-secondary)] pt-1 border-t border-[var(--border-subtle)] tabular-nums">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  {language === 'bn' ? 'শুরু:' : 'Start:'} {formatDateTime(exam.startDateTime, language)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  {language === 'bn' ? 'শেষ:' : 'End:'} {formatDateTime(exam.endDateTime, language)}
                </span>
              </div>
            </div>
          </div>

          {/* Interrupted Attempt Recovery Banner */}
          {entryLocalDraft && (
            <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
              <RotateCcw className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">
                  {language === 'bn'
                    ? 'আপনার একটি অসমাপ্ত পরীক্ষা সংরক্ষিত আছে'
                    : 'You have an interrupted attempt saved locally'}
                </p>
                <p className="opacity-90 mt-0.5">
                  {language === 'bn'
                    ? 'যেকোনো মোডে প্রবেশ করলে আপনার আগের উত্তর ও অবশিষ্ট সময় স্বয়ংক্রিয়ভাবে ফিরে আসবে।'
                    : 'Opening either mode below will restore your saved answers and remaining time.'}
                </p>
              </div>
            </div>
          )}

          {/* Shared Official Attempt Notice */}
          {hasOfficialSubmitted ? (
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="font-semibold">
                  {language === 'bn'
                    ? `অফিশিয়াল সম্পন্ন: ${entryOfficial.obtainedMarks}/${entryOfficial.totalMarks} (${entryOfficial.attemptMode || toAttemptModeCode(entryOfficial.mode)})`
                    : `Official completed: ${entryOfficial.obtainedMarks}/${entryOfficial.totalMarks} (${entryOfficial.attemptMode || toAttemptModeCode(entryOfficial.mode)})`}
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  setInternalMode({ kind: 'result', exam, attempt: entryOfficial })
                }
                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold shrink-0 cursor-pointer"
              >
                {language === 'bn' ? 'ফলাফল' : 'Result'}
              </button>
            </div>
          ) : entryPhase === 'ended' ? (
            <div className="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-500/25 text-xs text-sky-800 dark:text-sky-200 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                {language === 'bn'
                  ? 'পরীক্ষার নির্ধারিত সময় শেষ হয়েছে। আপনি এখনো OMR বা এখানেই দিন মোডে অনুশীলন/বিলম্বিত জমা দিতে পারবেন — এটি অফিশিয়াল লিডারবোর্ডে যুক্ত হবে না।'
                  : 'The exam deadline has passed. You can still submit via OMR or Online as Practice/Late — it will not affect the official leaderboard.'}
              </p>
            </div>
          ) : (
            <div className="p-3.5 rounded-2xl bg-[var(--surface-secondary)]/80 border border-[var(--border-color)] text-xs text-[var(--text-secondary)] flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[var(--brand-primary)]" />
              <p className="leading-relaxed">
                {language === 'bn'
                  ? 'OMR অথবা এখানেই দিন — উভয় মাধ্যম মিলিয়ে শুধুমাত্র প্রথম বৈধ জমাটি অফিশিয়াল ও লিডারবোর্ড-যোগ্য হবে।'
                  : 'Across both OMR and Online modes, only your first valid submission during the live window counts as Official and ranks on the leaderboard.'}
              </p>
            </div>
          )}

          {/* EXACTLY TWO EXAM MODES (NO QUIZ MODE!) */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)] px-1">
              {language === 'bn' ? 'পরীক্ষার মাধ্যম নির্বাচন করুন' : 'Choose Examination Mode'}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* MODE 1: OMR */}
              <button
                id="exam-entry-mode-omr"
                type="button"
                onClick={() => handleLaunchMode('omr_digital')}
                className="p-4 sm:p-5 rounded-2xl glass-panel border-2 border-indigo-500/35 hover:border-indigo-500 text-left space-y-2.5 transition-all cursor-pointer active:scale-[0.99] shadow-card"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center">
                    <ScanLine className="w-5 h-5" />
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                    {isPracticeOrLateNext
                      ? language === 'bn'
                        ? 'অনুশীলন/বিলম্বিত'
                        : 'Practice / Late'
                      : language === 'bn'
                      ? 'সর্বদা উপলব্ধ'
                      : 'Always Available'}
                  </span>
                </div>
                <div>
                  <p className="text-base font-extrabold text-[var(--text-heading)]">OMR</p>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                    {language === 'bn'
                      ? 'ছবি তুলে/আপলোড করে ও ডিজিটাল OMR বৃত্তে উত্তর জমা দিন (Set A–D)।'
                      : 'Capture/upload your OMR sheet preview and confirm bubbles in Set A–D.'}
                  </p>
                </div>
              </button>

              {/* MODE 2: এখানেই দিন (ONLINE EXAM MODE — Single scrollable paper) */}
              <button
                id="exam-entry-mode-online"
                type="button"
                disabled={entryPhase === 'upcoming'}
                onClick={() => handleLaunchMode('online')}
                className={`p-4 sm:p-5 rounded-2xl glass-panel border-2 text-left space-y-2.5 transition-all shadow-card ${
                  entryPhase === 'upcoming'
                    ? 'border-[var(--border-color)] opacity-55 cursor-not-allowed'
                    : 'border-emerald-500/35 hover:border-emerald-500 cursor-pointer active:scale-[0.99]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 flex items-center justify-center">
                    <FileText className="w-5 h-5" />
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                    {entryPhase === 'upcoming'
                      ? language === 'bn'
                        ? 'নির্ধারিত সময়ে খুলবে'
                        : 'Opens on schedule'
                      : isPracticeOrLateNext
                      ? language === 'bn'
                        ? 'অনুশীলন'
                        : 'Practice'
                      : language === 'bn'
                      ? 'পূর্ণ প্রশ্নপত্র'
                      : 'Full Paper'}
                  </span>
                </div>
                <div>
                  <p className="text-base font-extrabold text-[var(--text-heading)]">এখানেই দিন</p>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                    {language === 'bn'
                      ? 'একই পেজে সব প্রশ্ন ক্রমানুসারে স্ক্রল করে দেখে উত্তর দিন ও একসাথে জমা দিন।'
                      : 'View all questions sequentially on one scrollable question paper and submit together.'}
                  </p>
                </div>
              </button>
            </div>
          </section>

          {/* Secondary Quick Links: Latest Practice Result & Leaderboard */}
          {(hasPracticeSubmitted || entryLeaderboardReady) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {hasPracticeSubmitted && entryPractice && (
                <button
                  type="button"
                  onClick={() =>
                    setInternalMode({ kind: 'result', exam, attempt: entryPractice })
                  }
                  className="py-2.5 px-4 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-bold text-[var(--text-heading)] flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-sky-500" />
                  <span>
                    {language === 'bn'
                      ? `সর্বশেষ অনুশীলন (${entryPractice.obtainedMarks}/${entryPractice.totalMarks})`
                      : `Latest Practice (${entryPractice.obtainedMarks}/${entryPractice.totalMarks})`}
                  </span>
                </button>
              )}

              {entryLeaderboardReady && (
                <button
                  type="button"
                  onClick={() => setInternalMode({ kind: 'leaderboard', exam })}
                  className="py-2.5 px-4 rounded-xl bg-amber-500/12 hover:bg-amber-500/20 border border-amber-500/30 text-xs font-bold text-amber-700 dark:text-amber-300 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Trophy className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'লিডারবোর্ড দেখুন' : 'View Leaderboard'}</span>
                </button>
              )}
            </div>
          )}
        </div>
        </div>
      ) : (
        /* ===================== ACTIVE EXAM VIEW (SINGLE SCROLLABLE PAPER OR OMR) ===================== */
        <>
          {/* SOLID NON-OVERLAPPING HEADER BAR (zero scroll bleed / WebView glitch) */}
          <header className="shrink-0 z-20 border-b border-[var(--border-color)] bg-[var(--surface-primary)] safe-top shadow-xs">
            <div className="max-w-2xl mx-auto px-3 sm:px-4 py-2.5 space-y-2 relative">
              <div
                className={`absolute top-0 left-0 right-0 h-1 transition-colors ${
                  isLowTime ? 'bg-amber-500 animate-pulse' : 'bg-[var(--brand-primary)]'
                }`}
              />

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {subjectCodeDisplay && (
                      <span className="px-1.5 py-0.5 rounded bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[10px] font-mono font-bold tabular-nums shrink-0">
                        {subjectCodeDisplay}
                      </span>
                    )}
                    <h3 className="text-xs sm:text-sm font-extrabold text-[var(--text-heading)] truncate">
                      {exam.examName}
                    </h3>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">
                    {exam.subjectTitle} · {exam.chapterTitle}
                    {isOmrMode ? ' · OMR' : ' · এখানেই দিন'}
                  </p>
                </div>

                {attempt && !isLoading && !loadError && (
                  <div
                    id="exam-timer-badge"
                    className={`px-2.5 py-1 rounded-xl border flex items-center gap-1.5 font-mono text-xs sm:text-sm font-extrabold tabular-nums shrink-0 ${
                      isLowTime
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-300'
                        : 'bg-[var(--brand-soft)] border-[var(--brand-primary)]/25 text-[var(--brand-primary)]'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>{formatSeconds(timeLeftSecs)}</span>
                  </div>
                )}

                <button
                  type="button"
                  id="exam-exit-btn"
                  onClick={handleExitRequest}
                  aria-label="Exit"
                  className="w-8 h-8 rounded-xl bg-[var(--surface-secondary)] hover:bg-red-500/10 hover:text-red-500 transition-colors flex items-center justify-center text-[var(--text-primary)] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {!isLoading && !loadError && totalCount > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] tabular-nums border-t border-[var(--border-subtle)] pt-1.5">
                  <div className="flex items-center gap-2 text-[var(--text-muted)]">
                    <span>
                      {exam.totalMarks} {language === 'bn' ? 'নম্বর' : 'marks'}
                    </span>
                    {exam.negativeMarking > 0 && <span>-{exam.negativeMarking}</span>}
                    <span>
                      {exam.durationMinutes} {language === 'bn' ? 'মি.' : 'min'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 font-bold">
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {language === 'bn' ? 'উত্তর:' : 'Ans:'} {answeredCount}
                    </span>
                    <span className="text-amber-600 dark:text-amber-400">
                      {language === 'bn' ? 'বাকি:' : 'Left:'} {unansweredCount}
                    </span>
                    <span className="text-[var(--text-heading)]">
                      {language === 'bn' ? 'মোট:' : 'Total:'} {totalCount}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </header>

          <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain safe-bottom">
            <div className="max-w-2xl mx-auto px-3 sm:px-4 pt-4 pb-16 space-y-4">
            {/* Practice / Late Notice Banner */}
            {attempt && attempt.attemptType === 'practice' && !isLoading && !loadError && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  {attempt.isLateSubmission
                    ? language === 'bn'
                      ? 'বিলম্বিত অনুশীলন জমা — এই ফলাফল অফিশিয়াল লিডারবোর্ডে যুক্ত হবে না।'
                      : 'Late / Practice submission — this will not affect the official leaderboard.'
                    : language === 'bn'
                    ? 'অনুশীলন অ্যাটেম্পট — আপনার পূর্বের অফিশিয়াল ফলাফল অপরিবর্তিত থাকবে।'
                    : 'Practice attempt — your existing official score remains unchanged.'}
                </span>
              </div>
            )}

            {isLoading ? (
              <div className="min-h-64 flex items-center justify-center p-6">
                <Loader2 className="w-8 h-8 text-[var(--brand-primary)] animate-spin" />
              </div>
            ) : loadError ? (
              <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 text-xs flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{loadError}</span>
              </div>
            ) : isOmrMode && attempt ? (
              /* ===================== OMR MODE: STEP 1 (PAPER + PDF + CAPTURE) -> STEP 2 (PHOTO-FREE REVIEW) ===================== */
              omrStep === 'review' ? (
                <>
                  {/* Photo-free Review & Correction Screen (NO captured OMR photo shown here) */}
                  <section className="p-4 sm:p-5 rounded-2xl glass-panel border border-[var(--border-color)] shadow-sm space-y-3 card-ambient-glow">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-[var(--text-heading)] flex items-center gap-1.5">
                          <ClipboardCheck className="w-4 h-4 text-indigo-500" />
                          <span>
                            {language === 'bn'
                              ? 'উত্তর যাচাই ও সংশোধন (Review & Correction)'
                              : 'Review & Correction'}
                          </span>
                        </h4>
                        <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                          {language === 'bn'
                            ? 'এখানে শুধুমাত্র স্ক্যানকৃত কাঠামোবদ্ধ উত্তর তালিকা দেখানো হয়েছে (কোনো ছবি বা সঠিক উত্তর নেই)। জমা দেওয়ার আগে প্রতিটি সারি মিলিয়ে নিন।'
                            : 'Structured scanned answer list only (no captured photo, no answer key). Review or clear any row before confirming submission.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setOmrStep('paper_capture')}
                        className="px-2.5 py-1.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] font-bold text-[var(--text-heading)] shrink-0 cursor-pointer"
                      >
                        {language === 'bn' ? 'আবার স্ক্যান / প্রশ্নপত্র' : 'Rescan / Paper'}
                      </button>
                    </div>

                    {/* Metadata Verification Strip (Roll, Reg, Subject Code, Set Code — NO captured photo) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                      <div
                        className={`p-2 rounded-xl border ${
                          omrValidation?.rollMatched
                            ? 'bg-emerald-500/8 border-emerald-500/30'
                            : 'bg-red-500/8 border-red-500/30'
                        }`}
                      >
                        <p className="text-[10px] text-[var(--text-muted)]">
                          {language === 'bn' ? 'রোল নম্বর' : 'Roll No.'}
                        </p>
                        <p className="font-mono font-bold text-[var(--text-heading)] truncate flex items-center gap-1 mt-0.5">
                          {omrValidation?.rollMatched ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                          )}
                          <span>{omrScanResult?.rollNumber || '—'}</span>
                        </p>
                      </div>

                      <div
                        className={`p-2 rounded-xl border ${
                          omrValidation?.registrationMatched
                            ? 'bg-emerald-500/8 border-emerald-500/30'
                            : 'bg-red-500/8 border-red-500/30'
                        }`}
                      >
                        <p className="text-[10px] text-[var(--text-muted)]">
                          {language === 'bn' ? 'রেজি. নম্বর' : 'Reg. No.'}
                        </p>
                        <p className="font-mono font-bold text-[var(--text-heading)] truncate flex items-center gap-1 mt-0.5">
                          {omrValidation?.registrationMatched ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                          )}
                          <span>{omrScanResult?.registrationNumber || '—'}</span>
                        </p>
                      </div>

                      <div
                        className={`p-2 rounded-xl border ${
                          omrValidation?.subjectCodeMatched
                            ? 'bg-emerald-500/8 border-emerald-500/30'
                            : 'bg-red-500/8 border-red-500/30'
                        }`}
                      >
                        <p className="text-[10px] text-[var(--text-muted)]">
                          {language === 'bn' ? 'বিষয় কোড' : 'Subject Code'}
                        </p>
                        <p className="font-mono font-bold text-[var(--text-heading)] truncate flex items-center gap-1 mt-0.5">
                          {omrValidation?.subjectCodeMatched ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                          )}
                          <span>{omrScanResult?.subjectCode || '—'}</span>
                        </p>
                      </div>

                      <div
                        className={`p-2 rounded-xl border ${
                          omrScanResult?.setCodeValid && omrScanResult?.setCode
                            ? 'bg-emerald-500/8 border-emerald-500/30'
                            : 'bg-red-500/8 border-red-500/30'
                        }`}
                      >
                        <p className="text-[10px] text-[var(--text-muted)]">
                          {language === 'bn' ? 'সেট কোড' : 'Set Code'}
                        </p>
                        <p className="font-mono font-bold text-[var(--text-heading)] truncate flex items-center gap-1 mt-0.5">
                          {omrScanResult?.setCodeValid && omrScanResult?.setCode ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                          )}
                          <span>
                            {omrScanResult?.setCode ? `Set ${omrScanResult.setCode}` : '—'}
                          </span>
                        </p>
                      </div>
                    </div>

                    {/* Metadata Errors & Warnings */}
                    {omrValidation && omrValidation.issues.length > 0 && (
                      <div className="space-y-2">
                        {omrValidation.issues.map((issue, idx) => (
                          <div
                            key={`${issue.field}_${idx}`}
                            className={`p-2.5 rounded-xl border text-[11px] flex items-start gap-2 ${
                              issue.severity === 'error'
                                ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                                : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-200'
                            }`}
                          >
                            {issue.severity === 'error' ? (
                              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            ) : (
                              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            )}
                            <span className="leading-relaxed">{issue.message}</span>
                          </div>
                        ))}
                        {!omrValidation.canSubmit && (
                          <button
                            type="button"
                            onClick={() => {
                              setOmrScanError(null);
                              setOmrStep('paper_capture');
                            }}
                            className="w-full min-h-[40px] px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>
                              {language === 'bn'
                                ? 'পুনরায় OMR শিট স্ক্যান করুন (Retake Scan)'
                                : 'Retake OMR Scan'}
                            </span>
                          </button>
                        )}
                      </div>
                    )}

                    {Object.keys(omrRowFlags).length > 0 && (
                      <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>
                          {language === 'bn'
                            ? `${Object.keys(omrRowFlags).length}টি প্রশ্নের বৃত্ত অস্পষ্ট বা একাধিক দাগ হিসেবে চিহ্নিত হয়েছে। নিচের হলুদ চিহ্নিত সারিগুলোতে সঠিক অপশন নির্বাচন বা পরিষ্কার (X) করুন।`
                            : `${Object.keys(omrRowFlags).length} row(s) were flagged as unclear or multiple-marked. Please confirm or clear those highlighted rows below.`}
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 text-center text-[11px] tabular-nums">
                      <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                        <p className="font-extrabold text-[var(--text-heading)]">
                          {Math.min(40, totalCount)}
                        </p>
                        <p className="text-[10px] text-[var(--text-muted)]">
                          {language === 'bn' ? 'সক্রিয় প্রশ্ন' : 'Active Qs'}
                        </p>
                      </div>
                      <div className="p-2 rounded-xl bg-emerald-500/10">
                        <p className="font-extrabold text-emerald-600 dark:text-emerald-400">
                          {answeredCount}
                        </p>
                        <p className="text-[10px] text-emerald-700/80 dark:text-emerald-300/80">
                          {language === 'bn' ? 'উত্তরিত' : 'Answered'}
                        </p>
                      </div>
                      <div className="p-2 rounded-xl bg-amber-500/10">
                        <p className="font-extrabold text-amber-600 dark:text-amber-400">
                          {unansweredCount}
                        </p>
                        <p className="text-[10px] text-amber-700/80 dark:text-amber-300/80">
                          {language === 'bn' ? 'অনুত্তরিত' : 'Unanswered'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {buildOmrReviewRows({
                        totalQuestions: Math.min(40, totalCount),
                        selectedAnswers,
                        flaggedStates: omrRowFlags,
                      }).map((row) => {
                        const posKey = String(row.position);
                        const stateLabel =
                          row.state === 'multiple_marked'
                            ? language === 'bn'
                              ? 'একাধিক দাগ'
                              : 'Multiple'
                            : row.state === 'unclear'
                            ? language === 'bn'
                              ? 'অস্পষ্ট'
                              : 'Unclear'
                            : row.state === 'unanswered'
                            ? language === 'bn'
                              ? 'ফাঁকা'
                              : 'Unanswered'
                            : row.selectedOption || '—';

                        return (
                          <div
                            key={posKey}
                            className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 ${
                              row.state === 'multiple_marked' || row.state === 'unclear'
                                ? 'bg-amber-500/8 border-amber-500/35'
                                : 'bg-[var(--surface-secondary)]/50 border-[var(--border-color)]'
                            }`}
                          >
                            <div className="min-w-0">
                              <span className="text-xs font-extrabold tabular-nums text-[var(--text-heading)]">
                                {formatQuestionNumber(row.position, language)}.
                              </span>
                              <span
                                className={`ml-1.5 text-[10px] font-bold ${
                                  row.state === 'detected'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : row.state === 'unanswered'
                                    ? 'text-[var(--text-muted)]'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {stateLabel}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {OPTION_LETTERS.map((letter) => {
                                const isChosen = row.selectedOption === letter;
                                return (
                                  <button
                                    key={letter}
                                    type="button"
                                    aria-pressed={isChosen}
                                    onClick={() => {
                                      handleSelectOption(posKey, letter);
                                      setOmrRowFlags((prev) => {
                                        const copy = { ...prev };
                                        delete copy[posKey];
                                        return copy;
                                      });
                                    }}
                                    className={`w-7 h-7 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                                      isChosen
                                        ? 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-white'
                                        : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)] hover:border-[var(--brand-primary)]'
                                    }`}
                                  >
                                    {letter}
                                  </button>
                                );
                              })}
                              {row.selectedOption && (
                                <button
                                  type="button"
                                  aria-label={`Clear question ${row.position}`}
                                  onClick={() => handleClearOmrRow(posKey)}
                                  className="w-6 h-6 rounded-lg text-[var(--text-muted)] hover:text-red-500 flex items-center justify-center cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* Explicit Final Confirmation & Submit */}
                  <section className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] shadow-sm space-y-3 card-ambient-glow">
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={handleExitRequest}
                        className="min-h-[44px] px-4 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-primary)] text-xs font-bold cursor-pointer"
                      >
                        {language === 'bn' ? 'সংরক্ষণ ও বের হন' : 'Save & Exit'}
                      </button>
                      <button
                        id="exam-omr-submit-btn"
                        type="button"
                        disabled={isSubmitting || answeredCount === 0}
                        onClick={() => setIsSubmitConfirmOpen(true)}
                        className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                        <span>{language === 'bn' ? 'নিশ্চিত ও জমা দিন' : 'Confirm & Submit'}</span>
                      </button>
                    </div>
                  </section>
                </>
              ) : (
                <>
                  {/* Official OMR PDF Download / Print Card */}
                  <section className="p-4 rounded-2xl glass-panel border border-teal-500/30 space-y-2.5 card-ambient-glow">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h4 className="text-xs sm:text-sm font-extrabold text-[var(--text-heading)] flex items-center gap-1.5">
                          <Printer className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                          <span>OMR নেই? প্রিন্ট করুন</span>
                        </h4>
                        <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                          {safeOmrPdfUrl
                            ? language === 'bn'
                              ? 'অফিশিয়াল Nexora OMR শিটটি ডাউনলোড বা প্রিন্ট করে কালো বলপেন দিয়ে পূরণ করুন।'
                              : 'Download or print the official Nexora OMR sheet and fill it carefully before capturing.'
                            : language === 'bn'
                            ? 'এই পরীক্ষার জন্য এখনো অফিশিয়াল OMR PDF লিংক যুক্ত করা হয়নি।'
                            : 'The official OMR PDF link has not been configured for this exam yet.'}
                        </p>
                      </div>
                    </div>
                    {safeOmrPdfUrl ? (
                      <a
                        id="omr-pdf-download-btn"
                        href={safeOmrPdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full min-h-[42px] px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
                      >
                        <Download className="w-4 h-4" />
                        <span>OMR Sheet Download / Print করুন</span>
                      </a>
                    ) : (
                      <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[11px] text-[var(--text-muted)] text-center font-medium">
                        {language === 'bn'
                          ? 'প্রিন্ট লিংক অনুপলব্ধ — অ্যাডমিন লিংক যুক্ত করলে এখানে দেখাবে।'
                          : 'Print link unavailable until added by an administrator.'}
                      </div>
                    )}
                  </section>

                  {/* Student Identity Reference & Exam Metadata */}
                  <section className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3 card-ambient-glow">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                        {language === 'bn' ? 'শিক্ষার্থীর তথ্য ও সেট' : 'Student Reference & Set'}
                      </h4>
                      <span className="px-2 py-0.5 rounded-md bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold">
                        Set {attempt.setCode}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                      <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                        <p className="text-[var(--text-muted)]">{language === 'bn' ? 'রোল' : 'Roll No.'}</p>
                        <p
                          className={`font-mono font-bold truncate ${
                            studentRollDisplay
                              ? 'text-[var(--text-heading)]'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {studentRollDisplay || (language === 'bn' ? 'তথ্য নেই' : 'Missing')}
                        </p>
                      </div>
                      <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                        <p className="text-[var(--text-muted)]">{language === 'bn' ? 'রেজি.' : 'Reg. No.'}</p>
                        <p
                          className={`font-mono font-bold truncate ${
                            studentRegDisplay
                              ? 'text-[var(--text-heading)]'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {studentRegDisplay || (language === 'bn' ? 'তথ্য নেই' : 'Missing')}
                        </p>
                      </div>
                      <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                        <p className="text-[var(--text-muted)]">{language === 'bn' ? 'বিষয় কোড' : 'Subject Code'}</p>
                        <p className="font-mono font-bold text-[var(--text-heading)] truncate">{subjectCodeDisplay || '—'}</p>
                      </div>
                      <div className="p-2 rounded-xl bg-[var(--surface-secondary)]/70">
                        <p className="text-[var(--text-muted)]">{language === 'bn' ? 'সেট কোড' : 'Set Code'}</p>
                        <p className="font-mono font-bold text-[var(--text-heading)]">Set {attempt.setCode}</p>
                      </div>
                    </div>
                    {(!studentRollDisplay || !studentRegDisplay) && (
                      <div className="p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 text-[11px] text-amber-800 dark:text-amber-200 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>
                          {language === 'bn'
                            ? 'রোল বা রেজিস্ট্রেশন নম্বর প্রোফাইলে যুক্ত নেই। অনুগ্রহ করে প্রোফাইল থেকে সঠিক তথ্য হালনাগাদ করুন।'
                            : 'Roll or Registration Number is missing from your profile. Please update your profile with your official details.'}
                        </span>
                      </div>
                    )}
                    <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                      {language === 'bn'
                        ? `নির্দেশনা: নিচের ${Math.min(40, totalCount)}টি প্রশ্ন ক্রমানুসারে পড়ে আপনার প্রিন্ট করা OMR শিটে পূরণ করুন, এরপর "Take Picture" বাটনে ছবি তুলে পরবর্তী ধাপে উত্তর যাচাই করুন। (সর্বোচ্চ ৪০টি MCQ)`
                        : `Instructions: Read the ${Math.min(40, totalCount)} questions below in order and bubble your printed OMR sheet, then use "Take Picture" and proceed to Review & Correction. (Max 40 MCQs)`}
                    </p>
                  </section>

                  {/* Full Sequential MCQ Exam Paper (NO Next/Previous, NO correct answers exposed) */}
                  {questions.length > 0 && (
                    <section className="space-y-3" id="omr-sequential-question-paper">
                      <div className="flex items-center justify-between gap-2 px-0.5">
                        <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                          {language === 'bn'
                            ? `প্রশ্নপত্র (${questions.length}টি MCQ)`
                            : `Question Paper (${questions.length} MCQs)`}
                        </h4>
                        <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                          {language === 'bn' ? 'সঠিক উত্তর গোপন রাখা হয়েছে' : 'Answers hidden'}
                        </span>
                      </div>
                      {questions.slice(0, 40).map((q, idx) => (
                        <article
                          key={q.id}
                          className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-bold">
                              {language === 'bn'
                                ? `প্রশ্ন ${formatQuestionNumber(idx + 1, 'bn')}`
                                : `Question ${formatQuestionNumber(idx + 1, 'en')}`}
                            </span>
                            {studentIdDisplay && (
                              <span className="text-[10px] font-mono text-[var(--text-muted)]">
                                Set {attempt.setCode}
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-bold text-[var(--text-heading)] leading-relaxed">
                            {q.question}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                            {q.options.map((optionText, optIdx) => (
                              <div
                                key={optIdx}
                                className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/60 border border-[var(--border-subtle)] flex items-start gap-2"
                              >
                                <span className="font-bold text-[var(--brand-primary)] shrink-0">
                                  {OPTION_LETTERS[optIdx] || String(optIdx + 1)}.
                                </span>
                                <span className="text-[var(--text-primary)] leading-snug">
                                  {optionText}
                                </span>
                              </div>
                            ))}
                          </div>
                        </article>
                      ))}
                    </section>
                  )}

                  {/* Local OMR Photo Capture / Scan (ZERO Firebase Storage upload) */}
                  <section className="p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3 card-ambient-glow">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-1.5">
                        <ScanLine className="w-3.5 h-3.5 text-indigo-500" />
                        <span>{language === 'bn' ? 'OMR শিট স্ক্যান / ছবি' : 'Scan OMR Sheet'}</span>
                      </h4>
                      <span className="text-[10px] text-[var(--text-muted)] font-medium">
                        {language === 'bn' ? 'কোনো ছবি সার্ভারে আপলোড হয় না' : 'Local scan only'}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-xl bg-indigo-500/8 border border-indigo-500/20 text-[11px] text-[var(--text-secondary)] flex items-start gap-2">
                      <ShieldCheck className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                      <p className="leading-relaxed">
                        {language === 'bn'
                          ? `অফিশিয়াল Nexora OMR স্ক্যানার সক্রিয় (${Math.min(40, totalCount || NEXORA_ORIGINAL_OMR_CALIBRATION.maxQuestions)}টি প্রশ্ন)। পর্যাপ্ত আলোতে শিটের চার কোণার চিহ্ন স্পষ্ট রেখে ছবি তুলুন।`
                          : `Calibrated Nexora OMR Scanner active (${Math.min(40, totalCount || NEXORA_ORIGINAL_OMR_CALIBRATION.maxQuestions)} MCQs). Capture in good light with all four corner markers visible.`}
                      </p>
                    </div>

                    <input
                      ref={omrCameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        void handleOmrFileSelected(file);
                      }}
                    />
                    <input
                      ref={omrFileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        void handleOmrFileSelected(file);
                      }}
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        id="omr-take-picture-btn"
                        type="button"
                        disabled={isCheckingImage}
                        onClick={() => omrCameraInputRef.current?.click()}
                        className="min-h-[46px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                      >
                        <Camera className="w-4 h-4" />
                        <span>{language === 'bn' ? 'Take Picture / ছবি তুলুন' : 'Take Picture'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isCheckingImage}
                        onClick={() => omrFileInputRef.current?.click()}
                        className="min-h-[46px] px-4 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-heading)] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                      >
                        <Upload className="w-4 h-4" />
                        <span>{language === 'bn' ? 'গ্যালারি থেকে নির্বাচন' : 'Choose from Gallery'}</span>
                      </button>
                    </div>

                    <p className="text-[10px] text-[var(--text-muted)] text-center">
                      {language === 'bn'
                        ? 'ক্যামেরা খুলতে সমস্যা হলে অ্যাপের ক্যামেরা অনুমতি দিন অথবা গ্যালারি থেকে ছবি নির্বাচন করুন।'
                        : 'If camera access is unavailable, allow camera permission or pick a photo from gallery.'}
                    </p>

                    {isCheckingImage && (
                      <div className="py-3 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
                        <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                        <span>
                          {language === 'bn'
                            ? 'অফিশিয়াল Nexora OMR শিট স্ক্যান হচ্ছে...'
                            : 'Scanning official Nexora OMR sheet...'}
                        </span>
                      </div>
                    )}

                    {omrScanError && !isCheckingImage && (
                      <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-300 space-y-2">
                        <div className="flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <p className="font-semibold leading-relaxed">{omrScanError}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (omrPreviewUrl && omrPreviewUrl.startsWith('blob:')) {
                              URL.revokeObjectURL(omrPreviewUrl);
                            }
                            setOmrPreviewUrl(null);
                            setOmrFileName('');
                            setOmrScanError(null);
                            omrCameraInputRef.current?.click();
                          }}
                          className="w-full min-h-[38px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{language === 'bn' ? 'আবার ছবি তুলুন (Retake)' : 'Retake Photo'}</span>
                        </button>
                      </div>
                    )}

                    {omrPreviewUrl && !isCheckingImage && (
                      <div className="space-y-1.5">
                        <div className="relative rounded-xl overflow-hidden border border-[var(--border-color)] bg-black/5 max-h-48 flex items-center justify-center">
                          <img
                            src={omrPreviewUrl}
                            alt="OMR sheet local check"
                            className="max-h-48 w-auto object-contain"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (omrPreviewUrl.startsWith('blob:')) URL.revokeObjectURL(omrPreviewUrl);
                              setOmrPreviewUrl(null);
                              setOmrFileName('');
                              setOmrScanError(null);
                            }}
                            className="absolute top-2 right-2 w-8 h-8 rounded-lg bg-black/60 text-white flex items-center justify-center cursor-pointer"
                            aria-label="Remove preview"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        {omrFileName && (
                          <p className="text-[11px] text-[var(--text-muted)] truncate">{omrFileName}</p>
                        )}
                      </div>
                    )}

                    {omrScanResult?.ok && (
                      <button
                        id="omr-open-review-btn"
                        type="button"
                        onClick={handleOpenOmrReviewStep}
                        className="w-full min-h-[46px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <ClipboardCheck className="w-4 h-4" />
                        <span>
                          {language === 'bn'
                            ? 'উত্তর যাচাই ও সংশোধনে যান (Review)'
                            : 'Continue to Review & Correction'}
                        </span>
                      </button>
                    )}
                  </section>
                </>
              )
            ) : questions.length > 0 ? (
              /* ===================== ONLINE EXAM MODE (এখানেই দিন): SINGLE SCROLLABLE PAPER ===================== */
              <>
                <div className="space-y-3.5" id="online-exam-scrollable-paper">
                  {questions.map((q, idx) => {
                    const selectedVal = selectedAnswers[q.id];
                    const isAnswered =
                      selectedVal !== null && selectedVal !== undefined && selectedVal !== '';

                    return (
                      <article
                        key={q.id}
                        id={`exam-question-${idx + 1}`}
                        className={`p-4 sm:p-5 rounded-2xl glass-panel border shadow-sm space-y-3.5 transition-colors ${
                          isAnswered ? 'border-[var(--brand-primary)]/40' : 'border-[var(--border-color)]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-[11px] font-bold">
                            {language === 'bn'
                              ? `প্রশ্ন ${formatQuestionNumber(idx + 1, 'bn')}`
                              : `Question ${formatQuestionNumber(idx + 1, 'en')}`}
                          </span>
                          {isAnswered && (
                            <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {language === 'bn' ? 'নির্বাচিত' : 'Selected'}
                            </span>
                          )}
                        </div>

                        <h3 className="text-sm sm:text-base font-bold text-[var(--text-heading)] leading-relaxed">
                          {q.question}
                        </h3>

                        <div className="space-y-2">
                          {q.options.map((optionText, optIdx) => {
                            const isSelected = selectedVal === optIdx;
                            const letter = OPTION_LETTERS[optIdx] || String(optIdx + 1);
                            return (
                              <button
                                key={optIdx}
                                type="button"
                                onClick={() => handleSelectOption(q.id, optIdx)}
                                aria-pressed={isSelected}
                                className={`w-full min-h-[46px] p-3 rounded-xl text-left transition-all duration-150 cursor-pointer border flex items-center justify-between gap-3 ${
                                  isSelected
                                    ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] text-[var(--brand-primary)]'
                                    : 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-primary)] hover:border-[var(--brand-primary)]/45 hover:bg-[var(--surface-secondary)]/50'
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span
                                    className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 ${
                                      isSelected
                                        ? 'bg-[var(--brand-primary)] text-white'
                                        : 'bg-[var(--surface-secondary)] text-[var(--text-primary)]'
                                    }`}
                                  >
                                    {letter}
                                  </span>
                                  <span className="text-xs sm:text-sm font-medium leading-snug">
                                    {optionText}
                                  </span>
                                </div>

                                <span
                                  className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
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

                {/* BOTTOM SUBMISSION AREA (NO Next / Previous buttons!) */}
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
                    disabled={isSubmitting}
                    onClick={() => setIsSubmitConfirmOpen(true)}
                    className="w-full min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer disabled:opacity-60 shadow-sm"
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span>{language === 'bn' ? 'পরীক্ষা জমা দিন' : 'Submit Exam'}</span>
                  </button>
                </section>
              </>
            ) : !hasHydrated ? null : (
              <div className="p-8 rounded-2xl glass-panel border border-[var(--border-color)] text-center text-xs text-[var(--text-muted)]">
                {language === 'bn'
                  ? 'এই পরীক্ষায় কোনো প্রশ্ন পাওয়া যায়নি।'
                  : 'No questions found for this exam.'}
              </div>
            )}
            </div>
          </main>
        </>
      )}

      {/* SUBMIT CONFIRMATION DIALOG */}
      {isSubmitConfirmOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs safe-top safe-bottom">
          <div className="w-full max-w-sm rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] p-6 shadow-2xl text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/12 text-emerald-600 mx-auto flex items-center justify-center">
              <Send className="w-7 h-7" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-extrabold text-[var(--text-heading)] leading-snug">
                আপনি কি নিশ্চিতভাবে পরীক্ষাটি জমা দিতে চান?
              </h3>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {unansweredCount > 0
                  ? language === 'bn'
                    ? `আপনার ${unansweredCount}টি প্রশ্ন এখনো অনুত্তরিত রয়েছে। জমা দেওয়ার পর উত্তর পরিবর্তন করা যাবে না।`
                    : `You still have ${unansweredCount} unanswered questions. You cannot change answers after submitting.`
                  : language === 'bn'
                  ? 'আপনি সব প্রশ্নের উত্তর দিয়েছেন! নিশ্চিত করতে নিচের বাটনে ট্যাপ করুন।'
                  : 'You have answered all questions! Tap confirm to finalize your submission.'}
              </p>
            </div>

            <div className="p-3 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs flex justify-around font-bold tabular-nums">
              <span className="text-emerald-600 dark:text-emerald-400">
                {language === 'bn' ? 'উত্তর:' : 'Answered:'} {answeredCount}
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                {language === 'bn' ? 'অনুত্তরিত:' : 'Unanswered:'} {unansweredCount}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsSubmitConfirmOpen(false)}
                className="py-2.5 rounded-xl border border-[var(--border-color)] text-[var(--text-primary)] font-bold text-xs hover:bg-[var(--surface-secondary)] cursor-pointer"
              >
                {language === 'bn' ? 'ফিরে যান' : 'Cancel'}
              </button>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleSubmit()}
                className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm cursor-pointer active:scale-95 transition-all flex items-center justify-center gap-1.5"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <span>{language === 'bn' ? 'হ্যাঁ, জমা দিন' : 'Confirm Submit'}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXIT CONFIRMATION DIALOG */}
      {isExitConfirmOpen && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs safe-top safe-bottom">
          <div className="w-full max-w-sm rounded-2xl glass-modal p-6 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-red-500/10 text-red-500 mx-auto flex items-center justify-center">
              <AlertCircle className="w-7 h-7" />
            </div>

            <div className="space-y-1">
              <h3 className="text-lg font-bold text-[var(--text-heading)]">
                {language === 'bn' ? 'পরীক্ষা থেকে বের হবেন?' : 'Exit Exam?'}
              </h3>
              <p className="text-xs text-[var(--text-primary)] leading-relaxed">
                {language === 'bn'
                  ? 'আপনার উত্তরগুলো ফোনেই সংরক্ষিত আছে এবং পুনরায় প্রবেশ করলে সময় ও উত্তর ফিরে পাবেন।'
                  : 'Your answers are saved locally so you can resume your attempt with remaining time intact.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsExitConfirmOpen(false)}
                className="py-2.5 rounded-xl border border-[var(--border-color)] text-[var(--text-primary)] font-bold text-xs hover:bg-[var(--surface-secondary)] cursor-pointer"
              >
                {language === 'bn' ? 'চালিয়ে যান' : 'Continue'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsExitConfirmOpen(false);
                  onClose();
                }}
                className="py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs shadow-sm cursor-pointer active:scale-95 transition-all"
              >
                {language === 'bn' ? 'হ্যাঁ, বের হন' : 'Exit Now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
