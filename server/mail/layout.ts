import { scoreBand } from '../../shared/reportLogic.js';

export const escapeHtml = (s: string): string =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

const e = escapeHtml;

export const C = {
  dark: '#1c1c22',
  text: '#2f3037',
  muted: '#64646e',
  purple: '#7f67f6',
  purpleText: '#5b43d6',
  tint: '#f9f9fe',
  border: '#dfe1e5',
  track: '#ececf3',
  onDark: '#b9b9c0',
  darkTrack: '#393939',
  fail: '#e74c3c',
} as const;

export const FONT = "'Urbanist','Avenir Next',Roboto,'Segoe UI',Arial,Helvetica,sans-serif";
export const BODY_FONT = "'Inter',-apple-system,BlinkMacSystemFont,Roboto,'Segoe UI',Arial,Helvetica,sans-serif";

// Self-hosted from public/fonts (copied from @fontsource, OFL). Served by the app, never a third party.
const FONT_FACES: ReadonlyArray<readonly [family: string, weight: number, file: string]> = [
  ['Inter', 400, 'inter-latin-400-normal'],
  ['Inter', 500, 'inter-latin-500-normal'],
  ['Inter', 600, 'inter-latin-600-normal'],
  ['Urbanist', 500, 'urbanist-latin-500-normal'],
  ['Urbanist', 600, 'urbanist-latin-600-normal'],
  ['Urbanist', 700, 'urbanist-latin-700-normal'],
];

const httpsOrigin = (origin: string | null | undefined): string | null =>
  origin && /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(origin) ? origin : null;

/** @font-face rules on the app's own https origin; nothing without one (stacks fall back to system fonts). */
export const fontFaceHtml = (origin: string | null | undefined): string => {
  const o = httpsOrigin(origin);
  if (!o) return '';
  const rules = FONT_FACES.map(
    ([family, weight, file]) =>
      `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;src:url('${o}/fonts/${file}.woff2') format('woff2')}`,
  );
  return `<style>${rules.join('')}</style>`;
};

export const oneLine = (s: string, max?: number): string => {
  const t = s.replace(/[\x00-\x08\x0e-\x1f\x7f-\x9f\s]+/g, ' ').trim();
  return max !== undefined && t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export const present = (n: number | null, make: (n: number) => string): string[] => (n === null ? [] : [make(n)]);

export const fitFact = (fit: number): string => {
  const band = scoreBand(fit)?.text;
  const suffix = band ? ` (${band})` : '';
  return `Customer fit: ${fit}/100${suffix}`;
};

const EXACT = 'mso-line-height-rule:exactly';
const TABLE = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
const gradient = (deg: number): string => `background-image:linear-gradient(${deg}deg,#7f67f6 0%,#4da1ff 53%,#5dd9b3 100%)`;
const GRAD = gradient(88);

export const spacerHtml = (h: number): string =>
  `<table ${TABLE}><tr><td height="${h}" style="height:${h}px;line-height:${h}px;font-size:0;${EXACT}">&nbsp;</td></tr></table>`;

const clamp = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));

const barCell = (colour: string, extra: string, width?: string): string => {
  const widthAttr = width ? ` width="${width}"` : '';
  return `<td${widthAttr} height="6" bgcolor="${colour}" style="height:6px;line-height:6px;font-size:0;${EXACT};background:${colour}${extra}">&nbsp;</td>`;
};

export const scoreBarHtml = (value: number, track: string): string => {
  const v = clamp(value);
  const filled = v > 0 ? barCell(C.purple, `;${GRAD}`, `${v}%`) : '';
  const rest = v < 100 ? barCell(track, '') : '';
  return `<table ${TABLE}><tr>${filled}${rest}</tr></table>`;
};

export const eyebrowHtml = (text: string, colour: string = C.purpleText, size = 13): string =>
  `<div style="font-family:${FONT};font-size:${size}px;line-height:1.3;font-weight:600;text-transform:uppercase;letter-spacing:0.54px;color:${colour}">${e(text)}</div>`;

