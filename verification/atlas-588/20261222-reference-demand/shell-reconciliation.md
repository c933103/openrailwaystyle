# Mainline reader shell reconciliation

This branch starts from main `55a4567a9115425ba1ba7f4b144a919aa299b5d7`.

- Main used cache generation 137 and app token `20261220-single-touch-pan`.
- Draft PR #662 at `abe5206c337976525ba5f2141c5e6ab25cd18459` already reserves cache generation 138 and token `20261222-station-release-identity`.
- This independent reader branch therefore uses cache generation 139 and token `20261223-mainline-demand` consistently across `styles/index.html`, `styles/app.mjs`, its static imports, and the direct-load fallback.
- `tests/mainline-shell-version.test.mjs` binds the reader, entry page, and worker cache to that generation.

This does not authorize publication. If #662 lands first, this branch must be rebased onto the exact merged head and the generation/test re-read before merge. It must not be merged ahead of #662 in a way that lets a later generation-138 worker replace generation 139. Mounted renderer equivalence, exact-head review, required CI, and deployment verification remain open.
