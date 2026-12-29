import React, { useMemo, useState } from 'react';
import { Building2, Check, ChevronDown, Search, Users, X } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { CircularDriveAvatar } from '../common/CircularDriveAvatar';
import { getActivePlatforms, getPlatformInstructors } from '../../lib/platformService';
import type { PlatformInstructor, PlatformRecord } from '../../types';

interface CoursePlatformInstructorSelectorProps {
  platforms: PlatformRecord[];
  instructors: PlatformInstructor[];
  selectedPlatformId: string | null;
  selectedInstructorIds: string[];
  onChange: (next: { platformId: string | null; instructorIds: string[] }) => void;
}

export const CoursePlatformInstructorSelector: React.FC<CoursePlatformInstructorSelectorProps> = ({
  platforms,
  instructors,
  selectedPlatformId,
  selectedInstructorIds,
  onChange,
}) => {
  const { language } = useLanguage();
  const [isPlatformDropdownOpen, setIsPlatformDropdownOpen] = useState(false);
  const [platformSearch, setPlatformSearch] = useState('');
  const [instructorSearch, setInstructorSearch] = useState('');

  const activePlatforms = useMemo(() => getActivePlatforms(platforms), [platforms]);

  const currentPlatform = useMemo(() => {
    if (!selectedPlatformId) return null;
    return platforms.find((p) => p.id === selectedPlatformId) || null;
  }, [platforms, selectedPlatformId]);

  const selectablePlatforms = useMemo(() => {
    const q = platformSearch.trim().toLowerCase();
    return activePlatforms.filter((p) => !q || p.name.toLowerCase().includes(q));
  }, [activePlatforms, platformSearch]);

  // Step 2 strictly filters ONLY active instructors belonging to selectedPlatformId
  const activePlatformInstructors = useMemo(() => {
    if (!selectedPlatformId) return [];
    return getPlatformInstructors(instructors, selectedPlatformId, { activeOnly: true });
  }, [instructors, selectedPlatformId]);

  const filteredPlatformInstructors = useMemo(() => {
    const q = instructorSearch.trim().toLowerCase();
    if (!q) return activePlatformInstructors;
    return activePlatformInstructors.filter(
      (i) => i.name.toLowerCase().includes(q) || i.designation.toLowerCase().includes(q)
    );
  }, [activePlatformInstructors, instructorSearch]);

  const selectedInstructorObjects = useMemo(() => {
    const map = new Map(instructors.map((i) => [i.id, i]));
    return selectedInstructorIds
      .map((id) => map.get(id))
      .filter((inst): inst is PlatformInstructor => Boolean(inst));
  }, [instructors, selectedInstructorIds]);

  const handleSelectPlatform = (nextPlatformId: string | null) => {
    setIsPlatformDropdownOpen(false);
    setPlatformSearch('');
    setInstructorSearch('');
    if (nextPlatformId === selectedPlatformId) return;
    // Switching platform resets incompatible instructor selections immediately
    onChange({
      platformId: nextPlatformId,
      instructorIds: [],
    });
  };

  const toggleInstructor = (instructorId: string) => {
    if (!selectedPlatformId) return;
    const exists = selectedInstructorIds.includes(instructorId);
    const nextIds = exists
      ? selectedInstructorIds.filter((id) => id !== instructorId)
      : [...selectedInstructorIds, instructorId];
    onChange({
      platformId: selectedPlatformId,
      instructorIds: nextIds,
    });
  };

  return (
    <div className="p-3.5 sm:p-4 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/60 space-y-4">
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-xl bg-blue-500/12 text-blue-600 dark:text-blue-400 flex items-center justify-center border border-blue-500/20 shrink-0">
          <Building2 className="w-4 h-4" />
        </div>
        <div>
          <h4 className="text-xs font-bold text-[var(--text-heading)]">
            {language === 'bn'
              ? 'প্ল্যাটফর্ম ও ইন্সট্রাক্টর নির্বাচন (Platform & Instructors)'
              : 'Platform & Course Instructors'}
          </h4>
          <p className="text-[11px] text-[var(--text-secondary)]">
            {language === 'bn'
              ? 'ধাপ ১: প্ল্যাটফর্ম নির্বাচন করুন • ধাপ ২: উক্ত প্ল্যাটফর্মের একাধিক ইন্সট্রাক্টর যোগ করুন'
              : 'Step 1: Select Platform • Step 2: Multi-select instructors from that platform'}
          </p>
        </div>
      </div>

      {/* Step 1: Select Platform */}
      <div className="space-y-2">
        <label className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
          {language === 'bn' ? 'ধাপ ১: প্ল্যাটফর্ম নির্বাচন (Select Platform)' : 'Step 1: Select Platform'}
        </label>

        <div className="relative">
          <button
            type="button"
            onClick={() => setIsPlatformDropdownOpen((v) => !v)}
            className="w-full min-h-[46px] px-3 py-2 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] hover:border-blue-500/50 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
          >
            {currentPlatform ? (
              <div className="flex items-center gap-2.5 min-w-0">
                <CircularDriveAvatar
                  src={currentPlatform.thumbnailUrl}
                  name={currentPlatform.name}
                  variant="platform"
                  sizePx={160}
                  sizeClass="w-7 h-7"
                  textSizeClass="text-[10px]"
                />
                <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                  {currentPlatform.name}
                  {!currentPlatform.isActive &&
                    ` (${language === 'bn' ? 'নিষ্ক্রিয়' : 'Inactive'})`}
                </span>
              </div>
            ) : (
              <span className="text-xs text-[var(--text-secondary)]">
                {language === 'bn'
                  ? 'প্ল্যাটফর্ম নির্বাচন করুন (ঐচ্ছিক)...'
                  : 'Select a platform (optional)...'}
              </span>
            )}

            <div className="flex items-center gap-1.5 shrink-0">
              {selectedPlatformId && (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label="Clear Platform"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSelectPlatform(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      handleSelectPlatform(null);
                    }
                  }}
                  className="p-1 rounded-md text-[var(--text-tertiary)] hover:text-red-500 hover:bg-red-500/10"
                >
                  <X className="w-3.5 h-3.5" />
                </span>
              )}
              <ChevronDown
                className={`w-4 h-4 text-[var(--text-tertiary)] transition-transform ${
                  isPlatformDropdownOpen ? 'rotate-180' : ''
                }`}
              />
            </div>
          </button>

          {isPlatformDropdownOpen && (
            <div className="mt-1.5 rounded-2xl border border-[var(--border-color)] bg-[var(--bg-card)] shadow-xl p-2 space-y-2 z-20">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--text-tertiary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={platformSearch}
                  onChange={(e) => setPlatformSearch(e.target.value)}
                  placeholder={language === 'bn' ? 'প্ল্যাটফর্ম খুঁজুন...' : 'Search platforms...'}
                  className="w-full pl-8 pr-3 py-2 text-xs bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-none focus:border-[var(--brand-primary)]"
                />
              </div>

              <div className="max-h-52 overflow-y-auto space-y-1">
                <button
                  type="button"
                  onClick={() => handleSelectPlatform(null)}
                  className={`w-full px-3 py-2 rounded-xl text-left text-xs font-semibold flex items-center justify-between cursor-pointer ${
                    !selectedPlatformId
                      ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]'
                  }`}
                >
                  <span>{language === 'bn' ? 'কোনো প্ল্যাটফর্ম নেই (স্বতন্ত্র)' : 'No Platform Assigned'}</span>
                  {!selectedPlatformId && <Check className="w-3.5 h-3.5" />}
                </button>

                {selectablePlatforms.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)] text-center py-3">
                    {language === 'bn'
                      ? 'কোনো সক্রিয় প্ল্যাটফর্ম পাওয়া যায়নি।'
                      : 'No active platforms found.'}
                  </p>
                ) : (
                  selectablePlatforms.map((plat) => {
                    const active = selectedPlatformId === plat.id;
                    return (
                      <button
                        key={plat.id}
                        type="button"
                        onClick={() => handleSelectPlatform(plat.id)}
                        className={`w-full px-2.5 py-2 rounded-xl text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400 font-bold'
                            : 'text-[var(--text-primary)] hover:bg-[var(--surface-secondary)] font-medium'
                        }`}
                      >
                        <CircularDriveAvatar
                          src={plat.thumbnailUrl}
                          name={plat.name}
                          variant="platform"
                          sizePx={160}
                          sizeClass="w-7 h-7"
                          textSizeClass="text-[10px]"
                        />
                        <span className="text-xs flex-1 truncate">{plat.name}</span>
                        {active && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Step 2: Dependent Multi-Instructor Selection */}
      {selectedPlatformId && (
        <div className="pt-3 border-t border-[var(--border-color)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              <Users className="w-3.5 h-3.5 text-indigo-500" />
              {language === 'bn'
                ? 'ধাপ ২: ইন্সট্রাক্টর নির্বাচন (একাধিক নির্বাচন করা যাবে)'
                : 'Step 2: Select Instructors (Multi-Select)'}
            </label>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/12 text-indigo-600 dark:text-indigo-400">
              {language === 'bn'
                ? `নির্বাচিত: ${selectedInstructorIds.length}`
                : `Selected: ${selectedInstructorIds.length}`}
            </span>
          </div>

          {/* Selected Instructors Preview Chips */}
          {selectedInstructorObjects.length > 0 && (
            <div className="flex flex-wrap gap-2 p-2.5 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)]">
              {selectedInstructorObjects.map((inst) => (
                <div
                  key={inst.id}
                  className="inline-flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/25 text-xs"
                >
                  <CircularDriveAvatar
                    src={inst.photoUrl}
                    name={inst.name}
                    variant="instructor"
                    sizePx={120}
                    sizeClass="w-6 h-6"
                    textSizeClass="text-[9px]"
                  />
                  <div className="min-w-0 leading-tight">
                    <span className="block font-bold text-[var(--text-primary)] truncate max-w-[140px]">
                      {inst.name}
                    </span>
                    <span className="block text-[10px] text-[var(--text-secondary)] truncate max-w-[140px]">
                      {inst.designation}
                      {!inst.isActive ? ` (${language === 'bn' ? 'নিষ্ক্রিয়' : 'Inactive'})` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleInstructor(inst.id)}
                    aria-label={`Remove ${inst.name}`}
                    className="w-5 h-5 rounded-full flex items-center justify-center text-[var(--text-tertiary)] hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Instructor Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-tertiary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={instructorSearch}
              onChange={(e) => setInstructorSearch(e.target.value)}
              placeholder={
                language === 'bn'
                  ? 'ইন্সট্রাক্টরের নাম বা পদবি দিয়ে খুঁজুন...'
                  : 'Search instructors by name or designation...'
              }
              className="w-full pl-8 pr-3 py-2 text-xs bg-[var(--surface-primary)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:outline-none focus:border-indigo-500"
            />
          </div>

          {filteredPlatformInstructors.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-color)] p-4 text-center">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                {language === 'bn'
                  ? 'এই প্ল্যাটফর্মের অধীনে কোনো সক্রিয় ইন্সট্রাক্টর পাওয়া যায়নি। প্রথমে প্ল্যাটফর্ম ম্যানেজার থেকে ইন্সট্রাক্টর যোগ করুন।'
                  : 'No active instructors found for this platform. Add instructors inside Platform Manager first.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-0.5">
              {filteredPlatformInstructors.map((inst) => {
                const isSelected = selectedInstructorIds.includes(inst.id);
                return (
                  <button
                    key={inst.id}
                    type="button"
                    onClick={() => toggleInstructor(inst.id)}
                    className={`w-full p-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'border-indigo-500 bg-indigo-500/10 shadow-xs'
                        : 'border-[var(--border-color)] bg-[var(--surface-primary)] hover:border-indigo-500/40'
                    }`}
                  >
                    <CircularDriveAvatar
                      src={inst.photoUrl}
                      name={inst.name}
                      variant="instructor"
                      sizePx={160}
                      sizeClass="w-9 h-9"
                      textSizeClass="text-xs"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-[var(--text-primary)] truncate">
                        {inst.name}
                      </p>
                      <p className="text-[11px] text-[var(--text-secondary)] truncate">
                        {inst.designation}
                      </p>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 border ${
                        isSelected
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-[var(--border-color)] bg-transparent'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
