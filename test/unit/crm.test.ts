// CRM sync tests. Twenty is a fake fetch: no network, no credentials.
import { describe, expect, it, vi } from 'vitest';
import type { AdvancedAgentResult, AdvancedBlueprint, AiResult, AuditReport, BuyerFitResult } from '../../shared/types.js';
import { CTA } from '../../shared/services.js';
import { advancedNoteBlock, buildNote } from '../../server/crm/summary.js';
import type { CrmLead } from '../../server/crm/summary.js';
import { companyDomainFor, createCrmSync, splitName } from '../../server/crm/sync.js';
import { SESSION_MAX_ENTRIES } from '../../server/http/sessions.js';
import type { CrmLog } from '../../server/crm/sync.js';
import { createTwentyClient, hostOfLink } from '../../server/crm/twenty.js';
import type { TwentyFetch } from '../../server/crm/twenty.js';
import { PROBE_DOMAIN, PROBE_EMAIL, runTwentyCheck } from '../../server/crm/twentyCheck.js';
import type { AuditEntry } from '../../server/routes/audit.js';
import { sampleAi, sampleBuyerFit } from './_appMock.js';

const EMAIL = 'jo.bloggs@acme.example';
const HASH = 'f'.repeat(32);

const report = (over: Partial<AuditReport> = {}): AuditReport => ({
  auditId: 'A'.repeat(22),
  auditedAt: '2026-11-20T10:00:00.000Z',
  url: 'https://acme.example/',
  domain: 'acme.example',
  pagesRead: [],
  aiStatus: 'pending',
  buyerFitStatus: 'pending',
  security: { score: 71, checks: [{ id: 'sec-hsts', status: 'fail', detail: 'No HSTS header.' }] },
  health: { score: 64, measuredByGoogle: false, checks: [{ id: 'seo-description', status: 'warn', detail: 'Meta description missing.' }] },
  cms: { platform: 'wordpress' },
  stack: [],
  fixFirst: [
    { source: 'check', section: 'security', checkId: 'sec-hsts' },
    { source: 'check', section: 'health', checkId: 'seo-description' },
  ],
  attributions: [],
  ...over,
});

const bfResult = (): BuyerFitResult => ({
  auditId: 'A'.repeat(22),
  buyerFitStatus: 'ok',
  buyerFit: sampleBuyerFit([{ text: 'Name a client on the homepage', horizon: 'now', impact: 'high', effort: 'low', owner: 'marketing' }]),
  fixFirst: [
    { source: 'ai', section: 'buyer-fit', actionIndex: 0 },
    { source: 'check', section: 'security', checkId: 'sec-hsts' },
  ],
});

const aiResult = (): AiResult => ({ auditId: 'A'.repeat(22), aiStatus: 'ok', ai: sampleAi() });

const entry = (over: Partial<AuditEntry> = {}, rep = report()): AuditEntry => ({
  report: rep,
  buyerFit: Promise.resolve(bfResult()),
  ai: Promise.resolve(aiResult()),
  ...over,
});

const lead = (over: Partial<CrmLead> = {}): CrmLead => ({
  email: EMAIL,
  name: 'Jo Anne Bloggs',
  marketingOptIn: false,
  consentAt: '2026-11-20T10:00:00.000Z',
  noticeVersion: 'v3',
  emailHash: HASH,
  test: false,
  ...over,
});

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
  auth: string;
  redirect: string;
}

type Handler = (c: Call) => { status: number; body?: unknown } | Promise<{ status: number; body?: unknown }>;

/** A fake Twenty: routes `${method} ${path}` to handlers and records every call. */
const fakeTwenty = (handlers: Record<string, Handler>) => {
  const calls: Call[] = [];
  const fetchImpl: TwentyFetch = async (url, init) => {
    const u = new URL(url);
    const call: Call = {
      method: init.method,
      path: u.pathname,
      query: u.searchParams,
      body: init.body ? JSON.parse(init.body) : undefined,
      auth: init.headers.authorization ?? '',
      redirect: init.redirect,
    };
    calls.push(call);
    const key = `${init.method} ${u.pathname.replace(/\/[0-9a-f-]{36}$/, '/:id')}`;
    const h = handlers[key];
    if (!h) throw new Error(`unexpected ${key}`);
    const r = await h(call);
    return { ok: r.status < 300, status: r.status, json: async () => r.body ?? {} };
  };
  return { fetchImpl, calls };
};

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OPP = ID(20);

const baseHandlers = (): Record<string, Handler> => ({
  'GET /rest/people': () => ({ status: 200, body: { data: { people: [] }, totalCount: 0 } }),
  'POST /rest/people': () => ({ status: 201, body: { data: { createPerson: { id: ID(1) } } } }),
  'PATCH /rest/people/:id': () => ({ status: 200, body: { data: { updatePerson: { id: ID(1) } } } }),
  'GET /rest/companies': () => ({ status: 200, body: { data: { companies: [] } } }),
  'POST /rest/companies': () => ({ status: 201, body: { data: { createCompany: { id: ID(2) } } } }),
  'GET /rest/opportunities': () => ({ status: 200, body: { data: { opportunities: [] } } }),
  'POST /rest/opportunities': () => ({ status: 201, body: { data: { createOpportunity: { id: OPP } } } }),
  'POST /rest/notes': () => ({ status: 201, body: { data: { createNote: { id: ID(3) } } } }),
  'GET /rest/notes/:id': () => ({ status: 200, body: { data: { note: { id: ID(3), bodyV2: { markdown: 'CRM body' } } } } }),
  'PATCH /rest/notes/:id': () => ({ status: 200, body: { data: { updateNote: { id: ID(3) } } } }),
  'POST /rest/noteTargets': () => ({ status: 201, body: { data: { createNoteTarget: { id: ID(4) } } } }),
});

const logCapture = () => {
  const entries: { level: string; msg: string; extra: Record<string, unknown> }[] = [];
  const log: CrmLog = (level, msg, extra) => entries.push({ level, msg, extra });
  return { log, entries, text: () => JSON.stringify(entries) };
};

const setup = (handlers: Record<string, Handler>, opts: { maxQueue?: number } = {}) => {
  const tw = fakeTwenty(handlers);
  const client = createTwentyClient({ apiUrl: 'https://api.twenty.example', apiKey: 'test-key', fetchImpl: tw.fetchImpl });
  const logs = logCapture();
  const sleeps: number[] = [];
  const sync = createCrmSync({
    client,
    log: logs.log,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...(opts.maxQueue !== undefined ? { maxQueue: opts.maxQueue } : {}),
  });
  return { ...tw, logs, sync, sleeps };
};

describe('Twenty client shapes', () => {
  it('uses Bearer auth, /rest paths and the documented filter syntax', async () => {
    const { calls, fetchImpl } = fakeTwenty(baseHandlers());
    const c = createTwentyClient({ apiUrl: 'https://api.twenty.example/', apiKey: 'k123', fetchImpl });
    await c.findPersonByEmail(EMAIL);
    await c.findCompanyByDomain('acme.example');
    expect(calls[0]!.auth).toBe('Bearer k123');
    expect(calls[0]!.path).toBe('/rest/people');
    expect(calls[0]!.query.get('filter')).toBe(`emails.primaryEmail[ilike]:"${EMAIL}"`);
    expect(calls[1]!.query.get('filter')).toBe('domainName.primaryLinkUrl[ilike]:"%acme.example%"');
    expect(calls[0]!.query.get('limit')).toBe('10');
    expect(calls[1]!.query.get('limit')).toBe('60');
    expect(calls.every((c) => c.redirect === 'error')).toBe(true);
  });

  it('a short domain still finds its company deep in a loose match list', async () => {
    const noise = Array.from({ length: 40 }, (_, i) => ({ id: ID(100 + i), domainName: { primaryLinkUrl: `https://shopa${i}.io` } }));
    const { fetchImpl } = fakeTwenty({
      'GET /rest/companies': () => ({ status: 200, body: { data: { companies: [...noise, { id: ID(9), domainName: { primaryLinkUrl: 'a.io' } }] } } }),
    });
    const c = createTwentyClient({ apiUrl: 'https://api.twenty.example', apiKey: 'k', fetchImpl });
    expect(await c.findCompanyByDomain('a.io')).toBe(ID(9));
  });

  it('ilike wildcard near-miss: jo_x@ matching only joax@ creates a new Person, updates nothing', async () => {
    const h = baseHandlers();
    h['GET /rest/people'] = () => ({
      status: 200,
      body: { data: { people: [{ id: ID(8), name: { firstName: '', lastName: '' }, emails: { primaryEmail: 'joax@acme.example' }, companyId: null }] } },
    });
    const { sync, calls } = setup(h);
    sync.enqueue(lead({ email: 'jo_x@acme.example' }), entry());
    await sync.drain(1_000);
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    const created = calls.filter((c) => c.method === 'POST' && c.path === '/rest/people');
    expect(created).toHaveLength(1);
    expect((created[0]!.body as { emails: { primaryEmail: string } }).emails.primaryEmail).toBe('jo_x@acme.example');
  });

  it('matches a company on the normalised stored host only', async () => {
    const { fetchImpl } = fakeTwenty({
      'GET /rest/companies': () => ({
        status: 200,
        body: {
          data: {
            companies: [
              { id: ID(7), domainName: { primaryLinkUrl: 'https://notacme.example' } },
              { id: ID(8), domainName: { primaryLinkUrl: 'https://www.acme.example/about' } },
            ],
          },
        },
      }),
    });
    const c = createTwentyClient({ apiUrl: 'https://api.twenty.example', apiKey: 'k', fetchImpl });
    expect(await c.findCompanyByDomain('acme.example')).toBe(ID(8));
    expect(hostOfLink('HTTP://WWW.Acme.Example:8080/x?y')).toBe('acme.example');
  });
});

