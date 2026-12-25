# Actual recorded native decoder cadence, 2026-12-25 04:40 UTC

Run 51719887279 on evidence head 9ad00a5b09cd6400fa2935c7ea2d7ece7a4d7a91; all four jobs succeeded. Exact deployed-generation fixture b0bbe9ea2e5243c366465d72 retained commit 9de119182dfdb8131f93fa9e7c6da71347066fbb. Shared fixture 17821614851: 170 distinct compressed tiles (24,402,054 bytes); independent gzip verification checked every compressed AND decompressed size and SHA-256. Replays used actual WebKit 27.2 and recorded offsets, not a synthetic repeated tile. Every event's tile ID/size/decoded size and case completion were checked. Four ZIP hashes and CRC verified.

| Recorded workload | Decoder | Completed | p95/max ms | Peak concurrent outstanding | WPE peak RSS KiB | Suspect Paris tile ms |
|---|---|---:|---:|---:|---:|---|
| Healthy | Production pool | 363/363 | 18/23 | 4 | 404528 | 14,14 |
| Failure | Production pool | 321/321 | 22/28 | 6 | 411660 | 21,19 |
| Failure | Direct native | 321/321 | 16/28 | 6 | 372900 | 18,12 |

The original failure trace on this same tile was 15,002 ms then 42 ms; original actual WPE map peak ~11.75 GiB. Replay drift p95 4–6 ms, failure span 88.52 s vs original 88.496 s. 1,005/1,005 decoder invocations completed. This separates tile bytes, concurrency and cadence alone from the combined reader/renderer environment; it does not establish the original root cause or exclude scheduling, network/reader cache or graphics interaction. Direct mode is a diagnostic, not a production recommendation.

Next: paired trace using the same genuine 228 camera/paint cases, exact pinned app/source, same 30-second checked page liveness, same fixture and strict exact-chain independent acceptance. Each runner runs both pool/direct modes, opposite order across two runners to reduce host/order confounding. Only the generated diagnostic driver's decoder selection changes; original app and test remain byte-exact. No production merge/deployment, no relaxed timeout/acceptance. The actual test has not yet run.

Raw ZIPs are the three public CI artifacts; shared 24.7 MB fixture is retained by the existing generation and workflow artifact. 
