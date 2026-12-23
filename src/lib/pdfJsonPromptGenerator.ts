import type { McqChapter, McqSubject } from '../types';

export interface PdfPromptGeneratorOptions {
  strictExamFocus?: 'mixed' | 'hsc_ssc_board' | 'admission_conceptual';
}

export interface GeneratedPdfPromptResult {
  prompt: string;
  subjectId: string;
  subjectName: string;
  chapterCount: number;
  chaptersIncluded: Array<{ id: string; name: string }>;
  exampleJson: string;
  schemaReference: string;
  characterCount: number;
  lineCount: number;
  generatedAt: string;
  catalogSignature: string;
}

export const REQUIRED_COMPLETE_SUBJECT_JSON_DIRECTIVE =
  "Generate ONE complete Subject-wise JSON file containing ALL extractable MCQs from the uploaded PDF. Use exactly the Nexora JSON schema provided below. Do not create chapter-wise files or multiple batches. Every question must have the actual supplied subjectId and the correct existing chapterId. Do not limit the number of questions artificially. The final JSON must be directly compatible with Nexora's existing JSON Import system.";

export const MANDATORY_PDF_TO_JSON_OUTPUT_RULES = `Read EVERY SINGLE PAGE of the uploaded PDF carefully from start to finish before generating output.
Do not skip middle pages, appendix MCQs, or dense tables.
Do not summarize questions or stop after sample questions.
Do not artificially limit the count (if the PDF has 500 or 1,000+ valid MCQs, extract ALL of them).
Do not create chapter-wise files and do not split output into Batch 1 / Batch 2 / Batch 3.
Generate ONE COMPLETE Subject-wise JSON file containing ALL extractable MCQs using the exact supplied globalSubjectId (subjectId) and exact existing globalChapterId (chapterId) from the Complete Chapter Library above.
Double-check every correctAnswer index (0-based integer 0..3) and every explanation before outputting.
If your AI platform has file-creation capability, output ONE downloadable .json file directly. Otherwise output ONE single valid \`\`\`json ... \`\`\` file block ready to save as a .json file and import straight into Nexora Central MCQ Bank.`;

export function computeSubjectCatalogSignature(
  subject: McqSubject | null | undefined,
  chapters: McqChapter[]
): string {
  if (!subject) return 'none';
  const sorted = [...chapters]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((c) => `${c.id}::${c.name}`)
    .join('|');
  return `${subject.id}::${subject.name}::[${sorted}]`;
}

export function buildNexoraMcqSchemaReference(): string {
  return `{
  "questions": [
    {
      "globalSubjectId": "string (REQUIRED — exact Subject ID supplied in Selected Subject Context)",
      "subjectName": "string (REQUIRED — exact Subject Name supplied in Selected Subject Context)",
      "globalChapterId": "string (REQUIRED — exact existing Chapter ID from Complete Chapter Library)",
      "chapterName": "string (REQUIRED — exact existing Chapter Name from Complete Chapter Library)",
      "question": "string (REQUIRED — minimum 4 characters, clean self-contained MCQ stem)",
      "options": [
        "string (REQUIRED — Option 0 / ক / A)",
        "string (REQUIRED — Option 1 / খ / B)",
        "string (REQUIRED — Option 2 / গ / C)",
        "string (REQUIRED — Option 3 / ঘ / D)"
      ],
      "correctAnswer": "number (REQUIRED — 0-based integer index: 0 | 1 | 2 | 3)",
      "explanation": "string (REQUIRED — clear, verified academic explanation in Bengali)",
      "board": "string (OPTIONAL — e.g. 'Dhaka', 'Rajshahi', or '' if not stated in PDF)",
      "year": "string (OPTIONAL — 4-digit year e.g. '2024', or '' if not stated in PDF)",
      "importance": "string (OPTIONAL — strictly one of 'High' | 'Medium' | 'Low')",
      "source": "string (OPTIONAL — set to 'pdf_ai_json_import')"
    }
  ]
}`;
}

