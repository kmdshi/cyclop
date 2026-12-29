import { eventMessage, getExceptions, primaryException } from './fingerprint';
import { LOW_LEVELS, NETWORK_ERROR_RULES, OUTCOME_SEVERITY, SEVERITY_ORDER, SEVERITY_TAG, type Severity } from './rules';

type Json = Record<string, any>;

export type { Severity };

export function severityRank(s: Severity): number {
  return SEVERITY_ORDER.indexOf(s);
}

export function maxSeverity(a: Severity, b: Severity): Severity {
  return severityRank(a) >= severityRank(b) ? a : b;
}

/** Tags come as {k: v} or as [[k, v]] pairs. */
export function getTags(event: Json): Record<string, string> {
  const t = event.tags;
  const out: Record<string, string> = {};
  if (Array.isArray(t)) {
    for (const pair of t) if (Array.isArray(pair) && pair.length >= 2) out[String(pair[0])] = String(pair[1]);
  } else if (t && typeof t === 'object') {
    for (const [k, v] of Object.entries(t)) if (v != null) out[k] = String(v);
  }
  return out;
}

export function isUnhandled(event: Json): boolean {
  return getExceptions(event).some((e) => e?.mechanism?.handled === false);
}

export function isNetworkError(event: Json): boolean {
  const exc = primaryException(event);
  const type = String(exc?.type ?? '');
  const qualified = exc?.module ? `${exc.module}.${type}` : type;
  const message = eventMessage(event, exc);
  const nsDomain = String(exc?.mechanism?.meta?.ns_error?.domain ?? '');
  return NETWORK_ERROR_RULES.some((r) => {
    if (r.type && !(r.type.test(type) || r.type.test(qualified) || (nsDomain && r.type.test(nsDomain)))) return false;
    if (r.message && !r.message.test(message)) return false;
    return !!(r.type || r.message);
  });
}

export function severityOverride(tags: Record<string, string>): Severity | null {
  const v = tags[SEVERITY_TAG]?.trim().toLowerCase();
  return v && (SEVERITY_ORDER as string[]).includes(v) ? (v as Severity) : null;
}

/**
 * First match wins:
 * crash → severity tag → flow ∈ critical_flows → outcome → network rules → level / default.
 */
export function computeSeverity(event: Json, criticalFlows: string[]): Severity {
  const level = String(event.level ?? 'error').toLowerCase();
  const tags = getTags(event);

  // A crash is always critical; the tag cannot lower it.
  if (level === 'fatal' || isUnhandled(event)) return 'critical';
  const override = severityOverride(tags);
  if (override) return override;
  if (tags.flow && criticalFlows.includes(tags.flow)) return 'critical';
  const byOutcome = tags.outcome ? OUTCOME_SEVERITY[tags.outcome] : undefined;
  if (byOutcome) return byOutcome;
  if (isNetworkError(event)) return 'low';
  if (LOW_LEVELS.includes(level)) return 'low';
  return 'medium';
}
