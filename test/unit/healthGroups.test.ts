import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { describe, expect, it } from 'vitest';
import { scoreChecks } from '../../shared/checks.js';
import type { AuditReport, CheckResult } from '../../shared/types.js';
import { HealthSection } from '../../src/components/MeasuredSections.js';
import { COPY } from '../../src/content/copy.js';
import { healthGroups } from '../../src/lib/report.js';

const checks: CheckResult[] = [
  { id: 'spd-ttfb', status: 'pass', detail: '' },
  { id: 'seo-title', status: 'warn', detail: '' },
  { id: 'geo-bots', status: 'fail', detail: '' },
  { id: 'seo-alt', status: 'fail', detail: '' },
];

describe('healthGroups', () => {
  it('splits by id prefix in SEO, AI, Speed order with subset scores', () => {
    const groups = healthGroups(checks);
    expect(groups.map((g) => g.label)).toEqual([COPY.health.groups.seo, COPY.health.groups.geo, COPY.health.groups.spd]);
    expect(groups[0]?.checks.map((c) => c.id)).toEqual(['seo-title', 'seo-alt']);
    expect(groups.map((g) => g.score)).toEqual([
      scoreChecks(checks.filter((c) => c.id.startsWith('seo-'))),
      0,
      100,
    ]);
  });

  it('drops empty groups', () => {
    expect(healthGroups([checks[0] as CheckResult]).map((g) => g.label)).toEqual([COPY.health.groups.spd]);
    expect(healthGroups([])).toEqual([]);
  });

  it('renders one heading per group', () => {
    const report = { health: { score: 50, checks, measuredByGoogle: false } } as AuditReport;
    const html = renderToString(h(HealthSection, { report }));
    expect(html.match(/<h4 class="oa-health-group__heading"/g)).toHaveLength(3);
    for (const label of Object.values(COPY.health.groups)) expect(html).toContain(label);
  });
});
