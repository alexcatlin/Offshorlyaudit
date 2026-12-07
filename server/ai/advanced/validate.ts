import type { AdvancedAgentResult, AdvancedBlueprint, AdvancedQuestion, BlueprintNode } from '../../../shared/types.js';
import { MEASURE_FIRST_FALLBACK, hasSalesWording } from '../opportunities/validate.js';
import { verifyQuotes } from '../quotes.js';
import { asArray, cleanText, cleanUncapped, hasAdoptionClaim, hasBannedWords, isRecord, proseAllowed, unknownProperNouns } from '../text.js';
import type { AdvancedRunInput } from '../types.js';

export const MAX_QUESTIONS = 3;
export const MAX_CHOICES = 5;

const SUMMARY_FALLBACK = 'Agents take on the routine part of this work, and a person approves anything that leaves your team.';
const RISK_FALLBACK = 'The agent can misread unusual cases, so a person checks anything it is unsure about.';
const BUILD_FIRST_FALLBACK = 'A small first version for one type of this work, run alongside your team before anything changes.';

const badText = (s: string): boolean => hasBannedWords(s) || hasSalesWording(s);

export const validateQuestions = (data: Record<string, unknown>): AdvancedQuestion[] => {
  const out: AdvancedQuestion[] = [];
  for (const item of asArray(data.questions)) {
    if (!isRecord(item)) continue;
    const raw = cleanUncapped(item.text);
    if (!raw || badText(raw)) continue;
    const seen = new Set<string>();
    const choices: string[] = [];
    for (const c of asArray(item.choices)) {
      const full = cleanUncapped(c);
      const text = cleanText(c, { words: 10, chars: 60 });
      const key = text.toLowerCase();
      if (!text || badText(full) || seen.has(key)) continue;
      seen.add(key);
      choices.push(text);
    }
    const text = cleanText(item.text, { words: 25, chars: 160 });
    if (text && choices.length >= 2) out.push({ text, choices: choices.slice(0, MAX_CHOICES) });
  }
  return out.slice(0, MAX_QUESTIONS);
};

const saidOf = (input: AdvancedRunInput): string[] =>
  [
    input.tools,
    'other' in input.idea ? input.idea.other : undefined,
    ...input.qa.flatMap((q) => [q.picked ?? undefined, q.text]),
  ].filter((s): s is string => !!s);

const knownOf = (input: AdvancedRunInput): string[] => {
  const idea = 'other' in input.idea ? [] : [input.idea.title, input.idea.process, input.idea.aiApproach];
  return [input.summary, input.industry, ...idea, ...input.otherIdeas, ...input.stackNames].filter((s): s is string => !!s);
};

export interface RunContext {
  said: string[];
  figureSources: string[];
  nameSources: string[];
  stackWords: Set<string>;
}

export const runSourcesFor = (input: AdvancedRunInput, quotes: readonly string[]): RunContext => {
  const said = saidOf(input);
  const pageText = input.pages.flatMap((p) => [p.title, p.description, p.text]).filter(Boolean);
  return {
    said,
    figureSources: [...said, ...input.ideaQuotes, ...quotes],
    nameSources: [...said, ...knownOf(input), ...pageText],
    stackWords: new Set(input.stackNames.flatMap((n) => n.toLowerCase().split(/\s+/))),
  };
};

export type AdvancedEvidence = NonNullable<AdvancedAgentResult['evidence']>[number];

export interface ResearchOut {
  finding: string;
  evidence: AdvancedEvidence[];
  facts: string[];
}

export interface ProcessOut {
  title: string;
  finding: string;
  trigger: BlueprintNode;
  steps: BlueprintNode[];
  outcome: BlueprintNode;
}

export interface RiskOut {
  finding: string;
  summary: string;
  checks: { after: number; node: BlueprintNode }[];
  risks: string[];
  measureFirst: string;
  buildFirst: string;
}

