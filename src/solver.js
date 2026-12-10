/** HTD 5M, two parallel shafts, open belt. All lengths are pitch-line mm. */
import { estimateForceLimit, forceUtilization as utilizationForForce } from './force-limit.js';

export const PITCH = 5;
export const WIDTH = 15;
export const MIN_PITCH_CLEARANCE = 4;
export const CENTER_ERROR_WEIGHT = 4;
export const FORCE_UTILIZATION_WEIGHT = .1;

function positive(value, name) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite number greater than zero.`);
  }
  return value;
}

function whole(value, name) {
  positive(value, name);
  if (!Number.isSafeInteger(value)) throw new RangeError(`${name} must be a whole number.`);
  return value;
}

function minimumMillimeters(value) {
  return (Math.ceil(value * 100) / 100).toFixed(2);
}

function radii(driver, driven) {
  return [pitchDiameter(driver) / 2, pitchDiameter(driven) / 2];
}

function beltPitchLength(length) {
  positive(length, 'Belt pitch length');
  if (!Number.isSafeInteger(length / PITCH)) {
    throw new RangeError('HTD 5M belt length must be a multiple of 5 mm (whole belt teeth).');
  }
  return length;
}

function availableLengths(lengths) {
  if (!Array.isArray(lengths)) throw new TypeError('Available belt lengths must be an array.');
  const unique = new Set();
  for (const length of lengths) unique.add(beltPitchLength(length));
  if (unique.size > 100) throw new RangeError('Enter at most 100 distinct available belt lengths.');
  return [...unique].sort((a, b) => a - b);
}

/** Parse mm lengths separated by whitespace, commas, or semicolons; no units or ranges. */
export function parseBeltLengths(text) {
  if (typeof text !== 'string') throw new TypeError('Available belt lengths must be text.');
  const tokens = text.split(/[\s,;]+/).filter(Boolean);
  const lengths = tokens.map(token => {
    if (!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(token)) {
      throw new RangeError(`Invalid belt length \"${token.slice(0, 40)}\". Enter mm values separated by commas, spaces, or semicolons.`);
    }
    return Number(token);
  });
  return availableLengths(lengths);
}

export function pitchDiameter(teeth) {
  return whole(teeth, 'Pulley teeth') * PITCH / Math.PI;
}

/** Minimum shaft spacing with a fixed flange allowance beyond the two pitch radii. */
export function minimumCenterDistance(driver, driven) {
  const [r1, r2] = radii(driver, driven);
  return r1 + r2 + MIN_PITCH_CLEARANCE;
}

/**
 * Net tangential force at the pitch radius: F = torque / radius in meters.
 * This is tight-side minus slack-side belt tension, not total belt tension or shaft bearing load.
 * The other pulley torque assumes ideal, lossless transmission.
 */
export function torqueLoad(driver, driven, torqueNm, reference = 'driver') {
  const [driverRadius, drivenRadius] = radii(driver, driven);
  if (!Number.isFinite(torqueNm) || torqueNm < 0) {
    throw new RangeError('Torque must be a finite, nonnegative number in N·m.');
  }
  if (reference !== 'driver' && reference !== 'driven') {
    throw new RangeError('Torque reference must be driver or driven.');
  }
  const referenceRadiusMm = reference === 'driver' ? driverRadius : drivenRadius;
  const forceN = torqueNm === 0 ? 0 : torqueNm / (referenceRadiusMm / 1000);
  const driverTorqueNm = forceN * (driverRadius / 1000);
  const drivenTorqueNm = forceN * (drivenRadius / 1000);
  if (![forceN, driverTorqueNm, drivenTorqueNm].every(Number.isFinite)) {
    throw new RangeError('Torque or pulley dimensions exceed the supported numerical range.');
  }
  return { forceN, driverTorqueNm, drivenTorqueNm, reference, torqueNm, referenceRadiusMm };
}

