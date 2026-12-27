<p><img src="../styles/atlas-icon.svg" width="48" height="48" alt="Railway Atlas icon"></p>

# Railway Atlas documentation

[Project overview](../README.md) · [Open the map](https://10671435.xyz/)

## Using the map

- [User guide](user-guide.md): controls, sharing, globe navigation, drawing and measurement.
- [Rendering reference](rendering.md): speed meanings, station hierarchy, track counts, lifecycle patterns, terrain, transport and planning context.
- [Loading-gauge dimensions](loading-gauges.md): profile sizes, historical outlines, metro examples and their sources.
- [Service frequency](service-frequency.md): peak/off-peak profiles, matched headways, prepared GTFS data, limitations and refresh commands.
- [Watch map](watch-map.md): explicit full-face layout and temporary controls.
- [Label languages](labels.md): name selection, Chinese tag priorities, regional boundaries and provider limitations.

## Working on the project

- [Development guide](development.md): setup, published data, source layout, checks and deployment.
- [Central Tokyo railway tile pilot](rail-pilot.md) covers the source inventory, local build, data licence and rollback.
- [Paris Service geometry acceptance](service-paris-acceptance.md): pinned real OSM paths, synthetic and archived timetable negatives, all-profile browser checks and evidence limits.
- [Branding and app identity](branding.md): the app name, shared icon assets, installed-app updates and GitHub metadata.
- [Data maintenance](data-maintenance.md): providers and attribution, snapshot workflows, refresh schedules, polar data and caches.
- [Contribution guidelines](../CONTRIBUTING.md): proposing changes and keeping documentation organised.
- [Project origins](upstream.md): upstream credit, the active basemap dependency and unused inherited code.

## Where new information belongs

Keep the root README to the project purpose, live-map link, short feature summary
and entry points. Put instructions and reference details in the focused pages
above, linking between them instead of copying the same explanation.

Document current behaviour beside the relevant topic. Keep work proposals and
bugs in GitHub issues, and implementation discussion, review notes and validation
results in pull requests. Preserve durable design rationale in the relevant
reference page; use Git history for the chronological record. Upstream history
belongs in its own page, separate from current Atlas features.
