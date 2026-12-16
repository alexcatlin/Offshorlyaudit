// Owner review of the report screenshots: region field, detail groups, titles, tabs, WordPress
// panel, quote cards, confidence labels and the tagged contact link.
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreBand } from '../../shared/reportLogic.js';
import { CTA } from '../../shared/services.js';
import { REGIONS, type AuditReport, type BuyerFit, type WordPressInfo, type WpComponent } from '../../shared/types.js';
import { AiOpportunities } from '../../src/components/AiOpportunities.js';
import { BuyerFitDetail, Quote } from '../../src/components/BuyerFitDetail.js';
import { ReportActions } from '../../src/components/ReportActions.js';
import { ReportFooter } from '../../src/components/WhatWeRead.js';
import { CHECK_TEXT } from '../../src/content/checkText.js';
import { FoundryCard } from '../../src/components/FoundryCard.js';
import { Report } from '../../src/components/Report.js';
import { WpPanel } from '../../src/components/WpPanel.js';
import { CheckList } from '../../src/components/CheckList.js';
import { ForceOpenContext } from '../../src/components/Collapsible.js';
import { SecuritySection } from '../../src/components/MeasuredSections.js';
import { CONFIDENCE_LABELS, CONFIDENCE_MEANINGS, COPY, REGION_OPTIONS } from '../../src/content/copy.js';
import { buildRequest, EMPTY_FORM } from '../../src/lib/form.js';
import { foundryOffer } from '../../src/lib/report.js';
import { sampleAi, sampleBuyerFit } from './_appMock.js';

const report = (over: Partial<AuditReport> = {}): AuditReport => ({
  auditId: 'a1',
  auditedAt: '2026-11-20T10:00:00Z',
  url: 'https://acme.example/',
  domain: 'acme.example',
  pagesRead: [{ url: 'https://acme.example/', label: 'Homepage', title: 'Acme' }],
  aiStatus: 'ok',
  ai: sampleAi(),
  buyerFitStatus: 'ok',
  buyerFit: { ...sampleBuyerFit(), mismatchIndex: [{ point: 'Says fast', explanation: 'Shows slow' }] },
  security: { score: 70, checks: [{ id: 'sec-https', status: 'pass', detail: 'HTTPS.' }] },
  health: { score: 80, checks: [{ id: 'seo-title', status: 'warn', detail: 'Short title.' }], measuredByGoogle: false },
  cms: { platform: 'unknown' },
  stack: [],
  fixFirst: [],
  attributions: [],
  ...over,
});
const request = { url: 'https://acme.example/' };
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const css = readFileSync(join(ROOT, 'src/styles/widget.css'), 'utf8');
/** Visible text only (tags stripped). */
const textOnly = (html: string) => html.replace(/<[^>]+>/g, ' ');

describe('region field', () => {
  it('offers every region', () => {
    expect(REGION_OPTIONS.map((o) => o.value)).toEqual(Object.keys(REGIONS));
  });

  it('buildRequest sends the known regions as an array and leaves out an empty one', () => {
    expect(buildRequest({ ...EMPTY_FORM, region: ['europe'] }, 'https://a.com/').region).toEqual(['europe']);
    expect('region' in buildRequest(EMPTY_FORM, 'https://a.com/')).toBe(false);
  });

  it('progress bar: one gradient spans all segments, each reading its own slice', () => {
    expect(css).toMatch(/\.oa-seg\.is-on \{[^}]*background-size: 500% 100%;\s*background-position: calc\(var\(--i\) \* 25%\) 0;/);
    expect(readFileSync(join(ROOT, 'src/components/Quiz.tsx'), 'utf8')).toContain('style={`--i:${i}`}');
  });
});

