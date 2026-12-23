import React from 'react';
import { useApp } from '../../context/AppContext';
import {
  Atom,
  FlaskConical,
  Calculator,
  Dna,
  Cpu,
  BookOpen,
  PieChart,
  Languages,
} from 'lucide-react';

interface SubjectTickerItem {
  id: string;
  nameBn: string;
  nameEn: string;
  icon: React.ReactNode;
  color: string;
}

const SUBJECT_LIST: SubjectTickerItem[] = [
  { id: 'higher_math', nameBn: 'উচ্চতর গণিত', nameEn: 'Higher Mathematics', icon: <Calculator className="w-4 h-4" />, color: 'text-cyan-400' },
  { id: 'ict', nameBn: 'তথ্য ও যোগাযোগ প্রযুক্তি', nameEn: 'ICT', icon: <Cpu className="w-4 h-4" />, color: 'text-blue-400' },
  { id: 'accounting', nameBn: 'হিসাববিজ্ঞান', nameEn: 'Accounting', icon: <PieChart className="w-4 h-4" />, color: 'text-amber-400' },
  { id: 'physics', nameBn: 'পদার্থবিজ্ঞান', nameEn: 'Physics', icon: <Atom className="w-4 h-4" />, color: 'text-sky-400' },
  { id: 'chemistry', nameBn: 'রসায়ন', nameEn: 'Chemistry', icon: <FlaskConical className="w-4 h-4" />, color: 'text-emerald-400' },
  { id: 'biology', nameBn: 'জীববিজ্ঞান', nameEn: 'Biology', icon: <Dna className="w-4 h-4" />, color: 'text-rose-400' },
  { id: 'general_math', nameBn: 'সাধারণ গণিত', nameEn: 'General Mathematics', icon: <Calculator className="w-4 h-4" />, color: 'text-violet-400' },
  { id: 'bangla_english', nameBn: 'বাংলা ও ইংরেজি', nameEn: 'Bangla & English', icon: <Languages className="w-4 h-4" />, color: 'text-indigo-400' },
];

const TICKER_ITEMS: SubjectTickerItem[] = [...SUBJECT_LIST, ...SUBJECT_LIST];

export const MovingSubjectBar: React.FC<{ className?: string }> = React.memo(({ className = '' }) => {
  const { setActiveTab } = useApp();

  return (
    <div
      className={`relative w-full overflow-hidden py-3 border-y border-[var(--border-color)] bg-[var(--surface-primary)]/85 select-none ${className}`}
      aria-label="Academic Subjects Ticker"
    >
      <div className="flex w-max items-center gap-6 animate-ticker [@media(hover:hover)]:hover:[animation-play-state:paused]">
        {TICKER_ITEMS.map((subj, idx) => (
          <button
            key={`${subj.id}-${idx}`}
            type="button"
            onClick={() => setActiveTab('courses')}
            className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)]/60 hover:bg-[var(--surface-secondary)] border border-[var(--border-color)]/60 hover:border-[var(--brand-primary)]/40 transition-all cursor-pointer shrink-0 text-left group"
          >
            <span className={`${subj.color} transition-transform group-hover:scale-110`}>
              {subj.icon}
            </span>
            <span className="text-xs font-semibold text-[var(--text-heading)] group-hover:text-[var(--brand-primary)] transition-colors">
              {subj.nameBn}
            </span>
            <span className="text-[10px] font-mono text-[var(--text-muted)] tracking-tight">
              {subj.nameEn}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
});
