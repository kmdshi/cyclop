import type { MiddlewareHandler } from 'hono';
import type { AppEnv, AuthInfo, Env } from '../env';
import { HttpError } from '../errors';

/** Single ADMIN_TOKEN for now. For per-user tokens, look the token up here and return its ownerId. */
export async function resolveToken(env: Env, token: string): Promise<AuthInfo | null> {
  if (env.ADMIN_TOKEN && timingSafeEqual(token, env.ADMIN_TOKEN)) return { ownerId: null };
  return null;
}

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const m = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '');
  const auth = m ? await resolveToken(c.env, m[1].trim()) : null;
  if (!auth) throw new HttpError(401, 'unauthorized', 'Missing or invalid bearer token');
  c.set('auth', auth);
  await next();
};

export function ownerScope(auth: AuthInfo, alias = 'projects'): { sql: string; params: unknown[] } {
  return auth.ownerId == null ? { sql: '1=1', params: [] } : { sql: `${alias}.owner_id = ?`, params: [auth.ownerId] };
}

function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}
