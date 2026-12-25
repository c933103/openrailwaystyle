import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {POLAR_SATELLITE} from '../scripts/polar-satellite.mjs';
import {polarFiles} from '../scripts/polar-publication.mjs';
import {polarDigests} from '../scripts/polar-pages.mjs';

// Execute the pilot's shell against a disposable bare remote. No credentials,
// provider connections, Actions cache, release archive or Pages dispatch.
const workflow = await readFile(new URL('../.github/workflows/polar-caps.yml',import.meta.url),'utf8');
function step(name) {
  const section = workflow.split('      - name: ').find(s => s.startsWith(name));
  return section.split('        run: |\n')[1].match(/^(?:          .*\n)+/)[0].replace(/^          /gm,'');
}
const provider = `
globalThis.fetch = async (url, options) => {
  const host = new URL(url).hostname;
  if (host === 'www.ngdc.noaa.gov') {
    const row = '[0],' + Array(2160).fill(1).join(',') + '\\n';
    return new Response('z.z[\\n' + row.repeat(300));
  }
  if (host !== 'overpass-api.de') return new Response('unexpected provider', {status:403});
  const query = options.body.get('data');
  const south = query.includes('(-90,');
  const last = query.includes('(-90,90,-85,180)');
  const stamp = new Date(Number(process.env.BASE_TIME) - (last ? 60000 : 0)).toISOString();
  const elements = query.includes('node[place]') ? [{type:'node', id:1, lat:south?-89:89,
    lon:0, tags:{place:'locality',name:'Fixture'}}] : [];
  const remark = last && process.env.PARTIAL ? 'runtime error: timeout' : undefined;
  return Response.json({osm3s:{timestamp_osm_base:stamp}, elements, remark});
};
`;

async function pilot(t) {
  const cwd = await mkdtemp(join(tmpdir(),'polar-runner-'));
  t.after(() => rm(cwd,{recursive:true,force:true}));
  const path = (...parts) => join(cwd,...parts);
  const env = {PATH:process.env.PATH, HOME:cwd, RUNNER_TEMP:cwd, GITHUB_OUTPUT:path('output'),
    GITHUB_STEP_SUMMARY:path('summary'), GIT_AUTHOR_NAME:'Fixture', GIT_AUTHOR_EMAIL:'fixture@example.org',
    GIT_COMMITTER_NAME:'Fixture', GIT_COMMITTER_EMAIL:'fixture@example.org'};
  const run = (program,args,extra={}) => execFileSync(program,args,{cwd,env:{...env,...extra},
    encoding:'utf8',stdio:'pipe',timeout:30000}).trim();
  const git = (...args) => run('git',args);
  const shell = (name,extra) => run('bash',['-c','gh() { return 1; }\n' + step(name)],extra);
  for (const dir of ['styles','node_modules']) await symlink(fileURLToPath(new URL('../'+dir,import.meta.url)),path(dir));
  await mkdir(path('scripts'));
  for (const file of await readdir(new URL('../scripts',import.meta.url))) {
    if (/^(?:.*polar.*|overpass-meter|overpass-purpose|retry-after)\.(?:mjs|sh)$/.test(file))
      await copyFile(new URL('../scripts/'+file,import.meta.url),path('scripts',file));
  }
  await writeFile(path('fixture.mjs'),provider);
  git('init','-q');
  git('init','--bare','-q','remote.git');
  git('remote','add','origin',path('remote.git'));
  await mkdir(path('polar'));
  const jpeg = Buffer.from([255,216,255,192,0,8,8,4,0,4,0,1,255,217]);
  for (const cap of ['north','south']) {
    const index = {cap, units:{metric:[{tiles:[]}], imperial:[{tiles:[]}]}, carto:{tiles:[]},
      satellite:{...POLAR_SATELLITE,projection:cap==='north'?'EPSG:3413':'EPSG:3031',
        sha256:createHash('sha256').update(jpeg).digest('hex')}};
    for (const name of polarFiles(cap,index)) await writeFile(path('polar',name),
      name.endsWith('.jpg') ? jpeg : name.endsWith('-index.json') ? JSON.stringify(index) : 'baseline');
  }
  git('add','polar');
  git('commit','-qm','Fixture baseline');
  git('push','origin','HEAD:refs/heads/polar-data');
  const base = git('rev-parse','HEAD');
  shell('Pin and verify');
  assert.equal((await readFile(path('output'),'utf8')).trim(),'sha='+base);
  assert.match(shell('Try the legacy archive'),/Clean build limited/);
  shell('Use only the pinned imagery');
  const remote = () => git('ls-remote','origin','refs/heads/polar-data').split('\t')[0];
  const build = (time,partial='') => shell('Build and meter',{NODE_OPTIONS:'--import=./fixture.mjs',
    BASE_POLAR:remote(), BASE_TIME:String(time), PARTIAL:partial});
  const publish = async sha => {
    shell('Publish only',{BASE_POLAR:sha,GITHUB_SHA:base});
    return JSON.parse(await readFile(path('polar-result.json'),'utf8'));
  };
  return {base,path,build,publish,remote};
}

