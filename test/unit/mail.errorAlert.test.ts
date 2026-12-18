import { describe, expect, it, vi } from 'vitest';
import { createErrorAlert, errorAlertHooks } from '../../server/mail/errorAlert.js';
import type { MailMessage, MailResult, Mailer } from '../../server/mail/types.js';

const HOUR = 3_600_000;

const setup = (send?: () => Promise<MailResult>) => {
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    name: 'resend',
    send: (m) => {
      sent.push(m);
      return send ? send() : Promise.resolve({ ok: true });
    },
  };
  let t = Date.UTC(2026, 11, 1, 0, 0, 0);
  const alert = createErrorAlert({ mailer, to: 'ops@offshorly.com', now: () => t });
  const hook = errorAlertHooks(alert);
  const calls: unknown[][] = [];
  const method = (...a: unknown[]) => void calls.push(a);
  const emit = (level: number, ...args: unknown[]) => hook.logMethod.call({}, args, method, level);
  return { alert, sent, emit, calls, advance: (ms: number) => (t += ms) };
};

describe('error alert', () => {
  it('level 40 sends nothing, 50 sends once with msg, error and status only', () => {
    const { sent, emit } = setup();
    emit(40, { error: 'x' }, 'warned');
    expect(sent).toHaveLength(0);
    emit(50, { error: 'timeout', status: 502 }, 'crm job failed');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('ops@offshorly.com');
    expect(sent[0]?.text).toBe('crm job failed\nerror: timeout\nstatus: 502');
  });

  it('accepts a bare message and cuts it to 200 chars', () => {
    const { sent, emit } = setup();
    emit(50, 'a'.repeat(500));
    expect(sent[0]?.text).toHaveLength(200);
  });

  it('cooldown suppresses, then the next mail carries the suppressed count', () => {
    const { sent, emit, advance } = setup();
    emit(50, 'one');
    advance(1000);
    emit(50, 'two');
    emit(50, 'three');
    expect(sent).toHaveLength(1);
    advance(HOUR);
    emit(50, 'four');
    expect(sent).toHaveLength(2);
    expect(sent[1]?.text).toContain('2 more error(s)');
    advance(HOUR);
    emit(50, 'five');
    expect(sent[2]?.text).not.toContain('more error');
  });

  it('stops at 6 a day and resumes the next UTC day', () => {
    const { sent, emit, advance } = setup();
    for (let i = 0; i < 10; i++) {
      emit(50, `e${i}`);
      advance(HOUR);
    }
    expect(sent).toHaveLength(6);
    advance(24 * HOUR);
    emit(50, 'next day');
    expect(sent).toHaveLength(7);
  });

  it('a rejected send does not throw', async () => {
    const { emit, sent } = setup(() => Promise.reject(new Error('down')));
    expect(() => emit(50, 'boom')).not.toThrow();
    await Promise.resolve();
    expect(sent).toHaveLength(1);
  });

  it('warns once on a not-ok result and once on a rejection, sending no second mail', async () => {
    const warn = vi.fn();
    const build = (send: () => Promise<MailResult>) => {
      const sent: MailMessage[] = [];
      const alert = createErrorAlert({ mailer: { name: 'resend', send: (m) => (sent.push(m), send()) }, to: 'ops@offshorly.com', warn });
      return { sent, alert };
    };
    const a = build(() => Promise.resolve({ ok: false, status: 429, errorName: 'rate_limit' }));
    a.alert.notify(['boom']);
    await a.alert.flush(100);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('error alert not sent', { status: 429, errorName: 'rate_limit' });
    const b = build(() => Promise.reject(new Error('ops@offshorly.com down')));
    b.alert.notify(['boom']);
    await b.alert.flush(100);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('ops@offshorly.com');
    expect(a.sent).toHaveLength(1);
    expect(b.sent).toHaveLength(1);
  });

  it('flush waits for a pending send, and gives up at the cap when the send hangs', async () => {
    let release!: () => void;
    const slow = setup(() => new Promise<MailResult>((r) => (release = () => r({ ok: true }))));
    slow.emit(50, 'boom');
    let done = false;
    const flushed = slow.alert.flush(5_000).then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    release();
    await flushed;
    expect(done).toBe(true);

    const hung = setup(() => new Promise<MailResult>(() => undefined));
    hung.emit(50, 'boom');
    const start = Date.now();
    await hung.alert.flush(30);
    expect(Date.now() - start).toBeLessThan(1_000);
    await setup().alert.flush(30);
  });

  it('always calls the original method, even if notify throws', () => {
    const method = vi.fn();
    const hook = errorAlertHooks({
      notify: () => {
        throw new Error('bad');
      },
      flush: () => Promise.resolve(),
    });
    hook.logMethod.call({}, [{ a: 1 }, 'msg'], method, 50);
    expect(method).toHaveBeenCalledWith({ a: 1 }, 'msg');
  });

  it('passes the log args through unchanged', () => {
    const { emit, calls } = setup();
    emit(50, { error: 'e' }, 'm');
    emit(30, 'info');
    expect(calls).toEqual([[{ error: 'e' }, 'm'], ['info']]);
  });

  it('mail body has no field beyond msg, error and status', () => {
    const { sent, emit } = setup();
    emit(50, { emailHash: 'deadbeefhash', domain: 'secret.example', err: new Error('leaky detail'), error: 'e1', status: 'network' }, 'audit failed');
    const body = `${sent[0]?.subject} ${sent[0]?.text} ${sent[0]?.html}`;
    for (const leak of ['deadbeefhash', 'secret.example', 'leaky detail', 'emailHash']) expect(body).not.toContain(leak);
    expect(sent[0]?.text).toBe('audit failed\nerror: e1\nstatus: network');
  });

  it('an object with no message string gives "error" and leaks no fields', () => {
    const { sent, emit } = setup();
    emit(50, { emailHash: 'deadbeefhash', domain: 'secret.example' });
    const body = `${sent[0]?.subject} ${sent[0]?.text} ${sent[0]?.html}`;
    expect(sent[0]?.text).toBe('error');
    for (const leak of ['deadbeefhash', 'secret.example', 'object Object']) expect(body).not.toContain(leak);
  });

  it('an Error as first arg uses its message cut to 200 chars', () => {
    const { sent, emit } = setup();
    emit(50, new Error('boom'));
    expect(sent[0]?.text).toBe('boom');
    const long = setup();
    long.emit(50, new Error('b'.repeat(500)));
    expect(long.sent[0]?.text).toHaveLength(200);
  });

  it('an Error with a message string prefers the string', () => {
    const { sent, emit } = setup();
    emit(50, new Error('inner'), 'audit failed');
    expect(sent[0]?.text).toBe('audit failed');
  });

  it('escapes html in the message', () => {
    const { sent, emit } = setup();
    emit(50, '<script>x</script>');
    expect(sent[0]?.html).not.toContain('<script>');
  });
});
