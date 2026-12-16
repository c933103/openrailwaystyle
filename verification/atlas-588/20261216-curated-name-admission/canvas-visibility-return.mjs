// 18:40 UTC follow-through: source render admission predicate with synthetic filtered layers and replay, no browser timings.
// Exact Canvas call-site replay, Atlas #588, main 0689d079c27b7d13c1b61e8f09c55327e0f439f9.
// Synthetic camera, tile reader and setCuratedOverview; no renderer, HTTP or timing claims.
const CORE="const MAJOR_NAME_ZOOMS=[8],MAJOR_NAME_TILES=256;\nlet majorStationData,majorStationSearchData,majorStationsPromise,stationTileFor=null,stationTileURL=null,majorStationGeneration=0;\nconst majorStationTiles=new Map();\nconst tileIdentity=id=>/^(node|way|relation)-[1-9]\\d*/.exec(String(id??''))?.[0];\nfunction majorNameTile(language,z,x,y){\n const key=`${language}/${z}/${x}/${y}`;\n if(majorStationTiles.has(key)){const value=majorStationTiles.get(key);majorStationTiles.delete(key);majorStationTiles.set(key,value);return value;}\n const url=stationTileURL.replace('{z}',z).replace('{x}',x).replace('{y}',y);\n const promise=Promise.all([stationTileFor(url,language),labels]).then(([data,code])=>{\n  const byIdentity=new Map();\n  for(const layer of Object.values(code.readTile(data).layers))for(let i=0;i<layer.length;i++){\n   const p=layer.feature(i).properties,identity=tileIdentity(p.id);\n   if(identity&&p.atlas_name&&!byIdentity.has(identity))byIdentity.set(identity,p);\n  }\n  return byIdentity;\n });\n promise.catch(()=>majorStationTiles.delete(key));\n majorStationTiles.set(key,promise);\n while(majorStationTiles.size>MAJOR_NAME_TILES)majorStationTiles.delete(majorStationTiles.keys().next().value);\n return promise;\n}\n// The tile holding a point, and its four neighbours: the provider places a\n// grouped station at the group's centre, which can lie across an edge.\nfunction majorNameTiles([lon,lat],z){\n const n=2**z,s=Math.sin(Math.max(-85.05,Math.min(85.05,lat))*Math.PI/180);\n const x=((Math.floor((lon+180)/360*n))%n+n)%n,y=Math.max(0,Math.min(n-1,Math.floor((.5-Math.log((1+s)/(1-s))/(4*Math.PI))*n)));\n return [[x,y],[(x+1)%n,y],[(x+n-1)%n,y],[x,Math.min(n-1,y+1)],[x,Math.max(0,y-1)]];\n}\nasync function majorStationName(feature,language){\n const identities=new Set(String(feature.properties.osm_ids||feature.properties.id||'').split(';').filter(Boolean));\n for(const z of MAJOR_NAME_ZOOMS)for(const [x,y] of majorNameTiles(feature.geometry.coordinates,z)){\n  // A tile that fails is skipped; the remaining candidates may still name it.\n  const found=await majorNameTile(language,z,x,y).catch(()=>null);\n  for(const id of identities){const p=found?.get(id);if(p)return p;}\n }\n return null;\n}\n";
const CANVAS="    let curatedLanguage,curatedBatch='',curatedTemplate;\n    const curatedNames=new Map(), curatedPending=new Map();\n    const renderCurated=()=>{\n      flat.setCuratedOverview({...majorStationData,features:majorStationData.features.map(feature=>{\n        const p=curatedNames.get(feature.id);\n        return p?{...feature,properties:{...feature.properties,name:p.name,localized_name:p.localized_name,\n          atlas_name:p.atlas_name,atlas_language:curatedLanguage,atlas_name_source:'provider'}}:feature;\n      })});\n    };\n    const loadCuratedTemplate=()=>curatedTemplate??=(async()=>{\n      const source=style.sources.stations;\n      const meta=source.tiles?.length?source:(await tileProtocols.read(\n        {url:source.url,type:'json'},stationsLifetime)).data;\n      const template=meta?.tiles?.[0]?.replace(/^atlasstation:\\/\\/[^/]+\\//,'');\n      if(!template)throw new Error('No station name tile template');\n      return template;\n    })().catch(error=>{curatedTemplate=null;throw error;});\n    let curatedRecovery=0;\n    async function lookupCuratedName(feature,language){\n      const key=language+'/'+feature.id;\n      const attempt=()=>{\n        const existing=curatedPending.get(key);\n        if(existing)return existing;\n        const entry={recovery:curatedRecovery,promise:(async()=>{\n          stationTileURL ||= await loadCuratedTemplate();\n          if(stationsLifetime.signal.aborted)return null;\n          return majorStationName(feature,language);\n        })().catch(()=>null).finally(()=>curatedPending.delete(key))};\n        curatedPending.set(key,entry);\n        return entry;\n      };\n      const first=attempt(), named=await first.promise;\n      // The online event may arrive while the old offline request is still\n      // failing. Reuse it if it succeeds, but don't count a stale miss as the\n      // recovery attempt. All waiters share the new request too.\n      if(!named&&first.recovery!==curatedRecovery&&language===settings.language&&\n          !stationsLifetime.signal.aborted)return attempt().promise;\n      return named;\n    }\n    renameFlatSelection=async()=>{\n      const open=currentFeature, language=settings.language;\n      if(open?.source!=='stationMajor'||$('details').hidden||!stationTileFor||\n          (open.properties.atlas_language===language&&open.properties.atlas_name))return;\n      const feature=majorStationData?.features?.find(f=>String(f.properties.id)===String(open.properties.id));\n      if(!feature)return;\n      const named=(curatedLanguage===language&&curatedNames.get(feature.id))||\n        await lookupCuratedName(feature,language);\n      if(!named||stationsLifetime.signal.aborted||settings.language!==language||\n          currentFeature!==open||$('details').hidden||\n          (open.properties.atlas_language===language&&open.properties.atlas_name))return;\n      open.properties={...open.properties,name:named.name,localized_name:named.localized_name,\n        atlas_name:named.atlas_name,atlas_language:language,atlas_name_source:'provider'};\n      showDetails(open);\n    };\n    async function requestCuratedOverview(camera){\n      const language=settings.language;\n      if(curatedLanguage!==language){\n        curatedLanguage=language;curatedBatch='';curatedNames.clear();renderCurated();\n      }\n      if(!stationTileFor||!majorStationData?.features?.length)return;\n      const visible=majorStationData.features.filter(feature=>{\n        if((feature.properties.tier??7)>Math.floor(camera.zoom))return false;\n        const [x,y]=camera.project(feature.geometry.coordinates);\n        return x>=-32&&x<=camera.width+32&&y>=-32&&y<=camera.height+32;\n      });\n      const batch=visible.map(f=>f.id).join(',');\n      if(!batch||batch===curatedBatch)return;\n      curatedBatch=batch;\n      const wanted=visible.filter(feature=>!curatedNames.has(feature.id));\n      if(!wanted.length)return;\n      let index=0;\n      const lookup=async()=>{\n        while(index<wanted.length && curatedLanguage===language && curatedBatch===batch && !stationsLifetime.signal.aborted){\n          const feature=wanted[index++];\n          const name=await lookupCuratedName(feature,language);\n          if(name&&language===settings.language&&curatedLanguage===language&&!stationsLifetime.signal.aborted){\n            curatedNames.set(feature.id,name);\n            renderCurated();\n          }\n        }\n      };\n      await Promise.all(Array.from({length:Math.min(4,wanted.length)},lookup));\n    }\n";
const assert=(b,d)=>{if(!b)throw Error(JSON.stringify(d));};
function derived(variant){
 if(variant==='stock')return [CORE,CANVAS];
 let core=CORE.replace('majorStationName(feature,language)','majorStationName(feature,language,isCurrent=()=>true)')
   .replace('  const found=await majorNameTile','  if(!isCurrent())return null;\n  const found=await majorNameTile')
   .replace('  for(const id of identities)','  if(!isCurrent())return null;\n  for(const id of identities)');
 let cv=CANVAS.replace("let curatedLanguage,curatedBatch='',curatedTemplate;",
   "let curatedLanguage,curatedBatch='',curatedTemplate;\n    let currentIds=new Set();");
 cv=cv.replace('return majorStationName(feature,language);',
   "return majorStationName(feature,language,()=>{\n"
   +"            const open=currentFeature;\n"
   +"            return !stationsLifetime.signal.aborted&&settings.language===language&&(currentIds.has(feature.id)||(open?.source==='stationMajor'&&!$('details').hidden&&String(open.properties.id)===String(feature.properties.id)));\n"
   +"          });");
 cv=cv.replace("const batch=visible.map(f=>f.id).join(',');",
   "currentIds=new Set(visible.map(f=>f.id));\n      const batch=visible.map(f=>f.id).join(',');");
 if(['reenter','visibility','resume-cancelled'].includes(variant))cv=cv.replace('if(!batch||batch===curatedBatch)return;',
   "if(!batch){curatedBatch='';return;}\n      if(batch===curatedBatch)return;");
 if(['visibility','resume-cancelled'].includes(variant))cv=cv.replace('    async function requestCuratedOverview(camera){',`    async function requestCuratedOverview(camera){
      if(!camera){currentIds.clear();curatedBatch='';return;}`);
 if(variant==='resume-cancelled'){
   core="const CANCELLED_NAME=Symbol('cancelled station name scan');\n"+core.replaceAll('if(!isCurrent())return null;','if(!isCurrent())return CANCELLED_NAME;');
   cv=cv.replace("      const attempt=()=>{",`      const demand=()=>{
        const open=currentFeature;
        return !stationsLifetime.signal.aborted&&settings.language===language&&
          (currentIds.has(feature.id)||(open?.source==='stationMajor'&&!$('details').hidden&&
            String(open.properties.id)===String(feature.properties.id)));
      };
      const attempt=()=>{`);
   const guardStart=cv.indexOf('return majorStationName(feature,language,()=>{');
   const guardEnd=cv.indexOf('          });',guardStart);
   assert(guardStart>=0&&guardEnd>guardStart,'guard boundary');
   cv=cv.slice(0,guardStart)+'return majorStationName(feature,language,demand);'+cv.slice(guardEnd+'          });'.length);
   cv=cv.replace('      const first=attempt(), named=await first.promise;',
     `      const settle=async()=>{
        let entry=attempt(), value=await entry.promise;
        while(value===CANCELLED_NAME&&demand()){
          entry=attempt();
          value=await entry.promise;
        }
        return {entry,value};
      };
      const {entry:first,value:named}=await settle();
      if(named===CANCELLED_NAME)return null;`);
   cv=cv.replace('!stationsLifetime.signal.aborted)return attempt().promise;',
     '!stationsLifetime.signal.aborted){const {value}=await settle();return value===CANCELLED_NAME?null:value;}');
 }
 return [core,cv];
}
const A={id:1,properties:{id:'node-1',tier:3},geometry:{coordinates:[0,0]}};
const turns=async()=>{for(let i=0;i<120;i++)await Promise.resolve();};
function make(variant, absent=false){
 const [core,cv]=derived(variant), settings={language:'en'},reads=[],paints=[],details=[];
 const stationData={features:[A]};
 const labels=Promise.resolve({readTile:items=>({layers:[{length:items.length,feature:i=>({properties:items[i]})}]})});
 const f=new Function('settings','labels','read','majorData','flat','details',
   core+'\nstationTileFor=read; majorStationData=majorData;'+
   "\nconst style={sources:{stations:{tiles:['fixture/{z}/{x}/{y}']}}}, stationsLifetime={signal:{aborted:false}};"+
   "\nconst $=()=>({hidden:false}); const showDetails=f=>details.push(f.properties.atlas_name); let renameFlatSelection,currentFeature;"+
   cv+"\nreturn {requestCuratedOverview, select:(open)=>{currentFeature=open;return renameFlatSelection();},majorNameTiles};")(
   settings,labels,(url,lang)=>new Promise(resolve=>reads.push({url,lang,resolve,done:false})),
   stationData,{setCuratedOverview:d=>paints.push(d.features[0].properties.atlas_name??null)},details);
 const cam=(visible)=>({zoom:6,width:256,height:256,project:()=>[visible?128:800,128]});
 const planned=f.majorNameTiles(A.geometry.coordinates,8)[4];
 const drain=async()=>{let n=0;while(reads.some(x=>!x.done)){assert(++n<60,'loop');for(const r of reads)if(!r.done){r.done=true;r.resolve(!absent&&r.url==='fixture/8/'+planned.join('/')?[{id:'node-1',name:'A',atlas_name:'A/'+r.lang}]:[]);}await turns();}};
 const render=(layers,camera)=>{
    const flatStationFallbackLayer=id=>id==='station-curated-fallback-dots'||id==='station-curated-fallback-labels';
    const overview=layers.some(layer=>layer.source==='stationMajor'&&!flatStationFallbackLayer(layer.id));
    const onCuratedOverview=f.requestCuratedOverview;
    if(['visibility','resume-cancelled'].includes(variant))return onCuratedOverview(overview && layers.some(layer=>layer.source==='stationMajor'&&layer.type==='symbol')?camera:null);
    if(overview && layers.some(layer=>layer.source==='stationMajor'&&layer.type==='symbol'))return onCuratedOverview?.(camera);
 };
 return {...f,frame:visible=>f.requestCuratedOverview(cam(visible)),render,cam,reads,paints,details,settings,drain};
}
async function run(variant,mode){
 const s=make(variant,mode==='genuine-miss');let promises=[s.frame(true)];
 await turns();assert(s.reads.length===1,mode);
 if(['return-after-cancellation','return-before-first-result','inspector-keeps-demand'].includes(mode)){
   promises.push(s.frame(false));await turns();
 }
 if(mode==='inspector-keeps-demand')promises.push(s.select({source:'stationMajor',properties:{id:'node-1'}}));
 if(mode==='return-before-first-result'){promises.push(s.frame(true));await turns();}
 await s.drain();await Promise.all(promises);
 const first=[s.reads.length,s.paints.at(-1)??null];
 if(mode==='return-after-cancellation'||mode==='genuine-miss'){
   for(let i=0;i<3;i++){const p=s.frame(true);await turns();await s.drain();await p;}
 }
 return {first,final:[s.reads.length,s.paints.at(-1)??null],details:s.details};
}
const out={};
for(const mode of ['steady','return-after-cancellation','return-before-first-result','inspector-keeps-demand','genuine-miss']){
 out[mode]={};for(const v of ['stock','live-only','reenter'])out[mode][v]=await run(v,mode);
}
const x=out['return-after-cancellation'];
assert(x.stock.first[0]===5&&x.stock.final[1]==='A/en',x);
assert(x['live-only'].first[0]===1&&x['live-only'].final[0]===1&&x['live-only'].final[1]===null,x);
assert(x.reenter.first[0]===1&&x.reenter.final[0]===5&&x.reenter.final[1]==='A/en',x);
for(const k of ['steady','return-before-first-result','inspector-keeps-demand','genuine-miss']){
 for(const q of Object.values(out[k]))assert(q.final[0]===5&&q.final[1]===(k==='genuine-miss'?null:'A/en')&&(k!=='inspector-keeps-demand'||q.details[0]==='A/en'),[k,q]);
}

