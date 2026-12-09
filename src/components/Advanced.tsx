import type { RefObject } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { ADVANCED_AGENTS, ADVANCED_LIMITS } from '../../shared/types.js';
import type { AdvancedAgentResult, AdvancedAnswer, AdvancedBlueprint, AdvancedQuestion, AdvancedRunResponse, AuditReport, Features } from '../../shared/types.js';
import { advancedQuestions, advancedRun } from '../api.js';
import { COPY } from '../content/copy.js';
import { isEmbedded, pinDialog, postScrollTo } from '../embed/resize.js';
import { AuditError } from '../lib/errors.js';
import { aiCount } from '../lib/report.js';
import { Cta } from './Cta.js';
import type { Vote } from './FeedbackButtons.js';
import { Blueprint, blueprintStats } from './Blueprint.js';
import { Icon, Spinner } from './ui.js';

const AD = COPY.advanced;

export const ACTIVITY_MS = 1400;
export const READY_BEAT_MS = 700;

export type Step =
  | { kind: 'idle' }
  | { kind: 'pick'; error?: string }
  | { kind: 'asking' }
  | { kind: 'questions'; questions: AdvancedQuestion[]; error?: string }
  | { kind: 'running'; questions: AdvancedQuestion[]; done: AdvancedAgentResult[]; error?: string }
  | { kind: 'blueprint'; done: AdvancedAgentResult[]; blueprint: AdvancedBlueprint }
  | { kind: 'full' }
  | { kind: 'final' }
  | { kind: 'expired' };

export const clearPickError = (s: Step): Step => (s.kind === 'pick' && s.error === AD.pickRequired ? { kind: 'pick' } : s);

type Retryable = Extract<Step, { kind: 'pick' | 'questions' | 'running' }>;
type Chosen = number | 'other' | null;

export const showAdvanced = (features: Pick<Features, 'advanced'> | null | undefined, session: string | null | undefined, report: AuditReport): boolean =>
  !!features?.advanced && !!session && (aiCount(report) ?? 0) > 0;

export const preselect = (votes: Readonly<Record<number, Vote>>, count: number): number | null => {
  for (let i = 0; i < count; i++) if (votes[i] === 'up') return i;
  return null;
};

export const runAgentLoop = async (
  run: (agent: number, answers?: AdvancedAnswer[]) => Promise<AdvancedRunResponse>,
  answers: AdvancedAnswer[],
  from: AdvancedAgentResult[],
  onStep: (done: AdvancedAgentResult[]) => void,
): Promise<{ done: AdvancedAgentResult[]; blueprint: AdvancedBlueprint }> => {
  let done = from;
  while (done.length < ADVANCED_AGENTS.length) {
    const r = await run(done.length, done.length === 0 ? answers : undefined);
    if (r.blueprint) {
      onStep(r.done);
      return { done: r.done, blueprint: r.blueprint };
    }
    if (r.done.length <= done.length) break;
    done = r.done;
    onStep(done);
  }
  throw new Error('no blueprint');
};

export const stepAfterError = (e: unknown, back: Retryable): Step => {
  const code = e instanceof AuditError ? e.code : null;
  if (code === 'session_expired') return { kind: 'expired' };
  if (code === 'advanced_full') return { kind: 'full' };
  if (code === 'advanced_used') return { kind: 'final' };
  return { ...back, error: e instanceof AuditError && (code === 'busy' || code === 'rate_limited') ? e.message : AD.failed };
};

export type AgentState = 'queued' | 'working' | 'done' | 'failed';
export const agentStateOf = (step: Extract<Step, { kind: 'running' }>, i: number): AgentState => {
  if (i < step.done.length) return 'done';
  if (i > step.done.length) return 'queued';
  return step.error ? 'failed' : 'working';
};
const allDone = (step: Extract<Step, { kind: 'running' }>): boolean => step.done.length === ADVANCED_AGENTS.length && !step.error;
export const announceOf = (step: Step): string => {
  if (step.kind !== 'running' || step.error) return '';
  const prev = ADVANCED_AGENTS[step.done.length - 1];
  const next = ADVANCED_AGENTS[step.done.length];
  return [prev ? AD.announceDone(AD.agents[prev].name) : '', next ? AD.announceWorking(AD.agents[next].name) : ''].filter(Boolean).join(' ');
};

