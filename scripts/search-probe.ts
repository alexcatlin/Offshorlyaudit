// Search-only probe: runs industry queries (or --q text) through SerpApi and writes every hit with the filter's verdict.
// SEARCH_API_KEY from the environment only; 1 request per query; no Anthropic call, no cache, no daily cap.
import { mkdirSync, writeFileSync } from 'node:fs';
import { INDUSTRIES, isIndustryId } from '../shared/industries.js';
import type { IndustryId } from '../shared/industries.js';
import {
  cleanHits,
  cleanResultText,
  isBlockedHost,
  isHomePage,
  mergeQueryHits,
  reasonOf,
  RESULTS_PER_QUERY,
  safeResultUrl,
  SEARCH_TIMEOUT_MS,
  sellerReason,
  SNIPPET_MAX,
  TITLE_MAX,
} from '../server/search/industryResearch.js';
import { createSerpApiProvider } from '../server/search/serpapi.js';
import type { SearchHit } from '../server/search/types.js';

const fail = (msg: string): never => {
  console.error(msg);
  process.exit(2);
};

const usage = 'usage: tsx scripts/search-probe.ts [<industry id> ...] [--q "<query text>" ...]';
const ids: string[] = [];
const adhoc: string[] = [];
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--q') adhoc.push(args[++i] ?? fail(usage));
  else ids.push(args[i]!);
}
if (!ids.length && !adhoc.length) fail(usage);
const unknown = ids.find((id) => !isIndustryId(id));
if (unknown !== undefined) fail(`unknown industry id: ${unknown}`);
const apiKey = process.env.SEARCH_API_KEY;
if (!apiKey) fail('SEARCH_API_KEY is not set in the environment');

const provider = createSerpApiProvider({ apiKey: apiKey! });
const groups = [
  ...ids.map((id) => ({ id, queries: [...INDUSTRIES[id as IndustryId].searchQueries] })),
  ...adhoc.map((q) => ({ id: 'adhoc', queries: [q] })),
];

const main = async () => {
  const out: unknown[] = [];
  for (const { id, queries } of groups) {
    const lists = await Promise.all(
      queries.map(async (q): Promise<{ hits: SearchHit[]; error?: string }> => {
        try {
          const o = { num: RESULTS_PER_QUERY, country: 'gb', lang: 'en', signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) } as const;
          return { hits: await provider.search(q, o) };
        } catch (e) {
          return { hits: [], error: reasonOf(e) };
        }
      }),
    );
    const merged = mergeQueryHits(lists.map((l) => l.hits));
    const cleaned = cleanHits(merged);
    const keepable = new Set(cleaned.map((c) => c.url));
    const owner = new Map<SearchHit, number>();
    lists.forEach((l, n) => l.hits.forEach((h) => owner.set(h, n)));
    const keptFrom = new Map<string, number>();
    const verdicts = new Map<SearchHit, string>();
    for (const h of merged) {
      const u = safeResultUrl(h?.url);
      const rule = u && !isBlockedHost(u.domain) && !isHomePage(u.url) ? sellerReason(cleanResultText(h.title, TITLE_MAX), cleanResultText(h.snippet, SNIPPET_MAX)) : null;
      if (!u) verdicts.set(h, 'bad-url');
      else if (isBlockedHost(u.domain)) verdicts.set(h, 'blocked');
      else if (isHomePage(u.url)) verdicts.set(h, 'homepage');
      else if (rule) verdicts.set(h, `seller:${rule}`);
      else if (keepable.delete(u.url)) {
        keptFrom.set(u.url, owner.get(h)!);
        verdicts.set(h, 'kept');
      } else verdicts.set(h, 'dup-host-or-cap');
    }
    const queryRecords = queries.map((q, n) => {
      const { hits, error } = lists[n]!;
      const records = hits.map((h, i) => {
        const u = safeResultUrl(h.url);
        return {
          pos: i + 1,
          title: cleanResultText(h.title, TITLE_MAX),
          domain: u?.domain ?? '',
          path: u ? new URL(u.url).pathname : '',
          snippet: cleanResultText(h.snippet, SNIPPET_MAX),
          verdict: verdicts.get(h)!,
        };
      });
      if (error) console.log(`${id} q${n + 1}: error ${error}`);
      else {
        const sellers = new Map<string, number>();
        for (const r of records) if (r.verdict.startsWith('seller:')) sellers.set(r.verdict.slice(7), (sellers.get(r.verdict.slice(7)) ?? 0) + 1);
        const rules = [...sellers].map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
        const count = (f: (v: string) => boolean) => records.filter((r) => f(r.verdict)).length;
        console.log(
          `${id} q${n + 1}: ${records.length} hits, seller ${count((v) => v.startsWith('seller:'))} (${rules}), blocked ${count((v) => v === 'blocked')}, homepage ${count((v) => v === 'homepage')}, kept-from-query ${count((v) => v === 'kept')}`,
        );
      }
      return { q, ...(error ? { error } : {}), hits: records };
    });
    const kept = cleaned.map((c) => ({ title: c.title, domain: c.domain, fromQuery: (keptFrom.get(c.url) ?? 0) + 1 }));
    out.push({ id, queries: queryRecords, kept });
  }
  mkdirSync('.data/search-probe', { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  const file = `.data/search-probe/${stamp}.json`;
  writeFileSync(file, JSON.stringify({ groups: out }, null, 2));
  console.log(file);
};

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e instanceof Error ? e.name : 'error');
    process.exit(1);
  },
);
