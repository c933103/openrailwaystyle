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
node verification/atlas-591/webgl-placement-20261209/verify.mjs --atomic-prototype --native-fade
node verification/atlas-591/webgl-placement-20261209/verify.mjs --atomic-prototype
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

Native fade still retains the outgoing text at opacity 1 with the first
prototype, in both directions. The second prototype transfers draw-state
ownership at native placement commit for the qualifying typed identity only.
At 600 ms native fade, the unchanged placement-only prototype reports
provider/curated opacities 1/0 forward and 0/1 in reverse; the atomic version
reports 0/1 and 1/0. It also passes the settled controls. This leaves
default fade durations and unrelated symbol states alone. These are live
placement/draw state and rendered feature queries, not a pixel-level audit
of every intervening frame.

Still needed: a current-language paint fence, mixed provider-tile replacement,
simultaneously visible world wraps, pan/zoom transitions and actual painted
pixels, Safari/globe and representative main-app samples. Typed aliases and
production input availability need review; the prototype deliberately works at
the real placement boundary but its recognition seams are evidence, not
production readiness. The fixture does not change station position, independent
markers, provider policies, or the separate density work.

The separate [current-language paint experiment](LANGUAGE.md) now exercises
that boundary in the actual packaged app, including a loop through language
changes and a wrapped camera. It is evidence toward integration, not a
production implementation of the fence.