/** Exact length of the two external tangents and the two wrapped pitch arcs. */
function pathLength(r1, r2, center) {
  const difference = r2 - r1;
  const sine = difference / center;
  return 2 * center * Math.sqrt(Math.max(0, 1 - sine * sine))
    + Math.PI * (r1 + r2) + 2 * difference * Math.asin(sine);
}

export function beltLength(driver, driven, center) {
  const [r1, r2] = radii(driver, driven);
  positive(center, 'Center distance');
  const minimum = minimumCenterDistance(driver, driven);
  if (center < minimum - 8 * Number.EPSILON * minimum) {
    throw new RangeError(`Insufficient pulley clearance. Center distance must be at least ${minimumMillimeters(minimum)} mm (includes ${MIN_PITCH_CLEARANCE} mm flange allowance).`);
  }
  const length = pathLength(r1, r2, center);
  if (!Number.isFinite(length)) throw new RangeError('Dimensions exceed the supported numerical range.');
  return length;
}

/**
 * Invert the exact path with bisection on its strictly increasing physical domain.
 * Continuous lengths are accepted here; stock belts must separately have L / 5 whole teeth.
 */
export function solveCenter(driver, driven, length) {
  const [r1, r2] = radii(driver, driven);
  positive(length, 'Belt pitch length');
  let low = minimumCenterDistance(driver, driven);
  const minimumLength = pathLength(r1, r2, low);
  const roundoff = 16 * Number.EPSILON * minimumLength;
  if (length < minimumLength - roundoff) {
    throw new RangeError(`Belt is too short for these pulleys. Minimum pitch length is ${minimumMillimeters(minimumLength)} mm (includes ${MIN_PITCH_CLEARANCE} mm flange allowance).`);
  }
  if (length <= minimumLength) return low;
  let high = length / 2;
  for (let i = 0; i < 80; i += 1) {
    const middle = low + (high - low) / 2;
    if (middle === low || middle === high) break;
    if (pathLength(r1, r2, middle) < length) low = middle;
    else high = middle;
  }
  return low + (high - low) / 2;
}

export function driveGeometry(driver, driven, center) {
  const length = beltLength(driver, driven, center);
  const [driverRadius, drivenRadius] = radii(driver, driven);
  const alpha = Math.asin((drivenRadius - driverRadius) / center);
  const driverWrap = Math.PI - 2 * alpha;
  const drivenWrap = Math.PI + 2 * alpha;
  const smallWrap = Math.PI - 2 * Math.abs(alpha);
  return {
    driver, driven, center, length,
    ratio: driven / driver,
    driverDiameter: 2 * driverRadius,
    drivenDiameter: 2 * drivenRadius,
    driverRadius, drivenRadius, alpha,
    tangentLength: center * Math.cos(alpha),
    driverWrapDeg: driverWrap * 180 / Math.PI,
    drivenWrapDeg: drivenWrap * 180 / Math.PI,
    smallWrapDeg: smallWrap * 180 / Math.PI,
    teethInMesh: Math.min(driver, driven) * smallWrap / (2 * Math.PI),
    beltTeeth: length / PITCH,
    clearance: center - driverRadius - drivenRadius,
  };
}

/**
 * Relative geometric fit only, not tension force or a prediction of belt stretch.
 * The +/-0.1 mm matched threshold is a display threshold, not a design tolerance.
 */
export function beltFit(driver, driven, length, mountingCenter) {
  positive(length, 'Belt pitch length');
  const requiredLength = beltLength(driver, driven, mountingCenter);
  const mismatch = length - requiredLength;
  const matched = Math.abs(mismatch) <= 0.1 + 16 * Number.EPSILON * requiredLength;
  const relativeMismatchPercent = (mismatch / requiredLength) * 100;
  if (!Number.isFinite(relativeMismatchPercent)) {
    throw new RangeError('Belt fit exceeds the supported numerical range.');
  }
  return { requiredLength, mismatch, relativeMismatchPercent,
    state: matched ? 'matched' : mismatch > 0 ? 'loose' : 'tight' };
}

