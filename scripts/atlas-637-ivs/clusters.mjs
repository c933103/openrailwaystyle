// Shared between MapLibre worker and host via the guarded build in build.mjs.
// No private characters or rewritten feature names. Numbers above Unicode are
// internal glyph keys, never character codes or arguments to the PBF loader.
export function atlasUnits(text) {
    if (!/[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u.test(text)) return text;
    const out = [];
    for (const ch of text) {
        const prev = out.at(-1);
        if (/^[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]$/u.test(ch) &&
            prev && /^[\p{Unified_Ideograph}\u3006\u3007\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2FA1F}\u{30000}-\u{3347F}]$/u.test(prev))
            out[out.length - 1] += ch;
        else out.push(ch);
    }
    return out;
}
export function atlasKey(unit) {
    const base = unit.codePointAt(0), vs = unit.codePointAt(base > 65535 ? 2 : 1);
    return vs === undefined ? base : 0x110000 + 256 * base + (vs < 65536 ? vs - 0xfe00 : vs - 0xe0100 + 16);
}
export function atlasSpan(unit) {
    return unit.length > (unit.codePointAt(0) > 65535 ? 2 : 1) ? 2 : 1;
}
// When a format expression splits a pair, the base owns its glyph. Move
// only the dependency boundary. The tagged string still has scalar offsets.
export function atlasSections(sections) {
    if (sections.length < 2 || !sections.some(s => /^[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u.test(s.text))) return sections;
    const out = [];
    let last;
    for (const section of sections) {
        if (section.image) { last = null; out.push(section); continue; }
        const copy = {text: section.text, fontStack: section.fontStack};
        if (last && copy.text) {
            const tail = [...last.text].at(-1), first = String.fromCodePoint(copy.text.codePointAt(0));
            if (atlasUnits(tail + first).length === 1) {
                last.text += first;
                copy.text = copy.text.slice(first.length);
            }
        }
        if (copy.text) { last = copy; out.push(copy); }
    }
    return out;
}
export function decodeKey(key) {
    const value = key - 0x110000, base = Math.floor(value / 256), ord = value % 256;
    return {base, text: String.fromCodePoint(base, ord < 16 ? 0xfe00 + ord : 0xe0100 + ord - 16)};
}
