import React from 'react';

interface NexoraLogoProps {
  variant?: 'full' | 'icon' | 'badge' | 'horizontal';
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  className?: string;
  showSubtitle?: boolean;
  lightMode?: boolean; // Force light mode colors (e.g. on white surfaces)
}

export const NexoraLogo: React.FC<NexoraLogoProps> = ({
  variant = 'full',
  size = 'md',
  className = '',
  showSubtitle = true,
  lightMode = false,
}) => {
  // Dimension sizing map
  const iconSizes = {
    xs: 'w-6 h-6',
    sm: 'w-8 h-8',
    md: 'w-10 h-10',
    lg: 'w-14 h-14',
    xl: 'w-20 h-20',
    '2xl': 'w-28 h-28',
  };

  const textSizes = {
    xs: 'text-sm font-bold tracking-wider',
    sm: 'text-base font-extrabold tracking-wider',
    md: 'text-lg font-extrabold tracking-[0.18em]',
    lg: 'text-2xl font-black tracking-[0.2em]',
    xl: 'text-3xl font-black tracking-[0.22em]',
    '2xl': 'text-4xl font-black tracking-[0.25em]',
  };

  const subTextSizes = {
    xs: 'text-[7px] tracking-[0.25em] font-semibold',
    sm: 'text-[9px] tracking-[0.28em] font-bold',
    md: 'text-[11px] tracking-[0.32em] font-bold',
    lg: 'text-xs tracking-[0.35em] font-bold',
    xl: 'text-sm tracking-[0.38em] font-extrabold',
    '2xl': 'text-base tracking-[0.4em] font-extrabold',
  };

  // Emblem Vector: Exact geometric representation of the uploaded Nexora Education mark
  const renderEmblem = () => (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="w-full h-full select-none"
    >
      <defs>
        {/* Electric royal blue gradient for the diagonal slash */}
        <linearGradient id="nexora-blue-diagonal" x1="20" y1="20" x2="80" y2="80" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0055FF" />
          <stop offset="50%" stopColor="#0066FF" />
          <stop offset="100%" stopColor="#0077FF" />
        </linearGradient>
      </defs>

      {/* Left Pillar: High-contrast white/silver */}
      <path
        d="M20 30L45 55V80H20V30Z"
        fill="#F8FAFC"
      />

      {/* Dynamic Electric Blue Diagonal Slash: Runs from top-left (20,20) through center down to bottom-right (80,80) */}
      <path
        d="M20 20L80 80H68L20 32V20Z"
        fill="url(#nexora-blue-diagonal)"
      />

      {/* Right Pillar: High-contrast white/silver */}
      <path
        d="M80 70L55 45V20H80V70Z"
        fill="#F8FAFC"
      />
    </svg>
  );

  if (variant === 'icon') {
    return (
      <div id="nexora-icon-only" className={`inline-flex items-center justify-center flex-shrink-0 ${iconSizes[size]} ${className}`}>
        {renderEmblem()}
      </div>
    );
  }

  if (variant === 'badge') {
    return (
      <div className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-xl bg-[#0B1528] dark:bg-[#0F1726] border border-[#1E2E48] dark:border-[#243247] ${className}`}>
        <div className="w-4 h-4 flex-shrink-0">
          {renderEmblem()}
        </div>
        <span className="text-xs font-bold tracking-wider text-white font-inter">
          NEXORA
        </span>
      </div>
    );
  }

  if (variant === 'horizontal') {
    return (
      <div id="nexora-brand-horizontal" className={`inline-flex items-center gap-2 select-none ${className}`}>
        <div className={`relative flex-shrink-0 ${iconSizes[size]}`}>
          {renderEmblem()}
        </div>
        <div className="flex flex-col text-left leading-none">
          <div className={`font-inter ${textSizes[size]} text-white`}>
            NEXOR<span className="inline-block font-inter">Λ</span>
          </div>
          {showSubtitle && (
            <div className={`text-[#38BDF8] font-inter uppercase flex items-center gap-1 mt-0.5 ${subTextSizes[size]}`}>
              <span className="w-2 h-[1px] bg-[#38BDF8] inline-block opacity-80" />
              <span>EDUCATION</span>
              <span className="w-2 h-[1px] bg-[#38BDF8] inline-block opacity-80" />
            </div>
          )}
        </div>
      </div>
    );
  }

  // Full Stacked Layout (Default: Exactly matches uploaded graphic)
  return (
    <div id="nexora-brand-logo" className={`inline-flex flex-col items-center justify-center select-none text-center ${className}`}>
      {/* Official Geometric Emblem */}
      <div className={`relative flex-shrink-0 mb-1.5 ${iconSizes[size]}`}>
        {renderEmblem()}
      </div>

      {/* NEXORΛ Wordmark */}
      <div className={`font-inter ${textSizes[size]} text-white leading-tight`}>
        NEXOR<span className="inline-block font-inter">Λ</span>
      </div>

      {/* — EDUCATION — Subtitle */}
      {showSubtitle && (
        <div className={`text-[#38BDF8] font-inter uppercase flex items-center justify-center gap-1.5 mt-0.5 ${subTextSizes[size]}`}>
          <span className="w-3 sm:w-4 h-[1.2px] bg-[#38BDF8] inline-block opacity-85" />
          <span className="leading-none">EDUCATION</span>
          <span className="w-3 sm:w-4 h-[1.2px] bg-[#38BDF8] inline-block opacity-85" />
        </div>
      )}
    </div>
  );
};
