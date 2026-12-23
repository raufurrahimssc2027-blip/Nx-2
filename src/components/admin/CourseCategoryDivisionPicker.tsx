import React, { useMemo } from 'react';
import type { CourseCategory } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import {
  getActiveDivisions,
  getCategoryDisplayName,
  getDivisionDisplayName,
  sortCategories,
} from '../../lib/categoryService';
import { FolderTree, AlertCircle, Plus, Trash2 } from 'lucide-react';

export interface CourseCategorySelectionItem {
  categoryId: string;
  divisionId: string;
}

interface CourseCategoryDivisionPickerProps {
  idPrefix: 'create' | 'edit' | 'ebook';
  categories: CourseCategory[];
  /** Ordered category (+ optional division) placements. Index 0 is primary (library source). */
  selectedAssignments: CourseCategorySelectionItem[];
  onChange: (next: CourseCategorySelectionItem[]) => void;
  onOpenCategoryManagement?: () => void;
  required?: boolean;
}

export const CourseCategoryDivisionPicker: React.FC<CourseCategoryDivisionPickerProps> = ({
  idPrefix,
  categories,
  selectedAssignments,
  onChange,
  onOpenCategoryManagement,
  required = false,
}) => {
  const { language } = useLanguage();
  const isBn = language === 'bn';

  const sortedAll = useMemo(() => sortCategories(categories), [categories]);

  const activeCategories = useMemo(
    () => sortedAll.filter((c) => c.isActive !== false),
    [sortedAll]
  );

  const resolveCategory = (rawId: string) => {
    const clean = String(rawId || '').trim();
    if (!clean) return null;
    return (
      sortedAll.find((c) => c.id === clean) ||
      sortedAll.find((c) => c.slug === clean) ||
      null
    );
  };

  const rows: CourseCategorySelectionItem[] =
    selectedAssignments.length > 0
      ? selectedAssignments
      : [{ categoryId: '', divisionId: '' }];

  const totalAvailableSlots = useMemo(() => {
    return activeCategories.reduce((sum, cat) => {
      if (!cat.hasDivisions) return sum + 1;
      const activeDivCount = getActiveDivisions(cat).length;
      return sum + Math.max(1, activeDivCount);
    }, 0);
  }, [activeCategories]);

  const { validUniqueCount, activeSelectedUniqueCount } = useMemo(() => {
    const allKeys = new Set<string>();
    const activeKeys = new Set<string>();
    for (const row of rows) {
      const cat = resolveCategory(row.categoryId);
      if (!cat) continue;
      const divId = cat.hasDivisions ? String(row.divisionId || '').trim() : '';
      const key = `${cat.id}::${divId}`;
      allKeys.add(key);
      if (cat.isActive !== false) {
        activeKeys.add(key);
      }
    }
    return {
      validUniqueCount: allKeys.size,
      activeSelectedUniqueCount: activeKeys.size,
    };
  }, [rows, sortedAll]);

  const hasBlankRow = rows.some((r) => !String(r.categoryId || '').trim());
  const canAddAnother =
    activeCategories.length > 0 &&
    !hasBlankRow &&
    activeSelectedUniqueCount < totalAvailableSlots;

  const hasAnySelectableCategory =
    activeCategories.length > 0 || rows.some((r) => Boolean(resolveCategory(r.categoryId)));

  const handleCategoryChange = (rowIndex: number, nextCategoryId: string) => {
    const nextRows = rows.map((row, idx) =>
      idx === rowIndex ? { categoryId: nextCategoryId, divisionId: '' } : row
    );
    const cleaned =
      nextRows.length === 1 && !nextRows[0].categoryId ? [] : nextRows;
    onChange(cleaned);
  };

  const handleDivisionChange = (rowIndex: number, nextDivisionId: string) => {
    const nextRows = rows.map((row, idx) =>
      idx === rowIndex ? { ...row, divisionId: nextDivisionId } : row
    );
    onChange(nextRows);
  };

  const handleAddRow = () => {
    if (!canAddAnother) return;
    onChange([...rows, { categoryId: '', divisionId: '' }]);
  };

  const handleRemoveRow = (rowIndex: number) => {
    const nextRows = rows.filter((_, idx) => idx !== rowIndex);
    const cleaned =
      nextRows.length === 1 && !nextRows[0].categoryId ? [] : nextRows;
    onChange(cleaned);
  };

  const handleMakePrimary = (rowIndex: number) => {
    if (rowIndex <= 0 || rowIndex >= rows.length) return;
    const chosen = rows[rowIndex];
    const nextRows = [chosen, ...rows.filter((_, idx) => idx !== rowIndex)];
    onChange(nextRows);
  };

  return (
    <div className="p-4 bg-[var(--surface-secondary)]/55 border border-[var(--border-color)] rounded-2xl space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
            <FolderTree className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
            <span>
              {isBn ? 'ক্যাটাগরি ও বিভাগ নির্বাচন' : 'Categories & Divisions'}
              {required && activeCategories.length > 0 ? ' *' : ''}
            </span>
          </h4>
          <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 leading-relaxed">
            {isBn
              ? 'এক বা একাধিক ক্যাটাগরি নির্বাচন করুন। একাধিক হলে প্রথমটি মূল হিসেবে কেন্দ্রীয় লাইব্রেরির সাথে যুক্ত থাকবে।'
              : 'Assign one or more categories. When multiple are selected, the first one connects to the Central Library.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[11px]">
          {validUniqueCount > 1 && (
            <>
              <span className="font-semibold text-[var(--text-heading)] tabular-nums whitespace-nowrap">
                {isBn ? `${validUniqueCount}টি নির্বাচিত` : `${validUniqueCount} selected`}
              </span>
              {onOpenCategoryManagement && (
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              )}
            </>
          )}
          {onOpenCategoryManagement && (
            <button
              type="button"
              onClick={onOpenCategoryManagement}
              className="font-semibold text-[var(--brand-primary)] hover:underline underline-offset-2 whitespace-nowrap cursor-pointer"
            >
              {isBn ? 'ক্যাটাগরি ম্যানেজ করুন' : 'Manage'}
            </button>
          )}
        </div>
      </div>

      {!hasAnySelectableCategory ? (
        <div className="px-3 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2 text-[11px] text-amber-800 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p>
              {isBn
                ? 'এখনো কোনো সক্রিয় ক্যাটাগরি তৈরি করা হয়নি। প্রথমে ক্যাটাগরি ম্যানেজমেন্ট থেকে ক্যাটাগরি তৈরি করুন।'
                : 'No active categories have been created yet. Create a category in Category Management first.'}
            </p>
            {onOpenCategoryManagement && (
              <button
                type="button"
                onClick={onOpenCategoryManagement}
                className="font-semibold underline underline-offset-2 cursor-pointer"
              >
                {isBn ? 'ক্যাটাগরি ম্যানেজমেন্ট খুলুন' : 'Open Category Management'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="divide-y divide-[var(--border-color)]/70">
            {rows.map((row, rowIndex) => {
              const selectedCategory = resolveCategory(row.categoryId);
              const selectableCategoriesForRow =
                selectedCategory && !activeCategories.some((c) => c.id === selectedCategory.id)
                  ? [...activeCategories, selectedCategory]
                  : activeCategories;

              const otherResolvedRows = rows
                .map((other, idx) => ({ other, idx }))
                .filter(({ idx }) => idx !== rowIndex)
                .map(({ other }) => ({
                  cat: resolveCategory(other.categoryId),
                  divisionId: String(other.divisionId || '').trim(),
                }))
                .filter((item): item is { cat: NonNullable<ReturnType<typeof resolveCategory>>; divisionId: string } => Boolean(item.cat));

              const selectableDivisions = (() => {
                if (!selectedCategory || !selectedCategory.hasDivisions) return [];
                const active = getActiveDivisions(selectedCategory);
                if (row.divisionId && !active.some((d) => d.id === row.divisionId)) {
                  const current = selectedCategory.divisions.find((d) => d.id === row.divisionId);
                  if (current) return [...active, current];
                }
                return active;
              })();

              const takenDivisionsForSelectedCat = selectedCategory
                ? new Set(
                    otherResolvedRows
                      .filter((item) => item.cat.id === selectedCategory.id && item.divisionId)
                      .map((item) => item.divisionId)
                  )
                : new Set<string>();

              const isDuplicateRow = Boolean(
                selectedCategory &&
                  otherResolvedRows.some((item) => {
                    if (item.cat.id !== selectedCategory.id) return false;
                    const currentDiv = selectedCategory.hasDivisions ? String(row.divisionId || '').trim() : '';
                    const otherDiv = item.cat.hasDivisions ? item.divisionId : '';
                    return currentDiv === otherDiv;
                  })
              );

              const hasEnabledDivisions = Boolean(selectedCategory && selectedCategory.hasDivisions);
              const showDivisionSelect = Boolean(hasEnabledDivisions && selectableDivisions.length > 0);
              const savedDisabledDivisionCount =
                selectedCategory && !selectedCategory.hasDivisions ? selectedCategory.divisions.length : 0;

              const categorySelectId =
                rowIndex === 0
                  ? `select-${idPrefix}-course-category`
                  : `select-${idPrefix}-course-category-${rowIndex}`;
              const divisionSelectId =
                rowIndex === 0
                  ? `select-${idPrefix}-course-division`
                  : `select-${idPrefix}-course-division-${rowIndex}`;

              return (
                <div
                  key={`${idPrefix}-cat-row-${rowIndex}`}
                  className={rowIndex === 0 ? 'space-y-2' : 'pt-3 mt-3 space-y-2'}
                >
                  {rows.length > 1 && (
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className={
                          rowIndex === 0
                            ? 'font-semibold text-[var(--brand-primary)]'
                            : 'font-medium text-[var(--text-secondary)] tabular-nums'
                        }
                      >
                        {rowIndex === 0
                          ? isBn
                            ? 'মূল · লাইব্রেরি সোর্স'
                            : 'Primary · Library source'
                          : isBn
                            ? `ক্যাটাগরি ${rowIndex + 1}`
                            : `Category ${rowIndex + 1}`}
                      </span>

                      <div className="flex items-center gap-3 shrink-0">
                        {rowIndex > 0 && row.categoryId && (
                          <button
                            type="button"
                            onClick={() => handleMakePrimary(rowIndex)}
                            className="font-semibold text-[var(--brand-primary)] hover:underline underline-offset-2 whitespace-nowrap cursor-pointer"
                          >
                            {isBn ? 'মূল করুন' : 'Set primary'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveRow(rowIndex)}
                          aria-label={isBn ? `ক্যাটাগরি ${rowIndex + 1} সরান` : `Remove category ${rowIndex + 1}`}
                          className="inline-flex items-center gap-1 font-medium text-rose-600 dark:text-rose-400 hover:underline underline-offset-2 whitespace-nowrap cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3 shrink-0" />
                          <span>{isBn ? 'সরান' : 'Remove'}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className={`grid grid-cols-1 ${showDivisionSelect ? 'sm:grid-cols-2' : ''} gap-3`}>
                    <div>
                      <label
                        htmlFor={categorySelectId}
                        className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1"
                      >
                        {isBn ? 'ক্যাটাগরি' : 'Category'}
                      </label>
                      <select
                        id={categorySelectId}
                        value={selectedCategory?.id || row.categoryId}
                        onChange={(e) => handleCategoryChange(rowIndex, e.target.value)}
                        className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] focus:border-[var(--brand-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/30 cursor-pointer"
                      >
                        <option value="">
                          {isBn ? '-- ক্যাটাগরি নির্বাচন করুন --' : '-- Select Category --'}
                        </option>
                        {selectableCategoriesForRow.map((cat) => {
                          const catActiveDivs = cat.hasDivisions ? getActiveDivisions(cat) : [];
                          const divCount = catActiveDivs.length;
                          const isCurrent = selectedCategory?.id === cat.id;
                          const otherForCat = otherResolvedRows.filter((item) => item.cat.id === cat.id);
                          const isFullyTaken =
                            !isCurrent &&
                            (divCount === 0
                              ? otherForCat.length > 0
                              : new Set(otherForCat.map((item) => item.divisionId).filter(Boolean)).size >= divCount);

                          return (
                            <option key={cat.id} value={cat.id} disabled={isFullyTaken}>
                              {getCategoryDisplayName(cat, language)}
                              {divCount > 0
                                ? isBn
                                  ? ` (${divCount}টি বিভাগ)`
                                  : ` (${divCount} ${divCount === 1 ? 'division' : 'divisions'})`
                                : ''}
                              {!cat.isActive ? (isBn ? ' (লুকানো)' : ' (Hidden)') : ''}
                              {isFullyTaken ? (isBn ? ' — যুক্ত' : ' — added') : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    {showDivisionSelect && (
                      <div>
                        <label
                          htmlFor={divisionSelectId}
                          className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1"
                        >
                          {isBn ? 'বিভাগ (Division)' : 'Division'}
                        </label>
                        <select
                          id={divisionSelectId}
                          value={row.divisionId}
                          onChange={(e) => handleDivisionChange(rowIndex, e.target.value)}
                          className={`w-full min-h-[38px] px-3 py-2 text-xs rounded-xl bg-[var(--surface-input)] text-[var(--text-primary)] border focus:border-[var(--brand-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]/30 cursor-pointer ${
                            !row.divisionId
                              ? 'border-[var(--brand-primary)]/50'
                              : 'border-[var(--border-color)]'
                          }`}
                        >
                          <option value="">
                            {isBn ? '-- বিভাগ নির্বাচন করুন --' : '-- Select Division --'}
                          </option>
                          {selectableDivisions.map((div) => {
                            const isTaken =
                              div.id !== row.divisionId && takenDivisionsForSelectedCat.has(div.id);
                            return (
                              <option key={div.id} value={div.id} disabled={isTaken}>
                                {getDivisionDisplayName(div, language)}
                                {!div.isActive ? (isBn ? ' (লুকানো)' : ' (Hidden)') : ''}
                                {isTaken ? (isBn ? ' — যুক্ত' : ' — added') : ''}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    )}
                  </div>

                  {isDuplicateRow && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      {showDivisionSelect
                        ? isBn
                          ? 'এই ক্যাটাগরিটি ইতিমধ্যে যুক্ত আছে — অনুগ্রহ করে আলাদা বিভাগ বেছে নিন।'
                          : 'This category is already added — choose a different division.'
                        : isBn
                          ? 'এই ক্যাটাগরিটি ইতিমধ্যে নির্বাচন করা হয়েছে (সংরক্ষণের সময় একবারই রাখা হবে)।'
                          : 'This category is already selected and will be saved once.'}
                    </p>
                  )}

                  {selectedCategory && hasEnabledDivisions && selectableDivisions.length === 0 && (
                    <div className="px-3 py-2 rounded-xl text-[11px] text-[var(--text-secondary)] bg-[var(--surface-primary)] border border-dashed border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {isBn
                          ? 'এই ক্যাটাগরিতে বিভাগ চালু আছে, তবে এখনো কোনো সক্রিয় বিভাগ যোগ করা হয়নি।'
                          : 'Divisions are enabled for this category, but no active divisions are added yet.'}
                      </span>
                      {onOpenCategoryManagement && (
                        <button
                          type="button"
                          onClick={onOpenCategoryManagement}
                          className="font-semibold text-[var(--brand-primary)] hover:underline underline-offset-2 shrink-0 cursor-pointer"
                        >
                          {isBn ? 'বিভাগ যোগ করুন' : 'Add divisions'}
                        </button>
                      )}
                    </div>
                  )}

                  {selectedCategory && !hasEnabledDivisions && savedDisabledDivisionCount > 0 && (
                    <div className="px-3 py-2 rounded-xl text-[11px] text-amber-800 dark:text-amber-200 bg-amber-500/10 border border-amber-500/25 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {isBn
                          ? `এই ক্যাটাগরিতে ${savedDisabledDivisionCount}টি বিভাগ সংরক্ষিত আছে, তবে বিভাগ অপশনটি বন্ধ রাখা হয়েছে।`
                          : `${savedDisabledDivisionCount} division${savedDisabledDivisionCount === 1 ? ' is' : 's are'} saved for this category, but divisions are currently turned off.`}
                      </span>
                      {onOpenCategoryManagement && (
                        <button
                          type="button"
                          onClick={onOpenCategoryManagement}
                          className="font-semibold underline underline-offset-2 shrink-0 cursor-pointer"
                        >
                          {isBn ? 'চালু করুন' : 'Enable in Category Management'}
                        </button>
                      )}
                    </div>
                  )}

                  {rows.length === 1 &&
                    selectedCategory &&
                    !hasEnabledDivisions &&
                    savedDisabledDivisionCount === 0 && (
                      <p className="text-[10.5px] text-[var(--text-muted)] flex flex-wrap items-center gap-1.5">
                        <span>
                          {isBn
                            ? 'এই ক্যাটাগরিতে কোনো বিভাগ যুক্ত নেই।'
                            : 'This category has no divisions.'}
                        </span>
                        {onOpenCategoryManagement && (
                          <button
                            type="button"
                            onClick={onOpenCategoryManagement}
                            className="font-semibold text-[var(--brand-primary)] hover:underline underline-offset-2 cursor-pointer"
                          >
                            {isBn ? 'বিভাগ যোগ করতে চান?' : 'Add divisions'}
                          </button>
                        )}
                      </p>
                    )}
                </div>
              );
            })}
          </div>

          {activeCategories.length > 0 && (totalAvailableSlots > 1 || rows.length > 1) && (
            <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
              {activeSelectedUniqueCount < totalAvailableSlots ? (
                <button
                  type="button"
                  id={`btn-${idPrefix}-add-course-category`}
                  onClick={handleAddRow}
                  disabled={!canAddAnother}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                    canAddAnother
                      ? 'bg-[var(--surface-primary)] text-[var(--brand-primary)] border-[var(--brand-primary)]/35 hover:bg-[var(--brand-soft)]/60 cursor-pointer'
                      : 'bg-[var(--surface-primary)]/50 text-[var(--text-muted)] border-[var(--border-color)] cursor-not-allowed'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span>{isBn ? 'আরও ক্যাটাগরি যোগ করুন' : 'Add another category'}</span>
                </button>
              ) : (
                <p className="text-[11px] text-[var(--text-muted)]">
                  {isBn
                    ? 'সবগুলো সক্রিয় ক্যাটাগরি/বিভাগ ইতিমধ্যে যুক্ত করা হয়েছে।'
                    : 'All available categories and divisions have been added.'}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
