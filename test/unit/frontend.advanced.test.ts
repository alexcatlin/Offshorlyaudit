import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import type { AdvancedAgentResult, AdvancedBlueprint, AiOpportunity, AuditReport } from '../../shared/types.js';
import { AdvancedView, agentStateOf, announceOf, barOf, cardOf, clearPickError, headingOf, preselect, progressOf, runAgentLoop, showAdvanced, stepAfterError } from '../../src/components/Advanced.js';
import type { Step, ViewProps } from '../../src/components/Advanced.js';
import { Blueprint, blueprintStats } from '../../src/components/Blueprint.js';
import { Report } from '../../src/components/Report.js';
import { footerItems } from '../../src/components/WhatWeRead.js';
import { COPY } from '../../src/content/copy.js';
import { AuditError, toAuditError } from '../../src/lib/errors.js';

const AD = COPY.advanced;

const idea = (title: string): AiOpportunity => ({
  title,
  process: 'By hand.',
  basis: [{ kind: 'stack', techId: 'hubspot', name: 'HubSpot' }],
  aiApproach: 'Draft it.',
  efficiency: 'turnaround',
  measureFirst: 'Per week.',
  confidence: 'likely',
  service: { id: 'ai-automation', name: 'AI Automation', url: 'https://offshorly.com/ai-automation-agency/' },
});

const report = (over: Partial<AuditReport> = {}): AuditReport => ({
  auditId: 'a1',
  auditedAt: '2026-11-20T10:00:00Z',
  url: 'https://a.com/',
  domain: 'a.com',
  pagesRead: [],
  aiStatus: 'ok',
  ai: { business: { summary: 'A firm.', customers: 'b2b' }, opportunities: [idea('First idea'), idea('Second idea')], notWorthIt: 'Calls.' },
  buyerFitStatus: 'ok',
  security: { score: 50, checks: [] },
  health: { score: 80, checks: [], measuredByGoogle: false },
  cms: { platform: 'unknown' },
  stack: [],
  fixFirst: [],
  attributions: [],
  ...over,
});

const done: AdvancedAgentResult[] = [
  { agent: 'research', finding: 'Quotes take a day.', evidence: [{ quote: 'Reply in a day', pageUrl: 'https://a.com/contact/', pageLabel: 'Contact' }] },
  { agent: 'process', finding: 'Mapped four steps.' },
  { agent: 'risk', finding: 'Added one check.' },
];

const bp: AdvancedBlueprint = {
  title: 'Faster quotes',
  summary: 'Drafts replies.',
  nodes: [
    { kind: 'trigger', title: 'A request arrives', detail: 'By email.', tools: ['Xero'], handoff: 'the request' },
    { kind: 'agent', title: 'Draft it', detail: 'The agent drafts.', handoff: 'a draft' },
    { kind: 'check', title: 'Check it', detail: 'A person checks.' },
    { kind: 'outcome', title: 'Quote sent', detail: 'On time.' },
  ],
  measureFirst: 'Time per quote.',
  risks: ['Misreads'],
  buildFirst: 'One quote type.',
};

const running = (n: number, error?: string): Extract<Step, { kind: 'running' }> => ({
  kind: 'running',
  questions,
  done: done.slice(0, n),
  ...(error ? { error } : {}),
});

const statuses = (html: string) => [...html.matchAll(/<output class="oa-visually-hidden">([^<]*)<\/output>/g)].map((m) => m[1]);

const questions = [
  { text: 'How does it arrive?', choices: ['Email', 'Phone'] },
  { text: 'Who checks it?', choices: ['Owner', 'Nobody'] },
];

const view = (step: Step, over: Partial<ViewProps> = {}) =>
  renderToString(
    h(AdvancedView, { id: 'x', step, ideas: ['First idea', 'Second idea'], votes: {}, pick: null, other: '', picks: [], notes: [], salesAlert: false, ...over }),
  );

