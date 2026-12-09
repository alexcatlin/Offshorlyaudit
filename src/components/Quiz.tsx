import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { ErrorCode } from '../../shared/types.js';
import { COPY } from '../content/copy.js';
import { postScrollTop } from '../embed/resize.js';
import { checkEmailInput, LIMITS, normaliseUrlInput, type FormValues } from '../lib/form.js';
import { CTA } from '../../shared/services.js';
import { EmailUsedAlert } from './EmailUsedAlert.js';
import { BuyerPicker, IndustryPicker, OptIn, RegionPicker, TeamPicker, ToolsPicker } from './QuizPickers.js';
import { ExternalLink } from './ui.js';

const F = COPY.form;
const Q = COPY.quiz;
const EX = Q.example;

interface Props {
  initial: FormValues;
  error: string | null;
  errorCode?: ErrorCode | 'network' | null;
  onSubmit: (values: FormValues, url: string) => void;
}

const PICKERS = [IndustryPicker, TeamPicker, RegionPicker, ToolsPicker, BuyerPicker];
const LAST = Q.steps.length;

export const startError = (v: FormValues) => {
  if (!normaliseUrlInput(v.url).ok) return { field: 'url', message: v.url.trim() ? F.urlInvalid : F.urlRequired };
  const email = checkEmailInput(v.email);
  if (email.ok) return null;
  return { field: 'email', message: email.reason === 'empty' ? F.emailRequired : F.emailInvalid };
};