export const h1Html = (text: string, size = 30, href?: string, underline = true): string => {
  const decoration = underline ? 'underline' : 'none';
  const inner = href ? `<a href="${e(href)}" style="color:${C.dark};text-decoration:${decoration}">${e(text)}</a>` : e(text);
  return `<h1 style="margin:6px 0 4px;font-family:${FONT};font-size:${size}px;line-height:1.15;font-weight:700;color:${C.dark};word-break:break-word;overflow-wrap:anywhere">${inner}</h1>`;
};

export const h2Html = (text: string, colour: string = C.dark, size = 20): string =>
  `<h2 style="margin:0 0 12px;font-family:${FONT};font-size:${size}px;line-height:1.25;font-weight:700;color:${colour}">${e(text)}</h2>`;

export interface POptions {
  size?: number;
  colour?: string;
  margin?: string;
}

export const pHtml = (inner: string, { size = 15, colour = C.text, margin = '0 0 16px' }: POptions = {}): string =>
  `<p style="margin:${margin};font-family:${BODY_FONT};font-size:${size}px;line-height:1.55;color:${colour}">${inner}</p>`;

export const cardHtml = (inner: string, padding = '24px 20px'): string =>
  `<table ${TABLE} bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${C.border};border-radius:16px;border-collapse:separate"><tr><td style="padding:${padding}">${inner}</td></tr></table>`;

export const darkCardHtml = (inner: string, padding = '24px 20px', stripe = false): string =>
  `<table ${TABLE} bgcolor="${C.dark}" style="background:${C.dark};border-radius:16px;border-collapse:separate">` +
  (stripe
    ? `<tr><td height="3" bgcolor="${C.purple}" style="height:3px;line-height:3px;font-size:0;${EXACT};background:${C.purple};${GRAD};border-radius:16px 16px 0 0">&nbsp;</td></tr>`
    : '') +
  `<tr><td style="padding:${padding}">${inner}</td></tr></table>`;

export const buttonHtml = (href: string, label: string, variant: 'solid' | 'onDark' = 'solid'): string => {
  const bg = variant === 'solid' ? C.purpleText : '#ffffff';
  const fg = variant === 'solid' ? '#ffffff' : C.dark;
  return (
    `<table ${TABLE}><tr><td align="center" bgcolor="${bg}" style="background:${bg};border-radius:6px;mso-padding-alt:14px 22px">` +
    `<a href="${e(href)}" style="display:block;text-align:center;padding:14px 22px;font-family:${FONT};font-size:16px;font-weight:600;line-height:1.3;text-decoration:none;color:${fg}">${e(label)}</a></td></tr></table>`
  );
};

const fitCard = (score: number): string => {
  const v = clamp(score);
  return darkCardHtml(
    eyebrowHtml('Customer fit', C.onDark) +
      `<div style="padding-top:4px;font-family:${FONT};font-size:64px;line-height:1;font-weight:600;color:#ffffff">${v}<span style="font-family:${BODY_FONT};font-size:15px;font-weight:400;color:${C.onDark}">&nbsp;&nbsp;out of 100</span></div>` +
      spacerHtml(12) +
      scoreBarHtml(v, C.darkTrack) +
      spacerHtml(12) +
      `<div style="font-family:${FONT};font-size:16px;line-height:1.35;font-weight:500;color:#ffffff">${e(scoreBand(v)?.text ?? '')}</div>`,
  );
};

const tile = (label: string, score: number): string => {
  const v = clamp(score);
  return (
    `<table ${TABLE} bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${C.border};border-radius:16px;border-collapse:separate"><tr><td style="padding:16px 14px">` +
    `<div style="font-family:${FONT};font-size:15px;line-height:1.3;font-weight:600;color:${C.dark}">${e(label)}</div>` +
    `<div style="padding:6px 0 10px;font-family:${FONT};font-size:36px;line-height:1;font-weight:600;color:${C.dark}">${v}<span style="font-family:${BODY_FONT};font-size:13px;font-weight:400;color:${C.muted}">&nbsp;/100</span></div>` +
    scoreBarHtml(v, C.track) +
    '</td></tr></table>'
  );
};

const tilesRow = (tiles: string[]): string =>
  tiles.length === 2
    ? `<table ${TABLE}><tr><td width="50%" valign="top" style="padding-right:6px">${tiles[0]}</td><td width="50%" valign="top" style="padding-left:6px">${tiles[1]}</td></tr></table>`
    : (tiles[0] ?? '');