describe('CRM sync', () => {
  it('mismatched domain: Company for the site, Person not attached to it, Opportunity and Note linked', async () => {
    const { sync, calls } = setup(baseHandlers());
    sync.enqueue(lead(), entry({}, report({ domain: 'client-site.example', url: 'https://client-site.example/' })));
    expect(await sync.drain(1_000)).toBe(0);
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts.map((c) => c.path)).toEqual([
      '/rest/companies',
      '/rest/people',
      '/rest/opportunities',
      '/rest/notes',
      '/rest/noteTargets',
      '/rest/noteTargets',
      '/rest/noteTargets',
    ]);
    expect(posts[0]!.body).toEqual({ name: 'client-site.example', domainName: { primaryLinkUrl: 'https://client-site.example' } });
    expect(posts[1]!.body).toEqual({ name: { firstName: 'Jo', lastName: 'Anne Bloggs' }, emails: { primaryEmail: EMAIL } });
    expect((posts[3]!.body as { title: string }).title).toBe('Website audit: client-site.example');
    expect((posts[3]!.body as { bodyV2: { markdown: string } }).bodyV2.markdown).toContain('Email not verified');
    expect(posts.slice(4).map((c) => c.body)).toEqual([
      { noteId: ID(3), targetPersonId: ID(1) },
      { noteId: ID(3), targetCompanyId: ID(2) },
      { noteId: ID(3), targetOpportunityId: OPP },
    ]);
  });

  it('existing Person: name never overwritten, Note still added', async () => {
    const h = baseHandlers();
    h['GET /rest/people'] = () => ({
      status: 200,
      body: {
        data: {
          people: [
            // ilike treats "_" and "%" as wildcards: only an exact (case-insensitive) match counts.
            { id: ID(8), name: { firstName: 'Other', lastName: '' }, emails: { primaryEmail: 'jo_bloggs@acme.example' }, companyId: null },
            { id: ID(9), name: { firstName: 'Joanna', lastName: '' }, emails: { primaryEmail: 'Jo.Bloggs@Acme.example' }, companyId: ID(5) },
          ],
        },
      },
    });
    const { sync, calls } = setup(h);
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/people')).toBe(false);
    const targets = calls.filter((c) => c.path === '/rest/noteTargets').map((c) => c.body);
    expect(targets).toContainEqual({ noteId: ID(3), targetPersonId: ID(9) });
  });

  describe('same mailbox, different +tag', () => {
    const stored = (email: string) => ({ id: ID(8), name: { firstName: 'Jo', lastName: '' }, emails: { primaryEmail: email }, companyId: ID(5) });
    const only = (email: string): Record<string, Handler> => {
      const h = baseHandlers();
      h['GET /rest/people'] = (c) => ({
        status: 200,
        body: { data: { people: c.query.get('filter')?.includes('%') ? [stored(email)] : [] } },
      });
      return h;
    };
    const peopleGets = (calls: Call[]) => calls.filter((c) => c.method === 'GET' && c.path === '/rest/people');

    const filterOf = (v: string) => `emails.primaryEmail[ilike]:"${v}"`;

    it.each([
      ['typed with tag, stored with another', 'jo+b@acme.example', 'jo+a@acme.example', ['jo+b@acme.example', 'jo@acme.example', 'jo+%@acme.example']],
      ['typed without tag, stored with one', 'jo@acme.example', 'jo+a@acme.example', ['jo@acme.example', 'jo+%@acme.example']],
    ])('%s: Note goes on the existing Person', async (_n, typed, existing, filters) => {
      const { sync, calls } = setup(only(existing));
      sync.enqueue(lead({ email: typed }), entry());
      await sync.drain(1_000);
      const gets = peopleGets(calls);
      expect(gets.map((g) => g.query.get('filter'))).toEqual(filters.map(filterOf));
      expect(gets.map((g) => g.query.get('limit'))).toEqual(filters.map((_f, i) => (i === filters.length - 1 ? '60' : '10')));
      expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/people')).toBe(false);
      expect(calls.filter((c) => c.path === '/rest/noteTargets').map((c) => c.body)).toContainEqual({ noteId: ID(3), targetPersonId: ID(8) });
    });

    it('typed jo+b@, stored jo@: found on the exact-base call, no % call', async () => {
      const h = baseHandlers();
      h['GET /rest/people'] = (c) => ({
        status: 200,
        body: { data: { people: c.query.get('filter') === filterOf('jo@acme.example') ? [stored('jo@acme.example')] : [] } },
      });
      const { sync, calls } = setup(h);
      sync.enqueue(lead({ email: 'jo+b@acme.example' }), entry());
      await sync.drain(1_000);
      const gets = peopleGets(calls);
      expect(gets).toHaveLength(2);
      expect(gets.some((g) => g.query.get('filter')?.includes('%'))).toBe(false);
      expect(calls.filter((c) => c.path === '/rest/noteTargets').map((c) => c.body)).toContainEqual({ noteId: ID(3), targetPersonId: ID(8) });
    });

    it('the like filter is base + "+%", never the old base + "%"', async () => {
      const { sync, calls } = setup(only('jo+a@acme.example'));
      sync.enqueue(lead({ email: 'jo+b@acme.example' }), entry());
      await sync.drain(1_000);
      const filters = peopleGets(calls).map((g) => g.query.get('filter'));
      expect(filters).not.toContain(filterOf('jo%@acme.example'));
      expect(filters).toContain(filterOf('jo+%@acme.example'));
    });

    it('wildcard base: jo_x+b@ with joax@ and joax+1@ stored creates a new Person, no PATCH', async () => {
      const h = baseHandlers();
      h['GET /rest/people'] = (c) => ({
        status: 200,
        body: { data: { people: [stored(c.query.get('filter')?.includes('%') ? 'joax+1@acme.example' : 'joax@acme.example')] } },
      });
      const { sync, calls } = setup(h);
      sync.enqueue(lead({ email: 'jo_x+b@acme.example' }), entry());
      await sync.drain(1_000);
      expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
      const created = calls.filter((c) => c.method === 'POST' && c.path === '/rest/people');
      expect(created).toHaveLength(1);
      expect((created[0]!.body as { emails: { primaryEmail: string } }).emails.primaryEmail).toBe('jo_x+b@acme.example');
    });

    it.each([400, 503])('exact-base lookup failing (%i) is swallowed: Person created, Note lands, no person failure logged', async (status) => {
      const h = baseHandlers();
      h['GET /rest/people'] = (c) =>
        c.query.get('filter') === filterOf('jo@acme.example') ? { status } : { status: 200, body: { data: { people: [] } } };
      const { sync, calls, logs } = setup(h);
      sync.enqueue(lead({ email: 'jo+b@acme.example' }), entry());
      expect(await sync.drain(1_000)).toBe(0);
      expect(calls.filter((c) => c.method === 'POST' && c.path === '/rest/people')).toHaveLength(1);
      expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/notes')).toBe(true);
      expect(logs.entries.some((e) => e.msg === 'crm step failed' && e.extra.step === 'person')).toBe(false);
    });

    it('a different mailbox sharing the prefix creates a new Person with the typed address', async () => {
      const { sync, calls } = setup(only('joe@acme.example'));
      sync.enqueue(lead({ email: 'jo+a@acme.example' }), entry());
      await sync.drain(1_000);
      const created = calls.filter((c) => c.method === 'POST' && c.path === '/rest/people');
      expect(created).toHaveLength(1);
      expect((created[0]!.body as { emails: { primaryEmail: string } }).emails.primaryEmail).toBe('jo+a@acme.example');
    });

    it('fallback lookup failing → Person still created, Note lands, nothing logged for the person step', async () => {
      const h = baseHandlers();
      h['GET /rest/people'] = (c) => (c.query.get('filter')?.includes('%') ? { status: 400 } : { status: 200, body: { data: { people: [] } } });
      const { sync, calls, logs } = setup(h);
      sync.enqueue(lead(), entry());
      expect(await sync.drain(1_000)).toBe(0);
      expect(calls.filter((c) => c.method === 'POST' && c.path === '/rest/people')).toHaveLength(1);
      expect(calls.filter((c) => c.path === '/rest/noteTargets').map((c) => c.body)).toContainEqual({ noteId: ID(3), targetPersonId: ID(1) });
      expect(logs.entries.some((e) => e.msg === 'crm step failed' && e.extra.step === 'person')).toBe(false);
    });

    it('exact hit → one people lookup, no fallback', async () => {
      const h = baseHandlers();
      h['GET /rest/people'] = () => ({ status: 200, body: { data: { people: [stored(EMAIL)] } } });
      const { sync, calls } = setup(h);
      sync.enqueue(lead(), entry());
      await sync.drain(1_000);
      expect(peopleGets(calls)).toHaveLength(1);
    });
  });

  describe('share link', () => {
    const SHARE_ID = 'S'.repeat(22);
    const URL_A = `https://audit.example/r/${SHARE_ID}`;
    const URL_B = `https://audit.example/r/${'T'.repeat(22)}`;
    const patches = (calls: Call[]) => calls.filter((c) => c.method === 'PATCH' && c.path.startsWith('/rest/notes/'));
    const markdownOf = (c: Call) => (c.body as { bodyV2: { markdown: string } }).bodyV2.markdown;

    it('appends the link to the current CRM body: POST, GET, then PATCH', async () => {
      const h = baseHandlers();
      h['GET /rest/notes/:id'] = () => ({ status: 200, body: { data: { note: { bodyV2: { markdown: 'CRM body\n\nsales edit' } } } } });
      const { sync, calls } = setup(h);
      sync.enqueue(lead(), entry());
      sync.shareLinked(HASH, 'acme.example', URL_A);
      expect(await sync.drain(1_000)).toBe(0);
      const notesCalls = calls.filter((c) => c.path.startsWith('/rest/notes'));
      expect(notesCalls.map((c) => c.method)).toEqual(['POST', 'GET', 'PATCH']);
      expect(notesCalls[2]!.path).toBe(`/rest/notes/${ID(3)}`);
      expect(notesCalls[2]!.redirect).toBe('error');
      expect(markdownOf(notesCalls[2]!)).toBe(`CRM body\n\nsales edit\n\n**Shared report:** <${URL_A}>`);
    });

    it('no prior Note: no Twenty call, no_note logged', async () => {
      const { sync, calls, logs } = setup(baseHandlers());
      sync.shareLinked(HASH, 'acme.example', URL_A);
      expect(await sync.drain(1_000)).toBe(0);
      expect(calls).toHaveLength(0);
      expect(logs.entries.find((e) => e.msg === 'crm share link skipped')?.extra).toMatchObject({ step: 'share', status: 'no_note' });
    });

    it('remembers at most SESSION_MAX_ENTRIES Notes, oldest dropped first', async () => {
      const h = baseHandlers();
      h['GET /rest/notes/:id'] = () => ({ status: 200, body: { data: { note: { bodyV2: { markdown: 'CRM body' } } } } });
      const { sync, calls, logs } = setup(h, { maxQueue: SESSION_MAX_ENTRIES + 5 });
      const hashOf = (i: number) => i.toString(16).padStart(32, '0');
      for (let i = 0; i <= SESSION_MAX_ENTRIES; i++) sync.enqueue(lead({ emailHash: hashOf(i) }), entry());
      sync.shareLinked(hashOf(0), 'acme.example', URL_A);
      sync.shareLinked(hashOf(SESSION_MAX_ENTRIES), 'acme.example', URL_B);
      expect(await sync.drain(5_000)).toBe(0);
      expect(logs.entries.find((e) => e.msg === 'crm share link skipped')?.extra).toMatchObject({ status: 'no_note' });
      expect(patches(calls).map(markdownOf)).toEqual([`CRM body\n\n**Shared report:** <${URL_B}>`]);
    });

    it('a re-share replaces the old link line, never stacks two', async () => {
      let stored = 'CRM body\n\nsales edit';
      const h = baseHandlers();
      h['GET /rest/notes/:id'] = () => ({ status: 200, body: { data: { note: { bodyV2: { markdown: stored } } } } });
      h['PATCH /rest/notes/:id'] = (c) => {
        stored = markdownOf(c);
        return { status: 200 };
      };
      const { sync, calls } = setup(h);
      sync.enqueue(lead(), entry());
      sync.shareLinked(HASH, 'acme.example', URL_A);
      sync.shareLinked(HASH, 'acme.example', URL_B);
      await sync.drain(1_000);
      const p = patches(calls);
      expect(p).toHaveLength(2);
      expect(markdownOf(p[1]!)).toBe(`CRM body\n\nsales edit\n\n**Shared report:** <${URL_B}>`);
    });

    it('re-share also strips an escaped link line returned by Twenty', async () => {
      const h = baseHandlers();
      h['GET /rest/notes/:id'] = () => ({ status: 200, body: { data: { note: { bodyV2: { markdown: `body\n\n\\*\\*Shared report:\\*\\* <${URL_A}>\n` } } } } });
      const { sync, calls } = setup(h);
      sync.enqueue(lead(), entry());
      sync.shareLinked(HASH, 'acme.example', URL_B);
      await sync.drain(1_000);
      expect(markdownOf(patches(calls)[0]!)).toBe(`body\n\n**Shared report:** <${URL_B}>`);
    });

    it.each([400, 503])('GET %i → no PATCH, step failed, no URL in logs', async (status) => {
      const h = baseHandlers();
      h['GET /rest/notes/:id'] = () => ({ status });
      const { sync, calls, logs } = setup(h);
      sync.enqueue(lead(), entry());
      sync.shareLinked(HASH, 'acme.example', URL_A);
      expect(await sync.drain(1_000)).toBe(0);
      expect(patches(calls)).toHaveLength(0);
      expect(logs.entries.some((e) => e.msg === 'crm step failed' && e.extra.step === 'note read')).toBe(true);
      expect(logs.text()).not.toContain('/r/');
    });

    it('GET without markdown → no PATCH, skip logged', async () => {
      const h = baseHandlers();
      h['GET /rest/notes/:id'] = () => ({ status: 200, body: { data: { note: { id: ID(3) } } } });
      const { sync, calls, logs } = setup(h);
      sync.enqueue(lead(), entry());
      sync.shareLinked(HASH, 'acme.example', URL_A);
      await sync.drain(1_000);
      expect(patches(calls)).toHaveLength(0);
      expect(logs.entries.find((e) => e.msg === 'crm share link skipped')?.extra).toMatchObject({ status: 'no_markdown' });
    });

    it.each(['', '  \n'])('GET with blank markdown %j → no PATCH, skip logged', async (markdown) => {
      const h = baseHandlers();
      h['GET /rest/notes/:id'] = () => ({ status: 200, body: { data: { note: { id: ID(3), bodyV2: { markdown } } } } });
      const { sync, calls, logs } = setup(h);
      sync.enqueue(lead(), entry());
      sync.shareLinked(HASH, 'acme.example', URL_A);
      await sync.drain(1_000);
      expect(patches(calls)).toHaveLength(0);
      expect(logs.entries.find((e) => e.msg === 'crm share link skipped')?.extra).toMatchObject({ status: 'no_markdown' });
    });

    it('PATCH 400 → step failed, nothing left queued', async () => {
      const h = baseHandlers();
      h['PATCH /rest/notes/:id'] = () => ({ status: 400 });
      const { sync, logs } = setup(h);
      sync.enqueue(lead(), entry());
      sync.shareLinked(HASH, 'acme.example', URL_A);
      expect(await sync.drain(1_000)).toBe(0);
      expect(logs.entries.some((e) => e.msg === 'crm step failed' && e.extra.step === 'note share link')).toBe(true);
    });

    it('logs never carry the URL or the shareId', async () => {
      const h = baseHandlers();
      h['PATCH /rest/notes/:id'] = () => ({ status: 400 });
      const { sync, logs } = setup(h);
      sync.enqueue(lead(), entry());
      sync.shareLinked(HASH, 'acme.example', URL_A);
      sync.shareLinked('0'.repeat(32), 'other.example', URL_B);
      await sync.drain(1_000);
      expect(logs.text()).not.toContain(SHARE_ID);
      expect(logs.text()).not.toContain('/r/');
    });

    it('client: GET /rest/notes/<id>, redirect error, returns bodyV2.markdown', async () => {
      const { fetchImpl, calls } = fakeTwenty(baseHandlers());
      const md = await createTwentyClient({ apiUrl: 'https://api.twenty.example', apiKey: 'k', fetchImpl }).getNoteMarkdown(ID(3));
      expect(md).toBe('CRM body');
      expect(calls[0]).toMatchObject({ method: 'GET', path: `/rest/notes/${ID(3)}`, redirect: 'error' });
    });

    it('client: PATCH /rest/notes/<id> with bodyV2.markdown, redirect error', async () => {
      const { fetchImpl, calls } = fakeTwenty(baseHandlers());
      await createTwentyClient({ apiUrl: 'https://api.twenty.example', apiKey: 'k', fetchImpl }).updateNote(ID(3), 'hello');
      expect(calls[0]).toMatchObject({ method: 'PATCH', path: `/rest/notes/${ID(3)}`, body: { bodyV2: { markdown: 'hello' } }, redirect: 'error' });
    });
  });

  it('existing Person without a name or company: blanks are filled', async () => {
    const h = baseHandlers();
    h['GET /rest/people'] = () => ({
      status: 200,
      body: { data: { people: [{ id: ID(9), name: { firstName: '', lastName: '' }, emails: { primaryEmail: EMAIL }, companyId: null }] } },
    });
    const { sync, calls } = setup(h);
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch?.path).toBe(`/rest/people/${ID(9)}`);
    expect(patch?.body).toEqual({ name: { firstName: 'Jo', lastName: 'Anne Bloggs' }, companyId: ID(2) });
  });

  it('Company from the audited domain for every lead; found company is reused; free-mail Person is linked too', async () => {
    const h = baseHandlers();
    h['GET /rest/companies'] = () => ({ status: 200, body: { data: { companies: [{ id: ID(6), domainName: { primaryLinkUrl: 'acme.example' } }] } } });
    const { sync, calls } = setup(h);
    sync.enqueue(lead(), entry());
    sync.enqueue(lead({ email: 'jo@gmail.com', emailHash: 'e'.repeat(32) }), entry());
    await sync.drain(1_000);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/companies')).toBe(false);
    const people = calls.filter((c) => c.method === 'POST' && c.path === '/rest/people').map((c) => c.body as Record<string, unknown>);
    expect(people[0]).toMatchObject({ companyId: ID(6) });
    expect(people[1]).toMatchObject({ companyId: ID(6) });
    const targets = calls.filter((c) => c.path === '/rest/noteTargets').map((c) => c.body);
    expect(targets).toContainEqual({ noteId: ID(3), targetCompanyId: ID(6) });
    expect(targets.filter((t) => (t as Record<string, unknown>).targetCompanyId)).toHaveLength(2);
  });

  it('creates the Company (name = domain) when none matches', async () => {
    const { sync, calls } = setup(baseHandlers());
    sync.enqueue(lead({ email: 'jo@uk.acme.example' }), entry());
    await sync.drain(1_000);
    expect(calls.find((c) => c.method === 'POST' && c.path === '/rest/companies')?.body).toEqual({
      name: 'acme.example',
      domainName: { primaryLinkUrl: 'https://acme.example' },
    });
  });

  it.each([400, 403])('company lookup %i → Person and Note still created, Note linked to the Person only', async (status) => {
    const h = baseHandlers();
    h['GET /rest/companies'] = () => ({ status });
    const { sync, calls, logs } = setup(h);
    sync.enqueue(lead(), entry());
    expect(await sync.drain(1_000)).toBe(0);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/companies')).toBe(false);
    const person = calls.find((c) => c.method === 'POST' && c.path === '/rest/people');
    expect(person?.body).not.toHaveProperty('companyId');
    expect(calls.filter((c) => c.path === '/rest/notes')).toHaveLength(1);
    expect(calls.filter((c) => c.path === '/rest/noteTargets').map((c) => c.body)).toEqual([
      { noteId: ID(3), targetPersonId: ID(1) },
      { noteId: ID(3), targetOpportunityId: OPP },
    ]);
    expect(calls.find((c) => c.method === 'POST' && c.path === '/rest/opportunities')?.body).not.toHaveProperty('companyId');
    expect(logs.entries).toContainEqual({ level: 'warn', msg: 'crm step failed', extra: { emailHash: HASH.slice(0, 12), domain: 'acme.example', step: 'company', status } });
    expect(logs.entries.at(-1)).toMatchObject({ msg: 'crm synced', extra: { company: false, opportunity: true } });
  });

  it('company create failing → carries on without the Company', async () => {
    const h = baseHandlers();
    h['POST /rest/companies'] = () => ({ status: 403 });
    const { sync, calls } = setup(h);
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    expect(calls.filter((c) => c.path === '/rest/noteTargets').map((c) => c.body)).toEqual([
      { noteId: ID(3), targetPersonId: ID(1) },
      { noteId: ID(3), targetOpportunityId: OPP },
    ]);
  });

  it('a failed note link is retried on its own: one Note, no duplicate targets', async () => {
    const h = baseHandlers();
    let n = 0;
    h['POST /rest/noteTargets'] = (c) => {
      // Person link ok; the first company link attempt fails with a 503.
      if ((c.body as Record<string, unknown>).targetCompanyId && ++n === 1) return { status: 503 };
      return { status: 201, body: { data: { createNoteTarget: { id: ID(4) } } } };
    };
    const { sync, calls, sleeps } = setup(h);
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    expect(sleeps).toEqual([2_000]);
    expect(calls.filter((c) => c.path === '/rest/notes')).toHaveLength(1);
    const targets = calls.filter((c) => c.path === '/rest/noteTargets').map((c) => c.body);
    expect(targets).toEqual([
      { noteId: ID(3), targetPersonId: ID(1) },
      { noteId: ID(3), targetCompanyId: ID(2) },
      { noteId: ID(3), targetCompanyId: ID(2) },
      { noteId: ID(3), targetOpportunityId: OPP },
    ]);
  });

  describe('Opportunity', () => {
    const OPP_NAME = 'acme.example: website audit';
    const oppPosts = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.path === '/rest/opportunities');
    const oppCalls = (calls: Call[]) => calls.filter((c) => c.path === '/rest/opportunities');
    const targets = (calls: Call[]) => calls.filter((c) => c.path === '/rest/noteTargets').map((c) => c.body);

    it('creates one at stage NEW with the Person as contact and the Company, source AUDIT, and links the Note', async () => {
      const { sync, calls } = setup(baseHandlers());
      sync.enqueue(lead(), entry());
      await sync.drain(1_000);
      const find = calls.find((c) => c.method === 'GET' && c.path === '/rest/opportunities');
      expect(find?.query.get('filter')).toBe(`name[eq]:"${OPP_NAME}"`);
      expect(find?.query.get('depth')).toBe('0');
      expect(oppPosts(calls).map((c) => c.body)).toEqual([
        { name: OPP_NAME, stage: 'NEW', pointOfContactId: ID(1), companyId: ID(2), source: ['AUDIT'] },
      ]);
      expect(targets(calls)).toContainEqual({ noteId: ID(3), targetOpportunityId: OPP });
    });

    it('an existing Opportunity with that exact name is reused: no create, no update', async () => {
      const h = baseHandlers();
      h['GET /rest/opportunities'] = () => ({
        status: 200,
        body: { data: { opportunities: [{ id: ID(30), name: 'acme.example: website audit extra' }, { id: ID(31), name: OPP_NAME }] } },
      });
      const { sync, calls, logs } = setup(h);
      sync.enqueue(lead(), entry());
      await sync.drain(1_000);
      expect(oppCalls(calls).map((c) => c.method)).toEqual(['GET']);
      expect(targets(calls)).toContainEqual({ noteId: ID(3), targetOpportunityId: ID(31) });
      expect(logs.entries.at(-1)).toMatchObject({ msg: 'crm synced', extra: { opportunity: true } });
    });

    it.each([400, 403])('create %i: Person, Note and person link still land; step logged without the email or body', async (status) => {
      const h = baseHandlers();
      h['POST /rest/opportunities'] = () => ({ status, body: { error: `bad ${EMAIL}` } });
      const { sync, calls, logs } = setup(h);
      sync.enqueue(lead(), entry());
      expect(await sync.drain(1_000)).toBe(0);
      expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/people')).toBe(true);
      expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/notes')).toBe(true);
      expect(targets(calls)).toEqual([
        { noteId: ID(3), targetPersonId: ID(1) },
        { noteId: ID(3), targetCompanyId: ID(2) },
      ]);
      expect(logs.entries).toContainEqual({ level: 'warn', msg: 'crm step failed', extra: { emailHash: HASH.slice(0, 12), domain: 'acme.example', step: 'opportunity', status } });
      expect(logs.entries.at(-1)).toMatchObject({ msg: 'crm synced', extra: { opportunity: false } });
      expect(logs.text()).not.toContain(EMAIL);
      expect(logs.text()).not.toContain('bad ');
    });

    it('find failing (403) skips the Opportunity the same way', async () => {
      const h = baseHandlers();
      h['GET /rest/opportunities'] = () => ({ status: 403 });
      const { sync, calls, logs } = setup(h);
      sync.enqueue(lead(), entry());
      expect(await sync.drain(1_000)).toBe(0);
      expect(oppPosts(calls)).toHaveLength(0);
      expect(targets(calls)).toHaveLength(2);
      expect(logs.entries.some((e) => e.msg === 'crm step failed' && e.extra.step === 'opportunity')).toBe(true);
    });

    it('a failed Opportunity link is retried on its own: one Opportunity, one Note', async () => {
      const h = baseHandlers();
      let n = 0;
      h['POST /rest/noteTargets'] = (c) =>
        (c.body as Record<string, unknown>).targetOpportunityId && ++n === 1 ? { status: 503 } : { status: 201, body: { data: { createNoteTarget: { id: ID(4) } } } };
      const { sync, calls, sleeps } = setup(h);
      sync.enqueue(lead(), entry());
      await sync.drain(1_000);
      expect(sleeps).toEqual([2_000]);
      expect(oppPosts(calls)).toHaveLength(1);
      expect(calls.filter((c) => c.path === '/rest/notes')).toHaveLength(1);
    });

    it('allow-listed lead (test): Person, Note and Company as usual, no Opportunity request at all', async () => {
      const { sync, calls, logs } = setup(baseHandlers());
      sync.enqueue(lead({ test: true }), entry());
      await sync.drain(1_000);
      expect(oppCalls(calls)).toHaveLength(0);
      expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/companies')).toBe(true);
      expect(targets(calls)).toEqual([
        { noteId: ID(3), targetPersonId: ID(1) },
        { noteId: ID(3), targetCompanyId: ID(2) },
      ]);
      expect(logs.entries.at(-1)).toMatchObject({ msg: 'crm synced', extra: { company: true, opportunity: false } });
    });

    it('Gmail lead: Company from the audited domain, blank Person linked to it, Opportunity carries it', async () => {
      const h = baseHandlers();
      h['GET /rest/people'] = () => ({
        status: 200,
        body: { data: { people: [{ id: ID(9), name: { firstName: 'Jo', lastName: '' }, emails: { primaryEmail: 'jo@gmail.com' }, companyId: null }] } },
      });
      const { sync, calls } = setup(h);
      sync.enqueue(lead({ email: 'jo@gmail.com' }), entry());
      await sync.drain(1_000);
      expect(calls.find((c) => c.method === 'POST' && c.path === '/rest/companies')?.body).toMatchObject({ name: 'acme.example' });
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ companyId: ID(2) });
      expect(oppPosts(calls)[0]!.body).toMatchObject({ pointOfContactId: ID(9), companyId: ID(2) });
    });

    it('agency lead: Company is the client site, new Person not linked to it, Opportunity is', async () => {
      const { sync, calls } = setup(baseHandlers());
      sync.enqueue(lead({ email: 'jo@agency.example' }), entry({}, report({ domain: 'client.example', url: 'https://client.example/' })));
      await sync.drain(1_000);
      expect(calls.find((c) => c.method === 'POST' && c.path === '/rest/companies')?.body).toMatchObject({ name: 'client.example' });
      expect(calls.find((c) => c.method === 'POST' && c.path === '/rest/people')?.body).not.toHaveProperty('companyId');
      expect(oppPosts(calls)[0]!.body).toEqual({
        name: 'client.example: website audit',
        stage: 'NEW',
        pointOfContactId: ID(1),
        companyId: ID(2),
        source: ['AUDIT'],
      });
    });

    it('agency lead, existing Person without a company: not patched with the client company', async () => {
      const h = baseHandlers();
      h['GET /rest/people'] = () => ({
        status: 200,
        body: { data: { people: [{ id: ID(9), name: { firstName: 'Jo', lastName: '' }, emails: { primaryEmail: 'jo@agency.example' }, companyId: null }] } },
      });
      const { sync, calls } = setup(h);
      sync.enqueue(lead({ email: 'jo@agency.example' }), entry({}, report({ domain: 'client.example', url: 'https://client.example/' })));
      await sync.drain(1_000);
      expect(calls.some((c) => c.method === 'PATCH')).toBe(false);
      expect(oppPosts(calls)[0]!.body).toMatchObject({ pointOfContactId: ID(9), companyId: ID(2) });
    });

    it('free-mail audited domain: no Company, Opportunity created without companyId', async () => {
      const { sync, calls } = setup(baseHandlers());
      sync.enqueue(lead({ email: 'jo@gmail.com' }), entry({}, report({ domain: 'gmail.com', url: 'https://gmail.com/' })));
      await sync.drain(1_000);
      expect(calls.some((c) => c.path.startsWith('/rest/companies'))).toBe(false);
      expect(oppPosts(calls)[0]!.body).toEqual({ name: 'gmail.com: website audit', stage: 'NEW', pointOfContactId: ID(1), source: ['AUDIT'] });
      expect(targets(calls)).toEqual([
        { noteId: ID(3), targetPersonId: ID(1) },
        { noteId: ID(3), targetOpportunityId: OPP },
      ]);
    });
  });

  it('429 → retry → ok; 400 → no retry, logged with status only', async () => {
    const h = baseHandlers();
    let n = 0;
    h['GET /rest/people'] = () => (++n === 1 ? { status: 429 } : { status: 200, body: { data: { people: [] } } });
    const a = setup(h);
    a.sync.enqueue(lead(), entry());
    await a.sync.drain(1_000);
    expect(a.sleeps).toEqual([2_000]);
    expect(a.calls.some((c) => c.path === '/rest/notes')).toBe(true);

    const h2 = baseHandlers();
    h2['POST /rest/people'] = () => ({ status: 400, body: { error: `duplicate ${EMAIL}` } });
    const b = setup(h2);
    b.sync.enqueue(lead(), entry());
    await b.sync.drain(1_000);
    expect(b.sleeps).toEqual([]);
    expect(b.calls.filter((c) => c.method === 'POST' && c.path === '/rest/people')).toHaveLength(1);
    expect(b.calls.some((c) => c.path === '/rest/notes')).toBe(false);
    expect(b.logs.entries).toContainEqual({ level: 'warn', msg: 'crm step failed', extra: { emailHash: HASH.slice(0, 12), domain: 'acme.example', step: 'person', status: 400 } });
  });

  it('5xx and network failures retry with 2 s / 10 s / 60 s, then give up', async () => {
    const h = baseHandlers();
    h['POST /rest/notes'] = () => {
      throw new Error('ECONNRESET');
    };
    const { sync, sleeps, logs } = setup(h);
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    expect(sleeps).toEqual([2_000, 10_000, 60_000]);
    expect(logs.entries.at(-2)).toMatchObject({ msg: 'crm step failed', extra: { step: 'note', status: 'network' } });
  });

  it('a failed job logs at error with its step and frees the dedupe key for a retry', async () => {
    const h = baseHandlers();
    let fail = true;
    h['POST /rest/notes'] = () => (fail ? { status: 401 } : { status: 201, body: { data: { createNote: { id: ID(3) } } } });
    const { sync, calls, logs } = setup(h);
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    expect(logs.entries).toContainEqual({
      level: 'error',
      msg: 'crm job failed',
      extra: { emailHash: HASH.slice(0, 12), domain: 'acme.example', error: 'note', step: 'note', status: 401 },
    });
    expect(logs.text()).not.toContain(EMAIL);
    fail = false;
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/rest/notes')).toHaveLength(2);
    expect(logs.entries.at(-1)).toMatchObject({ msg: 'crm synced' });
  });

  it('a job that fails after the Note exists keeps the dedupe key, so no second Note', async () => {
    const h = baseHandlers();
    h['POST /rest/noteTargets'] = () => ({ status: 401 });
    const { sync, calls, logs } = setup(h);
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    expect(logs.entries).toContainEqual(expect.objectContaining({ level: 'error', msg: 'crm job failed', extra: expect.objectContaining({ step: 'note link person' }) }));
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/rest/notes')).toHaveLength(1);
  });

  it('Person, Company and Opportunity are written before the AI results resolve', async () => {
    let release!: (r: AiResult) => void;
    const ai = new Promise<AiResult>((r) => (release = r));
    const { sync, calls } = setup(baseHandlers());
    sync.enqueue(lead(), entry({ ai }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/opportunities')).toBe(true));
    expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/people')).toBe(true);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/rest/companies')).toBe(true);
    expect(calls.some((c) => c.path === '/rest/notes')).toBe(false);
    release(aiResult());
    await sync.drain(1_000);
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/rest/notes')).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/rest/people')).toHaveLength(1);
  });

  it('jobs run one at a time, in order', async () => {
    const h = baseHandlers();
    let inFlight = 0;
    let maxInFlight = 0;
    h['GET /rest/people'] = async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return { status: 200, body: { data: { people: [] } } };
    };
    const { sync, calls } = setup(h);
    for (let i = 0; i < 3; i++) sync.enqueue(lead({ email: `p${i}@acme.example`, emailHash: String(i).repeat(32) }), entry());
    expect(await sync.drain(2_000)).toBe(0);
    expect(maxInFlight).toBe(1);
    const created = calls.filter((c) => c.method === 'POST' && c.path === '/rest/people').map((c) => (c.body as { emails: { primaryEmail: string } }).emails.primaryEmail);
    expect(created).toEqual(['p0@acme.example', 'p1@acme.example', 'p2@acme.example']);
  });

  it('the queue bound drops the oldest waiting job', async () => {
    const h = baseHandlers();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h['GET /rest/people'] = async () => {
      await gate;
      return { status: 200, body: { data: { people: [] } } };
    };
    const { sync, calls, logs } = setup(h, { maxQueue: 2 });
    for (let i = 0; i < 4; i++) sync.enqueue(lead({ email: `p${i}@acme.example`, emailHash: String(i).repeat(32) }), entry());
    // p0 is running; p1 was dropped when p3 arrived; p2 and p3 wait.
    release();
    await sync.drain(2_000);
    const created = calls.filter((c) => c.method === 'POST' && c.path === '/rest/people').map((c) => (c.body as { emails: { primaryEmail: string } }).emails.primaryEmail);
    expect(created).toEqual(['p0@acme.example', 'p2@acme.example', 'p3@acme.example']);
    expect(logs.entries.some((e) => e.msg === 'crm queue full, dropped oldest')).toBe(true);
  });

  it('dedupes the same email and domain within 24 h', async () => {
    const { sync, calls } = setup(baseHandlers());
    sync.enqueue(lead(), entry());
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    expect(calls.filter((c) => c.path === '/rest/notes')).toHaveLength(1);
  });

  it('drain reports jobs left undone', async () => {
    const h = baseHandlers();
    h['GET /rest/people'] = () => new Promise(() => undefined);
    const { sync } = setup(h);
    sync.enqueue(lead(), entry());
    sync.enqueue(lead({ emailHash: 'c'.repeat(32) }), entry());
    expect(await sync.drain(20)).toBe(2);
  });

  it('a drain timeout logs the count first, then each running and queued job by hash and domain', async () => {
    const h = baseHandlers();
    h['GET /rest/people'] = () => new Promise(() => undefined);
    const { sync, logs } = setup(h);
    sync.enqueue(lead(), entry());
    sync.enqueue(lead({ emailHash: 'c'.repeat(32) }), entry());
    await sync.drain(20);
    expect(logs.entries.filter((e) => e.level === 'error')).toEqual([
      { level: 'error', msg: 'crm jobs dropped at shutdown', extra: { dropped: 2 } },
      { level: 'error', msg: 'crm job dropped at shutdown', extra: { emailHash: HASH.slice(0, 12), domain: 'acme.example' } },
      { level: 'error', msg: 'crm job dropped at shutdown', extra: { emailHash: 'c'.repeat(12), domain: 'acme.example' } },
    ]);
    expect(logs.text()).not.toContain(EMAIL);
  });

  it('captured logs never contain the email, the name or a Twenty response body', async () => {
    const h = baseHandlers();
    h['POST /rest/notes'] = () => ({ status: 422, body: { message: `bad note for ${EMAIL}` } });
    const { sync, logs } = setup(h);
    sync.enqueue(lead(), entry());
    await sync.drain(1_000);
    const text = logs.text();
    expect(text).toContain(HASH.slice(0, 12));
    expect(text).not.toContain(EMAIL);
    expect(text).not.toContain('jo.bloggs');
    expect(text).not.toContain('Bloggs');
    expect(text).not.toContain(HASH); // only the 12-hex prefix
  });
});

