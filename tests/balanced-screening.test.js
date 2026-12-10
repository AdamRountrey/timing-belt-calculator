import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPulleys, searchAvailablePulleys, searchFixedPulleys, solveCenter,
  minimumCenterDistance, beltLength } from '../src/solver.js';
import { estimateForceLimit, forceUtilization } from '../src/force-limit.js';

const inventory = { center: 300, tolerance: 2, targetRatio: 1, ratioTolerance: .1, maxTeeth: 200,
  lengths: [500, 550, 575, 585, 600, 650, 800, 850, 900, 1000, 1100, 1200, 1250, 1500],
  load: { torqueNm: 10, reference: 'driver', maxRpm: 1000, serviceFactor: 2 } };
const key = candidate => `${candidate.driver}/${candidate.driven}/${candidate.length}`;

test('screening metadata distinguishes missing coverage from engagement or wrap concerns without inventing capacity', () => {
  const supported = estimateForceLimit(24, 24, 240, 600);
  assert.equal(supported.screeningConcern, false);
  const short = estimateForceLimit(24, 24, 100, 320);
  const outsideTable = estimateForceLimit(100, 100, 300, 1100);
  for (const estimate of [short, outsideTable]) {
    assert.equal(estimate.supported, false);
    assert.equal(estimate.screeningConcern, false);
    assert.equal(estimate.limitN, null);
    assert.deepEqual(forceUtilization(0, estimate), { ratio: null, state: 'unavailable' });
  }
  // Both short length and poor engagement apply; the specific concern must not be masked.
  const lowMesh = estimateForceLimit(4, 4, 50, 120);
  assert.equal(lowMesh.screeningConcern, true);
  assert.match(lowMesh.reason, /three full teeth/);
  assert.equal(lowMesh.limitN, null);
  const center = minimumCenterDistance(32, 1000);
  const lowWrap = estimateForceLimit(32, 1000, center, beltLength(32, 1000, center));
  assert.ok(lowWrap.fullTeeth >= 3);
  assert.equal(lowWrap.screeningConcern, true);
  assert.match(lowWrap.reason, /minimum 60° wrap/);
  assert.equal(lowWrap.limitN, null);
});

test('Balanced no longer hides exact-fit large pulleys behind known overload and is stable across minimum-tooth changes', () => {
  const from20 = searchAvailablePulleys({ ...inventory, minTeeth: 20, limit: 1000 });
  const from100 = searchAvailablePulleys({ ...inventory, minTeeth: 100, limit: 1000 });
  assert.equal(key(from20[0]), '180/180/1500');
  assert.deepEqual(from100[0], from20[0]);
  assert.ok(Math.abs(from20[0].delta) < 1e-9);
  assert.equal(from20[0].ratio, 1);
  assert.ok(Math.abs(from20[0].forceN - 69.81317007977319) < 1e-9);
  assert.equal(from20[0].loadTier, 2);
  assert.equal(from20[0].forceScreeningConcern, false);
  assert.equal(from20[0].forceUtilization, null);
  assert.equal(from20[0].forceLimitN, null);
  const exactUnknown = from20.filter(x => x.ratio === 1 && Math.abs(x.delta) < 1e-9 && x.loadTier === 2);
  assert.deepEqual(exactUnknown.map(x => x.driver), [180, 130, 120, 100, 80]);
  const oldBest = from20.find(x => key(x) === '60/60/900');
  assert.equal(oldBest.loadTier, 1);
  assert.ok(oldBest.forceUtilization > 1.56);
  assert.ok(from20.indexOf(oldBest) > from20.indexOf(exactUnknown.at(-1)));
  for (const limit of [1, 7, 30]) {
    assert.deepEqual(searchAvailablePulleys({ ...inventory, minTeeth: 20, limit }), from20.slice(0, limit));
    assert.deepEqual(searchAvailablePulleys({ ...inventory, minTeeth: 20,
      lengths: [...inventory.lengths].reverse(), limit }), from20.slice(0, limit));
  }
});

test('Balanced screening order is within estimate, missing coverage, known overload, then explicit concern', () => {
  const results = searchPulleys({ center: 200, length: 650, tolerance: 200,
    minTeeth: 4, maxTeeth: 84, toothStep: 4, load: { torqueNm: 5 } });
  const category = x => x.forceScreeningConcern ? 3 : x.loadTier === 0 ? 0 : x.loadTier === 2 ? 1 : 2;
  assert.deepEqual([...new Set(results.map(category))], [0, 1, 2, 3]);
  for (let i = 1; i < results.length; i += 1) assert.ok(category(results[i - 1]) <= category(results[i]));
  for (const result of results) {
    if (result.forceScreeningConcern) {
      assert.equal(result.loadTier, 2);
      assert.equal(result.forceUtilization, null);
      assert.equal(result.forceLimitN, null);
    }
  }
});

test('better geometry remains primary within missing coverage and force only resolves equivalent geometry', () => {
  const options = { center: 300, targetRatio: 1, ratioTolerance: .1, minTeeth: 80, maxTeeth: 200,
    lengths: [1000, 1500], tolerance: 2, load: { torqueNm: 10 } };
  const results = searchAvailablePulleys(options);
  assert.equal(key(results[0]), '180/180/1500');
  const exact80 = results.findIndex(x => key(x) === '80/80/1000');
  const lessForceOffRatio = results.findIndex(x => key(x) === '181/179/1500');
  assert.ok(exact80 >= 0 && lessForceOffRatio > exact80);
  assert.ok(results[lessForceOffRatio].forceN < results[exact80].forceN);
  // The no-load path still uses its original geometry/count ties without a force preference.
  assert.equal(key(searchAvailablePulleys({ ...options, load: null })[0]), '80/80/1000');
});

test('engagement and wrap concerns stay behind known overload, while explicit Spacing still prioritizes fit', () => {
  for (const [driver, driven, short, long] of [[14, 1000, 5010, 5210], [32, 1000, 5030, 5230]]) {
    const options = { driver, driven, center: solveCenter(driver, driven, short), tolerance: 250,
      lengths: [short, long], load: { torqueNm: 10 } };
    const balanced = searchFixedPulleys(options);
    assert.deepEqual(balanced.map(x => x.length), [long, short]);
    assert.equal(balanced[0].loadTier, 1);
    assert.equal(balanced[0].forceScreeningConcern, false);
    assert.equal(balanced[1].loadTier, 2);
    assert.equal(balanced[1].forceScreeningConcern, true);
    assert.ok(Math.abs(balanced[1].delta) < 1e-9);
    const spacing = searchFixedPulleys({ ...options, sortBy: 'spacing' });
    assert.equal(spacing[0].length, short);
    assert.equal(spacing[0].forceScreeningConcern, true);
  }
});

test('explicit Force retains assessed utilization priority instead of treating unknown capacity as low utilization', () => {
  const force = searchAvailablePulleys({ ...inventory, minTeeth: 20, sortBy: 'force', limit: 1000 });
  const firstUnknown = force.findIndex(x => x.forceUtilization === null);
  assert.ok(firstUnknown > 0);
  assert.ok(force.slice(0, firstUnknown).every(x => x.loadTier === 1 && x.forceUtilization > 1));
  assert.ok(force.slice(firstUnknown).every(x => x.loadTier === 2));
  for (let i = 1; i < firstUnknown; i += 1) {
    assert.ok(force[i - 1].forceUtilization <= force[i].forceUtilization + 1e-12);
  }
  assert.equal(force[firstUnknown].driver, 190); // Lowest demanded force among capacity-unassessed fits.
  assert.equal(force[firstUnknown].forceLimitN, null);
});
