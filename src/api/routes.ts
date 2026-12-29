import { Hono, type Context } from 'hono';
import { DEFAULT_CRITICAL_FLOWS, DEFAULT_SILENCE_HOURS, ISSUE_EVENTS_LIMIT, PLATFORMS } from '../config';
import type { ProjectRow } from '../db';
import type { AppEnv } from '../env';
import { HttpError } from '../errors';
import { ownerScope, requireAuth } from './auth';
import { monitorView, projectsWithHealth, type MonitorRow } from './health';
import { decodeCursor, page, parseLimit } from './pagination';
import { loadTimeline, MAX_TIMELINE_HOURS } from './timeline';
import { normalizeSlug } from '../ingest/checkin';
import { URL_CHECK_INTERVAL_MINUTES, validCheckUrl } from '../cron/urls';

export const api = new Hono<AppEnv>({ strict: false });
api.use('*', requireAuth);

function intParam(c: Context<AppEnv>, name: string): number {
  const n = Number(c.req.param(name));
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'not_found', `Unknown ${name}`);
  return n;
}

async function jsonBody(c: Context<AppEnv>): Promise<Record<string, unknown>> {
  let b: unknown;
  try {
    b = await c.req.json();
  } catch {
    throw new HttpError(400, 'bad_json', 'Request body must be JSON');
  }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'bad_json', 'Request body must be a JSON object');
  return b as Record<string, unknown>;
}

function bad(field: string, msg: string): never {
  throw new HttpError(422, 'validation_error', `${field}: ${msg}`);
}

async function loadProject(c: Context<AppEnv>, id: number): Promise<ProjectRow> {
  const s = ownerScope(c.get('auth'));
  const p = await c.env.DB.prepare(`SELECT * FROM projects WHERE id = ? AND ${s.sql}`).bind(id, ...s.params).first<ProjectRow>();
  if (!p) throw new HttpError(404, 'not_found', 'Project not found');
  return p;
}

function baseUrl(c: Context<AppEnv>): URL {
  return new URL(c.env.PUBLIC_URL || new URL(c.req.url).origin);
}

function connectInfo(c: Context<AppEnv>, p: ProjectRow) {
  const u = baseUrl(c);
  return {
    dsn: `${u.protocol}//${p.public_key}@${u.host}/${p.id}`,
    heartbeat_url: `${u.origin}/hb/${p.id}/<slug>?key=${p.public_key}&status=ok`,
  };
}

function validateSettings(b: Record<string, unknown>, out: Record<string, unknown>) {
  if (b.name !== undefined) {
    if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 100) bad('name', 'string 1..100 chars');
    out.name = b.name.trim();
  }
  if (b.critical_flows !== undefined) {
    if (!Array.isArray(b.critical_flows) || !b.critical_flows.every((x) => typeof x === 'string' && x.length <= 64) || b.critical_flows.length > 50)
      bad('critical_flows', 'array of strings');
    out.critical_flows = JSON.stringify(b.critical_flows);
  }
  if (b.silence_hours !== undefined) {
    if (!Number.isInteger(b.silence_hours) || (b.silence_hours as number) < 1 || (b.silence_hours as number) > 24 * 365)
      bad('silence_hours', 'integer >= 1');
    out.silence_hours = b.silence_hours;
  }
  if (b.silence_alert_enabled !== undefined) {
    if (typeof b.silence_alert_enabled !== 'boolean') bad('silence_alert_enabled', 'boolean');
    out.silence_alert_enabled = b.silence_alert_enabled ? 1 : 0;
  }
}

function randomKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

api.post('/projects', async (c) => {
  const b = await jsonBody(c);
  if (b.name === undefined) bad('name', 'required');
  const platform = b.platform ?? 'other';
  if (typeof platform !== 'string' || !(PLATFORMS as readonly string[]).includes(platform)) bad('platform', `one of ${PLATFORMS.join(', ')}`);
  const s: Record<string, unknown> = {};
  validateSettings(b, s);
  const now = Date.now();
  const row = await c.env.DB.prepare(
    `INSERT INTO projects (owner_id, name, platform, public_key, critical_flows, silence_hours, silence_alert_enabled, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING *`,
  )
    .bind(
      c.get('auth').ownerId,
      s.name,
      platform,
      randomKey(),
      s.critical_flows ?? JSON.stringify(DEFAULT_CRITICAL_FLOWS),
      s.silence_hours ?? DEFAULT_SILENCE_HOURS,
      s.silence_alert_enabled ?? 1,
      now,
    )
    .first<ProjectRow>();
  const [project] = await projectsWithHealth(c.env.DB, [row!], now);
  return c.json({ project, ...connectInfo(c, row!) }, 201);
});

