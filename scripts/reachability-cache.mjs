import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CACHE_VERSION = 2;
export const CROSS_CACHE_VERSION = 2;

export function sha256Text(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export async function hashFileList(root, filePaths) {
  const files = [];
  for (const filePath of filePaths ?? []) {
    const absolute = path.isAbsolute(filePath) ? filePath : path.join(root, filePath);
    const relative = path.relative(root, absolute).split(path.sep).join('/');
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
      files.push({path: relative, sha256: null, bytes: 0, missing: true});
      continue;
    }
    const stat = fs.statSync(absolute);
    const digest = await sha256File(absolute);
    files.push({path: relative, sha256: digest, bytes: stat.size});
  }
  const missing = files.length === 0 || files.some((file) => !file.sha256);
  const hash = missing
    ? null
    : sha256Text(files.map((file) => `${file.path}\0${file.sha256}`).join('\n'));
  return {hash, files};
}

export function createUniversityCacheKey({
  cacheVersion = CACHE_VERSION,
  otpVersion,
  parameters,
  region,
  regionHash,
  university,
}) {
  const payload = {
    cacheVersion,
    otpVersion: String(otpVersion ?? ''),
    parameters: {
      queryDate: String(parameters?.queryDate ?? ''),
      searchWindow: String(parameters?.searchWindow ?? ''),
      campusWalkRadiusMeters: Number(parameters?.campusWalkRadiusMeters ?? 0),
      maxCandidateDistanceKm: Number(parameters?.maxCandidateDistanceKm ?? 0),
    },
    region: String(region ?? 'kanto'),
    regionHash: regionHash ?? null,
    university: {
      id: String(university?.id ?? ''),
      name: String(university?.name ?? ''),
      campus: String(university?.campus ?? ''),
      lat: Number(university?.lat),
      lng: Number(university?.lng),
      firstPeriodStart: String(university?.firstPeriod?.start ?? ''),
    },
  };
  return sha256Text(JSON.stringify(payload));
}

export function createCrossCacheKey({
  cacheVersion = CROSS_CACHE_VERSION,
  otpVersion,
  parameters,
  regionHash,
  primaryRegion,
  primaryRegionHash,
  university,
}) {
  const payload = {
    cacheVersion,
    mode: 'cross-region',
    otpVersion: String(otpVersion ?? ''),
    parameters: {
      queryDate: String(parameters?.queryDate ?? ''),
      searchWindow: String(parameters?.searchWindow ?? ''),
      campusWalkRadiusMeters: Number(parameters?.campusWalkRadiusMeters ?? 0),
      maxCandidateDistanceKm: Number(parameters?.maxCandidateDistanceKm ?? 0),
    },
    region: 'japan',
    regionHash: regionHash ?? null,
    primaryRegion: String(primaryRegion ?? 'kanto'),
    primaryRegionHash: primaryRegionHash ?? null,
    university: {
      id: String(university?.id ?? ''),
      name: String(university?.name ?? ''),
      campus: String(university?.campus ?? ''),
      lat: Number(university?.lat),
      lng: Number(university?.lng),
      firstPeriodStart: String(university?.firstPeriod?.start ?? ''),
    },
  };
  return sha256Text(JSON.stringify(payload));
}

export function shouldReuseUniversity({prevReach, prevRoute, expectedKey, force = false}) {
  if (force) return {reuse: false, reason: 'forced'};
  if (!prevReach && !prevRoute) return {reuse: false, reason: 'new'};
  if (!prevReach || !prevRoute) return {reuse: false, reason: 'missing-output'};
  if (!expectedKey) return {reuse: false, reason: 'missing-gtfs'};
  const reachKey = prevReach.cacheKey ?? null;
  const routeKey = prevRoute.cacheKey ?? null;
  if (!reachKey || !routeKey) return {reuse: false, reason: 'legacy-cache'};
  if (reachKey !== expectedKey || routeKey !== expectedKey) {
    return {reuse: false, reason: 'cache-miss'};
  }
  return {reuse: true, reason: 'cache-hit'};
}

export function createLimiter(limit) {
  const max = Math.max(1, Number(limit) || 1);
  let active = 0;
  const queue = [];
  return async function run(task) {
    if (active >= max) await new Promise((resolve) => queue.push(resolve));
    active++;
    try {
      return await task();
    } finally {
      active--;
      const next = queue.shift();
      if (next) next();
    }
  };
}
