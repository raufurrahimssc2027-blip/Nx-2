import React, { useState, useEffect, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { useTheme } from '../../context/ThemeContext';
import { LiveLectureBar } from '../common/LiveLectureBar';
import { UserAvatar } from '../common/UserAvatar';
import { AnimatedView } from '../common/AnimatedView';
import {
  getBangladeshGreeting,
  getBangladeshMotivation,
  getBangladeshTimeTheme,
  getMsUntilNextBangladeshGreetingChange,
  type BangladeshTimeTheme,
} from '../../lib/bangladeshGreeting';
import {
  extractAvatarBorderPalette,
  getInitialAvatarBorderPalette,
  type AvatarBorderPalette,
} from '../../lib/avatarBorderColor';
import {
  ArrowRight,
  Play,
  Check,
  Copy,
  Sun,
  Moon,
} from 'lucide-react';

interface HeroSectionProps {
  announcementText?: string;
  announcementLink?: string;
  onWatchDemo?: () => void;
  onBrowseCourses?: () => void;
}

export const HeroHiCard: React.FC = () => {
  const { language } = useLanguage();
  const { resolvedTheme } = useTheme();
  const { currentUser, getOverallStats, showToast } = useApp();
  const [copiedId, setCopiedId] = useState(false);
  const [greeting, setGreeting] = useState<string>(() => getBangladeshGreeting());
  const [timeTheme, setTimeTheme] = useState<BangladeshTimeTheme>(() => getBangladeshTimeTheme());
  const [motivation, setMotivation] = useState<string>(() =>
    getBangladeshMotivation(new Date(), language === 'en' ? 'en' : 'bn')
  );
  const avatarSrc = currentUser?.avatarUrl || currentUser?.photoURL || '';
  const [avatarPalette, setAvatarPalette] = useState<AvatarBorderPalette>(() =>
    getInitialAvatarBorderPalette(avatarSrc, currentUser?.name)
  );

  useEffect(() => {
    let active = true;
    const fallback = getInitialAvatarBorderPalette(avatarSrc, currentUser?.name);
    setAvatarPalette(fallback);
    if (!avatarSrc) return undefined;
    void extractAvatarBorderPalette(avatarSrc, currentUser?.name).then((palette) => {
      if (active) setAvatarPalette(palette);
    });
    return () => {
      active = false;
    };
  }, [avatarSrc, currentUser?.name]);

  const refreshGreeting = useCallback(() => {
    const now = new Date();
    const nextGreeting = getBangladeshGreeting(now);
    const nextTheme = getBangladeshTimeTheme(now);
    const nextMotivation = getBangladeshMotivation(now, language === 'en' ? 'en' : 'bn');
    setGreeting((prev) => (prev === nextGreeting ? prev : nextGreeting));
    setTimeTheme((prev) => (prev === nextTheme ? prev : nextTheme));
    setMotivation((prev) => (prev === nextMotivation ? prev : nextMotivation));
  }, [language]);

  useEffect(() => {
    let boundaryTimerId: number | null = null;
    let isCancelled = false;

    const scheduleNextBoundary = () => {
      if (boundaryTimerId !== null) {
        window.clearTimeout(boundaryTimerId);
      }
      const waitMs = Math.min(getMsUntilNextBangladeshGreetingChange(), 3600_000);
      boundaryTimerId = window.setTimeout(() => {
        if (isCancelled) return;
        refreshGreeting();
        scheduleNextBoundary();
      }, waitMs);
    };

    refreshGreeting();
    scheduleNextBoundary();

    const fallbackIntervalId = window.setInterval(() => {
      if (document.hidden) return;
      refreshGreeting();
    }, 30_000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        refreshGreeting();
        scheduleNextBoundary();
      }
    };

    const handlePageShow = () => {
      refreshGreeting();
      scheduleNextBoundary();
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('pageshow', handlePageShow);

    let capResumeHandle: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive && !isCancelled) {
          refreshGreeting();
          scheduleNextBoundary();
        }
      }).then((handle) => {
        if (isCancelled) {
          void handle.remove();
        } else {
          capResumeHandle = handle;
        }
      });
    }

    return () => {
      isCancelled = true;
      if (boundaryTimerId !== null) {
        window.clearTimeout(boundaryTimerId);
      }
      window.clearInterval(fallbackIntervalId);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('pageshow', handlePageShow);
      if (capResumeHandle) {
        void capResumeHandle.remove();
      }
    };
  }, [refreshGreeting]);

  const stats = getOverallStats();

  const handleCopyId = () => {
    if (!currentUser) return;
    navigator.clipboard.writeText(currentUser.accountNumber);
    setCopiedId(true);
    showToast(`${currentUser.accountNumber} ক্লিপবোর্ডে কপি করা হয়েছে`, 'success');
    setTimeout(() => setCopiedId(false), 2000);
  };

  if (!currentUser) {
    return null;
  }

  const progressPct = Math.max(0, Math.min(100, Math.round(stats.overallPercentage || 0)));
  const isNightSky = timeTheme === 'evening' || timeTheme === 'night';
  const isDarkSurface = isNightSky || resolvedTheme === 'dark';

  const primaryTextClass = isDarkSurface ? 'text-white' : 'text-slate-900';
  const secondaryTextClass = isDarkSurface ? 'text-slate-300/90' : 'text-slate-600';
  const quoteTextClass = isDarkSurface ? 'text-slate-200/85' : 'text-slate-700';
  const mutedTextClass = isDarkSurface ? 'text-slate-400/70' : 'text-slate-400';
  const greetingTextClass = isDarkSurface
    ? timeTheme === 'night'
      ? 'text-sky-300'
      : timeTheme === 'evening'
      ? 'text-amber-300'
      : timeTheme === 'noon'
      ? 'text-sky-300'
      : 'text-amber-300'
    : timeTheme === 'afternoon' || timeTheme === 'morning'
    ? 'text-amber-800'
    : 'text-sky-700';
  const accentStripColor = isDarkSurface
    ? timeTheme === 'evening' || timeTheme === 'afternoon' || timeTheme === 'morning'
      ? 'bg-amber-400'
      : 'bg-sky-400'
    : timeTheme === 'afternoon' || timeTheme === 'morning'
    ? 'bg-amber-600'
    : 'bg-sky-600';
  const trackBgClass = isDarkSurface ? 'bg-white/12' : 'bg-slate-900/10';
  const progressBarFill = isDarkSurface
    ? timeTheme === 'evening' || timeTheme === 'afternoon' || timeTheme === 'morning'
      ? 'bg-gradient-to-r from-amber-400 to-orange-300'
      : 'bg-gradient-to-r from-sky-400 to-cyan-300'
    : timeTheme === 'afternoon' || timeTheme === 'morning'
    ? 'bg-gradient-to-r from-amber-600 to-orange-500'
    : 'bg-gradient-to-r from-sky-600 to-blue-500';
  const dividerClass = isDarkSurface ? 'border-white/10' : 'border-slate-900/8';

  const nightStars = [
    { top: '18%', left: '62%', size: '2px', dur: '3.2s', delay: '0s' },
    { top: '34%', left: '74%', size: '1.5px', dur: '3.8s', delay: '0.8s' },
    { top: '15%', left: '81%', size: '2px', dur: '2.9s', delay: '1.2s' },
    { top: '58%', left: '68%', size: '1.5px', dur: '4.1s', delay: '0.4s' },
    { top: '24%', left: '92%', size: '1.8px', dur: '3.4s', delay: '1.5s' },
  ];

  const avatarFrameStyle = {
    '--av-primary': avatarPalette.primaryRgb,
    '--av-secondary': avatarPalette.secondaryRgb,
    '--av-glow': avatarPalette.glowRgb,
  } as React.CSSProperties;

  return (
    <div className="space-y-4">
      {/* 01. HI CARD — EXECUTIVE TIME-OF-DAY GREETING + ARCHITECTURAL SKY CREST + PHOTO-MATCHED AVATAR */}
      <AnimatedView glow={isDarkSurface ? 'cyan' : 'blue'} glowIntensity="subtle">
        <div
          className={`hero-sky-card hero-sky--${timeTheme} hero-pass-enter rounded-[24px] p-4.5 sm:p-5 overflow-hidden`}
        >
          {/* Architectural Atmospheric Sky Layer */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            {/* Subtle Concentric Horizon Geometry */}
            <svg
              viewBox="0 0 360 160"
              preserveAspectRatio="none"
              className={`absolute inset-0 w-full h-full ${
                isDarkSurface ? 'text-white/[0.06]' : 'text-slate-900/[0.045]'
              }`}
              fill="none"
            >
              <circle cx="318" cy="34" r="78" stroke="currentColor" strokeWidth="1" />
              <circle cx="318" cy="34" r="118" stroke="currentColor" strokeWidth="0.9" strokeDasharray="4 6" />
              <path d="M0 144 Q 180 112 360 138" stroke="currentColor" strokeWidth="1" />
            </svg>

            {isNightSky ? (
              <>
                {nightStars.map((star, idx) => (
                  <span
                    key={idx}
                    className="hero-star"
                    style={
                      {
                        top: star.top,
                        left: star.left,
                        width: star.size,
                        height: star.size,
                        '--twinkle-dur': star.dur,
                        '--twinkle-delay': star.delay,
                      } as React.CSSProperties
                    }
                  />
                ))}
                <svg
                  viewBox="0 0 48 48"
                  className={`absolute top-3.5 right-22 sm:right-26 w-7 h-7 ${
                    timeTheme === 'night' ? 'text-sky-200/75' : 'text-amber-200/75'
                  }`}
                  fill="currentColor"
                >
                  <path d="M31.4 31.8A15.5 15.5 0 0 1 16.2 8.4a15.5 15.5 0 1 0 21.8 20.6 15.4 15.4 0 0 1-6.6 2.8Z" />
                </svg>
              </>
            ) : (
              <>
                {/* Warm Daylight Horizon Corona */}
                <div
                  className={`hero-celestial-sun ${
                    resolvedTheme === 'dark'
                      ? timeTheme === 'afternoon'
                        ? 'w-40 h-40 -bottom-16 right-12 bg-orange-400/24 blur-2xl'
                        : timeTheme === 'morning'
                        ? 'w-40 h-40 -top-14 right-12 bg-amber-300/24 blur-2xl'
                        : 'w-40 h-40 -top-14 right-12 bg-sky-300/22 blur-2xl'
                      : timeTheme === 'afternoon'
                      ? 'w-40 h-40 -bottom-16 right-12 bg-amber-300/45 blur-2xl'
                      : timeTheme === 'morning'
                      ? 'w-40 h-40 -top-14 right-12 bg-amber-200/55 blur-2xl'
                      : 'w-40 h-40 -top-14 right-12 bg-sky-200/55 blur-2xl'
                  }`}
                />

                {/* Precision Solar Emblem (clearly reads as Daytime in both Light & Dark modes) */}
                <svg
                  viewBox="0 0 64 64"
                  className={`hero-celestial-sun absolute w-10 h-10 sm:w-11 sm:h-11 ${
                    timeTheme === 'afternoon'
                      ? 'bottom-3 right-22 sm:right-26'
                      : 'top-3 right-22 sm:right-26'
                  } ${
                    resolvedTheme === 'dark'
                      ? timeTheme === 'afternoon'
                        ? 'text-orange-300/90'
                        : 'text-amber-300/90'
                      : timeTheme === 'afternoon'
                      ? 'text-orange-500/85'
                      : timeTheme === 'noon'
                      ? 'text-amber-500/90'
                      : 'text-amber-500/85'
                  }`}
                  fill="none"
                >
                  <circle cx="32" cy="32" r="17.5" stroke="currentColor" strokeWidth="1.2" opacity="0.28" />
                  <circle cx="32" cy="32" r="10.5" fill="currentColor" opacity="0.92" />
                  <g stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" opacity="0.72">
                    <line x1="32" y1="7" x2="32" y2="12" />
                    <line x1="32" y1="52" x2="32" y2="57" />
                    <line x1="7" y1="32" x2="12" y2="32" />
                    <line x1="52" y1="32" x2="57" y2="32" />
                    <line x1="14.3" y1="14.3" x2="17.9" y2="17.9" />
                    <line x1="46.1" y1="46.1" x2="49.7" y2="49.7" />
                    <line x1="49.7" y1="14.3" x2="46.1" y2="17.9" />
                    <line x1="17.9" y1="46.1" x2="14.3" y2="49.7" />
                  </g>
                </svg>
              </>
            )}
          </div>

          <div className="relative z-10 space-y-3.5">
            {/* Top Executive Band: Greeting + Tabular Student ID + Photo-Matched Crest */}
            <div className="flex items-center justify-between gap-4">
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap text-xs">
                  <span className={`inline-flex items-center gap-1.5 font-semibold tracking-wide ${greetingTextClass}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${accentStripColor}`} aria-hidden="true" />
                    {isNightSky ? (
                      <Moon className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Sun className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{greeting}</span>
                  </span>

                  <span aria-hidden="true" className={mutedTextClass}>|</span>

                  <button
                    id="home-account-id-badge"
                    type="button"
                    onClick={handleCopyId}
                    className={`inline-flex items-center gap-1.5 font-mono tabular-nums text-[11px] font-semibold tracking-wide ${secondaryTextClass} hover:opacity-100 transition-opacity cursor-pointer outline-none focus-visible:underline`}
                    title="কপি করতে ক্লিক করুন"
                  >
                    <span>{currentUser?.accountNumber || 'NX-000001'}</span>
                    {copiedId ? (
                      <Check className={`w-3 h-3 ${isDarkSurface ? 'text-emerald-300' : 'text-emerald-600'}`} />
                    ) : (
                      <Copy className="w-3 h-3 opacity-65" />
                    )}
                  </button>
                </div>

                <h3 className={`text-[19px] sm:text-[21px] font-bold tracking-tight leading-snug line-clamp-1 ${primaryTextClass}`}>
                  {currentUser?.name || 'শিক্ষার্থী'}
                </h3>
              </div>

              {/* Clean Photo-Matched Adaptive Avatar Crest */}
              <div className="hero-adaptive-avatar-frame shrink-0" style={avatarFrameStyle}>
                <div
                  className={`relative rounded-[15px] p-[2px] ${
                    isDarkSurface ? 'bg-slate-950/90' : 'bg-white/95'
                  }`}
                >
                  <UserAvatar
                    src={avatarSrc}
                    name={currentUser?.name}
                    size="md"
                    className="rounded-[13px] shrink-0"
                  />
                </div>
              </div>
            </div>

            {/* Lower Editorial Band: Motivation + Integrated Learning Meter */}
            <div className={`pt-3 border-t ${dividerClass} space-y-2.5`}>
              <p className={`text-[12.5px] sm:text-[13px] leading-relaxed font-medium ${quoteTextClass}`}>
                “{motivation}”
              </p>

              {stats.totalEnrolled > 0 && (
                <div className="flex items-center gap-3">
                  <div className={`relative h-[5px] flex-1 rounded-full ${trackBgClass} overflow-hidden`}>
                    <div
                      className={`hero-progress-fill h-full rounded-full ${progressBarFill}`}
                      style={{ width: `${Math.max(progressPct, 4)}%` }}
                    />
                  </div>
                  <div className={`flex items-center gap-1.5 text-[11px] shrink-0 ${secondaryTextClass}`}>
                    <span className="font-semibold tabular-nums">{stats.totalCompletedClasses}টি সম্পন্ন</span>
                    <span aria-hidden="true" className={mutedTextClass}>·</span>
                    <span className={`font-mono tabular-nums font-bold ${greetingTextClass}`}>
                      {progressPct}%
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </AnimatedView>

      {/* Live Lecture Bar for Enrolled Students (renders only when live is ON) */}
      <LiveLectureBar />
    </div>
  );
};

export const HeroStructuredLearning: React.FC = () => {
  const { language } = useLanguage();

  return (
    <div className="text-center space-y-3 max-w-xl mx-auto px-2 pt-1">
      {/* Bengali / English Headline with Luminous Confident Glow */}
      <h1 className="nx-display text-balance glow-heading">
        {language === 'bn' ? (
          <>
            পড়াশোনা হোক গোছানো, <br />
            <span className="relative inline-block">
              <span
                aria-hidden="true"
                className="hero-headline-aura pointer-events-none absolute -inset-x-4 -inset-y-1 rounded-full blur-xl"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, var(--hero-aura-1), var(--hero-aura-2), var(--hero-aura-3))',
                }}
              />
              <span className="hero-headline-accent inline-block relative z-10 py-0.5 px-1">
                প্রস্তুতি হোক আত্মবিশ্বাসের
              </span>
              <span
                aria-hidden="true"
                className="hero-underline-draw relative z-10 block h-[3px] w-full rounded-full mt-0.5"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, transparent, var(--hero-accent-1), var(--hero-accent-3))',
                }}
              />
            </span>
          </>
        ) : (
          <>
            Structured Learning, <br />
            <span className="relative inline-block">
              <span
                aria-hidden="true"
                className="hero-headline-aura pointer-events-none absolute -inset-x-4 -inset-y-1 rounded-full blur-xl"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, var(--hero-aura-1), var(--hero-aura-2), var(--hero-aura-3))',
                }}
              />
              <span className="hero-headline-accent inline-block relative z-10 py-0.5 px-1">
                Confident Preparation
              </span>
              <span
                aria-hidden="true"
                className="hero-underline-draw relative z-10 block h-[3px] w-full rounded-full mt-0.5"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, transparent, var(--hero-accent-1), var(--hero-accent-3))',
                }}
              />
            </span>
          </>
        )}
      </h1>

      {/* Subtitle */}
      <p className="nx-body text-[var(--text-secondary)] max-w-md mx-auto text-balance">
        {language === 'bn'
          ? '৬ষ্ঠ শ্রেণি থেকে HSC—প্রতিটি অধ্যায়ের গোছানো লাইভ ক্লাস, অধ্যায় শেষেই নির্ধারিত সময়ের পরীক্ষা, আর লিডারবোর্ডে দেখে নাও নিজের আসল অবস্থান।'
          : 'From Class 6 to HSC: Structured live classes, timed exams after each chapter, and real-time nationwide leaderboard rankings.'}
      </p>
    </div>
  );
};

