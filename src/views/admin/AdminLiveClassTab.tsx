import React, { useState, useMemo, useEffect } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { Course, LiveClassItem, LiveClassStatus, VideoSourceType, ClassItem } from '../../types';
import { AnimatedView } from '../../components/common/AnimatedView';
import { getDirectImageUrl, formatGoogleDriveImageUrl, DEFAULT_COURSE_THUMBNAIL } from '../../lib/mediaUtils';
import { extractYouTubeVideoId } from '../../lib/youtubeLiveUtils';
import { buildSafeCourse, buildSafeClassItem } from '../../lib/firestoreUtils';
import { sendLiveClassNotification } from '../../lib/notificationService';
import {
  Radio,
  Plus,
  XCircle,
  ExternalLink,
  Power,
  Layers,
  BookOpen,
} from 'lucide-react';

interface AdminLiveClassTabProps {
  liveClasses: LiveClassItem[];
  courses: Course[];
  onCreateLiveClass: (liveClass: Partial<LiveClassItem>) => Promise<boolean>;
  onUpdateLiveClassStatus: (liveId: string, status: LiveClassStatus) => Promise<boolean>;
  onDeleteLiveClass: (liveId: string) => Promise<boolean>;
  onUpdateCourse?: (courseId: string, updatedCourse: Course) => Promise<boolean>;
}

