# Reference-demand follow-through after #667 (2026-12-24)

Current merged main: 143d3dcd49d998c53ef8ae0b62de452385515513. PR #667
landed with shell 139; its startup fix has not removed the reference reader's
consumer-cancellation defect. The merged reader blob was
b003c80ed4104393b021e4c417e6791fb4e148a5; shared asset helper blob
aa40b00a744704b5bcc0e74c7dd8b2cb43f8576d.
The seven existing draft #663 regression controls (blob
f8ff8dbd4259661ca0ef989250d3c984a13a6508) all fail against that reader.
The smallest reconciliation reuses #667's existing waitForSignal helper at
metadata and admitted-tile awaits, checks retirement before cache/absence
and tile admission, and preserves shared immutable work and decoder deadline.

Node 24.24.0, loopback synthetic reference and failed thematic-provider
fixtures only; no external provider requests. Built 371 layers and
flat-browser.js SHA-256 201fbac818ab58f1fe325c2c51aa1d3d77f897d167fbf4f0ca3528338744e0e7.
The full build succeeded with the identical previously installed secondary
admin lock after an initial dependency-cache error. All 7 controls pass
candidate; 63 focused tests passed including existing reference, startup and
diagnostic tests. An initial archived-source full run had a missing Git
metadata failure, so that run does not establish full suite acceptance.

Mounted Firefox 157 (WebGL disabled) and Chromium 159.0.8154.112 Canvas
fixture using this exact main's built flat-browser.js and asset helper:
- Both stock arms hold successor demand until metadata resolves and admit
  6 obsolete A-only reads. Candidate releases successor before metadata
  resolves and performs zero A-only physical reads until actually returning.
- Requests to settle B: 28 -> 22; decoded bytes 3136 -> 2416 (fixture).
- Upon actual return to A both reach 34 requests and the same decoded bytes;
  the A->C->B trace totals 54 for both. This is demand deferral, not a claim
  of lower final work for an itinerary that visits every region.
- In each engine settled A, B, B-return screenshot hashes and legend IDs
  agree exactly between stock and corrected; B equals B-return. Provider
  failure remains surfaced. Original raw results include all requested keys.

Reconciled harness is derived from #663 and adapts the exact main asset helper
URL and browser choice. Test with the stock reader extracted from this main
and the candidate copied into styles/mainline-reference.mjs; run the existing
Node command with --experimental-vm-modules and the mounted script from
the repository root, explicitly supplying the browser executable.
This archive is evidence, not a new application shell or deployable PR.
The current #663 draft still needs application-branch reconciliation, next
shell ordering, exact final full CI/review and installed/live verification.
#667's own deployment is pending at this measurement; do not conflate.