describe('showAdvanced / preselect / stepAfterError', () => {
  it('gates on flag, session and ready ideas', () => {
    const on = { advanced: true };
    expect(showAdvanced(on, 'S', report())).toBe(true);
    expect(showAdvanced({ advanced: false }, 'S', report())).toBe(false);
    expect(showAdvanced(null, 'S', report())).toBe(false);
    expect(showAdvanced(on, null, report())).toBe(false);
    expect(showAdvanced(on, 'S', report({ aiStatus: 'pending' }))).toBe(false);
    expect(showAdvanced(on, 'S', report({ ai: { business: { summary: 'x', customers: 'b2b' }, opportunities: [], notWorthIt: '' } }))).toBe(false);
  });

  it('preselects the lowest useful idea inside the count', () => {
    expect(preselect({}, 3)).toBeNull();
    expect(preselect({ 1: 'up', 2: 'up' }, 3)).toBe(1);
    expect(preselect({ 0: 'down', 5: 'up' }, 3)).toBeNull();
  });

  it('maps each error code to a step', () => {
    const back = { kind: 'pick' } as const;
    const err = (status: number, code: string) => toAuditError(status, { code, error: 'x' });
    expect(stepAfterError(err(410, 'session_expired'), back)).toEqual({ kind: 'expired' });
    expect(stepAfterError(err(503, 'advanced_full'), back)).toEqual({ kind: 'full' });
    expect(stepAfterError(err(409, 'advanced_used'), back)).toEqual({ kind: 'final' });
    expect(stepAfterError(err(503, 'busy'), back)).toEqual({ kind: 'pick', error: err(503, 'busy').message });
    expect(stepAfterError(err(429, 'rate_limited'), back)).toMatchObject({ kind: 'pick', error: expect.stringContaining('minute') });
    expect(stepAfterError(err(500, 'server_error'), back)).toEqual({ kind: 'pick', error: AD.failed });
    expect(stepAfterError(new AuditError('network', 'offline'), { kind: 'questions', questions })).toEqual({ kind: 'questions', questions, error: AD.failed });
    expect(stepAfterError(new Error('boom'), back)).toEqual({ kind: 'pick', error: AD.failed });
  });

  it('a failed agent keeps its finished work; a used run ends in final', () => {
    expect(stepAfterError(new Error('boom'), running(1))).toEqual({ ...running(1), error: AD.failed });
    expect(stepAfterError(toAuditError(409, { code: 'advanced_used', error: 'x' }), running(1))).toEqual({ kind: 'final' });
  });
});

