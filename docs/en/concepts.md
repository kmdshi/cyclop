# How it works

**English** · [Русский](../ru/concepts.md)

## Grouping errors into issues

Each error gets a **fingerprint**, and events with the same fingerprint in the same project form one **issue**.

The fingerprint is built from:

1. **The exception type plus the 5 most recent stack frames from your own code** (`in_app` frames). Each frame contributes its module/file and function name. Line and column numbers are ignored, so an issue survives unrelated code edits.
   The stack is taken from the exception, or, for native crashes (e.g. iOS), from the crashed thread.
2. **If there are no in-app frames:** the exception type plus a normalized message. Numbers, hex values, memory addresses, UUIDs and `file:line:col` positions are removed, so `Order 1001 failed` and `Order 98 failed` group together.

A custom `fingerprint` set in the SDK (including `{{ default }}`) is respected.

## Issue lifecycle

```
 new ──(more events)──► ongoing ──(you resolve it)──► resolved
                           ▲                              │
                           └────(new event: regression)───┘
```

- **new**: seen once.
- **ongoing**: seen more than once.
- **resolved**: set by you via the API. Cyclop remembers when, and in which release (`resolved_in_release`, by default the last release seen).
- **Regression**: a resolved issue gets a new event. It goes back to `ongoing` with `regression: true`, and you get an alert.

Each issue tracks `count`, `users_count` (unique users/devices), `first_seen` / `last_seen`, `first_release` / `last_release`, `environment`, and its highest severity ([how severity works](severity.md)).

SDKs sometimes resend the same event. Duplicate `event_id`s are dropped and don't increase the count.

## App health

Mobile, browser and desktop SDKs report **sessions**. For each project, over the last 24 hours:

- **active installs**: unique devices with a session;
- **sessions**;
- **crash-free sessions %**: the share of sessions that didn't crash.

Server SDKs send pre-aggregated session counts. These are included in sessions and crash-free rate.

## Project liveness

Each project has a `status` of `alive` or `silent`, and a `last_seen_at`: the server time of the last thing received (error, session or check-in).

- **Projects with monitors** are `silent` if any monitor is `missed`.
- **Projects without monitors** are `silent` if nothing has arrived for `silence_hours` (default 6).

Some apps are rarely used, so silence there means nothing. Turn silence detection off for them:

```bash
curl -X PATCH https://cyclop.example.com/v1/projects/3 \
  -H "Authorization: Bearer $CYCLOP_TOKEN" -H "Content-Type: application/json" \
  -d '{"silence_alert_enabled": false}'
```

Projects that have never sent anything don't raise silence alerts.

## Alerts

Cyclop checks monitors and silence every 5 minutes. Each alert is sent **once per state change**. There's no repeat while the state lasts.

| Alert | When |
|---|---|
| ⏰ monitor missed | no check-in for `interval + grace` |
| ❌ monitor error | a check-in reported `error` |
| ✅ monitor recovered | a missed/errored monitor checked in `ok` |
| 🔇 project silent | no data for `silence_hours` (projects without monitors) |
| ✅ project alive | data arrived again |
| 🔴 new critical issue | the first event of a new issue is `critical` |
| 🟠 regression | a resolved issue got a new event |

Channels: Telegram and/or a webhook that receives JSON:

```json
{ "kind": "monitor_missed", "project_id": 3, "text": "…", "details": { "monitor_id": 12, "slug": "backup" }, "at": 1798528555634 }
```

## Limits

| | |
|---|---|
| Request body | 1 MB (5 MB after decompression) |
| Errors per request | 5 |
| Processed items per request | 20 |
| Stack frames stored per exception | 50 (most recent) |
| Breadcrumbs stored per event | 50 (most recent) |
| String length | 2 KB |
| Compression | `gzip`, `deflate` |

## Retention

| Data | Kept |
|---|---|
| Raw events, sessions, check-ins | 3 days |
| Session aggregates | 30 days |
| Issues, monitors, projects, affected-user counts | until deleted |

Every issue keeps a copy of its **latest event**, so you can still see a stack trace after the raw events have expired.
