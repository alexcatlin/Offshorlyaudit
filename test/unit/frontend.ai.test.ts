// Amendment 4 front end: the AI tab's two groups and the form order (rendered to HTML).
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import { OTHER_INDUSTRY_FALLBACK_LABEL } from '../../shared/industries.js';
import { CTA } from '../../shared/services.js';
import type { AiOpportunity, AiSection, AuditReport } from '../../shared/types.js';
import { AiOpportunities, industryBadge } from '../../src/components/AiOpportunities.js';
import { ForceOpenContext } from '../../src/components/Collapsible.js';
import { AI_LOADING_STAGES, COPY } from '../../src/content/copy.js';
import { buildRequest, EMPTY_FORM } from '../../src/lib/form.js';

const siteIdea: AiOpportunity = {
  title: 'Triage incoming enquiries',
  process: 'Enquiries are sorted by hand.',
  basis: [{ kind: 'stack', techId: 'hubspot', name: 'HubSpot' }],
  aiApproach: 'Sort and draft replies for review.',
  efficiency: 'turnaround',
  measureFirst: 'Enquiries per week.',
  firstStep: 'Gather last month enquiries and sort them by type.',
  confidence: 'likely',
  service: { id: 'ai-automation', name: 'AI Automation', url: 'https://offshorly.com/ai-automation-agency/' },
  source: 'site',
  industryContext: 'Firms like this often sort enquiries by matter type first.',
};

const industryIdea: AiOpportunity = {
  title: 'First-pass document review',
  process: 'Contracts are likely read in full by a lawyer.',
  basis: [{ kind: 'industry', patternId: 'legal.document-review', industryLabel: 'Legal', text: 'AI reads contracts against a checklist.' }],
  aiApproach: 'Flag unusual clauses for a lawyer to judge.',
  efficiency: 'time-per-task',
  measureFirst: 'Contracts reviewed per month.',
  confidence: 'worth-checking',
  service: { id: 'ai-agent-development', name: 'AI Agent Development', url: 'https://offshorly.com/ai-agent-development/' },
  source: 'industry',
};

const report = (ai: AiSection): AuditReport => ({
  auditId: 'a1',
  auditedAt: '2026-11-20T10:00:00Z',
  url: 'https://a.com/',
  domain: 'a.com',
  pagesRead: [],
  aiStatus: 'ok',
  ai,
  buyerFitStatus: 'ok',
  security: { score: 50, checks: [] },
  health: { score: 80, checks: [], measuredByGoogle: false },
  cms: { platform: 'unknown' },
  stack: [],
  fixFirst: [],
  attributions: [],
});

const section = (opportunities: AiOpportunity[], industry: AiSection['industry'] | null = { id: 'legal', label: 'Legal', inferred: true }): AiSection => ({
  business: { summary: 'A law firm.', customers: 'b2b' },
  ...(industry ? { industry } : {}),
  opportunities,
  notWorthIt: 'Partner relationships.',
});

const render = (ai: AiSection) => renderToString(h(AiOpportunities, { report: report(ai), request: { url: 'https://a.com/' } }));

