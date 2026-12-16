// The CRM Note for one audit (Amendment 3 §4): title and markdown body. Pure.
import { INDUSTRIES } from '../../shared/industries.js';
import { CTA } from '../../shared/services.js';
import { regionLabels, type AdvancedAgentId, type AdvancedAgentResult, type AdvancedBlueprint, type AiOpportunity, type BlueprintNodeKind, type AiResult, type AuditReport, type AuditRequest, type BuyerFitResult, type CheckResult, type FixItem } from '../../shared/types.js';

export interface CrmLead {
  /** Lowercased as typed (not the canonical gate form). */
  email: string;
  name?: string;
  marketingOptIn: boolean;
  /** ISO time the visitor submitted the form. */
  consentAt: string;
  noticeVersion: 'v3';
  /** The gate key (HMAC); only its prefix is ever logged. */
  emailHash: string;
  /** Allow-listed (staff/testing) address: the title is prefixed "[Test] ". */
  test: boolean;
  door?: 'ai';
  utmSource?: string;
  utmMedium?: string;
  utmContent?: string;
}

export interface NoteInput {
  lead: CrmLead;
  report: AuditReport;
  buyerFit: BuyerFitResult | null;
  ai: AiResult | null;
  /** The visitor's answers (validated, emails already redacted). */
  request?: AuditRequest;
  /** Estimated AI cost for this audit in USD; null/absent when unknown or AI didn't run. */
  costUsd?: number | null;
}

const MAX_FIX_LINES = 5;

/** Backslash-escapes markdown control characters, so site- or visitor-derived text can't add
 *  links, images, emphasis or HTML to the Note. */
