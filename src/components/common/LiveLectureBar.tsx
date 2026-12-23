import React, { useMemo } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { extractYouTubeVideoId } from '../../lib/youtubeLiveUtils';
import { AnimatedView } from './AnimatedView';
import {
  Radio,
  ExternalLink,
  ChevronRight,
} from 'lucide-react';

interface EnrolledLiveItem {
  id: string;
  courseId: string;
  courseTitle: string;
  courseTitleBn: string;
  chapterId?: string;
  chapterTitle?: string;
  chapterTitleBn?: string;
  lectureId?: string;
  lectureTitle: string;
  lectureTitleBn: string;
  videoId: string;
  liveStreamUrl: string;
  liveClassId?: string;
}

export const LiveLectureBar: React.FC = () => {
  const { language } = useLanguage();
  const { currentUser, courses, liveClasses, openClassPlayer, openLiveClass, hasActiveCourseAccess } = useApp();

  // 1. Check which courses the logged-in student has active access to
  const enrolledCourses = useMemo(() => {
    if (!currentUser) return [];
    return courses.filter((c) => hasActiveCourseAccess(c.id));
  }, [currentUser, courses, hasActiveCourseAccess]);

  // 2. Scan active courses and live classes for items where Live is ON
  const liveItems = useMemo(() => {
    if (!currentUser) return [];
    const items: EnrolledLiveItem[] = [];
    const addedKeys = new Set<string>();

    // Source A: Course Lectures where Live is ON (Admin manual toggle)
    for (const course of enrolledCourses) {
      const courseTitle = course.title || '';
      const courseTitleBn = course.titleBn || courseTitle;

      for (const subject of course.subjects || []) {
        for (const chapter of subject.chapters || []) {
          const chapterTitle = chapter.title || '';
          const chapterTitleBn = chapter.titleBn || chapterTitle;

          const lectures = chapter.lectures || chapter.classes || [];
          for (const lec of lectures) {
            // Live is ON when isLive is true and status is not ended, or liveStatus is 'live'
            const isLiveNow = Boolean(
              (lec.isLive && lec.liveStatus !== 'ended') || lec.liveStatus === 'live'
            );

            if (!isLiveNow) continue; // Immediately skip if OFF

            const liveUrl = (lec.liveStreamUrl || (lec.isLive ? lec.videoUrl : '') || '').trim();
            const videoId = extractYouTubeVideoId(liveUrl);

            if (videoId) {
              const uniqueKey = `lec_${course.id}_${lec.id}`;
              if (!addedKeys.has(uniqueKey)) {
                addedKeys.add(uniqueKey);
                items.push({
                  id: uniqueKey,
                  courseId: course.id,
                  courseTitle,
                  courseTitleBn,
                  chapterId: chapter.id,
                  chapterTitle,
                  chapterTitleBn,
                  lectureId: lec.id,
                  lectureTitle: lec.title || '',
                  lectureTitleBn: lec.titleBn || lec.title || '',
                  videoId,
                  liveStreamUrl: liveUrl,
                });
              }
            }
          }
        }
      }
    }

    // Source B: Admin Live Classes where status is 'live' and student has active course access
    for (const live of liveClasses || []) {
      if (live.status !== 'live') continue; // Immediately skip if not Live ON
      if (!live.courseId || !hasActiveCourseAccess(live.courseId)) continue; // Only actively authorized students

      const liveUrl = (live.streamUrl || '').trim();
      const videoId = extractYouTubeVideoId(liveUrl);

      if (videoId) {
        const uniqueKey = `live_${live.id}`;
        if (!addedKeys.has(uniqueKey)) {
          addedKeys.add(uniqueKey);
          const course = enrolledCourses.find((c) => c.id === live.courseId);
          items.push({
            id: uniqueKey,
            courseId: live.courseId,
            courseTitle: course?.title || live.courseTitle || '',
            courseTitleBn: course?.titleBn || live.courseTitleBn || live.courseTitle || '',
            chapterTitle: (live as any).chapterTitle || '',
            chapterTitleBn: (live as any).chapterTitleBn || (live as any).chapterTitle || '',
            lectureTitle: live.title || '',
            lectureTitleBn: live.titleBn || live.title || '',
            lectureId: (live as any).lectureId,
            videoId,
            liveStreamUrl: liveUrl,
            liveClassId: live.id,
          });
        }
      }
    }

    return items;
  }, [currentUser, enrolledCourses, liveClasses]);

  // When Live is OFF (no active live items in enrolled courses), immediately hide the Live bar
  if (liveItems.length === 0) {
    return null;
  }

  const handleWatch = (item: EnrolledLiveItem) => {
    if (item.lectureId && item.courseId) {
      openClassPlayer(item.lectureId, item.courseId);
    } else if (item.liveClassId) {
      openLiveClass(item.liveClassId);
    } else if (item.courseId) {
      openClassPlayer(item.id, item.courseId);
    }
  };

  return (
    <section
      id="nexora-home-live-bar-container"
      aria-label="Enrolled Courses Live Bar"
      className="w-full space-y-3"
    >
      {/* Live Bars for enrolled students when Live is ON */}
      {liveItems.map((item, idx) => {
        const displayCourse = language === 'bn' ? item.courseTitleBn : item.courseTitle;
        const displayChapter =
          (language === 'bn' ? item.chapterTitleBn : item.chapterTitle) ||
          (language === 'bn' ? 'সরাসরি লাইভ ক্লাস' : 'Live Class');
        const displayLecture = language === 'bn' ? item.lectureTitleBn : item.lectureTitle;

        return (
          <AnimatedView key={`${item.id}-${idx}`} staggerIndex={idx} glow="red" glowSecondary="rose" glowIntensity="medium">
            <div
              id={`live-bar-${item.lectureId || item.id}`}
              className="w-full rounded-2xl p-4 transition-all duration-300 relative overflow-hidden border shadow-sm bg-linear-to-r from-red-600/10 via-rose-600/5 to-transparent border-red-500/40 dark:border-red-500/30 ring-1 ring-red-500/20"
            >
            {/* Top Row: LIVE NOW badge & Course title */}
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  id={`badge-live-now-${item.lectureId || item.id}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-600 text-white text-xs font-black tracking-wide shadow-sm font-inter animate-pulse"
                >
                  <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                  🔴 LIVE NOW
                </span>
              </div>

              {/* Course Tag */}
              <span className="text-[11px] font-bold text-[var(--text-secondary)] truncate max-w-[140px] sm:max-w-xs text-right">
                {displayCourse}
              </span>
            </div>

            {/* Middle Row: Chapter & Lecture Title */}
            <div className="space-y-1 mb-3">
              {displayChapter && (
                <p className="text-xs font-semibold text-[var(--brand-primary)] flex items-center gap-1">
                  <span>{displayChapter}</span>
                  <ChevronRight className="w-3 h-3 opacity-60 inline shrink-0" />
                </p>
              )}
              <h3 className="text-sm sm:text-base font-bold text-[var(--text-heading)] leading-snug">
                {displayLecture}
              </h3>
            </div>

            {/* Bottom Row: Broadcasting notice & Watch Live Button */}
            <div className="flex items-center justify-between gap-3 pt-1 border-t border-[var(--border-color)]/50">
              <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
                <span className="flex items-center gap-1 text-red-600 dark:text-red-400 font-medium">
                  <Radio className="w-3.5 h-3.5 animate-spin" />
                  {language === 'bn' ? 'সরাসরি সম্প্রচার চলছে' : 'Broadcasting right now'}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {item.liveStreamUrl && (
                  <a
                    href={item.liveStreamUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={language === 'bn' ? 'ইউটিউবে খুলুন' : 'Open in YouTube'}
                    className="p-2 rounded-xl text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-all cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                <button
                  id={`btn-watch-live-${item.lectureId || item.id}`}
                  onClick={() => handleWatch(item)}
                  data-glow="red"
                  data-glow-level={3}
                  className="px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer text-white shrink-0 active:scale-95 bg-red-600 hover:bg-red-700 glow-control"
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'লাইভ দেখুন' : 'Watch Live'}</span>
                </button>
              </div>
            </div>
            </div>
          </AnimatedView>
        );
      })}
    </section>
  );
};
