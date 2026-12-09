import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {appendFileSync} from 'node:fs';
import {writeFile} from 'node:fs/promises';

export const MODES = ['legacy-control','legacy-witness','native-witness'];
const WORKER = '2dba8f9e167c26172adeac6e4180fb2923a5541d8eef3231e6af924b46790e83';
export async function startMainlineReplayObservation({base,mode,sha256}) {
  assert.ok(MODES.includes(mode));
  const origin=new URL(base).origin;
  assert.equal(origin,'http://127.0.0.1:4173','Diagnostic data and worker must stay on the local preview server');
  const file='browser-review/mainline-replay-witness.jsonl';
  await writeFile(file,'');
  let events=0;
  const mark=(type,details={})=>{
    if(events>=4096) return;
    if(++events===4096) type='trace-overflow';
    appendFileSync(file,JSON.stringify({type,received:Date.now(),...details})+'\n');
  };
  mark('mode',{mode});
  const server=createServer((req,res)=>{
    if(req.method!=='POST'||req.url!=='/clock'||req.headers.origin!==origin){res.writeHead(403).end();return;}
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Cache-Control','no-store');
    let raw='';
    req.setEncoding('utf8');
    req.on('data',data=>{raw+=data;if(raw.length>12000)req.destroy();});
    req.on('end',()=>{
      try {
        const p=JSON.parse(raw);
        assert.ok(['page','worker','raf'].includes(p.kind));
        assert.match(p.id,/^[a-zA-Z0-9-]{1,48}$/);
        assert.ok(Array.isArray(p.ticks)&&p.ticks.length>0&&p.ticks.length<=256&&p.ticks.every(Number.isFinite));
        mark('clock',{kind:p.kind,id:p.id,ticks:p.ticks});
        res.writeHead(204).end();
      } catch {res.writeHead(400).end();}
    });
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  server.unref();
  const endpoint='http://127.0.0.1:'+server.address().port+'/clock';
  // A blocked upload can resume with earlier worker-local clock samples.
  // Arrival time and local tick time are separate; an absent report is unknown.
  function clockPath(target,realm='page') {
    const identity=realm==='worker'?crypto.randomUUID():realm;
    const rings={page:[],raf:[],worker:[]};
    const sent={page:0,raf:0,worker:0};
    const waiting={};
    function tick(kind,at=performance.now()) {
      const ring=rings[kind];
      if(ring.length===256)ring.shift();
      ring.push(Math.round(performance.timeOrigin+at));
    }
    function flush(kind){
      const times=rings[kind].filter(t=>t>sent[kind]);
      if(!times.length||waiting[kind])return;
      waiting[kind]=true;
      fetch(target,{method:'POST',body:JSON.stringify({kind,id:identity,ticks:times}),cache:'no-store'})
       .then(response=>{if(response.ok)sent[kind]=times.at(-1);})
       .catch(()=>{}).finally(()=>waiting[kind]=false);
    }
    if(realm==='worker'){
      tick('worker');setInterval(()=>tick('worker'),200);setInterval(()=>flush('worker'),1000);
    }else{
      tick('page');setInterval(()=>tick('page'),200);
      let prev=0;function frame(t){if(t-prev>=180){tick('raf',t);prev=t;}requestAnimationFrame(frame);}
      requestAnimationFrame(frame);setInterval(()=>{flush('page');flush('raf');},1000);
    }
  }
  const workerContent=body=>{
    assert.equal(sha256(body),WORKER,'Changed extracted MapLibre worker');
    return body+'\n;('+clockPath.toString()+')('+JSON.stringify(endpoint)+', "worker");\n';
  };
  return {mode,endpoint,mark,workerContent,
    async installPage(page,evaluate){
      if(mode==='legacy-control')return;
      await evaluate(page,clockPath,endpoint);
    },
    close(){server.close();},
  };
}
