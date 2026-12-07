import type { JsonSchema } from '../client.js';

export const QUESTIONS_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['questions'],
  properties: {
    questions: {
      type: 'array',
      description: '2-3 questions.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'choices'],
        properties: {
          text: { type: 'string', description: 'One sentence, 20 words or fewer, ending with a question mark.' },
          choices: {
            type: 'array',
            items: { type: 'string' },
            description: '3-5 choices, each 8 words or fewer, mutually exclusive; the last may be "Not sure".',
          },
        },
      },
    },
  },
};

const str = (description: string) => ({ type: 'string', description });
const strings = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
const obj = (properties: Record<string, unknown>): JsonSchema => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});

const stepNode = (what: string, words: number) =>
  obj({
    title: str('8 words or fewer.'),
    detail: str(`${what} ${words} words or fewer.`),
    tools: strings('0-3 tools, each 3 words or fewer, plain everyday words; a product only if the visitor named it; no brackets.'),
    handoff: str('5 words or fewer: what passes to the next step. May be empty.'),
  });

export const RESEARCH_SCHEMA: JsonSchema = obj({
  finding: str('40 words or fewer, one or two sentences to the business owner.'),
  quotes: {
    type: 'array',
    description: '0-2 passages copied word for word from the pages, each 30 words or fewer.',
    items: obj({ quote: str('Copied exactly from a page.'), page: str('The page label.') }),
  },
  facts: strings('0-4 short facts, each 20 words or fewer.'),
});

export const PROCESS_SCHEMA: JsonSchema = obj({
  title: str('8 words or fewer, sentence case.'),
  finding: str('30 words or fewer, one sentence.'),
  trigger: stepNode('What starts the work.', 20),
  steps: {
    type: 'array',
    description: '2-5 agent steps in order.',
    items: stepNode('What the agent does.', 25),
  },
  outcome: obj({ title: str('8 words or fewer.'), detail: str('20 words or fewer.') }),
});

export const RISK_SCHEMA: JsonSchema = obj({
  finding: str('30 words or fewer, one sentence.'),
  summary: str('30 words or fewer.'),
  checks: {
    type: 'array',
    description: '1-2 points where a person checks or approves.',
    items: obj({
      after: { type: 'integer', description: 'The number of the step this check comes after.' },
      title: str('8 words or fewer.'),
      detail: str('20 words or fewer.'),
      handoff: str('5 words or fewer: what passes on after the check. May be empty.'),
    }),
  },
  risks: strings('1-3 risks, each 25 words or fewer.'),
  measureFirst: str('30 words or fewer.'),
  buildFirst: str('40 words or fewer.'),
});
