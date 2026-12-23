import React, { useMemo } from 'react';
import type { CourseCatalogType } from '../../types';
import {
  formatCurrencyAmount,
  normalizeCatalogType,
  resolveCoursePricing,
  validateCoursePricingInput,
} from '../../lib/coursePricing';
import { AlertCircle, CalendarClock, Layers, Sparkles, Tag } from 'lucide-react';

export interface CoursePricingAndMetaFields {
  catalogType: CourseCatalogType;
  isFree: boolean;
  originalPriceInput: string;
  discountedPriceInput: string;
  preBookingEnabled: boolean;
  preBookingPriceInput: string;
  preBookingEndAtInput: string;
  preBookingLabel: string;
}

interface CoursePricingAndMetaSectionProps {
  idPrefix: 'create' | 'edit';
  language: 'bn' | 'en';
  currency?: string;
  isDemo?: boolean;
  values: CoursePricingAndMetaFields;
  onChange: (patch: Partial<CoursePricingAndMetaFields>) => void;
}

const CATALOG_OPTIONS: ReadonlyArray<{
  value: CourseCatalogType;
  labelEn: string;
  labelBn: string;
}> = [
  { value: 'single_subject', labelEn: 'Single Subject', labelBn: 'সিঙ্গেল / একক কোর্স' },
  { value: 'combo', labelEn: 'Combo', labelBn: 'কম্বো' },
];

