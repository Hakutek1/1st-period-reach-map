import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveStationSequence, findOutlierSteps, distanceKm} from './tokai-rail/coord-utils.mjs';

const candidatesFrom = (map) => (name) => map[name] || [];

test('resolveStationSequence picks the nearest same-name station along the route', () => {
  const cands = candidatesFrom({
    片浜: [{lat: 35.117986, lon: 138.819459}],
    原: [
      {lat: 35.12599, lon: 136.997124},
      {lat: 35.124814, lon: 138.793707},
    ],
    東田子の浦: [{lat: 35.136107, lon: 138.746107}],
  });
  const {byName} = resolveStationSequence(['片浜', '原', '東田子の浦'], cands, {
    anchor: {lat: 35.103127, lon: 138.859335},
    maxJumpKm: 20,
  });
  const got = byName.get('原');
  assert.ok(got);
  assert.ok(Math.abs(got.lon - 138.793707) < 0.001, `picked wrong 原: ${JSON.stringify(got)}`);
});

test('resolveStationSequence rejects a same-name candidate far from the route', () => {
  const cands = candidatesFrom({
    片浜: [{lat: 35.117986, lon: 138.819459}],
    原: [{lat: 35.12599, lon: 136.997124}],
  });
  assert.throws(
    () =>
      resolveStationSequence(['片浜', '原'], cands, {
        anchor: {lat: 35.103127, lon: 138.859335},
        maxJumpKm: 20,
      }),
    /coordinate jump too large/,
  );
});

test('findOutlierSteps detects long jumps and accepts normal sections', () => {
  const coords = new Map([
    ['a', {lat: 35.12599, lon: 136.997124}],
    ['b', {lat: 35.136107, lon: 138.746107}],
    ['c', {lat: 35.143905, lon: 138.702337}],
  ]);
  const bad = findOutlierSteps(['a', 'b'], coords, 15);
  assert.equal(bad.length, 1);
  assert.ok(bad[0].km > 100);
  assert.deepEqual(findOutlierSteps(['b', 'c'], coords, 15), []);
  assert.ok(distanceKm(coords.get('b'), coords.get('c')) < 5);
});
