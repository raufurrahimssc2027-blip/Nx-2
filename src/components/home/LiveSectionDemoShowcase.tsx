import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Video } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { ClassItem, ClassSource, Course, SourceType } from '../../types';
import {
  detectAndNormalizeVideoSource,
  NormalizedVideoSource,
  parseYouTubeUrl,
} from '../../lib/mediaUtils';

interface DemoPlaylistItem {
  id: string;
  courseId: string;
  courseTitle: string;
  courseTitleBn: string;
  courseThumbnail?: string;
  chapterTitle?: string;
  chapterTitleBn?: string;
  lectureTitle: string;
  lectureTitleBn: string;
  durationSeconds?: number | null;
  sources: NormalizedVideoSource[];
}

interface FloatingReactionSpec {
  id: string;
  emoji: string;
  side: 'left' | 'right';
  offsetPx: number;
  bottomPx: number;
  sizeClass: string;
  durationSec: number;
  delaySec: number;
  variant: 'a' | 'b';
}

const FLOATING_REACTIONS: readonly FloatingReactionSpec[] = [
  { id: 'r1', emoji: '❤️', side: 'right', offsetPx: 12, bottomPx: 14, sizeClass: 'text-base sm:text-lg', durationSec: 4.4, delaySec: 0.0, variant: 'a' },
  { id: 'r2', emoji: '🔥', side: 'right', offsetPx: 26, bottomPx: 12, sizeClass: 'text-sm sm:text-base', durationSec: 5.1, delaySec: 1.4, variant: 'b' },
  { id: 'r3', emoji: '👍', side: 'left', offsetPx: 12, bottomPx: 14, sizeClass: 'text-sm sm:text-base', durationSec: 4.8, delaySec: 0.7, variant: 'b' },
  { id: 'r4', emoji: '😍', side: 'right', offsetPx: 16, bottomPx: 16, sizeClass: 'text-[15px] sm:text-base', durationSec: 5.4, delaySec: 2.7, variant: 'a' },
  { id: 'r5', emoji: '👏', side: 'left', offsetPx: 24, bottomPx: 12, sizeClass: 'text-sm sm:text-[15px]', durationSec: 5.0, delaySec: 2.2, variant: 'a' },
  { id: 'r6', emoji: '❤️', side: 'left', offsetPx: 14, bottomPx: 16, sizeClass: 'text-xs sm:text-sm', durationSec: 4.6, delaySec: 3.5, variant: 'b' },
];

// Shared lightweight YouTube IFrame API loader (safe when VideoPlayer isn't mounted yet)
let liveShowcaseYtScriptLoaded = false;
let liveShowcaseYtWaiters: Array<(yt: any) => void> = [];

function ensureYouTubeIframeApi(): Promise<any> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }

  return new Promise((resolve) => {
    liveShowcaseYtWaiters.push(resolve);

    const flush = () => {
      if (window.YT && window.YT.Player) {
        const list = [...liveShowcaseYtWaiters];
        liveShowcaseYtWaiters = [];
        list.forEach((cb) => cb(window.YT));
        return true;
      }
      return false;
    };

    if (!liveShowcaseYtScriptLoaded) {
      liveShowcaseYtScriptLoaded = true;
      if (!document.getElementById('yt-iframe-api-script')) {
        const tag = document.createElement('script');
        tag.id = 'yt-iframe-api-script';
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }

      const prevReady = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof prevReady === 'function') {
          try {
            prevReady();
          } catch {
            // ignore external listener failure
          }
        }
        flush();
      };

      const poll = window.setInterval(() => {
        if (flush()) {
          window.clearInterval(poll);
        }
      }, 120);

      window.setTimeout(() => {
        window.clearInterval(poll);
        flush();
        if (liveShowcaseYtWaiters.length > 0) {
          const remaining = [...liveShowcaseYtWaiters];
          liveShowcaseYtWaiters = [];
          remaining.forEach((cb) => cb(null));
        }
      }, 9000);
    }
  });
}

function isValidShowcaseUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length < 4) return false;
  if (/^(javascript|data:text|vbscript):/i.test(trimmed)) return false;

  // Reject known placeholder stream tokens such as youtube.com/watch?v=live_stream
  if (/youtube\.com\/watch\?v=live_stream$/i.test(trimmed)) return false;

  // If it's a YouTube URL, validate that an actual 11-char videoId exists
  if (/youtube\.com|youtu\.be/i.test(trimmed)) {
    return Boolean(parseYouTubeUrl(trimmed)?.videoId);
  }

  return (
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:video')
  );
}

function buildShowcaseHostedUrl(
  source: Extract<NormalizedVideoSource, { kind: 'hosted_player' }>,
  durationSeconds?: number | null
): string {
  try {
    const parsed = new URL(source.playerUrl);
    const midpointSec =
      durationSeconds && Number.isFinite(durationSeconds) && durationSeconds > 8
        ? Math.floor(durationSeconds * 0.5)
        : 0;

    if (source.provider === 'vidinfra') {
      parsed.searchParams.set('autoplay', 'true');
      parsed.searchParams.set('muted', 'true');
      parsed.searchParams.set('controls', 'false');
      parsed.searchParams.set('loop', 'false');
      if (midpointSec > 0) {
        parsed.searchParams.set('t', String(midpointSec));
        parsed.searchParams.set('start', String(midpointSec));
      }
    } else if (source.provider === 'mediadelivery') {
      parsed.searchParams.set('autoplay', 'true');
      parsed.searchParams.set('muted', 'true');
      parsed.searchParams.set('controls', 'false');
      parsed.searchParams.set('preload', 'true');
      if (midpointSec > 0) {
        parsed.searchParams.set('t', String(midpointSec));
      }
    } else if (source.provider === 'vimeo') {
      parsed.searchParams.set('autoplay', '1');
      parsed.searchParams.set('muted', '1');
      parsed.searchParams.set('controls', '0');
      parsed.searchParams.set('background', '1');
      parsed.searchParams.set('playsinline', '1');
      if (midpointSec > 0) {
        parsed.hash = `t=${midpointSec}s`;
      }
    } else {
      parsed.searchParams.set('autoplay', '1');
      parsed.searchParams.set('muted', '1');
      parsed.searchParams.set('mute', '1');
      parsed.searchParams.set('controls', '0');
      if (midpointSec > 0) {
        parsed.searchParams.set('start', String(midpointSec));
      }
    }
    return parsed.toString();
  } catch {
    return source.playerUrl;
  }
}

function extractLectureNormalizedSources(lecture: ClassItem): NormalizedVideoSource[] {
  const candidates: Array<{ url: string; sourceType?: SourceType | string }> = [];
  const seenUrls = new Set<string>();

  const pushCandidate = (rawUrl?: string | null, sourceType?: SourceType | string) => {
    const clean = (rawUrl || '').trim();
    if (!clean || seenUrls.has(clean) || !isValidShowcaseUrl(clean)) return;
    seenUrls.add(clean);
    candidates.push({ url: clean, sourceType });
  };

  pushCandidate(lecture.videoUrl, lecture.sourceType);
  if (Array.isArray(lecture.sources)) {
    for (const src of lecture.sources as ClassSource[]) {
      pushCandidate(src?.url, src?.type);
    }
  }

  const normalized: NormalizedVideoSource[] = [];
  for (const item of candidates) {
    const norm = detectAndNormalizeVideoSource(item.url, item.sourceType);
    // Google Drive preview embeds cannot guarantee silent muted autoplay without user touch
    if (norm.kind === 'google_drive' || norm.kind === 'iframe') continue;
    normalized.push(norm);
  }

  // Prefer native direct HTML5/HLS videos first, then YouTube, then hosted players
  const priorityRank = (kind: NormalizedVideoSource['kind']) => {
    if (kind === 'direct') return 0;
    if (kind === 'youtube') return 1;
    return 2;
  };
  normalized.sort((a, b) => priorityRank(a.kind) - priorityRank(b.kind));

  return normalized;
}

