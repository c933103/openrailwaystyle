// Additional in-process cache check with the candidate's actual GlyphManager.
// Covers the same base with different selectors and simultaneous regional stacks.
import {serve,req,meta,center} from './server.mjs';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
const current={requests:[],ranges:[],tiles:[]},server=serve({current});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await req('playwright').chromium.launch({executablePath:process.env.ATLAS_CHROMIUM||undefined,
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
try{
    const page=await browser.newPage();
    const blocked=[];
    await page.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue();blocked.push(r.request().url());return r.abort();});
    await page.goto(origin);
    await page.addScriptTag({url:'/candidate.js'});
    const result=await page.evaluate(async({center,meta})=>{
        const {atlasKey}=await import('/clusters.mjs');
        const {descriptor,install}=await import('/runtime.mjs');
        const regions=['SC','TC'],events=[],direct=[];
        const ds=await Promise.all(regions.map(async r=>{
            document.fonts.add(await new FontFace('Atlas CJK '+r,'url(/'+r+'.woff2)').load());
            return {...await descriptor(meta[r],location.origin+'/'),region:r};
        }));
        const map=new maplibregl.Map({container:'map',center,zoom:6,attributionControl:false,
            style:{version:8,sources:{},layers:[]}});
        const owner=install(map,ds,{route:(stack,d)=>stack==='Atlas CJK '+d.region,onEvent:e=>events.push(e)});
        const gm=map.style.glyphManager;
        const base='注',names=[base,base+'\u{e0100}',base+'\u{e0101}',base+'\u{e0102}',base+'\u{e01ef}'];
        const keys=names.map(atlasKey);
        function hash(g){
            let n=2166136261;
            for(const v of g.bitmap.data)n=Math.imul(n^v,16777619);
            return n>>>0;
        }
        const read=async(rev)=>{
            const stacks=Object.fromEntries(regions.map(r=>['Atlas CJK '+r,rev?keys.toReversed():keys]));
            const got=await gm.getGlyphs(stacks);
            return Object.fromEntries(Object.keys(stacks).map(s=>[s,keys.map(k=>hash(got[s][k]))]));
        };
        const cold=await read(true);
        for(let i=0;i<600 && owner.faces.some(f=>f.status!=='ready');i++)await new Promise(r=>setTimeout(r,20));
        const warm=await read(false),reverse=await read(true);
        for(const f of owner.faces){
            const stack='Atlas CJK '+f.d.region;
            const measured=names.map((unit,i)=>{
                const usePreview=i>=1 && i<=3;
                const raster=gm._createTinySDF(usePreview?f.family:stack).draw(usePreview?unit:base);
                return hash({bitmap:raster});
            });
            direct.push([stack,measured]);
        }
        map.remove();
        return {cold,warm,reverse,direct:Object.fromEntries(direct),events,keys};
    },{center,meta});
    assert.deepEqual(result.warm,result.direct);assert.deepEqual(result.reverse,result.direct);
    for(const stack in result.warm){
        const hashes=result.warm[stack];
        assert.equal(hashes[0],hashes[4]);assert.equal(new Set(hashes.slice(1,4)).size,3);
        assert.equal(new Set(result.cold[stack]).size,1);
    }
    assert.deepEqual(current.requests.sort(),['/SC.otf','/TC.otf']);assert.deepEqual(blocked,[]);
    assert.equal(result.events.filter(e=>e.event==='draw').length,6);
    writeFileSync('evidence/stacks.json',JSON.stringify({browser:browser.version(),...result,requests:current.requests,blocked},null,2)+'\n');
    console.log(result.warm);
}finally{await browser.close();server.close();}
