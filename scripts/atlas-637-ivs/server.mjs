import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {readFileSync as read} from 'node:fs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
export const root=resolve(process.env.ATLAS_PROJECT||'../..');
export const req=createRequire(root+'/package.json');
const vtpbf=req('vt-pbf');
await import(pathToFileURL(root+'/styles/pbf-utf8.mjs'));
export const meta=JSON.parse(read('generated/manifest.json'));
export const W=700,H=600,Z=6,xy=[33,30];
export const center=inverse(0,0);
function inverse(x,y){
    const u=xy[0]+0.5+x/512,v=xy[1]+0.5+y/512;
    return [u*360/64-180,Math.atan(Math.sinh(Math.PI*(1-2*v/64)))*180/Math.PI];
}
export const a='\u6ce8',b='\u{31350}',av=a+'\u{e0102}',bv=b+'\u{e0100}',bad=a+'\u{e01ef}';
export function rows(mode='pairs'){
    const aa=mode==='bare'?a:av,bb=['bare','single'].includes(mode)?b:bv;
    const data=[
        [11,'ordinary',-154,-180,'普通'],[12,'a',0,-180,aa],[13,'b',154,-180,bb],
        [14,'baseA',-154,-83,a],[15,'baseB',0,-83,b],[16,'unsupported',154,-83,mode==='bare'?a:bad],
        [17,'wrap',-130,62,'普'+aa+'通'+bb+'普通'],[18,'winner',80,43,aa],
        [19,'loser',80,43,'普通'],[20,'rail',0,196,''],
        [21,'regional',88,122,'骨直'],[22,'independent',176,196,'']
    ];
    return data.map(([id,key,x,y,name])=>{
        const line=!name, pts=line?[[x-54,y],[x+54,y]]:[[x,y]];
        return {id,key,x,y,name,source:id===22?'independent':'shared',pts,feature:{type:'Feature',id,properties:{key,name,ordinal:id},
            geometry:line?{type:'LineString',coordinates:pts.map(p=>inverse(...p))}:{type:'Point',coordinates:inverse(x,y)}}};
    });
}
export function serve(state){
    const files=new Map([
        ['/vendor/tile-labels.js',root+'/styles/vendor/tile-labels.js'],
        ...JSON.parse(read('faces.json')).map(({file})=>['/fonts/ivs-v1/'+file,root+'/styles/fonts/ivs-v1/'+file]),
        ['/stock.js','generated/stock.js'],
        ['/candidate.js','generated/candidate.js'],['/map.css',root+'/styles/vendor/maplibre-gl-5.24.0.css'],
        ['/SC.woff2',root+'/styles/fonts/atlas-cjk-sc-v1.woff2'],['/TC.woff2',root+'/styles/fonts/atlas-cjk-tc-v1.woff2'],
        ['/313.woff2','generated/313.woff2'],['/glyph.pbf',root+'/tests/fixtures/browser-glyphs/0-255.pbf'],
        ...['runtime.mjs','clusters.mjs','coverage.mjs','scene.mjs','demo.html'].map(f=>['/'+f,f]),
        ...Object.values(meta).flatMap(m=>[m.file,m.index].map(f=>['/'+f,'generated/'+f]))
    ]);
    return createServer(async(req,res)=>{
        const {pathname:p,searchParams}=new URL(req.url,'http://localhost');
        const st=state.current;
        function send(body,mime='application/octet-stream',code=200){
            if(!res.destroyed){res.writeHead(code,{'Content-Type':mime,'Cache-Control':'no-store'});res.end(body);}
        }
        if(p==='/')return send('<!doctype html><link rel="stylesheet" href="/map.css"><style>body{margin:0}#map{width:700px;height:600px}</style><div id="map"></div>','text/html');
        if(p==='/manifest')return send(JSON.stringify(meta),'application/json');
        if(p.startsWith('/glyphs/')){st.ranges.push(p);return send(read(files.get('/glyph.pbf')));}
        const tile=/^\/(shared|independent)\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(p);
        if(tile){
            const [,src,z,x,y]=tile;
            st.tiles.push(p);
            const features=st.rows.filter(r=>r.source===src&&+z===Z&&+x===xy[0]&&+y===xy[1]).map(r=>{
                const pts=r.pts.map(([x,y])=>[2048+x*8,2048+y*8]);
                return {id:r.id,type:r.name?1:2,geometry:r.name?pts:[pts],tags:r.feature.properties};
            });
            return send(Buffer.from(vtpbf.fromGeojsonVt({fixture:{features}},{version:2})));
        }
        if(!files.has(p))return send('missing','text/plain',404);
        if(p.endsWith('.otf')&&!p.includes('oracle')&&!p.includes('reference')){
            st.requestTime=Date.now();st.requests.push(p);
            if(st.gate)await st.gate;
            if(searchParams.has('delay'))await new Promise(r=>setTimeout(r,650));
            if(st.fail==='503'||searchParams.has('fail'))return send('unavailable','text/plain',503);
            if(st.fail==='wrong')return send(read('generated/reference.otf'));
        }
        send(read(files.get(p)),p.endsWith('.js')||p.endsWith('.mjs')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.html')?'text/html':'application/octet-stream');
    });
}
