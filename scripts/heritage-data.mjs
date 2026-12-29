// Maintenance only: worldwide historic areas for the planning context. The
// basemap's park layer holds only nature reserves and protected areas named
// by their protection title, so historic sites, battlefields, historic
// districts, cultural protected areas (protect_class=22) and designated heritage
// areas come from this snapshot. Visitors read static tiles, never Overpass.
import geojsonvt from 'geojson-vt';
import polygonClipping from 'polygon-clipping';
import {gzipSync} from 'node:zlib';
import vtpbf from 'vt-pbf';
import '../styles/pbf-utf8.mjs'; // names beyond U+1FFFF intact
import {closedRings} from './polar-features.mjs';
import {LANGUAGES, labelExpression} from '../styles/map-model.mjs';
import {encodeBundle, bundleKey} from '../styles/tile-bundles.mjs';
import {regionDepth, tilesWorld, worldRegions} from './world-regions.mjs';

export const HERITAGE_MIN_ZOOM = 10;
export const HERITAGE_MAX_ZOOM = 12;
// A separate, sparse source for footprints too small for the z12 grid.
export const HERITAGE_DETAIL_ZOOM = 18;
// Tiles are published in bundles of one zoom-8 tile each (tile-bundles.mjs):
// about 3,100 files for the world rather than about 140,000 single tiles.
export const HERITAGE_BUNDLE_ZOOM = 8;
export const HERITAGE_LAYER = 'heritage';
export const HISTORIC = ['archaeological_site','battlefield','district'];

export function heritageQuery([south,west,north,east]) {
  const box = `${south},${west},${north},${east}`, rel = '[type~"^(multipolygon|boundary)$"]';
  const filters = [`[historic~"^(${HISTORIC.join('|')})$"]`, '[protect_class=22]', '[heritage]'];
  return `[out:json][timeout:300];(${filters.map(f => `way${f}(${box});rel${f}${rel}(${box});`).join('')});out geom;`;
}