export const escapeMarkdown = (s: string): string => s.replace(/[\\`*_{}[\]()<>#+!|~]/g, String.raw`\$&`);

/** One line of plain text: no newlines, trimmed, capped, markdown-escaped. */
const line = (s: string, max = 300): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return escapeMarkdown(t.length > max ? `${t.slice(0, max - 1)}…` : t);
};

/** The audited URL (site-controlled after redirects) as a markdown autolink. Spaces and angle
 *  brackets are percent-encoded so the link can't be closed early. */
export const autolink = (url: string): string => `<${url.replace(/[\s<>]/g, (c) => encodeURIComponent(c))}>`;

const score = (n: number | null | undefined): string => (typeof n === 'number' ? `${n}/100` : 'n/a');

const fixText = (item: FixItem, checks: Map<string, CheckResult>, bf: BuyerFitResult | null): string | null => {
  if (item.source === 'check' && item.checkId) return checks.get(item.checkId)?.detail ?? null;
  if (item.source === 'ai' && item.actionIndex !== undefined) return bf?.buyerFit?.actions[item.actionIndex]?.text ?? null;
  return null;
};

export const fixTexts = (report: AuditReport, buyerFit: BuyerFitResult | null, max = MAX_FIX_LINES): string[] => {
  const checks = new Map<string, CheckResult>([...report.security.checks, ...report.health.checks].map((c) => [c.id, c]));
  return (buyerFit?.fixFirst ?? report.fixFirst)
    .map((f) => fixText(f, checks, buyerFit))
    .filter((s): s is string => !!s)
    .slice(0, max);
};

export const noteTitle = (lead: CrmLead, report: AuditReport): string =>
  `${lead.test ? '[Test] ' : ''}Website audit: ${report.domain}`;

/** Industry line: the AI's resolved industry when it ran, else the visitor's choice. */
export const industryLabel = (
  ai: AiResult | null,
  request: AuditRequest | undefined,
): { label: string; source: 'inferred' | 'given' } | null => {
  const ind = ai?.ai?.industry;
  if (ind) return { label: ind.label, source: ind.inferred ? 'inferred' : 'given' };
  if (request?.industry) return { label: INDUSTRIES[request.industry].label, source: 'given' };
  return null;
};

const industryLine = (ai: AiResult | null, request: AuditRequest | undefined): string | null => {
  const ind = industryLabel(ai, request);
  return ind ? `${line(ind.label, 60)} (${ind.source})` : null;
};

const formatUsd = (n: number): string => `$${n < 0.01 ? n.toFixed(4) : n.toFixed(2)}`;

const aboutLines = (ai: AiResult | null, request: AuditRequest | undefined): string[] => {
  const about: string[] = [];
  const industry = industryLine(ai, request);
  if (industry) about.push(`**Industry:** ${industry}`);
  if (request?.businessType) about.push(`**Business type:** ${line(request.businessType, 100)}`);
  if (request?.teamSize) about.push(`**Team size:** ${line(request.teamSize, 20)}`);
  if (request?.region) about.push(`**Does business in:** ${line(regionLabels(request.region), 160)}`);
  if (request?.tools) about.push(`**Tools:** ${line(request.tools, 150)}`);
  if (request?.timeSink) about.push(`**What they want off their plate:** ${line(request.timeSink, 200)}`);
  return about;
};

const ideaLine = (o: AiOpportunity): string => {
  const tag = escapeMarkdown(`[${o.source ?? 'site'}]`);
  return `- ${line(o.title)} (${o.service.name}) ${tag}`;
};

export const sourceTags = (lead: CrmLead): string[] => [
  ...(lead.door ? [`door: ${lead.door}`] : []),
  ...(lead.utmSource ? [`utm_source: ${lead.utmSource}`] : []),
  ...(lead.utmMedium ? [`utm_medium: ${lead.utmMedium}`] : []),
  ...(lead.utmContent ? [`utm_content: ${lead.utmContent}`] : []),
];

export const sourceLine = (lead: CrmLead): string =>
  ['audit widget', ...sourceTags(lead).map((t) => t.replace(/: (.*)$/, (_, v: string) => `: ${escapeMarkdown(v)}`))].join(' · ');

export const buildNote = ({ lead, report, buyerFit, ai, request, costUsd }: NoteInput): { title: string; markdown: string } => {
  const out: string[] = [];
  out.push(`**Audited URL:** ${autolink(report.url)}`, `**Audit date:** ${report.auditedAt.slice(0, 10)}`);

  const bf = buyerFit?.buyerFit;
  if (bf) {
    out.push(`**Buyer fit:** ${score(bf.score)} - ${line(bf.verdict.summary)}`);
  } else {
    out.push('**Buyer fit:** not run');
  }
  out.push(`**Security:** ${score(report.security.score)} · **Website health:** ${score(report.health.score)}`);

  const about = aboutLines(ai, request);
  if (about.length) out.push('', ...about);

  const fixes = fixTexts(report, buyerFit).map((f) => line(f));
  if (fixes.length) {
    out.push('', '**Fix these first**', ...fixes.map((f) => `- ${f}`));
  }

  const ran = ai && (ai.aiStatus === 'ok' || ai.aiStatus === 'fixture' || ai.aiStatus === 'insufficient');
  const ideas = ran ? (ai.ai?.opportunities ?? []) : [];
  out.push('');
  if (!ran) out.push('**AI ideas:** not run');
  else if (!ideas.length) out.push('**AI ideas:** none found');
  // Square brackets escaped like every other markdown character in the note.
  else out.push('**AI ideas**', ...ideas.map(ideaLine));
  if (typeof costUsd === 'number' && Number.isFinite(costUsd)) out.push(`AI cost (est.): ${formatUsd(costUsd)}`);

  out.push(
    '',
    'Email not verified',
    `Marketing opt-in: ${lead.marketingOptIn ? 'yes' : 'no'} (notice ${lead.noticeVersion}, ${lead.consentAt})`,
    `Source: ${sourceLine(lead)}`,
    `Booking link shown: ${CTA.consultation.url}`,
  );
  return { title: noteTitle(lead, report), markdown: out.join('\n') };
};

export const BLUEPRINT_KIND_LABEL: Record<BlueprintNodeKind, string> = {
  trigger: 'Starts when',
  agent: 'AI agent',
  check: 'Person approves',
  outcome: 'Result',
};

export const ADVANCED_AGENT_LABEL: Record<AdvancedAgentId, string> = {
  research: 'Research agent',
  process: 'Process agent',
  risk: 'Risk agent',
};

export interface AdvancedNoteInput {
  date: string;
  idea: string;
  qa: { question: string; answer: string }[];
  done: AdvancedAgentResult[];
  blueprint: AdvancedBlueprint;
  costUsd: number | null;
}

export const advancedNoteBlock = (i: AdvancedNoteInput): string => {
  const b = i.blueprint;
  const out = [`**Agent blueprint** (${i.date})`, `**Idea:** ${line(i.idea, 200)}`];
  for (const q of i.qa) out.push(`**Q:** ${line(q.question, 200)} **A:** ${line(q.answer, 400) || '(no answer)'}`);
  for (const d of i.done) {
    out.push(`**${ADVANCED_AGENT_LABEL[d.agent]}:** ${line(d.finding)}`);
    for (const e of d.evidence ?? []) out.push(`- Quote (${line(e.pageLabel, 60)}): "${line(e.quote, 300)}"`);
  }
  out.push(`**Blueprint:** ${line(b.title, 100)} - ${line(b.summary)}`);
  b.nodes.forEach((n, idx) => {
    const detail = n.detail ? `: ${line(n.detail)}` : '';
    const uses = n.tools?.length ? ` (uses: ${n.tools.map((t) => line(t, 60)).join(', ')})` : '';
    out.push(`${idx + 1}. [${BLUEPRINT_KIND_LABEL[n.kind]}] ${line(n.title, 100)}${detail}${uses}`);
  });
  out.push(`**Measure first:** ${line(b.measureFirst)}`, `**Risks:** ${b.risks.map((r) => line(r, 200)).join('; ')}`, `**Build first:** ${line(b.buildFirst)}`);
  if (typeof i.costUsd === 'number' && Number.isFinite(i.costUsd)) out.push(`Advanced AI cost (est.): ${formatUsd(i.costUsd)}`);
  return out.join('\n');
};
