<p align="center"><img src="assets/cover.png" alt="Cyclop" width="720"></p>

<p align="center"><b>Best experienced with <a href="https://github.com/kmdshi/moorage">Moorage</a></b></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="License"></a>
  <img src="https://img.shields.io/badge/Cloudflare_Workers-F38020?style=flat-square&logo=cloudflareworkers&logoColor=white" alt="Cloudflare Workers">
  <img src="https://img.shields.io/badge/D1-F38020?style=flat-square&logo=cloudflare&logoColor=white" alt="D1">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Hono-E36002?style=flat-square&logo=hono&logoColor=white" alt="Hono">
  <img src="https://img.shields.io/badge/Sentry_SDK-compatible-362D59?style=flat-square&logo=sentry&logoColor=white" alt="Sentry SDK compatible">
</p>

<p align="center"><b>English</b> · <a href="README.ru.md">Русский</a></p>

Minimal error and uptime monitoring for all your projects: mobile apps, web frontends, desktop apps, backends, Telegram bots, scripts and automation workflows.

Cyclop speaks the Sentry protocol, so there is no custom SDK to install. Keep the official Sentry SDK you already use (`sentry_flutter`, `sentry-cocoa`, `@sentry/react`, `@sentry/node`, `sentry-sdk` for Python, …) and point its DSN at Cyclop. Anything without an SDK, such as n8n, cron or shell scripts, can send a one-line HTTP heartbeat instead.

This is deliberately **not** a Sentry clone. You get the basics and nothing else:

- **Errors.** Events are grouped into issues with a severity (`critical` / `high` / `medium` / `low`) and a lifecycle: `new` → `ongoing` → `resolved`, plus regression detection.
- **App health.** Active installs, sessions and crash-free rate for the last 24 hours.
- **Heartbeats.** Backends, bots and cron jobs check in. A missed or failed check-in triggers an alert, and so does recovery.
- **Silence detection.** You get an alert when a project stops sending anything.
- **Alerts.** Telegram and/or a webhook. Each alert is sent once per state change.
- **REST API.** One API for every client.

Not included: tracing, session replay, profiling, source maps or symbolication.

## Quick start

**1. Create a project** and get its DSN:

```bash
curl -X POST https://cyclop.example.com/v1/projects \
  -H "Authorization: Bearer $CYCLOP_TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "My App", "platform": "flutter"}'
```

```json
{
  "project": { "id": 3, "public_key": "5b2f8b…", "...": "..." },
  "dsn": "https://5b2f8b…@cyclop.example.com/3",
  "heartbeat_url": "https://cyclop.example.com/hb/3/<slug>?key=5b2f8b…&status=ok"
}
```

**2. Put the DSN into your Sentry SDK:**

```dart
await SentryFlutter.init((o) => o.dsn = 'https://5b2f8b…@cyclop.example.com/3',
    appRunner: () => runApp(const MyApp()));
```

**3. Or ping a heartbeat** from anything that can make an HTTP request:

```bash
curl -fsS "https://cyclop.example.com/hb/3/nightly-backup?key=5b2f8b…&status=ok&interval=1440"
```

That's it. Errors, sessions and heartbeats show up in the API, and alerts arrive in Telegram.

> `cyclop.example.com` is a placeholder used throughout the docs. Replace it with your Cyclop host.

## Documentation

| | |
|---|---|
| [Getting started](docs/en/getting-started.md) | Projects, DSN, what gets collected |
| [Connecting SDKs](docs/en/sdks.md) | Flutter, Swift, React / browser, Tauri, Node.js, Python, Telegram bots |
| [Severity and tags](docs/en/severity.md) | How severity is assigned, and the `severity`, `flow` and `outcome` tags |
| [Heartbeats and monitors](docs/en/heartbeats.md) | SDK check-ins, `/hb` for n8n, cron and shell, intervals and missed detection |
| [How it works](docs/en/concepts.md) | Grouping, issue lifecycle, liveness, alerts, limits, retention |
| [Management API](docs/en/api.md) | REST reference |
| [Self-hosting](docs/en/self-hosting.md) | Deploy to Cloudflare Workers + D1, local development |
