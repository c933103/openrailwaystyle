import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {POLAR_CAPS, polarFiles} from '../scripts/polar-publication.mjs';
import {polarDigests} from '../scripts/polar-pages.mjs';
import {publishedPolarOsm, summarizePolarOsm} from '../scripts/polar-osm.mjs';
import {commitPolarGeneration} from '../scripts/commit-polar-generation.mjs';

async function pair(path, name, satellite) {
  await mkdir(path);
  for (const cap of POLAR_CAPS) {
    const index = {cap, units:{metric:[{tiles:[]}], imperial:[{tiles:[]}]}, carto:{tiles:[]}};
    if (satellite) index.satellite = {sha256:createHash('sha256').update(satellite).digest('hex')};
    for (const file of polarFiles(cap,index)) {
      await writeFile(join(path,file), /-index\.json$/.test(file) ? JSON.stringify(index) :
        file.endsWith('.jpg') ? satellite : name);
    }
  }
}

async function evidence(path) {
  const inputs = POLAR_CAPS.flatMap(cap => [null,-180,-90,0,90].map(west =>
    ({cap, west, disposition:'download', timestamp_osm_base:new Date(Date.now()-60000).toISOString()})));
  const files = await polarDigests(path);
  await writeFile(join(path,'..','polar-osm.json'), JSON.stringify({days:28, inputs, ...summarizePolarOsm(inputs,28), files}));
}

