import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash,webcrypto} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {build} from 'esbuild';
import {MAPLIBRE_BACKPORT,MAPLIBRE_MONGOLIAN_EDITS,MAPLIBRE_SYMBOL_FADE_RELEASE_EDITS,MAPLIBRE_GLOBE_ANGLE_EDIT,backportMapLibre524} from '../styles/map-controls.mjs';
import {verifyMapLibreBackportSource} from '../scripts/maplibre-backport.mjs';
import {buildAtlas3Text} from './fixtures/atlas3-maplibre.mjs';
import {buildAtlas5Text} from './fixtures/atlas5-maplibre.mjs';
import {restoreAtlas7,restoreAtlas10,restoreOwnershipOnly} from './fixtures/maplibre-historical.mjs';

const root = new URL('../node_modules/maplibre-gl/', import.meta.url);
const original = await readFile(new URL('dist/maplibre-gl.js', root));
const patched = Buffer.from(await backportMapLibre524(original, webcrypto.subtle));
// Independently pinned atlas.4 byte offsets and exact before/after hashes.
// Never derive this scope from the production patch table at test time.
const atlas6VectorAllowlist = JSON.parse(await readFile(new URL('./fixtures/maplibre-atlas6-vector-allowlist.json', import.meta.url), 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const [angleBefore,angleAfter]=MAPLIBRE_GLOBE_ANGLE_EDIT;
const atlas7=restoreAtlas7(patched);
assert.equal(digest(atlas7),MAPLIBRE_BACKPORT.atlas7Sha256);
let atlas6Text=atlas7.toString('utf8');
for(const [before,after] of MAPLIBRE_SYMBOL_FADE_RELEASE_EDITS){
  assert.equal(atlas6Text.split(after).length,2);
  atlas6Text=atlas6Text.replace(after,()=>before);
}
const atlas6=Buffer.from(atlas6Text);
assert.equal(digest(atlas6),'8ec05e0482b754be105a5fecc95c95db56c0d9db77f1c72ad56ae351f3bc7d70');

const fixtures = [
  ['<span onclick="void 0" onfocus="void 0" onblur="void 0" title="Safe">Credit</span>', '<span title="Safe">Credit</span>'],
  ['<a href="javascript:void 0" onclick="void 0">Credit</a>', '<a>Credit</a>'],
  ['<span><a onclick="void 0" onfocus="void 0" href="https://example.org/">© Data</a></span>', '<span><a href="https://example.org/">© Data</a></span>'],
  ['<a href="https://example.org/" target="_blank" rel="noopener">© Data</a>', '<a href="https://example.org/" target="_blank" rel="noopener">© Data</a>'],
];

// No WebGL, provider or active payload. Event-handler bodies are inert and
// JSDOM never executes markup scripts (outside-only). Inspect DOM attributes.
function distributionSanitizer(bytes) {
  const dom = new JSDOM('', {runScripts:'outside-only'});
  dom.window.URL.createObjectURL=()=>'blob:unused-worker';
  dom.window.TextDecoder=TextDecoder; dom.window.TextEncoder=TextEncoder;
  dom.window.eval(Buffer.from(bytes).toString('utf8'));
  const sanitize = input => {
    const control = new dom.window.maplibregl.AttributionControl({customAttribution:input});
    control._map={style:{tileManagers:{}}};
    control._container=dom.window.document.createElement('div');
    control._innerContainer=dom.window.document.createElement('div');
    control._updateCompact=()=>{};
    control._updateAttributions();
    return control._innerContainer.innerHTML;
  };
  return {sanitize,close:()=>dom.window.close()};
}

test('MapLibre backport has only the reviewed attribution, GeoJSON, Mongolian and vector ownership byte changes, with no stale source map',async()=>{
  assert.equal(digest(original), MAPLIBRE_BACKPORT.upstreamSha256);
  assert.equal(digest(patched), MAPLIBRE_BACKPORT.sha256);
  let expected=original.toString('utf8').replace(
    'of e.attributes)d.isPossiblyDangerous', 'of Array.from(e.attributes))d.isPossiblyDangerous'
  ).replace('//# sourceMappingURL=maplibre-gl.js.map\n','');
  const workerMethod=text=>{
    const matches=[...text.matchAll(/_parseWorkerTile\(t,i,s\)\{return e\._\(this,void 0,void 0,\(function\*\(\)\{[\s\S]*?return r\}\)\)\}/g)].filter(match=>match[0].includes('encoding:"mvt"'));
    assert.equal(matches.length,1);return matches[0][0];
  };
  const fixedMethod=workerMethod(restoreOwnershipOnly(patched).toString('utf8'));
  assert.notEqual(workerMethod(expected),fixedMethod);
  expected=expected.replace(workerMethod(expected),fixedMethod);
  for(const [editOriginal,editReplacement] of MAPLIBRE_MONGOLIAN_EDITS)expected=expected.replace(editOriginal,editReplacement);
  const atlas4 = Buffer.from(expected,'utf8');
  assert.equal(digest(atlas4), MAPLIBRE_BACKPORT.atlas4Sha256,
    'the original attribution, GeoJSON and Mongolian scope is unchanged');
  const chunks=[];
  let oldCursor=0, newCursor=0;
  assert.equal(atlas6VectorAllowlist.length,11);
  for(const [offset,oldLength,beforeHash,newLength,afterHash] of atlas6VectorAllowlist){
    assert.ok(offset>=oldCursor && oldLength>0 && newLength>0);
    const prefix=atlas4.subarray(oldCursor,offset);
    newCursor+=prefix.length;
    const before=atlas4.subarray(offset,offset+oldLength);
    const after=atlas6.subarray(newCursor,newCursor+newLength);
    assert.equal(digest(before),beforeHash,`old reviewed vector region at ${offset}`);
    assert.equal(digest(after),afterHash,`new reviewed vector region at ${offset}`);
    chunks.push(prefix,after);
    oldCursor=offset+oldLength;
    newCursor+=newLength;
  }
  chunks.push(atlas4.subarray(oldCursor));
  assert.ok(atlas6.equals(Buffer.concat(chunks)),'bytes outside the reviewed vector edits must match atlas.4');
  assert.match(expected,/MapLibre/);
  assert.ok(!patched.includes('sourceMappingURL='));
  const source=await verifyMapLibreBackportSource(fileURLToPath(root));
  const compiled=await build({stdin:{contents:source,loader:'ts',resolveDir:fileURLToPath(new URL('src/util/',root))},
    bundle:true,write:false,format:'iife',globalName:'sourceDOM',platform:'browser'});
  const dom=new JSDOM('',{runScripts:'outside-only'});
  try {
    dom.window.eval(compiled.outputFiles[0].text);
    for(const [input,expected] of fixtures)assert.equal(dom.window.sourceDOM.DOM.sanitize(input),expected);
  } finally {dom.window.close();}
});

test('the exact prior atlas.3 cache is upgraded to the same current distribution',async()=>{
  // atlas.3 = upstream + the attribution and worker repairs + the
  // atlas.3 Mongolian span and hooks (see fixtures/atlas3-maplibre.mjs).
  const previous=Buffer.from(buildAtlas3Text(original.toString('utf8'),restoreOwnershipOnly(patched).toString('utf8')));
  assert.equal(digest(previous),MAPLIBRE_BACKPORT.previousSha256);
  assert.deepEqual(Buffer.from(await backportMapLibre524(previous,webcrypto.subtle)),Buffer.from(patched));
  await assert.rejects(backportMapLibre524(Buffer.concat([previous,Buffer.from(' ')]),webcrypto.subtle),/Unexpected MapLibre input/);
});

test('verified atlas.5 cache is upgraded byte-for-byte before execution',async()=>{
  const previous=Buffer.from(buildAtlas5Text(atlas6Text));
  assert.equal(digest(previous),MAPLIBRE_BACKPORT.atlas5Sha256);
  assert.deepEqual(Buffer.from(await backportMapLibre524(previous,webcrypto.subtle)),patched);
  await assert.rejects(backportMapLibre524(Buffer.concat([previous,Buffer.from(' ')]),webcrypto.subtle),/Unexpected MapLibre input/);
});

test('the actual patched distribution removes every unsafe attribute and preserves credits',()=>{
  const fixed=distributionSanitizer(patched),baseline=distributionSanitizer(original);
  try {
    assert.match(baseline.sanitize(fixtures[0][0]),/onfocus=/,'sensitivity control detects the unfixed removal skip');
    for(const [input,expected] of fixtures)assert.equal(fixed.sanitize(input),expected);
  } finally {fixed.close();baseline.close();}
});

test('backport refuses altered, repeated, truncated, already patched or unverifiable input',async()=>{
  for(const bytes of [Buffer.concat([original,Buffer.from(' ')]),original.subarray(0,100),
    Buffer.concat([original,original]),patched])await assert.rejects(backportMapLibre524(bytes,webcrypto.subtle),/Unexpected MapLibre input/);
  await assert.rejects(backportMapLibre524(original,undefined),/integrity verification/);
  // Simulate a broken/changed transformation while preserving the input pin.
  let count=0;
  const badDigest={digest:async(...args)=>++count===1?webcrypto.subtle.digest(...args):new Uint8Array(32).buffer};
  await assert.rejects(backportMapLibre524(original,badDigest),/Unexpected MapLibre output/);
});


test('atlas.7 changes only five reviewed symbol-retirement regions and upgrades verified atlas.6',async()=>{
  const allow=JSON.parse(await readFile(new URL('./fixtures/maplibre-atlas7-symbol-fade-allowlist.json',import.meta.url),'utf8'));
  let a=0,b=0; const chunks=[];
  assert.equal(allow.length,5);
  for(const [off,len,h,plen,ph] of allow){
    const prefix=atlas6.subarray(a,off);
    b+=prefix.length;
    const next=atlas7.subarray(b,b+plen);
    assert.equal(digest(atlas6.subarray(off,off+len)),h);
    assert.equal(digest(next),ph);
    chunks.push(prefix,next);a=off+len;b+=plen;
  }
  chunks.push(atlas6.subarray(a));
  assert.deepEqual(Buffer.concat(chunks),atlas7);
  assert.deepEqual(Buffer.from(await backportMapLibre524(atlas6,webcrypto.subtle)),patched);
  await assert.rejects(backportMapLibre524(Buffer.concat([atlas6,Buffer.from(' ')]),webcrypto.subtle),/Unexpected MapLibre input/);
});

test('retiring a painted symbol generation schedules one replacement frame, not an idle repaint loop',()=>{
  for(const [bytes,fixed] of [[atlas6,false],[patched,true]]){
    const dom=new JSDOM('',{runScripts:'outside-only'});
    dom.window.URL.createObjectURL=()=>'blob:unused-worker';
    dom.window.TextDecoder=TextDecoder;dom.window.TextEncoder=TextEncoder;
    try{
      const text=bytes.toString('utf8');
      dom.window.eval(text);
      const render=dom.window.maplibregl.Map.prototype._render;
      const compile=(name,next)=> {
        const start=text.indexOf(name+'(){');
        assert.ok(start>=0);
        const end=text.indexOf(next+'(',start);
        assert.ok(end>start);
        return dom.window.eval('({'+text.slice(start,end)+'})')[name];
      };
      const managerRelease=compile('releaseSymbolFadeTiles','_updateRetainedTiles');
      const styleRelease=compile('_releaseSymbolFadeTiles','getImages');
      const fixture=(heldBySource)=>{
        const paints=[], events=[];
        let scheduled=0;
        const keep=heldBySource.map((n)=>new Set(Array.from({length:n},(_,i)=>i)));
        const style={
          _updatePlacement:()=>false,hasTransitions:()=>false,
          _releaseSymbolFadeTiles:styleRelease,
          tileManagers:keep.map(ids=>({
            _inViewTiles:{getAllIds:()=>['current',...ids],getTileById:id=>({holdingForSymbolFade:()=>ids.has(id)})},
            _removeTile:id=>{assert.ok(ids.delete(id));},releaseSymbolFadeTiles:managerRelease,
          })),
        };
        const map={style,transform:{setTransitionState(){},setMinElevationForCurrentTile(){}},
          painter:{context:{setDirty(){}},setBaseState(){},render(){paints.push(keep.some(x=>x.size)?'retained':'current');}},
          _renderTaskQueue:{run(){}},isMoving:()=>false,isRotating:()=>false,isZooming:()=>false,
          loaded:()=>true,getAnisotropicFilterPitch:()=>0,fire:e=>events.push(e.type),triggerRepaint:()=>scheduled++,_loaded:true};
        render.call(map,0);
        const first={scheduled,flag:style._atlasSymbolFadeRelease,lastEvent:events.at(-1)};
        if(scheduled)render.call(map,1);
        return {first,paints,scheduled,events};
      };
      for(const held of [[0],[1],[2,1]]){
        const r=fixture(held), retire=held.some(Boolean);
        assert.equal(r.first.scheduled,retire&&fixed?1:0);
        assert.equal(r.scheduled,retire&&fixed?1:0,'no additional redraw once the retired sources drain');
        if(retire&&fixed){
          assert.equal(r.first.flag,true);
          assert.deepEqual(r.paints,['retained','current']);
          assert.equal(r.events.at(-1),'idle');
        }else if(retire){
          assert.deepEqual(r.paints,['retained'],'the old shipped build leaves the retired frame visible');
          assert.equal(r.first.lastEvent,'idle');
        }else assert.deepEqual(r.paints,['current']);
      }
    }finally{dom.window.close();}
  }
});

test('globe inverse angle keeps finite valid directions, including rounded parallel poles',async()=>{
  const extract=bytes=>{
    const m=bytes.toString('utf8').match(/function\(t,e,n,r\)\{const i=Math\.sqrt\(t\*t\+e\*e\),s=Math\.sqrt\(n\*n\+r\*r\);t\/=i,e\/=i,n\/=s,r\/=s;const o=Math\.acos\(.{1,52}?\);return -e\*n\+t\*r>0\?o:-o\}/g);
    assert.equal(m?.length,1);
    return Function('return ('+m[0]+')')();
  };
  const old=extract(atlas7),next=extract(patched);
  assert.ok(Number.isNaN(old(1,5,1,5)));
  assert.ok(Number.isNaN(old(1,5,-1,-5)));
  assert.equal(Math.abs(next(1,5,1,5)),0);
  assert.equal(Math.abs(next(1,5,-1,-5)),Math.PI);
  for(const z of [[1,0,0,1],[1,0,0,-1],[2,3,5,7],[3,4,-4,3],[3,4,4,-3],[1,5,1.0001,5]])
    assert.equal(next(...z),old(...z));
  assert.ok(Number.isNaN(next(0,0,1,5)));
  assert.deepEqual(Buffer.from(await backportMapLibre524(atlas7,webcrypto.subtle)),patched);
});

test('upgrades the exact atlas.10 bytes; rejects a modified prior renderer',async()=>{
  const prior=restoreAtlas10(patched);
  assert.equal(digest(prior),MAPLIBRE_BACKPORT.atlas10Sha256);
  assert.deepEqual(Buffer.from(await backportMapLibre524(prior,webcrypto.subtle)),patched);
  await assert.rejects(backportMapLibre524(Buffer.concat([prior,Buffer.from(' ')]),webcrypto.subtle),/Unexpected MapLibre input/);
});

test('bundled UTF-8 writer preserves every supplementary scalar and replacement behavior',()=>{
  const writer=bytes=>{
    // The function's single edit point bounds this extraction to the PBF writer,
    // inside the actual built package, not a reimplementation of the algorithm.
    const s=bytes.toString('utf8'), hit=s.indexOf('i-55296');
    assert.ok(hit>=0);
    const open=s.lastIndexOf('=function(',hit)+1, close=s.indexOf('return n}',hit);
    assert.ok(open>0 && close>hit);
    const fn=s.slice(open,close+'return n}'.length);
    const write=Function('return ('+fn+')')();
    return str=>{const out=new Uint8Array(str.length*3);return out.slice(0,write(out,str,0));};
  };
  const before=writer(restoreAtlas10(patched)), after=writer(patched), expected=new TextEncoder();
  const first=String.fromCodePoint(0x2a700,0xe0100);
  assert.notDeepEqual(before(first),expected.encode(first));
  for(let start=0x10000;start<0x110000;start+=4096){
    const s=String.fromCodePoint(...Array.from({length:4096},(_,i)=>start+i));
    assert.deepEqual(after(s),expected.encode(s));
  }
  for(const s of ['\uD800','\uDC00','x\uD800y','\uD800\uD800','Á繁ᠮ','\uFFFD']){
    assert.deepEqual(after(s),before(s),'unchanged handling of non-pair inputs');
    if(s!=='\uD800\uD800')assert.deepEqual(after(s),expected.encode(s));
  }
});
