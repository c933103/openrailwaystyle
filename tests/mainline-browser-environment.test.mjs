import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {BROWSER_IMAGE_VERSION,BROWSER_IMAGE,BROWSER_ROOT,verifyBrowserEnvironment} from '../scripts/mainline-browser-environment.mjs';

const config=()=>({lockedVersion:BROWSER_IMAGE_VERSION,installedVersion:BROWSER_IMAGE_VERSION,browserRoot:BROWSER_ROOT,
  executables:{chromium:'/ms-playwright/chromium-1248/chrome-linux64/chrome',webkit:'/ms-playwright/webkit-2370/pw_run.sh'},
  canExecute:async()=>{}});
test('prebuilt image verifies both independently required engines',async()=>{
  const calls=[],c=config();c.canExecute=async f=>calls.push(f);
  const receipt=await verifyBrowserEnvironment(c);
  assert.deepEqual(calls,Object.values(c.executables));
  assert.deepEqual(receipt.browsers,c.executables);
});
test('changed dependency lock or installed version rejects the old image',async()=>{
  for(const key of ['lockedVersion','installedVersion'])
    await assert.rejects(verifyBrowserEnvironment({...config(),[key]:'1.65.0'}),/version must match/);
});
test('missing binary, escaped path and non-image browser roots fail closed',async()=>{
  const c=config();
  for(const executable of [null,'relative','/tmp/browser','/ms-playwright/../chrome','/ms-playwright']){
    await assert.rejects(verifyBrowserEnvironment({...c,executables:{...c.executables,webkit:executable}}));
  }
  await assert.rejects(verifyBrowserEnvironment({...c,browserRoot:'/tmp'}),/root must match/);
  await assert.rejects(verifyBrowserEnvironment({...c,canExecute:async()=>{throw new Error('ENOENT')}}),/ENOENT/);
});
test('independent CI uses digest-pinned matching image without per-job dependency download and still runs all existing checks',async()=>{
  const workflow=await readFile(new URL('../.github/workflows/mainline-tests.yml',import.meta.url),'utf8');
  const lock=JSON.parse(await readFile(new URL('../package-lock.json',import.meta.url),'utf8'));
  assert.equal(lock.packages['node_modules/playwright'].version,BROWSER_IMAGE_VERSION);
  assert.ok(workflow.includes('image: '+BROWSER_IMAGE),'exact prebuilt image is required');
  assert.ok(!workflow.includes('playwright install --with-deps'),'do not spend runtime acceptance deadline on per-job apt download');
  for(const marker of ["node-version: '26'","CI requires patched Node 26.12.1+","timeout-minutes: 20",
    "node --test tests/mainline*.test.mjs","npm run build","node scripts/mainline-browser-environment.mjs",
    "node scripts/check-mainline-reference-browser.mjs","mainline-independent-renderer-diagnostics"])
    assert.ok(workflow.includes(marker),marker);
});
