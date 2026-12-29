/** events, sessions, checkins */
export const RETENTION_DAYS = 3;
export const AGGREGATES_RETENTION_DAYS = 30;
export const CLEANUP_INTERVAL_MS = 24 * 3600_000;

// Ingest
export const MAX_BODY_BYTES = 1024 * 1024;
export const MAX_DECOMPRESSED_BYTES = 5 * 1024 * 1024;
export const MAX_ENVELOPE_ITEMS = 100;
/** Keeps D1 queries per request under the free-tier limit (50 per invocation). */
export const MAX_PROCESSED_ITEMS = 20;
export const MAX_EVENTS_PER_REQUEST = 5;
export const MAX_SESSION_AGGREGATES = 50;

// Stored event truncation
export const MAX_FRAMES = 50;
export const MAX_EXCEPTIONS = 5;
export const MAX_BREADCRUMBS = 50;
export const MAX_STRING = 2048;

export const FINGERPRINT_FRAMES = 5;

export const DEFAULT_CRITICAL_FLOWS = ['auth', 'payment', 'onboarding'];
export const DEFAULT_SILENCE_HOURS = 6;
export const DEFAULT_GRACE_MINUTES = 5;
export const PLATFORMS = ['flutter', 'ios', 'web', 'node', 'python', 'bot', 'other'] as const;

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;
export const ISSUE_EVENTS_LIMIT = 20;
