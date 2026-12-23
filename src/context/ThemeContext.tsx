import React, { createContext, useContext, useState, useEffect } from 'react';
import { ThemeMode } from '../types';

interface ThemeContextType {
  themeMode: ThemeMode;
  resolvedTheme: 'light' | 'dark';
  setThemeMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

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
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() => resolveThemeAppearance(getInitialThemeMode()));

  // Use useLayoutEffect to apply theme changes BEFORE the browser paints
  // to avoid flickering or flashes of the wrong theme.
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const updateTheme = () => {
      const isDark = themeMode === 'system' ? mediaQuery.matches : themeMode === 'dark';
      const newResolved = isDark ? 'dark' : 'light';
      
      setResolvedTheme(newResolved);

      if (isDark) {
        root.classList.add('dark');
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#060A12');
      } else {
        root.classList.remove('dark');
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#F6F8FC');
      }
    };

    updateTheme();

    const listener = () => {
      if (themeMode === 'system') {
        updateTheme();
      }
    };

    mediaQuery.addEventListener('change', listener);
    return () => mediaQuery.removeEventListener('change', listener);
  }, [themeMode]);

  const setThemeMode = (mode: ThemeMode) => {
    setThemeModeState(mode);
    try {
      localStorage.setItem('nexora_theme', mode);
    } catch (e) {
      console.error('[ThemeContext] Error saving to localStorage:', e);
    }
  };

  return (
    <ThemeContext.Provider value={{ themeMode, resolvedTheme, setThemeMode }}>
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
