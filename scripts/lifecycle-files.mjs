// The worldwide lifecycle snapshot, written the same way whether its ways came
// from Overpass (build-snapshot.mjs) or from the Geofabrik extracts
// (build-extract-lifecycle.mjs): manifest.json, the ODbL source table
// lifecycle.geojson.gz, and tiles.jsonl (zoom 5–10, one gzipped vector tile
// per line), which scripts/pack-snapshot.py packs into lifecycle.pmtiles.
import {writeFile, mkdir} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {once} from 'node:events';
import {gzipSync} from 'node:zlib';
import geojsonvt from 'geojson-vt';
import {encodeLifecycleTile, lifecycleDetail, BASE_EXTENT, FINE_EXTENT, DETAIL_ZOOM} from './lifecycle-tile.mjs';
import '../styles/pbf-utf8.mjs'; // names beyond U+1FFFF intact
import {STATES} from './lifecycle.mjs';

// The regression the site's data check reads: 남부내륙선 (the Southern
// Inland Line in Korea) present and spanning more than a degree.
export function lifecycleRegression(features) {
  const nambu = features.filter(f => /남부내륙/.test(f.properties.name));
  if (!nambu.length) throw new Error('Regression: 남부내륙선 missing from worldwide snapshot');
  const coordinates = nambu.flatMap(f => f.geometry.type==='LineString' ? f.geometry.coordinates : f.geometry.coordinates.flat());
  const bbox = [Math.min(...coordinates.map(p=>p[0])), Math.min(...coordinates.map(p=>p[1])), Math.max(...coordinates.map(p=>p[0])), Math.max(...coordinates.map(p=>p[1]))];
  if (bbox[3]-bbox[1] < 1) throw new Error('Regression: 남부내륙선 extent appears incomplete');
  return {name:'남부내륙선',ways:nambu.length,bbox,ids:nambu.map(f=>f.id)};
}

export const stateCounts = features => Object.fromEntries([...STATES,'former'].map(s=>[s,features.filter(f=>f.properties.state===s).length]));

// Return the tile count. Report input path precision separately from tile
// presence, since buffering can repeat a path in neighbouring tiles.
export async function writeLifecycleSnapshot(dir, data, manifest, detail = lifecycleDetail(data)) {
  await mkdir(dir, {recursive:true});
  await writeFile(`${dir}/manifest.json`, JSON.stringify({...manifest,...detail.metadata},null,2)+'\n');
  // Source dump makes the derived ODbL database reusable independently of renderer.
  await writeFile(`${dir}/lifecycle.geojson.gz`,gzipSync(JSON.stringify(data)));
  const options = {maxZoom:DETAIL_ZOOM,indexMaxZoom:4,indexMaxPoints:100000,tolerance:1,extent:BASE_EXTENT,buffer:128};
  const index = geojsonvt(data,options);
  const ratio = FINE_EXTENT / BASE_EXTENT;
  const fine = detail.data.features.length ? geojsonvt(detail.data,{
    ...options, extent:FINE_EXTENT, tolerance:options.tolerance*ratio, buffer:options.buffer*ratio,
  }) : null;
  const stream=createWriteStream(`${dir}/tiles.jsonl`); let tileCount=0;
  async function visit(z,x,y) {
    const tile=index.getTile(z,x,y);
    // Short lines can be simplified away at this zoom and visible in a
    // child. Only prune tiles with no input features before simplification.
    if (!tile?.numFeatures) return;
    const extra = z===DETAIL_ZOOM ? fine?.getTile(z,x,y) : null;
    const encoded = z>=5 && (tile.features.length || extra?.features.length) ? encodeLifecycleTile(tile,extra) : null;
    if(encoded) {
      const bytes=gzipSync(encoded);
      if(!stream.write(JSON.stringify([z,x,y,bytes.toString('base64')])+'\n')) await once(stream,'drain');
      tileCount++;
    }
    // geojson-vt caches every transformed tile. This depth-first walk
    // encodes it once. Children use the original source geometry until
    // subdivision finishes, never the parent's transformed features.
    tile.features.length = 0;
    if (extra) {
      extra.features.length = 0;
      extra.source = null; // fine tiles are read only at the final zoom
    }
    if(z<DETAIL_ZOOM) for(let dy=0;dy<2;dy++) for(let dx=0;dx<2;dx++) await visit(z+1,x*2+dx,y*2+dy);
    tile.source = null;
  }
  await visit(0,0,0); stream.end(); await once(stream,'finish');
  return tileCount;
}