/** Nearby pitch-compatible lengths ranked by center adjustment, not a supplier stock catalog. */
export function nearestBelts(driver, driven, center, count = 5) {
  whole(count, 'Result count');
  if (count > 1000) throw new RangeError('Result count cannot exceed 1000.');
  const required = beltLength(driver, driven, center);
  const [r1, r2] = radii(driver, driven);
  const minimumLength = pathLength(r1, r2, minimumCenterDistance(driver, driven));
  const roundoff = 16 * Number.EPSILON * minimumLength;
  const minimumTeeth = Math.ceil((minimumLength - roundoff) / PITCH);
  const middle = Math.floor(required / PITCH);
  const lastTeeth = middle + count + 1;
  // Beyond exact integer precision, adding one tooth can stop advancing the loop.
  if (!Number.isSafeInteger(minimumTeeth) || !Number.isSafeInteger(middle)
    || !Number.isSafeInteger(lastTeeth * PITCH)) {
    throw new RangeError('Dimensions exceed the supported range for whole-tooth belt suggestions.');
  }
  const results = [];
  for (let teeth = Math.max(minimumTeeth, middle - count); teeth <= lastTeeth; teeth += 1) {
    const length = teeth * PITCH;
    const actualCenter = solveCenter(driver, driven, length);
    results.push({ length, teeth, center: actualCenter, delta: actualCenter - center,
      lengthError: length - required });
  }
  return results.sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta) || a.length - b.length)
    .slice(0, count);
}

/** Feasible choices restricted to the supplied list, ranked by center-distance change. */
export function beltOptions(driver, driven, targetCenter, lengths) {
  const choices = availableLengths(lengths);
  const required = beltLength(driver, driven, targetCenter);
  const [r1, r2] = radii(driver, driven);
  const minimumLength = pathLength(r1, r2, minimumCenterDistance(driver, driven));
  const roundoff = 16 * Number.EPSILON * minimumLength;
  return choices.filter(length => length >= minimumLength - roundoff).map(length => {
    const center = solveCenter(driver, driven, length);
    return { length, teeth: length / PITCH, center, delta: center - targetCenter,
      lengthError: length - required };
  }).sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta) || a.length - b.length);
}

function spacingMetric(candidate) {
  return candidate.delta === null ? 0 : Math.abs(candidate.delta);
}

function balancedScreeningPriority(candidate) {
  if (candidate.forceScreeningConcern) return 3;
  if (candidate.loadTier === 2) return 1; // Coverage gap: capacity still needs verification.
  if (candidate.loadTier === 1) return 2; // Known to exceed the screening estimate.
  return 0;
}

function compareBalancedCandidates(a, b) {
  if (a.withinTolerance !== b.withinTolerance) return a.withinTolerance ? -1 : 1;
  const screeningDifference = balancedScreeningPriority(a) - balancedScreeningPriority(b);
  if (screeningDifference !== 0) return screeningDifference;
  // Fixed bins suppress floating-point noise without a nontransitive epsilon comparator.
  const scoreA = Number(a.score.toFixed(12));
  const scoreB = Number(b.score.toFixed(12));
  const centerErrorA = Number(spacingMetric(a).toFixed(9));
  const centerErrorB = Number(spacingMetric(b).toFixed(9));
  const unassessedForceDifference = a.loadTier === 2 && b.loadTier === 2
    && Number.isFinite(a.forceN) && Number.isFinite(b.forceN) ? a.forceN - b.forceN : 0;
  return scoreA - scoreB || centerErrorA - centerErrorB || a.ratioError - b.ratioError
    || unassessedForceDifference
    || a.driver + a.driven - b.driver - b.driven || a.driver - b.driver || a.length - b.length;
}

