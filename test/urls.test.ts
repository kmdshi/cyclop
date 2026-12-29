import { describe, expect, it } from 'vitest';
import { validCheckUrl } from '../src/cron/urls';

describe('validCheckUrl', () => {
  it('accepts http(s) URLs', () => {
    expect(validCheckUrl('https://app.example.com/health')).toBe('https://app.example.com/health');
    expect(validCheckUrl(' http://localhost:8080 ')).toBe('http://localhost:8080/');
  });
  it('rejects anything else', () => {
    for (const u of ['ftp://x', 'javascript:alert(1)', 'not a url', '', null, 42]) expect(validCheckUrl(u)).toBeNull();
  });
});
