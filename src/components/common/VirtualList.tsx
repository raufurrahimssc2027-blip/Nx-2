import React, { useState, useEffect, useRef, useMemo } from 'react';

interface VirtualListProps<T> {
  items: T[];
  renderItem: (item: T, index: number) => React.ReactNode;
  itemHeight?: number;
  className?: string;
  containerClassName?: string;
  overscan?: number;
  useWindowScroll?: boolean;
  getItemKey?: (item: T, index: number) => string | number;
}

export function VirtualList<T>({
  items,
  renderItem,
  itemHeight = 100,
  className = '',
  containerClassName = '',
  overscan = 10,
  useWindowScroll = true,
  getItemKey,
}: VirtualListProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const containerAbsTopRef = useRef<number>(0);
  const [range, setRange] = useState<{ startIndex: number; endIndex: number }>({
    startIndex: 0,
    endIndex: Math.min(items.length, Math.ceil(800 / itemHeight) + overscan),
  });
  const rafIdRef = useRef<number | null>(null);

  const totalItems = items.length;
  const totalHeight = totalItems * itemHeight;

  useEffect(() => {
    const measureContainerPosition = () => {
      if (useWindowScroll && containerRef.current) {
        const winY = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
        const rect = containerRef.current.getBoundingClientRect();
        if (rect.width > 0 || rect.height > 0) {
          containerAbsTopRef.current = rect.top + winY;
        }
      }
    };

    const computeRange = () => {
      let relScrollTop = 0;
      let viewHeight = window.innerHeight || 800;

      if (useWindowScroll) {
        const winY = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
        const el = containerRef.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 || rect.height > 0) {
            containerAbsTopRef.current = rect.top + winY;
          } else {
            // Hidden tab (display: none): keep previously rendered range intact so nothing blanks out
            return;
          }
        }
        relScrollTop = Math.max(0, winY - containerAbsTopRef.current);
      } else if (containerRef.current) {
        relScrollTop = containerRef.current.scrollTop;
        viewHeight = containerRef.current.clientHeight || 600;
      }

      const start = Math.max(0, Math.floor(relScrollTop / itemHeight) - overscan);
      const end = Math.min(totalItems, Math.ceil((relScrollTop + viewHeight) / itemHeight) + overscan);

      setRange((prev) => {
        if (prev.startIndex === start && prev.endIndex === end) {
          return prev;
        }
        return { startIndex: start, endIndex: end };
      });
    };

    const handleResize = () => {
      measureContainerPosition();
      computeRange();
    };

    const handleScroll = () => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(() => {
        rafIdRef.current = null;
        computeRange();
      });
    };

    handleResize();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      resizeObserver = new ResizeObserver(() => {
        handleResize();
      });
      resizeObserver.observe(containerRef.current);
    }

    const handleTabEnter = () => {
      window.requestAnimationFrame(() => {
        handleResize();
      });
    };
    window.addEventListener('nexora-tab-enter', handleTabEnter);

    if (useWindowScroll) {
      window.addEventListener('scroll', handleScroll, { passive: true });
      window.addEventListener('resize', handleResize, { passive: true });
    } else {
      const el = containerRef.current;
      if (el) {
        el.addEventListener('scroll', handleScroll, { passive: true });
      }
      window.addEventListener('resize', handleResize, { passive: true });
    }

    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      window.removeEventListener('nexora-tab-enter', handleTabEnter);
      if (useWindowScroll) {
        window.removeEventListener('scroll', handleScroll);
        window.removeEventListener('resize', handleResize);
      } else {
        const el = containerRef.current;
        if (el) {
          el.removeEventListener('scroll', handleScroll);
        }
        window.removeEventListener('resize', handleResize);
      }
    };
  }, [useWindowScroll, itemHeight, totalItems, overscan]);

  const shouldRenderAll = totalItems <= 24;

  const { startIndex, endIndex } = useMemo(() => {
    if (shouldRenderAll) {
      return { startIndex: 0, endIndex: totalItems };
    }
    return {
      startIndex: Math.min(range.startIndex, Math.max(0, totalItems - 1)),
      endIndex: Math.min(totalItems, range.endIndex),
    };
  }, [shouldRenderAll, range.startIndex, range.endIndex, totalItems]);

  const offsetY = shouldRenderAll ? 0 : startIndex * itemHeight;
  const visibleItems = shouldRenderAll ? items : items.slice(startIndex, endIndex);

  if (totalItems === 0) {
    return null;
  }

  if (shouldRenderAll) {
    return (
      <div
        ref={containerRef}
        className={`relative virtual-list-container ${useWindowScroll ? '' : 'overflow-y-auto'} ${containerClassName}`}
        style={!useWindowScroll ? { maxHeight: '70vh', WebkitOverflowScrolling: 'touch' } : undefined}
      >
        <div className={`w-full relative ${className}`}>
          {items.map((item, actualIndex) => {
            const itemKey = getItemKey
              ? getItemKey(item, actualIndex)
              : (item as any)?.id ?? actualIndex;
            return (
              <div key={itemKey} style={{ minHeight: `${itemHeight}px` }}>
                {renderItem(item, actualIndex)}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`relative virtual-list-container ${useWindowScroll ? '' : 'overflow-y-auto'} ${containerClassName}`}
      style={!useWindowScroll ? { maxHeight: '70vh', WebkitOverflowScrolling: 'touch' } : undefined}
    >
      <div
        className={`w-full relative ${className}`}
        style={{
          height: `${totalHeight}px`,
        }}
      >
        <div
          className="absolute top-0 left-0 right-0 w-full"
          style={{
            transform: `translate3d(0, ${offsetY}px, 0)`,
          }}
        >
          {visibleItems.map((item, idx) => {
            const actualIndex = startIndex + idx;
            const itemKey = getItemKey
              ? getItemKey(item, actualIndex)
              : (item as any)?.id ?? actualIndex;
            return (
              <div key={itemKey} style={{ minHeight: `${itemHeight}px` }}>
                {renderItem(item, actualIndex)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