describe('"The detail" in two groups', () => {
  const groups = (html: string) => {
    const msg = html.indexOf(`>${COPY.detail.messageHeading}</h3>`);
    const tech = html.indexOf(`>${COPY.detail.technicalHeading}</h3>`);
    return { msg, tech };
  };

  it('message group holds buyer fit, mismatch and actions; technical group holds security, health and pages', () => {
    const html = renderToString(h(Report, { report: report(), request }));
    const { msg, tech } = groups(html);
    expect(msg).toBeGreaterThan(-1);
    expect(tech).toBeGreaterThan(msg);
    const between = (s: string) => {
      const i = html.indexOf(s, msg);
      return i > msg && i < tech;
    };
    expect(between(`>${COPY.buyerFit.heading}<`)).toBe(true);
    expect(between(COPY.buyerFit.mismatchHeading)).toBe(true);
    expect(html.indexOf(COPY.security.heading, tech)).toBeGreaterThan(tech);
    expect(html.indexOf(COPY.health.heading, tech)).toBeGreaterThan(tech);
    expect(html.indexOf(COPY.whatWeRead.heading, tech)).toBeGreaterThan(tech);
  });

  it('no message group without buyer fit; print still shows both groups, every section open', () => {
    const none = renderToString(h(Report, { report: report({ buyerFitStatus: 'unavailable', buyerFit: undefined }), request }));
    expect(groups(none).msg).toBe(-1);
    expect(groups(none).tech).toBeGreaterThan(-1);
    expect(none).not.toContain('oa-working');
    expect(none).not.toContain('oa-skeleton');
    const thin = renderToString(h(Report, { report: report({ buyerFitStatus: 'thin', buyerFit: undefined }), request }));
    expect(thin).not.toContain('oa-working');
    expect(thin).not.toContain('oa-skeleton');
    const printed = renderToString(h(Report, { report: report(), request, mode: 'print' }));
    expect(groups(printed).msg).toBeGreaterThan(-1);
    expect(groups(printed).tech).toBeGreaterThan(groups(printed).msg);
    expect(printed).not.toMatch(/class="oa-collapsible__body" hidden/);
  });
});

describe('titles', () => {
  it('renamed section titles', () => {
    expect(COPY.detail.messageHeading).toBe('Content checks');
    expect(COPY.detail.technicalHeading).toBe('Technical checks');
    expect(COPY.buyerFit.mismatchHeading).toBe('Where your site undercuts itself');
    expect(COPY.buyerFit.mismatchSummary(1)).toBe('1 place that weakens your message');
    expect(COPY.buyerFit.mismatchSummary(3)).toBe('3 places that weaken your message');
    expect(COPY.buyerFit.actionsHeading).toBe('How to win this customer');
    expect(COPY.security.heading).toBe('Website security');
    expect(COPY.sectionLabels.security).toBe('Website security');
    expect(COPY.whatWeRead.heading).toBe('Pages we analysed');
    expect(COPY.report.tabAi).toBe('Where AI can help');
    expect(COPY.print.aiHeading).toBe(COPY.report.tabAi);
  });
});

describe('tabs', () => {
  it('each tab has a label and a hint read as its description; roles and badge kept', () => {
    const html = renderToString(h(Report, { report: report(), request }));
    expect(html).toContain('role="tablist"');
    for (const t of ['website', 'ai']) {
      expect(html).toContain(`aria-describedby="oa-tab-${t}-hint"`);
      expect(html).toContain(`id="oa-tab-${t}-hint" aria-hidden="true"`);
    }
    // Selected tab keeps its hint; the unselected one's hint is an action.
    expect(html).toContain(COPY.report.tabWebsiteHint);
    expect(html).toContain(`>${COPY.report.tabAiAction(1)}</span>`);
    expect(html).toContain(`aria-label="${COPY.report.tabAiCount(1)}"`);
    const ai = renderToString(h(Report, { report: report(), request, initialTab: 'ai' }));
    expect(ai).toContain(`>${COPY.report.tabWebsiteAction}</span>`);
    expect(ai).toContain(`>${COPY.report.tabAiHint}</span>`);
  });

  it('AI door: AI tab first and open, AI title; website door keeps its order and title', () => {
    const web = renderToString(h(Report, { report: report(), request }));
    expect(web.indexOf('id="oa-tab-website"')).toBeLessThan(web.indexOf('id="oa-tab-ai"'));
    expect(web).toContain('>Website audit for acme.example<');
    const ai = renderToString(h(Report, { report: report(), request, ai: true }));
    expect(ai.indexOf('id="oa-tab-ai"')).toBeLessThan(ai.indexOf('id="oa-tab-website"'));
    expect(ai).toMatch(/id="oa-tab-ai"[^>]*aria-selected="true"/);
    expect(ai).toContain('>AI audit for acme.example<');
    expect(COPY.print.header('acme.example', '20 November 2026', true)).toBe('AI audit for acme.example · 20 November 2026 · Offshorly');
    expect(COPY.print.header('acme.example', '20 November 2026')).toBe('Website audit for acme.example · 20 November 2026 · Offshorly');
  });
});

