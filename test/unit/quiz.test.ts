import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { IndustryPicker, OptIn, RegionPicker, TeamPicker, TimeSinkPicker, ToolsPicker } from '../../src/components/QuizPickers.js';
import { holdForHint, NameField, Quiz, startError, startStep, StepPrivacy, stepBlocked, stepLabel } from '../../src/components/Quiz.js';
import { App } from '../../src/App.js';
import { isAiDoor, leadTags } from '../../src/lib/door.js';
import { CTA } from '../../shared/services.js';
import { COPY, QUIZ_INDUSTRIES, REGION_OPTIONS } from '../../src/content/copy.js';
import { buildRequest, EMPTY_FORM, LIMITS, suggestEmail, toggleTool } from '../../src/lib/form.js';

describe('toggleTool', () => {
  it('adds to an empty list and to an existing one', () => {
    expect(toggleTool('', 'Xero')).toBe('Xero');
    expect(toggleTool('Xero', 'Slack')).toBe('Xero, Slack');
  });

  it('removes a selected tool, including a typed custom entry', () => {
    expect(toggleTool('Xero, Slack', 'Xero')).toBe('Slack');
    expect(toggleTool('Xero,  my own tool ', 'my own tool')).toBe('Xero');
    expect(toggleTool('Xero', 'Xero')).toBe('');
  });

  it('returns null when the result would exceed the limit', () => {
    const full = 'x'.repeat(LIMITS.tools);
    expect(toggleTool(full, 'Slack')).toBeNull();
    expect(toggleTool(full, full)).toBe('');
  });
});

describe('quiz fields in buildRequest', () => {
  const build = (over: Partial<typeof EMPTY_FORM>) => buildRequest({ ...EMPTY_FORM, ...over }, 'https://a.com/');

  it('sends region and leaves businessType out when blank', () => {
    const req = build({ region: ['europe', 'asia-pacific'] });
    expect(req.region).toEqual(['europe', 'asia-pacific']);
    expect(req).not.toHaveProperty('businessType');
  });

  it('"Other" sends a trimmed, clipped businessType and no industry', () => {
    const req = build({ industry: '', businessType: `  ${'x'.repeat(LIMITS.businessType + 20)}  ` });
    expect(req.businessType).toBe('x'.repeat(LIMITS.businessType));
    expect(req).not.toHaveProperty('industry');
    expect(build({ industry: 'legal' })).toMatchObject({ industry: 'legal' });
  });
});

describe('quiz pickers', () => {
  const render = (C: typeof IndustryPicker, over: Partial<typeof EMPTY_FORM> = {}) =>
    renderToString(h(C, { v: { ...EMPTY_FORM, ...over }, setV: () => undefined }));

  it('industry: the short list plus Other, with the describe box only once Other is in use', () => {
    const html = render(IndustryPicker);
    expect(html.match(/class="oa-pick-tile"/g)).toHaveLength(QUIZ_INDUSTRIES.length + 1);
    expect(html).toContain(COPY.quiz.otherBusiness);
    expect(html).not.toContain(COPY.quiz.describeBusinessLabel);
    expect(render(IndustryPicker, { businessType: 'dental practice' })).toContain(COPY.quiz.describeBusinessLabel);
  });

  it('team size: an unset slider says so, a set one reads its label', () => {
    const unset = render(TeamPicker);
    expect(unset).toContain('type="range"');
    expect(unset).toContain('oa-range is-unset');
    expect(unset).toContain(`aria-valuetext="${COPY.quizPickers.teamNotSet}"`);
    const set = render(TeamPicker, { teamSize: '11-50' });
    expect(set).not.toContain('is-unset');
    expect(set).toContain(`aria-valuetext="${COPY.quizPickers.team['11-50']}"`);
  });

  it('tools: a typed custom tool shows as a checked chip', () => {
    const html = render(ToolsPicker, { tools: 'Xero, Custom' });
    expect(html).toContain('Custom');
    expect(html.match(/checked/g)).toHaveLength(2);
  });

  it('region: one chip per region under its own step question', () => {
    const html = render(RegionPicker, { region: ['europe', 'asia-pacific'] });
    expect(html.match(/type="checkbox"/g)).toHaveLength(REGION_OPTIONS.length);
    expect(html.match(/checked/g)).toHaveLength(2);
    expect(html).toContain(COPY.quiz.steps[2].question);
  });
});

