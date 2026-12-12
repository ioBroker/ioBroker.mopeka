"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.useAdapterTimers = useAdapterTimers;
exports.releaseAdapterTimers = releaseAdapterTimers;
exports.startTimeout = startTimeout;
exports.stopTimeout = stopTimeout;
exports.startInterval = startInterval;
exports.stopInterval = stopInterval;
exports.sleep = sleep;
/**
 * Timers of the library classes.
 *
 * While the adapter runs, they are the timers of the adapter (adapter.setTimeout / setInterval): js-controller
 * clears them when the instance stops, so nothing fires on a stopped adapter.
 *
 * Once the instance stops, the adapter does not start timers any more (adapter.setTimeout returns undefined and
 * never calls back). The cleanup that runs then needs its timers though, e.g. to kill an ffmpeg that does not end,
 * or to give up waiting for a process. From `releaseAdapterTimers()` on (the first thing in onUnload), and without
 * an adapter (unit tests), Node's timers are used.
 */
const nodeTimers = __importStar(require("node:timers"));
let adapter = null;
/** js-controller throws for a negative timeout or one above 32 bit; Node clamps them */
const clamp = (ms) => Math.min(Math.max(0, ms), 2_147_483_647);
/** Lets the library classes use the timers of the adapter */
function useAdapterTimers(host) {
    adapter = host;
}
/** The adapter stops: the timers started from now on are Node's (the ones of the adapter are cleared anyway) */
function releaseAdapterTimers() {
    adapter = null;
}
/**
 * Calls `cb` once after `ms` milliseconds
 *
 * @param cb callback
 * @param ms delay in milliseconds
 * @param options options
 * @param options.unref do not keep the process alive for this timer
 */
function startTimeout(cb, ms, options) {
    // an adapter that already stops refuses the timer (undefined): a timeout is then a cleanup and must still fire
    const timer = adapter?.setTimeout(cb, clamp(ms)) ?? nodeTimers.setTimeout(cb, ms);
    if (options?.unref) {
        timer?.unref?.();
    }
    return timer;
}
/**
 * Stops a timeout (one of the adapter or of Node: both are Node timer objects)
 *
 * @param timer the timer, or nothing
 */
function stopTimeout(timer) {
    if (timer) {
        if (adapter) {
            adapter.clearTimeout(timer);
        }
        else {
            nodeTimers.clearTimeout(timer);
        }
    }
}
/**
 * Calls `cb` every `ms` milliseconds
 *
 * @param cb callback
 * @param ms interval in milliseconds
 */
function startInterval(cb, ms) {
    // no interval on an adapter that stops (undefined)
    const interval = adapter ? adapter.setInterval(cb, clamp(ms)) : nodeTimers.setInterval(cb, ms);
    return (interval ?? null);
}
/**
 * Stops an interval
 *
 * @param interval the interval, or nothing
 */
function stopInterval(interval) {
    if (interval) {
        if (adapter) {
            adapter.clearInterval(interval);
        }
        else {
            nodeTimers.clearInterval(interval);
        }
    }
}
/**
 * Waits `ms` milliseconds
 *
 * @param ms milliseconds
 */
function sleep(ms) {
    return new Promise(resolve => startTimeout(resolve, ms));
}
//# sourceMappingURL=timers.js.map