export const RESEARCH_FALLBACK = "Your pages don't say much about this work, so the other agents worked from your answers.";
const BLUEPRINT_TITLE_FALLBACK = 'Your workflow blueprint';
const TRIGGER_FALLBACK: BlueprintNode = { kind: 'trigger', title: 'The work comes in' };
const OUTCOME_FALLBACK: BlueprintNode = { kind: 'outcome', title: 'The work is done, checked by your team' };
export const CHECK_FALLBACK: BlueprintNode = {
  kind: 'check',
  title: 'A person checks the result',
  detail: 'Someone on your team reviews what the agents produced before it goes to a customer or changes any records.',
};

const MAX_STEPS_RUN = 5;
const MAX_CHECKS = 2;
const MAX_TOOLS = 3;
const MAX_QUOTE_WORDS = 40;
const wordCount = (s: string): number => s.split(/\s+/).filter(Boolean).length;

const proseCheck =
  (ctx: RunContext) =>
  (v: unknown): boolean => {
    const s = cleanUncapped(v);
    return (
      !!s &&
      proseAllowed(s, ctx.figureSources) &&
      !hasAdoptionClaim(s) &&
      !hasSalesWording(s) &&
      unknownProperNouns(s, ctx.nameSources).length === 0
    );
  };

const capped = (ok: (v: unknown) => boolean, v: unknown, words: number, chars: number, fallback: string): string =>
  ok(v) ? cleanText(v, { words, chars, wholeSentences: true }) : fallback;

const EVERYDAY_TOOLS = new Set(['spreadsheet', 'inbox', 'email', 'phone', 'calendar', 'website', 'form']);

const sentenceCased = (s: string): boolean => {
  const [first = '', ...rest] = s.split(/\s+/);
  return rest.length ? rest.every((w) => w === w.toLowerCase()) : EVERYDAY_TOOLS.has(first.toLowerCase());
};

const TOOL_WORDS = new Set([...EVERYDAY_TOOLS, 'shared', 'team', 'client', 'support', 'booking', 'drive', 'template', 'careers', 'page', 'notes']);

const toolsOf = (raw: unknown, ctx: RunContext): string[] => {
  const out = new Map<string, string>();
  const known = new Set(ctx.nameSources.flatMap((s) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u)));
  const knownWord = (w: string): boolean => TOOL_WORDS.has(w) || known.has(w) || ctx.stackWords.has(w);
  const named = (s: string): boolean => unknownProperNouns(`with ${s.replace(/^your\s+/i, '')}`, ctx.said).length > 0;
  for (const t of asArray(raw)) {
    if (typeof t !== 'string' || /[()[\]]/.test(t)) continue;
    let full = cleanUncapped(t);
    if (!full || full.length > 30 || wordCount(full) > 3 || !proseAllowed(full, ctx.figureSources)) continue;
    if (!full.replace(/^your\s+/i, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).every(knownWord)) continue;
    const lead = full.replace(/^your\s+/i, '').split(/\s+/)[0]!.toLowerCase();
    if (named(full) && sentenceCased(full) && TOOL_WORDS.has(lead)) full = full.charAt(0).toLowerCase() + full.slice(1);
    const text = cleanText(full, { words: 3, chars: 30 });
    if (text && !out.has(text.toLowerCase())) out.set(text.toLowerCase(), text);
  }
  return [...out.values()].slice(0, MAX_TOOLS);
};

const nodeOf = (raw: unknown, kind: 'trigger' | 'agent' | 'check', ctx: RunContext, ok: (v: unknown) => boolean): BlueprintNode | null => {
  if (!isRecord(raw) || !ok(raw.title)) return null;
  const detail = ok(raw.detail) ? cleanText(raw.detail, { words: 25, chars: 160, wholeSentences: true }) : '';
  const handoff = ok(raw.handoff) ? cleanText(raw.handoff, { words: 5, chars: 40 }) : '';
  const tools = kind === 'check' ? [] : toolsOf(raw.tools, ctx);
  return {
    kind,
    title: cleanText(raw.title, { words: 8, chars: 60 }),
    ...(detail ? { detail } : {}),
    ...(tools.length ? { tools } : {}),
    ...(handoff ? { handoff } : {}),
  };
};

