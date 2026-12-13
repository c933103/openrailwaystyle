import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
export function instrument(body,atomic,refresh,protectRetained){
 const expected='bce3aaeac4d48ec442ba98f0967c96b55b238ffc93c80321ab94b14c39e88a86';
 assert.equal(createHash('sha256').update(body).digest('hex'),expected);
 const start=body.indexOf('placeLayerBucketPart(e,i,o){');
 const end=body.indexOf('storeCollisionData(e,t,i,o,a,r){',start);
 assert(start>0&&end>start);
 let part=body.slice(start,end);
 function insert(from,to){
   assert.equal(part.split(from).length,2,from);part=part.replace(from,to);
 }
 // Keep the experiment confined to tagged native text-only station symbols.
 // Use placement's retained feature index to resolve candidate property data.
 insert('z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;',
   `z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;
   let atlasKeys=[];
   if(a.layers[0].metadata?.['atlas:station-placement']===true&&e.numIconVertices===0&&!u){
     const q=this.retainedQueryData[a.bucketInstanceId],fi=q.featureIndex, ls=fi.loadVTLayers();
     const f=ls[fi.sourceLayerCoder.decode(q.sourceLayerIndex)]?.feature(e.featureIndex)?.properties;
     if(f){
       atlasKeys=[...new Set([f.id,...String(f.osm_ids??'').split(';')].filter(x=>typeof x==='string'&&/^(node|way|relation)-[1-9]\\d*(?:$|-[a-zA-Z][a-zA-Z0-9_-]*$)/.test(x)).map(x=>q.tileID.wrap+'/'+/^(node|way|relation)-[1-9]\\d*/.exec(x)[0]))];
       this.__atlasStationOwners??=new Map;
       if(atlasKeys.some(k=>this.__atlasStationOwners.has(k))){
         this.placements[e.crossTileID]=new dt(!1,!1,!0);
         i[e.crossTileID]=!0;return;
       }
     }
   }`);
 insert('const q=D&&j.placeable;', `if(atlasKeys.length&&R&&B?.placeable&&!A&&!B.occluded)
    {
      for(const k of atlasKeys)this.__atlasStationOwners.set(k,e.crossTileID);
      if(${refresh}){
        const byLayer=this.__atlasOwnerIds??=new Map;
        const ids=byLayer.get(a.layers[0].id)??new Set;
        ids.add(e.crossTileID);byLayer.set(a.layers[0].id,ids);
      }
    }
    const q=D&&j.placeable;`);
 let out=body.slice(0,start)+part+body.slice(end);
 if(atomic){
   const point='for(const e in r)this.variableOffsets[e]||!this.opacities[e]||this.opacities[e].isHidden()||(this.variableOffsets[e]=r[e]);';
   assert.equal(out.split(point).length,2,point);
   // The placement selected an on-screen owner; transfer only that exact
   // logical identity/copy between distinct native symbols without crossfading.
   const splice=`const atlasShow=new Set,atlasHide=new Set;
   if(this.__atlasStationOwners&&t?.__atlasStationOwners)for(const [k,owner] of this.__atlasStationOwners){
     const old=t.__atlasStationOwners.get(k);
     if(old!==undefined&&old!==owner){atlasShow.add(owner);atlasHide.add(old);}
   }
   const atlasRetained=new Set([...this.__atlasStationOwners??[]].map(([,id])=>id).filter(id=>this.placements[id]?.text));
   (globalThis.__atlasOwnerTransitions??=[]).push({owners:[...this.__atlasStationOwners??[]], previous:[...t?.__atlasStationOwners??[]], show:[...atlasShow], hide:[...atlasHide], retained:[...atlasRetained]});
   if(globalThis.__atlasOwnerTransitions.length>240)globalThis.__atlasOwnerTransitions.shift();
   for(const id of atlasHide)if(!atlasShow.has(id)&&(!${protectRetained}||!atlasRetained.has(id)))this.opacities[id]=new ut(null,0,!1,!1,!0);
   for(const id of atlasShow)if(this.placements[id]?.text)this.opacities[id]=new ut(null,0,!0,!1,!0);
   `;
   out=out.replace(point,splice+point);
 }
 if(refresh){
   const old='const o=this.crossTileSymbolIndex.addLayer(i,n[i.source],e.center.lng);r||(r=o);';
   assert.equal(out.split(old).length,2,old);
   out=out.replace(old,old+`if(o&&i.metadata?.['atlas:station-placement']===true){
      const ids=this.placement?.__atlasOwnerIds?.get(i.id);
      const byZoom=this.crossTileSymbolIndex.layerIndexes[i.id]?.usedCrossTileIDs;
      if(ids?.size){
        const zooms=Object.values(byZoom??{});
        let lost=0;
        for(const id of ids)if(!zooms.some(z=>z[id]))lost++;
        if(lost){a=true;(globalThis.__atlasUrgent??=[]).push([i.id,lost,performance.now()]);}
      }
   }`);
 }
 return out;
}
