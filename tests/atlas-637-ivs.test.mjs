import test from 'node:test';
import assert from 'node:assert/strict';
import {atlasUnits, atlasKey, decodeKey, atlasSections, atlasSpan} from '../scripts/atlas-637-ivs/clusters.mjs';
import {compare, unpack} from '../scripts/atlas-637-ivs/coverage.mjs';

const han = '\u{31350}', selector = '\u{E0100}';
test('IVS keys round trip every selector without aliasing nominal glyphs or PUA', () => {
    const ids = new Set();
    for (const base of [han, '注']) {
        for (let i = 0; i < 256; i++) {
            const vs = String.fromCodePoint(i < 16 ? 0xfe00 + i : 0xe0100 + i - 16);
            const unit = base + vs;
            const key = atlasKey(unit);
            assert.ok(key > 0x10ffff);
            assert.equal(atlasSpan(unit), 2);
            assert.equal(decodeKey(key).text, unit);
            assert.deepEqual(atlasUnits(unit + vs), [unit, vs]);
            ids.add(key);
        }
        assert.equal(atlasKey(base), base.codePointAt(0));
    }
    assert.equal(ids.size, 512);
    const other = '❤\uFE0F\u1820\u180bA' + selector;
    assert.deepEqual([...atlasUnits(other)], [...other]);
});

test('a split selector takes the base stack without mutating source sections or crossing an image', () => {
    const a = Object.freeze({text: han, fontStack: 'TC'});
    const b = Object.freeze({text: selector + 'X', fontStack: 'SC'});
    assert.deepEqual(atlasSections([a, b]), [
        {text: han + selector, fontStack: 'TC'}, {text: 'X', fontStack: 'SC'}
    ]);
    const image = {image: {name: 'station'}};
    assert.deepEqual(atlasSections([a, image, b]), [a, image, b]);
});

test('coverage distinguishes an explicit default, an alternate and a miss', () => {
    // U+4E00 and U+4E01 with FE00. First delta from -1 = 0x4e01.
    const bytes = Uint8Array.of(73, 86, 83, 49, ...new Uint8Array(32), 0, 0, 0, 2,
        0x83, 0xb8, 0x02, 0x02);
    const sha = '00'.repeat(32);
    const data = unpack(bytes.buffer, sha);
    const def = atlasKey('\u4e00\ufe00'), alt = atlasKey('\u4e01\ufe00');
    assert.equal(data.lookup(def), 'default');
    assert.equal(data.lookup(alt), 'alternate');
    assert.equal(data.lookup(atlasKey('\u4e01\ufe01')), null);
    compare(data, new Map([[def, null], [alt, 7]]));
    assert.throws(() => compare(data, new Map([[def, 7], [alt, null]])));
    assert.throws(() => unpack(bytes.buffer, 'ff'.repeat(32)));
    assert.throws(() => unpack(bytes.slice(0, -1).buffer, sha));
    assert.throws(() => unpack(Uint8Array.of(...bytes, 0).buffer, sha));
});

test('every packaged region has complete disjoint cmap-14 coverage and verified font bytes',async()=>{
    const {readFile} = await import('node:fs/promises');
    const {inspect,verify} = await import('../scripts/atlas-637-ivs/coverage.mjs');
    const {installHanVariants} = await import('../scripts/atlas-637-ivs/production.mjs');
    const root = new URL('../styles/app.mjs',import.meta.url);
    const checked = new Map();
    for(const [script,region] of Object.entries({'zh-Hans':'SC','zh-Hant':'TC',ja:'JP',ko:'KR','zh-MO':'MO'})){
        const map={style:{glyphManager:{}},on(){},off(){}};
        const owner=installHanVariants(map,script,root);
        const seen=new Set();
        for(const {d,coverage,status} of owner.faces){
            assert.equal(status,'cold');
            if(!checked.has(d.file)){
                const bytes=await readFile(new URL(d.url));
                const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
                await verify(buffer,d.sha256);
                checked.set(d.file,inspect(buffer));
            }
            const pairs=checked.get(d.file);
            compare(coverage,pairs);
            for(const key of pairs.keys()){
                assert.ok(!seen.has(key));
                seen.add(key);
            }
            if(pairs.has(atlasKey('慈\ufe00')))assert.equal(d.file,region+'.otf');
        }
        assert.equal(seen.size,17828);
        assert.ok(seen.has(atlasKey('慈\ufe00')));
        assert.ok(seen.has(atlasKey('注\u{e0102}')));
        assert.ok(seen.has(atlasKey(han+selector)));
        assert.ok(!seen.has(atlasKey('注\u{e01ef}')));
        owner.dispose();
        assert.equal(map.style.glyphManager.atlasSelect,undefined);
    }
    assert.equal(checked.size,21);
});

test('verified Atlas.12 upgrades to the same renderer as npm and rejects changed inputs',async()=>{
    const {readFile}=await import('node:fs/promises');
    const {restoreAtlas12}=await import('./fixtures/maplibre-historical.mjs');
    const {backportMapLibre524}=await import('../styles/map-controls.mjs');
    const upstream=await readFile(new URL('../node_modules/maplibre-gl/dist/maplibre-gl.js',import.meta.url));
    const current=await backportMapLibre524(upstream,crypto.subtle);
    const prior=restoreAtlas12(current);
    assert.deepEqual(await backportMapLibre524(prior,crypto.subtle),current);
    prior[0]^=1;
    await assert.rejects(backportMapLibre524(prior,crypto.subtle),/Unexpected MapLibre input/);
    await assert.rejects(backportMapLibre524(current,crypto.subtle),/Unexpected MapLibre input/);
});
