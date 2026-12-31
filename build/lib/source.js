"use strict";
// BLE source abstraction: the Mopeka adapter can receive advertisements either
// from its own HCI controller ("direct") or from the central ble-gateway adapter
// ("gateway"). Both implementations expose the same small interface so the rest
// of the adapter (decoding, state writing) is identical regardless of source.
Object.defineProperty(exports, "__esModule", { value: true });
exports.GatewaySource = exports.DirectSource = void 0;
const scanner_1 = require("./scanner");
const mopeka_1 = require("./mopeka");
const timers_1 = require("./timers");
function advToScan(adv, into) {
    const reading = (0, mopeka_1.decodeMopeka)(adv.manufacturerData);
    if (!reading) {
        return; // not a Mopeka frame
    }
    const prev = into.get(adv.address);
    if (!prev || adv.rssi > prev.rssi) {
        into.set(adv.address, { address: adv.address, rssi: adv.rssi, model: reading.model });
    }
}
class DirectSource {
    log;
    hciId;
    events;
    inUse = false;
    // onInUse calls run one after another
    inUseReported = Promise.resolve();
    lost = false;
    noble = null;
    scanner = null;
    onAdv = null;
    collector = null;
    constructor(log, hciId, events) {
        this.log = log;
        this.hciId = hciId;
        this.events = events;
    }
    describe() {
        return `direct (hci${this.hciId})`;
    }
    ensureNoble() {
        if (this.noble) {
            return;
        }
        // the controller comes with the options (noble prefers them to the variable NOBLE_HCI_DEVICE_ID)
        const nobleModule = require('@stoprocent/noble');
        this.useNoble(nobleModule.withBindings('hci', { deviceId: this.hciId }));
    }
    useNoble(noble) {
        this.noble = noble;
        this.scanner = new scanner_1.BleScanner(noble, this.log);
        noble.on?.('stateChange', (state) => void this.onPowerState(state));
    }
    // A controller can go away while it is used, e.g. a USB dongle. The scan does not survive that, so it is
    // started again when noble reports the controller as powered on again.
    async onPowerState(state) {
        if (state !== 'poweredOn') {
            if (this.scanner.isScanning()) {
                this.scanner.scanLost();
                if (this.onAdv) {
                    this.lost = true;
                    this.log.warn(`Bluetooth controller hci${this.hciId} is ${state} — waiting for it to come back`);
                    this.events.onConnection(false);
                }
            }
            return;
        }
        if (!this.lost) {
            return;
        }
        this.lost = false;
        try {
            await this.ensureScanning();
            if (this.onAdv) {
                this.log.info(`Bluetooth controller hci${this.hciId} is back`);
                this.events.onConnection(true);
            }
        }
        catch (e) {
            // try it again the next time the controller is powered on
            this.lost = !!this.onAdv;
            this.log.error(`Cannot scan with hci${this.hciId} again: ${e.message}`);
        }
    }
    setInUse(inUse) {
        if (inUse !== this.inUse) {
            this.inUse = inUse;
            this.inUseReported = this.inUseReported.then(() => this.events.onInUse(inUse)).catch(() => undefined);
        }
    }
    dispatch = (adv) => {
        const mapped = {
            address: adv.address,
            rssi: adv.rssi,
            localName: adv.localName,
            manufacturerData: adv.manufacturerData,
        };
        if (this.collector) {
            advToScan(mapped, this.collector);
        }
        this.onAdv?.(mapped);
    };
    async ensureScanning() {
        this.ensureNoble();
        if (!this.scanner.isScanning()) {
            await this.scanner.start(this.dispatch);
            this.setInUse(true);
        }
    }
    async start(cb) {
        this.onAdv = cb;
        await this.ensureScanning();
        this.log.info(`Mopeka source ready: ${this.describe()}`);
    }
    async scan(durationMs) {
        const startedForScan = !this.scanner?.isScanning();
        await this.ensureScanning();
        this.collector = new Map();
        try {
            await (0, timers_1.sleep)(durationMs);
            return [...this.collector.values()].sort((a, b) => b.rssi - a.rssi);
        }
        finally {
            this.collector = null;
            // If we only opened the controller for this scan (no continuous reading), leave it alone again.
            if (startedForScan && !this.onAdv) {
                await this.scanner?.stop().catch(() => undefined);
                this.setInUse(false);
            }
        }
    }
    async stop() {
        this.onAdv = null;
        this.lost = false;
        this.collector = null;
        if (this.scanner) {
            await this.scanner.stop().catch(() => undefined);
        }
    }
}
exports.DirectSource = DirectSource;
// --- Gateway: via the ble-gateway adapter ---------------------------------
class GatewaySource {
    log;
    client;
    running = false;
    constructor(log, client, gatewayInstance) {
        this.log = log;
        this.client = client;
        this.gatewayInstance = gatewayInstance;
    }
    gatewayInstance;
    describe() {
        return `gateway (${this.gatewayInstance})`;
    }
    async start(cb) {
        this.running = true;
        await this.client.subscribe('mopeka', { manufacturerId: mopeka_1.MOPEKA_MANUFACTURER_ID }, packet => {
            cb({
                address: packet.address,
                rssi: packet.rssi,
                localName: packet.localName,
                manufacturerData: packet.manufacturerData,
            });
        });
        this.log.info(`Mopeka source ready: ${this.describe()}`);
    }
    async scan(durationMs) {
        const found = new Map();
        await this.client.subscribe('mopeka-scan', { manufacturerId: mopeka_1.MOPEKA_MANUFACTURER_ID }, packet => {
            advToScan({
                address: packet.address,
                rssi: packet.rssi,
                localName: packet.localName,
                manufacturerData: packet.manufacturerData,
            }, found);
        });
        if (!this.client.isGatewayAlive()) {
            await this.client.unsubscribe('mopeka-scan').catch(() => undefined);
            throw new Error(`${this.gatewayInstance} is not running`);
        }
        try {
            await (0, timers_1.sleep)(durationMs);
            return [...found.values()].sort((a, b) => b.rssi - a.rssi);
        }
        finally {
            await this.client.unsubscribe('mopeka-scan').catch(() => undefined);
        }
    }
    async stop() {
        if (this.running) {
            this.running = false;
            await this.client.destroy().catch(() => undefined);
        }
    }
}
exports.GatewaySource = GatewaySource;
//# sourceMappingURL=source.js.map