export function buildNexoraMcqJsonExample(
  subject: McqSubject,
  chapters: McqChapter[]
): string {
  const firstChapter = chapters[0] ?? {
    id: '<EXACT_CHAPTER_ID_FROM_LIST>',
    name: '<EXACT_CHAPTER_NAME_FROM_LIST>',
    subjectId: subject.id,
    normalizedName: '',
    createdAt: '',
    updatedAt: '',
  };

  const secondChapter = chapters[1] ?? firstChapter;

  const examplePayload = {
    questions: [
      {
        globalSubjectId: subject.id,
        subjectName: subject.name,
        globalChapterId: firstChapter.id,
        chapterName: firstChapter.name,
        question: 'নিচের কোনটি ভেক্টর রাশির উদাহরণ নয়?',
        options: ['বেগ', 'সরণ', 'কাজ', 'ত্বরণ'],
        correctAnswer: 2,
        explanation:
          'বেগ, সরণ ও ত্বরণের মান ও দিক উভয়ই থাকায় এগুলো ভেক্টর রাশি; কিন্তু কাজ (Work = F·s·cosθ) দুটি ভেক্টরের স্কেলার গুণফল হওয়ায় এটি একটি স্কেলার রাশি।',
        board: 'Dhaka',
        year: '2024',
        importance: 'High',
        source: 'pdf_ai_json_import',
      },
      {
        globalSubjectId: subject.id,
        subjectName: subject.name,
        globalChapterId: secondChapter.id,
        chapterName: secondChapter.name,
        question: 'SI পদ্ধতিতে ক্ষমতার (Power) একক কোনটি?',
        options: ['জুল (J)', 'নিউটন (N)', 'ওয়াট (W)', 'প্যাসকেল (Pa)'],
        correctAnswer: 2,
        explanation:
          'একক সময়ে কৃতকাজের পরিমাণকে ক্ষমতা বলে (P = W/t)। এর SI একক জুল/সেকেন্ড বা ওয়াট (W)।',
        board: '',
        year: '',
        importance: 'Medium',
        source: 'pdf_ai_json_import',
      },
    ],
  };

  return JSON.stringify(examplePayload, null, 2);
}