function compareCandidates(a, b, sortBy = 'balanced') {
  let difference = 0;
  if (sortBy === 'spacing') {
    difference = Number(spacingMetric(a).toFixed(9)) - Number(spacingMetric(b).toFixed(9));
  } else if (sortBy === 'ratio') {
    difference = Number(a.ratioError.toFixed(12)) - Number(b.ratioError.toFixed(12));
  } else if (sortBy === 'force') {
    const aSupported = a.forceUtilization !== null;
    const bSupported = b.forceUtilization !== null;
    if (aSupported !== bSupported) return aSupported ? -1 : 1;
    if (aSupported) {
      difference = Number(a.forceUtilization.toFixed(12)) - Number(b.forceUtilization.toFixed(12));
    }
    if (difference === 0) difference = a.forceN - b.forceN;
  }
  return difference || compareBalancedCandidates(a, b);
}

function searchLoadOptions(load) {
  if (load === undefined || load === null) return null;
  if (typeof load !== 'object' || Array.isArray(load)) {
    throw new RangeError('Load must be an object containing torqueNm and optional reference, maxRpm, and serviceFactor.');
  }
  const { torqueNm, reference = 'driver', maxRpm = 1000, serviceFactor = 2 } = load;
  if (!Number.isFinite(torqueNm) || torqueNm < 0) {
    throw new RangeError('Load torque must be a finite, nonnegative number in N·m.');
  }
  if (reference !== 'driver' && reference !== 'driven') {
    throw new RangeError('Load torque reference must be driver or driven.');
  }
  if (!Number.isFinite(maxRpm) || maxRpm < 1 || maxRpm > 10000) {
    throw new RangeError('Load maximum pulley speed must be a finite number from 1 to 10000 RPM.');
  }
  if (!Number.isFinite(serviceFactor) || serviceFactor < 2 || serviceFactor > 10) {
    throw new RangeError('Load service factor must be a finite number from 2 to 10.');
  }
  return { torqueNm, reference, maxRpm, serviceFactor };
}

function addCandidateLoad(candidate, loadOptions) {
  if (loadOptions === null) return;
  const { driver, driven, center, length } = candidate;
  const { forceN } = torqueLoad(driver, driven, loadOptions.torqueNm, loadOptions.reference);
  const estimate = estimateForceLimit(driver, driven, center, length, loadOptions);
  const { ratio: utilization } = utilizationForForce(forceN, estimate);
  const loadScore = FORCE_UTILIZATION_WEIGHT * (utilization ?? 0);
  Object.assign(candidate, {
    loadTier: utilization === null ? 2 : utilization <= 1 ? 0 : 1,
    forceN, forceLimitN: estimate.limitN, forceUtilization: utilization,
    forceScreeningConcern: estimate.screeningConcern === true,
    loadScore, score: candidate.score + loadScore,
  });
  if (!Number.isFinite(candidate.score)) throw new RangeError('Load score exceeds the supported numerical range.');
}

/**
 * Exhaustive integer tooth-pair search. Ratio is driven / driver (input RPM / output RPM).
 * Only centers within tolerance are feasible, with a 1e-9 mm numerical allowance.
 * Optional ratioTolerance is a relative fraction of targetRatio (0.1 means +/-10%).
 * Its hard filter allows 1e-12 roundoff; null leaves the desired ratio unconstrained.
 * Balanced score = 4 * |center error| / target center
 * + relative ratio error. Both errors are fractions of their targets; center error has 4x weight.
 * With load, prefer within-estimate, then missing rating coverage, then over-estimate,
 * then explicit engagement/wrap concerns. Missing coverage does not establish adequate capacity.
 * Add 0.1x utilization when assessed; otherwise rank by geometry, then lower known force
 * for equivalent geometry, without inventing a capacity or utilization value.
 * Ties prefer smaller center error, then ratio error, then deterministic tooth counts and belt length.
 * sortBy overrides the primary metric across all candidates; balanced ordering resolves its ties.
 */
