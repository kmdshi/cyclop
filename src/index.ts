import { Hono } from 'hono';
import { api } from './api/routes';
import { runCron } from './cron';
import type { AppEnv, Env } from './env';
import { errorBody, HttpError } from './errors';
import { ingest } from './ingest/routes';

const app = new Hono<AppEnv>({ strict: false });

app.get('/', (c) => c.json({ name: 'cyclop', ok: true }));
app.route('/', ingest);
app.route('/v1', api);

app.notFound((c) => c.json(errorBody('not_found', 'Route not found'), 404));
app.onError((err, c) => {
  if (err instanceof HttpError) return c.json(errorBody(err.code, err.message), err.status as 400);
  console.error(err);
  return c.json(errorBody('internal_error', 'Internal server error'), 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runCron(env));
  },
} satisfies ExportedHandler<Env>;
