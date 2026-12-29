import { checkinStatements } from '../ingest/checkin';
import type { Env } from '../env';

/** Subrequests per cron run are limited (50 on the free plan); alerts need some too. */
export const MAX_URL_CHECKS = 30;
export const URL_CHECK_INTERVAL_MINUTES = 5;
const TIMEOUT_MS = 10_000;

export function validCheckUrl(u: unknown): string | null {
  if (typeof u !== 'string' || u.length > 2048) return null;
  try {
    const url = new URL(u.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Requests every check_url and records the result as a check-in of that monitor. */
export async function runUrlChecks(env: Env, now: number, fetcher: typeof fetch = fetch): Promise<void> {
  const { results } = await env.DB.prepare('SELECT project_id, slug, check_url FROM monitors WHERE check_url IS NOT NULL ORDER BY id LIMIT ?')
    .bind(MAX_URL_CHECKS)
    .all<{ project_id: number; slug: string; check_url: string }>();
  const checks = await Promise.all(
    results.map(async (m) => {
      const t0 = Date.now();
      let ok = false;
      try {
        const res = await fetcher(m.check_url, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': 'Cyclop uptime check' } });
        ok = res.ok;
        await res.body?.cancel();
      } catch {
        ok = false;
      }
      return { m, ok, duration: (Date.now() - t0) / 1000 };
    }),
  );
  const stmts = checks.flatMap(({ m, ok, duration }) =>
    checkinStatements(env.DB, m.project_id, { slug: m.slug, status: ok ? 'ok' : 'error', durationSec: duration, source: 'url' }, now),
  );
  if (stmts.length) await env.DB.batch(stmts);
}
