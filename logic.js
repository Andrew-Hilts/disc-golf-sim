// Pure game rules and flight maths. No screen or network code in here.
// Positions are metres: x = right, y = toward the basket, z = up.
(function (root) {
  const FT = 3.28084;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---- Putting rules ----
  // Zones are set for a 25 ft putt played as a 200 ft throw. Longer putts shrink them; longer throws grow them.
  function puttZones(puttFt, throwFt = 200, oneAt25 = 15, twoAt25 = 50) {
    const k = (25 / Math.max(puttFt, 1)) * (throwFt / 200);
    const one = clamp(oneAt25 * k, 4, 60);
    return { one, two: Math.max(one + 5, clamp(twoAt25 * k, 10, 200)) };
  }
  function puttsFor(missFt, zones, holed) {
    if (holed || missFt <= zones.one) return 1;
    return missFt <= zones.two ? 2 : 3;
  }

  // ---- TechDisc API helpers ----
  function validFlightNumbers(f) {
    const ok = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
    return !!f && ok(f.speed, 0, 14) && ok(f.glide, 1, 6) && ok(f.turn, -4, 3) && ok(f.weight, 135, 180);
  }
  function flightRequest(shot, f) {
    return {
      speedMph: shot.speedMph, spinRpm: shot.spinRpm, launchAngle: shot.launchAngle,
      ...(shot.releaseState ? { releaseState: shot.releaseState }
        : { hyzerAngle: shot.hyzerAngle, noseAngle: shot.noseAngle, wobble: shot.wobble ?? 0 }),
      ...(typeof shot.upsideDown === 'boolean' ? { upsideDown: shot.upsideDown } : {}),
      flightNumbers: { speed: f.speed, glide: f.glide, turn: f.turn, weight: f.weight },
      maxVerticalDrop: 1, // same release height as the TechDisc app
    };
  }
  // API positions are [north, west, up]
  const fromApi = (flight) => flight.t.map((t, i) => ({ t, x: -flight.p[i][1], y: flight.p[i][0], z: flight.p[i][2] }));

  function rotate(path, deg) { // positive = aim right
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    return path.map(p => ({ ...p, x: p.x * c + p.y * s, y: p.y * c - p.x * s }));
  }

  // Chains sit about 0.75-1.4 m high. 0.4 m allows for chain radius plus the disc.
  function findHoleOut(path, basketY) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 0.1));
      for (let j = 0; j <= n; j++) {
        const k = j / n, x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k, z = a.z + (b.z - a.z) * k;
        if (z >= 0.75 && z <= 1.4 && Math.hypot(x, y - basketY) <= 0.4) return { i, t: a.t + (b.t - a.t) * k, x, y, z };
      }
    }
    return null;
  }

  // ---- Demo flight: a rough spinning-disc model, only for on-screen test throws ----
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function demoFlight(shot, f) {
    const R = Math.PI / 180, m = f.weight / 1000, area = 0.0353, dia = 0.212, I = 0.0012;
    const w = shot.spinRpm * Math.PI / 30, L = shot.launchAngle * R;
    let v = [0, Math.cos(L), Math.sin(L)].map(c => c * shot.speedMph * 0.44704);
    const pitch = (shot.launchAngle + shot.noseAngle) * R, h = shot.hyzerAngle * R * Math.sign(w);
    const up = [0, -Math.sin(pitch), Math.cos(pitch)];
    let n = unit(add(up.map(c => c * Math.cos(h)), [-1, 0, 0], Math.sin(h)));
    let p = [0, 0, 1];
    const cd0 = 0.085 - 0.003 * f.speed, cl0 = 0.05 + 0.025 * f.glide, cm0 = -0.003 + 0.004 * f.turn;
    const dt = 0.005, out = [{ t: 0, x: 0, y: 0, z: 1 }];
    for (let i = 1; i <= 3000; i++) {
      const s = Math.hypot(...v), vh = unit(v), q = 0.5 * 1.2 * s * s * area;
      const alpha = -Math.asin(clamp(dot(vh, n), -1, 1));
      const right = unit(cross(vh, n)), lift = cross(right, vh);
      const cl = clamp(cl0 + 1.9 * alpha, -0.9, 1.1), cd = cd0 + 1.6 * (alpha + 0.05) ** 2;
      v = add(add(add(v, lift, q * cl / m * dt), vh, -q * cd / m * dt), [0, 0, -9.81], dt);
      n = unit(add(n, right, -(q * dia * (cm0 + 0.10 * alpha)) / (I * w) * dt));
      p = add(p, v, dt);
      if (p[2] <= 0) { out.push({ t: i * dt, x: p[0], y: p[1], z: 0 }); break; }
      if (i % 4 === 0) out.push({ t: i * dt, x: p[0], y: p[1], z: p[2] });
    }
    return out;
  }

  const api = { FT, clamp, puttZones, puttsFor, validFlightNumbers, flightRequest, fromApi, rotate, findHoleOut, demoFlight };
  if (typeof module !== 'undefined') module.exports = api; else root.Logic = api;
})(this);