export interface Scores {
  fit: number | null;
  security: number | null;
  health: number | null;
}

export const scoreBlockHtml = ({ fit, security, health }: Scores): string =>
  [
    fit !== null ? fitCard(fit) : '',
    tilesRow([...(security !== null ? [tile('Security', security)] : []), ...(health !== null ? [tile('Website health', health)] : [])]),
  ]
    .filter(Boolean)
    .join(spacerHtml(12));

export const chipHtml = (text: string): string =>
  `<span style="display:inline-block;margin:0 6px 6px 0;padding:4px 10px;border:1px solid ${C.border};border-radius:50px;background:#ffffff;font-family:${FONT};font-size:13px;line-height:1.2;font-weight:600;color:${C.text}">${e(text)}</span>`;

export const pillHtml = (text: string, kind: 'fail' | 'check'): string => {
  const look = kind === 'fail' ? `background:${C.fail};border:1px solid ${C.fail};color:#ffffff` : `background:#ffffff;border:1px solid ${C.purple};color:${C.purpleText}`;
  return `<span style="display:inline-block;margin:0 6px 0 0;padding:5px 12px;border-radius:50px;${look};font-family:${FONT};font-size:12px;line-height:1.2;font-weight:600;text-transform:uppercase;letter-spacing:0.36px">${e(text)}</span>`;
};

export const fieldsHtml = (rows: [label: string, valueHtml: string][]): string =>
  `<table ${TABLE}>${rows
    .map(([label, value], i) => {
      const border = i === rows.length - 1 ? '' : `border-bottom:1px solid ${C.border}`;
      return (
        `<tr><td style="padding:10px 0;${border}">` +
        `<div style="font-family:${FONT};font-size:11px;line-height:1.3;font-weight:700;text-transform:uppercase;letter-spacing:0.54px;color:${C.muted}">${e(label)}</div>` +
        `<div style="padding-top:3px;font-family:${BODY_FONT};font-size:15px;line-height:1.45;font-weight:500;color:${C.dark};word-break:break-word">${value}</div></td></tr>`
      );
    })
    .join('')}</table>`;

export const linkHtml = (href: string, text: string, size?: number): string => {
  const sizeStyle = size ? `;font-family:${FONT};font-size:${size}px;font-weight:600` : '';
  return `<a href="${e(href)}" style="color:${C.purpleText};text-decoration:underline;word-break:break-all${sizeStyle}">${e(text)}</a>`;
};

export const numberedHtml = (items: string[]): string =>
  `<table ${TABLE}>${items
    .map((t, i) => {
      const b = i === items.length - 1 ? '' : `border-bottom:1px solid ${C.border};`;
      return (
        `<tr><td width="40" valign="top" style="width:40px;padding:12px 0;${b}"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>` +
        `<td width="28" height="28" align="center" valign="middle" bgcolor="${C.dark}" style="width:28px;height:28px;background:${C.dark};border-radius:14px;font-family:${FONT};font-size:14px;line-height:28px;font-weight:600;color:#ffffff">${i + 1}</td></tr></table></td>` +
        `<td valign="middle" style="padding:12px 0;${b}font-family:${BODY_FONT};font-size:15px;line-height:1.45;font-weight:600;color:${C.dark}">${e(t)}</td></tr>`
      );
    })
    .join('')}</table>`;

export const ideaRowsHtml = (items: string[]): string =>
  `<table ${TABLE}>${items
    .map(
      (t, i) =>
        (i ? `<tr><td colspan="2" height="8" style="height:8px;line-height:8px;font-size:0;${EXACT}">&nbsp;</td></tr>` : '') +
        `<tr><td width="4" bgcolor="${C.purple}" style="width:4px;background:${C.purple};${gradient(180)};font-size:0;line-height:0;${EXACT}">&nbsp;</td>` +
        `<td bgcolor="${C.tint}" style="background:${C.tint};padding:12px 14px;font-family:${FONT};font-size:16px;line-height:1.3;font-weight:600;color:${C.dark}">${e(t)}</td></tr>`,
    )
    .join('')}</table>`;

