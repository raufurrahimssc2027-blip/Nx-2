import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, CheckSquare, X } from 'lucide-react';

interface PracticeRowSpec {
  id: string;
  title: string;
  meta: string;
}

const PRACTICE_ROWS: readonly PracticeRowSpec[] = [
  { id: 'chem', title: 'রসায়ন', meta: 'Chapter 2 · 30 CQ · 25 MCQ' },
  { id: 'fin', title: 'ফিন্যান্স ও ব্যাংকিং', meta: 'Chapter 4 · 35 CQ · 35 MCQ' },
  { id: 'civics', title: 'পৌরনীতি ও নাগরিকতা', meta: 'Chapter 3 · 20 CQ · 35 MCQ' },
  { id: 'ict', title: 'আইসিটি', meta: 'Chapter 6 · 25 CQ · 25 MCQ' },
];

interface QuizPreviewQuestion {
  id: string;
  number: number;
  total: number;
  timer: string;
  progressPercent: number;
  question: string;
  options: readonly { label: 'A' | 'B' | 'C' | 'D'; text: string }[];
  selectedIndex: number;
}

const QUIZ_PREVIEW_QUESTIONS: readonly QuizPreviewQuestion[] = [
  {
    id: 'q1',
    number: 9,
    total: 20,
    timer: '12:51',
    progressPercent: 45,
    question: '1 মোল CO₂ এর ভর কত? (C=12, O=16)',
    options: [
      { label: 'A', text: '28 g' },
      { label: 'B', text: '32 g' },
      { label: 'C', text: '44 g' },
      { label: 'D', text: '60 g' },
    ],
    selectedIndex: 2,
  },
  {
    id: 'q2',
    number: 13,
    total: 20,
    timer: '9:07',
    progressPercent: 65,
    question: 'সালোকসংশ্লেষণে উৎপন্ন গ্যাস কোনটি?',
    options: [
      { label: 'A', text: 'N₂' },
      { label: 'B', text: 'CO₂' },
      { label: 'C', text: 'H₂' },
      { label: 'D', text: 'O₂' },
    ],
    selectedIndex: 3,
  },
  {
    id: 'q3',
    number: 17,
    total: 20,
    timer: '4:33',
    progressPercent: 85,
    question: 'sin 30° এর মান কত?',
    options: [
      { label: 'A', text: '1/2' },
      { label: 'B', text: '√3/2' },
      { label: 'C', text: '1' },
      { label: 'D', text: '1/√2' },
    ],
    selectedIndex: 0,
  },
];

function isRectVisibleInViewport(node: HTMLElement, marginPx = 80): boolean {
  const rect = node.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  const vw = window.innerWidth || document.documentElement.clientWidth || 0;
  return (
    rect.bottom >= -marginPx &&
    rect.top <= vh + marginPx &&
    rect.right >= -marginPx &&
    rect.left <= vw + marginPx
  );
}

function getPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function usePreviewActive(ref: React.RefObject<HTMLDivElement | null>): {
  isActive: boolean;
  prefersReducedMotion: boolean;
} {
  const [isInView, setIsInView] = useState(false);
  const [isTabVisible, setIsTabVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(getPrefersReducedMotion);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    // Immediate rect check so already-visible cards animate without waiting for IO after splash/tab switch
    const syncRect = () => {
      if (typeof window === 'undefined') return;
      setIsInView(isRectVisibleInViewport(node, 80));
    };

    syncRect();

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) {
            setIsInView(entry.isIntersecting);
          }
        },
        { threshold: 0.01, rootMargin: '80px 0px 80px 0px' }
      );
      observer.observe(node);
    } else {
      setIsInView(true);
    }

    // Re-evaluate immediately when a cached tab toggles display: none -> block
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        syncRect();
      });
      resizeObserver.observe(node);
    }

    const onWake = () => {
      setIsTabVisible(document.visibilityState !== 'hidden');
      syncRect();
    };

    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('pageshow', onWake);
    window.addEventListener('focus', onWake);

    return () => {
      observer?.disconnect();
      resizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('pageshow', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [ref]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    let mql: MediaQueryList;
    try {
      mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    } catch {
      return;
    }
    setPrefersReducedMotion(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    // Fallback for older Android WebView (pre-Chrome 88 / API 29)
    if (typeof mql.addListener === 'function') {
      mql.addListener(onChange);
      return () => mql.removeListener(onChange);
    }
    return undefined;
  }, []);

  return {
    isActive: isInView && isTabVisible && !prefersReducedMotion,
    prefersReducedMotion,
  };
}