export const validateResearch = (data: Record<string, unknown>, input: AdvancedRunInput): ResearchOut => {
  const evidence: AdvancedEvidence[] = verifyQuotes(data.quotes, input.pages, Infinity)
    .filter((q) => !hasBannedWords(q.quote) && wordCount(q.quote) <= MAX_QUOTE_WORDS)
    .slice(0, 2)
    .map(({ quote, pageUrl, pageLabel }) => ({ quote, pageUrl, pageLabel }));
  const ok = proseCheck(runSourcesFor(input, evidence.map((e) => e.quote)));
  const facts = asArray(data.facts)
    .filter(ok)
    .map((f) => cleanText(f, { words: 20, chars: 160 }))
    .filter(Boolean)
    .slice(0, 4);
  return { finding: capped(ok, data.finding, 40, 280, RESEARCH_FALLBACK), evidence, facts };
};

export const validateProcess = (data: Record<string, unknown>, ctx: RunContext): ProcessOut | null => {
  const ok = proseCheck(ctx);
  const steps = asArray(data.steps)
    .map((s) => nodeOf(s, 'agent', ctx, ok))
    .filter((n): n is BlueprintNode => n !== null)
    .slice(0, MAX_STEPS_RUN);
  if (steps.length < 2) return null;
  const outcomeRaw = data.outcome;
  const outcomeDetail = isRecord(outcomeRaw) && ok(outcomeRaw.detail) ? cleanText(outcomeRaw.detail, { words: 25, chars: 160, wholeSentences: true }) : '';
  const outcome: BlueprintNode =
    isRecord(outcomeRaw) && ok(outcomeRaw.title)
      ? { kind: 'outcome', title: cleanText(outcomeRaw.title, { words: 8, chars: 60 }), ...(outcomeDetail ? { detail: outcomeDetail } : {}) }
      : { ...OUTCOME_FALLBACK };
  return {
    title: ok(data.title) ? cleanText(data.title, { words: 8, chars: 60 }) : BLUEPRINT_TITLE_FALLBACK,
    finding: capped(ok, data.finding, 40, 280, `Mapped ${steps.length} agent steps, from what starts the work to the result.`),
    trigger: nodeOf(data.trigger, 'trigger', ctx, ok) ?? { ...TRIGGER_FALLBACK },
    steps,
    outcome,
  };
};

export const validateRisk = (data: Record<string, unknown>, ctx: RunContext, stepCount: number): RiskOut => {
  const ok = proseCheck(ctx);
  const checks: RiskOut['checks'] = [];
  for (const item of asArray(data.checks)) {
    if (checks.length === MAX_CHECKS) break;
    const after = isRecord(item) ? item.after : undefined;
    if (typeof after !== 'number' || !Number.isInteger(after) || after < 1 || after > stepCount) continue;
    if (checks.some((c) => c.after === after)) continue;
    const node = nodeOf(item, 'check', ctx, ok);
    if (node) checks.push({ after, node });
  }
  if (!checks.length) checks.push({ after: stepCount, node: { ...CHECK_FALLBACK } });
  const risks = asArray(data.risks)
    .filter(ok)
    .map((r) => cleanText(r, { words: 25, chars: 200, wholeSentences: true }))
    .filter(Boolean)
    .slice(0, 3);
  const n = checks.length;
  return {
    finding: capped(ok, data.finding, 40, 280, `Added ${n} ${n === 1 ? 'point' : 'points'} where a person approves before anything leaves your team.`),
    summary: capped(ok, data.summary, 30, 220, SUMMARY_FALLBACK),
    checks,
    risks: risks.length ? risks : [RISK_FALLBACK],
    measureFirst: capped(ok, data.measureFirst, 30, 220, MEASURE_FIRST_FALLBACK),
    buildFirst: capped(ok, data.buildFirst, 40, 300, BUILD_FIRST_FALLBACK),
  };
};

export const assembleBlueprint = (p: ProcessOut, r: RiskOut): AdvancedBlueprint => {
  const nodes: BlueprintNode[] = [p.trigger];
  p.steps.forEach((step, i) => {
    nodes.push(step, ...r.checks.filter((c) => c.after === i + 1).map((c) => c.node));
  });
  nodes.push(p.outcome);
  return { title: p.title, summary: r.summary, nodes, measureFirst: r.measureFirst, risks: r.risks, buildFirst: r.buildFirst };
};
