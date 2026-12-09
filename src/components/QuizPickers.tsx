import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { IndustryId, Region, TeamSize } from '../../shared/types.js';
import {
  BUYER_ROLES,
  COPY,
  INDUSTRY_ICONS,
  INDUSTRY_OPTIONS,
  QUIZ_INDUSTRIES,
  REGION_OPTIONS,
  TEAM_SIZE_OPTIONS,
  TOOL_OPTIONS,
} from '../content/copy.js';
import { LIMITS, splitTools, toggleTool, type FormValues } from '../lib/form.js';

const F = COPY.form;
const R = COPY.quizPickers;
const STEPS = COPY.quiz.steps;

export interface PickerProps {
  v: FormValues;
  setV: (update: (prev: FormValues) => FormValues) => void;
  step?: Step;
}

interface Step {
  question: ComponentChildren;
  help?: string;
}

interface Opt<T extends string> {
  value: T;
  label: string;
  icon?: string;
}

const Group = ({ step, children }: { step: Step; children: ComponentChildren }) => {
  const helpId = `oa-help-${useId()}`;
  return (
    <fieldset class="oa-picker" aria-describedby={step.help ? helpId : undefined}>
      <legend class="oa-picker__legend">{step.question}</legend>
      {step.help && (
        <p class="oa-hint" id={helpId}>
          {step.help}
        </p>
      )}
      {children}
    </fieldset>
  );
};

const Tile = ({
  type,
  name,
  checked,
  onChange,
  onClick,
  icon,
  label,
  cls,
}: {
  type: 'radio' | 'checkbox';
  name: string;
  checked: boolean;
  onChange: () => void;
  onClick?: () => void;
  icon?: string;
  label: string;
  cls: 'oa-pick-tile' | 'oa-pick-chip';
}) => (
  <label class={cls}>
    <input type={type} name={name} class="oa-visually-hidden" checked={checked} onChange={onChange} onClick={onClick} />
    <span class={`${cls}__face`}>
      {icon && (
        <span class={`${cls}__icon`} aria-hidden="true">
          {icon}
        </span>
      )}
      {label}
    </span>
  </label>
);

const SingleSelect = <T extends string>({
  step,
  options,
  value,
  onPick,
  tilesClass = 'oa-pick-tiles',
}: {
  step: Step;
  options: readonly Opt<T>[];
  value: T | '';
  onPick: (value: T | '') => void;
  tilesClass?: string;
}) => {
  const name = `oa-pick-${useId()}`;
  return (
    <Group step={step}>
      <div class={tilesClass}>
        {options.map((o) => (
          <Tile
            key={o.value}
            cls="oa-pick-tile"
            type="radio"
            name={name}
            checked={value === o.value}
            onChange={() => onPick(o.value)}
            onClick={() => value === o.value && onPick('')}
            icon={o.icon}
            label={o.label}
          />
        ))}
      </div>
    </Group>
  );
};

const OTHER = '__other';
const INDUSTRY_TILES = [
  ...INDUSTRY_OPTIONS.filter((o) => QUIZ_INDUSTRIES.includes(o.value)).map((o) => ({ ...o, icon: INDUSTRY_ICONS[o.value] })),
  { value: OTHER, label: COPY.quiz.otherBusiness, icon: '✏️' },
];
const ROLE_TILES = [
  ...BUYER_ROLES.map((r) => ({ value: r.label, label: r.label, icon: r.icon })),
  { value: OTHER, label: COPY.quiz.otherRole, icon: '✏️' },
];

const OtherInput = ({
  label,
  placeholder,
  max,
  value,
  onInput,
  autoFocus,
}: {
  label: string;
  placeholder: string;
  max: number;
  value: string;
  onInput: (value: string) => void;
  autoFocus: boolean;
}) => {
  const inputId = `oa-other-${useId()}`;
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, []);
  return (
    <div class="oa-field">
      <label class="oa-label" for={inputId}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={inputId}
        class="oa-input"
        type="text"
        maxLength={max}
        placeholder={placeholder}
        value={value}
        onInput={(e) => onInput((e.currentTarget as HTMLInputElement).value)}
      />
    </div>
  );
};

export const IndustryPicker = ({ v, setV }: PickerProps) => {
  const [other, setOther] = useState(!v.industry && !!v.businessType);
  const clicked = useRef(false);
  const pick = (value: string) => {
    clicked.current = true;
    setOther(value === OTHER);
    setV((p) => ({ ...p, industry: value === OTHER ? '' : (value as IndustryId | ''), businessType: value === OTHER ? p.businessType : '' }));
  };
  return (
    <div class="oa-picker-wrap">
      <SingleSelect step={STEPS[0]} options={INDUSTRY_TILES} value={other ? OTHER : v.industry} onPick={pick} />
      {other && (
        <OtherInput
          label={COPY.quiz.describeBusinessLabel}
          placeholder={COPY.quiz.describeBusinessPlaceholder}
          max={LIMITS.businessType}
          value={v.businessType}
          onInput={(businessType) => setV((p) => ({ ...p, businessType }))}
          autoFocus={clicked.current}
        />
      )}
    </div>
  );
};

