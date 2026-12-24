'use strict';
const $ = id => document.getElementById(id);

// ---------- Tuning ----------
const STALE_MS = 10000;      // pause when no valid reading arrives for this long
const SMOOTH_S = 8;          // time constant of the smoothed pulse
const TREND_S = 15;          // compare the smoothed pulse with its value this long ago
const TREND_BPM = 2;         // change over TREND_S that counts as rising or falling
const START_GAP = 50, MAX_GAP = 120;                         // metres
const RATE_IN = 0.3, RATE_BELOW = -0.5, RATE_ABOVE = -0.4;   // metres per second
const GRACE_BELOW = 10, GRACE_ABOVE = 15;                    // seconds out of zone before the monster gains
const EXTRA_GRACE = 20;                                      // added at chase start, after a pause and after a catch
const LEVELS = { easy: [0.50, 0.63], moderate: [0.64, 0.76], hard: [0.77, 0.88] };
const STORE = 'pulse-chase-history';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const cap = s => s[0].toUpperCase() + s.slice(1);
const clock = s => { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

// ---------- Readings: band or demo ----------
const bluetooth = window.nativeApp?.bluetooth ?? navigator.bluetooth;
let source = null;           // 'band' | 'demo'
let device = null, attempt = 0;
let rawBpm = 0, lastReading = -Infinity;

const isLive = () => performance.now() - lastReading < STALE_MS;

function log(msg) { $('log').textContent += new Date().toLocaleTimeString() + '  ' + msg + '\n'; }
function setStatus(msg) { $('setupStatus').textContent = msg; $('pauseStatus').textContent = msg; }

// Heart Rate Measurement (0x2A37): bit 0 of the flags selects 8-bit or 16-bit bpm.
function parseHeartRate(view) {
  return view.getUint8(0) & 1 ? view.getUint16(1, true) : view.getUint8(1);
}

function onReading(bpm) {
  if (!bpm) { if (!isLive()) setStatus('Connected, waiting for a pulse reading'); return; }
  tick();                    // settle elapsed time against the previous reading first
  rawBpm = bpm;
  lastReading = performance.now();
  setStatus(source === 'demo' ? 'Demo pulse' : 'Live');
  tick();
}

function dropReadings(msg) {
  lastReading = -Infinity;
  setStatus(msg);
  tick();
}

async function chooseBand(showAll) {
  if (!bluetooth) {
    setStatus('This browser has no Web Bluetooth. Open this page in Chrome or Edge.');
    return;
  }
  try {
    const chosen = await bluetooth.requestDevice(showAll
      ? { acceptAllDevices: true, optionalServices: ['heart_rate'] }
      : { filters: [{ services: ['heart_rate'] }] });
    log('Selected: ' + (chosen.name || 'unnamed device'));
    await connectDevice(chosen);
  } catch (e) {
    setStatus(e.name === 'NotFoundError' ? 'No band chosen' : 'Failed: ' + e.message);
    log(e.name + ': ' + e.message);
  }
}

async function connectDevice(chosen) {
  const mine = ++attempt;    // a newer attempt makes this one obsolete
  const previous = device;
  device = null;
  if (previous && previous.gatt.connected) previous.gatt.disconnect();
  device = chosen;
  if (source === 'demo') leaveDemo();
  source = 'band';
  lastReading = -Infinity;
  setStatus('Connecting...');
  chosen.ongattserverdisconnected = () => {
    if (chosen !== device || chosen.gatt.connected) return;
    log('Disconnected');
    if (source === 'band') dropReadings('Band disconnected');
  };
  try {
    const server = await chosen.gatt.connect();
    if (mine !== attempt) return;
    log('Connected');
    const service = await server.getPrimaryService('heart_rate');
    log('Heart rate service found');
    const characteristic = await service.getCharacteristic('heart_rate_measurement');
    characteristic.oncharacteristicvaluechanged = e => {
      if (mine === attempt && source === 'band') onReading(parseHeartRate(e.target.value));
    };
    await characteristic.startNotifications();
    if (mine !== attempt) return;
    log('Listening for heart rate');
    if (!isLive()) setStatus('Connected, waiting for a pulse reading');
  } catch (e) {
    if (mine !== attempt) return;
    setStatus('Failed: ' + e.message);
    log(e.name + ': ' + e.message);
  }
}

function reconnect() {
  if (source === 'demo') { $('dropout').checked = false; return; }
  if (device) connectDevice(device); else chooseBand(false);
}

function enterDemo() {
  attempt++;
  const previous = device;
  device = null;
  if (previous && previous.gatt.connected) previous.gatt.disconnect();
  source = 'demo';
  $('dropout').checked = false;
  $('demoBar').hidden = false;
  document.body.classList.add('demo');
}
function leaveDemo() {
  source = null;
  $('demoBar').hidden = true;
  document.body.classList.remove('demo');
  dropReadings('Not connected');
}
setInterval(() => {
  if (source === 'demo' && !$('dropout').checked) onReading(Number($('slider').value));
}, 1000);

// ---------- Sound ----------
let audio = null, muted = false;
const CUES = {               // [frequency, start, length, wave]
  in: [[523, 0, .12, 'sine'], [784, .12, .22, 'sine']],
  below: [[75, 0, .35, 'sawtooth'], [60, .4, .5, 'sawtooth']],
  above: [[880, 0, .18, 'square'], [587, .22, .18, 'square'], [392, .44, .3, 'square']],
  tick: [[660, 0, .09, 'triangle']],
  jump: [[784, 0, .1, 'triangle'], [1175, .09, .28, 'triangle']],
  phase: [[440, 0, .15, 'triangle'], [554, .17, .15, 'triangle'], [659, .34, .35, 'triangle']],
  caught: [[220, 0, .25, 'sawtooth'], [165, .25, .25, 'sawtooth'], [98, .5, .7, 'sawtooth']],
  pause: [[330, 0, .3, 'triangle'], [330, .45, .3, 'triangle']],
  finish: [[523, 0, .15, 'triangle'], [659, .16, .15, 'triangle'], [784, .32, .15, 'triangle'], [1047, .48, .6, 'triangle']],
};
const lastCue = {};
function cue(name, everyS = 0) {
  const now = performance.now();
  if (now - (lastCue[name] ?? -Infinity) < everyS * 1000) return;
  lastCue[name] = now;
  if (muted || !audio) return;
  for (const [freq, at, len, wave] of CUES[name]) {
    const osc = audio.createOscillator(), gain = audio.createGain(), t = audio.currentTime + at;
    osc.type = wave;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(wave === 'square' ? .12 : .3, t);
    gain.gain.exponentialRampToValueAtTime(.001, t + len);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + len);
  }
}

