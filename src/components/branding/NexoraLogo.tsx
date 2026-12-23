import React from 'react';

interface NexoraLogoProps {
  variant?: 'full' | 'icon' | 'badge' | 'horizontal';
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | number;
  className?: string;
  showSubtitle?: boolean;
  /** Force light-surface dark-navy artwork (true), force dark-surface white artwork (false), or omit to follow active theme automatically. */
  lightMode?: boolean;
}

const ICON_SIZES = {
  xs: 'w-7 h-7',
  sm: 'w-10 h-10',
  md: 'w-12 h-12',
  lg: 'w-16 h-16',
  xl: 'w-24 h-24',
  '2xl': 'w-32 h-32',
};

const HORIZONTAL_HEIGHTS = {
  xs: 'h-8 sm:h-9',
  sm: 'h-10 sm:h-11',
  md: 'h-12',
  lg: 'h-16',
  xl: 'h-20',
  '2xl': 'h-24',
};

const FULL_WIDTHS = {
  xs: 'w-24',
  sm: 'w-32',
  md: 'w-40 sm:w-44',
  lg: 'w-48',
  xl: 'w-56',
  '2xl': 'w-64',
};

interface ThemedLogoImgProps {
  lightSrc: string;
  darkSrc: string;
  alt: string;
  className: string;
  lightMode?: boolean;
}

const ThemedLogoImg: React.FC<ThemedLogoImgProps> = ({
  lightSrc,
  darkSrc,
  alt,
  className,
  lightMode,
}) => {
  if (lightMode === true) {
    return (
      <img
        src={lightSrc}
        alt={alt}
        className={`${className} select-none`}
        draggable={false}
      />
    );
  }
  if (lightMode === false) {
    return (
      <img
        src={darkSrc}
        alt={alt}
        className={`${className} select-none`}
        draggable={false}
      />
    );
  }
  return (
    <>
      <img
        src={lightSrc}
        alt={alt}
        className={`${className} dark:hidden select-none`}
        draggable={false}
      />
      <img
        src={darkSrc}
        alt={alt}
        className={`${className} hidden dark:block select-none`}
        draggable={false}
      />
    </>
  );
};

type LogoSizeKey = keyof typeof ICON_SIZES;

function resolveSizeKey(size: LogoSizeKey | number): LogoSizeKey {
  if (typeof size === 'number') {
    if (size <= 28) return 'xs';
    if (size <= 40) return 'sm';
    if (size <= 56) return 'md';
    if (size <= 72) return 'lg';
    if (size <= 104) return 'xl';
    return '2xl';
  }
  return size;
}

export const NexoraLogo = ({
  variant = 'full',
  size = 'md',
  className = '',
  showSubtitle = true,
  lightMode,
}: NexoraLogoProps) => {
  const sizeKey: LogoSizeKey = resolveSizeKey(size);

  if (variant === 'icon') {
    const style = typeof size === 'number' ? { width: size, height: size } : undefined;
    return (
      <div
        id="nexora-icon-only"
        style={style}
        className={`inline-flex items-center justify-center flex-shrink-0 ${typeof size === 'number' ? '' : ICON_SIZES[sizeKey]} ${className}`}
      >
        <ThemedLogoImg
          lightSrc="/nexora-mark.png"
          darkSrc="/nexora-mark-dark.png"
          alt="Nexora Education"
          className="w-full h-full object-contain"
          lightMode={lightMode}
        />
      </div>
    );
  }

  if (variant === 'badge') {
    return (
      <div
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-2xl bg-[#0B1D3D] dark:bg-[#0D2147] border border-[#1D355E] dark:border-[#24406E] shadow-sm ${className}`}
      >
        <img
          src="/nexora-mark-dark.png"
          alt="Nexora"
          className="w-5 h-5 flex-shrink-0 object-contain select-none"
          draggable={false}
        />
        <img
          src="/nexora-wordmark-only-dark.png"
          alt="NEXORA"
          className="h-3.5 w-auto object-contain select-none"
          draggable={false}
        />
      </div>
    );
  }

  if (variant === 'horizontal') {
    const hClass = HORIZONTAL_HEIGHTS[sizeKey];
    if (!showSubtitle) {
      return (
        <div
          id="nexora-brand-horizontal"
          className={`inline-flex items-center gap-2 select-none ${className}`}
        >
          <ThemedLogoImg
            lightSrc="/nexora-mark.png"
            darkSrc="/nexora-mark-dark.png"
            alt="Nexora"
            className={`${hClass} w-auto object-contain flex-shrink-0`}
            lightMode={lightMode}
          />
          <ThemedLogoImg
            lightSrc="/nexora-wordmark-only.png"
            darkSrc="/nexora-wordmark-only-dark.png"
            alt="NEXORA"
            className="h-[52%] max-h-6 w-auto object-contain flex-shrink-0"
            lightMode={lightMode}
          />
        </div>
      );
    }

    return (
      <div
        id="nexora-brand-horizontal"
        className={`inline-flex items-center select-none ${className}`}
      >
        <ThemedLogoImg
          lightSrc="/nexora-horizontal.png"
          darkSrc="/nexora-horizontal-dark.png"
          alt="Nexora Education"
          className={`${hClass} w-auto object-contain`}
          lightMode={lightMode}
        />
      </div>
    );
  }

  // Exact full stacked lockup (N mark + NEXORA + — EDUCATION —)
  return (
    <div
      id="nexora-brand-logo"
      className={`inline-flex items-center justify-center select-none ${FULL_WIDTHS[sizeKey]} ${className}`}
    >
      <ThemedLogoImg
        lightSrc="/nexora-logo.png"
        darkSrc="/nexora-logo-dark.png"
        alt="Nexora Education"
        className="w-full h-auto object-contain"
        lightMode={lightMode}
      />
    </div>
  );
};