// The name keys any label language reads, taken from the label expression
// itself so the tiles keep exactly what the map can show.
export const NAME_KEYS = [...new Set(LANGUAGES.flatMap(([code]) => JSON.stringify(labelExpression(code)).match(/"name(:[^"]+)?"/g).map(key => JSON.parse(key))))];

// A registration level describes the authority, not whether a site has
// heritage value. Only a consistent list of positive levels (or "yes")
// supports a designation. A free-text operator or a reference alone cannot.
function designation(value) {
  if (typeof value !== 'string') return null;
  const levels = value.toLowerCase().split(';').map(v=>v.trim());
  if (!levels.every(v=>/^(yes|[1-9]|10)$/.test(v))) return null;
  return levels.includes('1') ? 'world_heritage' : 'designated_heritage';
}

export function heritageAreaType({type,tags}) {
  return type === 'way' || (type === 'relation' && (tags?.type === 'multipolygon' || tags?.type === 'boundary'));
}

export function heritageKind(tags, registration = designation(tags.heritage)) {
  if (HISTORIC.includes(tags.historic)) return tags.historic === 'district' ? 'historic_district' : tags.historic;
  if (registration === 'world_heritage') return registration;
  return tags.protect_class === '22' ? 'cultural_protected_area' : registration;
}

const same = (a, b) => a[0] === b[0] && a[1] === b[1];
function inside([x, y], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
// A ring crossing the antimeridian continues past ±180° so it stays one
// shape; geojson-vt wraps coordinates outside the world into the other side.
function unwrap(ring) {
  const out = [ring[0]];
  for (let i = 1; i < ring.length; i++) {
    const [lon, lat] = ring[i], prev = out[i - 1][0];
    out.push([lon + 360 * Math.round((prev - lon) / 360), lat]);
  }
  return out;
}

// Keep complete rings in a common longitude window. Bounding boxes let us
// eliminate unrelated islands and avoid clipping a large coastline per hole.
function ringInfo(ring) {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity, area = 0;
  const [x0, y0] = ring[0];
  for (let i = 1; i < ring.length; i++) {
    const [x, y] = ring[i], [u, v] = ring[i - 1];
    west = Math.min(west, x); south = Math.min(south, y);
    east = Math.max(east, x); north = Math.max(north, y);
    area += (x - x0) * (v - y0) - (u - x0) * (y - y0);
  }
  return {ring, west, south, east, north, area: Math.abs(area)};
}

function fitHole(shell, hole) {
  if (!hole.area || hole.area >= shell.area || hole.south < shell.south || hole.north > shell.north) return;
  const shift = 360 * Math.round((shell.west - hole.west + shell.east - hole.east) / 720);
  const west = hole.west + shift, east = hole.east + shift;
  if (west < shell.west || east > shell.east) return;
  const ring = shift ? hole.ring.map(([x, y]) => [x + shift, y]) : hole.ring;
  for (let i = 1; i < shell.ring.length; i++) {
    const [x, y] = shell.ring[i], [u, v] = shell.ring[i - 1];
    if (Math.max(x, u) < west || Math.min(x, u) > east ||
        Math.max(y, v) < hole.south || Math.min(y, v) > hole.north) continue;
    // A point contact is valid. Crossing the boundary is not. When a
    // strip of the edge is shared the subtraction becomes an indentation.
    if (polygonClipping.difference([ring], [shell.ring]).length) return;
    const cut = polygonClipping.difference([shell.ring], [ring]);
    return {ring, cut: cut.length !== 1 || cut[0].length !== 2};
  }
  // No edge enters the box, so the whole ring is on the same side.
  if (inside(ring[0], shell.ring)) return {ring, cut: false};
}

// A heritage registration can describe a line (a track, wall or waterway).
// Closing the way does not extend that protection to everything inside it.
// Follow wiki.openstreetmap.org/wiki/Key:area for mixed line and area uses.
// A museum, land use or fort can share the line. Names, materials and
// tourism=attraction do not establish a separate footprint.
function positive(value) {
  return Boolean(value && value !== 'no');
}
function lineUse(t) {
  return positive(t.barrier) || positive(t.highway) || positive(t.route) ||
    ['rail','light_rail','tram','subway','monorail','narrow_gauge','funicular','miniature',
      'preserved','construction','disused','abandoned','razed','dismantled','proposed'].includes(t.railway) ||
    ['river','canal','drain','ditch','stream','weir','dam'].includes(t.waterway) ||
    ['pipeline','embankment','cutline','dyke'].includes(t.man_made) ||
    ['line','minor_line','cable'].includes(t.power) ||
    ['citywalls','city_wall','wall','ditch','road','railway','canal'].includes(t.historic);
}
function areaUse(t) {
  return [t.building,t['building:part'],t.landuse,t['area:highway'],t.leisure,t.amenity,t.shop].some(positive) ||
    t.protect_class === '22' || t.boundary === 'protected_area' || t.site === 'heritage' ||
    HISTORIC.includes(t.historic) ||
    ['castle','fort','ruins','tomb','prison_camp','cemetery','monastery','manor','church','palace'].includes(t.historic) ||
    ['water','wood','grassland','scrub','heath','wetland','sand','beach'].includes(t.natural) ||
    ['museum','zoo','theme_park','camp_site'].includes(t.tourism) ||
    ['station','turntable','platform','roundhouse','traverser'].includes(t.railway) ||
    t.public_transport === 'platform' || t.man_made === 'bridge';
}
export function heritageAreaExclusion({type,tags}) {
  if (tags?.area === 'no') return {explicitNonArea:true};
  if (type === 'way' && tags && tags.area !== 'yes' && lineUse(tags) && !areaUse(tags)) return {linearWay:true};
}
const excluded = counts => counts?.explicitNonArea || counts?.linearWay;

// Use the smallest enclosing shell. A hole on an island inside another
// hole must follow its own island even when the large shell comes first.
// A relation can also point to a label, a protected building or a subarea.
// Exclude these before joining segments. A blank role retains the historic
// outer-ring fallback for unqualified ways in either input format.
const outerWay = m => m.type === 'way' && (m.role === 'outer' || m.role === '' || m.role == null);
export function heritageGeometry(element, counts = {}) {
  // A closed wall, fence or ditch can carry its own heritage designation
  // without designating its interior. Only the parent object's area flag
  // applies. Those same ways can form an outline for a separate relation.
  const exclusion = heritageAreaExclusion(element);
  if (exclusion) {
    Object.assign(counts, exclusion);
    return null;
  }
  if (element.type === 'way' && !(element.geometry?.length >= 4 && same([element.geometry[0].lon, element.geometry[0].lat], [element.geometry.at(-1).lon, element.geometry.at(-1).lat]))) return null;
  const members = element.type === 'way' ? [] : element.members || [];
  const outlines = element.type === 'way' ? [element] : members.filter(outerWay);
  const holes = members.filter(m => m.type === 'way' && m.role === 'inner');
  const outer = closedRings(outlines);
  const inner = closedRings(holes);
  if (element.type === 'relation') {
    // Every join shares one endpoint. Reversal and ordering preserve the
    // number of edges. Compare before cutting rings or quantizing tiles.
    const unjoined = (ways, rings) => ways.reduce((n,w)=>n+Math.max(0,(w.geometry?.length || 0)-1),0)
      - rings.reduce((n,r)=>n+r.length-1,0);
    const outerGap = unjoined(outlines, outer), innerGap = unjoined(holes, inner);
    const missing = [...outlines, ...holes].filter(m=>!(m.geometry?.length >= 2)).length;
    const nested = members.filter(m=>m.type==='relation' && (!m.role || m.role==='inner' || m.role==='outer')).length;
    if (outerGap) counts.unjoinedOuterSegments = outerGap;
    if (innerGap) counts.unjoinedInnerSegments = innerGap;
    if (missing) counts.missingWays = missing;
    if (nested) counts.nestedBoundaries = nested;
  }
  if (!outer.length) return null;
  const shells = outer.map(unwrap).map(ring => ({...ringInfo(ring), holes: [], cuts: []}));
  const byArea = shells.toSorted((a, b) => a.area - b.area);
  for (const ring of inner.map(unwrap)) {
    const hole = ringInfo(ring);
    let found = false;
    for (const shell of byArea) {
      const fit = fitHole(shell, hole);
      if (!fit) continue;
      (fit.cut ? shell.cuts : shell.holes).push(fit.ring);
      found = true;
      break;
    }
    if (!found) counts.unassigned = (counts.unassigned || 0) + 1;
  }
  const polygons = shells.flatMap(({ring, holes, cuts}) => cuts.length
    ? polygonClipping.difference([ring, ...holes], ...cuts.map(cut => [cut]))
    : [[ring, ...holes]]);
  if (!polygons.length) return null;
  return polygons.length === 1 ? {type:'Polygon', coordinates:polygons[0]} : {type:'MultiPolygon', coordinates:polygons};
}

// Count each selected object once across the full snapshot, including
// objects for which no area could be built. As in the regional writer, a
// failed observation never replaces an earlier drawable copy. A conflicting
// line or explicit non-area withholds all copies from this build.
export function heritageInventory() {
  const records = new Map();
  return {
    observe(id, area, counts = {}) {
      const previous = records.get(id);
      if (previous?.counts.explicitNonArea) return;
      if (previous?.counts.linearWay && !counts.explicitNonArea) return;
      if (excluded(counts) || area || !previous?.area) records.set(id, {area, counts});
    },
    drawable(features) {
      return features.filter(f => !excluded(records.get(f.properties.id)?.counts));
    },
    summary() {
      const report = {selected:records.size, areas:0, waysWithoutArea:0, relationsWithoutArea:0,
        flaggedAreas:0, relations:[]};
      for (const [id,{area,counts}] of records) {
        if (counts.explicitNonArea) report.explicitNonAreas = (report.explicitNonAreas || 0) + 1;
        if (counts.linearWay) report.linearWays = (report.linearWays || 0) + 1;
        if (area) report.areas++;
        else if (id.startsWith('w')) report.waysWithoutArea++;
        else report.relationsWithoutArea++;
        if (!id.startsWith('r') || (area && !Object.keys(counts).length)) continue;
        const {unassigned,...details} = counts;
        if (unassigned) details.unassignedInnerRings = unassigned;
        if (area) report.flaggedAreas++;
        report.relations.push({id, area, ...details});
      }
      report.relations.sort((a,b)=>Number(a.id.slice(1))-Number(b.id.slice(1)));
      return report;
    },
  };
}

export function heritageFeatures(json, inventory) {
  // Overpass can return HTTP 200 with partial elements and a timeout remark.
  if (json?.remark || !Array.isArray(json?.elements)) throw new Error(`Incomplete heritage response: ${json?.remark || 'no elements array'}`);
  const features = [];
  for (const element of json.elements) {
    if (!heritageAreaType(element) || !element.tags) continue;
    const id = `${element.type[0]}${element.id}`, tags = element.tags;
    const registration = designation(tags.heritage);
    const kind = heritageKind(tags, registration);
    if (!kind) continue;
    const counts = {};
    const geometry = heritageGeometry(element, counts);
    inventory?.observe(id, Boolean(geometry), counts);
    if (!geometry) continue;
    const properties = {id, kind};
    if (registration === 'world_heritage') properties.world_heritage = true;
    for (const key of NAME_KEYS) if (tags[key]) properties[key] = tags[key];
    // The OSM id stays a property: vector tile feature ids must be integers.
    features.push({type:'Feature', properties, geometry, ...(counts.unassigned ? {unassignedInnerRings:counts.unassigned} : {})});
  }
  return features;
}

const BASE = 4096, FINE = 8192;
function area2(ring) {
  let a = 0;
  for (let i = 1; i < ring.length; i++) {
    const [x,y] = ring[i-1], [u,v] = ring[i];
    a += x*v - y*u;
  }
  return a;
}
// geojson-vt winds before rounding. A thin shell can collapse or even
// change sign afterwards. Work on one polygon at a time so an interior
// cannot silently become an exterior. Reject pinches and crossings.
function detailPolygon(feature) {
  const geometry = [];
  for (const ring of feature.geometry) {
    const r = ring.filter(([x,y],i) => !i || ring[i-1][0] !== x || ring[i-1][1] !== y);
    const a = area2(r);
    if (!a || r.at(-1)[0] !== r[0][0] || r.at(-1)[1] !== r[0][1] ||
        new Set(r.map(p => p.join(','))).size !== r.length-1) return;
    geometry.push((a > 0) === (geometry.length === 0) ? r : r.reverse());
  }
  const checked = polygonClipping.union(geometry);
  if (checked.length !== 1 || checked[0].length !== geometry.length ||
      checked[0].some((r,i) => area2(r) !== area2(geometry[i]))) return;
  return {...feature,geometry};
}

const indexAreas = (features,extent,zoom=HERITAGE_MAX_ZOOM,tolerance=2) => geojsonvt({type:'FeatureCollection',features}, {
  maxZoom:zoom, indexMaxZoom:zoom, indexMaxPoints:0,
  tolerance, extent, buffer:extent/64,
});
const encodeTile = (features,extent) => Buffer.from(vtpbf.fromGeojsonVt({[HERITAGE_LAYER]:{features}}, {version:2,extent}));

// Tiles for zooms 10–12. Keep the original grid wherever there is a
// drawable shell at z12. A different grid can also lose existing shapes.
export function heritageTiles(features, precision = {}) {
  const index = indexAreas(features,BASE);
  const missing = new Set(features.map(f => f.properties.id));
  for (const {z,x,y} of index.tileCoords) if (z === HERITAGE_MAX_ZOOM) {
    for (const f of index.getTile(z,x,y)?.features || []) {
      if (missing.has(f.tags.id) && f.geometry.some(r => area2(r) > 0)) missing.delete(f.tags.id);
    }
  }
  const detailed = features.filter(f => missing.has(f.properties.id)).flatMap(f =>
    f.geometry.type === 'Polygon' ? [f] :
      f.geometry.coordinates.map(coordinates => ({...f,geometry:{type:'Polygon',coordinates}})));
  const fine = detailed.length && indexAreas(detailed,FINE);
  const recovered = new Set();
  const tiles = new Map();
  for (const {z, x, y} of index.tileCoords) {
    if (z < HERITAGE_MIN_ZOOM) continue;
    const tile = index.getTile(z, x, y);
    if (!tile?.features.length) continue;
    const key = `${z}/${x}/${y}`;
    if (z !== HERITAGE_MAX_ZOOM || !tile.features.some(f => missing.has(f.tags.id))) {
      tiles.set(key,encodeTile(tile.features,BASE));
      continue;
    }
    const keep = tile.features.filter(f => !missing.has(f.tags.id));
    const add = (fine.getTile(z,x,y)?.features || []).map(detailPolygon).filter(Boolean);
    if (add.length) {
      for (const f of add) recovered.add(f.tags.id);
      // Both grids cover the same buffered tile. Scale existing vertices
      // exactly rather than projecting neighbouring areas a second time.
      const scaled = keep.map(f => ({...f,geometry:f.geometry.map(r => r.map(([x,y]) => [2*x,2*y]))}));
      tiles.set(key,encodeTile([...scaled,...add],FINE));
    } else if (keep.length) tiles.set(key,encodeTile(keep,BASE));
  }
  if (missing.size) Object.assign(precision, {zoom:HERITAGE_MAX_ZOOM,extent:FINE,
    recoveredAreas:recovered.size, unresolvedAreas:missing.size-recovered.size});
  // Overzooming a collapsed shell never restores it. Project only IDs
  // absent from the entire z12 result, directly from the input polygons.
  // Keep the old tiles and the ordinary source's overzoom unchanged.
  const small = detailed.filter(f => !recovered.has(f.properties.id));
  if (small.length) {
    const close = indexAreas(small,FINE,HERITAGE_DETAIL_ZOOM,0);
    const visible = new Set();
    for (const {z,x,y} of close.tileCoords) if (z === HERITAGE_DETAIL_ZOOM) {
      const add = (close.getTile(z,x,y)?.features || []).map(detailPolygon).filter(Boolean);
      if (!add.length) continue;
      for (const f of add) visible.add(f.tags.id);
      tiles.set(`${z}/${x}/${y}`,encodeTile(add,FINE));
    }
    precision.detail = {zoom:HERITAGE_DETAIL_ZOOM, extent:FINE, recoveredAreas:visible.size,
      unresolvedAreas:precision.unresolvedAreas-visible.size};
  }
  return tiles;
}

// Bundles of the tiles above: bundle path (zoom/x/y) to gzip-compressed bytes.
export function heritageBundles(tiles, zoom = HERITAGE_BUNDLE_ZOOM) {
  const groups = new Map();
  for (const [key, data] of tiles) {
    const [z, x, y] = key.split('/').map(Number), bundle = bundleKey(z, x, y, zoom);
    if (!bundle) throw new Error(`Tile ${key} is above the bundle zoom ${zoom}`);
    if (!groups.has(bundle)) groups.set(bundle, []);
    groups.get(bundle).push([key, data]);
  }
  const bundles = new Map();
  for (const [bundle, entries] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    bundles.set(`${zoom}/${bundle}`, gzipSync(encodeBundle(entries.sort(([a], [b]) => a.localeCompare(b))), {level:9}));
  }
  return bundles;
}

// What to do after a failed Overpass request (attempt counts from 0): wait
// HERITAGE_RETRY_DELAYS[attempt] and try again, split the region into
// quarters, or give up. Only failures of the request itself are retried, as
// the builder labels them: `Network:` (no response), `Invalid response:` (a
// cut-off body), `Incomplete heritage response:` (an Overpass remark) and
// HTTP 5xx or 429. A region is split only when its query was too large: it
// timed out or ran out of memory on the server. A local client deadline is
// not evidence that the server executed the query. As in #331, a server that
// gives no answer, cuts a body off or keeps failing says nothing about the
// region's size, and splitting it during an outage only sends more requests
// (2026-11-03: each failing region became four, each retried again). So such
// a failure that outlasts the retries fails the run: nothing is published,
// the previous snapshot stays, and the next run asks again. Anything else (a
// rejected query, the download budget, a local error) fails at once.
// The regions to fetch: those the previous complete snapshot covered (its
// manifest's coverage), so a region once split for exceeding the server's
// limits is asked for in its parts, not whole again every month. Coverage
// that does not tile the world exactly falls back to the 45-degree grid.
export function heritageRegions(previousCoverage) {
  const boxes = Array.isArray(previousCoverage) ? previousCoverage.map(row => row?.bbox) : [];
  if (boxes.length > 4096 || !tilesWorld(boxes)) return worldRegions(45);
  return boxes.map(box => [...box]);
}
// A region's split depth below the 45-degree grid.
export const heritageDepth = box => regionDepth(box, 45);

export const HERITAGE_RETRY_DELAYS = [30000, 60000, 120000];
export function heritageFailure(failure, attempt, depth, maxDepth = 6) {
  const message = typeof failure === 'string' ? failure : failure.message;
  const detail = typeof failure === 'string' ? failure : failure.responseBody ?? message;
  const status = Number(/^HTTP (\d+):/.exec(message)?.[1]);
  const request = /^(Network|Invalid response|Incomplete heritage response):/.test(message);
  // An executed query that ran out of time or memory, reported in a remark or
  // an HTTP 5xx body ("runtime error: Query timed out ...", "... out of
  // memory"). Retrying it would run the same heavy query again. A client
  // deadline, admission error ("Gateway timeout") or server fault
  // ("runtime error: open64", including dispatcher timeout) is retried.
  const tooHeavy = /runtime error:\s*Query\b[^]*?(timed? ?out|out of memory)/i.test(detail);
  if ((request || status >= 500) && tooHeavy) return depth < maxDepth ? 'split' : 'fail';
  if (!request && !(status >= 500 || status === 429)) return 'fail';
  return attempt < HERITAGE_RETRY_DELAYS.length ? 'retry' : 'fail';
}
