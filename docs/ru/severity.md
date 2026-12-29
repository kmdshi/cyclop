# Severity и теги

[English](../en/severity.md) · **Русский**

Каждая ошибка получает одну из четырёх severity: `critical`, `high`, `medium` или `low`. Severity issue — **максимальная** из severity её событий.

## Правила

Проверяются сверху вниз, срабатывает первое подходящее:

| # | Условие | Severity |
|---|---|---|
| 1 | **Краш**: `level` события — `fatal`, или исключение не обработано (`mechanism.handled = false`) | `critical`, всегда |
| 2 | Тег **`severity`** = `critical` / `high` / `medium` / `low` | значение тега как есть |
| 3 | Тег **`flow`** входит в `critical_flows` проекта (по умолчанию `auth`, `payment`, `onboarding`) | `critical` |
| 4 | Тег **`outcome`** = `error_screen` | `high` |
| 4 | Тег **`outcome`** = `recovered` | `medium` |
| 5 | Сетевая ошибка (см. [список ниже](#сетевые-ошибки)) | `low` |
| 6 | `level` события — `warning` или `info` | `low` |
| 6 | Всё остальное | `medium` |

## Теги

Это обычные теги Sentry. Их можно ставить на событие или на scope.

### `flow` — в каком сценарии произошла ошибка

Помечайте сценарии, которые не имеют права ломаться. Если значение есть в `critical_flows` проекта, ошибка становится `critical`.

Список настраивается для каждого проекта:

```bash
curl -X PATCH https://cyclop.example.com/v1/projects/3 \
  -H "Authorization: Bearer $CYCLOP_TOKEN" -H "Content-Type: application/json" \
  -d '{"critical_flows": ["auth", "payment", "onboarding", "booking"]}'
```

`flow` удобно ставить на scope на всё время сценария:

```dart
Sentry.configureScope((s) => s.setTag('flow', 'onboarding'));
// ... экраны онбординга ...
Sentry.configureScope((s) => s.removeTag('flow'));
```

### `outcome` — что увидел пользователь

| Значение | Смысл | Severity |
|---|---|---|
| `error_screen` | Пользователь увидел экран ошибки или сломанное состояние | `high` |
| `recovered` | Ошибку обработали, пользователь не заметил или смог продолжить | `medium` |

Ставьте в момент отправки ошибки: именно тогда понятно, чем всё закончилось.

### `severity` — явный override

Если вы знаете важность ошибки лучше правил, укажите `severity` сами. Значение берётся **как есть**: `flow`, `outcome`, сетевые правила и `level` не проверяются.

- Допустимые значения: `critical`, `high`, `medium`, `low`, регистр не важен. Любое другое значение игнорируется, и работают обычные правила.
- **Краш тегом не понизить.** Событие с `level = fatal` или необработанное исключение всегда `critical`, даже с `severity: low`.
- Работает в обе стороны: **повышает** (таймаут платёжного шлюза — не «просто сеть») и **понижает** (известная обработанная ошибка внутри `flow=payment`).
- Тег меняет severity только этого события. Issue сохраняет максимальную severity, которая у неё была.

**Flutter**

```dart
// Повысить: этот таймаут ломает оплату
await Sentry.captureException(e, stackTrace: st, withScope: (scope) {
  scope.setTag('severity', 'critical');
});

// Понизить: ожидаемая ошибка внутри критичного сценария
await Sentry.captureException(e, stackTrace: st, withScope: (scope) {
  scope.setTag('flow', 'payment');
  scope.setTag('severity', 'low'); // flow уже не сделает её critical
});
```

**Swift**

```swift
SentrySDK.capture(error: error) { scope in
    scope.setTag(value: "high", key: "severity")
}
```

**JavaScript** (`@sentry/react`, `@sentry/browser`, `@sentry/node`)

```ts
Sentry.captureException(err, { tags: { severity: 'low' } });

// или для одного блока
Sentry.withScope((scope) => {
  scope.setTag('severity', 'critical');
  Sentry.captureException(err);
});
```

**Python**

```python
with sentry_sdk.new_scope() as scope:
    scope.set_tag("severity", "high")
    sentry_sdk.capture_exception(e)
```

> Ставьте `severity` на конкретное событие или локальный scope. Глобальный тег (`Sentry.setTag('severity', …)`) применится ко всем последующим ошибкам.

## Сетевые ошибки

Обработанные сетевые ошибки по умолчанию получают `low`: обычно это связь у пользователя, а не баг в коде. Сетевыми считаются:

| Платформа | Что распознаётся |
|---|---|
| Dart / Flutter | `SocketException`, `TimeoutException`, `HandshakeException`, `ClientException`, `HttpException`, `TlsException`; `DioException` с сообщением про соединение или таймаут |
| Swift / iOS | ошибки `NSURLErrorDomain`, `URLError` |
| JavaScript | `TypeError: Failed to fetch` / `Load failed` / `NetworkError when attempting to fetch resource` / `Network request failed`; `NetworkError`, `AbortError`, `TimeoutError`; `AxiosError` с «Network Error» или таймаутом |
| Python | `ConnectionError` (в т. ч. `requests`), `ConnectionResetError`, `ConnectionRefusedError`, `Timeout`, `ConnectTimeout`, `ReadTimeout`, `TimeoutError`; клиентские ошибки `aiohttp`; ошибки соединения, чтения и таймауты `httpx` |
| Node.js | сообщения с `ECONNRESET`, `ETIMEDOUT`, `ENOTFOUND`, `ECONNREFUSED`, `EAI_AGAIN`, `EPIPE`; `FetchError`, `ConnectTimeoutError`, `SocketError` |

Если сетевая ошибка для вас важна, поднимите её через `severity` или `flow`.
