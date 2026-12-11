import type { AuditReport } from '../../shared/types.js';
import { COPY } from '../content/copy.js';
import { formatDate, hasBuyerFit } from '../lib/report.js';

/** While customer fit is pending the score card says what is coming, so this bar stays quiet. */
export const ContextBar = ({ report }: { report: AuditReport }) => {
  const bf = hasBuyerFit(report) ? report.buyerFit : undefined;
  return (
    <div class="oa-context">
      <p class="oa-context__meta">{[formatDate(report.auditedAt), bf?.businessType].filter(Boolean).join(' · ')}</p>
      {report.buyerFitStatus === 'unavailable' && <p class="oa-context__note">{COPY.context.buyerFitUnavailable}</p>}
      {report.buyerFitStatus === 'thin' && <p class="oa-context__note">{COPY.context.buyerFitThin}</p>}
    </div>
  );
};
