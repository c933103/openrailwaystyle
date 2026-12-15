const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const {createServer}=require('node:http');
const assert=require('node:assert/strict');
const {join}=require('node:path');
const {chromium}=require(join(process.env.ATLAS_PROJECT,'node_modules/playwright'));
const clip=process.env.ATLAS_IVS_INPUTS;
const lookup={
 '/v6/maplibre-gl.mjs':['package/dist/maplibre-gl.mjs','text/javascript'],
 '/v6/maplibre-gl-shared.mjs':['package/dist/maplibre-gl-shared.mjs','text/javascript'],
 '/v6/maplibre-gl-worker.mjs':['package/dist/maplibre-gl-worker.mjs','text/javascript'],
 '/v6/maplibre-gl.css':['package/dist/maplibre-gl.css','text/css'],
 '/preview-SC.otf':[process.env.ATLAS_ONE_PAIR==='1'?'preview-SC-one-pair.otf':join(clip,'preview-SC.otf'),'font/otf'],
 '/preview-TC.otf':[join(clip,'preview-TC.otf'),'font/otf'],
 '/jigmo.woff2':[join(clip,'rare-10671435.xyz.woff2'),'font/woff2'],
 '/atlas-SC.woff2':[join(process.env.ATLAS_PROJECT,'styles/fonts/atlas-cjk-sc-v1.woff2'),'font/woff2'],
 '/atlas-TC.woff2':[join(process.env.ATLAS_PROJECT,'styles/fonts/atlas-cjk-tc-v1.woff2'),'font/woff2'],
};
const hashes=Object.fromEntries(Object.entries(lookup).map(([key,[p]])=>[key,createHash('sha256').update(readFileSync(p)).digest('hex')]));
assert.equal(hashes['/v6/maplibre-gl.mjs'],'69aabd76b8f12c0ea23ad7baa1aa2450bf03779260c27cec184c17db25468dbc');
const manifest=JSON.parse(readFileSync(process.env.ATLAS_ONE_PAIR==='1'?'shard.json':'pairs.json'));
for(const [name,row] of Object.entries(manifest))assert.equal(hashes['/'+name],row.sha256);
const stock=readFileSync('package/dist/maplibre-gl.mjs','utf8');
function one(source,needle,value){assert.equal(source.split(needle).length,2,needle);return source.replace(needle,value);}
let patched=one(stock,'getFontFamily(e,o,`normal`)','getFontFamily(e,o,`normal`,t)');
patched=one(patched,'getFontFamily(t,n.codePointAt(0),r)','getFontFamily(t,n.codePointAt(0),r,n)');
patched=one(patched,'async getFontFamily(e,t,n){',`async getFontFamily(e,t,n,cluster){
 if(cluster&&cluster.length>String.fromCodePoint(t).length){
   const manifest=${JSON.stringify(manifest)};
   for(const name of e.split(','))for(const face of this._faces[name.trim()]??[]){
     if(!face.ranges.some(r=>t>=r.start&&t<=r.end))continue;
     const match=manifest[new URL(face.url).pathname.slice(1)];
     if(!match||!Object.hasOwn(match.pairs,cluster))continue;
     face.loads.normal??=this._loadFontFace(face,'normal');
     const data=face.data;
     const family=await face.loads.normal;
     if(!family)continue;
     if(n==='normal')return family;
     face.loads[n]??=this._loadFontFace(face,n,data);
     return face.loads[n];
   }
 }`);
const server=createServer((req,res)=>{
 if(req.url?.startsWith('/pair/maplibre-gl.mjs')){res.setHeader('Content-Type','text/javascript');res.end(patched);return;}
 if(req.url?.startsWith('/pair/'))req.url=req.url.replace('/pair/','/v6/');
 if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset=utf-8><link rel="stylesheet" href="/v6/maplibre-gl.css"><style>html,body,#map{margin:0;width:100%;height:100%}</style><div id="map"></div>');return;}
 if(req.url.startsWith('/glyphs/')){res.writeHead(404);res.end();return;}
 const [path,type]=lookup[new URL(req.url,"http://localhost").pathname]||[];if(!path){res.writeHead(404);res.end();return;}
 const b=readFileSync(path);res.writeHead(200,{'Content-Type':type,'Content-Length':b.length});res.end(b);
});
module.exports={ server,hashes,chromium };
