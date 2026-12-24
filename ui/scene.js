'use strict';
// Draws the chase and runs the jump prompts. Reads the shared `game` state; never changes the monster distance.

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const TAU = Math.PI * 2;
const AIR_S = .7;                 // time the runner spends in the air
const LEAD_S = 4;                 // an obstacle is created this long before it reaches the runner
let stride = 0, scroll = 0, shownGap = START_GAP, lastFrame = 0, life = 0;
let effort = 0, menace = 0, fatigue = 0;                     // 0..1, eased so poses blend
let jumps = { wait: 8, items: [], bits: [], dust: [], said: 0 };

const ease = (from, to, dt, rate) => from + (to - from) * Math.min(1, dt * rate);
const mix = (a, b, t) => a + (b - a) * t;

function resetScene() {
  shownGap = START_GAP;
  effort = menace = fatigue = 0;
  jumps = { wait: 8, items: [], bits: [], dust: [], said: 0 };
}

// ---------- Jump prompts ----------
function jumpsAllowed() {
  return game.jumps && game.phase === 'chase' && game.zone !== 'above'
    && rawBpm <= game.high && game.t >= game.caughtUntil;
}

function updateJumps(dt) {
  const j = jumps;
  for (const o of j.items) o.eta -= dt;
  if (!jumpsAllowed()) {          // never ask for a jump while the player should ease off
    j.items = j.items.filter(o => o.eta < AIR_S / 2);
    j.wait = Math.max(j.wait, 6);
  } else if (!j.items.some(o => o.eta > -AIR_S)) {
    j.wait -= dt;
    if (j.wait <= 0 && game.plan.chase - game.phaseT > LEAD_S + 2) {
      j.items.push({ eta: LEAD_S, kind: Math.random() < .5 ? 'barrier' : 'crate' });
      j.wait = game.zone === 'below' ? 5 + Math.random() * 3 : 8 + Math.random() * 6;
      j.said = 4;
    }
  }
  const count = jumpCount();
  if (count !== null && count < j.said) { j.said = count; cue(count ? 'tick' : 'jump'); }
  j.items = j.items.filter(o => o.eta > -12);
}

// 3, 2, 1, then 0 for "JUMP!". null when there is nothing to announce.
function jumpCount() {
  const o = jumps.items.find(o => o.eta > -AIR_S / 2);
  if (!o) return null;
  const n = Math.max(0, Math.ceil(o.eta - AIR_S / 2));
  return n <= 3 ? n : null;
}

function airPhase() {             // 0..1 through the jump, or null on the ground
  const o = jumps.items.find(o => Math.abs(o.eta) < AIR_S / 2);
  return o ? .5 - o.eta / AIR_S : null;
}

// ---------- Frame loop ----------
function frame(now) {
  requestAnimationFrame(frame);
  if (!game) return;
  const dt = Math.min(.1, (now - lastFrame) / 1000);
  lastFrame = now;
  const c = $('scene'), ratio = devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  if (!W || !H) return;
  if (c.width !== Math.round(W * ratio) || c.height !== Math.round(H * ratio)) {
    c.width = Math.round(W * ratio);
    c.height = Math.round(H * ratio);
  }
  const s = H * .56, chase = game.phase === 'chase';
  if (game.paused) {              // drop pending prompts so none fires the moment play resumes
    jumps.items = [];
    jumps.wait = 8;
  } else {
    life += dt;
    effort = ease(effort, chase ? 1 : 0, dt, 2);
    menace = ease(menace, chase && game.verdict.gaining ? 1 : 0, dt, 2);
    fatigue = ease(fatigue, game.zone === 'above' ? 1 : 0, dt, 2);
    const pace = mix(.62, 1, effort) * mix(1, .8, fatigue);
    stride += dt * pace * 1.4 * (airPhase() === null ? 1 : .35);
    if (!reduced.matches) scroll += dt * pace * s * 1.75;
    shownGap = ease(shownGap, game.gap, dt, 3);
    updateJumps(dt);
  }
  const x = c.getContext('2d');
  x.setTransform(ratio, 0, 0, ratio, 0, 0);
  drawScene(x, W, H, s, game.paused ? 0 : dt);
}

