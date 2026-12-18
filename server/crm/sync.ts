// Fire-and-forget CRM sync (Amendment 3 §4). The route calls `enqueue` and moves on: nothing
// here is awaited by a request, and nothing here can change a response.
//
// In-memory queue, concurrency 1 (two jobs for one email can't race into duplicate People),
// bounded at 500 (oldest dropped). Each Twenty step is retried on 429, 5xx or a network
// failure after 2 s, 10 s and 60 s; any other 4xx is not retried. Jobs are lost on restart:
// `drain` waits a few seconds on shutdown and reports how many were dropped.
//
// Logs: {emailHash: <12 hex>, domain, step, status}. Never the email, never a Twenty body.
import type { AiResult, BuyerFitResult } from '../../shared/types.js';
import type { AiCostSummary } from '../ai/pricing.js';
import { SESSION_MAX_ENTRIES } from '../http/sessions.js';
import { canonicalEmail, emailDomain, logHash, validEmail } from '../lead/email.js';
import { isFreemailDomain } from '../lead/freemail.js';
import type { AuditEntry } from '../routes/audit.js';
import { autolink, buildNote } from './summary.js';
import type { CrmLead } from './summary.js';
import { TwentyError } from './twenty.js';
import type { TwentyClient, TwentyPerson } from './twenty.js';

export type { CrmLead } from './summary.js';

export interface CrmSync {
  /** `cacheHit`: the entry came from the audit cache, so its AI cost was paid by an earlier run. */
  enqueue(lead: CrmLead, entry: AuditEntry, opts?: { cacheHit?: boolean }): void;
  shareLinked(emailHash: string, domain: string, url: string): void;
  advancedBlueprint(emailHash: string, domain: string, markdown: string): void;
  /** Waits up to `ms` for queued jobs; resolves with the number left undone. */
  drain(ms: number): Promise<number>;
}

export type CrmLog = (level: 'info' | 'warn' | 'error', msg: string, extra: Record<string, unknown>) => void;

export interface CrmSyncOptions {
  client: TwentyClient;
  log: CrmLog;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Cap on waiting for the AI results before building the Note. */
  resultWaitMs?: number;
  retryDelaysMs?: readonly number[];
  maxQueue?: number;
  dedupeTtlMs?: number;
}

export const CRM_RESULT_WAIT_MS = 100_000;
export const CRM_RETRY_DELAYS_MS = [2_000, 10_000, 60_000] as const;
export const CRM_MAX_QUEUE = 500;
export const CRM_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000;
const DEDUPE_MAX = 10_000;

/** The audited domain when the email domain is the same organisation (equal, or one a
 *  subdomain of the other) and the email isn't free-mail, else null. `run` attaches the Person
 *  to the site's Company on a non-null result, and also for free-mail emails. */
export const companyDomainFor = (email: string, auditedDomain: string): string | null => {
  const e = emailDomain(email).replace(/^www\./, '');
  const a = auditedDomain.toLowerCase().replace(/^www\./, '');
  if (!e || !a || isFreemailDomain(e)) return null;
  if (e === a || e.endsWith(`.${a}`) || a.endsWith(`.${e}`)) return a;
  return null;
};

/** "Jo Anne Smith" → {firstName: "Jo", lastName: "Anne Smith"}. */
export const splitName = (name: string | undefined): { firstName: string; lastName: string } => {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return { firstName: parts[0] ?? '', lastName: parts.slice(1).join(' ') };
};

const retryable = (e: unknown): boolean =>
  e instanceof TwentyError && (e.status === null || e.status === 429 || e.status >= 500);

export const wait = <T>(p: Promise<T> | null, ms: number): Promise<T | null> => {
  if (!p) return Promise.resolve(null);
  let timer: NodeJS.Timeout | undefined;
  const t = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([p.catch(() => null), t]).finally(() => clearTimeout(timer));
};

type Job =
  | { kind: 'audit'; lead: CrmLead; entry: AuditEntry; cacheHit: boolean }
  | { kind: 'share'; emailHash: string; domain: string; url: string }
  | { kind: 'advanced'; emailHash: string; domain: string; markdown: string };

const jobMeta = (job: Job) =>
  job.kind === 'audit' ? { emailHash: job.lead.emailHash, domain: job.entry.report.domain } : { emailHash: job.emailHash, domain: job.domain };

const isSharedLine = (line: string) => line.startsWith('**Shared report:') || line.startsWith(String.raw`\*\*Shared report:`);

class StepFailed extends Error {
  constructor(
    readonly step: string,
    readonly status: string | number,
  ) {
    super(step);
  }
}

