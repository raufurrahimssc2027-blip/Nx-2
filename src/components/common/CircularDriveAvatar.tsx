import React, { useEffect, useMemo, useState } from 'react';
import { getNameInitials, resolvePlatformAvatarSrc } from '../../lib/platformService';

interface CircularDriveAvatarProps {
  src?: string | null;
  name: string;
  sizeClass?: string;
  textSizeClass?: string;
  ringClass?: string;
  sizePx?: number;
  variant?: 'platform' | 'instructor';
  className?: string;
}

export const CircularDriveAvatar: React.FC<CircularDriveAvatarProps> = ({
  src,
  name,
  sizeClass = 'w-12 h-12',
  textSizeClass = 'text-sm',
  ringClass = 'ring-2 ring-blue-500/20 dark:ring-blue-400/25',
  sizePx = 400,
  variant = 'instructor',
  className = '',
}) => {
  const resolvedSrc = useMemo(() => resolvePlatformAvatarSrc(src, sizePx), [src, sizePx]);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [resolvedSrc]);

  const initials = useMemo(() => getNameInitials(name), [name]);

  const fallbackGradient =
    variant === 'platform'
      ? 'bg-gradient-to-br from-blue-500/20 via-indigo-500/20 to-violet-500/25 text-blue-700 dark:text-blue-200 border border-blue-500/25'
      : 'bg-gradient-to-br from-indigo-500/20 via-violet-500/20 to-purple-500/25 text-indigo-700 dark:text-indigo-200 border border-indigo-500/25';

  const showFallback = !resolvedSrc || hasError;

  return (
    <div
      className={`relative shrink-0 rounded-full overflow-hidden flex items-center justify-center select-none ${sizeClass} ${ringClass} ${
        showFallback ? fallbackGradient : 'bg-slate-100 dark:bg-slate-800/80'
      } ${className}`}
    >
      {!showFallback ? (
        <img
          src={resolvedSrc}
          alt={name || 'Avatar'}
          referrerPolicy="no-referrer"
          decoding="async"
          loading="lazy"
          onError={() => setHasError(true)}
          className="w-full h-full object-cover object-center"
        />
      ) : (
        <span className={`font-bold tracking-tight ${textSizeClass}`}>{initials}</span>
      )}
    </div>
  );
};
