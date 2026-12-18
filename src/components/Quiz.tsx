import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { ErrorCode } from '../../shared/types.js';
import { checkEmail } from '../api.js';
import { COPY, ERROR_COPY } from '../content/copy.js';
import { postScrollTop } from '../embed/resize.js';
import { gaEvent } from '../lib/ga.js';
import { checkEmailInput, LIMITS, normaliseUrlInput, suggestEmail, type FormValues } from '../lib/form.js';
import { CTA } from '../../shared/services.js';
import { EmailUsedAlert } from './EmailUsedAlert.js';
import { IndustryPicker, OptIn, RegionPicker, TeamPicker, TimeSinkPicker, ToolsPicker } from './QuizPickers.js';
import { ExternalLink, Spinner } from './ui.js';

const F = COPY.form;
const Q = COPY.quiz;
const EX = Q.example;

interface Props {
  initial: FormValues;
  error: string | null;
  errorCode?: ErrorCode | 'network' | null;
  onSubmit: (values: FormValues, url: string) => void;
  ai?: boolean;
}

const PICKERS = [IndustryPicker, TeamPicker, RegionPicker, ToolsPicker];
const AI_PICKERS = [IndustryPicker, TimeSinkPicker, TeamPicker, RegionPicker, ToolsPicker];
const AI_STEPS = [Q.steps[0], Q.timeSink, ...Q.steps.slice(1)];
const doorKit = (ai: boolean) => ({
  steps: ai ? AI_STEPS : Q.steps,
  pickers: ai ? AI_PICKERS : PICKERS,
  copy: ai ? Q.ai : Q,
});

export const startError = (v: FormValues) => {
  if (!normaliseUrlInput(v.url).ok) return { field: 'url', message: v.url.trim() ? F.urlInvalid : F.urlRequired };
  const email = checkEmailInput(v.email);
  if (email.ok) return null;
  return { field: 'email', message: email.reason === 'empty' ? F.emailRequired : F.emailInvalid };
};

const answers = (v: FormValues, ai: boolean) => {
  const base = [v.industry || v.businessType.trim(), v.teamSize, v.region.length, v.tools];
  return ai ? [base[0], v.timeSink.trim(), ...base.slice(1)] : base;
};

export const startStep = (resume: boolean, ai = false) => (resume ? doorKit(ai).steps.length : 1);

export const stepBlocked = (step: number, v: FormValues, ai = false) => ai && step <= 2 && !answers(v, ai)[step - 1];

export const stepLabel = (step: number, v: FormValues, ai = false) => {
  if (step === answers(v, ai).length) return Q.last;
  return answers(v, ai)[step - 1] || (ai && step <= 2) ? Q.next : Q.skipStep;
};

const FormAlert = ({ id, code, message }: { id: string; code: Props['errorCode']; message: string }) =>
  code === 'email_used' ? (
    <div id={id}>
      <EmailUsedAlert message={message} />
    </div>
  ) : (
    <div class="oa-alert" role="alert" id={id}>
      {message}
    </div>
  );

const cards = (ai: boolean) => ({
  fit: (slot: string) => (
    <div key="fit" class={`oa-quiz__ex oa-quiz__ex--${slot}`}>
      <p class="oa-quiz__ex-eyebrow">{EX.fit.eyebrow}</p>
      <h3>{EX.fit.title}</h3>
      <div class="oa-quiz__gauge">
        <span class="oa-quiz__ring" style={`--oa-score:${EX.fit.score}%`}>
          <i>{EX.fit.score}</i>
        </span>
        <p class="oa-quiz__quote">{EX.fit.quote}</p>
      </div>
    </div>
  ),
  fix: (slot: string) => (
    <div key="fix" class={`oa-quiz__ex oa-quiz__ex--${slot}`}>
      <p class="oa-quiz__ex-eyebrow">{EX.fix.eyebrow}</p>
      <h3>{EX.fix.title}</h3>
      {EX.fix.rows.slice(0, ai ? 2 : undefined).map((r) => (
        <div key={r.text} class="oa-quiz__row">
          {r.text}
          <span class={`oa-quiz__tag oa-quiz__tag--${r.level}`}>{r.tag}</span>
        </div>
      ))}
    </div>
  ),
  idea: (slot: string) => (
    <div key="idea" class={`oa-quiz__ex oa-quiz__ex--${slot}`}>
      <p class="oa-quiz__ex-eyebrow">{EX.idea.eyebrow}</p>
      <h3>{EX.idea.title}</h3>
      {(ai ? [...EX.idea.steps, EX.idea.aiStep] : EX.idea.steps).map((s, i) => (
        <p key={s} class={ai ? 'oa-quiz__idea-step oa-quiz__idea-step--row' : 'oa-quiz__idea-step'}>
          <b>{i + 1}</b>
          {s}
        </p>
      ))}
    </div>
  ),
});
const SLOTS = ['fit', 'fix', 'idea'];

