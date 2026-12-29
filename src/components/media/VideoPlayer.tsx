import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import Hls from 'hls.js';
import { VideoSourceType } from '../../types';
import { SourceBadge } from '../common/SourceBadge';
import {
  detectAndNormalizeVideoSource,
  parseYouTubeUrl,
  isHlsUrl,
  isDirectMediaUrl,
  extractGoogleDriveFileId,
  isGoogleDriveUrl,
  isVidinfraUrl,
  isHostedPlayerUrl,
} from '../../lib/mediaUtils';
import { openSafeExternalUrl } from '../../lib/urlSafety';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  Volume1,
  VolumeX,
  Maximize,
  Minimize,
  SlidersHorizontal,
  Check,
  ShieldCheck,
  AlertCircle,
  RefreshCw,
  Clock,
  Sparkles,
  ChevronUp,
  Subtitles,
  ExternalLink,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { Capacitor } from '@capacitor/core';
import { ScreenOrientation } from '@capacitor/screen-orientation';

interface VideoPlayerProps {
  sourceType: VideoSourceType;
  videoUrl: string;
  sourceLabel?: string;
  title?: string;
  onEnded?: () => void;
  onPlayingStateChange?: (isPlaying: boolean) => void;
  onDurationDetected?: (durationSeconds: number) => void;
  className?: string;
}

/** Format seconds to mm:ss or hh:mm:ss */
function formatTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  }
  return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
}

// Available playback speed options
const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

// Video resolution/quality options
export interface QualityOption {
  id: string;
  label: string;
  badge: string;
  height?: number;
}

export const KNOWN_QUALITY_MAP: Record<string, QualityOption> = {
  auto: { id: 'auto', label: 'Auto (স্বয়ংক্রিয়)', badge: 'Auto' },
  highres: { id: 'highres', label: '4K (Ultra HD)', badge: '4K', height: 2160 },
  hd2160: { id: 'hd2160', label: '4K (2160p)', badge: '4K', height: 2160 },
  hd1440: { id: 'hd1440', label: '1440p (2K)', badge: '1440p', height: 1440 },
  hd1080: { id: 'hd1080', label: '1080p (Full HD)', badge: '1080p', height: 1080 },
  hd720: { id: 'hd720', label: '720p (HD)', badge: '720p', height: 720 },
  large: { id: 'large', label: '480p (SD)', badge: '480p', height: 480 },
  medium: { id: 'medium', label: '360p (ডাটা সেভার)', badge: '360p', height: 360 },
  small: { id: 'small', label: '240p (লো ডাটা)', badge: '240p', height: 240 },
  tiny: { id: 'tiny', label: '144p (মিনিমাম)', badge: '144p', height: 144 },
};

/** Helper to generate standard QualityOption based on height in pixels */
export function getQualityOptionByHeight(height: number): QualityOption {
  if (height >= 2160) return { id: 'hd2160', label: '4K (2160p)', badge: '4K', height: 2160 };
  if (height >= 1440) return { id: 'hd1440', label: '1440p (2K)', badge: '1440p', height: 1440 };
  if (height >= 1080) return { id: 'hd1080', label: '1080p (Full HD)', badge: '1080p', height: 1080 };
  if (height >= 720) return { id: 'hd720', label: '720p (HD)', badge: '720p', height: 720 };
  if (height >= 480) return { id: 'large', label: '480p (SD)', badge: '480p', height: 480 };
  if (height >= 360) return { id: 'medium', label: '360p (ডাটা সেভার)', badge: '360p', height: 360 };
  if (height >= 240) return { id: 'small', label: '240p (লো ডাটা)', badge: '240p', height: 240 };
  return { id: 'tiny', label: '144p (মিনিমাম)', badge: '144p', height: 144 };
}

/** Standard resolution heights downsampled for direct video files */
export const STANDARD_DIRECT_QUALITIES: QualityOption[] = [
  { id: 'hd1080', label: '1080p (Full HD)', badge: '1080p', height: 1080 },
  { id: 'hd720', label: '720p (HD)', badge: '720p', height: 720 },
  { id: 'large', label: '480p (SD)', badge: '480p', height: 480 },
  { id: 'medium', label: '360p (ডাটা সেভার)', badge: '360p', height: 360 },
  { id: 'small', label: '240p (লো ডাটা)', badge: '240p', height: 240 },
  { id: 'tiny', label: '144p (মিনিমাম)', badge: '144p', height: 144 },
];

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

// Robust, multi-subscriber YouTube IFrame API loader
let isYtScriptTagInserted = false;
let ytApiSubscribers: Array<(yt: any) => void> = [];

function loadYouTubeIframeApi(): Promise<any> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }

  return new Promise((resolve) => {
    ytApiSubscribers.push(resolve);

    if (!isYtScriptTagInserted) {
      isYtScriptTagInserted = true;

      const existingTag = document.getElementById('yt-iframe-api-script');
      if (!existingTag) {
        const tag = document.createElement('script');
        tag.id = 'yt-iframe-api-script';
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }

      const prevCallback = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof prevCallback === 'function') {
          try {
            prevCallback();
          } catch {}
        }
        const subscribers = [...ytApiSubscribers];
        ytApiSubscribers = [];
        subscribers.forEach((cb) => cb(window.YT));
      };

      const pollInterval = setInterval(() => {
        if (window.YT && window.YT.Player) {
          clearInterval(pollInterval);
          const subscribers = [...ytApiSubscribers];
          ytApiSubscribers = [];
          subscribers.forEach((cb) => cb(window.YT));
        }
      }, 100);

      setTimeout(() => {
        clearInterval(pollInterval);
        if (window.YT && window.YT.Player) {
          const subscribers = [...ytApiSubscribers];
          ytApiSubscribers = [];
          subscribers.forEach((cb) => cb(window.YT));
        }
      }, 10000);
    }
  });
}

// Global AudioContext singleton to safely unlock audio without exceeding browser instance limits
let sharedAudioCtx: AudioContext | null = null;
function unlockGlobalAudioContext(): void {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx) {
      if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new AudioCtx();
      }
      if (sharedAudioCtx.state === 'suspended') {
        sharedAudioCtx.resume().catch(() => {});
      }
    }
  } catch {}
}

/** Locks device orientation to landscape on Android / iOS / Web when going fullscreen */
async function lockLandscape() {
  // 1. Native Capacitor on Android/iOS
  if (Capacitor.isNativePlatform()) {
    try {
      await ScreenOrientation.lock({ orientation: 'landscape' });
      return;
    } catch (e) {
      console.warn('[ScreenOrientation] Capacitor lock notice:', e);
    }
  }

  // 2. Web Screen Orientation API (Modern Chrome/Edge/Firefox on Android & mobile browsers)
  try {
    const orientation = window.screen?.orientation as any;
    if (orientation && typeof orientation.lock === 'function') {
      await orientation.lock('landscape');
      return;
    }
  } catch (e) {
    console.warn('[ScreenOrientation] Web lock notice:', e);
  }

  // 3. Fallback prefixed screen orientation lock
  try {
    const screenObj = window.screen as any;
    const lockFn =
      screenObj.lockOrientation ||
      screenObj.mozLockOrientation ||
      screenObj.msLockOrientation ||
      screenObj.webkitLockOrientation;
    if (typeof lockFn === 'function') {
      lockFn.call(screenObj, 'landscape');
    }
  } catch (e) {
    console.warn('[ScreenOrientation] Prefixed lock notice:', e);
  }
}

