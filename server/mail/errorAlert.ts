import { randomUUID } from 'node:crypto';
import { escapeHtml, oneLine } from './layout.js';
import type { Mailer } from './types.js';

const ERROR_LEVEL = 50;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const MSG_MAX = 200;
const FIELD_MAX = 60;

export interface ErrorAlert {
  notify(args: unknown[]): void;
  flush(ms: number): Promise<void>;
}

export interface ErrorAlertDeps {
  mailer: Mailer;
  to: string;
  warn?: (msg: string, extra: Record<string, unknown>) => void;
  now?: () => number;
  cooldownMs?: number;
  dailyMax?: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const codeOf = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? oneLine(String(v), FIELD_MAX) : '');

const msgOf = (first: unknown, second: unknown): string => {
  let v: unknown = first;
  if (isObject(first)) {
    if (typeof second === 'string') v = second;
    else if (first instanceof Error) v = first.message;
    else v = '';
  }
  return typeof v === 'string' && v ? v : 'error';
};

export const createErrorAlert = ({ mailer, to, now = Date.now, cooldownMs = HOUR_MS, dailyMax = 6, warn = () => {} }: ErrorAlertDeps): ErrorAlert => {
  const pending = new Set<Promise<void>>();
  let lastSent = -Infinity;
  let day = -1;
  let sentToday = 0;
  let suppressed = 0;
  return {
    notify(args) {
      const t = now();
      const today = Math.floor(t / DAY_MS);
      if (today !== day) {
        day = today;
        sentToday = 0;
      }
      if (t - lastSent < cooldownMs || sentToday >= dailyMax) {
        suppressed += 1;
        return;
      }
      const obj = isObject(args[0]) ? args[0] : {};
      const msg = oneLine(msgOf(args[0], args[1]), MSG_MAX);
      const codes = (['error', 'status'] as const).map((k) => [k, codeOf(obj[k])] as const);
      const lines = [msg, ...codes.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)];
      if (suppressed) lines.push(`${suppressed} more error(s) since the last alert.`);
      lastSent = t;
      sentToday += 1;
      suppressed = 0;
      const send = mailer
        .send({
          to,
          subject: `Offshorly audit error: ${oneLine(msg, 80)}`,
          text: lines.join('\n'),
          html: lines.map((l) => `<p>${escapeHtml(l)}</p>`).join(''),
          idempotencyKey: randomUUID(),
        })
        .then(
          (r) => {
            if (!r.ok) warn('error alert not sent', { status: r.status, ...(r.errorName ? { errorName: r.errorName } : {}) });
          },
          () => warn('error alert not sent', { status: 'rejected' }),
        )
        .finally(() => pending.delete(send));
      pending.add(send);
    },
    async flush(ms) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.allSettled(pending),
        new Promise<void>((r) => {
          timer = setTimeout(r, ms);
          timer.unref();
        }),
      ]);
      clearTimeout(timer);
    },
  };
};

export const errorAlertHooks = (alert: ErrorAlert) => ({
  logMethod(this: unknown, args: unknown[], method: (...a: unknown[]) => void, level: number) {
    if (level >= ERROR_LEVEL) {
      try {
        alert.notify(args);
      } catch {}
    }
    method.apply(this, args);
  },
});
