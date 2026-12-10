import test from 'node:test';
import assert from 'node:assert/strict';
import { searchFixedPulleys, searchAvailablePulleys, solveCenter, beltLength,
  minimumCenterDistance } from '../src/solver.js';

const priorities = ['balanced', 'spacing', 'force'];
const pair = { driver: 24, driven: 24, center: 200 };

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`);
}

test('fixed-pulley generated and inventory searches enforce inclusive center boundaries and zero tolerance', () => {
  // For equal 24T pulleys, C = (L - 120) / 2 independently of the tangent solver.
  for (const sortBy of priorities) {
    const options = { ...pair, tolerance: 2.5, sortBy, load: { torqueNm: 1 } };
    const generated = searchFixedPulleys(options);
    assert.deepEqual(generated.map(x => x.length).sort((a, b) => a - b), [515, 520, 525]);
    assert.deepEqual(searchFixedPulleys({ ...options, lengths: [525, 515, 520, 515, 510, 530] }), generated);
    assert.ok(generated.every(x => x.withinTolerance && Math.abs(x.delta) <= 2.5 + 1e-9));
    assert.deepEqual(searchFixedPulleys({ ...options, tolerance: 2.5 - 1e-7 }).map(x => x.length), [520]);
    assert.deepEqual(searchFixedPulleys({ ...options, tolerance: 0 }).map(x => x.length), [520]);
    assert.deepEqual(searchFixedPulleys({ ...options, center: 200 + .5e-9, tolerance: 0 }).map(x => x.length), [520]);
    assert.deepEqual(searchFixedPulleys({ ...options, center: 200 + 1e-7, tolerance: 0 }), []);
    assert.deepEqual(searchFixedPulleys({ ...options, lengths: [515, 525], tolerance: 0 }), []);
  }
});

test('generated belts match independent exhaustive enumeration and preserve flange clearance', () => {
  for (const [driver, driven, center, tolerance] of [[24, 24, 40, 5], [14, 80, 100, 200], [18, 72, 200, 8]]) {
    const expected = [];
    for (let length = 5; length <= 1000; length += 5) {
      let actualCenter;
      try { actualCenter = solveCenter(driver, driven, length); }
      catch (error) { if (/too short/.test(error.message)) continue; throw error; }
      if (Math.abs(actualCenter - center) <= tolerance + 1e-9) expected.push(length);
    }
    const results = searchFixedPulleys({ driver, driven, center, tolerance, limit: 1000 });
    assert.ok(results.length > 0);
    assert.deepEqual(results.map(x => x.length).sort((a, b) => a - b), expected);
    for (const result of results) {
      assert.ok(result.center >= minimumCenterDistance(driver, driven) - 1e-9);
      close(beltLength(driver, driven, result.center), result.length);
    }
  }
  const belowFlangeTarget = searchFixedPulleys({ driver: 24, driven: 24, center: 40, tolerance: 5 });
  assert.deepEqual(belowFlangeTarget.map(x => x.length), [205, 210]);
  assert.ok(belowFlangeTarget.every(x => x.lengthError === null));
  assert.deepEqual(searchFixedPulleys({ driver: 24, driven: 24, center: 40, tolerance: 0 }), []);
  assert.deepEqual(searchFixedPulleys({ driver: 24, driven: 24, lengths: [200, 205] }).map(x => x.length), [205]);
});

test('generated whole-tooth belts stop at the app 50000 mm bound without changing inventory validation', () => {
  const atMaximum = searchFixedPulleys({ ...pair, center: 24940, tolerance: 0 });
  assert.deepEqual(atMaximum.map(x => x.length), [50000]);
  assert.deepEqual(searchFixedPulleys({ ...pair, center: 24942.5, tolerance: 0 }), []);
  assert.deepEqual(searchFixedPulleys({ ...pair, center: 1e100, tolerance: 2 }), []);
  // Explicit inventory follows the existing solver contract; UI limits are checked by the app.
  assert.deepEqual(searchFixedPulleys({ ...pair, center: 24942.5, tolerance: 0, lengths: [50005] })
    .map(x => x.length), [50005]);
});

test('force ranking evaluates every generated or inventory belt before the shortlist limit', () => {
  const options = { driver: 14, driven: 80, center: 100, tolerance: 200, load: { torqueNm: .3 } };
  const balanced = searchFixedPulleys({ ...options, limit: 1000 });
  const inventory = balanced.map(x => x.length).reverse();
  assert.ok(balanced.length > 30 && balanced.length <= 100);
  assert.equal(balanced[0].length, 465);
  assert.ok(balanced.findIndex(x => x.length === 720) >= 30);
  for (const lengths of [null, inventory]) {
    const force = searchFixedPulleys({ ...options, lengths, sortBy: 'force', limit: 1 });
    assert.equal(force[0].length, 720);
    assert.ok(force[0].forceUtilization < balanced[0].forceUtilization);
    close(force[0].forceLimitN / balanced[0].forceLimitN, 1 / .6);
    for (const sortBy of priorities) {
      const all = searchFixedPulleys({ ...options, lengths, sortBy, limit: 1000 });
      for (const limit of [1, 7, 30]) {
        assert.deepEqual(searchFixedPulleys({ ...options, lengths, sortBy, limit }), all.slice(0, limit));
      }
    }
  }
});

test('targetless center solving ranks load utilization without inventing a preferred spacing or ratio error', () => {
  const options = { driver: 14, driven: 48, lengths: [500, 340, 450, 350, 400], load: { torqueNm: .3 } };
  const balanced = searchFixedPulleys(options);
  const force = searchFixedPulleys({ ...options, sortBy: 'force' });
  assert.deepEqual(balanced.map(x => x.length), [450, 500, 350, 400, 340]);
  assert.deepEqual(force, balanced);
  for (const candidate of balanced) {
    assert.equal(candidate.delta, null);
    assert.equal(candidate.lengthError, null);
    assert.equal(candidate.ratioError, 0);
    assert.equal(candidate.score, .1 * (candidate.forceUtilization ?? 0));
  }
  const noLoad = searchFixedPulleys({ ...options, load: null });
  // With no target or load, these are equal-ranked choices; length gives stable display order only.
  assert.deepEqual(noLoad.map(x => x.length), [340, 350, 400, 450, 500]);
  assert.ok(noLoad.every(x => x.score === 0 && !Object.hasOwn(x, 'loadTier')));
});

test('spacing means closest to the explicit target, and changing that target changes the winner', () => {
  const options = { driver: 24, driven: 24, lengths: [510, 520, 530], tolerance: 10, sortBy: 'spacing' };
  const at200 = searchFixedPulleys({ ...options, center: 200 });
  assert.equal(at200[0].length, 520);
  close(at200[0].center, 200);
  assert.ok(at200.some(x => x.center < at200[0].center)); // A shorter layout is not a better fit.
  const at204 = searchFixedPulleys({ ...options, center: 204 });
  assert.equal(at204[0].length, 530);
  close(at204[0].delta, 1);
  const at196 = searchFixedPulleys({ ...options, center: 196 });
  assert.equal(at196[0].length, 510);
  close(at196[0].delta, -1);
  const tied = searchFixedPulleys({ ...options, center: 200, lengths: [530, 510], tolerance: 5 });
  assert.deepEqual(tied.map(x => x.length), [510, 530]);
  close(Math.abs(tied[0].delta), Math.abs(tied[1].delta));
  assert.deepEqual(searchFixedPulleys({ ...options, center: 200, lengths: [510, 530], tolerance: 5 }), tied);
});

test('spacing requires a comparison target even with empty or infeasible inventory', () => {
  for (const lengths of [[], [5], [510, 520, 530]]) {
    assert.throws(() => searchFixedPulleys({ driver: 24, driven: 24, lengths, sortBy: 'spacing' }),
      /Spacing priority requires a target center distance/);
    assert.throws(() => searchFixedPulleys({ driver: 24, driven: 24, center: null,
      lengths, sortBy: 'spacing', load: { torqueNm: 2 } }), /target center distance/);
  }
});

test('unsupported ratings remain last for Balanced and Force, including zero torque and a closer unsupported belt', () => {
  for (const torqueNm of [0, .3]) {
    const options = { driver: 24, driven: 24, center: 100, tolerance: 50, load: { torqueNm } };
    const spacing = searchFixedPulleys({ ...options, sortBy: 'spacing' });
    assert.equal(spacing[0].length, 320);
    assert.equal(spacing[0].loadTier, 2);
    for (const sortBy of ['balanced', 'force']) {
      const results = searchFixedPulleys({ ...options, sortBy, limit: 1000 });
      assert.equal(results[0].length, 350);
      assert.equal(results[0].loadTier, 0);
      const firstUnknown = results.findIndex(x => x.forceUtilization === null);
      assert.ok(firstUnknown > 0);
      assert.ok(results.slice(firstUnknown).every(x => x.loadTier === 2 && x.forceLimitN === null));
    }
  }
  const allUnknown = searchFixedPulleys({ driver: 12, driven: 24, lengths: [500, 400, 450],
    load: { torqueNm: 1 }, sortBy: 'force' });
  assert.deepEqual(allUnknown.map(x => x.length), [400, 450, 500]);
  assert.ok(allUnknown.every(x => x.forceUtilization === null));
});

test('fixed-pulley candidates use identical load fields, scores, and ordering to pulley search when a target exists', () => {
  const lengths = [570, 580, 585, 600, 620];
  for (const load of [null, { torqueNm: 2, reference: 'driver' }, { torqueNm: 4, reference: 'driven' }]) {
    for (const sortBy of priorities.filter(priority => load !== null || priority !== 'force')) {
      const fixed = searchFixedPulleys({ driver: 24, driven: 48, center: 200, tolerance: 25, lengths, load, sortBy });
      const searched = searchAvailablePulleys({ center: 200, tolerance: 25, lengths, load, sortBy,
        minTeeth: 24, maxTeeth: 48, toothStep: 24, limit: 1000 })
        .filter(x => x.driver === 24 && x.driven === 48);
      assert.equal(fixed.length, lengths.length);
      assert.deepEqual(fixed, searched);
    }
  }
});

test('fixed search validates all options even for an empty inventory or no feasible center', () => {
  const empty = { ...pair, lengths: [] };
  for (const invalid of [{ driver: 0 }, { driven: 24.5 }, { center: NaN }, { center: '' },
    { tolerance: -1 }, { tolerance: Infinity }, { tolerance: null }, { limit: 0 }, { limit: 1001 },
    { sortBy: 'ratio' }, { sortBy: 'invalid' }, { sortBy: 'force' },
    { load: { torqueNm: -1 } }, { load: { torqueNm: 1, reference: 'smaller' } }]) {
    assert.throws(() => searchFixedPulleys({ ...empty, ...invalid }), RangeError);
  }
  assert.throws(() => searchFixedPulleys({ driver: 24, driven: 24 }), /Provide belt lengths/);
  assert.throws(() => searchFixedPulleys({ ...empty, center: null, sortBy: 'ratio' }), /fixed/);
  assert.throws(() => searchFixedPulleys({ ...empty, lengths: [5, 521] }), /multiple of 5/);
  assert.throws(() => searchFixedPulleys({ ...empty, lengths: '520' }), TypeError);
  assert.deepEqual(searchFixedPulleys(empty), []);
  assert.deepEqual(searchFixedPulleys({ ...empty, center: null }), []);
  assert.deepEqual(searchFixedPulleys({ ...pair, lengths: [525], tolerance: 0,
    load: { torqueNm: Number.MAX_VALUE } }), []);
});
