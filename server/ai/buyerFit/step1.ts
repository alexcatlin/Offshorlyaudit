// Buyer fit step 1 (BUILD_GUIDE §5.4): evaluation criteria and, if blank, the business type, from the homepage text.
import type { CriterionWeight, EvaluationCriterion } from '../../../shared/types.js';
import type { FetchedPage } from '../../site/types.js';
import type { CallJson, JsonSchema, UsageSink } from '../client.js';
import { dataRule, fence, visitorValue, type Boundary } from '../prompt.js';
import { asArray, cleanText, coerceEnum, hasBannedWords, isRecord } from '../text.js';

export const STEP1_TIMEOUT_MS = 25_000;
export const STEP1_MAX_TOKENS = 2_000;
const HOMEPAGE_CHARS = 5_000;

export const BUSINESS_TYPE_FALLBACK = 'Business';

export interface Step1Input {
  pages: readonly FetchedPage[];
  businessType?: string;
  /** Playbook label of the industry the visitor chose; absent when not given. */
  industryLabel?: string;
}

export interface Step1Result {
  businessType: string;
  businessTypeInferred: boolean;
  businessContext: string;
  criteria: EvaluationCriterion[];
}

const trimVisitor = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

export const STEP1_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['businessType', 'businessContext', 'criteria'],
  properties: {
    businessType: {
      type: 'string',
      description:
        'If the business type was specified, copy it exactly. Otherwise, 4 words or fewer naming the type of business shown in the homepage text, e.g. "Digital marketing agency".',
    },
    businessContext: {
      type: 'string',
      description: 'One sentence: what this type of business does and what clients hire them for.',
    },
    criteria: {
      type: 'array',
      description: '4 to 6 criteria.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'description', 'redFlags', 'weight'],
        properties: {
          name: { type: 'string', description: "2 to 4 words, e.g. 'Portfolio Depth'" },
          description: { type: 'string', description: 'What good looks like to a discerning customer.' },
          redFlags: { type: 'array', items: { type: 'string' }, description: '2 to 3 warning signs.' },
          weight: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
      },
    },
  },
};

export const buildStep1Prompt = (input: Step1Input, boundary: Boundary): { system: string; user: string } => {
  const businessType = trimVisitor(input.businessType, 100);
  const btBlank = !businessType;
  // Visitor-typed values stay inside the fence; the instructions only refer to them.
  const bt = btBlank ? 'business of the type shown in the homepage text' : 'business of the type given in VISITOR ANSWERS';

  const system = [
    'You are a senior consultant specialising in evaluating and procuring professional services and suppliers. You have 20 years of experience advising customers on how to assess and select the right partner.',
    'Use UK English spelling.',
    'Answer only with the requested structured result.',
    dataRule(boundary),
  ].join('\n\n');

  const parts: string[] = [
    `VISITOR ANSWERS (typed by the website visitor):\n${fence(
      boundary,
      [
        `BUSINESS TYPE: ${visitorValue(businessType, boundary)}`,
        ...(input.industryLabel ? [`INDUSTRY: ${visitorValue(input.industryLabel, boundary)}`] : []),
      ].join('\n'),
    )}`,
    `A potential customer is evaluating a ${bt}. Define the optimal evaluation framework: the criteria that matter most when judging whether this type of business is credible, competent, and worth hiring.`,
    [
      'INSTRUCTIONS:',
      `- Generate 4-6 evaluation criteria specifically tailored to assessing a ${bt}.`,
      "- Each criterion must be relevant to what a customer would look for on the business's website.",
      `- Think about what separates an excellent ${bt} from a mediocre one, from the customer's perspective.`,
      '- Weight the criteria by what matters most to the customers this homepage most evidently sets out to win.',
      '- Refer to them only as "the customer". Never give the customer a job title, company size or sector.',
      `- Be specific to the business type. Generic criteria like "good design" are not useful. Think about what uniquely matters for a ${bt}.`,
      '- Write every field in UK English.',
    ].join('\n'),
  ];

  if (btBlank) {
    parts.push(
      'THE BUSINESS TYPE WAS NOT SPECIFIED.\nFrom the homepage text below, name the type of business in 4 words or fewer (for example "Digital marketing agency" or "Family law firm") and return it as businessType. Build the criteria around that business type.',
    );
  } else {
    parts.push('Return the business type exactly as given in VISITOR ANSWERS in businessType.');
  }
  const home = input.pages[0];
  parts.push(`HOMEPAGE TEXT:\n${fence(boundary, (home?.text ?? '').slice(0, HOMEPAGE_CHARS))}`);

  return { system, user: parts.join('\n\n') };
};

/** Model text, or '' when it uses a banned security word (it may be shown to the visitor). */
const safe = (value: unknown, caps: { words?: number; chars: number }): string => {
  const t = cleanText(value, caps);
  return t && !hasBannedWords(t) ? t : '';
};

const parseCriteria = (raw: unknown): EvaluationCriterion[] =>
  asArray(raw)
    .filter(isRecord)
    .map((c) => ({
      name: safe(c.name, { words: 6, chars: 60 }),
      description: cleanText(c.description, { words: 60, chars: 400 }),
      redFlags: asArray(c.redFlags)
        .map((r) => cleanText(r, { words: 30, chars: 200 }))
        .filter(Boolean)
        .slice(0, 3),
      weight: coerceEnum<CriterionWeight>(c.weight, ['high', 'medium', 'low'], 'medium'),
    }))
    .filter((c) => c.name)
    .slice(0, 6);

/** Shape check used to trigger the one retry on a useless answer. */
export const acceptStep1 = (data: Record<string, unknown>): boolean => parseCriteria(data.criteria).length > 0;

export const parseStep1 = (data: Record<string, unknown>, input: Pick<Step1Input, 'businessType'>): Step1Result => {
  const given = trimVisitor(input.businessType, 100);
  const businessType = given || safe(data.businessType, { words: 4, chars: 100 }) || BUSINESS_TYPE_FALLBACK;

  return {
    businessType,
    businessTypeInferred: !given,
    businessContext: cleanText(data.businessContext, { words: 50, chars: 400 }),
    criteria: parseCriteria(data.criteria),
  };
};

export const runStep1 = async (
  input: Step1Input,
  deps: { call: CallJson; boundary: Boundary; logMeta?: Record<string, string>; onUsage?: UsageSink },
): Promise<Step1Result> => {
  const { system, user } = buildStep1Prompt(input, deps.boundary);
  const res = await deps.call({
    system,
    user,
    schema: STEP1_SCHEMA,
    maxTokens: STEP1_MAX_TOKENS,
    timeoutMs: STEP1_TIMEOUT_MS,
    label: 'buyerFit.step1',
    accept: acceptStep1,
    ...(deps.logMeta ? { logMeta: deps.logMeta } : {}),
    ...(deps.onUsage ? { onUsage: deps.onUsage } : {}),
  });
  return parseStep1(res.data, input);
};
