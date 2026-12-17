import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFileSync,appendFileSync,readFileSync} from 'node:fs';
import {serve,rows,center,meta,req,W,H,a,b,av,bv,bad} from './server.mjs';
const state={},server=serve(state);
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await req('playwright').chromium.launch({executablePath:process.env.ATLAS_CHROMIUM||undefined,
    args:['--use-angle=swiftshader','--enable-webgl','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
const release=process.argv.includes('--release');
const prefix=release?'evidence/release-':'evidence/';
const cases=[],results=prefix+'runs.jsonl';
writeFileSync(results,'');
const sha=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
const simplify=s=>Object.fromEntries(Object.entries(s.crops).map(([k,v])=>[k,v.hash]));
function check(s,rs,vector,full=true){
    assert.deepEqual(s.errors,[]);
    for(const list of [s.raw,s.rendered]){
        const wanted=rs.filter(r=>list===s.raw||r.id!==19).sort((a,b)=>a.id-b.id);
        assert.deepEqual(list.map(r=>r[0]),wanted.map(r=>r.id));
        for(const [id,key,name,ordinal,source,layer,geometry] of list){
            const row=rs.find(r=>r.id===id);
            assert.deepEqual([key,name,ordinal],[row.key,row.name,id]);
            if(list===s.rendered){
                assert.equal(source,row.source);assert.equal(layer,vector?'fixture':'');
            }
            assert.equal(geometry.type,row.feature.geometry.type);
            const coords=geometry.coordinates.flat(),expected=row.feature.geometry.coordinates.flat();
            assert.equal(coords.length,expected.length);
            assert.ok(coords.every((x,i)=>Math.abs(x-expected[i])<1e-8));
        }
    }
    if(full){
        assert.equal(s.tiles.length,1);
        for(const [key,crop] of Object.entries(s.crops))assert.ok(crop.ink>=50,key+' missing');
        assert.equal(s.crops.wrap.bands,3);
    }
}
function matches(got,ref,keys){
    for(const key of keys)assert.deepEqual(got.crops[key],ref.crops[key],key+' pixels');
}
const stable=['ordinary','baseA','baseB','unsupported','regional','rail','independent'];
const varied=['a','b','winner','wrap'];
async function run(type,region,arm){
    const vector=type==='vector',held=['held','shard','503','wrong','supersede','style','pan','default'].includes(arm);
    const control=['nominal','oracle','oracle-one'].includes(arm),single=['default','shard'].includes(arm);
    const face=control?null:arm==='default'?'explicit':arm==='shard'?'shard':release?'production':region;
    const requests=face==='production'?2:1;
    const normal=rows(control||arm==='bare'?'bare':single?'single':'pairs');
    const rs=structuredClone(normal);
    if(arm==='unsupported')for(const r of rs)if(r.name){r.name=r.feature.properties.name=r.name.replaceAll(av,bad).replaceAll(bv,b+'\u{e01ef}');}
    const prime=arm==='bare-first'||arm==='pair-first';
    const first=prime?(arm==='bare-first'?rows('bare'):rows().filter(r=>![14,15,16].includes(r.id))):rs;
    let unlock;
    const st=state.current={rows:first,tiles:[],ranges:[],requests:[],gate:held?new Promise(r=>unlock=r):null,fail:arm};
    const ctx=await browser.newContext({viewport:{width:W,height:H},deviceScaleFactor:1,serviceWorkers:'block'});
    const blocked=[],page=await ctx.newPage(),errors=[];
    await ctx.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue();blocked.push(r.request().url());return r.abort();});
    page.on('pageerror',err=>errors.push(String(err)));
    const idle=()=>page.evaluate(()=>probe.idle());
    async function terminal(){
        await page.waitForFunction(()=>n=>probe.events.filter(e=>['ready','failed'].includes(e.event)).length===n,requests,{timeout:12000});
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
        return idle();
    }
    try{
        await page.goto(origin);
        await page.addScriptTag({url:control?'/stock.js':'/candidate.js'});
        const started=Date.now();
        let early=await page.evaluate(async x=>(await import('/scene.mjs')).start(x),
            {rows:first,layoutRows:rs,region,type,face,mode:arm,meta,center,split:arm==='formatted'});
        let before=null,after=null,change=null,gateMs=null,primeResult=null;
        const tilesAtIdle=[...st.tiles].sort();
        if(held){
            assert.equal(st.requests.length,requests);
            assert.deepEqual(early.events.map(e=>e.event),Array(requests).fill('request'));
            check(early,first,vector);
            before=early;
            if(['supersede','style'].includes(arm)){
                change=rows('bare').filter(r=>![12,13,17,18,19].includes(r.id));
                for(const r of change)if(r.source==='shared'){r.id+=100;r.feature.id=r.id;r.feature.properties.ordinal=r.id;}
                await page.evaluate(({arm,change})=>arm==='style'?probe.replace(change):probe.change(change),{arm,change});
                const changed=await idle();check(changed,change,vector,false);
            }
            if(arm==='pan'){
                await page.evaluate(()=>probe.map.jumpTo({center:[75,8],zoom:7}));
                const away=await idle();assert.equal(away.rendered.length,0);
            }
            const remaining=650-(Date.now()-st.requestTime);
            if(remaining>0)await page.waitForTimeout(remaining);
            const last=await page.evaluate(()=>probe.sample());
            if(!change && arm!=='pan'){check(last,first,vector);assert.deepEqual(last.crops,before.crops);}
            assert.ok(!last.events.some(e=>e.event==='ready'));
            gateMs=Date.now()-st.requestTime;
            unlock();
        }
        if(arm==='style'){
            await page.waitForTimeout(350);after=await idle();
            assert.deepEqual(after.events.map(e=>e.event),Array(requests).fill('request'));
        }else if(arm==='pan'){
            await terminal();
            await page.evaluate(center=>probe.map.jumpTo({center,zoom:6}),center);
            await idle();after=await terminal();
        }else if(arm==='bare-first'){
            assert.equal(st.requests.length,0);
            await page.evaluate(rs=>probe.change(rs),rs);await idle();after=await terminal();
        }else if(arm==='pair-first'){
            primeResult=await terminal();
            assert.equal(primeResult.events.filter(x=>x.event==='draw').length,2);
            await page.evaluate(rs=>probe.change(rs),rows('bare'));const bare=await idle();check(bare,rows('bare'),false);
            await page.evaluate(rs=>probe.change(rs),rs);after=await idle();
        }else if(control||['unsupported','bare'].includes(arm))after=early;
        else after=await terminal();
        check(after,change||rs,vector,!change);
        assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
        if(!control){
            assert.equal(st.requests.length,['bare','unsupported'].includes(arm)?0:requests);
            assert.ok(!after.calls.some(c=>/^[\u{e0100}-\u{e01ef}]$/u.test(c.text)));
            assert.deepEqual(st.ranges,[]);
            if(arm!=='pan'&&!change)assert.deepEqual([...st.tiles].sort(),tilesAtIdle);
        }
        if(change){
            assert.ok(!after.events.some(e=>e.event==='reparse'||e.event==='draw'));
            assert.equal(after.crops.a.ink+after.crops.b.ink+after.crops.winner.ink+after.crops.wrap.ink,0);
        }else if(held&&arm!=='pan'){
            assert.deepEqual(before.raw,after.raw);assert.deepEqual(before.rendered,after.rendered);
            assert.deepEqual(before.tiles[0].slice(0,2),after.tiles[0].slice(0,2));
        }
        const record={type,region,arm,face,gateMs,requests:st.requests,tiles:st.tiles,tilesAtIdle,ranges:st.ranges,blocked,errors,before,after,
            prime:primeResult?.events};
        appendFileSync(results,JSON.stringify(record)+'\n');
        cases.push(record);
        console.log(type,region,arm,gateMs,after.events.map(e=>e.event).join(','),JSON.stringify(simplify(after)));
        return record;
    }catch(e){
        console.error('FAILED',type,region,arm,errors,st.requests,await page.evaluate(()=>window.probe?.events));throw e;
    }finally{unlock?.();await ctx.close();}
}
try{
    const refs={};
    for(const type of ['geojson','vector'])for(const region of ['SC','TC']){
        const nominal=(await run(type,region,'nominal')).after;
        const oracle=(await run(type,region,'oracle')).after;
        const oracleOne=region==='SC'?(await run(type,region,'oracle-one')).after:null;
        refs[type+region]={nominal,oracle};
        for(const k of ['a','b','wrap'])assert.notEqual(nominal.crops[k].hash,oracle.crops[k].hash);
        const arms=['held','503','fast','unsupported','bare'];
        if(region==='SC')arms.push('shard','default','wrong');
        if(type==='geojson')arms.push('bare-first','pair-first','formatted','supersede','style','pan');
        for(const arm of arms){
            const {after,before}=await run(type,region,arm);
            if(before)matches(before,nominal,[...stable,...varied]);
            if(['supersede','style'].includes(arm))continue;
            const comparison=['503','wrong','unsupported','bare'].includes(arm)?nominal:['default','shard'].includes(arm)?oracleOne:oracle;
            matches(after,comparison,stable);
            for(const key of stable)assert.equal(after.crops[key].mask,nominal.crops[key].mask,key+' nominal mask');
            if(['503','wrong','unsupported','bare'].includes(arm)){
                matches(after,nominal,varied);
                if(['503','wrong'].includes(arm))assert.deepEqual(after.events.map(e=>e.event),[...Array(release?2:1).fill('request'),...Array(release?2:1).fill('failed')]);
            }else{
                const one=arm==='default'||arm==='shard';
                matches(after,comparison,varied);
                if(one)matches(after,nominal,['b']);
                const draws=after.events.filter(e=>e.event==='draw');
                assert.deepEqual(draws.map(d=>d.text).sort(),one?[av]:[av,bv].sort());
                for(const d of draws){
                    assert.equal(d.kind,arm==='default'?'default':'alternate');
                    assert.equal(d.advance,24);
                    const sdf=after.calls.find(c=>c.text===d.text),witness=oracle.calls.find(c=>c.stack.startsWith('Witness')&&c.text===(d.text===av?a:b));
                    assert.equal(sdf.hash,witness.hash);
                }
            }
        }
    }
    assert.notEqual(refs.geojsonSC.nominal.crops.regional.hash,refs.geojsonTC.nominal.crops.regional.hash);
    const summary={chromium:browser.version(),candidate:sha('generated/candidate.js'),cases:cases.length,
        byArm:Object.fromEntries([...new Set(cases.map(x=>x.arm))].map(k=>[k,cases.filter(x=>x.arm===k).length])),
        gated:cases.filter(x=>x.before).length,early:cases.filter(x=>x.before&&x.before.crops.ordinary.ink&&x.before.crops.rail.ink).length,
        unexpectedNetwork:cases.flatMap(x=>x.blocked),resultsSHA256:sha(results)};
    writeFileSync(prefix+'summary.json',JSON.stringify(summary,null,2)+'\n');console.log(summary);
}finally{await browser.close();server.close();}
