# Connecting SDKs

**English** · [Русский](../ru/sdks.md)

Use the official Sentry SDK for your platform and set the DSN from your Cyclop project. Everything below is plain Sentry SDK code.

For tagging errors with `flow`, `outcome` and `severity`, see [Severity and tags](severity.md). For cron jobs and heartbeats, see [Heartbeats](heartbeats.md).

- [Flutter / Dart](#flutter--dart)
- [iOS / Swift](#ios--swift)
- [React and browser](#react-and-browser)
- [Tauri](#tauri)
- [Node.js](#nodejs)
- [Python](#python)
- [Telegram bots](#telegram-bots)

---

## Flutter / Dart

Package: [`sentry_flutter`](https://pub.dev/packages/sentry_flutter)

```dart
import 'package:sentry_flutter/sentry_flutter.dart';

Future<void> main() async {
  await SentryFlutter.init(
    (o) {
      o.dsn = 'https://KEY@cyclop.example.com/3';
      o.release = 'myapp@1.4.0+42';
      o.environment = 'production';
      // Session tracking is on by default (enableAutoSessionTracking).
    },
    appRunner: () => runApp(const MyApp()),
  );
}
```

Report a handled error with tags:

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

Crashes and uncaught errors are reported automatically.

## iOS / Swift

Package: [`sentry-cocoa`](https://github.com/getsentry/sentry-cocoa) (SPM, CocoaPods or Carthage)

```swift
import Sentry

SentrySDK.start { options in
    options.dsn = "https://KEY@cyclop.example.com/3"
    options.releaseName = "myapp@1.4.0"
    options.environment = "production"
    // Session tracking is on by default (enableAutoSessionTracking).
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

## React and browser

Packages: [`@sentry/react`](https://www.npmjs.com/package/@sentry/react) or [`@sentry/browser`](https://www.npmjs.com/package/@sentry/browser)

```ts
import * as Sentry from '@sentry/react';

Sentry.init({
  dsn: 'https://KEY@cyclop.example.com/3',
  release: 'web@2.3.1',
  environment: 'production',
  // Browser sessions are on by default.
});
```

```ts
Sentry.captureException(err, { tags: { flow: 'checkout', outcome: 'recovered' } });
```

Mark errors that end up on an error screen:

```tsx
<Sentry.ErrorBoundary
  fallback={<ErrorScreen />}
  beforeCapture={(scope) => scope.setTag('outcome', 'error_screen')}
>
  <App />
</Sentry.ErrorBoundary>
```

CORS is enabled, so the browser SDK works from any origin.

## Tauri

- **Webview / frontend:** use `@sentry/browser` or `@sentry/react` exactly as above.
- **Rust side:** the [`sentry`](https://crates.io/crates/sentry) crate accepts the same DSN:

```rust
let _guard = sentry::init(("https://KEY@cyclop.example.com/3", sentry::ClientOptions {
    release: sentry::release_name!(),
    ..Default::default()
}));
```

## Node.js

Package: [`@sentry/node`](https://www.npmjs.com/package/@sentry/node)

```js
import * as Sentry from '@sentry/node';

Sentry.init({
  dsn: 'https://KEY@cyclop.example.com/3',
  release: 'api@1.0.0',
  environment: 'production',
});

Sentry.captureException(err, { tags: { flow: 'auth' } });
```

Cron job monitoring with no extra setup (the monitor is created on the first check-in):

```js
await Sentry.withMonitor('nightly-report', async () => {
  await buildReport();
}, {
  schedule: { type: 'crontab', value: '0 3 * * *' },
  checkinMargin: 10, // grace period, minutes
});
```

More in [Heartbeats](heartbeats.md#sentry-sdk-check-ins).

## Python

Package: [`sentry-sdk`](https://pypi.org/project/sentry-sdk/)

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

Cron jobs:

```python
from sentry_sdk.crons import monitor

@monitor(monitor_slug="daily-digest",
         monitor_config={"schedule": {"type": "crontab", "value": "0 9 * * *"}, "checkin_margin": 15})
def daily_digest():
    ...
```

> **Compression.** Cyclop accepts `gzip` and `deflate`. If the `brotli` package is installed in your environment, the SDK may compress requests with Brotli, and Cyclop rejects those with `415`. Force gzip:
> `sentry_sdk.init(..., _experiments={"transport_compression_algo": "gzip"})`

## Telegram bots

Bots are regular Python or Node processes, so use the SDK for your language. A typical setup has three parts:

1. **Errors:** handlers usually catch exceptions themselves, so report them explicitly.
2. **Liveness:** a heartbeat every few minutes from a background task. If the bot hangs or dies, the monitor goes `missed`.
3. **Optional:** tag critical commands with `flow` (e.g. `flow: payment` for `/buy`).

aiogram 3 example:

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
