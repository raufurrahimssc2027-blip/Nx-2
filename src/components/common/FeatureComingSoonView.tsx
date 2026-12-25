import React, { useEffect } from 'react';
import { ArrowLeft, BookOpen, Sparkles } from 'lucide-react';
import { pushBackHandler } from '../../lib/backHandler';
import type { ComingSoonFeature } from '../../config/featureFlags';

interface FeatureComingSoonViewProps {
  feature: ComingSoonFeature;
  onBack: () => void;
  isOverlay?: boolean;
}

const FEATURE_META: Record<
  ComingSoonFeature,
  {
    title: string;
    subtitle: string;
    Icon: React.FC<{ className?: string }>;
    iconGlowStyle: React.CSSProperties;
    ambientTopStyle: React.CSSProperties;
    ambientBottomStyle: React.CSSProperties;
  }
> = {
  ebooks: {
    title: 'E-Books — Coming Soon',
    subtitle: 'এই ফিচারটি শীঘ্রই চালু হবে।',
    Icon: BookOpen,
    iconGlowStyle: {
      background:
        'radial-gradient(circle at 50% 50%, rgba(56, 189, 248, 0.24) 0%, rgba(59, 130, 246, 0.14) 48%, rgba(59, 130, 246, 0) 74%)',
    },
    ambientTopStyle: {
      background:
        'radial-gradient(ellipse 60% 55% at 28% 20%, rgba(56, 189, 248, 0.12) 0%, rgba(59, 130, 246, 0.06) 44%, transparent 74%)',
    },
    ambientBottomStyle: {
      background:
        'radial-gradient(ellipse 60% 55% at 72% 82%, rgba(59, 130, 246, 0.11) 0%, rgba(139, 92, 246, 0.06) 44%, transparent 74%)',
    },
  },
  ai: {
    title: 'AI Assistant — Coming Soon',
    subtitle: 'এই ফিচারটি শীঘ্রই চালু হবে।',
    Icon: Sparkles,
    iconGlowStyle: {
      background:
        'radial-gradient(circle at 50% 50%, rgba(56, 189, 248, 0.24) 0%, rgba(99, 102, 241, 0.14) 48%, rgba(59, 130, 246, 0) 74%)',
    },
    ambientTopStyle: {
      background:
        'radial-gradient(ellipse 60% 55% at 72% 20%, rgba(56, 189, 248, 0.12) 0%, rgba(99, 102, 241, 0.06) 44%, transparent 74%)',
    },
    ambientBottomStyle: {
      background:
        'radial-gradient(ellipse 60% 55% at 28% 82%, rgba(59, 130, 246, 0.11) 0%, rgba(139, 92, 246, 0.06) 44%, transparent 74%)',
    },
  },
};

export const FeatureComingSoonView: React.FC<FeatureComingSoonViewProps> = ({
  feature,
  onBack,
  isOverlay = false,
}) => {
  const { title, subtitle, Icon, iconGlowStyle, ambientTopStyle, ambientBottomStyle } =
    FEATURE_META[feature];

  useEffect(() => {
    if (!isOverlay) return;
    const unregister = pushBackHandler(() => {
      onBack();
      return true;
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onBack();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOverlay, onBack]);

  const wrapperClassName = isOverlay
    ? 'fixed inset-0 z-50 flex items-center justify-center px-5 py-8 safe-area-pt safe-area-pb safe-area-pl safe-area-pr bg-[var(--bg-main)]/92 backdrop-blur-md animate-fade-in overflow-hidden'
    : 'relative w-full min-h-[calc(100dvh-11rem)] flex items-center justify-center px-4 sm:px-6 pt-8 pb-32 animate-fade-in overflow-hidden';

  return (
    <section
      id={`nexora-coming-soon-${feature}`}
      role={isOverlay ? 'dialog' : 'region'}
      aria-modal={isOverlay ? true : undefined}
      aria-labelledby={`nexora-coming-soon-title-${feature}`}
      className={wrapperClassName}
    >
      {/* Pre-feathered ambient glow pools matching Nexora canvas */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={ambientTopStyle}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={ambientBottomStyle}
      />

      {/* Centered card matching Nexora's standard glass-panel card styling */}
      <div
        className="relative z-10 w-full max-w-md rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm nexora-soft-card nexora-soft-sheen px-6 py-10 sm:px-9 sm:py-12 text-center overflow-hidden"
      >
        {/* Floating icon with soft ambient halo */}
        <div className="relative mx-auto mb-7 flex h-28 w-28 items-center justify-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-5 rounded-full nexora-smooth-float"
            style={iconGlowStyle}
          />
          <div
            className="nexora-smooth-float relative flex h-20 w-20 items-center justify-center rounded-3xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/25 text-[var(--brand-primary)] shadow-sm"
          >
            <Icon className="h-9 w-9 stroke-[1.9]" />
          </div>
        </div>

        {/* Exact required title */}
        <h1
          id={`nexora-coming-soon-title-${feature}`}
          className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-heading)] leading-snug"
        >
          {title}
        </h1>

        {/* Exact required Bengali subtitle */}
        <p className="mt-3 text-sm sm:text-[15px] font-medium text-[var(--text-secondary)] leading-relaxed">
          {subtitle}
        </p>

        {/* Functional Back button */}
        <div className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={onBack}
            className="btn-nexora-secondary inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-2.5 text-sm font-semibold active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/45"
          >
            <ArrowLeft className="h-4 w-4 stroke-[2.2]" />
            <span>Back</span>
          </button>
        </div>
      </div>
    </section>
  );
};
