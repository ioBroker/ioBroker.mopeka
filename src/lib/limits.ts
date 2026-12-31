// Limits the adapter checks itself: the settings page has them too, but the instance object can be edited elsewhere.

/** A sensor is not reachable any more after this time without an advertisement */
export const STALE_MS = 300_000;

// The limits of the settings page
const MIN_SCAN_MS = 1000;
const MAX_SCAN_MS = 60_000;
const DEFAULT_SCAN_MS = 10_000;

/**
 * Duration of a discovery scan, from 1 to 60 s.
 *
 * @param values wished durations in ms, the first valid one counts; 10 s if there is none
 */
export function scanDuration(...values: unknown[]): number {
    const wished = values.map(Number).find(ms => Number.isFinite(ms) && ms !== 0) ?? DEFAULT_SCAN_MS;
    return Math.min(Math.max(Math.round(wished), MIN_SCAN_MS), MAX_SCAN_MS);
}

/**
 * True if nothing was received from a sensor for too long.
 *
 * @param lastSeen time of the last advertisement, 0 if there was none since the start
 * @param startedAt start of the adapter: a sensor that stays silent from then on is stale too
 * @param now current time
 */
export function isStale(lastSeen: number, startedAt: number, now: number): boolean {
    return now - (lastSeen || startedAt) > STALE_MS;
}
