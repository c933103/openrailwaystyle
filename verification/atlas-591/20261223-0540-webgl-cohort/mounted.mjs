import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {chromium} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';
import assert from 'node:assert/strict';
const html='<!doctype html><meta charset="utf-8"><style>html,body,#map{margin:0;width:100%;height:100%}</style><link rel="stylesheet" href="/maplibre.css"><script src="/maplibre.js"></script><div id="map"></div>';
const served=[];
const server=createServer(async(req,res)=>{
 try{
  let path=new URL(req.url,'http://localhost').pathname.slice(1),f=path;
  if(!path)return res.writeHead(200,{'content-type':'text/html'}).end(html);
  if(['fixture-cross-data.json','fixture-cross-receipt.json','style-subset.json'].includes(path))f='previous/'+path;
  else if(path.startsWith('data/station-projections/'))f='previous/mongolia-site/'+path;
  else if(path.startsWith('glyphs/'))f='glyphs/'+path.split('/').at(-1);
  else if(!['browser-bundle.js','browser-old.js','maplibre.js','maplibre.css'].includes(path))return res.writeHead(404).end();
  const b=await readFile(f);served.push({path,bytes:b.length});
  return res.writeHead(200,{'content-type':path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':path.endsWith('.json')?'application/json':'application/octet-stream'}).end(b);
 }catch(e){return res.writeHead(404).end(String(e))}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port+'/',browser=await chromium.launch({executablePath:resolve('../atlas-0240-projection/cft/chrome-headless-shell-linux64/chrome-headless-shell'),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const ctx=await browser.newContext({viewport:{width:640,height:480},deviceScaleFactor:1,serviceWorkers:'block'});
let results={browser:browser.version(),cases:[],outside:[],pageErrors:[]};await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():(results.outside.push(r.request().url()),r.abort()));
const cases=[
 {name:'tolgoit',arm:'main',scenario:'normal',lang:'local'},
 {name:'tolgoit',arm:'candidate',scenario:'normal',lang:'local'},
 {name:'tolgoit',arm:'candidate',scenario:'versioned',lang:'en'},
 {name:'tolgoit',arm:'candidate',scenario:'stale',lang:'local'},
 {name:'tolgoit',arm:'candidate',scenario:'displaced',lang:'en'},
 {name:'tolgoit',arm:'candidate',scenario:'different',lang:'en'},
 {name:'tolgoit',arm:'candidate',scenario:'fail-anchor',lang:'local'},
 {name:'tavan',arm:'main',scenario:'normal',lang:'local'},
 {name:'tavan',arm:'candidate',scenario:'normal',lang:'local'},
 {name:'sukh',arm:'main',scenario:'cold-edge',lang:'en'},
 {name:'sukh',arm:'candidate',scenario:'cold-edge',lang:'en'},
 {name:'sukh',arm:'candidate',scenario:'fail-destination',lang:'en'},
 {name:'sukh',arm:'candidate',scenario:'fail-parent',lang:'en'},
 {name:'sukh',arm:'main',scenario:'normal',lang:'en'},
 {name:'sukh',arm:'candidate',scenario:'normal',lang:'en'},
 {name:'sukh',arm:'candidate',scenario:'cohort-normal',lang:'en'},
 {name:'tolgoit',arm:'candidate',scenario:'same-name',lang:'en'},
 {name:'tolgoit',arm:'candidate',scenario:'delay-anchor',lang:'en'},
 {name:'tolgoit',arm:'candidate',scenario:'delay-direct',lang:'en'},
 {name:'sukh',arm:'candidate',scenario:'dynamic-fallback',lang:'en'},
];
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function witness(r,projected,label=true){
 const expected=projected?r.visual:r.providerPoint;
 const marks=r.target.filter(f=>f.layer==='station-stations-dots');
 assert(marks.length,'no marker: '+JSON.stringify(r).slice(0,500));
 assert(marks.every(m=>dist(m.point,expected)<.8),'marker displaced');
 assert(marks.every(m=>!!m.props.atlas_join_generation===projected),'wrong projection flag');
 if(label){const texts=r.target.filter(f=>f.layer.startsWith('station-detail-'));assert(texts.length,'no native label');assert(texts.every(m=>dist(m.point,expected)<.8),'label feature disagrees');assert(texts.every(m=>m.props.atlas_language===r.lang));}
 return {markers:marks.length,labels:r.target.filter(f=>f.layer.startsWith('station-detail-')).length,maxError:Math.max(...marks.map(m=>dist(m.point,expected)))};
}
async function settle(p,previous=0){await p.waitForFunction(n=>fixture.read().idle>n,previous,{timeout:12000});await p.waitForTimeout(170);return p.evaluate(()=>fixture.read());}
try{
 for(const opts of cases.filter(x=>!process.env.CASE||[x.name,x.arm,x.scenario,x.lang].join("-")===process.env.CASE)){
  const page=await ctx.newPage();page.on('pageerror',e=>results.pageErrors.push(String(e)));page.on('console',e=>{if(e.type()==='error')console.log('console',e.text().slice(0,180))});
  const begin=served.length,stem=[process.env.OLD?'per-level':'cohort',opts.name,opts.arm,opts.scenario,opts.lang].join('-');
  await page.goto(origin);await page.addScriptTag({url:origin+(process.env.OLD?'browser-old.js':'browser-bundle.js'),type:'module'});
  await page.waitForFunction(()=>typeof mountFixture==='function');await page.evaluate(o=>mountFixture(o),opts);
  let pending=null;
  if(opts.scenario==='delay-anchor'){
   pending=await settle(page);witness(pending,false);
   await page.locator('canvas.maplibregl-canvas').screenshot({path:'screens/'+stem+'-pending.png'});
   await page.evaluate(()=>fixture.promote());
  }else if(opts.scenario==='dynamic-fallback'){
    pending=await settle(page);witness(pending,false,false);
    const accepted=await page.evaluate(()=>fixture.promote());assert.equal(accepted,false);
  }else if(opts.scenario==='delay-direct'){
   await page.waitForFunction(()=>fixture.read().trace.some(x=>x.type==='join'),null,{timeout:10000});
   await page.waitForTimeout(350);pending=await page.evaluate(()=>fixture.read());
   assert.equal(pending.target.length,0);
   await page.locator('canvas.maplibregl-canvas').screenshot({path:'screens/'+stem+'-pending.png'});
   await page.evaluate(()=>fixture.release());
  }
  const r=opts.scenario==='dynamic-fallback'?await page.evaluate(()=>fixture.read()):await settle(page,pending?.idle??0),row={opts,stages:{ready:r}};
  if(pending)row.stages.pending=pending;
  if(opts.scenario==='delay-anchor'){
    const series=r.transition.filter(x=>x.frames>pending.frames);
    row.promotion={frames:series.length,blank:series.filter(x=>x.source+x.visual===0).length,dual:series.filter(x=>x.source&&x.visual).length,source:series.filter(x=>x.source).length,visual:series.filter(x=>x.visual).length};
    console.log('PROMOTION',JSON.stringify(row.promotion));
  }
  if(process.env.CASE)await writeFile("results/debug-case.json",JSON.stringify(r,null,2));
  const desired=opts.arm==='candidate'&&!['stale','displaced','different','fail-anchor','fail-destination','fail-parent','dynamic-fallback'].includes(opts.scenario);
  if(process.env.OLD){const m=r.target.filter(f=>f.layer==='station-stations-dots');assert(m.some(x=>x.props.atlas_join_generation)&&m.some(x=>!x.props.atlas_join_generation));row.witness={duplicate:true,markerPoints:m.map(x=>x.point)};}
  else if(opts.scenario==='cold-edge'&&opts.arm==='main'){assert.equal(r.target.length,0);row.witness={baselineBlank:true};}
  else row.witness=witness(r,desired,!['fail-destination','fail-parent','dynamic-fallback'].includes(opts.scenario));
  if(opts.scenario==='dynamic-fallback'){assert.deepEqual(r.cohorts[0].levels,[16,15]);assert(r.cohorts[0].rejected);}
  if(opts.scenario==='same-name')assert(r.distinct.some(x=>x.layer==='station-stations-dots'&&x.props.atlas_name===r.target[0].props.atlas_name));
  if(desired){
   const mark=r.target.find(x=>x.layer==='station-stations-dots');
   assert.equal(mark.props.atlas_join_version_verified,opts.scenario==='versioned');
   assert.equal(mark.props.atlas_language,opts.lang);
   assert.equal(mark.props.atlas_join_source_lon,JSON.parse(await readFile('previous/fixture-cross-data.json')).stations[opts.name].source[0]);
  }
  await page.locator('canvas.maplibregl-canvas').screenshot({path:'screens/'+stem+'.png'});
  if(opts.name==='tolgoit'&&opts.arm==='candidate'&&opts.scenario==='normal'){
   await page.evaluate(()=>fixture.move(17.65));const frac=await settle(page,r.idle);row.stages.fractional=frac;witness(frac,true);
   await page.evaluate(()=>fixture.move(17.3,.02));let away=await settle(page,frac.idle);
   await page.evaluate(()=>fixture.move(17.3));const back=await settle(page,away.idle);row.stages.return=back;witness(back,true);
   await page.locator('canvas.maplibregl-canvas').screenshot({path:'screens/'+stem+'-return.png'});
   await page.evaluate(()=>fixture.language('en'));const en=await settle(page,back.idle);witness(en,true);row.stages.en=en;
   await page.evaluate(()=>fixture.language('local'));const local=await settle(page,en.idle);witness(local,true);row.stages.local=local;
  }
  row.http=served.slice(begin);results.cases.push(row);
  console.log(stem,JSON.stringify({desired,witness:row.witness,requests:r.trace.filter(x=>x.type==='raw').length,join:r.trace.filter(x=>x.type==='join').length,errors:r.errors}));
  await page.evaluate(()=>fixture.close());await page.close();
 }
 assert.deepEqual(results.outside,[]);assert.deepEqual(results.pageErrors,[]);
}catch(e){results.error=e.stack;console.error(e)}
finally{await writeFile('results/'+(process.env.OLD?'per-level-webgl':'mounted-webgl')+'.json',JSON.stringify(results,null,2));await ctx.close();await browser.close();server.close()}
if(results.error)process.exitCode=1;