export const headingOf = (step: Step): string => {
  switch (step.kind) {
    case 'pick':
      return AD.pickLegend;
    case 'asking':
    case 'questions':
      return AD.questionsHeading;
    case 'running':
      return allDone(step) ? AD.runDoneHeading : AD.runHeading;
    case 'blueprint':
      return step.blueprint.title;
    case 'full':
      return AD.fullHeading;
    case 'final':
      return AD.finalHeading;
    case 'expired':
      return AD.expiredHeading;
    default:
      return AD.heading;
  }
};

export const progressOf = (step: Step): 1 | 2 | 3 | null => {
  switch (step.kind) {
    case 'pick':
      return 1;
    case 'asking':
    case 'questions':
      return 2;
    case 'running':
      return 3;
    default:
      return null;
  }
};

export const barOf = (step: Step): number | null => {
  switch (step.kind) {
    case 'pick':
      return 15;
    case 'asking':
    case 'questions':
      return 30;
    case 'running':
      return 45 + step.done.length * 18;
    default:
      return null;
  }
};

const endTextOf = (step: Step): string | null => {
  switch (step.kind) {
    case 'full':
      return AD.fullText;
    case 'final':
      return AD.finalText;
    case 'expired':
      return AD.expired;
    default:
      return null;
  }
};

const rowState = (step: Step, i: number): AgentState => {
  if (step.kind === 'running') return agentStateOf(step, i);
  return step.kind === 'blueprint' ? 'done' : 'queued';
};

export const cardOf = (step: Step): { heading: string; text: string; button: string | null } => {
  switch (step.kind) {
    case 'running': {
      if (allDone(step)) return { heading: AD.readyHeading, text: AD.runDoneHeading, button: AD.watch };
      const next = ADVANCED_AGENTS[step.done.length];
      return { heading: AD.runHeading, text: step.error || !next ? AD.cardStopped : AD.cardWorking(step.done.length + 1, AD.agents[next].name), button: AD.watch };
    }
    case 'blueprint':
      return { heading: AD.readyHeading, text: step.blueprint.title, button: AD.view };
    case 'full':
      return { heading: AD.fullHeading, text: AD.fullText, button: null };
    case 'final':
      return { heading: AD.finalHeading, text: AD.finalText, button: null };
    case 'expired':
      return { heading: AD.expiredHeading, text: AD.expired, button: null };
    case 'idle':
    case 'pick':
      return { heading: AD.heading, text: AD.cardIntro, button: AD.start };
    default:
      return { heading: AD.heading, text: AD.cardIntro, button: AD.resume };
  }
};

export interface ViewProps {
  id: string;
  step: Step;
  ideas: string[];
  votes: Readonly<Record<number, Vote>>;
  pick: Chosen;
  other: string;
  picks: (number | null)[];
  notes: string[];
  salesAlert: boolean;
  chosenTitle?: string;
  dialogRef?: RefObject<HTMLDialogElement | null>;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  bodyRef?: RefObject<HTMLDivElement | null>;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  cardHeadingRef?: RefObject<HTMLHeadingElement | null>;
  onOpen?: () => void;
  onClosed?: () => void;
  onPick?: (p: Chosen) => void;
  onOther?: (v: string) => void;
  onNext?: () => void;
  onChoice?: (q: number, c: number) => void;
  onNote?: (q: number, v: string) => void;
  onSubmit?: () => void;
  onRetry?: () => void;
  open?: boolean;
}

const Activity = ({ lines }: { lines: readonly string[] }) => {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (i >= lines.length - 1) return;
    const t = setTimeout(() => setI(i + 1), ACTIVITY_MS);
    return () => clearTimeout(t);
  }, [i, lines.length]);
  return (
    <ol class="oa-activity" aria-live="polite" aria-relevant="additions">
      {lines.slice(0, i + 1).map((line, n) => (
        <li key={line} class={n < i ? 'oa-activity__line oa-activity__line--done' : 'oa-activity__line'}>
          <span class="oa-activity__mark" aria-hidden="true">
            {n < i ? <Icon name="done" size={14} /> : <Spinner small />}
          </span>
          {line}
        </li>
      ))}
    </ol>
  );
};

