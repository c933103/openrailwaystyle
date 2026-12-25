// Diagnostic-only case selection. Never create a full acceptance receipt
// from a subset; selection is constrained to the actual ordinary matrix.
export const REPLAY_MODES=Object.freeze(['cold','transition','prefix']);
export function referenceCases(controls){
 return ['mercator','globe'].flatMap(projection=>controls.flatMap(control=>
  [-.1,0,3,4,5,6,7].map(zoom=>({projection,c:control,zoom}))));
}
export function diagnosticReplay({profiles,controls,failure,mode,published,base}){
 if(!REPLAY_MODES.includes(mode)||!published||new URL(base).origin!=='http://127.0.0.1:4173')
  throw new Error('Diagnostic replay requires a known mode and the local published-generation fixture');
 const profile=profiles.find(p=>p.name===failure?.profile);
 const cases=referenceCases(controls);
 const index=cases.findIndex(x=>x.projection===failure?.projection&&x.c.name===failure?.name&&x.zoom===failure?.zoom);
 if(!profile||index<0)throw new Error('Diagnostic replay failure must identify an exact ordinary renderer case');
 const target=cases[index];
 const selected=mode==='cold'?[target]:mode==='prefix'?cases.slice(0,index+1):
   cases.slice(0,index+1).filter(x=>x.projection===target.projection&&x.c.name===target.c.name);
 return {mode,profile,cases:selected,expectedCaseCount:selected.length,
  failure:{profile:profile.name,projection:target.projection,name:target.c.name,zoom:target.zoom}};
}
