import { MAX_SESSION_AGGREGATES } from '../config';

type Json = Record<string, any>;

const STATUSES = new Set(['ok', 'exited', 'crashed', 'abnormal']);

function ts(v: unknown, fallback: number): number {
  if (typeof v === 'number' && isFinite(v)) return v < 1e12 ? Math.round(v * 1000) : Math.round(v); // seconds or ms
  if (typeof v === 'string') {
    const t = Date.parse(v);
    if (!isNaN(t)) return t;
  }
  return fallback;
}

function s(v: unknown, max: number): string | null {
  return v == null || v === '' ? null : String(v).slice(0, max);
}

/** `session`: a single client app session. */
export function sessionStatement(db: D1Database, projectId: number, p: Json, now: number): D1PreparedStatement | null {
  const sid = s(p.sid, 64);
  if (!sid) return null;
  const status = STATUSES.has(p.status) ? p.status : 'ok';
  const attrs = p.attrs ?? {};
  const errors = Number.isFinite(p.errors) ? Math.max(0, Math.floor(p.errors)) : 0;
  return db
    .prepare(
      `INSERT INTO sessions (project_id, sid, did, release, environment, status, errors, started_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT (project_id, sid) DO UPDATE SET
         did         = COALESCE(excluded.did, did),
         release     = COALESCE(excluded.release, release),
         environment = COALESCE(excluded.environment, environment),
         status      = CASE WHEN status IN ('crashed', 'abnormal') THEN status ELSE excluded.status END,
         errors      = MAX(errors, excluded.errors),
         updated_at  = excluded.updated_at`,
    )
    .bind(projectId, sid, s(p.did, 128), s(attrs.release, 200), s(attrs.environment, 64), status, errors, ts(p.started, now), now);
}

/** `sessions`: per-minute aggregates from server SDKs. */
export function sessionAggregateStatements(db: D1Database, projectId: number, p: Json, now: number): D1PreparedStatement[] {
  const aggs = Array.isArray(p.aggregates) ? p.aggregates.slice(0, MAX_SESSION_AGGREGATES) : [];
  const release = s(p.attrs?.release, 200) ?? '';
  const env = s(p.attrs?.environment, 64) ?? '';
  const n = (v: unknown) => (typeof v === 'number' && v > 0 ? Math.floor(v) : 0);
  return aggs
    .filter((a: unknown) => a && typeof a === 'object')
    .map((a: Json) => {
      const bucket = Math.floor(ts(a.started, now) / 60_000) * 60_000;
      return db
        .prepare(
          `INSERT INTO session_aggregates (project_id, bucket_start, release, environment, exited, errored, crashed, abnormal)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
           ON CONFLICT (project_id, bucket_start, release, environment) DO UPDATE SET
             exited = exited + excluded.exited, errored = errored + excluded.errored,
             crashed = crashed + excluded.crashed, abnormal = abnormal + excluded.abnormal`,
        )
        .bind(projectId, bucket, release, env, n(a.exited), n(a.errored), n(a.crashed), n(a.abnormal));
    });
}