describe('AiOpportunities (Amendment 4)', () => {
  it('renders both groups, the industry badge, basis and context row; heading counts the total', () => {
    const html = render(section([siteIdea, industryIdea]));
    expect(html).toContain('2 ideas worth testing');
    expect(html).toContain('Legal · inferred from your site');
    const siteAt = html.indexOf(COPY.ai.siteGroupHeading);
    const indAt = html.indexOf('Common in your industry: Legal</h4>');
    expect(siteAt).toBeGreaterThan(-1);
    expect(indAt).toBeGreaterThan(siteAt);
    expect(html).toContain(COPY.ai.industryGroupIntro);
    expect(html).toContain('AI reads contracts against a checklist.');
    expect(html).toContain('<span class="oa-basis__kind">Common in your industry: Legal</span>');
    expect(html).toContain(COPY.ai.inYourIndustry);
    expect(html).toContain(COPY.ai.firstStep);
    expect(html).toContain('Gather last month enquiries and sort them by type.');
    expect(html).toContain('Firms like this often sort enquiries by matter type first.');
    expect(html.indexOf('Triage incoming enquiries')).toBeLessThan(html.indexOf('First-pass document review'));
  });

  it('hides an empty group and the context row when there is no context', () => {
    const onlySite = render(section([{ ...siteIdea, industryContext: undefined }]));
    expect(onlySite).toContain(COPY.ai.siteGroupHeading);
    expect(onlySite).not.toContain('Common in your industry: Legal');
    expect(onlySite).not.toContain(COPY.ai.inYourIndustry);
    const onlyIndustry = render(section([industryIdea]));
    expect(onlyIndustry).not.toContain(COPY.ai.siteGroupHeading);
    expect(onlyIndustry).toContain('Common in your industry: Legal');
    expect(onlyIndustry).not.toContain(COPY.ai.firstStep);
  });

  it('a visitor-chosen industry shows the plain label', () => {
    expect(industryBadge({ id: 'legal', label: 'Legal', inferred: false })).toBe('Legal');
    expect(industryBadge(undefined)).toBeNull();
  });

  it('the generic fallback industry shows no badge and a heading that names no industry', () => {
    const fallback = { id: 'other' as const, label: OTHER_INDUSTRY_FALLBACK_LABEL, inferred: true };
    expect(industryBadge(fallback)).toBeNull();
    const fallbackIdea: AiOpportunity = { ...industryIdea, basis: [{ kind: 'industry', patternId: 'other.enquiry-triage', industryLabel: OTHER_INDUSTRY_FALLBACK_LABEL, text: 'AI sorts enquiries.' }] };
    const html = render(section([fallbackIdea], fallback));
    expect(html).not.toContain('oa-badge--industry');
    expect(html).toContain('Common in businesses like yours</h4>');
    expect(html).toContain('<span class="oa-basis__kind">Common in businesses like yours</span>');
    expect(html).not.toContain('Common in your industry');
    // A free-form `other` label still shows as-is.
    const vet = render(section([industryIdea], { id: 'other', label: 'Veterinary practices', inferred: true }));
    expect(vet).toContain('Veterinary practices · inferred from your site');
    expect(vet).toContain('Common in your industry: Veterinary practices</h4>');
  });

  it('copy: industry group heading and intro', () => {
    expect(COPY.ai.industryGroupHeading('Legal')).toBe('Common in your industry: Legal');
    expect(COPY.ai.industryGroupHeading()).toBe('Common in businesses like yours');
    expect(COPY.ai.basisIndustry('Legal')).toBe('Common in your industry: Legal');
    expect(COPY.ai.basisIndustry()).toBe('Common in businesses like yours');
    expect(COPY.ai.industryGroupIntro).toBe('Common ways businesses like yours use AI. Not checked against your site.');
  });

  it('idea that used the tools answer is shown with the tools answer', () => {
    const request = { url: 'https://a.com/', timeSink: 'Chasing invoices', tools: 'Xero', teamSize: '11-50' as const };
    const show = (field: 'timeSink' | 'tools' | 'teamSize') =>
      renderToString(h(AiOpportunities, { report: report(section([{ ...siteIdea, basis: [{ kind: 'answer', field }] }])), request }));
    const tools = show('tools');
    expect(tools).toContain('You told us');
    expect(tools).toContain('Your tools: Xero');
    expect(tools).not.toContain('Chasing invoices');
    expect(show('timeSink')).toContain('“Chasing invoices”');
    expect(show('teamSize')).toContain('Your team size: 11–50 people');
  });

  it('tolerates older JSON without source, industry or industryContext', () => {
    const { source: _s, industryContext: _c, ...old } = siteIdea;
    const html = render(section([old as AiOpportunity], null));
    expect(html).toContain(COPY.ai.siteGroupHeading);
    expect(html).toContain('Triage incoming enquiries');
    expect(html).not.toContain('inferred from your site');
  });

  it('pending state shows the first staged message and the under-a-minute line', () => {
    const html = renderToString(h(AiOpportunities, { report: { ...report(section([])), aiStatus: 'pending', ai: undefined }, request: { url: 'x' } }));
    expect(html).toContain(AI_LOADING_STAGES[0]!.text);
    expect(COPY.report.pendingDetail).toMatch(/under a minute/);
    expect(AI_LOADING_STAGES.map((s) => s.text)).toEqual([
      'Reading what your business does',
      'Matching common automations in your industry',
      'Checking every quote against your pages',
    ]);
  });
});

