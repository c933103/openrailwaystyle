import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import assert from 'node:assert/strict';
import {chromium,firefox} from '/opt/codex/cua_node/lib/node_modules/playwright/index.mjs';
const html='<!doctype html><style>html,body,#map{margin:0;width:100%;height:100%;position:relative}</style><div id="map"></div>';
const served=[];
const server=createServer(async(req,res)=>{
 try{
  if(req.url==='/')return res.writeHead(200,{'content-type':'text/html'}).end(html);
  const path=req.url.slice(1);
  const stable=['main.js','candidate.js','candidate-before-demand.js','fixture-data.json','fixture-receipt.json','fixture-cross-data.json','fixture-cross-receipt.json','style-subset.json','mongolian.woff2'];
  const member=/^data\/station-projections\/(?:manifests\/[a-f0-9]{64}\.json|indexes\/[a-f0-9]{64}\.json|members\/[a-f0-9]{64}\/3\/[0-7]\/[0-7]\.bundle\.gz)$/.test(path);
  if(stable.includes(path)||member){
   const f=member?path.replace(/^data\//,'projection-data/'):path;let b;try{b=await readFile(f)}catch(e){if(!member)throw e;b=await readFile(join('mongolia-site',path))}served.push({path,bytes:b.length});
   return res.writeHead(200,{'content-type':path.endsWith('.js')?'text/javascript':path.endsWith('.json')?'application/json':path.endsWith('.woff2')?'font/woff2':'application/octet-stream'}).end(b);
  }res.writeHead(404).end();
 }catch(e){res.writeHead(500).end(String(e))}
});
await mkdir('screens',{recursive:true});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port+'/',engine=process.env.FIXTURE_BROWSER??'chromium';
const browser=engine==='firefox'?await firefox.launch({executablePath:resolve('../atlas-firefox-test/browsers/firefox-1497/firefox/firefox'),headless:true,timeout:30000,firefoxUserPrefs:{'webgl.disabled':true,'gfx.webrender.software':true}}):await chromium.launch({executablePath:resolve('../atlas-0240-projection/cft/chrome-headless-shell-linux64/chrome-headless-shell'),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const ctx=await browser.newContext({viewport:{width:640,height:480},deviceScaleFactor:1,serviceWorkers:'block'}),results={version:browser.version(),engine,cases:[],outside:[],pageErrors:[]};
await ctx.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():(results.outside.push(r.request().url()),r.abort()));
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function nearest(s,at){return s.frame.arcs.length?Math.min(...s.frame.arcs.map(a=>dist(a,at))):Infinity}
async function state(p,cond,description){
 try{await p.waitForFunction(cond,null,{timeout:12000});}
 catch(e){console.error('STATE TIMEOUT',description,JSON.stringify(await p.evaluate(()=>typeof fixture==='undefined'?{}:fixture.read())).slice(0,5000));throw e;}
 await p.waitForTimeout(120);return p.evaluate(()=>fixture.read());
}
const cases=process.env.LANGUAGE_ONLY?[{name:'tolgoit',arm:'candidate',scenario:'language-reload',lang:'local'},{name:'tolgoit',arm:'candidate',scenario:'displaced',lang:'local'}]:process.env.COLD_EDGE? [{name:'sukh',arm:'candidate-before-demand',scenario:'cold-edge',lang:'en'},{name:'sukh',arm:'candidate',scenario:'cold-edge',lang:'en'}] : [
 {name:'tolgoit',arm:'main',scenario:'normal',lang:'local'},
 {name:'tolgoit',arm:'candidate',scenario:'delay-anchor',lang:'local'},
 {name:'tolgoit',arm:'candidate',scenario:'fail-anchor',lang:'local'},
 {name:'tolgoit',arm:'candidate',scenario:'stale',lang:'local'},
 {name:'tolgoit',arm:'candidate',scenario:'delay-provider',lang:'en'},
 {name:'tolgoit',arm:'candidate',scenario:'versioned',lang:'en'},
 {name:'tavan',arm:'main',scenario:'normal',lang:'local'},
 {name:'tavan',arm:'candidate',scenario:'normal',lang:'local'},
 {name:'tavan',arm:'candidate',scenario:'different',lang:'local'},
 {name:'sukh',arm:'main',scenario:'normal',lang:'en'},
 {name:'sukh',arm:'candidate',scenario:'normal',lang:'en'},
];
try{
 for(const opts of cases){
  const p=await ctx.newPage();p.on('pageerror',e=>results.pageErrors.push(String(e)));p.on('console',msg=>{if(msg.type()==='error')console.log('console',msg.text().slice(0,300))});
  const begin=served.length;await p.goto(origin);await p.addScriptTag({url:origin+opts.arm+'.js',type:'module'});await p.waitForFunction(()=>typeof mountFixture==='function');
  const stem=[opts.name,opts.arm,opts.scenario,opts.lang].join('-');await p.evaluate(o=>mountFixture({...o,arm:o.arm==='candidate-before-demand'?'candidate':o.arm}),opts);
  const row={opts,stages:{}};
  if(opts.scenario==='delay-anchor'){
   const first=await state(p,()=>{const s=fixture.read();return s.rawState==='ready'&&s.auxState==='loading'&&s.frame.arcs.length>0&&s.frame.text.length>0},'pending anchor');
   row.stages.pending=first;
   assert(nearest(first,first.source)<1);assert(first.hitsAtSource.some(x=>!x.projection));assert.equal(first.status.loading,false);
   await p.locator('canvas').screenshot({path:'screens/'+engine+'-'+stem+'-pending.png'});
   await p.evaluate(()=>fixture.releaseAnchor());
  }else if(opts.scenario==='delay-provider'){
   const first=await state(p,()=>{const s=fixture.read();return s.rawState==='loading'&&s.auxState==='ready'},'pending provider');
   assert.equal(first.frame.arcs.length,0);row.stages.pending=first;await p.evaluate(()=>fixture.releaseProvider());
  }
  const desired=opts.arm==='candidate'&&!['fail-anchor','stale','different','displaced'].includes(opts.scenario);
  if(opts.scenario==='cold-edge'){
   let r=await state(p,()=>{const s=fixture.read();return s.auxState==='ready'&&s.rawState==='ready'},'cold edge sources terminal');
   if(desired)r=await state(p,()=>{const s=fixture.read();return s.hitsAtAnchor.some(h=>h.projection)},'cold edge targeted provider');
   assert.equal(r.raw.length,0);const hits=r.hitsAtAnchor;
   if(desired){assert(nearest(r,r.anchor)<.7);assert(hits.some(h=>h.projection));assert(r.textHits.some(h=>h.projection));}
   else {assert(!hits.some(h=>h.projection));assert(!r.frame.text.some(t=>t.t==='Sükhbaatar'));}
   const supplemental=r.trace.filter(x=>x.scheme==='providerfixture'&&x.phase==='start'&&x.x===52101);
   assert.equal(supplemental.length,desired?1:0);row.stages.ready=r;row.http=served.slice(begin);results.cases.push(row);
   console.log(stem,JSON.stringify({desired,supplemental:supplemental.length,labels:r.frame.text.map(t=>t.t),hits:hits.length}));
   await p.locator('canvas').screenshot({path:'screens/'+engine+'-'+stem+'-ready.png'});await p.evaluate(()=>fixture.close());await p.close();continue;
  }
  const s=await state(p,()=>{const s=fixture.read();return s.rawState==='ready'&&s.frame.arcs.length>0&&s.frame.text.length>0},'settled '+stem);
  // Candidate normal state may settle before anchor. Require explicit ready or fail.
  let r=s;
  if(opts.arm==='candidate')r=await state(p,()=>{const s=fixture.read();return ['ready','failed'].includes(s.auxState)&&s.rawState==='ready'&&s.frame.text.length>0},'anchor terminal '+stem);
  row.stages.ready=r;
  const err=nearest(r,desired?r.anchor:r.providerPoint);
  assert(err<.7,stem+' '+err);
  assert.equal(r.raw.length,1);assert(r.raw[0].props.atlas_language===opts.lang);assert(!r.raw[0].props.atlas_anchor_generation);
  const expectedProperties=r.raw[0].props;
  const hits=desired?r.hitsAtAnchor:r.hitsAtSource;
  assert(hits.some(h=>h.layer==='station-stations-dots'));
  if(desired){
   assert(hits.every(h=>h.projection));assert(hits.every(h=>JSON.stringify(h.props)===JSON.stringify(expectedProperties)));
   assert(hits.some(h=>h.projection.versionVerified=== (opts.scenario==='versioned')));
   assert(r.textHits.some(h=>h.layer.startsWith('station-detail-')&&h.projection&&JSON.stringify(h.props)===JSON.stringify(expectedProperties)));
  }else assert(hits.some(h=>!h.projection));
  if(opts.scenario==='fail-anchor'){assert.equal(r.auxState,'failed');assert(!r.status.errors.includes('stationAnchor'));}
  if(opts.lang==='en')assert(r.frame.text.some(t=>t.t.includes(opts.name==='sukh'?'Sükhbaatar':'Tolgoit')));
  if(opts.lang==='local')assert(r.frame.text.some(t=>t.vertical));
  await p.locator('canvas').screenshot({path:'screens/'+engine+'-'+stem+'-ready.png'});
  if(opts.scenario==='language-reload'){
   for(const lang of ['en','local']){
    await p.evaluate(l=>fixture.language(l),lang);
    const after=await state(p,lang==='en'?()=>{const s=fixture.read();return s.rawState==='ready'&&s.raw[0]?.props.atlas_language==='en'&&s.frame.text.some(t=>t.t==='Tolgoit')&&s.hitsAtAnchor.some(h=>h.projection)}:()=>{const s=fixture.read();return s.rawState==='ready'&&s.raw[0]?.props.atlas_language==='local'&&s.frame.text.some(t=>t.vertical)&&s.hitsAtAnchor.some(h=>h.projection)},'language reload');
    assert(!after.textHits.some(h=>h.props.atlas_language!==lang));assert(nearest(after,after.anchor)<.7);
    row.stages['lang-'+lang]=after;
   }
  }
  if(opts.scenario==='delay-anchor'){
   const first=row.stages.pending;
   const matched=first.frame.text.filter(t=>t.t.includes('Толгойт')||t.vertical);
   assert(matched.length>0);
   for(const t of matched){
    const other=r.frame.text.find(x=>x.t===t.t);
    assert(other,'missing preserved provider text '+t.t);
    assert(Math.hypot(other.x-t.x-(r.anchor[0]-r.source[0]),other.y-t.y-(r.anchor[1]-r.source[1]))<1.2,'script moved differently');
   }
   assert(!r.hitsAtSource.some(h=>h.layer==='station-stations-dots'));
   await p.evaluate(()=>fixture.move(17.65));
   const fractional=await state(p,()=>{let s=fixture.read();return s.rawState==='ready'&&s.auxState==='ready'&&s.hitsAtAnchor.some(x=>x.projection)},'fractional');
   row.stages.fractional=fractional;
   await p.evaluate(()=>fixture.move(17.3,.020,0));
   await state(p,()=>fixture.read().rawState==='ready','away');
   await p.evaluate(()=>fixture.move(17.3));
   const ret=await state(p,()=>{let s=fixture.read();return s.rawState==='ready'&&s.auxState==='ready'&&s.hitsAtAnchor.some(x=>x.projection)},'return');
   row.stages.return=ret;assert(nearest(ret,ret.anchor)<.7);await p.locator('canvas').screenshot({path:'screens/'+engine+'-'+stem+'-return.png'});
  }
  row.errorPx=err;row.http=served.slice(begin);results.cases.push(row);
  console.log(stem,JSON.stringify({expected:desired?'anchor':'source',error:err,raw:r.rawState,aux:r.auxState,labels:r.frame.text.map(t=>t.t),hits:hits.map(x=>x.layer),requests:r.trace.length}));
  await p.evaluate(()=>fixture.close());await p.close();
 }
 assert.equal(results.outside.length,0);assert.equal(results.pageErrors.length,0);
}catch(e){results.error=e.stack;console.error(e)}
finally{await writeFile('mounted-provider-'+(process.env.LANGUAGE_ONLY?'language-':process.env.COLD_EDGE?'cold-':'')+engine+'.json',JSON.stringify(results,null,2));await ctx.close();await browser.close();server.close();}
if(results.error)process.exitCode=1;
