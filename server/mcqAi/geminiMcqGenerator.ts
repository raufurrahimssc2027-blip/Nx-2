import { GoogleGenAI, Type } from '@google/genai';
import {
  DEFAULT_AI_MODEL,
  SUPPORTED_FREE_GEMINI_MODELS,
} from '../../src/lib/aiModels';
import {
  clampAiMcqTargetCount,
  clampAutoMcqChapterGapTarget,
  normalizeMcqText,
  validateMcqQuestionCandidate,
  type ValidatedMcqCandidate,
} from '../../src/lib/centralMcqValidation';
import type { DownloadedDriveSlideResult } from './driveSlideService';
import {
  analyzeGeminiError,
  recordGeminiApiError,
  recordGeminiApiSuccess,
} from './geminiQuotaMonitor';

export class GeminiGenerationError extends Error {
  originalError: any;
  passNumber: number;
  savedBeforeError: number;
  isQuotaOrRateLimit: boolean;

  constructor(message: string, originalError: any, passNumber: number, savedBeforeError: number) {
    super(message);
    this.name = 'GeminiGenerationError';
    this.originalError = originalError;
    this.passNumber = passNumber;
    this.savedBeforeError = savedBeforeError;
    const analysis = analyzeGeminiError(originalError);
    this.isQuotaOrRateLimit = analysis.isQuotaOrRateLimit;
  }
}

export interface GeminiMcqGenerationInput {
  slideData: DownloadedDriveSlideResult;
  subjectName: string;
  chapterName: string;
  targetCount: number;
  jobId?: string;
  chapterId?: string;
  startPass?: number;
  allowPartialTarget?: boolean;
  board?: string;
  year?: string;
  importance?: string;
  existingQuestionStems?: string[];
  shouldStop?: () => Promise<boolean> | boolean;
  onBatchGenerated?: (
    batch: ValidatedMcqCandidate[],
    meta: { passNumber: number; modelUsed: string }
  ) => Promise<{ savedNow: number; duplicateNow: number; chapterReachedTarget: boolean }>;
  onPassProgress?: (progress: {
    passNumber: number;
    totalGeneratedSoFar: number;
    validCountSoFar: number;
  }) => Promise<void> | void;
}

export interface GeminiMcqGenerationResult {
  candidates: ValidatedMcqCandidate[];
  rawGeneratedCount: number;
  rejectedCount: number;
  warnings: string[];
  modelUsed: string;
  contentExhausted: boolean;
  stoppedAtChapterTarget?: boolean;
}

export const PASS_BATCH_SIZE = 15;
export const MAX_GENERATION_PASSES = 8;

function getGeminiApiKey(): string {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.length < 10) {
    throw new Error(
      'GEMINI_API_KEY is missing or invalid on the server. Configure GEMINI_API_KEY in Settings > Secrets before running AI MCQ generation.'
    );
  }
  return apiKey;
}

function buildGenerationPrompt(params: {
  subjectName: string;
  chapterName: string;
  passNumber: number;
  passTargetCount: number;
  remainingNeeded: number;
  excludedStems: string[];
}): string {
  const exclusionSnippet =
    params.excludedStems.length > 0
      ? `\nEXCLUSION LIST — DO NOT repeat, paraphrase, or ask about the same exact fact/problem as ANY of these already covered questions:\n${params.excludedStems
          .slice(-80)
          .map((q, idx) => `${idx + 1}. ${q.slice(0, 140)}`)
          .join('\n')}\n`
      : '';

  return `You are a senior academic examiner creating curriculum-grade MCQs for Bangladeshi HSC/SSC/Admission students.
Analyze EVERY page, diagram, formula, table, reaction, chart, note, and bullet point in the attached lecture slide/document (${params.subjectName} — ${params.chapterName}).

TASK (Generation Pass #${params.passNumber}):
Generate up to ${params.passTargetCount} distinct, high-quality Multiple Choice Questions (MCQs) in Bengali (বাংলা, preserving standard scientific symbols/equations/units where shown in the source) strictly grounded ONLY in the factual content inside the attached document.

MANDATORY STRICT ACCURACY & GROUNDING RULES:
1. STRICT SOURCE GROUNDING (NO HALLUCINATION):
   - Every question, option, correct answer, and explanation MUST come strictly from facts, formulas, diagrams, tables, or examples explicitly present in the attached slide/document.
   - Do NOT invent external textbook trivia or unstated facts just to reach ${params.remainingNeeded} questions.
   - If the attached document genuinely contains insufficient unique concepts to create ${params.passTargetCount} distinct non-overlapping questions, generate ONLY the maximum well-supported unique questions (even 0 if everything in the file is already covered by the Exclusion List) and set "contentSufficient": false with an honest explanation in "sufficiencyNote".

2. COGNITIVE DIVERSITY ACROSS PASSES:
   Cover varied question styles from different sections/pages of the slide:
   - Direct factual & definition recall (তথ্য ও সংজ্ঞাভিত্তিক)
   - Conceptual reasoning ("কেন ঘটে", "কোনটি সঠিক সম্পর্ক", নীতি/সূত্রের ব্যাখ্যা)
   - Formula application & numerical calculations based on numbers/equations in the slide
   - Analytical inference, comparison, and diagram/graph/table interpretation
   - Exam-style tricky distractors (all 4 options plausible & mutually exclusive)

3. ABSOLUTE BAN ON ADMINISTRATIVE / METADATA QUESTIONS:
   - NEVER ask about the course name, subject name, chapter name, lecture title, teacher name, file name, slide number, or page number.

4. STRICT OUTPUT FORMAT FOR EACH QUESTION:
   - "question": Clear academic question in Bengali.
   - "options": Array of EXACTLY 4 distinct non-empty strings. Never put "সবগুলো" or empty text unless directly part of a real academic option; avoid duplicate options.
   - "correctAnswer": Integer index 0, 1, 2, or 3 matching the single correct option.
   - "explanation": Clear, educational step-by-step explanation in Bengali grounded in the slide content (never empty).
${exclusionSnippet}`;
}

