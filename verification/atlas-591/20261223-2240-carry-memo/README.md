# #635 current base carry restoration and equal-output performance pilot

Main `ec09d875bf0d48372006f8adefe6b97dd82aaec8` (#666 merged)
and existing draft #635 `2ce86c4da568b7826a66336d07b0902bd07bea60`.
The direct core patch (5 files) from that existing PR applies with zero fuzz
to exact main. Verified base Git blobs for flat-frame, flat-mount, flat-labels,
world.style.json respectively f1947533b63e37f335cc98fe48303e76fa7a5e98,
d76679f47087be7591b600ccba345cd888466713,
330f16948856bbf245571aacb815074833b3c4b4,
838cb3354a7743ee3bc34ca8ab5c0aa3a8595dc9.
Production build script rebuilt Flat bundle, then failed on absent unrelated
admin-backend package-lock in this sparse checkout. No full-build/CI claim.
Current base native Firefox fails exact dense regression (0 instead of 2
retained markers, normal drag). Core port passes dense and sparse (replacement,
empty, failed, pan and return) in Firefox 157.0. The 450ms delayed native
Firefox zoom fixture from previous #666 evidence has zero blank samples
after the first useful frame: at z11.99 and z10.2 pending names remain on screen.
All 12 fixture provider requests remain. This is the existing #635 correction,
not a second independent solution. Remaining cross-tile empty-first vs genuine
deletion and serving-track association are not resolved.

The prior #635 performance hold was based on equal-output attribution of
repeated label candidate work. This pilot (not shipped) stores only provider
station point expression resolution in a per-compiled-label WeakMap keyed
by immutable decoded feature, exact camera/filter zoom and canonical tile
coordinates. Nonempty feature state or other globals bypass; screen placement,
glyph/font choice, measurements and collision are always recomputed. One
entry per feature per compiled layer; observed memory cost below.
24 targeted tests and 24,276 exact vs pilot resolver comparisons across
21 provider layers, four names, exact zoom/filter zoom/canonical/feature state
and refreshed objects; 3,264 nonnull, all same. Native Firefox dense and
sparse test also passes with memo pilot.

Exact carry bundle SHA-256
181954dcd19eaacb8a6f969166001dc3731fb6cb6401735a0d939cb95bf86334;
pilot 1723a327e38499b871b5b8f89f996e7a2c6583546e37f217a61c6834b979da93.
Same actual full map mobile Chromium 143.0.7499.4, 480x824 and 4x CPU throttle;
synthetic 768 background stations and 2 target stations, controlled pending
replacement replies. A/B then B/A. Raw 36 pending paint callbacks per arm.
All four exact ordered paint position sets in pre/pending/post (10/10 in
each phase), settled pixel/data URL digest
71aec5ee716833dfb2d0862ac18fcefed7cf28098e741f6ed62fdd3c67431990,
both target names and 13 background labels were identical.

| Context | pending median ms | pending p95 ms | pending RAF p95 ms | post-GC used heap bytes |
|---|---:|---:|---:|---:|
| A carry exact | 71.4 | 95.7 | 100.0 | 23020960 |
| B memo | 56.6 | 80.7 | 83.3 | 24008684 |
| C memo | 49.9 | 79.8 | 66.7 | 24012076 |
| D carry exact | 67.1 | 91.2 | 83.4 | 22996292 |

Pending tail improvement repeats in opposite order (15.7%, 12.5%);
median -20.7%, -25.6%; used heap +0.99/1.02 MB. Post-settle tails
99.9→96.2 and 147.5→116 ms; not a general device claim.
No public providers, no benchmark against real users. Validate new source
generation/token behavior, more font/zoom/state controls and actual full
workflows on rebase; keep #635 draft until review and required CI. The new
memo source is a bounded pilot with measured benefit, not a deployment.

Reproduce: apply core.patch to exact main, apply memo-pilot.patch only on
copy, rebuild flat-browser.js with original esbuild build-browser entry,
place matched.mjs under scripts/ and run as previously captured with
ATLAS_PROFILE_FORM=mobile ATLAS_PROFILE_REPS=1 ATLAS_PROFILE_BUNDLE=path
and pinned Chromium executable. Existing PR fixture
scripts/check-flat-station-continuity-browser.mjs tests fail on merged base,
pass on core and pilot; no altered assertions. Differential compares same
before source copied as styles/flat-labels-exact-local.mjs.
