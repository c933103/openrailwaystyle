import {descriptor,install} from './runtime.mjs';
export async function start({mode,region,type,rows,center,face,meta,layoutRows=rows,delay='',split=false}){
    const events=[],errors=[],calls=[];
    const vector=type==='vector',oracle=mode.startsWith('oracle');
    const base='Atlas CJK '+region,rare='Atlas Rare Han';
    async function add(family,url){
        const face=await new FontFace(family,'url('+url+')').load();
        document.fonts.add(face);
    }
    await Promise.all([add(base,'/'+region+'.woff2'),add(rare,'/313.woff2'),...(oracle?[add('Witness','/oracle.otf')]:[])]);
    const production=face==='production' ? await import('/vendor/tile-labels.js') : null;
    const config=face&&!production?await descriptor(meta[face],location.origin+'/'):null;
    if(config)config.url+=delay;
    const sources={};
    const fc=(rs,src='shared')=>({type:'FeatureCollection',features:rs.filter(r=>r.source===src).map(r=>r.feature)});
    for(const src of ['shared','independent'])sources[src]=vector?
        {type:'vector',tiles:[location.origin+'/'+src+'/{z}/{x}/{y}.pbf'],minzoom:6,maxzoom:6}:
        {type:'geojson',data:fc(rows,src),buffer:0,maxzoom:6};
    const layers=layoutRows.filter(r=>r.key!=='loser').sort((a,b)=>Boolean(a.name)-Boolean(b.name)).map(r=>{
        const stack=[base,rare,'Noto Sans Regular'];
        const witness=['Witness',...stack], one=mode==='oracle-one';
        if(oracle && (r.key==='a'||(!one&&r.key==='b')))stack.unshift('Witness');
        const field=oracle && r.key==='winner'?['case',['==',['get','key'],'winner'],['format','注',{'text-font':['literal',witness]}],['format','普通',{}]]:oracle && r.key==='wrap'?['format','普',{},'注',{'text-font':['literal',witness]},'通',{},'𱍐',one?{}:{'text-font':['literal',witness]},'普通',{}]:split&&r.key==='a'?['format','注',{},'\u{e0102}',{'font-scale':1.2}]:['get','name'];
        return {id:r.key,source:r.source,...(vector?{'source-layer':'fixture'}:{}),
            filter:r.key==='winner'?['in',['get','key'],['literal',['winner','loser']]]:['==',['get','key'],r.key],
            type:r.name?'symbol':'line',...(r.name?{layout:{
                'text-field':field,'text-font':stack,'text-size':r.key==='wrap'?32:42,
                'text-max-width':r.key==='wrap'?2.1:10,'text-line-height':1.25,'text-padding':2,
                'symbol-sort-key':['get','ordinal'],'text-allow-overlap':r.key!=='winner','text-ignore-placement':r.key!=='winner'
            },paint:{'text-color':'#db2727'}}:{paint:{'line-width':6,'line-color':r.key==='rail'?'#0055ff':'#00aa00'}})};
    });
    const style={version:8,sources,layers,glyphs:location.origin+'/glyphs/{fontstack}/{range}.pbf'};
    const map=new maplibregl.Map({container:'map',center,zoom:6,style,attributionControl:false,renderWorldCopies:false,
        localIdeographFontFamily:base,fadeDuration:0,canvasContextAttributes:{preserveDrawingBuffer:true}});
    const gm=map.style.glyphManager, old=gm._drawGlyph;
    gm._drawGlyph=function(entry,stack,cp,unit){
        const result=old.apply(this,arguments);
        let hash=2166136261;
        for(const b of result.bitmap.data)hash=Math.imul(hash^b,16777619);
        calls.push({stack,text:unit||String.fromCodePoint(cp),advance:result.metrics.advance,hash:hash>>>0});
        return result;
    };
    const options={onEvent:event=>events.push(event),timeout:20000};
    const owner=production ? production.installHanVariants(map,region==='SC'?'zh-Hans':'zh-Hant',location.href,options)
        : config?install(map,[config],options):null;
    map.on('error',e=>errors.push(String(e.error)));
    function crop(r){
        const gl=map.getCanvas().getContext('webgl2');
        const w=r.key==='wrap'?170:136,h=r.key==='wrap'?166:72;
        const bytes=new Uint8Array(w*h*4);
        gl.readPixels(350+r.x-w/2,300-r.y-h/2,w,h,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
        let ink=0,hash=2166136261,mask=2166136261,bands=0,prev=false;
        for(let y=0;y<h;y++){
            let row=false;
            for(let x=0;x<w;x++){
                const j=(y*w+x)*4;
                mask=Math.imul(mask^Number(bytes[j+3]>40),16777619);if(bytes[j+3]>40){ink++;row=true;}
                for(let i=j;i<j+4;i++)hash=Math.imul(hash^bytes[i],16777619);
            }
            if(row&&!prev)bands++;
            prev=row;
        }
        return {ink,hash:hash>>>0,mask:mask>>>0,bands};
    }
    function sample(){
        const features=fs=>fs.map(f=>[f.id,f.properties.key,f.properties.name,f.properties.ordinal,f.source,f.sourceLayer||'',f.geometry]).sort((a,b)=>a[0]-b[0]);
        const rendered=features(map.queryRenderedFeatures());
        const raw=features(['shared','independent'].flatMap(src=>map.querySourceFeatures(src,vector?{sourceLayer:'fixture'}:{})));
        const tm=map.style.tileManagers.shared;
        return {rendered,raw,errors,events,calls,crops:Object.fromEntries(layoutRows.filter(r=>r.key!=='loser').map(r=>[r.key,crop(r)])),
            tiles:[...tm._inViewTiles.getAllTiles()].filter(t=>t.hasSymbolBuckets).map(t=>[t.tileID.key,t.uid,t.state,t.atlasMissing?.length||0])};
    }
    async function idle(){
        await new Promise((ok,fail)=>{
            const timer=setTimeout(()=>fail(Error('idle timeout '+JSON.stringify({events,errors}))),12000);
            map.once('idle',()=>{clearTimeout(timer);ok()});map.triggerRepaint();
        });
        return sample();
    }
    window.probe={map,events,errors,calls,sample,idle,owner,change(rs){map.getSource('shared').setData(fc(rs));},
        replace(rs){map.setStyle({...style,sources:{...sources,shared:{...sources.shared,data:fc(rs)}}},{diff:false,localIdeographFontFamily:base});}};
    return idle();
}