export const createCrmSync = (opts: CrmSyncOptions): CrmSync => {
  const { client, log } = opts;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref?.()));
  const delays = opts.retryDelaysMs ?? CRM_RETRY_DELAYS_MS;
  const maxQueue = opts.maxQueue ?? CRM_MAX_QUEUE;
  const dedupeTtl = opts.dedupeTtlMs ?? CRM_DEDUPE_TTL_MS;
  const resultWait = opts.resultWaitMs ?? CRM_RESULT_WAIT_MS;

  const queue: Job[] = [];
  const seen = new Map<string, number>();
  const notes = new Map<string, string>();
  let running = false;
  let inFlight: Job | null = null;
  let idle: (() => void)[] = [];

  const sameMailbox = async (email: string): Promise<TwentyPerson | null> => {
    const at = email.lastIndexOf('@');
    const base = email.slice(0, at).split('+')[0];
    if (at < 0 || !base) return null;
    const want = canonicalEmail(email);
    const exact = `${base}${email.slice(at)}`;
    // ponytail: a failed tag-variant lookup is swallowed, so a new Person is created
    try {
      return (
        (exact !== email ? await client.findPersonByEmail(exact) : null) ??
        (await client.findPersonByEmailLike(`${base}+%${email.slice(at)}`, (p) => validEmail(p) !== null && canonicalEmail(p) === want))
      );
    } catch {
      return null;
    }
  };

  const step = async <T>(name: string, meta: Record<string, unknown>, fn: () => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        const status = e instanceof TwentyError ? (e.status ?? 'network') : 'error';
        const delay = delays[attempt];
        if (retryable(e) && delay !== undefined) {
          log('warn', 'crm retry', { ...meta, step: name, status, attempt: attempt + 1 });
          await sleep(delay);
          continue;
        }
        log('warn', 'crm step failed', { ...meta, step: name, status });
        throw new StepFailed(name, status);
      }
    }
  };

  const runShare = async (job: Extract<Job, { kind: 'share' }>): Promise<void> => {
    const meta = { emailHash: logHash(job.emailHash), domain: job.domain };
    const noteId = notes.get(`${job.emailHash}|${job.domain}`);
    if (!noteId) {
      log('info', 'crm share link skipped', { ...meta, step: 'share', status: 'no_note' });
      return;
    }
    const current = await step('note read', meta, () => client.getNoteMarkdown(noteId));
    if (current === null) {
      log('info', 'crm share link skipped', { ...meta, step: 'share', status: 'no_markdown' });
      return;
    }
    const body = current.split('\n').filter((l) => !isSharedLine(l)).join('\n').trimEnd();
    await step('note share link', meta, () => client.updateNote(noteId, `${body}\n\n**Shared report:** ${autolink(job.url)}`));
  };

  const runAdvanced = async (job: Extract<Job, { kind: 'advanced' }>): Promise<void> => {
    const meta = { emailHash: logHash(job.emailHash), domain: job.domain };
    const noteId = notes.get(`${job.emailHash}|${job.domain}`);
    if (!noteId) {
      log('info', 'crm advanced blueprint skipped', { ...meta, step: 'advanced', status: 'no_note' });
      return;
    }
    const current = await step('note read', meta, () => client.getNoteMarkdown(noteId));
    if (current === null) {
      log('info', 'crm advanced blueprint skipped', { ...meta, step: 'advanced', status: 'no_markdown' });
      return;
    }
    await step('note advanced', meta, () => client.updateNote(noteId, `${current.trimEnd()}\n\n${job.markdown}`));
  };

  const syncOpportunity = async (meta: Record<string, unknown>, name: string, personId: string, companyId: string | undefined): Promise<string | undefined> => {
    try {
      return await step('opportunity', meta, async () =>
        (await client.findOpportunityByName(name)) ??
        (await client.createOpportunity({ name, pointOfContactId: personId, ...(companyId ? { companyId } : {}) })),
      );
    } catch (e) {
      if (!(e instanceof StepFailed)) throw e;
      return undefined;
    }
  };

  const run = async ({ lead, entry, cacheHit }: Extract<Job, { kind: 'audit' }>): Promise<void> => {
    const report = entry.report;
    const meta = { emailHash: logHash(lead.emailHash), domain: report.domain };
    const siteDomain = report.domain.toLowerCase().replace(/^www\./, '');
    const companyDomain = isFreemailDomain(siteDomain) ? null : siteDomain;
    const linkCompany = isFreemailDomain(emailDomain(lead.email)) || companyDomainFor(lead.email, report.domain) !== null;
    let companyId: string | undefined;
    if (companyDomain) {
      // A failed company step (find or create) is already logged by `step`; carry on without
      // the Company so the Person and Note still land.
      try {
        companyId = await step('company', meta, async () => {
          const found = await client.findCompanyByDomain(companyDomain);
          return found ?? (await client.createCompany({ name: companyDomain, domain: companyDomain }));
        });
      } catch (e) {
        if (!(e instanceof StepFailed)) throw e;
      }
    }

    const personId = await step('person', meta, async () => {
      const found = (await client.findPersonByEmail(lead.email)) ?? (await sameMailbox(lead.email));
      const personCompanyId = linkCompany ? companyId : undefined;
      if (!found) {
        return client.createPerson({ ...splitName(lead.name), email: lead.email, ...(personCompanyId ? { companyId: personCompanyId } : {}) });
      }
      // Existing Person: fill blanks only, never overwrite.
      const patch: { firstName?: string; lastName?: string; companyId?: string } = {};
      if (!found.hasName && lead.name) Object.assign(patch, splitName(lead.name));
      if (!found.companyId && personCompanyId) patch.companyId = personCompanyId;
      if (Object.keys(patch).length) await client.updatePerson(found.id, patch);
      return found.id;
    });

    const opportunityId = lead.test ? undefined : await syncOpportunity(meta, `${report.domain}: website audit`, personId, companyId);

    const [buyerFit, ai, cost] = await Promise.all([
      wait<BuyerFitResult>(entry.buyerFit, resultWait),
      wait<AiResult>(entry.ai, resultWait),
      // A cache hit cost nothing new: no cost line rather than the original run's cost.
      wait<AiCostSummary>(cacheHit ? null : (entry.aiCost ?? null), resultWait),
    ]);
    const note = buildNote({
      lead,
      report,
      buyerFit,
      ai,
      ...(entry.request ? { request: entry.request } : {}),
      costUsd: cost?.cost_usd ?? null,
    });

    const noteId = await step('note', meta, () => client.createNote({ title: note.title, markdown: note.markdown }));
    const nk = `${lead.emailHash}|${report.domain}`;
    notes.delete(nk);
    notes.set(nk, noteId);
    if (notes.size > SESSION_MAX_ENTRIES) notes.delete(notes.keys().next().value as string);
    // Separate steps: a retried link never creates a second Note or a duplicate target.
    await step('note link person', meta, () => client.linkNote(noteId, { personId }));
    if (companyId) {
      const cid = companyId;
      await step('note link company', meta, () => client.linkNote(noteId, { companyId: cid }));
    }
    if (opportunityId) {
      const oid = opportunityId;
      await step('note link opportunity', meta, () => client.linkNote(noteId, { opportunityId: oid }));
    }
    log('info', 'crm synced', { ...meta, step: 'done', status: 'ok', company: !!companyId, opportunity: !!opportunityId });
  };

  const runJob = (job: Job): Promise<void> => {
    if (job.kind === 'audit') return run(job);
    if (job.kind === 'share') return runShare(job);
    return runAdvanced(job);
  };

  const failJob = (job: Job, e: unknown): void => {
    const m = jobMeta(job);
    let step = 'job';
    let status: string | number = 'error';
    if (e instanceof StepFailed) {
      step = e.step;
      status = e.status;
    } else if (e instanceof Error) {
      status = e.name;
    }
    log('error', 'crm job failed', { emailHash: logHash(m.emailHash), domain: m.domain, error: step, step, status });
    // Once the Note exists a retry would create a second one, so keep the dedupe key after a link step.
    const noteExists = e instanceof StepFailed && e.step.startsWith('note link');
    if (job.kind === 'audit' && !noteExists) seen.delete(`${job.lead.emailHash}|${job.entry.report.domain}`);
  };

  const pump = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      for (let job = queue.shift(); job; job = queue.shift()) {
        inFlight = job;
        try {
          await runJob(job);
        } catch (e) {
          failJob(job, e);
        }
      }
    } finally {
      running = false;
      inFlight = null;
      const waiters = idle;
      idle = [];
      for (const w of waiters) w();
    }
  };

  const push = (job: Job): void => {
    queue.push(job);
    if (queue.length > maxQueue) {
      const m = jobMeta(queue.shift()!);
      log('warn', 'crm queue full, dropped oldest', { emailHash: logHash(m.emailHash), domain: m.domain, step: 'queue', status: 'dropped' });
    }
    void pump();
  };

  return {
    enqueue(lead, entry, opts) {
      const t = now();
      const k = `${lead.emailHash}|${entry.report.domain}`;
      const until = seen.get(k);
      if (until !== undefined && until > t) return;
      seen.delete(k);
      seen.set(k, t + dedupeTtl);
      if (seen.size > DEDUPE_MAX) {
        for (const [key, exp] of seen) if (exp <= t || seen.size > DEDUPE_MAX) seen.delete(key);
      }
      push({ kind: 'audit', lead, entry, cacheHit: opts?.cacheHit === true });
    },

    shareLinked(emailHash, domain, url) {
      push({ kind: 'share', emailHash, domain, url });
    },

    advancedBlueprint(emailHash, domain, markdown) {
      push({ kind: 'advanced', emailHash, domain, markdown });
    },

    async drain(ms) {
      if (!running && !queue.length) return 0;
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        new Promise<void>((r) => idle.push(r)),
        new Promise<void>((r) => {
          timer = setTimeout(r, ms);
        }),
      ]);
      clearTimeout(timer);
      const left = [...(running && inFlight ? [inFlight] : []), ...queue];
      if (left.length) {
        log('error', 'crm jobs dropped at shutdown', { dropped: left.length });
        for (const job of left) {
          const m = jobMeta(job);
          log('error', 'crm job dropped at shutdown', { emailHash: logHash(m.emailHash), domain: m.domain });
        }
      }
      return queue.length + (running ? 1 : 0);
    },
  };
};
