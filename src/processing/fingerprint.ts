import { FINGERPRINT_FRAMES } from '../config';
import { normalizeFunction, normalizeMessage, normalizePath } from './normalize';

type Json = Record<string, any>;

export interface Frame {
  filename?: string;
  abs_path?: string;
  module?: string;
  package?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
  [k: string]: unknown;
}

export interface Stacktrace {
  frames?: Frame[];
}

/** exception.values, or a bare array in old payloads. */
export function getExceptions(event: Json): Json[] {
  const ex = event.exception;
  if (Array.isArray(ex)) return ex.filter(isObj);
  if (ex && Array.isArray(ex.values)) return ex.values.filter(isObj);
  return [];
}

/** The last one: Sentry orders values from cause to outermost. */
export function primaryException(event: Json): Json | null {
  const list = getExceptions(event);
  return list.length ? list[list.length - 1] : null;
}

function threadList(event: Json): Json[] {
  const t = event.threads;
  if (Array.isArray(t)) return t.filter(isObj);
  if (t && Array.isArray(t.values)) return t.values.filter(isObj);
  return [];
}

/**
 * exception.stacktrace → thread with exception.thread_id → crashed → current → event.stacktrace.
 * sentry-cocoa and native crashes put the stack in threads.
 */
export function findStacktrace(event: Json, exc: Json | null): Stacktrace | null {
  const ok = (st: unknown): st is Stacktrace => isObj(st) && Array.isArray((st as Json).frames) && (st as Json).frames.length > 0;
  if (exc && ok(exc.stacktrace)) return exc.stacktrace;
  const threads = threadList(event);
  if (exc && exc.thread_id != null) {
    const t = threads.find((t) => String(t.id) === String(exc.thread_id));
    if (t && ok(t.stacktrace)) return t.stacktrace;
  }
  for (const pick of [(t: Json) => t.crashed === true, (t: Json) => t.current === true]) {
    const t = threads.find(pick);
    if (t && ok(t.stacktrace)) return t.stacktrace;
  }
  if (threads.length === 1 && ok(threads[0].stacktrace)) return threads[0].stacktrace;
  if (ok(event.stacktrace)) return event.stacktrace;
  return null;
}

export function frameKey(f: Frame): string {
  const loc = f.module || normalizePath(f.abs_path || f.filename) || f.package || '';
  return `${loc}:${normalizeFunction(f.function)}`;
}

/** Most recent call first; Sentry orders frames oldest to newest. */
export function topInAppFrames(st: Stacktrace | null, n = FINGERPRINT_FRAMES): Frame[] {
  if (!st?.frames) return [];
  const out: Frame[] = [];
  for (let i = st.frames.length - 1; i >= 0 && out.length < n; i--) {
    const f = st.frames[i];
    if (isObj(f) && f.in_app === true) out.push(f);
  }
  return out;
}

export function exceptionType(exc: Json | null): string {
  if (!exc) return '';
  return String(exc.type ?? exc.mechanism?.type ?? 'Error');
}

export function eventMessage(event: Json, exc: Json | null): string {
  if (exc?.value) return String(exc.value);
  const le = event.logentry ?? event['sentry.interfaces.Message'];
  if (le) return String(le.formatted ?? le.message ?? '');
  if (typeof event.message === 'string') return event.message;
  if (event.message && typeof event.message === 'object') return String(event.message.formatted ?? event.message.message ?? '');
  return '';
}

export function defaultFingerprintParts(event: Json): string[] {
  const exc = primaryException(event);
  const type = exceptionType(exc) || 'message';
  const frames = topInAppFrames(findStacktrace(event, exc));
  if (frames.length) return [type, ...frames.map(frameKey)];
  return [type, normalizeMessage(eventMessage(event, exc))];
}

export function fingerprintParts(event: Json): string[] {
  const custom = event.fingerprint;
  if (Array.isArray(custom) && custom.length && custom.every((x) => typeof x === 'string')) {
    const out: string[] = [];
    for (const part of custom as string[]) {
      if (/^\{\{\s*default\s*\}\}$/.test(part)) out.push(...defaultFingerprintParts(event));
      else out.push(`custom:${part}`);
    }
    return out;
  }
  return defaultFingerprintParts(event);
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function computeFingerprint(event: Json): Promise<string> {
  return (await sha256Hex(fingerprintParts(event).join('\n'))).slice(0, 16);
}

function isObj(v: unknown): v is Json {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
