import { GoogleGenAI } from '@google/genai';
import { PasswordException, PDFParse } from 'pdf-parse';
import { type McqQuestionDoc, type PdfImportedQuestion, type PdfImportPreviewResponse, SCHEMA_LIMITS } from '../src/types/cyberxcape.ts';

export class PdfImportError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'PdfImportError';
    this.status = status;
  }
}

export interface PdfExtractOptions {
  geminiApiKey?: string;
  geminiModel?: string;
  aiClient?: {
    interactions: {
      create(params: Record<string, unknown>): Promise<{
        outputs?: Array<{ type?: string; text?: string }>;
      }>;
    };
  };
  parsePdfBuffer?: (buffer: Buffer) => Promise<string>;
}

/** Strips ASCII/C1 control characters (keeping newline, carriage return, tab). */
export function stripControlChars(input: string): string {
  // eslint-disable-next-line no-control-regex
  return String(input || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '');
}

export function isPdfMagicBytes(buffer: Buffer): boolean {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  const head = buffer.subarray(0, 16).toString('latin1').replace(/^\s+/, '');
  return head.startsWith('%PDF-');
}

function normalizePromptKey(prompt: string): string {
  return stripControlChars(prompt).trim().replace(/\s+/g, ' ').toLowerCase();
}

function letterToIndex(letter: string, optionCount: number): number | null {
  const clean = letter.trim().toUpperCase();
  if (!/^[A-F]$/.test(clean)) return null;
  const idx = clean.charCodeAt(0) - 65;
  return idx >= 0 && idx < optionCount ? idx : null;
}

function parseAnswerKeyMap(text: string): Map<number, string> {
  const map = new Map<number, string>();
  const keyHeaderMatch = text.match(/(?:^|\n)\s*(?:answer\s*key|answers|solutions)\s*:?\s*\n?([\s\S]+)$/i);
  const section = keyHeaderMatch ? keyHeaderMatch[1] : '';
  if (!section) return map;

  const pairRe = /(?:^|[\s,;|])(?:Q\s*)?(\d{1,3})\s*(?:[-:.)\]\s]+)\s*\(?([A-Fa-f])\)?(?=$|[\s,;|.])/g;
  let m: RegExpExecArray | null;
  while ((m = pairRe.exec(section)) !== null) {
    const qNum = Number(m[1]);
    if (Number.isInteger(qNum) && qNum > 0) {
      map.set(qNum, m[2].toUpperCase());
    }
  }
  return map;
}

function splitInlineOptions(line: string): Array<{ letter: string; text: string }> | null {
  // Detect multiple options on one line like: "A) foo   B) bar   C) baz   D) qux"
  const inlineRe = /(?:^|\s)\(?([A-Fa-f])[\).:]\s+/g;
  const matches: Array<{ letter: string; idx: number; contentStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = inlineRe.exec(line)) !== null) {
    const full = m[0];
    const leadOffset = full.startsWith(' ') || full.startsWith('\t') ? 1 : 0;
    matches.push({
      letter: m[1].toUpperCase(),
      idx: m.index + leadOffset,
      contentStart: m.index + full.length,
    });
  }
  if (matches.length < 2) return null;
  // Verify letters start at A and ascend sequentially (avoid false matches inside prose)
  if (matches[0].letter !== 'A') return null;
  for (let i = 1; i < matches.length; i += 1) {
    if (matches[i].letter.charCodeAt(0) !== matches[i - 1].letter.charCodeAt(0) + 1) {
      return null;
    }
  }
  return matches.map((entry, i) => {
    const end = i + 1 < matches.length ? matches[i + 1].idx : line.length;
    return {
      letter: entry.letter,
      text: line.slice(entry.contentStart, end).trim(),
    };
  });
}

/**
 * Rule-based parser for common MCQ PDF layouts:
 * - Question numbering: "1.", "1)", "Q1)", "Q1.", "Question 1:"
 * - Options: "A)", "(a)", "a.", "A.", inline or multiline
 * - Inline answers: "Answer: B", "Ans - b", "Correct: (C)"
 * - Trailing answer key section: "1-B, 2-D, ..."
 */
