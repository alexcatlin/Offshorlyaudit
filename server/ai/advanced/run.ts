import type { AdvancedQuestion } from '../../../shared/types.js';
import { AiCallError } from '../client.js';
import type { CallJson, UsageSink } from '../client.js';
import { createBoundary } from '../prompt.js';
import type { AdvancedInput, AdvancedRunInput } from '../types.js';
import { buildProcessPrompt, buildQuestionsPrompt, buildResearchPrompt, buildRiskPrompt } from './prompt.js';
import { PROCESS_SCHEMA, QUESTIONS_SCHEMA, RESEARCH_SCHEMA, RISK_SCHEMA } from './schema.js';
import { runSourcesFor, validateProcess, validateQuestions, validateResearch, validateRisk } from './validate.js';
import type { ProcessOut, ResearchOut, RiskOut } from './validate.js';

export const ADVANCED_QUESTIONS_TIMEOUT_MS = 30_000;
export const ADVANCED_QUESTIONS_MAX_TOKENS = 1_500;

export const AGENT_LIMITS = {
  research: { maxTokens: 1_200, timeoutMs: 45_000 },
  process: { maxTokens: 2_000, timeoutMs: 60_000 },
  risk: { maxTokens: 1_500, timeoutMs: 45_000 },
} as const;

export interface AdvancedAi {
  questions(input: AdvancedInput, logMeta: Record<string, string>, onUsage?: UsageSink): Promise<AdvancedQuestion[]>;
  research(input: AdvancedRunInput, logMeta: Record<string, string>, onUsage?: UsageSink): Promise<ResearchOut>;
  process(input: AdvancedRunInput, research: ResearchOut, logMeta: Record<string, string>, onUsage?: UsageSink): Promise<ProcessOut>;
  risk(input: AdvancedRunInput, research: ResearchOut, process: ProcessOut, logMeta: Record<string, string>, onUsage?: UsageSink): Promise<RiskOut>;
}

export const liveAdvanced = (call: CallJson, randomHex?: () => string): AdvancedAi => ({
  async questions(input, logMeta, onUsage) {
    const { system, user } = buildQuestionsPrompt(input, createBoundary(randomHex));
    const res = await call({
      system,
      user,
      schema: QUESTIONS_SCHEMA,
      maxTokens: ADVANCED_QUESTIONS_MAX_TOKENS,
      timeoutMs: ADVANCED_QUESTIONS_TIMEOUT_MS,
      label: 'advanced.questions',
      accept: (d) => Array.isArray(d.questions),
      logMeta,
      ...(onUsage ? { onUsage } : {}),
    });
    const questions = validateQuestions(res.data);
    if (!questions.length) throw new AiCallError('bad_output', 'advanced.questions: nothing usable');
    return questions;
  },
  async research(input, logMeta, onUsage) {
    const { system, user } = buildResearchPrompt(input, createBoundary(randomHex));
    const res = await call({
      system,
      user,
      schema: RESEARCH_SCHEMA,
      ...AGENT_LIMITS.research,
      label: 'advanced.research',
      accept: (d) => typeof d.finding === 'string',
      logMeta,
      ...(onUsage ? { onUsage } : {}),
    });
    return validateResearch(res.data, input);
  },
  async process(input, research, logMeta, onUsage) {
    const { system, user } = buildProcessPrompt(input, research, createBoundary(randomHex));
    const res = await call({
      system,
      user,
      schema: PROCESS_SCHEMA,
      ...AGENT_LIMITS.process,
      label: 'advanced.process',
      accept: (d) => Array.isArray(d.steps),
      logMeta,
      ...(onUsage ? { onUsage } : {}),
    });
    const out = validateProcess(res.data, runSourcesFor(input, research.evidence.map((e) => e.quote)));
    if (!out) throw new AiCallError('bad_output', 'advanced.process: nothing usable');
    return out;
  },
  async risk(input, research, process, logMeta, onUsage) {
    const { system, user } = buildRiskPrompt(input, research, process, createBoundary(randomHex));
    const res = await call({
      system,
      user,
      schema: RISK_SCHEMA,
      ...AGENT_LIMITS.risk,
      label: 'advanced.risk',
      accept: (d) => typeof d.finding === 'string',
      logMeta,
      ...(onUsage ? { onUsage } : {}),
    });
    return validateRisk(res.data, runSourcesFor(input, research.evidence.map((e) => e.quote)), process.steps.length);
  },
});

export const fixtureAdvanced = (): AdvancedAi => ({
  questions: async () => [
    { text: '[Sample] How does this work reach your team?', choices: ['Email', 'Phone calls', 'A web form', 'Not sure'] },
    { text: '[Sample] Who checks it today?', choices: ['The owner', 'A team lead', 'Nobody', 'Not sure'] },
  ],
  research: async () => ({
    finding: '[Sample] Your pages show requests arriving by email and a web form.',
    evidence: [],
    facts: [],
  }),
  process: async () => ({
    title: '[Sample] Your workflow blueprint',
    finding: '[Sample] Mapped three agent steps from the request to the reply.',
    trigger: { kind: 'trigger', title: 'A request comes in', detail: 'A customer emails or fills in your form.', tools: ['your shared inbox'], handoff: 'the request text' },
    steps: [
      { kind: 'agent', title: 'Read the request', detail: 'The agent reads and sorts it.', handoff: 'the sorted request' },
      { kind: 'agent', title: 'Draft the reply', detail: 'The agent writes a first draft.', tools: ['spreadsheet'], handoff: 'the draft reply' },
    ],
    outcome: { kind: 'outcome', title: 'The customer gets a reply', detail: 'An approved answer goes out.' },
  }),
  risk: async (_input, _research, process) => ({
    finding: '[Sample] Added a point where a person approves the draft.',
    summary: '[Sample] An AI agent drafts the routine work and your team approves it.',
    checks: [{ after: process.steps.length, node: { kind: 'check', title: 'Approve the reply', detail: 'A person reads it before it goes out.' } }],
    risks: ['[Sample] The agent may misread unusual cases.'],
    measureFirst: '[Sample] How long this takes today.',
    buildFirst: '[Sample] One type of request, run alongside your team.',
  }),
});
