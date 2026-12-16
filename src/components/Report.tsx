import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { AuditReport, AuditRequest } from '../../shared/types.js';
import { COPY } from '../content/copy.js';
import { aiCount, formatDate, hasBuyerFit } from '../lib/report.js';
import { nextTabIndex } from '../lib/tabs.js';
import { AiOpportunities } from './AiOpportunities.js';
import { BuyerFitDetail } from './BuyerFitDetail.js';
import { ForceOpenContext } from './Collapsible.js';
import { ContextBar } from './ContextBar.js';
import { Cta } from './Cta.js';
import type { Vote, VoteHandler } from './FeedbackButtons.js';
import { FixFirst } from './FixFirst.js';
import { FixtureBanner } from './FixtureBanner.js';
import { FoundryCard } from './FoundryCard.js';
import { HealthSection, SecuritySection } from './MeasuredSections.js';
import { ScoreTiles } from './ScoreTiles.js';
import { VerdictCard } from './VerdictCard.js';
import { WhatWeRead, ReportFooter } from './WhatWeRead.js';
import type { FooterFeatures } from './WhatWeRead.js';
import { WhatsWorking } from './WhatsWorking.js';

const TABS = ['website', 'ai'] as const;
const AI_FIRST_TABS = ['ai', 'website'] as const;
type Tab = (typeof TABS)[number];

/**
 * live: the visitor's own report (tabs, actions, feedback, agent blueprint card).
 * shared: a saved snapshot at /r/:id (tabs, Save as PDF only; no feedback or agent blueprint).
 * print: both panels in sequence, every section open, no tabs, feedback or agent blueprint (Amendment 5
 *   Phase 1). Actions stay mounted (hidden by print CSS) so in-place printing keeps their state.
 */
export type ReportMode = 'live' | 'shared' | 'print';

interface Props {
  report: AuditReport;
  request: AuditRequest;
  mode?: ReportMode;
  initialTab?: Tab;
  ai?: boolean;
  /** The actions row (ReportActions) under the ContextBar; kept mounted in print mode, hidden by print CSS. */
  actions?: ComponentChildren;
  /** Above the header (e.g. the shared-report banner). */
  banner?: ComponentChildren;
  /** Live mode only: Useful / Not useful on each idea. */
  onVote?: VoteHandler;
  /** Accepted votes by idea index, so the buttons keep their pressed state across in-place print. */
  votes?: Readonly<Record<number, Vote>>;
  /** Footer privacy copy switches on `share` (and `email`). */
  features?: FooterFeatures | null;
  advanced?: ComponentChildren;
  onTryAgents?: () => void;
  agentsReady?: boolean;
}

const WebsitePanel = ({ report }: { report: AuditReport }) => {
  const bfPending = report.buyerFitStatus === 'pending';
  const showBuyerFitBlocks = bfPending || hasBuyerFit(report);
  return (
    <>
      <VerdictCard report={report} />
      <ScoreTiles report={report} />
      <div class="oa-split">
        <WhatsWorking report={report} />
        <FixFirst report={report} />
      </div>
      <FoundryCard report={report} />
      <Cta variant="website" />
      {showBuyerFitBlocks && (
        <>
          <h3 class="oa-detail-heading">{COPY.detail.messageHeading}</h3>
          <div class="oa-details">
            <BuyerFitDetail pending={bfPending} buyerFit={hasBuyerFit(report) ? report.buyerFit : undefined} />
          </div>
        </>
      )}
      <h3 class="oa-detail-heading">{COPY.detail.technicalHeading}</h3>
      <div class="oa-details">
        <SecuritySection report={report} />
        <HealthSection report={report} />
        <WhatWeRead report={report} />
      </div>
    </>
  );
};

