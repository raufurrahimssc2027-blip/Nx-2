import React, { useState, useEffect } from 'react';
import { BookOpen } from 'lucide-react';
import { buildEbookDriveThumbnailUrl, isValidEbookDriveFileId } from '../../lib/ebookDriveUtils';
import { loadedThumbnailUrlCache } from '../../lib/mediaUtils';
import type { Ebook } from '../../types';

interface EbookCoverProps {
  ebook: Pick<Ebook, 'id' | 'title' | 'author' | 'subjectName' | 'classBatchName' | 'thumbnailDriveFileId' | 'thumbnailSourceUrl' | 'accessType'>;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

/**
 * Upright 3:4 portrait E-Book cover matching the attached reference video presentation.
 * Uses `referrerPolicy="no-referrer"` and a styled typographic fallback so covers never break.
 */
export const EbookCover: React.FC<EbookCoverProps> = React.memo(({
  ebook,
  className = '',
  size = 'md',
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const primarySrc =
    ebook.thumbnailDriveFileId && isValidEbookDriveFileId(ebook.thumbnailDriveFileId)
      ? buildEbookDriveThumbnailUrl(ebook.thumbnailDriveFileId, size === 'lg' ? 1000 : 600)
      : ebook.thumbnailSourceUrl || '';

  useEffect(() => {
    setImgFailed(false);
  }, [primarySrc]);

  const showImage = Boolean(primarySrc) && !imgFailed;

  const fallbackAccent =
    ebook.accessType === 'free'
      ? 'from-[#0C2D57] via-[#0B1F3A] to-[#081529]'
      : 'from-[#162347] via-[#0E1B38] to-[#071123]';

  const coverWidth = size === 'lg' ? 450 : size === 'sm' ? 180 : 300;
  const coverHeight = size === 'lg' ? 600 : size === 'sm' ? 240 : 400;

  return (
    <div
      className={`relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-slate-900 shadow-[0_14px_30px_-10px_rgba(2,8,23,0.65)] ring-1 ring-white/10 transition-transform duration-200 select-none ${className}`}
    >
      {showImage ? (
        <img
          src={primarySrc}
          alt={`${ebook.title} cover`}
          width={coverWidth}
          height={coverHeight}
          referrerPolicy="no-referrer"
          loading="eager"
          decoding="async"
          fetchPriority={size === 'lg' ? 'high' : 'auto'}
          draggable={false}
          onLoad={() => loadedThumbnailUrlCache.add(primarySrc)}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover object-center transition-transform duration-300 ease-out"
        />
      ) : (
        <div
          className={`flex h-full w-full flex-col justify-between bg-gradient-to-br ${fallbackAccent} p-3.5 text-white`}
        >
          <div className="flex items-center justify-between text-[10px] font-medium text-sky-300/90">
            <span className="truncate">{ebook.classBatchName || 'Nexora'}</span>
            <BookOpen className="h-3.5 w-3.5 shrink-0 opacity-80" />
          </div>
          <div className="my-auto space-y-1.5 text-center">
            <p
              className={`font-bold leading-snug text-white ${
                size === 'sm' ? 'text-xs line-clamp-3' : 'text-sm sm:text-base line-clamp-4'
              }`}
            >
              {ebook.title}
            </p>
            {ebook.subjectName && (
              <p className="text-[10px] text-sky-200/75 line-clamp-1">{ebook.subjectName}</p>
            )}
          </div>
          <p className="truncate text-center text-[10px] text-slate-300/80">
            {ebook.author || 'Nexora Education'}
          </p>
        </div>
      )}
    </div>
  );
});
