import { MIN_PITCH_CLEARANCE, minimumCenterDistance, pitchDiameter, beltLength, driveGeometry, parseBeltLengths, beltFit, searchAvailablePulleys, searchFixedPulleys, torqueLoad } from './solver.js';
import { DriveViewer } from './viewer.js';
import { estimateForceLimit, forceUtilization, fullTeethInMesh } from './force-limit.js';
import { TORQUE_UNITS, convertTorque } from './torque-units.js';
import { setupLearningHints, enhanceHints } from './learning.js';

const $ = (id) => document.getElementById(id);
function fieldValue(id) {
  const field = $(id);
  return field.tagName === 'FIELDSET' ? field.querySelector('input:checked')?.value ?? '' : field.value;
}
function setFieldValue(id, value) {
  const field = $(id);
  if (field.tagName === 'FIELDSET') {
    const radio = [...field.querySelectorAll('input[type="radio"]')].find(input => input.value === value);
    if (radio) radio.checked = true;
  } else field.value = value;
}
const fields = ['driver', 'driven', 'center', 'length', 'ratio', 'ratio-tolerance', 'min-teeth', 'max-teeth', 'tolerance', 'inventory', 'torque', 'torque-reference', 'torque-unit', 'assumed-rpm', 'service-factor', 'sort-by'];
const labels = { belt: 'Calculate belt length', pulleys: 'Find pulley combinations', center: 'Calculate center distance' };
const orderBadges = { balanced: 'Recommended', spacing: 'Closest spacing', ratio: 'Closest ratio', force: 'Lowest force use' };
const fmt = (value, digits = 2) => Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const fmtTolerance = (value) => Number(value).toLocaleString('en-US', { maximumSignificantDigits: 6 });
const signed = (value, digits = 2) => `${value >= 0 ? '+' : '−'}${fmt(Math.abs(value), digits)}`;
const key = (row) => `${row.driver}-${row.driven}-${row.length}`;
let mode = 'belt';
let rows = [];
let selected = null;
let recommendedKey = null;
let manualSelectionKey = null;
let geometryDirty = true;
let geometry = null;
let targetCenter = 200;
let theoreticalLength = null;
let inputState = null;
let calculationId = 0;
let debounce;
let worker = null;
let toastTimer;
let initialPick = null;
let initialMount = null;
let sortAvailabilityKey = null;
const invalidRatioLinkValues = new Set();
const url = new URL(location.href);
if (Object.hasOwn(labels, url.searchParams.get('mode'))) mode = url.searchParams.get('mode');
for (const id of fields) {
  const value = url.searchParams.get(id);
  if (value === null) continue;
  if (id === 'ratio' || id === 'ratio-tolerance') {
    const previousValue = fieldValue(id);
    const trimmed = value.trim();
    if (trimmed.length <= 2500) setFieldValue(id, trimmed);
    // Number inputs sanitize malformed URL strings to blank; blank has intentional optional semantics.
    if (trimmed !== '' && (trimmed.length > 2500 || !Number.isFinite(Number(trimmed)) || fieldValue(id) === '')) {
      setFieldValue(id, previousValue);
      invalidRatioLinkValues.add(id);
    }
  } else if (value.length <= 2500) setFieldValue(id, value);
}
const ratioLinkNotice = document.createElement('p');
ratioLinkNotice.className = 'solution-note warning';
ratioLinkNotice.setAttribute('role', 'status');
ratioLinkNotice.hidden = true;
$('search-inputs').append(ratioLinkNotice);
let torqueUnit = Object.hasOwn(TORQUE_UNITS, fieldValue('torque-unit')) ? fieldValue('torque-unit') : 'nm';
setFieldValue('torque-unit', torqueUnit);
updateTorqueUnitLabel();
$('use-inventory').checked = url.searchParams.get('available') === '1';
$('compare-target').checked = url.searchParams.get('compare-target') === '1';
initialPick = url.searchParams.get('pick');
initialMount = url.searchParams.get('mount');

