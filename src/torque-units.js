/** Exact SI definitions of the international foot, avoirdupois pound, and standard gravity. */
export const TORQUE_UNITS = Object.freeze({
  nm: Object.freeze({ label: 'N·m', toNm: 1 }),
  'ft-lb': Object.freeze({ label: 'ft·lbf', toNm: 0.3048 * 0.45359237 * 9.80665 }),
});

export function convertTorque(value, fromUnit, toUnit) {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError('Torque must be a finite, nonnegative number.');
  }
  for (const unit of [fromUnit, toUnit]) {
    if (typeof unit !== 'string' || !Object.hasOwn(TORQUE_UNITS, unit)) {
      throw new RangeError('Torque unit must be nm or ft-lb.');
    }
  }
  // Divide the factors first so a same-unit conversion cannot overflow an intermediate value.
  const converted = value === 0 ? 0 : value * (TORQUE_UNITS[fromUnit].toNm / TORQUE_UNITS[toUnit].toNm);
  if (!Number.isFinite(converted)) {
    throw new RangeError('Converted torque exceeds the supported numerical range.');
  }
  return converted;
}
