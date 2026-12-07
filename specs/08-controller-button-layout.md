# 08 — Controller Button Layout Detection (AYN Thor & Handhelds)

> How the AYN Thor's "Controller style" Quick Setting works under the hood, why
> root (`PServiceBridge`) is not required to detect it, and how tShop detects
> and renders accurate face-button glyphs live across built-in and external
> controllers.

This specification builds on [04-oppo-research-lessons.md](04-oppo-research-lessons.md)
and [97-ayn-root-research.md](97-ayn-root-research.md), and addresses a real
mismatch in tShop's current `PadGlyph` / `PadButtonLayout` layer.

---

## Executive summary

The AYN Thor ships with **Nintendo-printed physical face buttons** (East = `A`,
South = `B`, North = `X`, West = `Y`) and a Quick Settings tile (**Controller
style**) that toggles the built-in gamepad between **Xbox Style**, **Odin /
Standard (Nintendo) Style**, and **Disconnect**.

Reverse-engineering the stock Thor firmware (`Thor_V1.0.0.377_20260206_165408_user`,
Android 13) shows:

1. **Root is not needed.** Although tShop has `PServiceBridge` for privileged
   installs, the active controller layout is exposed directly to unprivileged
   apps via `Settings.System` (`flip_button_layout` + `ContentObserver`) and
   `InputManager` / `InputDevice` (`vendorId == 0x2020`, `productId` `0x0111` vs
   `0x0112`). Zero special permissions are required.
2. **Read `flip_button_layout`, not `temp_abxy_layout_mode`.** The Quick Setting
   writes `temp_abxy_layout_mode` as the global preference, but
   `com.odin.gameassistant` supports **per-app overrides** that modify only
   `flip_button_layout` (and `no_create_gamepad_button_layout`) when switching
   foreground apps. `flip_button_layout` is the true active state enforced by
   the input daemon.
3. **tShop honors the user's Quick Setting and displays the true printed shell
   letter.** `GamepadActionMapper` continues mapping `KEYCODE_BUTTON_A → confirm`,
   `KEYCODE_BUTTON_B → back`, `KEYCODE_BUTTON_X → secondary`, and
   `KEYCODE_BUTTON_Y → searchOrRetry`. Because `librsinput.so` swaps `A↔B` and
   `X↔Y` *only* in Xbox Style:
   - In **Odin / Nintendo Style** (`flip_button_layout == 0`), East (`A`) sends
     `BUTTON_A` and South (`B`) sends `BUTTON_B` → HUD glyphs must be
     **unswapped** (`A` confirms, `B` cancels, `X` secondary, `Y` search).
   - In **Xbox Style** (`flip_button_layout == 1`), South (`B` printed on the
     Thor shell) sends `BUTTON_A` and East (`A` printed on the shell) sends
     `BUTTON_B` → HUD glyphs must be **swapped** (`B` confirms, `A` cancels,
     `Y` secondary, `X` search).
4. **Current tShop bug:** `PadLayoutScope` currently defaults to
   `PadButtonLayout.nintendo`, which unconditionally swaps glyphs (`A→B`,
   `B→A`, `X→Y`, `Y→X`). That happens to be right when the Thor is in **Xbox
   Style**, and is **completely inverted** when the Thor is in **Odin / Nintendo
   Style**.

---

## Goals & invariants

1. **Zero privilege escalation:** Detect and observe layout changes using
   standard public Android SDK APIs (`Settings.System`, `ContentObserver`,
   `InputManager`, `InputDevice`). Never invoke `PServiceBridge`, hidden
   `SystemProperties` reflection, or shell commands.
2. **Truthful button guide:** Every on-screen face-button glyph (`PadGlyph`)
   must show the exact letter physically printed on the button that executes
   that action right now.
3. **Respect the user's Quick Setting (and per-app overrides):** Pressing
   `KEYCODE_BUTTON_A` always confirms and `KEYCODE_BUTTON_B` always goes back.
   If the user sets Odin/Nintendo Style, East confirms; if they set Xbox Style,
   South confirms.
4. **Live updates without restart:** Toggling the Quick Setting tile while tShop
   is open (or returning to tShop after a `GameAssistant` per-app switch, or
   picking up an external Bluetooth controller) updates HUD glyphs immediately.
