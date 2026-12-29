import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/api/timeline';

const H = 3600_000;
const now = 1000 * H + 120_000; // 2 minutes into hour 1000

describe('buildTimeline', () => {
  it('puts rows into hourly buckets, oldest first, current hour last', () => {
    const t = buildTimeline(
      {
        events: [
          { h: 1000, severity: 'critical', n: 2 },
          { h: 998, severity: 'low', n: 1 },
          { h: 990, severity: 'high', n: 5 }, // outside the window
          { h: 1000, severity: 'weird', n: 1 },
        ],
        sessions: [
          { h: 999, total: 10, crashed: 1 },
          { h: 999, total: 5, crashed: 0 },
        ],
        checkins: [
          { monitor_id: 7, status: 'ok', duration: 1.5, received_at: 999 * H },
          { monitor_id: 7, status: 'error', duration: null, received_at: 1000 * H },
        ],
      },
      3,
      now,
    );
    expect(t.hours).toEqual([998 * H, 999 * H, 1000 * H]);
    expect(t.events[0]).toEqual({ critical: 0, high: 0, medium: 0, low: 1 });
    expect(t.events[2]).toEqual({ critical: 2, high: 0, medium: 1, low: 0 });
    expect(t.sessions[1]).toEqual({ total: 15, crashed: 1 });
    expect(t.checkins[7].map((c) => c.status)).toEqual(['ok', 'error']);
  });
});
