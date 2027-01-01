import assert from 'node:assert/strict';
import {launchBrowser} from './browser.mjs';
import {serveAtlasAppFixture} from './atlas-app-browser-fixture.mjs';
import {installEmptyMapProviders} from './browser-renderer-fixture.mjs';

const server=await serveAtlasAppFixture();
let browser;
try {
    browser=await launchBrowser({executablePath:process.env.ATLAS_TEST_BROWSER||undefined});
    const base=server.origin+'/';
    const context=await browser.newContext({viewport:{width:1000,height:720}});
    await installEmptyMapProviders(context,base,{firstParty:'network'});
    const page=await context.newPage(), preview=[], errors=[];
    page.on('request',req=>{if(new URL(req.url()).pathname.includes('/fonts/ivs-v1/'))preview.push(req.url());});
    page.on('pageerror',err=>errors.push(err.message));
    await page.goto(base+'?language=ja&relief=0&inactive=0&transport=0&destinations=0&constraints=0#5/30/114');
    const draw=(src,replacement=false)=>page.evaluate(async ({src,replacement})=>{
        const {map}=await import(document.querySelector('script[type="module"][src^="app.mjs?"]').src);
        // Atlas can mark the UI ready before MapLibre allows style mutation.
        // Wait in this evaluation so the readiness check and addSource use the same style.
        const deadline=performance.now()+15000;
        while(document.body.dataset.mapReady!=='true'||!map.isStyleLoaded()||
            (replacement&&map.style===window.ivsFixtureFirstStyle)){
            if(performance.now()>=deadline)throw Error('fixture style did not become ready: '+src);
            await new Promise(resolve=>requestAnimationFrame(resolve));
        }
        if(!replacement)window.ivsFixtureFirstStyle=map.style;
        const {lng,lat}=map.getCenter();
        const style=map.style;
        const ordinary='普通', variant='注\u{e0102}';
        const feature=(coordinates,name)=>({type:'Feature',properties:{name},geometry:{type:'Point',coordinates}});
        map.addSource(src,{type:'geojson',data:{type:'FeatureCollection',features:[
            feature([lng-1,lat],ordinary),feature([lng+1,lat],variant),
            {type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[[lng-3,lat-.9],[lng+3,lat-.9]]}},
        ]}});
        map.addLayer({id:src+'-line',source:src,type:'line',paint:{'line-width':3}});
        map.addLayer({id:src+'-labels',source:src,type:'symbol',filter:['==',['geometry-type'],'Point'],layout:{
            'text-field':['get','name'],'text-font':['Atlas CJK JP','Noto Sans Regular'],'text-allow-overlap':true,
        }});
        await new Promise((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(Error('fixture did not reach idle')),15000);
            map.once('idle',()=>{clearTimeout(timeout);resolve();});
        });
        const result={hasPreviewSelector:!!style.glyphManager.atlasSelect,
            labels:[...new Set(map.queryRenderedFeatures({layers:[src+'-labels']}).map(f=>f.properties.name))].sort(),
            rails:map.queryRenderedFeatures({layers:[src+'-line']}).length};
        map.removeLayer(src+'-labels');
        map.removeLayer(src+'-line');
        map.removeSource(src);
        return result;
    },{src,replacement});
    const first=await draw('atlas-ivs-before-style');
    await page.selectOption('#language','zh-Hant');
    const second=await draw('atlas-ivs-after-style',true);
    for(const result of [first,second]){
        assert.equal(result.hasPreviewSelector,false);
        assert.deepEqual(result.labels,['普通','注\u{e0102}']);
        assert.ok(result.rails>0);
    }
    assert.deepEqual(preview,[]);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({first,second,preview,errors}));
} finally {
    await browser?.close();
    await server.close();
}
