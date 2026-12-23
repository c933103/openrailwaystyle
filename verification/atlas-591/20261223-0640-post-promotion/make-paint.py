from pathlib import Path
p=Path('visibility-entry.mjs');s=p.read_text()
s=s.replace("let qualified=new Set(),joinInvalid=false,joinExists=false,admissionEvents=[];", "let qualified=new Set(),joinInvalid=false,joinExists=false,admissionEvents=[];let placementDirty=false;const placementGate=!(new URLSearchParams(location.search).has('no-gate'));")
# style transitions immediate for proof. Real renderer pinned map already fadeDuration:0; no global collision flag change.
s=s.replace("style.glyphs=location.origin", "style.transition={duration:0,delay:0};style.glyphs=location.origin")
# gate actual renderer native symbol placement while preserving raw+join worker buckets.
s=s.replace("let idle=0,frames=0,transition=[],viewEpoch=0;", """const nativePlacement=map.style._updatePlacement;
 if(placementGate){
  assertNativePlacement();
  map.style._updatePlacement=function(transform,boxes,fade,cross,force=false){
   const order=this._order;const exclude=new Set(phase==='joined'?rawLayerIds:joinedLayerIds);
   this._order=order.filter(id=>!exclude.has(id));
   try{const forceNow=force||placementDirty;placementDirty=false;return nativePlacement.call(this,transform,boxes,fade,cross,forceNow);}
   finally{this._order=order}
  };
 }
 function assertNativePlacement(){if(typeof nativePlacement!=='function'||!Array.isArray(map.style._order))throw Error('pinned native placement boundary unavailable')}
 let idle=0,frames=0,transition=[],viewEpoch=0;""")
# We will capture diagnostics for actual paint, not trust query features which include zero opacity. Distinguish native physical rendering of marker.
s=s.replace("f=map.queryRenderedFeatures([[0,0],[640,480]],{layers:['station-stations-dots',...(joinExists?['station-stations-dots-joined']:[])]})", "f=map.queryRenderedFeatures([[0,0],[640,480]],{layers:phase==='joined'?['station-stations-dots-joined']:['station-stations-dots']})")
s=s.replace("levels:nativeTiles().map(x=>x.z)});","levels:nativeTiles().map(x=>x.z),pixels:paintedMarkerCounts()});")
s=s.replace("const project=point=>{let p=map.project(point);return [p.x,p.y]};","""const project=point=>{let p=map.project(point);return [p.x,p.y]};
 function paintedMarkerCounts(){
  const canvas=map.getCanvas(),gl=map.painter.context.gl,w=canvas.width,h=canvas.height;
  const result={};for(const [label,point] of [['source',s.source],['visual',s.anchor]]){
   const [cx,cy]=project(point);let x=Math.max(0,Math.floor(cx)-8), y=Math.max(0,h-1-Math.floor(cy)-8), W=Math.min(17,w-x),H=Math.min(17,h-y);
   if(W<=0||H<=0){result[label]=0;continue}
   const a=new Uint8Array(W*H*4);gl.readPixels(x,y,W,H,gl.RGBA,gl.UNSIGNED_BYTE,a);
   let count=0;for(let i=0;i<a.length;i+=4)if(a[i]>200&&a[i+1]<80&&a[i+2]>200)count++;result[label]=count;
  }return result;
 }""")
s=s.replace("const rawLayerIds=originals.map(l=>l.id),joinedLayerIds=rawLayerIds.map(id=>id+'-joined');", """const rawLayerIds=originals.map(l=>l.id),joinedLayerIds=rawLayerIds.map(id=>id+'-joined');
 function activeLayers(){return phase==='joined'?joinedLayerIds:rawLayerIds}
 function paintLayer(l,id,on){
  for(const prop of l.type==='symbol'?['text-opacity','icon-opacity']:['circle-opacity','circle-stroke-opacity']){
   map.setPaintProperty(id,prop,on?(l.paint?.[prop]??1):0);map.setPaintProperty(id,prop+'-transition',{duration:0,delay:0});
  }
 }
 """)
start=s.index("  for(const id of rawLayerIds)map.setLayoutProperty")
end=s.index("  phase=joined?",start)
s=s[:start]+"""  for(const l of originals)paintLayer(l,l.id,!joined);
  if(joinExists){for(const l of originals)paintLayer(l,l.id+'-joined',joined);}
  placementDirty=true;
"""+s[end:]
s=s.replace("copy.layout={...copy.layout,visibility:'none'};map.addLayer(copy);", """copy.layout={...copy.layout,visibility:'visible'};
   copy.paint={...copy.paint};
   for(const prop of copy.type==='symbol'?['text-opacity','icon-opacity']:['circle-opacity','circle-stroke-opacity']){copy.paint[prop]=0;copy.paint[prop+'-transition']={duration:0,delay:0};}
   map.addLayer(copy);""")
s=s.replace("{layers:[...rawLayerIds,...(joinExists?joinedLayerIds:[])]}","{layers:activeLayers()}")
s=s.replace("joinedNativeTiles:joinExists?nativeTiles('stations_join'):[]}", "joinedNativeTiles:joinExists?nativeTiles('stations_join'):[],paintedMarkers:paintedMarkerCounts(),placementGate}")
# Don't admit projected tiles once epoch invalid: they are invisible even if existing.
s=s.replace("if(joinExists&&!qualified.has(canonicalKey(t)))", "if(which==='joined'&&joinInvalid)return {data:new ArrayBuffer(0)};\n  if(joinExists&&!qualified.has(canonicalKey(t)))")
Path('browser-entry.mjs').write_text(s)