const ExamplePreview = ({ ai }: { ai: boolean }) => (
  <figure class="oa-quiz__preview">
    <figcaption class="oa-quiz__caption">
      {EX.caption}
      <span class="oa-visually-hidden">. {EX.description}</span>
    </figcaption>
    <div class="oa-quiz__fan" aria-hidden="true">
      {(ai ? (['fit', 'idea', 'fix'] as const) : (['fit', 'fix', 'idea'] as const)).map((k, i) => cards(ai)[k](SLOTS[i] ?? k))}
    </div>
  </figure>
);

export const StepPrivacy = () => (
  <p class="oa-quiz__fine oa-quiz__fine--step">
    {F.leadNotice} {F.privacyNotice} <ExternalLink href={CTA.privacy.url}>{F.privacyLinkLabel}</ExternalLink>
  </p>
);

export const NameField = ({
  id,
  v,
  setV,
  onEnter,
}: {
  id: string;
  v: FormValues;
  setV: (fn: (p: FormValues) => FormValues) => void;
  onEnter?: () => void;
}) => (
  <div class="oa-field oa-quiz__name">
    <label class="oa-label" for={id}>
      {Q.nameLabel} <span class="oa-label__optional">{Q.optional}</span>
    </label>
    <input
      id={id}
      class="oa-input"
      type="text"
      autoComplete="given-name"
      maxLength={LIMITS.name}
      value={v.name}
      onInput={(e) => {
        const name = (e.currentTarget as HTMLInputElement).value;
        setV((p) => ({ ...p, name }));
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        onEnter?.();
      }}
    />
  </div>
);

const describedBy = (refs: [unknown, string][]): string | undefined =>
  refs
    .filter(([on]) => on)
    .map(([, id]) => id)
    .join(' ') || undefined;

const DidYouMean = ({ hint, onPick, disabled, gap }: { hint: string | null; onPick: () => void; disabled: boolean; gap?: boolean }) =>
  hint ? (
    <>
      {gap && ' '}
      {Q.didYouMean}{' '}
      <button type="button" onClick={onPick} disabled={disabled}>
        {hint}
      </button>
      {'?'}
    </>
  ) : null;

const isResume = (code: Props['errorCode']) => code === 'email_invalid' || code === 'email_used';
const chipShown = (hint: string | null, emailError: string | null, urlError: string | null) => !!hint && !emailError && !urlError;
const goLabel = (resume: boolean) => (resume ? Q.next : Q.start);
const hintClass = (show: boolean) => (show ? 'oa-quiz__hint' : 'oa-visually-hidden');
export const holdForHint = (suggestion: string | null, email: string, heldFor: string | null) => suggestion !== null && heldFor !== email;