export function parseQuizText(rawText: string): PdfImportedQuestion[] {
  const cleanedText = stripControlChars(rawText).replace(/\r\n?/g, '\n');
  const trailingAnswers = parseAnswerKeyMap(cleanedText);

  // Strip trailing answer key block before parsing questions if it appears cleanly at the end
  const bodyText = cleanedText.replace(
    /(?:^|\n)\s*(?:answer\s*key|answers|solutions)\s*:?\s*\n[\s\S]+$/i,
    ''
  );

  const lines = bodyText.split('\n');
  interface DraftQ {
    num: number | null;
    category: string;
    promptLines: string[];
    options: Array<{ letter: string; text: string }>;
    answerLetter: string | null;
    explanationLines: string[];
    inExplanation: boolean;
  }

  const drafts: DraftQ[] = [];
  let current: DraftQ | null = null;
  let currentCategory = 'Imported';

  const qStartRe = /^\s*(?:Question\s+|Q\.?\s*)?(\d{1,3})\s*[.):\-]\s+(.+)$/i;
  const optLineRe = /^\s*\(?([A-Fa-f])[\).:]\s+(.+)$/;
  const ansLineRe = /^\s*(?:Correct\s+)?(?:Answer|Ans)\s*[:.\-=]\s*\(?([A-Fa-f])\)?(?:\b|[).:\s]|$)/i;
  const expLineRe = /^\s*(?:Explanation|Exp)\s*[:.\-]\s*(.+)$/i;
  const catLineRe = /^\s*(?:Category|Section|Topic)\s*[:.\-]\s*(.+)$/i;

  const flush = () => {
    if (!current) return;
    const prompt = current.promptLines.join(' ').replace(/\s+/g, ' ').trim();
    const options = current.options.map((o) => o.text.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (prompt && options.length >= 2) {
      drafts.push(current);
    }
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Skip standalone page numbers
    if (/^(?:page\s*)?\d+\s*(?:of\s*\d+)?$/i.test(line)) continue;

    const catMatch = line.match(catLineRe);
    if (catMatch && !current) {
      currentCategory = catMatch[1].trim().slice(0, 80) || 'Imported';
      continue;
    }

    const ansMatch = line.match(ansLineRe);
    if (ansMatch && current) {
      current.answerLetter = ansMatch[1].toUpperCase();
      current.inExplanation = false;
      continue;
    }

    const expMatch = line.match(expLineRe);
    if (expMatch && current) {
      current.inExplanation = true;
      current.explanationLines.push(expMatch[1].trim());
      continue;
    }

    // Check inline multiple options on same line first if we're inside a question
    if (current) {
      const inlineOpts = splitInlineOptions(line);
      if (inlineOpts) {
        current.inExplanation = false;
        current.options.push(...inlineOpts);
        continue;
      }
    }

    const optMatch = line.match(optLineRe);
    if (optMatch && current) {
      const letter = optMatch[1].toUpperCase();
      const expectedNext = String.fromCharCode(65 + current.options.length);
      // Accept if it's A when no options yet, or next option letter sequentially
      if ((current.options.length === 0 && letter === 'A') || letter === expectedNext || current.options.length > 0) {
        current.inExplanation = false;
        // Handle trailing inline "Ans: B" at end of option text? Rarely, keep option text clean
        current.options.push({ letter, text: optMatch[2].trim() });
        continue;
      }
    }

    const qMatch = line.match(qStartRe);
    if (qMatch) {
      const num = Number(qMatch[1]);
      const rest = qMatch[2].trim();
      // Guard against numbered prose inside an option unless current already has >=2 options or none
      if (!current || current.options.length >= 2 || num === (current.num ?? 0) + 1) {
        flush();
        current = {
          num,
          category: currentCategory,
          promptLines: [rest],
          options: [],
          answerLetter: null,
          explanationLines: [],
          inExplanation: false,
        };
        if (drafts.length >= SCHEMA_LIMITS.maxQuestions) break;
        continue;
      }
    }

    if (current) {
      if (current.inExplanation) {
        current.explanationLines.push(line);
      } else if (current.options.length > 0) {
        // Continuation of previous option line
        current.options[current.options.length - 1].text += ` ${line}`;
      } else {
        // Continuation of prompt line
        current.promptLines.push(line);
      }
    }
  }
  flush();

  return drafts.slice(0, SCHEMA_LIMITS.maxQuestions).map((d, idx) => {
    const options = d.options.slice(0, 6).map((o) => stripControlChars(o.text).trim().slice(0, 500));
    let answerLetter = d.answerLetter;
    if (!answerLetter && d.num !== null && trailingAnswers.has(d.num)) {
      answerLetter = trailingAnswers.get(d.num) || null;
    } else if (!answerLetter && trailingAnswers.has(idx + 1)) {
      answerLetter = trailingAnswers.get(idx + 1) || null;
    }
    const correctIndex = answerLetter ? letterToIndex(answerLetter, options.length) : null;
    return {
      category: stripControlChars(d.category).trim().slice(0, 80) || 'Imported',
      prompt: stripControlChars(d.promptLines.join(' ')).replace(/\s+/g, ' ').trim().slice(0, 2000),
      options,
      correctIndex,
      explanation: stripControlChars(d.explanationLines.join(' ')).trim().slice(0, 2000),
      lockOptions: false,
    };
  });
}

