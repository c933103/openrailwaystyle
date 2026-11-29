import {execFileSync} from 'node:child_process';
import {mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, utimes, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';

const restore = fileURLToPath(new URL('../scripts/restore-polar-raw.sh', import.meta.url));
const stamp = 1_700_000_000;
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'polar-raw-')), upstream = join(root,'source'), dest = join(root,'cache');
  const files = join(upstream,'.snapshot-cache');
  await mkdir(files, {recursive:true}); await mkdir(dest);
  const make = async (name, content, mtime=stamp) => {
    const path=join(files,name); await writeFile(path,content); await utimes(path,mtime,mtime);
  };
  const archive = (...paths) => {
    const asset=join(root,'overpass-cache.tar.zst');
    execFileSync('tar',['--zstd','-cf',asset,'-C',upstream,...(paths.length ? paths : ['.snapshot-cache'])]);
    return asset;
  };
  t.after(() => rm(root,{recursive:true,force:true}));
  return {files,dest,make,archive};
}

test('cold archive restore keeps original input TTL and never replaces newer raw responses', async t => {
  const {dest,make,archive} = await fixture(t);
  await make('polar-dem-north.txt','historic NOAA elevation');
  await make('polar-osm-north-abcdef12.json','historic Overpass');
  await make('polar-carto-south-01234567.json','historic Carto');
  await make('polar-blue-marble-v1-north.jpg','not from the published pair');
  await make('region-05.json','not polar');
  const fresh=join(dest,'polar-osm-north-abcdef12.json');
  await writeFile(fresh,'newer Overpass'); await utimes(fresh,stamp+60,stamp+60);
  execFileSync('bash',[restore,archive(),dest]);
  const stored=(await readdir(dest)).sort();
  assert.deepEqual(stored,['polar-carto-south-01234567.json','polar-dem-north.txt','polar-osm-north-abcdef12.json']);
  assert.equal((await stat(join(dest,'polar-dem-north.txt'))).mtimeMs,stamp*1000);
  assert.equal((await stat(fresh)).mtimeMs,(stamp+60)*1000);
  assert.equal(await readFile(fresh,'utf8'),'newer Overpass');
});

test('no polar entries is a cold cache, while duplicate names and links fail closed', async t => {
  const {files,dest,make,archive} = await fixture(t);
  await make('region-05.json','unrelated');
  assert.match(execFileSync('bash',[restore,archive(),dest],{encoding:'utf8'}), /No retained raw polar inputs/);
  assert.deepEqual(await readdir(dest),[]);
  const name='.snapshot-cache/polar-dem-north.txt';
  await make('polar-dem-north.txt','raw');
  assert.throws(() => execFileSync('bash',[restore,archive(name,name),dest],{stdio:'pipe'}), /Duplicate polar source name/);
  await rm(join(files,'polar-dem-north.txt'));
  await symlink('region-05.json',join(files,'polar-dem-north.txt'));
  assert.throws(() => execFileSync('bash',[restore,archive(),dest],{stdio:'pipe'}), /Invalid raw polar member/);
  assert.deepEqual(await readdir(dest),[]);
});