// ---------- Game rules ----------
let game = null, lastTick = performance.now(), wakeLock = null;

function makePlan(minutes) {
  const total = minutes * 60;
  const warm = clamp(total * .2, 60, 300), cool = clamp(total * .2, 90, 300);
  return { warm, chase: total - warm - cool, cool };
}

function newGame(cfg) {
  return {
    ...cfg, phase: 'warm', t: 0, phaseT: 0, gap: START_GAP, catches: 0, caughtUntil: -1,
    smooth: null, trail: [], bpm: [], peak: 0, outT: 0, zone: null,
    zoneSec: { below: 0, in: 0, above: 0 }, coolInterrupted: false, paused: false,
    verdict: { rate: 0, kind: '', msg: '' },
  };
}

function zoneOf(bpm, g) { return bpm < g.low ? 'below' : bpm > g.high ? 'above' : 'in'; }

function trendOf(g) {
  if (g.trail.length <= TREND_S) return 0;
  const change = g.smooth - g.trail[g.trail.length - 1 - TREND_S];
  return change >= TREND_BPM ? 1 : change <= -TREND_BPM ? -1 : 0;
}

// Only a steady in-zone pulse earns distance. Above the zone the best outcome is "no change".
function judge(g, raw) {
  const trend = trendOf(g);
  if (g.phase === 'warm') {
    if (g.zone === 'above') return { rate: 0, kind: 'above', msg: 'SLOW DOWN. This is only the warm-up' };
    return { rate: 0, kind: '', msg: g.zone === 'in' ? 'Nicely warm. Hold this pace' : 'Warm up. Build slowly towards ' + g.low };
  }
  if (g.phase === 'cool') {
    if (g.zone === 'above') return { rate: 0, kind: 'above', msg: 'SLOW DOWN. Ease to a gentle walk' };
    return { rate: 0, kind: '', msg: 'Cool down. Keep moving gently' };
  }
  if (g.zone === 'above') {
    if (trend < 0) return { rate: 0, kind: 'above', msg: 'SLOW DOWN. Pulse is dropping, good' };
    if (g.outT < GRACE_ABOVE) return { rate: 0, kind: 'above', msg: 'SLOW DOWN' };
    return { rate: RATE_ABOVE, kind: 'above', gaining: true, msg: 'SLOW DOWN. You are tiring, it is gaining' };
  }
  if (g.zone === 'below') {
    if (trend > 0) return { rate: 0, kind: '', msg: 'Pulse is rising. Keep this up' };
    if (g.outT < GRACE_BELOW) return { rate: 0, kind: '', msg: 'Move a little faster' };
    return { rate: RATE_BELOW, kind: 'danger', gaining: true, msg: 'Monster gaining! Speed up a little' };
  }
  if (raw > g.high) return { rate: 0, kind: '', msg: 'Ease off slightly' };
  return { rate: RATE_IN, kind: '', msg: 'In the zone. Pulling ahead!' };
}

