// Offline evidence for #591 and #608, not a workflow or a source of production data.
// Run from the tested Atlas tree with the three files listed in README.md.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFile, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';

const load = name => import(pathToFileURL(resolve('scripts', name + '.mjs')));
const {nextIndex} = await load('extract-release');
const {assemble} = await load('assemble-extracts');
const {buildExtractStationPoints} = await load('build-extract-station-points');
const {buildRegionalSidecar} = await load('station-anchors/build-regional-sidecar');
const {stageAssemblyInputs} = await load('station-anchors/stage-assembly-inputs');
const {buildStationAnchorOutput} = await load('station-anchors/station-anchor-output');
const {requireFinalTrackMembership} = await load('station-anchors/assembled-stop-ways');

const digest = (bytes, kind='sha256') => createHash(kind).update(bytes).digest('hex');
const osm = (...args) => execFileSync('osmium', args, {maxBuffer:64*1024*1024});
const [raw, indexFile, reduced] = process.argv.slice(2);
const ib = await readFile(indexFile);
assert.equal(digest(ib),'e86dcb72092c1c44f586770137ab49d3f2711803cdf2f3dd417652823a33c274');
const published = JSON.parse(ib), ref = published.regions.mongolia;
const pbfSha256 = '2c23fc992332cb6ca0b04a8820eaf571fe21e711ef3ba943cadb5392bf3ffedb';
assert.equal(digest(await readFile(raw)),pbfSha256);
assert.equal(digest(await readFile(raw),'md5'),ref.sourceMd5);
assert.equal(digest(await readFile(reduced)),ref.sha256);
assert.equal(osm('fileinfo','-g','header.option.osmosis_replication_timestamp',raw).toString().trim(),ref.sourceTimestamp);
const w = await mkdtemp(join(tmpdir(),'atlas-mn-'));
try {
  const dir = file => join(w,file);
  const filtered = dir('filtered.osm.pbf');
  const claims=osm('getid',raw,'r14655401','r14655668','r14653250','-f','opl').toString();
  for(const [area,station,stop] of [['14655401','10073768618','10073768619'],
      ['14655668','1317293828','10073768626'],['14653250','10073799147','10073799146']]) {
    const row=claims.split('\n').find(line=>line.startsWith('r'+area+' '));
    assert(row?.includes('public_transport=stop_area'));
    assert(row.includes('n'+station+'@') && row.includes('n'+stop+'@stop'));
  }
  const original=osm('cat',reduced,'-f','opl').toString();
  assert(!/^r(14655401|14655668|14653250) /m.test(original));
  for(const [way,stop] of [['591658179','10073768619'],['1446927311','10073768626'],['597051844','10073768626']]) {
    const obj=original.split('\n').find(row=>row.startsWith('w'+way+' '));
    assert(obj?.includes('service=siding') && obj.includes('n'+stop));
  }
  await copyFile(reduced,filtered);
  const manifest = {...ref,filteredSha256:ref.sha256,filteredBytes:ref.bytes,pbfSha256};
  const {bytes,descriptor} = await buildRegionalSidecar({raw,reduced:filtered,manifest});
  assert.equal(descriptor.sha256,digest(bytes));
  const sidecar = JSON.parse(bytes);
  assert.equal(sidecar.schema,5);
  assert.equal(descriptor.sha256,'8f97166116098241dc02ffee2ebd2d40abbe8a7769a971984b87fbaa7d0c5d7a');
  const counts = {};
  for (const entry of sidecar.stations) counts[entry.state]=(counts[entry.state]||0)+1;
  assert.deepEqual(counts,{unverified:109,ambiguous:3,explicit:10});
  await writeFile(dir(descriptor.asset),bytes);
  manifest.anchors = descriptor;
  const plan = {valid:true,sourceDate:ref.sourceDate,regions:[{id:ref.region,polygon:published.polygons.mongolia}]};
  const {uploads,index} = nextIndex(plan,null,[{dir:w,manifest,failed:null}],'20261228T212102Z-1');
  assert.equal(uploads.length,2);
  for(const {file,asset} of uploads) if(file!==dir(asset)) await copyFile(file,dir(asset));
  const pbf = dir('assembled.osm.pbf'), report = await assemble(index,w,pbf);
  assert.equal(report.missingNodeRefs,0);
  assert.deepEqual(report.counts,ref.counts);
  const out=dir('pilot'), plain=dir('plain'), directory=dir('staged');
  const indexPath=dir('index.json'), planPath=join(directory,'coverage.json');
  await writeFile(indexPath,JSON.stringify(index));
  const stage=await stageAssemblyInputs(index,directory,{fetch:(asset,to)=>copyFile(dir(asset),join(to,asset))});
  assert.equal(stage.fetched,1);
  await buildExtractStationPoints(pbf,report,plain);
  await buildExtractStationPoints(pbf,report,out,{anchors:{indexPath,planPath,directory}});
  const snapshot=await readFile(join(out,'stations.json.gz'));
  assert.deepEqual(snapshot,await readFile(join(plain,'stations.json.gz')));
  assert.equal(digest(snapshot),'50d6f5bbe537142777aa349c099ab78f75338e3a1119b33c9dfd049ba4cc36f8');
  const records=JSON.parse(gunzipSync(snapshot));
  assert.equal(records.length,122);
  const artifact=await readFile(join(out,'station-track-anchors.json.gz'));
  assert.equal(digest(artifact),'864705a1f2d0b178b5c1b55c02dee28b5291f765c1b1ceb13e9d9b1b8fc0a96b');
  const doc=JSON.parse(gunzipSync(artifact));
  assert.equal(doc.stationSha256,digest(snapshot));
  assert.equal(doc.stations.length,9);
  const T='node-10073768618', L='node-1317293828', D='node-10073799147';
  const lookup=(list,id)=>list.find(x=>x.id===id);
  const distances={};
  for(const [id,stop,ways] of [[T,'node-10073768619',['way-591658179']],
      [L,'node-10073768626',['way-1446927311','way-597051844']]]) {
    const s=lookup(records,id), a=lookup(doc.stations,id);
    assert.equal(a.stop,stop);
    assert.deepEqual(a.ways,ways);
    const rad=Math.PI/180, [lon,lat]=a.coordinates;
    const h=Math.sin((lat-s.lat)*rad/2)**2+Math.cos(lat*rad)*Math.cos(s.lat*rad)*Math.sin((lon-s.lon)*rad/2)**2;
    distances[id]=+(12742017.6*Math.asin(Math.sqrt(h))).toFixed(2);
  }
  assert.deepEqual(distances,{[T]:2.07,[L]:17.44});
  const capital=sidecar.stations.find(x=>x.stationId==='node-566997277');
  assert.equal(capital.state,'ambiguous');
  assert.deepEqual(capital.stopClaims,['node-10075834761','node-10075834762','node-10075834763']);
  assert.equal(records.filter(x=>x.id===capital.stationId).length,1);
  assert(!lookup(doc.stations,capital.stationId));
  // CSS projection onto the actual served segments. No renderer, simplification, or raster assertions.
  const {flatCamera}=await load('../styles/flat-camera');
  const {parseLine}=await load('extract-elements');
  const wayIds=[...new Set(doc.stations.flatMap(a=>a.ways.map(w=>w.replace('way-','w'))))];
  const objects=new Map(osm('getid','-r',pbf,...wayIds,'-f','opl').toString().trim().split('\n')
    .map(line=>parseLine(line,undefined,{geometry:false})).map(x=>[x.type+'-'+x.id,x]));
  const pixels=[];
  function gap([px,py],[x,y],[u,v]) {
    const dx=u-x,dy=v-y;
    const t=Math.max(0,Math.min(1,((px-x)*dx+(py-y)*dy)/(dx*dx+dy*dy||1)));
    return Math.hypot(px-x-t*dx,py-y-t*dy);
  }
  for(const a of doc.stations) {
    const s=lookup(records,a.id);
    for(const zoom of [12.8,17.3]) {
      const {project}=flatCamera({center:a.coordinates,zoom,width:430,height:840});
      const old=project([s.lon,s.lat]),stop=project(a.coordinates);
      const segments=[];
      for (const way of a.ways) {
        const path=objects.get(way).nodes.map(id=>{
          const n=objects.get('node-'+id);
          return project([n.lon,n.lat]);
        });
        for(let i=1;i<path.length;i++) segments.push([path[i-1],path[i]]);
      }
      let min=p=>Math.min(...segments.map(([a,b])=>gap(p,a,b)));
      assert(min(stop)<1e-7);
      pixels.push({id:a.id,zoom,shift:+Math.hypot(old[0]-stop[0],old[1]-stop[1]).toFixed(3),
        originalGap:+min(old).toFixed(3),anchorGap:+min(stop).toFixed(3)});
    }
  }
  const trials={};
  async function check(name,assembledPbf,expected,reason,extra={}) {
    let withheld;
    const proof=await buildStationAnchorOutput({index,plan:index.stationAnchorCoveragePlan,report,directory,
      stationSnapshot:snapshot,assembledPbf,proveFinalTracks:async (...args)=>{
        const result=await requireFinalTrackMembership(...args);
        withheld=result.withheld.get(D);
        return result;
      },...extra});
    const actual=proof.data ? JSON.parse(gunzipSync(proof.data)).stations : [];
    assert.deepEqual(actual,expected,name);
    assert.equal(withheld,reason,name);
    trials[name]={count:actual.length,dundGol:withheld|| (lookup(actual,D)?'accepted':'no-evidence')};
  }
  const held='excluded-stop-not-proved-in-final-assembly';
  await check('original',pbf,doc.stations,held);
  await check('missingSidecar',pbf,[],undefined,{loader:async()=>Buffer.alloc(0)});
  await check('changedSidecar',pbf,[],undefined,{loader:async()=>{const other=Buffer.from(bytes); other[0]^=1; return other;}});
  for(const [name,drop,lost,kept] of [
    ['minusTavanShar',['w591658179'],T],
    ['minusFirstTolgoit',['w1446927311'],null,'way-597051844'],
    ['minusSecondTolgoit',['w597051844'],null,'way-1446927311'],
    ['minusBothTolgoit',['w1446927311','w597051844'],L],
    ['minusAllThree',['w591658179','w1446927311','w597051844'],'both']]) {
    const file=dir(name+'.osm.pbf');
    osm('removeid',pbf,...drop,'-o',file);
    const expected=doc.stations.filter(x=>lost==='both'?![T,L].includes(x.id):x.id!==lost)
      .map(x=>x.id===L&&kept?{...x,ways:[kept]}:x);
    await check(name,file,expected,held);
  }
  // Graph-only sensitivity: use the two ORIGINAL non-rail stop records.
  // This is not the graph in the published release, nor a claim of safe cross-region reconciliation.
  const {assembleAnchorIndex}=await load('station-anchors/assemble-anchor-index');
  const staged=assembleAnchorIndex(index,index.stationAnchorCoveragePlan,report,new Map([[ref.region,bytes]]),records);
  const allStops=new Set([...staged.areaStopIds.values()].flat());
  const graphIds=new Set(osm('cat',pbf,'-t','node','-f','opl').toString().trim().split('\n').map(x=>x.split(' ',1)[0]));
  const missing=[...allStops].map(x=>x.replace('node-','n')).filter(id=>!graphIds.has(id)).sort();
  assert.deepEqual(missing,['n10074677642','n10074677643']);
  const buses=osm('getid',raw,...missing,'-f','opl').toString().trim().split('\n');
  assert.equal(buses.length,2);
  for (const line of buses) assert.match(line,/bus=yes/);
  const rail=osm('cat',pbf,'-f','opl').toString();
  for(const line of buses) assert(!rail.includes(line.split(' ')[0]+' '));
  const d=sidecar.stations.find(x=>x.stationId===D);
  assert.equal(d.stopId,'node-10073799146');
  assert.deepEqual(d.railWayIds,['way-246302021']);
  const added=[...doc.stations,{id:D,stop:d.stopId,ways:d.railWayIds,coordinates:d.coordinates}]
    .sort((x,y)=>x.id<y.id?-1:1);
  for(const [name,lines] of [['oneBus',[buses[0]]],['otherBus',[buses[1]]],['bothBuses',buses],
      ['railEligibleControl',[buses[0],buses[1].replace('bus=yes','bus=yes,train=yes')]]]) {
    const input=dir(name+'.opl'), file=dir(name+'.osm.pbf');
    await writeFile(input,lines.join('\n')+'\n');
    osm('merge',pbf,input,'-o',file);
    await check(name,file,name==='bothBuses'?added:doc.stations,name==='bothBuses'?undefined:held);
    if(name==='bothBuses'){
      const copy=dir('added-plain');
      await buildExtractStationPoints(file,report,copy);
      assert.deepEqual(snapshot,await readFile(join(copy,'stations.json.gz')));
    }
  }
  console.log(JSON.stringify({raw:pbfSha256,filtered:ref.sha256,sidecar:descriptor.sha256,
    schema:sidecar.schema,counts,records:records.length,stationHash:digest(snapshot),
    outputHash:digest(artifact),distancesMetres:distances,capitalStopClaims:capital.stopClaims,proofStops:allStops.size,missing,pixels,trials},null,2));
} finally {
  await rm(w,{recursive:true,force:true});
}
