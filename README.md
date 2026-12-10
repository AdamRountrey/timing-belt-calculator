# Timing Belt Calculator

A static HTD 5M belt-drive calculator for robotics and mechanical design. Select the quantity to solve, enter your known dimensions, and inspect the drive in an interactive 3D viewer.

- **Belt length:** calculate pitch length from pulley tooth counts and center distance, then compare nearby whole-tooth belts and their required center distances.
- **Pulley sizes:** search integer driver/driven tooth counts for a belt length and desired center distance. The minimum defaults to 18 teeth and is editable. An optional target ratio helps rank the choices.
- **Center distance:** calculate the shaft spacing for a specified belt and pulley pair.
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

## Deploy to GitHub Pages

1. Add this folder's contents to the root of a GitHub repository, including the hidden `.github` directory.
2. Push the repository's `main` branch to GitHub. If your default branch has another name, change `branches: [main]` in `.github/workflows/pages.yml`.
3. In the repository, open **Settings → Pages** and choose **GitHub Actions** as the source.
4. Open **Actions → Test and deploy to GitHub Pages → Run workflow**. Later pushes to `main` run it automatically.
5. After deployment, use the URL shown by the deployment job or the repository's Pages settings.

The workflow runs the calculation tests before publishing. All asset paths are relative, so both `https://username.github.io/` and `https://username.github.io/repository/` hosting work. There is no backend, account setup, API key, CDN request, or runtime dependency download. Three.js and its MIT license are bundled under `vendor/three/`.

You can also publish `dist/` with any static file host. See the [GitHub Pages custom workflow documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) for repository configuration details.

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

The pulley search reports the center distance each discrete pair actually requires. If no pair exactly matches the requested center distance and ratio, the displayed differences identify the compromise; they are not added stretch or a tension estimate.

Belt options are displayed in order of smallest absolute center-distance offset from the target. Pulley search favors candidates within the center tolerance, then uses a center-dominant score: `4 × |center offset| / max(tolerance, 1 mm) + relative ratio error`. This weights normalized center error four times as heavily as relative ratio error while keeping the desired ratio meaningful. With valid torque and estimate inputs, each center-tolerance group first prefers combinations at or below their estimated force limit, then known over-limit combinations, then combinations without an estimate. Within these groups, utilization (`force / rough limit`) is added to the score, favoring more force headroom. This is applied before shortening the candidate list, including across available belt lengths. A within-tolerance candidate can still outrank an outside-tolerance candidate regardless of force. Blank or invalid load inputs retain the geometry-only ranking, with an explanation for invalid inputs.

The **Recommended** marker identifies the best scored combination while the table stays in center-offset order. Changing torque, shaft, units, RPM, or load margin refreshes the shortlist. An automatic selection follows the new recommendation; an explicit manual selection remains selected if it is still in the shortlist. Mounting distance is preserved during these load edits. Row colors show fit at the target distance: blue for loose, green for pitch match, and amber for tight, using the same belt-path mismatch threshold as the relative-tightness indicator. Changing the separate mounting-distance input does not change the table's target reference. Center-distance solve mode has no target, so its rows remain neutral.

Relative fit is the selected belt's nominal length minus the calculated pitch-path length at the mounting distance. A positive value means excess belt length; a negative value means the belt is shorter than that path. The **matched** label uses a ±0.1 mm display threshold only. It is not an acceptable assembly tolerance or a belt-tension recommendation, and the app does not convert this mismatch into force or stress.

Use expected peak shaft torque for load screening, not only an average operating value. Torque is an optional nonnegative magnitude at the selected pulley shaft, after any gearbox. Leave it blank to omit load results; zero is a valid input. Tangential belt force is `F = torque / pitch radius`, with radius in meters and torque in N·m. It equals the tight-side minus slack-side tension, not either span's total tension or the shaft/bearing load. The other shaft's ideal torque is `F × its pitch radius`; transmission losses are excluded. Torque edits preserve the mounting distance and any manual selection still in the shortlist; automatic selections follow the current recommendation. Torque settings and results are included in setup links and CSV exports.

The torque number is the primary control, with compact radio groups for driver/driven location and **N·m** or **ft·lbf** units. Conversion uses `1 ft·lbf = 0.3048 × 0.45359237 × 9.80665 N·m ≈ 1.3558179483314 N·m`. Internal force calculations use N·m; the driver/driven torque readouts use the selected unit. Switching units converts valid entered torque without changing its physical load. Blank and zero inputs stay distinct. Setup links preserve the unit and shaft, and CSV includes entered torque with its unit plus normalized N·m. Existing links without a unit retain N·m.

