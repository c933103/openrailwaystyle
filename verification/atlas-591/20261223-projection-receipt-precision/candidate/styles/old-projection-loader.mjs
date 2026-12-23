// Evidence-only generation-pinned loader for a separate station projection
// dataset. Legacy canonical stationworldtiles remains independently usable.
// The caller needs a validated generation receipt; never trust a mutable
// latest URL or choose a projected archive without matching its snapshot.
import {createBundleReader} from './tile-bundles.mjs';
import {stationVisualDescriptor} from './station-visual-anchor.mjs';
import {createVirtualStationReader} from './station-virtual-tiles.mjs';
const digest=/^[a-f0-9]{64}$/;
const validManifest=m=>m?.complete===true&&m.schema===1&&m.license==='ODbL-1.0'&&m.minzoom===3&&m.maxzoom===7&&m.polar===0&&m.pendingRegions===0&&Number.isSafeInteger(m.completedRegions)&&m.completedRegions>=32&&Number.isSafeInteger(m.stations)&&m.stations>0&&Number.isSafeInteger(m.tiles)&&m.tiles>0&&Number.isSafeInteger(m.bundles)&&m.bundles>0&&m.bundles<=64&&m.projectionCopies===1;
const validIndex=(i,m)=>i?.zoom===3&&Array.isArray(i.bundles)&&i.bundles.length===m.bundles&&new Set(i.bundles).size===i.bundles.length&&i.bundles.every(key=>/^[0-7]\/[0-7]$/.test(key));
export async function prepareStationProjectionReader({root,canonicalRoot,receipt,fetcher=fetch,signal}){
 if(!(root instanceof URL)||!(canonicalRoot instanceof URL)||!['https:','http:'].includes(root.protocol)||
    root.origin!==canonicalRoot.origin||root.username||root.password||root.search||root.hash||
    !digest.test(receipt?.sha256??'')||!digest.test(receipt?.stationSha256??'')||
    typeof receipt.assembly!=='string'||!receipt.assembly||
    !root.pathname.endsWith('/'+receipt.sha256+'/'))return null;
 async function json(name){
  const response=await fetcher(new URL(name,root),{signal,redirect:'error'});
  if(!response.ok)throw Error('Projection metadata unavailable');
  const declared=response.headers?.get?.('content-length');
  if(declared!==null&&declared!==undefined&&Number(declared)>65536)throw Error('Projection metadata oversized');
  const text=await response.text();if(text.length>65536)throw Error('Projection metadata oversized');
  return JSON.parse(text);
 }
 try{
  const manifest=await json('manifest.json'),descriptor=stationVisualDescriptor(manifest);
  if(!validManifest(manifest)||!descriptor||descriptor.sha256!==receipt.sha256||
    descriptor.stationSha256!==receipt.stationSha256||descriptor.assembly!==receipt.assembly)return null;
  const index=await json('index.json');if(!validIndex(index,manifest))return null;
  const reader=createBundleReader({root,fetcher,keep:16,validatedBundleIndex:index});
  return {source:{type:'vector',tiles:['stationprojectiontiles://'+descriptor.sha256+'/{z}/{x}/{y}'],minzoom:3,maxzoom:11,promoteId:'id'},
   manifest,descriptor,read:createVirtualStationReader({reader,manifest,descriptor})};
 }catch(e){if(e.name==='AbortError')throw e;return null;}
}
