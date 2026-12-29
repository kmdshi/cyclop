# Self-hosting

Cyclop — это один Cloudflare Worker с базой D1, TypeScript и Hono. Для личных проектов укладывается в бесплатные тарифы Workers и D1.

## Деплой

```bash
npm install
cp wrangler.example.toml wrangler.toml
npx wrangler login

npx wrangler d1 create cyclop
#   → скопируйте database_id из вывода в wrangler.toml
npm run db:migrate:remote

npx wrangler secret put ADMIN_TOKEN          # длинная случайная строка, например: openssl rand -hex 32
# Алерты (необязательно, можно оба канала):
npx wrangler secret put TELEGRAM_BOT_TOKEN   # токен бота от @BotFather
npx wrangler secret put TELEGRAM_CHAT_ID     # id чата/канала (бот должен быть в нём)
npx wrangler secret put ALERT_WEBHOOK_URL    # сюда придёт POST с JSON {kind, project_id, text, details, at}

npm run deploy
```

Cron (`*/5 * * * *`) регистрируется автоматически из `wrangler.toml`.

Если воркер висит на своём домене, укажите его в `wrangler.toml` → `[vars] PUBLIC_URL = "https://cyclop.example.com"`. Из этого адреса собираются DSN и URL для пингов. Если переменная пустая, берётся адрес, на который пришёл запрос.

Если алерт-каналы не настроены, алерты пишутся в лог воркера (`wrangler tail`) и в таблицу `alerts`.

## Локальная разработка

```bash
cp wrangler.example.toml wrangler.toml   # если ещё не сделано
echo "ADMIN_TOKEN=dev-token" > .dev.vars
npm run db:migrate:local
npm run dev                     # http://127.0.0.1:8787
npm test                        # юнит-тесты (vitest)
npm run smoke                   # реальный @sentry/node → локальный воркер (нужен запущенный dev)
```

Проверить cron локально: `npx wrangler dev --test-scheduled`, затем `curl "http://127.0.0.1:8787/__scheduled?cron=*/5+*+*+*+*"`.

## Структура

```
migrations/0001_init.sql     схема D1
src/index.ts                 Hono app + scheduled()
src/config.ts                лимиты, срок хранения и прочие константы
src/ingest/                  приём: body (лимит, gzip), envelope, event, session, checkin, routes (+ /hb, CORS)
src/processing/              normalize, fingerprint, rules (таблица severity), severity, analyze
src/api/                     /v1: auth, pagination, health, routes
src/cron/                    мониторы, тишина, чистка
src/alerts/notify.ts         Telegram + webhook
test/                        vitest
scripts/smoke.mjs            проверка совместимости через @sentry/node
```

Правила severity лежат в [src/processing/rules.ts](../../src/processing/rules.ts), лимиты — в [src/config.ts](../../src/config.ts). Если меняете их, обновите [severity.md](severity.md) и [concepts.md](concepts.md).

**Многопользовательский режим.** У `projects` есть колонка `owner_id`, проверка токена вынесена в `resolveToken` в [src/api/auth.ts](../../src/api/auth.ts), а все запросы API фильтруются через `ownerScope()`. Чтобы перейти на токены пользователей, достаточно поменять `resolveToken`.

**Бесплатный тариф.** Один envelope с ошибкой — примерно 4–5 запросов к D1 и около 5 записанных строк. Сессия или check-in — 1–2 строки. Сырые данные хранятся 3 дня, поэтому база остаётся маленькой.
