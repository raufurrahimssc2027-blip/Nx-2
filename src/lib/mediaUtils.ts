/**
 * Utility functions for handling media URLs, especially Google Drive image/video links.
 * Converts Google Drive sharing links to direct high-quality thumbnail/image URLs and preview streams.
 */

export const DEFAULT_COURSE_THUMBNAIL = 'https://images.unsplash.com/photo-1636466497217-26a8cbeaf0aa?w=800&auto=format&fit=crop&q=80';

/**
 * Extracts Google Drive File ID from all common link formats:
 * - https://drive.google.com/file/d/FILE_ID/view?usp=sharing
 * - https://drive.google.com/file/d/FILE_ID/view
 * - https://drive.google.com/file/d/FILE_ID/preview
 * - https://drive.google.com/file/d/FILE_ID/edit
 * - https://drive.google.com/file/d/FILE_ID
 * - https://drive.google.com/file/u/0/d/FILE_ID/view
 * - https://drive.google.com/file/u/1/d/FILE_ID/view
 * - https://drive.google.com/file/FILE_ID/preview
 * - https://drive.google.com/file/FILE_ID
 * - https://drive.google.com/open?id=FILE_ID
 * - https://drive.google.com/uc?id=FILE_ID
 * - https://drive.google.com/uc?export=download&id=FILE_ID
 * - https://drive.google.com/uc?export=view&id=FILE_ID
 * - https://docs.google.com/file/d/FILE_ID/edit
 * - https://drive.google.com/thumbnail?id=FILE_ID
 * - https://lh3.googleusercontent.com/d/FILE_ID
 * - Or raw File ID string (15-65 chars)
 */
export function extractGoogleDriveFileId(url: string, sourceType?: string): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  // 1. Match /file/(u/\d+/)?d/FILE_ID or /d/FILE_ID (Most standard Google Drive sharing links)
  const fileDMatch = trimmed.match(/(?:\/file(?:\/u\/\d+)?\/d\/|\/d\/)([a-zA-Z0-9_-]{15,65})/i);
  if (fileDMatch && fileDMatch[1]) {
    return fileDMatch[1];
  }

  // 2. Match /file/FILE_ID (without /d/) e.g. drive.google.com/file/FILE_ID/preview
  const fileDirectMatch = trimmed.match(/\/file\/([a-zA-Z0-9_-]{15,65})(?:\/|\?|$)/i);
  if (fileDirectMatch && fileDirectMatch[1] && !fileDirectMatch[1].startsWith('u/')) {
    return fileDirectMatch[1];
  }

  // 3. Match id=FILE_ID query parameter (e.g. open?id=..., uc?id=..., thumbnail?id=...)
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{15,65})/i);
  if (idParamMatch && idParamMatch[1]) {
    return idParamMatch[1];
  }

  // 4. Match googleusercontent.com/d/FILE_ID
  const userContentMatch = trimmed.match(/googleusercontent\.com\/d\/([a-zA-Z0-9_-]{15,65})/i);
  if (userContentMatch && userContentMatch[1]) {
    return userContentMatch[1];
  }

  // 5. If URL is on drive.google.com or docs.google.com, extract any valid ID segment
  const isDriveDomain = trimmed.includes('drive.google.com') || trimmed.includes('docs.google.com');
  if (isDriveDomain) {
    const genericMatch = trimmed.match(/([a-zA-Z0-9_-]{25,60})/);
    if (
      genericMatch &&
      genericMatch[1] &&
      !['drive', 'google', 'preview', 'sharing', 'view', 'download', 'edit', 'folder'].includes(
        genericMatch[1].toLowerCase()
      )
    ) {
      return genericMatch[1];
    }
  }

  // 6. Raw Google Drive ID string (typically 25-50 chars alphanumeric + - + _) when sourceType indicates drive
  if (sourceType === 'google_drive' && /^[a-zA-Z0-9_-]{20,60}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Checks if a given URL is a Google Drive URL or File ID
 */
export function isGoogleDriveUrl(url: string, sourceType?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  return Boolean(extractGoogleDriveFileId(url, sourceType));
}

/**
 * Converts any Google Drive link to a direct high-resolution image URL.
 * Uses Google's official fast thumbnail CDN (sz=w1000) that doesn't trigger
 * rate limiting or virus scan interstitials.
 */
export function formatGoogleDriveImageUrl(url: string, size: number = 1000): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  const fileId = extractGoogleDriveFileId(trimmed);

  if (fileId) {
    return `https://drive.google.com/thumbnail?id=${fileId}&sz=w${size}`;
  }

  return trimmed;
}

