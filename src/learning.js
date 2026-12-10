// Short explanations available with a mouse, keyboard, or touch.
const HINTS = {
  pulley: ['Teeth set the pitch radius', 'HTD 5M teeth are spaced 5 mm apart along the pitch line. One revolution moves N × 5 mm of belt, so 2πr = N × 5. The pitch circle is a calculation reference, not the outside edge of a tooth or flange.'],
  center: ['Target versus ideal center', 'Measure from one shaft axis to the other. Each option shows its required ideal center and, when a target applies, the change from that target. Spacing priority chooses the smallest absolute change. Your target stays fixed when you switch modes, select a row, or edit the separate mounting distance.'],
  compare: ['Compare with a target center', 'Center-distance mode normally solves the spacing without a target. Enable comparison to set a target and tolerance, see center offsets and fit colors, and use Spacing priority. Every result order then excludes options outside target ± tolerance.'],
  length: ['Length follows the pitch line', 'Nominal belt length = belt teeth × 5 mm. For example, a 585 mm belt has 117 teeth. This is the length at the belt’s pitch line, not a measurement around its outer surface.'],
  ratio: ['Trading speed for torque', 'Reduction ratio = driven teeth ÷ driver teeth. A 24T driver and 48T driven give 2:1: half the output speed and twice the ideal output torque. Pulley search filters by Allowed ratio error before any ordering; Ratio priority then puts the closest ratios first. Fixed-pulley modes ignore both desired-ratio fields because the teeth already set the ratio.'],
  ratioTolerance: ['A limit on ratio error', 'Error = |actual ratio − desired ratio| ÷ desired ratio × 100%. The default 10% allows 1.8:1 through 2.2:1 for a 2:1 target. Enter 0 for the exact ratio, or leave blank for no hard limit. Without a desired ratio this field is ignored. Every pulley-search order, including Force, respects the limit; no match does not relax it. The default is an app choice, not a manufacturer rating.'],
  sizes: ['Discrete pulley sizes', 'The search considers every whole tooth count from the minimum through the maximum. For fixed driver torque, a larger driver reduces belt force because F = torque ÷ driver radius. Making only the driven pulley larger changes the ratio, not that force. Confirm that the sizes you choose are available.'],
  tolerance: ['A limit on shaft spacing', 'Whenever a target applies, every result order includes only ideal centers within target ± tolerance. For example, 200 mm ±2 mm allows 198 through 202 mm. This also applies in center-distance mode when target comparison is enabled. No matches means an input must change. This is a layout constraint, not a machining or belt-tension specification.'],
  ranking: ['How options are ordered', 'Active ratio, center, and clearance limits apply first. Balanced groups options: within the rough estimate, unassessed reference coverage, known over-estimate, then engagement/wrap concerns. Within groups it uses 4 × relative spacing error + relative ratio error + 0.1 × utilization, omitting unavailable terms. Unassessed options use geometry; equal fits prefer lower known belt force before tooth count. They still need manufacturer verification. Spacing and Ratio retain their primary criteria. Explicit Force puts known utilization first and unknown estimates last.'],
  torque: ['Torque becomes belt force', 'Enter expected peak torque at the pulley shaft, after any gearbox. Torque = force × pitch radius. For fixed driver torque, doubling the driver radius halves net belt force; enlarging only the driven pulley does not. Both pulleys transmit the same net force. Use the highest expected operating load, not just an average.'],
  reference: ['Choose the shaft you know', 'Torque differs between unequal pulleys: 2 N·m at a 24T pulley corresponds to 4 N·m at a 48T pulley, with the same net belt force. Enter torque at the shaft where it is known. Changing Driver/Driven reinterprets the number. The capacity check automatically uses the smaller pulley regardless of where torque is entered. The calculation assumes no transmission losses.'],
  units: ['Torque units', 'N·m means newton-meters; ft·lbf means foot-pounds of force. 1 ft·lbf ≈ 1.355818 N·m. Changing units converts the number while keeping the same physical torque. The units resemble energy units, but here the quantity is torque.'],
  rpm: ['Use the smaller pulley’s speed', 'The smaller pulley turns faster because the same belt travels past both pulleys. Enter its maximum expected RPM, even if it is the driven pulley. The force estimate uses the next stored reference-speed row at or above this value; the motion animation does not represent RPM.'],
  margin: ['Allowance for uncertain loads', 'The load margin divides the adjusted reference rating. At 2×, only half of that reference force is used. This adds headroom for shock and uncertainty, but it cannot establish the capacity of an unknown belt or compensate for poor installation.'],
  inventory: ['Compare the belts you have', 'Enter nominal pitch lengths in millimeters, separated by commas or spaces. Each must be a multiple of 5. With this enabled, every solve mode considers only these belts; duplicates are removed and lengths that cannot clear the pulleys are excluded.'],
  offset: ['How far must the shafts move?', 'Δ center = this option’s ideal center − your target. Positive means farther apart; negative means closer together. Spacing priority sorts by the absolute change, never by the smallest center alone. Fit colors compare the belt with the path at your fixed target. Without a target, offsets and these colors do not apply.'],
  ideal: ['A fitted, unstretched pitch path', 'This is the shaft spacing where the selected nominal belt length equals the calculated pitch path. The 3D preview uses this spacing. Actual installation needs a manufacturer’s tension-setting method; an exact geometric fit does not supply pretension.'],
  force: ['Transmitted force, not total tension', 'F = torque ÷ pitch radius, using N·m and meters to get newtons. It equals tight-side tension minus slack-side tension. Both spans can carry tension even at zero transmitted torque, so this value alone cannot determine bearing load or installed tension.'],
  limit: ['A rough screening estimate', 'Both pulleys transmit the same net force. The reference uses the smaller, faster pulley and its engagement; it is not an independent pulley hardware rating. Utilization = force ÷ rough limit. Green is below 70%, amber 70–100%, red above 100%, and gray means no estimate. An excellent fit outside the reference coverage still needs manufacturer verification: its limit and utilization remain unknown, not zero or safe.'],
  mesh: ['Why the contact arc matters', 'Engaged teeth ≈ pulley teeth × wrap angle ÷ 360°. The smaller pulley has no more wrap than the larger one. The reference model rounds down and reduces its rating below six full teeth; more than six receive no extra credit. Two or fewer full teeth, or less than 60° wrap, are screening concerns, not ordinary gaps in reference coverage. Teeth do not share the load equally.'],
  fit: ['Geometric fit is not tension', 'Mismatch = nominal belt length − path length at your mounting center. Positive means excess length; negative means the path is longer than the belt. “Pitch match” uses a ±0.1 mm display threshold. Mounting edits do not change the target or reorder recommendations. Actual tension also depends on stiffness, tolerances, and installation.'],
};