/**
 * 1:1 visual & timing replication of the reference Practice Sheet animated preview.
 * Visual demonstration only — never mutates student progress or Firebase state.
 * Always renders a complete visible fallback (stage 8) when paused or reduced-motion is enabled.
 */
export const PracticeSheetShowcasePreview: React.FC = React.memo(() => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const { isActive, prefersReducedMotion } = usePreviewActive(stageRef);

  // stage:
  // 0 = empty reset, 1 = r1 visible, 2 = r1 checked, 3 = r2 visible, 4 = r2 checked,
  // 5 = r3 visible, 6 = r3 checked, 7 = r4 visible, 8 = r4 checked (hold / static fallback), 9 = fade reset
  const [stage, setStage] = useState<number>(8);

  useEffect(() => {
    if (prefersReducedMotion || !isActive) {
      setStage(8);
      return;
    }

    const timers: number[] = [];
    const runCycle = () => {
      setStage(0);
      timers.push(window.setTimeout(() => setStage(1), 280));
      timers.push(window.setTimeout(() => setStage(2), 620));
      timers.push(window.setTimeout(() => setStage(3), 1120));
      timers.push(window.setTimeout(() => setStage(4), 1460));
      timers.push(window.setTimeout(() => setStage(5), 1960));
      timers.push(window.setTimeout(() => setStage(6), 2300));
      timers.push(window.setTimeout(() => setStage(7), 2800));
      timers.push(window.setTimeout(() => setStage(8), 3140));
      timers.push(window.setTimeout(() => setStage(9), 4850));
      timers.push(window.setTimeout(runCycle, 5500));
    };

    runCycle();

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [isActive, prefersReducedMotion]);

  const completedCount =
    stage >= 8 ? 4 : stage >= 6 ? 3 : stage >= 4 ? 2 : stage >= 2 ? 1 : 0;
  const progressWidth = stage === 9 || stage === 0 ? 0 : completedCount * 24 + (completedCount === 4 ? 4 : 0);

  return (
    <div
      ref={stageRef}
      aria-hidden="true"
      className="relative flex items-center justify-center rounded-2xl bg-[var(--bg-secondary)]/75 dark:bg-[#08172E]/55 border border-[var(--border-subtle)] py-6 sm:py-7 px-4 sm:px-6 select-none pointer-events-none overflow-hidden"
    >
      {/* Soft ambient accent halo centered behind inner card */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(64% 68% at 50% 50%, rgba(var(--accent-rgb), 0.14) 0%, rgba(var(--accent-deep-rgb), 0.04) 45%, transparent 76%)',
        }}
      />

      {/* Centered compact Practice Sheet widget matching reference proportions & app card surface */}
      <div
        className={`relative z-10 w-full max-w-[264px] sm:max-w-[288px] rounded-[18px] glass-panel border border-[var(--border-color)] px-4 py-4 shadow-[0_12px_28px_-10px_rgba(var(--accent-deep-rgb),0.14)] dark:shadow-[0_16px_34px_-12px_rgba(2,6,23,0.65)] space-y-3.5 nexora-smooth-float${isActive ? '' : ' nexora-float-paused'}`}
        style={isActive ? { willChange: 'transform' } : undefined}
      >
        {/* Top Row: "Practice sheet" + right checkbox-square icon */}
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-semibold text-[var(--brand-primary)] tracking-tight">
            Practice sheet
          </span>
          <CheckSquare className="w-3.5 h-3.5 text-[var(--brand-primary)]/80" strokeWidth={2} />
        </div>

        {/* Fixed-height 4-row list (zero layout shift across reveal & loop reset) */}
        <div className="space-y-2.5 py-0.5">
          {PRACTICE_ROWS.map((row, idx) => {
            const visibleThreshold = idx * 2 + 1;
            const checkedThreshold = idx * 2 + 2;
            const isVisible = stage !== 9 && stage >= visibleThreshold;
            const isChecked = stage !== 9 && stage >= checkedThreshold;

            return (
              <div
                key={row.id}
                className="flex items-center gap-3 transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{
                  opacity: isVisible ? 1 : 0,
                  transform: isVisible ? 'translate3d(0, 0, 0)' : 'translate3d(0, 7px, 0)',
                }}
              >
                {/* Circle completion badge */}
                <div
                  className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 border transition-[background-color,border-color,transform] duration-[250ms] ease-out ${
                    isChecked
                      ? 'bg-emerald-500 border-emerald-400/50 text-white scale-100'
                      : 'bg-[var(--surface-secondary)] border-[var(--border-color)] text-[var(--text-disabled)] scale-95'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" strokeWidth={2.8} />
                </div>

                {/* Chapter label & question counts */}
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-bold text-[var(--text-heading)] leading-tight truncate">
                    {row.title}
                  </p>
                  <p className="text-[10px] text-[var(--text-secondary)] leading-tight mt-0.5 font-medium truncate">
                    {row.meta}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom Progress Bar (matches reference label + inline track with no % number) */}
        <div className="flex items-center gap-3 pt-1">
          <span className="text-[9.5px] font-semibold tracking-[0.14em] uppercase text-[var(--text-muted)] shrink-0">
            PROGRESS
          </span>
          <div className="flex-1 h-1.5 rounded-full bg-[var(--surface-secondary)] border border-[var(--border-subtle)] overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--brand-primary)] transition-[width] duration-[450ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ width: `${progressWidth}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
});

/**
 * 1:1 visual & timing replication of the reference tilted Quiz animated preview.
 * Visual demonstration only — never submits real answers or alters quiz data.
 * Separates 3D perspective tilt wrapper from the GPU floating transform so Android WebView
 * preserves both the exact angle and smooth floating motion.
 */
export const QuizShowcasePreview: React.FC = React.memo(() => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const { isActive, prefersReducedMotion } = usePreviewActive(stageRef);

  const [questionIdx, setQuestionIdx] = useState<number>(0);
  const [phase, setPhase] = useState<'enter' | 'selected' | 'exit'>('selected');

  useEffect(() => {
    if (prefersReducedMotion || !isActive) {
      setPhase('selected');
      return;
    }

    let activeIndex = 0;
    const timers: number[] = [];

    const runQuestion = (idx: number) => {
      setQuestionIdx(idx);
      setPhase('enter');

      timers.push(
        window.setTimeout(() => {
          setPhase('selected');
        }, 680)
      );

      timers.push(
        window.setTimeout(() => {
          setPhase('exit');
        }, 2080)
      );

      timers.push(
        window.setTimeout(() => {
          activeIndex = (idx + 1) % QUIZ_PREVIEW_QUESTIONS.length;
          runQuestion(activeIndex);
        }, 2400)
      );
    };

    runQuestion(0);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [isActive, prefersReducedMotion]);

  const currentQ = QUIZ_PREVIEW_QUESTIONS[questionIdx];
  const isContentExiting = phase === 'exit';

  return (
    <div
      ref={stageRef}
      aria-hidden="true"
      className="relative flex items-center justify-center rounded-2xl bg-[var(--bg-secondary)]/75 dark:bg-[#08172E]/55 border border-[var(--border-subtle)] py-7 sm:py-8 px-4 sm:px-6 select-none pointer-events-none overflow-hidden min-h-[346px] sm:min-h-[364px]"
    >
      {/* Subtle accent ambient glow centered behind tilted quiz card */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(64% 68% at 50% 50%, rgba(var(--accent-rgb), 0.14) 0%, rgba(var(--accent-deep-rgb), 0.04) 45%, transparent 76%)',
        }}
      />

      {/* Outer tilted perspective wrapper isolated from inner floating keyframe transform */}
      <div
        className="relative z-10 w-full max-w-[264px] sm:max-w-[292px]"
        style={{
          transform: 'perspective(1000px) rotateX(2deg) rotateY(-3deg) rotateZ(1.6deg)',
          transformOrigin: '50% 50%',
        }}
      >
        <div
          className={`w-full rounded-[18px] glass-panel border border-[var(--border-color)] px-4 py-3.5 shadow-[0_14px_32px_-10px_rgba(var(--accent-deep-rgb),0.16)] dark:shadow-[0_16px_38px_-14px_rgba(2,6,23,0.70)] space-y-3 nexora-smooth-float${isActive ? '' : ' nexora-float-paused'}`}
          style={isActive ? { willChange: 'transform' } : undefined}
        >
          {/* Top Progress Bar */}
          <div className="h-[3px] w-full rounded-full bg-[var(--surface-secondary)] overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--brand-primary)] transition-[width] duration-[450ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ width: `${currentQ.progressPercent}%` }}
            />
          </div>

          {/* Question Header: QUESTION X / 20 & blue timer pill */}
          <div
            className="flex items-center justify-between transition-opacity duration-[220ms] ease-out"
            style={{ opacity: isContentExiting ? 0.35 : 1 }}
          >
            <span className="text-[10px] font-bold tracking-[0.12em] uppercase text-[var(--text-muted)] tabular-nums">
              QUESTION {currentQ.number} / {currentQ.total}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-[var(--brand-soft)] border border-[var(--brand-primary)]/25 text-[10.5px] font-bold text-[var(--brand-primary)] tabular-nums leading-tight">
              {currentQ.timer}
            </span>
          </div>

          {/* Outer exit-transition wrapper isolated from inner entrance keyframe */}
          <div
            className="transition-[opacity,transform] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              opacity: isContentExiting ? 0 : 1,
              transform: isContentExiting ? 'translate3d(0, -4px, 0)' : 'translate3d(0, 0, 0)',
            }}
          >
            <div
              key={currentQ.id}
              className={`space-y-2.5${isActive ? ' nexora-quiz-question-enter' : ''}`}
            >
              <div className="h-[38px] flex items-center overflow-hidden">
                <p className="text-[12.5px] sm:text-[13px] font-bold text-[var(--text-heading)] leading-snug line-clamp-2">
                  {currentQ.question}
                </p>
              </div>

              <div className="space-y-1.5">
                {currentQ.options.map((opt, idx) => {
                  const isSelected = phase === 'selected' && currentQ.selectedIndex === idx;
                  return (
                    <div
                      key={opt.label}
                      className={`px-2.5 py-2 rounded-xl border flex items-center justify-between gap-2 transition-[background-color,border-color] duration-[220ms] ease-out ${
                        isSelected
                          ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)]/70'
                          : 'bg-[var(--surface-primary)]/80 dark:bg-white/[0.04] border-[var(--border-color)]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 transition-[background-color,color] duration-[220ms] ease-out ${
                            isSelected
                              ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]'
                              : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {opt.label}
                        </span>
                        <span
                          className={`text-[11.5px] leading-none truncate transition-colors duration-[220ms] ease-out ${
                            isSelected ? 'text-[var(--brand-primary)] dark:text-white font-bold' : 'text-[var(--text-primary)]/85 font-medium'
                          }`}
                        >
                          {opt.text}
                        </span>
                      </div>

                      <Check
                        className={`w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0 transition-opacity duration-200 ${
                          isSelected ? 'opacity-100' : 'opacity-0'
                        }`}
                        strokeWidth={2.6}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});

interface OmrPreviewRow {
  num: string;
  marked: number;
  correct: number;
}

const OMR_PREVIEW_ROWS: readonly OmrPreviewRow[] = [
  { num: '01', marked: 1, correct: 1 }, // B ✓
  { num: '02', marked: 2, correct: 2 }, // C ✓
  { num: '03', marked: 0, correct: 0 }, // A ✓
  { num: '04', marked: 3, correct: 1 }, // D ✕ (answer B)
  { num: '05', marked: 1, correct: 1 }, // B ✓
];

const OMR_LETTERS = ['A', 'B', 'C', 'D'] as const;

/**
 * 3D tilted animated OMR showcase preview demonstrating the full student workflow:
 * 1) Filling bubbles on the OMR sheet
 * 2) Capturing a photo with camera viewfinder brackets + shutter flash + optical scan beam
 * 3) Revealing the instant auto-graded result card with score ring and negative marking
 */
export const OmrShowcasePreview: React.FC = React.memo(() => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const { isActive, prefersReducedMotion } = usePreviewActive(stageRef);

  // phase: 'filling' -> 'scanning' -> 'result' -> 'reset'
  const [filledCount, setFilledCount] = useState<number>(5);
  const [phase, setPhase] = useState<'filling' | 'scanning' | 'result' | 'reset'>('result');
  const [checkedCount, setCheckedCount] = useState<number>(5);
  const [scanSeq, setScanSeq] = useState<number>(0);

  useEffect(() => {
    if (prefersReducedMotion || !isActive) {
      setFilledCount(5);
      setCheckedCount(5);
      setPhase('result');
      return;
    }

    const timers: number[] = [];

    const runCycle = () => {
      setPhase('filling');
      setFilledCount(0);
      setCheckedCount(0);

      // Fill bubbles one by one like real pen shading
      timers.push(window.setTimeout(() => setFilledCount(1), 320));
      timers.push(window.setTimeout(() => setFilledCount(2), 700));
      timers.push(window.setTimeout(() => setFilledCount(3), 1080));
      timers.push(window.setTimeout(() => setFilledCount(4), 1460));
      timers.push(window.setTimeout(() => setFilledCount(5), 1840));

      // Trigger camera capture + laser scan
      timers.push(
        window.setTimeout(() => {
          setScanSeq((s) => s + 1);
          setPhase('scanning');
        }, 2350)
      );

      // Lock detected rows as scan line sweeps down
      timers.push(window.setTimeout(() => setCheckedCount(1), 2620));
      timers.push(window.setTimeout(() => setCheckedCount(2), 2880));
      timers.push(window.setTimeout(() => setCheckedCount(3), 3140));
      timers.push(window.setTimeout(() => setCheckedCount(4), 3400));
      timers.push(window.setTimeout(() => setCheckedCount(5), 3660));

      // Flip cleanly into instant result summary
      timers.push(window.setTimeout(() => setPhase('result'), 4180));

      // Hold result then fade reset
      timers.push(window.setTimeout(() => setPhase('reset'), 6650));
      timers.push(window.setTimeout(runCycle, 7100));
    };

    runCycle();

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [isActive, prefersReducedMotion]);

  const showResult = phase === 'result';
  const showScan = phase === 'scanning';
  const isReset = phase === 'reset';

  // Ring geometry for 80% accuracy (4/5 correct)
  const radius = 22;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = showResult ? circumference * 0.2 : circumference;

  const statusLabel = showResult
    ? 'ফলাফল প্রস্তুত'
    : showScan
    ? 'স্ক্যান হচ্ছে...'
    : 'পূরণ হচ্ছে...';

  return (
    <div
      ref={stageRef}
      aria-hidden="true"
      className="relative flex items-center justify-center rounded-2xl bg-[var(--bg-secondary)]/75 dark:bg-[#08172E]/55 border border-[var(--border-subtle)] py-7 sm:py-8 px-4 sm:px-6 select-none pointer-events-none overflow-hidden min-h-[358px] sm:min-h-[372px]"
    >
      {/* Subtle accent ambient halo */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(64% 68% at 50% 50%, rgba(var(--accent-rgb), 0.16) 0%, rgba(var(--accent-deep-rgb), 0.06) 46%, transparent 76%)',
        }}
      />

      {/* Counter-tilted 3D perspective stage matching QuizShowcasePreview rhythm */}
      <div
        className="relative z-10 w-full max-w-[268px] sm:max-w-[292px]"
        style={{
          transform: 'perspective(1050px) rotateX(2.5deg) rotateY(3.2deg) rotateZ(-1.4deg)',
          transformOrigin: '50% 50%',
        }}
      >
        <div
          className={`relative w-full rounded-[18px] glass-panel border border-[var(--border-color)] px-4 py-3.5 shadow-[0_14px_32px_-10px_rgba(var(--accent-rgb),0.18)] dark:shadow-[0_16px_38px_-14px_rgba(2,6,23,0.72)] overflow-hidden transition-opacity duration-300 nexora-smooth-float${
            isActive ? '' : ' nexora-float-paused'
          }`}
          style={{
            opacity: isReset ? 0.15 : 1,
            willChange: isActive ? 'transform' : undefined,
          }}
        >
          {/* OMR Sheet Header — locked height & persistent icon slot prevent width/height jitter */}
          <div className="h-6 shrink-0 flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)] whitespace-nowrap">
            <div className="flex items-center gap-1.5 text-[10.5px] font-bold tracking-wider uppercase text-[var(--brand-primary)] shrink-0">
              <span>OMR · SET A</span>
            </div>
            <div className="flex items-center gap-1 text-[10px] font-semibold text-[var(--text-secondary)] shrink-0">
              <Camera
                className={`w-3 h-3 text-[var(--brand-primary)] shrink-0 transition-opacity duration-200 ${
                  showScan ? 'opacity-100' : 'opacity-0'
                }`}
                strokeWidth={2.2}
              />
              <span
                className={`whitespace-nowrap ${
                  showResult
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : showScan
                    ? 'text-[var(--brand-primary)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {statusLabel}
              </span>
            </div>
          </div>

          {/* 5-Row Interactive Bubble Sheet — fixed h-[184px] locks total card height across all phases */}
          <div className="relative mt-2.5 mb-2 h-[184px] shrink-0 overflow-hidden">
            <div className="h-full flex flex-col justify-between">
              {OMR_PREVIEW_ROWS.map((row, rowIdx) => {
                const isFilled = rowIdx < filledCount;
                const isScanned = rowIdx < checkedCount;
                const isCorrect = row.marked === row.correct;

                return (
                  <div
                    key={row.num}
                    className={`h-[32px] shrink-0 flex items-center justify-between gap-2 px-2 rounded-lg transition-colors duration-200 ${
                      isScanned
                        ? isCorrect
                          ? 'bg-emerald-500/10'
                          : 'bg-rose-500/10'
                        : 'bg-transparent'
                    }`}
                  >
                    <span className="font-mono tabular-nums text-[10.5px] font-bold text-[var(--text-muted)] w-5 shrink-0">
                      {row.num}
                    </span>

                    <div className="flex items-center gap-2.5">
                      {OMR_LETTERS.map((letter, optIdx) => {
                        const isShaded = isFilled && row.marked === optIdx;
                        const isTrueAnswer = isScanned && !isCorrect && row.correct === optIdx;

                        return (
                          <span
                            key={letter}
                            className={`w-[22px] h-[22px] rounded-full text-[9.5px] font-bold flex items-center justify-center border transition-[background-color,border-color,color,transform] duration-200 ${
                              isShaded
                                ? isScanned
                                  ? isCorrect
                                    ? 'bg-emerald-500 border-emerald-500 text-white omr-bubble-pop'
                                    : 'bg-rose-500 border-rose-500 text-white omr-bubble-pop'
                                  : 'bg-slate-900 dark:bg-[var(--brand-primary)] border-slate-900 dark:border-[var(--brand-primary)] text-white dark:text-[var(--brand-on-primary)] omr-bubble-pop'
                                : isTrueAnswer
                                ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                                : 'border-slate-300 dark:border-white/25 text-[var(--text-secondary)] bg-transparent'
                            }`}
                          >
                            {letter}
                          </span>
                        );
                      })}
                    </div>

                    {/* Mini scan detection indicator */}
                    <span className="w-4 h-4 flex items-center justify-center shrink-0">
                      {isScanned &&
                        (isCorrect ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" strokeWidth={3} />
                        ) : (
                          <X className="w-3.5 h-3.5 text-rose-500" strokeWidth={3} />
                        ))}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Camera Viewfinder Brackets & Optical Accent Scan Beam */}
            {showScan && (
              <>
                <div
                  key={`flash-${scanSeq}`}
                  className="pointer-events-none absolute inset-0 bg-white omr-shutter-flash z-20"
                />
                {/* 4 corner viewfinder guides */}
                <span className="pointer-events-none absolute top-0.5 left-0 w-3.5 h-3.5 border-t-2 border-l-2 border-[var(--brand-primary)] rounded-tl-sm" />
                <span className="pointer-events-none absolute top-0.5 right-0 w-3.5 h-3.5 border-t-2 border-r-2 border-[var(--brand-primary)] rounded-tr-sm" />
                <span className="pointer-events-none absolute bottom-0 left-0 w-3.5 h-3.5 border-b-2 border-l-2 border-[var(--brand-primary)] rounded-bl-sm" />
                <span className="pointer-events-none absolute bottom-0 right-0 w-3.5 h-3.5 border-b-2 border-r-2 border-[var(--brand-primary)] rounded-br-sm" />

                {/* Glowing laser line sweeping top -> bottom */}
                <div
                  key={`beam-${scanSeq}`}
                  className="pointer-events-none absolute inset-x-0 top-0 h-[3px] omr-scan-beam z-30"
                  style={{
                    backgroundImage: 'linear-gradient(to right, transparent, var(--brand-primary), transparent)',
                    boxShadow: '0 0 14px 3px rgba(var(--accent-rgb), 0.65)',
                  }}
                />
              </>
            )}

            {/* Instant 3D Result Card Reveal — bounded cleanly within inset-0 */}
            {showResult && (
              <div
                key={`res-${scanSeq}`}
                className="absolute inset-0 z-30 rounded-[14px] bg-[var(--bg-card)]/96 dark:bg-[#0D1E3B]/96 backdrop-blur-md border border-[var(--brand-primary)]/25 p-3 flex flex-col justify-between shadow-lg overflow-hidden omr-result-flip-in"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {/* Animated Circular Score Ring */}
                  <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
                    <svg className="w-12 h-12 -rotate-90" viewBox="0 0 56 56">
                      <circle
                        cx="28"
                        cy="28"
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="5"
                        className="text-slate-200 dark:text-white/12"
                      />
                      <circle
                        cx="28"
                        cy="28"
                        r={radius}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="5"
                        strokeLinecap="round"
                        strokeDasharray={circumference}
                        strokeDashoffset={dashOffset}
                        className="text-emerald-500 transition-[stroke-dashoffset] duration-700 ease-out"
                      />
                    </svg>
                    <span className="absolute font-mono tabular-nums text-[11px] font-bold text-[var(--text-heading)]">
                      80%
                    </span>
                  </div>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-[12.5px] font-bold text-[var(--text-heading)] leading-tight truncate">
                      স্কোর: 3.75 / 5
                    </p>
                    <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-secondary)] whitespace-nowrap">
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        সঠিক 4
                      </span>
                      <span aria-hidden="true" className="opacity-45">·</span>
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        ভুল 1
                      </span>
                    </div>
                    <p className="text-[9.5px] text-[var(--text-muted)] truncate">
                      নেগেটিভ মার্ক -0.25 সহ মূল্যায়ন
                    </p>
                  </div>
                </div>

                {/* Mini 5-question verification strip */}
                <div className="flex items-center justify-between pt-2 border-t border-[var(--border-subtle)]">
                  {OMR_PREVIEW_ROWS.map((row) => {
                    const ok = row.marked === row.correct;
                    return (
                      <div key={row.num} className="flex flex-col items-center gap-0.5">
                        <span
                          className={`w-5 h-5 rounded-full text-white flex items-center justify-center ${
                            ok ? 'bg-emerald-500' : 'bg-rose-500'
                          }`}
                        >
                          {ok ? (
                            <Check className="w-3 h-3" strokeWidth={3} />
                          ) : (
                            <X className="w-3 h-3" strokeWidth={3} />
                          )}
                        </span>
                        <span className="font-mono tabular-nums text-[9px] text-[var(--text-muted)] leading-none">
                          {row.num}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Bottom step progress strip showing the 3-step story */}
          <div className="h-6 shrink-0 flex items-center justify-between pt-2 border-t border-[var(--border-subtle)] text-[9.5px] font-semibold whitespace-nowrap">
            <span className={phase === 'filling' ? 'text-[var(--brand-primary)]' : 'text-[var(--text-muted)]'}>
              ১. পূরণ
            </span>
            <span aria-hidden="true" className="text-[var(--text-muted)]/40">→</span>
            <span className={showScan ? 'text-[var(--brand-primary)]' : 'text-[var(--text-muted)]'}>
              ২. ছবি স্ক্যান
            </span>
            <span aria-hidden="true" className="text-[var(--text-muted)]/40">→</span>
            <span className={showResult ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-muted)]'}>
              ৩. ফলাফল
            </span>
          </div>
        </div>
      </div>
    </div>
  );
});