function step(g, dt, raw) {
  g.smooth = g.smooth === null ? raw : g.smooth + (raw - g.smooth) * (1 - Math.exp(-dt / SMOOTH_S));
  const zone = zoneOf(Math.round(g.smooth), g);
  if (zone !== g.zone) {
    if (g.outT > 0 || zone === 'in') g.outT = 0;
    if (zone === 'in' && g.phase === 'chase') cue('in', 8);
  }
  g.zone = zone;
  if (zone !== 'in') g.outT += dt;
  g.peak = Math.max(g.peak, raw);

  g.t += dt;
  g.phaseT += dt;
  while (g.bpm.length < Math.floor(g.t)) { g.bpm.push(raw); g.trail.push(g.smooth); }

  g.verdict = judge(g, raw);
  if (g.phase === 'chase') {
    g.zoneSec[zone] += dt;
    g.gap = Math.min(MAX_GAP, g.gap + g.verdict.rate * dt);
    if (g.gap <= 0) {
      g.catches++;
      g.gap = START_GAP;
      g.outT = -EXTRA_GRACE;
      g.caughtUntil = g.t + 5;
      cue('caught');
    }
  }
  if (zone === 'above') cue('above', trendOf(g) < 0 ? 20 : 8);
  else if (g.verdict.gaining) cue('below', 8);

  if (g.phaseT >= g.plan[g.phase]) {
    g.phaseT = 0;
    if (g.phase === 'warm') { g.phase = 'chase'; g.outT = -EXTRA_GRACE; cue('phase'); }
    else if (g.phase === 'chase') { g.phase = 'cool'; g.coolStart = g.bpm.length; cue('phase'); }
    else return true;
  }
  return false;
}

function pauseGame(g) {
  g.paused = true;
  if (g.phase === 'cool' && g.phaseT < 60) g.coolInterrupted = true;
  cue('pause');
}
function resumeGame(g) {       // old smoothing and trend no longer describe the present pulse
  g.paused = false;
  g.smooth = null;
  g.trail = [];
  g.outT = -EXTRA_GRACE;
}

