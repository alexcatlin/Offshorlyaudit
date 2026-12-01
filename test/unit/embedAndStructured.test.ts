import { describe, expect, it } from 'vitest';
import { checkStructured } from '../../server/checks/health.js';
import { hostOrigin } from '../../src/embed/resize.js';

describe('checkStructured business types', () => {
  const status = (t: string) => checkStructured([t]).status;
  it('matches a listed type anywhere, and "Service" only at the end', () => {
    for (const t of ['Organization', 'MyCorporation', 'LocalBusinessX', 'Attorney', 'ConsultingFirm', 'store', 'FinancialService', 'HomeService']) {
      expect(status(t)).toBe('pass');
    }
    expect(status('ServiceArea')).toBe('warn');
    expect(status('WebPage')).toBe('warn');
  });
});

describe('embed hostOrigin', () => {
  it('prefers ?host=, falls back to the referrer, rejects non-http(s) and junk', () => {
    expect(hostOrigin('?embed=1&host=https%3A%2F%2Fclient.example', 'https://other.example/page')).toBe('https://client.example');
    expect(hostOrigin('?embed=1', 'https://client.example/about?x=1')).toBe('https://client.example');
    expect(hostOrigin('?embed=1', '')).toBeNull();
    expect(hostOrigin('?host=javascript%3Aalert(1)', '')).toBeNull();
    expect(hostOrigin('?host=not%20a%20url', '')).toBeNull();
  });
});
