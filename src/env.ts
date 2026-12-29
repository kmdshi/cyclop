export interface Env {
  DB: D1Database;
  ADMIN_TOKEN: string;
  PUBLIC_URL?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  ALERT_WEBHOOK_URL?: string;
}

/** ownerId null = admin, sees everything. */
export interface AuthInfo {
  ownerId: string | null;
}

export type AppEnv = { Bindings: Env; Variables: { auth: AuthInfo } };
