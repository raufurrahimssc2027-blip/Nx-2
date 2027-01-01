import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { TopBar } from '../components/common/TopBar';
import { AnimatedView } from '../components/common/AnimatedView';
import { db } from '../lib/firebase';
import {
  saveStreakData,
  getLocalDateString,
  calculateStreakStats,
  StreakData,
  DEFAULT_STREAK,
} from '../lib/streakService';
import {
  playStreakCompletionChime,
  playStreakMilestoneChime,
  isStreakSoundEnabled,
  setStreakSoundEnabled,
} from '../lib/streakAudio';
import { collection, query, where, onSnapshot, doc, getDoc } from 'firebase/firestore';
import {
  Flame,
  Check,
  Trophy,
  Volume2,
  VolumeX,
  Sparkles,
  Calendar as CalendarIcon,
  ArrowRight,
  Zap,
  Award,
  Clock,
  Lock,
  CheckCircle2,
} from 'lucide-react';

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

interface MilestoneInfo {
  days: number;
  titleEn: string;
  titleBn: string;
  subtitleEn: string;
  subtitleBn: string;
}

const MILESTONES: MilestoneInfo[] = [
  { days: 3, titleEn: 'Spark', titleBn: 'সূচনা', subtitleEn: 'First 3 days streak', subtitleBn: 'প্রথম ৩ দিনের স্ট্রিক' },
  { days: 7, titleEn: 'Momentum', titleBn: 'গতিবেগ', subtitleEn: '1 week consistency', subtitleBn: '১ সপ্তাহের ধারাবাহিকতা' },
  { days: 14, titleEn: 'Habit', titleBn: 'অভ্যাস', subtitleEn: '2 weeks unbroken', subtitleBn: '২ সপ্তাহের নিয়মানুবর্তিতা' },
  { days: 30, titleEn: 'Mastery', titleBn: 'মাস্টারি', subtitleEn: '1 month dedication', subtitleBn: '১ মাসের একনিষ্ঠ সাধনা' },
  { days: 60, titleEn: 'Elite', titleBn: 'এলিট', subtitleEn: '2 months discipline', subtitleBn: '২ মাসের অবিচল নিষ্ঠা' },
  { days: 100, titleEn: 'Legend', titleBn: 'কিংবদন্তি', subtitleEn: '100 days milestone', subtitleBn: '১০০ দিনের অনন্য গৌরব' },
];

