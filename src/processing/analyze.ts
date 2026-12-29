import { MAX_BREADCRUMBS, MAX_EXCEPTIONS, MAX_FRAMES, MAX_STRING } from '../config';
import {
  computeFingerprint,
  eventMessage,
  exceptionType,
  findStacktrace,
  getExceptions,
  primaryException,
  topInAppFrames,
  type Frame,
} from './fingerprint';
import { computeSeverity, getTags, type Severity } from './severity';

type Json = Record<string, any>;

export interface AnalyzedEvent {
  eventId: string;
  fingerprint: string;
  title: string;
  culprit: string | null;
  exceptionType: string | null;
  level: string;
  severity: Severity;
  release: string | null;
  environment: string | null;
  did: string | null;
  data: Json;
}

export function normalizeEventId(id: unknown): string | null {
  if (typeof id !== 'string') return null;
  const s = id.replace(/-/g, '').toLowerCase();
  return /^[0-9a-f]{32}$/.test(s) ? s : null;
}

export function newEventId(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

function str(v: unknown, max = MAX_STRING): string | null {
  if (v == null) return null;
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

export function clip(v: unknown, depth = 0): unknown {
  if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return str(v);
  if (depth >= 4) return '[…]';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => clip(x, depth + 1));
  if (typeof v === 'object') {
    const out: Json = {};
    let n = 0;
    for (const [k, x] of Object.entries(v as Json)) {
      if (n++ >= 50) break;
      out[k] = clip(x, depth + 1);
    }
    return out;
  }
  return String(v);
}

const FRAME_FIELDS = ['filename', 'abs_path', 'module', 'package', 'function', 'lineno', 'colno', 'in_app', 'context_line', 'instruction_addr'];

function clipFrames(frames: Frame[] | undefined): Json[] {
  if (!Array.isArray(frames)) return [];
  return frames.slice(-MAX_FRAMES).map((f) => {
    const o: Json = {};
    for (const k of FRAME_FIELDS) if (f?.[k] != null) o[k] = typeof f[k] === 'string' ? str(f[k], 512) : f[k];
    return o;
  });
}

function getDid(event: Json): string | null {
  const u = event.user;
  const d = event.contexts?.device;
  const id = u?.id ?? d?.device_unique_identifier ?? d?.id ?? null;
  return id == null || id === '' ? null : String(id).slice(0, 128);
}

function culpritOf(event: Json, top: Frame | undefined): string | null {
  if (typeof event.culprit === 'string' && event.culprit) return str(event.culprit, 256);
  if (top) {
    const where = top.module || top.filename || top.abs_path || '';
    return str(`${where}${where && top.function ? ' in ' : ''}${top.function ?? ''}`, 256);
  }
  if (typeof event.transaction === 'string') return str(event.transaction, 256);
  return null;
}

export async function analyzeEvent(event: Json, criticalFlows: string[], fallbackEventId?: string): Promise<AnalyzedEvent> {
  const exc = primaryException(event);
  const st = findStacktrace(event, exc);
  const top = topInAppFrames(st, 1)[0] ?? st?.frames?.[st.frames.length - 1];
  const type = exc ? exceptionType(exc) : null;
  const message = eventMessage(event, exc);
  const level = String(event.level ?? 'error').toLowerCase();
  const title = str(type ? (message ? `${type}: ${message}` : type) : message || '(no message)', 256)!;

  const exceptions = getExceptions(event)
    .slice(-MAX_EXCEPTIONS)
    .map((e) => {
      const ownSt = e.stacktrace?.frames?.length ? e.stacktrace : e === exc ? st : null;
      return {
        type: str(e.type, 256),
        value: str(e.value),
        module: str(e.module, 256),
        mechanism: e.mechanism ? { type: e.mechanism.type, handled: e.mechanism.handled } : undefined,
        stacktrace: ownSt ? { frames: clipFrames(ownSt.frames) } : undefined,
      };
    });
  const crumbs = Array.isArray(event.breadcrumbs) ? event.breadcrumbs : event.breadcrumbs?.values;
  const data: Json = {
    event_id: null as string | null,
    timestamp: event.timestamp ?? null,
    platform: event.platform ?? null,
    level,
    message: str(message),
    exception: exceptions.length ? exceptions : undefined,
    stacktrace: !exceptions.length && st ? { frames: clipFrames(st.frames) } : undefined,
    breadcrumbs: Array.isArray(crumbs) ? clip(crumbs.slice(-MAX_BREADCRUMBS)) : undefined,
    tags: getTags(event),
    contexts: clip(event.contexts),
    user: event.user ? clip({ id: event.user.id, username: event.user.username, segment: event.user.segment }) : undefined,
    request: event.request ? clip({ url: event.request.url, method: event.request.method }) : undefined,
    extra: event.extra ? clip(event.extra) : undefined,
    release: event.release ?? null,
    environment: event.environment ?? null,
    transaction: event.transaction ?? null,
    sdk: event.sdk ? { name: event.sdk.name, version: event.sdk.version } : undefined,
  };

  const eventId = normalizeEventId(event.event_id) ?? normalizeEventId(fallbackEventId) ?? newEventId();
  data.event_id = eventId;

  return {
    eventId,
    fingerprint: await computeFingerprint(event),
    title,
    culprit: culpritOf(event, top),
    exceptionType: type,
    level,
    severity: computeSeverity(event, criticalFlows),
    release: str(event.release, 200),
    environment: str(event.environment, 64),
    did: getDid(event),
    data,
  };
}
