import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { Award, BookOpen, ChevronDown, Loader2, RefreshCw, Trophy, AlertCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  COURSE_LEADERBOARD_DEFAULT_PAGE_SIZE,
  fetchCourseLeaderboardPage,
  fetchCurrentStudentCourseEntry,
  formatLeaderboardErrorMessage,
  getCachedCourseLeaderboardSync,
  hasAttemptedCourseBackfill,
  syncOwnPastAttemptsToCourseLeaderboard,
  type CourseLeaderboardEntry,
} from '../../lib/courseLeaderboardService';
import {
  formatCoursePointsLabel,
  rankCourseLeaderboardEntries,
  type RankedCourseLeaderboardEntry,
} from '../../lib/courseLeaderboardLogic';
import { AnimatedView } from '../common/AnimatedView';

const SELECTED_COURSE_STORAGE_PREFIX = 'nexora_selected_leaderboard_course_';

export const CourseLeaderboardSection: React.FC = () => {
  const { language } = useLanguage();
  const { currentUser, courses, hasActiveCourseAccess } = useApp();

  const currentStudentUid = currentUser?.uid || currentUser?.id || '';

  // Use existing courses from the Course Library (preferring enrolled/active ones first, never inventing courses)
  const availableCourses = useMemo(() => {
    const valid = (courses || []).filter((c) => c && c.id && (c.title || c.titleBn));
    const enrolled = valid.filter((c) => hasActiveCourseAccess(c.id));
    const rest = valid.filter((c) => !hasActiveCourseAccess(c.id));
    return [...enrolled, ...rest];
  }, [courses, hasActiveCourseAccess]);

  const [selectedCourseId, setSelectedCourseId] = useState<string>(() => {
    if (availableCourses.length === 0) return '';
    try {
      const saved = window.localStorage.getItem(`${SELECTED_COURSE_STORAGE_PREFIX}${currentStudentUid || 'guest'}`);
      if (saved && availableCourses.some((c) => c.id === saved)) {
        return saved;
      }
    } catch {
      // Ignore storage access issues
    }
    return availableCourses[0].id;
  });

  // Sync selectedCourseId if courses load asynchronously
  useEffect(() => {
    if (availableCourses.length === 0) {
      if (selectedCourseId !== '') setSelectedCourseId('');
      return;
    }
    if (!selectedCourseId || !availableCourses.some((c) => c.id === selectedCourseId)) {
      let preferred = availableCourses[0].id;
      try {
        const saved = window.localStorage.getItem(`${SELECTED_COURSE_STORAGE_PREFIX}${currentStudentUid || 'guest'}`);
        if (saved && availableCourses.some((c) => c.id === saved)) {
          preferred = saved;
        }
      } catch {
        // Ignore
      }
      setSelectedCourseId(preferred);
    }
  }, [availableCourses, selectedCourseId, currentStudentUid]);

  const [entries, setEntries] = useState<RankedCourseLeaderboardEntry<CourseLeaderboardEntry>[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [syncingPast, setSyncingPast] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [selfEntryOutsidePage, setSelfEntryOutsidePage] = useState<{
    entry: CourseLeaderboardEntry;
    rank: number | null;
    totalRankedStudents: number | null;
  } | null>(null);

  const activeCourseRequestRef = useRef<number>(0);

  const selectedCourse = useMemo(
    () => availableCourses.find((c) => c.id === selectedCourseId) || null,
    [availableCourses, selectedCourseId]
  );

  const handleSelectCourse = (courseId: string) => {
    setSelectedCourseId(courseId);
    try {
      window.localStorage.setItem(`${SELECTED_COURSE_STORAGE_PREFIX}${currentStudentUid || 'guest'}`, courseId);
    } catch {
      // Ignore
    }
  };

  const loadFirstPage = useCallback(
    async (courseId: string, options?: { forceRefresh?: boolean }) => {
      if (!courseId) {
        setEntries([]);
        setCursor(null);
        setHasMore(false);
        setSelfEntryOutsidePage(null);
        setErrorMessage(null);
        return;
      }

      const requestId = ++activeCourseRequestRef.current;
      setErrorMessage(null);

      // Show cached page immediately with 0 flicker
      const cached = getCachedCourseLeaderboardSync(courseId);
      if (cached.hasCached) {
        setEntries(cached.entries);
        setHasMore(cached.hasMore);
        setLoading(false);
      } else {
        setEntries([]);
        setLoading(true);
      }
      setCursor(null);
      setSelfEntryOutsidePage(null);

      const page = await fetchCourseLeaderboardPage({
        courseId,
        pageSize: COURSE_LEADERBOARD_DEFAULT_PAGE_SIZE,
        cursor: null,
        forceRefresh: options?.forceRefresh,
      });

      if (requestId !== activeCourseRequestRef.current) return;

      setLoading(false);
      if (page.error && page.entries.length === 0) {
        setErrorMessage(formatLeaderboardErrorMessage({ message: page.error, code: page.errorCode }, language));
        setEntries([]);
        setHasMore(false);
        setCursor(null);
        return;
      }

      setEntries(page.entries);
      setCursor(page.nextCursor);
      setHasMore(page.hasMore);
      if (page.error) {
        setErrorMessage(formatLeaderboardErrorMessage({ message: page.error, code: page.errorCode }, language));
      }

      // Check if current student is missing from the loaded page — fetch ONLY 1 doc (+ optional count)
      const selfInList = currentStudentUid
        ? page.entries.find((e) => e.studentId === currentStudentUid)
        : undefined;

      if (currentStudentUid && !selfInList) {
        const selfRes = await fetchCurrentStudentCourseEntry({
          courseId,
          studentId: currentStudentUid,
        });
        if (requestId !== activeCourseRequestRef.current) return;
        if (selfRes.entry) {
          setSelfEntryOutsidePage({
            entry: selfRes.entry,
            rank: selfRes.rank,
            totalRankedStudents: selfRes.totalRankedStudents,
          });
        }
      }
    },
    [currentStudentUid, language]
  );

  // Load selected course leaderboard on course switch (single fetch, cached 10 min, no polling/listeners)
  useEffect(() => {
    if (!selectedCourseId) return;
    void loadFirstPage(selectedCourseId);
  }, [selectedCourseId, loadFirstPage]);

  // One-time safe backfill check for the student's own past completed attempts in this course
  useEffect(() => {
    if (!selectedCourseId || !currentUser || !currentStudentUid) return;
    if (hasAttemptedCourseBackfill(currentStudentUid, selectedCourseId)) return;

    let cancelled = false;
    setSyncingPast(true);
    syncOwnPastAttemptsToCourseLeaderboard({
      courseId: selectedCourseId,
      user: currentUser,
      force: false,
    })
      .then((res) => {
        if (cancelled) return;
        if (res.success && res.awardedPoints > 0) {
          void loadFirstPage(selectedCourseId, { forceRefresh: true });
        }
      })
      .finally(() => {
        if (!cancelled) setSyncingPast(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedCourseId, currentUser, currentStudentUid, loadFirstPage]);

  const handleLoadMore = async () => {
    if (!selectedCourseId || !hasMore || loadingMore) return;
    if (!cursor) {
      // If first page came from cache without a Firestore cursor, refresh cleanly first
      await loadFirstPage(selectedCourseId, { forceRefresh: true });
      return;
    }

    setLoadingMore(true);
    setErrorMessage(null);
    const requestId = activeCourseRequestRef.current;

    const page = await fetchCourseLeaderboardPage({
      courseId: selectedCourseId,
      pageSize: COURSE_LEADERBOARD_DEFAULT_PAGE_SIZE,
      cursor,
      forceRefresh: true,
    });

    if (requestId !== activeCourseRequestRef.current) return;
    setLoadingMore(false);

    if (page.error) {
      setErrorMessage(formatLeaderboardErrorMessage({ message: page.error, code: page.errorCode }, language));
      return;
    }

    setEntries((prev) => {
      const merged = new Map<string, CourseLeaderboardEntry>();
      prev.forEach((e) => merged.set(e.studentId, e));
      page.entries.forEach((e) => merged.set(e.studentId, e));
      return rankCourseLeaderboardEntries(Array.from(merged.values()));
    });
    setCursor(page.nextCursor);
    setHasMore(page.hasMore);
  };

  const handleManualSyncAndRefresh = async () => {
    if (!selectedCourseId || syncingPast || loading) return;
    setSyncingPast(true);
    setErrorMessage(null);
    try {
      if (currentUser && currentStudentUid) {
        const res = await syncOwnPastAttemptsToCourseLeaderboard({
          courseId: selectedCourseId,
          user: currentUser,
          force: true,
        });
        if (!res.success && res.error) {
          setErrorMessage(formatLeaderboardErrorMessage({ message: res.error, code: res.errorCode }, language));
        }
      }
      await loadFirstPage(selectedCourseId, { forceRefresh: true });
    } finally {
      setSyncingPast(false);
    }
  };

  const podium = useMemo(
    () => ({
      first: entries[0] || null,
      second: entries[1] || null,
      third: entries[2] || null,
    }),
    [entries]
  );

  const remainingEntries = useMemo(() => entries.slice(3), [entries]);

  const selfEntryInLoadedList = useMemo(
    () => (currentStudentUid ? entries.find((e) => e.studentId === currentStudentUid) || null : null),
    [entries, currentStudentUid]
  );

  const displaySelfCard = useMemo(() => {
    if (selfEntryInLoadedList) {
      return {
        name: selfEntryInLoadedList.studentName,
        accountNumber: selfEntryInLoadedList.accountNumber,
        avatarUrl: selfEntryInLoadedList.avatarUrl,
        totalPoints: selfEntryInLoadedList.totalPoints,
        rank: selfEntryInLoadedList.rank,
        totalRankedStudents: null as number | null,
      };
    }
    if (selfEntryOutsidePage) {
      return {
        name: selfEntryOutsidePage.entry.studentName,
        accountNumber: selfEntryOutsidePage.entry.accountNumber,
        avatarUrl: selfEntryOutsidePage.entry.avatarUrl,
        totalPoints: selfEntryOutsidePage.entry.totalPoints,
        rank: selfEntryOutsidePage.rank,
        totalRankedStudents: selfEntryOutsidePage.totalRankedStudents,
      };
    }
    return null;
  }, [selfEntryInLoadedList, selfEntryOutsidePage]);

  if (availableCourses.length === 0) {
    return (
      <AnimatedView>
        <div className="p-8 text-center glass-panel rounded-2xl border border-[var(--border-color)] space-y-2">
          <BookOpen className="w-8 h-8 text-[var(--text-muted)] mx-auto opacity-60" />
          <p className="text-xs font-semibold text-[var(--text-heading)]">
            {language === 'bn' ? 'কোনো কোর্স পাওয়া যায়নি' : 'No courses available'}
          </p>
          <p className="text-[11px] text-[var(--text-secondary)]">
            {language === 'bn'
              ? 'কোর্স লাইব্রেরিতে কোর্স যুক্ত হলে এখানে কোর্স ভিত্তিক লিডারবোর্ড দেখা যাবে।'
              : 'Course leaderboards will appear here once courses are available in the Course Library.'}
          </p>
        </div>
      </AnimatedView>
    );
  }

  return (
    <div id="course-leaderboard-section" className="space-y-4">
      {/* Course Selector Card */}
      <AnimatedView>
        <div className="p-3.5 sm:p-4 rounded-2xl glass-panel border border-[var(--border-color)] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
                <Trophy className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-xs sm:text-sm font-bold text-[var(--text-heading)] truncate app-heading">
                  {language === 'bn' ? 'কোর্স ভিত্তিক লিডারবোর্ড' : 'Course Leaderboard'}
                </h3>
                <p className="text-[10px] text-[var(--text-secondary)] truncate">
                  {language === 'bn'
                    ? 'প্রতিটি সঠিক উত্তরের জন্য ১ পয়েন্ট (একই প্রশ্ন একবারই গণনা হয়)'
                    : '1 point per unique correct answer in the selected course'}
                </p>
              </div>
            </div>

            <button
              type="button"
              id="course-leaderboard-refresh-btn"
              onClick={() => void handleManualSyncAndRefresh()}
              disabled={syncingPast || loading}
              className="px-2.5 py-1.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--brand-soft)] border border-[var(--border-color)] text-[var(--text-primary)] hover:text-[var(--brand-primary)] text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50 shrink-0"
              title={language === 'bn' ? 'রিফ্রেশ ও পয়েন্ট সিঙ্ক' : 'Refresh & Sync Points'}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingPast || loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{language === 'bn' ? 'সিঙ্ক' : 'Sync'}</span>
            </button>
          </div>

          <div className="relative">
            <label htmlFor="course-leaderboard-selector" className="sr-only">
              {language === 'bn' ? 'কোর্স নির্বাচন করুন' : 'Select Course'}
            </label>
            <select
              id="course-leaderboard-selector"
              value={selectedCourseId}
              onChange={(e) => handleSelectCourse(e.target.value)}
              className="w-full appearance-none min-h-[44px] pl-3.5 pr-10 py-2.5 rounded-xl border border-[var(--border-color)] bg-[var(--surface-primary)] text-xs sm:text-sm font-bold text-[var(--text-heading)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/25 focus:border-[var(--brand-primary)] transition-all cursor-pointer"
            >
              {availableCourses.map((course) => {
                const title =
                  language === 'bn' && course.titleBn
                    ? course.titleBn
                    : course.title || course.titleBn;
                return (
                  <option key={course.id} value={course.id}>
                    {title}
                  </option>
                );
              })}
            </select>
            <ChevronDown className="w-4 h-4 text-[var(--text-muted)] pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
          </div>
        </div>
      </AnimatedView>

      {/* Non-blocking Error Banner */}
      {errorMessage && (
        <div
          id="course-leaderboard-error"
          className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-medium flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Current Student Summary Card (always visible if ranked in selected course) */}
      {displaySelfCard && (
        <AnimatedView>
          <div
            id="course-leaderboard-self-card"
            className="p-3.5 sm:p-4 rounded-2xl border border-[var(--brand-primary)]/35 bg-gradient-to-r from-[var(--brand-soft)] via-[var(--surface-primary)] to-violet-500/10 shadow-xs flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="min-w-[44px] h-11 px-2 rounded-xl bg-[var(--brand-primary)] text-white flex flex-col items-center justify-center shrink-0">
                <span className="text-[8px] font-bold uppercase tracking-wider opacity-85">
                  {language === 'bn' ? 'র‍্যাংক' : 'Rank'}
                </span>
                <span className="text-sm font-black font-inter leading-none">
                  {displaySelfCard.rank !== null ? `#${displaySelfCard.rank}` : '—'}
                </span>
              </div>

              <img
                src={displaySelfCard.avatarUrl}
                alt={displaySelfCard.name}
                className="w-9 h-9 rounded-full object-cover border border-[var(--brand-primary)]/40 bg-[var(--surface-secondary)] shrink-0"
              />

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs sm:text-sm font-black text-[var(--text-heading)] truncate">
                    {displaySelfCard.name}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[var(--brand-primary)]/15 text-[8px] font-black text-[var(--brand-primary)] uppercase shrink-0">
                    {language === 'bn' ? 'আপনি' : 'You'}
                  </span>
                </div>
                <p className="text-[10px] text-[var(--text-secondary)] truncate">
                  {displaySelfCard.totalRankedStudents !== null && displaySelfCard.rank !== null
                    ? language === 'bn'
                      ? `${displaySelfCard.totalRankedStudents} জন শিক্ষার্থীর মধ্যে ${displaySelfCard.rank}তম`
                      : `Ranked #${displaySelfCard.rank} of ${displaySelfCard.totalRankedStudents}`
                    : selectedCourse
                    ? language === 'bn' && selectedCourse.titleBn
                      ? selectedCourse.titleBn
                      : selectedCourse.title
                    : ''}
                </p>
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="text-base sm:text-lg font-black font-inter text-[var(--brand-primary)] leading-none">
                {displaySelfCard.totalPoints}
              </div>
              <div className="text-[9px] font-bold text-[var(--text-muted)] uppercase tracking-wide mt-0.5">
                {language === 'bn' ? 'মোট পয়েন্ট' : 'Total Pts'}
              </div>
            </div>
          </div>
        </AnimatedView>
      )}

      {/* Content Area */}
      {loading ? (
        <div className="py-10 flex flex-col items-center justify-center gap-2 glass-panel rounded-2xl border border-[var(--border-color)]">
          <Loader2 className="w-6 h-6 text-[var(--brand-primary)] animate-spin" />
          <p className="text-xs text-[var(--text-secondary)] font-medium">
            {language === 'bn' ? 'লিডারবোর্ড লোড হচ্ছে...' : 'Loading course leaderboard...'}
          </p>
        </div>
      ) : entries.length === 0 ? (
        <AnimatedView>
          <div className="p-8 text-center glass-panel rounded-2xl border border-[var(--border-color)] space-y-2">
            <Award className="w-9 h-9 text-[var(--brand-primary)] mx-auto opacity-60" />
            <h4 className="text-xs sm:text-sm font-bold text-[var(--text-heading)]">
              {language === 'bn' ? 'এই কোর্সে এখনো কোনো পয়েন্ট নেই' : 'No rankings yet for this course'}
            </h4>
            <p className="text-[11px] text-[var(--text-secondary)] max-w-sm mx-auto leading-relaxed">
              {language === 'bn'
                ? 'এই কোর্সের কুইজ সম্পন্ন করলেই আপনার মোট সঠিক উত্তরের পয়েন্ট এখানে যুক্ত হবে।'
                : 'Complete any quiz in this course to earn points and appear on the leaderboard.'}
            </p>
          </div>
        </AnimatedView>
      ) : (
        <>
          {/* Top 3 Podium (Gold / Silver / Bronze) */}
          <AnimatedView glow="gold" glowIntensity="subtle">
            <div
              id="course-leaderboard-podium"
              className="p-4 sm:p-5 rounded-2xl glass-panel border border-[var(--border-color)] shadow-xs"
            >
              <div className="grid grid-cols-3 gap-2 items-end pt-2 pb-1 px-1">
                {/* Rank 2 - Silver */}
                <div className="flex flex-col items-center">
                  {podium.second ? (
                    <div className="w-full flex flex-col items-center">
                      <span className="text-lg mb-1">🥈</span>
                      <div className="relative rounded-full">
                        <img
                          src={podium.second.avatarUrl}
                          alt={podium.second.studentName}
                          className="w-11 h-11 sm:w-14 sm:h-14 rounded-full object-cover border-2 border-slate-300 dark:border-slate-400 shadow-sm bg-[var(--surface-secondary)]"
                        />
                        <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-slate-300 dark:bg-slate-400 text-[9px] font-black text-slate-900 flex items-center justify-center border border-white dark:border-[var(--bg-main)]">
                          2
                        </div>
                      </div>
                      <div className="w-full text-center mt-2">
                        <div className="text-[10px] sm:text-xs font-bold text-[var(--text-heading)] truncate px-1">
                          {podium.second.studentName}
                        </div>
                        <div className="text-[11px] sm:text-xs font-extrabold font-inter text-slate-600 dark:text-slate-300 mt-0.5">
                          {formatCoursePointsLabel(podium.second.totalPoints, language)}
                        </div>
                      </div>
                      <div className="w-full mt-2 h-12 sm:h-14 rounded-t-xl bg-slate-400/10 border-t-2 border-slate-300/70 dark:border-slate-400/50 flex items-end justify-center pb-1.5">
                        <span className="text-[9px] font-black text-slate-500 dark:text-slate-400">#2</span>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full flex flex-col items-center opacity-30">
                      <div className="w-11 h-11 sm:w-14 sm:h-14 rounded-full border border-dashed border-[var(--border-color)] bg-[var(--surface-secondary)]" />
                      <div className="w-full mt-2 h-12 sm:h-14 rounded-t-xl bg-[var(--surface-secondary)]/20 border border-dashed border-[var(--border-color)]" />
                    </div>
                  )}
                </div>

                {/* Rank 1 - Gold */}
                <div className="flex flex-col items-center">
                  {podium.first ? (
                    <div className="w-full flex flex-col items-center">
                      <span className="text-xl mb-1">🥇</span>
                      <div className="relative rounded-full">
                        <img
                          src={podium.first.avatarUrl}
                          alt={podium.first.studentName}
                          className="w-14 h-14 sm:w-16 sm:h-16 rounded-full object-cover border-2 border-amber-500 dark:border-amber-400 shadow-md bg-[var(--surface-secondary)]"
                        />
                        <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-amber-500 text-[9px] font-black text-amber-950 flex items-center justify-center border border-white dark:border-[var(--bg-main)]">
                          1
                        </div>
                      </div>
                      <div className="w-full text-center mt-2">
                        <div className="text-xs font-black text-[var(--text-heading)] truncate px-1">
                          {podium.first.studentName}
                        </div>
                        <div className="text-xs sm:text-sm font-black font-inter text-amber-600 dark:text-amber-400 mt-0.5">
                          {formatCoursePointsLabel(podium.first.totalPoints, language)}
                        </div>
                      </div>
                      <div className="w-full mt-2 h-16 sm:h-20 rounded-t-xl bg-gradient-to-t from-amber-500/5 to-amber-500/20 border-t-2 border-amber-500/70 flex items-end justify-center pb-2">
                        <span className="text-[10px] font-black text-amber-600 dark:text-amber-400">#1</span>
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Rank 3 - Bronze */}
                <div className="flex flex-col items-center">
                  {podium.third ? (
                    <div className="w-full flex flex-col items-center">
                      <span className="text-lg mb-1">🥉</span>
                      <div className="relative rounded-full">
                        <img
                          src={podium.third.avatarUrl}
                          alt={podium.third.studentName}
                          className="w-11 h-11 sm:w-14 sm:h-14 rounded-full object-cover border-2 border-orange-700/60 dark:border-orange-400/60 shadow-sm bg-[var(--surface-secondary)]"
                        />
                        <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-amber-700 dark:bg-amber-600 text-[9px] font-black text-amber-50 flex items-center justify-center border border-white dark:border-[var(--bg-main)]">
                          3
                        </div>
                      </div>
                      <div className="w-full text-center mt-2">
                        <div className="text-[10px] sm:text-xs font-bold text-[var(--text-heading)] truncate px-1">
                          {podium.third.studentName}
                        </div>
                        <div className="text-[11px] sm:text-xs font-extrabold font-inter text-amber-700 dark:text-amber-400/90 mt-0.5">
                          {formatCoursePointsLabel(podium.third.totalPoints, language)}
                        </div>
                      </div>
                      <div className="w-full mt-2 h-9 sm:h-11 rounded-t-xl bg-amber-700/10 border-t-2 border-amber-700/50 dark:border-amber-500/40 flex items-end justify-center pb-1">
                        <span className="text-[9px] font-black text-amber-700 dark:text-amber-500">#3</span>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full flex flex-col items-center opacity-30">
                      <div className="w-11 h-11 sm:w-14 sm:h-14 rounded-full border border-dashed border-[var(--border-color)] bg-[var(--surface-secondary)]" />
                      <div className="w-full mt-2 h-9 sm:h-11 rounded-t-xl bg-[var(--surface-secondary)]/20 border border-dashed border-[var(--border-color)]" />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </AnimatedView>

          {/* Remaining Ranked Students List (Rank 4+) */}
          {remainingEntries.length > 0 && (
            <div id="course-leaderboard-list" className="space-y-2">
              {remainingEntries.map((student) => {
                const isSelf = student.studentId === currentStudentUid;
                return (
                  <div
                    key={student.studentId}
                    id={`course-leaderboard-row-${student.rank}`}
                    className={`p-3 rounded-xl flex items-center justify-between gap-3 border transition-colors ${
                      isSelf
                        ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)]/45'
                        : 'glass-panel border-[var(--border-color)] hover:border-[var(--brand-primary)]/25'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`text-xs font-black font-inter w-7 text-center shrink-0 ${
                          isSelf ? 'text-[var(--brand-primary)]' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        #{student.rank}
                      </span>

                      <img
                        src={student.avatarUrl}
                        alt={student.studentName}
                        className={`w-8 h-8 rounded-full object-cover border bg-[var(--surface-secondary)] shrink-0 ${
                          isSelf ? 'border-[var(--brand-primary)]/50' : 'border-[var(--border-subtle)]'
                        }`}
                      />

                      <div className="min-w-0">
                        <h4
                          className={`text-xs sm:text-sm font-bold truncate flex items-center gap-1.5 ${
                            isSelf ? 'text-[var(--brand-primary)] font-black' : 'text-[var(--text-heading)]'
                          }`}
                        >
                          <span className="truncate">{student.studentName}</span>
                          {isSelf && (
                            <span className="px-1.5 py-0.5 rounded bg-[var(--brand-primary)]/15 text-[8px] font-black text-[var(--brand-primary)] uppercase shrink-0">
                              {language === 'bn' ? 'আপনি' : 'You'}
                            </span>
                          )}
                        </h4>
                        <p className="text-[10px] text-[var(--text-muted)] font-mono truncate">
                          {student.accountNumber || 'NX-STUDENT'}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span
                        className={`text-xs sm:text-sm font-black font-inter block leading-none ${
                          isSelf ? 'text-[var(--brand-primary)]' : 'text-[var(--text-heading)]'
                        }`}
                      >
                        {student.totalPoints}
                      </span>
                      <span className="text-[9px] text-[var(--text-muted)] font-semibold block mt-0.5">
                        {language === 'bn' ? 'পয়েন্ট' : 'pts'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination Control */}
          {hasMore && (
            <button
              type="button"
              id="course-leaderboard-load-more-btn"
              disabled={loadingMore}
              onClick={() => void handleLoadMore()}
              className="w-full py-2.5 px-4 rounded-xl glass-panel border border-[var(--border-color)] hover:border-[var(--brand-primary)]/40 text-xs font-bold text-[var(--brand-primary)] flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
            >
              {loadingMore ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{language === 'bn' ? 'লোড হচ্ছে...' : 'Loading more...'}</span>
                </>
              ) : (
                <span>{language === 'bn' ? 'আরও শিক্ষার্থী দেখুন' : 'Load More Students'}</span>
              )}
            </button>
          )}
        </>
      )}
    </div>
  );
};
