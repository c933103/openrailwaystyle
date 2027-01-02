import assert from 'node:assert/strict';
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {acquireRegion} from '../scripts/acquire-region-extract.mjs';

test('regional acquisition captures raw served-track evidence without retrying upstream', async t => {
  try { execFileSync('osmium', ['--version'], {stdio:'ignore'}); } catch (e) { if (e.code !== 'ENOENT' || process.env.REQUIRE_OSMIUM === '1') throw e; return t.skip('Osmium is only required for the offline PBF job'); }
const d=await mkdtemp(join(tmpdir(),'verified-anchor-acquisition-'));
const real=promisify(execFile);
try{
  const pbf=join(d,'raw.osm.pbf');
  execFileSync('osmium',['cat',fileURLToPath(new URL('./fixtures/station-anchors/served-siding.osm', import.meta.url)),'--output-header=osmosis_replication_timestamp=2026-01-01T00:00:00Z','-o',pbf]);
  const raw=await readFile(pbf);
  const url='https://download.geofabrik.de/test/fixture-260101.osm.pbf';
  const md5=createHash('md5').update(raw).digest('hex');
  const region={id:'test/fixture',url,bytes:raw.length,sourceDate:'2026-01-01'};
  async function trial(name,options={},previous=null){
    const out=join(d,name), calls=[];
    const fetcher=async (u,init)=>{
      calls.push([u,init.method||'GET']);
      if(u===url+'.md5')return new Response(md5+'  fixture.osm.pbf\n');
      assert.equal(u,url);
      return new Response(init.method==='HEAD'?null:raw,{headers:{'content-length':raw.length}});
    };
    const manifest=await acquireRegion({...region,previous}, out,{fetcher,freeBytes:async()=>10*1024**3,...options});
    assert.deepEqual(JSON.parse(await readFile(join(out,'extract.json'))),manifest);
    assert.deepEqual(calls,[[url,'HEAD'],[url+'.md5','GET'],...(previous?[]:[[url,'GET']])]);
    const files=(await readdir(out)).sort();
    assert.deepEqual(files,['extract.json',...(previous?[]:['filtered.osm.pbf']),...(manifest.anchors?[manifest.anchors.asset]:[])]);
    return {manifest,out};
  }
  const on=await trial('on',{stationAnchorPilot:true});
  assert.equal(on.manifest.anchorPilot,'ready');
  const body=JSON.parse(await readFile(join(on.out,on.manifest.anchors.asset)));
  assert.match(JSON.stringify(body),/"way-66"/);
  assert.doesNotMatch(JSON.stringify(body),/"way-67"/);
  const off=await trial('off');
  assert.equal(off.manifest.anchorPilot,undefined);
  assert.equal(off.manifest.filteredSha256,on.manifest.filteredSha256);
  const timed=await trial('timed',{stationAnchorPilot:true,run:(command,args,opts)=>{
    if(command==='timeout')throw Object.assign(Error('fixture timeout'),{code:124});
    return real(command,args,opts);
  }});
  assert.equal(timed.manifest.anchorPilot,'timeout');
  assert.equal(timed.manifest.filteredSha256,off.manifest.filteredSha256);
  const fail=await trial('failed',{stationAnchorPilot:true,run:(command,args,opts)=>{
    if(command==='timeout')return {stdout:'{"asset":"../bogus"}'};
    return real(command,args,opts);
  }});
  assert.equal(fail.manifest.anchorPilot,'failed');
  const unchanged=await trial('unchanged',{stationAnchorPilot:true},on.manifest);
  assert.equal(unchanged.manifest.unchanged,true);
  console.log('Acquisition pilot passed: real PBF and real child process; opt-in only; explicit siding; identical rail output; worker deadline and malformed descriptor fail open; unchanged upstream never refetched; temporary files removed.');
}finally{await rm(d,{recursive:true,force:true});}
});
