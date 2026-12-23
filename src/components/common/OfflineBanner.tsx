import React from 'react';
import { useApp } from '../../context/AppContext';
import { useLanguage } from '../../context/LanguageContext';
import { WifiOff, RotateCw } from 'lucide-react';

export const OfflineBanner: React.FC = () => {
  const { isOnline } = useApp();
  const { t } = useLanguage();

  if (isOnline) return null;

  return (
    <div
      id="offline-banner"
      data-glow="amber"
      data-glow-level={2}
      className="sticky top-14 z-30 w-full bg-amber-500 text-amber-950 px-4 py-2 text-xs font-semibold flex items-center justify-between shadow-md transition-all animate-in slide-in-from-top duration-200 adaptive-glow-edge"
    >
      <div className="flex items-center gap-2">
        <WifiOff className="w-4 h-4 text-amber-950 flex-shrink-0 animate-pulse" />
        <span>{t('offlineMessage')}</span>
      </div>
      <button
        onClick={() => window.location.reload()}
        className="px-2 py-0.5 rounded bg-amber-950/20 hover:bg-amber-950/30 text-amber-950 active:scale-95 transition-all text-[11px] flex items-center gap-1 font-bold"
      >
        <RotateCw className="w-3 h-3" />
        <span>{t('retry')}</span>
      </button>
    </div>
  );
};