const TARGETS = {
  'label[for="driver"]': 'pulley', 'label[for="driven"]': 'pulley',
  'label[for="center"]': 'center', 'label[for="compare-target"]': 'compare', 'label[for="length"]': 'length',
  'label[for="ratio"]': 'ratio', 'label[for="ratio-tolerance"]': 'ratioTolerance', 'label[for="min-teeth"]': 'sizes',
  'label[for="tolerance"]': 'tolerance',
  'label[for="torque"]': 'torque', '#torque-reference > legend': 'reference',
  '#torque-unit > legend': 'units', 'label[for="assumed-rpm"]': 'rpm',
  'label[for="service-factor"]': 'margin', 'label[for="inventory"]': 'inventory',
  'label[for="mount-center"]': 'fit', '.load-force > span': 'force',
  '.force-estimate-heading > div > span': 'limit', '.engagement-readout': 'mesh',
  '.result-card:nth-child(2) > span': 'ideal', '.result-card:nth-child(3) > span': 'ratio',
};

let tooltip, active, pinned = false, hideTimer;

function hide() {
  clearTimeout(hideTimer);
  active?.removeAttribute('aria-describedby');
  active = null;
  pinned = false;
  if (tooltip) tooltip.hidden = true;
}

function position() {
  if (!active?.isConnected) return hide();
  const rect = active.getBoundingClientRect();
  if (rect.bottom < 0 || rect.top > innerHeight) return hide();
  const width = tooltip.offsetWidth;
  const height = tooltip.offsetHeight;
  const left = Math.max(12, Math.min(innerWidth - width - 12, rect.left));
  const top = rect.bottom + height + 12 <= innerHeight ? rect.bottom + 8 : Math.max(12, rect.top - height - 8);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

function show(button, pin = false) {
  clearTimeout(hideTimer);
  if (active !== button) {
    hide();
    active = button;
    const [title, body] = HINTS[button.dataset.hintKey];
    tooltip.querySelector('strong').textContent = title;
    tooltip.querySelector('p').textContent = body;
    button.setAttribute('aria-describedby', tooltip.id);
  }
  pinned = pinned || pin;
  tooltip.hidden = false;
  position();
}

function scheduleHide() {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (!pinned && document.activeElement !== active && !tooltip.matches(':hover')) hide();
  }, 160);
}

export function enhanceHints(root = document) {
  root.querySelectorAll('[data-hint]:not([data-hint-ready])').forEach(target => {
    const key = target.dataset.hint;
    if (!HINTS[key]) return;
    target.dataset.hintReady = 'true';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'hint-button';
    button.dataset.hintKey = key;
    button.setAttribute('aria-label', `Explain: ${HINTS[key][0]}`);
    button.textContent = '?';
    // Keep buttons outside labels so opening a hint cannot activate a form control.
    if (target.tagName === 'LABEL') {
      const row = document.createElement('div');
      row.className = 'hint-label-row';
      target.before(row);
      row.append(target, button);
    } else target.append(button);
    button.addEventListener('pointerenter', () => show(button));
    button.addEventListener('pointerleave', scheduleHide);
    button.addEventListener('focus', () => show(button));
    button.addEventListener('blur', () => { pinned = false; scheduleHide(); });
    button.addEventListener('click', event => {
      event.preventDefault();
      if (active === button && pinned) hide();
      else show(button, true);
    });
  });
}

export function setupLearningHints() {
  tooltip = document.createElement('div');
  tooltip.id = 'learning-tooltip';
  tooltip.className = 'learning-tooltip';
  tooltip.role = 'tooltip';
  tooltip.hidden = true;
  tooltip.innerHTML = '<strong></strong><p></p><small>Press Esc or tap the ? again to close.</small>';
  document.body.append(tooltip);
  tooltip.addEventListener('pointerenter', () => clearTimeout(hideTimer));
  tooltip.addEventListener('pointerleave', scheduleHide);
  for (const [selector, key] of Object.entries(TARGETS)) {
    document.querySelectorAll(selector).forEach(target => { target.dataset.hint = key; });
  }
  enhanceHints();
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && active) { hide(); event.stopPropagation(); } }, true);
  document.addEventListener('pointerdown', event => {
    if (active && !active.contains(event.target) && !tooltip.contains(event.target)) hide();
  });
  window.addEventListener('resize', () => { if (active) position(); });
  document.addEventListener('scroll', () => { if (active) position(); }, true);
}
