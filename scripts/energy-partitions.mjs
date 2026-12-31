// Split packed tiles at quadtree boundaries, never inside a vector tile.
// Keep the ordinary bundle (including its original compressed bytes) when
// it already fits. A large individual tile still vetoes the entire build.
import {gzipSync,gunzipSync} from 'node:zlib';
import {bundleKey,decodeBundle,encodeBundle} from '../styles/tile-bundles.mjs';

export const ENERGY_BUNDLE_LIMIT=350000;

export function* partitionEnergyBundle(root,packed) {
  if(packed.length<ENERGY_BUNDLE_LIMIT){yield [root,packed];return;}
  const zoom=Number(root.split('/')[0]);
  const tiles=decodeBundle(gunzipSync(packed));
  const groups=new Map();
  for(const [key,data] of tiles) {
    const [z,x,y]=key.split('/').map(Number);
    if(zoom+'/'+bundleKey(z,x,y,zoom)!==root)throw new Error('Energy tile outside parent bundle');
    // One local tile can stay at the existing path. A subtree may have
    // descendants but no geometry visible at its own root zoom.
    const child=z===zoom?root:(zoom+1)+'/'+bundleKey(z,x,y,zoom+1);
    if(!groups.has(child))groups.set(child,[]);
    groups.get(child).push([key,data]);
  }
  if(!groups.size)throw new Error('Empty energy bundle');
  for(const [key,parts] of groups) {
    const body=gzipSync(encodeBundle(parts),{level:9});
    if(body.length<ENERGY_BUNDLE_LIMIT)yield [key,body];
    else if(parts.length===1)throw new Error('Energy tile exceeds 350 KB at '+parts[0][0]+' ('+body.length+' bytes)');
    else yield* partitionEnergyBundle(key,body);
  }
}

// Tier indexes retain the original x/y keys at the base zoom. Only the
// smaller spatial partitions need a full z/x/y key.
export function* energyBundlePaths(index,zoom) {
  for(const key of index.bundles)yield zoom+'/'+key;
  yield* index.children??[];
}
