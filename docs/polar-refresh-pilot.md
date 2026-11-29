# Independent polar refresh: first live proof

The published Pages path already verified both caps from the byte-for-byte
seed on `polar-data`. That proves delivery, not new acquisition.

For the first production run, explicitly select **polar** in **Update
OpenStreetMap datasets one at a time** (`osm-updates.yml`). Do not dispatch
`polar-caps.yml` directly, add a second timer, use **all** as a substitute, or
request a forced lifecycle refresh. Scheduled lifecycle and manual fallback
remain intact while this is a pilot.

The pilot starts with the last verified pair, restores shared NOAA and
Overpass inputs without advancing their modification times, and reuses the
two existing source-checked NASA composites without network calls for imagery.
The legacy lifecycle builder shares the same raw input cache in both
directions. On a cold cache the pilot reads the existing GitHub release once,
extracting only raw polar inputs. This does not imply that those inputs are
still within the builder's freshness window.

Keep the `OVERPASS_USAGE` line and final generation result from the pilot. A
stale-source fallback, a partial cap, or a competing ref update may not replace
the previous generation. If the complete candidate is byte-identical, the
pilot performs no push and no duplicate Pages dispatch.

A changed candidate must be read back at its exact fast-forward commit.
The resulting Pages run must stage that exact independent commit, not
silently use the embedded lifecycle fallback, and verify the live publication
receipt, both indexes and both relief assets. Separate normal legacy
scheduling only after independent source acquisition **and** live delivery
are proven. A clean cached build, successful queue receipt or unchanged data
alone does not meet that criterion.
