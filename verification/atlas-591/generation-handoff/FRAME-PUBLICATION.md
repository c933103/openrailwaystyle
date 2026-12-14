# Full-app staged-frame oracle below the station source

Fixture-only native experiment. The patched pinned vendor is served only to the
loopback test. This does not alter or ship the Atlas vendor, source plugins,
station feature data, labels or view settings. Neither the branch nor its
read-only browser job deploys.

The prior full-app test and native lifecycle test show the root distinction:
a previously selected owner's draw resources can be destroyed before the next
placement commits. Pinning IDs or immediate restart by itself cannot keep those
pixels alive. This experiment leaves the committed GeoJSON tiles drawable as
their worker reload results arrive, then materializes only currently renderable
staged tiles and forces a single coherent native placement before returning to
the painter. It checks existing native collision and recovery controls and
measures work for the frames that actually picked up worker results.

Ticket checks reject older worker results after a new same-tile load begins;
staging is keyed by weak tile identity and explicitly removed on unload.
The fixture scopes this to the curated station source, not the provider's
vector tiles, independent source-generation batches, or other symbol sources.
Because the correctness oracle completes placement synchronously, its timing
may be unacceptable. The paced test's old same-commit handshake can no longer
be expected to acknowledge all three withdrawals; distinguish missing repeat
coverage from actual blank-frame elimination. A production candidate needs
incremental placement over independent staged resources, coherent camera/style/
language and source epochs, bounded cleanup, both canvas and WebGL acceptance,
and evidence from the actual browser. Don't use this as a fixed-delay or
forced-full-placement production patch.
