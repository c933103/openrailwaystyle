# Axle-load interpretation and maintenance

The Axle load view uses explicit `axle_load` (physical capacity) and `maxaxleload` (legal limit) on railway ways first; if both are valid, it colours by the lower value, then supported load categories in `railway:track_class`. Colours vary continuously with metric tonnes, so the same load has the same colour regardless of its tagged unit. Labels, legends and details retain the controlling tag's unit when it belongs to the selected display system: metric tonnes/kg or imperial US short tons/lb. Conversion is offered only across those systems. For example, `50000 lb` displays as `50,000 lb` in Imperial and `22.68 t (50,000 lb)` in Metric; `22500 kg` stays `22,500 kg` in Metric and becomes `24.8 short tons (22,500 kg)` in Imperial. Derived EN categories use metric reference loads and convert when Imperial is selected. An EN category specifies a reference load model, including wagon geometry and mass per metre; an axle-load colour alone does not establish vehicle compatibility.

A single measurement can also use a decimal comma with one or two
fractional digits, such as `22,5` or `32,50 t`. The same rule applies to both
capacity and legal limit. A comma followed by three digits may be a
thousands separator. The reader leaves that form, lists, ranges and mixed
separators uninterpreted. Inspect a track to see both original tags and
which measurements were read with a decimal comma or could not be used.
An unsupported value does not prevent a separate valid tag or supported
class from supplying a colour. Grey indicates no usable load.

| Codes | Axle load (t) | Mass per metre (t/m) |
| --- | --- | --- |
| A | 16 | 5 |
| B1, B2 | 18 | 5, 6.4 |
| C2, C3, C4 | 20 | 6.4, 7.2, 8 |
| D2, D3, D4, D5 | 22.5 | 6.4, 7.2, 8, 8.8 |
| E4, E5, E6 | 25 | 8, 8.8, 10 |
| CE | 20 | 8 |
| CM2, CM3, CM | 21 | 6.4, 7.2, 8 |
| F, G | 27.5, 30 | Not inferred |

Italian L suffixes retain the reference load and an additional-restrictions note. D4xL retains its distinct code: its reference geometry is not interchangeable with ordinary D4. Numeric US/Canadian classes and `excepted` describe track quality/speed rather than axle load. Finnish superstructure classes A/B1/B2/C1/C2/D cannot be interpreted as their identically named European categories; the extraction separately identifies Finland's ways. If the lookup is unavailable, ambiguous A/B1/B2/C2 tile classes are conservatively left unknown. Explicit railway axle limits still take precedence.

Sources checked on 2026-10-01:

- [OSM key definition and national distinctions](https://wiki.openstreetmap.org/wiki/Key:railway:track_class).
- [EN 15528:2021, CEN standard preview](https://cdn.standards.iteh.ai/samples/69915/931c5243c7c643a782f87e777289f1ea/SIST-EN-15528-2022.pdf), line-category scope and Annex A reference wagons.
- [RFI Network Statement 2026, June 2026 edition](https://www.rfi.it/content/dam/rfi/rfi_en/railway-infrastracture/ns_2026_june26/Network%20Statement%202026_June%202026%20edition.pdf), Table 2.3 and operating restrictions.
- [OSM railway axle capacity](https://wiki.openstreetmap.org/wiki/Key:axle_load).
- [OSM maximum axle-load units](https://wiki.openstreetmap.org/wiki/Key:maxaxleload).

A live Overpass count on 2026-10-01 found **709 railway ways** tagged with `maxaxleload` using the extraction's rail/narrow-gauge/light-rail/subway/monorail/funicular filter. Road limits are excluded. Taginfo reports 65,639 ways carrying `axle_load`; the extraction includes this railway-specific tag too, using the same railway filter. The details retain both explicit tags when present.

`node scripts/build-axle-load-list.mjs` runs in the dedicated `axle-load.yml` maintenance workflow, independently of the larger lifecycle snapshot. It fetches railway IDs and values without geometry, plus a small Finnish classification lookup. Refresh is limited to once per 28 days; the prior validated lookup is reused on service failure. `snapshot/axle-load.json` is published on `axle-data` and copied into the site. The workflow starts on the extraction change and checks weekly, using the published file as its durable 28-day cache. An initial failure is reported rather than publishing an empty lookup; a successful update dispatches the site rebuild. The compact encoding reuses loading-gauge varint ID groups. The browser fetches and decodes this file only when the Axle load sources are visible, never calls Overpass, and shares the result between overview, detailed and branch tiles.

Maintenance carries a provider's `Retry-After` across the five uncached part
requests, including HTTP 200 responses. Seconds and HTTP-date pauses are measured
from the headers; body time counts toward the pause, and later wall-clock changes
do not shorten it. Each request keeps its five-minute timeout and no retry is
added. Before waiting or starting another request, the builder requires both the
full pause and request to fit its 24-minute acquisition budget within the existing
25-minute job. Otherwise it retains validated parts and republishes only the prior
complete lookup, if available. A pause on the final successful part needs no wait
because there is no further provider request. The 28-day cache, five queries,
trailing-count validation and publication format are unchanged.
