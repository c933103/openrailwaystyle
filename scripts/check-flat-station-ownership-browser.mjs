import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {launchBrowser} from './browser.mjs';

const root=process.env.ATLAS_FIXTURE_ROOT??fileURLToPath(new URL('../',import.meta.url));
const asset=resolve(root,'styles/flat-frame.mjs');
const {outputFiles:[bundle]}=await build({entryPoints:[asset],bundle:true,format:'esm',write:false});
const {layers}=JSON.parse(await readFile(resolve(root,'styles/world.style.json'),'utf8'));
const paints=[
  ['station-stationLow-small-names','#ff0000'],
  ['station-stationMed-small-names','#0000ff'],
];
const fixtureLayers=paints.map(([id,color])=>{
  const layer=layers.find(layer=>layer.id===id);
  assert.ok(layer,id);
  return {...layer,paint:{...layer.paint,'text-color':color,'text-halo-width':0}};
});
fixtureLayers.push({id:'station-major-3-names',type:'symbol',source:'blocker','source-layer':'fixture',
  layout:{'text-field':['get','name'],'text-size':20},paint:{'text-color':'#333333'}});
fixtureLayers.push({id:'city',type:'symbol',source:'places','source-layer':'city',
  layout:{'text-field':['get','name'],'text-size':19},paint:{'text-color':'#008000'}});
const server=createServer((req,res)=>{
  if(req.url==='/frame.mjs'){
    res.setHeader('content-type','text/javascript');return res.end(bundle.contents);
  }
  if(req.url==='/'){res.setHeader('content-type','text/html');return res.end('<canvas width="640" height="290"></canvas>');}
  res.writeHead(404).end();
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
  const firefoxPath=process.env.FIREFOX_EXECUTABLE;
  browser=firefoxPath||process.env.ATLAS_FIXTURE_ENGINE==='firefox'
    ? await launchBrowser({engine:'firefox',executablePath:firefoxPath,firefoxUserPrefs:{'webgl.disabled':true}})
    : await launchBrowser({executablePath:process.env.CHROMIUM_EXECUTABLE});
  const context=await browser.newContext();
  const page=await context.newPage();
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.goto(origin);
  const rows=await page.evaluate(async layers=>{
    const {compileFlatFrame}=await import('/frame.mjs');
    const draw=compileFlatFrame(layers);
    const ctx=document.querySelector('canvas').getContext('2d');
    const cam={zoom:6.5,width:640,height:290,tileTransform:()=>[640,0,0,290,0,0]};
    const tile={x:0,y:0,z:1,worldX:0};
    function vector(points){
      return [{tile,vector:{layer:()=>points.map(([id,name,x])=>({id,type:1,extent:100,
        paths:[[{x,y:40}]],properties:{id,name,station_size:'small'}}))}}];
    }
    function sample(phase,zoom,med,block=[],lowId='node-7'){
      const hits=[];
      cam.zoom=zoom;
      const f=new Map([['stationLow',vector([[lowId,'Low',15]])],
        ...(med===null?[]:[['stationMed',vector(med)]]),
        ['places',vector([['node-7','City',83]])],['blocker',vector(block)]]);
      draw(ctx,cam,f,{onSymbol:(g,l)=>hits.push([g.id,l.feature.id,l.label])});
      const data=ctx.getImageData(0,0,640,290).data,ink=[0,0,0];
      for(let i=0;i<data.length;i+=4){
        const [r,g,b,a]=data.subarray(i,i+4);
        if(a>50&&r>100&&g<30&&b<30)ink[0]++;
        if(a>50&&b>100&&g<30&&r<30)ink[1]++;
        if(a>50&&g>70&&r<30&&b<30)ink[2]++;
      }
      return {phase,ink,hits};
    }
    const medium=[['node-7','Same',42],['way-7','Same',61]];
    return [sample('pending',6.5,null),sample('overlap',6.5,medium),
      sample('missing-name',6.5,[['node-7','',42]]),sample('lower-band',5.99,medium),
      sample('upper-band',7,medium),sample('collision',6.5,[medium[0]],[['node-9','Wide conflict',42]]),
      ...(()=>{
        const low='node-7-train-train-station',med='node-7-train-station';
        const clustered=[[med,'Same',42],['way-7-train-station','Same',61]];
        return [sample('cluster-pending',6.5,null,[],low),
          sample('cluster-overlap',6.5,clustered,[],low),
          sample('cluster-missing-name',6.5,[[med,'',42]],[],low),
          sample('cluster-collision',6.5,[clustered[0]],[['node-9','Wide conflict',42]],low),
          sample('cluster-recovery',6.5,clustered,[],low),
          sample('cluster-retired',6.5,null,[],low),
          sample('cluster-recovery-again',6.5,clustered,[],low)];
      })()];
  },fixtureLayers);
  console.log(JSON.stringify({engine:browser.browserType().name(),version:browser.version(),rows},null,2));
  assert.deepEqual(rows.map(r=>r.ink.map(n=>n>0)),[
    [true,false,true],[false,true,true],[true,false,true],[false,false,true],[false,true,true],[true,false,true],
    [true,false,true],[false,true,true],[true,false,true],[true,false,true],[false,true,true],[true,false,true],[false,true,true],
  ],'painted source at provider transition');
  assert.deepEqual(rows[1].hits.map(h=>h.slice(1)),[['node-7','Same'],['way-7','Same'],['node-7','City']]);
  for(const row of rows.filter(row=>['cluster-overlap','cluster-recovery','cluster-recovery-again'].includes(row.phase)))
    assert.deepEqual(row.hits.map(h=>h.slice(1)),[['node-7-train-station','Same'],['way-7-train-station','Same'],['node-7','City']],row.phase);
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
