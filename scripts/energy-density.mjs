// Count only explicitly typed panel/collector units. At 512 CSS pixels
// 32 x 32 centres already average only 16 px apart. Count the same
// buffer and longitude wrap as the tile writer, once per object per cell.
// A large site, an untyped generator or a mixed unit keeps its normal zoom.
import {buckets} from './energy-network-tiles.mjs';
import {ENERGY_SOURCES} from './energy-network-schema.mjs';

const capacity=32*32;
const {maxzoom:detail}=ENERGY_SOURCES.detail;
const {minzoom:equipment}=ENERGY_SOURCES.equipment;
function cells(feature,keys){
  keys.clear();
  const {energy_kind,energy_minzoom}=feature.properties;
  if(energy_kind!=='generator'||energy_minzoom!==detail)return;
  // Do not enumerate an unbounded box for a long or anomalous shape.
  // Leave it visible at its original zoom, subject to the same file cap.
  if(!buckets(feature.geometry,2**detail,keys,64))keys.clear();
}

export class PanelDensity {
  #counts=new Map();
  #dense=new Set();
  #keys=new Set();
  get size(){return this.#dense.size;}
  observe(feature){
    cells(feature,this.#keys);
    for(const key of this.#keys){
      if(this.#dense.has(key))continue;
      const count=(this.#counts.get(key)??0)+1;
      if(count>capacity){
        this.#dense.add(key);
        this.#counts.delete(key);
      }else this.#counts.set(key,count);
    }
  }
  // Replaying the existing spool avoids a second catalogue of objects.
  // The decision is for the whole feature, before clipping. All tile
  // copies and the downloadable GeoJSON see the same display zoom.
  apply(spool){
    const dense=this.#dense;
    if(!dense.size)return spool;
    return {*rows(){
      const keys=new Set();
      for(const row of spool.rows()){
        if(Number(row[0])!==detail){yield row;continue;}
        const feature=JSON.parse(row[1]);
        cells(feature,keys);
        let promote=false;
        for(const key of keys)if(dense.has(key)){promote=true;break;}
        if(!promote){yield row;continue;}
        feature.properties.energy_minzoom=equipment;
        yield [String(equipment),JSON.stringify(feature)];
      }
    }};
  }
  finish(spool){
    this.#counts.clear();
    return this.apply(spool);
  }
}
