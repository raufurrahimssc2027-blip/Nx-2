export type SupportedGeminiModelId =
  | 'gemini-4-hydrogen'
  | 'gemini-3.1-flash-lite';

export interface SupportedGeminiModelOption {
  id: SupportedGeminiModelId;
  label: string;
  shortLabel: string;
  descriptionBn: string;
  tier: 'free';
}

export const DEFAULT_AI_MODEL: SupportedGeminiModelId = 'gemini-4-hydrogen';
export const DEFAULT_AI_DAILY_LIMIT = 30;
export const MIN_AI_DAILY_LIMIT = 1;
export const MAX_AI_DAILY_LIMIT = 1000;

export const SUPPORTED_FREE_GEMINI_MODELS: SupportedGeminiModelOption[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (প্রস্তাবিত — Free Tier)',
    shortLabel: 'Gemini 4 Hydrogen',
    descriptionBn: 'বাংলা, গণিত, পদার্থবিজ্ঞান, রসায়ন, জীববিজ্ঞান ও প্রশ্নের ছবির জন্য সেরা ফ্রি-টিয়ার মডেল।',
    tier: 'free',
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite (দ্রুত ও হালকা — Free Tier)',
    shortLabel: 'Gemini 3.1 Flash Lite',
    descriptionBn: 'দ্রুত উত্তর এবং উচ্চ-গতির একাডেমিক প্রশ্নোত্তরের জন্য হালকা ফ্রি-টিয়ার মডেল।',
    tier: 'free',
  },
];

const SUPPORTED_MODEL_IDS = new Set<string>(
  SUPPORTED_FREE_GEMINI_MODELS.map((m) => m.id)
);

export function isSupportedFreeGeminiModel(
  model: unknown
): model is SupportedGeminiModelId {
  return typeof model === 'string' && SUPPORTED_MODEL_IDS.has(model.trim());
}

export function sanitizeAiModel(model: unknown): SupportedGeminiModelId {
  if (typeof model === 'string') {
    const trimmed = model.trim();
    if (SUPPORTED_MODEL_IDS.has(trimmed)) {
      return trimmed as SupportedGeminiModelId;
    }
  }
  return DEFAULT_AI_MODEL;
}

export function sanitizeDailyLimit(limit: unknown): number {
  const num = Number(limit);
  if (!Number.isFinite(num)) return DEFAULT_AI_DAILY_LIMIT;
  const rounded = Math.floor(num);
  if (rounded < MIN_AI_DAILY_LIMIT) return MIN_AI_DAILY_LIMIT;
  if (rounded > MAX_AI_DAILY_LIMIT) return MAX_AI_DAILY_LIMIT;
  return rounded;
}

export function getGeminiModelDisplayName(model: unknown): string {
  const id = sanitizeAiModel(model);
  return (
    SUPPORTED_FREE_GEMINI_MODELS.find((m) => m.id === id)?.shortLabel ||
    'Gemini 4 Hydrogen'
  );
}