describe('Note summary', () => {
  it('contains scores, verdict, fix lines, idea titles, consent and the unverified notice', () => {
    const { title, markdown } = buildNote({ lead: lead({ marketingOptIn: true }), report: report(), buyerFit: bfResult(), ai: aiResult() });
    expect(title).toBe('Website audit: acme.example');
    expect(markdown).toContain('**Audited URL:** <https://acme.example/>');
    expect(markdown).toContain('2026-11-20');
    expect(markdown).toContain('62/100');
    expect(markdown).toContain('Clear offer, light on proof.');
    expect(markdown).toContain('**Security:** 71/100');
    expect(markdown).toContain('**Website health:** 64/100');
    expect(markdown).toContain('- Name a client on the homepage');
    expect(markdown).toContain('- No HSTS header.');
    expect(markdown).toContain('- Faster invoice processing (AI Automation) \\[site\\]');
    expect(markdown).toContain('Email not verified');
    expect(markdown).toContain('Marketing opt-in: yes (notice v3, 2026-11-20T10:00:00.000Z)');
    expect(markdown).toContain('\nSource: audit widget\n');
    expect(markdown).toContain(`Booking link shown: ${CTA.consultation.url}`);
    expect(markdown).not.toContain(EMAIL);
  });

  it('audited URL is an autolink; site-derived lines are markdown-escaped', () => {
    const r = report({
      url: 'https://acme.example/a b><img src=x>',
      security: { score: 71, checks: [{ id: 'sec-hsts', status: 'fail', detail: '[click](https://evil.example) **now** <b>' }] },
    });
    const { markdown } = buildNote({ lead: lead(), report: r, buyerFit: null, ai: null });
    expect(markdown).toContain('**Audited URL:** <https://acme.example/a%20b%3E%3Cimg%20src=x%3E>');
    expect(markdown).toContain('- \\[click\\]\\(https://evil.example\\) \\*\\*now\\*\\* \\<b\\>');
    expect(markdown).not.toContain('[click](');
  });

  it('"AI ideas: not run" when AI was off; measured fix lines; [Test] prefix', () => {
    const r = report({ aiStatus: 'unavailable', buyerFitStatus: 'unavailable' });
    const { title, markdown } = buildNote({ lead: lead({ test: true }), report: r, buyerFit: null, ai: null });
    expect(title).toBe('[Test] Website audit: acme.example');
    expect(markdown).toContain('**AI ideas:** not run');
    expect(markdown).toContain('**Buyer fit:** not run');
    expect(markdown).toContain('- Meta description missing.');
    expect(markdown).toContain('Marketing opt-in: no');
  });

  it('helpers: company domain rule and name split', () => {
    expect(companyDomainFor('jo@acme.example', 'acme.example')).toBe('acme.example');
    expect(companyDomainFor('jo@uk.acme.example', 'acme.example')).toBe('acme.example');
    expect(companyDomainFor('jo@acme.example', 'shop.acme.example')).toBe('shop.acme.example');
    expect(companyDomainFor('jo@gmail.com', 'gmail.com')).toBeNull();
    expect(companyDomainFor('jo@agency.example', 'client.example')).toBeNull();
    expect(companyDomainFor('jo@notacme.example', 'acme.example')).toBeNull();
    expect(splitName(undefined)).toEqual({ firstName: '', lastName: '' });
    expect(splitName(' Cher ')).toEqual({ firstName: 'Cher', lastName: '' });
  });
});

