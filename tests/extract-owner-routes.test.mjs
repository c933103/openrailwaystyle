import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expressionsFile, overpassFilters} from '../scripts/extract-filter.mjs';
import {isServiceCandidate} from '../scripts/service-selection.mjs';
import {isOwnerRelation} from '../scripts/owner-tags.mjs';

test('a track route without railway:* tags survives region and gap selection as infrastructure', () => {
  const routes = overpassFilters().filter(f => f.type==='relation' && f.tag.startsWith('["route"~'));
  assert.equal(routes.length,1);
  const pattern = new RegExp(/^\["route"~"(.*)"\]$/.exec(routes[0].tag)[1]);
  const values = expressionsFile().split('\n').filter(s=>s.startsWith('r/route=')).flatMap(s=>s.slice(8).split(','));
  for (const route of ['tracks','railway','tram','train','funicular']) {
    assert.ok(values.includes(route),route);
    assert.ok(pattern.test(route),route);
  }
  for (const route of ['track','sidetracks','tracks:old','Tracks','bus','']) {
    assert.equal(values.includes(route),false,route);
    assert.equal(pattern.test(route),false,route);
  }
  assert.ok(!overpassFilters().some(f => f.type!=='relation' && f.tag.startsWith('["route"~')));
  const track = {type:'relation',tags:{type:'route',route:'tracks',owner:'Authority',name:'Line',service:'regional',wikidata:'Q123'}};
  assert.equal(isOwnerRelation(track),true);
  assert.equal(isServiceCandidate(track),false);
  assert.equal(isOwnerRelation({...track,tags:{...track.tags,owner:''}}),false);
  assert.equal(isOwnerRelation({...track,tags:{...track.tags,type:'route_master'}}),false);
});

const osmium=spawnSync('osmium',['--version']);
test('osmium retains a track parent and its references, independent of an operator or a service tag',
  {skip:osmium.status!==0 && 'osmium is not installed'},()=>{
  const dir=mkdtempSync(join(tmpdir(),'track-route-filter-'));
  try {
    writeFileSync(join(dir,'objects.osm'),'<osm version="0.6" generator="test">'+
      '<node id="1" version="1" lat="3" lon="1"/><node id="2" version="1" lat="4" lon="1"/>'+
      '<way id="3" version="2"><nd ref="1"/><nd ref="2"/></way>'+
      '<way id="4" version="1"><nd ref="1"/><nd ref="2"/><tag k="route" v="tracks"/></way>'+
      '<relation id="5" version="1"><member type="way" ref="3" role=""/><tag k="type" v="route"/><tag k="route" v="tracks"/><tag k="owner" v="Authority"/></relation>'+
      '<relation id="6" version="1"><tag k="type" v="route"/><tag k="route" v="bus"/><tag k="owner" v="Authority"/></relation>'+
      '</osm>');
    writeFileSync(join(dir,'filters.txt'),expressionsFile());
    const result=spawnSync('osmium',['tags-filter','objects.osm','-e','filters.txt','-f','opl','-o','-'],{cwd:dir,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    assert.deepEqual(result.stdout.trim().split('\n').map(line=>line.split(' ')[0]),['n1','n2','w3','r5']);
    assert.match(result.stdout,/owner=Authority/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
