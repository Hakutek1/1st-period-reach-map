export function median(a) {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function alignGroup(trips, deps, {maxRun = 15} = {}) {
  trips.sort((a, b) => a.lastMin - b.lastMin);
  deps.sort((a, b) => a.minutes - b.minutes);
  if (!trips.length) return {pairs: [], unmatchedTrips: [], unmatchedDeps: deps.slice(), offset: 0};
  if (!deps.length) return {pairs: [], unmatchedTrips: trips.slice(), unmatchedDeps: [], offset: 0};
  let best = null;
  for (let offset = 1; offset <= maxRun; offset++) {
    for (const tol of [1, 2]) {
      let i = 0;
      const pairs = [];
      let err = 0;
      for (let j = 0; j < deps.length; j++) {
        const b = deps[j].minutes;
        while (i < trips.length && b - trips[i].lastMin > offset + tol) i++;
        if (i >= trips.length) break;
        const diff = b - trips[i].lastMin;
        if (diff >= offset - tol && diff <= offset + tol) {
          pairs.push([trips[i], deps[j]]);
          err += Math.abs(diff - offset);
          i++;
        }
      }
      if (!best || pairs.length > best.pairs.length || (pairs.length === best.pairs.length && err < best.err)) {
        best = {pairs, err, offset, tol};
      }
    }
  }
  const mt = new Set(best.pairs.map((p) => p[0]));
  const md = new Set(best.pairs.map((p) => p[1]));
  return {
    pairs: best.pairs,
    unmatchedTrips: trips.filter((t) => !mt.has(t)),
    unmatchedDeps: deps.filter((d) => !md.has(d)),
    offset: best.offset,
    tol: best.tol,
  };
}

export function buildTripsFromDeps({stations, depsByPos, routeId, serviceId, directionId, idPrefix, nextTripSeq}) {
  const n = stations.length;
  const active = [];
  const trips = [];
  const segTimes = new Map();
  let created = 0;
  let unmatchedCloses = 0;
  const unmatchedByPos = {};
  const unmatchedByStation = {};
  const newTrip = (pos, dep) => {
    const id = `${idPrefix}_${String(nextTripSeq()).padStart(5, '0')}`;
    created++;
    return {
      id,
      routeId,
      serviceId,
      directionId,
      headsign: dep.rawDest || '',
      destKey: dep.destKey,
      destPos: dep.destPos,
      lastPos: pos,
      lastMin: dep.minutes,
      stops: [{pos, stopId: stations[pos].stopId, min: dep.minutes, arr: false}],
    };
  };
  const closeAt = (t, pos, arrMin) => {
    if (t.closed) return;
    if (t.stops.at(-1)?.pos === pos) {
      t.closed = true;
      trips.push({id: t.id, routeId: t.routeId, serviceId: t.serviceId, directionId: t.directionId, headsign: t.headsign, stops: t.stops.map((x) => ({stopId: x.stopId, minutes: x.min}))});
      return;
    }
    if (arrMin <= t.lastMin) arrMin = t.lastMin + 1;
    t.stops.push({pos, stopId: stations[pos].stopId, min: arrMin, arr: true});
    t.closed = true;
    trips.push({id: t.id, routeId: t.routeId, serviceId: t.serviceId, directionId: t.directionId, headsign: t.headsign, stops: t.stops.map((x) => ({stopId: x.stopId, minutes: x.min}))});
  };

  for (let pos = 0; pos < n; pos++) {
    const deps = (depsByPos[pos] || []).filter((d) => d.destPos > pos).sort((a, b) => a.minutes - b.minutes || a.destPos - b.destPos);
    if (pos === 0) {
      for (const d of deps) active.push(newTrip(0, d));
      continue;
    }
    const continuing = active.filter((t) => !t.closed && t.destPos > pos);
    const ending = active.filter((t) => !t.closed && t.destPos === pos);
    const groups = new Map();
    for (const t of continuing) {
      if (!groups.has(t.destKey)) groups.set(t.destKey, {trips: [], deps: []});
      groups.get(t.destKey).trips.push(t);
    }
    for (const d of deps) {
      if (!groups.has(d.destKey)) groups.set(d.destKey, {trips: [], deps: []});
      groups.get(d.destKey).deps.push(d);
    }
    const matchedPairs = [];
    const unmatchedActive = [];
    for (const [, g] of groups) {
      const res = alignGroup(g.trips, g.deps);
      for (const [t, d] of res.pairs) {
        t.stops.push({pos, stopId: stations[pos].stopId, min: d.minutes, arr: false});
        matchedPairs.push(d.minutes - t.lastMin);
        t.lastMin = d.minutes;
        t.lastPos = pos;
      }
      for (const d of res.unmatchedDeps) active.push(newTrip(pos, d));
      unmatchedActive.push(...res.unmatchedTrips);
    }
    if (matchedPairs.length) segTimes.set(pos, median(matchedPairs));
    else if (!segTimes.has(pos)) segTimes.set(pos, segTimes.size ? median([...segTimes.values()]) : 2);
    const arrMed = segTimes.get(pos);
    for (const t of ending) closeAt(t, pos, t.lastMin + arrMed);
    for (const t of unmatchedActive) {
      unmatchedCloses++;
      unmatchedByPos[pos] = (unmatchedByPos[pos] || 0) + 1;
      unmatchedByStation[stations[pos].name] = (unmatchedByStation[stations[pos].name] || 0) + 1;
      closeAt(t, pos, t.lastMin + arrMed);
    }
    if (pos === n - 1) {
      for (const t of continuing) closeAt(t, n - 1, t.lastMin + arrMed);
    }
  }
  for (const t of active) {
    if (!t.closed) closeAt(t, t.destPos, t.lastMin + (segTimes.get(t.destPos) || 2));
  }
  return {
    trips,
    created,
    unavailable: active.filter((t) => !t.closed).length,
    segTimes: Object.fromEntries([...segTimes].map(([k, v]) => [k, Math.round(v * 10) / 10])),
    unmatchedCloses,
    unmatchedByPos,
    unmatchedByStation,
  };
}