describe('twenty:check', () => {
  const run = (handlers: Record<string, Handler>) => {
    const tw = fakeTwenty(handlers);
    const client = createTwentyClient({ apiUrl: 'https://api.twenty.example', apiKey: 'secret-key', fetchImpl: tw.fetchImpl });
    return { ...tw, result: runTwentyCheck(client, 'https://api.twenty.example') };
  };

  const sel = (name: string, type: string, values: string[] = []) => ({ name, type, options: values.map((value) => ({ value, label: value })) });
  const oppFields = () => [
    sel('name', 'TEXT'),
    sel('stage', 'SELECT', ['NEW', 'SCREENING']),
    sel('pointOfContact', 'RELATION'),
    sel('company', 'RELATION'),
    sel('source', 'MULTI_SELECT', ['LINKEDIN', 'AUDIT']),
  ];
  const model = (opp = oppFields(), target = [sel('note', 'RELATION'), sel('targetOpportunity', 'MORPH_RELATION')]) => [
    { nameSingular: 'person', fields: [sel('name', 'FULL_NAME')] },
    { nameSingular: 'opportunity', fields: opp },
    { nameSingular: 'noteTarget', fields: target },
  ];
  const metaOk = (objects = model()) => ({ 'GET /rest/metadata/objects': () => ({ status: 200, body: { data: { objects } } }) });
  const peopleCompaniesOk = {
    'GET /rest/people': () => ({ status: 200, body: { data: { people: [] } } }),
    'GET /rest/companies': () => ({ status: 200, body: { data: { companies: [] } } }),
  };
  const WARN_CREATE = 'WARN not verified (read-only check): permission to create Opportunities: Settings → Developers → API → the key → role → Opportunities create.';
  const withOpp = (mutate: (f: ReturnType<typeof oppFields>) => ReturnType<typeof oppFields>) => run({ ...peopleCompaniesOk, ...metaOk(model(mutate(oppFields()))) });

  it('GETs only, OK with counts; no emails, record data or key in the output', async () => {
    const { calls, result } = run({
      ...metaOk(),
      'GET /rest/people': (c) =>
        c.query.get('filter')
          ? { status: 200, body: { data: { people: [] } } }
          : { status: 200, body: { data: { people: [{ id: ID(1), name: { firstName: 'Secret' }, emails: { primaryEmail: 'boss@client.example' }, companyId: null }] } } },
      'GET /rest/companies': () => ({ status: 200, body: { data: { companies: [{ id: ID(2), name: 'Hidden Co', domainName: { primaryLinkUrl: 'https://hidden.example' } }] } } }),
    });
    const { ok, lines } = await result;
    expect(ok).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET', 'GET', 'GET']);
    expect(calls[1]!.query.get('filter')).toContain(PROBE_EMAIL);
    expect(calls[2]!.query.get('filter')).toContain(PROBE_DOMAIN);
    expect(calls[3]).toMatchObject({ path: '/rest/metadata/objects', auth: 'Bearer secret-key', redirect: 'error' });
    expect(lines).toEqual([
      'OK list people: https://api.twenty.example accepted the key (1 record returned).',
      'OK find person by email (0 matches).',
      'OK find company by domain (0 matches).',
      'OK opportunity fields: name, stage, pointOfContact, company and source exist; stage has NEW; source has AUDIT.',
      'OK note targets: targetOpportunity exists.',
      WARN_CREATE,
    ]);
    const text = lines.join('\n');
    for (const leak of ['boss@client.example', 'Secret', 'Hidden Co', 'hidden.example', 'secret-key', ID(1), ID(2)]) expect(text).not.toContain(leak);
  });

  it('finds the objects wherever they are nested in the response', async () => {
    const { ok, lines } = await run({
      ...peopleCompaniesOk,
      'GET /rest/metadata/objects': () => ({ status: 200, body: [{ page: { items: model() } }] }),
    }).result;
    expect(ok).toBe(true);
    expect(lines.slice(3, 5).every((l) => l.startsWith('OK'))).toBe(true);
  });

  it.each([
    ['source missing', (f: ReturnType<typeof oppFields>) => f.filter((x) => x.name !== 'source'), 'FAILED opportunity field source: missing: check Settings → Data Model → Opportunities.'],
    ['company missing', (f: ReturnType<typeof oppFields>) => f.filter((x) => x.name !== 'company'), 'FAILED opportunity field company: missing: check Settings → Data Model → Opportunities.'],
    ['source is SELECT', (f: ReturnType<typeof oppFields>) => f.map((x) => (x.name === 'source' ? sel('source', 'SELECT', ['AUDIT']) : x)), 'FAILED opportunity field source: it is SELECT but the sync sends a list; it must be a Multi-select field.'],
    ['source lacks AUDIT', (f: ReturnType<typeof oppFields>) => f.map((x) => (x.name === 'source' ? sel('source', 'MULTI_SELECT', ['LINKEDIN']) : x)), 'FAILED opportunity field source: no option with API value AUDIT: add one in Settings → Data Model → Opportunities → source.'],
    ['stage lacks NEW', (f: ReturnType<typeof oppFields>) => f.map((x) => (x.name === 'stage' ? sel('stage', 'SELECT', ['SCREENING']) : x)), 'FAILED opportunity field stage: no option with API value NEW.'],
  ])('%s: named FAILED line, exit not ok', async (_n, mutate, line) => {
    const { ok, lines } = await withOpp(mutate).result;
    expect(ok).toBe(false);
    expect(lines[3]).toBe(line);
    expect(lines[4]).toBe('OK note targets: targetOpportunity exists.');
  });

  it('noteTarget without targetOpportunity is reported', async () => {
    const { ok, lines } = await run({ ...peopleCompaniesOk, ...metaOk(model(oppFields(), [sel('note', 'RELATION')])) }).result;
    expect(ok).toBe(false);
    expect(lines[3]).toMatch(/^OK opportunity fields/);
    expect(lines[4]).toBe('FAILED note targets: targetOpportunity is missing: check Settings → Data Model → Note targets.');
  });

  it('metadata 403: FAILED line with the role hint, not a crash', async () => {
    const { ok, lines } = await run({ ...peopleCompaniesOk, 'GET /rest/metadata/objects': () => ({ status: 403 }) }).result;
    expect(ok).toBe(false);
    expect(lines[3]).toMatch(/^FAILED read data model \(403\): .*role/);
    expect(lines.at(-1)).toBe(WARN_CREATE);
  });

  it('metadata 200 with an unexpected shape: both objects reported as not found', async () => {
    const { ok, lines } = await run({ ...peopleCompaniesOk, 'GET /rest/metadata/objects': () => ({ status: 200, body: { hello: 'world' } }) }).result;
    expect(ok).toBe(false);
    expect(lines[3]).toBe('FAILED opportunity fields: the Opportunity object was not found in the data model response.');
    expect(lines[4]).toBe('FAILED note targets: the NoteTarget object was not found in the data model response.');
  });

  it('warns when a Person record has no companyId key', async () => {
    const { result } = run({
      ...metaOk(),
      'GET /rest/people': () => ({ status: 200, body: { data: { people: [{ id: ID(1) }] } } }),
      'GET /rest/companies': () => ({ status: 200, body: { data: { companies: [] } } }),
    });
    const { ok, lines } = await result;
    expect(ok).toBe(true);
    expect(lines[1]).toMatch(/^WARN list people: the Person record has no companyId key/);
  });

  it('reports each failed call with its status and a hint', async () => {
    const { result } = run({
      ...metaOk(),
      'GET /rest/people': (c) => (c.query.get('filter') ? { status: 400 } : { status: 200, body: { data: { people: [] } } }),
      'GET /rest/companies': () => ({ status: 403 }),
    });
    const { ok, lines } = await result;
    expect(ok).toBe(false);
    expect(lines[0]).toBe('OK list people: https://api.twenty.example accepted the key (0 records returned).');
    expect(lines[1]).toMatch(/^FAILED find person by email \(400\): /);
    expect(lines[2]).toMatch(/^FAILED find company by domain \(403\): .*role/);
  });
});

