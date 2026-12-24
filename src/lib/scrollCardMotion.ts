const GLOBAL_CARD_SELECTOR = [
  '.glass-panel',
  '.glass-panel-solid',
  '.glass-card',
  '.nexora-soft-card',
  '.nexora-class-card',
  '.card-ambient-glow',
  '.shadow-card',
  'article.rounded-2xl',
  'article.rounded-3xl',
  'section.rounded-2xl',
  'section.rounded-3xl',
  '[data-scroll-card="true"]',
].join(',');

const EXCLUDED_ANCESTOR_SELECTOR = [
  '[data-animated-view="true"]',
  '[data-animated-inner="true"]',
  '[data-no-scroll-motion]',
  '[data-reader-theme]',
  '.stf__parent',
  '.recharts-wrapper',
  '.virtual-list-container',
  '[role="dialog"]',
  '.glass-modal',
  '.glass-topbar',
  '.glass-dock',
  '#nexora-bottom-nav',
  'header',
  'nav',
].join(',');

const EXCLUDED_TAGS = new Set([
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'TABLE',
  'THEAD',
  'TBODY',
  'TR',
  'TD',
  'TH',
  'HEADER',
  'NAV',
]);

let sharedObserver: IntersectionObserver | null = null;
let sharedObserverInitialized = false;
let globalScannerInitialized = false;
let pendingRoots: Set<Element> = new Set();
let rafId: number | null = null;

function isNativeAndroidWebView(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('nexora-native-android');
}

function prefersReducedMotion(): boolean {
  if (isNativeAndroidWebView()) return false;
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function getSharedScrollMotionObserver(): IntersectionObserver | null {
  if (sharedObserverInitialized) return sharedObserver;
  sharedObserverInitialized = true;

  if (typeof window === 'undefined' || !('IntersectionObserver' in window)) {
    return null;
  }

  if (prefersReducedMotion()) {
    return null;
  }

  sharedObserver = new IntersectionObserver(
    (entries) => {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const rect = entry.boundingClientRect;
        // Skip hidden-tab nodes (display: none yields 0x0 rect) so switching tabs never flashes dim cards
        if (rect.width === 0 && rect.height === 0) continue;

        const el = entry.target as HTMLElement;
        const isAnimatedView = el.hasAttribute('data-animated-view');
        const nextState = entry.isIntersecting
          ? 'in'
          : entry.rootBounds && rect.bottom <= entry.rootBounds.top + 32
          ? 'out-up'
          : 'out-down';

        if (isAnimatedView) {
          if (el.dataset.sv !== nextState) {
            el.dataset.sv = nextState;
          }
        } else if (el.dataset.sc !== nextState) {
          el.dataset.sc = nextState;
        }
      }
    },
    {
      root: null,
      rootMargin: '-14px 0px -22px 0px',
      threshold: 0,
    }
  );

  return sharedObserver;
}

function shouldSkipGlobalCard(el: HTMLElement): boolean {
  if (el.dataset.scCard === 'true') return true;
  if (EXCLUDED_TAGS.has(el.tagName)) return true;
  if (el.hasAttribute('data-animated-view') || el.hasAttribute('data-animated-inner')) return true;
  if (el.hasAttribute('data-no-scroll-motion')) return true;
  if (el.classList.contains('fixed') || el.classList.contains('sticky')) return true;
  if (el.tagName === 'BUTTON' && el.classList.contains('rounded-full')) return true;
  if (el.closest(EXCLUDED_ANCESTOR_SELECTOR)) return true;

  // Avoid double-animating a nested card inside an already-registered scroll card
  const parent = el.parentElement;
  if (parent && parent.closest('[data-sc-card="true"]')) return true;

  return false;
}

function registerCard(el: HTMLElement, observer: IntersectionObserver): void {
  if (shouldSkipGlobalCard(el)) return;
  el.dataset.scCard = 'true';
  observer.observe(el);
}

function scanSubtree(root: Element, observer: IntersectionObserver): void {
  if (!(root instanceof HTMLElement)) return;
  if (root.matches(GLOBAL_CARD_SELECTOR)) {
    registerCard(root, observer);
  }
  const candidates = root.querySelectorAll(GLOBAL_CARD_SELECTOR);
  for (let i = 0; i < candidates.length; i++) {
    const node = candidates[i];
    if (node instanceof HTMLElement) {
      registerCard(node, observer);
    }
  }
}

function flushPendingRoots(): void {
  rafId = null;
  const observer = getSharedScrollMotionObserver();
  if (!observer) {
    pendingRoots.clear();
    return;
  }
  const roots = Array.from(pendingRoots);
  pendingRoots.clear();
  for (let i = 0; i < roots.length; i++) {
    const root = roots[i];
    if (root.isConnected) {
      scanSubtree(root, observer);
    }
  }
}

function scheduleScan(el: Element): void {
  pendingRoots.add(el);
  if (rafId === null && typeof window !== 'undefined') {
    rafId = window.requestAnimationFrame(flushPendingRoots);
  }
}

/**
 * Starts a single global IntersectionObserver + batched MutationObserver so every card
 * across the entire app (not only home cards) glides smoothly in/out on scroll at 120fps.
 */
export function initGlobalScrollCardMotion(): void {
  if (globalScannerInitialized || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  const observer = getSharedScrollMotionObserver();
  if (!observer) return;

  globalScannerInitialized = true;

  const startObserving = () => {
    const root = document.getElementById('root') || document.body;
    scanSubtree(root, observer);

    const mutationObserver = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i++) {
        const added = mutations[i].addedNodes;
        for (let j = 0; j < added.length; j++) {
          const node = added[j];
          if (node.nodeType === 1) {
            scheduleScan(node as Element);
          }
        }
      }
    });

    mutationObserver.observe(root, {
      childList: true,
      subtree: true,
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserving, { once: true });
  } else {
    window.requestAnimationFrame(startObserving);
  }
}