The engagement check uses `small pulley teeth × wrap angle / 360°` at the selected option's ideal center, rounded down to whole engaged teeth. [Gates' design guidance](https://www.gates.com/content/dam/documents-library/catalogs/light-power-and-precision-manual.pdf#page=106) assumes at least six fully engaged teeth for its ratings; factors of 0.8, 0.6, and 0.4 apply for five, four, and three teeth, respectively, while two or fewer call for redesign. These factors require an applicable manufacturer rating. HTD 5M pitch and 15 mm width alone do not establish a universal allowable force: belt construction, speed, pulley size, installed tension, alignment, and shock loads matter. Meeting the engagement baseline is not a capacity approval. The [Tsubaki transmission-force reference](https://en.tt-net.tsubakimoto.co.jp/tecs/engd/tbl/engd_tbl_sen_kou.asp?lang=cn) documents the torque-to-force relationship.

The rough force limit uses the [Gates PowerGrip HTD 5M reference table](https://www.gates.com/content/dam/documents-library/catalogs/light-power-and-precision-manual.pdf#page=45), printed page 43. The reductions are conservative relative to this Gates reference, not a verified rating for every belt with an HTD profile. It assumes a healthy conventional rubber timing belt, correct pretension/alignment, and rigid supports. The maximum small-pulley speed defaults to **1,000 RPM**, and the load margin defaults to **2** (adjustable from 2 to 10). The five included reference rows are 1,000, 3,000, 5,000, 8,000, and 10,000 RPM; the next included row at or above the entered speed is used. These are a conservative subset of the source table’s speed rows. Intermediate pulley tooth counts use the lower of the two neighboring sizes' tangential-force values. The calculation is:

```text
rough limit (N) = reference torque / reference pitch radius in meters
                 × 1.89 width factor × 0.80 length factor
                 × engagement factor / load margin
utilization = transmitted tangential force / rough limit
```

The 0.80 length factor is deliberately retained for all belts at least 350 mm long, even when the source allows a higher factor. There is no extrapolation for shorter belts or missing pulley/speed combinations: the smaller pulley must be 14–72T through 5,000 RPM, 14–48T through 8,000 RPM, or 14–36T through 10,000 RPM. Less than 60° wrap or two or fewer full teeth also produce **no estimate**, including at zero load. Engagement beyond six teeth earns no additional credit. Color boundaries are UI screening choices, not manufacturer safety classifications. The model does not predict tooth-jump onset or service life, and the source flags reduced service life for some size/speed combinations. CSV exports include the assumptions, estimate, and utilization.

The available-belts list is your own inventory or selection list. Enabling it limits the calculator's belt choices in every mode, including searches across several belt lengths for suitable pulley pairs. Enter nominal pitch lengths in millimeters, using whole-tooth multiples of 5 mm; listing a length does not verify supplier availability.

The 3D view is a schematic. Tooth profiles, flanges, hubs, bores, and belt construction are illustrative rather than manufacturing geometry. The force estimate is a screening aid; the solver does not verify actual belt capacity or model belt elasticity, pretension, tolerances, bearing forces, or tooth skipping. Allow appropriate tension adjustment and check the chosen manufacturer's drive-design guidance.

The [Tsubaki formula reference](https://en.tt-net.tsubakimoto.co.jp/tecs/engd/tbl/engd_tbl_sen_kou.asp?lang=cn) verifies pitch diameter and torque-to-force conversion. Its belt-length and center formulas are approximations; this app instead uses the exact tangent-and-arc geometry also given in [Gates’ geometry appendix](https://www.gates.com/content/dam/documents-library/catalogs/light-power-and-precision-manual.pdf#page=105). [NIST’s conversion table](https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b8) lists pound-force foot to newton meter.

## Learning aids

Use the **?** buttons beside variables and results for short explanations of the calculation and its design implications. Hints support hover, keyboard focus, and touch; Escape dismisses them. **Explore the math** below the viewer switches between pitch geometry, small-pulley engagement, and torque/force diagrams. Top view gives a flat diagram; overlays also work in 3D. Ordinary dimensions return when the overlay is turned off. Arrow lengths and animation speed are illustrative. The diagrams use the selected option’s ideal center, not the separate mounting-fit center.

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
