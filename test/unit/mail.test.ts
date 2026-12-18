// Amendment 5 Phase 4: the report email body, the Resend adapter (fake fetch, no network) and
// the MAIL_* configuration.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { ConfigError, DEFAULT_MAIL_FOOTER, loadConfig, parseMailFrom, sanitiseFooterLine } from '../../server/config.js';
import { CTA } from '../../shared/services.js';
import { BODY_FONT, buttonHtml, escapeHtml, FONT, oneLine, scoreBarHtml, scoreBlockHtml, shellHtml } from '../../server/mail/layout.js';
import { BOOKING_HEADING, bookingText, buildReportEmail, reportEmailFields } from '../../server/mail/reportEmail.js';
import type { ReportEmailInput } from '../../server/mail/reportEmail.js';
import { createResendMailer, MAIL_TIMEOUT_MS, parseRetryAfter, RESEND_ENDPOINT, RESEND_REPLY_TO_FIELD } from '../../server/mail/resend.js';
import type { MailFetch } from '../../server/mail/resend.js';
import type { MailMessage } from '../../server/mail/types.js';
import { sampleAi, sampleBuyerFit } from './_appMock.js';

const input = (over: Partial<ReportEmailInput> = {}): ReportEmailInput => ({
  domain: 'acme.example',
  url: 'https://audit.example/r/AAAAAAAAAAAAAAAAAAAAAA',
  auditedAt: '2026-11-20T10:00:00Z',
  expiresAt: '2026-12-20T10:00:00Z',
  buyerFit: 62,
  security: 45,
  health: 83,
  ideas: 3,
  footerLine: 'Offshorly Ltd',
  ...over,
});

const URL_ = 'https://audit.example/r/AAAAAAAAAAAAAAAAAAAAAA';
const BOOKING = 'https://cal.com/offshorly/30min?utm_source=offshorly-audit&utm_medium=email&utm_content=report-email';
const BOOKING_ESCAPED = 'https://cal.com/offshorly/30min?utm_source=offshorly-audit&amp;utm_medium=email&amp;utm_content=report-email';
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

