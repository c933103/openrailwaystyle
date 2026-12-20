# Atlas #588: WebKit peer and worker-route classification control

20 December 2026 UTC. Node 24.24.0, Playwright 1.64.1, WebKit 27.2 headless. Loopback only: no real tile requests, MapLibre or paint sample.

The fixture imports the actual runner witness and blank-peer probe from diagnostic PR #619 at d14de806f00cef15f4d970020df1dbfdc8708af7. At this evidence commit the three observed source files are unmodified. To reproduce, place exact-619.mjs next to the repository's scripts/mainline-runner-witness.mjs (or copy that source and its relative imports next to the fixture), use Playwright 1.64.1, and set WEBKIT to the installed pw_run.sh before running node exact-619.mjs. Do not copy this fixture into a production asset path. The expected outcome is that all four vectors assert and every worker ultimately sends a message.

- A hold in the Blob route handler by itself leaves the target page and blank peer responsive; only the route ledger has a pending record.
- A 1000 ms target-page busy loop by itself causes the Node-side 450 ms target probe to time out after the page confirms loop entry, with no pending route and with the blank peer and loopback server still responsive.
- The combined fault shows both a pending route and target timeout; this does not establish which preceded the other in a real stall.
- The peer is prepared in a separate browser context through the exact candidate code; the control explicitly invokes it in all four cases; the real PR invokes it only after an acceptance failure. A team-side accepted browser job must still reproduce Paris WebKit and collect the same evidence. No changed deadline, production code, Canvas behavior, or visual pass is claimed by this fixture.
