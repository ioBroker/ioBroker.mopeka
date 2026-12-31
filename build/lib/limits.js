"use strict";
// Limits the adapter checks itself: the settings page has them too, but the instance object can be edited elsewhere.
Object.defineProperty(exports, "__esModule", { value: true });
exports.STALE_MS = void 0;
exports.scanDuration = scanDuration;
exports.isStale = isStale;
/** A sensor is not reachable any more after this time without an advertisement */
exports.STALE_MS = 300_000;
// The limits of the settings page
const MIN_SCAN_MS = 1000;
const MAX_SCAN_MS = 60_000;
const DEFAULT_SCAN_MS = 10_000;
/**
 * Duration of a discovery scan, from 1 to 60 s.
 *
 * @param values wished durations in ms, the first valid one counts; 10 s if there is none
 */
function scanDuration(...values) {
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
function isStale(lastSeen, startedAt, now) {
    return now - (lastSeen || startedAt) > exports.STALE_MS;
}
//# sourceMappingURL=limits.js.map