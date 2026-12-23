import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { ClassItem, LectureType } from '../../types';
import {
  DEFAULT_LECTURE_OPTIONS,
  DefaultLectureOption,
  DraftLectureSelectionItem,
  isDefaultLectureOptionAdded,
  isLectureDuplicateInChapter,
  normalizeLectureComparableTitle,
} from '../../lib/courseHierarchyLibrary';
import { isLectureItemFullLecture } from '../../lib/smartCourseUploadPlanner';

interface LectureMultiSelectorPanelProps {
  existingLectures: ClassItem[];
  queuedLectures: DraftLectureSelectionItem[];
  onChangeQueuedLectures: React.Dispatch<React.SetStateAction<DraftLectureSelectionItem[]>>;
  manualTitleInput: string;
  onChangeManualTitleInput: (value: string) => void;
  manualLectureType: LectureType;
  onChangeManualLectureType: (type: LectureType) => void;
}

export const LectureMultiSelectorPanel: React.FC<LectureMultiSelectorPanelProps> = ({
  existingLectures,
  queuedLectures,
  onChangeQueuedLectures,
  manualTitleInput,
  onChangeManualTitleInput,
  manualLectureType,
  onChangeManualLectureType,
}) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);

  const chapterHasSavedFull = existingLectures.some((l) => isLectureItemFullLecture(l));
  const queueHasFull = queuedLectures.some(
    (q) => q.lectureType === 'full' || isLectureItemFullLecture({ title: q.title, lectureType: q.lectureType })
  );
  const fullUnavailable = chapterHasSavedFull || queueHasFull;

  const findQueuedForDefaultOption = (opt: DefaultLectureOption): DraftLectureSelectionItem | undefined => {
    const optNorm = normalizeLectureComparableTitle(opt.title);
    return queuedLectures.find((q) => {
      if (opt.lectureType === 'full') {
        return q.lectureType === 'full' || isLectureItemFullLecture({ title: q.title, lectureType: q.lectureType });
      }
      if (typeof opt.lectureNumber === 'number' && q.lectureNumber === opt.lectureNumber) {
        return true;
      }
      return normalizeLectureComparableTitle(q.title) === optNorm;
    });
  };

  const handleToggleDefaultOption = (opt: DefaultLectureOption) => {
    setInlineNotice(null);
    const alreadySaved = isDefaultLectureOptionAdded(existingLectures, opt);
    if (alreadySaved) {
      setInlineNotice(
        isBn
          ? `"${opt.title}" ইতিমধ্যেই এই অধ্যায়ে যুক্ত আছে।`
          : `"${opt.title}" already exists in this chapter.`
      );
      return;
    }

    const existingQueued = findQueuedForDefaultOption(opt);
    if (existingQueued) {
      onChangeQueuedLectures((prev) => prev.filter((item) => item.id !== existingQueued.id));
      return;
    }

    if (opt.lectureType === 'full' && fullUnavailable) {
      setInlineNotice(
        isBn
          ? 'প্রতি অধ্যায়ে সর্বোচ্চ ১টি Full Lecture যুক্ত করা যাবে।'
          : 'Only one Full Lecture is allowed per chapter.'
      );
      return;
    }

    const nextDraft: DraftLectureSelectionItem = {
      id: `draft_lec_def_${opt.key}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: opt.title,
      source: 'default',
      lectureNumber: opt.lectureNumber,
      lectureType: opt.lectureType,
    };

    onChangeQueuedLectures((prev) => [...prev, nextDraft]);
    if (opt.lectureType === 'full' && manualLectureType === 'full') {
      onChangeManualLectureType('regular');
    }
  };

  const handleAddManualLecture = () => {
    setInlineNotice(null);
    const cleanTitle = manualTitleInput.trim().replace(/\s+/g, ' ');
    if (!cleanTitle) {
      setInlineNotice(
        isBn ? 'অনুগ্রহ করে লেকচারের নাম লিখুন।' : 'Please enter a lecture name.'
      );
      return;
    }

    const effectiveType: LectureType =
      manualLectureType === 'full' || isLectureItemFullLecture({ title: cleanTitle })
        ? 'full'
        : 'regular';

    const dup = isLectureDuplicateInChapter({
      existingLectures,
      queuedLectures,
      title: cleanTitle,
      lectureType: effectiveType,
    });

    if (dup.isDuplicate) {
      setInlineNotice(
        isBn
          ? `"${cleanTitle}" ইতিমধ্যেই এই অধ্যায়ে যুক্ত বা নির্বাচিত আছে।`
          : dup.reason || `"${cleanTitle}" already exists in this chapter.`
      );
      return;
    }

    const numMatch = cleanTitle.match(/\blecture\s*(\d+)\b/i);
    const parsedNum = numMatch ? Number(numMatch[1]) : undefined;

    const manualDraft: DraftLectureSelectionItem = {
      id: `draft_lec_man_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: cleanTitle,
      source: 'manual',
      lectureNumber: effectiveType === 'regular' && parsedNum && parsedNum > 0 ? parsedNum : undefined,
      lectureType: effectiveType,
    };

    onChangeQueuedLectures((prev) => [...prev, manualDraft]);
    onChangeManualTitleInput('');
    if (effectiveType === 'full') {
      onChangeManualLectureType('regular');
    }
  };

  const handleRemoveQueuedLecture = (id: string) => {
    onChangeQueuedLectures((prev) => prev.filter((item) => item.id !== id));
  };

  const handleUpdateQueuedVideoUrl = (id: string, url: string) => {
    onChangeQueuedLectures((prev) =>
      prev.map((item) => (item.id === id ? { ...item, optionalVideoUrl: url } : item))
    );
  };

  return (
    <div id="lecture-multi-selector-panel" className="space-y-3 text-left">
      {/* 1. Default Selectable Lecture Options */}
      <div className="p-3 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>
              {isBn
                ? '১. ডিফল্ট লেকচার অপশন নির্বাচন করুন (এক বা একাধিক)'
                : '1. Select Default Lecture Options (One or Multiple)'}
            </span>
          </span>
          {queuedLectures.length > 0 && (
            <button
              type="button"
              onClick={() => onChangeQueuedLectures([])}
              className="text-[10px] font-semibold text-[var(--text-secondary)] hover:text-red-500 cursor-pointer"
            >
              {isBn ? 'বাছাই ক্লিয়ার করুন' : 'Clear Selection'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {DEFAULT_LECTURE_OPTIONS.map((opt) => {
            const isSaved = isDefaultLectureOptionAdded(existingLectures, opt);
            const isQueued = Boolean(findQueuedForDefaultOption(opt));
            const isFullBlocked = !isSaved && !isQueued && opt.lectureType === 'full' && fullUnavailable;
            const disabled = isSaved || isFullBlocked;

            return (
              <button
                key={opt.key}
                id={`btn-default-lecture-${opt.key}`}
                type="button"
                disabled={disabled}
                onClick={() => handleToggleDefaultOption(opt)}
                className={`flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold transition-all text-left ${
                  isSaved
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 opacity-85 cursor-not-allowed'
                    : isFullBlocked
                    ? 'bg-[var(--surface-primary)] border-[var(--border-color)] text-[var(--text-muted)] opacity-50 cursor-not-allowed'
                    : isQueued
                    ? opt.lectureType === 'full'
                      ? 'bg-emerald-600/15 border-emerald-600 text-emerald-700 dark:text-emerald-300 shadow-2xs cursor-pointer'
                      : 'bg-[var(--brand-soft)] border-[var(--brand-primary)] text-[var(--text-heading)] shadow-2xs cursor-pointer'
                    : 'bg-[var(--surface-primary)] border-[var(--border-color)] hover:border-[var(--brand-primary)]/50 text-[var(--text-primary)] cursor-pointer'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                      isSaved
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : isQueued
                        ? opt.lectureType === 'full'
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-[var(--brand-primary)] border-[var(--brand-primary)] text-white'
                        : 'border-[var(--border-color)] bg-[var(--surface-input)]'
                    }`}
                  >
                    {(isSaved || isQueued) && <Check className="w-3 h-3" />}
                  </span>
                  <span className="truncate">{opt.title}</span>
                </div>

                {isSaved && (
                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 shrink-0">
                    {isBn ? 'যুক্ত' : 'Added'}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. Manual Lecture Title & Type */}
      <div className="p-3 rounded-xl bg-[var(--surface-secondary)]/50 border border-[var(--border-color)] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-bold text-[var(--text-heading)]">
            {isBn
              ? '২. কাস্টম / ম্যানুয়াল লেকচারের শিরোনাম'
              : '2. Custom / Manual Lecture Title'}
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChangeManualLectureType('regular')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                manualLectureType === 'regular'
                  ? 'bg-[var(--brand-primary)] text-white'
                  : 'bg-[var(--surface-primary)] text-[var(--text-secondary)] border border-[var(--border-color)]'
              }`}
            >
              {isBn ? 'রেগুলার' : 'Regular'}
            </button>
            <button
              type="button"
              disabled={fullUnavailable}
              onClick={() => onChangeManualLectureType('full')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                fullUnavailable
                  ? 'opacity-45 cursor-not-allowed bg-[var(--surface-primary)] text-[var(--text-muted)] border border-[var(--border-color)]'
                  : manualLectureType === 'full'
                  ? 'bg-emerald-600 text-white cursor-pointer'
                  : 'bg-[var(--surface-primary)] text-[var(--text-secondary)] border border-[var(--border-color)] cursor-pointer'
              }`}
            >
              {fullUnavailable
                ? isBn
                  ? 'Full Lecture (যুক্ত)'
                  : 'Full (Exists)'
                : 'Full Lecture'}
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="input-lecture-title"
            type="text"
            placeholder={
              isBn
                ? 'কাস্টম নাম লিখুন (যেমন: Lecture 6 - Special Class)'
                : 'Enter manual lecture title (e.g. Lecture 6 - Special Class)'
            }
            value={manualTitleInput}
            onChange={(e) => {
              onChangeManualTitleInput(e.target.value);
              if (inlineNotice) setInlineNotice(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && queuedLectures.length > 0) {
                e.preventDefault();
                handleAddManualLecture();
              }
            }}
            className="flex-1 px-3.5 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20 focus:outline-hidden placeholder:text-[var(--text-disabled)]"
          />
          <button
            id="btn-add-manual-lecture-inline"
            type="button"
            onClick={handleAddManualLecture}
            className="px-3.5 py-2 rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:opacity-95 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isBn ? 'তালিকায় যোগ' : 'Manual Add'}</span>
          </button>
        </div>

        {inlineNotice && (
          <div className="p-2 rounded-lg text-[11px] font-medium flex items-center gap-1.5 bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{inlineNotice}</span>
          </div>
        )}
      </div>

      {/* 3. Queued Lectures Preview (when >= 1 items selected) */}
      {(existingLectures.length > 0 || queuedLectures.length > 0) && (
        <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] space-y-2">
          <div className="flex items-center justify-between text-[11px] font-bold text-[var(--text-heading)]">
            <span>{isBn ? 'অধ্যায়ের লেকচার তালিকা' : 'Chapter Lectures Summary'}</span>
            <span className="text-[10px] font-medium text-[var(--text-secondary)]">
              {existingLectures.length} {isBn ? 'সংরক্ষিত' : 'saved'}
              {queuedLectures.length > 0
                ? ` • +${queuedLectures.length} ${isBn ? 'নির্বাচিত' : 'selected'}`
                : ''}
            </span>
          </div>

          {existingLectures.length > 0 && (
            <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto pr-1">
              {existingLectures.map((lec) => (
                <span
                  key={lec.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[var(--surface-secondary)] border border-[var(--border-color)] text-[10px] text-[var(--text-secondary)]"
                >
                  <Lock className="w-2.5 h-2.5 text-emerald-500 shrink-0" />
                  <span className="truncate max-w-[150px]">{lec.titleBn || lec.title}</span>
                </span>
              ))}
            </div>
          )}

          {queuedLectures.length > 0 && (
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {queuedLectures.map((item) => (
                <div
                  key={item.id}
                  className="p-2 rounded-xl bg-[var(--brand-soft)]/50 border border-[var(--brand-primary)]/30 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
                      <span className="text-xs font-bold text-[var(--text-heading)] truncate">
                        {item.title}
                      </span>
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-[var(--surface-primary)] text-[var(--brand-primary)] uppercase shrink-0">
                        {item.lectureType === 'full'
                          ? 'Full'
                          : item.source === 'default'
                          ? 'Default'
                          : 'Manual'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveQueuedLecture(item.id)}
                      className="p-1 rounded hover:bg-red-500/20 text-red-500 cursor-pointer shrink-0"
                      title={isBn ? 'তালিকা থেকে সরান' : 'Remove'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {queuedLectures.length > 1 && (
                    <div className="flex items-center gap-1.5">
                      <Video className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                      <input
                        type="text"
                        value={item.optionalVideoUrl || ''}
                        onChange={(e) => handleUpdateQueuedVideoUrl(item.id, e.target.value)}
                        placeholder={
                          isBn
                            ? `${item.title}-এর ভিডিও লিংক (ঐচ্ছিক)`
                            : `Optional Video URL for ${item.title}`
                        }
                        className="w-full px-2.5 py-1 text-[11px] bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-lg focus:border-[var(--brand-primary)] focus:outline-hidden font-mono"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
