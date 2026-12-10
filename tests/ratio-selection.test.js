import test from 'node:test';
import assert from 'node:assert/strict';
import { CENTER_ERROR_WEIGHT, FORCE_UTILIZATION_WEIGHT, searchPulleys, searchAvailablePulleys } from '../src/solver.js';

function close(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`);
}

const defaults = { center: 200, minTeeth: 18, maxTeeth: 80, tolerance: 2 };
const key = candidate => `${candidate.driver}/${candidate.driven}/${candidate.length}`;

test('desired ratios 1 through 4 strongly influence 580 and 585 mm recommendations within physical/load constraints', () => {
  const cases = [
    { length: 580, torqueNm: null, pairs: [[36, 36], [24, 48], [18, 53], [18, 53]] },
    { length: 585, torqueNm: null, pairs: [[37, 37], [24, 49], [18, 54], [18, 55]] },
    { length: 580, torqueNm: 2, pairs: [[36, 36], [24, 48], [24, 48], [24, 48]] },
    { length: 585, torqueNm: 2, pairs: [[37, 37], [24, 49], [24, 49], [24, 49]] },
  ];
  for (const { length, torqueNm, pairs } of cases) {
    for (const targetRatio of [1, 2, 3, 4]) {
      const load = torqueNm === null ? null : { torqueNm, reference: 'driver', maxRpm: 1000, serviceFactor: 2 };
      const results = searchPulleys({ ...defaults, length, targetRatio, load });
      const best = results[0];
      assert.deepEqual([best.driver, best.driven], pairs[targetRatio - 1],
        `belt ${length}, torque ${torqueNm}, desired ratio ${targetRatio}`);
      assert.equal(best.withinTolerance, true);
      if (torqueNm !== null) assert.equal(best.loadTier, 0);
      if (targetRatio === 3 && torqueNm === 2) {
        // A 3:1 pair is not available inside both the center and force limits.
        assert.equal(results.some(x => x.withinTolerance && x.loadTier === 0 && x.ratioError <= .05), false);
      }
    }
  }
});

test('relative center error has four times ratio-error weight and is independent of tolerance scaling', () => {
  assert.equal(CENTER_ERROR_WEIGHT, 4);
  assert.equal(FORCE_UTILIZATION_WEIGHT, .1);
  const pair = { length: 520, minTeeth: 24, maxTeeth: 24, tolerance: 10 };
  const [centerOnly] = searchPulleys({ ...pair, center: 200 / 1.01, targetRatio: 1 });
  const [ratioOnly] = searchPulleys({ ...pair, center: 200, targetRatio: 1 / 1.01 });
  close(centerOnly.score, 4 * ratioOnly.score);
  close(centerOnly.score, .04);
  close(ratioOnly.score, .01);
  const [smallTolerance] = searchPulleys({ ...pair, center: 198, targetRatio: 1, tolerance: 2 });
  const [largeTolerance] = searchPulleys({ ...pair, center: 198, targetRatio: 1, tolerance: 10 });
  close(smallTolerance.score, largeTolerance.score);
  assert.equal(smallTolerance.withinTolerance, true);
  assert.equal(largeTolerance.withinTolerance, true);
  assert.deepEqual(searchPulleys({ ...pair, center: 198, targetRatio: 1, tolerance: .1 }), []);
});

test('relative scoring scales with the mechanism and changes continuously near a target ratio', () => {
  const settings = { center: 200, length: 585, minTeeth: 24, maxTeeth: 48, toothStep: 24, targetRatio: 2, tolerance: 10 };
  const candidate = searchPulleys(settings).find(x => x.driver === 24 && x.driven === 48);
  const doubled = searchPulleys({ ...settings, center: 400, length: 1170, minTeeth: 48, maxTeeth: 96, toothStep: 48 })
    .find(x => x.driver === 48 && x.driven === 96);
  close(candidate.score, doubled.score);
  for (const offset of [-1e-5, 1e-5]) {
    const varied = searchPulleys({ ...settings, targetRatio: 2 + offset })
      .find(x => x.driver === 24 && x.driven === 48);
    assert.ok(Math.abs(varied.score - candidate.score) < 6e-6);
  }
});

test('multi-belt shortlist retains the strong ratio match before truncation and respects force limits', () => {
  const settings = { ...defaults, lengths: [580, 585], targetRatio: 3, limit: 1 };
  const noLoad = searchAvailablePulleys(settings);
  assert.equal(key(noLoad[0]), '18/54/585');
  assert.equal(noLoad[0].ratio, 3);
  const loaded = searchAvailablePulleys({ ...settings, load: { torqueNm: 2 } });
  assert.equal(key(loaded[0]), '24/49/585');
  assert.equal(loaded[0].loadTier, 0);
  const exactUnderLoad = searchPulleys({ ...defaults, length: 585, targetRatio: 3, load: { torqueNm: 2 } })
    .find(x => x.driver === 18 && x.driven === 54);
  assert.equal(exactUnderLoad.withinTolerance, true);
  assert.equal(exactUnderLoad.loadTier, 1);
  assert.ok(exactUnderLoad.forceUtilization > 1.32);
});
