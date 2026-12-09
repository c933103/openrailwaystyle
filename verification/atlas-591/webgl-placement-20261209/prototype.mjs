import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Experimental browser-only patch of the exact pinned runtime. It is not imported
// by the application, package build, deployed style or service worker.
export function stationPlacementPrototype(source, expectedDigest){
 assert.equal(createHash('sha256').update(source).digest('hex'),expectedDigest);
 const seams=[
  ['z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;',
   `z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;
let aiP,aiKeys=[],aiKey="",aiCurated=a.sourceID==="stationMajor"&&/^station-major-[3-6]-names$/.test(a.layerIds[0]),aiProvider=a.sourceID==="stationLow"&&/^station-stationLow-[a-z-]+-names$/.test(a.layerIds[0]);
if((aiCurated||aiProvider)&&!u&&(e.numHorizontalGlyphVertices||e.numVerticalGlyphVertices)){
 const aiQ=this.retainedQueryData[a.bucketInstanceId],aiF=aiQ.featureIndex;
 const aiLayers=aiF.loadVTLayers(),aiL=aiLayers[aiF.sourceLayerCoder.decode(aiQ.sourceLayerIndex)];
 aiP=aiL?.feature(e.featureIndex)?.properties;
 if(aiP&&typeof aiP.atlas_language==="string"&&aiP.atlas_language){
  const aiId=String(aiP.osm_id??""),aiType=aiP.osm_type;
  if(/^[1-9][0-9]*$/.test(aiId)&&/^(node|way|relation)$/.test(aiType))aiKey=aiType+"-"+aiId;
  if(aiCurated){
   const aiAliases=typeof aiP.osm_ids==="string"?aiP.osm_ids.split(";"):[];
   aiKeys=[...new Set([aiKey,...aiAliases])].filter(k=>/^(node|way|relation)-[1-9][0-9]*$/.test(k));
  }
  const aiScope=I.wrap+"/"+aiP.atlas_language+"/";
  if(aiProvider&&aiKey&&this.atlasPlacedStationClaims?.has(aiScope+aiKey)){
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
 const claims=(this.atlasPlacedStationClaims??=new Set());
 for(const key of aiKeys)claims.add(key);
}
if(R&&B.placeable&&this.collisionIndex.insertCollisionBox`],
 ];
 for(const [before,after] of seams){assert.equal(source.split(before).length,2,before);source=source.replace(before,after);}
 return source;
}
