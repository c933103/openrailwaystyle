// Candidate only: a detached last-ready station snapshot and bounded spatial
// buckets. No request entry, decoded cache admission or provider URL survives.
function createStationInFlightCarry({
  maxPoints=4096,maxCopies=128,maxPropertyUnits=262144,maxIndexes=3,counters,
}={}) {
  if(![maxPoints,maxCopies,maxPropertyUnits,maxIndexes].every(n=>Number.isSafeInteger(n)&&n>0))
    throw new RangeError('Station carry requires positive bounds');
  let previous, settle, exact, output;
  const layer='standard_railway_text_stations';
  const key=({z,x,y})=>z+'/'+x+'/'+y;
  const copyX=t=>t.worldX??t.x;
  const world=t=>Math.floor(copyX(t)/2**t.z);
  const matches=(list,tiles)=>list?.length===tiles.length&&tiles.every(({tile,vector},i)=>{
    const old=list[i];return vector===old.vector&&tile.z===old.z&&copyX(tile)===old.x&&tile.y===old.y;
  });
  const sig=list=>list.map(({tile,vector})=>({vector,z:tile.z,x:copyX(tile),y:tile.y}));
  const id=(f,tile)=>{
    const o=osmObject(f);
    return o ? world(tile)+':'+o.type+'/'+o.id : null;
  };
  const position=f=>{
    const p=f.paths?.[0]?.[0],u=p?.x/f.extent,v=p?.y/f.extent;
    return f.type===1&&f.paths.length===1&&f.paths[0].length===1&&u>=0&&v>=0&&u<1&&v<1 ? [u,v] : null;
  };
  const bump=(name,n=1)=>{if(counters)counters[name]=(counters[name]??0)+n;};
  const reset=()=>{previous=settle=exact=output=undefined;};
  function capture(tiles,revision,z) {
    if(tiles.length>maxCopies)return;
    const decoded=new Map(),records=[];
    let units=0,seen=0;
    for(const {tile,vector} of tiles){
      if(!decoded.has(vector)){decoded.set(vector,vector.layer(layer));bump('snapshotReads');}
      for(const f of decoded.get(vector)){
        if(++seen>maxPoints){bump('snapshotLimit');return;}
        const p=position(f),identity=p&&id(f,tile);
        if(!identity)continue;
        for(const [k,value] of Object.entries(f.properties??{})){
          units+=k.length+8+(typeof value==='string'?value.length:8);
          if(units>maxPropertyUnits){bump('snapshotLimit');return;}
        }
        records.push({tile,feature:f,id:identity,u:p[0],v:p[1]});
      }
    }
    bump('snapshots');
    return {z,revision,records,indexes:new Map()};
  }
  function index(snapshot,z) {
    if(snapshot.indexes.has(z))return snapshot.indexes.get(z);
    const factor=2**(z-snapshot.z),cells=new Map();
    for(const point of snapshot.records){
      const {tile,u,v}=point;
      const x=Math.floor((copyX(tile)+u)*factor),y=Math.floor((tile.y+v)*factor);
      const cell=z+'/'+x+'/'+y;
      let group=cells.get(cell);if(!group)cells.set(cell,group=[]);
      group.push(point);
    }
    if(snapshot.indexes.size>=maxIndexes)snapshot.indexes.delete(snapshot.indexes.keys().next().value);
    snapshot.indexes.set(z,cells);
    bump('indexVisits',snapshot.records.length);
    return cells;
  }
  function exactIds(tiles) {
    if(matches(exact?.signature,tiles))return exact.ids;
    const ids=new Set(),decoded=new Map();
    let seen=0;
    for(const {tile,vector} of tiles){
      if(!decoded.has(vector)){decoded.set(vector,vector.layer(layer));bump('exactReads');}
      for(const f of decoded.get(vector)){
        if(++seen>maxPoints)return null;
        if(position(f)){const identity=id(f,tile);if(identity)ids.add(identity);}
      }
    }
    exact={signature:sig(tiles),ids};
    return ids;
  }
  return ({plan,tiles,coverage,errors=[]})=>{
    if(!plan||!plan.tiles.length){reset();return tiles;}
    if((previous??settle)?.revision!==plan.revision)reset();
    const z=plan.tiles[0].canonical.z;
    if(coverage==='ready'&&tiles.length){
      if(settle?.revision!==plan.revision||!matches(settle.signature,tiles)){
        previous=capture(tiles,plan.revision,z);
        settle={revision:plan.revision,signature:sig(tiles)};
      }
      exact=output=undefined;
      return tiles;
    }
    // Release the ready-signature's vector references when leaving ready.
    // The detached point snapshot, not a retired PBF object, remains.
    settle=undefined;
    if(!previous)return tiles;
    // Errors are reported once per canonical request, even when several
    // world copies were asked to draw it. Successful empty is also terminal.
    const terminal=new Set([...tiles,...errors].map(({tile})=>key(tile)));
    const pending=[];
    for(const {canonical,copies} of plan.tiles){
      if(terminal.has(key(canonical)))continue;
      for(const t of copies){
        pending.push(z+'/'+copyX(t)+'/'+t.y);
        if(pending.length>maxCopies){exact=output=undefined;return tiles;}
      }
    }
    if(!pending.length){exact=output=undefined;return tiles;}
    if(output?.snapshot===previous&&output.z===z&&pending.length===output.pending.length
        &&pending.every((s,i)=>s===output.pending[i])&&matches(output.exact,tiles))
      return output.frame;
    const ids=exactIds(tiles);
    if(!ids){exact=output=undefined;return tiles;}
    const buckets=index(previous,z),retainedIds=new Set(),byTile=new Map();
    for(const k of pending)for(const p of buckets.get(k)??[]){
      bump('paintVisits');
      if(ids.has(p.id)||retainedIds.has(p.id))continue;
      retainedIds.add(p.id);
      let records=byTile.get(p.tile);if(!records)byTile.set(p.tile,records=[]);
      records.push(p.feature);
    }
    const carried=[...byTile].map(([tile,records])=>({tile,vector:{layer:name=>name===layer?records:[]}}));
    const frame=tiles.concat(carried);
    output={snapshot:previous,z,pending,exact:sig(tiles),frame};
    return frame;
  };
}
