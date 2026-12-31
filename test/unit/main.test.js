// The adapter itself, with the objects and states in memory (see test/lib/fake-adapter.js)
const assert = require('node:assert/strict');
const { loadAdapter } = require('../lib/fake-adapter');

const createAdapter = loadAdapter();

const INSTANCE = 'system.adapter.mopeka.0';
const SENSOR = { mac: 'aa:bb:cc:dd:ee:ff', name: 'Gas left', enabled: true, tankFullMm: 500 };
const ID = 'sensors.Gas_left';
const MINUTE = 60_000;
// Pro Check frame, see mopeka.test.js
const FRAME = Buffer.from('5900036041e8c30000000a14', 'hex');

describe('Adapter', () => {
    let objects;
    let states;
    let adapter;

    /** Start the instance with these sensors; objects and states stay from one start to the next */
    async function start(sensors, native = {}) {
        objects.set(INSTANCE, { _id: INSTANCE, type: 'instance', native: { source: 'gateway', sensors, ...native } });
        adapter = createAdapter({ objects, states });
        adapter.sendTo = (_instance, _command, _message, callback) => callback({ ok: true });
        adapter.subscribeForeignStatesAsync = async () => undefined;
        adapter.unsubscribeForeignStatesAsync = async () => undefined;
        adapter.getForeignStateAsync = async () => ({ val: true, ack: true });
        await adapter.onReady();
    }

    /** Run something as if this much time had passed */
    async function after(ms, run) {
        const now = Date.now;
        const later = now() + ms;
        Date.now = () => later;
        try {
            await run();
        } finally {
            Date.now = now;
        }
    }

    const receive = () => adapter.onAdvertisement({ address: SENSOR.mac, rssi: -60, manufacturerData: FRAME });
    const value = id => states.get(`mopeka.0.${ID}.${id}`)?.val;
    const object = id => objects.get(`mopeka.0.${id}`);

    beforeEach(() => {
        objects = new Map();
        states = new Map();
    });

    it('writes reachable and unreachable', async () => {
        await start([SENSOR]);
        assert.equal(object(`${ID}.unreachable`).common.role, 'indicator.maintenance.unreach');
        await receive();
        assert.equal(value('reachable'), true);
        assert.equal(value('unreachable'), false);
        await after(6 * MINUTE, () => adapter.checkStale());
        assert.equal(value('reachable'), false);
        assert.equal(value('unreachable'), true);
    });

    it('notices a sensor that is silent since the restart', async () => {
        await start([SENSOR]);
        await receive();
        await start([SENSOR]);
        await after(4 * MINUTE, () => adapter.checkStale());
        assert.equal(value('reachable'), true);
        await after(6 * MINUTE, () => adapter.checkStale());
        assert.equal(value('reachable'), false);
        assert.equal(value('unreachable'), true);
    });

    it('keeps the objects of a disabled sensor and marks it as not received', async () => {
        await start([SENSOR]);
        await receive();
        await start([{ ...SENSOR, enabled: false }]);
        assert.ok(object(`${ID}.level_mm`));
        assert.equal(value('reachable'), false);
        assert.equal(value('unreachable'), true);
    });

    it('deletes the objects of a renamed sensor, but not custom settings', async () => {
        await start([SENSOR]);
        object(`${ID}.level_mm`).common.custom = { 'history.0': { enabled: true } };
        await start([{ ...SENSOR, name: 'Gas right' }]);
        assert.ok(object('sensors.Gas_right.level_mm'));
        assert.ok(object(`${ID}.level_mm`));
        assert.equal(adapter.texts('warn').length, 1);

        delete object(`${ID}.level_mm`).common.custom;
        await start([{ ...SENSOR, name: 'Gas right' }]);
        assert.equal(object(ID), undefined);
        assert.equal(object(`${ID}.level_mm`), undefined);
        assert.ok(object('sensors.Gas_right.level_mm'));
    });

    it('clears the fill level when the tank height is removed', async () => {
        await start([SENSOR]);
        await receive();
        assert.equal(typeof value('level_pct'), 'number');
        await start([{ ...SENSOR, tankFullMm: 0 }]);
        assert.equal(value('level_pct'), null);
    });

    it('adds found sensors to the table of the dialog', async () => {
        await start([SENSOR], { scanDurationMs: -1 });
        const durations = [];
        adapter.source = {
            describe: () => 'test',
            scan: async ms => {
                durations.push(ms);
                return [
                    { address: SENSOR.mac, rssi: -50 },
                    { address: '11:22:33:44:55:66', rssi: -60, model: 'Pro Check' },
                ];
            },
        };
        const answers = [];
        adapter.sendTo = (_to, _command, answer) => answers.push(answer);
        const unsaved = { ...SENSOR, name: 'Not saved' };
        const request = message => adapter.onAdapterMessage({ command: 'scan', message, from: 'admin', callback: {} });
        await request({ duration: 1e9, sensors: [unsaved, { mac: '' }] });
        await request(null);
        assert.deepEqual(durations, [60000, 1000]);
        assert.deepEqual(
            answers[0].native.sensors.map(s => s.name),
            ['Not saved', undefined, 'Pro Check 55:66'],
        );
        assert.deepEqual(
            answers[1].native.sensors.map(s => s.name),
            ['Gas left', 'Pro Check 55:66'],
        );
    });

    it('sets info.connection to false when it stops', async () => {
        await start([SENSOR]);
        await adapter.setStateAsync('info.connection', true, true);
        await new Promise(resolve => adapter.onUnload(resolve));
        assert.equal(states.get('mopeka.0.info.connection').val, false);
    });
});
