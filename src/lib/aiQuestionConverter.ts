import type { OmrSetCode, QuizQuestion } from '../types';

export const AI_CONVERTER_SUPPORTED_FORMATS = [
  'TXT',
  'JPG',
  'JPEG',
  'PNG',
  'PDF',
  'Scanned PDF',
] as const;

export const AI_QUESTION_CONVERTER_PROMPT = `You are a high-precision academic MCQ digitizer and structured JSON converter for Nexora Education.

TASK:
Read EVERY question from the uploaded TXT, image (JPG/JPEG/PNG), PDF, or scanned PDF question paper and convert all extractable MCQs into valid JSON only.

STRICT EXTRACTION RULES:
1. Read all questions completely from the source document without omitting any item.
2. Preserve the original language (e.g., Bangla, English, or mixed text) verbatim. Do NOT translate or paraphrase unless the source text is broken by OCR.
3. Preserve mathematical formulas, equations, fractions, exponents, subscripts/superscripts, chemical formulas, and scientific notation accurately (using standard Unicode or LaTeX notation consistently).
4. Extract exactly four options labeled "A", "B", "C", and "D" for every MCQ. (If the source uses ক/খ/গ/ঘ or 1/2/3/4 or a/b/c/d, map them in exact order to A, B, C, and D.)
5. Identify "correctAnswer" ("A", "B", "C", or "D") ONLY when explicitly supported by an answer key, marked tick/highlight, or clear solution inside the source material.
6. NEVER invent, guess, or fabricate missing answers. Whenever the correct answer is unavailable, unclear, or missing in the source, set "correctAnswer": null.
7. Extract explanations/solutions when available in the source; if unavailable, set "explanation": "".
8. Generate a unique sequential ID for each question ("Q001", "Q002", "Q003", ...).
9. NEVER silently skip any question.
10. Report any unreadable, damaged, truncated, missing-option, or ambiguous questions separately inside the top-level "unreadableOrAmbiguous" array with its question number/snippet and exact reason.
11. Return valid JSON ONLY — do not include conversational text before or after the JSON object.

REQUIRED OUTPUT JSON STRUCTURE:
{
  "questions": [
    {
      "id": "Q001",
      "question": "Question text",
      "options": {
        "A": "Option A",
        "B": "Option B",
        "C": "Option C",
        "D": "Option D"
      },
      "correctAnswer": "A",
      "explanation": ""
    }
  ],
  "unreadableOrAmbiguous": [
    {
      "reference": "Question # or snippet (if any)",
      "reason": "Exact reason why this item could not be cleanly parsed"
    }
  ]
}`;

export type PreviewQuestionStatus = 'valid' | 'missing_answer' | 'duplicate' | 'invalid';

export interface ConvertedQuestionPreviewItem {
  rowKey: string;
  rawIndex: number;
  externalId: string;
  question: string;
  options: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
  correctAnswer: OmrSetCode | null;
  explanation: string;
  source: string;
  status: PreviewQuestionStatus;
  errors: string[];
  warnings: string[];
  selected: boolean;
  isDuplicateId: boolean;
  isDuplicateQuestion: boolean;
  duplicateSource?: 'batch' | 'database' | null;
}

export interface UnreadableQuestionNote {
  reference: string;
  reason: string;
}

export interface QuestionJsonValidationSummary {
  total: number;
  valid: number;
  invalid: number;
  duplicate: number;
  missingAnswers: number;
}

export interface QuestionJsonParseResult {
  syntaxError: string | null;
  items: ConvertedQuestionPreviewItem[];
  unreadableOrAmbiguous: UnreadableQuestionNote[];
  summary: QuestionJsonValidationSummary;
}

const OPTION_KEYS: readonly OmrSetCode[] = ['A', 'B', 'C', 'D'];

export async function copyTextReliably(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for Capacitor Android WebView / restricted contexts
    }
  }

  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    try {
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      document.body.removeChild(textarea);
      return false;
    }
  }

  return false;
}

