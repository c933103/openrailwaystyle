import faces from './faces.json' with {type:'json'};
import {install} from './runtime.mjs';

// Keep the small coverage tables in the label bundle. No async tile
// dependency, CSS family change, or request until an exact pair hits.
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
