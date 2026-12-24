// One MapLibre layer/source identity for the same provider station through
// z7/z8. Canvas keeps its own already-qualified tier/ownership path.
// Replace each medium layer at its original rank and move former names below
// those layers (former is only active from z12). Curated/low overlap retains
// original order, rather than making medium names outrank curated hubs.
const tiers=['mover','light-rail','metro','halt','small','normal','large'];
export const isUnifiedStationName=id=>/^station-detail-(?:mover|light-rail|metro|halt|small|normal|large)-names$/.test(id);
export function unifyWebglStationNames(style){
 const source=style.sources.stations;
 if(!source?.url||!style.layers.some(l=>l.id==='station-stationMed-mover-names'))return style;
 const byId=new Map(style.layers.map(l=>[l.id,l])), replacements=new Map(), retired=new Set();
 for(const tier of tiers){
  const med=byId.get('station-stationMed-'+tier+'-names'),detail=byId.get('station-detail-'+tier+'-names');
  if(!med||!detail||med.maxzoom!==detail.minzoom||JSON.stringify(med.layout)!==JSON.stringify(detail.layout)||JSON.stringify(med.paint)!==JSON.stringify(detail.paint))
   throw new Error('Incompatible station tier layers: '+tier);
  replacements.set(med.id,{...detail,minzoom:med.minzoom,filter:['case',['<',['zoom'],detail.minzoom],med.filter,detail.filter]});
  retired.add(detail.id);
 }
 const former=byId.get('station-former-names');
 if(!former)throw new Error('Missing former station layer');
 const first=style.layers.findIndex(l=>l.id.startsWith('station-stationLow-')&&l.id.endsWith('-names'));
 if(first<0)throw new Error('Missing low station names');
 style.layers=style.layers.flatMap((layer,i)=>{
  if(retired.has(layer.id)||layer.id===former.id)return [];
  return [...(i===first?[former]:[]),replacements.get(layer.id)??layer];
 });
 // Detail source remains the inspector's source. URL fragment stays local;
 // the existing adapter chooses physical z6/7 medium or z8+ detail.
 source.minzoom=6;source.url=source.url.split('#')[0]+'#minzoom=6&stationtiers=1';
 return style;
}
