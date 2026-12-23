import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const upstreamPins={
 'src/style/style.ts':'d7c145463897f3a07cb379c5d29df18c2793ffa359eccf70ee8b03e7f83816d8',
 'src/style/pauseable_placement.ts':'8f9450194663cfa82a4334be852b422e046dec2bd0f9c085c2dd7ff02e8655a0',
 'src/symbol/placement.ts':'0c3f1d9393c7181abb9b6526986a57e5b9cd2f85a93f2d2b98e0e902b9eeb782',
 'src/ui/map.ts':'796a5bb616f87ee26de1241c5375db0569a6a5ce0122954e16ce1c11c574763e',
 'src/tile/tile_manager.ts':'85eb7378a8e127d8d99c931899c2c87a49dd388f0c538ff74647a2972ee326ce'
};
export async function verifySource(root='node_modules/maplibre-gl'){
 const mapBytes=await readFile(root+'/dist/maplibre-gl.js.map');
 assert.equal(sha(mapBytes),'a09ebdfe7d8a259b7c67a470caa2d4e57d31262bc99020ec41983d3325fa9901');
 const map=JSON.parse(mapBytes);
 for(const [path,pin] of Object.entries(upstreamPins)){
  const b=await readFile(root+'/'+path);assert.equal(sha(b),pin,path);
  const i=map.sources.indexOf('../'+path);assert(i>=0,path);assert.equal(map.sourcesContent[i],b.toString(),path);
 }
}
function replaceOnce(s,a,b){assert.equal(s.split(a).length,2,'expected exactly one native anchor: '+a);return s.replace(a,b)}
export function patchNativeStandby(input){
 assert.equal(sha(input),'3b84f89a64435154945a11d90ec4b227fd86f4aeec6be5fa49749e41b32ec186','only exact atlas.14 reviewed');
 let s=input.toString();
 // Map API: standby means transparent circle or symbol layers. Do not change
 // layout, buckets, cross-tile indexing or external data. Only map-owned style
 // state is changed; the native placement receives an immutable set snapshot.
 s=replaceOnce(s,'getLayer(e){return this.style.getLayer(e)}',
 'getLayer(e){return this.style.getLayer(e)}setAtlasStandbyLayers(ids){if(!this.style||!Array.isArray(ids))throw new TypeError("Atlas standby layers require a loaded style and array");const next=new Set(ids);for(const id of next){const layer=this.style.getLayer(id);if(!layer||!["symbol","circle"].includes(layer.type))throw new TypeError("Atlas standby requires an existing circle or symbol layer: "+id);const props=layer.type==="symbol"?["text-opacity","icon-opacity"]:["circle-opacity","circle-stroke-opacity"];if(props.some(p=>this.style.getPaintProperty(id,p)!==0))throw new Error("Atlas standby layer must be paint-zero: "+id)}const prev=this.style._atlasStandbyLayers;if((prev?.size??0)===next.size&&[...next].every(id=>prev?.has(id)))return this;const activated=new Set(this.style._atlasActivatedLayers??[]);for(const id of prev??[])if(!next.has(id)&&this.style.getLayer(id)?.type==="symbol")activated.add(id);for(const id of next)activated.delete(id);this.style._atlasActivatedLayers=activated;this.style._atlasStandbyLayers=next;this.style._atlasStandbyChanged=true;this._placementDirty=true;this.triggerRepaint();return this}getAtlasRenderableSourceTiles(id,symbolLayer=false){const manager=this.style?.tileManagers?.[id];return manager?manager.getRenderableIds(symbolLayer).map(key=>manager.getTileByID(key)?.tileID).filter(Boolean).map(t=>({z:t.canonical.z,x:t.canonical.x,y:t.canonical.y,overscaledZ:t.overscaledZ,wrap:t.wrap})):[]}');
 // Placement begins after native source update and before current-frame paint.
 // An explicit locally-versioned event enables cohort invalidation at that
 // boundary without altering any layout getter or patching a live instance.
 s=replaceOnce(s,'this._placementDirty=null===(n=this.style)||void 0===n?void 0:n._updatePlacement',
 'this.style&&this.fire(new t.n("atlasbeforeplacement")),this._placementDirty=null===(n=this.style)||void 0===n?void 0:n._updatePlacement');
 s=replaceOnce(s,'_updatePlacement(e,t,i,o,a=!1){let r=!1,s=!1;',
 '_updatePlacement(e,t,i,o,a=!1){a=a||!!this._atlasStandbyChanged;this._atlasStandbyChanged=false;let r=!1,s=!1;');
 s=replaceOnce(s,'new Et(e,this.map.terrain,this._order,a,t,i,o,this.placement)',
 'new Et(e,this.map.terrain,this._order,a,t,i,o,this.placement,this._atlasStandbyLayers,this._atlasActivatedLayers),this._atlasActivatedLayers=undefined');
 s=replaceOnce(s,'class Et{constructor(e,t,i,o,a,r,s,n){this.placement=new ft(e,t,r,s,n),',
 'class Et{constructor(e,t,i,o,a,r,s,n,atlasStandby,atlasActivated){this.placement=new ft(e,t,r,s,n),this.placement._atlasStandbyLayers=atlasStandby,this.placement._atlasActivatedLayers=atlasActivated,');
 s=replaceOnce(s,'t.placeLayerBucketPart(r[this._currentPartIndex],this._seenCrossTileIDs,i)',
 't.placeLayerBucketPart(r[this._currentPartIndex],this._seenCrossTileIDs,i,!!t._atlasStandbyLayers?.has(o.id),!!t._atlasActivatedLayers?.has(o.id))');
 s=replaceOnce(s,'placeLayerBucketPart(e,i,o){const{bucket:a,layout:r,',
 'placeLayerBucketPart(e,i,o,atlasStandby=false,atlasSnap=false){const{bucket:a,layout:r,');
 s=replaceOnce(s,'insertCollisionBox(B.box,g,r.get("text-ignore-placement"),','insertCollisionBox(B.box,g,atlasStandby||r.get("text-ignore-placement"),');
 s=replaceOnce(s,'insertCollisionBox(j.box,x,r.get("icon-ignore-placement"),','insertCollisionBox(j.box,x,atlasStandby||r.get("icon-ignore-placement"),');
 s=replaceOnce(s,'insertCollisionCircles(O.circles,g,r.get("text-ignore-placement"),','insertCollisionCircles(O.circles,g,atlasStandby||r.get("text-ignore-placement"),');
 // Selectively snap opacity for symbols visited in newly activated layers.
 // Unrelated labels retain their normal collision and fade state.
 s=replaceOnce(s,'z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;if(u)',
 'z=(e,d,b)=>{var P,z;if(i[e.crossTileID])return;if(atlasSnap)(this._atlasSnapCrossTileIDs??=new Set()).add(String(e.crossTileID));if(u)');
 s=replaceOnce(s,'const t=this.placements[e],r=a[e];r?(this.opacities[e]=new ut(r,o,t.text,t.icon)',
 'const t=this.placements[e],r=a[e];this._atlasSnapCrossTileIDs?.has(e)?(this.opacities[e]=new ut(null,0,t.text,t.icon,true),i=true):r?(this.opacities[e]=new ut(r,o,t.text,t.icon)');
 // Ignore-placement retains collision index query entries; hide standby
 // features from both explicit and unfiltered rendered hit queries only.
 s=replaceOnce(s,'this._flattenAndSortRenderedFeatures(r)}querySourceFeatures(e,i){',
 '(this._atlasStandbyLayers?.size?this._flattenAndSortRenderedFeatures(r).filter(f=>!this._atlasStandbyLayers.has(f.layer.id)):this._flattenAndSortRenderedFeatures(r))}querySourceFeatures(e,i){');
 // Release layer IDs on removal even if the application forgets to clear
 // the set. Copy to protect an older incremental placement.
 s=replaceOnce(s,'removeLayer(e){this._checkLoaded();const i=this._layers[e];if(!i)return void this.fire(new t.l(new Error(`Cannot remove non-existing layer "${e}".`)));i.setEventedParent(null);',
 'removeLayer(e){this._checkLoaded();const i=this._layers[e];if(!i)return void this.fire(new t.l(new Error(`Cannot remove non-existing layer "${e}".`)));if(this._atlasStandbyLayers?.has(e)){this._atlasStandbyLayers=new Set(this._atlasStandbyLayers);this._atlasStandbyLayers.delete(e);this._atlasStandbyChanged=true}this._atlasActivatedLayers?.delete(e);i.setEventedParent(null);');
 return Buffer.from(s);
}
if(import.meta.url===new URL('file://'+process.argv[1]).href){
 await verifySource();
 const input=await readFile('../atlas-0640-post-promotion/maplibre.js'),output=patchNativeStandby(input);
 await writeFile('maplibre.js',output);console.log(JSON.stringify({inputSha256:sha(input),outputSha256:sha(output),bytes:output.length,sourcePins:upstreamPins}));
}
