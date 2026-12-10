# Timing Belt Calculator

## [Open the live calculator →](https://adamrountrey.github.io/timing-belt-calculator/)

A static HTD 5M belt-drive calculator for robotics and mechanical design. Select the quantity to solve, enter your known dimensions, and inspect the drive in an interactive 3D viewer.

- **Belt length:** calculate pitch length from pulley tooth counts and center distance, then compare nearby whole-tooth belts and their required center distances.
- **Pulley sizes:** search integer driver/driven tooth counts for a belt length and desired center distance. The minimum defaults to 18 teeth and is editable. An optional desired ratio ranks choices within an allowed ratio error, which defaults to 10%.
- **Result priorities:** Balanced combines the available fit and load criteria. Spacing finds the closest fit to a target, Ratio prioritizes a desired ratio when searching pulley sizes, and Force prioritizes estimated load utilization. Each order ranks the full feasible set before choosing the shortlist.
- **Center distance:** calculate the shaft spacing for a specified belt and pulley pair. Optionally compare the results with a target center and tolerance.
- **Available belts:** enter belt lengths separated by commas or newlines, then enable the available-belts filter to constrain all three solve modes to that list. Pulley search can compare the listed belt lengths as well as pulley tooth counts.
- **Relative fit:** compare the selected belt with the pitch path at a mounting distance to see geometric slack or shortage.
- **Torque and force:** enter torque at the driver or driven shaft in N·m or ft·lbf (foot-pounds) to calculate tangential belt force in newtons, ideal torque at the other shaft, and estimated tooth engagement. Switching units converts the current value. Each candidate shows its force for the entered torque.
- **Rough force limit:** compare force with a conservative reference estimate, reduced for limited tooth engagement. Green means below 70%, amber 70–100%, red over 100%, and gray means no estimate. Assumptions default to a 1,000 RPM speed ceiling on the smaller pulley and a 2× load margin; both are editable and saved in setup links.
- **Share and export:** copy a link that preserves the selected setup, or export the calculated specifications as CSV.

All belts use **5 mm pitch and 15 mm width**. Lengths and center distances are in millimeters. A ratio of **2:1** means the driven pulley has twice as many teeth as the driver: ideal output speed is half the input speed.

The options table appears directly beneath the 3D preview. Expand **Selected drive details** below the table for the selected belt dimensions, torque calculations, force-limit assumptions, and mounting tightness. Force-utilization badges remain visible in the table while details are collapsed.

## Run locally

