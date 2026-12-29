# Начало работы

[English](../en/getting-started.md) · **Русский**

## Проекты

Проект — это одна вещь, которую вы мониторите: приложение, бот, бэкенд или набор cron-задач. У проекта есть:

- `id` — число, оно входит в DSN;
- `public_key` — ключ, который SDK отправляет с каждым запросом;
- `platform`: `flutter`, `ios`, `web`, `node`, `python`, `bot` или `other` (справочно);
- настройки `critical_flows`, `silence_hours`, `silence_alert_enabled` — см. [Severity](severity.md) и [Как это устроено](concepts.md#живость-проекта).

Создаётся через [Management API](api.md):

```bash
curl -X POST https://cyclop.example.com/v1/projects \
  -H "Authorization: Bearer $CYCLOP_TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "Shop iOS", "platform": "ios"}'
```

В ответе есть всё для подключения:

```json
{
  "project": { "id": 3, "public_key": "5b2f8ba9283ebfacd876ee22ddddeab6", "health": { "...": "..." } },
  "dsn": "https://5b2f8ba9283ebfacd876ee22ddddeab6@cyclop.example.com/3",
  "heartbeat_url": "https://cyclop.example.com/hb/3/<slug>?key=5b2f8ba9283ebfacd876ee22ddddeab6&status=ok"
}
```

DSN всегда можно получить заново: `GET /v1/projects/:id`.

## DSN

Формат стандартный для Sentry:

```
https://<public_key>@<host>/<project_id>
```

Любой официальный Sentry SDK принимает его как есть. Если в проекте уже есть Sentry, достаточно заменить DSN.

## Что собирается

Из данных Sentry SDK обрабатываются четыре вида:

| Данные SDK | Для чего |
|---|---|
| **Ошибки** (`event`) | Issues с severity, счётчиками, затронутыми пользователями, релизами |
| **Сессии** (`session`) — мобильные, браузерные и десктопные SDK | Активные установки, сессии, crash-free % |
| **Агрегаты сессий** (`sessions`) — серверные SDK | Сессии и crash-free % |
| **Check-in'ы** (`check_in`) | Heartbeat-мониторы |

Всё остальное, что может прислать SDK (транзакции, replay, профили, вложения, client reports), принимается с ответом `200 OK` и отбрасывается, так что SDK не ретраит и не ругается. Чтобы не тратить трафик, не включайте трейсинг: не задавайте `tracesSampleRate` или ставьте `0`.

## Рекомендуемые настройки SDK

- **`release`** — задайте, например `myapp@1.4.0+42`. Issues хранят `first_release` и `last_release`, а при resolve запоминается релиз.
- **`environment`** — `production`, `staging` и т. д.
- **ID пользователя.** Затронутые пользователи считаются по `user.id`, а если его нет — по ID устройства. Мобильные SDK заполняют это сами. Для веба и сервера вызовите `setUser({ id })`, если нужен подсчёт по пользователям.
- **Сессии** включены по умолчанию в мобильных и браузерных SDK. Не выключайте: от них зависят crash-free % и активные установки.

Дальше: [подключение SDK](sdks.md).
