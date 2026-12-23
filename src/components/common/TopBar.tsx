import React from 'react';
import { NexoraLogo } from '../branding/NexoraLogo';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { useTheme } from '../../context/ThemeContext';
import { Bell, Search, Globe, ChevronLeft, Sun, Moon } from 'lucide-react';
import { UserAvatar } from './UserAvatar';

interface TopBarProps {
  title?: string;
  showBack?: boolean;
  onBack?: () => void;
  showSearch?: boolean;
  showNotifications?: boolean;
  showThemeToggle?: boolean;
}

export const TopBar: React.FC<TopBarProps> = React.memo(({
  title,
  showBack = false,
  onBack,
  showSearch = true,
  showNotifications = true,
  showThemeToggle = true,
}) => {
  const { language, setLanguage, t } = useLanguage();
  const { notifications, navigateTo, goBack, currentUser, setActiveTab } = useApp();
  const { themeMode, setThemeMode, resolvedTheme } = useTheme();

  const unreadCount = React.useMemo(
    () => notifications.reduce((acc, n) => acc + (n.isRead ? 0 : 1), 0),
    [notifications]
  );

  const toggleLanguage = () => {
    setLanguage(language === 'bn' ? 'en' : 'bn');
  };

  const toggleTheme = () => {
    setThemeMode(resolvedTheme === 'dark' ? 'light' : 'dark');
  };

  return (
    <header
      id="nexora-topbar"
      className="sticky top-0 z-40 w-full glass-topbar transform-gpu !border-t-0 !border-x-0 border-b border-[var(--border-header-glass)] safe-top transition-colors"
    >
      <div className="max-w-2xl mx-auto px-3 sm:px-4 h-14 flex items-center justify-between gap-2 sm:gap-3">
        {/* Left Side: Back button OR Nexora Logo */}
        {showBack ? (
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1 mr-1">
            <button
              id="topbar-back-button"
              onClick={onBack || goBack}
              className="p-1.5 sm:p-2 -ml-1 sm:-ml-1.5 rounded-xl text-[var(--text-primary)] bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] active:scale-95 transition-[background-color,transform] flex items-center justify-center border border-[var(--border-color)] shadow-2xs cursor-pointer shrink-0"
              aria-label="Back"
            >
              <ChevronLeft className="w-5 h-5 stroke-[2.4px]" />
            </button>
            {title && (
              <h1 className="nx-card-title truncate">
                {title}
              </h1>
            )}
          </div>
        ) : (
          <div
            className="cursor-pointer active:scale-95 transition-transform flex items-center shrink-0 mr-1"
            onClick={() => {
              setActiveTab('home');
              navigateTo('main');
            }}
          >
            <NexoraLogo variant="horizontal" size="xs" showSubtitle={true} />
          </div>
        )}

        {/* Right Side Controls */}
        <div className="flex items-center gap-1 sm:gap-1.5 md:gap-2 shrink-0">
          {/* Quick Theme Switcher */}
          {showThemeToggle && (
            <button
              id="topbar-theme-toggle"
              onClick={toggleTheme}
              data-glow={resolvedTheme === 'dark' ? 'amber' : undefined}
              data-glow-level={resolvedTheme === 'dark' ? 1 : undefined}
              className={`p-1.5 sm:p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] active:scale-95 transition-[background-color,color,transform] border border-[var(--border-color)] shadow-2xs cursor-pointer ${
                resolvedTheme === 'dark' ? 'glow-badge' : ''
              }`}
              aria-label="Toggle Theme"
              title={resolvedTheme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-[var(--text-secondary)]" />
              )}
            </button>
          )}

          {/* Search Trigger */}
          {showSearch && (
            <button
              id="topbar-search-trigger"
              onClick={() => navigateTo('search')}
              className="p-1.5 sm:p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] active:scale-95 transition-[background-color,color,transform] border border-[var(--border-color)] shadow-2xs cursor-pointer"
              aria-label={t('search')}
              title={t('search')}
            >
              <Search className="w-4 h-4" />
            </button>
          )}

          {/* Language Switcher Glass Pill */}
          <button
            id="topbar-lang-toggle"
            onClick={toggleLanguage}
            data-glow="brand"
            data-glow-level={1}
            className="flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-xl text-xs font-bold bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/25 hover:bg-[var(--brand-soft-hover)] active:scale-95 transition-[background-color,transform] shadow-2xs cursor-pointer button-text glow-badge"
            aria-label="Switch Language"
            title="Switch Language (বাংলা / English)"
          >
            <Globe className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
            <span className="text-[10px] sm:text-[11px] font-bold">
              {language === 'bn' ? 'English' : 'বাংলা'}
            </span>
          </button>

          {/* Notifications Button with Unread Ring */}
          {showNotifications && (
            <button
              id="topbar-notifications-trigger"
              onClick={() => navigateTo('notifications')}
              className="relative p-1.5 sm:p-2 rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] active:scale-95 transition-[background-color,color,transform] border border-[var(--border-color)] shadow-2xs cursor-pointer"
              aria-label={t('notifications')}
              title={t('notifications')}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 sm:top-1.5 sm:right-1.5 flex h-2 w-2">
                  <span data-glow="brand" data-glow-level={1} className="relative inline-flex rounded-full h-2 w-2 bg-[var(--brand-primary)] glow-badge"></span>
                </span>
              )}
            </button>
          )}

          {/* Student Profile Quick Avatar with Permanent Account ID */}
          {currentUser && !showBack && (
            <button
              id="topbar-profile-trigger"
              onClick={() => {
                setActiveTab('account');
                navigateTo('main');
              }}
              className="flex items-center gap-1 sm:gap-1.5 p-1 min-[360px]:pl-1.5 min-[360px]:pr-2.5 min-[360px]:py-1 rounded-xl bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border border-[var(--border-color)] hover:border-[var(--brand-primary)]/50 active:scale-95 transition-[background-color,border-color,transform] shadow-2xs group cursor-pointer"
              title={`${currentUser.name} (${currentUser.accountNumber})`}
            >
              <UserAvatar
                src={currentUser.avatarUrl || currentUser.photoURL}
                name={currentUser.name}
                size="sm"
                className="ring-1 ring-[var(--brand-primary)]/40 rounded-lg"
              />
              <span className="hidden min-[360px]:inline text-[10px] sm:text-[11px] font-bold font-mono text-[var(--text-primary)] tracking-tight">
                {currentUser.accountNumber}
              </span>
            </button>
          )}
        </div>
      </div>
      <span aria-hidden="true" className="nexora-topbar-neon-line" />
    </header>
  );
});
