import { parseCriticalFlows, type ProjectRow } from '../db';

const DAY = 24 * 3600_000;

export interface MonitorRow {
  id: number;
  project_id: number;
  slug: string;
  status: string;
  expected_interval_minutes: number | null;
  grace_minutes: number;
  last_checkin_at: number | null;
  last_status: string | null;
  last_duration: number | null;
  alerted_state: string | null;
  check_url: string | null;
  created_at: number;
}

export function monitorView(m: MonitorRow) {
  const next =
    m.expected_interval_minutes != null && m.last_checkin_at != null
      ? m.last_checkin_at + (m.expected_interval_minutes + m.grace_minutes) * 60_000
      : null;
  return {
    id: m.id,
    project_id: m.project_id,
    slug: m.slug,
    status: m.status,
    expected_interval_minutes: m.expected_interval_minutes,
    grace_minutes: m.grace_minutes,
    last_checkin_at: m.last_checkin_at,
    last_checkin_status: m.last_status,
    last_duration_sec: m.last_duration,
    deadline_at: next,
    check_url: m.check_url,
    created_at: m.created_at,
  };
}

export function projectView(p: ProjectRow) {
  return {
    id: p.id,
    owner_id: p.owner_id,
    name: p.name,
    platform: p.platform,
    public_key: p.public_key,
    critical_flows: parseCriticalFlows(p),
    silence_hours: p.silence_hours,
    silence_alert_enabled: !!p.silence_alert_enabled,
    last_seen_at: p.last_seen_at,
    created_at: p.created_at,
  };
}

/**
 * With monitors: silent if any is missed.
 * Without: silent if nothing arrived for silence_hours (always alive when the silence alert is off).
 */
export function liveness(p: ProjectRow, monitors: MonitorRow[], now: number): 'alive' | 'silent' {
  if (monitors.length) return monitors.some((m) => m.status === 'missed') ? 'silent' : 'alive';
  if (!p.silence_alert_enabled) return 'alive';
  if (p.last_seen_at == null) return 'silent';
  return now - p.last_seen_at > p.silence_hours * 3600_000 ? 'silent' : 'alive';
}

export async function projectsWithHealth(db: D1Database, projects: ProjectRow[], now = Date.now()) {
  if (!projects.length) return [];
  const ids = projects.map((p) => p.id);
  const ph = 'SELECT value FROM json_each(?)'; // one bound param instead of N: D1 allows at most 100
  const idsJson = JSON.stringify(ids);
  const since = now - DAY;

  const [sess, aggs, mons, iss] = await db.batch([
    db
      .prepare(
        `SELECT project_id, COUNT(*) AS sessions, SUM(status = 'crashed') AS crashed, COUNT(DISTINCT did) AS installs
         FROM sessions WHERE project_id IN (${ph}) AND updated_at >= ? GROUP BY project_id`,
      )
      .bind(idsJson, since),
    db
      .prepare(
        `SELECT project_id, SUM(exited + errored + crashed + abnormal) AS sessions, SUM(crashed) AS crashed
         FROM session_aggregates WHERE project_id IN (${ph}) AND bucket_start >= ? GROUP BY project_id`,
      )
      .bind(idsJson, since),
    db.prepare(`SELECT * FROM monitors WHERE project_id IN (${ph}) ORDER BY slug`).bind(idsJson),
    db
      .prepare(
        `SELECT project_id, severity, COUNT(*) AS n FROM issues
         WHERE project_id IN (${ph}) AND status != 'resolved' GROUP BY project_id, severity`,
      )
      .bind(idsJson),
  ]);

  type S = { project_id: number; sessions: number; crashed: number; installs?: number };
  const sessBy = new Map((sess.results as S[]).map((r) => [r.project_id, r]));
  const aggBy = new Map((aggs.results as S[]).map((r) => [r.project_id, r]));
  const monBy = new Map<number, MonitorRow[]>();
  for (const m of mons.results as unknown as MonitorRow[]) monBy.set(m.project_id, [...(monBy.get(m.project_id) ?? []), m]);
  const issBy = new Map<number, Record<string, number>>();
  for (const r of iss.results as { project_id: number; severity: string; n: number }[]) {
    const o = issBy.get(r.project_id) ?? { critical: 0, high: 0, medium: 0, low: 0 };
    o[r.severity] = r.n;
    issBy.set(r.project_id, o);
  }

  return projects.map((p) => {
    const s = sessBy.get(p.id);
    const a = aggBy.get(p.id);
    const total = (s?.sessions ?? 0) + (a?.sessions ?? 0);
    const crashed = (s?.crashed ?? 0) + (a?.crashed ?? 0);
    const monitors = monBy.get(p.id) ?? [];
    return {
      ...projectView(p),
      health: {
        status: liveness(p, monitors, now),
        last_seen_at: p.last_seen_at,
        active_installs_24h: s?.installs ?? 0,
        sessions_24h: total,
        crash_free_sessions_24h: total ? Math.round((1 - crashed / total) * 10000) / 100 : null,
        monitors: monitors.map(monitorView),
        open_issues: issBy.get(p.id) ?? { critical: 0, high: 0, medium: 0, low: 0 },
      },
    };
  });
}
