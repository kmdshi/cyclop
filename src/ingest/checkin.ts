import { DEFAULT_GRACE_MINUTES } from '../config';

type Json = Record<string, any>;

export type CheckinStatus = 'in_progress' | 'ok' | 'error';
export const CHECKIN_STATUSES: CheckinStatus[] = ['in_progress', 'ok', 'error'];

export interface CheckinInput {
  slug: string;
  status: CheckinStatus;
  durationSec?: number | null;
  checkInId?: string | null;
  intervalMinutes?: number | null;
  graceMinutes?: number | null;
  source: 'sdk' | 'hb' | 'url';
}

export const SLUG_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/;

export function normalizeSlug(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const v = s.trim().toLowerCase();
  return SLUG_RE.test(v) ? v : null;
}

const UNIT_MIN: Record<string, number> = { minute: 1, hour: 60, day: 1440, week: 10080, month: 43200, year: 525600 };

/** Rough crontab interval in minutes; good enough for missed detection. */
export function estimateCronIntervalMinutes(expr: string): number | null {
  const macros: Record<string, number> = { '@hourly': 60, '@daily': 1440, '@midnight': 1440, '@weekly': 10080, '@monthly': 43200, '@yearly': 525600, '@annually': 525600 };
  const e = expr.trim().toLowerCase();
  if (macros[e]) return macros[e];
  const f = e.split(/\s+/);
  if (f.length !== 5) return null;
  const [min, hour, dom, , dow] = f;
  const step = (x: string) => /^\*\/(\d+)$/.exec(x)?.[1];
  const count = (x: string) => x.split(',').length;
  if (min === '*') return 1;
  if (hour === '*') return step(min) ? Number(step(min)) : Math.max(1, Math.floor(60 / count(min)));
  if (step(hour)) return Number(step(hour)) * 60;
  if (dom === '*' && dow === '*') return Math.max(1, Math.floor(1440 / count(hour)));
  if (dow !== '*') return /[-,]/.test(dow) ? 1440 : 10080;
  return 43200;
}

export function parseMonitorConfig(cfg: Json | undefined): { interval: number | null; grace: number | null } {
  if (!cfg || typeof cfg !== 'object') return { interval: null, grace: null };
  let interval: number | null = null;
  const sch = cfg.schedule;
  if (sch?.type === 'interval' && Number(sch.value) > 0) interval = Math.round(Number(sch.value) * (UNIT_MIN[sch.unit] ?? 1));
  else if (sch?.type === 'crontab' && typeof sch.value === 'string') interval = estimateCronIntervalMinutes(sch.value);
  const g = Number(cfg.checkin_margin);
  return { interval, grace: Number.isFinite(g) && g >= 0 ? Math.round(g) : null };
}

export function checkinFromSentry(p: Json): CheckinInput | null {
  const slug = normalizeSlug(p.monitor_slug);
  if (!slug || !CHECKIN_STATUSES.includes(p.status)) return null;
  const { interval, grace } = parseMonitorConfig(p.monitor_config);
  return {
    slug,
    status: p.status,
    durationSec: typeof p.duration === 'number' ? p.duration : null,
    checkInId: typeof p.check_in_id === 'string' ? p.check_in_id.slice(0, 64) : null,
    intervalMinutes: interval,
    graceMinutes: grace,
    source: 'sdk',
  };
}

/** in_progress counts as alive: it clears missed but leaves ok/error as is. */
export function checkinStatements(db: D1Database, projectId: number, c: CheckinInput, now: number): D1PreparedStatement[] {
  const initialStatus = c.status === 'in_progress' ? 'ok' : c.status;
  return [
    db
      .prepare(
        `INSERT INTO monitors (project_id, slug, status, expected_interval_minutes, grace_minutes, last_checkin_at, last_status, last_duration, created_at)
         VALUES (?1, ?2, ?3, ?4, COALESCE(?5, ${DEFAULT_GRACE_MINUTES}), ?6, ?7, ?8, ?6)
         ON CONFLICT (project_id, slug) DO UPDATE SET
           last_checkin_at = excluded.last_checkin_at,
           last_status     = excluded.last_status,
           last_duration   = COALESCE(excluded.last_duration, last_duration),
           status          = CASE WHEN excluded.last_status = 'in_progress'
                                  THEN (CASE WHEN status = 'missed' THEN 'ok' ELSE status END)
                                  ELSE excluded.status END,
           expected_interval_minutes = COALESCE(?4, expected_interval_minutes),
           grace_minutes   = COALESCE(?5, grace_minutes)`,
      )
      .bind(projectId, c.slug, initialStatus, c.intervalMinutes ?? null, c.graceMinutes ?? null, now, c.status, c.durationSec ?? null),
    db
      .prepare(
        `INSERT INTO checkins (monitor_id, check_in_id, status, duration, source, received_at)
         SELECT id, ?3, ?4, ?5, ?6, ?7 FROM monitors WHERE project_id = ?1 AND slug = ?2`,
      )
      .bind(projectId, c.slug, c.checkInId ?? null, c.status, c.durationSec ?? null, c.source, now),
  ];
}
