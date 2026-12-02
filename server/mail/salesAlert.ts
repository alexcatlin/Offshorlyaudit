import { createHash } from 'node:crypto';
import { REGIONS, type AiResult, type AuditReport, type AuditRequest, type BuyerFitResult } from '../../shared/types.js';
import { fixTexts, industryLabel, type CrmLead } from '../crm/summary.js';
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
}

const chipsOf = (request: AuditRequest | undefined): string[] =>
  [
    request?.businessType ? oneLine(request.businessType, 100) : '',
    request?.teamSize ? `${oneLine(request.teamSize, 20)} people` : '',
    request?.region ? REGIONS[request.region] : '',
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
  ...(c.timeSink ? [`What eats their week: "${c.timeSink}"`] : []),
  ...(c.industry ? [`Industry: ${c.industry.label} (${INDUSTRY_NOTE[c.industry.source]})`] : []),
  ...(c.tools.length ? [`Tools they use: ${c.tools.join(', ')}`] : []),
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
  ...(c.industry ? [['Industry', `${e(c.industry.label)} <span style="font-weight:400;color:${C.muted}">&middot; ${INDUSTRY_NOTE[c.industry.source]}</span>`] as [string, string]] : []),
  ...(c.tools.length ? [['Tools they use', `<div style="padding-top:4px">${c.tools.map(chipHtml).join('')}</div>`] as [string, string]] : []),
];

const businessHtml = (c: AlertCtx): string => {
  const rows = fieldRowsOf(c);
  if (!c.timeSink && !rows.length) return '';
  const parts = [h2Html('The business')];
  if (c.timeSink) parts.push(eyebrowHtml('What eats their week', C.muted, 11), spacerHtml(8), quoteHtml(c.timeSink));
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

export interface SalesAlert {
  notify(lead: CrmLead, entry: AuditEntry): void;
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
  };
};
