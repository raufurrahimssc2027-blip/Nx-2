import React, { useState, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useApp } from '../context/AppContext';
import { CourseCard } from '../components/common/CourseCard';
import { EmptyState } from '../components/common/EmptyState';
import { TopBar } from '../components/common/TopBar';
import { AnimatedView } from '../components/common/AnimatedView';
import { resolveCourseCategoryDisplay } from '../lib/categoryService';
import { Search, X, TrendingUp } from 'lucide-react';

export const SearchView: React.FC = () => {
  const { language, t } = useLanguage();
  const { courses, categories, goBack } = useApp();

  const [query, setQuery] = useState('');

  const searchSuggestions = [
    { labelBn: 'এইচএসসি পদার্থবিজ্ঞান', labelEn: 'HSC Physics' },
    { labelBn: 'রসায়ন একাডেমিক', labelEn: 'Chemistry Academic' },
    { labelBn: 'বুয়েট ইঞ্জিনিয়ারিং ভর্তি', labelEn: 'Engineering Admission' },
    { labelBn: 'ওয়েব ডেভেলপমেন্ট', labelEn: 'Web Development' },
    { labelBn: 'মেডিকেল জীববিজ্ঞান', labelEn: 'Medical Biology' },
  ];

  const searchResults = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase().trim();
    return courses.filter((c) => {
      const liveEn = resolveCourseCategoryDisplay(c, categories, 'en');
      const liveBn = resolveCourseCategoryDisplay(c, categories, 'bn');
      return (
        (c.title || '').toLowerCase().includes(q) ||
        (c.titleBn || '').toLowerCase().includes(q) ||
        (c.shortDescription || '').toLowerCase().includes(q) ||
        (c.shortDescriptionBn || '').toLowerCase().includes(q) ||
        (c.categoryLabelBn || '').toLowerCase().includes(q) ||
        (c.categoryLabelEn || '').toLowerCase().includes(q) ||
        liveEn.combined.toLowerCase().includes(q) ||
        liveBn.combined.toLowerCase().includes(q) ||
        liveEn.allLabels.some((label) => label.toLowerCase().includes(q)) ||
        liveBn.allLabels.some((label) => label.toLowerCase().includes(q))
      );
    });
  }, [courses, categories, query]);

  return (
    <div id="search-screen-view" className="min-h-screen pb-28 transition-colors">
      <TopBar title={t('searchCourses')} showBack onBack={goBack} showSearch={false} />

      <main className="max-w-2xl mx-auto px-4 pt-3 space-y-4">
        {/* Search Input Box */}
        <AnimatedView yOffset={16}>
          <div className="relative w-full">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--brand-primary)]" />
            <input
              id="global-search-input"
              autoFocus
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('searchCoursesPlaceholder')}
              className="w-full pl-10 pr-10 py-3.5 rounded-2xl glass-panel text-[var(--text-primary)] text-xs sm:text-sm placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 transition-all font-normal"
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </AnimatedView>

        {/* Quick Search Suggestions when query is empty */}
        {!query.trim() && (
          <AnimatedView delay={40}>
            <div className="p-5 sm:p-6 rounded-3xl glass-panel shadow-md space-y-3">
              <h3 className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-normal flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
                <span>{t('searchSuggestions')}</span>
              </h3>

              <div className="flex flex-wrap gap-2">
                {searchSuggestions.map((s, idx) => {
                  const label = language === 'bn' ? s.labelBn : s.labelEn;
                  return (
                    <button
                      key={idx}
                      onClick={() => setQuery(label)}
                      className="px-3.5 py-1.5 rounded-2xl glass-pill hover:text-[var(--brand-primary)] text-[var(--text-secondary)] text-xs font-semibold transition-all active:scale-95 cursor-pointer button-text"
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </AnimatedView>
        )}

        {/* Search Results */}
        {query.trim() && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs text-[var(--text-secondary)] font-medium">
                "{query}" এর জন্য <span className="font-inter font-bold">{searchResults.length}</span>টি ফলাফল
              </span>
            </div>

            {searchResults.length === 0 ? (
              <AnimatedView>
                <EmptyState
                  icon={Search}
                  title={t('noCoursesFound')}
                  description={t('noCoursesFoundDesc')}
                  actionText="সকল কোর্স দেখুন"
                  onAction={() => setQuery('')}
                />
              </AnimatedView>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {searchResults.map((course, idx) => (
                  <CourseCard key={course.id} course={course} priority={idx < 2} />
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
