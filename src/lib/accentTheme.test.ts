import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCENT_PRESETS,
  DYNAMIC_ACCENT_CSS_VAR_KEYS,
  buildDynamicAccentVariables,
  clampAccentPreset,
  getContrastRatio,
  isValidHexColor,
  normalizeHexColor,
  pickReadableTextOnFill,
  resolveAccentHex,
} from './accentTheme';

describe('accentTheme centralized token engine', () => {
  it('defines Nexora Default plus all 8 required premium accent colors', () => {
    const byId = new Map(ACCENT_PRESETS.map((p) => [p.id, p]));
    assert.ok(byId.has('default'));
    assert.equal(byId.get('ocean-blue')?.hex, '#2563EB');
    assert.equal(byId.get('royal-violet')?.hex, '#8B5CF6');
    assert.equal(byId.get('electric-cyan')?.hex, '#06B6D4');
    assert.equal(byId.get('emerald-green')?.hex, '#10B981');
    assert.equal(byId.get('amber-gold')?.hex, '#F59E0B');
    assert.equal(byId.get('ruby-red')?.hex, '#F43F5E');
    assert.equal(byId.get('rose-pink')?.hex, '#EC4899');
    assert.equal(byId.get('silver-slate')?.hex, '#64748B');
    assert.equal(ACCENT_PRESETS.length, 9);
  });

  it('normalizes and validates 3-digit and 6-digit HEX colors strictly', () => {
    assert.equal(normalizeHexColor('2563eb'), '#2563EB');
    assert.equal(normalizeHexColor(' #8b5cf6 '), '#8B5CF6');
    assert.equal(normalizeHexColor('#abc'), '#AABBCC');
    assert.equal(normalizeHexColor('f0a'), '#FF00AA');

    assert.equal(isValidHexColor('#10B981'), true);
    assert.equal(isValidHexColor('#0af'), true);
    assert.equal(isValidHexColor('#12345'), false);
    assert.equal(isValidHexColor('#GGGGGG'), false);
    assert.equal(isValidHexColor(''), false);
    assert.equal(isValidHexColor(null), false);
  });

  it('clamps unknown preset ids safely to default', () => {
    assert.equal(clampAccentPreset('royal-violet'), 'royal-violet');
    assert.equal(clampAccentPreset('custom'), 'custom');
    assert.equal(clampAccentPreset('invalid-preset'), 'default');
    assert.equal(clampAccentPreset(null), 'default');
  });

  it('returns empty token override map for default preset to preserve original styling 100%', () => {
    assert.deepEqual(buildDynamicAccentVariables('default', '#2563EB', 'light'), {});
    assert.deepEqual(buildDynamicAccentVariables('default', '#8B5CF6', 'dark'), {});
    assert.equal(resolveAccentHex('default', '#8B5CF6', 'light'), '#2563EB');
    assert.equal(resolveAccentHex('default', '#8B5CF6', 'dark'), '#38BDF8');
  });

  it('emits only registered DYNAMIC_ACCENT_CSS_VAR_KEYS so reset removes every override', () => {
    const allowedKeys = new Set<string>(DYNAMIC_ACCENT_CSS_VAR_KEYS);
    for (const preset of ACCENT_PRESETS) {
      if (preset.id === 'default') continue;
      for (const mode of ['light', 'dark'] as const) {
        const vars = buildDynamicAccentVariables(preset.id, preset.hex, mode);
        const keys = Object.keys(vars);
        assert.ok(keys.length > 15, `expected tokens for ${preset.id} (${mode})`);
        for (const key of keys) {
          assert.ok(
            allowedKeys.has(key),
            `Token ${key} emitted by buildDynamicAccentVariables must exist in DYNAMIC_ACCENT_CSS_VAR_KEYS`
          );
        }
      }
    }
  });

  it('maintains WCAG AA readable contrast on primary fills and emphasized text across extreme custom colors', () => {
    const extremeHexes = ['#FACC15', '#FFFFFF', '#0F172A', '#000000', '#06B6D4', '#EC4899'];
    for (const hex of extremeHexes) {
      for (const mode of ['light', 'dark'] as const) {
        const vars = buildDynamicAccentVariables('custom', hex, mode);
        const btnRatio = getContrastRatio(vars['--btn-primary-bg'], vars['--btn-primary-text']);
        const brandRatio = getContrastRatio(vars['--brand-primary'], vars['--brand-on-primary']);
        assert.ok(
          btnRatio >= 4.5,
          `Button contrast ${btnRatio.toFixed(2)} below 4.5 for custom ${hex} in ${mode} mode`
        );
        assert.ok(
          brandRatio >= 4.5,
          `Brand fill contrast ${brandRatio.toFixed(2)} below 4.5 for custom ${hex} in ${mode} mode`
        );

        const surfaceBg = mode === 'light' ? '#FFFFFF' : '#090D16';
        const emphasisRatio = getContrastRatio(vars['--brand-text-emphasis'], surfaceBg);
        assert.ok(
          emphasisRatio >= 4.5,
          `Emphasis text contrast ${emphasisRatio.toFixed(2)} below 4.5 for custom ${hex} in ${mode} mode`
        );
      }
    }

    assert.equal(pickReadableTextOnFill('#FACC15'), '#09111E');
    assert.equal(pickReadableTextOnFill('#1E3A8A'), '#FFFFFF');
  });
});
