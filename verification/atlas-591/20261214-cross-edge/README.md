# Canvas station continuity across adjacent replacement tiles

Evidence for Railway Atlas #591, #588 and draft #635. Exact candidate head
2ce86c4da568b7826a66336d07b0902bd07bea60, browser bundle SHA-256
efcd5928ebb4264588d71b501f72a039ccaaa5d774663d33414416b9641f5257.
Exact production baseline 6df8fb9a79712406df0596009170990e20539b74,
bundle SHA-256 50110bd2802d45b0600c002c5f397afe7cf80418bfd877d6450d45795c07144c.

## Method

Mount the first-party Atlas page in Canvas at z10.3. Click the genuine More
detail control, keep the camera fixed, and fence all public providers.
A deterministic two-target fixture moves station node/542 from west tile
11/1095/640 into east tile 11/1096/640; stable peer node/543 arrives normally
in 11/1096/642. The move is deliberately larger than the MVT buffer to
guarantee that the west tile is a successful empty reply. This is not
evidence that a production source ever moves an actual station this far
between zooms. The two neighboring replies are gated independently.
The script parses the served PBFs and records their feature IDs, lengths,
statuses and byte digests. Each sampled state records both Canvas name calls
and painted station rims, with a pixel readback at the old rim and peer.
All complete-frame marker/name calls between the sampled states are retained;
no display-duration or live reliability claim is made.

Run the script from the selected exact checkout's scripts directory
with the command executed at the checkout root. Build the project's Canvas
bundle first and keep the browser-guard fixtures in place. Copy this script
to scripts/check-flat-station-cross-edge-evidence.mjs in each disposable
exact checkout. Run with ATLAS_FIXTURE_ENGINE=chromium and
CHROMIUM_EXECUTABLE pointing to Chromium 156 if not using the CI provisioned
browser, or use ATLAS_FIXTURE_ENGINE=firefox with the pinned Playwright
Firefox 157. Set ATLAS_EXPECT_NO_CARRY=1 only for the baseline. The outputs
are gzip-compressed and can be read with gzip -dc. Both engines ran the
same scenario sequence; recorded frames, not dwell times, are comparable.

## Results

Figures below include the stable peer. The labels and actual marker rims
agree in each sampled state, in both Chromium 156.0.8078.4 and Firefox 157.0.

| Engine pair / scenario | Before | Both pending | First received | Both received |
|---|---:|---:|---:|---:|
| Candidate, old tile HTTP 200 empty first | 2 | 2 | 1 | 2 |
| Candidate, adjacent replacement first | 2 | 2 | 2 | 2 |
| Candidate, genuine deletion | 2 | 2 | 1 | 1 |
| Baseline, old tile HTTP 200 empty first | 2 | 1 | 1 | 2 |
| Baseline, adjacent replacement first | 2 | 1 | 2 | 2 |
| Baseline, genuine deletion | 2 | 1 | 1 | 1 |

A 268-byte valid west response has no station features; a 437-byte east
response in the replacement cases contains node/542. The candidate helps
during the original both-pending gap. It does not guarantee a continuous
same-ID handoff after the old destination settles empty. The old-empty-first
and real-deletion cases supply identical observations until the adjacent
reply. A renderer using only that prefix cannot simultaneously prove that
the point moved and promptly honor a genuine removal. This is a general
data/placement boundary, not a station/city exception. Do not relax
empty/error handling or silently add a timing hold as a remedy. A wider
contract needs an authoritative identity/location signal or explicitly
defined station-generation publication semantics. The same-zoom carry can
be evaluated separately from that contract and from serving-track alignment.

No live request, application source change, merge or deployment is implied.
Dense/mobile frame and heap performance remain separate acceptance work.
