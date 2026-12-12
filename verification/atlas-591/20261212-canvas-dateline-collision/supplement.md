# Font failure/retry and viewport-edge controls

Same exact Atlas #620 build and Chromium version as the companion test.
With the original `probe-wrap.mjs` copied to the exact checkout under
`scripts/`, apply **one** supplied patch with `patch -p1`, then run
`CHROMIUM_EXECUTABLE=/path/to/chromium node scripts/probe-wrap.mjs out.json`.
Start again from the original fixture for the other patch.

- **HTTP failure and in-place recovery.** The first font response was
  held until the markers and both free probe labels had drawn, then
  sent HTTP 503. The page retried once after about 60.15 s with no
  restart, input or time override. Its real station text and correct
  collision result returned, and the date-line round trip still worked.
- **Left viewport edge.** Move the first station to x=35 CSS px. It
  becomes x=−65 after the cross-date-line gesture. Its marker and column
  leave the image together, while the two other stations keep their
  exact relative bounds and expected label collision. A reverse
  gesture brings the first station back with the original 40 marker
  pixels and 366 vertical ink pixels.

Visual inspection of the mounted synthetic capture confirms the two
visible mixed labels place their own vertical writing above the separate
station points while keeping their Cyrillic text readable to the side.
This is not a design change or a claim about real Tavan Shar geometry,
WebGL, every device class, or live deployment.
