import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { AdvancedBlueprint, AdvancedQuestion, AdvancedRunResponse, AuditStartResponse } from '../../shared/types.js';
import { fixtureAdvanced } from '../../server/ai/advanced/run.js';
import type { AdvancedAi } from '../../server/ai/advanced/run.js';
import type { AdvancedRunInput } from '../../server/ai/types.js';
import { fixtureEngine } from '../../server/audit/aiEngine.js';
import { buildApp } from '../../server/app.js';
import type { AppDeps } from '../../server/app.js';
import type { CrmSync } from '../../server/crm/sync.js';
import type { MailMessage, Mailer } from '../../server/mail/types.js';
import { appConfig, appDeps, auditDeps, deferred, ORIGIN, siteRoutes } from './_appMock.js';

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

let emailN = 0;
const nextEmail = () => `adv${++emailN}@mail.example`;
let fetchCalls: string[] = [];

const build = (advanced: AdvancedAi | null, cfg: Parameters<typeof appConfig>[0] = {}, over: Partial<AppDeps> = {}) => {
  const { calls, ...audit } = auditDeps(siteRoutes('acme.example'), {
    ai: { ...fixtureEngine(), ...(advanced ? { advanced } : {}) },
  });
  fetchCalls = calls;
  return buildApp({ ...appDeps(), audit, ...over, config: appConfig({ rateLimitHourly: 100, rateLimitDaily: 1000, ...cfg }) });
};

const start = async (a: FastifyInstance, email = nextEmail()) => {
  const res = await a.inject({ method: 'POST', url: '/api/audit', headers: ORIGIN, payload: { url: 'acme.example', email } });
  expect(res.statusCode).toBe(200);
  const r = res.json<AuditStartResponse>();
  await a.inject({ method: 'GET', url: `/api/audit/${r.auditId}/ai`, headers: ORIGIN });
  return r;
};

const post = (a: FastifyInstance, path: 'questions' | 'run', payload: unknown, headers: Record<string, string> = ORIGIN) =>
  a.inject({ method: 'POST', url: `/api/advanced/${path}`, headers, payload: payload as object });

const ask = (a: FastifyInstance, session: string, extra: Record<string, unknown> = {}) => post(a, 'questions', { session, ideaIndex: 0, ...extra });
const answers = [{ choice: 1 }, { choice: null, text: 'a note' }];
const run = (a: FastifyInstance, session: string, agent: unknown, extra: Record<string, unknown> = {}) =>
  post(a, 'run', { session, agent, ...(agent === 0 ? { answers } : {}), ...extra });
const runAll = async (a: FastifyInstance, session: string) => [await run(a, session, 0), await run(a, session, 1), await run(a, session, 2)];

type AgentName = 'research' | 'process' | 'risk';

const stub = (failFirst: Partial<Record<AgentName, number>> = {}, gate?: Promise<void>) => {
  const n: Record<AgentName, number> = { research: 0, process: 0, risk: 0 };
  const seen: AdvancedRunInput[] = [];
  const base = fixtureAdvanced();
  const wrap =
    <A extends unknown[], R>(name: AgentName, fn: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      n[name]++;
      if (name === 'research') seen.push(args[0] as AdvancedRunInput);
      if (name === 'research' && gate) await gate;
      if (n[name] <= (failFirst[name] ?? 0)) throw new Error('boom');
      return fn(...args);
    };
  const ai: AdvancedAi = { ...base, research: wrap('research', base.research), process: wrap('process', base.process), risk: wrap('risk', base.risk) };
  return { ai, n, seen };
};

const withQuestions = (over: Partial<AdvancedAi>): AdvancedAi => ({ ...fixtureAdvanced(), ...over });

const logSink = () => {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(String(chunk));
      cb();
    },
  });
  return { logger: { level: 'debug', stream } as never, text: () => lines.join('') };
};