export const CoursePricingAndMetaSection: React.FC<CoursePricingAndMetaSectionProps> = ({
  idPrefix,
  language,
  currency = '৳',
  isDemo = false,
  values,
  onChange,
}) => {
  const isBn = language === 'bn';
  const normalizedCatalogType = normalizeCatalogType(values.catalogType);

  const effectiveIsFreeForValidation =
    values.isFree ||
    (Boolean(isDemo) &&
      (!values.originalPriceInput.trim() || Number(values.originalPriceInput) <= 0));

  const validation = useMemo(
    () =>
      validateCoursePricingInput({
        isFree: effectiveIsFreeForValidation,
        originalPrice: values.originalPriceInput,
        discountedPrice: values.discountedPriceInput,
        preBookingEnabled: values.preBookingEnabled,
        preBookingPrice: values.preBookingPriceInput,
        preBookingEndAt: values.preBookingEndAtInput,
        preBookingLabel: values.preBookingLabel,
      }),
    [effectiveIsFreeForValidation, values]
  );

  const previewPricing = useMemo(() => {
    if (!validation.ok) return null;
    if (isDemo || validation.normalized.isFree) {
      return resolveCoursePricing({
        isFree: true,
        originalPrice: 0,
        discountedPrice: 0,
        currency,
      });
    }
    return resolveCoursePricing({
      isFree: validation.normalized.isFree,
      originalPrice: validation.normalized.originalPrice,
      discountedPrice: validation.normalized.discountedPrice,
      currency,
    });
  }, [validation, isDemo, currency]);

  return (
    <div className="space-y-3">
      {/* 1. Course Classification (Explicit, never guessed from title) */}
      <div className="p-3.5 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/35 space-y-2">
        <div className="flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
          <label className="text-xs font-bold text-[var(--text-heading)]">
            {isBn ? 'কোর্সের ধরন (Course Type)' : 'Course Type (Catalog Filter)'}
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {CATALOG_OPTIONS.map((opt) => {
            const active = normalizedCatalogType === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                id={`btn-${idPrefix}-catalog-${opt.value}`}
                onClick={() => onChange({ catalogType: opt.value })}
                className={`px-2.5 py-2 rounded-xl text-[11px] font-semibold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-[var(--surface-input)] text-[var(--text-secondary)] border-[var(--border-color)] hover:border-blue-500/40'
                }`}
              >
                {isBn ? opt.labelBn : opt.labelEn}
              </button>
            );
          })}
        </div>
        <p className="text-[10px] text-[var(--text-muted)]">
          {isBn
            ? 'কম্বো সিলেক্ট করলে Combos ট্যাবে দেখাবে। অন্য সব পেইড কোর্স স্বয়ংক্রিয়ভাবে Single subject হিসেবে থাকবে এবং ডেমো/ফ্রি কোর্স Free ট্যাবে দেখাবে।'
            : 'Select Combo to list under Combos. All other paid courses automatically appear under Single subject; Demo or Free courses appear under Free.'}
        </p>
      </div>

      {/* 2. Pricing & Automatic Discount Calculation */}
      <div className="p-3.5 rounded-2xl border border-[var(--border-color)] bg-[var(--surface-secondary)]/35 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Tag className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
            <h4 className="text-xs font-bold text-[var(--text-heading)] truncate">
              {isBn ? 'মূল্য নির্ধারণ (Pricing)' : 'Pricing & Auto Discount'}
            </h4>
          </div>
          <label className="flex items-center gap-1.5 cursor-pointer select-none shrink-0">
            <input
              type="checkbox"
              id={`checkbox-${idPrefix}-course-is-free`}
              checked={values.isFree}
              onChange={(e) => {
                const checked = e.target.checked;
                if (checked) {
                  onChange({ isFree: true, originalPriceInput: '0', discountedPriceInput: '0' });
                } else {
                  const nextOrig =
                    values.originalPriceInput === '0' ? '' : values.originalPriceInput;
                  const nextDisc =
                    values.discountedPriceInput === '0' ? '' : values.discountedPriceInput;
                  onChange({
                    isFree: false,
                    originalPriceInput: nextOrig,
                    discountedPriceInput: nextDisc,
                  });
                }
              }}
              className="w-4 h-4 rounded accent-emerald-600 cursor-pointer"
            />
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
              {isBn ? 'ফ্রি কোর্স (৳0)' : 'Free Course'}
            </span>
          </label>
        </div>

        {!values.isFree ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor={`input-${idPrefix}-course-original-price`}
                className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1"
              >
                {isBn ? 'মূল / আসল মূল্য (Original Price, ৳) *' : 'Original / Real Price (৳) *'}
              </label>
              <input
                id={`input-${idPrefix}-course-original-price`}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder="2000"
                value={values.originalPriceInput}
                onChange={(e) => onChange({ originalPriceInput: e.target.value })}
                className={`w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border rounded-xl focus:outline-hidden font-inter tabular-nums ${
                  !validation.ok && validation.field === 'originalPrice'
                    ? 'border-red-500 focus:border-red-500'
                    : 'border-[var(--border-color)] focus:border-[var(--brand-primary)]'
                }`}
              />
              <p className="text-[10px] text-[var(--text-muted)] mt-1">
                {isBn ? 'ডিসকাউন্ট থাকলে কাটাকুটি (strikethrough) হিসেবে দেখাবে।' : 'Shown struck through when a lower offer price is set.'}
              </p>
            </div>

            <div>
              <label
                htmlFor={`input-${idPrefix}-course-discounted-price`}
                className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1"
              >
                {isBn ? 'ডিসকাউন্ট / অফার মূল্য (Offer Price, ৳)' : 'Discounted / Offer Price (৳)'}
              </label>
              <input
                id={`input-${idPrefix}-course-discounted-price`}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder={values.originalPriceInput || '1500'}
                value={values.discountedPriceInput}
                onChange={(e) => onChange({ discountedPriceInput: e.target.value })}
                className={`w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border rounded-xl focus:outline-hidden font-inter tabular-nums ${
                  !validation.ok && validation.field === 'discountedPrice'
                    ? 'border-red-500 focus:border-red-500'
                    : 'border-[var(--border-color)] focus:border-[var(--brand-primary)]'
                }`}
              />
              <p className="text-[10px] text-[var(--text-muted)] mt-1">
                {isBn ? 'খালি রাখলে বা সমান হলে কোনো ডিসকাউন্ট ব্যাজ দেখাবে না।' : 'Leave blank or equal to Original Price for no discount.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
            {isBn
              ? 'এই কোর্সটি ৳0 হিসেবে সংরক্ষিত হবে এবং স্টুডেন্ট অ্যাপে FREE ব্যাজ দেখাবে।'
              : 'Saved at ৳0 and displayed with a FREE badge in the Student App.'}
          </div>
        )}

        {isDemo && !values.isFree && (
          <div className="px-3 py-2 rounded-xl bg-blue-500/10 border border-blue-500/25 text-[11px] text-blue-700 dark:text-blue-300 font-medium">
            {isBn
              ? 'ডেমো / ফ্রি চালু থাকায় স্টুডেন্ট অ্যাপে এটি ফ্রি (৳0) হিসেবে Free সেকশনে দেখাবে। নিচের মূল্য পরে ডেমো বন্ধ করলে পুনরায় ব্যবহার করা যাবে।'
              : 'Demo / Free is on — students see this course as Free (৳0) in the Free tab. Your entered price is kept in case you turn Demo off later.'}
          </div>
        )}

        {/* Live Read-Only Student Price Preview / Validation Feedback */}
        {!validation.ok ? (
          <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-[11px] text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
            <span className="font-medium leading-snug">
              {isBn ? validation.errorBn : validation.errorEn}
            </span>
          </div>
        ) : previewPricing ? (
          <div className="p-3 rounded-xl bg-[var(--surface-primary)] border border-[var(--border-color)] flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)] flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-blue-500" />
                {isBn ? 'লাইভ প্রিভিউ (অটো-ক্যালকুলেটেড)' : 'Live Student Preview (Auto)'}
              </span>
              <div className="flex items-baseline gap-2 font-inter tabular-nums">
                <span className="text-base font-bold text-[var(--text-heading)]">
                  {previewPricing.isFree
                    ? `${isBn ? 'ফ্রি' : 'Free'} (${previewPricing.displayPrice})`
                    : previewPricing.displayPrice}
                </span>
                {previewPricing.hasDiscount && (
                  <span className="text-xs text-[var(--text-muted)] line-through">
                    {previewPricing.displayOriginalPrice}
                  </span>
                )}
              </div>
            </div>

            {previewPricing.isFree ? (
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                FREE
              </span>
            ) : previewPricing.discountBadgeLabel ? (
              <div className="text-right">
                <span className="inline-block px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500 text-slate-950 font-inter">
                  {previewPricing.discountBadgeLabel}
                </span>
                <div className="text-[10px] text-emerald-700 dark:text-emerald-400 font-medium mt-0.5 font-inter tabular-nums">
                  {isBn ? 'সাশ্রয়' : 'Save'} {formatCurrencyAmount(previewPricing.savingsAmount, previewPricing.currency)}
                </div>
              </div>
            ) : (
              <span className="px-2.5 py-1 rounded-full text-[10px] font-semibold bg-[var(--surface-secondary)] text-[var(--text-secondary)] border border-[var(--border-color)]">
                {isBn ? 'কোনো ডিসকাউন্ট নেই' : 'No Discount'}
              </span>
            )}
          </div>
        ) : null}
      </div>

      {/* 3. Optional Pre-booking Configuration */}
      <div className="p-3.5 rounded-2xl border border-blue-500/20 bg-blue-500/5 dark:bg-blue-950/20 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <CalendarClock className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-[var(--text-heading)]">
                {isBn ? 'প্রি-বুকিং (Pre-booking)' : 'Pre-booking (Optional)'}
              </h4>
              <p className="text-[10px] text-[var(--text-secondary)]">
                {isBn
                  ? 'কোর্স কার্ড ও ডিটেইলসে প্রি-বুকিং ব্যাজ ও কাউন্টডাউন দেখান।'
                  : 'Show a pre-booking badge and optional live countdown on the course card.'}
              </p>
            </div>
          </div>
          <label className="flex items-center gap-1.5 cursor-pointer select-none shrink-0">
            <input
              type="checkbox"
              id={`checkbox-${idPrefix}-course-prebook`}
              checked={values.preBookingEnabled}
              onChange={(e) => onChange({ preBookingEnabled: e.target.checked })}
              className="w-4 h-4 rounded accent-blue-600 cursor-pointer"
            />
            <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
              {values.preBookingEnabled ? (isBn ? 'সক্রিয়' : 'On') : (isBn ? 'বন্ধ' : 'Off')}
            </span>
          </label>
        </div>

        {values.preBookingEnabled && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label
                htmlFor={`input-${idPrefix}-prebook-end`}
                className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1"
              >
                {isBn ? 'শেষ সময় (Deadline, ঐচ্ছিক)' : 'Pre-booking Deadline (Optional)'}
              </label>
              <input
                id={`input-${idPrefix}-prebook-end`}
                type="datetime-local"
                value={values.preBookingEndAtInput}
                onChange={(e) => onChange({ preBookingEndAtInput: e.target.value })}
                className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-blue-500 focus:outline-hidden font-inter"
              />
            </div>

            <div>
              <label
                htmlFor={`input-${idPrefix}-prebook-price`}
                className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1"
              >
                {isBn ? 'প্রি-বুকিং বিশেষ মূল্য (৳, ঐচ্ছিক)' : 'Pre-booking Price (৳, Optional)'}
              </label>
              <input
                id={`input-${idPrefix}-prebook-price`}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder={isBn ? 'যেমন: 1200' : 'e.g. 1200'}
                value={values.preBookingPriceInput}
                onChange={(e) => onChange({ preBookingPriceInput: e.target.value })}
                className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-blue-500 focus:outline-hidden font-inter tabular-nums"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor={`input-${idPrefix}-prebook-label`}
                className="block text-[11px] font-semibold text-[var(--text-heading)] mb-1"
              >
                {isBn ? 'কাস্টম লেবেল (ঐচ্ছিক)' : 'Custom Pre-booking Label (Optional)'}
              </label>
              <input
                id={`input-${idPrefix}-prebook-label`}
                type="text"
                maxLength={80}
                placeholder={isBn ? 'যেমন: প্রি-বুকিং চলছে' : 'e.g. Early-bird pre-book'}
                value={values.preBookingLabel}
                onChange={(e) => onChange({ preBookingLabel: e.target.value })}
                className="w-full px-3 py-2 text-xs bg-[var(--surface-input)] text-[var(--text-primary)] border border-[var(--border-color)] rounded-xl focus:border-blue-500 focus:outline-hidden"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
