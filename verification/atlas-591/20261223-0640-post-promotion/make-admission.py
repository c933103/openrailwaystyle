from pathlib import Path
p=Path('baseline-entry.mjs');s=p.read_text()
s=s.replace("'post-promotion-fallback'].includes(scenario)?'raw'","'post-promotion-fallback','post-promotion-healthy'].includes(scenario)?'raw'")
s=s.replace("let joinedAdapter=null,releaseStage;", "let joinedAdapter=null,releaseStage;let qualified=new Set(),joinInvalid=false,joinExists=false,admissionEvents=[];")
s=s.replace("style.sources.rails={", """const originals=style.layers.filter(l=>l.id.startsWith('station-')).map(l=>structuredClone(l));
 const warm=(id,source)=>({id,type:'circle',source,'source-layer':P,paint:{'circle-radius':1,'circle-opacity':0,'circle-stroke-opacity':0}});
 style.layers.push(warm('warm-raw','stations'));
 const canonicalKey=t=>[t.z,t.x,t.y].join('/');
 style.sources.rails={""")
s=s.replace("controller?.signal.throwIfAborted();\n  const data=await", """controller?.signal.throwIfAborted();
  // Raw warm source reflects native demand independently of visible projected
  // source. Any demand outside the prequalified canonical cohort ends the
  // projected epoch before a new tile can publish. No guessed time threshold.
  if(joinExists&&!qualified.has(canonicalKey(t))){
   if(which==='joined'||phase==='joined'){
    joinInvalid=true;admissionEvents.push({reason:'new native canonical demand',which,t,phase});
    if(phase==='joined')switchRepresentation(false);
   }
   if(which==='joined')return {data:new ArrayBuffer(0)};
  }
  const data=await""")
s=s.replace("if(['delay-anchor','post-promotion-fallback'].includes(scenario))", "if(['delay-anchor','post-promotion-fallback','post-promotion-healthy'].includes(scenario))")
s=s.replace("{layers:['station-stations-dots']}","{layers:['station-stations-dots',...(joinExists?['station-stations-dots-joined']:[])]}")
# normalize IDs returned in query; separate actual renderers
s=s.replace("const layers=style.layers.filter(l=>l.id.startsWith('station-')).map(l=>l.id);","const rawLayerIds=originals.map(l=>l.id),joinedLayerIds=rawLayerIds.map(id=>id+'-joined');")
s=s.replace("function nativeTiles(){\n  const manager=map.style?.tileManagers?.stations;", "function nativeTiles(source='stations'){\n  const manager=map.style?.tileManagers?.[source];")
s=s.replace("const get=f=>({layer:f.layer.id,", "const get=f=>({layer:f.layer.id.replace(/-joined$/,''),nativeLayer:f.layer.id,")
s=s.replace("window.fixture={", """function switchRepresentation(joined){
  if(joined&&joinInvalid)throw Error('invalid native demand cohort');
  // Keep raw source resident independently of station-label visibility; no
  // transparent symbol-layer collision and no duplicate provider fetch.
  for(const id of rawLayerIds)map.setLayoutProperty(id,'visibility',joined?'none':'visible');
  if(joinExists){
   for(const id of joinedLayerIds)map.setLayoutProperty(id,'visibility',joined?'visible':'none');
   map.setLayoutProperty('warm-joined','visibility',joined?'visible':'none');
  }
  phase=joined?'joined':'raw';admissionEvents.push({reason:'switch representation',phase,frames,epoch:viewEpoch});
 }
 async function prepareJoinSource(language){
  if(joinExists){
   for(const id of joinedLayerIds)map.removeLayer(id);
   map.removeLayer('warm-joined');map.removeSource('stations_join');joinExists=false;
  }
  joinExists=true;
  map.addSource('stations_join',{type:'vector',tiles:[prefix(language,'joined')],minzoom:8,maxzoom:16,promoteId:'id'});
  for(const l of originals){const copy=structuredClone(l);copy.id+='-joined';copy.source='stations_join';copy.layout={...copy.layout,visibility:'none'};map.addLayer(copy);}
  map.addLayer(warm('warm-joined','stations_join'));
  // Native source readiness, not a scheduled delay.
  await new Promise(resolve=>map.once('idle',resolve));
  const observed=nativeTiles('stations_join');
  return !joinInvalid&&map.isSourceLoaded('stations_join')&&observed.length>0&&observed.every(t=>qualified.has(canonicalKey(t)));
 }
 window.fixture={""")
s=s.replace("{layers})","{layers:[...rawLayerIds,...(joinExists?joinedLayerIds:[])]})")
s=s.replace("cohorts:[...actualCohorts]}","cohorts:[...actualCohorts],phase,admissionEvents:[...admissionEvents],joinedNativeTiles:joinExists?nativeTiles('stations_join'):[]}")
s=s.replace("joinedAdapter=candidate;phase='joined';map.getSource('stations').setTiles([prefix(lang)]);return true;", """qualified=new Set(needed.map(canonicalKey));joinedAdapter=candidate;joinInvalid=false;
   if(!await prepareJoinSource(language)||viewEpoch!==epoch||lang!==language){actualCohorts.at(-1).rejected='native join admission changed';switchRepresentation(false);return false;}
   switchRepresentation(true);return true;""")
s=s.replace("language(next){viewEpoch++;lang=next;joinedAdapter=null;map.getSource('stations').setTiles([prefix(next)])}", "language(next){viewEpoch++;switchRepresentation(false);lang=next;joinedAdapter=null;map.getSource('stations').setTiles([prefix(next,'raw')])}")
# Native raw request may be issued while join preparing; joinExists true but joined admission is checked only when necessary; successful promotion checks view epoch.
Path('browser-entry.mjs').write_text(s)
