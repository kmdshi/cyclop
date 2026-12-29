import { sendAlert } from '../alerts/notify';
import { AGGREGATES_RETENTION_DAYS, CLEANUP_INTERVAL_MS, RETENTION_DAYS } from '../config';
import { getMeta, setMeta } from '../db';
import type { Env } from '../env';
import { runUrlChecks } from './urls';

const DAY = 24 * 3600_000;

function ago(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m} мин`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} ч` : `${Math.round(h / 24)} дн`;
}

export async function checkMonitors(env: Env, now: number): Promise<void> {
  const db = env.DB;
  await db
    .prepare(
      `UPDATE monitors SET status = 'missed'
       WHERE status != 'missed' AND expected_interval_minutes IS NOT NULL AND last_checkin_at IS NOT NULL
         AND last_checkin_at + (expected_interval_minutes + grace_minutes) * 60000 < ?1`,
    )
    .bind(now)
    .run();

  const { results } = await db
    .prepare(
      `SELECT m.id, m.slug, m.status, m.alerted_state, m.last_checkin_at, m.expected_interval_minutes, m.check_url, p.id AS project_id, p.name AS project
       FROM monitors m JOIN projects p ON p.id = m.project_id
       WHERE (m.status IN ('missed', 'error') AND COALESCE(m.alerted_state, '') != m.status)
          OR (m.status = 'ok' AND m.alerted_state IS NOT NULL)`,
    )
    .all<{ id: number; slug: string; status: string; alerted_state: string | null; last_checkin_at: number | null; expected_interval_minutes: number | null; check_url: string | null; project_id: number; project: string }>();

  for (const m of results) {
    const name = `${m.project} / ${m.slug}`;
    let kind: 'monitor_missed' | 'monitor_error' | 'monitor_recovered';
    let text: string;
    if (m.status === 'missed') {
      kind = 'monitor_missed';
      text = `⏰ ${name}: нет пинга ${m.last_checkin_at ? ago(now - m.last_checkin_at) : ''} (ожидался каждые ${m.expected_interval_minutes} мин)`;
    } else if (m.status === 'error') {
      kind = 'monitor_error';
      text = m.check_url ? `❌ ${name}: ${m.check_url} не отвечает 2xx` : `❌ ${name}: check-in со статусом error`;
    } else {
      kind = 'monitor_recovered';
      text = `✅ ${name}: снова живо`;
    }
    const ok = await sendAlert(env, { kind, projectId: m.project_id, text, details: { monitor_id: m.id, slug: m.slug } }, now);
    if (ok) {
      await db.prepare('UPDATE monitors SET alerted_state = ?1 WHERE id = ?2').bind(m.status === 'ok' ? null : m.status, m.id).run();
    }
  }
}

/** Projects without monitors. Projects that never sent data are not alerted. */
export async function checkSilence(env: Env, now: number): Promise<void> {
  const db = env.DB;
  const { results } = await db
    .prepare(
      `SELECT p.id, p.name, p.last_seen_at, p.silence_hours, p.silence_alerted,
              (p.last_seen_at < ?1 - p.silence_hours * 3600000) AS is_silent
       FROM projects p
       WHERE p.last_seen_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM monitors m WHERE m.project_id = p.id)
         AND ( (p.silence_alert_enabled = 1 AND p.silence_alerted = 0 AND p.last_seen_at < ?1 - p.silence_hours * 3600000)
            OR (p.silence_alerted = 1 AND (p.last_seen_at >= ?1 - p.silence_hours * 3600000 OR p.silence_alert_enabled = 0)) )`,
    )
    .bind(now)
    .all<{ id: number; name: string; last_seen_at: number; silence_hours: number; silence_alerted: number; is_silent: number }>();

  for (const p of results) {
    if (!p.silence_alerted) {
      const ok = await sendAlert(env, { kind: 'project_silent', projectId: p.id, text: `🔇 ${p.name}: тишина ${ago(now - p.last_seen_at)} (порог ${p.silence_hours} ч)` }, now);
      if (ok) await db.prepare('UPDATE projects SET silence_alerted = 1 WHERE id = ?').bind(p.id).run();
    } else {
      // Clear the flag; send "alive again" only if data actually came back.
      const ok = p.is_silent ? true : await sendAlert(env, { kind: 'project_alive', projectId: p.id, text: `✅ ${p.name}: снова присылает данные` }, now);
      if (ok) await db.prepare('UPDATE projects SET silence_alerted = 0 WHERE id = ?').bind(p.id).run();
    }
  }
}

export async function cleanup(env: Env, now: number, force = false): Promise<boolean> {
  const db = env.DB;
  const last = Number((await getMeta(db, 'last_cleanup_at')) ?? 0);
  if (!force && now - last < CLEANUP_INTERVAL_MS) return false;
  const raw = now - RETENTION_DAYS * DAY;
  const agg = now - AGGREGATES_RETENTION_DAYS * DAY;
  await db.batch([
    db.prepare('DELETE FROM events WHERE received_at < ?').bind(raw),
    db.prepare('DELETE FROM sessions WHERE updated_at < ?').bind(raw),
    db.prepare('DELETE FROM checkins WHERE received_at < ?').bind(raw),
    db.prepare('DELETE FROM session_aggregates WHERE bucket_start < ?').bind(agg),
    db.prepare('DELETE FROM alerts WHERE created_at < ?').bind(agg),
  ]);
  await setMeta(db, 'last_cleanup_at', String(now));
  return true;
}

export async function runCron(env: Env, now = Date.now()): Promise<void> {
  for (const [name, job] of [
    ['urls', () => runUrlChecks(env, now)],
    ['monitors', () => checkMonitors(env, now)],
    ['silence', () => checkSilence(env, now)],
    ['cleanup', () => cleanup(env, now)],
  ] as const) {
    try {
      await job();
    } catch (e) {
      console.error(`cron ${name} failed`, e);
    }
  }
}
