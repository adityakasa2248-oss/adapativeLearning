import { GoogleGenAI } from '@google/genai';
import type { DifficultyLevel, MisconceptionOptionMap, SubjectDetail } from '../src/shared/types.ts';

export interface GeneratedDraftQuestion {
  topicId: string;
  conceptId: string;
  difficulty: DifficultyLevel;
  prompt: string;
  options: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
  misconceptions: MisconceptionOptionMap;
  explanation: string;
  sourceReference: string;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export async function generateQuestionsFromReference(params: {
  subject: SubjectDetail;
  sourceLabel: string;
  contentText?: string;
  documentBase64?: string;
  documentMimeType?: string;
  count: number;
  existingPrompts: string[];
}): Promise<GeneratedDraftQuestion[]> {
  const ai = getAiClient();
  const conceptCatalog = params.subject.topics.flatMap((t) =>
    t.concepts.map((c) => ({
      topicId: t.id,
      topicName: t.name,
      conceptId: c.id,
      conceptName: c.name,
    }))
  );
  const validConceptMap = new Map(conceptCatalog.map((c) => [c.conceptId, c]));

  const clampedCount = Math.min(8, Math.max(1, Math.round(params.count)));
  const existingSummary = params.existingPrompts
    .slice(0, 40)
    .map((p, i) => `${i + 1}. ${p.slice(0, 140)}`)
    .join('\n');

  const instructionText = `You are an expert university assessment author for ${params.subject.name} (${params.subject.code}).
Generate EXACTLY ${clampedCount} rigorous, unambiguous 4-option multiple-choice questions strictly grounded in the provided reference material.

Available topicId and conceptId pairs (use ONLY these exact IDs):
${conceptCatalog.map((c) => `- topicId: "${c.topicId}", conceptId: "${c.conceptId}" (${c.topicName} -> ${c.conceptName})`).join('\n')}

Existing questions to AVOID duplicating or paraphrasing (do NOT test the exact same fact in slightly different wording):
${existingSummary || '(none yet)'}

Requirements for every question:
- Exactly 4 distinct options and one unambiguously correct answer (correctIndex 0..3).
- Difficulty integer 1 to 5.
- For every wrong option, supply a concise misconception tag (kebab-case) and brief description of the conceptual error.
- Provide a clear explanation grounded in the reference material.
- Provide sourceReference citing "${params.sourceLabel}" plus the section/concept from the material.`;

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'document'; mime_type: string; data: string }
  > = [];

  if (params.documentBase64 && params.documentMimeType) {
    inputBlocks.push({
      type: 'document',
      mime_type: params.documentMimeType,
      data: params.documentBase64,
    });
  }
  if (params.contentText && params.contentText.trim()) {
    inputBlocks.push({
      type: 'text',
      text: `Reference Material (${params.sourceLabel}):\n\n${params.contentText.slice(0, 28000)}`,
    });
  }
  inputBlocks.push({
    type: 'text',
    text: instructionText,
  });

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: inputBlocks,
    system_instruction:
      'Return only valid structured JSON matching the requested schema. Every generated question must be factually accurate, grounded in the provided material, and semantically distinct from existing questions.',
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                conceptId: { type: 'string' },
                difficulty: { type: 'integer' },
                prompt: { type: 'string' },
                options: {
                  type: 'array',
                  items: { type: 'string' },
                },
                correctIndex: { type: 'integer' },
                distractorMisconceptions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      optionIndex: { type: 'integer' },
                      tag: { type: 'string' },
                      description: { type: 'string' },
                    },
                    required: ['optionIndex', 'tag', 'description'],
                  },
                },
                explanation: { type: 'string' },
                sourceReference: { type: 'string' },
              },
              required: [
                'conceptId',
                'difficulty',
                'prompt',
                'options',
                'correctIndex',
                'explanation',
                'sourceReference',
              ],
            },
          },
        },
        required: ['questions'],
      },
    },
  });

  const rawText = interaction.output_text?.trim();
  if (!rawText) {
    throw new Error('The AI model returned an empty response while generating questions.');
  }

  const parsed = JSON.parse(rawText) as {
    questions?: Array<{
      conceptId: string;
      difficulty: number;
      prompt: string;
      options: string[];
      correctIndex: number;
      distractorMisconceptions?: Array<{ optionIndex: number; tag: string; description: string }>;
      explanation: string;
      sourceReference: string;
    }>;
  };

  if (!Array.isArray(parsed.questions)) {
    throw new Error('Unexpected response structure from AI question generator.');
  }

  const fallbackConcept = conceptCatalog[0];
  const results: GeneratedDraftQuestion[] = [];

  for (const item of parsed.questions) {
    if (!item.prompt || !Array.isArray(item.options) || item.options.length < 4) continue;
    const mapped = validConceptMap.get(item.conceptId) ?? fallbackConcept;
    if (!mapped) continue;

    const correctIndex = Math.min(3, Math.max(0, Math.round(item.correctIndex))) as 0 | 1 | 2 | 3;
    const difficulty = Math.min(5, Math.max(1, Math.round(item.difficulty || 2))) as DifficultyLevel;
    const options = item.options.slice(0, 4).map((o) => String(o).trim()) as [
      string,
      string,
      string,
      string,
    ];

    const misconceptions: MisconceptionOptionMap = {};
    if (Array.isArray(item.distractorMisconceptions)) {
      for (const m of item.distractorMisconceptions) {
        if (m.optionIndex >= 0 && m.optionIndex <= 3 && m.optionIndex !== correctIndex) {
          misconceptions[String(m.optionIndex)] = {
            tag: String(m.tag || 'conceptual-error').toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 48),
            description: String(m.description || 'Incorrect conceptual reasoning').slice(0, 220),
          };
        }
      }
    }

    results.push({
      topicId: mapped.topicId,
      conceptId: mapped.conceptId,
      difficulty,
      prompt: String(item.prompt).trim(),
      options,
      correctIndex,
      misconceptions,
      explanation: String(item.explanation || '').trim(),
      sourceReference: String(item.sourceReference || params.sourceLabel).trim(),
    });
  }

  return results;
}
