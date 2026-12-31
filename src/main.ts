import { Adapter, type AdapterOptions } from '@iobroker/adapter-core';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { MopekaAdapterConfig, SensorEntry } from './types';
import { readHciInfos } from './lib/hci-info';
import { decodeMopeka, fillPercent, isMediumType, levelMm } from './lib/mopeka';
import { type BleSource, DirectSource, GatewaySource, type MopekaAdvertisement, type ScanDevice } from './lib/source';
import { BleGatewayClient } from './lib/ble-gateway-client';
import { getSensorId } from './lib/sensor-id';
import { MopekaDeviceManagement } from './lib/DeviceManagement';
import { isStale, scanDuration } from './lib/limits';
import { removeDeviceObjects } from './lib/object-cleanup';
import {
    bluetoothControllerUsers,
    claimBluetoothController,
    releaseBluetoothController,
    usedBySuffix,
} from './lib/used-resources';
import { releaseAdapterTimers, useAdapterTimers } from './lib/timers';

interface HciAdapterInfo {
    value: number | string;
    label: string;
}

interface HciAdapterEntry {
    id: number;
    address: string;
}

const MAC_RE = /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/i;

function readSysFile(path: string): string {
    try {
        return readFileSync(path, 'utf8').trim();
    } catch {
        return '';
    }
}

