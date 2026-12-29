import type { Env } from '../env';

export type AlertKind =
  | 'monitor_missed'
  | 'monitor_error'
  | 'monitor_recovered'
  | 'project_silent'
  | 'project_alive'
  | 'issue_new_critical'
  | 'issue_regression';

export interface Alert {
  kind: AlertKind;
  projectId: number | null;
  text: string;
  details?: Record<string, unknown>;
}

/** True if at least one channel delivered (or no channel is configured). */
export async function sendAlert(env: Env, alert: Alert, now = Date.now()): Promise<boolean> {
  const jobs: Promise<boolean>[] = [];

  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    jobs.push(
      fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: alert.text, disable_web_page_preview: true }),
      }).then(
        (r) => r.ok,
        () => false,
      ),
    );
  }
  if (env.ALERT_WEBHOOK_URL) {
    jobs.push(
      fetch(env.ALERT_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: alert.kind, project_id: alert.projectId, text: alert.text, details: alert.details ?? {}, at: now }),
      }).then(
        (r) => r.ok,
        () => false,
      ),
    );
  }

  const results = await Promise.all(jobs);
  const delivered = results.length === 0 || results.some(Boolean);
  if (!jobs.length) console.log(`[alert] ${alert.kind}: ${alert.text}`);

  try {
    await env.DB.prepare('INSERT INTO alerts (project_id, kind, message, delivered, created_at) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(alert.projectId, alert.kind, alert.text, delivered ? 1 : 0, now)
      .run();
  } catch (e) {
    console.error('alert log failed', e);
  }
  return delivered;
}
