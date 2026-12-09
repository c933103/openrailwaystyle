import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Experimental browser-only patch of the exact pinned runtime. It is not imported
// by the application, package build, deployed style or service worker.
export function stationPlacementPrototype(source, expectedDigest, {atomic=false,canonical=false,viewportCopy=false,nearest=false}={}){
 assert.equal(createHash('sha256').update(source).digest('hex'),expectedDigest);
 const seams=[
  ['z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;',
   `z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;
let aiP,aiKeys=[],aiKey="",aiTypedScope="",aiAnchorX,aiGroup="",aiCurated=a.sourceID==="stationMajor"&&/^station-major-[3-6]-names$/.test(a.layerIds[0]),aiProvider=a.sourceID==="stationLow"&&/^station-stationLow-[a-z-]+-names$/.test(a.layerIds[0]);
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
  ${nearest?`aiAnchorX=I.wrap+(I.canonical.x+e.anchorX/8192)/2**I.canonical.z;
  const aiLang=aiP.atlas_language;
  const aiScope=Math.floor(aiAnchorX)+"/"+aiLang+"/";
  if(aiProvider&&aiKey){
   aiGroup=aiLang+"/"+aiKey;
   const claims=this.atlasClaimsByIdentity?.get(aiGroup)??[];
   const within=claims.filter(p=>Math.abs(p.x-aiAnchorX)<0.5).sort((a,b)=>Math.abs(a.x-aiAnchorX)-Math.abs(b.x-aiAnchorX));
   if(within.length&&(!within[1]||Math.abs(Math.abs(within[1].x-aiAnchorX)-Math.abs(within[0].x-aiAnchorX))>1e-7)){
    aiTypedScope=within[0].scope;
   }
  }` : viewportCopy?`const aiCenterX=(this.transform.center.lng+180)/360;
  const aiAnchorX=I.wrap+(I.canonical.x+e.anchorX/8192)/2**I.canonical.z;
  // Bucket wrap changes at the date line even within one visible world.
  // Classify each symbol's unwrapped horizontal position relative to the
  // current camera; a different full copy remains a different claim.
  const aiCopy=Number.isFinite(aiCenterX)&&Number.isFinite(aiAnchorX)
   ?Math.round(aiAnchorX-aiCenterX):I.wrap;
  const aiScope=aiCopy+"/"+aiP.atlas_language+"/";`:`const aiScope=I.wrap+"/"+aiP.atlas_language+"/";`}
  ${nearest?"":"if(aiProvider&&aiKey)aiTypedScope=aiScope+aiKey;"}
  const aiOwner=aiTypedScope?this.atlasPlacedStationClaims?.get(aiTypedScope):undefined;
  if(aiOwner!==undefined){
   (this.atlasStationHandoffs??=new Map()).set(aiTypedScope,[e.crossTileID,aiOwner]);
   (this.atlasSupersededStationLabels??=new Set()).add(e.crossTileID);
   this.placements[e.crossTileID]=new dt(!1,!1,!0);
   i[e.crossTileID]=!0;
   return;
  }
  ${nearest?`aiKeys=aiKeys.map(k=>[aiScope+k,aiP.atlas_language+"/"+k]);` : `aiKeys=aiKeys.map(k=>aiScope+k);`}
 }
}`],
  ['const q=D&&j.placeable;if(R&&B.placeable&&this.collisionIndex.insertCollisionBox',
   `const q=D&&j.placeable;
if(aiCurated&&aiKeys.length&&R&&B?.placeable&&!B.occluded&&!B.offscreen){
 const claims=(this.atlasPlacedStationClaims??=new Map());
 ${nearest?`for(const [scope,key] of aiKeys)if(!claims.has(scope)){
  claims.set(scope,e.crossTileID);
  const groups=(this.atlasClaimsByIdentity??=new Map());
  const row={scope,x:aiAnchorX,group:key};
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(row);
  (this.atlasStationOwnerAnchors??=new Map()).set(scope,row);
 }`:`for(const key of aiKeys)if(!claims.has(key))claims.set(key,e.crossTileID);`}
}
${nearest?`if(aiProvider&&aiGroup&&R&&B?.placeable&&!B.occluded&&!B.offscreen){
 const providers=(this.atlasProvidersByIdentity??=new Map());
 if(!providers.has(aiGroup))providers.set(aiGroup,[]);
 providers.get(aiGroup).push({x:aiAnchorX,id:e.crossTileID});
}`:`if(aiProvider&&aiTypedScope&&R&&B?.placeable&&!B.occluded&&!B.offscreen)
 (this.atlasVisibleProviderStationLabels??=new Map()).set(aiTypedScope,e.crossTileID);`}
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
    ${nearest?`const former=t?.atlasStationOwnerAnchors?.get(scope);
    const choices=(this.atlasProvidersByIdentity?.get(former?.group)??[]).filter(c=>Math.abs(c.x-former.x)<0.5).sort((a,b)=>Math.abs(a.x-former.x)-Math.abs(b.x-former.x));
    const provider=choices.length&&(!choices[1]||Math.abs(Math.abs(choices[1].x-former.x)-Math.abs(choices[0].x-former.x))>1e-7)?choices[0].id:undefined;`:`const provider=this.atlasVisibleProviderStationLabels?.get(scope);`}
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
