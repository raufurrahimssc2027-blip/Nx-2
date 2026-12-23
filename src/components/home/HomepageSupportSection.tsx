import React from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { Mail, Phone, MapPin, MessageSquare, ArrowRight } from 'lucide-react';

interface HomepageSupportSectionProps {
  onOpenFaq?: () => void;
}

export const HomepageSupportSection: React.FC<HomepageSupportSectionProps> = ({ onOpenFaq }) => {
  const { language } = useLanguage();

  return (
    <div className="space-y-3.5 pt-2">
      {/* Support Email Card matching reference video */}
      <div className="p-4 sm:p-5 rounded-3xl glass-panel border border-[var(--border-color)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm nexora-soft-card nexora-soft-sheen">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[var(--brand-primary)]/15 text-[var(--brand-primary)] flex items-center justify-center shrink-0">
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <span className="text-[10px] font-bold text-[var(--text-muted)] tracking-wider uppercase block">
              EMAIL US
            </span>
            <a
              href="mailto:support@nexoraeducation.com"
              className="text-xs sm:text-sm font-bold text-[var(--text-heading)] hover:text-[var(--brand-primary)] transition-colors"
            >
              support@nexoraeducation.com
            </a>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenFaq}
          className="text-xs font-semibold text-[var(--brand-primary)] hover:underline flex items-center gap-1 cursor-pointer pt-1 sm:pt-0"
        >
          <span>{language === 'bn' ? 'FAQ-তে উত্তর খুঁজুন' : 'Find quick answers in our FAQ'}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