const ErrorAlert = ({ id, error }: { id: string; error?: string }) =>
  error ? (
    <p class="oa-alert" role="alert" id={`${id}-err`}>
      {error}
    </p>
  ) : null;

const PickStep = (p: ViewProps & { step: Extract<Step, { kind: 'pick' }> }) => (
  <>
    <p>{AD.pickIntro}</p>
    <fieldset class="oa-advanced__fieldset" aria-describedby={p.step.error ? `${p.id}-err` : undefined}>
      <legend class="oa-visually-hidden">{AD.pickLegend}</legend>
      {p.ideas.map((title, i) => (
        <label key={title} class="oa-advanced__choice">
          <input type="radio" name={`${p.id}-idea`} checked={p.pick === i} onChange={() => p.onPick?.(i)} />
          <span>
            {title}
            {p.votes[i] === 'up' && <span class="oa-hint"> · {AD.votedHint}</span>}
          </span>
        </label>
      ))}
      <label class="oa-advanced__choice">
        <input type="radio" name={`${p.id}-idea`} checked={p.pick === 'other'} onChange={() => p.onPick?.('other')} />
        <span>{AD.other}</span>
      </label>
    </fieldset>
    {p.pick === 'other' && (
      <div class="oa-field">
        <label class="oa-label" for={`${p.id}-other`}>
          {AD.otherLabel}
        </label>
        <input
          class="oa-input"
          id={`${p.id}-other`}
          type="text"
          maxLength={ADVANCED_LIMITS.other}
          placeholder={AD.otherPlaceholder}
          value={p.other}
          aria-invalid={p.step.error && !p.other.trim() ? true : undefined}
          aria-describedby={p.step.error ? `${p.id}-err` : undefined}
          onInput={(e) => p.onOther?.((e.target as HTMLInputElement).value)}
        />
      </div>
    )}
  </>
);

const QuestionsStep = (p: ViewProps & { step: Extract<Step, { kind: 'questions' }> }) => (
  <>
    <p>{AD.questionsIntro(p.chosenTitle ?? '')}</p>
    {p.step.questions.map((q, i) => (
      <div key={q.text} class="oa-field">
        <fieldset class="oa-advanced__fieldset">
          <legend class="oa-label">{q.text}</legend>
          {q.choices.map((c, ci) => (
            <label key={c} class="oa-advanced__choice">
              <input type="radio" name={`${p.id}-q${i}`} checked={p.picks[i] === ci} onChange={() => p.onChoice?.(i, ci)} />
              <span>{c}</span>
            </label>
          ))}
        </fieldset>
        <label class="oa-label" for={`${p.id}-note${i}`}>
          {AD.noteLabel}
          <span class="oa-visually-hidden">: {q.text}</span>
        </label>
        <input
          class="oa-input"
          id={`${p.id}-note${i}`}
          type="text"
          maxLength={ADVANCED_LIMITS.answer}
          value={p.notes[i] ?? ''}
          onInput={(e) => p.onNote?.(i, (e.target as HTMLInputElement).value)}
        />
      </div>
    ))}
    <p class="oa-hint">{AD.privacy(p.salesAlert)}</p>
  </>
);

const AgentRow = ({ step }: { step: Step }) => (
  <ol class="oa-agents" aria-hidden="true">
    {ADVANCED_AGENTS.map((a, i) => (
      <li key={a} class={`oa-agents__item oa-agents__item--${rowState(step, i)}`}>
        <span class="oa-agents__dot" />
        <span>
          <span class="oa-agents__name">{AD.agents[a].name}</span>
          <span class="oa-agents__role">{AD.agents[a].role}</span>
        </span>
      </li>
    ))}
  </ol>
);

