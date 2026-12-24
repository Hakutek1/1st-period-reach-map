export function distanceKm(a, b) {
  const dLat = (b.lat - a.lat) * 110.57;
  const dLon = (b.lon - a.lon) * 111.32 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
}

export function resolveStationSequence(names, candidatesFor, opts = {}) {
  const {anchor = null, maxJumpKm = 20, shared = null, keyOf = (s) => s} = opts;
  const byName = new Map();
  const picks = [];
  let prev = null;
  for (const name of names) {
    const key = keyOf(name);
    if (shared && shared.has(key)) {
      prev = shared.get(key);
      byName.set(name, prev);
      continue;
    }
    const cands = (candidatesFor(name) || []).map((c) => ({lat: Number(c.lat), lon: Number(c.lon)}));
    if (!cands.length) throw new Error(`missing coordinate: ${name}`);
    const ref = prev || anchor;
    if (!ref) throw new Error(`missing anchor for first station: ${name}`);
    let best = null;
    let bestKm = Infinity;
    for (const c of cands) {
      const km = distanceKm(c, ref);
      if (km < bestKm) {
        bestKm = km;
        best = c;
      }
    }
    if (!Number.isFinite(bestKm) || bestKm > maxJumpKm) {
      throw new Error(`coordinate jump too large: ${name} (${bestKm.toFixed(1)}km from previous)`);
    }
    byName.set(name, best);
    picks.push({
      name,
      candidates: cands.length,
      chosen: {lat: best.lat, lon: best.lon},
      kmFromPrevious: Math.round(bestKm * 10) / 10,
    });
    if (shared) shared.set(key, best);
    prev = best;
  }
  return {byName, picks};
}

export function findOutlierSteps(stopIds, coordById, maxKm) {
  const out = [];
  for (let i = 1; i < stopIds.length; i++) {
    const a = coordById.get(stopIds[i - 1]);
    const b = coordById.get(stopIds[i]);
    if (!a || !b) continue;
    const km = distanceKm(a, b);
    if (km > maxKm) {
      out.push({from: stopIds[i - 1], to: stopIds[i], km: Math.round(km * 10) / 10});
    }
  }
  return out;
}
