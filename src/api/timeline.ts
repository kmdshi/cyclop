import { RETENTION_DAYS } from '../config';

const HOUR = 3600_000;
export const MAX_TIMELINE_HOURS = RETENTION_DAYS * 24;
const MAX_CHECKINS = 2000;
const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
type Severity = (typeof SEVERITIES)[number];

export interface TimelineRows {
  events: { h: number; severity: string; n: number }[];
  sessions: { h: number; total: number; crashed: number }[];
  checkins: { monitor_id: number; status: string; duration: number | null; received_at: number }[];
}

/** Hourly buckets, oldest first. The last bucket is the current, unfinished hour. */
export function buildTimeline(rows: TimelineRows, hours: number, now: number) {
  const last = Math.floor(now / HOUR);
  const first = last - hours + 1;
  const idx = (h: number) => h - first;
  const events = Array.from({ length: hours }, () => ({ critical: 0, high: 0, medium: 0, low: 0 }) as Record<Severity, number>);
  for (const r of rows.events) {
    const i = idx(r.h);
    const sev = (SEVERITIES as readonly string[]).includes(r.severity) ? (r.severity as Severity) : 'medium';
    if (i >= 0 && i < hours) events[i][sev] += r.n;
  }
  const sessions = Array.from({ length: hours }, () => ({ total: 0, crashed: 0 }));
  for (const r of rows.sessions) {
    const i = idx(r.h);
    if (i < 0 || i >= hours) continue;
    sessions[i].total += r.total;
    sessions[i].crashed += r.crashed;
  }
  const checkins: Record<number, { at: number; status: string; duration: number | null }[]> = {};
  for (const c of rows.checkins) (checkins[c.monitor_id] ??= []).push({ at: c.received_at, status: c.status, duration: c.duration });
  return {
    hours: Array.from({ length: hours }, (_, i) => (first + i) * HOUR),
    events,
    sessions,
    checkins,
  };
}

export async function loadTimeline(db: D1Database, projectId: number, hours: number, now = Date.now()) {
  const since = (Math.floor(now / HOUR) - hours + 1) * HOUR;
  const [ev, sess, agg, chk] = await db.batch([
    db
      .prepare(`SELECT received_at / ${HOUR} AS h, severity, COUNT(*) AS n FROM events WHERE project_id = ? AND received_at >= ? GROUP BY h, severity`)
      .bind(projectId, since),
    db
      .prepare(`SELECT started_at / ${HOUR} AS h, COUNT(*) AS total, SUM(status = 'crashed') AS crashed FROM sessions WHERE project_id = ? AND started_at >= ? GROUP BY h`)
      .bind(projectId, since),
    db
      .prepare(
        `SELECT bucket_start / ${HOUR} AS h, SUM(exited + errored + crashed + abnormal) AS total, SUM(crashed) AS crashed
         FROM session_aggregates WHERE project_id = ? AND bucket_start >= ? GROUP BY h`,
      )
      .bind(projectId, since),
    db
      .prepare(
        `SELECT c.monitor_id, c.status, c.duration, c.received_at FROM checkins c JOIN monitors m ON m.id = c.monitor_id
         WHERE m.project_id = ? AND c.received_at >= ? ORDER BY c.received_at DESC LIMIT ${MAX_CHECKINS}`,
      )
      .bind(projectId, since),
  ]);
  const rows: TimelineRows = {
    events: ev.results as TimelineRows['events'],
    sessions: [...(sess.results as TimelineRows['sessions']), ...(agg.results as TimelineRows['sessions'])],
    checkins: (chk.results as TimelineRows['checkins']).reverse(),
  };
  // Integer division in SQLite already floors; normalize in case D1 returns floats.
  for (const r of [...rows.events, ...rows.sessions]) r.h = Math.floor(r.h);
  return buildTimeline(rows, hours, now);
}
