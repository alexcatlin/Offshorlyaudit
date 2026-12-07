import type { AdvancedBlueprint } from '../../shared/types.js';
import { COPY } from '../content/copy.js';
import { Icon } from './ui.js';

const BP = COPY.advanced.bp;

export const blueprintStats = (b: AdvancedBlueprint) => ({
  steps: b.nodes.length,
  checks: b.nodes.filter((n) => n.kind === 'check').length,
  tools: new Set(b.nodes.flatMap((n) => n.tools ?? []).map((t) => t.toLowerCase())).size,
});

export const Blueprint = ({ blueprint }: { blueprint: AdvancedBlueprint }) => (
  <ol class="oa-bp" role="list" aria-label={BP.listLabel}>
    {blueprint.nodes.map((n, i) => (
      <li key={i} class={`oa-bp__node oa-bp__node--${n.kind}`}>
        <span class="oa-bp__marker" aria-hidden="true" />
        <div class="oa-bp__card">
          <p class="oa-bp__kind">
            <Icon name={n.kind} size={16} />
            {BP.kind[n.kind]}
            <span class="oa-visually-hidden">: </span>
          </p>
          <p class="oa-bp__title">{n.title}</p>
          {n.detail && <p class="oa-bp__detail">{n.detail}</p>}
          {n.tools?.length ? (
            <div class="oa-bp__tools">
              <span class="oa-bp__uses">{BP.uses}</span>
              <ul class="oa-chips">
                {n.tools.map((t, j) => (
                  <li key={j} class="oa-chip">{t}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        {n.handoff && i < blueprint.nodes.length - 1 && (
          <p class="oa-bp__handoff">
            <span class="oa-bp__handoff-label">{BP.handoffPrefix}</span>
            {n.handoff}
          </p>
        )}
      </li>
    ))}
  </ol>
);