5. **Graceful behavior everywhere else:** Non-Moorechip Android devices,
   external Bluetooth/USB controllers, and Linux/web demo hosts fall back
   cleanly with no errors.

---

## Part 1 — AYN / Moorechip firmware internals

Verified on a live AYN Thor (`ro.product.model=AYN Thor`,
`ro.vendor.retro.name=Q9`, `ro.vendor.retro.name_sub=Thor`,
`ro.build.display.id=Thor_V1.0.0.377_20260206_165408_user`) by inspecting
`SystemUI.apk`, `OdinSettings.apk`, `GameAssistant.apk`,
`DualScreenAssistant.apk`, `TouchMapping.apk` (`librsinput.so`),
`/system/usr/keylayout/Vendor_2020_Product_011*.kl`, `dumpsys settings`, and
`dumpsys input`.

### End-to-end pipeline

```
SystemUI (ControllerStyleTile, qs spec "controllerStyle")
  │  or DualScreenAssistant (ControllerStyleQsItem)
  │  or OdinSettings (ControllerStylePreference / ControllerStyleTileService)
  │  or GameAssistant (FloatingViewService / per-app override)
  ▼
Settings.System (via com.android.settingslib.MoorechipSettingsLib)
  • temp_abxy_layout_mode           (global QS preference — NOT changed by per-app overrides)
  • flip_button_layout              (active layout flag — observed by OdinSettings)
  • no_create_gamepad_button_layout (disconnect flag — observed by OdinSettings)
  ▼
OdinSettings ContentObservers (com.ro.settings.trigger.o & .d)
  ▼  AIDL call to com.odin.mapping / com.ro.mapping.service.ApiService
TouchMapping (ApiService → native Mapping.setGamepadName → librsinput.so: gp_create)
  ├─ setprop persist.sys.gamepad.type <0|1|2>
  ├─ tears down and recreates /dev/uinput virtual controller (vendor 0x2020)
  └─ sets in-process gamepad_type flag used by rsdev_update_calibration_setting_u3
  ▼
/system/usr/keylayout/Vendor_2020_Product_011{1,2}.kl  (1-to-1 BTN_A/B/X/Y mapping)
  ▼
Android InputDispatcher → KeyEvent (KEYCODE_BUTTON_A/B/X/Y) → Flutter HardwareKeyboard
```

### Complete mode table

| Quick Setting mode | `temp_abxy_layout_mode` | `flip_button_layout` | `no_create_gamepad_button_layout` | `persist.sys.gamepad.type` | Virtual `/dev/uinput` device (`vendor=0x2020`) |
| --- | :---: | :---: | :---: | :---: | --- |
| **Xbox Style** (`XBox`) | `0` | `1` | `0` | `1` | `product=0x0112`, `"Xbox Wireless Controller"` |
| **Odin / Nintendo Style** (`Odin` / `Standard`) | `1` | `0` | `0` | `0` | `product=0x0111`, `"Odin Controller"` |
| **Disconnect** (`Ban On Use`) | `2` | `0` | `1` | `2` | `product=0x0111`, `"None Controller"` (no keys/axes) |

*Note on defaults:* In `MoorechipSettingsLib`, `temp_abxy_layout_mode` defaults
to `1` (Odin/Nintendo) on Thor (and `0` on `Q9Mini` / Odin 2 Portal), while
`flip_button_layout` and `no_create_gamepad_button_layout` default to `0`.

### Subtlety 1 — `flip_button_layout` vs `temp_abxy_layout_mode`

`com.odin.gameassistant` maintains a per-app override database (`K0/f.B(pkg)`).
On foreground app transitions, `FloatingViewService` resolves the effective mode
(per-app override if present, otherwise `temp_abxy_layout_mode`) and calls
`setABXYMode(mode)`, which writes **only** `flip_button_layout` and
`no_create_gamepad_button_layout` — leaving `temp_abxy_layout_mode` untouched.

Confirmed directly from `dumpsys settings` on the device:

```text
name:flip_button_layout              pkg:com.odin.gameassistant         value:1
name:no_create_gamepad_button_layout pkg:com.odin.gameassistant         value:0
name:temp_abxy_layout_mode           pkg:com.odin.dualscreen.assistant  value:0
```

