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

test('each full opaque background replaces the frame once, even on return to an empty view',()=>{
  const camera={width:800,height:640,zoom:15};
  const draw=compileFlatFrame([{id:'paper',type:'background',paint:{'background-color':'#f2f1e9'}}]);
  for (const scale of [1,1.25,2,3]){
    const calls=[];
    const ctx={canvas:{width:800*scale,height:640*scale},globalAlpha:1,globalCompositeOperation:'source-over',filter:'none',
      getTransform:()=>({a:scale,b:0,c:0,d:scale,e:0,f:0}),save(){},restore(){},
      clearRect(){calls.push('clear');},fillRect(){calls.push('fill');}};
    for(const zoom of [15,12.5,6]){
      draw(ctx,{...camera,zoom},new Map());
      assert.deepEqual(calls.splice(0),['fill']);
    }
  }
});

test('uncovered, translucent and filtered frames still clear before painting',()=>{
  const camera={width:96,height:72,zoom:14};
  const bg={id:'any',type:'background',paint:{'background-color':'#335577'}};
  for(const [layers,state,expected] of [
    [[],{},0],[[{...bg,layout:{visibility:'none'}}],{},0],[[{...bg,minzoom:15}],{},0],
    [[{...bg,paint:{'background-pattern':'x'}}],{},0],
    [[{...bg,paint:{'background-color':'rgba(50,50,50,.4)'}}],{},1],
    [[{...bg,paint:{...bg.paint,'background-opacity':.6}}],{},1],
    [[bg],{globalAlpha:.8},1],[[bg],{globalCompositeOperation:'lighter'},1],
    [[bg],{filter:'blur(2px)'},1],[[bg],{canvas:{width:120,height:120}},1],
    [[bg],{getTransform:()=>({a:1,b:0,c:0,d:1,e:1,f:1})},1],
  ]){
    const calls=[];
    const ctx={canvas:{width:96,height:72},globalAlpha:1,globalCompositeOperation:'source-over',filter:'none',
      getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0}),save(){},restore(){},
      clearRect(){calls.push('clear');},fillRect(){calls.push('fill');},...state};
    compileFlatFrame(layers)(ctx,camera,new Map());
    assert.deepEqual(calls,expected?['clear','fill']:['clear']);
  }
});
