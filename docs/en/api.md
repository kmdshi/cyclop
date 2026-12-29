# Management API

**English** · [Русский](../ru/api.md)

A plain REST API for reading data and managing projects, usable from any client.

- Base path: `/v1`
- Auth: `Authorization: Bearer <token>`
- JSON in, JSON out
- Timestamps: Unix time in **milliseconds**

## Errors

All errors share one shape:

```json
{ "error": { "code": "validation_error", "message": "silence_hours: integer >= 1" } }
```

| HTTP | `code` |
|---|---|
| 400 | `bad_json`, `bad_limit`, `bad_cursor` |
| 401 | `unauthorized` |
| 404 | `not_found` |
| 422 | `validation_error` |
| 500 | `internal_error` |

## Pagination

List endpoints take `limit` (default 50, max 200) and `cursor`:

```json
{ "data": [ ... ], "next_cursor": "WzE3OTg1Mjg1ODg4MDcsNV0" }
```

Pass `next_cursor` as `?cursor=` to get the next page. A `null` cursor means this is the last page.

---

## Projects

### `POST /v1/projects`

```json
{ "name": "Shop iOS", "platform": "ios", "critical_flows": ["auth", "payment"], "silence_hours": 12, "silence_alert_enabled": true }
```

| Field | Type | |
|---|---|---|
| `name` | string, 1–100 | required |
| `platform` | `flutter` / `ios` / `web` / `node` / `python` / `bot` / `other` | default `other` |
| `critical_flows` | string[] | default `["auth","payment","onboarding"]` |
| `silence_hours` | integer ≥ 1 | default `6` |
| `silence_alert_enabled` | boolean | default `true` |

**201:**

```json
{
  "project": { /* project with health, see below */ },
  "dsn": "https://5b2f8b…@cyclop.example.com/3",
  "heartbeat_url": "https://cyclop.example.com/hb/3/<slug>?key=5b2f8b…&status=ok"
}
```

### `GET /v1/projects`

A paginated list of projects, each with `health`.

### `GET /v1/projects/:id`

`{ "project": {...}, "dsn": "...", "heartbeat_url": "..." }`

Project object:

```json
{
  "id": 3,
  "owner_id": null,
  "name": "Shop iOS",
  "platform": "ios",
  "public_key": "5b2f8ba9283ebfacd876ee22ddddeab6",
  "critical_flows": ["auth", "payment", "onboarding"],
  "silence_hours": 6,
  "silence_alert_enabled": true,
  "last_seen_at": 1798528555634,
  "created_at": 1798528000000,
  "health": {
    "status": "alive",
    "last_seen_at": 1798528555634,
    "active_installs_24h": 120,
    "sessions_24h": 340,
    "crash_free_sessions_24h": 99.41,
    "monitors": [ /* monitor objects */ ],
    "open_issues": { "critical": 1, "high": 0, "medium": 3, "low": 7 }
  }
}
```

