import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { App as CapacitorApp } from '@capacitor/app';
import { pushBackHandler } from '../../lib/backHandler';
import { NexoraLogo } from '../branding/NexoraLogo';
import { ExamThumbnailBanner } from './StudentExamCard';
import { OnlineExamStartScreen } from './OnlineExamStartScreen';
import { OnlineExamPaper } from './OnlineExamPaper';
import { MathFormattedText } from '../ai/MathFormattedText';
import { resolveSubjectColorIdentity } from '../../lib/subjectColorIdentity';
import {
  computeAuthoritativeRemainingSeconds,
  computeRawObtainedMarks,
  getExamSchedulePhase,
  isLeaderboardUnlocked,
  OMR_NO_ANSWER_REENTRY_MESSAGE_BN,
  OMR_WAITING_MESSAGE_BN,
  shouldShowWaitingScreen,
  toAttemptModeCode,
} from '../../lib/examLogic';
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
  evaluateLockedOmrAttempt,
  fetchAuthoritativeServerTimeMs,
  fetchExamLeaderboard,
  fetchExamQuestionsForStudent,
  getActiveLocalExamAttemptSync,
  persistActiveExamDraft,
  readLocalExamDraftRecovered,
  revalidateActiveAttemptStatus,
  saveAndLockOmrOnExit,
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
  BookOpen,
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
      kind: 'online_start';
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
      /** Pre-validated attempt from OnlineExamStartScreen so we never start twice */
      startedAttempt?: ExamAttemptRecord | null;
      startedQuestions?: StudentExamQuestion[];
      startedAnswers?: Record<string, number | string | null>;
      startedExpired?: boolean;
    }
  | { kind: 'omr_locked_no_answers'; exam: StudentExamSummary; attempt?: ExamAttemptRecord | null }
  | { kind: 'no_result'; exam: StudentExamSummary }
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
  const [isAutoSubmitting, setIsAutoSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [timeExpired, setTimeExpired] = useState(false);
  const [isStartingOnline, setIsStartingOnline] = useState(false);
  const [startOnlineError, setStartOnlineError] = useState<string | null>(null);
  const [isStartingOmr, setIsStartingOmr] = useState(false);
  const [startOmrError, setStartOmrError] = useState<string | null>(null);
  const [isSavingOmrExit, setIsSavingOmrExit] = useState(false);
  const [isEvaluatingLockedOmr, setIsEvaluatingLockedOmr] = useState(false);
  const [lockedEvalError, setLockedEvalError] = useState<string | null>(null);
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

  // Guards against duplicate submission, stale closure answers & timer drift on backgrounding
  const autoSubmitDoneRef = useRef(false);
  const submitInFlightRef = useRef(false);
  const evalLockedInFlightRef = useRef(false);
  const clockOffsetMsRef = useRef(0);
  const submissionIdempotencyKeyRef = useRef<string>('');
  const latestSelectedAnswersRef = useRef<Record<string, number | string | null>>({});
  const latestAttemptRef = useRef<ExamAttemptRecord | null>(null);
  const latestQuestionsRef = useRef<StudentExamQuestion[]>([]);

  useEffect(() => {
    latestSelectedAnswersRef.current = selectedAnswers;
  }, [selectedAnswers]);

  useEffect(() => {
    latestAttemptRef.current = attempt;
  }, [attempt]);

  useEffect(() => {
    latestQuestionsRef.current = questions;
  }, [questions]);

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
        (active.kind === 'leaderboard' || active.kind === 'result' || active.kind === 'online_start') &&
        state?.kind === 'entry'
      ) {
        setInternalMode(state);
        setResultViewAttempt(null);
        setStartOnlineError(null);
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
    setSubmissionError(null);
    setIsAutoSubmitting(false);
    setTimeExpired(false);
    setStartOnlineError(null);
    setStartOmrError(null);
    setLockedEvalError(null);
    autoSubmitDoneRef.current = false;
    submitInFlightRef.current = false;
    evalLockedInFlightRef.current = false;

    let cancelled = false;

    if (
      active.kind === 'entry' ||
      active.kind === 'online_start' ||
      active.kind === 'omr_locked_no_answers' ||
      active.kind === 'no_result'
    ) {
      if (active.kind === 'entry' && typeof active.serverNowMsHint === 'number' && Number.isFinite(active.serverNowMsHint)) {
        clockOffsetMsRef.current = active.serverNowMsHint - Date.now();
      }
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

    // Pre-validated authoritative session started via OnlineExamStartScreen or OMR one-time-entry /start
    if (active.startedAttempt && Array.isArray(active.startedQuestions)) {
      const started = active.startedAttempt;
      submissionIdempotencyKeyRef.current = `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const remaining = active.startedExpired
        ? 0
        : computeAuthoritativeRemainingSeconds(started.deadlineAt, serverHint);
      setAttempt(started);
      setQuestions(active.startedQuestions);
      setSelectedAnswers(active.startedAnswers || {});
      latestSelectedAnswersRef.current = active.startedAnswers || {};
      setTimeLeftSecs(remaining);
      setTimeExpired(Boolean(active.startedExpired || remaining <= 0));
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
        submissionIdempotencyKeyRef.current = `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

        // Enforce strict OMR one-time-entry outcomes on deep links too
        if (active.mode === 'omr_digital') {
          if (startRes.omrEntryState === 'locked_no_answers') {
            onAttemptUpdated(startRes.attempt);
            setInternalMode({
              kind: 'omr_locked_no_answers',
              exam: active.exam,
              attempt: startRes.attempt,
            });
            return;
          }
          if (startRes.omrEntryState === 'locked_with_saved' || startRes.omrEntryState === 'submitted') {
            onAttemptUpdated(startRes.attempt);
            setResultViewAttempt(startRes.attempt);
            return;
          }
        }

        const qRes = await fetchExamQuestionsForStudent({
          exam: active.exam,
          setCode: startRes.attempt.setCode,
        });
        if (cancelled) return;

        const recoveredDraft =
          active.mode === 'omr_digital'
            ? {}
            : await readLocalExamDraftRecovered(
                startRes.attempt.studentUid,
                startRes.attempt.id
              );
        if (cancelled) return;

        const initialAnswers: Record<string, number | string | null> = {
          ...(startRes.attempt.selectedAnswers || {}),
          ...recoveredDraft,
        };

        const remaining = startRes.expired
          ? 0
          : computeAuthoritativeRemainingSeconds(
              startRes.attempt.deadlineAt,
              startRes.serverNowMs
            );

        setAttempt(startRes.attempt);
        setQuestions(qRes.questions);
        setSelectedAnswers(initialAnswers);
        latestSelectedAnswersRef.current = initialAnswers;
        setTimeLeftSecs(remaining);
        setTimeExpired(Boolean(startRes.expired || remaining <= 0));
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

  // Countdown timer driven by authoritative deadline timestamp delta
  // Resilient to tab switching, page refresh, device clock changes & Android backgrounding
  useEffect(() => {
    if (!active || active.kind !== 'take' || !attempt || resultViewAttempt || isLoading) return;

    const tick = () => {
      const approxServerNow = Date.now() + clockOffsetMsRef.current;
      const remaining = computeAuthoritativeRemainingSeconds(attempt.deadlineAt, approxServerNow);
      setTimeLeftSecs(remaining);
      if (remaining <= 0) {
        setTimeExpired(true);
        if (!autoSubmitDoneRef.current && !submitInFlightRef.current) {
          autoSubmitDoneRef.current = true;
          void handleSubmit(true);
        }
      }
    };

    const flushAndRevalidate = () => {
      const currentAttempt = latestAttemptRef.current;
      if (currentAttempt && !resultViewAttempt) {
        persistActiveExamDraft(currentAttempt, latestSelectedAnswersRef.current);
      }
      if (currentAttempt && currentAttempt.mode === 'online' && !resultViewAttempt) {
        void revalidateActiveAttemptStatus({ exam: active.exam, attempt: currentAttempt }).then((rev) => {
          clockOffsetMsRef.current = rev.serverNowMs - Date.now();
          if (rev.status === 'submitted' && rev.officialAttempt) {
            setResultViewAttempt(rev.officialAttempt);
            onAttemptUpdated(rev.officialAttempt);
            return;
          }
          if (rev.status === 'expired') {
            setTimeLeftSecs(0);
            setTimeExpired(true);
            if (!autoSubmitDoneRef.current && !submitInFlightRef.current) {
              autoSubmitDoneRef.current = true;
              void handleSubmit(true);
            }
            return;
          }
          setTimeLeftSecs(rev.remainingSecs);
        });
      } else {
        tick();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        const currentAttempt = latestAttemptRef.current;
        if (currentAttempt) persistActiveExamDraft(currentAttempt, latestSelectedAnswersRef.current);
      } else if (document.visibilityState === 'visible') {
        flushAndRevalidate();
      }
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const currentAttempt = latestAttemptRef.current;
      if (currentAttempt) persistActiveExamDraft(currentAttempt, latestSelectedAnswersRef.current);
      if (currentAttempt?.mode === 'online' && !resultViewAttempt) {
        e.preventDefault();
        e.returnValue = '';
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);

    let capHandle: { remove: () => Promise<void> } | null = null;
    try {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          const currentAttempt = latestAttemptRef.current;
          if (currentAttempt) persistActiveExamDraft(currentAttempt, latestSelectedAnswersRef.current);
        } else {
          flushAndRevalidate();
        }
      })
        .then((h) => {
          capHandle = h;
        })
        .catch(() => {
          // Non-Capacitor web environments ignore safely
        });
    } catch {
      // ignore outside native runtime
    }

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (capHandle) {
        void capHandle.remove().catch(() => {});
      }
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

  // Sync server clock while on Waiting Screen / Result View & auto-evaluate locked OMR at end time
  useEffect(() => {
    if (!resultViewAttempt) return;
    let activeFlag = true;
    const syncTime = () => {
      void fetchAuthoritativeServerTimeMs().then((srv) => {
        if (!activeFlag) return;
        clockOffsetMsRef.current = srv - Date.now();
        setNowMsLive(Date.now());
      });
    };
    syncTime();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncTime();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    let capHandle: { remove: () => Promise<void> } | null = null;
    try {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) syncTime();
      })
        .then((h) => {
          capHandle = h;
        })
        .catch(() => {});
    } catch {
      // ignore outside native runtime
    }
    return () => {
      activeFlag = false;
      document.removeEventListener('visibilitychange', onVisibility);
      if (capHandle) void capHandle.remove().catch(() => {});
    };
  }, [resultViewAttempt?.id]);

  // Auto-trigger evaluation once server clock reaches Exam End Time for a saved-exit locked OMR attempt
  useEffect(() => {
    if (!active || !resultViewAttempt) return;
    const targetEndMs = active.exam?.endDateTime ? new Date(active.exam.endDateTime).getTime() : 0;
    const serverNow = nowMsLive + clockOffsetMsRef.current;
    const shouldEval =
      resultViewAttempt.status === 'in_progress' &&
      Boolean(resultViewAttempt.omrLocked && resultViewAttempt.omrHasSavedAnswers) &&
      Number.isFinite(targetEndMs) &&
      serverNow >= targetEndMs;
    if (!shouldEval || evalLockedInFlightRef.current || isEvaluatingLockedOmr) return;

    evalLockedInFlightRef.current = true;
    setIsEvaluatingLockedOmr(true);
    setLockedEvalError(null);
    void evaluateLockedOmrAttempt({ exam: active.exam, attempt: resultViewAttempt })
      .then((res) => {
        clockOffsetMsRef.current = res.serverNowMs - Date.now();
        setResultViewAttempt(res.attempt);
        onAttemptUpdated(res.attempt);
      })
      .catch((err: any) => {
        evalLockedInFlightRef.current = false;
        const msg = String(err?.message || '');
        if (msg === 'exam_not_ended') {
          void fetchAuthoritativeServerTimeMs().then((srv) => {
            clockOffsetMsRef.current = srv - Date.now();
            setNowMsLive(Date.now());
          });
          return;
        }
        setLockedEvalError(
          language === 'bn'
            ? 'ফলাফল লোড করা যায়নি। পুনরায় চেষ্টা করুন।'
            : 'Could not load final result. Please retry.'
        );
      })
      .finally(() => {
        setIsEvaluatingLockedOmr(false);
      });
  }, [active, resultViewAttempt, nowMsLive, isEvaluatingLockedOmr, language, onAttemptUpdated]);

  if (!active) return null;

  const exam = active.exam;
  const color = resolveSubjectColorIdentity(exam.subjectTitle);
  const isOmrMode = attempt?.mode === 'omr_digital';
  const totalCount = questions.length || exam.totalQuestions || 0;
  const unansweredCount = Math.max(0, totalCount - answeredCount);
  const isLowTime = timeLeftSecs > 0 && timeLeftSecs <= 60;
  const isWarningTime = timeLeftSecs > 60 && timeLeftSecs <= 300;
  const isOnlineLocked =
    !isOmrMode && (isSubmitting || isAutoSubmitting || timeExpired || timeLeftSecs <= 0);
  const subjectCodeDisplay = (exam.subjectCode || '').trim();
  const progressPercent = totalCount > 0 ? Math.min(100, Math.round((answeredCount / totalCount) * 100)) : 0;

  const handleSelectOption = (key: string, value: number | string) => {
    if (!isOmrMode && isOnlineLocked) return;
    setSelectedAnswers((prev) => {
      const next = { ...prev, [key]: value };
      latestSelectedAnswersRef.current = next;
      if (attempt) {
        // Strictly local React state + synchronous localStorage + IndexedDB mirror — ZERO Firestore writes per tap
        persistActiveExamDraft(attempt, next);
      }
      return next;
    });
  };

  const handleClearOnlineOption = (questionId: string) => {
    if (isOnlineLocked) return;
    setSelectedAnswers((prev) => {
      const next = { ...prev };
      delete next[questionId];
      latestSelectedAnswersRef.current = next;
      if (attempt) {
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

  const handleSubmit = async (isAuto = false) => {
    const activeAttempt = latestAttemptRef.current || attempt;
    const activeQuestions = latestQuestionsRef.current.length > 0 ? latestQuestionsRef.current : questions;
    const activeAnswers = latestSelectedAnswersRef.current || selectedAnswers;

    if (!activeAttempt || submitInFlightRef.current || isSubmitting || resultViewAttempt) return;
    submitInFlightRef.current = true;
    setIsSubmitConfirmOpen(false);
    setSubmissionError(null);
    setIsSubmitting(true);
    if (isAuto) setIsAutoSubmitting(true);

    try {
      const finalized = await submitStudentExamAttempt({
        exam,
        attempt: activeAttempt,
        questions: activeQuestions,
        selectedAnswers: activeAnswers,
        studentName: currentUser?.name || currentUser?.displayName || 'Student',
        studentAccountNumber: studentIdDisplay || currentUser?.accountNumber,
        studentRegistrationNumber: studentRegDisplay || currentUser?.registrationNumber,
        studentAvatarUrl: currentUser?.avatarUrl || currentUser?.photoURL,
        idempotencyKey: submissionIdempotencyKeyRef.current || undefined,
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
      const errMsg =
        language === 'bn'
          ? `${err?.message || 'নেটওয়ার্ক সমস্যার কারণে জমা দেওয়া যায়নি।'} আপনার উত্তরগুলো সুরক্ষিতভাবে সংরক্ষিত আছে — আবার চেষ্টা করুন।`
          : `${err?.message || 'Failed to submit exam.'} Your answers are safely preserved — please retry.`;
      setSubmissionError(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setIsSubmitting(false);
      setIsAutoSubmitting(false);
    }
  };

  const handleExitRequest = () => {
    if (active.kind === 'take' && attempt && !resultViewAttempt && !loadError && !isLoading) {
      setIsExitConfirmOpen(true);
      return;
    }
    if (
      (active.kind === 'leaderboard' ||
        active.kind === 'result' ||
        active.kind === 'online_start' ||
        active.kind === 'omr_locked_no_answers') &&
      state?.kind === 'entry'
    ) {
      setInternalMode(state);
      setResultViewAttempt(null);
      setStartOnlineError(null);
      setStartOmrError(null);
      return;
    }
    onClose();
  };

  const handleConfirmExitActiveExam = async () => {
    const activeAttempt = latestAttemptRef.current || attempt;
    if (activeAttempt && (activeAttempt.attemptMode || toAttemptModeCode(activeAttempt.mode)) === 'OMR' && !resultViewAttempt) {
      if (isSavingOmrExit) return;
      setIsSavingOmrExit(true);
      try {
        const res = await saveAndLockOmrOnExit({
          exam,
          attempt: activeAttempt,
          selectedAnswers: latestSelectedAnswersRef.current || selectedAnswers,
        });
        clockOffsetMsRef.current = res.serverNowMs - Date.now();
        onAttemptUpdated(res.attempt);
        setIsExitConfirmOpen(false);
        if (res.omrEntryState === 'locked_no_answers') {
          setInternalMode({ kind: 'omr_locked_no_answers', exam, attempt: res.attempt });
        } else {
          setResultViewAttempt(res.attempt);
        }
        return;
      } catch (err: any) {
        const msg =
          err?.message ||
          (language === 'bn'
            ? 'উত্তর সংরক্ষণ ও লক করা যায়নি। পুনরায় চেষ্টা করুন।'
            : 'Could not save and lock your OMR answers. Please retry.');
        showToast(msg, 'error');
        return;
      } finally {
        setIsSavingOmrExit(false);
      }
    }
    setIsExitConfirmOpen(false);
    onClose();
  };

  const handleStartOmrFlow = async (
    existingOfficial: ExamAttemptRecord | null,
    serverHint?: number
  ) => {
    if (isStartingOmr) return;
    setIsStartingOmr(true);
    setStartOmrError(null);

    try {
      const startRes = await startOrResumeExamAttempt({
        exam,
        mode: 'omr_digital',
        studentName: currentUser?.name || currentUser?.displayName || 'Student',
        studentAccountNumber: studentIdDisplay || currentUser?.accountNumber,
        studentRegistrationNumber: studentRegDisplay || currentUser?.registrationNumber,
        studentAvatarUrl: currentUser?.avatarUrl || currentUser?.photoURL,
        existingOfficialAttempt: existingOfficial,
        serverNowMsHint: serverHint,
      });

      clockOffsetMsRef.current = startRes.serverNowMs - Date.now();

      if (startRes.omrEntryState === 'locked_no_answers') {
        onAttemptUpdated(startRes.attempt);
        setInternalMode({
          kind: 'omr_locked_no_answers',
          exam,
          attempt: startRes.attempt,
        });
        return;
      }

      if (startRes.omrEntryState === 'locked_with_saved' || startRes.omrEntryState === 'submitted') {
        onAttemptUpdated(startRes.attempt);
        setResultViewAttempt(startRes.attempt);
        return;
      }

      const qRes = await fetchExamQuestionsForStudent({
        exam,
        setCode: startRes.attempt.setCode,
      });

      setInternalMode({
        kind: 'take',
        exam,
        mode: 'omr_digital',
        existingOfficialAttempt: existingOfficial,
        serverNowMsHint: startRes.serverNowMs,
        startedAttempt: startRes.attempt,
        startedQuestions: qRes.questions,
        startedAnswers: {},
        startedExpired: Boolean(startRes.expired),
      });
    } catch (err: any) {
      const msg =
        err?.message ||
        (language === 'bn'
          ? 'OMR পরীক্ষা শুরু করা যায়নি। পুনরায় চেষ্টা করুন।'
          : 'Unable to start OMR exam. Please try again.');
      setStartOmrError(msg);
      showToast(msg, 'error');
    } finally {
      setIsStartingOmr(false);
    }
  };

  const handleLaunchMode = (mode: ExamSubmissionMode) => {
    const existingOfficial =
      active.kind === 'entry' || active.kind === 'online_start' || active.kind === 'take'
        ? active.existingOfficialAttempt || null
        : null;
    const latestPractice =
      active.kind === 'entry' || active.kind === 'online_start'
        ? active.latestPracticeAttempt || null
        : null;
    const serverHint =
      active.kind === 'entry' || active.kind === 'online_start' || active.kind === 'take'
        ? active.serverNowMsHint
        : undefined;

    if (mode === 'online') {
      // Dedicated Online Exam Start / Instruction Screen — NO attempt created yet!
      setStartOnlineError(null);
      setInternalMode({
        kind: 'online_start',
        exam,
        existingOfficialAttempt: existingOfficial,
        latestPracticeAttempt: latestPractice,
        serverNowMsHint: serverHint,
      });
      return;
    }

    // Strict OMR one-time-entry: always validate & create/lock attempt on backend FIRST
    void handleStartOmrFlow(existingOfficial, serverHint);
  };

  const handleConfirmStartOnlineExam = async () => {
    if (isStartingOnline || active.kind !== 'online_start') return;
    setIsStartingOnline(true);
    setStartOnlineError(null);

    try {
      const startRes = await startOrResumeExamAttempt({
        exam: active.exam,
        mode: 'online',
        studentName: currentUser?.name || currentUser?.displayName || 'Student',
        studentAccountNumber: studentIdDisplay || currentUser?.accountNumber,
        studentRegistrationNumber: studentRegDisplay || currentUser?.registrationNumber,
        studentAvatarUrl: currentUser?.avatarUrl || currentUser?.photoURL,
        existingOfficialAttempt: active.existingOfficialAttempt,
        serverNowMsHint: active.serverNowMsHint,
      });

      const qRes = await fetchExamQuestionsForStudent({
        exam: active.exam,
        setCode: startRes.attempt.setCode,
      });

      const recoveredDraft = await readLocalExamDraftRecovered(
        startRes.attempt.studentUid,
        startRes.attempt.id
      );
      const mergedAnswers: Record<string, number | string | null> = {
        ...(startRes.attempt.selectedAnswers || {}),
        ...recoveredDraft,
      };

      setInternalMode({
        kind: 'take',
        exam: active.exam,
        mode: 'online',
        existingOfficialAttempt: active.existingOfficialAttempt || null,
        serverNowMsHint: startRes.serverNowMs,
        startedAttempt: startRes.attempt,
        startedQuestions: qRes.questions,
        startedAnswers: mergedAnswers,
        startedExpired: Boolean(startRes.expired),
      });
    } catch (err: any) {
      setStartOnlineError(
        err?.message ||
          (language === 'bn'
            ? 'পরীক্ষা শুরু করা যায়নি। পুনরায় চেষ্টা করুন।'
            : 'Unable to start exam. Please try again.')
      );
    } finally {
      setIsStartingOnline(false);
    }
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

  // Entry / Online Start view derived state
  const entryServerNow =
    (active.kind === 'entry' || active.kind === 'online_start') &&
    typeof active.serverNowMsHint === 'number'
      ? active.serverNowMsHint
      : Date.now();
  const entryPhase = getExamSchedulePhase(exam, entryServerNow);
  const entryLeaderboardReady = isLeaderboardUnlocked(exam, entryServerNow);
  const entryOfficial =
    active.kind === 'entry' || active.kind === 'online_start'
      ? active.existingOfficialAttempt
      : null;
  const entryPractice =
    active.kind === 'entry' || active.kind === 'online_start'
      ? active.latestPracticeAttempt
      : null;
  const entryLocalDraft =
    (active.kind === 'entry' || active.kind === 'online_start') && currentUser?.uid
      ? getActiveLocalExamAttemptSync(currentUser.uid, exam.id)
      : null;
  const hasOfficialSubmitted = entryOfficial?.status === 'submitted';
  const hasPracticeSubmitted = entryPractice?.status === 'submitted';
  const isPracticeOrLateNext = hasOfficialSubmitted || entryPhase === 'ended';

  const resultModeCode = resultViewAttempt
    ? resultViewAttempt.attemptMode || toAttemptModeCode(resultViewAttempt.mode)
    : 'ONLINE';

  const endLimitMs = exam?.endDateTime ? new Date(exam.endDateTime).getTime() : 0;
  const approxServerNowMs = nowMsLive + clockOffsetMsRef.current;
  const isOfficialScheduleActive = shouldShowWaitingScreen({
    attempt: resultViewAttempt,
    exam,
    serverNowMs: approxServerNowMs,
  });
  const scheduleRemainingMs = Math.max(0, endLimitMs - approxServerNowMs);
  const needsLockedAutoEval =
    Boolean(resultViewAttempt) &&
    resultViewAttempt?.status === 'in_progress' &&
    Boolean(resultViewAttempt?.omrLocked && resultViewAttempt?.omrHasSavedAnswers) &&
    Number.isFinite(endLimitMs) &&
    approxServerNowMs >= endLimitMs;

  const triggerLockedOmrEvaluation = async (targetAttempt: ExamAttemptRecord) => {
    if (evalLockedInFlightRef.current) return;
    evalLockedInFlightRef.current = true;
    setIsEvaluatingLockedOmr(true);
    setLockedEvalError(null);
    try {
      const res = await evaluateLockedOmrAttempt({ exam, attempt: targetAttempt });
      clockOffsetMsRef.current = res.serverNowMs - Date.now();
      setResultViewAttempt(res.attempt);
      onAttemptUpdated(res.attempt);
    } catch (err: any) {
      evalLockedInFlightRef.current = false;
      const msg = String(err?.message || '');
      if (msg === 'exam_not_ended') {
        void fetchAuthoritativeServerTimeMs().then((srv) => {
          clockOffsetMsRef.current = srv - Date.now();
          setNowMsLive(Date.now());
        });
        return;
      }
      setLockedEvalError(
        language === 'bn'
          ? 'ফলাফল লোড করা যায়নি। পুনরায় চেষ্টা করুন।'
          : 'Could not load final result. Please retry.'
      );
    } finally {
      setIsEvaluatingLockedOmr(false);
    }
  };

  const rawScoreDisplay = resultViewAttempt
    ? typeof resultViewAttempt.rawObtainedMarks === 'number'
      ? resultViewAttempt.rawObtainedMarks
      : computeRawObtainedMarks(resultViewAttempt.correctCount, exam.marksPerQuestion)
    : 0;
  const isLeaderboardJoined = Boolean(
    resultViewAttempt &&
      resultViewAttempt.attemptType === 'official' &&
      !resultViewAttempt.isLateSubmission &&
      (resultViewAttempt.leaderboardEligible ?? true)
  );

  const modalContent = (
    <div
      id="exam-engine-fullscreen"
      className="fixed inset-0 z-[90] h-[100dvh] w-full flex flex-col overflow-hidden bg-[var(--bg-main)] isolate"
      role="region"
      aria-label={exam.examName}
    >
      {/* ===================== OMR LOCKED (EXITED WITH NO SAVED ANSWERS) ===================== */}
      {active.kind === 'omr_locked_no_answers' ? (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain safe-top safe-bottom">
          <div className="max-w-lg mx-auto px-4 pt-8 pb-16 space-y-5">
            <div className="p-6 sm:p-8 rounded-3xl glass-panel border border-violet-400/30 shadow-xl text-center space-y-5 card-ambient-glow">
              <div className="w-16 h-16 mx-auto rounded-3xl bg-violet-500/15 border border-violet-400/35 flex items-center justify-center text-violet-400">
                <Lock className="w-8 h-8" />
              </div>
              <div className="space-y-2">
                <h3 className="text-lg sm:text-xl font-extrabold text-[var(--text-heading)]">
                  {exam.examName}
                </h3>
                <p
                  id="omr-locked-no-answers-msg"
                  className="text-sm sm:text-base font-bold text-[var(--text-heading)] leading-relaxed"
                >
                  {OMR_NO_ANSWER_REENTRY_MESSAGE_BN}
                </p>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {language === 'bn'
                    ? 'OMR পরীক্ষায় শুধুমাত্র একবারই প্রবেশ করা যায়। আগের প্রবেশে কোনো উত্তর সংরক্ষিত না থাকায় পুনরায় উত্তর দেওয়া বা জমা দেওয়ার সুযোগ নেই।'
                    : 'OMR exams allow a single entry only. Because no answers were saved during your first entry, you cannot edit, save, or submit again.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleExitRequest}
                className="w-full py-3 rounded-xl bg-[var(--brand-primary)] hover:opacity-90 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{language === 'bn' ? 'কোর্স পরীক্ষায় ফিরে যান' : 'Back to Course Exams'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : active.kind === 'no_result' ? (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain safe-top safe-bottom">
          <div className="max-w-lg mx-auto px-4 pt-8 pb-16 space-y-5">
            <div className="p-6 sm:p-8 rounded-3xl glass-panel border border-[var(--border-color)] shadow-xl text-center space-y-5 card-ambient-glow">
              <div className="w-16 h-16 mx-auto rounded-3xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-center text-[var(--text-muted)]">
                <FileText className="w-8 h-8" />
              </div>
              <div className="space-y-2">
                <h3 className="text-lg sm:text-xl font-extrabold text-[var(--text-heading)]">
                  {exam.examName}
                </h3>
                <p
                  id="exam-no-result-msg"
                  className="text-sm sm:text-base font-bold text-[var(--text-heading)] leading-relaxed"
                >
                  {language === 'bn'
                    ? 'আপনি এই পরীক্ষায় এখনো অংশগ্রহণ করেননি। তাই কোনো ফলাফল নেই।'
                    : 'You have not attempted this exam yet, so no result is available.'}
                </p>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {language === 'bn'
                    ? 'চাইলে Retake / অনুশীলন হিসেবে এখনই পরীক্ষায় অংশ নিতে পারেন।'
                    : 'You can still take this exam as a Practice/Retake attempt.'}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    setInternalMode({
                      kind: 'entry',
                      exam,
                      existingOfficialAttempt: null,
                      latestPracticeAttempt: null,
                      serverNowMsHint: approxServerNowMs,
                    })
                  }
                  className="flex-1 py-3 rounded-xl bg-[var(--brand-primary)] hover:opacity-90 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Retake</span>
                </button>
                <button
                  type="button"
                  onClick={handleExitRequest}
                  className="flex-1 py-3 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-heading)] text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{language === 'bn' ? 'ফিরে যান' : 'Back'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : /* ===================== RESULT VIEW ===================== */
      resultViewAttempt ? (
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
            <div className="p-6 sm:p-8 rounded-3xl glass-panel border border-indigo-400/30 shadow-lg text-center space-y-5 card-ambient-glow">
              <div className="w-16 h-16 mx-auto rounded-3xl bg-indigo-500/15 border border-indigo-400/35 flex items-center justify-center text-indigo-400 shadow-md">
                {resultViewAttempt.status === 'in_progress' && resultViewAttempt.omrLocked ? (
                  <Lock className="w-8 h-8" />
                ) : (
                  <CheckCircle2 className="w-9 h-9 text-emerald-400" />
                )}
              </div>

              <div className="space-y-1.5">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-400/30">
                  <span className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
                  {resultViewAttempt.status === 'in_progress' && resultViewAttempt.omrLocked
                    ? language === 'bn'
                      ? 'উত্তর সংরক্ষিত ও লকড'
                      : 'Saved & Locked'
                    : language === 'bn'
                    ? 'পরীক্ষা সফলভাবে জমা হয়েছে'
                    : 'Exam Submitted Successfully'}
                </span>
                <h3
                  id="exam-waiting-message"
                  className="text-lg sm:text-xl font-black text-[var(--text-heading)] leading-snug"
                >
                  {OMR_WAITING_MESSAGE_BN}
                </h3>
                <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
                  {resultViewAttempt.status === 'in_progress' && resultViewAttempt.omrLocked
                    ? language === 'bn'
                      ? 'আপনার আগে সংরক্ষিত OMR উত্তরগুলো সুরক্ষিত আছে। পুনরায় উত্তর পরিবর্তন করা যাবে না। নির্ধারিত সময় শেষ হলে এগুলো স্বয়ংক্রিয়ভাবে মূল্যায়ন হয়ে ফলাফল প্রদর্শিত হবে।'
                      : 'Your saved OMR answers are locked safely and cannot be edited. They will be evaluated automatically at the scheduled exam end time.'
                    : language === 'bn'
                    ? 'নির্ধারিত সময় শেষ হওয়ার সাথে সাথে এই পেজেই স্বয়ংক্রিয়ভাবে ফলাফল প্রদর্শিত হবে।'
                    : 'Your result will unlock automatically on this screen when the exam end time arrives.'}
                </p>
              </div>

              {/* Prominent Live Countdown Card (Server-Time Synced) */}
              <div className="p-4 sm:p-5 rounded-2xl bg-indigo-500/10 border border-indigo-400/30 space-y-2">
                <div className="flex items-center justify-center gap-2 text-indigo-600 dark:text-indigo-300 text-xs font-bold uppercase tracking-wider">
                  <Clock className="w-4 h-4" />
                  <span>{language === 'bn' ? 'ফলাফল প্রকাশ হতে বাকি' : 'Result Unlocks In'}</span>
                </div>
                <div
                  id="exam-waiting-countdown"
                  className="text-2xl sm:text-3xl font-black font-mono text-violet-600 dark:text-violet-300 tabular-nums"
                >
                  {formatRemainingTime(scheduleRemainingMs, language)}
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {language === 'bn' ? 'ফলাফল প্রকাশের তারিখ ও সময়:' : 'Result Release Time:'}{' '}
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
                    ? 'আপনি এখন চাইলে বেরিয়ে যেতে পারেন এবং পরে আবার প্রবেশ করলে এই একই ওয়েটিং স্ক্রিন দেখতে পাবেন। সময় শেষ হলে কোনো রিফ্রেশ ছাড়াই ফলাফল খুলে যাবে।'
                    : 'You may safely leave this page and return later to view the same waiting screen. Once the timer reaches zero, the result opens automatically.'}
                </p>
              </div>

              {/* Actions */}
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    void fetchAuthoritativeServerTimeMs().then((srv) => {
                      clockOffsetMsRef.current = srv - Date.now();
                      setNowMsLive(Date.now());
                      if (srv >= endLimitMs) {
                        showToast(
                          language === 'bn'
                            ? 'পরীক্ষার সময় সম্পন্ন হয়েছে! ফলাফল দেখানো হচ্ছে...'
                            : 'Exam finished! Revealing results...',
                          'success'
                        );
                      } else {
                        showToast(
                          language === 'bn'
                            ? `ফলাফল প্রকাশ হতে এখনো ${formatRemainingTime(Math.max(0, endLimitMs - srv), language)} বাকি আছে।`
                            : `Result unlocks in ${formatRemainingTime(Math.max(0, endLimitMs - srv), language)}.`,
                          'info'
                        );
                      }
                    });
                  }}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-[var(--text-heading)] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95"
                >
                  <RefreshCw className="w-4 h-4 text-indigo-400" />
                  <span>{language === 'bn' ? 'সময় রিফ্রেশ করুন' : 'Sync Time'}</span>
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
          ) : needsLockedAutoEval || isEvaluatingLockedOmr || lockedEvalError ? (
            <div className="p-8 rounded-3xl glass-panel border border-indigo-400/30 text-center space-y-4">
              {lockedEvalError ? (
                <>
                  <AlertCircle className="w-10 h-10 text-red-400 mx-auto" />
                  <p className="text-sm font-bold text-[var(--text-heading)]">{lockedEvalError}</p>
                  <button
                    type="button"
                    onClick={() => void triggerLockedOmrEvaluation(resultViewAttempt)}
                    className="px-5 py-2.5 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>{language === 'bn' ? 'আবার চেষ্টা করুন' : 'Retry'}</span>
                  </button>
                </>
              ) : (
                <>
                  <Loader2 className="w-10 h-10 text-indigo-400 animate-spin mx-auto" />
                  <p className="text-sm font-bold text-[var(--text-heading)]">
                    {language === 'bn'
                      ? 'আপনার সংরক্ষিত উত্তর মূল্যায়ন করা হচ্ছে...'
                      : 'Evaluating your saved answers...'}
                  </p>
                </>
              )}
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
                  isLeaderboardJoined
                    ? 'bg-violet-500/12 border-violet-500/30 text-violet-700 dark:text-violet-300'
                    : 'bg-[var(--surface-secondary)] border-[var(--border-color)] text-[var(--text-muted)]'
                }`}
              >
                {isLeaderboardJoined
                  ? language === 'bn'
                    ? 'লিডারবোর্ডে যুক্ত হয়েছে'
                    : 'Added to Leaderboard'
                  : language === 'bn'
                  ? 'লিডারবোর্ডে যুক্ত হয়নি'
                  : 'Not Added to Leaderboard'}
              </span>
            </div>

            <div>
              <p className="text-xs text-[var(--text-secondary)]">
                {language === 'bn' ? 'চূড়ান্ত প্রাপ্ত নম্বর (Final Score)' : 'Final Score'}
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

            <div className="grid grid-cols-4 gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs tabular-nums">
              <div className="p-2.5 rounded-xl bg-[var(--surface-secondary)]/80 text-[var(--text-heading)]">
                <p className="font-extrabold text-base">{resultViewAttempt.totalQuestions}</p>
                <p className="text-[10px] text-[var(--text-muted)]">{language === 'bn' ? 'মোট প্রশ্ন' : 'Total Q'}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
                <p className="font-extrabold text-base">{resultViewAttempt.correctCount}</p>
                <p className="text-[10px]">{language === 'bn' ? 'সঠিক' : 'Correct'}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-red-500/10 text-red-600 dark:text-red-300">
                <p className="font-extrabold text-base">{resultViewAttempt.wrongCount}</p>
                <p className="text-[10px]">{language === 'bn' ? 'ভুল' : 'Wrong'}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-300">
                <p className="font-extrabold text-base">{resultViewAttempt.skippedCount}</p>
                <p className="text-[10px]">{language === 'bn' ? 'অনুত্তরিত' : 'Unanswered'}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-[var(--border-subtle)] text-left text-[11px]">
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[var(--text-muted)]">{language === 'bn' ? 'শিক্ষার্থীর নাম' : 'Student Name'}</p>
                <p className="font-bold text-[var(--text-heading)] truncate">
                  {resultViewAttempt.studentName || currentUser?.name || 'Student'}
                </p>
              </div>
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[var(--text-muted)]">{language === 'bn' ? 'বিষয়' : 'Subject'}</p>
                <p className="font-bold text-[var(--text-heading)] truncate">{exam.subjectTitle}</p>
              </div>
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[var(--text-muted)]">{language === 'bn' ? 'পরীক্ষার নাম' : 'Exam Name'}</p>
                <p className="font-bold text-[var(--text-heading)] truncate">{exam.examName}</p>
              </div>
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[var(--text-muted)]">{language === 'bn' ? 'মোট অর্জিত নম্বর (কর্তনের আগে)' : 'Obtained Marks (Raw)'}</p>
                <p className="font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {rawScoreDisplay}
                </p>
              </div>
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[var(--text-muted)]">{language === 'bn' ? 'নেগেটিভ নম্বর' : 'Negative Marks'}</p>
                <p className="font-bold text-red-600 dark:text-red-400 tabular-nums">
                  {resultViewAttempt.negativeDeduction > 0 ? `-${resultViewAttempt.negativeDeduction}` : '0'}
                </p>
              </div>
              <div className="px-3 py-2 rounded-xl bg-[var(--surface-secondary)]/70">
                <p className="text-[var(--text-muted)]">{language === 'bn' ? 'জমার সময়' : 'Submission Time'}</p>
                <p className="font-semibold text-[var(--text-heading)] truncate tabular-nums">
                  {formatDateTime(resultViewAttempt.submittedAt || resultViewAttempt.updatedAt, language)}
                </p>
              </div>
            </div>
          </div>

          {Array.isArray(resultViewAttempt.questionResults) &&
            resultViewAttempt.questionResults.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 pt-2 px-0.5">
                  <h4 className="text-sm sm:text-base font-bold text-[var(--text-heading)] flex items-center gap-2 min-w-0">
                    <BookOpen className="w-5 h-5 text-[var(--brand-primary)] shrink-0" />
                    <span className="truncate">
                      {language === 'bn'
                        ? 'প্রশ্নোত্তর ও সমাধান (Answer Review & Solutions)'
                        : 'Answer Review & Solutions'}
                    </span>
                  </h4>
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-[var(--surface-secondary)] text-[var(--text-secondary)] shrink-0">
                    {resultViewAttempt.questionResults.length}{' '}
                    {language === 'bn' ? 'টি প্রশ্ন' : 'Questions'}
                  </span>
                </div>

                <div className="space-y-4">
                  {resultViewAttempt.questionResults.map((r, qIdx) => {
                    const isSkipped = Boolean(r.isSkipped) || !r.selectedAnswer;
                    const isCorrect = !isSkipped && Boolean(r.isCorrect);
                    const isWrong = !isSkipped && !isCorrect;

                    let statusBadgeClass =
                      'bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/30';
                    let statusText = language === 'bn' ? 'সঠিক' : 'Correct';
                    let StatusIcon = CheckCircle2;

                    if (isWrong) {
                      statusBadgeClass =
                        'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30';
                      statusText = language === 'bn' ? 'ভুল' : 'Wrong';
                      StatusIcon = XCircle;
                    } else if (isSkipped) {
                      statusBadgeClass =
                        'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 border-yellow-500/30';
                      statusText = language === 'bn' ? 'স্কিপড' : 'Skipped';
                      StatusIcon = HelpCircle;
                    }

                    const reviewOptionLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
                    const correctLetter = String(r.correctAnswer || '')
                      .trim()
                      .toUpperCase();
                    const selectedLetter = r.selectedAnswer
                      ? String(r.selectedAnswer).trim().toUpperCase()
                      : '';
                    const optionList = Array.isArray(r.options) ? r.options : [];
                    const displayQuestionNumber = formatQuestionNumber(
                      r.position || qIdx + 1,
                      language
                    );

                    return (
                      <div
                        key={`${r.questionId}_${r.position}_${qIdx}`}
                        className="p-4 sm:p-5 rounded-2xl glass-panel border border-[var(--border-color)] shadow-sm space-y-4 card-ambient-glow"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <span className="w-7 h-7 rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] text-xs font-bold flex items-center justify-center shrink-0">
                              {displayQuestionNumber}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-xs font-bold border flex items-center gap-1 ${statusBadgeClass}`}
                            >
                              <StatusIcon className="w-3.5 h-3.5" />
                              <span>{statusText}</span>
                            </span>
                          </div>
                        </div>

                        <div className="text-sm sm:text-[15px] font-bold text-[var(--text-heading)] leading-relaxed min-w-0">
                          <MathFormattedText
                            content={r.question}
                            className="!text-sm sm:!text-[15px] !font-bold !text-[var(--text-heading)] !space-y-1 min-w-0"
                          />
                        </div>

                        {optionList.length > 0 ? (
                          <div className="space-y-2">
                            {optionList.map((optionText, optIdx) => {
                              const letter =
                                reviewOptionLetters[optIdx] || String(optIdx + 1);
                              const isThisCorrectOpt =
                                letter === correctLetter ||
                                String(optIdx) === correctLetter;
                              const isThisStudentSelectedOpt =
                                selectedLetter !== '' &&
                                (letter === selectedLetter ||
                                  String(optIdx) === selectedLetter);

                              let optContainerClass =
                                'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-secondary)]';
                              let badgeLabel: string | null = null;
                              let BadgeIcon: typeof Check | typeof X | null = null;
                              let badgeClass = '';

                              if (isThisCorrectOpt) {
                                optContainerClass =
                                  'bg-green-500/10 border-green-500 text-green-700 dark:text-green-400 font-semibold ring-1 ring-green-500/30';
                                badgeLabel =
                                  language === 'bn' ? 'সঠিক উত্তর' : 'Correct Answer';
                                BadgeIcon = Check;
                                badgeClass = 'bg-green-600 text-white';
                              }

                              if (isThisStudentSelectedOpt && !isThisCorrectOpt) {
                                optContainerClass =
                                  'bg-red-500/10 border-red-500 text-red-700 dark:text-red-400 font-semibold ring-1 ring-red-500/30';
                                badgeLabel =
                                  language === 'bn'
                                    ? 'আপনার উত্তর (ভুল)'
                                    : 'Your Answer (Wrong)';
                                BadgeIcon = X;
                                badgeClass = 'bg-red-600 text-white';
                              }

                              if (isThisStudentSelectedOpt && isThisCorrectOpt) {
                                badgeLabel =
                                  language === 'bn'
                                    ? 'আপনার উত্তর (সঠিক)'
                                    : 'Your Answer (Correct)';
                              }

                              return (
                                <div
                                  key={optIdx}
                                  className={`p-3 rounded-xl border flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3 text-xs transition-all ${optContainerClass}`}
                                >
                                  <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                                    <span
                                      className={`w-6 h-6 rounded-md text-[11px] font-bold flex items-center justify-center shrink-0 ${
                                        isThisCorrectOpt
                                          ? 'bg-green-600 text-white'
                                          : isThisStudentSelectedOpt
                                          ? 'bg-red-600 text-white'
                                          : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)]'
                                      }`}
                                    >
                                      {letter}
                                    </span>
                                    <div className="font-medium leading-snug min-w-0 flex-1 break-words">
                                      <MathFormattedText
                                        content={optionText}
                                        className="!text-xs !font-medium !text-current !space-y-0.5 min-w-0"
                                      />
                                    </div>
                                  </div>

                                  {badgeLabel && (
                                    <span
                                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 shrink-0 ml-auto ${badgeClass}`}
                                    >
                                      {BadgeIcon && (
                                        <BadgeIcon className="w-3 h-3 stroke-[3]" />
                                      )}
                                      <span>{badgeLabel}</span>
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-xs text-[var(--text-secondary)] tabular-nums">
                            {language === 'bn' ? 'আপনার উত্তর:' : 'Your Answer:'}{' '}
                            <strong className="text-[var(--text-heading)]">
                              {selectedLetter || '—'}
                            </strong>{' '}
                            · {language === 'bn' ? 'সঠিক উত্তর:' : 'Correct:'}{' '}
                            <strong className="text-green-600 dark:text-green-400">
                              {correctLetter || '—'}
                            </strong>
                          </p>
                        )}

                        <div className="p-3.5 rounded-xl bg-[var(--brand-soft)]/50 border border-[var(--brand-primary)]/15 space-y-1">
                          <span className="text-[11px] font-bold text-[var(--brand-primary)] uppercase tracking-wider flex items-center gap-1">
                            <FileText className="w-3.5 h-3.5" />
                            <span>
                              {language === 'bn'
                                ? 'ব্যাখ্যা / সমাধান'
                                : 'Solution & Explanation'}
                            </span>
                          </span>
                          {r.explanation && r.explanation.trim() !== '' ? (
                            <MathFormattedText
                              content={r.explanation}
                              className="!text-xs !text-[var(--text-secondary)] !leading-relaxed !space-y-1"
                            />
                          ) : (
                            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                              {language === 'bn'
                                ? 'এই প্রশ্নের জন্য কোনো ব্যাখ্যা উপলব্ধ নেই।'
                                : 'Solution not available for this question.'}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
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
                disabled={isStartingOmr}
                onClick={() => handleLaunchMode('omr_digital')}
                className="p-4 sm:p-5 rounded-2xl glass-panel border-2 border-indigo-500/35 hover:border-indigo-500 text-left space-y-2.5 transition-all cursor-pointer active:scale-[0.99] shadow-card disabled:opacity-65 disabled:cursor-wait"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center">
                    {isStartingOmr ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <ScanLine className="w-5 h-5" />
                    )}
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                    {isPracticeOrLateNext
                      ? language === 'bn'
                        ? 'অনুশীলন/বিলম্বিত'
                        : 'Practice / Late'
                      : language === 'bn'
                      ? 'একবার প্রবেশ'
                      : 'Single Entry'}
                  </span>
                </div>
                <div>
                  <p className="text-base font-extrabold text-[var(--text-heading)]">OMR</p>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                    {language === 'bn'
                      ? 'ছবি তুলে/আপলোড করে ও ডিজিটাল OMR বৃত্তে উত্তর জমা দিন (Set A–D)। একবার প্রবেশ করলে পুনরায় রিজিউম করা যাবে না।'
                      : 'Capture/upload your OMR sheet preview and confirm bubbles in Set A–D. Single entry only.'}
                  </p>
                </div>
                {startOmrError && (
                  <p className="text-[11px] font-semibold text-red-500 pt-1">{startOmrError}</p>
                )}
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
      ) : active.kind === 'online_start' ? (
        /* ===================== ONLINE EXAM START / INSTRUCTION SCREEN ===================== */
        <OnlineExamStartScreen
          exam={exam}
          language={language}
          phase={entryPhase}
          isAuthenticated={Boolean(currentUser?.uid)}
          studentName={currentUser?.name || currentUser?.displayName || ''}
          studentRoll={studentRollDisplay}
          studentReg={studentRegDisplay}
          existingOfficialAttempt={entryOfficial}
          activeLocalAttempt={entryLocalDraft}
          isStarting={isStartingOnline}
          startError={startOnlineError}
          onBack={handleExitRequest}
          onConfirmStart={() => void handleConfirmStartOnlineExam()}
        />
      ) : (
        /* ===================== ACTIVE EXAM VIEW (SINGLE SCROLLABLE PAPER OR OMR) ===================== */
        <>
          {/* SOLID NON-OVERLAPPING HEADER BAR (zero scroll bleed / WebView glitch) */}
          <header className="shrink-0 z-20 border-b border-[var(--border-color)] bg-[var(--surface-primary)] safe-top shadow-xs">
            <div className="max-w-2xl mx-auto px-3 sm:px-4 py-2.5 space-y-2 relative">
              <div
                className={`absolute top-0 left-0 right-0 h-1 bg-[var(--surface-secondary)] overflow-hidden`}
              >
                <div
                  className={`h-full transition-all duration-300 ${
                    isLowTime || timeExpired
                      ? 'bg-red-500 animate-pulse'
                      : isWarningTime
                      ? 'bg-amber-500'
                      : 'bg-[var(--brand-primary)]'
                  }`}
                  style={{ width: `${progressPercent}%` }}
                />
              </div>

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
                      isLowTime || timeExpired
                        ? 'bg-red-500/15 border-red-500/40 text-red-600 dark:text-red-300 animate-pulse'
                        : isWarningTime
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
                    {submissionError && (
                      <div
                        id="omr-submit-error-banner"
                        className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-300 space-y-2"
                      >
                        <div className="flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <p className="leading-relaxed font-medium">{submissionError}</p>
                        </div>
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => void handleSubmit(timeExpired)}
                          className="w-full py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>{language === 'bn' ? 'আবার জমা দেওয়ার চেষ্টা করুন' : 'Retry Submit'}</span>
                        </button>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={handleExitRequest}
                        className="min-h-[44px] px-4 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[var(--text-primary)] text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {language === 'bn' ? 'সংরক্ষণ ও বের হন' : 'Save & Exit'}
                      </button>
                      <button
                        id="exam-omr-submit-btn"
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => setIsSubmitConfirmOpen(true)}
                        className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                        <span>{language === 'bn' ? 'Submit করুন' : 'Confirm & Submit'}</span>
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
              <OnlineExamPaper
                questions={questions}
                selectedAnswers={selectedAnswers}
                language={language}
                totalCount={totalCount}
                answeredCount={answeredCount}
                unansweredCount={unansweredCount}
                isLocked={isOnlineLocked}
                isSubmitting={isSubmitting}
                isAutoSubmitting={isAutoSubmitting}
                timeExpired={timeExpired}
                submissionError={submissionError}
                onSelectOption={(qId, optIdx) => handleSelectOption(qId, optIdx)}
                onClearOption={handleClearOnlineOption}
                onRequestSubmit={() => setIsSubmitConfirmOpen(true)}
                onRetrySubmit={() => void handleSubmit(timeExpired)}
              />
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
                {attempt?.mode === 'omr_digital'
                  ? language === 'bn'
                    ? answeredCount > 0
                      ? 'বের হয়ে গেলে এই OMR পরীক্ষায় দ্বিতীয়বার প্রবেশ বা উত্তর পরিবর্তন করা যাবে না। আপনার সংরক্ষিত উত্তরগুলো নির্ধারিত সময় শেষে স্বয়ংক্রিয়ভাবে মূল্যায়ন হবে।'
                      : 'আপনি এখনো কোনো উত্তর সংরক্ষণ করেননি। বের হয়ে গেলে দ্বিতীয়বার প্রবেশ করা যাবে না এবং কোনো Result যোগ হবে না।'
                    : answeredCount > 0
                    ? 'Exiting permanently locks this OMR attempt. Your saved answers will be evaluated automatically at the exam end time.'
                    : 'You have no saved answers yet. Exiting locks this OMR attempt permanently and no result will be added.'
                  : language === 'bn'
                  ? 'আপনার উত্তরগুলো ফোনেই সংরক্ষিত আছে এবং পুনরায় প্রবেশ করলে সময় ও উত্তর ফিরে পাবেন।'
                  : 'Your answers are saved locally so you can resume your attempt with remaining time intact.'}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={isSavingOmrExit}
                onClick={() => setIsExitConfirmOpen(false)}
                className="py-2.5 rounded-xl border border-[var(--border-color)] text-[var(--text-primary)] font-bold text-xs hover:bg-[var(--surface-secondary)] cursor-pointer disabled:opacity-50"
              >
                {language === 'bn' ? 'চালিয়ে যান' : 'Continue'}
              </button>

              <button
                type="button"
                disabled={isSavingOmrExit}
                onClick={() => void handleConfirmExitActiveExam()}
                className="py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs shadow-sm cursor-pointer active:scale-95 transition-all flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {isSavingOmrExit ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <span>{language === 'bn' ? 'হ্যাঁ, বের হন' : 'Exit Now'}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