export async function copyAiConversionPrompt(): Promise<boolean> {
  return copyTextReliably(AI_QUESTION_CONVERTER_PROMPT);
}

export function normalizeQuestionStemForDedup(text: string): string {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function stripMarkdownJsonFences(rawText: string): string {
  const trimmed = String(rawText || '').trim();
  if (!trimmed.startsWith('```')) return trimmed;
  return trimmed
    .replace(/^```(?:json|JSON)?\s*\n?/, '')
    .replace(/\n?```\s*$/, '')
    .trim();
}

function extractOptionsFromRaw(rawOptions: unknown): {
  options: { A: string; B: string; C: string; D: string };
  countError: string | null;
} {
  const empty = { A: '', B: '', C: '', D: '' };

  if (Array.isArray(rawOptions)) {
    const normalized = rawOptions.map((item) =>
      typeof item === 'string' || typeof item === 'number' ? String(item).trim() : ''
    );
    if (normalized.length !== 4) {
      return {
        options: {
          A: normalized[0] || '',
          B: normalized[1] || '',
          C: normalized[2] || '',
          D: normalized[3] || '',
        },
        countError: `Exactly 4 options (A, B, C, D) are required; found ${normalized.length}.`,
      };
    }
    return {
      options: {
        A: normalized[0],
        B: normalized[1],
        C: normalized[2],
        D: normalized[3],
      },
      countError: null,
    };
  }

  if (rawOptions && typeof rawOptions === 'object') {
    const obj = rawOptions as Record<string, unknown>;
    if ('A' in obj || 'a' in obj || 'B' in obj || 'b' in obj) {
      return {
        options: {
          A: String(obj.A ?? obj.a ?? '').trim(),
          B: String(obj.B ?? obj.b ?? '').trim(),
          C: String(obj.C ?? obj.c ?? '').trim(),
          D: String(obj.D ?? obj.d ?? '').trim(),
        },
        countError: null,
      };
    }
    if ('ক' in obj || 'খ' in obj || 'গ' in obj || 'ঘ' in obj) {
      return {
        options: {
          A: String(obj['ক'] ?? '').trim(),
          B: String(obj['খ'] ?? '').trim(),
          C: String(obj['গ'] ?? '').trim(),
          D: String(obj['ঘ'] ?? '').trim(),
        },
        countError: null,
      };
    }
    if ('0' in obj || 0 in obj) {
      return {
        options: {
          A: String(obj[0] ?? obj['0'] ?? '').trim(),
          B: String(obj[1] ?? obj['1'] ?? '').trim(),
          C: String(obj[2] ?? obj['2'] ?? '').trim(),
          D: String(obj[3] ?? obj['3'] ?? '').trim(),
        },
        countError: null,
      };
    }
    const values = Object.values(obj).map((v) => String(v ?? '').trim());
    return {
      options: {
        A: values[0] || '',
        B: values[1] || '',
        C: values[2] || '',
        D: values[3] || '',
      },
      countError:
        values.length !== 4
          ? `Exactly 4 options (A, B, C, D) are required; found ${values.length}.`
          : null,
    };
  }

  return {
    options: empty,
    countError: 'Options must be an object { A, B, C, D } or a 4-item array.',
  };
}

function parseCorrectAnswerLetter(
  rawValue: unknown,
  options: { A: string; B: string; C: string; D: string }
): { value: OmrSetCode | null; isInvalid: boolean; reason?: string } {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return { value: null, isInvalid: false };
  }

  if (typeof rawValue === 'number') {
    if (rawValue >= 0 && rawValue <= 3 && Number.isInteger(rawValue)) {
      return { value: OPTION_KEYS[rawValue], isInvalid: false };
    }
    return {
      value: null,
      isInvalid: true,
      reason: `Invalid numeric correctAnswer "${rawValue}". Expected A, B, C, D, 0..3, or null.`,
    };
  }

  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed || trimmed.toLowerCase() === 'null') {
      return { value: null, isInvalid: false };
    }
    const upper = trimmed.toUpperCase();
    if (upper === 'A' || upper === '0' || trimmed === 'ক') return { value: 'A', isInvalid: false };
    if (upper === 'B' || upper === '1' || trimmed === 'খ') return { value: 'B', isInvalid: false };
    if (upper === 'C' || upper === '2' || trimmed === 'গ') return { value: 'C', isInvalid: false };
    if (upper === 'D' || upper === '3' || trimmed === 'ঘ') return { value: 'D', isInvalid: false };

    const lower = trimmed.toLowerCase();
    for (const key of OPTION_KEYS) {
      if (options[key] && options[key].trim().toLowerCase() === lower) {
        return { value: key, isInvalid: false };
      }
    }

    return {
      value: null,
      isInvalid: true,
      reason: `Unrecognized correctAnswer "${trimmed}". Must be "A", "B", "C", "D", or null.`,
    };
  }

  return {
    value: null,
    isInvalid: true,
    reason: 'correctAnswer must be "A", "B", "C", "D", or null.',
  };
}

