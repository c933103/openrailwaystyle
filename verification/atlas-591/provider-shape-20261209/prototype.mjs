import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Experimental browser-only patch of the exact pinned runtime. It is not imported
// by the application, package build, deployed style or service worker.
export function stationPlacementPrototype(source, expectedDigest, {atomic=false,canonical=false,viewportCopy=false}={}){
 assert.equal(createHash('sha256').update(source).digest('hex'),expectedDigest);
 const seams=[
  ['z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;',
   `z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;
let aiP,aiKeys=[],aiKey="",aiTypedScope="",aiCurated=a.sourceID==="stationMajor"&&/^station-major-[3-6]-names$/.test(a.layerIds[0]),aiProvider=a.sourceID==="stationLow"&&/^station-stationLow-[a-z-]+-names$/.test(a.layerIds[0]);
if((aiCurated||aiProvider)&&!u&&(e.numHorizontalGlyphVertices||e.numVerticalGlyphVertices)){
 const aiQ=this.retainedQueryData[a.bucketInstanceId],aiF=aiQ.featureIndex;
 const aiLayers=aiF.loadVTLayers(),aiL=aiLayers[aiF.sourceLayerCoder.decode(aiQ.sourceLayerIndex)];
 aiP=aiL?.feature(e.featureIndex)?.properties;
 if(aiP&&typeof aiP.atlas_language==="string"&&aiP.atlas_language){
  const aiId=String(aiP.osm_id??""),aiType=aiP.osm_type;
  if(/^[1-9][0-9]*$/.test(aiId)&&/^(node|way|relation)$/.test(aiType))aiKey=aiType+"-"+aiId;
${canonical?`  const aiWire=/^(node|way|relation)-([1-9][0-9]*)(?:-|$)/.exec(String(aiP.id??""));
  if(aiWire){
   const parsed=aiWire[1]+"-"+aiWire[2];
   if(aiKey&&aiKey!==parsed)aiKey="";
   else aiKey=parsed;
  }`:''}
  if(aiCurated){
   const aiAliases=typeof aiP.osm_ids==="string"?aiP.osm_ids.split(";"):[];
   aiKeys=[...new Set([aiKey,...aiAliases])].filter(k=>/^(node|way|relation)-[1-9][0-9]*$/.test(k));
  }
  ${viewportCopy?`const aiCenterX=(this.transform.center.lng+180)/360;
  const aiAnchorX=I.wrap+(I.canonical.x+e.anchorX/8192)/2**I.canonical.z;
  // Bucket wrap changes at the date line even within one visible world.
  // Classify each symbol's unwrapped horizontal position relative to the
  // current camera; a different full copy remains a different claim.
  const aiCopy=Number.isFinite(aiCenterX)&&Number.isFinite(aiAnchorX)
   ?Math.round(aiAnchorX-aiCenterX):I.wrap;
  const aiScope=aiCopy+"/"+aiP.atlas_language+"/";`:`const aiScope=I.wrap+"/"+aiP.atlas_language+"/";`}
  if(aiProvider&&aiKey)aiTypedScope=aiScope+aiKey;
  const aiOwner=aiTypedScope?this.atlasPlacedStationClaims?.get(aiTypedScope):undefined;
  if(aiOwner!==undefined){
   (this.atlasStationHandoffs??=new Map()).set(aiTypedScope,[e.crossTileID,aiOwner]);
   (this.atlasSupersededStationLabels??=new Set()).add(e.crossTileID);
   this.placements[e.crossTileID]=new dt(!1,!1,!0);
   i[e.crossTileID]=!0;
   return;
  }
  aiKeys=aiKeys.map(k=>aiScope+k);
 }
}`],
  ['const q=D&&j.placeable;if(R&&B.placeable&&this.collisionIndex.insertCollisionBox',
   `const q=D&&j.placeable;
if(aiCurated&&aiKeys.length&&R&&B?.placeable&&!B.occluded&&!B.offscreen){
 const claims=(this.atlasPlacedStationClaims??=new Map());
 for(const key of aiKeys)if(!claims.has(key))claims.set(key,e.crossTileID);
}
if(aiProvider&&aiTypedScope&&R&&B?.placeable&&!B.occluded&&!B.offscreen)
 (this.atlasVisibleProviderStationLabels??=new Map()).set(aiTypedScope,e.crossTileID);
if(R&&B.placeable&&this.collisionIndex.insertCollisionBox`],
 ];
 if(atomic)seams.push(['for(const e in r)this.variableOffsets[e]||',
  `{
   const next=this.atlasStationHandoffs,prev=t?.atlasStationHandoffs;
   const setText=(id,on)=>{
    if(!this.opacities[id])return;
    this.opacities[id].text=new ht(null,0,on,true);
   };
   for(const [scope,[provider,curated]] of next??[]){
    const oldProvider=a[provider]?.text,oldOwner=prev?.get(scope)?.[1];
    setText(provider,false);
    if(oldOwner!==undefined&&oldOwner!==curated)setText(oldOwner,false);
    if(oldProvider?.placed||oldProvider?.opacity>0||oldOwner!==undefined)setText(curated,true);
   }
   for(const [scope,[,lastCurated]] of prev??[]){
    if(next?.has(scope))continue;
    const provider=this.atlasVisibleProviderStationLabels?.get(scope);
    if(provider!==undefined&&!this.placements[lastCurated]?.text){
     setText(lastCurated,false);
     setText(provider,true);
    }
   }
  }
  for(const e in r)this.variableOffsets[e]||`]);
 for(const [before,after] of seams){assert.equal(source.split(before).length,2,before);source=source.replace(before,after);}
 return source;
}
