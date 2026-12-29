# Loading-gauge dimensions

[Rendering reference](rendering.md) · [Documentation index](README.md)

Loading gauge view shows height above the rail and maximum full width in the
legend and the clicked-line details. The maximum width and height can occur at
different points of a shaped outline: they do not describe a rectangle that a
train or load may fill. Vehicle length, curve overthrow, suspension movement and
the profile's application rules still matter.

Metric figures retain the source precision (up to a millimetre); imperial figures
are rounded to the nearest inch. A historic approximation stays labelled as
approximate after conversion. Unknown tags remain unknown. Profiles sharing a
colour are grouped only when their dimension descriptions also match.

## Overview

At zooms 0–6 the [grouped mainline track layer](https://github.com/hiddewie/OpenRailwayMap-vector/blob/981edc98ad77d3219e2143311fccb2dd566ac686/import/sql/railway_line.sql#L181-L245)
uses the profile common to each group. A missing profile stays unknown.
The group's minimum identifier can appear on different lines, so the map
never fills this gap with a single member's clearance or qualifiers.
Individual branches and metros can still have their own profiles here.

## Way tags

Select a line in Loading gauge view. When the feature identifies a single
OpenStreetMap way in a branch, metro or detailed layer, the inspector
also looks for `loading_gauge:ref`, `loading_gauge:maxwidth`,
`loading_gauge:maxheight`, `loading_gauge:combined_traffic` and its
`:2` and `:3` variants. These are raw observations from the separate
way snapshot. It can be a different age from the selected tile. If its
profile differs or is absent, that is shown with the observations. A
different recorded profile is also reported on its own when the snapshot
contains the new supplementary stream.
Grouped lines have no reliable individual ID for this join. A loading
profile on the regional map can describe a group of tracks. Select a
branch, metro or detailed track for the separate way observations.
An old or unavailable list leaves the ordinary profile display intact.

The references and dimensions keep their recorded text in either units
setting. They do not set colours or identify a permitted train, load,
structure or combination. For example, [way 3648768 v15](https://www.openstreetmap.org/way/3648768/history/15)
records `W6A, W7*` with both dimensions `2438`.
[Way 3839425 v40](https://www.openstreetmap.org/way/3839425/history/40)
records `3500` height and `2500` width without a profile.
[Way 4336192 v23](https://www.openstreetmap.org/way/4336192/history/23)
records `3050` and a separate `Medium` reference. A width alone cannot
establish the local reference. The two numeric combined-traffic fields on
[way 4710726 v23](https://www.openstreetmap.org/way/4710726/history/23)
are separate codes.

The 20261223T121403Z-51311169920 assembly contained 229,322 railway ways
with the base tag or a subkey. On rail, narrow gauge, light rail, subway,
monorail and funicular ways, the profile stream retained 218,437 entries.
Of 15,321 ways with supplementary evidence, 1,769 lacked a profile.
A local Overpass replay on those source tags and the extract reader on
the corresponding ways produced the same 465,541 bytes. This comparison
checks conversion on common input. It cannot establish that every line
is mapped or that different snapshots agree.

Source for these observations is © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL.

## Proposed, construction and former track evidence

Select an individual non-operating line for a separate dated way record
from the [lifecycle build](data-maintenance.md). The map distinguishes
track gauge (rail spacing), loading gauge (the load profile) and structure
gauge (the space kept clear). The exact keys can refer to different stages
or dates. A source note is evidence about the mapping. A number in a
combined traffic code is part of that code.

Atlas retains competing statements. For example, `railway:gauge` and
`gauge` on one construction way can have different values. A
`proposed:loading_gauge` tag on an older alignment may describe a future
project. A match by way ID alone cannot establish which value applies.
These readings stay separate from operating profiles, colours and
dimensions. A version or stage mismatch is shown. Where the tile has
no version, the snapshot identifies only the inspected OSM observation.

## Profiles and parts of profiles

[EU rolling-stock rules, §4.2.3.1](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A02014R1302-20250427)
distinguish the upper reference (G1, GA, GB, GC, DE3) from GI1, GI2 or
GI3 for the lower part. The inspector recognises an exact pair in either
order, or a lower reference alone. It keeps the original tag and uses the
other-profile colour. It cannot describe the entire outline with one
height. [Way 100114085](https://www.openstreetmap.org/way/100114085)
is one of 36 Italian ways marked `G1, GI2` in the December assembly.

The 99 `TSI_G2` observations all belong to DB InfraGO route 2960, including
[way 19381461](https://www.openstreetmap.org/way/19381461).
The [OSM key guide](https://wiki.openstreetmap.org/wiki/Key:loading_gauge)
lists this spelling as nonstandard. Atlas uses the existing G2 reference
(4.650 m above rail, 3.150 m full width) and retains the recorded spelling.
See the [Rail Baltica Operational Plan, p. 98](https://railbaltica.org/wp-content/uploads/2025/07/RB_Operational_Plan_Final_Study_Report_final.pdf#page=98)
and [DB InfraGO’s profile guidance](https://www.dbinfrago.com/web/schienennetz/netzzugang-und-regulierung/technischer-netzzugang/lichtraum/grundsaetze-lichtraum-11089102).
Sharing a height with GC does not establish interchangeability or TSI
compliance. The four loading-gauge line layers accept the extra spelling
at the existing G2 colour. Their composition test removes only this exact
pair to reproduce the earlier digests.

### Names without comparable dimensions

These sources explain the meaning of the recorded reference. They do
not establish clearance of a particular route. The inspector compares
the numeric track widths supplied by the selected feature when the
reference depends on a specific gauge. No warning is needed when the
width is unknown or the expected gauge is among several widths.

| Way tag | Interpretation and source |
|---|---|
| AF4.0-EP | [ADIF NAG 5-1-0.0 draft, 2nd edition, Oct 2024, pp. 7–10](https://www.adif.es/documents/20124/35737416/NAG5100_ED2_FC1.pdf/f4e3308a-7f5f-adc3-1eae-331d23883d9b#page=7) describes P400 semi-trailers on wagons on standard gauge. Of 522 ways, 520 record 1,668 mm, including [way 23614114](https://www.openstreetmap.org/way/23614114). Two omit gauge. Do not silently substitute an Iberian profile. |
| GEE10 | [Spain’s gauge instruction, 4.6.1.1](https://www.boe.es/eli/es/o/2015/07/14/fom1630/con) identifies the reference for vehicles using electrified metre-gauge lines. |
| TSI_DE3 | DE3 reference in the EU rolling-stock rules above. |
| FIN1 | [Finnish Network Statement 2022, p. 25](https://aineistot.vayla.fi/api/file/ava/Julkaisut/Vaylavirasto/vj_2020-52eng_vs2022_web.pdf#page=25) distinguishes rolling-stock and infrastructure outlines. |
| NM1520 ŽSR, UR760 | ŽSR lists T (NM1520 ŽSR) in [TTP 101 B](https://www.zsr.sk/files/sps/Doprava/Tabulky-tratovych-pomerov/Aktualne-TTP/TTP-101-B-Cop-UA-Cierna-nad-Tisou-29z.pdf#page=9) and UR 760 in [TTP 130 D](https://www.zsr.sk/files/sps/OstatneDokumenty/Doprava/Tabulky-tratovych-pomerov/Aktualne-TTP/TTP-130-D-Trencianske-Teplice-Trencianska-Tepla-28z.pdf#page=13). |
| TEŽ 1000, TEŽ 1000/OŽ | Distinct metre-gauge references in ŽSR [TTP 112 D](https://www.zsr.sk/files/sps/Doprava/Tabulky-tratovych-pomerov/Aktualne-TTP/TTP-112-D-Poprad-Tatry-TEZ-Strbske-Pleso-TEZ-29z.pdf#page=21) and [TTP 112 F](https://www.zsr.sk/dopravcovia/infrastruktura/tabulky-tratovych-pomerov/_/attachment/inline/7f66fdf1-4352-453e-9ffc-b830ded93db5%3A5cbc95d0d66f121324211efa1fba297241a5b95d/TTP%20112%20F%20zmena%20%C4%8D.%2029#page=9). |
| Sonderprofil Seetal | [SBB on local clearance constraints](https://news.sbb.ch/de/artikel/130921/regionalverkehr-im-seetal-auftrag-fuer-elf-neue-triebzuege-geht-an-stadler). |
| millfav | [BKV rolling-stock designation](https://www.bkv.hu/hu/jarmuveink/metro/millfav). Vehicle dimensions cannot substitute for clearance measurements. |

## Historical and regional entries

| Tag | Height (m) | Full width (m) | Measurement basis and source |
| --- | ---: | ---: | --- |
| W5 | approximately 3.965 | approximately 2.740 | Historic stationary-vehicle outline in the W5 comparison, [ITS Leeds Working Paper 285 (1989)](https://eprints.whiterose.ac.uk/id/eprint/2271/1/ITS66_WP285_uploadable.pdf), Figure 1, printed p. 3 (PDF p. 6). This is a historical comparison, not a current normative coordinate table. |
| W9Plus | 3.965 | 2.796 | Withdrawn upper load outline in [GB Railway Data's gauge diagrams](https://railmap.azurewebsites.net/Public/GaugeDiagram), entry `W9P (Withdrawn)`. Its extrema match W9 but its corners differ. |
| W11 | 3.896 | 2.625 | Withdrawn upper load outline from the same dataset, entry `W11 (Withdrawn)`. These are profile extrema, not just the container's dimensions. |
| W7a | 3.635 | 2.525 | RSSB GERT8073 coordinate table 10; upper load outline including fastening tolerance. |
| W9a | 3.866 | 2.625 | RSSB GERT8073 coordinate table 14; upper load outline including fastening tolerance. |
| EBV 1 / EBV O1 | 4.530 | 3.290 | Swiss upper kinematic reference profile, AB-EBV 18.2/47.2, sheet 7 N. |
| EBV 2 / EBV O2 | 4.630 | 3.290 | Same reference, sheet 8 N. |
| EBV 3 / EBV O3 | 4.630 | 3.290 | Same reference, sheet 9 N; wider upper corners than O2 despite equal extrema. |
| EBV 4 / EBV O4 | 4.700 | 3.290 | Same reference, sheet 10 N; the sheet specifies an infrastructure application. |
| FS | 4.300 | 3.200 | [UIC Loading Guidelines, volume 1, 1 April 2026](https://uic.org/IMG/pdf/uic_loading_guidelines-volume_1_01.04_2026.pdf), table 1.7, RFI (FS) / FN, PDF p. 87. |

The W9Plus and W11 values are calculated from the published original coordinates
in GB Railway Data's [public diagram data](https://railmap.azurewebsites.net/API/Public/GaugePoints/):
height is the greatest `y`, full width twice the greatest `x`. The provider
attributes the diagrams to RSSB and GB Railway Data. W11 has a widest
half-width of 1312.5 mm and a highest point of 3896 mm; W9Plus has a widest
half-width of 1398 mm and a highest point of 3965 mm. These historical outlines
are explicitly marked as withdrawn, rather than treated as current standards.

The W7a and W9a coordinates are readable in RSSB's public
[GERT8073 issue 4.1 consultation draft](https://consultations.rssb.co.uk/_entity/sharepointdocumentlocation/04beccec-f538-ed11-a81b-000d3adc28dd/2ab10dab-d681-4911-b881-cc99413f07b6?file=04.+GERT8073.pdf),
tables 10 and 14, and agree with the provider's diagram data. The table's existing
W6A–W12 dimensions use the issue 4.1-era profiles. RSSB subsequently revised W10
and W12 in [issue 5 (2025)](https://www.rssb.co.uk/standards-catalogue/CatalogueItem/gert8073-iss-5);
an OSM gauge name does not state which standard edition was used to assess a
route. This reference is a map comparison, not a route-clearance assessment.

The Swiss figures come from the dimensioned drawings in the
[BAV AB-EBV, consolidated 1 July 2024](https://www.bav.admin.ch/dam/de/sd-web/0jHc7IGNkQrY/ab-ebv-2024.pdf),
PDF pp. 134–137 (individual sheets dated 1 November 2020). Each has a maximum
half-width of 1645 mm. These are **kinematic reference profiles**, labelled
“Reference profile” in the map. They must not be confused with smaller static
vehicle dimensions obtained by applying the associated rules, or with the larger
space reserved around a train. The four EBV tags remain separate entries.

## Metro categories

These tags identify broad systems rather than one dimensioned clearance profile.
The map therefore provides a **named vehicle example** in both the legend and
details. Example dimensions are kept separate from gauge-envelope dimensions in
the data model; they are not used as a gauge height for colouring or ranking.

| Tag | Example train | Height (m) | Width (m) | Source |
| --- | --- | ---: | ---: | --- |
| deep-tube | London Underground 1992 Stock | 2.869 | 2.620 over doors | [TfL Rolling Stock Data Sheet, second edition](https://foi.tfl.gov.uk/FOI-1538-2021/1538-2021-Rolling_Stock_Data_Sheet_2nd_Edition.pdf), Central line vehicle table. |
| subsurface | London Underground S Stock | 3.682 | 2.920 over doors | [TfL S Stock information sheet, July 2010](https://foi.tfl.gov.uk/FOI-0158-2021/S%20Stock%20information%20sheet%20July%202010.pdf), vehicle details. |
| Kleinprofil | Berlin JK | 3.160 | 2.400 | [Stadler / BVG JK datasheet (2024)](https://unternehmen.bvg.de/wp-content/uploads/2024/01/Stadler_Datenblatt-U-BAHN_VOM_TYP_JK.pdf). |
| Großprofil / Grossprofil | Berlin J | 3.425 | 2.650 | [Stadler / BVG J datasheet](https://unternehmen.bvg.de/wp-content/uploads/2021/04/Datenblaetter-U-Bahn-J.pdf). |

An example train does not establish a route's maximum permitted dimensions.
London tunnel diameters are not substituted for train height or width.

## Maintaining the reference

The entries and formatter are in `styles/map-model.mjs`. Keep the measurement
basis, edition and source with each addition. In particular, do not substitute
container height for height above rail, a half-width for full width, or vehicle
dimensions for a structure gauge. British W categories are not strictly nested.
Run the map tests and regenerate `styles/world.style.json` when adding codes or
changing colour expressions.
