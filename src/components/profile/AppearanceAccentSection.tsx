import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Palette,
  RotateCcw,
  Sparkles,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  ACCENT_PRESETS,
  AccentPresetId,
  buildDynamicAccentVariables,
  isValidHexColor,
  normalizeHexColor,
  pickReadableTextOnFill,
} from '../../lib/accentTheme';

export const AppearanceAccentSection: React.FC = () => {
  const { language } = useLanguage();
  const {
    resolvedTheme,
    accentPreset,
    customAccentHex,
    effectiveAccentHex,
    setAccentPreset,
    applyCustomAccentHex,
    resetAccent,
  } = useTheme();

  const [hexInput, setHexInput] = useState<string>(customAccentHex);
  const [hasCustomDraft, setHasCustomDraft] = useState<boolean>(false);

  useEffect(() => {
    if (!hasCustomDraft) {
      setHexInput(accentPreset === 'custom' ? customAccentHex : effectiveAccentHex);
    }
  }, [accentPreset, customAccentHex, effectiveAccentHex, hasCustomDraft]);

  const normalizedDraftHex = useMemo(() => normalizeHexColor(hexInput), [hexInput]);
  const isHexValid = normalizedDraftHex !== null;

  const previewTarget = useMemo<{ preset: AccentPresetId; hex: string }>(() => {
    if (hasCustomDraft && normalizedDraftHex) {
      return { preset: 'custom', hex: normalizedDraftHex };
    }
    return { preset: accentPreset, hex: effectiveAccentHex };
  }, [hasCustomDraft, normalizedDraftHex, accentPreset, effectiveAccentHex]);

  const previewCssVars = useMemo<React.CSSProperties>(() => {
    const vars = buildDynamicAccentVariables(
      previewTarget.preset,
      previewTarget.hex,
      resolvedTheme
    );
    return vars as React.CSSProperties;
  }, [previewTarget, resolvedTheme]);

  const activePresetLabel = useMemo(() => {
    if (accentPreset === 'custom') {
      return language === 'bn' ? 'কাস্টম কালার' : 'Custom Color';
    }
    const found = ACCENT_PRESETS.find((p) => p.id === accentPreset);
    return found ? (language === 'bn' ? found.nameBn : found.nameEn) : 'Nexora Default';
  }, [accentPreset, language]);

  const handleSelectPreset = (presetId: Exclude<AccentPresetId, 'custom'>) => {
    setHasCustomDraft(false);
    setAccentPreset(presetId);
  };

  const handlePickerChange = (rawHex: string) => {
    const normalized = normalizeHexColor(rawHex);
    if (normalized) {
      setHexInput(normalized);
      setHasCustomDraft(true);
    }
  };

  const handleHexTextChange = (rawVal: string) => {
    setHexInput(rawVal.toUpperCase());
    setHasCustomDraft(true);
  };

  const handleApplyCustom = () => {
    const targetHex = normalizeHexColor(hexInput);
    if (!targetHex) return;
    const ok = applyCustomAccentHex(targetHex);
    if (ok) {
      setHexInput(targetHex);
      setHasCustomDraft(false);
    }
  };

  const handleResetDefault = () => {
    setHasCustomDraft(false);
    resetAccent();
  };

  const colorPickerValue = normalizedDraftHex || effectiveAccentHex;
  const previewTitleHex =
    hasCustomDraft && normalizedDraftHex ? normalizedDraftHex : effectiveAccentHex;

  const isApplyDisabled =
    !isHexValid ||
    (accentPreset === 'custom' &&
      normalizedDraftHex === customAccentHex &&
      !hasCustomDraft);

  return (
    <section
      id="appearance-accent-section"
      aria-labelledby="appearance-accent-heading"
      className="p-5 sm:p-6 rounded-3xl glass-panel border border-[var(--border-color)] shadow-sm space-y-5"
    >
      {/* Header: Appearance -> Accent Color */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/20 flex items-center justify-center shrink-0">
            <Palette className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--text-muted)] block">
              {language === 'bn' ? 'অ্যাপিয়ারেন্স' : 'Appearance'}
            </span>
            <h3
              id="appearance-accent-heading"
              className="text-sm sm:text-base font-bold text-[var(--text-heading)] leading-tight"
            >
              {language === 'bn' ? 'অ্যাকসেন্ট কালার' : 'Accent Color'}
            </h3>
          </div>
        </div>

        {/* Active Accent Badge + HEX Code */}
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--surface-secondary)]/80 border border-[var(--border-color)] text-xs font-semibold shrink-0">
          <span
            className="w-3.5 h-3.5 rounded-full border border-black/15 dark:border-white/25 shrink-0 transition-colors"
            style={{ backgroundColor: effectiveAccentHex }}
            aria-hidden="true"
          />
          <span className="text-[var(--text-primary)] truncate max-w-[115px]">
            {activePresetLabel}
          </span>
          <span className="font-mono text-[11px] font-bold text-[var(--brand-text-emphasis)]">
            {effectiveAccentHex}
          </span>
        </div>
      </div>

      {/* Premium Colors */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--text-heading)]">
            {language === 'bn' ? 'প্রিমিয়াম কালারসমূহ' : 'Premium Colors'}
          </span>
          <span className="text-[11px] text-[var(--text-muted)]">
            {language === 'bn' ? 'ট্যাপ করে তাৎক্ষণিক পরিবর্তন করুন' : 'Tap to apply instantly'}
          </span>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
          {ACCENT_PRESETS.map((preset) => {
            const isActive = !hasCustomDraft && accentPreset === preset.id;
            const displayHex =
              preset.id === 'default' && resolvedTheme === 'dark' && preset.darkSwatchHex
                ? preset.darkSwatchHex
                : preset.hex;
            const checkColor = pickReadableTextOnFill(displayHex);

            return (
              <button
                key={preset.id}
                type="button"
                id={`accent-preset-${preset.id}`}
                onClick={() => handleSelectPreset(preset.id)}
                aria-pressed={isActive}
                title={`${preset.nameEn} (${displayHex})`}
                className={`group relative p-2.5 rounded-2xl border text-left transition-all duration-200 cursor-pointer active:scale-[0.98] flex flex-col gap-2 ${
                  isActive
                    ? 'bg-[var(--brand-soft)] border-[var(--brand-primary)] ring-2 ring-[var(--brand-primary)]/25 shadow-xs'
                    : 'bg-[var(--surface-secondary)]/55 border-[var(--border-color)] hover:border-[var(--brand-primary)]/45 hover:bg-[var(--surface-secondary)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  {preset.id === 'default' ? (
                    <span
                      className="w-6 h-6 rounded-full flex items-center justify-center border border-black/15 dark:border-white/25 shrink-0 shadow-2xs"
                      style={{
                        background: `linear-gradient(135deg, ${preset.hex} 50%, ${
                          preset.darkSwatchHex || '#38BDF8'
                        } 50%)`,
                        color: checkColor,
                      }}
                    >
                      {isActive && <Check className="w-3.5 h-3.5 stroke-[2.75]" />}
                    </span>
                  ) : (
                    <span
                      className="w-6 h-6 rounded-full flex items-center justify-center border border-black/10 dark:border-white/20 shrink-0 shadow-2xs transition-transform group-hover:scale-105"
                      style={{ backgroundColor: preset.hex, color: checkColor }}
                    >
                      {isActive && <Check className="w-3.5 h-3.5 stroke-[2.75]" />}
                    </span>
                  )}

                  {isActive && (
                    <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]">
                      {language === 'bn' ? 'সক্রিয়' : 'Active'}
                    </span>
                  )}
                </div>

                <div className="min-w-0">
                  <span className="block text-[11px] font-bold text-[var(--text-primary)] truncate leading-tight">
                    {language === 'bn' ? preset.nameBn : preset.nameEn}
                  </span>
                  <span className="block text-[10px] font-mono text-[var(--text-muted)] truncate">
                    {preset.id === 'default' ? `${preset.hex}/${preset.darkSwatchHex}` : preset.hex}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Color Creator */}
      <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--text-heading)] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
            <span>{language === 'bn' ? 'কাস্টম কালার তৈরি করুন' : 'Custom Color'}</span>
          </span>
          {accentPreset === 'custom' && !hasCustomDraft && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-[var(--brand-soft)] text-[var(--brand-text-emphasis)] border border-[var(--brand-primary)]/25">
              <Check className="w-3 h-3" />
              <span>{language === 'bn' ? 'কাস্টম সক্রিয়' : 'Custom Active'}</span>
            </span>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          {/* Native color picker + HEX text input */}
          <div className="flex items-center gap-2.5 flex-1 min-w-0">
            <label
              htmlFor="custom-accent-color-picker"
              className="relative w-11 h-11 rounded-xl border border-[var(--border-color)] overflow-hidden shrink-0 cursor-pointer shadow-2xs flex items-center justify-center bg-[var(--surface-input)]"
              title={language === 'bn' ? 'রঙ বাছাই করুন' : 'Pick custom color'}
            >
              <input
                id="custom-accent-color-picker"
                type="color"
                value={colorPickerValue}
                onChange={(e) => handlePickerChange(e.target.value)}
                aria-label={language === 'bn' ? 'কাস্টম অ্যাকসেন্ট কালার বাছাই' : 'Custom accent color picker'}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
              <span
                className="w-7 h-7 rounded-lg border border-black/15 dark:border-white/25 pointer-events-none"
                style={{ backgroundColor: colorPickerValue }}
              />
            </label>

            <div className="flex-1 min-w-0">
              <input
                id="custom-accent-hex-input"
                type="text"
                value={hexInput}
                onChange={(e) => handleHexTextChange(e.target.value)}
                placeholder="#2563EB"
                maxLength={7}
                spellCheck={false}
                autoCapitalize="characters"
                aria-label="Custom HEX color code"
                aria-invalid={hasCustomDraft && !isHexValid}
                className={`w-full min-h-11 px-3.5 rounded-xl text-xs sm:text-sm font-mono font-bold tracking-wider bg-[var(--surface-input)] text-[var(--text-primary)] border outline-none transition-colors ${
                  hasCustomDraft && !isHexValid
                    ? 'border-[var(--error-base)] focus:border-[var(--error-base)]'
                    : 'border-[var(--border-color)] focus:border-[var(--brand-primary)]'
                }`}
              />
            </div>
          </div>

          {/* Apply & Reset Actions */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              id="apply-custom-accent-btn"
              type="button"
              onClick={handleApplyCustom}
              disabled={isApplyDisabled}
              className="min-h-11 px-4 rounded-xl btn-nexora-primary text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{language === 'bn' ? 'কালার প্রয়োগ করুন' : 'Apply Color'}</span>
            </button>

            <button
              id="reset-default-accent-btn"
              type="button"
              onClick={handleResetDefault}
              disabled={accentPreset === 'default' && !hasCustomDraft}
              className="min-h-11 px-3.5 rounded-xl btn-nexora-secondary text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{language === 'bn' ? 'ডিফল্ট রিসেট' : 'Reset to Default'}</span>
            </button>
          </div>
        </div>

        {/* HEX Validation Feedback */}
        {hasCustomDraft && !isHexValid && isValidHexColor(hexInput) === false && (
          <p className="text-[11px] font-medium text-[var(--error-text)] flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>
              {language === 'bn'
                ? 'সঠিক HEX কোড লিখুন (যেমন #2563EB বা #8B5CF6)'
                : 'Enter a valid 3 or 6 digit HEX code (e.g. #2563EB)'}
            </span>
          </p>
        )}
      </div>

      {/* Live Preview */}
      <div className="space-y-2.5 pt-3 border-t border-[var(--border-subtle)]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-[var(--text-heading)]">
            {language === 'bn' ? 'লাইভ প্রিভিউ' : 'Live Preview'}
          </span>
          <span className="font-mono text-[11px] font-semibold text-[var(--text-muted)]">
            {hasCustomDraft && normalizedDraftHex
              ? language === 'bn'
                ? `প্রিভিউ: ${previewTitleHex}`
                : `Previewing ${previewTitleHex}`
              : previewTitleHex}
          </span>
        </div>

        {/* Scoped CSS variable preview surface */}
        <div
          style={previewCssVars}
          data-glow="brand"
          data-glow-level={1}
          className="p-4 rounded-2xl bg-[var(--surface-secondary)]/65 border border-[var(--brand-primary)]/30 space-y-3 adaptive-glow-edge adaptive-glow--subtle transition-colors duration-200"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Active Tab Pill */}
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--brand-soft)] border border-[var(--brand-primary)]/30 text-[var(--brand-text-emphasis)] text-xs font-bold">
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--brand-primary)]" />
              <span>{language === 'bn' ? 'সক্রিয় অপশন' : 'Selected Option'}</span>
            </div>

            {/* Preview Primary Button */}
            <div className="px-3.5 py-1.5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] text-xs font-bold shadow-sm">
              {language === 'bn' ? 'প্রাইমারি বাটন' : 'Primary Button'}
            </div>
          </div>

          {/* Preview Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-[var(--text-secondary)]">
                {language === 'bn' ? 'কোর্স অগ্রগতি' : 'Course Progress'}
              </span>
              <span className="font-inter font-bold text-[var(--brand-text-emphasis)]">72%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-[var(--surface-primary)] overflow-hidden border border-[var(--border-subtle)]">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: '72%',
                  backgroundImage:
                    'linear-gradient(90deg, var(--hero-accent-1), var(--hero-accent-2), var(--hero-accent-3))',
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
