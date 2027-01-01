import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Course } from '../../types';
import { formatCurrencyAmount, resolvePreBookingState } from '../../lib/coursePricing';
import { CalendarClock, Clock, Tag } from 'lucide-react';

interface CoursePreBookingBannerProps {
  course: Partial<
    Pick<
      Course,
      | 'preBookingEnabled'
      | 'preBookingPrice'
      | 'preBookingEndAt'
      | 'preBookingLabel'
      | 'price'
      | 'discountPrice'
      | 'originalPrice'
      | 'discountedPrice'
      | 'isFree'
      | 'currency'
    >
  >;
  language: 'bn' | 'en';
  showDeadline?: boolean;
  className?: string;
}

export const CoursePreBookingBanner: React.FC<CoursePreBookingBannerProps> = React.memo(({
  course,
  language,
  showDeadline = false,
  className = '',
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const containerRef = useRef<HTMLDivElement>(null);
  const isBn = language === 'bn';

  const state = useMemo(
    () => resolvePreBookingState(course, nowMs, language),
    [
      course.preBookingEnabled,
      course.preBookingPrice,
      course.preBookingEndAt,
      course.preBookingLabel,
      course.price,
      course.discountPrice,
      course.originalPrice,
      course.discountedPrice,
      course.isFree,
      course.currency,
      nowMs,
      language,
    ]
  );

  // Only tick every second when an active future countdown is actually visible
  useEffect(() => {
    if (state.status !== 'active' || state.endAtMs === null) return;
    const endAt = state.endAtMs;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      if (containerRef.current && containerRef.current.offsetParent === null) return;
      const current = Date.now();
      setNowMs(current);
      if (current >= endAt) {
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [state.status, state.endAtMs]);

  if (!state.enabled || state.status === 'disabled') {
    return null;
  }

  const currency = course.currency || '৳';

  if (state.status === 'expired') {
    return (
      <div
        className={`rounded-xl bg-slate-100/90 dark:bg-[#0d1a2e]/80 border border-slate-200 dark:border-slate-700/60 px-3 py-2 flex items-center justify-between gap-2 ${className}`}
      >
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 min-w-0">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            {isBn ? 'প্রি-বুকিং শেষ হয়েছে' : 'Pre-booking closed'}
          </span>
        </div>
        {state.formattedDeadline && (
          <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 shrink-0 font-inter">
            {state.formattedDeadline}
          </span>
        )}
      </div>
    );
  }

  const hasOfferRow = state.preBookingPrice !== null;

  return (
    <div
      ref={containerRef}
      className={`rounded-xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/25 px-3 py-2.5 space-y-2 ${className}`}
    >
      {state.status === 'active' ? (
        <div className="space-y-0.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--brand-text-emphasis)] min-w-0">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {course.preBookingLabel?.trim()
                  ? course.preBookingLabel.trim()
                  : isBn
                    ? 'প্রি-বুকিং শেষ হতে বাকি'
                    : 'Prebook ends in'}
              </span>
            </div>
            <span className="text-[11px] sm:text-xs font-bold text-slate-900 dark:text-white font-inter tabular-nums shrink-0 tracking-tight">
              {state.formattedCountdown}
            </span>
          </div>
          {showDeadline && state.formattedDeadline && (
            <p className="text-[10px] text-slate-500 dark:text-slate-400 pl-5 font-inter">
              {isBn ? 'শেষ সময়:' : 'Ends:'} {state.formattedDeadline}
            </p>
          )}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--brand-text-emphasis)] min-w-0">
            <CalendarClock className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{state.label}</span>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider border border-[var(--brand-primary)]/40 text-[var(--brand-text-emphasis)] bg-[var(--brand-soft)] shrink-0 font-inter">
            PREBOOK
          </span>
        </div>
      )}

      {hasOfferRow && (
        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--brand-primary)]/20">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-200 min-w-0">
            <Tag className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
            <span className="truncate">
              {state.preBookingSavings > 0 ? (
                <>
                  {isBn ? 'সাশ্রয় ' : 'Save '}
                  <strong className="font-bold font-inter text-slate-900 dark:text-white tabular-nums">
                    {formatCurrencyAmount(state.preBookingSavings, currency)}
                  </strong>
                  {isBn ? ' · ' : ' with'}
                </>
              ) : (
                <>
                  {isBn ? 'প্রি-বুক মূল্য ' : 'Pre-book '}
                  <strong className="font-bold font-inter text-slate-900 dark:text-white tabular-nums">
                    {formatCurrencyAmount(state.preBookingPrice!, currency)}
                  </strong>
                </>
              )}
            </span>
          </div>
          <span className="px-2.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider border border-[var(--brand-primary)]/45 text-[var(--brand-text-emphasis)] bg-[var(--brand-soft)] shrink-0 font-inter">
            PREBOOK
          </span>
        </div>
      )}
    </div>
  );
});
