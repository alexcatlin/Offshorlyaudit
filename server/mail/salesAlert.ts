import { createHash } from 'node:crypto';
import { FOUNDRY_PLATFORMS, REGIONS, type AdvancedAgentResult, type AdvancedBlueprint, type AiResult, type AuditReport, type AuditRequest, type BuyerFitResult } from '../../shared/types.js';
import { ADVANCED_AGENT_LABEL, BLUEPRINT_KIND_LABEL, fixTexts, industryLabel, sourceTags, type CrmLead } from '../crm/summary.js';
import { CRM_DEDUPE_TTL_MS, CRM_RESULT_WAIT_MS, wait } from '../crm/sync.js';
import type { DailyCounter } from '../http/limits.js';
import { logHash } from '../lead/email.js';
import type { AuditEntry } from '../routes/audit.js';
import { BODY_FONT, buttonHtml, C, cardHtml, chipHtml, escapeHtml as e, eyebrowHtml, fieldsHtml, fitFact, FONT, footerHtml, h1Html, h2Html, ideaRowsHtml, linkHtml, numberedHtml, oneLine, pHtml, pillHtml, present, quoteHtml, scoreBlockHtml, shellHtml, spacerHtml } from './layout.js';
import type { Mailer } from './types.js';

const SEEN_MAX = 10_000;
const VISITOR_RESERVE = 0.25;
const INTERNAL_NOTE = "Internal sales alert. It contains a lead's personal details, so keep it within the sales team.";
const TABLE = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';

export interface SalesAlertInput {
  lead: CrmLead;
  report: AuditReport;
  buyerFit: BuyerFitResult | null;
  ai: AiResult | null;
  request?: AuditRequest;
  fontOrigin?: string | null;
}

const ideaTitles = (ai: AiResult | null): string[] | null =>
  ai && (ai.aiStatus === 'ok' || ai.aiStatus === 'fixture' || ai.aiStatus === 'insufficient') ? (ai.ai?.opportunities ?? []).map((o) => o.title) : null;

const toolChips = (tools: string): string[] =>
  tools
    .split(/[,;]/)
    .map((t) => oneLine(t, 40))
    .filter(Boolean)
    .slice(0, 12);

const INDUSTRY_NOTE = { inferred: 'inferred from the site', given: 'they told us' } as const;

interface AlertCtx {
  test: boolean;
  optIn: boolean;
  name: string;
  domain: string;
  url: string;
  email: string;
  marketing: string;
  bf: number | null;
  security: number | null;
  health: number | null;
  fails: number;
  warns: number;
  fixes: string[];
  ideas: string[] | null;
  industry: { label: string; source: 'inferred' | 'given' } | null;
  timeSink: string;
  tools: string[];
  chips: string[];
  foundryPlatform: string;
  source: string;
}

const chipsOf = (request: AuditRequest | undefined): string[] =>
  [
    request?.businessType ? oneLine(request.businessType, 100) : '',
    request?.teamSize ? `${oneLine(request.teamSize, 20)} people` : '',
    ...(request?.region ?? []).map((r) => REGIONS[r]),
  ].filter(Boolean);

const industryOf = (ai: AiResult | null, request: AuditRequest | undefined): AlertCtx['industry'] => {
  const industry = industryLabel(ai, request);
  return industry ? { label: oneLine(industry.label, 60), source: industry.source } : null;
};

const buildCtx = ({ lead, report, buyerFit, ai, request }: SalesAlertInput): AlertCtx => {
  const checks = [...report.security.checks, ...report.health.checks];
  return {
    test: !!lead.test,
    optIn: lead.marketingOptIn,
    name: lead.name ? oneLine(lead.name, 100) : '',
    domain: oneLine(report.domain, 253),
    url: oneLine(report.url, 500),
    email: oneLine(lead.email, 254),
    marketing: lead.marketingOptIn ? 'Opted in' : "Not opted in. Don't send offers.",
    bf: buyerFit?.buyerFit?.score ?? null,
    security: report.security.score,
    health: report.health.score,
    fails: checks.filter((c) => c.status === 'fail').length,
    warns: checks.filter((c) => c.status === 'warn').length,
    fixes: fixTexts(report, buyerFit).map((f) => oneLine(f, 300)),
    ideas: ideaTitles(ai)?.map((t) => oneLine(t, 120)) ?? null,
    industry: industryOf(ai, request),
    timeSink: request?.timeSink ? oneLine(request.timeSink, 200) : '',
    tools: request?.tools ? toolChips(request.tools) : [],
    chips: chipsOf(request),
    foundryPlatform: FOUNDRY_PLATFORMS[report.cms.platform] ?? '',
    source: sourceTags(lead).join(' · '),
  };
};

