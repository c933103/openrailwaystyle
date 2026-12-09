# Canvas bounded frame retention: 2026-12-09 17:40 UTC pass

Implementation PR #624; exact source 4cbbb58ae165769c6563d2a1f626543483cfee5a, tree 2d4a16e4df6a2a89a9ad686e83c4d60bcb0e64e8. Exact control 411aa6980763c8e6c7e43b7482050b28d07af191. Firefox and hosted checks tracked on the PR; this is the independent synthetic Chromium fixture comparison. Original scripts and reproduction instructions in the sibling prior evidence folder under verification/atlas-588/20261209-canvas-decode-pressure.

Raw archive contains two independent holds/reversals for old and exact final implementation at unchanged 65,536 units using test-only equivalent instrumentation, plus a noninstrumented final smoke. Chromium 140 software, 1024x720 DPR1, actual button down/reversal, loopback only, warm and driven rail stimuli. Both variants cancelled obsolete socket before release and drew the same 80 sampled pixels. Brush count is geometry dispatch between consecutive Canvas clears, not physical presentation frequency. Note possible boundary attribution of preceding work. No Qt/GPU performance conclusion.

```text
9877fa4fe93169973afe1f85e94f6a977b502c160417f51ec661ff928779f1b2  atlas1740-retention-receipts.tar.gz
atlas1740-browser-old-1.json 65536 d2201b13bb3f0f44f9d15e74c26e832f7b53b6eb92b633aca4726a06047465cc sentinel pixels: 80 80 fresh response bytes: 82365 obsolete socket closed: True
start 9 12126 [(0, 5), (1611, 1), (2431, 1), (4042, 2)] 400.0
away 14 52961 [(2863, 5), (4294, 9)] 166.6
return 14 52964 [(2863, 5), (4294, 6), (4295, 3)] 83.4
atlas1740-browser-old-2.json 65536 d2201b13bb3f0f44f9d15e74c26e832f7b53b6eb92b633aca4726a06047465cc sentinel pixels: 80 80 fresh response bytes: 82365 obsolete socket closed: True
start 10 8084 [(0, 5), (216, 1), (964, 1), (1395, 1), (1467, 1), (4042, 1)] 983.3
away 18 70137 [(2863, 5), (4294, 13)] 316.6
return 15 57259 [(2863, 5), (4294, 6), (4295, 4)] 166.7
atlas1740-optimized-1.json 65536 ad52f9f37fbde901e110310102d0130548710936504d58f7db877cc24c823d72 sentinel pixels: 80 80 fresh response bytes: 82365 obsolete socket closed: True
start 8 7228 [(0, 4), (1467, 1), (1611, 1), (1719, 1), (2431, 1)] 333.4
away 19 24156 [(504, 7), (1719, 12)] 433.3
return 14 19389 [(504, 4), (1467, 1), (1719, 5), (1720, 2), (1935, 1), (1936, 1)] 133.4
atlas1740-optimized-2.json 65536 ad52f9f37fbde901e110310102d0130548710936504d58f7db877cc24c823d72 sentinel pixels: 80 80 fresh response bytes: 82365 obsolete socket closed: True
start 14 11377 [(0, 7), (1467, 5), (1611, 1), (2431, 1)] 400.0
away 15 18495 [(504, 6), (1719, 9)] 116.6
return 14 19389 [(504, 4), (1467, 1), (1719, 5), (1720, 2), (1935, 1), (1936, 1)] 83.3
```
