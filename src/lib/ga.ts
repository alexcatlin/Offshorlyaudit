import { hostOrigin } from '../embed/resize.js';
import type { LeadTags } from './door.js';

const GA_ID = 'GT-PJ7S5QK';
const HOST_GA_ID = 'G-DF7D1CBQBN';
export const CONSENT_MESSAGE = 'offshorly-audit:consent';

type Params = Record<string, string | number>;
interface GaWindow {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  [flag: string]: unknown;
}

let on = false;
let loaded = false;
let base: Params = {};
const sent = new Set<string>();

const gaWindow = (): GaWindow => window as unknown as GaWindow;

const start = (): void => {
  const w = gaWindow();
  if (!loaded) {
    loaded = true;
    const layer: unknown[] = (w.dataLayer = w.dataLayer ?? []);
    const gtag: (...args: unknown[]) => void = function () {
      layer.push(arguments);
    };
    w.gtag = gtag;
    gtag('js', new Date());
    gtag('config', GA_ID, { send_page_view: false });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
    document.head.appendChild(script);
  }
  w[`ga-disable-${GA_ID}`] = false;
  w[`ga-disable-${HOST_GA_ID}`] = false;
  on = true;
};

const stop = (): void => {
  const w = gaWindow();
  w[`ga-disable-${GA_ID}`] = true;
  w[`ga-disable-${HOST_GA_ID}`] = true;
  for (const part of document.cookie.split(';')) {
    const name = part.split('=')[0]?.trim() ?? '';
    if (name.startsWith('_ga')) {
      document.cookie = `${name}=; Max-Age=0; path=/; domain=.offshorly.com`;
      document.cookie = `${name}=; Max-Age=0; path=/`;
    }
  }
  on = false;
};

export const initGa = (tags: LeadTags, granted: boolean): void => {
  base = { door: tags.door ?? 'main', utm_source: tags.utmSource ?? '(none)' };
  if (granted) start();
  window.addEventListener('message', (e: MessageEvent) => {
    const data = e.data as { type?: unknown; analytics?: unknown } | null;
    if (e.source !== window.parent || e.origin !== hostOrigin(window.location.search, document.referrer)) return;
    if (data?.type !== CONSENT_MESSAGE) return;
    if (data.analytics === true) start();
    else stop();
  });
};

export const gaEvent = (name: string, extra: Params = {}, once = false): void => {
  if (!on) return;
  const key = name + JSON.stringify(extra);
  if (once && sent.has(key)) return;
  gaWindow().gtag?.('event', name, { ...base, ...extra });
  if (once) sent.add(key);
};