describe('business block', () => {
  it('shows the sentence and industry chip but no "Sells to" chip', () => {
    const html = render(section([siteIdea]));
    expect(html).toContain('A law firm.');
    expect(html).toContain('oa-badge--industry');
    expect(html).not.toContain('Sells to');
  });
});

describe('consent copy (Amendment 4)', () => {
  it('lead and privacy notices carry every CRM, Anthropic and privacy-policy statement', () => {
    const notice = `${COPY.form.leadNotice} ${COPY.form.privacyNotice}`;
    expect(notice).toContain("email, site, answers and results to Offshorly's CRM and sales team");
    expect(notice).toContain('One free audit per email.');
    expect(notice).toContain("Anthropic's Claude analyses your site and answers, never your email.");
    expect(CTA.privacy.url).toMatch(/^https:/);
  });
});

describe('buildRequest (Amendment 4)', () => {
  it('includes industry and tools when set; omits them when blank', () => {
    expect(buildRequest({ ...EMPTY_FORM, industry: 'legal', tools: ' Xero ' }, 'https://a.com/')).toMatchObject({ industry: 'legal', tools: 'Xero' });
    const blank = buildRequest({ ...EMPTY_FORM, industry: '', tools: '   ' }, 'https://a.com/');
    expect(blank).not.toHaveProperty('industry');
    expect(blank).not.toHaveProperty('tools');
    expect(buildRequest({ ...EMPTY_FORM, industry: 'nope' as never }, 'https://a.com/')).not.toHaveProperty('industry');
    expect(buildRequest({ ...EMPTY_FORM, tools: 'x'.repeat(400) }, 'https://a.com/').tools).toHaveLength(150);
  });
});

