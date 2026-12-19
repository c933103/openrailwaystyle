import faces from './faces.json' with {type:'json'};
import {install} from './runtime.mjs';

// Loopback replay only: the CJKFont1 0.111 preview glyph designs are not
// qualified for the public map. Do not import this module in site entry points.
export function installHanVariants(map, script, moduleURL, options) {
    if (!map.style?.glyphManager || map.style.glyphManager.atlasSelect) return;
    const region = ({'zh-Hant':'TC', 'zh-MO':'MO', ja:'JP', ko:'KR'})[script] || 'SC';
    const selected = faces.filter(f => !f.region || f.region === region);
    return install(map, selected.map(({file, sha256, data}) => ({
        file, sha256,
        url:new URL('./fonts/ivs-v1/' + file, moduleURL).href,
        indexData:Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer
    })), options);
}
