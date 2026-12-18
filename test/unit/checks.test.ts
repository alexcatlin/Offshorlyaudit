import { describe, expect, it } from 'vitest';
import type { CheckId, CheckResult } from '../../shared/types.js';
import { buildSection } from '../../server/checks/score.js';
import { scoreChecks } from '../../shared/checks.js';
import { securityChecks, checkCookies, checkCsp, checkDisclosure, checkFrame, checkMixed, findMixedContent } from '../../server/checks/security.js';
import { healthChecks, blockedBots, AI_BOTS, checkBlockingScripts, checkCanonical, checkPageTitles, checkQuestions, checkRobotsOpen, checkTtfb, jsonLdTypes } from '../../server/checks/health.js';
import { checkDmarc, checkSpf, domainCandidates, emailChecks } from '../../server/checks/dns.js';
import type { ResolveTxt } from '../../server/checks/dns.js';
import { pageSpeedChecks, runPageSpeed, withPageSpeed } from '../../server/checks/pagespeed.js';
import { fetchCheckInputs, robotsListsSitemap } from '../../server/checks/extras.js';
import { createFetchSafe } from '../../server/site/fetchSafe.js';
import { fixture, mockFetch, mockResolve } from './_siteMock.js';

const blockedAiBots = (b: string) => blockedBots(b, AI_BOTS);
const byId = (checks: CheckResult[]) => Object.fromEntries(checks.map((c) => [c.id, c])) as Record<CheckId, CheckResult>;

describe('score', () => {
  it('weights pass 1 / warn 0.5 / fail 0 and excludes info', () => {
    // sec-https w3 pass, sec-hsts w2 warn, sec-frame w1 fail, sec-csp info (excluded)
    const checks: CheckResult[] = [
      { id: 'sec-https', status: 'pass', detail: '' },
      { id: 'sec-hsts', status: 'warn', detail: '' },
      { id: 'sec-frame', status: 'fail', detail: '' },
      { id: 'sec-csp', status: 'info', detail: '' },
    ];
    // (3 + 1 + 0) / 6 = 0.6667
    expect(scoreChecks(checks)).toBe(67);
    expect(buildSection(checks).score).toBe(67);
  });
  it('null when nothing is scorable', () => {
    expect(scoreChecks([])).toBeNull();
    expect(scoreChecks([{ id: 'sec-csp', status: 'info', detail: '' }])).toBeNull();
  });
  it('uses fractional weights (wp-version-exposed 0.5)', () => {
    expect(
      scoreChecks([
        { id: 'wp-version-exposed', status: 'fail', detail: '' },
        { id: 'sec-frame', status: 'pass', detail: '' },
      ]),
    ).toBe(67);
  });
});

