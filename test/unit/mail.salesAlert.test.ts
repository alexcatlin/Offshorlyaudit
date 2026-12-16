import { describe, expect, it } from 'vitest';
import type { AdvancedAgentResult, AdvancedBlueprint, AiResult, AuditReport, BuyerFitResult } from '../../shared/types.js';
import type { CrmLead } from '../../server/crm/summary.js';
import { DailyCounter } from '../../server/http/limits.js';
import type { AuditEntry } from '../../server/routes/audit.js';
import { escapeHtml } from '../../server/mail/layout.js';
import { buildAdvancedAlert, buildSalesAlert, createSalesAlert } from '../../server/mail/salesAlert.js';
import type { AdvancedAlertInput } from '../../server/mail/salesAlert.js';
import type { AlertLog } from '../../server/mail/salesAlert.js';
import type { MailMessage, MailResult, Mailer } from '../../server/mail/types.js';
import { deferred, sampleAi, sampleBuyerFit } from './_appMock.js';

const EMAIL = 'jo.bloggs@acme.example';
const NAME = 'Jo Anne Bloggs';
const HASH = 'f'.repeat(32);
const ID = 'A'.repeat(22);

const report = (over: Partial<AuditReport> = {}): AuditReport => ({
  auditId: ID,
  auditedAt: '2026-11-20T10:00:00.000Z',
  url: 'https://acme.example/',
  domain: 'acme.example',
  pagesRead: [],
  aiStatus: 'pending',
  buyerFitStatus: 'pending',
  security: { score: 71, checks: [{ id: 'sec-hsts', status: 'fail', detail: 'No HSTS header.' }] },
  health: { score: 64, measuredByGoogle: false, checks: [{ id: 'seo-description', status: 'warn', detail: 'Meta description missing.' }] },
  cms: { platform: 'wordpress' },
  stack: [],
  fixFirst: [
    { source: 'check', section: 'security', checkId: 'sec-hsts' },
    { source: 'check', section: 'health', checkId: 'seo-description' },
  ],
  attributions: [],
  ...over,
});

const bfResult = (): BuyerFitResult => ({ auditId: ID, buyerFitStatus: 'ok', buyerFit: sampleBuyerFit(), fixFirst: [{ source: 'check', section: 'security', checkId: 'sec-hsts' }] });
const aiResult = (): AiResult => ({ auditId: ID, aiStatus: 'ok', ai: sampleAi() });

const lead = (over: Partial<CrmLead> = {}): CrmLead => ({
  email: EMAIL,
  name: NAME,
  marketingOptIn: false,
  consentAt: '2026-11-20T10:00:00.000Z',
  noticeVersion: 'v3',
  emailHash: HASH,
  test: false,
  ...over,
});

const entry = (over: Partial<AuditEntry> = {}, rep = report()): AuditEntry => ({
  report: rep,
  buyerFit: Promise.resolve(bfResult()),
  ai: Promise.resolve(aiResult()),
  ...over,
});

const build = (over: Partial<Parameters<typeof buildSalesAlert>[0]> = {}) =>
  buildSalesAlert({ lead: lead(), report: report(), buyerFit: bfResult(), ai: aiResult(), ...over });

const preheaderOf = (html: string): string => html.slice(html.indexOf('opacity:0'), html.indexOf('</div>', html.indexOf('opacity:0')));

