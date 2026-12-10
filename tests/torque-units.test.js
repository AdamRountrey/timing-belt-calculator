import test from 'node:test';
import assert from 'node:assert/strict';
import { TORQUE_UNITS, convertTorque } from '../src/torque-units.js';
import { torqueLoad } from '../src/solver.js';
import { estimateForceLimit, forceUtilization } from '../src/force-limit.js';

function close(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ${tolerance} of ${expected}`);
}

test('foot-pound-force conversion preserves physical force and utilization for either shaft reference', () => {
  const equivalentNm = 1.3558179483314004;
  close(convertTorque(1, 'ft-lb', 'nm'), equivalentNm, 1e-15);
  close(convertTorque(equivalentNm, 'nm', 'ft-lb'), 1, 1e-15);
  const estimate = estimateForceLimit(24, 48, 200, 600);
  for (const reference of ['driver', 'driven']) {
    const imperial = torqueLoad(24, 48, convertTorque(1, 'ft-lb', 'nm'), reference);
    const metric = torqueLoad(24, 48, equivalentNm, reference);
    close(imperial.forceN, metric.forceN);
    close(imperial.driverTorqueNm, metric.driverTorqueNm);
    close(imperial.drivenTorqueNm, metric.drivenTorqueNm);
    const imperialUtilization = forceUtilization(imperial.forceN, estimate);
    const metricUtilization = forceUtilization(metric.forceN, estimate);
    close(imperialUtilization.ratio, metricUtilization.ratio);
    assert.equal(imperialUtilization.state, metricUtilization.state);
  }
});

test('unit round trips preserve zero and practical torque values without accumulating material drift', () => {
  for (const initial of [0, 0.01, 1, 2.75, 1000]) {
    let value = initial;
    for (let i = 0; i < 100; i += 1) {
      value = convertTorque(convertTorque(value, 'nm', 'ft-lb'), 'ft-lb', 'nm');
    }
    close(value, initial, Math.max(1e-12, initial * 1e-12));
  }
  assert.equal(convertTorque(0, 'ft-lb', 'nm'), 0);
  assert.equal(convertTorque(Number.MAX_VALUE, 'ft-lb', 'ft-lb'), Number.MAX_VALUE);
  assert.equal(TORQUE_UNITS.nm.label, 'N·m');
  assert.equal(TORQUE_UNITS['ft-lb'].label, 'ft·lbf');
  assert.ok(Object.isFrozen(TORQUE_UNITS));
  assert.ok(Object.values(TORQUE_UNITS).every(Object.isFrozen));
});

test('conversion rejects invalid values, unknown units, and numerical overflow', () => {
  for (const value of [-1, NaN, Infinity, -Infinity, '', '1', null, undefined]) {
    assert.throws(() => convertTorque(value, 'nm', 'ft-lb'), RangeError);
  }
  for (const unit of ['', 'Nm', 'lb-ft', 'constructor', '__proto__', null, undefined, 0]) {
    assert.throws(() => convertTorque(1, unit, 'nm'), /unit/);
    assert.throws(() => convertTorque(1, 'nm', unit), /unit/);
  }
  assert.throws(() => convertTorque(Number.MAX_VALUE, 'ft-lb', 'nm'), /numerical range/);
});