describe('WordPress panel', () => {
  const comp = (over: Partial<WpComponent>): WpComponent => ({
    type: 'plugin',
    slug: 'x',
    name: 'X',
    version: '1.0',
    versionSource: 'asset',
    latest: '1.0',
    directory: 'listed',
    stale: false,
    status: 'up_to_date',
    ...over,
  });
  const wp = (components: WpComponent[], status: WordPressInfo['core']['status'] = 'latest'): WordPressInfo => ({
    core: { version: '6.8', source: 'generator', latest: '6.8', status },
    components,
    xmlrpcAdvertised: false,
    versionExposed: true,
    vulnSource: null,
  });

  it('known issues render one tinted callout; no issues keep the plain note', () => {
    const base = wp([comp({})]);
    const med = renderToString(h(WpPanel, { wp: { ...base, vulnSource: 'wordfence', knownIssues: { count: 1, highest: 'medium' } } }));
    expect(med).toContain('oa-wp__issues oa-wp__issues--medium');
    expect(med).toContain('1 known security issue in the versions we saw');
    expect(med).toContain('Highest: Medium');
    expect(med).toContain('Source: Wordfence Intelligence');
    expect(med).not.toContain('oa-wp__note');
    const crit = renderToString(h(WpPanel, { wp: { ...base, knownIssues: { count: 2, highest: 'critical' } } }));
    expect(crit).toContain('oa-wp__issues--high');
    expect(crit).not.toContain('Wordfence');
    const none = renderToString(h(WpPanel, { wp: { ...base, vulnSource: 'wordfence' } }));
    expect(none).toContain('oa-wp__note');
    expect(none).toContain(COPY.wordpress.wordfenceAttribution);
    expect(none).not.toContain('oa-wp__issues');
  });

  it('shows concerning and unknown items; up-to-date core and plugins go behind "N checks passed"', () => {
    const html = renderToString(
      h(WpPanel, {
        wp: wp([
          comp({ slug: 'ok', name: 'Fine Plugin' }),
          comp({ slug: 'old', name: 'Old Plugin', latest: '2.0', status: 'outdated' }),
          comp({ slug: 'pro', name: 'Pro Plugin', directory: 'not_listed', status: 'unknown', latest: null }),
        ]),
      }),
    );
    const toggle = html.indexOf(COPY.checks.passedCount(2));
    expect(toggle).toBeGreaterThan(-1);
    expect(html.indexOf('Old Plugin')).toBeLessThan(toggle);
    expect(html.indexOf('Pro Plugin')).toBeLessThan(toggle);
    expect(html.indexOf('Fine Plugin')).toBeGreaterThan(toggle);
    expect(html.indexOf(COPY.wordpress.core)).toBeGreaterThan(toggle);
    expect(html).toMatch(/aria-expanded="false"[^>]*>.*?<div id="oa-passed-[^"]*" hidden>/s);
  });

  it('an outdated core stays visible; all clear when nothing needs attention', () => {
    const outdated = renderToString(h(WpPanel, { wp: wp([comp({})], 'outdated') }));
    expect(outdated.indexOf(COPY.wordpress.core)).toBeLessThan(outdated.indexOf(COPY.checks.passedCount(1)));
    const clear = renderToString(h(WpPanel, { wp: wp([comp({})]) }));
    expect(clear).not.toContain(COPY.checks.allClear);
    expect(clear).toContain(COPY.checks.passedCount(2));
    expect(clear).not.toContain(`>${COPY.wordpress.plugins}<`);
    expect(clear).toMatch(
      new RegExp(`<div class="oa-passed"><button type="button" class="oa-link-button" aria-expanded="false"[^>]*>.*?${COPY.checks.passedCount(2)}.*?</button><div id="oa-passed-[^"]*" hidden>.*?${COPY.wordpress.core}.*?</div></div><p class="oa-wp__note">`, 's'),
    );
  });
});

describe('CheckList all-clear line', () => {
  it('hidden when passed checks exist, shown when there are none', () => {
    const withPassed = renderToString(h(CheckList, { checks: [{ id: 'sec-https', status: 'pass', detail: 'ok' }] }));
    expect(withPassed).not.toContain(COPY.checks.allClear);
    expect(withPassed).toContain(COPY.checks.passedCount(1));
    expect(renderToString(h(CheckList, { checks: [] }))).toContain(COPY.checks.allClear);
  });
});

