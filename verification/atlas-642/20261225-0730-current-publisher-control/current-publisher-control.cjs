const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const source=readFileSync(process.argv[2],'utf8');
const start=source.indexOf('let populatedMajorSource;'),end=source.indexOf('function updateMajorStations()',start);
assert.ok(start>=0&&end>start);const actual=source.slice(start,end);
let count=0,accepted=0;
class WorkerSource extends EventEmitter {
 setData(data){count++;this.pending=data;}
 fail(){this.pending=null;this.emit('dataabort',{dataType:'source'});}
 succeed(){accepted++;this.pending=null;this.emit('data',{dataType:'source',sourceDataType:'content'});}
}
const sandbox={};runInNewContext('let majorStationSearchData;\n'+actual+'\nthis.publishMajorStations=publishMajorStations',sandbox);
const features=[{id:1,properties:{name:"control"}}],worker=new WorkerSource;
sandbox.publishMajorStations(worker,'en',features);assert.equal(count,1);
worker.fail();
sandbox.publishMajorStations(worker,'en',features);
assert.equal(count,1,'current optimistic cache suppressed same demand after worker rejection');
assert.equal(accepted,0);
const second=new WorkerSource;
sandbox.publishMajorStations(second,'en',features);second.succeed();sandbox.publishMajorStations(second,'en',features);
assert.equal(count,2);assert.equal(accepted,1);
console.log(JSON.stringify({scope:'isolated exact current source, synthetic worker events; not a mounted browser',rejectedDemandWrites:1,retryWrites:0,healthyRepeatNewWrites:0,successfulSourceWrites:1}));
