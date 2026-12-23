import React from 'react';

export const CardSkeleton: React.FC = () => {
  return (
    <div className="rounded-2xl border border-[var(--border-color)] bg-[var(--surface-primary)] p-4 animate-pulse card-ambient-glow">
      <div className="w-full h-36 bg-[var(--bg-secondary)] rounded-xl mb-3" />
      <div className="w-3/4 h-4 bg-[var(--bg-secondary)] rounded mb-2" />
      <div className="w-1/2 h-3 bg-[var(--bg-secondary)] rounded mb-4" />
      <div className="flex justify-between items-center">
        <div className="w-20 h-4 bg-[var(--bg-secondary)] rounded" />
        <div className="w-16 h-7 bg-[var(--bg-secondary)] rounded-lg" />
      </div>
    </div>
  );
};

export const VideoPlayerSkeleton: React.FC = () => {
  return (
    <div className="w-full aspect-video bg-[var(--surface-secondary)] border border-[var(--border-color)] rounded-2xl animate-pulse flex flex-col items-center justify-center p-4">
      <div className="w-12 h-12 rounded-full bg-[var(--border-color)] mb-2" />
      <div className="w-32 h-3 bg-[var(--border-color)] rounded" />
    </div>
  );
};
