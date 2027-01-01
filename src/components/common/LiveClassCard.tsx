import React from 'react';
import { LiveClassItem } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import { useApp } from '../../context/AppContext';
import { SourceBadge } from './SourceBadge';
import { AnimatedView } from './AnimatedView';
import { ThumbnailImage } from './ThumbnailImage';
import { getDirectImageUrl, DEFAULT_COURSE_THUMBNAIL } from '../../lib/mediaUtils';
import { Play, Radio, Calendar, Clock, User, Users } from 'lucide-react';

interface LiveClassCardProps {
  liveClass: LiveClassItem;
  className?: string;
}

export const LiveClassCard: React.FC<LiveClassCardProps> = React.memo(({
  liveClass,
  className = '',
}) => {
  const { language, t } = useLanguage();
  const { openLiveClass } = useApp();

  const title = language === 'bn' ? liveClass.titleBn : liveClass.title;
  const courseTitle = language === 'bn' ? liveClass.courseTitleBn : liveClass.courseTitle;
  const subjectTitle = language === 'bn' ? liveClass.subjectTitleBn : liveClass.subjectTitle;

  const isLive = liveClass.status === 'live';
  const isUpcoming = liveClass.status === 'upcoming';

  return (
    <AnimatedView
      className="h-full"
      yOffset={18}
      glow={isLive ? 'red' : isUpcoming ? 'brand' : 'neutral'}
      glowSecondary={isLive ? 'rose' : undefined}
      glowIntensity={isLive ? 'medium' : 'subtle'}
    >
      <div
        id={`live-class-card-${liveClass.id}`}
        className={`rounded-3xl glass-panel interactive-card overflow-hidden flex flex-col justify-between transition-all duration-200 hover:border-[var(--brand-primary)]/40 active:scale-[0.99] ${className}`}
      >
        {/* Top Banner Image with Live Badge */}
        <div className="relative aspect-[16/9] w-full shrink-0 overflow-hidden bg-[var(--bg-secondary)] dark:bg-[#0B1B33]">
          <ThumbnailImage
            src={getDirectImageUrl(liveClass.thumbnail)}
            alt={title}
            priority={isLive}
            width={640}
            height={360}
            className="w-full h-full object-cover opacity-90 hover:scale-105 transition-transform duration-500"
          />

          {/* Live Status indicator overlay */}
          <div className="absolute top-3 left-3">
            {isLive ? (
              <div className="px-3 py-1 rounded-full bg-rose-600/95 text-white text-[11px] font-bold tracking-wide flex items-center gap-1.5 shadow-md">
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                <span>{t('liveNowBadge')}</span>
              </div>
            ) : isUpcoming ? (
              <div className="px-3 py-1 rounded-full bg-[var(--btn-primary-bg)]/95 text-[var(--btn-primary-text)] text-[11px] font-semibold flex items-center gap-1.5 shadow-md">
                <Calendar className="w-3.5 h-3.5" />
                <span>{t('tabUpcoming')}</span>
              </div>
            ) : (
              <div className="px-3 py-1 rounded-full bg-slate-900/90 text-slate-300 text-[11px] font-medium">
                {t('tabEnded')}
              </div>
            )}
          </div>

          {/* Attendees Count overlay */}
          {liveClass.attendeesCount && isLive && (
            <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-slate-950/85 text-slate-200 text-[10px] font-semibold flex items-center gap-1.5 border border-white/10">
              <Users className="w-3.5 h-3.5 text-sky-400" />
              <span>{liveClass.attendeesCount}</span>
            </div>
          )}
        </div>

        {/* Content Area */}
        <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between">
          <div>
            {/* Breadcrumb course/subject indicator */}
            <div className="text-[11px] font-medium sm:font-semibold text-[var(--brand-primary)] mb-1.5 line-clamp-1">
              {courseTitle} • {subjectTitle}
            </div>

            <h3 className="text-sm sm:text-base font-semibold text-[var(--text-heading)] line-clamp-2 leading-snug">
              {title}
            </h3>

            <div className="mt-3.5 space-y-1.5 text-xs text-[var(--text-secondary)]">
              <div className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                <span className="font-medium text-[var(--text-primary)]">{liveClass.instructorName}</span>
              </div>
              <div className="flex items-center gap-3 font-normal text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5 font-mixed">
                  <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <span className="font-medium font-inter">{liveClass.date}</span>
                </span>
                <span className="flex items-center gap-1.5 font-mixed">
                  <Clock className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <span className="font-medium font-inter">{liveClass.time}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Bottom Actions & Source badge */}
          <div className="mt-4 pt-3.5 border-t border-[var(--border-color)] flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <SourceBadge sourceType={liveClass.sourceType} sourceLabel={liveClass.sourceLabel} size="sm" />
            </div>

            <button
              id={`join-live-btn-${liveClass.id}`}
              onClick={() => openLiveClass(liveClass.id)}
              className={`w-full py-2.5 px-4 rounded-2xl font-semibold text-xs flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer button-text ${
                isLive
                  ? 'bg-[var(--error-base)] hover:bg-rose-700 text-white shadow-md'
                  : 'btn-nexora-primary shadow-sm'
              }`}
            >
              {isLive ? <Radio className="w-4 h-4 animate-pulse" /> : <Play className="w-4 h-4 fill-current" />}
              <span>{isLive ? t('joinLiveBtn') : t('resumeClass')}</span>
            </button>
          </div>
        </div>
      </div>
    </AnimatedView>
  );
});