function drawScene(x, W, H, s, dt) {
  const ground = H * .82, runnerX = W * .62;
  const monsterX = runnerX - s * .42 - (runnerX - s * .85) * clamp(shownGap / MAX_GAP, 0, 1) * .95;
  const sky = x.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#4a2a5e');
  sky.addColorStop(.75, '#e2725b');
  sky.addColorStop(1, '#ffc65c');
  x.fillStyle = sky;
  x.fillRect(0, 0, W, H);
  disc(x, W * .4, H * .52, H * .2, '#ffe3a0');
  hills(x, W, ground, H * .30, scroll * .06, '#7d3f66');
  hills(x, W, ground, H * .17, scroll * .2, '#54305a');
  x.fillStyle = '#21162e';
  x.fillRect(0, ground, W, H - ground);
  x.fillStyle = '#ffc65c';
  for (let i = -(scroll % 120); i < W; i += 120) x.fillRect(i, ground + (H - ground) * .5, 60, Math.max(3, H * .012));

  if (!reduced.matches) {
    const speed = s * 1.75;
    for (const o of jumps.items) {
      const ox = runnerX + o.eta * speed;
      if (!o.smashed && ox < monsterX + s * .3) { o.smashed = true; burst(ox, ground - s * .1, s); }
      if (!o.smashed && ox < W + s) drawObstacle(x, ox, ground, s, o.kind);
    }
  }
  particles(x, ground, s, dt);
  drawMonster(x, monsterX, ground, s);
  drawRunner(x, runnerX, ground, s);
  drawPrompt(x, W, H);
}

function drawPrompt(x, W, H) {
  const n = jumpCount();
  if (n === null) return;
  const text = n ? String(n) : 'JUMP!', size = Math.min(H * .36, W * .12), cx = W * .83, cy = H * .34;
  x.font = `700 ${size}px Bahnschrift, "Segoe UI", sans-serif`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineJoin = 'round';
  x.lineWidth = size * .16;
  x.strokeStyle = '#21162e';
  x.fillStyle = n ? '#fdf1dc' : '#93e08a';
  x.strokeText(text, cx, cy);
  x.fillText(text, cx, cy);
  if (n) {
    x.font = `700 ${size * .42}px Bahnschrift, "Segoe UI", sans-serif`;
    x.lineWidth = size * .1;
    x.strokeText('Jump in', cx, cy - size * .66);
    x.fillText('Jump in', cx, cy - size * .66);
  }
  x.textAlign = 'start';
  x.textBaseline = 'alphabetic';
}

// ---------- Scenery ----------
function disc(x, cx, cy, r, color) { x.fillStyle = color; x.beginPath(); x.arc(cx, cy, r, 0, TAU); x.fill(); }
function oval(x, cx, cy, rx, ry, color, turn = 0) { x.fillStyle = color; x.beginPath(); x.ellipse(cx, cy, rx, ry, turn, 0, TAU); x.fill(); }

function hills(x, W, base, height, offset, color) {
  x.fillStyle = color;
  x.beginPath();
  x.moveTo(0, base);
  for (let px = 0; px <= W + 12; px += 12) {
    const u = (px + offset) / 150;
    x.lineTo(px, base - height * (.55 + .28 * Math.sin(u) + .17 * Math.sin(u * 2.3 + 1)));
  }
  x.lineTo(W, base);
  x.fill();
}

function drawObstacle(x, ox, ground, s, kind) {
  oval(x, ox, ground + s * .01, s * .19, s * .025, 'rgba(0,0,0,.35)');
  if (kind === 'crate') {
    const w = s * .24;
    x.fillStyle = '#b9773f'; x.fillRect(ox - w / 2, ground - w, w, w);
    x.strokeStyle = '#6d3f22'; x.lineWidth = s * .022; x.lineJoin = 'miter';
    x.strokeRect(ox - w / 2, ground - w, w, w);
    x.beginPath(); x.moveTo(ox - w / 2, ground - w); x.lineTo(ox + w / 2, ground); x.moveTo(ox + w / 2, ground - w); x.lineTo(ox - w / 2, ground); x.stroke();
    return;
  }
  const w = s * .32, h = s * .11, top = ground - s * .25;
  x.fillStyle = '#fdf1dc';
  for (const side of [-1, 1]) x.fillRect(ox + side * w * .36 - s * .015, top, s * .03, s * .25);
  x.save();
  x.beginPath(); x.rect(ox - w / 2, top, w, h); x.clip();
  x.fillRect(ox - w / 2, top, w, h);
  x.fillStyle = '#d8434e';
  for (let i = -1; i < 5; i++) {
    const sx = ox - w / 2 + i * w * .28;
    x.beginPath(); x.moveTo(sx, top + h); x.lineTo(sx + w * .14, top + h); x.lineTo(sx + w * .3, top); x.lineTo(sx + w * .16, top); x.fill();
  }
  x.restore();
}