describe('quiz start and step label', () => {
  const F = COPY.form;
  const ok = { ...EMPTY_FORM, url: 'acme.com', email: 'jo@acme.com' };

  it('startError reports the URL before the email, with empty and invalid wording', () => {
    expect(startError({ ...EMPTY_FORM })).toEqual({ field: 'url', message: F.urlRequired });
    expect(startError({ ...ok, url: 'not a url', email: '' })).toEqual({ field: 'url', message: F.urlInvalid });
    expect(startError({ ...ok, email: '' })).toEqual({ field: 'email', message: F.emailRequired });
    expect(startError({ ...ok, email: 'nope' })).toEqual({ field: 'email', message: F.emailInvalid });
    expect(startError(ok)).toBeNull();
  });

  it('stepLabel: Skip when unanswered, Next when answered, last label on the final step', () => {
    expect(stepLabel(2, EMPTY_FORM)).toBe(COPY.quiz.skipStep);
    expect(stepLabel(2, { ...EMPTY_FORM, teamSize: '11-50' })).toBe(COPY.quiz.next);
    expect(stepLabel(3, { ...EMPTY_FORM, region: [] })).toBe(COPY.quiz.skipStep);
    expect(stepLabel(3, { ...EMPTY_FORM, region: ['europe'] })).toBe(COPY.quiz.next);
    expect(COPY.quiz.steps).toHaveLength(4);
    expect(stepLabel(4, { ...EMPTY_FORM, tools: 'Xero' })).toBe(COPY.quiz.last);
  });
});

