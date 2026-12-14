# AULA SC680 WebHID Control

**Browser-based control app for AULA SC680 mouse** - No drivers, no Wine, just WebHID in Chrome/Brave.

![Mouse Control Interface](screenshots/control-panel.png)
![DPI & Lighting Settings](screenshots/dpi-settings.png)
![Button Remapping](screenshots/button-mapping.png)

## 🎯 Overview

A reverse-engineered WebHID application that provides full control over the AULA SC680 mouse from any modern browser. All settings that were previously only available in AULA's Windows `Mouse.exe` are now accessible via a web interface.

**Works on:** Linux, macOS, Windows (Chrome/Brave with WebHID support)
**Mouse:** AULA SC680 (VID: 0x1d57, PIDs: 0xfa60 wireless, 0xfa81 wired)
**Dependency:** udev rules `/etc/udev/rules.d/70-aula-sc680.rules`

## 📸 Screenshots

| Screenshot | Description |
|-----------|-------------|
| `screenshots/control-panel.png` | Main dashboard showing all adjustable parameters: DPI stages, polling rate, lighting controls, and profile selector |
| `screenshots/dpi-settings.png` | DPI configuration interface with 8 stages, color picker, and on/off toggles per stage |
| `screenshots/button-mapping.png` | Button remapping grid showing 18 slots with function assignments, modifiers, and key combos |

> **Note:** Screenshots directory added to repository. Add actual screenshots via: `mkdir -p screenshots && cp /path/to/screenshot.png screenshots/`

## 🔧 Features

### DPI & Sensor
- **8 DPI stages** with independent color configuration
- LOD (Lift-Off Distance) control
- Ripple control and angle snapping
- Motion sync enable/disable
- Active stage selection

### Lighting & RGB
- 7 lighting modes: Off, Static, Breathing, Neon, Color breathing, Static DPI, Breathing DPI
- Per-stage RGB color customization
- Global brightness control (1-8)
- Mode-specific brightness handling

### Button Remapping
- **18 configurable slots** for all mouse buttons
- Function types: Left click, Right click, Middle click, Key combos, Macros, Media keys, Browser actions
- Modifier support: Ctrl, Shift, Alt, Win
- HID usage IDs for gaming keys

### Macro System
- **3 play modes**: Fixed repeats, Repeat until key pressed, Repeat while held
- Delay control between macro steps (50ms resolution, max 50 steps)
- Press/release cycle encoding
- HID usage IDs for key simulation

### Polling Rate
- Selectable rates: 125Hz, 250Hz, 500Hz, 1000Hz
- Optimized for 1K receiver and USB cable

### Sleep & Power
- Sleep timer (0.5 - 10 minutes in 0.5 increments)
- Battery status monitoring (1=wireless, 2=full, 3=charging)
- Power mode configuration

## 📡 Reverse-Engineered Protocol

The application communicates with the mouse via **WebHID API** using feature reports on interface 2. Protocol reverse-engineered from AULA's Windows `Mouse.exe` and `hiddriver_1.dll`/`hiddriver_2.dll` (SC680 8K driver package).

### Report Descriptions

| Report ID | Size | Description |
|-----------|------|-------------|
| `0x04` | 52 bytes | **DPI & Sensor**: Active stage, ripple, angle snap, motion sync, 8× DPI ranges, RGB per stage |
| `0x05` | 13 bytes | **Light & Power**: Mode<<4, sleep<<4\|bright, RGB, sleep-wake, debounce ms |
| `0x06` | 9 bytes | **Polling**: Rate codes (125=0x20, 250=0x10, 500=0x08, 1000=0x04) |
| `0x08` | 59 bytes | **Buttons**: 18 slots × (function, modifier, key) with checksum |
| `0x09` | 64 bytes (2×32) | **Macros**: 3 pieces of logical 111 bytes each, sent as 09 40 slot n + 60 bytes |
| `0x0C` | 6 bytes | **Reset**: Factory reset sequence `0C 0A 01 FE 01 FE` |

### Checksum Algorithm
- 16-bit big-endian sum of bytes 3 through n
- Applied to each report independently
- Example: Report 04 checksum = sum(bytes[3..49]) big-endian 16-bit