/**
 * Returns the Google Drive official embeddable preview stream URL (file/d/FILE_ID/preview)
 */
export function getGoogleDrivePreviewUrl(url: string, sourceType?: string): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  const fileId = extractGoogleDriveFileId(trimmed, sourceType);
  if (fileId) {
    return `https://drive.google.com/file/d/${fileId}/preview`;
  }
  return trimmed;
}

/**
 * Returns the original Google Drive view URL for fallback opening in Google Drive
 */
export function getGoogleDriveOriginalUrl(url: string, sourceType?: string): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  const fileId = extractGoogleDriveFileId(trimmed, sourceType);
  if (fileId) {
    return `https://drive.google.com/file/d/${fileId}/view?usp=sharing`;
  }
  return trimmed;
}

const directImageUrlCache = new Map<string, string>();
export const loadedThumbnailUrlCache = new Set<string>();
export const failedThumbnailUrlCache = new Set<string>();
const preloadedUrlCache = new Set<string>();

/**
 * Returns an effective image URL, auto-formatting Google Drive links
 * and providing a safe fallback if empty. Cached for O(1) repeated card renders.
 */
export function getDirectImageUrl(
  url?: string | null,
  fallback: string = DEFAULT_COURSE_THUMBNAIL,
  size: number = 1000
): string {
  const trimmed = url?.trim() || '';
  if (!trimmed) return fallback;
  const cacheKey = `${size}::${trimmed}`;
  const cached = directImageUrlCache.get(cacheKey);
  if (cached) return cached;

  const resolved = formatGoogleDriveImageUrl(trimmed, size);
  if (directImageUrlCache.size > 500) {
    directImageUrlCache.clear();
  }
  directImageUrlCache.set(cacheKey, resolved);
  return resolved;
}

/**
 * Preloads course thumbnails into the browser image cache and pre-decodes bitmaps
 * so both above-the-fold and scrolled thumbnails render instantaneously.
 */
export function preloadCourseThumbnails(
  rawUrls: Array<string | null | undefined>,
  size: number = 640,
  highPriority: boolean = false
): void {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return;
  for (let i = 0; i < rawUrls.length; i++) {
    const resolved = getDirectImageUrl(rawUrls[i], DEFAULT_COURSE_THUMBNAIL, size);
    if (!resolved || preloadedUrlCache.has(resolved) || loadedThumbnailUrlCache.has(resolved)) {
      continue;
    }
    preloadedUrlCache.add(resolved);
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    if (highPriority) {
      try {
        (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = 'high';
      } catch {}
    }
    img.onload = () => {
      loadedThumbnailUrlCache.add(resolved);
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {});
      }
    };
    img.onerror = () => {
      failedThumbnailUrlCache.add(resolved);
    };
    img.src = resolved;
  }
}

if (typeof window !== 'undefined' && typeof Image !== 'undefined') {
  preloadCourseThumbnails([DEFAULT_COURSE_THUMBNAIL], 640, false);
}

/**
 * Parsed YouTube details
 */
export interface YouTubeVideoDetails {
  videoId: string;
  startTime?: string;
}

/**
 * Parses YouTube Video ID and optional start timestamp from various YouTube URL formats:
 * - watch?v=ID
 * - youtu.be/ID
 * - embed/ID
 * - live/ID
 * - shorts/ID
 * - v/ID
 * - 11 character direct ID
 */
