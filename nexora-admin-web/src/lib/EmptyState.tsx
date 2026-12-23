import React from 'react';
import { LucideIcon, Search, BookOpen, AlertTriangle } from 'lucide-react';

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: string;
  actionText?: string;
  onAction?: () => void;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon = BookOpen,
  title,
  description,
  actionText,
  onAction,
  className = '',
}) => {
  return (
    <div
      id="empty-state-view"
      className={`py-12 px-6 flex flex-col items-center justify-center text-center ${className}`}
    >
      <div className="w-14 h-14 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border-color)] flex items-center justify-center text-[var(--text-muted)] mb-4 shadow-2xs">
        <Icon className="w-7 h-7" />
      </div>
      <h3 className="text-base font-semibold text-[var(--text-heading)] mb-1">
        {title}
      </h3>
      {description && (
        <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-xs mb-5 leading-relaxed">
          {description}
        </p>
      )}
      {actionText && onAction && (
        <button
          onClick={onAction}
          className="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold btn-nexora-primary active:scale-95 transition-all shadow-sm cursor-pointer"
        >
          {actionText}
        </button>
      )}
    </div>
  );
};
