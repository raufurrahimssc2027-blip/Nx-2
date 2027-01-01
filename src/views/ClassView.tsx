import React, { useState, useMemo, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { useEffectiveCourse } from '../hooks/useEffectiveCourse';
import { TopBar } from '../components/common/TopBar';
import { VideoPlayer } from '../components/media/VideoPlayer';
import { SourceBadge } from '../components/common/SourceBadge';
import { AnimatedView } from '../components/common/AnimatedView';
import { useLearningTimeTracker } from '../hooks/useLearningTimeTracker';
import { ClassSource } from '../types';
import { openSafeExternalUrl } from '../lib/urlSafety';

import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Clock,
  PlayCircle,
  ExternalLink,
  Layers,
  Sparkles,
  Info,
  Link as LinkIcon,
  BookOpen,
  Presentation,
  FileCode,
  Folder,
  Globe,
  AlertCircle,
  CheckSquare,
  Award,
  HelpCircle,
} from 'lucide-react';

const getSlideIcon = (iconName?: string) => {
  switch (iconName) {
    case 'CheckSquare': return CheckSquare;
    case 'HelpCircle': return HelpCircle;
    case 'Award': return Award;
    case 'BookOpen': return BookOpen;
    case 'Presentation': return Presentation;
    case 'FileCode': return FileCode;
    case 'Sparkles': return Sparkles;
    case 'Folder': return Folder;
    case 'Link': return LinkIcon;
    case 'Globe': return Globe;
    case 'AlertCircle': return AlertCircle;
    case 'FileText':
    default:
      return FileText;
  }
};

