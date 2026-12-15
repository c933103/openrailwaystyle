# Atlas #588: independent Chromium replay of Canvas label admission

Scope: unchanged exact draft 2ce86c4da568b7826a66336d07b0902bd07bea60 and
the off-branch font-lifecycle-preserving experiment. Read the prior exact
evidence at 63594efbbfe229b3405bc42a00cc612fb2562735 under
verification/atlas-588/20261215-label-admission for the patch, guard invariant,
font-callback failure in the initial prototype, and deterministic tests.
This rerun switches browser, not production code. Both evaluated bundles
must match the mandatory digests in summarize.py.

Official executable: Chrome for Testing headless shell 156.0.8078.4,
Playwright browser revision 1248 from the fixture dependency, Linux x64.
Install from
https://storage.googleapis.com/chrome-for-testing-public/156.0.8078.4/linux64/chrome-headless-shell-linux64.zip
ZIP SHA-256 c3e50596aef52c58f8fda3c6b3411c33d34c88b177b3ed1c2243359fd3b8ba20;
executed shell SHA-256 4fa61f0ba0b4f89b7bec242c32ca16d3bccf69dbfef0651924a9ba8fede5f9d6.
The browser archive is reproducible and is not part of this evidence.

Restore pinned repository/dependencies, put phase-0440-engine.mjs beside the
pinned repo's scripts/browser.mjs, and run from repository root with
ATLAS_ENGINE=chromium, ATLAS_EXECUTABLE pointing at the above executable,
ATLAS_PROFILE_BUNDLE pointing at each built variant, ATLAS_PROFILE_FORM=desktop
or mobile, ATLAS_DENSITY=768 or 192, ATLAS_MIX=1, ATLAS_LEAN=0 and
ATLAS_NATIVE=1 only for measurement-call arms. For lower-overhead arms
ATLAS_NATIVE=0; the per-draw capture and fillText wrappers are still active,
and mobile means 480x824 CSS at 4x DevTools CPU throttle, not a physical phone.
All upstream requests in the fixture are intercepted. No live providers,
existing #635 edits, deployment, real Android, or WebGL conclusions.
