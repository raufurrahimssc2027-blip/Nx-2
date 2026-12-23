import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { db } from '../../lib/firebase';
import { isFirebasePausedForReading } from '../../lib/firebaseReadingIsolation';
import {
  saveStreakData,
  getLocalDateString,
  calculateStreakStats,
  StreakData,
  DEFAULT_STREAK,
} from '../../lib/streakService';
import {
  playStreakCompletionChime,
  playStreakMilestoneChime,
  isStreakSoundEnabled,
  setStreakSoundEnabled,
} from '../../lib/streakAudio';
import { collection, query, where, onSnapshot, getDoc, doc } from 'firebase/firestore';
import { Flame, Check, Trophy, Volume2, VolumeX, Sparkles, ArrowRight, Calendar, Clock } from 'lucide-react';

const MOTIVATIONAL_MESSAGES_BN = [
  'ধারাবাহিকতাই সফলতার আসল চাবিকাঠি। প্রতিদিন একটু একটু করে এগিয়ে যান।',
  'আজকের ছোট ছোট প্রচেষ্টাই আগামীকালের বড় সাফল্যের ভিত্তি।',
  'লক্ষ্যে পৌঁছাতে গতি নয়, নিয়মিত উপস্থিত থাকাই সবচেয়ে গুরুত্বপূর্ণ।',
  'আর একটি নতুন দিন, আপনার স্বপ্নের আরও এক ধাপ কাছে পৌঁছানোর সুযোগ।',
  'আপনার আজকের কঠোর পরিশ্রমকে আগামীকালের আপনি গর্বের সাথে ধন্যবাদ জানাবে।',
];

const MOTIVATIONAL_MESSAGES_EN = [
  'Consistency beats intensity. Keep showing up every single day.',
  'Small daily efforts compound into extraordinary achievements.',
  'One more day of focused study. One step closer to your dream.',
  'Momentum is built in silence. Your future self will thank you.',
  'Success is not an accident; it is the daily habit of excellence.',
];

