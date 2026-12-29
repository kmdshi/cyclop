import { describe, expect, it } from 'vitest';
import { computeFingerprint, findStacktrace, fingerprintParts, primaryException } from '../src/processing/fingerprint';
import { normalizeMessage, normalizePath } from '../src/processing/normalize';
import { estimateCronIntervalMinutes, parseMonitorConfig } from '../src/ingest/checkin';

describe('normalizeMessage', () => {
  it('strips volatile parts', () => {
    expect(normalizeMessage('User 12345 not found')).toBe('User <n> not found');
    expect(normalizeMessage('id=550e8400-e29b-41d4-a716-446655440000 failed')).toBe('id=<uuid> failed');
    expect(normalizeMessage('bad access at 0x7ffee4b2c8a0')).toBe('bad access at <hex>');
    expect(normalizeMessage('hash deadbeef1234 mismatch')).toBe('hash <hex> mismatch');
    expect(normalizeMessage('at main.js:10:5 boom')).toBe('at main.js boom');
    expect(normalizeMessage('Syntax error on line 42, column 7')).toBe('Syntax error on line, column');
    expect(normalizeMessage('timeout after 3.5s')).toBe('timeout after <n>s');
  });

  it('makes equal messages from different occurrences', () => {
    expect(normalizeMessage('Order 1001 failed at 0xdead00')).toBe(normalizeMessage('Order 98 failed at 0xbeef11'));
  });
});

describe('normalizePath', () => {
  it('removes host, query, build hashes', () => {
    expect(normalizePath('https://app.example.com/static/js/main.8f3a2b1c.js?v=3')).toBe('/static/js/main.js');
    expect(normalizePath('package:myapp/main.dart')).toBe('package:myapp/main.dart');
  });
});

const frames = (fs: Array<[string, string, boolean, number?]>) =>
  fs.map(([filename, fn, in_app, lineno]) => ({ filename, function: fn, in_app, lineno: lineno ?? 1, colno: 3 }));

describe('fingerprint', () => {
  const base = (lineShift: number, msg: string) => ({
    exception: {
      values: [
        {
          type: 'StateError',
          value: msg,
          stacktrace: {
            frames: frames([
              ['dart:async', 'zone', false],
              ['package:app/a.dart', 'A.run', true, 10 + lineShift],
              ['package:app/b.dart', 'B.load', true, 20 + lineShift],
              ['package:flutter/x.dart', 'build', false],
            ]),
          },
        },
      ],
    },
  });

  it('ignores line numbers and message when in_app frames exist', async () => {
    expect(await computeFingerprint(base(0, 'Bad state 1'))).toBe(await computeFingerprint(base(7, 'Completely different')));
  });

  it('is 16 hex chars', async () => {
    expect(await computeFingerprint(base(0, 'x'))).toMatch(/^[0-9a-f]{16}$/);
  });

  it('uses only in_app frames, most recent first, max 5', () => {
    const ev = {
      exception: {
        values: [{ type: 'E', stacktrace: { frames: frames(Array.from({ length: 8 }, (_, i) => [`f${i}.js`, `fn${i}`, i !== 7] as [string, string, boolean])) } }],
      },
    };
    expect(fingerprintParts(ev)).toEqual(['E', 'f6.js:fn6', 'f5.js:fn5', 'f4.js:fn4', 'f3.js:fn3', 'f2.js:fn2']);
  });

  it('falls back to type + normalized message without in_app frames', async () => {
    const mk = (m: string) => ({ exception: { values: [{ type: 'TypeError', value: m, stacktrace: { frames: frames([['vendor.js', 'x', false]]) } }] } });
    expect(fingerprintParts(mk('Cannot read 42'))).toEqual(['TypeError', 'Cannot read <n>']);
    expect(await computeFingerprint(mk('Cannot read 42'))).toBe(await computeFingerprint(mk('Cannot read 7')));
    expect(await computeFingerprint(mk('Cannot read 42'))).not.toBe(await computeFingerprint(mk('Other thing')));
  });

  it('different exception types produce different fingerprints', async () => {
    const a = base(0, 'x');
    const b = structuredClone(a);
    b.exception.values[0].type = 'FormatException';
    expect(await computeFingerprint(a)).not.toBe(await computeFingerprint(b));
  });

  it('takes stacktrace from threads (sentry-cocoa style)', () => {
    const ev = {
      exception: { values: [{ type: 'EXC_BAD_ACCESS', value: 'KERN_INVALID_ADDRESS at 0x10', thread_id: 2 }] },
      threads: {
        values: [
          { id: 1, current: true, stacktrace: { frames: frames([['Other.swift', 'other', true]]) } },
          { id: 2, crashed: true, stacktrace: { frames: frames([['UIKit', 'x', false], ['Cart.swift', 'Cart.pay()', true]]) } },
        ],
      },
    };
    expect(findStacktrace(ev, primaryException(ev))?.frames?.length).toBe(2);
    expect(fingerprintParts(ev)).toEqual(['EXC_BAD_ACCESS', 'Cart.swift:Cart.pay()']);
  });

  it('message events (captureMessage) group by normalized message', () => {
    expect(fingerprintParts({ message: 'Job 17 took 400ms' })).toEqual(['message', 'Job <n> took <n>ms']);
    expect(fingerprintParts({ logentry: { formatted: 'Disk 91% full' } })).toEqual(['message', 'Disk <n>% full']);
  });

  it('honors SDK custom fingerprint with {{ default }}', () => {
    expect(fingerprintParts({ fingerprint: ['payment-gateway'], message: 'x' })).toEqual(['custom:payment-gateway']);
    expect(fingerprintParts({ fingerprint: ['{{ default }}', 'eu'], message: 'm 1' })).toEqual(['message', 'm <n>', 'custom:eu']);
  });

  it('uses the last exception in the chain as primary', () => {
    const ev = { exception: { values: [{ type: 'Cause', value: 'a' }, { type: 'Outer', value: 'b' }] } };
    expect(fingerprintParts(ev)[0]).toBe('Outer');
  });
});

describe('monitor schedule', () => {
  it('parses interval configs', () => {
    expect(parseMonitorConfig({ schedule: { type: 'interval', value: 2, unit: 'hour' }, checkin_margin: 3 })).toEqual({ interval: 120, grace: 3 });
  });
  it('estimates crontab intervals', () => {
    expect(estimateCronIntervalMinutes('*/5 * * * *')).toBe(5);
    expect(estimateCronIntervalMinutes('0 * * * *')).toBe(60);
    expect(estimateCronIntervalMinutes('0,30 * * * *')).toBe(30);
    expect(estimateCronIntervalMinutes('0 */6 * * *')).toBe(360);
    expect(estimateCronIntervalMinutes('30 3 * * *')).toBe(1440);
    expect(estimateCronIntervalMinutes('0 9 * * 1')).toBe(10080);
    expect(estimateCronIntervalMinutes('@daily')).toBe(1440);
    expect(estimateCronIntervalMinutes('bad')).toBeNull();
  });
});
