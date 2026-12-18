// Execute pinned repository checks in a scratch copy. Only the fixture input
// and Chromium executable change. Preserve every upstream assertion.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,symlinkSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {root} from './server.mjs';
import assert from 'node:assert/strict';
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=f=>readFileSync(f,'utf8');
const scratch=mkdtempSync(tmpdir()+'/atlas-ivs-');
const diagnostic=process.env.ATLAS_PROGRESSIVE?read(process.env.ATLAS_PROGRESSIVE):
  execFileSync('git',['-C',root,'show','88e76b484ac15cc5ca3fcee929d2f8d202917ab9:scripts/check-maplibre-progressive-tile-browser.mjs'],{encoding:'utf8'});
assert.equal(sha(diagnostic),'59e76cf8f3e8501ef92f020fb2c31ec1f80ddc753066199b05ace6278d66da63');
const candidate=resolve('generated/candidate.js');
assert.equal(sha(read(candidate)),JSON.parse(read('evidence/build.json')).candidate);
const executables={...process.env,CHROMIUM_EXECUTABLE:process.env.ATLAS_CHROMIUM};
function run(name,src,edits){
    for (const [before,after] of edits){
        assert.equal(src.split(before).length,2,before);
        src=src.replace(before,()=>after);
    }
    const path=scratch+'/scripts/'+name+'.mjs';
    writeFileSync(path,src);
    const result=execFileSync(process.execPath,[path],{cwd:scratch,env:executables,encoding:'utf8',timeout:120000});
    writeFileSync('evidence/'+name+'.log',result);
    console.log(name,result.trim().split('\n').at(-1).slice(0,230));
}
try{
    mkdirSync(scratch+'/scripts');
    for(const name of ['styles','tests','node_modules'])symlinkSync(root+'/'+name,scratch+'/'+name,'dir');
    for(const name of ['browser','packaged-maplibre-fixture','serve','browser-renderer-fixture','orm-vector-fixture'])
        symlinkSync(root+'/scripts/'+name+'.mjs',scratch+'/scripts/'+name+'.mjs');
    run('ownership',read(root+'/scripts/check-maplibre-geojson-readback-browser.mjs'),[
        ['const bytes = negative ? restoreOwnershipOnly(installed) : installed;', 'const bytes=await readFile('+JSON.stringify(candidate)+');']]);
    run('progressive',diagnostic,[
        ["new URL('../styles/'+asset.script,import.meta.url)",JSON.stringify(candidate)],
        ['launchBrowser({engine,','launchBrowser({engine,executablePath:process.env.ATLAS_CHROMIUM,'],
        ['asset:asset.script','asset:"candidate.js"']]);
    run('mongolian',read(root+'/scripts/check-webgl-mongolian-lines-browser.mjs'),[
        ["const preview=createPreviewServer", "const testBundle=await readFile("+JSON.stringify(candidate)+");const preview=createPreviewServer"],
        ["preview.emit('request',req,res);","if(path.endsWith('maplibre-gl-5.24.0-atlas.13.js'))return res.writeHead(200,{'content-type':'text/javascript'}).end(testBundle);preview.emit('request',req,res);"]]);
}finally{rmSync(scratch,{force:true,recursive:true});}