export const DailyStreakDetailView: React.FC = () => {
  const { language } = useLanguage();
  const { currentUser, goBack, navigateTo } = useApp();
  const uid = currentUser?.uid || currentUser?.id;

  const [streakData, setStreakData] = useState<StreakData>(DEFAULT_STREAK);
  const [allTimeStudySeconds, setAllTimeStudySeconds] = useState<number>(0);
  const [rawDateMap, setRawDateMap] = useState<Record<string, number>>({});
  const [quote, setQuote] = useState<string>('');
  const [showCelebration, setShowCelebration] = useState<boolean>(false);
  const [celebratedMilestone, setCelebratedMilestone] = useState<string | null>(null);
  const [soundActive, setSoundActive] = useState<boolean>(isStreakSoundEnabled);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);

  // Pick inspirational quote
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
      const dateMap: Record<string, number> = {};
      let totalAllTime = 0;

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        if (data.date && typeof data.totalSeconds === 'number') {
          dateMap[data.date] = data.totalSeconds;
          totalAllTime += data.totalSeconds;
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
      setAllTimeStudySeconds(totalAllTime);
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
      console.warn('[DailyStreakDetailView] Activity listener notice:', err);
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

  const milestoneTarget = useMemo(() => {
    const s = streakData.currentStreak;
    const targets = [3, 7, 14, 30, 60, 100];
    return targets.find((t) => t > s) || 100;
  }, [streakData.currentStreak]);

  // Format study seconds into human-readable hours and minutes
  const formattedStudyTime = useMemo(() => {
    const totalMinutes = Math.round(allTimeStudySeconds / 60);
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    if (hours === 0) return `${mins}m`;
    return `${hours}h ${mins}m`;
  }, [allTimeStudySeconds]);

  // Interactive Monthly Calendar - Light & Dark Mode Compatible with Nexora Theme Tokens
  const renderCalendar = () => {
    const today = new Date();
    const year = today.getFullYear();
    const month = today.getMonth();

    const firstDay = new Date(year, month, 1).getDay();
    const adjustedFirstDay = firstDay === 0 ? 6 : firstDay - 1;
    const totalDays = new Date(year, month + 1, 0).getDate();

    const daysOfWeekEn = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const daysOfWeekBn = ['সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি', 'রবি'];
    const weekLabels = language === 'bn' ? daysOfWeekBn : daysOfWeekEn;

    const calendarDays = [];
    for (let i = 0; i < adjustedFirstDay; i++) {
      calendarDays.push(null);
    }
    for (let i = 1; i <= totalDays; i++) {
      calendarDays.push(i);
    }

    const selectedSecs = selectedCalendarDate ? (rawDateMap[selectedCalendarDate] || 0) : null;
    const selectedMins = selectedSecs !== null ? Math.round(selectedSecs / 60) : 0;

    return (
      <AnimatedView>
      <div className="glass-panel rounded-3xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center">
              <CalendarIcon className="w-4 h-4" />
            </div>
            <h4 className="nx-overline font-inter">
              {language === 'bn' ? 'স্টাডি ক্যালেন্ডার' : 'Study Calendar'}
            </h4>
          </div>
          <span className="text-xs font-semibold text-[var(--text-secondary)] font-inter">
            {today.toLocaleString(language === 'bn' ? 'bn-BD' : 'en-US', { month: 'long', year: 'numeric' })}
          </span>
        </div>

        <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center pt-1">
          {weekLabels.map((lbl, idx) => (
            <span key={idx} className="text-[10px] font-bold text-[var(--text-muted)] pb-1">
              {lbl}
            </span>
          ))}

          {calendarDays.map((day, idx) => {
            if (day === null) {
              return <div key={`empty-${idx}`} className="w-7 h-7 sm:w-8 sm:h-8" />;
            }

            const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const isToday = dateStr === todayStr;
            const targetSecs = dailyGoalMinutes * 60;
            const secondsStudied = rawDateMap[dateStr] || 0;
            const isCompleted = secondsStudied >= targetSecs;
            const isPartial = secondsStudied > 0 && secondsStudied < targetSecs;
            const isSelected = selectedCalendarDate === dateStr;

            let nodeClass = 'bg-[var(--surface-secondary)]/50 text-[var(--text-secondary)]';

            if (isCompleted) {
              nodeClass = 'bg-[var(--brand-primary)] text-white font-bold';
            } else if (isPartial) {
              nodeClass = 'bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/30 font-semibold';
            } else if (isToday) {
              nodeClass = 'bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)] font-bold';
            }

            if (isSelected) {
              nodeClass += ' border border-[var(--brand-primary)]/70 scale-105 glow-control';
            }

            return (
              <button
                type="button"
                key={`day-${day}`}
                onClick={() => setSelectedCalendarDate(dateStr === selectedCalendarDate ? null : dateStr)}
                data-glow={isSelected || isCompleted ? 'brand' : undefined}
                data-glow-level={isSelected ? 2 : isCompleted ? 1 : undefined}
                data-glow-selected={isSelected ? 'true' : undefined}
                className={`w-7 h-7 sm:w-8 sm:h-8 rounded-xl flex items-center justify-center text-xs transition-all relative select-none mx-auto cursor-pointer active:scale-95 ${nodeClass}`}
                title={`${dateStr}: ${Math.round(secondsStudied / 60)} min`}
              >
                <span className="font-inter text-[11px] sm:text-xs">{day}</span>
                {isCompleted && (
                  <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-white text-[var(--brand-primary)] rounded-full flex items-center justify-center text-[7px] font-black shadow-xs">
                    ✓
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Selected date details */}
        {selectedCalendarDate && (
          <div className="p-3 rounded-2xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20 flex items-center justify-between text-xs animate-fade-in">
            <span className="font-medium text-[var(--text-secondary)]">
              {selectedCalendarDate}
            </span>
            <span className="font-bold text-[var(--text-heading)]">
              {selectedMins > 0
                ? `${selectedMins} ${language === 'bn' ? 'মিনিট পড়াশোনা' : 'minutes studied'}`
                : (language === 'bn' ? 'কোনো পড়াশোনার রেকর্ড নেই' : 'No study logged')}
            </span>
          </div>
        )}

        {/* Calendar Legend */}
        <div className="flex items-center justify-center gap-4 text-[10px] text-[var(--text-muted)] pt-1">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'স্ট্রিক সম্পন্ন' : 'Completed'}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--brand-soft)] border border-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'আংশিক' : 'Partial'}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--brand-soft)] border-2 border-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'আজ' : 'Today'}</span>
          </div>
        </div>
      </div>
      </AnimatedView>
    );
  };

  return (
    <div id="daily-streak-detail-view" className="min-h-screen text-[var(--text-primary)] pb-24 transition-colors relative flex flex-col">
      <TopBar
        title={language === 'bn' ? 'ডেইলি স্ট্রিক' : 'Daily Streak'}
        showBack={true}
        onBack={goBack}
      />

      <main className="max-w-md mx-auto px-4 pt-3 space-y-4 w-full flex-1">
        
        {/* HERO CARD: Clean Minimal Glass matching Nexora Theme */}
        <AnimatedView glow="amber" glowSecondary="blue" glowIntensity="soft">
        <div className="relative glass-panel rounded-3xl p-5 sm:p-6 overflow-hidden space-y-4">
          
          {/* Subtle Ambient Radial Glow */}
          <div className="absolute top-0 right-0 w-64 h-64 bg-[radial-gradient(circle,rgba(59,130,246,0.10)_0%,rgba(59,130,246,0)_70%)] rounded-full pointer-events-none" />

          {/* Top Bar with Sound Toggle */}
          <div className="relative z-10 flex items-center justify-between pb-3.5 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center border border-[var(--brand-primary)]/20 shadow-2xs shrink-0">
                <Flame className="w-4.5 h-4.5 fill-current animate-pulse text-amber-500 dark:text-amber-400" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--brand-primary)] block font-inter truncate">
                  {language === 'bn' ? 'স্টাডি স্ট্রিক' : 'STUDY STREAK'}
                </span>
                <span className="text-xs text-[var(--text-secondary)] font-medium leading-none block truncate">
                  {language === 'bn' ? 'ধারাবাহিকতায় গড়ুন নিজের ভবিষ্যৎ' : 'Momentum built day by day'}
                </span>
              </div>
            </div>

            <button
              onClick={handleToggleSound}
              className="p-2 rounded-xl bg-[var(--surface-secondary)]/70 hover:bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--brand-primary)] border border-[var(--border-subtle)] cursor-pointer active:scale-95 transition-all shadow-2xs shrink-0"
              title={soundActive ? (language === 'bn' ? 'সাউন্ড বন্ধ করুন' : 'Mute') : (language === 'bn' ? 'সাউন্ড চালু করুন' : 'Unmute')}
              aria-label="Toggle Sound"
            >
              {soundActive ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 opacity-60" />}
            </button>
          </div>

          {/* Streak Number & Headline */}
          <div className="relative z-10 py-1 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-baseline gap-2.5">
                <span className="text-5xl sm:text-6xl font-black font-inter tracking-tight text-[var(--brand-primary)] drop-shadow-2xs">
                  {streakData.currentStreak}
                </span>
                <span className="text-sm sm:text-base font-bold text-[var(--text-heading)] uppercase tracking-wide font-inter">
                  {language === 'bn' ? 'দিনের স্ট্রিক' : streakData.currentStreak === 1 ? 'DAY STREAK' : 'DAYS STREAK'}
                </span>
              </div>

              {/* Next Milestone Badge */}
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20 text-[11px] font-semibold text-[var(--brand-primary)] shrink-0">
                <Trophy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="font-inter">
                  {language === 'bn'
                    ? `লক্ষ্য: ${milestoneTarget} দিন`
                    : `Target: ${milestoneTarget}d`}
                </span>
              </div>
            </div>

            <p className="nx-secondary font-medium">
              {quote}
            </p>
          </div>

          {/* Daily Goal: Automated study-time evaluation */}
          <div className="relative z-10 p-4 rounded-2xl bg-[var(--surface-secondary)]/50 border border-[var(--border-subtle)] space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-[var(--text-heading)]">
              <span className="flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                <span>{language === 'bn' ? 'আজকের পড়ার লক্ষ্য' : 'Today’s Study Goal'}</span>
              </span>
              <span className="font-inter font-bold text-[var(--brand-primary)]">
                {todayMinutesStudied} / {dailyGoalMinutes} min
              </span>
            </div>

            {/* Smooth Progress Bar */}
            <div className="w-full h-2 rounded-full bg-black/5 dark:bg-white/10 overflow-visible">
              <div
                data-glow={progressPercent > 0 ? 'brand' : undefined}
                data-glow-level={progressPercent > 0 ? 2 : undefined}
                className={`h-full rounded-full bg-[var(--brand-primary)] transition-all duration-700 ease-out ${progressPercent > 0 ? 'glow-bar' : ''}`}
                style={{ width: `${progressPercent}%` }}
              />
            </div>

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

              <span className="text-[10px] font-bold text-[var(--brand-primary)] font-inter">
                {progressPercent}%
              </span>
            </div>
          </div>
        </div>
        </AnimatedView>

        {/* THREE KEY METRICS ROW */}
        <div className="grid grid-cols-3 gap-2 sm:gap-2.5 text-center">
          <AnimatedView staggerIndex={0} className="h-full" glow="brand" glowIntensity="subtle" glowSize="sm">
          <div className="h-full p-3 sm:p-3.5 glass-panel rounded-2xl space-y-1">
            <div className="w-6 h-6 mx-auto rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center mb-1">
              <Clock className="w-3.5 h-3.5" />
            </div>
            <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] font-semibold block truncate">
              {language === 'bn' ? 'মোট অধ্যয়ন' : 'Total Studied'}
            </span>
            <span className="text-sm font-bold font-inter text-[var(--text-heading)] block">
              {formattedStudyTime}
            </span>
          </div>
          </AnimatedView>

          <AnimatedView staggerIndex={1} className="h-full" glow="orange" glowIntensity="subtle" glowSize="sm">
          <div className="h-full p-3 sm:p-3.5 glass-panel rounded-2xl space-y-1">
            <div className="w-6 h-6 mx-auto rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center mb-1">
              <Flame className="w-3.5 h-3.5" />
            </div>
            <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] font-semibold block truncate">
              {language === 'bn' ? 'সর্বোচ্চ স্ট্রিক' : 'Longest'}
            </span>
            <span className="text-sm font-bold font-inter text-[var(--text-heading)] block">
              {streakData.longestStreak}d
            </span>
          </div>
          </AnimatedView>

          <AnimatedView staggerIndex={2} className="h-full" glow="gold" glowIntensity="subtle" glowSize="sm">
          <div className="h-full p-3 sm:p-3.5 glass-panel rounded-2xl space-y-1">
            <div className="w-6 h-6 mx-auto rounded-lg bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center mb-1">
              <Award className="w-3.5 h-3.5" />
            </div>
            <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] font-semibold block truncate">
              {language === 'bn' ? 'সক্রিয় দিন' : 'Active Days'}
            </span>
            <span className="text-sm font-bold font-inter text-[var(--text-heading)] block">
              {Object.keys(rawDateMap).filter((d) => rawDateMap[d] >= 60).length}d
            </span>
          </div>
          </AnimatedView>
        </div>

        {/* MONTHLY CALENDAR SECTION */}
        {renderCalendar()}

        {/* MILESTONE ROADMAP SECTION */}
        <AnimatedView glow="gold" glowIntensity="subtle">
        <div className="glass-panel rounded-3xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <Trophy className="w-4 h-4" />
              </div>
              <h4 className="nx-overline font-inter">
                {language === 'bn' ? 'স্ট্রিক মাইলস্টোন' : 'Streak Milestones'}
              </h4>
            </div>
            <span className="text-[11px] text-[var(--text-secondary)] font-medium font-inter">
              {streakData.currentStreak} {language === 'bn' ? 'দিন অর্জিত' : 'days completed'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
            {MILESTONES.map((m) => {
              const isUnlocked = streakData.currentStreak >= m.days;
              const isCurrentTarget = !isUnlocked && milestoneTarget === m.days;

              return (
                <div
                  key={m.days}
                  data-glow={isUnlocked ? 'emerald' : isCurrentTarget ? 'blue' : undefined}
                  className={`p-3 rounded-2xl transition-all duration-300 relative flex flex-col justify-between ${
                    isUnlocked
                      ? 'bg-[var(--brand-soft)] border border-[var(--brand-primary)]/30 shadow-2xs adaptive-glow-edge adaptive-glow--subtle'
                      : isCurrentTarget
                      ? 'bg-[var(--surface-secondary)] border border-[var(--brand-primary)] adaptive-glow-edge adaptive-glow--subtle'
                      : 'bg-[var(--surface-secondary)]/40 border border-[var(--border-subtle)] opacity-70'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-extrabold font-inter text-[var(--text-heading)]">
                      {m.days} {language === 'bn' ? 'দিন' : 'Days'}
                    </span>
                    {isUnlocked ? (
                      <CheckCircle2 className="w-4 h-4 text-[var(--success-base)] shrink-0" />
                    ) : isCurrentTarget ? (
                      <Sparkles className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0 animate-pulse" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-[var(--text-disabled)] shrink-0 opacity-60" />
                    )}
                  </div>

                  <div>
                    <span className="text-xs font-bold text-[var(--brand-primary)] block leading-tight">
                      {language === 'bn' ? m.titleBn : m.titleEn}
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)] block leading-tight pt-0.5">
                      {language === 'bn' ? m.subtitleBn : m.subtitleEn}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        </AnimatedView>

        {/* PRIMARY ACTION CTA */}
        <AnimatedView>
        <div className="pt-2">
          <button
            onClick={() => navigateTo('learn')}
            className="w-full py-3.5 px-4 rounded-2xl bg-[var(--brand-primary)] hover:opacity-95 text-white font-semibold text-sm shadow-sm active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2 button-text"
          >
            <span>{language === 'bn' ? 'পড়াশোনা চালিয়ে যান' : 'Continue Studying'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
        </AnimatedView>

      </main>

      {/* Milestone Celebration Modal Overlay */}
      {showCelebration && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center space-y-4 overflow-hidden overscroll-none z-50">
          <div
            data-glow="amber"
            data-glow-level={3}
            className="w-16 h-16 rounded-3xl bg-amber-500 text-white flex items-center justify-center glow-badge animate-bounce"
          >
            <Trophy className="w-8 h-8 fill-current" />
          </div>
          <div className="space-y-1.5 max-w-sm">
            <h4 className="text-xl font-bold text-white leading-tight font-inter">
              🔥 {celebratedMilestone} {language === 'bn' ? 'দিনের স্ট্রিক মাইলস্টোন!' : 'DAY STREAK MILESTONE!'}
            </h4>
            <p className="text-xs text-slate-200 px-3 leading-relaxed">
              {language === 'bn'
                ? 'অনবদ্য ধারাবাহিকতা! আপনার প্রতিদিনের নিষ্ঠা আপনাকে সাফল্যের শিখরে পৌঁছে দেবে।'
                : 'Outstanding dedication! You are setting a phenomenal learning standard.'}
            </p>
          </div>
          <button
            onClick={() => setShowCelebration(false)}
            className="px-6 py-2.5 rounded-2xl bg-[var(--brand-primary)] text-white text-xs font-bold shadow-md active:scale-95 transition-all cursor-pointer button-text"
          >
            {language === 'bn' ? 'ধন্যবাদ' : 'Keep Going'}
          </button>
        </div>
      )}
    </div>
  );
};
