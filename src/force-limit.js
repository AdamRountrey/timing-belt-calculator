import { driveGeometry, pitchDiameter } from './solver.js';

// Gates Light Power & Precision Drive Design Manual, printed p. 43 (PDF p. 45).
// HTD 5M basic torque ratings in N·m for a 9 mm belt, indexed by the smaller/faster pulley.
// Five selected speed rows are included here; the source also publishes intermediate speed rows.
const TEETH = [14, 16, 18, 20, 22, 24, 26, 28, 32, 36, 40, 44, 48, 56, 64, 72];
const RATINGS = [
  { rpm: 1000, torque: [1.5, 1.7, 2.0, 2.2, 2.5, 2.8, 3.1, 3.4, 4, 4.6, 5.3, 5.9, 6.7, 7.9, 9, 10.1] },
  { rpm: 3000, torque: [1.1, 1.3, 1.5, 1.7, 1.9, 2.1, 2.3, 2.5, 2.9, 3.4, 3.8, 4.2, 4.7, 5.5, 6.2, 6.8] },
  { rpm: 5000, torque: [1, 1.2, 1.3, 1.5, 1.6, 1.8, 2, 2.1, 2.5, 2.8, 3.1, 3.4, 3.7, 4.2, 4.6, 4.9] },
  { rpm: 8000, torque: [.9, 1, 1.1, 1.3, 1.4, 1.5, 1.6, 1.7, 2, 2.1, 2.3, 2.4, 2.5] },
  { rpm: 10000, torque: [.8, .9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7] },
];
const SOURCE_URL = 'https://www.gates.com/content/dam/documents-library/catalogs/light-power-and-precision-manual.pdf#page=45';
const CAVEAT = 'Rough screening relative to the cited Gates HTD reference only, assuming a healthy, properly installed and tensioned belt. '
  + 'The conservative factors apply to that reference; this is not a guarantee against tooth jumping, '
  + 'a universal rating for unidentified belts, or manufacturer approval for a specific installation.';

function bounded(value, name, minimum, maximum) {
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} must be a finite number from ${minimum} to ${maximum}.`);
  }
}

/** Count full engaged teeth with one shared allowance for inverse-trigonometric roundoff. */
export function fullTeethInMesh(teethInMesh) {
  if (!Number.isFinite(teethInMesh) || teethInMesh < 0) {
    throw new RangeError('Engaged teeth must be a finite, nonnegative number.');
  }
  return Math.floor(teethInMesh + 1e-9);
}

/**
 * Conservative screening against the cited Gates reference, not a universal rating for other belts.
 * Estimates net tangential force, not belt pretension or bearing load.
 * maxRpm is the maximum speed of the smaller/faster pulley. Round RPM up to the next included
 * reference row; between tooth columns, use the lower of their force ratings, never extrapolate.
 * Assumes proper installation and a healthy conventional belt. Does not guarantee no tooth jumping.
 */
export function estimateForceLimit(driver, driven, center, length,
  { maxRpm = 1000, serviceFactor = 2 } = {}) {
  bounded(maxRpm, 'Maximum pulley speed (RPM)', 1, 10000);
  bounded(serviceFactor, 'Service factor', 2, 10);
  if (!Number.isFinite(length) || length <= 0) {
    throw new RangeError('Belt pitch length must be a finite number greater than zero.');
  }
  const geometry = driveGeometry(driver, driven, center);
  const fullTeeth = fullTeethInMesh(geometry.teethInMesh);
  const engagementFactor = fullTeeth >= 6 ? 1 : ({ 3: .4, 4: .6, 5: .8 }[fullTeeth] ?? 0);
  const row = RATINGS.find(rating => rating.rpm >= maxRpm);
  const smallPulleyTeeth = Math.min(driver, driven);
  // Explicit geometry concerns are distinct from missing table/length coverage.
  const screeningConcern = fullTeeth <= 2 || geometry.smallWrapDeg + 1e-9 < 60;
  const result = {
    supported: false, reason: '', limitN: null, referenceForceN: null,
    screeningConcern,
    fullTeeth, teethInMesh: geometry.teethInMesh, engagementFactor,
    maxRpm, referenceRpm: row.rpm, serviceFactor, widthFactor: 1.89, lengthFactor: .8,
    smallPulleyTeeth, bracketTeeth: [], tableTeeth: null, referenceTorqueNm: null,
    sourceUrl: SOURCE_URL, caveat: CAVEAT,
  };
  if (fullTeeth <= 2) {
    return { ...result, reason: 'No estimate with fewer than three full teeth engaged on the smaller pulley.' };
  }
  // Gates design guidance (printed p. 68) recommends at least 60 degrees on loaded pulleys.
  if (geometry.smallWrapDeg + 1e-9 < 60) {
    return { ...result, reason: 'No estimate below the recommended minimum 60° wrap on the smaller pulley.' };
  }
  if (length < 350) {
    return { ...result, reason: 'No estimate for belts shorter than 350 mm.' };
  }
  const maximumTeeth = TEETH[row.torque.length - 1];
  if (smallPulleyTeeth < TEETH[0] || smallPulleyTeeth > maximumTeeth) {
    return { ...result,
      reason: `The ${row.rpm} RPM reference row supports smaller pulleys from ${TEETH[0]} to ${maximumTeeth} teeth.` };
  }
  const upperIndex = TEETH.findIndex(teeth => teeth >= smallPulleyTeeth);
  const lowerIndex = TEETH[upperIndex] === smallPulleyTeeth ? upperIndex : upperIndex - 1;
  const choices = [...new Set([lowerIndex, upperIndex])].map(index => ({
    teeth: TEETH[index], torqueNm: row.torque[index],
    forceN: row.torque[index] / (pitchDiameter(TEETH[index]) / 2000),
  }));
  const reference = choices.reduce((lower, candidate) => candidate.forceN < lower.forceN ? candidate : lower);
  const limitN = reference.forceN * result.widthFactor * result.lengthFactor * engagementFactor / serviceFactor;
  return { ...result, supported: true, reason: '', limitN,
    referenceForceN: reference.forceN, referenceTorqueNm: reference.torqueNm,
    tableTeeth: reference.teeth, bracketTeeth: choices.map(choice => choice.teeth) };
}

/** Relative utilization of the screening estimate; unavailable never becomes a low-load status. */
export function forceUtilization(forceN, estimate) {
  if (!Number.isFinite(forceN) || forceN < 0) {
    throw new RangeError('Tangential force must be a finite, nonnegative number in N.');
  }
  if (!estimate || estimate.supported !== true) return { ratio: null, state: 'unavailable' };
  if (!Number.isFinite(estimate.limitN) || estimate.limitN <= 0) {
    throw new RangeError('A supported force estimate must have a finite, positive limit in N.');
  }
  let ratio = forceN / estimate.limitN;
  if (!Number.isFinite(ratio)) throw new RangeError('Force utilization exceeds the supported numerical range.');
  // Equivalent torque/force conversions can differ by an ulp at a status boundary.
  for (const boundary of [.7, 1]) {
    if (Math.abs(ratio - boundary) <= 8 * Number.EPSILON * boundary) ratio = boundary;
  }
  return { ratio, state: ratio < .7 ? 'low' : ratio <= 1 ? 'near' : 'over' };
}