Install [Node.js](https://nodejs.org/) 22 or newer, then run these commands from this folder:

```sh
node serve.mjs
```

Open the printed local address, normally <http://127.0.0.1:4173>. No package installation is needed. Set the `PORT` environment variable to use a different port. Use an HTTP server instead of opening `index.html` directly, because the app uses JavaScript modules.

```sh
node --test
node build.mjs
node serve.mjs --dist
```

The build produces `dist/`, containing just the deployable static app. Equivalent npm commands are `npm run dev`, `npm test`, `npm run build`, and `npm run preview`.

## Calculation model

The app models two coplanar pulleys and an open, uncrossed belt. It calculates at the belt's **pitch line**, not the pulley outside diameter. For tooth count `N` and pitch `p = 5 mm`:

```text
pitch diameter = N × p / π
pitch radius   = N × p / (2π)
```

For pitch radii `r₁` and `r₂`, center distance `C`, and `d = |r₂ − r₁|`, the exact circular pitch-path length is:

```text
L = 2√(C² − d²) + π(r₁ + r₂) + 2d asin(d/C)
```

Center distance is solved numerically against this same equation. Equal pulleys simplify to `L = 2C + Np`. Every accepted layout requires at least **4 mm between the pitch circles**: `minimum center = (driver pitch diameter + driven pitch diameter) / 2 + 4 mm`. This fixed flange allowance applies to all solve modes, available-belt filtering, nearby lengths, pulley searches, and the mounting-fit check. It covers the viewer's illustrative 1.4 mm radial flange overhang on each pulley plus about 1.2 mm of flange-to-flange space. It is a practical default, not a measurement of your hardware. Larger flanges, hubs, and surrounding structure still need a clearance check. The pitch-line length equation itself is unchanged; the allowance only limits acceptable center distances.

An HTD 5M belt has a whole number of teeth, so its nominal pitch length must be a multiple of 5 mm. **A mathematically possible length is not a claim that a supplier stocks it.** Check availability for the exact HTD 5M, 15 mm wide belt and pulley sizes you choose. The nearby belt suggestions expose how whole-tooth lengths change the required shaft spacing.

Every option reports its required ideal center distance. Belt-length and pulley-size modes use a target; center-distance mode can optionally **compare with a target**, with comparison off by default, including for older setup links. When a target applies, **center tolerance is a hard filter in every result order:** only ideal centers within target ± tolerance are included. Endpoints are inclusive, allowing only tiny floating-point roundoff. Filtering happens before ranking and shortlist limits, including across available belts. Generated belt suggestions consider every whole-tooth length in the tolerance window, up to the app's 50,000 mm belt limit. If no option fits, the app reports no matches. Without target comparison, center-distance mode simply solves each feasible belt's spacing. Offsets are layout adjustments, not belt stretch or tension estimates.

In pulley-size mode, **Allowed ratio error (%)** limits `|actual ratio − desired ratio| / desired ratio × 100`. The default 10% permits 1.8:1 through 2.2:1 for a desired 2:1 ratio. Enter **0** to require the exact ratio, or leave the field blank for no hard ratio limit. Without a desired ratio, the error field is disabled and ignored; fixed-pulley modes ignore both desired-ratio fields. Every pulley-search order applies ratio error, center tolerance, and clearance limits before scoring or shortlisting. If none qualify, there is no fallback to out-of-range ratios. The 10% default is an app choice, not manufacturer guidance.

All modes default to **Balanced** order. With valid load inputs, its screening groups are: **within the rough estimate**, **unassessed because the reference does not cover the pulley/speed or belt length**, **known over the estimate**, then **explicit screening concerns** (two or fewer full teeth engaged, or less than 60° wrap). An unassessed option can be an excellent geometric fit, but its capacity is unknown and needs manufacturer verification. Its limit and utilization remain unavailable; a gray **No estimate** badge does not mean safe or better capacity.

Within each group, Balanced retains `4 × |center offset| / target center + |actual ratio − target ratio| / target ratio + 0.1 × force utilization`, omitting unavailable terms. A 1% center error contributes four times as much as a 1% ratio error. Unassessed options are scored on geometry alone; equally good fits use lower known transmitted belt force before pulley tooth count to break ties. This does not invent a force limit or extend the reference table. The score ranks only options that already meet the active ratio, center, and clearance limits. Without a target, Balanced can use screening groups and utilization alone. With fixed pulleys and neither a target nor usable load estimates, there is no capacity ranking. Engagement or wrap concerns follow other unverified options, with belt length ordering within each group. Badges remain neutral, without a recommendation or fit claim.

**Spacing** always minimizes `|ideal center − target center|` and is disabled without a target. **Ratio** minimizes relative error from the desired ratio; it requires a target ratio and variable pulley sizes, so it is always disabled with fixed pulleys. These priorities keep spacing or ratio as their primary criterion. Explicit **Force** order uses known utilization first, lowest first, with unknown estimates last; it requires valid torque and estimate assumptions. Force breaks utilization ties with lower calculated force; remaining ties use Balanced order. Belt-length and pulley-size searches rank the full feasible set before limiting it to 30. Center-distance mode shows all feasible supplied belts (up to 100), so unranked options are not discarded just because they appear later in belt-length order. An explicit priority can trade off ratio accuracy or force headroom within the active ratio, center, and clearance limits. Over-estimate warnings remain visible; load utilization is not a hard exclusion. With fixed pulleys, force is constant across belts, but engagement and estimate support can differ.

Badges describe the ranking rather than guarantee a suitable design: a first Balanced result above the rough limit is labeled **Top ranked · over estimate**, an unassessed fit is **Best fit · capacity unverified**, and an engagement or wrap concern is **Review engagement**. The force badge for an unknown limit remains gray **No estimate**. Missing reference coverage or lower required force does not verify capacity. Changing priority or load inputs refreshes the shortlist. Automatic selection follows the first result; a manual selection remains if it is still shortlisted. The target stays fixed across mode changes, row selections, and mounting-distance edits. When a target applies, rows show the center offset and fit colors at that target: blue for loose, green for pitch match, and amber for tight. Without a target, rows remain neutral. The separate mounting-distance control changes only the relative-fit check; it does not retarget the recommendations. Setup links preserve the selected priority and target-comparison setting.

Relative fit is the selected belt's nominal length minus the calculated pitch-path length at the mounting distance. A positive value means excess belt length; a negative value means the belt is shorter than that path. The **matched** label uses a ±0.1 mm display threshold only. It is not an acceptable assembly tolerance or a belt-tension recommendation, and the app does not convert this mismatch into force or stress.

Use expected peak shaft torque for load screening, not only an average operating value. Torque is an optional nonnegative magnitude at the selected pulley shaft, after any gearbox. Leave it blank to omit load results; zero is a valid input. Tangential belt force is `F = torque / pitch radius`, with radius in meters and torque in N·m. It equals the tight-side minus slack-side tension, not either span's total tension or the shaft/bearing load. The other shaft's ideal torque is `F × its pitch radius`; transmission losses are excluded. Torque edits preserve the mounting distance and any manual selection still in the shortlist; automatic selections follow the current recommendation. Torque settings and results are included in setup links and CSV exports.

Enter torque at whichever shaft is known. Both pulleys transmit the same net belt force, but their torques differ: 2 N·m at a 24T pulley corresponds to 4 N·m at a 48T pulley in the ideal model. At fixed driver torque, increasing only the driven pulley's tooth count does not reduce belt force; increasing the driver radius does. The force-limit check follows the manufacturer reference using the smaller, faster pulley's tooth count, speed, and engagement, even when torque is entered at the larger shaft. It estimates belt-drive capacity, not independent strength ratings for each pulley's teeth, hub, or shaft. The force-estimate details identify which pulley was checked.

The torque number is the primary control, with compact radio groups for driver/driven location and **N·m** or **ft·lbf** units. Conversion uses `1 ft·lbf = 0.3048 × 0.45359237 × 9.80665 N·m ≈ 1.3558179483314 N·m`. Internal force calculations use N·m; the driver/driven torque readouts use the selected unit. Switching units converts valid entered torque without changing its physical load. Blank and zero inputs stay distinct. Setup links preserve the unit and shaft, and CSV includes entered torque with its unit plus normalized N·m. Existing links without a unit retain N·m.

The engagement check uses `small pulley teeth × wrap angle / 360°` at the selected option's ideal center, rounded down to whole engaged teeth. [Gates' design guidance](https://www.gates.com/content/dam/documents-library/catalogs/light-power-and-precision-manual.pdf#page=106) assumes at least six fully engaged teeth for its ratings; factors of 0.8, 0.6, and 0.4 apply for five, four, and three teeth, respectively, while two or fewer call for redesign. These factors require an applicable manufacturer rating. HTD 5M pitch and 15 mm width alone do not establish a universal allowable force: belt construction, speed, pulley size, installed tension, alignment, and shock loads matter. Meeting the engagement baseline is not a capacity approval. The [Tsubaki transmission-force reference](https://en.tt-net.tsubakimoto.co.jp/tecs/engd/tbl/engd_tbl_sen_kou.asp?lang=cn) documents the torque-to-force relationship.

The rough force limit uses the [Gates PowerGrip HTD 5M reference table](https://www.gates.com/content/dam/documents-library/catalogs/light-power-and-precision-manual.pdf#page=45), printed page 43. The reductions are conservative relative to this Gates reference, not a verified rating for every belt with an HTD profile. It assumes a healthy conventional rubber timing belt, correct pretension/alignment, and rigid supports. The maximum small-pulley speed defaults to **1,000 RPM**, and the load margin defaults to **2** (adjustable from 2 to 10). The five included reference rows are 1,000, 3,000, 5,000, 8,000, and 10,000 RPM; the next included row at or above the entered speed is used. These are a conservative subset of the source table’s speed rows. Intermediate pulley tooth counts use the lower of the two neighboring sizes' tangential-force values. The calculation is:

```text
rough limit (N) = reference torque / reference pitch radius in meters
                 × 1.89 width factor × 0.80 length factor
                 × engagement factor / load margin
utilization = transmitted tangential force / rough limit
```

The 0.80 length factor is deliberately retained for all belts at least 350 mm long, even when the source allows a higher factor. There is no extrapolation for shorter belts or missing pulley/speed combinations: the smaller pulley must be 14–72T through 5,000 RPM, 14–48T through 8,000 RPM, or 14–36T through 10,000 RPM. These coverage gaps are unassessed, not known overloads. Less than 60° wrap or two or fewer full teeth also produce **no estimate**, including at zero load, but are explicit screening concerns ranked after known overloads in Balanced order. Engagement beyond six teeth earns no additional credit. Color boundaries are UI screening choices, not manufacturer safety classifications. The model does not predict tooth-jump onset or service life, and the source flags reduced service life for some size/speed combinations. CSV exports include the assumptions, estimate, and utilization.

The available-belts list is your own inventory or selection list. Enabling it limits the calculator's belt choices in every mode, including searches across several belt lengths for suitable pulley pairs. Enter nominal pitch lengths in millimeters, using whole-tooth multiples of 5 mm; listing a length does not verify supplier availability.

The 3D view is a schematic. Tooth profiles, flanges, hubs, bores, and belt construction are illustrative rather than manufacturing geometry. The force estimate is a screening aid; the solver does not verify actual belt capacity or model belt elasticity, pretension, tolerances, bearing forces, or tooth skipping. Allow appropriate tension adjustment and check the chosen manufacturer's drive-design guidance.

The [Tsubaki formula reference](https://en.tt-net.tsubakimoto.co.jp/tecs/engd/tbl/engd_tbl_sen_kou.asp?lang=cn) verifies pitch diameter and torque-to-force conversion. Its belt-length and center formulas are approximations; this app instead uses the exact tangent-and-arc geometry also given in [Gates’ geometry appendix](https://www.gates.com/content/dam/documents-library/catalogs/light-power-and-precision-manual.pdf#page=105). [NIST’s conversion table](https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b8) lists pound-force foot to newton meter.

## Learning aids

Use the **?** buttons beside variables and results for short explanations of the calculation and its design implications. Hints support hover, keyboard focus, and touch; Escape dismisses them. **Explore the math** below the viewer switches between pitch geometry, small-pulley engagement, torque/force, and **Speed & torque** diagrams. The speed overlay labels both axles: driver speed is 1× input, driven speed is `driver teeth / driven teeth` times input, and ideal driven torque is `driven teeth / driver teeth` times input torque. When torque is entered, both axle torques appear in the chosen N·m or ft·lbf units; otherwise relative torque multipliers are shown. Rotation cues show that both shafts turn in the same direction. Top view gives a flat diagram; overlays also work in 3D. Ordinary dimensions return when the overlay is turned off. Arrow lengths and animation speed are illustrative, not RPM readouts. The diagrams use the selected option’s ideal center, not the separate mounting-fit center.

**How it works** includes the exact formula, a worked 24T/48T example, and primary-source links with PDF and printed page numbers. It distinguishes exact calculations from app choices such as clearance, color thresholds, ranking weights, and the conservative force assumptions.

## Implementation

The app uses browser ES modules and bundled Three.js. Calculations are JavaScript, with the integer pulley search running in a module Web Worker to keep the interface responsive. WASM would add download and build complexity without a useful performance benefit here. Node is only used for local serving, tests, and packaging. GitHub Pages serves the resulting HTML, CSS, and JavaScript directly.

- `src/solver.js`: pure geometry, torque-to-force calculations, and discrete searches.
- `src/force-limit.js`: conservative reference force estimates and utilization categories.
- `src/torque-units.js`: torque units and conversion to the solver's N·m convention.
- `src/search-worker.js`: pulley searches outside the main UI thread.
- `src/viewer.js`: 3D geometry, camera controls, and animation.
- `src/app.js`: input state and calculator interface.
- `src/learning.js`: accessible hover, focus, and touch explanations.
- `tests/solver.test.js`: mathematical and invalid-input checks.
- `tests/force-limit.test.js`: reference calculations, engagement, support boundaries, and color thresholds.
- `build.mjs`: dependency-free static packaging.
- `serve.mjs`: local HTTP preview.

This is an independent project, not an official FIRST product.

## No warranty and limitation of liability

This calculator and its results are provided “as is” for educational and preliminary design use. To the maximum extent permitted by applicable law, the authors and contributors disclaim all warranties, express or implied, including warranties of accuracy, reliability, merchantability, fitness for a particular purpose, and noninfringement. Use is at your own risk. You are responsible for independently verifying calculations, component ratings, manufacturer instructions, and the safety of any design before building or operating a mechanism based on the results. To the maximum extent permitted by applicable law, the authors and contributors are not liable for any claims, losses, injuries, property damage, or other damages arising from use of, or inability to use, this calculator or reliance on its results. Nothing in this notice excludes liability or rights that cannot legally be excluded.
