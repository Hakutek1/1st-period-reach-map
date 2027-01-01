import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CACHE_VERSION,
  CROSS_CACHE_VERSION,
  createCrossCacheKey,
  createLimiter,
  createUniversityCacheKey,
  hashFileList,
  shouldReuseUniversity,
} from './reachability-cache.mjs';

const baseUniversity = {
  id: 'utokyo',
  name: '東京大学',
  campus: '本郷キャンパス',
  lat: 35.7126,
  lng: 139.7617,
  firstPeriod: {start: '08:30'},
};
const baseParameters = {
  queryDate: '2026-12-18',
  searchWindow: 'PT6H',
  campusWalkRadiusMeters: 1500,
  maxCandidateDistanceKm: 300,
};

function key(overrides = {}) {
  return createUniversityCacheKey({
    cacheVersion: CACHE_VERSION,
    otpVersion: '2.10.0',
    parameters: baseParameters,
    region: 'kanto',
    regionHash: 'gtfs-hash-a',
    university: baseUniversity,
    ...overrides,
  });
}

function crossKey(overrides = {}) {
  return createCrossCacheKey({
    cacheVersion: CROSS_CACHE_VERSION,
    otpVersion: '2.10.0',
    parameters: baseParameters,
    regionHash: 'japan-gtfs-hash-a',
    primaryRegion: 'kansai',
    primaryRegionHash: 'kansai-gtfs-hash-a',
    university: baseUniversity,
    ...overrides,
  });
}

test('cross cache key is stable and invalidates on national/primary GTFS changes', () => {
  assert.equal(crossKey(), crossKey());
  assert.notEqual(crossKey(), crossKey({regionHash: 'japan-gtfs-hash-b'}));
  assert.notEqual(crossKey(), crossKey({primaryRegionHash: 'kansai-gtfs-hash-b'}));
  assert.notEqual(crossKey(), crossKey({primaryRegion: 'kanto'}));
  assert.notEqual(crossKey(), crossKey({parameters: {...baseParameters, maxCandidateDistanceKm: 200}}));
  assert.notEqual(crossKey(), crossKey({university: {...baseUniversity, firstPeriod: {start: '09:00'}}}));
  assert.notEqual(crossKey(), crossKey({cacheVersion: CROSS_CACHE_VERSION + 1}));
});

test('cache key is stable for identical inputs', () => {
  assert.equal(key(), key());
});

test('cache key changes with GTFS hash and computation inputs', () => {
  assert.notEqual(key(), key({regionHash: 'gtfs-hash-b'}));
  assert.notEqual(key(), key({parameters: {...baseParameters, queryDate: '2026-12-19'}}));
  assert.notEqual(key(), key({parameters: {...baseParameters, searchWindow: 'PT4H'}}));
  assert.notEqual(key(), key({parameters: {...baseParameters, campusWalkRadiusMeters: 1000}}));
  assert.notEqual(key(), key({parameters: {...baseParameters, maxCandidateDistanceKm: 200}}));
  assert.notEqual(key(), key({university: {...baseUniversity, lat: 35.713}}));
  assert.notEqual(key(), key({university: {...baseUniversity, firstPeriod: {start: '09:00'}}}));
  assert.notEqual(key(), key({cacheVersion: CACHE_VERSION + 1}));
});

test('reuse decision requires matching fingerprints in both outputs', () => {
  const expectedKey = key();
  const matching = {cacheKey: expectedKey};
  assert.deepEqual(
    shouldReuseUniversity({prevReach: matching, prevRoute: matching, expectedKey}),
    {reuse: true, reason: 'cache-hit'},
  );
  assert.equal(
    shouldReuseUniversity({prevReach: null, prevRoute: null, expectedKey}).reason,
    'new',
  );
  assert.equal(
    shouldReuseUniversity({prevReach: matching, prevRoute: null, expectedKey}).reason,
    'missing-output',
  );
  assert.equal(
    shouldReuseUniversity({prevReach: {}, prevRoute: {}, expectedKey}).reason,
    'legacy-cache',
  );
  assert.equal(
    shouldReuseUniversity({prevReach: matching, prevRoute: matching, expectedKey: null}).reason,
    'missing-gtfs',
  );
  assert.equal(
    shouldReuseUniversity({
      prevReach: {cacheKey: 'old'},
      prevRoute: matching,
      expectedKey,
    }).reason,
    'cache-miss',
  );
  assert.equal(
    shouldReuseUniversity({
      prevReach: matching,
      prevRoute: matching,
      expectedKey,
      force: true,
    }).reason,
    'forced',
  );
});

test('hashFileList hashes files and returns null hash for missing files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reachability-cache-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'beta');
    const first = await hashFileList(dir, ['a.txt', 'b.txt']);
    const second = await hashFileList(dir, ['a.txt', 'b.txt']);
    const changed = await hashFileList(dir, ['a.txt']);
    assert.ok(first.hash);
    assert.equal(first.hash, second.hash);
    assert.notEqual(first.hash, changed.hash);
    assert.equal(first.files.length, 2);
    const missing = await hashFileList(dir, ['a.txt', 'missing.txt']);
    assert.equal(missing.hash, null);
    assert.equal(missing.files[1].missing, true);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('createLimiter caps concurrent tasks', async () => {
  const run = createLimiter(2);
  let active = 0;
  let maxActive = 0;
  const tasks = Array.from({length: 8}, () =>
    run(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
    }),
  );
  await Promise.all(tasks);
  assert.equal(maxActive, 2);
});
