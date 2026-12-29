# Heartbeat и мониторы

[English](../en/heartbeats.md) · **Русский**

**Монитор** следит за тем, что должно регулярно работать или отчитываться: бэкендом, ботом, cron-задачей, n8n-воркфлоу. Каждый check-in (пинг) сообщает статус. Если пинги прекратились, монитор становится `missed` и приходит алерт.

- Монитор определяется парой **проект + slug**, например `nightly-backup`. Slug в нижнем регистре: `[a-z0-9][a-z0-9_.-]*`, до 64 символов.
- Монитор **создаётся автоматически** при первом check-in.
- У монитора есть **ожидаемый интервал** и **grace** (запас), оба в минутах.

| Статус | Значение |
|---|---|
| `ok` | Последний check-in — `ok` (или `in_progress`) |
| `error` | Последний check-in — `error` |
| `missed` | Check-in'а не было дольше `interval + grace` |

Алерты приходят на `missed` и `error`, а потом ещё раз, когда монитор вернулся в `ok`. Каждый алерт — один раз на смену состояния.

> **Без интервала нет `missed`.** Монитор может стать `missed`, только если знает, как часто ждать пинги. Интервал берётся из расписания в SDK, из `interval=` в `/hb` или задаётся через API. Пока интервала нет, монитор записывает check-in'ы и ошибки, но не становится `missed`.

## Два способа отправить check-in

### Check-in'ы из Sentry SDK

Если в процессе уже есть Sentry SDK, используйте его встроенный мониторинг cron. Переданное расписание становится интервалом монитора, а `checkinMargin` / `checkin_margin` — grace.

```js
// Node.js
await Sentry.withMonitor('sync-orders', () => syncOrders(), {
  schedule: { type: 'interval', value: 15, unit: 'minute' },
  checkinMargin: 5,
});
```

```python
# Python
from sentry_sdk.crons import monitor

@monitor(monitor_slug="sync-orders",
         monitor_config={"schedule": {"type": "interval", "value": 15, "unit": "minute"}, "checkin_margin": 5})
def sync_orders(): ...
```

Расписания:

- `interval` (`minute`, `hour`, `day`, `week`, `month`, `year`) переводится точно.
- `crontab` переводится в приблизительный интервал: `*/5 * * * *` → 5 мин, `0 * * * *` → 60 мин, `30 3 * * *` → сутки, `0 9 * * 1` → неделя. Если этого мало, переопределите интервал через API.

Check-in `in_progress` считается признаком жизни: он снимает `missed`, но не меняет `ok` / `error`. Длительность, которую передаёт SDK, сохраняется вместе с check-in.

### Простой HTTP: `/hb`

Для всего, где нет Sentry SDK (n8n, cron, shell, другие языки):

```
GET  /hb/<project_id>/<slug>?key=<public_key>&status=ok
POST /hb/<project_id>/<slug>?key=<public_key>&status=ok
```

| Параметр | Обязателен | Описание |
|---|---|---|
| `key` | да | `public_key` проекта |
| `status` | нет | `ok` (по умолчанию), `error` или `in_progress` |
| `interval` | нет | Ожидаемый интервал, минуты. Задаёт или обновляет интервал монитора |
| `grace` | нет | Запас, минуты (по умолчанию `5` для новых мониторов) |
| `duration` | нет | Длительность выполнения, секунды |

`interval` и `grace` достаточно передать один раз. Можно и оставить их в URL навсегда, это не мешает. `heartbeat_url` из ответа при создании проекта — готовый шаблон.

Ответ: `{"ok": true, "monitor": "nightly-backup", "status": "ok"}`. На неверный ключ — `401`.

### Проверка адреса

Сайт, mini app или API, которым нечего присылать, Cyclop может проверять сам: `POST /v1/projects/:id/monitors` со `slug` и `check_url` ([API](api.md)). Раз в 5 минут cron запрашивает адрес; ответ не 2xx или таймаут 10 с переводят монитор в `error` и шлют алерт. Не больше 30 проверок адресов на одну установку (лимит subrequest-ов Workers).

## Примеры

### cron

```bash
# Бэкап каждый день в 03:00; ok или error по коду выхода; алерт, если не запускался 25 часов
0 3 * * * /opt/backup.sh \
  && curl -fsS -m 10 --retry 3 "https://cyclop.example.com/hb/3/backup?key=KEY&status=ok&interval=1440&grace=60" >/dev/null \
  || curl -fsS -m 10 --retry 3 "https://cyclop.example.com/hb/3/backup?key=KEY&status=error" >/dev/null
```

### Shell-скрипт с длительностью

```bash
start=$(date +%s)
if ./job.sh; then status=ok; else status=error; fi
curl -fsS -m 10 "https://cyclop.example.com/hb/3/job?key=KEY&status=$status&duration=$(( $(date +%s) - start ))"
```

### n8n

1. Добавьте в конец воркфлоу узел **HTTP Request**:
   - Method: `GET`
   - URL: `https://cyclop.example.com/hb/3/crm-sync?key=KEY&status=ok&interval=60&grace=10`
2. Ошибки отправляйте одним из двух способов:
   - **Settings воркфлоу → Error Workflow**: отдельный воркфлоу *Error Trigger* → *HTTP Request* на тот же URL с `status=error`;
   - у рискованного узла **Settings → On Error → Continue (using error output)**, а error-выход подключите к *HTTP Request* с `status=error`.

Если воркфлоу вообще перестал запускаться (n8n лежит, триггер выключен), монитор станет `missed` через `interval + grace` минут.

### Долгоживущий сервис (бот, воркер)

Шлите `ok` раз в несколько минут из фонового цикла, а `interval` ставьте чуть больше периода цикла:

```bash
while true; do curl -fsS -m 10 "https://cyclop.example.com/hb/3/worker?key=KEY&interval=5&grace=5" >/dev/null; sleep 240; done
```

## Настройки монитора

```bash
# список
curl https://cyclop.example.com/v1/projects/3/monitors -H "Authorization: Bearer $CYCLOP_TOKEN"

# интервал и grace
curl -X PATCH https://cyclop.example.com/v1/monitors/12 \
  -H "Authorization: Bearer $CYCLOP_TOKEN" -H "Content-Type: application/json" \
  -d '{"expected_interval_minutes": 60, "grace_minutes": 15}'

# перестать отслеживать пропуски
curl -X PATCH https://cyclop.example.com/v1/monitors/12 \
  -H "Authorization: Bearer $CYCLOP_TOKEN" -H "Content-Type: application/json" \
  -d '{"expected_interval_minutes": null}'
```

Учтите: интервал из расписания SDK или из `/hb?interval=` перезаписывает значение, заданное через API.