function tick() {
  const now = performance.now();
  const dt = Math.min(2, (now - lastTick) / 1000);   // sleep or a throttled tab must not skip ahead
  lastTick = now;
  if (game) {
    const live = isLive();
    if (!live && !game.paused) pauseGame(game);
    else if (live && game.paused) resumeGame(game);
    else if (live && step(game, dt, rawBpm)) { finish(false); return; }
    renderHud();
  } else if (!$('setup').hidden) renderSetup();
}
setInterval(tick, 250);

// ---------- Setup screen ----------
function show(id) {
  for (const p of ['setup', 'game', 'results']) $(p).hidden = p !== id;
  $('demoOff').hidden = id === 'game';
  scrollTo(0, 0);
}

function readAge() {
  const age = Number($('age').value);
  return Number.isInteger(age) && age >= 10 && age <= 100 ? age : null;
}
function fillZone() {
  const age = readAge();
  if (age === null) { $('low').value = $('high').value = ''; return; }
  const [lo, hi] = LEVELS[$('level').value];
  $('low').value = Math.round((220 - age) * lo);
  $('high').value = Math.round((220 - age) * hi);
}
function readZone() {
  const low = Number($('low').value), high = Number($('high').value);
  return Number.isInteger(low) && Number.isInteger(high) && low >= 40 && high <= 220 && high - low >= 5 ? { low, high } : null;
}
function renderSetup() {
  const age = readAge(), zone = readZone(), live = isLive(), plan = makePlan(Number($('length').value));
  $('setupBpm').textContent = live ? rawBpm : '--';
  if (!live && lastReading > 0) dropReadingsOnSetup();
  $('maxNote').textContent = age === null
    ? 'Enter your age (10 to 100) to estimate your zone.'
    : `Estimated max heart rate: ${220 - age} bpm (220 minus age). This is only an estimate, so edit the zone if you know yours.`
      + (zone && zone.high > 220 - age ? ' Your zone goes above this estimate.' : '');
  $('planNote').textContent = `Warm-up ${clock(plan.warm)}, chase ${clock(plan.chase)}, cool-down ${clock(plan.cool)}.`;
  $('startHint').textContent = !live ? 'Connect the band or use demo mode first.'
    : age === null ? 'Enter your age.'
    : !zone ? 'Set a zone between 40 and 220 bpm, at least 5 bpm wide.' : '';
  $('start').disabled = !(live && age !== null && zone);
}
function dropReadingsOnSetup() {
  lastReading = -Infinity;
  setStatus('Readings stopped');
}

function start() {
  const age = readAge(), zone = readZone();
  if (age === null || !zone || !isLive()) return;
  audio = audio || new AudioContext();
  audio.resume();
  game = newGame({ age, level: $('level').value, ...zone, plan: makePlan(Number($('length').value)), jumps: $('jumps').checked, demo: source === 'demo', date: new Date().toISOString() });
  lastTick = performance.now();
  resetScene();
  show('game');
  keepAwake();
  cue('phase');
  tick();
}

async function keepAwake() {   // nobody touches the PC during a workout, so stop the screen sleeping
  try {
    if (!game || !navigator.wakeLock || document.hidden) return;
    const lock = await navigator.wakeLock.request('screen');
    if (game) wakeLock = lock; else lock.release();
  } catch (e) { log('Screen may sleep: ' + e.message); }
}
document.addEventListener('visibilitychange', keepAwake);