function collectDemoLectures(courses: Course[]): DemoPlaylistItem[] {
  const items: DemoPlaylistItem[] = [];
  const seenLectureKeys = new Set<string>();

  for (const course of courses) {
    if (!course || (course.status as string) === 'archived') continue;
    const isCourseDemo = Boolean(course.isDemo);

    for (const subject of course.subjects || []) {
      for (const chapter of subject.chapters || []) {
        const isChapterDemo = Boolean(chapter.isDemo || isCourseDemo);
        const lectures = chapter.lectures || chapter.classes || [];
        for (const lec of lectures) {
          if (!lec || !Boolean(lec.isDemo || isChapterDemo)) continue;
          const uniqueId = `${course.id}:${lec.id}`;
          if (seenLectureKeys.has(uniqueId)) continue;

          const sources = extractLectureNormalizedSources(lec);
          if (sources.length === 0) continue;

          seenLectureKeys.add(uniqueId);
          items.push({
            id: uniqueId,
            courseId: course.id,
            courseTitle: course.title || '',
            courseTitleBn: course.titleBn || course.title || '',
            courseThumbnail: course.thumbnail,
            chapterTitle: chapter.title || '',
            chapterTitleBn: chapter.titleBn || chapter.title || '',
            lectureTitle: lec.title || '',
            lectureTitleBn: lec.titleBn || lec.title || '',
            durationSeconds: lec.durationSeconds ?? (lec.durationMinutes ? lec.durationMinutes * 60 : null),
            sources,
          });
        }
      }

      // Direct classes inside subject (backwards compatibility)
      for (const cls of subject.classes || []) {
        if (!cls || !Boolean(cls.isDemo || isCourseDemo)) continue;
        const uniqueId = `${course.id}:${cls.id}`;
        if (seenLectureKeys.has(uniqueId)) continue;

        const sources = extractLectureNormalizedSources(cls);
        if (sources.length === 0) continue;

        seenLectureKeys.add(uniqueId);
        items.push({
          id: uniqueId,
          courseId: course.id,
          courseTitle: course.title || '',
          courseTitleBn: course.titleBn || course.title || '',
          courseThumbnail: course.thumbnail,
          chapterTitle: subject.title || '',
          chapterTitleBn: subject.titleBn || subject.title || '',
          lectureTitle: cls.title || '',
          lectureTitleBn: cls.titleBn || cls.title || '',
          durationSeconds: cls.durationSeconds ?? (cls.durationMinutes ? cls.durationMinutes * 60 : null),
          sources,
        });
      }
    }
  }

  return items;
}

