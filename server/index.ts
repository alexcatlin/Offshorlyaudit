// Production/dev entry point: load config, build process-wide clients, start the server.
import { resolve } from 'node:path';
import { initAi } from './ai/init.js';
import { buildApp } from './app.js';
import { toAuditLog } from './audit/runAudit.js';
import { createWordfence } from './cms/wordfence.js';
import { createWpOrgClient } from './cms/wordpressOrg.js';
import { ConfigError, loadConfig, loadLocalEnv } from './config.js';
import type { Config } from './config.js';
import { createCrmSync } from './crm/sync.js';
import type { CrmLog } from './crm/sync.js';
import { createTwentyClient } from './crm/twenty.js';
import { createFeedbackStore } from './feedback/store.js';
import { createMetricsStore } from './metrics/store.js';
import { createLedger } from './lead/ledger.js';
import type { LedgerLog } from './lead/ledger.js';
import { createErrorAlert, errorAlertHooks } from './mail/errorAlert.js';
import { createResendMailer } from './mail/resend.js';
import { createFixtureSearchProvider } from './search/fixture.js';
import { createIndustryResearch } from './search/industryResearch.js';
import { createSerpApiProvider } from './search/serpapi.js';
import { createReportStore } from './share/store.js';
import { createFetchSafe } from './site/fetchSafe.js';

/** Drain budget for queued CRM jobs on shutdown (the force-exit timer is 10 s). */
const CRM_DRAIN_MS = 7_000;
const ALERT_FLUSH_MS = 2_000;

loadLocalEnv();
let config: Config;
try {
  config = loadConfig();
} catch (e) {
  if (e instanceof ConfigError) {
    console.error(`Configuration error: ${e.message}`);
    process.exit(1);
  }
  throw e;
}

// Until the app's logger exists, log JSON lines to stdout; rebound to app.log below.
type Level = 'info' | 'warn' | 'error';
let log = (level: Level, msg: string, extra?: Record<string, unknown>) =>
  (level === 'info' ? console.info : console.error)(JSON.stringify({ level, msg, ...extra }));

// One of each per process.
const wpOrg = createWpOrgClient();

// A refused key or unknown model switches AI off (and shows in /healthz) instead of exiting.
const { ai, aiMode, aiConfigError, cancelReprobe } = await initAi(config, { log: (msg) => log('error', msg) });

// Wordfence only when keyed; the feed downloads in the background and matching starts once
// indexed (analyseWordPress checks `ready` per audit).
const wordfence = createWordfence(
  config.wordfenceApiKey ? { apiKey: config.wordfenceApiKey, log: (msg, extra) => log('info', msg, extra) } : null,
);

if (config.emailHashSecretGenerated) {
  log('warn', 'EMAIL_HASH_SECRET is not set: using a random per-process secret, so the one-audit-per-email record resets on restart');
}
const ledgerLog: LedgerLog = (level, msg, extra) => log(level, msg, extra);
const ledger = await createLedger(config, ledgerLog);
// Amendment 5: idea feedback (JSONL) and shared reports (one file each), both on the disk.
const feedback = await createFeedbackStore(config, (level, msg, extra) => log(level, msg, extra));
const reports = await createReportStore(config, (level, msg, extra) => log(level, msg, extra));
const metrics = await createMetricsStore(config, (level, msg, extra) => log(level, msg, extra));

// Non-fatal configuration problems (wording only, never values).
for (const w of config.warnings) log('warn', w);

// Phase 4: report email. Built only when MAIL_* and an https PUBLIC_ORIGIN are complete; the
// feature also needs the share store (buildApp checks). The key is never logged.
const mailer =
  config.mailConfigured && config.mailApiKey && config.mailFrom
    ? createResendMailer({
        apiKey: config.mailApiKey,
        from: config.mailFrom,
        replyTo: config.mailReplyTo,
        userAgent: `offshorly-audit/${config.version}`,
      })
    : null;
const errorAlert =
  mailer && config.errorAlertTo
    ? createErrorAlert({ mailer, to: config.errorAlertTo, warn: (msg, extra) => log('warn', msg, extra) })
    : null;
const logger = {
  level: config.logLevel,
  ...(errorAlert ? { hooks: errorAlertHooks(errorAlert) } : {}),
};
if (mailer && !reports) log('warn', 'Report email needs share links (SHARE_LINKS=on): report email is off');

// Phase 5: industry web search. SerpApi with a key, or the dev/test fixture; otherwise off.
const fixtureSearch = config.searchProvider === 'fixture' ? createFixtureSearchProvider() : null;
const searchProvider =
  config.searchProvider === 'serpapi' && config.searchApiKey ? createSerpApiProvider({ apiKey: config.searchApiKey }) : fixtureSearch;
const research = searchProvider
  ? await createIndustryResearch({
      provider: searchProvider,
      ttlDays: config.searchCacheDays,
      dailyMax: config.searchDailyMax,
      path: config.searchCachePath,
      createDir: !config.isProduction,
      log: (level, msg, extra) => log(level, msg, extra),
    })
  : null;

const crmLog: CrmLog = (level, msg, extra) => log(level, msg, extra);
const crm =
  config.twentyApiUrl && config.twentyApiKey
    ? createCrmSync({ client: createTwentyClient({ apiUrl: config.twentyApiUrl, apiKey: config.twentyApiKey }), log: crmLog })
    : null;

const app = await buildApp({
  config: { ...config, aiMode },
  aiConfigError,
  audit: {
    createFetchSafe: () => createFetchSafe(),
    wpOrg,
    wordfence,
    pagespeed: config.pagespeedApiKey ? { apiKey: config.pagespeedApiKey } : null,
    ai,
    research,
    log: toAuditLog((level, msg, extra) => log(level, msg, extra)),
  },
  ledger,
  mailer,
  crm,
  feedback,
  metrics,
  reports,
  clientDir: resolve(process.cwd(), 'dist/client'),
  logger,
});

log = (level, msg, extra) => app.log[level](extra ?? {}, msg);
if (wordfence) void wordfence.start();

// A background promise that rejects must never take the process down.
process.on('unhandledRejection', (reason) => {
  app.log.error({ err: reason }, 'unhandled rejection');
});

let closing = false;
const shutdown = (signal: string) => {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  wordfence?.stop();
  cancelReprobe?.();
  reports?.close();
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  Promise.all([app.close(), crm?.drain(CRM_DRAIN_MS)])
    .then(() => Promise.all([ledger.close(), feedback.close(), metrics.close(), research?.close()]))
    .then(() => errorAlert?.flush(ALERT_FLUSH_MS))
    .then(
      () => process.exit(0),
      () => process.exit(1),
    );
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

await app.listen({ port: config.port, host: '0.0.0.0' });
app.log.info(
  {
    aiMode,
    ...(aiConfigError ? { aiConfigError } : {}),
    version: config.version,
    wordfence: !!wordfence,
    pagespeed: !!config.pagespeedApiKey,
    emailGate: config.emailGate,
    ledger: ledger.kind,
    crm: crm ? 'on' : 'off',
    salesAlert: mailer && config.salesAlertTo ? 'on' : 'off',
    errorAlert: mailer && config.errorAlertTo ? 'on' : 'off',
    feedback: feedback.kind,
    metrics: metrics.kind,
    shares: reports ? reports.kind : 'off',
    admin: !!config.adminToken,
    mail: !!(mailer && reports),
    search: research ? research.provider : 'off',
  },
  'audit service ready',
);
