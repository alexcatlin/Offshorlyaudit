import type { AuditReport } from '../../shared/types.js';
import { COPY } from '../content/copy.js';
import { hasBuyerFit } from '../lib/report.js';
import { Skeleton } from './ui.js';

export const WhatsWorking = ({ report }: { report: AuditReport }) => {
  const pending = report.buyerFitStatus === 'pending';
  if (!pending && (!hasBuyerFit(report) || !report.buyerFit)) return null;
  const strengths = report.buyerFit?.strengths ?? [];
  return (
    <section class="oa-card oa-working">
      <h3 class="oa-card__title">{COPY.whatsWorking.heading}</h3>
      {strengths.length ? (
        <ul class="oa-working__list">
          {strengths.map((s, i) => (
            <li key={i}>
              <span class="oa-working__tick" aria-hidden="true">
                ✓
              </span>
              {s}
            </li>
          ))}
        </ul>
      ) : (
        <p class="oa-muted">{pending ? COPY.whatsWorking.pending : COPY.whatsWorking.empty}</p>
      )}
      {pending && <Skeleton lines={3} />}
    </section>
  );
};