const RunStep = ({ step, chosenTitle }: { step: Extract<Step, { kind: 'running' }>; chosenTitle?: string }) => (
  <>
    <p>{AD.runIntro(chosenTitle ?? '')}</p>
    <ol class="oa-run">
      {ADVANCED_AGENTS.map((a, i) => {
        const state = agentStateOf(step, i);
        const r = step.done[i];
        return (
          <li key={a} class={`oa-run__agent oa-run__agent--${state}`}>
            <span class="oa-run__avatar" aria-hidden="true">
              <Icon name={state === 'done' ? 'done' : a} size={20} />
            </span>
            <div>
              <h3 class="oa-run__name">{AD.agents[a].name}</h3>
              <p class="oa-run__role">{AD.agents[a].role}</p>
              {state === 'working' ? (
                <Activity lines={AD.agents[a].doing} />
              ) : state !== 'done' && (
                <p class="oa-run__status">{AD.status[state]}</p>
              )}
              {r && (
                <div class="oa-run__finding">
                  <p>{r.finding}</p>
                  {r.evidence?.map((q) => (
                    <blockquote key={q.quote} class="oa-run__quote">
                      <p>“{q.quote}”</p>
                      <cite>{AD.fromPage(q.pageLabel)}</cite>
                    </blockquote>
                  ))}
                </div>
              )}
              {r && (
                <p class="oa-run__handoff">{AD.handoff[a]}</p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
    <p class="oa-muted oa-advanced__note">{AD.runAway}</p>
  </>
);

const BlueprintStep = ({ step }: { step: Extract<Step, { kind: 'blueprint' }> }) => {
  const b = step.blueprint;
  return (
    <>
      <p class="oa-advanced__lead">{b.summary}</p>
      <Blueprint blueprint={b} />
      <div class="oa-advanced__found">
        <h3 class="oa-eyebrow">{AD.foundHeading}</h3>
        <ol class="oa-run">
          {step.done.map((r) => (
            <li key={r.agent} class="oa-run__agent oa-run__agent--done">
              <span class="oa-run__avatar" aria-hidden="true">
                <Icon name={r.agent} size={20} />
              </span>
              <div>
                <h4 class="oa-run__name">{AD.agents[r.agent].name}</h4>
                <p>{r.finding}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div class="oa-advanced__first">
        <h3 class="oa-eyebrow">{AD.buildHeading}</h3>
        <p>{b.buildFirst}</p>
      </div>
      <dl class="oa-advanced__facts">
        <div>
          <dt class="oa-eyebrow">{AD.measureHeading}</dt>
          <dd>{b.measureFirst}</dd>
        </div>
        <div>
          <dt class="oa-eyebrow">{AD.risksHeading}</dt>
          <dd>
            <ul>
              {b.risks.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </dd>
        </div>
      </dl>
      <p class="oa-muted oa-advanced__note">{AD.planNote}</p>
      <Cta variant="ai-top" />
    </>
  );
};

export const AdvancedView = (p: ViewProps) => {
  const { step } = p;
  const busy = step.kind === 'asking';
  const card = cardOf(step);
  const progress = progressOf(step);
  const line = step.kind === 'blueprint' ? AD.bp.eyebrow : progress && AD.progress(progress);
  const bar = barOf(step);
  const endText = endTextOf(step);
  const error = step.kind === 'pick' || step.kind === 'questions' || step.kind === 'running' ? step.error : undefined;
  const stats = step.kind === 'blueprint' ? blueprintStats(step.blueprint) : null;
  const closeDialog = () => p.dialogRef?.current?.close();
  return (
    <section class="oa-card oa-advanced" aria-labelledby={`${p.id}-h`}>
      <div class="oa-advanced__head">
        <p class="oa-eyebrow">{AD.eyebrow}</p>
        <h3 class="oa-card__title" id={`${p.id}-h`} tabIndex={-1} ref={p.cardHeadingRef}>
          {card.heading}
        </h3>
        <p class="oa-card__intro">{card.text}</p>
        {stats && <p class="oa-muted oa-small">{AD.bp.stats(stats.steps, stats.checks, stats.tools)}</p>}
      </div>
      {!endText && (
        <div class="oa-advanced__console">
          <AgentRow step={step} />
        </div>
      )}
      {card.button && (
        <button type="button" class="oa-button oa-button--primary" aria-haspopup="dialog" ref={p.triggerRef} onClick={p.onOpen}>
          {card.button}
        </button>
      )}
      <output class="oa-visually-hidden">
        {!p.open && (step.kind === 'running' || step.kind === 'blueprint') ? `${card.heading}. ${card.text}` : ''}
      </output>
      <dialog
        ref={p.dialogRef}
        class="oa-dialog oa-sheet"
        aria-labelledby={`${p.id}-t`}
        onClose={p.onClosed}
      >
        <div class="oa-sheet__head">
          <h2 class="oa-dialog__title" id={`${p.id}-t`} tabIndex={-1} ref={p.headingRef}>
            {line && (
              <span class={step.kind === 'blueprint' ? 'oa-sheet__progress oa-sheet__progress--eyebrow' : 'oa-sheet__progress'}>
                {line}
                {step.kind === 'running' && ` · ${AD.agentProgress(Math.min(step.done.length + 1, ADVANCED_AGENTS.length))}`}
                <span class="oa-visually-hidden">: </span>
              </span>
            )}
            {headingOf(step)}
          </h2>
          <button type="button" class="oa-sheet__close" aria-label={AD.close} onClick={closeDialog}>
            <span aria-hidden="true">×</span>
          </button>
          {bar !== null && <span class="oa-sheet__bar" aria-hidden="true" style={{ width: `${bar}%` }} />}
        </div>
        <div class="oa-sheet__body" ref={p.bodyRef} aria-busy={busy}>
          <output class="oa-visually-hidden">
            {announceOf(step)}
          </output>
          {step.kind === 'pick' && <PickStep {...p} step={step} />}
          {step.kind === 'asking' && (
            <div class="oa-advanced__asking">
              <output>
                <Spinner small />
                {AD.loadingQuestions}
              </output>
              <p class="oa-muted oa-small">{AD.loadingDetail}</p>
            </div>
          )}
          {step.kind === 'questions' && <QuestionsStep {...p} step={step} />}
          {step.kind === 'running' && <RunStep step={step} chosenTitle={p.chosenTitle} />}
          {step.kind === 'blueprint' && <BlueprintStep step={step} />}
          {endText && (
            <>
              <p>{endText}</p>
              <Cta variant="ai-top" />
            </>
          )}
        </div>
        {!busy && step.kind !== 'idle' && (
          <div class="oa-sheet__foot">
            <ErrorAlert id={p.id} error={error} />
            {step.kind === 'pick' && (
              <button type="button" class="oa-button oa-button--primary" onClick={p.onNext}>
                {AD.next}
              </button>
            )}
            {step.kind === 'questions' && (
              <button type="button" class="oa-button oa-button--primary" onClick={p.onSubmit}>
                {AD.submit}
              </button>
            )}
            {step.kind === 'running' && (
              <>
                <button type="button" class="oa-button oa-button--outline" onClick={closeDialog}>
                  {AD.keepReading}
                </button>
                {step.error && (
                  <button type="button" class="oa-button oa-button--primary" onClick={p.onRetry}>
                    {AD.retry}
                  </button>
                )}
              </>
            )}
            {step.kind !== 'pick' && step.kind !== 'questions' && step.kind !== 'running' && (
              <button type="button" class="oa-button oa-button--outline" onClick={closeDialog}>
                {AD.backToReport}
              </button>
            )}
          </div>
        )}
      </dialog>
    </section>
  );
};

interface Props {
  session: string;
  report: AuditReport;
  votes: Readonly<Record<number, Vote>>;
  salesAlert: boolean;
  openRequest?: number;
  onReady?: () => void;
}

export const Advanced = ({ session, report, votes, salesAlert, openRequest = 0, onReady }: Props) => {
  const id = useId();
  const ideas = (report.ai?.opportunities ?? []).map((o) => o.title);
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [pick, setPick] = useState<Chosen>(null);
  const [other, setOther] = useState('');
  const [picks, setPicks] = useState<(number | null)[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cardHeadingRef = useRef<HTMLHeadingElement>(null);
  const unpin = useRef<(() => void) | null>(null);
  const pinTop = useRef(16);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    headingRef.current?.focus({ preventScroll: true });
    if (unpin.current) postScrollTo(pinTop.current);
  }, [open, step.kind]);

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    const onBackdrop = (e: MouseEvent) => e.target === d && d.close();
    d.addEventListener('click', onBackdrop);
    return () => d.removeEventListener('click', onBackdrop);
  }, []);

  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
      unpin.current?.();
    },
    [],
  );

  const onOpen = () => {
    const d = dialogRef.current;
    if (!d || d.open) return;
    if (step.kind === 'idle') {
      setPick((p) => p ?? preselect(votes, ideas.length));
      setStep({ kind: 'pick' });
    }
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    d.showModal();
    if (isEmbedded()) {
      const anchor = opener.current ?? triggerRef.current;
      pinTop.current = Math.max(16, Math.round(anchor?.getBoundingClientRect().top ?? 16));
      unpin.current = pinDialog(d, pinTop.current);
    }
    setOpen(true);
  };

  useEffect(() => {
    if (openRequest > 0) onOpen();
  }, [openRequest]);

  const onClosed = () => {
    unpin.current?.();
    unpin.current = null;
    setOpen(false);
    const back = opener.current?.isConnected ? opener.current : (triggerRef.current ?? cardHeadingRef.current);
    opener.current = null;
    back?.focus();
  };

  let chosenTitle = '';
  if (pick === 'other') chosenTitle = other.trim();
  else if (pick !== null) chosenTitle = ideas[pick] ?? '';

  const onNext = async () => {
    if (pick === null || (pick === 'other' && !other.trim())) {
      setStep({ kind: 'pick', error: AD.pickRequired });
      return;
    }
    setStep({ kind: 'asking' });
    try {
      const r = await advancedQuestions(session, pick === 'other' ? null : pick, pick === 'other' ? other.trim() : undefined);
      setPick(r.ideaIndex ?? 'other');
      if (r.other) setOther(r.other);
      setPicks(r.questions.map(() => null));
      setNotes(r.questions.map(() => ''));
      setStep({ kind: 'questions', questions: r.questions });
    } catch (e) {
      setStep(stepAfterError(e, { kind: 'pick' }));
    }
  };

  const answersFor = (questions: AdvancedQuestion[]): AdvancedAnswer[] =>
    questions.map((_, i) => {
      const text = (notes[i] ?? '').trim();
      return { choice: picks[i] ?? null, ...(text ? { text } : {}) };
    });

  const runAgents = async (questions: AdvancedQuestion[], from: AdvancedAgentResult[]) => {
    let done = from;
    setStep({ kind: 'running', questions, done });
    try {
      const r = await runAgentLoop(
        (agent, answers) => advancedRun(session, agent, answers),
        answersFor(questions),
        from,
        (d) => {
          done = d;
          setStep({ kind: 'running', questions, done });
        },
      );
      await new Promise((resolve) => setTimeout(resolve, READY_BEAT_MS));
      if (alive.current) {
        setStep({ kind: 'blueprint', done: r.done, blueprint: r.blueprint });
        onReady?.();
      }
    } catch (e) {
      setStep(stepAfterError(e, { kind: 'running', questions, done }));
    }
  };

  const onSubmit = () => {
    if (step.kind === 'questions') void runAgents(step.questions, []);
  };
  const onRetry = () => {
    if (step.kind === 'running' && step.error) void runAgents(step.questions, step.done);
  };

  return (
    <AdvancedView
      id={id}
      step={step}
      ideas={ideas}
      votes={votes}
      pick={pick}
      other={other}
      picks={picks}
      notes={notes}
      salesAlert={salesAlert}
      chosenTitle={chosenTitle}
      dialogRef={dialogRef}
      headingRef={headingRef}
      bodyRef={bodyRef}
      triggerRef={triggerRef}
      cardHeadingRef={cardHeadingRef}
      onOpen={onOpen}
      onClosed={onClosed}
      onPick={(v) => {
        setPick(v);
        setStep(clearPickError);
      }}
      onOther={(v) => {
        setOther(v);
        setStep(clearPickError);
      }}
      onNext={onNext}
      onChoice={(q, c) => setPicks((a) => a.map((v, i) => (i === q ? c : v)))}
      onNote={(q, v) => setNotes((a) => a.map((x, i) => (i === q ? v : x)))}
      onSubmit={onSubmit}
      onRetry={onRetry}
      open={open}
    />
  );
};