export const quoteHtml = (text: string): string =>
  `<table ${TABLE}><tr><td width="4" bgcolor="${C.purple}" style="width:4px;background:${C.purple};font-size:0;line-height:0;${EXACT}">&nbsp;</td>` +
  `<td style="padding:2px 0 2px 14px;font-family:${FONT};font-size:19px;line-height:1.4;font-weight:500;color:${C.dark};word-break:break-word">&ldquo;${e(text)}&rdquo;</td></tr></table>`;

export const footerHtml = (strong: string, ...lines: string[]): string =>
  `<p style="margin:0;font-family:${BODY_FONT};font-size:12px;line-height:1.6;color:${C.muted}">` +
  `<span style="font-family:${FONT};font-size:13px;font-weight:700;color:${C.muted}">${e(strong)}</span><br>${lines.map(e).join('<br>')}</p>`;

export interface ShellInput {
  title: string;
  preheader: string;
  tag: string;
  blocks: string[];
  footer: string;
  /** The app's public https origin, for the self-hosted fonts and the header wordmark. */
  fontOrigin?: string | null;
}

// 2x PNG of the app header lockup (icon + Urbanist "Offshorly"), on a baked-in C.dark background so Gmail dark mode cannot hide it; live text without an https origin.
const WORDMARK_W = 125;
const WORDMARK_H = 44;
const brandHtml = (origin: string | null | undefined): string => {
  const o = httpsOrigin(origin);
  return o
    ? `<img src="${o}/offshorly-wordmark.png" width="${WORDMARK_W}" height="${WORDMARK_H}" alt="Offshorly" style="display:block;border:0;width:${WORDMARK_W}px;height:${WORDMARK_H}px;font-family:${FONT};font-size:18px;line-height:${WORDMARK_H}px;font-weight:600;color:#ffffff">`
    : 'Offshorly';
};

const PREHEADER_PAD = '&zwnj;&nbsp;'.repeat(30);

export const shellHtml = ({ title, preheader, tag, blocks, footer, fontOrigin }: ShellInput): string =>
  [
    '<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">',
    `<title>${e(title)}</title>`,
    fontFaceHtml(fontOrigin),
    '<!--[if mso]><style>body,table,td,p,div,span,a,h1,h2,h3{font-family:Arial,Helvetica,sans-serif !important}</style><![endif]-->',
    '</head>',
    `<body style="margin:0;padding:0;background:${C.tint};-webkit-text-size-adjust:100%">`,
    `<div style="display:none;mso-hide:all;max-height:0;overflow:hidden;opacity:0;color:${C.tint}">${e(preheader)}${PREHEADER_PAD}</div>`,
    `<table ${TABLE} style="background:${C.tint}"><tr><td align="center" style="padding:24px 12px">`,
    '<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->',
    `<table ${TABLE} style="max-width:600px">`,
    `<tr><td bgcolor="${C.dark}" style="background:${C.dark};border-radius:16px 16px 0 0;padding:16px 20px"><table ${TABLE}><tr>`,
    `<td style="font-family:${FONT};font-size:20px;line-height:1.2;font-weight:700;color:#ffffff">${brandHtml(fontOrigin)}</td>`,
    `<td align="right" style="font-family:${FONT};font-size:12px;line-height:1.2;font-weight:600;text-transform:uppercase;letter-spacing:0.54px;color:${C.onDark}">${e(tag)}</td>`,
    '</tr></table></td></tr>',
    `<tr><td height="4" bgcolor="${C.purple}" style="height:4px;line-height:4px;font-size:0;${EXACT};background:${C.purple};${GRAD}">&nbsp;</td></tr>`,
    `<tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${C.border};border-top:0;border-radius:0 0 16px 16px;padding:28px 20px 24px">${blocks[0] ?? ''}</td></tr>`,
    ...blocks.slice(1).map((b) => `<tr><td style="padding-top:12px">${b}</td></tr>`),
    `<tr><td style="padding-top:28px"><table ${TABLE}><tr><td align="center" style="border-top:1px solid ${C.border};padding:20px 20px 0;text-align:center">${footer}</td></tr></table></td></tr>`,
    '</table>',
    '<!--[if mso]></td></tr></table><![endif]-->',
    '</td></tr></table></body></html>',
  ].join('');