describe('booking cards on the AI tab (spec 002)', () => {
  const links = (html: string) =>
    [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&')).filter((u) => u.startsWith(`${CTA.consultation.url}?`));
  const placement = (url: string) => new URL(url).searchParams.get('utm_content');

  it('with ideas: only the full card at the end (ai), no strip or link above the ideas', () => {
    const html = render(section([siteIdea, industryIdea]));
    expect(links(html).map(placement)).toEqual(['ai']);
    expect(html).not.toMatch(/oa-cta-strip|ideas below/);
    expect(html.match(/class="oa-cta"/g)).toHaveLength(1);
    expect(html.lastIndexOf('class="oa-cta"')).toBeGreaterThan(html.indexOf('Triage incoming enquiries'));
  });

  it('with one idea: the same single end card', () => {
    expect(links(render(section([siteIdea]))).map(placement)).toEqual(['ai']);
  });

  it('with no ideas: one card only (the pitch), no strip', () => {
    const html = render(section([]));
    expect(links(html).map(placement)).toEqual(['pitch']);
    expect(html.match(/class="oa-cta"/g)).toHaveLength(1);
    expect(html).not.toContain('oa-cta-strip');
  });

  it('while the AI is pending: one card only, no strip', () => {
    const html = renderToString(h(AiOpportunities, { report: { ...report(section([siteIdea])), aiStatus: 'pending', ai: undefined }, request: { url: 'x' } }));
    expect(links(html).map(placement)).toEqual(['ai']);
    expect(html.match(/class="oa-cta"/g)).toHaveLength(1);
    expect(html).not.toContain('oa-cta-strip');
  });
});

describe('idea card detail (OR3-T374)', () => {
  const proofIdea: AiOpportunity = { ...siteIdea, proof: { id: 'compliance-tickets', text: 'Tickets cut from 140 to 20.', url: 'https://offshorly.com/case-studies/' } };
  const cards = (html: string) => html.split('<li class="oa-opp').slice(1);
  const at = (s: string, needle: string) => {
    const i = s.indexOf(needle);
    expect(i, needle).toBeGreaterThan(-1);
    return i;
  };

  it('essentials first, one native details per card, detail always in the markup', () => {
    const html = render(section([proofIdea, industryIdea]));
    expect(html.match(/<details class="oa-opp__fold"/g)).toHaveLength(2);
    expect(html).not.toContain('aria-expanded');
    expect(html).not.toContain('oa-chevron');
    expect(html).not.toMatch(/class="oa-opp__detail"[^>]*hidden/);
    expect(html.match(/class="oa-opp__detail"/g)).toHaveLength(2);
    const c = cards(html)[0]!;
    const order = [
      'class="oa-opp__head"',
      'oa-pill',
      COPY.ai.howAiCouldHelp,
      COPY.ai.firstStep,
      'class="oa-opp__detail"',
      COPY.ai.processLabel,
      COPY.ai.whyWeThinkSo,
      COPY.ai.inYourIndustry,
      COPY.ai.likelyBenefit,
      COPY.ai.measureFirst,
      COPY.ai.proofLabel,
      'oa-opp__service',
    ].map((n) => at(c, n));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(c).not.toContain('<button');
  });

  it('numbers continue across the site and industry groups', () => {
    const html = render(section([proofIdea, industryIdea]));
    expect(html).toContain('<span class="oa-opp__num">1.</span>');
    expect(html).toContain('<span class="oa-opp__num">2.</span>');
    expect(html).toContain('<ol class="oa-opps" start="1">');
    expect(html).toContain('<ol class="oa-opps" start="2">');
  });

  it('only the first card starts open; print forces every card open', () => {
    const html = render(section([proofIdea, industryIdea]));
    expect(html.match(/<details class="oa-opp__fold" open>/g)).toHaveLength(1);
    expect(html.indexOf('<details class="oa-opp__fold" open>')).toBeLessThan(html.indexOf(industryIdea.title));
    const printed = renderToString(h(ForceOpenContext.Provider, { value: true }, h(AiOpportunities, { report: report(section([proofIdea, industryIdea])), request: { url: 'https://a.com/' } })));
    expect(printed.match(/<details class="oa-opp__fold" open>/g)).toHaveLength(2);
  });

  const stillOpen = (s: string) => {
    let depth = 0;
    for (const m of s.matchAll(/<div\b|<\/div>/g)) {
      depth += m[0] === '</div>' ? -1 : 1;
      if (depth <= 0) return false;
    }
    return true;
  };

  it('the detail holds every folded row and closes before the service line and feedback', () => {
    const html = renderToString(
      h(AiOpportunities, { report: report(section([proofIdea, industryIdea])), request: { url: 'https://a.com/' }, onVote: async () => ({ ok: true }) as never }),
    );
    for (const c of cards(html)) {
      const d = c.lastIndexOf('<div', at(c, 'class="oa-opp__detail"'));
      const folded = [COPY.ai.processLabel, COPY.ai.whyWeThinkSo, COPY.ai.likelyBenefit, COPY.ai.measureFirst, COPY.ai.proofLabel, COPY.ai.inYourIndustry];
      for (const label of folded.filter((l) => c.includes(l))) {
        const i = c.indexOf(label);
        expect(i, label).toBeGreaterThan(d);
        expect(stillOpen(c.slice(d, i)), `${label} sits inside the open detail`).toBe(true);
      }
      const detail = c.slice(d, at(c, '<p class="oa-opp__service"'));
      expect(detail.match(/<div/g)).toHaveLength(detail.match(/<\/div>/g)?.length ?? -1);
      expect(at(c, 'class="oa-feedback"')).toBeGreaterThan(at(c, 'oa-opp__service'));
    }
  });

  it('an idea without a first step shows no empty row before the detail', () => {
    const c = cards(render(section([industryIdea])))[0]!;
    const head = c.slice(0, at(c, 'class="oa-opp__detail"'));
    expect(head).toContain(COPY.ai.howAiCouldHelp);
    expect(head).not.toContain(COPY.ai.firstStep);
    expect(head).not.toContain('<dd></dd>');
  });

  it('shows the brand mark on the service line', () => {
    const html = render(section([siteIdea]));
    expect(html).toContain('<p class="oa-opp__service"><img src="/offshorly-icon.png" width="16" height="16" alt class="oa-opp__service-logo"/>');
  });
});
