// Canonical zoom tiers for extract-generated energy candidates.
export const ENERGY_TIERS=Object.freeze({overview:{minzoom:5,maxzoom:7,bundleZoom:5},context:{minzoom:8,maxzoom:11,bundleZoom:8},detail:{minzoom:12,maxzoom:14,bundleZoom:12}});

// Schema 4 adds a separate, close-range source. Detail continues to
// overzoom alongside it. Older snapshots never require the fourth index.
export const ENERGY_SOURCES=Object.freeze({...ENERGY_TIERS,equipment:{minzoom:20,maxzoom:20,bundleZoom:19}});
export const energySources=schema=>schema===4?ENERGY_SOURCES:ENERGY_TIERS;
export function energyManifest(data){
  if(!data||data.dataset!=='energy-network'||data.complete!==true||
      data.format!=='atlas-tile-bundle-1'||data.minzoom!==5)return false;
  if(data.schema===2||data.schema===3)return data.maxzoom===14;
  return data.schema===4&&data.maxzoom===20&&Number.isSafeInteger(data.denseCells)&&data.denseCells>0&&
    Array.isArray(data.tiers)&&data.tiers.length===4&&Object.entries(ENERGY_SOURCES).every(([name,tier])=>
      data.tiers.some(t=>t?.name===name&&t.bundleZoom===tier.bundleZoom));
}

// Schema 2 uses one bundle zoom per tier. Schema 3 may also name child
// bundles at finer zooms. A child owns its entire subtree unless a deeper
// entry takes precedence. Do not infer missing parents or enumerate files.
export function energyBundleLookup(index,tier,schema) {
  const {bundleZoom:base,maxzoom}=tier;
  const child=index?.children;
  if(![2,3,4].includes(schema)||index?.format!=='atlas-tile-bundle-1'||index.zoom!==base||
      !Array.isArray(index.bundles)||(child!==undefined&&(schema===2||!Array.isArray(child))))
    throw new Error('Invalid energy bundle index');
  const roots=new Set(),children=new Set();
  const xy='(0|[1-9][0-9]*)';
  const rootPath=new RegExp('^'+xy+'/'+xy+'$'),childPath=new RegExp('^'+xy+'/'+xy+'/'+xy+'$');
  function check(key,set,parent) {
    const match=typeof key==='string'&&(parent?rootPath:childPath).exec(key);
    if(!match||set.has(key))throw new Error('Invalid or duplicate energy bundle path');
    const [x,y]=match.slice(-2).map(Number),z=parent?base:Number(match[1]);
    if(z>maxzoom||(!parent&&z<=base)||x>=2**z||y>=2**z)throw new Error('Invalid energy bundle path');
    set.add(key);
  }
  for(const key of index.bundles)check(key,roots,true);
  for(const key of child??[])check(key,children,false);
  return (z,x,y)=>{
    if(z<base||z>maxzoom)return null;
    for(let zoom=z;children.size&&zoom>base;zoom--){
      const key=zoom+'/'+(x>>(z-zoom))+'/'+(y>>(z-zoom));
      if(children.has(key))return key;
    }
    const key=(x>>(z-base))+'/'+(y>>(z-base));
    return roots.has(key)?base+'/'+key:null;
  };
}