// ---------- Game screen ----------
function renderHud() {
  const g = game, trend = trendOf(g);
  $('pause').hidden = !g.paused;
  if (g.paused) {
    $('pauseReason').textContent = source === 'demo' ? 'Demo readings stopped'
      : device && device.gatt.connected ? 'No pulse readings. Check the band' : 'Band disconnected';
    $('rechoose').hidden = source === 'demo';
    return;
  }
  $('bpm').textContent = rawBpm;
  $('trend').textContent = `Trend ${Math.round(g.smooth)} ` + (trend > 0 ? '▲' : trend < 0 ? '▼' : '');
  $('zone').textContent = { below: 'TOO LOW', in: 'IN ZONE', above: 'TOO HIGH' }[g.zone];
  if (g.phase !== 'chase' && g.zone === 'below') $('zone').textContent = 'BELOW';
  $('zoneTile').dataset.zone = g.zone;
  $('target').textContent = `Target ${g.low}–${g.high}`;
  $('phase').textContent = { warm: 'Warm-up left', chase: 'Chase left', cool: 'Cool-down left' }[g.phase];
  $('time').textContent = clock(g.plan[g.phase] - g.phaseT);
  $('total').textContent = `Workout ${clock(g.plan.warm + g.plan.chase + g.plan.cool - g.t)}`;
  $('gap').textContent = Math.ceil(g.gap) + ' m';
  $('gapSub').textContent = g.phase === 'warm' ? 'Asleep' : g.phase === 'cool' ? 'Gave up'
    : g.verdict.rate > 0 ? (g.gap >= MAX_GAP ? 'Longest lead' : 'Falling behind') : g.verdict.rate < 0 ? 'Gaining' : 'Holding';
  const caught = g.t < g.caughtUntil && g.zone !== 'above';
  $('message').textContent = caught ? `Caught! It drops back to ${START_GAP} m` : g.verdict.msg;
  $('message').dataset.kind = caught ? 'danger' : g.verdict.kind;
}

// ---------- Finish and results ----------
function finish(early) {
  const g = game;
  game = null;
  if (wakeLock) { wakeLock.release(); wakeLock = null; }
  if (!g.bpm.length) { show('setup'); renderHistory(); return; }
  if (!early) cue('finish');

  let drop = null, dropNote = '';
  if (g.coolStart === undefined || g.bpm.length < g.coolStart + 60) dropNote = 'Needs one full minute of cool-down';
  else if (g.coolInterrupted) dropNote = 'Readings were interrupted';
  else drop = Math.round(mean(g.bpm.slice(g.coolStart - 5, g.coolStart)) - mean(g.bpm.slice(g.coolStart + 55, g.coolStart + 60)));

  const outcome = g.phase !== 'cool' ? 'Ended early'
    : g.catches ? `Caught ${g.catches} time${g.catches > 1 ? 's' : ''}`
    : g.gap > START_GAP ? 'You escaped!' : 'Not caught, but no lead';
  const record = {
    id: g.date, date: g.date, demo: g.demo, age: g.age, level: g.level, low: g.low, high: g.high, plan: g.plan,
    endedEarly: early, outcome, catches: g.catches, finalGapM: Math.round(g.gap), seconds: g.bpm.length,
    average: Math.round(mean(g.bpm)), peak: g.peak,
    zoneSeconds: { below: Math.round(g.zoneSec.below), in: Math.round(g.zoneSec.in), above: Math.round(g.zoneSec.above) },
    coolDownDrop: drop, coolDownNote: dropNote, bpmPerSecond: g.bpm,
  };
  let note = 'Saved on this device only.';
  try { localStorage.setItem(STORE, JSON.stringify([record, ...loadHistory()])); }
  catch (e) { note = 'Could not save this workout: ' + e.message; }
  showResults(record, note);
}