const testTag = (c: AlertCtx): string => (c.test ? '[Test] ' : '');

const subjectOf = (c: AlertCtx): string => {
  const fit = c.bf !== null ? ` · Fit ${c.bf}` : '';
  const optTag = c.optIn ? '[Opt-in]' : '[No offers]';
  return `${testTag(c)}${optTag} ${c.domain}${fit}`;
};

const checkParts = (c: AlertCtx): string[] => [...(c.fails > 0 ? [`${c.fails} failed`] : []), ...(c.warns > 0 ? [`${c.warns} to check`] : [])];

const scoreLines = (c: AlertCtx): string[] => [
  ...present(c.bf, fitFact),
  ...present(c.security, (n) => `Security: ${n}/100`),
  ...present(c.health, (n) => `Website health: ${n}/100`),
  `Checks: ${checkParts(c).join(', ') || 'All passed'}`,
];

const aboutLines = (c: AlertCtx): string[] => [
  ...(c.foundryPlatform ? [`Platform: ${c.foundryPlatform} · Foundry candidate`] : []),
  ...(c.timeSink ? [`What they want off their plate: "${c.timeSink}"`] : []),
  ...(c.industry ? [`Industry: ${c.industry.label} (${INDUSTRY_NOTE[c.industry.source]})`] : []),
  ...(c.tools.length ? [`Tools they use: ${c.tools.join(', ')}`] : []),
  ...(c.source ? [`Source: ${c.source}`] : []),
];

const ideasText = (ideas: string[] | null): string => {
  if (ideas === null) return 'AI ideas: not run for this audit';
  if (!ideas.length) return 'AI ideas: none found';
  const bullets = ideas.map((t) => '- ' + t).join('\n');
  return `AI ideas in their report:\n${bullets}`;
};

const textPart = (c: AlertCtx): string => {
  const title = c.name ? `${c.name} (${c.domain})` : c.domain;
  const about = aboutLines(c);
  const fixList = c.fixes.map((f, i) => `${i + 1}. ${f}`).join('\n');
  return (
    [
      `${testTag(c)}New audit lead: ${title}`,
      [`Email: ${c.email}`, `Website: ${c.url}`, `Marketing emails: ${c.marketing}`, ...(c.chips.length ? [`Business: ${c.chips.join(' · ')}`] : [])].join('\n'),
      scoreLines(c).join('\n'),
      ...(about.length ? [about.join('\n')] : []),
      ...(c.fixes.length ? [`Fix these first:\n${fixList}`] : []),
      ideasText(c.ideas),
      INTERNAL_NOTE,
    ].join('\n\n') + '\n'
  );
};

const identityHtml = (c: AlertCtx): string => {
  const mailSubject = encodeURIComponent(`Your website audit for ${c.domain}`);
  const mailTo = encodeURIComponent(c.email).replaceAll('%40', '@');
  const mailHref = `mailto:${mailTo}?subject=${mailSubject}`;
  return [
    eyebrowHtml(c.test ? 'New audit lead · Test' : 'New audit lead'),
    c.name ? h1Html(c.name) : h1Html(c.domain, 30, c.url),
    c.name ? `<div style="padding:0 0 14px">${linkHtml(c.url, c.domain, 17)}</div>` : spacerHtml(10),
    c.chips.length ? `<div>${c.chips.map(chipHtml).join('')}</div>` : '',
    spacerHtml(10),
    fieldsHtml([
      ['Email', e(c.email)],
      ['Marketing emails', e(c.marketing)],
    ]),
    ...(c.optIn ? [spacerHtml(14), buttonHtml(mailHref, c.name ? `Email ${c.name}` : 'Email this lead')] : []),
  ].join('');
};

