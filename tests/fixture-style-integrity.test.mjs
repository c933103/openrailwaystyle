import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {bindEntryIntegrity} from '../scripts/bind-shell-generation.mjs';
import {styleFixture,installStyleFixture} from '../scripts/checks/style-fixture.mjs';
const hash=body=>createHash('sha256').update(body).digest('hex');
const sri=hex=>'sha256-'+Buffer.from(hex,'hex').toString('base64');
const files={'world.style.json':hash('original'),'vendor/a.js':hash('a')};
const manifest={version:'release',files};
const shell=bindEntryIntegrity('<head><script id="startup-style" data-style-url="world.style.json?v=release"></script>'+
  '<script type="application/json" id="atlas-shell-manifest">'+JSON.stringify(manifest)+'</script></head>',manifest);

test('synthetic style binds the exact response to both startup paths, not unrelated shell files',()=>{
  const style={name:'fixture 車站',sources:{}};
  const {html,body}=styleFixture(shell,style);
  const digest=hash(body);
  assert.deepEqual(JSON.parse(body),style);
  assert.equal(html,shell.replace(files['world.style.json'],digest)
    .replace(sri(files['world.style.json']),sri(digest)));
  assert.notEqual(hash(body+' '),digest);
  assert.equal(styleFixture('<html></html>',style).html,'<html></html>');
});

test('fixtures reject an inconsistent packaged page and cannot route deployed origins',async()=>{
  assert.throws(()=>styleFixture(shell.replace('data-style-integrity','data-missing'),{}),/early style/);
  assert.throws(()=>styleFixture(shell.replace('atlas-shell-manifest','other'),{}),/Missing fixture/);
  await assert.rejects(installStyleFixture({},'https://example.org/atlas/',{}),/loopback/);
});

test('both conditional script hints carry exactly the eventual script digest',async()=>{
  const html=await readFile(new URL('../styles/index.html',import.meta.url),'utf8');
  const page=new JSDOM(html);
  const inputs={};
  for(const element of page.window.document.querySelectorAll('link,script')) {
    const uri=element.getAttribute('src')??element.dataset.styleUrl??element.dataset.href??element.getAttribute('href');
    if(uri&&!uri.includes('://'))inputs[uri.split('?')[0]]=hash(uri);
  }
  page.window.close();
  const doc=new JSDOM(bindEntryIntegrity(html,{files:inputs,version:'test'}),
    {url:'http://127.0.0.1/atlas/',runScripts:'outside-only'});
  try{
    const {document}=doc.window;
    document.documentElement.removeAttribute('data-flat-entry');
    for(const key of ['terrain','renderer']){
      const node=document.getElementById('startup-'+key+'-preload');
      doc.window.eval(node.textContent);
      const link=[...document.querySelectorAll('link')].find(x=>x.getAttribute('href')===node.dataset.href);
      assert.ok(link,key);
      assert.equal(link.integrity,sri(inputs[node.dataset.href.split('?')[0]]),key);
    }
  }finally{doc.window.close();}
});
