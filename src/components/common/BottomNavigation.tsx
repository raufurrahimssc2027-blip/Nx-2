import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { preloadMainTabChunks } from '../../App';
import { NavigationTab } from '../../types';
import { Home, Compass, BookOpen, GraduationCap, HelpCircle, User } from 'lucide-react';

const TABS: { id: NavigationTab; labelKey: any; icon: React.FC<{ className?: string; 'data-glow'?: string }> }[] = [
  { id: 'home', labelKey: 'navHome', icon: Home },
  { id: 'courses', labelKey: 'navCourses', icon: Compass },
  { id: 'ebooks', labelKey: 'navEbooks', icon: BookOpen },
  { id: 'learn', labelKey: 'navLearn', icon: GraduationCap },
  { id: 'quiz', labelKey: 'navQuiz', icon: HelpCircle },
  { id: 'account', labelKey: 'navAccount', icon: User },
];

export const BottomNavigation: React.FC = React.memo(() => {
  const { t } = useLanguage();
  const { activeTab, setActiveTab } = useApp();

  const activeIndex = Math.max(
    0,
    TABS.findIndex((tab) => tab.id === activeTab)
  );

  return (
    <nav
      id="nexora-bottom-nav"
      role="navigation"
      aria-label="Main Navigation"
      className="fixed bottom-[calc(max(env(safe-area-inset-bottom,0px),var(--nexora-safe-bottom,0px))+0.625rem)] sm:bottom-[calc(max(env(safe-area-inset-bottom,0px),var(--nexora-safe-bottom,0px))+1.25rem)] left-[calc(max(env(safe-area-inset-left,0px),var(--nexora-safe-left,0px))+0.625rem)] right-[calc(max(env(safe-area-inset-right,0px),var(--nexora-safe-right,0px))+0.625rem)] sm:left-4 sm:right-4 max-w-md sm:max-w-lg mx-auto z-40 p-1 sm:p-1.5 glass-dock rounded-3xl transform-gpu isolate"
    >
      <div className="relative grid grid-cols-6 items-center">
        {/* Pure GPU-composited sliding active background & top indicator (zero JS layout thrashing) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-1/6 px-0.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] z-0"
          style={{
            transform: `translate3d(${activeIndex * 100}%, 0, 0)`,
          }}
        >
          <div
            data-glow="brand"
            className="relative w-full h-full rounded-2xl [background:var(--accent-nav-pill-bg)] glow-nav-pill"
          >
            <span className="absolute -top-1 left-1/2 -translate-x-1/2 w-5 sm:w-6 h-1 rounded-full bg-[var(--accent-nav-bar-bg)] glow-nav-bar" />
          </div>
        </div>

        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              id={`nav-tab-${tab.id}`}
              type="button"
              onPointerDown={() => preloadMainTabChunks()}
              onClick={() => setActiveTab(tab.id)}
              className={`min-w-0 flex flex-col items-center justify-center py-1.5 sm:py-2 px-0.5 min-[360px]:px-1 rounded-2xl relative z-10 transition-colors duration-200 active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/45 ${
                isActive
                  ? 'text-[var(--brand-text-emphasis)] font-bold'
                  : 'text-[#0F172A]/85 hover:text-[#0F172A] dark:text-slate-100/90 dark:hover:text-white'
              }`}
            >
              <Icon
                data-glow={isActive ? 'brand' : undefined}
                className={`w-4 h-4 sm:w-5 sm:h-5 mb-0.5 sm:mb-1 transition-transform duration-200 ease-out shrink-0 ${
                  isActive ? 'scale-110 stroke-[2.4px] glow-icon' : 'scale-100 stroke-[1.9px]'
                }`}
              />

              <span
                className={`text-[8.5px] min-[360px]:text-[9.5px] sm:text-[11px] leading-tight truncate max-w-full pt-0.5 nav-label ${
                  isActive
                    ? 'font-semibold text-[var(--brand-text-emphasis)]'
                    : 'font-medium text-[#0F172A]/85 dark:text-slate-100/90'
                }`}
              >
                {t(tab.labelKey)}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});
