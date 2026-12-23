import React, { useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { LiveClassCard } from '../components/common/LiveClassCard';
import { EmptyState } from '../components/common/EmptyState';
import { AnimatedView } from '../components/common/AnimatedView';
import { Radio, Calendar, Clock } from 'lucide-react';
import { LiveClassStatus } from '../types';

export const LiveClassesView: React.FC = () => {
  const { t } = useLanguage();
  const { liveClasses } = useApp();

  const [activeTab, setActiveTab] = useState<LiveClassStatus>('live');

  const filteredLive = liveClasses.filter((l) => l.status === activeTab);

  return (
    <div id="live-classes-hub-view" className="space-y-4 pb-28 max-w-2xl mx-auto px-4 pt-3">
      {/* Section Header */}
      <AnimatedView yOffset={16}>
        <div>
          <div className="flex items-center gap-2">
            <div className="w-2.5 h-2.5 rounded-full bg-[var(--error-base)] animate-ping" />
            <h2 className="nx-h1 app-heading">
              {t('liveClassesTitle')}
            </h2>
          </div>
          <p className="nx-body text-[var(--text-secondary)] mt-0.5">
            {t('liveClassesSubtitle')}
          </p>
        </div>
      </AnimatedView>

      {/* 3 Status Filter Tabs */}
      <AnimatedView yOffset={18} delay={40}>
        <div className="flex p-1.5 rounded-2xl glass-dock shadow-sm">
          <button
            onClick={() => setActiveTab('live')}
            className={`flex-1 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer button-text ${
              activeTab === 'live'
                ? 'bg-[var(--error-soft)] text-[var(--error-text)] border border-[var(--error-border)] shadow-2xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-[var(--error-base)] animate-pulse" />
            <span>{t('tabLiveNow')}</span>
          </button>

          <button
            onClick={() => setActiveTab('upcoming')}
            className={`flex-1 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer button-text ${
              activeTab === 'upcoming'
                ? 'bg-[var(--brand-soft)] text-[var(--brand-primary)] border border-[var(--brand-primary)]/25 shadow-2xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>{t('tabUpcoming')}</span>
          </button>

          <button
            onClick={() => setActiveTab('ended')}
            className={`flex-1 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer button-text ${
              activeTab === 'ended'
                ? 'bg-[var(--surface-secondary)] text-[var(--text-primary)] border border-[var(--border-color)] shadow-2xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>{t('tabEnded')}</span>
          </button>
        </div>
      </AnimatedView>

      {/* Live Class Cards Grid */}
      {filteredLive.length === 0 ? (
        <AnimatedView>
          <EmptyState
            icon={Radio}
            title={
              activeTab === 'live'
                ? t('noLiveNow')
                : activeTab === 'upcoming'
                ? t('noUpcomingLive')
                : t('noEndedLive')
            }
            description={
              activeTab === 'live'
                ? t('noLiveNowDesc')
                : undefined
            }
          />
        </AnimatedView>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {filteredLive.map((live) => (
            <LiveClassCard key={live.id} liveClass={live} />
          ))}
        </div>
      )}
    </div>
  );
};
