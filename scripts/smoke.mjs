// The official @sentry/node sends an error, a session and a check-in to a local `wrangler dev`,
// plus a plain /hb heartbeat; then the result is read back through the Management API.
//
//   npm run dev            (in another terminal)
//   npm run smoke
//
// Env: CYCLOP_URL (default http://127.0.0.1:8787), ADMIN_TOKEN (default dev-token)

import * as Sentry from '@sentry/node';

const BASE = process.env.CYCLOP_URL ?? 'http://127.0.0.1:8787';
const TOKEN = process.env.ADMIN_TOKEN ?? 'dev-token';

async function api(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(json)}`);
  return json;
}

const log = (title, v) => console.log(`\n── ${title} ──\n` + (typeof v === 'string' ? v : JSON.stringify(v, null, 2)));

const created = await api('POST', '/v1/projects', { name: `smoke-${Date.now()}`, platform: 'node' });
const { project, dsn, heartbeat_url } = created;
log('Project created', { id: project.id, dsn, heartbeat_url });

Sentry.init({
  dsn,
  release: 'smoke@1.0.0',
  environment: 'dev',
  tracesSampleRate: 0,
  debug: !!process.env.SENTRY_DEBUG,
});
Sentry.setUser({ id: 'install-42' });

Sentry.startSession();

// Same error, different numbers in the message → one issue, count = 2
function chargeCard(orderId) {
  throw new Error(`Payment declined for order ${orderId}`);
}
for (const orderId of [1001, 2002]) {
  try {
    chargeCard(orderId);
  } catch (e) {
    Sentry.withScope((scope) => {
      scope.setTag('flow', 'payment'); // → severity critical
      Sentry.captureException(e);
    });
  }
}
try {
  throw Object.assign(new Error('getaddrinfo ENOTFOUND api.example.invalid'), { code: 'ENOTFOUND' });
} catch (e) {
  Sentry.captureException(e);
}

Sentry.endSession();

const monitorConfig = { schedule: { type: 'interval', value: 10, unit: 'minute' }, checkinMargin: 2, maxRuntime: 5 };
const checkInId = Sentry.captureCheckIn({ monitorSlug: 'nightly-report', status: 'in_progress' }, monitorConfig);
await new Promise((r) => setTimeout(r, 300));
Sentry.captureCheckIn({ checkInId, monitorSlug: 'nightly-report', status: 'ok', duration: 0.3 }, monitorConfig);

const flushed = await Sentry.flush(10_000);
log('Sentry.flush()', String(flushed));

const hbUrl = heartbeat_url.replace('<slug>', 'n8n-sync') + '&interval=60';
const hb = await fetch(hbUrl).then((r) => r.json());
log(`GET ${hbUrl}`, hb);

await new Promise((r) => setTimeout(r, 300));
const issues = await api('GET', `/v1/issues?project_id=${project.id}`);
log(
  'Issues',
  issues.data.map((i) => ({ id: i.id, title: i.title, severity: i.severity, status: i.status, count: i.count, users_count: i.users_count, release: i.last_release })),
);
if (issues.data[0]) {
  const detail = await api('GET', `/v1/issues/${issues.data.find((i) => i.severity === 'critical')?.id ?? issues.data[0].id}`);
  const ev = detail.events[0]?.data;
  log('Latest event of the critical issue', {
    events: detail.events.length,
    exception: ev?.exception?.map((x) => `${x.type}: ${x.value} (${x.stacktrace?.frames?.length ?? 0} frames)`),
    tags: ev?.tags,
    runtime: ev?.contexts?.runtime,
    os: ev?.contexts?.os?.name,
  });
}
const monitors = await api('GET', `/v1/projects/${project.id}/monitors`);
log('Monitors', monitors.data.map((m) => ({ id: m.id, slug: m.slug, status: m.status, interval: m.expected_interval_minutes, grace: m.grace_minutes, last: m.last_checkin_status })));
const health = await api('GET', `/v1/projects/${project.id}`);
log('Project health', health.project.health);

const fail = [];
const crit = issues.data.find((i) => i.severity === 'critical');
if (!crit || crit.count !== 2) fail.push('expected a critical issue with count = 2');
if (!issues.data.find((i) => i.severity === 'low')) fail.push('expected a low issue (network error)');
if (!monitors.data.find((m) => m.slug === 'nightly-report' && m.status === 'ok' && m.expected_interval_minutes === 10)) fail.push('missing monitor nightly-report');
if (!monitors.data.find((m) => m.slug === 'n8n-sync' && m.expected_interval_minutes === 60)) fail.push('missing monitor n8n-sync');
if (!health.project.health.sessions_24h) fail.push('session not recorded');
console.log(fail.length ? `\n❌ FAIL: ${fail.join('; ')}` : '\n✅ OK: issue, monitor, session and heartbeat created');
process.exit(fail.length ? 1 : 0);
