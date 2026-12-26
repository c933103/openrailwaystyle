import assert from 'node:assert/strict';
import {compileFlatFrame as candidate} from '../styles/flat-frame.mjs';
import {viewportStationGrowth,stationGrowthIdentity} from '../styles/map-model.mjs';
const layer={id:'station-world-dots',type:'circle',source:'stationWorld','source-layer':'points',minzoom:3,maxzoom:12};
const feature=(id,x,y,type='node')=>({type:1,extent:1000,properties:{osm_type:type,osm_id:String(id)},paths:[[{x,y}]]});
const rows=[feature(1,100,100),feature(1,105,100,'way'),feature(3,500,500),feature(1,950,500)];let vectors=[{layer:()=>rows}];
const ctx={globalAlpha:1,save(){},restore(){},clearRect(){}};
const setup=compile=>{let includes=0,target;const draw=compile([layer],{compileGeometry:()=>({sourceLayer:'points',includes:(global,f)=>{includes++;return !(global.zoom>9&&f.properties.osm_id==='1')},resolve:()=>null})});
 return {run(args){draw(ctx,args.camera,args.sources,{styleZoom:args.styleZoom,stationCoverage:()=>args.complete,allowFeature:args.mask,stationGrowthFrame:t=>(target=t)});return target},includes:()=>includes}};
const b=setup(candidate);
const input=(shift=0,styleZoom=8.5,complete=true,mask=undefined,worldX=0,vec=vectors[0])=>({camera:{width:800,height:600,zoom:styleZoom,tileTransform:t=>[1000,0,0,1000,shift+t.worldX*1000,0]},sources:new Map([['stationWorld',[{tile:{z:7,x:0,y:0,worldX},vector:vec}]]]),complete,styleZoom,mask});
const check=s=>{
 const {camera,styleZoom,sources,complete,mask}=s;
 const points=[];
 scan: for(const {tile,vector} of sources.get('stationWorld')??[]){
  const [a,b,c,d,tx,ty]=camera.tileTransform(tile);
  for(const f of vector.layer()){
   if((mask&&!mask(layer.id,f,tile))||(styleZoom>9&&f.properties.osm_id==='1'))continue;
   for(const path of f.paths)for(const p of path){
    const u=p.x/f.extent,v=p.y/f.extent,x=a*u+c*v+tx,y=b*u+d*v+ty;
    if(x<-48||x>848||y<-48||y>648)continue;
    points.push({id:stationGrowthIdentity({...f,source:'stationWorld'},x,y),x,y});
    if(points.length>4096)break scan;
   }
  }
 }
 assert.equal(b.run(s),viewportStationGrowth(points,800,600,{complete}));
};
check(input());let recent=b.includes();
for(let i=1;i<=50;i++)check(input(-i*3));
assert.equal(b.includes(),recent,'stable candidate plan should not repeat geometry membership evaluation');
check(input(-100,8.5,true,(id,f)=>f.properties.osm_type==='node'));
check(input(-100,9.5));check(input(-100,8.5,false));check(input(-100));
check(input(-900,8.5,true,undefined,1)); // world copy signature
vectors=[{layer:()=>[feature(7,100,100),feature(7,700,500)]}];check(input(-10));
const many={layer:()=>Array.from({length:16800},(_,i)=>feature(i+1,i%1000,i%500))};check(input(0,8.5,true,undefined,0,many));check(input(-1,8.5,true,undefined,0,many));
console.log(JSON.stringify({controls:58,candidateIncludes:b.includes(),cameraTranslationSameModel:true,sourceRebindWrapZoomMaskPendingAndBoundedFallback:true}));