describe('security checks', () => {
  const offshorlyHeaders = {
    server: 'nginx-rc',
    'content-type': 'text/html; charset=UTF-8',
    'x-frame-options': 'SAMEORIGIN',
    'x-xss-protection': '1; mode=block',
    'x-content-type-options': 'nosniff',
  };

  it('offshorly-like headers: sec-frame pass (SAMEORIGIN), sec-csp fail', () => {
    const r = byId(
      securityChecks({
        home: { finalUrl: 'https://offshorly.com/', headers: offshorlyHeaders, setCookies: [], html: fixture('html/offshorly-home.html') },
        httpProbe: { finalUrl: 'https://offshorly.com/' },
      }),
    );
    expect(r['sec-frame']).toMatchObject({ status: 'pass', detail: 'X-Frame-Options is SAMEORIGIN.' });
    expect(r['sec-csp'].status).toBe('fail');
    expect(r['sec-https'].status).toBe('pass');
    expect(r['sec-redirect'].status).toBe('pass');
    expect(r['sec-hsts'].status).toBe('fail');
    expect(r['sec-nosniff'].status).toBe('pass');
    expect(r['sec-referrer'].status).toBe('warn');
    expect(r['sec-cookies'].status).toBe('pass');
    expect(r['sec-disclosure'].status).toBe('pass');
  });

  it('plain-HTTP site: https fail, redirect fail, hsts fail, mixed info', () => {
    const r = byId(
      securityChecks({ home: { finalUrl: 'http://a.test/', headers: {}, setCookies: [], html: '' }, httpProbe: { finalUrl: 'http://a.test/' } }),
    );
    expect(r['sec-https'].status).toBe('fail');
    expect(r['sec-redirect'].status).toBe('fail');
    expect(r['sec-hsts'].status).toBe('fail');
    expect(r['sec-mixed'].status).toBe('info');
  });

  it('redirect probe failure → info; full headers → pass', () => {
    const r = byId(
      securityChecks({
        home: {
          finalUrl: 'https://a.test/',
          headers: {
            'strict-transport-security': 'max-age=31536000',
            'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
            'referrer-policy': 'strict-origin-when-cross-origin',
            'x-content-type-options': 'nosniff',
          },
          setCookies: ['sid=1; Secure; HttpOnly; SameSite=Lax'],
          html: '<img src="https://a.test/x.png">',
        },
        httpProbe: null,
      }),
    );
    expect(r['sec-redirect'].status).toBe('info');
    for (const id of ['sec-hsts', 'sec-csp', 'sec-frame', 'sec-referrer', 'sec-cookies', 'sec-mixed', 'sec-nosniff'] as const) {
      expect(r[id].status, id).toBe('pass');
    }
  });

  it('hsts max-age=0 fails; report-only CSP warns', () => {
    const r = byId(
      securityChecks({
        home: { finalUrl: 'https://a.test/', headers: { 'strict-transport-security': 'max-age=0', 'content-security-policy-report-only': "default-src 'self'" }, setCookies: [], html: '' },
        httpProbe: null,
      }),
    );
    expect(r['sec-hsts'].status).toBe('fail');
    expect(r['sec-csp']).toMatchObject({ status: 'warn', detail: expect.stringMatching(/report-only/) });
  });

  it('cookies, disclosure, frame edge cases', () => {
    expect(checkCookies(['a=1; Secure', 'b=2; Secure; SameSite=None']).status).toBe('warn');
    expect(checkDisclosure({ server: 'Apache/2.4.57', 'x-powered-by': 'PHP/8.1.2' })).toMatchObject({ status: 'warn' });
    expect(checkDisclosure({ server: 'cloudflare' }).status).toBe('pass');
    expect(checkFrame({}).status).toBe('fail');
    expect(checkFrame({ 'x-frame-options': 'ALLOW-FROM https://x' }).status).toBe('fail');
    // Echoed header values are sanitised.
    expect(checkDisclosure({ server: 'Apache/2.4 <script>alert(1)</script>' }).detail).not.toMatch(/[<>]/);
    expect(checkDisclosure({ server: 'vulnerable-server/1.0' }).detail).toBe('Response headers show software versions (Server: (value not shown)).');
  });

  const csp = (v: string) => checkCsp({ 'content-security-policy': v }, '');
  const meta = (v: string) => `<html><head><meta http-equiv="Content-Security-Policy" content="${v}"></head><body></body></html>`;

  it('csp: strong policies pass', () => {
    for (const v of [
      "default-src 'self'",
      "script-src 'self' https://cdn.example.com; object-src 'none'",
      "script-src 'nonce-abc' 'unsafe-inline'",
      "script-src 'sha256-xyz=' 'unsafe-inline'",
      "script-src 'nonce-a' 'strict-dynamic' https: 'unsafe-inline'; object-src 'none'",
      "default-src 'self'; script-src 'self' blob:",
      "default-src *; script-src 'self'",
      "frame-ancestors 'self', default-src 'self'",
      'script-src *.example.com https://*.cdn.com',
    ]) {
      expect(csp(v), v).toMatchObject({ status: 'pass', detail: 'Content-Security-Policy limits where scripts can run from.' });
    }
  });

  it('csp: weak policies warn with the reason', () => {
    const cases: [string, RegExp][] = [
      ["script-src 'self' 'unsafe-inline'", /inline/],
      ["default-src * 'unsafe-inline'", /inline/],
      ["script-src 'self' 'unsafe-eval'", /unsafe-eval/],
      ["script-src 'nonce-a' 'unsafe-eval'", /unsafe-eval/],
      ['script-src https:', /any site/],
      ["script-src 'self' data:", /data: URLs/],
      ['script-src https://*', /any site/],
      ['script-src https://*/js/', /any site/],
      ["default-src 'self'; script-src *", /any site/],
      ['upgrade-insecure-requests', /does not restrict scripts/],
      ["frame-ancestors 'self'", /does not restrict scripts/],
    ];
    for (const [v, re] of cases) expect(csp(v), v).toMatchObject({ status: 'warn', detail: expect.stringMatching(re) });
  });

  it('csp: none fails, report-only warns, meta tag counts', () => {
    expect(checkCsp({}, '').status).toBe('fail');
    expect(checkCsp({ 'content-security-policy-report-only': "default-src 'self'" }, '').status).toBe('warn');
    expect(checkCsp({}, meta("default-src 'self'"))).toMatchObject({ status: 'pass', detail: expect.stringMatching(/page's Content-Security-Policy tag/) });
    expect(checkCsp({}, `<head><!-- ${meta("default-src 'self'")} --></head>`).status).toBe('fail');
    expect(checkCsp({}, meta("script-src 'unsafe-inline'")).status).toBe('warn');
    expect(checkCsp({}, `<head><meta http-equiv="Content-Security-Policy" content="script-src *"><meta http-equiv="content-security-policy" content="script-src 'self'"></head>`).status).toBe('pass');
  });

  it('csp: header and meta tag are both enforced', () => {
    expect(checkCsp({ 'content-security-policy': "frame-ancestors 'self'" }, meta("script-src 'self'"))).toMatchObject({
      status: 'pass',
      detail: expect.stringMatching(/^Content-Security-Policy limits/),
    });
  });

  it('csp: warn reason comes from the policy that sets a script rule', () => {
    expect(checkCsp({ 'content-security-policy': "frame-ancestors 'self'" }, meta("script-src 'self' 'unsafe-inline'"))).toMatchObject({
      status: 'warn',
      detail: expect.stringMatching(/inline/),
    });
  });

  it('frame: wide-open frame-ancestors fails and overrides X-Frame-Options', () => {
    for (const v of ['frame-ancestors *', 'frame-ancestors https:', 'frame-ancestors https://*', "frame-ancestors 'self' *"]) {
      expect(checkFrame({ 'content-security-policy': v, 'x-frame-options': 'DENY' }).status, v).toBe('fail');
    }
  });

  it('frame: restrictive frame-ancestors passes', () => {
    for (const v of ["frame-ancestors 'none'", "frame-ancestors 'self' https://p.example", 'frame-ancestors', "frame-ancestors *, frame-ancestors 'self'"]) {
      expect(checkFrame({ 'content-security-policy': v }).status, v).toBe('pass');
    }
  });

  it('frame: report-only frame-ancestors ignored', () => {
    const h = { 'content-security-policy-report-only': "frame-ancestors 'none'" };
    expect(checkFrame(h).status).toBe('fail');
    expect(checkFrame({ ...h, 'x-frame-options': 'SAMEORIGIN' }).status).toBe('pass');
  });

  it('frame: X-Frame-Options values', () => {
    expect(checkFrame({ 'x-frame-options': 'DENY' }).status).toBe('pass');
    expect(checkFrame({ 'x-frame-options': 'SAMEORIGIN' }).status).toBe('pass');
    expect(checkFrame({ 'x-frame-options': 'SAMEORIGIN, SAMEORIGIN' }).status).toBe('pass');
    expect(checkFrame({ 'x-frame-options': 'ALLOWALL' }).status).toBe('fail');
    expect(checkFrame({ 'x-frame-options': 'ALLOW-FROM https://deny.example' }).status).toBe('fail');
  });

  it('mixed content finds http:// on img, script, iframe, stylesheet, srcset; ignores anchors', () => {
    const found = findMixedContent(
      '<img src="http://a/x.png"><script src="http://a/x.js"></script><iframe src="http://a/f"></iframe>' +
        '<link rel="stylesheet" href="http://a/s.css"><img src="https://ok" srcset="http://a/1.png 1x"><a href="http://a/page">x</a><!-- <img src="http://c"> -->',
    );
    expect(found).toHaveLength(5);
  });
});

describe('health checks', () => {
  const wp = fixture('html/wp-classic.html');
  const base = {
    html: wp,
    headers: { 'content-encoding': 'br' },
    title: 'Harbour Accountants | Bookkeeping and tax for small firms',
    description: '',
    text: 'Do you need help with VAT?\nWhat do we charge?\nHow fast?',
    wordCount: 320,
    ttfbMs: 400,
    bytes: 50_000,
  };

  it('ttfb fallback is labelled and never fails', () => {
    expect(checkTtfb(400).status).toBe('pass');
    expect(checkTtfb(1500).status).toBe('warn');
    expect(checkTtfb(2500)).toMatchObject({ status: 'warn', detail: expect.stringMatching(/our server in Germany/) });
  });

  it('representative results from fixture HTML', () => {
    const r = byId(
      healthChecks({
        home: base,
        pages: [{ text: 'Who do you work with?' }],
        fetches: { robots: { status: 200, body: 'User-agent: *\nDisallow: /wp-admin/\nSitemap: https://harbour.example/sitemap.xml', usable: true }, sitemap: null },
      }),
    );
    expect(r['seo-title'].status).toBe('pass');
    expect(r['seo-description'].status).toBe('pass');
    expect(r['seo-h1'].status).toBe('pass');
    expect(r['seo-indexable'].status).toBe('pass');
    expect(r['seo-content'].status).toBe('pass');
    expect(r['seo-sitemap'].status).toBe('pass');
    expect(r['seo-canonical'].status).toBe('pass');
    expect(r['seo-og'].status).toBe('warn'); // title, no image
    expect(r['seo-alt']).toMatchObject({ status: 'warn', detail: '2 of 3 images on the homepage have a description (alt text).' });
    expect(r['geo-bots'].status).toBe('pass');
    expect(r['geo-nojs'].status).toBe('pass');
    expect(r['geo-structured'].status).toBe('pass');
    expect(r['geo-questions'].status).toBe('pass');
    expect(r['spd-ttfb'].status).toBe('pass');
    expect(r['spd-viewport'].status).toBe('pass');
    expect(r['spd-compression'].status).toBe('pass');
    expect(r['spd-html-size'].status).toBe('pass');
    expect(r['spd-blocking-scripts']).toMatchObject({ status: 'fail', detail: expect.stringMatching(/^6 script/) });
  });

  it('failing cases', () => {
    const r = byId(
      healthChecks({
        home: { html: '<html><head><meta name="robots" content="noindex,follow"></head><body><h1>a</h1><h1>b</h1></body></html>', headers: {}, title: '', description: '', text: '', wordCount: 40, ttfbMs: 2500, bytes: 600 * 1024 },
        pages: [],
        fetches: { robots: { status: 200, body: 'User-agent: *\nDisallow: /', usable: true }, sitemap: { status: 404, body: '', usable: false } },
      }),
    );
    expect(r['seo-title'].status).toBe('fail');
    expect(r['seo-description'].status).toBe('fail');
    expect(r['seo-h1'].status).toBe('warn');
    expect(r['seo-indexable'].status).toBe('fail');
    expect(r['seo-content'].status).toBe('fail');
    expect(r['seo-sitemap'].status).toBe('fail');
    expect(r['seo-canonical'].status).toBe('warn');
    expect(r['seo-og'].status).toBe('fail');
    expect(r['seo-alt'].status).toBe('pass');
    expect(r['geo-bots'].status).toBe('fail');
    expect(r['geo-nojs'].status).toBe('warn');
    expect(r['geo-structured'].status).toBe('fail');
    expect(r['geo-questions'].status).toBe('fail');
    expect(r['spd-ttfb'].status).toBe('warn');
    expect(r['spd-viewport'].status).toBe('fail');
    expect(r['spd-compression'].status).toBe('warn');
    expect(r['spd-html-size'].status).toBe('fail');
  });

  it('X-Robots-Tag noindex fails seo-indexable; sitemap.xml with <urlset passes', () => {
    const r = byId(
      healthChecks({
        home: { ...base, headers: { 'x-robots-tag': 'noindex' } },
        pages: [],
        fetches: { robots: null, sitemap: { status: 200, body: '<?xml version="1.0"?><urlset></urlset>', usable: true } },
      }),
    );
    expect(r['seo-indexable'].status).toBe('fail');
    expect(r['seo-sitemap'].status).toBe('pass');
  });

  it('geo-bots: specific groups override *, Allow: / reopens', () => {
    expect(blockedAiBots('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /')).toEqual(['GPTBot']);
    expect(blockedAiBots('User-agent: *\nDisallow: /\n\nUser-agent: ClaudeBot\nAllow: /')).toEqual(['GPTBot', 'OAI-SearchBot', 'PerplexityBot', 'Google-Extended']);
    expect(blockedAiBots('User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /*')).toEqual(['GPTBot', 'ClaudeBot']);
    expect(blockedAiBots('User-agent: *\nDisallow: /private/')).toEqual([]);
    expect(blockedAiBots('User-agent: *\nDisallow: /\nAllow: /')).toEqual([]);
  });

  it('robots.txt parsing stays linear on 500 KB hostile bodies (ReDoS regression)', () => {
    const bodies = ['#'.repeat(500_000) + '\rx', 'a:' + ' '.repeat(500_000) + 'x\r', '\n'.repeat(500_000) + 'x', 'User-agent: *\r\nDisallow: /\r\n# ' + 'x'.repeat(500_000)];
    const start = performance.now();
    for (const b of bodies) {
      blockedBots(b, AI_BOTS);
      robotsListsSitemap(b);
    }
    expect(performance.now() - start).toBeLessThan(500);
    expect(blockedBots(bodies[3]!, AI_BOTS)).toEqual([...AI_BOTS]);
    expect(robotsListsSitemap('User-agent: *\n  Sitemap : https://a.b/s.xml')).toBe(true);
    expect(robotsListsSitemap('Sitemap:\n# sitemap: x')).toBe(false);
  });

  it('blockedBots generalises to search bots; seo-robots passes without robots.txt', () => {
    expect(blockedBots('User-agent: Googlebot\nDisallow: /', ['Googlebot', 'Bingbot'])).toEqual(['Googlebot']);
    expect(blockedBots('User-agent: *\nDisallow: /', ['Googlebot', 'Bingbot'])).toEqual(['Googlebot', 'Bingbot']);
    expect(checkRobotsOpen(null).status).toBe('pass');
    expect(checkRobotsOpen({ status: 200, body: 'User-agent: *\nDisallow: /private/', usable: true }).status).toBe('pass');
    expect(checkRobotsOpen({ status: 200, body: 'User-agent: *\nDisallow: /', usable: true })).toMatchObject({
      status: 'fail',
      detail: 'robots.txt closes the whole site to Googlebot and Bingbot.',
    });
    expect(checkRobotsOpen({ status: 200, body: 'User-agent: Bingbot\nDisallow: /', usable: true }).detail).toMatch(/to Bingbot\.$/);
  });

  it('seo-canonical warns on another host; same host and www variants pass', () => {
    const tag = (href: string) => `<head><link rel="canonical" href="${href}"></head>`;
    const url = 'https://example.com/';
    expect(checkCanonical(tag('https://staging.dev.example/'), url)).toMatchObject({ status: 'warn', detail: expect.stringContaining('staging.dev.example') });
    expect(checkCanonical(tag('https://example.com/'), url).status).toBe('pass');
    expect(checkCanonical(tag('https://www.example.com/'), url).status).toBe('pass');
    expect(checkCanonical(tag('https://example.com/'), 'https://www.example.com/').status).toBe('pass');
    expect(checkCanonical(tag('/'), url).status).toBe('pass');
    expect(checkCanonical('<head></head>', url).status).toBe('warn');
  });

  it('seo-page-titles: skipped with one page, warns on missing or shared titles', () => {
    expect(checkPageTitles(['Home'])).toBeNull();
    expect(checkPageTitles(['Home', 'About', 'Contact'])?.status).toBe('pass');
    expect(checkPageTitles(['Home', 'Home'])).toMatchObject({ status: 'warn', detail: 'Of 2 pages we read, 1 repeats another page\'s title.' });
    expect(checkPageTitles(['Home', ''])).toMatchObject({ status: 'warn', detail: 'Of 2 pages we read, 1 without a title.' });
    const base = { html: '', headers: {}, title: 'Home', description: '', text: '', wordCount: 0, ttfbMs: 0, bytes: 0 };
    const ids = (pages: { text: string; title?: string }[]) =>
      healthChecks({ home: base, pages, fetches: { robots: null, sitemap: null } }).map((c) => c.id);
    expect(ids([])).not.toContain('seo-page-titles');
    expect(ids([{ text: '', title: 'About' }])).toContain('seo-page-titles');
  });

  it('geo-structured echoes only schema-like type names', () => {
    const html = '<script type="application/ld+json">{"@type":["<img src=x>","Article"]}</script>';
    const r = byId(healthChecks({ home: { html, headers: {}, title: '', description: '', text: '', wordCount: 0, ttfbMs: 0, bytes: 0 }, pages: [], fetches: { robots: null, sitemap: null } }));
    expect(r['geo-structured']).toMatchObject({ status: 'warn', detail: 'Structured data is present (Article) but does not describe the business.' });
  });

  it('JSON-LD types from @graph and arrays; invalid JSON ignored', () => {
    expect(jsonLdTypes('<script type="application/ld+json">{"@graph":[{"@type":["Organization","Thing"]}]}</script><script type="application/ld+json">{bad</script>')).toEqual(['Organization', 'Thing']);
  });

  it('blocking scripts ignore async, defer and module', () => {
    expect(
      checkBlockingScripts('<head><script src="a.js"></script><script async src="b.js"></script><script defer src="c.js"></script><script type="module" src="d.js"></script></head>'),
    ).toMatchObject({ status: 'pass', detail: expect.stringMatching(/^1 script/) });
  });

  it('blocking scripts wording by count', () => {
    const scripts = (n: number) => `<head>${'<script src="a.js"></script>'.repeat(n)}</head>`;
    expect(checkBlockingScripts(scripts(0)).detail).toBe('No script files in the page head hold up the page.');
    expect(checkBlockingScripts(scripts(1)).detail).toMatch(/^1 script file in the page head loads before/);
    expect(checkBlockingScripts(scripts(2)).detail).toMatch(/^2 script files in the page head load before/);
    expect(checkBlockingScripts(scripts(2)).detail).not.toMatch(/block rendering/);
    expect(checkBlockingScripts(scripts(3)).detail).toMatch(/^3 script files in the page head block rendering/);
  });

  it('singular and plural wording for cookies, mixed content and questions', () => {
    expect(checkCookies(['a=1; Secure; SameSite=Lax']).detail).toBe('The 1 cookie set by the homepage is Secure and SameSite.');
    expect(checkCookies(['a=1; Secure; SameSite=Lax', 'b=2; Secure; SameSite=Lax']).detail).toMatch(/^All 2 cookies set .* are Secure/);
    expect(checkCookies(['a=1']).detail).toBe('1 of 1 cookie set by the homepage lacks the Secure or SameSite flag.');
    expect(checkCookies(['a=1', 'b=2; Secure; SameSite=Lax']).detail).toBe('1 of 2 cookies set by the homepage lacks the Secure or SameSite flag.');
    expect(checkMixed('<img src="http://a/x.png">', true).detail).toMatch(/^1 file on the homepage .* loads over plain http/);
    expect(checkMixed('<img src="http://a/x.png"><script src="http://a/x.js"></script>', true).detail).toMatch(/^2 files on the homepage .* load over/);
    expect(checkQuestions([], ['What do we do?']).detail).toMatch(/^1 question-style line across/);
    expect(checkQuestions([], ['What do we do?', 'Who are we?']).detail).toMatch(/^2 question-style lines across/);
  });
});

describe('dns', () => {
  it('candidates stop before compound suffixes and TLDs', () => {
    expect(domainCandidates('www.example.co.uk')).toEqual(['www.example.co.uk', 'example.co.uk']);
    expect(domainCandidates('shop.example.com')).toEqual(['shop.example.com', 'example.com']);
    expect(domainCandidates('example.com.au')).toEqual(['example.com.au']);
    expect(domainCandidates('co.uk')).toEqual([]);
  });

  const txt = (records: Record<string, string[][]>): ResolveTxt & { asked: string[] } => {
    const asked: string[] = [];
    const fn = async (name: string) => {
      asked.push(name);
      if (records[name]) return records[name]!;
      throw Object.assign(new Error('nodata'), { code: 'ENODATA' });
    };
    return Object.assign(fn, { asked });
  };

  it('SPF found on the parent; walk never queries co.uk', async () => {
    const r = txt({ 'example.co.uk': [['v=spf1 include:_spf.google.com ', '~all']] });
    await expect(checkSpf('www.example.co.uk', { resolveTxt: r })).resolves.toMatchObject({ status: 'pass', detail: 'SPF record found on example.co.uk.' });
    const miss = txt({});
    await expect(checkSpf('www.example.co.uk', { resolveTxt: miss })).resolves.toMatchObject({ status: 'fail' });
    expect(miss.asked).toEqual(['www.example.co.uk', 'example.co.uk']);
  });

  it('DMARC policies', async () => {
    const mk = (p: string) => txt({ '_dmarc.example.com': [[`v=DMARC1; p=${p}; rua=mailto:x@example.com`]] });
    await expect(checkDmarc('example.com', { resolveTxt: mk('reject') })).resolves.toMatchObject({ status: 'pass' });
    await expect(checkDmarc('example.com', { resolveTxt: mk('quarantine') })).resolves.toMatchObject({ status: 'pass' });
    await expect(checkDmarc('example.com', { resolveTxt: mk('none') })).resolves.toMatchObject({ status: 'warn' });
    await expect(checkDmarc('example.com', { resolveTxt: txt({}) })).resolves.toMatchObject({ status: 'fail' });
  });

  it('timeouts / server failures → info', async () => {
    const slow: ResolveTxt = () => new Promise(() => undefined);
    await expect(checkSpf('example.com', { resolveTxt: slow, timeoutMs: 10 })).resolves.toMatchObject({ status: 'info' });
    const servfail: ResolveTxt = async () => {
      throw Object.assign(new Error('x'), { code: 'ESERVFAIL' });
    };
    await expect(checkDmarc('example.com', { resolveTxt: servfail })).resolves.toMatchObject({ status: 'info' });
  });

  it('IP-addressed site → info', async () => {
    const r = await emailChecks('93.184.216.34', { resolveTxt: txt({}) });
    expect(r.map((c) => c.status)).toEqual(['info', 'info']);
  });
});

describe('pagespeed', () => {
  it('maps the API response', () => {
    const r = byId(pageSpeedChecks(JSON.parse(fixture('pagespeed/psi-mobile.json'))));
    expect(r['spd-google-score']).toMatchObject({ status: 'warn', detail: "Google's mobile speed score is 62 out of 100." });
    expect(r['spd-lcp'].status).toBe('warn');
    expect(r['spd-cls'].status).toBe('pass');
    expect(r['spd-tbt'].status).toBe('fail');
  });
  it('returns null on failure and calls Google with the key', async () => {
    let called = '';
    const ok = await runPageSpeed('https://a.test/', {
      apiKey: 'K',
      fetchImpl: async (u) => {
        called = u;
        return { ok: true, status: 200, json: async () => JSON.parse(fixture('pagespeed/psi-mobile.json')) as unknown };
      },
    });
    expect(ok).toHaveLength(4);
    expect(called).toMatch(/^https:\/\/www\.googleapis\.com\/pagespeedonline\/v5\/runPagespeed\?url=https%3A%2F%2Fa\.test%2F&strategy=mobile&category=performance&key=K$/);
    await expect(runPageSpeed('https://a.test/', { apiKey: 'K', fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }) })).resolves.toBeNull();
  });

  const psi = () => JSON.parse(fixture('pagespeed/psi-mobile.json')) as Record<string, unknown>;
  const crux = (category: string, percentile?: number, extra: Record<string, unknown> = {}) => ({
    ...extra,
    metrics: { EXPERIMENTAL_TIME_TO_FIRST_BYTE: { category, ...(percentile === undefined ? {} : { percentile }) } },
  });
  const ttfbOf = (json: unknown) => pageSpeedChecks(json).find((c) => c.id === 'spd-ttfb');

  it('CrUX page data sets spd-ttfb from real visitors', () => {
    const t = ttfbOf({ ...psi(), loadingExperience: crux('FAST', 620) });
    expect(t).toMatchObject({ status: 'pass', detail: expect.stringMatching(/real mobile visitors/) });
    expect(t!.detail).toMatch(/your homepage/);
    expect(t!.detail).toMatch(/620 ms/);
  });
  it('CrUX falls back to origin data', () => {
    const origin = crux('AVERAGE', 1200);
    expect(ttfbOf({ ...psi(), loadingExperience: {}, originLoadingExperience: origin })).toMatchObject({
      status: 'warn',
      detail: expect.stringMatching(/across your site/),
    });
    expect(ttfbOf({ ...psi(), loadingExperience: crux('FAST', 300, { origin_fallback: true }) })!.detail).toMatch(/across your site/);
  });
  it('CrUX SLOW fails', () => {
    expect(ttfbOf({ ...psi(), loadingExperience: crux('SLOW', 2400) })?.status).toBe('fail');
  });
  it('no usable CrUX → no spd-ttfb from PageSpeed', () => {
    expect(ttfbOf(psi())).toBeUndefined();
    expect(ttfbOf({ ...psi(), loadingExperience: crux('NONE', 500) })).toBeUndefined();
    expect(ttfbOf({ ...psi(), loadingExperience: crux('FAST') })).toBeUndefined();
    expect(pageSpeedChecks({ loadingExperience: crux('FAST', 500) })).toEqual([]);
  });
  it('withPageSpeed keeps one spd-ttfb in place', () => {
    const health: CheckResult[] = [
      { id: 'seo-h1', status: 'pass', detail: 'h' },
      { id: 'spd-ttfb', status: 'warn', detail: 'ours' },
      { id: 'spd-viewport', status: 'pass', detail: 'v' },
    ];
    expect(withPageSpeed(health, null)).toEqual(health);
    const plain: CheckResult[] = [{ id: 'spd-lcp', status: 'pass', detail: 'l' }];
    expect(withPageSpeed(health, plain).map((c) => c.id)).toEqual(['seo-h1', 'spd-ttfb', 'spd-viewport', 'spd-lcp']);
    expect(withPageSpeed(health, plain)[1]!.detail).toBe('ours');
    const theirs: CheckResult = { id: 'spd-ttfb', status: 'pass', detail: 'google' };
    const merged = withPageSpeed(health, [...plain, theirs]);
    expect(merged.map((c) => c.id)).toEqual(['seo-h1', 'spd-ttfb', 'spd-viewport', 'spd-lcp']);
    expect(merged[1]).toBe(theirs);
  });
  it('runPageSpeed: thrown/aborted fetch → null', async () => {
    const fetchImpl = async () => {
      throw new DOMException('timed out', 'TimeoutError');
    };
    await expect(runPageSpeed('https://a.test/', { apiKey: 'K', fetchImpl })).resolves.toBeNull();
  });
  it('runPageSpeed: failures are logged without the key or URL', async () => {
    const lines: [string, Record<string, unknown> | undefined][] = [];
    const log = (msg: string, extra?: Record<string, unknown>) => lines.push([msg, extra]);
    const marker = 'zq9marker';
    await runPageSpeed('https://secret-site.test/', { apiKey: marker, log, fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }) });
    await runPageSpeed('https://secret-site.test/', {
      apiKey: marker,
      log,
      fetchImpl: async () => {
        throw new DOMException('timed out', 'TimeoutError');
      },
    });
    expect(lines).toEqual([
      ['pagespeed failed', { status: 429 }],
      ['pagespeed failed', { error: 'TimeoutError' }],
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/zq9marker|secret-site/);
  });
});

