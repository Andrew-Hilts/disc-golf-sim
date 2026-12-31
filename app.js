/* Screen, game flow and the TechDisc connection. Rules and maths live in logic.js. */
const { FT, clamp, puttZones, puttsFor, validFlightNumbers, flightRequest, fromApi, rotate, findHoleOut, demoFlight } = Logic;
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const API = 'https://api.techdisc.com';
const HOLES = [[285, 3], [240, 3], [350, 3], [310, 3], [195, 3], [420, 4], [265, 3], [330, 3], [520, 4]]; // made-up holes: feet, par
const PUTT_FROM = 66, GIMME = 15; // feet
const STOCK = [['Putter', 3, 3, 0], ['Midrange', 5, 5, -1], ['Fairway driver', 7, 5, -1], ['Distance driver', 12, 5, -1]]
  .map(([name, speed, glide, turn]) => ({ name, flightNumbers: { speed, glide, turn, weight: 175 } }));

const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const cfg = { mode: 'field', fieldFt: 300, puttFt: 25, shotMin: 150, shotMax: 300, one: 15, two: 50, holes: 3, aimBar: true, flipDrag: false, ...load('dg-settings', {}) };
let discs = STOCK, busy = false, epoch = 0, round = null, target = 300, zones = null;
let path = null, clock = 0, landed = null;

// ---------- Settings ----------
function slider(host, label, get, set, min, max, step, fmt) {
  const l = document.createElement('label'), o = document.createElement('output'), i = document.createElement('input');
  Object.assign(i, { type: 'range', min, max, step, value: get() });
  o.textContent = fmt(get()); l.append(label, o, i); host.append(l);
  i.oninput = () => { set(+i.value); o.textContent = fmt(+i.value); };
}
const ft = (v) => `${Math.round(v)} ft`;
const opt = (host, label, key, min, max, step) =>
  slider(host, label, () => cfg[key], v => { cfg[key] = v; store('dg-settings', cfg); if (!busy) setup(); }, min, max, step, ft);
function drawSettings() {
  const s = $('settings'); s.replaceChildren();
  document.querySelectorAll('#modes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === cfg.mode));
  if (cfg.mode === 'field') opt(s, 'Distance to basket', 'fieldFt', 50, 500, 10);
  if (cfg.mode === 'putt') opt(s, 'Putt you are facing', 'puttFt', 15, 66, 1);
  if (cfg.mode === 'round') {
    const b = document.createElement('button'); b.textContent = `New ${cfg.holes}-hole round`; b.onclick = () => { newRound(); menu(false); };
    const c = document.createElement('button'); c.textContent = `Switch to ${cfg.holes === 3 ? 9 : 3}`;
    c.onclick = () => { cfg.holes = cfg.holes === 3 ? 9 : 3; store('dg-settings', cfg); newRound(); };
    s.append(b, ' ', c);
  }
  if (cfg.mode !== 'field') {
    opt(s, 'Shortest putting throw', 'shotMin', 60, 400, 5);
    opt(s, 'Longest putting throw', 'shotMax', 60, 400, 5);
  }
}
document.querySelectorAll('#modes button').forEach(b => b.onclick = () => {
  cfg.mode = b.dataset.mode; store('dg-settings', cfg);
  if (cfg.mode === 'round' && !round) newRound(); else cancel();
});
function cancel() { epoch++; queue = []; busy = false; $('result').textContent = ''; $('throw').disabled = false; drawSettings(); setup(); }
function newRound() { round = { n: cfg.holes, hole: 0, left: HOLES[0][0], strokes: 0, putt: null, scores: [] }; cancel(); }

// ---------- Menu and aim ----------
function menu(open) { $('menu').hidden = $('scrim').hidden = !open; $('menuBtn').setAttribute('aria-expanded', open); (open ? $('menuClose') : $('menuBtn')).focus(); }
$('menuBtn').onclick = () => menu(true);
$('menuClose').onclick = $('scrim').onclick = () => menu(false);
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('menu').hidden) menu(false); });
const nudge = (n) => { $('aim').value = +$('aim').value + n; $('aim').oninput(); };
$('aimL').onclick = () => nudge(-1); $('aimR').onclick = () => nudge(1);

