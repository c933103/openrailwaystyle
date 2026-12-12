import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const dir=process.argv[2];
const extract=[];
for(let i=0;i<8;i++){
 const p=join(dir,'fresh-'+i), name=readdirSync(p).find(n=>n.startsWith('sample'));
 const s=JSON.parse(readFileSync(join(p,name)));
 const events=s.observation.admission.filter(([,kind])=>kind==='pool-request');
 const zero=events[0][0], provider=new URL('https://openrailwaymap.app');
 // Use only intercepted fixture provider requests and their original relative order/timestamps.
 // Other origins are omitted in this replay; a separate scenario covers the global cap.
 const reqs=events.filter(([,,url])=>new URL(url).origin===provider.origin).map(([t,,url,{priority}],id)=>({id,t:+(t-zero).toFixed(3),url,priority}));
 const sizes=Object.fromEntries(s.ledger.map(([,path,search,,,n])=>[provider.origin+path+search,n]));
 extract.push({id:i,mode:s.mode,arm:s.arm,reqs,sizes});
}
console.log(JSON.stringify(extract,null,2));
