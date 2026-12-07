import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { OTHER_INDUSTRY_FALLBACK_LABEL } from '../../shared/industries.js';
import { ADVANCED_AGENTS, ADVANCED_LIMITS } from '../../shared/types.js';
import type {
  AdvancedAgentResult,
  AdvancedAnswer,
  AdvancedBlueprint,
  AdvancedQuestion,
  AdvancedQuestionsResponse,
  AdvancedRunResponse,
  AiSection,
  AuditReport,
} from '../../shared/types.js';
import type { AdvancedAi } from '../ai/advanced/run.js';
import { assembleBlueprint } from '../ai/advanced/validate.js';
import type { ProcessOut, ResearchOut } from '../ai/advanced/validate.js';
import { createUsageTally } from '../ai/pricing.js';
import type { UsageTally } from '../ai/pricing.js';
import type { AdvancedInput, AdvancedQa, AdvancedRunInput } from '../ai/types.js';
import { optFreeText } from '../audit/runAudit.js';
import { advancedNoteBlock } from '../crm/summary.js';
import type { CrmSync } from '../crm/sync.js';
import type { DailyCounter, Semaphore, SlidingWindowLimiter } from '../http/limits.js';
import { sendError } from '../http/security.js';
import type { AuditSession, SessionStore } from '../http/sessions.js';
import type { SalesAlert } from '../mail/salesAlert.js';
import { reportWithSettled } from './audit.js';
import { SESSION_EXPIRED_MESSAGE, sessionHash } from './feedback.js';

export const ADVANCED_MAX_CALLS = 5;

export interface AdvancedState {
  calls: number;
  cost: UsageTally;
  ideaIndex?: number | null;
  other?: string;
  questions?: AdvancedQuestion[];
  qa?: AdvancedQa[];
  research?: ResearchOut;
  process?: ProcessOut;
  done: AdvancedAgentResult[];
  blueprint?: AdvancedBlueprint;
}

export interface AdvancedRouteDeps {
  sessions: SessionStore;
  ai: AdvancedAi;
  limiter: SlidingWindowLimiter;
  daily: DailyCounter;
  aiSlots: Semaphore;
  ipKey: (req: FastifyRequest) => string;
  checkOrigin: (req: FastifyRequest) => boolean;
  crm: CrmSync | null;
  salesAlert: SalesAlert | null;
  crmSyncAllowlisted: boolean;
  now: () => number;
}

const bad = (reply: FastifyReply) => sendError(reply, 400, { code: 'bad_request', error: 'Bad request.' });
const used = (reply: FastifyReply) => sendError(reply, 409, { code: 'advanced_used', error: 'This blueprint is already done or out of tries.' });
const notReady = (reply: FastifyReply, error: string) => sendError(reply, 409, { code: 'not_ready', error });
const busy = (reply: FastifyReply) => sendError(reply, 503, { code: 'busy', error: 'We are busy right now. Please try again in a minute.' });
const failed = (reply: FastifyReply) => sendError(reply, 500, { code: 'server_error', error: 'Something went wrong.' });

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

const parseAnswers = (raw: unknown, questions: AdvancedQuestion[]): AdvancedAnswer[] | null => {
  if (!Array.isArray(raw) || raw.length !== questions.length) return null;
  const answers: AdvancedAnswer[] = [];
  for (const [i, a] of (raw as unknown[]).entries()) {
    if (!isRecord(a)) return null;
    const choice = a.choice;
    if (choice !== null && (typeof choice !== 'number' || !Number.isInteger(choice) || choice < 0 || choice >= questions[i]!.choices.length)) return null;
    const text = optFreeText(a.text, ADVANCED_LIMITS.answer, 'text');
    if (!text.ok) return null;
    answers.push({ choice, ...(text.value ? { text: text.value } : {}) });
  }
  return answers;
};

const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isAgent = (v: unknown): v is number => isIndex(v) && v < ADVANCED_AGENTS.length;
const errName = (e: unknown) => (e instanceof Error ? e.name : 'error');

const parseQuestionsBody = (body: Record<string, unknown>): { ideaIndex: number | null; other: string | undefined } | null => {
  const ideaIndex = body.ideaIndex;
  if (ideaIndex !== null && !isIndex(ideaIndex)) return null;
  const other = optFreeText(body.other, ADVANCED_LIMITS.other, 'other');
  if (!other.ok || (ideaIndex === null && !other.value)) return null;
  return { ideaIndex, other: other.value };
};

const qaFor = (questions: AdvancedQuestion[], answers: AdvancedAnswer[]): AdvancedQa[] =>
  questions.map((q, i) => {
    const a = answers[i]!;
    return { question: q.text, picked: a.choice === null ? null : (q.choices[a.choice] ?? null), ...(a.text ? { text: a.text } : {}) };
  });

const runResponse = (st: AdvancedState, count: number): AdvancedRunResponse => ({
  done: st.done.slice(0, count),
  ...(st.blueprint && count === ADVANCED_AGENTS.length ? { blueprint: st.blueprint } : {}),
});