describe('Advanced routes', () => {
  it('happy path: three results then a blueprint, repeats are stored, questions are then used', async () => {
    const { ai, n } = stub();
    app = await build(ai);
    const { session } = await start(app);
    const q = await ask(app, session);
    expect(q.statusCode).toBe(200);
    expect(q.json<{ questions: AdvancedQuestion[] }>().questions).toHaveLength(2);
    expect((await ask(app, session)).json()).toEqual(q.json());
    const [r0, r1, r2] = await runAll(app, session);
    expect([r0!.statusCode, r1!.statusCode, r2!.statusCode]).toEqual([200, 200, 200]);
    expect(r0!.json<AdvancedRunResponse>().done.map((d) => d.agent)).toEqual(['research']);
    expect(r0!.json<AdvancedRunResponse>().blueprint).toBeUndefined();
    expect(r1!.json<AdvancedRunResponse>().done.map((d) => d.agent)).toEqual(['research', 'process']);
    const final = r2!.json<AdvancedRunResponse>();
    expect(final.done.map((d) => d.agent)).toEqual(['research', 'process', 'risk']);
    expect((final.blueprint as AdvancedBlueprint).nodes.filter((x) => x.kind === 'check').length).toBeGreaterThanOrEqual(1);
    expect(n).toEqual({ research: 1, process: 1, risk: 1 });
    expect((await run(app, session, 0)).json()).toEqual(r0!.json());
    expect((await run(app, session, 1)).json()).toEqual(r1!.json());
    expect((await run(app, session, 2)).json()).toEqual(r2!.json());
    expect((await run(app, session, 0, { answers: [] })).json()).toEqual(r0!.json());
    expect(n).toEqual({ research: 1, process: 1, risk: 1 });
    const again = await ask(app, session);
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'advanced_used' });
  });

  it('a repeat for another idea returns the stored questions with the stored idea, no new AI call', async () => {
    let calls = 0;
    app = await build(withQuestions({ questions: (...args) => (calls++, fixtureAdvanced().questions(...args)) }));
    const { session } = await start(app);
    const first = await ask(app, session);
    expect(first.json()).toMatchObject({ ideaIndex: 0 });
    const again = await ask(app, session, { ideaIndex: 1 });
    expect(again.json()).toEqual(first.json());
    expect(calls).toBe(1);
  });

  it('validates every input', async () => {
    app = await build(null);
    const { session } = await start(app);
    expect((await post(app, 'questions', { session, ideaIndex: 0 }, {})).statusCode).toBe(403);
    expect((await post(app, 'run', { session, agent: 0 }, {})).statusCode).toBe(403);
    expect((await post(app, 'questions', { session: 5, ideaIndex: 0 })).statusCode).toBe(400);
    expect((await post(app, 'run', { session: 5, agent: 0 })).statusCode).toBe(400);
    const gone = await post(app, 'questions', { session: 'A'.repeat(22), ideaIndex: 0 });
    expect(gone.statusCode).toBe(410);
    expect(gone.json()).toMatchObject({ code: 'session_expired' });
    expect((await post(app, 'run', { session: 'A'.repeat(22), agent: 0 })).statusCode).toBe(410);
    expect((await ask(app, session, { ideaIndex: 99 })).statusCode).toBe(400);
    expect((await ask(app, session, { ideaIndex: null })).statusCode).toBe(400);
    const early = await run(app, session, 0);
    expect(early.statusCode).toBe(409);
    expect(early.json()).toMatchObject({ code: 'not_ready' });
    expect((await app.inject({ method: 'GET', url: '/api/advanced/run' })).statusCode).toBe(405);
    expect((await ask(app, session, { ideaIndex: null, other: 'chasing invoices' })).statusCode).toBe(200);
    for (const agent of ['x', -1, 3, 1.5, null]) expect((await run(app, session, agent)).statusCode).toBe(400);
    const skipped = await run(app, session, 1);
    expect(skipped.statusCode).toBe(409);
    expect(skipped.json()).toMatchObject({ code: 'not_ready' });
    expect((await post(app, 'run', { session, agent: 0 })).statusCode).toBe(400);
    expect((await post(app, 'run', { session, agent: 0, answers: [{ choice: 0 }] })).statusCode).toBe(400);
    expect((await post(app, 'run', { session, agent: 0, answers: [{ choice: 9 }, { choice: null }] })).statusCode).toBe(400);
    expect((await post(app, 'run', { session, agent: 0, answers: [{ choice: 0 }, { choice: null, text: 'x'.repeat(201) }] })).statusCode).toBe(400);
  });

  it('daily cap returns 503 and a failed first call refunds its unit', async () => {
    app = await build(null, { dailyAdvancedRuns: 1 });
    const a = await start(app);
    expect((await ask(app, a.session)).statusCode).toBe(200);
    const b = await start(app);
    const full = await ask(app, b.session);
    expect(full.statusCode).toBe(503);
    expect(full.json()).toMatchObject({ code: 'advanced_full' });
    await app.close();

    let fail = true;
    app = await build(
      withQuestions({
        questions: async (...args) => {
          if (fail) {
            fail = false;
            throw new Error('boom');
          }
          return fixtureAdvanced().questions(...args);
        },
      }),
      { dailyAdvancedRuns: 1 },
    );
    const c = await start(app);
    expect((await ask(app, c.session)).statusCode).toBe(500);
    const d = await start(app);
    expect((await ask(app, d.session)).statusCode).toBe(200);
  });

  it('caps counted AI calls at five per report', async () => {
    const { ai, n } = stub({ research: 1, process: 1 });
    app = await build(ai);
    const { session } = await start(app);
    expect((await ask(app, session)).statusCode).toBe(200);
    expect((await run(app, session, 0)).statusCode).toBe(500);
    expect((await run(app, session, 0)).statusCode).toBe(200);
    expect((await run(app, session, 1)).statusCode).toBe(500);
    expect((await run(app, session, 1)).statusCode).toBe(200);
    const last = await run(app, session, 2);
    expect(last.statusCode).toBe(409);
    expect(last.json()).toMatchObject({ code: 'advanced_used' });
    expect(n.risk).toBe(0);
  });

  it('a busy request is never counted', async () => {
    const gate = deferred<void>();
    const { ai } = stub({ process: 1 }, gate.promise);
    app = await build(ai);
    const { session } = await start(app);
    expect((await ask(app, session)).statusCode).toBe(200);
    const p1 = run(app, session, 0);
    const p2 = run(app, session, 0);
    const first = await Promise.race([p1, p2]);
    expect(first.statusCode).toBe(503);
    expect(first.json()).toMatchObject({ code: 'busy' });
    gate.resolve();
    expect([(await p1).statusCode, (await p2).statusCode].sort()).toEqual([200, 503]);
    expect((await run(app, session, 1)).statusCode).toBe(500);
    expect((await run(app, session, 1)).statusCode).toBe(200);
    const final = await run(app, session, 2);
    expect(final.statusCode).toBe(200);
    expect(final.json<AdvancedRunResponse>().blueprint).toBeDefined();
  });

  it('is off with ADVANCED_AI=off: no feature flag, routes 404', async () => {
    app = await build(null, { advancedAi: 'off' });
    const r = await start(app);
    expect(r.features.advanced).toBe(false);
    expect((await ask(app, r.session)).statusCode).toBe(404);
    expect((await run(app, r.session, 0)).statusCode).toBe(404);
  });

  it('a double submit of the questions makes one AI call', async () => {
    const gate = deferred<AdvancedQuestion[]>();
    let calls = 0;
    app = await build(
      withQuestions({
        questions: () => {
          calls++;
          return gate.promise;
        },
      }),
    );
    const { session } = await start(app);
    const p1 = ask(app, session);
    const p2 = ask(app, session);
    const first = await Promise.race([p1, p2]);
    expect(first.statusCode).toBe(503);
    expect(first.json()).toMatchObject({ code: 'busy' });
    gate.resolve(await fixtureAdvanced().questions({} as never, {}));
    const codes = [(await p1).statusCode, (await p2).statusCode].sort();
    expect(codes).toEqual([200, 503]);
    expect(calls).toBe(1);
  });

  it('sends the CRM note once, only on the blueprint, and skips allow-listed leads', async () => {
    const crmCalls: [string, string, string][] = [];
    const crm: CrmSync = { enqueue: () => undefined, drain: async () => 0, shareLinked: () => undefined, advancedBlueprint: (h, d, m) => void crmCalls.push([h, d, m]) };
    app = await build(null, {}, { crm });
    const { session } = await start(app);
    await ask(app, session);
    await run(app, session, 0);
    await run(app, session, 1);
    expect(crmCalls).toHaveLength(0);
    await run(app, session, 2);
    await run(app, session, 2);
    expect(crmCalls).toHaveLength(1);
    expect(crmCalls[0]![1]).toBe('acme.example');
    expect(crmCalls[0]![2]).toContain('**Agent blueprint**');
    await app.close();

    crmCalls.length = 0;
    app = await build(null, {}, { crm });
    const staff = await start(app, 'staff@offshorly.com');
    await ask(app, staff.session);
    for (const r of await runAll(app, staff.session)) expect(r.statusCode).toBe(200);
    expect(crmCalls).toHaveLength(0);
  });

  it('sends one second sales alert on the blueprint, without the lead email', async () => {
    const sent: MailMessage[] = [];
    const mailer: Mailer = {
      name: 'resend',
      send: async (m) => {
        sent.push(m);
        return { ok: true };
      },
    };
    const settle = () => new Promise((r) => setTimeout(r, 60));
    app = await build(null, { salesAlertTo: 'sales@offshorly.com' }, { mailer, salesAlertWaitMs: 20 });
    const email = nextEmail();
    const { session } = await start(app, email);
    await ask(app, session);
    await run(app, session, 0);
    await run(app, session, 1);
    await settle();
    expect(sent.filter((m) => m.subject.includes('Agent blueprint'))).toHaveLength(0);
    await run(app, session, 2);
    await run(app, session, 2);
    await settle();
    const alerts = sent.filter((m) => m.subject.includes('Agent blueprint: acme.example'));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.text).not.toContain(email);
    expect(alerts[0]!.html).not.toContain(email);
    expect(alerts[0]!.text).toContain('first sales alert for acme.example');
  });

  it('strips email addresses from the idea and from note text before the AI sees them', async () => {
    const seen: string[] = [];
    const { ai, seen: inputs } = stub();
    app = await build({
      ...ai,
      questions: async (input) => {
        seen.push(JSON.stringify(input));
        return fixtureAdvanced().questions(input, {});
      },
    });
    const { session } = await start(app);
    expect((await ask(app, session, { ideaIndex: null, other: 'chasing x@y.co invoices' })).statusCode).toBe(200);
    expect(seen[0]).toContain('[email removed]');
    expect(seen[0]).not.toContain('@');
    const body = { session, agent: 0, answers: [{ choice: 0 }, { choice: null, text: 'mail me at n@z.co please' }] };
    expect((await post(app, 'run', body)).statusCode).toBe(200);
    const qa = JSON.stringify(inputs[0]!.qa);
    expect(qa).toContain('[email removed]');
    expect(qa).not.toContain('@');
  });

  it('research reads the stored page text and the run makes no new fetches', async () => {
    const { ai, seen } = stub();
    app = await build(ai);
    const { session } = await start(app);
    await ask(app, session);
    const before = fetchCalls.length;
    for (const r of await runAll(app, session)) expect(r.statusCode).toBe(200);
    expect(seen[0]!.pages.map((p) => p.label)).toEqual(['Home', 'Services', 'About']);
    expect(seen[0]!.pages[0]!.text.length).toBeGreaterThan(0);
    expect(fetchCalls.length).toBe(before);
  });

  it('logs carry ids and counts only: no idea, note, token or email', async () => {
    const sink = logSink();
    const email = nextEmail();
    app = await build(null, {}, { logger: sink.logger });
    const { session } = await start(app, email);
    expect((await ask(app, session, { ideaIndex: null, other: 'chasing zebra invoices' })).statusCode).toBe(200);
    const body = { session, agent: 0, answers: [{ choice: 0 }, { choice: null, text: 'a quokka note' }] };
    expect((await post(app, 'run', body)).statusCode).toBe(200);
    expect((await run(app, session, 1)).statusCode).toBe(200);
    expect((await run(app, session, 2)).statusCode).toBe(200);
    const text = sink.text();
    expect(text).toContain('advanced_agent');
    expect(text).toContain('ai_advanced_cost');
    for (const secret of ['zebra', 'quokka', session, email]) expect(text).not.toContain(secret);
  });
});