describe('check fetches', () => {
  const html = { 'content-type': 'text/html' };
  it('skips /sitemap.xml when robots.txt lists a sitemap', async () => {
    const fetchImpl = mockFetch({
      'https://a.test/robots.txt': { body: 'Sitemap: https://a.test/s.xml', headers: { 'content-type': 'text/plain' } },
      'http://a.test/': { status: 301, headers: { location: 'https://a.test/' } },
      'https://a.test/': { body: '<html></html>', headers: html },
    });
    const f = createFetchSafe({ fetchImpl, resolveAll: mockResolve() });
    const r = await fetchCheckInputs('https://a.test/', { fetchSafe: f });
    expect(r.sitemapFetched).toBe(false);
    expect(r.httpProbe?.finalUrl).toBe('https://a.test/');
    expect(fetchImpl.calls.sort()).toEqual(['http://a.test/', 'https://a.test/', 'https://a.test/robots.txt']);
  });

  it('fetches /sitemap.xml when robots has no Sitemap line; HTML robots is unusable', async () => {
    const fetchImpl = mockFetch({
      'https://a.test/robots.txt': { body: '<!doctype html><p>404</p>', headers: html },
      'https://a.test/sitemap.xml': { body: '<sitemapindex></sitemapindex>', headers: { 'content-type': 'application/xml' } },
    });
    const f = createFetchSafe({ fetchImpl, resolveAll: mockResolve() });
    const r = await fetchCheckInputs('https://a.test/', { fetchSafe: f });
    expect(r.robots?.usable).toBe(false);
    expect(r.sitemapFetched).toBe(true);
    expect(r.sitemap?.usable).toBe(true);
  });
});