export const AdminLiveClassTab: React.FC<AdminLiveClassTabProps> = ({
  liveClasses = [],
  courses = [],
  onCreateLiveClass,
  onUpdateLiveClassStatus,
  onDeleteLiveClass,
  onUpdateCourse,
}) => {
  const { language, t } = useLanguage();
  const { lastMutationError, clearLastMutationError } = useApp();
  const [isModalOpen, setIsModalOpen] = useState(false);

  const safeCourses = Array.isArray(courses) ? courses : [];
  const firstCourse = safeCourses[0];

  const [formState, setFormState] = useState({
    courseId: firstCourse?.id || '',
    chapterId: '',
    chapterTitle: '',
    lectureId: '',
    title: '',
    titleBn: '',
    instructorName: firstCourse?.instructorName || firstCourse?.instructor?.name || '',
    date: new Date().toISOString().split('T')[0],
    time: '08:00 PM',
    status: 'live' as LiveClassStatus,
    sourceType: 'youtube_unlisted_live' as VideoSourceType,
    streamUrl: '',
    sourceLabel: 'Nexora High-Def Live Stream (Unlisted)',
    thumbnail: 'https://images.unsplash.com/photo-1636466497217-26a8cbeaf0aa?w=600',
    attendeesCount: 50,
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete Live Class Dialog State
  const [liveToDelete, setLiveToDelete] = useState<{ id: string; title: string } | null>(null);
  const [isDeletingLive, setIsDeletingLive] = useState(false);
  const [deleteLiveError, setDeleteLiveError] = useState<string | null>(null);

  useEffect(() => {
    if (!lastMutationError) return;
    if (isModalOpen) {
      setFormError(lastMutationError);
    } else if (liveToDelete) {
      setDeleteLiveError(lastMutationError);
    }
  }, [lastMutationError, isModalOpen, liveToDelete]);

  // Get currently selected course in form
  const selectedCourse = useMemo(() => {
    return courses.find((c) => c.id === formState.courseId) || courses[0];
  }, [courses, formState.courseId]);

  // Available chapters in selected course
  const availableChapters = useMemo(() => {
    if (!selectedCourse) return [];
    const list: { id: string; title: string; titleBn: string; subjectId: string; lectures: ClassItem[] }[] = [];
    for (const sub of selectedCourse.subjects || []) {
      for (const ch of sub.chapters || []) {
        list.push({
          id: ch.id,
          title: ch.title || '',
          titleBn: ch.titleBn || ch.title || '',
          subjectId: sub.id,
          lectures: (ch.lectures || ch.classes || []) as ClassItem[],
        });
      }
    }
    return list;
  }, [selectedCourse]);

  // Available lectures in selected chapter
  const availableLectures = useMemo(() => {
    if (!formState.chapterId) return [];
    const ch = availableChapters.find((c) => c.id === formState.chapterId);
    return ch?.lectures || [];
  }, [availableChapters, formState.chapterId]);

  const handleCourseChange = (newCourseId: string) => {
    const course = courses.find((c) => c.id === newCourseId);
    setFormState((prev) => ({
      ...prev,
      courseId: newCourseId,
      chapterId: '',
      chapterTitle: '',
      lectureId: '',
      instructorName: course?.instructorName || course?.instructor?.name || prev.instructorName,
    }));
  };

  const handleChapterChange = (newChapterId: string) => {
    const ch = availableChapters.find((c) => c.id === newChapterId);
    setFormState((prev) => ({
      ...prev,
      chapterId: newChapterId,
      chapterTitle: ch ? (language === 'bn' ? ch.titleBn : ch.title) : prev.chapterTitle,
      lectureId: '',
    }));
  };

  const handleLectureChange = (newLectureId: string) => {
    if (newLectureId === '__new__') {
      setFormState((prev) => ({
        ...prev,
        lectureId: '__new__',
      }));
      return;
    }
    const lec = availableLectures.find((l) => l.id === newLectureId);
    if (lec) {
      setFormState((prev) => ({
        ...prev,
        lectureId: lec.id,
        title: lec.title || '',
        titleBn: lec.titleBn || lec.title || '',
        streamUrl: lec.liveStreamUrl || (lec.isLive ? lec.videoUrl : '') || prev.streamUrl,
      }));
    } else {
      setFormState((prev) => ({ ...prev, lectureId: '' }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = formState.streamUrl.trim();
    if (!cleanUrl) return;
    setFormError(null);
    clearLastMutationError?.();
    setIsSubmitting(true);

    try {
      const newLiveId = `live_${Date.now()}`;
      const cleanTitle = (formState.titleBn || formState.title).trim() || 'লাইভ ক্লাস লেকচার';
      const extractedYtId = extractYouTubeVideoId(cleanUrl);
      const resolvedStreamUrl = extractedYtId ? `https://www.youtube.com/watch?v=${extractedYtId}` : cleanUrl;

      const newLive: Partial<LiveClassItem> = {
        id: newLiveId,
        title: formState.title.trim() || cleanTitle,
        titleBn: formState.titleBn.trim() || cleanTitle,
        courseId: selectedCourse?.id || formState.courseId || '',
        courseTitle: selectedCourse?.title || '',
        courseTitleBn: selectedCourse?.titleBn || '',
        ...(formState.chapterId ? { chapterId: formState.chapterId } : {}),
        ...(formState.chapterTitle
          ? { chapterTitle: formState.chapterTitle, chapterTitleBn: formState.chapterTitle }
          : {}),
        ...(formState.lectureId && formState.lectureId !== '__new__'
          ? { lectureId: formState.lectureId }
          : {}),
        subjectTitle: selectedCourse?.subjects?.[0]?.title || 'মূল কোর্স',
        subjectTitleBn: selectedCourse?.subjects?.[0]?.titleBn || 'মূল কোর্স',
        instructorName: formState.instructorName.trim(),
        date: formState.date,
        time: formState.time,
        status: formState.status,
        sourceType: formState.sourceType,
        streamUrl: resolvedStreamUrl,
        sourceLabel: formState.sourceLabel.trim(),
        thumbnail: formatGoogleDriveImageUrl(formState.thumbnail.trim()),
        ...(formState.status === 'live' ? { attendeesCount: Number(formState.attendeesCount) || 0 } : {}),
      };

      const success = await onCreateLiveClass(newLive);
      if (success) {
        // If a lecture in course was targeted, also sync the course lecture safely
        if (onUpdateCourse && selectedCourse && formState.chapterId && formState.lectureId && formState.lectureId !== '__new__') {
          try {
            const isLiveNow = formState.status === 'live';
            const updatedSubjects = (selectedCourse.subjects || []).map((sub) => ({
              ...sub,
              chapters: (sub.chapters || []).map((ch) => {
                if (ch.id === formState.chapterId) {
                  const updatedLectures = (ch.lectures || ch.classes || []).map((l) => {
                    if (l.id === formState.lectureId) {
                      return buildSafeClassItem({
                        ...l,
                        isLive: isLiveNow,
                        liveStatus: formState.status,
                        liveStreamUrl: resolvedStreamUrl,
                        videoUrl: (l.videoUrl || '').trim() || resolvedStreamUrl,
                      });
                    }
                    return l;
                  });
                  return { ...ch, lectures: updatedLectures };
                }
                return ch;
              }),
            }));
            const safeUpdatedCourse = buildSafeCourse({
              ...selectedCourse,
              subjects: updatedSubjects,
            });
            await onUpdateCourse(selectedCourse.id, safeUpdatedCourse);
          } catch (err) {
            console.warn('Could not sync lecture in course:', err);
          }
        }

        setIsModalOpen(false);

        const targetCourse = courses.find((c) => c.id === formState.courseId);
        void sendLiveClassNotification({
          courseId: formState.courseId || undefined,
          courseTitle: targetCourse?.title,
          courseTitleBn: targetCourse?.titleBn,
          liveClassId: newLive.id || `live_${Date.now()}`,
          liveClassTitle: formState.title,
          liveClassTitleBn: formState.titleBn || formState.title,
          isNowLive: formState.status === 'live',
        }).catch((err) => {
          console.warn('[AdminLiveClassTab] Live class notification notice:', err);
        });
      } else {
        setFormError(
          lastMutationError ||
            (language === 'bn'
              ? 'লাইভ ক্লাস Firebase-এ সংরক্ষণ করা যায়নি। আপনার ইনপুট সংরক্ষিত আছে — পুনরায় চেষ্টা করুন।'
              : 'Failed to save live class to Firebase. Your inputs are preserved — please retry.')
        );
      }
    } catch (err: any) {
      setFormError(err?.message || t('toastLiveScheduleFailed'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStatusChange = async (liveId: string, newStatus: LiveClassStatus) => {
    const ok = await onUpdateLiveClassStatus(liveId, newStatus);
    if (!ok) return;

    // Also sync the associated course lecture if present
    if (onUpdateCourse) {
      const targetLive = liveClasses.find((l) => l.id === liveId);
      if (targetLive && targetLive.courseId && targetLive.lectureId) {
        const course = courses.find((c) => c.id === targetLive.courseId);
        if (course) {
          try {
            const isLiveNow = newStatus === 'live';
            const updatedSubjects = (course.subjects || []).map((sub) => ({
              ...sub,
              chapters: (sub.chapters || []).map((ch) => ({
                ...ch,
                lectures: (ch.lectures || ch.classes || []).map((l) => {
                  if (l.id === targetLive.lectureId) {
                    return buildSafeClassItem({
                      ...l,
                      isLive: isLiveNow,
                      liveStatus: newStatus,
                    });
                  }
                  return l;
                }),
              })),
            }));
            const safeUpdatedCourse = buildSafeCourse({
              ...course,
              subjects: updatedSubjects,
            });
            await onUpdateCourse(course.id, safeUpdatedCourse);
          } catch (err) {
            console.warn('Could not sync lecture live status:', err);
          }
        }
      }
    }
  };

  const handleOpenDeleteLiveDialog = (liveId: string, liveTitle: string) => {
    setDeleteLiveError(null);
    clearLastMutationError?.();
    setLiveToDelete({ id: liveId, title: liveTitle });
  };

  const handleConfirmDeleteLive = async () => {
    if (!liveToDelete || !liveToDelete.id) return;
    const liveId = liveToDelete.id;
    setIsDeletingLive(true);
    setDeleteLiveError(null);
    clearLastMutationError?.();

    try {
      const ok = await onDeleteLiveClass(liveId);
      if (ok) {
        setLiveToDelete(null);
      } else {
        setDeleteLiveError(lastMutationError || t('toastLiveDeleteFailed'));
      }
    } catch (err: any) {
      const errorMsg = `[${err?.code || 'Error'}] ${err?.message || String(err)}`;
      setDeleteLiveError(errorMsg);
    } finally {
      setIsDeletingLive(false);
    }
  };

  return (
    <div id="admin-live-class-tab" className="space-y-6">
      {/* Top Header */}
      <AnimatedView glow="rose" glowLevel={1}>
        <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="w-5 h-5 text-rose-500 animate-pulse" />
              <h3 className="nx-h3 text-[var(--text-heading)]">
                {t('liveStreamControlTitle')}
              </h3>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {t('liveStreamControlSubtitle')}
            </p>
          </div>

          <button
            onClick={() => {
              setFormError(null);
              clearLastMutationError?.();
              setIsModalOpen(true);
            }}
            className="px-4 py-2.5 rounded-2xl btn-nexora-primary text-xs font-semibold shadow-md active:scale-95 transition-all flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t('scheduleNewLiveBtn')}</span>
          </button>
        </div>
      </AnimatedView>

      {/* Live Stream Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {liveClasses.map((live, idx) => {
          const isLiveNow = live.status === 'live';
          const isUpcoming = live.status === 'upcoming';
          const videoId = extractYouTubeVideoId(live.streamUrl);

          return (
            <AnimatedView
              key={live.id}
              staggerIndex={idx}
              className="h-full"
              glow={isLiveNow ? 'red' : isUpcoming ? 'amber' : undefined}
              glowLevel={isLiveNow ? 3 : 1}
            >
              <div
                className={`p-5 rounded-3xl glass-panel border transition-all duration-300 flex flex-col justify-between space-y-4 shadow-sm h-full ${
                  isLiveNow
                    ? 'border-red-500/45 dark:border-red-500/35 bg-red-500/5'
                    : 'border-[var(--border-color)]'
                }`}
              >
              <div className="space-y-3">
                <div className="relative aspect-video rounded-2xl overflow-hidden bg-[var(--bg-secondary)] dark:bg-[#0B1B33]">
                  <img
                    src={getDirectImageUrl(live.thumbnail)}
                    alt={live.title}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.src = DEFAULT_COURSE_THUMBNAIL;
                    }}
                  />
                  <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                    {isLiveNow ? (
                      <span className="px-2.5 py-1 rounded-full bg-rose-600 text-white text-[11px] font-black animate-pulse flex items-center gap-1 shadow-md">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                        🔴 LIVE NOW
                      </span>
                    ) : isUpcoming ? (
                      <span className="px-2.5 py-1 rounded-full bg-amber-600 text-white text-[11px] font-semibold">
                        ⏳ {t('upcomingStatus')}
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-300 text-[11px] font-medium">
                        ⏹️ {t('endedStatus')}
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  {/* Course Badge */}
                  <span className="text-[11px] font-bold text-[var(--brand-primary)] block truncate">
                    {language === 'bn' ? (live.courseTitleBn || live.courseTitle) : (live.courseTitle || live.courseTitleBn)}
                  </span>

                  {/* Chapter / Lecture Tag if present */}
                  {live.chapterTitle && (
                    <span className="text-[11px] text-[var(--text-muted)] flex items-center gap-1 mt-0.5">
                      <Layers className="w-3 h-3 opacity-70" />
                      <span className="truncate">{live.chapterTitle}</span>
                    </span>
                  )}

                  <h4 className="text-sm font-bold text-[var(--text-heading)] line-clamp-2 mt-1">
                    {language === 'bn' ? (live.titleBn || live.title) : (live.title || live.titleBn)}
                  </h4>

                  <div className="mt-2 space-y-1 text-xs text-[var(--text-secondary)]">
                    <div>{t('instructorPrefix')} <strong className="text-[var(--text-primary)]">{live.instructorName}</strong></div>
                    <div className="flex items-center gap-3 font-inter text-[11px]">
                      <span>📅 {live.date}</span>
                      <span>⏰ {live.time}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Admin Manual Control: Live ON / OFF Toggle & Status */}
              <div className="pt-3 border-t border-[var(--border-color)] space-y-2.5">
                {/* Direct Live ON / OFF Switch */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStatusChange(live.id, isLiveNow ? 'ended' : 'live')}
                    data-glow={isLiveNow ? 'rose' : 'emerald'}
                    data-glow-level="2"
                    data-glow-selected={isLiveNow ? 'true' : undefined}
                    className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer glow-control ${
                      isLiveNow
                        ? 'bg-rose-600 hover:bg-rose-700 text-white active:scale-95'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{isLiveNow ? 'Live OFF করুন' : 'Live ON করুন'}</span>
                  </button>

                  <select
                    value={live.status}
                    onChange={(e) => handleStatusChange(live.id, e.target.value as LiveClassStatus)}
                    className="py-2 px-2 rounded-xl bg-[var(--surface-secondary)] text-xs font-semibold border border-[var(--border-color)] cursor-pointer text-[var(--text-primary)]"
                  >
                    <option value="live">🔴 Live Now</option>
                    <option value="upcoming">⏳ Upcoming</option>
                    <option value="ended">⏹️ Ended</option>
                  </select>
                </div>

                <div className="flex items-center justify-between pt-1 gap-2">
                  {live.streamUrl ? (
                    <a
                      href={live.streamUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-mono text-[var(--brand-primary)] hover:underline truncate max-w-[170px] flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{videoId ? `ID: ${videoId}` : live.streamUrl}</span>
                    </a>
                  ) : (
                    <span className="text-[11px] text-[var(--text-muted)] italic">No Live URL</span>
                  )}

                  <button
                    type="button"
                    onClick={() => handleOpenDeleteLiveDialog(live.id, language === 'bn' ? (live.titleBn || live.title) : (live.title || live.titleBn))}
                    className="px-2.5 py-1 rounded-xl bg-rose-500/10 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-500/20 text-xs font-bold transition-all cursor-pointer shrink-0"
                  >
                    {t('deleteBtn')}
                  </button>
                </div>
              </div>
              </div>
            </AnimatedView>
          );
        })}
      </div>

      {/* Modal: Schedule / Add Live Class */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm overflow-hidden overscroll-none">
          <div className="w-full max-w-lg p-6 rounded-3xl glass-modal bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
              <div className="flex items-center gap-2">
                <Radio className="w-5 h-5 text-red-500 animate-pulse" />
                <h3 className="nx-h3 text-[var(--text-heading)]">
                  {t('scheduleLiveModalTitle')}
                </h3>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="p-2 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* 1. Course Selection */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {t('selectCourseForLive')} *
                </label>
                <select
                  value={formState.courseId}
                  onChange={(e) => handleCourseChange(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-medium text-[var(--text-primary)]"
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {language === 'bn' ? (c.titleBn || c.title) : (c.title || c.titleBn)}
                    </option>
                  ))}
                </select>
              </div>

              {/* 2. Chapter Selection (from Course) */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1 flex items-center gap-1">
                  <Layers className="w-3.5 h-3.5 opacity-70" />
                  <span>চ্যাপ্টার / অধ্যায় নির্বাচন (ঐচ্ছিক)</span>
                </label>
                <select
                  value={formState.chapterId}
                  onChange={(e) => handleChapterChange(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-medium text-[var(--text-primary)]"
                >
                  <option value="">-- সাধারণ লাইভ সেশন (কোর্সের মূল লাইভ) --</option>
                  {availableChapters.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {language === 'bn' ? ch.titleBn : ch.title}
                    </option>
                  ))}
                </select>
              </div>

              {/* 3. Lecture Selection (from Chapter) */}
              {availableLectures.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1 flex items-center gap-1">
                    <BookOpen className="w-3.5 h-3.5 opacity-70" />
                    <span>নির্দিষ্ট লেকচারের সাথে যুক্ত করুন (ঐচ্ছিক)</span>
                  </label>
                  <select
                    value={formState.lectureId}
                    onChange={(e) => handleLectureChange(e.target.value)}
                    className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-medium text-[var(--text-primary)]"
                  >
                    <option value="">-- নতুন স্বতন্ত্র লাইভ ক্লাস --</option>
                    {availableLectures.map((lec) => (
                      <option key={lec.id} value={lec.id}>
                        {language === 'bn' ? (lec.titleBn || lec.title) : (lec.title || lec.titleBn)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* 4. Live Title */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {t('liveTitleLabel')} *
                </label>
                <input
                  type="text"
                  required
                  value={formState.titleBn}
                  onChange={(e) => setFormState({ ...formState, titleBn: e.target.value, title: e.target.value })}
                  placeholder="যেমন: ভেক্টর স্পেশাল লাইভ প্রবলেম সলভিং"
                  className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] text-[var(--text-primary)]"
                />
              </div>

              {/* 5. YouTube Unlisted Live Link */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  {t('liveStreamUrlLabel')} *
                </label>
                <input
                  type="url"
                  required
                  value={formState.streamUrl}
                  onChange={(e) => setFormState({ ...formState, streamUrl: e.target.value })}
                  placeholder="https://www.youtube.com/watch?v=... or https://youtube.com/live/..."
                  className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-mono text-[var(--text-primary)]"
                />
                <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                  💡 অ্যাডমিন কন্ট্রোল: কোনো YouTube API Key লাগবে না। 'Live Now' সিলেক্ট করলে শিক্ষার্থীরা হোম পেজে লাইভ দেখতে পাবে।
                </p>
              </div>

              {/* 6. Live Status & Controls */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">
                  লাইভ স্ট্যাটাস (Manual Live Status) *
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setFormState({ ...formState, status: 'live' })}
                    data-glow={formState.status === 'live' ? 'red' : undefined}
                    data-glow-level={formState.status === 'live' ? '2' : undefined}
                    data-glow-selected={formState.status === 'live' ? 'true' : undefined}
                    className={`py-2 px-2.5 rounded-xl text-xs font-bold cursor-pointer transition-all flex items-center justify-center gap-1 ${
                      formState.status === 'live'
                        ? 'bg-red-600 text-white glow-control'
                        : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                    }`}
                  >
                    <span>🔴 Live Now</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormState({ ...formState, status: 'upcoming' })}
                    data-glow={formState.status === 'upcoming' ? 'amber' : undefined}
                    data-glow-level={formState.status === 'upcoming' ? '2' : undefined}
                    data-glow-selected={formState.status === 'upcoming' ? 'true' : undefined}
                    className={`py-2 px-2.5 rounded-xl text-xs font-bold cursor-pointer transition-all flex items-center justify-center gap-1 ${
                      formState.status === 'upcoming'
                        ? 'bg-amber-600 text-white glow-control'
                        : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                    }`}
                  >
                    <span>⏳ Upcoming</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormState({ ...formState, status: 'ended' })}
                    data-glow={formState.status === 'ended' ? 'neutral' : undefined}
                    data-glow-level={formState.status === 'ended' ? '1' : undefined}
                    data-glow-selected={formState.status === 'ended' ? 'true' : undefined}
                    className={`py-2 px-2.5 rounded-xl text-xs font-bold cursor-pointer transition-all flex items-center justify-center gap-1 ${
                      formState.status === 'ended'
                        ? 'bg-slate-700 text-white glow-control'
                        : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]'
                    }`}
                  >
                    <span>⏹️ Ended</span>
                  </button>
                </div>
              </div>

              {/* 7. Date, Time & Instructor */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">{t('dateLabel')}</label>
                  <input
                    type="date"
                    value={formState.date}
                    onChange={(e) => setFormState({ ...formState, date: e.target.value })}
                    className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-inter text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">{t('timeLabel')}</label>
                  <input
                    type="text"
                    value={formState.time}
                    onChange={(e) => setFormState({ ...formState, time: e.target.value })}
                    placeholder="08:00 PM"
                    className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] font-inter text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-heading)] mb-1">{t('instructorNameLabel')}</label>
                  <input
                    type="text"
                    required
                    value={formState.instructorName}
                    onChange={(e) => setFormState({ ...formState, instructorName: e.target.value })}
                    className="w-full p-2.5 rounded-xl bg-[var(--surface-secondary)] text-xs border border-[var(--border-color)] text-[var(--text-primary)]"
                  />
                </div>
              </div>

              {formError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400">
                  {formError}
                </div>
              )}

              {/* Action Buttons */}
              <div className="pt-3 border-t border-[var(--border-color)] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setFormError(null);
                    setIsModalOpen(false);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                >
                  {t('cancelBtn')}
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-xl btn-nexora-primary text-xs font-semibold shadow-md cursor-pointer"
                >
                  {isSubmitting ? t('savingBtn') : t('scheduleClassSubmitBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {liveToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm overflow-hidden overscroll-none">
          <div className="w-full max-w-md p-6 rounded-3xl bg-[var(--surface-primary)] border border-[var(--border-color)] shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain">
            <div className="space-y-2">
              <h3 className="nx-h3 text-[var(--text-heading)]">
                {t('deleteLiveDialogTitle')}
              </h3>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {t('deleteLiveDialogDesc')}
              </p>
              <div className="p-3 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-heading)] truncate">
                {liveToDelete.title}
              </div>
              {deleteLiveError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400">
                  {deleteLiveError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isDeletingLive}
                onClick={() => {
                  setLiveToDelete(null);
                  setDeleteLiveError(null);
                }}
                className="px-4 py-2.5 rounded-xl bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] border border-[var(--border-color)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-heading)] transition-all cursor-pointer"
              >
                {t('cancelBtn')}
              </button>
              <button
                type="button"
                disabled={isDeletingLive}
                onClick={handleConfirmDeleteLive}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-all shadow-md cursor-pointer flex items-center gap-2"
              >
                {isDeletingLive ? t('deletingBtn') : t('deleteBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
