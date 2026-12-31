// Optional energy-context snapshot. No acquisition and no deployment cutover:
// this reads the shared, complete Geofabrik+gap assembly only.
import {access,mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createWriteStream} from 'node:fs';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';
import {checkAssembly,coversWorld} from './build-extract-branch-lines.mjs';
import {currentFilter} from './extract-release.mjs';
import {readElements} from './extract-elements.mjs';
import {osmiumSubset} from './build-extract-station-points.mjs';
import {EnergySpool} from './energy-spool.mjs';
import {classifyNetwork,featureCollectionJson} from './energy-network-stage.mjs';
import {networkShards} from './energy-network-tiles.mjs';
import {partitionEnergyBundle,ENERGY_BUNDLE_LIMIT} from './energy-partitions.mjs';
export {networkTiles} from './energy-network-tiles.mjs';
import {PanelDensity} from './energy-density.mjs';
import {energySources} from './energy-network-schema.mjs';
import {BUNDLE_FORMAT} from '../styles/tile-bundles.mjs';

export async function buildExtractEnergyNetwork(pbf,report,out,{
  read=readElements,subset=osmiumSubset,now=()=>new Date(),observe=()=>{}
}={}) {
  checkAssembly(report);
  if(!coversWorld(report))return null;
  if(report.selectionFilters?.region!==currentFilter('region')||report.selectionFilters?.gap!==currentFilter('gap/0'))throw new Error('Energy network needs an assembly with current selection filters');
  // Keep the previous candidate intact, even if a later tier or the export fails.
  try {await access(out);throw new Error('Energy output already exists; use a fresh output directory');}catch(error){if(error.code!=='ENOENT')throw error;}
  const phase=(stage,counts={})=>observe({stage,...counts,...process.memoryUsage()});
  const destination=out;
  await mkdir(dirname(out),{recursive:true});
  const staging=await mkdtemp(join(dirname(out),'.energy-network-'));
  const tiers=[];
  let bundles=0,bytes=0,largestBundleBytes=0,childBundles=0,tiles=0;
  let features;
  try {
    features=new EnergySpool(join(staging,'features.bin'),{sort:false});
    const density=new PanelDensity();
    await classifyNetwork(pbf,staging,features,{read,subset,phase,observeFeature:f=>density.observe(f)});
    const selected=density.finish(features);
    phase('density:done',{denseCells:density.size});
    for(const [name,tier] of Object.entries(energySources(density.size?4:2))) {
      const {bundleZoom}=tier,index=[],children=[];
      let tileCount=0;
      phase('tier:start',{tier:name});
      for(const shard of networkShards(tier.maxzoom<14?features:selected,join(staging,'tiles.bin'),tier)) {
        tileCount+=shard.tiles;
        for(const [base,packed] of shard.bundles) for(const [key,body] of partitionEnergyBundle(base,packed)) {
          if(body.length>=ENERGY_BUNDLE_LIMIT)throw new Error('Energy bundle exceeds 350 KB at '+name+'/'+key);
          const path=join(staging,name,key+'.bundle.gz');
          await mkdir(dirname(path),{recursive:true});
          await writeFile(path,body,{flag:'wx'});
          if(key===base)index.push(key.slice(key.indexOf('/')+1));
          else children.push(key);
          bundles++;
          bytes+=body.length;
          largestBundleBytes=Math.max(largestBundleBytes,body.length);
          if(bundles%100000===0)phase('tier:progress',{tier:name,bundles,bytes,largestBundleBytes});
        }
      }
      if(name==='equipment'&&!tileCount)throw new Error('No dense equipment in the fourth tier');
      phase('tier:tiles',{tier:name,tiles:tileCount});
      tiles+=tileCount;
      childBundles+=children.length;
      phase('tier:bundles',{tier:name,bundles:index.length+children.length,children:children.length});
      index.sort((a,b)=>a.localeCompare(b));
      children.sort((a,b)=>a.localeCompare(b));
      await mkdir(join(staging,name),{recursive:true});
      await writeFile(join(staging,name,'index.json'),JSON.stringify({format:BUNDLE_FORMAT,zoom:bundleZoom,bundles:index,...(children.length?{children}:{})}));
      tiers.push({name,bundleZoom});
      phase('tier:done',{tier:name,bundles:index.length+children.length,bytes,largestBundleBytes});
    }
    phase('export:start');
    await pipeline(Readable.from(featureCollectionJson(selected)),createGzip(),createWriteStream(join(staging,'energy-network.geojson.gz')));
    features.close();
    phase('export:done');
    const manifest={schema:2,dataset:'energy-network',complete:true,built:now().toISOString(),source:'OpenStreetMap via Geofabrik extracts and bounded gap tiles',license:'ODbL-1.0',oldestSource:report.oldestTimestamp,newestSource:report.newestTimestamp,features:features.count,format:BUNDLE_FORMAT,minzoom:5,maxzoom:14,tiers,bundles,bytes,largestBundleBytes,selectionFilters:report.selectionFilters};
    // Clients that only know the single-zoom index must fail closed.
    if(density.size)Object.assign(manifest,{schema:4,childBundles,tiles,maxzoom:20,denseCells:density.size});
    else if(childBundles)Object.assign(manifest,{schema:3,childBundles,tiles});
    await writeFile(join(staging,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
    await rename(staging,destination);
    return manifest;
  } finally {
    try {features?.close();} finally {await rm(staging,{recursive:true,force:true});}
  }
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  const [pbf,report,out]=process.argv.slice(2);if(!pbf||!report||!out)throw new Error('Usage: build-extract-energy-network.mjs <assembly.pbf> <report.json> <output>');
  console.log(await buildExtractEnergyNetwork(pbf,JSON.parse(await readFile(report,'utf8')),out,{observe:record=>console.error(JSON.stringify(record))}));
}
