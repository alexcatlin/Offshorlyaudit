// The report email (Amendment 5 Phase 4). Pure: server-owned wording only. No model prose, no site
// quotes, no idea titles, no remote images except the first-party header wordmark, no open or click tracking. No booking CTA either
// (a one-off service message under PECR), except when the visitor ticked "Email me occasional
// ideas and offers": the caller then passes `bookingUrl`. Every interpolated value is escaped
// in the HTML part.
import { CTA } from '../../shared/services.js';
import type { AuditReport } from '../../shared/types.js';
import { buttonHtml, C, darkCardHtml, escapeHtml as e, eyebrowHtml, FONT, BODY_FONT, fitFact, footerHtml, h1Html, h2Html, oneLine, pHtml, present, scoreBlockHtml, shellHtml, spacerHtml } from './layout.js';

export interface ReportEmailInput {
  domain: string;
  /** The share link (https, from PUBLIC_ORIGIN). */
  url: string;
  auditedAt: string;
  expiresAt: string;
  buyerFit: number | null;
  security: number | null;
  health: number | null;
  /** Number of AI ideas; null when the AI ideas are not available. */
  ideas: number | null;
  /** MAIL_FOOTER_LINE, or "Offshorly Ltd". */
  footerLine: string;
  /** The tagged booking link. Pass it only for a visitor who opted in to offers; absent = no booking line. */
  bookingUrl?: string;
  /** PUBLIC_ORIGIN, for the self-hosted fonts and the header wordmark. */
  fontOrigin?: string | null;
}

export interface ReportEmail {
  subject: string;
  text: string;
  html: string;
}

export { escapeHtml } from './layout.js';

