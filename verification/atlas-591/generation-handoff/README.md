# Atlas #591: native tile resource lifetime and staged handoff candidate

This is a verification-only branch, not an Atlas patch or a deployment.

The pinned MapLibre vendor file's `loadVectorData()` replaces an existing
tile by calling `unloadVectorData()`. This destroys both the old bucket and
glyph texture before replacement placement is committed. Holding a previous
placement entry, retained feature index, tile key, or JS object reference
does not preserve the resource. Symbol-fade retention for a different tile
does not reverse a reload of this same tile.

The first test extracts the three exact native tile methods from vendor
SHA-256 `bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86`
and observes destruction through fake GPU handles. With a separate staged
tile, the prototype leaves the committed native tile untouched until the
pending generation has a terminal placement result. Superseded worker
outputs get disposed without touching the committed tile. Real native
collision or absent label does not keep stale text or hide other labels
in that tile. World/copy, identity, view revision, epoch, and visibility
must match before publishing.

```sh
node verification/atlas-591/generation-handoff/native-resource.test.mjs
base64 -d verification/atlas-591/receipts/20261213-admission-49180153704.zip.b64 > /tmp/atlas-admission.zip
unzip /tmp/atlas-admission.zip -d /tmp/atlas-admission-replay
node verification/atlas-591/generation-handoff/handoff-contract.test.mjs \
  /tmp/atlas-admission-replay/full-app-guarded-owner-once.json \
  /tmp/atlas-admission-replay/full-app-guarded-refresh.json
```

Six contract tests (including two browser-archive replays) and three native
resource-lifetime tests pass. In the artificial three-withdrawal pressure
sequence, each candidate had seven recorded blank samples. At the last
blank the last earlier sample with the old owner both present in a drawable
bucket and visibly painted was 621.8 ms (owner-once) or 616.7 ms (refresh)
earlier. These are differences between sampled frames in this harness, not
production delay, a measured lifetime requirement, or a proposed timer.

The implementation gate remains full-browser rendering. Integrate staging
at the real source-publication boundary, make placement use the staged
resources while the painter and rendered queries share the committed view,
and swap the complete consistent result. Bound active and staged resource
ownership, validate cleanup at zoom, pan, style/language changes, rapid
superseding writes and failure, and prove the controls for genuine collision
and withdrawal still paint only what the native placement permits. Compare
ordinary and deliberately paced runs, frame costs and resource growth;
Canvas parity and live verification remain separate. Do not treat this
resource test, snapshot analysis, or successful checkout as proof of pixels.
