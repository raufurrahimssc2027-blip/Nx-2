import { getConfiguredRemoteBackendUrl, isNativeWebViewOrigin } from './apiConfig';
import { copyTextToClipboard } from './clipboardUtils';

export type CatalogDeepLink =
  | { kind: 'course'; courseId: string; chapterId?: string }
  | { kind: 'combo'; comboId: string };

const PENDING_DEEPLINK_STORAGE_KEY = 'nexora_pending_course_deeplink_v1';

/**
  * Resolves the public share base origin.
  */
export function resolvePublicShareOrigin(): string {
  if (typeof window === 'undefined') return 'https://nexora.education';
  if (isNativeWebViewOrigin()) {
    const remoteUrl = getConfiguredRemoteBackendUrl();
    if (remoteUrl) {
      return remoteUrl.replace(/\/+$/, '');
    }
  }
  const origin = window.location.origin;
  if (!origin || origin.includes('localhost') || origin.includes('127.0.0.1')) {
    const remoteUrl = getConfiguredRemoteBackendUrl();
    if (remoteUrl) {
      return remoteUrl.replace(/\/+$/, '');
    }
  }
  return origin || 'https://nexora.education';
}

/**
  * Builds a clean direct share URL for a specific course (and optional chapter).
  */
export function buildCourseShareUrl(courseId: string, chapterId?: string): string {
  const cleanCourseId = (courseId || '').trim();
  if (!cleanCourseId) return resolvePublicShareOrigin();
  const origin = resolvePublicShareOrigin();
  const params = new URLSearchParams();
  params.set('course', cleanCourseId);
  if (chapterId && chapterId.trim()) {
    params.set('chapter', chapterId.trim());
  }
  return `${origin}/?${params.toString()}`;
}

/**
  * Builds a clean direct share URL for a specific combo package.
  */
export function buildComboShareUrl(comboId: string): string {
  const cleanComboId = (comboId || '').trim();
  if (!cleanComboId) return resolvePublicShareOrigin();
  const origin = resolvePublicShareOrigin();
  const params = new URLSearchParams();
  params.set('combo', cleanComboId);
  return `${origin}/?${params.toString()}`;
}

/**
  * Parses course or combo deep links from location.
  */
