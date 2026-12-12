# Exact Atlas shell generations: upgrade and rollback

Chromium headless 156.0.8078.4, loopback only, staged Canvas entry.
Build the stock assets from these Git revisions with their locked dependencies:

- Shell 130: `7d7b5fd50b0d53a0a9a7c6960329fda61084a077`.
- Shell 131: `21d8d90c81a824c79247cf891499bf95eff6bf18`.

Run `CHROMIUM_EXECUTABLE=/path/to/chromium node migration-probe.mjs /built/130/styles /built/131/styles results.json`
with Playwright installed. The probe uses actual app HTML, compiled Canvas bundle and
both unmodified historical service worker scripts. It changes which tree the origin
serves, then calls normal registration update and waits for both controller change
and completed activation. Controller change alone is too early to inspect cleanup.

The worker deleted the old numeric cache on both transitions. It also removed an
unrelated staging sentinel using the reserved `atlas-shell-` prefix in both
directions; a second sentinel in a distinct namespace survived. An already-open
tab on the previous generation loaded its original byte-matched, responding
track worker offline after each migration (130 → 131 and 131 → 130). After
rollback, a fresh offline tab loaded the exact 130 HTML token and Canvas bundle,
and its worker responded.

Design consequence for the candidate: isolate uncommitted staging cache names.
Do not make that namespace the only home of a committed generation: preserve the
existing numeric-cache lookup, root document alias and the previous version's
pinned lazy assets across rollback. Test this bridge with the actual optimized
worker before adopting it. This control does not test an optimized worker,
cross-version coordination, quota/eviction, physical map paint, or Safari.
No Wasm, production change, public tile traffic or timing claim.