function showResults(r, note) {
  show('results');
  $('outcome').textContent = r.outcome;
  $('resultMeta').textContent = `${r.demo ? 'DEMO data. ' : ''}${new Date(r.date).toLocaleString()}. ${cap(r.level)}, target ${r.low}–${r.high} bpm, ${clock(r.seconds)} recorded.`;
  $('stats').replaceChildren(...[
    [r.average + ' bpm', 'Average pulse'],
    [r.peak + ' bpm', 'Peak pulse'],
    [r.coolDownDrop === null ? '--' : r.coolDownDrop + ' bpm', 'Pulse drop in first minute of cool-down' + (r.coolDownNote ? '. ' + r.coolDownNote : '')],
    [r.finalGapM + ' m', 'Final monster distance'],
  ].map(([value, label]) => {
    const d = document.createElement('div');
    d.append(Object.assign(document.createElement('strong'), { textContent: value }), Object.assign(document.createElement('span'), { textContent: label }));
    return d;
  }));
  const most = Math.max(1, ...Object.values(r.zoneSeconds));
  $('zoneBars').replaceChildren(...[['below', 'Below'], ['in', 'In zone'], ['above', 'Above']].map(([k, label]) => {
    const row = document.createElement('div'), track = document.createElement('div'), bar = document.createElement('i');
    row.className = 'zbar';
    bar.style.cssText = `width:${r.zoneSeconds[k] / most * 100}%;background:var(--${k})`;
    track.append(bar);
    row.append(label, track, clock(r.zoneSeconds[k]));
    return row;
  }));
  $('saveNote').textContent = note;
  drawChart(r);
}

