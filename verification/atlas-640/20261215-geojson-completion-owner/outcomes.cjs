const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const text=readFileSync('replay.cjs','utf8');
const read=k=>text.match(new RegExp("const "+k+"='([^']+)';"))[1];
const stock=read('needle'), guard=read('guard');
const bin=readFileSync(process.env.ATLAS_VENDOR,'utf8');
assert.equal(createHash('sha256').update(bin).digest('hex'),'0c50f49ef1c8edf21103b7c44faeb693579beb7c4f897d09384b9674482ed31d');
assert.equal(bin.split(stock).length,2);
const compile=src=>Object.getPrototypeOf(async function(){}).constructor('e','t','i',src.replaceAll('yield ','await '));
const errors=[];
function fixture(src){
 const load=compile(src),pending=[],writes=[];
 const source={_removed:false,map:{painter:'fixture'},actor:{sendAsync({data},controller){return new Promise((ok,no)=>pending.push({ok,no,controller,data}));}}};
 const tile={unloadVectorData(){writes.push('unload');},loadVectorData(data,painter,reload){assert.equal(painter,'fixture');writes.push([data,reload]);}};
 const read=data=>load.call(source,tile,'RT',data);
 return {source,tile,read,pending,writes};
}
async function run(src,arm){
 const q=fixture(src), {tile,source,read,pending,writes}=q;
 const old=read('old').then(result=>({result}),error=>({error:error.message}));
 let next; const bad=new Error('fixture worker rejection');
 if(arm==='abort'){const ctl=tile.abortController;ctl.abort();delete tile.abortController;tile.aborted=true;pending[0].ok('old');}
 else if(arm==='removed'){source._removed=true;pending[0].ok('old');}
 else if(arm==='active-error')pending[0].no(bad);
 else if(arm==='active-empty')pending[0].ok(null);
 else{
  next=read('next');
  if(arm==='old-reject-first')pending[0].no(bad);
  if(arm==='old-resolve-first')pending[0].ok('old');
  if(arm==='old-resolve-last'){pending[1].ok('next');await next;pending[0].ok('old');}
 }
 const outcome=await old, early=[...writes], newerStillOwns=tile.abortController===pending[1]?.controller;
 if(next&&arm!=='old-resolve-last'){pending[1].ok('next');await next;}
 return {outcome,early,newerStillOwns,final:writes,controllerCleared:tile.abortController===undefined};
}
(async()=>{
 for(const arm of ['old-reject-first','old-resolve-first','old-resolve-last','abort','removed','active-error','active-empty']){
  const before=await run(stock,arm),after=await run(guard,arm);
  if(arm.startsWith('old-')){
    assert.deepEqual(after.outcome,{result:{atlasObsolete:true}});
    if(!arm.endsWith('-last')){assert.deepEqual(after.early,[]);assert.equal(after.newerStillOwns,true);}
    assert.deepEqual(after.final,['unload',['next',true]]);
  }else if(arm==='active-error'){
    assert.deepEqual(after.outcome,{error:'fixture worker rejection'});assert.equal(after.controllerCleared,true);
  }else if(arm==='active-empty'){
    assert.deepEqual(after.final,['unload',[null,true]]);
  }else{assert.deepEqual(after.outcome,{result:{atlasObsolete:true}});assert.deepEqual(after.final,[]);}
  console.log(JSON.stringify({arm,before,after}));
 }
})().catch(e=>{console.error(e);process.exitCode=1});