const label={id:'overview-label',source:'stationMajor',type:'symbol'};
const dot={id:'overview-dot',source:'stationMajor',type:'circle'};
const fallback={id:'station-curated-fallback-labels',source:'stationMajor',type:'symbol'};
async function runVisibility(variant,mode){
 const s=make(variant,mode==='genuine-miss');
 const visible=()=>s.render([label,dot],s.cam(true));
 const p=[visible()];await turns();assert(s.reads.length===1,[variant,mode,'initial']);
 const layers=mode==='dot-only'?[dot]:mode==='fallback-only'?[fallback]:[];
 p.push(s.render(layers,s.cam(true)));await turns();
 if(mode==='inspector')p.push(s.select({source:'stationMajor',properties:{id:'node-1'}}));
 if(mode==='rapid-return')p.push(visible());
 await turns();await s.drain();await Promise.all(p);
 const hidden=[s.reads.length,s.paints.at(-1)??null];
 for(let i=0;i<3;i++)await s.render(layers,s.cam(true));
 const newHidden=s.reads.length;
 const result=visible();await turns();await s.drain();await result;
 for(let i=0;i<3;i++)await visible();
 return {hidden,newHidden,final:[s.reads.length,s.paints.at(-1)??null],details:s.details};
}
const scenarios={};
for(const mode of ['hidden','dot-only','fallback-only','inspector','rapid-return','genuine-miss']){
 scenarios[mode]={};for(const v of ['stock','reenter','visibility','resume-cancelled'])scenarios[mode][v]=await runVisibility(v,mode);
 const {stock,reenter,visibility:v}=scenarios[mode];
 for(const q of [stock,reenter])assert(q.hidden[0]===5&&q.newHidden===5&&q.final[0]===5,[mode,q]);
 const keep=['inspector','rapid-return'].includes(mode);
 assert(v.hidden[0]===(keep?5:1)&&v.newHidden===v.hidden[0]&&v.final[0]===5&&v.final[1]===(mode==='genuine-miss'?null:'A/en'),[mode,v]);
 if(mode==='inspector')assert(v.details[0]==='A/en',v);
 assert(JSON.stringify(v)===JSON.stringify(scenarios[mode]['resume-cancelled']),[mode,scenarios[mode]]);
}
console.log(JSON.stringify({previousCases:Object.keys(out),mountPredicateCases:scenarios},null,2));
const rapid={};
for(const variant of ['visibility','resume-cancelled']){rapid[variant]=[];
for(let step=0;step<34;step++){
 const s=make(variant);
 const start=s.render([label],s.cam(true));await turns();
 const hide=s.render([],s.cam(true));
 s.reads[0].done=true;s.reads[0].resolve([]);
 for(let i=0;i<step;i++)await Promise.resolve();
 const ret=s.render([label],s.cam(true));await turns();await s.drain();await Promise.all([start,hide,ret]);
 for(let i=0;i<3;i++)await s.render([label],s.cam(true));
 if(s.paints.at(-1)==='A/en')assert(s.reads.length===5,[variant,step,s.reads.length]);
 if(s.paints.at(-1)!=='A/en')rapid[variant].push({step,reads:s.reads.length,output:s.paints.at(-1)??null});
}
}
assert(rapid.visibility.length>0&&rapid['resume-cancelled'].length===0,rapid);
console.log(JSON.stringify({returnAcrossMicrotasks:rapid}));
