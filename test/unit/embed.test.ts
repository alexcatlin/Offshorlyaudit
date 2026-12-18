import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const SRC = readFileSync(new URL('../../public/embed.js', import.meta.url), 'utf8');
const TOOL = 'https://tool.example';

const mountWith = (cookie: string) => {
  const state = { cookie };
  const post = vi.fn();
  const handlers: Record<string, () => void> = {};
  let onClick: (e: { target: unknown }) => void = () => {};
  const iframe = {
    src: '',
    style: {},
    contentWindow: { postMessage: post },
    setAttribute: () => {},
    addEventListener: (t: string, h: () => void) => (handlers[t] = h),
  };
  const host = { getAttribute: () => null, setAttribute: () => {}, appendChild: () => {} };
  vi.stubGlobal('window', { location: { origin: 'https://offshorly.com', search: '' }, addEventListener: () => {} });
  vi.stubGlobal('document', {
    currentScript: { src: `${TOOL}/embed.js` },
    readyState: 'complete',
    get cookie() {
      return state.cookie;
    },
    querySelectorAll: () => [host],
    createElement: () => iframe,
    addEventListener: (_t: string, h: typeof onClick) => (onClick = h),
  });
  new Function(SRC)();
  return { iframe, post, state, load: () => handlers.load?.(), click: (match: boolean) => onClick({ target: { closest: () => match } }) };
};

const moove = (thirdparty: string) => `x=1; moove_gdpr_popup=${encodeURIComponent(JSON.stringify({ thirdparty }))}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('embed.js consent forwarding', () => {
  it('adds consent=1 only when Moove third-party consent is "1"', () => {
    expect(mountWith(moove('1')).iframe.src).toContain('&consent=1');
    for (const c of [moove('0'), 'moove_gdpr_popup=%7Bbad', '']) expect(mountWith(c).iframe.src).not.toContain('consent=');
  });

  it('re-posts consent to the tool origin when it changes before load', () => {
    const m = mountWith(moove('0'));
    m.load();
    expect(m.post).not.toHaveBeenCalled();
    m.state.cookie = moove('1');
    m.load();
    expect(m.post).toHaveBeenCalledWith({ type: 'offshorly-audit:consent', analytics: true }, TOOL);
  });

  it('posts current consent to the tool origin after a Moove button click', () => {
    vi.useFakeTimers();
    const m = mountWith(moove('1'));
    m.click(false);
    vi.runAllTimers();
    expect(m.post).not.toHaveBeenCalled();
    m.state.cookie = moove('0');
    m.click(true);
    vi.runAllTimers();
    expect(m.post).toHaveBeenCalledWith({ type: 'offshorly-audit:consent', analytics: false }, TOOL);
  });
});
