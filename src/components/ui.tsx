import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import type { Lvl, Owner } from '../../shared/types.js';
import { EFFORT_LABELS, IMPACT_LABELS, OWNER_LABELS } from '../content/copy.js';
import { safeHref } from '../lib/report.js';

/** External link: always a new tab, never passes the opener. Non-http(s) URLs render as text. */
/** Third-party pages (search results) get "noopener noreferrer nofollow ugc"; our own links "noopener". */
export const THIRD_PARTY_REL = 'noopener noreferrer nofollow ugc';

export const ExternalLink = ({
  href,
  children,
  class: cls,
  thirdParty,
  onClick,
}: {
  href: string;
  children: ComponentChildren;
  class?: string;
  thirdParty?: boolean;
  /** Runs before the browser follows the link (it opens in a new tab, so the page stays). */
  onClick?: () => void;
}) => {
  const safe = safeHref(href);
  if (!safe) return <span class={cls}>{children}</span>;
  return (
    <a class={cls} href={safe} target="_blank" rel={thirdParty ? THIRD_PARTY_REL : 'noopener'} onClick={onClick}>
      {children}
      <span class="oa-visually-hidden"> (opens in a new tab)</span>
    </a>
  );
};

export const Spinner = ({ small }: { small?: boolean }) => (
  <span class={small ? 'oa-spinner oa-spinner--small' : 'oa-spinner'} aria-hidden="true" />
);

const ICONS = {
  research: () => (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="M20 20l-4.5-4.5" />
    </>
  ),
  process: () => <path d="M4 6h10M4 12h16M4 18h8" />,
  risk: () => <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />,
  done: () => <path d="M5 12.5l4.5 4.5L19 7.5" />,
  trigger: () => <path d="M13 3L5 14h6l-1 7 8-11h-6z" />,
  agent: () => <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6" />,
  check: () => (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M15 11l2 2 4-4" />
    </>
  ),
  outcome: () => <path d="M5 21V4M5 4h11l-2 4 2 4H5" />,
  download: () => <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />,
  link: () => <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  mail: () => (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </>
  ),
  user: () => (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8" />
    </>
  ),
  shieldAlert: () => (
    <>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="M12 8v4M12 16h.01" />
    </>
  ),
};
export type IconName = keyof typeof ICONS;
export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {ICONS[name]()}
  </svg>
);

export const ActionTags = ({ impact, effort, owner }: { impact: Lvl; effort: Lvl; owner: Owner }) => (
  <ul class="oa-tags" aria-label="Tags">
    <li class={`oa-tag oa-tag--impact-${impact}`}>{IMPACT_LABELS[impact]}</li>
    <li class="oa-tag">{EFFORT_LABELS[effort]}</li>
    <li class="oa-tag">{OWNER_LABELS[owner]}</li>
  </ul>
);

export const Skeleton = ({ lines = 3, dark }: { lines?: number; dark?: boolean }) => (
  <div class={dark ? 'oa-skeleton oa-skeleton--dark' : 'oa-skeleton'} aria-hidden="true">
    {Array.from({ length: lines }, (_, i) => (
      <span key={i} class="oa-skeleton__bar" style={{ width: `${92 - i * 17}%` }} />
    ))}
  </div>
);

/** 0–100 score in a gradient ring; number stays in dark text for contrast. */
export const ScoreRing = ({ score, label, size = 72 }: { score: number | null; label: string; size?: number }) => {
  const id = useId();
  const r = 15.5;
  const c = 2 * Math.PI * r;
  const pct = score === null ? 0 : Math.max(0, Math.min(100, score));
  return (
    <span class="oa-ring" style={{ width: `${size}px`, height: `${size}px` }}>
      <svg viewBox="0 0 36 36" width={size} height={size} aria-hidden="true">
        <defs>
          <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="0.1">
            <stop offset="0%" stop-color="#7f67f6" />
            <stop offset="53%" stop-color="#4da1ff" />
            <stop offset="100%" stop-color="#5dd9b3" />
          </linearGradient>
        </defs>
        <circle cx="18" cy="18" r={r} fill="none" stroke="#ececf3" stroke-width="3" />
        {score !== null && (
          <circle
            cx="18"
            cy="18"
            r={r}
            fill="none"
            stroke={`url(#g${id})`}
            stroke-width="3"
            stroke-linecap="round"
            stroke-dasharray={`${(pct / 100) * c} ${c}`}
            transform="rotate(-90 18 18)"
          />
        )}
      </svg>
      <span class="oa-ring__value">
        <span class="oa-visually-hidden">{label}: </span>
        {score ?? '–'}
        {score !== null && <span class="oa-visually-hidden"> out of 100</span>}
      </span>
    </span>
  );
};