export const Report = ({ report, request, mode = 'live', initialTab, ai = false, actions, banner, onVote, votes, features, advanced, onTryAgents, agentsReady }: Props) => {
  const tabs = ai ? AI_FIRST_TABS : TABS;
  const [tab, setTab] = useState<Tab>(initialTab ?? tabs[0]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const print = mode === 'print';

  // Focus the report heading once, when the report first renders (not on later updates).
  useEffect(() => {
    if (!print) headingRef.current?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const current = tabs.indexOf(tab);
    const next = nextTabIndex(e.key, current, tabs.length);
    if (next === null) return;
    e.preventDefault();
    const nextTab = tabs[next] ?? 'website';
    setTab(nextTab);
    tabRefs.current[next]?.focus();
  };

  const count = aiCount(report);
  const voteHandler = mode === 'live' ? onVote : undefined;
  const hint = (t: Tab, selected: boolean): string => {
    if (t === 'website') return selected ? COPY.report.tabWebsiteHint : COPY.report.tabWebsiteAction;
    if (report.aiStatus === 'pending') return COPY.report.tabAiPending;
    return !selected && count ? COPY.report.tabAiAction(count) : COPY.report.tabAiHint;
  };

  // One tree for every mode: the header (and the actions in it) keeps its place when in-place
  // printing flips mode to 'print', so ReportActions keeps its state (e.g. a shown share link).
  // Print CSS hides .oa-actions; the /print window passes no actions at all.
  return (
    <ForceOpenContext.Provider value={print}>
      <article class={print ? 'oa-report oa-report--print' : 'oa-report'}>
        {report.fixture && <FixtureBanner />}
        {banner}
        <header class="oa-report__header">
          {print ? (
            <h1 class="oa-report__title oa-print-header">{COPY.print.header(report.domain, formatDate(report.auditedAt), ai)}</h1>
          ) : (
            <h2 class="oa-report__title" tabIndex={-1} ref={headingRef}>
              {COPY.report.heading(report.domain, ai)}
            </h2>
          )}
          <ContextBar report={report} />
          {actions}
        </header>

        {print ? (
          <>
            <section class="oa-print-section">
              <h2 class="oa-print-section__heading">{COPY.print.websiteHeading}</h2>
              <WebsitePanel report={report} />
            </section>
            <section class="oa-print-section">
              <h2 class="oa-print-section__heading">{COPY.print.aiHeading}</h2>
              <AiOpportunities report={report} request={request} />
            </section>
          </>
        ) : (
          <>
            {onTryAgents && (
              <button
                type="button"
                class="oa-agents-banner"
                aria-haspopup="dialog"
                onClick={() => {
                  setTab('ai');
                  onTryAgents();
                }}
              >
                <span class="oa-agents-banner__spark" aria-hidden="true">
                  ✦
                </span>
                <span class="oa-agents-banner__long">
                  {agentsReady ? (
                    COPY.advanced.readyHeading
                  ) : (
                    <>
                      <b>{COPY.advanced.banner.lead}</b>
                      {COPY.advanced.banner.text}
                    </>
                  )}
                </span>
                <span class="oa-agents-banner__short">
                  {agentsReady ? `${COPY.advanced.readyHeading}\u00A0→` : COPY.advanced.banner.short}
                </span>
                <span class="oa-agents-banner__pill">
                  {agentsReady ? `${COPY.advanced.view}\u00A0→` : COPY.advanced.banner.cta}
                </span>
              </button>
            )}
            <div class="oa-tabs" role="tablist" aria-label={COPY.report.tabsLabel}>
              {tabs.map((t, i) => {
                const selected = tab === t;
                return (
                  <button
                    key={t}
                    ref={(el) => {
                      tabRefs.current[i] = el;
                    }}
                    type="button"
                    role="tab"
                    id={`oa-tab-${t}`}
                    class={selected ? 'oa-tab is-selected' : 'oa-tab'}
                    aria-selected={selected}
                    aria-controls={`oa-panel-${t}`}
                    aria-describedby={`oa-tab-${t}-hint`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => setTab(t)}
                    onKeyDown={onKeyDown}
                  >
                    <span class="oa-tab__label">
                      {t === 'website' ? COPY.report.tabWebsite : COPY.report.tabAi}
                      {t === 'ai' && count !== null && count > 0 && (
                        <span class="oa-tab__badge" aria-label={COPY.report.tabAiCount(count)}>
                          {count}
                        </span>
                      )}
                    </span>
                    {/* Read as the tab's description, not its name. */}
                    <span class="oa-tab__hint" id={`oa-tab-${t}-hint`} aria-hidden="true">
                      {hint(t, selected)}
                    </span>
                    {!selected && (
                      <span class="oa-tab__arrow" aria-hidden="true">
                        →
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div
              id="oa-panel-website"
              role="tabpanel"
              aria-labelledby="oa-tab-website"
              class="oa-panel"
              hidden={tab !== 'website'}
              tabIndex={0}
            >
              <WebsitePanel report={report} />
            </div>
          </>
        )}

        {(!print || !!advanced) && (
          <div class="oa-panel-wrap" hidden={print}>
            <div id="oa-panel-ai" role="tabpanel" aria-labelledby="oa-tab-ai" class="oa-panel" hidden={tab !== 'ai'} tabIndex={0}>
              <AiOpportunities report={report} request={request} onVote={voteHandler} votes={votes} advanced={advanced} />
            </div>
          </div>
        )}

        <ReportFooter report={report} features={features} open={print} />
      </article>
    </ForceOpenContext.Provider>
  );
};
