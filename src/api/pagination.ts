import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from '../config';
import { HttpError } from '../errors';

export function parseLimit(v: string | undefined): number {
  if (v == null || v === '') return DEFAULT_PAGE_LIMIT;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'bad_limit', 'limit must be a positive integer');
  return Math.min(n, MAX_PAGE_LIMIT);
}

export function encodeCursor(v: unknown): string {
  return btoa(JSON.stringify(v)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCursor<T>(c: string | undefined): T | null {
  if (!c) return null;
  try {
    return JSON.parse(atob(c.replace(/-/g, '+').replace(/_/g, '/'))) as T;
  } catch {
    throw new HttpError(400, 'bad_cursor', 'Invalid cursor');
  }
}

export function page<T>(rows: T[], limit: number, cursorOf: (row: T) => unknown) {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  return { data, next_cursor: hasMore ? encodeCursor(cursorOf(data[data.length - 1])) : null };
}