// Drag the picture to aim. Like sliding a photo: drag left and you turn right.
let drag = null;
$('view').onpointerdown = (e) => { if (busy) return; drag = { id: e.pointerId, x: e.clientX, aim: +$('aim').value }; $('view').setPointerCapture(e.pointerId); };
$('view').onpointermove = (e) => {
  if (!drag || e.pointerId !== drag.id || busy) return;
  const r = $('view').getBoundingClientRect(), deg = (e.clientX - drag.x) / (Math.max(r.width, r.height) * 0.8) * 180 / Math.PI;
  $('aim').value = drag.aim + (cfg.flipDrag ? deg : -deg); $('aim').oninput();
};
$('view').onpointerup = $('view').onpointercancel = () => { drag = null; };

// Settings
const note = (host, text) => { const p = document.createElement('p'); p.className = 'fine'; p.textContent = text; host.append(p); };
function check(label, key, apply) {
  const l = document.createElement('label'), i = document.createElement('input'); l.className = 'check'; i.type = 'checkbox'; i.checked = cfg[key];
  i.onchange = () => { cfg[key] = i.checked; store('dg-settings', cfg); apply?.(); }; l.append(label, i); $('prefs').append(l); apply?.();
}
check('Show aim bar', 'aimBar', () => { $('aimBar').hidden = !cfg.aimBar; });
check('Reverse drag direction', 'flipDrag');
note($('prefs'), 'Putting zones for a 25 ft putt on a 200 ft throw. Longer putts shrink them, longer throws grow them.');
opt($('prefs'), 'One-putt zone', 'one', 5, 30, 1);
opt($('prefs'), 'Two-putt zone', 'two', 30, 90, 5);

// ---------- Game flow ----------
// Each putt gets a random throw distance in 5 ft steps. It stays the same until that putt is thrown.
let shotPick = null;
function puttShot() {
  const lo = Math.min(cfg.shotMin, cfg.shotMax), hi = Math.max(cfg.shotMin, cfg.shotMax);
  if (shotPick == null || shotPick < lo || shotPick > hi) shotPick = lo + 5 * Math.floor(Math.random() * ((hi - lo) / 5 + 1));
  return shotPick;
}
const roundOver = () => cfg.mode === 'round' && round.hole >= round.n;
function setup() {
  path = null; landed = null; clock = 0; zones = null;
  let title, sub;
  if (cfg.mode === 'field') { target = cfg.fieldFt; title = ft(target); sub = 'Throw it in'; }
  else {
    const p = cfg.mode === 'putt' ? cfg.puttFt : round.putt;
    if (cfg.mode === 'round' && roundOver()) { title = 'Round complete'; sub = `${total()} throws`; target = 200; }
    else if (p != null) {
      target = puttShot(); zones = puttZones(p, target, cfg.one, cfg.two); title = `${ft(p)} putt`;
      sub = `Throw ${ft(target)}. Within ${ft(zones.one)}: one putt. Within ${ft(zones.two)}: two.`;
    } else { target = round.left; title = `Hole ${round.hole + 1}, par ${HOLES[round.hole][1]}`; sub = `${ft(target)} to basket, throw ${round.strokes + 1}`; }
  }
  $('title').textContent = title; $('sub').textContent = sub; drawCard();
}
const total = () => round.scores.reduce((a, b) => a + b, 0);
function drawCard() {
  const c = $('card'); c.hidden = cfg.mode !== 'round'; if (c.hidden) return;
  const t = document.createElement('table'); t.innerHTML = '<tr><th>Hole<th>Feet<th>Par<th>Score';
  for (let i = 0; i < round.n; i++) { const r = t.insertRow(); [i + 1, ...HOLES[i], round.scores[i] ?? (i === round.hole ? round.strokes : '')].forEach(v => r.insertCell().textContent = v); }
  c.replaceChildren(t);
}
function finishHole() {
  const par = HOLES[round.hole][1], d = round.strokes - par, s = round.strokes;
  round.scores.push(s); round.hole++; round.strokes = 0; round.putt = null; round.left = HOLES[round.hole]?.[0];
  return `Hole score ${s} (${d === 0 ? 'par' : d > 0 ? `${d} over` : `${-d} under`})`;
}
function score(miss, holed) {
  const putts = zones && puttsFor(miss, zones, holed), word = ['', 'One putt', 'Two putts', 'Three putts'][putts || 0];
  if (cfg.mode === 'field') return holed ? 'In the basket!' : `${ft(miss)} from the basket`;
  if (cfg.mode === 'putt') return `${holed ? 'In the basket! ' : ''}${word}\n${ft(miss)} away`;
  if (round.putt != null) { round.strokes += putts; return `${word}\n${finishHole()}`; }
  round.strokes++;
  if (holed) return `In the basket!\n${finishHole()}`;
  if (miss <= GIMME) { round.strokes++; return `${ft(miss)} away, automatic make\n${finishHole()}`; }
  if (miss <= PUTT_FROM) { round.putt = miss; return `${ft(miss)} away, putt next`; }
  round.left = miss; return `${ft(miss)} left`;
}
const disc = () => discs[$('disc').selectedIndex] || discs[0];
async function play(shot, getPath) {
  if (busy || roundOver()) return;
  busy = true; const mine = ++epoch; $('throw').disabled = true; $('result').textContent = '';
  try {
    const raw = rotate(await getPath(), +$('aim').value);
    if (mine !== epoch) return;
    const hit = findHoleOut(raw, target / FT);
    const flown = hit ? [...raw.slice(0, hit.i), hit] : raw, end = flown.at(-1);
    showMetrics(shot, raw);
    path = flown; const start = performance.now();
    while (clock < end.t) { await sleep(16); if (mine !== epoch) return; clock = (performance.now() - start) / 1000; }
    clock = end.t; landed = end;
    const miss = hit ? 0 : Math.hypot(end.x, end.y - target / FT) * FT;
    if (zones) shotPick = null; // used: the next putt gets a new distance
    $('result').textContent = score(miss, !!hit); drawCard();
    await sleep(3500); if (mine !== epoch) return;
    $('result').textContent = '';
  } catch (e) {
    if (mine !== epoch) return;
    $('result').textContent = e.message; await sleep(3500); if (mine !== epoch) return; $('result').textContent = '';
  }
  busy = false; $('throw').disabled = false; setup();
}
function showMetrics(s, p) {
  const f = (v, u, d = 0) => Number.isFinite(v) ? v.toFixed(d) + u : 'n/a', e = p.at(-1);
  $('metrics').replaceChildren(...[['Speed', f(s.speedMph, ' mph', 1)], ['Spin', f(Math.abs(s.spinRpm), ' rpm')], ['Launch', f(s.launchAngle, '°', 1)],
    ['Hyzer', f(s.hyzerAngle, '°', 1)], ['Nose', f(s.noseAngle, '°', 1)], ['Wobble', f(s.wobble, '°', 1)], ['Distance', ft(Math.hypot(e.x, e.y) * FT)], ...(s.lateSec >= 10 ? [['Arrived', `${s.lateSec} s after throw`]] : [])]
    .map(([k, v]) => { const d = document.createElement('div'), a = document.createElement('small'), b = document.createElement('b'); a.textContent = k; b.textContent = v; d.append(a, b); return d; }));
}

