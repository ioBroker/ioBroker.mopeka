// The own controller, with an object that behaves like noble
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { DirectSource } = require('../../build/lib/source');

// Pro Check frame, see mopeka.test.js
const FRAME = Buffer.from('5900036041e8c30000000a14', 'hex');

class FakeNoble extends EventEmitter {
    state = 'poweredOn';
    scans = 0;

    async startScanningAsync() {
        this.scans++;
    }

    async stopScanningAsync() {}

    power(state) {
        this.state = state;
        this.emit('stateChange', state);
    }

    sensor(address) {
        this.emit('discover', { address, rssi: -60, advertisement: { manufacturerData: FRAME } });
    }
}

const settled = () => new Promise(resolve => setImmediate(resolve));

describe('DirectSource', () => {
    let noble;
    let source;
    let events;
    let received;

    beforeEach(() => {
        const noop = () => undefined;
        events = [];
        received = [];
        noble = new FakeNoble();
        source = new DirectSource({ info: noop, warn: noop, error: noop, debug: noop }, 0, {
            onInUse: async inUse => void events.push(inUse ? 'used' : 'free'),
            onConnection: connected => events.push(connected ? 'connected' : 'disconnected'),
        });
        source.useNoble(noble);
    });

    it('registers the controller when it scans', async () => {
        assert.deepEqual(events, []);
        await source.start(adv => received.push(adv.address));
        noble.sensor('AA:BB:CC:DD:EE:FF');
        assert.deepEqual(events, ['used']);
        assert.deepEqual(received, ['aa:bb:cc:dd:ee:ff']);
    });

    it('does not register a controller that cannot be used', async () => {
        noble.startScanningAsync = () => Promise.reject(new Error('no permission'));
        await assert.rejects(
            source.start(() => undefined),
            /no permission/,
        );
        await settled();
        assert.deepEqual(events, []);
    });

    it('frees the controller after a scan without configured sensors', async () => {
        const scan = source.scan(20);
        await settled();
        noble.sensor('AA:BB:CC:DD:EE:FF');
        assert.equal((await scan).length, 1);
        await settled();
        assert.deepEqual(events, ['used', 'free']);
    });

    it('keeps the controller after a scan if sensors are read', async () => {
        await source.start(() => undefined);
        await source.scan(1);
        await settled();
        assert.deepEqual(events, ['used']);
    });

    it('scans again when a lost controller is back', async () => {
        await source.start(adv => received.push(adv.address));
        noble.power('poweredOff');
        assert.deepEqual(events, ['used', 'disconnected']);
        noble.power('poweredOn');
        await settled();
        assert.deepEqual(events, ['used', 'disconnected', 'connected']);
        assert.equal(noble.scans, 2);
        noble.sensor('AA:BB:CC:DD:EE:FF');
        assert.equal(received.length, 1, 'received once, not by two listeners');
    });

    it('tries it again the next time if the scan cannot be resumed', async () => {
        await source.start(() => undefined);
        noble.power('poweredOff');
        const start = noble.startScanningAsync;
        noble.startScanningAsync = () => Promise.reject(new Error('busy'));
        noble.power('poweredOn');
        await settled();
        assert.deepEqual(events, ['used', 'disconnected']);
        noble.startScanningAsync = start;
        noble.power('poweredOff');
        noble.power('poweredOn');
        await settled();
        assert.deepEqual(events, ['used', 'disconnected', 'connected']);
    });

    it('does not scan again after it was stopped', async () => {
        await source.start(() => undefined);
        noble.power('poweredOff');
        await source.stop();
        noble.power('poweredOn');
        await settled();
        assert.equal(noble.scans, 1);
    });
});