export function revalidatePreviewItems(
  draftItems: ConvertedQuestionPreviewItem[],
  existingDbQuestions: Pick<QuizQuestion, 'question' | 'externalQuestionId'>[] = []
): {
  items: ConvertedQuestionPreviewItem[];
  summary: QuestionJsonValidationSummary;
} {
  const seenIds = new Map<string, number>();
  const seenStems = new Map<string, number>();
  const dbStemSet = new Set(
    existingDbQuestions
      .map((q) => normalizeQuestionStemForDedup(q.question))
      .filter(Boolean)
  );
  const dbExternalIdSet = new Set(
    existingDbQuestions
      .map((q) => String(q.externalQuestionId || '').trim().toLowerCase())
      .filter(Boolean)
  );

  // First pass: register first occurrences for deterministic duplicate flagging
  const idCounts = new Map<string, number>();
  draftItems.forEach((item) => {
    const cleanId = String(item.externalId || '').trim().toLowerCase();
    if (cleanId) {
      idCounts.set(cleanId, (idCounts.get(cleanId) || 0) + 1);
    }
  });

  const validated: ConvertedQuestionPreviewItem[] = draftItems.map((item, idx) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const cleanQuestion = String(item.question || '').trim();
    const cleanId = String(item.externalId || '').trim();
    const lowerId = cleanId.toLowerCase();
    const normStem = normalizeQuestionStemForDedup(cleanQuestion);

    if (!cleanId) {
      errors.push('Question ID (id) is missing.');
    }

    if (!cleanQuestion) {
      errors.push('Question text is empty.');
    }

    const optValues = [
      String(item.options?.A || '').trim(),
      String(item.options?.B || '').trim(),
      String(item.options?.C || '').trim(),
      String(item.options?.D || '').trim(),
    ];
    const missingOpts = OPTION_KEYS.filter((_, i) => !optValues[i]);
    if (missingOpts.length > 0) {
      errors.push(`Missing option text for: ${missingOpts.join(', ')}.`);
    }

    // Preserve any structural error captured during initial parse (e.g. invalid correctAnswer literal)
    const invalidAnsErr = item.errors.find((e) => e.includes('correctAnswer'));
    if (invalidAnsErr && item.correctAnswer === null) {
      errors.push(invalidAnsErr);
    }

    let isDuplicateId = false;
    if (cleanId) {
      if (seenIds.has(lowerId)) {
        isDuplicateId = true;
        errors.push(`Duplicate question ID "${cleanId}" inside JSON.`);
      } else {
        seenIds.set(lowerId, idx);
        if (dbExternalIdSet.has(lowerId)) {
          warnings.push(`Question ID "${cleanId}" already exists in target library.`);
        }
      }
    }

    let isDuplicateQuestion = false;
    let duplicateSource: 'batch' | 'database' | null = null;
    if (normStem) {
      if (seenStems.has(normStem)) {
        isDuplicateQuestion = true;
        duplicateSource = 'batch';
        errors.push('Duplicate question text inside JSON payload.');
      } else {
        seenStems.set(normStem, idx);
        if (dbStemSet.has(normStem)) {
          isDuplicateQuestion = true;
          duplicateSource = 'database';
          warnings.push('Duplicate question text already exists in target Lecture/Chapter.');
        }
      }
    }

    const hasMissingAnswer = item.correctAnswer === null && !invalidAnsErr;
    if (hasMissingAnswer) {
      warnings.push('correctAnswer is null (unavailable from source). Set A/B/C/D or import as inactive draft.');
    }

    const normalizedOpts = {
      A: optValues[0],
      B: optValues[1],
      C: optValues[2],
      D: optValues[3],
    };
    const nonEmptyOpts = optValues.filter(Boolean).map((o) => o.toLowerCase());
    if (nonEmptyOpts.length === 4 && new Set(nonEmptyOpts).size < 4) {
      warnings.push('Two or more options look identical.');
    }

    let status: PreviewQuestionStatus = 'valid';
    if (errors.length > 0 && !isDuplicateId && !isDuplicateQuestion) {
      status = 'invalid';
    } else if (isDuplicateId || isDuplicateQuestion) {
      status = errors.some((e) => !e.toLowerCase().includes('duplicate')) ? 'invalid' : 'duplicate';
    } else if (hasMissingAnswer) {
      status = 'missing_answer';
    }

    return {
      ...item,
      externalId: cleanId,
      question: cleanQuestion,
      options: normalizedOpts,
      explanation: String(item.explanation || '').trim(),
      status,
      errors,
      warnings,
      isDuplicateId,
      isDuplicateQuestion,
      duplicateSource,
      selected: status === 'valid' ? item.selected : false,
    };
  });

  const summary: QuestionJsonValidationSummary = {
    total: validated.length,
    valid: validated.filter((q) => q.status === 'valid').length,
    invalid: validated.filter((q) => q.status === 'invalid').length,
    duplicate: validated.filter((q) => q.status === 'duplicate').length,
    missingAnswers: validated.filter((q) => q.status === 'missing_answer').length,
  };

  return { items: validated, summary };
}

