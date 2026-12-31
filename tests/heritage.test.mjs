import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {heritageQuery, heritageFeatures, heritageGeometry, heritageKind, heritageTiles, heritageBundles, heritageFailure, HERITAGE_RETRY_DELAYS, NAME_KEYS, HERITAGE_LAYER, HERITAGE_BUNDLE_ZOOM} from '../scripts/heritage-data.mjs';
import {gunzipSync} from 'node:zlib';
import {decodeBundle, bundleKey} from '../styles/tile-bundles.mjs';
import {writeHeritageSnapshot} from '../scripts/heritage-files.mjs';

const way = (id, coordinates, tags) => ({type:'way', id, tags, geometry:coordinates.map(([lon, lat]) => ({lon, lat}))});
const square = (west, south, size) => [[west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south]];

test('the query asks for areas of every historic kind, with relation members', () => {
  const query = heritageQuery([40, 10, 45, 15]);
  for (const filter of ['historic~"^(archaeological_site|battlefield|district)$"', 'protect_class=22', 'heritage']) {
    assert.ok(query.includes(`way[${filter}](40,10,45,15)`), filter);
    assert.ok(query.includes(`rel[${filter}][type~"^(multipolygon|boundary)$"](40,10,45,15)`), filter);
  }
  // "out tags" would drop the relation members that carry the geometry.
  assert.match(query, /;out geom;$/);
});

test('kinds follow the historic tag first, then World Heritage, then the protection class', () => {
  assert.equal(heritageKind({historic:'archaeological_site', heritage:'1'}), 'archaeological_site');
  assert.equal(heritageKind({historic:'district'}), 'historic_district');
  assert.equal(heritageKind({historic:'battlefield'}), 'battlefield');
  assert.equal(heritageKind({heritage:'1', historic:'monument'}), 'world_heritage');
  assert.equal(heritageKind({protect_class:'22'}), 'cultural_protected_area');
});

test('features keep the OSM id, kind and only the names the map can show', () => {
  const [feature] = heritageFeatures({elements:[way(5, square(12, 41, .01), {historic:'archaeological_site', heritage:'1', name:'Forum', 'name:en':'Forum', 'name:zh-Hant':'廣場', 'name:xx':'skip', wikidata:'Q1'})]});
  assert.deepEqual(feature.properties, {id:'w5', kind:'archaeological_site', world_heritage:true, name:'Forum', 'name:en':'Forum', 'name:zh-Hant':'廣場'});
  assert.equal(feature.id, undefined, 'vector tile feature ids must be integers');
  assert.ok(NAME_KEYS.includes('name:ja') && NAME_KEYS.includes('name:zh-Hans') && !NAME_KEYS.includes('name:xx'));
});

test('open ways, nodes and relations without closed rings are skipped', () => {
  const features = heritageFeatures({elements:[
    way(1, [[0, 0], [1, 0], [1, 1], [0, 1]], {historic:'district'}),
    {type:'node', id:2, lat:0, lon:0, tags:{historic:'archaeological_site'}},
    {type:'relation', id:3, tags:{type:'boundary', historic:'district'}, members:[{type:'way', role:'outer', geometry:[{lon:0, lat:0}, {lon:1, lat:0}]}]},
  ]});
  assert.deepEqual(features, []);
});

test('an incomplete Overpass response is refused', () => {
  assert.throws(() => heritageFeatures({remark:'runtime error: Query timed out', elements:[]}), /timed out/);
  assert.throws(() => heritageFeatures({}), /no elements/);
});

