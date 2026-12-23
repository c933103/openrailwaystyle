import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {stationOverviewData,stationPoint} from './scripts/station-overview.mjs';
import {buildServedTrack} from './scripts/station-anchors/served-track.mjs';
import {validateStationProjection} from './scripts/station-anchors/station-projection.mjs';
const rows=[],anchors=[],stations={},rails=[];const hash=b=>createHash('sha256').update(b).digest('hex');
for(const name of ['tavan','tolgoit']){
 const f=JSON.parse(readFileSync(new URL('./tests/fixtures/station-anchors/'+name+'.json',import.meta.url)));
 const r=stationPoint(f.elements.find(e=>e.type==='node'&&e.id===f.station)); rows.push(r);
 const out=(await buildServedTrack([r],f.elements.filter(e=>e.type==='relation'),async function*(refs){yield* f.elements.filter(e=>e.type==='node'&&refs.has(e.id))},async function*(refs){yield* f.elements.filter(e=>e.type==='way'&&e.nodes.some(n=>refs.has(n)))})).results[0];
 if(out.state!=='explicit')throw Error(name);
 anchors.push({id:r.id,coordinates:out.coordinates,stop:out.stopId,ways:out.railWayIds});
 stations[name]={id:r.id,source:[r.lon,r.lat],anchor:out.coordinates,ways:out.railWayIds};
 for(const w of f.elements.filter(e=>e.type==='way'&&out.railWayIds.includes('way-'+e.id))){
  rails.push({type:'Feature',id:w.id,properties:{id:'way-'+w.id,feature:'rail',state:'present'},geometry:{type:'LineString',coordinates:w.geometry.map(p=>[p.lon,p.lat])}});
 }
}
const a={id:'node-200',osm_type:'node',osm_id:200,osm_version:2,lat:5,lon:-.9,feature:'station',station:'train',name:'Same name 𨋢 ᠲᠠᠪᠤᠨ'};
const b={...a,id:'node-201',osm_id:201,lon:.91};rows.push(a,b);
anchors.push({id:a.id,coordinates:[.9,5],stop:'node-700',ways:['way-445']});
stations.edge={id:a.id,source:[a.lon,a.lat],anchor:[.9,5],ways:[]};
const snapshot=gzipSync(JSON.stringify(rows)),assembly='fixture-immutable';
const anchorBytes=gzipSync(JSON.stringify({schema:1,assembly,stationSha256:hash(snapshot),stations:anchors}));
const p=validateStationProjection(rows,snapshot,anchorBytes,assembly);
for(const [arm,data] of [['legacy',stationOverviewData(rows)],['projected',stationOverviewData(rows,{visualAnchors:p.anchors,anchorDescriptor:p.descriptor,projectionCopies:true})]]){
 const root=new URL('../data/'+arm+'/'+(arm==='projected'?p.descriptor.sha256+'/':''),import.meta.url),path=f=>new URL(f,root);
 mkdirSync(root,{recursive:true});
 writeFileSync(path('manifest.json'),JSON.stringify({...data.manifest,completedRegions:32,pendingRegions:0,extract:{index:assembly},...(arm==='projected'?{stationAnchorProjection:p.descriptor}:{})}));
 writeFileSync(path('index.json'),JSON.stringify(data.index));
 for(const [file,bytes] of data.archives){mkdirSync(path(file.slice(0,file.lastIndexOf('/'))),{recursive:true});writeFileSync(path(file),bytes);}
}
writeFileSync(new URL('../data/case.json',import.meta.url),JSON.stringify({stations,rails,receipt:p.descriptor}));