function burst(px, py, s) {
  for (let i = 0; i < 12; i++) {
    jumps.bits.push({ x: px, y: py, vx: (Math.random() - .2) * s * 2, vy: -Math.random() * s * 2.4, a: Math.random() * 6, age: 0, r: s * (.02 + Math.random() * .04) });
  }
}
function puff(px, s) {
  if (!reduced.matches && jumps.dust.length < 30) jumps.dust.push({ x: px, age: 0, r: s * (.03 + Math.random() * .03) });
}
function particles(x, ground, s, dt) {
  for (const b of jumps.bits) {
    b.age += dt; b.vy += s * 6 * dt; b.x += b.vx * dt; b.y = Math.min(ground, b.y + b.vy * dt); b.a += dt * 9;
    x.save(); x.translate(b.x, b.y); x.rotate(b.a); x.fillStyle = '#d99a5b'; x.fillRect(-b.r, -b.r / 2, b.r * 2, b.r); x.restore();
  }
  for (const d of jumps.dust) {
    d.age += dt; d.x -= s * 1.2 * dt;
    x.globalAlpha = Math.max(0, .45 * (1 - d.age / .5));
    disc(x, d.x, ground - d.age * s * .12, d.r * (1 + d.age * 3), '#fdd9b0');
    x.globalAlpha = 1;
  }
  jumps.bits = jumps.bits.filter(b => b.age < 1);
  jumps.dust = jumps.dust.filter(d => d.age < .5);
}