export function parseAndValidateQuestionJson(
  rawJsonText: string,
  existingDbQuestions: Pick<QuizQuestion, 'question' | 'externalQuestionId'>[] = [],
  defaultSource: string = 'json_import'
): QuestionJsonParseResult {
  const cleaned = stripMarkdownJsonFences(rawJsonText);
  if (!cleaned) {
    return {
      syntaxError: 'JSON input is empty. Upload a .json file or paste converted JSON.',
      items: [],
      unreadableOrAmbiguous: [],
      summary: { total: 0, valid: 0, invalid: 0, duplicate: 0, missingAnswers: 0 },
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err: any) {
    return {
      syntaxError: `JSON syntax error: ${err?.message || 'Invalid JSON structure'}`,
      items: [],
      unreadableOrAmbiguous: [],
      summary: { total: 0, valid: 0, invalid: 0, duplicate: 0, missingAnswers: 0 },
    };
  }

  let rawList: unknown[] | null = null;
  const unreadableOrAmbiguous: UnreadableQuestionNote[] = [];

  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.questions)) rawList = obj.questions;
    else if (Array.isArray(obj.data)) rawList = obj.data;
    else if (Array.isArray(obj.mcqs)) rawList = obj.mcqs;
    else if (Array.isArray(obj.items)) rawList = obj.items;

    if (Array.isArray(obj.unreadableOrAmbiguous)) {
      obj.unreadableOrAmbiguous.forEach((note: any, idx: number) => {
        if (note && typeof note === 'object') {
          unreadableOrAmbiguous.push({
            reference: String(note.reference || note.id || `Item ${idx + 1}`).trim(),
            reason: String(note.reason || note.message || 'Marked unreadable by converter').trim(),
          });
        } else if (typeof note === 'string' && note.trim()) {
          unreadableOrAmbiguous.push({
            reference: `Item ${idx + 1}`,
            reason: note.trim(),
          });
        }
      });
    }
  }

  if (!rawList || rawList.length === 0) {
    return {
      syntaxError: 'No questions array found (expected { "questions": [...] } with at least 1 item).',
      items: [],
      unreadableOrAmbiguous,
      summary: { total: 0, valid: 0, invalid: 0, duplicate: 0, missingAnswers: 0 },
    };
  }

  const initialItems: ConvertedQuestionPreviewItem[] = rawList.map((rawItem, index) => {
    const rowNum = index + 1;
    const rowKey = `preview_${rowNum}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    if (!rawItem || typeof rawItem !== 'object') {
      return {
        rowKey,
        rawIndex: rowNum,
        externalId: `Q${String(rowNum).padStart(3, '0')}`,
        question: '',
        options: { A: '', B: '', C: '', D: '' },
        correctAnswer: null,
        explanation: '',
        source: defaultSource,
        status: 'invalid',
        errors: ['Question entry must be a JSON object.'],
        warnings: [],
        selected: false,
        isDuplicateId: false,
        isDuplicateQuestion: false,
      };
    }

    const obj = rawItem as Record<string, unknown>;
    const rawId = obj.id ?? obj.questionId ?? obj.question_id;
    const externalId =
      rawId !== undefined && rawId !== null && String(rawId).trim()
        ? String(rawId).trim()
        : `Q${String(rowNum).padStart(3, '0')}`;

    const qText = String(obj.question ?? obj.title ?? obj.prompt ?? '').trim();
    const { options, countError } = extractOptionsFromRaw(obj.options);
    const ansResult = parseCorrectAnswerLetter(
      obj.correctAnswer !== undefined ? obj.correctAnswer : (obj.answer ?? obj.correct),
      options
    );

    const errors: string[] = [];
    if (countError) errors.push(countError);
    if (ansResult.isInvalid && ansResult.reason) errors.push(ansResult.reason);

    const explanation = String(obj.explanation ?? obj.solution ?? obj.exp ?? '').trim();
    const source = String(obj.source || defaultSource).trim();

    return {
      rowKey,
      rawIndex: rowNum,
      externalId,
      question: qText,
      options,
      correctAnswer: ansResult.value,
      explanation,
      source,
      status: 'valid',
      errors,
      warnings: [],
      selected: true,
      isDuplicateId: false,
      isDuplicateQuestion: false,
    };
  });

  const revalidated = revalidatePreviewItems(initialItems, existingDbQuestions);

  return {
    syntaxError: null,
    items: revalidated.items,
    unreadableOrAmbiguous,
    summary: revalidated.summary,
  };
}

export function mapPreviewItemToQuizPayload(
  item: ConvertedQuestionPreviewItem,
  context: {
    courseId: string;
    subjectId: string;
    chapterId: string;
    lectureId?: string;
    createdBy?: string;
    source?: string;
    allowMissingAnswerAsDraft?: boolean;
  }
): Omit<QuizQuestion, 'id' | 'createdAt' | 'questionId'> {
  const answerIdx =
    item.correctAnswer === 'A'
      ? 0
      : item.correctAnswer === 'B'
      ? 1
      : item.correctAnswer === 'C'
      ? 2
      : item.correctAnswer === 'D'
      ? 3
      : null;

  const isMissingAnswer = answerIdx === null;
  const status: 'active' | 'inactive' = isMissingAnswer ? 'inactive' : 'active';

  return {
    externalQuestionId: item.externalId.trim(),
    courseId: context.courseId.trim(),
    subjectId: context.subjectId.trim(),
    chapterId: context.chapterId.trim(),
    lectureId: context.lectureId ? context.lectureId.trim() : '',
    question: item.question.trim(),
    options: [
      item.options.A.trim(),
      item.options.B.trim(),
      item.options.C.trim(),
      item.options.D.trim(),
    ],
    correctAnswer: answerIdx,
    answerMissing: isMissingAnswer,
    explanation: item.explanation.trim(),
    status,
    isActive: !isMissingAnswer,
    createdBy: context.createdBy || 'Admin JSON Import',
    source: item.source || context.source || 'json_import',
  };
}
