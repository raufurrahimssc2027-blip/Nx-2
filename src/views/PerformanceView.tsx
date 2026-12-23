import React, { useState, useEffect, useMemo, useRef, startTransition } from 'react';
import { doc, updateDoc, serverTimestamp, collection, getDocs, query, limit } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { QuizPerformanceSection } from '../components/quiz/QuizPerformanceSection';
import { LearningStreakTracker } from '../components/home/LearningStreakTracker';
import { VirtualList } from '../components/common/VirtualList';
import { AnimatedView } from '../components/common/AnimatedView';
import {
  subscribeToLast7DaysActivity,
  DayActivityItem,
  formatLearningDuration,
  formatFullLearningDurationBn,
  getLast7CalendarDays,
} from '../lib/activityTrackerService';

import {
  getCachedViewDataSync,
  hasCachedViewDataSync,
  isCachedViewDataFreshSync,
  setCachedViewData,
} from '../lib/appViewCache';

const LEADERBOARD_CACHE_TTL_MS = 15 * 60 * 1000;
const LEADERBOARD_CACHE_KEY = 'pub:leaderboardV1';
interface CachedLeaderboardPayload {
  items: any[];
  totalStudentsCount: number;
}
interface CachedWeeklyActivityPayload {
  days: DayActivityItem[];
  weeklyTotalSeconds: number;
  allTimeStudySeconds: number;
}
let leaderboardCache: { ts: number; usersDocs: any[]; activityDocs: any[] } | null = null;

function formatDurationToEnglish(seconds: number, compact: boolean = false): string {
  if (!seconds || seconds <= 0) return '0 min';
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);

  if (h > 0) {
    if (m > 0 && m < 60) {
      return compact ? `${h}h ${m}m` : `${h} ${h === 1 ? 'hour' : 'hours'} ${m} min`;
    }
    const finalHours = m === 60 ? h + 1 : h;
    return compact ? `${finalHours}h` : `${finalHours} ${finalHours === 1 ? 'hour' : 'hours'}`;
  }

  const mins = Math.round(seconds / 60);
  if (mins > 0) {
    return compact ? `${mins} min` : `${mins} min`;
  }

  const secs = Math.round(seconds);
  return compact ? `${secs} sec` : `${secs} sec`;
}

import {
  BarChart3,
  CheckCircle2,
  Clock,
  Layers,
  Award,
  TrendingUp,
  Calendar,
  Sparkles,
  ChevronRight,
  BookOpen,
  Target,
  ChevronDown,
} from 'lucide-react';