const TeamSlider = ({ v, setV, step }: Required<Pick<PickerProps, 'v' | 'setV' | 'step'>>) => {
  const i = TEAM_SIZE_OPTIONS.findIndex((o) => o.value === v.teamSize);
  const pick = (e: Event) => {
    const teamSize = TEAM_SIZE_OPTIONS[Number((e.currentTarget as HTMLInputElement).value)]?.value ?? '';
    setV((p) => ({ ...p, teamSize }));
  };
  return (
    <Group step={step}>
      <input
        type="range"
        class={i < 0 ? 'oa-range is-unset' : 'oa-range'}
        min={0}
        max={TEAM_SIZE_OPTIONS.length - 1}
        step={1}
        value={Math.max(i, 0)}
        aria-label={F.teamSizeLabel}
        aria-valuetext={i < 0 ? R.teamNotSet : R.team[v.teamSize as TeamSize]}
        onInput={pick}
        onClick={pick}
        onKeyDown={(e) => {
          if (i >= 0 || !['ArrowLeft', 'ArrowDown', 'Home', 'PageDown'].includes(e.key)) return;
          e.preventDefault();
          setV((p) => ({ ...p, teamSize: TEAM_SIZE_OPTIONS[0]?.value ?? '' }));
        }}
      />
      <div class="oa-range__ticks" aria-hidden="true">
        {TEAM_SIZE_OPTIONS.map((o, n) => {
          const label = R.team[o.value];
          const suffix = ` ${R.teamUnit}`;
          const num = label.endsWith(suffix) ? label.slice(0, -suffix.length) : label;
          return (
            <span key={o.value} class={n === i ? 'is-on' : undefined}>
              {num}
              {num !== label && <span class="oa-range__unit">{R.teamUnit}</span>}
            </span>
          );
        })}
      </div>
    </Group>
  );
};

export const TeamPicker = ({ v, setV, step = STEPS[1] }: PickerProps) => <TeamSlider v={v} setV={setV} step={step} />;

export const RegionPicker = ({ v, setV, step = STEPS[2] }: PickerProps) => {
  const name = `oa-pick-${useId()}`;
  const pick = (region: Region | '') => setV((p) => ({ ...p, region }));
  return (
    <Group step={step}>
      <div class="oa-pick-chips oa-pick-chips--fill">
        {REGION_OPTIONS.map((o) => (
          <Tile
            key={o.value}
            cls="oa-pick-chip"
            type="radio"
            name={name}
            checked={v.region === o.value}
            onChange={() => pick(o.value)}
            onClick={() => v.region === o.value && pick('')}
            label={o.label}
          />
        ))}
      </div>
    </Group>
  );
};

export const ToolsPicker = ({ v, setV, step = STEPS[3] }: PickerProps) => {
  const name = `oa-tools-${useId()}`;
  const [adding, setAdding] = useState(false);
  const [full, setFull] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = splitTools(v.tools);
  const names = [...TOOL_OPTIONS, ...selected.filter((t) => !TOOL_OPTIONS.includes(t))];

  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  const toggle = (tool: string) => {
    const next = toggleTool(v.tools, tool);
    setFull(next === null);
    if (next !== null) setV((p) => ({ ...p, tools: next }));
  };

  const commit = (value: string) => {
    const tool = value.replaceAll(',', ' ').trim();
    setAdding(false);
    if (tool && !selected.includes(tool)) toggle(tool);
  };

  return (
    <Group step={step}>
      <div class="oa-pick-chips oa-pick-chips--fill">
        {names.map((n) => (
          <Tile key={n} cls="oa-pick-chip" type="checkbox" name={name} checked={selected.includes(n)} onChange={() => toggle(n)} label={n} />
        ))}
        {adding ? (
          <input
            ref={inputRef}
            class="oa-pick-chip__input"
            type="text"
            aria-label={R.addLabel}
            placeholder={R.addPlaceholder}
            maxLength={LIMITS.tools}
            onBlur={(e) => commit(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== 'Escape') return;
              e.preventDefault();
              const el = e.currentTarget;
              const value = e.key === 'Enter' ? el.value : '';
              el.value = '';
              commit(value);
            }}
          />
        ) : (
          <button type="button" class="oa-pick-chip__face oa-pick-chip__add" onClick={() => setAdding(true)}>
            {R.addButton}
          </button>
        )}
      </div>
      <p class="oa-hint" aria-live="polite">
        {full && R.toolsFull}
      </p>
    </Group>
  );
};

export const BuyerPicker = ({ v, setV }: PickerProps) => {
  const [other, setOther] = useState(!!v.role && !BUYER_ROLES.some((r) => r.label === v.role));
  const clicked = useRef(false);
  const pick = (value: string) => {
    clicked.current = true;
    setOther(value === OTHER);
    setV((p) => ({ ...p, role: value === OTHER ? '' : value }));
  };
  return (
    <div class="oa-picker-wrap">
      <SingleSelect
        step={STEPS[4]}
        options={ROLE_TILES}
        value={other ? OTHER : v.role}
        onPick={pick}
        tilesClass="oa-pick-tiles oa-pick-tiles--three"
      />
      {other && (
        <OtherInput
          label={COPY.quiz.describeLabel}
          placeholder={COPY.quiz.describePlaceholder}
          max={LIMITS.role}
          value={v.role}
          onInput={(role) => setV((p) => ({ ...p, role }))}
          autoFocus={clicked.current}
        />
      )}
    </div>
  );
};

export const OptIn = ({ v, setV }: PickerProps) => (
  <label class="oa-optin">
    <input
      type="checkbox"
      class="oa-optin__box"
      checked={v.marketingOptIn}
      onChange={(e) => {
        const marketingOptIn = (e.currentTarget as HTMLInputElement).checked;
        setV((prev) => ({ ...prev, marketingOptIn }));
      }}
    />
    <span>{F.marketingOptIn}</span>
  </label>
);