export function searchPulleys({ center, length, targetRatio = null, ratioTolerance = null, minTeeth = 18,
  maxTeeth = 80, tolerance = 2, toothStep = 1, load = null, sortBy = 'balanced' } = {}) {
  positive(center, 'Target center distance');
  beltPitchLength(length);
  whole(minTeeth, 'Minimum pulley teeth');
  whole(maxTeeth, 'Maximum pulley teeth');
  whole(toothStep, 'Tooth step');
  if (maxTeeth < minTeeth) throw new RangeError('Maximum pulley teeth must be at least the minimum.');
  if (Math.floor((maxTeeth - minTeeth) / toothStep) > 300) {
    throw new RangeError('Search at most 301 tooth sizes at once. Narrow the range or increase the tooth step.');
  }
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new RangeError('Center tolerance must be a finite, nonnegative number.');
  }
  if (targetRatio !== null) positive(targetRatio, 'Target ratio');
  if (ratioTolerance !== null && (!Number.isFinite(ratioTolerance) || ratioTolerance < 0)) {
    throw new RangeError('Ratio tolerance must be null or a finite, nonnegative fraction of the target ratio.');
  }
  const loadOptions = searchLoadOptions(load);
  if (!['balanced', 'spacing', 'ratio', 'force'].includes(sortBy)) {
    throw new RangeError('Result priority must be balanced, spacing, ratio, or force.');
  }
  if (sortBy === 'ratio' && targetRatio === null) {
    throw new RangeError('Ratio priority requires a desired ratio.');
  }
  if (sortBy === 'force' && loadOptions === null) {
    throw new RangeError('Force priority requires a torque input.');
  }

  const results = [];
  for (let driver = minTeeth; driver <= maxTeeth; driver += toothStep) {
    for (let driven = minTeeth; driven <= maxTeeth; driven += toothStep) {
      const [r1, r2] = radii(driver, driven);
      const minimumCenter = minimumCenterDistance(driver, driven);
      const minimumLength = pathLength(r1, r2, minimumCenter);
      if (length < minimumLength - 16 * Number.EPSILON * minimumLength) continue;
      const actualCenter = solveCenter(driver, driven, length);
      const delta = actualCenter - center;
      const withinTolerance = Math.abs(delta) <= tolerance + 1e-9;
      if (!withinTolerance) continue;
      const ratio = driven / driver;
      const ratioError = targetRatio === null ? 0 : Math.abs(ratio - targetRatio) / targetRatio;
      if (targetRatio !== null && ratioTolerance !== null && ratioError > ratioTolerance + 1e-12) continue;
      const score = CENTER_ERROR_WEIGHT * (Math.abs(delta) / center) + ratioError;
      if (!Number.isFinite(score)) throw new RangeError('Search inputs exceed the supported numerical range.');
      const candidate = { driver, driven, center: actualCenter, delta, ratio, ratioError,
        length, teeth: length / PITCH, withinTolerance, score,
        // No allowed target-center path exists when the flange allowance is violated there.
        lengthError: center >= minimumCenter - 8 * Number.EPSILON * minimumCenter
          ? length - pathLength(r1, r2, center) : null };
      if (candidate.lengthError !== null && !Number.isFinite(candidate.lengthError)) {
        throw new RangeError('Target center distance exceeds the supported numerical range.');
      }
      addCandidateLoad(candidate, loadOptions);
      results.push(candidate);
    }
  }
  return results.sort((a, b) => compareCandidates(a, b, sortBy));
}

/** Best pulley/belt combinations across a supplied inventory, globally ranked. */
export function searchAvailablePulleys({ lengths, limit = 50, ...options } = {}) {
  const choices = availableLengths(lengths);
  whole(limit, 'Result limit');
  if (limit > 1000) throw new RangeError('Result limit cannot exceed 1000.');
  // Validate search options even for an empty inventory, without accepting a synthetic result.
  if (choices.length === 0) {
    searchPulleys({ ...options, length: PITCH });
    return [];
  }
  const candidates = [];
  for (const length of choices) {
    // A candidate ranked below limit for one belt cannot rank in the global top limit.
    candidates.push(...searchPulleys({ ...options, length }).slice(0, limit));
  }
  return candidates.sort((a, b) => compareCandidates(a, b, options.sortBy)).slice(0, limit);
}

