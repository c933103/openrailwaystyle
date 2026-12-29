// Build evidence once from the complete input. Partitioning by map tile
// before the electrical and siding checks could cut a real connection.
import {join} from 'node:path';
import {shapeEnergyRelations} from './energy-site-relations.mjs';
import {isEnergyNetworkElement,isNetworkTrack,energyNetworkKind,loadingRack,trackIndex,energyFeature} from './energy-network-data.mjs';
import {EnergySpool} from './energy-spool.mjs';
import {PackedTracks} from './energy-packed-tracks.mjs';
import {CircuitIndex} from './energy-circuit-index.mjs';

export async function classifyNetwork(pbf,dir,features,{read,subset,phase,observeFeature}) {
  const relations=[],racks=[],tracks=new PackedTracks();
  const raw=new EnergySpool(join(dir,'objects.bin'));
  let topology;
  try {
    topology=new CircuitIndex(join(dir,'junctions.bin'));
    const record=e=>{
      topology.add(e);
      if(isNetworkTrack(e))tracks.add(e);
      const kind=energyNetworkKind(e.tags);
      if(!kind)return;
      const rack=loadingRack(e,kind);
      if(rack)racks.push(rack);
      // After the topology pass, no way needs its OSM node list. Keep
      // the same coordinates, tags and relation members at full precision.
      const {type,id,tags,lat,lon,geometry,members}=e;
      raw.add(type+'-'+id,JSON.stringify({type,id,tags,lat,lon,geometry,members}));
    };
    let elements=0;
    phase('input:start');
    const counts=await read(pbf,{keep:isEnergyNetworkElement,onElement:e=>{
      if(e.type==='relation')relations.push(e);
      else {
        record(e);elements++;
        if(elements%1000000===0)phase('input:progress',{
          elements,records:raw.count,circuitVertices:topology.count,nodeReferences:topology.nodes.count,
          stagedBytes:raw.bytes+topology.nodes.bytes
        });
      }
    }});
    phase('input:done',{elements,relations:relations.length});
    phase('relations:start');
    const shaped=await shapeEnergyRelations(pbf,relations,{read,subset});
    if(counts.withoutGeometry||shaped.counts.memberWaysWithoutGeometry)throw new Error('Energy network has missing geometry');
    for(const relation of shaped.relations)record(relation);
    relations.length=0;
    phase('relations:done',{shaped:shaped.relations.length});
    shaped.relations.length=0;
    phase('classification:start');
    const indexes={nearbyTracks:tracks.nearby.bind(tracks),nearbyRacks:trackIndex(racks),circuits:topology.finish()};
    // Keys are OSM type and decimal ID, in the same lexical order as
    // energyNetworkGeoJSON. Both the export and tile queues use this order.
    for(const [,data] of raw.rows()) {
      const feature=energyFeature(JSON.parse(data),indexes);
      if(!feature)throw new Error('Missing staged energy classification');
      observeFeature?.(feature);
      features.add(String(feature.properties.energy_minzoom),JSON.stringify(feature));
      if(features.count%1000000===0)phase('classification:progress',{
        features:features.count,stagedBytes:raw.bytes+features.bytes
      });
    }
    if(features.count!==raw.count)throw new Error('Energy feature count mismatch');
    phase('classification:done',{features:features.count});
    if(!features.count)throw new Error('Refusing empty worldwide energy network');
  } finally {
    raw.close();
    topology?.close();
    tracks.clear();
  }
}

// Coalesce the small records before entering the async compression stream.
export function* featureCollectionJson(features) {
  let chunk='{"type":"FeatureCollection","features":[',i=0;
  for(const [,value] of features.rows()) {
    if(i++)chunk+=',';
    chunk+=value;
    if(chunk.length>=128*1024){yield chunk;chunk='';}
  }
  yield chunk+']}';
}
