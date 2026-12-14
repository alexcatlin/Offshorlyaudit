import { bookingUrl } from '../../shared/services.js';
import { track } from '../api.js';
import type { AuditReport } from '../../shared/types.js';
import { COPY } from '../content/copy.js';
import { foundryOffer } from '../lib/report.js';
import { ExternalLink } from './ui.js';

export const FoundryCard = ({ report }: { report: AuditReport }) => {
  const offer = foundryOffer(report);
  if (!offer) return null;
  return (
    <section class="oa-card oa-foundry">
      <div class="oa-foundry__head">
        <div class="oa-foundry__lead">
          <p class="oa-eyebrow">{COPY.foundry.eyebrow}</p>
          <h3 class="oa-foundry__title">
            <span>{COPY.foundry.heading(offer.platform)}</span> <span class="oa-foundry__accent">{COPY.foundry.headingAccent}</span>
          </h3>
          <p class="oa-foundry__pitch">{COPY.foundry.pitch(offer.platform)}</p>
        </div>
        {offer.total > 0 && (
          <p class="oa-foundry__stat">
            <span class="oa-foundry__ring">
              <span class="oa-foundry__num">{offer.total}</span> <span class="oa-foundry__unit">{COPY.foundry.foundUnit(offer.total)}</span>
            </span>{' '}
            <span class="oa-foundry__caption">{COPY.foundry.foundCaption}</span>
          </p>
        )}
      </div>
      <div class="oa-tiles">
        {COPY.foundry.benefits.map((b) => {
          const n = b.area ? offer.counts[b.area] : 0;
          return (
            <div key={b.label} class="oa-tile">
              <div class="oa-tile__text">
                <div class="oa-foundry__tilehead">
                  <h4 class="oa-tile__title">{b.label}</h4>
                  {n > 0 && <span class="oa-pill oa-pill--warn">{COPY.foundry.count(n)}</span>}
                </div>
                <p class="oa-tile__summary">{b.text}</p>
              </div>
            </div>
          );
        })}
      </div>
      <div class="oa-foundry__action">
        <ExternalLink class="oa-button oa-button--primary" href={bookingUrl('foundry')} onClick={() => track('cta_click', 'foundry')}>
          {COPY.foundry.button}
        </ExternalLink>
        <p class="oa-muted oa-small">{COPY.foundry.buttonNote}</p>
      </div>
    </section>
  );
};
