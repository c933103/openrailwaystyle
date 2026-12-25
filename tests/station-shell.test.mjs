import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

test('installed station data stays with its app version through an update and offline use',async()=>{
 const source=await readFile(new URL('../styles/sw.js',import.meta.url),'utf8'),scope='https://atlas.test/',handlers={},stores=new Map();let deployed='old',offline=false;
 const caches={keys:async()=>[...stores.keys()],delete:async key=>stores.delete(key),open:async key=>{if(!stores.has(key))stores.set(key,new Map());const rows=stores.get(key);return {match:async key=>rows.get(typeof key==='string'?key:key.url)?.clone(),put:async(key,response)=>rows.set(typeof key==='string'?key:key.url,response.clone()),keys:async()=>[...rows.keys()].map(url=>new Request(url)),delete:async request=>rows.delete(request.url)};}};
 const fetcher=async input=>{if(offline)throw Error('offline');const url=new URL(typeof input==='string'?input:input.url||input.href),body=url.pathname==='/'?`<script type="module" src="app.mjs?v=${deployed}"></script>`:`${deployed}:${url.pathname}`;return new Response(body);};
 vm.runInNewContext(source,{URL,Response,AbortController,setTimeout,clearTimeout,Headers,Request,location:{origin:'https://atlas.test'},caches,fetch:fetcher,self:{registration:{scope},addEventListener:(name,handler)=>handlers[name]=handler,skipWaiting:async()=>{},clients:{claim:async()=>{}}}});
 let install;handlers.install({waitUntil:p=>install=p});await install;
 const request=async(path,version)=>{let result;handlers.fetch({request:{method:'GET',url:new URL(path+(version?'?v='+version:''),scope).href,mode:path==='/'?'navigate':'cors'},respondWith:p=>result=p});assert.ok(result);return (await result).text();};
 assert.equal(await request('major-stations.geojson','old'),'old:/major-stations.geojson');deployed='new';await request('/');offline=true;
 assert.equal(await request('major-stations.geojson','old'),'old:/major-stations.geojson');assert.equal(await request('major-stations.geojson','new'),'new:/major-stations.geojson');
 let tileHandled=false;handlers.fetch({request:{method:'GET',url:'https://tile.openstreetmap.org/3/4/2.png',mode:'cors'},respondWith:()=>tileHandled=true});assert.equal(tileHandled,false);
});

test('the actual previous worker retains bundled stations if its replacement cannot install',async()=>{
 const [oldSource,newSource,page,styleText,stationText]=await Promise.all([
  readFile(new URL('fixtures/sw-before-major-stations.js',import.meta.url),'utf8'),
  readFile(new URL('../styles/sw.js',import.meta.url),'utf8'),
  readFile(new URL('../styles/index.html',import.meta.url),'utf8'),
  readFile(new URL('../styles/world.style.json',import.meta.url),'utf8'),
  readFile(new URL('../styles/major-stations.geojson',import.meta.url),'utf8'),
 ]);
 // Snapshot of main f960538d before this feature; it cannot precache or
 // intercept the new file. This exercises an actual worker upgrade.
 assert.ok(!oldSource.includes('major-stations.geojson'));
 const scope='https://atlas.test/',stores=new Map();let deployed='old',offline=false,failReplacement=false;
 const caches={keys:async()=>[...stores.keys()],delete:async key=>stores.delete(key),open:async key=>{if(!stores.has(key))stores.set(key,new Map());const rows=stores.get(key);return {match:async key=>rows.get(typeof key==='string'?key:key.url)?.clone(),put:async(key,response)=>rows.set(typeof key==='string'?key:key.url,response.clone()),keys:async()=>[...rows.keys()].map(url=>new Request(url)),delete:async request=>rows.delete(request.url)};}};
 const fetcher=async input=>{
  if(offline)throw Error('offline');
  const url=new URL(typeof input==='string'?input:input.url||input.href);
  if(failReplacement&&url.pathname==='/major-stations.geojson')throw Error('replacement asset unavailable');
  const body=url.pathname==='/'?(deployed==='old'?'<script type="module" src="app.mjs?v=old"></script>':page):url.pathname==='/world.style.json'&&deployed==='new'?styleText:`${deployed}:${url.pathname}`;
  return new Response(body);
 };
 const worker=source=>{const handlers={};vm.runInNewContext(source,{URL,Response,AbortController,setTimeout,clearTimeout,Headers,Request,location:{origin:'https://atlas.test'},caches,fetch:fetcher,self:{registration:{scope},addEventListener:(name,handler)=>handlers[name]=handler,skipWaiting:async()=>{},clients:{claim:async()=>{}}}});return handlers;};
 const install=handlers=>{let promise;handlers.install({waitUntil:p=>promise=p});return promise;};
 const request=(handlers,path)=>{let response;handlers.fetch({request:{method:'GET',url:new URL(path,scope).href,mode:path==='/'?'navigate':'cors'},respondWith:p=>response=p});return response;};
 const old=worker(oldSource);await install(old);deployed='new';
 assert.equal(await (await request(old,'/')).text(),page);
 failReplacement=true;await assert.rejects(install(worker(newSource)),/replacement asset unavailable/);
 offline=true;assert.equal(await (await request(old,'/')).text(),page);
 const version=page.match(/src="app\.mjs\?v=([\w.-]+)"/)[1];
 const savedStyle=await (await request(old,`world.style.json?v=${version}`)).json();
 assert.deepEqual(savedStyle.sources.stationMajor.data,JSON.parse(stationText));
 assert.ok(savedStyle.sources.stationMajor.data.features.length>100);
 assert.equal(request(old,`major-stations.geojson?v=${version}`),undefined,'stations survive without the file the old worker cannot handle');
});