test('multipolygon rings are joined from member ways and holes go to the part around them', () => {
  const ring = square(0, 0, 1), far = square(5, 5, 1), hole = square(.25, .25, .5);
  const geometry = heritageGeometry({type:'relation', id:9, members:[
    {type:'way', role:'outer', geometry:ring.slice(0, 3).map(([lon, lat]) => ({lon, lat}))},
    {type:'way', role:'outer', geometry:ring.slice(2).map(([lon, lat]) => ({lon, lat}))},
    {type:'way', role:'outer', geometry:far.map(([lon, lat]) => ({lon, lat}))},
    {type:'way', role:'inner', geometry:hole.map(([lon, lat]) => ({lon, lat}))},
    {type:'way', role:'inner', geometry:square(20, 20, 1).map(([lon, lat]) => ({lon, lat}))},
  ]});
  assert.equal(geometry.type, 'MultiPolygon');
  assert.deepEqual(geometry.coordinates.map(polygon => polygon.length), [2, 1], 'one hole in the first part; the stray inner ring is dropped');
  assert.deepEqual(geometry.coordinates[0][1], hole);
});

test('only boundary ways define the footprint of a historic area', () => {
  const member = (role, coords) => ({type:'way', role, geometry:way(1, coords).geometry});
  const outer = square(0, 0, 1), hole = square(.25, .25, .5);
  for (const type of ['boundary', 'multipolygon']) {
    const tags = {type, historic:'district'};
    const other = ['label', 'subarea', 'contributing resource', 'part', 'place_of_worship', 'unknown']
      .map((role, i) => member(role, square(2 + i, 2, .25)));
    const relation = {type:'relation', id:42, tags, members:[...other, member('inner', hole)]};
    assert.deepEqual(heritageFeatures({elements:[relation]}), [], 'no boundary');
    for (const role of ['outer', '', undefined]) {
      const members = [...relation.members, member(role, outer)];
      const [feature] = heritageFeatures({elements:[{...relation, members}]});
      assert.deepEqual(feature.geometry, {type:'Polygon', coordinates:[outer, hole]});
    }
  }
});

test('a non-boundary way cannot complete or divert an open heritage ring', () => {
  const ring = square(0, 0, 1);
  const start = {...way(1, ring.slice(0, 3)), role:'outer'};
  const end = {...way(2, ring.slice(2)), role:''};
  const label = {...way(3, [ring[2], [4, 4], ring[0]]), role:'label'};
  const shape = members => heritageGeometry({type:'relation', members});
  assert.equal(shape([start, label]), null);
  assert.deepEqual(shape([start, label, end]), {type:'Polygon', coordinates:[ring]});
});

test('an area across the antimeridian stays one shape', () => {
  const geometry = heritageGeometry(way(7, [[179.5, 0], [-179.5, 0], [-179.5, 1], [179.5, 1], [179.5, 0]], {heritage:'1'}));
  const lons = geometry.coordinates[0].map(([lon]) => lon);
  assert.ok(Math.max(...lons) - Math.min(...lons) < 2, JSON.stringify(lons));
});

test('tiles cover zooms 10 to 12 in one named layer with the feature properties', () => {
  const features = heritageFeatures({elements:[way(5, square(12.48, 41.89, .005), {historic:'archaeological_site', name:'Forum'})]});
  const tiles = heritageTiles(features);
  assert.deepEqual([...new Set([...tiles.keys()].map(key => Number(key.split('/')[0])))].sort(), [10, 11, 12]);
  const key = [...tiles.keys()].find(k => k.startsWith('12/'));
  const layer = new VectorTile(new Pbf(tiles.get(key))).layers[HERITAGE_LAYER];
  assert.equal(layer.length, 1);
  assert.deepEqual(layer.feature(0).properties, {id:'w5', kind:'archaeological_site', name:'Forum'});
  assert.equal(layer.feature(0).type, 3);
});

