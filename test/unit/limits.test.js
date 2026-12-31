const assert = require('node:assert/strict');
const { STALE_MS, isStale, scanDuration } = require('../../build/lib/limits');

describe('scanDuration', () => {
    it('takes the first valid value', () => {
        assert.equal(scanDuration(5000, 20000), 5000);
        assert.equal(scanDuration('5000', 20000), 5000);
        assert.equal(scanDuration(undefined, '20000'), 20000);
        assert.equal(scanDuration('abc', 0, 20000), 20000);
        assert.equal(scanDuration(undefined, null, ''), 10000);
    });

    it('is limited to 1 to 60 s', () => {
        assert.equal(scanDuration(-5), 1000);
        assert.equal(scanDuration(10), 1000);
        assert.equal(scanDuration(1e12), 60000);
        assert.equal(scanDuration(Infinity, 20000), 20000);
    });
});

describe('isStale', () => {
    const start = 1_000_000;

    it('counts from the last advertisement', () => {
        assert.equal(isStale(start + 1000, start, start + STALE_MS), false);
        assert.equal(isStale(start + 1000, start, start + STALE_MS + 1001), true);
    });

    it('counts from the start for a sensor not received since then', () => {
        assert.equal(isStale(0, start, start + STALE_MS), false);
        assert.equal(isStale(0, start, start + STALE_MS + 1), true);
    });
});