describe('Note summary (Amendment 4)', () => {
  const aiWithIndustry = (): AiResult => {
    const ai = sampleAi();
    return {
      auditId: 'A'.repeat(22),
      aiStatus: 'ok',
      ai: {
        ...ai,
        industry: { id: 'accounting', label: 'Accounting', inferred: true },
        opportunities: [
          ...ai.opportunities,
          { ...ai.opportunities[0]!, title: 'Chasing client records', source: 'industry' },
        ],
      },
    };
  };

  it('adds industry, answers, source tags and the cost line', () => {
    const { markdown } = buildNote({
      lead: lead(),
      report: report(),
      buyerFit: null,
      ai: aiWithIndustry(),
      request: { url: 'acme.example', businessType: 'Bookkeeping firm', teamSize: '11-50', region: ['uk-ireland', 'europe'], tools: 'Xero, spreadsheets', timeSink: 'Receipts' },
      costUsd: 0.0421,
    });
    expect(markdown).toContain('**Industry:** Accounting (inferred)');
    expect(markdown).toContain('**Business type:** Bookkeeping firm');
    expect(markdown).toContain('**Team size:** 11-50');
    expect(markdown).toContain('**Does business in:** UK and Ireland, Europe');
    expect(markdown).toContain('**Tools:** Xero, spreadsheets');
    expect(markdown).toContain('**What they want off their plate:** Receipts');
    expect(markdown).toContain('- Faster invoice processing (AI Automation) \\[site\\]');
    expect(markdown).toContain('- Chasing client records (AI Automation) \\[industry\\]');
    expect(markdown).toContain('AI cost (est.): $0.04');
  });

  it("industry falls back to the visitor's choice (given); no cost line when unknown", () => {
    const { markdown } = buildNote({ lead: lead(), report: report(), buyerFit: null, ai: null, request: { url: 'x', industry: 'legal' }, costUsd: null });
    expect(markdown).toContain('**Industry:** Legal (given)');
    expect(markdown).not.toContain('AI cost');
    expect(markdown).not.toContain('**Tools:**');
    expect(markdown).not.toContain('**Does business in:**');
  });

  it('visitor answers are markdown-escaped and capped', () => {
    const { markdown } = buildNote({
      lead: lead(),
      report: report(),
      buyerFit: null,
      ai: null,
      request: { url: 'x', tools: '[x](https://evil.example) # heading', timeSink: `${'long '.repeat(80)}` },
    });
    expect(markdown).toContain('**Tools:** \\[x\\]\\(https://evil.example\\) \\# heading');
    expect(markdown).not.toContain('[x](');
    const sink = markdown.split('\n').find((l) => l.startsWith('**What they want off their plate:**'))!;
    expect(sink.length).toBeLessThanOrEqual(242);
  });

  it('sync passes the entry answers and settled cost into the note', async () => {
    const { sync, calls } = setup(baseHandlers());
    sync.enqueue(
      lead(),
      entry({
        ai: Promise.resolve(aiWithIndustry()),
        request: { url: 'acme.example', tools: 'Xero' },
        aiCost: Promise.resolve({ calls: 3, input: 1, output: 1, thinking: 0, cost_usd: 0.031 }),
      }),
    );
    await sync.drain(1_000);
    const note = calls.find((c) => c.method === 'POST' && c.path === '/rest/notes')!.body as Record<string, unknown>;
    const text = JSON.stringify(note);
    expect(text).toContain('**Tools:** Xero');
    expect(text).toContain('AI cost (est.): $0.03');
    expect(text).toContain('\\\\[industry\\\\]');
  });

  it('a cache hit omits the cost line (the cost was paid by the original run)', async () => {
    const { sync, calls } = setup(baseHandlers());
    sync.enqueue(
      lead(),
      entry({
        ai: Promise.resolve(aiWithIndustry()),
        aiCost: Promise.resolve({ calls: 3, input: 1, output: 1, thinking: 0, cost_usd: 0.031 }),
      }),
      { cacheHit: true },
    );
    await sync.drain(1_000);
    const note = calls.find((c) => c.method === 'POST' && c.path === '/rest/notes')!.body as Record<string, unknown>;
    const text = JSON.stringify(note);
    expect(text).toContain('**AI ideas**');
    expect(text).not.toContain('AI cost');
  });
});

