// Form helpers: URL normalisation and request building. Pure.
import { EMAIL_MAX, EMAIL_RE } from '../../shared/email.js';
import { isIndustryId } from '../../shared/industries.js';
import { isRegion, type AuditStartBody, type IndustryId, type Region, type TeamSize } from '../../shared/types.js';

export interface FormValues {
  url: string;
  /** '' = "Not sure": the AI works it out from the site. */
  industry: IndustryId | '';
  businessType: string;
  timeSink: string;
  teamSize: TeamSize | '';
  /** [] = "Not sure / prefer not to say". */
  region: Region[];
  tools: string;
  email: string;
  name: string;
  marketingOptIn: boolean;
}

export const EMPTY_FORM: FormValues = {
  url: '',
  industry: '',
  businessType: '',
  timeSink: '',
  teamSize: '',
  region: [],
  tools: '',
  email: '',
  name: '',
  marketingOptIn: false,
};

export const LIMITS = {
  url: 500,
  businessType: 100,
  timeSink: 200,
  tools: 150,
  email: EMAIL_MAX,
  name: 100,
} as const;

const TEAM_SIZES: ReadonlySet<TeamSize> = new Set<TeamSize>(['1-10', '11-50', '51-200', '200+']);

export type UrlCheck = { ok: true; url: string } | { ok: false; reason: 'empty' | 'invalid' };

/** Adds https:// if missing and checks the result looks like a public web address. */
export const normaliseUrlInput = (raw: string): UrlCheck => {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (trimmed.length > LIMITS.url || /\s/.test(trimmed)) return { ok: false, reason: 'invalid' };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false, reason: 'invalid' };
  const host = parsed.hostname;
  // Needs a dot and a plausible top-level part; the server does the real (SSRF-safe) checks.
  if (!host.includes('.') || host.endsWith('.') || host.startsWith('.')) return { ok: false, reason: 'invalid' };
  return { ok: true, url: parsed.toString() };
};

export type EmailCheck = { ok: true; email: string } | { ok: false; reason: 'empty' | 'invalid' };

/** Same syntax rule as the server (shared/email.ts); the server still does the deliverability checks. */
export const checkEmailInput = (raw: string): EmailCheck => {
  const email = raw.trim();
  if (!email) return { ok: false, reason: 'empty' };
  if (email.length > EMAIL_MAX || !EMAIL_RE.test(email)) return { ok: false, reason: 'invalid' };
  return { ok: true, email };
};

const MISTYPED_COM = /\.(con|cmo|ocm|vom|xom|comm)$/;
export const TYPO_DOMAINS: ReadonlyMap<string, string> = new Map([
  ['gmial.com', 'gmail.com'],
  ['gmai.com', 'gmail.com'],
  ['gamil.com', 'gmail.com'],
  ['gmaill.com', 'gmail.com'],
  ['gmal.com', 'gmail.com'],
  ['gmil.com', 'gmail.com'],
  ['gnail.com', 'gmail.com'],
  ['gmaul.com', 'gmail.com'],
  ['gmali.com', 'gmail.com'],
  ['gmailc.com', 'gmail.com'],
  ['gmail.co', 'gmail.com'],
  ['gmail.cm', 'gmail.com'],
  ['gmail.om', 'gmail.com'],
  ['hotmial.com', 'hotmail.com'],
  ['hotmal.com', 'hotmail.com'],
  ['hotmil.com', 'hotmail.com'],
  ['hotmai.com', 'hotmail.com'],
  ['hotmaill.com', 'hotmail.com'],
  ['homail.com', 'hotmail.com'],
  ['hotail.com', 'hotmail.com'],
  ['hotmail.co', 'hotmail.com'],
  ['hotmail.cm', 'hotmail.com'],
  ['hotmail.om', 'hotmail.com'],
  ['yaho.com', 'yahoo.com'],
  ['yahooo.com', 'yahoo.com'],
  ['yhoo.com', 'yahoo.com'],
  ['yahou.com', 'yahoo.com'],
  ['yaoo.com', 'yahoo.com'],
  ['yahoo.co', 'yahoo.com'],
  ['yahoo.cm', 'yahoo.com'],
  ['yahoo.om', 'yahoo.com'],
  ['outlok.com', 'outlook.com'],
  ['outloo.com', 'outlook.com'],
  ['outlokk.com', 'outlook.com'],
  ['outook.com', 'outlook.com'],
  ['outlool.com', 'outlook.com'],
  ['outlook.co', 'outlook.com'],
  ['outlook.cm', 'outlook.com'],
  ['outlook.om', 'outlook.com'],
  ['iclod.com', 'icloud.com'],
  ['icoud.com', 'icloud.com'],
  ['iclould.com', 'icloud.com'],
  ['icload.com', 'icloud.com'],
  ['icloud.co', 'icloud.com'],
  ['icloud.cm', 'icloud.com'],
  ['icloud.om', 'icloud.com'],
]);

export const suggestEmail = (raw: string): string | null => {
  const checked = checkEmailInput(raw);
  if (!checked.ok) return null;
  const at = checked.email.lastIndexOf('@');
  const local = checked.email.slice(0, at);
  const domain = checked.email.slice(at + 1).toLowerCase();
  const fixed = domain.replace(MISTYPED_COM, '.com');
  const suggestion = TYPO_DOMAINS.get(fixed) ?? (fixed === domain ? null : fixed);
  return suggestion && `${local}@${suggestion}`;
};

export const splitTools = (tools: string): string[] =>
  tools
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

export const toggleTool = (tools: string, name: string, max: number = LIMITS.tools): string | null => {
  const list = splitTools(tools);
  const next = list.includes(name) ? list.filter((t) => t !== name) : [...list, name];
  const joined = next.join(', ');
  return joined.length > max ? null : joined;
};

const clip = (v: string, max: number): string => v.trim().slice(0, max);

/**
 * Builds the API body. Blank optional fields are left out, never replaced by defaults.
 * `name` is sent only when non-blank and `marketingOptIn` only when ticked.
 */
export const buildRequest = (values: FormValues, url: string): AuditStartBody => {
  const req: AuditStartBody = { url, email: values.email.trim() };
  const name = clip(values.name, LIMITS.name);
  if (name) req.name = name;
  if (values.marketingOptIn === true) req.marketingOptIn = true;
  if (values.industry && isIndustryId(values.industry)) req.industry = values.industry;
  const businessType = clip(values.businessType, LIMITS.businessType);
  if (businessType) req.businessType = businessType;
  const timeSink = clip(values.timeSink, LIMITS.timeSink);
  if (timeSink) req.timeSink = timeSink;
  if (values.teamSize && TEAM_SIZES.has(values.teamSize)) req.teamSize = values.teamSize;
  const region = values.region.filter(isRegion);
  if (region.length) req.region = region;
  const tools = clip(values.tools, LIMITS.tools);
  if (tools) req.tools = tools;
  return req;
};
