import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {launchBrowser} from '../../../scripts/browser.mjs';
const dir=process.env.ATLAS_SEPARATOR_FIXED;
const files={
 '/mongolian-text.mjs':await readFile('styles/mongolian-text.mjs'),
 '/baseline.mjs':await readFile('styles/flat-mongolian-label.mjs'),
 '/candidate.mjs':await readFile(join(dir,'flat-mongolian-label.mjs')),
 '/font.woff2':await readFile('tests/fixtures/mongolian-font/mongolian-400-018.woff2')
};
const s=createServer((req,res)=>{if(files[req.url])return res.writeHead(200,{'content-type':req.url.endsWith('woff2')?'font/woff2':'text/javascript'}).end(files[req.url]);res.end('<!doctype html><title>Atlas separator boundary controls</title>');});
await new Promise(r=>s.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+s.address().port;
const b=await launchBrowser(process.env.FIREFOX_EXECUTABLE?{engine:'firefox',executablePath:process.env.FIREFOX_EXECUTABLE}:{executablePath:process.env.CHROMIUM_EXECUTABLE});
try {
 const ctx=await b.newContext();const page=await ctx.newPage();
 await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.fallback():r.abort());
 await page.goto(origin);
 const out=await page.evaluate(async()=>{
  const {flatMongolianLayout:old}=await import('/baseline.mjs');
  const {flatMongolianLayout:fix}=await import('/candidate.mjs');
  function draw(layout){
    const c=document.createElement('canvas');c.width=420;c.height=480;const q=c.getContext('2d');
    q.fillStyle='#000';q.textBaseline='alphabetic';
    for(const p of layout.pieces){q.save();q.translate(20+p.x,15+p.y);if(p.rotated)q.rotate(Math.PI/2);q.font=p.font;q.fillText(p.text,0,0);q.restore();}
    return c.toDataURL();
  }
  const face=new FontFace('AtlasTestMn','url(/font.woff2)');await face.load();document.fonts.add(face);
  const q=document.createElement('canvas').getContext('2d');
  const size=20,mn=size+'px AtlasTestMn',normal=size+'px sans-serif';
  const texts={mvs:'ᠠᠨ\u180Eᠠ',legacy:'ᠲᠠᠪ\u202Fᠠᠨ',longMvs:'ᠲᠠᠪᠠᠨ'.repeat(4)+'ᠠᠨ\u180Eᠠ',space:'ᠠᠨ ᠠ',punct:'ᠠᠨ᠂ ᠠᠨ᠃',word:'ᠲᠠᠪᠠᠨ',embedded:'ᠬᠠ ᠲᠠᠪ\u202Fᠠᠨ ᠱᠠᠷ'};
  const rows={};
  for(const [key,label] of Object.entries(texts)){
    q.font=mn;const width=q.measureText(label).width;
    const fn=(f,w)=>f(q,label,size,normal,mn,w/size,{nativeMarks:true});
    const oldWide=fn(old,width+3);
    rows[key]={width,wideOld:oldWide.pieces.filter(x=>x.rotated).map(x=>x.text),limits:[]};
    for(const limit of [12,16,20,24,28,width-1,width+3,180]){
      const a=fn(old,limit),b=fn(fix,limit);
      if(!a||!b)throw Error(key);
      rows[key].limits.push({limit,stock:a.pieces.filter(x=>x.rotated).map(x=>x.text),fixed:b.pieces.filter(x=>x.rotated).map(x=>x.text),oldHeight:a.height,newHeight:b.height,inkEqualsOldWide:draw(b)===draw(oldWide)});
    }
  }
  return rows;
 });
 for(const k of ['mvs','legacy']){
   assert.ok(out[k].limits.some(x=>x.stock.length>1));
   assert.ok(out[k].limits.every(x=>x.fixed.length===1&&x.inkEqualsOldWide));
 }
 assert.ok(out.longMvs.limits.find(x=>x.limit===180).stock.length>1);
 assert.ok(out.longMvs.limits.find(x=>x.limit===180).inkEqualsOldWide);
 for(const k of ['mvs','legacy'])assert.ok(out[k].limits.find(x=>x.limit===180).stock.length===1);
 for(const k of ['space','punct','word'])assert.ok(out[k].limits.every(x=>JSON.stringify(x.stock)===JSON.stringify(x.fixed)));
 console.log(JSON.stringify({browser:b.version(),out},null,2));
}finally{await b.close();s.closeAllConnections();await new Promise(r=>s.close(r));}