async function fixture(t, {satellite='immutable', replacementSatellite=satellite}={}) {
  const root = await mkdtemp(join(tmpdir(),'polar-generation-test-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const repo = join(root,'store'), candidate = join(root,'candidate'), log=join(root,'builder.log');
  await mkdir(repo);
  const env={...process.env, GIT_AUTHOR_NAME:'Polar', GIT_AUTHOR_EMAIL:'polar@example.com',
    GIT_COMMITTER_NAME:'Polar', GIT_COMMITTER_EMAIL:'polar@example.com'};
  const git=(...args)=>execFileSync('git',['-C',repo,...args],{env, encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git('init','-q');
  await pair(join(repo,'polar'), 'previous', satellite);
  if (satellite) await writeFile(join(repo,'polar','SATELLITE-SOURCES.md'), 'Previous source note.\n');
  git('add','polar');
  git('commit','-qm','Existing generation');
  const base=git('rev-parse','HEAD');
  await pair(candidate, 'candidate', replacementSatellite);
  await writeFile(join(candidate,'untracked.txt'), 'not an index asset');
  await writeFile(log,'Source queries or valid fresh cache only.\n');
  await evidence(candidate);
  return {repo,candidate,log,base,git,env};
}

test('a complete candidate creates an isolated one-commit fast-forward with both caps and attribution', async t => {
  const {repo,candidate,log,base,git,env} = await fixture(t);
  const result = await commitPolarGeneration(repo,base,candidate,base,log,env);
  assert.equal(result.changed,true);
  assert.equal(git('rev-parse','HEAD'),base);
  assert.equal(git('status','--porcelain'),'');
  assert.equal(git('rev-parse',result.commit+'^'),base);
  assert.equal(git('ls-tree','--name-only',result.commit),'polar');
  for (const cap of POLAR_CAPS) assert.equal(git('show',result.commit+':polar/'+cap+'-relief.png'),'candidate');
  assert.equal(git('show',result.commit+':polar/SATELLITE-SOURCES.md'),'Previous source note.');
  for (const file of ['publication.json','untracked.txt']) assert.equal(git('ls-tree',result.commit,'polar/'+file),'');
});

test('identical data leaves the prior commit intact', async t => {
  const {repo,log,base,env} = await fixture(t);
  await evidence(join(repo,'polar'));
  const r=await commitPolarGeneration(repo,base,join(repo,'polar'),base,log,env);
  assert.equal(r.changed,false);
  assert.equal(r.commit,base);
});

test('missing cap, stale-source fallback, and satellite regression each keep the previous commit', async t => {
  const {repo,candidate,log,base,git,env}=await fixture(t,{replacementSatellite:'other'});
  await assert.rejects(commitPolarGeneration(repo,base,candidate,base,log,env), /satellite bytes changed/);
  await rm(join(candidate,'south-index.json'));
  await assert.rejects(commitPolarGeneration(repo,base,candidate,base,log,env), /Invalid polar index/);
  await writeFile(log,'Using the previous copy: provider timeout\n');
  await assert.rejects(commitPolarGeneration(repo,base,candidate,base,log,env), /stale source/);
  assert.equal(git('rev-parse','HEAD'),base);
  assert.equal(git('status','--porcelain'),'');
});

test('a stale candidate cannot overwrite a newer publication in an ordinary push', async t => {
  const {repo,candidate,log,base,git,env}=await fixture(t);
  const remote=join(repo,'..','remote.git');
  execFileSync('git',['init','--bare','-q',remote],{env,stdio:'ignore'});
  git('push',remote,base+':refs/heads/polar-data');
  const older=await commitPolarGeneration(repo,base,candidate,base,log,env);
  await writeFile(join(candidate,'north-relief.png'),'newer north');
  await evidence(candidate);
  const newer=await commitPolarGeneration(repo,base,candidate,base,log,env);
  git('push',remote,newer.commit+':refs/heads/polar-data');
  assert.throws(() => git('push',remote,older.commit+':refs/heads/polar-data'), /non-fast-forward/);
  assert.equal(git('ls-remote',remote,'refs/heads/polar-data').split('\t')[0],newer.commit);
});

test('a clean log cannot substitute for matching source evidence', async t => {
  const {repo,candidate,base,log,git,env}=await fixture(t);
  await writeFile(join(candidate,'north-features.json'), 'different generation');
  await assert.rejects(commitPolarGeneration(repo,base,candidate,base,log,env), /evidence does not match/);
  await rm(join(candidate,'..','polar-osm.json'));
  await assert.rejects(commitPolarGeneration(repo,base,candidate,base,log,env), {code:'ENOENT'});
  assert.equal(git('rev-parse','HEAD'),base);
});

test('publication independently rejects an older cap even with matching candidate hashes and a clean log', async t => {
  const {repo,candidate,log,base,env,git} = await fixture(t);
  assert.equal(publishedPolarOsm(repo,base),null);
  const first = await commitPolarGeneration(repo,base,candidate,base,log,env);
  const file = join(candidate,'..','polar-osm.json');
  const receipt = JSON.parse(await readFile(file,'utf8'));
  const previous = publishedPolarOsm(repo,first.commit);
  assert.equal(previous.dates.size,10);
  assert.equal(previous.oldestOsmBase,first.osm.oldestOsmBase);
  receipt.inputs.reverse().find(item => item.cap==='south' && item.west===null).timestamp_osm_base =
    new Date(Date.now()-7*86400000).toISOString();
  Object.assign(receipt,summarizePolarOsm(receipt.inputs,28));
  await writeFile(file,JSON.stringify(receipt));
  await assert.rejects(commitPolarGeneration(repo,first.commit,candidate,base,log,env), /precedes published/);
  assert.equal(git('rev-parse','HEAD'),base);
});

test('expired publication dates remain readable and malformed evidence fails closed', async t => {
  const {repo,base,git,candidate} = await fixture(t);
  const receipt = JSON.parse(await readFile(join(candidate,'..','polar-osm.json'),'utf8'));
  const inputs = receipt.inputs.map(item => ({...item,timestamp_osm_base:'2020-01-01T00:00:00Z'}));
  const commit = data => git('commit-tree',base+'^{tree}','-p',base,'-m','Polar-OSM-Inputs: '+JSON.stringify(data));
  const baseline = publishedPolarOsm(repo,commit(inputs));
  assert.equal(baseline.oldestOsmBase,'2020-01-01T00:00:00.000Z');
  assert.throws(() => publishedPolarOsm(repo,commit(inputs.slice(1))),/Incomplete/);
  assert.throws(() => publishedPolarOsm(repo,commit([...inputs.slice(1),inputs[1]])),/duplicate/);
});
