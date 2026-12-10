import test from 'node:test';
import assert from 'node:assert/strict';
import { beltLength, pitchDiameter, minimumCenterDistance } from '../src/solver.js';
import { estimateForceLimit, forceUtilization, fullTeethInMesh } from '../src/force-limit.js';

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`);
}

test('known 24T rating converts torque to force and applies all conservative factors', () => {
  const estimate = estimateForceLimit(24, 24, 240, 600);
  assert.equal(estimate.supported, true);
  assert.equal(estimate.referenceRpm, 1000);
  assert.equal(estimate.referenceTorqueNm, 2.8);
  assert.equal(estimate.tableTeeth, 24);
  assert.deepEqual(estimate.bracketTeeth, [24]);
  close(estimate.referenceForceN, 140 * Math.PI / 3);
  close(estimate.limitN, 140 * Math.PI / 3 * 1.89 * .8 / 2);
  assert.equal(estimate.fullTeeth, 12);
  assert.equal(estimate.engagementFactor, 1);
  assert.equal(estimate.widthFactor, 1.89);
  assert.equal(estimate.lengthFactor, .8);
  assert.match(estimate.caveat, /not a guarantee/);
});

test('RPM is rounded upward to an available row and service factor scales the estimate', () => {
  for (const [maxRpm, referenceRpm, torque] of [[1, 1000, 2.8], [1000, 1000, 2.8],
    [1000.01, 3000, 2.1], [3000, 3000, 2.1], [3001, 5000, 1.8],
    [5000, 5000, 1.8], [5000.01, 8000, 1.5], [8001, 10000, 1.3], [10000, 10000, 1.3]]) {
    const estimate = estimateForceLimit(24, 24, 240, 600, { maxRpm });
    assert.equal(estimate.referenceRpm, referenceRpm);
    assert.equal(estimate.referenceTorqueNm, torque);
  }
  const baseline = estimateForceLimit(24, 24, 240, 600);
  const doubled = estimateForceLimit(24, 24, 240, 600, { serviceFactor: 4 });
  close(doubled.limitN, baseline.limitN / 2);
  assert.equal(doubled.serviceFactor, 4);
});

test('intermediate teeth use the lower bracketing force rather than interpolating torque', () => {
  const estimate = estimateForceLimit(17, 30, 200, 520, { maxRpm: 5000 });
  const force16 = 1.2 / (pitchDiameter(16) / 2000);
  const force18 = 1.3 / (pitchDiameter(18) / 2000);
  assert.deepEqual(estimate.bracketTeeth, [16, 18]);
  assert.equal(estimate.tableTeeth, 18);
  close(estimate.referenceForceN, Math.min(force16, force18));
  assert.ok(estimate.referenceForceN < (force16 + force18) / 2);
  const other = estimateForceLimit(21, 30, 200, 530, { maxRpm: 3000 });
  assert.deepEqual(other.bracketTeeth, [20, 22]);
  assert.equal(other.tableTeeth, 20);
});

test('ratings use the smaller faster pulley and remain identical when the drive is swapped', () => {
  const forward = estimateForceLimit(24, 80, 200, 700);
  const reverse = estimateForceLimit(80, 24, 200, 700);
  assert.equal(forward.supported, true);
  assert.equal(forward.smallPulleyTeeth, 24);
  assert.deepEqual(reverse, forward);
  // The larger pulley may exceed the highest table column.
  assert.equal(estimateForceLimit(24, 1000, 2000, 7000).supported, true);
});

test('whole engaged teeth select mesh factors with no added credit above six teeth', () => {
  const small = 14, large = 72;
  const radiusDifference = (pitchDiameter(large) - pitchDiameter(small)) / 2;
  for (const [geometricTeeth, fullTeeth, factor] of [[3.95, 3, .4], [4.5, 4, .6], [5.5, 5, .8], [6.5, 6, 1]]) {
    const alpha = Math.PI / 2 - Math.PI * geometricTeeth / small;
    const center = radiusDifference / Math.sin(alpha);
    const length = beltLength(small, large, center);
    const estimate = estimateForceLimit(small, large, center, length);
    assert.equal(estimate.supported, true);
    assert.equal(estimate.fullTeeth, fullTeeth);
    assert.equal(estimate.engagementFactor, factor);
    close(estimate.limitN, estimate.referenceForceN * 1.89 * .8 * factor / 2);
  }
  const equal = estimateForceLimit(14, 14, 200, 470);
  assert.equal(equal.fullTeeth, 7);
  assert.equal(equal.engagementFactor, 1);
  // A mathematically exact six engaged teeth must survive roundoff in the inverse trig.
  const center = (pitchDiameter(72) - pitchDiameter(18)) / (2 * Math.sin(Math.PI / 6));
  const six = estimateForceLimit(18, 72, center, beltLength(18, 72, center));
  assert.equal(six.fullTeeth, 6);
  assert.equal(six.engagementFactor, 1);
});

test('shared full-tooth counting consistently handles integer-boundary roundoff', () => {
  assert.equal(fullTeethInMesh(6), 6);
  assert.equal(fullTeethInMesh(6 - .5e-9), 6);
  assert.equal(fullTeethInMesh(6 - 2e-9), 5);
  assert.equal(fullTeethInMesh(6 + 2e-9), 6);
  assert.equal(fullTeethInMesh(0), 0);
  for (const value of [-1, NaN, Infinity, '', '6']) {
    assert.throws(() => fullTeethInMesh(value), RangeError);
  }
});

test('unsupported ranges and insufficient engagement return no estimate rather than extrapolating', () => {
  const short = estimateForceLimit(24, 24, 100, 345);
  assert.equal(short.supported, false);
  assert.equal(short.limitN, null);
  assert.match(short.reason, /350/);
  assert.equal(estimateForceLimit(24, 24, 115, 350).supported, true);
  for (const [teeth, maxRpm] of [[13, 1000], [73, 1000], [49, 8000], [37, 10000]]) {
    const estimate = estimateForceLimit(teeth, teeth, 200, 1000, { maxRpm });
    assert.equal(estimate.supported, false);
    assert.equal(estimate.limitN, null);
    assert.match(estimate.reason, /reference row/);
  }
  for (const [teeth, maxRpm] of [[14, 1000], [72, 5000], [48, 8000], [36, 10000]]) {
    assert.equal(estimateForceLimit(teeth, teeth, 200, 1000, { maxRpm }).supported, true);
  }
  const minimumSpacing = minimumCenterDistance(14, 1000);
  const lowMesh = estimateForceLimit(14, 1000, minimumSpacing, 10000);
  assert.ok(lowMesh.fullTeeth <= 2);
  assert.equal(lowMesh.supported, false);
  assert.equal(lowMesh.limitN, null);
  assert.equal(lowMesh.engagementFactor, 0);
  assert.match(lowMesh.reason, /three full teeth/);
});

test('force estimate validates numeric assumptions and physical geometry', () => {
  for (const maxRpm of [0, -1, 10001, NaN, Infinity, '6000', null]) {
    assert.throws(() => estimateForceLimit(24, 24, 200, 520, { maxRpm }), RangeError);
  }
  for (const serviceFactor of [0, 1.99, 10.01, NaN, Infinity, '2', null]) {
    assert.throws(() => estimateForceLimit(24, 24, 200, 520, { serviceFactor }), RangeError);
  }
  for (const length of [0, -1, NaN, Infinity, '520', null]) {
    assert.throws(() => estimateForceLimit(24, 24, 200, length), RangeError);
  }
  assert.throws(() => estimateForceLimit(24.5, 24, 200, 520), RangeError);
  assert.throws(() => estimateForceLimit(24, 24, 10, 520), /clearance/);
});

test('minimum 60-degree wrap is enforced even when three or more full teeth engage', () => {
  const small = 32, large = 1000;
  const minimumSpacing = minimumCenterDistance(small, large);
  const extreme = estimateForceLimit(small, large, minimumSpacing, beltLength(small, large, minimumSpacing));
  assert.ok(extreme.fullTeeth >= 3);
  assert.equal(extreme.supported, false);
  assert.equal(extreme.limitN, null);
  assert.match(extreme.reason, /minimum 60° wrap/);
  assert.deepEqual(forceUtilization(0, extreme), { ratio: null, state: 'unavailable' });

  const radiusDifference = (pitchDiameter(large) - pitchDiameter(small)) / 2;
  const atWrap = degrees => {
    const center = radiusDifference / Math.cos(degrees * Math.PI / 360);
    return estimateForceLimit(small, large, center, beltLength(small, large, center));
  };
  assert.equal(atWrap(60).supported, true);
  assert.equal(atWrap(60 - 0.5e-9).supported, true);
  assert.equal(atWrap(60 - 1e-7).supported, false);
});

test('utilization thresholds distinguish low, near, over, and unsupported even at zero force', () => {
  const estimate = { supported: true, limitN: 100 };
  assert.deepEqual(forceUtilization(0, estimate), { ratio: 0, state: 'low' });
  const low = forceUtilization(69.9, estimate);
  close(low.ratio, .699);
  assert.equal(low.state, 'low');
  assert.deepEqual(forceUtilization(70, estimate), { ratio: .7, state: 'near' });
  assert.deepEqual(forceUtilization(100, estimate), { ratio: 1, state: 'near' });
  assert.deepEqual(forceUtilization(101, estimate), { ratio: 1.01, state: 'over' });
  assert.deepEqual(forceUtilization(0, { supported: false, limitN: null }), { ratio: null, state: 'unavailable' });
  assert.deepEqual(forceUtilization(0, null), { ratio: null, state: 'unavailable' });
  for (const force of [-1, NaN, Infinity, '', '0']) {
    assert.throws(() => forceUtilization(force, estimate), RangeError);
  }
  for (const limitN of [0, -1, NaN, Infinity, null]) {
    assert.throws(() => forceUtilization(10, { supported: true, limitN }), RangeError);
  }
});
