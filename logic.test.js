const test = require('node:test'), assert = require('node:assert');
const L = require('./logic.js');
const shot = { speedMph: 55, spinRpm: 1000, hyzerAngle: 10, noseAngle: 0, launchAngle: 10, wobble: 2 };
const mid = { speed: 5, glide: 5, turn: -1, weight: 175 };
test('25 ft putt uses 15 and 50 ft zones', () => {
  const z = L.puttZones(25); assert.deepEqual(z, { one: 15, two: 50 });
  assert.deepEqual([15, 15.1, 50, 51].map(d => L.puttsFor(d, z)), [1, 2, 2, 3]);
});
test('zones widen when closer and tighten when farther', () => {
  assert.ok(L.puttZones(12).one > 15 && L.puttZones(12).two > 50);
  assert.ok(L.puttZones(50).one < 15 && L.puttZones(50).two < 50);
});
test('API west becomes left', () => {
  assert.deepEqual(L.fromApi({ t: [0], p: [[10, 2, 3]] }), [{ t: 0, x: -2, y: 10, z: 3 }]);
});
test('positive aim goes right', () => assert.ok(L.rotate([{ x: 0, y: 10 }], 10)[0].x > 0));
test('hole-out needs chain height and line', () => {
  const at = (x, z) => L.findHoleOut([{ t: 0, x, y: 0, z }, { t: 1, x, y: 20, z }], 10);
  assert.ok(at(0, 1)); assert.equal(at(0, 3), null); assert.equal(at(1, 1), null);
});
test('measured release state is sent unchanged', () => {
  const rs = { releaseHyzerAngle: 1, releaseNoseAngle: 2, gamma: 0, wx: 1, wy: 2 };
  const r = L.flightRequest({ ...shot, releaseState: rs }, { ...mid, fade: 3 });
  assert.equal(r.releaseState, rs); assert.ok(!('hyzerAngle' in r)); assert.ok(!('fade' in r.flightNumbers));
});
test('incomplete disc numbers are rejected', () => assert.equal(L.validFlightNumbers({ speed: 5, glide: 5, turn: 0 }), false));
test('demo: lands, plausible distance, spin mirrors, hyzer goes left for clockwise spin', () => {
  const a = L.demoFlight(shot, mid).at(-1), b = L.demoFlight({ ...shot, spinRpm: -1000 }, mid).at(-1);
  assert.equal(a.z, 0); assert.ok(a.y * L.FT > 180 && a.y * L.FT < 380, `went ${a.y * L.FT} ft`);
  assert.ok(a.x < 0); assert.ok(Math.abs(a.x + b.x) < 0.01);
});
test('a 300 ft throw makes zones 50% larger, 150 ft makes them 25% smaller', () => {
  assert.deepEqual(L.puttZones(25, 300), { one: 22.5, two: 75 });
  assert.deepEqual(L.puttZones(25, 150), { one: 11.25, two: 37.5 });
  assert.deepEqual(L.puttZones(50, 300), { one: 11.25, two: 37.5 });
});
