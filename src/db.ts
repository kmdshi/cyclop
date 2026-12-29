import { DEFAULT_CRITICAL_FLOWS } from './config';

export interface ProjectRow {
  id: number;
  owner_id: string | null;
  name: string;
  platform: string;
  public_key: string;
  critical_flows: string;
  silence_hours: number;
  silence_alert_enabled: number;
  last_seen_at: number | null;
  silence_alerted: number;
  created_at: number;
}

export function parseCriticalFlows(p: Pick<ProjectRow, 'critical_flows'>): string[] {
  try {
    const v = JSON.parse(p.critical_flows);
    return Array.isArray(v) ? v.map(String) : DEFAULT_CRITICAL_FLOWS;
  } catch {
    return DEFAULT_CRITICAL_FLOWS;
  }
}

export async function touchProject(db: D1Database, projectId: number, now: number): Promise<void> {
  await db.prepare('UPDATE projects SET last_seen_at = ?1 WHERE id = ?2').bind(now, projectId).run();
}

export async function getMeta(db: D1Database, key: string): Promise<string | null> {
  const r = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first<{ value: string }>();
  return r?.value ?? null;
}

export async function setMeta(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare('INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, value)
    .run();
}

export const SEVERITY_RANK_SQL = (col: string) =>
  `(CASE ${col} WHEN 'critical' THEN 3 WHEN 'high' THEN 2 WHEN 'medium' THEN 1 ELSE 0 END)`;
