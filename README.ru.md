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

<p align="center"><a href="README.md">English</a> · <b>Русский</b></p>

Минимальный мониторинг ошибок и «живости» для всех ваших проектов: мобильных приложений, веб-фронтендов, десктопа, бэкендов, Telegram-ботов, скриптов и n8n-воркфлоу.

Cyclop понимает протокол Sentry, поэтому свой SDK ставить не нужно. Оставьте официальный Sentry SDK (`sentry_flutter`, `sentry-cocoa`, `@sentry/react`, `@sentry/node`, `sentry-sdk` для Python, …) и смените DSN на адрес Cyclop. Там, где SDK нет (n8n, cron, shell), хватит HTTP-пинга одной строкой.

Это **не** клон Sentry, а только базовый минимум:

- **Ошибки.** События группируются в issues с severity (`critical` / `high` / `medium` / `low`) и статусами `new` → `ongoing` → `resolved`. Регрессии отслеживаются.
- **Здоровье приложений.** Активные установки, сессии и crash-free % за 24 часа.
- **Heartbeat.** Бэкенды, боты и cron-задачи отмечаются. Если пинга нет или пришла ошибка, приходит алерт. Когда пинг вернулся — тоже.
- **Тишина.** Алерт, если проект перестал что-либо присылать.
- **Алерты.** В Telegram и/или на webhook, один раз на смену состояния.
- **REST API** для любых клиентов.

Чего нет: трейсинга, replay, профилирования, source maps и символикации.

## Быстрый старт

**1. Создайте проект** и получите DSN:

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

**2. Укажите DSN в Sentry SDK:**

```dart
await SentryFlutter.init((o) => o.dsn = 'https://5b2f8b…@cyclop.example.com/3',
    appRunner: () => runApp(const MyApp()));
```

**3. Или пингуйте heartbeat** откуда угодно:

```bash
curl -fsS "https://cyclop.example.com/hb/3/nightly-backup?key=5b2f8b…&status=ok&interval=1440"
```

Готово. Ошибки, сессии и пинги видны через API, алерты приходят в Telegram.

> `cyclop.example.com` в документации — заглушка. Подставьте адрес своего Cyclop.

## Документация

| | |
|---|---|
| [Начало работы](docs/ru/getting-started.md) | Проекты, DSN, что собирается |
| [Подключение SDK](docs/ru/sdks.md) | Flutter, Swift, React / браузер, Tauri, Node.js, Python, Telegram-боты |
| [Severity и теги](docs/ru/severity.md) | Как считается severity, теги `severity`, `flow`, `outcome` |
| [Heartbeat и мониторы](docs/ru/heartbeats.md) | Check-in из SDK, `/hb` для n8n, cron и shell, интервалы, missed |
| [Как это устроено](docs/ru/concepts.md) | Группировка, статусы issue, живость, алерты, лимиты, хранение |
| [Management API](docs/ru/api.md) | Справочник REST API |
| [Self-hosting](docs/ru/self-hosting.md) | Деплой на Cloudflare Workers + D1, локальная разработка |
