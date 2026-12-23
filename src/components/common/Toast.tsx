import React, { useSyncExternalStore } from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle } from 'lucide-react';
import { getToastSnapshot, subscribeToast } from '../../lib/toastStore';

export const Toast: React.FC = () => {
  const toast = useSyncExternalStore(subscribeToast, getToastSnapshot, getToastSnapshot);

  if (!toast) return null;

  const getIcon = () => {
    switch (toast.type) {
      case 'success':
        return <CheckCircle2 className="w-4 h-4 text-emerald-500 flex-shrink-0" />;
      case 'error':
        return <AlertCircle className="w-4 h-4 text-rose-500 flex-shrink-0" />;
      case 'warning':
        return <AlertTriangle className="w-4 h-4 text-amber-500 flex-shrink-0" />;
      case 'info':
      default:
        return <Info className="w-4 h-4 text-blue-500 flex-shrink-0" />;
    }
  };

  const glowTone =
    toast.type === 'success'
      ? 'emerald'
      : toast.type === 'error'
      ? 'rose'
      : toast.type === 'warning'
      ? 'amber'
      : 'blue';

  return (
    <div
      id="nexora-toast"
      data-glow={glowTone}
      data-glow-level={2}
      className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 max-w-sm w-[90%] px-4 py-3 rounded-xl bg-slate-900/95 dark:bg-slate-800/95 text-white text-sm shadow-xl backdrop-blur-md border border-slate-700/60 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-4 duration-200 pointer-events-none glow-modal"
    >
      {getIcon()}
      <p className="flex-1 font-medium text-xs sm:text-sm text-slate-100">{toast.text}</p>
    </div>
  );
};