describe('AdvancedView', () => {
  const cta = 'utm_content=ai-top';

  it('idle shows the compact card with a pop-up trigger', () => {
    const html = view({ kind: 'idle' });
    expect(html).toContain(AD.heading);
    expect(html).toContain(AD.cardIntro);
    expect(html).toContain(AD.start);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('<dialog');
    expect(html).toContain(`aria-label="${AD.close}"`);
  });

  it('cardOf maps every step to heading, text and button', () => {
    expect(cardOf({ kind: 'idle' })).toEqual({ heading: AD.heading, text: AD.cardIntro, button: AD.start });
    for (const step of [{ kind: 'pick' }, { kind: 'pick', error: AD.pickRequired }] as const) {
      expect(cardOf(step)).toEqual({ heading: AD.heading, text: AD.cardIntro, button: AD.start });
    }
    for (const step of [{ kind: 'asking' }, { kind: 'questions', questions }] as const) {
      expect(cardOf(step)).toEqual({ heading: AD.heading, text: AD.cardIntro, button: AD.resume });
    }
    expect(cardOf(running(1))).toEqual({ heading: AD.runHeading, text: AD.cardWorking(2, AD.agents.process.name), button: AD.watch });
    expect(cardOf(running(1, AD.failed)).text).toBe(AD.cardStopped);
    expect(cardOf({ kind: 'blueprint', done, blueprint: bp })).toEqual({ heading: AD.readyHeading, text: bp.title, button: AD.view });
    expect(cardOf({ kind: 'full' })).toEqual({ heading: AD.fullHeading, text: AD.fullText, button: null });
    expect(cardOf({ kind: 'final' })).toEqual({ heading: AD.finalHeading, text: AD.finalText, button: null });
    expect(cardOf({ kind: 'expired' })).toEqual({ heading: AD.expiredHeading, text: AD.expired, button: null });
  });

  it('progressOf numbers the three steps and hides it elsewhere', () => {
    expect(progressOf({ kind: 'pick' })).toBe(1);
    expect(progressOf({ kind: 'asking' })).toBe(2);
    expect(progressOf({ kind: 'questions', questions })).toBe(2);
    expect(progressOf(running(0))).toBe(3);
    expect(progressOf({ kind: 'blueprint', done, blueprint: bp })).toBeNull();
    for (const kind of ['idle', 'full', 'final', 'expired'] as const) expect(progressOf({ kind })).toBeNull();
    const html = view({ kind: 'questions', questions });
    expect(/<h2[^>]*>.*Step 2 of 3/.exec(html)).toBeTruthy();
    expect(html).toContain(AD.progress(2));
    expect(view(running(0))).toContain('Step 3 of 3');
    expect(view(running(0))).toContain('oa-sheet__bar');
    expect(view(running(0))).toContain('width:45%');
    expect(view(running(1))).toContain(AD.agentProgress(2));
    const bpHtml = view({ kind: 'blueprint', done, blueprint: bp });
    expect(bpHtml).not.toMatch(/Step \d of 3/);
    expect(bpHtml).not.toContain('oa-sheet__bar');
  });

  it('barOf reports real progress', () => {
    expect(barOf({ kind: 'pick' })).toBe(15);
    expect(barOf({ kind: 'asking' })).toBe(30);
    expect(barOf({ kind: 'questions', questions })).toBe(30);
    expect([0, 1, 2, 3].map((n) => barOf(running(n)))).toEqual([45, 63, 81, 99]);
    expect(barOf({ kind: 'blueprint', done, blueprint: bp })).toBeNull();
    expect(barOf({ kind: 'idle' })).toBeNull();
  });

  it('the done beat shows a ready heading, not the stopped card', () => {
    expect(headingOf(running(3))).toBe(AD.runDoneHeading);
    expect(headingOf(running(2))).toBe(AD.runHeading);
    expect(cardOf(running(3))).toEqual({ heading: AD.readyHeading, text: AD.runDoneHeading, button: AD.watch });
    expect(cardOf(running(3, AD.failed)).text).toBe(AD.cardStopped);
    const html = view(running(3));
    expect(html).toContain(AD.agentProgress(3));
    expect(html).toContain('width:99%');
    expect(html.match(/oa-run__agent--done/g)).toHaveLength(3);
  });

  it('pick marks the voted idea, offers Something else and a legend', () => {
    const html = view({ kind: 'pick' }, { pick: 1, votes: { 1: 'up' } });
    expect(html).toContain(AD.pickLegend);
    expect(html).toContain(AD.other);
    expect(html).toContain(AD.votedHint);
    expect(/<input[^>]*checked[^>]*>/.exec(html)?.[0]).toBeTruthy();
    expect(html.match(/checked/g)).toHaveLength(1);
    expect(view({ kind: 'pick' }, { pick: 'other', other: 'invoices' })).toContain(AD.otherLabel);
    expect(view({ kind: 'pick', error: AD.pickRequired })).toContain('role="alert"');
  });

  it('pick links the fieldset to the error and flags an empty Something else', () => {
    const html = view({ kind: 'pick', error: AD.pickRequired }, { pick: 'other', other: '' });
    expect(/<fieldset[^>]*aria-describedby="x-err"/.exec(html)).toBeTruthy();
    expect(/<input[^>]*type="text"[^>]*aria-invalid="true"/.exec(html)).toBeTruthy();
    expect(view({ kind: 'pick' }, { pick: 'other', other: '' })).not.toContain('aria-invalid');
    expect(view({ kind: 'pick', error: AD.pickRequired }, { pick: 'other', other: 'x' })).not.toContain('aria-invalid');
  });

  it('errors render inside the footer', () => {
    const html = view({ kind: 'questions', questions, error: AD.failed });
    expect(html.indexOf('oa-sheet__foot')).toBeGreaterThan(-1);
    expect(html.indexOf('role="alert"')).toBeGreaterThan(html.indexOf('oa-sheet__foot'));
  });

  it('asking shows a status and is busy', () => {
    const html = view({ kind: 'asking' }, { chosenTitle: 'First idea' });
    expect(html).toContain(AD.loadingQuestions);
    expect(html).toContain('oa-advanced__asking');
    expect(html).not.toContain('oa-run__agent');
    expect(html).not.toContain('oa-activity');
    expect(html).not.toContain('oa-skeleton');
    expect(view({ kind: 'asking' })).toContain('<output>');
    expect(view({ kind: 'asking' })).toContain('aria-busy="true"');
  });

  it('questions: one fieldset each, unique names, notes, no time-sink question, privacy line', () => {
    const html = view({ kind: 'questions', questions }, { picks: [0, null], notes: ['', ''] });
    expect(html.match(/<fieldset/g)).toHaveLength(2);
    expect(new Set(html.match(/name="x-q\d"/g)).size).toBe(2);
    expect(html.match(new RegExp(`${AD.noteLabel}<span class="oa-visually-hidden">`, 'g'))).toHaveLength(2);
    expect(html).not.toContain("What eats most of your team's week?");
    expect(html).toContain(AD.privacy(false));
    expect(html).not.toContain('email them to our sales team');
    expect(view({ kind: 'questions', questions }, { salesAlert: true })).toContain('email them to our sales team');
    expect(view({ kind: 'questions', questions }, { chosenTitle: 'First idea' })).toContain(AD.questionsIntro('First idea').replaceAll('"', '&quot;'));
  });

  it('agentStateOf and announceOf follow the finished agents', () => {
    expect([0, 1, 2].map((i) => agentStateOf(running(1), i))).toEqual(['done', 'working', 'queued']);
    expect([0, 1, 2].map((i) => agentStateOf(running(1, AD.failed), i))).toEqual(['done', 'failed', 'queued']);
    expect(announceOf(running(0))).toBe('Research agent working.');
    expect(announceOf(running(1))).toBe('Research agent done. Process agent working.');
    expect(announceOf(running(1, AD.failed))).toBe('');
    expect(announceOf({ kind: 'pick' })).toBe('');
  });

  it('running lists the three agents with their findings and a keep-reading footer', () => {
    const html = view(running(1));
    expect(html.match(/oa-run__agent /g)).toHaveLength(3);
    expect(html).toContain(AD.agents.process.doing[0]);
    expect(html).not.toContain(AD.agents.process.doing[1]);
    expect(html).not.toContain(`>${AD.status.working}<`);
    expect(html).not.toContain(`>${AD.status.done}<`);
    expect(html).toContain(`>${AD.status.queued}<`);
    expect(html).not.toContain('oa-activity__line--done');
    expect(html).toContain('oa-run__agent oa-run__agent--queued');
    expect(html.match(/aria-live/g)).toHaveLength(1);
    expect(html).toContain('From your Contact page');
    expect(html).toContain(AD.handoff.research);
    expect(html).toContain(AD.keepReading);
    expect(html).not.toContain('aria-busy="true"');
    expect(html).not.toContain(AD.retry);
  });

  it('running keeps the live region in the open dialog or on the card, never both', () => {
    const open = statuses(view(running(1), { open: true }));
    expect(open[0]).toBe('');
    expect(open[1]).toBe(announceOf(running(1)));
    const closed = statuses(view(running(1), { open: false }));
    expect(closed[0]).toContain(AD.cardWorking(2, AD.agents.process.name));
  });

  it('a failed agent shows an alert, Stopped and Try again', () => {
    const html = view(running(1, AD.failed));
    expect(html).toContain('role="alert"');
    expect(html).toContain(AD.retry);
    expect(html).toContain(AD.status.failed);
  });

  it('blueprint draws the diagram, the notes, the agent log and the booking card', () => {
    const html = view({ kind: 'blueprint', done, blueprint: bp });
    expect(html).toContain(`<ol class="oa-bp" aria-label="${AD.bp.listLabel}"`);
    expect(html.match(/oa-bp__node--/g)).toHaveLength(4);
    for (const label of Object.values(AD.bp.kind)) expect(html).toContain(label);
    expect(html).toContain('<li class="oa-chip">Xero</li>');
    expect(html).toContain(`<span class="oa-bp__handoff-label">${AD.bp.handoffPrefix}</span>the request`);
    expect(html.match(/class="oa-bp__handoff"/g)).toHaveLength(2);
    for (const heading of [AD.buildHeading, AD.measureHeading, AD.risksHeading]) expect(html).toContain(heading);
    expect(html).not.toContain('<details');
    expect(html).toContain(`<p class="oa-advanced__lead">${bp.summary}</p>`);
    expect(html).not.toContain(`<p class="oa-eyebrow">${AD.bp.eyebrow}</p>`);
    expect(new RegExp(`<h2[^>]*><span class="oa-sheet__progress oa-sheet__progress--eyebrow">${AD.bp.eyebrow}.*Faster quotes`).test(html)).toBe(true);
    expect(html).toContain(`<h3 class="oa-eyebrow">${AD.foundHeading}</h3>`);
    expect(html.indexOf(AD.foundHeading)).toBeLessThan(html.indexOf(AD.buildHeading));
    for (const r of done) {
      expect(html).toContain(`<h4 class="oa-run__name">${AD.agents[r.agent].name}</h4>`);
      expect(html).toContain(r.finding);
    }
    expect(html).toContain(AD.planNote);
    expect(html).toContain(cta);
    expect(/<h2[^>]*>.*Faster quotes/.exec(html)).toBeTruthy();
  });

  it('the ready card keeps the dark console with all three agents done, plus one stats line and the open button', () => {
    const html = view({ kind: 'blueprint', done, blueprint: bp });
    expect(html).toContain('oa-advanced__console');
    expect(html.match(/oa-agents__item--done/g)).toHaveLength(3);
    expect(html).not.toContain('oa-advanced--ready');
    expect(html).not.toContain('oa-bpmini');
    expect(html).toContain(`<p class="oa-muted oa-small">${AD.bp.stats(4, 1, 1)}</p>`);
    expect(html).toContain(AD.view);
  });

  it('stats line counts steps, checks and tools', () => {
    expect(AD.bp.stats(7, 2, 2)).toBe('7 steps · 2 human checks · 2 tools');
    expect(AD.bp.stats(1, 1, 1)).toBe('1 step · 1 human check · 1 tool');
  });

  it('the idle card names the eyebrow and hides the agent row from screen readers', () => {
    const html = view({ kind: 'idle' });
    expect(html).toContain(AD.eyebrow);
    expect(html).toContain('<ol class="oa-agents" aria-hidden="true">');
    for (const a of Object.values(AD.agents)) expect(html).toContain(a.name);
  });

  it('blueprintStats counts steps and checks and dedupes tools ignoring case', () => {
    const nodes = [...bp.nodes, { kind: 'agent' as const, title: 'x', tools: ['xero', 'Slack'] }];
    expect(blueprintStats({ ...bp, nodes })).toEqual({ steps: 5, checks: 1, tools: 2 });
  });

  it('Blueprint shows a repeated tool once, ignoring case', () => {
    const nodes = [
      { kind: 'trigger' as const, title: 'a', tools: ['Shared drive'] },
      { kind: 'agent' as const, title: 'b', tools: ['shared drive'] },
    ];
    const html = renderToString(h(Blueprint, { blueprint: { ...bp, nodes } }));
    expect(html.match(/class="oa-chip"/g)).toHaveLength(1);
    expect(html.match(/oa-bp__tools/g)).toHaveLength(1);
  });

  it('clearPickError drops only the pick-required message', () => {
    expect(clearPickError({ kind: 'pick', error: AD.pickRequired })).toEqual({ kind: 'pick' });
    const server: Step = { kind: 'pick', error: 'Server said no' };
    expect(clearPickError(server)).toBe(server);
    const idle: Step = { kind: 'idle' };
    expect(clearPickError(idle)).toBe(idle);
  });

  it('full, final and expired carry the booking card', () => {
    for (const [step, heading, text] of [
      [{ kind: 'full' }, AD.fullHeading, AD.fullText],
      [{ kind: 'final' }, AD.finalHeading, AD.finalText],
      [{ kind: 'expired' }, AD.expiredHeading, AD.expired],
    ] as const) {
      const html = view(step);
      expect(html).toContain(heading);
      expect(html).toContain(text);
      expect(html).toContain(cta);
    }
  });
});

