import {installHanVariants} from './production.mjs';
const features=[
 {type:'Feature',id:1,properties:{kind:'test',name:'慈\uFE00'},geometry:{type:'Point',coordinates:[-.35,.18]}},
 {type:'Feature',id:2,properties:{kind:'ordinary',name:'本'},geometry:{type:'Point',coordinates:[.35,.18]}},
 {type:'Feature',id:3,properties:{kind:'rail'},geometry:{type:'LineString',coordinates:[[-.42,-.18],[.42,-.18]]}}
];
let map;
const newData=()=>({type:'FeatureCollection',features});
const types=['test','ordinary','rail'];
function hash(id) {
 const coords=id==='test'?features[0].geometry.coordinates:id==='ordinary'?features[1].geometry.coordinates:[0,-.18];
 const p=map.project(coords), gl=map.getCanvas().getContext('webgl2');
 const a=new Uint8Array(64*60*4);gl.readPixels(Math.round(p.x)-32,gl.drawingBufferHeight-Math.round(p.y)-30,64,60,gl.RGBA,gl.UNSIGNED_BYTE,a);
 return {n:a.filter((v,i)=>i%4===3&&v>20).length,hash:a.reduce((n,x)=>Math.imul(n^x,16777619),2166136261)>>>0};
}
function idle() {
 return new Promise((res,rej)=>{const t=setTimeout(()=>rej(Error(JSON.stringify({events,errors}))),9000);map.once('idle',()=>{clearTimeout(t);res()});map.triggerRepaint();});
}
window.init=async()=>{map?.remove();
 window.events=[];window.errors=[];
 map=new maplibregl.Map({container:'map',center:[0,0],zoom:8,attributionControl:false,renderWorldCopies:false,fadeDuration:0,localIdeographFontFamily:'sans-serif',canvasContextAttributes:{preserveDrawingBuffer:true},style:{
 version:8,sources:{test:{type:'geojson',data:newData()}},glyphs:location.origin+'/glyph/{fontstack}/{range}.pbf',
 layers:types.map(id=>({id,type:id==='rail'?'line':'symbol',source:'test',filter:['==',['get','kind'],id],...(id==='rail'?{paint:{'line-width':4,'line-color':'blue'}}:{layout:{'text-field':['get','name'],'text-size':36,'text-font':['Atlas Test'],'text-allow-overlap':true},paint:{'text-color':'#a00000'}})}))
 }});
 map.on('error',e=>errors.push(String(e.error)));
 installHanVariants(map,'zh-Hant',location.href,{onEvent:e=>events.push(e)});
 await idle();return snapshot();
};
window.snapshot=()=>({view:types.map(id=>[id,hash(id)]),rendered:map.queryRenderedFeatures().map(f=>f.id).sort(),events:[...events],errors:[...errors]});
window.demand=async()=>{map.jumpTo({center:[10,0]});await idle();map.getSource('test').setData(newData());map.jumpTo({center:[0,0]});await idle();return snapshot();};
window.waitIdle=idle;
window.removeMap=()=>map.remove();
