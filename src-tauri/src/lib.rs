//! Native shell of Pulse Chase: Bluetooth heart rate and file export.
//! The game itself is in `ui/`; `ui/native.js` calls the commands below.

use std::{io::Write, time::Duration};

use serde::Serialize;
use tauri::{ipc::Channel, AppHandle};
use tauri_plugin_blec::{
    check_permissions, get_handler,
    models::{AdapterState, ScanFilter},
    Handler, OnDisconnectHandler,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};
use uuid::{uuid, Uuid};

#[cfg(feature = "mock")]
mod mock_band;

/// Standard Bluetooth Heart Rate service and its Heart Rate Measurement characteristic.
const HEART_RATE_SERVICE: Uuid = uuid!("0000180d-0000-1000-8000-00805f9b34fb");
const HEART_RATE_MEASUREMENT: Uuid = uuid!("00002a37-0000-1000-8000-00805f9b34fb");

const SCAN_MS: u64 = 15_000;

#[derive(Clone, Serialize)]
struct Found {
    address: String,
    name: String,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum BandEvent {
    /// One raw Heart Rate Measurement value. The game decodes it.
    Reading { bytes: Vec<u8> },
    Disconnected,
}

fn text(e: impl ToString) -> String {
    e.to_string()
}

/// On Android the Bluetooth handler starts shortly after the window, so give it a moment.
async fn handler() -> Result<&'static Handler, String> {
    for _ in 0..50 {
        if let Ok(handler) = get_handler() {
            return Ok(handler);
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    get_handler().map_err(text)
}

/// Reports nearby devices until the scan ends: only heart rate sensors, or everything with `all`.
#[tauri::command]
async fn scan(all: bool, devices: Channel<Vec<Found>>) -> Result<(), String> {
    let handler = handler().await?;
    if !check_permissions(true).await.map_err(text)? {
        return Err("Bluetooth permission is needed to find the band.".into());
    }
    if matches!(handler.get_adapter_state().await, AdapterState::Off) {
        return Err("Bluetooth is off. Turn it on, then scan again.".into());
    }
    let filter = if all {
        ScanFilter::None
    } else {
        ScanFilter::Service(HEART_RATE_SERVICE)
    };
    let (tx, mut rx) = tokio::sync::mpsc::channel(4);
    handler
        .discover(Some(tx), SCAN_MS, filter, false)
        .await
        .map_err(text)?;
    while let Some(found) = rx.recv().await {
        let list = found
            .into_iter()
            .map(|d| Found {
                address: d.address,
                name: d.name,
            })
            .collect();
        devices.send(list).map_err(text)?;
    }
    Ok(())
}

#[tauri::command]
async fn stop_scan() -> Result<(), String> {
    handler().await?.stop_scan().await.map_err(text)
}

/// Connects and subscribes to heart rate. `events` carries every reading and the disconnect.
#[tauri::command]
async fn band_connect(address: String, events: Channel<BandEvent>) -> Result<(), String> {
    let handler = handler().await?;
    if handler.is_connected() {
        handler.disconnect_all().await.map_err(text)?;
    }
    let on_disconnect = events.clone();
    let band = handler
        .connect(
            &address,
            OnDisconnectHandler::from_sync(move || {
                let _ = on_disconnect.send(BandEvent::Disconnected);
            }),
            false,
        )
        .await
        .map_err(text)?;
    let subscribed = band
        .subscribe(
            HEART_RATE_MEASUREMENT,
            Some(HEART_RATE_SERVICE),
            move |bytes: Vec<u8>| {
                let _ = events.send(BandEvent::Reading { bytes });
            },
        )
        .await;
    if let Err(e) = subscribed {
        let _ = band.disconnect().await;
        return Err(format!("This device does not share heart rate. {e}"));
    }
    Ok(())
}

#[tauri::command]
async fn band_disconnect() -> Result<(), String> {
    handler().await?.disconnect_all().await.map_err(text)
}

/// Asks where to save, then writes the file. Returns false when the user cancels.
#[tauri::command]
async fn save_file(app: AppHandle, name: String, contents: String) -> Result<bool, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(name)
        .add_filter("JSON", &["json"])
        .save_file(move |path| {
            let _ = tx.send(path);
        });
    let Some(path) = rx.await.map_err(text)? else {
        return Ok(false);
    };
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    let mut file = app.fs().open(path, options).map_err(text)?;
    file.write_all(contents.as_bytes()).map_err(text)?;
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(feature = "mock")]
    mock_band::start();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());
    // Without a Bluetooth adapter the app still opens, so demo mode keeps working.
    let builder = match tauri_plugin_blec::try_init() {
        Ok(bluetooth) => builder.plugin(bluetooth),
        Err(e) => {
            eprintln!("Bluetooth is not available: {e}");
            builder
        }
    };
    builder
        .invoke_handler(tauri::generate_handler![
            scan,
            stop_scan,
            band_connect,
            band_disconnect,
            save_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pulse Chase");
}
