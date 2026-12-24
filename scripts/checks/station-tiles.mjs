// Only the fixture's explicitly populated coordinates can return a tile.
import {createHash} from 'node:crypto';
import {encodeBundle} from '../../styles/tile-bundles.mjs';
import {gzipSync} from 'node:zlib';
import {COVERAGE_BYTES, stationTileOffset} from '../../styles/station-tiles.mjs';

export function stationTileFixture(index, entries, manifest=null) {
  const generation = '1'.repeat(64);
  const bits = Buffer.alloc(COVERAGE_BYTES), tiles = new Map();
  for (const [key, data] of entries) {
    const i = stationTileOffset(...key.split('/').map(Number));
    bits[i >> 3] |= 1 << (i & 7);
    tiles.set(`tiles/${generation}/${key}.pbf.gz`, gzipSync(data));
  }
  const layout={generation,coverage:bits.toString('base64')};
  if(!manifest)return {index:{...index,tilesV1:layout},tiles};
  const sha=b=>createHash('sha256').update(b).digest('hex'),digests={},sha256Atb1={};
  for(const parent of index.bundles){
    const members=[...entries].filter(([key])=>{const [z,x,y]=key.split('/').map(Number);return `${x>>(z-3)}/${y>>(z-3)}`===parent;});
    const table=Buffer.from(JSON.stringify(Object.fromEntries(members.map(([k,v])=>[k,sha(v)])))+'\n');
    digests[parent]=sha(table);sha256Atb1[parent]=sha(encodeBundle(members));
    tiles.set(`tiles/${generation}/digests/${parent}.json`,table);
  }
  const bound={...index,tilesV1:{...layout,digests}},indexBytes=Buffer.from(JSON.stringify(bound)+'\n');
  const sha256Index=sha(indexBytes);
  return {index:bound,tiles,indexBytes,indexPath:'indexes/'+sha256Index+'.json',manifest:{...manifest,memberIdentity:{version:1,sha256Index,sha256Atb1}}};
}