/** Restores / unlocks device orientation */
async function unlockOrientation() {
  // 1. Native Capacitor
  if (Capacitor.isNativePlatform()) {
    try {
      await ScreenOrientation.unlock();
      return;
    } catch (e) {
      console.warn('[ScreenOrientation] Capacitor unlock notice:', e);
    }
  }

  // 2. Web Screen Orientation API
  try {
    const orientation = window.screen?.orientation as any;
    if (orientation && typeof orientation.unlock === 'function') {
      orientation.unlock();
      return;
    }
  } catch (e) {
    console.warn('[ScreenOrientation] Web unlock notice:', e);
  }

  // 3. Fallback prefixed unlock
  try {
    const screenObj = window.screen as any;
    const unlockFn =
      screenObj.unlockOrientation ||
      screenObj.mozUnlockOrientation ||
      screenObj.msUnlockOrientation ||
      screenObj.webkitUnlockOrientation;
    if (typeof unlockFn === 'function') {
      unlockFn.call(screenObj);
    }
  } catch (e) {
    console.warn('[ScreenOrientation] Prefixed unlock notice:', e);
  }
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  sourceType,
  videoUrl,
  sourceLabel,
  title,
  onEnded,
  onPlayingStateChange,
  onDurationDetected,
  className = '',
}) => {
  const { t, language } = useLanguage();

  // Root container ref for fullscreen & gesture handling
  const containerRef = useRef<HTMLDivElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const progressFillRef = useRef<HTMLDivElement>(null);
  const progressThumbRef = useRef<HTMLDivElement>(null);
  const timeCurrentRef = useRef<HTMLSpanElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const ytPlayerRef = useRef<any>(null);
  const ytMountRef = useRef<HTMLDivElement>(null);
  const dragRafIdRef = useRef<number | null>(null);
  const durationRef = useRef<number>(0);
  const latestRatioRef = useRef<number>(0);

  // Playback states
  const [isPlaying, setIsPlaying] = useState(false);

  // Notify parent of playing state changes for real learning time tracking
  useEffect(() => {
    onPlayingStateChange?.(isPlaying);
  }, [isPlaying, onPlayingStateChange]);

  // Notify parent when video duration is detected
  const [duration, setDuration] = useState(0);
  useEffect(() => {
    durationRef.current = duration;
    if (duration > 0 && typeof onDurationDetected === 'function') {
      onDurationDetected(Math.round(duration));
    }
  }, [duration, onDurationDetected]);
  const [bufferedPercent, setBufferedPercent] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isBuffering, setIsBuffering] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [selectedQuality, setSelectedQuality] = useState<string>('auto');
  const [availableQualities, setAvailableQualities] = useState<QualityOption[]>([
    KNOWN_QUALITY_MAP.auto,
  ]);
  const [volume, setVolume] = useState<number>(100);
  const [isMuted, setIsMuted] = useState(false);
  const [isAudioRestricted, setIsAudioRestricted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCaptionsEnabled, setIsCaptionsEnabled] = useState(false);
  const [captionsToast, setCaptionsToast] = useState<string | null>(null);

  // UI Menus & overlay states
  const [showControls, setShowControls] = useState(true);
  const [isSpeedMenuOpen, setIsSpeedMenuOpen] = useState(false);
  const [isQualityMenuOpen, setIsQualityMenuOpen] = useState(false);
  const [skipFeedback, setSkipFeedback] = useState<'left' | 'right' | null>(null);
  const [hasStartedPlayingOnce, setHasStartedPlayingOnce] = useState(false);
  const [hoverSeekTime, setHoverSeekTime] = useState<number | null>(null);
  const [hoverSeekX, setHoverSeekX] = useState<number>(0);

  // Timeouts & gesture refs
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastTapRef = useRef<number>(0);
  const singleTapTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isDraggingSeekRef = useRef(false);
  const isSeekingRef = useRef(false);
  const seekTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const wasPlayingBeforeSeekRef = useRef(false);
  const pendingPlayRef = useRef(false);

  const [directVideoFailed, setDirectVideoFailed] = useState(false);

  // Reset fallback and quality on URL changes
  useEffect(() => {
    setDirectVideoFailed(false);
    setSelectedQuality('auto');
    setAvailableQualities([KNOWN_QUALITY_MAP.auto]);
    isSeekingRef.current = false;
    if (seekTimeoutRef.current) clearTimeout(seekTimeoutRef.current);
  }, [videoUrl]);

  // Single source-type detection & normalization function
  const normalizedSource = useMemo(() => {
    return detectAndNormalizeVideoSource(videoUrl, sourceType);
  }, [videoUrl, sourceType]);

  const isGoogleDrive = normalizedSource.kind === 'google_drive';
  const googleDriveStreamUrl = isGoogleDrive ? normalizedSource.streamUrl : '';
  const googleDrivePreviewUrl = isGoogleDrive ? normalizedSource.previewUrl : '';
  const googleDriveUrl = googleDrivePreviewUrl;

  const isHostedPlayer = normalizedSource.kind === 'hosted_player';
  const isIframe = normalizedSource.kind === 'iframe';
  const isExternalPlayer = isGoogleDrive || isHostedPlayer || isIframe;

  const isYouTube = normalizedSource.kind === 'youtube';
  const ytData = useMemo(() => {
    if (normalizedSource.kind === 'youtube') {
      return { videoId: normalizedSource.videoId, startTime: normalizedSource.startTime };
    }
    return null;
  }, [normalizedSource]);

  const isDirectVideo = normalizedSource.kind === 'direct';
  const isHls = isDirectVideo && normalizedSource.isHls;

  // Safety timeout for external player iframes (Vidinfra, Bunny, Drive) to prevent infinite loading spinner
  useEffect(() => {
    let timer: NodeJS.Timeout | null = null;
    if (isExternalPlayer) {
      setIsLoading(true);
      timer = setTimeout(() => {
        setIsLoading(false);
      }, 7000);
    }
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [isExternalPlayer, videoUrl]);

  const hlsRef = useRef<Hls | null>(null);

  // Helper to unlock Web Audio on mobile/browser gesture (Android WebView / Chrome)
  const unlockAudioContext = useCallback(() => {
    unlockGlobalAudioContext();
  }, []);

  // Reset controls hide timer (2.5 seconds auto-hide)
  const scheduleControlsHide = useCallback(() => {
    if (controlsTimeoutRef.current) {
      clearTimeout(controlsTimeoutRef.current);
      controlsTimeoutRef.current = null;
    }
    setShowControls(true);
    if (isPlaying && !isSpeedMenuOpen && !isQualityMenuOpen && !isDraggingSeekRef.current && !isSeekingRef.current) {
      controlsTimeoutRef.current = setTimeout(() => {
        setShowControls(false);
      }, 2500);
    }
  }, [isPlaying, isSpeedMenuOpen, isQualityMenuOpen]);

  // Keep controls visible when paused or menu open
  useEffect(() => {
    if (!isPlaying || isSpeedMenuOpen || isQualityMenuOpen) {
      setShowControls(true);
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    } else {
      scheduleControlsHide();
    }
  }, [isPlaying, isSpeedMenuOpen, isQualityMenuOpen, scheduleControlsHide]);

  // Fullscreen change listener & orientation management
  useEffect(() => {
    const handleFsChange = () => {
      const isFs = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement
      );
      setIsFullscreen(isFs);
      if (!isFs) {
        unlockOrientation().catch(() => {});
      } else {
        lockLandscape().catch(() => {});
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    document.addEventListener('mozfullscreenchange', handleFsChange);
    document.addEventListener('MSFullscreenChange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      document.removeEventListener('mozfullscreenchange', handleFsChange);
      document.removeEventListener('MSFullscreenChange', handleFsChange);
      unlockOrientation().catch(() => {});
    };
  }, []);

  // Initialize YouTube Player via YouTube IFrame Player API
  useEffect(() => {
    let isCancelled = false;
    let progressInterval: NodeJS.Timeout | null = null;

    setHasError(false);
    setIsLoading(true);
    setIsPlaying(false);
    setHasStartedPlayingOnce(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedPercent(0);

    // Destroy existing YouTube player if any
    if (ytPlayerRef.current) {
      try {
        ytPlayerRef.current.destroy();
      } catch (e) {
        console.warn('Destroy player notice:', e);
      }
      ytPlayerRef.current = null;
    }

    if (!isYouTube || !ytData?.videoId) {
      if (!isDirectVideo && !isExternalPlayer) {
        setIsLoading(false);
      }
      return;
    }

    const initYt = async () => {
      try {
        const YT = await loadYouTubeIframeApi();
        if (isCancelled || !YT || !YT.Player) return;

        if (!ytMountRef.current) return;
        // Clean out previous DOM elements inside wrapper
        ytMountRef.current.innerHTML = '';

        // Create the iframe with allow="autoplay" explicitly attached before navigation begins
        const iframe = document.createElement('iframe');
        iframe.id = `yt-player-${Date.now()}`;
        iframe.style.width = '100%';
        iframe.style.height = '100%';
        iframe.style.border = '0';
        iframe.style.pointerEvents = 'auto';
        iframe.setAttribute(
          'allow',
          'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share'
        );
        iframe.setAttribute('allowfullscreen', '1');

        const ytUrl = new URL(`https://www.youtube.com/embed/${ytData.videoId}`);
        ytUrl.searchParams.set('enablejsapi', '1');
        ytUrl.searchParams.set('autoplay', '0');
        ytUrl.searchParams.set('controls', '0');
        ytUrl.searchParams.set('disablekb', '1');
        ytUrl.searchParams.set('fs', '0');
        ytUrl.searchParams.set('iv_load_policy', '3');
        ytUrl.searchParams.set('modestbranding', '1');
        ytUrl.searchParams.set('rel', '0');
        ytUrl.searchParams.set('playsinline', '1');
        ytUrl.searchParams.set('mute', '0');
        if (origin) {
          ytUrl.searchParams.set('origin', origin);
        }
        if (ytData.startTime) {
          ytUrl.searchParams.set('start', ytData.startTime);
        }
        iframe.src = ytUrl.toString();
        ytMountRef.current.appendChild(iframe);

        const player = new YT.Player(iframe, {
          events: {
            onReady: (event: any) => {
              if (isCancelled) return;
              ytPlayerRef.current = event.target;
              setIsLoading(false);
              const dur = event.target.getDuration();
              if (dur && dur > 0) setDuration(dur);
              
              event.target.setPlaybackRate(playbackSpeed);

              // Detect actually available quality levels from YouTube player
              try {
                if (typeof event.target.getAvailableQualityLevels === 'function') {
                  const levels: string[] = event.target.getAvailableQualityLevels();
                  if (Array.isArray(levels) && levels.length > 0) {
                    const validLevels = levels
                      .filter((lvl) => lvl && lvl !== 'unknown')
                      .map((lvl) => KNOWN_QUALITY_MAP[lvl] || { id: lvl, label: lvl, badge: lvl });

                    // Prepend Auto if not already present
                    const hasAuto = validLevels.some((q) => q.id === 'auto');
                    const finalQualities = hasAuto
                      ? validLevels
                      : [KNOWN_QUALITY_MAP.auto, ...validLevels];

                    setAvailableQualities(finalQualities);
                  }
                }
              } catch (qErr) {
                console.warn('YouTube quality levels detection notice:', qErr);
              }

              // Always ensure unmuted state and full volume
              try {
                if (!isMuted) {
                  event.target.unMute();
                  event.target.setVolume(volume > 0 ? volume : 100);
                } else {
                  event.target.mute();
                }
              } catch (e) {
                console.warn('Init volume notice:', e);
              }

              if (pendingPlayRef.current) {
                pendingPlayRef.current = false;
                try {
                  event.target.unMute();
                  event.target.setVolume(volume > 0 ? volume : 100);
                  event.target.playVideo();
                } catch (e) {
                  console.warn('Pending play trigger notice:', e);
                }
              }
            },
            onPlaybackQualityChange: (event: any) => {
              if (isCancelled) return;
              try {
                if (event?.data && event.data !== 'unknown') {
                  // Optionally track active resolution if user is in auto mode
                }
                const pl = ytPlayerRef.current;
                if (pl && typeof pl.getAvailableQualityLevels === 'function') {
                  const levels: string[] = pl.getAvailableQualityLevels();
                  if (Array.isArray(levels) && levels.length > 0) {
                    const validLevels = levels
                      .filter((lvl) => lvl && lvl !== 'unknown')
                      .map((lvl) => KNOWN_QUALITY_MAP[lvl] || { id: lvl, label: lvl, badge: lvl });
                    const hasAuto = validLevels.some((q) => q.id === 'auto');
                    setAvailableQualities(hasAuto ? validLevels : [KNOWN_QUALITY_MAP.auto, ...validLevels]);
                  }
                }
              } catch {}
            },
            onStateChange: (event: any) => {
              if (isCancelled) return;
              // YT.PlayerState: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 video cued
              const state = event.data;
              if (state === 1) {
                setIsPlaying(true);
                setIsBuffering(false);
                setIsLoading(false);
                setHasStartedPlayingOnce(true);
                const dur = event.target.getDuration();
                if (dur && dur > 0) setDuration(dur);

                // Re-check available quality levels on active play
                try {
                  if (typeof event.target.getAvailableQualityLevels === 'function') {
                    const levels: string[] = event.target.getAvailableQualityLevels();
                    if (Array.isArray(levels) && levels.length > 0) {
                      const validLevels = levels
                        .filter((lvl) => lvl && lvl !== 'unknown')
                        .map((lvl) => KNOWN_QUALITY_MAP[lvl] || { id: lvl, label: lvl, badge: lvl });
                      const hasAuto = validLevels.some((q) => q.id === 'auto');
                      setAvailableQualities(hasAuto ? validLevels : [KNOWN_QUALITY_MAP.auto, ...validLevels]);
                    }
                  }
                } catch {}

                // Unmute audio immediately and boost volume
                try {
                  event.target.unMute();
                  event.target.setVolume(volume > 0 ? volume : 100);
                } catch (e) {
                  console.warn('Unmute on play notice:', e);
                }
                setTimeout(() => {
                  if (!isCancelled && event.target && typeof event.target.unMute === 'function') {
                    try {
                      event.target.unMute();
                      event.target.setVolume(volume > 0 ? volume : 100);
                    } catch {}
                  }
                }, 150);

                // Check if browser muted audio
                setTimeout(() => {
                  if (!isCancelled && event.target) {
                    try {
                      const isStillMuted = typeof event.target.isMuted === 'function' && event.target.isMuted();
                      const curVol = typeof event.target.getVolume === 'function' ? event.target.getVolume() : 100;
                      if (isStillMuted || curVol === 0) {
                        setIsAudioRestricted(true);
                      } else {
                        setIsAudioRestricted(false);
                      }
                    } catch {}
                  }
                }, 350);
              } else if (state === 1) {
                setIsPlaying(true);
                setIsBuffering(false);
                setHasStartedPlayingOnce(true);
                isSeekingRef.current = false;
                if (seekTimeoutRef.current) clearTimeout(seekTimeoutRef.current);
              } else if (state === 2) {
                if (isSeekingRef.current && wasPlayingBeforeSeekRef.current) {
                  // YouTube temporarily entered paused state due to seek while playing, resume playback!
                  try {
                    if (event.target && typeof event.target.playVideo === 'function') {
                      event.target.playVideo();
                    }
                  } catch {}
                } else {
                  setIsPlaying(false);
                  setIsBuffering(false);
                  isSeekingRef.current = false;
                  if (seekTimeoutRef.current) clearTimeout(seekTimeoutRef.current);
                }
              } else if (state === 3) {
                setIsBuffering(true);
              } else if (state === 0) {
                setIsPlaying(false);
                setIsBuffering(false);
                isSeekingRef.current = false;
                if (seekTimeoutRef.current) clearTimeout(seekTimeoutRef.current);
                if (onEnded) onEnded();
              }
            },
            onError: (err: any) => {
              console.warn('YouTube Player Event Error:', err);
              if (!isCancelled) {
                setHasError(true);
                setIsLoading(false);
              }
            },
          },
        });

        ytPlayerRef.current = player;

        // Polling loop for playback time, buffered status, and active audio persistence
        progressInterval = setInterval(() => {
          if (isCancelled) return;
          const pl = ytPlayerRef.current;
          if (pl && typeof pl.getCurrentTime === 'function') {
            try {
              if (!isDraggingSeekRef.current && !isSeekingRef.current) {
                const cur = pl.getCurrentTime();
                if (typeof cur === 'number' && !isNaN(cur)) {
                  setCurrentTime(cur);
                }
              }
              const dur = pl.getDuration();
              if (typeof dur === 'number' && !isNaN(dur) && dur > 0) {
                setDuration(dur);
              }
              const frac = pl.getVideoLoadedFraction();
              if (typeof frac === 'number' && !isNaN(frac)) {
                setBufferedPercent(Math.min(100, Math.round(frac * 100)));
              }

              // Ensure audio remains unmuted during active playback
              if (typeof pl.isMuted === 'function') {
                const muted = pl.isMuted();
                const curVol = typeof pl.getVolume === 'function' ? pl.getVolume() : 100;
                if (!isMuted && (muted || curVol === 0)) {
                  setIsAudioRestricted(true);
                  try {
                    pl.unMute();
                    pl.setVolume(volume > 0 ? volume : 100);
                  } catch {}
                } else if (!isMuted && !muted && curVol > 0) {
                  setIsAudioRestricted(false);
                }
              }

              // Periodically check if quality levels became available
              if (typeof pl.getAvailableQualityLevels === 'function') {
                const levels: string[] = pl.getAvailableQualityLevels();
                if (Array.isArray(levels) && levels.length > 0) {
                  const validLevels = levels
                    .filter((lvl) => lvl && lvl !== 'unknown')
                    .map((lvl) => KNOWN_QUALITY_MAP[lvl] || { id: lvl, label: lvl, badge: lvl });
                  if (validLevels.length > 0) {
                    const hasAuto = validLevels.some((q) => q.id === 'auto');
                    const targetList = hasAuto ? validLevels : [KNOWN_QUALITY_MAP.auto, ...validLevels];
                    setAvailableQualities((prev) => {
                      if (prev.length === targetList.length && prev.every((p, idx) => p.id === targetList[idx].id)) {
                        return prev;
                      }
                      return targetList;
                    });
                  }
                }
              }
            } catch {
              // Ignore transient polling exceptions
            }
          }
        }, 250);
      } catch (err) {
        console.warn('Failed to initialize YouTube Iframe player:', err);
        if (!isCancelled) {
          setHasError(true);
          setIsLoading(false);
        }
      }
    };

    initYt();

    return () => {
      isCancelled = true;
      if (progressInterval) clearInterval(progressInterval);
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
  }, [isYouTube, ytData?.videoId, ytData?.startTime]);

  // Direct one-tap sound enabler: Unlocks audio context, un-mutes player, and sets volume
  const forceUnmuteAudio = useCallback((e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    unlockAudioContext();
    setIsMuted(false);
    setIsAudioRestricted(false);
    const targetVol = volume > 0 ? volume : 100;
    setVolume(targetVol);

    if (isYouTube) {
      if (ytPlayerRef.current) {
        try {
          if (typeof ytPlayerRef.current.unMute === 'function') {
            ytPlayerRef.current.unMute();
          }
          if (typeof ytPlayerRef.current.setVolume === 'function') {
            ytPlayerRef.current.setVolume(targetVol);
          }
          if (typeof ytPlayerRef.current.playVideo === 'function') {
            ytPlayerRef.current.playVideo();
          }
        } catch (err) {
          console.warn('forceUnmuteAudio notice:', err);
        }
      }
      // Send direct postMessage command to YouTube iframe contentWindow
      const iframe = ytMountRef.current?.querySelector('iframe');
      if (iframe?.contentWindow) {
        try {
          iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'unMute', args: [] }), '*');
          iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [targetVol] }), '*');
          iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
        } catch {}
      }
    } else if (videoRef.current) {
      try {
        videoRef.current.muted = false;
        videoRef.current.volume = targetVol / 100;
        videoRef.current.play().catch(() => {});
      } catch (err) {
        console.warn('forceUnmuteAudio video notice:', err);
      }
    }
  }, [isYouTube, unlockAudioContext, volume]);

  // Control Actions: Play / Pause ("p")
  const togglePlay = useCallback(() => {
    unlockAudioContext();
    scheduleControlsHide();
    if (isYouTube) {
      if (ytPlayerRef.current && typeof ytPlayerRef.current.playVideo === 'function') {
        if (isPlaying) {
          try {
            ytPlayerRef.current.pauseVideo();
          } catch (e) {
            console.warn('Pause error:', e);
          }
          setIsPlaying(false);
        } else {
          try {
            // Always ensure player is unmuted on user play
            if (typeof ytPlayerRef.current.unMute === 'function') {
              ytPlayerRef.current.unMute();
            }
            if (typeof ytPlayerRef.current.setVolume === 'function') {
              ytPlayerRef.current.setVolume(volume > 0 ? volume : 100);
            }
            setIsMuted(false);
            setIsAudioRestricted(false);
            ytPlayerRef.current.playVideo();
          } catch (e) {
            console.warn('Play error:', e);
          }
          // Also dispatch postMessage commands directly to iframe
          const iframe = ytMountRef.current?.querySelector('iframe');
          if (iframe?.contentWindow) {
            try {
              iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'unMute', args: [] }), '*');
              iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [volume > 0 ? volume : 100] }), '*');
              iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'playVideo', args: [] }), '*');
            } catch {}
          }
          setIsPlaying(true);
          setHasStartedPlayingOnce(true);
        }
      } else {
        // Player not ready yet, queue play
        pendingPlayRef.current = true;
        setIsLoading(true);
      }
    } else if (videoRef.current) {
      if (isPlaying) {
        videoRef.current.pause();
        setIsPlaying(false);
      } else {
        videoRef.current.muted = false;
        videoRef.current.volume = Math.max(0.1, Math.min(1, (volume || 100) / 100));
        setIsMuted(false);
        setIsAudioRestricted(false);
        const playPromise = videoRef.current.play();
        if (playPromise !== undefined) {
          playPromise
            .then(() => {
              if (videoRef.current) {
                videoRef.current.muted = false;
                videoRef.current.volume = Math.max(0.1, Math.min(1, (volume || 100) / 100));
              }
            })
            .catch((err) => {
              console.warn('Play attempt notice:', err);
              if (videoRef.current && err?.name === 'NotAllowedError') {
                videoRef.current.muted = true;
                setIsMuted(true);
                setIsAudioRestricted(true);
                videoRef.current.play().catch(() => {});
              }
            });
        }
        setIsPlaying(true);
        setHasStartedPlayingOnce(true);
      }
    }
  }, [isPlaying, isYouTube, scheduleControlsHide, unlockAudioContext, volume]);

  // HLS stream management (M3U8 / MediaDelivery / BunnyCDN)
  useEffect(() => {
    if (!isDirectVideo || !isHls || !videoRef.current || !videoUrl) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      return;
    }

    if (Hls.isSupported()) {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }

      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 90,
      });

      hls.loadSource(videoUrl);
      hls.attachMedia(videoRef.current);

      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        setIsLoading(false);
        if (videoRef.current) {
          videoRef.current.volume = isMuted ? 0 : Math.max(0, Math.min(1, (volume || 100) / 100));
          videoRef.current.muted = isMuted;
        }

        // Dynamically extract actual available resolutions from HLS manifest levels
        if (data?.levels && data.levels.length > 0) {
          const detectedQualities: QualityOption[] = [KNOWN_QUALITY_MAP.auto];
          // Sort levels from highest resolution to lowest
          const sortedLevels = [...data.levels]
            .filter((lvl) => lvl.height && lvl.height > 0)
            .sort((a, b) => (b.height || 0) - (a.height || 0));

          const seenHeights = new Set<number>();
          for (const lvl of sortedLevels) {
            const h = lvl.height;
            if (h && !seenHeights.has(h)) {
              seenHeights.add(h);
              detectedQualities.push(getQualityOptionByHeight(h));
            }
          }

          if (detectedQualities.length > 1) {
            setAvailableQualities(detectedQualities);
          }
        }
      });

      hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
        // Fallback quality extraction if manifest levels were updated
        if (hls.levels && hls.levels.length > 0) {
          const detectedQualities: QualityOption[] = [KNOWN_QUALITY_MAP.auto];
          const sortedLevels = [...hls.levels]
            .filter((lvl) => lvl.height && lvl.height > 0)
            .sort((a, b) => (b.height || 0) - (a.height || 0));

          const seenHeights = new Set<number>();
          for (const lvl of sortedLevels) {
            const h = lvl.height;
            if (h && !seenHeights.has(h)) {
              seenHeights.add(h);
              detectedQualities.push(getQualityOptionByHeight(h));
            }
          }

          if (detectedQualities.length > 1) {
            setAvailableQualities((prev) => {
              if (prev.length === detectedQualities.length && prev.every((p, idx) => p.id === detectedQualities[idx].id)) {
                return prev;
              }
              return detectedQualities;
            });
          }
        }
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_event, data) => {
        if (data.audioTracks && data.audioTracks.length > 0) {
          if (hls.audioTrack < 0 || hls.audioTrack >= data.audioTracks.length) {
            hls.audioTrack = 0;
          }
        }
      });

      hls.on(Hls.Events.AUDIO_TRACK_LOADED, () => {
        if (videoRef.current && !isMuted) {
          videoRef.current.muted = false;
          videoRef.current.volume = Math.max(0, Math.min(1, (volume || 100) / 100));
        }
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              hls.startLoad();
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              hls.recoverMediaError();
              break;
            default:
              hls.destroy();
              setDirectVideoFailed(true);
              break;
          }
        }
      });

      hlsRef.current = hls;

      return () => {
        if (hlsRef.current) {
          hlsRef.current.destroy();
          hlsRef.current = null;
        }
      };
    } else if (videoRef.current.canPlayType('application/vnd.apple.mpegurl')) {
      // Native Safari/iOS HLS support
      videoRef.current.src = videoUrl;
    }
  }, [isDirectVideo, isHls, videoUrl]);

  // Synchronize audio volume and mute state whenever volume or isMuted changes
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = isMuted ? 0 : Math.max(0, Math.min(1, (volume || 100) / 100));
      videoRef.current.muted = isMuted;
    }
    if (isYouTube && ytPlayerRef.current) {
      try {
        if (isMuted) {
          if (typeof ytPlayerRef.current.mute === 'function') {
            ytPlayerRef.current.mute();
          }
        } else {
          if (typeof ytPlayerRef.current.unMute === 'function') {
            ytPlayerRef.current.unMute();
          }
          if (typeof ytPlayerRef.current.setVolume === 'function') {
            ytPlayerRef.current.setVolume(volume || 100);
          }
        }
      } catch {
        // Player not ready yet
      }
    }
  }, [volume, isMuted, isYouTube]);

  // Direct DOM-based butter-smooth seek bar progress updater
  const updateProgressDOM = useCallback((ratio: number) => {
    const clampedRatio = Math.max(0, Math.min(1, ratio));
    const percent = `${clampedRatio * 100}%`;
    if (progressFillRef.current) {
      progressFillRef.current.style.width = percent;
    }
    if (progressThumbRef.current) {
      progressThumbRef.current.style.left = percent;
    }
    if (timeCurrentRef.current && durationRef.current > 0) {
      const sec = Math.round(clampedRatio * durationRef.current);
      timeCurrentRef.current.textContent = formatTime(sec);
    }
  }, []);

  // Control Actions: Seek
  const seekTo = useCallback(
    (targetSeconds: number, autoPlay?: boolean) => {
      const maxDur = durationRef.current || duration || Infinity;
      const clamped = Math.max(0, Math.min(maxDur, targetSeconds));
      setCurrentTime(clamped);

      isSeekingRef.current = true;
      if (seekTimeoutRef.current) clearTimeout(seekTimeoutRef.current);
      seekTimeoutRef.current = setTimeout(() => {
        isSeekingRef.current = false;
      }, 1200);

      if (durationRef.current > 0) {
        updateProgressDOM(clamped / durationRef.current);
      }

      const shouldPlay = autoPlay !== undefined ? autoPlay : isPlaying;

      if (isYouTube && ytPlayerRef.current && typeof ytPlayerRef.current.seekTo === 'function') {
        try {
          ytPlayerRef.current.seekTo(clamped, true);
          if (shouldPlay) {
            try {
              ytPlayerRef.current.playVideo();
            } catch {}
            setIsPlaying(true);
            // Backup play call to guarantee YouTube player does not stay frozen in buffering/paused state
            setTimeout(() => {
              if (ytPlayerRef.current && typeof ytPlayerRef.current.getPlayerState === 'function') {
                try {
                  const st = ytPlayerRef.current.getPlayerState();
                  if (st === 2 || st === -1 || st === 5) {
                    ytPlayerRef.current.playVideo();
                  }
                } catch {}
              }
            }, 180);
          } else {
            try {
              ytPlayerRef.current.pauseVideo();
            } catch {}
            setIsPlaying(false);
          }
        } catch (e) {
          console.warn('Seek error:', e);
        }
      } else if (videoRef.current) {
        try {
          videoRef.current.currentTime = clamped;
          if (shouldPlay) {
            const playPromise = videoRef.current.play();
            if (playPromise !== undefined) {
              playPromise.catch(() => {});
            }
            setIsPlaying(true);
          } else {
            videoRef.current.pause();
            setIsPlaying(false);
          }
        } catch (e) {
          console.warn('HTML5 seek error:', e);
        }
      }
    },
    [duration, isYouTube, isPlaying, updateProgressDOM]
  );

  // Control Actions: Skip ±10 seconds ("Skip")
  const skipSeconds = useCallback(
    (delta: number) => {
      scheduleControlsHide();
      const target = currentTime + delta;
      seekTo(target);

      setSkipFeedback(delta > 0 ? 'right' : 'left');
      setTimeout(() => {
        setSkipFeedback(null);
      }, 700);
    },
    [currentTime, scheduleControlsHide, seekTo]
  );

  // Control Actions: Playback Speed ("speed")
  const handleSpeedSelect = useCallback(
    (speed: number) => {
      setPlaybackSpeed(speed);
      if (isYouTube && ytPlayerRef.current && typeof ytPlayerRef.current.setPlaybackRate === 'function') {
        try {
          ytPlayerRef.current.setPlaybackRate(speed);
        } catch (e) {
          console.warn('Set speed error:', e);
        }
      } else if (videoRef.current) {
        videoRef.current.playbackRate = speed;
      }
      setIsSpeedMenuOpen(false);
      scheduleControlsHide();
    },
    [isYouTube, scheduleControlsHide]
  );

  // Control Actions: Quality ("quality")
  const handleQualitySelect = useCallback(
    (qualityId: string) => {
      setSelectedQuality(qualityId);
      if (isYouTube && ytPlayerRef.current && typeof ytPlayerRef.current.setPlaybackQuality === 'function') {
        try {
          ytPlayerRef.current.setPlaybackQuality(qualityId);
          if (typeof ytPlayerRef.current.setPlaybackQualityRange === 'function') {
            ytPlayerRef.current.setPlaybackQualityRange(qualityId, qualityId);
          }
        } catch (e) {
          console.warn('Set quality error:', e);
        }
      } else if (isHls && hlsRef.current) {
        try {
          if (qualityId === 'auto') {
            hlsRef.current.currentLevel = -1; // -1 represents Auto in hls.js
          } else {
            const parsedHeight = parseInt(qualityId.replace('p', ''), 10);
            if (!isNaN(parsedHeight)) {
              const levelIndex = hlsRef.current.levels.findIndex(
                (lvl) => lvl.height === parsedHeight
              );
              if (levelIndex !== -1) {
                hlsRef.current.currentLevel = levelIndex;
              }
            }
          }
        } catch (e) {
          console.warn('HLS set quality error:', e);
        }
      }
      setIsQualityMenuOpen(false);
      scheduleControlsHide();
    },
    [isYouTube, isHls, scheduleControlsHide]
  );

  // Control Actions: Volume & Mute
  const toggleMute = useCallback(() => {
    scheduleControlsHide();
    unlockAudioContext();
    if (isMuted || volume === 0 || isAudioRestricted) {
      setIsMuted(false);
      setIsAudioRestricted(false);
      const targetVol = volume > 0 ? volume : 100;
      setVolume(targetVol);
      if (isYouTube) {
        if (ytPlayerRef.current && typeof ytPlayerRef.current.unMute === 'function') {
          ytPlayerRef.current.unMute();
          ytPlayerRef.current.setVolume(targetVol);
        }
        const iframe = ytMountRef.current?.querySelector('iframe');
        if (iframe?.contentWindow) {
          try {
            iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'unMute', args: [] }), '*');
            iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [targetVol] }), '*');
          } catch {}
        }
      } else if (videoRef.current) {
        videoRef.current.muted = false;
        videoRef.current.volume = targetVol / 100;
      }
    } else {
      setIsMuted(true);
      if (isYouTube) {
        if (ytPlayerRef.current && typeof ytPlayerRef.current.mute === 'function') {
          ytPlayerRef.current.mute();
        }
        const iframe = ytMountRef.current?.querySelector('iframe');
        if (iframe?.contentWindow) {
          try {
            iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'mute', args: [] }), '*');
          } catch {}
        }
      } else if (videoRef.current) {
        videoRef.current.muted = true;
      }
    }
  }, [isAudioRestricted, isMuted, isYouTube, scheduleControlsHide, unlockAudioContext, volume]);

  const handleVolumeChange = useCallback(
    (newVal: number) => {
      scheduleControlsHide();
      setVolume(newVal);
      setIsMuted(newVal === 0);
      if (isYouTube) {
        if (ytPlayerRef.current && typeof ytPlayerRef.current.setVolume === 'function') {
          if (newVal === 0) {
            ytPlayerRef.current.mute();
          } else {
            ytPlayerRef.current.unMute();
            ytPlayerRef.current.setVolume(newVal);
          }
        }
        const iframe = ytMountRef.current?.querySelector('iframe');
        if (iframe?.contentWindow) {
          try {
            if (newVal === 0) {
              iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'mute', args: [] }), '*');
            } else {
              iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'unMute', args: [] }), '*');
              iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'setVolume', args: [newVal] }), '*');
            }
          } catch {}
        }
      } else if (videoRef.current) {
        videoRef.current.volume = newVal / 100;
        videoRef.current.muted = newVal === 0;
      }
    },
    [isYouTube, scheduleControlsHide]
  );

  // Control Actions: Captions (CC) Toggle
  const toggleCaptions = useCallback(() => {
    scheduleControlsHide();
    const nextState = !isCaptionsEnabled;
    setIsCaptionsEnabled(nextState);

    // Show temporary status badge inside player
    setCaptionsToast(nextState ? t('captionsOn') : t('captionsOff'));
    setTimeout(() => {
      setCaptionsToast(null);
    }, 2200);

    // Apply to YouTube IFrame player if available
    if (isYouTube && ytPlayerRef.current) {
      try {
        const player = ytPlayerRef.current;
        if (nextState) {
          // Load captions module if available
          if (typeof player.loadModule === 'function') {
            player.loadModule('captions');
            player.loadModule('cc');
          }
          // Enable captions track (auto / default / Bengali / English)
          if (typeof player.setOption === 'function') {
            player.setOption('captions', 'track', { languageCode: language === 'bn' ? 'bn' : 'en' });
            player.setOption('cc', 'track', { languageCode: language === 'bn' ? 'bn' : 'en' });
          }
        } else {
          // Disable captions track
          if (typeof player.unloadModule === 'function') {
            player.unloadModule('captions');
            player.unloadModule('cc');
          }
          if (typeof player.setOption === 'function') {
            player.setOption('captions', 'track', {});
            player.setOption('cc', 'track', {});
          }
        }
      } catch (e) {
        console.warn('YouTube caption toggle notice:', e);
      }
    } else if (videoRef.current) {
      // HTML5 video text tracks
      try {
        const tracks = videoRef.current.textTracks;
        if (tracks && tracks.length > 0) {
          for (let i = 0; i < tracks.length; i++) {
            tracks[i].mode = nextState ? 'showing' : 'disabled';
          }
        }
      } catch (e) {
        console.warn('HTML5 caption toggle notice:', e);
      }
    }
  }, [isCaptionsEnabled, isYouTube, language, scheduleControlsHide, t]);

  // Control Actions: Fullscreen
  const toggleFullscreen = useCallback(async () => {
    scheduleControlsHide();
    if (!containerRef.current) return;
    try {
      const isCurrentlyFs = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement
      );

      if (!isCurrentlyFs && !isFullscreen) {
        try {
          if (containerRef.current.requestFullscreen) {
            await containerRef.current.requestFullscreen({ navigationUI: 'hide' } as any);
          } else if ((containerRef.current as any).webkitRequestFullscreen) {
            await (containerRef.current as any).webkitRequestFullscreen();
          } else if ((containerRef.current as any).mozRequestFullScreen) {
            await (containerRef.current as any).mozRequestFullScreen();
          } else if ((containerRef.current as any).msRequestFullscreen) {
            await (containerRef.current as any).msRequestFullscreen();
          }
        } catch (fsErr) {
          console.warn('Native Fullscreen request notice (using CSS fallback):', fsErr);
        }
        setIsFullscreen(true);
        // Automatically rotate screen to landscape for immersive viewing
        await lockLandscape();
      } else {
        try {
          if (document.exitFullscreen) {
            await document.exitFullscreen();
          } else if ((document as any).webkitExitFullscreen) {
            await (document as any).webkitExitFullscreen();
          } else if ((document as any).mozCancelFullScreen) {
            await (document as any).mozCancelFullScreen();
          } else if ((document as any).msExitFullscreen) {
            await (document as any).msExitFullscreen();
          }
        } catch (exitErr) {
          console.warn('Native Fullscreen exit notice:', exitErr);
        }
        setIsFullscreen(false);
        // Restore standard screen orientation
        await unlockOrientation();
      }
    } catch (e) {
      console.warn('Fullscreen toggle failed:', e);
    }
  }, [isFullscreen, scheduleControlsHide]);

  const handlePointerMoveRef = useRef<((e: PointerEvent | MouseEvent | TouchEvent) => void) | null>(null);
  const handlePointerUpRef = useRef<((e: PointerEvent | MouseEvent | TouchEvent) => void) | null>(null);

  const calculateRatioFromClientX = useCallback((clientX: number) => {
    if (!progressBarRef.current) return 0;
    const rect = progressBarRef.current.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  const stopSeekDragging = useCallback(() => {
    if (!isDraggingSeekRef.current) return;
    isDraggingSeekRef.current = false;

    if (dragRafIdRef.current) {
      cancelAnimationFrame(dragRafIdRef.current);
      dragRafIdRef.current = null;
    }

    if (handlePointerMoveRef.current) {
      window.removeEventListener('pointermove', handlePointerMoveRef.current as any);
      window.removeEventListener('touchmove', handlePointerMoveRef.current as any);
      window.removeEventListener('mousemove', handlePointerMoveRef.current as any);
    }
    if (handlePointerUpRef.current) {
      window.removeEventListener('pointerup', handlePointerUpRef.current as any);
      window.removeEventListener('touchend', handlePointerUpRef.current as any);
      window.removeEventListener('touchcancel', handlePointerUpRef.current as any);
      window.removeEventListener('mouseup', handlePointerUpRef.current as any);
    }

    // Perform ONE reliable seek on release with stored pre-seek playing state
    const finalRatio = latestRatioRef.current;
    const targetSeconds = Math.max(0, Math.min(durationRef.current || 0, finalRatio * (durationRef.current || 0)));
    const wasPlaying = wasPlayingBeforeSeekRef.current;

    seekTo(targetSeconds, wasPlaying);
    setHoverSeekTime(null);
    scheduleControlsHide();
  }, [seekTo, scheduleControlsHide]);

  const handleSeekPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>) => {
      e.stopPropagation();
      scheduleControlsHide();
      if (durationRef.current <= 0 || !progressBarRef.current) return;

      isDraggingSeekRef.current = true;

      // Capture pre-seek playing state
      let playingNow = isPlaying;
      if (isYouTube && ytPlayerRef.current && typeof ytPlayerRef.current.getPlayerState === 'function') {
        try {
          const ytState = ytPlayerRef.current.getPlayerState();
          if (ytState === 1 || ytState === 3) playingNow = true;
          else if (ytState === 2 || ytState === 0) playingNow = false;
        } catch {}
      } else if (videoRef.current) {
        playingNow = !videoRef.current.paused;
      }
      wasPlayingBeforeSeekRef.current = playingNow;

      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      const initialRatio = calculateRatioFromClientX(clientX);
      latestRatioRef.current = initialRatio;

      // Immediately render position via requestAnimationFrame
      updateProgressDOM(initialRatio);

      const onMove = (moveEvt: PointerEvent | MouseEvent | TouchEvent) => {
        if (!isDraggingSeekRef.current) return;
        // Keep controls visible during drag
        if (controlsTimeoutRef.current) {
          clearTimeout(controlsTimeoutRef.current);
          controlsTimeoutRef.current = null;
        }
        setShowControls(true);

        let curX = 0;
        if ('touches' in moveEvt && moveEvt.touches.length > 0) {
          curX = moveEvt.touches[0].clientX;
        } else if ('clientX' in moveEvt) {
          curX = (moveEvt as MouseEvent | PointerEvent).clientX;
        }
        const r = calculateRatioFromClientX(curX);
        latestRatioRef.current = r;

        if (dragRafIdRef.current === null) {
          dragRafIdRef.current = requestAnimationFrame(() => {
            dragRafIdRef.current = null;
            updateProgressDOM(latestRatioRef.current);
          });
        }
      };

      const onUp = () => {
        stopSeekDragging();
      };

      handlePointerMoveRef.current = onMove;
      handlePointerUpRef.current = onUp;

      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('touchmove', onMove, { passive: true });
      window.addEventListener('mousemove', onMove, { passive: true });

      window.addEventListener('pointerup', onUp, { passive: true, once: true });
      window.addEventListener('touchend', onUp, { passive: true, once: true });
      window.addEventListener('touchcancel', onUp, { passive: true, once: true });
      window.addEventListener('mouseup', onUp, { passive: true, once: true });
    },
    [calculateRatioFromClientX, scheduleControlsHide, stopSeekDragging, updateProgressDOM]
  );

  // Clean up dragging listeners and RAF on unmount
  useEffect(() => {
    return () => {
      if (dragRafIdRef.current) {
        cancelAnimationFrame(dragRafIdRef.current);
      }
      if (handlePointerMoveRef.current) {
        window.removeEventListener('pointermove', handlePointerMoveRef.current as any);
        window.removeEventListener('touchmove', handlePointerMoveRef.current as any);
        window.removeEventListener('mousemove', handlePointerMoveRef.current as any);
      }
      if (handlePointerUpRef.current) {
        window.removeEventListener('pointerup', handlePointerUpRef.current as any);
        window.removeEventListener('touchend', handlePointerUpRef.current as any);
        window.removeEventListener('touchcancel', handlePointerUpRef.current as any);
        window.removeEventListener('mouseup', handlePointerUpRef.current as any);
      }
    };
  }, []);

  const handleProgressBarMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!progressBarRef.current || duration <= 0 || isDraggingSeekRef.current) return;
    const rect = progressBarRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const ratio = x / rect.width;
    setHoverSeekTime(ratio * duration);
    setHoverSeekX(x);
  };

  // Double tap / Single tap on video gesture
  const handleVideoAreaTouchOrClick = (e: React.MouseEvent | React.TouchEvent) => {
    const now = Date.now();
    const DOUBLE_TAP_DELAY = 280;
    const clientX = 'touches' in e && e.touches.length > 0 ? e.touches[0].clientX : (e as React.MouseEvent).clientX;

    // Immediately show controls and restart 2.5s timer on tap
    setShowControls(true);
    scheduleControlsHide();

    if (now - lastTapRef.current < DOUBLE_TAP_DELAY) {
      // Double tap detected!
      if (singleTapTimeoutRef.current) {
        clearTimeout(singleTapTimeoutRef.current);
        singleTapTimeoutRef.current = null;
      }

      if (containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        const tapX = clientX - rect.left;
        if (tapX < rect.width * 0.35) {
          skipSeconds(-10);
        } else if (tapX > rect.width * 0.65) {
          skipSeconds(10);
        } else {
          togglePlay();
        }
      }
      lastTapRef.current = 0;
    } else {
      // Single tap: controls already shown immediately and auto-hide scheduled above
      lastTapRef.current = now;
      if (singleTapTimeoutRef.current) {
        clearTimeout(singleTapTimeoutRef.current);
      }
      singleTapTimeoutRef.current = setTimeout(() => {
        if (isSpeedMenuOpen) setIsSpeedMenuOpen(false);
        if (isQualityMenuOpen) setIsQualityMenuOpen(false);
      }, DOUBLE_TAP_DELAY);
    }
  };

  // Keyboard accessibility
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        return;
      }

      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        toggleCaptions();
      } else if (e.key === 'ArrowLeft' || e.key === 'j') {
        e.preventDefault();
        skipSeconds(-10);
      } else if (e.key === 'ArrowRight' || e.key === 'l') {
        e.preventDefault();
        skipSeconds(10);
      } else if (e.key === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (e.key === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'Escape' && isFullscreen) {
        e.preventDefault();
        toggleFullscreen();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay, toggleCaptions, skipSeconds, toggleMute, toggleFullscreen, isFullscreen]);

  // Current Quality display text
  const currentQualityObj =
    availableQualities.find((q) => q.id === selectedQuality) ||
    KNOWN_QUALITY_MAP[selectedQuality] ||
    availableQualities[0] ||
    KNOWN_QUALITY_MAP.auto;

  return (
    <div
      ref={containerRef}
      id="custom-video-player-container"
      onContextMenu={(e) => {
        // Completely disables right-click context menu (No "Copy video URL" or YouTube context)
        e.preventDefault();
        return false;
      }}
      onMouseMove={scheduleControlsHide}
      onTouchStart={() => {
        unlockAudioContext();
        scheduleControlsHide();
      }}
      onClick={unlockAudioContext}
      className={`group relative w-full overflow-hidden bg-black select-none ${
        isFullscreen
          ? '!fixed !inset-0 !z-[9999] !w-full !h-full !min-h-[100dvh] !max-w-none !max-h-none !rounded-none !m-0 !p-0 flex flex-col justify-center bg-black'
          : 'rounded-2xl sm:rounded-3xl'
      } ${className}`}
    >
      {/* Video Canvas Frame */}
      <div
        className={`relative w-full bg-black flex items-center justify-center overflow-hidden ${
          isFullscreen ? 'w-full h-full flex-1' : 'aspect-video'
        }`}
      >
        {hasError ? (
          <div className="flex flex-col items-center justify-center p-6 text-center text-slate-300 z-30 max-w-md mx-auto">
            <AlertCircle className="w-10 h-10 text-amber-400 mb-2 animate-bounce" />
            <p className="text-xs sm:text-sm font-medium mb-3 max-w-xs text-slate-200 leading-relaxed font-mixed">
              {isGoogleDrive
                ? language === 'bn'
                  ? 'ভিডিও লোড করা সম্ভব হয়নি। অনুগ্রহ করে নিশ্চিত করুন গুগল ড্রাইভ ফাইলটি "Anyone with the link → Viewer" হিসেবে শেয়ার করা আছে।'
                  : 'Video could not be loaded. Please check that the Google Drive file is shared as Anyone with the link → Viewer.'
                : t('videoPlayerUnavailable')}
            </p>
            <div className="flex items-center gap-2 flex-wrap justify-center">
              <button
                id="btn-retry-player"
                onClick={() => {
                  setHasError(false);
                  setIsLoading(true);
                  if (isYouTube) {
                    // Trigger re-mount
                    setHasStartedPlayingOnce(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-sm button-text"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('retry')}</span>
              </button>
              {isGoogleDrive && normalizedSource.kind === 'google_drive' ? (
                <a
                  id="btn-open-drive-fallback"
                  href={normalizedSource.originalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-sm button-text"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'গুগল ড্রাইভে খুলুন' : 'Open in Google Drive'}</span>
                </a>
              ) : isExternalPlayer ? (
                <a
                  id="btn-open-external-fallback"
                  href={videoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-sm button-text"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'ব্রাউজারে খুলুন' : 'Open in Browser'}</span>
                </a>
              ) : null}
            </div>
          </div>
        ) : isGoogleDrive && googleDriveUrl ? (
          /* Google Drive Stream: Official Google Drive Preview player embedded inside responsive wrapper */
          <div className="relative w-full h-full bg-black flex items-center justify-center overflow-hidden">
            <iframe
              id="google-drive-preview-iframe"
              src={googleDriveUrl}
              title={title || 'Google Drive Lecture'}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
              onLoad={() => {
                setIsLoading(false);
                setHasError(false);
              }}
              onError={() => {
                setHasError(true);
                setIsLoading(false);
              }}
              className="w-full h-full border-0 pointer-events-auto select-none"
            />
          </div>
        ) : isHostedPlayer ? (
          /* Hosted Video Player (Vidinfra, Bunny, Vimeo) with native HTML5 player & query parameters intact */
          <div className="relative w-full h-full bg-black flex items-center justify-center overflow-hidden">
            <iframe
              id={`hosted-player-${normalizedSource.provider}`}
              src={normalizedSource.playerUrl}
              title={title || 'Lecture Video Player'}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
              loading="lazy"
              onLoad={() => {
                setIsLoading(false);
                setHasError(false);
              }}
              onError={() => {
                setHasError(true);
                setIsLoading(false);
              }}
              className="w-full h-full border-0 pointer-events-auto select-none"
            />
          </div>
        ) : (isDirectVideo || isGoogleDrive) && !directVideoFailed ? (
          /* Direct HTML5 video source (Gemini Storage, Google Cloud, Firebase Storage, direct MP4 / HLS, or Google Drive stream) */
          <video
            ref={videoRef}
            src={isHls && Hls.isSupported() ? undefined : (isGoogleDrive ? googleDriveStreamUrl : videoUrl)}
            playsInline
            controls={false}
            disablePictureInPicture
            onEnded={() => {
              setIsPlaying(false);
              if (onEnded) onEnded();
            }}
            onTimeUpdate={() => {
              if (videoRef.current && !isDraggingSeekRef.current && !isSeekingRef.current) {
                setCurrentTime(videoRef.current.currentTime);
                setDuration(videoRef.current.duration || 0);
              }
            }}
            onProgress={() => {
              if (videoRef.current && videoRef.current.buffered.length > 0) {
                const end = videoRef.current.buffered.end(videoRef.current.buffered.length - 1);
                const dur = videoRef.current.duration;
                if (dur > 0) setBufferedPercent(Math.round((end / dur) * 100));
              }
            }}
            onWaiting={() => setIsBuffering(true)}
            onPlaying={() => {
              setIsBuffering(false);
              setIsPlaying(true);
              setHasStartedPlayingOnce(true);
              isSeekingRef.current = false;
              if (seekTimeoutRef.current) clearTimeout(seekTimeoutRef.current);
              if (videoRef.current && !isMuted) {
                videoRef.current.muted = false;
                videoRef.current.volume = Math.max(0, Math.min(1, (volume || 100) / 100));
              }
            }}
            onPause={() => setIsPlaying(false)}
            onLoadedMetadata={() => {
              setIsLoading(false);
              if (videoRef.current) {
                setDuration(videoRef.current.duration || 0);
                videoRef.current.playbackRate = playbackSpeed;
                videoRef.current.volume = isMuted ? 0 : Math.max(0, Math.min(1, (volume || 100) / 100));
                videoRef.current.muted = isMuted;

                // Detect native video resolution for direct MP4/WebM video
                if (!isHls && videoRef.current.videoHeight > 0) {
                  const nativeHeight = videoRef.current.videoHeight;
                  const nativeOption = getQualityOptionByHeight(nativeHeight);
                  // Filter standard direct qualities that are <= nativeHeight
                  const supportedLevels = STANDARD_DIRECT_QUALITIES.filter(
                    (q) => {
                      const h = parseInt(q.id.replace('p', ''), 10);
                      return !isNaN(h) && h <= nativeHeight;
                    }
                  );
                  const hasNativeInList = supportedLevels.some(
                    (q) => q.id === nativeOption.id
                  );
                  const finalLevels = hasNativeInList
                    ? supportedLevels
                    : [nativeOption, ...supportedLevels].sort(
                        (a, b) =>
                          parseInt(b.id.replace('p', ''), 10) -
                          parseInt(a.id.replace('p', ''), 10)
                      );

                  setAvailableQualities([KNOWN_QUALITY_MAP.auto, ...finalLevels]);
                }
              }
            }}
            onLoadedData={() => {
              setIsLoading(false);
              if (videoRef.current) {
                setDuration(videoRef.current.duration || 0);
                videoRef.current.volume = isMuted ? 0 : Math.max(0, Math.min(1, (volume || 100) / 100));
                videoRef.current.muted = isMuted;
              }
            }}
            onCanPlay={() => {
              setIsLoading(false);
              if (videoRef.current && !isMuted) {
                videoRef.current.muted = false;
                videoRef.current.volume = Math.max(0, Math.min(1, (volume || 100) / 100));
              }
            }}
            onError={() => {
              if (isHls && Hls.isSupported()) {
                return;
              }
              // Gracefully switch to iframe preview fallback if direct HTML5 video / Google Drive stream fails
              console.warn('Direct HTML5 / Google Drive stream playback failed, switching to preview iframe fallback');
              setDirectVideoFailed(true);
            }}
            className="w-full h-full object-contain pointer-events-none select-none"
          />
        ) : isGoogleDrive && directVideoFailed ? (
          /* Google Drive Iframe Preview Fallback */
          <div className="relative w-full h-full bg-black flex items-center justify-center overflow-hidden">
            <iframe
              src={googleDrivePreviewUrl}
              title={title || 'Google Drive Video'}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
              onLoad={() => {
                setIsLoading(false);
                setHasError(false);
              }}
              onError={() => {
                setHasError(true);
                setIsLoading(false);
              }}
              className="w-full h-full border-0 pointer-events-auto select-none"
            />
          </div>
        ) : isYouTube && ytData?.videoId ? (
          /* YouTube Stream: Scale slightly and shield from native controls/watermark overlays */
          <div className="relative w-full h-full select-none overflow-hidden flex items-center justify-center">
            <div
              ref={ytMountRef}
              className="w-full h-full scale-[1.04] transform origin-center select-none pointer-events-none [&>iframe]:w-full [&>iframe]:h-full [&>iframe]:border-0 [&>iframe]:pointer-events-none"
            />
          </div>
        ) : (
          /* Universal fallback for any custom video / CDN / web stream */
          <div className="relative w-full h-full bg-black flex items-center justify-center overflow-hidden">
            <iframe
              src={normalizedSource.kind === 'iframe' ? normalizedSource.embedUrl : videoUrl}
              title={title || 'Video Stream'}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
              onLoad={() => {
                setIsLoading(false);
                setHasError(false);
              }}
              onError={() => {
                setHasError(true);
                setIsLoading(false);
              }}
              className="w-full h-full border-0 pointer-events-auto select-none"
            />
          </div>
        )}

        {/* Transparent Click & Gesture Interceptor Layer for YouTube & Direct HTML5 Video to control playback via custom controls */}
        {!hasError && !isExternalPlayer && (!directVideoFailed || isYouTube) && (
          <div
            id="video-gesture-shield"
            onClick={handleVideoAreaTouchOrClick}
            className="absolute inset-0 z-10 cursor-pointer select-none"
            title=""
          />
        )}

        {/* Double-tap Skip Animated Feedback Indicator */}
        {skipFeedback && (
          <div
            className={`absolute top-1/2 -translate-y-1/2 z-20 pointer-events-none flex flex-col items-center justify-center transition-all ${
              skipFeedback === 'left' ? 'left-8' : 'right-8'
            }`}
          >
            <div className="px-3.5 py-2 rounded-full bg-slate-900/90 backdrop-blur-md text-white border border-blue-500/30 shadow-xl flex items-center gap-1.5 animate-scaleIn">
              {skipFeedback === 'left' ? (
                <>
                  <RotateCcw className="w-4 h-4 text-blue-400 animate-spin-reverse" />
                  <span className="text-xs font-semibold font-mono text-blue-300">-10s</span>
                </>
              ) : (
                <>
                  <span className="text-xs font-semibold font-mono text-blue-300">+10s</span>
                  <RotateCw className="w-4 h-4 text-blue-400 animate-spin" />
                </>
              )}
            </div>
          </div>
        )}

        {/* Captions Status Pill Toast */}
        {captionsToast && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-25 pointer-events-none">
            <div className="px-3 py-1 rounded-full bg-slate-950/80 backdrop-blur-md border border-white/10 text-white text-xs font-medium shadow-lg flex items-center gap-2 animate-fadeIn">
              <Subtitles className={`w-3.5 h-3.5 ${isCaptionsEnabled ? 'text-blue-400' : 'text-slate-400'}`} />
              <span className="font-mixed text-[11px]">{captionsToast}</span>
            </div>
          </div>
        )}

        {/* Force Unmute Floating Sound Button (Appears if audio was auto-muted by browser or player is muted during playback) */}
        {isPlaying && (isMuted || isAudioRestricted) && (
          <div className="absolute top-4 right-4 z-30 pointer-events-auto">
            <button
              type="button"
              id="btn-player-force-unmute"
              onClick={forceUnmuteAudio}
              className="px-3.5 py-1.5 rounded-full bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs shadow-lg flex items-center gap-1.5 cursor-pointer border border-blue-400/40 active:scale-95 transition-all"
            >
              <Volume2 className="w-3.5 h-3.5 text-white animate-pulse" />
              <span className="font-mixed">
                {language === 'bn' ? 'সাউন্ড চালু করুন' : 'Unmute audio'}
              </span>
            </button>
          </div>
        )}

        {/* Loading / Buffering Spinner */}
        {(isLoading || isBuffering) && !hasError && (
          <div className="absolute inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center pointer-events-none z-20 transition-opacity">
            <div className="w-10 h-10 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
          </div>
        )}

        {/* Single Center Play / Pause Indicator (Clean circular blue button with white play icon) */}
        {!isExternalPlayer && !isLoading && !isPlaying && !hasError && (
          <div
            onClick={togglePlay}
            className="absolute inset-0 z-20 flex flex-col items-center justify-center p-4 cursor-pointer bg-black/40 backdrop-blur-[2px] transition-all group/centerplay"
          >
            <button
              id="center-play-button"
              type="button"
              aria-label="Play video"
              data-glow="blue"
              data-glow-level={3}
              className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center transition-all transform active:scale-95 group-hover/centerplay:scale-105 cursor-pointer border border-blue-400/40 glow-control"
            >
              <Play className="w-6 h-6 sm:w-7 sm:h-7 fill-white translate-x-0.5" />
            </button>
            {title && !hasStartedPlayingOnce && (
              <p className="mt-3 text-xs sm:text-sm font-medium text-white/90 drop-shadow line-clamp-1 max-w-sm text-center font-mixed pointer-events-none">
                {title}
              </p>
            )}
          </div>
        )}

        {/* Minimal Top Header Info Overlay (Google Drive style - clean & unobtrusive) */}
        <div
          className={`absolute top-0 inset-x-0 z-20 px-3 py-2.5 sm:px-4 sm:py-3 bg-gradient-to-b from-black/80 via-black/40 to-transparent flex items-center justify-between pointer-events-none transition-opacity duration-300 ${
            showControls ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div className="flex items-center gap-2 max-w-[80%] min-w-0 pointer-events-auto">
            {title && (
              <span className="text-xs sm:text-sm text-white/90 font-medium truncate drop-shadow-sm font-mixed">
                {title}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 pointer-events-auto">
            {videoUrl && (
              <button
                type="button"
                id="btn-player-test-source"
                onClick={(e) => {
                  e.stopPropagation();
                  openSafeExternalUrl(videoUrl);
                }}
                title={language === 'bn' ? 'ব্রাউজারে খুলুন' : 'Open in new tab'}
                className="p-1.5 rounded-lg bg-black/40 hover:bg-white/10 text-white/70 hover:text-white transition-colors cursor-pointer text-xs flex items-center gap-1"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Bottom Control Bar Overlay (Clean Google Drive / iframe video player style with Nexora Blue accents) */}
        {!isExternalPlayer && (
          <div
            className={`absolute bottom-0 inset-x-0 z-20 px-3 pb-2.5 pt-6 sm:px-4 sm:pb-3 bg-gradient-to-t from-black/90 via-black/60 to-transparent pointer-events-auto transition-all duration-300 ease-out space-y-1.5 ${
              showControls ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1 pointer-events-none'
            }`}
          >
            {/* Progress / Seek Bar with hover timestamp tooltip */}
            <div
              ref={progressBarRef}
              onPointerDown={handleSeekPointerDown}
              onMouseMove={handleProgressBarMouseMove}
              onMouseLeave={() => {
                if (!isDraggingSeekRef.current) setHoverSeekTime(null);
              }}
              className="group/track relative w-full h-1.5 hover:h-2 bg-white/20 hover:bg-white/30 rounded-full cursor-pointer transition-all flex items-center touch-none select-none"
            >
              {/* Hover timestamp tooltip */}
              {hoverSeekTime !== null && (
                <div
                  className="absolute bottom-full mb-2 -translate-x-1/2 px-2 py-0.5 rounded bg-slate-950/95 text-white text-[10px] font-mono border border-white/10 pointer-events-none shadow-lg z-30"
                  style={{ left: `${hoverSeekX}px` }}
                >
                  {formatTime(hoverSeekTime)}
                </div>
              )}

              {/* Buffered track */}
              <div
                className="absolute left-0 top-0 bottom-0 bg-white/30 rounded-full transition-all"
                style={{ width: `${bufferedPercent}%` }}
              />
              {/* Played progress fill (Nexora Blue) */}
              <div
                ref={progressFillRef}
                className="absolute left-0 top-0 bottom-0 bg-blue-500 rounded-full will-change-[width]"
                style={{ width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }}
              />
              {/* Seek Thumb */}
              <div
                ref={progressThumbRef}
                className="absolute w-3.5 h-3.5 rounded-full bg-blue-400 shadow-md border border-white/40 transform -translate-x-1/2 scale-0 group-hover/track:scale-100 group-active/track:scale-100 transition-transform will-change-[left]"
                style={{ left: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }}
              />
            </div>

            {/* Controls Bottom Row: Play, Skip, Time, Volume, Speed, Quality, Fullscreen */}
            <div className="flex items-center justify-between gap-2 text-white/90">
              {/* Left Controls: Play/Pause, Skip -10s, Skip +10s, Time */}
              <div className="flex items-center gap-1 sm:gap-1.5">
                {/* Play / Pause Toggle */}
                <button
                  id="btn-player-play-pause"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="p-1 sm:p-1.5 rounded-lg hover:bg-white/10 text-white active:scale-95 transition-all cursor-pointer"
                >
                  {isPlaying ? (
                    <Pause className="w-4 h-4 sm:w-5 sm:h-5 fill-white" />
                  ) : (
                    <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-white translate-x-0.5" />
                  )}
                </button>

                {/* Skip Backward 10 seconds */}
                <button
                  id="btn-player-skip-backward"
                  onClick={() => skipSeconds(-10)}
                  title={t('skipBackward')}
                  aria-label={t('skipBackward')}
                  className="p-1 sm:p-1.5 rounded-lg hover:bg-white/10 text-white/80 hover:text-white active:scale-95 transition-all cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>

                {/* Skip Forward 10 seconds */}
                <button
                  id="btn-player-skip-forward"
                  onClick={() => skipSeconds(10)}
                  title={t('skipForward')}
                  aria-label={t('skipForward')}
                  className="p-1 sm:p-1.5 rounded-lg hover:bg-white/10 text-white/80 hover:text-white active:scale-95 transition-all cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>

                {/* Volume Slider & Mute Toggle */}
                <div className="relative group/vol flex items-center ml-0.5">
                  <button
                    id="btn-player-mute-toggle"
                    onClick={toggleMute}
                    aria-label={isMuted ? 'Unmute' : 'Mute'}
                    className="p-1 sm:p-1.5 rounded-lg hover:bg-white/10 text-white/80 hover:text-white active:scale-95 transition-all cursor-pointer"
                  >
                    {isMuted || volume === 0 ? (
                      <VolumeX className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-rose-400" />
                    ) : volume < 50 ? (
                      <Volume1 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    )}
                  </button>

                  {/* Horizontal volume slider on hover */}
                  <div className="w-0 group-hover/vol:w-14 sm:group-hover/vol:w-16 transition-all duration-200 overflow-hidden flex items-center pr-1">
                    <input
                      id="input-player-volume"
                      type="range"
                      min="0"
                      max="100"
                      value={isMuted ? 0 : volume}
                      onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      className="w-12 sm:w-14 h-1 bg-white/30 rounded-lg appearance-none cursor-pointer accent-blue-500"
                    />
                  </div>
                </div>

                {/* Current Time / Duration */}
                <div className="flex items-center gap-1 text-[11px] font-mono text-white/80 ml-1 select-none">
                  <span ref={timeCurrentRef} className="text-white font-medium">{formatTime(currentTime)}</span>
                  <span className="text-white/40">/</span>
                  <span>{formatTime(duration)}</span>
                </div>
              </div>

              {/* Right Controls: Speed Selector, Quality Selector, Fullscreen */}
              <div className="flex items-center gap-0.5 sm:gap-1">
                {/* Playback Speed Menu Button */}
                <div className="relative">
                  <button
                    id="btn-player-speed-menu"
                    onClick={() => {
                      setIsSpeedMenuOpen(!isSpeedMenuOpen);
                      setIsQualityMenuOpen(false);
                    }}
                    title={t('playbackSpeed')}
                    className="px-1.5 py-1 rounded-md hover:bg-white/10 text-[11px] font-mono font-medium text-white/80 hover:text-white flex items-center gap-0.5 cursor-pointer transition-colors"
                  >
                    <span>{playbackSpeed === 1 ? '1x' : `${playbackSpeed}x`}</span>
                  </button>

                  {/* Speed Dropdown Menu */}
                  {isSpeedMenuOpen && (
                    <div
                      className="absolute bottom-full right-0 mb-2 w-32 rounded-xl bg-slate-950/95 backdrop-blur-md border border-white/10 shadow-xl p-1 z-30 space-y-0.5 animate-fadeIn text-xs"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="px-2 py-1 text-[10px] font-medium text-slate-400 border-b border-white/10 mb-0.5">
                        {t('playbackSpeed')}
                      </div>
                      {SPEED_OPTIONS.map((spd) => (
                        <button
                          key={spd}
                          onClick={() => handleSpeedSelect(spd)}
                          className={`w-full px-2 py-1 rounded-lg text-left text-xs flex items-center justify-between cursor-pointer transition-colors ${
                            playbackSpeed === spd
                              ? 'bg-blue-600/30 text-blue-400 font-semibold'
                              : 'hover:bg-white/10 text-white/80'
                          }`}
                        >
                          <span className="font-mono">{spd === 1 ? '1.0x (Normal)' : `${spd}x`}</span>
                          {playbackSpeed === spd && <Check className="w-3 h-3 text-blue-400" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Video Quality Menu Button */}
                <div className="relative">
                  <button
                    id="btn-player-quality-menu"
                    onClick={() => {
                      setIsQualityMenuOpen(!isQualityMenuOpen);
                      setIsSpeedMenuOpen(false);
                    }}
                    title={t('videoQuality')}
                    className="px-1.5 py-1 rounded-md hover:bg-white/10 text-[11px] font-mono font-medium text-white/80 hover:text-white flex items-center gap-0.5 cursor-pointer transition-colors"
                  >
                    <span>{currentQualityObj.badge}</span>
                  </button>

                  {/* Quality Dropdown Menu */}
                  {isQualityMenuOpen && (
                    <div
                      className="absolute bottom-full right-0 mb-2 w-40 rounded-xl bg-slate-950/95 backdrop-blur-md border border-white/10 shadow-xl p-1 z-30 space-y-0.5 animate-fadeIn text-xs"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="px-2 py-1 text-[10px] font-medium text-slate-400 border-b border-white/10 mb-0.5">
                        {t('videoQuality')}
                      </div>
                      {availableQualities.map((opt) => (
                        <button
                          key={opt.id}
                          onClick={() => handleQualitySelect(opt.id)}
                          className={`w-full px-2 py-1 rounded-lg text-left text-xs flex items-center justify-between cursor-pointer transition-colors ${
                            selectedQuality === opt.id
                              ? 'bg-blue-600/30 text-blue-400 font-semibold'
                              : 'hover:bg-white/10 text-white/80'
                          }`}
                        >
                          <span className="font-mixed">{opt.label}</span>
                          {selectedQuality === opt.id && <Check className="w-3 h-3 text-blue-400" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Captions / Subtitles (CC) Toggle Button */}
                <button
                  id="btn-player-captions-toggle"
                  onClick={toggleCaptions}
                  title={isCaptionsEnabled ? t('captionsOn') : t('captionsOff')}
                  aria-label={t('captions')}
                  className={`p-1 sm:p-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-0.5 active:scale-95 ${
                    isCaptionsEnabled
                      ? 'text-blue-400'
                      : 'text-white/60 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <Subtitles className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>

                {/* Fullscreen Button */}
                <button
                  id="btn-player-fullscreen-toggle"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                  className="p-1 sm:p-1.5 rounded-lg hover:bg-white/10 text-white/80 hover:text-white active:scale-95 transition-all cursor-pointer"
                >
                  {isFullscreen ? (
                    <Minimize className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-400" />
                  ) : (
                    <Maximize className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
