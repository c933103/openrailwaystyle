# Atlas #591: native WebGL station placement prototype

Evidence only. Nothing here is imported by production. From exact main 13fb486
or this evidence branch, run the locked build and install packaged Chromium.
The play fixture never requests provider data.

```sh
npm ci --ignore-scripts
npm run build
npx playwright install chromium
node verification/atlas-591/webgl-placement-20261209/verify.mjs --evidence
node verification/atlas-591/webgl-placement-20261209/verify.mjs --prototype
node verification/atlas-591/webgl-placement-20261209/verify.mjs --prototype --native-fade
```

Without arguments the old runtime fails the single-label assertion; the
evidence switch records the failing behavior without treating it as a pass.
The prototype patches two exact native seams in-memory, with a digest check
on the pinned packaged runtime. It records typed station claims only after
visible curated text has passed native placement, and consumes matching claims
before provider text enters the collision grid. One committed placement uses
its own claims. The matcher also requires the recorded language and world copy.

In the controlled no-fade fixture, old code draws the physical station twice
and hides the lower-priority independent label. The prototype places it once
and releases its old collision slot. Pending, blocked and offscreen curated
data leave provider text. Same-name distinct nodes and a way sharing a numeric
ID stay separate. Removing the curated name restores the provider label. The
independent world point remains throughout. A stale-language curated entry
does not claim the provider label; stale curated text itself still needs the
active-language style/data fence.

This is **not complete with production animation**. With nonzero native fade,
a newly suppressed provider's placement is false but its previous drawn opacity
is still 1 at the handoff. Native fade can overlap even if placement ownership
was correctly decided. Next develop one per-identity transfer of draw ownership
at commit (with reversals), rather than shortening all symbol fades. Also still
needed: same-view wrapped-copy controls, current-language integration, pan/zoom,
map/globe and Safari validation and representative main-app samples. The fixture
does not change station position, independent markers, provider policies, or
the separate density work.
