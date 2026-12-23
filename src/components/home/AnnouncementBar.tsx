import React, { useState, useEffect, useMemo } from 'react';
import { HomepageAnnouncement } from '../../types/homepage';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { Megaphone, ChevronRight } from 'lucide-react';

interface AnnouncementBarProps {
  announcements: HomepageAnnouncement[];
}

export const AnnouncementBar: React.FC<AnnouncementBarProps> = React.memo(({ announcements }) => {
  const { language } = useLanguage();
  const { navigateTo } = useApp();
  const [currentIndex, setCurrentIndex] = useState(0);

  const activeAnnouncements = useMemo(
    () => announcements.filter((a) => a.isVisible),
    [announcements]
  );

  useEffect(() => {
    if (activeAnnouncements.length <= 1) return;
    const interval = setInterval(() => {
      if (document.hidden) return;
      setCurrentIndex((prev) => (prev + 1) % activeAnnouncements.length);
    }, 5000);
    return () => clearInterval(interval);
  }, [activeAnnouncements.length]);

  if (activeAnnouncements.length === 0) return null;

  const current = activeAnnouncements[currentIndex] || activeAnnouncements[0];
  const message = language === 'bn' ? current.messageBn || current.message : current.message;
  const linkText = language === 'bn' ? current.linkTextBn || current.linkText : current.linkText;

  const getTypeStyles = (type: string) => {
    switch (type) {
      case 'urgent':
        return 'bg-rose-500/15 border-rose-500/30 text-rose-400';
      case 'warning':
        return 'bg-amber-500/15 border-amber-500/30 text-amber-400';
      case 'success':
        return 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400';
      default:
        return 'bg-[var(--brand-primary)]/15 border-[var(--brand-primary)]/30 text-[var(--brand-primary)]';
    }
  };

  return (
    <div className={`p-3.5 rounded-2xl glass-panel border flex items-center justify-between gap-3 shadow-xs transition-all duration-300 ${getTypeStyles(current.type)}`}>
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-8 h-8 rounded-xl bg-current/10 flex items-center justify-center shrink-0">
          <Megaphone className="w-4 h-4 animate-bounce" />
        </div>
        <p className="text-xs font-semibold text-[var(--text-heading)] line-clamp-1">
          {message}
        </p>
      </div>

      {current.linkUrl && (
        <button
          onClick={() => navigateTo(current.linkUrl!)}
          className="px-3 py-1.5 rounded-xl btn-nexora-primary text-[11px] font-bold shrink-0 flex items-center gap-1 cursor-pointer"
        >
          <span>{linkText || (language === 'bn' ? 'দেখুন' : 'View')}</span>
          <ChevronRight className="w-3 h-3" />
        </button>
      )}
    </div>
  );
});
