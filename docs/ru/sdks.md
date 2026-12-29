# Подключение SDK

[English](../en/sdks.md) · **Русский**

Используйте официальный Sentry SDK для своей платформы и укажите DSN проекта Cyclop. Весь код ниже — обычный код Sentry SDK.

Как помечать ошибки тегами `flow`, `outcome` и `severity`, описано в [Severity и теги](severity.md). Cron-задачи и heartbeat — в [Heartbeat](heartbeats.md).

- [Flutter / Dart](#flutter--dart)
- [iOS / Swift](#ios--swift)
- [React и браузер](#react-и-браузер)
- [Tauri](#tauri)
- [Node.js](#nodejs)
- [Python](#python)
- [Telegram-боты](#telegram-боты)

---

## Flutter / Dart

Пакет: [`sentry_flutter`](https://pub.dev/packages/sentry_flutter)

```dart
import 'package:sentry_flutter/sentry_flutter.dart';

Future<void> main() async {
  await SentryFlutter.init(
    (o) {
      o.dsn = 'https://KEY@cyclop.example.com/3';
      o.release = 'myapp@1.4.0+42';
      o.environment = 'production';
      // Сессии включены по умолчанию (enableAutoSessionTracking).
    },
    appRunner: () => runApp(const MyApp()),
  );
}
```

Обработанная ошибка с тегами:

```dart
try {
  await payments.charge(order);
} catch (e, st) {
  await Sentry.captureException(e, stackTrace: st, withScope: (scope) {
    scope.setTag('flow', 'payment');
    scope.setTag('outcome', 'error_screen');
  });
  showErrorScreen();
}
```

Краши и непойманные ошибки отправляются автоматически.

## iOS / Swift

Пакет: [`sentry-cocoa`](https://github.com/getsentry/sentry-cocoa) (SPM, CocoaPods или Carthage)

```swift
import Sentry

SentrySDK.start { options in
    options.dsn = "https://KEY@cyclop.example.com/3"
    options.releaseName = "myapp@1.4.0"
    options.environment = "production"
    // Сессии включены по умолчанию (enableAutoSessionTracking).
}
```

```swift
do {
    try await auth.signIn()
} catch {
    SentrySDK.capture(error: error) { scope in
        scope.setTag(value: "auth", key: "flow")
        scope.setTag(value: "recovered", key: "outcome")
    }
}
```

## React и браузер

Пакеты: [`@sentry/react`](https://www.npmjs.com/package/@sentry/react) или [`@sentry/browser`](https://www.npmjs.com/package/@sentry/browser)

```ts
import * as Sentry from '@sentry/react';

Sentry.init({
  dsn: 'https://KEY@cyclop.example.com/3',
  release: 'web@2.3.1',
  environment: 'production',
  // Браузерные сессии включены по умолчанию.
});
```

```ts
Sentry.captureException(err, { tags: { flow: 'checkout', outcome: 'recovered' } });
```

Ошибки, которые закончились экраном ошибки:

```tsx
<Sentry.ErrorBoundary
  fallback={<ErrorScreen />}
  beforeCapture={(scope) => scope.setTag('outcome', 'error_screen')}
>
  <App />
</Sentry.ErrorBoundary>
```

CORS открыт, браузерный SDK работает с любого домена.

## Tauri

- **Webview / фронтенд:** `@sentry/browser` или `@sentry/react`, как выше.
- **Rust-часть:** крейт [`sentry`](https://crates.io/crates/sentry) принимает тот же DSN:

```rust
let _guard = sentry::init(("https://KEY@cyclop.example.com/3", sentry::ClientOptions {
    release: sentry::release_name!(),
    ..Default::default()
}));
```

## Node.js

Пакет: [`@sentry/node`](https://www.npmjs.com/package/@sentry/node)

```js
import * as Sentry from '@sentry/node';

Sentry.init({
  dsn: 'https://KEY@cyclop.example.com/3',
  release: 'api@1.0.0',
  environment: 'production',
});

Sentry.captureException(err, { tags: { flow: 'auth' } });
```

Мониторинг cron-задачи без дополнительной настройки (монитор создастся при первом check-in):

```js
await Sentry.withMonitor('nightly-report', async () => {
  await buildReport();
}, {
  schedule: { type: 'crontab', value: '0 3 * * *' },
  checkinMargin: 10, // grace, минуты
});
```

Подробнее — в [Heartbeat](heartbeats.md#check-inы-из-sentry-sdk).

## Python

Пакет: [`sentry-sdk`](https://pypi.org/project/sentry-sdk/)

```python
import sentry_sdk

sentry_sdk.init(
    dsn="https://KEY@cyclop.example.com/3",
    release="worker@0.9.0",
    environment="production",
)
```

```python
try:
    process_payment()
except Exception as e:
    with sentry_sdk.new_scope() as scope:
        scope.set_tag("flow", "payment")
        scope.set_tag("outcome", "recovered")
        sentry_sdk.capture_exception(e)
```

Cron-задачи:

```python
from sentry_sdk.crons import monitor

@monitor(monitor_slug="daily-digest",
         monitor_config={"schedule": {"type": "crontab", "value": "0 9 * * *"}, "checkin_margin": 15})
def daily_digest():
    ...
```

> **Сжатие.** Cyclop принимает `gzip` и `deflate`. Если в окружении установлен пакет `brotli`, SDK может сжимать запросы Brotli, и Cyclop ответит `415`. Включите gzip явно:
> `sentry_sdk.init(..., _experiments={"transport_compression_algo": "gzip"})`

## Telegram-боты

Бот — обычный процесс на Python или Node, поэтому берите SDK своего языка. Типичная схема из трёх частей:

1. **Ошибки.** Хендлеры обычно ловят исключения сами, поэтому отправляйте их явно.
2. **Живость.** Heartbeat раз в несколько минут из фоновой задачи. Если бот завис или упал, монитор станет `missed`.
3. **По желанию.** Пометьте критичные команды тегом `flow`, например `flow: payment` для `/buy`.

Пример для aiogram 3:

```python
import asyncio, sentry_sdk
from sentry_sdk.crons import capture_checkin
from aiogram import Bot, Dispatcher

sentry_sdk.init(dsn="https://KEY@cyclop.example.com/3", release="bot@1.2.0")

dp = Dispatcher()

@dp.errors()
async def on_error(event):
    sentry_sdk.capture_exception(event.exception)
    return True

async def heartbeat():
    while True:
        capture_checkin(
            monitor_slug="bot-alive", status="ok",
            monitor_config={"schedule": {"type": "interval", "value": 5, "unit": "minute"}, "checkin_margin": 5},
        )
        await asyncio.sleep(300)

async def main():
    asyncio.create_task(heartbeat())
    await dp.start_polling(Bot(TOKEN))
```