export const stepLabel = (step: number, v: FormValues) => {
  if (step === LAST) return Q.last;
  const picked = [v.industry || v.businessType, v.teamSize, v.region, v.tools, v.role][step - 1];
  return picked ? Q.next : Q.skipStep;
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

const ExamplePreview = () => (
  <figure class="oa-quiz__preview">
    <figcaption class="oa-quiz__caption">
      {EX.caption}
      <span class="oa-visually-hidden">. {EX.description}</span>
    </figcaption>
    <div class="oa-quiz__fan" aria-hidden="true">
      <div class="oa-quiz__ex oa-quiz__ex--fit">
        <p class="oa-quiz__ex-eyebrow">{EX.fit.eyebrow}</p>
        <h3>{EX.fit.title}</h3>
        <div class="oa-quiz__gauge">
          <span class="oa-quiz__ring" style={`--oa-score:${EX.fit.score}%`}>
            <i>{EX.fit.score}</i>
          </span>
          <p class="oa-quiz__quote">{EX.fit.quote}</p>
        </div>
      </div>
      <div class="oa-quiz__ex oa-quiz__ex--fix">
        <p class="oa-quiz__ex-eyebrow">{EX.fix.eyebrow}</p>
        <h3>{EX.fix.title}</h3>
        {EX.fix.rows.map((r) => (
          <div key={r.text} class="oa-quiz__row">
            {r.text}
            <span class={`oa-quiz__tag oa-quiz__tag--${r.level}`}>{r.tag}</span>
          </div>
        ))}
      </div>
      <div class="oa-quiz__ex oa-quiz__ex--idea">
        <p class="oa-quiz__ex-eyebrow">{EX.idea.eyebrow}</p>
        <h3>{EX.idea.title}</h3>
        {EX.idea.steps.map((s, i) => (
          <p key={s} class="oa-quiz__idea-step">
            <b>{i + 1}</b>
            {s}
          </p>
        ))}
      </div>
    </div>
  </figure>
);

export const StepPrivacy = () => (
  <p class="oa-quiz__fine oa-quiz__fine--step">
    {F.privacyNotice} <ExternalLink href={CTA.privacy.url}>{F.privacyLinkLabel}</ExternalLink>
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

export const Quiz = ({ initial, error, errorCode, onSubmit }: Props) => {
  const [v, setV] = useState<FormValues>(initial);
  const [step, setStep] = useState(0);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(errorCode === 'email_invalid' ? error : null);
  const formError = errorCode === 'email_invalid' ? null : error;
  const urlRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const uid = useId();
  const fid = (n: string) => `oa-${n}-${uid}`;

  const mounted = useRef(false);
  useEffect(() => {
    const changed = mounted.current;
    mounted.current = true;
    if (step > 0) headingRef.current?.focus();
    else if (emailError) emailRef.current?.focus();
    else if (changed) urlRef.current?.focus();
    if (!changed) return;
    window.scrollTo({ top: 0 });
    postScrollTop();
  }, [step]);

  const start = (e: Event) => {
    e.preventDefault();
    const bad = startError(v);
    if (!bad) setStep(1);
    else if (bad.field === 'url') {
      setUrlError(bad.message);
      urlRef.current?.focus();
    } else {
      setEmailError(bad.message);
      emailRef.current?.focus();
    }
  };

  const advance = () => {
    const check = normaliseUrlInput(v.url);
    if (step < LAST) setStep(step + 1);
    else if (check.ok) onSubmit(v, check.url);
    else setStep(0);
  };

  const leadNoticeId = fid('lead-notice');
  const formErrId = fid('form-error');

  if (step === 0) {
    return (
      <section class="oa-hero oa-quiz">
        <div class="oa-quiz__inner">
          <h1 class="oa-quiz__title">
            {Q.titleBefore}
            <span class="oa-gradient-text">{Q.titleGradient}</span>
            {Q.titleAfter}
          </h1>
          <p class="oa-quiz__sub">{Q.sub}</p>

          <form class="oa-quiz__start" onSubmit={start} noValidate>
            {formError && <FormAlert id={formErrId} code={errorCode} message={formError} />}
            <div class="oa-quiz__bar">
              <div class="oa-float">
                <input
                  ref={urlRef}
                  id={fid('url')}
                  class={urlError ? 'oa-quiz__input oa-float__input has-error' : 'oa-quiz__input oa-float__input'}
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  autoCapitalize="none"
                  spellcheck={false}
                  required
                  maxLength={LIMITS.url}
                  placeholder=" "
                  value={v.url}
                  onInput={(e) => {
                    const url = (e.currentTarget as HTMLInputElement).value;
                    setV((p) => ({ ...p, url }));
                    setUrlError(null);
                  }}
                  aria-invalid={urlError ? true : undefined}
                  aria-describedby={urlError ? fid('url-error') : undefined}
                />
                <label for={fid('url')} class="oa-float__label">
                  {Q.urlLabel}
                </label>
              </div>
              <div class="oa-float">
                <input
                  ref={emailRef}
                  id={fid('email')}
                  class={emailError ? 'oa-quiz__input oa-float__input has-error' : 'oa-quiz__input oa-float__input'}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellcheck={false}
                  required
                  maxLength={LIMITS.email}
                  placeholder=" "
                  value={v.email}
                  onInput={(e) => {
                    const email = (e.currentTarget as HTMLInputElement).value;
                    setV((p) => ({ ...p, email }));
                    setEmailError(null);
                  }}
                  aria-invalid={emailError ? true : undefined}
                  aria-describedby={emailError ? `${fid('email-error')} ${leadNoticeId}` : leadNoticeId}
                />
                <label for={fid('email')} class="oa-float__label">
                  {Q.emailLabel}
                </label>
              </div>
              <button type="submit" class="oa-button oa-button--primary oa-quiz__go">
                {Q.start}
              </button>
            </div>
            {urlError && (
              <p class="oa-quiz__error" id={fid('url-error')}>
                {urlError}
              </p>
            )}
            {emailError && (
              <p class="oa-quiz__error" id={fid('email-error')}>
                {emailError}
              </p>
            )}
            <p class="oa-quiz__fine" id={leadNoticeId}>
              {F.leadNotice} <ExternalLink href={CTA.privacy.url}>{F.privacyLinkLabel}</ExternalLink>
            </p>
            <OptIn v={v} setV={setV} />
          </form>

          <ExamplePreview />
        </div>
      </section>
    );
  }

  const Picker = PICKERS[step - 1] ?? IndustryPicker;
  return (
    <section class="oa-hero oa-quiz">
      <div class="oa-quiz__inner oa-quiz__inner--step">
        <div class="oa-quiz__segs" aria-hidden="true">
          {Q.steps.map((s, i) => (
            <i key={s.question} class={i < step ? 'oa-seg is-on' : 'oa-seg'} />
          ))}
        </div>
        <div class="oa-quiz__panel">
          <p class="oa-quiz__eyebrow">{Q.stepOf(step, LAST)}</p>
          <h2 class="oa-quiz__q" tabIndex={-1} ref={headingRef}>
            {Q.steps[step - 1]?.question}
          </h2>
          <Picker v={v} setV={setV} />
          {step === LAST && <NameField id={fid('name')} v={v} setV={setV} onEnter={advance} />}
          <div class="oa-quiz__nav">
            <button type="button" class="oa-quiz__link" onClick={() => setStep(step - 1)}>
              {Q.back}
            </button>
            <button type="button" class="oa-button oa-button--primary" onClick={advance}>
              {stepLabel(step, v)}
            </button>
          </div>
        </div>
        {step === LAST && <StepPrivacy />}
      </div>
    </section>
  );
};
