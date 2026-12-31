<img src="admin/mopeka.png" width="100" />

# ioBroker.mopeka

Reads **Mopeka** BLE tank-level sensors (Pro Check, Pro Plus, Pro Check H2O, TD40/TD200, Universal …) into ioBroker.
Mopeka sensors broadcast their readings passively in the BLE advertisement, so no connection is needed.

You can find the more information about sensors here: https://mopeka.com/consumer-solutions/

## BLE source — direct or via ble-gateway

The adapter can obtain the advertisements two ways, selectable on the **Main settings** tab:

- **Direct** — the adapter opens its own Bluetooth (HCI) controller, chosen by MAC address.
- **Via ble-gateway** — the adapter subscribes to the central [`ble-gateway`](https://github.com/ioBroker/ioBroker.ble-gateway) adapter, which owns the controller and shares advertisements. Pick the gateway instance from the dropdown. Use this when several BLE adapters must share one controller.

## Configuration & scan

1. **Main settings**: choose the source and either the Bluetooth controller (direct) or the gateway instance, plus the scan duration. **Save**.
2. **Sensors** tab: press **Scan for Mopeka sensors**. Nearby Mopeka sensors are detected and added to the table (saved into the configuration). For each sensor set:
   - **Medium** — Propane/LPG, Air/fuel/oil, or Water (used for temperature compensation of the level).
   - **Tank height (mm)** — optional; when set, a fill percentage (`level_pct`) is computed.

## Device manager

The tab **Device manager** of the instance configuration lists the sensors: one card per sensor with the gas bottle, connection, battery, signal strength, fill level, temperature and reading quality. From there you can

- **scan** for new sensors and add them with name and medium,
- **edit** name, medium, tank height and whether a sensor is enabled,
- **delete** a sensor.

Every change is saved in the instance configuration; the adapter restarts afterwards. **More** shows all values of a sensor.

## States

Per sensor, under `mopeka.<instance>.sensors.<name|mac>`:

| State                 | Type    | Unit | Description                                    |
|-----------------------|---------|------|------------------------------------------------|
| `level_mm`            | number  | mm   | Liquid column height (temperature-compensated) |
| `level_pct`           | number  | %    | Fill level (only if tank height set)           |
| `temperature`         | number  | °C   | Sensor temperature                             |
| `battery_v`           | number  | V    | Battery voltage                                |
| `battery_pct`         | number  | %    | Battery level                                  |
| `quality`             | number  |      | Reading quality 0–3                            |
| `quality_pct`         | number  | %    | Reading quality as percent                     |
| `button`              | boolean |      | Sync button pressed                            |
| `rssi`                | number  | dBm  | Signal strength                                |
| `accel_x` / `accel_y` | number  |      | Accelerometer raw values                       |
| `model`               | string  |      | Detected sensor model                          |
| `lastUpdate`          | number  |      | Timestamp of last advertisement                |
| `reachable`           | boolean |      | False after 5 min without a packet             |
| `unreachable`         | boolean |      | The opposite of `reachable`                    |

A sensor that is disabled in the settings keeps its states. If a sensor is deleted or renamed, the states of the old name are deleted, unless one of them has custom settings (e.g. of a history adapter): then a warning is logged and all of them stay.

`info.connection` is true while the BLE source is active. In direct mode it is false while the Bluetooth controller is gone. In gateway mode it is true once the gateway confirmed the subscription and false while the gateway is stopped.

## Gas bottle widget

The adapter brings the web component `<iob-mopeka-tank>` (`admin/webcomponents/mopeka-tank.json`, listed in `common.webComponents`): each sensor as a gas bottle with its fill level, temperature, battery and reading quality. vis-2, devices and Aura offer it in their widget palettes without any further setup; the tab **Overview** of the instance configuration shows all saved sensors with it. The adapter needs admin 8.3.10 or newer for this.

Settings of the widget:

- **Sensor** — one sensor device below `mopeka.X.sensors`. Empty: all configured sensors of the **Instance**.
- **Show name**, **Show temperature, battery and quality**.
- **Warning below (%)** — the liquid turns yellow below this fill level and red below half of it (default 20 %).

Without a tank height the bottle shows the level in mm. The sources are in `src-webcomponents/` (plain TypeScript, no framework); `npm run build:webcomponents` builds them into `admin/webcomponents/`, which is committed.

## Requirements

- For **direct** mode: Linux with BlueZ (`apt install bluez libbluetooth-dev`) and access to the HCI socket (typically root or `setcap`).
- For **gateway** mode: a running `ble-gateway` instance; this adapter then needs no local BLE access.
- Node.js ≥ 22.19.0.

## Changelog
<!--
   Placeholder for the next version (at the beginning of the line):
   ### **WORK IN PROGRESS**
-->
### **WORK IN PROGRESS**
* (@GermanBluefox) Added the state `unreachable` (role `indicator.maintenance.unreach`), `reachable` stays
* (@GermanBluefox) A sensor that is not received after the start becomes unreachable after 5 minutes; before, `reachable` stayed true
* (@GermanBluefox) Disabled sensors keep their objects, and objects of deleted or renamed sensors stay if one of their states has custom settings, e.g. of a history adapter
* (@GermanBluefox) The duration of the scan is limited to 1 to 60 s in the code too
* (@GermanBluefox) The Bluetooth controller is registered as used only while it scans, and freed after a scan without configured sensors
* (@GermanBluefox) `info.connection` is false while the own Bluetooth controller is gone and after the instance stopped; the sensors are read again when the controller is back
* (@GermanBluefox) The scan in the settings keeps changes of the table that are not saved yet
* (@GermanBluefox) `level_pct` is set to `null` when the tank height is removed
* (@GermanBluefox) Corrected the README: the direct mode needs Linux, on macOS only ble-gateway can be used

### 0.0.9 (2026-12-13)
* (@GermanBluefox) `sensors` is a folder instead of a channel, because the sensors in it are devices (E2003 of the object check); an existing channel is converted on start

### 0.0.8 (2026-12-12)
* (@GermanBluefox) All timers are the ones of the adapter (js-controller clears them on stop); the ble-gateway client is the current one of ble-gateway
* (@GermanBluefox) The integration tests use @iobroker/testing, so they run in the CI again
* (@GermanBluefox) The Bluetooth controller is passed to noble only in its options, without the environment variable NOBLE_HCI_DEVICE_ID

### 0.0.7 (2026-11-28)
* (@GermanBluefox) The Bluetooth controller is registered as used with js-controller 8, so other adapters (e.g. bluetooth-player) leave it alone. Controllers that other instances use are marked in the list and give a warning

### 0.0.6 (2026-11-24)
* (@GermanBluefox) Updated packages

### 0.0.3 (2026-11-23)
* (@GermanBluefox) The adapter is published to npm via trusted publishing

Older changes: [CHANGELOG_OLD.md](CHANGELOG_OLD.md)

## License

MIT License

Copyright (c) 2026 bluefox <dogafox@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
