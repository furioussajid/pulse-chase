'use strict';
// In the installed app there is no Web Bluetooth, so this gives game.js the same interface
// (requestDevice, gatt.connect, notifications) on top of the Rust Bluetooth commands.
// In a plain browser this file does nothing.
if (window.__TAURI__) {
  const { invoke, Channel } = window.__TAURI__.core;
  const asError = e => new DOMException(String(e?.message ?? e), 'NetworkError');

  let pending = Promise.resolve();   // the last disconnect, so a reconnect never overtakes it

  function makeDevice({ address, name }) {
    let current = 0;
    const characteristic = { startNotifications: async () => {} };
    const gone = mine => {
      if (mine !== current || !device.gatt.connected) return;
      device.gatt.connected = false;
      device.ongattserverdisconnected?.();
    };
    const device = {
      name,
      gatt: {
        connected: false,
        async connect() {
          const mine = ++current;
          await pending;
          const events = new Channel();
          let dropped = false;
          events.onmessage = e => {
            if (mine !== current) return;
            if (e.type === 'disconnected') { dropped = true; gone(mine); }
            else characteristic.oncharacteristicvaluechanged?.({ target: { value: new DataView(new Uint8Array(e.bytes).buffer) } });
          };
          try { await invoke('band_connect', { address, events }); }
          catch (e) { throw asError(e); }
          if (dropped) throw asError('The band disconnected');
          device.gatt.connected = true;
          return { getPrimaryService: async () => ({ getCharacteristic: async () => characteristic }) };
        },
        disconnect() {
          gone(current);
          current++;
          pending = invoke('band_disconnect').catch(() => {});
        },
      },
    };
    return device;
  }

  function requestDevice({ acceptAllDevices = false }) {
    return new Promise((resolve, reject) => {
      const box = document.createElement('dialog');
      box.id = 'picker';
      box.innerHTML = '<h2>Choose your band</h2><p role="status"></p><div class="devices"></div>'
        + '<div class="row"><button type="button" class="again">Scan again</button><button type="button" class="alt cancel">Cancel</button></div>';
      const status = box.querySelector('p'), list = box.querySelector('.devices'), again = box.querySelector('.again');
      let open = true;
      const close = (finish, value) => {
        if (!open) return;
        open = false;
        invoke('stop_scan').catch(() => {});
        box.remove();
        finish(value);
      };
      const show = found => list.replaceChildren(...found.map(d => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'alt';
        b.textContent = d.name;
        b.onclick = () => close(resolve, makeDevice(d));
        return b;
      }));
      const scan = async () => {
        again.disabled = true;
        status.textContent = 'Scanning. Keep heart rate sharing on.';
        show([]);
        const devices = new Channel();
        devices.onmessage = found => { if (open) show(found); };
        try {
          await invoke('scan', { all: acceptAllDevices, devices });
          status.textContent = list.children.length ? 'Pick your band.' : 'Nothing found. Turn sharing off and on again on the band.';
        } catch (e) { status.textContent = String(e); }
        again.disabled = false;
      };
      again.onclick = scan;
      box.querySelector('.cancel').onclick = () => close(reject, new DOMException('No band chosen', 'NotFoundError'));
      box.oncancel = e => { e.preventDefault(); close(reject, new DOMException('No band chosen', 'NotFoundError')); };
      document.body.append(box);
      box.showModal();
      scan();
    });
  }

  window.nativeApp = {
    bluetooth: { requestDevice },
    saveFile: (name, contents) => invoke('save_file', { name, contents }),
  };
}
