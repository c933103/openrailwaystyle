// A vertex represents one (way, voltage, frequency) combination. Sorting
// its node references on disk makes each electrical junction a single
// contiguous group, without keeping the worldwide OSM adjacency map.
import {EnergySpool} from './energy-spool.mjs';
import {circuitParticipant,CIRCUIT_BASES} from './energy-circuit-evidence.mjs';

const PAGE=65536;
function page() {
  return {
    parent:new Uint32Array(PAGE),rank:new Uint8Array(PAGE),
    way:new Float64Array(PAGE),pair:new Uint32Array(PAGE),
    seed:new Uint8Array(PAGE),basis:new Uint8Array(PAGE)
  };
}

export class CircuitIndex {
  constructor(path,options) {
    this.nodes=new EnergySpool(path,options);
    this.count=0;
    this.pages=[];
    this.pairIds=new Map();
  }
  add(e) {
    const participant=circuitParticipant(e);
    if(!participant)return;
    const {facility,explicit,pairs}=participant;
    const nodes=e.type==='node'?[e.id]:e.nodes||[];
    for(const pair of pairs) {
      if(!this.pairIds.has(pair))this.pairIds.set(pair,this.pairIds.size);
      const key=this.pairIds.get(pair);
      if(facility) {
        for(const node of nodes)this.nodes.add(key+'/'+node,'0');
        continue;
      }
      const v=++this.count;
      if(v>0xffffffff)throw new Error('Too many power circuits to index');
      const p=this.pages[Math.floor(v/PAGE)]??=page(),i=v%PAGE;
      p.way[i]=e.id;
      p.pair[i]=key;
      p.parent[i]=v;
      if(explicit){p.seed[i]=1;p.basis[i]=1;}
      const endpoint=String(v),interior=String(-v);
      for(let j=0;j<nodes.length;j++)
        this.nodes.add(key+'/'+nodes[j],j===0||j===nodes.length-1?endpoint:interior);
    }
  }
  at(v) {return this.pages[Math.floor(v/PAGE)];}
  root(v) {
    const p=this.at(v),i=v%PAGE;
    return p.parent[i]===v?v:(p.parent[i]=this.root(p.parent[i]));
  }
  join(a,b) {
    a=this.root(a);b=this.root(b);
    if(a===b)return;
    let pa=this.at(a),pb=this.at(b);
    if(pa.rank[a%PAGE]<pb.rank[b%PAGE]){[a,b]=[b,a];[pa,pb]=[pb,pa];}
    pb.parent[b%PAGE]=a;
    if(pa.rank[a%PAGE]===pb.rank[b%PAGE])pa.rank[a%PAGE]++;
    pa.seed[a%PAGE]|=pb.seed[b%PAGE];
  }
  finish() {
    let previous,endpoint=0,facility=false;
    const incident=[];
    const connect=()=>{
      // Two interior vertices do not establish a connection. A shared
      // endpoint joins all incident lines. A facility seeds even an interior.
      if(endpoint||facility)for(const v of incident) {
        if(endpoint)this.join(endpoint,v);
        if(facility) {
          const root=this.root(v);
          this.at(root).seed[root%PAGE]=1;
          this.at(v).basis[v%PAGE] ||= 2;
        }
      }
      incident.length=0;endpoint=0;facility=false;
    };
    for(const [key,value] of this.nodes.rows()) {
      if(key!==previous){connect();previous=key;}
      const v=Number(value);
      if(v===0)facility=true;
      else {if(v>0)endpoint=v;incident.push(Math.abs(v));}
    }
    connect();
    this.nodes.close();
    const pairs=[...this.pairIds.keys()],result=new Map();
    for(let v=1;v<=this.count;v++) {
      const root=this.root(v);
      if(!this.at(root).seed[root%PAGE])continue;
      const p=this.at(v),i=v%PAGE,id='way-'+p.way[i];
      const item=result.get(id)??{pairs:[],basis:3};
      item.pairs.push(pairs[p.pair[i]]);
      item.basis=Math.min(item.basis,p.basis[i]||3);
      result.set(id,item);
    }
    for(const [id,item] of result)result.set(id,{
      circuit_connection_basis:CIRCUIT_BASES[item.basis],
      circuit_electrical_pairs:item.pairs.sort().join(';')
    });
    this.close();
    return result;
  }
  close() {
    this.nodes.close();
    this.pages=[];
    this.pairIds.clear();
  }
}
