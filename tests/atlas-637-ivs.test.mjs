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