export function parseYouTubeUrl(url: string): YouTubeVideoDetails | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  let videoId = '';
  let startTime: string | undefined = undefined;

  try {
    const urlObj = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const t = urlObj.searchParams.get('t') || urlObj.searchParams.get('start');
    if (t) {
      startTime = t.replace('s', '');
    }
  } catch {
    // Continue with regex if URL constructor fails
  }

  // Pattern 1: youtu.be/<id>
  const shortMatch = trimmed.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
  if (shortMatch) {
    videoId = shortMatch[1];
  }

  // Pattern 2: youtube.com/watch?v=<id>, embed/<id>, live/<id>, shorts/<id>
  if (!videoId) {
    const fullMatch = trimmed.match(
      /(?:youtube(?:-nocookie)?\.com\/(?:watch\?.*v=|v\/|embed\/|live\/|shorts\/))([a-zA-Z0-9_-]{11})/
    );
    if (fullMatch) {
      videoId = fullMatch[1];
    }
  }

  // Pattern 3: direct 11-char ID
  if (!videoId && /^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    videoId = trimmed;
  }

  return videoId ? { videoId, startTime } : null;
}

/**
 * Checks if a URL is an M3U8 / HLS stream
 */
export function isHlsUrl(url: string, sourceType?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const lower = url.trim().toLowerCase();
  if (lower.includes('/embed/')) return false;
  if (sourceType === 'mediadelivery' && lower.includes('.m3u8')) return true;
  return (
    lower.includes('.m3u8') ||
    lower.includes('/hls/') ||
    lower.includes('playlist.m3u8')
  );
}

/**
 * Checks if a given URL is a Vidinfra hosted video player URL:
 * e.g. https://player.vidinfra.com/67ffe06f-ca94-4c8d-a450-6e7eee26a702/default/d5fcc6f5-cf0d-4e05-8988-3a6a95f3eff9?autoplay=false&loop=false&muted=false&controls=true&preload=true
 */
export function isVidinfraUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.includes('player.vidinfra.com') ||
    trimmed.includes('vidinfra.com/player') ||
    trimmed.includes('.vidinfra.com')
  );
}

/**
 * Checks if a URL is an external hosted video player with self-contained HTML5 controls:
 * - Vidinfra: player.vidinfra.com/...
 * - Bunny Stream: iframe.mediadelivery.net/...
 * - Vimeo Player: player.vimeo.com/...
 */
export function isHostedPlayerUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim().toLowerCase();
  return (
    isVidinfraUrl(trimmed) ||
    trimmed.includes('iframe.mediadelivery.net') ||
    trimmed.includes('mediadelivery.net/play') ||
    trimmed.includes('player.vimeo.com')
  );
}

/**
 * Checks if a URL is a direct media file, HLS stream, or Gemini/Google Cloud/Firebase storage link.
 * Strictly guarantees that hosted web players (Vidinfra, Bunny, Vimeo) and Google Drive pages
 * are NEVER mistakenly classified as direct MP4/HLS/DASH media files.
 */
export function isDirectMediaUrl(url: string, sourceType?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const lower = url.trim().toLowerCase();
  // Never treat Vidinfra, hosted players, or Google Drive pages as direct video files
  if (isHostedPlayerUrl(lower) || isGoogleDriveUrl(lower, sourceType)) return false;
  if (lower.includes('/embed/')) return false;
  if (sourceType === 'direct_video' || sourceType === 'direct_mp4') return true;
  return (
    lower.includes('.mp4') ||
    lower.includes('.webm') ||
    lower.includes('.mkv') ||
    lower.includes('.mov') ||
    lower.includes('.m4v') ||
    lower.includes('.ogv') ||
    lower.includes('.m3u8') ||
    lower.includes('/hls/') ||
    lower.includes('storage.googleapis.com') ||
    lower.includes('firebasestorage.googleapis.com') ||
    lower.includes('generativelanguage.googleapis.com') ||
    lower.startsWith('blob:') ||
    lower.startsWith('data:video')
  );
}

/**
 * Normalized video source representation
 */