/** "20 November 2026" (UTC); the raw string when unparseable. */
export const emailDate =(iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return oneLine(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** The fields of a settled report the email reads. */
export const reportEmailFields =(
  report: Pick<AuditReport, 'domain' | 'auditedAt' | 'buyerFit' | 'buyerFitStatus' | 'security' | 'health' | 'ai' | 'aiStatus'>,
): Pick<ReportEmailInput, 'domain' | 'auditedAt' | 'buyerFit' | 'security' | 'health' | 'ideas'> => ({
  domain: report.domain,
  auditedAt: report.auditedAt,
  buyerFit: (report.buyerFitStatus === 'ok' || report.buyerFitStatus === 'fixture') && report.buyerFit ? report.buyerFit.score : null,
  security: report.security.score,
  health: report.health.score,
  ideas: (report.aiStatus === 'ok' || report.aiStatus === 'fixture') && report.ai ? report.ai.opportunities.length : null,
});

export const BOOKING_HEADING = 'Talk it through with us';
export const bookingText = (): string =>
  "Book a free 30-minute call and we'll go through your report with you: what matters most, and what to tackle first.";

export const AI_SECTION_HEADING = 'Where AI can help';
const ideasTitle = (n: number): string => `AI ${n === 1 ? 'idea' : 'ideas'} for your business`;
const FOOTER_NOTE = 'We sent this once, because you asked us to email your audit report. Got a question? Just reply to this email.';
const FOOTER_LINES = ['Registered in England and Wales · Company no. 10575851', 'Registered office: 10 Foundry Road, Stamford, Lincs, PE9 2PY', '', FOOTER_NOTE];

interface EmailCtx {
  domain: string;
  url: string;
  audited: string;
  footer: string;
  booking: string;
  ideas: number;
  smallPrint: string;
}

const factLines = (input: ReportEmailInput, ctx: EmailCtx): string[] => [
  `Audited ${ctx.audited}`,
  ...present(input.buyerFit, fitFact),
  ...present(input.security, (n) => `Security: ${n}/100`),
  ...present(input.health, (n) => `Website health: ${n}/100`),
  ...(ctx.ideas ? [`${ideasTitle(ctx.ideas)}: ${ctx.ideas}`] : []),
];

const textPart = (input: ReportEmailInput, ctx: EmailCtx): string =>
  [
    `Your website audit for ${ctx.domain} is ready.`,
    `Open your report: ${ctx.url}`,
    factLines(input, ctx).join('\n'),
    ctx.smallPrint,
    ...(ctx.booking ? [`${BOOKING_HEADING}. ${bookingText()}\n${CTA.consultation.label}: ${ctx.booking}`] : []),
    [ctx.footer, ...FOOTER_LINES].join('\n'),
  ].join('\n\n') + '\n';

const preheaderOf = (input: ReportEmailInput, domain: string): string => {
  const labels = [
    ...present(input.buyerFit, (n) => `Customer fit ${n}`),
    ...present(input.security, (n) => `Security ${n}`),
    ...present(input.health, (n) => `Website health ${n}`),
  ];
  return labels.length ? `${labels.join(', ')}. Your full report is one click away.` : `Your audit report for ${domain} is ready.`;
};

const ideasTileHtml = (ideas: number): string =>
  ideas
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.tint}" style="background:${C.tint};border:1px solid ${C.border};border-radius:16px;border-collapse:separate"><tr>` +
      `<td width="56" valign="middle" align="center" style="width:56px;padding:14px 0 14px 14px;font-family:${FONT};font-size:36px;line-height:1;font-weight:600;color:${C.purpleText}">${ideas}</td>` +
      `<td valign="middle" style="padding:14px 14px 14px 12px"><div style="font-family:${FONT};font-size:16px;line-height:1.3;font-weight:600;color:${C.dark}">${e(ideasTitle(ideas))}</div>` +
      `<div style="font-family:${BODY_FONT};font-size:13px;line-height:1.45;color:${C.muted}">Under &ldquo;${e(AI_SECTION_HEADING)}&rdquo; in your report.</div></td></tr></table>`
    : '';

const withSpacer = (html: string): string[] => (html ? [html, spacerHtml(12)] : []);

const mainBlock = (input: ReportEmailInput, ctx: EmailCtx): string =>
  [
    eyebrowHtml('Your website audit'),
    h1Html(ctx.domain, 30, ctx.url, false),
    pHtml(e(`Audited ${ctx.audited}`), { size: 14, colour: C.muted, margin: '0 0 16px' }),
    pHtml(e(`Thanks for trying the audit. Here's how your website scored. The full report explains each score and lists what to fix first.`), { size: 16, margin: '0 0 20px' }),
    ...withSpacer(scoreBlockHtml({ fit: input.buyerFit, security: input.security, health: input.health })),
    ...withSpacer(ideasTileHtml(ctx.ideas)),
    spacerHtml(12),
    buttonHtml(ctx.url, 'Open your report'),
    pHtml(e(ctx.smallPrint), { size: 13, colour: C.muted, margin: '14px 0 0' }),
  ].join('');

const bookingCardHtml = (booking: string): string =>
  booking
    ? darkCardHtml(
        h2Html(BOOKING_HEADING, '#ffffff', 22) + pHtml(e(bookingText()), { colour: C.onDark, margin: '0 0 18px' }) + buttonHtml(booking, CTA.consultation.label, 'onDark'),
        '22px 20px 24px',
        true,
      )
    : '';

export const buildReportEmail = (input: ReportEmailInput): ReportEmail => {
  const domain = oneLine(input.domain);
  const expiry = emailDate(input.expiresAt);
  const ctx: EmailCtx = {
    domain,
    url: oneLine(input.url),
    audited: emailDate(input.auditedAt),
    footer: oneLine(input.footerLine),
    booking: input.bookingUrl ? oneLine(input.bookingUrl) : '',
    ideas: input.ideas !== null && input.ideas >= 1 ? input.ideas : 0,
    smallPrint: `Your report stays online until ${expiry}. Anyone with the link can open it, so share it only with people you'd want to see it.`,
  };
  const subject = `Your website audit for ${domain}`;
  const bookingCard = bookingCardHtml(ctx.booking);
  const html = shellHtml({
    title: subject,
    preheader: preheaderOf(input, domain),
    tag: 'Website audit',
    blocks: [mainBlock(input, ctx), ...(bookingCard ? [bookingCard] : [])],
    footer: footerHtml(ctx.footer, ...FOOTER_LINES),
    fontOrigin: input.fontOrigin ?? null,
  });
  return { subject, text: textPart(input, ctx), html };
};
