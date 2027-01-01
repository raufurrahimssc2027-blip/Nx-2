import React, { createContext, useContext, useState, useCallback, useMemo } from 'react';
import { ThemeMode } from '../types';
import {
  ACCENT_CUSTOM_HEX_STORAGE_KEY,
  ACCENT_PRESET_STORAGE_KEY,
  AccentPresetId,
  DEFAULT_CUSTOM_ACCENT_HEX,
  applyDynamicAccentToDocument,
  clampAccentPreset,
  normalizeHexColor,
  resolveAccentHex,
  syncAccentStartupCache,
} from '../lib/accentTheme';

interface ThemeContextType {
  themeMode: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  setThemeMode: (mode: ThemeMode) => void;
  accentPreset: AccentPresetId;
  customAccentHex: string;
  effectiveAccentHex: string;
  setAccentPreset: (presetId: AccentPresetId) => void;
  applyCustomAccentHex: (hex: string) => boolean;
  resetAccent: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

function readInitialAccentPreset(): AccentPresetId {
  if (typeof window === 'undefined') return 'default';
  try {
    return clampAccentPreset(window.localStorage.getItem(ACCENT_PRESET_STORAGE_KEY));
  } catch (e) {
    console.warn('[ThemeContext] Error reading accent preset from localStorage:', e);
    return 'default';
  }
}

function readInitialCustomAccentHex(): string {
  if (typeof window === 'undefined') return DEFAULT_CUSTOM_ACCENT_HEX;
  try {
    return (
      normalizeHexColor(window.localStorage.getItem(ACCENT_CUSTOM_HEX_STORAGE_KEY)) ||
      DEFAULT_CUSTOM_ACCENT_HEX
    );
  } catch (e) {
    console.warn('[ThemeContext] Error reading custom accent hex from localStorage:', e);
    return DEFAULT_CUSTOM_ACCENT_HEX;
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Helper to determine the initial theme mode from persistent storage
  const getInitialThemeMode = (): ThemeMode => {
    if (typeof window === 'undefined') return 'light';
    try {
      const saved = localStorage.getItem('nexora_theme') as ThemeMode;
      if (saved && ['light', 'dark', 'system'].includes(saved)) {
        return saved;
      }
    } catch (e) {
      console.warn('[ThemeContext] Error reading from localStorage:', e);
    }
    return 'system';
  };

  // Helper to resolve the actual appearance ('light' or 'dark') based on mode
  const resolveThemeAppearance = (mode: ThemeMode): 'light' | 'dark' => {
    if (mode === 'system') {
      if (typeof window !== 'undefined') {
        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
      return 'light';
    }
    return mode === 'dark' ? 'dark' : 'light';
  };

  const [themeMode, setThemeModeState] = useState<ThemeMode>(getInitialThemeMode);
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() =>
    resolveThemeAppearance(getInitialThemeMode())
  );
  const [accentPreset, setAccentPresetState] = useState<AccentPresetId>(readInitialAccentPreset);
  const [customAccentHex, setCustomAccentHexState] = useState<string>(readInitialCustomAccentHex);

  // Use useLayoutEffect to apply theme & dynamic accent changes BEFORE the browser paints
  // to avoid flickering or flashes of the wrong theme or accent.
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const updateThemeAndAccent = () => {
      const isDark = themeMode === 'system' ? mediaQuery.matches : themeMode === 'dark';
      const newResolved: 'light' | 'dark' = isDark ? 'dark' : 'light';

      setResolvedTheme(newResolved);

      if (isDark) {
        root.classList.add('dark');
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#060A12');
      } else {
        root.classList.remove('dark');
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#F6F8FC');
      }

      applyDynamicAccentToDocument(accentPreset, customAccentHex, newResolved);
      syncAccentStartupCache(accentPreset, customAccentHex);
    };

    updateThemeAndAccent();

    const listener = () => {
      if (themeMode === 'system') {
        updateThemeAndAccent();
      }
    };

    mediaQuery.addEventListener('change', listener);
    return () => mediaQuery.removeEventListener('change', listener);
  }, [themeMode, accentPreset, customAccentHex]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    try {
      localStorage.setItem('nexora_theme', mode);
    } catch (e) {
      console.error('[ThemeContext] Error saving to localStorage:', e);
    }
  }, []);

  const setAccentPreset = useCallback((presetId: AccentPresetId) => {
    setAccentPresetState(presetId);
    try {
      localStorage.setItem(ACCENT_PRESET_STORAGE_KEY, presetId);
      syncAccentStartupCache(presetId, customAccentHex);
    } catch (e) {
      console.error('[ThemeContext] Error saving accent preset to localStorage:', e);
    }
  }, [customAccentHex]);

  const applyCustomAccentHex = useCallback((rawHex: string): boolean => {
    const normalized = normalizeHexColor(rawHex);
    if (!normalized) return false;
    setCustomAccentHexState(normalized);
    setAccentPresetState('custom');
    try {
      localStorage.setItem(ACCENT_CUSTOM_HEX_STORAGE_KEY, normalized);
      localStorage.setItem(ACCENT_PRESET_STORAGE_KEY, 'custom');
      syncAccentStartupCache('custom', normalized);
    } catch (e) {
      console.error('[ThemeContext] Error saving custom accent to localStorage:', e);
    }
    return true;
  }, []);

  const resetAccent = useCallback(() => {
    setAccentPresetState('default');
    try {
      localStorage.setItem(ACCENT_PRESET_STORAGE_KEY, 'default');
      syncAccentStartupCache('default', customAccentHex);
    } catch (e) {
      console.error('[ThemeContext] Error resetting accent in localStorage:', e);
    }
  }, [customAccentHex]);

  const effectiveAccentHex = useMemo(
    () => resolveAccentHex(accentPreset, customAccentHex, resolvedTheme),
    [accentPreset, customAccentHex, resolvedTheme]
  );

  const contextValue = useMemo<ThemeContextType>(
    () => ({
      themeMode,
      resolvedTheme,
      setThemeMode,
      accentPreset,
      customAccentHex,
      effectiveAccentHex,
      setAccentPreset,
      applyCustomAccentHex,
      resetAccent,
    }),
    [
      themeMode,
      resolvedTheme,
      setThemeMode,
      accentPreset,
      customAccentHex,
      effectiveAccentHex,
      setAccentPreset,
      applyCustomAccentHex,
      resetAccent,
    ]
  );

  return (
    <ThemeContext.Provider value={contextValue}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