api.get('/projects', async (c) => {
  const limit = parseLimit(c.req.query('limit'));
  const after = decodeCursor<number>(c.req.query('cursor')) ?? 0;
  const s = ownerScope(c.get('auth'));
  const { results } = await c.env.DB.prepare(`SELECT * FROM projects WHERE id > ? AND ${s.sql} ORDER BY id LIMIT ?`)
    .bind(after, ...s.params, limit + 1)
    .all<ProjectRow>();
  const pg = page(results, limit, (p) => p.id);
  return c.json({ data: await projectsWithHealth(c.env.DB, pg.data), next_cursor: pg.next_cursor });
});

api.get('/projects/:id', async (c) => {
  const p = await loadProject(c, intParam(c, 'id'));
  const [project] = await projectsWithHealth(c.env.DB, [p]);
  return c.json({ project, ...connectInfo(c, p) });
});

api.get('/projects/:id/timeline', async (c) => {
  const p = await loadProject(c, intParam(c, 'id'));
  const raw = c.req.query('hours');
  const hours = raw === undefined ? MAX_TIMELINE_HOURS : Number(raw);
  if (!Number.isInteger(hours) || hours < 1 || hours > MAX_TIMELINE_HOURS) bad('hours', `integer 1..${MAX_TIMELINE_HOURS}`);
  return c.json(await loadTimeline(c.env.DB, p.id, hours));
});

api.patch('/projects/:id', async (c) => {
  const p = await loadProject(c, intParam(c, 'id'));
  const s: Record<string, unknown> = {};
  validateSettings(await jsonBody(c), s);
  const cols = Object.keys(s);
  if (cols.length) {
    await c.env.DB.prepare(`UPDATE projects SET ${cols.map((k, i) => `${k} = ?${i + 1}`).join(', ')} WHERE id = ?${cols.length + 1}`)
      .bind(...cols.map((k) => s[k]), p.id)
      .run();
  }
  const [project] = await projectsWithHealth(c.env.DB, [await loadProject(c, p.id)]);
  return c.json({ project });
});

api.delete('/projects/:id', async (c) => {
  const p = await loadProject(c, intParam(c, 'id'));
  const db = c.env.DB;
  await db.batch([
    db.prepare('DELETE FROM events WHERE project_id = ?').bind(p.id),
    db.prepare('DELETE FROM issue_users WHERE issue_id IN (SELECT id FROM issues WHERE project_id = ?)').bind(p.id),
    db.prepare('DELETE FROM issues WHERE project_id = ?').bind(p.id),
    db.prepare('DELETE FROM sessions WHERE project_id = ?').bind(p.id),
    db.prepare('DELETE FROM session_aggregates WHERE project_id = ?').bind(p.id),
    db.prepare('DELETE FROM checkins WHERE monitor_id IN (SELECT id FROM monitors WHERE project_id = ?)').bind(p.id),
    db.prepare('DELETE FROM monitors WHERE project_id = ?').bind(p.id),
    db.prepare('DELETE FROM alerts WHERE project_id = ?').bind(p.id),
    db.prepare('DELETE FROM projects WHERE id = ?').bind(p.id),
  ]);
  return c.json({ deleted: true, id: p.id });
});

api.get('/projects/:id/monitors', async (c) => {
  const p = await loadProject(c, intParam(c, 'id'));
  const limit = parseLimit(c.req.query('limit'));
  const after = decodeCursor<number>(c.req.query('cursor')) ?? 0;
  const { results } = await c.env.DB.prepare('SELECT * FROM monitors WHERE project_id = ? AND id > ? ORDER BY id LIMIT ?')
    .bind(p.id, after, limit + 1)
    .all<MonitorRow>();
  const pg = page(results, limit, (m) => m.id);
  return c.json({ data: pg.data.map(monitorView), next_cursor: pg.next_cursor });
});

