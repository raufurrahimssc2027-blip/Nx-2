import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  Play,
} from 'lucide-react';
import { validateYouTubeTutorialUrl } from '../../lib/appUpdateService';
import { YouTubeTutorialModal } from './YouTubeTutorialModal';

interface UpdateTutorialSectionProps {
  tutorialVideoUrl?: string;
  isDark?: boolean;
}

export const UpdateTutorialSection: React.FC<UpdateTutorialSectionProps> = ({
  tutorialVideoUrl,
  isDark = false,
}) => {
  const [tutorialOpen, setTutorialOpen] = useState(false);

  const tutorialCheck = useMemo(
    () => validateYouTubeTutorialUrl(tutorialVideoUrl || ''),
    [tutorialVideoUrl]
  );

  if (tutorialCheck.isEmpty || !tutorialCheck.valid || !tutorialCheck.videoId) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setTutorialOpen(true)}
        className={`group w-full min-h-[58px] px-3.5 py-3 rounded-xl border flex items-center justify-between gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
          isDark
            ? 'bg-[#121C30] border-[#26354F] hover:bg-[#17243D] hover:border-indigo-400/45'
            : 'bg-[#F5F7FC] border-[#DCE4F2] hover:bg-[#EDF1FA] hover:border-indigo-400/45'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 motion-reduce:transform-none ${
              isDark
                ? 'bg-indigo-500/20 text-indigo-300'
                : 'bg-indigo-600/10 text-indigo-600'
            }`}
          >
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight text-[var(--text-heading)] truncate">
              কীভাবে আপডেট করবেন?
            </p>
            <p
              className={`text-xs mt-0.5 leading-tight truncate ${
                isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'
              }`}
            >
              ভিডিও টিউটোরিয়াল দেখুন
            </p>
          </div>
        </div>
        <ChevronRight
          className={`w-4 h-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transform-none ${
            isDark ? 'text-[#94A3B8]' : 'text-[#64748B]'
          }`}
        />
      </button>

      {tutorialOpen && (
        <YouTubeTutorialModal
          videoId={tutorialCheck.videoId}
          watchUrl={tutorialCheck.watchUrl}
          embedUrl={tutorialCheck.embedUrl}
          title="কীভাবে আপডেট করবেন?"
          onClose={() => setTutorialOpen(false)}
        />
      )}
    </>
  );
};
