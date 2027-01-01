import assert from 'node:assert/strict';
import test from 'node:test';
import {DAY_START_DEPARTURE_MINUTES, departsBeforeDayStart, journeySpansMultipleDays, parseHHMM} from './calendar-day.mjs';

const leg = (dep, arr) => [null, true, '', '', '', null, null, '', null, null, dep, arr, null];

test('parseHHMM parses valid times and rejects invalid values', () => {
  assert.equal(parseHHMM('00:00'), 0);
  assert.equal(parseHHMM('23:59'), 1439);
  assert.equal(parseHHMM('9:05'), 545);
  assert.equal(parseHHMM('24:00'), null);
  assert.equal(parseHHMM('12:60'), null);
  assert.equal(parseHHMM(''), null);
});

test('departsBeforeDayStart rejects 00-03 departures and allows 04:00 onward', () => {
  assert.equal(DAY_START_DEPARTURE_MINUTES, 240);
  assert.equal(departsBeforeDayStart('00:23'), true);
  assert.equal(departsBeforeDayStart('03:59'), true);
  assert.equal(departsBeforeDayStart('04:00'), false);
  assert.equal(departsBeforeDayStart('05:08'), false);
  assert.equal(departsBeforeDayStart('8:11'), false);
  assert.equal(departsBeforeDayStart(''), false);
});

test('journeySpansMultipleDays detects previous-day departure arriving next morning', () => {
  assert.equal(
    journeySpansMultipleDays('23:50', [leg('23:50', '23:55'), leg('05:08', '08:34')]),
    true,
  );
  assert.equal(
    journeySpansMultipleDays('22:00', [leg('22:00', '22:30'), leg('06:00', '08:30')]),
    true,
  );
});

test('journeySpansMultipleDays allows same-day midnight and morning journeys', () => {
  assert.equal(
    journeySpansMultipleDays('00:23', [leg('00:23', '00:27'), leg('05:08', '08:34')]),
    false,
  );
  assert.equal(
    journeySpansMultipleDays('05:08', [leg('05:08', '06:20'), leg('06:30', '08:34')]),
    false,
  );
});

test('journeySpansMultipleDays allows same-day late-evening journey before midnight', () => {
  assert.equal(
    journeySpansMultipleDays('22:00', [leg('22:00', '22:30'), leg('22:40', '23:00')]),
    false,
  );
});
