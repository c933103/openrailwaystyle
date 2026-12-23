import {verify,unpack,inspect,compare} from './coverage.mjs';
import {decodeKey} from './clusters.mjs';
let serial=0;
// Attach directly after creating the map. The current style owns this
// installation. For a language/style replacement call install again.
export function install(map, descriptors, {route=()=>true, onEvent=()=>{}, timeout=15000}={}) {
    const style=map.style, gm=style.glyphManager;
    if(gm.atlasSelect)throw Error('already installed');
    let closed=false, scheduled=false;
    const controller=new AbortController();
    const alive=()=>!closed && map.style===style;
    const faces=descriptors.map(d=>({d,coverage:unpack(d.indexData,d.sha256),
        family:'AtlasIVS'+(++serial),status:'cold',byStack:new Map()}));
    const select=(stack,key)=>faces.find(f=>f.status!=='failed' && route(stack,f.d) && f.coverage.lookup(key));
    function stale(tile) {
        return tile.atlasMissing?.some(([stack,key])=>select(stack,key)?.status==='ready');
    }
    // Coalesce changes, including the race between font arrival and tile
    // installation. Re-read live ownership. Never store a feature or apply
    // a saved tile reply. Reparse only the current worker tile.
    function schedule() {
        if(!alive()||scheduled)return;
        scheduled=true;
        requestAnimationFrame(()=>{
            scheduled=false;
            if(!alive())return;
            for(const [source,tm] of Object.entries(style.tileManagers)){
                if(!['vector','geojson'].includes(tm.getSource().type))continue;
                tm._outOfViewCache.filter(t=>!stale(t));
                if(tm._paused)continue;
                for(const id of tm._inViewTiles.getAllIds()){
                    const tile=tm.getTileByID(id);
                    if(tile?.state!=='loaded'||tile.aborted||!stale(tile))continue;
                    onEvent({event:'reparse',source,id,uid:tile.uid});
                    tm._reloadTile(id,'reloading');
                }
            }
        });
    }
    async function start(f) {
        f.status='loading';
        const {d}=f;
        onEvent({event:'request',face:d.file});
        try {
            const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(timeout)]);
            const res=await fetch(d.url,{signal,mode:'same-origin',redirect:'error'});
            if(!res.ok)throw Error('HTTP '+res.status);
            const bytes=await res.arrayBuffer();
            await verify(bytes,d.sha256);
            // No second fetch. Catch stale/inconsistent generated metadata.
            compare(f.coverage,inspect(bytes));
            const loaded=await new FontFace(f.family,bytes).load();
            if(!alive())return;
            signal.throwIfAborted();
            document.fonts.add(loaded);
            f.font=loaded; f.status='ready';
            onEvent({event:'ready',face:d.file});
            schedule();
        } catch(err) {
            if(!alive())return;
            f.status='failed';
            onEvent({event:'failed',face:d.file,error:String(err)});
            for(const [stack,key] of f.demand?.values()||[]) request(stack,key);
            schedule();
        } finally { f.demand=null; }
    }
    function request(stack,key){
        const f=select(stack,key);
        if(f && f.status!=='ready'){
            (f.demand??=new Map()).set(JSON.stringify([stack,key]),[stack,key]);
            if(f.status==='cold')void start(f);
        }
        return f;
    }
    gm.atlasSelect=(stack,key)=>{
        if(!alive())return;
        const f=request(stack,key);
        if(f?.status!=='ready')return;
        let cache=f.byStack.get(stack);
        if(!cache) f.byStack.set(stack,cache={entry:{},glyphs:new Map()});
        if(!cache.glyphs.has(key)){
            const {base,text}=decodeKey(key);
            const glyph=gm._drawGlyph(cache.entry,f.family,base,text);
            glyph.id=key;
            cache.glyphs.set(key,glyph);
            onEvent({event:'draw',face:f.d.file,stack,key,text,kind:f.coverage.lookup(key),advance:glyph.metrics.advance});
        }
        return cache.glyphs.get(key);
    };
    function after(e){if(e.tile?.atlasMissing && stale(e.tile))schedule();}
    function checkStyle(){if(!alive())dispose();else if(faces.some(f=>f.status==='ready'))schedule();}
    function dispose(){
        if(closed)return;
        closed=true;controller.abort();
        map.off('sourcedata',after);map.off('styledata',checkStyle);map.off('remove',dispose);
        delete gm.atlasSelect;
        for(const f of faces){if(f.font) document.fonts.delete(f.font);f.byStack.clear();}
    }
    map.on('sourcedata',after);map.on('styledata',checkStyle);map.on('remove',dispose);
    return {dispose,faces};
}
export async function descriptor(meta, root) {
    const r=await fetch(new URL(meta.index,root),{mode:'same-origin',redirect:'error'});
    if(!r.ok) throw Error('index HTTP '+r.status);
    const indexData=await r.arrayBuffer();
    await verify(indexData,meta.indexSHA);
    unpack(indexData,meta.sha256);
    return {...meta,indexData,url:new URL(meta.file,root).href};
}
