import { useEffect, useState } from 'preact/hooks';
import { COPY, LOADING_STAGES } from '../content/copy.js';

/** Simulated progress for the site read and measured checks (one request, so timer-driven). */
export const Loading = ({ domain }: { domain: string }) => {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const t = setInterval(() => setElapsed((Date.now() - started) / 1000), 500);
    return () => clearInterval(t);
  }, []);
  const stageText = LOADING_STAGES.reduce((acc, s) => (elapsed >= s.afterSec ? s.text : acc), LOADING_STAGES[0]?.text);

  return (
    <section class="oa-loading">
      <div class="oa-loading__inner">
        <p class="oa-loading__domain">{domain}</p>
        <h2 class="oa-loading__title">{COPY.loading.heading}</h2>
        <div class="oa-loading__bar" aria-hidden="true" />
        <p class="oa-stage is-current" aria-live="polite">
          <span key={stageText}>{stageText}</span>
        </p>
        <p class="oa-loading__sub">{COPY.loading.sub}</p>
      </div>
    </section>
  );
};
