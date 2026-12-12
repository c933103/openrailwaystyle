# Atlas station density: reconcile with deployed shell, then hold release

Exact source base (deployed #633 merge):
5cb553170cf3d93e9772dd5538682d3e872d26f1.
Apply the compressed patch to that exact base with
`gzip -dc atlas-622.patch.gz | git apply --index`, then check
`git write-tree` against candidate-tree. This is an evidence-only branch,
not a merge or deployment.

The preliminary rebased #622 added a separate required module. A browser
controlled by the shipped worker saved the new HTML and original required list
but did not pin the new module; direct Cache Storage inspection failed even
after the new page loaded. Keep density in the model module already known to
the older worker, and pin WebGL's import to the same graph version. The stock
worker then pins the changed exact bytes before switching HTML, including the
already-required Canvas bundle. No worker schema, dep list, tile-source scope
or retry policy changes.

Build passed. 127 focused unit tests passed, including both new shell upgrade
cases. 152 of 153 rerun separate prior gates passed; one pre-existing osmium
case skipped because the tool is absent. The earlier aggregate attempt ran the
now-superseded separate-module tree and overlapped browsers; not a full
candidate run. Local browser results: synthetic detail both renderers passed;
four real Chromium worker profiles passed exact old/new model/app checks plus
injected failures and retry. Existing production (#633) to candidate is local
loopback, no providers. Browser replay: from a project with Playwright,
`CHROMIUM=/path/to/chromium node station-shell-replay.mjs /path/to/old/styles /path/to/new/styles pwa-graph.json`.

At zoom 7.5 and DPR1 in a deterministic synthetic WebGL view, the exact deployed
build and corrected candidate have identical marker-on and marker-off PNGs.
Four center pixels are due to the actual station layer; peak RGB sum change
38 misses the earlier absolute threshold >42, although the provider station
is loaded and painted. That threshold does not verify presence at the
prescribed 1.75 CSS-px compact size or establish improved legibility. Keep
detail contrast checks unchanged; use a same-view marker-off counterfactual
for medium-source paint. WebGL passed the split check locally. Canvas control
still intermittently captured identical frames after toggling in the same
document; latest failure is mixed density, so that gate is not passed. No
universal color/contrast claim. Full polar check got one south pass before
the headless page crashed; not a pass. No approved branch moved, no hosted
checks, production assets, deployments, or issue closure changed.
