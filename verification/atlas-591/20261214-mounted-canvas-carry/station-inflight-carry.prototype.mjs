// Evidence-only prototype. Import osmObject from map-model.mjs when embedded.
function createStationInFlightCarry() {
  let previous;
  const layer='standard_railway_text_stations';
  const copyKey=tile=>tile.z+'/'+(tile.worldX??tile.x)+'/'+tile.y;
  const typed=(feature,tile)=>{
    const osm=osmObject(feature);
    if(!osm)return null;
    return Math.floor((tile.worldX??tile.x)/2**tile.z)+':'+osm.type+'/'+osm.id;
  };
  return ({plan,tiles,coverage,errors})=>{
    if(!plan||!plan.tiles.length){previous=undefined;return tiles;}
    if(previous?.revision!==plan.revision)previous=undefined;
    const z=plan.tiles[0].canonical.z;
    if(coverage==='ready'&&tiles.length){
      // Retirement releases decoder-cache occupancy; preserve materialized
      // point records, not a request, cache entry or painted bitmap.
      const decoded=new Map();
      const materialized=tiles.map(({tile,vector})=>{
        if(!decoded.has(vector))decoded.set(vector,vector.layer(layer));
        return {tile,points:decoded.get(vector)};
      });
      previous={revision:plan.revision,z,materialized};
      return tiles;
    }
    if(!previous||z===previous.z)return tiles;
    const terminal=new Set([...tiles,...errors].map(({tile})=>copyKey(tile)));
    const pending=new Set(plan.tiles.flatMap(({copies})=>copies.map(copyKey)).filter(key=>!terminal.has(key)));
    if(!pending.size)return tiles;
    // A point that moved into an already-ready tile must come from the
    // exact new tile there, not also be kept from an unrelated old tile.
    const exactIds=new Set();
    for(const {tile,vector} of tiles)for(const f of vector.layer(layer)){
      const p=f.paths?.[0]?.[0],u=p?.x/f.extent,v=p?.y/f.extent;
      if(f.type!==1||f.paths.length!==1||f.paths[0].length!==1||
        !(u>=0&&v>=0&&u<1&&v<1))continue;
      const id=typed(f,tile);if(id)exactIds.add(id);
    }
    const retainedIds=new Set();
    const carried=previous.materialized.flatMap(({tile,points})=>{
      const factor=2**(z-tile.z),any=[];
      for(const f of points){
        const p=f.paths?.[0]?.[0],u=p?.x/f.extent,v=p?.y/f.extent;
        if(f.type!==1||f.paths.length!==1||f.paths[0].length!==1||
          !(u>=0&&v>=0&&u<1&&v<1))continue;
        const key=z+'/'+Math.floor(((tile.worldX??tile.x)+u)*factor)+'/'+Math.floor((tile.y+v)*factor);
        if(!pending.has(key))continue;
        const id=typed(f,tile);
        if(id&&(exactIds.has(id)||retainedIds.has(id)))continue;
        if(id)retainedIds.add(id);
        any.push(f);
      }
      return any.length?[{tile,vector:{layer:name=>name===layer?any:[]}}]:[];
    });
    return [...tiles,...carried];
  };
}