const checksBody = (c: AlertCtx): string => {
  const pills = [...(c.fails > 0 ? [pillHtml(`${c.fails} failed`, 'fail')] : []), ...(c.warns > 0 ? [pillHtml(`${c.warns} to check`, 'check')] : [])];
  if (pills.length) return pills.join('');
  return `<span style="font-family:${BODY_FONT};font-size:14px;color:${C.text}">All passed</span>`;
};

const checksRowHtml = (c: AlertCtx): string =>
  `<table ${TABLE}><tr><td style="padding:2px 4px"><span style="font-family:${FONT};font-size:14px;font-weight:600;color:${C.dark};padding-right:10px">Checks</span>${checksBody(c)}</td></tr></table>`;

const scoresHtml = (c: AlertCtx): string =>
  [scoreBlockHtml({ fit: c.bf, security: c.security, health: c.health }), checksRowHtml(c)].filter(Boolean).join(spacerHtml(12));

const fieldRowsOf = (c: AlertCtx): [string, string][] => [
  ...(c.foundryPlatform ? [['Platform', `${e(c.foundryPlatform)} <span style="font-weight:400;color:${C.muted}">&middot; Foundry candidate</span>`] as [string, string]] : []),
  ...(c.industry ? [['Industry', `${e(c.industry.label)} <span style="font-weight:400;color:${C.muted}">&middot; ${INDUSTRY_NOTE[c.industry.source]}</span>`] as [string, string]] : []),
  ...(c.tools.length ? [['Tools they use', `<div style="padding-top:4px">${c.tools.map(chipHtml).join('')}</div>`] as [string, string]] : []),
  ...(c.source ? [['Source', e(c.source)] as [string, string]] : []),
];

const businessHtml = (c: AlertCtx): string => {
  const rows = fieldRowsOf(c);
  if (!c.timeSink && !rows.length) return '';
  const parts = [h2Html('The business')];
  if (c.timeSink) parts.push(eyebrowHtml('What they want off their plate', C.muted, 11), spacerHtml(8), quoteHtml(c.timeSink));
  if (c.timeSink && rows.length) parts.push(spacerHtml(12));
  if (rows.length) parts.push(fieldsHtml(rows));
  return cardHtml(parts.join(''), '22px 20px 12px');
};

const fixCardHtml = (c: AlertCtx): string => (c.fixes.length ? cardHtml(h2Html('Fix these first') + numberedHtml(c.fixes), '22px 20px 10px') : '');

const ideasBody = (ideas: string[] | null): string => {
  if (ideas?.length) return ideaRowsHtml(ideas);
  return pHtml(ideas === null ? 'Not run for this audit.' : 'None found.', { margin: '0 0 4px' });
};

const aiCardHtml = (c: AlertCtx): string => cardHtml(h2Html('AI ideas in their report') + ideasBody(c.ideas), '22px 20px 20px');

const preheaderOf = (c: AlertCtx): string =>
  [...c.chips, ...present(c.security, (n) => `Security ${n}`), ...present(c.health, (n) => `Website health ${n}`)].join(' · ');

export const buildSalesAlert = (input: SalesAlertInput): { subject: string; text: string; html: string } => {
  const c = buildCtx(input);
  const subject = subjectOf(c);
  const business = businessHtml(c);
  const fixCard = fixCardHtml(c);
  const html = shellHtml({
    title: subject,
    preheader: preheaderOf(c),
    tag: 'Sales alert',
    blocks: [identityHtml(c), scoresHtml(c), ...(business ? [business] : []), ...(fixCard ? [fixCard] : []), aiCardHtml(c)],
    footer: footerHtml('Offshorly website audit', INTERNAL_NOTE),
    fontOrigin: input.fontOrigin ?? null,
  });
  return { subject, text: textPart(c), html };
};

