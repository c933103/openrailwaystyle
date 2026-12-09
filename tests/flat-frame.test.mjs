import assert from 'node:assert/strict';
import test from 'node:test';
import {compileFlatFrame} from '../styles/flat-frame.mjs';

test('frame respects style order, camera zoom and explicitly reports unsupported layers', () => {
  const calls = [];
  const camera = {width:256,height:128,zoom:4.25,tileTransform:()=>[1,0,0,1,0,0]};
  const ctx = {globalAlpha:1,save(){calls.push(['save']);},restore(){calls.push(['restore']);},
    clearRect(...rect){calls.push(['clear',...rect]);},fillRect(...rect){calls.push(['fill',this.fillStyle,...rect]);},
    transform(){},drawImage(image){calls.push(['raster',image]);}};
  const draw = compileFlatFrame([
    {id:'background',type:'background',paint:{'background-color':'#557799'}},
    {id:'base',type:'raster',source:'base',paint:{'raster-opacity':1}},
    {id:'invisible',type:'symbol',minzoom:5},
    {id:'hidden',type:'symbol',layout:{visibility:'none'}},
    {id:'labels',type:'symbol'},
    {id:'pattern',type:'fill','source-layer':'area',paint:{'fill-pattern':'pattern'}},
  ]);
  const report = draw(ctx,camera,new Map([['base',[{tile:{},image:'decoded'}]]]));
  assert.deepEqual(calls.filter(c=>['clear','fill','raster'].includes(c[0])),
    [['clear',0,0,256,128],['fill','rgba(85,119,153,1)',0,0,256,128],['raster','decoded']]);
  assert.deepEqual([...report.layerDraws],[['background',1],['base',1]]);
  assert.deepEqual(report.unsupported,['labels','pattern']);
  assert.equal(calls.filter(c=>c[0]==='save').length,calls.filter(c=>c[0]==='restore').length);
});

test('vector frames clip each nonempty tile once per style layer, without combining styled strokes', () => {
  const calls=[];
  const camera={width:256,height:128,zoom:4.25,tileTransform:()=>[128,0,0,128,0,0]};
  const stack=[];
  const ctx={globalAlpha:0.8,shadowColor:'unchanged',lineWidth:8,
    save(){stack.push({globalAlpha:this.globalAlpha,lineWidth:this.lineWidth,strokeStyle:this.strokeStyle});},
    restore(){Object.assign(this,stack.pop());},
    clearRect(){},beginPath(){},moveTo(){},lineTo(){},closePath(){},
    clip(){calls.push('clip');},
    setLineDash(dash){this.dash=dash;},
    stroke(){calls.push([this.strokeStyle,this.lineWidth,this.globalAlpha,this.dash]);},
  };
  const segment=(id,size,colour,opacity,x)=>({id,type:2,extent:256,
    properties:{size,colour,opacity},paths:[[{x,y:64},{x:160,y:120}]]});
  const draw=compileFlatFrame([{id:'rail',type:'line',source:'routes','source-layer':'rail',
    paint:{'line-color':['get','colour'],'line-width':['get','size'],
      'line-opacity':['get','opacity'],'line-dasharray':[1,2]}}]);
  const layer=()=>[segment(1,5,'#ff0000',0.25,-5),segment(2,2,'#0000ff',0.5,37),
    segment(3,2,'#000000',0,42)];
  const report=draw(ctx,camera,new Map([['routes',[
    {tile:{z:4,x:6,y:8},vector:{layer}},
    {tile:{z:4,x:7,y:8},vector:{layer:()=>[]}},
  ]]]));
  assert.deepEqual(calls,['clip',['rgba(255,0,0,1)',5,0.2,[5,10]],['rgba(0,0,255,1)',2,0.4,[2,4]]]);
  assert.equal(report.layerDraws.get('rail'),2);
  assert.equal(stack.length,0);
  assert.equal(ctx.globalAlpha,0.8);
  assert.equal(ctx.lineWidth,8);
});

test('station growth counts only selected layers and distinguishes complete-empty from missing coverage', () => {
  const camera={width:400,height:250,zoom:7.5,tileTransform:()=>[1,0,0,1,0,0]};
  const context={save(){},restore(){},clearRect(){},beginPath(){},rect(){},clip(){},
    arc(){},fill(){},stroke(){},moveTo(){},lineTo(){},closePath(){}};
  const tile={z:7,x:0,y:0};
  const layers=[['station-stationMed-dots','stationMed'],['station-curated-fallback-dots','stationMajor']]
    .map(([id,source])=>({id,source,'source-layer':source,type:'circle'}));
  const frames=compileFlatFrame(layers);
  const points=[40,150,320].map((x,id)=>({id,type:1,extent:1,properties:{id:'node-'+id},paths:[[{x,y:100}]]}));
  const sources=new Map([['stationMed',[{tile,vector:{layer:()=>points}}]]]);
  const measure=({selected,complete,allowFeature})=>{
    let factor;
    frames(context,camera,sources,{allowFeature,stationCoverage:source=>complete.includes(source),
      stationLayerSelected:id=>selected.includes(id),stationGrowthFrame:value=>(factor=value)});
    return factor;
  };
  const [med,curated]=layers.map(layer=>layer.id);
  const mask=id=>id!==curated;
  assert.equal(measure({selected:[med],complete:['stationMed'],allowFeature:mask}),1.8);
  assert.equal(measure({selected:[med,curated],complete:['stationMed'],allowFeature:mask}),1);
  assert.equal(measure({selected:[med,curated],complete:['stationMed','stationMajor'],allowFeature:mask}),1.8);
  assert.equal(measure({selected:[med],complete:[],allowFeature:mask}),1);
});
