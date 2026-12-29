# AGENTS.md

Instructions for AI coding agents. Cyclop is a Sentry-protocol error and heartbeat monitor running as one Cloudflare Worker with a D1 database. Full docs: [llms.txt](llms.txt).

Pick the task that matches the request.

## Deploy Cyclop

Run from the repo root. The user must be logged in (`npx wrangler whoami`; otherwise ask them to run `npx wrangler login`).

1. `npm install`
2. `cp wrangler.example.toml wrangler.toml` (skip if it exists). `wrangler.toml` is gitignored: never commit it.
3. `npx wrangler d1 create cyclop`, then put the returned `database_id` into `wrangler.toml`.
4. `npm run db:migrate:remote`
5. Secrets: ask the user to run these themselves, so tokens never pass through you:
   - `npx wrangler secret put ADMIN_TOKEN` (required)
   - `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` and/or `ALERT_WEBHOOK_URL` (optional alert channels)
6. `npm run deploy`. The printed `*.workers.dev` URL is the Cyclop host.
7. Optional custom domain: set `[vars] PUBLIC_URL` in `wrangler.toml` and redeploy.

Details: [docs/en/self-hosting.md](docs/en/self-hosting.md).

## Connect a project to Cyclop

You need the Cyclop host and the admin token from the user.

1. Create the project: `POST <host>/v1/projects` with `Authorization: Bearer <ADMIN_TOKEN>` and `{"name": "...", "platform": "flutter|ios|web|node|python|bot|other"}`. Keep `dsn` and `heartbeat_url` from the response.
2. If the project already uses a Sentry SDK, replace the DSN and change nothing else. Otherwise install the official Sentry SDK for its stack and init it with the DSN, `release` and `environment` ([docs/en/sdks.md](docs/en/sdks.md)).
3. Keep tracing off (`tracesSampleRate` unset or `0`). Leave session tracking on in client apps (the default): it powers crash-free rate.
4. Tag errors in critical user flows with `flow` (default critical flows: `auth`, `payment`, `onboarding`), and set `outcome` where the code knows whether the user saw an error screen ([docs/en/severity.md](docs/en/severity.md)).
5. For cron jobs, n8n, bots and scripts without an SDK, call `heartbeat_url` with the `<slug>` filled in and `&interval=<minutes>` ([docs/en/heartbeats.md](docs/en/heartbeats.md)).
6. Do not hardcode the admin token in client code. Only the DSN goes into apps.

## Work on this codebase

- Stack: TypeScript, Hono, Cloudflare Workers, D1. Only runtime dependency is `hono`.
- Before finishing: `npm test` and `npm run typecheck`. For ingest changes also run `npm run dev` and `npm run smoke` (real `@sentry/node` against the local worker).
- Local setup: `.dev.vars` with `ADMIN_TOKEN=dev-token`, then `npm run db:migrate:local`.
- Limits live in `src/config.ts`, severity rules in `src/processing/rules.ts`. If you change them, update `docs/{en,ru}/severity.md` and `concepts.md`.
- Schema changes go into a new file in `migrations/`; never edit an applied migration.
- Keep docs in English and Russian (`docs/en`, `docs/ru`, `README.md`, `README.ru.md`) in sync.
- Comments only where the code cannot explain itself.
