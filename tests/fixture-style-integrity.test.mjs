import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {packagedMapLibreAssets} from '../scripts/packaged-maplibre-fixture.mjs';
import {JSDOM} from 'jsdom';
import {bindEntryIntegrity} from '../scripts/bind-shell-generation.mjs';
import {styleFixture,installStyleFixture} from '../scripts/checks/style-fixture.mjs';
import {atlas7ControlPage} from './fixtures/atlas7-control-page.mjs';
import {restoreAtlas7} from './fixtures/maplibre-historical.mjs';
import {MAPLIBRE_BACKPORT} from '../styles/map-controls.mjs';
const local='http://127.0.0.1:4173/atlas/';
const hash=body=>createHash('sha256').update(body).digest('hex');
const sri=hex=>'sha256-'+Buffer.from(hex,'hex').toString('base64');
const files={'world.style.json':hash('original'),'vendor/a.js':hash('a')};
const manifest={version:'release',files};
const shell=bindEntryIntegrity('<head><script id="startup-style" data-style-url="world.style.json?v=release"></script>'+
  '<script type="application/json" id="atlas-shell-manifest">'+JSON.stringify(manifest)+'</script></head>',manifest);

test('synthetic style binds the exact response to both startup paths, not unrelated shell files',()=>{
  const style={name:'fixture 車站',sources:{}};
  const {html,body}=styleFixture(local,shell,style);
  const digest=hash(body);
  assert.deepEqual(JSON.parse(body),style);
  assert.equal(html,shell.replace(files['world.style.json'],digest)
    .replace(sri(files['world.style.json']),sri(digest)));
  assert.notEqual(hash(body+' '),digest);
  assert.equal(styleFixture(local,'<html></html>',style).html,'<html></html>');
});

test('fixtures reject an inconsistent packaged page and cannot route deployed origins',async()=>{
  assert.throws(()=>styleFixture(local,shell.replace('data-style-integrity','data-missing'),{}),/early style/);
  assert.throws(()=>styleFixture(local,shell.replace('atlas-shell-manifest','other'),{}),/Missing fixture/);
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

test('renderer discovery follows the conditional hint and rejects competing declarations',async()=>{
  const html=await readFile(new URL('../styles/index.html',import.meta.url),'utf8');
  const assets=packagedMapLibreAssets(html);
  const doc=new JSDOM(html);
  try{
    assert.equal(assets.script,doc.window.document.getElementById('startup-renderer-preload').dataset.href);
    assert.equal(assets.css,doc.window.document.getElementById('maplibre-css').dataset.href);
    const literal="href:'"+assets.script+"'";
    const prior=html.replace('data-href="'+assets.script+'"',literal);
    assert.deepEqual(packagedMapLibreAssets(prior),assets);
    assert.throws(()=>packagedMapLibreAssets(html+literal),/one MapLibre script/);
    assert.throws(()=>packagedMapLibreAssets(html.replace(assets.script,'missing.js')),/one MapLibre script/);
  }finally{doc.window.close();}
});

test('document generation itself requires an explicit loopback base before any override',()=>{
  for(const base of [undefined,'https://example.org/atlas/','http://example.org/','http://localhost.example.org/']){
    for(const original of [shell,'<html></html>']){
      assert.throws(()=>styleFixture(base,original,{}),/loopback origin/);
    }
  }
  for(const base of [local,'http://localhost:8080/','http://[::1]/']){
    assert.ok(styleFixture(base,shell,{}).html.includes('data-style-integrity'));
  }
});

test('historical globe control pins only the known renderer, including both import URLs and its hint',async()=>{
  const {target,sha256,atlas7Sha256}=MAPLIBRE_BACKPORT;
  const current=await readFile(new URL('../styles/'+target,import.meta.url),'utf8');
  const historical=restoreAtlas7(current);
  const raw=await readFile(new URL('../styles/index.html',import.meta.url),'utf8');
  assert.equal(atlas7ControlPage(local,raw,historical),raw);
  const m={version:'release',files:{...files,[target]:sha256}};
  const page=bindEntryIntegrity('<head><script id="startup-renderer-preload" data-href="'+target+'"></script>'+
    '<script type="application/json" id="atlas-shell-manifest">'+JSON.stringify(m)+'</script></head>',m);
  const old=atlas7ControlPage(local,page,historical);
  assert.equal(old,page.replace(sha256,atlas7Sha256).replaceAll(sri(sha256),sri(atlas7Sha256)));
  assert.equal(old.split(sri(atlas7Sha256)).length,4);
  assert.throws(()=>atlas7ControlPage('https://example.org/',page,historical),/loopback/);
  assert.throws(()=>atlas7ControlPage(local,page,current));
  assert.throws(()=>atlas7ControlPage(local,page.replace(sha256,hash('wrong')),historical));
  assert.throws(()=>atlas7ControlPage(local,page.replace(sri(sha256),sri(hash('other'))),historical));
  assert.throws(()=>atlas7ControlPage(local,page.replace('atlas-shell-manifest','missing'),historical));
});
