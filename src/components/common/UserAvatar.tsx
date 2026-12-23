import React, { useEffect, useState } from 'react';

interface UserAvatarProps {
  src?: string | null;
  name?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

export const UserAvatar: React.FC<UserAvatarProps> = React.memo(({
  src,
  name = 'User',
  size = 'md',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);
  const cleanSrc = (src || '').trim();

  useEffect(() => {
    setImgError(false);
  }, [cleanSrc]);

  const hasImage = Boolean(
    cleanSrc &&
      !imgError &&
      !cleanSrc.includes('unsplash.com/photo-1534528741775-53994a69daeb')
  );

  const sizeClasses = {
    xs: 'w-5 h-5 text-[9px] rounded-md',
    sm: 'w-6 h-6 text-[10px] rounded-lg',
    md: 'w-10 h-10 text-sm rounded-xl',
    lg: 'w-14 h-14 text-lg rounded-2xl',
    xl: 'w-16 h-16 text-xl rounded-2xl',
  }[size] || 'w-10 h-10 text-sm rounded-xl';

  const initials = (name || 'U').trim().charAt(0).toUpperCase();

  return (
    <div
      className={`relative overflow-hidden flex-shrink-0 bg-gradient-to-br from-[var(--brand-primary)] to-[var(--brand-secondary, #2563eb)] flex items-center justify-center font-bold text-white shadow-2xs ${sizeClasses} ${className}`}
    >
      {hasImage ? (
        <img
          src={cleanSrc}
          alt={name}
          loading="eager"
          decoding="async"
          className="w-full h-full object-cover"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
        />
      ) : (
        <span>{initials}</span>
      )}
    </div>
  );
});