export const LiveSectionDemoShowcase: React.FC = React.memo(() => {
  const { courses } = useApp();
  const { language } = useLanguage();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const ytMountRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<any>(null);
  const hasSeekedInitialMidpointRef = useRef<boolean>(false);

  const demoPlaylist = useMemo(() => collectDemoLectures(courses), [courses]);

  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [sourceIndex, setSourceIndex] = useState<number>(0);
  const [failedItemIds, setFailedItemIds] = useState<Record<string, true>>({});
  const [isInViewport, setIsInViewport] = useState<boolean>(false);
  const [hasActivatedMedia, setHasActivatedMedia] = useState<boolean>(false);
  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  const [isPlayingVisual, setIsPlayingVisual] = useState<boolean>(false);
  const [videoAspectRatio, setVideoAspectRatio] = useState<string>('16 / 9');
  const [isTransitioning, setIsTransitioning] = useState<boolean>(false);

  // Filter out demo lectures whose every source failed cleanly
  const playablePlaylist = useMemo(
    () => demoPlaylist.filter((item) => !failedItemIds[item.id]),
    [demoPlaylist, failedItemIds]
  );

  // Keep activeIndex bounded whenever playlist updates
  const safeIndex = playablePlaylist.length > 0 ? activeIndex % playablePlaylist.length : 0;
  const activeItem = playablePlaylist[safeIndex] || null;
  const activeSource = activeItem ? activeItem.sources[sourceIndex] || activeItem.sources[0] : null;
  const shouldPlay = hasActivatedMedia && isInViewport && isPageVisible && Boolean(activeSource);

  const shouldPlayRef = useRef(shouldPlay);
  shouldPlayRef.current = shouldPlay;
  const aspectNumericRef = useRef<number>(16 / 9);

  const advanceToNextVideo = useCallback(() => {
    if (playablePlaylist.length <= 1) {
      // Single video continuous loop starting from the midpoint
      const v = videoRef.current;
      if (v) {
        try {
          const midSec = Number.isFinite(v.duration) && v.duration > 4 ? Math.floor(v.duration * 0.5) : 0;
          v.currentTime = midSec;
          v.muted = true;
          v.volume = 0;
          if (shouldPlayRef.current) {
            void v.play().catch(() => {});
          }
        } catch {
          // ignore
        }
      }
      const yt = ytPlayerRef.current;
      if (yt && typeof yt.seekTo === 'function') {
        try {
          const dur = typeof yt.getDuration === 'function' ? yt.getDuration() : 0;
          const midSec = dur > 4 ? Math.floor(dur * 0.5) : 0;
          yt.mute();
          yt.seekTo(midSec, true);
          if (shouldPlayRef.current) {
            yt.playVideo();
          }
        } catch {
          // ignore
        }
      }
      return;
    }

    setIsTransitioning(true);
    setIsPlayingVisual(false);
    setSourceIndex(0);
    setActiveIndex((prev) => (prev + 1) % playablePlaylist.length);
  }, [playablePlaylist.length]);

  const handleSourceFailure = useCallback(() => {
    if (!activeItem) return;
    if (sourceIndex + 1 < activeItem.sources.length) {
      setSourceIndex((prev) => prev + 1);
      return;
    }
    setIsPlayingVisual(false);
    setFailedItemIds((prev) => ({ ...prev, [activeItem.id]: true }));
    setSourceIndex(0);
  }, [activeItem, sourceIndex]);

  // Clear transition flag gently once new slide mounts
  useEffect(() => {
    if (!isTransitioning) return;
    const id = window.setTimeout(() => setIsTransitioning(false), 260);
    return () => window.clearTimeout(id);
  }, [isTransitioning]);

  // Viewport visibility observer (debounces activation so fast scroll flings never boot video decoders; pauses immediately on exit)
  useEffect(() => {
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setIsInViewport(true);
      setHasActivatedMedia(true);
      return;
    }

    let activateTimer: number | null = null;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        const visible = entry.isIntersecting && entry.intersectionRatio >= 0.15;
        if (visible) {
          if (activateTimer !== null) window.clearTimeout(activateTimer);
          activateTimer = window.setTimeout(() => {
            activateTimer = null;
            setIsInViewport(true);
            setHasActivatedMedia(true);
          }, 180);
        } else {
          if (activateTimer !== null) {
            window.clearTimeout(activateTimer);
            activateTimer = null;
          }
          setIsInViewport(false);
        }
      },
      {
        threshold: [0, 0.15, 0.35],
        rootMargin: '0px',
      }
    );

    observer.observe(node);
    return () => {
      if (activateTimer !== null) window.clearTimeout(activateTimer);
      observer.disconnect();
    };
  }, []);

  // Page visibility listener (background/foreground transitions on Android & desktop)
  useEffect(() => {
    const onVisibility = () => {
      setIsPageVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Reset midpoint seek flag cleanly when switching demo videos
  useEffect(() => {
    hasSeekedInitialMidpointRef.current = false;
    setIsPlayingVisual(false);
  }, [activeItem?.id, activeSource?.rawUrl]);

  // Direct HTML5 Video / HLS Stream management (deferred until settled in viewport; only active video mounted)
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!hasActivatedMedia || !videoEl || !activeSource || activeSource.kind !== 'direct') {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const enforceMuted = () => {
      videoEl.defaultMuted = true;
      videoEl.muted = true;
      videoEl.volume = 0;
    };
    enforceMuted();

    const tryAutoplay = () => {
      if (cancelled || !shouldPlayRef.current) return;
      enforceMuted();
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Graceful fallback if browser blocks autoplay: keep preview frame clean without error UI
        });
      }
    };

    if (activeSource.isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 18,
        backBufferLength: 12,
      });
      hlsRef.current = hls;
      hls.loadSource(activeSource.streamUrl);
      hls.attachMedia(videoEl);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!cancelled) tryAutoplay();
      });

      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (cancelled || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR || data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.destroy();
          hlsRef.current = null;
          handleSourceFailure();
        } else {
          hls.destroy();
          hlsRef.current = null;
          handleSourceFailure();
        }
      });
    } else {
      videoEl.src = activeSource.streamUrl;
      videoEl.load();
      tryAutoplay();
    }

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      try {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      } catch {
        // ignore cleanup failure
      }
    };
  }, [hasActivatedMedia, activeSource, handleSourceFailure]);

  // Pause / resume direct video cleanly as viewport visibility changes
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl || !activeSource || activeSource.kind !== 'direct') return;

    videoEl.defaultMuted = true;
    videoEl.muted = true;
    videoEl.volume = 0;

    if (shouldPlay) {
      const p = videoEl.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } else {
      videoEl.pause();
    }
  }, [shouldPlay, activeSource]);

  // YouTube Demo Video management (deferred until viewport settles, silent, non-interactive, auto-next)
  useEffect(() => {
    if (!hasActivatedMedia || !activeSource || activeSource.kind !== 'youtube') {
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
      return;
    }

    let cancelled = false;

    const mountYouTube = async () => {
      const YT = await ensureYouTubeIframeApi();
      if (cancelled || !YT || !YT.Player || !ytMountRef.current) {
        if (!cancelled) handleSourceFailure();
        return;
      }

      ytMountRef.current.innerHTML = '';
      const iframe = document.createElement('iframe');
      iframe.id = `nexora-live-demo-yt-${Date.now()}`;
      iframe.style.width = '100%';
      iframe.style.height = '100%';
      iframe.style.border = '0';
      iframe.style.pointerEvents = 'none';
      iframe.tabIndex = -1;
      iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');

      const initialEstimatedMidSec =
        activeItem?.durationSeconds && Number.isFinite(activeItem.durationSeconds) && activeItem.durationSeconds > 8
          ? Math.floor(activeItem.durationSeconds * 0.5)
          : 0;

      const ytUrl = new URL(`https://www.youtube-nocookie.com/embed/${activeSource.videoId}`);
      ytUrl.searchParams.set('enablejsapi', '1');
      ytUrl.searchParams.set('autoplay', shouldPlayRef.current ? '1' : '0');
      ytUrl.searchParams.set('mute', '1');
      ytUrl.searchParams.set('controls', '0');
      ytUrl.searchParams.set('disablekb', '1');
      ytUrl.searchParams.set('fs', '0');
      ytUrl.searchParams.set('iv_load_policy', '3');
      ytUrl.searchParams.set('modestbranding', '1');
      ytUrl.searchParams.set('rel', '0');
      ytUrl.searchParams.set('playsinline', '1');
      if (initialEstimatedMidSec > 0) {
        ytUrl.searchParams.set('start', String(initialEstimatedMidSec));
      } else if (activeSource.startTime) {
        ytUrl.searchParams.set('start', activeSource.startTime);
      }
      if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
        ytUrl.searchParams.set('origin', window.location.origin);
      }

      iframe.src = ytUrl.toString();
      ytMountRef.current.appendChild(iframe);

      const seekToMidpointIfReady = (targetPlayer: any) => {
        if (hasSeekedInitialMidpointRef.current || !targetPlayer) return;
        try {
          const exactDur = typeof targetPlayer.getDuration === 'function' ? targetPlayer.getDuration() : 0;
          if (exactDur > 4) {
            hasSeekedInitialMidpointRef.current = true;
            const midSec = Math.floor(exactDur * 0.5);
            const cur = typeof targetPlayer.getCurrentTime === 'function' ? targetPlayer.getCurrentTime() : 0;
            if (Math.abs(cur - midSec) > 3 && typeof targetPlayer.seekTo === 'function') {
              targetPlayer.seekTo(midSec, true);
            }
          }
        } catch {
          // ignore if duration not ready yet
        }
      };

      const player = new YT.Player(iframe, {
        events: {
          onReady: (ev: any) => {
            if (cancelled) return;
            ytPlayerRef.current = ev.target;
            try {
              ev.target.mute();
              seekToMidpointIfReady(ev.target);
              if (shouldPlayRef.current) {
                ev.target.playVideo();
              } else {
                ev.target.pauseVideo();
              }
            } catch {
              // ignore
            }
          },
          onStateChange: (ev: any) => {
            if (cancelled) return;
            try {
              ev.target.mute();
            } catch {
              // ignore
            }
            if (ev.data === 1) {
              seekToMidpointIfReady(ev.target);
              setIsPlayingVisual(true);
            } else if (ev.data === 0) {
              advanceToNextVideo();
            }
          },
          onError: () => {
            if (!cancelled) {
              handleSourceFailure();
            }
          },
        },
      });

      ytPlayerRef.current = player;
    };

    void mountYouTube();

    return () => {
      cancelled = true;
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
      if (ytMountRef.current) {
        ytMountRef.current.innerHTML = '';
      }
    };
  }, [hasActivatedMedia, activeSource, activeItem?.durationSeconds, advanceToNextVideo, handleSourceFailure]);

  // Pause / resume YouTube demo player cleanly on viewport visibility change
  useEffect(() => {
    const yt = ytPlayerRef.current;
    if (!yt || !activeSource || activeSource.kind !== 'youtube') return;
    try {
      if (typeof yt.mute === 'function') yt.mute();
      if (shouldPlay && typeof yt.playVideo === 'function') {
        yt.playVideo();
      } else if (!shouldPlay && typeof yt.pauseVideo === 'function') {
        yt.pauseVideo();
      }
    } catch {
      // player might still be initializing
    }
  }, [shouldPlay, activeSource]);

  // Auto-rotate fallback timer for hosted iframe players (which may not fire HTMLMediaElement ended events)
  useEffect(() => {
    if (!shouldPlay || !activeSource || activeSource.kind !== 'hosted_player' || playablePlaylist.length <= 1) {
      return;
    }
    const rawDurationMs = activeItem?.durationSeconds ? activeItem.durationSeconds * 1000 : 38_000;
    const clampedMs = Math.min(Math.max(rawDurationMs, 18_000), 60_000);
    const timer = window.setTimeout(() => {
      advanceToNextVideo();
    }, clampedMs);
    return () => window.clearTimeout(timer);
  }, [shouldPlay, activeSource, activeItem?.durationSeconds, playablePlaylist.length, advanceToNextVideo]);

  return (
    <div
      ref={containerRef}
      id="nexora-live-showcase-section"
      className="rounded-3xl glass-panel border border-[var(--border-color)] overflow-hidden p-4 sm:p-5 shadow-sm space-y-3.5 select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Clean Glass Video Showcase Stage */}
      <div className="nexora-live-stage relative rounded-2xl p-2 sm:p-2.5 border border-[var(--border-subtle)] overflow-hidden">
        {/* Video Frame Container (Completely non-interactive, preserves native aspect ratio) */}
        {activeItem && activeSource ? (
          <div
            className="nexora-live-video-frame relative w-full rounded-xl overflow-hidden bg-[#091834] dark:bg-[#07142B] border border-blue-500/15 dark:border-white/12 flex items-center justify-center"
            style={{
              aspectRatio: videoAspectRatio,
              touchAction: 'pan-y',
            }}
          >
            {/* Ambient blurred poster backdrop when autoplay waits */}
            {activeItem.courseThumbnail && !isPlayingVisual && (
              <img
                src={activeItem.courseThumbnail}
                alt="Live demo lecture preview"
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover opacity-35 pointer-events-none select-none"
              />
            )}

            {/* Direct HTML5 Video / HLS Stream (starts from midpoint) */}
            {activeSource.kind === 'direct' && (
              <video
                key={`${activeItem.id}:${activeSource.rawUrl}`}
                ref={videoRef}
                muted
                autoPlay
                playsInline
                controls={false}
                preload="metadata"
                disablePictureInPicture
                disableRemotePlayback
                controlsList="nodownload nofullscreen noremoteplayback"
                aria-hidden="true"
                tabIndex={-1}
                onLoadedMetadata={(e) => {
                  const vid = e.currentTarget;
                  vid.defaultMuted = true;
                  vid.muted = true;
                  vid.volume = 0;
                  if (vid.videoWidth > 0 && vid.videoHeight > 0) {
                    const ratio = vid.videoWidth / vid.videoHeight;
                    const clampedRatio = Math.min(Math.max(ratio, 0.78), 2.25);
                    if (Math.abs(clampedRatio - aspectNumericRef.current) > 0.06) {
                      aspectNumericRef.current = clampedRatio;
                      setVideoAspectRatio(`${clampedRatio.toFixed(4)} / 1`);
                    }
                  }
                  if (!hasSeekedInitialMidpointRef.current && Number.isFinite(vid.duration) && vid.duration > 4) {
                    hasSeekedInitialMidpointRef.current = true;
                    try {
                      vid.currentTime = Math.floor(vid.duration * 0.5);
                    } catch {
                      hasSeekedInitialMidpointRef.current = false;
                    }
                  }
                }}
                onCanPlay={(e) => {
                  const vid = e.currentTarget;
                  if (
                    !hasSeekedInitialMidpointRef.current &&
                    Number.isFinite(vid.duration) &&
                    vid.duration > 4 &&
                    vid.currentTime < 2
                  ) {
                    hasSeekedInitialMidpointRef.current = true;
                    try {
                      vid.currentTime = Math.floor(vid.duration * 0.5);
                    } catch {
                      // ignore
                    }
                  }
                }}
                onPlaying={() => setIsPlayingVisual(true)}
                onVolumeChange={(e) => {
                  const vid = e.currentTarget;
                  if (!vid.muted || vid.volume > 0) {
                    vid.muted = true;
                    vid.volume = 0;
                  }
                }}
                onEnded={advanceToNextVideo}
                onError={handleSourceFailure}
                className={`relative z-[1] w-full h-full object-contain pointer-events-none select-none transition-opacity duration-300 ${
                  isTransitioning ? 'opacity-65' : 'opacity-100'
                }`}
              />
            )}

            {/* YouTube Silent Embed (zero controls, non-interactive, starts from midpoint) */}
            {activeSource.kind === 'youtube' && (
              <div
                ref={ytMountRef}
                aria-hidden="true"
                className={`relative z-[1] w-full h-full pointer-events-none select-none [&>iframe]:w-full [&>iframe]:h-full [&>iframe]:border-0 [&>iframe]:pointer-events-none transition-opacity duration-300 ${
                  isTransitioning ? 'opacity-65' : 'opacity-100'
                }`}
              />
            )}

            {/* Hosted Player Embed (Vidinfra / Bunny / Vimeo — silently embedded only after entering viewport) */}
            {hasActivatedMedia && activeSource.kind === 'hosted_player' && (
              <iframe
                key={`${activeItem.id}:${activeSource.rawUrl}`}
                src={buildShowcaseHostedUrl(activeSource, activeItem.durationSeconds)}
                title="Live demo video"
                allow="autoplay; encrypted-media; picture-in-picture"
                loading="lazy"
                tabIndex={-1}
                aria-hidden="true"
                onLoad={() => setIsPlayingVisual(true)}
                onError={handleSourceFailure}
                className={`relative z-[1] w-full h-full border-0 pointer-events-none select-none transition-opacity duration-300 ${
                  isTransitioning ? 'opacity-65' : 'opacity-100'
                }`}
              />
            )}

            {/* Subtle top/bottom vignette scrim */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[2]"
              style={{
                background:
                  'linear-gradient(180deg, rgba(8,14,28,0.14) 0%, transparent 22%, transparent 74%, rgba(8,14,28,0.34) 100%)',
              }}
            />

            {/* Floating Live Reactions around lower-left & lower-right edge lanes (zero filter readback) */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 z-[3] overflow-hidden ${
                shouldPlay ? '' : 'nexora-reactions-paused'
              }`}
            >
              {FLOATING_REACTIONS.map((rx) => (
                <span
                  key={rx.id}
                  className={`nexora-reaction-particle nexora-reaction-particle--${rx.variant} absolute select-none ${rx.sizeClass}`}
                  style={{
                    bottom: `${rx.bottomPx}px`,
                    ...(rx.side === 'left'
                      ? { left: `${rx.offsetPx}px` }
                      : { right: `${rx.offsetPx}px` }),
                    animationDuration: `${rx.durationSec}s`,
                    animationDelay: `${rx.delaySec}s`,
                  }}
                >
                  {rx.emoji}
                </span>
              ))}
            </div>

            {/* Strict Non-Interactive Touch/Click Shield (allows vertical scrolling only) */}
            <div
              aria-hidden="true"
              className="absolute inset-0 z-[4] bg-transparent select-none"
              style={{ touchAction: 'pan-y' }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onContextMenu={(e) => e.preventDefault()}
            />
          </div>
        ) : (
          /* Minimal Empty State when no demo video is available */
          <div className="nexora-live-video-frame relative aspect-[16/9] w-full rounded-xl overflow-hidden border border-[var(--border-subtle)] flex flex-col items-center justify-center text-center px-6 py-8">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(circle at 50% 42%, rgba(56, 189, 248, 0.16) 0%, rgba(59, 130, 246, 0.06) 45%, transparent 74%)',
              }}
            />
            <div className="relative z-10 w-11 h-11 rounded-2xl bg-[var(--brand-soft)] dark:bg-white/8 border border-[var(--brand-primary)]/20 dark:border-white/12 text-[var(--brand-primary)] dark:text-sky-300 flex items-center justify-center shadow-sm">
              <Video className="w-5 h-5" />
            </div>
          </div>
        )}
      </div>

      {/* Section Title & Description (preserved original Live Section copy only) */}
      <div className="space-y-1 px-0.5">
        <h4 className="text-sm sm:text-base font-bold text-[var(--text-heading)] leading-snug">
          {language === 'bn' ? 'লাইভে শেখো, রেকর্ডেডে এগিয়ে থাকো' : 'Learn in Live, Stay Ahead in Recorded'}
        </h4>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          {language === 'bn'
            ? 'সাপ্তাহিক লাইভ ক্লাস আর প্রিমিয়াম রেকর্ডেড ক্লাসে স্কুলের সিলেবাসে এগিয়ে থাকো।'
            : 'Cover your complete syllabus through weekly live interactive lectures and high-definition recordings.'}
        </p>
      </div>
    </div>
  );
});
