//! A simulated band for `--features mock`: 120 bpm, with one lost connection after 15 readings.

use std::{thread, time::Duration};

use btleplug::api::CharPropFlags;
use tauri_plugin_blec::mock::{DeviceSpec, MockWorld, ServiceSpec};

use crate::{HEART_RATE_MEASUREMENT, HEART_RATE_SERVICE};

pub fn start() {
    let band = MockWorld::global().add_device(
        DeviceSpec::new([0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0x01])
            .name("Mock Band")
            .advertised_services(vec![HEART_RATE_SERVICE])
            .service(
                ServiceSpec::new(HEART_RATE_SERVICE)
                    .characteristic(HEART_RATE_MEASUREMENT, CharPropFlags::NOTIFY),
            ),
    );
    thread::spawn(move || {
        let mut sent = 0;
        loop {
            thread::sleep(Duration::from_secs(1));
            if band.notify(HEART_RATE_SERVICE, HEART_RATE_MEASUREMENT, vec![0, 120]) {
                sent += 1;
                if sent == 15 {
                    band.drop_link();
                }
            }
        }
    });
}
