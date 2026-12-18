// Spec 001: the client's fire-and-forget event call. fetch and window are stubbed; no network.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const gaEvent = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/ga.js', () => ({ gaEvent }));

const calls: { path: string; body: unknown }[] = [];
const keepalives: (boolean | undefined)[] = [];
let fail = false;

beforeEach(() => {
  calls.length = 0;
  keepalives.length = 0;
  fail = false;
  gaEvent.mockClear();
  vi.stubGlobal('window', { location: { search: '' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: { body?: string; keepalive?: boolean }) => {
      if (fail) throw new Error('blocked');
      keepalives.push(init.keepalive);
      calls.push({ path, body: init.body ? JSON.parse(init.body) : undefined });
      return { status: 204, json: async () => null, headers: { get: () => null } };
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const load = async () => import('../../src/api.js');
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('track', () => {
  it('direct report: sends the event, placement and session only', async () => {
    const { setTrackContext, track } = await load();
    setTrackContext({ session: 'S'.repeat(22) });
    track('cta_click', 'ai-top');
    track('report_view');
    await flush();
    expect(calls).toEqual([
      { path: '/api/event', body: { event: 'cta_click', placement: 'ai-top', session: 'S'.repeat(22) } },
      { path: '/api/event', body: { event: 'report_view', session: 'S'.repeat(22) } },
    ]);
  });

  it('shared page: marks the click as shared, with no session', async () => {
    const { setTrackContext, track } = await load();
    setTrackContext({ shared: true });
    track('cta_click', 'audit-link');
    await flush();
    expect(calls).toEqual([{ path: '/api/event', body: { event: 'cta_click', placement: 'audit-link', shared: true } }]);
  });

  it('the event call survives a same-tab navigation (keepalive); other calls do not set it', async () => {
    const { setTrackContext, track, fetchShared } = await load();
    setTrackContext({ shared: true });
    track('cta_click', 'audit-link');
    await flush();
    expect(keepalives).toEqual([true]);
    keepalives.length = 0;
    await fetchShared('S'.repeat(22)).catch(() => undefined);
    expect(keepalives).toEqual([false]);
  });

  it('the email-used alert counts without any context', async () => {
    const { setTrackContext, track } = await load();
    setTrackContext(null);
    track('cta_click', 'blocked');
    await flush();
    expect(calls).toEqual([{ path: '/api/event', body: { event: 'cta_click', placement: 'blocked' } }]);
  });

  it('form_view sends the bare event under any context, with keepalive', async () => {
    const { setTrackContext, track } = await load();
    for (const ctx of [null, { session: 'S'.repeat(22) }, { shared: true as const }]) {
      setTrackContext(ctx);
      track('form_view');
    }
    await flush();
    expect(calls).toEqual(Array(3).fill({ path: '/api/event', body: { event: 'form_view' } }));
    expect(keepalives).toEqual([true, true, true]);
  });

  it('with no context a report click sends nothing', async () => {
    const { setTrackContext, track } = await load();
    setTrackContext(null);
    track('cta_click', 'ai');
    track('report_view');
    await flush();
    expect(calls).toEqual([]);
  });

  it('a booking click also goes to GA, whatever the context; audit-link and other events do not', async () => {
    const { setTrackContext, track } = await load();
    setTrackContext(null);
    track('cta_click', 'ai');
    expect(gaEvent).toHaveBeenCalledWith('booking_click', { placement: 'ai' });
    gaEvent.mockClear();
    setTrackContext({ shared: true });
    track('cta_click', 'audit-link');
    track('report_view');
    track('form_view');
    expect(gaEvent).not.toHaveBeenCalled();
  });

  it('a blocked or failing call is silent', async () => {
    const { setTrackContext, track } = await load();
    setTrackContext({ session: 'S'.repeat(22) });
    fail = true;
    expect(() => track('cta_click', 'ai')).not.toThrow();
    await flush();
  });
});

describe('checkEmail', () => {
  const reply = (status: number, body: unknown = null) =>
    vi.fn(async () => ({ status, json: async () => body, headers: { get: () => null } }));

  afterEach(() => vi.useRealTimers());

  it.each([
    ['204', reply(204), true],
    ['400 email_invalid', reply(400, { code: 'email_invalid', error: 'x' }), false],
    ['429 rate_limited', reply(429, { code: 'rate_limited', error: 'x' }), true],
    ['500', reply(500, { code: 'server_error', error: 'x' }), true],
    ['network failure', vi.fn(async () => Promise.reject(new Error('down'))), true],
  ])('%s', async (_name, stub, allowed) => {
    vi.stubGlobal('fetch', stub);
    const { checkEmail } = await load();
    expect(await checkEmail('a@b.co')).toBe(allowed);
  });

  it('posts the email to /api/email-check', async () => {
    const stub = reply(204);
    vi.stubGlobal('fetch', stub);
    const { checkEmail } = await load();
    await checkEmail('a@b.co');
    const [path, init] = stub.mock.calls[0] as unknown as [string, { method: string; body: string }];
    expect([path, init.method, JSON.parse(init.body)]).toEqual(['/api/email-check', 'POST', { email: 'a@b.co' }]);
  });

  it('a hung check lets the visitor through after 5 s', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    const { checkEmail } = await load();
    const result = checkEmail('a@b.co');
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe(true);
  });
});
