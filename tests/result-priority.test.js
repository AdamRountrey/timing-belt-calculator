import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPulleys, searchAvailablePulleys } from '../src/solver.js';

const defaults = { center: 200, length: 580, targetRatio: 4, minTeeth: 18, maxTeeth: 80,
  tolerance: 2, load: { torqueNm: 2 } };
const key = candidate => `${candidate.driver}/${candidate.driven}/${candidate.length}`;
const rounded = (value, places) => Number(value.toFixed(places));
const screeningOrder = candidate => candidate.forceScreeningConcern ? 3 : ({ 0: 0, 2: 1, 1: 2 }[candidate.loadTier] ?? 0);

function balancedOrder(a, b) {
  return Number(b.withinTolerance) - Number(a.withinTolerance)
    || screeningOrder(a) - screeningOrder(b)
    || rounded(a.score, 12) - rounded(b.score, 12)
    || rounded(Math.abs(a.delta), 9) - rounded(Math.abs(b.delta), 9)
    || a.ratioError - b.ratioError
    || (a.loadTier === 2 && b.loadTier === 2 ? a.forceN - b.forceN : 0)
    || a.driver + a.driven - b.driver - b.driven
    || a.driver - b.driver || a.length - b.length;
}

function priorityOrder(sortBy, a, b) {
  if (sortBy === 'spacing') {
    return rounded(Math.abs(a.delta), 9) - rounded(Math.abs(b.delta), 9) || balancedOrder(a, b);
  }
  if (sortBy === 'ratio') {
    return rounded(a.ratioError, 12) - rounded(b.ratioError, 12) || balancedOrder(a, b);
  }
  if (sortBy === 'force') {
    const unknown = Number(a.forceUtilization === null) - Number(b.forceUtilization === null);
    const utilization = a.forceUtilization === null || b.forceUtilization === null ? 0
      : rounded(a.forceUtilization, 12) - rounded(b.forceUtilization, 12);
    return unknown || utilization || a.forceN - b.forceN || balancedOrder(a, b);
  }
  return balancedOrder(a, b);
}

test('balanced is the default and priority-specific inputs are validated even on empty searches', () => {
  const small = { ...defaults, minTeeth: 24, maxTeeth: 48 };
  assert.ok(searchPulleys(small).length > 0);
  assert.deepEqual(searchPulleys(small), searchPulleys({ ...small, sortBy: 'balanced' }));
  assert.deepEqual(searchAvailablePulleys({ ...small, lengths: [580, 585] }),
    searchAvailablePulleys({ ...small, lengths: [580, 585], sortBy: 'balanced' }));
  for (const sortBy of ['', 'closest', 'Ratio', null, 0]) {
    assert.throws(() => searchPulleys({ ...small, length: 5, sortBy }), /priority/);
    assert.throws(() => searchAvailablePulleys({ ...small, lengths: [], sortBy }), /priority/);
  }
  assert.throws(() => searchPulleys({ ...small, sortBy: 'ratio', targetRatio: null }), /desired ratio/);
  assert.throws(() => searchAvailablePulleys({ ...small, lengths: [], sortBy: 'ratio', targetRatio: null }), /desired ratio/);
  assert.throws(() => searchPulleys({ ...small, sortBy: 'force', load: null }), /torque input/);
  assert.throws(() => searchAvailablePulleys({ ...small, lengths: [], sortBy: 'force', load: null }), /torque input/);
  assert.throws(() => searchPulleys({ ...small, sortBy: 'force', load: {} }), /torque/);
});

test('spacing priority can select a closest-spacing pair excluded from the balanced top 30', () => {
  const balanced = searchPulleys(defaults);
  const oldIndex = balanced.findIndex(candidate => key(candidate) === '36/36/580');
  assert.ok(oldIndex >= 30);
  const closest = searchAvailablePulleys({ ...defaults, lengths: [580], limit: 30, sortBy: 'spacing' });
  assert.equal(key(closest[0]), '36/36/580');
  assert.ok(Math.abs(closest[0].delta) < 1e-9);
  for (let i = 1; i < closest.length; i += 1) {
    assert.ok(Math.abs(closest[i - 1].delta) <= Math.abs(closest[i].delta) + 1e-9);
  }
});

test('ratio priority searches beyond the balanced shortlist within a deliberately wider center tolerance', () => {
  const settings = { ...defaults, tolerance: 30 };
  const balanced = searchPulleys(settings);
  assert.ok(balanced.findIndex(candidate => key(candidate) === '18/72/580') >= 30);
  const exact = searchAvailablePulleys({ ...settings, lengths: [580], limit: 30, sortBy: 'ratio' });
  assert.equal(key(exact[0]), '18/72/580');
  assert.equal(exact[0].ratio, 4);
  assert.equal(exact[0].ratioError, 0);
  assert.equal(exact[0].withinTolerance, true);
  assert.ok(Math.abs(exact[0].delta) < settings.tolerance);
  assert.equal(exact[0].loadTier, 1);
  for (let i = 1; i < exact.length; i += 1) {
    assert.ok(exact[i - 1].ratioError <= exact[i].ratioError + 1e-12);
  }
});

test('force priority searches all candidates, puts unsupported estimates last, and falls back to raw force', () => {
  const settings = { ...defaults, tolerance: 90 };
  const balanced = searchPulleys(settings);
  assert.ok(balanced.findIndex(candidate => key(candidate) === '80/56/580') >= 30);
  const force = searchAvailablePulleys({ ...settings, lengths: [580], limit: 30, sortBy: 'force' });
  assert.equal(key(force[0]), '80/56/580');
  assert.equal(force[0].withinTolerance, true);
  assert.ok(Math.abs(force[0].delta) < settings.tolerance);
  for (let i = 1; i < force.length; i += 1) {
    assert.ok(force[i - 1].forceUtilization <= force[i].forceUtilization + 1e-12);
  }
  const mixed = searchPulleys({ ...settings, length: 650, minTeeth: 24, maxTeeth: 48,
    load: { torqueNm: 1000, maxRpm: 10000 }, sortBy: 'force' });
  const firstUnknown = mixed.findIndex(candidate => candidate.forceUtilization === null);
  assert.ok(firstUnknown > 0);
  assert.ok(mixed.slice(0, firstUnknown).every(candidate => candidate.loadTier === 1));
  assert.ok(mixed.slice(firstUnknown).every(candidate => candidate.forceUtilization === null));
  const unknown = searchPulleys({ ...settings, length: 1000, minTeeth: 74, maxTeeth: 80,
    tolerance: 150, sortBy: 'force' });
  assert.ok(unknown.length > 0);
  assert.ok(unknown.every(candidate => candidate.forceUtilization === null));
  assert.equal(unknown[0].driver, 80);
  for (let i = 1; i < unknown.length; i += 1) assert.ok(unknown[i - 1].forceN <= unknown[i].forceN);
});

test('all four priorities use the same complete global inventory before applying limits', () => {
  const lengths = [580, 585, 650];
  const options = { ...defaults, targetRatio: 3 };
  const all = lengths.flatMap(length => searchPulleys({ ...options, length }));
  for (const sortBy of ['balanced', 'spacing', 'ratio', 'force']) {
    const expected = [...all].sort((a, b) => priorityOrder(sortBy, a, b));
    const actual = searchAvailablePulleys({ ...options, lengths, sortBy, limit: 17 });
    assert.deepEqual(actual, expected.slice(0, 17), sortBy);
    assert.deepEqual(searchAvailablePulleys({ ...options, lengths, sortBy, limit: 1 }), expected.slice(0, 1), sortBy);
  }
});