test('cold pilot retains both caps on partial sector, resumes, then verifies identical fresh bytes',async t => {
  assert.ok(workflow.indexOf('Pin and verify') < workflow.indexOf('actions/cache/restore'));
  assert.match(workflow,/steps.raw.outcome != 'success' \|\| steps.raw.outputs.cache-matched-key == ''/);
  assert.match(workflow,/Build and meter the independent polar caps\n +env:\n +BASE_POLAR: \$\{\{ steps.baseline.outputs.sha \}\}/);
  const {base,path,build,publish,remote} = await pilot(t);
  const pinned = path('polar-baseline','polar'), prior = await polarDigests(pinned);
  const time = Date.now()-3600000;
  assert.throws(() => build(time,'yes'), error => /runtime error: timeout/.test(error.stdout));
  assert.equal(remote(),base);
  assert.deepEqual(await polarDigests(pinned),prior);
  await assert.rejects(readFile(path('snapshot','polar-osm.json')), {code:'ENOENT'});
  const usage = log => JSON.parse(log.match(/OVERPASS_USAGE (.+)/)[1]);
  assert.equal(usage(build(time)).requests,1);
  const changed = await publish(base);
  assert.equal(changed.changed,true);
  assert.equal(remote(),changed.commit);
  assert.equal(changed.osm.cached,9);
  assert.equal(changed.osm.downloaded,1);
  const dir = path('snapshot','polar'), before = await polarDigests(dir);
  assert.equal(usage(build(time)).requests,0);
  assert.equal((await publish(changed.commit)).osm.cached,10);
  // A cold retry, including DEM, must not request imagery or mint a new
  // data commit for fresh source dates alone.
  for (const file of await readdir(path('.polar-raw'))) if (!file.endsWith('.jpg')) await rm(path('.polar-raw',file));
  assert.throws(() => build(time,'yes'), error => /runtime error: timeout/.test(error.stdout));
  assert.deepEqual(await polarDigests(dir),before);
  assert.equal(remote(),changed.commit);
  await assert.rejects(readFile(path('snapshot','polar-osm.json')), {code:'ENOENT'});
  for (const file of await readdir(path('.polar-raw'))) if (!file.endsWith('.jpg')) await rm(path('.polar-raw',file));
  const meter = usage(build(time+120000));
  assert.equal(meter.requests,12);
  assert.equal(meter.hosts['overpass-api.de'].requests,10);
  assert.equal(meter.hosts['www.ngdc.noaa.gov'].requests,2);
  const same = await publish(changed.commit);
  assert.equal(same.changed,false);
  assert.equal(same.commit,changed.commit);
  assert.equal(remote(),changed.commit);
  assert.deepEqual(same.osm,{downloaded:10,cached:0,oldestOsmBase:new Date(time+60000).toISOString()});
  assert.match(await readFile(path('summary'),'utf8'), /Verified unchanged bytes/);
});

test('a restored sector cannot move backwards within the TTL even when the overall oldest base stays the same',async t => {
  const {base,path,build,publish,remote} = await pilot(t);
  const time = Date.now()-3600000;
  build(time);
  const published = await publish(base);
  const dir = path('snapshot','polar'), before = await polarDigests(dir);
  const file = (await readdir(path('.polar-raw'))).find(name => name.startsWith('polar-carto-north-'));
  const raw = path('.polar-raw',file);
  // This sector is 30 seconds behind its published value but still 30
  // seconds newer than the oldest southern sector.
  const older = JSON.parse(await readFile(raw,'utf8'));
  older.osm3s.timestamp_osm_base = new Date(time-30000).toISOString();
  await writeFile(raw,JSON.stringify(older));
  assert.throws(() => build(time-30000), error => /precedes published/.test(error.stdout));
  assert.deepEqual(await polarDigests(dir),before);
  assert.equal(remote(),published.commit);
  await assert.rejects(readFile(path('snapshot','polar-osm.json')), {code:'ENOENT'});
  const log = build(time);
  assert.match(log,/Rejected cached polar-carto-north-.*precedes published/);
  const result = await publish(published.commit);
  assert.equal(result.changed,false);
  assert.equal(result.osm.downloaded,1);
  assert.equal(result.osm.cached,9);
  assert.equal(result.osm.oldestOsmBase,published.osm.oldestOsmBase);
  const summary = await readFile(path('summary'),'utf8');
  assert.match(summary,/source dates unknown/);
  assert.ok(summary.includes('Oldest published OSM base ' + published.osm.oldestOsmBase));
});
