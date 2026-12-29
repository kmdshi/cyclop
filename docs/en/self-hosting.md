# Self-hosting

Cyclop is a single Cloudflare Worker with a D1 database, written in TypeScript on Hono. It fits within the free Workers and D1 tiers for personal projects.

## Deploy

```bash
npm install
cp wrangler.example.toml wrangler.toml
npx wrangler login

npx wrangler d1 create cyclop
#   → copy database_id from the output into wrangler.toml
npm run db:migrate:remote

npx wrangler secret put ADMIN_TOKEN          # a long random string, e.g. openssl rand -hex 32
# Alerts (optional, either or both):
npx wrangler secret put TELEGRAM_BOT_TOKEN   # bot token from @BotFather
npx wrangler secret put TELEGRAM_CHAT_ID     # chat or channel id; the bot must be a member
npx wrangler secret put ALERT_WEBHOOK_URL    # receives POST {kind, project_id, text, details, at}

npm run deploy
```

The cron trigger (`*/5 * * * *`) is registered from `wrangler.toml`.

If the worker runs on its own domain, set `[vars] PUBLIC_URL = "https://cyclop.example.com"` in `wrangler.toml`. DSNs and heartbeat URLs are built from it; when it is empty, the request origin is used.

Without alert channels, alerts go to the worker log (`wrangler tail`) and the `alerts` table.

## Local development

```bash
cp wrangler.example.toml wrangler.toml   # if not done yet
echo "ADMIN_TOKEN=dev-token" > .dev.vars
npm run db:migrate:local
npm run dev                     # http://127.0.0.1:8787
npm test                        # unit tests (vitest)
npm run smoke                   # real @sentry/node → local worker (needs npm run dev)
```

To trigger cron locally: `npx wrangler dev --test-scheduled`, then `curl "http://127.0.0.1:8787/__scheduled?cron=*/5+*+*+*+*"`.

## Layout

```
migrations/0001_init.sql     D1 schema
src/index.ts                 Hono app + scheduled()
src/config.ts                limits, retention and other constants
src/ingest/                  body (size limit, gzip), envelope, event, session, checkin, routes (+ /hb, CORS)
src/processing/              normalize, fingerprint, rules (severity table), severity, analyze
src/api/                     /v1: auth, pagination, health, routes
src/cron/                    monitors, silence, cleanup
src/alerts/notify.ts         Telegram + webhook
test/                        vitest
scripts/smoke.mjs            compatibility check with @sentry/node
```

Severity rules live in [src/processing/rules.ts](../../src/processing/rules.ts), limits in [src/config.ts](../../src/config.ts). If you change either, update [severity.md](severity.md) and [concepts.md](concepts.md) as well.

**Multi-user.** `projects` has an `owner_id` column, token checks go through `resolveToken` in [src/api/auth.ts](../../src/api/auth.ts), and every API query is filtered by `ownerScope()`. Switching to per-user tokens only requires changing `resolveToken`.

**Free tier.** One error envelope costs about 4–5 D1 queries and ~5 written rows; a session or check-in, 1–2 rows. Raw data is kept for 3 days, which keeps the database small.