export type NormalizedVideoSource =
  | {
      kind: 'google_drive';
      fileId: string;
      streamUrl: string;
      previewUrl: string;
      originalUrl: string;
      rawUrl: string;
    }
  | {
      kind: 'youtube';
      videoId: string;
      startTime?: string;
      rawUrl: string;
    }
  | {
      kind: 'hosted_player';
      playerUrl: string;
      rawUrl: string;
      provider: 'vidinfra' | 'mediadelivery' | 'vimeo' | 'generic';
    }
  | {
      kind: 'direct';
      isHls: boolean;
      streamUrl: string;
      rawUrl: string;
    }
  | {
      kind: 'iframe';
      embedUrl: string;
      rawUrl: string;
    };

/**
 * Single source-type detection/normalization function:
 * - Google Drive → Google Drive direct stream (Nexora video player control) with preview iframe fallback
 * - Vidinfra → Vidinfra hosted web player iframe (preserving all query parameters verbatim)
 * - Bunny / Vimeo → External hosted player iframe
 * - YouTube → YouTube IFrame player (with custom Nexora controls)
 * - Direct video file (MP4, WebM, HLS M3U8, Cloud Storage) → HTML5 video player
 * - Custom Embed / External Iframe → Universal iframe player
 */
export function detectAndNormalizeVideoSource(
  url: string,
  sourceType?: string
): NormalizedVideoSource {
  const trimmed = (url || '').trim();

  // 1. Google Drive detection: check before YouTube or direct media
  const driveFileId = extractGoogleDriveFileId(trimmed, sourceType);
  if (driveFileId) {
    return {
      kind: 'google_drive',
      fileId: driveFileId,
      streamUrl: `https://drive.google.com/uc?export=download&id=${driveFileId}`,
      previewUrl: `https://drive.google.com/file/d/${driveFileId}/preview`,
      originalUrl: `https://drive.google.com/file/d/${driveFileId}/view?usp=sharing`,
      rawUrl: trimmed,
    };
  }

  // 2. Vidinfra or other hosted players (preserves exact full URL with all query parameters)
  if (isHostedPlayerUrl(trimmed) || sourceType === 'vidinfra' || sourceType === 'mediadelivery') {
    let safeUrl = trimmed;
    if (!/^https?:\/\//i.test(safeUrl)) {
      safeUrl = `https://${safeUrl}`;
    }
    const isVid = isVidinfraUrl(trimmed) || sourceType === 'vidinfra';
    const isBunny = trimmed.includes('mediadelivery') || sourceType === 'mediadelivery';
    const isVim = trimmed.includes('vimeo');
    return {
      kind: 'hosted_player',
      playerUrl: safeUrl,
      rawUrl: trimmed,
      provider: isVid ? 'vidinfra' : isBunny ? 'mediadelivery' : isVim ? 'vimeo' : 'generic',
    };
  }

  // 3. YouTube detection
  const ytDetails = parseYouTubeUrl(trimmed);
  if (ytDetails?.videoId) {
    return {
      kind: 'youtube',
      videoId: ytDetails.videoId,
      startTime: ytDetails.startTime,
      rawUrl: trimmed,
    };
  }

  // 4. Direct HTML5 media detection (MP4, WebM, HLS M3U8, Google Storage, etc.)
  if (isDirectMediaUrl(trimmed, sourceType)) {
    const isHls = isHlsUrl(trimmed, sourceType);
    return {
      kind: 'direct',
      isHls,
      streamUrl: trimmed,
      rawUrl: trimmed,
    };
  }

  // 5. Universal iframe embed fallback
  let safeEmbed = trimmed;
  if (
    !/^https?:\/\//i.test(safeEmbed) &&
    !safeEmbed.startsWith('/') &&
    !safeEmbed.startsWith('blob:') &&
    !safeEmbed.startsWith('data:')
  ) {
    safeEmbed = `https://${safeEmbed}`;
  }
  return {
    kind: 'iframe',
    embedUrl: safeEmbed,
    rawUrl: trimmed,
  };
}