export function parseCourseOrComboDeepLink(locationLike: {
  pathname?: string;
  search?: string;
  hash?: string;
  href?: string;
}): CatalogDeepLink | null {
  try {
    const search = locationLike.search || '';
    const pathname = locationLike.pathname || '';
    const hash = locationLike.hash || '';
    const href = locationLike.href || '';

    const params = new URLSearchParams(search);
    const hashSearchIdx = hash.indexOf('?');
    const hashParams = hashSearchIdx >= 0 ? new URLSearchParams(hash.substring(hashSearchIdx + 1)) : new URLSearchParams();
    const hrefQueryIdx = href.indexOf('?');
    const hrefParams = hrefQueryIdx >= 0 ? new URLSearchParams(href.substring(hrefQueryIdx + 1)) : new URLSearchParams();

    const courseId =
      params.get('course') ||
      params.get('courseId') ||
      params.get('course_id') ||
      hashParams.get('course') ||
      hashParams.get('courseId') ||
      hashParams.get('course_id') ||
      hrefParams.get('course') ||
      hrefParams.get('courseId') ||
      hrefParams.get('course_id');

    const chapterId =
      params.get('chapter') ||
      params.get('chapterId') ||
      params.get('chapter_id') ||
      hashParams.get('chapter') ||
      hashParams.get('chapterId') ||
      hashParams.get('chapter_id') ||
      hrefParams.get('chapter') ||
      hrefParams.get('chapterId') ||
      hrefParams.get('chapter_id');

    if (courseId && courseId.trim()) {
      return {
        kind: 'course',
        courseId: decodeURIComponent(courseId.trim()),
        chapterId: chapterId && chapterId.trim() ? decodeURIComponent(chapterId.trim()) : undefined,
      };
    }

    const comboId =
      params.get('combo') ||
      params.get('comboId') ||
      params.get('combo_id') ||
      hashParams.get('combo') ||
      hashParams.get('comboId') ||
      hashParams.get('combo_id') ||
      hrefParams.get('combo') ||
      hrefParams.get('comboId') ||
      hrefParams.get('combo_id');

    if (comboId && comboId.trim()) {
      return {
        kind: 'combo',
        comboId: decodeURIComponent(comboId.trim()),
      };
    }

    const courseMatch = pathname.match(/\/(?:courses?)\/([^/?#]+)/i) || hash.match(/\/(?:courses?)\/([^/?#]+)/i);
    if (courseMatch && courseMatch[1]) {
      const extractedId = decodeURIComponent(courseMatch[1].trim());
      if (extractedId && extractedId !== 'catalog' && extractedId !== 'all') {
        return { kind: 'course', courseId: extractedId };
      }
    }

    const comboMatch = pathname.match(/\/(?:combos?)\/([^/?#]+)/i) || hash.match(/\/(?:combos?)\/([^/?#]+)/i);
    if (comboMatch && comboMatch[1]) {
      const extractedId = decodeURIComponent(comboMatch[1].trim());
      if (extractedId) {
        return { kind: 'combo', comboId: extractedId };
      }
    }
  } catch (e) {
    console.warn('[CourseShareLinks] Parse deep link notice:', e);
  }
  return null;
}

export function savePendingCatalogDeepLink(link: CatalogDeepLink): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(PENDING_DEEPLINK_STORAGE_KEY, JSON.stringify(link));
  } catch (e) {
    console.warn('[CourseShareLinks] Save session storage notice:', e);
  }
}

export function readPendingCatalogDeepLink(): CatalogDeepLink | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_DEEPLINK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    window.sessionStorage.removeItem(PENDING_DEEPLINK_STORAGE_KEY);
    if (parsed && (parsed.kind === 'course' || parsed.kind === 'combo')) {
      return parsed as CatalogDeepLink;
    }
  } catch (e) {
    console.warn('[CourseShareLinks] Read session storage notice:', e);
  }
  return null;
}

export function syncBrowserUrlForCatalogItem(link: CatalogDeepLink): void {
  if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function') {
    return;
  }
  try {
    const url = new URL(window.location.href);
    if (link.kind === 'course') {
      url.searchParams.set('course', link.courseId);
      url.searchParams.delete('combo');
      if (link.chapterId) {
        url.searchParams.set('chapter', link.chapterId);
      } else {
        url.searchParams.delete('chapter');
      }
    } else if (link.kind === 'combo') {
      url.searchParams.set('combo', link.comboId);
      url.searchParams.delete('course');
      url.searchParams.delete('chapter');
    }
    window.history.replaceState(window.history.state, '', url.toString());
  } catch (e) {
    console.warn('[CourseShareLinks] Sync browser URL notice:', e);
  }
}

export function clearCatalogParamsFromBrowserUrl(): void {
  if (typeof window === 'undefined' || !window.history || typeof window.history.replaceState !== 'function') {
    return;
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('course');
    url.searchParams.delete('courseId');
    url.searchParams.delete('course_id');
    url.searchParams.delete('chapter');
    url.searchParams.delete('chapterId');
    url.searchParams.delete('chapter_id');
    url.searchParams.delete('combo');
    url.searchParams.delete('comboId');
    url.searchParams.delete('combo_id');
    window.history.replaceState(window.history.state, '', url.toString());
  } catch (e) {
    console.warn('[CourseShareLinks] Clear browser URL notice:', e);
  }
}

export type ShareResultStatus = 'shared' | 'copied' | 'cancelled' | 'failed';

export async function shareCatalogLink(options: {
  title: string;
  text: string;
  url: string;
  onResult?: (status: ShareResultStatus) => void;
}): Promise<ShareResultStatus> {
  const { title, text, url, onResult } = options;
  let status: ShareResultStatus = 'failed';

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text, url });
      status = 'shared';
      onResult?.(status);
      return status;
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        status = 'cancelled';
        onResult?.(status);
        return status;
      }
    }
  }

  const copied = await copyTextToClipboard(url);
  status = copied ? 'copied' : 'failed';
  onResult?.(status);
  return status;
}
