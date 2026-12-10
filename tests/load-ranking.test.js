import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPulleys, searchAvailablePulleys, torqueLoad } from '../src/solver.js';
import { estimateForceLimit } from '../src/force-limit.js';

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`);
}

const options = { center: 200, length: 600, targetRatio: 2, minTeeth: 18, maxTeeth: 80, tolerance: 2 };
const key = candidate => `${candidate.driver}/${candidate.driven}/${candidate.length}`;
const screeningOrder = candidate => candidate.forceScreeningConcern ? 3 : ({ 0: 0, 2: 1, 1: 2 }[candidate.loadTier] ?? 0);

test('omitted and null loads produce identical no-load results, fields, and relative-error scores', () => {
  const legacy = searchPulleys(options);
  assert.equal(key(legacy[0]), '26/53/600');
  assert.deepEqual(searchPulleys({ ...options, load: null }), legacy);
  assert.deepEqual(searchPulleys({ ...options, load: undefined }), legacy);
  for (const candidate of legacy) {
    assert.equal(candidate.score, 4 * Math.abs(candidate.delta) / options.center + candidate.ratioError);
    assert.equal(Object.hasOwn(candidate, 'loadTier'), false);
    assert.equal(Object.hasOwn(candidate, 'forceN'), false);
  }
  const inventory = { ...options, lengths: [590, 610], limit: 8 };
  assert.deepEqual(searchAvailablePulleys({ ...inventory, load: null }), searchAvailablePulleys(inventory));
});

test('load changes the recommendation and adds utilization without changing center and ratio weights', () => {
  const load = { torqueNm: 2.5, reference: 'driver', maxRpm: 1000, serviceFactor: 2 };
  const results = searchPulleys({ ...options, load });
  assert.equal(key(results[0]), '28/52/600');
  assert.equal(results[0].loadTier, 0);
  const previousRecommendation = results.find(candidate => key(candidate) === '26/53/600');
  assert.equal(previousRecommendation.loadTier, 1);
  assert.ok(previousRecommendation.forceUtilization > 1);
  for (const candidate of results) {
    const expectedForce = torqueLoad(candidate.driver, candidate.driven, load.torqueNm, load.reference).forceN;
    close(candidate.forceN, expectedForce);
    if (candidate.forceLimitN !== null) {
      close(candidate.forceUtilization, candidate.forceN / candidate.forceLimitN);
      assert.equal(candidate.loadTier, candidate.forceUtilization <= 1 ? 0 : 1);
    } else {
      assert.equal(candidate.loadTier, 2);
      assert.equal(candidate.forceUtilization, null);
    }
    assert.equal(candidate.loadScore, .1 * (candidate.forceUtilization ?? 0));
    close(candidate.score,
      4 * Math.abs(candidate.delta) / options.center + candidate.ratioError + candidate.loadScore);
  }
});

test('center tolerance excludes every outside pair, and load tiers precede score among feasible pairs', () => {
  const results = searchPulleys({ ...options, tolerance: .01, load: { torqueNm: 5 } });
  assert.equal(results[0].withinTolerance, true);
  assert.equal(results[0].loadTier, 1);
  assert.ok(results.every(candidate => candidate.withinTolerance && Math.abs(candidate.delta) <= .01 + 1e-9));
  assert.equal(results.some(candidate => candidate.loadTier === 0), false);

  const wide = searchPulleys({ ...options, load: { torqueNm: 5 } });
  assert.equal(wide[0].loadTier, 0);
  const over = wide.find(candidate => candidate.withinTolerance && candidate.loadTier === 1);
  assert.ok(over.score < wide[0].score); // Lower numerical score cannot bypass the load tier.
});

test('driver and driven torque references produce the correct mirrored forces', () => {
  const smallSearch = { center: 200, length: 600, minTeeth: 24, maxTeeth: 48, toothStep: 24, tolerance: 50 };
  const fromDriver = searchPulleys({ ...smallSearch, load: { torqueNm: 2, reference: 'driver' } });
  const fromDriven = searchPulleys({ ...smallSearch, load: { torqueNm: 2, reference: 'driven' } });
  const input = fromDriver.find(candidate => candidate.driver === 24 && candidate.driven === 48);
  const mirrored = fromDriven.find(candidate => candidate.driver === 48 && candidate.driven === 24);
  const output = fromDriven.find(candidate => candidate.driver === 24 && candidate.driven === 48);
  close(input.forceN, 100 * Math.PI / 3);
  close(mirrored.forceN, input.forceN);
  close(mirrored.forceLimitN, input.forceLimitN);
  close(mirrored.forceUtilization, input.forceUtilization);
  close(output.forceN, input.forceN / 2);
  close(output.forceUtilization, input.forceUtilization / 2);
  const expectedLimit = estimateForceLimit(24, 48, input.center, 600).limitN;
  close(input.forceLimitN, expectedLimit);
});

test('zero torque is valid and unknown estimates remain distinct from supported low load', () => {
  const results = searchPulleys({ ...options, minTeeth: 24, maxTeeth: 48,
    load: { torqueNm: 0, maxRpm: 10000 } });
  const supported = results.filter(candidate => candidate.withinTolerance && candidate.loadTier === 0);
  const unsupported = results.filter(candidate => candidate.withinTolerance && candidate.loadTier === 2);
  assert.ok(supported.length > 0);
  assert.ok(unsupported.length > 0);
  assert.ok(results.indexOf(supported.at(-1)) < results.indexOf(unsupported[0]));
  for (const candidate of results) {
    assert.equal(candidate.forceN, 0);
    assert.equal(candidate.loadScore, 0);
    assert.equal(candidate.forceUtilization, candidate.loadTier === 2 ? null : 0);
  }

  const shortBelt = { center: 100, length: 340, minTeeth: 18, maxTeeth: 30, targetRatio: 2 };
  const legacy = searchPulleys(shortBelt);
  const unknown = searchPulleys({ ...shortBelt, load: { torqueNm: 2 } });
  const withoutLoadFields = unknown.map(({ loadTier, forceN, forceLimitN, forceUtilization,
    forceScreeningConcern, loadScore, ...candidate }) => {
    assert.equal(loadTier, 2);
    assert.ok(Number.isFinite(forceN));
    assert.equal(forceLimitN, null);
    assert.equal(forceUtilization, null);
    assert.equal(forceScreeningConcern, false);
    assert.equal(loadScore, 0);
    return candidate;
  });
  assert.deepEqual(withoutLoadFields, legacy);
});

test('multi-belt search applies load ranking before every shortlist and returns the global best', () => {
  const load = { torqueNm: 2.5, reference: 'driver', maxRpm: 1000, serviceFactor: 2 };
  const lengths = [590, 600, 610];
  const best = searchAvailablePulleys({ ...options, lengths, load, limit: 1 });
  assert.equal(key(best[0]), '28/55/610');
  const all = lengths.flatMap(length => searchPulleys({ ...options, length, load }));
  all.sort((a, b) => Number(b.withinTolerance) - Number(a.withinTolerance)
    || screeningOrder(a) - screeningOrder(b)
    || Math.round(a.score * 1e12) - Math.round(b.score * 1e12)
    || Math.round(Math.abs(a.delta) * 1e9) - Math.round(Math.abs(b.delta) * 1e9)
    || a.ratioError - b.ratioError
    || (a.loadTier === 2 && b.loadTier === 2 ? a.forceN - b.forceN : 0)
    || a.driver + a.driven - b.driver - b.driven || a.driver - b.driver || a.length - b.length);
  assert.deepEqual(best, all.slice(0, 1));
  assert.deepEqual(searchAvailablePulleys({ ...options, lengths, load, limit: 12 }), all.slice(0, 12));
});

test('malformed load inputs are rejected even when there are no feasible candidates or inventory belts', () => {
  const invalidLoads = [false, 0, '2', [], {}, { torqueNm: -1 }, { torqueNm: NaN },
    { torqueNm: Infinity }, { torqueNm: '' }, { torqueNm: null },
    { torqueNm: 1, reference: 'input' }, { torqueNm: 1, reference: null },
    { torqueNm: 1, maxRpm: 0 }, { torqueNm: 1, maxRpm: 10001 }, { torqueNm: 1, maxRpm: '1000' },
    { torqueNm: 1, maxRpm: NaN }, { torqueNm: 1, serviceFactor: 1.9 },
    { torqueNm: 1, serviceFactor: Infinity }, { torqueNm: 1, serviceFactor: null }];
  for (const load of invalidLoads) {
    assert.throws(() => searchPulleys({ ...options, length: 5, load }), RangeError);
    assert.throws(() => searchAvailablePulleys({ ...options, lengths: [], load }), RangeError);
  }
  assert.throws(() => searchPulleys({ ...options, load: { torqueNm: Number.MAX_VALUE } }), /numerical range/);
});
