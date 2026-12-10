import test from 'node:test';
import assert from 'node:assert/strict';
import { beltLength, solveCenter, driveGeometry, minimumCenterDistance, nearestBelts,
  torqueLoad, pitchDiameter, beltFit, searchPulleys } from '../src/solver.js';
import { estimateForceLimit, forceUtilization } from '../src/force-limit.js';

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`);
}

// Cauchy's perimeter formula integrates the width of the convex hull in each direction.
// This constructs the envelope of two circles without using the solver's tangent/arc formula.
function numericalPerimeter(driver, driven, center) {
  const r1 = driver * 5 / (2 * Math.PI), r2 = driven * 5 / (2 * Math.PI);
  const steps = 65536;
  let sum = 0;
  for (let i = 0; i < steps; i += 1) {
    const projection = center * Math.cos((i + .5) * Math.PI / steps);
    sum += Math.max(r1, projection + r2) - Math.min(-r1, projection - r2);
  }
  return sum * Math.PI / steps;
}

test('exact length, inverse, tangents, wrap, and mesh agree with independent geometric checks', t => {
  let maximumPerimeterDifference = 0;
  const cases = [[12, 200, 0], [200, 12, 0], [18, 72, 0], [18, 72, 300],
    [24, 24, 200], [200, 200, 1500], [27, 53, .01], [16, 96, 80]];
  for (const [driver, driven, extra] of cases) {
    const r1 = driver * 5 / (2 * Math.PI), r2 = driven * 5 / (2 * Math.PI);
    const center = r1 + r2 + 4 + extra;
    const perimeter = numericalPerimeter(driver, driven, center);
    const geometry = driveGeometry(driver, driven, center);
    const difference = Math.abs(geometry.length - perimeter);
    maximumPerimeterDifference = Math.max(maximumPerimeterDifference, difference);
    assert.ok(difference < 1e-5);
    close(solveCenter(driver, driven, geometry.length), center);
    close(solveCenter(driver, driven, perimeter), center, 1e-5);

    const nx = -Math.sin(geometry.alpha), ny = Math.cos(geometry.alpha);
    const tangentX = center + (r2 - r1) * nx;
    const tangentY = (r2 - r1) * ny;
    close(nx * tangentX + ny * tangentY, 0, 1e-9);
    close(Math.hypot(tangentX, tangentY), geometry.tangentLength);
    const wrap = 2 * Math.acos(Math.abs(r2 - r1) / center);
    close(geometry.smallWrapDeg, wrap * 180 / Math.PI);
    close(geometry.teethInMesh, Math.min(r1, r2) * wrap / 5);
  }
  t.diagnostic(`Maximum independent perimeter discrepancy: ${maximumPerimeterDifference.toExponential(3)} mm across ${cases.length} geometries.`);
});

test('pulley torque and belt force conserve ideal work through a full driver revolution', () => {
  for (const [driver, driven] of [[18, 72], [72, 18], [24, 24], [37, 53]]) {
    const inputTorque = 2.75;
    const load = torqueLoad(driver, driven, inputTorque);
    const inputWork = 2 * Math.PI * inputTorque;
    const beltAdvanceMeters = driver * 5 / 1000;
    close(load.forceN * beltAdvanceMeters, inputWork);
    const outputRevolutions = driver / driven;
    close(2 * Math.PI * load.drivenTorqueNm * outputRevolutions, inputWork);
    const fromOutput = torqueLoad(driver, driven, load.drivenTorqueNm, 'driven');
    close(fromOutput.forceN, load.forceN);
  }
});

test('nearest suggestions agree with exhaustive whole-belt enumeration', () => {
  for (const [driver, driven, center] of [[12, 48, 56.28448],
    [18, 72, minimumCenterDistance(18, 72) + 1], [24, 24, 202.77]]) {
    const all = [];
    for (let length = 5; length <= 1500; length += 5) {
      let actualCenter;
      try { actualCenter = solveCenter(driver, driven, length); }
      catch (error) { if (/too short/.test(error.message)) continue; throw error; }
      all.push({ length, center: actualCenter, delta: actualCenter - center });
    }
    all.sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta) || a.length - b.length);
    assert.deepEqual(nearestBelts(driver, driven, center, 7).map(x => x.length), all.slice(0, 7).map(x => x.length));
  }
});

test('numerically extreme inputs cannot hang suggestions or emit infinite fit/search results', () => {
  assert.throws(() => nearestBelts(24, 24, 1e17), /supported range/);
  assert.throws(() => nearestBelts(24, 24, Number.MAX_VALUE / 4), /supported range/);
  const fit = beltFit(24, 24, 1e308, 200);
  const expected = (1e308 / 520) * 100;
  assert.ok(Number.isFinite(fit.relativeMismatchPercent));
  assert.ok(Math.abs(fit.relativeMismatchPercent / expected - 1) < 1e-14);
  assert.throws(() => beltFit(1, 1, Number.MAX_VALUE, minimumCenterDistance(1, 1)), /numerical range/);
  assert.deepEqual(searchPulleys({ center: 8e307, length: 600, minTeeth: 24, maxTeeth: 24, tolerance: 2 }), []);
  const hugeButFinite = searchPulleys({ center: 8e307, length: 600, minTeeth: 24, maxTeeth: 24, tolerance: 8e307 })[0];
  assert.ok(Number.isFinite(hugeButFinite.score));
  close(hugeButFinite.score, 4);
  assert.throws(() => searchPulleys({ center: Number.MAX_VALUE, length: 600,
    minTeeth: 24, maxTeeth: 24, tolerance: Number.MAX_VALUE }), /numerical range/);
  assert.throws(() => searchPulleys({ center: 200, length: 600,
    minTeeth: 24, maxTeeth: 24, targetRatio: Number.MIN_VALUE, tolerance: 50 }), /numerical range/);
});

test('equivalent torque at the estimate boundary stays within the estimate after float roundoff', () => {
  const estimate = estimateForceLimit(40, 40, 200, 600);
  const torqueAtLimit = estimate.limitN * pitchDiameter(40) / 2000;
  const load = torqueLoad(40, 40, torqueAtLimit);
  assert.deepEqual(forceUtilization(load.forceN, estimate), { ratio: 1, state: 'near' });
  const [candidate] = searchPulleys({ center: 200, length: 600, minTeeth: 40, maxTeeth: 40,
    load: { torqueNm: torqueAtLimit } });
  assert.equal(candidate.loadTier, 0);
  assert.equal(candidate.forceUtilization, 1);
  assert.deepEqual(forceUtilization(.7 * estimate.limitN, estimate), { ratio: .7, state: 'near' });
  assert.equal(forceUtilization(estimate.limitN * (1 + 1e-10), estimate).state, 'over');
  assert.equal(forceUtilization(estimate.limitN * (.7 - 1e-10), estimate).state, 'low');
});

test('displayed minimum dimensions round upward so the stated minimum is accepted', () => {
  let centerMessage;
  assert.throws(() => beltLength(28, 28, 48), error => {
    centerMessage = error.message;
    return error instanceof RangeError;
  });
  const displayedCenter = Number(centerMessage.match(/at least ([\d.]+) mm/)[1]);
  assert.equal(displayedCenter, 48.57);
  assert.ok(displayedCenter >= minimumCenterDistance(28, 28));
  assert.doesNotThrow(() => beltLength(28, 28, displayedCenter));

  let lengthMessage;
  assert.throws(() => solveCenter(26, 26, 200), error => {
    lengthMessage = error.message;
    return error instanceof RangeError;
  });
  const displayedLength = Number(lengthMessage.match(/Minimum pitch length is ([\d.]+) mm/)[1]);
  assert.equal(displayedLength, 220.77);
  assert.ok(solveCenter(26, 26, displayedLength) >= minimumCenterDistance(26, 26));
});