export async function generateMcqsFromSlideWithGemini(
  input: GeminiMcqGenerationInput
): Promise<GeminiMcqGenerationResult> {
  const apiKey = getGeminiApiKey();
  const targetCount = input.allowPartialTarget
    ? clampAutoMcqChapterGapTarget(input.targetCount)
    : clampAiMcqTargetCount(input.targetCount);

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const candidateModels = SUPPORTED_FREE_GEMINI_MODELS.map((m) => m.id);
  if (candidateModels.length === 0) {
    candidateModels.push(DEFAULT_AI_MODEL);
  }

  const uniqueCandidates: ValidatedMcqCandidate[] = [];
  const seenNormalizedStems = new Set<string>(
    (input.existingQuestionStems || []).map((s) => normalizeMcqText(s)).filter(Boolean)
  );
  const exclusionList: string[] = [...(input.existingQuestionStems || [])];
  const warnings: string[] = [];

  let rawGeneratedCount = 0;
  let rejectedCount = 0;
  let modelUsed = candidateModels[0];
  let contentExhausted = false;
  let stoppedAtChapterTarget = false;

  const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const startPass = Math.max(1, Math.min(MAX_GENERATION_PASSES, Number(input.startPass) || 1));

  for (let pass = startPass; pass <= MAX_GENERATION_PASSES; pass++) {
    if (input.shouldStop && (await input.shouldStop())) {
      stoppedAtChapterTarget = true;
      break;
    }

    const remaining = targetCount - uniqueCandidates.length;
    if (remaining <= 0) break;

    const passTarget = Math.max(1, Math.min(PASS_BATCH_SIZE, remaining));
    const promptText = buildGenerationPrompt({
      subjectName: input.subjectName,
      chapterName: input.chapterName,
      passNumber: pass,
      passTargetCount: passTarget,
      remainingNeeded: remaining,
      excludedStems: exclusionList,
    });

    const contentParts: any[] = input.slideData.textContent
      ? [
          {
            text: `SOURCE LECTURE DOCUMENT TEXT (${input.slideData.fileName}):\n\n${input.slideData.textContent.slice(
              0,
              180000
            )}\n\n---\n${promptText}`,
          },
        ]
      : [
          {
            inlineData: {
              mimeType: input.slideData.mimeType,
              data: input.slideData.base64,
            },
          },
          { text: promptText },
        ];

    let response: any = null;
    let passError: any = null;

    for (const modelName of candidateModels) {
      let retries = 0;
      const maxRetries = 2;
      while (retries <= maxRetries) {
        try {
          response = await ai.models.generateContent({
            model: modelName,
            contents: contentParts,
            config: {
              temperature: 0.4,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  contentSufficient: {
                    type: Type.BOOLEAN,
                    description:
                      'False if the slide material has been exhausted and cannot yield more unique non-repetitive MCQs.',
                  },
                  sufficiencyNote: {
                    type: Type.STRING,
                    description: 'Brief note in Bengali or English explaining content coverage or limitations.',
                  },
                  questions: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        question: { type: Type.STRING },
                        options: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        correctAnswer: { type: Type.INTEGER },
                        explanation: { type: Type.STRING },
                      },
                      required: ['question', 'options', 'correctAnswer', 'explanation'],
                    },
                  },
                },
                required: ['contentSufficient', 'questions'],
              },
            },
          });

          if (response?.text) {
            modelUsed = modelName;
            await recordGeminiApiSuccess(Math.min(1200, Math.round(promptText.length / 4) + 400));
            break;
          }
          break;
        } catch (err: any) {
          passError = err;
          const status = err?.status || err?.response?.status;
          if (status === 429) {
            // Rate/quota limit on this model: switch to next candidate model cleanly
            break;
          }
          if ((status === 503 || status === 500) && retries < maxRetries) {
            retries++;
            await delay(1200 * retries);
            continue;
          }
          break;
        }
      }
      if (response?.text) break;
    }

    if (!response?.text) {
      const errMsg = passError?.message || 'Gemini failed to return a response for this generation pass.';
      const originalErr = passError || new Error(errMsg);
      await recordGeminiApiError(originalErr, {
        jobId: input.jobId,
        chapterId: input.chapterId,
        model: modelUsed,
      }).catch(() => {});

      if (uniqueCandidates.length > 0 && !analyzeGeminiError(originalErr).isQuotaOrRateLimit) {
        warnings.push(`Generation stopped after pass #${pass}: ${errMsg}`);
        break;
      }
      throw new GeminiGenerationError(errMsg, originalErr, pass, uniqueCandidates.length);
    }

    let parsedPayload: any = null;
    try {
      parsedPayload = JSON.parse(response.text);
    } catch {
      const match = response.text.match(/\{[\s\S]*\}/);
      if (match) {
        try {
          parsedPayload = JSON.parse(match[0]);
        } catch {
          parsedPayload = null;
        }
      }
    }

    const rawList: any[] = Array.isArray(parsedPayload)
      ? parsedPayload
      : Array.isArray(parsedPayload?.questions)
      ? parsedPayload.questions
      : [];

    if (parsedPayload && parsedPayload.contentSufficient === false) {
      contentExhausted = true;
      if (parsedPayload.sufficiencyNote) {
        warnings.push(String(parsedPayload.sufficiencyNote).trim());
      }
    }

    let addedThisPass = 0;
    const passBatch: ValidatedMcqCandidate[] = [];
    rawGeneratedCount += rawList.length;

    for (const rawItem of rawList) {
      if (uniqueCandidates.length >= targetCount) break;

      const check = validateMcqQuestionCandidate(rawItem, {
        exactOptionsCount: 4,
        allowDefaultExplanation: false,
        rejectMetadataQuestions: true,
      });

      if (!check.valid || !check.sanitized) {
        rejectedCount++;
        continue;
      }

      const normStem = normalizeMcqText(check.sanitized.question);
      if (!normStem || seenNormalizedStems.has(normStem)) {
        continue;
      }

      seenNormalizedStems.add(normStem);
      exclusionList.push(check.sanitized.question);
      const itemWithMeta: ValidatedMcqCandidate = {
        ...check.sanitized,
        board: input.board || check.sanitized.board,
        year: input.year || check.sanitized.year,
        importance: input.importance || check.sanitized.importance,
      };
      uniqueCandidates.push(itemWithMeta);
      passBatch.push(itemWithMeta);
      addedThisPass++;
    }

    if (passBatch.length > 0 && input.onBatchGenerated) {
      const batchOutcome = await input.onBatchGenerated(passBatch, {
        passNumber: pass,
        modelUsed,
      });
      if (batchOutcome?.chapterReachedTarget) {
        stoppedAtChapterTarget = true;
      }
    }

    if (input.onPassProgress) {
      await input.onPassProgress({
        passNumber: pass,
        totalGeneratedSoFar: rawGeneratedCount,
        validCountSoFar: uniqueCandidates.length,
      });
    }

    if (stoppedAtChapterTarget) break;
    if (uniqueCandidates.length >= targetCount) break;
    if (contentExhausted || addedThisPass === 0) {
      contentExhausted = true;
      if (addedThisPass === 0 && warnings.length === 0) {
        warnings.push(
          `স্লাইডের বিষয়বস্তু থেকে আর নতুন ইউনিক প্রশ্ন পাওয়া যায়নি (${uniqueCandidates.length}টি তৈরি হয়েছে, লক্ষ্য ছিল ${targetCount}টি)।`
        );
      }
      break;
    }
  }

  return {
    candidates: uniqueCandidates.slice(0, targetCount),
    rawGeneratedCount,
    rejectedCount,
    warnings,
    modelUsed,
    contentExhausted,
    stoppedAtChapterTarget,
  };
}
