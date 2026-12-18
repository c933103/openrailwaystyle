# Atlas #642 overlap check after #645

2026-12-18 01:34 UTC. Evidence only, no draft or production tree change.

- Common base: `6401011861d4852f0ea0463e6d18d13f74165d84`
- Main at test: `142f77d0e18e97f7fc50bf2c53802193abe5107c` (Atlas #645 merge)
- Station-cache draft: `27d1b937fbc505dc0466940083f2bd56035b90a3` (Atlas #642)

Compared both sides to the common base. Draft is two commits ahead and nine behind; this witness covers all 19 paths edited by both sides, not the complete branch. All 57 retrieved files matched their Git blob IDs. Plain `git merge-file -p --diff3` reported 30 unresolved hunks. Substituting only the three branch-specific generation strings (`20261215-maplibre-geojson-owner`, `20261218-han-ivs`, `20261215-curated-station-ingress`) with one identical scratch string before the three-way merge removed every textual conflict. Restoring a valid literal for inspection kept the atlas.13 preload and Han variant installer, alongside the curated-station publisher. All 17 resulting JavaScript modules passed `node --check` (two files are HTML). The restore was for syntax checking only: an actual integration must select a fresh unified generation. Neither combined browser behavior nor deployed/installed-cache upgrade and rollback was tested. Run those on the true integration tree before marking ready or merging.

Reproduce by extracting each version with `git show <commit>:<path>`, checking it with `git hash-object`, and passing Main/Base/Draft in that order to `git merge-file -p --diff3`, first unmodified and then after replacing the indicated string in each corresponding file with the same marker.

| Path | Raw hunks | Token-normalized hunks | Base blob | Main blob | Draft blob |
|---|---:|---:|---|---|---|
| `styles/app.mjs` | 5 | 0 | `46afaefd26f6332389a5c3153b42947fdb44f6cf` | `a0f57d48c2cab5c726c52c68b0240d949a96ca5d` | `8c709dfe381199f3218e6702c0e7917a4aef6e1d` |
| `styles/bathymetry.mjs` | 1 | 0 | `58b2b7545f89a56cc84b258fac68b7e6fd467478` | `10e791b82c60cf6ef07bd4bef98e4be590668e3a` | `7f0a0d44529835d9737e06e96eb6327ff25bdfb2` |
| `styles/cjk-font.mjs` | 1 | 0 | `57bba6813d71e60e144b814e213244c0ec1921c4` | `038747ca7e436588bcf0d8e8d1fc568d8640a392` | `518a8a46da334ef02afa242a9fd830f1f080e6a2` |
| `styles/data-check.html` | 1 | 0 | `4ab6ee3f8c2df6b9a969873fb16b102fa06d5f21` | `8c83e29b3ee92877cb4275c60514bed7118a1388` | `1740a856a98ddf0b7e21ecd96338bb221a59142f` |
| `styles/data-check.mjs` | 1 | 0 | `8a989fb30d785b2c51f00a126a7060e1b8c47834` | `3e7c9d1695c473bf4ae92b8af45fbbaf02f32324` | `8b730f0b68dd0d71d558ca6d79d806efcf9587d4` |
| `styles/departures-ui.mjs` | 1 | 0 | `773c7afb156a6ba5ff5057a1d6e3087ec48085fc` | `0ad2654b9dd1aca0380d22292695a3185e1c199e` | `8e8ea833c980aacc1be550155bf5a9fbfc0799a1` |
| `styles/elevation.mjs` | 1 | 0 | `4cf8b9d8ad6706b91c706212ac22e77af9ec6ad2` | `14df532b33f76dc5ed49beb5cac5efaa90fbdc16` | `5696356c4318ae21959f1970769f4219d9915f2e` |
| `styles/energy-network.mjs` | 1 | 0 | `dc196834caf436f43f2ffa54b84697e82e7680c6` | `dd966a1df888621d659ac032c2c2a968473f67a8` | `2b14b12b28ee3cbba58af1d48432aa2f4a8c2820` |
| `styles/feature-inspector.mjs` | 1 | 0 | `a84db2697df066ef2c0250c715e07f1b800521bd` | `ebdc3e63b2421b1f2eff9f7b4c51a01a1ba1ce33` | `090d651a0e536a9d26a7ffa5b8e6dc0552de4805` |
| `styles/imagery.mjs` | 1 | 0 | `a19b61457eed008c230207cdb7fb08d9acce722f` | `e591b59d6ba99ce7d811b3962f51f1ecaa35cf9a` | `cf98f9e4ad3b3ec84a856aa704ec4d275ba48ad7` |
| `styles/index.html` | 5 | 0 | `d0c7dacaab19bebb95058019d4e4d0f7698d997d` | `9c1d82feed044fbad979ea88c8d252b3f501fb83` | `848b43aea9b54728d304cd9796089dbdb8c3ec67` |
| `styles/layer-semantics.mjs` | 1 | 0 | `2fba4fccde413c30ecb0485ec3d1a8e8f4931dad` | `944376b098b40ab1d5773d504d600e03647a95a0` | `54daf948e7dfafeea1808e7d412b87301ff81c32` |
| `styles/legend-ui.mjs` | 1 | 0 | `a01423ebbd393200d393696357c575b7ed286f41` | `7b6aeaeb4a155e9fc361ed523807e409646a08c9` | `7343148950a3e8da7d871b5018e1a965ca274e8a` |
| `styles/map-model.mjs` | 3 | 0 | `c2eefeafaa023596ccfb7924d2fdba7b445c0084` | `fa9c0aba7c64171f99a36ffa1b6d0cd33cd83762` | `2488baf787a697e24012d7aef8afe60a5c5fc1c5` |
| `styles/soviet-topo.mjs` | 1 | 0 | `e9f244fda7983e646a81cfbfc8b2e7ac3375e0db` | `99a1ec191c675e1c408e9499eae7b0bb2abb6b7a` | `5ecf7d8c41a7247bd959b56462964d395e009b87` |
| `styles/station-search-reader.mjs` | 1 | 0 | `56b959671ee0c3e8cfd316df6ae64e49b56042f2` | `627479f8b87fd8ac0dad4a0cd81784bb0fa0a8ad` | `12ca7b310d621a30a5eabff5effa5659068079e5` |
| `styles/station-world.mjs` | 1 | 0 | `dc716dfad471091e261ace27b5a5764f3d907b54` | `60b2513e2786b7d14f4d6c6666e34f9cff35fbdf` | `edc9fad68a8e00928eab7be24e02a5ff7e0e78ef` |
| `styles/status-ui.mjs` | 2 | 0 | `2c2ca115940d48047dee3883f9cc72f112209b41` | `b7b5a08dbb4317675b8cfca9d132a84c128d3a8d` | `44564f49caf3e1a8bf88bf8c7ec4bdf5f345a16b` |
| `styles/terrain-3d.mjs` | 1 | 0 | `d8da24ee8f16b7434e906b1322b50a330747be0a` | `810f566957da8bd1c7fb71a2bb7845205ddb8760` | `b919de1d916d60b696ef8bdd335efb7077ca3029` |
