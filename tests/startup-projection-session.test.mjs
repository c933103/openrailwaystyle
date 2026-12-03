import {assert,start,test} from './startup-harness.mjs';

for (const {name,zoom,remembered,session,automatic=true,polar=false,expected} of [
  {name:'new session resumes automatic flat map above zoom 4',zoom:9.2,remembered:'globe',expected:'mercator'},
  {name:'new session resumes automatic globe below zoom 4',zoom:2.8,remembered:'mercator',expected:'globe'},
  {name:'same-tab reload retains manual globe',zoom:9.2,remembered:'mercator',session:'globe',expected:'globe'},
  {name:'disabled automatic switching restores the last globe',zoom:9.2,remembered:'globe',automatic:false,expected:'globe'},
  {name:'automatic polar exception still retains globe',zoom:9.2,remembered:'globe',polar:true,expected:'globe'},
]) test(name,async()=>{
  const {dom,maps,window,errors}=await start({
    search:`?autoGlobe=${Number(automatic)}&relief=0`,
    savedView:{c:[20,polar?75:35],z:zoom,b:0,p:0,g:remembered==='globe'},
    manualProjection:session,
  });
  const map=maps[0];
  try {
    // Keep the fake Map's first frame faithful to the real constructor.
    map.projection=map.getStyle().projection;
    map.zoom=zoom;
    if (polar) {
      const unproject=map.unproject.bind(map);
      map.unproject=point=>({...unproject(point),lat:75});
    }
    map.handlers['style.load']();
    assert.equal(map.getProjection().type,expected);
    assert.equal(window.sessionStorage.getItem('atlas_manual_projection'),session??null);
    assert.deepEqual(errors,[]);
  } finally {map.handlers.remove?.();dom.window.close();}
});