Therefore, **`flip_button_layout` is the single source of truth** for the active
mapping of the built-in controller. Reading `temp_abxy_layout_mode` would miss
per-app overrides configured in GameAssistant.

### Subtlety 2 — Where the button swap actually happens (`librsinput.so`)

Both `/system/usr/keylayout/Vendor_2020_Product_0111.kl` and
`/system/usr/keylayout/Vendor_2020_Product_0112.kl` map Linux evdev codes
`0x130..0x134` identically 1-to-1:

```text
key 0x130 BUTTON_A
key 0x131 BUTTON_B
key 0x132 BUTTON_C
key 0x133 BUTTON_X
key 0x134 BUTTON_Y
```

*(The only differences between `0111.kl` and `0112.kl` are analog triggers —
`axis 0x09/0x0a GAS/BRAKE` in `0111` vs `RTRIGGER/LTRIGGER` in `0112` — plus
`key 0x58 F12` in `0112`.)*

The face-button swap occurs entirely inside `librsinput.so`
(`rsdev_update_calibration_setting_u3`) before injecting events into
`/dev/uinput`. When `gamepad_type == 1` (Xbox Style), raw MCU keycodes matching
bitmask `0x1b` (`0b11011` over `0x130..0x134`, skipping `0x132 BTN_C`) are
remapped through the 5-entry `uint32` lookup table at file offset `0x31950`:

| Physical position | Printed on Thor shell | Raw MCU evdev code | Odin / Nintendo (`flip=0`) | Xbox (`flip=1`) |
| --- | :---: | --- | --- | --- |
| **East** | **`A`** | `0x130` (`BTN_A`) | `0x130` → `BUTTON_A` | `0x131` → `BUTTON_B` |
| **South** | **`B`** | `0x131` (`BTN_B`) | `0x131` → `BUTTON_B` | `0x130` → `BUTTON_A` |
| **North** | **`X`** | `0x133` (`BTN_X`) | `0x133` → `BUTTON_X` | `0x134` → `BUTTON_Y` |
| **West** | **`Y`** | `0x134` (`BTN_Y`) | `0x134` → `BUTTON_Y` | `0x133` → `BUTTON_X` |

### Subtlety 3 — `InputDevice.isExternal` is `true` for the built-in pad

Because `librsinput.so` creates the built-in pad through `/dev/uinput` with
`bus=0x0003` (`BUS_USB`), Android marks it `IsExternal: true` in `dumpsys input`:

```text
9: Xbox Wireless Controller
  Classes: KEYBOARD | GAMEPAD | JOYSTICK | EXTERNAL
  Path: /dev/input/event9
  Identifier: bus=0x0003, vendor=0x2020, product=0x0112, version=0x0000
  KeyLayoutFile: /system/usr/keylayout/Vendor_2020_Product_0112.kl
...
Device 10: Xbox Wireless Controller
  IsExternal: true
  Sources: KEYBOARD | GAMEPAD | JOYSTICK
```

**Do not use `!InputDevice.isExternal` to identify the built-in controller.**
Identify the Moorechip/AYN virtual controller by `vendorId == 0x2020` (and
`productId` in `{0x0111, 0x0112}`).

---

## Part 2 — Shell labels, Android keycodes, and tShop glyphs

There are two independent variables that determine what letter tShop must draw
for a semantic action (`PadButton.a` = confirm, `PadButton.b` = back,
`PadButton.x` = secondary, `PadButton.y` = search/retry):

1. **Physical shell silkscreen** on the active controller (Nintendo-printed
   `A=East, B=South, X=North, Y=West` vs Xbox-printed `A=South, B=East, X=West,
   Y=North`).
2. **Firmware / OS keycode mapping** (which physical position emits
   `KEYCODE_BUTTON_A/B/X/Y`).

Because `GamepadActionMapper` maps `gameButtonA → confirm`, `gameButtonB →
back`, `gameButtonX → secondary`, and `gameButtonY → searchOrRetry`, the glyph
letter printed on the button that triggers each action is simply:

