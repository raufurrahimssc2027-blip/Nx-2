import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  DEFAULT_COURSE_THUMBNAIL,
  failedThumbnailUrlCache,
  loadedThumbnailUrlCache,
} from '../../lib/mediaUtils';

interface ThumbnailImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackSrc?: string;
  priority?: boolean;
  width?: number;
  height?: number;
  tintRgb?: string;
  showWatermark?: boolean;
}

/**
 * High-speed thumbnail image component:
 * - Renders immediately at full opacity for cached/preloaded URLs (0ms blank flash)
 * - Uses eager loading across thumbnails so scrolled cards are already decoded ahead of view
 * - Uses high fetchPriority for hero/above-the-fold thumbnails
 */
export const ThumbnailImage: React.FC<ThumbnailImageProps> = React.memo(({
  src,
  alt,
  className = 'w-full h-full object-cover',
  fallbackSrc = DEFAULT_COURSE_THUMBNAIL,
  priority = false,
  width,
  height,
  tintRgb,
  showWatermark = true,
}) => {
  const initialResolvedSrc = failedThumbnailUrlCache.has(src) ? fallbackSrc : src;
  const [effectiveSrc, setEffectiveSrc] = useState<string>(initialResolvedSrc);
  const [isLoaded, setIsLoaded] = useState<boolean>(() => loadedThumbnailUrlCache.has(initialResolvedSrc));
  const imgRef = useRef<HTMLImageElement>(null);

  const prevSrcRef = useRef<string>(initialResolvedSrc);

  useLayoutEffect(() => {
    const nextSrc = failedThumbnailUrlCache.has(src) ? fallbackSrc : src;
    if (prevSrcRef.current !== nextSrc) {
      prevSrcRef.current = nextSrc;
      setEffectiveSrc(nextSrc);
      setIsLoaded(loadedThumbnailUrlCache.has(nextSrc));
    } else if (loadedThumbnailUrlCache.has(nextSrc)) {
      setIsLoaded(true);
    }
  }, [src, fallbackSrc]);

  useLayoutEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      loadedThumbnailUrlCache.add(effectiveSrc);
      setIsLoaded(true);
    }
  }, [effectiveSrc]);

  const handleLoad = () => {
    loadedThumbnailUrlCache.add(effectiveSrc);
    setIsLoaded(true);
  };

  const handleError = () => {
    failedThumbnailUrlCache.add(effectiveSrc);
    if (effectiveSrc !== fallbackSrc) {
      setEffectiveSrc(fallbackSrc);
      setIsLoaded(loadedThumbnailUrlCache.has(fallbackSrc));
    } else {
      setIsLoaded(true);
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden">
      {!isLoaded && (
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none z-0"
          style={
            tintRgb
              ? {
                  background: `radial-gradient(circle at 35% 30%, rgba(${tintRgb}, 0.22), rgba(${tintRgb}, 0.06) 70%, transparent 100%)`,
                }
              : {
                  background: 'linear-gradient(135deg, rgba(148, 163, 184, 0.14), rgba(148, 163, 184, 0.06))',
                }
          }
        />
      )}
      <img
        ref={imgRef}
        src={effectiveSrc}
        alt={alt}
        width={width}
        height={height}
        loading="eager"
        decoding="auto"
        fetchPriority={priority ? 'high' : 'auto'}
        referrerPolicy="no-referrer"
        onLoad={handleLoad}
        onError={handleError}
        className={`${className} ${isLoaded ? 'opacity-100' : 'opacity-0 transition-opacity duration-150'}`}
      />
      {showWatermark && (
        <div className="absolute top-2 right-2 z-20 pointer-events-none px-1.5 py-0.5 rounded-md bg-slate-950/75 backdrop-blur-xs border border-white/20 flex items-center gap-1 shadow-md opacity-95">
          <img
            src="/nexora-mark-dark.png"
            alt="Nexora"
            draggable={false}
            className="w-3 h-3 object-contain shrink-0"
          />
          <span className="text-[9px] font-black tracking-wider text-white font-inter">NEXORA</span>
        </div>
      )}
    </div>
  );
});
