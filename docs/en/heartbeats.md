# Heartbeats and monitors

**English** · [Русский](../ru/heartbeats.md)

A **monitor** tracks something that should run or report regularly: a backend, a bot, a cron job, an n8n workflow. Each check-in (ping) reports a status. If pings stop, the monitor goes `missed` and you get an alert.

- A monitor is identified by **project + slug**, e.g. `nightly-backup`. Slugs are lowercase: `[a-z0-9][a-z0-9_.-]*`, up to 64 characters.
- It is **created automatically** on the first check-in.
- Each monitor has an **expected interval** and a **grace period**, both in minutes.

| Status | Meaning |
|---|---|
| `ok` | The last check-in was `ok` (or `in_progress`) |
| `error` | The last check-in was `error` |
| `missed` | No check-in for longer than `interval + grace` |

Alerts are sent for `missed` and `error`, and again when the monitor is back to `ok`. Each alert is sent once per state change.

> **No interval, no `missed`.** A monitor can only go `missed` if it knows how often to expect pings. The interval can come from the SDK's schedule, from `interval=` on `/hb`, or from the API. Until it's set, the monitor still records check-ins and errors but can't go `missed`.

## Two ways to check in

### Sentry SDK check-ins

If the process already uses a Sentry SDK, use its built-in cron monitoring. The schedule you pass becomes the monitor's interval, and `checkinMargin` / `checkin_margin` becomes the grace period.

```js
// Node.js
await Sentry.withMonitor('sync-orders', () => syncOrders(), {
  schedule: { type: 'interval', value: 15, unit: 'minute' },
  checkinMargin: 5,
});
```

```python
# Python
from sentry_sdk.crons import monitor

@monitor(monitor_slug="sync-orders",
         monitor_config={"schedule": {"type": "interval", "value": 15, "unit": "minute"}, "checkin_margin": 5})
def sync_orders(): ...
```

Schedules:

- `interval` schedules (`minute`, `hour`, `day`, `week`, `month`, `year`) are converted exactly.
- `crontab` schedules are converted to an approximate interval: `*/5 * * * *` → 5 min, `0 * * * *` → 60 min, `30 3 * * *` → 1 day, `0 9 * * 1` → 1 week. If that's not precise enough, override the interval through the API.

`in_progress` check-ins count as signs of life: they clear `missed` but don't change `ok` / `error`. Durations reported by the SDK are stored with the check-in.

### Plain HTTP: `/hb`

For anything without a Sentry SDK (n8n, cron, shell scripts, other languages):

```
GET  /hb/<project_id>/<slug>?key=<public_key>&status=ok
POST /hb/<project_id>/<slug>?key=<public_key>&status=ok
```

| Parameter | Required | Description |
|---|---|---|
| `key` | yes | Project `public_key` |
| `status` | no | `ok` (default), `error` or `in_progress` |
| `interval` | no | Expected interval, minutes. Sets or updates the monitor's interval |
| `grace` | no | Grace period, minutes (default `5` for new monitors) |
| `duration` | no | Run duration, seconds |

You only need `interval` and `grace` once (or keep them in the URL, which does no harm). The `heartbeat_url` returned when you create a project is a ready-made template.

Response: `{"ok": true, "monitor": "nightly-backup", "status": "ok"}`. An invalid key returns `401`.

### URL checks

For a site, mini app or API that has nothing to send, let Cyclop check it: `POST /v1/projects/:id/monitors` with `slug` and `check_url` ([API](api.md)). Every 5 minutes the cron requests the URL; a non-2xx response or a 10 s timeout turns the monitor to `error` and sends an alert. At most 30 URL checks per deployment (Workers subrequest limit).

## Examples

### cron

```bash
# Daily backup at 03:00; ok or error depending on exit code; alert if it hasn't run in 25 hours
0 3 * * * /opt/backup.sh \
  && curl -fsS -m 10 --retry 3 "https://cyclop.example.com/hb/3/backup?key=KEY&status=ok&interval=1440&grace=60" >/dev/null \
  || curl -fsS -m 10 --retry 3 "https://cyclop.example.com/hb/3/backup?key=KEY&status=error" >/dev/null
```

### Shell script with duration

```bash
start=$(date +%s)
if ./job.sh; then status=ok; else status=error; fi
curl -fsS -m 10 "https://cyclop.example.com/hb/3/job?key=KEY&status=$status&duration=$(( $(date +%s) - start ))"
```

### n8n

1. Add an **HTTP Request** node at the end of the workflow:
   - Method: `GET`
   - URL: `https://cyclop.example.com/hb/3/crm-sync?key=KEY&status=ok&interval=60&grace=10`
2. Report failures, either way:
   - **Workflow settings → Error Workflow**: a separate workflow with *Error Trigger* → *HTTP Request* to the same URL with `status=error`; or
   - on a risky node, **Settings → On Error → Continue (using error output)**, then connect the error output to an *HTTP Request* with `status=error`.

If the workflow stops running entirely (n8n down, trigger disabled), the monitor goes `missed` after `interval + grace` minutes.

### Long-running service (bot, worker)

Send `ok` every few minutes from a background loop, with `interval` slightly above the loop period:

```bash
while true; do curl -fsS -m 10 "https://cyclop.example.com/hb/3/worker?key=KEY&interval=5&grace=5" >/dev/null; sleep 240; done
```

## Changing monitor settings

```bash
# list
curl https://cyclop.example.com/v1/projects/3/monitors -H "Authorization: Bearer $CYCLOP_TOKEN"

# set interval and grace
curl -X PATCH https://cyclop.example.com/v1/monitors/12 \
  -H "Authorization: Bearer $CYCLOP_TOKEN" -H "Content-Type: application/json" \
  -d '{"expected_interval_minutes": 60, "grace_minutes": 15}'

# stop tracking misses
curl -X PATCH https://cyclop.example.com/v1/monitors/12 \
  -H "Authorization: Bearer $CYCLOP_TOKEN" -H "Content-Type: application/json" \
  -d '{"expected_interval_minutes": null}'
```

Note: an interval sent by an SDK schedule or by `/hb?interval=` overrides the value set through the API.
