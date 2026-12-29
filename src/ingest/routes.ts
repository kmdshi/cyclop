import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { sendAlert, type Alert } from '../alerts/notify';
import { MAX_EVENTS_PER_REQUEST, MAX_PROCESSED_ITEMS } from '../config';
import { touchProject, type ProjectRow } from '../db';
import type { AppEnv } from '../env';
import { HttpError } from '../errors';
import { readBody } from './body';
import { CHECKIN_STATUSES, checkinFromSentry, checkinStatements, normalizeSlug, type CheckinStatus } from './checkin';
import { EnvelopeError, itemJson, parseEnvelope, type Json } from './envelope';
import { processEvent } from './event';
import { sessionAggregateStatements, sessionStatement } from './session';

export const ingest = new Hono<AppEnv>({ strict: false });

ingest.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Content-Encoding', 'X-Sentry-Auth', 'Authorization', 'sentry-trace', 'baggage'],
    exposeHeaders: ['X-Sentry-Rate-Limits', 'Retry-After', 'X-Sentry-Error'],
    maxAge: 86400,
  }),
);

export function extractKey(req: Request, envelopeHeader?: Json): string | null {
  for (const h of [req.headers.get('x-sentry-auth'), req.headers.get('authorization')]) {
    const m = h && /sentry_key\s*=\s*([^,\s]+)/i.exec(h);
    if (m) return m[1];
  }
  const url = new URL(req.url);
  const q = url.searchParams.get('sentry_key') ?? url.searchParams.get('key');
  if (q) return q;
  if (typeof envelopeHeader?.dsn === 'string') {
    try {
      return new URL(envelopeHeader.dsn).username || null;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export async function authProject(db: D1Database, projectIdParam: string, key: string | null): Promise<ProjectRow> {
  const id = Number(projectIdParam);
  if (!key || !Number.isInteger(id) || id <= 0) throw new HttpError(401, 'unauthorized', 'Missing or invalid sentry_key / project id');
  const p = await db.prepare('SELECT * FROM projects WHERE id = ?1 AND public_key = ?2').bind(id, key).first<ProjectRow>();
  if (!p) throw new HttpError(401, 'unauthorized', 'Invalid sentry_key for this project');
  return p;
}

function dispatchAlerts(c: Context<AppEnv>, alerts: Alert[]) {
  const seen = new Set<string>();
  for (const a of alerts) {
    const k = `${a.kind}:${a.details?.issue_id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    c.executionCtx.waitUntil(sendAlert(c.env, a).catch((e) => console.error('alert failed', e)));
  }
}

ingest.post('/api/:projectId/envelope', async (c) => {
  const now = Date.now();
  const body = await readBody(c.req.raw);
  let env;
  try {
    env = parseEnvelope(body);
  } catch (e) {
    if (e instanceof EnvelopeError) throw new HttpError(400, 'bad_envelope', e.message);
    throw e;
  }
  const project = await authProject(c.env.DB, c.req.param('projectId'), extractKey(c.req.raw, env.header));

  const alerts: Alert[] = [];
  const batch: D1PreparedStatement[] = [];
  let processed = 0;
  let events = 0;
  let firstEventId: string | null = null;

  for (const item of env.items) {
    const type = item.header.type;
    if (type !== 'event' && type !== 'session' && type !== 'sessions' && type !== 'check_in') continue;
    if (processed >= MAX_PROCESSED_ITEMS) break;
    const payload = itemJson(item);
    if (!payload) continue;
    processed++;

    if (type === 'event') {
      if (events >= MAX_EVENTS_PER_REQUEST) continue;
      events++;
      const r = await processEvent(c.env.DB, project, payload, now, env.header.event_id);
      firstEventId ??= r.eventId;
      alerts.push(...r.alerts);
    } else if (type === 'session') {
      const st = sessionStatement(c.env.DB, project.id, payload, now);
      if (st) batch.push(st);
    } else if (type === 'sessions') {
      batch.push(...sessionAggregateStatements(c.env.DB, project.id, payload, now));
    } else {
      const ci = checkinFromSentry(payload);
      if (ci) batch.push(...checkinStatements(c.env.DB, project.id, ci, now));
    }
  }

  if (batch.length) await c.env.DB.batch(batch);
  if (processed) await touchProject(c.env.DB, project.id, now);
  dispatchAlerts(c, alerts);

  const id = (typeof env.header.event_id === 'string' && env.header.event_id) || firstEventId;
  return c.json(id ? { id } : {});
});

ingest.post('/api/:projectId/store', async (c) => {
  const now = Date.now();
  const project = await authProject(c.env.DB, c.req.param('projectId'), extractKey(c.req.raw));
  const body = await readBody(c.req.raw);
  let event: Json;
  try {
    event = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new HttpError(400, 'bad_json', 'Body must be a JSON event');
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) throw new HttpError(400, 'bad_json', 'Body must be a JSON object');
  const r = await processEvent(c.env.DB, project, event, now);
  await touchProject(c.env.DB, project.id, now);
  dispatchAlerts(c, r.alerts);
  return c.json({ id: r.eventId });
});

async function heartbeat(c: Context<AppEnv>) {
  const now = Date.now();
  const q = new URL(c.req.url).searchParams;
  const project = await authProject(c.env.DB, c.req.param('projectId')!, extractKey(c.req.raw));
  const slug = normalizeSlug(c.req.param('slug'));
  if (!slug) throw new HttpError(400, 'bad_slug', 'Slug must match [a-z0-9][a-z0-9_.-]{0,63}');
  const status = (q.get('status') ?? 'ok').toLowerCase() as CheckinStatus;
  if (!CHECKIN_STATUSES.includes(status)) throw new HttpError(400, 'bad_status', 'status must be ok, error or in_progress');

  const int = (name: string, min: number) => {
    const v = q.get(name);
    if (v == null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > 525600) throw new HttpError(400, 'bad_param', `${name} must be a number of minutes`);
    return Math.round(n);
  };
  const dur = q.get('duration');
  await c.env.DB.batch(
    checkinStatements(c.env.DB, project.id, {
      slug,
      status,
      durationSec: dur != null && isFinite(Number(dur)) ? Number(dur) : null,
      intervalMinutes: int('interval', 1),
      graceMinutes: int('grace', 0),
      source: 'hb',
    }, now),
  );
  await touchProject(c.env.DB, project.id, now);
  return c.json({ ok: true, monitor: slug, status });
}
ingest.get('/hb/:projectId/:slug', heartbeat);
ingest.post('/hb/:projectId/:slug', heartbeat);