describe('Report advanced slot and footer', () => {
  const withIdeas = report({
    ai: {
      business: { summary: 'A firm.', customers: 'b2b' },
      opportunities: [idea('First idea'), { ...idea('Industry idea'), source: 'industry' }],
      notWorthIt: 'Calls.',
      industryExamples: [{ text: 'Peers draft quotes.', sources: [{ domain: 'x.com', url: 'https://x.com/' }] }],
    },
  });
  const slotProps = { report: withIdeas, request: { url: 'https://a.com/' }, advanced: h('div', { id: 'adv-slot' }) };

  it('puts the card in the AI panel after industry ideas, before examples, not-worth and booking', () => {
    const html = renderToString(h(Report, { ...slotProps, initialTab: 'ai' }));
    const order = [
      html.indexOf('id="oa-panel-ai"'),
      html.indexOf(COPY.ai.industryGroupHeading()),
      html.indexOf('id="adv-slot"'),
      html.indexOf('class="oa-opp-group oa-examples"'),
      html.indexOf(COPY.ai.notWorthItHeading),
      html.lastIndexOf('<aside class="oa-cta"'),
      html.indexOf(COPY.footer.heading),
    ];
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(new Set(order).size).toBe(order.length);
    expect(html.split('id="adv-slot"')).toHaveLength(2);
  });

  it('keeps the AI panel and card mounted but hidden while printing in place', () => {
    expect(renderToString(h(Report, { ...slotProps, mode: 'live' }))).toMatch(/<div class="oa-panel-wrap"><div id="oa-panel-ai"/);
    const print = renderToString(h(Report, { ...slotProps, mode: 'print' }));
    expect(print).toMatch(/<div class="oa-panel-wrap" hidden(="")?><div id="oa-panel-ai"[^>]*>[\s\S]*id="adv-slot"/);
    expect(print.split('id="adv-slot"')).toHaveLength(2);
    expect(print).toContain(`>${COPY.print.aiHeading}</h2>`);
    expect(print).not.toContain('role="tablist"');
    const { advanced: _omit, ...noCard } = slotProps;
    expect(renderToString(h(Report, { ...noCard, mode: 'print' }))).not.toContain('oa-panel-wrap');
  });

  it('hides the card with the AI panel on the Website tab', () => {
    const render = (initialTab: 'website' | 'ai') => renderToString(h(Report, { ...slotProps, initialTab }));
    expect(render('website')).toMatch(/<div class="oa-panel-wrap"><div id="oa-panel-ai"[^>]* hidden/);
    expect(render('ai').match(/<div id="oa-panel-ai"[^>]*>/)?.[0]).not.toContain('hidden');
  });

  it('shows the agents banner above the tabs only when a handler is given and not printing', () => {
    const on = { ...slotProps, onTryAgents: () => {} };
    const live = renderToString(h(Report, on));
    expect(live).toContain('class="oa-agents-banner"');
    expect(live).toContain(AD.banner.text);
    expect(live).toContain(AD.banner.short);
    expect(live).toContain(AD.banner.cta);
    expect(live.match(/<button[^>]*oa-agents-banner"[^>]*>/)?.[0]).not.toContain('aria-label');
    expect(live.slice(live.indexOf('oa-agents-banner'), live.indexOf('role="tablist"'))).not.toContain('aria-hidden="true">New');
    expect(live.indexOf('</header>')).toBeLessThan(live.indexOf('oa-agents-banner'));
    expect(live.indexOf('oa-agents-banner')).toBeLessThan(live.indexOf('role="tablist"'));
    expect(renderToString(h(Report, slotProps))).not.toContain('oa-agents-banner');
    expect(renderToString(h(Report, { ...on, mode: 'print' }))).not.toContain('oa-agents-banner');
  });

  it('banner announces the ready blueprint', () => {
    const html = renderToString(h(Report, { ...slotProps, onTryAgents: () => {}, agentsReady: true }));
    expect(html).toContain(AD.readyHeading);
    expect(html).toContain(`${AD.view}\u00A0→`);
    expect(html).not.toContain(AD.banner.cta);
    expect(html).not.toContain(AD.banner.lead);
  });

  it('footerItems lists agent blueprints only when advanced is on', () => {
    const base = { share: false, shareRetentionDays: 30 };
    expect(footerItems({ ...base, advanced: true }).map(([l]) => l)).toContain(COPY.footer.advancedLabel);
    expect(footerItems(base).map(([l]) => l)).not.toContain(COPY.footer.advancedLabel);
  });
});

describe('runAgentLoop', () => {
  const res = (agent: 'research' | 'process' | 'risk'): AdvancedAgentResult => ({ agent, finding: agent });
  const all = [res('research'), res('process'), res('risk')];

  it('resumes from the agents already done and hands off the blueprint', async () => {
    const calls: [number, unknown][] = [];
    const seen: number[] = [];
    const out = await runAgentLoop(
      async (agent, answers) => {
        calls.push([agent, answers]);
        return agent === 2 ? { done: all, blueprint: bp } : { done: all.slice(0, 2) };
      },
      [{ choice: 1 }],
      [res('research')],
      (d) => seen.push(d.length),
    );
    expect(calls).toEqual([[1, undefined], [2, undefined]]);
    expect(seen).toEqual([2, 3]);
    expect(out).toEqual({ done: all, blueprint: bp });
  });

  it('sends the answers with agent 0 and replays a lost response by catching up', async () => {
    const calls: [number, unknown][] = [];
    const out = await runAgentLoop(
      async (agent, answers) => {
        calls.push([agent, answers]);
        return agent === 0 ? { done: all.slice(0, 2) } : { done: all, blueprint: bp };
      },
      [{ choice: 1 }],
      [],
      () => undefined,
    );
    expect(calls).toEqual([[0, [{ choice: 1 }]], [2, undefined]]);
    expect(out.blueprint).toBe(bp);
  });

  it('throws when a response makes no progress', async () => {
    await expect(runAgentLoop(async () => ({ done: [res('research')] }), [], [res('research')], () => undefined)).rejects.toThrow('no blueprint');
  });
});
