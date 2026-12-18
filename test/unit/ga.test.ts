import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (e: { source: unknown; origin: string; data: unknown }) => void;
const HOST = 'https://offshorly.com';

let win: Record<string, unknown>;
let listeners: Listener[];
let appended: { src?: string }[];
let cookies: string[];
const parent = {};

beforeEach(() => {
  vi.resetModules();
  listeners = [];
  appended = [];
  cookies = [];
  win = {
    location: { search: `?host=${encodeURIComponent(HOST)}` },
    parent,
    addEventListener: (_t: string, l: Listener) => listeners.push(l),
  };
  vi.stubGlobal('window', win);
  const doc = {
    referrer: '',
    createElement: () => ({}) as { src?: string },
    head: { appendChild: (s: { src?: string }) => appended.push(s) },
    get cookie() {
      return '_ga=1; _ga_X=2; other=3';
    },
    set cookie(v: string) {
      cookies.push(v);
    },
  };
  vi.stubGlobal('document', doc);
});
afterEach(() => vi.unstubAllGlobals());

const load = async () => import('../../src/lib/ga.js');
const layer = () => (win.dataLayer ?? []) as unknown[];
const events = () => layer().filter((e) => (e as ArrayLike<unknown>)[0] === 'event') as ArrayLike<unknown>[];
const message = (analytics: boolean, over: Partial<{ source: unknown; origin: string }> = {}) =>
  listeners.forEach((l) => l({ source: parent, origin: HOST, data: { type: 'offshorly-audit:consent', analytics }, ...over }));

describe('ga', () => {
  it('not granted: nothing loads and nothing is sent', async () => {
    const { initGa, gaEvent } = await load();
    initGa({}, false);
    gaEvent('audit_start');
    expect(layer()).toEqual([]);
    expect(appended).toEqual([]);
  });

  it('granted: loads the tag once, config without page_view, events carry door and utm_source', async () => {
    const { initGa, gaEvent } = await load();
    initGa({}, true);
    expect(appended.map((s) => s.src)).toEqual(['https://www.googletagmanager.com/gtag/js?id=GT-PJ7S5QK']);
    expect(Array.from(layer()[1] as ArrayLike<unknown>)).toEqual(['config', 'GT-PJ7S5QK', { send_page_view: false }]);
    gaEvent('audit_start');
    expect(Array.from(events()[0]!)).toEqual(['event', 'audit_start', { door: 'main', utm_source: '(none)' }]);
  });

  it('granted: door and utm_source come from the tags', async () => {
    const { initGa, gaEvent } = await load();
    initGa({ door: 'ai', utmSource: 'x' }, true);
    gaEvent('audit_step', { step: 2 });
    expect(Array.from(events()[0]!)).toEqual(['event', 'audit_step', { door: 'ai', utm_source: 'x', step: 2 }]);
  });

  it('pushes an arguments object, not an array', async () => {
    const { initGa, gaEvent } = await load();
    initGa({}, true);
    gaEvent('audit_start');
    const entry = events()[0];
    expect(Array.isArray(entry)).toBe(false);
    expect(Object.prototype.toString.call(entry)).toBe('[object Arguments]');
  });

  it('once: the same name and params send once; booking_click sends every time', async () => {
    const { initGa, gaEvent } = await load();
    initGa({}, true);
    gaEvent('audit_step', { step: 2 }, true);
    gaEvent('audit_step', { step: 2 }, true);
    gaEvent('audit_step', { step: 3 }, true);
    expect(events()).toHaveLength(2);
    gaEvent('booking_click', { placement: 'ai' });
    gaEvent('booking_click', { placement: 'ai' });
    expect(events()).toHaveLength(4);
  });

  it('a once event dropped while consent is off still sends after consent', async () => {
    const { initGa, gaEvent } = await load();
    initGa({}, false);
    gaEvent('audit_start', {}, true);
    message(true);
    gaEvent('audit_start', {}, true);
    expect(events()).toHaveLength(1);
  });

  it('ignores a consent message from the wrong source or origin', async () => {
    const { initGa, gaEvent } = await load();
    initGa({}, true);
    message(false, { source: {} });
    message(false, { origin: 'https://evil.example' });
    gaEvent('audit_start');
    expect(events()).toHaveLength(1);
    expect(win['ga-disable-GT-PJ7S5QK']).toBe(false);
  });

  it('ignores a message of another type from the right source and origin', async () => {
    const { initGa, gaEvent } = await load();
    initGa({}, true);
    listeners.forEach((l) => l({ source: parent, origin: HOST, data: { type: 'other', analytics: false } }));
    gaEvent('audit_start');
    expect(events()).toHaveLength(1);
    expect(win['ga-disable-GT-PJ7S5QK']).toBe(false);
  });

  it('analytics:false disables both flags, clears _ga cookies, and later events are not sent', async () => {
    const { initGa, gaEvent } = await load();
    initGa({}, true);
    message(false);
    expect(win['ga-disable-GT-PJ7S5QK']).toBe(true);
    expect(win['ga-disable-G-DF7D1CBQBN']).toBe(true);
    expect(cookies).toEqual([
      '_ga=; Max-Age=0; path=/; domain=.offshorly.com',
      '_ga=; Max-Age=0; path=/',
      '_ga_X=; Max-Age=0; path=/; domain=.offshorly.com',
      '_ga_X=; Max-Age=0; path=/',
    ]);
    gaEvent('booking_click', { placement: 'ai' });
    expect(events()).toHaveLength(0);
  });

  it('a later grant reuses the loaded tag and clears the flags', async () => {
    const { initGa, gaEvent } = await load();
    initGa({}, true);
    message(false);
    message(true);
    gaEvent('booking_click', { placement: 'ai' });
    expect(appended).toHaveLength(1);
    expect(win['ga-disable-GT-PJ7S5QK']).toBe(false);
    expect(events()).toHaveLength(1);
  });
});
