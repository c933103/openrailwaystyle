import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
const page=await readFile(new URL('../styles/index.html',import.meta.url),'utf8');
for (const scope of ['/','/maps/']) {
  const base='https://atlas.invalid'+scope;
  const version='test--g'+'a'.repeat(64);
  const url=base+'app.mjs?v='+version;
  function setup(t) {
    const {window}=new JSDOM(page,{url:base,runScripts:'outside-only'});
    t.after(()=>window.close());
    const doc=window.document;
    const tag=doc.createElement('script');
    tag.type='application/json'; tag.id='atlas-shell-manifest';
    tag.textContent=JSON.stringify({version,files:{'app.mjs':'ab'.repeat(32),'style.json':'fe'.repeat(32)}});
    doc.head.append(tag);
    const entry=doc.querySelector('script[type="module"]');
    entry.src=url;
    const status=doc.getElementById('map-status');
    const script=doc.getElementById('startup-load-status');
    window.eval(script.textContent);
    return {window,entry,status,script};
  }
  test('failed entry offers one explicit bounded refresh of the exact module '+scope,async t=>{
    const {entry,window,status}=setup(t);
    const calls=[];let fail;
    window.fetch=(target,options)=>{calls.push({url:target.href,...options});return new Promise((_,reject)=>{fail=reject});};
    entry.dispatchEvent(new window.Event('error'));
    window.dispatchEvent(new window.Event('DOMContentLoaded'));
    assert.equal(calls.length,0);
    assert.equal(status.querySelectorAll('button').length,1);
    assert.equal(status.parentElement.dataset.startupRetry,'true');
    assert.doesNotMatch(status.textContent,/reload/i);
    const button=status.querySelector('button');
    button.click();button.click();
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,url);
    assert.equal(calls[0].cache,'reload');
    assert.equal(calls[0].integrity,'sha256-'+Buffer.from('ab'.repeat(32),'hex').toString('base64'));
    assert.equal(calls[0].signal.aborted,false);
    assert.equal(button.disabled,true);
    fail(new TypeError('Not available'));
    await new Promise(r=>setImmediate(r));
    assert.equal(button.disabled,false);
    assert.match(button.textContent,/Try again/);
  });
  test('refresh excludes other generations, origins, and nonmodules '+scope,t=>{
    const {script,status}=setup(t);
    for(const input of ['https://other.invalid/app.mjs?v='+version,base+'app.mjs?v=old',base+'style.json?v='+version,base+'missing.mjs?v='+version,url+'#other',url+'&extra=1'])script.offerRetry(input);
    assert.equal(status.querySelector('button'),null);
    assert.equal(status.parentElement.dataset.startupRetry,undefined);
    script.offerRetry(url);
    assert.ok(status.querySelector('button'));
  });
}
