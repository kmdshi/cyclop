// https://develop.sentry.dev/sdk/data-model/envelopes/
//
//   <envelope header JSON>\n
//   <item header JSON>\n<payload>\n        ← `length` bytes if given,
//   <item header JSON>\n<payload>\n        ← otherwise up to the newline
//   ...

import { MAX_ENVELOPE_ITEMS } from '../config';

export type Json = Record<string, any>;

export interface EnvelopeItem {
  header: Json;
  payload: Uint8Array;
}

export interface Envelope {
  header: Json;
  items: EnvelopeItem[];
}

export class EnvelopeError extends Error {}

const NL = 0x0a;
const CR = 0x0d;
const decoder = new TextDecoder();

function parseObject(bytes: Uint8Array, what: string): Json {
  const text = decoder.decode(bytes).trim();
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new EnvelopeError(`Invalid ${what} JSON`);
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new EnvelopeError(`${what} must be an object`);
  return v as Json;
}

function stripCR(b: Uint8Array): Uint8Array {
  return b.length && b[b.length - 1] === CR ? b.subarray(0, b.length - 1) : b;
}

export function parseEnvelope(buf: Uint8Array, maxItems = MAX_ENVELOPE_ITEMS): Envelope {
  let pos = 0;
  const readLine = (): Uint8Array => {
    let end = buf.indexOf(NL, pos);
    if (end === -1) end = buf.length;
    const line = buf.subarray(pos, end);
    pos = end + 1;
    return stripCR(line);
  };

  const header = parseObject(readLine(), 'envelope header');
  const items: EnvelopeItem[] = [];

  while (pos < buf.length && items.length < maxItems) {
    const line = readLine();
    if (decoder.decode(line).trim() === '') continue;
    const ih = parseObject(line, 'item header');
    let payload: Uint8Array;
    if (typeof ih.length === 'number' && ih.length >= 0) {
      const len = Math.floor(ih.length);
      if (pos + len > buf.length) throw new EnvelopeError('Item length exceeds envelope size');
      payload = buf.subarray(pos, pos + len);
      pos += len;
      if (buf[pos] === CR) pos++;
      if (buf[pos] === NL) pos++;
    } else {
      payload = pos <= buf.length ? readLine() : new Uint8Array(0);
    }
    items.push({ header: ih, payload });
  }
  return { header, items };
}

export function itemJson(item: EnvelopeItem): Json | null {
  try {
    const v = JSON.parse(decoder.decode(item.payload));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
  } catch {
    return null;
  }
}
