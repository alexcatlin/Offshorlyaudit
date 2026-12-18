import { render } from 'preact';
import '@fontsource/inter/latin-300.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/urbanist/latin-500.css';
import '@fontsource/urbanist/latin-600.css';
import './styles/tokens.css';
import './styles/widget.css';
import { App } from './App.js';
import { track } from './api.js';
import { inFrame, isEmbedded, startResizeReporting } from './embed/resize.js';
import { isAiDoor, leadTags } from './lib/door.js';
import { initGa } from './lib/ga.js';
import { PrintApp } from './print/PrintApp.js';
import { SharedApp } from './shared/SharedApp.js';

/** Route on the path (Amendment 5): /print → print window, /r/:id → shared report, else the widget. */
const path = window.location.pathname;
const sharedMatch = /^\/r\/([A-Za-z0-9_-]{22})\/?$/.exec(path);

const embedded = isEmbedded();
document.documentElement.classList.toggle('oa-embedded', embedded);

// Dev only (removed from production builds): ?mock=1&autorun=example.com submits the form
// on load, &tab=ai opens the AI tab. Used for screenshots.
const params = new URLSearchParams(window.location.search);
const devAutorun =
  import.meta.env.DEV && params.get('mock') === '1' && params.get('autorun')
    ? { url: params.get('autorun') ?? '', tab: params.get('tab') === 'ai' ? ('ai' as const) : undefined }
    : undefined;
const ai = isAiDoor(window.location.search);
const tags = leadTags(window.location.search);

const root = document.getElementById('app');
if (root) {
  if (path === '/print') {
    render(<PrintApp ai={ai} />, root);
  } else if (path.startsWith('/r/')) {
    // Any other /r/ path is not a valid link: SharedApp shows the expired page on its 404.
    render(<SharedApp shareId={sharedMatch?.[1] ?? 'invalid'} />, root);
  } else {
    initGa(tags, params.get('consent') === '1' && inFrame());
    render(<App embedded={embedded} devAutorun={devAutorun} ai={ai} tags={tags} />, root);
    startResizeReporting();
    track('form_view');
  }
}
