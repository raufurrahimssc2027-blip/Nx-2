import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useTheme } from '../../context/ThemeContext';
import { NexoraAIChatModal } from './NexoraAIChatModal';
import { suspendFirebaseReadingIsolation } from '../../lib/firebaseReadingIsolation';
import { Sparkles } from 'lucide-react';

export const NexoraAIFloatingButton: React.FC = () => {
  const { currentView } = useApp();
  const { resolvedTheme } = useTheme();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    return suspendFirebaseReadingIsolation();
  }, [isOpen]);

  // Hide button on video player view, admin panel, splash screen, welcome login screen, or quiz engine
  const hiddenViews = ['class_player', 'admin_panel', 'splash', 'welcome', 'quiz_engine'];
  if (hiddenViews.includes(currentView)) {
    return null;
  }

  const isDark = resolvedTheme === 'dark';

  return (
    <>
      {/* Floating Action Button — Transparent frosted glass matching Bottom Navigation */}
      <button
        id="nexora-ai-fab"
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`fixed bottom-20 right-3 sm:bottom-24 sm:right-6 z-40 group flex items-center gap-2.5 px-3.5 py-2.5 sm:px-4 sm:py-2.5 rounded-full glass-dock hover:scale-[1.03] active:scale-95 transition-[transform,border-color] duration-150 cursor-pointer font-mixed ${
          isDark
            ? 'text-slate-100 hover:border-blue-400/50'
            : 'text-slate-800 hover:border-blue-500/50'
        }`}
        title="Nexora AI Study Assistant"
      >
        <div className="relative flex items-center justify-center">
          <div
            className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${
              isDark
                ? 'bg-blue-400/20 text-blue-300'
                : 'bg-blue-500/15 text-blue-600'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          {/* Subtle online indicator dot */}
          <span
            className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-500 ring-2 ${
              isDark ? 'ring-slate-900/60' : 'ring-white/60'
            }`}
          />
        </div>

        <span
          className={`text-xs font-semibold tracking-tight font-mixed pr-0.5 ${
            isDark ? 'text-slate-100' : 'text-slate-800'
          }`}
        >
          Nexora AI
        </span>
      </button>

      {/* AI Chat Modal Panel */}
      <NexoraAIChatModal isOpen={isOpen} onClose={() => setIsOpen(false)} />
    </>
  );
};

