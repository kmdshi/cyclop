# Management API

[English](../en/api.md) · **Русский**

Обычный REST API для чтения данных и управления проектами. Подходит для любого клиента.

- Префикс: `/v1`
- Авторизация: `Authorization: Bearer <token>`
- Запросы и ответы — JSON
- Время — Unix в **миллисекундах**

## Ошибки

Все ошибки приходят в одном формате:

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

## Пагинация

Списки принимают `limit` (по умолчанию 50, максимум 200) и `cursor`:

```json
{ "data": [ ... ], "next_cursor": "WzE3OTg1Mjg1ODg4MDcsNV0" }
```

Следующая страница — `?cursor=<next_cursor>`. Если `next_cursor` равен `null`, страница последняя.

---

## Проекты

### `POST /v1/projects`

```json
{ "name": "Shop iOS", "platform": "ios", "critical_flows": ["auth", "payment"], "silence_hours": 12, "silence_alert_enabled": true }
```

| Поле | Тип | |
|---|---|---|
| `name` | строка, 1–100 | обязательно |
| `platform` | `flutter` / `ios` / `web` / `node` / `python` / `bot` / `other` | по умолчанию `other` |
| `critical_flows` | string[] | по умолчанию `["auth","payment","onboarding"]` |
| `silence_hours` | целое ≥ 1 | по умолчанию `6` |
| `silence_alert_enabled` | boolean | по умолчанию `true` |

**201:**

```json
{
  "project": { /* проект с health, см. ниже */ },
  "dsn": "https://5b2f8b…@cyclop.example.com/3",
  "heartbeat_url": "https://cyclop.example.com/hb/3/<slug>?key=5b2f8b…&status=ok"
}
```

### `GET /v1/projects`

Список проектов с пагинацией, у каждого есть `health`.

### `GET /v1/projects/:id`

`{ "project": {...}, "dsn": "...", "heartbeat_url": "..." }`

Объект проекта:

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
    "monitors": [ /* объекты мониторов */ ],
    "open_issues": { "critical": 1, "high": 0, "medium": 3, "low": 7 }
  }
}
```

- `health.status` — `alive` или `silent`, см. [Живость проекта](concepts.md#живость-проекта).
- `crash_free_sessions_24h` равно `null`, если сессий не было.
- `open_issues` считает issues, которые не в статусе `resolved`.

### `GET /v1/projects/:id/timeline`

Почасовые ряды для графиков. `hours`: 1–72 (по умолчанию 72, столько хранятся сырые данные). Корзины от старых к новым, последняя — текущий час.

```json
{
  "hours": [1798524000000, 1798527600000],
  "events": [{ "critical": 0, "high": 0, "medium": 0, "low": 0 }, { "critical": 2, "high": 0, "medium": 0, "low": 1 }],
  "sessions": [{ "total": 0, "crashed": 0 }, { "total": 2, "crashed": 0 }],
  "checkins": { "12": [{ "at": 1798534371634, "status": "ok", "duration": 0.3 }] }
}
```

- `events`: события за час по важности.
- `sessions`: сессии, начатые за час (одиночные и агрегаты вместе).
- `checkins`: сырые check-in по id монитора, от старых к новым, всего не больше 2000.

### `PATCH /v1/projects/:id`

Любые из полей `name`, `critical_flows`, `silence_hours`, `silence_alert_enabled`. Возвращает `{ "project": {...} }`.

### `DELETE /v1/projects/:id`

Удаляет проект со всеми данными. Возвращает `{ "deleted": true, "id": 3 }`.

---

## Мониторы

### `GET /v1/projects/:id/monitors`

Список мониторов с пагинацией. Объект монитора:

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

`deadline_at` — момент, когда монитор станет `missed`, если check-in не придёт. Равен `null`, если интервал не задан.

### `POST /v1/projects/:id/monitors`

Создаёт проверку адреса: Cyclop сам раз в 5 минут (по cron) запрашивает `check_url` и пишет check-in: `ok` на любой ответ 2xx, `error` на всё остальное или после таймаута 10 с. Повторный запрос с тем же `slug` меняет адрес.

```json
{ "slug": "mini-app", "check_url": "https://app.example.com/" }
```

**201:** `{ "monitor": {...} }`. В объекте монитора есть `check_url` (`null` у мониторов из SDK и `/hb`).

### `PATCH /v1/monitors/:id`

```json
{ "expected_interval_minutes": 60, "grace_minutes": 10 }
```

`expected_interval_minutes` можно передать как `null`, чтобы перестать отслеживать пропуски. Возвращает `{ "monitor": {...} }`.

### `DELETE /v1/monitors/:id`

Возвращает `{ "deleted": true, "id": 12 }`. Новый check-in с тем же slug создаст монитор заново.

---

## Issues

### `GET /v1/issues`

Сортировка по `last_seen`, новые сверху.

| Параметр | |
|---|---|
| `project_id` | фильтр по проекту |
| `status` | `new`, `ongoing`, `resolved`; несколько через запятую: `status=new,ongoing` |
| `severity` | `critical`, `high`, `medium`, `low`; через запятую |
| `limit`, `cursor` | пагинация |

Объект issue:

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
  "issue": { /* объект issue */ },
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
  "latest_event": { /* та же структура, что events[].data */ }
}
```

- `events` — последние 20 событий в пределах [срока хранения](concepts.md#хранение).
- `latest_event` есть всегда, даже после удаления сырых событий.
- Фреймы стека идут от самого раннего вызова к самому позднему, как в Sentry.

### `PATCH /v1/issues/:id`

```json
{ "status": "resolved", "resolved_in_release": "shop@1.4.1" }
```

- `status` — одно из `new`, `ongoing`, `resolved`.
- При `resolved` флаг `regression` сбрасывается. `resolved_in_release` по умолчанию — последний увиденный релиз.
- Любой другой статус очищает данные о закрытии.

Возвращает `{ "issue": {...} }`.

---

## Эндпоинты приёма (для SDK)

Обычно вызывать их самому не нужно, они перечислены для справки:

| Эндпоинт | Кто использует |
|---|---|
| `POST /api/:project_id/envelope/` | современные Sentry SDK |
| `POST /api/:project_id/store/` | старые Sentry SDK |
| `GET/POST /hb/:project_id/:slug` | простой heartbeat, см. [Heartbeat](heartbeats.md#простой-http-hb) |

Авторизация приёма — по `public_key` проекта: в заголовке `X-Sentry-Auth` или в query-параметре `sentry_key` / `key`.
