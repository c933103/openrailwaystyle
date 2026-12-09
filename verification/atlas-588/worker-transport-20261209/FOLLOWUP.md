# Separate worker execution from its telemetry delivery

[First hosted run](https://github.com/c933103/openrailwaystyle/actions/runs/48230732724) passed on Chromium. WebKit stopped in the first, native-HTTP worker lane: no regular worker HTTP pulses reached the runner during a deliberately busy page, although worker startup and the initial native tile completion were already recorded. It never reached Blob replay in that run. This is a controlled observation, not the natural Safari failure or evidence about whether the worker actually ran.

This follow-up retains the worker's bounded local tick times and reads that buffer after the main page resumes, recording those timings separately from the local HTTP arrivals. WebKit compares the same extracted worker payload over native HTTP, cached Blob replay (route handler does not call page JavaScript), and the existing on-demand page-evaluation replay. The synthetic rail goes through a delegated protocol executed by the page, resembling the dispatcher shape in the acceptance test without using its remote data. Known page-only, worker-only and held-tile controls still run. No published app, default readiness predicate or timeout changed.

Both local Chromium modes passed using the delegated protocol. Worker-local ticks and host deliveries were present during a page stall; the worker-only hold stopped worker deliveries, and the tile hold stopped only tile completion.

## Isolate the browser-control route itself

The WebKit matrix also compares the same native-worker lane with and without routing HTTP loopback traffic through Playwright. Only external origins are intercepted in the direct lane; all are denied. Both Blob replay variants also leave local HTTP alone, while still capturing the Blob route. This helps distinguish a Playwright request-handler delay from a worker stall; use the active in-worker timestamps as the primary discriminator. Packaged Chromium passed the routed native, direct native and direct Blob controls with 6 actual worker ticks during every page hold and no public egress.
