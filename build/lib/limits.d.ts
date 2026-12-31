/** A sensor is not reachable any more after this time without an advertisement */
export declare const STALE_MS = 300000;
/**
 * Duration of a discovery scan, from 1 to 60 s.
 *
 * @param values wished durations in ms, the first valid one counts; 10 s if there is none
 */
export declare function scanDuration(...values: unknown[]): number;
/**
 * True if nothing was received from a sensor for too long.
 *
 * @param lastSeen time of the last advertisement, 0 if there was none since the start
 * @param startedAt start of the adapter: a sensor that stays silent from then on is stale too
 * @param now current time
 */
export declare function isStale(lastSeen: number, startedAt: number, now: number): boolean;
