import assert from 'node:assert/strict';
import fs from 'node:fs';
import {unpack,inspect,compare,verify} from './coverage.mjs';
import {atlasKey,atlasSpan,atlasUnits,atlasSections,decodeKey} from './clusters.mjs';
const read=f=>new Uint8Array(fs.readFileSync('generated/'+f)).buffer;
const compiled=JSON.parse(fs.readFileSync('generated/manifest.json'));
const audit={};
for(const [name,d] of Object.entries(compiled)){
    const font=read(d.file),index=read(d.index);
    await verify(font,d.sha256);await verify(index,d.indexSHA);
    const c=unpack(index,d.sha256), direct=inspect(font);
    compare(c,direct);
    let defaults=0,nonHan=0;
    for(const [id,gid] of direct){
        const {text}=decodeKey(id);
        if(atlasUnits(text).length!==1)nonHan++;
        assert.equal(atlasKey(text),id);
        assert.equal(atlasSpan(text),2);
        if(gid===null) defaults++;
    }
    assert.equal(c.lookup(atlasKey('\u6ce8\u{e01ef}')),null);
    assert.throws(()=>unpack(index.slice(0,-1),d.sha256));
    assert.throws(()=>unpack(index,'0'.repeat(64)));
    const tampered=index.slice(0);new Uint8Array(tampered)[0]^=1;
    await assert.rejects(verify(tampered,d.indexSHA));
    assert.throws(()=>inspect(font.slice(0,45)));
    audit[name]={compared:c.count,defaults,nonHan,indexBytes:index.byteLength,decodedBytes:c.rows.byteLength,
        fontBytes:font.byteLength,gzipBytes:d.gzip};
}
assert.equal(audit.explicit.defaults,1);
const x='\u{31350}',v='\u{e0100}',z='\u6ce8',b='\uFE00';
assert.deepEqual(atlasUnits(x+v+z+b+'a'+v),[x+v,z+b,'a',v]);
assert.deepEqual(atlasUnits('❤\ufe0f\u1820\u180b'),['❤','\ufe0f','\u1820','\u180b']);
assert.deepEqual(atlasUnits(x+v+v),[x+v,v]);
assert.deepEqual(atlasSections([{text:x,fontStack:'A'},{text:v+'b',fontStack:'B'}]),[{text:x+v,fontStack:'A'},{text:'b',fontStack:'B'}]);
assert.equal(atlasSections([{text:x},{image:{}},{text:v}]).length,3);
assert.equal(new Set([x,x+v,x+b,x+'\u{e01ef}',z+v,'\u{10ffff}'].map(atlasKey)).size,6);
console.log(JSON.stringify(audit,null,2));
