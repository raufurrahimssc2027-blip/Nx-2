/**
 * Utilities for YouTube Live Lecture integration in Nexora LMS.
 * - Extracts YouTube video ID automatically from any YouTube URL format.
 * - Queries backend /api/youtube-live-status without exposing API keys to client.
 * - Handles broadcast state detection (live, recorded, upcoming).
 */

export type YouTubeLiveBroadcastState = 'live' | 'recorded' | 'upcoming' | 'unknown';

export interface YouTubeLiveStatusItem {
  videoId: string;
  state: YouTubeLiveBroadcastState;
  title?: string;
  channelTitle?: string;
  actualStartTime?: string | null;
  actualEndTime?: string | null;
  scheduledStartTime?: string | null;
  concurrentViewers?: string | null;
  reason?: string;
}

export interface YouTubeLiveApiResponse {
  configured: boolean;
  error?: string;
  message?: string;
  requiredConfig?: string;
  statuses: Record<string, YouTubeLiveStatusItem>;
}

/**
 * Extracts 11-character YouTube video ID from various YouTube URL formats:
 * - https://www.youtube.com/watch?v=dQw4w9WgXcQ
 * - https://youtu.be/dQw4w9WgXcQ
 * - https://youtube.com/live/dQw4w9WgXcQ?si=...
 * - https://www.youtube.com/live/dQw4w9WgXcQ
 * - https://www.youtube.com/embed/dQw4w9WgXcQ
 * - https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ
 * - https://m.youtube.com/watch?v=dQw4w9WgXcQ
 * - Plain 11-character ID (dQw4w9WgXcQ)
 */
export function extractYouTubeVideoId(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // 1. Raw 11-character alphanumeric ID
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  // 2. youtu.be short URL
  const shortMatch = trimmed.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
  if (shortMatch && shortMatch[1]) {
    return shortMatch[1];
  }

  // 3. youtube.com/live/ID
  const liveMatch = trimmed.match(/(?:youtube(?:-nocookie)?\.com\/live\/)([a-zA-Z0-9_-]{11})/);
  if (liveMatch && liveMatch[1]) {
    return liveMatch[1];
  }

  // 4. youtube.com/watch?v=ID or embed/ID or shorts/ID or v/ID
  const fullMatch = trimmed.match(
    /(?:youtube(?:-nocookie)?\.com\/(?:watch\?.*v=|embed\/|shorts\/|v\/))([a-zA-Z0-9_-]{11})/
  );
  if (fullMatch && fullMatch[1]) {
    return fullMatch[1];
  }

  // 5. Query param ?v=ID
  const vParamMatch = trimmed.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
  if (vParamMatch && vParamMatch[1]) {
    return vParamMatch[1];
  }

  return null;
}

/**
 * Returns normalized canonical watch URL and embed URL from any YouTube link or video ID
 */
export function normalizeYouTubeUrls(rawUrlOrId: string): {
  videoId: string | null;
  watchUrl: string;
  embedUrl: string;
} {
  const videoId = extractYouTubeVideoId(rawUrlOrId);
  if (!videoId) {
    return {
      videoId: null,
      watchUrl: rawUrlOrId || '',
      embedUrl: rawUrlOrId || '',
    };
  }

  return {
    videoId,
    watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`,
  };
}

/**
 * Resolves the backend base URL.
 * Works seamlessly in Vite development, Cloud Run production, and Capacitor Android webview.
 */
export function getBackendBaseUrl(): string {
  // If explicitly configured via env
  const metaEnv = (import.meta as any)?.env;
  if (metaEnv?.VITE_APP_URL) {
    return (metaEnv.VITE_APP_URL as string).replace(/\/$/, '');
  }
  if (metaEnv?.VITE_API_URL) {
    return (metaEnv.VITE_API_URL as string).replace(/\/$/, '');
  }

  // In browser or webview with standard host
  if (typeof window !== 'undefined' && window.location) {
    const origin = window.location.origin;
    if (origin && !origin.includes('localhost:8080') && !origin.includes('file://')) {
      return origin;
    }
  }

  return '';
}

/**
 * Stub function kept for backwards compatibility.
 * YouTube Live broadcast state is now managed manually by Admins in Nexora.
 */
export async function fetchYouTubeLiveStatuses(videoIds: string[]): Promise<YouTubeLiveApiResponse> {
  return {
    configured: true,
    statuses: {},
  };
}