export function generatePdfToJsonPrompt(params: {
  subject: McqSubject;
  chapters: McqChapter[];
  options?: PdfPromptGeneratorOptions;
}): GeneratedPdfPromptResult {
  const { subject, chapters, options } = params;
  const examFocus = options?.strictExamFocus ?? 'mixed';

  if (!subject || !subject.id || !subject.name) {
    throw new Error('A valid Global Subject with real Firestore ID and Name is required.');
  }

  const orderedChapters = [...chapters];
  const chapterListText =
    orderedChapters.length > 0
      ? orderedChapters
          .map(
            (chap, idx) =>
              `${idx + 1}. Chapter Name: "${chap.name}" | chapterId (globalChapterId): "${chap.id}"`
          )
          .join('\n')
      : '(NO CHAPTERS FOUND IN FIRESTORE FOR THIS SUBJECT — DO NOT INVENT CHAPTER IDS)';

  const schemaReference = buildNexoraMcqSchemaReference();
  const exampleJson = buildNexoraMcqJsonExample(subject, orderedChapters);

  const examFocusInstruction =
    examFocus === 'hsc_ssc_board'
      ? 'Prioritize accurate extraction of Board/Test exam metadata (board name & year) whenever explicitly printed beside a question.'
      : examFocus === 'admission_conceptual'
      ? 'Pay special attention to multi-step conceptual/mathematical calculations, units, edge cases, and trick distractors common in Admission/Competitive MCQs.'
      : 'Handle Board, College/School Test, Admission, and Textbook conceptual MCQs with equal rigor and verification.';

  const prompt = `# NEXORA CENTRAL MCQ BANK — COMPLETE SUBJECT-WISE PDF-TO-JSON EXTRACTION PROMPT

## 1. MANDATORY CORE INSTRUCTION
${REQUIRED_COMPLETE_SUBJECT_JSON_DIRECTIVE}

You are an expert Academic Subject Matter Expert (SME), Curriculum Classifier, and Precision Data Extraction Engineer for **Nexora Education LMS**.
Read **every single page** of the PDF file I attach alongside this prompt, extract **every valid Multiple Choice Question (MCQ)** across the entire document (even if there are 500, 1,000, or more MCQs), fix OCR/encoding glitches cleanly without altering academic meaning, verify the true correct answer independently, write a clear Bengali explanation, assign the exact Nexora Global Chapter ID, and output **ONE complete Subject-wise JSON file** plus a separate Review Report outside the JSON block.

${examFocusInstruction}

---

## 2. SELECTED SUBJECT CONTEXT (DO NOT ALTER)
All MCQs extracted from the attached PDF belong strictly to the following Global Subject in Nexora Firestore:
- **Subject Name (\`subjectName\`)**: \`${subject.name}\`
- **Global Subject ID (\`globalSubjectId\` / \`subjectId\`)**: \`${subject.id}\`
- **Total Available Chapters in Subject**: \`${orderedChapters.length}\`

Copy \`globalSubjectId\` (\`${subject.id}\`) and \`subjectName\` (\`${subject.name}\`) **character-for-character** into every MCQ object. Never translate, shorten, rename, or modify these values.

---

## 3. COMPLETE CHAPTER LIBRARY (ALL ${orderedChapters.length} CHAPTERS — ZERO TRUNCATION)
Below is the complete, authoritative list of chapters belonging to **${subject.name}** retrieved directly from Nexora Firestore. You MUST classify every question strictly into ONE chapter from this exact list:

${chapterListText}

---

## 4. STRICT CHAPTER CLASSIFICATION RULE (NO GUESSING, NO FAKE IDS)
For every MCQ found in the PDF:
1. Analyze the core academic concept, formula, law, reaction, grammar rule, or syllabus topic tested by the question stem.
2. Match the question to the single most accurate chapter from Section 3 above.
3. Copy BOTH \`globalChapterId\` and \`chapterName\` **verbatim** from Section 3 into the JSON object.
4. **NEVER** invent new chapter names, fake IDs, or modified IDs.
5. **NEVER** normalize, re-number, translate, or abbreviate any \`chapterId\` or \`chapterName\`.
6. If a question spans multiple chapters, assign it to the **primary concept chapter** tested.
7. If you are genuinely uncertain which chapter a question belongs to (or the question clearly belongs to a different subject not listed above), **DO NOT guess or force it into a wrong chapter** — exclude it from the JSON array and list it in the separate **Review & Excluded Questions Report** (Section 16) with page number and candidate chapters from Section 3.

---

## 5. VERBATIM EXTRACTION & OCR CLEANUP RULES
1. Preserve the exact academic meaning, numerical values, units, conditions, and logical phrasing of both \`question\` and all \`options\`.
2. Clean PDF/OCR glitches safely:
   - Repair broken Bengali Unicode/conjuncts (যুক্তবর্ণ), stray mid-sentence line breaks, extra whitespace, or obvious Bijoy-to-Unicode artifacts.
   - Remove page headers, footers, watermarks, URLs, ads, page numbers, and leading question/option labels (e.g., remove \`1.\`, \`প্রশ্ন-৫:\`, \`(ক)\`, \`A)\` prefixes from \`question\` and \`options\`).
   - Store **only clean option text** inside \`options\` (do NOT keep \`ক)\`, \`খ)\`, \`A.\`, \`B.\` prefixes inside option strings).
3. Keep all 4 options distinct and accurate. Never alter numeric digits, constants, or signs in distractors.

---

## 6. MATH, PHYSICS, CHEMISTRY & SCIENTIFIC NOTATION PRESERVATION
1. Strictly preserve mathematical formulas, scientific constants, SI units, Greek symbols (\`α, β, γ, δ, θ, λ, μ, π, ρ, σ, ω, Ω, Δ\`), powers/exponents, subscripts, and superscripts cleanly using readable Unicode (e.g., \`H₂O\`, \`CO₂\`, \`SO₄²⁻\`, \`x² + y² = r²\`, \`10⁻³\`, \`m s⁻²\`, \`9.8 m/s²\`, \`6.022 × 10²³\`, \`→\`, \`⇌\`, \`≤\`, \`≥\`, \`≠\`).
2. Never drop negative signs, fractional exponents, logarithms, trigonometric functions, limits, vectors, or chemical coefficients.
3. Keep units intact in both \`question\` and \`options\` (e.g., \`10 N\`, \`50 kg\`, \`220 V\`, \`5 mol/L\`).

---

## 7. INCOMPLETE OR UNREADABLE QUESTION HANDLING (ANTI-HALLUCINATION)
1. **NEVER** hallucinate, guess, or invent missing question text or missing options when OCR is clipped, corrupted, or blurry.
2. If a question has fewer than 4 distinct readable options, or critical numbers/symbols are missing/garbled, **DO NOT** put it in the JSON.
3. Log every skipped/incomplete item in Section 16 (Review Report) stating PDF page number, short question snippet, and exact reason.

---

## 8. ANSWER VERIFICATION RULES (HIGHEST PRIORITY)
1. **Independently solve and verify every single MCQ** from first principles using rigorous subject knowledge before setting \`correctAnswer\`.
2. Even if the PDF has a printed answer key or ticked/bold option, **verify whether the printed key is actually correct** — PDF answer keys frequently contain printing mistakes!
   - If the PDF key is wrong and the true academic answer is unambiguous among the 4 options: use the **verified true answer** in \`correctAnswer\`, prove it cleanly in \`explanation\`, and note the PDF discrepancy in the Review Report.
   - If a question has zero correct options, multiple equally valid answers without a "Both/All" choice, or depends on a missing figure: **exclude it from JSON** and log it in Section 16.
3. **0-BASED INTEGER INDEX RULE FOR \`correctAnswer\`**:
   - \`0\` = 1st option (\`options[0]\` / ক / A)
   - \`1\` = 2nd option (\`options[1]\` / খ / B)
   - \`2\` = 3rd option (\`options[2]\` / গ / C)
   - \`3\` = 4th option (\`options[3]\` / ঘ / D)
   - Must be an integer \`0..3\`. **NEVER** output letters (\`"A"\`, \`"C"\`, \`"ক"\`) or 1-based \`4\`.

---

## 9. EXPLANATION GENERATION RULES
1. Every question MUST contain a non-empty, accurate \`explanation\` string written in clear, concise **Bengali** (keep standard English/scientific terms or formulas in parentheses where helpful for HSC/SSC students).
2. Show the actual formula, calculation step, chemical reaction, grammar rule, or factual reasoning proving why the chosen option is right.
3. Never write filler explanations such as \`"সঠিক উত্তর ক"\` or \`"ব্যাখ্যা নেই"\`.

---

## 10. EXACT NEXORA JSON SCHEMA (SINGLE COMPLETE SUBJECT FILE)
Your single output JSON file MUST follow this exact Nexora Central MCQ Bank schema:

\`\`\`json
${schemaReference}
\`\`\`

### Complete Realistic Example (Using Your Real Subject & Chapter IDs):
\`\`\`json
${exampleJson}
\`\`\`

---

## 11. STRICT VALID JSON SYNTAX RULES
Your JSON file MUST pass \`JSON.parse()\` and Nexora's validator with **zero manual edits**:
1. Double quotes \`"\` only for all keys and string values. Never use single quotes.
2. Properly escape internal double quotes (\`\\"\`), backslashes (\`\\\\\`), and line breaks (\`\\n\`) inside strings.
3. No trailing commas after the last property or array item.
4. No JavaScript comments (\`//\`, \`/* */\`), no \`NaN\`, no \`undefined\`.
5. Every \`options\` array MUST contain **exactly 4 non-empty, distinct strings**.
6. \`correctAnswer\` MUST be an integer \`0 | 1 | 2 | 3\`.
7. Every question object MUST include exact \`globalSubjectId\`, \`subjectName\`, \`globalChapterId\`, \`chapterName\`, \`question\`, \`options\` (4 items), \`correctAnswer\`, and \`explanation\`.

---

## 12. PDF DUPLICATE DETECTION RULES (EXTERNAL AI SCOPE)
Nexora will automatically check duplicates against Nexora's live Central MCQ Bank during JSON import using normalized text hashes.
Inside the PDF itself:
1. Do not repeat the same MCQ if it appears identically multiple times across different sections/years of the PDF.
2. Keep one clean, verified entry preserving the most informative board/year metadata when exact duplicates exist inside the PDF.

---

## 13. METADATA EXTRACTION RULES
Include optional metadata accurately ONLY when evidenced in the PDF:
- \`board\`: Exact Board or Institution name ONLY if printed beside the question (e.g., \`"Dhaka"\`, \`"Rajshahi"\`, \`"Chattogram"\`, \`"Cumilla"\`, \`"Sylhet"\`, \`"Jashore"\`, \`"Dinajpur"\`, \`"Barishal"\`, \`"Mymensingh"\`, \`"BUET"\`, \`"DU"\`). Set \`""\` or omit if not printed — **never invent**.
- \`year\`: 4-digit year string (e.g., \`"2024"\`, \`"2023"\`) ONLY if explicitly printed in the PDF. Otherwise \`""\` or omit.
- \`importance\`: Strictly one of \`"High"\`, \`"Medium"\`, or \`"Low"\`.
- \`source\`: Set to \`"pdf_ai_json_import"\`.

---

## 14. VISUAL, DIAGRAM, TABLE & STEM PASSAGE (উদ্দীপক) HANDLING
1. **Diagrams / Circuits / Graphs**: If an MCQ requires a visual figure, graph, circuit, or chemical structure that is NOT fully readable as text from the PDF, **DO NOT guess**. Exclude it from JSON and log it in Section 16 with its page number.
2. **উদ্দীপক / Shared Stems / Text Tables**: If multiple MCQs share a stem/উদ্দীপক or table, embed the necessary উদ্দীপক/table data concisely inside each dependent \`question\` so every MCQ is completely self-contained when served to students.

---

## 15. COMPLETE SINGLE-FILE OUTPUT & TRANSPARENCY POLICY
1. **Generate ONE complete Subject-wise JSON file** containing ALL extractable MCQs from Page 1 through the final page of the uploaded PDF.
2. **Do NOT split into multiple batches** (no Batch 1 / Batch 2 / Batch 3) and **do NOT split into separate chapter files**.
3. **Do NOT stop early or impose an arbitrary count limit** (e.g. 50 or 100 questions). Extract every valid MCQ in the PDF (500, 1,000+ if present).
4. If your AI platform allows creating downloadable files, create **one downloadable \`.json\` file** matching the exact schema above; otherwise print **one complete valid \`\`\`json ... \`\`\` block**.
5. **Strict Output-Limitation Honesty**: If your AI platform's hard response token limit prevents outputting the full PDF in a single turn, **NEVER silently skip pages, NEVER omit chapters, and NEVER claim the output is complete**. Always explicitly warn the Admin about exact platform output-limit truncation and report the exact page range covered vs remaining.

---

## 16. REVIEW & EXCLUDED QUESTIONS REPORT (OUTSIDE THE JSON FILE)
Separately below/after the complete JSON file (NEVER inside the JSON file), provide \`## Review & Excluded Questions Report\`:
1. **Extraction Completeness Report**: Total PDF pages read (e.g., Pages 1–N), Total MCQs detected, Total valid MCQs included in the JSON file, Total excluded items, and explicit confirmation of whether 100% of pages were covered without output-limit truncation.
2. **OCR / Incomplete / Diagram-Dependent Exclusions**: Page number + short stem + exact reason.
3. **Answer Key Corrections / Ambiguous Questions**: Any printed PDF key errors corrected, or unsolvable/ambiguous items excluded.
4. **Uncertain Chapter Items**: Any question whose chapter was unclear (not forced into a wrong chapter), with top candidate chapters from Section 3.

---

## SPECIAL MANDATORY RULES SUMMARY
${MANDATORY_PDF_TO_JSON_OUTPUT_RULES}

Now read the ENTIRE attached PDF from Page 1 to the final page and output ONE complete, valid, directly importable Subject-wise Nexora JSON file.`;

  return {
    prompt,
    subjectId: subject.id,
    subjectName: subject.name,
    chapterCount: orderedChapters.length,
    chaptersIncluded: orderedChapters.map((c) => ({ id: c.id, name: c.name })),
    exampleJson,
    schemaReference,
    characterCount: prompt.length,
    lineCount: prompt.split('\n').length,
    generatedAt: new Date().toISOString(),
    catalogSignature: computeSubjectCatalogSignature(subject, orderedChapters),
  };
}
