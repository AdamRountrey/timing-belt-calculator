import test from 'node:test';
import assert from 'node:assert/strict';
import { PITCH, WIDTH, pitchDiameter, minimumCenterDistance, torqueLoad, beltLength, solveCenter, driveGeometry, beltFit, nearestBelts,
  searchPulleys, parseBeltLengths, beltOptions, searchAvailablePulleys } from '../src/solver.js';

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`);
}

test('HTD 5M constants and equal pulleys have the independent stadium solution', () => {
  assert.equal(PITCH, 5);
  assert.equal(WIDTH, 15);
  close(pitchDiameter(24), 120 / Math.PI);
  close(beltLength(24, 24, 200), 520);
  close(solveCenter(24, 24, 520), 200);
  const geometry = driveGeometry(24, 24, 200);
  close(geometry.smallWrapDeg, 180);
  close(geometry.teethInMesh, 12);
  close(geometry.tangentLength, 200);
  close(geometry.ratio, 1);
});

test('torque gives net tangential force at the pitch radius with consistent driver and driven references', () => {
  const fromDriver = torqueLoad(24, 48, 2);
  close(fromDriver.referenceRadiusMm, 60 / Math.PI);
  close(fromDriver.forceN, 100 * Math.PI / 3);
  close(fromDriver.driverTorqueNm, 2);
  close(fromDriver.drivenTorqueNm, 4);
  assert.equal(fromDriver.reference, 'driver');
  assert.equal(fromDriver.torqueNm, 2);
  const fromDriven = torqueLoad(24, 48, 4, 'driven');
  close(fromDriven.referenceRadiusMm, 120 / Math.PI);
  close(fromDriven.forceN, fromDriver.forceN);
  close(fromDriven.driverTorqueNm, 2);
  close(fromDriven.drivenTorqueNm, 4);
  assert.equal(fromDriven.reference, 'driven');
  assert.equal(fromDriven.torqueNm, 4);
});

test('tangential force scales linearly with torque and inversely with reference pulley size', () => {
  const base = torqueLoad(24, 48, 2);
  const doubledTorque = torqueLoad(24, 48, 4);
  close(doubledTorque.forceN, 2 * base.forceN);
  close(doubledTorque.drivenTorqueNm, 2 * base.drivenTorqueNm);
  const swapped = torqueLoad(48, 24, 2);
  close(swapped.forceN, base.forceN / 2);
  close(swapped.driverTorqueNm, 2);
  close(swapped.drivenTorqueNm, 1);
  for (const reference of ['driver', 'driven']) {
    const zero = torqueLoad(24, 48, 0, reference);
    assert.equal(zero.forceN, 0);
    assert.equal(zero.driverTorqueNm, 0);
    assert.equal(zero.drivenTorqueNm, 0);
  }
});

test('torque load rejects invalid inputs and nonfinite force or output torque', () => {
  for (const torque of [-1, NaN, Infinity, -Infinity, '', '2', null, undefined]) {
    assert.throws(() => torqueLoad(24, 48, torque), RangeError);
  }
  for (const reference of ['', 'input', 'output', null, 0]) {
    assert.throws(() => torqueLoad(24, 48, 2, reference), /reference/);
  }
  for (const teeth of [0, -1, 24.5, NaN, Infinity, '24']) {
    assert.throws(() => torqueLoad(teeth, 48, 2), RangeError);
    assert.throws(() => torqueLoad(24, teeth, 2), RangeError);
  }
  assert.throws(() => torqueLoad(24, 48, Number.MAX_VALUE), /numerical range/);
  assert.throws(() => torqueLoad(1000, Number.MAX_SAFE_INTEGER, 1e300), /numerical range/);
});

test('unequal pulleys agree with independent numerical integration of their convex pitch envelope', () => {
  const driver = 18, driven = 60, center = 160;
  const r1 = driver * 5 / (2 * Math.PI), r2 = driven * 5 / (2 * Math.PI);
  // Cauchy perimeter formula: integrate the width of the convex hull over angle [0, pi].
  let integral = 0;
  const steps = 100000;
  for (let i = 0; i < steps; i += 1) {
    const angle = (i + 0.5) * Math.PI / steps;
    const projection = center * Math.cos(angle);
    integral += Math.max(r1, projection + r2) - Math.min(-r1, projection - r2);
  }
  integral *= Math.PI / steps;
  close(beltLength(driver, driven, center), integral, 1e-7);
});

test('forward/inverse lengths round-trip, including minimum flange spacing and widely separated pulleys', () => {
  for (const [driver, driven] of [[12, 80], [80, 12], [24, 36], [60, 60], [1, 1000]]) {
    const minimum = minimumCenterDistance(driver, driven);
    for (const factor of [1, 1.000001, 1.2, 5, 1000]) {
      const center = minimum * factor;
      const length = beltLength(driver, driven, center);
      close(solveCenter(driver, driven, length), center, Math.max(1e-9, center * 1e-12));
      close(beltLength(driven, driver, center), length, 1e-9);
    }
  }
});

test('path increases strictly with center distance and wrap follows the smaller pulley', () => {
  let previous = 0;
  for (let center = 70; center < 1000; center += 11) {
    const length = beltLength(18, 60, center);
    assert.ok(length > previous);
    previous = length;
  }
  const a = driveGeometry(18, 60, 160);
  const b = driveGeometry(60, 18, 160);
  close(a.smallWrapDeg, b.smallWrapDeg);
  close(a.driverWrapDeg + a.drivenWrapDeg, 360);
  close(a.driverWrapDeg, a.smallWrapDeg);
  close(b.drivenWrapDeg, b.smallWrapDeg);
  close(a.ratio, 60 / 18);
  close(b.ratio, 18 / 60);
  assert.ok(a.teethInMesh < 9);
});

test('insufficient clearance, impossible length, fractional teeth, and nonfinite dimensions are rejected', () => {
  assert.throws(() => beltLength(24, 24, 30), /clearance/);
  assert.throws(() => solveCenter(24, 24, 150), /too short/);
  for (const value of [0, -1, NaN, Infinity, '24', 24.5]) {
    assert.throws(() => pitchDiameter(value), RangeError);
  }
  for (const value of [0, -1, NaN, Infinity, '200']) {
    assert.throws(() => beltLength(24, 24, value), RangeError);
    assert.throws(() => solveCenter(24, 24, value), RangeError);
  }
  assert.throws(() => beltLength(24, 24, Number.MAX_VALUE), /numerical range/);
});

test('neighboring integer belt lengths fit exactly at their stated centers', () => {
  const results = nearestBelts(24, 36, 180, 7);
  assert.equal(results.length, 7);
  assert.equal(new Set(results.map(x => x.length)).size, 7);
  let previous = -1;
  for (const result of results) {
    assert.ok(Number.isInteger(result.length / 5));
    close(beltLength(24, 36, result.center), result.length);
    close(result.delta, result.center - 180);
    assert.ok(Math.abs(result.delta) >= previous);
    previous = Math.abs(result.delta);
  }
  const exact = nearestBelts(24, 24, 200);
  assert.equal(exact[0].length, 520);
  close(exact[0].delta, 0);
  const minimumSpacing = nearestBelts(24, 24, minimumCenterDistance(24, 24), 5);
  assert.equal(minimumSpacing.length, 5);
  assert.ok(minimumSpacing.every(x => x.delta >= 0));
  assert.throws(() => nearestBelts(24, 24, 200, 0), RangeError);
});

test('nearest belt ranking minimizes center adjustment even when pitch-length error prefers another belt', () => {
  const results = nearestBelts(12, 48, 56.28448);
  assert.equal(results[0].length, 280);
  assert.equal(results[1].length, 275);
  assert.ok(Math.abs(results[0].delta) < Math.abs(results[1].delta));
  assert.ok(Math.abs(results[0].lengthError) > Math.abs(results[1].lengthError));
  assert.deepEqual(nearestBelts(12, 48, 56.28448, 1), [results[0]]);
});

test('relative fit distinguishes excess belt length from a tight geometric fit', () => {
  const matched = beltFit(24, 24, 520, 200);
  assert.equal(matched.state, 'matched');
  assert.equal(matched.mismatch, 0);
  assert.equal(matched.relativeMismatchPercent, 0);
  const loose = beltFit(24, 24, 525, 200);
  assert.equal(loose.state, 'loose');
  close(loose.mismatch, 5);
  close(loose.relativeMismatchPercent, 5 / 520 * 100);
  const tight = beltFit(24, 24, 515, 200);
  assert.equal(tight.state, 'tight');
  close(tight.mismatch, -5);
  assert.equal(beltFit(24, 24, 520.1, 200).state, 'matched');
  assert.equal(beltFit(24, 24, 519.9, 200).state, 'matched');
  assert.equal(beltFit(24, 24, 520.11, 200).state, 'loose');
  assert.throws(() => beltFit(24, 24, NaN, 200), RangeError);
});

test('pulley search finds known fits and uses target reduction to break equal-center ties', () => {
  const center = solveCenter(24, 48, 600);
  const results = searchPulleys({ center, length: 600, targetRatio: 2, tolerance: 0.05 });
  assert.equal(results[0].driver, 24);
  assert.equal(results[0].driven, 48);
  assert.equal(results[0].ratioError, 0);
  assert.equal(results[0].withinTolerance, true);
  close(results[0].delta, 0);
  for (const result of results) {
    assert.ok(Number.isInteger(result.driver) && Number.isInteger(result.driven));
    close(beltLength(result.driver, result.driven, result.center), 600);
  }
  const overdrive = searchPulleys({ center, length: 600, targetRatio: 0.5, tolerance: 0.05 });
  assert.equal(overdrive[0].driver, 48);
  assert.equal(overdrive[0].driven, 24);
});

test('center fit weighs more heavily than ratio error while a useful target ratio still matters', () => {
  const options = { center: 200, length: 600, targetRatio: 2 };
  const results = searchPulleys(options);
  assert.equal(results[0].driver, 26);
  assert.equal(results[0].driven, 53);
  const closerIndex = results.findIndex(x => x.driver === 26 && x.driven === 53);
  const exactRatioIndex = results.findIndex(x => x.driver === 26 && x.driven === 52);
  const wrongRatioIndex = results.findIndex(x => x.driver === 40 && x.driven === 40);
  assert.ok(closerIndex < exactRatioIndex);
  assert.ok(Math.abs(results[closerIndex].delta) < 0.1);
  assert.ok(Math.abs(results[exactRatioIndex].delta) > 1);
  assert.equal(results[exactRatioIndex].ratioError, 0);
  assert.ok(results[closerIndex].ratioError > 0);
  // A perfect center with a 1:1 ratio does not defeat a close fit near the requested 2:1.
  close(results[wrongRatioIndex].delta, 0);
  assert.equal(results[wrongRatioIndex].ratio, 1);
  assert.ok(closerIndex < wrongRatioIndex);
  for (let i = 0; i < results.length; i += 1) {
    assert.equal(results[i].score, 4 * Math.abs(results[i].delta) / options.center + results[i].ratioError);
    if (i > 0) {
      if (results[i - 1].withinTolerance === results[i].withinTolerance) {
        assert.ok(results[i - 1].score <= results[i].score + 1e-12);
      } else assert.ok(results[i - 1].withinTolerance);
    }
  }
  for (const tolerance of [0, 0.25, 5]) {
    const alternatives = searchPulleys({ ...options, tolerance });
    for (const result of alternatives) {
      assert.equal(result.score, 4 * Math.abs(result.delta) / options.center + result.ratioError);
    }
  }
});

test('ratio distinguishes theoretically equal center offsets despite subtraction roundoff', () => {
  const exactCenter = solveCenter(26, 52, 600);
  const otherCenter = solveCenter(26, 53, 600);
  const center = (exactCenter + otherCenter) / 2;
  const results = searchPulleys({ center, length: 600, targetRatio: 2 });
  const exactIndex = results.findIndex(x => x.driver === 26 && x.driven === 52);
  const otherIndex = results.findIndex(x => x.driver === 26 && x.driven === 53);
  close(Math.abs(results[exactIndex].delta), Math.abs(results[otherIndex].delta), 1e-10);
  assert.ok(exactIndex < otherIndex);
});

test('search exposes near misses, respects range and step, and rejects invalid ranges', () => {
  const results = searchPulleys({ center: 200.3, length: 520, minTeeth: 24, maxTeeth: 24,
    tolerance: 0.01 });
  assert.equal(results.length, 1);
  assert.equal(results[0].withinTolerance, false);
  close(results[0].delta, -0.3);
  const stepped = searchPulleys({ center: 200, length: 600, minTeeth: 18, maxTeeth: 60, toothStep: 6 });
  assert.ok(stepped.every(x => x.driver % 6 === 0 && x.driven % 6 === 0));
  assert.deepEqual(searchPulleys({ center: 200, length: 25 }), []);
  for (const invalid of [{ length: 521 }, { targetRatio: 0 }, { targetRatio: NaN },
    { tolerance: -1 }, { tolerance: Infinity }, { minTeeth: 80, maxTeeth: 12 },
    { toothStep: 0 }, { maxTeeth: 1000 }]) {
    assert.throws(() => searchPulleys({ center: 200, length: 520, ...invalid }), RangeError);
  }
});

test('pulley searches default to 18 teeth while permitting an explicit smaller minimum', () => {
  const options = { center: 200, length: 600 };
  const defaults = searchPulleys(options);
  assert.ok(defaults.every(x => x.driver >= 18 && x.driven >= 18));
  assert.ok(defaults.some(x => x.driver === 18));
  const custom = searchPulleys({ ...options, minTeeth: 12 });
  assert.ok(custom.some(x => x.driver === 12 && x.driven === 12));
  const inventory = searchAvailablePulleys({ center: 200, lengths: [600], targetRatio: 8 });
  assert.ok(inventory.every(x => x.driver >= 18 && x.driven >= 18));
});

test('inventory parsing accepts explicit separators and deduplicates ascending mm lengths', () => {
  assert.deepEqual(parseBeltLengths('600, 520;\n550\t600 525.0'), [520, 525, 550, 600]);
  assert.deepEqual(parseBeltLengths(' , ; \n '), []);
  assert.deepEqual(parseBeltLengths('5e2, +525'), [500, 525]);
  for (const invalid of ['0', '-5', 'NaN', 'Infinity', '500mm', '500-600', '5_00',
    '0x1f4', '501', '502.5', '1e400', '500 / 600']) {
    assert.throws(() => parseBeltLengths(invalid), RangeError);
  }
  assert.throws(() => parseBeltLengths(500), TypeError);
  assert.throws(() => parseBeltLengths(Array.from({ length: 101 }, (_, i) => 5 * (i + 1)).join(',')), /100 distinct/);
  assert.deepEqual(parseBeltLengths(Array(200).fill('500').join(',')), [500]);
});

test('available belt options validate the full list, skip impossible belts, and rank actual center changes', () => {
  const results = beltOptions(24, 24, 200, [600, 520, 525, 25, 520]);
  assert.deepEqual(results.map(x => x.length), [520, 525, 600]);
  for (const result of results) {
    close(beltLength(24, 24, result.center), result.length);
    close(result.delta, result.center - 200);
    close(result.lengthError, result.length - 520);
  }
  assert.deepEqual(beltOptions(24, 24, 200, []), []);
  assert.deepEqual(beltOptions(24, 24, 200, [5, 25, 50]), []);
  assert.throws(() => beltOptions(24, 24, 200, [520, 25, 502]), /multiple of 5/);
  assert.throws(() => beltOptions(24, 24, 200, ['520']), RangeError);
  assert.throws(() => beltOptions(24, 24, 200, null), TypeError);
});

test('multi-belt pulley search ranks globally, deduplicates inventory, and returns the requested limit', () => {
  const center = solveCenter(24, 48, 600);
  const options = { center, targetRatio: 2, tolerance: 0.05, minTeeth: 18, maxTeeth: 60 };
  const results = searchAvailablePulleys({ ...options, lengths: [590, 600, 610, 600], limit: 12 });
  assert.equal(results.length, 12);
  assert.equal(results[0].driver, 24);
  assert.equal(results[0].driven, 48);
  assert.equal(results[0].length, 600);
  assert.equal(new Set(results.map(x => `${x.driver}/${x.driven}/${x.length}`)).size, 12);
  assert.ok(results.every(x => [590, 600, 610].includes(x.length)));
  const all = [590, 600, 610].flatMap(length => searchPulleys({ ...options, length }));
  // Independent lexicographic comparison of the documented ranking.
  all.sort((a, b) => Number(b.withinTolerance) - Number(a.withinTolerance)
    || Math.round(a.score * 1e12) - Math.round(b.score * 1e12)
    || Math.round(Math.abs(a.delta) * 1e9) - Math.round(Math.abs(b.delta) * 1e9)
    || a.ratioError - b.ratioError
    || a.driver + a.driven - b.driver - b.driven || a.driver - b.driver || a.length - b.length);
  assert.deepEqual(results, all.slice(0, 12));
  assert.deepEqual(searchAvailablePulleys({ ...options, lengths: [] }), []);
  assert.deepEqual(searchAvailablePulleys({ ...options, lengths: [5, 10] }), []);
  assert.throws(() => searchAvailablePulleys({ ...options, lengths: [600, 601] }), /multiple of 5/);
  assert.throws(() => searchAvailablePulleys({ ...options, lengths: [], center: NaN }), RangeError);
  assert.throws(() => searchAvailablePulleys({ ...options, lengths: [600], limit: 0 }), RangeError);
});

test('multi-belt limits preserve the globally best weighted fit across inventories', () => {
  const options = { center: 200, targetRatio: 2, minTeeth: 12, maxTeeth: 80 };
  const results = searchAvailablePulleys({ ...options, lengths: [590, 600, 610], limit: 1 });
  assert.equal(results.length, 1);
  assert.ok(Math.abs(results[0].delta) < 0.3);
  assert.equal(results[0].ratioError, 0);
  assert.equal(results[0].driver, 25);
  assert.equal(results[0].driven, 50);
  assert.equal(results[0].length, 590);
  const full = searchAvailablePulleys({ ...options, lengths: [590, 600, 610], limit: 50 });
  assert.deepEqual(results, full.slice(0, 1));
  for (let i = 1; i < full.length; i += 1) {
    if (full[i - 1].withinTolerance === full[i].withinTolerance) {
      assert.ok(full[i - 1].score <= full[i].score + 1e-12);
    } else assert.ok(full[i - 1].withinTolerance);
  }
});
