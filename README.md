# AULA SC680 Control (web app)

A browser settings app for the AULA SC680 mouse. It uses WebHID, so it talks to the mouse straight from Chrome or Brave, with no driver and no Wine.
It does everything AULA's Windows app does: 8 DPI stages with colours, polling rate, lift-off distance, ripple control, angle snapping, motion sync, button remapping (actions, media keys, shortcuts, custom key combos), macros (record, edit, 3 play modes), lighting, sleep timer, key response time, profiles and factory reset.

```sh
./serve.sh            # serves on http://localhost:5680/ and opens it in Brave/Chrome app mode
node --test test/     # protocol tests (byte-exact against the Windows driver)
```

Linux needs `/etc/udev/rules.d/70-aula-sc680.rules` (uaccess on the `1d57` hidraw nodes) so the browser can open the mouse.
WebHID only works on secure pages; `localhost` counts.

Supported links: the 1K 2.4 GHz receiver (`1d57:fa60`) and the USB cable (`1d57:fa81`).
AULA's 4K/8K receivers (`fa66`, `fa65`) use a different transport and are not supported.

## Protocol

Reverse-engineered from AULA's `Mouse.exe` and `hiddriver_1.dll`/`hiddriver_2.dll` (SC680 8K driver package), then checked on the mouse.
Settings are HID **feature reports** on interface 2. Checksums are the 16-bit sum of bytes 3…n, big-endian.

| Report | Bytes | Layout |
|---|---|---|
| `04` DPI & sensor | 52 | `04 38 01`, LOD, ripple, stage mask, angle snap, motion sync, 8× (DPI/50−1) low, 8× high, active stage+1, 8× RGB, `01`, sum(3..49) |
| `05` light & power | 13 | `05 0f 01`, mode<<4, (sleep&0xf0)\|(9−speed), (sleep<<4)\|bright, R, G, B, `01` (move-wake), debounce ms, sum(3..10) |
| `06` polling | 9 | `06 09 01 v ~v`: 125 `20`, 250 `10`, 500 `08`, 1000 `04` |
| `08` buttons | 59 | `08 3b 01`, 18 slots × (function, modifier, key), sum(3..56) |
| `09` macro | 3×64 / 2×64 | logical 111 bytes: `09 6f slot+1 mode 0 0 0 loops count`, 2-byte steps, sum(3..108); sent as `09 40 slot n` + 60 bytes (3rd piece `09 0c` over the receiver) |
| `0c` reset | 6 | `0c 0a 01 fe 01 fe` |

- **Sleep** is in half minutes (1–20 = 0.5–10 min). **Speed** is the Windows slider value 4–8. **Brightness** (1–8) only counts in Static and Static DPI; other modes send 8.
- **Button slots:** 0 left, 1 right, 2 wheel, 3 DPI, 6 side front, 7 side back, 16/17 wheel up/down. The type→bytes table is copied from `Mouse.exe` (`js/protocol.js`, `TYPE_TABLE`). Key combos are function 17 with modifier bits (1 Ctrl, 2 Shift, 4 Alt, 8 Win) and a HID usage; macros are function 18 with key = slot+1.
- **Macro steps:** byte 1 = round(delay/10) OR `01` (press) / `81` (release); byte 2 = HID usage, or `f1`–`f5` for left/right/middle/back/forward. Delays over 1270 ms add a step `[delay/200, 03]` (at most 10). 50 steps max.
- **Status (input report 3):** `10 10 n` DPI stage, `10 20 v` polling, `10 40 mode pct` battery (1 wireless, 2 full, 3 charging), `10 50 status id` acknowledgement, `10 70 m<<4` light mode. Over the receiver the mouse sends a battery report about every 4 s while awake.
- **Acknowledgements arrive 1–2 s late and name the report they answer.** AULA's app accepts any ack, which can credit the wrong report; this app waits for the ack with the matching report ID and resends every 500 ms (up to 10 times) until it arrives.
