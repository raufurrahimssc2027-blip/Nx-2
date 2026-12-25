import React, { Suspense, lazy, useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useTheme } from '../../context/ThemeContext';
import { suspendFirebaseReadingIsolation } from '../../lib/firebaseReadingIsolation';
import { FeatureComingSoonView } from '../common/FeatureComingSoonView';
import { FEATURE_FLAGS, consumePendingAiOpen } from '../../config/featureFlags';
import { Sparkles } from 'lucide-react';

const LazyNexoraAIChatModal = lazy(() =>
  import('./NexoraAIChatModal').then((m) => ({ default: m.NexoraAIChatModal }))
);

export const NexoraAIFloatingButton: React.FC = () => {
  const { currentView, hideBottomNavigation, activeTab } = useApp();
  const { resolvedTheme } = useTheme();
  const [isOpen, setIsOpen] = useState(false);
  const [hasOpenedChat, setHasOpenedChat] = useState(false);

  const isComingSoon = FEATURE_FLAGS.AI_COMING_SOON;

  useEffect(() => {
    const handleOpenRequest = () => {
      consumePendingAiOpen();
      if (!FEATURE_FLAGS.AI_COMING_SOON) {
        setHasOpenedChat(true);
      }
      setIsOpen(true);
    };

    if (consumePendingAiOpen()) {
      handleOpenRequest();
    }

    window.addEventListener('nexora-open-ai', handleOpenRequest);
    return () => {
      window.removeEventListener('nexora-open-ai', handleOpenRequest);
    };
  }, []);

  useEffect(() => {
    if (!isOpen || isComingSoon) return;
    return suspendFirebaseReadingIsolation();
  }, [isOpen, isComingSoon]);

  // Hide button on video player view, admin panel, splash screen, welcome login screen, or quiz engine
  const hiddenViews = ['class_player', 'admin_panel', 'splash', 'welcome', 'quiz_engine'];
  const isButtonVisible = !hiddenViews.includes(currentView);
  const showBottomNav = currentView === 'main' && !hideBottomNavigation;
  const hasBottomDock = showBottomNav || currentView === 'course_details';

  // Dynamically measure the rendered BottomNavigation / CourseDetails dock top edge so the
  // floating AI button never overlaps bottom navigation regardless of Android 3-button/gesture
  // nav bar height, --nexora-safe-bottom injection timing, or system font scaling.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const rootStyle = document.documentElement.style;

    if (!isButtonVisible || !hasBottomDock) {
      rootStyle.setProperty('--nexora-dock-clearance-bottom', '0px');
      return;
    }

    const targetId = showBottomNav
      ? 'nexora-bottom-nav'
      : 'course-enrollment-bottom-bar-container';

    let rafId = 0;
    const syncClearance = () => {
      cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        const dockEl = document.getElementById(targetId);
        if (!dockEl) {
          rootStyle.setProperty('--nexora-dock-clearance-bottom', '0px');
          return;
        }
        const rect = dockEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || rect.top <= 0 || rect.top > window.innerHeight) {
          rootStyle.setProperty('--nexora-dock-clearance-bottom', '0px');
          return;
        }
        const clearancePx = Math.ceil(window.innerHeight - rect.top + 12);
        if (clearancePx > 0 && clearancePx < window.innerHeight - 64) {
          rootStyle.setProperty('--nexora-dock-clearance-bottom', `${clearancePx}px`);
        } else {
          rootStyle.setProperty('--nexora-dock-clearance-bottom', '0px');
        }
      });
    };

    syncClearance();
    const t1 = window.setTimeout(syncClearance, 120);
    const t2 = window.setTimeout(syncClearance, 350);
    const t3 = window.setTimeout(syncClearance, 900);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncClearance) : null;
    const dockEl = document.getElementById(targetId);
    if (dockEl && resizeObserver) {
      resizeObserver.observe(dockEl);
    }

    const attrObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(syncClearance)
        : null;
    if (attrObserver) {
      attrObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['style', 'class'],
      });
    }

    window.addEventListener('resize', syncClearance);
    window.addEventListener('orientationchange', syncClearance);
    window.visualViewport?.addEventListener('resize', syncClearance);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      resizeObserver?.disconnect();
      attrObserver?.disconnect();
      window.removeEventListener('resize', syncClearance);
      window.removeEventListener('orientationchange', syncClearance);
      window.visualViewport?.removeEventListener('resize', syncClearance);
      rootStyle.setProperty('--nexora-dock-clearance-bottom', '0px');
    };
  }, [isButtonVisible, hasBottomDock, showBottomNav, activeTab, currentView]);

  if (!isButtonVisible) {
    return null;
  }

  const isDark = resolvedTheme === 'dark';

  const handleToggle = () => {
    const nextOpen = !isOpen;
    if (nextOpen && !isComingSoon) {
      setHasOpenedChat(true);
    }
    setIsOpen(nextOpen);
  };

  const fabBottomClasses = hasBottomDock
    ? 'bottom-[max(calc(max(env(safe-area-inset-bottom,0px),var(--nexora-safe-bottom,0px))+5.25rem),var(--nexora-dock-clearance-bottom,0px))] sm:bottom-[max(calc(max(env(safe-area-inset-bottom,0px),var(--nexora-safe-bottom,0px))+6.25rem),var(--nexora-dock-clearance-bottom,0px))]'
    : 'bottom-[calc(max(env(safe-area-inset-bottom,0px),var(--nexora-safe-bottom,0px))+1rem)] sm:bottom-[calc(max(env(safe-area-inset-bottom,0px),var(--nexora-safe-bottom,0px))+1.5rem)]';

  return (
    <>
      {/* Floating Action Button — Transparent frosted glass positioned strictly above Bottom Navigation */}
      <button
        id="nexora-ai-fab"
        type="button"
        onClick={handleToggle}
        className={`fixed ${fabBottomClasses} right-[calc(max(env(safe-area-inset-right,0px),var(--nexora-safe-right,0px))+0.75rem)] sm:right-[calc(max(env(safe-area-inset-right,0px),var(--nexora-safe-right,0px))+1.5rem)] z-[39] group flex items-center gap-2.5 px-3.5 py-2.5 sm:px-4 sm:py-2.5 rounded-full glass-dock hover:scale-[1.03] active:scale-95 transition-[transform,border-color,bottom] duration-150 cursor-pointer font-mixed ${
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

      {/* Coming Soon Overlay OR Original AI Chat Modal */}
      {isComingSoon ? (
        isOpen && (
          <FeatureComingSoonView
            feature="ai"
            isOverlay
            onBack={() => setIsOpen(false)}
          />
        )
      ) : (
        hasOpenedChat && (
          <Suspense fallback={null}>
            <LazyNexoraAIChatModal isOpen={isOpen} onClose={() => setIsOpen(false)} />
          </Suspense>
        )
      )}
    </>
  );
};