const questionsResponse = (questions: AdvancedQuestion[], st: AdvancedState): AdvancedQuestionsResponse => ({
  questions,
  ideaIndex: st.ideaIndex ?? null,
  ...(st.other ? { other: st.other } : {}),
});

export const registerAdvancedRoutes = (app: FastifyInstance, deps: AdvancedRouteDeps): void => {
  const running = new WeakSet<AuditSession>();

  const sessionFor = (req: FastifyRequest, reply: FastifyReply): AuditSession | null => {
    if (!deps.checkOrigin(req)) {
      sendError(reply, 403, { code: 'forbidden', error: 'Forbidden.' });
      return null;
    }
    const limit = deps.limiter.hit(deps.ipKey(req));
    if (!limit.ok) {
      sendError(reply, 429, { code: 'rate_limited', error: 'Too many requests. Please try again later.', retryAfterSec: limit.retryAfterSec });
      return null;
    }
    const token = isRecord(req.body) ? req.body.session : undefined;
    if (typeof token !== 'string') {
      bad(reply);
      return null;
    }
    const session = deps.sessions.get(token);
    if (!session) {
      sendError(reply, 410, { code: 'session_expired', error: SESSION_EXPIRED_MESSAGE });
      return null;
    }
    return session;
  };

  const ideasOf = (session: AuditSession): { report: AuditReport; ai: AiSection } | null => {
    const report = reportWithSettled(session.entry);
    const ai = (report.aiStatus === 'ok' || report.aiStatus === 'fixture') && report.ai ? report.ai : null;
    return ai?.opportunities.length ? { report, ai } : null;
  };

  const inputFor = (session: AuditSession, report: AuditReport, ai: AiSection, st: AdvancedState): AdvancedInput => {
    const request = session.entry.request;
    const idx = st.ideaIndex;
    const chosen = typeof idx === 'number' ? ai.opportunities[idx] : undefined;
    const industry = ai.industry?.label;
    return {
      summary: ai.business.summary,
      customers: ai.business.customers,
      ...(industry && industry !== OTHER_INDUSTRY_FALLBACK_LABEL ? { industry } : {}),
      ...(request?.teamSize ? { teamSize: request.teamSize } : {}),
      ...(request?.region ? { region: request.region } : {}),
      ...(request?.tools ? { tools: request.tools } : {}),
      idea: chosen
        ? { title: chosen.title, process: chosen.process, aiApproach: chosen.aiApproach, measureFirst: chosen.measureFirst }
        : { other: st.other ?? '' },
      ideaQuotes: chosen ? chosen.basis.flatMap((b) => (b.kind === 'quote' ? [b.quote] : [])) : [],
      otherIdeas: ai.opportunities.filter((o) => o !== chosen).map((o) => o.title),
      stackNames: report.stack.map((t) => t.name),
    };
  };

  const ideaText = (input: AdvancedInput): string => ('other' in input.idea ? input.idea.other : input.idea.title);

  const notify = (req: FastifyRequest, token: string, s: AuditSession, report: AuditReport, idea: string, st: AdvancedState, blueprint: AdvancedBlueprint): void => {
    if (s.allowlisted && !deps.crmSyncAllowlisted) return;
    const auditId = report.auditId;
    const qa = (st.qa ?? []).map((q) => ({ question: q.question, answer: [q.picked, q.text].filter(Boolean).join(' - ') }));
    try {
      deps.crm?.advancedBlueprint(
        s.emailKey,
        report.domain,
        advancedNoteBlock({
          date: new Date(deps.now()).toISOString().slice(0, 10),
          idea,
          qa,
          done: st.done,
          blueprint,
          costUsd: st.cost.summary().cost_usd,
        }),
      );
    } catch (e) {
      req.log.warn({ auditId, error: errName(e) }, 'crm advanced blueprint failed');
    }
    try {
      deps.salesAlert?.advanced({
        test: s.allowlisted,
        optIn: s.marketingOptIn,
        domain: report.domain,
        url: report.url,
        auditId,
        emailHash: s.emailKey,
        key: sessionHash(token),
        idea,
        qa,
        done: st.done,
        blueprint,
      });
    } catch (e) {
      req.log.warn({ auditId, error: errName(e) }, 'sales alert advanced failed');
    }
  };

  const askQuestions = async (
    s: AuditSession,
    ideas: { report: AuditReport; ai: AiSection },
    st: AdvancedState,
    ideaIndex: number | null,
    other: string | undefined,
  ): Promise<AdvancedQuestion[]> => {
    const attempt = { ...st, ideaIndex, ...(ideaIndex === null && other ? { other } : {}) };
    const questions = await deps.ai.questions(inputFor(s, ideas.report, ideas.ai, attempt), { auditId: ideas.report.auditId, domain: ideas.report.domain }, st.cost.add);
    st.questions = questions;
    st.ideaIndex = ideaIndex;
    if (attempt.other) st.other = attempt.other;
    return questions;
  };

  const runAgentStep = async (id: (typeof ADVANCED_AGENTS)[number], input: AdvancedRunInput, st: AdvancedState, meta: { auditId: string; domain: string }): Promise<AdvancedBlueprint | null> => {
    if (id === 'research') {
      st.research = await deps.ai.research(input, meta, st.cost.add);
      const { finding, evidence } = st.research;
      st.done = [...st.done, { agent: id, finding, ...(evidence.length ? { evidence } : {}) }];
      return null;
    }
    if (id === 'process') {
      st.process = await deps.ai.process(input, st.research!, meta, st.cost.add);
      st.done = [...st.done, { agent: id, finding: st.process.finding }];
      return null;
    }
    const risk = await deps.ai.risk(input, st.research!, st.process!, meta, st.cost.add);
    const blueprint = assembleBlueprint(st.process!, risk);
    st.blueprint = blueprint;
    st.done = [...st.done, { agent: id, finding: risk.finding }];
    return blueprint;
  };

  app.post('/api/advanced/questions', async (req, reply) => {
    const s = sessionFor(req, reply);
    if (!s) return reply;
    const parsed = parseQuestionsBody(req.body as Record<string, unknown>);
    if (!parsed) return bad(reply);
    const { ideaIndex, other } = parsed;
    const ideas = ideasOf(s);
    if (!ideas) return sendError(reply, 409, { code: 'not_ready', error: 'The AI ideas are not ready yet.' });
    if (ideaIndex !== null && !ideas.ai.opportunities[ideaIndex]) return bad(reply);

    const st = (s.advanced ??= { calls: 0, cost: createUsageTally(), done: [] });
    if (st.blueprint) return used(reply);
    if (st.questions) return reply.send(questionsResponse(st.questions, st));
    if (running.has(s)) return busy(reply);
    if (st.calls >= ADVANCED_MAX_CALLS) return used(reply);
    if (!deps.daily.tryTake()) return sendError(reply, 503, { code: 'advanced_full', error: 'Today’s agent blueprints are used up.' });
    const release = deps.aiSlots.tryAcquire();
    if (!release) {
      deps.daily.refund();
      return busy(reply);
    }
    running.add(s);
    st.calls++;
    const auditId = ideas.report.auditId;
    try {
      const questions = await askQuestions(s, ideas, st, ideaIndex, other);
      req.log.info({ auditId, calls: st.calls }, 'advanced_questions');
      return reply.send(questionsResponse(questions, st));
    } catch (e) {
      deps.daily.refund();
      req.log.warn({ auditId, error: errName(e) }, 'advanced_questions failed');
      return failed(reply);
    } finally {
      release();
      running.delete(s);
    }
  });

  app.post('/api/advanced/run', async (req, reply) => {
    const s = sessionFor(req, reply);
    if (!s) return reply;
    const body = req.body as Record<string, unknown>;
    const { agent } = body;
    if (!isAgent(agent)) return bad(reply);
    const st = s.advanced;
    const questions = st?.questions;
    if (!st || !questions) return notReady(reply, 'Ask for the questions first.');
    if (agent < st.done.length) return reply.send(runResponse(st, agent + 1));
    if (agent > st.done.length) return notReady(reply, 'The earlier agents have not run yet.');

    let answers: AdvancedAnswer[] | null = null;
    if (agent === 0) {
      answers = parseAnswers(body.answers, questions);
      if (!answers) return bad(reply);
    }
    const ideas = ideasOf(s);
    if (!ideas) return notReady(reply, 'The AI ideas are not ready yet.');
    if (running.has(s)) return busy(reply);
    if (st.calls >= ADVANCED_MAX_CALLS) return used(reply);
    const release = deps.aiSlots.tryAcquire();
    if (!release) return busy(reply);
    running.add(s);
    st.calls++;
    const { report } = ideas;
    const auditId = report.auditId;
    const meta = { auditId, domain: report.domain };
    try {
      if (answers) st.qa = qaFor(questions, answers);
      const input: AdvancedRunInput = { ...inputFor(s, report, ideas.ai, st), qa: st.qa ?? [], pages: s.entry.pages ?? [] };
      const id = ADVANCED_AGENTS[agent]!;
      const blueprint = await runAgentStep(id, input, st, meta);
      if (blueprint) {
        req.log.info({ ...meta, ...st.cost.summary() }, 'ai_advanced_cost');
        notify(req, body.session as string, s, report, ideaText(input), st, blueprint);
      }
      req.log.info({ auditId, agent: id, calls: st.calls }, 'advanced_agent');
      return reply.send(runResponse(st, agent + 1));
    } catch (e) {
      req.log.warn({ auditId, agent, error: errName(e) }, 'advanced_agent failed');
      return failed(reply);
    } finally {
      release();
      running.delete(s);
    }
  });

  const postOnly = async (_req: FastifyRequest, reply: FastifyReply) =>
    reply.code(405).header('allow', 'POST').send({ code: 'bad_request', error: 'Method not allowed.' });
  app.route({ method: ['GET', 'PUT', 'PATCH', 'DELETE'], url: '/api/advanced/questions', handler: postOnly });
  app.route({ method: ['GET', 'PUT', 'PATCH', 'DELETE'], url: '/api/advanced/run', handler: postOnly });
};
