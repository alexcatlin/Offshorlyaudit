import type { AuditReport } from '../../shared/types.js';
import { COPY } from '../content/copy.js';
import { formatDate, hasBuyerFit } from '../lib/report.js';
import { Icon } from './ui.js';

/** While customer fit is pending the score card says what is coming, so this bar stays quiet. */
export const ContextBar = ({ report }: { report: AuditReport }) => {
  const bf = hasBuyerFit(report) ? report.buyerFit : undefined;
  const p = bf?.persona;
  return (
    <div class="oa-context">
      <p class="oa-context__meta">{[formatDate(report.auditedAt), bf?.businessType].filter(Boolean).join(' · ')}</p>
      {p && (
        <div class="oa-persona">
          <span class="oa-persona__avatar">
            <Icon name="user" />
          </span>
          <div class="oa-persona__text">
            <p class="oa-persona__who">
              <span class="oa-visually-hidden">{COPY.context.eyesOf} </span>
              {[p.role, p.size, p.sector].filter(Boolean).join(' · ')}
            </p>
            {p.trigger && <p class="oa-persona__why">{p.trigger}</p>}
          </div>
          {bf?.personaInferred && <span class="oa-persona__pill">{COPY.context.inferredBuyer}</span>}
        </div>
      )}
      {report.buyerFitStatus === 'unavailable' && <p class="oa-context__note">{COPY.context.buyerFitUnavailable}</p>}
      {report.buyerFitStatus === 'thin' && <p class="oa-context__note">{COPY.context.buyerFitThin}</p>}
    </div>
  );
};
