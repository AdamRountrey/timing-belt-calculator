import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_PITCH_CLEARANCE, minimumCenterDistance, pitchDiameter, beltLength, solveCenter,
  driveGeometry, beltFit, nearestBelts, beltOptions, searchPulleys, searchAvailablePulleys } from '../src/solver.js';

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`);
}

function hasClearance(driver, driven, center) {
  assert.ok(center - (pitchDiameter(driver) + pitchDiameter(driven)) / 2 >= 4 - 1e-9);
}

test('minimum shaft spacing adds exactly 4 mm and every direct geometry route enforces the boundary', () => {
  assert.equal(MIN_PITCH_CLEARANCE, 4);
  const minimum = minimumCenterDistance(24, 24);
  close(minimum, 120 / Math.PI + 4);
  close(minimumCenterDistance(18, 48), (18 + 48) * 5 / (2 * Math.PI) + 4);
  const lengthAtMinimum = 120 + 2 * minimum;
  close(beltLength(24, 24, minimum), lengthAtMinimum);
  close(beltLength(24, 24, minimum + 1e-6), lengthAtMinimum + 2e-6);
  close(driveGeometry(24, 24, minimum).clearance, 4);
  assert.equal(beltFit(24, 24, lengthAtMinimum, minimum).state, 'matched');
  for (const operation of [
    () => beltLength(24, 24, minimum - 1e-6),
    () => driveGeometry(24, 24, minimum - 1e-6),
    () => beltFit(24, 24, lengthAtMinimum, minimum - 1e-6),
  ]) assert.throws(operation, /clearance.*includes 4 mm flange allowance/);
  assert.throws(() => minimumCenterDistance(24.5, 24), RangeError);
});

test('inverse center solving rejects a 200 mm belt on 24T pulleys but accepts 205 mm', () => {
  const minimum = minimumCenterDistance(24, 24);
  const minimumLength = 120 + 2 * minimum;
  close(solveCenter(24, 24, minimumLength), minimum);
  assert.throws(() => solveCenter(24, 24, minimumLength - 1e-6), /includes 4 mm flange allowance/);
  assert.throws(() => solveCenter(24, 24, 200), /too short/);
  close(solveCenter(24, 24, 205), 42.5);
  hasClearance(24, 24, solveCenter(24, 24, 205));
});

test('nearest and available belt suggestions all honor the flange allowance', () => {
  for (const [driver, driven] of [[24, 24], [18, 72]]) {
    const minimum = minimumCenterDistance(driver, driven);
    const nearest = nearestBelts(driver, driven, minimum, 5);
    assert.equal(nearest.length, 5);
    for (const choice of nearest) hasClearance(driver, driven, choice.center);
    const floorLength = Math.floor(beltLength(driver, driven, minimum) / 5) * 5;
    const inventory = beltOptions(driver, driven, minimum, [floorLength - 5, floorLength, floorLength + 5, floorLength + 10]);
    assert.equal(inventory.length, 2);
    for (const choice of inventory) hasClearance(driver, driven, choice.center);
  }
  assert.equal(nearestBelts(24, 24, minimumCenterDistance(24, 24), 1)[0].length, 205);
  assert.deepEqual(beltOptions(24, 24, minimumCenterDistance(24, 24), [195, 200, 205, 210]).map(x => x.length), [205, 210]);
});

test('single and multi-belt pulley searches filter invalid spacing and flag too-close target centers', () => {
  const pair = { center: 40, minTeeth: 24, maxTeeth: 24, tolerance: 5 };
  assert.deepEqual(searchPulleys({ ...pair, length: 200 }), []);
  const valid = searchPulleys({ ...pair, length: 205 });
  assert.equal(valid.length, 1);
  close(valid[0].center, 42.5);
  assert.equal(valid[0].lengthError, null);
  assert.equal(valid[0].withinTolerance, true);
  const validTarget = searchPulleys({ ...pair, center: minimumCenterDistance(24, 24), length: 205 });
  assert.notEqual(validTarget[0].lengthError, null);
  const settings = { center: 45, minTeeth: 18, maxTeeth: 48, toothStep: 3, targetRatio: 2 };
  for (const length of [200, 205, 210, 350]) {
    const results = searchPulleys({ ...settings, length });
    for (const candidate of results) hasClearance(candidate.driver, candidate.driven, candidate.center);
  }
  for (const load of [null, { torqueNm: 1 }]) {
    const results = searchAvailablePulleys({ ...settings, lengths: [200, 205, 210, 350], limit: 1000, load });
    assert.ok(results.length > 0);
    for (const candidate of results) hasClearance(candidate.driver, candidate.driven, candidate.center);
  }
});