// Sub-grid offsets within a known z12 tile, in unscaled 4096 units.
function positions(points, offset = 200) {
  return points.map(([x,y]) => {
    const n = 2**12 * 4096;
    return [360*(offset+x)/n, -180/Math.PI*Math.atan(Math.sinh(2*Math.PI*(offset+y)/n))];
  });
}
const tiny = (id,points,offset) => way(id,positions(points,offset),{historic:'archaeological_site',name:'Site '+id});
const decode = (tiles,key='12/2048/2048') => new VectorTile(new Pbf(tiles.get(key))).layers[HERITAGE_LAYER];
const xy = (layer,i) => layer.feature(i).loadGeometry().map(r => r.map(({x,y}) => [x,y]));
test('restore a rounded-away site without moving a neighbouring site or altering the lower zooms', () => {
  const site = tiny(1,square(.1,.1,.3));
  const neighbour = tiny(2,square(.45,.45,.1),220); // valid at 4096, empty at 8192
  const district = tiny(3,square(50,50,15));
  const before = heritageTiles(heritageFeatures({elements:[neighbour,district]}));
  const precision = {};
  const after = heritageTiles(heritageFeatures({elements:[site,neighbour,district]}),precision);
  assert.deepEqual(precision,{zoom:12,extent:8192,recoveredAreas:1,unresolvedAreas:0});
  for (const [key,data] of before) if (!key.startsWith('12/')) assert.deepEqual(after.get(key),data);
  const a = decode(before), b = decode(after);
  assert.equal(a.extent,4096);
  assert.equal(b.extent,8192);
  assert.equal(b.length,3);
  for (let i=0; i<a.length; i++) {
    assert.deepEqual(b.feature(i).properties,a.feature(i).properties);
    assert.deepEqual(xy(b,i),xy(a,i).map(r => r.map(([x,y]) => [2*x,2*y])));
  }
  assert.equal(b.feature(2).properties.id,'w1');
  assert.deepEqual(xy(b,2),[[[400,400],[401,400],[401,401],[400,401],[400,400]]]);
});

test('the fine grid rejects collapsed or pinched rings and preserves eligible island parts', () => {
  const pinched = [[0,0],[.4,0],[.4,.4],[.04,.04],[0,-.4],[0,0]];
  const unavailable = tiny(4,square(.1,.1,.03));
  const islands = {type:'Feature',properties:{id:'r7',kind:'battlefield'},
    geometry:{type:'MultiPolygon',coordinates:[[positions(square(.1,.1,.3),240)],[positions(pinched,270)]]}};
  const precision = {};
  const layer = decode(heritageTiles([...heritageFeatures({elements:[unavailable,tiny(5,pinched)]}),islands],precision));
  assert.deepEqual(precision,{zoom:12,extent:8192,recoveredAreas:1,unresolvedAreas:2,
    detail:{zoom:18,extent:8192,recoveredAreas:1,unresolvedAreas:1}});
  assert.equal(layer.length,1);
  assert.equal(layer.feature(0).properties.id,'r7');
  assert.equal(xy(layer,0).length,1);
  assert.equal(xy(layer,0)[0].length,5);
});

test('close tiles retain the original small polygon, holes and names without duplicating overzoomed areas', async () => {
  const footprint = {type:'Feature',properties:{id:'r3',kind:'archaeological_site',name:'Site','name:de':'Stätte'},
    geometry:{type:'Polygon',coordinates:[positions(square(.02,.02,.19)),positions(square(.07,.07,.06))]}};
  const unresolved = tiny(6,square(.02,.02,.00001),230);
  const previous = heritageFeatures({elements:[tiny(7,square(.1,.1,.3),240),tiny(8,square(.1,.1,10),300)]});
  const features = [...previous,footprint,...heritageFeatures({elements:[unresolved]})];
  const files = new Map();
  const manifest = await writeHeritageSnapshot('out',features,{head:{complete:true},tail:{}},
    {mkdir:async()=>{},rm:async()=>{},writeFile:async(path,data)=>files.set(path,data)});
  const index = JSON.parse(files.get('out/index.json'));
  const [key] = index.detailTiles;
  assert.deepEqual(index.detailTiles,['18/131075/131075']);
  assert.equal(manifest.maxzoom,18);
  assert.equal(index.maxzoom,18);
  assert.deepEqual(manifest.precision.detail,{zoom:18,extent:8192,recoveredAreas:1,unresolvedAreas:1});
  const tiles = new Map(decodeBundle(gunzipSync(files.get('out/8/128/128.bundle.gz'))));
  for (const [k,data] of heritageTiles(previous)) assert.deepEqual(Buffer.from(tiles.get(k)),data,k);
  const layer = decode(tiles,key);
  assert.equal(layer.length,1);
  assert.equal(layer.extent,8192);
  assert.deepEqual(layer.feature(0).properties,footprint.properties);
  assert.equal(layer.feature(0).toGeoJSON(131075,131075,18).geometry.coordinates.length,2);
  assert.deepEqual(xy(layer,0).map(r=>r.length),[5,5]);
});

