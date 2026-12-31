"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const adapter_core_1 = require("@iobroker/adapter-core");
const node_fs_1 = require("node:fs");
const hci_info_1 = require("./lib/hci-info");
const mopeka_1 = require("./lib/mopeka");
const source_1 = require("./lib/source");
const ble_gateway_client_1 = require("./lib/ble-gateway-client");
const sensor_id_1 = require("./lib/sensor-id");
const DeviceManagement_1 = require("./lib/DeviceManagement");
const limits_1 = require("./lib/limits");
const object_cleanup_1 = require("./lib/object-cleanup");
const used_resources_1 = require("./lib/used-resources");
const timers_1 = require("./lib/timers");
const MAC_RE = /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/i;
function readSysFile(path) {
    try {
        return (0, node_fs_1.readFileSync)(path, 'utf8').trim();
    }
    catch {
        return '';
    }
}
async function readHciAdapters() {
    try {
        const infos = await (0, hci_info_1.readHciInfos)();
        if (infos.length) {
            return infos.map(i => ({ id: i.devId, address: i.address.toUpperCase() })).sort((a, b) => a.id - b.id);
        }
    }
    catch {
        // fall through
    }
    const out = [];
    const sysPath = '/sys/class/bluetooth';
    try {
        if ((0, node_fs_1.existsSync)(sysPath)) {
            for (const name of (0, node_fs_1.readdirSync)(sysPath)) {
                const m = /^hci(\d+)$/.exec(name);
                if (!m) {
                    continue;
                }
                out.push({
                    id: parseInt(m[1], 10),
                    address: readSysFile(`${sysPath}/${name}/address`).toUpperCase(),
                });
            }
        }
    }
    catch {
        // ignore
    }
    out.sort((a, b) => a.id - b.id);
    return out;
}
// Resolve a configured value (MAC string or numeric index) to the current hciX id.
// Returns -1 if a MAC was given but no controller currently exposes it.
async function resolveHciId(value) {
    if (typeof value === 'string' && MAC_RE.test(value.trim())) {
        const wanted = value.trim().toUpperCase();
        const adapters = await readHciAdapters();
        const match = adapters.find(a => a.address === wanted);
        return match ? match.id : -1;
    }
    const n = parseInt(value, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
}
async function listHciAdapters() {
    const out = [];
    try {
        const infos = await (0, hci_info_1.readHciInfos)();
        for (const info of infos) {
            const parts = [];
            if (info.name) {
                parts.push(info.name);
            }
            if (info.address) {
                parts.push(info.address);
            }
            const hciName = `hci${info.devId}`;
            const label = parts.length ? `${hciName} — ${parts.join(' · ')}` : hciName;
            out.push({ value: info.address || info.devId, label });
        }
    }
    catch {
        // fall through to sysfs probe
    }
    if (out.length) {
        return out;
    }
    const sysPath = '/sys/class/bluetooth';
    try {
        if ((0, node_fs_1.existsSync)(sysPath)) {
            for (const name of (0, node_fs_1.readdirSync)(sysPath)) {
                const m = /^hci(\d+)$/.exec(name);
                if (!m) {
                    continue;
                }
                const id = parseInt(m[1], 10);
                const base = `${sysPath}/${name}`;
                const address = readSysFile(`${base}/address`).toUpperCase();
                const product = readSysFile(`${base}/device/product`);
                const manufacturer = readSysFile(`${base}/device/manufacturer`);
                const friendly = product || manufacturer;
                const parts = [];
                if (friendly) {
                    parts.push(friendly);
                }
                if (address) {
                    parts.push(address);
                }
                const label = parts.length ? `${name} — ${parts.join(' · ')}` : name;
                out.push({ value: address || id, label });
            }
        }
    }
    catch {
        // ignore
    }
    return out;
}
const SENSOR_STATES = [
    { id: 'level_mm', name: 'Liquid level', type: 'number', role: 'value.distance', unit: 'mm' },
    { id: 'level_pct', name: 'Fill level', type: 'number', role: 'value.fill', unit: '%' },
    { id: 'temperature', name: 'Temperature', type: 'number', role: 'value.temperature', unit: '°C' },
    { id: 'battery_v', name: 'Battery voltage', type: 'number', role: 'value.voltage', unit: 'V' },
    { id: 'battery_pct', name: 'Battery level', type: 'number', role: 'value.battery', unit: '%' },
    {
        id: 'quality',
        name: 'Reading quality (0-3)',
        type: 'number',
        role: 'value',
        states: { 0: 'No valid read', 1: 'Poor contact', 2: 'Normal', 3: 'Optimal' },
    },
    { id: 'quality_pct', name: 'Reading quality', type: 'number', role: 'value', unit: '%' },
    { id: 'button', name: 'Sync button pressed', type: 'boolean', role: 'indicator' },
    { id: 'rssi', name: 'Signal strength', type: 'number', role: 'value.rssi', unit: 'dBm' },
    { id: 'accel_x', name: 'Accelerometer X', type: 'number', role: 'value' },
    { id: 'accel_y', name: 'Accelerometer Y', type: 'number', role: 'value' },
    { id: 'model', name: 'Sensor model', type: 'string', role: 'text' },
    { id: 'lastUpdate', name: 'Last update', type: 'number', role: 'date' },
    { id: 'reachable', name: 'Reachable', type: 'boolean', role: 'indicator.reachable' },
    { id: 'unreachable', name: 'Not reachable', type: 'boolean', role: 'indicator.maintenance.unreach' },
];
class MopekaAdapter extends adapter_core_1.Adapter {
    source = null;
    gwClient = null;
    stopping = false;
    staleTimer;
    startedAt = 0;
    deviceManagement = null;
    // lowercased mac → { sensor, lastSeen }
    byMac = new Map();
    constructor(options = {}) {
        super({
            ...options,
            name: 'mopeka',
            unload: cb => this.onUnload(cb),
            message: obj => this.onAdapterMessage(obj),
            stateChange: (id, state) => this.onStateChange(id, state),
            ready: () => this.onReady(),
        });
    }
    enabledSensors() {
        const sensors = Array.isArray(this.config.sensors) ? this.config.sensors : [];
        return sensors.filter(s => s && s.mac && s.enabled !== false);
    }
    async onReady() {
        // the timers of the classes in lib are the ones of the adapter: js-controller clears them on stop
        (0, timers_1.useAdapterTimers)(this);
        // The device manager only reads the configuration and the states, so it works even while
        // the BLE source is not (yet) usable.
        this.deviceManagement = new DeviceManagement_1.MopekaDeviceManagement(this);
        await this.setStateAsync('info.connection', false, true);
        const enabled = this.enabledSensors();
        await this.syncObjects(enabled);
        this.byMac = new Map();
        for (const s of enabled) {
            this.byMac.set(s.mac.toLowerCase(), { sensor: s, lastSeen: 0 });
        }
        // Also without a working BLE source: sensors that were reachable before the start are not any more then
        this.startedAt = Date.now();
        if (enabled.length) {
            this.staleTimer = this.setInterval(() => void this.checkStale(), 60000);
        }
        try {
            this.source = await this.buildSource();
        }
        catch (e) {
            this.log.error(`Cannot initialise BLE source: ${e.message}`);
            await this.setStateAsync('info.connection', false, true);
            return;
        }
        if (!enabled.length) {
            this.log.info('No sensors configured. Use the admin UI to scan and add Mopeka sensors.');
            return;
        }
        try {
            await this.source.start(adv => void this.onAdvertisement(adv));
            if (!this.gwClient) {
                // In gateway mode the client reports the connection itself.
                await this.setStateAsync('info.connection', true, true);
            }
        }
        catch (e) {
            this.log.error(`Failed to start BLE source (${this.source.describe()}): ${e.message}`);
            await this.setStateAsync('info.connection', false, true);
            return;
        }
        this.log.info(`Listening for ${enabled.length} Mopeka sensor(s) via ${this.source.describe()}`);
    }
    // Build the configured source. For gateway mode this also creates the
    // BleGatewayClient that message/stateChange handlers route to.
    async buildSource() {
        const log = {
            info: (m) => this.log.info(m),
            warn: (m) => this.log.warn(m),
            error: (m) => this.log.error(m),
            debug: (m) => this.log.debug(m),
        };
        if (this.config.source === 'gateway') {
            const instance = this.config.gatewayInstance || 'ble-gateway.0';
            // info.connection follows the gateway: false while it is stopped, true once it confirmed our subscription.
            this.gwClient = new ble_gateway_client_1.BleGatewayClient(this, instance, connected => {
                if (!this.stopping) {
                    void this.setStateAsync('info.connection', connected, true);
                }
            });
            return new source_1.GatewaySource(log, this.gwClient, instance);
        }
        // direct
        const hci = await resolveHciId(this.config.hciDevice);
        if (hci < 0) {
            const adapters = await readHciAdapters();
            throw new Error(`Configured controller ${String(this.config.hciDevice)} not present. ` +
                `Available: ${adapters.map(a => `hci${a.id}=${a.address || '?'}`).join(', ') || 'none'}`);
        }
        return new source_1.DirectSource(log, hci, {
            onInUse: inUse => (inUse ? (0, used_resources_1.claimBluetoothController)(this, hci) : (0, used_resources_1.releaseBluetoothController)(this, hci)),
            onConnection: connected => {
                if (!this.stopping) {
                    void this.setStateAsync('info.connection', connected, true);
                }
            },
        });
    }
    onUnload(cb) {
        this.stopping = true;
        // the timers of the cleanup must still fire: the adapter starts no more timers from now on
        (0, timers_1.releaseAdapterTimers)();
        this.deviceManagement = null;
        if (this.staleTimer) {
            this.clearInterval(this.staleTimer);
            this.staleTimer = undefined;
        }
        const finish = () => {
            try {
                cb();
            }
            catch {
                // ignore
            }
        };
        void Promise.allSettled([this.setStateAsync('info.connection', false, true), this.source?.stop()]).then(finish);
    }
    onStateChange(id, state) {
        // In gateway mode the client watches the gateway's alive state to re-subscribe after a restart.
        this.gwClient?.handleStateChange(id, state);
    }
    async onAdvertisement(adv) {
        if (this.stopping) {
            return;
        }
        const entry = this.byMac.get(adv.address.toLowerCase());
        if (!entry) {
            return; // not a configured sensor
        }
        const reading = (0, mopeka_1.decodeMopeka)(adv.manufacturerData);
        if (!reading) {
            return;
        }
        entry.lastSeen = Date.now();
        const sensor = entry.sensor;
        const medium = (0, mopeka_1.isMediumType)(sensor.medium) ? sensor.medium : 'propane';
        const mm = (0, mopeka_1.levelMm)(reading.rawLevel, reading.temperature, medium);
        const pct = (0, mopeka_1.fillPercent)(mm, sensor.tankFullMm);
        const prefix = `${this.getSensorId(sensor)}.`;
        await this.setStateAsync(`${prefix}level_mm`, mm, true);
        if (pct !== null) {
            await this.setStateAsync(`${prefix}level_pct`, pct, true);
        }
        await this.setStateAsync(`${prefix}temperature`, reading.temperature, true);
        await this.setStateAsync(`${prefix}battery_v`, reading.batteryV, true);
        await this.setStateAsync(`${prefix}battery_pct`, reading.batteryPct, true);
        await this.setStateAsync(`${prefix}quality`, reading.quality, true);
        await this.setStateAsync(`${prefix}quality_pct`, reading.qualityPct, true);
        await this.setStateAsync(`${prefix}button`, reading.button, true);
        await this.setStateAsync(`${prefix}rssi`, adv.rssi, true);
        await this.setStateAsync(`${prefix}accel_x`, reading.accelX, true);
        await this.setStateAsync(`${prefix}accel_y`, reading.accelY, true);
        await this.setStateAsync(`${prefix}model`, reading.model, true);
        await this.setStateAsync(`${prefix}lastUpdate`, entry.lastSeen, true);
        await this.setReachable(this.getSensorId(sensor), true);
        this.log.debug(`${sensor.mac}: ${mm}mm ${reading.temperature}°C ${reading.batteryV}V q=${reading.quality}`);
    }
    async checkStale() {
        const now = Date.now();
        for (const entry of this.byMac.values()) {
            if ((0, limits_1.isStale)(entry.lastSeen, this.startedAt, now)) {
                await this.setReachable(this.getSensorId(entry.sensor), false);
            }
        }
    }
    async setReachable(devId, reachable) {
        await this.setStateAsync(`${devId}.reachable`, reachable, true);
        await this.setStateAsync(`${devId}.unreachable`, !reachable, true);
    }
    /** Nothing is received for a sensor that is disabled or no longer configured, so its last status is not true any more. */
    async markNotReceived(devId) {
        for (const [key, value] of Object.entries({ reachable: false, unreachable: true })) {
            // The objects of older versions have no `unreachable`
            if (await this.getObjectAsync(`${devId}.${key}`)) {
                await this.setStateChangedAsync(`${devId}.${key}`, value, true);
            }
        }
    }
    getSensorId(sensor) {
        return (0, sensor_id_1.getSensorId)(sensor);
    }
    /** Object ID of a sensor device relative to the instance, e.g. `sensors.Gas_left` (device manager) */
    getDeviceId(sensor) {
        return (0, sensor_id_1.getSensorId)(sensor);
    }
    /**
     * Run a discovery scan via the configured source.
     *
     * @param durationMs how long to scan (1 to 60 s); the configured scan duration if not given
     * @returns the Mopeka sensors seen, strongest signal first
     */
    async scanSensors(durationMs) {
        const ms = (0, limits_1.scanDuration)(durationMs, this.config.scanDurationMs);
        if (!this.source) {
            this.source = await this.buildSource();
        }
        this.log.info(`Scanning for Mopeka sensors via ${this.source.describe()} for ${ms} ms...`);
        const found = await this.source.scan(ms);
        this.log.info(`Scan finished: ${found.length} Mopeka sensor(s) found`);
        return found;
    }
    /**
     * Change the list of configured sensors (device manager).
     *
     * The in-memory configuration is updated at once, so the device manager shows the change on its
     * next refresh. The instance object is written a moment later: that restarts the adapter, and the
     * answer to the GUI must leave before.
     *
     * @param mutate receives a copy of the current list and returns the new one
     */
    async updateSensors(mutate) {
        const current = Array.isArray(this.config.sensors) ? this.config.sensors : [];
        const sensors = mutate(current.map(s => ({ ...s })));
        this.config.sensors = sensors;
        const objId = `system.adapter.${this.namespace}`;
        const obj = await this.getForeignObjectAsync(objId);
        if (!obj) {
            throw new Error(`Instance object ${objId} not found`);
        }
        obj.native.sensors = sensors;
        this.setTimeout(() => {
            this.setForeignObject(objId, obj, err => err && this.log.error(`Cannot save configuration: ${err}`));
        }, 500);
    }
    async syncObjects(sensors) {
        // A folder, because the sensors below it are devices and a device must not be inside a channel.
        // Up to 0.0.8 it was a channel: an existing one is converted.
        const folder = await this.getObjectAsync('sensors');
        if (folder?.type !== 'folder') {
            await this.setObjectAsync('sensors', {
                type: 'folder',
                common: { name: 'Mopeka sensors' },
                native: {},
            });
        }
        const wanted = new Set();
        for (const sensor of sensors) {
            const devId = this.getSensorId(sensor);
            wanted.add(devId);
            await this.setObjectAsync(devId, {
                type: 'device',
                common: { name: sensor.name || sensor.mac },
                native: { mac: sensor.mac },
            });
            for (const s of SENSOR_STATES) {
                const common = {
                    name: s.name,
                    type: s.type,
                    role: s.role,
                    read: true,
                    write: false,
                };
                if (s.type === 'number' && s.unit) {
                    common.unit = s.unit;
                }
                if (s.states) {
                    common.states = s.states;
                }
                await this.setObjectNotExistsAsync(`${devId}.${s.id}`, {
                    type: 'state',
                    common,
                    native: { mac: sensor.mac },
                });
            }
            // The fill level is only written with a tank height: after the height was removed, the last one is wrong
            if ((0, mopeka_1.fillPercent)(0, sensor.tankFullMm) === null) {
                const pct = await this.getStateAsync(`${devId}.level_pct`);
                if (typeof pct?.val === 'number') {
                    await this.setStateAsync(`${devId}.level_pct`, null, true);
                }
            }
        }
        // Remove sensor devices that are no longer configured. Disabled sensors keep their objects, and with them
        // the history settings of the user.
        const configured = new Set((Array.isArray(this.config.sensors) ? this.config.sensors : [])
            .filter(s => s?.mac)
            .map(s => this.getSensorId(s)));
        try {
            const existing = await this.getDevicesAsync();
            for (const dev of existing) {
                const idParts = dev._id.split('.');
                if (idParts.length < 4 || idParts[2] !== 'sensors') {
                    continue;
                }
                const relId = idParts.slice(2).join('.');
                if (!wanted.has(relId) && (configured.has(relId) || !(await (0, object_cleanup_1.removeDeviceObjects)(this, relId)))) {
                    await this.markNotReceived(relId);
                }
            }
        }
        catch (e) {
            this.log.debug(`syncObjects cleanup: ${e.message}`);
        }
    }
    async onAdapterMessage(obj) {
        // `dm:*` commands are answered by the device manager, which listens on its own
        if (!obj?.command || obj.command.startsWith('dm:')) {
            return;
        }
        // In gateway mode, forward inbound BLE packets to the client first.
        if (this.gwClient?.handleMessage(obj)) {
            return;
        }
        switch (obj.command) {
            case 'scan':
                await this.handleScan(obj);
                break;
            case 'listHciAdapters': {
                let adapters = await listHciAdapters();
                if (!adapters.length) {
                    adapters = [
                        { value: 0, label: 'hci0' },
                        { value: 1, label: 'hci1' },
                    ];
                }
                // controllers other instances announced (js-controller 8) stay visible, but are marked
                const users = await (0, used_resources_1.bluetoothControllerUsers)(this);
                adapters = adapters.map(a => ({ ...a, label: `${a.label}${(0, used_resources_1.usedBySuffix)(users, a.label)}` }));
                if (obj.callback) {
                    this.sendTo(obj.from, obj.command, adapters, obj.callback);
                }
                break;
            }
        }
    }
    async handleScan(obj) {
        const reply = (payload) => {
            if (obj.callback) {
                this.sendTo(obj.from, obj.command, payload, obj.callback);
            }
        };
        const msg = obj.message || {};
        try {
            const found = await this.scanSensors(msg.duration);
            // The table as it is in the dialog, with changes that are not saved yet
            const sensors = Array.isArray(msg.sensors)
                ? msg.sensors
                : Array.isArray(this.config.sensors)
                    ? [...this.config.sensors]
                    : [];
            for (const dev of found) {
                if (!sensors.some(s => s?.mac?.toLowerCase() === dev.address.toLowerCase())) {
                    sensors.push({
                        name: dev.model ? `${dev.model} ${dev.address.slice(-5)}` : dev.address,
                        mac: dev.address,
                        enabled: true,
                        medium: 'propane',
                    });
                }
            }
            reply({ native: { sensors } });
        }
        catch (e) {
            reply({ error: e.message });
        }
    }
}
if (require.main !== module) {
    module.exports = (options) => new MopekaAdapter(options);
}
else {
    (() => new MopekaAdapter())();
}
//# sourceMappingURL=main.js.map