/** A monitor Cyclop checks itself: the cron requests check_url every 5 minutes. Same slug again updates the URL. */
api.post('/projects/:id/monitors', async (c) => {
  const p = await loadProject(c, intParam(c, 'id'));
  const b = await jsonBody(c);
  const slug = normalizeSlug(b.slug);
  if (!slug) bad('slug', 'lowercase letters, digits, _ . -, up to 64 chars');
  const url = validCheckUrl(b.check_url);
  if (!url) bad('check_url', 'http(s) URL');
  const row = await c.env.DB.prepare(
    `INSERT INTO monitors (project_id, slug, status, expected_interval_minutes, grace_minutes, check_url, created_at)
     VALUES (?1, ?2, 'ok', ?3, ?3, ?4, ?5)
     ON CONFLICT (project_id, slug) DO UPDATE SET check_url = excluded.check_url,
       expected_interval_minutes = COALESCE(expected_interval_minutes, excluded.expected_interval_minutes)
     RETURNING *`,
  )
    .bind(p.id, slug, URL_CHECK_INTERVAL_MINUTES, url, Date.now())
    .first<MonitorRow>();
  return c.json({ monitor: monitorView(row!) }, 201);
});

async function loadMonitor(c: Context<AppEnv>): Promise<MonitorRow> {
  const s = ownerScope(c.get('auth'), 'p');
  const m = await c.env.DB.prepare(`SELECT m.* FROM monitors m JOIN projects p ON p.id = m.project_id WHERE m.id = ? AND ${s.sql}`)
    .bind(intParam(c, 'id'), ...s.params)
    .first<MonitorRow>();
  if (!m) throw new HttpError(404, 'not_found', 'Monitor not found');
  return m;
}

api.patch('/monitors/:id', async (c) => {
  const m = await loadMonitor(c);
  const b = await jsonBody(c);
  let interval = m.expected_interval_minutes;
  let grace = m.grace_minutes;
  if (b.expected_interval_minutes !== undefined) {
    const v = b.expected_interval_minutes;
    if (v !== null && (!Number.isInteger(v) || (v as number) < 1 || (v as number) > 525600)) bad('expected_interval_minutes', 'integer minutes or null');
    interval = v as number | null;
  }
  if (b.grace_minutes !== undefined) {
    if (!Number.isInteger(b.grace_minutes) || (b.grace_minutes as number) < 0 || (b.grace_minutes as number) > 525600) bad('grace_minutes', 'integer >= 0');
    grace = b.grace_minutes as number;
  }
  // No longer overdue with the new settings: clear missed; cron sends the recovery alert.
  const now = Date.now();
  const overdue = interval != null && m.last_checkin_at != null && now - m.last_checkin_at > (interval + grace) * 60_000;
  const status = m.status === 'missed' && !overdue ? (m.last_status === 'error' ? 'error' : 'ok') : m.status;
  const row = await c.env.DB.prepare('UPDATE monitors SET expected_interval_minutes = ?1, grace_minutes = ?2, status = ?3 WHERE id = ?4 RETURNING *')
    .bind(interval, grace, status, m.id)
    .first<MonitorRow>();
  return c.json({ monitor: monitorView(row!) });
});

api.delete('/monitors/:id', async (c) => {
  const m = await loadMonitor(c);
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM checkins WHERE monitor_id = ?').bind(m.id),
    c.env.DB.prepare('DELETE FROM monitors WHERE id = ?').bind(m.id),
  ]);
  return c.json({ deleted: true, id: m.id });
});

interface IssueRow {
  id: number;
  project_id: number;
  fingerprint: string;
  title: string;
  culprit: string | null;
  exception_type: string | null;
  level: string | null;
  severity: string;
  status: string;
  regression: number;
  count: number;
  users_count: number;
  first_seen: number;
  last_seen: number;
  first_release: string | null;
  last_release: string | null;
  environment: string | null;
  resolved_at: number | null;
  resolved_in_release: string | null;
  regressed_at: number | null;
  latest_event_json: string | null;
  created_at: number;
}

const ISSUE_STATUSES = ['new', 'ongoing', 'resolved'];
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const ISSUE_COLS = `i.id, i.project_id, i.fingerprint, i.title, i.culprit, i.exception_type, i.level, i.severity, i.status,
  i.regression, i.count, i.users_count, i.first_seen, i.last_seen, i.first_release, i.last_release, i.environment,
  i.resolved_at, i.resolved_in_release, i.regressed_at, i.created_at`;

function issueView(i: IssueRow) {
  const { latest_event_json: _omit, regression, ...rest } = i;
  return { ...rest, regression: !!regression };
}

