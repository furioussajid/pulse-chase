# Pulse Chase

A small fitness game for Windows and Android that you control with your live heart rate.

A monster chases your runner. Keep your pulse in the target zone and you pull ahead. Drop below the zone and the monster gains on you. Go above it and the game tells you to slow down. A higher pulse never helps you win.

![The chase: pulse, zone, time left and monster distance above the running monster and runner](docs/chase.png)

You exercise in place while you watch the screen: jogging, jumping jacks or a stationary bike all work.

> **This is not a medical device.** Stop if you feel pain, dizziness or unwell.

## Download

Get the files from the [latest release](https://github.com/furioussajid/pulse-chase/releases/latest).

| System | File |
|---|---|
| Windows 10 or 11, 64-bit | `Pulse-Chase-1.0.0-windows-setup.exe` |
| Windows, without installing | `Pulse-Chase-1.0.0-windows-portable.exe` |
| Android 8.0 or newer | `Pulse-Chase-1.0.0-android.apk` |

## Install

### Windows

1. Download the setup file and run it.
2. The app is not signed with a Windows certificate, so SmartScreen may warn you. Choose **More info**, then **Run anyway**.
3. Start **Pulse Chase** from the Start menu.

The app uses Microsoft Edge WebView2, which most Windows 10 and 11 PCs already have. The setup file installs it if it is missing. The portable file does not.

### Android

1. Download the APK on your phone and open it.
2. Allow your browser or file manager to install unknown apps when Android asks.
3. Open **Pulse Chase**, tap **Connect band**, and allow the Bluetooth permission. Android 11 and older ask for location instead, because those versions require it for Bluetooth scanning. The app does not read your location.

## Connect a band

You need a band, watch or chest strap that broadcasts the standard Bluetooth heart rate service (`0x180D`). It was made for the Xiaomi Smart Band 10.

1. Wear the band and turn on heart rate sharing on it.
2. Press **Connect band** and pick it from the list.
3. If it is not listed, turn sharing off and on again, or press **Show all devices**.

A band usually talks to one device at a time. Disconnect it from other apps if it does not appear.

No band? Press **Use demo mode** and move the pulse slider.

## Play

1. Enter your age, choose easy, moderate or hard, and pick a length.
2. Check the target zone. It is based on an estimated maximum heart rate of 220 minus your age. This is only an estimate, so edit the zone if you know yours.
3. Warm up, get through the chase, then cool down.

| Your pulse | What happens |
|---|---|
| In the zone | You gain distance |
| Below the zone | The monster gains after 10 seconds, unless your pulse is rising |
| Above the zone | "Slow down" appears. You gain nothing, and the monster closes in after 15 seconds unless your pulse is falling |

**Jump prompts** count down and tell you when to jump. The band only sends your pulse, so the game cannot see whether you jumped, and jumping earns nothing. Turn the prompts off for a bike or if you should not jump.

The game pauses when the band disconnects or no reading arrives for 10 seconds.

![Results with average and peak pulse, time in each zone and a pulse chart](docs/results.png)

## Your data

Workout history stays on your device. There are no accounts, servers, analytics or ads. You can export the history as a JSON file, or delete it, from the start screen. Android cloud backup is turned off for the app.

## Browser version

`ui/index.html` also runs by itself in desktop Chrome or Edge, using Web Bluetooth. Its history is separate from the app's history. `connection-test.html` is a small page that only checks whether a band shares its pulse.

## Build from source

The app is built with [Tauri 2](https://v2.tauri.app): Rust handles Bluetooth and file export, and the game is plain HTML, CSS and JavaScript.

| Path | Contents |
|---|---|
| `ui/game.js` | Game rules, readings, results and history |
| `ui/scene.js` | Animation and jump prompts |
| `ui/native.js` | Connects the game to the Rust commands |
| `src-tauri/src/lib.rs` | Bluetooth and file export |
| `src-tauri/gen/android` | Android project |

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) and the command line tool:

```sh
cargo install tauri-cli --version "^2" --locked
```

**Windows**

```sh
cargo tauri build
```

**Android**, with `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME` set:

```sh
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
cargo tauri android build --apk --target aarch64 --target armv7 --target x86_64
```

To sign the APK, create `src-tauri/gen/android/keystore.properties` with `storeFile`, `password` and `keyAlias`. Without it the APK is unsigned and Android will not install it.

**Test without a band.** This desktop build uses a simulated band that sends 120 bpm and drops the connection once:

```sh
cargo tauri dev --features mock
```

## Known limits

- Version 1.0.0 has not been tested with a physical band. Windows was tested with a simulated band. Android was tested in demo mode on an Android 14 emulator, not on a physical phone.
- Jumps are not detected.