export const ClassView: React.FC = () => {
  const { language, t } = useLanguage();
  const {
    selectedClass,
    selectedCourse: rawSelectedCourse,
    selectedLiveClass,
    courses,
    currentUser,
    toggleCompleteClass,
    openClassPlayer,
    openSlideViewer,
    showToast,
    goBack,
    navigateTo,
    setSelectedCourseId,
    isCourseAccessExpired,
    getCourseAccessRecord,
    hasActiveCourseAccess,
  } = useApp();
  const { effectiveCourse: selectedCourse, isLoadingLibrary } = useEffectiveCourse(rawSelectedCourse);

  // Resolve target course ID for authorization
  const targetCourseId = useMemo(() => {
    if (selectedCourse?.id) return selectedCourse.id;
    if (selectedLiveClass?.courseId) return selectedLiveClass.courseId;
    if (selectedClass?.courseId) return selectedClass.courseId;
    if (selectedClass?.id) {
      for (const c of courses) {
        for (const s of c.subjects || []) {
          for (const cls of s.classes || []) {
            if (cls.id === selectedClass.id) return c.id;
          }
          for (const ch of s.chapters || []) {
            for (const lec of ch.lectures || ch.classes || []) {
              if (lec.id === selectedClass.id) return c.id;
            }
          }
        }
      }
    }
    return null;
  }, [selectedCourse?.id, selectedLiveClass?.courseId, selectedClass?.id, courses]);

  const isUserAdmin = Boolean(
    currentUser && (
      currentUser.role === 'admin' ||
      currentUser.role === 'super_admin' ||
      currentUser.adminRole === 'admin' ||
      currentUser.adminRole === 'super_admin' ||
      (currentUser as any).role === 'super_admin'
    )
  );

  const hasAccess = targetCourseId ? (isUserAdmin || hasActiveCourseAccess(targetCourseId)) : false;
  const isDemoAccess = Boolean(selectedClass?.isDemo || selectedLiveClass?.isDemo);
  const isAccessExpired = targetCourseId ? (isUserAdmin ? false : isCourseAccessExpired(targetCourseId)) : false;
  const accessRecord = targetCourseId ? getCourseAccessRecord(targetCourseId) : null;

  useEffect(() => {
    // Re-verify access when entering or staying in the player view
    if (targetCourseId && !isUserAdmin && !isDemoAccess) {
      if (!hasAccess || isAccessExpired) {
        showToast(
          isAccessExpired
            ? (language === 'bn' ? 'অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে।' : 'Course access has expired.')
            : (language === 'bn' ? 'এই ক্লাসে আপনার সক্রিয় অ্যাক্সেস নেই।' : 'You do not have active access to this class.'),
          'error'
        );
      }
    }
  }, [targetCourseId, hasAccess, isAccessExpired, isDemoAccess, isUserAdmin, language, showToast]);

  const isAccessBlocked = !isUserAdmin && Boolean(targetCourseId) && !isDemoAccess && (!hasAccess || isAccessExpired);

  // Define derived states unconditionally
  const isLectureLive = Boolean(selectedClass?.isLive || selectedClass?.liveStatus === 'live');
  const isLectureUpcoming = selectedClass?.liveStatus === 'upcoming';
  const effectiveLiveUrl = (selectedClass?.liveStreamUrl || (isLectureLive ? selectedClass?.videoUrl : '') || '').trim();

  // Define all hooks unconditionally before any early returns
  const classSources: ClassSource[] = useMemo(() => {
    if (!selectedClass) return [];
    if (isLectureLive && effectiveLiveUrl) {
      const liveSource: ClassSource = {
        id: `live_${selectedClass.id}`,
        name: '🔴 Live Stream (Source 1)',
        nameBn: '🔴 লাইভ সম্প্রচার (উৎস ১)',
        type: 'youtube_unlisted_live',
        url: effectiveLiveUrl,
        order: 0,
      };

      const existingSources = (selectedClass.sources && selectedClass.sources.length > 0)
        ? selectedClass.sources
            .map((s, idx) => ({
              ...s,
              name: s.name || `Source ${idx + 2}`,
              nameBn: s.nameBn || s.name || `উৎস ${idx + 2}`,
              url: (idx === 0 && selectedClass.videoUrl) ? selectedClass.videoUrl : (s.url || selectedClass.videoUrl || ''),
              type: (idx === 0 && selectedClass.sourceType) ? selectedClass.sourceType : (s.type || selectedClass.sourceType || 'youtube'),
            }))
            .filter((s) => s.url !== effectiveLiveUrl)
        : [];

      return [liveSource, ...existingSources];
    }

    const effectiveRecordedVideoUrl = (selectedClass.videoUrl || selectedClass.liveStreamUrl || '').trim();

    if (selectedClass.sources && selectedClass.sources.length > 0) {
      return selectedClass.sources.map((s, idx) => ({
        ...s,
        name: s.name || `Source ${idx + 1}`,
        nameBn: s.nameBn || s.name || `উৎস ${idx + 1}`,
        url: (idx === 0 && effectiveRecordedVideoUrl) ? effectiveRecordedVideoUrl : (s.url || effectiveRecordedVideoUrl || ''),
        type: (idx === 0 && selectedClass.sourceType) ? selectedClass.sourceType : (s.type || selectedClass.sourceType || 'youtube'),
      }));
    }
    return [
      {
        id: `default_${selectedClass.id}`,
        name: 'Source 1',
        nameBn: 'উৎস ১',
        type: selectedClass.sourceType || 'youtube',
        url: effectiveRecordedVideoUrl,
        order: 1,
      },
    ];
  }, [selectedClass, isLectureLive, effectiveLiveUrl]);

  const [activeSourceId, setActiveSourceId] = useState<string>(
    classSources[0]?.id || (selectedClass ? `default_${selectedClass.id}` : '')
  );
  const [isVideoPlaying, setIsVideoPlaying] = useState<boolean>(false);

  useLearningTimeTracker({
    userId: currentUser?.uid || currentUser?.id,
    type: 'video',
    isActive: isVideoPlaying && !isAccessBlocked && Boolean(selectedClass),
    courseId: targetCourseId || undefined,
    itemId: selectedClass?.id,
  });

  useEffect(() => {
    if (selectedClass) {
      const defaultId = (isLectureLive && effectiveLiveUrl)
        ? `live_${selectedClass.id}`
        : (classSources[0]?.id || selectedClass.sources?.[0]?.id || `default_${selectedClass.id}`);
      setActiveSourceId(defaultId);
    }
  }, [selectedClass?.id, isLectureLive, effectiveLiveUrl, classSources]);

  const currentSource = useMemo(() => {
    if (!selectedClass) return { id: '', name: '', nameBn: '', type: 'youtube', url: '', order: 0 };
    if (!classSources || classSources.length === 0) {
      return {
        id: `empty_${selectedClass.id}`,
        name: selectedClass.sourceLabel || 'Source 1',
        nameBn: 'উৎস ১',
        type: selectedClass.sourceType || 'youtube',
        url: selectedClass.videoUrl || '',
        order: 1,
      };
    }
    const found = classSources.find((s) => s.id === activeSourceId);
    return found || classSources[0];
  }, [classSources, activeSourceId, selectedClass]);

  const classSlides = useMemo(() => {
    if (!selectedClass) return [];
    if (Array.isArray(selectedClass.slides) && selectedClass.slides.length > 0) {
      return selectedClass.slides;
    }
    if (selectedClass.slide && selectedClass.slide.url) {
      return [selectedClass.slide];
    }
    return [];
  }, [selectedClass]);

  // Strict Authorization & Expiry Guard for all non-admin users
  if (isAccessBlocked) {
    return (
      <div id="class-access-denied-view" className="min-h-screen pb-24 transition-colors">
        <TopBar title={language === 'bn' ? 'অ্যাক্সেস অস্বীকৃত' : 'Access Denied'} showBack onBack={goBack} showSearch={false} />
        <main className="max-w-md mx-auto px-4 pt-12 text-center space-y-4">
          <AnimatedView className="space-y-4">
          <div className="w-16 h-16 rounded-3xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center mx-auto shadow-lg">
            <Clock className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-heading)]">
              {isAccessExpired
                ? (language === 'bn' ? 'কোর্স অ্যাক্সেসের মেয়াদ উত্তীর্ণ হয়েছে' : 'Course Access Has Expired')
                : (language === 'bn' ? 'এই ক্লাসে আপনার সক্রিয় অ্যাক্সেস নেই' : 'You do not have access to this class')}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {isAccessExpired
                ? (language === 'bn'
                    ? `অ্যাডমিন প্যানেল থেকে নির্ধারিত আপনার এই কোর্সের অ্যাক্সেসের মেয়াদ ${accessRecord?.expiresAt ? new Date(accessRecord.expiresAt).toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }) : ''} শেষ হয়ে গেছে। অনুগ্রহ করে মেয়াদ বৃদ্ধি বা রিনিউ করুন।`
                    : `Your access to this course expired on ${accessRecord?.expiresAt ? new Date(accessRecord.expiresAt).toLocaleDateString() : 'a previous date'}. Please contact admin or renew your access.`)
                : (language === 'bn'
                    ? 'ভিডিও বা লেকচার কনটেন্ট দেখতে অনুগ্রহ করে এই কোর্সে এনরোল করুন।'
                    : 'Please enroll in this course to view this lecture.')}
            </p>
          </div>
          <div className="pt-3 flex flex-col gap-2.5">
            <button
              onClick={() => {
                if (targetCourseId) setSelectedCourseId(targetCourseId);
                navigateTo('course_details');
              }}
              className="w-full py-3 rounded-2xl btn-nexora-primary text-white text-xs font-bold shadow-md cursor-pointer"
            >
              {language === 'bn' ? 'কোর্স বিবরণীতে ফিরে যান' : 'Back to Course Details'}
            </button>
            <button
              onClick={goBack}
              className="w-full py-3 rounded-2xl btn-nexora-secondary text-xs font-medium cursor-pointer"
            >
              {language === 'bn' ? 'আগের পেজে যান' : 'Go Back'}
            </button>
          </div>
          </AnimatedView>
        </main>
      </div>
    );
  }

  // Early return for live stream
  if (selectedLiveClass && !selectedClass) {
    const liveTitle = language === 'bn' ? selectedLiveClass.titleBn : selectedLiveClass.title;
    const courseTitle = language === 'bn' ? selectedLiveClass.courseTitleBn : selectedLiveClass.courseTitle;

    return (
      <div id="live-class-stream-view" className="min-h-screen pb-24 transition-colors">
        <TopBar title={liveTitle} showBack onBack={goBack} showSearch={false} />

        <main className="max-w-2xl mx-auto px-4 pt-3 space-y-4">
          <AnimatedView>
          <VideoPlayer
            sourceType={selectedLiveClass.sourceType}
            videoUrl={selectedLiveClass.streamUrl}
            sourceLabel={selectedLiveClass.sourceLabel}
            title={liveTitle}
          />
          </AnimatedView>

          <AnimatedView>
          <div className="p-5 rounded-3xl glass-panel shadow-md space-y-2.5">
            <div className="flex items-center gap-2">
              <span className="px-3 py-0.5 rounded-full bg-[var(--error-base)] text-white text-[11px] font-bold animate-pulse font-inter">
                ● LIVE
              </span>
              <span className="text-xs text-[var(--text-secondary)] font-normal">{courseTitle}</span>
            </div>
            <h1 className="text-base sm:text-lg font-bold text-[var(--text-heading)] leading-snug app-heading">
              {liveTitle}
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              ইন্সট্রাক্টর: <span className="font-semibold text-[var(--text-primary)]">{selectedLiveClass.instructorName}</span>
            </p>
          </div>
          </AnimatedView>
        </main>
      </div>
    );
  }

  // Early return for no class selected

  if (!selectedClass) {
    return (
      <div className="p-6 text-center">
        <p className="text-sm text-[var(--text-secondary)]">Class not selected.</p>
        <button
          onClick={goBack}
          className="mt-3 px-4 py-2 rounded-2xl btn-nexora-primary text-white text-xs font-semibold"
        >
          Go Back
        </button>
      </div>
    );
  }

  const getSlideIconComponent = (iconName?: string) => {
    switch (iconName) {
      case 'BookOpen': return BookOpen;
      case 'Presentation': return Presentation;
      case 'FileCode': return FileCode;
      case 'Sparkles': return Sparkles;
      case 'Folder': return Folder;
      case 'Link': return LinkIcon;
      case 'Globe': return Globe;
      case 'AlertCircle': return AlertCircle;
      case 'FileText':
      default:
        return FileText;
    }
  };

  const classTitle = language === 'bn' ? selectedClass.titleBn : selectedClass.title;
  const classDescription = language === 'bn' ? selectedClass.descriptionBn : selectedClass.description;
  const isCompleted = currentUser?.completedClassIds.includes(selectedClass.id);

  // Find previous and next class in course syllabus
  let allCourseClasses: { id: string; title: string; duration: number }[] = [];
  if (selectedCourse) {
    selectedCourse.subjects.forEach((s) => {
      s.classes.forEach((c) => {
        allCourseClasses.push({
          id: c.id,
          title: language === 'bn' ? c.titleBn : c.title,
          duration: c.durationMinutes,
        });
      });
    });
  }

  const currentIndex = allCourseClasses.findIndex((c) => c.id === selectedClass.id);
  const prevClass = currentIndex > 0 ? allCourseClasses[currentIndex - 1] : null;
  const nextClass = currentIndex >= 0 && currentIndex < allCourseClasses.length - 1 ? allCourseClasses[currentIndex + 1] : null;

  // Handle source selection
  const handleSelectSource = (src: ClassSource) => {
    if (src.type === 'external_link') {
      // Safe external resource launch without exposing raw URL text
      if (src.url) {
        openSafeExternalUrl(src.url);
      }
    } else {
      setActiveSourceId(src.id);
      showToast(t('switchSourceToast'), 'info');
    }
  };

  return (
    <div id="class-player-screen" className="min-h-screen pb-28 transition-colors">
      <TopBar title={classTitle} showBack onBack={goBack} showSearch={false} />

      <main className="max-w-2xl mx-auto px-4 pt-3 space-y-5">
        {/* Live Broadcast Status Banner */}
        {isLectureLive && (
          <AnimatedView glow="red" glowSecondary="rose" glowLevel={3}>
          <div
            id="lecture-live-session-banner"
            className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-red-600/15 via-rose-500/10 to-red-600/5 border border-red-500/30 flex items-center justify-between gap-3 shadow-xs"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="relative flex h-3 w-3 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-red-600"></span>
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-red-600 dark:text-red-400 uppercase tracking-wider font-inter flex items-center gap-1">
                    <span>● LIVE NOW</span>
                  </span>
                  <span className="text-[11px] font-semibold text-[var(--text-primary)] truncate">
                    {language === 'bn' ? 'সরাসরি ইন্টারঅ্যাক্টিভ লাইভ স্ট্রিম' : 'Interactive Live Stream'}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 truncate">
                  {language === 'bn'
                    ? 'এই লেকচারটি সরাসরি লাইভে পরিচালিত হচ্ছে। সম্পূর্ণ সুরক্ষিত নেক্সোরা প্লেয়ার।'
                    : 'This lecture is currently streaming live. Protected Nexora Player.'}
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full bg-red-600 text-white text-[11px] font-bold shrink-0 animate-pulse font-inter">
              LIVE
            </span>
          </div>
          </AnimatedView>
        )}

        {isLectureUpcoming && (
          <AnimatedView glow="amber" glowLevel={1}>
          <div
            id="lecture-upcoming-banner"
            className="p-3.5 sm:p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center gap-3 shadow-xs"
          >
            <Clock className="w-4 h-4 text-amber-500 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-amber-600 dark:text-amber-400 font-inter">
                  ⏳ UPCOMING LIVE
                </span>
                {selectedClass.liveScheduledAt && (
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    ({selectedClass.liveScheduledAt})
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {language === 'bn'
                  ? 'এই লেকচারটি লাইভ সম্প্রচার করা হবে। নির্ধারিত সময়ে লাইভ শুরু হলে প্লেয়ারে স্বয়ংক্রিয়ভাবে স্ট্রিম চালু হবে।'
                  : 'This lecture will be broadcast live. Stream will start automatically in this player when live.'}
              </p>
            </div>
          </div>
          </AnimatedView>
        )}

        {/* Video Player Component (HD Player) */}
        <AnimatedView>
        {!currentSource.url?.trim() ? (
          <div className="aspect-video w-full rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col items-center justify-center p-6 text-center space-y-2">
            <PlayCircle className="w-10 h-10 text-[var(--text-muted)]" />
            <p className="text-sm font-bold text-[var(--text-heading)]">
              {language === 'bn'
                ? 'এই কোর্সের জন্য ক্লাস ভিডিও এখনো আপলোড করা হয়নি'
                : 'Class video not uploaded yet for this course'}
            </p>
            <p className="text-xs text-[var(--text-secondary)] max-w-sm">
              {language === 'bn'
                ? 'নিচে যুক্ত স্লাইড, পিডিএফ বা রিসোর্স থাকলে সেগুলো দেখতে পারবেন।'
                : 'Any attached slides, PDFs, or study resources remain available below.'}
            </p>
          </div>
        ) : (
          <VideoPlayer
            sourceType={currentSource.type}
            videoUrl={currentSource.url}
            sourceLabel={language === 'bn' ? (currentSource.nameBn || currentSource.name) : currentSource.name}
            title={classTitle}
            onPlayingStateChange={setIsVideoPlaying}
            onEnded={() => {
              if (!isCompleted) toggleCompleteClass(selectedClass.id, selectedCourse?.id, selectedClass.chapterId);
            }}
          />
        )}
        </AnimatedView>

        {/* Class Overview Header */}
        <AnimatedView glow="brand" glowLevel={1}>
        <div className="p-5 sm:p-6 rounded-3xl glass-panel shadow-md space-y-3">
          <h1 className="nx-h2 app-heading">
            {classTitle}
          </h1>

          <p className="nx-body text-[var(--text-secondary)] bengali-desc">
            {classDescription}
          </p>

          <div className="pt-2 flex flex-wrap items-center gap-3 nx-meta text-[var(--text-secondary)] font-normal border-t border-[var(--border-color)]">
            <SourceBadge sourceType={currentSource.type} sourceLabel={language === 'bn' ? currentSource.nameBn : currentSource.name} size="sm" />
          </div>
        </div>
        </AnimatedView>

        {/* Sources (উৎসসমূহ) Section */}
        <AnimatedView glow="brand" glowLevel={1}>
        <div id="class-sources-section" className="p-5 sm:p-6 rounded-3xl glass-panel shadow-md space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <PlayCircle className="w-4 h-4 text-[var(--brand-primary)]" />
              <h2 className="nx-h3">
                {t('sourcesTitle')}
              </h2>
            </div>
            <span className="text-[11px] font-medium text-[var(--text-secondary)] px-2.5 py-0.5 rounded-xl glass-pill">
              <span className="font-inter font-semibold">{classSources.length}</span> {language === 'bn' ? 'টি উৎস' : 'sources'}
            </span>
          </div>

          {/* List of clean source cards */}
          <div className="space-y-2">
            {classSources.map((source, sIdx) => {
              const isSourceActive = source.id === activeSourceId;
              const sourceTitle = (language === 'bn' ? (source.nameBn || source.name) : (source.name || source.nameBn)) || (language === 'bn' ? `উৎস ${sIdx + 1}` : `Source ${sIdx + 1}`);
              const isExternal = source.type === 'external_link';

              return (
                <div
                  key={source.id}
                  id={`source-card-${source.id}`}
                  onClick={() => handleSelectSource(source)}
                  className={`p-3.5 sm:p-4 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 group ${
                    isSourceActive && !isExternal
                      ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] shadow-sm'
                      : 'bg-[var(--surface-primary)] border-[var(--border-color)] hover:border-[var(--brand-primary)]/50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 transition-colors ${
                        isSourceActive && !isExternal
                          ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] shadow-2xs'
                          : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)] group-hover:text-[var(--brand-primary)]'
                      }`}
                    >
                      {isExternal ? (
                        <ExternalLink className="w-4 h-4" />
                      ) : (
                        <PlayCircle className="w-4 h-4" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)] truncate leading-snug">
                          {sourceTitle}
                        </h4>
                        {isSourceActive && !isExternal && (
                          <span className="px-2 py-0.5 rounded-md bg-[var(--brand-primary)] text-[var(--brand-on-primary)] text-[10px] font-bold tracking-tight">
                            {t('activeSourceBadge')}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <SourceBadge sourceType={source.type} sourceLabel={sourceTitle} sourceIndex={sIdx + 1} size="sm" />
                      </div>
                    </div>
                  </div>

                  {/* Clean Action Button */}
                  <button
                    type="button"
                    className={`px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-xl text-[10px] sm:text-xs font-semibold flex items-center gap-1 flex-shrink-0 transition-all cursor-pointer button-text ${
                      isSourceActive && !isExternal
                        ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)] shadow-2xs'
                        : 'glass-pill text-[var(--text-primary)] hover:bg-[var(--brand-soft)] hover:text-[var(--brand-primary)]'
                    }`}
                  >
                    {isExternal ? (
                      <>
                        <span>{t('openResource')}</span>
                        <ExternalLink className="w-3 h-3" />
                      </>
                    ) : isSourceActive ? (
                      <>
                        <span>{t('activeSourceBadge')}</span>
                        <PlayCircle className="w-3 h-3 fill-current" />
                      </>
                    ) : (
                      <>
                        <span>{t('watchSource')}</span>
                        <PlayCircle className="w-3 h-3" />
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
        </AnimatedView>

        {/* Slide (লেকচার স্লাইড) Section */}
        <AnimatedView glow="brand" glowLevel={1}>
        <div id="class-slide-section" className="p-5 sm:p-6 rounded-3xl glass-panel shadow-md space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[var(--brand-primary)]" />
              <h2 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)]">
                {t('slideTitle')}
              </h2>
            </div>
            {classSlides.length > 0 && (
              <span className="text-[11px] font-medium text-[var(--text-secondary)] px-2.5 py-0.5 rounded-xl glass-pill">
                {classSlides.length} {language === 'bn' ? 'টি স্লাইড / শিট' : 'Items'}
              </span>
            )}
          </div>

          {classSlides.length > 0 ? (
            <div className="space-y-2.5">
              {classSlides.map((slide, sIdx) => {
                const SlideIcon = getSlideIconComponent(slide.icon);
                return (
                  <div
                    key={slide.id || sIdx}
                    onClick={() => openSlideViewer(slide, selectedClass)}
                    className="p-4 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] hover:border-[var(--brand-primary)]/50 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3 group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform">
                        <SlideIcon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)] truncate leading-snug group-hover:text-[var(--brand-primary)] transition-colors">
                          {language === 'bn' ? (slide.titleBn || slide.title) : slide.title}
                        </h4>
                        {slide.description && (
                          <p className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                            {slide.description}
                          </p>
                        )}
                        <div className="flex items-center gap-2 mt-1">
                          <SourceBadge sourceType={slide.sourceType || 'google_docs'} sourceLabel={slide.sourceLabel} size="sm" />
                          {currentUser?.completedSlideIds.includes(slide.id) && (
                            <span className="text-[11px] text-[var(--success-base)] font-medium flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>{language === 'bn' ? 'পড়া হয়েছে' : 'Read'}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Prominent Open Slide Button */}
                    <button
                      type="button"
                      id={`open-slide-btn-${sIdx}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openSlideViewer(slide, selectedClass);
                      }}
                      className="px-4 py-2 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center justify-center gap-1.5 self-start sm:self-auto flex-shrink-0 shadow-sm cursor-pointer button-text"
                    >
                      <SlideIcon className="w-3.5 h-3.5" />
                      <span>{t('openSlide')}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] text-center text-xs text-[var(--text-muted)]">
              {t('noSlideForClass')}
            </div>
          )}
        </div>
        </AnimatedView>

        {/* PDF Files & Lecture Notes Section */}
        {Array.isArray(selectedClass.pdfFiles) && selectedClass.pdfFiles.length > 0 && (
          <AnimatedView glow="red" glowLevel={1}>
            <div id="class-pdf-section" className="p-5 sm:p-6 rounded-3xl glass-panel shadow-md space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-red-600" />
                  <h2 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)]">
                    {language === 'bn' ? 'লেকচার শিট ও পিডিএফ নোটস' : 'Lecture Sheets & PDF Notes'}
                  </h2>
                </div>
                <span className="text-[11px] font-medium text-[var(--text-secondary)] px-2.5 py-0.5 rounded-xl glass-pill">
                  <span className="font-inter font-semibold">{selectedClass.pdfFiles.length}</span> {language === 'bn' ? 'টি ফাইল' : 'files'}
                </span>
              </div>

              <div className="space-y-2">
                {selectedClass.pdfFiles.map((pdf, pIdx) => (
                  <a
                    key={pdf.id || pIdx}
                    href={pdf.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-3.5 sm:p-4 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] hover:border-red-500/50 transition-all flex items-center justify-between gap-3 group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-red-500/10 text-red-600 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                        <FileText className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)] truncate group-hover:text-red-600 transition-colors">
                          {pdf.name}
                        </h4>
                        <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                          {language === 'bn' ? 'পিডিএফ ডকুমেন্ট খুলুন' : 'Open PDF Document'}
                        </p>
                      </div>
                    </div>
                    <span className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-red-600 text-white flex items-center gap-1 shrink-0 shadow-2xs">
                      <span>{language === 'bn' ? 'দেখুন' : 'View'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </span>
                  </a>
                ))}
              </div>
            </div>
          </AnimatedView>
        )}

        {/* Additional Learning Resources Section */}
        {Array.isArray(selectedClass.resources) && selectedClass.resources.length > 0 && (
          <AnimatedView glow="brand" glowLevel={1}>
            <div id="class-resources-section" className="p-5 sm:p-6 rounded-3xl glass-panel shadow-md space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <LinkIcon className="w-4 h-4 text-[var(--brand-primary)]" />
                  <h2 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)]">
                    {language === 'bn' ? 'সহায়ক রিসোর্স ও লিংক' : 'Learning Resources & Links'}
                  </h2>
                </div>
                <span className="text-[11px] font-medium text-[var(--text-secondary)] px-2.5 py-0.5 rounded-xl glass-pill">
                  <span className="font-inter font-semibold">{selectedClass.resources.length}</span> {language === 'bn' ? 'টি লিংক' : 'links'}
                </span>
              </div>

              <div className="space-y-2">
                {selectedClass.resources.map((res, rIdx) => (
                  <a
                    key={res.id || rIdx}
                    href={res.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-3.5 sm:p-4 rounded-2xl bg-[var(--surface-primary)] border border-[var(--border-color)] hover:border-[var(--brand-primary)]/50 transition-all flex items-center justify-between gap-3 group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                        <LinkIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)] truncate group-hover:text-[var(--brand-primary)] transition-colors">
                          {res.name}
                        </h4>
                        <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                          {language === 'bn' ? 'বাইরের লিংকে যান' : 'External Resource'}
                        </p>
                      </div>
                    </div>
                    <span className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] flex items-center gap-1 shrink-0 shadow-2xs">
                      <span>{language === 'bn' ? 'খুলুন' : 'Open'}</span>
                      <ExternalLink className="w-3 h-3" />
                    </span>
                  </a>
                ))}
              </div>
            </div>
          </AnimatedView>
        )}

        {/* Action Bar: Complete Button + Prev/Next Controls */}
        <AnimatedView>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-4 rounded-3xl glass-panel shadow-md">
          <button
            id="toggle-complete-class-btn"
            onClick={() => toggleCompleteClass(selectedClass.id, selectedCourse?.id, selectedClass.chapterId)}
            data-glow={isCompleted ? 'emerald' : 'brand'}
            data-glow-level={2}
            className={`px-4 py-2.5 rounded-2xl font-semibold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer button-text glow-control ${
              isCompleted
                ? 'bg-[var(--success-base)] text-white'
                : 'btn-nexora-primary'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{isCompleted ? t('markedCompleted') : t('markCompleted')}</span>
          </button>

          <div className="flex items-center justify-between sm:justify-end gap-2">
            <button
              id="prev-class-btn"
              disabled={!prevClass}
              onClick={() => prevClass && openClassPlayer(prevClass.id, selectedCourse?.id)}
              className="flex-1 sm:flex-initial px-3.5 py-2.5 rounded-2xl glass-pill disabled:opacity-40 text-[var(--text-secondary)] font-semibold text-xs flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer button-text"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>{t('prevClass')}</span>
            </button>

            <button
              id="next-class-btn"
              disabled={!nextClass}
              onClick={() => nextClass && openClassPlayer(nextClass.id, selectedCourse?.id)}
              className="flex-1 sm:flex-initial px-3.5 py-2.5 rounded-2xl glass-pill disabled:opacity-40 text-[var(--text-secondary)] font-semibold text-xs flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer button-text"
            >
              <span>{t('nextClass')}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
        </AnimatedView>
      </main>
    </div>
  );
};
