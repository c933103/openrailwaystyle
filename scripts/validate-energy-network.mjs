// Validate an optional published snapshot before adding it to the site.
import {readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {energySources,energyManifest,energyBundleLookup} from './energy-network-schema.mjs';
import {ENERGY_BUNDLE_LIMIT,energyBundlePaths} from './energy-partitions.mjs';
import {decodeBundle} from '../styles/tile-bundles.mjs';
export async function validateEnergyNetwork(root,{onTile}={}) {
 const manifest=JSON.parse(await readFile(join(root,'manifest.json')));
 if(!energyManifest(manifest)||!manifest.selectionFilters?.region||!manifest.selectionFilters?.gap)throw new Error('Incomplete energy network manifest');
 const sources=energySources(manifest.schema);
 let count=0,bytes=0,childBundles=0,tileCount=0,largest=0;
 for(const [tier,{bundleZoom:zoom,minzoom,maxzoom}] of Object.entries(sources)){
  const index=JSON.parse(await readFile(join(root,tier,'index.json')));
  const locate=energyBundleLookup(index,sources[tier],manifest.schema);
  if(tier==='equipment'&&!index.bundles.length&&!index.children?.length)throw new Error('Missing energy equipment');
  childBundles+=index.children?.length??0;
  for(const key of energyBundlePaths(index,zoom)){
   const file=join(root,tier,key+'.bundle.gz'),size=(await stat(file)).size;
   if(size>=ENERGY_BUNDLE_LIMIT)throw new Error('Energy bundle exceeds 350 KB');
   const tiles=decodeBundle(gunzipSync(await readFile(file)));
   if(!tiles.size)throw new Error('Empty energy bundle');
   for(const coordinate of tiles.keys()){
    const [z,x,y]=coordinate.split('/').map(Number);
    if(z<minzoom||z>maxzoom||x>=2**z||y>=2**z||locate(z,x,y)!==key)throw new Error('Energy tile outside bundle');
    onTile?.(z,x,y,tiles.get(coordinate));
   }
   count++;bytes+=size;tileCount+=tiles.size;largest=Math.max(largest,size);
  }
 }
 if(count!==manifest.bundles||bytes!==manifest.bytes||!count)throw new Error('Energy bundle count or size mismatch');
 if(manifest.schema>=3&&((manifest.schema===3&&!childBundles)||childBundles!==manifest.childBundles||
    largest!==manifest.largestBundleBytes||tileCount!==manifest.tiles))throw new Error('Energy partition count or size mismatch');
 return manifest;
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href)await validateEnergyNetwork(process.argv[2]);
