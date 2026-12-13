import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
const [input,output]=process.argv.slice(2);
let s=readFileSync(input,'utf8');
assert.equal(createHash('sha256').update(s).digest('hex'),'bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86');
const replace=(from,to)=>{assert.equal(s.split(from).length,2,from);s=s.replace(from,()=>to);};
replace('collisionGroup:this.collisionGroups.get(r.sourceID)}',
 'collisionGroup:this.collisionGroups.get(r.sourceID),atlasStationIdentity:i.metadata?.["atlas:fixture-station-identity"]===true}');
replace('return void(this.placements[e.crossTileID]=new dt(!1,!1,!1));let R=',
 'return void(this.placements[e.crossTileID]=new dt(!1,!1,!1));'+
 `let identityKeys,longitude,claims;
if(arguments[0].parameters.atlasStationIdentity&&!a.hasIconData()&&!e.useRuntimeCollisionCircles){
 const retained=this.retainedQueryData[a.bucketInstanceId], fi=retained.featureIndex;
 const layer=fi.loadVTLayers()?.[fi.sourceLayerCoder.decode(retained.sourceLayerIndex)];
 const p=layer?.feature(e.featureIndex)?.properties;
 if(p){
   const ids=[p.id,...(p.curated===true&&typeof p.osm_ids==="string"?p.osm_ids.split(";"):[])];
   identityKeys=[...new Set(ids.filter(k=>typeof k==="string"&&/^(node|way|relation)[-\\/][1-9]\\d*$/.test(k)).map(k=>k.replace("/","-")))];
   const {canonical,wrap}=I;
   longitude=((canonical.x+e.anchorX/t.a6)/2**canonical.z+wrap)*360-180;
   if(Number.isFinite(longitude)&&identityKeys.length){
      claims=this.atlasFixtureStationClaims??=new Map;
      if(identityKeys.some(k=>claims.get(k)?.some(x=>Math.abs(x-longitude)<180))){
        this.placements[e.crossTileID]=new dt(!1,!1,!1);i[e.crossTileID]=!0;return;
      }
   }
 }
}
let R=`);
replace('this.placements[e.crossTileID]=new dt((R||C)&&!(null==B?void 0:B.occluded),',
 `if(claims&&R&&!A&&!B?.occluded)for(const k of identityKeys){
   if(!claims.has(k))claims.set(k,[]);
   claims.get(k).push(longitude);
 }
 this.placements[e.crossTileID]=new dt((R||C)&&!(null==B?void 0:B.occluded),`);
writeFileSync(output,s);
