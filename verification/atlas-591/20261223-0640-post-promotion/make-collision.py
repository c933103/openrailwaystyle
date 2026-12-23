from pathlib import Path
for filename,output in [('baseline-entry.mjs','collision-baseline-entry.mjs'),('browser-entry.mjs','collision-candidate-entry.mjs')]:
 s=Path(filename).read_text()
 anchor="const map=new maplibregl.Map("
 pos=s.index(anchor);end=s.index('\n',pos)
 s=s[:end]+"""
 // Additional lower-priority, independently sourced symbols around the
 // mapped and raw station positions; invisible station labels must not
 // reserve collision space against these symbols.
 const points=[];for(let y=-64;y<=64;y+=16)for(let x=-64;x<=128;x+=16){
  const id=x+'/'+y;const lnglat=map.unproject([320+x,240+y]);points.push({type:'Feature',id:points.length+1,properties:{control:id},geometry:{type:'Point',coordinates:[lnglat.lng,lnglat.lat]}})
 }
 map.on('load',()=>{
  map.addSource('collisionProbe',{type:'geojson',data:{type:'FeatureCollection',features:points}});
  map.addLayer({id:'collision-probe',type:'symbol',source:'collisionProbe',layout:{'text-field':'T','text-font':['Noto Sans Bold'],'text-size':11,'text-allow-overlap':false,'text-padding':1},paint:{'text-color':'#008000'}},'station-stations-dots');
 });
"""+s[end:]
 s=s.replace("return {idle,frames,loaded:", """const control=map.getLayer('collision-probe')?map.queryRenderedFeatures([[0,0],[640,480]],{layers:['collision-probe']}).map(f=>f.properties.control).sort():[];
   return {control, idle,frames,loaded:""")
 # baseline frame reads require active style and first idle after layer added
 Path(output).write_text(s)
