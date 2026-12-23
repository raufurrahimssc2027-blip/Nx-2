/**
 * Local device preferences for the Nexora E-Book Reader.
 *
 * Stored in `localStorage` so we never alter the strict deployed Firestore
 * `ebookReadingProgress` schema (`hasOnly` keys enforced by `firestore.rules`).
 */

export type EbookReadingMode = 'book' | 'scroll';
export type EbookReaderTheme = 'auto' | 'light' | 'paper' | 'dark';
export type EbookFitMode = 'screen' | 'width';
export type EbookSpreadPreference = 'auto' | 'single' | 'double';

export interface EbookReaderPreferences {
  mode: EbookReadingMode;
  soundEnabled: boolean;
}

const PREFS_KEY = 'nexora_ebook_reader_prefs_v1';
const THEME_KEY = 'nexora_ebook_reader_theme_v1';
const FIT_KEY = 'nexora_ebook_reader_fit_v1';
const SPREAD_KEY = 'nexora_ebook_reader_spread_v1';
const SCROLL_KEY_PREFIX = 'nexora_ebook_scroll_ratio_';

const DEFAULT_PREFS: EbookReaderPreferences = {
  mode: 'book',
  soundEnabled: true,
};

export function getReaderPreferences(): EbookReaderPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_PREFS };
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<EbookReaderPreferences>;
    return {
      mode: parsed.mode === 'scroll' ? 'scroll' : 'book',
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveReaderPreferences(
  patch: Partial<EbookReaderPreferences>
): EbookReaderPreferences {
  const next: EbookReaderPreferences = {
    ...getReaderPreferences(),
    ...patch,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // Storage full or unavailable
    }
  }
  return next;
}

export function getReaderTheme(): EbookReaderTheme {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    if (raw === 'light' || raw === 'paper' || raw === 'dark' || raw === 'auto') {
      return raw;
    }
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function saveReaderTheme(theme: EbookReaderTheme): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Non-blocking
  }
}

export function getReaderFitMode(): EbookFitMode {
  if (typeof window === 'undefined') return 'screen';
  try {
    const raw = window.localStorage.getItem(FIT_KEY);
    return raw === 'width' ? 'width' : 'screen';
  } catch {
    return 'screen';
  }
}

export function saveReaderFitMode(fit: EbookFitMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FIT_KEY, fit);
  } catch {
    // Non-blocking
  }
}

export function getReaderSpreadPreference(): EbookSpreadPreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(SPREAD_KEY);
    if (raw === 'single' || raw === 'double' || raw === 'auto') {
      return raw;
    }
    return 'auto';
  } catch {
    return 'auto';
  }
}

export function saveReaderSpreadPreference(pref: EbookSpreadPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SPREAD_KEY, pref);
  } catch {
    // Non-blocking
  }
}

export function getBookScrollRatio(ebookId: string): number {
  if (typeof window === 'undefined' || !ebookId) return 0;
  try {
    const raw = window.localStorage.getItem(`${SCROLL_KEY_PREFIX}${ebookId}`);
    const val = Number(raw);
    if (!Number.isFinite(val)) return 0;
    return Math.max(0, Math.min(1, val));
  } catch {
    return 0;
  }
}

export function saveBookScrollRatio(ebookId: string, ratio: number): void {
  if (typeof window === 'undefined' || !ebookId) return;
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  try {
    window.localStorage.setItem(`${SCROLL_KEY_PREFIX}${ebookId}`, clamped.toFixed(4));
  } catch {
    // Non-blocking
  }
}