const GEMINI_PDF_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string' },
          prompt: { type: 'string' },
          options: {
            type: 'array',
            items: { type: 'string' },
          },
          correctIndex: { type: 'integer' },
          explanation: { type: 'string' },
        },
        required: ['prompt', 'options', 'correctIndex'],
      },
    },
  },
  required: ['questions'],
};

async function extractWithGemini(
  buffer: Buffer,
  apiKey: string,
  opts: PdfExtractOptions
): Promise<PdfImportedQuestion[]> {
  const model = opts.geminiModel || process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
  const ai =
    opts.aiClient ??
    new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

  const prompt = [
    'Extract all multiple-choice questions from this PDF quiz document.',
    'For each question, return:',
    '- category: short topic label (default "Imported" if unspecified)',
    '- prompt: complete question text without the question number prefix',
    '- options: array of 2 to 6 answer choice strings without A)/B)/C)/D) prefixes',
    '- correctIndex: 0-based integer index of the correct option in options, or -1 if the PDF does not state the answer',
    '- explanation: optional short explanation if provided, otherwise empty string',
    'Preserve exact technical wording and code snippets inside the prompt or options. Return at most 200 questions.',
  ].join('\n');

  const interaction = await ai.interactions.create({
    model,
    input: [
      {
        type: 'document',
        mime_type: 'application/pdf',
        data: buffer.toString('base64'),
      },
      { type: 'text', text: prompt },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: GEMINI_PDF_SCHEMA,
    },
    store: false,
  });

  const outputs = (interaction as { outputs?: Array<{ type?: string; text?: string }> }).outputs;
  const rawText = outputs?.find((o) => o.type === 'text')?.text || '';
  if (!rawText) return [];
  const parsed = JSON.parse(rawText) as { questions?: Array<Record<string, unknown>> };
  const rows = Array.isArray(parsed?.questions) ? parsed.questions : [];
  return rows.slice(0, SCHEMA_LIMITS.maxQuestions).map((row) => {
    const options = Array.isArray(row.options)
      ? row.options
          .map((o) => stripControlChars(String(o ?? '')).trim().slice(0, 500))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    const rawIdx = typeof row.correctIndex === 'number' ? row.correctIndex : Number(row.correctIndex);
    const correctIndex =
      Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < options.length ? rawIdx : null;
    return {
      category: stripControlChars(String(row.category || 'Imported')).trim().slice(0, 80) || 'Imported',
      prompt: stripControlChars(String(row.prompt || '')).trim().slice(0, 2000),
      options,
      correctIndex,
      explanation: stripControlChars(String(row.explanation || '')).trim().slice(0, 2000),
      lockOptions: false,
    };
  }).filter((q) => q.prompt.length > 0 && q.options.length >= 2);
}