test('the detailed source and its layers preserve ordinary placement, settings, filters and paint', async () => {
  const style = JSON.parse(await readFile(new URL('../styles/world.style.json', import.meta.url), 'utf8'));
  assert.deepEqual(style.sources.heritageDetail,{...style.sources.heritageAreas,minzoom:18,maxzoom:18});
  const ordinary = style.layers.filter(layer => layer.source === 'heritageAreas');
  const detail = style.layers.filter(layer => layer.source === 'heritageDetail');
  assert.deepEqual(detail,ordinary.map(layer=>({...layer,source:'heritageDetail',minzoom:18,
    id:layer.id.replace('heritage-','heritage-detail-')})));
  assert.deepEqual(detail.map(layer=>style.layers[style.layers.indexOf(layer)-1].id),[
    'context-constraints-religious-area','context-constraints-religious-edge','context-constraints-indigenous-area-label']);
});

test('the map reads the snapshot through its own tile protocol, localized and drawn with the basemap', async () => {
  const style = JSON.parse(await readFile(new URL('../styles/world.style.json', import.meta.url), 'utf8'));
  assert.deepEqual(style.sources.heritageAreas.tiles, ['heritagetiles://{z}/{x}/{y}']);
  const layers = style.layers.filter(layer => layer.source === 'heritageAreas');
  assert.deepEqual(layers.map(layer => layer.id), ['context-constraints-heritage-area', 'context-constraints-heritage-edge', 'context-constraints-heritage-area-label']);
  for (const layer of layers) {
    assert.equal(layer['source-layer'], HERITAGE_LAYER);
    assert.equal(layer.metadata['atlas:base-map'], true);
    assert.deepEqual(layer.metadata['atlas:settings'], ['constraints']);
  }
  assert.equal(layers[2].metadata['atlas:localize'], true);
  const app = await readFile(new URL('../styles/app.mjs', import.meta.url), 'utf8');
  assert.match(app, /addProtocol\('heritagetiles'/);
  assert.match(app, /createBundleReader\(\{root:new URL\('\.\/data\/heritage\/'/);
  assert.match(app, /heritageAreas\.tiles = \[`heritagetiles:\/\/\{z\}\/\{x\}\/\{y\}\?lang=\$\{settings\.language\}`\]/);
});

test('tiles are published in zoom-8 bundles that hold every tile unchanged', () => {
  const features = heritageFeatures({elements:[way(5, square(12.48, 41.89, .005), {historic:'archaeological_site', name:'Forum'}), way(6, square(-0.12, 51.5, .004), {historic:'district', name:'Old Town'})]});
  const tiles = heritageTiles(features), bundles = heritageBundles(tiles);
  assert.equal(HERITAGE_BUNDLE_ZOOM, 8);
  assert.ok(bundles.size < tiles.size, `${bundles.size} bundles for ${tiles.size} tiles`);
  const unpacked = new Map();
  for (const [path, data] of bundles) {
    assert.match(path, /^8\/\d+\/\d+$/);
    for (const [key, bytes] of decodeBundle(gunzipSync(data))) {
      const [z, x, y] = key.split('/').map(Number);
      assert.equal(`8/${bundleKey(z, x, y, 8)}`, path, `${key} sits in its own bundle`);
      unpacked.set(key, Buffer.from(bytes));
    }
  }
  assert.deepEqual([...unpacked.keys()].sort(), [...tiles.keys()].sort());
  for (const [key, data] of tiles) assert.ok(unpacked.get(key).equals(Buffer.from(data)), key);
});

test('a failing Overpass server is retried, then the run fails; only a query too large is split', () => {
  // The message of run 37254966281, where one region failed three times. A
  // busy or unreachable server says nothing about a region's size, so its
  // region is not split (#331's rule): after the retries the run fails and
  // the previous snapshot stays.
  const busy = 'HTTP 504: OSM3S Response The data included in this document is from www.openstreetmap.org. Error : runtime error: open64: 0 Succes';
  for (let attempt = 0; attempt < HERITAGE_RETRY_DELAYS.length; attempt++) assert.equal(heritageFailure(busy, attempt, 0), 'retry');
  assert.equal(heritageFailure(busy, HERITAGE_RETRY_DELAYS.length, 0), 'fail');
  assert.equal(heritageFailure(busy, HERITAGE_RETRY_DELAYS.length, 6), 'fail');
  assert.equal(heritageFailure('HTTP 429: Too Many Requests', 0, 0), 'retry');
  assert.equal(heritageFailure('HTTP 429: Too Many Requests', HERITAGE_RETRY_DELAYS.length, 0), 'fail', 'a lasting rate limit is not split into more requests');
  for (let attempt = 0; attempt < HERITAGE_RETRY_DELAYS.length; attempt++) assert.equal(heritageFailure('Network: fetch failed', attempt, 2), 'retry');
  assert.equal(heritageFailure('Network: fetch failed', HERITAGE_RETRY_DELAYS.length, 2), 'fail', 'no response at all is an outage, not a size');
  assert.equal(heritageFailure('Invalid response: Unexpected end of JSON input', HERITAGE_RETRY_DELAYS.length, 0), 'fail', 'nor is a cut-off body');
  assert.equal(heritageFailure('Invalid response: Unexpected end of JSON input', 0, 0), 'retry', 'a cut-off body');
  assert.equal(heritageFailure('Incomplete heritage response: runtime error: Query timed out in "query" at line 1 after 301 seconds.', 0, 0), 'split');
  for (const message of ['Network: The operation was aborted due to timeout', 'Network: Connection timeout']) {
    for (const depth of [0, 6]) {
      for (let attempt = 0; attempt < HERITAGE_RETRY_DELAYS.length; attempt++) assert.equal(heritageFailure(message, attempt, depth), 'retry', 'a client timeout is not proof of query execution');
      assert.equal(heritageFailure(message, HERITAGE_RETRY_DELAYS.length, depth), 'fail');
    }
  }
  assert.equal(heritageFailure('HTTP 504: Gateway timeout', 0, 0), 'retry', 'an admission error saying timeout did not run the query');
  assert.equal(heritageFailure('HTTP 504: OSM3S Response Error : runtime error: Query timed out in "query" at line 1 after 301 seconds.', 0, 0), 'split', 'an executed query that timed out, reported as HTTP 504');
  assert.equal(heritageFailure('HTTP 504: OSM3S Response Error : runtime error: Query run out of memory using about 2048 MB of RAM.', 0, 0), 'split');
  assert.equal(heritageFailure('Incomplete heritage response: runtime error: Query ran out of memory in "query" at line 1.', 0, 0), 'split');
  assert.equal(heritageFailure('HTTP 400: parse error', 0, 0), 'fail');
  assert.equal(heritageFailure('Historic area download budget exceeded', 0, 0), 'fail');
  assert.equal(heritageFailure("ENOSPC: no space left on device, open '.snapshot-cache/heritage-v2-0_0_45_45.json'", 0, 0), 'fail', 'a local error is not retried or split');
  assert.equal(heritageFailure('Cannot read properties of undefined', 3, 0), 'fail');
  assert.ok(HERITAGE_RETRY_DELAYS.reduce((a, b) => a + b) >= 180000, 'a busy server gets minutes, not seconds, before the region is split');
});

const site = (outers, holes) => ({
  type: 'relation', id: 21, tags: {type:'multipolygon', historic: 'archaeological_site'},
  members: [...outers.map(coords => ({...way(1, coords), role: 'outer'})), ...holes.map(coords => ({...way(2, coords), role: 'inner'}))],
});

test('a point contact can start an inner ring in either direction', () => {
  const shell = square(0, 0, 6), hole = [[6, 3], [4, 4], [4, 2], [6, 3]];
  for (const ring of [hole, hole.toReversed(), [hole[1], hole[2], hole[0], hole[1]]]) {
    assert.deepEqual(heritageGeometry(site([shell], [ring])).coordinates, [shell, ring]);
  }
});

test('an island owns its inner ring regardless of winding, member order or larger enclosing shells', () => {
  const land = square(0, 0, 12), lake = square(2, 2, 8), island = square(4, 4, 4), pond = square(5, 5, 1);
  for (const order of [[land, island], [island, land]]) {
    const geometry = heritageGeometry(site(order, [pond, lake.toReversed()]));
    assert.equal(geometry.type, 'MultiPolygon');
    assert.deepEqual(geometry.coordinates, order.map(outer => [outer, outer === land ? lake.toReversed() : pond]));
  }
});

test('a concave shell cannot claim a ring that crosses outside between interior vertices', () => {
  const concave = [[0,0],[6,0],[6,6],[4,6],[4,2],[2,2],[2,6],[0,6],[0,0]];
  const across = [[1,3],[5,3],[5,5],[1,5],[1,3]];
  const [f] = heritageFeatures({elements: [site([concave], [across, square(6, 1, 2), square(.5, .5, .25)])]});
  assert.equal(f.unassignedInnerRings, 2);
  assert.deepEqual(f.geometry.coordinates, [concave, square(.5, .5, .25)]);
  assert.equal(f.properties.unassignedInnerRings, undefined);
});

test('a shared boundary becomes an indentation instead of an interior overlapping the edge', () => {
  const shell = square(0, 0, 5), notch = square(3, 1, 2);
  const f = heritageGeometry(site([shell], [notch]));
  assert.equal(f.type, 'Polygon');
  assert.deepEqual(f.coordinates, [[[0,0],[5,0],[5,1],[3,1],[3,3],[5,3],[5,5],[0,5],[0,0]]]);
});

test('a hole and its shell may start on opposite sides of the antimeridian', () => {
  const shell = [[179,0],[-179,0],[-179,2],[179,2],[179,0]];
  const hole = [[-179.5,.5],[179.5,.5],[179.5,1.5],[-179.5,1.5],[-179.5,.5]];
  const f = heritageGeometry(site([shell], [hole]));
  assert.deepEqual(f.coordinates[1], [[180.5,.5],[179.5,.5],[179.5,1.5],[180.5,1.5],[180.5,.5]]);
});

test('the publication counts unassigned closed holes on selected areas and leaves feature labels alone', async () => {
  const {writeHeritageSnapshot} = await import('../scripts/heritage-files.mjs');
  const features = heritageFeatures({elements: [
    site([square(12, 43, .01)], [square(13, 43, .01), square(14, 43, .01)]),
    site([], [square(12, 44, .01)]),
  ]});
  assert.equal(features.length, 1);
  const files = new Map();
  const result = await writeHeritageSnapshot('out', features, {head: {}, tail: {}}, {
    mkdir: async () => {}, rm: async () => {}, writeFile: async (path, data) => files.set(path, data),
  });
  assert.equal(result.areas, 1);
  assert.equal(JSON.parse(files.get('out/manifest.json')).unassignedInnerRings, 2);
  assert.deepEqual(features[0].properties, {id:'r21', kind:'archaeological_site'});
});
