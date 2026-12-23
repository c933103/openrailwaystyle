// Evidence-only: mount the projected archive from a publication-bound manifest
// digest and immutable #662-style members, never from the anchor hash alone.
// The caller must have verified the exact publication/retention receipt.
import {createBundleReader} from './tile-bundles.mjs';
import {stationVisualDescriptor} from './station-visual-anchor.mjs';
import {createVirtualStationReader} from './station-virtual-tiles.mjs';
const hex=/^[a-f0-9]{64}$/;
const validManifest=m=>m?.complete===true&&m.schema===1&&m.license==='ODbL-1.0'&&m.minzoom===3&&m.maxzoom===7&&m.polar===0&&m.pendingRegions===0&&Number.isSafeInteger(m.completedRegions)&&m.completedRegions>=32&&Number.isSafeInteger(m.stations)&&m.stations>0&&Number.isSafeInteger(m.tiles)&&m.tiles>0&&Number.isSafeInteger(m.bundles)&&m.bundles>0&&m.bundles<=64&&m.projectionCopies===1;
const validIndex=(i,m)=>i?.zoom===3&&Array.isArray(i.bundles)&&i.bundles.length===m.bundles&&new Set(i.bundles).size===i.bundles.length&&i.bundles.every(key=>/^[0-7]\/[0-7]$/.test(key));
const digest=async bytes=>Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
export async function prepareStationProjectionReader({root,canonicalRoot,receipt,canonicalBinding,fetcher=fetch,signal,detailPrecision=false}){
 if(!(root instanceof URL)||!(canonicalRoot instanceof URL)||!['https:','http:'].includes(root.protocol)||
    root.origin!==canonicalRoot.origin||root.username||root.password||root.search||root.hash||
    canonicalRoot.username||canonicalRoot.password||canonicalRoot.search||canonicalRoot.hash||
    root.pathname!==new URL('../station-projections/',canonicalRoot).pathname||
    !globalThis.crypto?.subtle||receipt?.schema!==1||
    !hex.test(receipt.manifestSHA256??'')||!hex.test(receipt.anchorSHA256??'')||
    !hex.test(receipt.stationSha256??'')||typeof receipt.assembly!=='string'||!receipt.assembly||
    canonicalBinding?.stationSha256!==receipt.stationSha256||canonicalBinding?.assembly!==receipt.assembly)return null;
 async function json(name,expected){
  const response=await fetcher(new URL(name,root),{signal,redirect:'error'});
  if(!response.ok)throw Error('Projection metadata unavailable');
  const declared=response.headers?.get?.('content-length');
  if(declared!==null&&declared!==undefined&&Number(declared)>65536)throw Error('Projection metadata oversized');
  const bytes=await response.arrayBuffer();if(bytes.byteLength>65536||await digest(bytes)!==expected)throw Error('Projection metadata integrity mismatch');
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }
 try{
  const manifest=await json('manifests/'+receipt.manifestSHA256+'.json',receipt.manifestSHA256);
  const descriptor=stationVisualDescriptor(manifest);
  if(!validManifest(manifest)||!descriptor||descriptor.sha256!==receipt.anchorSHA256||
    descriptor.stationSha256!==receipt.stationSha256||descriptor.assembly!==receipt.assembly)return null;
  const id=manifest.memberIdentity;
  if(id?.version!==1||!hex.test(id.sha256Index??''))return null;
  const index=await json('indexes/'+id.sha256Index+'.json',id.sha256Index);if(!validIndex(index,manifest))return null;
  const digests=id.sha256Atb1;
  if(!digests||typeof digests!=='object'||Array.isArray(digests)||Object.keys(digests).length!==index.bundles.length||
     !index.bundles.every(k=>Object.hasOwn(digests,k)&&hex.test(digests[k])))return null;
  const bundleIdentity=new Map(index.bundles.map(k=>['3/'+k,{expected:digests[k],digest,immutable:true}]));
  // The exact #662 reader verifies decompressed content on every new member read.
  // HTTPS transport encoding is not an identity; immutable member digest is.
  function memberFetch(url,init){return fetcher(url,{...init,redirect:'error'});}
  const reader=createBundleReader({root,fetcher:memberFetch,keep:16,validatedBundleIndex:index,bundleIdentity});
  const maxZoom=detailPrecision===true?18:11;
  const prefix='stationprojectiontiles://'+receipt.manifestSHA256+(maxZoom===18?'/detail18':'')+'/';
  const read=createVirtualStationReader({reader,manifest,descriptor,maxZoom,verifiedOnly:maxZoom===18});
  async function request({url},controller){
   if(typeof url!=='string'||!url.startsWith(prefix))throw Error('Projection generation or precision mismatch');
   const key=url.slice(prefix.length);
   if(!/^(?:[0-9]|1[0-8])\/(?:0|[1-9][0-9]*)\/(?:0|[1-9][0-9]*)$/.test(key))throw Error('Invalid virtual station URL');
   const [z,x,y]=key.split('/').map(Number);
   return {data:await read(z,x,y,controller?.signal)};
  }
  const readJoin=detailPrecision===true?createVirtualStationReader({reader,manifest,descriptor,maxZoom:18,verifiedOnly:true,joinLookup:true}):null;
  return {source:{type:'vector',tiles:[prefix+'{z}/{x}/{y}'],minzoom:maxZoom===18?12:3,maxzoom:maxZoom,promoteId:'id'},
   manifest,descriptor,manifestSHA256:receipt.manifestSHA256,read,readJoin,request};
 }catch(e){if(e.name==='AbortError')throw e;return null;}
}