export const Quiz = ({ initial, error, errorCode, onSubmit, ai = false }: Props) => {
  const { steps, pickers, copy: T } = doorKit(ai);
  const LAST = steps.length;
  const [v, setV] = useState<FormValues>(initial);
  const [step, setStep] = useState(0);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(errorCode === 'email_invalid' ? error : null);
  const formError = errorCode === 'email_invalid' ? null : error;
  const resume = isResume(errorCode);
  const [hint, setHint] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const heldFor = useRef<string | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const urlRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const uid = useId();
  const fid = (n: string) => `oa-${n}-${uid}`;

  const mounted = useRef(false);
  useEffect(() => {
    if (step > 0) gaEvent('audit_step', { step }, true);
    const changed = mounted.current;
    mounted.current = true;
    if (step > 0) headingRef.current?.focus();
    else if (emailError || errorCode === 'email_used') emailRef.current?.focus();
    else if (changed) urlRef.current?.focus();
    if (!changed) return;
    window.scrollTo({ top: 0 });
    postScrollTop();
  }, [step]);

  const showChip = chipShown(hint, emailError, urlError);
  const applyHint = () => {
    setV((p) => ({ ...p, email: hint ?? p.email }));
    setEmailError(null);
    setHint(null);
    emailRef.current?.focus();
  };

  const start = async (e: Event) => {
    e.preventDefault();
    if (checkingRef.current) return;
    const bad = startError(v);
    if (bad?.field === 'url') {
      setUrlError(bad.message);
      urlRef.current?.focus();
    } else if (bad) {
      setEmailError(bad.message);
      emailRef.current?.focus();
    } else {
      const email = v.email.trim();
      const suggestion = suggestEmail(email);
      setHint(suggestion);
      if (holdForHint(suggestion, email, heldFor.current)) {
        heldFor.current = email;
        emailRef.current?.focus();
        return;
      }
      checkingRef.current = true;
      setChecking(true);
      const ok = await checkEmail(email);
      checkingRef.current = false;
      if (!alive.current) return;
      setChecking(false);
      if (ok) {
        gaEvent('audit_start', {}, true);
        setStep(startStep(resume, ai));
      } else {
        setEmailError(ERROR_COPY.email_invalid(''));
        emailRef.current?.focus();
      }
    }
  };

  const advance = () => {
    const check = normaliseUrlInput(v.url);
    if (step < LAST) setStep(step + 1);
    else if (check.ok) onSubmit(v, check.url);
    else setStep(0);
  };

  const formErrId = fid('form-error');

  if (step === 0) {
    return (
      <section class="oa-hero oa-quiz">
        <div class="oa-quiz__inner">
          <h1 class="oa-quiz__title">
            {T.titleBefore}
            <span class="oa-gradient-text">{T.titleGradient}</span>
            {T.titleAfter}
          </h1>
          <p class="oa-quiz__sub">{T.sub}</p>

          <form class="oa-quiz__start" onSubmit={start} noValidate>
            {formError && <FormAlert id={formErrId} code={errorCode} message={formError} />}
            <div class="oa-quiz__bar">
              <div class="oa-float">
                <input
                  ref={urlRef}
                  id={fid('url')}
                  class={urlError ? 'oa-quiz__input has-error' : 'oa-quiz__input'}
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  autoCapitalize="none"
                  spellcheck={false}
                  required
                  readOnly={checking}
                  maxLength={LIMITS.url}
                  placeholder={Q.urlLabel}
                  value={v.url}
                  onInput={(e) => {
                    const url = (e.currentTarget as HTMLInputElement).value;
                    setV((p) => ({ ...p, url }));
                    setUrlError(null);
                  }}
                  aria-invalid={urlError ? true : undefined}
                  aria-describedby={urlError ? fid('url-error') : undefined}
                />
                <label for={fid('url')} class="oa-visually-hidden">
                  {Q.urlLabel}
                </label>
              </div>
              <div class="oa-float">
                <input
                  ref={emailRef}
                  id={fid('email')}
                  class={emailError ? 'oa-quiz__input has-error' : 'oa-quiz__input'}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellcheck={false}
                  required
                  readOnly={checking}
                  maxLength={LIMITS.email}
                  placeholder={Q.emailLabel}
                  value={v.email}
                  onInput={(e) => {
                    const email = (e.currentTarget as HTMLInputElement).value;
                    setV((p) => ({ ...p, email }));
                    setEmailError(null);
                    setHint(null);
                  }}
                  onBlur={() => setHint(suggestEmail(v.email))}
                  aria-invalid={emailError ? true : undefined}
                  aria-describedby={describedBy([
                    [emailError, fid('email-error')],
                    [showChip, fid('email-hint')],
                  ])}
                />
                <label for={fid('email')} class="oa-visually-hidden">
                  {Q.emailLabel}
                </label>
              </div>
              <button type="submit" class="oa-button oa-button--primary oa-quiz__go" disabled={checking}>
                {goLabel(resume)}
                {checking && <Spinner small />}
              </button>
            </div>
            <output class={hintClass(showChip)} id={fid('email-hint')}>
              <DidYouMean hint={showChip ? hint : null} onPick={applyHint} disabled={checking} />
            </output>
            {urlError && (
              <p class="oa-quiz__error" id={fid('url-error')}>
                {urlError}
              </p>
            )}
            {emailError && (
              <p class="oa-quiz__error" id={fid('email-error')}>
                {emailError}
                <DidYouMean hint={hint} onPick={applyHint} disabled={checking} gap />
              </p>
            )}
          </form>

          <ExamplePreview ai={ai} />
        </div>
      </section>
    );
  }

  const Picker = pickers[step - 1] ?? IndustryPicker;
  return (
    <section class="oa-hero oa-quiz">
      <div class="oa-quiz__inner oa-quiz__inner--step">
        <div class="oa-quiz__segs" aria-hidden="true">
          {steps.map((s, i) => (
            <i key={s.question} class={i < step ? 'oa-seg is-on' : 'oa-seg'} style={`--i:${i}`} />
          ))}
        </div>
        <div class="oa-quiz__panel">
          <p class="oa-quiz__eyebrow">{Q.stepOf(step, LAST)}</p>
          <h2 class="oa-quiz__q" tabIndex={-1} ref={headingRef}>
            {steps[step - 1]?.question}
          </h2>
          <Picker v={v} setV={setV} />
          {step === LAST && (
            <>
              <NameField id={fid('name')} v={v} setV={setV} onEnter={advance} />
              <OptIn v={v} setV={setV} />
            </>
          )}
          <div class="oa-quiz__nav">
            <button type="button" class="oa-quiz__link" onClick={() => setStep(step - 1)}>
              {Q.back}
            </button>
            <button type="button" class="oa-button oa-button--primary" onClick={advance} disabled={stepBlocked(step, v, ai)}>
              {stepLabel(step, v, ai)}
            </button>
          </div>
        </div>
        {step === LAST && <StepPrivacy />}
      </div>
    </section>
  );
};