async function readHciAdapters(): Promise<HciAdapterEntry[]> {
    try {
        const infos = await readHciInfos();
        if (infos.length) {
            return infos.map(i => ({ id: i.devId, address: i.address.toUpperCase() })).sort((a, b) => a.id - b.id);
        }
    } catch {
        // fall through
    }
    const out: HciAdapterEntry[] = [];
    const sysPath = '/sys/class/bluetooth';
    try {
        if (existsSync(sysPath)) {
            for (const name of readdirSync(sysPath)) {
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
    } catch {
        // ignore
    }
    out.sort((a, b) => a.id - b.id);
    return out;
}

// Resolve a configured value (MAC string or numeric index) to the current hciX id.
// Returns -1 if a MAC was given but no controller currently exposes it.
async function resolveHciId(value: number | string | undefined): Promise<number> {
    if (typeof value === 'string' && MAC_RE.test(value.trim())) {
        const wanted = value.trim().toUpperCase();
        const adapters = await readHciAdapters();
        const match = adapters.find(a => a.address === wanted);
        return match ? match.id : -1;
    }
    const n = parseInt(value as string, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
}

async function listHciAdapters(): Promise<HciAdapterInfo[]> {
    const out: HciAdapterInfo[] = [];
    try {
        const infos = await readHciInfos();
        for (const info of infos) {
            const parts: string[] = [];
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
    } catch {
        // fall through to sysfs probe
    }
    if (out.length) {
        return out;
    }
    const sysPath = '/sys/class/bluetooth';
    try {
        if (existsSync(sysPath)) {
            for (const name of readdirSync(sysPath)) {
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
                const parts: string[] = [];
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
    } catch {
        // ignore
    }
    return out;
}

interface StateDef {
    id: string;
    name: string;
    type: 'number' | 'string' | 'boolean';
    role: string;
    unit?: string;
    states?: Record<string, string>;
}

const SENSOR_STATES: StateDef[] = [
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

class MopekaAdapter extends Adapter {
    declare public config: MopekaAdapterConfig;

    private source: BleSource | null = null;
    private gwClient: BleGatewayClient | null = null;
    private stopping = false;
    private staleTimer: ioBroker.Interval | undefined;
    private startedAt = 0;
    private deviceManagement: MopekaDeviceManagement | null = null;
    // lowercased mac → { sensor, lastSeen }
    private byMac: Map<string, { sensor: SensorEntry; lastSeen: number }> = new Map();

    public constructor(options: Partial<AdapterOptions> = {}) {
        super({
            ...options,
            name: 'mopeka',
            unload: cb => this.onUnload(cb),
            message: obj => this.onAdapterMessage(obj),
            stateChange: (id, state) => this.onStateChange(id, state),
            ready: () => this.onReady(),
        });
    }

    private enabledSensors(): SensorEntry[] {
        const sensors = Array.isArray(this.config.sensors) ? this.config.sensors : [];
        return sensors.filter(s => s && s.mac && s.enabled !== false);
    }

    private async onReady(): Promise<void> {
        // the timers of the classes in lib are the ones of the adapter: js-controller clears them on stop
        useAdapterTimers(this);
        // The device manager only reads the configuration and the states, so it works even while
        // the BLE source is not (yet) usable.
        this.deviceManagement = new MopekaDeviceManagement(this);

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
        } catch (e) {
            this.log.error(`Cannot initialise BLE source: ${(e as Error).message}`);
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
        } catch (e) {
            this.log.error(`Failed to start BLE source (${this.source.describe()}): ${(e as Error).message}`);
            await this.setStateAsync('info.connection', false, true);
            return;
        }

        this.log.info(`Listening for ${enabled.length} Mopeka sensor(s) via ${this.source.describe()}`);
    }

    // Build the configured source. For gateway mode this also creates the
    // BleGatewayClient that message/stateChange handlers route to.
    private async buildSource(): Promise<BleSource> {
        const log = {
            info: (m: string) => this.log.info(m),
            warn: (m: string) => this.log.warn(m),
            error: (m: string) => this.log.error(m),
            debug: (m: string) => this.log.debug(m),
        };
        if (this.config.source === 'gateway') {
            const instance = this.config.gatewayInstance || 'ble-gateway.0';
            // info.connection follows the gateway: false while it is stopped, true once it confirmed our subscription.
            this.gwClient = new BleGatewayClient(this, instance, connected => {
                if (!this.stopping) {
                    void this.setStateAsync('info.connection', connected, true);
                }
            });
            return new GatewaySource(log, this.gwClient, instance);
        }
        // direct
        const hci = await resolveHciId(this.config.hciDevice);
        if (hci < 0) {
            const adapters = await readHciAdapters();
            throw new Error(
                `Configured controller ${String(this.config.hciDevice)} not present. ` +
                    `Available: ${adapters.map(a => `hci${a.id}=${a.address || '?'}`).join(', ') || 'none'}`,
            );
        }
        return new DirectSource(log, hci, {
            onInUse: inUse => (inUse ? claimBluetoothController(this, hci) : releaseBluetoothController(this, hci)),
            onConnection: connected => {
                if (!this.stopping) {
                    void this.setStateAsync('info.connection', connected, true);
                }
            },
        });
    }

    private onUnload(cb: () => void): void {
        this.stopping = true;
        // the timers of the cleanup must still fire: the adapter starts no more timers from now on
        releaseAdapterTimers();
        this.deviceManagement = null;
        if (this.staleTimer) {
            this.clearInterval(this.staleTimer);
            this.staleTimer = undefined;
        }
        const finish = (): void => {
            try {
                cb();
            } catch {
                // ignore
            }
        };
        void Promise.allSettled([this.setStateAsync('info.connection', false, true), this.source?.stop()]).then(finish);
    }

    private onStateChange(id: string, state: ioBroker.State | null | undefined): void {
        // In gateway mode the client watches the gateway's alive state to re-subscribe after a restart.
        this.gwClient?.handleStateChange(id, state);
    }

    private async onAdvertisement(adv: MopekaAdvertisement): Promise<void> {
        if (this.stopping) {
            return;
        }
        const entry = this.byMac.get(adv.address.toLowerCase());
        if (!entry) {
            return; // not a configured sensor
        }
        const reading = decodeMopeka(adv.manufacturerData);
        if (!reading) {
            return;
        }
        entry.lastSeen = Date.now();
        const sensor = entry.sensor;
        const medium = isMediumType(sensor.medium) ? sensor.medium : 'propane';
        const mm = levelMm(reading.rawLevel, reading.temperature, medium);
        const pct = fillPercent(mm, sensor.tankFullMm);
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

    private async checkStale(): Promise<void> {
        const now = Date.now();
        for (const entry of this.byMac.values()) {
            if (isStale(entry.lastSeen, this.startedAt, now)) {
                await this.setReachable(this.getSensorId(entry.sensor), false);
            }
        }
    }

    private async setReachable(devId: string, reachable: boolean): Promise<void> {
        await this.setStateAsync(`${devId}.reachable`, reachable, true);
        await this.setStateAsync(`${devId}.unreachable`, !reachable, true);
    }

    /** Nothing is received for a sensor that is disabled or no longer configured, so its last status is not true any more. */
    private async markNotReceived(devId: string): Promise<void> {
        for (const [key, value] of Object.entries({ reachable: false, unreachable: true })) {
            // The objects of older versions have no `unreachable`
            if (await this.getObjectAsync(`${devId}.${key}`)) {
                await this.setStateChangedAsync(`${devId}.${key}`, value, true);
            }
        }
    }

    private getSensorId(sensor: SensorEntry): string {
        return getSensorId(sensor);
    }

    /** Object ID of a sensor device relative to the instance, e.g. `sensors.Gas_left` (device manager) */
    public getDeviceId(sensor: SensorEntry): string {
        return getSensorId(sensor);
    }

    /**
     * Run a discovery scan via the configured source.
     *
     * @param durationMs how long to scan (1 to 60 s); the configured scan duration if not given
     * @returns the Mopeka sensors seen, strongest signal first
     */
    public async scanSensors(durationMs?: unknown): Promise<ScanDevice[]> {
        const ms = scanDuration(durationMs, this.config.scanDurationMs);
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
    public async updateSensors(mutate: (sensors: SensorEntry[]) => SensorEntry[]): Promise<void> {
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

    private async syncObjects(sensors: SensorEntry[]): Promise<void> {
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

        const wanted = new Set<string>();
        for (const sensor of sensors) {
            const devId = this.getSensorId(sensor);
            wanted.add(devId);
            await this.setObjectAsync(devId, {
                type: 'device',
                common: { name: sensor.name || sensor.mac },
                native: { mac: sensor.mac },
            });
            for (const s of SENSOR_STATES) {
                const common: ioBroker.StateCommon = {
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
            if (fillPercent(0, sensor.tankFullMm) === null) {
                const pct = await this.getStateAsync(`${devId}.level_pct`);
                if (typeof pct?.val === 'number') {
                    await this.setStateAsync(`${devId}.level_pct`, null, true);
                }
            }
        }

        // Remove sensor devices that are no longer configured. Disabled sensors keep their objects, and with them
        // the history settings of the user.
        const configured = new Set(
            (Array.isArray(this.config.sensors) ? this.config.sensors : [])
                .filter(s => s?.mac)
                .map(s => this.getSensorId(s)),
        );
        try {
            const existing = await this.getDevicesAsync();
            for (const dev of existing) {
                const idParts = dev._id.split('.');
                if (idParts.length < 4 || idParts[2] !== 'sensors') {
                    continue;
                }
                const relId = idParts.slice(2).join('.');
                if (!wanted.has(relId) && (configured.has(relId) || !(await removeDeviceObjects(this, relId)))) {
                    await this.markNotReceived(relId);
                }
            }
        } catch (e) {
            this.log.debug(`syncObjects cleanup: ${(e as Error).message}`);
        }
    }

    private async onAdapterMessage(obj: ioBroker.Message): Promise<void> {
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
                const users = await bluetoothControllerUsers(this);
                adapters = adapters.map(a => ({ ...a, label: `${a.label}${usedBySuffix(users, a.label)}` }));
                if (obj.callback) {
                    this.sendTo(obj.from, obj.command, adapters, obj.callback);
                }
                break;
            }
        }
    }

    private async handleScan(obj: ioBroker.Message): Promise<void> {
        const reply = (payload: unknown): void => {
            if (obj.callback) {
                this.sendTo(obj.from, obj.command, payload, obj.callback);
            }
        };
        const msg = (obj.message as { duration?: unknown; sensors?: SensorEntry[] }) || {};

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
        } catch (e) {
            reply({ error: (e as Error).message });
        }
    }
}

if (require.main !== module) {
    module.exports = (options: Partial<AdapterOptions> | undefined) => new MopekaAdapter(options);
} else {
    (() => new MopekaAdapter())();
}