interface CourseOpenDemoSectionProps {
  onWatchDemo?: () => void;
  onBrowseCourses?: () => void;
}

export const CourseOpenDemoSection: React.FC<CourseOpenDemoSectionProps> = ({
  onWatchDemo,
  onBrowseCourses,
}) => {
  const { language } = useLanguage();
  const { setActiveTab, courses, openClassPlayer } = useApp();

  const handleDemoClass = () => {
    if (onWatchDemo) {
      onWatchDemo();
      return;
    }
    // Find first available demo class or first class of first course
    for (const c of courses) {
      for (const s of c.subjects || []) {
        if (s.classes && s.classes.length > 0) {
          openClassPlayer(s.classes[0].id, c.id);
          return;
        }
      }
    }
    setActiveTab('courses');
  };

  const handleBrowse = () => {
    if (onBrowseCourses) {
      onBrowseCourses();
    } else {
      setActiveTab('courses');
    }
  };

  return (
    <div id="course-open-demo-section" className="flex flex-wrap items-center justify-center gap-3 pt-0.5">
      {/* Primary CTA: Open All Courses */}
      <button
        type="button"
        onClick={handleBrowse}
        className="px-5 py-2.5 rounded-full btn-nexora-primary font-bold text-xs sm:text-sm flex items-center gap-2 shadow-sm active:scale-95 cursor-pointer"
      >
        <span>{language === 'bn' ? 'সবগুলো কোর্স দেখো' : 'Explore All Courses'}</span>
        <ArrowRight className="w-3.5 h-3.5" />
      </button>

      {/* Watch a demo class */}
      <button
        type="button"
        onClick={handleDemoClass}
        className="px-5 py-2.5 rounded-full btn-nexora-secondary font-semibold text-xs sm:text-sm flex items-center gap-2 active:scale-95 cursor-pointer"
      >
        <div className="w-4 h-4 rounded-full bg-[var(--brand-primary)] text-[var(--brand-on-primary)] flex items-center justify-center">
          <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
        </div>
        <span>{language === 'bn' ? 'Watch a demo class' : 'Watch a Demo Class'}</span>
      </button>
    </div>
  );
};

export const HeroSection: React.FC<HeroSectionProps> = ({
  onWatchDemo,
  onBrowseCourses,
}) => {
  return (
    <div className="space-y-4 pt-1">
      <HeroHiCard />
      <HeroStructuredLearning />
      <CourseOpenDemoSection
        onWatchDemo={onWatchDemo}
        onBrowseCourses={onBrowseCourses}
      />
    </div>
  );
};