function parseJson(s: string | null): unknown {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function listFilter(v: string | undefined, allowed: string[], name: string): string[] {
  if (!v) return [];
  const items = v.split(',').map((x) => x.trim()).filter(Boolean);
  for (const x of items) if (!allowed.includes(x)) bad(name, `one of ${allowed.join(', ')}`);
  return items;
}

api.get('/issues', async (c) => {
  const limit = parseLimit(c.req.query('limit'));
  const cur = decodeCursor<[number, number]>(c.req.query('cursor'));
  const s = ownerScope(c.get('auth'), 'p');
  const where: string[] = [s.sql];
  const params: unknown[] = [...s.params];

  const pid = c.req.query('project_id');
  if (pid) {
    if (!/^\d+$/.test(pid)) bad('project_id', 'integer');
    where.push('i.project_id = ?');
    params.push(Number(pid));
  }
  const statuses = listFilter(c.req.query('status'), ISSUE_STATUSES, 'status');
  if (statuses.length) {
    where.push(`i.status IN (${statuses.map(() => '?').join(',')})`);
    params.push(...statuses);
  }
  const sev = listFilter(c.req.query('severity'), SEVERITIES, 'severity');
  if (sev.length) {
    where.push(`i.severity IN (${sev.map(() => '?').join(',')})`);
    params.push(...sev);
  }
  if (cur) {
    where.push('(i.last_seen < ? OR (i.last_seen = ? AND i.id < ?))');
    params.push(cur[0], cur[0], cur[1]);
  }
  const { results } = await c.env.DB.prepare(
    `SELECT ${ISSUE_COLS} FROM issues i JOIN projects p ON p.id = i.project_id
     WHERE ${where.join(' AND ')} ORDER BY i.last_seen DESC, i.id DESC LIMIT ?`,
  )
    .bind(...params, limit + 1)
    .all<IssueRow>();
  const pg = page(results, limit, (i) => [i.last_seen, i.id]);
  return c.json({ data: pg.data.map(issueView), next_cursor: pg.next_cursor });
});

async function loadIssue(c: Context<AppEnv>): Promise<IssueRow> {
  const s = ownerScope(c.get('auth'), 'p');
  const i = await c.env.DB.prepare(`SELECT i.* FROM issues i JOIN projects p ON p.id = i.project_id WHERE i.id = ? AND ${s.sql}`)
    .bind(intParam(c, 'id'), ...s.params)
    .first<IssueRow>();
  if (!i) throw new HttpError(404, 'not_found', 'Issue not found');
  return i;
}

api.get('/issues/:id', async (c) => {
  const i = await loadIssue(c);
  const { results } = await c.env.DB.prepare(
    `SELECT event_id, received_at, level, severity, release, environment, did, data
     FROM events WHERE issue_id = ? ORDER BY received_at DESC, id DESC LIMIT ?`,
  )
    .bind(i.id, ISSUE_EVENTS_LIMIT)
    .all<{ event_id: string; received_at: number; level: string; severity: string; release: string; environment: string; did: string; data: string }>();
  const events = results.map((e) => ({ ...e, data: parseJson(e.data) }));
  return c.json({
    issue: issueView(i),
    events,
    // Raw events expire after RETENTION_DAYS; the issue keeps its latest event.
    latest_event: events.length ? events[0].data : parseJson(i.latest_event_json),
  });
});

api.patch('/issues/:id', async (c) => {
  const i = await loadIssue(c);
  const b = await jsonBody(c);
  if (typeof b.status !== 'string' || !ISSUE_STATUSES.includes(b.status)) bad('status', `one of ${ISSUE_STATUSES.join(', ')}`);
  if (b.resolved_in_release !== undefined && b.resolved_in_release !== null && typeof b.resolved_in_release !== 'string')
    bad('resolved_in_release', 'string');
  const row =
    b.status === 'resolved'
      ? await c.env.DB.prepare(
          `UPDATE issues SET status = 'resolved', regression = 0, resolved_at = ?1,
             resolved_in_release = COALESCE(?2, last_release) WHERE id = ?3 RETURNING *`,
        )
          .bind(Date.now(), (b.resolved_in_release as string | undefined) ?? null, i.id)
          .first<IssueRow>()
      : await c.env.DB.prepare(`UPDATE issues SET status = ?1, resolved_at = NULL, resolved_in_release = NULL WHERE id = ?2 RETURNING *`)
          .bind(b.status, i.id)
          .first<IssueRow>();
  return c.json({ issue: issueView(row!) });
});
