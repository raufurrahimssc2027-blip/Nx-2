import React, { useState, useEffect, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { LiveLectureBar } from '../common/LiveLectureBar';
import { UserAvatar } from '../common/UserAvatar';
import { AnimatedView } from '../common/AnimatedView';
import {
  getBangladeshGreeting,
  getMsUntilNextBangladeshGreetingChange,
} from '../../lib/bangladeshGreeting';
import {
  ArrowRight,
  Play,
  Check,
  Copy,
} from 'lucide-react';

interface HeroSectionProps {
  announcementText?: string;
  announcementLink?: string;
  onWatchDemo?: () => void;
  onBrowseCourses?: () => void;
}

export const HeroHiCard: React.FC = () => {
  const { currentUser, getOverallStats, showToast } = useApp();
  const [copiedId, setCopiedId] = useState(false);
  const [greeting, setGreeting] = useState<string>(() => getBangladeshGreeting());

  const refreshGreeting = useCallback(() => {
    const next = getBangladeshGreeting();
    setGreeting((prev) => (prev === next ? prev : next));
  }, []);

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

  return (
    <div className="space-y-4">
      {/* 01. HI CARD (GOOD MORNING) */}
      <AnimatedView glow="blue" glowIntensity="subtle">
        <div className="relative glass-panel rounded-3xl p-4 sm:p-5 overflow-hidden nexora-card-settle nexora-soft-sheen">
          <div className="relative z-10 flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className="text-xs font-semibold text-[var(--brand-primary)]">
                  {greeting} 👋
                </span>

                <button
                  id="home-account-id-badge"
                  onClick={handleCopyId}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/20 text-[11px] font-inter font-bold tracking-tight hover:opacity-90 active:scale-95 transition-[opacity,transform] cursor-pointer"
                  title="কপি করতে ক্লিক করুন"
                >
                  <span>{currentUser?.accountNumber || 'NX-000001'}</span>
                  {copiedId ? (
                    <Check className="w-3 h-3 text-[var(--success-base)]" />
                  ) : (
                    <Copy className="w-3 h-3 opacity-70" />
                  )}
                </button>
              </div>

              <h3 className="nx-h3 tracking-tight line-clamp-1">
                {currentUser?.name || 'শিক্ষার্থী'}
              </h3>

              <p className="nx-meta mt-0.5 line-clamp-1 font-normal">
                {stats.totalEnrolled > 0
                  ? `${stats.totalCompletedClasses}টি ক্লাস সম্পন্ন • ${stats.overallPercentage}% সামগ্রিক অগ্রগতি`
                  : 'নেক্সোরা এডুকেশনে আপনার যাত্রা শুরু করুন'}
              </p>
            </div>

            <UserAvatar
              src={currentUser?.avatarUrl || currentUser?.photoURL}
              name={currentUser?.name}
              size="md"
              className="ring-2 ring-[var(--brand-primary)]/30 rounded-2xl shadow-md shrink-0"
            />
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
    <div className="text-center space-y-3 max-w-xl mx-auto px-2">
      {/* Bengali Headline */}
      <h1 className="nx-display text-balance glow-heading">
        {language === 'bn' ? (
          <>
            পড়াশোনা হোক গোছানো, <br />
            <span className="text-[var(--brand-primary)] dark:text-sky-400 glow-text-accent">প্রস্তুতি হোক আত্মবিশ্বাসের</span> ✨
          </>
        ) : (
          <>
            Structured Learning, <br />
            <span className="text-[var(--brand-primary)] dark:text-sky-400 glow-text-accent">Confident Preparation</span> ✨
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
        <div className="w-4 h-4 rounded-full bg-[var(--brand-primary)] text-white flex items-center justify-center">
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