- `health.status` is `alive` or `silent`. See [Project liveness](concepts.md#project-liveness).
- `crash_free_sessions_24h` is `null` when there were no sessions.
- `open_issues` counts issues that are not `resolved`.

### `GET /v1/projects/:id/timeline`

Hourly series for charts. `hours`: 1–72 (default 72, the raw-data retention). Buckets go oldest first; the last one is the current hour.

```json
{
  "hours": [1798524000000, 1798527600000],
  "events": [{ "critical": 0, "high": 0, "medium": 0, "low": 0 }, { "critical": 2, "high": 0, "medium": 0, "low": 1 }],
  "sessions": [{ "total": 0, "crashed": 0 }, { "total": 2, "crashed": 0 }],
  "checkins": { "12": [{ "at": 1798534371634, "status": "ok", "duration": 0.3 }] }
}
```

- `events`: events received per hour, by severity.
- `sessions`: sessions started per hour (single sessions and aggregates together).
- `checkins`: raw check-ins per monitor id, oldest first, at most 2000 in total.

### `PATCH /v1/projects/:id`

Any of `name`, `critical_flows`, `silence_hours`, `silence_alert_enabled`. Returns `{ "project": {...} }`.

### `DELETE /v1/projects/:id`

Deletes the project and all its data. Returns `{ "deleted": true, "id": 3 }`.

---

## Monitors

### `GET /v1/projects/:id/monitors`

A paginated list of monitor objects:

```json
{
  "id": 12,
  "project_id": 3,
  "slug": "nightly-backup",
  "status": "ok",
  "expected_interval_minutes": 1440,
  "grace_minutes": 60,
  "last_checkin_at": 1798528555634,
  "last_checkin_status": "ok",
  "last_duration_sec": 42.5,
  "deadline_at": 1798618555634,
  "created_at": 1798000000000
}
```

`deadline_at` is when the monitor will go `missed` if no check-in arrives. It's `null` when no interval is set.

### `POST /v1/projects/:id/monitors`

Creates a URL check: Cyclop itself requests `check_url` every 5 minutes (on the cron) and records a check-in, `ok` for any 2xx response, `error` otherwise or after a 10 s timeout. Posting the same `slug` again changes the URL.

```json
{ "slug": "mini-app", "check_url": "https://app.example.com/" }
```

**201:** `{ "monitor": {...} }`. Monitor objects carry `check_url` (`null` for SDK and `/hb` monitors).

### `PATCH /v1/monitors/:id`

```json
{ "expected_interval_minutes": 60, "grace_minutes": 10 }
```

`expected_interval_minutes` can be `null` to stop tracking misses. Returns `{ "monitor": {...} }`.

### `DELETE /v1/monitors/:id`

Returns `{ "deleted": true, "id": 12 }`. A new check-in with the same slug creates the monitor again.

---

## Issues

### `GET /v1/issues`

Sorted by `last_seen`, newest first.

| Query | |
|---|---|
| `project_id` | filter by project |
| `status` | `new`, `ongoing`, `resolved`; comma-separated for several: `status=new,ongoing` |
| `severity` | `critical`, `high`, `medium`, `low`; comma-separated |
| `limit`, `cursor` | pagination |

Issue object:

```json
{
  "id": 41,
  "project_id": 3,
  "fingerprint": "a1b2c3d4e5f60718",
  "title": "StateError: Bad state: No element",
  "culprit": "package:shop/cart.dart in Cart.checkout",
  "exception_type": "StateError",
  "level": "error",
  "severity": "critical",
  "status": "ongoing",
  "regression": false,
  "count": 17,
  "users_count": 9,
  "first_seen": 1798000000000,
  "last_seen": 1798528555634,
  "first_release": "shop@1.3.0",
  "last_release": "shop@1.4.0",
  "environment": "production",
  "resolved_at": null,
  "resolved_in_release": null,
  "regressed_at": null,
  "created_at": 1798000000000
}
```

### `GET /v1/issues/:id`

```json
{
  "issue": { /* issue object */ },
  "events": [
    {
      "event_id": "9ec79c33ec9942ab8353589fcb2e04dc",
      "received_at": 1798528555634,
      "level": "error",
      "severity": "critical",
      "release": "shop@1.4.0",
      "environment": "production",
      "did": "device-or-user-id",
      "data": {
        "message": "...",
        "exception": [ { "type": "...", "value": "...", "mechanism": { "handled": true }, "stacktrace": { "frames": [ ... ] } } ],
        "breadcrumbs": [ ... ],
        "tags": { "flow": "payment" },
        "contexts": { "device": { ... }, "os": { ... }, "app": { ... }, "runtime": { ... } },
        "user": { "id": "..." },
        "request": { "url": "...", "method": "..." },
        "sdk": { "name": "sentry.dart.flutter", "version": "..." }
      }
    }
  ],
  "latest_event": { /* same shape as events[].data */ }
}
```

- `events` holds the last 20 events still within [retention](concepts.md#retention).
- `latest_event` is always there, even after the raw events have expired.
- Stack frames are ordered oldest call first, most recent call last, as in Sentry.

### `PATCH /v1/issues/:id`

```json
{ "status": "resolved", "resolved_in_release": "shop@1.4.1" }
```

- `status` is one of `new`, `ongoing`, `resolved`.
- Resolving clears the `regression` flag. `resolved_in_release` defaults to the last release seen.
- Setting any other status clears the resolve info.

Returns `{ "issue": {...} }`.

---

## Ingest endpoints (used by SDKs)

You normally don't call these yourself. They're listed for reference:

| Endpoint | Used by |
|---|---|
| `POST /api/:project_id/envelope/` | modern Sentry SDKs |
| `POST /api/:project_id/store/` | legacy Sentry SDKs |
| `GET/POST /hb/:project_id/:slug` | plain heartbeats, see [Heartbeats](heartbeats.md#plain-http-hb) |

Auth for ingest uses the project's `public_key`, sent in the `X-Sentry-Auth` header or as the `sentry_key` / `key` query parameter.
