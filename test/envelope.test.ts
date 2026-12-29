import { deflateRawSync, deflateSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decompress } from '../src/ingest/body';
import { EnvelopeError, itemJson, parseEnvelope } from '../src/ingest/envelope';
import { HttpError } from '../src/errors';

const enc = (s: string) => new TextEncoder().encode(s);
const bytes = (...parts: (string | Uint8Array)[]) => {
  const arr = parts.map((p) => (typeof p === 'string' ? enc(p) : p));
  const out = new Uint8Array(arr.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arr) {
    out.set(a, o);
    o += a.length;
  }
  return out;
};

const EVENT = JSON.stringify({ event_id: '9ec79c33ec9942ab8353589fcb2e04dc', message: 'hello\nworld' });

describe('parseEnvelope', () => {
  it('parses items with explicit length', () => {
    const body = `{"event_id":"9ec79c33ec9942ab8353589fcb2e04dc"}\n{"type":"event","length":${enc(EVENT).length}}\n${EVENT}\n`;
    const env = parseEnvelope(enc(body));
    expect(env.header.event_id).toBe('9ec79c33ec9942ab8353589fcb2e04dc');
    expect(env.items).toHaveLength(1);
    expect(env.items[0].header.type).toBe('event');
    expect(itemJson(env.items[0])?.message).toBe('hello\nworld');
  });

  it('parses items without length (payload until newline)', () => {
    const body = `{}\n{"type":"session"}\n{"sid":"abc","status":"ok"}\n{"type":"check_in"}\n{"monitor_slug":"x","status":"ok"}`;
    const env = parseEnvelope(enc(body));
    expect(env.items.map((i) => i.header.type)).toEqual(['session', 'check_in']);
    expect(itemJson(env.items[0])?.sid).toBe('abc');
    expect(itemJson(env.items[1])?.monitor_slug).toBe('x'); // no trailing \n
  });

  it('respects byte length with multibyte UTF-8 and binary payloads containing newlines', () => {
    const json = JSON.stringify({ message: 'Привет 👋' });
    const bin = new Uint8Array([1, 10, 2, 10, 10, 3]);
    const body = bytes(
      '{}\n',
      `{"type":"attachment","length":${bin.length},"filename":"a.bin"}\n`,
      bin,
      '\n',
      `{"type":"event","length":${enc(json).length}}\n`,
      json,
      '\n',
    );
    const env = parseEnvelope(body);
    expect(env.items).toHaveLength(2);
    expect([...env.items[0].payload]).toEqual([...bin]);
    expect(itemJson(env.items[1])?.message).toBe('Привет 👋');
  });

  it('mixes length and no-length items, handles CRLF and blank lines', () => {
    const p = '{"a":1}';
    const body = `{"dsn":"https://k@h/1"}\r\n{"type":"event","length":${p.length}}\r\n${p}\r\n\r\n{"type":"client_report"}\r\n{"b":2}\r\n`;
    const env = parseEnvelope(enc(body));
    expect(env.header.dsn).toBe('https://k@h/1');
    expect(env.items.map((i) => i.header.type)).toEqual(['event', 'client_report']);
    expect(itemJson(env.items[0])).toEqual({ a: 1 });
    expect(itemJson(env.items[1])).toEqual({ b: 2 });
  });

  it('handles zero-length item', () => {
    const env = parseEnvelope(enc('{}\n{"type":"attachment","length":0}\n\n{"type":"event"}\n{"x":1}\n'));
    expect(env.items).toHaveLength(2);
    expect(env.items[0].payload.length).toBe(0);
    expect(itemJson(env.items[1])).toEqual({ x: 1 });
  });

  it('rejects broken headers and overflowing lengths', () => {
    expect(() => parseEnvelope(enc('not json\n'))).toThrow(EnvelopeError);
    expect(() => parseEnvelope(enc('{}\n{"type":"event","length":100}\n{}'))).toThrow(EnvelopeError);
    expect(() => parseEnvelope(enc('{}\n[1,2]\n{}'))).toThrow(EnvelopeError);
  });

  it('caps the number of items', () => {
    const body = '{}\n' + '{"type":"session"}\n{"sid":"s"}\n'.repeat(10);
    expect(parseEnvelope(enc(body), 3).items).toHaveLength(3);
  });

  it('returns null itemJson for non-JSON payloads', () => {
    const env = parseEnvelope(enc('{}\n{"type":"event"}\nnope\n'));
    expect(itemJson(env.items[0])).toBeNull();
  });
});

describe('decompress', () => {
  const body = `{}\n{"type":"event"}\n${EVENT}\n`;

  it('passes through without encoding', async () => {
    expect(new TextDecoder().decode(await decompress(enc(body), null))).toBe(body);
  });

  it('gunzips and the result parses as envelope', async () => {
    const out = await decompress(new Uint8Array(gzipSync(body)), 'gzip');
    const env = parseEnvelope(out);
    expect(itemJson(env.items[0])?.event_id).toBe('9ec79c33ec9942ab8353589fcb2e04dc');
  });

  it('inflates zlib deflate and raw deflate', async () => {
    expect(new TextDecoder().decode(await decompress(new Uint8Array(deflateSync(body)), 'deflate'))).toBe(body);
    expect(new TextDecoder().decode(await decompress(new Uint8Array(deflateRawSync(body)), 'deflate'))).toBe(body);
  });

  it('rejects unsupported encodings', async () => {
    await expect(decompress(enc(body), 'br')).rejects.toBeInstanceOf(HttpError);
  });

  it('rejects garbage gzip', async () => {
    await expect(decompress(new Uint8Array([1, 2, 3, 4]), 'gzip')).rejects.toMatchObject({ status: 400 });
  });
});
