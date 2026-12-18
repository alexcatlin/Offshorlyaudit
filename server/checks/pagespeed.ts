// Google PageSpeed Insights (only with PAGESPEED_API_KEY). Mobile, performance category, 45 s timeout.
// Not a target-site fetch: Google loads the page, so this does not go through fetchSafe.
import type { CheckResult, Status } from '../../shared/types.js';

export const PAGESPEED_ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
export const PAGESPEED_TIMEOUT_MS = 45_000;

export type PlainFetch = (
  url: string,
  init: { signal: AbortSignal; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface PageSpeedDeps {
  apiKey: string;
  fetchImpl?: PlainFetch;
  timeoutMs?: number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

interface CruxBlock {
  origin_fallback?: boolean;
  metrics?: Record<string, { percentile?: number; category?: string } | undefined>;
}

interface PsiShape {
  lighthouseResult?: {
    categories?: { performance?: { score?: number | null } };
    audits?: Record<string, { numericValue?: number }>;
  };
  loadingExperience?: CruxBlock;
  originLoadingExperience?: CruxBlock;
}

const fmtSec = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

const grade = (v: number, good: number, ok: number): Status => {
  if (v <= good) return 'pass';
  return v <= ok ? 'warn' : 'fail';
};

const cruxStatus = (category?: string): Status | null => {
  if (category === 'FAST') return 'pass';
  if (category === 'AVERAGE') return 'warn';
  return category === 'SLOW' ? 'fail' : null;
};

const cruxTtfb = (psi: PsiShape): CheckResult | null => {
  for (const [block, page] of [[psi.loadingExperience, true], [psi.originLoadingExperience, false]] as const) {
    const m = block?.metrics?.EXPERIMENTAL_TIME_TO_FIRST_BYTE;
    const p = m?.percentile;
    const status = cruxStatus(m?.category);
    if (!status || typeof p !== 'number' || !Number.isFinite(p)) continue;
    const scope = page && !block?.origin_fallback ? 'your homepage' : 'pages across your site';
    return {
      id: 'spd-ttfb',
      status,
      detail: `Google data from real mobile visitors (last 28 days): 75% of visits to ${scope} got a first response within ${Math.round(p)} ms.`,
    };
  }
  return null;
};

/** Map a PageSpeed API response to the spd-* checks, plus spd-ttfb from Google's real-visitor data when it has some. Returns [] if the response has no score. */
export const pageSpeedChecks = (json: unknown): CheckResult[] => {
  const lh = (json as PsiShape | null)?.lighthouseResult;
  const raw = lh?.categories?.performance?.score;
  if (typeof raw !== 'number') return [];
  const score = Math.round(raw * 100);
  const out: CheckResult[] = [
    {
      id: 'spd-google-score',
      status: grade(100 - score, 10, 50),
      detail: `Google's mobile speed score is ${score} out of 100.`,
    },
  ];
  const audit = (k: string): number | null => {
    const v = lh?.audits?.[k]?.numericValue;
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const lcp = audit('largest-contentful-paint');
  if (lcp !== null) {
    out.push({
      id: 'spd-lcp',
      status: grade(lcp, 2500, 4000),
      detail: `Main content appears after ${fmtSec(lcp)} on a mobile test.`,
    });
  }
  const cls = audit('cumulative-layout-shift');
  if (cls !== null) {
    out.push({
      id: 'spd-cls',
      status: grade(cls, 0.1, 0.25),
      detail: `Layout shift score is ${cls.toFixed(2)}.`,
    });
  }
  const tbt = audit('total-blocking-time');
  if (tbt !== null) {
    out.push({
      id: 'spd-tbt',
      status: grade(tbt, 200, 600),
      detail: `The page is blocked for ${Math.round(tbt)} ms while loading on a mobile test.`,
    });
  }
  const ttfb = cruxTtfb(json as PsiShape);
  if (ttfb) out.push(ttfb);
  return out;
};

export const withPageSpeed = (health: CheckResult[], psi: CheckResult[] | null): CheckResult[] => {
  const ttfb = psi?.find((c) => c.id === 'spd-ttfb');
  return [...health.map((c) => (ttfb && c.id === 'spd-ttfb' ? ttfb : c)), ...(psi ?? []).filter((c) => c !== ttfb)];
};

/** Run PageSpeed; null on any failure (the section then has no Google measurement). */
export const runPageSpeed = async (url: string, deps: PageSpeedDeps): Promise<CheckResult[] | null> => {
  const fetchImpl: PlainFetch = deps.fetchImpl ?? ((u, init) => fetch(u, init));
  const q = new URLSearchParams({ url, strategy: 'mobile', category: 'performance', key: deps.apiKey });
  try {
    const res = await fetchImpl(`${PAGESPEED_ENDPOINT}?${q.toString()}`, {
      signal: AbortSignal.timeout(deps.timeoutMs ?? PAGESPEED_TIMEOUT_MS),
    });
    if (!res.ok) {
      deps.log?.('pagespeed failed', { status: res.status });
      return null;
    }
    const checks = pageSpeedChecks(await res.json());
    return checks.length ? checks : null;
  } catch (e) {
    deps.log?.('pagespeed failed', { error: e instanceof Error ? e.name : 'error' });
    return null;
  }
};
