'use strict';

const path = require('node:path');
const assert = require('node:assert');
const { tests } = require('@iobroker/testing');

// Starts the adapter in a temporary js-controller and checks that it runs and does not crash
// (without a Bluetooth controller)
tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('mopeka: objects of a configured sensor', getHarness => {
            let harness;

            /** Polls until the check returns something, the adapter creates its objects in onReady */
            const waitFor = async (check, timeout) => {
                for (const end = Date.now() + timeout; Date.now() < end;) {
                    const result = await check();
                    if (result) {
                        return result;
                    }
                    await new Promise(resolve => setTimeout(resolve, 500));
                }
                return null;
            };

            before(async function () {
                this.timeout(60000);
                harness = getHarness();
                // up to 0.0.8 "sensors" was a channel
                await harness.objects.setObjectAsync('mopeka.0.sensors', {
                    type: 'channel',
                    common: { name: 'Mopeka sensors' },
                    native: {},
                });
                await harness.changeAdapterConfig('mopeka', {
                    native: { sensors: [{ mac: 'aa:bb:cc:dd:ee:ff', name: 'Gas left', enabled: true }] },
                });
                await harness.startAdapterAndWait();
            });

            it('creates the sensor as a device in the folder "sensors"', async () => {
                const device = await waitFor(() => harness.objects.getObjectAsync('mopeka.0.sensors.Gas_left'), 20000);
                assert.ok(device, 'the device exists');
                assert.strictEqual(device.type, 'device');
                assert.strictEqual(device.native.mac, 'aa:bb:cc:dd:ee:ff');

                // a device must not be inside a channel (E2003 of the object check)
                const folder = await harness.objects.getObjectAsync('mopeka.0.sensors');
                assert.strictEqual(folder.type, 'folder', 'the channel of 0.0.8 is converted');

                const level = await harness.objects.getObjectAsync('mopeka.0.sensors.Gas_left.level_mm');
                assert.strictEqual(level.type, 'state');

                // the last state that is created
                const unreachable = await waitFor(
                    () => harness.objects.getObjectAsync('mopeka.0.sensors.Gas_left.unreachable'),
                    5000,
                );
                assert.strictEqual(unreachable?.common.role, 'indicator.maintenance.unreach');
            }).timeout(30000);
        });
    },
});
