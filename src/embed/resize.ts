// Inside the iframe: tell the host page (public/embed.js) our height, and ask it to scroll
// the iframe into view when a new screen renders. embed.js only accepts these messages
// when event.origin is the tool's origin and event.source is this iframe's window.

export const RESIZE_MESSAGE = 'offshorly-audit:resize';
export const SCROLLTOP_MESSAGE = 'offshorly-audit:scrolltop';
export const SCROLLTO_MESSAGE = 'offshorly-audit:scrollto';

/** True inside an iframe, or when ?embed=1 is set. */
export const isEmbedded = (): boolean => {
  if (new URLSearchParams(window.location.search).get('embed') === '1') return true;
  try {
    return window.self !== window.top;
  } catch {
    // Cross-origin access to window.top throws: we are framed.
    return true;
  }
};

export const inFrame = (): boolean => window.parent !== window;

/** The host page's origin: ?host= from embed.js, else the referrer. Null when neither is a valid origin. */
export const hostOrigin = (search: string, referrer: string): string | null => {
  const raw = new URLSearchParams(search).get('host') || referrer;
  try {
    const { protocol, origin } = new URL(raw);
    return protocol === 'https:' || protocol === 'http:' ? origin : null;
  } catch {
    return null;
  }
};

/** Messages go only to the host's origin; with no known host they are not sent (the frame keeps its min-height). */
const post = (msg: Record<string, unknown>): void => {
  if (!inFrame()) return;
  const target = hostOrigin(window.location.search, document.referrer);
  if (target) window.parent.postMessage(msg, target);
};

let lastHeight = 0;

const reportHeight = (): void => {
  const height = Math.ceil(document.documentElement.getBoundingClientRect().height);
  if (height === lastHeight || height <= 0) return;
  lastHeight = height;
  post({ type: RESIZE_MESSAGE, height });
};

/** Starts posting the document height whenever it changes. No-op outside an iframe. */
export const startResizeReporting = (): void => {
  if (!inFrame()) return;
  reportHeight();
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => reportHeight());
    ro.observe(document.documentElement);
    if (document.body) ro.observe(document.body);
  } else {
    window.addEventListener('resize', reportHeight);
    setInterval(reportHeight, 1000);
  }
};

/** Asks the host page to bring the top of the iframe into view. */
export const postScrollTop = (): void => post({ type: SCROLLTOP_MESSAGE });

/** Asks the host page to bring the point `top` px below the iframe's top into view (an older embed.js ignores it). */
export const postScrollTo = (top: number): void => post({ type: SCROLLTO_MESSAGE, top: Math.round(top) });

/** Embedded only: the frame is as tall as the page, so pin an open modal dialog `top` px down it and hold the page at least as tall as the dialog, so the host grows the iframe to fit. Returns the undo. */
export const pinDialog = (dialog: HTMLElement, top: number): (() => void) => {
  const root = document.documentElement;
  dialog.style.top = `${top}px`;
  const fit = (): void => {
    root.style.minHeight = `${Math.ceil(dialog.getBoundingClientRect().bottom + window.scrollY) + 24}px`;
  };
  fit();
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
  ro?.observe(dialog);
  return () => {
    ro?.disconnect();
    root.style.minHeight = '';
    dialog.style.top = '';
  };
};