describe('Agent blueprint note', () => {
  const blueprint: AdvancedBlueprint = {
    title: 'Faster *quotes*',
    summary: 'Drafts [link](x) replies.',
    nodes: [
      { kind: 'trigger', title: 'Enquiry arrives', detail: 'A form is filled in.', tools: ['Xero', 'shared inbox'] },
      { kind: 'agent', title: 'Draft', detail: 'The agent drafts.' },
      { kind: 'check', title: 'Check', detail: 'A person checks.' },
      { kind: 'outcome', title: 'Reply sent' },
    ],
    measureFirst: 'Time per quote.',
    risks: ['Misreads', 'Slow'],
    buildFirst: 'One quote type.',
  };
  const done: AdvancedAgentResult[] = [
    { agent: 'research', finding: 'Your site <i>says</i> quotes take days.', evidence: [{ quote: 'We reply within days', pageUrl: 'https://acme.example/contact', pageLabel: 'Contact' }] },
    { agent: 'process', finding: 'Mapped two steps.' },
    { agent: 'risk', finding: 'Added one approval.' },
  ];
  const block = () =>
    advancedNoteBlock({
      date: '2026-12-05',
      idea: 'Quote <b>replies</b>',
      qa: [{ question: 'How?', answer: 'By email' }, { question: 'Who?', answer: '' }],
      done,
      blueprint,
      costUsd: 0.05,
    });
  const patches = (calls: Call[]) => calls.filter((c) => c.method === 'PATCH' && c.path.startsWith('/rest/notes/'));

  it('appends to the audit Note after the audit job', async () => {
    const { sync, calls } = setup(baseHandlers());
    sync.enqueue(lead(), entry());
    sync.advancedBlueprint(HASH, 'acme.example', 'ADV BLOCK');
    expect(await sync.drain(1_000)).toBe(0);
    expect((patches(calls)[0]!.body as { bodyV2: { markdown: string } }).bodyV2.markdown).toBe('CRM body\n\nADV BLOCK');
  });

  it('with no Note it is skipped and logged', async () => {
    const { sync, calls, logs } = setup(baseHandlers());
    sync.advancedBlueprint(HASH, 'acme.example', 'ADV BLOCK');
    expect(await sync.drain(1_000)).toBe(0);
    expect(calls).toHaveLength(0);
    expect(logs.entries.find((e) => e.msg === 'crm advanced blueprint skipped')?.extra).toMatchObject({ status: 'no_note' });
  });

  it('escapes visitor and model markdown and labels everything', () => {
    const b = block();
    expect(b).toContain('**Agent blueprint** (2026-12-05)');
    expect(b).toContain('**Research agent:**');
    expect(b).toContain('- Quote (Contact): "We reply within days"');
    expect(b).toContain('1. [Starts when] Enquiry arrives: A form is filled in. (uses: Xero, shared inbox)');
    expect(b).toContain('2. [AI agent] Draft: The agent drafts.');
    expect(b).toContain('3. [Person approves] Check: A person checks.');
    expect(b).toContain('4. [Result] Reply sent');
    expect(b).toContain('**A:** (no answer)');
    expect(b).toContain(String.raw`Faster \*quotes\*`);
    expect(b).toContain(String.raw`\[link\]\(x\)`);
    expect(b).not.toContain('<b>');
    expect(b).not.toContain('<i>');
    expect(b).toContain('Advanced AI cost (est.): $0.05');
  });
});

describe('Note source line', () => {
  it('adds door and tags, escaping values; plain website lead keeps today\'s line', () => {
    const note = (over: Partial<CrmLead>) => buildNote({ lead: lead(over), report: report(), buyerFit: null, ai: null }).markdown;
    expect(note({})).toContain('\nSource: audit widget\n');
    expect(note({ door: 'ai', utmSource: 'li_post', utmMedium: 'social', utmContent: 'v1' })).toContain(
      '\nSource: audit widget · door: ai · utm_source: li\\_post · utm_medium: social · utm_content: v1\n',
    );
    expect(note({ utmMedium: 'email' })).toContain('\nSource: audit widget · utm_medium: email\n');
  });
});
