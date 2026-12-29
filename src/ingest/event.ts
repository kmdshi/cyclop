import type { Alert } from '../alerts/notify';
import { parseCriticalFlows, SEVERITY_RANK_SQL, type ProjectRow } from '../db';
import { analyzeEvent } from '../processing/analyze';

type Json = Record<string, any>;

export interface EventResult {
  eventId: string;
  issueId: number | null;
  duplicate: boolean;
  alerts: Alert[];
}



/**
 * 1) INSERT OR IGNORE into events: an SDK retry is dropped and count does not grow.
 * 2) Upsert the issue by (project_id, fingerprint).
 * 3) Link the event, latest_event_json, issue_users (users_count only on a real insert).
 */
export async function processEvent(db: D1Database, project: ProjectRow, raw: Json, now: number, fallbackEventId?: string): Promise<EventResult> {
  const a = await analyzeEvent(raw, parseCriticalFlows(project), fallbackEventId);
  const dataJson = JSON.stringify(a.data);

  const ins = await db
    .prepare(
      `INSERT OR IGNORE INTO events (project_id, event_id, received_at, level, severity, release, environment, did, data)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    )
    .bind(project.id, a.eventId, now, a.level, a.severity, a.release, a.environment, a.did, dataJson)
    .run();
  if (!ins.meta.changes) return { eventId: a.eventId, issueId: null, duplicate: true, alerts: [] };
  const eventRowId = ins.meta.last_row_id;

  // In UPDATE ... SET every expression sees the OLD column values.
  const issue = await db
    .prepare(
      `INSERT INTO issues (project_id, fingerprint, title, culprit, exception_type, level, severity, status, regression,
                           count, users_count, first_seen, last_seen, first_release, last_release, environment,
                           latest_event_json, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'new', 0, 1, 0, ?8, ?8, ?9, ?9, ?10, ?11, ?8)
       ON CONFLICT (project_id, fingerprint) DO UPDATE SET
         count         = count + 1,
         title         = excluded.title,
         culprit       = COALESCE(excluded.culprit, culprit),
         level         = excluded.level,
         last_seen     = excluded.last_seen,
         first_release = COALESCE(first_release, excluded.first_release),
         last_release  = COALESCE(excluded.last_release, last_release),
         environment   = COALESCE(excluded.environment, environment),
         latest_event_json = excluded.latest_event_json,
         severity      = CASE WHEN ${SEVERITY_RANK_SQL('excluded.severity')} > ${SEVERITY_RANK_SQL('severity')} THEN excluded.severity ELSE severity END,
         regression    = CASE WHEN status = 'resolved' THEN 1 ELSE regression END,
         regressed_at  = CASE WHEN status = 'resolved' THEN excluded.last_seen ELSE regressed_at END,
         status        = CASE WHEN status = 'new' THEN 'ongoing'
                              WHEN status = 'resolved' THEN 'ongoing'
                              ELSE status END
       RETURNING id, count, severity, regressed_at, title, last_release`,
    )
    .bind(project.id, a.fingerprint, a.title, a.culprit, a.exceptionType, a.level, a.severity, now, a.release, a.environment, dataJson)
    .first<{ id: number; count: number; severity: string; regressed_at: number | null; title: string; last_release: string | null }>();
  if (!issue) throw new Error('issue upsert returned nothing');

  const stmts = [db.prepare('UPDATE events SET issue_id = ?1 WHERE id = ?2').bind(issue.id, eventRowId)];
  if (a.did) stmts.push(db.prepare('INSERT OR IGNORE INTO issue_users (issue_id, did) VALUES (?1, ?2)').bind(issue.id, a.did));
  const res = await db.batch(stmts);
  if (a.did && res[1]?.meta.changes) {
    await db.prepare('UPDATE issues SET users_count = users_count + 1 WHERE id = ?1').bind(issue.id).run();
  }

  const alerts: Alert[] = [];
  const where = `${project.name}${a.environment ? ` [${a.environment}]` : ''}`;
  if (issue.count === 1 && a.severity === 'critical') {
    alerts.push({
      kind: 'issue_new_critical',
      projectId: project.id,
      text: `🔴 ${where}: новая critical-ошибка\n${issue.title}\nissue #${issue.id}${a.release ? ` · ${a.release}` : ''}`,
      details: { issue_id: issue.id, fingerprint: a.fingerprint },
    });
  } else if (issue.regressed_at === now) {
    alerts.push({
      kind: 'issue_regression',
      projectId: project.id,
      text: `🟠 ${where}: регрессия (ошибка вернулась после resolved)\n${issue.title}\nissue #${issue.id}${a.release ? ` · ${a.release}` : ''}`,
      details: { issue_id: issue.id, fingerprint: a.fingerprint },
    });
  }
  return { eventId: a.eventId, issueId: issue.id, duplicate: false, alerts };
}