// ---------- Test throws ----------
const demo = { speedMph: 55, launchAngle: 10, hyzerAngle: 10, noseAngle: 0, spinRpm: 1000, wobble: 0 };
[['Speed', 'speedMph', 20, 75, ' mph'], ['Launch', 'launchAngle', -5, 30, '°'], ['Hyzer', 'hyzerAngle', -30, 45, '°'], ['Nose', 'noseAngle', -10, 15, '°']]
  .forEach(([n, k, a, b, u]) => slider($('demo'), n, () => demo[k], v => demo[k] = v, a, b, 1, v => v + u));
$('throw').onclick = () => { menu(false); play({ ...demo }, async () => demoFlight(demo, disc().flightNumbers)); };
$('aim').oninput = () => { const a = +$('aim').value; $('aimOut').textContent = a ? `${Math.abs(a)}° ${a < 0 ? 'left' : 'right'}` : 'at basket'; };
function fillDiscs() { $('disc').replaceChildren(...discs.map(d => new Option(d.name || d.mold || 'Unnamed disc'))); }

// ---------- TechDisc ----------
let token = load('dg-token', ''), link = null;
function status(cls, text) { $('conn').className = 'conn ' + cls; $('conn').lastElementChild.textContent = text; }
async function call(p, signal, init = {}) {
  return fetch(API + p, { ...init, signal, headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
}
const problem = (s) => s === 401 ? 'Token is wrong or expired. Copy a new one from TechDisc.' : s === 403 ? 'TechDisc refused this token. Check that your Play plan is active.' : s === 429 ? 'TechDisc is limiting connections. This clears by itself within about two minutes.' : `TechDisc error ${s}`;
async function arm(signal) {
  const r = await call('/v2/time', signal);
  if (!r.ok) throw Object.assign(new Error(problem(r.status)), { status: r.status, retry: +r.headers.get('Retry-After') });
  return (await r.json()).time;
}
async function simulate(shot, signal) {
  const chosen = disc().flightNumbers;
  const r = await call('/v2/flights', signal, { method: 'POST', body: JSON.stringify(flightRequest(shot, chosen)) });
  if (!r.ok) throw new Error(r.status === 400 ? 'TechDisc could not simulate that throw. Try again.' : problem(r.status));
  return fromApi(await r.json());
}
// Throws can reach TechDisc a minute or more after they are made, so never skip ahead to "now".
// Listening carries on while a throw plays; anything that arrives waits its turn in the queue.
const LOOKBACK = 5 * 60 * 1000;
let queue = [], pumping = false, clockOffset = 0;
async function pump(signal) {
  if (pumping) return; pumping = true;
  try {
    while (queue.length && !signal.aborted) {
      while (busy) await sleep(100);
      if (signal.aborted) break;
      const shot = queue.shift(); if (!shot) break;
      if (Number.isFinite(shot.speedMph) && shot.speedMph < 10) {
        $('result').textContent = `Got your throw: ${shot.speedMph.toFixed(1)} mph\nTechDisc needs 10 mph or more to show a flight`; // stays up until the next throw
        if (queue.length) await sleep(2500);
        continue;
      }
      await play(shot, () => simulate(shot, signal));
    }
  } finally { pumping = false; if (signal.aborted && queue.length && link && !link.signal.aborted) pump(link.signal); }
}
async function connect() {
  link?.abort(); link = new AbortController(); const { signal } = link;
  status('', 'Connecting...');
  queue = [];
  let cursor = null, first = true; const seen = new Set();
  while (!signal.aborted) {
    try {
      if (first) {
        const l = await call('/v2/throws/latest', signal); // whatever is already there is old: don't replay it
        if (l.status === 200) seen.add((await l.json()).id);
        else if (l.status !== 204) throw Object.assign(new Error(problem(l.status)), { status: l.status, retry: +l.headers.get('Retry-After') });
      }
      if (cursor == null) { const now = await arm(signal); clockOffset = now - Date.now(); cursor = now - LOOKBACK; }
      if (first) {
        const r = await call('/v2/discs', signal);
        if (r.ok) { const mine = (await r.json()).filter(d => validFlightNumbers(d.flightNumbers)); discs = [...mine, ...STOCK]; fillDiscs(); }
        first = false; $('dlg').close();
      }
      status('on', 'TechDisc ready');
      const r = await call(`/v2/throws/latest/wait?after_time=${cursor}`, signal);
      if (r.status === 204) continue;
      if (r.status === 400 || r.status === 404) { cursor = null; await sleep(5000); continue; }
      if (!r.ok) throw Object.assign(new Error(problem(r.status)), { status: r.status, retry: +r.headers.get('Retry-After') });
      const shot = await r.json(); cursor = shot.throwTime; // continue from this throw, not from the current time
      if (seen.has(shot.id)) continue; seen.add(shot.id);
      shot.lateSec = Math.round((Date.now() + clockOffset - shot.throwTime) / 1000);
      queue.push(shot); pump(signal);
    } catch (e) {
      if (signal.aborted) return;
      if (e.status === 401 || e.status === 403) { status('bad', 'Reconnect TechDisc'); $('connErr').textContent = e.message; return; }
      status('bad', 'Retrying TechDisc...'); $('connErr').textContent = e.status ? e.message : 'Could not reach TechDisc. Retrying.';
      await sleep((e.retry || 5) * 1000);
    }
  }
}
$('conn').onclick = () => { $('token').value = ''; $('connErr').textContent = ''; $('dlg').showModal(); };
$('save').onclick = () => { const t = $('token').value.trim().replace(/^Bearer\s+/i, ''); if (!t) { $('connErr').textContent = 'Paste your token first.'; return; } token = t; store('dg-token', t); $('token').value = ''; $('connErr').textContent = ''; connect(); };
$('forget').onclick = () => { link?.abort(); token = ''; try { localStorage.removeItem('dg-token'); } catch {} discs = STOCK; fillDiscs(); status('', 'Connect TechDisc'); $('dlg').close(); };

// ---------- Drawing ----------
const view = $('view'), g = view.getContext('2d'), map = $('map'), m = map.getContext('2d');
function fit(c, ctx) { const r = c.getBoundingClientRect(), d = devicePixelRatio || 1, w = Math.round(r.width * d), h = Math.round(r.height * d); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } ctx.setTransform(d, 0, 0, d, 0, 0); return [r.width, r.height]; }
function discNow() {
  if (!path) return null; let i = path.findIndex(p => p.t >= clock); if (i < 0) return path.at(-1); if (!i) return path[0];
  const a = path[i - 1], b = path[i], k = (clock - a.t) / (b.t - a.t || 1);
  return { t: clock, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
}
let cam = { x: 0, y: -5, z: 2.2, yaw: 0, dist: 90 };
function frame() {
  requestAnimationFrame(frame);
  const [W, H] = fit(view, g), by = target / FT, d = discNow();
  const aim = +$('aim').value * Math.PI / 180, ax = Math.sin(aim), ay = Math.cos(aim);
  let want;
  if (d) { // follow behind the disc, keeping both disc and basket in view
    const u = Math.atan2(-d.x, Math.max(by - d.y, 12));
    want = { x: d.x - 9 * Math.sin(u), y: Math.min(d.y - 9 * Math.cos(u), by - 9), z: Math.max(2.2, d.z + 1.2) };
    const mx = d.x / 2 - want.x, my = (d.y + by) / 2 - want.y;
    want.yaw = Math.atan2(mx, my); want.dist = Math.hypot(mx, my);
  } else want = { x: -5 * ax, y: -5 * ay, z: 2.2, yaw: aim, dist: by }; // stand behind the tee, facing the aim line
  for (const k in cam) cam[k] += (want[k] - cam[k]) * (d ? 0.07 : 0.25);
  const yaw = cam.yaw, pitch = Math.atan2(1.5 - cam.z, cam.dist) + 0.04;
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch), F = Math.max(W, H) * 0.8;
  const toCam = (x, y, z) => { const a = x - cam.x, b = y - cam.y, c = z - cam.z, f = b * cy + a * sy; return [a * cy - b * sy, c * cp - f * sp, f * cp + c * sp]; };
  const scr = ([a, b, c]) => [W / 2 + F * a / c, H * 0.48 - F * b / c, F / c], NEAR = 0.5;
  const poly = (pts, fill, stroke) => {
    const q = pts.map(p => toCam(...p)), o = [];
    q.forEach((a, i) => { const b = q[(i + 1) % q.length]; if (a[2] > NEAR) o.push(a); if ((a[2] > NEAR) !== (b[2] > NEAR)) { const k = (NEAR - a[2]) / (b[2] - a[2]); o.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, NEAR]); } });
    if (o.length < 3) return; g.beginPath(); o.map(scr).forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 2; g.stroke(); }
  };
  const line = (pts, color, width) => { g.beginPath(); let on = false; for (const p of pts) { const c = toCam(...p); if (c[2] < NEAR) { on = false; continue; } const s = scr(c); on ? g.lineTo(s[0], s[1]) : g.moveTo(s[0], s[1]); on = true; } g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.stroke(); };
  const horizon = H * 0.48 + F * Math.tan(pitch);
  const sky = g.createLinearGradient(0, 0, 0, Math.max(1, horizon)); sky.addColorStop(0, '#4f93c4'); sky.addColorStop(1, '#d5e8ea');
  g.fillStyle = sky; g.fillRect(0, 0, W, H); g.fillStyle = '#4c8a4f'; g.fillRect(0, horizon, W, H);
  for (let i = -2; i < 50; i += 2) { const s = 50 / FT; poly([[-70, i * s, 0], [70, i * s, 0], [70, (i + 1) * s, 0], [-70, (i + 1) * s, 0]], '#549456'); } // stripes: 50 ft
  const ring = (r) => Array.from({ length: 48 }, (_, i) => [Math.cos(i * Math.PI / 24) * r, by + Math.sin(i * Math.PI / 24) * r, 0]);
  if (zones) { poly(ring(zones.two / FT), '#ffd16655', '#ffd166'); poly(ring(zones.one / FT), '#5fe08a77', '#c9ffda'); }
  else { poly(ring(66 / FT), null, '#ffffff66'); poly(ring(33 / FT), '#ffffff22', '#ffffffaa'); }
  poly([[-1, -1.5], [1, -1.5], [1, 1], [-1, 1]].map(([x, y]) => [x * ay + y * ax, y * ay - x * ax, 0]), '#8d9691');
  if (!d) for (let q = 2; q < by; q += 6) line([[ax * q, ay * q, .02], [ax * (q + 3), ay * (q + 3), .02]], '#fff', 3); // aim line
  const px = (y) => Math.max(1, F / Math.max(NEAR, toCam(0, y, 1)[2])), s = px(by);
  line([[0, by, 0], [0, by, 1.6]], '#dfe5e8', Math.max(2, s * 0.05));
  const hoop = (r, z, y = by, x = 0) => Array.from({ length: 21 }, (_, i) => [x + Math.cos(i * Math.PI / 10) * r, y + Math.sin(i * Math.PI / 10) * r, z]);
  for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; line([[Math.cos(a) * .28, by + Math.sin(a) * .28, 1.4], [0, by, .8]], '#cfd8dc', Math.max(.7, s * .01)); line([[Math.cos(a) * .33, by + Math.sin(a) * .33, .75], [Math.cos(a) * .33, by + Math.sin(a) * .33, .55]], '#cfd8dc', Math.max(.7, s * .012)); }
  line(hoop(.33, .75), '#eceff1', Math.max(1, s * .02)); line(hoop(.33, .55), '#eceff1', Math.max(1, s * .02)); poly(hoop(.3, 1.5), '#ffcf33'); line(hoop(.3, 1.42), '#ffcf33', Math.max(2, s * .09));
  if (d) {
    line([...path.filter(p => p.t < d.t), d].map(p => [p.x, p.y, p.z]), '#ff8a3dcc', 3);
    poly(hoop(.2, 0.01, d.y, d.x), '#0005'); poly(hoop(.18, d.z + .03, d.y, d.x), '#ff5a1f', '#fff');
  }
  const dd = Math.round(by * FT), lab = scr(toCam(0, by, 2.3)); if (!d) { g.fillStyle = '#fff'; g.font = '700 18px system-ui'; g.textAlign = 'center'; g.fillText(`${dd} ft`, lab[0], lab[1]); }
  if (!d && aim) { const e = scr(toCam(ax * by, ay * by, 0)); g.fillStyle = '#fff'; g.font = '700 18px system-ui'; g.textAlign = 'center'; g.fillText(`Aiming ${$('aimOut').textContent}`, e[0], e[1] + 44); }
  // Overhead map
  const [mw, mh] = fit(map, m); m.clearRect(0, 0, mw, mh); const far = Math.max(by, ...(path || []).map(p => p.y)) + 12, k = Math.min((mh - 24) / far, 4), X = x => mw / 2 + x * k, Y = y => mh - 14 - y * k;
  const dot = (x, y, r, c) => { m.beginPath(); m.arc(X(x), Y(y), r, 0, 7); m.fillStyle = c; m.fill(); };
  (zones ? [[zones.two, '#ffd16655'], [zones.one, '#5fe08a99']] : [[66, '#fff1'], [33, '#fff2']]).forEach(([r, c]) => dot(0, by, r / FT * k, c));
  const a = +$('aim').value * Math.PI / 180; m.setLineDash([4, 5]); m.strokeStyle = '#fff8'; m.beginPath(); m.moveTo(X(0), Y(0)); m.lineTo(X(Math.sin(a) * by), Y(Math.cos(a) * by)); m.stroke(); m.setLineDash([]);
  if (d) { m.strokeStyle = '#ff8a3d'; m.lineWidth = 2; m.beginPath(); m.moveTo(X(0), Y(0)); path.filter(p => p.t < d.t).forEach(p => m.lineTo(X(p.x), Y(p.y))); m.lineTo(X(d.x), Y(d.y)); m.stroke(); dot(d.x, d.y, 4, '#ff8a3d'); }
  dot(0, by, 4, '#ffcf33'); dot(0, 0, 4, '#fff');
}
fillDiscs(); $('disc').selectedIndex = 1; $('aim').oninput();
if (!['field', 'putt', 'round'].includes(cfg.mode)) cfg.mode = 'field';
if (cfg.mode === 'round') newRound(); else { drawSettings(); setup(); }
frame(); if (token) connect();