### Communication Details
- **Acknowledgements** arrive 1-2 seconds late
- App waits for matching report ID ack, resends every 500ms (up to 10 times)
- Any ack accepted by AULA's app (potential credit mismatch)
- Battery report sent every ~4s while mouse awake (over receiver)

### Byte Layout References

**Report 04 - DPI & Sensor:**
```
[04 38 01] LOD, ripple, stage mask, angle snap, motion sync,
       8× (DPI/50−1) low, 8× high, active stage+1, 8× RGB, 01, sum(3..49)
```

**Report 05 - Light & Power:**
```
[05 0F 01] mode<<4, (sleep&0xf0)|(9-speed), (sleep<<4)|bright, R, G, B, 01 (move-wake), debounce ms, sum(3..10)
```

**Report 06 - Polling:**
```
[06 09 01] rate codes: 125→0x20, 250→0x10, 500→0x08, 1000→0x04
```

**Report 08 - Buttons:**
```
[08 3B 01] 18 slots × (function, modifier, key), sum(3..56)
```

**Report 09 - Macros:**
```
[09 6F slot+1 mode 0 0 0] loops count, 2-byte steps, sum(3..108);
sent as 09 40 slot n + 60 bytes (3rd piece 09 0C over receiver)
```

**Report 0C - Reset:**
```
[0C 0A 01 FE 01 FE]
```

### DPI Calculation
- Formula: `8× (DPI/50 - 1)` for low and high bytes
- Default stages: [400, 800, 1600, 3200, 6400, 26000, 0, 0]
- Stage activation: bitmask, active stage+1 encoding

### Macro Encoding
- Byte 1: `round(delay/10) OR 01 (press) / 81 (release)`
- Byte 2: HID usage, or F1-F5 for left/right/middle/back/forward
- Delays > 1270ms add step `[delay/200, 03]` (max 10 steps)
- Max 50 steps (100 bytes including header)

### Button Slot Layout
```
Slot 0: Left button
Slot 1: Right button
Slot 2: Wheel click
Slot 3: DPI button
Slot 6: Side button (front)
Slot 7: Side button (back)
Slots 4,5,8-17: Remappable
```

Default layout: [1, 2, 3, 6, 0, 0, 4, 5, 0, 0, 0, 0, 0, 0, 0, 0, 11, 12]
(Left, Right, Wheel, DPI, Side front, Side back, Media prev, Media next, ...)

## 🚀 Quick Start

```bash
# 1. Install udev rules (Linux)
sudo cp /path/to/70-aula-sc680.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules
sudo udevadm trigger

# 2. Install dependencies
npm install

# 3. Start the server
./serve.sh

# 4. Open in Chrome/Brave
# http://localhost:5680/ (or opens automatically in Brave app mode)
```

```sh
./serve.sh  # serves on http://localhost:5680/ and opens it in Brave/Chrome app mode
```

## 🛠️ Development

```bash
# Run protocol tests (byte-exact against Windows driver)
node --test test/

# Build/Dev
# Edit JS files, changes hot-reload via WebHID
```

## 📁 Project Structure

```
aula-sc680/
├── index.html        # Main HTML page
├── serve.sh          # Development server launcher
├── css/
│   └── app.css       # Styling
├── js/
│   ├── app.js        # Main application logic
│   ├── device.js     # WebHID device communication
│   ├── protocol.js   # Reverse-engineered HID protocol
│   ├── keys.js       # Key mappings and type table
│   └── store.js      # State management
├── test/
│   └── protocol.test.mjs  # Protocol verification tests
└── screenshots/      # Screenshots (add your own)
    ├── control-panel.png
    ├── dpi-settings.png
    └── button-mapping.png
```

## 🤝 Credits

- Protocol reverse-engineered from AULA's Windows driver files
- WebHID API implementation for browser-based HID access
- Community testing against actual SC680 mouse hardware

## 📄 License

MIT - See LICENSE file for details.

---

*Control your AULA SC680 mouse entirely from the browser - no Windows required.*