async function extractTextWithPdfParse(buffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: buffer });
  try {
    const res = await parser.getText();
    return res.text || '';
  } catch (err) {
    if (err instanceof PasswordException || (err instanceof Error && /password|encrypt/i.test(err.message))) {
      throw new PdfImportError(
        'This PDF is password-protected or encrypted. Remove the password and upload an unlocked PDF.',
        400
      );
    }
    throw new PdfImportError(
      'Unable to read this PDF file. Ensure it is a valid, uncorrupted PDF.',
      400
    );
  } finally {
    await parser.destroy().catch(() => {});
  }
}

export async function extractQuestionsFromPdfBuffer(
  buffer: Buffer,
  existingQuestions: McqQuestionDoc[],
  opts: PdfExtractOptions = {}
): Promise<PdfImportPreviewResponse> {
  if (!isPdfMagicBytes(buffer)) {
    throw new PdfImportError('Uploaded file is not a valid PDF document (missing %PDF- header).', 400);
  }

  const rawKey = (opts.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const hasGeminiKey = Boolean(rawKey && !rawKey.startsWith('MY_'));

  let source: 'gemini' | 'rule-based' = 'rule-based';
  let extracted: PdfImportedQuestion[] = [];
  const warnings: string[] = [];

  if (opts.aiClient || hasGeminiKey) {
    try {
      extracted = await extractWithGemini(buffer, rawKey || 'test-key', opts);
      source = 'gemini';
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/password|encrypt/i.test(msg)) {
        throw new PdfImportError(
          'This PDF is password-protected or encrypted. Remove the password and upload an unlocked PDF.',
          400
        );
      }
      // Fall back to rule-based text extraction if Gemini returned an error
      warnings.push('Gemini extraction encountered an error; fell back to local text parsing.');
    }
  }

  if (extracted.length === 0) {
    const text = opts.parsePdfBuffer
      ? await opts.parsePdfBuffer(buffer)
      : await extractTextWithPdfParse(buffer);

    if (text.replace(/\s+/g, '').length < 25) {
      throw new PdfImportError(
        hasGeminiKey
          ? 'No selectable text or questions were detected in this PDF.'
          : 'This PDF appears to be scanned or image-only with no selectable text. Set GEMINI_API_KEY on the server or upload a text-based PDF.',
        400
      );
    }

    extracted = parseQuizText(text);
    source = 'rule-based';
  }

  if (extracted.length === 0) {
    throw new PdfImportError(
      'No multiple-choice questions could be detected in this PDF. Check that questions are numbered (e.g. "1.") with options ("A)", "B)", ...).',
      400
    );
  }

  const existingPrompts = new Set(existingQuestions.map((q) => normalizePromptKey(q.prompt)));
  const seenPrompts = new Set<string>();

  let missingAnswerCount = 0;
  let duplicateCount = 0;

  const annotated = extracted.slice(0, SCHEMA_LIMITS.maxQuestions).map((q) => {
    const rowWarnings: string[] = [];
    if (q.options.length < 2) {
      rowWarnings.push('Fewer than 2 options detected');
    }
    if (q.correctIndex === null || q.correctIndex < 0 || q.correctIndex >= q.options.length) {
      missingAnswerCount += 1;
      rowWarnings.push('Correct answer missing — select an answer before importing');
    }
    const key = normalizePromptKey(q.prompt);
    if (existingPrompts.has(key) || seenPrompts.has(key)) {
      duplicateCount += 1;
      rowWarnings.push('Possible duplicate of another question');
    }
    seenPrompts.add(key);
    return {
      ...q,
      warning: rowWarnings.length > 0 ? rowWarnings.join('; ') : null,
    };
  });

  if (missingAnswerCount > 0) {
    warnings.push(`${missingAnswerCount} question(s) have no detected correct answer. Select the right option before importing.`);
  }
  if (duplicateCount > 0) {
    warnings.push(`${duplicateCount} question(s) look like duplicates of existing questions.`);
  }
  if (extracted.length >= SCHEMA_LIMITS.maxQuestions) {
    warnings.push(`Reached the ${SCHEMA_LIMITS.maxQuestions}-question safety cap.`);
  }

  return {
    questions: annotated,
    warnings,
    source,
  };
}