export interface AdvancedAlertInput {
  test: boolean;
  optIn: boolean;
  domain: string;
  url: string;
  auditId: string;
  emailHash: string;
  key: string;
  idea: string;
  qa: { question: string; answer: string }[];
  done: AdvancedAgentResult[];
  blueprint: AdvancedBlueprint;
  fontOrigin?: string | null;
}

export const buildAdvancedAlert = (i: AdvancedAlertInput): { subject: string; text: string; html: string } => {
  const test = i.test ? '[Test] ' : '';
  const domain = oneLine(i.domain, 253);
  const url = oneLine(i.url, 500);
  const marketing = i.optIn ? 'Opted in' : "Not opted in. Don't send offers.";
  const contact = `Their contact details are in the first sales alert for ${domain} and on the CRM note.`;
  const idea = oneLine(i.idea, 200);
  const qa = i.qa.map((q) => ({ question: oneLine(q.question, 200), answer: oneLine(q.answer, 400) || '(no answer)' }));
  const b = i.blueprint;
  const title = oneLine(b.title, 100);
  const summary = oneLine(b.summary, 300);
  const nodes = b.nodes.map((n) => {
    const detail = n.detail ? `: ${oneLine(n.detail, 300)}` : '';
    const uses = n.tools?.length ? ` (uses: ${n.tools.map((t) => oneLine(t, 60)).join(', ')})` : '';
    return `[${BLUEPRINT_KIND_LABEL[n.kind]}] ${oneLine(n.title, 100)}${detail}${uses}`;
  });
  const found = i.done.map((d) => ({
    label: ADVANCED_AGENT_LABEL[d.agent],
    finding: oneLine(d.finding, 300),
    quotes: (d.evidence ?? []).map((q) => `"${oneLine(q.quote, 300)}" (${oneLine(q.pageLabel, 60)} page)`),
  }));
  const measure = oneLine(b.measureFirst, 300);
  const build = oneLine(b.buildFirst, 300);
  const risks = b.risks.map((r) => oneLine(r, 200));
  const subject = `${test}${i.optIn ? '[Opt-in]' : '[No offers]'} Agent blueprint: ${domain}`;
  const answerLines = qa.map((q) => `- ${q.question} ${q.answer}`).join('\n');
  const foundLines = found.flatMap((f) => [`- ${f.label}: ${f.finding}`, ...f.quotes.map((q) => `  ${q}`)]).join('\n');
  const riskLines = risks.map((r) => `- ${r}`).join('\n');

  const text =
    [
      `${test}Agent blueprint: ${domain}`,
      `Website: ${url}\nMarketing emails: ${marketing}`,
      contact,
      `Idea: ${idea}`,
      `Their answers:\n${answerLines}`,
      `What the agents found:\n${foundLines}`,
      `Blueprint: ${title}\n${summary}`,
      nodes.map((s, n) => `${n + 1}. ${s}`).join('\n'),
      `Measure first: ${measure}`,
      `Risks:\n${riskLines}`,
      `Build first: ${build}`,
      INTERNAL_NOTE,
    ].join('\n\n') + '\n';

  const askedParts = [h2Html('What they asked about'), fieldsHtml([['Idea', e(idea)], ...qa.map((q): [string, string] => [q.question, e(q.answer)])])];
  const foundRows = found.map((f): [string, string] => [f.label, [e(f.finding), ...f.quotes.map(e)].join('<br>')]);
  const planFields: [string, string][] = [
    ['Measure first', e(measure)],
    ['Build first', e(build)],
  ];
  const html = shellHtml({
    title: subject,
    preheader: `${title} · ${summary}`,
    tag: 'Sales alert',
    blocks: [
      [eyebrowHtml(`Agent blueprint${i.test ? ' · Test' : ''}`), h1Html(domain, 30, url), fieldsHtml([['Marketing emails', e(marketing)]]), spacerHtml(10), pHtml(e(contact))].join(''),
      cardHtml(askedParts.join(''), '22px 20px 12px'),
      ...(foundRows.length ? [cardHtml(h2Html('What the agents found') + fieldsHtml(foundRows), '22px 20px 12px')] : []),
      cardHtml(h2Html(title) + pHtml(e(summary)) + numberedHtml(nodes) + spacerHtml(12) + fieldsHtml(planFields), '22px 20px 12px'),
      cardHtml(h2Html('Risks') + numberedHtml(risks), '22px 20px 10px'),
    ],
    footer: footerHtml('Offshorly website audit', INTERNAL_NOTE),
    fontOrigin: i.fontOrigin ?? null,
  });
  return { subject, text, html };
};