describe('buildSalesAlert', () => {
  const REQ = { url: 'acme.example', businessType: 'Bookkeeping', teamSize: '11-50' as const, region: ['uk-ireland' as const], tools: 'Xero, HubSpot; Slack', timeSink: 'Invoices' };
  const OPT = () => lead({ marketingOptIn: true });

  it('source row shows door and tags only when present', () => {
    const plain = build({ request: REQ });
    expect(plain.text).not.toContain('Source:');
    expect(plain.html).not.toContain('>Source</div>');
    const tagged = build({ request: REQ, lead: lead({ door: 'ai', utmSource: 'li' }) });
    expect(tagged.text).toContain('Source: door: ai · utm_source: li');
    expect(tagged.html).toContain('>Source</div>');
  });

  it('subject: [Opt-in]/[No offers] + domain + fit; [Test] prefix; no name', () => {
    expect(build().subject).toBe('[No offers] acme.example · Fit 62');
    expect(build({ lead: OPT() }).subject).toBe('[Opt-in] acme.example · Fit 62');
    expect(build({ lead: lead({ test: true, marketingOptIn: true }) }).subject).toBe('[Test] [Opt-in] acme.example · Fit 62');
    expect(build({ buyerFit: null }).subject).toBe('[No offers] acme.example');
    expect(build().subject).not.toContain('Bloggs');
  });

  it('plain text follows the spec, in order', () => {
    const ai = aiResult();
    ai.ai!.industry = { label: 'Accounting and bookkeeping', inferred: true } as never;
    const m = build({ lead: OPT(), request: REQ, ai });
    expect(m.text).toBe(
      [
        `New audit lead: ${NAME} (acme.example)`,
        `Email: ${EMAIL}\nWebsite: https://acme.example/\nMarketing emails: Opted in\nBusiness: Bookkeeping · 11-50 people · UK and Ireland`,
        'Customer fit: 62/100 (Credible, with gaps this customer will notice)\nSecurity: 71/100\nWebsite health: 64/100\nChecks: 1 failed, 1 to check',
        'Platform: WordPress · Foundry candidate\nWhat they want off their plate: "Invoices"\nIndustry: Accounting and bookkeeping (inferred from the site)\nTools they use: Xero, HubSpot, Slack',
        'Fix these first:\n1. No HSTS header.',
        `AI ideas in their report:\n${sampleAi().opportunities.map((o) => `- ${o.title}`).join('\n')}`,
        "Internal sales alert. It contains a lead's personal details, so keep it within the sales team.",
      ].join('\n\n') + '\n',
    );
    expect(build({ lead: lead({ test: true }) }).text.startsWith('[Test] New audit lead: ')).toBe(true);
    expect(build().text).toContain('Marketing emails: Not opted in. Don\'t send offers.');
  });

  it('plain text: given industry note, all passed, AI not run / none found, no name', () => {
    const ai = aiResult();
    ai.ai!.industry = { label: 'Accounting (UK)', inferred: false } as never;
    expect(build({ ai }).text).toContain('Industry: Accounting (UK) (they told us)');
    const clean = report({ security: { score: 90, checks: [] }, health: { score: 90, measuredByGoogle: false, checks: [] } });
    expect(build({ report: clean }).text).toContain('Checks: All passed');
    expect(build({ ai: null }).text).toContain('AI ideas: not run for this audit');
    const none: AiResult = { auditId: ID, aiStatus: 'ok', ai: { ...sampleAi(), opportunities: [] } };
    expect(build({ ai: none }).text).toContain('AI ideas: none found');
    expect(build({ lead: lead({ name: '' }) }).text.startsWith('New audit lead: acme.example\n\n')).toBe(true);
  });

  it('no banner strings anywhere; marketing field shows the value', () => {
    for (const l of [lead(), OPT()]) {
      const m = build({ lead: l });
      expect(`${m.subject}${m.text}${m.html}`).not.toMatch(/OK to pitch|follow-up only|Opted in to offers/);
    }
    const yes = build({ lead: OPT() }).html;
    expect(yes).toContain('>Marketing emails</div>');
    expect(yes).toContain('>Opted in</div>');
    const no = build().html;
    expect(no).toContain('Not opted in. Don&#39;t send offers.</div>');
    expect(no).not.toContain('>Opted in</div>');
  });

  it('header tag, eyebrow (and test variant), H1 name or domain, domain link always', () => {
    const html = build({ request: REQ }).html;
    expect(html).toMatch(/color:#b9b9c0">Sales alert<\/td>/);
    expect(html).toContain('>New audit lead</div>');
    expect(html).toMatch(/<h1 [^>]*font-size:30px[^>]*word-break:break-word[^>]*>Jo Anne Bloggs<\/h1>/);
    expect(html).toMatch(/<div style="padding:0 0 14px"><a href="https:\/\/acme\.example\/" style="color:#5b43d6;text-decoration:underline;word-break:break-all;font-family:'Urbanist'[^>]*font-size:17px[^>]*>acme\.example<\/a><\/div>/);
    expect(build({ lead: lead({ test: true }) }).html).toContain('>New audit lead · Test</div>');
    const anon = build({ lead: lead({ name: '' }) }).html;
    expect(anon).toMatch(/<h1 [^>]*><a href="https:\/\/acme\.example\/" style="color:#1c1c22;text-decoration:underline">acme\.example<\/a><\/h1>/);
    expect(anon).not.toContain('padding:0 0 14px');
    expect(anon.match(/>acme\.example<\/a>/g)).toHaveLength(1);
    expect(html).not.toMatch(/<h1 [^>]*><a /);
  });

  it('no-name H1 link escapes hostile domain and url', () => {
    const m = build({ lead: lead({ name: '' }), report: report({ url: 'https://acme.example/?a=1&b="2"', domain: '<u>evil</u>.example' }) }).html;
    expect(m).toMatch(/<h1 [^>]*><a href="https:\/\/acme\.example\/\?a=1&amp;b=&quot;2&quot;" style="[^"]*">&lt;u&gt;evil&lt;\/u&gt;\.example<\/a><\/h1>/);
    expect(m).not.toContain('<u>');
  });

  it('field labels and website link escaped', () => {
    const html = build({ report: report({ url: 'https://acme.example/?a=1&b="2"' }) }).html;
    for (const l of ['Email', 'Marketing emails']) expect(html).toContain(`>${l}</div>`);
    expect(html).not.toContain('>Website</div>');
    const href = '<a href="https://acme.example/?a=1&amp;b=&quot;2&quot;"';
    expect(html).toContain(href);
    expect(build({ lead: lead({ name: '' }), report: report({ url: 'https://acme.example/?a=1&b="2"' }) }).html).toContain(href);
    expect(html).toContain(`font-weight:500;color:#1c1c22;word-break:break-word">${EMAIL}</div>`);
  });

  it('chips: business type, team size with people, region; each only if present', () => {
    const html = build({ request: REQ }).html;
    for (const c of ['Bookkeeping', '11-50 people', 'UK and Ireland']) expect(html).toContain(`color:#2f3037">${c}</span>`);
    const multi = build({ request: { ...REQ, region: ['uk-ireland', 'asia-pacific'] } }).html;
    for (const c of ['UK and Ireland', 'Asia-Pacific']) expect(multi).toContain(`color:#2f3037">${c}</span>`);
    const partial = build({ request: { url: 'x', businessType: 'Bookkeeping' } }).html;
    expect(partial).toContain('>Bookkeeping</span>');
    expect(partial).not.toMatch(/people<\/span>|UK and Ireland/);
    expect(build().html).not.toContain('display:inline-block;margin:0 6px 6px 0');
  });

  it('preheader: chips and scores only; no name, email, status phrase', () => {
    const pre = preheaderOf(build({ lead: OPT(), request: REQ }).html);
    expect(pre).toContain('Bookkeeping · 11-50 people · UK and Ireland · Security 71 · Website health 64');
    expect(pre).not.toMatch(/Bloggs|acme\.example|@|Opted|offers/);
    expect(preheaderOf(build().html)).toContain('opacity:0;color:#f9f9fe">Security 71 · Website health 64');
  });

  it('email button only when opted in: label with/without name, raw address, encoded subject, escaped href', () => {
    const subject = encodeURIComponent('Your website audit for acme.example');
    const yes = build({ lead: OPT() }).html;
    expect(yes).toContain(`href="mailto:${EMAIL}?subject=${subject}"`);
    expect(yes).toContain(`>Email ${NAME}</a>`);
    expect(build({ lead: lead({ marketingOptIn: true, name: '' }) }).html).toContain('>Email this lead</a>');
    const amp = build({ lead: lead({ marketingOptIn: true, email: "o&b'r@acme.example" }) }).html;
    expect(amp).toContain(`href="mailto:o%26b&#39;r@acme.example?subject=${subject}"`);
    const no = build();
    expect(no.html).not.toContain('mailto:');
    expect(no.html).not.toMatch(/>Email (this lead|Jo)/);
  });

  it('email button: address with ?, &, =, # cannot add recipients or parameters', () => {
    const hrefOf = (email: string): string => {
      const html = build({ lead: lead({ marketingOptIn: true, email }) }).html;
      const m = /href="(mailto:[^"]*)"/.exec(html);
      return (m?.[1] ?? '').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
    };
    const evil = 'jo?bcc=x%40evil.example&body=hi@acme.example';
    const url = new URL(hrefOf(evil));
    expect(decodeURIComponent(url.pathname)).toBe(evil);
    expect([...url.searchParams.keys()]).toEqual(['subject']);
    const hash = 'jo#x@acme.example';
    const hashHref = hrefOf(hash);
    expect(hashHref).toContain('mailto:jo%23x@acme.example?subject=');
    expect(decodeURIComponent(new URL(hashHref).pathname)).toBe(hash);
  });

  it('score block: customer fit card with band, tiles; fit card omitted without a score', () => {
    const html = build().html;
    expect(html).toMatch(/font-size:64px[^>]*>62<span/);
    expect(html).toContain('>Credible, with gaps this customer will notice</div>');
    expect(html).toMatch(/font-size:36px[^>]*>71<span/);
    expect(html).toMatch(/font-size:36px[^>]*>64<span/);
    const noFit = build({ buyerFit: null }).html;
    expect(noFit).not.toContain('font-size:64px');
    expect(noFit).toMatch(/font-size:36px[^>]*>71<span/);
  });

  it('checks row: fail and to-check pills, only those above zero; All passed when none', () => {
    const html = build().html;
    expect(html).toContain('>Checks</span>');
    expect(html).toMatch(/background:#e74c3c;border:1px solid #e74c3c;color:#ffffff[^>]*>1 failed<\/span>/);
    expect(html).toMatch(/background:#ffffff;border:1px solid #7f67f6;color:#5b43d6[^>]*>1 to check<\/span>/);
    const failOnly = build({ report: report({ health: { score: 64, measuredByGoogle: false, checks: [] } }) }).html;
    expect(failOnly).toContain('>1 failed</span>');
    expect(failOnly).not.toContain('to check');
    const clean = build({ report: report({ security: { score: 90, checks: [] }, health: { score: 90, measuredByGoogle: false, checks: [] } }) }).html;
    expect(clean).toContain('>All passed</span>');
    expect(clean).not.toMatch(/failed|to check/);
  });

  it('business card: quote, industry note, tools as chips; omitted when nothing to show', () => {
    const ai = aiResult();
    ai.ai!.industry = { label: 'Accounting', inferred: true } as never;
    const html = build({ request: REQ, ai }).html;
    expect(html).toContain('>The business</h2>');
    expect(html).toContain('>What they want off their plate</div>');
    expect(html).toContain('&ldquo;Invoices&rdquo;');
    expect(html).toContain('Accounting <span style="font-weight:400;color:#64646e">&middot; inferred from the site</span>');
    expect(html).toContain('>Tools they use</div>');
    for (const t of ['Xero', 'HubSpot', 'Slack']) expect(html).toContain(`color:#2f3037">${t}</span>`);
    expect(html).not.toContain('Xero, HubSpot');
    const given = aiResult();
    given.ai!.industry = { label: 'Accounting', inferred: false } as never;
    expect(build({ ai: given }).html).toContain('&middot; they told us');
    const bare = aiResult();
    bare.ai!.industry = undefined as never;
    expect(build({ ai: bare, report: report({ cms: { platform: 'unknown' } }) }).html).not.toContain('The business');
  });

  it('platform row: Foundry candidate for the four site builders, none for other or unknown platforms', () => {
    const wix = build({ report: report({ cms: { platform: 'wix' } }) });
    expect(wix.text).toContain('Platform: Wix · Foundry candidate');
    expect(wix.html).toContain('>Platform</div>');
    expect(wix.html).toContain('Wix <span style="font-weight:400;color:#64646e">&middot; Foundry candidate</span>');
    for (const platform of ['shopify', 'unknown'] as const) {
      const m = build({ report: report({ cms: { platform } }) });
      expect(m.text).not.toContain('Platform:');
      expect(m.html).not.toContain('>Platform</div>');
    }
  });

  it('tools split on comma and semicolon, trimmed, empties dropped, each chip escaped', () => {
    const html = build({ request: { url: 'x', tools: ' <b>A</b> ,, ;B&C; ' } }).html;
    expect(html).toContain('color:#2f3037">&lt;b&gt;A&lt;/b&gt;</span>');
    expect(html).toContain('color:#2f3037">B&amp;C</span>');
    expect(html).not.toContain('<b>');
    expect(html.match(/display:inline-block;margin:0 6px 6px 0/g)).toHaveLength(2);
  });

  it('fix card: numbered rows with dark 28px circle; AI idea rows with gradient bar', () => {
    const html = build().html;
    expect(html).toContain('>Fix these first</h2>');
    expect(html).toMatch(/width="28" height="28"[^>]*border-radius:14px[^>]*>1<\/td>/);
    expect(html).toContain('>No HSTS header.</td>');
    expect(html).toContain('>AI ideas in their report</h2>');
    expect(html).toContain('width="4" bgcolor="#7f67f6"');
    expect(html).toContain('linear-gradient(180deg');
    for (const o of sampleAi().opportunities) expect(html).toContain(`>${escapeHtml(o.title)}</td>`);
    expect(build({ report: report({ fixFirst: [] }), buyerFit: null }).html).not.toContain('Fix these first');
  });

  it('AI empty states', () => {
    expect(build({ ai: null }).html).toContain('>Not run for this audit.</p>');
    const none: AiResult = { auditId: ID, aiStatus: 'ok', ai: { ...sampleAi(), opportunities: [] } };
    expect(build({ ai: none }).html).toContain('>None found.</p>');
  });

  it('footer: two lines; self-hosted fonts only; no negative margins; no remote resources', () => {
    const m = build({ lead: OPT(), request: REQ });
    expect(m.html).toContain('>Offshorly website audit</span><br>Internal sales alert. It contains a lead&#39;s personal details, so keep it within the sales team.</p>');
    expect(m.html).not.toMatch(/margin:-/);
    expect(m.html).not.toMatch(/<img|<script|url\(|src=|pixel|utm_|<link |googleapis|gstatic/i);
    const withFonts = build({ lead: OPT(), request: REQ, fontOrigin: 'https://audit.example' }).html;
    expect(withFonts.match(/@font-face/g)).toHaveLength(6);
    expect(withFonts.match(/<img [^>]*>/g)).toEqual([expect.stringContaining('src="https://audit.example/offshorly-wordmark.png"')]);
    expect(withFonts).toContain("src:url('https://audit.example/fonts/urbanist-latin-700-normal.woff2') format('woff2')");
    expect(withFonts).not.toMatch(/googleapis|gstatic|<link /);
    expect(m.html).toContain('<!--[if mso]><style>body,table,td,p,div,span,a,h1,h2,h3{font-family:Arial,Helvetica,sans-serif !important}</style><![endif]-->');
  });

  it('every visitor/site/model value is escaped in HTML', () => {
    const evil = '<script>x</script>';
    const ai = aiResult();
    ai.ai!.opportunities[0]!.title = `<i>${evil}</i>`;
    const m = build({
      lead: lead({ name: `<b>${evil}</b>`, marketingOptIn: true }),
      report: report({ domain: '<u>evil</u>.example' }),
      ai,
      request: { url: 'x', businessType: `<p>${evil}`, tools: `<em>${evil}`, timeSink: `<a href="x">${evil}` },
    });
    expect(m.html).not.toMatch(/<script|<b>|<i>|<u>|<em>|<p>evil|<a href="x">/);
    expect(m.html).toMatch(/<h1 [^>]*>&lt;b&gt;&lt;script&gt;x&lt;\/script&gt;&lt;\/b&gt;<\/h1>/);
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).toContain('&lt;u&gt;evil&lt;/u&gt;.example');
  });

  it('no Twenty claim in text or HTML', () => {
    const m = build();
    expect(`${m.text}${m.html}`).not.toMatch(/twenty/i);
  });
});

const harness = (over: { results?: MailResult[]; max?: number; resultWaitMs?: number; throws?: boolean } = {}) => {
  const sent: MailMessage[] = [];
  const logs: { level: string; msg: string; extra: Record<string, unknown> }[] = [];
  let t = 1_700_000_000_000;
  const mailer: Mailer = {
    name: 'resend',
    send: async (m) => {
      if (over.throws) throw new Error('boom');
      sent.push(m);
      return over.results?.shift() ?? { ok: true };
    },
  };
  const max = over.max ?? 90;
  const daily = new DailyCounter(max, () => t);
  const log: AlertLog = (level, msg, extra) => logs.push({ level, msg, extra });
  const alert = createSalesAlert({
    mailer,
    to: 'sales@offshorly.com',
    daily,
    dailyMax: max,
    log,
    now: () => t,
    ...(over.resultWaitMs !== undefined ? { resultWaitMs: over.resultWaitMs } : {}),
  });
  const flush = () => new Promise((r) => setTimeout(r, 10));
  return { alert, sent, logs, daily, flush, advance: (ms: number) => (t += ms) };
};

describe('createSalesAlert', () => {
  it('waits for buyerFit/ai up to resultWaitMs then sends once', async () => {
    const h = harness({ resultWaitMs: 15 });
    const bf = deferred<BuyerFitResult>();
    h.alert.notify(lead(), entry({ buyerFit: bf.promise, ai: new Promise<AiResult>(() => undefined) }));
    await h.flush();
    expect(h.sent).toHaveLength(0);
    bf.resolve(bfResult());
    await new Promise((r) => setTimeout(r, 30));
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.to).toBe('sales@offshorly.com');
    expect(h.sent[0]!.text).toContain('Customer fit: 62/100');
    expect(h.sent[0]!.text).toContain('AI ideas: not run for this audit');
  });

  it('same emailHash+domain within 24 h sends once (concurrent and sequential)', async () => {
    const h = harness();
    h.alert.notify(lead(), entry());
    h.alert.notify(lead(), entry());
    await h.flush();
    h.alert.notify(lead(), entry());
    await h.flush();
    expect(h.sent).toHaveLength(1);
    h.alert.notify(lead({ emailHash: 'e'.repeat(32) }), entry());
    h.alert.notify(lead(), entry({}, report({ domain: 'other.example' })));
    await h.flush();
    expect(h.sent).toHaveLength(3);
  });

  it('sends again after the TTL', async () => {
    const h = harness();
    h.alert.notify(lead(), entry());
    await h.flush();
    h.advance(24 * 60 * 60 * 1000 + 1);
    h.alert.notify(lead(), entry());
    await h.flush();
    expect(h.sent).toHaveLength(2);
    expect(h.sent[0]!.idempotencyKey).toBe(h.sent[1]!.idempotencyKey);
  });

  it('daily cap/reserve → no send, warn log status daily_cap', async () => {
    const h = harness({ max: 4 });
    h.alert.notify(lead({ emailHash: '1'.repeat(32) }), entry());
    h.alert.notify(lead({ emailHash: '2'.repeat(32) }), entry());
    h.alert.notify(lead({ emailHash: '3'.repeat(32) }), entry());
    await h.flush();
    expect(h.sent).toHaveLength(3);
    h.alert.notify(lead({ emailHash: '4'.repeat(32) }), entry());
    await h.flush();
    expect(h.sent).toHaveLength(3);
    expect(h.daily.used).toBe(3);
    expect(h.logs.at(-1)).toMatchObject({ level: 'warn', msg: 'sales_alert', extra: { status: 'daily_cap' } });
    // A capped alert does not hold the dedupe slot: once budget frees up, the same lead alerts.
    h.daily.refund();
    h.alert.notify(lead({ emailHash: '4'.repeat(32) }), entry());
    await h.flush();
    expect(h.sent).toHaveLength(4);
  });

  it('provider failure → warn log with providerStatus, never the address', async () => {
    const h = harness({ results: [{ ok: false, status: 503, errorName: 'validation_error' }] });
    h.alert.notify(lead(), entry());
    await h.flush();
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatchObject({ level: 'warn', extra: { status: 'failed', providerStatus: 503, providerError: 'validation_error' } });
    expect(JSON.stringify(h.logs)).not.toContain('@');
    // A failed alert does not hold the dedupe slot: the next audit by the same lead retries.
    h.alert.notify(lead(), entry());
    await h.flush();
    expect(h.sent).toHaveLength(2);
  });

  it('mailer throws → error log, no unhandled rejection; a later audit retries', async () => {
    const over = { throws: true };
    const h = harness(over);
    h.alert.notify(lead(), entry());
    await h.flush();
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatchObject({ level: 'error', extra: { status: 'Error' } });
    over.throws = false;
    h.alert.notify(lead(), entry());
    await h.flush();
    expect(h.sent).toHaveLength(1);
  });

  it('logs never contain the email or name', async () => {
    const h = harness();
    h.alert.notify(lead(), entry());
    await h.flush();
    expect(h.logs[0]).toMatchObject({ level: 'info', extra: { status: 'sent' } });
    const all = JSON.stringify(h.logs);
    expect(all).not.toContain(EMAIL);
    expect(all).not.toContain('Bloggs');
    expect(all).not.toContain(HASH);
  });
});

const advancedBlueprint: AdvancedBlueprint = {
  title: 'Faster quotes',
  summary: 'Drafts replies.',
  nodes: [
    { kind: 'trigger', title: 'Enquiry arrives', detail: 'A form is filled in.', tools: ['Xero'] },
    { kind: 'agent', title: 'Draft', detail: 'The agent drafts.' },
    { kind: 'check', title: 'Check', detail: 'A person checks.' },
    { kind: 'outcome', title: 'Reply sent' },
  ],
  measureFirst: 'Time per quote.',
  risks: ['Misreads'],
  buildFirst: 'One quote type.',
};

const advancedDone: AdvancedAgentResult[] = [
  { agent: 'research', finding: 'Your site says <b>days</b>.', evidence: [{ quote: 'We reply within days', pageUrl: 'https://acme.example/contact', pageLabel: 'Contact' }] },
  { agent: 'process', finding: 'Mapped two steps.' },
  { agent: 'risk', finding: 'Added one approval.' },
];

const advancedInput = (over: Partial<AdvancedAlertInput> = {}): AdvancedAlertInput => ({
  test: false,
  optIn: false,
  domain: 'acme.example',
  url: 'https://acme.example/',
  auditId: ID,
  emailHash: HASH,
  key: 'k1',
  idea: 'Quote replies',
  qa: [{ question: 'How do orders arrive?', answer: '<script>alert(1)</script>' }],
  done: advancedDone,
  blueprint: advancedBlueprint,
  ...over,
});

describe('buildAdvancedAlert', () => {
  it('escapes answers and tags the subject', () => {
    const a = buildAdvancedAlert(advancedInput({ test: true }));
    expect(a.html).not.toContain('<script>');
    expect(a.html).toContain('&lt;script&gt;');
    expect(a.html).not.toContain('<b>days');
    expect(a.html).toContain('&lt;b&gt;days');
    expect(a.subject).toBe('[Test] [No offers] Agent blueprint: acme.example');
    expect(a.text).toContain('[AI agent] Draft');
    expect(a.text).toContain('[Person approves] Check');
    expect(a.text).toContain('What the agents found:');
    expect(a.text).toContain('"We reply within days" (Contact page)');
    expect(a.html).toContain('What the agents found');
    expect(a.text).toContain('first sales alert for acme.example');
    expect(a.text).not.toContain(EMAIL);
    expect(a.html).not.toContain(EMAIL);
    expect(buildAdvancedAlert(advancedInput({ optIn: true })).subject).toBe('[Opt-in] Agent blueprint: acme.example');
  });

  it('createSalesAlert().advanced respects the daily reserve', async () => {
    const h = harness({ max: 4 });
    for (const k of ['a', 'b', 'c', 'd']) h.alert.advanced(advancedInput({ key: k }));
    await h.flush();
    expect(h.sent).toHaveLength(3);
    expect(h.sent[0]!.idempotencyKey).not.toBe(h.sent[1]!.idempotencyKey);
    expect(h.logs.find((l) => l.level === 'warn')).toMatchObject({ msg: 'sales_alert_advanced', extra: { status: 'daily_cap' } });
  });
});
