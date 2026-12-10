import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPulleys, searchAvailablePulleys } from '../src/solver.js';

const priorities = ['balanced', 'spacing', 'ratio', 'force'];
const pair = { center: 200, length: 520, minTeeth: 24, maxTeeth: 24 };
const inventory = { center: 200, lengths: [500, 550, 575, 585, 600, 650, 1200, 1500, 1700],
  targetRatio: 1, minTeeth: 22, maxTeeth: 160, tolerance: 2,
  load: { torqueNm: 7, reference: 'driver' } };
const key = candidate => `${candidate.driver}/${candidate.driven}/${candidate.length}`;

test('omitted and null ratio tolerances preserve legacy results, and an absent target does not filter', () => {
  const options = { center: 200, length: 580, targetRatio: 2, load: { torqueNm: 2 } };
  assert.deepEqual(searchPulleys(options), searchPulleys({ ...options, ratioTolerance: null }));
  assert.deepEqual(searchPulleys(options), searchPulleys({ ...options, ratioTolerance: undefined }));
  assert.deepEqual(searchAvailablePulleys({ ...inventory, ratioTolerance: null }), searchAvailablePulleys(inventory));
  const noTarget = searchPulleys({ ...options, targetRatio: null });
  for (const ratioTolerance of [0, .1, 2, Number.MAX_VALUE]) {
    assert.deepEqual(searchPulleys({ ...options, targetRatio: null, ratioTolerance }), noTarget);
  }
});

test('ratio tolerance is relative to the target and includes symmetric boundaries with only tiny roundoff allowance', () => {
  for (const [targetRatio, lowDriven, highDriven] of [[1, 9, 11], [2, 18, 22]]) {
    const options = { center: 200, length: 500, minTeeth: 9, maxTeeth: 22,
      tolerance: 50, targetRatio };
    for (const ratioTolerance of [.1, .1 - .5e-12]) {
      const results = searchPulleys({ ...options, ratioTolerance });
      assert.ok(results.some(x => x.driver === 10 && x.driven === lowDriven));
      assert.ok(results.some(x => x.driver === 10 && x.driven === highDriven));
      assert.ok(results.every(x => Math.abs(x.ratio - targetRatio) / targetRatio <= ratioTolerance + 1e-12));
    }
    const narrower = searchPulleys({ ...options, ratioTolerance: .1 - 1e-9 });
    assert.equal(narrower.some(x => x.driver === 10 && (x.driven === lowDriven || x.driven === highDriven)), false);
  }
});

test('zero ratio tolerance accepts exact ratios and rejects every priority when no exact match exists', () => {
  for (const sortBy of priorities) {
    const options = { ...pair, targetRatio: 1, ratioTolerance: 0, load: { torqueNm: 1 }, sortBy };
    assert.deepEqual(searchPulleys(options).map(key), ['24/24/520']);
    assert.equal(searchPulleys({ ...options, targetRatio: 1 + .5e-12 }).length, 1);
    assert.deepEqual(searchPulleys({ ...options, targetRatio: 1 + 1e-10 }), []);
    assert.deepEqual(searchPulleys({ ...options, targetRatio: 2 }), []);
    assert.deepEqual(searchAvailablePulleys({ ...options, targetRatio: 2, lengths: [520, 525] }), []);
  }
});

test('all priorities apply the same ratio feasibility filter before global inventory and shortlist limits', () => {
  let expectedKeys;
  for (const sortBy of priorities) {
    const unbounded = searchAvailablePulleys({ ...inventory, sortBy, limit: 1000 });
    assert.ok(unbounded.length < 1000);
    const expected = unbounded.filter(x => x.ratioError <= .1 + 1e-12);
    const bounded = searchAvailablePulleys({ ...inventory, sortBy, ratioTolerance: .1, limit: 1000 });
    assert.ok(expected.length > 30);
    assert.deepEqual(bounded, expected);
    assert.ok(bounded.every(x => Math.abs(x.delta) <= 2 + 1e-9));
    const keys = bounded.map(key).sort();
    if (expectedKeys) assert.deepEqual(keys, expectedKeys);
    expectedKeys = keys;
    for (const limit of [1, 7, 30]) {
      assert.deepEqual(searchAvailablePulleys({ ...inventory, sortBy, ratioTolerance: .1, limit }), expected.slice(0, limit));
      assert.deepEqual(searchAvailablePulleys({ ...inventory, lengths: [...inventory.lengths].reverse(),
        sortBy, ratioTolerance: .1, limit }), expected.slice(0, limit));
    }
  }
});

test('force priority preserves the requested 1:1 band and can choose larger equal pulleys when a fitting belt is available', () => {
  const options = { ...inventory, sortBy: 'force' };
  const unbounded = searchAvailablePulleys({ ...options, limit: 1000 });
  assert.equal(key(unbounded[0]), '74/24/650');
  assert.ok(unbounded.findIndex(x => key(x) === '50/50/650') >= 30);
  const tenPercent = searchAvailablePulleys({ ...options, ratioTolerance: .1, limit: 1 });
  assert.equal(key(tenPercent[0]), '53/48/650');
  assert.ok(tenPercent[0].ratio >= .9 && tenPercent[0].ratio <= 1.1);
  assert.ok(tenPercent[0].forceUtilization > 1.25 && tenPercent[0].forceUtilization < 1.26);
  const exact = searchAvailablePulleys({ ...options, ratioTolerance: 0, limit: 1 });
  assert.equal(key(exact[0]), '50/50/650');
  assert.equal(exact[0].ratio, 1);
  assert.ok(exact[0].forceUtilization > 1.32);
  const larger = searchAvailablePulleys({ ...options, lengths: [...options.lengths, 750], ratioTolerance: 0, limit: 1 });
  assert.equal(key(larger[0]), '70/70/750');
  assert.equal(larger[0].ratio, 1);
  assert.equal(larger[0].loadTier, 0);
  assert.ok(larger[0].forceUtilization > .94 && larger[0].forceUtilization < .95);
});

test('ratio rejection precedes scoring and load evaluation without bypassing input validation', () => {
  const noMatch = { ...pair, targetRatio: 2, ratioTolerance: 0, load: { torqueNm: Number.MAX_VALUE } };
  assert.deepEqual(searchPulleys(noMatch), []);
  assert.deepEqual(searchAvailablePulleys({ ...noMatch, lengths: [520] }), []);
  assert.deepEqual(searchPulleys({ ...pair, targetRatio: Number.MIN_VALUE, ratioTolerance: .1 }), []);
  assert.throws(() => searchPulleys({ ...noMatch, load: { torqueNm: -1 } }), /torque/i);
});

test('ratio tolerance validates even without a target, feasible geometry, or inventory', () => {
  for (const ratioTolerance of [-1, NaN, Infinity, -Infinity, '', '.1', false, {}, []]) {
    for (const targetRatio of [null, 1]) {
      assert.throws(() => searchPulleys({ ...pair, length: 5, targetRatio, ratioTolerance }), /Ratio tolerance/);
      assert.throws(() => searchAvailablePulleys({ ...pair, lengths: [], targetRatio, ratioTolerance }), /Ratio tolerance/);
    }
  }
  assert.deepEqual(searchAvailablePulleys({ ...pair, lengths: [], ratioTolerance: .1 }), []);
});
