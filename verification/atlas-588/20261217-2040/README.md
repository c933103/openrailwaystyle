# Atlas #588: bound Canvas cache protection across staggered tile arrivals

Evidence only, December 17, 20:40 UTC slot. The exact main checked was `0689d079c27b7d13c1b61e8f09c55327e0f439f9`; its deploy job 49710743947 passed. The isolated replay uses the same 44 archived tile payloads as the [19:40 test](../20261217-1940/resident-first.md), Node 24.24.0 and the same 65,536 modeled content-unit cap.

The previous transition-only control uses a change anywhere in its ready tile set to repeat resident priority. With two still-needed line layers, a new 17-point layer, and unrelated arrivals every pass, that rule forced all 17 points to decode again on seven consecutive frames, including the first draw after the lines were retired. The probe ranks the normally admitted chunks and tentatively protects currently demanded decoded chunks when new eligible work arrives. It permits no second consecutive deferral of a chunk that the normal ranking still selects. Selection remains source-neutral and uses the same unit budget. This does not promise admission for every visible chunk when the view exceeds capacity.

The pressure probe reproduced the same effect with forward and reversed traversal: the new layer decoded on three frames instead of seven and then stopped decoding while both old line layers remained visible. Substituting the transition-only policy in the new assertion fails with 17 instead of 0. The original unprotected ranking admits the new points one frame sooner, at the cost of dropping four old features one frame sooner too.

## Matched decoding counts

All 22,048 ordered output checks across four runs matched their exact stock references (including baseline observations); stale retirement, replaced bytes at the same logical tile key, and budget assertions also passed. Counts below sum decoded rail and station features, rail-first / stations-first, with offscreen tile retirement.

| Scene | Stock | Score with bounded cold slack | Unconditional resident preference | Bounded protection |
|---|---:|---:|---:|---:|
| Steady z13.1 | 40,518 / 40,518 | 36,696 / 36,644 | 33,810 / 32,874 | 36,634 / 36,558 |
| Steady z12.95 | 120,920 / 120,920 | 95,328 / 95,176 | 91,904 / 89,720 | 95,256 / 95,048 |
| First east pan and exact return | 6,908 / 6,908 | 7,711 / 7,654 | 6,466 / 6,486 | 6,466 / 6,486 |
| Staggered detail availability | 3,948 / 3,948 | 3,948 / 3,948 | 3,948 / 3,948 | 3,948 / 3,948 |
| 12 rapid reversals | 15,257 / 15,257 | 15,036 / 15,062 | 15,036 / 15,062 | 15,036 / 15,062 |
| Fractional zoom/detail | 4,942 / 4,942 | 5,300 / 5,248 | 4,770 / 4,746 | 4,770 / 4,746 |

Keeping tiles instead of retiring them preserved the direction of the improvements against stock; the bounded probe decoded 289 more features on the first east pan/return than unconditional protection in each draw order. Bounded protection also gives up part of unconditional protection's steady savings. There is no timing or memory benefit demonstrated here, and planning scans and sorts can themselves cost time. Stage this only as a candidate for matched mounted testing (Canvas pixels/inspection, callback and frame time, heap, browser/provider cancellation, WebGL guard). The local Chromium launcher points at a missing executable; these are Node replay results only. No runtime, main or deployment change.

## Reproduce

Rebuild the 19:40 probe as linked above, apply `patch -p1 < bounded.diff`, and place the scripts here next to the rebuilt probe. Input gzip SHA-256: `4364792a04cb04415a103a4103414f47283a220182a78d7ffd3558787aa57c3f`.

```sh
node pressure.mjs > pressure.json
for mode in keep release; do
  node mixed.mjs "$mode" railway,stations > "$mode-railway-stations.json"
  node mixed.mjs "$mode" stations,railway > "$mode-stations-railway.json"
done
node summarize.mjs > results.json
```

The [compact frame results](results.json) include SHA-256 for each full replay output and per-frame rail/station decode counts plus the largest observed modeled occupancy.
