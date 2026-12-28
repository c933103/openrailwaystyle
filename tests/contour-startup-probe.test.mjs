import {test,assert,start,html} from './startup-harness.mjs';
import {JSDOM} from 'jsdom';
import {readSettings} from '../styles/map-model.mjs';
for(const search of ['?relief=0','?relief=1']) {
 test('map while terrain library held '+search,async()=>{
   const {window,dom,maps,releaseContour,errors}=await start({search,delayContour:true});
   try{
     const before=maps.length;
     releaseContour(false);
     for(let i=0;i<7;i++)await new Promise(r=>setTimeout(r,0));
     console.log(JSON.stringify({search,before,after:maps.length,errors:errors.map(String)}));
     assert.equal(maps.length,1);
     assert.equal(before,1,'optional terrain file must not delay map mounting');
   }finally{maps[0]?.handlers.remove?.();dom.window.close()}
 });
}

test('terrain script failure leaves mounted railway map and later relief protocol can retry',async()=>{
 const {window,dom,maps,releaseContour,errors}=await start({search:'?relief=1',delayContour:true});
 try{
   assert.equal(maps.length,1);releaseContour(true);
   for(let i=0;i<5;i++)await new Promise(r=>setTimeout(r,0));
   assert.equal(maps.length,1);
   const tile=maps.protocols['atlas-shared']({url:'atlas-shared://7/12/34',type:'arrayBuffer'},new AbortController());
   for(let i=0;i<3;i++)await new Promise(r=>setTimeout(r,0));
   releaseContour(false);
   assert.equal((await tile).data.byteLength,0,'test fixture bytes returned by the original registered provider');
   assert.equal(maps.dems.length,1);
 }finally{maps[0]?.handlers.remove?.();dom.window.close();}
});

test('relief-disabled map does not download or create terrain until its first real demand',async()=>{
 const {window,dom,maps,releaseContour,errors}=await start({search:'?relief=0',delayContour:true});
 try{
   const scripts=()=>[...window.document.querySelectorAll('script[src]')].filter(s=>s.src.includes('maplibre-contour'));
   assert.equal(maps.length,1);assert.equal(scripts().length,0);assert.equal(maps.dems?.length??0,0);
   const tile=maps.protocols['atlas-shared']({url:'atlas-shared://7/12/34',type:'arrayBuffer'},new AbortController());
   for(let i=0;i<3;i++)await new Promise(r=>setTimeout(r,0));
   assert.equal(scripts().length,1);releaseContour(false);
   assert.equal((await tile).data.byteLength,0);assert.equal(maps.dems.length,1);assert.deepEqual(errors,[]);
 }finally{maps[0]?.handlers.remove?.();dom.window.close();}
});
test('HTML preload selection equals the canonical readSettings() effective relief flag',()=>{
 const searches=['','?relief=0','?relief=1','?relief=foo','?relief=0&relief=1'];
 const remembered=[{}, {relief:true},{relief:false},{relief:'false'},{relief:0}];
 for(const search of searches)for(const state of remembered){
   const dom=new JSDOM(html,{url:'https://example.org/'+search,runScripts:'outside-only'});
   try{
     dom.window.document.cookie='atlas_settings='+encodeURIComponent(JSON.stringify(state));
     const tag=dom.window.document.getElementById('startup-terrain-preload');
     dom.window.eval(tag.textContent);
     const hints=[...dom.window.document.querySelectorAll('link[rel=preload]')].filter(l=>l.href.includes('maplibre-contour'));
     assert.equal(hints.length,Number(readSettings(search,state).relief),JSON.stringify([search,state]));
     if(hints.length)assert.equal(hints[0].href,new URL(tag.dataset.href,dom.window.location.href).href);
   }finally{dom.window.close();}
 }
});