| Active controller | Shell silkscreen | Firmware mapping | Physical Confirm / Back / Secondary / Search | Displayed `PadGlyph` letters | Glyph swap needed? |
| --- | --- | --- | --- | :---: | :---: |
| **Thor built-in — Odin / Nintendo Style** (`flip=0`, `0x2020:0x0111`) | Nintendo | Nintendo (unflipped) | East (`A`) / South (`B`) / North (`X`) / West (`Y`) | **`A` / `B` / `X` / `Y`** | **No (direct)** |
| **Thor built-in — Xbox Style** (`flip=1`, `0x2020:0x0112`) | Nintendo | Xbox (flipped) | South (`B`) / East (`A`) / West (`Y`) / North (`X`) | **`B` / `A` / `Y` / `X`** | **Yes (swapped)** |
| **External Xbox / Android controller** (e.g. `vendor != 0x2020`) | Xbox | Xbox | South (`A`) / East (`B`) / West (`X`) / North (`Y`) | **`A` / `B` / `X` / `Y`** | **No (direct)** |
| **External Nintendo Switch Pro controller** (`vendor=0x057e`, `product=0x2009`) | Nintendo | Android `Vendor_057e_Product_2009.kl` maps East→`B`, South→`A` | South (`B`) / East (`A`) / West (`Y`) / North (`X`) | **`B` / `A` / `Y` / `X`** | **Yes (swapped)** |

### Fixing the naming trap in `PadButtonLayout`

In `client/lib/src/theme/widgets/pad_glyph.dart` today:

```dart
PadButton visualPadButton(PadButton button, PadButtonLayout layout) {
  switch (layout) {
    case PadButtonLayout.xbox:
      return button;
    case PadButtonLayout.nintendo:
      return switch (button) {
        PadButton.a => PadButton.b,
        PadButton.b => PadButton.a,
        PadButton.x => PadButton.y,
        PadButton.y => PadButton.x,
        PadButton.l || PadButton.r || PadButton.plus || PadButton.dpad => button,
      };
  }
}
```

Naming the two states `PadButtonLayout.nintendo` (swapped) and
`PadButtonLayout.xbox` (direct) is actively misleading on the Thor because:

- **Thor in "Nintendo / Odin Style"** needs **direct** glyphs (`A/B/X/Y`) —
  which the current enum calls `PadButtonLayout.xbox`!
- **Thor in "Xbox Style"** needs **swapped** glyphs (`B/A/Y/X`) — which the
  current enum calls `PadButtonLayout.nintendo`!

To eliminate this inversion bug permanently, tShop should separate **what the
platform reports** from **how `PadGlyph` transforms semantic slots**:

- Replace or clarify `PadButtonLayout` with explicit face-glyph semantics:
  - **`PadFaceGlyphMode.direct`** (`A` = confirm, `B` = back, `X` = secondary,
    `Y` = search): used on Thor in Odin/Nintendo Style, on standard Xbox/Android
    controllers, and as the safe default on unknown devices.
  - **`PadFaceGlyphMode.swapped`** (`B` = confirm, `A` = back, `Y` = secondary,
    `X` = search): used when a Nintendo-printed controller is emitting
    Xbox-positioned keycodes (Thor in Xbox Style, or an external Switch Pro
    controller using Android's stock positional `.kl`).
- `PadGlyph`'s face-button colors (`_colours(visual, tokens)`) continue keying
  off the resolved `visual` button so color and printed letter always match.
- `GamepadActionMapper` does **not** change its keycode-to-action bindings:
  `gameButtonA` always confirms, `gameButtonB` always goes back.

*(Note: if we ever want to distinguish Thor's two modes visually beyond the
letter — e.g. showing a subtle controller-style indicator in Settings — the
platform snapshot carries the raw `source` and `controllerStyle` alongside the
derived `glyphMode`.)*

---

## Part 3 — Architecture: Android → Flutter detection & live updates

### Android host (`ControllerLayoutMonitor.kt` + `MainActivity.kt`)

Add a dedicated `ControllerLayoutMonitor` class in `dev.anais.tshop` wired into
`MainActivity`, following the same `MethodChannel` + `EventChannel` pattern
already used for `PackageInstallerBridge` and `GamepadHatEvent`.

#### 1. Signals collected on Android

1. **`Settings.System` (primary signal for Moorechip / AYN / Retroid built-in
   pads):**
   - Read `flip_button_layout` via
     `Settings.System.getInt(contentResolver, "flip_button_layout")` (catching
     `Settings.SettingNotFoundException` → `null` on non-Moorechip devices).
   - Read `no_create_gamepad_button_layout` via
     `Settings.System.getInt(contentResolver, "no_create_gamepad_button_layout", 0) != 0`.
   - Register a `ContentObserver` (on `mainHandler`) for both
     `Settings.System.getUriFor("flip_button_layout")` and
     `Settings.System.getUriFor("no_create_gamepad_button_layout")` (with
     `notifyForDescendants = false`).
2. **`InputManager` + `InputDeviceListener` (corroboration + external pads):**
   - Inspect connected devices with `InputDevice.SOURCE_GAMEPAD`:
     - **Moorechip built-in pad:** `vendorId == 0x2020`.
       - `productId == 0x0112` → Xbox mode (`flipped = true`).
       - `productId == 0x0111` and `name != "None Controller"` → Odin/Nintendo
         mode (`flipped = false`).
       - `name == "None Controller"` → Disconnected.
     - **External Nintendo Switch controller:** `vendorId == 0x057e`
       (`productId` in `{0x2006, 0x2007, 0x2009, 0x200e}` — Joy-Con / Pro
       Controller, whose stock Android `.kl` maps South→`BUTTON_A`,
       East→`BUTTON_B`, meaning Nintendo-printed shell + Xbox keycodes →
       `swapped`).
     - **Any other `SOURCE_GAMEPAD` device:** assumed standard Android / Xbox
       shell & mapping → `direct`.
   - Register `InputManager.registerInputDeviceListener` to detect controller
     connect/disconnect and uinput recreation.
3. **Last-used gamepad `deviceId` tracking in `MainActivity`:**
   - In `MainActivity.dispatchKeyEvent(KeyEvent)` and
     `MainActivity.dispatchGenericMotionEvent(MotionEvent)`: when an event comes
     from a `SOURCE_GAMEPAD` or `SOURCE_JOYSTICK` device (`event.deviceId > 0`),
     record `lastActiveGamepadDeviceId = event.deviceId` and notify
     `ControllerLayoutMonitor`.
   - If that device disconnects (`onInputDeviceRemoved`), clear
     `lastActiveGamepadDeviceId` and fall back to the built-in pad / default.
   - This makes docked play seamless: if a user connects a Bluetooth Xbox
     controller to a Thor (while the Thor itself is in Xbox Style `flip=1`),
     pressing any button on the Bluetooth Xbox pad switches HUD glyphs to
     `direct` (`A` confirms); touching the Thor's built-in controls switches
     back to `swapped` (`B` confirms).

#### 2. Resolution precedence (pure, unit-testable function)

Mirror `DeviceCapabilities.evaluate(signals)` with a pure
`ControllerLayoutResolver.resolve(signals)` function so every case is covered by
JVM unit tests:

1. **Active external controller** (`lastActiveGamepad` is connected and
   `vendorId != 0x2020`):
   - If Nintendo Switch VID/PID (`0x057e` Joy-Con / Pro) → `glyphMode = "swapped"`,
     `source = "external-nintendo"`.
   - Otherwise → `glyphMode = "direct"`, `source = "external-standard"`.
2. **Built-in Moorechip/AYN controller** (`flipButtonLayout != null` OR a
   connected `vendorId == 0x2020` gamepad exists, and not in Disconnect mode):
   - Determine `isXboxStyle`:
     - Prefer `flipButtonLayout == 1` when `Settings.System` key exists
       (authoritative, reflects GameAssistant per-app overrides even during the
       brief window while uinput is recreating).
     - Fall back to `productId == 0x0112` if the setting is absent.
   - If `isXboxStyle == true` → `glyphMode = "swapped"`,
     `source = "moorechip-xbox"`.
   - If `isXboxStyle == false` → `glyphMode = "direct"`,
     `source = "moorechip-nintendo"`.
3. **Built-in pad disconnected (`noCreateGamepad == true`), other external pad
   connected:**
   - Evaluate the connected external gamepad using Rule 1.
4. **Non-Moorechip device / no gamepad detected:**
   - `glyphMode = "direct"`, `source = "default"`.

#### 3. Platform channel contract

Reuse `dev.anais.tshop/app_services` for the one-shot query and add one
`EventChannel` matching `GAMEPAD_HAT_CHANNEL`:

- **MethodChannel `dev.anais.tshop/app_services`:**
  - Method `"controllerLayout"` → returns a `Map<String, Any>`:
    ```json
    {
      "glyphMode": "swapped",
      "source": "moorechip-xbox",
      "builtInDisconnected": false
    }
    ```
- **EventChannel `dev.anais.tshop/controller_layout`:**
  - On `onListen`: register `ContentObserver` + `InputDeviceListener` (if not
    already active) and immediately push the current resolved snapshot.
  - On any signal change: recompute snapshot; emit on main looper **only if
    changed** (structural equality deduplication prevents spurious rebuilds when
    `Settings.System` and `InputDevice` fire back-to-back during a single QS
    toggle).
  - On `onCancel` / `onDestroy`: unregister observers cleanly.
  - On `MainActivity.onResume`: defensively re-evaluate and emit if changed
    (catches any transition that occurred while the activity was stopped).

### Flutter / Dart layer

1. **`AppServices` (`client/lib/src/platform/app_services.dart`):**
   - Add immutable `ControllerLayoutInfo`:
     ```dart
     enum PadFaceGlyphMode { direct, swapped }

     @immutable
     final class ControllerLayoutInfo {
       const ControllerLayoutInfo({
         required this.glyphMode,
         required this.source,
         this.builtInDisconnected = false,
       });

       final PadFaceGlyphMode glyphMode;
       final String source;
       final bool builtInDisconnected;
     }
     ```
   - Add `Future<ControllerLayoutInfo> controllerLayout()` and
     `Stream<ControllerLayoutInfo> get controllerLayoutEvents` to `AppServices`.
   - `AndroidAppServices` wires these to `MethodChannel("dev.anais.tshop/app_services")`
     and `EventChannel("dev.anais.tshop/controller_layout")`.
   - `StubAppServices` (web / desktop demo) returns `PadFaceGlyphMode.direct`
     (`source: 'demo'`) and `Stream.empty()`, matching desktop/web keyboard +
     standard gamepad expectations.
2. **Riverpod state (`client/lib/src/input/input_providers.dart`):**
   - Subscribe to `appServices.controllerLayoutEvents` (seeded from
     `controllerLayout()`) to drive the active `PadFaceGlyphMode`.
   - Support an optional local user override (`auto` / `direct` / `swapped`),
     defaulting to `auto`, so users who physically installed aftermarket
     Xbox-labeled face buttons on a Thor can still force `direct` glyphs if
     desired.
3. **HUD rendering (`client/lib/src/app.dart` & `pad_glyph.dart`):**
   - `TshopApp` passes the resolved `PadFaceGlyphMode` into `PadLayoutScope`.
   - `visualPadButton(button, glyphMode)` returns `button` for `direct` and
     swaps `a↔b`, `x↔y` for `swapped`.

---

## Part 4 — Edge cases & cross-device notes

### Retroid Pocket, Odin 2, and other Moorechip handhelds

AYN (Odin 2, Odin 2 Portal, Thor) and Retroid (Retroid Pocket 4/5/Mini/Flip)
share Moorechip's `MoorechipSettingsLib` / `com.odin.settings` /
`com.odin.mapping` architecture:

- Checking `Settings.System` key `flip_button_layout` works across the Moorechip
  family **without** hardcoding per-model USB product IDs.
- All stock AYN and Retroid handhelds ship with Nintendo-printed face buttons
  (`A` East, `B` South, `X` North, `Y` West), so `flip_button_layout == 1`
  implies `swapped` glyphs and `flip_button_layout == 0` implies `direct`
  glyphs across the whole family.
- Before adding Retroid-specific PID fallbacks beyond `0x0111`/`0x0112`, verify
  actual `vendorId`/`productId` values on physical Retroid hardware.

### Quick Setting toggle race window

When the user taps the Controller Style tile:
1. `Settings.System` `flip_button_layout` updates first.
2. `OdinSettings` notifies `com.odin.mapping` asynchronously over AIDL.
3. `librsinput.so` destroys `/dev/input/eventN` and creates a new uinput device
   ~50–150 ms later.

Because Rule 2 prioritizes `flip_button_layout` over `InputDevice` PID when both
are present, tShop updates immediately on step 1 and does **not** flicker back
and forth while uinput is tearing down and recreating on step 3. Deduplicating
emitted snapshots ensures Flutter rebuilds at most once per toggle.

### `Disconnect` mode (`no_create_gamepad_button_layout == 1`)

When the user selects **Disconnect** in Quick Settings, `librsinput.so` creates
`"None Controller"` with no keys or axes. Touch input (and any connected
external Bluetooth/USB controller) continues working normally. `builtInDisconnected`
is exposed in `ControllerLayoutInfo` in case tShop ever wants to suppress
controller-only hints or surface a note, while still letting an external gamepad
take over via Rule 3.

### Aftermarket Xbox-printed button mods

Some Odin/Thor/Retroid owners physically swap their plastic ABXY caps to
Xbox-printed buttons. Software cannot detect plastic button caps; keeping an
optional `auto` / `direct` / `swapped` override in Settings (default `auto`) is
the clean escape hatch.

---

## Part 5 — Verification & test plan

### Automated tests

1. **Android JVM unit tests (`ControllerLayoutResolverTest.kt`):**
   - Thor in Odin/Nintendo mode (`flip=0`, `0x2020:0x0111`) → `direct`,
     `moorechip-nintendo`.
   - Thor in Xbox mode (`flip=1`, `0x2020:0x0112`) → `swapped`,
     `moorechip-xbox`.
   - Transition race (`flip=1` already written, `InputDevice` still reporting
     `0x2020:0x0111`) → `swapped` (setting wins, no flicker).
   - GameAssistant per-app override (`flip=0` despite `temp_abxy_layout_mode=0`)
     → `direct`.
   - External Xbox controller active (`lastActiveGamepad` `0x045e:0x0b13`) on a
     Thor in Xbox mode (`flip=1`) → `direct`, `external-standard`; switching
     back to `0x2020:0x0112` input → `swapped`.
   - External Switch Pro controller (`0x057e:0x2009`) → `swapped`,
     `external-nintendo`.
   - Built-in pad disconnected (`noCreate=1`, `"None Controller"`) with no
     external pad → `direct`, `builtInDisconnected=true`.
   - Non-Moorechip Android phone (`flip=null`, no gamepad) → `direct`, `default`.
2. **Flutter unit & widget tests:**
   - `pad_glyph_test.dart`: `PadFaceGlyphMode.direct` renders `A/B/X/Y` and
     `PadFaceGlyphMode.swapped` renders `B/A/Y/X`, with matching face colors.
   - `input_providers_test.dart`: stream updates from `AppServices` live-update
     `PadLayoutScope`; manual override takes precedence over stream updates.

### On-device AYN Thor checklist (via `adb`)

1. Launch tShop with Thor in **Xbox Style** (`adb shell settings get system flip_button_layout` → `1`):
   - HUD shows **`B` Confirm / `A` Back / `Y` Secondary / `X` Search**.
   - Pressing physical South (`B`) confirms; pressing physical East (`A`) goes back.
2. Pull down Quick Settings while tShop stays open and tap **Controller style**
   to switch to **Odin / Standard Style** (`flip_button_layout` → `0`):
   - Without restarting tShop, HUD immediately switches to **`A` Confirm / `B`
     Back / `X` Secondary / `Y` Search**.
   - Pressing physical East (`A`) confirms; pressing physical South (`B`) goes back.
3. Configure a **GameAssistant per-app override** for tShop that differs from
   the global Quick Setting, switch away and back to tShop:
   - HUD matches the per-app override (`flip_button_layout`), not the global
     `temp_abxy_layout_mode`.
4. Pair a Bluetooth Xbox controller while Thor is in Xbox Style (`flip=1`):
   - Pressing a button on the Bluetooth Xbox controller switches HUD to
     **`A` Confirm / `B` Back**; pressing a button on the Thor's built-in pad
     switches HUD back to **`B` Confirm / `A` Back**.
