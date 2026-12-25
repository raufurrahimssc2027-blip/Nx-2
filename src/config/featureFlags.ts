/**
 * Centralized feature flags for temporarily gating student-facing sections.
 *
 * Flip either value to `false` to re-enable the full original section without
 * modifying navigation, routes, stored data, or Admin Panel management tabs.
 */
export const FEATURE_FLAGS = {
  EBOOKS_COMING_SOON: true,
  AI_COMING_SOON: true,
} as const;

export type ComingSoonFeature = 'ebooks' | 'ai';

/**
 * Matches direct URLs, query parameters, or hash fragments that target the
 * student-facing E-Books or AI Assistant sections.
 */
export function detectDirectFeatureDeepLink(loc: {
  pathname?: string;
  search?: string;
  hash?: string;
}): ComingSoonFeature | null {
  const pathname = (loc.pathname || '').toLowerCase().replace(/\/+$/, '');
  const hash = (loc.hash || '').toLowerCase().replace(/^#\/?/, '').replace(/\/+$/, '');
  const hashPath = hash.split('?')[0] || '';

  let params: URLSearchParams | null = null;
  try {
    const queryStr = loc.search || (hash.includes('?') ? `?${hash.split('?')[1]}` : '');
    if (queryStr) {
      params = new URLSearchParams(queryStr);
    }
  } catch {
    params = null;
  }

  const tab = (params?.get('tab') || '').toLowerCase();
  const view = (params?.get('view') || '').toLowerCase();
  const open = (params?.get('open') || '').toLowerCase();
  const action = (params?.get('action') || '').toLowerCase();
  const hasEbookParam = Boolean(params?.get('ebook') || params?.get('ebookId') || params?.get('ebook_id'));
  const hasAiParam = params?.get('ai') === '1' || params?.get('ai') === 'true';

  if (
    pathname === '/ebooks' ||
    pathname === '/ebook' ||
    pathname === '/e-books' ||
    pathname.startsWith('/ebooks/') ||
    pathname.startsWith('/ebook/') ||
    hashPath === 'ebooks' ||
    hashPath === 'ebook' ||
    hashPath === 'e-books' ||
    hashPath === 'ebook_details' ||
    hashPath.startsWith('ebooks/') ||
    tab === 'ebooks' ||
    tab === 'ebook' ||
    view === 'ebooks' ||
    view === 'ebook_details' ||
    open === 'ebooks' ||
    open === 'ebook' ||
    action === 'open_ebook' ||
    hasEbookParam
  ) {
    return 'ebooks';
  }

  if (
    pathname === '/ai' ||
    pathname === '/ai-assistant' ||
    pathname === '/nexora-ai' ||
    pathname.startsWith('/ai/') ||
    hashPath === 'ai' ||
    hashPath === 'ai-assistant' ||
    hashPath === 'nexora-ai' ||
    tab === 'ai' ||
    view === 'ai' ||
    view === 'ai_assistant' ||
    open === 'ai' ||
    open === 'ai_assistant' ||
    action === 'open_ai' ||
    hasAiParam
  ) {
    return 'ai';
  }

  return null;
}

/**
 * Pending AI deep-link flag shared across App.tsx and the lazy-mounted floating button.
 */
let pendingAiOpen = false;

export function requestOpenAiAssistant(): void {
  pendingAiOpen = true;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nexora-open-ai'));
  }
}

export function consumePendingAiOpen(): boolean {
  if (!pendingAiOpen) return false;
  pendingAiOpen = false;
  return true;
}
