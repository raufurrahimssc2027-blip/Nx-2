import React, { useState, useMemo } from 'react';
import { SlideItem } from '../../types';
import { SourceBadge } from '../common/SourceBadge';
import { useLanguage } from '../../context/LanguageContext';
import { ExternalLink, RefreshCw, AlertCircle, FileText, Lock, ShieldAlert } from 'lucide-react';

import { parseDocumentEmbedUrl } from '../../lib/driveDocumentUrl';
import { openSafeExternalUrl } from '../../lib/urlSafety';

export { parseDocumentEmbedUrl };

interface DocumentViewerProps {
  slide: SlideItem;
  className?: string;
}

export const DocumentViewer: React.FC<DocumentViewerProps> = ({
  slide,
  className = '',
}) => {
  const { language, t } = useLanguage();
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [showAccessNotice, setShowAccessNotice] = useState(false);

  const title = slide.titleBn || slide.title;
  const rawUrl = slide.url || slide.slideUrl || '';

  // Parse embed URL dynamically using supported Google Drive/Slides embed endpoints
  const { embedUrl, isGoogleService, serviceType } = useMemo(
    () => parseDocumentEmbedUrl(rawUrl, slide.sourceType),
    [rawUrl, slide.sourceType]
  );

  const handleOpenExternal = () => {
    if (rawUrl) {
      openSafeExternalUrl(rawUrl);
    }
  };

  const handleRetry = () => {
    setHasError(false);
    setShowAccessNotice(false);
    setIsLoading(true);
  };

  return (
    <div id="slide-document-viewer" className={`w-full rounded-3xl overflow-hidden glass-panel shadow-md border border-[var(--border-color)] ${className}`}>
      {/* Top Header with title, access info trigger, and fallback external button */}
      <div className="px-4 py-3.5 bg-[var(--surface-secondary)] border-b border-[var(--border-color)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <FileText className="w-4 h-4 text-[var(--brand-primary)] flex-shrink-0" />
          <h3 className="text-xs sm:text-sm font-semibold text-[var(--text-heading)] truncate">
            {title}
          </h3>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {/* Subtle Access Info trigger for Google Drive/Slides */}
          {isGoogleService && (
            <button
              onClick={() => setShowAccessNotice((prev) => !prev)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium transition-all active:scale-95 cursor-pointer button-text ${
                showAccessNotice
                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30'
                  : 'glass-pill text-[var(--text-secondary)] hover:text-amber-500'
              }`}
              title={language === 'bn' ? 'এক্সেস সংক্রান্ত তথ্য' : 'Access Info'}
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden sm:inline text-[11px]">
                {showAccessNotice
                  ? language === 'bn' ? 'স্লাইড দেখুন' : 'View Slide'
                  : language === 'bn' ? 'এক্সেস তথ্য' : 'Access Info'}
              </span>
            </button>
          )}

          {/* Fallback external open button (preserved as requested) */}
          <button
            onClick={handleOpenExternal}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold glass-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all active:scale-95 flex-shrink-0 cursor-pointer button-text"
            title={t('openSlide')}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span className="inline">{t('openSlide')}</span>
          </button>
        </div>
      </div>

      {/* Frame Container */}
      <div className="relative w-full h-[65vh] min-h-[380px] bg-[var(--surface-secondary)]">
        {hasError || showAccessNotice ? (
          /* Clear in-app notice when access is restricted or iframe fails */
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-10 bg-[var(--surface-secondary)]">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mb-3 text-amber-600 dark:text-amber-400">
              {isGoogleService ? <Lock className="w-6 h-6" /> : <AlertCircle className="w-6 h-6 text-[var(--error-base)]" />}
            </div>

            <h4 className="text-sm sm:text-base font-bold text-[var(--text-primary)] mb-1.5">
              {isGoogleService
                ? language === 'bn'
                  ? 'গুগল ড্রাইভ / স্লাইড এক্সেস নির্দেশনা'
                  : 'Google Drive / Slides Access Notice'
                : t('docUnavailable')}
            </h4>

            <p className="text-xs sm:text-sm text-[var(--text-secondary)] max-w-md mb-4 leading-relaxed">
              {isGoogleService
                ? language === 'bn'
                  ? 'এই স্লাইড বা ডকুমেন্টটি যদি প্রাইভেট অথবা নির্দিষ্ট জিমেইল অ্যাকাউন্টের জন্য সংরক্ষিত থাকে, তবে ব্রাউজারের থার্ড-পার্টি প্রাইভেসি সিকিউরিটির কারণে সরাসরি আইফ্রেমে এক্সেস প্রয়োজন হতে পারে। আপনার অনুমোদিত গুগল অ্যাকাউন্টে এক্সেস থাকলে নিচের "Open Slide" বাটনে ক্লিক করে সহজেই ফাইলটি দেখুন।'
                  : 'If this slide or document is private or restricted to specific Google accounts, browser cross-site privacy protections may prevent direct iframe embedding. If your Google account has permission, please click "Open Slide" below to view it directly.'
                : t('docUnavailable')}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                onClick={handleOpenExternal}
                className="px-4 py-2.5 rounded-xl btn-nexora-primary text-xs font-semibold flex items-center gap-2 cursor-pointer shadow-md button-text"
              >
                <ExternalLink className="w-4 h-4" />
                <span>{t('openSlide')}</span>
              </button>

              <button
                onClick={handleRetry}
                className="px-4 py-2.5 rounded-xl glass-pill text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer shadow-2xs button-text"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('retry')}</span>
              </button>
            </div>
          </div>
        ) : (
          <iframe
            key={embedUrl}
            src={embedUrl}
            title={title}
            className="w-full h-full border-0"
            onLoad={() => setIsLoading(false)}
            onError={() => setHasError(true)}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
          />
        )}

        {/* Loading Spinner */}
        {isLoading && !hasError && !showAccessNotice && (
          <div className="absolute inset-0 bg-[var(--surface-primary)]/80 backdrop-blur-xs flex flex-col items-center justify-center pointer-events-none">
            <div className="w-8 h-8 rounded-full border-2 border-[var(--brand-primary)] border-t-transparent animate-spin mb-2" />
            <span className="text-xs text-[var(--text-secondary)] font-medium">{t('docLoading')}</span>
          </div>
        )}
      </div>

      {/* Source Information Footer */}
      <div className="px-4 py-3 bg-[var(--surface-secondary)] border-t border-[var(--border-color)] flex items-center justify-between">
        <SourceBadge
          sourceType={
            serviceType === 'google_slides'
              ? 'google_slides'
              : serviceType === 'google_docs'
              ? 'google_docs'
              : slide.sourceType
          }
          sourceLabel={slide.sourceLabel}
          size="sm"
        />
        <span className="text-[11px] text-[var(--text-muted)] font-mono font-medium">
          Nexora Slide Reader
        </span>
      </div>
    </div>
  );
};