describe('AI idea cards', () => {
  const ai = sampleAi();
  const quoteIdea = {
    ...ai.opportunities[0]!,
    basis: [{ kind: 'quote' as const, quote: 'We key in every invoice', pageUrl: 'https://acme.example/', pageLabel: 'Home' }],
  };

  it('quote card: label and "See it on" link in one header row, quote below', () => {
    const html = renderToString(h(AiOpportunities, { report: report({ ai: { ...ai, opportunities: [quoteIdea] } }), request }));
    expect(html).toMatch(
      /<div class="oa-basis__head"><span class="oa-basis__kind">From your website<\/span><a class="oa-basis__link"[^>]*>See it on: Home.*?<\/a><\/div><blockquote/s,
    );
  });

  it('confidence: production pill; its meaning is the first muted line of "Why we think so", not beside the pill', () => {
    expect(CONFIDENCE_LABELS).toEqual({ likely: 'Likely fit', 'worth-checking': 'Worth checking' });
    expect(CONFIDENCE_MEANINGS).toEqual({
      likely: 'Rated likely fit: your site or your answers point to this directly.',
      'worth-checking': 'Rated worth checking: the evidence is indirect, so it is best confirmed in a conversation.',
    });
    const html = renderToString(h(AiOpportunities, { report: report(), request }));
    expect(html).toContain(
      `<span class="oa-pill oa-pill--confidence-likely"><span class="oa-visually-hidden">${COPY.ai.confidenceLabel}: </span>Likely fit</span></summary>`,
    );
    expect(html).toContain(
      `<dt>${COPY.ai.whyWeThinkSo}</dt><dd><p class="oa-muted oa-small oa-confidence-note">${CONFIDENCE_MEANINGS.likely}</p><ul class="oa-basis-list">`,
    );
    expect(html).not.toContain('oa-confidence__meaning');
  });
});

describe('links', () => {
  it('contact link is tagged, with no invented pre-selection parameter', () => {
    const u = new URL(CTA.contact.url);
    expect(`${u.origin}${u.pathname}`).toBe('https://offshorly.com/contact/');
    expect(Object.fromEntries(u.searchParams)).toEqual({ utm_source: 'offshorly-audit', utm_medium: 'report' });
  });
});

// ---------- Fable design and copy review, 27 Nov 2026 (specs/fable-review-2026-11-27.md) ----------

describe('§1 "customer", not "buyer"', () => {
  it('visitor copy says customer; the form heading stays', () => {
    expect(COPY.verdict.scoreLabel).toBe('Customer fit');
    expect(COPY.buyerFit.heading).toBe('Customer fit');
    expect(COPY.sectionLabels['buyer-fit']).toBe('Customer fit');
    expect(COPY.report.tabWebsiteHint).toBe('Customer fit, SEO, security, speed');
    expect(scoreBand(50)?.text).toBe('Losing this customer to clearer competitors');
    expect(CHECK_TEXT['geo-questions'].label).toBe("Answers customers' questions");
  });

  it('no visible "buyer" anywhere in the report (live and print) or the copy file', () => {
    const live = renderToString(h(Report, { report: report(), request }));
    const printed = renderToString(h(Report, { report: report(), request, mode: 'print' }));
    for (const html of [live, printed]) expect(textOnly(html)).not.toMatch(/buyer/i);
    // String values only (keys such as buyerToggle are identifiers); templates are covered by the renders above.
    const values = (o: unknown): string[] =>
      typeof o === 'string' ? [o] : o && typeof o === 'object' ? Object.values(o).flatMap(values) : [];
    expect(values([COPY, CHECK_TEXT]).join('\n')).not.toMatch(/buyer/i);
  });
});

