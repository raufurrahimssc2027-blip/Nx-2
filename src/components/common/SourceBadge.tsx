import React from 'react';
import { SourceType, SlideSourceType } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import { FileText, Layers, PlayCircle, Globe, Video } from 'lucide-react';

interface SourceBadgeProps {
  sourceType?: SourceType | SlideSourceType | string;
  sourceLabel?: string;
  sourceUrl?: string;
  sourceIndex?: number;
  className?: string;
  size?: 'sm' | 'md';
}

/** Sanitize any vendor/provider names to keep sources strictly generic for students */
export function sanitizeSourceLabel(label?: string, fallbackIndex?: number, language: 'bn' | 'en' = 'bn'): string {
  const defaultIdx = fallbackIndex !== undefined ? fallbackIndex : 1;
  const defaultName = language === 'bn' ? `উৎস ${defaultIdx}` : `Source ${defaultIdx}`;

  if (!label) return defaultName;

  // Mask out all vendor and hosting names
  const lower = label.toLowerCase();
  if (
    lower.includes('youtube') ||
    lower.includes('mediadelivery') ||
    lower.includes('bunny') ||
    lower.includes('vimeo') ||
    lower.includes('drive') ||
    lower.includes('gemini') ||
    lower.includes('cloud embed')
  ) {
    const numMatch = label.match(/\d+/);
    if (numMatch) {
      return language === 'bn' ? `উৎস ${numMatch[0]}` : `Source ${numMatch[0]}`;
    }
    return defaultName;
  }

  return label;
}

export const SourceBadge: React.FC<SourceBadgeProps> = React.memo(({
  sourceType,
  sourceLabel,
  sourceUrl,
  sourceIndex,
  className = '',
  size = 'sm',
}) => {
  const { language } = useLanguage();

  const getIcon = () => {
    switch (sourceType) {
      case 'google_docs':
        return <FileText className={size === 'sm' ? 'w-3.5 h-3.5 text-blue-500' : 'w-4 h-4 text-blue-500'} />;
      case 'google_slides':
        return <Layers className={size === 'sm' ? 'w-3.5 h-3.5 text-amber-500' : 'w-4 h-4 text-amber-500'} />;
      case 'external_link':
      case 'external_doc':
        return <Globe className={size === 'sm' ? 'w-3.5 h-3.5 text-emerald-500' : 'w-4 h-4 text-emerald-500'} />;
      case 'youtube':
      case 'youtube_unlisted_live':
      case 'youtube_live':
      case 'mediadelivery':
      case 'vidinfra':
      case 'direct_video':
      case 'iframe':
      default:
        // Always display professional, neutral player icon for video sources so students never see vendor logos
        return <Video className={size === 'sm' ? 'w-3.5 h-3.5 text-indigo-500' : 'w-4 h-4 text-indigo-500'} />;
    }
  };

  const getLabel = () => {
    const cleaned = sanitizeSourceLabel(sourceLabel, sourceIndex, language as any);
    if (sourceLabel) {
      return cleaned;
    }
    const idx = sourceIndex !== undefined ? sourceIndex : 1;
    return language === 'bn' ? `উৎস ${idx}` : `Source ${idx}`;
  };

  const glowTone =
    sourceType === 'google_docs'
      ? 'blue'
      : sourceType === 'google_slides'
      ? 'amber'
      : sourceType === 'external_link' || sourceType === 'external_doc'
      ? 'emerald'
      : 'indigo';

  const padClass = size === 'sm' ? 'px-2.5 py-0.5 text-[11px]' : 'px-3 py-1 text-xs';

  return (
    <div
      id="content-source-badge"
      data-glow={glowTone}
      data-glow-level={1}
      className={`inline-flex items-center gap-1.5 rounded-xl bg-[var(--surface-secondary)] text-[var(--text-secondary)] font-medium border border-[var(--border-color)] shadow-2xs select-none glow-badge ${padClass} ${className}`}
    >
      {getIcon()}
      <span>{getLabel()}</span>
    </div>
  );
});