describe('AI door', () => {
  it('isAiDoor: only ?door=ai', () => {
    expect(isAiDoor('?door=ai')).toBe(true);
    expect(isAiDoor('?embed=1&door=ai')).toBe(true);
    for (const s of ['', '?door=AI', '?door=web', '?utm_source=ai', '?door=']) expect(isAiDoor(s)).toBe(false);
  });

  it('leadTags: door plus utm tags from the page URL, absent when missing', () => {
    expect(leadTags('?door=ai&utm_source=li&utm_medium=social&utm_content=v1')).toEqual({ door: 'ai', utmSource: 'li', utmMedium: 'social', utmContent: 'v1' });
    expect(leadTags('?embed=1&utm_source=li')).toEqual({ utmSource: 'li' });
    expect(leadTags('')).toEqual({});
  });

  it('steps: 5 on the AI door, industry then timeSink are required, the rest skippable', () => {
    const ai = (v: Partial<typeof EMPTY_FORM>, step: number) => ({
      blocked: stepBlocked(step, { ...EMPTY_FORM, ...v }, true),
      label: stepLabel(step, { ...EMPTY_FORM, ...v }, true),
    });
    expect(ai({}, 1)).toEqual({ blocked: true, label: COPY.quiz.next });
    expect(ai({ businessType: '  ' }, 1).blocked).toBe(true);
    expect(ai({ industry: 'legal' }, 1).blocked).toBe(false);
    expect(ai({ businessType: 'dental practice' }, 1).blocked).toBe(false);
    expect(ai({}, 2).blocked).toBe(true);
    expect(ai({ timeSink: ' ' }, 2).blocked).toBe(true);
    expect(ai({ timeSink: 'invoicing' }, 2)).toEqual({ blocked: false, label: COPY.quiz.next });
    expect(ai({}, 3)).toEqual({ blocked: false, label: COPY.quiz.skipStep });
    expect(ai({ teamSize: '11-50' }, 3).label).toBe(COPY.quiz.next);
    expect(ai({}, 5).label).toBe(COPY.quiz.last);
    expect(stepBlocked(1, EMPTY_FORM)).toBe(false);
  });

  it('landing copy follows the door; website door unchanged', () => {
    const page = (ai: boolean) => renderToString(h(Quiz, { initial: EMPTY_FORM, error: null, onSubmit: () => {}, ai }));
    const web = page(false);
    expect(web).toContain(COPY.quiz.titleGradient);
    expect(web).toContain(COPY.quiz.sub);
    const aiHtml = page(true);
    expect(aiHtml).toContain('See where <span class="oa-gradient-text">AI could save your team hours</span>');
    expect(aiHtml).toContain(COPY.quiz.ai.sub);
    expect(aiHtml).not.toContain(COPY.quiz.titleGradient);
  });

  it('timeSink chips: presets render as checkboxes, stored entries (preset or added) show checked', () => {
    const T = COPY.quiz.timeSink;
    const picker = (timeSink: string) => renderToString(h(TimeSinkPicker, { v: { ...EMPTY_FORM, timeSink }, setV: () => {} }));
    const none = picker('');
    expect(none).toContain(T.question);
    expect(none).toContain(T.help);
    for (const o of T.options) expect(none).toContain(o);
    expect(none.match(/type="checkbox"/g)).toHaveLength(T.options.length);
    expect(none).not.toContain(' checked');
    expect(none).not.toContain('type="radio"');
    const some = picker(`${T.options[0]}, ${T.options[2]}, chasing late payers`);
    expect(some.match(/type="checkbox"/g)).toHaveLength(T.options.length + 1);
    expect(some.match(/ checked/g)).toHaveLength(3);
    expect(some).toContain('chasing late payers');
  });

  it('step 2 has its own add-your-own wording, not the tools step\'s', () => {
    expect(COPY.quiz.timeSink.placeholder).toBe('Type your own');
    expect(COPY.quiz.timeSink.placeholder).not.toBe(COPY.quizPickers.addPlaceholder);
    expect(COPY.quiz.timeSink.addLabel).not.toBe(COPY.quizPickers.addLabel);
  });

  it('timeSink multi-select joins into one string, capped at 200; required gate follows', () => {
    const T = COPY.quiz.timeSink;
    const one = toggleTool('', T.options[0], LIMITS.timeSink);
    const two = toggleTool(one ?? '', T.options[3], LIMITS.timeSink);
    expect(two).toBe(`${T.options[0]}, ${T.options[3]}`);
    expect(toggleTool(two ?? '', T.options[0], LIMITS.timeSink)).toBe(T.options[3]);
    expect(toggleTool('x'.repeat(LIMITS.timeSink), 'More', LIMITS.timeSink)).toBeNull();
    expect(stepBlocked(2, EMPTY_FORM, true)).toBe(true);
    expect(stepBlocked(2, { ...EMPTY_FORM, timeSink: two ?? '' }, true)).toBe(false);
    expect(buildRequest({ ...EMPTY_FORM, timeSink: two ?? '' }, 'https://a.com/').timeSink).toBe(two);
    expect(buildRequest({ ...EMPTY_FORM, timeSink: `  ${'x'.repeat(250)} ` }, 'https://a.com/').timeSink).toBe('x'.repeat(200));
    expect(buildRequest(EMPTY_FORM, 'https://a.com/')).not.toHaveProperty('timeSink');
  });

  it('header label and example-card order follow the door', () => {
    const app = (ai: boolean) => renderToString(h(App, { embedded: false, ai }));
    expect(app(false)).toContain('>Website and AI audit<');
    expect(app(true)).toContain('>AI and website audit<');
    const order = (html: string) => ['fit', 'fix', 'idea'].map((k) => html.indexOf(`oa-quiz__ex--${k}"`));
    const web = order(app(false));
    expect(web[0]! < web[1]! && web[1]! < web[2]!).toBe(true);
    const ai = renderToString(h(Quiz, { initial: EMPTY_FORM, error: null, onSubmit: () => {}, ai: true }));
    expect(ai.indexOf('oa-quiz__ex--fix">')).toBeLessThan(ai.indexOf('Chase overdue invoices'));
    expect(ai.indexOf('Chase overdue invoices')).toBeLessThan(ai.indexOf('Security, SEO and speed'));
    expect(ai.match(/oa-quiz__row/g)).toHaveLength(2);
    expect(ai.match(/<p class="oa-quiz__idea-step/g)).toHaveLength(4);
    expect(ai).toContain('Log the payment when it lands');
    expect(ai.match(/oa-quiz__idea-step--row/g)).toHaveLength(4);
    expect(ai).not.toContain('Hero image is 2.4 MB');
    const web4 = renderToString(h(Quiz, { initial: EMPTY_FORM, error: null, onSubmit: () => {} }));
    expect(web4.match(/oa-quiz__row/g)).toHaveLength(4);
    expect(web4.match(/oa-quiz__idea-step/g)).toHaveLength(3);
    expect(web4).not.toContain('oa-quiz__idea-step--row');
  });
});

describe('quiz name field', () => {
  it('renders a labelled optional first-name input bound to values.name', () => {
    const html = renderToString(h(NameField, { id: 'n1', v: { ...EMPTY_FORM, name: 'Sam' }, setV: () => {} }));
    expect(html).toContain('for="n1"');
    expect(html).toContain(COPY.quiz.nameLabel);
    expect(html).toContain(COPY.quiz.optional);
    expect(html).toContain('autocomplete="given-name"');
    expect(html).toContain(`maxlength="${LIMITS.name}"`);
    expect(html).toContain('value="Sam"');
  });

  it('Enter runs onEnter once; other keys and IME composition do not', () => {
    let calls = 0;
    const field = NameField({ id: 'n1', v: EMPTY_FORM, setV: () => {}, onEnter: () => calls++ }) as any;
    const input = field.props.children.find((c: any) => c?.type === 'input');
    const press = (key: string, isComposing = false) => {
      let prevented = false;
      input.props.onKeyDown({ key, isComposing, preventDefault: () => (prevented = true) });
      return prevented;
    };
    expect(press('a')).toBe(false);
    expect(press('Enter', true)).toBe(false);
    expect(calls).toBe(0);
    expect(press('Enter')).toBe(true);
    expect(calls).toBe(1);
  });

  it('buildRequest sends name only when filled', () => {
    expect(buildRequest({ ...EMPTY_FORM, name: ' Sam ' }, 'https://a.com/').name).toBe('Sam');
    expect(buildRequest({ ...EMPTY_FORM, name: '  ' }, 'https://a.com/')).not.toHaveProperty('name');
  });
});

describe('StepPrivacy (last quiz step)', () => {
  it('carries the CRM lead notice, the Anthropic privacy notice and the privacy-policy link', () => {
    const html = renderToString(h(StepPrivacy, {}));
    expect(html).toContain(COPY.form.leadNotice);
    expect(html).toContain(COPY.form.privacyNotice);
    expect(html).toContain(`href="${CTA.privacy.url}"`);
  });
});

describe('Quiz landing page (step 0)', () => {
  const page = (props: Partial<Parameters<typeof Quiz>[0]> = {}) =>
    renderToString(h(Quiz, { initial: EMPTY_FORM, error: null, onSubmit: () => {}, ...props }));

  it('renders one h1, url and email inputs with placeholders and hidden labels, and no notice or opt-in', () => {
    const html = page();
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('type="text"');
    expect(html).toContain('type="email"');
    expect(html).toContain(`placeholder="${COPY.quiz.emailLabel}"`);
    expect(html).toContain(`placeholder="${COPY.quiz.urlLabel}"`);
    expect(html).not.toContain('oa-float__label');
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain('oa-quiz__fine');
    expect(html).not.toContain('aria-describedby');
    expect(html).toMatch(/<output class="oa-visually-hidden" id="oa-email-hint-[^"]*"><\/output>/);
    expect(html).not.toContain('oa-quiz__nav');
  });

  it('the email error is the only description on the email input', () => {
    expect(page({ error: 'bad', errorCode: 'email_invalid' })).toMatch(/<input[^>]*type="email"[^>]*aria-describedby="oa-email-error-/);
  });

  it('after an email rejection the Start button carries the Next label, else the normal one', () => {
    expect(page()).toContain(COPY.quiz.start);
    for (const errorCode of ['email_invalid', 'email_used'] as const) {
      const html = page({ error: 'x', errorCode });
      expect(html).toContain(COPY.quiz.next);
      expect(html).not.toContain(COPY.quiz.start);
    }
    expect(page({ error: 'boom', errorCode: 'network' })).toContain(COPY.quiz.start);
  });

  it('start goes to step 1, or to the last step of either door when resuming', () => {
    expect(startStep(false)).toBe(1);
    expect(startStep(false, true)).toBe(1);
    expect(startStep(true)).toBe(COPY.quiz.steps.length);
    expect(startStep(true, true)).toBe(COPY.quiz.steps.length + 1);
  });

  it('holdForHint stops a Start once per address that has a typo suggestion', () => {
    const typo = 'jo@gmial.com';
    const fix = suggestEmail(typo);
    expect(fix).toBe('jo@gmail.com');
    expect(holdForHint(suggestEmail(fix!), fix!, null)).toBe(false);
    expect(holdForHint(fix, typo, null)).toBe(true);
    expect(holdForHint(fix, typo, typo)).toBe(false);
    expect(holdForHint(fix, typo, 'other@gmial.com')).toBe(true);
  });

  it('the opt-in checkbox is its own component, rendered on the last step', () => {
    expect(renderToString(h(OptIn, { v: EMPTY_FORM, setV: () => {} }))).toContain('type="checkbox"');
  });

  it('email_used error shows the info alert; other errors show a plain alert', () => {
    const used = page({ error: 'used', errorCode: 'email_used' });
    expect(used).toContain('oa-alert--info');
    expect(used).toContain('role="alert"');
    const plain = page({ error: 'boom', errorCode: 'network' });
    expect(plain).toContain('<div class="oa-alert" role="alert"');
    expect(plain).not.toContain('oa-alert--info');
  });
});