// ---------- Run cycle ----------
// Angles are measured from straight down; positive swings forward. Eight poses per stride, starting at foot contact.
const THIGH = [.50, .22, -.15, -.52, -.42, .20, .82, .85];
const KNEE  = [.18, .42, .32, .22, 1.15, 1.85, 1.45, .55];
function sample(track, phase) {   // Catmull-Rom between poses, so joints never snap
  const n = track.length, p = (phase % 1 + 1) % 1 * n, i = Math.floor(p), t = p - i;
  const [a, b, c, d] = [-1, 0, 1, 2].map(k => track[(i + k + n) % n]);
  return b + .5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
const along = (p, angle, len) => ({ x: p.x + Math.sin(angle) * len, y: p.y + Math.cos(angle) * len });

function legPose(phase, amount, air, tuck) {
  const thigh = mix(sample(THIGH, phase) * amount, tuck[0], air);
  const shin = thigh - mix(sample(KNEE, phase) * mix(.65, 1, amount), tuck[1], air);
  return { thigh, shin, foot: shin + Math.PI / 2 - mix(clamp(shin * -.35, 0, .5), .5, air) };
}
function legPoints(hip, pose, thighLen, shinLen, footLen) {
  const knee = along(hip, pose.thigh, thighLen), ankle = along(knee, pose.shin, shinLen);
  return { hip, knee, ankle, toe: along(ankle, pose.foot, footLen) };
}

function taper(x, a, b, wa, wb, color) {   // a limb segment that narrows, with round ends
  const angle = Math.atan2(b.y - a.y, b.x - a.x), nx = -Math.sin(angle), ny = Math.cos(angle);
  x.fillStyle = color;
  x.beginPath();
  x.arc(a.x, a.y, wa, angle + Math.PI / 2, angle - Math.PI / 2);
  x.lineTo(b.x - nx * wb, b.y - ny * wb);
  x.arc(b.x, b.y, wb, angle - Math.PI / 2, angle + Math.PI / 2);
  x.closePath();
  x.fill();
}

// ---------- Runner ----------
let runnerStep = 0;
function drawRunner(x, px, ground, s) {
  const p = airPhase(), air = p === null ? 0 : Math.sin(Math.PI * p) ** .6, height = p === null ? 0 : 4 * p * (1 - p) * s * .42;
  const amount = mix(.72, 1, effort) * mix(1, .85, fatigue);
  const T = s * .23, C = s * .23, F = s * .085;
  const near = legPose(stride, amount, air, [1.25, 1.75]), far = legPose(stride + .5, amount, air, [.55, 1.35]);
  const origin = { x: 0, y: 0 };
  const deepest = Math.max(...[near, far].flatMap(l => { const q = legPoints(origin, l, T, C, F); return [q.ankle.y, q.toe.y]; }));
  const hop = Math.abs(Math.sin(stride * TAU + .5)) * s * .02;
  // The lower foot decides the hip height, so the planted foot stays on the road.
  const hip = { x: px, y: ground - s * .03 - mix(deepest, s * .4, air) - hop - height };
  const step = Math.floor(stride * 2);
  if (step !== runnerStep) { runnerStep = step; if (!air && effort > .5) puff(px - s * .05, s); }

  const lean = mix(.10, .17, effort) + fatigue * .14 - air * .05;
  const neck = along(hip, Math.PI - lean, s * .31), shoulder = along(hip, Math.PI - lean, s * .265);
  oval(x, px + s * .03, ground + s * .012, s * (.17 - height / s * .12), s * .022, 'rgba(0,0,0,.35)');

  const leg = (pose, skin, shorts, shoe) => {
    const q = legPoints(hip, pose, T, C, F);
    taper(x, q.knee, q.ankle, s * .042, s * .024, skin);
    taper(x, q.hip, q.knee, s * .062, s * .043, skin);
    taper(x, q.hip, along(hip, pose.thigh, T * .62), s * .07, s * .062, shorts);
    taper(x, along(q.ankle, pose.foot + Math.PI, s * .02), q.toe, s * .03, s * .021, shoe);
  };
  const arm = (phase, skin, sleeve) => {
    const swing = Math.sin(phase * TAU) * .85 * amount * mix(1, .6, fatigue);
    const upper = mix(swing - .12, 2.0, air), fore = upper + mix(1.55 - swing * .25 - fatigue * .7, .7, air);
    const elbow = along(shoulder, upper, s * .145), hand = along(elbow, fore, s * .125);
    taper(x, elbow, hand, s * .029, s * .021, skin);
    taper(x, shoulder, elbow, s * .036, s * .028, skin);
    taper(x, shoulder, along(shoulder, upper, s * .07), s * .043, s * .04, sleeve);
    disc(x, hand.x, hand.y, s * .03, skin);
  };

  // An arm swings opposite to the leg on the same side.
  arm(stride + .75, '#bd7d57', '#c9b79c');
  leg(far, '#bd7d57', '#8c2237', '#b9a88f');
  taper(x, hip, shoulder, s * .066, s * .085, '#fdf1dc');
  taper(x, along(hip, Math.PI - lean, s * .02), hip, s * .068, s * .068, '#c8324a');
  taper(x, along(shoulder, Math.PI / 2, -s * .035), along(hip, Math.PI - lean, s * .1), s * .02, s * .018, '#e6d3b4');
  leg(near, '#e8a77c', '#c8324a', '#fdf1dc');
  arm(stride + .25, '#e8a77c', '#fdf1dc');

  // Head: glances back while the monster is gaining from behind.
  const back = menace * (1 - fatigue) * (Math.sin(life * 1.6) > .2 ? 1 : 0);
  const head = along(neck, Math.PI - lean * .5, s * .095), r = s * .088, look = back ? -1 : 1;
  taper(x, neck, head, s * .034, s * .034, '#d3936a');
  disc(x, head.x, head.y, r, '#e8a77c');
  x.fillStyle = '#3b2320';
  x.beginPath(); x.arc(head.x, head.y - r * .12, r * 1.06, Math.PI * (back ? .98 : .9), Math.PI * (back ? 2.1 : 2.02)); x.fill();
  const flick = Math.sin(stride * TAU * 2) * .25;
  for (let i = 0; i < 3; i++) taper(x, { x: head.x - r * .75, y: head.y - r * (.55 - i * .3) }, { x: head.x - r * (1.45 - i * .12), y: head.y - r * (.5 - i * .36 + flick) }, r * .24, r * .05, '#3b2320');
  x.strokeStyle = '#c8324a'; x.lineWidth = r * .3; x.lineCap = 'round';
  x.beginPath(); x.moveTo(head.x - r * .92, head.y - r * .3); x.lineTo(head.x + r * .92, head.y - r * .36); x.stroke();
  taper(x, { x: head.x + look * r * .85, y: head.y + r * .12 }, { x: head.x + look * r * 1.12, y: head.y + r * .2 }, r * .15, r * .1, '#e8a77c');
  oval(x, head.x + look * r * .5, head.y + r * .04, r * .11, r * (back ? .2 : .15), '#21162e');
  const mouth = Math.max(fatigue, back, air * .8);
  oval(x, head.x + look * r * .52, head.y + r * .55, r * .2, r * (.05 + mouth * .15), '#7a2432');
  if (fatigue > .3) {
    for (let i = 0; i < 4; i++) {
      const t = (life * 1.3 + i / 4) % 1;
      x.globalAlpha = (1 - t) * fatigue;
      disc(x, head.x - r * (.9 + t * 1.8), head.y - r * (.5 + Math.sin(t * 3 + i) * .7), r * .15, '#c9ecff');
    }
    x.globalAlpha = 1;
  }
}

// ---------- Monster ----------
let monsterStep = 0;
function drawMonster(x, px, ground, s) {
  const FUR = '#2aa190', DARK = '#17665f', PALE = '#a6e3c4', BONE = '#fdf1dc';
  const asleep = game.phase === 'warm', resting = game.phase !== 'chase';
  const r = s * .3, beat = stride * .85, breath = Math.sin(life * (asleep ? 1.6 : 4));
  const L = r * .42;
  const near = legPose(beat, 1.05, 0, [0, 0]), far = legPose(beat + .5, 1.05, 0, [0, 0]);
  const deepest = Math.max(...[near, far].flatMap(l => { const q = legPoints({ x: 0, y: 0 }, l, L, L, r * .3); return [q.ankle.y, q.toe.y]; }));
  const bounce = resting ? 0 : Math.abs(Math.sin(beat * TAU + .4)) * r * .22;
  const squash = resting ? breath * .025 : Math.cos(beat * TAU * 2 + .8) * .06;
  const hipY = resting ? ground - r * .12 : ground - r * .1 - deepest - bounce;
  const tilt = resting ? 0 : .12 + menace * .12 + Math.sin(beat * TAU * 2) * .04;
  const step = Math.floor(beat * 2);
  if (step !== monsterStep) { monsterStep = step; if (!resting) { puff(px, s * 1.6); puff(px - r * .4, s * 1.4); } }

  oval(x, px, ground + s * .014, r * 1.15 - bounce * .4, s * .03, 'rgba(0,0,0,.4)');
  const leg = (pose, side, color) => {
    if (resting) { taper(x, { x: px + side * r * .55, y: ground - r * .16 }, { x: px + side * r * .55 + r * .4, y: ground - r * .14 }, r * .2, r * .16, color); return; }
    const q = legPoints({ x: px + side * r * .2, y: hipY }, pose, L, L, r * .3);
    taper(x, q.hip, q.knee, r * .3, r * .2, color);
    taper(x, q.knee, q.ankle, r * .2, r * .15, color);
    taper(x, q.ankle, q.toe, r * .16, r * .13, color);
    for (let i = -1; i <= 1; i++) disc(x, q.toe.x + r * .1, q.toe.y + i * r * .07, r * .05, BONE);
  };
  leg(far, .6, DARK);

  x.save();
  x.translate(px, hipY - r * .75);
  x.rotate(tilt);
  x.scale(1 - squash, 1 + squash);

  // Tail follows the body with a delay.
  let tail = { x: -r * .8, y: r * .45 };
  for (let i = 0; i < 5; i++) {
    const next = along(tail, -1.75 - i * .16 + Math.sin((resting ? life * .5 : beat) * TAU - i * .7) * .3, r * .24);
    taper(x, tail, next, r * (.2 - i * .03), r * (.17 - i * .03), DARK);
    tail = next;
  }

  const arm = (phase, y, color) => {
    const run = Math.sin(phase * TAU) * .8, reach = 1.65 + Math.sin(phase * TAU * 2) * .22;
    const a = resting ? 1.0 : mix(run + .2, reach, menace), from = { x: y > 0 ? -r * .12 : r * .3, y };
    const elbow = along(from, a, r * (resting ? .3 : .42)), hand = along(elbow, a + (resting ? .2 : mix(1.2, .35, menace)), r * .42);
    taper(x, from, elbow, r * .2, r * .16, color);
    taper(x, elbow, hand, r * .16, r * .19, color);
    for (let i = -1; i <= 1; i++) {
      const dir = a + (resting ? .2 : mix(1.2, .35, menace)) + i * .45;
      taper(x, along(hand, dir, r * .15), along(hand, dir, r * .36), r * .055, r * .008, BONE);
    }
  };
  arm(beat + .75, -r * .05, DARK);

  const horn = (hx, lean) => {
    x.fillStyle = BONE;
    x.beginPath(); x.moveTo(hx - r * .17, -r * .82);
    x.quadraticCurveTo(hx - r * .22, -r * 1.3, hx + lean, -r * 1.55);
    x.quadraticCurveTo(hx + r * .16, -r * 1.2, hx + r * .17, -r * .82); x.fill();
  };
  horn(-r * .28, -r * .28);
  horn(r * .52, r * .22);

  // Fur: tufts sweep backwards and ripple as it moves.
  const tufts = 26, blow = resting ? .04 : .13;
  const edge = (a, k) => ({ x: Math.cos(a) * r * k, y: Math.sin(a) * r * 1.06 * k });
  x.fillStyle = FUR;
  x.beginPath();
  for (let i = 0; i <= tufts; i++) {
    const a = i / tufts * TAU, base = edge(a, .97), mid = a - TAU / tufts / 2;
    if (!i) { x.moveTo(base.x, base.y); continue; }
    const tip = edge(mid, 1.12 + Math.sin(life * 7 + i * 1.9) * .025);
    x.quadraticCurveTo(tip.x - r * blow, tip.y, base.x, base.y);
  }
  x.fill();
  oval(x, r * .3, r * .5, r * .5, r * .42, PALE, -.25);
  for (let i = 0; i < 3; i++) taper(x, { x: -r * .82, y: r * (-.42 + i * .34) }, { x: -r * .42, y: r * (-.36 + i * .32) }, r * .02, r * .07, DARK);

  // Face
  const blink = !resting && life % 3.4 < .12;
  for (const [ex, er] of [[.12, .24], [.62, .2]]) {
    const cx = r * ex, cy = -r * .4;
    if (resting || blink) {
      x.strokeStyle = '#0f3b38'; x.lineWidth = r * .07; x.lineCap = 'round';
      x.beginPath(); x.arc(cx, cy - r * .02, r * er * .75, .3, Math.PI - .3); x.stroke();
      continue;
    }
    disc(x, cx, cy, r * er, BONE);
    disc(x, cx + r * er * .4, cy + r * er * .12, r * er * .5, '#21162e');
    disc(x, cx + r * er * .55, cy - r * er * .1, r * er * .16, BONE);
    const dir = ex < .4 ? 1 : -1, drop = r * (.02 + menace * .12);      // brows angle down as it closes in
    taper(x, { x: cx - dir * r * er, y: cy - r * er * 1.05 }, { x: cx + dir * r * er * .9, y: cy - r * er * .95 + drop }, r * .06, r * .07, DARK);
  }
  const near01 = 1 - clamp(shownGap / MAX_GAP, 0, 1);
  const chomp = asleep ? .06 + breath * .02 : resting ? .2 + breath * .05 : .16 + near01 * .12 + menace * .1 + Math.sin(beat * TAU * 2) * .06;
  const mx = r * .42, my = r * .14;
  x.save();
  x.beginPath(); x.ellipse(mx, my, r * .47, r * chomp, .06, 0, TAU);
  x.fillStyle = '#6b1730'; x.fill(); x.clip();
  oval(x, mx + r * .05, my + r * chomp * .8, r * .3, r * chomp * .55, '#ee6b78');
  if (!asleep) {
    x.fillStyle = BONE;
    for (let i = -2; i <= 2; i++) {
      const tx = mx + i * r * .18;
      x.beginPath(); x.moveTo(tx - r * .09, my - r * chomp * 1.1); x.lineTo(tx + r * .09, my - r * chomp * 1.1); x.lineTo(tx, my - r * chomp * .25); x.fill();
      x.beginPath(); x.moveTo(tx - r * .02, my + r * chomp * 1.1); x.lineTo(tx + r * .14, my + r * chomp * 1.1); x.lineTo(tx + r * .06, my + r * chomp * .5); x.fill();
    }
  }
  x.restore();
  if (resting && !asleep) taper(x, { x: mx + r * .1, y: my + r * .12 }, { x: mx + r * .14, y: my + r * (.4 + breath * .04) }, r * .12, r * .1, '#ee6b78');
  arm(beat + .25, r * .42, FUR);
  x.restore();
  leg(near, resting ? -.3 : -.2, FUR);

  if (asleep) {
    x.fillStyle = BONE;
    for (let i = 0; i < 3; i++) {
      const t = (life * .35 + i / 3) % 1;
      x.globalAlpha = Math.sin(t * Math.PI);
      x.font = `700 ${s * (.08 + t * .1)}px Bahnschrift, sans-serif`;
      x.fillText('z', px + r * (.8 + t * .7 + Math.sin(t * 6) * .1), ground - r * (1.7 + t * 1.1));
    }
    x.globalAlpha = 1;
  }
}

requestAnimationFrame(frame);