/**
 * Rank belt/center choices for fixed pulleys with the same load scoring as pulley search.
 * A target center enforces the hard +/-tolerance filter before ranking. With lengths:null,
 * enumerate every whole-tooth length in that window, up to 50,000 mm, before applying limit.
 * With center:null, lengths are required: delta/lengthError are null, there is no target filter
 * or center-error score. Spacing requires an explicit target; without one, length only
 * breaks otherwise equal rankings deterministically and does not imply a closer fit.
 * The ratio is fixed, so ratio priority is unavailable. Inventory validation is unchanged.
 */
export function searchFixedPulleys({ driver, driven, center = null, lengths = null,
  tolerance = 2, load = null, sortBy = 'balanced', limit = 30 } = {}) {
  const [r1, r2] = radii(driver, driven);
  if (center !== null) positive(center, 'Target center distance');
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new RangeError('Center tolerance must be a finite, nonnegative number.');
  }
  whole(limit, 'Result limit');
  if (limit > 1000) throw new RangeError('Result limit cannot exceed 1000.');
  const loadOptions = searchLoadOptions(load);
  if (sortBy === 'ratio') throw new RangeError('Ratio priority is unavailable when pulley sizes are fixed.');
  if (!['balanced', 'spacing', 'force'].includes(sortBy)) {
    throw new RangeError('Result priority must be balanced, spacing, or force for fixed pulleys.');
  }
  if (sortBy === 'spacing' && center === null) {
    throw new RangeError('Spacing priority requires a target center distance for comparison.');
  }
  if (sortBy === 'force' && loadOptions === null) {
    throw new RangeError('Force priority requires a torque input.');
  }
  if (center === null && lengths === null) {
    throw new RangeError('Provide belt lengths when solving for center distance.');
  }

  const minimumCenter = minimumCenterDistance(driver, driven);
  const minimumLength = pathLength(r1, r2, minimumCenter);
  const minimumRoundoff = 16 * Number.EPSILON * minimumLength;
  let choices;
  if (lengths !== null) {
    choices = availableLengths(lengths);
  } else {
    const maximumLength = 50000;
    if (minimumLength > maximumLength + minimumRoundoff) return [];
    const maximumCenter = solveCenter(driver, driven, maximumLength);
    const lowCenter = Math.max(minimumCenter, center - tolerance - 1e-9);
    const highCenter = Math.min(maximumCenter, center + tolerance + 1e-9);
    if (lowCenter > highCenter) return [];
    const lowLength = pathLength(r1, r2, lowCenter);
    const highLength = pathLength(r1, r2, highCenter);
    const firstTooth = Math.ceil((lowLength - 16 * Number.EPSILON * lowLength) / PITCH);
    const lastTooth = Math.min(maximumLength / PITCH,
      Math.floor((highLength + 16 * Number.EPSILON * highLength) / PITCH));
    choices = [];
    for (let teeth = firstTooth; teeth <= lastTooth; teeth += 1) choices.push(teeth * PITCH);
  }

  const results = [];
  for (const length of choices) {
    if (length < minimumLength - minimumRoundoff) continue;
    const actualCenter = solveCenter(driver, driven, length);
    const delta = center === null ? null : actualCenter - center;
    if (delta !== null && Math.abs(delta) > tolerance + 1e-9) continue;
    const score = delta === null ? 0 : CENTER_ERROR_WEIGHT * (Math.abs(delta) / center);
    if (!Number.isFinite(score)) throw new RangeError('Search inputs exceed the supported numerical range.');
    const candidate = { driver, driven, center: actualCenter, delta, ratio: driven / driver, ratioError: 0,
      length, teeth: length / PITCH, withinTolerance: true, score,
      lengthError: center !== null && center >= minimumCenter - 8 * Number.EPSILON * minimumCenter
        ? length - pathLength(r1, r2, center) : null };
    if (candidate.lengthError !== null && !Number.isFinite(candidate.lengthError)) {
      throw new RangeError('Target center distance exceeds the supported numerical range.');
    }
    addCandidateLoad(candidate, loadOptions);
    results.push(candidate);
  }
  return results.sort((a, b) => compareCandidates(a, b, sortBy)).slice(0, limit);
}
