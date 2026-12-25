# 04:52 UTC actual paired map test outcome
Run 51726619593, exact input and diagnostics commit 56949c085d049848a628e2498c05cdce397fae00. Both archived artifacts SHA and CRC independently verified. Direct-pooled artifact 17826140285 d693bbfb0d8311a6beee07388828f360eaef97c76529a599b1473f82c2ef9315; pooled-direct artifact 17825832651 e29b75cef30763dddbe4c8b29fc87ec5e818e9a9f36b09911e6eccefe6f02f08.
| Runner order | Decoder | Exact completed cases | Peak WPE RSS KiB | Outcome |
|---|---|---:|---:|---|
| direct-pooled | direct | 228/228 | 883296 | live after 30s |
| direct-pooled | pooled | 228/228 | 873976 | live after 30s |
| pooled-direct | pooled | 140/228 (all 140 exact) | 8973456 | timeout then globe source readiness hang |
| pooled-direct | direct | 228/228 | 860108 | live after 30s |
The failing pooled arm's first decode timeout occurred London Mercator z5 case 67: 15,395 ms latency, tile 5/16/11, compressed 737563 bytes, elapsed native decode 14,999 ms. Failure then source readiness globe Beijing -0.1 exceeded 35,000 ms; page failure diagnostics exceeded 5,000 ms. Cumulative error list in 73 cases is the single observed timeout, not 73 distinct errors. A subsequent direct decoder on same host passed full prefix and idle. Not a production recommendation: direct timeout lacks equivalent cancellation, two paired runners only. Further actual module-worker lifecycle witness staged at 2ee1cc59c02d9d94abec2ecea46482aef08aa265; investigate cause rather than ship workaround; original acceptance/deployment unchanged.
