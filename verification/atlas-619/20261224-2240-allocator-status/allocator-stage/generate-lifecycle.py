"""Temporary diagnostic: keep every original browser check and compare precursor lifecycles."""
import hashlib,os,sys,subprocess
from pathlib import Path
def blob(data):return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
def render(data):
    assert blob(data)=='01fed9a9878a00dc2764dc7f5b103d48958645b0'
    s=data.decode()
    def once(old,new):
        nonlocal s
        assert s.count(old)==1,old
        s=s.replace(old,new,1)
    once("const reportDir=replay?",'''const predecessors=process.env.ATLAS_PREDECESSOR_DIAGNOSTIC==='1';
assert.ok(!predecessors||replay?.mode==='prefix'&&replay.profile.name==='safari','Predecessor test must remain the local Safari prefix diagnostic');
const diagnosticProfiles=replay?(predecessors?allProfiles.slice(0,allProfiles.indexOf(replay.profile)+1):[replay.profile]):allProfiles;
const expectedDiagnosticCount=replay?replay.expectedCaseCount+(predecessors?(diagnosticProfiles.length-1)*referenceCases(controls).length:0):null;
const reportDir=replay?''')
    once('expectedCaseCount:replay.expectedCaseCount','expectedCaseCount:expectedDiagnosticCount,predecessors,profiles:diagnosticProfiles.map(p=>p.name)')
    once('for(const profile of replay?[replay.profile]:allProfiles){','''for(const profile of diagnosticProfiles){
 console.log('DIAGNOSTIC_PROFILE_BEFORE_LAUNCH',JSON.stringify({profile:profile.name,at:new Date().toISOString(),nodePid:process.pid,memory:process.memoryUsage()}));''')
    once('const browser=await launchBrowser({engine:profile.engine});','''const browser=await launchBrowser({engine:profile.engine});
 console.log('DIAGNOSTIC_PROFILE_LAUNCHED',JSON.stringify({profile:profile.name,at:new Date().toISOString(),nodePid:process.pid,memory:process.memoryUsage()}));''')
    once('of replay?replay.cases:referenceCases(controls)){','of replay&&profile===replay.profile?replay.cases:referenceCases(controls)){')
    once('}finally{closing=true;await closeBrowser(page.context(),browser,{primaryError})}', '''}finally{
  closing=true;
  console.log('DIAGNOSTIC_PROFILE_BEFORE_CLOSE',JSON.stringify({profile:profile.name,at:new Date().toISOString(),nodePid:process.pid,memory:process.memoryUsage()}));
  // A diagnostic-only idle plateau after the unchanged selected checks.
  // Do not retry or reclassify a failed check during this observation.
  if(profile.name==='safari'){
   console.log('DIAGNOSTIC_IDLE_PLATEAU_BEGIN',JSON.stringify({profile:profile.name,at:new Date().toISOString(),failed:!!primaryError}));
   await new Promise(resolve=>setTimeout(resolve,30000));
   console.log('DIAGNOSTIC_IDLE_PLATEAU_END',JSON.stringify({profile:profile.name,at:new Date().toISOString(),failed:!!primaryError}));
  }
  await closeBrowser(page.context(),browser,{primaryError});
  console.log('DIAGNOSTIC_PROFILE_AFTER_CLOSE',JSON.stringify({profile:profile.name,at:new Date().toISOString(),nodePid:process.pid,memory:process.memoryUsage()}));
 }''')
    once("assert.equal(samples.length,replay.expectedCaseCount,'Every selected diagnostic case must execute');",
         "assert.equal(samples.length,expectedDiagnosticCount,'Every selected diagnostic case must execute');\n assert.deepEqual(profiles.map(p=>p.name),diagnosticProfiles.map(p=>p.name),'all selected profile lifecycles must complete');")
    once('generation:manifest.generation,mode:replay.mode,failure:replay.failure,samples,profiles','generation:manifest.generation,mode:replay.mode,predecessors,expectedDiagnosticCount,failure:replay.failure,samples,profiles')
    once('   await evaluate(page,({center,zoom,projection,expected})=>{\n    testMap.setProjection({type:projection});testMap.jumpTo({center,zoom});','''   console.log('MAINLINE_CAMERA_EVAL_BEGIN',JSON.stringify({...checkpoint,at:new Date().toISOString()}));
 await evaluate(page,({center,zoom,projection,expected})=>{
  mainlinePageWitness.mark('camera-entry');
  mainlinePageWitness.mark('camera-projection-start');
  testMap.setProjection({type:projection});
  mainlinePageWitness.mark('camera-projection-end');
  mainlinePageWitness.mark('camera-jump-start');
  testMap.jumpTo({center,zoom});
  mainlinePageWitness.mark('camera-jump-end');''')
    once("    for(const layer of referenceLayers)testMap.setFilter(layer.id,['all',layer.filter,['in',['get','id'],['literal',expected]]]);",'''    for(const layer of referenceLayers){
   mainlinePageWitness.mark('camera-filter-start');
   testMap.setFilter(layer.id,['all',layer.filter,['in',['get','id'],['literal',expected]]]);
   mainlinePageWitness.mark('camera-filter-end');
  }''')
    once("   },{center:c.center,zoom,projection,expected});","   },{center:c.center,zoom,projection,expected});\n   console.log('MAINLINE_CAMERA_EVAL_END',JSON.stringify({...checkpoint,at:new Date().toISOString()}));")
    return s
if __name__=='__main__':
    name='scripts/check-mainline-reference-browser.mjs'
    data=subprocess.check_output(['git','show','HEAD:'+name])
    Path(name).write_text(render(data))
    witness='scripts/mainline-runner-witness.mjs'
    raw=subprocess.check_output(['git','show','HEAD:'+witness])
    assert blob(raw)=='3da9064c39f31f0a19da85981c9328029154c25f'
    text=raw.decode(); marker="'camera-set','render-wait-start'"
    assert text.count(marker)==1
    text=text.replace(marker,"'camera-entry','camera-projection-start','camera-projection-end','camera-jump-start','camera-jump-end','camera-filter-start','camera-filter-end','camera-set','render-wait-start'",1)
    Path(witness).write_text(text)
