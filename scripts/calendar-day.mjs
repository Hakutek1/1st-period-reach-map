export function parseHHMM(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h > 23 || min > 59) return null;
  return h * 60 + min;
}

export const DAY_START_DEPARTURE_MINUTES = 4 * 60;

export function departsBeforeDayStart(departureHHMM, minMinutes = DAY_START_DEPARTURE_MINUTES) {
  const start = parseHHMM(departureHHMM);
  if (start === null) return false;
  return start < minMinutes;
}

// Returns true when the first transit departure and the final transit arrival
// fall on different calendar days (times are unwrapped forward from departure).
export function journeySpansMultipleDays(departureHHMM, legs) {
  const start = parseHHMM(departureHHMM);
  if (start === null) return false;
  let prev = start;
  let sawLeg = false;
  for (const leg of legs ?? []) {
    if (!Array.isArray(leg)) continue;
    let dep = parseHHMM(leg[10]);
    let arr = parseHHMM(leg[11]);
    if (dep === null || arr === null) continue;
    while (dep < prev) dep += 1440;
    while (arr < dep) arr += 1440;
    prev = arr;
    sawLeg = true;
  }
  if (!sawLeg) return false;
  return Math.floor(prev / 1440) !== Math.floor(start / 1440);
}