describe('reportEmail', () => {
  it('subject and plain text per spec, footer last', () => {
    const e = buildReportEmail(input({ bookingUrl: BOOKING }));
    expect(e.subject).toBe('Your website audit for acme.example');
    expect(e.text).toBe(
      [
        'Your website audit for acme.example is ready.',
        `Open your report: ${URL_}`,
        'Audited 20 November 2026\nCustomer fit: 62/100 (Credible, with gaps this customer will notice)\nSecurity: 45/100\nWebsite health: 83/100\nAI ideas for your business: 3',
        "Your report stays online until 20 December 2026. Anyone with the link can open it, so share it only with people you'd want to see it.",
        `${BOOKING_HEADING}. ${bookingText()}\n${CTA.consultation.label}: ${BOOKING}`,
        'Offshorly Ltd\nRegistered in England and Wales · Company no. 10575851\nRegistered office: 10 Foundry Road, Stamford, Lincs, PE9 2PY\n\nWe sent this once, because you asked us to email your audit report. Got a question? Just reply to this email.',
      ].join('\n\n') + '\n',
    );
  });

  it('plain text: score and booking lines only when present', () => {
    const e = buildReportEmail(input({ buyerFit: null, security: null, health: 83, ideas: null }));
    expect(e.text).toContain('Audited 20 November 2026\nWebsite health: 83/100\n\n');
    expect(e.text).not.toMatch(/Customer fit|Security|AI idea|consultation|Talk it through/i);
    expect(buildReportEmail(input({ ideas: 1 })).text).toContain('AI idea for your business: 1');
  });

  it('preheader lists present scores; falls back when none', () => {
    const pre = (h: string) => h.slice(h.indexOf('opacity:0'), h.indexOf('</div>', h.indexOf('opacity:0')));
    expect(pre(buildReportEmail(input()).html)).toContain('Customer fit 62, Security 45, Website health 83. Your full report is one click away.');
    expect(pre(buildReportEmail(input({ buyerFit: null, health: null })).html)).toContain('Security 45. Your full report is one click away.');
    expect(pre(buildReportEmail(input({ buyerFit: null, security: null, health: null })).html)).toContain('Your audit report for acme.example is ready.');
  });

  it('escapes the domain and footer in the HTML part', () => {
    const e = buildReportEmail(input({ domain: '<b>evil</b>.example"', footerLine: 'A & B <Ltd>' }));
    expect(e.html).not.toContain('<b>evil</b>');
    expect(e.html).toContain('&lt;b&gt;evil&lt;/b&gt;.example&quot;');
    expect(e.html).toMatch(/<h1 [^>]*><a [^>]*>&lt;b&gt;evil&lt;\/b&gt;\.example&quot;<\/a><\/h1>/);
    expect(e.html).toContain('A &amp; B &lt;Ltd&gt;');
  });

  it('HTML copy: header tag, eyebrow, H1 with word-break, meta, lead, button, single expiry', () => {
    const html = buildReportEmail(input()).html;
    expect(html).toMatch(/letter-spacing:0\.54px;color:#b9b9c0">Website audit<\/td>/);
    expect(html).toMatch(/>Your website audit<\/div>/);
    expect(html).toMatch(/<h1 [^>]*font-size:30px[^>]*word-break:break-word;overflow-wrap:anywhere"><a href="https:\/\/audit\.example\/r\/AAAAAAAAAAAAAAAAAAAAAA" style="color:#1c1c22;text-decoration:none">acme\.example<\/a><\/h1>/);
    expect(html).toContain('>Audited 20 November 2026</p>');
    const intro = "Thanks for trying the audit. Here&#39;s how your website scored. The full report explains each score and lists what to fix first.";
    expect(html).toContain(intro);
    expect(intro).not.toContain('acme.example');
    expect(html).toMatch(/<td align="center" bgcolor="#5b43d6"[^>]*><a href="https:\/\/audit\.example\/r\/AAAAAAAAAAAAAAAAAAAAAA" style="display:block;text-align:center;padding:14px 22px;font-family:'Urbanist'[^>]*font-size:16px[^>]*>Open your report<\/a>/);
    expect(count(html, '20 December 2026')).toBe(1);
    expect(html).toContain('Your report stays online until 20 December 2026. Anyone with the link can open it');
    expect(html).not.toMatch(/Copy this link|Button not working|link works until|Every check, what we found/);
    expect(count(html, URL_)).toBe(2);
  });

  it('footer: centred under a border-top hairline; name bold Urbanist muted, registered lines, blank line, then the note; no spacer rule', () => {
    const html = buildReportEmail(input()).html;
    expect(html).toContain('<td align="center" style="border-top:1px solid #dfe1e5;padding:20px 20px 0;text-align:center"><p style="margin:0;');
    expect(html).toContain(
      '<span style="font-family:\'Urbanist\',\'Avenir Next\',Roboto,\'Segoe UI\',Arial,Helvetica,sans-serif;font-size:13px;font-weight:700;color:#64646e">Offshorly Ltd</span><br>Registered in England and Wales · Company no. 10575851<br>Registered office: 10 Foundry Road, Stamford, Lincs, PE9 2PY<br><br>We sent this once, because you asked us to email your audit report. Got a question? Just reply to this email.</p>',
    );
    expect(html).not.toContain('height="1"');
    expect(html).not.toContain("one-off email");
  });

  it('fonts: self-hosted @font-face on PUBLIC_ORIGIN, never Google; MSO Arial override', () => {
    const html = buildReportEmail(input({ fontOrigin: 'https://audit.example' })).html;
    expect(html).not.toMatch(/googleapis|gstatic|<link /);
    for (const f of ['inter-latin-400', 'inter-latin-500', 'inter-latin-600', 'urbanist-latin-500', 'urbanist-latin-600', 'urbanist-latin-700']) {
      expect(html).toContain(`src:url('https://audit.example/fonts/${f}-normal.woff2') format('woff2')`);
    }
    expect(html.match(/@font-face/g)).toHaveLength(6);
    expect(html.match(/url\('([^']+)'\)/g)?.every((u) => u.startsWith("url('https://audit.example/fonts/"))).toBe(true);
    // No origin, or not https: no @font-face at all (never a relative URL); stacks fall back to system fonts.
    for (const fontOrigin of [undefined, null, 'http://audit.example', "https://x.test');x"]) {
      expect(buildReportEmail(input({ fontOrigin })).html).not.toMatch(/@font-face|url\(/);
    }
    expect(html).toContain('<!--[if mso]><style>body,table,td,p,div,span,a,h1,h2,h3{font-family:Arial,Helvetica,sans-serif !important}</style><![endif]-->');
    expect(html).toContain(`font-family:${FONT}`);
    expect(FONT).toBe("'Urbanist','Avenir Next',Roboto,'Segoe UI',Arial,Helvetica,sans-serif");
    expect(BODY_FONT).toBe("'Inter',-apple-system,BlinkMacSystemFont,Roboto,'Segoe UI',Arial,Helvetica,sans-serif");
    expect(html).toContain(`font-family:${BODY_FONT}`);
    expect(FONT + BODY_FONT).not.toContain('"');
    expect(html).not.toContain("'Urbanist','Inter'");
  });

  it('header wordmark: one first-party <img> on PUBLIC_ORIGIN; live text otherwise; PNG matches attrs', () => {
    const html = buildReportEmail(input({ fontOrigin: 'https://audit.example', bookingUrl: BOOKING })).html;
    const imgs = html.match(/<img [^>]*>/g) ?? [];
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toContain('src="https://audit.example/offshorly-wordmark.png"');
    expect(imgs[0]).toContain('alt="Offshorly"');
    expect(imgs[0]).toContain('style="display:block;border:0;');
    const dims = /width="(\d+)" height="(\d+)"/.exec(imgs[0]!);
    const w = Number(dims?.[1]);
    const h = Number(dims?.[2]);
    expect(h).toBe(44);
    const png = readFileSync(fileURLToPath(new URL('../../public/offshorly-wordmark.png', import.meta.url)));
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([2 * w, 2 * h]);
    expect(png[25]).toBe(2);
    const hostOf = (m: RegExpMatchArray): string => new URL(m[1]!.replaceAll('&amp;', '&')).host;
    expect([...html.matchAll(/src="(https?:[^"]+)"/g)].map(hostOf)).toEqual(['audit.example']);
    expect(new Set([...html.matchAll(/href="(https?:[^"]+)"/g)].map(hostOf))).toEqual(new Set(['audit.example', 'cal.com']));
    expect(html).not.toContain('>Offshorly</td>');
    for (const fontOrigin of [undefined, null, 'http://audit.example', "https://x.test');x", 'https://x.test"><b>']) {
      const plain = buildReportEmail(input({ fontOrigin })).html;
      expect(plain).not.toMatch(/<img|src=/);
      expect(plain).toContain('>Offshorly</td>');
    }
  });

  it('customer fit card: dark, 64px number, band line from scoreBand, white not gradient text', () => {
    const html = buildReportEmail(input({ buyerFit: 62 })).html;
    expect(html).toContain('bgcolor="#1c1c22" style="background:#1c1c22;border-radius:16px;border-collapse:separate"');
    expect(html).toMatch(/font-size:64px[^>]*color:#ffffff">62<span[^>]*>&nbsp;&nbsp;out of 100<\/span>/);
    expect(html).toContain('>Credible, with gaps this customer will notice</div>');
    expect(html).toContain('bgcolor="#393939"');
    expect(html).not.toContain('background-clip');
  });

  it('customer fit card omitted when fit is null', () => {
    const html = buildReportEmail(input({ buyerFit: null })).html;
    expect(html).not.toContain('out of 100');
    expect(html).not.toContain('font-size:64px');
    expect(html).not.toContain('bgcolor="#393939"');
    expect(html).toContain('>Security</div>');
  });

  it('score tiles: two-up 50/50 with 6px padding; a lone tile goes full width', () => {
    const two = scoreBlockHtml({ fit: null, security: 45, health: 83 });
    expect(two).toContain('<td width="50%" valign="top" style="padding-right:6px">');
    expect(two).toContain('<td width="50%" valign="top" style="padding-left:6px">');
    expect(two).toMatch(/font-size:36px[^>]*>45<span[^>]*>&nbsp;\/100<\/span>/);
    for (const only of [scoreBlockHtml({ fit: null, security: 45, health: null }), scoreBlockHtml({ fit: null, security: null, health: 83 })]) {
      expect(only).not.toContain('width="50%"');
      expect(only.match(/\/100<\/span>/g)).toHaveLength(1);
    }
    expect(scoreBlockHtml({ fit: null, security: null, health: null })).toBe('');
  });

  it('score bar: brand gradient fill over purple bgcolor, track fills the rest, 0 omits fill, 100 omits track', () => {
    const html = buildReportEmail(input()).html;
    expect(html).toContain('<td width="62%" height="6" bgcolor="#7f67f6" style="height:6px;line-height:6px;font-size:0;mso-line-height-rule:exactly;background:#7f67f6;background-image:linear-gradient(88deg');
    expect(html).toContain('width="45%"');
    expect(html).toContain('width="83%"');
    expect(html.match(/bgcolor="#ececf3"/g)).toHaveLength(2);
    const zero = scoreBarHtml(0, '#ececf3');
    expect(zero).not.toContain('width="0%"');
    expect(zero.match(/<td [^>]*height="6"/g)).toHaveLength(1);
    const full = scoreBarHtml(100, '#ececf3');
    expect(full).toContain('width="100%"');
    expect(full).not.toContain('#ececf3');
    expect(scoreBarHtml(250, '#ececf3')).toContain('width="100%"');
    expect(scoreBarHtml(-4, '#ececf3')).not.toContain('bgcolor="#7f67f6"');
    expect(html).not.toMatch(/#5dd9b3"|bgcolor="#4da1ff"|bgcolor="#e74c3c"/);
  });

  it('AI ideas tile: plural, singular, omitted for 0 and null', () => {
    const three = buildReportEmail(input({ ideas: 3 })).html;
    expect(three).toMatch(/color:#5b43d6">3<\/td>/);
    expect(three).toContain('>AI ideas for your business</div>');
    expect(three).toContain('Under &ldquo;Where AI can help&rdquo; in your report.');
    expect(three).toContain('bgcolor="#f9f9fe" style="background:#f9f9fe;border:1px solid #dfe1e5;border-radius:16px');
    const one = buildReportEmail(input({ ideas: 1 })).html;
    expect(one).toContain('>AI idea for your business</div>');
    for (const ideas of [0, null]) {
      const m = buildReportEmail(input({ ideas }));
      expect(`${m.text}${m.html}`).not.toMatch(/AI idea|Where AI can help/);
    }
  });

  it('no images, no tracking, no src or url(, no <link>; only the share and booking hosts are linked', () => {
    const e = buildReportEmail(input({ bookingUrl: BOOKING }));
    expect(e.html).not.toMatch(/<img|<script|pixel|@import|url\(|src=|<link /i);
    expect(e.html.replaceAll(BOOKING_ESCAPED, '')).not.toMatch(/utm_/);
    const hrefs = [...e.html.matchAll(/(?:href|src)="(https?:[^"]+)"/g)].map((m) => new URL(m[1]!.replaceAll('&amp;', '&')).host);
    expect(new Set(hrefs)).toEqual(new Set(['audit.example', 'cal.com']));
  });

  it('booking card only with a bookingUrl; dark with gradient strip, on-dark button, CTA label', () => {
    const plain = buildReportEmail(input());
    expect(`${plain.text}${plain.html}`).not.toMatch(/Talk it through|consultation|book a|calendly|cal\.com/i);
    const e = buildReportEmail(input({ bookingUrl: BOOKING }));
    expect(count(e.html, `href="${BOOKING_ESCAPED}"`)).toBe(1);
    expect(e.html).toContain(escapeHtml(bookingText()));
    expect(`${e.text}${e.html}`).not.toMatch(/developer/i);
    const html = e.html;
    expect(html.indexOf('>Open your report</a>')).toBeLessThan(html.indexOf(BOOKING_HEADING));
    expect(html.indexOf(BOOKING_HEADING)).toBeLessThan(html.indexOf('We sent this once'));
    const card = html.slice(html.indexOf(BOOKING_HEADING));
    expect(card).toContain(`>${CTA.consultation.label}</a>`);
    expect(card).toMatch(/<td align="center" bgcolor="#ffffff"[^>]*><a [^>]*color:#1c1c22">Book a free 30-minute consultation<\/a>/);
    const cardTable = html.slice(html.lastIndexOf('<table', html.lastIndexOf('<table', html.indexOf(BOOKING_HEADING)) - 1), html.indexOf(BOOKING_HEADING));
    expect(cardTable).toContain('bgcolor="#1c1c22"');
    expect(cardTable).toContain('height="3"');
    expect(cardTable).toContain('border-radius:16px');
    expect(html).toContain('padding:22px 20px 24px"><h2');
  });

  it('H1 escapes a hostile domain inside the report link', () => {
    const e = buildReportEmail(input({ domain: '<i>x</i>.example', bookingUrl: BOOKING }));
    expect(e.html).not.toContain('<i>x</i>');
    expect(e.html).toMatch(/<h1 [^>]*><a href="[^"]+" style="[^"]*">&lt;i&gt;x&lt;\/i&gt;\.example<\/a><\/h1>/);
    expect(bookingText()).not.toContain('example');
  });

  it('contains no model prose: no opportunity titles, summaries or quotes', () => {
    const ai = sampleAi();
    const report = {
      domain: 'acme.example',
      auditedAt: '2026-11-20T10:00:00Z',
      aiStatus: 'ok' as const,
      ai,
      buyerFitStatus: 'ok' as const,
      buyerFit: sampleBuyerFit(),
      security: { score: 70, checks: [] },
      health: { score: null, checks: [], measuredByGoogle: false },
    };
    const e = buildReportEmail({ ...reportEmailFields(report), url: 'https://audit.example/r/x', expiresAt: '2026-12-20T10:00:00Z', footerLine: 'Offshorly Ltd' });
    const all = `${e.subject}${e.text}${e.html}`;
    for (const o of ai.opportunities) expect(all).not.toContain(o.title);
    expect(all).not.toContain(ai.business.summary);
    expect(all).not.toContain(sampleBuyerFit().verdict.summary);
    expect(e.text).toContain('AI idea for your business: 1');
  });

  it('omits null scores and the ideas count when AI is unavailable', () => {
    const e = buildReportEmail(input({ buyerFit: null, health: null, ideas: null }));
    expect(e.text).toContain('Security: 45/100');
    expect(e.text).not.toMatch(/Customer fit:|Website health:|AI idea/);
    const none = buildReportEmail(input({ buyerFit: null, security: null, health: null, ideas: null }));
    expect(none.text).not.toContain('/100');
    expect(reportEmailFields({
      domain: 'a.example',
      auditedAt: 'x',
      aiStatus: 'unavailable',
      buyerFitStatus: 'unavailable',
      security: { score: 50, checks: [] },
      health: { score: 60, checks: [], measuredByGoogle: false },
    })).toMatchObject({ buyerFit: null, ideas: null, security: 50, health: 60 });
  });
});

describe('mail layout', () => {
  it('buttonHtml escapes href and label', () => {
    const html = buttonHtml('https://x.example/?a=1&b="2"', '<b>Go</b>');
    expect(html).toContain('href="https://x.example/?a=1&amp;b=&quot;2&quot;"');
    expect(html).toContain('&lt;b&gt;Go&lt;/b&gt;');
    expect(html).not.toContain('<b>');
  });

  it('buttonHtml: full-width bulletproof table; solid and on-dark variants', () => {
    const solid = buttonHtml('https://x.example/', 'Go');
    expect(solid).toContain('width="100%"');
    expect(solid).toContain('bgcolor="#5b43d6"');
    expect(solid).toContain('mso-padding-alt:14px 22px');
    expect(solid).toContain('display:block;text-align:center;padding:14px 22px;font-family:\'Urbanist\'');
    expect(solid).toContain('color:#ffffff');
    const dark = buttonHtml('https://x.example/', 'Go', 'onDark');
    expect(dark).toContain('bgcolor="#ffffff"');
    expect(dark).toContain('color:#1c1c22');
  });

  it('shellHtml escapes title, preheader and tag; MSO ghost table, header table, gradient strip, card stack', () => {
    const html = shellHtml({ title: '<t>', preheader: '<p>', tag: '<g>', blocks: ['BODY', 'CARD'], footer: 'FOOT' });
    expect(html).toContain('&lt;t&gt;');
    expect(html).toContain('&lt;p&gt;');
    expect(html).toContain('&lt;g&gt;');
    expect(html).not.toMatch(/<t>|<p>|<g>/);
    expect(html).toContain('<!--[if mso]><table');
    expect(html).toContain('<!--[if mso]></td></tr></table><![endif]-->');
    expect(html).toContain('bgcolor="#1c1c22"');
    expect(html).toContain('bgcolor="#7f67f6"');
    expect(html).toContain('mso-hide:all');
    expect(html).toContain('padding:16px 20px');
    expect(html).toContain('>Offshorly</td>');
    expect(html).toContain('<td height="4" bgcolor="#7f67f6" style="height:4px;line-height:4px;font-size:0;mso-line-height-rule:exactly');
    expect(html).toContain('padding:28px 20px 24px">BODY</td>');
    expect(html).toContain('<tr><td style="padding-top:12px">CARD</td></tr>');
    expect(html).toContain('<tr><td style="padding-top:28px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="border-top:1px solid #dfe1e5;padding:20px 20px 0;text-align:center">FOOT</td></tr></table></td></tr>');
    expect(html).toContain('<meta name="color-scheme" content="light">');
    expect(html.match(/&zwnj;&nbsp;/g)).toHaveLength(30);
    expect(html).toContain('&lt;p&gt;&zwnj;&nbsp;');
    expect(html).not.toContain('rgba(');
    expect(html).not.toMatch(/margin:-/);
  });

  it('oneLine strips C0/C1/U+2028/U+2029 and caps with an ellipsis', () => {
    expect(oneLine('a\u0000b\u0085c d e\nf')).toBe('a b c d e f');
    expect(oneLine('a b c\t\v\f\rd\u0008e\u000ef')).toBe('a b c d e f');
    expect(oneLine('  abcdef  ', 4)).toBe('abc…');
    expect(oneLine('abc', 3)).toBe('abc');
  });
});

// ---------- Resend adapter ----------

const MESSAGE: MailMessage = {
  to: 'Visitor@Acme.example',
  subject: 'Your website audit for acme.example',
  text: 'text body',
  html: '<p>html body</p>',
  idempotencyKey: 'a'.repeat(64),
};

interface Call {
  url: string;
  init: Parameters<MailFetch>[1];
}

const fakeFetch = (responses: (Response | Error)[]) => {
  const calls: Call[] = [];
  const impl: MailFetch = async (url, init) => {
    calls.push({ url, init });
    const r = responses.shift();
    if (!r) throw new Error('no more responses');
    if (r instanceof Error) throw r;
    return r;
  };
  return { impl, calls };
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const mailer = (f: MailFetch, over: { replyTo?: string | null } = {}) => {
  const sleeps: number[] = [];
  const m = createResendMailer({
    apiKey: 're_test_key_123',
    from: 'Offshorly audit <audit@mail.offshorly.com>',
    replyTo: over.replyTo === undefined ? 'hello@offshorly.com' : over.replyTo,
    userAgent: 'offshorly-audit/0.0.0-test',
    fetchImpl: f,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { m, sleeps };
};

describe('Resend adapter', () => {
  it('request shape per the verified docs: endpoint, Bearer, User-Agent, Idempotency-Key, snake_case reply_to', async () => {
    const f = fakeFetch([json(200, { id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' })]);
    const { m } = mailer(f.impl);
    expect(await m.send(MESSAGE)).toEqual({ ok: true });
    expect(f.calls).toHaveLength(1);
    const { url, init } = f.calls[0]!;
    expect(url).toBe(RESEND_ENDPOINT);
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers.authorization).toBe('Bearer re_test_key_123');
    expect(init.headers['user-agent']).toBe('offshorly-audit/0.0.0-test');
    expect(init.headers['idempotency-key']).toBe('a'.repeat(64));
    expect(init.headers['content-type']).toBe('application/json');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(init.body) as Record<string, unknown>;
    expect(RESEND_REPLY_TO_FIELD).toBe('reply_to');
    expect(body).toEqual({
      from: 'Offshorly audit <audit@mail.offshorly.com>',
      to: ['Visitor@Acme.example'],
      subject: MESSAGE.subject,
      html: MESSAGE.html,
      text: MESSAGE.text,
      reply_to: 'hello@offshorly.com',
    });
    expect(MAIL_TIMEOUT_MS).toBe(10_000);
  });

  it('omits reply_to when not configured', async () => {
    const f = fakeFetch([json(200, { id: 'x' })]);
    await mailer(f.impl, { replyTo: null }).m.send(MESSAGE);
    expect(JSON.parse(f.calls[0]!.init.body)).not.toHaveProperty('reply_to');
  });

  it('429 with retry-after ≤ 3 s → waits and retries once with the same Idempotency-Key', async () => {
    const f = fakeFetch([json(429, { name: 'rate_limit_exceeded' }, { 'retry-after': '1' }), json(200, { id: 'x' })]);
    const { m, sleeps } = mailer(f.impl);
    expect(await m.send(MESSAGE)).toEqual({ ok: true });
    expect(f.calls).toHaveLength(2);
    expect(sleeps).toEqual([1000]);
    expect(f.calls[1]!.init.headers['idempotency-key']).toBe(f.calls[0]!.init.headers['idempotency-key']);
  });

  it('429 without retry-after, or asking for longer than 3 s, is not retried (likely a quota)', async () => {
    for (const headers of [{}, { 'retry-after': '3600' }] as Record<string, string>[]) {
      const f = fakeFetch([json(429, { message: 'quota' }, headers)]);
      expect(await mailer(f.impl).m.send(MESSAGE)).toEqual({ ok: false, status: 429 });
      expect(f.calls).toHaveLength(1);
    }
  });

  it('5xx and network errors retry once; a second failure reports the last status', async () => {
    const a = fakeFetch([json(503, {}), json(200, { id: 'x' })]);
    expect(await mailer(a.impl).m.send(MESSAGE)).toEqual({ ok: true });
    expect(a.calls).toHaveLength(2);
    const b = fakeFetch([new Error('connect ECONNREFUSED https://api.resend.com/emails'), new Error('again')]);
    expect(await mailer(b.impl).m.send(MESSAGE)).toEqual({ ok: false, status: 'network' });
    expect(b.calls).toHaveLength(2);
    const c = fakeFetch([json(500, {}), json(502, {})]);
    expect(await mailer(c.impl).m.send(MESSAGE)).toEqual({ ok: false, status: 502 });
  });

  it('400, 403, 422 and 409 (idempotency conflicts) are final: no retry', async () => {
    for (const status of [400, 403, 409, 422]) {
      const f = fakeFetch([json(status, { name: 'invalid_idempotent_request', message: 'Visitor@Acme.example' })]);
      expect(await mailer(f.impl).m.send(MESSAGE)).toEqual({ ok: false, status, errorName: 'invalid_idempotent_request' });
      expect(f.calls).toHaveLength(1);
    }
  });

  it('a failed send without a name carries no message and logs nothing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const result = await mailer(fakeFetch([json(422, { message: 'The to field contains Visitor@Acme.example' })]).impl).m.send(MESSAGE);
    expect(result).toEqual({ ok: false, status: 422 });
    expect(JSON.stringify(result)).not.toContain('@');
    expect(log).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    log.mockRestore();
    info.mockRestore();
    warn.mockRestore();
  });

  it('a 2xx body is never read', async () => {
    const res = json(200, { id: 'x' });
    const text = vi.spyOn(res, 'text');
    const jsonSpy = vi.spyOn(res, 'json');
    expect(await mailer(fakeFetch([res]).impl).m.send(MESSAGE)).toEqual({ ok: true });
    expect(text).not.toHaveBeenCalled();
    expect(jsonSpy).not.toHaveBeenCalled();
  });

  it('a failed send surfaces only the error name, never the message', async () => {
    const result = await mailer(fakeFetch([json(422, { name: 'validation_error', message: 'bad address Visitor@Acme.example' })]).impl).m.send(MESSAGE);
    expect(result).toEqual({ ok: false, status: 422, errorName: 'validation_error' });
    expect(JSON.stringify(result)).not.toContain('@');
  });

  it('after a retry the last attempt’s name is reported', async () => {
    const f = fakeFetch([json(503, { name: 'application_error' }), json(500, { name: 'internal_server_error' })]);
    expect(await mailer(f.impl).m.send(MESSAGE)).toEqual({ ok: false, status: 500, errorName: 'internal_server_error' });
  });

  it('a non-JSON error body gives no name and does not throw', async () => {
    const res = new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
    const f = fakeFetch([res, new Response('<html>again</html>', { status: 502, headers: { 'content-type': 'text/html' } })]);
    expect(await mailer(f.impl).m.send(MESSAGE)).toEqual({ ok: false, status: 502 });
  });

  it.each(['Visitor@Acme.example', 'a\nb', 'x'.repeat(65), 'Validation_Error', 123, {}])('hostile error name %j is dropped', async (name) => {
    const result = await mailer(fakeFetch([json(422, { name })]).impl).m.send(MESSAGE);
    expect(result).toEqual({ ok: false, status: 422 });
  });

  it('a network failure has no error name', async () => {
    const f = fakeFetch([new Error('a'), new Error('b')]);
    expect(await mailer(f.impl).m.send(MESSAGE)).toEqual({ ok: false, status: 'network' });
  });

  it('parseRetryAfter: seconds only', () => {
    expect(parseRetryAfter('2')).toBe(2000);
    expect(parseRetryAfter('0.5')).toBe(500);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter('Wed, 21 Oct 2026 07:28:00 GMT')).toBeNull();
  });
});

// ---------- Config ----------

const MAIL_ENV = {
  MAIL_PROVIDER: 'resend',
  MAIL_API_KEY: 're_key',
  MAIL_FROM: 'Offshorly audit <audit@mail.offshorly.com>',
  MAIL_REPLY_TO: 'hello@offshorly.com',
  PUBLIC_ORIGIN: 'https://audit.offshorly.com',
};

describe('config: MAIL_*', () => {
  it('off by default with no warnings; daily max 90; footer "Offshorly Ltd"', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({ mailProvider: null, mailConfigured: false, mailDailyMax: 90, mailFooterLine: DEFAULT_MAIL_FOOTER });
    expect(DEFAULT_MAIL_FOOTER).toBe('Offshorly Ltd');
    expect(c.warnings).toEqual([]);
  });

  it('complete settings → configured', () => {
    const c = loadConfig(MAIL_ENV);
    expect(c).toMatchObject({
      mailProvider: 'resend',
      mailApiKey: 're_key',
      mailFrom: 'Offshorly audit <audit@mail.offshorly.com>',
      mailReplyTo: 'hello@offshorly.com',
      mailConfigured: true,
    });
    expect(c.warnings).toEqual([]);
  });

  it('production with an http PUBLIC_ORIGIN → mail off plus a warning (no boot failure)', () => {
    const c = loadConfig({ ...MAIL_ENV, NODE_ENV: 'production', PUBLIC_ORIGIN: 'http://audit.offshorly.com' });
    expect(c.mailConfigured).toBe(false);
    expect(c.warnings.join(' ')).toMatch(/PUBLIC_ORIGIN must be an https origin/);
    expect(loadConfig({ ...MAIL_ENV, PUBLIC_ORIGIN: '' }).mailConfigured).toBe(false);
  });

  it('missing key or unparseable From → off with a warning; values never in the warning', () => {
    const noKey = loadConfig({ ...MAIL_ENV, MAIL_API_KEY: '' });
    expect(noKey.mailConfigured).toBe(false);
    expect(noKey.warnings.join(' ')).toMatch(/MAIL_API_KEY/);
    const badFrom = loadConfig({ ...MAIL_ENV, MAIL_FROM: 'not an address' });
    expect(badFrom.mailConfigured).toBe(false);
    expect(badFrom.warnings.join(' ')).toMatch(/MAIL_FROM/);
    expect(badFrom.warnings.join(' ')).not.toContain('not an address');
    const badReply = loadConfig({ ...MAIL_ENV, MAIL_REPLY_TO: 'nope' });
    expect(badReply.mailConfigured).toBe(true);
    expect(badReply.mailReplyTo).toBeNull();
    expect(badReply.warnings.join(' ')).toMatch(/MAIL_REPLY_TO/);
    expect(loadConfig({ ...MAIL_ENV }).warnings.join(' ')).not.toContain('re_key');
  });

  it('unknown provider → mail off plus a warning (no boot failure); MAIL_DAILY_MAX is range-checked', () => {
    for (const env of [{ MAIL_PROVIDER: 'postmark' }, { ...MAIL_ENV, MAIL_PROVIDER: 'postmark', NODE_ENV: 'production' }]) {
      const c = loadConfig(env);
      expect(c).toMatchObject({ mailProvider: null, mailConfigured: false });
      expect(c.warnings.join(' ')).toMatch(/MAIL_PROVIDER must be resend or empty: report email is off/);
    }
    expect(loadConfig({ MAIL_DAILY_MAX: '10' }).mailDailyMax).toBe(10);
    expect(() => loadConfig({ MAIL_DAILY_MAX: '-1' })).toThrow(ConfigError);
  });

  it('SEARCH_PROVIDER: unknown value or fixture in production → search off plus a warning (no boot failure)', () => {
    const unknown = loadConfig({ SEARCH_PROVIDER: 'serper', SEARCH_API_KEY: 'k' });
    expect(unknown.searchProvider).toBeNull();
    expect(unknown.warnings.join(' ')).toMatch(/SEARCH_PROVIDER must be serpapi/);
    const prodFixture = loadConfig({ SEARCH_PROVIDER: 'fixture', NODE_ENV: 'production' });
    expect(prodFixture.searchProvider).toBeNull();
    expect(prodFixture.warnings.join(' ')).toMatch(/SEARCH_PROVIDER=fixture is not allowed in production/);
    expect(loadConfig({ SEARCH_PROVIDER: 'fixture' })).toMatchObject({ searchProvider: 'fixture', warnings: [] });
    expect(loadConfig({ SEARCH_PROVIDER: 'serpapi', SEARCH_API_KEY: 'k' })).toMatchObject({ searchProvider: 'serpapi', warnings: [] });
    expect(loadConfig({ SEARCH_PROVIDER: 'serpapi' }).searchProvider).toBeNull();
  });

  it('parseMailFrom', () => {
    expect(parseMailFrom('audit@mail.offshorly.com')).toBe('audit@mail.offshorly.com');
    expect(parseMailFrom('  Offshorly audit   <audit@mail.offshorly.com> ')).toBe('Offshorly audit <audit@mail.offshorly.com>');
    expect(parseMailFrom('<audit@mail.offshorly.com>')).toBe('audit@mail.offshorly.com');
    expect(parseMailFrom('Bad "quote" <audit@mail.offshorly.com>')).toBeNull();
    expect(parseMailFrom('Name <not-an-address>')).toBeNull();
    expect(parseMailFrom('Name\r\nBcc: x <a@b.example>')).toBeNull();
    expect(parseMailFrom(`${'<'.repeat(5000)}a@b.example>`)).toBeNull();
  });

  it('MAIL_FOOTER_LINE: one line, ≤200 characters', () => {
    expect(loadConfig({ MAIL_FOOTER_LINE: 'Offshorly Ltd,\n registered in England,\tno. 123' }).mailFooterLine).toBe('Offshorly Ltd, registered in England, no. 123');
    const long = loadConfig({ MAIL_FOOTER_LINE: 'x'.repeat(250) });
    expect(long.mailFooterLine).toHaveLength(200);
    expect(long.warnings.join(' ')).toMatch(/MAIL_FOOTER_LINE/);
    expect(sanitiseFooterLine('a b\u0000c')).toBe('a b c');
  });

  it('SALES_ALERT_TO: valid → salesAlertTo; invalid → null + warning without the value; set without MAIL_* → warning', () => {
    const ok = loadConfig({ ...MAIL_ENV, SALES_ALERT_TO: 'sales@offshorly.com' });
    expect(ok.salesAlertTo).toBe('sales@offshorly.com');
    expect(ok.warnings).toEqual([]);
    expect(loadConfig({}).salesAlertTo).toBeNull();
    const bad = loadConfig({ ...MAIL_ENV, SALES_ALERT_TO: 'not an address' });
    expect(bad.salesAlertTo).toBeNull();
    expect(bad.warnings.join(' ')).toMatch(/SALES_ALERT_TO/);
    expect(bad.warnings.join(' ')).not.toContain('not an address');
    const noMail = loadConfig({ SALES_ALERT_TO: 'sales@offshorly.com' });
    expect(noMail.warnings.join(' ')).toContain('SALES_ALERT_TO is set but report email (MAIL_*) is not configured: sales alerts are off.');
  });

  it('ERROR_ALERT_TO: valid → errorAlertTo; invalid → null + warning; set without MAIL_* → warning', () => {
    expect(loadConfig({ ...MAIL_ENV, ERROR_ALERT_TO: 'ops@offshorly.com' }).errorAlertTo).toBe('ops@offshorly.com');
    expect(loadConfig({}).errorAlertTo).toBeNull();
    const bad = loadConfig({ ...MAIL_ENV, ERROR_ALERT_TO: 'not an address' });
    expect(bad.errorAlertTo).toBeNull();
    expect(bad.warnings).toContain('ERROR_ALERT_TO is not a valid address: error alerts are off.');
    const noMail = loadConfig({ ERROR_ALERT_TO: 'ops@offshorly.com' });
    expect(noMail.warnings).toContain('ERROR_ALERT_TO is set but report email (MAIL_*) is not configured: error alerts are off.');
  });

  it('FEEDBACK_RETENTION_DAYS is capped at 365 (the copy promises "up to a year")', () => {
    expect(loadConfig({ FEEDBACK_RETENTION_DAYS: '365' }).feedbackRetentionDays).toBe(365);
    expect(() => loadConfig({ FEEDBACK_RETENTION_DAYS: '366' })).toThrow(/between 1 and 365/);
  });
});