export const LearningStreakTracker: React.FC = () => {
  const { language } = useLanguage();
  const { currentUser, navigateTo } = useApp();
  const uid = currentUser?.uid || currentUser?.id;

  const [streakData, setStreakData] = useState<StreakData>(DEFAULT_STREAK);
  const [rawDateMap, setRawDateMap] = useState<Record<string, number>>({});
  const [quote, setQuote] = useState<string>('');
  const [showCelebration, setShowCelebration] = useState<boolean>(false);
  const [celebratedMilestone, setCelebratedMilestone] = useState<string | null>(null);
  const [soundActive, setSoundActive] = useState<boolean>(isStreakSoundEnabled);

  // Pick an inspirational message
  useEffect(() => {
    const list = language === 'bn' ? MOTIVATIONAL_MESSAGES_BN : MOTIVATIONAL_MESSAGES_EN;
    const item = list[Math.floor(Math.random() * list.length)];
    setQuote(item);
  }, [language]);

  // Real-time automatic synchronization of study streak from authoritative userDailyActivity
  useEffect(() => {
    if (!uid) return;

    const actQuery = query(
      collection(db, 'userDailyActivity'),
      where('userId', '==', uid)
    );

    const unsubscribe = onSnapshot(actQuery, async (snapshot) => {
      if (isFirebasePausedForReading()) return;
      const dateMap: Record<string, number> = {};
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data.date && typeof data.totalSeconds === 'number') {
          dateMap[data.date] = data.totalSeconds;
        }
      });

      const dailyGoalMinutes = currentUser?.dailyGoalHours ? currentUser.dailyGoalHours * 60 : 30;
      const dailyGoalSeconds = dailyGoalMinutes * 60;
      const stats = calculateStreakStats(dateMap, dailyGoalSeconds);

      // Load metadata
      const localKey = `nexora_streak_${uid}`;
      const savedLocal = localStorage.getItem(localKey);
      let metadata: Partial<StreakData> = {};
      if (savedLocal) {
        try { metadata = JSON.parse(savedLocal); } catch {}
      }

      const docRef = doc(db, 'users', uid, 'progress', 'streak_data');
      try {
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
          metadata = { ...metadata, ...docSnap.data() };
        }
      } catch {}

      const weeklyCompletion: Record<string, boolean> = {};
      stats.eligibleDates.forEach((d) => {
        weeklyCompletion[d] = true;
      });

      // Milestones check
      const milestones = { ...DEFAULT_STREAK.milestones, ...metadata.milestones };
      const milestoneTargets = [3, 7, 14, 30, 60, 100];
      let celebrationMilestone: string | null = null;

      milestoneTargets.forEach((target) => {
        if (stats.currentStreak >= target && !milestones[target.toString()]) {
          milestones[target.toString()] = true;
          celebrationMilestone = target.toString();
        }
      });

      const updatedStreak: StreakData = {
        currentStreak: stats.currentStreak,
        longestStreak: Math.max(metadata.longestStreak || 0, stats.longestStreak),
        lastCompletedDate: stats.eligibleDates[stats.eligibleDates.length - 1] || '',
        weeklyCompletion,
        milestones,
        notificationEnabled: metadata.notificationEnabled !== undefined ? metadata.notificationEnabled : DEFAULT_STREAK.notificationEnabled,
        reminderTime: metadata.reminderTime || DEFAULT_STREAK.reminderTime,
      };

      setStreakData(updatedStreak);
      setRawDateMap(dateMap);

      if (celebrationMilestone) {
        setCelebratedMilestone(celebrationMilestone);
        setShowCelebration(true);
        playStreakMilestoneChime();
        setTimeout(() => {
          setShowCelebration(false);
        }, 5000);
      }

      let isDifferent = true;
      if (savedLocal) {
        try {
          const parsed = JSON.parse(savedLocal);
          isDifferent = parsed.currentStreak !== updatedStreak.currentStreak || parsed.longestStreak !== updatedStreak.longestStreak;
        } catch {}
      }

      if (isDifferent) {
        saveStreakData(uid, updatedStreak);
      }
    },
    (err) => {
      console.warn('[LearningStreakTracker] Activity listener notice:', err);
    });

    return () => unsubscribe();
  }, [uid, currentUser?.dailyGoalHours]);

  const handleToggleSound = () => {
    const nextState = !soundActive;
    setSoundActive(nextState);
    setStreakSoundEnabled(nextState);
    if (nextState) {
      playStreakCompletionChime();
    }
  };

  const todayStr = getLocalDateString();
  const todaySecondsStudied = rawDateMap[todayStr] || 0;
  const dailyGoalMinutes = currentUser?.dailyGoalHours ? currentUser.dailyGoalHours * 60 : 30;
  const isGoalCompletedToday = todaySecondsStudied >= dailyGoalMinutes * 60;
  const todayMinutesStudied = Math.round(todaySecondsStudied / 60);
  const remainingMinutes = Math.max(0, dailyGoalMinutes - todayMinutesStudied);
  const progressPercent = Math.min(100, Math.round((todayMinutesStudied / dailyGoalMinutes) * 100));

  // Milestone target calculation
  const milestoneTarget = useMemo(() => {
    const s = streakData.currentStreak;
    const targets = [3, 7, 14, 30, 60, 100];
    return targets.find((t) => t > s) || 100;
  }, [streakData.currentStreak]);

  // Last 7 days calendar indicators
  const renderWeeklyPills = () => {
    const today = new Date();
    const daysOfWeekEn = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const daysOfWeekBn = ['সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি', 'রবি'];
    const labels = language === 'bn' ? daysOfWeekBn : daysOfWeekEn;

    const currentDayOfWeek = today.getDay();
    const mondayOffset = currentDayOfWeek === 0 ? -6 : 1 - currentDayOfWeek;

    return (
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5 w-full pt-1">
        {Array.from({ length: 7 }).map((_, idx) => {
          const dayDate = new Date(today);
          dayDate.setDate(today.getDate() + mondayOffset + idx);
          const dateStr = getLocalDateString(dayDate);
          const isTargetToday = dateStr === todayStr;
          const isCompleted = streakData.weeklyCompletion[dateStr] || false;
          const isFuture = dayDate.getTime() > Date.now();
          const secondsStudied = rawDateMap[dateStr] || 0;
          const isPartial = secondsStudied > 0 && secondsStudied < dailyGoalMinutes * 60;

          return (
            <div
              key={idx}
              className={`flex flex-col items-center py-2 px-1 rounded-2xl transition-colors duration-200 ${
                isTargetToday
                  ? 'bg-[var(--brand-soft)] border border-[var(--brand-primary)]/30 shadow-2xs'
                  : 'bg-[var(--surface-secondary)]/50 border border-[var(--border-subtle)]'
              }`}
            >
              <span
                className={`text-[10px] font-semibold mb-1.5 ${
                  isTargetToday
                    ? 'text-[var(--brand-primary)] font-bold'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {labels[idx]}
              </span>

              <div
                data-glow={isCompleted ? 'brand' : undefined}
                data-glow-level={isCompleted ? 1 : undefined}
                className={`w-6 h-6 rounded-xl flex items-center justify-center transition-[transform,background-color] ${
                  isCompleted
                    ? 'bg-[var(--brand-primary)] text-white glow-badge scale-105'
                    : isPartial
                    ? 'bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/30'
                    : !isFuture && secondsStudied === 0
                    ? 'bg-black/5 dark:bg-white/5 text-[var(--text-disabled)]'
                    : 'bg-transparent text-[var(--text-disabled)]'
                }`}
              >
                {isCompleted ? (
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                ) : isPartial ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--brand-primary)] animate-pulse" />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-current opacity-40" />
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  if (!uid) return null;

  return (
    <div className="relative glass-panel rounded-3xl p-5 sm:p-6 overflow-hidden space-y-4">
      
      {/* Subtle Ambient Glow */}
      <div className="absolute top-0 right-0 w-56 h-56 bg-[radial-gradient(circle,rgba(59,130,246,0.10)_0%,rgba(59,130,246,0)_70%)] rounded-full pointer-events-none" />

      {/* Top Bar: Title & Sound Toggle */}
      <div className="relative z-10 flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center border border-[var(--brand-primary)]/20 shadow-2xs shrink-0">
            <Flame className="w-4.5 h-4.5 fill-current text-amber-500 dark:text-amber-400" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--brand-primary)] block font-inter truncate">
              {language === 'bn' ? 'ডেইলি লার্নিং স্ট্রিক' : 'DAILY STUDY STREAK'}
            </span>
            <span className="text-xs text-[var(--text-secondary)] font-medium leading-tight block truncate">
              {language === 'bn' ? 'প্রতিদিনের ধারাবাহিকতায় সাফল্য' : 'Consistency builds your future'}
            </span>
          </div>
        </div>

        {/* Sound Toggle */}
        <button
          onClick={handleToggleSound}
          className="p-2 rounded-xl bg-[var(--surface-secondary)]/70 hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--brand-primary)] border border-[var(--border-subtle)] cursor-pointer active:scale-95 transition-[color,background-color,transform] shadow-2xs shrink-0"
          title={soundActive ? (language === 'bn' ? 'সাউন্ড বন্ধ করুন' : 'Mute Sound') : (language === 'bn' ? 'সাউন্ড চালু করুন' : 'Enable Sound')}
          aria-label="Toggle Sound"
        >
          {soundActive ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 opacity-60" />}
        </button>
      </div>

      {/* Main Streak Presentation */}
      <div className="relative z-10 flex items-center justify-between gap-4 pt-1">
        <div className="space-y-1">
          <div className="flex items-baseline gap-2.5">
            <span className="text-4xl sm:text-5xl font-black font-inter tracking-tight text-[var(--brand-primary)] glow-stat">
              {streakData.currentStreak}
            </span>
            <span className="text-sm sm:text-base font-bold text-[var(--text-heading)] uppercase tracking-wide font-inter">
              {language === 'bn' ? 'দিনের স্ট্রিক' : streakData.currentStreak === 1 ? 'DAY STREAK' : 'DAYS STREAK'}
            </span>
          </div>
          <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed font-medium">
            {quote}
          </p>
        </div>

        {/* Milestone Badge */}
        <div className="shrink-0 flex flex-col items-end">
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20 text-[11px] font-semibold text-[var(--brand-primary)]">
            <Trophy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className="font-inter">
              {language === 'bn'
                ? `লক্ষ্য: ${milestoneTarget} দিন`
                : `Target: ${milestoneTarget}d`}
            </span>
          </div>
        </div>
      </div>

      {/* Daily Progress Goal (Automatic Completion based on real study time) */}
      <div className="relative z-10 p-3.5 rounded-2xl bg-[var(--surface-secondary)]/50 border border-[var(--border-subtle)] space-y-2.5">
        <div className="flex items-center justify-between text-xs font-bold text-[var(--text-heading)]">
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'আজকের পড়ার লক্ষ্য' : 'Today’s Study Goal'}</span>
          </span>
          <span className="font-inter font-bold text-[var(--brand-primary)] glow-stat">
            {todayMinutesStudied} / {dailyGoalMinutes} min
          </span>
        </div>

        {/* Smooth Progress Track */}
        <div className="w-full h-2 rounded-full bg-black/5 dark:bg-white/10 overflow-visible">
          <div
            data-glow={progressPercent > 0 ? 'brand' : undefined}
            data-glow-level={progressPercent > 0 ? 2 : undefined}
            className={`h-full rounded-full bg-[var(--brand-primary)] transition-[width] duration-700 ease-out ${progressPercent > 0 ? 'glow-bar' : ''}`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Automated Goal Status State */}
        <div className="flex items-center justify-between text-[11px] font-medium pt-0.5">
          <span className="text-[var(--text-secondary)]">
            {isGoalCompletedToday ? (
              <span className="text-[var(--success-base)] font-bold flex items-center gap-1">
                <Check className="w-3.5 h-3.5 stroke-[3]" />
                {language === 'bn' ? 'আজকের লক্ষ্য স্বয়ংক্রিয়ভাবে সম্পন্ন হয়েছে!' : 'Today’s goal automatically completed!'}
              </span>
            ) : (
              <span className="flex items-center gap-1">
                <Clock className="w-3 h-3 text-[var(--brand-primary)]" />
                {language === 'bn'
                  ? `স্ট্রিক সম্পন্ন হতে আর মাত্র ${remainingMinutes} মিনিট পড়াশোনা প্রয়োজন`
                  : `${remainingMinutes} more minutes of study needed to complete streak`}
              </span>
            )}
          </span>

          <span className="text-[10px] font-bold text-[var(--brand-primary)] font-inter glow-stat">
            {progressPercent}%
          </span>
        </div>
      </div>

      {/* 7-Day Consistency Rhythm */}
      <div className="relative z-10 pt-1 space-y-2">
        <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)]">
          <span>{language === 'bn' ? 'চলতি সপ্তাহের ধারাবাহিকতা' : 'This Week’s Consistency'}</span>
          <span>
            {language === 'bn' ? 'সর্বোচ্চ স্ট্রিক:' : 'Best:'}{' '}
            <strong className="text-[var(--text-heading)] font-inter">{streakData.longestStreak}d</strong>
          </span>
        </div>
        {renderWeeklyPills()}
      </div>

      {/* Action Buttons */}
      <div className="relative z-10 pt-2 flex items-center gap-2 sm:gap-2.5">
        <button
          onClick={() => navigateTo('learn')}
          className="flex-1 py-2.5 px-4 rounded-2xl btn-nexora-primary font-semibold text-xs sm:text-sm active:scale-[0.98] cursor-pointer flex items-center justify-center gap-2 button-text"
        >
          <span>{language === 'bn' ? 'পড়াশোনা চালিয়ে যান' : 'Continue Studying'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        <button
          onClick={() => navigateTo('daily_streak')}
          className="py-2.5 px-3.5 rounded-2xl bg-[var(--brand-soft)] hover:opacity-90 text-[var(--brand-primary)] border border-[var(--brand-primary)]/20 font-semibold text-xs transition-[opacity,transform] active:scale-[0.98] cursor-pointer flex items-center gap-1.5 shadow-2xs shrink-0"
          title={language === 'bn' ? 'স্টাডি ক্যালেন্ডার ও ইতিহাস' : 'Study Calendar & History'}
        >
          <Calendar className="w-4 h-4" />
          <span className="hidden sm:inline">{language === 'bn' ? 'ক্যালেন্ডার' : 'Calendar'}</span>
        </button>
      </div>

      {/* Milestone Celebration Modal Overlay */}
      {showCelebration && (
        <div className="absolute inset-0 bg-black/70 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center space-y-4 animate-fade-in z-50 rounded-3xl">
          <div
            data-glow="amber"
            data-glow-level={3}
            className="w-14 h-14 rounded-2xl bg-amber-500 text-white flex items-center justify-center glow-badge animate-bounce"
          >
            <Trophy className="w-7 h-7 fill-current" />
          </div>
          <div className="space-y-1">
            <h4 className="text-lg font-bold text-white leading-tight font-inter">
              🔥 {celebratedMilestone} {language === 'bn' ? 'দিনের স্ট্রিক মাইলস্টোন!' : 'DAY STREAK MILESTONE!'}
            </h4>
            <p className="text-xs text-slate-200 px-2 leading-relaxed">
              {language === 'bn'
                ? 'অনবদ্য ধারাবাহিকতা! আপনার প্রতিদিনের নিষ্ঠা আপনাকে সাফল্যের শিখরে পৌঁছে দেবে।'
                : 'Outstanding dedication! You are setting a phenomenal learning standard.'}
            </p>
          </div>
          <button
            onClick={() => setShowCelebration(false)}
            className="px-5 py-2 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-bold shadow-md active:scale-95 transition-[opacity,transform] cursor-pointer button-text"
          >
            {language === 'bn' ? 'ধন্যবাদ' : 'Keep Going'}
          </button>
        </div>
      )}
    </div>
  );
};
