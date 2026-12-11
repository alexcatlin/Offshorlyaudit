import { describe, expect, it } from 'vitest';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { BuyerPicker, IndustryPicker, OptIn, RegionPicker, TeamPicker, ToolsPicker } from '../../src/components/QuizPickers.js';
import { NameField, Quiz, startError, StepPrivacy, stepLabel } from '../../src/components/Quiz.js';
import { CTA } from '../../shared/services.js';
import { BUYER_ROLES, COPY, QUIZ_INDUSTRIES, REGION_OPTIONS } from '../../src/content/copy.js';
import { buildRequest, EMPTY_FORM, LIMITS, toggleTool } from '../../src/lib/form.js';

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

  it('buyer: a role outside the list opens the describe box, a listed one does not', () => {
    expect(render(BuyerPicker, { role: 'Head of HR' })).toContain(COPY.quiz.describeLabel);
    expect(render(BuyerPicker, { role: BUYER_ROLES[0]?.label })).not.toContain(COPY.quiz.describeLabel);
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
    expect(stepLabel(COPY.quiz.steps.length, EMPTY_FORM)).toBe(COPY.quiz.last);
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
    expect(html).not.toContain('oa-quiz__nav');
  });

  it('the email error is the only description on the email input', () => {
    expect(page({ error: 'bad', errorCode: 'email_invalid' })).toMatch(/<input[^>]*type="email"[^>]*aria-describedby="oa-email-error-/);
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