export interface SalesAlert {
  notify(lead: CrmLead, entry: AuditEntry): void;
  advanced(input: AdvancedAlertInput): void;
}

export type AlertLog = (level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown>) => void;

export interface SalesAlertOptions {
  mailer: Mailer;
  to: string;
  daily: DailyCounter;
  dailyMax: number;
  log: AlertLog;
  resultWaitMs?: number;
  now?: () => number;
  /** PUBLIC_ORIGIN, for the self-hosted fonts. */
  fontOrigin?: string | null;
}

export const createSalesAlert = (opts: SalesAlertOptions): SalesAlert => {
  const now = opts.now ?? Date.now;
  const seen = new Map<string, number>();
  const cap = opts.dailyMax - Math.ceil(opts.dailyMax * VISITOR_RESERVE);
  return {
    notify(lead, entry) {
      const t = now();
      const key = `${lead.emailHash}|${entry.report.domain}`;
      const until = seen.get(key);
      if (until !== undefined && until > t) return;
      seen.delete(key);
      seen.set(key, t + CRM_DEDUPE_TTL_MS);
      if (seen.size > SEEN_MAX) {
        for (const [k, exp] of seen) if (exp <= t || seen.size > SEEN_MAX) seen.delete(k);
      }
      const meta = { auditId: entry.report.auditId, emailHash: logHash(lead.emailHash) };
      void (async () => {
        const waitMs = opts.resultWaitMs ?? CRM_RESULT_WAIT_MS;
        const [buyerFit, ai] = await Promise.all([wait(entry.buyerFit, waitMs), wait(entry.ai, waitMs)]);
        if (opts.daily.used >= cap || !opts.daily.tryTake()) {
          seen.delete(key); // not sent: a later audit by the same lead may alert
          opts.log('warn', 'sales_alert', { ...meta, status: 'daily_cap' });
          return;
        }
        const msg = buildSalesAlert({ lead, report: entry.report, buyerFit, ai, fontOrigin: opts.fontOrigin ?? null, ...(entry.request ? { request: entry.request } : {}) });
        const result = await opts.mailer.send({
          to: opts.to,
          ...msg,
          idempotencyKey: createHash('sha256').update(`sales-alert:${lead.emailHash}|${entry.report.domain}`).digest('hex'),
        });
        if (!result.ok) seen.delete(key);
        opts.log(result.ok ? 'info' : 'warn', 'sales_alert', { ...meta, status: result.ok ? 'sent' : 'failed', ...(result.ok ? {} : { providerStatus: result.status, ...(result.errorName ? { providerError: result.errorName } : {}) }) });
      })().catch((err: unknown) => {
        seen.delete(key);
        opts.log('error', 'sales_alert', { ...meta, status: err instanceof Error ? err.name : 'error' });
      });
    },

    advanced(input) {
      const meta = { auditId: input.auditId, emailHash: logHash(input.emailHash) };
      void (async () => {
        if (opts.daily.used >= cap || !opts.daily.tryTake()) {
          opts.log('warn', 'sales_alert_advanced', { ...meta, status: 'daily_cap' });
          return;
        }
        const result = await opts.mailer.send({
          to: opts.to,
          ...buildAdvancedAlert({ ...input, fontOrigin: opts.fontOrigin ?? null }),
          idempotencyKey: createHash('sha256').update(`advanced-alert:${input.key}`).digest('hex'),
        });
        opts.log(result.ok ? 'info' : 'warn', 'sales_alert_advanced', { ...meta, status: result.ok ? 'sent' : 'failed' });
      })().catch((err: unknown) => {
        opts.log('error', 'sales_alert_advanced', { ...meta, status: err instanceof Error ? err.name : 'error' });
      });
    },
  };
};