describe('§2 evidence cards', () => {
  const q = (effect: 'for' | 'against' | undefined, quote: string) => ({ quote, effect, note: 'Claims sector experience but names no client.', pageUrl: 'https://acme.example/', pageLabel: 'Homepage' });

  it('label with ✓/✕ and "See it on" in one row, then the quote, then "Why:"', () => {
    const against = renderToString(h(Quote, { q: q('against', 'We know logistics') }));
    expect(against).toMatch(
      /<figcaption class="oa-quote__head"><span class="oa-quote__label"><span class="oa-quote__mark" aria-hidden="true">✕ <\/span>Working against you<\/span><a class="oa-quote__link"[^>]*>See it on: Homepage.*?<\/a><\/figcaption><blockquote class="oa-quote__text">“We know logistics”<\/blockquote><p class="oa-quote__note">Why: Claims sector experience but names no client.<\/p>/s,
    );
    const helps = renderToString(h(Quote, { q: q('for', 'x') }));
    expect(helps).toContain('<span class="oa-quote__mark" aria-hidden="true">✓ </span>Working for you');
    // A neutral quote has no label (as in production); the link still sits right.
    const neutral = renderToString(h(Quote, { q: q(undefined, 'x') }));
    expect(neutral).toMatch(/<figcaption class="oa-quote__head"><a class="oa-quote__link"/);
    expect(css).toMatch(/\.oa-quote__link \{[^}]*margin-left: auto;/);
  });

  it('"Working against you" first; a lone card spans the full width', () => {
    const bf: BuyerFit = {
      ...sampleBuyerFit(),
      criteria: [{ name: 'Proof', score: 4, reasoning: 'Thin.', weight: 'high', evidence: [q('for', 'HELPS'), q('against', 'HURTS')] }],
    };
    const html = renderToString(h(BuyerFitDetail, { buyerFit: bf, pending: false }));
    expect(html.indexOf('HURTS')).toBeLessThan(html.indexOf('HELPS'));
    expect(css).toMatch(/\.oa-criterion__quotes > \.oa-quote:only-child \{\s*grid-column: 1 \/ -1;/);
  });
});

describe('§3 action plan', () => {
  const actions: BuyerFit['actions'] = [
    { text: 'Name a client', horizon: 'now', impact: 'high', effort: 'medium', owner: 'marketing' },
    { text: 'Add prices', horizon: 'now', impact: 'medium', effort: 'low', owner: 'leadership' },
    { text: 'Add a case study', horizon: 'now', impact: 'high', effort: 'high', owner: 'marketing' },
    { text: 'Rebuild services page', horizon: 'later', impact: 'medium', effort: 'high', owner: 'developer' },
    { text: 'Video testimonials', horizon: 'later', impact: 'low', effort: 'high', owner: 'marketing' },
  ];

  it('one numbered list across "Do first" and "Do later" cards, each row with a plain meta line', () => {
    expect(COPY.buyerFit.actionsSummary(3, 2)).toBe('5 changes: 3 to do first, 2 to do later');
    expect(COPY.buyerFit.actionsSummary(1, 0)).toBe('1 change: 1 to do first');
    const html = renderToString(h(BuyerFitDetail, { buyerFit: sampleBuyerFit(actions), pending: false }));
    expect(html).toContain('5 changes: 3 to do first, 2 to do later');
    expect(html).toContain('<h4 class="oa-eyebrow">Do first</h4>');
    expect(html).toContain('<h4 class="oa-eyebrow">Do later</h4>');
    expect(html).not.toContain('oa-plan-col__note');
    expect(html).toContain('<ol class="oa-fixfirst__list oa-plan" start="4">');
    const laterOnly = renderToString(h(BuyerFitDetail, { buyerFit: sampleBuyerFit(actions.slice(3, 4)), pending: false }));
    expect(laterOnly).toContain('<h4 class="oa-eyebrow">Do later</h4>');
    expect(laterOnly).not.toContain('oa-plan-col--now');
    const nums = [...html.matchAll(/<span class="oa-fixfirst__num" aria-hidden="true">(\d)<\/span>/g)].map((m) => m[1]);
    expect(nums).toEqual(['1', '2', '3', '4', '5']);
    expect(html).toContain(
      '<p class="oa-fixfirst__title">Name a client</p><p class="oa-plan__meta"><span class="oa-plan__impact oa-plan__impact--high">High impact</span><span aria-hidden="true"> · </span>Some work<span aria-hidden="true"> · </span>For marketing</p>',
    );
    expect(html).not.toContain('oa-tags');
    expect(html).not.toContain('class="oa-actions"'); // the old class was also hidden by the print rule
  });
});

describe('§4 tabs', () => {
  it('segmented control: ARIA kept, arrow only on the unselected tab', () => {
    const html = renderToString(h(Report, { report: report(), request }));
    expect(html).toMatch(/role="tab" id="oa-tab-website" class="oa-tab is-selected" aria-selected="true" aria-controls="oa-panel-website"[^>]*tabindex="0"/);
    expect(html).toMatch(/role="tab" id="oa-tab-ai" class="oa-tab" aria-selected="false" aria-controls="oa-panel-ai"[^>]*tabindex="-1"/);
    expect(html.match(/class="oa-tab__arrow" aria-hidden="true">→</g)).toHaveLength(1);
    expect(html.indexOf('oa-tab__arrow')).toBeGreaterThan(html.indexOf('id="oa-tab-ai"'));
    expect(css).not.toMatch(/position:\s*(sticky|fixed)/);
  });

  it('no foot links: the tabs at the top are enough', () => {
    const html = renderToString(h(Report, { report: report(), request }));
    expect(html).not.toMatch(/Next: Where AI can help|Back to: Website audit|oa-tabfoot/);
    expect(css).not.toContain('oa-tabfoot');
  });
});

describe('§5 security intro, §7 PDF hint', () => {
  it('security intro and the waiting text', () => {
    expect(COPY.security.intro).toBe(
      'We checked the security settings your site shows to every visitor, and whether your domain stops other people sending fake emails in your name. We did not try to break in.',
    );
    const busy = renderToString(h(ReportActions, { report: report({ aiStatus: 'pending' }), mode: 'live', onPdf: () => undefined }));
    expect(busy).toContain('oa-actions__hint');
    expect(busy).toContain(COPY.actions.preparing(false, true));
    const idle = renderToString(h(ReportActions, { report: report(), mode: 'live', onPdf: () => undefined }));
    expect(idle).not.toContain('oa-spinner');
    expect(idle).toContain(COPY.actions.done);
  });
});

describe('§6 footer', () => {
  const features = { share: true, shareRetentionDays: 30, email: true };

  it('"About this report": three visible lines and a privacy link, the rest folded in a closed <details>', () => {
    const html = renderToString(h(ReportFooter, { report: report({ attributions: ['Wordfence Intelligence (vulnerability data, https://www.wordfence.com/threat-intel/)'] }), features }));
    expect(html).toMatch(
      /<footer class="oa-report-foot"><h3 class="oa-report-foot__heading">About this report<\/h3><p>We only look at.*?<\/p><p>Your pages and answers.*?<\/p><p>We keep your details in our CRM to follow up\. <a href="[^"]+"[^>]*>Privacy policy.*?<\/a><\/p><details class="oa-report-foot__more"><summary>How we handle your data<\/summary><dl/s,
    );
    const labels = [...html.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]);
    expect(labels).toEqual(['Follow-up', 'Saved reports', 'Idea ratings', 'Usage counts', 'Emailed reports', 'Data sources']);
    expect(html).toContain('<dd>Wordfence Intelligence (vulnerability data, https://www.wordfence.com/threat-intel/).</dd>');
    expect(html).not.toContain('Data sources:');
  });

  it('sharing off keeps its own first item; no Resend row without email; no sources row without sources', () => {
    const html = renderToString(h(ReportFooter, { report: report(), features: { share: false, shareRetentionDays: 30, email: true } }));
    expect(textOnly(html).replace(/&#39;/g, "'")).toContain(` Saved reports  ${COPY.footer.savedOff} `);
    expect(html).not.toContain('Resend');
    expect(html).not.toContain('Data sources');
  });

  it('"How we handle your data" is closed in live and shared, open only in print; ?expand=1 only touches Collapsible', () => {
    const closed = /<details class="oa-report-foot__more"><summary>/;
    expect(renderToString(h(Report, { report: report(), request, features }))).toMatch(closed);
    expect(renderToString(h(Report, { report: report(), request, mode: 'shared', features }))).toMatch(closed);
    expect(renderToString(h(Report, { report: report(), request, mode: 'print', features }))).toContain('<details class="oa-report-foot__more" open>');
    expect(readFileSync(join(ROOT, 'src/components/WhatWeRead.tsx'), 'utf8')).not.toMatch(/DEV_EXPAND|expand/);
  });

  it('the data panel: bounded tint box, +/− icon on the summary, focus ring, label column from 600px, icon hidden in print', () => {
    expect(css).toMatch(/\.oa-report-foot__more \{[^}]*background: var\(--oa-tint\);[^}]*border: 1px solid var\(--oa-card-border\);[^}]*border-radius: 12px;/);
    expect(css).toMatch(/\.oa-report-foot__more > summary::before,\s*\.oa-opp__fold > summary::before \{\s*content: '\+';/);
    expect(css).toMatch(/\.oa-report-foot__more\[open\] > summary::before,\s*\.oa-opp__fold\[open\] > summary::before \{\s*content: '−';/);
    expect(css).toMatch(/\.oa-report-foot__more > summary:focus-visible \{\s*outline: 2px solid var\(--oa-purple\);/);
    expect(css).toMatch(/@media \(min-width: 600px\) \{\s*\.oa-report-foot__list > div \{\s*grid-template-columns: 160px 1fr;/);
    expect(css).toMatch(/@media print[\s\S]*\.oa-report-foot__more > summary::before,\s*\.oa-opp__fold > summary::before \{\s*display: none;/);
    expect(css).not.toMatch(/\.oa-opp__toggle|\.oa-opp__detail\[hidden\]/);
    expect(css).toMatch(/\.oa-opp__service \+ \.oa-feedback \{[^}]*border-top: 0;/);
  });

  it('report footer details are open in print and closed live', () => {
    const printed = renderToString(h(Report, { report: report(), request, mode: 'print', features }));
    expect(printed).toContain('<details class="oa-report-foot__more" open>');
    const live = renderToString(h(Report, { report: report(), request, features }));
    expect(live).toContain('<details class="oa-report-foot__more">');
  });
});

describe('§8 general', () => {
  it('title; production context lines (all visible, no toggle); production weight labels; customer-fit intro; no score explainer', () => {
    const html = renderToString(h(Report, { report: report(), request }));
    expect(html).toContain('>Website audit for acme.example</h2>');
    expect(html).toMatch(
      /<div class="oa-context"><p class="oa-context__meta">20 November 2026 · Bookkeeping firm<\/p><\/div>/,
    );
    expect(html).not.toContain('oa-persona');
    expect(html).not.toContain('10-person firm');
    const oldSnapshot = {
      ...sampleBuyerFit(),
      persona: { role: 'Owner', size: '10-person firm', sector: 'Hospitality', trigger: 'Accounts are a mess' },
      personaInferred: true,
    } as BuyerFit;
    const oldHtml = renderToString(h(Report, { report: report({ buyerFit: oldSnapshot }), request }));
    expect(oldHtml).not.toContain('10-person firm');
    expect(html).not.toMatch(/Why this customer|<details class="oa-context/);
    expect(html).toContain('<span class="oa-weight oa-weight--high">Critical</span>');
    expect(COPY.buyerFit.weight).toEqual({ high: 'Critical', medium: 'Important', low: 'Supporting' });
    expect(css).toMatch(/\.oa-weight--high \{\s*background: var\(--oa-white\);\s*border-color: var\(--oa-error\);\s*color: var\(--oa-error-text\);/);
    expect(COPY.buyerFit.intro).toBe(
      'Each criterion is scored out of 10 from what your pages actually say. The overall score is an average in which the criteria that matter most to this customer count more: critical three times, important twice and supporting once, so it can differ slightly from a simple average.',
    );
    expect(html).toContain(COPY.buyerFit.intro);
    expect(html).not.toContain('How well your site persuades');
  });

  it('"What\'s working" and "Fix these first" stack full width, with a 3-column strip and two fix columns from 780px', () => {
    expect(css).toMatch(/\.oa-split \{\s*display: grid;\s*grid-template-columns: 1fr;/);
    expect(css).toMatch(/@media \(min-width: 780px\) \{\s*\.oa-working__list \{\s*display: grid;\s*grid-template-columns: repeat\(3, 1fr\);/);
    expect(css).toMatch(/\.oa-split \.oa-fixfirst__list \{\s*display: block;\s*column-count: 2;/);
  });

  it('the web-search line is unchanged from production', () => {
    expect(COPY.whatWeRead.searched('agencies')).toBe('We also searched the web for examples from agencies. Nothing about you or your site was sent.');
  });

  it('pending report: one spinner, one sentence and shimmer bars per section', () => {
    const pending = report({ buyerFitStatus: 'pending', buyerFit: undefined, aiStatus: 'pending', ai: undefined });
    const html = renderToString(
      h(Report, { report: pending, request, actions: h(ReportActions, { report: pending, mode: 'live', onPdf: () => undefined }) }),
    );
    const header = html.slice(0, html.indexOf('role="tablist"'));
    expect(header).not.toContain(COPY.verdict.pending);
    expect(header).not.toContain(COPY.report.pending);
    expect(html.slice(html.indexOf('oa-verdict'))).toContain(COPY.verdict.pending);
    expect(html).toContain(COPY.whatsWorking.pending);
    expect(html).toContain(`>${COPY.report.tabAiPending}</span>`);
    expect(html).toContain('oa-skeleton');
    expect(html.split('class="oa-spinner')).toHaveLength(2);
  });

  it('44px tap targets on touch screens', () => {
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*\.oa-button,\s*\.oa-link-button,\s*\.oa-feedback__button \{\s*min-height: 44px;/);
  });

  it('placeholder and upcoming loading stages meet 4.5:1', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    const placeholder = /\.oa-input::placeholder \{\s*color: (#[0-9a-f]{6})/.exec(css)?.[1] ?? '';
    const stage = /\.oa-stage \{[^}]*color: (#[0-9a-f]{6})/.exec(css)?.[1] ?? '';
    expect(ratio(placeholder, '#f7f7fa')).toBeGreaterThanOrEqual(4.5); // input fill
    expect(ratio(stage, '#1c1c22')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Foundry card', () => {
  const security = [
    { id: 'sec-csp', status: 'fail', detail: 'No CSP.' },
    { id: 'sec-spf', status: 'fail', detail: 'No SPF.' },
    { id: 'sec-dmarc', status: 'warn', detail: 'No DMARC.' },
    { id: 'sec-https', status: 'pass', detail: 'HTTPS.' },
    { id: 'wp-plugins', status: 'warn', detail: 'Old plugins.' },
  ] as const;
  const health = [
    { id: 'seo-h1', status: 'warn', detail: 'No h1.' },
    { id: 'geo-nojs', status: 'fail', detail: 'Needs JS.' },
    { id: 'geo-structured', status: 'warn', detail: 'No schema.' },
    { id: 'seo-title', status: 'fail', detail: 'No title.' },
    { id: 'spd-ttfb', status: 'warn', detail: 'Slow.' },
  ] as const;
  const on = (platform: AuditReport['cms']['platform'], sec: readonly object[] = security, hea: readonly object[] = health) =>
    report({
      cms: { platform },
      security: { score: 50, checks: [...sec] },
      health: { score: 80, checks: [...hea], measuredByGoogle: false },
    } as Partial<AuditReport>);

  it('shows for WordPress, Wix, Squarespace and Framer only', () => {
    for (const p of ['wordpress', 'wix', 'squarespace', 'framer'] as const) expect(foundryOffer(on(p))?.platform).toBeTruthy();
    for (const p of ['shopify', 'webflow', 'drupal', 'joomla', 'unknown'] as const) expect(foundryOffer(on(p))).toBeNull();
  });

  it('counts developer-owned issues per area, skipping email DNS, structured data, marketing items and passes', () => {
    const offer = foundryOffer(on('wix'));
    expect(offer?.counts).toEqual({ security: 2, seo: 2, performance: 1 });
    expect(offer?.total).toBe(5);
  });

  it('renders the two-part heading, stat panel, per-area count notes and no repeated finding list', () => {
    const html = renderToString(h(FoundryCard, { report: on('wix') }));
    const text = textOnly(html);
    expect(html).toContain('Your site runs on Wix.');
    expect(html).toContain('Foundry can flatten it.');
    expect(html).toContain('Foundry by Offshorly');
    expect(html).toContain('<span class="oa-foundry__num">5</span>');
    expect(text.replace(/\s+/g, ' ')).toContain('5 issues in areas Foundry improves');
    expect(text).toContain('Free 30-minute call.');
    for (const b of COPY.foundry.benefits) expect(text).toContain(b.label);
    expect(html.match(/oa-tile__title/g)).toHaveLength(4);
    expect(html.match(/oa-pill--warn/g)).toHaveLength(3);
    expect(text).toContain('2 issues found');
    expect(text).toContain('1 issue found');
    expect(html).not.toContain('oa-checklist');
    expect(html).not.toContain('oa-check');
    expect(html).toContain('Book a call about Foundry');
    expect(html).toContain('utm_content=foundry');
    expect(renderToString(h(FoundryCard, { report: on('unknown') }))).toBe('');
  });

  it('uses the singular caption for one issue and omits notes for empty areas', () => {
    const html = renderToString(h(FoundryCard, { report: on('wix', [security[0]], []) }));
    expect(html).toContain('<span class="oa-foundry__num">1</span>');
    expect(textOnly(html).replace(/\s+/g, ' ')).toContain('1 issue in areas Foundry improves');
    expect(html).toContain('<span class="oa-foundry__unit">issue</span>');
    expect(html.match(/oa-pill--warn/g)).toHaveLength(1);
    expect(textOnly(html)).toContain('1 issue found');
  });

  it('renders tiles with no stat panel or notes when nothing is found', () => {
    const html = renderToString(h(FoundryCard, { report: on('wix', [security[3]], []) }));
    expect(html.match(/oa-tile__title/g)).toHaveLength(4);
    expect(html).not.toContain('oa-foundry__stat');
    expect(textOnly(html)).not.toContain('in areas Foundry improves');
    expect(html).not.toContain('oa-pill');
  });
});

describe('SecuritySection help link', () => {
  const link = (cms: AuditReport['cms']) =>
    renderToString(h(ForceOpenContext.Provider, { value: true }, h(SecuritySection, { report: report({ cms }) }))).match(/<p class="oa-helplink"><a[^>]*href="([^"]*)"/)?.[1];

  it('points WordPress sites at the Foundry booking call', () => {
    const wp: WordPressInfo = { core: { version: '6.8', source: 'generator', latest: '6.8', status: 'latest' }, components: [], xmlrpcAdvertised: false, versionExposed: true, vulnSource: null };
    expect(link({ platform: 'wordpress', wordpress: wp })).toContain('utm_content=foundry');
  });

  it('keeps other platforms on the websites service page', () => {
    expect(link({ platform: 'wix' })).toContain('/websites/');
  });
});
