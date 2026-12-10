import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPulleys, searchAvailablePulleys } from '../src/solver.js';

const pair = { center: 200, length: 520, minTeeth: 24, maxTeeth: 24 };
const priorities = ['balanced', 'spacing', 'ratio', 'force'];
const key = candidate => `${candidate.driver}/${candidate.driven}/${candidate.length}`;

test('center tolerance includes both boundaries and excludes values beyond numerical roundoff', () => {
  // Equal 24T pulleys with a 520 mm belt independently give C = (520 - 24 * 5) / 2 = 200 mm.
  for (const sign of [-1, 1]) {
    const boundary = searchPulleys({ ...pair, center: 200 + sign * 5, tolerance: 5 });
    assert.equal(boundary.length, 1);
    assert.equal(boundary[0].withinTolerance, true);
    assert.ok(Math.abs(Math.abs(boundary[0].delta) - 5) < 1e-10);
    assert.equal(searchPulleys({ ...pair, center: 200 + sign * (5 - 1e-7), tolerance: 5 }).length, 1);
    assert.equal(searchPulleys({ ...pair, center: 200 + sign * (5 + .5e-9), tolerance: 5 }).length, 1);
    assert.deepEqual(searchPulleys({ ...pair, center: 200 + sign * (5 + 1e-7), tolerance: 5 }), []);
  }
});

test('zero tolerance accepts an exact geometric match without admitting a measurable center error', () => {
  const exact = searchPulleys({ ...pair, tolerance: 0 });
  assert.equal(exact.length, 1);
  assert.ok(Math.abs(exact[0].delta) < 1e-9);
  for (const sign of [-1, 1]) {
    assert.equal(searchPulleys({ ...pair, center: 200 + sign * .5e-9, tolerance: 0 }).length, 1);
    assert.deepEqual(searchPulleys({ ...pair, center: 200 + sign * 1e-7, tolerance: 0 }), []);
  }
});

test('every result priority obeys the same hard center filter and never falls back to near misses', () => {
  const options = { center: 200, length: 580, targetRatio: 4, minTeeth: 18, maxTeeth: 80,
    tolerance: 2, load: { torqueNm: 2 } };
  let feasibleKeys;
  const expectedFirst = { balanced: '24/48/580', spacing: '36/36/580', ratio: '18/53/580', force: '53/18/580' };
  for (const sortBy of priorities) {
    const results = searchPulleys({ ...options, sortBy });
    assert.ok(results.length > 30);
    assert.equal(key(results[0]), expectedFirst[sortBy]);
    assert.ok(results.every(candidate => candidate.withinTolerance && Math.abs(candidate.delta) <= 2 + 1e-9));
    assert.equal(results.some(candidate => key(candidate) === '18/72/580' || key(candidate) === '80/56/580'), false);
    const keys = results.map(key).sort();
    if (feasibleKeys) assert.deepEqual(keys, feasibleKeys);
    feasibleKeys = keys;
    assert.deepEqual(searchPulleys({ ...pair, length: 525, tolerance: 1,
      targetRatio: 1, load: { torqueNm: 2 }, sortBy }), []);
  }
});

test('inventory filtering precedes global priority ordering and all shortlist limits', () => {
  const options = { center: 200, minTeeth: 24, maxTeeth: 48, tolerance: .3,
    lengths: [520, 525, 530, 580, 585], targetRatio: 2, load: { torqueNm: 2 } };
  for (const sortBy of priorities) {
    const all = searchAvailablePulleys({ ...options, sortBy, limit: 1000 });
    assert.ok(all.length > 7);
    assert.ok(all.every(candidate => candidate.withinTolerance && Math.abs(candidate.delta) <= .3 + 1e-9));
    for (const limit of [1, 7]) {
      assert.deepEqual(searchAvailablePulleys({ ...options, sortBy, limit }), all.slice(0, limit));
      assert.deepEqual(searchAvailablePulleys({ ...options, lengths: [...options.lengths].reverse(), sortBy, limit }), all.slice(0, limit));
    }
    const singlePair = { ...pair, targetRatio: 1, load: { torqueNm: 2 }, tolerance: 0, sortBy };
    assert.deepEqual(searchAvailablePulleys({ ...singlePair, lengths: [515, 525] }), []);
    const exactOnly = searchAvailablePulleys({ ...singlePair, lengths: [515, 520, 525], limit: 50 });
    assert.deepEqual(exactOnly.map(key), ['24/24/520']);
  }
});

test('out-of-tolerance candidates are discarded before load evaluation, while invalid load settings still reject', () => {
  const noMatch = { ...pair, length: 525, tolerance: 0 };
  assert.deepEqual(searchPulleys({ ...noMatch, load: { torqueNm: Number.MAX_VALUE } }), []);
  assert.deepEqual(searchAvailablePulleys({ ...noMatch, lengths: [525], load: { torqueNm: Number.MAX_VALUE } }), []);
  assert.throws(() => searchPulleys({ ...noMatch, load: { torqueNm: -1 } }), /torque/i);
  assert.throws(() => searchAvailablePulleys({ ...noMatch, lengths: [525], load: { torqueNm: 1, reference: 'smaller' } }), /reference/i);
});