export const PerformanceView: React.FC = () => {
  const { language, t } = useLanguage();
  const { currentUser, courses, getOverallStats, openClassPlayer, hasActiveCourseAccess } = useApp();

  const currentStudentUid = currentUser?.uid || currentUser?.id;

  const stats = getOverallStats();

  // Tab selection inside Performance screen
  const [activeSubTab, setActiveSubTab] = useState<'progress' | 'leaderboard'>('progress');
  const [hasVisitedLeaderboard, setHasVisitedLeaderboard] = useState<boolean>(false);

  const initialWeekly = currentStudentUid
    ? getCachedViewDataSync<CachedWeeklyActivityPayload>(`u:${currentStudentUid}:weeklyActivity`)
    : undefined;

  // Real 7 calendar days activity tracking state
  const [weeklyDays, setWeeklyDays] = useState<DayActivityItem[]>(() => initialWeekly?.days ?? []);
  const [weeklyTotalSeconds, setWeeklyTotalSeconds] = useState<number>(() => initialWeekly?.weeklyTotalSeconds ?? 0);
  const [allTimeStudySeconds, setAllTimeStudySeconds] = useState<number>(() => initialWeekly?.allTimeStudySeconds ?? 0);
  const [selectedDayInfo, setSelectedDayInfo] = useState<DayActivityItem | null>(null);

  const initialLeaderboard = getCachedViewDataSync<CachedLeaderboardPayload>(LEADERBOARD_CACHE_KEY);

  // Study Leaderboard state
  const [timePeriod, setTimePeriod] = useState<'this_week' | 'all_time'>('all_time');
  const [rawLeaderboardItems, setRawLeaderboardItems] = useState<any[]>(() => initialLeaderboard?.items ?? []);
  const [loadingLeaderboard, setLoadingLeaderboard] = useState<boolean>(
    () => !hasCachedViewDataSync(LEADERBOARD_CACHE_KEY)
  );
  const [totalStudentsCount, setTotalStudentsCount] = useState<number>(
    () => initialLeaderboard?.totalStudentsCount ?? 0
  );

  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  const allTimeStudySecondsRef = useRef(allTimeStudySeconds);
  allTimeStudySecondsRef.current = allTimeStudySeconds;
  const weeklyTotalSecondsRef = useRef(weeklyTotalSeconds);
  weeklyTotalSecondsRef.current = weeklyTotalSeconds;
  const rawLeaderboardItemsRef = useRef(rawLeaderboardItems);
  rawLeaderboardItemsRef.current = rawLeaderboardItems;

  // Daily Study Goal state
  const [dailyGoalHours, setDailyGoalHours] = useState<number | null>(() => {
    if (currentUser?.dailyGoalHours && currentUser.dailyGoalHours > 0) {
      return currentUser.dailyGoalHours;
    }
    const uid = currentUser?.uid || currentUser?.id;
    if (uid) {
      const saved = localStorage.getItem(`nexora_daily_goal_${uid}`);
      if (saved && !isNaN(Number(saved)) && Number(saved) > 0) {
        return Number(saved);
      }
    }
    const guestSaved = localStorage.getItem('nexora_daily_goal_guest');
    if (guestSaved && !isNaN(Number(guestSaved)) && Number(guestSaved) > 0) {
      return Number(guestSaved);
    }
    return null; // No goal selected yet
  });

  const [isGoalSelectorOpen, setIsGoalSelectorOpen] = useState<boolean>(false);
  const [customGoalInput, setCustomGoalInput] = useState<string>('');

  // Sync state if currentUser.dailyGoalHours updates
  useEffect(() => {
    if (currentUser?.dailyGoalHours && currentUser.dailyGoalHours > 0) {
      setDailyGoalHours(currentUser.dailyGoalHours);
    }
  }, [currentUser?.dailyGoalHours]);

  // Persistent goal update handler
  const handleSelectDailyGoal = async (hours: number) => {
    if (hours <= 0) return;
    setDailyGoalHours(hours);
    setIsGoalSelectorOpen(false);

    const uid = currentUser?.uid || currentUser?.id;
    if (uid) {
      try {
        localStorage.setItem(`nexora_daily_goal_${uid}`, String(hours));
        await updateDoc(doc(db, 'users', uid), {
          dailyGoalHours: hours,
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.warn('[Firestore] Failed to update daily goal:', err);
      }
    } else {
      localStorage.setItem('nexora_daily_goal_guest', String(hours));
    }
  };

  // Subscribe to real-time learning activity for student
  useEffect(() => {
    const studentUid = currentUser?.uid || currentUser?.id;
    if (!studentUid) return;

    const weeklyCacheKey = `u:${studentUid}:weeklyActivity`;
    const cachedWeekly = getCachedViewDataSync<CachedWeeklyActivityPayload>(weeklyCacheKey);
    if (cachedWeekly) {
      setWeeklyDays(cachedWeekly.days);
      setWeeklyTotalSeconds(cachedWeekly.weeklyTotalSeconds);
      setAllTimeStudySeconds(cachedWeekly.allTimeStudySeconds);
    }

    const unsubscribe = subscribeToLast7DaysActivity(
      studentUid,
      (days, totalWeekSecs, totalAllSecs) => {
        setWeeklyDays(days);
        setWeeklyTotalSeconds(totalWeekSecs);
        setAllTimeStudySeconds(totalAllSecs);
        setCachedViewData(weeklyCacheKey, {
          days,
          weeklyTotalSeconds: totalWeekSecs,
          allTimeStudySeconds: totalAllSecs,
        });
      }
    );

    return () => {
      unsubscribe();
    };
  }, [currentUser?.uid, currentUser?.id]);

  // Real-time synchronization of Study Leaderboard using authoritative Firestore users & activities
  useEffect(() => {
    if (activeSubTab !== 'leaderboard') return;

    const hasExistingLeaderboard =
      rawLeaderboardItemsRef.current.length > 0 || hasCachedViewDataSync(LEADERBOARD_CACHE_KEY);
    if (!hasExistingLeaderboard) {
      setLoadingLeaderboard(true);
    }

    let usersDocs: any[] = [];
    let activityDocs: any[] = [];

    const recalculateAndSet = () => {
      const studentsMap = new Map<string, any>();
      let studentCount = 0;

      usersDocs.forEach((docSnap) => {
        const u = docSnap.data();
        // Exclude admins to only rank genuine registered students, but ALWAYS include the currently logged-in user so they can verify/test their leaderboard rank!
        if ((u.role === 'admin' || u.role === 'super_admin') && docSnap.id !== currentStudentUid) return;

        studentCount++;
        const safeCreatedAt = typeof u.createdAt === 'string' ? u.createdAt : typeof u.joinedDate === 'string' ? u.joinedDate : '';
        studentsMap.set(docSnap.id, {
          id: docSnap.id,
          name: u.name || (u.email ? u.email.split('@')[0] : 'Student'),
          avatarUrl: u.avatarUrl || u.photoURL || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
          createdAt: safeCreatedAt,
          accountNumber: u.accountNumber || '',
          canonicalStudySeconds: Number(u.totalStudySeconds) || 0,
        });
      });

      // Always guarantee current logged-in student is present in studentsMap
      const activeUser = currentUserRef.current;
      if (currentStudentUid && !studentsMap.has(currentStudentUid)) {
        studentCount++;
        studentsMap.set(currentStudentUid, {
          id: currentStudentUid,
          name: activeUser?.name || (activeUser?.email ? activeUser.email.split('@')[0] : 'Student'),
          avatarUrl: activeUser?.avatarUrl || activeUser?.photoURL || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
          createdAt: typeof activeUser?.createdAt === 'string' ? activeUser.createdAt : activeUser?.joinedDate || '',
          accountNumber: activeUser?.accountNumber || '',
          canonicalStudySeconds: Number(activeUser?.totalStudySeconds) || 0,
        });
      }

      setTotalStudentsCount(studentCount);

      // Aggregate all student daily activities
      const timeMap = new Map<string, { totalSeconds: number; lastActiveTime: number; weeklySeconds: number }>();
      const baseDays = getLast7CalendarDays();
      const minDate = baseDays.length > 0 ? baseDays[0].date : '';

      activityDocs.forEach((docSnap) => {
        const act = docSnap.data();
        const userId = act.userId || (docSnap.id.includes('_') ? docSnap.id.substring(0, docSnap.id.lastIndexOf('_')) : docSnap.id);
        if (!userId) return;

        const seconds = Number(act.totalSeconds) || 0;
        if (seconds <= 0) return;

        // Parse tie-breaker achievement timestamp
        let lastActive = 0;
        if (act.lastUpdated) {
          lastActive = new Date(act.lastUpdated).getTime();
        } else if (act.updatedAtServer) {
          if (act.updatedAtServer.toDate) {
            lastActive = act.updatedAtServer.toDate().getTime();
          } else if (act.updatedAtServer.seconds) {
            lastActive = act.updatedAtServer.seconds * 1000;
          } else {
            lastActive = new Date(act.updatedAtServer).getTime();
          }
        }

        const actDate = (act.date || '').trim();
        const isThisWeek = Boolean(minDate && actDate && actDate >= minDate);

        const existing = timeMap.get(userId) || { totalSeconds: 0, lastActiveTime: 0, weeklySeconds: 0 };
        timeMap.set(userId, {
          totalSeconds: existing.totalSeconds + seconds,
          weeklySeconds: existing.weeklySeconds + (isThisWeek ? seconds : 0),
          lastActiveTime: Math.max(existing.lastActiveTime, lastActive),
        });
      });

      // Merge student profiles with their authoritative study times
      const items: any[] = [];
      studentsMap.forEach((student, uid) => {
        const actInfo = timeMap.get(uid) || { totalSeconds: 0, lastActiveTime: 0, weeklySeconds: 0 };

        // Authoritatively take maximum across canonical field and daily activities
        let lifetimeSeconds = Math.max(student.canonicalStudySeconds || 0, actInfo.totalSeconds || 0);
        let weekSeconds = actInfo.weeklySeconds || 0;

        // For currently active student, seamlessly bind to their live Analytics values
        if (uid === currentStudentUid) {
          lifetimeSeconds = Math.max(
            lifetimeSeconds,
            allTimeStudySecondsRef.current || 0,
            Number(currentUserRef.current?.totalStudySeconds) || 0
          );
          weekSeconds = Math.max(weekSeconds, weeklyTotalSecondsRef.current || 0);
        }

        items.push({
          ...student,
          totalSeconds: lifetimeSeconds,
          weeklySeconds: weekSeconds,
          lastActiveTime: actInfo.lastActiveTime,
        });
      });

      setRawLeaderboardItems(items);
      setCachedViewData(LEADERBOARD_CACHE_KEY, { items, totalStudentsCount: studentCount });
      setLoadingLeaderboard(false);
    };

    let cancelled = false;

    const loadLeaderboard = async () => {
      if (isCachedViewDataFreshSync(LEADERBOARD_CACHE_KEY, LEADERBOARD_CACHE_TTL_MS)) {
        const persisted = getCachedViewDataSync<CachedLeaderboardPayload>(LEADERBOARD_CACHE_KEY);
        if (persisted && Array.isArray(persisted.items)) {
          if (rawLeaderboardItemsRef.current.length === 0) {
            setRawLeaderboardItems(persisted.items);
            setTotalStudentsCount(persisted.totalStudentsCount);
          }
          setLoadingLeaderboard(false);
          return;
        }
      }

      if (leaderboardCache && Date.now() - leaderboardCache.ts < LEADERBOARD_CACHE_TTL_MS) {
        usersDocs = leaderboardCache.usersDocs;
        activityDocs = leaderboardCache.activityDocs;
        recalculateAndSet();
        return;
      }

      try {
        const [usersSnap, activitySnap] = await Promise.all([
          getDocs(query(collection(db, 'users'), limit(300))),
          getDocs(query(collection(db, 'userDailyActivity'), limit(600))),
        ]);
        if (cancelled) return;
        usersDocs = usersSnap.docs;
        activityDocs = activitySnap.docs;
        leaderboardCache = { ts: Date.now(), usersDocs, activityDocs };
        recalculateAndSet();
      } catch (err) {
        if (cancelled) return;
        console.warn('[Leaderboard] Failed to load leaderboard data:', err);
        if (leaderboardCache) {
          usersDocs = leaderboardCache.usersDocs;
          activityDocs = leaderboardCache.activityDocs;
          recalculateAndSet();
        } else {
          setLoadingLeaderboard(false);
        }
      }
    };

    void loadLeaderboard();

    // Listen to local study time updates for instant responsiveness (0 Firestore reads)
    const handleLocalUpdate = () => {
      if (usersDocs.length > 0 || activityDocs.length > 0) {
        recalculateAndSet();
      }
    };
    window.addEventListener('nx-learning-time-updated', handleLocalUpdate);

    return () => {
      cancelled = true;
      window.removeEventListener('nx-learning-time-updated', handleLocalUpdate);
    };
  }, [activeSubTab, currentStudentUid]);

  // Dynamically compute rankings based on selection (This Week vs All Time),
  // overlaying the current student's live study seconds without triggering Firestore refetches
  const currentUserTotalStudySeconds = Number(currentUser?.totalStudySeconds) || 0;
  const processedLeaderboard = useMemo(() => {
    const items = rawLeaderboardItems.map((item) => {
      if (currentStudentUid && item.id === currentStudentUid) {
        return {
          ...item,
          totalSeconds: Math.max(item.totalSeconds || 0, allTimeStudySeconds || 0, currentUserTotalStudySeconds),
          weeklySeconds: Math.max(item.weeklySeconds || 0, weeklyTotalSeconds || 0),
        };
      }
      return item;
    });

    items.sort((a, b) => {
      const scoreA = timePeriod === 'this_week' ? a.weeklySeconds : a.totalSeconds;
      const scoreB = timePeriod === 'this_week' ? b.weeklySeconds : b.totalSeconds;

      if (scoreB !== scoreA) {
        return scoreB - scoreA;
      }
      // Rule 2: Earlier achievement of that study time gets priority
      if (a.lastActiveTime && b.lastActiveTime) {
        if (a.lastActiveTime !== b.lastActiveTime) {
          return a.lastActiveTime - b.lastActiveTime;
        }
      } else if (a.lastActiveTime || b.lastActiveTime) {
        return a.lastActiveTime ? -1 : 1;
      }
      // Rule 3: Fallback to signup date (earlier gets priority)
      const dateA = new Date(a.createdAt || 0).getTime();
      const dateB = new Date(b.createdAt || 0).getTime();
      return dateA - dateB;
    });

    return items.map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));
  }, [rawLeaderboardItems, timePeriod, currentStudentUid, allTimeStudySeconds, weeklyTotalSeconds, currentUserTotalStudySeconds]);

  // Split leaderboard into podium (Rank 1-3) and top 4-20 list
  const podium = useMemo(() => {
    const first = processedLeaderboard.find((s) => s.rank === 1);
    const second = processedLeaderboard.find((s) => s.rank === 2);
    const third = processedLeaderboard.find((s) => s.rank === 3);
    return { first, second, third };
  }, [processedLeaderboard]);

  const remainingStudents = useMemo(() => {
    return processedLeaderboard.filter((s) => s.rank >= 4 && s.rank <= 20);
  }, [processedLeaderboard]);

  const currentStudentRankInfo = useMemo(() => {
    if (!currentStudentUid) return null;
    const index = processedLeaderboard.findIndex((s) => s.id === currentStudentUid);
    if (index === -1) {
      return {
        rank: totalStudentsCount || 1,
        totalSeconds: allTimeStudySeconds || 0,
        weeklySeconds: weeklyTotalSeconds || 0,
        isInsideTop20: false,
        name: currentUser?.name || 'You',
        accountNumber: currentUser?.accountNumber || '',
      };
    }
    const student = processedLeaderboard[index];
    return {
      ...student,
      rank: index + 1,
      isInsideTop20: index < 20,
    };
  }, [processedLeaderboard, currentStudentUid, totalStudentsCount, currentUser, allTimeStudySeconds, weeklyTotalSeconds]);

  // Precise formatter that outputs exactly e.g. "45m", "1h 25m", "8h 42m", etc. without seconds
  const formatLeaderboardDuration = (seconds: number): string => {
    if (!seconds || seconds <= 0) return '0m';
    const h = Math.floor(seconds / 3600);
    let m = Math.round((seconds % 3600) / 60);

    let displayH = h;
    if (m === 60) {
      displayH += 1;
      m = 0;
    }

    if (displayH > 0) {
      return m > 0 ? `${displayH}h ${m}m` : `${displayH}h`;
    }
    
    // If it's more than 0 seconds but rounds to 0, show at least 1m
    if (m === 0 && seconds > 0) {
      return '1m';
    }
    
    return `${m}m`;
  };

  const enrolledCourses = useMemo(() => {
    return courses.filter((c) => hasActiveCourseAccess(c.id));
  }, [courses, hasActiveCourseAccess]);

  const completedClassIdSet = useMemo(
    () => new Set(currentUser?.completedClassIds || []),
    [currentUser?.completedClassIds]
  );

  const courseProgressBreakdown = useMemo(() => {
    return enrolledCourses.map((c) => {
      let cTotal = 0;
      let cDone = 0;
      for (const s of c.subjects || []) {
        const classes = s.classes || [];
        cTotal += classes.length;
        for (const cl of classes) {
          if (completedClassIdSet.has(cl.id)) cDone += 1;
        }
      }
      const cPct = cTotal > 0 ? Math.round((cDone / cTotal) * 100) : 0;
      return { course: c, cTotal, cDone, cPct };
    });
  }, [enrolledCourses, completedClassIdSet]);

  const completedClassesList = useMemo(() => {
    const list: {
      id: string;
      title: string;
      courseTitle: string;
      classObj: any;
    }[] = [];
    const seenIds = new Set<string>();

    if (currentUser && completedClassIdSet.size > 0) {
      for (const course of courses) {
        for (const subject of course.subjects || []) {
          for (const cls of subject.classes || []) {
            if (completedClassIdSet.has(cls.id)) {
              if (!seenIds.has(cls.id)) {
                seenIds.add(cls.id);
                list.push({
                  id: cls.id,
                  title: language === 'bn' ? cls.titleBn : cls.title,
                  courseTitle: language === 'bn' ? course.titleBn : course.title,
                  classObj: cls,
                });
              }
            }
          }
          for (const ch of subject.chapters || []) {
            for (const cls of ch.lectures || ch.classes || []) {
              if (completedClassIdSet.has(cls.id)) {
                if (!seenIds.has(cls.id)) {
                  seenIds.add(cls.id);
                  list.push({
                    id: cls.id,
                    title: language === 'bn' ? cls.titleBn : cls.title,
                    courseTitle: language === 'bn' ? course.titleBn : course.title,
                    classObj: cls,
                  });
                }
              }
            }
          }
        }
      }
    }
    return list;
  }, [currentUser, completedClassIdSet, courses, language]);

  const maxWeeklySeconds = useMemo(() => {
    const maxSecs = Math.max(...weeklyDays.map((d) => d.seconds), 0);
    return maxSecs > 0 ? maxSecs : 3600;
  }, [weeklyDays]);

  const realHoursStudied = useMemo(() => {
    const canonSeconds = Number(currentUser?.totalStudySeconds);
    if (canonSeconds && canonSeconds > 0) {
      return formatDurationToEnglish(canonSeconds, false);
    }
    if (allTimeStudySeconds > 0) {
      return formatDurationToEnglish(allTimeStudySeconds, false);
    }
    if (stats.totalHoursStudied > 0) {
      const hVal = stats.totalHoursStudied;
      return `${hVal} ${hVal === 1 ? 'hour' : 'hours'}`;
    }
    return '0 min';
  }, [currentUser?.totalStudySeconds, allTimeStudySeconds, stats.totalHoursStudied]);

  const activeDaysCount = useMemo(() => {
    return weeklyDays.filter((d) => d.seconds > 0).length;
  }, [weeklyDays]);

  const leaderboardLabels = {
    myPerformance: language === 'bn' ? 'আমার অগ্রগতি' : 'My Performance',
    leaderboardTab: language === 'bn' ? 'স্টাডি লিডারবোর্ড' : 'Study Leaderboard',
    weeklyRankTitle: language === 'bn' ? 'সাপ্তাহিক সেরা শিক্ষার্থী' : 'Weekly Champions',
    allTimeRankTitle: language === 'bn' ? 'সর্বকালের সেরা শিক্ষার্থী' : 'All-Time Champions',
    thisWeekPeriod: language === 'bn' ? 'এই সপ্তাহ' : 'This Week',
    allTimePeriod: language === 'bn' ? 'সব সময়' : 'All Time',
    loading: language === 'bn' ? 'লিডারবোর্ড লোড হচ্ছে...' : 'Loading Leaderboard...',
    noData: language === 'bn' ? 'কোনো রেকর্ড পাওয়া যায়নি' : 'No records found',
    yourRankCardTitle: language === 'bn' ? 'আপনার র্যাংক' : 'Your Rank',
    rankOfStudents: (rank: number, total: number) =>
      language === 'bn'
        ? `${total} জন শিক্ষার্থীর মধ্যে ${rank}তম`
        : `${rank}th of ${total} students`,
    studentIdPrefix: language === 'bn' ? 'স্টুডেন্ট আইডি: ' : 'ID: ',
    totalStudyTimeLabel: language === 'bn' ? 'মোট পড়ার সময়' : 'Total Study Time',
    activeStudyTimeLabel: language === 'bn' ? 'পড়ার সময়' : 'Study Time',
    youBadge: language === 'bn' ? 'আপনি' : 'You',
  };

  return (
    <div id="performance-screen-view" className="space-y-4 pb-28 max-w-2xl mx-auto px-4 pt-3">
      {/* Page Header */}
      <AnimatedView>
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-[var(--text-heading)] tracking-tight flex items-center gap-2 app-heading">
            <BarChart3 className="w-5 h-5 text-[var(--brand-primary)]" />
            <span>{t('performanceTitle')}</span>
          </h2>
          <p className="text-[11px] text-[var(--text-secondary)]">
            {language === 'bn' ? 'স্টুডেন্ট আইডি:' : 'Student ID:'}{' '}
            <span className="font-inter font-bold text-[var(--brand-primary)]">
              {currentUser?.accountNumber || 'NX-000001'}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-[10px] font-semibold">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          <span>{language === 'bn' ? 'সক্রিয় অ্যাকাউন্ট' : 'Active Account'}</span>
        </div>
      </div>
      </AnimatedView>

      {/* Segment Selector for Performance vs Leaderboard */}
      <AnimatedView>
      <div className="flex p-1 rounded-xl bg-[var(--surface-secondary)] border border-[var(--border-color)]">
        <button
          onClick={() => startTransition(() => setActiveSubTab('progress'))}
          data-glow={activeSubTab === 'progress' ? 'brand' : undefined}
          data-glow-level={activeSubTab === 'progress' ? 1 : undefined}
          data-glow-selected={activeSubTab === 'progress' ? 'true' : undefined}
          className={`flex-1 py-2 text-xs sm:text-sm font-bold rounded-lg transition-all ${
            activeSubTab === 'progress'
              ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] glow-tab-inline'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {leaderboardLabels.myPerformance}
        </button>
        <button
          onClick={() => {
            setHasVisitedLeaderboard(true);
            startTransition(() => setActiveSubTab('leaderboard'));
          }}
          data-glow={activeSubTab === 'leaderboard' ? 'amber' : undefined}
          data-glow-level={activeSubTab === 'leaderboard' ? 1 : undefined}
          data-glow-selected={activeSubTab === 'leaderboard' ? 'true' : undefined}
          className={`flex-1 py-2 text-xs sm:text-sm font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
            activeSubTab === 'leaderboard'
              ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] glow-tab-inline'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Award className="w-4 h-4 text-amber-500" />
          <span>{leaderboardLabels.leaderboardTab}</span>
        </button>
      </div>
      </AnimatedView>

      <div
        className={activeSubTab === 'progress' ? 'space-y-4' : 'hidden'}
        aria-hidden={activeSubTab !== 'progress' || undefined}
      >
          {/* 02. Daily Learning Streak Bar (moved into Performance Section) */}
          {currentUser && (
            <AnimatedView glow="amber" glowSecondary="blue" glowIntensity="subtle">
              <LearningStreakTracker />
            </AnimatedView>
          )}

          {/* 1. Overall Completion Card - Clean & Compact */}
          <AnimatedView glow={stats.overallPercentage >= 80 ? 'emerald' : 'blue'} glowIntensity="subtle">
          <div
            id="overall-completion-card"
            className="p-4 sm:p-5 rounded-2xl glass-panel relative overflow-hidden flex items-center justify-between gap-4 shadow-xs border border-[var(--border-color)]"
          >
            <div className="space-y-1.5 z-10 min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--brand-primary)]">
                {t('overallCompletion')}
              </span>
              <h3 className="text-xl sm:text-2xl font-bold text-[var(--text-heading)] tracking-tight leading-none app-heading">
                <span className="font-inter font-bold text-[var(--brand-primary)] glow-stat">{stats.overallPercentage}%</span>{' '}
                {language === 'bn' ? 'সম্পন্ন' : 'Complete'}
              </h3>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                {language === 'bn' ? (
                  <>
                    মোট <span className="font-inter font-bold text-[var(--text-primary)]">{stats.totalCompletedClasses}</span>টি ক্লাস এবং{' '}
                    <span className="font-inter font-bold text-[var(--text-primary)]">{currentUser?.completedSlideIds?.length || 0}</span>টি স্লাইড সম্পন্ন।
                  </>
                ) : (
                  <>
                    <span className="font-inter font-bold text-[var(--text-primary)]">{stats.totalCompletedClasses}</span> classes and{' '}
                    <span className="font-inter font-bold text-[var(--text-primary)]">{currentUser?.completedSlideIds?.length || 0}</span> slides completed.
                  </>
                )}
              </p>
            </div>

            {/* Circular Progress Gauge */}
            <div className="relative w-20 h-20 sm:w-24 sm:h-24 flex items-center justify-center flex-shrink-0 z-10">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  className="text-[var(--border-subtle)] stroke-current"
                  strokeWidth="8"
                  fill="transparent"
                />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  className="text-[var(--brand-primary)] stroke-current transition-all duration-700 ease-out"
                  strokeWidth="8"
                  strokeDasharray={251.2}
                  strokeDashoffset={251.2 - (251.2 * stats.overallPercentage) / 100}
                  strokeLinecap="round"
                  fill="transparent"
                />
              </svg>
              <div className="absolute flex flex-col items-center justify-center">
                <span className="text-base sm:text-lg font-bold font-inter text-[var(--text-heading)] leading-none glow-stat">
                  {stats.overallPercentage}%
                </span>
                <Award className="w-3.5 h-3.5 text-amber-500 mt-0.5" />
              </div>
            </div>
          </div>
          </AnimatedView>

          {/* 2. Summary Statistics (3 Minimal Cards) */}
          <div id="summary-stats-grid" className="grid grid-cols-3 gap-2.5">
            {/* Classes Done */}
            <AnimatedView staggerIndex={0} className="h-full" glow="emerald" glowIntensity="soft" glowSize="sm">
            <div className="h-full p-3.5 rounded-xl glass-panel shadow-xs text-center space-y-1 border border-[var(--border-color)]">
              <div className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <span className="text-base sm:text-lg font-bold font-inter text-emerald-600 dark:text-emerald-400 block leading-tight glow-stat">
                {stats.totalCompletedClasses}
              </span>
              <span className="text-[10px] text-[var(--text-secondary)] font-medium block">
                {t('classesCompletedStat')}
              </span>
            </div>
            </AnimatedView>

            {/* Slides Read */}
            <AnimatedView staggerIndex={1} className="h-full" glow="blue" glowIntensity="soft" glowSize="sm">
            <div className="h-full p-3.5 rounded-xl glass-panel shadow-xs text-center space-y-1 border border-[var(--border-color)]">
              <div className="w-7 h-7 rounded-lg bg-blue-500/10 text-[var(--brand-primary)] flex items-center justify-center mx-auto">
                <Layers className="w-4 h-4" />
              </div>
              <span className="text-base sm:text-lg font-bold font-inter text-[var(--brand-primary)] block leading-tight glow-stat">
                {currentUser?.completedSlideIds?.length || 0}
              </span>
              <span className="text-[10px] text-[var(--text-secondary)] font-medium block">
                {t('slidesReadStat')}
              </span>
            </div>
            </AnimatedView>

            {/* Hours Studied */}
            <AnimatedView staggerIndex={2} className="h-full" glow="gold" glowIntensity="soft" glowSize="sm">
            <div className="h-full p-3.5 rounded-xl glass-panel shadow-xs text-center space-y-1 border border-[var(--border-color)]">
              <div className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-500 flex items-center justify-center mx-auto">
                <Clock className="w-4 h-4" />
              </div>
              <span className="text-base sm:text-lg font-bold font-inter text-amber-600 dark:text-amber-400 block leading-tight glow-stat">
                {realHoursStudied}
              </span>
              <span className="text-[10px] text-[var(--text-secondary)] font-medium block">
                {t('learningTimeStat')}
              </span>
            </div>
            </AnimatedView>
          </div>

          {/* 3. Weekly Learning Activity (Last 7 Calendar Days) */}
          <AnimatedView>
          <div id="weekly-learning-activity-card" className="p-4 sm:p-5 rounded-2xl glass-panel shadow-xs space-y-3.5 border border-[var(--border-color)]">
            {/* Section Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] flex items-center gap-1.5 app-heading">
                  <TrendingUp className="w-4 h-4 text-[var(--brand-primary)]" />
                  <span>{t('weeklyActivity')}</span>
                </h3>
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-[var(--surface-secondary)] text-[var(--text-secondary)] sm:hidden">
                  {language === 'bn' ? 'গত ৭ দিনের রেকর্ড' : 'Last 7 Days'}
                </span>
              </div>

              <div className="flex items-center gap-2 justify-between sm:justify-end">
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-[var(--surface-secondary)] text-[var(--text-secondary)] hidden sm:inline-block">
                  {language === 'bn' ? 'গত ৭ দিনের রেকর্ড' : 'Last 7 Days'}
                </span>

                {/* Daily Goal Control Button */}
                <button
                  id="set-daily-goal-button"
                  onClick={() => setIsGoalSelectorOpen(!isGoalSelectorOpen)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all border ${
                    dailyGoalHours
                      ? 'bg-[var(--brand-soft)] text-[var(--brand-primary)] border-[var(--brand-primary)]/30 hover:border-[var(--brand-primary)]/60'
                      : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30 hover:bg-amber-500/20 animate-pulse'
                  }`}
                >
                  <Target className="w-3.5 h-3.5" />
                  <span>
                    {dailyGoalHours
                      ? (language === 'bn' ? `দৈনিক টার্গেট: ${dailyGoalHours} hour${dailyGoalHours === 1 ? '' : 's'}` : `Daily Goal: ${dailyGoalHours} hour${dailyGoalHours === 1 ? '' : 's'}`)
                      : (language === 'bn' ? 'দৈনিক লক্ষ্য সেট করুন' : 'Set Daily Goal')}
                  </span>
                  <ChevronDown className={`w-3 h-3 transition-transform ${isGoalSelectorOpen ? 'rotate-180' : ''}`} />
                </button>
              </div>
            </div>

            {/* Daily Goal Selection Panel */}
            {(isGoalSelectorOpen || dailyGoalHours === null) && (
              <div className="p-3 rounded-xl bg-[var(--surface-secondary)]/70 border border-[var(--border-color)] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
                    <Target className="w-4 h-4 text-[var(--brand-primary)]" />
                    {language === 'bn'
                      ? 'আপনার দৈনিক পড়াশোনার টার্গেট নির্বাচন করুন:'
                      : 'Select your Daily Study Goal:'}
                  </span>
                  {dailyGoalHours !== null && (
                    <button
                      onClick={() => setIsGoalSelectorOpen(false)}
                      className="text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] font-semibold"
                    >
                      {language === 'bn' ? 'বন্ধ করুন' : 'Close'}
                    </button>
                  )}
                </div>

                {/* Preset Goal Buttons */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {[1, 2, 3, 5, 8, 10, 12].map((hours) => (
                    <button
                      key={hours}
                      id={`goal-option-${hours}h`}
                      onClick={() => handleSelectDailyGoal(hours)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold font-inter transition-[color,background-color,border-color,transform] ${
                        dailyGoalHours === hours
                          ? 'bg-[var(--brand-primary)] text-white shadow-xs scale-105'
                          : 'bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] hover:border-[var(--brand-primary)]/50'
                      }`}
                    >
                      {hours} {hours === 1 ? 'hour' : 'hours'}
                    </button>
                  ))}

                  {/* Custom Goal Input */}
                  <div className="flex items-center gap-1 sm:ml-auto">
                    <input
                      type="number"
                      min="1"
                      max="24"
                      placeholder={language === 'bn' ? 'কাস্টম' : 'Custom'}
                      value={customGoalInput}
                      onChange={(e) => setCustomGoalInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const val = parseFloat(customGoalInput);
                          if (val > 0) {
                            handleSelectDailyGoal(val);
                            setCustomGoalInput('');
                          }
                        }
                      }}
                      className="w-16 px-2 py-1 text-xs font-bold font-inter rounded-lg border border-[var(--border-color)] bg-[var(--surface-input)] text-[var(--text-primary)] text-center focus:outline-none focus:border-[var(--brand-primary)]"
                    />
                    <button
                      onClick={() => {
                        const val = parseFloat(customGoalInput);
                        if (val > 0) {
                          handleSelectDailyGoal(val);
                          setCustomGoalInput('');
                        }
                      }}
                      className="px-2.5 py-1 text-xs font-bold rounded-lg bg-[var(--brand-primary)] text-white hover:bg-blue-600"
                    >
                      {language === 'bn' ? 'সেট' : 'Set'}
                    </button>
                  </div>
                </div>

                {dailyGoalHours === null && (
                  <p className="text-[10px] text-amber-600 dark:text-amber-400 font-medium">
                    {language === 'bn'
                      ? '💡 দৈনিক টার্গেট সিলেক্ট করলে বারের উচ্চতা সেই টার্গেটের অনুপাতে প্রদর্শিত হবে।'
                      : '💡 Select a daily goal to accurately scale bar heights relative to your target.'}
                  </p>
                )}
              </div>
            )}

            {/* Real Dynamic 7-Day Bar Chart */}
            <div className="pt-2">
              <div className="flex items-end justify-between gap-1.5 sm:gap-2.5 h-28 px-1">
                {weeklyDays.map((day) => {
                  const goalSeconds = dailyGoalHours && dailyGoalHours > 0 ? dailyGoalHours * 3600 : null;
                  const isZero = day.seconds === 0;

                  let heightPercent = 4;
                  if (!isZero) {
                    if (goalSeconds) {
                      const rawPercent = (day.seconds / goalSeconds) * 100;
                      const clampedPercent = Math.min(100, Math.max(0, rawPercent));
                      heightPercent = Math.min(100, Math.max(4, Math.round(clampedPercent)));
                    } else {
                      heightPercent = 10;
                    }
                  }

                  const isSelected = selectedDayInfo?.date === day.date;

                  return (
                    <div
                      key={day.date}
                      id={`activity-bar-${day.date}`}
                      onClick={() => setSelectedDayInfo(isSelected ? null : day)}
                      className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group cursor-pointer"
                    >
                      {/* Duration Value Display above Bar */}
                      <span
                        className={`text-[9px] font-bold font-inter transition-colors ${
                          day.seconds > 0
                            ? 'text-[var(--brand-primary)] group-hover:scale-105'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {formatDurationToEnglish(day.seconds, true)}
                      </span>

                      {/* Vertical Bar Container */}
                      <div
                        className={`w-full max-w-[26px] bg-[var(--surface-secondary)] rounded-t-lg overflow-hidden h-full flex items-end border transition-colors ${
                          isSelected
                            ? 'border-[var(--brand-primary)]'
                            : day.isToday
                            ? 'border-[var(--brand-primary)]/40'
                            : 'border-[var(--border-subtle)]'
                        }`}
                      >
                        <div
                          className={`w-full rounded-t-md transition-[height,opacity] duration-500 ${
                            day.seconds > 0
                              ? day.isToday
                                ? 'bg-gradient-to-t from-[var(--brand-primary)] to-blue-400'
                                : 'bg-[var(--brand-primary)] group-hover:opacity-90'
                              : 'bg-transparent'
                          }`}
                          style={{ height: `${heightPercent}%` }}
                        />
                      </div>

                      {/* Bengali/English Day Label */}
                      <div className="text-center">
                        <span
                          className={`text-[9px] block leading-tight font-bold ${
                            day.isToday
                              ? 'text-[var(--brand-primary)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {day.dayNameBn}
                        </span>
                        <span className="text-[8px] text-[var(--text-muted)] block leading-none">
                          {day.dayNameEn}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {selectedDayInfo && (
                <div className="mt-3 p-2.5 rounded-xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/20 text-center animate-fade-in">
                  <span className="text-[11px] font-semibold text-[var(--brand-primary)]">
                    {selectedDayInfo.fullLabel} ({selectedDayInfo.date}):{' '}
                    <span className="font-bold font-inter">
                      {selectedDayInfo.seconds > 0
                        ? formatDurationToEnglish(selectedDayInfo.seconds, false)
                        : '0 min study'}
                    </span>
                    {dailyGoalHours && dailyGoalHours > 0 ? (
                      <span className="block text-[10px] text-[var(--text-secondary)] mt-0.5 font-normal">
                        {`${Math.min(100, (selectedDayInfo.seconds / (dailyGoalHours * 3600)) * 100).toFixed(1)}% of ${dailyGoalHours}h daily goal achieved`}
                      </span>
                    ) : null}
                  </span>
                </div>
              )}
            </div>

            {/* Weekly Summary Footer Pills */}
            <div className="pt-2 border-t border-[var(--border-color)] grid grid-cols-3 gap-2 text-center">
              <div className="p-2 rounded-lg bg-[var(--surface-secondary)]/50">
                <span className="text-[9px] text-[var(--text-muted)] block">
                  {language === 'bn' ? 'সветаহের মোট সময়' : 'This Week Total'}
                </span>
                <span className="text-xs font-bold font-inter text-[var(--text-heading)] glow-stat">
                  {formatDurationToEnglish(weeklyTotalSeconds)}
                </span>
              </div>

              <div className="p-2 rounded-lg bg-[var(--surface-secondary)]/50">
                <span className="text-[9px] text-[var(--text-muted)] block">
                  {language === 'bn' ? 'দৈনিক গড়' : 'Daily Average'}
                </span>
                <span className="text-xs font-bold font-inter text-[var(--text-heading)] glow-stat">
                  {formatDurationToEnglish(Math.round(weeklyTotalSeconds / 7))}
                </span>
              </div>

              <div className="p-2 rounded-lg bg-[var(--surface-secondary)]/50">
                <span className="text-[9px] text-[var(--text-muted)] block">
                  {language === 'bn' ? 'সক্রিয় দিন' : 'Active Days'}
                </span>
                <span className="text-xs font-bold font-inter text-[var(--brand-primary)] glow-stat">
                  {activeDaysCount}/7 days
                </span>
              </div>
            </div>
          </div>
          </AnimatedView>

          {/* 4. Quiz Performance Section */}
          <QuizPerformanceSection />

          {/* 5. Course-Wise Progress Breakdown */}
          <AnimatedView>
          <div id="course-progress-breakdown-card" className="p-4 sm:p-5 rounded-2xl glass-panel shadow-xs space-y-3.5 border border-[var(--border-color)]">
            <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] app-heading">
              {t('courseWiseBreakdown')}
            </h3>

            {enrolledCourses.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] text-center py-2">
                {language === 'bn' ? 'এনরোলকৃত কোনো কোর্স নেই।' : 'No enrolled courses found.'}
              </p>
            ) : (
              <div className="space-y-3">
                {courseProgressBreakdown.map(({ course: c, cTotal, cDone, cPct }) => {
                  const cTitle = language === 'bn' ? c.titleBn : c.title;

                  return (
                    <div key={c.id} className="space-y-1">
                      <div className="flex justify-between text-xs font-semibold">
                        <span className="text-[var(--text-primary)] truncate pr-2">
                          {cTitle}
                        </span>
                        <span className="text-[var(--brand-primary)] font-inter font-bold flex-shrink-0 text-[11px]">
                          {cPct}% ({cDone}/{cTotal})
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-[var(--surface-secondary)] overflow-visible">
                        <div
                          data-glow={cPct > 0 ? 'brand' : undefined}
                          data-glow-level={cPct > 0 ? 2 : undefined}
                          className={`h-full bg-[var(--brand-primary)] rounded-full transition-[width] duration-300 ${cPct > 0 ? 'glow-bar' : ''}`}
                          style={{ width: `${cPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          </AnimatedView>

          {/* 6. Recently Completed Classes List */}
          <AnimatedView>
          <div id="recently-completed-classes-card" className="p-4 sm:p-5 rounded-2xl glass-panel shadow-xs space-y-3 border border-[var(--border-color)]">
            <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] app-heading">
              {t('recentlyCompleted')}
            </h3>

            {completedClassesList.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] text-center py-2">
                {t('noCompletedClasses')}
              </p>
            ) : (
              <VirtualList
                items={completedClassesList}
                itemHeight={56}
                renderItem={(item: any) => (
                  <div
                    onClick={() => openClassPlayer(item.id)}
                    className="py-2.5 flex items-center justify-between gap-2.5 cursor-pointer hover:text-[var(--brand-primary)] transition-colors group border-b border-[var(--border-color)] last:border-0"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                      <div className="min-w-0">
                        <h4 className="text-xs font-semibold text-[var(--text-heading)] group-hover:text-[var(--brand-primary)] transition-colors truncate">
                          {item.title}
                        </h4>
                        <span className="text-[10px] text-[var(--text-muted)] truncate block">
                          {item.courseTitle}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  </div>
                )}
              />
            )}
          </div>
          </AnimatedView>
      </div>

      {(hasVisitedLeaderboard || activeSubTab === 'leaderboard') && (
        /* PREMIUM STUDY LEADERBOARD SECTION */
        <div
          id="study-leaderboard-section"
          className={activeSubTab === 'leaderboard' ? 'space-y-4' : 'hidden'}
          aria-hidden={activeSubTab !== 'leaderboard' || undefined}
        >
          {/* Header & Sub Period Switcher */}
          <AnimatedView>
          <div className="flex items-center justify-between gap-2">
            <h3 className="nx-h3 flex items-center gap-1.5 app-heading truncate">
              <Award className="w-4.5 h-4.5 text-amber-500" />
              <span>
                {timePeriod === 'this_week' 
                  ? leaderboardLabels.weeklyRankTitle 
                  : leaderboardLabels.allTimeRankTitle}
              </span>
            </h3>
            
            {/* Period selector tabs */}
            <div className="flex p-0.5 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] flex-shrink-0">
              <button
                onClick={() => setTimePeriod('this_week')}
                data-glow={timePeriod === 'this_week' ? 'brand' : undefined}
                data-glow-level={timePeriod === 'this_week' ? 1 : undefined}
                data-glow-selected={timePeriod === 'this_week' ? 'true' : undefined}
                className={`px-2.5 py-1 text-[9px] sm:text-[10px] font-bold rounded-md transition-colors ${
                  timePeriod === 'this_week'
                    ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] font-black glow-tab-inline'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {leaderboardLabels.thisWeekPeriod}
              </button>
              <button
                onClick={() => setTimePeriod('all_time')}
                data-glow={timePeriod === 'all_time' ? 'brand' : undefined}
                data-glow-level={timePeriod === 'all_time' ? 1 : undefined}
                data-glow-selected={timePeriod === 'all_time' ? 'true' : undefined}
                className={`px-2.5 py-1 text-[9px] sm:text-[10px] font-bold rounded-md transition-colors ${
                  timePeriod === 'all_time'
                    ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] font-black glow-tab-inline'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {leaderboardLabels.allTimePeriod}
              </button>
            </div>
          </div>
          </AnimatedView>

          {loadingLeaderboard ? (
            /* Loading State */
            <AnimatedView>
            <div className="py-12 flex flex-col items-center justify-center gap-2">
              <div className="w-8 h-8 rounded-full border-2 border-[var(--brand-primary)] border-t-transparent animate-spin" />
              <p className="text-xs text-[var(--text-secondary)] font-medium">
                {leaderboardLabels.loading}
              </p>
            </div>
            </AnimatedView>
          ) : processedLeaderboard.length === 0 ? (
            /* Empty State */
            <AnimatedView>
            <div className="p-8 text-center glass-panel rounded-2xl border border-[var(--border-color)]">
              <Award className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2 opacity-50" />
              <p className="text-xs text-[var(--text-muted)] font-medium">
                {leaderboardLabels.noData}
              </p>
            </div>
            </AnimatedView>
          ) : (
            <>
              {/* Top 3 Podium Card */}
              <AnimatedView glow="gold" glowIntensity="balanced" glowSize="lg">
              <div id="podium-card" className="p-4 sm:p-5 rounded-2xl glass-panel border border-[var(--border-color)] shadow-xs">
                <div className="grid grid-cols-3 gap-2 items-end pt-2 pb-1 px-1 sm:px-2">
                  {/* Rank 2 (Silver) */}
                  <div className="flex flex-col items-center">
                    {podium.second ? (
                      <div className="w-full flex flex-col items-center">
                        <span className="text-xl sm:text-2xl mb-1 filter drop-shadow-[0_2px_4px_rgba(0,0,0,0.1)]">🥈</span>
                        <div data-glow="neutral" data-glow-level={1} className="relative rounded-full glow-badge">
                          <img
                            src={podium.second.avatarUrl}
                            alt={podium.second.name}
                            className="w-11 h-11 sm:w-14 sm:h-14 rounded-full object-cover border-2 border-slate-300 dark:border-slate-500/50 shadow-md bg-[var(--surface-secondary)]"
                          />
                          <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-slate-300 dark:bg-slate-400 text-[9px] font-black text-slate-800 flex items-center justify-center shadow-xs border border-white dark:border-[var(--bg-main)]">
                            2
                          </div>
                        </div>
                        <div className="w-full text-center mt-2">
                          <div className="text-[10px] sm:text-xs font-black text-[var(--text-heading)] truncate px-1 leading-tight">
                            {podium.second.name}
                          </div>
                          <div className="text-[11px] sm:text-xs font-extrabold font-inter text-[var(--brand-primary)] leading-none mt-0.5 glow-stat">
                            {formatLeaderboardDuration(timePeriod === 'this_week' ? podium.second.weeklySeconds : podium.second.totalSeconds)}
                          </div>
                        </div>
                        {/* Pedestal block */}
                        <div className="w-full mt-2 h-14 sm:h-16 rounded-t-xl bg-[var(--surface-secondary)]/50 flex flex-col justify-end items-center pb-1.5 border-t border-slate-300/30">
                          <span className="text-[8px] uppercase tracking-wider font-bold text-slate-400 dark:text-slate-500">#2</span>
                        </div>
                      </div>
                    ) : (
                      <div className="w-full flex flex-col items-center opacity-30">
                        <span className="text-xs mb-1">-</span>
                        <div className="w-11 h-11 sm:w-14 sm:h-14 rounded-full border border-dashed border-[var(--border-color)] bg-[var(--surface-secondary)]" />
                        <div className="w-full mt-2 h-14 sm:h-16 rounded-t-xl bg-[var(--surface-secondary)]/10 border border-dashed border-[var(--border-color)]/50" />
                      </div>
                    )}
                  </div>

                  {/* Rank 1 (Gold) - Prominent Height */}
                  <div className="flex flex-col items-center z-10">
                    {podium.first ? (
                      <div className="w-full flex flex-col items-center scale-105 transform">
                        <span className="text-2xl sm:text-3xl mb-1 filter drop-shadow-[0_2px_6px_rgba(245,158,11,0.2)] animate-bounce duration-1000">👑</span>
                        <div data-glow="gold" data-glow-level={3} className="relative rounded-full glow-badge">
                          <img
                            src={podium.first.avatarUrl}
                            alt={podium.first.name}
                            className="w-14 h-14 sm:w-16 sm:h-16 rounded-full object-cover border-2 border-amber-500 dark:border-amber-400 shadow-md bg-[var(--surface-secondary)] relative z-10"
                          />
                          <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-amber-500 text-[9px] font-black text-amber-950 flex items-center justify-center shadow-xs border border-white dark:border-[var(--bg-main)] z-20">
                            1
                          </div>
                        </div>
                        <div className="w-full text-center mt-2 relative z-10">
                          <div className="text-xs font-black text-[var(--text-heading)] truncate px-1 leading-tight">
                            {podium.first.name}
                          </div>
                          <div className="text-[12px] sm:text-sm font-black font-inter text-amber-600 dark:text-amber-400 leading-none mt-0.5 glow-stat">
                            {formatLeaderboardDuration(timePeriod === 'this_week' ? podium.first.weeklySeconds : podium.first.totalSeconds)}
                          </div>
                        </div>
                        {/* Pedestal block with subtle amber highlight */}
                        <div className="w-full mt-2 h-18 sm:h-22 rounded-t-xl bg-gradient-to-t from-amber-500/5 to-amber-500/15 dark:from-amber-400/5 dark:to-amber-400/20 border-t border-amber-500/30 flex flex-col justify-end items-center pb-2">
                          <span className="text-[9px] uppercase tracking-widest font-black text-amber-600 dark:text-amber-400">#1</span>
                        </div>
                      </div>
                    ) : (
                      <div className="w-full flex flex-col items-center opacity-30">
                        <span className="text-xs mb-1">-</span>
                        <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full border border-dashed border-[var(--border-color)] bg-[var(--surface-secondary)]" />
                        <div className="w-full mt-2 h-18 sm:h-22 rounded-t-xl bg-[var(--surface-secondary)]/10 border border-dashed border-[var(--border-color)]/50" />
                      </div>
                    )}
                  </div>

                  {/* Rank 3 (Bronze) */}
                  <div className="flex flex-col items-center">
                    {podium.third ? (
                      <div className="w-full flex flex-col items-center">
                        <span className="text-xl sm:text-2xl mb-1 filter drop-shadow-[0_2px_4px_rgba(0,0,0,0.1)]">🥉</span>
                        <div data-glow="amber" data-glow-level={1} className="relative rounded-full glow-badge">
                          <img
                            src={podium.third.avatarUrl}
                            alt={podium.third.name}
                            className="w-11 h-11 sm:w-14 sm:h-14 rounded-full object-cover border-2 border-amber-700/50 dark:border-amber-600/35 shadow-md bg-[var(--surface-secondary)]"
                          />
                          <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-amber-700 dark:bg-amber-600 text-[9px] font-black text-amber-100 flex items-center justify-center shadow-xs border border-white dark:border-[var(--bg-main)]">
                            3
                          </div>
                        </div>
                        <div className="w-full text-center mt-2">
                          <div className="text-[10px] sm:text-xs font-black text-[var(--text-heading)] truncate px-1 leading-tight">
                            {podium.third.name}
                          </div>
                          <div className="text-[11px] sm:text-xs font-extrabold font-inter text-[var(--brand-primary)] leading-none mt-0.5 glow-stat">
                            {formatLeaderboardDuration(timePeriod === 'this_week' ? podium.third.weeklySeconds : podium.third.totalSeconds)}
                          </div>
                        </div>
                        {/* Pedestal block */}
                        <div className="w-full mt-2 h-10 sm:h-12 rounded-t-xl bg-[var(--surface-secondary)]/50 flex flex-col justify-end items-center pb-1.5 border-t border-amber-700/20">
                          <span className="text-[8px] uppercase tracking-wider font-bold text-amber-700/50 dark:text-amber-600/45">#3</span>
                        </div>
                      </div>
                    ) : (
                      <div className="w-full flex flex-col items-center opacity-30">
                        <span className="text-xs mb-1">-</span>
                        <div className="w-11 h-11 sm:w-14 sm:h-14 rounded-full border border-dashed border-[var(--border-color)] bg-[var(--surface-secondary)]" />
                        <div className="w-full mt-2 h-10 sm:h-12 rounded-t-xl bg-[var(--surface-secondary)]/10 border border-dashed border-[var(--border-color)]/50" />
                      </div>
                    )}
                  </div>
                </div>
              </div>
              </AnimatedView>

              {/* Ranks 4 -> 20 List */}
              {remainingStudents.length > 0 ? (
                <div id="leaderboard-top-list" className="space-y-2">
                  {remainingStudents.map((student, idx) => {
                    const isSelf = student.id === currentStudentUid;
                    const score = timePeriod === 'this_week' ? student.weeklySeconds : student.totalSeconds;

                    return (
                      <AnimatedView key={student.id} staggerIndex={idx}>
                      <div
                        id={`leaderboard-row-${student.rank}`}
                        data-glow={isSelf ? 'brand' : undefined}
                        data-glow-level={isSelf ? 1 : undefined}
                        data-glow-selected={isSelf ? 'true' : undefined}
                        className={`p-3 rounded-xl flex items-center justify-between gap-3 border transition-colors ${
                          isSelf
                            ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)]/40 glow-table-row'
                            : 'glass-panel hover:border-[var(--brand-primary)]/20'
                        }`}
                      >
                        {/* Left side: Rank, Avatar, Name */}
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className={`text-xs font-black font-inter w-6 text-center ${
                            isSelf ? 'text-[var(--brand-primary)] text-sm font-extrabold' : 'text-[var(--text-secondary)]'
                          }`}>
                            #{student.rank}
                          </span>
                          
                          <img
                            src={student.avatarUrl}
                            alt={student.name}
                            className={`w-8 h-8 rounded-full object-cover flex-shrink-0 border bg-[var(--surface-secondary)] ${
                              isSelf ? 'border-[var(--brand-primary)]/40' : 'border-[var(--border-subtle)]'
                            }`}
                          />
                          
                          <div className="min-w-0">
                            <h4 className={`text-xs sm:text-sm font-bold truncate leading-tight flex items-center gap-1.5 ${
                              isSelf ? 'text-[var(--brand-primary)] font-black' : 'text-[var(--text-heading)]'
                            }`}>
                              <span>{student.name}</span>
                              {isSelf && (
                                <span className="px-1.5 py-0.5 rounded-md bg-[var(--brand-primary)]/15 text-[8px] font-black text-[var(--brand-primary)] uppercase tracking-wide">
                                  {leaderboardLabels.youBadge}
                                </span>
                              )}
                            </h4>
                            <p className="nx-caption truncate mt-0.5 font-medium">
                              {leaderboardLabels.studentIdPrefix}
                              <span className="font-mono">{student.accountNumber || 'NX-XXXXXX'}</span>
                            </p>
                          </div>
                        </div>

                        {/* Right side: Study Time duration */}
                        <div className="text-right flex-shrink-0">
                          <span className={`text-xs sm:text-sm font-extrabold font-inter leading-none block ${
                            isSelf ? 'text-[var(--brand-primary)] font-black' : 'text-[var(--text-heading)]'
                          }`}>
                            {formatLeaderboardDuration(score)}
                          </span>
                          <span className="text-[8px] sm:text-[9px] text-[var(--text-muted)] block mt-0.5">
                            {leaderboardLabels.activeStudyTimeLabel}
                          </span>
                        </div>
                      </div>
                      </AnimatedView>
                    );
                  })}
                </div>
              ) : null}

              {/* Logged in student rank if they are ranked 21+ */}
              {currentStudentRankInfo && !currentStudentRankInfo.isInsideTop20 && (
                <AnimatedView>
                <div
                  id="your-separate-rank-card"
                  className="p-4 rounded-xl border border-[var(--brand-primary)]/30 bg-[var(--brand-soft)] shadow-md space-y-2 mt-4"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black text-[var(--brand-primary)] uppercase tracking-wider">
                      {leaderboardLabels.yourRankCardTitle}
                    </span>
                    <span className="text-[9px] sm:text-[10px] font-semibold text-[var(--text-secondary)]">
                      {leaderboardLabels.rankOfStudents(currentStudentRankInfo.rank, totalStudentsCount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="text-2xl font-black font-inter text-[var(--brand-primary)] flex-shrink-0 glow-stat">
                        #{currentStudentRankInfo.rank}
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs sm:text-sm font-black text-[var(--text-heading)] truncate">
                          {currentStudentRankInfo.name}
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[var(--brand-primary)]/10 text-[8px] font-bold text-[var(--brand-primary)] uppercase">
                            {leaderboardLabels.youBadge}
                          </span>
                        </h4>
                        <p className="nx-caption text-[var(--text-secondary)] mt-0.5 truncate leading-tight">
                          {leaderboardLabels.studentIdPrefix}
                          <span className="font-semibold font-mono">{currentStudentRankInfo.accountNumber}</span>
                        </p>
                      </div>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="text-xs sm:text-sm font-black font-inter text-[var(--brand-primary)] glow-stat">
                        {formatLeaderboardDuration(timePeriod === 'this_week' ? currentStudentRankInfo.weeklySeconds : currentStudentRankInfo.totalSeconds)}
                      </div>
                      <div className="text-[8px] sm:text-[9px] text-[var(--text-muted)] mt-0.5">
                        {leaderboardLabels.totalStudyTimeLabel}
                      </div>
                    </div>
                  </div>
                </div>
                </AnimatedView>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
