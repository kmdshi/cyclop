# Severity and tags

**English** · [Русский](../ru/severity.md)

Every error gets one of four severities: `critical`, `high`, `medium` or `low`. An issue's severity is the **highest** severity among its events.

## Rules

Rules are checked top to bottom, and the first match wins:

| # | Condition | Severity |
|---|---|---|
| 1 | **Crash**: event `level` is `fatal`, or the exception was not handled (`mechanism.handled = false`) | `critical`, always |
| 2 | Tag **`severity`** = `critical` / `high` / `medium` / `low` | the tag value, as is |
| 3 | Tag **`flow`** is one of the project's `critical_flows` (default: `auth`, `payment`, `onboarding`) | `critical` |
| 4 | Tag **`outcome`** = `error_screen` | `high` |
| 4 | Tag **`outcome`** = `recovered` | `medium` |
| 5 | Network error (see [list below](#network-errors)) | `low` |
| 6 | Event `level` is `warning` or `info` | `low` |
| 6 | Anything else | `medium` |

## Tags

All tags are regular Sentry tags. Set them on the event or on a scope.

### `flow`: which user scenario failed

Mark errors that happen in scenarios you can't afford to break. If the value is in the project's `critical_flows`, the error is `critical`.

The list is a per-project setting:

```bash
curl -X PATCH https://cyclop.example.com/v1/projects/3 \
  -H "Authorization: Bearer $CYCLOP_TOKEN" -H "Content-Type: application/json" \
  -d '{"critical_flows": ["auth", "payment", "onboarding", "booking"]}'
```

`flow` is convenient on a scope for the whole duration of a scenario:

```dart
Sentry.configureScope((s) => s.setTag('flow', 'onboarding'));
// ... onboarding screens ...
Sentry.configureScope((s) => s.removeTag('flow'));
```

### `outcome`: what the user experienced

| Value | Meaning | Severity |
|---|---|---|
| `error_screen` | The user saw an error screen or a broken state | `high` |
| `recovered` | The error was handled, and the user didn't notice or could continue | `medium` |

Set it when you report the error, because that's when you know what happened.

### `severity`: explicit override

When you know better than the rules, set `severity` yourself. The value is used **as is**: `flow`, `outcome`, network rules and `level` are not checked.

- Allowed values: `critical`, `high`, `medium`, `low`. Case doesn't matter. Any other value is ignored, and the normal rules apply.
- **A crash can't be downgraded.** `level = fatal` or an unhandled exception is always `critical`, even with `severity: low`.
- It works both ways. It can **raise** a severity (a payment gateway timeout is more than "just a network error") or **lower** one (a known, handled failure inside `flow=payment`).
- It changes the severity of that event only. An issue keeps the highest severity it has ever had.

**Flutter**

```dart
// Raise: this timeout breaks checkout
await Sentry.captureException(e, stackTrace: st, withScope: (scope) {
  scope.setTag('severity', 'critical');
});

// Lower: expected failure inside a critical flow
await Sentry.captureException(e, stackTrace: st, withScope: (scope) {
  scope.setTag('flow', 'payment');
  scope.setTag('severity', 'low'); // flow will not make it critical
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

// or for one block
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

> Set `severity` on a single event or a local scope. A global tag (`Sentry.setTag('severity', …)`) applies to every error that follows.

## Network errors

Handled network errors are `low` by default: they are usually the user's connection, not your bug. These are recognised as network errors:

| Platform | Matches |
|---|---|
| Dart / Flutter | `SocketException`, `TimeoutException`, `HandshakeException`, `ClientException`, `HttpException`, `TlsException`; `DioException` with a connection/timeout message |
| Swift / iOS | `NSURLErrorDomain` errors, `URLError` |
| JavaScript | `TypeError: Failed to fetch` / `Load failed` / `NetworkError when attempting to fetch resource` / `Network request failed`; `NetworkError`, `AbortError`, `TimeoutError`; `AxiosError` with "Network Error" or timeout |
| Python | `ConnectionError` (incl. `requests`), `ConnectionResetError`, `ConnectionRefusedError`, `Timeout`, `ConnectTimeout`, `ReadTimeout`, `TimeoutError`; `aiohttp` client errors; `httpx` connect/read/timeout errors |
| Node.js | messages with `ECONNRESET`, `ETIMEDOUT`, `ENOTFOUND`, `ECONNREFUSED`, `EAI_AGAIN`, `EPIPE`; `FetchError`, `ConnectTimeoutError`, `SocketError` |

If a network error matters to you, raise it with `severity` or `flow`.
