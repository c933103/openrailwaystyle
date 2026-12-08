import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {parseLine} from '../extract-elements.mjs';
import {activeTrack} from './served-track.mjs';

export async function getActiveStopGraph(pbf,stopIds,wayIds) {
 const dir=await mkdtemp(join(tmpdir(),'assembled-stop-graph-'));
 const ids=join(dir,'ids.txt');
 const stops=new Map(),ways=new Map(),wayVersions=new Map();
 const valid=(ids,pattern)=>[...ids].every(id=>pattern.test(id));
 try {
  if(!valid(stopIds,/^node-[1-9][0-9]*$/)||!valid(wayIds,/^way-[1-9][0-9]*$/))
    throw Error('Invalid stop or way in proposed stop graph');
  if(!stopIds.size||!wayIds.size)return {stops,ways,wayVersions};
  await writeFile(ids,[...[...stopIds].map(s=>'n'+s.slice(5)),...[...wayIds].map(s=>'w'+s.slice(4))].join('\n')+'\n');
  const child=spawn('osmium',['getid','--id-file',ids,pbf,'-f','opl','-o','-'],{stdio:['ignore','pipe','inherit']});
  const closed=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)});
  // Observe promptly even when spawn fails before the stream closes.
  closed.catch(()=>{});
  const duplicates=new Set(), seen=new Set();
  for await(const line of createInterface({input:child.stdout,crlfDelay:Infinity})){
   const e=parseLine(line,undefined,{geometry:false});if(!e)continue;
   const id=e.type+'-'+e.id;
   if(seen.has(id)){duplicates.add(id);continue;}
   seen.add(id);
   if(e.type==='node'&&stopIds.has(id))stops.set(id,e);
   else if(e.type==='way'&&wayIds.has(id)&&activeTrack(e)){
    ways.set(id,new Set(e.nodes.map(n=>'node-'+n)));wayVersions.set(id,e.version);
   }
  }
  const code=await closed;
  if(code!==0&&code!==1)throw Error('Unable to check final assembled stop graph: '+code);
  for(const id of duplicates){stops.delete(id);ways.delete(id);wayVersions.delete(id)}
  return {stops,ways,wayVersions};
 } finally {await rm(dir,{recursive:true,force:true})}
}
