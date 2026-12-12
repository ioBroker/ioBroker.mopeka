declare const timerBrand: unique symbol;
/** A running timeout or interval */
export type Timer = {
    readonly [timerBrand]: true;
};
/** The timer methods of the adapter */
interface TimerHost {
    setTimeout: (cb: () => void, ms: number) => unknown;
    clearTimeout: (timer: never) => void;
    setInterval: (cb: () => void, ms: number) => unknown;
    clearInterval: (interval: never) => void;
}
/** Lets the library classes use the timers of the adapter */
export declare function useAdapterTimers(host: TimerHost): void;
/** The adapter stops: the timers started from now on are Node's (the ones of the adapter are cleared anyway) */
export declare function releaseAdapterTimers(): void;
/**
 * Calls `cb` once after `ms` milliseconds
 *
 * @param cb callback
 * @param ms delay in milliseconds
 * @param options options
 * @param options.unref do not keep the process alive for this timer
 */
export declare function startTimeout(cb: () => void, ms: number, options?: {
    unref?: boolean;
}): Timer;
/**
 * Stops a timeout (one of the adapter or of Node: both are Node timer objects)
 *
 * @param timer the timer, or nothing
 */
export declare function stopTimeout(timer: Timer | null | undefined): void;
/**
 * Calls `cb` every `ms` milliseconds
 *
 * @param cb callback
 * @param ms interval in milliseconds
 */
export declare function startInterval(cb: () => void, ms: number): Timer | null;
/**
 * Stops an interval
 *
 * @param interval the interval, or nothing
 */
export declare function stopInterval(interval: Timer | null | undefined): void;
/**
 * Waits `ms` milliseconds
 *
 * @param ms milliseconds
 */
export declare function sleep(ms: number): Promise<void>;
export {};