function drawChart(r) {
  const box = $('chart'), W = box.clientWidth, H = 300, L = 44, R = 10, T = 26, B = 30, d = r.bpmPerSecond;
  const lo = Math.floor((Math.min(r.low, ...d) - 5) / 20) * 20, hi = Math.ceil((Math.max(r.high, ...d) + 5) / 20) * 20;
  const px = i => L + i / Math.max(1, d.length - 1) * (W - L - R), py = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const add = (tag, attrs, text) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    svg.append(e);
    return e;
  };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Pulse chart. Average ${r.average}, peak ${r.peak} bpm.`);
  add('rect', { x: L, width: W - L - R, y: py(r.high), height: py(r.low) - py(r.high), fill: '#93e08a', opacity: .16 });
  for (let v = lo; v <= hi; v += hi - lo > 100 ? 40 : 20) {
    add('line', { x1: L, x2: W - R, y1: py(v), y2: py(v), stroke: '#5b4568', 'stroke-width': 1 });
    add('text', { x: L - 8, y: py(v) + 5, 'text-anchor': 'end' }, String(v));
  }
  add('text', { x: W - R - 6, y: py(r.high) + 17, 'text-anchor': 'end' }, 'Target zone');
  const every = [15, 30, 60, 120, 300, 600].find(s => d.length / s <= 8) || 600;
  for (let s = 0; s < d.length; s += every) add('text', { x: px(s), y: H - 8, 'text-anchor': s ? 'middle' : 'start' }, clock(s));
  let from = 0;
  for (const [name, len] of [['Warm-up', r.plan.warm], ['Chase', r.plan.chase], ['Cool-down', r.plan.cool]]) {
    if (from >= d.length) break;
    if (from) add('line', { x1: px(from), x2: px(from), y1: 6, y2: H - B, stroke: '#c9b6c4', 'stroke-width': 1 });
    if (px(Math.min(d.length - 1, from + len)) - px(from) > 75) add('text', { x: px(from) + 6, y: 17 }, name);
    from += len;
  }
  add('polyline', { points: d.map((v, i) => px(i).toFixed(1) + ',' + py(v).toFixed(1)).join(' '), fill: 'none', stroke: '#ffc65c', 'stroke-width': 2, 'stroke-linejoin': 'round' });
  const cross = add('line', { y1: T, y2: H - B, stroke: '#fdf1dc', 'stroke-width': 1, visibility: 'hidden' });
  const dot = add('circle', { r: 5, fill: '#ffc65c', stroke: '#21162e', 'stroke-width': 2, visibility: 'hidden' });
  const tip = Object.assign(document.createElement('div'), { id: 'tip', hidden: true });
  svg.onpointermove = e => {
    const b = svg.getBoundingClientRect(), i = clamp(Math.round(((e.clientX - b.left) * W / b.width - L) / (W - L - R) * (d.length - 1)), 0, d.length - 1);
    cross.setAttribute('x1', px(i)); cross.setAttribute('x2', px(i));
    dot.setAttribute('cx', px(i)); dot.setAttribute('cy', py(d[i]));
    for (const m of [cross, dot]) m.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.textContent = `${clock(i)}  ${d[i]} bpm`;
    tip.style.left = clamp(px(i) + 10, 0, W - 130) + 'px';
  };
  svg.onpointerleave = () => { tip.hidden = true; for (const m of [cross, dot]) m.setAttribute('visibility', 'hidden'); };
  box.replaceChildren(svg, tip);
}

// ---------- History ----------
function loadHistory() {
  try { const h = JSON.parse(localStorage.getItem(STORE)); return Array.isArray(h) ? h : []; }
  catch { return []; }
}
function renderHistory() {
  const all = loadHistory();
  $('historyNote').textContent = all.length ? 'Stored only on this device.' : 'No workouts yet.';
  $('historyWrap').hidden = !all.length;
  $('export').disabled = $('deleteAll').disabled = !all.length;
  $('history').replaceChildren(...all.map(r => {
    const tr = document.createElement('tr');
    for (const v of [new Date(r.date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + (r.demo ? ' (demo)' : ''), cap(r.level), clock(r.seconds), r.average, r.peak, r.outcome]) tr.insertCell().textContent = v;
    const view = Object.assign(document.createElement('button'), { className: 'alt', textContent: 'View', onclick: () => showResults(r, '') });
    const del = Object.assign(document.createElement('button'), {
      className: 'alt', textContent: 'Delete',
      onclick: () => {
        if (!confirm('Delete this workout?')) return;
        localStorage.setItem(STORE, JSON.stringify(loadHistory().filter(o => o.id !== r.id)));
        renderHistory();
      },
    });
    tr.insertCell().append(view, del);
    return tr;
  }));
}
async function exportHistory() {
  const name = `pulse-chase-${new Date().toLocaleDateString('sv')}.json`, text = JSON.stringify(loadHistory(), null, 1);
  if (window.nativeApp) {
    try { if (await window.nativeApp.saveFile(name, text)) $('historyNote').textContent = 'History exported.'; }
    catch (e) { $('historyNote').textContent = 'Export failed: ' + e; }
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------- Wiring ----------
$('connect').onclick = () => chooseBand(false);
$('connectAll').onclick = () => chooseBand(true);
$('demo').onclick = enterDemo;
$('demoOff').onclick = leaveDemo;
$('slider').oninput = () => { $('sliderOut').textContent = $('slider').value; };
$('age').oninput = $('level').onchange = () => { fillZone(); renderSetup(); };
$('low').oninput = $('high').oninput = $('length').onchange = renderSetup;
$('start').onclick = start;
$('end').onclick = $('pauseEnd').onclick = () => finish(true);
$('reconnect').onclick = reconnect;
$('rechoose').onclick = () => chooseBand(true);
$('again').onclick = () => { show('setup'); renderHistory(); renderSetup(); };
$('export').onclick = exportHistory;
$('deleteAll').onclick = () => {
  if (!confirm('Delete all workout history? This cannot be undone. Export first if you want a copy.')) return;
  localStorage.removeItem(STORE);
  renderHistory();
};
$('mute').onclick = () => {
  muted = !muted;
  $('mute').textContent = muted ? 'Sound off' : 'Sound on';
  $('mute').setAttribute('aria-pressed', muted);
};
addEventListener('beforeunload', e => { if (game) e.preventDefault(); });
$('sliderOut').textContent = $('slider').value;
if (!bluetooth) setStatus('This browser has no Web Bluetooth. Open this page in Chrome or Edge.');
fillZone();
renderHistory();
renderSetup();
