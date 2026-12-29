# Getting started

**English** · [Русский](../ru/getting-started.md)

## Projects

A project is one thing you monitor: an app, a bot, a backend, a set of cron jobs. Each project has:

- `id`, a number that becomes part of the DSN;
- `public_key`, the key SDKs send with every request;
- `platform`: `flutter`, `ios`, `web`, `node`, `python`, `bot` or `other` (informational);
- settings: `critical_flows`, `silence_hours`, `silence_alert_enabled`. See [Severity](severity.md) and [How it works](concepts.md#project-liveness).

Create one with the [Management API](api.md):

```bash
curl -X POST https://cyclop.example.com/v1/projects \
  -H "Authorization: Bearer $CYCLOP_TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "Shop iOS", "platform": "ios"}'
```

The response contains everything you need to connect:

```json
{
  "project": { "id": 3, "public_key": "5b2f8ba9283ebfacd876ee22ddddeab6", "health": { "...": "..." } },
  "dsn": "https://5b2f8ba9283ebfacd876ee22ddddeab6@cyclop.example.com/3",
  "heartbeat_url": "https://cyclop.example.com/hb/3/<slug>?key=5b2f8ba9283ebfacd876ee22ddddeab6&status=ok"
}
```

You can fetch the DSN again at any time with `GET /v1/projects/:id`.

## DSN

The DSN format is the standard Sentry one:

```
https://<public_key>@<host>/<project_id>
```

Any official Sentry SDK accepts it as is. If a project already uses Sentry, replacing the DSN is the only change.

## What gets collected

Cyclop processes four kinds of data from Sentry SDKs:

| SDK data | Used for |
|---|---|
| **Errors** (`event`) | Issues with severity, counts, affected users, releases |
| **Sessions** (`session`), sent by mobile, browser and desktop SDKs | Active installs, sessions, crash-free rate |
| **Session aggregates** (`sessions`), sent by server SDKs | Sessions and crash-free rate |
| **Check-ins** (`check_in`) | Heartbeat monitors |

Everything else the SDK may send (transactions, replays, profiles, attachments, client reports) is accepted with `200 OK` and discarded. The SDK won't retry or complain. To save bandwidth, keep tracing off: don't set `tracesSampleRate`, or set it to `0`.

## Recommended SDK settings

- **`release`**: set it, e.g. `myapp@1.4.0+42`. Issues track `first_release` and `last_release`, and resolving an issue remembers the release it was resolved in.
- **`environment`**: `production`, `staging`, …
- **User ID**: affected-user counts use `user.id`, falling back to the device ID. Mobile SDKs fill this in automatically. For web and server, call `setUser({ id })` if you want per-user counts.
- **Session tracking**: on by default in mobile and browser SDKs. Leave it on, because crash-free rate and active installs depend on it.

Next: [connect your SDK](sdks.md).