const viewer = new DriveViewer($('viewer'));
setupLearningHints();
const initialExplanation = url.searchParams.get('explain');
if (['off', 'geometry', 'engagement', 'force', 'speed'].includes(initialExplanation)) {
  $('explanation-mode').value = initialExplanation;
  viewer.setExplanation(initialExplanation);
}
try { worker = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' }); } catch { /* Small searches can also run without workers. */ }
const pendingSearches = new Map();
if (worker) {
  worker.onmessage = ({ data }) => {
    const pending = pendingSearches.get(data.id);
    if (!pending) return;
    pendingSearches.delete(data.id);
    data.error ? pending.reject(new Error(data.error)) : pending.resolve(data.candidates);
  };
  worker.onerror = () => {
    worker.terminate();
    worker = null;
    for (const pending of pendingSearches.values()) {
      try { pending.resolve(searchAvailablePulleys(pending.options)); } catch (error) { pending.reject(error); }
    }
    pendingSearches.clear();
  };
}
function search(options, id) {
  if (!worker) return Promise.resolve(searchAvailablePulleys(options));
  return new Promise((resolve, reject) => {
    pendingSearches.set(id, { resolve, reject, options });
    worker.postMessage({ id, options });
  });
}
function number(id, name, min, max, integer = false) {
  const value = $(id).value.trim();
  const n = Number(value);
  if (value === '' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new Error(`${name} must be ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}.`);
  }
  return n;
}
function readRankingLoad() {
  const torque = readTorqueInput();
  return torque === null ? null : {
    torqueNm: torque.torqueNm, reference: torque.reference,
    maxRpm: number('assumed-rpm', 'Assumed small-pulley speed', 1, 10000),
    serviceFactor: number('service-factor', 'Load margin', 2, 10),
  };
}
function usesTargetCenter() {
  return mode !== 'center' || $('compare-target').checked;
}
function updateRatioLinkNotice() {
  const messages = [];
  if (invalidRatioLinkValues.has('ratio')) messages.push(`The desired ratio in the setup link was invalid; kept the default ${$('ratio').defaultValue}:1.`);
  if (invalidRatioLinkValues.has('ratio-tolerance') && $('ratio').value.trim() !== '') messages.push(`The allowed ratio error in the setup link was invalid; kept the default ${$('ratio-tolerance').defaultValue}%.`);
  ratioLinkNotice.textContent = messages.join(' ');
  ratioLinkNotice.hidden = mode !== 'pulleys' || messages.length === 0;
}
function updateSortControl(state = null) {
  const control = $('sort-by');
  const ratio = Number($('ratio').value);
  const hasRatio = mode === 'pulleys' && (state ? state.targetRatio !== null : $('ratio').value.trim() !== '' && Number.isFinite(ratio) && ratio >= 0.01 && ratio <= 100);
  const hasSpacing = state ? state.center !== null : usesTargetCenter();
  let hasLoad = state ? state.load !== null : false;
  if (!state) {
    try { hasLoad = readRankingLoad() !== null; } catch { /* Invalid optional load disables Force order. */ }
  }
  const availabilityKey = `${mode}:${hasSpacing}:${hasRatio}:${hasLoad}`;
  if (availabilityKey !== sortAvailabilityKey) {
    $('sort-status').hidden = true;
    $('sort-status').textContent = '';
    sortAvailabilityKey = availabilityKey;
  }
  control.querySelector('[value="ratio"]').disabled = !hasRatio;
  control.querySelector('[value="spacing"]').disabled = !hasSpacing;
  control.querySelector('[value="force"]').disabled = !hasLoad;
  const ratioReason = mode === 'pulleys' ? 'Ratio order needs a desired ratio.' : 'Ratio is fixed by your pulley sizes.';
  $('sort-help').textContent = [
    !hasSpacing ? 'Enable “Compare with target spacing” to rank the closest fit to your layout.' : '',
    !hasRatio ? ratioReason : '',
    !hasLoad ? 'Enter valid torque and estimate assumptions to enable Force.' : '',
  ].filter(Boolean).join(' ');
  $('sort-help').hidden = !$('sort-help').textContent;
  const unavailable = control.value === 'spacing' && !hasSpacing ? 'Spacing order needs a target center distance.'
    : control.value === 'ratio' && !hasRatio ? ratioReason
    : control.value === 'force' && !hasLoad ? 'Force order needs valid torque and estimate assumptions.' : '';
  if (unavailable || !Object.hasOwn(orderBadges, control.value)) {
    const previousOrder = control.options[control.selectedIndex]?.textContent ?? '';
    control.value = 'balanced';
    if (unavailable) {
      $('sort-status').textContent = `${previousOrder} order is unavailable. Switched to Balanced.`;
      $('sort-status').hidden = false;
    }
  }
  return control.value;
}
function ratioErrorLabel(error) {
  if (error === 0) return 'Exact target';
  return `${error * 100 < 0.1 ? '<0.1' : fmt(error * 100, 1)}% off target`;
}
function ratioConstraintLabel(state) {
  if (state.targetRatio === null || state.ratioTolerance === null) return '';
  if (state.ratioTolerance === 0) return `exactly ${fmtTolerance(state.targetRatio)}:1`;
  const minimum = Math.max(0, state.targetRatio * (1 - state.ratioTolerance));
  const maximum = state.targetRatio * (1 + state.ratioTolerance);
  return `${fmtTolerance(minimum)}–${fmtTolerance(maximum)}:1 (±${fmtTolerance(state.ratioTolerance * 100)}%)`;
}
function readInputs() {
  const available = $('use-inventory').checked;
  const lengths = available ? parseBeltLengths($('inventory').value) : [];
  if (available && !lengths.length) throw new Error('Enter at least one available belt length, or turn off “Use my available belts”.');
  if (lengths.some((length) => length > 50000)) throw new Error('Available belt lengths must be at most 50,000 mm.');
  const state = { available, lengths, center: null, targetRatio: null, ratioTolerance: null };
  if (mode !== 'pulleys') {
    state.driver = number('driver', 'Driver tooth count', 12, 200, true);
    state.driven = number('driven', 'Driven tooth count', 12, 200, true);
  }
  if (usesTargetCenter()) {
    state.center = number('center', 'Center distance', 1, 25000);
    state.tolerance = number('tolerance', 'Center tolerance', 0, 100);
  }
  if (mode !== 'belt' && !available) {
    state.length = number('length', 'Belt pitch length', 5, 50000, true);
    if (state.length % 5 !== 0) throw new Error('Belt pitch length must be a multiple of 5 mm (a whole number of belt teeth).');
    state.lengths = [state.length];
  }
  if (mode === 'pulleys') {
    if ($('ratio').validity.badInput) throw new Error('Enter a finite desired ratio, or clear the field for any ratio.');
    state.targetRatio = $('ratio').value.trim() === '' ? null : number('ratio', 'Desired ratio', 0.01, 100);
    if (state.targetRatio !== null && $('ratio-tolerance').value.trim() !== '') {
      state.ratioTolerance = number('ratio-tolerance', 'Allowed ratio error (%)', 0, 1000) / 100;
    }
    if (state.targetRatio !== null && $('ratio-tolerance').validity.badInput) throw new Error('Enter a finite allowed ratio error, or clear the field for no limit.');
    state.minTeeth = number('min-teeth', 'Minimum pulley size', 12, 200, true);
    state.maxTeeth = number('max-teeth', 'Maximum pulley size', 12, 200, true);
    if (state.minTeeth > state.maxTeeth) throw new Error('Minimum pulley size must not exceed maximum pulley size.');
  }
  state.load = null;
  try {
    state.load = readRankingLoad();
  } catch { state.loadWarning = 'Force ranking is unavailable until the torque and estimate inputs are valid.'; }
  state.sortBy = updateSortControl(state);
  return state;
}
function updateMode() {
  document.querySelectorAll('[data-mode]').forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  $('pulley-inputs').hidden = mode === 'pulleys';
  $('search-inputs').hidden = mode !== 'pulleys';
  $('ratio-tolerance').disabled = mode !== 'pulleys' || $('ratio').value.trim() === '';
  $('compare-target-field').hidden = mode !== 'center';
  $('center-field').hidden = !usesTargetCenter();
  $('tolerance-field').hidden = !usesTargetCenter();
  $('length-field').hidden = mode === 'belt' || $('use-inventory').checked;
  $('inventory-fields').hidden = !$('use-inventory').checked;
  $('result-order').hidden = false;
  updateRatioLinkNotice();
  updateSortControl();
  $('calculate-button').textContent = labels[mode];
}
function showError(message) {
  selected = null;
  geometry = null;
  $('viewer').hidden = true;
  viewer.setLoad(null);
  updateExplanation();
  $('results').hidden = true;
  $('error-message').hidden = false;
  $('error-message').textContent = message;
  $('viewer-error').hidden = false;
  $('viewer-error-text').textContent = message;
}
async function calculate({ preserveSelection = false } = {}) {
  const id = ++calculationId;
  preserveSelection = preserveSelection && !geometryDirty;
  const preservedPick = preserveSelection ? manualSelectionKey : null;
  const preservedMount = preserveSelection ? $('mount-center').value : null;
  if (!preserveSelection) manualSelectionKey = null;
  clearTimeout(debounce);
  $('calculate-button').textContent = mode === 'pulleys' ? 'Searching combinations…' : labels[mode];
  $('results').setAttribute('aria-busy', 'true');
  $('results').inert = true;
  try {
    const state = readInputs();
    let candidates;
    let required = null;
    if (mode === 'pulleys') {
      candidates = await search({ ...state, limit: 30 }, id);
      if (id !== calculationId) return;
    } else if (mode === 'belt') {
      if (state.center >= minimumCenterDistance(state.driver, state.driven)) {
        required = beltLength(state.driver, state.driven, state.center);
      }
      candidates = searchFixedPulleys({ ...state, lengths: state.available ? state.lengths : null, limit: 30 });
    } else {
      // A supplied inventory contains at most 100 lengths. Show every feasible solved center.
      candidates = searchFixedPulleys({ ...state, limit: 100 });
    }
    if (id !== calculationId) return;
    if (!candidates.length) {
      if (mode === 'pulleys') throw new Error(`No pulley combinations fit within ±${fmtTolerance(state.tolerance)} mm of the ${fmt(state.center)} mm target${ratioConstraintLabel(state) ? ` and a ratio of ${ratioConstraintLabel(state)}` : ''} with ${state.available ? 'these belts' : 'this belt'} and the selected tooth range. Try another belt length, adjust the tooth range, or widen an allowed tolerance. The ${MIN_PITCH_CLEARANCE} mm flange allowance still applies.`);
      if (state.center !== null) throw new Error(`No ${state.available ? 'available' : 'whole-tooth'} belt lengths fit within ±${fmtTolerance(state.tolerance)} mm of the ${fmt(state.center)} mm target. ${state.available ? 'Add another belt length, adjust the target, or increase the center tolerance.' : mode === 'center' ? 'Adjust the belt length, target, or tolerance, or turn off target comparison to solve without a layout constraint.' : 'Adjust the target or increase the center tolerance.'} The ${MIN_PITCH_CLEARANCE} mm flange allowance still applies.`);
      throw new Error(state.available ? `None of these belts can fit the selected pulleys or search range with the ${MIN_PITCH_CLEARANCE} mm flange allowance. Add a longer belt or reduce the pulley sizes.` : `This belt is too short for the selected pulleys and ${MIN_PITCH_CLEARANCE} mm flange allowance. Try a longer belt or smaller pulleys.`);
    }
    inputState = state;
    theoreticalLength = required;
    targetCenter = state.center;
    const recommended = candidates[0];
    recommendedKey = key(recommended);
    // Every solve mode ranks its full feasible candidate set before the shortlist limit.
    rows = candidates;
    $('results').hidden = false;
    $('error-message').hidden = true;
    $('viewer-error').hidden = true;
    const restored = rows.find((row) => key(row) === (initialPick ?? preservedPick));
    const missingSavedSelection = initialPick !== null && !restored;
    const row = restored || recommended;
    manualSelectionKey = restored ? key(restored) : null;
    initialPick = null;
    renderOptions();
    selectRow(row);
    if (missingSavedSelection) toast('The saved selection is not in these results. Previewing the first option under the current constraints.');
    if (initialMount !== null) {
      $('mount-center').value = initialMount;
      initialMount = null;
      updateFit();
    } else if (preservedMount !== null) {
      $('mount-center').value = preservedMount;
      updateFit();
    }
    for (const part of ['driver', 'driven']) {
      if (state[part]) $(`${part}-diameter`).textContent = `Pitch Ø ${fmt(pitchDiameter(state[part]))} mm`;
    }
    geometryDirty = false;
  } catch (error) {
    if (id === calculationId) showError(error.message);
  } finally {
    if (id === calculationId) {
      $('calculate-button').textContent = labels[mode];
      $('results').setAttribute('aria-busy', 'false');
      $('results').inert = false;
    }
  }
}
function renderOptions() {
  const pulleyMode = mode === 'pulleys';
  const hasTarget = targetCenter !== null;
  const hasRatedLoad = inputState.load !== null && rows.some(row => row.forceUtilization !== null && row.forceUtilization !== undefined);
  const hasRankingBasis = hasTarget || pulleyMode || hasRatedLoad;
  let loadInput = null;
  try { loadInput = readTorqueInput(); } catch { /* The torque panel reports invalid optional input. */ }
  $('options-title').textContent = pulleyMode ? 'Pulley & belt combinations' : inputState.available ? 'Your available belts' : mode === 'center' ? 'Center distance result' : 'Nearby belt lengths';
  const sortBy = inputState.sortBy ?? 'balanced';
  const orderDescriptions = {
    balanced: hasRankingBasis ? `${inputState.load ? 'Within the rough limit first, then unverified capacity, then exceeded limits; engagement concerns follow. ' : ''}${hasTarget ? `Balances spacing${pulleyMode ? ', ratio,' : ''} and available force utilization${inputState.load ? ' within each group' : ''}.` : 'Ranks by force utilization within each group; equal choices are listed by belt length.'}` : inputState.load ? 'No target or supported force estimate. Options with engagement concerns follow other unverified options; each group is listed by belt length, without a capacity recommendation.' : 'No comparison target or usable force estimate; options are listed by belt length, without a best-fit recommendation.',
    spacing: 'Smallest absolute center offset first, on either side of the target, within the allowed limits. Force does not override a closer fit.',
    ratio: 'Smallest relative ratio error first. Check force warnings when choosing an option.',
    force: 'Lowest estimated force utilization first; options without an estimate follow.',
  };
  $('options-description').textContent = `${hasTarget ? `Only options within ±${fmtTolerance(inputState.tolerance)} mm of the ${fmt(targetCenter)} mm target are included.` : 'Each belt gives its own ideal center distance.'}${ratioConstraintLabel(inputState) ? ` Accepted ratio: ${ratioConstraintLabel(inputState)}.` : ''} ${orderDescriptions[sortBy]}${pulleyMode && inputState.targetRatio !== null ? ` Target ratio: ${fmt(inputState.targetRatio, 3)}:1.` : ''}`;
  const first = rows[0];
  const recommendationNotes = [];
  if (inputState.load && !rows.some(row => row.loadTier === 0)) recommendationNotes.push('None of the displayed options has a force estimate within the rough limit.');
  if (first.forceScreeningConcern) recommendationNotes.push('The first option has insufficient tooth engagement or wrap. Review the geometry before assessing capacity.');
  else if (first.loadTier === 1) recommendationNotes.push('The first option exceeds the rough force limit. Review its load before choosing it.');
  else if (first.loadTier === 2) {
    const { estimate } = compareForce(first, first.forceN);
    recommendationNotes.push(`The first option fits your inputs but its capacity is unverified. ${estimate.reason} Verify capacity against your belt manufacturer’s data.`);
    if (sortBy === 'balanced') recommendationNotes.push(hasTarget || pulleyMode
      ? 'Unverified options are ranked by fit, with lower calculated force breaking equal-fit ties; lower force does not establish adequate capacity.'
      : 'Unverified options have no capacity ranking; equal screening status is listed by belt length.');
  } else if (inputState.load && !hasRatedLoad) recommendationNotes.push('Load capacity cannot be ranked without supported force estimates.');
  if (pulleyMode && inputState.targetRatio !== null && first.ratioError > 0) {
    recommendationNotes.push(`First option: ${fmt(first.ratio, 3)}:1, ${ratioErrorLabel(first.ratioError).toLowerCase()}. ${sortBy === 'balanced' && inputState.load ? 'Within the allowed limits, Balanced gives force-limit screening priority over the weighted fit and ratio score.' : sortBy === 'spacing' || sortBy === 'force' ? inputState.ratioTolerance === null ? 'No ratio-error limit is set; this order can depart substantially from the desired ratio.' : 'This order prioritizes its selected criterion within the allowed ratio range.' : ''}`.trim());
  }
  $('recommendation-note').textContent = recommendationNotes.join(' ');
  $('recommendation-note').hidden = recommendationNotes.length === 0;
  $('option-count').textContent = `${rows.length}${rows.length === 30 && mode !== 'center' && hasRankingBasis ? ' RANKED' : ''} ${rows.length === 1 ? 'OPTION' : 'OPTIONS'}`;
  const headers = pulleyMode ? ['Driver / driven', 'Belt (mm)', 'Ratio', 'Center (mm)', 'Δ center (mm)', ''] : ['Belt (mm)', 'Belt teeth', 'Center (mm)', ...(hasTarget ? ['Δ center (mm)'] : []), ''];
  if (loadInput !== null) headers.splice(headers.length - 1, 0, 'Force / est. limit (N)');
  const headerHints = { 'Driver / driven': 'pulley', 'Belt (mm)': 'length', 'Ratio': 'ratio', 'Center (mm)': 'ideal', 'Δ center (mm)': 'offset', 'Force / est. limit (N)': 'limit' };
  const sortedHeader = { spacing: 'Δ center (mm)', ratio: 'Ratio', force: 'Force / est. limit (N)' }[sortBy];
  $('options-head').innerHTML = `<tr>${headers.map((label) => `<th scope="col"${headerHints[label] ? ` data-hint="${headerHints[label]}"` : ''}${label === sortedHeader ? ' aria-sort="other"' : ''}>${label}</th>`).join('')}</tr>`;
  enhanceHints($('options-head'));
  $('options-body').innerHTML = rows.map((row, i) => {
    let fitState = null;
    if (targetCenter !== null) {
      try { fitState = beltFit(row.driver, row.driven, row.length, targetCenter).state; }
      catch { fitState = 'unavailable'; }
    }
    const fitNames = { loose: 'Loose at target', matched: 'Pitch match at target', tight: 'Tight at target', unavailable: 'Too close at target' };
    const offsetIndex = pulleyMode ? 4 : hasTarget ? 3 : -1;
    const cells = pulleyMode
      ? [`${row.driver}T / ${row.driven}T`, fmt(row.length, 0), `${fmt(row.ratio, 3)}:1`, fmt(row.center), signed(row.delta)]
      : [fmt(row.length, 0), fmt(row.teeth, 0), fmt(row.center), ...(hasTarget ? [signed(row.delta)] : [])];
    if (pulleyMode && inputState.targetRatio !== null) cells[2] += `<small class="ratio-error">${ratioErrorLabel(row.ratioError).replace('<', '&lt;')}</small>`;
    if (hasRankingBasis && key(row) === recommendedKey) {
      const badge = sortBy === 'balanced' && row.forceScreeningConcern ? 'Review engagement'
        : sortBy === 'balanced' && row.loadTier === 1 ? 'Top ranked · over estimate'
        : sortBy === 'balanced' && row.loadTier === 2 ? 'Best fit · capacity unverified'
        : sortBy === 'force' && row.forceUtilization === null ? 'No force estimate' : orderBadges[sortBy];
      cells[0] += `<span class="recommendation-badge">${badge}</span>`;
    }
    if (loadInput !== null) {
      const forceN = torqueLoad(row.driver, row.driven, loadInput.torqueNm, loadInput.reference).forceN;
      const { estimate, utilization } = compareForce(row, forceN);
      cells.push(`<span class="force-values">${fmt(forceN, 1)} / ${estimate.supported ? `~${fmt(estimate.limitN, 1)}` : '—'}</span><span class="force-badge" data-load="${utilization.state}">${estimate.supported ? `${fmt(utilization.ratio * 100, 1)}% · ${loadStateName(utilization.state)}` : estimate.screeningConcern ? 'No estimate · check engagement' : 'No estimate'}</span>`);
    }
    return `<tr data-row="${i}"${fitState ? ` data-fit="${fitState}" class="option-fit-${fitState}"` : ''}>${cells.map((cell, j) => j === offsetIndex
      ? `<td class="offset-cell"><span>${cell}</span><span class="fit-state ${fitState}">${fitNames[fitState]}</span></td>`
      : `<td>${cell}</td>`).join('')}<td><button data-select="${i}" aria-label="Preview ${pulleyMode ? `${row.driver} tooth driver, ${row.driven} tooth driven, ` : ''}${row.length} millimeter belt">Preview</button></td></tr>`;
  }).join('');
  const inventoryNote = inputState.available ? `${inputState.lengths.length} unique belt lengths supplied. Belts too short for the pulleys and ${MIN_PITCH_CLEARANCE} mm flange allowance are excluded. ` : 'Lengths are geometric possibilities; confirm that your supplier stocks them. ';
  const fitNote = targetCenter === null ? '' : `Colors show fit at the ${fmt(targetCenter)} mm target: blue = loose, green = pitch match, amber = tight. These use the tightness indicator’s ±0.1 mm belt-path mismatch threshold. `;
  const forceNote = loadInput === null ? '' : ' Force badges compare load with the rough estimate: green <70%, amber 70–100%, red >100%; gray means no estimate. ';
  $('table-note').textContent = `${fitNote}${inventoryNote}${pulleyMode ? 'Every whole tooth count in the selected range is considered.' : 'Ideal centers assume an unstretched belt on the pitch circles. Allow for installation and tension adjustment.'}${forceNote}${inputState.loadWarning ? ` ${inputState.loadWarning}` : ''}`;
}
function selectRow(row) {
  selected = row;
  geometry = driveGeometry(row.driver, row.driven, row.center);
  $('viewer').hidden = false;
  viewer.update({ ...geometry, length: row.length });
  $('drive-label').textContent = `${row.driver}T / ${row.driven}T`;
  $('details-selection').textContent = `${row.driver}T / ${row.driven}T · ${fmt(row.length, 0)} mm belt · ${fmt(row.center)} mm centers`;
  $('drive-subtitle').textContent = `${fmt(geometry.ratio, 3)} : 1 ${geometry.ratio >= 1 ? 'reduction' : 'speed increase'}`;
  $('preview-description').textContent = `Preview at ideal center · ${fmt(row.center)} mm`;
  $('result-length').innerHTML = `${fmt(row.length, 0)} <em>mm</em>`;
  $('result-teeth').textContent = `${fmt(row.length / 5, 0)} teeth · HTD 5M / 15 mm`;
  $('result-center').innerHTML = `${fmt(row.center)} <em>mm</em>`;
  $('result-delta').textContent = targetCenter === null ? 'Solved for the selected belt' : `${signed(row.center - targetCenter)} mm from target`;
  $('result-ratio').innerHTML = `${fmt(geometry.ratio, 3)} <em>: 1</em>`;
  $('result-speed').textContent = `Output speed: ${fmt(100 / geometry.ratio, 1)}% of input`;
  const notes = [];
  if (mode === 'belt') notes.push(theoreticalLength === null
    ? `The target is too close for the flange allowance; this belt fits at the shown ideal center within your tolerance.`
    : `Calculated path at your ${fmt(targetCenter)} mm target: ${fmt(theoreticalLength, 3)} mm. Selected belt: ${fmt(row.length, 0)} mm.`);
  if (targetCenter !== null) {
    notes.push(`This combination is within your ±${fmtTolerance(inputState.tolerance)} mm center tolerance.`);
    if (ratioConstraintLabel(inputState)) notes.push(`Allowed ratio: ${ratioConstraintLabel(inputState)}.`);
    if (inputState.targetRatio) notes.push(`${ratioErrorLabel(row.ratioError)} (${fmt(inputState.targetRatio, 3)}:1).`);
  }
  if (mode === 'center') notes.push(`A ${fmt(row.length, 0)} mm belt fits these pulleys at an ideal ${fmt(row.center)} mm center distance.`);
  if (geometry.teethInMesh < 6) notes.push('Fewer than 6 teeth engage on the small pulley; check the belt manufacturer’s engagement requirements.');
  $('solution-note').textContent = notes.join(' ');
  $('solution-note').classList.toggle('warning', geometry.teethInMesh < 6);
  $('mount-center').value = String(Number((targetCenter ?? row.center).toFixed(3)));
  updateFit();
  updateLoad();
  markSelectedRow();
}
function markSelectedRow() {
  document.querySelectorAll('[data-row]').forEach((tr, i) => {
    const active = rows[i] === selected;
    tr.classList.toggle('selected', active);
    const button = tr.querySelector('button');
    button.textContent = active ? 'Selected' : 'Preview';
    button.setAttribute('aria-pressed', String(active));
  });
}
function updateTorqueUnitLabel() {
  $('torque-unit-label').textContent = TORQUE_UNITS[torqueUnit].label;
  $('torque').max = String(convertTorque(1000000, 'nm', torqueUnit));
}
function changeTorqueUnit() {
  const nextUnit = fieldValue('torque-unit');
  if (!Object.hasOwn(TORQUE_UNITS, nextUnit)) return;
  const raw = $('torque').value.trim();
  const value = Number(raw);
  if (raw !== '' && Number.isFinite(value) && value >= 0 && value <= Number($('torque').max)) {
    $('torque').value = String(convertTorque(value, torqueUnit, nextUnit));
  }
  torqueUnit = nextUnit;
  updateTorqueUnitLabel();
}
function readTorqueInput() {
  const unitLabel = TORQUE_UNITS[torqueUnit].label;
  if ($('torque').value.trim() === '') {
    if ($('torque').validity.badInput) throw new Error(`Enter a finite torque magnitude in ${unitLabel}, or clear the field.`);
    return null;
  }
  const torqueValue = number('torque', `Torque magnitude (${unitLabel})`, 0, convertTorque(1000000, 'nm', torqueUnit));
  const torqueNm = convertTorque(torqueValue, torqueUnit, 'nm');
  const reference = fieldValue('torque-reference');
  if (reference !== 'driver' && reference !== 'driven') throw new Error('Choose the driver or driven shaft for the torque input.');
  return { torqueNm, torqueValue, unit: torqueUnit, unitLabel, reference };
}
const loadStateName = (state) => ({ low: 'Below estimate', near: 'Near estimate', over: 'Over estimate', unavailable: 'No estimate' }[state]);
function compareForce(row, forceN) {
  let estimate;
  try {
    const maxRpm = number('assumed-rpm', 'Assumed small-pulley speed', 1, 10000);
    const serviceFactor = number('service-factor', 'Load margin', 2, 10);
    estimate = estimateForceLimit(row.driver, row.driven, row.center, row.length, { maxRpm, serviceFactor });
  } catch (error) {
    estimate = { supported: false, limitN: null, reason: error.message };
  }
  return { estimate, utilization: forceUtilization(forceN, estimate) };
}
function updateForceEstimate(forceN) {
  const { estimate, utilization } = compareForce(selected, forceN);
  const checkedPulley = selected.driver === selected.driven ? `equal ${selected.driver}T pulleys`
    : `smaller ${selected.driver < selected.driven ? 'driver' : 'driven'} pulley (${Math.min(selected.driver, selected.driven)}T)`;
  $('force-estimate').dataset.load = utilization.state;
  $('load-force').parentElement.dataset.load = utilization.state;
  $('load-limit').innerHTML = estimate.supported ? `~${fmt(estimate.limitN, 1)} <em>N</em>` : 'No estimate';
  $('load-utilization').textContent = estimate.supported ? `${fmt(utilization.ratio * 100, 1)}% · ${loadStateName(utilization.state)}` : 'Outside estimate assumptions';
  $('force-meter').hidden = !estimate.supported;
  if (estimate.supported) {
    const percent = utilization.ratio * 100;
    $('force-meter-fill').style.width = `${Math.min(100, percent)}%`;
    $('force-meter').setAttribute('aria-valuenow', String(Math.min(100, percent)));
    $('force-meter').setAttribute('aria-valuetext', `${fmt(percent, 1)}% of the rough force limit`);
  }
  $('load-estimate-detail').textContent = estimate.supported
    ? `Capacity checked at the ${checkedPulley} · ${fmt(estimate.referenceRpm, 0)} RPM reference · ${fmt(estimate.serviceFactor, 1)}× load margin · ${fmt(estimate.engagementFactor * 100, 0)}% engagement factor. Screening estimate; correct installation and a healthy conventional HTD belt are assumed.`
    : estimate.reason;
}
function updateLoad() {
  $('torque-error').hidden = true;
  $('torque').removeAttribute('aria-invalid');
  try {
    const input = readTorqueInput();
    $('load-results').hidden = input === null || !selected;
    if (input === null || !selected) { viewer.setLoad(null); return; }
    const load = torqueLoad(selected.driver, selected.driven, input.torqueNm, input.reference);
    viewer.setLoad({ ...load, torqueUnit: input.unit });
    $('load-reference').textContent = `${fmt(input.torqueValue, 3)} ${input.unitLabel} at the ${input.reference} shaft.`;
    $('load-force').innerHTML = `${fmt(load.forceN, 1)} <em>N</em>`;
    $('load-driver-torque').innerHTML = `${fmt(convertTorque(load.driverTorqueNm, 'nm', input.unit), 3)} <em>${input.unitLabel}</em>`;
    $('load-driven-torque').innerHTML = `${fmt(convertTorque(load.drivenTorqueNm, 'nm', input.unit), 3)} <em>${input.unitLabel}</em>`;
    $('load-driver-note').textContent = input.reference === 'driver' ? 'Entered torque' : 'Calculated · ideal';
    $('load-driven-note').textContent = input.reference === 'driven' ? 'Entered torque' : 'Calculated · ideal';
    updateForceEstimate(load.forceN);
    // Only whole engaged teeth count toward the manufacturer's engagement screening rule.
    const fullTeeth = fullTeethInMesh(geometry.teethInMesh);
    $('load-engaged').textContent = `${fullTeeth} full teeth`;
    $('load-engaged-description').textContent = `on the ${Math.min(selected.driver, selected.driven)}T small pulley (geometric estimate ${fmt(geometry.teethInMesh, 2)}).`;
    $('load-engagement-state').textContent = fullTeeth >= 6 ? '6-tooth baseline met' : 'Below 6-tooth baseline';
    $('load-engagement-state').classList.toggle('low-engagement', fullTeeth < 6);
    $('load-engagement-note').textContent = fullTeeth >= 6
      ? 'Six-tooth engagement baseline met. Extra engaged teeth receive no additional capacity credit in this rough estimate.'
      : fullTeeth >= 3
        ? `Gates’ guidance uses ${{ 3: 40, 4: 60, 5: 80 }[fullTeeth]}% of the otherwise applicable rating at ${fullTeeth} fully engaged teeth. This is not a force rating for your belt.`
        : 'Gates’ guidance calls for redesign with two or fewer fully engaged teeth. Increase engagement before assessing capacity.';
  } catch (error) {
    viewer.setLoad(null);
    $('load-results').hidden = true;
    $('torque-error').hidden = false;
    $('torque-error').textContent = error.message;
    $('torque').setAttribute('aria-invalid', 'true');
  } finally {
    updateExplanation();
  }
}

function updateExplanation() {
  const mode = $('explanation-mode').value;
  document.querySelector('.viewer-label').hidden = !geometry || mode === 'speed';
  let description = geometry ? viewer.getExplanationText() : '';
  if (geometry && mode === 'engagement') description += ' More than six teeth receive no extra rating credit.';
  $('viewer-explanation').textContent = description;
  $('viewer-explanation').hidden = mode === 'off' || !geometry;
  $('dimensions').disabled = mode !== 'off';
  $('viewer').setAttribute('aria-label', `Interactive three-dimensional belt drive. Drag to orbit, scroll to zoom. ${description}`);
}
function updateFit() {
  if (!selected) return;
  try {
    const mountingCenter = number('mount-center', 'Mounting center distance', 1, 50000);
    const fit = beltFit(selected.driver, selected.driven, selected.length, mountingCenter);
    const names = { loose: 'Loose tendency', matched: 'Pitch match', tight: 'Tight tendency' };
    $('fit-state').textContent = names[fit.state];
    $('fit-state').className = `fit-state ${fit.state}`;
    $('fit-marker').hidden = false;
    // Full scale is a 5 mm length discrepancy in either direction (one belt tooth).
    $('fit-marker').style.left = `${Math.max(2, Math.min(98, 50 - fit.mismatch * 9.6))}%`;
    const relation = fit.mismatch >= 0 ? 'longer' : 'shorter';
    $('fit-detail').textContent = fit.state === 'matched' ? `Belt and ideal path match within 0.1 mm (${signed(fit.mismatch, 3)} mm).` : `Belt is ${fmt(Math.abs(fit.mismatch), 3)} mm ${relation} than the mounting path (${fmt(Math.abs(fit.relativeMismatchPercent), 2)}%).`;
    $('fit-marker').title = `Belt minus ideal path: ${signed(fit.mismatch, 3)} mm. Scale: ±5 mm.`;
    $('mount-center').removeAttribute('aria-invalid');
  } catch (error) {
    $('fit-state').textContent = 'Invalid mounting distance';
    $('fit-state').className = 'fit-state tight';
    $('fit-detail').textContent = error.message;
    $('fit-marker').style.left = '50%';
    $('fit-marker').hidden = true;
    $('mount-center').setAttribute('aria-invalid', 'true');
  }
}
function toast(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4000);
}
function setupURL() {
  const share = new URL(location.href);
  share.search = '';
  share.hash = '';
  share.searchParams.set('mode', mode);
  for (const id of fields) share.searchParams.set(id, fieldValue(id));
  share.searchParams.set('available', $('use-inventory').checked ? '1' : '0');
  share.searchParams.set('compare-target', $('compare-target').checked ? '1' : '0');
  if (selected) share.searchParams.set('pick', key(selected));
  share.searchParams.set('mount', $('mount-center').value);
  if ($('explanation-mode').value !== 'off') share.searchParams.set('explain', $('explanation-mode').value);
  return share.href;
}
document.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => {
  if (selected) {
    $('driver').value = selected.driver;
    $('driven').value = selected.driven;
    $('length').value = selected.length;
  }
  mode = button.dataset.mode;
  geometryDirty = true;
  updateMode();
  calculate();
}));
$('parameters').addEventListener('submit', (event) => { event.preventDefault(); calculate(); });
for (const id of ['torque', 'assumed-rpm', 'service-factor']) $(id).addEventListener('keydown', (event) => {
  // Enter confirms this optional load without reselecting the geometric recommendation.
  if (event.key === 'Enter') {
    event.preventDefault();
    updateLoad();
  }
});
$('parameters').addEventListener('input', (event) => {
  const fieldId = event.target.type === 'radio' ? event.target.name : event.target.id;
  invalidRatioLinkValues.delete(fieldId);
  if (fieldId === 'torque-unit') changeTorqueUnit();
  if (['torque', 'torque-reference', 'torque-unit', 'assumed-rpm', 'service-factor'].includes(fieldId)) {
    updateSortControl();
    calculationId++;
    clearTimeout(debounce);
    recommendedKey = null;
    debounce = setTimeout(() => calculate({ preserveSelection: true }), 220);
    updateLoad();
    if (selected && inputState) { renderOptions(); markSelectedRow(); }
    return;
  }
  // Invalidate any in-flight search immediately, before the debounce expires.
  geometryDirty = true;
  calculationId++;
  updateMode();
  clearTimeout(debounce);
  debounce = setTimeout(calculate, mode === 'pulleys' ? 300 : 180);
});
$('sort-by').addEventListener('change', () => {
  $('sort-status').hidden = true;
  $('sort-status').textContent = '';
  updateSortControl();
  calculationId++;
  recommendedKey = null;
  calculate({ preserveSelection: true });
});
$('options-body').addEventListener('click', (event) => {
  const button = event.target.closest('[data-select]');
  if (button) {
    const row = rows[Number(button.dataset.select)];
    manualSelectionKey = key(row);
    selectRow(row);
  }
});
$('mount-center').addEventListener('input', updateFit);
$('use-ideal').addEventListener('click', () => {
  if (!selected) return;
  $('mount-center').value = Number(selected.center.toFixed(3));
  updateFit();
});
for (const [id, view] of [['view-3d', 'perspective'], ['view-top', 'top']]) $(id).addEventListener('click', () => {
  viewer.setView(view);
  for (const buttonId of ['view-3d', 'view-top']) {
    $(buttonId).classList.toggle('active', buttonId === id);
    $(buttonId).setAttribute('aria-pressed', String(buttonId === id));
  }
});
$('reset-view').addEventListener('click', () => viewer.reset());
$('dimensions').addEventListener('change', () => viewer.setDimensions($('dimensions').checked));
$('motion').addEventListener('change', () => viewer.setAnimating($('motion').checked));
$('explanation-mode').addEventListener('change', () => {
  viewer.setExplanation($('explanation-mode').value);
  updateExplanation();
});
$('help-button').addEventListener('click', () => {
  $('help-dialog').showModal();
  $('help-dialog').scrollTop = 0;
});
document.querySelectorAll('[data-open-disclaimer]').forEach(button => button.addEventListener('click', () => {
  $('help-dialog').showModal();
  $('disclaimer-heading').focus();
}));
$('close-help').addEventListener('click', () => $('help-dialog').close());
$('help-dialog').addEventListener('click', (event) => { if (event.target === $('help-dialog')) { const r = $('help-dialog').getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) $('help-dialog').close(); } });
$('share-button').addEventListener('click', async () => {
  const share = setupURL();
  try {
    await navigator.clipboard.writeText(share);
    history.replaceState(null, '', share);
    toast('Setup link copied. It includes your belts and selected combination.');
  } catch {
    history.replaceState(null, '', share);
    toast('Setup saved in the address bar. Copy the browser URL to share.');
  }
});
$('export-button').addEventListener('click', () => {
  if (!selected || !geometry) return;
  const data = [
    ['Parameter', 'Value', 'Unit'], ['Belt profile', 'HTD 5M', ''], ['Belt width', 15, 'mm'],
    ['Belt pitch length', selected.length, 'mm'], ['Belt teeth', selected.length / 5, 'teeth'],
    ['Driver teeth', selected.driver, 'teeth'], ['Driven teeth', selected.driven, 'teeth'],
    ['Driver pitch diameter', geometry.driverDiameter, 'mm'], ['Driven pitch diameter', geometry.drivenDiameter, 'mm'],
    ['Reduction ratio (driven/driver)', geometry.ratio, ':1'], ['Ideal center distance', selected.center, 'mm'],
    ['Fixed pitch-circle clearance allowance', MIN_PITCH_CLEARANCE, 'mm'],
    ['Minimum center including flange allowance', minimumCenterDistance(selected.driver, selected.driven), 'mm'],
    ['Small pulley wrap', geometry.smallWrapDeg, 'degrees'], ['Teeth in mesh', geometry.teethInMesh, 'teeth'],
  ];
  try {
    const input = readTorqueInput();
    if (input !== null) {
      const load = torqueLoad(selected.driver, selected.driven, input.torqueNm, input.reference);
      const { estimate, utilization } = compareForce(selected, load.forceN);
      data.push(['Torque reference shaft', input.reference, ''], ['Entered torque', input.torqueValue, input.unitLabel],
        ['Entered torque (normalized)', input.torqueNm, 'N·m'],
        ['Tangential belt force (tight-side minus slack-side tension)', load.forceN, 'N'],
        ['Driver torque (ideal transmission)', convertTorque(load.driverTorqueNm, 'nm', input.unit), input.unitLabel],
        ['Driven torque (ideal transmission)', convertTorque(load.drivenTorqueNm, 'nm', input.unit), input.unitLabel],
        ['Fully engaged teeth on smaller pulley (estimate)', fullTeethInMesh(geometry.teethInMesh), 'teeth'],
        ['Assumed maximum small-pulley speed', $('assumed-rpm').value, 'rpm'],
        ['Load margin', $('service-factor').value, 'factor'],
        ['Rough force limit', estimate.supported ? estimate.limitN : 'No estimate', 'N'],
        ['Estimate utilization', estimate.supported ? utilization.ratio * 100 : 'Not available', '%'],
        ['Force estimate status', loadStateName(utilization.state), ''],
        ['Force estimate basis', estimate.supported ? `Gates HTD reference at ${estimate.referenceRpm} rpm; width factor 1.89; length factor 0.8; engagement factor ${estimate.engagementFactor}` : estimate.reason, ''],
        ['Belt force capacity', 'Rough screening estimate; not a verified rating or tooth-jump threshold', '']);
    }
  } catch { data.push(['Torque calculation', 'Invalid torque input', '']); }
  try {
    const mount = number('mount-center', 'Mounting center distance', 1, 50000);
    const fit = beltFit(selected.driver, selected.driven, selected.length, mount);
    data.push(['Mounting center distance', mount, 'mm'], ['Belt minus mounting path (positive = loose)', fit.mismatch, 'mm'], ['Relative fit', fit.state, 'geometric only']);
  } catch { data.push(['Mounting fit', 'Invalid mounting center', '']); }
  data.push(['Model', 'Exact open-belt pitch geometry; ideal torque transfer; conservative reference force estimate; no individual span-tension or belt-life analysis', '']);
  data.push(['Disclaimer', $('disclaimer-text').textContent.trim(), '']);
  const csv = data.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = `timing-belt-${selected.driver}T-${selected.driven}T-${selected.length}mm.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
  toast('Drive specifications exported.');
});
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) { viewer.dispose(); worker?.terminate(); }
});
updateMode();
calculate();
