const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(process.argv[2],'utf8');
const start=source.indexOf('let decoderWorkerSequence=0');
const end=source.indexOf('const decoder=typeof Worker',start);
assert(start>=0&&end>start);
const calls=[];
class Worker {
 constructor(url,opts){this.url=url;this.opts=opts}
 addEventListener(){}
 terminate(){}
 postMessage(data,transfer){calls.push({worker:this,data,transfer})}
}
const createWorker=vm.runInNewContext(source.slice(start,end)+'\ncreateWorker;',{Worker,URL,ArrayBuffer,module:'http://127.0.0.1/reference-decode.mjs',console:{log(){}},Date});
const a=createWorker(),b=createWorker(),bytes=new ArrayBuffer(737563),other=new ArrayBuffer(10);
const first={id:2,bytes,maxBytes:8388608},retry={id:3,bytes,maxBytes:8388608};
a.postMessage({id:1,bytes:other,maxBytes:8388608},[other]);
a.postMessage(first,[bytes]);
a.terminate();
b.postMessage(retry,[bytes]);const replacement=createWorker();replacement.postMessage({id:4,bytes,maxBytes:8388608},[bytes]);
assert.deepEqual(calls.map(x=>Boolean(x.data.atlasPause)),[false,true,false,false]);
assert.equal(calls[1].data.bytes,bytes);assert.equal(calls[1].transfer[0],bytes);
assert.equal(first.atlasPause,undefined);assert.equal(retry.atlasPause,undefined);assert.equal(calls[3].worker,replacement);
console.log('one exact-length claim across workers and replacement; retry unchanged');
